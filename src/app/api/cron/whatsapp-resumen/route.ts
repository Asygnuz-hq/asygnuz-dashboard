import { cronAutorizado } from "@/lib/cronAuth";
import { resumenDiarioWhatsApp } from "@/lib/whatsapp/resumen";

export const maxDuration = 300;

// GET /api/cron/whatsapp-resumen — Vercel lo llama a las 00:00 UTC (7 p. m.
// en Colombia): resume cada grupo configurado, avisa a los admins y borra
// los mensajes de más de 90 días.
export async function GET(request: Request) {
  if (!cronAutorizado(request)) return Response.json({ error: "No autorizado." }, { status: 401 });
  try {
    return Response.json(await resumenDiarioWhatsApp());
  } catch (err) {
    console.error("[cron whatsapp-resumen]", err);
    return Response.json({ error: err instanceof Error ? err.message : "Falló el resumen." }, { status: 500 });
  }
}
