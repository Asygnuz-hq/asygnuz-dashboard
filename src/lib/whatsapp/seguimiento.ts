import { createAdminClient } from "@/lib/supabase/admin";
import { ASYGNUZ_TENANT_ID } from "@/lib/constantes";
import { responderAsistente } from "@/lib/asistente/asistente";
import { proyectosDelPortal } from "@/lib/asistente/kaneoDirecto";
import type { ContextoAsistente } from "@/lib/asistente/herramientas";
import { enParalelo, telefonosConRol } from "@/lib/informe/comun";
import { enviarYGuardar } from "./enviar";
import { esSoloCortesia } from "./atajos";
import { idDeJid } from "./evento";
import { metaDeAsygnuz, type Grupo } from "./procesar";

// Seguimiento de los grupos de clientes: aviso cuando un cliente lleva 2
// horas hábiles sin respuesta y borrador del informe del viernes para el
// encargado. Los dispara pg_cron (supabase/schema-whatsapp-seguimiento-clientes.sql).

const TENANT = ASYGNUZ_TENANT_ID;
const MINUTOS_SIN_RESPUESTA = 120;
const ZONA = "America/Bogota";

type GrupoCliente = Grupo & {
  // No existen hasta correr schema-whatsapp-seguimiento-clientes.sql.
  encargado_id?: string | null;
  grupo_aviso_id?: string | null;
  alerta_sin_respuesta_desde?: string | null;
};

type PersonaEquipo = { id: string; nombre: string; telefono: string; lid: string | null; rol: string };

// Lunes a viernes, 8:00 a. m. a 6:00 p. m. de Colombia (UTC-5 todo el año).
const INICIO = 8 * 60;
const FIN = 18 * 60;
export function minutosHabiles(desde: Date, hasta: Date): number {
  if (hasta <= desde) return 0;
  let total = 0;
  const local = (d: Date) => new Date(d.getTime() - 5 * 3600_000);
  const a = local(desde);
  const b = local(hasta);
  const dia = new Date(Date.UTC(a.getUTCFullYear(), a.getUTCMonth(), a.getUTCDate()));
  while (dia <= b) {
    const semana = dia.getUTCDay();
    if (semana >= 1 && semana <= 5) {
      const mismoDia = (d: Date) => d.getUTCFullYear() === dia.getUTCFullYear() && d.getUTCMonth() === dia.getUTCMonth() && d.getUTCDate() === dia.getUTCDate();
      const ini = mismoDia(a) ? Math.max(INICIO, a.getUTCHours() * 60 + a.getUTCMinutes()) : INICIO;
      const fin = mismoDia(b) ? Math.min(FIN, b.getUTCHours() * 60 + b.getUTCMinutes()) : FIN;
      if (fin > ini) total += fin - ini;
    }
    dia.setUTCDate(dia.getUTCDate() + 1);
  }
  return total;
}

async function personasDelEquipo(): Promise<PersonaEquipo[]> {
  const { data } = await createAdminClient()
    .from("wa_personas")
    .select("id, nombre, telefono, lid, rol")
    .eq("tenant_id", TENANT)
    .eq("bloqueado", false)
    .neq("rol", "cliente");
  return (data as PersonaEquipo[]) ?? [];
}

async function gruposDeClientes(): Promise<GrupoCliente[]> {
  const { data } = await createAdminClient().from("wa_grupos").select("*").eq("tenant_id", TENANT).eq("tipo", "cliente");
  return (data as GrupoCliente[]) ?? [];
}

const nombreCliente = (g: Grupo) => g.cliente_nombre ?? g.nombre ?? "el cliente";

// A quién le llega un aviso del grupo de un cliente: al grupo interno elegido
// (etiquetando al encargado), si no por privado al encargado y, sin
// encargado, a los admins.
async function avisar(g: GrupoCliente, equipo: PersonaEquipo[], texto: string): Promise<number> {
  const encargado = equipo.find((p) => p.id === g.encargado_id) ?? null;
  if (g.grupo_aviso_id) {
    const { data: aviso } = await createAdminClient()
      .from("wa_grupos")
      .select("id, jid")
      .eq("id", g.grupo_aviso_id)
      .eq("tenant_id", TENANT)
      .maybeSingle();
    if (aviso) {
      const etiqueta = encargado ? `\n@${encargado.telefono}` : "";
      await enviarYGuardar(aviso.jid as string, `${texto}${etiqueta}`, {
        grupoId: aviso.id as string,
        menciones: encargado ? [encargado.telefono] : [],
      });
      return 1;
    }
  }
  const telefonos = encargado ? [encargado.telefono] : await telefonosConRol(["admin"]);
  for (const t of telefonos) await enviarYGuardar(`${t}@s.whatsapp.net`, texto);
  return telefonos.length;
}

export async function alertarClientesSinRespuesta(ahora = new Date()): Promise<{ revisados: number; avisos: number }> {
  const [grupos, equipo] = await Promise.all([gruposDeClientes(), personasDelEquipo()]);
  if (!grupos.length) return { revisados: 0, avisos: 0 };
  const telefonos = new Set(equipo.map((p) => p.telefono));
  const lids = new Set(equipo.map((p) => p.lid).filter((v): v is string => Boolean(v)));
  const admin = createAdminClient();
  const hace3dias = new Date(ahora.getTime() - 3 * 86400_000).toISOString();
  let avisos = 0;

  for (const g of grupos) {
    try {
      const { data: mensajes } = await admin
        .from("wa_mensajes")
        .select("autor_jid, autor_telefono, autor_nombre, del_bot, tipo, texto, enviado_en")
        .eq("tenant_id", TENANT)
        .eq("grupo_id", g.id)
        .gte("enviado_en", hace3dias)
        .order("enviado_en", { ascending: false })
        .limit(60);
      // Del más nuevo hacia atrás, hasta la última respuesta del equipo o del bot.
      const pendientes: NonNullable<typeof mensajes> = [];
      for (const msj of mensajes ?? []) {
        const delEquipo =
          msj.del_bot ||
          (msj.autor_telefono && telefonos.has(msj.autor_telefono as string)) ||
          lids.has(idDeJid(msj.autor_jid as string | null) ?? "");
        if (delEquipo) break;
        if (msj.tipo === "texto" && esSoloCortesia(msj.texto as string | null)) continue;
        pendientes.push(msj);
      }
      const primero = pendientes.at(-1);
      if (!primero) continue;
      const desde = new Date(primero.enviado_en as string);
      if (minutosHabiles(desde, ahora) < MINUTOS_SIN_RESPUESTA) continue;
      // Un solo aviso por cada racha de mensajes sin responder.
      if (g.alerta_sin_respuesta_desde && new Date(g.alerta_sin_respuesta_desde).getTime() === desde.getTime()) continue;

      const ultimo = pendientes[0];
      const hora = new Date(ultimo.enviado_en as string).toLocaleString("es-CO", {
        timeZone: ZONA,
        weekday: "short",
        hour: "numeric",
        minute: "2-digit",
      });
      const contenido = ultimo.texto ? `"${(ultimo.texto as string).slice(0, 160)}"` : `(${ultimo.tipo})`;
      const texto =
        `⚠️ ${nombreCliente(g)} lleva más de 2 horas hábiles sin respuesta en su grupo` +
        ` (${pendientes.length} mensaje${pendientes.length === 1 ? "" : "s"}).\n` +
        `Último, de ${ultimo.autor_nombre ?? "el cliente"} (${hora}): ${contenido}\n¿Quién lo atiende?`;
      await avisar(g, equipo, texto);
      const { error } = await admin.from("wa_grupos").update({ alerta_sin_respuesta_desde: desde.toISOString() }).eq("id", g.id);
      // Sin la columna se avisaría cada 15 minutos: mejor no volver a avisar.
      if (error) {
        console.error("[sin respuesta] falta la columna", error.message);
        return { revisados: grupos.length, avisos: avisos + 1 };
      }
      avisos++;
    } catch (err) {
      console.error("[sin respuesta]", g.jid, err);
    }
  }
  return { revisados: grupos.length, avisos };
}

// ---------- Borrador del informe semanal para cada cliente ----------

function isoBogota(desplazamientoDias = 0): string {
  return new Date(Date.now() - 5 * 3600_000 + desplazamientoDias * 86400_000).toISOString().slice(0, 10);
}

export async function borradoresInformeClientes(): Promise<{ clientes: number; enviados: number }> {
  const [grupos, equipo] = await Promise.all([gruposDeClientes(), personasDelEquipo()]);
  // Un borrador por cliente aunque tenga varios grupos.
  const porCliente = [...new Map(grupos.map((g) => [g.tenant_cliente_id ?? nombreCliente(g).toLowerCase(), g])).values()];
  const desde = isoBogota(-6);
  const hasta = isoBogota();
  const admins = await telefonosConRol(["admin"]);

  const resultados = await enParalelo(porCliente, 3, async (g) => {
    try {
      const kaneoProyectoIds = g.kaneo_project_id ? [g.kaneo_project_id] : await proyectosDelPortal(g.tenant_cliente_id).catch(() => []);
      const ctx: ContextoAsistente = {
        tenantId: TENANT,
        alcance: {
          tipo: "cliente",
          clienteNombre: nombreCliente(g),
          metaConexionIds: g.meta_conexion_id ? [g.meta_conexion_id] : [],
          tenantClienteId: g.tenant_cliente_id,
          kaneoProyectoIds,
        },
        origenPropuesta: "whatsapp",
        meta: metaDeAsygnuz,
      };
      const pedido =
        `Escribe el informe de esta semana para ${nombreCliente(g)}, listo para enviarlo a su grupo de WhatsApp. ` +
        `Consulta tus herramientas: el avance del proyecto, la parrilla (lo publicado esta semana y lo que viene la próxima) ` +
        `y la pauta del ${desde} al ${hasta}, si hay cuenta. Empieza con un saludo corto, máximo 15 líneas, ` +
        `sin preguntas al final y sin mencionar que es un borrador. Si no hay datos de algo, no lo menciones.`;
      const { texto } = await responderAsistente([{ rol: "usuario", texto: pedido }], ctx, { canal: "whatsapp" });
      const encargado = equipo.find((p) => p.id === g.encargado_id);
      const destinos = encargado ? [encargado.telefono] : admins;
      for (const t of destinos) {
        const jid = `${t}@s.whatsapp.net`;
        // Dos mensajes: el segundo se reenvía tal cual al grupo del cliente.
        await enviarYGuardar(jid, `📝 Informe de la semana para ${nombreCliente(g)}. Revísalo y, si está bien, reenvía el siguiente mensaje a su grupo.`);
        await enviarYGuardar(jid, texto);
      }
      return destinos.length;
    } catch (err) {
      console.error("[informe clientes]", g.jid, err);
      return 0;
    }
  });
  return { clientes: porCliente.length, enviados: resultados.reduce((a, b) => a + b, 0) };
}

// Grupos internos con un enfoque (para mandar ahí las alertas del vigía).
export async function gruposInternosConEnfoque(enfoque: string): Promise<{ id: string; jid: string }[]> {
  const { data, error } = await createAdminClient()
    .from("wa_grupos")
    .select("id, jid")
    .eq("tenant_id", TENANT)
    .eq("tipo", "interno")
    .eq("enfoque", enfoque)
    .neq("modo", "silencio");
  if (error) return [];
  return (data as { id: string; jid: string }[]) ?? [];
}
