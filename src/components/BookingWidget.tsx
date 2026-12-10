"use client";

import { useEffect, useMemo, useState } from "react";
import { addDays } from "date-fns";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Copy,
  CreditCard,
  ExternalLink,
  KeyRound,
  Loader2,
  MessageCircle,
  QrCode,
  ShieldCheck,
  Smartphone,
  Wallet,
} from "lucide-react";
import { AvailabilityCalendar } from "./AvailabilityCalendar";
import {
  buildWhatsappUrl,
  calculateRentalQuote,
  computeMonthlyEndDate,
  formatBRL,
  formatDateBR,
  hasConflictWithUnavailable,
  toIsoDate,
} from "@/lib/pricing";
import type {
  BookingRecord,
  PaymentProvider,
  PublicSpotDTO,
  RentalPlan,
} from "@/lib/types";

interface BookingWidgetProps {
  spot: PublicSpotDTO;
  onBookingCreated?: () => void;
}

interface CreatedBookingState {
  booking: BookingRecord;
  payment: {
    provider: PaymentProvider;
    checkoutUrl: string | null;
    pixQrCode: string | null;
    pixQrCodeBase64: string | null;
    receiverLabel: string;
    autoConfirmSupported: boolean;
    note: string;
  };
  whatsappUrl: string | null;
}

function findNextAvailableDate(spot: PublicSpotDTO, spanDays: number): string {
  for (let offset = 0; offset < 90; offset++) {
    const start = toIsoDate(addDays(new Date(), offset));
    const end = toIsoDate(addDays(new Date(), offset + spanDays - 1));
    if (!hasConflictWithUnavailable(start, end, spot.unavailableRanges)) {
      return start;
    }
  }
  return toIsoDate(new Date());
}

function pickDefaultProvider(spot: PublicSpotDTO): PaymentProvider {
  if (spot.ownerSummary.supportsMercadoPago) return "MERCADOPAGO_PIX";
  if (spot.ownerSummary.supportsApplePay) return "APPLE_PAY";
  if (spot.ownerSummary.supportsNuPay) return "NUPAY";
  if (spot.ownerSummary.supportsPixDirect) return "PIX_MANUAL";
  return "WHATSAPP_MANUAL";
}

export function BookingWidget({ spot, onBookingCreated }: BookingWidgetProps) {
  const defaultPlan: RentalPlan = spot.dailyPriceCents ? "DAILY" : "MONTHLY";
  const [planType, setPlanType] = useState<RentalPlan>(defaultPlan);
  const [monthsCount, setMonthsCount] = useState<number>(1);
  const [startDate, setStartDate] = useState<string>(() =>
    findNextAvailableDate(spot, defaultPlan === "MONTHLY" ? 30 : 1)
  );
  const [endDate, setEndDate] = useState<string>(() => {
    const first = findNextAvailableDate(spot, defaultPlan === "MONTHLY" ? 30 : 1);
    return defaultPlan === "MONTHLY" ? computeMonthlyEndDate(first, 1) : first;
  });

  const [paymentProvider, setPaymentProvider] = useState<PaymentProvider>(() =>
    pickDefaultProvider(spot)
  );

  const [step, setStep] = useState<1 | 2>(1);
  const [showOptionalDetails, setShowOptionalDetails] = useState(false);
  const [guestName, setGuestName] = useState("");
  const [guestPhone, setGuestPhone] = useState("");
  const [guestApartment, setGuestApartment] = useState("");
  const [vehicleModel, setVehicleModel] = useState("");
  const [vehiclePlate, setVehiclePlate] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [createdResult, setCreatedResult] = useState<CreatedBookingState | null>(null);
  const [confirmedSpotCode, setConfirmedSpotCode] = useState<string | null>(null);
  const [isConfirmedLive, setIsConfirmedLive] = useState(false);
  const [pollingConflictMsg, setPollingConflictMsg] = useState<string | null>(null);
  const [holdRemainingSec, setHoldRemainingSec] = useState<number | null>(null);
  const [copiedPix, setCopiedPix] = useState(false);

  // Reset state when user switches parking spot
  useEffect(() => {
    const nextPlan: RentalPlan = spot.dailyPriceCents ? "DAILY" : "MONTHLY";
    const first = findNextAvailableDate(spot, nextPlan === "MONTHLY" ? 30 : 1);
    setPlanType(nextPlan);
    setMonthsCount(1);
    setStartDate(first);
    setEndDate(nextPlan === "MONTHLY" ? computeMonthlyEndDate(first, 1) : first);
    setPaymentProvider(pickDefaultProvider(spot));
    setStep(1);
    setShowOptionalDetails(false);
    setErrorMsg(null);
    setCreatedResult(null);
    setConfirmedSpotCode(null);
    setIsConfirmedLive(false);
    setPollingConflictMsg(null);
  }, [spot.id]);

  // Automatic real-time confirmation polling for Mercado Pago, Apple Pay, and NuPay
  useEffect(() => {
    if (
      !createdResult ||
      !createdResult.payment.autoConfirmSupported ||
      isConfirmedLive ||
      pollingConflictMsg
    ) {
      return;
    }

    const code = createdResult.booking.code;
    const poll = async () => {
      try {
        const res = await fetch(`/api/bookings?code=${encodeURIComponent(code)}`, {
          cache: "no-store",
        });
        if (res.status === 409) {
          const conflictData = (await res.json().catch(() => ({}))) as {
            error?: string;
          };
          setPollingConflictMsg(
            conflictData.error ||
              "As datas foram confirmadas por outra reserva concorrente. Contate o anunciante."
          );
          return;
        }
        if (!res.ok) return;
        const statusData = (await res.json()) as {
          status: string;
          spotCode: string | null;
        };
        if (statusData.status === "CONFIRMED") {
          setIsConfirmedLive(true);
          setConfirmedSpotCode(statusData.spotCode);
          onBookingCreated?.();
        }
      } catch {
        // ignore transient polling error
      }
    };

    const interval = setInterval(poll, 4500);
    return () => clearInterval(interval);
  }, [createdResult, isConfirmedLive, pollingConflictMsg, onBookingCreated]);

  // Live 10-minute hold countdown timer for online checkout
  useEffect(() => {
    const expiresIso = createdResult?.booking.holdExpiresAt;
    if (!expiresIso || isConfirmedLive) {
      setHoldRemainingSec(null);
      return;
    }
    const updateTimer = () => {
      const rem = Math.max(
        0,
        Math.floor((new Date(expiresIso).getTime() - Date.now()) / 1000)
      );
      setHoldRemainingSec(rem);
    };
    updateTimer();
    const timer = setInterval(updateTimer, 1000);
    return () => clearInterval(timer);
  }, [createdResult?.booking.holdExpiresAt, isConfirmedLive]);

  const handlePlanChange = (nextPlan: RentalPlan) => {
    setPlanType(nextPlan);
    setErrorMsg(null);
    const span = nextPlan === "MONTHLY" ? monthsCount * 30 : 1;
    const first = findNextAvailableDate(spot, span);
    setStartDate(first);
    setEndDate(
      nextPlan === "MONTHLY" ? computeMonthlyEndDate(first, monthsCount) : first
    );
  };

  const handleMonthsChange = (nextMonths: number) => {
    setMonthsCount(nextMonths);
    const nextEnd = computeMonthlyEndDate(startDate, nextMonths);
    if (!hasConflictWithUnavailable(startDate, nextEnd, spot.unavailableRanges)) {
      setEndDate(nextEnd);
      setErrorMsg(null);
    } else {
      const nextStart = findNextAvailableDate(spot, nextMonths * 30);
      setStartDate(nextStart);
      setEndDate(computeMonthlyEndDate(nextStart, nextMonths));
    }
  };

  const quoteState = useMemo(() => {
    try {
      const quote = calculateRentalQuote({
        planType,
        startDate,
        endDate,
        months: monthsCount,
        dailyPriceCents: spot.dailyPriceCents,
        monthlyPriceCents: spot.monthlyPriceCents,
        minDailyDays: spot.minDailyDays,
      });
      const conflict = hasConflictWithUnavailable(
        quote.startDate,
        quote.endDate,
        spot.unavailableRanges
      );
      return { quote, conflict, error: null as string | null };
    } catch (e) {
      return {
        quote: null,
        conflict: false,
        error: e instanceof Error ? e.message : "Período inválido",
      };
    }
  }, [planType, startDate, endDate, monthsCount, spot]);

  const previewWhatsappUrl = useMemo(() => {
    if (!quoteState.quote) return "#";
    return buildWhatsappUrl({
      spotTitle: spot.title,
      towerLabel: spot.towerLabel,
      planType: quoteState.quote.planType,
      startDate: quoteState.quote.startDate,
      endDate: quoteState.quote.endDate,
      quantity: quoteState.quote.quantity,
      totalCents: quoteState.quote.totalCents,
      guestName: guestName.trim() || undefined,
      guestApartment: guestApartment.trim() || undefined,
      vehicleModel: vehicleModel.trim() || undefined,
      vehiclePlate: vehiclePlate.trim() || undefined,
    });
  }, [quoteState.quote, spot, guestName, guestApartment, vehicleModel, vehiclePlate]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!quoteState.quote) {
      setErrorMsg(quoteState.error || "Selecione um período válido.");
      return;
    }
    if (quoteState.conflict) {
      setErrorMsg("Há datas ocupadas dentro do período escolhido. Ajuste o calendário.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/bookings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          spotId: spot.id,
          planType,
          startDate: quoteState.quote.startDate,
          endDate: quoteState.quote.endDate,
          months: planType === "MONTHLY" ? monthsCount : undefined,
          guestName,
          guestPhone,
          guestApartment: guestApartment || undefined,
          vehicleModel: vehicleModel || undefined,
          vehiclePlate: vehiclePlate || undefined,
          paymentProvider,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setErrorMsg(json.error || "Não foi possível registrar a reserva.");
        return;
      }

      setCreatedResult(json as CreatedBookingState);
      setIsConfirmedLive(false);
      setConfirmedSpotCode(null);
      onBookingCreated?.();
    } catch {
      setErrorMsg("Falha de conexão ao enviar reserva. Tente novamente.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopyPix = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedPix(true);
      setTimeout(() => setCopiedPix(false), 2400);
    } catch {
      // ignore clipboard errors
    }
  };

  if (createdResult) {
    const { booking, payment, whatsappUrl } = createdResult;

    if (isConfirmedLive) {
      return (
        <div className="rounded-2xl border border-[#b7ddd6] bg-white p-5 shadow-[0_12px_32px_rgba(23,24,26,0.08)] sm:p-6">
          <div className="flex items-start justify-between gap-3">
            <div>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#dcfce7] px-3 py-1 text-xs font-bold text-[#166534]">
                <CheckCircle2 className="h-3.5 w-3.5" />
                Reserva Confirmada • {booking.code}
              </span>
              <h3 className="mt-2.5 text-lg font-extrabold tracking-tight text-[#17181a]">
                Pagamento aprovado automaticamente
              </h3>
            </div>
            <button
              type="button"
              onClick={() => {
                const first = findNextAvailableDate(
                  spot,
                  planType === "MONTHLY" ? monthsCount * 30 : 1
                );
                setStartDate(first);
                setEndDate(
                  planType === "MONTHLY"
                    ? computeMonthlyEndDate(first, monthsCount)
                    : first
                );
                setCreatedResult(null);
                setIsConfirmedLive(false);
                setPollingConflictMsg(null);
              }}
              className="text-xs font-semibold text-[#6e747c] underline underline-offset-4 hover:text-[#17181a]"
            >
              Nova reserva
            </button>
          </div>

          {confirmedSpotCode && (
            <div className="mt-4 rounded-xl border border-[#b7ddd6] bg-[#eef7f5] p-4 text-center">
              <span className="block text-[11px] font-bold uppercase tracking-wide text-[#0f766e]">
                Número da vaga liberada
              </span>
              <span className="mt-1 inline-flex items-center gap-2 font-mono text-2xl font-extrabold text-[#17181a]">
                <KeyRound className="h-5 w-5 text-[#c84b31]" />
                {confirmedSpotCode}
              </span>
              <p className="mt-1 text-xs text-[#255751]">
                Datas bloqueadas no calendário. Não é necessário confirmar pelo WhatsApp.
              </p>
            </div>
          )}

          <div className="mt-4 rounded-xl border border-[#ece7df] bg-[#faf8f5] p-3.5 text-sm">
            <div className="flex justify-between gap-2 text-[#4e5359]">
              <span>Período confirmado</span>
              <span className="tabular-nums font-semibold text-[#17181a]">
                {formatDateBR(booking.startDate)} → {formatDateBR(booking.endDate)}
              </span>
            </div>
            <div className="mt-1.5 flex justify-between gap-2 text-[#4e5359]">
              <span>Valor pago</span>
              <span className="tabular-nums font-bold text-[#17181a]">
                {formatBRL(booking.totalCents)}
              </span>
            </div>
          </div>
        </div>
      );
    }

    return (
      <div className="rounded-2xl border border-[#dfd8cc] bg-white p-5 shadow-[0_12px_32px_rgba(23,24,26,0.08)] sm:p-6">
        <div className="flex items-start justify-between gap-3">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#fef3c7] px-2.5 py-1 text-xs font-semibold text-[#92400e]">
              <Clock className="h-3.5 w-3.5" />
              Aguardando Pagamento • {booking.code}
            </span>
            <h3 className="mt-2.5 text-lg font-bold tracking-tight text-[#17181a]">
              Finalize o pagamento para confirmar
            </h3>
            {holdRemainingSec !== null && (
              <p className="tabular-nums mt-1 text-xs font-semibold text-[#0f766e]">
                {holdRemainingSec > 0
                  ? `Datas reservadas exclusivamente para você por ${String(
                      Math.floor(holdRemainingSec / 60)
                    ).padStart(2, "0")}:${String(holdRemainingSec % 60).padStart(2, "0")}`
                  : "Tempo de reserva temporária expirado — conclua rápido ou gere nova solicitação."}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={() => setCreatedResult(null)}
            className="text-xs font-semibold text-[#6e747c] underline underline-offset-4 hover:text-[#17181a]"
          >
            Alterar
          </button>
        </div>

        <div className="mt-4 rounded-xl border border-[#ece7df] bg-[#faf8f5] p-3.5 text-sm">
          <div className="flex justify-between gap-2 text-[#4e5359]">
            <span>Período</span>
            <span className="tabular-nums font-semibold text-[#17181a]">
              {formatDateBR(booking.startDate)} → {formatDateBR(booking.endDate)}
            </span>
          </div>
          <div className="mt-1.5 flex justify-between gap-2 text-[#4e5359]">
            <span>Modalidade</span>
            <span className="font-semibold text-[#17181a]">
              {booking.planType === "MONTHLY"
                ? `Mensal (${booking.quantity} ${booking.quantity === 1 ? "mês" : "meses"})`
                : `Diária (${booking.quantity} ${booking.quantity === 1 ? "dia" : "dias"})`}
            </span>
          </div>
          <div className="mt-1.5 flex justify-between gap-2 text-[#4e5359]">
            <span>Recebedor</span>
            <span className="text-right font-medium text-[#0f766e]">
              {payment.receiverLabel}
            </span>
          </div>
          <div className="mt-2.5 flex justify-between border-t border-[#e5e0d8] pt-2.5 text-base font-bold text-[#17181a]">
            <span>Total a pagar</span>
            <span className="tabular-nums">{formatBRL(booking.totalCents)}</span>
          </div>
        </div>

        {payment.pixQrCode && (
          <div className="mt-4 rounded-xl border border-[#d6e7e3] bg-[#f4faf8] p-4">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-[#0f766e]">
              <QrCode className="h-4 w-4" />
              Pix Copia e Cola
            </span>

            {payment.pixQrCodeBase64 && (
              <div className="my-3 flex justify-center">
                <img
                  src={`data:image/png;base64,${payment.pixQrCodeBase64}`}
                  alt="QR Code Pix para pagamento da vaga"
                  className="h-44 w-44 rounded-lg border border-[#d6e7e3] bg-white p-2"
                />
              </div>
            )}

            <div className="mt-2.5 flex items-center gap-2">
              <input
                type="text"
                readOnly
                value={payment.pixQrCode}
                aria-label="Código Pix Copia e Cola"
                className="w-full rounded-lg border border-[#cfe0dc] bg-white px-2.5 py-2 font-mono text-[11px] text-[#17181a]"
              />
              <button
                type="button"
                onClick={() => handleCopyPix(payment.pixQrCode!)}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[#0f766e] px-3 py-2 text-xs font-semibold text-white transition hover:bg-[#0d625b]"
              >
                {copiedPix ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedPix ? "Copiado" : "Copiar"}
              </button>
            </div>
          </div>
        )}

        {payment.checkoutUrl && (
          <a
            href={payment.checkoutUrl}
            target="_blank"
            rel="noopener noreferrer"
            className={`mt-4 flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3.5 text-sm font-bold text-white transition ${
              payment.provider === "APPLE_PAY"
                ? "bg-[#17181a] hover:bg-[#2b2e33]"
                : payment.provider === "NUPAY"
                  ? "bg-[#820ad1] hover:bg-[#6d08b0]"
                  : "bg-[#009ee3] hover:bg-[#0089c7]"
            }`}
          >
            {payment.provider === "APPLE_PAY" ? (
              <>
                <Smartphone className="h-4 w-4" />
                Pagar com Apple Pay / Cartão
              </>
            ) : payment.provider === "NUPAY" ? (
              <>
                <Wallet className="h-4 w-4" />
                Autorizar no app Nubank (NuPay)
              </>
            ) : (
              <>
                <CreditCard className="h-4 w-4" />
                Pagar no Mercado Pago
              </>
            )}
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        )}

        <p className="mt-3 text-xs leading-relaxed text-[#5c6269]">{payment.note}</p>

        {pollingConflictMsg ? (
          <div
            role="alert"
            className="mt-4 rounded-xl border border-[#f0d5d5] bg-[#fef2f2] px-3.5 py-3 text-xs font-semibold text-[#b91c1c]"
          >
            {pollingConflictMsg}
          </div>
        ) : payment.autoConfirmSupported ? (
          <div className="mt-4 flex items-center gap-2.5 rounded-xl border border-[#d6e7e3] bg-[#f4faf8] px-3.5 py-3 text-xs font-semibold text-[#0f524c]">
            <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[#0f766e]" />
            <span>
              Verificando confirmação automática via API. Assim que pago, a vaga é
              confirmada aqui na tela — sem precisar de WhatsApp.
            </span>
          </div>
        ) : (
          whatsappUrl && (
            <a
              href={whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-[#15803d] px-4 py-3.5 text-sm font-bold text-white transition hover:bg-[#166534]"
            >
              <MessageCircle className="h-4 w-4" />
              Enviar solicitação pelo WhatsApp
            </a>
          )
        )}
      </div>
    );
  }

  return (
    <div
      id="booking-panel"
      className="scroll-mt-20 rounded-2xl border border-[#dfd8cc] bg-white p-4 shadow-[0_10px_28px_rgba(23,24,26,0.07)] sm:p-5"
    >
      {/* Cabeçalho enxuto: vaga ativa + passo atual */}
      <div className="flex items-center justify-between gap-2 border-b border-[#ece7df] pb-3">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 truncate text-xs font-bold text-[#17181a]">
            <span className="h-2 w-2 shrink-0 rounded-full bg-[#c84b31]" />
            <span className="truncate">{spot.title}</span>
          </p>
          <p className="mt-0.5 text-[11px] text-[#5c6269]">
            Etapa {step} de 2 • {step === 1 ? "Escolha as datas" : "Dados e pagamento"}
          </p>
        </div>
        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#eef7f5] px-2.5 py-1 text-[11px] font-semibold text-[#0f766e]">
          <ShieldCheck className="h-3.5 w-3.5" />
          Sem comissão
        </span>
      </div>

      {step === 1 ? (
        <div className="mt-3.5">
          <div className="flex items-baseline justify-between gap-2">
            <div>
              <span className="tabular-nums text-2xl font-extrabold tracking-tight text-[#17181a]">
                {planType === "MONTHLY" && spot.monthlyPriceCents
                  ? formatBRL(spot.monthlyPriceCents)
                  : spot.dailyPriceCents
                    ? formatBRL(spot.dailyPriceCents)
                    : "Sob consulta"}
              </span>
              <span className="ml-1.5 text-xs font-medium text-[#5c6269]">
                {planType === "MONTHLY" ? "/ mês (30 dias)" : "/ diária"}
              </span>
            </div>
          </div>

          {/* Seletor Diária vs Mensalidade */}
          <div className="mt-3 grid grid-cols-2 gap-1 rounded-xl bg-[#f2ede5] p-1">
            <button
              type="button"
              disabled={!spot.dailyPriceCents}
              onClick={() => handlePlanChange("DAILY")}
              className={`rounded-lg py-2 text-xs font-bold transition ${
                planType === "DAILY"
                  ? "bg-white text-[#17181a] shadow-xs"
                  : "text-[#5c6269] hover:text-[#17181a] disabled:opacity-40"
              }`}
            >
              Diária {spot.dailyPriceCents ? `• ${formatBRL(spot.dailyPriceCents)}` : ""}
            </button>
            <button
              type="button"
              disabled={!spot.monthlyPriceCents}
              onClick={() => handlePlanChange("MONTHLY")}
              className={`rounded-lg py-2 text-xs font-bold transition ${
                planType === "MONTHLY"
                  ? "bg-white text-[#17181a] shadow-xs"
                  : "text-[#5c6269] hover:text-[#17181a] disabled:opacity-40"
              }`}
            >
              Mensal {spot.monthlyPriceCents ? `• ${formatBRL(spot.monthlyPriceCents)}` : ""}
            </button>
          </div>

          {planType === "MONTHLY" && (
            <div className="mt-2.5 flex items-center justify-between gap-2 rounded-xl border border-[#ece7df] bg-[#faf8f5] px-3 py-2">
              <label
                htmlFor="months-select"
                className="text-xs font-semibold text-[#4e5359]"
              >
                Duração do plano
              </label>
              <select
                id="months-select"
                value={monthsCount}
                onChange={(e) => handleMonthsChange(Number(e.target.value))}
                className="rounded-lg border border-[#dfd8cc] bg-white px-2.5 py-1 text-xs font-semibold text-[#17181a]"
              >
                {[1, 2, 3, 6, 12].map((m) => (
                  <option key={m} value={m}>
                    {m} {m === 1 ? "mês (30 dias)" : `meses (${m * 30} dias)`}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Calendário interativo */}
          <div className="mt-3">
            <AvailabilityCalendar
              planType={planType}
              monthsCount={monthsCount}
              startDate={startDate}
              endDate={endDate}
              unavailableRanges={spot.unavailableRanges}
              onSelectRange={(s, e) => {
                setStartDate(s);
                setEndDate(e);
                setErrorMsg(null);
              }}
            />
          </div>

          {/* Resumo compacto em 1 bloco */}
          {quoteState.quote && (
            <div className="mt-3 flex items-center justify-between gap-3 rounded-xl border border-[#ece7df] bg-[#faf8f5] px-3.5 py-2.5">
              <div className="min-w-0">
                <span className="tabular-nums block text-xs font-bold text-[#17181a]">
                  {formatDateBR(quoteState.quote.startDate)}
                  {quoteState.quote.endDate !== quoteState.quote.startDate
                    ? ` → ${formatDateBR(quoteState.quote.endDate)}`
                    : ""}
                </span>
                <span className="tabular-nums block text-[11px] text-[#5c6269]">
                  {quoteState.quote.quantity}{" "}
                  {quoteState.quote.planType === "MONTHLY"
                    ? quoteState.quote.quantity === 1
                      ? "mês"
                      : "meses"
                    : quoteState.quote.quantity === 1
                      ? "diária"
                      : "diárias"}{" "}
                  • Taxa R$ 0,00
                </span>
              </div>
              <span className="tabular-nums shrink-0 text-lg font-extrabold text-[#17181a]">
                {formatBRL(quoteState.quote.totalCents)}
              </span>
            </div>
          )}

          {quoteState.conflict && (
            <p className="mt-2 rounded-lg bg-[#fef2f2] px-3 py-2 text-xs font-medium text-[#b91c1c]">
              Período cruza data ocupada. Escolha outra data livre.
            </p>
          )}

          <button
            type="button"
            disabled={quoteState.conflict || !quoteState.quote}
            onClick={() => {
              setErrorMsg(null);
              setStep(2);
            }}
            className="mt-3.5 flex w-full items-center justify-center gap-2 rounded-xl bg-[#c84b31] px-4 py-3.5 text-sm font-bold text-white transition hover:bg-[#a63b24] active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50"
          >
            Continuar reserva
            {quoteState.quote ? ` • ${formatBRL(quoteState.quote.totalCents)}` : ""}
            <ArrowRight className="h-4 w-4" />
          </button>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="mt-3.5 space-y-3">
          {/* Resumo clicável para voltar às datas */}
          {quoteState.quote && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-[#ece7df] bg-[#faf8f5] px-3 py-2">
              <button
                type="button"
                onClick={() => setStep(1)}
                className="inline-flex items-center gap-1 text-xs font-bold text-[#c84b31] hover:underline"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Alterar datas
              </button>
              <span className="tabular-nums text-xs font-bold text-[#17181a]">
                {formatDateBR(quoteState.quote.startDate)}
                {quoteState.quote.endDate !== quoteState.quote.startDate
                  ? ` – ${formatDateBR(quoteState.quote.endDate)}`
                  : ""}{" "}
                • {formatBRL(quoteState.quote.totalCents)}
              </span>
            </div>
          )}

          {/* Apenas os 2 campos essenciais visíveis */}
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div>
              <label
                htmlFor="guest-name"
                className="mb-1 block text-xs font-semibold text-[#4e5359]"
              >
                Seu nome *
              </label>
              <input
                id="guest-name"
                type="text"
                required
                value={guestName}
                onChange={(e) => setGuestName(e.target.value)}
                placeholder="Ex.: Ana Paula"
                className="w-full rounded-lg border border-[#dcd5c9] bg-white px-3 py-2.5 text-sm text-[#17181a] placeholder:text-[#989288] focus:border-[#c84b31] focus:outline-none"
              />
            </div>
            <div>
              <label
                htmlFor="guest-phone"
                className="mb-1 block text-xs font-semibold text-[#4e5359]"
              >
                WhatsApp *
              </label>
              <input
                id="guest-phone"
                type="tel"
                required
                value={guestPhone}
                onChange={(e) => setGuestPhone(e.target.value)}
                placeholder="(98) 99999-0000"
                className="w-full rounded-lg border border-[#dcd5c9] bg-white px-3 py-2.5 text-sm text-[#17181a] placeholder:text-[#989288] focus:border-[#c84b31] focus:outline-none"
              />
            </div>
          </div>

          {/* Dados opcionais recolhidos por padrão para não poluir mobile */}
          <div>
            <button
              type="button"
              onClick={() => setShowOptionalDetails((v) => !v)}
              aria-expanded={showOptionalDetails}
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#4e5359] hover:text-[#17181a]"
            >
              <ChevronDown
                className={`h-3.5 w-3.5 transition-transform ${
                  showOptionalDetails ? "rotate-180" : ""
                }`}
              />
              Informar apartamento e veículo (opcional)
            </button>

            {showOptionalDetails && (
              <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
                <div>
                  <label
                    htmlFor="guest-apt"
                    className="mb-1 block text-[11px] font-semibold text-[#4e5359]"
                  >
                    Apto / Torre
                  </label>
                  <input
                    id="guest-apt"
                    type="text"
                    value={guestApartment}
                    onChange={(e) => setGuestApartment(e.target.value)}
                    placeholder="Rio Sena 802"
                    className="w-full rounded-lg border border-[#dcd5c9] bg-white px-2.5 py-2 text-xs text-[#17181a] placeholder:text-[#989288] focus:border-[#c84b31] focus:outline-none"
                  />
                </div>
                <div>
                  <label
                    htmlFor="vehicle-model"
                    className="mb-1 block text-[11px] font-semibold text-[#4e5359]"
                  >
                    Carro / Cor
                  </label>
                  <input
                    id="vehicle-model"
                    type="text"
                    value={vehicleModel}
                    onChange={(e) => setVehicleModel(e.target.value)}
                    placeholder="Onix Prata"
                    className="w-full rounded-lg border border-[#dcd5c9] bg-white px-2.5 py-2 text-xs text-[#17181a] placeholder:text-[#989288] focus:border-[#c84b31] focus:outline-none"
                  />
                </div>
                <div>
                  <label
                    htmlFor="vehicle-plate"
                    className="mb-1 block text-[11px] font-semibold text-[#4e5359]"
                  >
                    Placa
                  </label>
                  <input
                    id="vehicle-plate"
                    type="text"
                    value={vehiclePlate}
                    onChange={(e) => setVehiclePlate(e.target.value.toUpperCase())}
                    placeholder="SLZ-4A21"
                    className="w-full rounded-lg border border-[#dcd5c9] bg-white px-2.5 py-2 text-xs uppercase text-[#17181a] placeholder:text-[#989288] focus:border-[#c84b31] focus:outline-none"
                  />
                </div>
              </div>
            )}
          </div>

          {/* Forma de pagamento */}
          <fieldset className="pt-0.5">
            <legend className="mb-1.5 text-xs font-semibold text-[#4e5359]">
              Pagamento (confirmação imediata)
            </legend>
            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
              {spot.ownerSummary.supportsMercadoPago && (
                <label
                  className={`flex cursor-pointer items-center gap-2 rounded-xl border px-3 py-2.5 text-xs transition ${
                    paymentProvider === "MERCADOPAGO_PIX"
                      ? "border-[#c84b31] bg-[#fdf4f1]"
                      : "border-[#e5e0d8] bg-white hover:bg-[#faf8f5]"
                  }`}
                >
                  <input
                    type="radio"
                    name="paymentProvider"
                    checked={paymentProvider === "MERCADOPAGO_PIX"}
                    onChange={() => setPaymentProvider("MERCADOPAGO_PIX")}
                    className="accent-[#c84b31]"
                  />
                  <QrCode className="h-3.5 w-3.5 shrink-0 text-[#0f766e]" />
                  <span className="font-semibold text-[#17181a]">Pix (Mercado Pago)</span>
                </label>
              )}

              {spot.ownerSummary.supportsApplePay && (
                <label
                  className={`flex cursor-pointer items-center gap-2 rounded-xl border px-3 py-2.5 text-xs transition ${
                    paymentProvider === "APPLE_PAY"
                      ? "border-[#c84b31] bg-[#fdf4f1]"
                      : "border-[#e5e0d8] bg-white hover:bg-[#faf8f5]"
                  }`}
                >
                  <input
                    type="radio"
                    name="paymentProvider"
                    checked={paymentProvider === "APPLE_PAY"}
                    onChange={() => setPaymentProvider("APPLE_PAY")}
                    className="accent-[#c84b31]"
                  />
                  <Smartphone className="h-3.5 w-3.5 shrink-0 text-[#17181a]" />
                  <span className="font-semibold text-[#17181a]">Apple Pay / Cartão</span>
                </label>
              )}

              {spot.ownerSummary.supportsNuPay && (
                <label
                  className={`flex cursor-pointer items-center gap-2 rounded-xl border px-3 py-2.5 text-xs transition ${
                    paymentProvider === "NUPAY"
                      ? "border-[#c84b31] bg-[#fdf4f1]"
                      : "border-[#e5e0d8] bg-white hover:bg-[#faf8f5]"
                  }`}
                >
                  <input
                    type="radio"
                    name="paymentProvider"
                    checked={paymentProvider === "NUPAY"}
                    onChange={() => setPaymentProvider("NUPAY")}
                    className="accent-[#c84b31]"
                  />
                  <Wallet className="h-3.5 w-3.5 shrink-0 text-[#820ad1]" />
                  <span className="font-semibold text-[#17181a]">NuPay (Nubank)</span>
                </label>
              )}

              {spot.ownerSummary.supportsMercadoPago && (
                <label
                  className={`flex cursor-pointer items-center gap-2 rounded-xl border px-3 py-2.5 text-xs transition ${
                    paymentProvider === "MERCADOPAGO_CHECKOUT"
                      ? "border-[#c84b31] bg-[#fdf4f1]"
                      : "border-[#e5e0d8] bg-white hover:bg-[#faf8f5]"
                  }`}
                >
                  <input
                    type="radio"
                    name="paymentProvider"
                    checked={paymentProvider === "MERCADOPAGO_CHECKOUT"}
                    onChange={() => setPaymentProvider("MERCADOPAGO_CHECKOUT")}
                    className="accent-[#c84b31]"
                  />
                  <CreditCard className="h-3.5 w-3.5 shrink-0 text-[#009ee3]" />
                  <span className="font-semibold text-[#17181a]">Cartão / Saldo Mercado Pago</span>
                </label>
              )}

              {spot.ownerSummary.supportsPixDirect && (
                <label
                  className={`flex cursor-pointer items-center gap-2 rounded-xl border px-3 py-2.5 text-xs transition sm:col-span-2 ${
                    paymentProvider === "PIX_MANUAL"
                      ? "border-[#c84b31] bg-[#fdf4f1]"
                      : "border-[#e5e0d8] bg-white hover:bg-[#faf8f5]"
                  }`}
                >
                  <input
                    type="radio"
                    name="paymentProvider"
                    checked={paymentProvider === "PIX_MANUAL"}
                    onChange={() => setPaymentProvider("PIX_MANUAL")}
                    className="accent-[#c84b31]"
                  />
                  <QrCode className="h-3.5 w-3.5 shrink-0 text-[#0f766e]" />
                  <span className="font-semibold text-[#17181a]">Pix direto ao proprietário</span>
                </label>
              )}

              <label
                className={`flex cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 text-xs transition sm:col-span-2 ${
                  paymentProvider === "WHATSAPP_MANUAL"
                    ? "border-[#c84b31] bg-[#fdf4f1]"
                    : "border-[#e5e0d8] bg-white hover:bg-[#faf8f5]"
                }`}
              >
                <input
                  type="radio"
                  name="paymentProvider"
                  checked={paymentProvider === "WHATSAPP_MANUAL"}
                  onChange={() => setPaymentProvider("WHATSAPP_MANUAL")}
                  className="accent-[#c84b31]"
                />
                <MessageCircle className="h-3.5 w-3.5 shrink-0 text-[#15803d]" />
                <span className="font-semibold text-[#17181a]">Combinar pelo WhatsApp</span>
              </label>
            </div>
          </fieldset>

          {errorMsg && (
            <p className="rounded-lg bg-[#fef2f2] px-3 py-2 text-xs font-medium text-[#b91c1c]">
              {errorMsg}
            </p>
          )}

          <button
            type="submit"
            disabled={submitting || quoteState.conflict || !quoteState.quote}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#c84b31] px-4 py-3.5 text-sm font-bold text-white transition hover:bg-[#a63b24] active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {submitting
              ? "Preparando pagamento..."
              : paymentProvider === "WHATSAPP_MANUAL"
                ? "Solicitar pelo WhatsApp"
                : `Pagar ${quoteState.quote ? formatBRL(quoteState.quote.totalCents) : ""}`}
          </button>

          <a
            href={previewWhatsappUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="flex w-full items-center justify-center gap-1.5 py-1 text-xs font-semibold text-[#5c6269] transition hover:text-[#17181a]"
          >
            <MessageCircle className="h-3.5 w-3.5 text-[#15803d]" />
            Prefere tirar uma dúvida antes? Falar no WhatsApp
          </a>
        </form>
      )}
    </div>
  );
}
