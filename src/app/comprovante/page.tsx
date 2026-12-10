import type { Metadata } from "next";
import { ReceiptLookupClient } from "@/components/ReceiptLookupClient";

export const metadata: Metadata = {
  title: "Meus Comprovantes — Condomínio Alto dos Franceses",
  description:
    "Consulte seus comprovantes de pagamento e reservas de vagas no Condomínio Alto dos Franceses usando seu número de celular.",
};

export const dynamic = "force-dynamic";

export default async function ComprovantePage({
  searchParams,
}: {
  searchParams: Promise<{ codigo?: string; celular?: string }>;
}) {
  const params = await searchParams;
  return (
    <ReceiptLookupClient
      initialCode={params.codigo?.trim() || ""}
      initialPhone={params.celular?.trim() || ""}
    />
  );
}
