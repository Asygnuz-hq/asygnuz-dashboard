"use client";

import { useEffect, useState } from "react";
import { PageHeader } from "@/components/PageHeader";

type Totales = {
  gasto: number;
  resultados: number;
  costoPorResultado: number | null;
  roas: number | null;
};

type Cambio = {
  nombre: string;
  gastoActual: number;
  gastoAnterior: number;
  resultadosActual: number;
  resultadosAnterior: number;
  costoActual: number | null;
  costoAnterior: number | null;
};

type Cliente = {
  conexion_id: string;
  cliente: string;
  moneda: string;
  actual: Totales | null;
  anterior: Totales | null;
  variacion: { gasto: number | null; resultados: number | null; costo: number | null; roas: number | null } | null;
  campanas: Cambio[];
  error: string | null;
  resumen: string | null;
};

type Informe = {
  id: string;
  semana_inicio: string;
  semana_fin: string;
  resumen_general: string;
  alertas: string[];
  recomendaciones: string[];
  por_cliente: Cliente[];
  enviado_whatsapp: boolean;
};

type AlertaVigia = { id: string; fecha: string; cliente_nombre: string; campana: string | null; tipo: string; mensaje: string };

type Datos = {
  informe: Informe | null;
  semanas: { semana_inicio: string; semana_fin: string }[];
  alertas: AlertaVigia[];
  puedeGenerar: boolean;
};

const boton =
  "px-4 py-2 text-xs font-semibold rounded-xl border border-border text-foreground hover:bg-foreground/5 disabled:opacity-50";

function dinero(valor: number | null, moneda: string): string {
  if (valor === null) return "—";
  return valor.toLocaleString("es-CO", {
    style: "currency",
    currency: moneda,
    maximumFractionDigits: moneda === "COP" ? 0 : 2,
  });
}

function numero(valor: number | null): string {
  return valor === null ? "—" : valor.toLocaleString("es-CO", { maximumFractionDigits: 0 });
}

function roas(valor: number | null): string {
  return valor === null ? "—" : `${valor.toLocaleString("es-CO", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}x`;
}

// En el costo por resultado subir es malo; en lo demás, bueno.
function Variacion({ valor, inverso = false }: { valor: number | null | undefined; inverso?: boolean }) {
  if (valor === null || valor === undefined) return <span className="text-muted">—</span>;
  const bueno = inverso ? valor < 0 : valor > 0;
  const color = Math.abs(valor) < 1 ? "text-muted" : bueno ? "text-emerald-600" : "text-red-500";
  return (
    <span className={color}>
      {valor > 0 ? "+" : ""}
      {valor.toFixed(0)} %
    </span>
  );
}

function fechaCorta(iso: string): string {
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString("es-CO", { day: "numeric", month: "short" });
}

function TarjetaCliente({ c }: { c: Cliente }) {
  if (c.error) {
    return (
      <section className="glass rounded-2xl border border-border p-5">
        <h3 className="font-display font-semibold">{c.cliente}</h3>
        <p className="text-xs text-red-500 mt-1">No se pudieron leer los datos de Meta: {c.error}</p>
      </section>
    );
  }
  const filas: { etiqueta: string; actual: string; anterior: string; variacion: number | null | undefined; inverso?: boolean }[] = [
    { etiqueta: "Inversión", actual: dinero(c.actual?.gasto ?? 0, c.moneda), anterior: dinero(c.anterior?.gasto ?? 0, c.moneda), variacion: c.variacion?.gasto },
    { etiqueta: "Resultados", actual: numero(c.actual?.resultados ?? 0), anterior: numero(c.anterior?.resultados ?? 0), variacion: c.variacion?.resultados },
    {
      etiqueta: "Costo por resultado",
      actual: dinero(c.actual?.costoPorResultado ?? null, c.moneda),
      anterior: dinero(c.anterior?.costoPorResultado ?? null, c.moneda),
      variacion: c.variacion?.costo,
      inverso: true,
    },
  ];
  if (c.actual?.roas !== null || c.anterior?.roas !== null) {
    filas.push({ etiqueta: "ROAS", actual: roas(c.actual?.roas ?? null), anterior: roas(c.anterior?.roas ?? null), variacion: c.variacion?.roas });
  }

  return (
    <section className="glass rounded-2xl border border-border p-5 flex flex-col gap-3">
      <header className="flex items-baseline justify-between gap-2">
        <h3 className="font-display font-semibold">{c.cliente}</h3>
        <span className="text-[11px] text-muted">{c.moneda}</span>
      </header>
      {c.resumen && <p className="text-sm whitespace-pre-line">{c.resumen}</p>}
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-xs text-muted text-left">
              <th className="font-semibold py-1 pr-3">Métrica</th>
              <th className="font-semibold py-1 pr-3 text-right">Esta semana</th>
              <th className="font-semibold py-1 pr-3 text-right">Anterior</th>
              <th className="font-semibold py-1 text-right">Cambio</th>
            </tr>
          </thead>
          <tbody>
            {filas.map((f) => (
              <tr key={f.etiqueta} className="border-t border-border">
                <td className="py-1.5 pr-3">{f.etiqueta}</td>
                <td className="py-1.5 pr-3 text-right tabular-nums">{f.actual}</td>
                <td className="py-1.5 pr-3 text-right tabular-nums text-muted">{f.anterior}</td>
                <td className="py-1.5 text-right tabular-nums">
                  <Variacion valor={f.variacion} inverso={f.inverso} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {c.campanas.length > 0 && (
        <div>
          <h4 className="text-xs font-semibold text-muted mb-1">Campañas que más cambiaron</h4>
          <ul className="flex flex-col gap-1 text-xs">
            {c.campanas.map((k) => (
              <li key={k.nombre}>
                <span className="font-semibold">{k.nombre}</span>
                <span className="text-muted">
                  {" · "}
                  {dinero(k.gastoAnterior, c.moneda)} → {dinero(k.gastoActual, c.moneda)} · {numero(k.resultadosAnterior)} →{" "}
                  {numero(k.resultadosActual)} resultados
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

export default function InformeSemanalPage() {
  const [datos, setDatos] = useState<Datos | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [semana, setSemana] = useState<string>("");
  const [ocupado, setOcupado] = useState<"informe" | "vigia" | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let activo = true;
    async function pedir() {
      try {
        const res = await fetch(`/api/informe-pauta${semana ? `?semana=${semana}` : ""}`, { cache: "no-store" });
        const data = await res.json().catch(() => ({}));
        if (!activo) return;
        if (!res.ok) {
          setError(data.error ?? "No se pudo cargar el informe.");
          return;
        }
        setError(null);
        setDatos(data);
      } catch {
        if (activo) setError("No hubo conexión con el servidor.");
      }
    }
    pedir();
    return () => {
      activo = false;
    };
  }, [semana, version]);

  async function generar(tipo: "informe" | "vigia") {
    setOcupado(tipo);
    setAviso(null);
    try {
      const res = await fetch("/api/informe-pauta/generar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tipo }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setAviso(data.error ?? "No se pudo generar.");
      } else if (tipo === "vigia") {
        setAviso(`Revisé ${data.revisadas} cuentas: ${data.nuevas} ${data.nuevas === 1 ? "alerta nueva" : "alertas nuevas"}.`);
      } else if (data.estado === "ya_existia") {
        setAviso("El informe de la semana pasada ya estaba generado.");
      } else if (data.estado === "sin_cuentas") {
        setAviso("No hay cuentas de anuncios conectadas.");
      } else {
        setAviso("Informe generado.");
        setSemana("");
      }
      setVersion((v) => v + 1);
    } catch {
      setAviso("No hubo conexión con el servidor.");
    } finally {
      setOcupado(null);
    }
  }

  const informe = datos?.informe ?? null;

  return (
    <div className="flex flex-col gap-6 max-w-5xl mx-auto">
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
        <PageHeader
          title="Informe semanal de pauta"
          subtitle="Cada lunes a las 8 a. m.: cómo le fue a cada cliente en Meta Ads, comparado con la semana anterior."
        />
        <div className="flex flex-wrap gap-2">
          {datos && datos.semanas.length > 0 && (
            <select
              aria-label="Semana"
              value={semana || informe?.semana_inicio || ""}
              onChange={(e) => setSemana(e.target.value)}
              className="px-3 py-2 text-xs rounded-xl glass border border-border text-foreground"
            >
              {datos.semanas.map((s) => (
                <option key={s.semana_inicio} value={s.semana_inicio}>
                  {fechaCorta(s.semana_inicio)} – {fechaCorta(s.semana_fin)}
                </option>
              ))}
            </select>
          )}
          {datos?.puedeGenerar && (
            <>
              <button type="button" onClick={() => generar("vigia")} disabled={ocupado !== null} className={boton}>
                {ocupado === "vigia" ? "Revisando…" : "Revisar campañas ahora"}
              </button>
              <button type="button" onClick={() => generar("informe")} disabled={ocupado !== null} className={boton}>
                {ocupado === "informe" ? "Generando…" : "Generar informe"}
              </button>
            </>
          )}
        </div>
      </div>

      {aviso && (
        <div role="status" className="glass rounded-xl border border-border px-4 py-3 text-sm flex justify-between gap-4">
          <span>{aviso}</span>
          <button type="button" onClick={() => setAviso(null)} className="text-xs text-muted hover:text-foreground">
            Cerrar
          </button>
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-red-500">
          {error}
        </p>
      )}
      {!datos && !error && <p className="text-sm text-muted">Cargando…</p>}

      {datos && (
        <section className="glass rounded-2xl border border-border p-5 flex flex-col gap-2">
          <h2 className="font-display text-lg font-semibold">Vigía de campañas · últimos 7 días</h2>
          {datos.alertas.length === 0 ? (
            <p className="text-sm text-muted">Sin alertas. El vigía revisa las campañas activas todos los días a las 8:30 a. m.</p>
          ) : (
            <ul className="flex flex-col gap-1.5 text-sm">
              {datos.alertas.map((a) => (
                <li key={a.id} className="flex gap-3">
                  <span className="text-xs text-muted shrink-0 w-14 pt-0.5">{fechaCorta(a.fecha)}</span>
                  <span>{a.mensaje}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {datos && !informe && (
        <div className="glass rounded-2xl border border-border p-8 text-center">
          <p className="text-sm font-semibold">Todavía no hay informes.</p>
          <p className="text-xs text-muted mt-1">El primero se genera el lunes a las 8 a. m.</p>
        </div>
      )}

      {informe && (
        <>
          <section className="glass rounded-2xl border border-border p-5 flex flex-col gap-4">
            <header className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-1">
              <h2 className="font-display text-lg font-semibold">
                Semana del {fechaCorta(informe.semana_inicio)} al {fechaCorta(informe.semana_fin)}
              </h2>
              {informe.enviado_whatsapp && <span className="text-[11px] text-muted">Enviado por WhatsApp</span>}
            </header>
            <p className="text-sm whitespace-pre-line">{informe.resumen_general}</p>
            {informe.alertas.length > 0 && (
              <div>
                <h3 className="text-xs font-semibold text-muted mb-1">Alertas</h3>
                <ul className="list-disc pl-5 flex flex-col gap-1 text-sm">
                  {informe.alertas.map((a, i) => (
                    <li key={i}>{a}</li>
                  ))}
                </ul>
              </div>
            )}
            {informe.recomendaciones.length > 0 && (
              <div>
                <h3 className="text-xs font-semibold text-muted mb-1">Para esta semana</h3>
                <ul className="list-disc pl-5 flex flex-col gap-1 text-sm">
                  {informe.recomendaciones.map((r, i) => (
                    <li key={i}>{r}</li>
                  ))}
                </ul>
              </div>
            )}
          </section>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {informe.por_cliente
              .filter((c) => c.error || (c.actual?.gasto ?? 0) > 0 || (c.anterior?.gasto ?? 0) > 0)
              .map((c) => (
                <TarjetaCliente key={c.conexion_id} c={c} />
              ))}
          </div>
        </>
      )}
    </div>
  );
}
