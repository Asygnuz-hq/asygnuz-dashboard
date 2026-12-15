"use client";

// Una pieza en pantalla: foto, video o carrusel. Lo comparten la pantalla del
// cliente (miniatura y ampliada) y la de gestión, para que el carrusel se vea
// igual en los dos lados.

import { useEffect, useState, type MouseEvent } from "react";
import type { TipoLamina } from "@/lib/portal/piezasArchivos";

export type Lamina = { url: string; tipo: TipoLamina };

type Variante =
  // Dentro de un botón (la miniatura del cliente): sin controles propios.
  | "miniatura"
  // Tarjeta de gestión: flechas chicas para pasar láminas.
  | "tarjeta"
  // Ampliada a pantalla completa: flechas, puntos y teclado.
  | "grande";

export function MediaPieza({
  laminas,
  titulo,
  variante,
  alFallar,
}: {
  laminas: Lamina[];
  titulo: string;
  variante: Variante;
  // El archivo no cargó (casi siempre: la URL firmada venció). La pantalla
  // pide URLs nuevas; como el key es la URL, el archivo se vuelve a montar.
  alFallar?: () => void;
}) {
  const [indice, setIndice] = useState(0);
  const n = laminas.length;
  const i = Math.min(indice, Math.max(n - 1, 0));
  const actual = laminas[i];

  useEffect(() => {
    if (variante !== "grande" || n < 2) return;
    function tecla(e: KeyboardEvent) {
      if (e.key === "ArrowLeft") setIndice((v) => (v - 1 + n) % n);
      if (e.key === "ArrowRight") setIndice((v) => (v + 1) % n);
    }
    window.addEventListener("keydown", tecla);
    return () => window.removeEventListener("keydown", tecla);
  }, [variante, n]);

  if (!actual) return null;

  const grande = variante === "grande";
  const claseMedia = grande ? "max-h-full max-w-full object-contain" : "h-full w-full object-contain";
  const nombre = n > 1 ? `${titulo} — lámina ${i + 1} de ${n}` : titulo;

  function mover(paso: number) {
    return (e: MouseEvent) => {
      // En la ampliada, un clic afuera cierra: las flechas no deben cerrar.
      e.stopPropagation();
      setIndice((v) => (v + paso + n) % n);
    };
  }

  const flecha = grande
    ? "grid h-11 w-11 place-items-center rounded-full bg-white/15 text-2xl text-white hover:bg-white/25"
    : "grid h-7 w-7 place-items-center rounded-full bg-black/60 text-base text-white hover:bg-black/80";

  return (
    // span y no div: en la pantalla del cliente la miniatura va dentro de un botón.
    <span
      className={grande ? "relative flex h-full w-full items-center justify-center" : "relative block h-full w-full"}
      // En la ampliada, tocar la foto o los controles del video no la cierra;
      // tocar el fondo vacío alrededor sí (el clic sigue hasta el diálogo).
      onClick={grande ? (e) => e.target !== e.currentTarget && e.stopPropagation() : undefined}
    >
      {actual.tipo === "video" ? (
        <video
          key={actual.url}
          src={actual.url}
          controls={variante !== "miniatura"}
          muted={variante === "miniatura"}
          autoPlay={grande}
          playsInline
          preload="metadata"
          aria-label={nombre}
          className={claseMedia}
          onError={alFallar}
        />
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        <img key={actual.url} src={actual.url} alt={nombre} className={claseMedia} onError={alFallar} />
      )}

      {n > 1 && (
        <span className="pointer-events-none absolute left-1.5 top-1.5 rounded bg-black/75 px-1.5 py-0.5 text-[10px] font-semibold text-white">
          {variante === "miniatura" ? `Carrusel · ${n}` : `${i + 1} / ${n}`}
        </span>
      )}

      {n > 1 && variante !== "miniatura" && (
        <>
          <button
            type="button"
            onClick={mover(-1)}
            aria-label="Lámina anterior"
            className={`absolute top-1/2 -translate-y-1/2 ${grande ? "left-2" : "left-1"} ${flecha}`}
          >
            ‹
          </button>
          <button
            type="button"
            onClick={mover(1)}
            aria-label="Lámina siguiente"
            className={`absolute top-1/2 -translate-y-1/2 ${grande ? "right-2" : "right-1"} ${flecha}`}
          >
            ›
          </button>
        </>
      )}

      {n > 1 && grande && (
        <span className="absolute bottom-3 left-1/2 flex -translate-x-1/2 gap-1.5">
          {laminas.map((l, k) => (
            <button
              key={l.url}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setIndice(k);
              }}
              aria-label={`Ir a la lámina ${k + 1}`}
              aria-current={k === i}
              className={`h-2.5 w-2.5 rounded-full ${k === i ? "bg-white" : "bg-white/40"}`}
            />
          ))}
        </span>
      )}
    </span>
  );
}
