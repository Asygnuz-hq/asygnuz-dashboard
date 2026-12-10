import sharp from "sharp";
import { createAdminClient } from "@/lib/supabase/admin";
import { modoPublicacion, rutasDePieza, tipoDeRuta, type ModoPublicacion } from "@/lib/portal/piezasArchivos";
import { telefonosConRol } from "@/lib/informe/comun";
import { enviarYGuardar } from "@/lib/whatsapp/enviar";
export { PERMISO_PUBLICAR } from "./permisos";

// Publicación automática en Instagram desde la parrilla (Instagram API con
// inicio de sesión de Instagram, graph.instagram.com).
//
// Instagram no programa por API: solo publica en el momento. La hora la
// pone la parrilla y el reloj de Supabase (pg_cron, cada minuto) llama a
// /api/cron/publicar-instagram cuando hay algo que hacer.
//
// Cada publicación es una pequeña máquina de estados guardada en
// portal_contenido.publicacion_paso, porque Instagram procesa los archivos
// aparte (un video puede tardar minutos) y la función no debe quedarse
// esperando: crea los contenedores, y en los minutos siguientes revisa si ya
// están listos y publica.
//
// Lo que nunca debe pasar es publicar dos veces. Por eso, antes de pedir la
// publicación, se guarda qué contenedor se está publicando; si algo se corta
// a la mitad, la vuelta siguiente le pregunta a Instagram si ese contenedor
// ya quedó publicado antes de intentarlo otra vez.

const IG = "https://graph.instagram.com/v21.0";
const BUCKET = "portal-archivos";
// Los contenedores vencen a las 24 h, pero un video normal tarda minutos.
const ESPERA_MAXIMA_MS = 45 * 60_000;
// Mientras una vuelta trabaja una publicación, ninguna otra la toca.
const BLOQUEO_MS = 4 * 60_000;
const COPY_MAXIMO = 2200;

type Historia = { id: string; media?: string };
export type PasoPublicacion = {
  modo: ModoPublicacion;
  desde: string;
  hijos?: string[];
  principal?: string;
  historias?: Historia[];
  // Contenedor al que se le pidió publicar y todavía no confirmó.
  publicando?: string;
  // Lo ya publicado (id de la media en Instagram, o "publicada" si se supo
  // por el estado del contenedor y no por la respuesta).
  medias?: string[];
  // JPG convertidos en Storage; se borran al terminar.
  temporales?: string[];
};

export type ResultadoPublicacion =
  | { estado: "publicada"; link: string | null }
  | { estado: "procesando" | "programada" | "ocupada" }
  | { estado: "error"; error: string };

type Fila = Record<string, unknown> & {
  id: string;
  tenant_id: string;
  titulo: string;
  tipo: string | null;
  copy: string | null;
  link: string | null;
  fecha_publicacion: string | null;
  hora: string | null;
  pieza_id: string | null;
  publicar_conexion_id: string | null;
  publicacion_estado: string | null;
  publicacion_paso: PasoPublicacion | null;
};

// ---------------------------------------------------------------- Graph

class ErrorInstagram extends Error {}

async function ig<T>(metodo: "GET" | "POST", ruta: string, token: string, params: Record<string, string> = {}): Promise<T> {
  const url = new URL(`${IG}${ruta}`);
  let init: RequestInit = { method: metodo, cache: "no-store" };
  if (metodo === "GET") {
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    url.searchParams.set("access_token", token);
  } else {
    init = {
      ...init,
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ ...params, access_token: token }),
    };
  }
  const res = await fetch(url, init);
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data?.error) {
    const e = data?.error;
    const codigo = e?.code ? ` [código ${e.code}${e.error_subcode ? `/${e.error_subcode}` : ""}]` : "";
    throw new ErrorInstagram(`Instagram: ${e?.error_user_msg ?? e?.message ?? `HTTP ${res.status}`}${codigo}`);
  }
  return data as T;
}

async function estadoContenedor(id: string, token: string): Promise<{ codigo: string; detalle: string | null }> {
  const d = await ig<{ status_code?: string; status?: string }>("GET", `/${id}`, token, { fields: "status_code,status" });
  return { codigo: d.status_code ?? "IN_PROGRESS", detalle: d.status ?? null };
}

function errorDeContenedor(codigo: string, detalle: string | null, que: string): Error {
  if (codigo === "EXPIRED") return new Error(`Instagram dejó vencer ${que} sin publicarla (pasaron 24 horas).`);
  return new Error(`Instagram no pudo procesar ${que}${detalle ? `: ${detalle}` : ""}. Revisa el formato y la medida del archivo.`);
}

// Una lámina o archivo: foto por image_url, video por video_url.
type ArchivoListo = { url: string; tipo: "imagen" | "video" };

async function crearContenedor(token: string, a: ArchivoListo, extra: Record<string, string>): Promise<string> {
  const origen: Record<string, string> = a.tipo === "video" ? { video_url: a.url } : { image_url: a.url };
  const { id } = await ig<{ id: string }>("POST", "/me/media", token, { ...origen, ...extra });
  return id;
}

// ---------------------------------------------------------------- archivos

// Instagram solo acepta JPG: los PNG/WebP del portal se convierten (máximo
// 1440 px de ancho, que es lo que Instagram usa) y se guardan aparte. Meta
// descarga cada archivo de una URL pública, así que van firmados por unas horas.
async function archivosParaInstagram(
  fila: Fila
): Promise<{ archivos: ArchivoListo[]; temporales: string[]; modo: ModoPublicacion }> {
  const admin = createAdminClient();
  if (!fila.pieza_id) throw new Error("Esta publicación no viene de una pieza aprobada en el portal.");
  const { data: pieza } = await admin
    .from("portal_piezas")
    .select("*")
    .eq("id", fila.pieza_id)
    .eq("tenant_id", fila.tenant_id)
    .maybeSingle();
  if (!pieza) throw new Error("La pieza de esta publicación ya no existe en el portal.");

  const rutas = rutasDePieza(pieza);
  const modo = modoPublicacion(fila.tipo, rutas.map(tipoDeRuta));
  if ("error" in modo) throw new Error(modo.error);

  const finales: string[] = [];
  const temporales: string[] = [];
  for (const [k, ruta] of rutas.entries()) {
    if (tipoDeRuta(ruta) === "video" || /\.jpe?g$/i.test(ruta)) {
      finales.push(ruta);
      continue;
    }
    const { data, error } = await admin.storage.from(BUCKET).download(ruta);
    if (error || !data) throw new Error(`No se pudo leer la lámina ${k + 1} del portal.`);
    const jpg = await sharp(Buffer.from(await data.arrayBuffer()))
      .rotate()
      .resize({ width: 1440, withoutEnlargement: true })
      .flatten({ background: "#ffffff" })
      .jpeg({ quality: 90 })
      .toBuffer();
    const destino = `${fila.tenant_id}/publicar/${fila.id}/${k + 1}.jpg`;
    const { error: errorSubida } = await admin.storage
      .from(BUCKET)
      .upload(destino, jpg, { contentType: "image/jpeg", upsert: true });
    if (errorSubida) throw new Error(`No se pudo preparar la lámina ${k + 1}: ${errorSubida.message}`);
    finales.push(destino);
    temporales.push(destino);
  }

  const { data: firmadas, error } = await admin.storage.from(BUCKET).createSignedUrls(finales, 6 * 3600);
  if (error || !firmadas || firmadas.some((f) => !f.signedUrl)) {
    throw new Error("No se pudieron generar los enlaces de los archivos para Instagram.");
  }
  return {
    archivos: firmadas.map((f, k) => ({ url: f.signedUrl as string, tipo: tipoDeRuta(finales[k]) })),
    temporales,
    modo: modo.modo,
  };
}

// ---------------------------------------------------------------- pasos

function copyDe(fila: Fila): string | null {
  const texto = (fila.copy ?? "").trim();
  return texto ? texto.slice(0, COPY_MAXIMO) : null;
}

async function crearContenedores(fila: Fila, token: string): Promise<PasoPublicacion> {
  const { archivos, temporales, modo } = await archivosParaInstagram(fila);
  const copy = copyDe(fila);
  const conCopy: Record<string, string> = copy ? { caption: copy } : {};
  const paso: PasoPublicacion = { modo, desde: new Date().toISOString(), temporales };

  if (modo === "historias") {
    paso.historias = [];
    for (const a of archivos) paso.historias.push({ id: await crearContenedor(token, a, { media_type: "STORIES" }) });
  } else if (modo === "carrusel") {
    paso.hijos = [];
    for (const a of archivos) {
      paso.hijos.push(
        await crearContenedor(token, a, { is_carousel_item: "true", ...(a.tipo === "video" ? { media_type: "VIDEO" } : {}) })
      );
    }
  } else if (modo === "reel") {
    paso.principal = await crearContenedor(token, archivos[0], { media_type: "REELS", ...conCopy });
  } else {
    paso.principal = await crearContenedor(token, archivos[0], conCopy);
  }
  return paso;
}

// Pide publicar un contenedor dejando constancia antes (ver arriba).
async function publicarContenedor(
  id: string,
  paso: PasoPublicacion,
  token: string,
  guardar: (p: PasoPublicacion) => Promise<void>
): Promise<string> {
  paso.publicando = id;
  await guardar(paso);
  const { id: media } = await ig<{ id: string }>("POST", "/me/media_publish", token, { creation_id: id });
  paso.publicando = undefined;
  return media;
}

function registrar(paso: PasoPublicacion, contenedor: string, media: string) {
  const historia = paso.historias?.find((h) => h.id === contenedor);
  if (historia) historia.media = media;
  else paso.medias = [...(paso.medias ?? []), media];
}

// Una vuelta: revisa en qué va Instagram y publica lo que esté listo.
async function avanzar(
  paso: PasoPublicacion,
  token: string,
  copy: string | null,
  guardar: (p: PasoPublicacion) => Promise<void>
): Promise<"listo" | "esperando"> {
  // Una publicación que quedó a medias: ¿alcanzó a salir?
  if (paso.publicando) {
    const { codigo, detalle } = await estadoContenedor(paso.publicando, token);
    if (codigo === "PUBLISHED") registrar(paso, paso.publicando, "publicada");
    else if (codigo === "ERROR" || codigo === "EXPIRED") throw errorDeContenedor(codigo, detalle, "la publicación");
    paso.publicando = undefined;
    await guardar(paso);
  }

  if (paso.modo === "historias") {
    // En orden: la segunda historia no sale antes que la primera.
    for (const [k, h] of (paso.historias ?? []).entries()) {
      if (h.media) continue;
      const { codigo, detalle } = await estadoContenedor(h.id, token);
      if (codigo === "IN_PROGRESS") return "esperando";
      if (codigo === "PUBLISHED") {
        h.media = "publicada";
      } else if (codigo !== "FINISHED") {
        throw errorDeContenedor(codigo, detalle, `la historia ${k + 1}`);
      } else {
        h.media = await publicarContenedor(h.id, paso, token, guardar);
      }
      await guardar(paso);
    }
    return "listo";
  }

  if (paso.medias?.length) return "listo";

  if (paso.modo === "carrusel" && !paso.principal) {
    for (const [k, hijo] of (paso.hijos ?? []).entries()) {
      const { codigo, detalle } = await estadoContenedor(hijo, token);
      if (codigo === "IN_PROGRESS") return "esperando";
      if (codigo !== "FINISHED") throw errorDeContenedor(codigo, detalle, `la lámina ${k + 1}`);
    }
    const { id } = await ig<{ id: string }>("POST", "/me/media", token, {
      media_type: "CAROUSEL",
      children: (paso.hijos ?? []).join(","),
      ...(copy ? { caption: copy } : {}),
    });
    paso.principal = id;
    await guardar(paso);
  }

  if (!paso.principal) throw new Error("No quedó registrado qué publicar. Vuelve a programarla.");
  const { codigo, detalle } = await estadoContenedor(paso.principal, token);
  if (codigo === "IN_PROGRESS") return "esperando";
  if (codigo === "PUBLISHED") {
    registrar(paso, paso.principal, "publicada");
    return "listo";
  }
  if (codigo !== "FINISHED") throw errorDeContenedor(codigo, detalle, "la publicación");
  registrar(paso, paso.principal, await publicarContenedor(paso.principal, paso, token, guardar));
  await guardar(paso);
  return "listo";
}

async function enlaceDe(paso: PasoPublicacion, token: string): Promise<string | null> {
  const media = paso.medias?.[0] ?? paso.historias?.find((h) => h.media)?.media;
  try {
    if (media && media !== "publicada") {
      const d = await ig<{ permalink?: string }>("GET", `/${media}`, token, { fields: "permalink" });
      return d.permalink ?? null;
    }
    // Se supo que salió pero no su id: la más reciente del perfil.
    if (paso.modo !== "historias") {
      const d = await ig<{ data?: { permalink?: string }[] }>("GET", "/me/media", token, { fields: "permalink", limit: "1" });
      return d.data?.[0]?.permalink ?? null;
    }
  } catch {
    // El link es un extra: la publicación ya salió.
  }
  return null;
}

// "2026-12-12" + "18:30:00" en hora de Colombia (sin horario de verano).
export function momentoDePublicacion(fecha: string | null, hora: string | null): Date | null {
  if (!fecha || !hora) return null;
  const d = new Date(`${fecha}T${hora.slice(0, 5)}:00-05:00`);
  return Number.isNaN(d.getTime()) ? null : d;
}

async function avisarError(fila: Fila, mensaje: string) {
  try {
    const { data: tenant } = await createAdminClient().from("tenants").select("nombre").eq("id", fila.tenant_id).maybeSingle();
    const texto = `No se pudo publicar en Instagram "${fila.titulo}"${tenant?.nombre ? ` de ${tenant.nombre}` : ""}.\n${mensaje}\n\nRevísalo en la parrilla.`;
    for (const t of await telefonosConRol(["admin"])) await enviarYGuardar(`${t}@s.whatsapp.net`, texto);
  } catch (err) {
    console.error("[publicar-instagram] aviso de error", err);
  }
}

// ---------------------------------------------------------------- entrada

// Hace lo que toque con una publicación: crear los contenedores, revisar si
// Instagram ya los procesó, publicar. `ahora` salta la espera de la hora.
export async function procesarPublicacion(id: string, opciones: { ahora?: boolean } = {}): Promise<ResultadoPublicacion> {
  const admin = createAdminClient();
  const inicio = new Date();
  const { data } = await admin
    .from("portal_contenido")
    .update({ publicacion_bloqueo: new Date(inicio.getTime() + BLOQUEO_MS).toISOString() })
    .eq("id", id)
    .in("publicacion_estado", ["programada", "procesando"])
    .or(`publicacion_bloqueo.is.null,publicacion_bloqueo.lt.${inicio.toISOString()}`)
    .select("*")
    .maybeSingle();
  if (!data) return { estado: "ocupada" };
  const fila = data as Fila;

  const actualizar = async (cambios: Record<string, unknown>) => {
    const { error } = await admin.from("portal_contenido").update(cambios).eq("id", id);
    if (error) throw new Error(`No se pudo guardar el avance: ${error.message}`);
  };
  const guardar = (paso: PasoPublicacion) => actualizar({ publicacion_paso: paso });

  try {
    if (fila.publicacion_estado === "programada" && !opciones.ahora) {
      const momento = momentoDePublicacion(fila.fecha_publicacion, fila.hora);
      if (!momento || momento > inicio) {
        await actualizar({ publicacion_bloqueo: null });
        return { estado: "programada" };
      }
    }

    const { data: conexion } = await admin
      .from("meta_conexiones")
      .select("id, instagram_access_token")
      .eq("id", fila.publicar_conexion_id ?? "")
      .maybeSingle();
    const token = conexion?.instagram_access_token as string | undefined;
    if (!token) throw new Error("La cuenta de Instagram de esta publicación ya no está conectada.");

    let paso = fila.publicacion_paso;
    if (fila.publicacion_estado === "programada" || !paso) {
      paso = await crearContenedores(fila, token);
      await actualizar({ publicacion_estado: "procesando", publicacion_paso: paso, publicacion_error: null });
      // Las fotos suelen quedar listas en segundos: se espera un poco para
      // publicar en esta misma vuelta y no al minuto siguiente.
      await new Promise((r) => setTimeout(r, 6000));
    }

    if (Date.now() - Date.parse(paso.desde) > ESPERA_MAXIMA_MS) {
      throw new Error("Instagram lleva más de 45 minutos procesando los archivos. Revisa el formato y vuelve a intentarlo.");
    }

    const resultado = await avanzar(paso, token, copyDe(fila), guardar);
    if (resultado === "esperando") {
      await actualizar({ publicacion_bloqueo: null });
      return { estado: "procesando" };
    }

    const link = await enlaceDe(paso, token);
    await actualizar({
      publicacion_estado: "publicada",
      publicacion_paso: paso,
      publicacion_error: null,
      publicacion_bloqueo: null,
      publicado_en: new Date().toISOString(),
      estado: "publicado",
      ...(link && !fila.link ? { link } : {}),
    });
    if (paso.temporales?.length) await admin.storage.from(BUCKET).remove(paso.temporales).catch(() => null);
    return { estado: "publicada", link };
  } catch (err) {
    const mensaje = (err instanceof Error ? err.message : "Error desconocido").slice(0, 500);
    await admin
      .from("portal_contenido")
      .update({ publicacion_estado: "error", publicacion_error: mensaje, publicacion_bloqueo: null })
      .eq("id", id);
    await avisarError(fila, mensaje);
    return { estado: "error", error: mensaje };
  }
}

// Al reintentar: si algo alcanzó a salir (o quedó a medias), se sigue desde
// ahí para no duplicar; si no salió nada, se empieza de cero.
export function pasoParaReintentar(paso: PasoPublicacion | null): PasoPublicacion | null {
  if (!paso) return null;
  const salioAlgo = Boolean(paso.publicando || paso.medias?.length || paso.historias?.some((h) => h.media));
  // desde se renueva: si no, el límite de espera lo cortaría de una vez.
  return salioAlgo ? { ...paso, desde: new Date().toISOString() } : null;
}

// Publicaciones que toca mover ahora (para el cron).
export async function publicacionesPendientes(): Promise<string[]> {
  const admin = createAdminClient();
  const ahora = new Date();
  const hoyBogota = new Date(ahora.getTime() - 5 * 3600_000).toISOString().slice(0, 10);
  const { data, error } = await admin
    .from("portal_contenido")
    .select("id, publicacion_estado, fecha_publicacion, hora")
    .or(`publicacion_estado.eq.procesando,and(publicacion_estado.eq.programada,fecha_publicacion.lte.${hoyBogota})`)
    .limit(50);
  if (error) throw new Error(error.message);
  return (data ?? [])
    .filter((f) => {
      if (f.publicacion_estado === "procesando") return true;
      const momento = momentoDePublicacion(f.fecha_publicacion as string | null, f.hora as string | null);
      return Boolean(momento && momento <= ahora);
    })
    .map((f) => f.id as string);
}
