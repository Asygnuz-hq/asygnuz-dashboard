"use client";

import { useState } from "react";
import type { Opcion, Prioridad, Propuesta } from "@/lib/propuestas/tipos";

const PRIORIDADES: { valor: Prioridad; etiqueta: string }[] = [
  { valor: "no-priority", etiqueta: "Sin prioridad" },
  { valor: "low", etiqueta: "Baja" },
  { valor: "medium", etiqueta: "Media" },
  { valor: "high", etiqueta: "Alta" },
  { valor: "urgent", etiqueta: "Urgente" },
];

const campo =
  "w-full px-3 py-2 text-sm rounded-xl glass border border-border text-foreground focus:outline-none focus:ring-2 focus:ring-foreground/20";
const etiqueta = "text-[11px] font-semibold uppercase tracking-wide text-muted";

// De dónde salió la propuesta.
const ORIGEN: Record<Propuesta["origen"], string> = {
  reunion: "De la reunión",
  chat: "Asistente del dashboard",
  whatsapp: "WhatsApp",
  portal: "Portal del cliente",
};

// "14 dic 2026, 3:45 p. m." en hora de Colombia.
const fechaHora = new Intl.DateTimeFormat("es-CO", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZone: "America/Bogota",
});

// Cuándo entró, desde dónde y quién la pidió. Las de WhatsApp sin grupo
// vienen de un chat 1 a 1; las viejas no guardaban ni grupo ni persona.
function Procedencia({ p }: { p: Propuesta }) {
  const creada = new Date(p.creado_en);
  const donde =
    p.origen === "whatsapp"
      ? p.grupo
        ? `WhatsApp · grupo «${p.grupo}»`
        : p.solicitante
          ? "WhatsApp · chat directo"
          : "WhatsApp"
      : // Portal: «Portal de <cliente>». Asistente: «Claude (MCP)» si vino por el conector.
        p.grupo || ORIGEN[p.origen];
  return (
    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
      <span title="Cuándo se creó la solicitud">
        {Number.isNaN(creada.getTime()) ? "Sin fecha" : fechaHora.format(creada)}
      </span>
      <span aria-hidden>·</span>
      <span>{donde}</span>
      {p.solicitante && (
        <>
          <span aria-hidden>·</span>
          <span>
            Pidió: <span className="font-semibold text-foreground">{p.solicitante}</span>
          </span>
        </>
      )}
    </p>
  );
}

export function TarjetaPropuesta({
  propuesta,
  proyectos,
  personas,
  kaneoDisponible,
  onDecidida,
}: {
  propuesta: Propuesta;
  proyectos: Opcion[];
  personas: Opcion[];
  kaneoDisponible: boolean;
  onDecidida: (id: string, mensaje: string) => void;
}) {
  const [titulo, setTitulo] = useState(propuesta.titulo);
  const [descripcion, setDescripcion] = useState(propuesta.descripcion);
  const [proyecto, setProyecto] = useState(propuesta.kaneo_project_id ?? "");
  const [persona, setPersona] = useState(propuesta.kaneo_user_id ?? "");
  const [fecha, setFecha] = useState(propuesta.fecha_limite ?? "");
  const [prioridad, setPrioridad] = useState<Prioridad>(propuesta.prioridad);
  const [descartando, setDescartando] = useState(false);
  const [motivo, setMotivo] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(propuesta.error);

  async function enviar(accion: "aprobar" | "descartar") {
    setEnviando(true);
    setError(null);
    try {
      const body =
        accion === "aprobar"
          ? {
              titulo,
              descripcion,
              kaneo_project_id: proyecto,
              kaneo_user_id: persona || null,
              fecha_limite: fecha || null,
              prioridad,
            }
          : { motivo: motivo || null };
      const res = await fetch(`/api/propuestas/${propuesta.id}/${accion}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "No se pudo completar la acción.");
        return;
      }
      onDecidida(
        propuesta.id,
        accion === "aprobar"
          ? `Tarea${data.numero ? ` #${data.numero}` : ""} creada en Kaneo: ${titulo}`
          : `Propuesta descartada: ${titulo}`
      );
    } catch {
      setError("No hubo conexión con el servidor.");
    } finally {
      setEnviando(false);
    }
  }

  const sinProyecto = !proyecto;
  const id = (nombre: string) => `${nombre}-${propuesta.id}`;

  return (
    <article className="rounded-2xl border border-border p-4 flex flex-col gap-3">
      <Procedencia p={propuesta} />
      <div className="flex flex-col gap-1">
        <label htmlFor={id("titulo")} className={etiqueta}>
          Tarea
        </label>
        <input
          id={id("titulo")}
          value={titulo}
          onChange={(e) => setTitulo(e.target.value)}
          maxLength={200}
          className={`${campo} font-semibold`}
        />
      </div>

      <div className="flex flex-col gap-1">
        <label htmlFor={id("descripcion")} className={etiqueta}>
          Descripción
        </label>
        <textarea
          id={id("descripcion")}
          value={descripcion}
          onChange={(e) => setDescripcion(e.target.value)}
          rows={3}
          className={campo}
        />
      </div>

      {propuesta.cita && (
        <blockquote className="text-xs text-muted italic border-l-2 border-border pl-3">
          “{propuesta.cita}”
        </blockquote>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="flex flex-col gap-1">
          <label htmlFor={id("proyecto")} className={etiqueta}>
            Proyecto
          </label>
          <select
            id={id("proyecto")}
            value={proyecto}
            onChange={(e) => setProyecto(e.target.value)}
            className={campo}
          >
            <option value="">Elige el proyecto</option>
            {proyectos.map((p) => (
              <option key={p.id} value={p.id}>
                {p.nombre}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={id("persona")} className={etiqueta}>
            Responsable
          </label>
          <select
            id={id("persona")}
            value={persona}
            onChange={(e) => setPersona(e.target.value)}
            className={campo}
          >
            <option value="">Sin asignar</option>
            {personas.map((p) => (
              <option key={p.id} value={p.id}>
                {p.nombre}
              </option>
            ))}
          </select>
          {!persona && propuesta.responsable_mencionado && (
            <p className="text-[11px] text-muted">En la reunión se mencionó a {propuesta.responsable_mencionado}.</p>
          )}
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={id("fecha")} className={etiqueta}>
            Fecha límite
          </label>
          <input
            id={id("fecha")}
            type="date"
            value={fecha}
            onChange={(e) => setFecha(e.target.value)}
            className={campo}
          />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={id("prioridad")} className={etiqueta}>
            Prioridad
          </label>
          <select
            id={id("prioridad")}
            value={prioridad}
            onChange={(e) => setPrioridad(e.target.value as Prioridad)}
            className={campo}
          >
            {PRIORIDADES.map((p) => (
              <option key={p.valor} value={p.valor}>
                {p.etiqueta}
              </option>
            ))}
          </select>
        </div>
      </div>

      {error && (
        <p role="alert" className="text-xs text-red-500">
          {error}
        </p>
      )}

      {descartando ? (
        <div className="flex flex-col sm:flex-row gap-2">
          <label htmlFor={id("motivo")} className="sr-only">
            Motivo para descartar
          </label>
          <input
            id={id("motivo")}
            value={motivo}
            onChange={(e) => setMotivo(e.target.value)}
            placeholder="¿Por qué no va? (ayuda a ajustar el agente)"
            maxLength={500}
            className={campo}
            autoFocus
          />
          <div className="flex gap-2 shrink-0">
            <button
              type="button"
              disabled={enviando}
              onClick={() => enviar("descartar")}
              className="px-4 py-2 text-xs font-semibold rounded-xl bg-foreground text-background hover:opacity-90 disabled:opacity-50"
            >
              Descartar
            </button>
            <button
              type="button"
              disabled={enviando}
              onClick={() => setDescartando(false)}
              className="px-4 py-2 text-xs font-semibold rounded-xl border border-border text-foreground hover:bg-foreground/5"
            >
              Cancelar
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={enviando || sinProyecto || !titulo.trim() || !kaneoDisponible}
            onClick={() => enviar("aprobar")}
            className="px-4 py-2 text-xs font-semibold rounded-xl bg-foreground text-background hover:opacity-90 disabled:opacity-50"
          >
            {enviando ? "Creando…" : "Aprobar y crear en Kaneo"}
          </button>
          <button
            type="button"
            disabled={enviando}
            onClick={() => setDescartando(true)}
            className="px-4 py-2 text-xs font-semibold rounded-xl border border-border text-foreground hover:bg-foreground/5"
          >
            Descartar
          </button>
          {sinProyecto && <span className="text-[11px] text-muted">Elige el proyecto para poder aprobar.</span>}
        </div>
      )}
    </article>
  );
}
