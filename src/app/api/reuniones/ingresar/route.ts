import { after } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { bodyValido } from "@/lib/api/validarBody";
import { validarBearerSecret } from "@/lib/bandeja/procesar";
import { ASYGNUZ_TENANT_ID } from "@/lib/constantes";
import { ingresarReunionSchema } from "@/lib/propuestas/schemas";
import { procesarReunion } from "@/lib/propuestas/procesar";
import { correoDeTokenGoogle } from "@/lib/propuestas/googleIdToken";

// Procesar una reunión larga con Claude puede tardar más de un minuto.
export const maxDuration = 300;

// Dos formas de entrar: n8n con Bearer $REUNIONES_N8N_SECRET, o el script de
// Apps Script de las transcripciones de Meet con el token de identidad de la
// cuenta de Google (firmado por Google, sin secretos que copiar).
async function autorizado(encabezado: string | null): Promise<boolean> {
  if (validarBearerSecret(encabezado, process.env.REUNIONES_N8N_SECRET)) return true;
  const token = encabezado?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!token || token.split(".").length !== 3) return false;
  try {
    return (await correoDeTokenGoogle(token)) !== null;
  } catch (err) {
    console.error("[reuniones] no se pudo verificar el token de Google", err);
    return false;
  }
}

// POST /api/reuniones/ingresar
// Llega cada transcripción nueva (Meet o n8n). Responde de inmediato (202) y
// procesa con Claude después de responder. El tenant es siempre el de
// ASYGNUZ: este flujo es de la operación interna, no de los clientes del SaaS.
export async function POST(request: Request) {
  if (!(await autorizado(request.headers.get("authorization")))) {
    console.warn("[reuniones] envío rechazado (401)");
    return Response.json({ error: "No autorizado." }, { status: 401 });
  }

  const validado = await bodyValido(request, ingresarReunionSchema);
  if (validado instanceof Response) {
    // El script marca un 400 como omitido y no reintenta: que quede en el log.
    console.warn("[reuniones] envío con datos inválidos (400)", await validado.clone().text());
    return validado;
  }
  const datos = validado.data;
  console.info("[reuniones] llegó", datos.origen, datos.titulo, datos.fecha ?? "", `${datos.transcripcion.length} caracteres`);

  const admin = createAdminClient();

  // La misma reunión puede llegar dos veces (n8n reintenta, o el archivo se
  // edita): se reconoce por su id de origen y no se procesa de nuevo.
  if (datos.origen_id) {
    const { data: existente } = await admin
      .from("ia_reuniones")
      .select("id, estado")
      .eq("tenant_id", ASYGNUZ_TENANT_ID)
      .eq("origen", datos.origen)
      .eq("origen_id", datos.origen_id)
      .maybeSingle();
    if (existente) {
      return Response.json({ reunion_id: existente.id, estado: existente.estado, duplicada: true });
    }
  }

  const { data: reunion, error } = await admin
    .from("ia_reuniones")
    .insert({
      tenant_id: ASYGNUZ_TENANT_ID,
      origen: datos.origen,
      origen_id: datos.origen_id ?? null,
      titulo: datos.titulo,
      fecha: datos.fecha ?? null,
      enlace: datos.enlace ?? null,
      transcripcion: datos.transcripcion,
    })
    .select("id")
    .single();

  if (error) {
    // 23505: otra petición con el mismo archivo entró al mismo tiempo.
    if (error.code === "23505") return Response.json({ duplicada: true });
    return Response.json({ error: error.message }, { status: 500 });
  }

  after(() => procesarReunion(reunion.id));
  return Response.json({ reunion_id: reunion.id, estado: "recibida" }, { status: 202 });
}
