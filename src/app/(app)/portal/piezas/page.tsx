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
} from "@/components/portal/TarjetaSeccion";
import { FUENTE_DISPLAY } from "@/lib/portal/fuente";
import { ESTADOS_PIEZA, FASES_PIEZA } from "@/lib/portal/schemas";

type EstadoPieza = (typeof ESTADOS_PIEZA)[number];
type FasePieza = (typeof FASES_PIEZA)[number];

type Pieza = {
  id: string;
  fase: FasePieza;
  entrega: string;
  titulo: string;
  tipo: "imagen" | "video";
  formato: string | null;
  storage_path: string;
  nota: string | null;
  orden: number;
  estado: EstadoPieza;
  comentario_cliente: string | null;
  decidido_en: string | null;
};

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
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [fase, setFase] = useState<FasePieza>("historias");
  const [filtro, setFiltro] = useState<EstadoPieza | null>(null);
  const [guardando, setGuardando] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [borradores, setBorradores] = useState<Record<string, string>>({});
  const [ampliada, setAmpliada] = useState<Pieza | null>(null);

  useEffect(() => {
    async function cargar() {
      const supabase = createClient();
      const { data } = await supabase
        .from("portal_piezas")
        .select("*")
        .order("entrega")
        .order("orden");
      const lista = (data ?? []) as Pieza[];
      setPiezas(lista);

      if (lista.length) {
        // Una hora: suficiente para una sesión de revisión sin tener que
        // recargar, y la URL igual muere sola.
        const { data: firmadas } = await supabase.storage
          .from("portal-archivos")
          .createSignedUrls(
            lista.map((p) => p.storage_path),
            3600
          );
        const mapa: Record<string, string> = {};
        (firmadas ?? []).forEach((f, i) => {
          if (f.signedUrl) mapa[lista[i].id] = f.signedUrl;
        });
        setUrls(mapa);
      }
      setLoading(false);
    }
    cargar();
  }, []);

  const decidir = useCallback(
    async (pieza: Pieza, estado: EstadoPieza) => {
      // Volver a tocar el mismo botón deshace la decisión.
      const nuevo: EstadoPieza = pieza.estado === estado ? "pendiente" : estado;
      setGuardando(pieza.id);
      setError(null);

      const supabase = createClient();
      const { data, error: err } = await supabase
        .from("portal_piezas")
        .update({ estado: nuevo })
        .eq("id", pieza.id)
        .select()
        .maybeSingle();

      setGuardando(null);
      if (err || !data) {
        setError("No se pudo guardar. Revisa tu conexión y vuelve a intentarlo.");
        return;
      }
      setPiezas((prev) => prev.map((p) => (p.id === pieza.id ? { ...p, ...(data as Pieza) } : p)));
    },
    []
  );

  const guardarComentario = useCallback(async (pieza: Pieza) => {
    const texto = (borradores[pieza.id] ?? pieza.comentario_cliente ?? "").slice(0, 2000);
    setGuardando(pieza.id);
    setError(null);

    const supabase = createClient();
    const { data, error: err } = await supabase
      .from("portal_piezas")
      .update({ comentario_cliente: texto || null })
      .eq("id", pieza.id)
      .select()
      .maybeSingle();

    setGuardando(null);
    if (err || !data) {
      setError("No se pudo guardar la nota. Vuelve a intentarlo.");
      return;
    }
    setPiezas((prev) => prev.map((p) => (p.id === pieza.id ? { ...p, ...(data as Pieza) } : p)));
    setBorradores((prev) => {
      const copia = { ...prev };
      delete copia[pieza.id];
      return copia;
    });
  }, [borradores]);

  // Cuántas quedan por revisar en cada fase — es el número que decide a cuál
  // pestaña entrar, así que va en la pestaña misma.
  const pendientesPorFase = useMemo(() => {
    const c: Record<string, number> = { historias: 0, fee: 0, pauta: 0 };
    piezas.forEach((p) => {
      if (p.estado === "pendiente") c[p.fase] = (c[p.fase] ?? 0) + 1;
    });
    return c;
  }, [piezas]);

  const totalPorFase = useMemo(() => {
    const c: Record<string, number> = { historias: 0, fee: 0, pauta: 0 };
    piezas.forEach((p) => (c[p.fase] = (c[p.fase] ?? 0) + 1));
    return c;
  }, [piezas]);

  const deLaFase = useMemo(() => piezas.filter((p) => p.fase === fase), [piezas, fase]);

  const filtradas = useMemo(
    () => (filtro ? deLaFase.filter((p) => p.estado === filtro) : deLaFase),
    [deLaFase, filtro]
  );

  // Dentro de la fase, las piezas siguen agrupadas por entrega ("Semana 1",
  // "Pauta diciembre"): es como se entregan y como las nombra el equipo.
  const grupos = useMemo(() => {
    const mapa = new Map<string, Pieza[]>();
    filtradas.forEach((p) => {
      const lista = mapa.get(p.entrega) ?? [];
      lista.push(p);
      mapa.set(p.entrega, lista);
    });
    return Array.from(mapa.entries());
  }, [filtradas]);

  if (loading) return <p className="text-muted p-6">Cargando...</p>;

  return (
    <div className="flex flex-col gap-6 pb-10">
      <div>
        <Link href="/portal" className="text-sm text-muted hover:text-foreground">
          ← Mi Portal
        </Link>
        <h1 className="text-2xl font-bold mt-1" style={{ fontFamily: FUENTE_DISPLAY }}>
          ✅ Piezas para aprobar
        </h1>
        <p className="text-sm text-muted mt-1 max-w-prose">
          Tres fases: historias, fee y pauta. Mira cada pieza en su línea y márcala. El chulo la
          aprueba, la equis la rechaza. Si la rechazas, escribe qué hay que cambiar. Se guarda solo.
        </p>
      </div>

      {error && (
        <p className="rounded-lg border border-danger px-3 py-2 text-sm text-danger" role="alert">
          {error}
        </p>
      )}

      {/* Las tres fases */}
      <div className="grid gap-2 sm:grid-cols-3" role="tablist" aria-label="Fases">
        {FASES_PIEZA.map((f) => {
          const activa = f === fase;
          const porRevisar = pendientesPorFase[f] ?? 0;
          return (
            <button
              key={f}
              type="button"
              role="tab"
              aria-selected={activa}
              onClick={() => {
                setFase(f);
                setFiltro(null);
              }}
              className={`flex flex-col gap-1 rounded-xl border p-3 text-left transition-colors ${
                activa
                  ? "border-accent-bright bg-surface-alt"
                  : "border-border bg-surface hover:bg-surface-alt"
              }`}
            >
              <span className="flex items-center gap-2">
                <span aria-hidden>{FASE_PIEZA_ICONO[f]}</span>
                <span className="text-sm font-semibold">{FASE_PIEZA_LABEL[f]}</span>
                {porRevisar > 0 && (
                  <span
                    className="ml-auto rounded-full px-2 py-0.5 text-[11px] font-bold text-white"
                    style={{ backgroundColor: ESTADO_COLOR.pendiente }}
                  >
                    {porRevisar}
                  </span>
                )}
              </span>
              <span className="text-xs text-muted">
                {totalPorFase[f] === 0
                  ? "Sin piezas todavía"
                  : porRevisar > 0
                    ? `${porRevisar} por revisar de ${totalPorFase[f]}`
                    : `${totalPorFase[f]} · todas revisadas`}
              </span>
            </button>
          );
        })}
      </div>

      <p className="-mt-2 text-xs text-muted">{FASE_PIEZA_DESCRIPCION[fase]}</p>

      {deLaFase.length > 0 && (
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => setFiltro(null)}
            className={`rounded-full px-3 py-1.5 text-xs font-semibold border ${
              filtro === null ? "border-accent-bright bg-surface-alt" : "border-border text-muted"
            }`}
          >
            Todas · {deLaFase.length}
          </button>
          {ESTADOS_PIEZA.map((estado) => (
            <button
              key={estado}
              onClick={() => setFiltro(estado)}
              className={`rounded-full px-3 py-1.5 text-xs font-semibold border flex items-center gap-1.5 ${
                filtro === estado ? "border-accent-bright bg-surface-alt" : "border-border text-muted"
              }`}
            >
              <span
                className="h-2 w-2 rounded-full"
                style={{ backgroundColor: ESTADO_COLOR[estado] }}
                aria-hidden
              />
              {ESTADO_LABEL[estado]} · {deLaFase.filter((p) => p.estado === estado).length}
            </button>
          ))}
        </div>
      )}

      {deLaFase.length === 0 ? (
        <p className="text-sm text-muted">
          Todavía no hay piezas de {FASE_PIEZA_LABEL[fase].toLowerCase()}. Cuando subamos la
          primera, aparece acá.
        </p>
      ) : filtradas.length === 0 ? (
        <p className="text-sm text-muted">No hay piezas en este filtro.</p>
      ) : (
        grupos.map(([entrega, lista]) => (
          <section key={entrega} className="flex flex-col gap-2">
            <h2
              className="text-xs font-semibold uppercase tracking-wider text-muted border-b border-border pb-2"
              style={{ fontFamily: FUENTE_DISPLAY }}
            >
              {entrega}
            </h2>

            {/* Una línea por pieza, con la vista previa embebida en la línea */}
            {lista.map((p) => {
              const url = urls[p.id];
              const ocupada = guardando === p.id;
              const borrador = borradores[p.id] ?? p.comentario_cliente ?? "";
              return (
                <article
                  key={p.id}
                  className="flex gap-3 rounded-xl border border-border bg-surface p-3 sm:gap-4 sm:p-4"
                  style={{ borderLeft: `4px solid ${ESTADO_COLOR[p.estado]}` }}
                >
                  <button
                    type="button"
                    onClick={() => setAmpliada(p)}
                    className="relative h-[150px] w-[112px] shrink-0 overflow-hidden rounded-lg bg-surface-alt cursor-zoom-in sm:h-[186px] sm:w-[140px]"
                    aria-label={`Ampliar ${p.titulo}`}
                  >
                    {url ? (
                      p.tipo === "video" ? (
                        <video
                          src={url}
                          muted
                          playsInline
                          preload="metadata"
                          className="h-full w-full object-contain"
                        />
                      ) : (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={url} alt={p.titulo} className="h-full w-full object-contain" />
                      )
                    ) : (
                      <span className="absolute inset-0 grid place-items-center px-2 text-center text-[11px] text-muted">
                        No se pudo cargar
                      </span>
                    )}
                    {p.tipo === "video" && (
                      <span className="pointer-events-none absolute inset-0 grid place-items-center">
                        <span className="grid h-10 w-10 place-items-center rounded-full bg-black/70 text-white">
                          ▶
                        </span>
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
                        <span className="text-xs text-muted">
                          Marcada el {formatearFecha(p.decidido_en)}
                        </span>
                      )}
                    </div>
                    <p className="text-sm font-medium break-words">{p.titulo}</p>
                    {p.nota && (
                      <p className="rounded-lg bg-surface-alt px-2.5 py-2 text-xs text-warning">
                        {p.nota}
                      </p>
                    )}

                    <div className="mt-auto flex flex-wrap gap-2 pt-1">
                      <button
                        type="button"
                        disabled={ocupada}
                        aria-pressed={p.estado === "aprobada"}
                        onClick={() => decidir(p, "aprobada")}
                        className={`flex min-w-28 flex-1 items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-sm font-semibold disabled:opacity-50 ${
                          p.estado === "aprobada"
                            ? "border-success bg-success text-white"
                            : "border-border text-muted hover:text-foreground"
                        }`}
                      >
                        ✓ Aprobar
                      </button>
                      <button
                        type="button"
                        disabled={ocupada}
                        aria-pressed={p.estado === "rechazada"}
                        onClick={() => decidir(p, "rechazada")}
                        className={`flex min-w-28 flex-1 items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-sm font-semibold disabled:opacity-50 ${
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
                          onChange={(e) =>
                            setBorradores((prev) => ({ ...prev, [p.id]: e.target.value }))
                          }
                          placeholder="Cuenta qué ajustar"
                          className="min-h-16 w-full resize-y rounded-lg border border-border bg-background px-2.5 py-2 text-sm"
                        />
                        <button
                          type="button"
                          disabled={ocupada || borrador === (p.comentario_cliente ?? "")}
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
          </section>
        ))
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
            className="absolute right-4 top-4 grid h-10 w-10 place-items-center rounded-full bg-white/15 text-lg text-white"
          >
            ✕
          </button>
          {ampliada.tipo === "video" ? (
            <video src={urls[ampliada.id]} controls autoPlay playsInline className="max-h-full max-w-full" />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={urls[ampliada.id]} alt={ampliada.titulo} className="max-h-full max-w-full object-contain" />
          )}
        </div>
      )}
    </div>
  );
}
