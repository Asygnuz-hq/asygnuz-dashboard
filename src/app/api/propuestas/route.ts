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
  // solicitante y grupo no existen hasta correr schema-propuestas-solicitante.sql:
  // sin ellas la bandeja se sigue viendo, solo sin quién pidió.
  const pedirPropuestas = (conSolicitante: boolean) =>
    admin
      .from("ia_propuestas")
      .select(
        `id, reunion_id, origen, titulo, descripcion, kaneo_project_id, kaneo_user_id, responsable_mencionado, fecha_limite, prioridad, cita, estado, error, creado_en${conSolicitante ? ", solicitante, grupo" : ""}`
      )
      .eq("tenant_id", auth.tenantId)
      .in("estado", ["pendiente", "error"])
      .order("creado_en", { ascending: true });
  // Las reuniones de verdad y los resúmenes diarios de WhatsApp van en listas
  // aparte: los resúmenes son varios por día y, juntos, sacaban de la
  // pantalla a las reuniones (y a sus tareas pendientes) en menos de una semana.
  const columnasReunion = "id, origen, titulo, fecha, enlace, estado, error, acta, creado_en, procesado_en";
  const pedirReuniones = (deWhatsapp: boolean, limite: number) => {
    const consulta = admin.from("ia_reuniones").select(columnasReunion).eq("tenant_id", auth.tenantId);
    return (deWhatsapp ? consulta.eq("origen", "whatsapp") : consulta.neq("origen", "whatsapp"))
      .order("creado_en", { ascending: false })
      .limit(limite);
  };
  const [reales, resumenes, primerIntento] = await Promise.all([
    pedirReuniones(false, 30),
    pedirReuniones(true, 10),
    pedirPropuestas(true),
  ]);
  const propuestas =
    primerIntento.error && /solicitante|grupo/.test(primerIntento.error.message)
      ? await pedirPropuestas(false)
      : primerIntento;
  const fallo = reales.error ?? resumenes.error ?? propuestas.error;
  if (fallo) return Response.json({ error: fallo.message }, { status: 500 });

  // Una reunión con tareas sin decidir se muestra siempre, por vieja que sea:
  // sus tareas solo se ven bajo ella.
  const reuniones = [...(reales.data ?? []), ...(resumenes.data ?? [])];
  const vistas = new Set(reuniones.map((r) => r.id));
  const faltantes = [
    ...new Set(
      ((propuestas.data ?? []) as unknown as { reunion_id: string | null }[])
        .map((p) => p.reunion_id)
        .filter((id): id is string => !!id && !vistas.has(id))
    ),
  ];
  if (faltantes.length) {
    const { data, error } = await admin
      .from("ia_reuniones")
      .select(columnasReunion)
      .eq("tenant_id", auth.tenantId)
      .in("id", faltantes);
    if (error) return Response.json({ error: error.message }, { status: 500 });
    reuniones.push(...(data ?? []));
  }
  reuniones.sort((a, b) => (a.creado_en < b.creado_en ? 1 : -1));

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
    reuniones,
    propuestas: propuestas.data,
    proyectos: kaneo.proyectos,
    personas: kaneo.personas,
    kaneoError,
  });
}
