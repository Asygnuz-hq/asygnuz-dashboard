import { createAdminClient } from "@/lib/supabase/admin";
import { requireAsygnuzAdmin } from "@/lib/portal/adminAuth";
import { tenantIdValido } from "@/lib/portal/tenantId";
import { bodyValido } from "@/lib/api/validarBody";
import { pedirSubidaPiezaSchema } from "@/lib/portal/schemas";
import { EXTENSION_ARCHIVO, TAMANO_MAXIMO_PIEZA, TIPOS_ARCHIVO } from "@/lib/portal/piezasArchivos";

// Paso 1 de subir una pieza: una URL firmada de un solo uso por archivo, para
// que el navegador suba directo a Storage. Así un reel de 40 MB no pasa por
// Vercel, que corta cualquier request de más de 4,5 MB. Paso 2: registrar la
// pieza con POST .../piezas (JSON con las rutas).
export async function POST(request: Request, { params }: { params: Promise<{ tenantId: string }> }) {
  const { tenantId } = await params;
  if (!tenantIdValido(tenantId)) return Response.json({ error: "tenantId inválido" }, { status: 400 });
  const auth = await requireAsygnuzAdmin();
  if (auth instanceof Response) return auth;

  const validado = await bodyValido(request, pedirSubidaPiezaSchema);
  if (validado instanceof Response) return validado;
  const { archivos } = validado.data;

  for (const a of archivos) {
    if (!TIPOS_ARCHIVO[a.tipo]) {
      return Response.json({ error: "Formato no admitido. Usa PNG, JPG, WEBP, MP4 o MOV." }, { status: 400 });
    }
    if (a.tamano > TAMANO_MAXIMO_PIEZA) {
      return Response.json({ error: "Cada archivo puede pesar hasta 50 MB." }, { status: 400 });
    }
  }

  const admin = createAdminClient();
  const subidas: { ruta: string; token: string }[] = [];
  for (const a of archivos) {
    // El nombre en Storage es un id aleatorio, nunca el original: evita
    // choques y cualquier truco con el nombre del archivo en la ruta.
    const ruta = `${tenantId}/piezas/${crypto.randomUUID()}.${EXTENSION_ARCHIVO[a.tipo]}`;
    const { data, error } = await admin.storage.from("portal-archivos").createSignedUploadUrl(ruta);
    if (error || !data) {
      return Response.json({ error: error?.message ?? "No se pudo preparar la subida." }, { status: 500 });
    }
    subidas.push({ ruta, token: data.token });
  }
  return Response.json({ subidas });
}
