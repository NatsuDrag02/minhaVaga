import fs from "fs/promises";
import os from "os";
import path from "path";
import crypto from "crypto";
import { prisma } from "./prisma";
import { ensurePostgresSchemaReady } from "./db-bootstrap";
import { rangesOverlap } from "./pricing";
import { encryptSecret, normalizeBrazilianPhone } from "./security";
import {
  resolveOwnerMercadoPagoToken,
  resolveOwnerNuPayConfig,
  resolveOwnerStripeConfig,
} from "./payments";
import {
  TOWER_LABELS,
  VEHICLE_SIZE_LABELS,
  type BlockedDateRecord,
  type BlockedRange,
  type BookingRecord,
  type BookingStatus,
  type OwnerRecord,
  type ParkingSpotRecord,
  type PaymentProvider,
  type PaymentStatus,
  type PayoutMode,
  type PublicSpotDTO,
  type RentalPlan,
  type Sector3D,
  type Tower,
  type VehicleSize,
} from "./types";

interface LocalStoreData {
  owners: OwnerRecord[];
  spots: ParkingSpotRecord[];
  bookings: BookingRecord[];
  blockedDates: BlockedDateRecord[];
}

const PRIMARY_LOCAL_DB_PATH = path.join(process.cwd(), ".local-preview-db.json");
const FALLBACK_LOCAL_DB_PATH = path.join(os.tmpdir(), "aluguevaga-local-db.json");

let activeLocalDbPath = PRIMARY_LOCAL_DB_PATH;
let inMemoryFallbackStore: LocalStoreData | null = null;
let dbModeCache: { mode: "postgres" | "local"; checkedAt: number } | null = null;

function isFsPermissionError(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException | null)?.code;
  return code === "EACCES" || code === "EROFS" || code === "EPERM";
}

export async function getStorageMode(): Promise<"postgres" | "local"> {
  if (!process.env.DATABASE_URL?.trim()) {
    return "local";
  }
  if (dbModeCache && Date.now() - dbModeCache.checkedAt < 15_000) {
    return dbModeCache.mode;
  }
  try {
    await prisma.$queryRaw`SELECT 1`;
    await ensurePostgresSchemaReady();
    dbModeCache = { mode: "postgres", checkedAt: Date.now() };
    return "postgres";
  } catch (err) {
    console.error("[storage] Falha ao conectar/inicializar PostgreSQL:", err);
    if (process.env.NODE_ENV === "production") {
      throw new Error(
        `Falha ao conectar ao PostgreSQL configurado em DATABASE_URL: ${
          err instanceof Error ? err.message : "erro de conexão"
        }`
      );
    }
    dbModeCache = { mode: "local", checkedAt: Date.now() };
    return "local";
  }
}

function buildInitialProductionSeed(): LocalStoreData {
  const now = new Date().toISOString();
  const adminWhatsapp = process.env.NEXT_PUBLIC_WHATSAPP_NUMBER || "5598999990000";

  const owners: OwnerRecord[] = [
    {
      id: "owner-admin-primary",
      name: "Proprietário Principal",
      apartment: "Torre Rio Sena",
      whatsapp: adminWhatsapp,
      isPrimaryAdmin: true,
      payoutMode: "ADMIN_DEFAULT",
      mpAccessToken: null,
      mpPublicKey: null,
      stripeAccountId: null,
      nupayMerchantKey: null,
      nupayMerchantToken: null,
      pixKey: null,
      pixReceiverName: "Condômino Alto dos Franceses",
      createdAt: now,
      updatedAt: now,
    },
  ];

  const spots: ParkingSpotRecord[] = [
    {
      id: "spot-rio-sena-principal",
      slug: "proximo-a-torre-rio-sena",
      title: "Próximo à Torre Rio Sena",
      spotCode: "V-14",
      showSpotCodePublicly: false,
      tower: "RIO_SENA",
      level: "Frente da Torre Rio Sena",
      sector3d: "rio_sena_covered",
      pinX: null,
      pinZ: null,
      covered: false,
      vehicleSize: "SUV",
      description: "Em frente à Torre Rio Sena.",
      highlights: [],
      imageUrl: null,
      dailyPriceCents: 2500,
      monthlyPriceCents: 28000,
      minDailyDays: 1,
      active: true,
      ownerId: "owner-admin-primary",
      createdAt: now,
      updatedAt: now,
    },
  ];

  return { owners, spots, bookings: [], blockedDates: [] };
}

async function writeLocalStore(data: LocalStoreData): Promise<void> {
  const payload = JSON.stringify(data, null, 2);
  try {
    await fs.writeFile(activeLocalDbPath, payload, "utf8");
    inMemoryFallbackStore = null;
  } catch (err) {
    if (isFsPermissionError(err) && activeLocalDbPath !== FALLBACK_LOCAL_DB_PATH) {
      activeLocalDbPath = FALLBACK_LOCAL_DB_PATH;
      try {
        await fs.writeFile(activeLocalDbPath, payload, "utf8");
        inMemoryFallbackStore = null;
        return;
      } catch (tmpErr) {
        console.warn("[storage] Fallback /tmp indisponível; usando memória:", tmpErr);
      }
    } else if (isFsPermissionError(err)) {
      console.warn("[storage] Diretório local somente leitura; usando memória:", err);
    } else {
      throw err;
    }
    inMemoryFallbackStore = data;
  }
}

async function readLocalStore(): Promise<LocalStoreData> {
  if (inMemoryFallbackStore) {
    return inMemoryFallbackStore;
  }
  try {
    const raw = await fs.readFile(activeLocalDbPath, "utf8");
    return JSON.parse(raw) as LocalStoreData;
  } catch {
    const initial = buildInitialProductionSeed();
    try {
      await fs.writeFile(activeLocalDbPath, JSON.stringify(initial, null, 2), "utf8");
      return initial;
    } catch (err) {
      if (!isFsPermissionError(err)) {
        throw err;
      }
      if (activeLocalDbPath !== FALLBACK_LOCAL_DB_PATH) {
        activeLocalDbPath = FALLBACK_LOCAL_DB_PATH;
        try {
          const rawFallback = await fs.readFile(FALLBACK_LOCAL_DB_PATH, "utf8");
          return JSON.parse(rawFallback) as LocalStoreData;
        } catch {
          // Initialize fallback file
        }
      }
      await writeLocalStore(initial);
      return initial;
    }
  }
}

function toPublicSpotDTO(
  spot: ParkingSpotRecord,
  owner: OwnerRecord,
  confirmedBookings: Array<{ id: string; startDate: string; endDate: string; code: string }>,
  manualBlocks: Array<{ id: string; startDate: string; endDate: string; reason: string | null }>,
  activeHolds: Array<{ id: string; startDate: string; endDate: string; code: string }> = []
): PublicSpotDTO {
  const unavailableRanges: BlockedRange[] = [
    ...confirmedBookings.map((b) => ({
      id: b.id,
      spotId: spot.id,
      startDate: b.startDate,
      endDate: b.endDate,
      reason: "Reservada",
      source: "BOOKING_CONFIRMED" as const,
    })),
    ...activeHolds.map((h) => ({
      id: h.id,
      spotId: spot.id,
      startDate: h.startDate,
      endDate: h.endDate,
      reason: "Em pagamento (hold temporário)",
      source: "ACTIVE_HOLD" as const,
    })),
    ...manualBlocks.map((bl) => ({
      id: bl.id,
      spotId: spot.id,
      startDate: bl.startDate,
      endDate: bl.endDate,
      reason: "Indisponível",
      source: "MANUAL_BLOCK" as const,
    })),
  ];

  const hasMp = Boolean(resolveOwnerMercadoPagoToken(owner));
  const hasStripe = Boolean(resolveOwnerStripeConfig(owner).secretKey);
  const nuCfg = resolveOwnerNuPayConfig(owner);
  const hasNuPay = Boolean(nuCfg.merchantKey && nuCfg.merchantToken);

  return {
    id: spot.id,
    slug: spot.slug,
    title: spot.title,
    spotCodeDisplay: spot.showSpotCodePublicly
      ? spot.spotCode
      : "Liberado automaticamente após o pagamento",
    tower: spot.tower,
    towerLabel: TOWER_LABELS[spot.tower],
    level: spot.level,
    sector3d: spot.sector3d,
    pinX: spot.pinX ?? null,
    pinZ: spot.pinZ ?? null,
    covered: spot.covered,
    vehicleSize: spot.vehicleSize,
    vehicleSizeLabel: VEHICLE_SIZE_LABELS[spot.vehicleSize],
    description: spot.description,
    highlights: spot.highlights,
    imageUrl: spot.imageUrl,
    dailyPriceCents: spot.dailyPriceCents,
    monthlyPriceCents: spot.monthlyPriceCents,
    minDailyDays: spot.minDailyDays,
    active: spot.active,
    ownerSummary: {
      id: owner.id,
      isPrimaryAdmin: owner.isPrimaryAdmin,
      payoutMode: owner.payoutMode,
      supportsMercadoPago:
        owner.payoutMode === "ADMIN_DEFAULT" ||
        owner.payoutMode === "MERCADOPAGO_DIRECT" ||
        hasMp,
      supportsApplePay:
        owner.payoutMode === "ADMIN_DEFAULT" ||
        owner.payoutMode === "STRIPE_DIRECT" ||
        hasStripe,
      supportsNuPay:
        owner.payoutMode === "ADMIN_DEFAULT" ||
        owner.payoutMode === "NUPAY_DIRECT" ||
        hasNuPay,
      supportsPixDirect:
        owner.payoutMode === "PIX_DIRECT" && Boolean(owner.pixKey?.trim()),
    },
    unavailableRanges,
  };
}

export async function listPublicSpots(): Promise<{
  mode: "postgres" | "local";
  spots: PublicSpotDTO[];
}> {
  const mode = await getStorageMode();

  if (mode === "postgres") {
    const now = new Date();
    const dbSpots = await prisma.parkingSpot.findMany({
      where: { active: true },
      include: {
        owner: true,
        bookings: {
          where: {
            OR: [
              { status: "CONFIRMED" },
              { status: "PENDING", holdExpiresAt: { gt: now } },
            ],
          },
          select: { id: true, startDate: true, endDate: true, code: true, status: true },
        },
        blockedDates: {
          select: { id: true, startDate: true, endDate: true, reason: true },
        },
      },
      orderBy: [{ owner: { isPrimaryAdmin: "desc" } }, { createdAt: "asc" }],
    });

    return {
      mode,
      spots: dbSpots.map((s) =>
        toPublicSpotDTO(
          {
            ...s,
            sector3d: s.sector3d as Sector3D,
            createdAt: s.createdAt.toISOString(),
            updatedAt: s.updatedAt.toISOString(),
          },
          {
            ...s.owner,
            createdAt: s.owner.createdAt.toISOString(),
            updatedAt: s.owner.updatedAt.toISOString(),
          },
          s.bookings.filter((b) => b.status === "CONFIRMED"),
          s.blockedDates,
          s.bookings.filter((b) => b.status === "PENDING")
        )
      ),
    };
  }

  const store = await readLocalStore();
  const nowIso = new Date().toISOString();
  const activeSpots = store.spots.filter((s) => s.active);
  return {
    mode,
    spots: activeSpots.map((s) => {
      const owner =
        store.owners.find((o) => o.id === s.ownerId) || store.owners[0];
      const confirmed = store.bookings.filter(
        (b) => b.spotId === s.id && b.status === "CONFIRMED"
      );
      const activeHolds = store.bookings.filter(
        (b) =>
          b.spotId === s.id &&
          b.status === "PENDING" &&
          Boolean(b.holdExpiresAt) &&
          b.holdExpiresAt! > nowIso
      );
      const blocks = store.blockedDates.filter((bl) => bl.spotId === s.id);
      return toPublicSpotDTO(s, owner, confirmed, blocks, activeHolds);
    }),
  };
}

export async function getSpotWithOwnerAndAvailability(spotId: string): Promise<{
  spot: ParkingSpotRecord;
  owner: OwnerRecord;
  unavailableRanges: BlockedRange[];
} | null> {
  const mode = await getStorageMode();

  if (mode === "postgres") {
    const now = new Date();
    const s = await prisma.parkingSpot.findUnique({
      where: { id: spotId },
      include: {
        owner: true,
        bookings: {
          where: {
            OR: [
              { status: "CONFIRMED" },
              { status: "PENDING", holdExpiresAt: { gt: now } },
            ],
          },
          select: { id: true, startDate: true, endDate: true, code: true, status: true },
        },
        blockedDates: {
          select: { id: true, startDate: true, endDate: true, reason: true },
        },
      },
    });
    if (!s) return null;
    const owner: OwnerRecord = {
      ...s.owner,
      createdAt: s.owner.createdAt.toISOString(),
      updatedAt: s.owner.updatedAt.toISOString(),
    };
    const spot: ParkingSpotRecord = {
      ...s,
      sector3d: s.sector3d as Sector3D,
      createdAt: s.createdAt.toISOString(),
      updatedAt: s.updatedAt.toISOString(),
    };
    const dto = toPublicSpotDTO(
      spot,
      owner,
      s.bookings.filter((b) => b.status === "CONFIRMED"),
      s.blockedDates,
      s.bookings.filter((b) => b.status === "PENDING")
    );
    return { spot, owner, unavailableRanges: dto.unavailableRanges };
  }

  const store = await readLocalStore();
  const nowIso = new Date().toISOString();
  const spot = store.spots.find((s) => s.id === spotId);
  if (!spot) return null;
  const owner = store.owners.find((o) => o.id === spot.ownerId) || store.owners[0];
  const confirmed = store.bookings.filter(
    (b) => b.spotId === spot.id && b.status === "CONFIRMED"
  );
  const activeHolds = store.bookings.filter(
    (b) =>
      b.spotId === spot.id &&
      b.status === "PENDING" &&
      Boolean(b.holdExpiresAt) &&
      b.holdExpiresAt! > nowIso
  );
  const blocks = store.blockedDates.filter((bl) => bl.spotId === spot.id);
  const dto = toPublicSpotDTO(spot, owner, confirmed, blocks, activeHolds);
  return { spot, owner, unavailableRanges: dto.unavailableRanges };
}

export async function createBookingRecord(input: {
  code: string;
  spotId: string;
  ownerId: string;
  planType: RentalPlan;
  startDate: string;
  endDate: string;
  quantity: number;
  unitPriceCents: number;
  totalCents: number;
  guestName: string;
  guestPhone: string;
  guestApartment?: string | null;
  vehiclePlate?: string | null;
  vehicleModel?: string | null;
  notes?: string | null;
  paymentProvider: PaymentProvider;
  externalPaymentId?: string | null;
  checkoutUrl?: string | null;
  pixQrCode?: string | null;
  pixQrCodeBase64?: string | null;
  holdExpiresAt?: Date | null;
}): Promise<BookingRecord> {
  const mode = await getStorageMode();

  if (mode === "postgres") {
    return prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT id FROM "ParkingSpot" WHERE id = ${input.spotId} FOR UPDATE`;
      const now = new Date();
      const [existingBusy, blocks] = await Promise.all([
        tx.booking.findMany({
          where: {
            spotId: input.spotId,
            OR: [
              { status: "CONFIRMED" },
              { status: "PENDING", holdExpiresAt: { gt: now } },
            ],
          },
          select: { startDate: true, endDate: true },
        }),
        tx.blockedDate.findMany({
          where: { spotId: input.spotId },
          select: { startDate: true, endDate: true },
        }),
      ]);

      const conflict = [...existingBusy, ...blocks].some((r) =>
        rangesOverlap(input.startDate, input.endDate, r.startDate, r.endDate)
      );
      if (conflict) {
        throw new Error("DOUBLE_BOOKING_CONFLICT");
      }

      const created = await tx.booking.create({
        data: {
          code: input.code,
          spotId: input.spotId,
          ownerId: input.ownerId,
          planType: input.planType,
          startDate: input.startDate,
          endDate: input.endDate,
          quantity: input.quantity,
          unitPriceCents: input.unitPriceCents,
          totalCents: input.totalCents,
          commissionCents: 0,
          guestName: input.guestName,
          guestPhone: input.guestPhone,
          guestApartment: input.guestApartment || null,
          vehiclePlate: input.vehiclePlate || null,
          vehicleModel: input.vehicleModel || null,
          notes: input.notes || null,
          status: "PENDING",
          paymentProvider: input.paymentProvider,
          paymentStatus: "PENDING",
          externalPaymentId: input.externalPaymentId || null,
          checkoutUrl: input.checkoutUrl || null,
          pixQrCode: input.pixQrCode || null,
          pixQrCodeBase64: input.pixQrCodeBase64 || null,
          holdExpiresAt: input.holdExpiresAt ?? null,
        },
        include: { spot: true, owner: true },
      });
      return {
        ...created,
        spotTitle: created.spot.title,
        spotCode: created.spot.spotCode,
        ownerName: created.owner.name,
        holdExpiresAt: created.holdExpiresAt?.toISOString() ?? null,
        paidAt: created.paidAt?.toISOString() ?? null,
        confirmedAt: created.confirmedAt?.toISOString() ?? null,
        createdAt: created.createdAt.toISOString(),
        updatedAt: created.updatedAt.toISOString(),
      };
    });
  }

  const store = await readLocalStore();
  const now = new Date().toISOString();
  const conflictLocal =
    store.bookings.some(
      (b) =>
        b.spotId === input.spotId &&
        (b.status === "CONFIRMED" ||
          (b.status === "PENDING" && Boolean(b.holdExpiresAt) && b.holdExpiresAt! > now)) &&
        rangesOverlap(input.startDate, input.endDate, b.startDate, b.endDate)
    ) ||
    store.blockedDates.some(
      (bl) =>
        bl.spotId === input.spotId &&
        rangesOverlap(input.startDate, input.endDate, bl.startDate, bl.endDate)
    );
  if (conflictLocal) {
    throw new Error("DOUBLE_BOOKING_CONFLICT");
  }

  const spot = store.spots.find((s) => s.id === input.spotId);
  const owner = store.owners.find((o) => o.id === input.ownerId);
  const record: BookingRecord = {
    id: `bk-${crypto.randomUUID().slice(0, 8)}`,
    code: input.code,
    spotId: input.spotId,
    spotTitle: spot?.title,
    spotCode: spot?.spotCode,
    ownerId: input.ownerId,
    ownerName: owner?.name,
    planType: input.planType,
    startDate: input.startDate,
    endDate: input.endDate,
    quantity: input.quantity,
    unitPriceCents: input.unitPriceCents,
    totalCents: input.totalCents,
    commissionCents: 0,
    guestName: input.guestName,
    guestPhone: input.guestPhone,
    guestApartment: input.guestApartment || null,
    vehiclePlate: input.vehiclePlate || null,
    vehicleModel: input.vehicleModel || null,
    notes: input.notes || null,
    status: "PENDING",
    paymentProvider: input.paymentProvider,
    paymentStatus: "PENDING",
    externalPaymentId: input.externalPaymentId || null,
    checkoutUrl: input.checkoutUrl || null,
    pixQrCode: input.pixQrCode || null,
    pixQrCodeBase64: input.pixQrCodeBase64 || null,
    holdExpiresAt: input.holdExpiresAt ? input.holdExpiresAt.toISOString() : null,
    paidAt: null,
    confirmedAt: null,
    createdAt: now,
    updatedAt: now,
  };
  store.bookings.unshift(record);
  await writeLocalStore(store);
  return record;
}

export async function updateBookingStatus(
  idOrCode: string,
  updates: {
    status?: BookingStatus;
    paymentStatus?: PaymentStatus;
    externalPaymentId?: string;
    paidAt?: Date | null;
    confirmedAt?: Date | null;
    fromWebhook?: boolean;
  }
): Promise<BookingRecord | null> {
  const mode = await getStorageMode();

  if (mode === "postgres") {
    return prisma.$transaction(async (tx) => {
      const existing = await tx.booking.findFirst({
        where: {
          OR: [
            { id: idOrCode },
            { code: idOrCode },
            { externalPaymentId: idOrCode },
          ],
        },
        include: { spot: true, owner: true },
      });
      if (!existing) return null;

      // Monotonic guard: webhooks cannot downgrade an already CONFIRMED booking
      if (updates.fromWebhook && existing.status === "CONFIRMED") {
        return {
          ...existing,
          spotTitle: existing.spot.title,
          spotCode: existing.spot.spotCode,
          ownerName: existing.owner.name,
          holdExpiresAt: existing.holdExpiresAt?.toISOString() ?? null,
          paidAt: existing.paidAt?.toISOString() ?? null,
          confirmedAt: existing.confirmedAt?.toISOString() ?? null,
          createdAt: existing.createdAt.toISOString(),
          updatedAt: existing.updatedAt.toISOString(),
        };
      }

      // Atomic double-booking guard with PostgreSQL row-level lock on parent ParkingSpot
      if (updates.status === "CONFIRMED" && existing.status !== "CONFIRMED") {
        await tx.$executeRaw`SELECT id FROM "ParkingSpot" WHERE id = ${existing.spotId} FOR UPDATE`;
        const [otherConfirmed, blocks] = await Promise.all([
          tx.booking.findMany({
            where: {
              spotId: existing.spotId,
              status: "CONFIRMED",
              NOT: { id: existing.id },
            },
            select: { startDate: true, endDate: true },
          }),
          tx.blockedDate.findMany({
            where: { spotId: existing.spotId },
            select: { startDate: true, endDate: true },
          }),
        ]);

        const conflict = [...otherConfirmed, ...blocks].some((r) =>
          rangesOverlap(existing.startDate, existing.endDate, r.startDate, r.endDate)
        );
        if (conflict) {
          throw new Error("DOUBLE_BOOKING_CONFLICT");
        }
      }

      const updated = await tx.booking.update({
        where: { id: existing.id },
        data: {
          ...(updates.status ? { status: updates.status } : {}),
          ...(updates.paymentStatus ? { paymentStatus: updates.paymentStatus } : {}),
          ...(updates.externalPaymentId
            ? { externalPaymentId: updates.externalPaymentId }
            : {}),
          ...(updates.paidAt !== undefined ? { paidAt: updates.paidAt } : {}),
          ...(updates.confirmedAt !== undefined
            ? { confirmedAt: updates.confirmedAt }
            : {}),
        },
        include: { spot: true, owner: true },
      });

      return {
        ...updated,
        spotTitle: updated.spot.title,
        spotCode: updated.spot.spotCode,
        ownerName: updated.owner.name,
        holdExpiresAt: updated.holdExpiresAt?.toISOString() ?? null,
        paidAt: updated.paidAt?.toISOString() ?? null,
        confirmedAt: updated.confirmedAt?.toISOString() ?? null,
        createdAt: updated.createdAt.toISOString(),
        updatedAt: updated.updatedAt.toISOString(),
      };
    });
  }

  const store = await readLocalStore();
  const idx = store.bookings.findIndex(
    (b) => b.id === idOrCode || b.code === idOrCode || b.externalPaymentId === idOrCode
  );
  if (idx === -1) return null;

  const current = store.bookings[idx];
  if (updates.fromWebhook && current.status === "CONFIRMED") {
    return current;
  }

  // Double-booking race condition guard when confirming
  if (updates.status === "CONFIRMED" && current.status !== "CONFIRMED") {
    const conflictingBooking = store.bookings.find(
      (b) =>
        b.id !== current.id &&
        b.spotId === current.spotId &&
        b.status === "CONFIRMED" &&
        rangesOverlap(current.startDate, current.endDate, b.startDate, b.endDate)
    );
    const conflictingBlock = store.blockedDates.find(
      (bl) =>
        bl.spotId === current.spotId &&
        rangesOverlap(current.startDate, current.endDate, bl.startDate, bl.endDate)
    );
    if (conflictingBooking || conflictingBlock) {
      throw new Error("DOUBLE_BOOKING_CONFLICT");
    }
  }

  const updated: BookingRecord = {
    ...current,
    status: updates.status ?? current.status,
    paymentStatus: updates.paymentStatus ?? current.paymentStatus,
    externalPaymentId: updates.externalPaymentId ?? current.externalPaymentId,
    paidAt:
      updates.paidAt !== undefined
        ? updates.paidAt
          ? updates.paidAt.toISOString()
          : null
        : current.paidAt,
    confirmedAt:
      updates.confirmedAt !== undefined
        ? updates.confirmedAt
          ? updates.confirmedAt.toISOString()
          : null
        : current.confirmedAt,
    updatedAt: new Date().toISOString(),
  };
  store.bookings[idx] = updated;
  await writeLocalStore(store);
  return updated;
}

export interface BookingLookupEntry {
  booking: BookingRecord;
  owner: OwnerRecord | null;
  spotTower: Tower;
  spotLevel: string;
}

export async function getBookingWithOwnerByCode(
  code: string
): Promise<BookingLookupEntry | null> {
  const mode = await getStorageMode();
  if (mode === "postgres") {
    const b = await prisma.booking.findUnique({
      where: { code },
      include: { spot: true, owner: true },
    });
    if (!b) return null;
    return {
      booking: {
        ...b,
        spotTitle: b.spot.title,
        spotCode: b.spot.spotCode,
        ownerName: b.owner.name,
        holdExpiresAt: b.holdExpiresAt?.toISOString() ?? null,
        paidAt: b.paidAt?.toISOString() ?? null,
        confirmedAt: b.confirmedAt?.toISOString() ?? null,
        createdAt: b.createdAt.toISOString(),
        updatedAt: b.updatedAt.toISOString(),
      },
      owner: {
        ...b.owner,
        createdAt: b.owner.createdAt.toISOString(),
        updatedAt: b.owner.updatedAt.toISOString(),
      },
      spotTower: b.spot.tower,
      spotLevel: b.spot.level,
    };
  }
  const store = await readLocalStore();
  const booking = store.bookings.find((b) => b.code === code);
  if (!booking) return null;
  const owner = store.owners.find((o) => o.id === booking.ownerId) || null;
  const spot = store.spots.find((s) => s.id === booking.spotId);
  return {
    booking,
    owner,
    spotTower: spot?.tower || "RIO_SENA",
    spotLevel: spot?.level || "Condomínio Alto dos Franceses",
  };
}

export async function findBookingsByGuestPhone(
  rawPhone: string
): Promise<BookingLookupEntry[]> {
  const targetDigits = normalizeBrazilianPhone(rawPhone);
  if (targetDigits.length < 10 || targetDigits.length > 11) {
    return [];
  }

  const mode = await getStorageMode();
  if (mode === "postgres") {
    const withCountryCode = `55${targetDigits}`;
    const matchingRows = await prisma.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM "Booking"
      WHERE regexp_replace("guestPhone", '[^0-9]', '', 'g') IN (${targetDigits}, ${withCountryCode})
      ORDER BY "createdAt" DESC
      LIMIT 30
    `;
    if (matchingRows.length === 0) return [];

    const ids = matchingRows.map((r) => r.id);
    const bookings = await prisma.booking.findMany({
      where: { id: { in: ids } },
      include: { spot: true, owner: true },
      orderBy: { createdAt: "desc" },
    });

    return bookings.map((b) => ({
      booking: {
        ...b,
        spotTitle: b.spot.title,
        spotCode: b.spot.spotCode,
        ownerName: b.owner.name,
        holdExpiresAt: b.holdExpiresAt?.toISOString() ?? null,
        paidAt: b.paidAt?.toISOString() ?? null,
        confirmedAt: b.confirmedAt?.toISOString() ?? null,
        createdAt: b.createdAt.toISOString(),
        updatedAt: b.updatedAt.toISOString(),
      },
      owner: {
        ...b.owner,
        createdAt: b.owner.createdAt.toISOString(),
        updatedAt: b.owner.updatedAt.toISOString(),
      },
      spotTower: b.spot.tower,
      spotLevel: b.spot.level,
    }));
  }

  const store = await readLocalStore();
  const matches = store.bookings
    .filter((b) => normalizeBrazilianPhone(b.guestPhone) === targetDigits)
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
    .slice(0, 30);

  return matches.map((booking) => {
    const owner = store.owners.find((o) => o.id === booking.ownerId) || null;
    const spot = store.spots.find((s) => s.id === booking.spotId);
    return {
      booking,
      owner,
      spotTower: spot?.tower || "RIO_SENA",
      spotLevel: spot?.level || "Condomínio Alto dos Franceses",
    };
  });
}

export async function getAdminDashboardData(): Promise<{
  mode: "postgres" | "local";
  owners: OwnerRecord[];
  spots: ParkingSpotRecord[];
  bookings: BookingRecord[];
  blockedDates: BlockedDateRecord[];
}> {
  const mode = await getStorageMode();
  if (mode === "postgres") {
    const [owners, spots, bookings, blockedDates] = await Promise.all([
      prisma.owner.findMany({ orderBy: [{ isPrimaryAdmin: "desc" }, { createdAt: "asc" }] }),
      prisma.parkingSpot.findMany({ orderBy: { createdAt: "asc" } }),
      prisma.booking.findMany({
        include: { spot: true, owner: true },
        orderBy: { createdAt: "desc" },
      }),
      prisma.blockedDate.findMany({ orderBy: { startDate: "asc" } }),
    ]);

    return {
      mode,
      owners: owners.map((o) => ({
        ...o,
        createdAt: o.createdAt.toISOString(),
        updatedAt: o.updatedAt.toISOString(),
      })),
      spots: spots.map((s) => ({
        ...s,
        sector3d: s.sector3d as Sector3D,
        createdAt: s.createdAt.toISOString(),
        updatedAt: s.updatedAt.toISOString(),
      })),
      bookings: bookings.map((b) => ({
        ...b,
        spotTitle: b.spot.title,
        spotCode: b.spot.spotCode,
        ownerName: b.owner.name,
        holdExpiresAt: b.holdExpiresAt?.toISOString() ?? null,
        paidAt: b.paidAt?.toISOString() ?? null,
        confirmedAt: b.confirmedAt?.toISOString() ?? null,
        createdAt: b.createdAt.toISOString(),
        updatedAt: b.updatedAt.toISOString(),
      })),
      blockedDates: blockedDates.map((bl) => ({
        ...bl,
        createdAt: bl.createdAt.toISOString(),
      })),
    };
  }

  const store = await readLocalStore();
  return { mode, ...store };
}

export async function createOrUpdateSpot(input: {
  id?: string;
  title: string;
  spotCode: string;
  showSpotCodePublicly: boolean;
  tower: Tower;
  level: string;
  sector3d: Sector3D;
  pinX?: number | null;
  pinZ?: number | null;
  covered: boolean;
  vehicleSize: VehicleSize;
  description: string;
  highlights: string[];
  dailyPriceCents: number | null;
  monthlyPriceCents: number | null;
  minDailyDays: number;
  active: boolean;
  ownerId: string;
}): Promise<ParkingSpotRecord> {
  const mode = await getStorageMode();
  const slugBase = input.title
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");
  const pinX = typeof input.pinX === "number" && Number.isFinite(input.pinX) ? input.pinX : null;
  const pinZ = typeof input.pinZ === "number" && Number.isFinite(input.pinZ) ? input.pinZ : null;

  if (mode === "postgres") {
    if (input.id) {
      const updated = await prisma.parkingSpot.update({
        where: { id: input.id },
        data: {
          title: input.title,
          spotCode: input.spotCode,
          showSpotCodePublicly: input.showSpotCodePublicly,
          tower: input.tower,
          level: input.level,
          sector3d: input.sector3d,
          pinX,
          pinZ,
          covered: input.covered,
          vehicleSize: input.vehicleSize,
          description: input.description,
          highlights: input.highlights,
          dailyPriceCents: input.dailyPriceCents,
          monthlyPriceCents: input.monthlyPriceCents,
          minDailyDays: input.minDailyDays,
          active: input.active,
          ownerId: input.ownerId,
        },
      });
      return {
        ...updated,
        sector3d: updated.sector3d as Sector3D,
        pinX: updated.pinX ?? null,
        pinZ: updated.pinZ ?? null,
        createdAt: updated.createdAt.toISOString(),
        updatedAt: updated.updatedAt.toISOString(),
      };
    }

    const created = await prisma.parkingSpot.create({
      data: {
        slug: `${slugBase}-${crypto.randomUUID().slice(0, 4)}`,
        title: input.title,
        spotCode: input.spotCode,
        showSpotCodePublicly: input.showSpotCodePublicly,
        tower: input.tower,
        level: input.level,
        sector3d: input.sector3d,
        pinX,
        pinZ,
        covered: input.covered,
        vehicleSize: input.vehicleSize,
        description: input.description,
        highlights: input.highlights,
        dailyPriceCents: input.dailyPriceCents,
        monthlyPriceCents: input.monthlyPriceCents,
        minDailyDays: input.minDailyDays,
        active: input.active,
        ownerId: input.ownerId,
      },
    });
    return {
      ...created,
      sector3d: created.sector3d as Sector3D,
      pinX: created.pinX ?? null,
      pinZ: created.pinZ ?? null,
      createdAt: created.createdAt.toISOString(),
      updatedAt: created.updatedAt.toISOString(),
    };
  }

  const store = await readLocalStore();
  const now = new Date().toISOString();
  if (input.id) {
    const idx = store.spots.findIndex((s) => s.id === input.id);
    if (idx !== -1) {
      store.spots[idx] = {
        ...store.spots[idx],
        ...input,
        pinX,
        pinZ,
        id: store.spots[idx].id,
        updatedAt: now,
      };
      await writeLocalStore(store);
      return store.spots[idx];
    }
  }

  const created: ParkingSpotRecord = {
    id: `spot-${crypto.randomUUID().slice(0, 8)}`,
    slug: `${slugBase}-${crypto.randomUUID().slice(0, 4)}`,
    title: input.title,
    spotCode: input.spotCode,
    showSpotCodePublicly: input.showSpotCodePublicly,
    tower: input.tower,
    level: input.level,
    sector3d: input.sector3d,
    pinX,
    pinZ,
    covered: input.covered,
    vehicleSize: input.vehicleSize,
    description: input.description,
    highlights: input.highlights,
    imageUrl: null,
    dailyPriceCents: input.dailyPriceCents,
    monthlyPriceCents: input.monthlyPriceCents,
    minDailyDays: input.minDailyDays,
    active: input.active,
    ownerId: input.ownerId,
    createdAt: now,
    updatedAt: now,
  };
  store.spots.push(created);
  await writeLocalStore(store);
  return created;
}

export async function countActiveHoldsForPhone(
  spotId: string,
  rawPhone: string
): Promise<number> {
  const targetDigits = normalizeBrazilianPhone(rawPhone);
  if (targetDigits.length < 10) return 0;

  const mode = await getStorageMode();
  if (mode === "postgres") {
    const now = new Date();
    const withCountryCode = `55${targetDigits}`;
    const rows = await prisma.$queryRaw<Array<{ count: bigint }>>`
      SELECT COUNT(*)::bigint AS count FROM "Booking"
      WHERE "spotId" = ${spotId}
        AND "status" = 'PENDING'
        AND "holdExpiresAt" > ${now}
        AND regexp_replace("guestPhone", '[^0-9]', '', 'g') IN (${targetDigits}, ${withCountryCode})
    `;
    return Number(rows[0]?.count ?? 0);
  }

  const store = await readLocalStore();
  const nowIso = new Date().toISOString();
  return store.bookings.filter(
    (b) =>
      b.spotId === spotId &&
      b.status === "PENDING" &&
      Boolean(b.holdExpiresAt) &&
      b.holdExpiresAt! > nowIso &&
      normalizeBrazilianPhone(b.guestPhone) === targetDigits
  ).length;
}

export async function deleteSpotById(id: string): Promise<void> {
  const mode = await getStorageMode();
  if (mode === "postgres") {
    await prisma.parkingSpot.delete({ where: { id } });
    return;
  }
  const store = await readLocalStore();
  store.spots = store.spots.filter((s) => s.id !== id);
  store.bookings = store.bookings.filter((b) => b.spotId !== id);
  store.blockedDates = store.blockedDates.filter((bl) => bl.spotId !== id);
  await writeLocalStore(store);
}

export async function createOrUpdateOwner(input: {
  id?: string;
  name: string;
  apartment?: string | null;
  whatsapp: string;
  isPrimaryAdmin?: boolean;
  payoutMode: PayoutMode;
  mpAccessToken?: string | null;
  mpPublicKey?: string | null;
  stripeAccountId?: string | null;
  nupayMerchantKey?: string | null;
  nupayMerchantToken?: string | null;
  pixKey?: string | null;
  pixReceiverName?: string | null;
}): Promise<OwnerRecord> {
  const mode = await getStorageMode();
  const encMpToken =
    input.mpAccessToken !== undefined
      ? encryptSecret(input.mpAccessToken)
      : undefined;
  const encNuKey =
    input.nupayMerchantKey !== undefined
      ? encryptSecret(input.nupayMerchantKey)
      : undefined;
  const encNuToken =
    input.nupayMerchantToken !== undefined
      ? encryptSecret(input.nupayMerchantToken)
      : undefined;

  if (mode === "postgres") {
    if (input.id) {
      const updated = await prisma.owner.update({
        where: { id: input.id },
        data: {
          name: input.name,
          apartment: input.apartment || null,
          whatsapp: input.whatsapp,
          payoutMode: input.payoutMode,
          ...(encMpToken !== undefined ? { mpAccessToken: encMpToken } : {}),
          ...(input.mpPublicKey !== undefined
            ? { mpPublicKey: input.mpPublicKey || null }
            : {}),
          ...(input.stripeAccountId !== undefined
            ? { stripeAccountId: input.stripeAccountId || null }
            : {}),
          ...(encNuKey !== undefined ? { nupayMerchantKey: encNuKey } : {}),
          ...(encNuToken !== undefined ? { nupayMerchantToken: encNuToken } : {}),
          pixKey: input.pixKey || null,
          pixReceiverName: input.pixReceiverName || null,
        },
      });
      return {
        ...updated,
        createdAt: updated.createdAt.toISOString(),
        updatedAt: updated.updatedAt.toISOString(),
      };
    }

    const created = await prisma.owner.create({
      data: {
        name: input.name,
        apartment: input.apartment || null,
        whatsapp: input.whatsapp,
        isPrimaryAdmin: Boolean(input.isPrimaryAdmin),
        payoutMode: input.payoutMode,
        mpAccessToken: encMpToken ?? null,
        mpPublicKey: input.mpPublicKey || null,
        stripeAccountId: input.stripeAccountId || null,
        nupayMerchantKey: encNuKey ?? null,
        nupayMerchantToken: encNuToken ?? null,
        pixKey: input.pixKey || null,
        pixReceiverName: input.pixReceiverName || null,
      },
    });
    return {
      ...created,
      createdAt: created.createdAt.toISOString(),
      updatedAt: created.updatedAt.toISOString(),
    };
  }

  const store = await readLocalStore();
  const now = new Date().toISOString();
  if (input.id) {
    const idx = store.owners.findIndex((o) => o.id === input.id);
    if (idx !== -1) {
      store.owners[idx] = {
        ...store.owners[idx],
        name: input.name,
        apartment: input.apartment || null,
        whatsapp: input.whatsapp,
        payoutMode: input.payoutMode,
        mpAccessToken:
          encMpToken !== undefined ? encMpToken : store.owners[idx].mpAccessToken,
        mpPublicKey:
          input.mpPublicKey !== undefined
            ? input.mpPublicKey || null
            : store.owners[idx].mpPublicKey,
        stripeAccountId:
          input.stripeAccountId !== undefined
            ? input.stripeAccountId || null
            : store.owners[idx].stripeAccountId,
        nupayMerchantKey:
          encNuKey !== undefined ? encNuKey : store.owners[idx].nupayMerchantKey,
        nupayMerchantToken:
          encNuToken !== undefined
            ? encNuToken
            : store.owners[idx].nupayMerchantToken,
        pixKey: input.pixKey || null,
        pixReceiverName: input.pixReceiverName || null,
        updatedAt: now,
      };
      await writeLocalStore(store);
      return store.owners[idx];
    }
  }

  const created: OwnerRecord = {
    id: `owner-${crypto.randomUUID().slice(0, 8)}`,
    name: input.name,
    apartment: input.apartment || null,
    whatsapp: input.whatsapp,
    isPrimaryAdmin: Boolean(input.isPrimaryAdmin),
    payoutMode: input.payoutMode,
    mpAccessToken: encMpToken ?? null,
    mpPublicKey: input.mpPublicKey || null,
    stripeAccountId: input.stripeAccountId || null,
    nupayMerchantKey: encNuKey ?? null,
    nupayMerchantToken: encNuToken ?? null,
    pixKey: input.pixKey || null,
    pixReceiverName: input.pixReceiverName || null,
    createdAt: now,
    updatedAt: now,
  };
  store.owners.push(created);
  await writeLocalStore(store);
  return created;
}

export async function createBlockedDateRecord(input: {
  spotId: string;
  startDate: string;
  endDate: string;
  reason?: string | null;
}): Promise<BlockedDateRecord> {
  const mode = await getStorageMode();
  if (mode === "postgres") {
    const created = await prisma.blockedDate.create({
      data: {
        spotId: input.spotId,
        startDate: input.startDate,
        endDate: input.endDate,
        reason: input.reason || null,
      },
    });
    return { ...created, createdAt: created.createdAt.toISOString() };
  }

  const store = await readLocalStore();
  const created: BlockedDateRecord = {
    id: `blk-${crypto.randomUUID().slice(0, 8)}`,
    spotId: input.spotId,
    startDate: input.startDate,
    endDate: input.endDate,
    reason: input.reason || null,
    createdAt: new Date().toISOString(),
  };
  store.blockedDates.push(created);
  await writeLocalStore(store);
  return created;
}

export async function deleteBlockedDateRecord(id: string): Promise<void> {
  const mode = await getStorageMode();
  if (mode === "postgres") {
    await prisma.blockedDate.delete({ where: { id } });
    return;
  }
  const store = await readLocalStore();
  store.blockedDates = store.blockedDates.filter((bl) => bl.id !== id);
  await writeLocalStore(store);
}

export async function findBookingAndOwnerByExternalId(
  externalPaymentId: string
): Promise<{ booking: BookingRecord; owner: OwnerRecord | null } | null> {
  const mode = await getStorageMode();
  if (mode === "postgres") {
    const b = await prisma.booking.findFirst({
      where: {
        OR: [{ externalPaymentId }, { code: externalPaymentId }],
      },
      include: { spot: true, owner: true },
    });
    if (!b) return null;
    return {
      booking: {
        ...b,
        spotTitle: b.spot.title,
        spotCode: b.spot.spotCode,
        ownerName: b.owner.name,
        holdExpiresAt: b.holdExpiresAt?.toISOString() ?? null,
        paidAt: b.paidAt?.toISOString() ?? null,
        confirmedAt: b.confirmedAt?.toISOString() ?? null,
        createdAt: b.createdAt.toISOString(),
        updatedAt: b.updatedAt.toISOString(),
      },
      owner: {
        ...b.owner,
        createdAt: b.owner.createdAt.toISOString(),
        updatedAt: b.owner.updatedAt.toISOString(),
      },
    };
  }
  const store = await readLocalStore();
  const booking = store.bookings.find(
    (b) => b.externalPaymentId === externalPaymentId || b.code === externalPaymentId
  );
  if (!booking) return null;
  const owner = store.owners.find((o) => o.id === booking.ownerId) || null;
  return { booking, owner };
}

export async function findOwnerByBookingExternalPaymentId(
  externalPaymentId: string
): Promise<OwnerRecord | null> {
  const found = await findBookingAndOwnerByExternalId(externalPaymentId);
  return found?.owner ?? null;
}
