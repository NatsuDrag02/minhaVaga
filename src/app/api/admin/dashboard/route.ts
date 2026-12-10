import { NextResponse } from "next/server";
import { getAdminSession } from "@/lib/auth";
import { maskSecretForAdmin, NO_STORE_HEADERS } from "@/lib/security";
import { getAdminDashboardData } from "@/lib/store";

export const dynamic = "force-dynamic";

export async function GET() {
  const session = await getAdminSession();
  if (!session) {
    return NextResponse.json(
      { error: "Não autenticado." },
      { status: 401, headers: NO_STORE_HEADERS }
    );
  }

  try {
    const data = await getAdminDashboardData();
    const safeOwners = data.owners.map((o) => ({
      ...o,
      hasMpAccessToken: Boolean(o.mpAccessToken),
      mpAccessToken: maskSecretForAdmin(o.mpAccessToken),
      nupayMerchantKey: maskSecretForAdmin(o.nupayMerchantKey),
      nupayMerchantToken: maskSecretForAdmin(o.nupayMerchantToken),
    }));

    return NextResponse.json(
      {
        ...data,
        owners: safeOwners,
        gateways: {
          mercadoPago: Boolean(process.env.MERCADOPAGO_ACCESS_TOKEN),
          applePayStripe: Boolean(process.env.STRIPE_SECRET_KEY),
          nuPay: Boolean(
            process.env.NUPAY_MERCHANT_KEY && process.env.NUPAY_MERCHANT_TOKEN
          ),
        },
      },
      { headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    console.error("GET /api/admin/dashboard error:", error);
    return NextResponse.json(
      { error: "Erro ao carregar dados do painel." },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
