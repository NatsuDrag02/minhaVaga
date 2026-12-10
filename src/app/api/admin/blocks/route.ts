import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getAdminSession } from "@/lib/auth";
import { verifySameOriginRequest } from "@/lib/security";
import { createBlockedDateRecord, deleteBlockedDateRecord } from "@/lib/store";

export const dynamic = "force-dynamic";

const blockSchema = z.object({
  spotId: z.string().min(1),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  reason: z.string().trim().max(120).optional(),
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
  const parsed = blockSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ error: "Datas de bloqueio inválidas." }, { status: 400 });
  }
  if (parsed.data.endDate < parsed.data.startDate) {
    return NextResponse.json(
      { error: "A data final deve ser igual ou posterior à inicial." },
      { status: 400 }
    );
  }
  const block = await createBlockedDateRecord(parsed.data);
  return NextResponse.json({ block }, { status: 201 });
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
  await deleteBlockedDateRecord(id);
  return NextResponse.json({ ok: true });
}
