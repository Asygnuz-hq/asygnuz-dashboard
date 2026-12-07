import { createAdminClient } from "@/lib/supabase/admin";
import { ASYGNUZ_TENANT_ID } from "@/lib/constantes";
import type { MetaConexion } from "@/lib/meta/client";

export const TENANT = ASYGNUZ_TENANT_ID;

// Bogotá no tiene horario de verano: siempre UTC-5.
function hoyBogota(): Date {
  const d = new Date(Date.now() - 5 * 3600_000);
  d.setUTCHours(0, 0, 0, 0);
  return d;
}

export function fechaISO(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function sumarDias(d: Date, dias: number): Date {
  return new Date(d.getTime() + dias * 86400_000);
}

export function hoy(): string {
  return fechaISO(hoyBogota());
}

// La semana que acaba de terminar (lunes a domingo) y la anterior a ella.
export function semanasAComparar(): {
  actual: { desde: string; hasta: string };
  anterior: { desde: string; hasta: string };
} {
  const h = hoyBogota();
  const lunesDeEstaSemana = sumarDias(h, -((h.getUTCDay() + 6) % 7));
  const desde = sumarDias(lunesDeEstaSemana, -7);
  return {
    actual: { desde: fechaISO(desde), hasta: fechaISO(sumarDias(desde, 6)) },
    anterior: { desde: fechaISO(sumarDias(desde, -7)), hasta: fechaISO(sumarDias(desde, -1)) },
  };
}

// Cuentas de anuncios de los clientes que maneja ASYGNUZ.
export async function conexionesConPauta(): Promise<MetaConexion[]> {
  const { data, error } = await createAdminClient()
    .from("meta_conexiones")
    .select("*")
    .eq("tenant_id", TENANT)
    .not("ad_account_id", "is", null)
    .order("cliente_nombre");
  if (error) throw new Error(`No se pudieron leer las cuentas de Meta: ${error.message}`);
  return (data as MetaConexion[]) ?? [];
}

// Pocas cuentas a la vez: respeta los límites de la API de Meta y el tiempo
// máximo de la función.
export async function enParalelo<T, R>(items: T[], limite: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const salida: R[] = new Array(items.length);
  let siguiente = 0;
  async function trabajador() {
    while (siguiente < items.length) {
      const i = siguiente++;
      salida[i] = await fn(items[i]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limite, items.length) }, trabajador));
  return salida;
}

export function whatsappConfigurado(): boolean {
  return Boolean(process.env.EVOLUTION_API_URL && process.env.EVOLUTION_API_KEY && process.env.EVOLUTION_INSTANCIA);
}

// Teléfonos de la lista del asistente con esos roles (no bloqueados).
export async function telefonosConRol(roles: ("admin" | "pm")[]): Promise<string[]> {
  const { data } = await createAdminClient()
    .from("wa_personas")
    .select("telefono")
    .eq("tenant_id", TENANT)
    .in("rol", roles)
    .eq("bloqueado", false);
  return (data ?? []).map((p) => p.telefono as string);
}

export function urlApp(ruta: string): string {
  return `${(process.env.APP_URL ?? "https://app.asygnuz.com").replace(/\/$/, "")}${ruta}`;
}
