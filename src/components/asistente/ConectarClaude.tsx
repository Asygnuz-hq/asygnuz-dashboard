"use client";

import { useCallback, useState } from "react";

type Conexion = {
  id: string;
  nombre: string;
  prefijo: string;
  rol: "admin" | "pm" | "equipo";
  creado_en: string;
  expira_en: string;
  ultimo_uso_en: string | null;
  revocado_en: string | null;
};

const fecha = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleDateString("es-CO", { day: "numeric", month: "short", year: "numeric", timeZone: "America/Bogota" })
    : "nunca";

const boton =
  "px-3 py-1.5 text-xs font-semibold rounded-xl border border-border text-foreground hover:bg-foreground/5 disabled:opacity-50";

// Conectar Claude (Claude Code u otro cliente MCP) con las herramientas del
// asistente. El token se muestra una sola vez, junto con el comando listo.
export function ConectarClaude() {
  const [conexiones, setConexiones] = useState<Conexion[] | null>(null);
  // Hora de la última carga: con ella se marca qué conexiones ya vencieron.
  const [ahora, setAhora] = useState(0);
  const [nombre, setNombre] = useState("Claude Code del Mac");
  const [comando, setComando] = useState<string | null>(null);
  const [copiado, setCopiado] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const cargar = useCallback(async () => {
    const res = await fetch("/api/asistente/conexiones", { cache: "no-store" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(data.error ?? "No se pudieron cargar las conexiones.");
      return;
    }
    setError(null);
    setAhora(Date.now());
    setConexiones(data.conexiones);
  }, []);

  async function crear(e: React.FormEvent) {
    e.preventDefault();
    setOcupado(true);
    setError(null);
    try {
      const res = await fetch("/api/asistente/conexiones", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ nombre }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "No se pudo crear la conexión.");
        return;
      }
      setComando(data.comando);
      setCopiado(false);
      setConexiones((prev) => [data.conexion, ...(prev ?? [])]);
    } finally {
      setOcupado(false);
    }
  }

  async function revocar(c: Conexion) {
    if (!confirm(`¿Revocar "${c.nombre}"? Claude deja de tener acceso con ese token.`)) return;
    const res = await fetch(`/api/asistente/conexiones/${c.id}`, { method: "DELETE" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(data.error ?? "No se pudo revocar.");
      return;
    }
    setConexiones((prev) => (prev ?? []).map((x) => (x.id === c.id ? { ...x, revocado_en: new Date().toISOString() } : x)));
  }

  return (
    <details
      className="glass rounded-2xl border border-border px-4 py-3 text-sm"
      onToggle={(e) => {
        if ((e.target as HTMLDetailsElement).open && conexiones === null) cargar();
      }}
    >
      <summary className="cursor-pointer text-xs font-semibold">Conectar con Claude (MCP)</summary>
      <div className="mt-3 flex flex-col gap-3">
        <p className="text-xs text-muted">
          Claude lee lo mismo que tú ves en el dashboard: Kaneo, aprobaciones, reuniones y parrilla, y según tus permisos
          finanzas, nómina, CRM, portales, bandeja de Instagram y pauta. No crea ni cambia nada: las tareas que proponga
          quedan en Aprobaciones hasta que las apruebes.
        </p>

        <form onSubmit={crear} className="flex flex-col sm:flex-row gap-2">
          <label htmlFor="mcp-nombre" className="sr-only">
            Nombre de la conexión
          </label>
          <input
            id="mcp-nombre"
            value={nombre}
            onChange={(e) => setNombre(e.target.value)}
            maxLength={60}
            placeholder="Ej.: Claude Code del Mac"
            className="flex-1 px-3 py-1.5 text-xs rounded-xl glass border border-border text-foreground focus:outline-none focus:ring-2 focus:ring-foreground/20"
          />
          <button type="submit" disabled={ocupado || !nombre.trim()} className={boton}>
            {ocupado ? "Creando…" : "Crear conexión"}
          </button>
        </form>

        {comando && (
          <div className="flex flex-col gap-1.5 rounded-xl border border-border p-3">
            <p className="text-xs font-semibold">Pega esto en la terminal. Se muestra una sola vez:</p>
            <code className="block whitespace-pre-wrap break-all rounded-lg bg-foreground/5 px-2.5 py-2 text-[11px]">
              {comando}
            </code>
            <div className="flex items-center gap-2">
              <button
                type="button"
                className={boton}
                onClick={async () => {
                  await navigator.clipboard.writeText(comando);
                  setCopiado(true);
                }}
              >
                {copiado ? "Copiado" : "Copiar comando"}
              </button>
              <span className="text-[11px] text-muted">Después, reinicia Claude Code y escribe /mcp para verlo conectado.</span>
            </div>
          </div>
        )}

        {error && (
          <p role="alert" className="text-xs text-red-500">
            {error}
          </p>
        )}

        {conexiones && conexiones.length > 0 && (
          <ul className="flex flex-col gap-1.5">
            {conexiones.map((c) => {
              const vencida = !c.revocado_en && ahora > 0 && Date.parse(c.expira_en) <= ahora;
              const activa = !c.revocado_en && !vencida;
              return (
                <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border px-3 py-2">
                  <div className="flex flex-col">
                    <span className={`text-xs font-semibold ${activa ? "" : "text-muted line-through"}`}>{c.nombre}</span>
                    <span className="text-[11px] text-muted">
                      {c.prefijo} · último uso: {fecha(c.ultimo_uso_en)} ·{" "}
                      {c.revocado_en ? `revocada el ${fecha(c.revocado_en)}` : vencida ? "vencida" : `vence el ${fecha(c.expira_en)}`}
                    </span>
                  </div>
                  {activa && (
                    <button type="button" onClick={() => revocar(c)} className={boton}>
                      Revocar
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </details>
  );
}
