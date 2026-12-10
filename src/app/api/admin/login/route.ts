import { NextRequest, NextResponse } from "next/server";
import {
  clearAdminSessionCookie,
  getAdminSession,
  setAdminSessionCookie,
  verifyAdminLogin,
} from "@/lib/auth";
import {
  checkRateLimit,
  getClientIp,
  NO_STORE_HEADERS,
  verifySameOriginRequest,
} from "@/lib/security";

export const dynamic = "force-dynamic";

export async function GET() {
  const session = await getAdminSession();
  return NextResponse.json(
    {
      authenticated: Boolean(session),
      email: session?.email || null,
    },
    { headers: NO_STORE_HEADERS }
  );
}

export async function POST(request: NextRequest) {
  if (!verifySameOriginRequest(request)) {
    return NextResponse.json(
      { error: "Origem não autorizada." },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }

  const ip = getClientIp(request);
  const ipRate = checkRateLimit({
    key: `admin-login:${ip}`,
    limit: 10,
    windowMs: 15 * 60 * 1000,
  });
  if (!ipRate.allowed) {
    return NextResponse.json(
      {
        error: `Muitas tentativas de login. Aguarde ${ipRate.retryAfterSec}s e tente novamente.`,
      },
      {
        status: 429,
        headers: { ...NO_STORE_HEADERS, "Retry-After": String(ipRate.retryAfterSec) },
      }
    );
  }

  const body = (await request.json().catch(() => null)) as {
    email?: unknown;
    password?: unknown;
  } | null;
  if (!body || typeof body.email !== "string" || typeof body.password !== "string") {
    return NextResponse.json(
      { error: "Informe e-mail e senha válidos." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }
  const email = body.email.trim().toLowerCase().slice(0, 120);
  const password = body.password.slice(0, 128);

  const emailRate = checkRateLimit({
    key: `admin-login-email:${email}`,
    limit: 15,
    windowMs: 15 * 60 * 1000,
  });
  if (!emailRate.allowed) {
    return NextResponse.json(
      {
        error: `Muitas tentativas nesta conta. Aguarde ${emailRate.retryAfterSec}s.`,
      },
      {
        status: 429,
        headers: { ...NO_STORE_HEADERS, "Retry-After": String(emailRate.retryAfterSec) },
      }
    );
  }

  const result = verifyAdminLogin(email, password);
  if (!result.ok) {
    if (result.reason === "NOT_CONFIGURED") {
      return NextResponse.json(
        {
          error:
            "Credenciais de administrador (ADMIN_EMAIL, ADMIN_PASSWORD e ADMIN_SESSION_SECRET) não configuradas no ambiente.",
        },
        { status: 503, headers: NO_STORE_HEADERS }
      );
    }
    return NextResponse.json(
      { error: "E-mail ou senha incorretos." },
      { status: 401, headers: NO_STORE_HEADERS }
    );
  }

  await setAdminSessionCookie(email);
  return NextResponse.json({ authenticated: true, email }, { headers: NO_STORE_HEADERS });
}

export async function DELETE(request: NextRequest) {
  if (!verifySameOriginRequest(request)) {
    return NextResponse.json(
      { error: "Origem não autorizada." },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }
  await clearAdminSessionCookie();
  return NextResponse.json({ authenticated: false }, { headers: NO_STORE_HEADERS });
}
