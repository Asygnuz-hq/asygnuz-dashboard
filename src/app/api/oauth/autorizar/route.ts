import { createClient } from "@/lib/supabase/server";
import { requireApruebaPropuestas } from "@/lib/propuestas/auth";
import { rolSegunModulos } from "@/lib/asistente/rol";
import { APP_URL, crearCodigo } from "@/lib/mcp/oauth";
import { urlDeRegreso, validarPedido } from "@/lib/mcp/autorizacion";

// POST /api/oauth/autorizar — la decisión de la pantalla de permiso.
// Solo desde el propio dashboard y con sesión: Permitir emite un código de un
// solo uso y vuelve a Claude; Cancelar vuelve con access_denied.
export async function POST(request: Request) {
  if (request.headers.get("origin") !== APP_URL) {
    return Response.json({ error: "Origen no permitido" }, { status: 403 });
  }
  const auth = await requireApruebaPropuestas();
  if (auth instanceof Response) return auth;

  const form = await request.formData();
  const campos = Object.fromEntries(
    ["client_id", "redirect_uri", "code_challenge", "code_challenge_method", "response_type", "state", "decision"].map((k) => {
      const v = form.get(k);
      return [k, typeof v === "string" ? v : undefined];
    })
  );
  const pedido = await validarPedido(campos);
  if ("error" in pedido) return Response.json({ error: pedido.error }, { status: 400 });

  if (campos.decision !== "permitir") {
    return Response.redirect(urlDeRegreso(pedido.redirectUri, { error: "access_denied", state: pedido.state }), 303);
  }

  const codigo = await crearCodigo({
    clientId: pedido.cliente.client_id,
    userId: auth.userId,
    tenantId: auth.tenantId,
    persona: auth.nombre || null,
    rol: await rolSegunModulos(await createClient()),
    redirectUri: pedido.redirectUri,
    codeChallenge: pedido.codeChallenge,
  });
  return Response.redirect(urlDeRegreso(pedido.redirectUri, { code: codigo, state: pedido.state, iss: APP_URL }), 303);
}
