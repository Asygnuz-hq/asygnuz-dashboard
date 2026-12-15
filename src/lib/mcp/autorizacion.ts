import { leerCliente, type Cliente } from "./oauth";

// Parámetros de /asistente/autorizar (la pantalla de permiso). Se validan en
// la página y otra vez al decidir: nunca se redirige a una dirección que el
// cliente no registró.
export type PedidoAutorizacion = {
  cliente: Cliente;
  redirectUri: string;
  codeChallenge: string;
  state: string | null;
};

export async function validarPedido(p: Record<string, string | undefined>): Promise<PedidoAutorizacion | { error: string }> {
  const cliente = await leerCliente(p.client_id ?? "");
  if (!cliente) return { error: "Esta conexión no está registrada. Vuelve a agregar el conector en Claude." };
  const redirectUri = p.redirect_uri ?? "";
  if (!cliente.redirect_uris.includes(redirectUri)) return { error: "La dirección de regreso no coincide con la registrada." };
  if ((p.response_type ?? "") !== "code") return { error: "Tipo de respuesta no soportado." };
  if ((p.code_challenge_method ?? "") !== "S256") return { error: "Falta PKCE (S256)." };
  const codeChallenge = p.code_challenge ?? "";
  if (!/^[A-Za-z0-9\-_]{43,128}$/.test(codeChallenge)) return { error: "code_challenge inválido." };
  const state = p.state ?? null;
  if (state && state.length > 1000) return { error: "state demasiado largo." };
  return { cliente, redirectUri, codeChallenge, state };
}

export function urlDeRegreso(redirectUri: string, params: Record<string, string | null>) {
  const url = new URL(redirectUri);
  for (const [k, v] of Object.entries(params)) if (v) url.searchParams.set(k, v);
  return url.toString();
}
