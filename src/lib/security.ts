import crypto from "crypto";
import type { NextRequest } from "next/server";

/**
 * Constant-time string comparison via SHA-256 normalization so differing lengths
 * never leak timing side-channels.
 */
export function safeCompare(a: string, b: string): boolean {
  const hashA = crypto.createHash("sha256").update(a, "utf8").digest();
  const hashB = crypto.createHash("sha256").update(b, "utf8").digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

const CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

export function generateBookingCode(): string {
  const bytes = crypto.randomBytes(6);
  let suffix = "";
  for (let i = 0; i < 6; i++) {
    suffix += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  }
  return `AF-${suffix}`;
}

/**
 * Authenticated AES-256-GCM encryption at rest for per-owner payment secrets
 * (mpAccessToken, nupayMerchantKey, nupayMerchantToken).
 */
const ENC_PREFIX = "enc:v1:";

function getEncryptionKey(): Buffer {
  const configured =
    process.env.CREDENTIALS_ENCRYPTION_KEY?.trim() ||
    process.env.ADMIN_SESSION_SECRET?.trim();
  if (configured && configured.length >= 16) {
    return crypto.createHash("sha256").update(configured, "utf8").digest();
  }
  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "CREDENTIALS_ENCRYPTION_KEY (ou ADMIN_SESSION_SECRET) com no mínimo 16 caracteres é obrigatório em produção."
    );
  }
  return crypto
    .createHash("sha256")
    .update("alto-dos-franceses-dev-only-encryption-key-do-not-use-in-prod", "utf8")
    .digest();
}

export function encryptSecret(plaintext: string | null | undefined): string | null {
  if (!plaintext) return null;
  if (plaintext.startsWith(ENC_PREFIX)) return plaintext;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", getEncryptionKey(), iv);
  const encrypted = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();
  return `${ENC_PREFIX}${iv.toString("base64url")}.${authTag.toString("base64url")}.${encrypted.toString("base64url")}`;
}

export function decryptSecret(stored: string | null | undefined): string | null {
  if (!stored) return null;
  if (!stored.startsWith(ENC_PREFIX)) return stored; // Backward-compat for existing unencrypted rows
  try {
    const body = stored.slice(ENC_PREFIX.length);
    const [ivB64, tagB64, dataB64] = body.split(".");
    if (!ivB64 || !tagB64 || !dataB64) return null;
    const decipher = crypto.createDecipheriv(
      "aes-256-gcm",
      getEncryptionKey(),
      Buffer.from(ivB64, "base64url")
    );
    decipher.setAuthTag(Buffer.from(tagB64, "base64url"));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(dataB64, "base64url")),
      decipher.final(),
    ]);
    return decrypted.toString("utf8");
  } catch {
    return null;
  }
}

export function maskSecretForAdmin(secret: string | null | undefined): string | null {
  if (!secret) return null;
  const plain = decryptSecret(secret);
  if (!plain) return "••••••••";
  if (plain.length <= 10) return "••••••••";
  return `••••••${plain.slice(-4)}`;
}

/**
 * Sliding-window in-memory rate limiter with automatic stale-key pruning.
 * Note: For multi-instance/serverless scale, pair with Redis / edge WAF rules.
 */
const rateBuckets = new Map<string, number[]>();
const MAX_RATE_BUCKETS = 2000;

export function checkRateLimit(params: {
  key: string;
  limit: number;
  windowMs: number;
}): { allowed: boolean; remaining: number; retryAfterSec: number } {
  const now = Date.now();
  const cutoff = now - params.windowMs;

  if (rateBuckets.size > MAX_RATE_BUCKETS) {
    for (const [k, list] of rateBuckets.entries()) {
      const fresh = list.filter((ts) => ts > cutoff);
      if (fresh.length === 0) rateBuckets.delete(k);
      else rateBuckets.set(k, fresh);
    }
  }

  const existing = (rateBuckets.get(params.key) || []).filter((ts) => ts > cutoff);

  if (existing.length >= params.limit) {
    const oldest = existing[0] || now;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + params.windowMs - now) / 1000));
    rateBuckets.set(params.key, existing);
    return { allowed: false, remaining: 0, retryAfterSec };
  }

  existing.push(now);
  rateBuckets.set(params.key, existing);
  return {
    allowed: true,
    remaining: Math.max(0, params.limit - existing.length),
    retryAfterSec: 0,
  };
}

export function resetRateLimitsForTests() {
  rateBuckets.clear();
}

export function getClientIp(request: NextRequest): string {
  const cfIp = request.headers.get("cf-connecting-ip")?.trim();
  if (cfIp) return cfIp;
  const vercelIp = request.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim();
  if (vercelIp) return vercelIp;
  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0].trim();
  return "127.0.0.1";
}

/**
 * CSRF mitigation for state-changing admin routes.
 */
export function verifySameOriginRequest(request: NextRequest): boolean {
  const secFetchSite = request.headers.get("sec-fetch-site");
  if (secFetchSite && secFetchSite === "cross-site") {
    return false;
  }

  const origin = request.headers.get("origin");
  if (!origin) return true;

  try {
    const originHost = new URL(origin).host.toLowerCase();
    const requestHost = (request.headers.get("host") || "").toLowerCase();

    if (requestHost && originHost === requestHost) {
      return true;
    }

    const appUrl = process.env.NEXT_PUBLIC_APP_URL;
    if (appUrl) {
      const configuredHost = new URL(appUrl).host.toLowerCase();
      if (originHost === configuredHost) {
        return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Verifies Mercado Pago's official `x-signature` HMAC-SHA256 webhook header
 * with timestamp freshness window (±300s) to prevent replay attacks.
 */
export function verifyMercadoPagoWebhookSignature(params: {
  xSignature: string | null;
  xRequestId: string | null;
  dataId: string | null;
  secret: string;
  nowMs?: number;
  maxAgeSec?: number;
}): boolean {
  if (!params.xSignature || !params.secret) return false;

  const parts = params.xSignature.split(",").reduce<Record<string, string>>(
    (acc, pair) => {
      const [k, v] = pair.split("=").map((s) => s.trim());
      if (k && v) acc[k] = v;
      return acc;
    },
    {}
  );

  const ts = parts["ts"];
  const v1 = parts["v1"];
  if (!ts || !v1) return false;

  const tsNum = Number(ts);
  if (!Number.isFinite(tsNum)) return false;

  const nowSec = Math.floor((params.nowMs ?? Date.now()) / 1000);
  const maxAge = params.maxAgeSec ?? 300;
  if (Math.abs(nowSec - tsNum) > maxAge) {
    return false;
  }

  const manifestSegments: string[] = [];
  if (params.dataId) {
    manifestSegments.push(`id:${params.dataId.toLowerCase()};`);
  }
  if (params.xRequestId) {
    manifestSegments.push(`request-id:${params.xRequestId};`);
  }
  manifestSegments.push(`ts:${ts};`);
  const manifest = manifestSegments.join("");

  const expected = crypto
    .createHmac("sha256", params.secret)
    .update(manifest)
    .digest("hex");

  return safeCompare(v1.toLowerCase(), expected.toLowerCase());
}
