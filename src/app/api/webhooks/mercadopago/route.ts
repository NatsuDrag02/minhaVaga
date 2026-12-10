import { NextRequest, NextResponse } from "next/server";
import {
  fetchMercadoPagoPaymentStatus,
  refundExternalPayment,
} from "@/lib/payments";
import {
  checkRateLimit,
  getClientIp,
  verifyMercadoPagoWebhookSignature,
} from "@/lib/security";
import {
  findBookingAndOwnerByExternalId,
  getBookingWithOwnerByCode,
  updateBookingStatus,
} from "@/lib/store";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    const ip = getClientIp(request);
    const rate = checkRateLimit({
      key: `mp-webhook:${ip}`,
      limit: 120,
      windowMs: 60 * 1000,
    });
    if (!rate.allowed) {
      return NextResponse.json(
        { error: "Limite de requisições excedido." },
        { status: 429, headers: { "Retry-After": String(rate.retryAfterSec) } }
      );
    }

    const body = (await request.json().catch(() => ({}))) as {
      type?: string;
      action?: string;
      data?: { id?: string | number };
    };
    const queryId =
      request.nextUrl.searchParams.get("data.id") ||
      request.nextUrl.searchParams.get("id");
    const rawPaymentId = body.data?.id ? String(body.data.id).trim() : queryId?.trim() || null;

    const webhookSecret = process.env.MERCADOPAGO_WEBHOOK_SECRET?.trim();
    if (webhookSecret) {
      const valid = verifyMercadoPagoWebhookSignature({
        xSignature: request.headers.get("x-signature"),
        xRequestId: request.headers.get("x-request-id"),
        dataId: rawPaymentId,
        secret: webhookSecret,
      });
      if (!valid) {
        return NextResponse.json(
          { error: "Assinatura do webhook Mercado Pago inválida." },
          { status: 401 }
        );
      }
    } else if (process.env.NODE_ENV === "production") {
      return NextResponse.json(
        { error: "MERCADOPAGO_WEBHOOK_SECRET não configurado em produção." },
        { status: 401 }
      );
    }

    if (!rawPaymentId) {
      return NextResponse.json({ received: true, ignored: true });
    }

    // Security [SEC-03]: strictly validate numeric paymentId before calling MP SDK
    if (!/^\d{1,32}$/.test(rawPaymentId)) {
      return NextResponse.json(
        { error: "Identificador de pagamento inválido." },
        { status: 400 }
      );
    }
    const paymentId = rawPaymentId;

    const foundByPayment = await findBookingAndOwnerByExternalId(paymentId);
    const mpInfo = await fetchMercadoPagoPaymentStatus(
      paymentId,
      foundByPayment?.owner
    );

    if (!mpInfo) {
      return NextResponse.json({ received: true, unresolved: true });
    }

    const foundBooking =
      foundByPayment ||
      (mpInfo.externalReference
        ? await getBookingWithOwnerByCode(mpInfo.externalReference)
        : null);

    if (!foundBooking) {
      return NextResponse.json({ received: true, ignored: true });
    }

    const { booking } = foundBooking;

    if (
      mpInfo.externalReference &&
      mpInfo.externalReference !== booking.code
    ) {
      console.error("MP externalReference mismatch:", {
        bookingCode: booking.code,
        externalReference: mpInfo.externalReference,
      });
      return NextResponse.json(
        { error: "Referência externa do pagamento diverge da reserva." },
        { status: 400 }
      );
    }

    if (mpInfo.status === "approved") {
      // Strictly validate paid amount & currency before confirming
      if (mpInfo.amountCents !== booking.totalCents || mpInfo.currency !== "BRL") {
        console.error("MP amount/currency mismatch:", {
          bookingCode: booking.code,
          expected: booking.totalCents,
          got: mpInfo.amountCents,
          currency: mpInfo.currency,
        });
        return NextResponse.json(
          { error: "Valor ou moeda do pagamento diverge da reserva." },
          { status: 400 }
        );
      }

      try {
        await updateBookingStatus(booking.id, {
          status: "CONFIRMED",
          paymentStatus: "APPROVED",
          externalPaymentId: paymentId,
          paidAt: new Date(),
          confirmedAt: new Date(),
          fromWebhook: true,
        });
      } catch (err) {
        if (err instanceof Error && err.message === "DOUBLE_BOOKING_CONFLICT") {
          const refundRes = await refundExternalPayment({
            provider: booking.paymentProvider,
            externalPaymentId: paymentId,
            amountCents: booking.totalCents,
            owner: foundBooking.owner,
          });
          await updateBookingStatus(booking.id, {
            status: "CANCELLED",
            paymentStatus: "CANCELLED",
          });
          return NextResponse.json(
            {
              received: true,
              conflict: "Período já reservado por outro pagamento.",
              autoRefunded: refundRes.refunded,
            },
            { status: 409 }
          );
        }
        throw err;
      }
    } else if (mpInfo.status === "rejected" || mpInfo.status === "cancelled") {
      await updateBookingStatus(booking.id, {
        paymentStatus: mpInfo.status === "rejected" ? "REJECTED" : "CANCELLED",
        externalPaymentId: paymentId,
        fromWebhook: true,
      });
    }

    return NextResponse.json({ received: true, status: mpInfo.status });
  } catch (error) {
    if (error instanceof Error && error.message === "DOUBLE_BOOKING_CONFLICT") {
      return NextResponse.json(
        { received: true, conflict: "Período já reservado por outro pagamento." },
        { status: 409 }
      );
    }
    console.error("POST /api/webhooks/mercadopago error:", error);
    return NextResponse.json({ received: true }, { status: 200 });
  }
}
