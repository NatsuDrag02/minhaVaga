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
import { POST as postMpWebhook } from "@/app/api/webhooks/mercadopago/route";
import { POST as postStripeWebhook } from "@/app/api/webhooks/stripe/route";
import { POST as postNuPayWebhook } from "@/app/api/webhooks/nupay/route";
import { resetRateLimitsForTests } from "@/lib/security";
import { createBookingRecord, listPublicSpots, updateBookingStatus } from "@/lib/store";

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
});
