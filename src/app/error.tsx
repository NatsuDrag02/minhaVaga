"use client";

import { useEffect } from "react";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("Erro na página:", error);
  }, [error]);

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#f7f5f1] px-6 py-12 text-[#17181a]">
      <div className="w-full max-w-md rounded-2xl border border-[#e5e0d5] bg-white p-8 text-center shadow-sm">
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#7c766b]">
          Condomínio Alto dos Franceses
        </p>
        <h1 className="mt-3 text-xl font-bold text-[#17181a]">
          Não foi possível carregar as vagas agora
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-[#5c6269]">
          Ocorreu uma instabilidade temporária ao consultar o servidor. Tente
          recarregar em alguns instantes.
        </p>
        {error.digest && (
          <p className="mt-3 font-mono text-xs text-[#8f897e]">
            Código: {error.digest}
          </p>
        )}
        <button
          type="button"
          onClick={() => reset()}
          className="mt-6 inline-flex items-center justify-center rounded-xl bg-[#17181a] px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-[#2d3035]"
        >
          Tentar novamente
        </button>
      </div>
    </main>
  );
}
