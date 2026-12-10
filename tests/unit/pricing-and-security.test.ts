import crypto from "crypto";
import { describe, expect, it, vi, afterEach } from "vitest";
import {
  buildWhatsappUrl,
  calculateRentalQuote,
  computeDailyQuantity,
  computeMonthlyEndDate,
  formatBRL,
  hasConflictWithUnavailable,
  isValidIsoDate,
  normalizeBrPhoneForWa,
  rangesOverlap,
} from "@/lib/pricing";
import {
  checkRateLimit,
  decryptSecret,
  encryptSecret,
  generateBookingCode,
  maskSecretForAdmin,
  resetRateLimitsForTests,
  safeCompare,
  verifyMercadoPagoWebhookSignature,
} from "@/lib/security";
import {
  createSessionToken,
  verifyAdminLogin,
  verifySessionToken,
} from "@/lib/auth";

afterEach(() => {
  vi.unstubAllEnvs();
  resetRateLimitsForTests();
});

describe("Unit: Pricing & Calendar Calculations", () => {
  it("calculates single-day and multi-day daily rentals accurately with 0% commission", () => {
    const single = calculateRentalQuote({
      planType: "DAILY",
      startDate: "2026-12-20",
      endDate: "2026-12-20",
      dailyPriceCents: 2500,
      monthlyPriceCents: 28000,
    });
    expect(single.quantity).toBe(1);
    expect(single.totalCents).toBe(2500);
    expect(single.commissionCents).toBe(0);

    const multi = calculateRentalQuote({
      planType: "DAILY",
      startDate: "2026-12-20",
      endDate: "2026-12-24",
      dailyPriceCents: 2500,
      monthlyPriceCents: 28000,
    });
    expect(multi.quantity).toBe(5);
    expect(multi.totalCents).toBe(12500);
    expect(multi.commissionCents).toBe(0);
  });

  it("calculates monthly blocks of 30 days accurately with 0% commission", () => {
    const oneMonth = calculateRentalQuote({
      planType: "MONTHLY",
      startDate: "2026-12-10",
      months: 1,
      dailyPriceCents: 2500,
      monthlyPriceCents: 28000,
    });
    expect(oneMonth.quantity).toBe(1);
    expect(oneMonth.endDate).toBe(computeMonthlyEndDate("2026-12-10", 1));
    expect(computeDailyQuantity(oneMonth.startDate, oneMonth.endDate)).toBe(30);
    expect(oneMonth.totalCents).toBe(28000);
    expect(oneMonth.commissionCents).toBe(0);

    const threeMonths = calculateRentalQuote({
      planType: "MONTHLY",
      startDate: "2026-12-10",
      months: 3,
      dailyPriceCents: 2500,
      monthlyPriceCents: 28000,
    });
    expect(threeMonths.quantity).toBe(3);
    expect(computeDailyQuantity(threeMonths.startDate, threeMonths.endDate)).toBe(90);
    expect(threeMonths.totalCents).toBe(84000);
  });

  it("rejects inverted dates, below-minimum days, and disabled rental plans", () => {
    expect(() =>
      calculateRentalQuote({
        planType: "DAILY",
        startDate: "2026-12-25",
        endDate: "2026-12-20",
        dailyPriceCents: 2500,
        monthlyPriceCents: 28000,
      })
    ).toThrow(/posterior/i);

    expect(() =>
      calculateRentalQuote({
        planType: "DAILY",
        startDate: "2026-12-20",
        endDate: "2026-12-21",
        dailyPriceCents: 2500,
        monthlyPriceCents: 28000,
        minDailyDays: 3,
      })
    ).toThrow(/mínimo/i);

    expect(() =>
      calculateRentalQuote({
        planType: "MONTHLY",
        startDate: "2026-12-20",
        months: 1,
        dailyPriceCents: 2500,
        monthlyPriceCents: null,
      })
    ).toThrow(/mensal/i);
  });

  it("detects overlapping and boundary-touching date ranges accurately", () => {
    expect(rangesOverlap("2026-12-10", "2026-12-15", "2026-12-15", "2026-12-18")).toBe(true);
    expect(rangesOverlap("2026-12-10", "2026-12-15", "2026-12-16", "2026-12-18")).toBe(false);
    expect(rangesOverlap("2026-12-12", "2026-12-13", "2026-12-10", "2026-12-20")).toBe(true);

    expect(
      hasConflictWithUnavailable("2026-12-14", "2026-12-16", [
        { startDate: "2026-12-10", endDate: "2026-12-12" },
        { startDate: "2026-12-16", endDate: "2026-12-18" },
      ])
    ).toBe(true);
  });

  it("formats BRL currency and constructs valid WhatsApp links with BR country code", () => {
    expect(formatBRL(2500)).toContain("25,00");
    expect(normalizeBrPhoneForWa("(98) 99999-0000")).toBe("5598999990000");
    const url = buildWhatsappUrl({
      phone: "(98) 99999-0000",
      code: "AF-8K4M2P",
      spotTitle: "Vaga Privativa",
      towerLabel: "Torre Rio Sena",
      planType: "DAILY",
      startDate: "2026-12-20",
      endDate: "2026-12-22",
      quantity: 3,
      totalCents: 7500,
    });
    expect(url.startsWith("https://wa.me/5598999990000?text=")).toBe(true);
    expect(decodeURIComponent(url)).toContain("AF-8K4M2P");
    expect(decodeURIComponent(url)).toContain("75,00");
  });

  it("rejects impossible calendar dates like 2026-02-31 to prevent NaN totals", () => {
    expect(isValidIsoDate("2026-02-31")).toBe(false);
    expect(isValidIsoDate("2026-02-28")).toBe(true);
    expect(() =>
      calculateRentalQuote({
        planType: "DAILY",
        startDate: "2026-02-31",
        endDate: "2026-03-02",
        dailyPriceCents: 2500,
        monthlyPriceCents: 28000,
      })
    ).toThrow(/inválida/i);
  });

  it("generates cryptographically strong non-guessable booking codes", () => {
    const codes = new Set<string>();
    for (let i = 0; i < 300; i++) {
      const code = generateBookingCode();
      expect(code).toMatch(/^AF-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}$/);
      codes.add(code);
    }
    expect(codes.size).toBe(300);
  });
});

describe("Unit: Security Primitives & Auth Tokens", () => {
  it("performs constant-time comparison reliably", () => {
    expect(safeCompare("secret-123", "secret-123")).toBe(true);
    expect(safeCompare("secret-123", "secret-124")).toBe(false);
    expect(safeCompare("short", "much-longer-string")).toBe(false);
  });

  it("enforces sliding-window rate limits", () => {
    for (let i = 0; i < 3; i++) {
      expect(checkRateLimit({ key: "test-ip", limit: 3, windowMs: 60_000 }).allowed).toBe(true);
    }
    const blocked = checkRateLimit({ key: "test-ip", limit: 3, windowMs: 60_000 });
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSec).toBeGreaterThan(0);
  });

  it("verifies Mercado Pago HMAC-SHA256 webhook signatures and rejects stale replays", () => {
    const secret = "mp-webhook-secret-key";
    const dataId = "123456789";
    const reqId = "req-abc-999";
    const nowSec = 1700000000;
    const ts = String(nowSec);
    const manifest = `id:${dataId};request-id:${reqId};ts:${ts};`;
    const validHmac = crypto.createHmac("sha256", secret).update(manifest).digest("hex");

    expect(
      verifyMercadoPagoWebhookSignature({
        xSignature: `ts=${ts},v1=${validHmac}`,
        xRequestId: reqId,
        dataId,
        secret,
        nowMs: nowSec * 1000 + 30_000,
      })
    ).toBe(true);

    // Stale replay (> 300s old) must fail
    expect(
      verifyMercadoPagoWebhookSignature({
        xSignature: `ts=${ts},v1=${validHmac}`,
        xRequestId: reqId,
        dataId,
        secret,
        nowMs: (nowSec + 600) * 1000,
      })
    ).toBe(false);

    // Tampered signature
    expect(
      verifyMercadoPagoWebhookSignature({
        xSignature: `ts=${ts},v1=${"0".repeat(64)}`,
        xRequestId: reqId,
        dataId,
        secret,
        nowMs: nowSec * 1000,
      })
    ).toBe(false);

    // Tampered payment ID
    expect(
      verifyMercadoPagoWebhookSignature({
        xSignature: `ts=${ts},v1=${validHmac}`,
        xRequestId: reqId,
        dataId: "999999999",
        secret,
        nowMs: nowSec * 1000,
      })
    ).toBe(false);
  });

  it("encrypts and decrypts owner gateway secrets at rest with AES-256-GCM", () => {
    vi.stubEnv("CREDENTIALS_ENCRYPTION_KEY", "test-master-encryption-key-32-chars!!");
    const secret = "APP_USR-999999-live-secret-token";
    const encrypted = encryptSecret(secret);
    expect(encrypted).toBeTruthy();
    expect(encrypted!.startsWith("enc:v1:")).toBe(true);
    expect(encrypted).not.toContain("APP_USR");
    expect(decryptSecret(encrypted)).toBe(secret);
    expect(maskSecretForAdmin(encrypted)).toBe("••••••oken");
  });

  it("signs and validates 24h HMAC admin session tokens and rejects tampered or expired tokens", () => {
    vi.stubEnv("ADMIN_SESSION_SECRET", "super-secret-session-key-at-least-32-chars");
    const baseMs = 1_750_000_000_000;
    const token = createSessionToken("admin@altodosfranceses.com.br", baseMs);

    // Valid within 24h window
    expect(verifySessionToken(token, baseMs + 23 * 60 * 60 * 1000)).toMatchObject({
      email: "admin@altodosfranceses.com.br",
    });

    // Expired after 24h
    expect(verifySessionToken(token, baseMs + 24 * 60 * 60 * 1000 + 1000)).toBeNull();

    // Tamper signature
    const [payload, sig] = token.split(".");
    const tamperedSig = `${payload}.${sig.slice(0, -2)}aa`;
    expect(verifySessionToken(tamperedSig, baseMs)).toBeNull();

    // Tamper payload
    const fakePayload = Buffer.from(
      JSON.stringify({ email: "hacker@evil.com", expiresAt: baseMs + 999999 })
    ).toString("base64url");
    expect(verifySessionToken(`${fakePayload}.${sig}`, baseMs)).toBeNull();
  });

  it("fails closed in production when ADMIN_PASSWORD or ADMIN_SESSION_SECRET are unset", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("ADMIN_EMAIL", "");
    vi.stubEnv("ADMIN_PASSWORD", "");
    vi.stubEnv("ADMIN_SESSION_SECRET", "");

    const result = verifyAdminLogin("admin@altodosfranceses.com.br", "admin123");
    expect(result.ok).toBe(false);
    expect(result.reason).toBe("NOT_CONFIGURED");
  });
});
