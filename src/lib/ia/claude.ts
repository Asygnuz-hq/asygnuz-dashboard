import Anthropic from "@anthropic-ai/sdk";

// Falla de configuración de la clave: su mensaje es seguro de mostrar.
export class ClaveClaudeInvalida extends Error {}

const FORMATO_CLAVE = /^sk-ant-[A-Za-z0-9_-]{20,}$/;

// Cliente de Claude con la clave revisada antes de usarla. Si la variable
// trae algo que no es solo la clave (un comando curl pegado entero, espacios,
// saltos de línea), el SDK fallaría al armar el encabezado y su mensaje de
// error incluiría el valor de la clave. Aquí se corta antes, sin mostrarlo.
export function clienteClaude(): Anthropic {
  const clave = process.env.ANTHROPIC_API_KEY?.trim();
  if (!clave) throw new ClaveClaudeInvalida("Falta ANTHROPIC_API_KEY en Vercel.");
  if (!FORMATO_CLAVE.test(clave)) {
    throw new ClaveClaudeInvalida(
      "ANTHROPIC_API_KEY en Vercel no es válida: debe ser solo la clave (empieza con sk-ant-), sin comandos ni espacios."
    );
  }
  return new Anthropic({ apiKey: clave });
}

// Quita de un mensaje de error cualquier cosa con forma de clave o token,
// antes de guardarlo o mostrarlo.
export function sinSecretos(texto: string): string {
  return texto.replace(/sk-ant-[A-Za-z0-9_-]+/g, "[clave oculta]").replace(/Bearer\s+\S+/gi, "Bearer [oculto]");
}
