import crypto from "crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import type { RolAsistente } from "@/lib/asistente/rol";

// Tokens del conector MCP del asistente (supabase/schema-mcp-asistente.sql).
// Distintos de los de la bandeja y los portales (tokens_agente): un token de
// esos no entra aquí, ni uno de aquí allá.

export const PREFIJO_TOKEN_MCP = "asg_mcp_";
// Da lectura de Kaneo, aprobaciones y (según el rol) pauta: que no viva para siempre.
export const DURACION_TOKEN_MCP_MS = 90 * 24 * 60 * 60 * 1000;
export const MAXIMO_TOKENS_ACTIVOS = 5;

export type PrincipalMcp = {
  tokenId: string;
  userId: string;
  tenantId: string;
  persona: string;
  rol: RolAsistente;
  // Módulos que la persona ve HOY en el dashboard (organización ∩ persona).
  modulos: Record<string, boolean>;
  // Lo mismo que gestiona_portales(): portales de clientes y bandeja de Instagram.
  gestionaPortales: boolean;
};

const MODULOS = ["financiero", "marketing_pauta", "crm", "operacion", "nomina", "portal_cliente"];

// Lo mismo que modulos_habilitados_tenant() (schema-permisos-persona.sql),
// pero para una persona dada y sin sesión: sin modulos_permitidos ve lo de su
// organización; con ellos, solo los módulos que estén en ambos lados.
export function modulosDePersona(
  delTenant: Record<string, unknown> | null,
  permitidos: unknown
): Record<string, boolean> {
  const tenant = delTenant ?? {};
  const salida: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(tenant)) {
    if (!MODULOS.includes(k)) {
      salida[k] = v === true;
      continue;
    }
    const permitido =
      permitidos === null || permitidos === undefined
        ? true
        : Array.isArray(permitidos)
          ? permitidos.includes(k)
          : typeof permitidos === "object" && k in (permitidos as object);
    salida[k] = v === true && permitido;
  }
  return salida;
}

// Igual que rolSegunModulos, a partir de los módulos ya calculados.
export function rolDesdeModulos(m: Record<string, boolean>): RolAsistente {
  if (m.financiero) return "admin";
  if (m.marketing_pauta) return "pm";
  return "equipo";
}

export function hashearTokenMcp(token: string): string {
  return crypto.createHash("sha256").update(token.trim()).digest("hex");
}

export function generarTokenMcp(): { token: string; prefijo: string; hash: string } {
  const token = `${PREFIJO_TOKEN_MCP}${crypto.randomBytes(32).toString("hex")}`;
  return { token, prefijo: `${token.slice(0, 14)}…`, hash: hashearTokenMcp(token) };
}

// Quién llama, a partir del encabezado Authorization. null = no entra.
// Se revisa en cada llamada que la persona siga pudiendo aprobar propuestas y
// siga en el mismo tenant: quitarle el permiso en el dashboard corta el acceso.
export async function autenticarMcp(encabezado: string | null): Promise<PrincipalMcp | null> {
  const token = encabezado?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!token || !token.startsWith(PREFIJO_TOKEN_MCP)) return null;

  const admin = createAdminClient();
  const { data: fila } = await admin
    .from("mcp_tokens")
    .select("id, user_id, tenant_id, persona, rol, expira_en, revocado_en")
    .eq("token_hash", hashearTokenMcp(token))
    .maybeSingle();
  if (!fila || fila.revocado_en || !(Date.parse(fila.expira_en as string) > Date.now())) return null;

  const { data: perfil } = await admin
    .from("profiles")
    .select("tenant_id, aprueba_propuestas, modulos_permitidos, gestiona_portales")
    .eq("id", fila.user_id)
    .maybeSingle();
  if (!perfil?.aprueba_propuestas || perfil.tenant_id !== fila.tenant_id) return null;
  const { data: tenant } = await admin.from("tenants").select("modulos_habilitados").eq("id", fila.tenant_id).maybeSingle();
  const modulos = modulosDePersona(tenant?.modulos_habilitados as Record<string, unknown> | null, perfil.modulos_permitidos);

  await admin.from("mcp_tokens").update({ ultimo_uso_en: new Date().toISOString() }).eq("id", fila.id);

  return {
    tokenId: fila.id as string,
    userId: fila.user_id as string,
    tenantId: fila.tenant_id as string,
    persona: (fila.persona as string | null) || "Alguien del equipo",
    // El rol se recalcula en cada llamada: si le quitan Financiero, deja de ver pauta y plata.
    rol: rolDesdeModulos(modulos),
    modulos,
    gestionaPortales: perfil.gestiona_portales === true,
  };
}
