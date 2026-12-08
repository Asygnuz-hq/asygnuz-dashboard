import { createAdminClient } from "@/lib/supabase/admin";
import { enviarYGuardar } from "@/lib/whatsapp/procesar";
import { gruposInternosConEnfoque } from "@/lib/whatsapp/seguimiento";
import {
  fetchCampanasActivas,
  fetchEstadoCuentaAnuncios,
  fetchInsightsPorCampana,
  type MetaConexion,
} from "@/lib/meta/client";
import { sinSecretos } from "@/lib/ia/claude";
import { aMetricas, alertaDeToken, esErrorDeToken, evaluarCuenta, type Alerta } from "./metricas";
import {
  TENANT,
  conexionesConPauta,
  enParalelo,
  fechaISO,
  hoy,
  sumarDias,
  telefonosConRol,
  urlApp,
  whatsappConfigurado,
} from "./comun";

type AlertaDeCliente = Alerta & { conexion_id: string; cliente: string };

async function revisarCuenta(conexion: MetaConexion, fecha: string): Promise<{ alertas: AlertaDeCliente[]; error: boolean }> {
  const marcar = (a: Alerta): AlertaDeCliente => ({ ...a, conexion_id: conexion.id, cliente: conexion.cliente_nombre });
  const alertas: AlertaDeCliente[] = [];

  const token = alertaDeToken({ conexionId: conexion.id, cliente: conexion.cliente_nombre, tokenExpiraEn: conexion.token_expira_en });
  if (token) alertas.push(marcar(token));

  const dia = new Date(`${fecha}T00:00:00Z`);
  try {
    // Cuatro llamadas por cuenta al día: estado, campañas activas, últimas 48 h
    // (ayer y hoy) y los 14 días anteriores a eso.
    const [cuenta, activas, filas48h, filas14d] = await Promise.all([
      fetchEstadoCuentaAnuncios(conexion),
      fetchCampanasActivas(conexion),
      fetchInsightsPorCampana(conexion, fechaISO(sumarDias(dia, -1)), fecha),
      fetchInsightsPorCampana(conexion, fechaISO(sumarDias(dia, -15)), fechaISO(sumarDias(dia, -2))),
    ]);
    alertas.push(
      ...evaluarCuenta({
        conexionId: conexion.id,
        cliente: conexion.cliente_nombre,
        moneda: cuenta.currency ?? "USD",
        cuenta,
        activas,
        ultimas48h: aMetricas(filas48h),
        previas14d: aMetricas(filas14d),
      }).map(marcar)
    );
    return { alertas, error: false };
  } catch (err) {
    console.error("[vigía pauta]", conexion.cliente_nombre, sinSecretos(err instanceof Error ? err.message : String(err)));
    if (esErrorDeToken(err) && !token) {
      alertas.push(
        marcar({
          tipo: "token_vencido",
          clave: `${conexion.id}:token`,
          campana: null,
          mensaje: `Meta rechazó el acceso a la cuenta de ${conexion.cliente_nombre} (token vencido o permiso retirado): hay que reconectarla.`,
          datos: {},
        })
      );
    }
    return { alertas, error: true };
  }
}

export async function ejecutarVigia(): Promise<{ revisadas: number; alertas: number; nuevas: number; errores: number; enviados: number }> {
  const fecha = hoy();
  const conexiones = await conexionesConPauta();
  const resultados = await enParalelo(conexiones, 4, (c) => revisarCuenta(c, fecha));
  const todas = resultados.flatMap((r) => r.alertas);
  const errores = resultados.filter((r) => r.error).length;

  // La misma alerta no se guarda (ni se avisa) dos veces el mismo día: la
  // base ignora los duplicados por (tenant, fecha, clave) y devuelve solo las nuevas.
  let nuevas: { cliente_nombre: string; mensaje: string }[] = [];
  if (todas.length > 0) {
    const { data, error } = await createAdminClient()
      .from("pauta_alertas")
      .upsert(
        todas.map((a) => ({
          tenant_id: TENANT,
          fecha,
          clave: a.clave,
          conexion_id: a.conexion_id,
          cliente_nombre: a.cliente,
          campana: a.campana,
          tipo: a.tipo,
          mensaje: a.mensaje,
          datos: a.datos,
        })),
        { onConflict: "tenant_id,fecha,clave", ignoreDuplicates: true }
      )
      .select("cliente_nombre, mensaje");
    if (error) throw new Error(`No se guardaron las alertas: ${error.message}`);
    nuevas = data ?? [];
  }

  let enviados = 0;
  if (nuevas.length > 0 && whatsappConfigurado()) {
    const texto =
      `Vigía de campañas: ${nuevas.length} ${nuevas.length === 1 ? "alerta nueva" : "alertas nuevas"}\n\n` +
      nuevas.map((a) => `- ${a.mensaje}`).join("\n") +
      `\n\n${urlApp("/marketing/informe")}`;
    // Si hay grupo de marketing, las alertas van ahí; si no, a los admins.
    const grupos = await gruposInternosConEnfoque("marketing");
    const destinos = grupos.length
      ? grupos.map((g) => ({ jid: g.jid, grupoId: g.id }))
      : (await telefonosConRol(["admin"])).map((t) => ({ jid: `${t}@s.whatsapp.net`, grupoId: null }));
    for (const d of destinos) {
      try {
        await enviarYGuardar(d.jid, texto, { grupoId: d.grupoId });
        enviados++;
      } catch (err) {
        console.error("[vigía pauta] WhatsApp", err);
      }
    }
  }

  return { revisadas: conexiones.length, alertas: todas.length, nuevas: nuevas.length, errores, enviados };
}
