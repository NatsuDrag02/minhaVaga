"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import {
  ArrowLeft,
  CalendarOff,
  Car,
  CheckCircle2,
  Clock,
  Database,
  LogOut,
  MapPin,
  MessageCircle,
  Pencil,
  Plus,
  ShieldCheck,
  Trash2,
  Users,
  XCircle,
} from "lucide-react";
import { BrandMark } from "./BrandMark";

const AltoDosFrancesesScene = dynamic(
  () =>
    import("./AltoDosFrancesesScene").then((m) => ({
      default: m.AltoDosFrancesesScene,
    })),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-full w-full items-center justify-center bg-[#ece8df] text-xs font-medium text-[#5c6269]">
        Carregando mapa topográfico 3D...
      </div>
    ),
  }
);
import { formatBRL, formatDateBR, todayIso } from "@/lib/pricing";
import {
  PAYMENT_PROVIDER_LABELS,
  SECTOR_3D_LABELS,
  TOWER_LABELS,
  type BlockedDateRecord,
  type BookingRecord,
  type BookingStatus,
  type OwnerRecord,
  type ParkingSpotRecord,
  type PayoutMode,
  type Sector3D,
  type Tower,
} from "@/lib/types";

interface SafeOwner extends OwnerRecord {
  hasMpAccessToken?: boolean;
}

interface DashboardResponse {
  mode: "postgres" | "local";
  owners: SafeOwner[];
  spots: ParkingSpotRecord[];
  bookings: BookingRecord[];
  blockedDates: BlockedDateRecord[];
  gateways: {
    mercadoPago: boolean;
    applePayStripe: boolean;
    nuPay: boolean;
  };
}

type TabKey = "bookings" | "spots" | "blocks" | "owners";

export function AdminClient() {
  const [authChecked, setAuthChecked] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);
  const [adminEmail, setAdminEmail] = useState("");
  const [password, setPassword] = useState("");
  const [authError, setAuthError] = useState<string | null>(null);
  const [loggingIn, setLoggingIn] = useState(false);

  const [activeTab, setActiveTab] = useState<TabKey>("bookings");
  const [data, setData] = useState<DashboardResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [bookingFilter, setBookingFilter] = useState<"ALL" | BookingStatus>("ALL");

  // Spot editor state
  const [editingSpotId, setEditingSpotId] = useState<string | null>(null);
  const [spotCode, setSpotCode] = useState("");
  const [spotShowCode, setSpotShowCode] = useState(false);
  const [spotTower, setSpotTower] = useState<Tower>("RIO_SENA");
  const [spotSector3d, setSpotSector3d] = useState<Sector3D>("rio_sena_covered");
  const [spotDailyBRL, setSpotDailyBRL] = useState("25");
  const [spotMonthlyBRL, setSpotMonthlyBRL] = useState("280");
  const [spotDescription, setSpotDescription] = useState("");
  const [spotOwnerId, setSpotOwnerId] = useState("");
  const [spotActive, setSpotActive] = useState(true);

  // Manual block state
  const [blockSpotId, setBlockSpotId] = useState("");
  const [blockStart, setBlockStart] = useState(todayIso());
  const [blockEnd, setBlockEnd] = useState(todayIso());
  const [blockReason, setBlockReason] = useState("Uso próprio");

  // Owner editor state
  const [editingOwnerId, setEditingOwnerId] = useState<string | null>(null);
  const [ownerName, setOwnerName] = useState("");
  const [ownerApt, setOwnerApt] = useState("");
  const [ownerWhatsapp, setOwnerWhatsapp] = useState("5598");
  const [ownerPayoutMode, setOwnerPayoutMode] = useState<PayoutMode>("MERCADOPAGO_DIRECT");
  const [ownerMpToken, setOwnerMpToken] = useState("");
  const [ownerStripeAccountId, setOwnerStripeAccountId] = useState("");
  const [ownerNuPayKey, setOwnerNuPayKey] = useState("");
  const [ownerNuPayToken, setOwnerNuPayToken] = useState("");
  const [ownerPixKey, setOwnerPixKey] = useState("");
  const [ownerPixName, setOwnerPixName] = useState("");

  const showToast = (msg: string) => {
    setFeedback(msg);
    setTimeout(() => setFeedback(null), 3500);
  };

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/admin/dashboard", { cache: "no-store" });
      if (res.status === 401) {
        setAuthenticated(false);
        return;
      }
      if (!res.ok) return;
      const json = (await res.json()) as DashboardResponse;
      setData(json);
      setSpotOwnerId((prev) => prev || json.owners[0]?.id || "");
      setBlockSpotId((prev) => prev || json.spots[0]?.id || "");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetch("/api/admin/login", { cache: "no-store" })
      .then((r) => r.json())
      .then((json) => {
        setAuthenticated(Boolean(json.authenticated));
        setAuthChecked(true);
        if (json.authenticated) {
          loadDashboard();
        }
      })
      .catch(() => setAuthChecked(true));
  }, [loadDashboard]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setLoggingIn(true);
    try {
      const res = await fetch("/api/admin/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: adminEmail, password }),
      });
      const json = await res.json();
      if (!res.ok) {
        setAuthError(json.error || "Falha ao entrar.");
        return;
      }
      setAuthenticated(true);
      await loadDashboard();
    } catch {
      setAuthError("Falha de conexão ao autenticar. Tente novamente.");
    } finally {
      setLoggingIn(false);
    }
  };

  const handleLogout = async () => {
    await fetch("/api/admin/login", { method: "DELETE" });
    setAuthenticated(false);
    setData(null);
  };

  const handleBookingAction = async (
    id: string,
    action: "CONFIRM_PAID" | "CANCEL" | "REOPEN_PENDING"
  ) => {
    const res = await fetch(`/api/admin/bookings/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      showToast(json.error || "Não foi possível atualizar a reserva.");
      return;
    }
    showToast(
      action === "CONFIRM_PAID"
        ? "Pagamento confirmado e datas bloqueadas no calendário."
        : action === "CANCEL"
          ? "Reserva cancelada e datas liberadas."
          : "Reserva reaberta como pendente."
    );
    await loadDashboard();
  };

  const startEditSpot = (spot: ParkingSpotRecord) => {
    setEditingSpotId(spot.id);
    setSpotCode(spot.spotCode);
    setSpotShowCode(spot.showSpotCodePublicly);
    setSpotTower(spot.tower);
    setSpotSector3d(spot.sector3d);
    setSpotDailyBRL(spot.dailyPriceCents ? String(spot.dailyPriceCents / 100) : "");
    setSpotMonthlyBRL(spot.monthlyPriceCents ? String(spot.monthlyPriceCents / 100) : "");
    setSpotDescription(spot.description);
    setSpotOwnerId(spot.ownerId);
    setSpotActive(spot.active);
    setActiveTab("spots");
  };

  const resetSpotForm = () => {
    setEditingSpotId(null);
    setSpotCode("");
    setSpotShowCode(false);
    setSpotTower("RIO_SENA");
    setSpotSector3d("rio_sena_covered");
    setSpotDailyBRL("25");
    setSpotMonthlyBRL("280");
    setSpotDescription("");
    setSpotActive(true);
    if (data?.owners[0]) setSpotOwnerId(data.owners[0].id);
  };

  const handleSelectRegion = (sector: Sector3D) => {
    setSpotSector3d(sector);
    if (sector === "rio_sena_covered" || sector === "podium_deck") {
      setSpotTower("RIO_SENA");
    } else {
      setSpotTower("RIO_ANIL");
    }
  };

  const handleSaveSpot = async (e: React.FormEvent) => {
    e.preventDefault();
    const dailyNum = Number(spotDailyBRL.replace(",", "."));
    const monthlyNum = Number(spotMonthlyBRL.replace(",", "."));
    const cleanDesc = spotDescription.trim();
    const firstClause = cleanDesc.split(/[.,;\n]/)[0]?.trim() || cleanDesc;
    const derivedTitle =
      firstClause.length >= 3
        ? firstClause.slice(0, 48)
        : SECTOR_3D_LABELS[spotSector3d];

    const payload = {
      id: editingSpotId || undefined,
      title: derivedTitle,
      spotCode,
      showSpotCodePublicly: spotShowCode,
      tower: spotTower,
      level: SECTOR_3D_LABELS[spotSector3d],
      sector3d: spotSector3d,
      covered: false,
      vehicleSize: "SUV" as const,
      description: cleanDesc,
      highlights: [],
      dailyPriceCents: dailyNum > 0 ? Math.round(dailyNum * 100) : null,
      monthlyPriceCents: monthlyNum > 0 ? Math.round(monthlyNum * 100) : null,
      minDailyDays: 1,
      active: spotActive,
      ownerId: spotOwnerId || data?.owners[0]?.id || "",
    };

    const res = await fetch("/api/admin/spots", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const json = await res.json();
    if (!res.ok) {
      showToast(json.error || "Erro ao salvar vaga.");
      return;
    }
    showToast(editingSpotId ? "Vaga atualizada." : "Nova vaga publicada.");
    resetSpotForm();
    await loadDashboard();
  };

  const handleDeleteSpot = async (id: string) => {
    if (
      typeof window !== "undefined" &&
      !window.confirm("Remover esta vaga e todas as suas reservas/bloqueios?")
    ) {
      return;
    }
    const res = await fetch(`/api/admin/spots?id=${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    if (res.ok) {
      showToast("Vaga removida.");
      await loadDashboard();
    }
  };

  const handleAddBlock = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch("/api/admin/blocks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        spotId: blockSpotId,
        startDate: blockStart,
        endDate: blockEnd,
        reason: blockReason,
      }),
    });
    const json = await res.json();
    if (!res.ok) {
      showToast(json.error || "Erro ao bloquear datas.");
      return;
    }
    showToast("Período bloqueado na agenda da vaga.");
    await loadDashboard();
  };

  const handleDeleteBlock = async (id: string) => {
    const res = await fetch(`/api/admin/blocks?id=${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    if (res.ok) {
      showToast("Bloqueio removido.");
      await loadDashboard();
    }
  };

  const startEditOwner = (owner: SafeOwner) => {
    setEditingOwnerId(owner.id);
    setOwnerName(owner.name);
    setOwnerApt(owner.apartment || "");
    setOwnerWhatsapp(owner.whatsapp);
    setOwnerPayoutMode(owner.payoutMode);
    setOwnerMpToken(owner.mpAccessToken || "");
    setOwnerStripeAccountId(owner.stripeAccountId || "");
    setOwnerNuPayKey(owner.nupayMerchantKey || "");
    setOwnerNuPayToken(owner.nupayMerchantToken || "");
    setOwnerPixKey(owner.pixKey || "");
    setOwnerPixName(owner.pixReceiverName || "");
  };

  const resetOwnerForm = () => {
    setEditingOwnerId(null);
    setOwnerName("");
    setOwnerApt("");
    setOwnerWhatsapp("5598");
    setOwnerPayoutMode("MERCADOPAGO_DIRECT");
    setOwnerMpToken("");
    setOwnerStripeAccountId("");
    setOwnerNuPayKey("");
    setOwnerNuPayToken("");
    setOwnerPixKey("");
    setOwnerPixName("");
  };

  const handleSaveOwner = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch("/api/admin/owners", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: editingOwnerId || undefined,
        name: ownerName,
        apartment: ownerApt || null,
        whatsapp: ownerWhatsapp,
        payoutMode: ownerPayoutMode,
        mpAccessToken: ownerMpToken || null,
        stripeAccountId: ownerStripeAccountId || null,
        nupayMerchantKey: ownerNuPayKey || null,
        nupayMerchantToken: ownerNuPayToken || null,
        pixKey: ownerPixKey || null,
        pixReceiverName: ownerPixName || null,
      }),
    });
    const json = await res.json();
    if (!res.ok) {
      showToast(json.error || "Erro ao salvar proprietário.");
      return;
    }
    showToast("Dados de recebimento salvos (0% comissão).");
    resetOwnerForm();
    await loadDashboard();
  };

  const filteredBookings = useMemo(() => {
    if (!data) return [];
    if (bookingFilter === "ALL") return data.bookings;
    return data.bookings.filter((b) => b.status === bookingFilter);
  }, [data, bookingFilter]);

  const pendingCount = useMemo(
    () => data?.bookings.filter((b) => b.status === "PENDING").length ?? 0,
    [data]
  );

  const confirmedTotalCents = useMemo(
    () =>
      data?.bookings
        .filter((b) => b.status === "CONFIRMED")
        .reduce((acc, b) => acc + b.totalCents, 0) ?? 0,
    [data]
  );

  if (!authChecked) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#f7f5f1] text-sm text-[#5c6269]">
        Verificando acesso...
      </div>
    );
  }

  if (!authenticated) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#f7f5f1] px-4 py-12">
        <div className="w-full max-w-md rounded-2xl border border-[#e5e0d8] bg-white p-7 shadow-sm">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#5c6269] hover:text-[#17181a]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Voltar para a página de vagas
          </Link>

          <h1 className="mt-4 text-2xl font-extrabold tracking-tight text-[#17181a]">
            Painel do Anunciante
          </h1>
          <p className="mt-1.5 text-sm text-[#4e5359]">
            Acesso exclusivo para gerenciar vagas, reservas, bloqueios de agenda e
            recebedores do Condomínio Alto dos Franceses.
          </p>

          <form onSubmit={handleLogin} className="mt-5 space-y-3.5">
            <div>
              <label
                htmlFor="admin-email"
                className="mb-1 block text-xs font-semibold text-[#4e5359]"
              >
                E-mail do administrador
              </label>
              <input
                id="admin-email"
                type="email"
                required
                value={adminEmail}
                onChange={(e) => setAdminEmail(e.target.value)}
                placeholder="seu-email@dominio.com.br"
                className="w-full rounded-xl border border-[#dcd5c9] px-3.5 py-2.5 text-sm text-[#17181a] focus:border-[#c84b31] focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="admin-pass"
                className="mb-1 block text-xs font-semibold text-[#4e5359]"
              >
                Senha
              </label>
              <input
                id="admin-pass"
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Digite sua senha"
                className="w-full rounded-xl border border-[#dcd5c9] px-3.5 py-2.5 text-sm text-[#17181a] focus:border-[#c84b31] focus:outline-none"
              />
            </div>

            {authError && (
              <p className="rounded-lg bg-[#fef2f2] px-3 py-2 text-xs font-medium text-[#b91c1c]">
                {authError}
              </p>
            )}

            <button
              type="submit"
              disabled={loggingIn}
              className="w-full rounded-xl bg-[#17181a] py-3 text-sm font-bold text-white transition hover:bg-[#2c2f34] disabled:opacity-50"
            >
              {loggingIn ? "Entrando..." : "Entrar no painel"}
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#f7f5f1] text-[#17181a]">
      <header className="sticky top-0 z-20 border-b border-[#e5e0d8] bg-white">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="inline-flex items-center gap-2 rounded-xl pr-1 text-[#17181a] transition hover:opacity-85"
              aria-label="Voltar à vitrine pública"
            >
              <BrandMark size={36} />
            </Link>
            <div>
              <h1 className="text-base font-extrabold tracking-tight text-[#17181a]">
                Gestão de Vagas — Alto dos Franceses
              </h1>
              <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#5c6269]">
                <span className="inline-flex items-center gap-1">
                  <Database className="h-3 w-3 text-[#0f766e]" />
                  PostgreSQL: <strong>{data?.mode === "postgres" ? "Conectado" : "Configurar .env"}</strong>
                </span>
                <span>•</span>
                <span>
                  Mercado Pago: <strong>{data?.gateways.mercadoPago ? "Ativo" : "Pendente .env"}</strong>
                </span>
                <span>•</span>
                <span>
                  Apple Pay: <strong>{data?.gateways.applePayStripe ? "Ativo" : "Pendente .env"}</strong>
                </span>
                <span>•</span>
                <span>
                  NuPay: <strong>{data?.gateways.nuPay ? "Ativo" : "Pendente .env"}</strong>
                </span>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={handleLogout}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#dfd8cc] px-3 py-1.5 text-xs font-semibold text-[#4e5359] hover:bg-[#f2ede5] hover:text-[#17181a]"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sair
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-7 sm:px-6 lg:px-8">
        {feedback && (
          <div className="mb-5 rounded-xl border border-[#b7ddd6] bg-[#eef7f5] px-4 py-3 text-sm font-semibold text-[#0f524c]">
            {feedback}
          </div>
        )}

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-xl border border-[#e5e0d8] bg-white p-4">
            <span className="text-xs font-semibold text-[#5c6269]">
              Reservas Pendentes
            </span>
            <p className="tabular-nums mt-1 text-2xl font-extrabold text-[#b45309]">
              {pendingCount}
            </p>
          </div>
          <div className="rounded-xl border border-[#e5e0d8] bg-white p-4">
            <span className="text-xs font-semibold text-[#5c6269]">
              Confirmadas (Total)
            </span>
            <p className="tabular-nums mt-1 text-2xl font-extrabold text-[#0f766e]">
              {formatBRL(confirmedTotalCents)}
            </p>
          </div>
          <div className="rounded-xl border border-[#e5e0d8] bg-white p-4">
            <span className="text-xs font-semibold text-[#5c6269]">Vagas Ativas</span>
            <p className="tabular-nums mt-1 text-2xl font-extrabold text-[#17181a]">
              {data?.spots.filter((s) => s.active).length ?? 0}
            </p>
          </div>
          <div className="rounded-xl border border-[#e5e0d8] bg-white p-4">
            <span className="text-xs font-semibold text-[#5c6269]">
              Taxa de Comissão
            </span>
            <p className="tabular-nums mt-1 text-2xl font-extrabold text-[#17181a]">
              0%
            </p>
          </div>
        </div>

        <div className="mt-6 flex flex-wrap gap-2 border-b border-[#e5e0d8] pb-3">
          {(
            [
              { key: "bookings", label: `Reservas (${data?.bookings.length ?? 0})`, icon: Clock },
              { key: "spots", label: `Vagas (${data?.spots.length ?? 0})`, icon: Car },
              {
                key: "blocks",
                label: `Bloqueios (${data?.blockedDates.length ?? 0})`,
                icon: CalendarOff,
              },
              {
                key: "owners",
                label: `Recebedores / Condôminos (${data?.owners.length ?? 0})`,
                icon: Users,
              },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => setActiveTab(tab.key)}
                className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition ${
                  active
                    ? "bg-[#17181a] text-white"
                    : "border border-[#e5e0d8] bg-white text-[#4e5359] hover:bg-[#f2ede5]"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>

        {loading && !data ? (
          <div className="py-12 text-center text-sm text-[#5c6269]">
            Carregando dados...
          </div>
        ) : null}

        {/* ABA 1: RESERVAS */}
        {activeTab === "bookings" && data && (
          <section className="mt-6">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-1.5">
                {(["ALL", "PENDING", "CONFIRMED", "CANCELLED"] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setBookingFilter(st)}
                    className={`rounded-full px-3 py-1 text-xs font-bold transition ${
                      bookingFilter === st
                        ? "bg-[#c84b31] text-white"
                        : "border border-[#e5e0d8] bg-white text-[#4e5359] hover:bg-[#f2ede5]"
                    }`}
                  >
                    {st === "ALL"
                      ? "Todas"
                      : st === "PENDING"
                        ? "Pendentes"
                        : st === "CONFIRMED"
                          ? "Confirmadas"
                          : "Canceladas"}
                  </button>
                ))}
              </div>
            </div>

            {filteredBookings.length === 0 ? (
              <div className="rounded-2xl border border-[#e5e0d8] bg-white p-10 text-center text-sm text-[#5c6269]">
                Nenhuma reserva registrada neste filtro.
              </div>
            ) : (
              <div className="space-y-3">
                {filteredBookings.map((bk) => {
                  const guestWaPhone = bk.guestPhone.replace(/\D/g, "");
                  const guestWaLink = `https://wa.me/${
                    guestWaPhone.startsWith("55") ? guestWaPhone : `55${guestWaPhone}`
                  }?text=${encodeURIComponent(
                    `Olá ${bk.guestName}! Sua reserva ${bk.code} (${bk.spotTitle}, vaga ${bk.spotCode || ""}) de ${formatDateBR(bk.startDate)} a ${formatDateBR(bk.endDate)} no Condomínio Alto dos Franceses está ${bk.status === "CONFIRMED" ? "CONFIRMADA" : "em andamento"}.`
                  )}`;

                  return (
                    <div
                      key={bk.id}
                      className="rounded-2xl border border-[#e5e0d8] bg-white p-5"
                    >
                      <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-center">
                        <div className="space-y-1.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-xs font-bold text-[#17181a]">
                              {bk.code}
                            </span>
                            <span
                              className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                                bk.status === "CONFIRMED"
                                  ? "bg-[#dcfce7] text-[#166534]"
                                  : bk.status === "PENDING"
                                    ? "bg-[#fef3c7] text-[#92400e]"
                                    : "bg-[#f3f4f6] text-[#4b5563]"
                              }`}
                            >
                              {bk.status === "CONFIRMED"
                                ? "Confirmada (Datas bloqueadas)"
                                : bk.status === "PENDING"
                                  ? "Pendente de pagamento"
                                  : "Cancelada"}
                            </span>
                            <span className="rounded-full bg-[#f2ede5] px-2.5 py-0.5 text-[11px] font-semibold text-[#4e5359]">
                              {PAYMENT_PROVIDER_LABELS[bk.paymentProvider]}
                            </span>
                            <span className="rounded-full bg-[#eef7f5] px-2.5 py-0.5 text-[11px] font-semibold text-[#0f766e]">
                              Recebedor: {bk.ownerName || "Proprietário"} (0%)
                            </span>
                          </div>

                          <p className="text-sm font-bold text-[#17181a]">
                            {bk.spotTitle}{" "}
                            {bk.spotCode && (
                              <span className="font-mono text-xs text-[#c84b31]">
                                [{bk.spotCode}]
                              </span>
                            )}
                          </p>

                          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-[#4e5359]">
                            <span className="tabular-nums font-semibold text-[#17181a]">
                              {formatDateBR(bk.startDate)} → {formatDateBR(bk.endDate)}
                            </span>
                            <span>
                              Cliente: <strong>{bk.guestName}</strong> ({bk.guestPhone})
                            </span>
                            {bk.guestApartment && <span>Apto: {bk.guestApartment}</span>}
                            {(bk.vehicleModel || bk.vehiclePlate) && (
                              <span>
                                Veículo:{" "}
                                {[bk.vehicleModel, bk.vehiclePlate]
                                  .filter(Boolean)
                                  .join(" • ")}
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 lg:justify-end">
                          <span className="tabular-nums mr-2 text-lg font-extrabold text-[#17181a]">
                            {formatBRL(bk.totalCents)}
                          </span>

                          {bk.status === "PENDING" && (
                            <button
                              type="button"
                              onClick={() => handleBookingAction(bk.id, "CONFIRM_PAID")}
                              className="inline-flex items-center gap-1.5 rounded-xl bg-[#0f766e] px-3.5 py-2 text-xs font-bold text-white transition hover:bg-[#0d625b]"
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              Confirmar manualmente
                            </button>
                          )}

                          {bk.status !== "CANCELLED" && (
                            <button
                              type="button"
                              onClick={() => handleBookingAction(bk.id, "CANCEL")}
                              className="inline-flex items-center gap-1.5 rounded-xl border border-[#e5d0cf] bg-[#fef2f2] px-3 py-2 text-xs font-bold text-[#b91c1c] transition hover:bg-[#fee2e2]"
                            >
                              <XCircle className="h-3.5 w-3.5" />
                              Cancelar
                            </button>
                          )}

                          <a
                            href={guestWaLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 rounded-xl border border-[#d6cfc3] bg-[#faf8f5] px-3 py-2 text-xs font-bold text-[#17181a] hover:bg-[#efeae2]"
                          >
                            <MessageCircle className="h-3.5 w-3.5 text-[#15803d]" />
                            WhatsApp
                          </a>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {/* ABA 2: VAGAS */}
        {activeTab === "spots" && data && (
          <section className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12">
            <div className="space-y-3 lg:col-span-6">
              <h2 className="text-sm font-bold uppercase tracking-wide text-[#5c6269]">
                Vagas cadastradas
              </h2>
              {data.spots.map((sp) => {
                const owner = data.owners.find((o) => o.id === sp.ownerId);
                return (
                  <div
                    key={sp.id}
                    className="rounded-2xl border border-[#e5e0d8] bg-white p-5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs font-bold text-[#c84b31]">
                            {sp.spotCode}
                          </span>
                          <span className="text-xs font-semibold text-[#5c6269]">
                            {TOWER_LABELS[sp.tower]} • {sp.level}
                          </span>
                          {!sp.active && (
                            <span className="rounded bg-[#f3f4f6] px-2 py-0.5 text-[11px] font-bold text-[#4b5563]">
                              Pausada
                            </span>
                          )}
                        </div>
                        <h3 className="mt-1 text-base font-bold text-[#17181a]">
                          {sp.title}
                        </h3>
                        <p className="mt-1 text-xs text-[#5c6269]">
                          Recebedor: <strong>{owner?.name || "—"}</strong> (0% comissão)
                        </p>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => startEditSpot(sp)}
                          className="rounded-lg border border-[#e5e0d8] p-2 text-[#4e5359] hover:bg-[#f2ede5] hover:text-[#17181a]"
                          aria-label="Editar vaga"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteSpot(sp.id)}
                          className="rounded-lg border border-[#f0d5d5] p-2 text-[#b91c1c] hover:bg-[#fef2f2]"
                          aria-label="Remover vaga"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="mt-3 flex flex-wrap gap-3 border-t border-[#f0ebe3] pt-3 text-xs font-bold">
                      {sp.dailyPriceCents && (
                        <span className="tabular-nums text-[#17181a]">
                          Diária: {formatBRL(sp.dailyPriceCents)}
                        </span>
                      )}
                      {sp.monthlyPriceCents && (
                        <span className="tabular-nums text-[#0f766e]">
                          Mensal: {formatBRL(sp.monthlyPriceCents)}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            <form
              onSubmit={handleSaveSpot}
              className="rounded-2xl border border-[#e5e0d8] bg-white p-6 lg:col-span-6"
            >
              <div className="flex items-center justify-between">
                <h2 className="text-base font-extrabold text-[#17181a]">
                  {editingSpotId ? "Editar vaga" : "Anunciar nova vaga"}
                </h2>
                {editingSpotId && (
                  <button
                    type="button"
                    onClick={resetSpotForm}
                    className="text-xs font-semibold text-[#6e747c] underline"
                  >
                    Cancelar edição
                  </button>
                )}
              </div>

              <div className="mt-4 space-y-3">
                {/* Seletor visual estático de região no mapa */}
                <div>
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <label className="block text-xs font-semibold text-[#4e5359]">
                      Região da vaga no mapa *
                    </label>
                    <span className="inline-flex items-center gap-1 rounded-full bg-[#fdf2ef] px-2 py-0.5 text-[10px] font-bold text-[#c84b31]">
                      <MapPin className="h-3 w-3" />
                      {SECTOR_3D_LABELS[spotSector3d]}
                    </span>
                  </div>

                  <div className="relative h-[230px] w-full overflow-hidden rounded-xl border border-[#dcd5c9] bg-[#ece8df]">
                    <AltoDosFrancesesScene
                      mode="topographic"
                      pickerMode
                      activeSector={spotSector3d}
                      onSelectSector={handleSelectRegion}
                      interactiveControls={false}
                    />
                  </div>

                  <div className="mt-2 grid grid-cols-2 gap-1.5">
                    {(
                      [
                        { sector: "rio_sena_covered", num: "1", label: "Frente Torre Rio Sena" },
                        { sector: "front_bay", num: "2", label: "Frente Torre Rio Anil" },
                        { sector: "rio_anil_covered", num: "3", label: "Atrás da Torre Rio Anil" },
                        { sector: "podium_deck", num: "4", label: "Lateral Torre Rio Sena" },
                      ] as const
                    ).map((opt) => {
                      const active = spotSector3d === opt.sector;
                      return (
                        <button
                          key={opt.sector}
                          type="button"
                          onClick={() => handleSelectRegion(opt.sector)}
                          className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-left text-[11px] font-bold transition ${
                            active
                              ? "border-[#c84b31] bg-[#fdf4f1] text-[#c84b31]"
                              : "border-[#e5e0d8] bg-[#faf8f5] text-[#3c4147] hover:border-[#cfc7ba]"
                          }`}
                        >
                          <span
                            className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[10px] font-extrabold text-white ${
                              active ? "bg-[#c84b31]" : "bg-[#17181a]"
                            }`}
                          >
                            {opt.num}
                          </span>
                          <span className="truncate">{opt.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#4e5359]">
                    Descrição do local exato *
                  </label>
                  <textarea
                    required
                    rows={2}
                    value={spotDescription}
                    onChange={(e) => setSpotDescription(e.target.value)}
                    placeholder="Ex.: Em frente à Torre Rio Sena ou atrás da Torre Rio Anil"
                    className="w-full rounded-lg border border-[#dcd5c9] px-3 py-2 text-sm"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[#4e5359]">
                      Número / Código da vaga *
                    </label>
                    <input
                      required
                      value={spotCode}
                      onChange={(e) => setSpotCode(e.target.value)}
                      placeholder="V-14"
                      className="w-full rounded-lg border border-[#dcd5c9] px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[#4e5359]">
                      Torre mais próxima
                    </label>
                    <select
                      value={spotTower}
                      onChange={(e) => setSpotTower(e.target.value as Tower)}
                      className="w-full rounded-lg border border-[#dcd5c9] bg-white px-3 py-2 text-sm"
                    >
                      {(Object.keys(TOWER_LABELS) as Tower[]).map((k) => (
                        <option key={k} value={k}>
                          {TOWER_LABELS[k]}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[#4e5359]">
                      Diária (R$)
                    </label>
                    <input
                      value={spotDailyBRL}
                      onChange={(e) => setSpotDailyBRL(e.target.value)}
                      placeholder="25"
                      className="w-full rounded-lg border border-[#dcd5c9] px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[#4e5359]">
                      Mensal (R$)
                    </label>
                    <input
                      value={spotMonthlyBRL}
                      onChange={(e) => setSpotMonthlyBRL(e.target.value)}
                      placeholder="280"
                      className="w-full rounded-lg border border-[#dcd5c9] px-3 py-2 text-sm"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#4e5359]">
                    Proprietário / Recebedor (0% comissão)
                  </label>
                  <select
                    value={spotOwnerId}
                    onChange={(e) => setSpotOwnerId(e.target.value)}
                    className="w-full rounded-lg border border-[#dcd5c9] bg-white px-3 py-2 text-sm"
                  >
                    {data.owners.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name} {o.apartment ? `(${o.apartment})` : ""}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex flex-wrap gap-4 pt-1 text-xs font-semibold text-[#3c4147]">
                  <label className="inline-flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={spotShowCode}
                      onChange={(e) => setSpotShowCode(e.target.checked)}
                      className="accent-[#c84b31]"
                    />
                    Exibir nº da vaga antes do pagamento
                  </label>
                  <label className="inline-flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={spotActive}
                      onChange={(e) => setSpotActive(e.target.checked)}
                      className="accent-[#c84b31]"
                    />
                    Anúncio ativo
                  </label>
                </div>

                <button
                  type="submit"
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#c84b31] py-3 text-sm font-bold text-white transition hover:bg-[#a63b24]"
                >
                  <Plus className="h-4 w-4" />
                  {editingSpotId ? "Salvar alterações da vaga" : "Publicar vaga"}
                </button>
              </div>
            </form>
          </section>
        )}

        {/* ABA 3: BLOQUEIOS MANUAIS */}
        {activeTab === "blocks" && data && (
          <section className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12">
            <form
              onSubmit={handleAddBlock}
              className="rounded-2xl border border-[#e5e0d8] bg-white p-6 lg:col-span-5"
            >
              <h2 className="text-base font-extrabold text-[#17181a]">
                Bloquear datas manualmente
              </h2>
              <p className="mt-1 text-xs text-[#5c6269]">
                Use quando for utilizar a vaga ou fechar um período fora do site.
              </p>

              <div className="mt-4 space-y-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#4e5359]">
                    Vaga
                  </label>
                  <select
                    value={blockSpotId}
                    onChange={(e) => setBlockSpotId(e.target.value)}
                    className="w-full rounded-lg border border-[#dcd5c9] bg-white px-3 py-2 text-sm"
                  >
                    {data.spots.map((sp) => (
                      <option key={sp.id} value={sp.id}>
                        {sp.spotCode} — {sp.title}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[#4e5359]">
                      De
                    </label>
                    <input
                      type="date"
                      required
                      value={blockStart}
                      onChange={(e) => setBlockStart(e.target.value)}
                      className="w-full rounded-lg border border-[#dcd5c9] px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[#4e5359]">
                      Até
                    </label>
                    <input
                      type="date"
                      required
                      value={blockEnd}
                      onChange={(e) => setBlockEnd(e.target.value)}
                      className="w-full rounded-lg border border-[#dcd5c9] px-3 py-2 text-sm"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#4e5359]">
                    Motivo interno
                  </label>
                  <input
                    value={blockReason}
                    onChange={(e) => setBlockReason(e.target.value)}
                    placeholder="Uso próprio / Visitante"
                    className="w-full rounded-lg border border-[#dcd5c9] px-3 py-2 text-sm"
                  />
                </div>

                <button
                  type="submit"
                  className="w-full rounded-xl bg-[#17181a] py-2.5 text-sm font-bold text-white hover:bg-[#2c2f34]"
                >
                  Adicionar bloqueio
                </button>
              </div>
            </form>

            <div className="space-y-3 lg:col-span-7">
              <h2 className="text-sm font-bold uppercase tracking-wide text-[#5c6269]">
                Bloqueios ativos
              </h2>
              {data.blockedDates.length === 0 ? (
                <div className="rounded-2xl border border-[#e5e0d8] bg-white p-8 text-center text-sm text-[#5c6269]">
                  Nenhum bloqueio manual cadastrado.
                </div>
              ) : (
                data.blockedDates.map((bl) => {
                  const sp = data.spots.find((s) => s.id === bl.spotId);
                  return (
                    <div
                      key={bl.id}
                      className="flex items-center justify-between gap-4 rounded-2xl border border-[#e5e0d8] bg-white p-4"
                    >
                      <div>
                        <p className="text-sm font-bold text-[#17181a]">
                          {sp ? `${sp.spotCode} — ${sp.title}` : bl.spotId}
                        </p>
                        <p className="tabular-nums mt-0.5 text-xs text-[#4e5359]">
                          {formatDateBR(bl.startDate)} → {formatDateBR(bl.endDate)}
                          {bl.reason ? ` • ${bl.reason}` : ""}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDeleteBlock(bl.id)}
                        className="rounded-lg border border-[#f0d5d5] px-3 py-1.5 text-xs font-bold text-[#b91c1c] hover:bg-[#fef2f2]"
                      >
                        Liberar
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </section>
        )}

        {/* ABA 4: RECEBEDORES / OUTROS CONDÔMINOS (0% COMISSÃO) */}
        {activeTab === "owners" && data && (
          <section className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12">
            <div className="space-y-3 lg:col-span-6">
              <div className="rounded-2xl border border-[#d6e7e3] bg-[#f4faf8] p-4 text-xs leading-relaxed text-[#255751]">
                <strong className="flex items-center gap-1.5 text-[#0f766e]">
                  <ShieldCheck className="h-4 w-4" />
                  Recebimento direto ao proprietário (0% comissão)
                </strong>
                <p className="mt-1.5">
                  Sua vaga principal usa as chaves configuradas no <code className="font-mono">.env</code>{" "}
                  (Mercado Pago, Apple Pay / Stripe e NuPay). Ao cadastrar outros condôminos,
                  você pode informar a credencial individual deles para que 100% do pagamento
                  caia direto na conta do proprietário.
                </p>
              </div>

              {data.owners.map((owner) => (
                <div
                  key={owner.id}
                  className="rounded-2xl border border-[#e5e0d8] bg-white p-5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="text-base font-bold text-[#17181a]">
                          {owner.name}
                        </h3>
                        {owner.isPrimaryAdmin && (
                          <span className="rounded-full bg-[#17181a] px-2 py-0.5 text-[10px] font-bold text-white">
                            Principal
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 text-xs text-[#5c6269]">
                        {owner.apartment || "Condômino"} • WhatsApp: {owner.whatsapp}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => startEditOwner(owner)}
                      className="rounded-lg border border-[#e5e0d8] px-3 py-1.5 text-xs font-bold text-[#17181a] hover:bg-[#f2ede5]"
                    >
                      Editar
                    </button>
                  </div>

                  <div className="mt-3 flex flex-wrap gap-2 border-t border-[#f0ebe3] pt-3 text-xs">
                    <span className="rounded-full bg-[#eef7f5] px-2.5 py-1 font-semibold text-[#0f766e]">
                      Modo:{" "}
                      {owner.payoutMode === "ADMIN_DEFAULT"
                        ? "Credenciais principais (.env)"
                        : owner.payoutMode === "MERCADOPAGO_DIRECT"
                          ? "Mercado Pago do condômino"
                          : owner.payoutMode === "STRIPE_DIRECT"
                            ? "Stripe / Apple Pay Connect (0%)"
                            : owner.payoutMode === "NUPAY_DIRECT"
                              ? "NuPay próprio do condômino"
                              : "Pix Direto do condômino"}
                    </span>
                    {owner.pixKey && (
                      <span className="rounded-full bg-[#faf8f5] px-2.5 py-1 font-mono text-[11px] text-[#4e5359]">
                        Pix: {owner.pixKey}
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>

            <form
              onSubmit={handleSaveOwner}
              className="rounded-2xl border border-[#e5e0d8] bg-white p-6 lg:col-span-6"
            >
              <div className="flex items-center justify-between">
                <h2 className="text-base font-extrabold text-[#17181a]">
                  {editingOwnerId ? "Editar recebedor" : "Cadastrar condômino recebedor"}
                </h2>
                {editingOwnerId && (
                  <button
                    type="button"
                    onClick={resetOwnerForm}
                    className="text-xs font-semibold text-[#6e747c] underline"
                  >
                    Novo cadastro
                  </button>
                )}
              </div>

              <div className="mt-4 space-y-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#4e5359]">
                    Nome completo *
                  </label>
                  <input
                    required
                    value={ownerName}
                    onChange={(e) => setOwnerName(e.target.value)}
                    placeholder="Ex.: Carlos Eduardo"
                    className="w-full rounded-lg border border-[#dcd5c9] px-3 py-2 text-sm"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[#4e5359]">
                      Torre / Apto
                    </label>
                    <input
                      value={ownerApt}
                      onChange={(e) => setOwnerApt(e.target.value)}
                      placeholder="Torre Rio Anil — 1104"
                      className="w-full rounded-lg border border-[#dcd5c9] px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[#4e5359]">
                      WhatsApp *
                    </label>
                    <input
                      required
                      value={ownerWhatsapp}
                      onChange={(e) => setOwnerWhatsapp(e.target.value)}
                      placeholder="5598999990000"
                      className="w-full rounded-lg border border-[#dcd5c9] px-3 py-2 text-sm"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#4e5359]">
                    Destino do pagamento (0% comissão)
                  </label>
                  <select
                    value={ownerPayoutMode}
                    onChange={(e) => setOwnerPayoutMode(e.target.value as PayoutMode)}
                    className="w-full rounded-lg border border-[#dcd5c9] bg-white px-3 py-2 text-sm"
                  >
                    <option value="ADMIN_DEFAULT">
                      Usar credenciais principais (.env — Mercado Pago / Apple Pay / NuPay)
                    </option>
                    <option value="MERCADOPAGO_DIRECT">
                      Mercado Pago próprio deste condômino (100% direto)
                    </option>
                    <option value="STRIPE_DIRECT">
                      Apple Pay / Cartão via Stripe Connect (0% taxa)
                    </option>
                    <option value="NUPAY_DIRECT">
                      NuPay próprio deste condômino (100% direto)
                    </option>
                    <option value="PIX_DIRECT">
                      Chave Pix direta deste condômino (sem gateway)
                    </option>
                  </select>
                </div>

                {ownerPayoutMode === "MERCADOPAGO_DIRECT" && (
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[#4e5359]">
                      Mercado Pago Access Token do condômino
                    </label>
                    <input
                      type="password"
                      value={ownerMpToken}
                      onChange={(e) => setOwnerMpToken(e.target.value)}
                      placeholder="APP_USR-..."
                      className="w-full rounded-lg border border-[#dcd5c9] px-3 py-2 font-mono text-xs"
                    />
                  </div>
                )}

                {ownerPayoutMode === "STRIPE_DIRECT" && (
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[#4e5359]">
                      Stripe Connected Account ID (Apple Pay / Cartão)
                    </label>
                    <input
                      value={ownerStripeAccountId}
                      onChange={(e) => setOwnerStripeAccountId(e.target.value)}
                      placeholder="acct_1..."
                      className="w-full rounded-lg border border-[#dcd5c9] px-3 py-2 font-mono text-xs"
                    />
                  </div>
                )}

                {ownerPayoutMode === "NUPAY_DIRECT" && (
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-[#4e5359]">
                        NuPay Merchant Key
                      </label>
                      <input
                        value={ownerNuPayKey}
                        onChange={(e) => setOwnerNuPayKey(e.target.value)}
                        placeholder="Merchant Key"
                        className="w-full rounded-lg border border-[#dcd5c9] px-3 py-2 font-mono text-xs"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-[#4e5359]">
                        NuPay Merchant Token
                      </label>
                      <input
                        type="password"
                        value={ownerNuPayToken}
                        onChange={(e) => setOwnerNuPayToken(e.target.value)}
                        placeholder="Merchant Token"
                        className="w-full rounded-lg border border-[#dcd5c9] px-3 py-2 font-mono text-xs"
                      />
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[#4e5359]">
                      Chave Pix (opcional)
                    </label>
                    <input
                      value={ownerPixKey}
                      onChange={(e) => setOwnerPixKey(e.target.value)}
                      placeholder="CPF, celular ou e-mail"
                      className="w-full rounded-lg border border-[#dcd5c9] px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[#4e5359]">
                      Nome no comprovante Pix
                    </label>
                    <input
                      value={ownerPixName}
                      onChange={(e) => setOwnerPixName(e.target.value)}
                      placeholder="Nome do titular"
                      className="w-full rounded-lg border border-[#dcd5c9] px-3 py-2 text-sm"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  className="w-full rounded-xl bg-[#0f766e] py-3 text-sm font-bold text-white hover:bg-[#0d625b]"
                >
                  {editingOwnerId ? "Atualizar recebedor" : "Salvar condômino recebedor"}
                </button>
              </div>
            </form>
          </section>
        )}
      </main>
    </div>
  );
}
