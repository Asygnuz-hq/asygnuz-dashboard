// Conversiones de Meta Ads sin contar doble.
//
// Meta reporta el MISMO hecho bajo varios action_type que se solapan:
//
//   - 'omni_purchase' (todas las compras: web, app, tienda física y dentro de
//     Meta) ya incluye 'purchase', que a su vez incluye
//     'offsite_conversion.fb_pixel_purchase'.
//   - 'lead' ya incluye 'offsite_conversion.fb_pixel_lead' (píxel de la web) y
//     'onsite_conversion.lead_grouped' (formularios instantáneos de Meta).
//
// Antes se sumaban todos (o, peor, todas las acciones juntas: likes,
// reproducciones, clics...) y cada venta y cada lead quedaban contados dos o
// tres veces. Aquí se toma UNA fuente por concepto, en orden de preferencia,
// y los conceptos nunca se mezclan entre sí.
//
// Sin imports a propósito: es lógica pura y se prueba con Node directo
// (ver scripts/test-conversiones-meta.mjs).

export type AccionMeta = { action_type: string; value: string };

export type FilaConConversiones = {
  spend?: string;
  actions?: AccionMeta[];
  action_values?: AccionMeta[];
  purchase_roas?: AccionMeta[];
};

export type Conversiones = {
  /** Compras atribuidas por Meta (una sola fuente, sin duplicar). */
  compras: number;
  /** Valor de esas compras, en la moneda de la cuenta de anuncios. */
  valorCompras: number;
  /**
   * Retorno sobre la inversión: valor de compras / gasto.
   * null = no hubo gasto (no hay nada que medir).
   * 0    = hubo gasto y Meta no atribuyó ninguna venta.
   */
  roas: number | null;
  leads: number;
  conversaciones: number;
  clicsEnlace: number;
  /**
   * Lo que el cliente entiende por "resultado": alguien que compró, dejó sus
   * datos o escribió. Son hechos distintos, así que sumarlos no duplica.
   */
  resultados: number;
};

// De la más completa a la más estrecha. Se usa la PRIMERA que exista.
export const FUENTES_COMPRA = [
  "omni_purchase",
  "purchase",
  "offsite_conversion.fb_pixel_purchase",
] as const;

const CONVERSACION = "onsite_conversion.messaging_conversation_started_7d";
const CLIC_ENLACE = "link_click";

function numero(valor: unknown): number {
  const n = Number(valor);
  return Number.isFinite(n) ? n : 0;
}

function valorDe(lista: AccionMeta[] | undefined, tipo: string): number | null {
  const accion = lista?.find((a) => a.action_type === tipo);
  return accion ? numero(accion.value) : null;
}

/** El valor de la primera fuente que exista. Nunca suma fuentes solapadas. */
export function primeraFuente(lista: AccionMeta[] | undefined, fuentes: readonly string[]): number {
  for (const fuente of fuentes) {
    const v = valorDe(lista, fuente);
    if (v !== null) return v;
  }
  return 0;
}

export function leadsSinDoble(lista: AccionMeta[] | undefined): number {
  const agregado = valorDe(lista, "lead");
  if (agregado !== null) return agregado;
  // Sin el agregado, las dos fuentes sí son disjuntas (formulario dentro de
  // Meta y píxel de la web), así que se suman.
  return (
    (valorDe(lista, "onsite_conversion.lead_grouped") ?? 0) +
    (valorDe(lista, "offsite_conversion.fb_pixel_lead") ?? 0)
  );
}

export function calcularRoas(gasto: number, valorCompras: number, roasMeta = 0): number | null {
  if (gasto <= 0) return null;
  if (valorCompras > 0) return valorCompras / gasto;
  // Respaldo por si Meta solo mandó el ROAS y no el valor.
  if (roasMeta > 0) return roasMeta;
  return 0;
}

export function leerConversiones(fila: FilaConConversiones): Conversiones {
  const gasto = numero(fila.spend);
  const compras = primeraFuente(fila.actions, FUENTES_COMPRA);
  const valorCompras = primeraFuente(fila.action_values, FUENTES_COMPRA);
  const roasMeta = primeraFuente(fila.purchase_roas, FUENTES_COMPRA);
  const leads = leadsSinDoble(fila.actions);
  const conversaciones = valorDe(fila.actions, CONVERSACION) ?? 0;
  const clicsEnlace = valorDe(fila.actions, CLIC_ENLACE) ?? 0;

  return {
    compras,
    valorCompras,
    roas: calcularRoas(gasto, valorCompras, roasMeta),
    leads,
    conversaciones,
    clicsEnlace,
    resultados: compras + leads + conversaciones,
  };
}

/**
 * ROAS de un conjunto de filas. Suma valores y gastos ANTES de dividir: el
 * promedio de varios ROAS no es el ROAS del total (una campaña de $10.000 con
 * ROAS 10 no pesa lo mismo que una de $1.000.000 con ROAS 1).
 */
export function roasDelTotal(filas: { gasto: number; valorCompras: number }[]): number | null {
  const gasto = filas.reduce((s, f) => s + f.gasto, 0);
  const valor = filas.reduce((s, f) => s + f.valorCompras, 0);
  return calcularRoas(gasto, valor);
}

/** "3,2x" o "—". Siempre con una cifra decimal: 0,9x y 1,0x no son lo mismo. */
export function formatoRoas(roas: number | null): string {
  if (roas === null) return "—";
  return `${roas.toLocaleString("es-CO", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}x`;
}
