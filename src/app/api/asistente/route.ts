import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { bodyValido } from "@/lib/api/validarBody";
import { requireApruebaPropuestas } from "@/lib/propuestas/auth";
import { mensajeDeErrorClaude } from "@/lib/propuestas/extraccion";
import { responderAsistente } from "@/lib/asistente/asistente";
import { sinSecretos } from "@/lib/ia/claude";
import { leerConexionConTokens, listarConexionesConTokens } from "@/lib/meta/conexion";

// Una pregunta con varias consultas (Kaneo + Meta) puede tardar 30-60 s.
export const maxDuration = 120;

const chatSchema = z.object({
  mensajes: z
    .array(
      z.object({
        rol: z.enum(["usuario", "asistente"]),
        texto: z.string().trim().min(1).max(8000),
      })
    )
    .min(1)
    .max(40),
});

// Qué ve la persona en el asistente sale de sus módulos (tenant ∩ persona,
// ver schema-permisos-persona.sql): sin Financiero ni Marketing y Pauta no
// tiene herramientas de pauta ni de plata.
async function rolSegunModulos(supabase: Awaited<ReturnType<typeof createClient>>): Promise<"admin" | "pm" | "equipo"> {
  const { data } = await supabase.rpc("modulos_habilitados_tenant");
  const modulos = (data ?? {}) as Record<string, unknown>;
  if (modulos.financiero === true) return "admin";
  if (modulos.marketing_pauta === true) return "pm";
  return "equipo";
}

// POST /api/asistente
// Chat interno para JM y el PM. Solo lee datos y propone tareas a la bandeja
// de aprobaciones; nunca escribe en Kaneo ni en Meta.
export async function POST(request: Request) {
  const auth = await requireApruebaPropuestas();
  if (auth instanceof Response) return auth;

  const validado = await bodyValido(request, chatSchema);
  if (validado instanceof Response) return validado;

  try {
    const supabase = await createClient();
    const respuesta = await responderAsistente(validado.data.mensajes, {
      tenantId: auth.tenantId,
      alcance: { tipo: "interno", rol: await rolSegunModulos(supabase), kaneoUserId: null },
      origenPropuesta: "chat",
      solicitud: { solicitante: auth.nombre || null, grupo: null },
      // En el dashboard, Meta se lee con la sesión (RLS del tenant).
      meta: {
        listar: () => listarConexionesConTokens(supabase),
        leer: (id) => leerConexionConTokens(supabase, id),
      },
    });
    return Response.json(respuesta);
  } catch (err) {
    console.error("[asistente]", err);
    const mensaje =
      mensajeDeErrorClaude(err) ?? (err instanceof Error ? sinSecretos(err.message) : "El asistente no pudo responder.");
    return Response.json({ error: mensaje }, { status: 502 });
  }
}
