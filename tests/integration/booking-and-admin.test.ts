import fs from "fs/promises";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addDays, format } from "date-fns";
import {
  createBlockedDateRecord,
  createBookingRecord,
  createOrUpdateOwner,
  createOrUpdateSpot,
  listPublicSpots,
  updateBookingStatus,
} from "@/lib/store";
import {
  resolveOwnerMercadoPagoToken,
  resolveOwnerNuPayConfig,
  resolveOwnerStripeConfig,
} from "@/lib/payments";
import type { OwnerRecord } from "@/lib/types";

const LOCAL_DB_PATH = path.join(process.cwd(), ".local-preview-db.json");

const futureDay = (offset: number) =>
  format(addDays(new Date(), offset), "yyyy-MM-dd");

beforeEach(async () => {
  vi.stubEnv("DATABASE_URL", "");
  await fs.rm(LOCAL_DB_PATH, { force: true });
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await fs.rm(LOCAL_DB_PATH, { force: true });
});

describe("Integration & Regression: Booking Lifecycle, Availability & Multi-Owner Routing", () => {
  it("never leaks owner secrets or hidden spot codes in public spot listings", async () => {
    const neighbor = await createOrUpdateOwner({
      name: "Vizinho Teste",
      apartment: "Torre Rio Anil 1002",
      whatsapp: "5598991112222",
      payoutMode: "MERCADOPAGO_DIRECT",
      mpAccessToken: "APP_USR-SENSITIVE-SECRET-TOKEN-12345",
      nupayMerchantToken: "NUPAY-SECRET-999",
      pixKey: "vizinho@email.com",
    });

    await createOrUpdateSpot({
      title: "Vaga Secreta Rio Anil",
      spotCode: "G2-99",
      showSpotCodePublicly: false,
      tower: "RIO_ANIL",
      level: "Garagem G2",
      sector3d: "rio_anil_covered",
      covered: true,
      vehicleSize: "SEDAN",
      description: "Vaga coberta de fácil acesso na Torre Rio Anil.",
      highlights: ["Coberta"],
      dailyPriceCents: 2000,
      monthlyPriceCents: 24000,
      minDailyDays: 1,
      active: true,
      ownerId: neighbor.id,
    });

    const { spots } = await listPublicSpots();
    const serialized = JSON.stringify(spots);
    expect(serialized).not.toContain("APP_USR-SENSITIVE-SECRET-TOKEN-12345");
    expect(serialized).not.toContain("NUPAY-SECRET-999");
    expect(serialized).not.toContain("G2-99");
  });

  it("keeps dates available while PENDING and blocks dates immediately when CONFIRMED", async () => {
    const initial = await listPublicSpots();
    const spot = initial.spots[0];
    expect(spot.unavailableRanges).toHaveLength(0);

    const start = futureDay(5);
    const end = futureDay(7);

    const booking = await createBookingRecord({
      code: "AF-TEST01",
      spotId: spot.id,
      ownerId: spot.ownerSummary.id,
      planType: "DAILY",
      startDate: start,
      endDate: end,
      quantity: 3,
      unitPriceCents: 2500,
      totalCents: 7500,
      guestName: "João Silva",
      guestPhone: "98999998888",
      paymentProvider: "MERCADOPAGO_PIX",
    });

    // Still PENDING -> dates should NOT block calendar yet
    const whilePending = await listPublicSpots();
    expect(whilePending.spots[0].unavailableRanges).toHaveLength(0);

    // Confirm payment -> dates MUST become blocked
    const confirmed = await updateBookingStatus(booking.id, {
      status: "CONFIRMED",
      paymentStatus: "APPROVED",
      paidAt: new Date(),
      confirmedAt: new Date(),
    });
    expect(confirmed?.status).toBe("CONFIRMED");

    const afterConfirm = await listPublicSpots();
    expect(afterConfirm.spots[0].unavailableRanges).toHaveLength(1);
    expect(afterConfirm.spots[0].unavailableRanges[0].startDate).toBe(start);
    expect(afterConfirm.spots[0].unavailableRanges[0].endDate).toBe(end);
  });

  it("REGRESSION: prevents double-booking race condition when two PENDING bookings overlap", async () => {
    const { spots } = await listPublicSpots();
    const spot = spots[0];
    const start = futureDay(10);
    const end = futureDay(12);

    const bk1 = await createBookingRecord({
      code: "AF-RACE01",
      spotId: spot.id,
      ownerId: spot.ownerSummary.id,
      planType: "DAILY",
      startDate: start,
      endDate: end,
      quantity: 3,
      unitPriceCents: 2500,
      totalCents: 7500,
      guestName: "Primeiro Morador",
      guestPhone: "98991110001",
      paymentProvider: "MERCADOPAGO_PIX",
    });

    const bk2 = await createBookingRecord({
      code: "AF-RACE02",
      spotId: spot.id,
      ownerId: spot.ownerSummary.id,
      planType: "DAILY",
      startDate: futureDay(11),
      endDate: futureDay(13),
      quantity: 3,
      unitPriceCents: 2500,
      totalCents: 7500,
      guestName: "Segundo Morador",
      guestPhone: "98991110002",
      paymentProvider: "APPLE_PAY",
    });

    // First confirmation wins
    await updateBookingStatus(bk1.id, { status: "CONFIRMED", paymentStatus: "APPROVED" });

    // Second confirmation MUST fail with DOUBLE_BOOKING_CONFLICT
    await expect(
      updateBookingStatus(bk2.id, { status: "CONFIRMED", paymentStatus: "APPROVED" })
    ).rejects.toThrow("DOUBLE_BOOKING_CONFLICT");
  });

  it("REGRESSION: prevents confirming a booking over a manual date block", async () => {
    const { spots } = await listPublicSpots();
    const spot = spots[0];

    const bk = await createBookingRecord({
      code: "AF-BLK001",
      spotId: spot.id,
      ownerId: spot.ownerSummary.id,
      planType: "DAILY",
      startDate: futureDay(15),
      endDate: futureDay(16),
      quantity: 2,
      unitPriceCents: 2500,
      totalCents: 5000,
      guestName: "Maria",
      guestPhone: "98992223333",
      paymentProvider: "WHATSAPP_MANUAL",
    });

    await createBlockedDateRecord({
      spotId: spot.id,
      startDate: futureDay(16),
      endDate: futureDay(18),
      reason: "Uso próprio",
    });

    await expect(
      updateBookingStatus(bk.id, { status: "CONFIRMED", paymentStatus: "APPROVED" })
    ).rejects.toThrow("DOUBLE_BOOKING_CONFLICT");
  });

  it("routes payments directly to each owner with 0% commission isolation", () => {
    vi.stubEnv("MERCADOPAGO_ACCESS_TOKEN", "ENV-ADMIN-MP-TOKEN");
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_live_admin");
    vi.stubEnv("NUPAY_MERCHANT_KEY", "env-nu-key");
    vi.stubEnv("NUPAY_MERCHANT_TOKEN", "env-nu-token");

    const baseOwner: OwnerRecord = {
      id: "o1",
      name: "Owner",
      apartment: null,
      whatsapp: "5598999990000",
      isPrimaryAdmin: false,
      payoutMode: "ADMIN_DEFAULT",
      mpAccessToken: "OWNER-MP-TOKEN",
      mpPublicKey: null,
      stripeAccountId: "acct_neighbor123",
      nupayMerchantKey: "owner-nu-key",
      nupayMerchantToken: "owner-nu-token",
      pixKey: "owner@pix",
      pixReceiverName: "Owner",
      createdAt: "",
      updatedAt: "",
    };

    expect(resolveOwnerMercadoPagoToken({ ...baseOwner, payoutMode: "ADMIN_DEFAULT" })).toBe(
      "ENV-ADMIN-MP-TOKEN"
    );
    expect(
      resolveOwnerMercadoPagoToken({ ...baseOwner, payoutMode: "MERCADOPAGO_DIRECT" })
    ).toBe("OWNER-MP-TOKEN");
    expect(resolveOwnerMercadoPagoToken({ ...baseOwner, payoutMode: "PIX_DIRECT" })).toBeNull();

    expect(resolveOwnerStripeConfig({ ...baseOwner, payoutMode: "STRIPE_DIRECT" })).toEqual({
      secretKey: "sk_live_admin",
      connectedAccountId: "acct_neighbor123",
    });

    expect(resolveOwnerNuPayConfig({ ...baseOwner, payoutMode: "NUPAY_DIRECT" })).toMatchObject({
      merchantKey: "owner-nu-key",
      merchantToken: "owner-nu-token",
    });
  });

  it("encrypts owner secrets at rest, prevents webhook downgrade of CONFIRMED, and unlocks dates on CANCEL", async () => {
    const savedOwner = await createOrUpdateOwner({
      name: "Dono Criptografado",
      apartment: "Torre Rio Anil 401",
      whatsapp: "5598997776666",
      payoutMode: "MERCADOPAGO_DIRECT",
      mpAccessToken: "APP_USR-ENCRYPTED-AT-REST-123456",
    });
    expect(savedOwner.mpAccessToken?.startsWith("enc:v1:")).toBe(true);
    expect(resolveOwnerMercadoPagoToken(savedOwner)).toBe(
      "APP_USR-ENCRYPTED-AT-REST-123456"
    );

    const { spots } = await listPublicSpots();
    const spot = spots[0];
    const start = futureDay(20);
    const end = futureDay(21);

    const bk = await createBookingRecord({
      code: "AF-CANCEL1",
      spotId: spot.id,
      ownerId: spot.ownerSummary.id,
      planType: "DAILY",
      startDate: start,
      endDate: end,
      quantity: 2,
      unitPriceCents: 2500,
      totalCents: 5000,
      guestName: "Lucas",
      guestPhone: "98993334444",
      paymentProvider: "MERCADOPAGO_PIX",
    });

    await updateBookingStatus(bk.id, { status: "CONFIRMED", paymentStatus: "APPROVED" });
    expect((await listPublicSpots()).spots[0].unavailableRanges).toHaveLength(1);

    // Out-of-order webhook trying to mark CANCELLED must NOT downgrade CONFIRMED
    const afterOutOfOrder = await updateBookingStatus(bk.id, {
      paymentStatus: "CANCELLED",
      fromWebhook: true,
    });
    expect(afterOutOfOrder?.status).toBe("CONFIRMED");
    expect(afterOutOfOrder?.paymentStatus).toBe("APPROVED");

    // Admin explicit cancellation DOES unlock dates
    await updateBookingStatus(bk.id, { status: "CANCELLED", paymentStatus: "CANCELLED" });
    expect((await listPublicSpots()).spots[0].unavailableRanges).toHaveLength(0);
  });

  it("enforces 10-minute checkout hold and automatically releases dates after expiration", async () => {
    const { spots } = await listPublicSpots();
    const spot = spots[0];
    const start = futureDay(25);
    const end = futureDay(26);

    // 1. Active 10-minute hold locks dates against a concurrent checkout
    await createBookingRecord({
      code: "AF-HOLD01",
      spotId: spot.id,
      ownerId: spot.ownerSummary.id,
      planType: "DAILY",
      startDate: start,
      endDate: end,
      quantity: 2,
      unitPriceCents: 2500,
      totalCents: 5000,
      guestName: "Comprador 1",
      guestPhone: "98991110011",
      paymentProvider: "MERCADOPAGO_PIX",
      holdExpiresAt: new Date(Date.now() + 10 * 60 * 1000),
    });

    const whileHeld = await listPublicSpots();
    expect(whileHeld.spots[0].unavailableRanges).toHaveLength(1);
    expect(whileHeld.spots[0].unavailableRanges[0].source).toBe("ACTIVE_HOLD");

    // Concurrent checkout on overlapping dates MUST be rejected with DOUBLE_BOOKING_CONFLICT
    await expect(
      createBookingRecord({
        code: "AF-HOLD02",
        spotId: spot.id,
        ownerId: spot.ownerSummary.id,
        planType: "DAILY",
        startDate: start,
        endDate: end,
        quantity: 2,
        unitPriceCents: 2500,
        totalCents: 5000,
        guestName: "Comprador 2",
        guestPhone: "98991110022",
        paymentProvider: "APPLE_PAY",
        holdExpiresAt: new Date(Date.now() + 10 * 60 * 1000),
      })
    ).rejects.toThrow("DOUBLE_BOOKING_CONFLICT");

    // 2. Expired hold (in the past) automatically frees dates for a new booking
    const expiredStart = futureDay(30);
    const expiredEnd = futureDay(31);
    await createBookingRecord({
      code: "AF-EXP001",
      spotId: spot.id,
      ownerId: spot.ownerSummary.id,
      planType: "DAILY",
      startDate: expiredStart,
      endDate: expiredEnd,
      quantity: 2,
      unitPriceCents: 2500,
      totalCents: 5000,
      guestName: "Abandonou Pix",
      guestPhone: "98991110033",
      paymentProvider: "MERCADOPAGO_PIX",
      holdExpiresAt: new Date(Date.now() - 60 * 1000), // already expired!
    });

    const afterExpiry = await createBookingRecord({
      code: "AF-EXP002",
      spotId: spot.id,
      ownerId: spot.ownerSummary.id,
      planType: "DAILY",
      startDate: expiredStart,
      endDate: expiredEnd,
      quantity: 2,
      unitPriceCents: 2500,
      totalCents: 5000,
      guestName: "Novo Comprador",
      guestPhone: "98991110044",
      paymentProvider: "MERCADOPAGO_PIX",
      holdExpiresAt: new Date(Date.now() + 10 * 60 * 1000),
    });
    expect(afterExpiry.code).toBe("AF-EXP002");
  });
});
