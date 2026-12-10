import type { Metadata } from "next";
import { AdminClient } from "@/components/AdminClient";

export const metadata: Metadata = {
  title: "Painel do Anunciante — Alto dos Franceses",
  description:
    "Controle de vagas, reservas pendentes, bloqueios de datas e recebedores sem comissão.",
};

export const dynamic = "force-dynamic";

export default function AdminPage() {
  return <AdminClient />;
}
