"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import {
  Chip,
  ESTADO_PIEZA_LABEL as ESTADO_LABEL,
  ESTADO_PIEZA_COLOR as ESTADO_COLOR,
  FASE_PIEZA_LABEL,
  FASE_PIEZA_ICONO,
  FASE_PIEZA_DESCRIPCION,
  DESTINO_PIEZA_LABEL,
} from "@/components/portal/TarjetaSeccion";
import { MediaPieza, type Lamina } from "@/components/portal/MediaPieza";
import { FUENTE_DISPLAY } from "@/lib/portal/fuente";
import { ESTADOS_PIEZA, FASES_PIEZA, DESTINOS_PIEZA } from "@/lib/portal/schemas";
import { rutasDePieza, tipoDeRuta } from "@/lib/portal/piezasArchivos";
import { useFirmasVigentes } from "@/lib/portal/useFirmasVigentes";

type EstadoPieza = (typeof ESTADOS_PIEZA)[number];
type FasePieza = (typeof FASES_PIEZA)[number];
type DestinoPieza = (typeof DESTINOS_PIEZA)[number];

type Pieza = {
  id: string;
  fase: FasePieza;
  entrega: string;
  titulo: string;
  tipo: "imagen" | "video" | "carrusel";
  formato: string | null;
  storage_path: string;
  // Láminas 2..N de un carrusel (la portada es storage_path).
  extras?: string[] | null;
  // Ya pasó a la parrilla: sale de esta pantalla (se ve en la parrilla).
  archivada_en?: string | null;
  nota: string | null;
  orden: number;
  estado: EstadoPieza;
  destinos: DestinoPieza[] | null;
  comentario_cliente: string | null;
  decidido_en: string | null;
};

type Filtro = { tipo: "estado"; valor: EstadoPieza } | { tipo: "destino"; valor: DestinoPieza } | null;

// Una URL firmada por archivo (portada y láminas). null si Storage falla.
async function firmarPiezas(
  lista: Pieza[],
): Promise<{ urls: Record<string, string>; laminas: Record<string, Lamina[]> } | null> {
  if (!lista.length) return null;
  const rutas = lista.flatMap((p) => rutasDePieza(p));
  const { data: firmadas, error } = await createClient()
    .storage.from("portal-archivos")
    .createSignedUrls(rutas, 3600);
  if (error || !firmadas) return null;
  // createSignedUrls devuelve en el mismo orden en que se pidió.
  const urls: Record<string, string> = {};
  const laminas: Record<string, Lamina[]> = {};
  let k = 0;
  lista.forEach((p) => {
    laminas[p.id] = rutasDePieza(p)
      .map((ruta) => ({ url: firmadas[k++]?.signedUrl ?? "", tipo: tipoDeRuta(ruta) }))
      .filter((l) => l.url);
    if (laminas[p.id][0]) urls[p.id] = laminas[p.id][0].url;
  });
  return { urls, laminas };
}

function formatearFecha(f: string | null) {
  if (!f) return null;
  const d = new Date(f);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString("es-CO", { day: "numeric", month: "short" });
}

export default function PiezasClientePage() {
  const [loading, setLoading] = useState(true);
  const [piezas, setPiezas] = useState<Pieza[]>([]);
  // Las piezas viven en un bucket privado: cada una necesita su URL firmada.
  // urls: la portada; laminas: todas, en orden (carruseles).
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [laminas, setLaminas] = useState<Record<string, Lamina[]>>({});
  const [filtro, setFiltro] = useState<Filtro>(null);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [borradores, setBorradores] = useState<Record<string, string>>({});
  const [ampliada, setAmpliada] = useState<Pieza | null>(null);

  // En el computador, Escape cierra la foto ampliada.
  useEffect(() => {
    if (!ampliada) return;
    function tecla(e: KeyboardEvent) {
      if (e.key === "Escape") setAmpliada(null);
    }
    window.addEventListener("keydown", tecla);
    return () => window.removeEventListener("keydown", tecla);
  }, [ampliada]);

  // Selección múltiple: el cliente marca varias y decide una sola vez.
  const [seleccion, setSeleccion] = useState<Set<string>>(new Set());
  const [destinosLote, setDestinosLote] = useState<Set<DestinoPieza>>(new Set());

  // Las URL firmadas vencen en 1 hora: se renuevan al volver a la pestaña, al
  // ampliar una pieza o cuando un archivo no carga (ver useFirmasVigentes).
  const { marcarFirmado, renovarSiVencio, alFallarArchivo } = useFirmasVigentes(async () => {
    const firmas = await firmarPiezas(piezas);
    // Si la renovación falla se quedan las URL de antes: mejor eso que vaciar.
    if (!firmas) return;
    setUrls(firmas.urls);
    setLaminas(firmas.laminas);
  });

  useEffect(() => {
    async function cargar() {
      const supabase = createClient();
      const { data } = await supabase
        .from("portal_piezas")
        .select("*")
        .order("entrega")
        .order("orden");
      // Lo que el equipo ya pasó a la parrilla no se repite acá: se ve en la
      // parrilla. Se filtra aquí y no en la consulta para que funcione aunque
      // aún no exista la columna archivada_en.
      const lista = ((data ?? []) as Pieza[]).filter((p) => !p.archivada_en);
      setPiezas(lista);

      const firmas = await firmarPiezas(lista);
      if (firmas) {
        setUrls(firmas.urls);
        setLaminas(firmas.laminas);
        marcarFirmado();
      }
      setLoading(false);
    }
    cargar();
  }, [marcarFirmado]);

  // Ampliar con la URL vencida dejaba el video en 0:00: primero se renueva.
  const ampliar = useCallback(
    async (p: Pieza) => {
      await renovarSiVencio();
      setAmpliada(p);
    },
    [renovarSiVencio],
  );

  // Una sola función para escribir: la usan el lote y los botones de la fila.
  const guardar = useCallback(
    async (ids: string[], cambios: Partial<Pick<Pieza, "estado" | "destinos" | "comentario_cliente">>) => {
      if (!ids.length) return;
      setGuardando(true);
      setError(null);
      setAviso(null);

      const supabase = createClient();
      const { data, error: err } = await supabase
        .from("portal_piezas")
        .update(cambios)
        .in("id", ids)
        .select();

      setGuardando(false);
      if (err || !data) {
        setError("No se pudo guardar. Revisa tu conexión y vuelve a intentarlo.");
        return;
      }
      const porId = new Map((data as Pieza[]).map((p) => [p.id, p]));
      setPiezas((prev) => prev.map((p) => (porId.has(p.id) ? { ...p, ...porId.get(p.id)! } : p)));
      setAviso(
        ids.length === 1 ? "Guardado." : `${ids.length} piezas actualizadas.`
      );
    },
    []
  );

  const enviarLote = useCallback(
    async (estado: EstadoPieza) => {
      const ids = Array.from(seleccion);
      await guardar(ids, {
        estado,
        destinos: estado === "aprobada" ? (Array.from(destinosLote) as DestinoPieza[]) : [],
      });
      setSeleccion(new Set());
      setDestinosLote(new Set());
    },
    [seleccion, destinosLote, guardar]
  );

  const alternarDestinoFila = useCallback(
    (pieza: Pieza, destino: DestinoPieza) => {
      const actuales = new Set(pieza.destinos ?? []);
      if (actuales.has(destino)) actuales.delete(destino);
      else actuales.add(destino);
      const lista = Array.from(actuales) as DestinoPieza[];
      // Marcar un destino aprueba la pieza: no tiene sentido decir "va a
      // historia" y dejarla en "por revisar".
      guardar([pieza.id], {
        destinos: lista,
        estado: lista.length ? "aprobada" : pieza.estado === "aprobada" ? "pendiente" : pieza.estado,
      });
    },
    [guardar]
  );

  const guardarComentario = useCallback(
    async (pieza: Pieza) => {
      const texto = (borradores[pieza.id] ?? pieza.comentario_cliente ?? "").slice(0, 2000);
      await guardar([pieza.id], { comentario_cliente: texto || null });
      setBorradores((prev) => {
        const copia = { ...prev };
        delete copia[pieza.id];
        return copia;
      });
    },
    [borradores, guardar]
  );

  const conteoEstado = useMemo(() => {
    const c: Record<string, number> = { pendiente: 0, aprobada: 0, rechazada: 0 };
    piezas.forEach((p) => (c[p.estado] = (c[p.estado] ?? 0) + 1));
    return c;
  }, [piezas]);

  const conteoDestino = useMemo(() => {
    const c: Record<string, number> = { feed: 0, historia: 0, pauta: 0 };
    piezas.forEach((p) => (p.destinos ?? []).forEach((d) => (c[d] = (c[d] ?? 0) + 1)));
    return c;
  }, [piezas]);

  const filtradas = useMemo(() => {
    if (!filtro) return piezas;
    if (filtro.tipo === "estado") return piezas.filter((p) => p.estado === filtro.valor);
    return piezas.filter((p) => (p.destinos ?? []).includes(filtro.valor));
  }, [piezas, filtro]);

  // Primero la fase (en el orden del flujo, no alfabético) y dentro de cada
  // una, la entrega. Si el equipo mueve una pieza de fase, aparece en esa
  // sección: antes se agrupaba solo por entrega y una pieza pasada a
  // historias seguía saliendo bajo «Fee · diciembre».
  const porFase = useMemo(
    () =>
      FASES_PIEZA.map((fase) => {
        const deLaFase = filtradas.filter((p) => p.fase === fase);
        const mapa = new Map<string, Pieza[]>();
        deLaFase.forEach((p) => {
          const lista = mapa.get(p.entrega) ?? [];
          lista.push(p);
          mapa.set(p.entrega, lista);
        });
        return { fase, total: deLaFase.length, entregas: Array.from(mapa.entries()) };
      }).filter((g) => g.total > 0),
    [filtradas]
  );

  const todasVisiblesMarcadas =
    filtradas.length > 0 && filtradas.every((p) => seleccion.has(p.id));

  if (loading) return <p className="text-muted p-6">Cargando...</p>;

  const activo = (t: string, v: string) =>
    filtro?.tipo === t && filtro?.valor === v;

  return (
    <div className="flex flex-col gap-5 pb-32">
      <div>
        <Link href="/portal" className="text-sm text-muted hover:text-foreground">
          ← Mi Portal
        </Link>
        <h1 className="text-2xl font-bold mt-1" style={{ fontFamily: FUENTE_DISPLAY }}>
          ✅ Piezas para aprobar
        </h1>
        <p className="text-sm text-muted mt-1 max-w-prose">
          Marca las piezas que apruebas y dinos para dónde van: feed, historia o pauta. Una pieza
          puede ir a varios. Puedes seleccionar varias y enviarlas de una sola vez.
        </p>
      </div>

      {error && (
        <p className="rounded-lg border border-danger px-3 py-2 text-sm text-danger" role="alert">
          {error}
        </p>
      )}
      {aviso && !error && (
        <p className="rounded-lg border border-success px-3 py-2 text-sm text-success" role="status">
          {aviso}
        </p>
      )}

      {/* Arriba: estado y, al lado, para dónde quedó aprobada cada cosa */}
      {piezas.length > 0 && (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => setFiltro(null)}
              className={`rounded-full px-3 py-1.5 text-xs font-semibold border ${
                filtro === null ? "border-accent-bright bg-surface-alt" : "border-border text-muted"
              }`}
            >
              Todas · {piezas.length}
            </button>
            {ESTADOS_PIEZA.map((estado) => (
              <button
                key={estado}
                onClick={() => setFiltro(activo("estado", estado) ? null : { tipo: "estado", valor: estado })}
                className={`flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold ${
                  activo("estado", estado) ? "border-accent-bright bg-surface-alt" : "border-border text-muted"
                }`}
              >
                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: ESTADO_COLOR[estado] }} aria-hidden />
                {ESTADO_LABEL[estado]} · {conteoEstado[estado] ?? 0}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold uppercase tracking-wide text-muted">
              Aprobado para
            </span>
            {DESTINOS_PIEZA.map((destino) => (
              <button
                key={destino}
                onClick={() => setFiltro(activo("destino", destino) ? null : { tipo: "destino", valor: destino })}
                className={`rounded-full border px-3 py-1.5 text-xs font-semibold ${
                  activo("destino", destino)
                    ? "border-accent-bright bg-surface-alt"
                    : "border-border text-muted"
                }`}
              >
                {DESTINO_PIEZA_LABEL[destino]} · {conteoDestino[destino] ?? 0}
              </button>
            ))}
          </div>
        </div>
      )}

      {piezas.length === 0 ? (
        <p className="text-sm text-muted">
          Todavía no hay piezas para revisar. Cuando subamos la primera, aparece acá.
        </p>
      ) : filtradas.length === 0 ? (
        <p className="text-sm text-muted">No hay piezas en este filtro.</p>
      ) : (
        <>
          <button
            type="button"
            onClick={() =>
              setSeleccion(todasVisiblesMarcadas ? new Set() : new Set(filtradas.map((p) => p.id)))
            }
            className="self-start text-xs font-semibold text-muted underline hover:text-foreground"
          >
            {todasVisiblesMarcadas ? "Quitar la selección" : `Seleccionar las ${filtradas.length} que ves`}
          </button>

          {porFase.map(({ fase, total, entregas }) => (
            <section key={fase} className="flex flex-col gap-3">
              <div className="border-b border-border pb-2">
                <h2 className="text-base font-semibold" style={{ fontFamily: FUENTE_DISPLAY }}>
                  <span aria-hidden>{FASE_PIEZA_ICONO[fase]}</span> {FASE_PIEZA_LABEL[fase]}
                  <span className="ml-2 text-xs font-normal text-muted">
                    {total} {total === 1 ? "pieza" : "piezas"}
                  </span>
                </h2>
                <p className="text-xs text-muted">{FASE_PIEZA_DESCRIPCION[fase]}</p>
              </div>

              {entregas.map(([entrega, lista]) => (
                <div key={entrega} className="flex flex-col gap-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-muted">
                    {entrega}
                  </h3>

                  {lista.map((p) => {
                    const url = urls[p.id];
                    const marcada = seleccion.has(p.id);
                    const destinos = p.destinos ?? [];
                    const borrador = borradores[p.id] ?? p.comentario_cliente ?? "";
                    return (
                      <article
                        key={p.id}
                        className={`flex gap-3 rounded-xl border bg-surface p-3 sm:gap-4 ${
                          marcada ? "border-accent-bright" : "border-border"
                        }`}
                        style={{ borderLeft: `4px solid ${ESTADO_COLOR[p.estado]}` }}
                      >
                        <label className="flex shrink-0 cursor-pointer items-start pt-1">
                          <input
                            type="checkbox"
                            checked={marcada}
                            onChange={() =>
                              setSeleccion((prev) => {
                                const s = new Set(prev);
                                if (s.has(p.id)) s.delete(p.id);
                                else s.add(p.id);
                                return s;
                              })
                            }
                            className="h-5 w-5 accent-current"
                            aria-label={`Seleccionar ${p.titulo}`}
                          />
                        </label>

                        {/* La pieza, embebida en la propia línea */}
                        <button
                          type="button"
                          onClick={() => void ampliar(p)}
                          className="relative h-[130px] w-[150px] shrink-0 cursor-zoom-in overflow-hidden rounded-lg bg-surface-alt sm:h-[160px] sm:w-[190px]"
                          aria-label={`Ampliar ${p.titulo}`}
                        >
                          {url ? (
                            <MediaPieza
                              laminas={laminas[p.id] ?? [{ url, tipo: p.tipo === "video" ? "video" : "imagen" }]}
                              titulo={p.titulo}
                              variante="miniatura"
                              alFallar={alFallarArchivo}
                            />
                          ) : (
                            <span className="absolute inset-0 grid place-items-center px-2 text-center text-[11px] text-muted">
                              No se pudo cargar
                            </span>
                          )}
                          {p.tipo === "video" && (
                            <span className="pointer-events-none absolute inset-0 grid place-items-center">
                              <span className="grid h-10 w-10 place-items-center rounded-full bg-black/70 text-white">▶</span>
                            </span>
                          )}
                          {p.formato && (
                            <span className="absolute bottom-1.5 right-1.5 rounded bg-black/75 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                              {p.formato}
                            </span>
                          )}
                        </button>

                        <div className="flex min-w-0 flex-1 flex-col gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <Chip label={ESTADO_LABEL[p.estado]} color={ESTADO_COLOR[p.estado]} />
                            {p.decidido_en && (
                              <span className="text-xs text-muted">· {formatearFecha(p.decidido_en)}</span>
                            )}
                          </div>
                          <p className="break-words text-sm font-medium">{p.titulo}</p>
                          {p.nota && (
                            <p className="whitespace-pre-wrap break-words rounded-lg bg-surface-alt px-2.5 py-2 text-xs">
                              <span className="font-semibold">Comentario del equipo: </span>
                              {p.nota}
                            </p>
                          )}

                          {/* Para dónde va: se puede marcar más de uno */}
                          <div className="mt-auto flex flex-wrap items-center gap-2 pt-1">
                            {DESTINOS_PIEZA.map((d) => {
                              const puesto = destinos.includes(d);
                              return (
                                <button
                                  key={d}
                                  type="button"
                                  disabled={guardando}
                                  aria-pressed={puesto}
                                  onClick={() => alternarDestinoFila(p, d)}
                                  className={`rounded-lg border px-3 py-1.5 text-xs font-semibold disabled:opacity-50 ${
                                    puesto
                                      ? "border-success bg-success text-white"
                                      : "border-border text-muted hover:text-foreground"
                                  }`}
                                >
                                  {puesto ? "✓ " : ""}
                                  {DESTINO_PIEZA_LABEL[d]}
                                </button>
                              );
                            })}
                            <button
                              type="button"
                              disabled={guardando}
                              aria-pressed={p.estado === "rechazada"}
                              onClick={() =>
                                guardar([p.id], {
                                  estado: p.estado === "rechazada" ? "pendiente" : "rechazada",
                                  destinos: [],
                                })
                              }
                              className={`rounded-lg border px-3 py-1.5 text-xs font-semibold disabled:opacity-50 ${
                                p.estado === "rechazada"
                                  ? "border-danger bg-danger text-white"
                                  : "border-border text-muted hover:text-foreground"
                              }`}
                            >
                              ✕ Rechazar
                            </button>
                          </div>

                          {(p.estado === "rechazada" || p.comentario_cliente) && (
                            <div className="flex flex-col gap-1.5 pt-1">
                              <label
                                htmlFor={`nota-${p.id}`}
                                className="text-[11px] font-semibold uppercase tracking-wide text-muted"
                              >
                                Qué hay que cambiar
                              </label>
                              <textarea
                                id={`nota-${p.id}`}
                                value={borrador}
                                maxLength={2000}
                                onChange={(e) => setBorradores((prev) => ({ ...prev, [p.id]: e.target.value }))}
                                placeholder="Cuenta qué ajustar"
                                className="min-h-16 w-full resize-y rounded-lg border border-border bg-background px-2.5 py-2 text-sm"
                              />
                              <button
                                type="button"
                                disabled={guardando || borrador === (p.comentario_cliente ?? "")}
                                onClick={() => guardarComentario(p)}
                                className="self-start rounded-lg border border-border px-3 py-1.5 text-xs font-semibold text-muted hover:text-foreground disabled:opacity-50"
                              >
                                Guardar nota
                              </button>
                            </div>
                          )}
                        </div>
                      </article>
                    );
                  })}
                </div>
              ))}
            </section>
          ))}
        </>
      )}

      {/* Barra de lote: aparece sola cuando hay algo marcado */}
      {seleccion.size > 0 && (
        <div className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-surface/95 px-4 py-3 backdrop-blur">
          <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-3">
            <span className="text-sm font-semibold">
              {seleccion.size} {seleccion.size === 1 ? "pieza" : "piezas"}
            </span>

            <span className="text-xs text-muted">Aprobar para:</span>
            {DESTINOS_PIEZA.map((d) => {
              const puesto = destinosLote.has(d);
              return (
                <button
                  key={d}
                  type="button"
                  aria-pressed={puesto}
                  onClick={() =>
                    setDestinosLote((prev) => {
                      const s = new Set(prev);
                      if (s.has(d)) s.delete(d);
                      else s.add(d);
                      return s;
                    })
                  }
                  className={`rounded-lg border px-3 py-1.5 text-sm font-semibold ${
                    puesto ? "border-success bg-success text-white" : "border-border text-muted"
                  }`}
                >
                  {puesto ? "✓ " : ""}
                  {DESTINO_PIEZA_LABEL[d]}
                </button>
              );
            })}

            <button
              type="button"
              disabled={guardando || destinosLote.size === 0}
              onClick={() => enviarLote("aprobada")}
              className="rounded-lg border border-success bg-success px-4 py-2 text-sm font-bold text-white disabled:opacity-40"
            >
              Enviar
            </button>
            <button
              type="button"
              disabled={guardando}
              onClick={() => enviarLote("rechazada")}
              className="rounded-lg border border-border px-3 py-2 text-sm font-semibold text-danger disabled:opacity-50"
            >
              ✕ Rechazar
            </button>
            <button
              type="button"
              onClick={() => {
                setSeleccion(new Set());
                setDestinosLote(new Set());
              }}
              className="ml-auto text-xs font-semibold text-muted underline"
            >
              Limpiar
            </button>
          </div>
          {destinosLote.size === 0 && (
            <p className="mx-auto mt-1.5 max-w-5xl text-xs text-muted">
              Elige al menos un destino para poder enviar.
            </p>
          )}
        </div>
      )}

      {ampliada && urls[ampliada.id] && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={ampliada.titulo}
          onClick={() => setAmpliada(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 p-4"
        >
          <button
            type="button"
            onClick={() => setAmpliada(null)}
            aria-label="Cerrar"
            // z-10: la foto ampliada ocupa toda la pantalla y va después en el
            // DOM; sin esto quedaba encima de la X y el toque no le llegaba.
            className="absolute right-4 top-4 z-10 grid h-10 w-10 place-items-center rounded-full bg-white/15 text-lg text-white hover:bg-white/25"
          >
            ✕
          </button>
          <MediaPieza
            laminas={
              laminas[ampliada.id] ?? [
                { url: urls[ampliada.id], tipo: ampliada.tipo === "video" ? "video" : "imagen" },
              ]
            }
            titulo={ampliada.titulo}
            variante="grande"
            alFallar={alFallarArchivo}
          />
        </div>
      )}
    </div>
  );
}
