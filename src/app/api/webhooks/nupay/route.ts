import { NextRequest, NextResponse } from "next/server";
import {
  checkLivePaymentStatus,
  refundExternalPayment,
} from "@/lib/payments";
import { safeCompare } from "@/lib/security";
import {
  findBookingAndOwnerByExternalId,
  updateBookingStatus,
} from "@/lib/store";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const expectedSecret = process.env.NUPAY_WEBHOOK_SECRET?.trim();
  if (!expectedSecret) {
    return NextResponse.json(
      { error: "NUPAY_WEBHOOK_SECRET não configurado." },
      { status: 401 }
    );
  }

  const providedSecret =
    request.headers.get("x-nupay-webhook-secret")?.trim() ||
    request.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim() ||
    "";

  if (!providedSecret || !safeCompare(providedSecret, expectedSecret)) {
    return NextResponse.json(
      { error: "Autenticação do webhook NuPay inválida." },
      { status: 401 }
    );
  }

  try {
    const body = (await request.json().catch(() => ({}))) as {
      pspReferenceId?: string;
      merchantOrderReference?: string;
    };

    const pspReferenceId = body.pspReferenceId?.trim();
    if (!pspReferenceId) {
      return NextResponse.json({ error: "pspReferenceId ausente." }, { status: 400 });
    }

    // Strict binding: resolve booking ONLY by stored pspReferenceId (prevents cross-booking replay)
    const found = await findBookingAndOwnerByExternalId(pspReferenceId);
    if (!found) {
      return NextResponse.json({ received: true, ignored: true });
    }

    const { booking, owner } = found;
    if (
      body.merchantOrderReference &&
      body.merchantOrderReference !== booking.code
    ) {
      return NextResponse.json(
        { error: "Divergência entre pspReferenceId e reserva." },
        { status: 400 }
      );
    }

    const verifiedStatus = await checkLivePaymentStatus({
      provider: "NUPAY",
      externalPaymentId: booking.externalPaymentId,
      bookingCode: booking.code,
      expectedTotalCents: booking.totalCents,
      owner,
    });

    if (verifiedStatus === "APPROVED") {
      try {
        await updateBookingStatus(booking.id, {
          status: "CONFIRMED",
          paymentStatus: "APPROVED",
          externalPaymentId: pspReferenceId,
          paidAt: new Date(),
          confirmedAt: new Date(),
          fromWebhook: true,
        });
      } catch (err) {
        if (err instanceof Error && err.message === "DOUBLE_BOOKING_CONFLICT") {
          const refundRes = await refundExternalPayment({
            provider: "NUPAY",
            externalPaymentId: pspReferenceId,
            amountCents: booking.totalCents,
            owner,
          });
          await updateBookingStatus(booking.id, {
            status: "CANCELLED",
            paymentStatus: "CANCELLED",
          });
          return NextResponse.json(
            {
              error: "Conflito de reserva: período já confirmado.",
              autoRefunded: refundRes.refunded,
            },
            { status: 409 }
          );
        }
        throw err;
      }
    } else if (verifiedStatus === "CANCELLED" || verifiedStatus === "REJECTED") {
      await updateBookingStatus(booking.id, {
        paymentStatus: verifiedStatus,
        fromWebhook: true,
      });
    }

    return NextResponse.json({ received: true, status: verifiedStatus });
  } catch (error) {
    if (error instanceof Error && error.message === "DOUBLE_BOOKING_CONFLICT") {
      return NextResponse.json(
        { error: "Conflito de reserva: período já confirmado." },
        { status: 409 }
      );
    }
    console.error("POST /api/webhooks/nupay error:", error);
    return NextResponse.json({ error: "Erro ao processar webhook." }, { status: 500 });
  }
}
