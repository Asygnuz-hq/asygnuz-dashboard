import { after } from "next/server";
import { validarBearerSecret } from "@/lib/bandeja/procesar";
import { procesarEventoWhatsApp } from "@/lib/whatsapp/procesar";

// Responder con el asistente puede tomar 30-60 s; se hace después de
// contestarle a Evolution.
export const maxDuration = 120;

// POST /api/whatsapp/evento
// Evolution API manda aquí los eventos del número del asistente. Se
// autentica con WHATSAPP_WEBHOOK_SECRET, por encabezado
// (Authorization: Bearer ...) o en la URL (?clave=...), según lo que
// permita la configuración del webhook en Evolution.
export async function POST(request: Request) {
  const secreto = process.env.WHATSAPP_WEBHOOK_SECRET;
  const claveUrl = new URL(request.url).searchParams.get("clave");
  const autorizado =
    validarBearerSecret(request.headers.get("authorization"), secreto) ||
    (claveUrl !== null && validarBearerSecret(`Bearer ${claveUrl}`, secreto));
  if (!autorizado) return Response.json({ error: "No autorizado." }, { status: 401 });

  const evento = await request.json().catch(() => null);
  if (!evento) return Response.json({ error: "Cuerpo inválido." }, { status: 400 });

  after(async () => {
    try {
      await procesarEventoWhatsApp(evento);
    } catch (err) {
      console.error("[whatsapp] evento", err);
    }
  });
  return Response.json({ ok: true });
}
