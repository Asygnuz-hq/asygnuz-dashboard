import { createAdminClient } from "@/lib/supabase/admin";
import { requireAsygnuzAdmin } from "@/lib/portal/adminAuth";
import { tenantIdValido } from "@/lib/portal/tenantId";
import { crearPiezaSchema } from "@/lib/portal/schemas";

const TAMANO_MAXIMO = 50 * 1024 * 1024; // 50 MB — un reel vertical pesa más que un PDF

// Solo lo que un <img>/<video> del navegador puede mostrar. Se valida contra
// esta lista y no contra el type que manda el navegador a secas: así no se
// guarda un .html o un .svg (que ejecuta script) en un bucket que el cliente
// después abre con una URL firmada.
const TIPOS: Record<string, "imagen" | "video"> = {
  "image/png": "imagen",
  "image/jpeg": "imagen",
  "image/webp": "imagen",
  "video/mp4": "video",
  "video/quicktime": "video",
};

const EXTENSION: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "video/mp4": "mp4",
  "video/quicktime": "mov",
};

// Las piezas del cliente con su URL de vista previa. Va aparte del GET de la
// ficha porque acá hay que firmar una URL por pieza: el bucket es privado y
// ASYGNUZ no pasa la policy de Storage del cliente (está atada a su tenant),
// así que las firma el service_role.
export async function GET(_request: Request, { params }: { params: Promise<{ tenantId: string }> }) {
  const { tenantId } = await params;
  if (!tenantIdValido(tenantId)) return Response.json({ error: "tenantId inválido" }, { status: 400 });
  const auth = await requireAsygnuzAdmin();
  if (auth instanceof Response) return auth;

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("portal_piezas")
    .select("*")
    .eq("tenant_id", tenantId)
    // El orden de las fases lo pone la pantalla con FASES_PIEZA: por acá
    // saldría alfabético (fee, historias, pauta), que no es el flujo.
    .order("entrega")
    .order("orden");
  if (error) return Response.json({ error: error.message }, { status: 500 });

  const piezas = data ?? [];
  const urls: Record<string, string> = {};
  if (piezas.length) {
    const { data: firmadas } = await admin.storage
      .from("portal-archivos")
      .createSignedUrls(piezas.map((p) => p.storage_path), 3600);
    (firmadas ?? []).forEach((f, i) => {
      if (f.signedUrl) urls[piezas[i].id] = f.signedUrl;
    });
  }

  // En qué días ya está cada pieza en la parrilla. Si todavía no se corrió
  // schema-portal-parrilla-v4.sql (no existe pieza_id) la pantalla sigue
  // funcionando: solo no ofrece el botón.
  const parrilla: Record<string, { id: string; fecha_publicacion: string | null; hora: string | null; tipo: string | null; estado: string }[]> = {};
  let parrillaActiva = true;
  if (piezas.length) {
    const { data: filas, error: errorParrilla } = await admin
      .from("portal_contenido")
      .select("id, pieza_id, fecha_publicacion, hora, tipo, estado")
      .eq("tenant_id", tenantId)
      .in("pieza_id", piezas.map((p) => p.id))
      .order("fecha_publicacion");
    if (errorParrilla) {
      parrillaActiva = false;
    } else {
      (filas ?? []).forEach(({ pieza_id, ...fila }) => {
        (parrilla[pieza_id as string] ??= []).push(fila);
      });
    }
  }

  return Response.json({ piezas, urls, parrilla, parrillaActiva });
}

// Sube una pieza terminada al portal de ese cliente para que la apruebe o la
// rechace. Multipart, no JSON: el archivo viaja junto con los campos.
export async function POST(request: Request, { params }: { params: Promise<{ tenantId: string }> }) {
  const { tenantId } = await params;
  if (!tenantIdValido(tenantId)) return Response.json({ error: "tenantId inválido" }, { status: 400 });
  const auth = await requireAsygnuzAdmin();
  if (auth instanceof Response) return auth;

  const form = await request.formData().catch(() => null);
  const archivo = form?.get("archivo");
  if (!(archivo instanceof File) || archivo.size === 0) {
    return Response.json({ error: "Falta el archivo de la pieza." }, { status: 400 });
  }
  if (archivo.size > TAMANO_MAXIMO) {
    return Response.json({ error: "La pieza pesa más de 50 MB." }, { status: 400 });
  }

  const tipo = TIPOS[archivo.type];
  if (!tipo) {
    return Response.json(
      { error: "Formato no admitido. Usa PNG, JPG, WEBP, MP4 o MOV." },
      { status: 400 }
    );
  }

  const validado = crearPiezaSchema.safeParse({
    fase: form?.get("fase") || undefined,
    entrega: form?.get("entrega") || undefined,
    titulo: form?.get("titulo") || undefined,
    formato: form?.get("formato") || undefined,
    nota: form?.get("nota") || undefined,
  });
  if (!validado.success) {
    const primero = validado.error.issues[0];
    const campo = primero?.path?.length ? primero.path.join(".") : null;
    return Response.json(
      { error: campo ? `${campo}: ${primero.message}` : "Datos inválidos." },
      { status: 400 }
    );
  }
  const { fase, entrega, titulo, formato, nota } = validado.data;

  // El nombre en Storage es un id aleatorio, nunca el original: evita choques
  // y cualquier truco con el nombre del archivo en la ruta.
  const rutaStorage = `${tenantId}/piezas/${crypto.randomUUID()}.${EXTENSION[archivo.type]}`;

  const admin = createAdminClient();
  const { error: errorSubida } = await admin.storage
    .from("portal-archivos")
    .upload(rutaStorage, archivo, { contentType: archivo.type });
  if (errorSubida) return Response.json({ error: errorSubida.message }, { status: 500 });

  // El orden es dentro de la fase: una pieza de historias no se cuela entre
  // las de pauta por haberse subido después.
  const { count } = await admin
    .from("portal_piezas")
    .select("id", { count: "exact", head: true })
    .eq("tenant_id", tenantId)
    .eq("fase", fase);

  const { data, error } = await admin
    .from("portal_piezas")
    .insert({
      tenant_id: tenantId,
      fase,
      entrega,
      titulo,
      tipo,
      formato: formato || null,
      nota: nota || null,
      storage_path: rutaStorage,
      orden: count ?? 0,
    })
    .select()
    .single();

  if (error) {
    await admin.storage.from("portal-archivos").remove([rutaStorage]);
    return Response.json({ error: error.message }, { status: 500 });
  }
  return Response.json({ pieza: data });
}
