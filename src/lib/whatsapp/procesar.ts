import { createAdminClient } from "@/lib/supabase/admin";
import { ASYGNUZ_TENANT_ID } from "@/lib/constantes";
import type { MetaConexion } from "@/lib/meta/client";
import { tenantIdValido as uuidValido } from "@/lib/portal/tenantId";
import { responderAsistente, type MensajeChat } from "@/lib/asistente/asistente";
import type { Alcance, ContextoAsistente } from "@/lib/asistente/herramientas";
import { nombreDeGrupo, reaccionar, telefonoPorLid } from "./evolution";
import { enviarYGuardar } from "./enviar";

export { enviarYGuardar };
import { idDeJid, leerMensaje, mencionaAlBot, type MensajeEntrante } from "./evento";
import { detectarPedido } from "./pedidos";
import { buscarAtajo } from "./atajos";
import { proyectosDelPortal } from "@/lib/asistente/kaneoDirecto";
import { insertarPropuesta, type Solicitud } from "@/lib/propuestas/insertar";
import { enfoqueDeGrupo, enfoqueVeCarga, proyectosDeGrupo } from "@/lib/asistente/enfoque";

// El asistente de WhatsApp es de la operación interna de ASYGNUZ.
const TENANT = ASYGNUZ_TENANT_ID;

export type Persona = {
  id: string;
  telefono: string;
  lid: string | null;
  nombre: string;
  rol: "admin" | "pm" | "equipo" | "cliente";
  kaneo_user_id: string | null;
  bloqueado: boolean;
  limite_diario: number;
  // Solo rol cliente. No existe hasta correr schema-whatsapp-persona-cliente.sql.
  tenant_cliente_id?: string | null;
};

export type Grupo = {
  id: string;
  jid: string;
  nombre: string | null;
  tipo: "interno" | "cliente" | null;
  modo: "silencio" | "mencion" | "activo";
  cliente_nombre: string | null;
  meta_conexion_id: string | null;
  tenant_cliente_id: string | null;
  // No existe hasta correr schema-whatsapp-grupo-proyecto.sql.
  kaneo_project_id?: string | null;
  // general | marketing | software | direccion. No existe hasta correr
  // schema-whatsapp-enfoque-recordatorios.sql (sin ella: general).
  enfoque?: string | null;
  // Grupo interno: proyectos elegidos ([{ id, nombre }]). No existe hasta
  // correr schema-whatsapp-grupo-proyectos-interno.sql (sin ella: todos).
  kaneo_proyectos?: unknown;
};

// "*" y no una lista: kaneo_project_id no existe hasta correr su SQL.
const COLUMNAS_GRUPO = "*";
// "*": tenant_cliente_id no existe hasta correr su SQL.
const COLUMNAS_PERSONA = "*";

// Sin sesión no hay RLS: se leen solo las conexiones del tenant de ASYGNUZ.
export const metaDeAsygnuz: ContextoAsistente["meta"] = {
  listar: async () => {
    const { data } = await createAdminClient()
      .from("meta_conexiones")
      .select("*")
      .eq("tenant_id", TENANT)
      .order("cliente_nombre");
    return (data as MetaConexion[]) ?? [];
  },
  leer: async (id) => {
    if (!uuidValido(id)) return null;
    const { data } = await createAdminClient()
      .from("meta_conexiones")
      .select("*")
      .eq("id", id)
      .eq("tenant_id", TENANT)
      .maybeSingle();
    return (data as MetaConexion | null) ?? null;
  },
};

// Bogotá no tiene horario de verano: siempre UTC-5.
export function inicioDelDiaBogota(ahora = new Date()): Date {
  const local = new Date(ahora.getTime() - 5 * 3600_000);
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), 5));
}

async function asegurarGrupo(jid: string): Promise<Grupo> {
  const admin = createAdminClient();
  const { data: existente } = await admin
    .from("wa_grupos")
    .select(COLUMNAS_GRUPO)
    .eq("tenant_id", TENANT)
    .eq("jid", jid)
    .maybeSingle();
  if (existente) return existente as Grupo;

  // Grupo nuevo: queda sin configurar (tipo null) hasta que JM lo revise.
  await admin
    .from("wa_grupos")
    .upsert({ tenant_id: TENANT, jid, nombre: await nombreDeGrupo(jid) }, { onConflict: "tenant_id,jid", ignoreDuplicates: true });
  const { data } = await admin.from("wa_grupos").select(COLUMNAS_GRUPO).eq("tenant_id", TENANT).eq("jid", jid).single();
  return data as Grupo;
}

async function buscarPersona(m: MensajeEntrante): Promise<Persona | null> {
  const condiciones: string[] = [];
  if (m.autorTelefono) condiciones.push(`telefono.eq.${m.autorTelefono}`);
  const id = m.autorLid ?? idDeJid(m.autorJid);
  if (id && /^\d+$/.test(id)) condiciones.push(`lid.eq.${id}`);
  if (condiciones.length === 0) return null;
  const { data } = await createAdminClient()
    .from("wa_personas")
    .select(COLUMNAS_PERSONA)
    .eq("tenant_id", TENANT)
    .or(condiciones.join(","))
    .limit(1)
    .maybeSingle();
  return (data as Persona | null) ?? null;
}

// true si el mensaje es nuevo; false si el mismo evento ya había llegado.
async function guardarMensaje(m: MensajeEntrante, grupoId: string | null): Promise<boolean> {
  const { data } = await createAdminClient()
    .from("wa_mensajes")
    .upsert(
      {
        tenant_id: TENANT,
        wa_id: m.waId,
        chat_jid: m.chatJid,
        grupo_id: grupoId,
        autor_jid: m.autorJid,
        autor_telefono: m.autorTelefono,
        autor_nombre: m.autorNombre,
        del_bot: m.delBot,
        tipo: m.tipo,
        texto: m.texto,
        enviado_en: m.enviadoEn.toISOString(),
      },
      { onConflict: "tenant_id,wa_id", ignoreDuplicates: true }
    )
    .select("id");
  return (data?.length ?? 0) > 0;
}

async function respuestasDeHoy(telefono: string): Promise<number> {
  const { count } = await createAdminClient()
    .from("wa_mensajes")
    .select("id", { count: "exact", head: true })
    .eq("tenant_id", TENANT)
    .eq("del_bot", true)
    .eq("respuesta_a", telefono)
    .gte("enviado_en", inicioDelDiaBogota().toISOString());
  return count ?? 0;
}


async function historialChat(jid: string): Promise<MensajeChat[]> {
  const { data } = await createAdminClient()
    .from("wa_mensajes")
    .select("del_bot, texto")
    .eq("tenant_id", TENANT)
    .eq("chat_jid", jid)
    .not("texto", "is", null)
    .order("enviado_en", { ascending: false })
    .limit(12);
  return (data ?? [])
    .reverse()
    .map((r) => ({ rol: r.del_bot ? "asistente" : "usuario", texto: r.texto as string }) as MensajeChat);
}

async function conversacionReciente(grupoId: string, excluirWaId: string): Promise<string> {
  const { data } = await createAdminClient()
    .from("wa_mensajes")
    .select("wa_id, del_bot, autor_nombre, texto, tipo")
    .eq("grupo_id", grupoId)
    .order("enviado_en", { ascending: false })
    .limit(21);
  return (data ?? [])
    .filter((r) => r.wa_id !== excluirWaId)
    .reverse()
    .map((r) => `${r.del_bot ? "Asistente" : r.autor_nombre ?? "Alguien"}: ${r.texto ?? `(${r.tipo})`}`)
    .join("\n");
}

// El proyecto elegido en /whatsapp manda; si no hay, los del portal del cliente.
async function proyectosDelGrupo(grupo: Grupo): Promise<string[]> {
  if (grupo.kaneo_project_id) return [grupo.kaneo_project_id];
  return proyectosDelPortal(grupo.tenant_cliente_id).catch(() => []);
}

// Todo lo de un cliente para hablar con él por chat directo: su nombre, sus
// cuentas de Meta y sus proyectos de Kaneo, según su portal.
async function alcanceDeCliente(tenantClienteId: string): Promise<Alcance | null> {
  const admin = createAdminClient();
  const [{ data: tenant }, { data: metas }, kaneoProyectoIds] = await Promise.all([
    admin.from("tenants").select("nombre").eq("id", tenantClienteId).maybeSingle(),
    admin.from("portal_meta_conexiones").select("conexion_id").eq("tenant_id", tenantClienteId),
    proyectosDelPortal(tenantClienteId).catch(() => []),
  ]);
  if (!tenant) return null;
  return {
    tipo: "cliente",
    clienteNombre: tenant.nombre as string,
    metaConexionIds: (metas ?? []).map((m) => m.conexion_id as string),
    tenantClienteId,
    kaneoProyectoIds,
  };
}

// solicitud: quién escribe y en qué grupo (null en un chat 1 a 1), para que
// lo que pida quede firmado en Aprobaciones.
function contexto(alcance: Alcance, whatsapp?: ContextoAsistente["whatsapp"], solicitud?: Solicitud): ContextoAsistente {
  return { tenantId: TENANT, alcance, origenPropuesta: "whatsapp", meta: metaDeAsygnuz, whatsapp, solicitud };
}

const quienEnWa = (p: Persona) => ({ id: p.id, nombre: p.nombre, telefono: p.telefono, rol: p.rol });

// LID → teléfono ya averiguado (también los que WhatsApp no muestra, para no
// preguntarle a Evolution en cada mensaje de un grupo grande).
const telefonosPorLid = new Map<string, { telefono: string | null; vence: number }>();

async function completarTelefono(m: MensajeEntrante): Promise<MensajeEntrante> {
  if (!m.esGrupo || m.autorTelefono || !m.autorLid) return m;
  let guardado = telefonosPorLid.get(m.autorLid);
  if (!guardado || guardado.vence < Date.now()) {
    guardado = { telefono: await telefonoPorLid(m.chatJid, m.autorLid), vence: Date.now() + 30 * 60_000 };
    telefonosPorLid.set(m.autorLid, guardado);
  }
  return guardado.telefono ? { ...m, autorTelefono: guardado.telefono } : m;
}

// WhatsApp a veces muestra en los grupos solo el LID, sin el número. Cuando
// llegan los dos juntos (chat directo o grupo con el número a la vista), se
// guarda el LID para reconocer a la persona aunque después venga sin número.
async function aprenderLid(persona: Persona, m: MensajeEntrante): Promise<void> {
  if (!m.autorLid || !m.autorTelefono || persona.lid === m.autorLid || persona.telefono !== m.autorTelefono) return;
  await createAdminClient()
    .from("wa_personas")
    .update({ lid: m.autorLid, actualizado_en: new Date().toISOString() })
    .eq("id", persona.id);
}

// En un grupo del equipo, alguien que no está en la lista: se le avisa una
// vez al día (sin IA) en vez de quedarse callado.
async function avisarDesconocido(m: MensajeEntrante, grupoId: string): Promise<void> {
  const quien = m.autorTelefono ?? m.autorLid ?? idDeJid(m.autorJid);
  if (!quien) return;
  const { count } = await createAdminClient()
    .from("wa_mensajes")
    .select("id", { count: "exact", head: true })
    .eq("tenant_id", TENANT)
    .eq("del_bot", true)
    .eq("respuesta_a", quien)
    .gte("enviado_en", inicioDelDiaBogota().toISOString());
  if ((count ?? 0) > 0) return;
  const nombre = m.autorNombre ? `, ${m.autorNombre.split(" ")[0]}` : "";
  await enviarYGuardar(
    m.chatJid,
    `Hola${nombre}. Todavía no te tengo en la lista del equipo, así que no puedo responderte. JM: agrégalo en /whatsapp (sale en "Escribieron y no están en la lista").`,
    { grupoId, respuestaA: quien }
  );
}

// Tope diario del bot en el grupo de un cliente (ahí puede llamarlo cualquiera).
const LIMITE_GRUPO_CLIENTE = 40;
async function cupoDelGrupo(grupoId: string): Promise<boolean> {
  const { count } = await createAdminClient()
    .from("wa_mensajes")
    .select("id", { count: "exact", head: true })
    .eq("tenant_id", TENANT)
    .eq("grupo_id", grupoId)
    .eq("del_bot", true)
    .gte("enviado_en", inicioDelDiaBogota().toISOString());
  return (count ?? 0) < LIMITE_GRUPO_CLIENTE;
}

// Respuestas sin IA (saludos, gracias, ayuda, mis tareas, carga). No cuentan
// para el límite diario porque no gastan API. true si ya se respondió.
async function responderConAtajo(
  m: MensajeEntrante,
  persona: Persona,
  grupoId: string | null,
  conDatos = true
): Promise<boolean> {
  if (!m.texto || persona.rol === "cliente") return false;
  const atajo = await buscarAtajo(
    m.texto,
    { nombre: persona.nombre, rol: persona.rol, kaneoUserId: persona.kaneo_user_id },
    TENANT,
    { conDatos }
  ).catch((err) => {
    console.error("[whatsapp] atajo", err);
    return null;
  });
  if (!atajo) return false;
  if (atajo.tipo === "reaccion") {
    await reaccionar(m.clave, atajo.emoji).catch((err) => console.error("[whatsapp] reacción", err));
  } else if (atajo.tipo === "texto") {
    await enviarYGuardar(m.chatJid, atajo.texto, { grupoId });
  }
  return true;
}

// Un solo aviso al llegar al tope (el aviso mismo cuenta, así que después
// del tope el bot ya no responde nada ese día).
async function controlarLimite(persona: Persona, jid: string, grupoId: string | null): Promise<boolean> {
  const usadas = await respuestasDeHoy(persona.telefono);
  if (usadas < persona.limite_diario) return true;
  if (usadas === persona.limite_diario && !grupoId) {
    await enviarYGuardar(jid, "Llegaste al límite de preguntas de hoy. Mañana sigo.", { respuestaA: persona.telefono });
  }
  return false;
}

export async function procesarEventoWhatsApp(evento: unknown): Promise<void> {
  const leido = leerMensaje(evento);
  if (!leido) return;
  let m: MensajeEntrante = leido;

  const grupo = m.esGrupo ? await asegurarGrupo(m.chatJid) : null;
  const nuevo = await guardarMensaje(m, grupo?.id ?? null);
  if (!nuevo || m.delBot) return;

  let encontrada = await buscarPersona(m);
  if (!encontrada && m.autorLid && !m.autorTelefono) {
    m = await completarTelefono(m);
    if (m.autorTelefono) encontrada = await buscarPersona(m);
  }
  const persona = encontrada && !encontrada.bloqueado ? encontrada : null;
  if (encontrada) await aprenderLid(encontrada, m).catch((err) => console.error("[whatsapp] lid", err));

  // ---------- Chat 1 a 1 ----------
  if (!grupo) {
    if (!persona || !m.texto) return;
    // Un cliente asociado a su cliente: responde solo con los datos de esa marca.
    if (persona.rol === "cliente") {
      if (!persona.tenant_cliente_id) return;
      if (!(await controlarLimite(persona, m.chatJid, null))) return;
      const alcanceCliente = await alcanceDeCliente(persona.tenant_cliente_id);
      if (!alcanceCliente) return;
      const { texto } = await responderAsistente(
        await historialChat(m.chatJid),
        contexto(
          alcanceCliente,
          { chatJid: m.chatJid, grupoId: null, persona: quienEnWa(persona) },
          { solicitante: persona.nombre, grupo: null }
        ),
        { canal: "whatsapp", quienPregunta: persona.nombre }
      );
      await enviarYGuardar(m.chatJid, texto, { respuestaA: persona.telefono });
      return;
    }
    if (await responderConAtajo(m, persona, null)) return;
    if (!(await controlarLimite(persona, m.chatJid, null))) return;
    const { texto } = await responderAsistente(
      await historialChat(m.chatJid),
      contexto(
        { tipo: "interno", rol: persona.rol, kaneoUserId: persona.kaneo_user_id },
        { chatJid: m.chatJid, grupoId: null, persona: quienEnWa(persona) },
        { solicitante: persona.nombre, grupo: null }
      ),
      { canal: "whatsapp", quienPregunta: persona.nombre }
    );
    await enviarYGuardar(m.chatJid, texto, { respuestaA: persona.telefono });
    return;
  }

  // Grupo recién detectado: solo se guardan sus mensajes hasta configurarlo.
  if (!grupo.tipo) return;
  const clienteNombre = grupo.cliente_nombre ?? grupo.nombre ?? "el cliente";

  // ---------- Sin mención: el bot no habla ----------
  if (!mencionaAlBot(m)) {
    // En el grupo de un cliente, un pedido explícito se anota y se marca con ✅.
    if (grupo.tipo === "cliente" && m.texto && (!persona || persona.rol === "cliente")) {
      const pedido = await detectarPedido(m.texto, clienteNombre);
      if (pedido) {
        const proyectos = await proyectosDelGrupo(grupo);
        await insertarPropuesta(
          createAdminClient(),
          {
            tenant_id: TENANT,
            origen: "whatsapp",
            kaneo_project_id: proyectos.length === 1 ? proyectos[0] : null,
            titulo: pedido.titulo,
            descripcion: `${clienteNombre}: ${pedido.descripcion}\n\nPedido en WhatsApp de ${m.autorNombre ?? "el cliente"}.`,
          },
          { solicitante: persona?.nombre ?? m.autorNombre ?? null, grupo: grupo.nombre ?? clienteNombre }
        );
        await reaccionar(m.clave, "✅").catch((err) => console.error("[whatsapp] reacción", err));
      }
    }
    return;
  }

  // ---------- Lo llamaron ----------
  if (grupo.modo === "silencio" || !m.texto || encontrada?.bloqueado) return;
  if (grupo.tipo === "interno") {
    if (!persona) {
      await avisarDesconocido(m, grupo.id);
      return;
    }
    if (persona.rol === "cliente") return;
    // En marketing, software o con proyectos elegidos, "mis tareas" y
    // "carga" van por el asistente, que filtra por el enfoque del grupo.
    const conDatos = enfoqueVeCarga(enfoqueDeGrupo(grupo.enfoque)) && !proyectosDeGrupo(grupo.kaneo_proyectos);
    if (await responderConAtajo(m, persona, grupo.id, conDatos)) return;
    if (!(await controlarLimite(persona, m.chatJid, grupo.id))) return;
  } else if (persona && persona.rol !== "cliente") {
    // Alguien del equipo en el grupo del cliente: su propio límite.
    if (!(await controlarLimite(persona, m.chatJid, grupo.id))) return;
  } else if (!(await cupoDelGrupo(grupo.id))) {
    // Cualquiera del cliente puede llamarlo: el tope es por grupo.
    return;
  }
  const quienLlama = persona?.nombre ?? m.autorNombre ?? "alguien del grupo";
  const respuestaA = persona?.telefono ?? m.autorTelefono ?? m.autorLid ?? idDeJid(m.autorJid);

  // El grupo define los datos: en un grupo de cliente el alcance es ese
  // cliente, pregunte quien pregunte.
  const alcance: Alcance =
    grupo.tipo === "cliente"
      ? {
          tipo: "cliente",
          clienteNombre,
          metaConexionIds: grupo.meta_conexion_id ? [grupo.meta_conexion_id] : [],
          tenantClienteId: grupo.tenant_cliente_id,
          kaneoProyectoIds: await proyectosDelGrupo(grupo),
        }
      : {
          tipo: "interno",
          rol: persona!.rol as "admin" | "pm" | "equipo",
          kaneoUserId: persona!.kaneo_user_id,
          enfoque: enfoqueDeGrupo(grupo.enfoque),
          proyectos: proyectosDeGrupo(grupo.kaneo_proyectos),
        };

  const pregunta = `Conversación reciente del grupo, para contexto:\n${await conversacionReciente(grupo.id, m.waId)}\n\nMensaje de ${quienLlama} que te llama:\n${m.texto}`;
  const enWa = { chatJid: m.chatJid, grupoId: grupo.id, persona: persona ? quienEnWa(persona) : null };
  const solicitud = { solicitante: persona?.nombre ?? m.autorNombre ?? null, grupo: grupo.nombre ?? clienteNombre };
  const { texto } = await responderAsistente([{ rol: "usuario", texto: pregunta }], contexto(alcance, enWa, solicitud), {
    canal: "whatsapp",
    quienPregunta: quienLlama,
  });
  await enviarYGuardar(m.chatJid, texto, { grupoId: grupo.id, respuestaA });
}
