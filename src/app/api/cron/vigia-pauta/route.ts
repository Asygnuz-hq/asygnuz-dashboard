import { cronAutorizado } from "@/lib/cronAuth";
import { ejecutarVigia } from "@/lib/informe/vigia";

export const maxDuration = 300;

// GET /api/cron/vigia-pauta — Vercel lo llama todos los días a las 13:30 UTC
// (8:30 a. m. en Colombia): revisa las campañas activas con reglas fijas y
// avisa por WhatsApp a los admins solo de las alertas nuevas del día.
export async function GET(request: Request) {
  if (!cronAutorizado(request)) return Response.json({ error: "No autorizado." }, { status: 401 });
  try {
    return Response.json(await ejecutarVigia());
  } catch (err) {
    console.error("[cron vigia-pauta]", err);
    return Response.json({ error: err instanceof Error ? err.message : "Falló el vigía." }, { status: 500 });
  }
}
