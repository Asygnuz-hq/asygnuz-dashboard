"use client";

import { useEffect, useState } from "react";
import { PageHeader } from "@/components/PageHeader";

type Rol = "admin" | "pm" | "equipo" | "cliente";
type Persona = {
  id: string;
  telefono: string;
  lid: string | null;
  nombre: string;
  rol: Rol;
  kaneo_user_id: string | null;
  bloqueado: boolean;
  limite_diario: number;
  // Solo rol cliente: a qué cliente (tenant) pertenece.
  tenant_cliente_id?: string | null;
};
type Grupo = {
  id: string;
  jid: string;
  nombre: string | null;
  tipo: "interno" | "cliente" | null;
  modo: "silencio" | "mencion" | "activo";
  cliente_nombre: string | null;
  meta_conexion_id: string | null;
  tenant_cliente_id: string | null;
  kaneo_project_id?: string | null;
  enfoque?: "general" | "marketing" | "software" | "direccion" | null;
  // Grupo interno: proyectos elegidos. Sin valor, todos los del enfoque.
  kaneo_proyectos?: Opcion[] | null;
  encargado_id?: string | null;
  grupo_aviso_id?: string | null;
};
type Desconocido = { id: string; esTelefono: boolean; nombre: string | null; mensajes: number };
type Opcion = { id: string; nombre: string };
type Datos = {
  configurado: boolean;
  personas: Persona[];
  grupos: Grupo[];
  desconocidos: Desconocido[];
  conexiones: { id: string; cliente_nombre: string }[];
  tenants: Opcion[];
  personasKaneo: Opcion[];
  proyectosKaneo?: Opcion[];
  proyectosPorPortal?: Record<string, string[]>;
  proyectosPorEnfoque?: { marketing: string[]; software: string[] };
};

const ROLES: { valor: Rol; etiqueta: string; ayuda: string }[] = [
  { valor: "admin", etiqueta: "Admin", ayuda: "Todo" },
  { valor: "pm", etiqueta: "PM", ayuda: "Todo menos la lista" },
  { valor: "equipo", etiqueta: "Equipo", ayuda: "Sin pauta ni plata" },
  { valor: "cliente", etiqueta: "Cliente", ayuda: "Solo sus datos" },
];

const MODOS = [
  { valor: "silencio", etiqueta: "Silencio: solo lee y resume" },
  { valor: "mencion", etiqueta: "Mención: responde si lo llaman" },
  { valor: "activo", etiqueta: "Activo: además publica la agenda de la mañana y el resumen del día" },
] as const;

const campo =
  "w-full px-3 py-2 text-sm rounded-xl glass border border-border text-foreground focus:outline-none focus:ring-2 focus:ring-foreground/20";
const etiqueta = "text-[11px] font-semibold uppercase tracking-wide text-muted";
const botonPrincipal =
  "px-4 py-2 text-xs font-semibold rounded-xl bg-foreground text-background hover:opacity-90 disabled:opacity-50";
const botonSecundario =
  "px-3 py-2 text-xs font-semibold rounded-xl border border-border text-foreground hover:bg-foreground/5 disabled:opacity-50";

async function pedir(url: string, method: string, body?: unknown) {
  const res = await fetch(url, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? "No se pudo guardar.");
  return data;
}

function FilaPersona({
  persona,
  personasKaneo,
  clientes,
  onCambio,
  onError,
}: {
  persona: Persona;
  personasKaneo: Opcion[];
  clientes: Opcion[];
  onCambio: (p: Persona | null) => void;
  onError: (m: string) => void;
}) {
  const [ocupado, setOcupado] = useState(false);
  const [confirmarBorrar, setConfirmarBorrar] = useState(false);

  async function guardar(cambios: Partial<Persona>) {
    setOcupado(true);
    try {
      const { persona: p } = await pedir(`/api/whatsapp/personas/${persona.id}`, "PATCH", cambios);
      onCambio(p);
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setOcupado(false);
    }
  }

  async function borrar() {
    setOcupado(true);
    try {
      await pedir(`/api/whatsapp/personas/${persona.id}`, "DELETE");
      onCambio(null);
    } catch (e) {
      onError((e as Error).message);
      setOcupado(false);
    }
  }

  const id = (n: string) => `${n}-${persona.id}`;
  return (
    <div className={`rounded-xl border border-border p-3 grid grid-cols-1 md:grid-cols-12 gap-2 items-end ${persona.bloqueado ? "opacity-60" : ""}`}>
      <div className="md:col-span-3">
        <p className="text-sm font-semibold">{persona.nombre}</p>
        <p className="text-xs text-muted">+{persona.telefono}{persona.lid ? ` · LID ${persona.lid}` : ""}</p>
        {persona.rol === "cliente" && (
          <p className={`text-xs font-semibold ${persona.tenant_cliente_id ? "text-foreground" : "text-amber-500"}`}>
            {persona.tenant_cliente_id
              ? `Cliente · ${clientes.find((c) => c.id === persona.tenant_cliente_id)?.nombre ?? "?"}`
              : "Elige a qué cliente pertenece"}
          </p>
        )}
      </div>
      <div className="md:col-span-2 flex flex-col gap-1">
        <label htmlFor={id("rol")} className={etiqueta}>Rol</label>
        <select id={id("rol")} value={persona.rol} disabled={ocupado} onChange={(e) => guardar({ rol: e.target.value as Rol })} className={campo}>
          {ROLES.map((r) => (
            <option key={r.valor} value={r.valor}>{r.etiqueta} · {r.ayuda}</option>
          ))}
        </select>
      </div>
      {persona.rol === "cliente" ? (
        <div className="md:col-span-3 flex flex-col gap-1">
          <label htmlFor={id("cliente")} className={etiqueta}>Cliente</label>
          <select
            id={id("cliente")}
            value={persona.tenant_cliente_id ?? ""}
            disabled={ocupado}
            onChange={(e) => guardar({ tenant_cliente_id: e.target.value || null })}
            className={campo}
          >
            <option value="">Sin asociar</option>
            {clientes.map((c) => (
              <option key={c.id} value={c.id}>{c.nombre}</option>
            ))}
          </select>
        </div>
      ) : (
        <div className="md:col-span-3 flex flex-col gap-1">
          <label htmlFor={id("kaneo")} className={etiqueta}>Usuario en Kaneo</label>
          <select
            id={id("kaneo")}
            value={persona.kaneo_user_id ?? ""}
            disabled={ocupado}
            onChange={(e) => guardar({ kaneo_user_id: e.target.value || null })}
            className={campo}
          >
            <option value="">Sin asociar</option>
            {personasKaneo.map((k) => (
              <option key={k.id} value={k.id}>{k.nombre}</option>
            ))}
          </select>
        </div>
      )}
      <div className="md:col-span-1 flex flex-col gap-1">
        <label htmlFor={id("limite")} className={etiqueta}>Límite/día</label>
        <input
          id={id("limite")}
          type="number"
          min={0}
          max={500}
          defaultValue={persona.limite_diario}
          disabled={ocupado}
          onBlur={(e) => {
            const v = Number(e.target.value);
            if (v !== persona.limite_diario) guardar({ limite_diario: v });
          }}
          className={campo}
        />
      </div>
      <div className="md:col-span-3 flex flex-wrap gap-2 md:justify-end">
        <button type="button" disabled={ocupado} onClick={() => guardar({ bloqueado: !persona.bloqueado })} className={botonSecundario}>
          {persona.bloqueado ? "Desbloquear" : "Bloquear"}
        </button>
        {confirmarBorrar ? (
          <>
            <button type="button" disabled={ocupado} onClick={borrar} className={botonPrincipal}>Sacar de la lista</button>
            <button type="button" disabled={ocupado} onClick={() => setConfirmarBorrar(false)} className={botonSecundario}>Cancelar</button>
          </>
        ) : (
          <button type="button" disabled={ocupado} onClick={() => setConfirmarBorrar(true)} className={botonSecundario}>Quitar</button>
        )}
      </div>
    </div>
  );
}

function FormPersona({
  inicial,
  personasKaneo,
  clientes,
  onCreada,
}: {
  inicial: { telefono: string; lid: string; nombre: string } | null;
  personasKaneo: Opcion[];
  clientes: Opcion[];
  onCreada: (p: Persona) => void;
}) {
  const [telefono, setTelefono] = useState(inicial?.telefono ?? "");
  const [lid, setLid] = useState(inicial?.lid ?? "");
  const [nombre, setNombre] = useState(inicial?.nombre ?? "");
  const [rol, setRol] = useState<Rol>("equipo");
  const [kaneo, setKaneo] = useState("");
  const [cliente, setCliente] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function enviar(e: React.FormEvent) {
    e.preventDefault();
    setEnviando(true);
    setError(null);
    try {
      const { persona } = await pedir("/api/whatsapp/personas", "POST", {
        telefono,
        lid: lid || null,
        nombre,
        rol,
        kaneo_user_id: rol === "cliente" ? null : kaneo || null,
        tenant_cliente_id: rol === "cliente" ? cliente || null : null,
      });
      onCreada(persona);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setEnviando(false);
    }
  }

  return (
    <form onSubmit={enviar} className="rounded-xl border border-border p-3 grid grid-cols-1 md:grid-cols-12 gap-2 items-end">
      <div className="md:col-span-3 flex flex-col gap-1">
        <label htmlFor="nueva-nombre" className={etiqueta}>Nombre</label>
        <input id="nueva-nombre" value={nombre} onChange={(e) => setNombre(e.target.value)} required maxLength={120} className={campo} />
      </div>
      <div className="md:col-span-2 flex flex-col gap-1">
        <label htmlFor="nueva-telefono" className={etiqueta}>Teléfono</label>
        <input id="nueva-telefono" value={telefono} onChange={(e) => setTelefono(e.target.value)} required placeholder="573001234567" inputMode="tel" className={campo} />
      </div>
      <div className="md:col-span-2 flex flex-col gap-1">
        <label htmlFor="nueva-lid" className={etiqueta}>LID (opcional)</label>
        <input id="nueva-lid" value={lid} onChange={(e) => setLid(e.target.value)} inputMode="numeric" className={campo} />
      </div>
      <div className="md:col-span-2 flex flex-col gap-1">
        <label htmlFor="nueva-rol" className={etiqueta}>Rol</label>
        <select id="nueva-rol" value={rol} onChange={(e) => setRol(e.target.value as Rol)} className={campo}>
          {ROLES.map((r) => (
            <option key={r.valor} value={r.valor}>{r.etiqueta}</option>
          ))}
        </select>
      </div>
      {rol === "cliente" ? (
        <div className="md:col-span-2 flex flex-col gap-1">
          <label htmlFor="nueva-cliente" className={etiqueta}>Cliente</label>
          <select id="nueva-cliente" value={cliente} onChange={(e) => setCliente(e.target.value)} required className={campo}>
            <option value="">Elige el cliente</option>
            {clientes.map((c) => (
              <option key={c.id} value={c.id}>{c.nombre}</option>
            ))}
          </select>
        </div>
      ) : (
        <div className="md:col-span-2 flex flex-col gap-1">
          <label htmlFor="nueva-kaneo" className={etiqueta}>Kaneo</label>
          <select id="nueva-kaneo" value={kaneo} onChange={(e) => setKaneo(e.target.value)} className={campo}>
            <option value="">Sin asociar</option>
            {personasKaneo.map((k) => (
              <option key={k.id} value={k.id}>{k.nombre}</option>
            ))}
          </select>
        </div>
      )}
      <div className="md:col-span-1">
        <button type="submit" disabled={enviando} className={`${botonPrincipal} w-full`}>Agregar</button>
      </div>
      {error && <p role="alert" className="md:col-span-12 text-xs text-red-500">{error}</p>}
    </form>
  );
}

function TarjetaGrupo({ grupo, datos, onGuardado }: { grupo: Grupo; datos: Datos; onGuardado: (g: Grupo) => void }) {
  const [tipo, setTipo] = useState(grupo.tipo ?? "");
  const [modo, setModo] = useState(grupo.modo);
  const [cliente, setCliente] = useState(grupo.cliente_nombre ?? "");
  const [meta, setMeta] = useState(grupo.meta_conexion_id ?? "");
  const [portal, setPortal] = useState(grupo.tenant_cliente_id ?? "");
  const [proyecto, setProyecto] = useState(grupo.kaneo_project_id ?? "");
  const [enfoque, setEnfoque] = useState<NonNullable<Grupo["enfoque"]>>(grupo.enfoque ?? "general");
  const [soloAlgunos, setSoloAlgunos] = useState(Boolean(grupo.kaneo_proyectos?.length));
  const [elegidos, setElegidos] = useState<string[]>((grupo.kaneo_proyectos ?? []).map((p) => p.id));
  const [encargado, setEncargado] = useState(grupo.encargado_id ?? "");
  const [aviso, setAviso] = useState(grupo.grupo_aviso_id ?? "");
  const [guardando, setGuardando] = useState(false);
  const [mensaje, setMensaje] = useState<string | null>(null);

  // En marketing o software solo se pueden elegir proyectos de ese frente.
  const delEnfoque = enfoque === "marketing" || enfoque === "software" ? datos.proyectosPorEnfoque?.[enfoque] ?? [] : null;
  const opcionesProyecto = (datos.proyectosKaneo ?? []).filter((p) => !delEnfoque || delEnfoque.includes(p.nombre));
  const proyectosFoco = soloAlgunos ? opcionesProyecto.filter((p) => elegidos.includes(p.id)) : [];

  async function guardar() {
    if (tipo === "interno" && soloAlgunos && proyectosFoco.length === 0) {
      setMensaje("Elige al menos un proyecto, o desmarca «Solo algunos proyectos».");
      return;
    }
    setGuardando(true);
    setMensaje(null);
    try {
      const { grupo: g } = await pedir(`/api/whatsapp/grupos/${grupo.id}`, "PATCH", {
        tipo: tipo || null,
        modo,
        cliente_nombre: cliente || null,
        meta_conexion_id: meta || null,
        tenant_cliente_id: portal || null,
        kaneo_project_id: proyecto || null,
        enfoque,
        kaneo_proyectos: tipo === "interno" ? proyectosFoco.map((p) => p.id) : [],
        encargado_id: encargado || null,
        grupo_aviso_id: aviso || null,
      });
      onGuardado(g);
      setMensaje("Guardado.");
    } catch (e) {
      setMensaje((e as Error).message);
    } finally {
      setGuardando(false);
    }
  }

  const id = (n: string) => `${n}-${grupo.id}`;
  return (
    <div className="rounded-xl border border-border p-4 flex flex-col gap-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-sm font-semibold">{grupo.nombre ?? "Grupo sin nombre"}</p>
          <p className="text-[11px] text-muted break-all">{grupo.jid}</p>
        </div>
        {!grupo.tipo && <span className="text-[11px] font-semibold text-amber-500 shrink-0">Sin configurar</span>}
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="flex flex-col gap-1">
          <label htmlFor={id("tipo")} className={etiqueta}>Tipo</label>
          <select id={id("tipo")} value={tipo} onChange={(e) => setTipo(e.target.value as Grupo["tipo"] & string)} className={campo}>
            <option value="">Sin configurar (solo guarda)</option>
            <option value="interno">Interno del equipo</option>
            <option value="cliente">Con un cliente</option>
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={id("modo")} className={etiqueta}>Modo</label>
          <select id={id("modo")} value={modo} onChange={(e) => setModo(e.target.value as Grupo["modo"])} className={campo}>
            {MODOS.filter((m) => m.valor !== "activo" || tipo === "interno").map((m) => (
              <option key={m.valor} value={m.valor}>{m.etiqueta}</option>
            ))}
          </select>
        </div>
        {tipo === "interno" && (
          <div className="flex flex-col gap-1 sm:col-span-2">
            <label htmlFor={id("enfoque")} className={etiqueta}>Enfoque</label>
            <select id={id("enfoque")} value={enfoque} onChange={(e) => setEnfoque(e.target.value as typeof enfoque)} className={campo}>
              <option value="general">General: tareas, parrilla, aprobaciones y reuniones (sin pauta)</option>
              <option value="marketing">Marketing: solo marketing (proyectos [Growth], parrilla y pauta)</option>
              <option value="software">Software: solo software (proyectos [Software])</option>
              <option value="direccion">Dirección: todo, según quién pregunta</option>
            </select>
            <p className="text-[11px] text-muted">
              {soloAlgunos && (enfoque === "marketing" || enfoque === "software")
                ? null
                : enfoque === "marketing" || enfoque === "software"
                ? (() => {
                    const lista = datos.proyectosPorEnfoque?.[enfoque] ?? [];
                    return lista.length
                      ? `Ve ${lista.length} proyecto${lista.length === 1 ? "" : "s"}: ${lista.slice(0, 6).join(", ")}${lista.length > 6 ? "…" : ""}. Si a uno le falta el prefijo [${enfoque === "marketing" ? "Growth" : "Software"}] en Kaneo, este grupo no lo ve.`
                      : `Ningún proyecto de Kaneo empieza por [${enfoque === "marketing" ? "Growth" : "Software"}]: este grupo no verá tareas.`;
                  })()
                : enfoque === "direccion"
                  ? "Responde con todo lo que puede ver quien pregunta, incluida la pauta. Úsalo solo en grupos de socios."
                  : "Lo lee todo el grupo, así que aquí nunca muestra pauta ni dinero, pregunte quien pregunte."}
            </p>
          </div>
        )}
        {tipo === "interno" && (
          <fieldset className="flex flex-col gap-2 sm:col-span-2">
            <legend className={etiqueta}>Proyectos</legend>
            <label className="flex items-center gap-2 text-xs">
              <input type="checkbox" checked={soloAlgunos} onChange={(e) => setSoloAlgunos(e.target.checked)} />
              Solo algunos proyectos (ej. un grupo de un solo cliente)
            </label>
            {soloAlgunos && (
              <>
                <div className="flex flex-col gap-2 pl-5 max-h-60 overflow-y-auto">
                  {opcionesProyecto.length ? (
                    opcionesProyecto.map((p) => (
                      <label key={p.id} className="flex items-center gap-2 text-xs">
                        <input
                          type="checkbox"
                          checked={elegidos.includes(p.id)}
                          onChange={(e) =>
                            setElegidos((actual) => (e.target.checked ? [...actual, p.id] : actual.filter((x) => x !== p.id)))
                          }
                        />
                        {p.nombre}
                      </label>
                    ))
                  ) : (
                    <p className="text-[11px] text-muted">No hay proyectos de este enfoque en Kaneo.</p>
                  )}
                </div>
                <p className="text-[11px] text-muted">
                  {proyectosFoco.length
                    ? (() => {
                        const que = [
                          "tareas",
                          "aprobaciones",
                          enfoque !== "software" ? "parrilla" : null,
                          enfoque === "marketing" || enfoque === "direccion" ? "pauta" : null,
                        ].filter(Boolean);
                        const lista = `${que.slice(0, -1).join(", ")} y ${que[que.length - 1]}`;
                        return `El bot solo habla de ${proyectosFoco.map((p) => p.nombre).join(", ")}: sus ${lista}. No muestra la carga del equipo, y la agenda de la mañana solo trae lo de ${
                          proyectosFoco.length === 1 ? "ese proyecto" : "esos proyectos"
                        }.`;
                      })()
                    : "Elige al menos uno."}
                </p>
              </>
            )}
          </fieldset>
        )}
        {tipo === "cliente" && (
          <>
            <div className="flex flex-col gap-1">
              <label htmlFor={id("cliente")} className={etiqueta}>Nombre del cliente</label>
              <input id={id("cliente")} value={cliente} onChange={(e) => setCliente(e.target.value)} maxLength={120} className={campo} />
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor={id("meta")} className={etiqueta}>Cuenta de Meta</label>
              <select id={id("meta")} value={meta} onChange={(e) => setMeta(e.target.value)} className={campo}>
                <option value="">Ninguna</option>
                {datos.conexiones.map((c) => (
                  <option key={c.id} value={c.id}>{c.cliente_nombre}</option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-1 sm:col-span-2">
              <label htmlFor={id("portal")} className={etiqueta}>Portal del cliente (piezas)</label>
              <select id={id("portal")} value={portal} onChange={(e) => setPortal(e.target.value)} className={campo}>
                <option value="">Ninguno</option>
                {datos.tenants.map((t) => (
                  <option key={t.id} value={t.id}>{t.nombre}</option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-1 sm:col-span-2">
              <label htmlFor={id("proyecto")} className={etiqueta}>Proyecto en Kaneo</label>
              <select id={id("proyecto")} value={proyecto} onChange={(e) => setProyecto(e.target.value)} className={campo}>
                <option value="">
                  {portal && (datos.proyectosPorPortal?.[portal] ?? []).length
                    ? `El del portal: ${(datos.proyectosPorPortal?.[portal] ?? []).join(", ")}`
                    : "Ninguno"}
                </option>
                {(datos.proyectosKaneo ?? []).map((p) => (
                  <option key={p.id} value={p.id}>{p.nombre}</option>
                ))}
              </select>
              <p className="text-[11px] text-muted">
                {proyecto || (portal && (datos.proyectosPorPortal?.[portal] ?? []).length)
                  ? "En este grupo el cliente solo puede preguntar por el avance de este proyecto (tareas, estado y fechas, nunca quién las tiene), y sus pedidos llegan a Aprobaciones con el proyecto ya puesto."
                  : "Sin proyecto, el bot no puede contarle el avance y sus pedidos llegan a Aprobaciones sin proyecto."}
              </p>
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor={id("encargado")} className={etiqueta}>Encargado del equipo</label>
              <select id={id("encargado")} value={encargado} onChange={(e) => setEncargado(e.target.value)} className={campo}>
                <option value="">Sin encargado (avisa a los admins)</option>
                {datos.personas
                  .filter((p) => p.rol !== "cliente" && !p.bloqueado)
                  .map((p) => (
                    <option key={p.id} value={p.id}>{p.nombre}</option>
                  ))}
              </select>
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor={id("aviso")} className={etiqueta}>Avisar en</label>
              <select id={id("aviso")} value={aviso} onChange={(e) => setAviso(e.target.value)} className={campo}>
                <option value="">Por privado al encargado</option>
                {datos.grupos
                  .filter((g) => g.tipo === "interno" && g.id !== grupo.id)
                  .map((g) => (
                    <option key={g.id} value={g.id}>{g.nombre ?? "Grupo sin nombre"}</option>
                  ))}
              </select>
            </div>
            <p className="text-[11px] text-muted sm:col-span-2">
              Si el cliente escribe y nadie del equipo le responde en 2 horas hábiles (lunes a viernes, 8 a. m. a 6 p. m.), el bot avisa aquí etiquetando al encargado. Los viernes a las 4 p. m. el encargado recibe por privado el borrador del informe de la semana para reenviarlo.
            </p>
          </>
        )}
      </div>
      <div className="flex items-center gap-3">
        <button type="button" disabled={guardando} onClick={guardar} className={botonPrincipal}>Guardar</button>
        {mensaje && <span className="text-xs text-muted" role="status">{mensaje}</span>}
      </div>
    </div>
  );
}

export default function WhatsAppPage() {
  const [datos, setDatos] = useState<Datos | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nueva, setNueva] = useState<{ telefono: string; lid: string; nombre: string } | null>(null);
  const [mostrarForm, setMostrarForm] = useState(false);
  const [claveForm, setClaveForm] = useState(0);

  useEffect(() => {
    let activo = true;
    (async () => {
      try {
        const res = await fetch("/api/whatsapp/config", { cache: "no-store" });
        const data = await res.json().catch(() => ({}));
        if (!activo) return;
        if (!res.ok) setError(data.error ?? "No se pudo cargar.");
        else setDatos(data);
      } catch {
        if (activo) setError("No hubo conexión con el servidor.");
      }
    })();
    return () => {
      activo = false;
    };
  }, []);

  function actualizarPersona(id: string, p: Persona | null) {
    setDatos((d) =>
      d ? { ...d, personas: p ? d.personas.map((x) => (x.id === id ? p : x)) : d.personas.filter((x) => x.id !== id) } : d
    );
  }

  function abrirForm(inicial: { telefono: string; lid: string; nombre: string } | null) {
    setNueva(inicial);
    setClaveForm((k) => k + 1);
    setMostrarForm(true);
  }

  return (
    <div className="flex flex-col gap-6 max-w-5xl mx-auto">
      <PageHeader
        title="WhatsApp"
        subtitle="Quién puede hablarle al asistente y cómo se comporta en cada grupo."
      />

      {error && <p role="alert" className="text-sm text-red-500">{error}</p>}
      {!datos && !error && <p className="text-sm text-muted">Cargando…</p>}

      {datos && !datos.configurado && (
        <p className="glass rounded-xl border border-border px-4 py-3 text-sm">
          El número todavía no está conectado: faltan las variables de Evolution en Vercel. Puedes ir armando la lista desde ya.
        </p>
      )}

      {datos && (
        <>
          <section className="glass rounded-2xl border border-border p-5 flex flex-col gap-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-lg font-semibold">Personas</h2>
                <p className="text-xs text-muted">El bot solo le responde a quien esté aquí y no esté bloqueado.</p>
              </div>
              <button type="button" onClick={() => (mostrarForm ? setMostrarForm(false) : abrirForm(null))} className={botonSecundario}>
                {mostrarForm ? "Cerrar" : "Agregar persona"}
              </button>
            </div>
            {mostrarForm && (
              <FormPersona
                key={claveForm}
                inicial={nueva}
                personasKaneo={datos.personasKaneo}
                clientes={datos.tenants}
                onCreada={(p) => {
                  // Si ya estaba (se le sumó el LID), se reemplaza en vez de duplicarla.
                  setDatos((d) =>
                    d
                      ? {
                          ...d,
                          personas: d.personas.some((x) => x.id === p.id)
                            ? d.personas.map((x) => (x.id === p.id ? p : x))
                            : [...d.personas, p],
                          desconocidos: d.desconocidos.filter((x) => x.id !== p.telefono && x.id !== p.lid),
                        }
                      : d
                  );
                  setMostrarForm(false);
                }}
              />
            )}
            {datos.personas.length === 0 && <p className="text-sm text-muted">Todavía no hay nadie en la lista.</p>}
            {datos.personas.map((p) => (
              <FilaPersona
                key={p.id}
                persona={p}
                personasKaneo={datos.personasKaneo}
                clientes={datos.tenants}
                onCambio={(np) => actualizarPersona(p.id, np)}
                onError={setError}
              />
            ))}
          </section>

          {datos.desconocidos.length > 0 && (
            <section className="glass rounded-2xl border border-border p-5 flex flex-col gap-3">
              <div>
                <h2 className="font-display text-lg font-semibold">Escribieron y no están en la lista</h2>
                <p className="text-xs text-muted">Últimos 7 días. Si el id no es un teléfono, WhatsApp ocultó el número (LID).</p>
              </div>
              {datos.desconocidos.map((d) => (
                <div key={d.id} className="flex items-center justify-between gap-3 text-sm">
                  <span>
                    {d.nombre ?? "Sin nombre"} · {d.esTelefono ? `+${d.id}` : `LID ${d.id}`}{" "}
                    <span className="text-muted">({d.mensajes} {d.mensajes === 1 ? "mensaje" : "mensajes"})</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => abrirForm({ telefono: d.esTelefono ? d.id : "", lid: d.esTelefono ? "" : d.id, nombre: d.nombre ?? "" })}
                    className={botonSecundario}
                  >
                    Agregar
                  </button>
                </div>
              ))}
            </section>
          )}

          <section className="glass rounded-2xl border border-border p-5 flex flex-col gap-3">
            <div>
              <h2 className="font-display text-lg font-semibold">Grupos</h2>
              <p className="text-xs text-muted">
                Aparecen solos cuando agregas el número a un grupo. En el grupo de un cliente, el bot solo ve los datos de ese cliente.
              </p>
            </div>
            {datos.grupos.length === 0 && <p className="text-sm text-muted">Todavía no hay grupos.</p>}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              {datos.grupos.map((g) => (
                <TarjetaGrupo
                  key={g.id}
                  grupo={g}
                  datos={datos}
                  onGuardado={(ng) => setDatos((d) => (d ? { ...d, grupos: d.grupos.map((x) => (x.id === ng.id ? ng : x)) } : d))}
                />
              ))}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
