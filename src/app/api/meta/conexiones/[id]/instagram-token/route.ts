import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireAsygnuzAdmin } from "@/lib/portal/adminAuth";
import { tenantIdValido as uuidValido } from "@/lib/portal/tenantId";
import { bodyValido } from "@/lib/api/validarBody";
import { fetchInstagramMe, suscribirInstagramAAvisos } from "@/lib/meta/client";
import { PERMISO_PUBLICAR, PERMISOS_INSTAGRAM_BASE } from "@/lib/meta/permisos";

const schema = z.object({
  token: z
    .string()
    .trim()
    .min(40, "Ese token es muy corto: copia el token completo.")
    .max(1000)
    .regex(/^[A-Za-z0-9_\-|.]+$/, "El token tiene caracteres raros: cópialo de nuevo sin espacios."),
});

// ¿El token trae el permiso de publicar? Meta no deja leer los permisos de
// un token de Instagram sin credenciales de la app; el límite de
// publicaciones solo responde con instagram_business_content_publish.
async function puedePublicar(token: string): Promise<boolean> {
  const url = new URL("https://graph.instagram.com/v21.0/me/content_publishing_limit");
  url.searchParams.set("fields", "quota_usage");
  url.searchParams.set("access_token", token);
  const res = await fetch(url, { cache: "no-store" }).catch(() => null);
  if (!res) return false;
  const data = await res.json().catch(() => ({}));
  return res.ok && !data?.error;
}

// POST /api/meta/conexiones/[id]/instagram-token
// Guarda en la conexión de un cliente el token que se genera en
// developers.facebook.com → app → Instagram → Generar tokens (la cuenta del
// cliente es evaluadora de la app). Sirve para darle el permiso de publicar
// sin reconectar. El token nunca vuelve al navegador.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!uuidValido(id)) return Response.json({ error: "id inválido" }, { status: 400 });
  const auth = await requireAsygnuzAdmin();
  if (auth instanceof Response) return auth;

  const validado = await bodyValido(request, schema);
  if (validado instanceof Response) return validado;
  const { token } = validado.data;

  const admin = createAdminClient();
  const { data: conexion } = await admin
    .from("meta_conexiones")
    .select("id, cliente_nombre, instagram_business_id, instagram_username")
    .eq("id", id)
    .maybeSingle();
  if (!conexion) return Response.json({ error: "Conexión no encontrada." }, { status: 404 });

  let me: Awaited<ReturnType<typeof fetchInstagramMe>>;
  try {
    me = await fetchInstagramMe(token);
  } catch {
    return Response.json(
      { error: "Instagram no reconoce ese token. Genera uno nuevo en developers.facebook.com y pégalo completo." },
      { status: 400 }
    );
  }

  // No pisar la cuenta de un cliente con el token de otra.
  if (conexion.instagram_business_id && conexion.instagram_business_id !== me.id) {
    return Response.json(
      {
        error: `Ese token es de @${me.username ?? "otra cuenta"}, pero ${conexion.cliente_nombre} está conectado con @${
          conexion.instagram_username ?? "otra cuenta"
        }.`,
      },
      { status: 409 }
    );
  }

  const publica = await puedePublicar(token);
  const { error } = await admin
    .from("meta_conexiones")
    .update({
      instagram_access_token: token,
      instagram_business_id: me.id,
      instagram_user_id: me.userId,
      instagram_username: me.username,
      // El vencimiento real lo pone el cron diario al refrescarlo.
      instagram_token_expira_en: null,
      instagram_scopes: publica ? [...PERMISOS_INSTAGRAM_BASE, PERMISO_PUBLICAR] : PERMISOS_INSTAGRAM_BASE,
      actualizado_en: new Date().toISOString(),
    })
    .eq("id", id);
  if (error) return Response.json({ error: error.message }, { status: 500 });

  // Para que la Bandeja siga recibiendo comentarios y DMs con el token nuevo.
  await suscribirInstagramAAvisos(token).catch(() => null);

  return Response.json({
    usuario: me.username,
    puedePublicar: publica,
    mensaje: publica
      ? `Listo: @${me.username ?? ""} ya puede publicar desde la parrilla.`
      : `Se guardó el token de @${me.username ?? ""}, pero no trae el permiso de publicar. Activa instagram_business_content_publish en la app y genera el token otra vez.`,
  });
}
