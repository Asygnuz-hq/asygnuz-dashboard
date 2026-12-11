// Tipos y catálogos de la parrilla tipo hoja de cálculo (portal de cliente).
// Los catálogos son sugerencias: la base guarda texto libre, así que un
// canal/pilar/formato/uso que no esté aquí se sigue mostrando (en gris).

import type { ESTADOS_APROBACION, ESTADOS_CONTENIDO } from "@/lib/portal/schemas";

export type Contenido = {
  id: string;
  titulo: string;
  tipo: string | null; // formato: Reels, Carrusel, Anuncio, Historia, En vivo...
  plataforma: string | null; // canal
  fecha_publicacion: string | null;
  hora: string | null;
  estado: (typeof ESTADOS_CONTENIDO)[number];
  pilar: string | null;
  copy: string | null;
  notas: string | null;
  link_referencia: string | null;
  link_drive: string | null;
  link: string | null;
  orden: number;
  // Parrilla v2
  campana?: string | null;
  uso?: string | null;
  procedimiento?: string | null;
  duracion?: string | null;
  gancho?: string | null;
  cuerpo?: string | null;
  cta?: string | null;
  visible_cliente?: boolean;
  guion_visible_cliente?: boolean;
  aprobacion_cliente?: (typeof ESTADOS_APROBACION)[number] | null;
  comentario_cliente?: string | null;
  aprobado_en?: string | null;
  // Pieza aprobada en el portal de la que salió esta publicación (parrilla v4).
  pieza_id?: string | null;
  // Para qué aprobó el cliente esa pieza (feed, historia, pauta). No es
  // columna de la parrilla: la agrega la API de gestión desde portal_piezas.
  aprobada_para?: string[] | null;
  // Publicación automática en Instagram (schema-publicacion-instagram.sql).
  publicar_conexion_id?: string | null;
  publicacion_estado?: "programada" | "procesando" | "publicada" | "error" | null;
  publicacion_error?: string | null;
  publicado_en?: string | null;
};

// Archivos de la pieza para descargar y publicar (solo gestión ASYGNUZ).
export type ArchivoPublicacion = { url: string; descarga: string; nombre: string; tipo: "imagen" | "video" };
// Cuentas de Instagram del cliente (amarradas a su portal).
export type CuentaInstagram = { id: string; nombre: string; usuario: string | null; puedePublicar: boolean };
export type ArchivosYCuentas = { archivos: ArchivoPublicacion[]; cuentas: CuentaInstagram[] };
export type AccionPublicacion = "programar" | "ahora" | "cancelar";
export type DestinoElegido = "foto" | "reel" | "carrusel" | "historias";

// Campos editables → nombre que espera la API (camelCase del schema zod).
export const CAMPO_API: Record<string, string> = {
  titulo: "titulo",
  tipo: "tipo",
  plataforma: "plataforma",
  fecha_publicacion: "fechaPublicacion",
  hora: "hora",
  estado: "estado",
  pilar: "pilar",
  copy: "copy",
  notas: "notas",
  link_referencia: "linkReferencia",
  link_drive: "linkDrive",
  link: "link",
  campana: "campana",
  uso: "uso",
  procedimiento: "procedimiento",
  duracion: "duracion",
  gancho: "gancho",
  cuerpo: "cuerpo",
  cta: "cta",
  visible_cliente: "visibleCliente",
  guion_visible_cliente: "guionVisibleCliente",
  aprobacion_cliente: "aprobacionCliente",
  comentario_cliente: "comentarioCliente",
};

export const CANALES: Record<string, string> = {
  Instagram: "#e1306c",
  "Meta Ads": "#4f8ef7",
  TikTok: "#25c2d6",
  Facebook: "#4f7bd9",
  LinkedIn: "#2f86d6",
  YouTube: "#ef4444",
  WhatsApp: "#22b765",
  X: "#9aa3b2",
};

export const USOS: Record<string, string> = {
  Pauta: "#ef6b5b",
  "Orgánico": "#C9A45C",
  "Orgánico + pauta": "#a78bfa",
  Historias: "#b07ef0",
  "En vivo": "#ec6aa8",
};

export const PILARES: Record<string, string> = {
  "Criterio del Dr. Alejo": "#C9A45C",
  "Hecho en Lumia": "#22b3a3",
  "Pacientes reales": "#34c27a",
  "Experiencia Lumia": "#a78bfa",
  Educativo: "#4f8ef7",
  Lifestyle: "#f2a33a",
  Tendencia: "#e85d9e",
  "Filosofía": "#a78bfa",
  "Detrás de cámaras": "#22b3a3",
  Testimonio: "#34c27a",
  "Promoción": "#ef6b5b",
};

export const FORMATOS: Record<string, string> = {
  Reels: "#ec6aa8",
  Anuncio: "#ef6b5b",
  Carrusel: "#5b9cf2",
  Historia: "#b07ef0",
  "En vivo": "#f2a33a",
  Foto: "#3fbf8f",
  Post: "#e8b23a",
  Video: "#ef6b6b",
};

export const GRIS = "#8b93a6";

export function colorDe(catalogo: Record<string, string>, valor: string | null | undefined) {
  return (valor && catalogo[valor]) || GRIS;
}

export function fechaLocal(f: string) {
  return new Date(`${f}T00:00:00`);
}

export function diaCorto(f: string | null) {
  if (!f) return "";
  const d = fechaLocal(f).toLocaleDateString("es-CO", { weekday: "short" }).replace(".", "");
  return d.charAt(0).toUpperCase() + d.slice(1);
}

export function fechaCorta(f: string | null) {
  if (!f) return "";
  return fechaLocal(f).toLocaleDateString("es-CO", { day: "numeric", month: "short" }).replace(".", "");
}

export function horaCorta(h: string | null) {
  if (!h) return "";
  const [hh, mm] = h.split(":").map(Number);
  const sufijo = hh >= 12 ? "p. m." : "a. m.";
  return `${((hh + 11) % 12) + 1}:${String(mm).padStart(2, "0")} ${sufijo}`;
}

export function lunesDe(f: string) {
  const d = fechaLocal(f);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return iso(d);
}

export function iso(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function ordenar(a: Contenido, b: Contenido) {
  const fa = a.fecha_publicacion ?? "9999-12-31";
  const fb = b.fecha_publicacion ?? "9999-12-31";
  if (fa !== fb) return fa < fb ? -1 : 1;
  const ha = a.hora ?? "99:99";
  const hb = b.hora ?? "99:99";
  if (ha !== hb) return ha < hb ? -1 : 1;
  return a.orden - b.orden;
}
