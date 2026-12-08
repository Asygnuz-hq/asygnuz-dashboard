import crypto from "crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { ASYGNUZ_TENANT_ID } from "@/lib/constantes";
import { enviarTexto } from "./evolution";

// Aparte de procesar.ts para que los recordatorios y la agenda puedan
// enviar sin importar el flujo del asistente (evita importaciones en ciclo).
export async function enviarYGuardar(
  jid: string,
  texto: string,
  opciones: { grupoId?: string | null; respuestaA?: string | null; menciones?: string[] } = {}
): Promise<void> {
  const id = await enviarTexto(jid, texto, opciones.menciones ?? []);
  // Evolution también avisa del mensaje enviado (fromMe): se guarda con el
  // mismo wa_id y aquí se completa a quién le respondió.
  await createAdminClient()
    .from("wa_mensajes")
    .upsert(
      {
        tenant_id: ASYGNUZ_TENANT_ID,
        wa_id: id ?? `bot-${crypto.randomUUID()}`,
        chat_jid: jid,
        grupo_id: opciones.grupoId ?? null,
        del_bot: true,
        respuesta_a: opciones.respuestaA ?? null,
        tipo: "texto",
        texto,
        enviado_en: new Date().toISOString(),
      },
      { onConflict: "tenant_id,wa_id" }
    );
}
