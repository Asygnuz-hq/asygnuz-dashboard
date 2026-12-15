import crypto from "crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import type { RolAsistente } from "@/lib/asistente/rol";
import { generarTokenMcp, hashearTokenMcp, DURACION_TOKEN_MCP_MS } from "./tokens";

// OAuth 2.1 del conector MCP (supabase/schema-mcp-oauth.sql): lo que pide
// claude.ai para un conector personalizado. Cliente público + PKCE S256 +
// pantalla de permiso en el dashboard. Los tokens quedan en mcp_tokens.

export const APP_URL = (process.env.APP_URL ?? "https://app.asygnuz.com").replace(/\/$/, "");
export const RECURSO_MCP = `${APP_URL}/api/mcp`;
export const METADATOS_RECURSO = `${APP_URL}/.well-known/oauth-protected-resource/api/mcp`;

const DURACION_CODIGO_MS = 5 * 60 * 1000;
const DURACION_ACCESO_S = 30 * 24 * 60 * 60;
const MAX_CLIENTES_POR_HORA = 200;

// Para respuestas públicas (metadatos, registro, token): sin cookies, así que
// cualquier origen puede leerlas.
export const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, MCP-Protocol-Version",
};

export function errorOAuth(error: string, descripcion: string, status = 400) {
  return Response.json(
    { error, error_description: descripcion },
    { status, headers: { ...CORS, "Cache-Control": "no-store" } }
  );
}

// Solo Claude: claude.ai / claude.com por https, o el propio computador
// (Claude Code y la app de escritorio abren un puerto local para recibir el código).
export function redirectPermitido(uri: string): boolean {
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    return false;
  }
  if (url.hash || url.username || url.password) return false;
  if (url.protocol === "https:") return url.hostname === "claude.ai" || url.hostname === "claude.com";
  if (url.protocol === "http:") return url.hostname === "localhost" || url.hostname === "127.0.0.1";
  return false;
}

export function metadatosServidor() {
  return {
    issuer: APP_URL,
    authorization_endpoint: `${APP_URL}/asistente/autorizar`,
    token_endpoint: `${APP_URL}/api/oauth/token`,
    registration_endpoint: `${APP_URL}/api/oauth/registro`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    scopes_supported: ["asistente"],
  };
}

export function metadatosRecurso() {
  return {
    resource: RECURSO_MCP,
    authorization_servers: [APP_URL],
    bearer_methods_supported: ["header"],
    scopes_supported: ["asistente"],
    resource_name: "Asistente de ASYGNUZ",
  };
}

export type Cliente = { client_id: string; nombre: string | null; redirect_uris: string[] };

export async function leerCliente(clientId: string): Promise<Cliente | null> {
  if (!clientId || clientId.length > 100) return null;
  const { data } = await createAdminClient()
    .from("mcp_oauth_clientes")
    .select("client_id, nombre, redirect_uris")
    .eq("client_id", clientId)
    .maybeSingle();
  return (data as Cliente | null) ?? null;
}

export async function registrarCliente(redirectUris: string[], nombre: string | null): Promise<Cliente | { error: string }> {
  const admin = createAdminClient();
  // El registro es público: un tope para que nadie llene la tabla.
  const { count } = await admin
    .from("mcp_oauth_clientes")
    .select("client_id", { count: "exact", head: true })
    .gte("creado_en", new Date(Date.now() - 3600_000).toISOString());
  if ((count ?? 0) >= MAX_CLIENTES_POR_HORA) return { error: "Demasiados registros. Intenta en una hora." };

  const cliente: Cliente = {
    client_id: `asg_cli_${crypto.randomBytes(16).toString("hex")}`,
    nombre: nombre?.trim().slice(0, 100) || null,
    redirect_uris: redirectUris,
  };
  const { error } = await admin.from("mcp_oauth_clientes").insert(cliente);
  if (error) return { error: error.message };
  return cliente;
}

const sha256 = (texto: string) => crypto.createHash("sha256").update(texto).digest("hex");

export async function crearCodigo(datos: {
  clientId: string;
  userId: string;
  tenantId: string;
  persona: string | null;
  rol: RolAsistente;
  redirectUri: string;
  codeChallenge: string;
}): Promise<string> {
  const admin = createAdminClient();
  await admin.from("mcp_oauth_codigos").delete().lt("expira_en", new Date().toISOString());
  const codigo = crypto.randomBytes(32).toString("base64url");
  const { error } = await admin.from("mcp_oauth_codigos").insert({
    codigo_hash: sha256(codigo),
    client_id: datos.clientId,
    user_id: datos.userId,
    tenant_id: datos.tenantId,
    persona: datos.persona,
    rol: datos.rol,
    redirect_uri: datos.redirectUri,
    code_challenge: datos.codeChallenge,
    expira_en: new Date(Date.now() + DURACION_CODIGO_MS).toISOString(),
  });
  if (error) throw new Error(error.message);
  return codigo;
}

function pkceValido(verifier: string, challenge: string): boolean {
  if (!/^[A-Za-z0-9\-._~]{43,128}$/.test(verifier)) return false;
  const calculado = crypto.createHash("sha256").update(verifier).digest("base64url");
  const a = Buffer.from(calculado);
  const b = Buffer.from(challenge);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export type TokensEmitidos = { access_token: string; token_type: "Bearer"; expires_in: number; refresh_token: string; scope: string };

function generarRefresh() {
  const refresh = `asg_ref_${crypto.randomBytes(32).toString("hex")}`;
  return { refresh, hash: hashearTokenMcp(refresh) };
}

// authorization_code → token. El código se marca usado ANTES de emitir: si
// llega dos veces, la segunda falla.
export async function canjearCodigo(p: {
  codigo: string;
  clientId: string;
  redirectUri: string;
  verifier: string;
}): Promise<TokensEmitidos | null> {
  const admin = createAdminClient();
  const { data: fila } = await admin
    .from("mcp_oauth_codigos")
    .update({ usado_en: new Date().toISOString() })
    .eq("codigo_hash", sha256(p.codigo))
    .is("usado_en", null)
    .gt("expira_en", new Date().toISOString())
    .select("client_id, user_id, tenant_id, persona, rol, redirect_uri, code_challenge")
    .maybeSingle();
  if (!fila) return null;
  if (fila.client_id !== p.clientId || fila.redirect_uri !== p.redirectUri) return null;
  if (!pkceValido(p.verifier, fila.code_challenge as string)) return null;

  const cliente = await leerCliente(p.clientId);
  const { token, prefijo, hash } = generarTokenMcp();
  const { refresh, hash: refreshHash } = generarRefresh();
  const { error } = await admin.from("mcp_tokens").insert({
    user_id: fila.user_id,
    tenant_id: fila.tenant_id,
    nombre: cliente?.nombre ? `${cliente.nombre} (inicio de sesión)` : "Claude (inicio de sesión)",
    persona: fila.persona,
    rol: fila.rol,
    token_hash: hash,
    prefijo,
    expira_en: new Date(Date.now() + DURACION_ACCESO_S * 1000).toISOString(),
    client_id: p.clientId,
    refresh_hash: refreshHash,
    refresh_expira_en: new Date(Date.now() + DURACION_TOKEN_MCP_MS).toISOString(),
  });
  if (error) throw new Error(error.message);
  return { access_token: token, token_type: "Bearer", expires_in: DURACION_ACCESO_S, refresh_token: refresh, scope: "asistente" };
}

// refresh_token → token nuevo. Cambia el token y el de refresco en la misma
// fila (la revocación en /asistente sigue valiendo). Revocado o vencido: no.
export async function refrescar(p: { refresh: string; clientId: string }): Promise<TokensEmitidos | null> {
  const admin = createAdminClient();
  const ahora = new Date().toISOString();
  const { token, prefijo, hash } = generarTokenMcp();
  const { refresh, hash: refreshHash } = generarRefresh();
  const { data } = await admin
    .from("mcp_tokens")
    .update({
      token_hash: hash,
      prefijo,
      expira_en: new Date(Date.now() + DURACION_ACCESO_S * 1000).toISOString(),
      refresh_hash: refreshHash,
    })
    .eq("refresh_hash", hashearTokenMcp(p.refresh))
    .eq("client_id", p.clientId)
    .is("revocado_en", null)
    .gt("refresh_expira_en", ahora)
    .select("id")
    .maybeSingle();
  if (!data) return null;
  return { access_token: token, token_type: "Bearer", expires_in: DURACION_ACCESO_S, refresh_token: refresh, scope: "asistente" };
}
