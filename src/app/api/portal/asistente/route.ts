import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { bloqueoMfa } from "@/lib/api/mfa";
import { bodyValido } from "@/lib/api/validarBody";
import { ASYGNUZ_TENANT_ID } from "@/lib/constantes";
import { responderAsistente } from "@/lib/asistente/asistente";
import type { ContextoAsistente } from "@/lib/asistente/herramientas";
import { mensajeDeErrorClaude } from "@/lib/propuestas/extraccion";
import { sinSecretos } from "@/lib/ia/claude";
import { tenantIdValido } from "@/lib/portal/tenantId";
import type { MetaConexion } from "@/lib/meta/client";

// Una pregunta con consulta a Meta puede tardar 30-60 s.
export const maxDuration = 120;

// Preguntas por persona al día: acota el costo de la API por cliente.
const LIMITE_DIARIO = 20;

const chatSchema = z.object({
  mensajes: z
    .array(
      z.object({
        rol: z.enum(["usuario", "asistente"]),
        texto: z.string().trim().min(1).max(2000),
      })
    )
    .min(1)
    .max(20),
});

// Bogotá no tiene horario de verano: siempre UTC-5.
function inicioDelDiaBogota(): string {
  const bogota = new Date(Date.now() - 5 * 3600_000);
  bogota.setUTCHours(0, 0, 0, 0);
  return new Date(bogota.getTime() + 5 * 3600_000).toISOString();
}

// Meta solo de las cuentas amarradas a ESTE cliente en portal_meta_conexiones.
// Cualquier otro id devuelve null, aunque el modelo lo pidiera.
function metaDelCliente(ids: string[]): ContextoAsistente["meta"] {
  const permitidas = new Set(ids);
  return {
    listar: async () => {
      if (ids.length === 0) return [];
      const { data } = await createAdminClient().from("meta_conexiones").select("*").in("id", ids);
      return (data as MetaConexion[]) ?? [];
    },
    leer: async (id) => {
      if (!permitidas.has(id)) return null;
      const { data } = await createAdminClient().from("meta_conexiones").select("*").eq("id", id).maybeSingle();
      return (data as MetaConexion | null) ?? null;
    },
  };
}

// POST /api/portal/asistente
// Chat del asistente en el portal del cliente. El cliente, sus cuentas de
// Meta y sus piezas salen SIEMPRE de la sesión (tenant_actual), nunca del
// body: no hay forma de pedir datos de otro cliente. Solo lee y anota
// pedidos, que caen en Aprobaciones de ASYGNUZ con origen "portal".
export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return Response.json({ error: "No autorizado" }, { status: 401 });
  const bloqueo = await bloqueoMfa(supabase);
  if (bloqueo) return bloqueo;

  const { data: tenantRows } = await supabase.rpc("tenant_actual");
  const tenant = (Array.isArray(tenantRows) ? tenantRows[0] : tenantRows) as { id: string; nombre: string } | null;
  if (!tenant || !tenantIdValido(tenant.id)) {
    return Response.json({ error: "Sin organización asignada." }, { status: 403 });
  }
  // El equipo de ASYGNUZ usa el asistente interno, con otro alcance.
  if (tenant.id === ASYGNUZ_TENANT_ID) {
    return Response.json({ error: "Este asistente es para clientes. Usa el asistente del dashboard." }, { status: 403 });
  }

  const admin = createAdminClient();
  const { data: fila } = await admin.from("tenants").select("modulos_habilitados").eq("id", tenant.id).maybeSingle();
  const modulos = (fila?.modulos_habilitados ?? {}) as Record<string, unknown>;
  if (modulos.portal_cliente !== true || modulos.asistente_ia !== true) {
    return Response.json({ error: "El asistente no está activo en tu portal." }, { status: 403 });
  }

  const validado = await bodyValido(request, chatSchema);
  if (validado instanceof Response) return validado;
  const mensajes = validado.data.mensajes;
  const pregunta = [...mensajes].reverse().find((m) => m.rol === "usuario")?.texto;
  if (!pregunta) return Response.json({ error: "Falta la pregunta." }, { status: 400 });

  const { count, error: errorConteo } = await admin
    .from("portal_asistente_registro")
    .select("id", { count: "exact", head: true })
    .eq("user_id", user.id)
    .gte("creado_en", inicioDelDiaBogota());
  if (errorConteo) {
    console.error("[portal asistente] conteo", errorConteo);
    return Response.json({ error: "El asistente no está disponible en este momento." }, { status: 503 });
  }
  if ((count ?? 0) >= LIMITE_DIARIO) {
    return Response.json(
      { error: "Llegaste al límite de preguntas de hoy. Mañana seguimos; si es urgente, escríbele al equipo." },
      { status: 429 }
    );
  }

  // Se registra antes de llamar a Claude: varias pestañas a la vez también cuentan.
  const { data: registro } = await admin
    .from("portal_asistente_registro")
    .insert({ tenant_id: tenant.id, user_id: user.id, pregunta: pregunta.slice(0, 2000) })
    .select("id")
    .single();

  const { data: vinculadas } = await admin
    .from("portal_meta_conexiones")
    .select("conexion_id")
    .eq("tenant_id", tenant.id);
  const metaIds = (vinculadas ?? []).map((f) => f.conexion_id as string);

  const nombre = typeof user.user_metadata?.full_name === "string" ? user.user_metadata.full_name : "";

  try {
    const respuesta = await responderAsistente(
      mensajes,
      {
        // Kaneo, la bandeja y las propuestas son de ASYGNUZ; los datos que se
        // leen son solo los de este cliente (alcance).
        tenantId: ASYGNUZ_TENANT_ID,
        alcance: {
          tipo: "cliente",
          clienteNombre: tenant.nombre,
          metaConexionIds: metaIds,
          tenantClienteId: tenant.id,
        },
        origenPropuesta: "portal",
        meta: metaDelCliente(metaIds),
      },
      { canal: "portal", quienPregunta: nombre && !nombre.includes("@") ? nombre : undefined }
    );
    if (registro) {
      await admin
        .from("portal_asistente_registro")
        .update({ respuesta: respuesta.texto.slice(0, 4000), pedidos: respuesta.propuestas.length })
        .eq("id", registro.id);
    }
    return Response.json({ texto: respuesta.texto, propuestas: respuesta.propuestas });
  } catch (err) {
    console.error("[portal asistente]", err);
    const detalle = mensajeDeErrorClaude(err) ?? (err instanceof Error ? sinSecretos(err.message) : "Error desconocido");
    if (registro) {
      await admin.from("portal_asistente_registro").update({ error: detalle.slice(0, 500) }).eq("id", registro.id);
    }
    // Al cliente no se le muestran detalles internos; quedan en el registro.
    return Response.json(
      { error: "El asistente no pudo responder en este momento. Intenta de nuevo en unos minutos." },
      { status: 502 }
    );
  }
}
