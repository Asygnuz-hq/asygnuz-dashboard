export type EstadoReunion = "recibida" | "procesando" | "lista" | "error";

export type Acta = {
  resumen: string;
  cliente: string | null;
  decisiones: string[];
  pendientes: string[];
};

export type Reunion = {
  id: string;
  origen: "drive" | "fathom" | "manual" | "whatsapp";
  titulo: string;
  fecha: string | null;
  enlace: string | null;
  estado: EstadoReunion;
  error: string | null;
  acta: Acta | null;
  creado_en: string;
  procesado_en: string | null;
};

export type Prioridad = "no-priority" | "low" | "medium" | "high" | "urgent";

export type Propuesta = {
  id: string;
  reunion_id: string | null;
  origen: "reunion" | "chat" | "whatsapp" | "portal";
  titulo: string;
  descripcion: string;
  kaneo_project_id: string | null;
  kaneo_user_id: string | null;
  responsable_mencionado: string | null;
  fecha_limite: string | null;
  prioridad: Prioridad;
  cita: string | null;
  estado: "pendiente" | "error";
  error: string | null;
  creado_en: string;
  // Quién la pidió y desde dónde (grupo de WhatsApp, portal). Vacíos en las
  // de reuniones y en las que entraron antes de guardarse esto.
  solicitante?: string | null;
  grupo?: string | null;
};

export type Opcion = { id: string; nombre: string };
