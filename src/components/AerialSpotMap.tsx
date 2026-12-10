"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import { Box, Layers, MapPin } from "lucide-react";
import { formatBRL, formatDateShortBR } from "@/lib/pricing";
import type { PublicSpotDTO } from "@/lib/types";
import type { CameraFocusPreset } from "./AltoDosFrancesesScene";

const AltoDosFrancesesScene = dynamic(
  () =>
    import("./AltoDosFrancesesScene").then((m) => ({
      default: m.AltoDosFrancesesScene,
    })),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-full w-full items-center justify-center bg-[#ece8df] text-xs font-medium text-[#5c6269]">
        Carregando visão topográfica 3D...
      </div>
    ),
  }
);

interface AerialSpotMapProps {
  spots: PublicSpotDTO[];
  selectedSpotId: string;
  onSelectSpot: (spot: PublicSpotDTO) => void;
}

export function AerialSpotMap({
  spots,
  selectedSpotId,
  onSelectSpot,
}: AerialSpotMapProps) {
  const [angleMode, setAngleMode] = useState<"topographic" | "perspective">("topographic");

  const selectedSpot =
    spots.find((s) => s.id === selectedSpotId) || spots[0] || null;

  const isTopographic = angleMode === "topographic";
  const sceneForceView: CameraFocusPreset = isTopographic
    ? "aerial"
    : selectedSpot?.sector3d || "overview";

  return (
    <div className="rounded-2xl border border-[#e5e0d8] bg-white p-3.5 sm:p-5">
      {/* Cabeçalho minimalista */}
      <div className="flex items-center justify-between gap-2 pb-2.5">
        <h3 className="text-sm font-extrabold tracking-tight text-[#17181a]">
          Localização da vaga no condomínio
        </h3>

        <div className="inline-flex shrink-0 items-center rounded-full border border-[#dfd8cc] bg-[#faf8f5] p-0.5">
          <button
            type="button"
            onClick={() => setAngleMode("topographic")}
            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-bold transition ${
              isTopographic
                ? "bg-[#17181a] text-white"
                : "text-[#4e5359] hover:text-[#17181a]"
            }`}
          >
            <Layers className="h-3 w-3" />
            De cima
          </button>
          <button
            type="button"
            onClick={() => setAngleMode("perspective")}
            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-bold transition ${
              !isTopographic
                ? "bg-[#17181a] text-white"
                : "text-[#4e5359] hover:text-[#17181a]"
            }`}
          >
            <Box className="h-3 w-3" />
            Perspectiva 3D
          </button>
        </div>
      </div>

      {/* Modelo 3D em visão topográfica (de cima) com pins clicáveis */}
      <div className="relative h-[240px] w-full overflow-hidden rounded-xl border border-[#e5e0d8] bg-[#ece8df] sm:h-[325px]">
        <AltoDosFrancesesScene
          mode="topographic"
          forceView={sceneForceView}
          activeSector={selectedSpot?.sector3d || null}
          spots={spots}
          selectedSpotId={selectedSpot?.id || ""}
          onSelectSpot={onSelectSpot}
          interactiveControls={false}
        />
      </div>

      {/* Seletor enxuto: apenas local exato + diária e mensalidade */}
      {spots.length > 0 && (
        <div
          className={`mt-3 grid gap-2 ${
            spots.length > 1 ? "grid-cols-1 sm:grid-cols-2" : "grid-cols-1"
          }`}
        >
          {spots.map((spot, idx) => {
            const active = selectedSpot?.id === spot.id;
            return (
              <button
                key={spot.id}
                type="button"
                onClick={() => onSelectSpot(spot)}
                className={`flex items-start justify-between gap-3 rounded-xl border px-3.5 py-3 text-left transition ${
                  active
                    ? "border-[#c84b31] bg-[#fdf4f1]"
                    : "border-[#e5e0d8] bg-[#faf8f5] hover:border-[#cfc7ba]"
                }`}
              >
                <div className="flex min-w-0 items-start gap-2.5">
                  <span
                    className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-extrabold text-white ${
                      active ? "bg-[#c84b31]" : "bg-[#0f766e]"
                    }`}
                  >
                    {idx + 1}
                  </span>
                  <div className="min-w-0">
                    <span className="block text-xs font-extrabold text-[#17181a]">
                      {spot.title}
                    </span>
                    <span className="mt-0.5 block text-[11px] leading-snug text-[#4e5359]">
                      {spot.description}
                    </span>
                  </div>
                </div>
                <div className="shrink-0 text-right">
                  {spot.dailyPriceCents && (
                    <span className="tabular-nums block text-xs font-extrabold text-[#17181a]">
                      {formatBRL(spot.dailyPriceCents)}/dia
                    </span>
                  )}
                  {spot.monthlyPriceCents && (
                    <span className="tabular-nums block text-[11px] font-semibold text-[#0f766e]">
                      {formatBRL(spot.monthlyPriceCents)}/mês
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Datas ocupadas (só aparece quando existem reservas/bloqueios) */}
      {selectedSpot && selectedSpot.unavailableRanges.length > 0 && (
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5 rounded-xl border border-[#ece7df] bg-[#faf8f5] px-3 py-2 text-[11px] text-[#4e5359]">
          <span className="font-bold text-[#17181a]">Datas já reservadas:</span>
          {selectedSpot.unavailableRanges.slice(0, 6).map((r) => (
            <span
              key={r.id}
              className="tabular-nums rounded-md border border-[#dfd8cc] bg-white px-2 py-0.5 font-medium"
            >
              {formatDateShortBR(r.startDate)} – {formatDateShortBR(r.endDate)}
            </span>
          ))}
        </div>
      )}

      <p className="mt-2.5 flex items-center gap-1.5 text-[11px] text-[#6e747c]">
        <MapPin className="h-3 w-3 shrink-0 text-[#c84b31]" />
        Estacionamento padronizado ao ar livre com portaria 24h • Número exato liberado após o pagamento.
      </p>
    </div>
  );
}
