// Módulos principales que se pueden dar o quitar por persona. Los flags
// secundarios del tenant (analitica, prospeccion, asistente_ia...) siguen
// al tenant y no abren rutas sin su módulo principal.
export const MODULOS_PERSONA = [
  { clave: "financiero", nombre: "Financiero" },
  { clave: "marketing_pauta", nombre: "Marketing y Pauta" },
  { clave: "crm", nombre: "CRM" },
  { clave: "operacion", nombre: "Operación" },
  { clave: "nomina", nombre: "Nómina" },
  { clave: "portal_cliente", nombre: "Portal de cliente" },
] as const;

export type ModuloPersona = (typeof MODULOS_PERSONA)[number]["clave"];

export const CLAVES_MODULOS = MODULOS_PERSONA.map((m) => m.clave) as [ModuloPersona, ...ModuloPersona[]];
