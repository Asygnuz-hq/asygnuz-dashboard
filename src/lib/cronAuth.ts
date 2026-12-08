import { timingSafeEqual } from "node:crypto";

// Vercel llama a los crons con `Authorization: Bearer $CRON_SECRET`.
// Antes se comparaba con `!==` contra `Bearer ${process.env.CRON_SECRET}`:
// si la variable no estaba definida, "Bearer undefined" abría la ruta a
// cualquiera. Ahora sin secreto configurado se rechaza todo, y la
// comparación es de tiempo constante.
export function cronAutorizado(request: Request): boolean {
  const secreto = process.env.CRON_SECRET;
  if (!secreto) return false;
  const recibido = Buffer.from(request.headers.get("authorization") ?? "");
  const esperado = Buffer.from(`Bearer ${secreto}`);
  return recibido.length === esperado.length && timingSafeEqual(recibido, esperado);
}

// Crons que dispara pg_cron desde Supabase (recordatorios y agenda de
// WhatsApp). La clave la genera el propio SQL en la tabla app_secretos y
// nadie tiene que copiarla: Supabase la manda en x-clave-cron y aquí se
// compara con la misma fila. Se guarda en memoria unos minutos.
let claveEnMemoria: { valor: string | null; vence: number } | null = null;

export async function claveCronValida(request: Request): Promise<boolean> {
  const recibida = request.headers.get("x-clave-cron");
  if (!recibida) return false;
  if (!claveEnMemoria || claveEnMemoria.vence < Date.now()) {
    const { createAdminClient } = await import("@/lib/supabase/admin");
    const { data } = await createAdminClient()
      .from("app_secretos")
      .select("valor")
      .eq("nombre", "crons_whatsapp")
      .maybeSingle();
    claveEnMemoria = { valor: (data?.valor as string | undefined) ?? null, vence: Date.now() + 5 * 60_000 };
  }
  const esperada = claveEnMemoria.valor;
  if (!esperada || esperada.length < 32) return false;
  const a = Buffer.from(recibida);
  const b = Buffer.from(esperada);
  return a.length === b.length && timingSafeEqual(a, b);
}
