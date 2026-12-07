import Anthropic from "@anthropic-ai/sdk";

// Falla de configuración de la clave: su mensaje es seguro de mostrar.
export class ClaveClaudeInvalida extends Error {}

const CLAVE_EN_TEXTO = /sk-ant-[A-Za-z0-9_-]{20,}/g;

// Saca la clave del valor de la variable. Acepta que venga con comillas,
// espacios o dentro del ejemplo de curl que da la consola de Claude (pasa
// al copiar y pegar): toma el único texto con forma de clave. El SDK, si
// recibiera el valor crudo, fallaría al armar el encabezado y su mensaje de
// error incluiría la clave; aquí se corta antes, sin mostrarla.
export function extraerClave(valor: string | undefined): string {
  if (!valor?.trim()) throw new ClaveClaudeInvalida("Falta ANTHROPIC_API_KEY en Vercel.");
  const encontradas = [...new Set(valor.match(CLAVE_EN_TEXTO) ?? [])];
  if (encontradas.length === 1) return encontradas[0];
  if (encontradas.length > 1) {
    throw new ClaveClaudeInvalida("ANTHROPIC_API_KEY en Vercel tiene más de una clave. Deja solo una.");
  }
  throw new ClaveClaudeInvalida(
    `ANTHROPIC_API_KEY en Vercel no tiene una clave de Claude: debe empezar con sk-ant- (el valor guardado tiene ${valor.length} caracteres${valor.trim().startsWith("sk-") ? " y empieza con sk-, pero no con sk-ant-" : ""}).`
  );
}

export function clienteClaude(): Anthropic {
  return new Anthropic({ apiKey: extraerClave(process.env.ANTHROPIC_API_KEY) });
}

// Quita de un mensaje de error cualquier cosa con forma de clave o token,
// antes de guardarlo o mostrarlo.
export function sinSecretos(texto: string): string {
  return texto.replace(/sk-ant-[A-Za-z0-9_-]+/g, "[clave oculta]").replace(/Bearer\s+\S+/gi, "Bearer [oculto]");
}
