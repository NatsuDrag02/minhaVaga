"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  ExternalLink,
  KeyRound,
  Loader2,
  Printer,
  QrCode,
  ReceiptText,
  RefreshCw,
  Search,
  Share2,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { BrandMark } from "./BrandMark";
import {
  CHECKIN_HOUR_LABEL,
  CHECKOUT_HOUR_LABEL,
  formatBRL,
  formatDateBR,
  formatPeriodWithHoursBR,
  getCheckoutDateIso,
} from "@/lib/pricing";
import type { ReceiptDTO } from "@/lib/types";

interface ReceiptLookupClientProps {
  initialCode?: string;
  initialPhone?: string;
}

function formatPhoneInput(raw: string): string {
  const digits = raw.replace(/\D/g, "").slice(0, 11);
  if (digits.length <= 2) return digits;
  if (digits.length <= 6) return `(${digits.slice(0, 2)}) ${digits.slice(2)}`;
  if (digits.length <= 10) {
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
  }
  return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
}

function formatDateTimeBR(iso: string | null): string {
  if (!iso) return "—";
  try {
    return new Intl.DateTimeFormat("pt-BR", {
      timeZone: "America/Fortaleza",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function buildReceiptShareText(receipt: ReceiptDTO): string {
  const planText =
    receipt.planType === "MONTHLY"
      ? `Mensal (${receipt.quantity} ${receipt.quantity === 1 ? "mês" : "meses"})`
      : `Diária (${receipt.quantity} ${receipt.quantity === 1 ? "dia" : "dias"})`;

  const lines = [
    "*COMPROVANTE DE RESERVA DE VAGA*",
    "Condomínio Alto dos Franceses — São Luís, MA",
    "",
    `*Status:* ${
      receipt.status === "CONFIRMED"
        ? "Confirmada e Paga"
        : receipt.status === "PENDING"
          ? "Aguardando Pagamento"
          : "Cancelada"
    }`,
    `*Código:* ${receipt.code}`,
    receipt.spotCode ? `*Vaga liberada:* ${receipt.spotCode}` : null,
    `*Local:* ${receipt.spotTitle} (${receipt.towerLabel})`,
    `*Entrada:* ${formatDateBR(receipt.startDate)} a partir das ${CHECKIN_HOUR_LABEL}`,
    `*Saída:* ${formatDateBR(getCheckoutDateIso(receipt.endDate))} até ${CHECKOUT_HOUR_LABEL}`,
    `*Modalidade:* ${planText}`,
    `*Valor pago:* ${formatBRL(receipt.totalCents)}`,
    `*Pagamento:* ${receipt.paymentProviderLabel}`,
    receipt.confirmedAt
      ? `*Confirmado em:* ${formatDateTimeBR(receipt.confirmedAt)}`
      : null,
    receipt.externalPaymentId
      ? `*Transação:* ${receipt.externalPaymentId}`
      : null,
  ].filter((line): line is string => line !== null);

  return lines.join("\n");
}

function StatusBadge({ status }: { status: ReceiptDTO["status"] }) {
  if (status === "CONFIRMED") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-[#dcfce7] px-3 py-1 text-xs font-bold text-[#166534]">
        <CheckCircle2 className="h-3.5 w-3.5" />
        Pagamento Aprovado
      </span>
    );
  }
  if (status === "PENDING") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-[#fef3c7] px-3 py-1 text-xs font-bold text-[#92400e]">
        <Clock className="h-3.5 w-3.5" />
        Aguardando Pagamento
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-[#fee2e2] px-3 py-1 text-xs font-bold text-[#b91c1c]">
      <XCircle className="h-3.5 w-3.5" />
      {status === "EXPIRED" ? "Expirada" : "Cancelada"}
    </span>
  );
}

export function ReceiptLookupClient({
  initialCode = "",
  initialPhone = "",
}: ReceiptLookupClientProps) {
  const [phoneInput, setPhoneInput] = useState(() =>
    initialPhone ? formatPhoneInput(initialPhone) : ""
  );
  const [receipts, setReceipts] = useState<ReceiptDTO[]>([]);
  const [selectedCode, setSelectedCode] = useState<string>(initialCode);
  const [loading, setLoading] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedSummary, setCopiedSummary] = useState(false);
  const [copiedPix, setCopiedPix] = useState(false);
  const [activeQueryMode, setActiveQueryMode] = useState<"phone" | "code" | null>(
    null
  );

  const fetchReceipts = useCallback(
    async (params: { phone?: string; code?: string }) => {
      setLoading(true);
      setErrorMsg(null);
      try {
        const qs = params.code
          ? `code=${encodeURIComponent(params.code)}`
          : `phone=${encodeURIComponent(params.phone || "")}`;
        const res = await fetch(`/api/receipts?${qs}`, { cache: "no-store" });
        const json = (await res.json().catch(() => ({}))) as {
          receipts?: ReceiptDTO[];
          error?: string;
        };

        if (!res.ok) {
          setReceipts([]);
          setSelectedCode("");
          setErrorMsg(json.error || "Não foi possível consultar suas reservas.");
          setHasSearched(true);
          return;
        }

        const list = json.receipts || [];
        setReceipts(list);
        setHasSearched(true);
        setActiveQueryMode(params.code ? "code" : "phone");

        if (list.length > 0) {
          const preferred =
            list.find((r) => r.code === selectedCode) ||
            list.find((r) => r.status === "CONFIRMED") ||
            list[0];
          setSelectedCode(preferred.code);
        } else {
          setSelectedCode("");
        }
      } catch {
        setErrorMsg("Falha de conexão ao consultar comprovantes. Tente novamente.");
      } finally {
        setLoading(false);
      }
    },
    [selectedCode]
  );

  useEffect(() => {
    if (initialCode) {
      fetchReceipts({ code: initialCode });
    } else if (initialPhone) {
      fetchReceipts({ phone: initialPhone });
    }
    // Only on initial mount with query params
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const digits = phoneInput.replace(/\D/g, "");
    if (digits.length < 10) {
      setErrorMsg("Digite seu celular completo com DDD (ex.: (98) 99999-0000).");
      return;
    }
    fetchReceipts({ phone: digits });
  };

  const selectedReceipt =
    receipts.find((r) => r.code === selectedCode) || receipts[0] || null;

  const handleRefreshSelected = () => {
    if (!selectedReceipt) return;
    if (activeQueryMode === "phone" && phoneInput.replace(/\D/g, "").length >= 10) {
      fetchReceipts({ phone: phoneInput.replace(/\D/g, "") });
    } else {
      fetchReceipts({ code: selectedReceipt.code });
    }
  };

  const handleCopySummary = async (receipt: ReceiptDTO) => {
    try {
      await navigator.clipboard.writeText(buildReceiptShareText(receipt));
      setCopiedSummary(true);
      setTimeout(() => setCopiedSummary(false), 2400);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleCopyPix = async (pixCode: string) => {
    try {
      await navigator.clipboard.writeText(pixCode);
      setCopiedPix(true);
      setTimeout(() => setCopiedPix(false), 2400);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div className="min-h-screen bg-[#f7f5f1] text-[#17181a]">
      {/* Header (oculto na impressão) */}
      <header className="sticky top-0 z-30 border-b border-[#e5e0d8] bg-[#f7f5f1]/95 backdrop-blur-md print:hidden">
        <div className="mx-auto flex h-14 max-w-4xl items-center justify-between gap-3 px-4 sm:h-16 sm:px-6">
          <Link href="/" className="flex min-w-0 items-center gap-2.5">
            <BrandMark size={32} className="shrink-0" />
            <div className="min-w-0 leading-tight">
              <span className="block truncate text-sm font-extrabold tracking-[-0.02em] text-[#17181a]">
                Alto dos Franceses
              </span>
              <span className="block truncate text-[11px] font-medium text-[#5c6269]">
                Meus Comprovantes
              </span>
            </div>
          </Link>

          <Link
            href="/"
            className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[#dcd5c9] bg-white px-3.5 py-1.5 text-xs font-bold text-[#17181a] transition hover:border-[#c84b31] hover:text-[#c84b31]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Voltar para vagas
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-4 py-6 sm:px-6 sm:py-10 print:max-w-none print:p-0">
        {/* Busca pelo número de celular (oculta na impressão) */}
        <section className="rounded-2xl border border-[#e5e0d8] bg-white p-5 shadow-[0_8px_24px_rgba(23,24,26,0.05)] sm:p-6 print:hidden">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#eef7f5] text-[#0f766e]">
              <ReceiptText className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-lg font-extrabold tracking-tight text-[#17181a] sm:text-xl">
                Consultar comprovante de pagamento
              </h1>
              <p className="mt-1 text-xs leading-relaxed text-[#5c6269] sm:text-sm">
                Digite o número de celular (WhatsApp) informado na reserva para
                acessar seu comprovante, ver a vaga liberada e salvar em PDF.
              </p>
            </div>
          </div>

          <form
            onSubmit={handleSubmit}
            className="mt-4 flex flex-col gap-2.5 sm:flex-row"
          >
            <div className="relative flex-1">
              <label htmlFor="receipt-phone-input" className="sr-only">
                Número de celular com DDD
              </label>
              <input
                id="receipt-phone-input"
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                value={phoneInput}
                onChange={(e) => setPhoneInput(formatPhoneInput(e.target.value))}
                placeholder="(98) 99999-0000"
                className="w-full rounded-xl border border-[#dcd5c9] bg-[#faf8f5] px-4 py-3 text-sm font-semibold text-[#17181a] placeholder:font-normal placeholder:text-[#989288] focus:border-[#c84b31] focus:bg-white focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#17181a] px-6 py-3 text-sm font-bold text-white transition hover:bg-[#c84b31] disabled:opacity-60"
            >
              {loading ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Search className="h-4 w-4" />
              )}
              Buscar reservas
            </button>
          </form>

          {errorMsg && (
            <div
              role="alert"
              className="mt-3 rounded-xl border border-[#f0d5d5] bg-[#fef2f2] px-3.5 py-2.5 text-xs font-semibold text-[#b91c1c]"
            >
              {errorMsg}
            </div>
          )}
        </section>

        {/* Estado vazio após busca */}
        {hasSearched && !loading && !errorMsg && receipts.length === 0 && (
          <div className="mt-6 rounded-2xl border border-[#e5e0d8] bg-white p-8 text-center print:hidden">
            <p className="text-base font-bold text-[#17181a]">
              Nenhuma reserva encontrada para este celular
            </p>
            <p className="mt-1.5 text-sm text-[#5c6269]">
              Verifique se digitou o mesmo número com DDD informado no momento da
              reserva.
            </p>
            <Link
              href="/"
              className="mt-5 inline-flex items-center gap-1.5 rounded-xl bg-[#c84b31] px-4 py-2.5 text-xs font-bold text-white transition hover:bg-[#a63b24]"
            >
              Ver vagas disponíveis
            </Link>
          </div>
        )}

        {/* Lista de reservas encontradas (quando houver mais de 1) */}
        {receipts.length > 1 && (
          <section className="mt-6 print:hidden">
            <p className="mb-2.5 text-xs font-bold uppercase tracking-wider text-[#6e747c]">
              {receipts.length} reservas encontradas neste celular
            </p>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {receipts.map((item) => {
                const isSelected = selectedReceipt?.code === item.code;
                return (
                  <button
                    key={item.code}
                    type="button"
                    onClick={() => setSelectedCode(item.code)}
                    className={`rounded-xl border p-3.5 text-left transition ${
                      isSelected
                        ? "border-[#17181a] bg-white shadow-sm ring-1 ring-[#17181a]"
                        : "border-[#e5e0d8] bg-white/80 hover:border-[#c84b31]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-extrabold text-[#17181a]">
                        {item.code}
                      </span>
                      <StatusBadge status={item.status} />
                    </div>
                    <p className="mt-1.5 truncate text-sm font-bold text-[#17181a]">
                      {item.spotTitle}
                    </p>
                    <div className="mt-1 flex items-center justify-between text-xs text-[#5c6269]">
                      <span className="tabular-nums">
                        {formatPeriodWithHoursBR(item.startDate, item.endDate)}
                      </span>
                      <span className="tabular-nums font-bold text-[#17181a]">
                        {formatBRL(item.totalCents)}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
        )}

        {/* Comprovante oficial detalhado */}
        {selectedReceipt && (
          <article
            id="receipt-sheet"
            className="mt-6 overflow-hidden rounded-2xl border border-[#dfd8cc] bg-white shadow-[0_14px_38px_rgba(23,24,26,0.08)] print:mt-0 print:rounded-none print:border-0 print:shadow-none"
          >
            {/* Cabeçalho do recibo */}
            <div className="border-b border-dashed border-[#dcd5c9] bg-[#faf8f5] p-5 sm:p-7 print:bg-white">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <BrandMark size={38} className="shrink-0" />
                  <div>
                    <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#6e747c]">
                      Comprovante de Reserva e Pagamento
                    </p>
                    <h2 className="text-base font-extrabold text-[#17181a] sm:text-lg">
                      Condomínio Alto dos Franceses
                    </h2>
                    <p className="text-xs text-[#5c6269]">
                      Av. dos Franceses — São Luís, MA
                    </p>
                  </div>
                </div>
                <StatusBadge status={selectedReceipt.status} />
              </div>

              {selectedReceipt.status === "CONFIRMED" && selectedReceipt.spotCode && (
                <div className="mt-5 rounded-xl border border-[#b7ddd6] bg-[#eef7f5] p-4 text-center">
                  <span className="block text-[11px] font-bold uppercase tracking-wider text-[#0f766e]">
                    Número da vaga liberada
                  </span>
                  <span className="mt-1 inline-flex items-center gap-2 font-mono text-3xl font-extrabold text-[#17181a]">
                    <KeyRound className="h-6 w-6 text-[#c84b31]" />
                    {selectedReceipt.spotCode}
                  </span>
                  <p className="mt-1 text-xs font-medium text-[#255751]">
                    {selectedReceipt.spotTitle} • {selectedReceipt.towerLabel}
                  </p>
                </div>
              )}

              {selectedReceipt.status === "PENDING" && (
                <div className="mt-5 rounded-xl border border-[#f5d8a8] bg-[#fffbeb] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-semibold text-[#92400e]">
                      Pagamento ainda pendente. O número da vaga é liberado
                      automaticamente assim que o pagamento for confirmado.
                    </p>
                    <button
                      type="button"
                      onClick={handleRefreshSelected}
                      disabled={loading}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#92400e] px-3 py-1.5 text-xs font-bold text-white transition hover:bg-[#78350f] print:hidden"
                    >
                      <RefreshCw
                        className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`}
                      />
                      Atualizar status
                    </button>
                  </div>

                  {selectedReceipt.pixQrCode && (
                    <div className="mt-3 flex items-center gap-2 print:hidden">
                      <input
                        type="text"
                        readOnly
                        value={selectedReceipt.pixQrCode}
                        aria-label="Código Pix Copia e Cola"
                        className="w-full rounded-lg border border-[#e7d4a8] bg-white px-2.5 py-2 font-mono text-[11px] text-[#17181a]"
                      />
                      <button
                        type="button"
                        onClick={() => handleCopyPix(selectedReceipt.pixQrCode!)}
                        className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[#0f766e] px-3 py-2 text-xs font-bold text-white hover:bg-[#0d625b]"
                      >
                        {copiedPix ? (
                          <Check className="h-3.5 w-3.5" />
                        ) : (
                          <QrCode className="h-3.5 w-3.5" />
                        )}
                        {copiedPix ? "Copiado" : "Copiar Pix"}
                      </button>
                    </div>
                  )}

                  {selectedReceipt.checkoutUrl && (
                    <a
                      href={selectedReceipt.checkoutUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-3 inline-flex items-center gap-2 rounded-xl bg-[#009ee3] px-4 py-2.5 text-xs font-bold text-white hover:bg-[#0089c7] print:hidden"
                    >
                      <CreditCard className="h-4 w-4" />
                      Concluir pagamento no Mercado Pago
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  )}
                </div>
              )}
            </div>

            {/* Corpo do comprovante */}
            <div className="p-5 sm:p-7">
              <dl className="divide-y divide-[#efeae2] text-sm">
                <div className="flex items-center justify-between gap-4 py-2.5">
                  <dt className="text-[#5c6269]">Código da reserva</dt>
                  <dd className="font-mono font-extrabold text-[#17181a]">
                    {selectedReceipt.code}
                  </dd>
                </div>

                <div className="flex items-center justify-between gap-4 py-2.5">
                  <dt className="text-[#5c6269]">Titular</dt>
                  <dd className="text-right font-semibold text-[#17181a]">
                    {selectedReceipt.guestNameMasked}
                  </dd>
                </div>

                <div className="flex items-center justify-between gap-4 py-2.5">
                  <dt className="text-[#5c6269]">Celular cadastrado</dt>
                  <dd className="tabular-nums font-semibold text-[#17181a]">
                    {selectedReceipt.guestPhoneMasked}
                  </dd>
                </div>

                {selectedReceipt.vehiclePlateMasked && (
                  <div className="flex items-center justify-between gap-4 py-2.5">
                    <dt className="text-[#5c6269]">Placa informada</dt>
                    <dd className="font-mono font-semibold text-[#17181a]">
                      {selectedReceipt.vehiclePlateMasked}
                    </dd>
                  </div>
                )}

                <div className="flex items-center justify-between gap-4 py-2.5">
                  <dt className="text-[#5c6269]">Localização</dt>
                  <dd className="text-right font-semibold text-[#17181a]">
                    {selectedReceipt.spotTitle} • {selectedReceipt.towerLabel}
                  </dd>
                </div>

                <div className="flex items-center justify-between gap-4 py-2.5">
                  <dt className="text-[#5c6269]">Entrada (check-in)</dt>
                  <dd className="tabular-nums text-right font-semibold text-[#17181a]">
                    {formatDateBR(selectedReceipt.startDate)} a partir das {CHECKIN_HOUR_LABEL}
                  </dd>
                </div>

                <div className="flex items-center justify-between gap-4 py-2.5">
                  <dt className="text-[#5c6269]">Saída (check-out)</dt>
                  <dd className="tabular-nums text-right font-semibold text-[#17181a]">
                    {formatDateBR(getCheckoutDateIso(selectedReceipt.endDate))} até{" "}
                    {CHECKOUT_HOUR_LABEL}
                  </dd>
                </div>

                <div className="flex items-center justify-between gap-4 py-2.5">
                  <dt className="text-[#5c6269]">Modalidade</dt>
                  <dd className="text-right font-semibold text-[#17181a]">
                    {selectedReceipt.planType === "MONTHLY"
                      ? `Mensal (${selectedReceipt.quantity} ${
                          selectedReceipt.quantity === 1 ? "mês" : "meses"
                        })`
                      : `Diária (${selectedReceipt.quantity} ${
                          selectedReceipt.quantity === 1 ? "dia" : "dias"
                        })`}
                  </dd>
                </div>

                <div className="flex items-center justify-between gap-4 py-2.5">
                  <dt className="text-[#5c6269]">Forma de pagamento</dt>
                  <dd className="text-right font-semibold text-[#17181a]">
                    {selectedReceipt.paymentProviderLabel}
                  </dd>
                </div>

                <div className="flex items-center justify-between gap-4 py-2.5">
                  <dt className="text-[#5c6269]">Recebedor</dt>
                  <dd className="text-right font-medium text-[#0f766e]">
                    {selectedReceipt.receiverLabel}
                  </dd>
                </div>

                <div className="flex items-center justify-between gap-4 py-2.5">
                  <dt className="text-[#5c6269]">Taxa da plataforma</dt>
                  <dd className="tabular-nums font-semibold text-[#0f766e]">
                    {formatBRL(selectedReceipt.commissionCents)}
                  </dd>
                </div>

                {selectedReceipt.confirmedAt && (
                  <div className="flex items-center justify-between gap-4 py-2.5">
                    <dt className="text-[#5c6269]">Confirmado em</dt>
                    <dd className="tabular-nums font-semibold text-[#17181a]">
                      {formatDateTimeBR(selectedReceipt.confirmedAt)}
                    </dd>
                  </div>
                )}

                {selectedReceipt.externalPaymentId && (
                  <div className="flex items-center justify-between gap-4 py-2.5">
                    <dt className="text-[#5c6269]">ID da transação</dt>
                    <dd className="font-mono text-xs font-semibold text-[#4e5359]">
                      {selectedReceipt.externalPaymentId}
                    </dd>
                  </div>
                )}
              </dl>

              {/* Total destacado */}
              <div className="mt-4 flex items-center justify-between rounded-xl border border-[#e5e0d8] bg-[#faf8f5] px-4 py-3.5">
                <span className="text-sm font-bold text-[#17181a]">
                  {selectedReceipt.status === "CONFIRMED"
                    ? "Total pago"
                    : "Valor da reserva"}
                </span>
                <span className="tabular-nums text-xl font-extrabold text-[#17181a]">
                  {formatBRL(selectedReceipt.totalCents)}
                </span>
              </div>

              <div className="mt-4 flex items-center gap-2 text-[11px] text-[#6e747c]">
                <ShieldCheck className="h-4 w-4 shrink-0 text-[#0f766e]" />
                <span>
                  Registro emitido em {formatDateTimeBR(selectedReceipt.createdAt)} •
                  Válido para conferência no Condomínio Alto dos Franceses.
                </span>
              </div>

              {/* Ações do comprovante (ocultas na impressão) */}
              <div className="mt-6 flex flex-wrap gap-2.5 border-t border-[#efeae2] pt-5 print:hidden">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-[#17181a] px-4 py-3 text-xs font-bold text-white transition hover:bg-[#c84b31] sm:flex-none"
                >
                  <Printer className="h-4 w-4" />
                  Imprimir / Salvar PDF
                </button>

                <button
                  type="button"
                  onClick={() => handleCopySummary(selectedReceipt)}
                  className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl border border-[#dcd5c9] bg-white px-4 py-3 text-xs font-bold text-[#17181a] transition hover:border-[#17181a] sm:flex-none"
                >
                  {copiedSummary ? (
                    <Check className="h-4 w-4 text-[#0f766e]" />
                  ) : (
                    <Copy className="h-4 w-4" />
                  )}
                  {copiedSummary ? "Copiado!" : "Copiar texto"}
                </button>

                <a
                  href={`https://wa.me/?text=${encodeURIComponent(
                    buildReceiptShareText(selectedReceipt)
                  )}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-[#15803d] px-4 py-3 text-xs font-bold text-white transition hover:bg-[#166534] sm:flex-none"
                >
                  <Share2 className="h-4 w-4" />
                  Enviar no WhatsApp
                </a>
              </div>
            </div>
          </article>
        )}
      </main>
    </div>
  );
}
