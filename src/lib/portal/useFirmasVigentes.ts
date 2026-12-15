"use client";

import { useCallback, useEffect, useRef } from "react";

// Las URL firmadas de las piezas duran 1 hora (createSignedUrls(…, 3600)).
// Con la pestaña abierta más tiempo, las miniaturas se seguían viendo (ya
// estaban cargadas), pero al ampliar un video el navegador volvía a pedir el
// archivo con el link vencido y quedaba un reproductor vacío en 0:00.
//
// Se renuevan solo cuando hace falta, no con un reloj: renovar cambia la URL
// y eso hace que cada miniatura de video se vuelva a descargar.
// - Al volver a la pestaña o al ampliar una pieza, si ya pasaron 45 min.
// - Cuando un archivo no carga (lo más probable: el link venció).
const VIGENCIA_UTIL_MS = 45 * 60 * 1000;
// Si vuelve a fallar enseguida de renovar es otra cosa (la conexión): no se
// insiste en bucle.
const ESPERA_ENTRE_REINTENTOS_MS = 30 * 1000;

export function useFirmasVigentes(renovar: () => Promise<unknown>) {
  const firmadoEn = useRef(0);
  const renovarRef = useRef(renovar);
  useEffect(() => {
    renovarRef.current = renovar;
  });

  const ejecutar = useCallback(async () => {
    firmadoEn.current = Date.now();
    try {
      await renovarRef.current();
    } catch {
      // Sin conexión: el próximo intento llega al volver o al ampliar.
    }
  }, []);

  // Después de cada firma propia (carga inicial, subida).
  const marcarFirmado = useCallback(() => {
    firmadoEn.current = Date.now();
  }, []);

  const renovarSiVencio = useCallback(async () => {
    if (firmadoEn.current && Date.now() - firmadoEn.current > VIGENCIA_UTIL_MS) await ejecutar();
  }, [ejecutar]);

  const alFallarArchivo = useCallback(() => {
    if (firmadoEn.current && Date.now() - firmadoEn.current > ESPERA_ENTRE_REINTENTOS_MS) void ejecutar();
  }, [ejecutar]);

  useEffect(() => {
    function alVolver() {
      if (document.visibilityState === "visible") void renovarSiVencio();
    }
    document.addEventListener("visibilitychange", alVolver);
    return () => document.removeEventListener("visibilitychange", alVolver);
  }, [renovarSiVencio]);

  return { marcarFirmado, renovarSiVencio, alFallarArchivo };
}
