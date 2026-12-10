import fs from "fs/promises";
import path from "path";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addDays, format } from "date-fns";

vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({
    get: () => undefined,
    set: vi.fn(),
    delete: vi.fn(),
  })),
}));

import { GET as getAdminDashboard } from "@/app/api/admin/dashboard/route";
import { POST as postAdminSpot, DELETE as deleteAdminSpot } from "@/app/api/admin/spots/route";
import { POST as postAdminOwner } from "@/app/api/admin/owners/route";
import { POST as postAdminBlock } from "@/app/api/admin/blocks/route";
import { PATCH as patchAdminBooking } from "@/app/api/admin/bookings/[id]/route";
import { POST as postAdminLogin } from "@/app/api/admin/login/route";
import { POST as postBooking, GET as getBooking } from "@/app/api/bookings/route";
import { GET as getReceipts } from "@/app/api/receipts/route";
import { POST as postMpWebhook } from "@/app/api/webhooks/mercadopago/route";
import { POST as postStripeWebhook } from "@/app/api/webhooks/stripe/route";
import { POST as postNuPayWebhook } from "@/app/api/webhooks/nupay/route";
import { getClientIp, resetRateLimitsForTests, verifySameOriginRequest } from "@/lib/security";
import { createBookingRecord, createOrUpdateSpot, listPublicSpots, updateBookingStatus } from "@/lib/store";

const LOCAL_DB_PATH = path.join(process.cwd(), ".local-preview-db.json");

beforeEach(async () => {
  vi.stubEnv("DATABASE_URL", "");
  resetRateLimitsForTests();
  await fs.rm(LOCAL_DB_PATH, { force: true });
});

afterEach(async () => {
  vi.unstubAllEnvs();
  resetRateLimitsForTests();
  await fs.rm(LOCAL_DB_PATH, { force: true });
});

describe("Security Audit (OWASP): AuthZ, CSRF, Webhooks, Rate-Limit & PII", () => {
  it("blocks unauthenticated access to every /api/admin/* endpoint with 401", async () => {
    expect((await getAdminDashboard()).status).toBe(401);

    const spotReq = new NextRequest("http://localhost:3000/api/admin/spots", {
      method: "POST",
      body: JSON.stringify({ title: "Hack" }),
      headers: { "content-type": "application/json", host: "localhost:3000" },
    });
    expect((await postAdminSpot(spotReq)).status).toBe(401);

    const delSpotReq = new NextRequest("http://localhost:3000/api/admin/spots?id=spot-1", {
      method: "DELETE",
      headers: { host: "localhost:3000" },
    });
    expect((await deleteAdminSpot(delSpotReq)).status).toBe(401);

    const ownerReq = new NextRequest("http://localhost:3000/api/admin/owners", {
      method: "POST",
      body: JSON.stringify({ name: "Attacker" }),
      headers: { "content-type": "application/json", host: "localhost:3000" },
    });
    expect((await postAdminOwner(ownerReq)).status).toBe(401);

    const blockReq = new NextRequest("http://localhost:3000/api/admin/blocks", {
      method: "POST",
      body: JSON.stringify({}),
      headers: { "content-type": "application/json", host: "localhost:3000" },
    });
    expect((await postAdminBlock(blockReq)).status).toBe(401);

    const patchReq = new NextRequest("http://localhost:3000/api/admin/bookings/bk-1", {
      method: "PATCH",
      body: JSON.stringify({ action: "CONFIRM_PAID" }),
      headers: { "content-type": "application/json", host: "localhost:3000" },
    });
    expect(
      (await patchAdminBooking(patchReq, { params: Promise.resolve({ id: "bk-1" }) })).status
    ).toBe(401);
  });

  it("blocks cross-origin CSRF attempts on mutating admin routes with 403", async () => {
    const csrfReq = new NextRequest("http://localhost:3000/api/admin/spots", {
      method: "POST",
      body: JSON.stringify({ title: "Cross-Site Forged" }),
      headers: {
        "content-type": "application/json",
        host: "localhost:3000",
        origin: "https://evil-attacker.example",
      },
    });
    const res = await postAdminSpot(csrfReq);
    expect(res.status).toBe(403);
  });

  it("enforces brute-force rate limiting (429) on POST /api/admin/login", async () => {
    vi.stubEnv("ADMIN_EMAIL", "admin@altodosfranceses.com.br");
    vi.stubEnv("ADMIN_PASSWORD", "StrongPass!2026");
    vi.stubEnv("ADMIN_SESSION_SECRET", "super-strong-session-secret-32-chars!!");

    for (let i = 0; i < 10; i++) {
      const req = new NextRequest("http://localhost:3000/api/admin/login", {
        method: "POST",
        body: JSON.stringify({
          email: "admin@altodosfranceses.com.br",
          password: `wrong-${i}`,
        }),
        headers: {
          "content-type": "application/json",
          host: "localhost:3000",
          "x-forwarded-for": "203.0.113.55",
        },
      });
      const res = await postAdminLogin(req);
      expect(res.status).toBe(401);
    }

    const rateLimitedReq = new NextRequest("http://localhost:3000/api/admin/login", {
      method: "POST",
      body: JSON.stringify({
        email: "admin@altodosfranceses.com.br",
        password: "StrongPass!2026",
      }),
      headers: {
        "content-type": "application/json",
        host: "localhost:3000",
        "x-forwarded-for": "203.0.113.55",
      },
    });
    const blockedRes = await postAdminLogin(rateLimitedReq);
    expect(blockedRes.status).toBe(429);
    expect(blockedRes.headers.get("retry-after")).toBeTruthy();
  });

  it("rejects forged Mercado Pago webhook signatures with 401", async () => {
    vi.stubEnv("MERCADOPAGO_WEBHOOK_SECRET", "prod-secret-mp-123");
    const req = new NextRequest("http://localhost:3000/api/webhooks/mercadopago", {
      method: "POST",
      body: JSON.stringify({ data: { id: "987654321" } }),
      headers: {
        "content-type": "application/json",
        "x-signature": "ts=1700000000,v1=deadbeef",
        "x-request-id": "req-forged",
      },
    });
    const res = await postMpWebhook(req);
    expect(res.status).toBe(401);
  });

  it("rejects unsigned or forged Stripe webhooks with 400/401", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_123");
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", "whsec_real_secret");

    const noSigReq = new NextRequest("http://localhost:3000/api/webhooks/stripe", {
      method: "POST",
      body: JSON.stringify({ type: "checkout.session.completed" }),
      headers: { "content-type": "application/json" },
    });
    expect((await postStripeWebhook(noSigReq)).status).toBe(400);

    const forgedSigReq = new NextRequest("http://localhost:3000/api/webhooks/stripe", {
      method: "POST",
      body: JSON.stringify({ type: "checkout.session.completed" }),
      headers: {
        "content-type": "application/json",
        "stripe-signature": "t=1700000000,v1=forgedsignature",
      },
    });
    expect((await postStripeWebhook(forgedSigReq)).status).toBe(400);
  });

  it("rejects past-date booking attempts and ignores client-supplied price tampering", async () => {
    const { spots } = await listPublicSpots();
    const spot = spots[0];

    const pastReq = new NextRequest("http://localhost:3000/api/bookings", {
      method: "POST",
      body: JSON.stringify({
        spotId: spot.id,
        planType: "DAILY",
        startDate: "2020-01-01",
        endDate: "2020-01-02",
        guestName: "Time Traveler",
        guestPhone: "98999990000",
        paymentProvider: "WHATSAPP_MANUAL",
      }),
      headers: { "content-type": "application/json" },
    });
    expect((await postBooking(pastReq)).status).toBe(400);

    const tomorrow = format(addDays(new Date(), 2), "yyyy-MM-dd");
    const tamperReq = new NextRequest("http://localhost:3000/api/bookings", {
      method: "POST",
      body: JSON.stringify({
        spotId: spot.id,
        planType: "DAILY",
        startDate: tomorrow,
        endDate: tomorrow,
        guestName: "Price Tamper Attempt",
        guestPhone: "98999990000",
        paymentProvider: "WHATSAPP_MANUAL",
        totalCents: 1, // Attempted price tampering (should be ignored!)
        commissionCents: 9999,
      }),
      headers: { "content-type": "application/json" },
    });
    const res = await postBooking(tamperReq);
    expect(res.status).toBe(201);
    const json = await res.json();
    expect(json.booking.totalCents).toBe(spot.dailyPriceCents);
    expect(json.booking.commissionCents).toBe(0);
    // [HIGH-01] spotCode must NOT be returned on PENDING POST /api/bookings response
    expect(json.booking.spotCode).toBeUndefined();

    // [MED-06] Impossible calendar date must return 400 (no NaN)
    const invalidDateReq = new NextRequest("http://localhost:3000/api/bookings", {
      method: "POST",
      body: JSON.stringify({
        spotId: spot.id,
        planType: "DAILY",
        startDate: "2026-02-31",
        endDate: "2026-03-01",
        guestName: "Invalid Date",
        guestPhone: "98999990000",
        paymentProvider: "WHATSAPP_MANUAL",
      }),
      headers: { "content-type": "application/json" },
    });
    expect((await postBooking(invalidDateReq)).status).toBe(400);
  });

  it("blocks unauthenticated NuPay webhooks and cross-booking replay [CRIT-01]", async () => {
    vi.stubEnv("NUPAY_WEBHOOK_SECRET", "nupay-strong-webhook-secret");

    // Missing auth header -> 401
    const unauthReq = new NextRequest("http://localhost:3000/api/webhooks/nupay", {
      method: "POST",
      body: JSON.stringify({ pspReferenceId: "psp-123", merchantOrderReference: "AF-ANY" }),
      headers: { "content-type": "application/json" },
    });
    expect((await postNuPayWebhook(unauthReq)).status).toBe(401);

    // Cross-booking replay: valid secret, real pspReferenceId paired with a DIFFERENT booking code -> 400
    const { spots } = await listPublicSpots();
    const tomorrow = format(addDays(new Date(), 4), "yyyy-MM-dd");
    await createBookingRecord({
      code: "AF-REAL01",
      spotId: spots[0].id,
      ownerId: spots[0].ownerSummary.id,
      planType: "DAILY",
      startDate: tomorrow,
      endDate: tomorrow,
      quantity: 1,
      unitPriceCents: 2500,
      totalCents: 2500,
      guestName: "Owner A",
      guestPhone: "98991112222",
      paymentProvider: "NUPAY",
      externalPaymentId: "psp-bound-to-real01",
    });

    const replayReq = new NextRequest("http://localhost:3000/api/webhooks/nupay", {
      method: "POST",
      body: JSON.stringify({
        pspReferenceId: "psp-bound-to-real01",
        merchantOrderReference: "AF-VICTIM99",
      }),
      headers: {
        "content-type": "application/json",
        "x-nupay-webhook-secret": "nupay-strong-webhook-secret",
      },
    });
    expect((await postNuPayWebhook(replayReq)).status).toBe(400);
  });

  it("never exposes guest PII or spotCode while PENDING on public GET /api/bookings", async () => {
    const { spots } = await listPublicSpots();
    const spot = spots[0];
    const tomorrow = format(addDays(new Date(), 3), "yyyy-MM-dd");

    const bk = await createBookingRecord({
      code: "AF-PII999",
      spotId: spot.id,
      ownerId: spot.ownerSummary.id,
      planType: "DAILY",
      startDate: tomorrow,
      endDate: tomorrow,
      quantity: 1,
      unitPriceCents: 2500,
      totalCents: 2500,
      guestName: "Nome Privado Morador",
      guestPhone: "98999887766",
      guestApartment: "Torre Rio Sena 1502",
      vehiclePlate: "ABC-1D23",
      paymentProvider: "WHATSAPP_MANUAL",
    });

    const pendingRes = await getBooking(
      new NextRequest("http://localhost:3000/api/bookings?code=AF-PII999")
    );
    expect(pendingRes.status).toBe(200);
    const pendingJson = await pendingRes.json();
    expect(pendingJson.spotCode).toBeNull();
    expect(JSON.stringify(pendingJson)).not.toContain("98999887766");
    expect(JSON.stringify(pendingJson)).not.toContain("Nome Privado Morador");
    expect(JSON.stringify(pendingJson)).not.toContain("ABC-1D23");

    await updateBookingStatus(bk.id, { status: "CONFIRMED", paymentStatus: "APPROVED" });
    const confirmedRes = await getBooking(
      new NextRequest("http://localhost:3000/api/bookings?code=AF-PII999")
    );
    const confirmedJson = await confirmedRes.json();
    expect(confirmedJson.status).toBe("CONFIRMED");
    expect(confirmedJson.spotCode).toBe("V-14");
  });

  it("looks up receipts by normalized Brazilian phone, masks PII, hides PENDING spotCode, and enforces rate limit", async () => {
    const { spots } = await listPublicSpots();
    const spot = spots[0];
    const day1 = format(addDays(new Date(), 5), "yyyy-MM-dd");
    const day2 = format(addDays(new Date(), 6), "yyyy-MM-dd");

    const pendingBk = await createBookingRecord({
      code: "AF-RCPT01",
      spotId: spot.id,
      ownerId: spot.ownerSummary.id,
      planType: "DAILY",
      startDate: day1,
      endDate: day1,
      quantity: 1,
      unitPriceCents: 2500,
      totalCents: 2500,
      guestName: "Carlos Eduardo Mendes",
      guestPhone: "+55 (98) 99123-4567",
      guestApartment: "Torre Rio Sena 904",
      vehiclePlate: "PTZ-9A88",
      paymentProvider: "MERCADOPAGO_PIX",
    });

    const confirmedBk = await createBookingRecord({
      code: "AF-RCPT02",
      spotId: spot.id,
      ownerId: spot.ownerSummary.id,
      planType: "DAILY",
      startDate: day2,
      endDate: day2,
      quantity: 1,
      unitPriceCents: 2500,
      totalCents: 2500,
      guestName: "Carlos Eduardo Mendes",
      guestPhone: "(98) 99123-4567",
      guestApartment: "Torre Rio Sena 904",
      vehiclePlate: "PTZ-9A88",
      paymentProvider: "MERCADOPAGO_PIX",
      externalPaymentId: "mp-tx-998877",
    });
    await updateBookingStatus(confirmedBk.id, {
      status: "CONFIRMED",
      paymentStatus: "APPROVED",
      paidAt: new Date(),
      confirmedAt: new Date(),
    });

    // Search using raw digits without mask or country code
    const res = await getReceipts(
      new NextRequest("http://localhost:3000/api/receipts?phone=98991234567", {
        headers: { "x-forwarded-for": "198.51.100.10" },
      })
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.receipts).toHaveLength(2);

    const confirmedReceipt = json.receipts.find((r: { code: string }) => r.code === confirmedBk.code);
    const pendingReceipt = json.receipts.find((r: { code: string }) => r.code === pendingBk.code);

    expect(confirmedReceipt.spotCode).toBe("V-14");
    expect(confirmedReceipt.externalPaymentId).toBe("mp-tx-998877");
    expect(confirmedReceipt.guestNameMasked).toBe("Carlos E. M.");
    expect(confirmedReceipt.guestPhoneMasked).toBe("(98) •••••-4567");
    expect(confirmedReceipt.vehiclePlateMasked).toBe("PTZ••88");

    // PENDING booking must NOT expose private spotCode
    expect(pendingReceipt.spotCode).toBeNull();

    // Raw PII (full name, apartment, full phone, raw plate) must NOT leak
    const serialized = JSON.stringify(json);
    expect(serialized).not.toContain("Carlos Eduardo Mendes");
    expect(serialized).not.toContain("Torre Rio Sena 904");
    expect(serialized).not.toContain("99123-4567");
    expect(serialized).not.toContain("PTZ-9A88");

    // Rate limiting after 20 lookups from same IP -> 429
    for (let i = 0; i < 19; i++) {
      const r = await getReceipts(
        new NextRequest("http://localhost:3000/api/receipts?phone=98991234567", {
          headers: { "x-forwarded-for": "198.51.100.10" },
        })
      );
      expect(r.status).toBe(200);
    }
    const limited = await getReceipts(
      new NextRequest("http://localhost:3000/api/receipts?phone=98991234567", {
        headers: { "x-forwarded-for": "198.51.100.10" },
      })
    );
    expect(limited.status).toBe(429);
  });

  it("blocks CF-Connecting-IP spoofing, cross-origin Referer CSRF, invalid phones, and hold griefing", async () => {
    // [SEC-06] Spoofed CF-Connecting-IP must NOT override real X-Real-IP when TRUST_CF_HEADER !== 'true'
    const spoofedReq = new NextRequest("http://localhost:3000/api/admin/login", {
      method: "POST",
      headers: {
        "cf-connecting-ip": "1.2.3.4",
        "x-real-ip": "203.0.113.99",
      },
    });
    expect(getClientIp(spoofedReq)).toBe("203.0.113.99");

    // [SEC-01] Cross-origin Referer without Origin must be rejected
    const refererCsrfReq = new NextRequest("http://localhost:3000/api/admin/spots", {
      method: "POST",
      headers: {
        host: "localhost:3000",
        referer: "https://evil-site.example/phish",
      },
    });
    expect(verifySameOriginRequest(refererCsrfReq)).toBe(false);

    // [SEC-08] Non-digit phone strings like '--------' must be rejected with 400
    const { spots } = await listPublicSpots();
    const spot = spots[0];
    const tomorrow = format(addDays(new Date(), 3), "yyyy-MM-dd");
    const badPhoneReq = new NextRequest("http://localhost:3000/api/bookings", {
      method: "POST",
      body: JSON.stringify({
        spotId: spot.id,
        planType: "DAILY",
        startDate: tomorrow,
        endDate: tomorrow,
        guestName: "Teste Telefone",
        guestPhone: "--------",
        paymentProvider: "WHATSAPP_MANUAL",
      }),
      headers: { "content-type": "application/json" },
    });
    expect((await postBooking(badPhoneReq)).status).toBe(400);

    // [SEC-02] Hold-griefing guard: max 2 active holds per phone per spot -> 3rd returns 429
    const d1 = format(addDays(new Date(), 10), "yyyy-MM-dd");
    const d2 = format(addDays(new Date(), 11), "yyyy-MM-dd");
    const d3 = format(addDays(new Date(), 12), "yyyy-MM-dd");
    await createBookingRecord({
      code: "AF-GRIEF1",
      spotId: spot.id,
      ownerId: spot.ownerSummary.id,
      planType: "DAILY",
      startDate: d1,
      endDate: d1,
      quantity: 1,
      unitPriceCents: 2500,
      totalCents: 2500,
      guestName: "Attacker",
      guestPhone: "(98) 98888-1111",
      paymentProvider: "MERCADOPAGO_PIX",
      holdExpiresAt: new Date(Date.now() + 10 * 60 * 1000),
    });
    await createBookingRecord({
      code: "AF-GRIEF2",
      spotId: spot.id,
      ownerId: spot.ownerSummary.id,
      planType: "DAILY",
      startDate: d2,
      endDate: d2,
      quantity: 1,
      unitPriceCents: 2500,
      totalCents: 2500,
      guestName: "Attacker",
      guestPhone: "5598988881111",
      paymentProvider: "MERCADOPAGO_PIX",
      holdExpiresAt: new Date(Date.now() + 10 * 60 * 1000),
    });
    const griefReq = new NextRequest("http://localhost:3000/api/bookings", {
      method: "POST",
      body: JSON.stringify({
        spotId: spot.id,
        planType: "DAILY",
        startDate: d3,
        endDate: d3,
        guestName: "Attacker",
        guestPhone: "98988881111",
        paymentProvider: "MERCADOPAGO_PIX",
      }),
      headers: { "content-type": "application/json", "x-real-ip": "198.51.100.77" },
    });
    expect((await postBooking(griefReq)).status).toBe(429);

    // [QA] Custom draggable pin coordinates persist and are exposed publicly
    const updatedSpot = await createOrUpdateSpot({
      id: spot.id,
      title: spot.title,
      spotCode: "V-14",
      showSpotCodePublicly: false,
      tower: "RIO_SENA",
      level: "Frente da Torre Rio Sena",
      sector3d: "rio_sena_covered",
      pinX: 8.45,
      pinZ: 5.2,
      covered: false,
      vehicleSize: "SUV",
      description: "Vaga com pino posicionado manualmente no mapa.",
      highlights: [],
      dailyPriceCents: 2500,
      monthlyPriceCents: 28000,
      minDailyDays: 1,
      active: true,
      ownerId: spot.ownerSummary.id,
    });
    expect(updatedSpot.pinX).toBe(8.45);
    expect(updatedSpot.pinZ).toBe(5.2);
    const refreshed = await listPublicSpots();
    expect(refreshed.spots[0].pinX).toBe(8.45);
    expect(refreshed.spots[0].pinZ).toBe(5.2);
  });
});
