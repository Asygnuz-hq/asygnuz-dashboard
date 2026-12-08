import { claveCronValida, cronAutorizado } from "@/lib/cronAuth";
import { borradoresInformeClientes } from "@/lib/whatsapp/seguimiento";

export const maxDuration = 300;

// GET /api/cron/informe-clientes — pg_cron (Supabase) los viernes a las 4 p. m.
// de Colombia: el encargado de cada cliente recibe por privado el borrador
// del informe de la semana. Nada sale solo al cliente.
export async function GET(request: Request) {
  if (!cronAutorizado(request) && !(await claveCronValida(request))) {
    return Response.json({ error: "No autorizado." }, { status: 401 });
  }
  try {
    return Response.json(await borradoresInformeClientes());
  } catch (err) {
    console.error("[cron informe-clientes]", err);
    return Response.json({ error: err instanceof Error ? err.message : "Falló el informe." }, { status: 500 });
  }
}
