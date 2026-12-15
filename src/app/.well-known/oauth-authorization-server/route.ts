import { CORS, metadatosServidor } from "@/lib/mcp/oauth";

// Metadatos del servidor de autorización (RFC 8414) del conector MCP.
export function GET() {
  return Response.json(metadatosServidor(), { headers: CORS });
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS });
}
