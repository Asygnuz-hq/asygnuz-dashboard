"use client";

import { useCallback, useEffect, useState } from "react";
import { PageHeader } from "@/components/PageHeader";
import { TarjetaPropuesta } from "@/components/aprobaciones/TarjetaPropuesta";
import type { Opcion, Propuesta, Reunion } from "@/lib/propuestas/tipos";

type Datos = {
  reuniones: Reunion[];
  propuestas: Propuesta[];
  proyectos: Opcion[];
  personas: Opcion[];
  kaneoError: string | null;
};

const ORIGEN: Record<Reunion["origen"], string> = {
  drive: "Drive",
  fathom: "Fathom",
  manual: "Pegada a mano",
  whatsapp: "Resumen de WhatsApp",
};

const campo =
  "w-full px-3 py-2 text-sm rounded-xl glass border border-border text-foreground focus:outline-none focus:ring-2 focus:ring-foreground/20";
const botonPrincipal =
  "px-4 py-2 text-xs font-semibold rounded-xl bg-foreground text-background hover:opacity-90 disabled:opacity-50";
const botonSecundario =
  "px-4 py-2 text-xs font-semibold rounded-xl border border-border text-foreground hover:bg-foreground/5 disabled:opacity-50";

function ActaReunion({ reunion }: { reunion: Reunion }) {
  const acta = reunion.acta;
  if (!acta) return null;
  return (
    <details className="text-sm">
      <summary className="cursor-pointer text-xs font-semibold text-muted">Ver acta</summary>
      <div className="mt-3 flex flex-col gap-3">
        <p className="whitespace-pre-line">{acta.resumen}</p>
        {acta.decisiones.length > 0 && (
          <div>
            <h4 className="text-xs font-semibold text-muted mb-1">Decisiones</h4>
            <ul className="list-disc pl-5 flex flex-col gap-1">
              {acta.decisiones.map((d, i) => (
                <li key={i}>{d}</li>
              ))}
            </ul>
          </div>
        )}
        {acta.pendientes.length > 0 && (
          <div>
            <h4 className="text-xs font-semibold text-muted mb-1">Pendientes (no van a Kaneo)</h4>
            <ul className="list-disc pl-5 flex flex-col gap-1">
              {acta.pendientes.map((p, i) => (
                <li key={i}>{p}</li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </details>
  );
}

function FormTranscripcion({ onEnviada }: { onEnviada: () => void }) {
  const [titulo, setTitulo] = useState("");
  const [fecha, setFecha] = useState(() => new Date().toLocaleDateString("en-CA"));
  const [transcripcion, setTranscripcion] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function enviar(e: React.FormEvent) {
    e.preventDefault();
    setEnviando(true);
    setError(null);
    try {
      const res = await fetch("/api/reuniones", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ titulo, fecha: fecha || null, transcripcion }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "No se pudo enviar la transcripción.");
        return;
      }
      setTitulo("");
      setTranscripcion("");
      onEnviada();
    } catch {
      setError("No hubo conexión con el servidor.");
    } finally {
      setEnviando(false);
    }
  }

  return (
    <form onSubmit={enviar} className="glass rounded-2xl border border-border p-5 flex flex-col gap-3">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="sm:col-span-2 flex flex-col gap-1">
          <label htmlFor="reunion-titulo" className="text-xs font-semibold text-muted">
            Título de la reunión
          </label>
          <input
            id="reunion-titulo"
            value={titulo}
            onChange={(e) => setTitulo(e.target.value)}
            required
            maxLength={300}
            placeholder="Ej.: Seguimiento mensual con la Dra. Ingrid"
            className={campo}
          />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="reunion-fecha" className="text-xs font-semibold text-muted">
            Fecha
          </label>
          <input
            id="reunion-fecha"
            type="date"
            value={fecha}
            onChange={(e) => setFecha(e.target.value)}
            className={campo}
          />
        </div>
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor="reunion-transcripcion" className="text-xs font-semibold text-muted">
          Transcripción
        </label>
        <textarea
          id="reunion-transcripcion"
          value={transcripcion}
          onChange={(e) => setTranscripcion(e.target.value)}
          required
          minLength={200}
          rows={8}
          placeholder="Pega aquí la transcripción completa (de Fathom, Meet o donde quedó)."
          className={campo}
        />
      </div>
      {error && (
        <p role="alert" className="text-xs text-red-500">
          {error}
        </p>
      )}
      <div>
        <button type="submit" disabled={enviando} className={botonPrincipal}>
          {enviando ? "Enviando…" : "Procesar con Claude"}
        </button>
      </div>
    </form>
  );
}

export default function AprobacionesPage() {
  const [datos, setDatos] = useState<Datos | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [mostrarForm, setMostrarForm] = useState(false);

  // Cada cambio de versión vuelve a pedir la bandeja al servidor.
  const [version, setVersion] = useState(0);
  const cargar = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    let activo = true;
    async function pedir() {
      try {
        const res = await fetch("/api/propuestas", { cache: "no-store" });
        const data = await res.json().catch(() => ({}));
        if (!activo) return;
        if (!res.ok) {
          setError(data.error ?? "No se pudo cargar la bandeja.");
          return;
        }
        setError(null);
        setDatos(data);
      } catch {
        if (activo) setError("No hubo conexión con el servidor.");
      }
    }
    pedir();
    return () => {
      activo = false;
    };
  }, [version]);

  // Mientras Claude procesa una reunión, se refresca sola cada 10 s.
  const enProceso = datos?.reuniones.some((r) => r.estado === "recibida" || r.estado === "procesando") ?? false;
  useEffect(() => {
    if (!enProceso) return;
    const t = setInterval(cargar, 10_000);
    return () => clearInterval(t);
  }, [enProceso, cargar]);

  async function reprocesar(id: string) {
    const res = await fetch(`/api/reuniones/${id}/reprocesar`, { method: "POST" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) setAviso(data.error ?? "No se pudo reprocesar.");
    cargar();
  }

  function quitarPropuesta(id: string, mensaje: string) {
    setAviso(mensaje);
    setDatos((d) => (d ? { ...d, propuestas: d.propuestas.filter((p) => p.id !== id) } : d));
  }

  const propuestasDe = (reunionId: string | null) =>
    datos?.propuestas.filter((p) => p.reunion_id === reunionId) ?? [];

  const porRevisar =
    datos?.reuniones.filter((r) => r.estado !== "lista" || propuestasDe(r.id).length > 0) ?? [];
  const historial = datos?.reuniones.filter((r) => r.estado === "lista" && propuestasDe(r.id).length === 0) ?? [];
  const sueltas = propuestasDe(null);

  return (
    <div className="flex flex-col gap-6 max-w-5xl mx-auto">
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
        <PageHeader
          title="Aprobaciones"
          subtitle="Lo que proponen los agentes. Nada llega a Kaneo sin tu aprobación."
        />
        <button type="button" onClick={() => setMostrarForm((v) => !v)} className={botonSecundario}>
          {mostrarForm ? "Cerrar" : "Pegar transcripción"}
        </button>
      </div>

      {mostrarForm && (
        <FormTranscripcion
          onEnviada={() => {
            setMostrarForm(false);
            setAviso("Reunión recibida. Claude la está procesando; aparecerá aquí en uno o dos minutos.");
            cargar();
          }}
        />
      )}

      {aviso && (
        <div role="status" className="glass rounded-xl border border-border px-4 py-3 text-sm flex justify-between gap-4">
          <span>{aviso}</span>
          <button type="button" onClick={() => setAviso(null)} className="text-xs text-muted hover:text-foreground">
            Cerrar
          </button>
        </div>
      )}

      {error && (
        <p role="alert" className="text-sm text-red-500">
          {error}
        </p>
      )}

      {datos?.kaneoError && (
        <p role="alert" className="text-sm text-red-500">
          {datos.kaneoError}
        </p>
      )}

      {!datos && !error && <p className="text-sm text-muted">Cargando…</p>}

      {datos && porRevisar.length === 0 && sueltas.length === 0 && (
        <div className="glass rounded-2xl border border-border p-8 text-center">
          <p className="text-sm font-semibold">No hay nada por aprobar.</p>
          <p className="text-xs text-muted mt-1">
            Las reuniones nuevas aparecen aquí cuando n8n las envía, o pega una transcripción.
          </p>
        </div>
      )}

      {porRevisar.map((r) => {
        const propuestas = propuestasDe(r.id);
        return (
          <section key={r.id} className="glass rounded-2xl border border-border p-5 flex flex-col gap-4">
            <header className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
              <div>
                <h2 className="font-display text-lg font-semibold">{r.titulo}</h2>
                <p className="text-xs text-muted">
                  {[r.fecha, ORIGEN[r.origen], r.acta?.cliente].filter(Boolean).join(" · ")}
                  {r.enlace && (
                    <>
                      {" · "}
                      <a href={r.enlace} target="_blank" rel="noopener noreferrer" className="underline">
                        Grabación
                      </a>
                    </>
                  )}
                </p>
              </div>
              {(r.estado === "recibida" || r.estado === "procesando") && (
                <span className="text-xs text-muted">Claude está procesando…</span>
              )}
              {r.estado === "error" && (
                <div className="flex items-center gap-2">
                  <span className="text-xs text-red-500">{r.error ?? "Falló el proceso."}</span>
                  <button type="button" onClick={() => reprocesar(r.id)} className={botonSecundario}>
                    Reprocesar
                  </button>
                </div>
              )}
            </header>

            <ActaReunion reunion={r} />

            {r.estado === "lista" && propuestas.length > 0 && (
              <div className="flex flex-col gap-3">
                <h3 className="text-xs font-semibold text-muted">
                  {propuestas.length === 1 ? "1 tarea propuesta" : `${propuestas.length} tareas propuestas`}
                </h3>
                {propuestas.map((p) => (
                  <TarjetaPropuesta
                    key={p.id}
                    propuesta={p}
                    proyectos={datos?.proyectos ?? []}
                    personas={datos?.personas ?? []}
                    kaneoDisponible={!datos?.kaneoError}
                    onDecidida={quitarPropuesta}
                  />
                ))}
              </div>
            )}
          </section>
        );
      })}

      {sueltas.length > 0 && (
        <section className="glass rounded-2xl border border-border p-5 flex flex-col gap-3">
          <h2 className="font-display text-lg font-semibold">Del asistente y pedidos de WhatsApp</h2>
          {sueltas.map((p) => (
            <TarjetaPropuesta
              key={p.id}
              propuesta={p}
              proyectos={datos?.proyectos ?? []}
              personas={datos?.personas ?? []}
              kaneoDisponible={!datos?.kaneoError}
              onDecidida={quitarPropuesta}
            />
          ))}
        </section>
      )}

      {historial.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="text-xs font-semibold text-muted">Reuniones ya revisadas</h2>
          {historial.map((r) => (
            <div key={r.id} className="rounded-xl border border-border px-4 py-3 flex flex-col gap-2">
              <p className="text-sm">
                <span className="font-semibold">{r.titulo}</span>
                <span className="text-muted"> · {[r.fecha, ORIGEN[r.origen]].filter(Boolean).join(" · ")}</span>
              </p>
              <ActaReunion reunion={r} />
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
