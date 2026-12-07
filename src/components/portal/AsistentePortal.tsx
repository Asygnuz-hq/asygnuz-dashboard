"use client";

import { useEffect, useRef, useState } from "react";
import { PaperPlaneRight, Sparkle, X } from "@phosphor-icons/react";
import { useChatAsistente } from "@/lib/asistente/useChatAsistente";

const SUGERENCIAS = [
  "¿Cómo va mi pauta este mes?",
  "¿En qué estado están mis piezas?",
  "Quiero pedir un cambio en una pieza",
];

// Burbuja del asistente en el portal del cliente, con los colores del
// portal. El layout solo la monta si el cliente tiene "asistente_ia"; la
// ruta /api/portal/asistente lo vuelve a exigir.
// vistaPreviaTenantId: ASYGNUZ probándolo desde "Ver como lo ve el cliente";
// la ruta solo lo acepta de quien administra portales.
export function AsistentePortal({ nombreMarca, vistaPreviaTenantId }: { nombreMarca: string; vistaPreviaTenantId?: string }) {
  const { mensajes, enviando, error, enviar: enviarPregunta, reiniciar } = useChatAsistente(
    "/api/portal/asistente",
    vistaPreviaTenantId ? { vista_previa_tenant_id: vistaPreviaTenantId } : undefined
  );
  const [abierto, setAbierto] = useState(false);
  const [texto, setTexto] = useState("");
  const finRef = useRef<HTMLDivElement>(null);
  const campoRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    finRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [mensajes, enviando]);

  useEffect(() => {
    if (!abierto) return;
    campoRef.current?.focus();
    function alTeclear(e: KeyboardEvent) {
      if (e.key === "Escape") setAbierto(false);
    }
    window.addEventListener("keydown", alTeclear);
    return () => window.removeEventListener("keydown", alTeclear);
  }, [abierto]);

  function enviar(pregunta: string) {
    if (!pregunta.trim() || enviando) return;
    setTexto("");
    void enviarPregunta(pregunta);
  }

  return (
    <div className="print:hidden">
      <section
        id="asistente-portal"
        aria-label="Asistente"
        className={`${abierto ? "flex" : "hidden"} fixed z-40 bottom-20 right-3 left-3 sm:left-auto sm:right-6 sm:w-[400px] h-[min(600px,calc(100dvh-7rem))] flex-col gap-3 rounded-3xl border p-4`}
        style={{
          backgroundColor: "var(--p-bg)",
          borderColor: "var(--p-border-strong)",
          boxShadow: "var(--p-shadow)",
          color: "var(--p-ink)",
        }}
      >
        <header className="flex items-start justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold">Asistente de {nombreMarca}</h2>
            <p className="text-[11px]" style={{ color: "var(--p-muted)" }}>
              {vistaPreviaTenantId ? "Vista previa: así le responde al cliente" : "Tu pauta, tus piezas y pedidos para el equipo"}
            </p>
          </div>
          <div className="flex items-center gap-1">
            {mensajes.length > 0 && (
              <button
                type="button"
                onClick={reiniciar}
                className="rounded-full px-2.5 py-1 text-[11px] font-medium cursor-pointer"
                style={{ color: "var(--p-muted)" }}
              >
                Nueva
              </button>
            )}
            <button
              type="button"
              onClick={() => setAbierto(false)}
              aria-label="Cerrar asistente"
              className="rounded-full p-1.5 cursor-pointer"
              style={{ color: "var(--p-muted)" }}
            >
              <X size={16} />
            </button>
          </div>
        </header>

        <div className="flex-1 min-h-0 overflow-y-auto flex flex-col gap-3" aria-live="polite">
          {mensajes.length === 0 && (
            <div className="m-auto flex w-full flex-col items-center gap-3 text-center">
              <p className="text-sm" style={{ color: "var(--p-muted)" }}>
                Pregúntame lo que necesites. Por ejemplo:
              </p>
              <div className="flex w-full flex-col gap-2">
                {SUGERENCIAS.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => enviar(s)}
                    className="rounded-2xl border px-3 py-2 text-left text-xs cursor-pointer"
                    style={{ borderColor: "var(--p-border)", backgroundColor: "var(--p-surface-subtle)" }}
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>
          )}

          {mensajes.map((m, i) => (
            <div key={i} className={m.rol === "usuario" ? "self-end max-w-[85%]" : "self-start max-w-[85%]"}>
              <div
                className="whitespace-pre-wrap rounded-2xl border px-4 py-2 text-sm"
                style={
                  m.rol === "usuario"
                    ? { backgroundColor: "var(--p-accent-bg)", borderColor: "var(--p-accent-border)" }
                    : { backgroundColor: "var(--p-surface-subtle)", borderColor: "var(--p-border)" }
                }
              >
                {m.texto}
              </div>
              {m.propuestas && m.propuestas.length > 0 && (
                <p className="mt-1 text-[11px]" style={{ color: "var(--p-muted)" }}>
                  {m.propuestas.length === 1 ? "Tu pedido quedó anotado" : "Tus pedidos quedaron anotados"} para el equipo.
                </p>
              )}
            </div>
          ))}

          {enviando && (
            <p className="self-start text-xs" style={{ color: "var(--p-muted)" }}>
              Consultando…
            </p>
          )}
          {error && (
            <p role="alert" className="self-start text-xs" style={{ color: "var(--danger, #dc2626)" }}>
              {error}
            </p>
          )}
          <div ref={finRef} />
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            enviar(texto);
          }}
          className="flex items-end gap-2"
        >
          <label htmlFor="asistente-portal-pregunta" className="sr-only">
            Pregunta
          </label>
          <textarea
            id="asistente-portal-pregunta"
            ref={campoRef}
            value={texto}
            onChange={(e) => setTexto(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                enviar(texto);
              }
            }}
            rows={2}
            maxLength={2000}
            placeholder="Escribe y presiona Enter"
            className="flex-1 resize-none rounded-2xl border px-3 py-2 text-sm focus:outline-none"
            style={{
              borderColor: "var(--p-border-strong)",
              backgroundColor: "var(--p-surface)",
              color: "var(--p-ink)",
            }}
          />
          <button
            type="submit"
            disabled={enviando || !texto.trim()}
            aria-label="Enviar"
            className="inline-flex h-10 w-10 items-center justify-center rounded-full cursor-pointer disabled:opacity-50 disabled:cursor-default"
            style={{ backgroundColor: "var(--p-btn-bg)", color: "var(--p-btn-fg)" }}
          >
            <PaperPlaneRight size={16} weight="fill" />
          </button>
        </form>
      </section>

      <button
        type="button"
        onClick={() => setAbierto((v) => !v)}
        aria-expanded={abierto}
        aria-controls="asistente-portal"
        className="fixed z-40 bottom-4 right-3 sm:right-6 inline-flex items-center gap-2 rounded-full py-2.5 pl-3 pr-4 text-sm font-semibold cursor-pointer active:scale-[0.97]"
        style={{ backgroundColor: "var(--p-btn-bg)", color: "var(--p-btn-fg)", boxShadow: "var(--p-shadow)" }}
      >
        <Sparkle size={16} weight="fill" style={{ color: "var(--portal-accent)" }} />
        {abierto ? "Cerrar" : "Asistente"}
      </button>
    </div>
  );
}
