"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { ChatAsistente } from "./ChatAsistente";

// Burbuja del asistente en todas las páginas internas. El layout decide si se
// muestra (persona con aprueba_propuestas y tenant con el asistente activo).
// El chat queda montado aunque el panel esté cerrado: la conversación sigue
// al cambiar de página o al cerrarlo y volverlo a abrir.
export function AsistenteFlotante() {
  const pathname = usePathname();
  const [abierto, setAbierto] = useState(false);
  const [grande, setGrande] = useState(false);

  useEffect(() => {
    if (!abierto) return;
    function alTeclear(e: KeyboardEvent) {
      if (e.key === "Escape") setAbierto(false);
    }
    window.addEventListener("keydown", alTeclear);
    return () => window.removeEventListener("keydown", alTeclear);
  }, [abierto]);

  // En /asistente el chat ya ocupa la página: se oculta sin desmontarse, para
  // no perder la conversación de la burbuja.
  // En la vista previa de un portal sale la burbuja del cliente, no esta.
  const enPaginaAsistente =
    pathname === "/asistente" || pathname.startsWith("/asistente/") || /^\/portal-admin\/[^/]+\/vista-previa/.test(pathname);

  return (
    <div className={enPaginaAsistente ? "hidden" : "print:hidden"}>
      <section
        id="asistente-flotante"
        aria-label="Asistente IA"
        className={`${abierto ? "flex" : "hidden"} fixed z-40 bottom-20 right-4 left-4 sm:left-auto ${
          grande ? "sm:w-[min(760px,calc(100vw-2rem))] h-[calc(100dvh-7rem)]" : "sm:w-[420px] h-[min(620px,calc(100dvh-7rem))]"
        } bg-background rounded-2xl border border-border shadow-2xl p-4 flex-col gap-3`}
      >
        <header className="flex items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-base font-semibold">Asistente</h2>
            <p className="text-[11px] text-muted">Proyectos, equipo, pauta y reuniones</p>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setGrande((v) => !v)}
              className="hidden sm:block px-2 py-1 text-xs rounded-lg text-muted hover:text-foreground hover:bg-foreground/5"
            >
              {grande ? "Reducir" : "Ampliar"}
            </button>
            <button
              type="button"
              onClick={() => setAbierto(false)}
              aria-label="Cerrar asistente"
              className="p-1.5 rounded-lg text-muted hover:text-foreground hover:bg-foreground/5"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <path d="M18 6 6 18M6 6l12 12" />
              </svg>
            </button>
          </div>
        </header>
        <div className="flex-1 min-h-0">
          <ChatAsistente compacto enfocar={abierto} />
        </div>
      </section>

      <button
        type="button"
        onClick={() => setAbierto((v) => !v)}
        aria-expanded={abierto}
        aria-controls="asistente-flotante"
        className="fixed z-40 bottom-4 right-4 flex items-center gap-2 pl-3 pr-4 py-2.5 rounded-full bg-foreground text-background text-sm font-semibold shadow-lg hover:opacity-90"
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z" />
          <path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z" />
        </svg>
        {abierto ? "Cerrar" : "Asistente"}
      </button>
    </div>
  );
}
