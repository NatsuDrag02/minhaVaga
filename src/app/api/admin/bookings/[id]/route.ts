import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getAdminSession } from "@/lib/auth";
import { NO_STORE_HEADERS, verifySameOriginRequest } from "@/lib/security";
import { updateBookingStatus } from "@/lib/store";

export const dynamic = "force-dynamic";

const patchSchema = z.object({
  action: z.enum(["CONFIRM_PAID", "CANCEL", "REOPEN_PENDING"]),
});

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  if (!verifySameOriginRequest(request)) {
    return NextResponse.json({ error: "Origem não autorizada." }, { status: 403 });
  }
  const session = await getAdminSession();
  if (!session) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const { id } = await context.params;
  const raw = await request.json().catch(() => ({}));
  const parsed = patchSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ error: "Ação inválida." }, { status: 400 });
  }

  const now = new Date();
  let updated = null;

  try {
    if (parsed.data.action === "CONFIRM_PAID") {
      updated = await updateBookingStatus(id, {
        status: "CONFIRMED",
        paymentStatus: "APPROVED",
        paidAt: now,
        confirmedAt: now,
      });
    } else if (parsed.data.action === "CANCEL") {
      updated = await updateBookingStatus(id, {
        status: "CANCELLED",
        paymentStatus: "CANCELLED",
      });
    } else if (parsed.data.action === "REOPEN_PENDING") {
      updated = await updateBookingStatus(id, {
        status: "PENDING",
        paymentStatus: "PENDING",
        confirmedAt: null,
      });
    }
  } catch (err) {
    if (err instanceof Error && err.message === "DOUBLE_BOOKING_CONFLICT") {
      return NextResponse.json(
        {
          error:
            "Conflito de agenda: já existe outra reserva confirmada ou bloqueio nessas datas.",
        },
        { status: 409 }
      );
    }
    throw err;
  }

  if (!updated) {
    return NextResponse.json({ error: "Reserva não encontrada." }, { status: 404 });
  }

  return NextResponse.json({ booking: updated }, { headers: NO_STORE_HEADERS });
}
