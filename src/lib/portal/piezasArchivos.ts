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
