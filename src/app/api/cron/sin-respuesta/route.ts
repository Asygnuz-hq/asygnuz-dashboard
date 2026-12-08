import { claveCronValida, cronAutorizado } from "@/lib/cronAuth";
import { alertarClientesSinRespuesta } from "@/lib/whatsapp/seguimiento";

export const maxDuration = 60;

// GET /api/cron/sin-respuesta — pg_cron (Supabase) cada 15 minutos en horario
// laboral: avisa cuando un cliente lleva 2 horas hábiles sin respuesta.
export async function GET(request: Request) {
  if (!cronAutorizado(request) && !(await claveCronValida(request))) {
    return Response.json({ error: "No autorizado." }, { status: 401 });
  }
  try {
    return Response.json(await alertarClientesSinRespuesta());
  } catch (err) {
    console.error("[cron sin-respuesta]", err);
    return Response.json({ error: err instanceof Error ? err.message : "Falló la revisión." }, { status: 500 });
  }
}
