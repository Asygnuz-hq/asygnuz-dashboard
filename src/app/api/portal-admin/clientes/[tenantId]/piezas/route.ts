import { createAdminClient } from "@/lib/supabase/admin";
import { requireAsygnuzAdmin } from "@/lib/portal/adminAuth";
import { tenantIdValido } from "@/lib/portal/tenantId";
import { bodyValido } from "@/lib/api/validarBody";
import { crearPiezaSchema, registrarPiezaSchema } from "@/lib/portal/schemas";
import {
  EXTENSION_ARCHIVO as EXTENSION,
  TAMANO_MAXIMO_PIEZA as TAMANO_MAXIMO,
  TIPOS_ARCHIVO as TIPOS,
  limpiarLinks,
  rutasDePieza,
  tipoDeRuta,
} from "@/lib/portal/piezasArchivos";

// Mientras no se corra supabase/schema-portal-piezas-carrusel.sql la base no
// conoce ni la columna extras ni el tipo carrusel.
const AVISO_CARRUSEL = "Para subir carruseles falta correr supabase/schema-portal-piezas-carrusel.sql en Supabase.";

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
  // urls: la portada de cada pieza. laminas: todas, en orden (carruseles).
  const urls: Record<string, string> = {};
  const laminas: Record<string, string[]> = {};
  if (piezas.length) {
    const rutas = piezas.flatMap((p) => rutasDePieza(p));
    const { data: firmadas } = await admin.storage.from("portal-archivos").createSignedUrls(rutas, 3600);
    // createSignedUrls devuelve en el mismo orden en que se pidió.
    let k = 0;
    piezas.forEach((p) => {
      const propias = rutasDePieza(p).map(() => firmadas?.[k++]?.signedUrl ?? "");
      if (propias[0]) urls[p.id] = propias[0];
      laminas[p.id] = propias;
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

  return Response.json({ piezas, urls, laminas, parrilla, parrillaActiva });
}

// Registra una pieza cuyos archivos el navegador ya subió directo a Storage
// (ver .../piezas/subida). Una ruta = foto o video; varias = carrusel.
async function registrarSubida(request: Request, tenantId: string) {
  const validado = await bodyValido(request, registrarPiezaSchema);
  if (validado instanceof Response) return validado;
  const { fase, entrega, titulo, formato, nota, rutas, linksDrive } = validado.data;

  // Solo rutas que pudo haber armado .../piezas/subida para este cliente.
  const patron = new RegExp(`^${tenantId}/piezas/[0-9a-f-]{36}\\.(png|jpg|webp|mp4|mov)$`);
  if (rutas.some((r) => !patron.test(r)) || new Set(rutas).size !== rutas.length) {
    return Response.json({ error: "Rutas de archivo inválidas." }, { status: 400 });
  }

  const admin = createAdminClient();
  // ¿Los archivos de verdad terminaron de subir? Firmar falla si no existen.
  const { data: firmadas, error: errorFirma } = await admin.storage
    .from("portal-archivos")
    .createSignedUrls(rutas, 60);
  if (errorFirma || !firmadas || firmadas.some((f) => f.error || !f.signedUrl)) {
    return Response.json({ error: "Algún archivo no terminó de subir. Vuelve a intentarlo." }, { status: 400 });
  }

  const { count } = await admin
    .from("portal_piezas")
    .select("id", { count: "exact", head: true })
    .eq("tenant_id", tenantId)
    .eq("fase", fase);

  const fila: Record<string, unknown> = {
    tenant_id: tenantId,
    fase,
    entrega,
    titulo,
    tipo: rutas.length > 1 ? "carrusel" : tipoDeRuta(rutas[0]),
    formato: formato || null,
    nota: nota || null,
    storage_path: rutas[0],
    orden: count ?? 0,
  };
  // Solo los carruseles tocan la columna nueva: así una foto o un video se
  // pueden subir aunque todavía no se haya corrido el SQL del carrusel.
  if (rutas.length > 1) fila.extras = rutas.slice(1);
  // Igual con los links de Drive: solo se escriben si vienen.
  const links = limpiarLinks(linksDrive);
  if (Object.keys(links).length) fila.links_drive = links;

  const { data, error } = await admin.from("portal_piezas").insert(fila).select().single();
  if (error) {
    await admin.storage.from("portal-archivos").remove(rutas);
    const faltaCarrusel = /extras|portal_piezas_tipo_check/.test(error.message);
    const faltaLinks = /links_drive/.test(error.message);
    const aviso = faltaCarrusel
      ? AVISO_CARRUSEL
      : faltaLinks
        ? "Para guardar links de Drive falta correr supabase/schema-portal-piezas-links-drive.sql en Supabase."
        : error.message;
    return Response.json({ error: aviso }, { status: faltaCarrusel || faltaLinks ? 409 : 500 });
  }
  return Response.json({ pieza: data });
}

// Sube una pieza terminada al portal de ese cliente para que la apruebe o la
// rechace. Con JSON registra archivos que ya subieron directo a Storage (la
// pantalla de gestión lo hace así siempre); multipart sigue aceptando un
// archivo chico (menos de 4,5 MB) que viaja junto con los campos.
export async function POST(request: Request, { params }: { params: Promise<{ tenantId: string }> }) {
  const { tenantId } = await params;
  if (!tenantIdValido(tenantId)) return Response.json({ error: "tenantId inválido" }, { status: 400 });
  const auth = await requireAsygnuzAdmin();
  if (auth instanceof Response) return auth;

  if ((request.headers.get("content-type") ?? "").includes("application/json")) {
    return registrarSubida(request, tenantId);
  }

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
