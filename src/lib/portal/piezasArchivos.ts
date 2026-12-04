// Archivos de las piezas para aprobar: qué se acepta y cómo se reconoce cada
// lámina. Lo usan las rutas de subida y las tres pantallas (cliente, gestión
// y vista previa), así que no puede importar nada de servidor.

// Supabase corta en 50 MB por archivo; un reel vertical de 30-60 s cabe.
export const TAMANO_MAXIMO_PIEZA = 50 * 1024 * 1024;

// Instagram acepta hasta 20 láminas por carrusel.
export const MAXIMO_LAMINAS = 20;

// Solo lo que un <img>/<video> del navegador puede mostrar. Se valida contra
// esta lista y no contra el type que manda el navegador a secas: así no se
// guarda un .html o un .svg (que ejecuta script) en un bucket que el cliente
// después abre con una URL firmada.
export const TIPOS_ARCHIVO: Record<string, "imagen" | "video"> = {
  "image/png": "imagen",
  "image/jpeg": "imagen",
  "image/webp": "imagen",
  "video/mp4": "video",
  "video/quicktime": "video",
};

export const EXTENSION_ARCHIVO: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "video/mp4": "mp4",
  "video/quicktime": "mov",
};

export type TipoLamina = "imagen" | "video";

// La ruta en Storage la arma el servidor con la extensión del tipo aceptado,
// así que la extensión basta para saber si la lámina es foto o video.
export function tipoDeRuta(ruta: string): TipoLamina {
  return /\.(mp4|mov)$/i.test(ruta) ? "video" : "imagen";
}

// Portada + el resto de láminas (carrusel), en orden.
export function rutasDePieza(p: { storage_path: string; extras?: string[] | null }): string[] {
  return [p.storage_path, ...(p.extras ?? [])];
}

// Dónde está la pieza en Drive, por formato.
export type LinksDrive = Partial<Record<"9x16" | "4x5", string>>;

// Quita los formatos vacíos ("" en el formulario = borrar ese link).
export function limpiarLinks(l?: Record<string, string | undefined> | null): LinksDrive {
  const out: LinksDrive = {};
  if (l?.["9x16"]) out["9x16"] = l["9x16"];
  if (l?.["4x5"]) out["4x5"] = l["4x5"];
  return out;
}

// La historia se publica en 9:16; post, carrusel, reels y anuncio en 4:5. Si
// falta el del formato, sirve el otro: mejor un link que ninguno.
export function linkSegunFormato(links: LinksDrive | null | undefined, formato: string | null | undefined): string {
  if (!links) return "";
  const historia = (formato ?? "").toLowerCase().startsWith("historia");
  return (historia ? links["9x16"] || links["4x5"] : links["4x5"] || links["9x16"]) ?? "";
}
