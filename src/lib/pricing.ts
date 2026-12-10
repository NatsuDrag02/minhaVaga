import {
  addDays,
  differenceInCalendarDays,
  format,
  isValid,
  parseISO,
} from "date-fns";
import { ptBR } from "date-fns/locale";
import type { BlockedRange, RentalPlan } from "./types";

const MAX_DAILY_RENTAL_DAYS = 365;

export function formatBRL(cents: number): string {
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
  }).format(cents / 100);
}

export function isValidIsoDate(isoDate: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return false;
  const parsed = parseISO(isoDate);
  if (!isValid(parsed)) return false;
  return format(parsed, "yyyy-MM-dd") === isoDate;
}

export function formatDateBR(isoDate: string): string {
  if (!isValidIsoDate(isoDate)) return isoDate;
  return format(parseISO(isoDate), "dd/MM/yyyy", { locale: ptBR });
}

export function formatDateShortBR(isoDate: string): string {
  if (!isValidIsoDate(isoDate)) return isoDate;
  return format(parseISO(isoDate), "dd MMM", { locale: ptBR });
}

export const CHECKIN_HOUR_LABEL = "12h";
export const CHECKOUT_HOUR_LABEL = "11h";

export function getCheckoutDateIso(endDateIso: string): string {
  if (!isValidIsoDate(endDateIso)) return endDateIso;
  return toIsoDate(addDays(parseISO(endDateIso), 1));
}

export function formatPeriodWithHoursBR(startDate: string, endDate: string): string {
  const checkoutDate = getCheckoutDateIso(endDate);
  return `${formatDateBR(startDate)} (${CHECKIN_HOUR_LABEL}) → ${formatDateBR(checkoutDate)} (${CHECKOUT_HOUR_LABEL})`;
}

export function toIsoDate(date: Date): string {
  return format(date, "yyyy-MM-dd");
}

/**
 * Always computes today's date in São Luís / Maranhão timezone (America/Fortaleza, UTC-3)
 * so UTC cloud hosts never reject same-day evening bookings (21:00–23:59 BRT).
 */
export function todayIso(): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Fortaleza",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
  } catch {
    return toIsoDate(new Date());
  }
}

export function computeMonthlyEndDate(startDateIso: string, months: number): string {
  if (!isValidIsoDate(startDateIso)) {
    throw new Error("Data inicial inválida.");
  }
  const start = parseISO(startDateIso);
  const clampedMonths = Math.min(12, Math.max(1, Math.floor(months)));
  const totalDays = clampedMonths * 30 - 1;
  return toIsoDate(addDays(start, totalDays));
}

export function computeDailyQuantity(startDateIso: string, endDateIso: string): number {
  if (!isValidIsoDate(startDateIso) || !isValidIsoDate(endDateIso)) {
    throw new Error("Datas informadas não existem no calendário.");
  }
  const start = parseISO(startDateIso);
  const end = parseISO(endDateIso);
  const diff = differenceInCalendarDays(end, start) + 1;
  if (!Number.isFinite(diff) || diff < 1) {
    throw new Error("A data final precisa ser igual ou posterior à data inicial.");
  }
  return diff;
}

export function rangesOverlap(
  aStart: string,
  aEnd: string,
  bStart: string,
  bEnd: string
): boolean {
  return aStart <= bEnd && bStart <= aEnd;
}

export function hasConflictWithUnavailable(
  startDate: string,
  endDate: string,
  unavailable: Pick<BlockedRange, "startDate" | "endDate">[]
): boolean {
  return unavailable.some((range) =>
    rangesOverlap(startDate, endDate, range.startDate, range.endDate)
  );
}

export function calculateRentalQuote(params: {
  planType: RentalPlan;
  startDate: string;
  endDate?: string;
  months?: number;
  dailyPriceCents: number | null;
  monthlyPriceCents: number | null;
  minDailyDays?: number;
}) {
  if (!isValidIsoDate(params.startDate)) {
    throw new Error("A data inicial informada é inválida.");
  }

  if (params.planType === "MONTHLY") {
    if (!params.monthlyPriceCents) {
      throw new Error("Esta vaga não está configurada para aluguel mensal.");
    }
    const months = Math.min(12, Math.max(1, Math.floor(params.months ?? 1)));
    const endDate = computeMonthlyEndDate(params.startDate, months);
    return {
      planType: "MONTHLY" as const,
      startDate: params.startDate,
      endDate,
      quantity: months,
      unitPriceCents: params.monthlyPriceCents,
      totalCents: params.monthlyPriceCents * months,
      commissionCents: 0,
    };
  }

  if (!params.dailyPriceCents) {
    throw new Error("Esta vaga não está configurada para diárias.");
  }
  const endDate = params.endDate || params.startDate;
  if (!isValidIsoDate(endDate)) {
    throw new Error("A data final informada é inválida.");
  }
  if (endDate < params.startDate) {
    throw new Error("A data final precisa ser igual ou posterior à data inicial.");
  }
  const quantity = computeDailyQuantity(params.startDate, endDate);
  if (quantity > MAX_DAILY_RENTAL_DAYS) {
    throw new Error(
      `O período máximo por reserva diária é de ${MAX_DAILY_RENTAL_DAYS} dias.`
    );
  }
  const minDays = params.minDailyDays ?? 1;
  if (quantity < minDays) {
    throw new Error(`O período mínimo para esta vaga é de ${minDays} diária(s).`);
  }

  return {
    planType: "DAILY" as const,
    startDate: params.startDate,
    endDate,
    quantity,
    unitPriceCents: params.dailyPriceCents,
    totalCents: params.dailyPriceCents * quantity,
    commissionCents: 0,
  };
}

export function normalizeBrPhoneForWa(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  if (digits.length === 10 || digits.length === 11) {
    return `55${digits}`;
  }
  return digits;
}

export function buildWhatsappUrl(params: {
  phone?: string;
  code?: string;
  spotTitle: string;
  towerLabel: string;
  planType: RentalPlan;
  startDate: string;
  endDate: string;
  quantity: number;
  totalCents: number;
  guestName?: string;
  guestApartment?: string;
  vehicleModel?: string;
  vehiclePlate?: string;
  paymentProviderLabel?: string;
}) {
  const rawPhone =
    params.phone || process.env.NEXT_PUBLIC_WHATSAPP_NUMBER || "5598999990000";
  const cleanPhone = normalizeBrPhoneForWa(rawPhone);

  const planLabel =
    params.planType === "MONTHLY"
      ? `Mensal (${params.quantity} ${params.quantity === 1 ? "mês" : "meses"})`
      : `Diária (${params.quantity} ${params.quantity === 1 ? "dia" : "dias"})`;

  const lines = [
    "Olá! Gostaria de tratar sobre uma reserva de vaga no *Condomínio Alto dos Franceses*.",
    "",
    params.code ? `*Código:* ${params.code}` : null,
    `*Vaga:* ${params.spotTitle} (${params.towerLabel})`,
    `*Modalidade:* ${planLabel}`,
    `*Entrada:* ${formatDateBR(params.startDate)} a partir das ${CHECKIN_HOUR_LABEL}`,
    `*Saída:* ${formatDateBR(getCheckoutDateIso(params.endDate))} até ${CHECKOUT_HOUR_LABEL}`,
    `*Valor total:* ${formatBRL(params.totalCents)}`,
    params.paymentProviderLabel
      ? `*Pagamento:* ${params.paymentProviderLabel}`
      : null,
    params.guestName ? `*Nome:* ${params.guestName}` : null,
    params.guestApartment ? `*Apto / Bloco:* ${params.guestApartment}` : null,
    params.vehicleModel || params.vehiclePlate
      ? `*Veículo:* ${[params.vehicleModel, params.vehiclePlate].filter(Boolean).join(" — ")}`
      : null,
  ].filter((line): line is string => line !== null);

  return `https://wa.me/${cleanPhone}?text=${encodeURIComponent(lines.join("\n"))}`;
}
