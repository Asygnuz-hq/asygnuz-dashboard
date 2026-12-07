import { createAdminClient } from "@/lib/supabase/admin";
import { requireApruebaPropuestas } from "@/lib/propuestas/auth";
import { contextoKaneo } from "@/lib/propuestas/procesar";
import type { ContextoKaneo } from "@/lib/propuestas/extraccion";

// GET /api/propuestas
// Lo que ve /aprobaciones: reuniones recientes, propuestas sin decidir y las
// listas de proyectos y personas de Kaneo para los selectores.
export async function GET() {
  const auth = await requireApruebaPropuestas();
  if (auth instanceof Response) return auth;

  const admin = createAdminClient();
  const [reuniones, propuestas] = await Promise.all([
    admin
      .from("ia_reuniones")
      .select("id, origen, titulo, fecha, enlace, estado, error, acta, creado_en, procesado_en")
      .eq("tenant_id", auth.tenantId)
      .order("creado_en", { ascending: false })
      .limit(30),
    admin
      .from("ia_propuestas")
      .select(
        "id, reunion_id, origen, titulo, descripcion, kaneo_project_id, kaneo_user_id, responsable_mencionado, fecha_limite, prioridad, cita, estado, error, creado_en"
      )
      .eq("tenant_id", auth.tenantId)
      .in("estado", ["pendiente", "error"])
      .order("creado_en", { ascending: true }),
  ]);
  if (reuniones.error || propuestas.error) {
    return Response.json({ error: (reuniones.error ?? propuestas.error)!.message }, { status: 500 });
  }

  // Sin Kaneo la bandeja se puede ver igual; solo no se puede aprobar.
  let kaneo: ContextoKaneo = { proyectos: [], personas: [] };
  let kaneoError: string | null = null;
  try {
    kaneo = await contextoKaneo(auth.tenantId);
  } catch (err) {
    console.error("[propuestas] no se pudo leer Kaneo", err);
    kaneoError = "No se pudo leer Kaneo. Revisa la conexión antes de aprobar.";
  }

  return Response.json({
    reuniones: reuniones.data,
    propuestas: propuestas.data,
    proyectos: kaneo.proyectos,
    personas: kaneo.personas,
    kaneoError,
  });
}
