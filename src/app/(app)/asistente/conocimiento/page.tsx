"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { PageHeader } from "@/components/PageHeader";

type Para = "equipo" | "clientes" | "todos";
type Entrada = { id: string; titulo: string; contenido: string; para: Para; activo: boolean; orden: number };
type Borrador = Omit<Entrada, "id">;

const PARA_LABEL: Record<Para, string> = {
  equipo: "Solo el equipo",
  clientes: "Solo clientes (portal y grupos)",
  todos: "Equipo y clientes",
};

const campo =
  "w-full px-3 py-2 text-sm rounded-xl glass border border-border text-foreground focus:outline-none focus:ring-2 focus:ring-foreground/20";
const botonPrincipal =
  "px-3 py-1.5 text-xs font-semibold rounded-xl bg-foreground text-background hover:opacity-90 disabled:opacity-50";
const botonSecundario = "px-3 py-1.5 text-xs font-semibold rounded-xl border border-border hover:bg-foreground/5";

async function api(url: string, opts?: RequestInit) {
  const res = await fetch(url, {
    ...opts,
    headers: opts?.body ? { "Content-Type": "application/json" } : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Error ${res.status}`);
  return data;
}

function Formulario({
  inicial,
  textoBoton,
  onGuardar,
  onBorrar,
}: {
  inicial: Borrador;
  textoBoton: string;
  onGuardar: (b: Borrador) => Promise<void>;
  onBorrar?: () => Promise<void>;
}) {
  const [b, setB] = useState(inicial);
  const [guardando, setGuardando] = useState(false);
  const [confirmarBorrado, setConfirmarBorrado] = useState(false);
  const cambiado = JSON.stringify(b) !== JSON.stringify(inicial);

  async function guardar() {
    setGuardando(true);
    try {
      await onGuardar(b);
    } finally {
      setGuardando(false);
    }
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void guardar();
      }}
      className={`glass rounded-2xl border border-border p-4 flex flex-col gap-3 ${b.activo ? "" : "opacity-60"}`}
    >
      <div className="flex flex-col sm:flex-row gap-2">
        <label className="flex-1 flex flex-col gap-1 text-xs text-muted">
          Tema
          <input
            value={b.titulo}
            onChange={(e) => setB({ ...b, titulo: e.target.value })}
            maxLength={120}
            required
            placeholder="Ej: Equipo y roles"
            className={campo}
          />
        </label>
        <label className="sm:w-64 flex flex-col gap-1 text-xs text-muted">
          Lo sabe
          <select value={b.para} onChange={(e) => setB({ ...b, para: e.target.value as Para })} className={campo}>
            {(Object.keys(PARA_LABEL) as Para[]).map((p) => (
              <option key={p} value={p}>
                {PARA_LABEL[p]}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="flex flex-col gap-1 text-xs text-muted">
        Contenido
        <textarea
          value={b.contenido}
          onChange={(e) => setB({ ...b, contenido: e.target.value })}
          rows={6}
          maxLength={6000}
          required
          placeholder="Escribe como si le explicaras a alguien nuevo en el equipo."
          className={`${campo} resize-y`}
        />
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1.5 text-xs text-muted">
          <input type="checkbox" checked={b.activo} onChange={(e) => setB({ ...b, activo: e.target.checked })} className="h-4 w-4" />
          Activo
        </label>
        <span className="text-[11px] text-muted">{b.contenido.length} / 6000</span>
        <div className="ml-auto flex gap-2">
          {onBorrar &&
            (confirmarBorrado ? (
              <>
                <button type="button" onClick={() => setConfirmarBorrado(false)} className={botonSecundario}>
                  Cancelar
                </button>
                <button type="button" onClick={() => void onBorrar()} className={`${botonSecundario} text-danger`}>
                  Sí, borrar
                </button>
              </>
            ) : (
              <button type="button" onClick={() => setConfirmarBorrado(true)} className={`${botonSecundario} text-danger`}>
                Borrar
              </button>
            ))}
          <button type="submit" disabled={guardando || !cambiado} className={botonPrincipal}>
            {guardando ? "Guardando…" : textoBoton}
          </button>
        </div>
      </div>
    </form>
  );
}

const VACIO: Borrador = { titulo: "", contenido: "", para: "equipo", activo: true, orden: 100 };

export default function ConocimientoAsistentePage() {
  const [entradas, setEntradas] = useState<Entrada[] | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [nueva, setNueva] = useState(0);

  useEffect(() => {
    api("/api/asistente/conocimiento")
      .then((d) => setEntradas(d.entradas))
      .catch((err) => {
        setAviso(err instanceof Error ? err.message : "No se pudo cargar.");
        setEntradas([]);
      });
  }, []);

  async function crear(b: Borrador) {
    setAviso(null);
    try {
      const d = await api("/api/asistente/conocimiento", { method: "POST", body: JSON.stringify(b) });
      setEntradas((prev) => [...(prev ?? []), d.entrada]);
      setNueva((n) => n + 1);
      setAviso("Agregado. El asistente lo usa en máximo 5 minutos.");
    } catch (err) {
      setAviso(err instanceof Error ? err.message : "No se pudo guardar.");
    }
  }

  async function editar(id: string, b: Borrador) {
    setAviso(null);
    try {
      const d = await api(`/api/asistente/conocimiento/${id}`, { method: "PUT", body: JSON.stringify(b) });
      setEntradas((prev) => (prev ?? []).map((e) => (e.id === id ? d.entrada : e)));
      setAviso("Guardado. El asistente lo usa en máximo 5 minutos.");
    } catch (err) {
      setAviso(err instanceof Error ? err.message : "No se pudo guardar.");
    }
  }

  async function borrar(id: string) {
    setAviso(null);
    try {
      await api(`/api/asistente/conocimiento/${id}`, { method: "DELETE" });
      setEntradas((prev) => (prev ?? []).filter((e) => e.id !== id));
    } catch (err) {
      setAviso(err instanceof Error ? err.message : "No se pudo borrar.");
    }
  }

  return (
    <div className="flex flex-col gap-4 max-w-3xl mx-auto">
      <PageHeader
        title="Contexto del asistente"
        subtitle="Lo que escribas aquí lo sabe el asistente en el dashboard, en WhatsApp y, si lo marcas para clientes, en los portales. Los datos del día (tareas, pauta, reuniones) los consulta solo."
      />
      <Link href="/asistente" className="text-xs text-muted underline self-start">
        ← Volver al asistente
      </Link>

      {aviso && (
        <p role="status" className="text-xs text-muted">
          {aviso}
        </p>
      )}

      {entradas === null ? (
        <div className="skeleton h-40 rounded-2xl" />
      ) : (
        <>
          {entradas.map((e) => (
            <Formulario
              key={`${e.id}-${e.titulo}-${e.contenido.length}-${e.para}-${e.activo}`}
              inicial={{ titulo: e.titulo, contenido: e.contenido, para: e.para, activo: e.activo, orden: e.orden }}
              textoBoton="Guardar"
              onGuardar={(b) => editar(e.id, b)}
              onBorrar={() => borrar(e.id)}
            />
          ))}
          <h2 className="font-display text-base font-semibold mt-2">Agregar un tema</h2>
          <Formulario key={`nueva-${nueva}`} inicial={VACIO} textoBoton="Agregar" onGuardar={crear} />
        </>
      )}
    </div>
  );
}
