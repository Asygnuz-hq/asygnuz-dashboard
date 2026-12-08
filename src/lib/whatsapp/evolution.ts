// Cliente mínimo de Evolution API (v2), el puente con el número de WhatsApp
// del asistente. Corre solo en servidor: la API key nunca llega al navegador.
// Rutas según la documentación de Evolution v2; si se cambia de versión,
// revisar /message/sendText, /message/sendReaction y /group/findGroupInfos.

type ClaveMensaje = { remoteJid: string; fromMe: boolean; id: string; participant?: string };

function config() {
  const url = process.env.EVOLUTION_API_URL;
  const apiKey = process.env.EVOLUTION_API_KEY;
  const instancia = process.env.EVOLUTION_INSTANCIA;
  if (!url || !apiKey || !instancia) {
    throw new Error("Faltan EVOLUTION_API_URL, EVOLUTION_API_KEY o EVOLUTION_INSTANCIA.");
  }
  return { url: url.replace(/\/$/, ""), apiKey, instancia: encodeURIComponent(instancia) };
}

async function evolutionFetch<T>(ruta: string, init: { method: "GET" | "POST"; body?: unknown }): Promise<T> {
  const { url, apiKey } = config();
  const res = await fetch(`${url}${ruta}`, {
    method: init.method,
    headers: { apikey: apiKey, ...(init.body ? { "Content-Type": "application/json" } : {}) },
    body: init.body ? JSON.stringify(init.body) : undefined,
    cache: "no-store",
  });
  if (!res.ok) {
    const detalle = await res.text().catch(() => "");
    console.error(`[evolution] ${init.method} ${ruta} -> HTTP ${res.status}: ${detalle.slice(0, 300)}`);
    throw new Error(`Evolution respondió HTTP ${res.status}`);
  }
  return (await res.json().catch(() => ({}))) as T;
}

// WhatsApp corta mensajes muy largos; se manda en partes si hace falta.
// menciones: teléfonos a etiquetar. El texto debe traer "@<teléfono>" para
// que WhatsApp muestre la etiqueta; Evolution arma el jid con el número.
export async function enviarTexto(jid: string, texto: string, menciones: string[] = []): Promise<string | null> {
  const { instancia } = config();
  const partes = texto.match(/[\s\S]{1,3500}(?=\s|$)|[\s\S]{1,3500}/g) ?? [texto];
  let ultimoId: string | null = null;
  for (const parte of partes) {
    const enEstaParte = menciones.filter((t) => parte.includes(`@${t}`));
    const r = await evolutionFetch<{ key?: { id?: string } }>(`/message/sendText/${instancia}`, {
      method: "POST",
      body: { number: jid, text: parte.trim(), ...(enEstaParte.length ? { mentioned: enEstaParte } : {}) },
    });
    ultimoId = r.key?.id ?? ultimoId;
  }
  return ultimoId;
}

export async function reaccionar(clave: ClaveMensaje, emoji: string): Promise<void> {
  const { instancia } = config();
  await evolutionFetch(`/message/sendReaction/${instancia}`, {
    method: "POST",
    body: { key: clave, reaction: emoji },
  });
}

export async function nombreDeGrupo(jid: string): Promise<string | null> {
  try {
    const { instancia } = config();
    const r = await evolutionFetch<{ subject?: string }>(
      `/group/findGroupInfos/${instancia}?groupJid=${encodeURIComponent(jid)}`,
      { method: "GET" }
    );
    return r.subject?.trim() || null;
  } catch {
    return null;
  }
}

// En los grupos WhatsApp suele mandar solo el LID de quien escribe. Los datos
// del grupo a veces traen el número de cada participante (phoneNumber): con
// eso se reconoce a la persona. null si WhatsApp no lo muestra.
export async function telefonoPorLid(grupoJid: string, lid: string): Promise<string | null> {
  try {
    const { instancia } = config();
    const r = await evolutionFetch<{ participants?: { id?: string; phoneNumber?: string; jid?: string }[] }>(
      `/group/findGroupInfos/${instancia}?groupJid=${encodeURIComponent(grupoJid)}`,
      { method: "GET" }
    );
    const p = (r.participants ?? []).find((x) => x.id?.split("@")[0].split(":")[0] === lid);
    const jid = [p?.phoneNumber, p?.jid].find((v) => v?.endsWith("@s.whatsapp.net"));
    return jid ? jid.split("@")[0].split(":")[0].replace(/\D/g, "") || null : null;
  } catch {
    return null;
  }
}
