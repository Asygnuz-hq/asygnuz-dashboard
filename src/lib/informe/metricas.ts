import { calcularRoas, leerConversiones } from "@/lib/meta/conversiones";
import type { CampanaActiva, EstadoCuentaAnuncios, FilaCampana } from "@/lib/meta/client";

// Lógica pura del informe semanal y del vigía: sin llamadas a Meta ni a la
// base, para poder probarla con datos inventados.

export type MetricasCampana = {
  id: string;
  nombre: string;
  gasto: number;
  resultados: number;
  compras: number;
  valorCompras: number;
  clics: number;
  impresiones: number;
};

export type Totales = {
  gasto: number;
  resultados: number;
  costoPorResultado: number | null;
  roas: number | null;
  compras: number;
  valorCompras: number;
  clics: number;
  impresiones: number;
};

export type CambioCampana = {
  nombre: string;
  gastoActual: number;
  gastoAnterior: number;
  resultadosActual: number;
  resultadosAnterior: number;
  costoActual: number | null;
  costoAnterior: number | null;
};

function numero(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

export function aMetricas(filas: FilaCampana[]): MetricasCampana[] {
  return filas.map((f) => {
    const c = leerConversiones(f);
    return {
      id: f.campaign_id ?? f.campaign_name,
      nombre: f.campaign_name,
      gasto: numero(f.spend),
      resultados: c.resultados,
      compras: c.compras,
      valorCompras: c.valorCompras,
      clics: numero(f.clicks),
      impresiones: numero(f.impressions),
    };
  });
}

export function costoPorResultado(gasto: number, resultados: number): number | null {
  return resultados > 0 ? gasto / resultados : null;
}

export function totales(campanas: MetricasCampana[]): Totales {
  const t = campanas.reduce(
    (s, c) => ({
      gasto: s.gasto + c.gasto,
      resultados: s.resultados + c.resultados,
      compras: s.compras + c.compras,
      valorCompras: s.valorCompras + c.valorCompras,
      clics: s.clics + c.clics,
      impresiones: s.impresiones + c.impresiones,
    }),
    { gasto: 0, resultados: 0, compras: 0, valorCompras: 0, clics: 0, impresiones: 0 }
  );
  return {
    ...t,
    costoPorResultado: costoPorResultado(t.gasto, t.resultados),
    // Solo hay ROAS si la cuenta mide ventas; si no, null (no 0).
    roas: t.valorCompras > 0 ? calcularRoas(t.gasto, t.valorCompras) : null,
  };
}

// Cambio porcentual: null si no hay base para comparar.
export function variacion(actual: number | null, anterior: number | null): number | null {
  if (actual === null || anterior === null || anterior === 0) return null;
  return ((actual - anterior) / anterior) * 100;
}

// Las campañas que más se movieron entre una semana y otra, pesando el
// cambio de gasto y de resultados contra el total de la cuenta.
export function campanasQueMasCambiaron(
  actual: MetricasCampana[],
  anterior: MetricasCampana[],
  n = 3
): CambioCampana[] {
  const porId = new Map<string, { a?: MetricasCampana; p?: MetricasCampana }>();
  for (const c of actual) porId.set(c.id, { ...porId.get(c.id), a: c });
  for (const c of anterior) porId.set(c.id, { ...porId.get(c.id), p: c });

  const gastoTotal = Math.max(1, totales(actual).gasto + totales(anterior).gasto);
  const resTotal = Math.max(1, totales(actual).resultados + totales(anterior).resultados);

  return [...porId.values()]
    .map(({ a, p }) => {
      const gastoActual = a?.gasto ?? 0;
      const gastoAnterior = p?.gasto ?? 0;
      const resultadosActual = a?.resultados ?? 0;
      const resultadosAnterior = p?.resultados ?? 0;
      return {
        cambio: {
          nombre: a?.nombre ?? p?.nombre ?? "",
          gastoActual,
          gastoAnterior,
          resultadosActual,
          resultadosAnterior,
          costoActual: costoPorResultado(gastoActual, resultadosActual),
          costoAnterior: costoPorResultado(gastoAnterior, resultadosAnterior),
        },
        peso:
          Math.abs(gastoActual - gastoAnterior) / gastoTotal +
          Math.abs(resultadosActual - resultadosAnterior) / resTotal,
      };
    })
    .filter((x) => x.peso > 0)
    .sort((x, y) => y.peso - x.peso)
    .slice(0, n)
    .map((x) => x.cambio);
}

// ---------------------------------------------------------------------------
// Vigía de campañas: reglas fijas, sin IA.
// ---------------------------------------------------------------------------

export const UMBRALES = {
  // Gasto mínimo en 48 h para avisar que una campaña dejó de dar resultados,
  // en la moneda de la cuenta. Por debajo es ruido.
  gastoMinimoSinResultados: { COP: 40_000, USD: 10, EUR: 10, MXN: 200 } as Record<string, number>,
  gastoMinimoSinResultadosDefecto: 10,
  // Costo por resultado de las últimas 48 h contra su promedio de 14 días.
  multiploCostoDisparado: 2,
  // Resultados mínimos en los 14 días previos para confiar en ese promedio.
  resultadosMinimos14d: 5,
  // Campaña con presupuesto total (de por vida) a la que le queda menos de esto.
  fraccionPresupuestoRestante: 0.15,
  // Cuenta con tope de gasto: avisar al pasar esta fracción del tope.
  fraccionTopeCuenta: 0.9,
  // Token de Meta que vence en menos de estos días.
  diasTokenPorVencer: 7,
} as const;

export type TipoAlerta =
  | "sin_resultados"
  | "costo_disparado"
  | "presupuesto_agotandose"
  | "tope_cuenta"
  | "cuenta_con_problemas"
  | "token_vencido"
  | "token_por_vencer";

export type Alerta = {
  tipo: TipoAlerta;
  // Identifica la alerta dentro del día, para no repetirla.
  clave: string;
  campana: string | null;
  mensaje: string;
  datos: Record<string, unknown>;
};

const ESTADOS_CUENTA: Record<number, string> = {
  2: "está desactivada por Meta",
  3: "tiene un pago pendiente (tarjeta rechazada o sin saldo)",
  7: "está en revisión de riesgo de Meta",
  8: "tiene un pago en proceso",
  9: "está en período de gracia por un pago",
  100: "está en proceso de cierre",
  101: "está cerrada",
};

export function gastoMinimo(moneda: string): number {
  return UMBRALES.gastoMinimoSinResultados[moneda] ?? UMBRALES.gastoMinimoSinResultadosDefecto;
}

function dinero(valor: number, moneda: string): string {
  return valor.toLocaleString("es-CO", {
    style: "currency",
    currency: moneda,
    maximumFractionDigits: moneda === "COP" ? 0 : 2,
  });
}

export function evaluarCuenta(input: {
  conexionId: string;
  cliente: string;
  moneda: string;
  cuenta: EstadoCuentaAnuncios;
  activas: CampanaActiva[];
  ultimas48h: MetricasCampana[];
  previas14d: MetricasCampana[];
}): Alerta[] {
  const { conexionId, cliente, moneda, cuenta, activas, ultimas48h, previas14d } = input;
  const alertas: Alerta[] = [];

  const estado = cuenta.account_status;
  if (estado !== undefined && estado !== 1 && ESTADOS_CUENTA[estado]) {
    alertas.push({
      tipo: "cuenta_con_problemas",
      clave: `${conexionId}:cuenta:${estado}`,
      campana: null,
      mensaje: `La cuenta de anuncios de ${cliente} ${ESTADOS_CUENTA[estado]}.`,
      datos: { account_status: estado, disable_reason: cuenta.disable_reason ?? null },
    });
  }

  const tope = numero(cuenta.spend_cap);
  const gastado = numero(cuenta.amount_spent);
  if (tope > 0 && gastado / tope >= UMBRALES.fraccionTopeCuenta) {
    alertas.push({
      tipo: "tope_cuenta",
      clave: `${conexionId}:tope`,
      campana: null,
      mensaje: `${cliente} ya gastó el ${Math.round((gastado / tope) * 100)} % del tope de gasto de la cuenta; al llegar al 100 % los anuncios se detienen.`,
      datos: { fraccion: gastado / tope },
    });
  }

  const recientes = new Map(ultimas48h.map((c) => [c.id, c]));
  const previas = new Map(previas14d.map((c) => [c.id, c]));

  for (const campana of activas) {
    const r = recientes.get(campana.id);
    const p = previas.get(campana.id);

    // Dejó de dar resultados: gastó en 48 h sin resultados, cuando antes sí daba.
    if (r && r.resultados === 0 && r.gasto >= gastoMinimo(moneda) && (p?.resultados ?? 0) > 0) {
      alertas.push({
        tipo: "sin_resultados",
        clave: `${conexionId}:sin_resultados:${campana.id}`,
        campana: campana.name,
        mensaje: `${cliente} · "${campana.name}" gastó ${dinero(r.gasto, moneda)} en 48 h sin resultados (en los 14 días previos sí daba).`,
        datos: { gasto48h: r.gasto, resultados14d: p?.resultados ?? 0 },
      });
    }

    // Costo por resultado disparado contra su propio promedio de 14 días.
    if (r && p && r.resultados > 0 && p.resultados >= UMBRALES.resultadosMinimos14d) {
      const costo = r.gasto / r.resultados;
      const promedio = p.gasto / p.resultados;
      if (promedio > 0 && costo > promedio * UMBRALES.multiploCostoDisparado) {
        alertas.push({
          tipo: "costo_disparado",
          clave: `${conexionId}:costo:${campana.id}`,
          campana: campana.name,
          mensaje: `${cliente} · "${campana.name}": el costo por resultado subió a ${dinero(costo, moneda)} (su promedio de 14 días es ${dinero(promedio, moneda)}).`,
          datos: { costo48h: costo, promedio14d: promedio },
        });
      }
    }

    // Presupuesto total por agotarse.
    const total = numero(campana.lifetime_budget);
    const restante = numero(campana.budget_remaining);
    if (total > 0 && restante / total < UMBRALES.fraccionPresupuestoRestante) {
      alertas.push({
        tipo: "presupuesto_agotandose",
        clave: `${conexionId}:presupuesto:${campana.id}`,
        campana: campana.name,
        mensaje: `${cliente} · "${campana.name}" tiene ${Math.round((restante / total) * 100)} % de su presupuesto total; se va a detener pronto.`,
        datos: { fraccionRestante: restante / total },
      });
    }
  }

  return alertas;
}

export function alertaDeToken(input: {
  conexionId: string;
  cliente: string;
  tokenExpiraEn: string | null;
  ahora?: number;
}): Alerta | null {
  if (!input.tokenExpiraEn) return null;
  const vence = new Date(input.tokenExpiraEn).getTime();
  if (!Number.isFinite(vence)) return null;
  const dias = (vence - (input.ahora ?? Date.now())) / 86400_000;
  if (dias > UMBRALES.diasTokenPorVencer) return null;
  return dias <= 0
    ? {
        tipo: "token_vencido",
        clave: `${input.conexionId}:token`,
        campana: null,
        mensaje: `La conexión de Meta de ${input.cliente} venció: hay que reconectarla para seguir leyendo la pauta.`,
        datos: { token_expira_en: input.tokenExpiraEn },
      }
    : {
        tipo: "token_por_vencer",
        clave: `${input.conexionId}:token`,
        campana: null,
        mensaje: `La conexión de Meta de ${input.cliente} vence en ${Math.ceil(dias)} ${Math.ceil(dias) === 1 ? "día" : "días"}: conviene reconectarla.`,
        datos: { token_expira_en: input.tokenExpiraEn },
      };
}

// Meta responde 190 cuando el token venció o se retiró el permiso.
export function esErrorDeToken(err: unknown): boolean {
  const m = err instanceof Error ? err.message : String(err);
  return /\[código 190\]|OAuthException|Error validating access token|session has expired/i.test(m);
}
