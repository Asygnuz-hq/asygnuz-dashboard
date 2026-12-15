import { CORS, metadatosRecurso } from "@/lib/mcp/oauth";

// Metadatos del recurso protegido (RFC 9728): dónde iniciar sesión para usar
// el conector MCP. Claude los pide al recibir un 401 de /api/mcp.
export function GET() {
  return Response.json(metadatosRecurso(), { headers: CORS });
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS });
}
