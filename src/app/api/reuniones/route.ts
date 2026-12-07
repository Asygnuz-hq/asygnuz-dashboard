import { after } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { bodyValido } from "@/lib/api/validarBody";
import { requireApruebaPropuestas } from "@/lib/propuestas/auth";
import { reunionManualSchema } from "@/lib/propuestas/schemas";
import { procesarReunion } from "@/lib/propuestas/procesar";

export const maxDuration = 300;

// POST /api/reuniones
// Pegar una transcripción a mano desde /aprobaciones. Sirve mientras n8n no
// está conectado, y para reuniones que no quedaron en la carpeta.
export async function POST(request: Request) {
  const auth = await requireApruebaPropuestas();
  if (auth instanceof Response) return auth;

  const validado = await bodyValido(request, reunionManualSchema);
  if (validado instanceof Response) return validado;

  const { data: reunion, error } = await createAdminClient()
    .from("ia_reuniones")
    .insert({
      tenant_id: auth.tenantId,
      origen: "manual",
      titulo: validado.data.titulo,
      fecha: validado.data.fecha ?? null,
      transcripcion: validado.data.transcripcion,
    })
    .select("id")
    .single();
  if (error) return Response.json({ error: error.message }, { status: 500 });

  after(() => procesarReunion(reunion.id));
  return Response.json({ reunion_id: reunion.id, estado: "recibida" }, { status: 202 });
}
