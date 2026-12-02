// Prueba de la lógica de tokens de Instagram.
// Uso: node --import ./scripts/ts-ext-hook.mjs scripts/test-token-instagram.mjs
import assert from "node:assert/strict";
import { esRechazoDelMetodo, VIDA_TOKEN_CORTO_INSTAGRAM_SEG } from "../src/lib/meta/client";

let n = 0;
const prueba = (nombre, fn) => { fn(); n++; console.log(`  ok  ${nombre}`); };

prueba("el rechazo real de producción (2 dic) se detecta para reintentar por POST", () => {
  assert.equal(
    esRechazoDelMetodo(
      "Graph API /access_token -> Unsupported request - method type: get [código 100] (fbtrace AqL_vh0Jr3Y_e3kfgQLs7U6)"
    ),
    true
  );
});

prueba("un token vencido (190) NO dispara el reintento: no es un problema de método", () => {
  assert.equal(
    esRechazoDelMetodo(
      "Graph API /me -> Error validating access token: Session has expired on Wednesday, 02-Dec-26 09:00:00 PST. [código 190]"
    ),
    false
  );
});

prueba("un token ilegible (190) tampoco", () => {
  assert.equal(esRechazoDelMetodo("Graph API /access_token -> Invalid OAuth access token - Cannot parse access token [código 190]"), false);
});

prueba("un secreto de app malo tampoco", () => {
  assert.equal(esRechazoDelMetodo("Graph API /access_token -> Error validating client secret. [código 1]"), false);
});

prueba("sin canje, el token se guarda con su vida real: 1 hora, no 60 días", () => {
  // El de One Star (2 dic) se guardó sin fecha y venció a la hora exacta.
  assert.equal(VIDA_TOKEN_CORTO_INSTAGRAM_SEG, 3600);
});

console.log(`\n${n} pruebas en verde`);
