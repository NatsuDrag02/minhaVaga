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
  verifySameOriginRequest,
} from "@/lib/security";

export const dynamic = "force-dynamic";

export async function GET() {
  const session = await getAdminSession();
  return NextResponse.json({
    authenticated: Boolean(session),
    email: session?.email || null,
  });
}

export async function POST(request: NextRequest) {
  if (!verifySameOriginRequest(request)) {
    return NextResponse.json({ error: "Origem não autorizada." }, { status: 403 });
  }

  const ip = getClientIp(request);
  const rate = checkRateLimit({
    key: `admin-login:${ip}`,
    limit: 10,
    windowMs: 15 * 60 * 1000,
  });
  if (!rate.allowed) {
    return NextResponse.json(
      {
        error: `Muitas tentativas de login. Aguarde ${rate.retryAfterSec}s e tente novamente.`,
      },
      {
        status: 429,
        headers: { "Retry-After": String(rate.retryAfterSec) },
      }
    );
  }

  const body = (await request.json().catch(() => ({}))) as {
    email?: string;
    password?: string;
  };
  const email = (body.email || "").trim().toLowerCase();
  const password = body.password || "";

  const result = verifyAdminLogin(email, password);
  if (!result.ok) {
    if (result.reason === "NOT_CONFIGURED") {
      return NextResponse.json(
        {
          error:
            "Credenciais de administrador (ADMIN_EMAIL, ADMIN_PASSWORD e ADMIN_SESSION_SECRET) não configuradas no ambiente.",
        },
        { status: 503 }
      );
    }
    return NextResponse.json(
      { error: "E-mail ou senha incorretos." },
      { status: 401 }
    );
  }

  await setAdminSessionCookie(email);
  return NextResponse.json({ authenticated: true, email });
}

export async function DELETE(request: NextRequest) {
  if (!verifySameOriginRequest(request)) {
    return NextResponse.json({ error: "Origem não autorizada." }, { status: 403 });
  }
  await clearAdminSessionCookie();
  return NextResponse.json({ authenticated: false });
}
