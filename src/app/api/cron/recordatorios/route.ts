import { claveCronValida, cronAutorizado } from "@/lib/cronAuth";
import { enviarRecordatoriosPendientes } from "@/lib/whatsapp/recordatorios";

export const maxDuration = 60;

// GET /api/cron/recordatorios — lo llama pg_cron (Supabase) cada minuto,
// solo cuando hay recordatorios vencidos. Envía los pendientes por WhatsApp.
export async function GET(request: Request) {
  if (!cronAutorizado(request) && !(await claveCronValida(request))) {
    return Response.json({ error: "No autorizado." }, { status: 401 });
  }
  try {
    return Response.json(await enviarRecordatoriosPendientes());
  } catch (err) {
    console.error("[cron recordatorios]", err);
    return Response.json({ error: err instanceof Error ? err.message : "Falló el envío." }, { status: 500 });
  }
}
