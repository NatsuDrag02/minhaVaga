import { NextRequest, NextResponse } from "next/server";
import Stripe from "stripe";
import { refundExternalPayment } from "@/lib/payments";
import {
  findBookingAndOwnerByExternalId,
  getBookingWithOwnerByCode,
  updateBookingStatus,
} from "@/lib/store";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const secretKey = process.env.STRIPE_SECRET_KEY?.trim();
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET?.trim();
  if (!secretKey || !webhookSecret) {
    return NextResponse.json(
      { error: "Webhook Stripe não configurado." },
      { status: 401 }
    );
  }

  const sig = request.headers.get("stripe-signature");
  if (!sig) {
    return NextResponse.json(
      { error: "Cabeçalho stripe-signature ausente." },
      { status: 400 }
    );
  }

  const stripe = new Stripe(secretKey);
  const rawBody = await request.text();

  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(rawBody, sig, webhookSecret);
  } catch (err) {
    console.error("Stripe webhook signature error:", err);
    return NextResponse.json({ error: "Assinatura inválida." }, { status: 400 });
  }

  try {
    if (
      event.type === "checkout.session.completed" ||
      event.type === "checkout.session.async_payment_succeeded"
    ) {
      const session = event.data.object as Stripe.Checkout.Session;
      const bookingCode =
        session.metadata?.booking_code || session.client_reference_id;

      const found =
        (bookingCode ? await getBookingWithOwnerByCode(bookingCode) : null) ||
        (await findBookingAndOwnerByExternalId(session.id));

      if (!found) {
        return NextResponse.json({ received: true, ignored: true });
      }

      const { booking } = found;
      if (session.payment_status === "paid") {
        // Strictly validate paid amount & currency before confirming
        if (
          session.amount_total !== booking.totalCents ||
          (session.currency || "").toLowerCase() !== "brl"
        ) {
          console.error("Stripe amount/currency mismatch:", {
            bookingCode: booking.code,
            expected: booking.totalCents,
            got: session.amount_total,
            currency: session.currency,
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
            externalPaymentId: session.id,
            paidAt: new Date(),
            confirmedAt: new Date(),
            fromWebhook: true,
          });
        } catch (err) {
          if (err instanceof Error && err.message === "DOUBLE_BOOKING_CONFLICT") {
            const refundRes = await refundExternalPayment({
              provider: "APPLE_PAY",
              externalPaymentId: session.id,
              amountCents: booking.totalCents,
              owner: found.owner,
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
      }
    } else if (event.type === "checkout.session.expired") {
      const session = event.data.object as Stripe.Checkout.Session;
      const bookingCode =
        session.metadata?.booking_code || session.client_reference_id || session.id;
      if (bookingCode) {
        await updateBookingStatus(bookingCode, {
          paymentStatus: "CANCELLED",
          externalPaymentId: session.id,
          fromWebhook: true,
        });
      }
    }

    return NextResponse.json({ received: true });
  } catch (error) {
    if (error instanceof Error && error.message === "DOUBLE_BOOKING_CONFLICT") {
      return NextResponse.json(
        { error: "Conflito de reserva: período já confirmado." },
        { status: 409 }
      );
    }
    console.error("Stripe webhook handling error:", error);
    return NextResponse.json({ error: "Erro ao processar evento." }, { status: 500 });
  }
}
