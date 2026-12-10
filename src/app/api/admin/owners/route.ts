import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getAdminSession } from "@/lib/auth";
import { maskSecretForAdmin, NO_STORE_HEADERS, verifySameOriginRequest } from "@/lib/security";
import { createOrUpdateOwner } from "@/lib/store";

export const dynamic = "force-dynamic";

const ownerSchema = z.object({
  id: z.string().max(64).optional(),
  name: z.string().trim().min(2, "Informe o nome do proprietário.").max(100),
  apartment: z.string().trim().max(80).nullable().optional(),
  whatsapp: z.string().trim().min(8, "Informe o WhatsApp com DDD.").max(25),
  payoutMode: z.enum([
    "ADMIN_DEFAULT",
    "MERCADOPAGO_DIRECT",
    "STRIPE_DIRECT",
    "NUPAY_DIRECT",
    "PIX_DIRECT",
  ]),
  mpAccessToken: z.string().trim().max(256).nullable().optional(),
  mpPublicKey: z.string().trim().max(256).nullable().optional(),
  stripeAccountId: z.string().trim().max(128).nullable().optional(),
  nupayMerchantKey: z.string().trim().max(256).nullable().optional(),
  nupayMerchantToken: z.string().trim().max(256).nullable().optional(),
  pixKey: z.string().trim().max(140).nullable().optional(),
  pixReceiverName: z.string().trim().max(100).nullable().optional(),
});

export async function POST(request: NextRequest) {
  if (!verifySameOriginRequest(request)) {
    return NextResponse.json({ error: "Origem não autorizada." }, { status: 403 });
  }
  const session = await getAdminSession();
  if (!session) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const raw = await request.json().catch(() => null);
  if (!raw) {
    return NextResponse.json({ error: "Corpo inválido." }, { status: 400 });
  }

  const parsed = ownerSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Dados inválidos." },
      { status: 400 }
    );
  }

  const unmask = (val: string | null | undefined) =>
    val && val.includes("••••") ? undefined : val;

  try {
    const owner = await createOrUpdateOwner({
      ...parsed.data,
      mpAccessToken: unmask(parsed.data.mpAccessToken),
      nupayMerchantKey: unmask(parsed.data.nupayMerchantKey),
      nupayMerchantToken: unmask(parsed.data.nupayMerchantToken),
    });

    // Security [HIGH-03]: never return raw unmasked payment secrets on POST response
    return NextResponse.json(
      {
        owner: {
          ...owner,
          mpAccessToken: maskSecretForAdmin(owner.mpAccessToken),
          nupayMerchantKey: maskSecretForAdmin(owner.nupayMerchantKey),
          nupayMerchantToken: maskSecretForAdmin(owner.nupayMerchantToken),
        },
      },
      { headers: NO_STORE_HEADERS }
    );
  } catch (err) {
    if ((err as { code?: string } | null)?.code === "P2025") {
      return NextResponse.json(
        { error: "Recebedor não encontrado." },
        { status: 404, headers: NO_STORE_HEADERS }
      );
    }
    console.error("POST /api/admin/owners error:", err);
    return NextResponse.json(
      { error: "Não foi possível salvar os dados do recebedor." },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
