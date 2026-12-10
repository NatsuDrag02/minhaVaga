import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getAdminSession } from "@/lib/auth";
import { verifySameOriginRequest } from "@/lib/security";
import { createOrUpdateSpot, deleteSpotById } from "@/lib/store";

export const dynamic = "force-dynamic";

const spotSchema = z.object({
  id: z.string().optional(),
  title: z.string().trim().min(3, "Informe um título para a vaga."),
  spotCode: z.string().trim().min(1, "Informe o código/número da vaga."),
  showSpotCodePublicly: z.boolean().default(false),
  tower: z.enum(["RIO_SENA", "RIO_ANIL", "SHARED_GARAGE"]),
  level: z.string().trim().min(2),
  sector3d: z
    .enum(["rio_sena_covered", "rio_anil_covered", "podium_deck", "front_bay"])
    .default("rio_sena_covered"),
  covered: z.boolean().default(false).transform(() => false),
  vehicleSize: z.enum(["COMPACT", "SEDAN", "SUV", "MOTO"]).default("SUV"),
  description: z.string().trim().min(10, "Escreva uma breve descrição da vaga."),
  highlights: z.array(z.string().trim().min(1)).default([]),
  dailyPriceCents: z.number().int().positive().nullable(),
  monthlyPriceCents: z.number().int().positive().nullable(),
  minDailyDays: z.number().int().min(1).max(30).default(1),
  active: z.boolean().default(true),
  ownerId: z.string().min(1),
});

export async function POST(request: NextRequest) {
  if (!verifySameOriginRequest(request)) {
    return NextResponse.json({ error: "Origem não autorizada." }, { status: 403 });
  }
  const session = await getAdminSession();
  if (!session) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const raw = await request.json();
  const parsed = spotSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Dados da vaga inválidos." },
      { status: 400 }
    );
  }

  if (!parsed.data.dailyPriceCents && !parsed.data.monthlyPriceCents) {
    return NextResponse.json(
      { error: "Defina pelo menos o valor da diária ou da mensalidade." },
      { status: 400 }
    );
  }

  const saved = await createOrUpdateSpot(parsed.data);
  return NextResponse.json({ spot: saved });
}

export async function DELETE(request: NextRequest) {
  if (!verifySameOriginRequest(request)) {
    return NextResponse.json({ error: "Origem não autorizada." }, { status: 403 });
  }
  const session = await getAdminSession();
  if (!session) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }
  const id = request.nextUrl.searchParams.get("id");
  if (!id) {
    return NextResponse.json({ error: "ID obrigatório." }, { status: 400 });
  }
  await deleteSpotById(id);
  return NextResponse.json({ ok: true });
}
