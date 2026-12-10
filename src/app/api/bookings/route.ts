import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  buildWhatsappUrl,
  calculateRentalQuote,
  hasConflictWithUnavailable,
  isValidIsoDate,
  todayIso,
} from "@/lib/pricing";
import {
  checkRateLimit,
  generateBookingCode,
  getClientIp,
  NO_STORE_HEADERS,
  normalizeBrazilianPhone,
} from "@/lib/security";
import {
  countActiveHoldsForPhone,
  createBookingRecord,
  getBookingWithOwnerByCode,
  getSpotWithOwnerAndAvailability,
  updateBookingStatus,
} from "@/lib/store";
import {
  checkLivePaymentStatus,
  createPaymentForBooking,
  refundExternalPayment,
} from "@/lib/payments";
import { PAYMENT_PROVIDER_LABELS, TOWER_LABELS } from "@/lib/types";

export const dynamic = "force-dynamic";

const isoDateField = z
  .string()
  .refine(isValidIsoDate, "Data inválida no calendário.");

const createBookingSchema = z.object({
  spotId: z.string().min(1).max(64),
  planType: z.enum(["DAILY", "MONTHLY"]),
  startDate: isoDateField,
  endDate: isoDateField.optional(),
  months: z.number().int().min(1).max(12).optional(),
  guestName: z.string().trim().min(2, "Informe seu nome completo.").max(100),
  guestPhone: z
    .string()
    .trim()
    .min(8, "Informe um telefone válido com DDD.")
    .max(25)
    .refine(
      (v) => {
        const d = normalizeBrazilianPhone(v);
        return d.length >= 10 && d.length <= 11;
      },
      "Informe um celular válido com DDD (10 ou 11 dígitos)."
    ),
  guestApartment: z.string().trim().max(80).optional(),
  vehiclePlate: z.string().trim().max(16).optional(),
  vehicleModel: z.string().trim().max(60).optional(),
  notes: z.string().trim().max(300).optional(),
  paymentProvider: z
    .enum([
      "MERCADOPAGO_PIX",
      "MERCADOPAGO_CHECKOUT",
      "APPLE_PAY",
      "NUPAY",
      "PIX_MANUAL",
      "WHATSAPP_MANUAL",
    ])
    .default("MERCADOPAGO_PIX"),
});

export async function GET(request: NextRequest) {
  const ip = getClientIp(request);
  const rate = checkRateLimit({
    key: `booking-status:${ip}`,
    limit: 60,
    windowMs: 60 * 1000,
  });
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "Muitas consultas em sequência. Aguarde alguns segundos." },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSec) } }
    );
  }

  const code = request.nextUrl.searchParams.get("code")?.trim();
  if (!code || code.length > 32) {
    return NextResponse.json(
      { error: "Informe o código da reserva." },
      { status: 400 }
    );
  }
  const found = await getBookingWithOwnerByCode(code);
  if (!found) {
    return NextResponse.json(
      { error: "Reserva não encontrada." },
      { status: 404 }
    );
  }

  let { booking } = found;
  let conflictDetected = false;

  if (
    booking.status === "PENDING" &&
    (booking.paymentProvider === "MERCADOPAGO_PIX" ||
      booking.paymentProvider === "MERCADOPAGO_CHECKOUT" ||
      booking.paymentProvider === "APPLE_PAY" ||
      booking.paymentProvider === "NUPAY")
  ) {
    const liveStatus = await checkLivePaymentStatus({
      provider: booking.paymentProvider,
      externalPaymentId: booking.externalPaymentId,
      bookingCode: booking.code,
      expectedTotalCents: booking.totalCents,
      owner: found.owner,
    });

    if (liveStatus === "APPROVED") {
      try {
        const updated = await updateBookingStatus(booking.id, {
          status: "CONFIRMED",
          paymentStatus: "APPROVED",
          paidAt: new Date(),
          confirmedAt: new Date(),
          fromWebhook: true,
        });
        if (updated) booking = updated;
      } catch (err) {
        if (err instanceof Error && err.message === "DOUBLE_BOOKING_CONFLICT") {
          conflictDetected = true;
          await refundExternalPayment({
            provider: booking.paymentProvider,
            externalPaymentId: booking.externalPaymentId,
            amountCents: booking.totalCents,
            owner: found.owner,
          });
          await updateBookingStatus(booking.id, {
            status: "CANCELLED",
            paymentStatus: "CANCELLED",
          });
        } else {
          throw err;
        }
      }
    } else if (liveStatus === "REJECTED" || liveStatus === "CANCELLED") {
      const updated = await updateBookingStatus(booking.id, {
        paymentStatus: liveStatus,
        fromWebhook: true,
      });
      if (updated) booking = updated;
    }
  }

  if (conflictDetected) {
    return NextResponse.json(
      {
        code: booking.code,
        status: booking.status,
        conflict: true,
        error:
          "Estas datas acabaram de ser confirmadas em outra reserva. Entre em contato para reembolso imediato ou reagendamento.",
      },
      { status: 409 }
    );
  }

  return NextResponse.json(
    {
      code: booking.code,
      status: booking.status,
      paymentStatus: booking.paymentStatus,
      paymentProvider: booking.paymentProvider,
      spotTitle: booking.spotTitle,
      spotCode: booking.status === "CONFIRMED" ? booking.spotCode : null,
      startDate: booking.startDate,
      endDate: booking.endDate,
      totalCents: booking.totalCents,
      confirmedAt: booking.confirmedAt,
    },
    { headers: NO_STORE_HEADERS }
  );
}

export async function POST(request: NextRequest) {
  try {
    const ip = getClientIp(request);
    const rate = checkRateLimit({
      key: `booking-create:${ip}`,
      limit: 10,
      windowMs: 15 * 60 * 1000,
    });
    if (!rate.allowed) {
      return NextResponse.json(
        { error: "Muitas solicitações seguidas. Aguarde alguns instantes e tente novamente." },
        { status: 429, headers: { ...NO_STORE_HEADERS, "Retry-After": String(rate.retryAfterSec) } }
      );
    }

    const rawBody = await request.json().catch(() => null);
    if (!rawBody) {
      return NextResponse.json({ error: "Corpo da requisição inválido." }, { status: 400 });
    }

    const parsed = createBookingSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Dados inválidos." },
        { status: 400 }
      );
    }

    const data = parsed.data;
    if (data.startDate < todayIso()) {
      return NextResponse.json(
        { error: "Não é possível reservar datas anteriores a hoje." },
        { status: 400 }
      );
    }

    const found = await getSpotWithOwnerAndAvailability(data.spotId);
    if (!found || !found.spot.active) {
      return NextResponse.json(
        { error: "Esta vaga não está disponível no momento." },
        { status: 404 }
      );
    }

    const { spot, owner, unavailableRanges } = found;

    const quote = calculateRentalQuote({
      planType: data.planType,
      startDate: data.startDate,
      endDate: data.endDate,
      months: data.months,
      dailyPriceCents: spot.dailyPriceCents,
      monthlyPriceCents: spot.monthlyPriceCents,
      minDailyDays: spot.minDailyDays,
    });

    if (hasConflictWithUnavailable(quote.startDate, quote.endDate, unavailableRanges)) {
      return NextResponse.json(
        {
          error:
            "As datas selecionadas já possuem reserva confirmada ou bloqueio. Escolha outro período.",
        },
        { status: 409, headers: NO_STORE_HEADERS }
      );
    }

    // Security [SEC-02]: Anti-hold-griefing limit (max 2 active unpaid holds per phone per spot)
    if (data.paymentProvider !== "WHATSAPP_MANUAL" && data.paymentProvider !== "PIX_MANUAL") {
      const activeHoldsForPhone = await countActiveHoldsForPhone(spot.id, data.guestPhone);
      if (activeHoldsForPhone >= 2) {
        return NextResponse.json(
          {
            error:
              "Você já possui reservas em pagamento ativo para esta vaga. Conclua o pagamento pendente em Meus Comprovantes ou aguarde alguns minutos.",
          },
          { status: 429, headers: NO_STORE_HEADERS }
        );
      }
    }

    const code = generateBookingCode();

    const paymentResult = await createPaymentForBooking({
      bookingCode: code,
      spotTitle: spot.title,
      planType: quote.planType,
      startDate: quote.startDate,
      endDate: quote.endDate,
      totalCents: quote.totalCents,
      guestName: data.guestName,
      guestPhone: data.guestPhone,
      owner,
      requestedProvider: data.paymentProvider,
    });

    const HOLD_DURATION_MS = 10 * 60 * 1000; // 10 minutos para checkout online
    const holdExpiresAt = paymentResult.autoConfirmSupported
      ? new Date(Date.now() + HOLD_DURATION_MS)
      : null;

    const booking = await createBookingRecord({
      code,
      spotId: spot.id,
      ownerId: owner.id,
      planType: quote.planType,
      startDate: quote.startDate,
      endDate: quote.endDate,
      quantity: quote.quantity,
      unitPriceCents: quote.unitPriceCents,
      totalCents: quote.totalCents,
      guestName: data.guestName,
      guestPhone: data.guestPhone,
      guestApartment: data.guestApartment || null,
      vehiclePlate: data.vehiclePlate?.toUpperCase() || null,
      vehicleModel: data.vehicleModel || null,
      notes: data.notes || null,
      paymentProvider: paymentResult.provider,
      externalPaymentId: paymentResult.externalPaymentId,
      checkoutUrl: paymentResult.checkoutUrl,
      pixQrCode: paymentResult.pixQrCode,
      pixQrCodeBase64: paymentResult.pixQrCodeBase64,
      holdExpiresAt,
    });

    const whatsappUrl = buildWhatsappUrl({
      phone: owner.whatsapp,
      code: booking.code,
      spotTitle: spot.title,
      towerLabel: TOWER_LABELS[spot.tower],
      planType: booking.planType,
      startDate: booking.startDate,
      endDate: booking.endDate,
      quantity: booking.quantity,
      totalCents: booking.totalCents,
      guestName: booking.guestName,
      guestApartment: booking.guestApartment || undefined,
      vehicleModel: booking.vehicleModel || undefined,
      vehiclePlate: booking.vehiclePlate || undefined,
      paymentProviderLabel: PAYMENT_PROVIDER_LABELS[paymentResult.provider],
    });

    // Security [HIGH-01]: never leak private spotCode while booking is still PENDING
    const safeBooking = {
      ...booking,
      spotCode: spot.showSpotCodePublicly ? booking.spotCode : undefined,
    };

    return NextResponse.json(
      {
        booking: safeBooking,
        payment: paymentResult,
        whatsappUrl: paymentResult.autoConfirmSupported ? null : whatsappUrl,
      },
      { status: 201 }
    );
  } catch (error) {
    if (error instanceof Error && error.message === "DOUBLE_BOOKING_CONFLICT") {
      return NextResponse.json(
        {
          error:
            "As datas selecionadas acabaram de ser reservadas ou estão em processo de pagamento (hold de 10 min). Escolha outro período.",
        },
        { status: 409 }
      );
    }
    console.error("POST /api/bookings error:", error);
    const knownSafeError =
      error instanceof Error &&
      (error.message.includes("vaga") ||
        error.message.includes("data") ||
        error.message.includes("Data") ||
        error.message.includes("período") ||
        error.message.includes("pagamento") ||
        error.message.includes("NuPay") ||
        error.message.includes("Mercado Pago") ||
        error.message.includes("Apple Pay") ||
        error.message.includes("Pix"));

    return NextResponse.json(
      {
        error: knownSafeError
          ? error.message
          : "Não foi possível registrar sua reserva no momento. Tente novamente.",
      },
      { status: 400 }
    );
  }
}
