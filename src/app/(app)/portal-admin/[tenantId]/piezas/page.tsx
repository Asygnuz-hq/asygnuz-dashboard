"use client";

import { use, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  Chip,
  ESTADO_PIEZA_LABEL as ESTADO_LABEL,
  ESTADO_PIEZA_COLOR as ESTADO_COLOR,
  FASE_PIEZA_LABEL,
  FASE_PIEZA_ICONO,
  FASE_PIEZA_DESCRIPCION,
  DESTINO_PIEZA_LABEL,
} from "@/components/portal/TarjetaSeccion";
import { FUENTE_DISPLAY } from "@/lib/portal/fuente";
import { ESTADOS_PIEZA, FASES_PIEZA } from "@/lib/portal/schemas";

type EstadoPieza = (typeof ESTADOS_PIEZA)[number];
type FasePieza = (typeof FASES_PIEZA)[number];

type Cliente = { id: string; nombre: string; slug: string };
type Pieza = {
  id: string;
  fase: FasePieza;
  entrega: string;
  titulo: string;
  tipo: "imagen" | "video";
  formato: string | null;
  nota: string | null;
  estado: EstadoPieza;
  destinos: string[] | null;
  comentario_cliente: string | null;
  decidido_en: string | null;
};

async function api(url: string, opts?: RequestInit) {
  const res = await fetch(url, {
    ...opts,
    headers: opts?.body && typeof opts.body === "string" ? { "Content-Type": "application/json" } : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Error ${res.status}`);
  return data;
}

function formatearFecha(f: string | null) {
  if (!f) return null;
  const d = new Date(f);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString("es-CO", { day: "numeric", month: "short" });
}

export default function PiezasAdminPage({ params }: { params: Promise<{ tenantId: string }> }) {
  const { tenantId } = use(params);
  const [cliente, setCliente] = useState<Cliente | null>(null);
  const [piezas, setPiezas] = useState<Pieza[]>([]);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<string | null>(null);
  const [subiendo, setSubiendo] = useState(false);

  const [fase, setFase] = useState<FasePieza>("historias");
  const [entrega, setEntrega] = useState("");
  const [formato, setFormato] = useState("");
  const [nota, setNota] = useState("");
  const inputArchivos = useRef<HTMLInputElement>(null);

  async function cargar() {
    try {
      const [ficha, lista] = await Promise.all([
        api(`/api/portal-admin/clientes/${tenantId}`),
        api(`/api/portal-admin/clientes/${tenantId}/piezas`),
      ]);
      setCliente(ficha.cliente);
      setPiezas(lista.piezas);
      setUrls(lista.urls);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Error cargando.");
    }
    setLoading(false);
  }

  useEffect(() => {
    cargar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenantId]);

  // Se suben de a una, en serie: varias en paralelo revientan el límite de
  // tamaño del request en Vercel cuando son videos.
  async function subir(archivos: FileList) {
    if (!entrega.trim()) {
      setMessage("Ponle nombre a la entrega antes de subir (ej. «Pauta diciembre»).");
      return;
    }
    setSubiendo(true);
    setMessage(null);
    const nuevas: Pieza[] = [];
    const nuevasUrls: Record<string, string> = {};

    for (const archivo of Array.from(archivos)) {
      const form = new FormData();
      form.append("archivo", archivo);
      form.append("fase", fase);
      form.append("entrega", entrega.trim());
      // El nombre del archivo, sin extensión, es el título por defecto.
      form.append("titulo", archivo.name.replace(/\.[^.]+$/, "").slice(0, 160));
      if (formato.trim()) form.append("formato", formato.trim());
      if (nota.trim()) form.append("nota", nota.trim());

      try {
        const data = await api(`/api/portal-admin/clientes/${tenantId}/piezas`, {
          method: "POST",
          body: form,
        });
        nuevas.push(data.pieza);
      } catch (err) {
        setMessage(`${archivo.name}: ${err instanceof Error ? err.message : "no se pudo subir"}`);
      }
    }

    setPiezas((prev) => [...prev, ...nuevas]);
    if (nuevas.length) {
      // Las URL firmadas de las recién subidas llegan en la próxima carga.
      const lista = await api(`/api/portal-admin/clientes/${tenantId}/piezas`).catch(() => null);
      if (lista) setUrls(lista.urls);
      else setUrls((prev) => ({ ...prev, ...nuevasUrls }));
    }
    if (inputArchivos.current) inputArchivos.current.value = "";
    setSubiendo(false);
  }

  async function devolverAPendiente(id: string) {
    try {
      const data = await api(`/api/portal-admin/clientes/${tenantId}/piezas/${id}`, {
        method: "PUT",
        body: JSON.stringify({ estado: "pendiente" }),
      });
      setPiezas((prev) => prev.map((p) => (p.id === id ? data.pieza : p)));
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "No se pudo actualizar.");
    }
  }

  async function cambiarFase(id: string, nueva: FasePieza) {
    try {
      const data = await api(`/api/portal-admin/clientes/${tenantId}/piezas/${id}`, {
        method: "PUT",
        body: JSON.stringify({ fase: nueva }),
      });
      setPiezas((prev) => prev.map((p) => (p.id === id ? data.pieza : p)));
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "No se pudo mover de fase.");
    }
  }

  async function borrar(id: string) {
    try {
      await api(`/api/portal-admin/clientes/${tenantId}/piezas/${id}`, { method: "DELETE" });
      setPiezas((prev) => prev.filter((p) => p.id !== id));
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "No se pudo borrar.");
    }
  }

  // Fase (en el orden del flujo) y, dentro de cada fase, entrega. El orden lo
  // pone FASES_PIEZA, no la base: por SQL saldría alfabético.
  const porFase = useMemo(
    () =>
      FASES_PIEZA.map((f) => {
        const deLaFase = piezas.filter((p) => p.fase === f);
        const mapa = new Map<string, Pieza[]>();
        deLaFase.forEach((p) => {
          const lista = mapa.get(p.entrega) ?? [];
          lista.push(p);
          mapa.set(p.entrega, lista);
        });
        return { fase: f, total: deLaFase.length, entregas: Array.from(mapa.entries()) };
      }),
    [piezas]
  );

  const conteo = useMemo(() => {
    const c: Record<EstadoPieza, number> = { pendiente: 0, aprobada: 0, rechazada: 0 };
    piezas.forEach((p) => c[p.estado]++);
    return c;
  }, [piezas]);

  if (loading) return <p className="text-muted p-6">Cargando...</p>;
  if (!cliente) return <p className="text-muted p-6">{message || "Cliente no encontrado."}</p>;

  return (
    <div className="flex max-w-4xl flex-col gap-6 pb-10">
      <div>
        <Link href={`/portal-admin/${tenantId}`} className="text-sm text-muted hover:text-foreground">
          ← {cliente.nombre}
        </Link>
        <h1 className="mt-1 text-2xl font-bold" style={{ fontFamily: FUENTE_DISPLAY }}>
          ✅ Piezas para aprobar
        </h1>
        <p className="mt-1 max-w-prose text-sm text-muted">
          Lo que subas acá lo ve el cliente en su portal y lo marca con chulo o equis. Tú no puedes
          aprobar por él: solo subir, devolver a «por revisar» y borrar.
        </p>
      </div>

      {message && (
        <p className="rounded-lg border border-border px-3 py-2 text-sm text-warning" role="alert">
          {message}
        </p>
      )}

      <section className="flex flex-col gap-3 rounded-xl border border-border bg-surface p-4">
        <h2 className="text-sm font-semibold" style={{ fontFamily: FUENTE_DISPLAY }}>
          Subir piezas
        </h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-xs text-muted">
            Fase
            <select
              value={fase}
              onChange={(e) => setFase(e.target.value as FasePieza)}
              className="rounded-lg border border-border bg-background px-2.5 py-2 text-sm text-foreground"
            >
              {FASES_PIEZA.map((f) => (
                <option key={f} value={f}>
                  {FASE_PIEZA_ICONO[f]} {FASE_PIEZA_LABEL[f]} — {FASE_PIEZA_DESCRIPCION[f]}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted">
            Entrega
            <input
              value={entrega}
              onChange={(e) => setEntrega(e.target.value)}
              maxLength={80}
              placeholder="Pauta diciembre"
              className="rounded-lg border border-border bg-background px-2.5 py-2 text-sm text-foreground"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted">
            Formato (opcional)
            <input
              value={formato}
              onChange={(e) => setFormato(e.target.value)}
              maxLength={40}
              placeholder="1080x1350"
              className="rounded-lg border border-border bg-background px-2.5 py-2 text-sm text-foreground"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted">
            Advertencia (opcional)
            <input
              value={nota}
              onChange={(e) => setNota(e.target.value)}
              maxLength={500}
              placeholder="El producto está sin stock"
              className="rounded-lg border border-border bg-background px-2.5 py-2 text-sm text-foreground"
            />
          </label>
        </div>
        <input
          ref={inputArchivos}
          type="file"
          multiple
          accept="image/png,image/jpeg,image/webp,video/mp4,video/quicktime"
          disabled={subiendo}
          onChange={(e) => e.target.files?.length && subir(e.target.files)}
          className="text-sm text-muted file:mr-3 file:rounded-lg file:border file:border-border file:bg-surface-alt file:px-3 file:py-1.5 file:text-sm file:text-foreground"
        />
        <p className="text-xs text-muted">
          PNG, JPG, WEBP, MP4 o MOV, hasta 50 MB cada una. La fase y los demás campos se aplican a
          todas las que subas en esta tanda; el título sale del nombre del archivo. La fase se puede
          cambiar después, pieza por pieza.
        </p>
        {subiendo && <p className="text-xs text-muted">Subiendo…</p>}
      </section>

      {piezas.length > 0 && (
        <div className="flex flex-wrap gap-2 text-xs">
          {ESTADOS_PIEZA.map((e) => (
            <span
              key={e}
              className="flex items-center gap-1.5 rounded-full border border-border px-3 py-1.5 font-semibold text-muted"
            >
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: ESTADO_COLOR[e] }} aria-hidden />
              {ESTADO_LABEL[e]} · {conteo[e]}
            </span>
          ))}
        </div>
      )}

      {piezas.length === 0 ? (
        <p className="text-sm text-muted">Todavía no has subido ninguna pieza para este cliente.</p>
      ) : (
        porFase.map(({ fase: f, total, entregas }) => (
          <section key={f} className="flex flex-col gap-3">
            <div className="border-b border-border pb-2">
              <h2 className="text-sm font-semibold" style={{ fontFamily: FUENTE_DISPLAY }}>
                <span aria-hidden>{FASE_PIEZA_ICONO[f]}</span> {FASE_PIEZA_LABEL[f]}
                <span className="ml-2 text-xs font-normal text-muted">
                  {total === 0 ? "sin piezas" : `${total} pieza${total === 1 ? "" : "s"}`}
                </span>
              </h2>
              <p className="text-xs text-muted">{FASE_PIEZA_DESCRIPCION[f]}</p>
            </div>

            {total === 0 ? (
              <p className="text-xs text-muted">Nada subido en esta fase todavía.</p>
            ) : (
              entregas.map(([nombreEntrega, lista]) => (
                <div key={nombreEntrega} className="flex flex-col gap-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-muted">
                    {nombreEntrega}
                  </h3>
                  {lista.map((p) => (
                    <article
                      key={p.id}
                      className="flex gap-3 rounded-xl border border-border bg-surface p-3 sm:gap-4"
                      style={{ borderLeft: `4px solid ${ESTADO_COLOR[p.estado]}` }}
                    >
                      <div className="relative h-[150px] w-[112px] shrink-0 overflow-hidden rounded-lg bg-surface-alt">
                        {urls[p.id] ? (
                          p.tipo === "video" ? (
                            <video
                              src={urls[p.id]}
                              controls
                              playsInline
                              preload="metadata"
                              className="h-full w-full object-contain"
                            />
                          ) : (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={urls[p.id]} alt={p.titulo} className="h-full w-full object-contain" />
                          )
                        ) : (
                          <span className="absolute inset-0 grid place-items-center px-2 text-center text-[11px] text-muted">
                            Sin vista previa
                          </span>
                        )}
                        {p.formato && (
                          <span className="absolute bottom-1.5 right-1.5 rounded bg-black/75 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                            {p.formato}
                          </span>
                        )}
                      </div>

                      <div className="flex min-w-0 flex-1 flex-col gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <Chip label={ESTADO_LABEL[p.estado]} color={ESTADO_COLOR[p.estado]} />
                          {p.decidido_en && (
                            <span className="text-xs text-muted">
                              Decidida el {formatearFecha(p.decidido_en)}
                            </span>
                          )}
                        </div>
                        <p className="text-sm font-medium break-words">{p.titulo}</p>
                        {p.nota && <p className="text-xs text-warning">{p.nota}</p>}
                        {(p.destinos ?? []).length > 0 && (
                          <p className="flex flex-wrap items-center gap-1.5 text-xs">
                            <span className="text-muted">Aprobada para:</span>
                            {(p.destinos ?? []).map((d) => (
                              <span
                                key={d}
                                className="rounded-full border border-success px-2 py-0.5 text-[11px] font-semibold text-success"
                              >
                                {DESTINO_PIEZA_LABEL[d] ?? d}
                              </span>
                            ))}
                          </p>
                        )}
                        {p.comentario_cliente && (
                          <p className="whitespace-pre-wrap rounded-lg bg-surface-alt px-2.5 py-2 text-xs">
                            <span className="font-semibold">Pidió cambiar: </span>
                            {p.comentario_cliente}
                          </p>
                        )}

                        <div className="mt-auto flex flex-wrap items-center gap-2 pt-1 text-xs">
                          <label className="flex items-center gap-1.5 text-muted">
                            Fase
                            <select
                              value={p.fase}
                              onChange={(e) => cambiarFase(p.id, e.target.value as FasePieza)}
                              className="rounded-lg border border-border bg-background px-2 py-1.5 text-xs text-foreground"
                            >
                              {FASES_PIEZA.map((opcion) => (
                                <option key={opcion} value={opcion}>
                                  {FASE_PIEZA_LABEL[opcion]}
                                </option>
                              ))}
                            </select>
                          </label>
                          {p.estado !== "pendiente" && (
                            <button
                              type="button"
                              onClick={() => devolverAPendiente(p.id)}
                              className="rounded-lg border border-border px-2.5 py-1.5 font-semibold text-muted hover:text-foreground"
                            >
                              Volver a por revisar
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => borrar(p.id)}
                            className="rounded-lg border border-border px-2.5 py-1.5 font-semibold text-danger"
                          >
                            Borrar
                          </button>
                        </div>
                      </div>
                    </article>
                  ))}
                </div>
              ))
            )}
          </section>
        ))
      )}

    </div>
  );
}
