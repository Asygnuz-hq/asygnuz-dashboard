import { CORS, errorOAuth, redirectPermitido, registrarCliente } from "@/lib/mcp/oauth";

// POST /api/oauth/registro — registro dinámico de clientes (RFC 7591).
// Cliente público (sin secreto): lo que protege es PKCE, que las direcciones
// de regreso sean de Claude y la pantalla de permiso del dashboard.
export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as {
    redirect_uris?: unknown;
    client_name?: unknown;
    token_endpoint_auth_method?: unknown;
  } | null;
  const uris = Array.isArray(body?.redirect_uris) ? body.redirect_uris : [];
  if (!uris.length || uris.length > 10 || !uris.every((u) => typeof u === "string" && u.length <= 500)) {
    return errorOAuth("invalid_redirect_uri", "Faltan redirect_uris válidas.");
  }
  if (!uris.every((u) => redirectPermitido(u as string))) {
    return errorOAuth("invalid_redirect_uri", "Solo se aceptan direcciones de regreso de claude.ai, claude.com o localhost.");
  }
  if (body?.token_endpoint_auth_method && body.token_endpoint_auth_method !== "none") {
    return errorOAuth("invalid_client_metadata", "Solo clientes públicos (token_endpoint_auth_method: none).");
  }

  const cliente = await registrarCliente(uris as string[], typeof body?.client_name === "string" ? body.client_name : null);
  if ("error" in cliente) return errorOAuth("temporarily_unavailable", cliente.error, 503);

  return Response.json(
    {
      client_id: cliente.client_id,
      client_id_issued_at: Math.floor(Date.now() / 1000),
      client_name: cliente.nombre ?? undefined,
      redirect_uris: cliente.redirect_uris,
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
    },
    { status: 201, headers: { ...CORS, "Cache-Control": "no-store" } }
  );
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS });
}
