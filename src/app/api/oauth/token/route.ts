import { CORS, canjearCodigo, errorOAuth, refrescar } from "@/lib/mcp/oauth";

// POST /api/oauth/token — canje del código (con PKCE) y renovación del token.
export async function POST(request: Request) {
  const tipo = request.headers.get("content-type") ?? "";
  let p: Record<string, string>;
  try {
    p = tipo.includes("application/json")
      ? ((await request.json()) as Record<string, string>)
      : Object.fromEntries(new URLSearchParams(await request.text()));
  } catch {
    return errorOAuth("invalid_request", "Cuerpo ilegible.");
  }
  const texto = (k: string) => (typeof p[k] === "string" ? p[k] : "");

  try {
    if (p.grant_type === "authorization_code") {
      if (!texto("code") || !texto("client_id") || !texto("code_verifier") || !texto("redirect_uri")) {
        return errorOAuth("invalid_request", "Faltan code, client_id, code_verifier o redirect_uri.");
      }
      const tokens = await canjearCodigo({
        codigo: texto("code"),
        clientId: texto("client_id"),
        redirectUri: texto("redirect_uri"),
        verifier: texto("code_verifier"),
      });
      if (!tokens) return errorOAuth("invalid_grant", "Código inválido, vencido o ya usado.");
      return Response.json(tokens, { headers: { ...CORS, "Cache-Control": "no-store" } });
    }

    if (p.grant_type === "refresh_token") {
      if (!texto("refresh_token") || !texto("client_id")) {
        return errorOAuth("invalid_request", "Faltan refresh_token o client_id.");
      }
      const tokens = await refrescar({ refresh: texto("refresh_token"), clientId: texto("client_id") });
      if (!tokens) return errorOAuth("invalid_grant", "Token de refresco inválido, vencido o revocado.");
      return Response.json(tokens, { headers: { ...CORS, "Cache-Control": "no-store" } });
    }
  } catch (err) {
    console.error("[oauth] token", err);
    return errorOAuth("server_error", "No se pudo emitir el token.", 500);
  }

  return errorOAuth("unsupported_grant_type", "Usa authorization_code o refresh_token.");
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS });
}
