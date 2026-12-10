import { createAdminClient } from "@/lib/supabase/admin";
import { requireAsygnuzAdmin } from "@/lib/portal/adminAuth";
import { tenantIdValido } from "@/lib/portal/tenantId";
import { rutasDePieza, tipoDeRuta } from "@/lib/portal/piezasArchivos";
import { PERMISO_PUBLICAR } from "@/lib/meta/permisos";

// Una hora alcanza para ver y bajar; si se vence, se vuelve a abrir el detalle.
const VIGENCIA_SEGUNDOS = 3600;

// "Black Friday: 3 tips" → "black-friday-3-tips", para nombrar las descargas.
function slug(texto: string): string {
  return (
    texto
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 50) || "pieza"
  );
}

// GET /api/portal-admin/clientes/[tenantId]/contenido/[id]/archivos
// Los archivos de la pieza amarrada a una publicación de la parrilla (la
// portada y las láminas de un carrusel, en orden), con un link para verlos y
// otro que el navegador descarga con un nombre legible. Así se pueden bajar
// para publicar aunque se pierda el link de Drive. También las cuentas de
// Instagram del cliente (amarradas a su portal) para publicar desde aquí.
export async function GET(_request: Request, { params }: { params: Promise<{ tenantId: string; id: string }> }) {
  const { tenantId, id } = await params;
  if (!tenantIdValido(tenantId) || !tenantIdValido(id)) {
    return Response.json({ error: "id inválido" }, { status: 400 });
  }
  const auth = await requireAsygnuzAdmin();
  if (auth instanceof Response) return auth;

  const admin = createAdminClient();
  const { data: fila, error } = await admin
    .from("portal_contenido")
    // "*": pieza_id no existe hasta correr schema-portal-parrilla-v4.sql.
    .select("*")
    .eq("id", id)
    .eq("tenant_id", tenantId)
    .maybeSingle();
  if (error) return Response.json({ error: error.message }, { status: 500 });
  if (!fila) return Response.json({ error: "No encontrado." }, { status: 404 });
  if (!fila.pieza_id) return Response.json({ archivos: [], cuentas: [] });
  const cuentas = await cuentasDelCliente(admin, tenantId);

  const { data: pieza, error: errorPieza } = await admin
    .from("portal_piezas")
    // "*": extras no existe hasta correr el SQL del carrusel.
    .select("*")
    .eq("id", fila.pieza_id)
    .eq("tenant_id", tenantId)
    .maybeSingle();
  if (errorPieza) return Response.json({ error: errorPieza.message }, { status: 500 });
  if (!pieza) return Response.json({ archivos: [], cuentas });

  const rutas = rutasDePieza(pieza);
  const { data: firmadas, error: errorFirma } = await admin.storage
    .from("portal-archivos")
    .createSignedUrls(rutas, VIGENCIA_SEGUNDOS);
  if (errorFirma) return Response.json({ error: errorFirma.message }, { status: 500 });

  const base = [fila.fecha_publicacion, slug((fila.titulo as string) || (pieza.titulo as string) || "")]
    .filter(Boolean)
    .join("-");
  const archivos = rutas.flatMap((ruta, k) => {
    const url = firmadas?.[k]?.signedUrl;
    if (!url) return [];
    const extension = ruta.split(".").pop()?.toLowerCase() || "jpg";
    const nombre = rutas.length > 1 ? `${base}-${k + 1}.${extension}` : `${base}.${extension}`;
    // El parámetro download hace que Storage responda como adjunto con ese
    // nombre (el atributo download de <a> no sirve entre dominios).
    const descarga = `${url}${url.includes("?") ? "&" : "?"}download=${encodeURIComponent(nombre)}`;
    return [{ url, descarga, nombre, tipo: tipoDeRuta(ruta) }];
  });

  return Response.json({ archivos, cuentas });
}

// Nunca sale el token: solo si la cuenta puede publicar.
async function cuentasDelCliente(admin: ReturnType<typeof createAdminClient>, tenantId: string) {
  const { data: amarres } = await admin.from("portal_meta_conexiones").select("conexion_id").eq("tenant_id", tenantId);
  const ids = (amarres ?? []).map((a) => a.conexion_id as string);
  if (!ids.length) return [];
  const { data } = await admin
    .from("meta_conexiones")
    .select("id, cliente_nombre, instagram_username, instagram_access_token, instagram_scopes")
    .in("id", ids)
    .order("cliente_nombre");
  return (data ?? [])
    .filter((c) => c.instagram_access_token)
    .map((c) => ({
      id: c.id as string,
      nombre: c.cliente_nombre as string,
      usuario: (c.instagram_username as string | null) ?? null,
      puedePublicar: ((c.instagram_scopes as string[] | null) ?? []).includes(PERMISO_PUBLICAR),
    }));
}
