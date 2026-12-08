import { createAdminClient } from "@/lib/supabase/admin";
import { ASYGNUZ_TENANT_ID } from "@/lib/constantes";

export const AVISO_SQL_CLIENTE =
  "Para asociar el cliente falta correr supabase/schema-whatsapp-persona-cliente.sql en Supabase.";

// El cliente de una persona es un tenant que exista y no sea ASYGNUZ.
export async function clienteValido(id: string | null | undefined): Promise<boolean> {
  if (!id) return true;
  if (id === ASYGNUZ_TENANT_ID) return false;
  const { data } = await createAdminClient().from("tenants").select("id").eq("id", id).maybeSingle();
  return Boolean(data);
}

// tenant_cliente_id no existe hasta correr su SQL.
export function faltaColumnaCliente(mensaje: string): boolean {
  return /tenant_cliente_id/.test(mensaje);
}
