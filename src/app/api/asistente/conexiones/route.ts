import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { bodyValido } from "@/lib/api/validarBody";
import { requireApruebaPropuestas } from "@/lib/propuestas/auth";
import { rolSegunModulos } from "@/lib/asistente/rol";
import { DURACION_TOKEN_MCP_MS, MAXIMO_TOKENS_ACTIVOS, generarTokenMcp } from "@/lib/mcp/tokens";

const URL_MCP = `${(process.env.APP_URL ?? "https://app.asygnuz.com").replace(/\/$/, "")}/api/mcp`;
const FALTA_SQL = "Falta correr supabase/schema-mcp-asistente.sql en Supabase.";

const crearSchema = z.object({ nombre: z.string().trim().min(1, "ponle un nombre").max(60) });

// GET /api/asistente/conexiones
// Las conexiones con Claude (tokens MCP) de quien está en sesión. Nunca el token.
export async function GET() {
  const auth = await requireApruebaPropuestas();
  if (auth instanceof Response) return auth;

  const { data, error } = await createAdminClient()
    .from("mcp_tokens")
    .select("id, nombre, prefijo, rol, creado_en, expira_en, ultimo_uso_en, revocado_en")
    .eq("user_id", auth.userId)
    .order("creado_en", { ascending: false })
    .limit(20);
  if (error) {
    return Response.json({ error: /mcp_tokens/.test(error.message) ? FALTA_SQL : error.message }, { status: 500 });
  }
  return Response.json({ conexiones: data ?? [], url: URL_MCP });
}

// POST /api/asistente/conexiones
// Crea un token para conectar Claude. Se muestra UNA sola vez; se guarda el hash.
// El token ve lo mismo que la persona ve hoy en el asistente (su rol).
export async function POST(request: Request) {
  const auth = await requireApruebaPropuestas();
  if (auth instanceof Response) return auth;
  const validado = await bodyValido(request, crearSchema);
  if (validado instanceof Response) return validado;

  const admin = createAdminClient();
  const { count, error: errorConteo } = await admin
    .from("mcp_tokens")
    .select("id", { count: "exact", head: true })
    .eq("user_id", auth.userId)
    .is("revocado_en", null)
    .gt("expira_en", new Date().toISOString());
  if (errorConteo) {
    return Response.json({ error: /mcp_tokens/.test(errorConteo.message) ? FALTA_SQL : errorConteo.message }, { status: 500 });
  }
  if ((count ?? 0) >= MAXIMO_TOKENS_ACTIVOS) {
    return Response.json({ error: `Ya tienes ${MAXIMO_TOKENS_ACTIVOS} conexiones activas. Revoca una antes de crear otra.` }, { status: 409 });
  }

  const rol = await rolSegunModulos(await createClient());
  const { token, prefijo, hash } = generarTokenMcp();
  const { data, error } = await admin
    .from("mcp_tokens")
    .insert({
      user_id: auth.userId,
      tenant_id: auth.tenantId,
      nombre: validado.data.nombre,
      persona: auth.nombre || null,
      rol,
      token_hash: hash,
      prefijo,
      expira_en: new Date(Date.now() + DURACION_TOKEN_MCP_MS).toISOString(),
    })
    .select("id, nombre, prefijo, rol, creado_en, expira_en, ultimo_uso_en, revocado_en")
    .single();
  if (error) return Response.json({ error: error.message }, { status: 500 });

  return Response.json({
    conexion: data,
    token,
    comando: `claude mcp add --transport http --scope user asygnuz ${URL_MCP} --header "Authorization: Bearer ${token}"`,
  });
}
