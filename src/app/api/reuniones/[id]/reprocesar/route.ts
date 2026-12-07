import { after } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { tenantIdValido as uuidValido } from "@/lib/portal/tenantId";
import { requireApruebaPropuestas } from "@/lib/propuestas/auth";
import { procesarReunion } from "@/lib/propuestas/procesar";

export const maxDuration = 300;

// POST /api/reuniones/[id]/reprocesar
// Solo para reuniones que quedaron en error (sin clave de Claude, Kaneo caído…).
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!uuidValido(id)) return Response.json({ error: "id inválido" }, { status: 400 });

  const auth = await requireApruebaPropuestas();
  if (auth instanceof Response) return auth;

  const { data: reunion } = await createAdminClient()
    .from("ia_reuniones")
    .select("id, estado")
    .eq("id", id)
    .eq("tenant_id", auth.tenantId)
    .maybeSingle();
  if (!reunion) return Response.json({ error: "Reunión no encontrada." }, { status: 404 });
  if (reunion.estado !== "error") {
    return Response.json({ error: "Solo se reprocesan reuniones con error." }, { status: 409 });
  }

  after(() => procesarReunion(reunion.id));
  return Response.json({ reunion_id: reunion.id, estado: "recibida" }, { status: 202 });
}
