import { after } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { bodyValido } from "@/lib/api/validarBody";
import { validarBearerSecret } from "@/lib/bandeja/procesar";
import { ASYGNUZ_TENANT_ID } from "@/lib/constantes";
import { ingresarReunionSchema } from "@/lib/propuestas/schemas";
import { procesarReunion } from "@/lib/propuestas/procesar";

// Procesar una reunión larga con Claude puede tardar más de un minuto.
export const maxDuration = 300;

// POST /api/reuniones/ingresar
// n8n manda aquí cada transcripción nueva de la carpeta de reuniones, con
// Authorization: Bearer $REUNIONES_N8N_SECRET. Responde de inmediato (202) y
// procesa con Claude después de responder. El tenant es siempre el de
// ASYGNUZ: este flujo es de la operación interna, no de los clientes del SaaS.
export async function POST(request: Request) {
  if (!validarBearerSecret(request.headers.get("authorization"), process.env.REUNIONES_N8N_SECRET)) {
    return Response.json({ error: "No autorizado." }, { status: 401 });
  }

  const validado = await bodyValido(request, ingresarReunionSchema);
  if (validado instanceof Response) return validado;
  const datos = validado.data;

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
