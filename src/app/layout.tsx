import type { Metadata } from "next";
import { Plus_Jakarta_Sans } from "next/font/google";
import "./globals.css";

const plusJakarta = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
  variable: "--font-sans",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Aluguel de Vagas — Condomínio Alto dos Franceses | São Luís, MA",
  description:
    "Reserve vagas de garagem por diária ou mensalidade no Condomínio Alto dos Franceses, Avenida dos Franceses, São Luís - MA. Pagamento via Pix, Mercado Pago ou confirmação no WhatsApp, sem comissão.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="pt-BR" className={plusJakarta.variable}>
      <body className="font-[family-name:var(--font-sans)] antialiased bg-[#f7f5f1] text-[#17181a]">
        {children}
      </body>
    </html>
  );
}
