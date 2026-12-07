import { z } from "zod";
import { MAXIMO_LAMINAS } from "@/lib/portal/piezasArchivos";

const slugRegex = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const texto = (max: number) => z.string().trim().min(1, "requerido").max(max);
const textoOpcional = (max: number) => z.string().trim().max(max).optional();
const fecha = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "fecha inválida (AAAA-MM-DD)");

export const crearClienteSchema = z.object({
  nombre: texto(80),
  slug: z.string().trim().toLowerCase().regex(slugRegex, "solo minúsculas, números y guiones"),
  subdominio: z
    .string()
    .trim()
    .toLowerCase()
    .regex(slugRegex, "solo minúsculas, números y guiones")
    .max(40)
    .optional()
    .or(z.literal("")),
  fechaInicio: fecha.optional().or(z.literal("")),
  fechaFin: fecha.optional().or(z.literal("")),
  tipoProyecto: textoOpcional(80),
  descripcion: textoOpcional(20000),
  contactoNombre: textoOpcional(120),
  contactoEmail: z.string().trim().toLowerCase().email("correo inválido").optional().or(z.literal("")),
  responsableNombre: textoOpcional(120),
  responsableEmail: z.string().trim().toLowerCase().email("correo inválido").optional().or(z.literal("")),
});

export const actualizarProyectoSchema = crearClienteSchema.omit({ nombre: true, slug: true }).extend({
  colorAcento: z
    .string()
    .trim()
    .regex(/^#[0-9a-fA-F]{6}$/, "color inválido (ej. #C9A45C)")
    .optional()
    .or(z.literal("")),
  taglinePortal: textoOpcional(180),
  splashHabilitado: z.boolean().optional(),
  // Asistente IA en el portal del cliente (modulos_habilitados.asistente_ia).
  asistenteIa: z.boolean().optional(),
  logoUrl: z
    .string()
    .trim()
    .max(500)
    .refine(
      (v) => !v || v.startsWith("/") || v.startsWith("https://") || v.startsWith("http://"),
      "URL o ruta de logo inválida"
    )
    .optional()
    .or(z.literal("")),
});

export const vincularUsuarioSchema = z.object({
  email: z.string().trim().toLowerCase().email("correo inválido"),
  rol: z.enum(["admin", "miembro"]).default("admin"),
});

export const crearEnlaceSchema = z.object({
  titulo: texto(120),
  url: z.string().trim().url("URL inválida"),
});

export const crearReunionSchema = z.object({
  titulo: texto(120),
  fecha,
  notas: textoOpcional(4000),
});

// Orden = flujo real de una pieza: idea → grabación → edición → revisión del
// cliente → por publicar (aprobada, lista) → programada en la red → publicada.
// "por_publicar" necesita supabase/schema-portal-parrilla-v4.sql.
export const ESTADOS_CONTENIDO = [
  "idea",
  "grabacion",
  "edicion",
  "revision",
  "por_publicar",
  "programado",
  "publicado",
] as const;
export const ESTADOS_APROBACION = ["pendiente", "aprobado", "cambios"] as const;

export const crearContenidoSchema = z.object({
  titulo: texto(160),
  tipo: textoOpcional(60),
  plataforma: textoOpcional(40),
  fechaPublicacion: fecha.optional().or(z.literal("")),
  estado: z.enum(ESTADOS_CONTENIDO).default("grabacion"),
  notas: textoOpcional(4000),
  linkReferencia: z.string().trim().url("URL inválida").optional().or(z.literal("")),
  link: z.string().trim().url("URL inválida").optional().or(z.literal("")),
  hora: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/, "hora inválida (HH:MM)").optional().or(z.literal("")),
  pilar: textoOpcional(60),
  copy: textoOpcional(4000),
  linkDrive: z.string().trim().url("URL inválida").optional().or(z.literal("")),
  // Parrilla v2 (estructura tipo Excel de Lumia)
  campana: textoOpcional(80),
  uso: textoOpcional(40),
  procedimiento: textoOpcional(80),
  duracion: textoOpcional(40),
  gancho: textoOpcional(2000),
  cuerpo: textoOpcional(4000),
  cta: textoOpcional(1000),
  visibleCliente: z.boolean().optional(),
  guionVisibleCliente: z.boolean().optional(),
  aprobacionCliente: z.enum(ESTADOS_APROBACION).optional(),
  comentarioCliente: textoOpcional(2000),
});

export const actualizarContenidoSchema = crearContenidoSchema.partial();

// "Agregar a la parrilla" desde una pieza que el cliente ya aprobó en el
// portal. El título, la aprobación y el estado salen de la pieza.
export const agregarPiezaAParrillaSchema = z.object({
  fechaPublicacion: fecha,
  hora: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/, "hora inválida (HH:MM)").optional().or(z.literal("")),
  tipo: textoOpcional(60),
  linkDrive: z.string().trim().url("URL inválida").optional().or(z.literal("")),
  copy: textoOpcional(4000),
  // Sacarla de la pantalla de aprobación en el mismo paso (por defecto sí).
  quitarDeAprobacion: z.boolean().optional(),
});

export const importarContenidoSchema = z.object({
  campana: textoOpcional(80),
  filas: z.array(crearContenidoSchema).min(1, "al menos una fila").max(250),
});

export const aprobacionClienteSchema = z.object({
  estado: z.enum(ESTADOS_APROBACION),
  comentario: textoOpcional(2000),
});

export const crearPilarSchema = z.object({
  icono: z.string().trim().min(1).max(8).default("🎯"),
  titulo: texto(80),
  texto: texto(600),
});

const columnaHojaSchema = z.object({
  key: z.string().trim().min(1).max(60),
  label: z.string().trim().min(1).max(80),
  tipo: z.enum(["texto", "select", "check", "numero", "puntaje", "oportunidad", "link"]),
  opciones: z.array(z.string().max(80)).max(30).optional(),
  ancho: z.string().max(24).optional(),
});

const filaHojaSchema = z
  .object({ id: z.string().min(1).max(80) })
  .catchall(z.union([z.string().max(4000), z.number(), z.boolean(), z.null()]));

export const crearHojaSchema = z.object({
  titulo: texto(100),
  tipo: z.enum(["tabla", "ideas", "benchmarking", "matriz", "tomas"]).default("tabla"),
  descripcion: textoOpcional(500),
  visibleCliente: z.boolean().default(false),
  columnas: z.array(columnaHojaSchema).max(30).default([]),
  filas: z.array(filaHojaSchema).max(400).default([]),
});

export const actualizarHojaSchema = crearHojaSchema.partial();

export const fuentesAvanceSchema = z.object({
  kaneoProyectos: z
    .array(z.object({ id: z.string().trim().min(1).max(64), nombre: texto(160) }))
    .max(20),
  metaConexiones: z.array(z.string().uuid()).max(20),
  presupuestoMensualPauta: z.number().nonnegative().nullable().optional(),
});

// --- Piezas para aprobar ---------------------------------------------------
// El cliente no decide por acá: su chulo/equis va directo a Supabase con RLS
// y permisos por columna (ver schema-portal-piezas.sql). Estos schemas son
// para lo que carga y edita el equipo de ASYGNUZ desde /portal-admin.

export const ESTADOS_PIEZA = ["pendiente", "aprobada", "rechazada"] as const;
export const TIPOS_PIEZA = ["imagen", "video"] as const;

// Las tres fases del flujo de aprobación, en el orden en que se muestran.
// El orden de este array ES el orden de las pestañas y de los bloques: no se
// confía en el orden alfabético de Postgres (daría fee, historias, pauta).
export const FASES_PIEZA = ["historias", "fee", "pauta"] as const;

// Para dónde aprueba el cliente una pieza. Puede marcar varios: la misma foto
// sirve para feed, historia y pauta. Es decisión suya, no nuestra.
// 2026-12-03: "reel" pasó a ser "feed" (ver schema-portal-piezas.sql).
export const DESTINOS_PIEZA = ["feed", "historia", "pauta"] as const;

// La pieza se crea con multipart (el archivo viaja aparte), así que estos
// campos llegan como texto plano del FormData, no como JSON.
export const crearPiezaSchema = z.object({
  fase: z.enum(FASES_PIEZA).default("pauta"),
  entrega: texto(80).default("Piezas"),
  titulo: texto(160),
  formato: textoOpcional(40),
  // El comentario del equipo para el cliente sobre esa pieza.
  nota: textoOpcional(500),
});

// Links de Drive de una pieza por formato ("" borra ese formato).
const linkDrive = z.string().trim().url("URL inválida").max(500).optional().or(z.literal(""));
export const linksDriveSchema = z.object({ "9x16": linkDrive, "4x5": linkDrive });

// Paso 1 de la subida directa: pedir una URL firmada por archivo.
export const pedirSubidaPiezaSchema = z.object({
  archivos: z
    .array(z.object({ tipo: z.string().trim().max(60), tamano: z.number().int().positive() }))
    .min(1, "al menos un archivo")
    .max(MAXIMO_LAMINAS, `máximo ${MAXIMO_LAMINAS} archivos`),
});

// Paso 2: registrar la pieza con las rutas ya subidas. Una ruta = foto o
// video; varias = carrusel, en ese orden (la primera es la portada).
export const registrarPiezaSchema = crearPiezaSchema.extend({
  rutas: z.array(z.string().trim().max(200)).min(1).max(MAXIMO_LAMINAS),
  linksDrive: linksDriveSchema.optional(),
});

export const actualizarPiezaSchema = z.object({
  fase: z.enum(FASES_PIEZA).optional(),
  entrega: textoOpcional(80),
  titulo: textoOpcional(160),
  formato: textoOpcional(40),
  nota: textoOpcional(500),
  orden: z.number().int().min(0).max(9999).optional(),
  destinos: z.array(z.enum(DESTINOS_PIEZA)).max(3).optional(),
  // Deja al equipo devolver una pieza a "pendiente" después de subir el
  // ajuste que pidió el cliente.
  estado: z.enum(ESTADOS_PIEZA).optional(),
  // Dónde está la pieza en Drive, por formato. Al pasarla a la parrilla se
  // usa el del formato elegido (Historia → 9x16; el resto → 4x5).
  linksDrive: linksDriveSchema.optional(),
  // true = sale de la pantalla de aprobación (ya pasó a la parrilla); false = vuelve.
  archivada: z.boolean().optional(),
});
