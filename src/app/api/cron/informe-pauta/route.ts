import { cronAutorizado } from "@/lib/cronAuth";
import { generarInformeSemanal } from "@/lib/informe/semanal";

export const maxDuration = 300;

// GET /api/cron/informe-pauta — Vercel lo llama los lunes a las 13:00 UTC
// (8 a. m. en Colombia): informe de la semana que terminó, guardado en el
// dashboard y enviado por WhatsApp si el número del asistente está conectado.
export async function GET(request: Request) {
  if (!cronAutorizado(request)) return Response.json({ error: "No autorizado." }, { status: 401 });
  try {
    return Response.json(await generarInformeSemanal());
  } catch (err) {
    console.error("[cron informe-pauta]", err);
    return Response.json({ error: err instanceof Error ? err.message : "Falló el informe." }, { status: 500 });
  }
}
