// Prueba de la detección "Meta rechazó el canje porque el token ya es largo".
// Uso: node --import ./scripts/ts-ext-hook.mjs scripts/test-token-instagram.mjs
import assert from "node:assert/strict";
import { esCanjeSobreTokenLargo, VIDA_TOKEN_INSTAGRAM_SEG } from "../src/lib/meta/client";

let n = 0;
const prueba = (nombre, fn) => { fn(); n++; console.log(`  ok  ${nombre}`); };

prueba("el error real de producción (2 dic) se reconoce como token ya largo", () => {
  assert.equal(
    esCanjeSobreTokenLargo(
      "Graph API /access_token -> Unsupported request - method type: get [código 100] (fbtrace AqL_vh0Jr3Y_e3kfgQLs7U6)"
    ),
    true
  );
});

prueba("sin código pero con el texto de Meta, también", () => {
  assert.equal(esCanjeSobreTokenLargo("Graph API /access_token -> Unsupported request - method type: get"), true);
});

prueba("un token inválido (190) NO se confunde con un token largo", () => {
  assert.equal(
    esCanjeSobreTokenLargo("Graph API /access_token -> Invalid OAuth access token - Cannot parse access token [código 190]"),
    false
  );
});

prueba("un secreto de app malo NO se confunde con un token largo", () => {
  assert.equal(esCanjeSobreTokenLargo("Graph API /access_token -> Error validating client secret. [código 1]"), false);
});

prueba("la vida del token largo son 60 días exactos", () => {
  assert.equal(VIDA_TOKEN_INSTAGRAM_SEG, 5_184_000);
});

console.log(`\n${n} pruebas en verde`);
