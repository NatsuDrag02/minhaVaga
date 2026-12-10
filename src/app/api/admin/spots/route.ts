import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getAdminSession } from "@/lib/auth";
import { NO_STORE_HEADERS, verifySameOriginRequest } from "@/lib/security";
import { createOrUpdateSpot, deleteSpotById } from "@/lib/store";

export const dynamic = "force-dynamic";

const spotSchema = z.object({
  id: z.string().max(64).optional(),
  title: z.string().trim().min(3, "Informe um título para a vaga.").max(120),
  spotCode: z.string().trim().min(1, "Informe o código/número da vaga.").max(24),
  showSpotCodePublicly: z.boolean().default(false),
  tower: z.enum(["RIO_SENA", "RIO_ANIL", "SHARED_GARAGE"]),
  level: z.string().trim().min(2).max(80),
  sector3d: z
    .enum(["rio_sena_covered", "rio_anil_covered", "podium_deck", "front_bay"])
    .default("rio_sena_covered"),
  pinX: z.number().finite().min(-15).max(15).nullable().optional(),
  pinZ: z.number().finite().min(-22).max(18).nullable().optional(),
  covered: z.boolean().default(false).transform(() => false),
  vehicleSize: z.enum(["COMPACT", "SEDAN", "SUV", "MOTO"]).default("SUV"),
  description: z.string().trim().min(10, "Escreva uma breve descrição da vaga.").max(500),
  highlights: z.array(z.string().trim().min(1).max(60)).max(10).default([]),
  dailyPriceCents: z.number().int().positive().max(10_000_000).nullable(),
  monthlyPriceCents: z.number().int().positive().max(10_000_000).nullable(),
  minDailyDays: z.number().int().min(1).max(30).default(1),
  active: z.boolean().default(true),
  ownerId: z.string().min(1).max(64),
});

export async function POST(request: NextRequest) {
  if (!verifySameOriginRequest(request)) {
    return NextResponse.json(
      { error: "Origem não autorizada." },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }
  const session = await getAdminSession();
  if (!session) {
    return NextResponse.json(
      { error: "Não autenticado." },
      { status: 401, headers: NO_STORE_HEADERS }
    );
  }

  const raw = await request.json().catch(() => null);
  if (!raw) {
    return NextResponse.json(
      { error: "Corpo da requisição inválido." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const parsed = spotSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Dados da vaga inválidos." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  if (!parsed.data.dailyPriceCents && !parsed.data.monthlyPriceCents) {
    return NextResponse.json(
      { error: "Defina pelo menos o valor da diária ou da mensalidade." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  try {
    const saved = await createOrUpdateSpot(parsed.data);
    return NextResponse.json({ spot: saved }, { headers: NO_STORE_HEADERS });
  } catch (err) {
    const code = (err as { code?: string } | null)?.code;
    if (code === "P2025" || code === "P2003") {
      return NextResponse.json(
        { error: "Vaga ou proprietário não encontrado." },
        { status: 404, headers: NO_STORE_HEADERS }
      );
    }
    console.error("POST /api/admin/spots error:", err);
    return NextResponse.json(
      { error: "Não foi possível salvar a vaga." },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}

export async function DELETE(request: NextRequest) {
  if (!verifySameOriginRequest(request)) {
    return NextResponse.json(
      { error: "Origem não autorizada." },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }
  const session = await getAdminSession();
  if (!session) {
    return NextResponse.json(
      { error: "Não autenticado." },
      { status: 401, headers: NO_STORE_HEADERS }
    );
  }
  const id = request.nextUrl.searchParams.get("id")?.trim();
  if (!id || id.length > 64) {
    return NextResponse.json(
      { error: "ID obrigatório." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }
  try {
    await deleteSpotById(id);
    return NextResponse.json({ ok: true }, { headers: NO_STORE_HEADERS });
  } catch (err) {
    if ((err as { code?: string } | null)?.code === "P2025") {
      return NextResponse.json(
        { error: "Vaga não encontrada." },
        { status: 404, headers: NO_STORE_HEADERS }
      );
    }
    console.error("DELETE /api/admin/spots error:", err);
    return NextResponse.json(
      { error: "Não foi possível remover a vaga." },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
