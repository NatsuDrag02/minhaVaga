import { NextResponse } from "next/server";
import { listPublicSpots } from "@/lib/store";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const result = await listPublicSpots();
    return NextResponse.json(result);
  } catch (error) {
    console.error("GET /api/spots error:", error);
    return NextResponse.json(
      { error: "Não foi possível carregar as vagas disponíveis." },
      { status: 500 }
    );
  }
}
