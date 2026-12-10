import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getAdminSession } from "@/lib/auth";
import { isValidIsoDate } from "@/lib/pricing";
import { NO_STORE_HEADERS, verifySameOriginRequest } from "@/lib/security";
import { createBlockedDateRecord, deleteBlockedDateRecord } from "@/lib/store";

export const dynamic = "force-dynamic";

const isoDateField = z.string().refine(isValidIsoDate, "Data de bloqueio inválida.");

const blockSchema = z.object({
  spotId: z.string().min(1).max(64),
  startDate: isoDateField,
  endDate: isoDateField,
  reason: z.string().trim().max(120).optional(),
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
      { error: "Corpo inválido." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }
  const parsed = blockSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Datas de bloqueio inválidas." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }
  if (parsed.data.endDate < parsed.data.startDate) {
    return NextResponse.json(
      { error: "A data final deve ser igual ou posterior à inicial." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }
  try {
    const block = await createBlockedDateRecord(parsed.data);
    return NextResponse.json({ block }, { status: 201, headers: NO_STORE_HEADERS });
  } catch (err) {
    if ((err as { code?: string } | null)?.code === "P2003") {
      return NextResponse.json(
        { error: "Vaga não encontrada." },
        { status: 404, headers: NO_STORE_HEADERS }
      );
    }
    console.error("POST /api/admin/blocks error:", err);
    return NextResponse.json(
      { error: "Não foi possível salvar o bloqueio." },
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
    await deleteBlockedDateRecord(id);
    return NextResponse.json({ ok: true }, { headers: NO_STORE_HEADERS });
  } catch (err) {
    if ((err as { code?: string } | null)?.code === "P2025") {
      return NextResponse.json(
        { error: "Bloqueio não encontrado." },
        { status: 404, headers: NO_STORE_HEADERS }
      );
    }
    console.error("DELETE /api/admin/blocks error:", err);
    return NextResponse.json(
      { error: "Não foi possível remover o bloqueio." },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
