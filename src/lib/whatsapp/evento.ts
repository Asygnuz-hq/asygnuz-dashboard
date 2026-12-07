// Traduce el evento messages.upsert de Evolution (formato de Baileys) a lo
// que usa el dashboard. El formato no es un contrato estable: todo se lee
// con cuidado y lo que no se entiende se ignora.

export type TipoMensaje = "texto" | "audio" | "imagen" | "video" | "documento" | "otro";

export type MensajeEntrante = {
  waId: string;
  chatJid: string;
  esGrupo: boolean;
  delBot: boolean;
  autorJid: string | null;
  autorTelefono: string | null;
  // Id interno de WhatsApp (LID) de quien escribe, si vino.
  autorLid: string | null;
  autorNombre: string | null;
  tipo: TipoMensaje;
  texto: string | null;
  menciones: string[];
  enviadoEn: Date;
  clave: { remoteJid: string; fromMe: boolean; id: string; participant?: string };
};

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === "object" ? (v as Json) : {});
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);

// "573001234567:12@s.whatsapp.net" -> "573001234567". Los LID (@lid) no son
// teléfonos: se guardan como jid y se cruzan con wa_personas.lid.
export function telefonoDeJid(jid: string | null): string | null {
  if (!jid || !jid.endsWith("@s.whatsapp.net")) return null;
  const digitos = jid.split("@")[0].split(":")[0].replace(/\D/g, "");
  return digitos || null;
}

export function idDeJid(jid: string | null): string | null {
  if (!jid) return null;
  return jid.split("@")[0].split(":")[0] || null;
}

export function leerMensaje(evento: unknown): MensajeEntrante | null {
  const e = obj(evento);
  const nombreEvento = String(e.event ?? "").toLowerCase().replace(/_/g, ".");
  if (nombreEvento !== "messages.upsert") return null;

  const data = obj(e.data);
  const key = obj(data.key);
  const chatJid = str(key.remoteJid);
  const waId = str(key.id);
  if (!chatJid || !waId) return null;
  // Estados, canales y difusiones no son conversaciones de trabajo.
  if (chatJid === "status@broadcast" || chatJid.endsWith("@newsletter") || chatJid.endsWith("@broadcast")) {
    return null;
  }

  const esGrupo = chatJid.endsWith("@g.us");
  // Con LID, WhatsApp manda el número real en un campo alterno cuando lo conoce.
  const candidatos = esGrupo
    ? [key.participantPn, key.participantAlt, key.participant, data.participant]
    : [key.remoteJidAlt, key.senderPn, chatJid];
  const jids = candidatos.map(str).filter((v): v is string => Boolean(v));
  const autorTelefono = jids.map(telefonoDeJid).find(Boolean) ?? null;
  const autorJid = jids[0] ?? null;
  const autorLid = idDeJid(jids.find((j) => j.endsWith("@lid")) ?? null);

  const m = obj(data.message);
  const ext = obj(m.extendedTextMessage);
  let tipo: TipoMensaje = "otro";
  let texto: string | null = null;
  if (str(m.conversation)) {
    tipo = "texto";
    texto = str(m.conversation);
  } else if (str(ext.text)) {
    tipo = "texto";
    texto = str(ext.text);
  } else if (m.audioMessage) {
    tipo = "audio";
  } else if (m.imageMessage) {
    tipo = "imagen";
    texto = str(obj(m.imageMessage).caption);
  } else if (m.videoMessage) {
    tipo = "video";
    texto = str(obj(m.videoMessage).caption);
  } else if (m.documentMessage || m.documentWithCaptionMessage) {
    tipo = "documento";
    texto = str(obj(m.documentMessage).caption) ?? str(obj(m.documentMessage).fileName);
  }

  const contexto = obj(ext.contextInfo);
  const menciones = Array.isArray(contexto.mentionedJid)
    ? contexto.mentionedJid.filter((j): j is string => typeof j === "string")
    : [];

  const ts = Number(data.messageTimestamp);
  const enviadoEn = Number.isFinite(ts) && ts > 0 ? new Date(ts * 1000) : new Date();

  return {
    waId,
    chatJid,
    esGrupo,
    delBot: key.fromMe === true,
    autorJid,
    autorTelefono,
    autorLid,
    autorNombre: str(data.pushName),
    tipo,
    texto,
    menciones,
    enviadoEn,
    clave: {
      remoteJid: chatJid,
      fromMe: key.fromMe === true,
      id: waId,
      ...(str(key.participant) ? { participant: str(key.participant)! } : {}),
    },
  };
}

// El bot fue llamado si lo mencionaron (por número o LID) o si el texto
// empieza con "asistente" / "@asistente".
export function mencionaAlBot(m: MensajeEntrante): boolean {
  const ids = [process.env.WHATSAPP_BOT_NUMERO, process.env.WHATSAPP_BOT_LID]
    .map((v) => v?.replace(/\D/g, ""))
    .filter((v): v is string => Boolean(v));
  if (m.menciones.some((j) => ids.includes(idDeJid(j) ?? ""))) return true;
  const texto = m.texto ?? "";
  if (ids.some((id) => texto.includes(`@${id}`))) return true;
  return /^\s*@?asistente\b/i.test(texto);
}
