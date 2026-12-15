import type { SupabaseClient } from "@supabase/supabase-js";

// Quién pidió la tarea y desde dónde (grupo de WhatsApp, portal…). Se guarda
// como texto del momento: si después renombran el grupo, la solicitud dice
// cómo se llamaba cuando entró.
export type Solicitud = { solicitante: string | null; grupo: string | null };

// Inserta una propuesta con quién la pidió. Mientras no se corra
// supabase/schema-propuestas-solicitante.sql la base no conoce esas columnas:
// entonces se guarda sin ellas, porque perder un pedido es peor que no saber
// de quién fue.
export async function insertarPropuesta(
  admin: SupabaseClient,
  fila: Record<string, unknown>,
  solicitud?: Solicitud | null
) {
  const completa = {
    ...fila,
    solicitante: solicitud?.solicitante?.trim().slice(0, 120) || null,
    grupo: solicitud?.grupo?.trim().slice(0, 160) || null,
  };
  const { error } = await admin.from("ia_propuestas").insert(completa);
  if (error && /solicitante|grupo/.test(error.message)) {
    return admin.from("ia_propuestas").insert(fila);
  }
  return { error };
}
