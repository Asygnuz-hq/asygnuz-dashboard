// Prueba de src/lib/meta/conversiones.ts (compras, leads, ROAS sin contar doble).
// Uso: node --import ./scripts/ts-ext-hook.mjs scripts/test-conversiones-meta.mjs
import assert from "node:assert/strict";
import {
  leerConversiones,
  roasDelTotal,
  formatoRoas,
  leadsSinDoble,
} from "../src/lib/meta/conversiones";

const a = (action_type, value) => ({ action_type, value: String(value) });
let n = 0;
const prueba = (nombre, fn) => { fn(); n++; console.log(`  ok  ${nombre}`); };

prueba("una compra reportada en 3 tipos solapados cuenta UNA vez", () => {
  const c = leerConversiones({
    spend: "100000",
    actions: [a("omni_purchase", 3), a("purchase", 3), a("offsite_conversion.fb_pixel_purchase", 3)],
  });
  assert.equal(c.compras, 3);
});

prueba("lead agregado no se suma con sus partes", () => {
  assert.equal(
    leadsSinDoble([a("lead", 5), a("offsite_conversion.fb_pixel_lead", 2), a("onsite_conversion.lead_grouped", 3)]),
    5
  );
});

prueba("sin el agregado, las dos fuentes disjuntas de lead sí se suman", () => {
  assert.equal(leadsSinDoble([a("offsite_conversion.fb_pixel_lead", 2), a("onsite_conversion.lead_grouped", 3)]), 5);
});

prueba("ROAS = valor de compras / gasto", () => {
  const c = leerConversiones({
    spend: "100000",
    actions: [a("omni_purchase", 2)],
    action_values: [a("omni_purchase", 450000), a("purchase", 450000)],
  });
  assert.equal(c.valorCompras, 450000);
  assert.equal(c.roas, 4.5);
});

prueba("gastó y no vendió: ROAS 0, no vacío", () => {
  assert.equal(leerConversiones({ spend: "50000", actions: [a("link_click", 40)] }).roas, 0);
});

prueba("sin gasto: ROAS vacío (null), no 0", () => {
  assert.equal(leerConversiones({ spend: "0", actions: [] }).roas, null);
});

prueba("si Meta solo manda purchase_roas, se usa de respaldo", () => {
  assert.equal(leerConversiones({ spend: "1000", purchase_roas: [a("omni_purchase", "2.75")] }).roas, 2.75);
});

prueba("las métricas de vanidad NO cuentan como resultado", () => {
  const c = leerConversiones({
    spend: "1000",
    actions: [a("video_view", 5000), a("post_engagement", 800), a("page_engagement", 900), a("link_click", 60)],
  });
  assert.equal(c.resultados, 0);
  assert.equal(c.clicsEnlace, 60);
});

prueba("resultados = compras + leads + conversaciones", () => {
  const c = leerConversiones({
    spend: "1000",
    actions: [
      a("purchase", 2),
      a("lead", 4),
      a("onsite_conversion.messaging_conversation_started_7d", 7),
      a("video_view", 9999),
    ],
  });
  assert.equal(c.resultados, 13);
});

prueba("ROAS del total pondera por gasto (no promedia ROAS)", () => {
  const r = roasDelTotal([
    { gasto: 10_000, valorCompras: 100_000 },      // ROAS 10
    { gasto: 1_000_000, valorCompras: 1_000_000 }, // ROAS 1
  ]);
  // Promediar daría 5,5x y mentiría. Lo real: 1.100.000 / 1.010.000.
  assert.ok(Math.abs(r - 1_100_000 / 1_010_000) < 1e-9);
});

prueba("formato del ROAS", () => {
  assert.equal(formatoRoas(null), "—");
  assert.equal(formatoRoas(0), "0,0x");
  assert.equal(formatoRoas(4.5), "4,5x");
});

prueba("valores basura no rompen nada", () => {
  const c = leerConversiones({ spend: "abc", actions: [a("purchase", "NaN")] });
  assert.equal(c.compras, 0);
  assert.equal(c.roas, null);
});

console.log(`\n${n} pruebas en verde`);
