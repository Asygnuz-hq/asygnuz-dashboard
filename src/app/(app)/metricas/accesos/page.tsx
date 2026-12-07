"use client";

import { useEffect, useState } from "react";
import { PageHeader } from "@/components/PageHeader";

type Modulo = { clave: string; nombre: string };
type Persona = { id: string; nombre: string | null; correo: string | null; rol: string; modulos: string[] | null };
type Datos = { yo: string; modulos: Modulo[]; personas: Persona[] };

const botonPrincipal =
  "px-3 py-1.5 text-xs font-semibold rounded-xl bg-foreground text-background hover:opacity-90 disabled:opacity-50";

function FilaPersona({ persona, modulos, esYo }: { persona: Persona; modulos: Modulo[]; esYo: boolean }) {
  const [todos, setTodos] = useState(persona.modulos === null);
  const [elegidos, setElegidos] = useState<string[]>(persona.modulos ?? modulos.map((m) => m.clave));
  const [guardando, setGuardando] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);

  async function guardar() {
    setGuardando(true);
    setAviso(null);
    try {
      const res = await fetch(`/api/accesos/${persona.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ modulos: todos ? null : elegidos }),
      });
      const data = await res.json().catch(() => ({}));
      setAviso(res.ok ? "Guardado. Lo verá al recargar la página." : (data.error ?? "No se pudo guardar."));
    } catch {
      setAviso("No hubo conexión con el servidor.");
    } finally {
      setGuardando(false);
    }
  }

  return (
    <div className="rounded-xl border border-border px-4 py-3 flex flex-col gap-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-sm">
          <span className="font-semibold">{persona.nombre && !persona.nombre.includes("@") ? persona.nombre : persona.correo}</span>
          {persona.correo && persona.nombre && !persona.nombre.includes("@") && (
            <span className="text-muted"> · {persona.correo}</span>
          )}
          <span className="text-muted"> · {persona.rol}</span>
        </p>
        {esYo && <span className="text-xs text-muted">Eres tú: tus accesos los cambia otro admin.</span>}
      </div>

      <fieldset disabled={esYo || guardando} className="flex flex-col gap-2">
        <legend className="sr-only">Módulos de {persona.correo ?? persona.nombre}</legend>
        <label className="flex items-center gap-2 text-xs">
          <input type="checkbox" checked={todos} onChange={(e) => setTodos(e.target.checked)} />
          Todos los módulos de la organización
        </label>
        {!todos && (
          <div className="flex flex-wrap gap-x-4 gap-y-2 pl-5">
            {modulos.map((m) => (
              <label key={m.clave} className="flex items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={elegidos.includes(m.clave)}
                  onChange={(e) =>
                    setElegidos((actual) =>
                      e.target.checked ? [...actual, m.clave] : actual.filter((c) => c !== m.clave)
                    )
                  }
                />
                {m.nombre}
              </label>
            ))}
          </div>
        )}
      </fieldset>

      {!esYo && (
        <div className="flex items-center gap-3">
          <button type="button" onClick={guardar} disabled={guardando} className={botonPrincipal}>
            {guardando ? "Guardando…" : "Guardar"}
          </button>
          {aviso && (
            <span role="status" className="text-xs text-muted">
              {aviso}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

export default function AccesosPage() {
  const [datos, setDatos] = useState<Datos | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let activo = true;
    async function pedir() {
      try {
        const res = await fetch("/api/accesos", { cache: "no-store" });
        const data = await res.json().catch(() => ({}));
        if (!activo) return;
        if (!res.ok) {
          setError(data.error ?? "No se pudieron cargar los accesos.");
          return;
        }
        setDatos(data);
      } catch {
        if (activo) setError("No hubo conexión con el servidor.");
      }
    }
    pedir();
    return () => {
      activo = false;
    };
  }, []);

  return (
    <div className="flex flex-col gap-6 max-w-4xl mx-auto">
      <PageHeader
        title="Accesos al dashboard"
        subtitle="Qué módulos ve cada persona de tu organización. Sin un módulo, tampoco puede leer sus datos."
      />
      {error && (
        <p role="alert" className="text-sm text-red-500">
          {error}
        </p>
      )}
      {!datos && !error && <p className="text-sm text-muted">Cargando…</p>}
      {datos && (
        <section className="glass rounded-2xl border border-border p-5 flex flex-col gap-3">
          {datos.personas.map((p) => (
            <FilaPersona key={p.id} persona={p} modulos={datos.modulos} esYo={p.id === datos.yo} />
          ))}
        </section>
      )}
    </div>
  );
}
