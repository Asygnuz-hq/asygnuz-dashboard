import { claveCronValida, cronAutorizado } from "@/lib/cronAuth";
import { procesarPublicacion, publicacionesPendientes } from "@/lib/meta/publicarInstagram";

export const maxDuration = 300;

// Tiempo para tomar una publicación más; lo que no alcance, va al minuto siguiente.
const PRESUPUESTO_MS = 200_000;

// GET /api/cron/publicar-instagram — lo llama pg_cron (Supabase) cada minuto,
// solo cuando hay publicaciones de la parrilla cuya hora llegó o que
// Instagram está procesando (ver supabase/schema-publicacion-instagram.sql).
export async function GET(request: Request) {
  if (!cronAutorizado(request) && !(await claveCronValida(request))) {
    return Response.json({ error: "No autorizado." }, { status: 401 });
  }
  const inicio = Date.now();
  try {
    const ids = await publicacionesPendientes();
    const resultados: Record<string, string> = {};
    // Una por una: todas salen por la misma app de Meta.
    for (const id of ids) {
      if (Date.now() - inicio > PRESUPUESTO_MS) break;
      resultados[id] = (await procesarPublicacion(id)).estado;
    }
    return Response.json({ pendientes: ids.length, resultados });
  } catch (err) {
    console.error("[cron publicar-instagram]", err);
    return Response.json({ error: err instanceof Error ? err.message : "Falló la publicación." }, { status: 500 });
  }
}
