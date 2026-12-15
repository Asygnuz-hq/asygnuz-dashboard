import { createPublicKey, verify, type JsonWebKey } from "node:crypto";

// Verifica el token de identidad de Google que manda el script de Apps Script
// de las reuniones (ScriptApp.getIdentityToken()). Así el script no necesita
// ningún secreto: Google firma quién es la cuenta y aquí se comprueba la firma,
// que no esté vencido y que la cuenta esté en REUNIONES_GOOGLE_EMAILS.

const CERTS_URL = "https://www.googleapis.com/oauth2/v3/certs";
const EMISORES = new Set(["accounts.google.com", "https://accounts.google.com"]);

type Jwk = JsonWebKey & { kid?: string };
let cache: { claves: Jwk[]; vence: number } | null = null;

async function clavesDeGoogle(forzar = false): Promise<Jwk[]> {
  if (!forzar && cache && cache.vence > Date.now()) return cache.claves;
  const res = await fetch(CERTS_URL, { cache: "no-store" });
  if (!res.ok) throw new Error(`Google no entregó sus llaves públicas (HTTP ${res.status}).`);
  const { keys } = (await res.json()) as { keys: Jwk[] };
  cache = { claves: keys, vence: Date.now() + 3600_000 };
  return keys;
}

function base64url(parte: string): Buffer {
  return Buffer.from(parte.replace(/-/g, "+").replace(/_/g, "/"), "base64");
}

function correosPermitidos(): Set<string> {
  return new Set(
    (process.env.REUNIONES_GOOGLE_EMAILS ?? "")
      .split(",")
      .map((c) => c.trim().toLowerCase())
      .filter(Boolean)
  );
}

// Devuelve el correo verificado, o null si el token no sirve.
export async function correoDeTokenGoogle(token: string): Promise<string | null> {
  const permitidos = correosPermitidos();
  if (permitidos.size === 0) return null;

  const partes = token.split(".");
  if (partes.length !== 3) return null;
  const [h, p, firma] = partes;

  let cabecera: { alg?: string; kid?: string };
  let datos: { iss?: string; aud?: string; exp?: number; email?: string; email_verified?: boolean | string };
  try {
    cabecera = JSON.parse(base64url(h).toString("utf8"));
    datos = JSON.parse(base64url(p).toString("utf8"));
  } catch {
    return null;
  }
  if (cabecera.alg !== "RS256" || !cabecera.kid) return null;

  let jwk = (await clavesDeGoogle()).find((k) => k.kid === cabecera.kid);
  // Google rota sus llaves: si no está, se piden de nuevo una vez.
  if (!jwk) jwk = (await clavesDeGoogle(true)).find((k) => k.kid === cabecera.kid);
  if (!jwk) return null;

  const valida = verify(
    "RSA-SHA256",
    Buffer.from(`${h}.${p}`),
    createPublicKey({ key: jwk, format: "jwk" }),
    base64url(firma)
  );
  if (!valida) return null;

  if (!datos.iss || !EMISORES.has(datos.iss)) return null;
  if (!datos.exp || datos.exp * 1000 < Date.now() - 60_000) return null;
  if (datos.email_verified !== true && datos.email_verified !== "true") return null;

  // Si se fijó el aud (el id del proyecto de Apps Script), se exige; si no, se
  // registra para fijarlo después y que solo ese script pueda mandar reuniones.
  const audEsperado = process.env.REUNIONES_GOOGLE_AUD?.trim();
  if (audEsperado && datos.aud !== audEsperado) {
    console.warn("[reuniones] token rechazado: aud distinto de REUNIONES_GOOGLE_AUD", datos.aud);
    return null;
  }
  if (!audEsperado) console.info("[reuniones] token de Google con aud", datos.aud);

  const correo = datos.email?.toLowerCase();
  if (correo && permitidos.has(correo)) return correo;
  console.warn("[reuniones] token rechazado: la cuenta no está en REUNIONES_GOOGLE_EMAILS", correo);
  return null;
}
