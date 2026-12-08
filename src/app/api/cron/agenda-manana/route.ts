import { claveCronValida, cronAutorizado } from "@/lib/cronAuth";
import { agendaDeLaManana } from "@/lib/whatsapp/recordatorios";

export const maxDuration = 120;

// GET /api/cron/agenda-manana — pg_cron (Supabase) a las 8:00 a. m. de
// Colombia, de lunes a viernes: publica la agenda del día en los grupos
// internos en modo Activo.
export async function GET(request: Request) {
  if (!cronAutorizado(request) && !(await claveCronValida(request))) {
    return Response.json({ error: "No autorizado." }, { status: 401 });
  }
  try {
    return Response.json(await agendaDeLaManana());
  } catch (err) {
    console.error("[cron agenda-manana]", err);
    return Response.json({ error: err instanceof Error ? err.message : "Falló la agenda." }, { status: 500 });
  }
}
