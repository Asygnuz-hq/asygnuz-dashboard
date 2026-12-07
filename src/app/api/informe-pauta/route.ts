import { createAdminClient } from "@/lib/supabase/admin";
import { requireMarketingPauta } from "@/lib/informe/auth";

const FECHA = /^\d{4}-\d{2}-\d{2}$/;

// GET /api/informe-pauta?semana=AAAA-MM-DD
// El informe de esa semana (o el último), la lista de semanas para el
// histórico y las alertas del vigía de los últimos 7 días. Todo filtrado por
// el tenant de la sesión.
export async function GET(request: Request) {
  const auth = await requireMarketingPauta();
  if (auth instanceof Response) return auth;

  const semana = new URL(request.url).searchParams.get("semana");
  const admin = createAdminClient();
  const hace7 = new Date(Date.now() - 7 * 86400_000).toISOString().slice(0, 10);

  let consultaInforme = admin
    .from("pauta_informes")
    .select("id, semana_inicio, semana_fin, resumen_general, alertas, recomendaciones, por_cliente, enviado_whatsapp, creado_en")
    .eq("tenant_id", auth.tenantId);
  consultaInforme =
    semana && FECHA.test(semana)
      ? consultaInforme.eq("semana_inicio", semana)
      : consultaInforme.order("semana_inicio", { ascending: false }).limit(1);

  const [informe, semanas, alertas] = await Promise.all([
    consultaInforme.maybeSingle(),
    admin
      .from("pauta_informes")
      .select("semana_inicio, semana_fin")
      .eq("tenant_id", auth.tenantId)
      .order("semana_inicio", { ascending: false })
      .limit(26),
    admin
      .from("pauta_alertas")
      .select("id, fecha, cliente_nombre, campana, tipo, mensaje")
      .eq("tenant_id", auth.tenantId)
      .gte("fecha", hace7)
      .order("fecha", { ascending: false })
      .order("creado_en", { ascending: false })
      .limit(100),
  ]);

  const fallo = informe.error ?? semanas.error ?? alertas.error;
  if (fallo) {
    console.error("[informe-pauta]", fallo);
    return Response.json({ error: "No se pudo cargar el informe. ¿Ya se corrió supabase/schema-informe-pauta.sql?" }, { status: 500 });
  }

  return Response.json({
    informe: informe.data ?? null,
    semanas: semanas.data ?? [],
    alertas: alertas.data ?? [],
    puedeGenerar: auth.esAdmin,
  });
}
