import { autenticarMcp } from "@/lib/mcp/tokens";
import { atenderMensaje } from "@/lib/mcp/servidor";

// Varias herramientas consultan Kaneo y Meta a la vez: puede tardar.
export const maxDuration = 120;
export const dynamic = "force-dynamic";

const MAX_BYTES = 1024 * 1024;
const APP_URL = (process.env.APP_URL ?? "https://app.asygnuz.com").replace(/\/$/, "");

// POST /api/mcp
// Conector MCP del asistente para Claude (Streamable HTTP sin estado). Entra
// solo con un token de /asistente → "Conectar con Claude"; las cookies del
// navegador no cuentan. Guía: docs/mcp-asistente.md
export async function POST(request: Request) {
  // Una página de otro sitio no puede usar el conector desde el navegador.
  const origen = request.headers.get("origin");
  if (origen && origen !== APP_URL) {
    return Response.json({ error: "Origen no permitido" }, { status: 403 });
  }

  const principal = await autenticarMcp(request.headers.get("authorization"));
  if (!principal) {
    return Response.json(
      { error: "Token inválido, vencido o revocado. Genera uno en /asistente → Conectar con Claude." },
      { status: 401, headers: { "WWW-Authenticate": 'Bearer realm="asygnuz-mcp"' } }
    );
  }

  const texto = await request.text();
  if (texto.length > MAX_BYTES) return Response.json({ error: "Mensaje demasiado grande" }, { status: 413 });

  let mensaje: unknown;
  try {
    mensaje = JSON.parse(texto);
  } catch {
    return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "JSON inválido" } }, { status: 400 });
  }

  const respuesta = await atenderMensaje(principal, mensaje);
  if (!respuesta) return new Response(null, { status: 202 });
  return Response.json(respuesta);
}

// Sin sesiones ni SSE: el cliente trabaja solo con POST.
export function GET() {
  return Response.json({ error: "Método no permitido" }, { status: 405, headers: { Allow: "POST" } });
}

export const DELETE = GET;
