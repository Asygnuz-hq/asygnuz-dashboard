"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";

type Mensaje = { rol: "usuario" | "asistente"; texto: string; propuestas?: string[] };

const SUGERENCIAS = [
  "¿Cómo está la carga del equipo esta semana?",
  "¿Qué tareas vencidas hay y de quién son?",
  "Resumen de la pauta de los últimos 30 días por cliente",
  "¿Qué se decidió en la última reunión?",
];

// El mismo chat sirve para la página /asistente y para la burbuja flotante.
// compacto = burbuja: menos sugerencias y textos más cortos.
export function ChatAsistente({ compacto = false, enfocar = false }: { compacto?: boolean; enfocar?: boolean }) {
  const [mensajes, setMensajes] = useState<Mensaje[]>([]);
  const [texto, setTexto] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const finRef = useRef<HTMLDivElement>(null);
  const campoRef = useRef<HTMLTextAreaElement>(null);
  const idCampo = compacto ? "asistente-pregunta-flotante" : "asistente-pregunta";

  useEffect(() => {
    finRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [mensajes, enviando]);

  useEffect(() => {
    if (enfocar) campoRef.current?.focus();
  }, [enfocar]);

  async function enviar(pregunta: string) {
    const limpia = pregunta.trim();
    if (!limpia || enviando) return;
    const historial: Mensaje[] = [...mensajes, { rol: "usuario", texto: limpia }];
    setMensajes(historial);
    setTexto("");
    setEnviando(true);
    setError(null);
    try {
      const res = await fetch("/api/asistente", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // Solo los últimos 20 mensajes: alcanza para el contexto y acota el costo.
        body: JSON.stringify({ mensajes: historial.slice(-20).map(({ rol, texto }) => ({ rol, texto })) }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "El asistente no pudo responder.");
        return;
      }
      setMensajes((m) => [...m, { rol: "asistente", texto: data.texto, propuestas: data.propuestas }]);
    } catch {
      setError("No hubo conexión con el servidor.");
    } finally {
      setEnviando(false);
    }
  }

  const sugerencias = compacto ? SUGERENCIAS.slice(0, 3) : SUGERENCIAS;

  return (
    <div className="flex flex-col gap-3 h-full min-h-0">
      {mensajes.length > 0 && (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => {
              setMensajes([]);
              setError(null);
            }}
            className="px-3 py-1.5 text-xs font-semibold rounded-xl border border-border text-foreground hover:bg-foreground/5"
          >
            Nueva conversación
          </button>
        </div>
      )}

      <div
        className={`flex-1 min-h-0 overflow-y-auto flex flex-col gap-3 ${
          compacto ? "" : "glass rounded-2xl border border-border p-4"
        }`}
        aria-live="polite"
      >
        {mensajes.length === 0 && (
          <div className="m-auto flex flex-col items-center gap-3 text-center">
            <p className="text-sm text-muted">{compacto ? "Pregúntame lo que necesites. Por ejemplo:" : "Prueba con una de estas:"}</p>
            <div className={compacto ? "flex flex-col gap-2 w-full" : "flex flex-wrap justify-center gap-2"}>
              {sugerencias.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => enviar(s)}
                  className="px-3 py-2 text-xs rounded-xl border border-border hover:bg-foreground/5 text-left"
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
              className={
                m.rol === "usuario"
                  ? "rounded-2xl px-4 py-2 text-sm bg-foreground text-background whitespace-pre-wrap"
                  : "rounded-2xl px-4 py-2 text-sm border border-border whitespace-pre-wrap"
              }
            >
              {m.texto}
            </div>
            {m.propuestas && m.propuestas.length > 0 && (
              <p className="text-[11px] text-muted mt-1">
                {m.propuestas.length === 1 ? "1 tarea quedó" : `${m.propuestas.length} tareas quedaron`} en{" "}
                <Link href="/aprobaciones" className="underline">
                  Aprobaciones
                </Link>
                .
              </p>
            )}
          </div>
        ))}

        {enviando && <p className="self-start text-xs text-muted">Consultando…</p>}
        {error && (
          <p role="alert" className="self-start text-xs text-red-500">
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
        className="flex gap-2"
      >
        <label htmlFor={idCampo} className="sr-only">
          Pregunta
        </label>
        <textarea
          id={idCampo}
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
          maxLength={8000}
          placeholder={compacto ? "Escribe y presiona Enter" : "Escribe tu pregunta. Enter envía, Shift+Enter hace salto de línea."}
          className="flex-1 px-3 py-2 text-sm rounded-xl glass border border-border text-foreground focus:outline-none focus:ring-2 focus:ring-foreground/20 resize-none"
        />
        <button
          type="submit"
          disabled={enviando || !texto.trim()}
          className="px-4 py-2 text-xs font-semibold rounded-xl bg-foreground text-background hover:opacity-90 disabled:opacity-50 self-end"
        >
          Enviar
        </button>
      </form>
    </div>
  );
}
