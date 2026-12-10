"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import {
  ArrowDownRight,
  CalendarDays,
  CheckCircle2,
  MapPin,
  ReceiptText,
  Wallet,
} from "lucide-react";
import { BrandMark } from "./BrandMark";
import { AerialSpotMap } from "./AerialSpotMap";
import { BookingWidget } from "./BookingWidget";
import type { CameraFocusPreset } from "./AltoDosFrancesesScene";
import { formatBRL, formatPeriodWithHoursBR } from "@/lib/pricing";
import type { PublicSpotDTO, Sector3D, Tower } from "@/lib/types";

const AltoDosFrancesesScene = dynamic(
  () =>
    import("./AltoDosFrancesesScene").then((m) => ({
      default: m.AltoDosFrancesesScene,
    })),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-full w-full items-center justify-center bg-[#ece8df] text-sm font-medium text-[#5c6269]">
        Carregando maquete 3D do Condomínio Alto dos Franceses...
      </div>
    ),
  }
);

interface StorefrontClientProps {
  initialSpots: PublicSpotDTO[];
}

interface ReturnStatusData {
  code: string;
  status: string;
  spotTitle?: string;
  spotCode?: string | null;
  startDate?: string;
  endDate?: string;
}

export function StorefrontClient({ initialSpots }: StorefrontClientProps) {
  const [spots, setSpots] = useState<PublicSpotDTO[]>(initialSpots);
  const [towerFilter, setTowerFilter] = useState<"ALL" | Tower>("ALL");
  const [selectedSpotId, setSelectedSpotId] = useState<string>(
    initialSpots[0]?.id || ""
  );
  const [hasInteractedWithSpot, setHasInteractedWithSpot] = useState(false);
  const [force3DView, setForce3DView] = useState<CameraFocusPreset | null>(null);
  const [returnBanner, setReturnBanner] = useState<ReturnStatusData | null>(null);
  const [bookingVisible, setBookingVisible] = useState(false);

  const openAerialSpots = () => {
    setForce3DView("aerial");
  };

  const refreshSpots = async () => {
    try {
      const res = await fetch("/api/spots", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as { spots: PublicSpotDTO[] };
      setSpots(data.spots);
    } catch {
      // ignore transient error
    }
  };

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const code = params.get("reserva");
    const pagamento = params.get("pagamento");
    if (!code) return;

    fetch(`/api/bookings?code=${encodeURIComponent(code)}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: ReturnStatusData | null) => {
        if (data) {
          setReturnBanner(data);
          if (data.status === "CONFIRMED") {
            refreshSpots();
          }
        } else if (pagamento) {
          setReturnBanner({ code, status: pagamento });
        }
      })
      .catch(() => {
        if (pagamento) setReturnBanner({ code, status: pagamento });
      });
  }, []);

  // Esconde a barra fixa mobile automaticamente quando o widget de reserva já está na tela
  useEffect(() => {
    if (typeof window === "undefined" || typeof IntersectionObserver === "undefined") return;
    const el = document.getElementById("booking-panel");
    if (!el) return;
    const observer = new IntersectionObserver(
      (entries) => {
        setBookingVisible(Boolean(entries[0]?.isIntersecting));
      },
      { threshold: 0.15 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [spots.length]);

  const filteredSpots = useMemo(() => {
    if (towerFilter === "ALL") return spots;
    return spots.filter((s) => s.tower === towerFilter);
  }, [spots, towerFilter]);

  const selectedSpot = useMemo(() => {
    return (
      filteredSpots.find((s) => s.id === selectedSpotId) ||
      filteredSpots[0] ||
      spots[0] ||
      null
    );
  }, [filteredSpots, selectedSpotId, spots]);

  const activeSector3D: Sector3D | null =
    hasInteractedWithSpot ? selectedSpot?.sector3d || null : null;

  const lowestDaily = useMemo(() => {
    const prices = spots
      .map((s) => s.dailyPriceCents)
      .filter((v): v is number => v !== null);
    return prices.length ? Math.min(...prices) : null;
  }, [spots]);

  const lowestMonthly = useMemo(() => {
    const prices = spots
      .map((s) => s.monthlyPriceCents)
      .filter((v): v is number => v !== null);
    return prices.length ? Math.min(...prices) : null;
  }, [spots]);

  return (
    <div className="min-h-screen bg-[#f7f5f1] pb-18 text-[#17181a] lg:pb-0">
      {/* Navegação enxuta — 56px no mobile para liberar espaço acima da dobra */}
      <header className="sticky top-0 z-30 border-b border-[#e5e0d8] bg-[#f7f5f1]/94 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-3 px-4 sm:h-16 sm:px-6 lg:px-8">
          <Link href="/" className="group flex min-w-0 items-center gap-2.5">
            <BrandMark
              size={34}
              className="shrink-0 shadow-xs transition-transform duration-200 group-hover:scale-[1.03]"
            />
            <div className="min-w-0 leading-tight">
              <span className="block truncate text-[14px] font-extrabold tracking-[-0.02em] text-[#17181a] sm:text-[15px]">
                Alto dos Franceses
              </span>
              <span className="block truncate text-[11px] font-medium text-[#5c6269]">
                Vagas no Condomínio • São Luís
              </span>
            </div>
          </Link>

          <nav
            aria-label="Navegação principal"
            className="hidden items-center gap-7 text-[13px] font-semibold text-[#4e5359] md:flex"
          >
            <a href="#mapa-3d" className="transition hover:text-[#17181a]">
              Maquete 3D
            </a>
            <a href="#vagas" className="transition hover:text-[#17181a]">
              Vagas e Datas
            </a>
            <a href="#como-funciona" className="transition hover:text-[#17181a]">
              Como funciona
            </a>
            <Link
              href="/comprovante"
              className="inline-flex items-center gap-1.5 text-[#17181a] transition hover:text-[#c84b31]"
            >
              <ReceiptText className="h-3.5 w-3.5" />
              Meus comprovantes
            </Link>
          </nav>

          <div className="flex shrink-0 items-center gap-2">
            <Link
              href="/comprovante"
              className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-[#dcd5c9] bg-white px-3 py-2 text-xs font-bold text-[#17181a] transition hover:border-[#c84b31] hover:text-[#c84b31] md:hidden"
            >
              <ReceiptText className="h-3.5 w-3.5" />
              Comprovante
            </Link>
            <a
              href="#vagas"
              onClick={openAerialSpots}
              className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-[#17181a] px-3.5 py-2 text-xs font-bold text-white transition hover:bg-[#c84b31] sm:px-4"
            >
              Reservar vaga
              <ArrowDownRight className="h-3.5 w-3.5" />
            </a>
          </div>
        </div>
      </header>

      {/* Banner automático ao retornar de Mercado Pago, Apple Pay ou NuPay */}
      {returnBanner && (
        <div
          className={`border-b ${
            returnBanner.status === "CONFIRMED"
              ? "border-[#b7ddd6] bg-[#dcfce7]"
              : "border-[#f5d8a8] bg-[#fffbeb]"
          }`}
        >
          <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm sm:px-6 lg:px-8">
            <div className="flex items-center gap-2 font-medium text-[#17181a]">
              <CheckCircle2 className="h-5 w-5 shrink-0 text-[#15803d]" />
              {returnBanner.status === "CONFIRMED" ? (
                <span>
                  <strong>Reserva {returnBanner.code} confirmada!</strong>{" "}
                  {returnBanner.spotCode && (
                    <>
                      Vaga liberada:{" "}
                      <strong className="font-mono text-[#c84b31]">
                        {returnBanner.spotCode}
                      </strong>
                      .{" "}
                    </>
                  )}
                  {returnBanner.startDate && returnBanner.endDate && (
                    <>
                      Período:{" "}
                      {formatPeriodWithHoursBR(
                        returnBanner.startDate,
                        returnBanner.endDate
                      )}
                      .
                    </>
                  )}
                </span>
              ) : (
                <span>
                  Reserva <strong>{returnBanner.code}</strong> registrada. Assim que
                  aprovado, a confirmação acontece automaticamente aqui.
                </span>
              )}
            </div>
            <div className="flex items-center gap-3">
              <Link
                href={`/comprovante?codigo=${encodeURIComponent(returnBanner.code)}`}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#17181a] px-3 py-1.5 text-xs font-bold text-white transition hover:bg-[#c84b31]"
              >
                <ReceiptText className="h-3.5 w-3.5" />
                Ver comprovante
              </Link>
              <button
                type="button"
                onClick={() => setReturnBanner(null)}
                className="text-xs font-bold text-[#17181a] underline"
              >
                Fechar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Hero enxuto — cabe 100% acima da dobra no mobile (390×844) e no desktop */}
      <section id="mapa-3d" className="scroll-mt-16 relative border-b border-[#e5e0d8]">
        <div className="relative h-[250px] w-full sm:h-[360px] lg:h-[580px]">
          <AltoDosFrancesesScene
            activeSector={activeSector3D}
            forceView={force3DView}
            spots={spots}
            selectedSpotId={selectedSpot?.id || ""}
            onSelectSpot={(sp) => {
              setSelectedSpotId(sp.id);
              setHasInteractedWithSpot(true);
            }}
          />

          <div className="pointer-events-none hidden lg:block absolute inset-y-0 left-0 w-[46%] bg-gradient-to-r from-[#f7f5f1]/94 via-[#f7f5f1]/64 to-transparent" />

          {/* Desktop hero card */}
          <div className="pointer-events-none hidden lg:flex absolute inset-0 z-10 mx-auto max-w-7xl items-center px-8">
            <div className="pointer-events-auto max-w-[440px] rounded-2xl border border-[#e5e0d8] bg-white/95 p-6 shadow-[0_18px_44px_rgba(23,24,26,0.08)] backdrop-blur-md">
              <h1 className="text-[32px] font-extrabold leading-[1.12] tracking-[-0.025em] text-[#17181a]">
                Vagas para alugar no Condomínio Alto dos Franceses
              </h1>

              <p className="mt-3 text-sm leading-relaxed text-[#4e5359]">
                Alugue por diária ou mensalidade direto com o proprietário, sem taxas e
                com confirmação imediata.
              </p>

              <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-[#ece7df] pt-3.5 text-xs font-semibold text-[#3c4147]">
                <span className="inline-flex items-center gap-1.5">
                  <MapPin className="h-3.5 w-3.5 text-[#c84b31]" />
                  Av. dos Franceses, São Luís
                </span>
                {lowestDaily && (
                  <span className="tabular-nums inline-flex items-center gap-1.5">
                    <CalendarDays className="h-3.5 w-3.5 text-[#0f766e]" />
                    Diária {formatBRL(lowestDaily)}
                  </span>
                )}
                {lowestMonthly && (
                  <span className="tabular-nums inline-flex items-center gap-1.5">
                    <Wallet className="h-3.5 w-3.5 text-[#0f766e]" />
                    Mensal {formatBRL(lowestMonthly)}
                  </span>
                )}
              </div>

              <div className="mt-5 flex items-center gap-2.5">
                <a
                  href="#vagas"
                  onClick={openAerialSpots}
                  className="inline-flex items-center justify-center rounded-xl bg-[#c84b31] px-5 py-3 text-sm font-bold text-white transition hover:bg-[#a63b24]"
                >
                  Ver datas disponíveis
                </a>
                <a
                  href="#como-funciona"
                  className="inline-flex items-center justify-center rounded-xl border border-[#d6cfc3] bg-[#faf8f5] px-4 py-3 text-sm font-semibold text-[#17181a] transition hover:bg-[#efeae2]"
                >
                  Como funciona
                </a>
              </div>
            </div>
          </div>
        </div>

        {/* Mobile / Tablet card compacto — cabe inteiro acima da dobra */}
        <div className="mx-auto max-w-7xl px-4 py-4 sm:px-6 lg:hidden">
          <div className="rounded-2xl border border-[#e5e0d8] bg-white p-4 sm:p-5">
            <h1 className="text-xl font-extrabold leading-tight tracking-[-0.025em] text-[#17181a] sm:text-2xl">
              Vagas no Condomínio Alto dos Franceses
            </h1>
            <p className="mt-1.5 text-xs leading-relaxed text-[#4e5359] sm:text-sm">
              Diária ou mensalidade direto com o proprietário, sem taxas extras.
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-x-3.5 gap-y-1 border-t border-[#ece7df] pt-2.5 text-xs font-semibold text-[#3c4147]">
              {lowestDaily && (
                <span className="tabular-nums inline-flex items-center gap-1">
                  <CalendarDays className="h-3.5 w-3.5 text-[#0f766e]" />
                  Diária {formatBRL(lowestDaily)}
                </span>
              )}
              {lowestMonthly && (
                <span className="tabular-nums inline-flex items-center gap-1">
                  <Wallet className="h-3.5 w-3.5 text-[#0f766e]" />
                  Mensal {formatBRL(lowestMonthly)}
                </span>
              )}
              <span className="inline-flex items-center gap-1 text-[#5c6269]">
                <MapPin className="h-3.5 w-3.5 text-[#c84b31]" />
                Av. dos Franceses
              </span>
            </div>
            <div className="mt-3.5 flex items-center gap-2">
              <a
                href="#vagas"
                onClick={openAerialSpots}
                className="inline-flex flex-1 items-center justify-center whitespace-nowrap rounded-xl bg-[#c84b31] px-4 py-2.5 text-sm font-bold text-white transition hover:bg-[#a63b24]"
              >
                Ver vagas e datas
              </a>
              <a
                href="#como-funciona"
                className="inline-flex shrink-0 items-center justify-center whitespace-nowrap rounded-xl border border-[#d6cfc3] bg-[#faf8f5] px-3.5 py-2.5 text-xs font-semibold text-[#17181a]"
              >
                Como funciona
              </a>
            </div>
          </div>
        </div>
      </section>

      {/* Seção principal — Mapa topográfico + Reserva em 2 etapas (cabe em 1 tela!) */}
      <main
        id="vagas"
        className="scroll-mt-16 mx-auto max-w-7xl px-4 py-8 sm:px-6 sm:py-12 lg:px-8"
      >
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
          <div>
            <h2 className="text-xl font-extrabold tracking-[-0.02em] text-[#17181a] sm:text-2xl">
              Disponibilidade e valores
            </h2>
            <p className="mt-1 text-xs text-[#5c6269] sm:text-sm">
              Escolha a vaga no mapa e selecione os dias livres ao lado.
            </p>
          </div>

          {spots.length > 1 && (
            <div className="inline-flex flex-wrap items-center gap-1 rounded-full border border-[#e5e0d8] bg-white p-1">
              {(
                [
                  { key: "ALL", label: `Todas (${spots.length})` },
                  { key: "RIO_SENA", label: "Rio Sena" },
                  { key: "RIO_ANIL", label: "Rio Anil" },
                ] as const
              ).map((item) => (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setTowerFilter(item.key)}
                  className={`rounded-full px-3 py-1 text-xs font-bold transition ${
                    towerFilter === item.key
                      ? "bg-[#17181a] text-white"
                      : "text-[#4e5359] hover:bg-[#f2ede5]"
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {spots.length === 0 ? (
          <div className="mt-6 rounded-2xl border border-[#e5e0d8] bg-white p-8 text-center">
            <p className="text-base font-bold text-[#17181a]">
              Nenhuma vaga disponível no momento.
            </p>
            <p className="mt-1 text-sm text-[#5c6269]">
              Novas datas serão liberadas em breve.
            </p>
          </div>
        ) : (
          <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-12 lg:items-start lg:gap-6">
            <div className="lg:col-span-7">
              <AerialSpotMap
                spots={filteredSpots}
                selectedSpotId={selectedSpot?.id || ""}
                onSelectSpot={(sp) => {
                  setSelectedSpotId(sp.id);
                  setHasInteractedWithSpot(true);
                  setForce3DView(sp.sector3d);
                }}
              />
            </div>

            <div className="lg:sticky lg:top-20 lg:col-span-5">
              {selectedSpot && (
                <BookingWidget
                  spot={selectedSpot}
                  onBookingCreated={refreshSpots}
                />
              )}
            </div>
          </div>
        )}
      </main>

      {/* Como funciona — ultra-direto em 3 passos curtos */}
      <section
        id="como-funciona"
        className="scroll-mt-16 border-t border-[#e5e0d8] bg-white py-10 sm:py-12"
      >
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <h2 className="text-lg font-extrabold tracking-[-0.02em] text-[#17181a] sm:text-xl">
            Como funciona
          </h2>

          <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-3 sm:gap-6">
            <div className="rounded-xl border border-[#ece7df] bg-[#faf8f5] p-4">
              <span className="text-[11px] font-extrabold text-[#c84b31]">01</span>
              <h3 className="mt-1 text-sm font-bold text-[#17181a]">
                Escolha a vaga e as datas
              </h3>
              <p className="mt-1 text-xs leading-relaxed text-[#5c6269]">
                Veja onde a vaga fica no mapa 3D e escolha diária ou mensalidade no calendário.
                Cada diária inclui pernoite:{" "}
                <strong className="font-semibold text-[#17181a]">
                  entrada a partir das 12h e saída até 11h do dia seguinte
                </strong>{" "}
                (1h de margem entre reservas).
              </p>
            </div>

            <div className="rounded-xl border border-[#ece7df] bg-[#faf8f5] p-4">
              <span className="text-[11px] font-extrabold text-[#0f766e]">02</span>
              <h3 className="mt-1 text-sm font-bold text-[#17181a]">
                Pague direto, sem taxas
              </h3>
              <p className="mt-1 text-xs leading-relaxed text-[#5c6269]">
                Pix ou Cartão via Mercado Pago (com hold de 10 minutos) ou combine pelo WhatsApp.
              </p>
            </div>

            <div className="rounded-xl border border-[#ece7df] bg-[#faf8f5] p-4">
              <span className="text-[11px] font-extrabold text-[#17181a]">03</span>
              <h3 className="mt-1 text-sm font-bold text-[#17181a]">
                Liberação automática
              </h3>
              <p className="mt-1 text-xs leading-relaxed text-[#5c6269]">
                Pagamento aprovado bloqueia o período e exibe o número exato da vaga na hora.
              </p>
            </div>
          </div>
        </div>
      </section>

      <footer className="border-t border-[#e5e0d8] bg-[#f7f5f1] py-7">
        <div className="mx-auto flex max-w-7xl flex-col items-start justify-between gap-2 px-4 text-xs text-[#5c6269] sm:flex-row sm:items-center sm:px-6 lg:px-8">
          <div className="flex items-center gap-2.5">
            <BrandMark size={26} />
            <div>
              <span className="block font-bold text-[#17181a]">
                Condomínio Alto dos Franceses
              </span>
              <span>Av. dos Franceses, Outeiro da Cruz • São Luís — MA</span>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <Link
              href="/comprovante"
              className="inline-flex items-center gap-1.5 font-semibold text-[#17181a] underline underline-offset-4 hover:text-[#c84b31]"
            >
              <ReceiptText className="h-3.5 w-3.5" />
              Consultar comprovante pelo celular
            </Link>
            <span>Reserva direta com 0% de comissão</span>
          </div>
        </div>
      </footer>

      {/* Barra fixa mobile estilo Airbnb — desaparece quando o calendário já está visível */}
      {selectedSpot && !bookingVisible && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-[#dfd8cc] bg-white/96 px-4 py-2.5 shadow-[0_-6px_20px_rgba(23,24,26,0.08)] backdrop-blur-md lg:hidden">
          <div className="mx-auto flex max-w-lg items-center justify-between gap-3">
            <div className="min-w-0">
              <span className="tabular-nums block text-base font-extrabold leading-tight text-[#17181a]">
                {selectedSpot.dailyPriceCents
                  ? formatBRL(selectedSpot.dailyPriceCents)
                  : selectedSpot.monthlyPriceCents
                    ? formatBRL(selectedSpot.monthlyPriceCents)
                    : "Sob consulta"}
                <span className="ml-1 text-xs font-medium text-[#5c6269]">
                  {selectedSpot.dailyPriceCents ? "/ diária" : "/ mês"}
                </span>
              </span>
              <span className="block truncate text-[11px] font-medium text-[#0f766e]">
                Sem comissão • Confirmação na hora
              </span>
            </div>
            <a
              href="#booking-panel"
              className="inline-flex shrink-0 items-center justify-center rounded-xl bg-[#c84b31] px-4 py-2.5 text-xs font-bold text-white shadow-xs transition active:scale-95"
            >
              Escolher datas
            </a>
          </div>
        </div>
      )}
    </div>
  );
}
