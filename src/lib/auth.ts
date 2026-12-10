import crypto from "crypto";
import { cookies } from "next/headers";
import { safeCompare } from "./security";

const SESSION_COOKIE = "af_admin_session";
export const ADMIN_SESSION_TTL_SECONDS = 60 * 60 * 24; // 24 horas
const DEV_FALLBACK_EMAIL = "admin@altodosfranceses.com.br";
const DEV_FALLBACK_PASSWORD = "admin123";
const DEV_FALLBACK_SECRET = "alto-dos-franceses-dev-only-secret-do-not-use-in-prod";

function isStrictProduction(): boolean {
  return process.env.NODE_ENV === "production";
}

function getSecret(): string | null {
  const configured = process.env.ADMIN_SESSION_SECRET?.trim();
  if (configured && configured.length >= 16) return configured;
  if (isStrictProduction()) return null;
  return DEV_FALLBACK_SECRET;
}

export function getAdminCredentials(): {
  email: string;
  password: string;
  configured: boolean;
} {
  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD;

  if (email && password) {
    return { email, password, configured: true };
  }

  if (isStrictProduction()) {
    return { email: "", password: "", configured: false };
  }

  return {
    email: email || DEV_FALLBACK_EMAIL,
    password: password || DEV_FALLBACK_PASSWORD,
    configured: true,
  };
}

export function verifyAdminLogin(email: string, password: string): {
  ok: boolean;
  reason?: "NOT_CONFIGURED" | "INVALID_CREDENTIALS";
} {
  const creds = getAdminCredentials();
  if (!creds.configured) {
    return { ok: false, reason: "NOT_CONFIGURED" };
  }
  const secret = getSecret();
  if (!secret) {
    return { ok: false, reason: "NOT_CONFIGURED" };
  }

  const emailOk = safeCompare(email.trim().toLowerCase(), creds.email);
  const passwordOk = safeCompare(password, creds.password);
  if (!emailOk || !passwordOk) {
    return { ok: false, reason: "INVALID_CREDENTIALS" };
  }
  return { ok: true };
}

function signPayload(payload: string, secret: string): string {
  return crypto.createHmac("sha256", secret).update(payload).digest("hex");
}

export function createSessionToken(email: string, nowMs = Date.now()): string {
  const secret = getSecret();
  if (!secret) {
    throw new Error(
      "ADMIN_SESSION_SECRET precisa estar configurado (mín. 16 caracteres) em produção."
    );
  }
  const expiresAt = nowMs + ADMIN_SESSION_TTL_SECONDS * 1000;
  const payload = Buffer.from(JSON.stringify({ email, expiresAt })).toString("base64url");
  const signature = signPayload(payload, secret);
  return `${payload}.${signature}`;
}

export function verifySessionToken(
  token: string | undefined,
  nowMs = Date.now()
): { email: string; expiresAt: number } | null {
  if (!token) return null;
  const secret = getSecret();
  if (!secret) return null;

  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [payload, signature] = parts;
  const expected = signPayload(payload, secret);
  if (!safeCompare(signature, expected)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
      email: string;
      expiresAt: number;
    };
    if (!parsed.email || !parsed.expiresAt || parsed.expiresAt < nowMs) {
      return null;
    }
    return { email: parsed.email, expiresAt: parsed.expiresAt };
  } catch {
    return null;
  }
}

export async function getAdminSession(): Promise<{ email: string } | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE)?.value;
  const verified = verifySessionToken(token);
  return verified ? { email: verified.email } : null;
}

export async function setAdminSessionCookie(email: string) {
  const cookieStore = await cookies();
  const token = createSessionToken(email);
  cookieStore.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "strict",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: ADMIN_SESSION_TTL_SECONDS,
  });
}

export async function clearAdminSessionCookie() {
  const cookieStore = await cookies();
  cookieStore.delete(SESSION_COOKIE);
}
