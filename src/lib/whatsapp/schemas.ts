import { z } from "zod";
import { ENFOQUES_GRUPO } from "@/lib/asistente/enfoque";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Se aceptan espacios, guiones o "+" y se guardan solo los dígitos.
const telefono = z
  .string()
  .transform((v) => v.replace(/\D/g, ""))
  .refine((v) => v.length >= 8 && v.length <= 15, "teléfono con indicativo, ej. 573001234567");

const vacioANull = (v: unknown) => (v === "" ? null : v);
const uuidONull = z.preprocess(vacioANull, z.string().regex(UUID, "id inválido").nullable());

export const ROLES = ["admin", "pm", "equipo", "cliente"] as const;

export const crearPersonaSchema = z.object({
  telefono,
  nombre: z.string().trim().min(1, "requerido").max(120),
  rol: z.enum(ROLES),
  lid: z.preprocess(vacioANull, z.string().regex(/^\d{5,30}$/, "solo dígitos").nullable()).default(null),
  kaneo_user_id: z.preprocess(vacioANull, z.string().max(64).nullable()).default(null),
  limite_diario: z.coerce.number().int().min(0).max(500).default(30),
  // Solo rol cliente: el tenant del cliente al que pertenece.
  tenant_cliente_id: uuidONull.default(null),
});

export const editarPersonaSchema = crearPersonaSchema
  .partial()
  .extend({ bloqueado: z.boolean().optional() })
  .refine((v) => Object.keys(v).length > 0, "nada que cambiar");

export const editarGrupoSchema = z
  .object({
    tipo: z.preprocess(vacioANull, z.enum(["interno", "cliente"]).nullable()),
    modo: z.enum(["silencio", "mencion", "activo"]),
    cliente_nombre: z.preprocess(vacioANull, z.string().trim().max(120).nullable()).default(null),
    meta_conexion_id: uuidONull.default(null),
    tenant_cliente_id: uuidONull.default(null),
    kaneo_project_id: z.preprocess(vacioANull, z.string().trim().max(64).nullable()).default(null),
    enfoque: z.enum(ENFOQUES_GRUPO).default("general"),
    // Grupo interno: ids de los proyectos de Kaneo que ve. Vacío = los del enfoque.
    kaneo_proyectos: z.array(z.string().trim().min(1).max(64)).max(30).default([]),
    // Grupo de cliente: quién del equipo lo atiende y dónde avisar.
    encargado_id: uuidONull.default(null),
    grupo_aviso_id: uuidONull.default(null),
  })
  // Publicar por su cuenta solo en grupos internos: con clientes, el bot
  // habla únicamente cuando lo llaman.
  .refine((v) => v.modo !== "activo" || v.tipo === "interno", {
    message: "El modo activo es solo para grupos internos.",
    path: ["modo"],
  });
