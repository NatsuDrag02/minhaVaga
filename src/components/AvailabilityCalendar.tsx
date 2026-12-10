"use client";

import { useMemo, useState } from "react";
import {
  addMonths,
  eachDayOfInterval,
  endOfMonth,
  endOfWeek,
  format,
  isSameMonth,
  startOfMonth,
  startOfWeek,
  subMonths,
} from "date-fns";
import { ptBR } from "date-fns/locale";
import { ChevronLeft, ChevronRight } from "lucide-react";
import {
  computeMonthlyEndDate,
  hasConflictWithUnavailable,
  toIsoDate,
  todayIso,
} from "@/lib/pricing";
import type { BlockedRange, RentalPlan } from "@/lib/types";

interface AvailabilityCalendarProps {
  planType: RentalPlan;
  monthsCount: number;
  startDate: string | null;
  endDate: string | null;
  unavailableRanges: BlockedRange[];
  onSelectRange: (start: string, end: string) => void;
}

const WEEKDAYS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];

export function AvailabilityCalendar({
  planType,
  monthsCount,
  startDate,
  endDate,
  unavailableRanges,
  onSelectRange,
}: AvailabilityCalendarProps) {
  const [viewMonth, setViewMonth] = useState<Date>(() => startOfMonth(new Date()));
  const today = useMemo(() => todayIso(), []);

  const days = useMemo(() => {
    const start = startOfWeek(startOfMonth(viewMonth), { weekStartsOn: 0 });
    const end = endOfWeek(endOfMonth(viewMonth), { weekStartsOn: 0 });
    return eachDayOfInterval({ start, end });
  }, [viewMonth]);

  const isDayUnavailable = (iso: string) => {
    if (iso < today) return true;
    return unavailableRanges.some((r) => iso >= r.startDate && iso <= r.endDate);
  };

  const handleDayClick = (iso: string) => {
    if (isDayUnavailable(iso)) return;

    if (planType === "MONTHLY") {
      const computedEnd = computeMonthlyEndDate(iso, monthsCount);
      if (hasConflictWithUnavailable(iso, computedEnd, unavailableRanges)) {
        return;
      }
      onSelectRange(iso, computedEnd);
      return;
    }

    // Modo Diária: seleção de intervalo (1º clique inicia, 2º clique fecha)
    if (!startDate || (startDate && endDate && startDate !== endDate) || iso < startDate) {
      onSelectRange(iso, iso);
      return;
    }

    if (iso === startDate) {
      onSelectRange(iso, iso);
      return;
    }

    // Se houver conflito no meio do intervalo, reinicia a partir do dia clicado
    if (hasConflictWithUnavailable(startDate, iso, unavailableRanges)) {
      onSelectRange(iso, iso);
      return;
    }

    onSelectRange(startDate, iso);
  };

  return (
    <div className="rounded-xl border border-[#e5e0d8] bg-[#faf8f5] p-3.5">
      <div className="mb-3 flex items-center justify-between">
        <button
          type="button"
          onClick={() => setViewMonth((m) => subMonths(m, 1))}
          aria-label="Mês anterior"
          className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#e5e0d8] bg-white text-[#17181a] transition hover:bg-[#f1ece4]"
        >
          <ChevronLeft className="h-4 w-4" />
        </button>

        <span className="text-sm font-semibold capitalize text-[#17181a]">
          {format(viewMonth, "MMMM yyyy", { locale: ptBR })}
        </span>

        <button
          type="button"
          onClick={() => setViewMonth((m) => addMonths(m, 1))}
          aria-label="Próximo mês"
          className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#e5e0d8] bg-white text-[#17181a] transition hover:bg-[#f1ece4]"
        >
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>

      <div className="mb-1.5 grid grid-cols-7 gap-1 text-center">
        {WEEKDAYS.map((day) => (
          <span
            key={day}
            className="text-[11px] font-semibold uppercase tracking-wide text-[#6e747c]"
          >
            {day}
          </span>
        ))}
      </div>

      <div className="grid grid-cols-7 gap-1">
        {days.map((day) => {
          const iso = toIsoDate(day);
          const inMonth = isSameMonth(day, viewMonth);
          const blocked = isDayUnavailable(iso);
          const isStart = startDate === iso;
          const isEnd = endDate === iso;
          const isInRange =
            Boolean(startDate && endDate) && iso > startDate! && iso < endDate!;

          let stateClass =
            "bg-white text-[#17181a] hover:border-[#c84b31] hover:bg-[#fdf4f1] border-transparent";
          if (!inMonth) {
            stateClass = "bg-transparent text-[#b8b1a7] border-transparent";
          }
          if (blocked) {
            stateClass =
              "bg-[#eee9e1] text-[#a39c92] line-through cursor-not-allowed border-transparent";
          } else if (isStart || isEnd) {
            stateClass =
              "bg-[#c84b31] text-white font-bold border-[#c84b31] shadow-xs";
          } else if (isInRange) {
            stateClass =
              "bg-[#f7ddd6] text-[#8a2d1b] font-semibold border-transparent";
          }

          return (
            <button
              key={iso}
              type="button"
              disabled={blocked}
              onClick={() => handleDayClick(iso)}
              title={blocked ? "Data indisponível" : `Selecionar ${iso}`}
              className={`tabular-nums flex h-9 w-full items-center justify-center rounded-lg border text-xs transition ${stateClass}`}
            >
              {format(day, "d")}
            </button>
          );
        })}
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[#e5e0d8] pt-2.5 text-[11px] text-[#5c6269]">
        <div className="flex items-center gap-3">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[#c84b31]" />
            Selecionado
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[#ded8ce]" />
            Ocupado
          </span>
        </div>
        <span>
          {planType === "MONTHLY"
            ? "Toque no dia de início (bloco de 30 dias)"
            : "Toque na data de entrada e saída"}
        </span>
      </div>
    </div>
  );
}
