import { NextRequest, NextResponse } from "next/server";
import {
  checkLivePaymentStatus,
  refundExternalPayment,
} from "@/lib/payments";
import {
  checkRateLimit,
  getClientIp,
  maskBrazilianPhone,
  maskGuestName,
  maskVehiclePlate,
  NO_STORE_HEADERS,
  normalizeBrazilianPhone,
} from "@/lib/security";
import {
  findBookingsByGuestPhone,
  getBookingWithOwnerByCode,
  updateBookingStatus,
  type BookingLookupEntry,
} from "@/lib/store";
import {
  PAYMENT_PROVIDER_LABELS,
  TOWER_LABELS,
  type ReceiptDTO,
} from "@/lib/types";

export const dynamic = "force-dynamic";

function isOnlineAutoConfirmProvider(provider: string): boolean {
  return (
    provider === "MERCADOPAGO_PIX" ||
    provider === "MERCADOPAGO_CHECKOUT" ||
    provider === "APPLE_PAY" ||
    provider === "NUPAY"
  );
}

async function syncPendingBookingIfNeeded(
  entry: BookingLookupEntry
): Promise<BookingLookupEntry> {
  let { booking } = entry;
  if (
    booking.status !== "PENDING" ||
    !booking.externalPaymentId ||
    !isOnlineAutoConfirmProvider(booking.paymentProvider)
  ) {
    return entry;
  }

  const liveStatus = await checkLivePaymentStatus({
    provider: booking.paymentProvider,
    externalPaymentId: booking.externalPaymentId,
    bookingCode: booking.code,
    expectedTotalCents: booking.totalCents,
    owner: entry.owner,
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
        await refundExternalPayment({
          provider: booking.paymentProvider,
          externalPaymentId: booking.externalPaymentId,
          amountCents: booking.totalCents,
          owner: entry.owner,
        });
        const cancelled = await updateBookingStatus(booking.id, {
          status: "CANCELLED",
          paymentStatus: "CANCELLED",
        });
        if (cancelled) booking = cancelled;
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

  return { ...entry, booking };
}

function toReceiptDTO(entry: BookingLookupEntry): ReceiptDTO {
  const { booking, owner, spotTower, spotLevel } = entry;
  const isConfirmed = booking.status === "CONFIRMED";
  const isHoldStillValid =
    booking.status === "PENDING" &&
    (!booking.holdExpiresAt || new Date(booking.holdExpiresAt).getTime() > Date.now());

  const receiverLabel = owner?.isPrimaryAdmin
    ? "Proprietário Principal (0% comissão)"
    : owner?.name
      ? `${maskGuestName(owner.name)} (0% comissão)`
      : "Proprietário da Vaga (0% comissão)";

  return {
    code: booking.code,
    status: booking.status,
    paymentStatus: booking.paymentStatus,
    paymentProvider: booking.paymentProvider,
    paymentProviderLabel: PAYMENT_PROVIDER_LABELS[booking.paymentProvider],
    spotTitle: booking.spotTitle || "Vaga no Condomínio Alto dos Franceses",
    // Security [HIGH-01]: never expose private spotCode unless CONFIRMED
    spotCode: isConfirmed ? booking.spotCode || null : null,
    towerLabel: TOWER_LABELS[spotTower],
    spotLevel,
    planType: booking.planType,
    startDate: booking.startDate,
    endDate: booking.endDate,
    quantity: booking.quantity,
    unitPriceCents: booking.unitPriceCents,
    totalCents: booking.totalCents,
    commissionCents: booking.commissionCents,
    guestNameMasked: maskGuestName(booking.guestName),
    guestPhoneMasked: maskBrazilianPhone(booking.guestPhone),
    vehiclePlateMasked: maskVehiclePlate(booking.vehiclePlate),
    externalPaymentId: isConfirmed ? booking.externalPaymentId : null,
    paidAt: booking.paidAt,
    confirmedAt: booking.confirmedAt,
    createdAt: booking.createdAt,
    holdExpiresAt: booking.status === "PENDING" ? booking.holdExpiresAt : null,
    checkoutUrl: isHoldStillValid ? booking.checkoutUrl : null,
    pixQrCode: isHoldStillValid ? booking.pixQrCode : null,
    receiverLabel,
  };
}

export async function GET(request: NextRequest) {
  try {
    const ip = getClientIp(request);
    const rate = checkRateLimit({
      key: `receipt-lookup:${ip}`,
      limit: 20,
      windowMs: 15 * 60 * 1000,
    });
    if (!rate.allowed) {
      return NextResponse.json(
        { error: "Muitas consultas em sequência. Aguarde alguns minutos e tente novamente." },
        { status: 429, headers: { "Retry-After": String(rate.retryAfterSec) } }
      );
    }

    const code = request.nextUrl.searchParams.get("code")?.trim().toUpperCase();
    const phone = request.nextUrl.searchParams.get("phone")?.trim();

    if (code) {
      if (code.length > 32) {
        return NextResponse.json({ error: "Código de reserva inválido." }, { status: 400 });
      }
      const found = await getBookingWithOwnerByCode(code);
      if (!found) {
        return NextResponse.json(
          { error: "Nenhuma reserva encontrada com este código." },
          { status: 404 }
        );
      }
      const synced = await syncPendingBookingIfNeeded(found);
      return NextResponse.json(
        { receipts: [toReceiptDTO(synced)] },
        { headers: NO_STORE_HEADERS }
      );
    }

    if (!phone) {
      return NextResponse.json(
        { error: "Informe o número de celular com DDD para buscar seus comprovantes." },
        { status: 400 }
      );
    }

    const normalized = normalizeBrazilianPhone(phone);
    if (normalized.length < 10 || normalized.length > 11) {
      return NextResponse.json(
        { error: "Informe um número de celular válido com DDD (ex.: (98) 99999-0000)." },
        { status: 400 }
      );
    }

    const entries = await findBookingsByGuestPhone(normalized);
    // Sync at most the 3 most recent pending online bookings so lookup stays fast
    let pendingChecked = 0;
    const syncedEntries: BookingLookupEntry[] = [];
    for (const entry of entries) {
      if (
        entry.booking.status === "PENDING" &&
        pendingChecked < 3 &&
        entry.booking.externalPaymentId &&
        isOnlineAutoConfirmProvider(entry.booking.paymentProvider)
      ) {
        pendingChecked += 1;
        syncedEntries.push(await syncPendingBookingIfNeeded(entry));
      } else {
        syncedEntries.push(entry);
      }
    }

    return NextResponse.json(
      { receipts: syncedEntries.map(toReceiptDTO) },
      { headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    console.error("GET /api/receipts error:", error);
    return NextResponse.json(
      { error: "Não foi possível consultar seus comprovantes no momento." },
      { status: 500 }
    );
  }
}
