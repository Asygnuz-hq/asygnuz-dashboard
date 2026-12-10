"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  LineChart,
  Line,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from "recharts";
import { PageHeader } from "@/components/PageHeader";
import { KpiCard } from "@/components/KpiCard";
import { leerConversiones, roasDelTotal, formatoRoas } from "@/lib/meta/conversiones";
import { useIsAdmin } from "@/lib/useIsAdmin";
import { useGestionaPortales } from "@/lib/useGestionaPortales";
import type { MetaInsightRow, InstagramMedia, PuntoDiario, InstagramDemografia, FacebookPost } from "@/lib/meta/client";

type Conexion = {
  id: string;
  cliente_nombre: string;
  ad_account_id: string | null;
  instagram_business_id: string | null;
  instagram_username: string | null;
  token_expira_en: string | null;
};

function numero(valor: string): string {
  return new Intl.NumberFormat("es-CO", { maximumFractionDigits: 0 }).format(Number(valor));
}

// Detecta errores de token vencido/revocado o App bloqueada por Meta (visto
// en vivo el 2026-09-04 con la conexión "Juanma": "API access blocked" tras
// una alerta de seguridad en la cuenta de desarrollador) — en vez de mostrar
// el texto crudo de la Graph API, se ofrece reconectar directamente.
function esErrorDeConexion(mensaje: string): boolean {
  return /access token|oauthexception|api access blocked|session has expired|token.*expir/i.test(mensaje);
}

function AvisoReconectar({
  cliente,
  mensaje,
  tipo,
}: {
  cliente: string;
  mensaje: string;
  tipo: "anuncios" | "instagram";
}) {
  const href =
    tipo === "anuncios"
      ? `/api/meta/connect?cliente=${encodeURIComponent(cliente)}`
      : `/api/meta/instagram-connect?cliente=${encodeURIComponent(cliente)}`;
  return (
    <div className="print:hidden flex items-center justify-between gap-3 rounded-md border border-danger/40 bg-danger/10 p-3 text-sm">
      <div>
        <p className="text-danger font-medium">
          La conexión de {tipo === "anuncios" ? "anuncios" : "Instagram"} de &quot;{cliente}&quot; dejó de funcionar
        </p>
        <p className="text-muted text-xs mt-0.5">{mensaje}</p>
      </div>
      <a
        href={href}
        className="shrink-0 text-sm rounded-md bg-accent text-accent-foreground px-3 py-1.5 font-medium hover:bg-accent-bright"
      >
        Reconectar
      </a>
    </div>
  );
}

// Meta devuelve el gasto en la moneda REAL de la cuenta de anuncios — no
// siempre USD. Sin el parámetro se asume USD solo como último recurso
// (ej. antes de que cargue la moneda real de la cuenta).
function moneda(valor: string, codigoMoneda: string = "USD"): string {
  return new Intl.NumberFormat("es-CO", { style: "currency", currency: codigoMoneda, maximumFractionDigits: 2 }).format(
    Number(valor)
  );
}

function tipoLegible(m: InstagramMedia): string {
  if (m.media_product_type === "STORY") return "Historia";
  if (m.media_product_type === "REELS") return "Reel";
  if (m.media_type === "CAROUSEL_ALBUM") return "Carrusel";
  if (m.media_type === "VIDEO") return "Video";
  return "Imagen";
}

const TIPO_ICONO: Record<string, string> = {
  Reel: "🎬",
  Carrusel: "🎠",
  Imagen: "🖼️",
  Video: "📹",
  Historia: "⭕",
};

function tipoIcono(m: InstagramMedia): string {
  return TIPO_ICONO[tipoLegible(m)] ?? "📄";
}

function fechaCorta(iso: string): string {
  return new Date(iso).toLocaleDateString("es-CO", { day: "2-digit", month: "short" });
}

// Algunas métricas no aplican a todos los tipos de publicación (ej. "views"
// no existe en una foto) — se muestra "—" solo cuando de verdad no aplica,
// en vez de mezclar eso con un 0 real.
function numeroOMenos(valor: number | undefined): string {
  return valor !== undefined ? numero(String(valor)) : "—";
}

// ig_reels_avg_watch_time viene en milisegundos — solo aplica a Reels.
function tiempoVistoOMenos(valor: number | undefined): string {
  if (valor === undefined) return "—";
  return `${(valor / 1000).toFixed(1)}s`;
}

function interacciones(m: InstagramMedia): number {
  return (m.metricas.likes ?? 0) + (m.metricas.comments ?? 0) + (m.metricas.shares ?? 0) + (m.metricas.saved ?? 0);
}

// Interacciones sobre alcance — mide qué tan bien conectó la publicación
// con la gente que la vio, no solo cuánta gente la vio.
function tasaInteraccion(m: InstagramMedia): number | null {
  const alcance = m.metricas.reach;
  if (!alcance) return null;
  return (interacciones(m) / alcance) * 100;
}

// % de cambio vs. un período anterior — null cuando no hay con qué comparar
// (evita mostrar un falso "+infinito%" o "-100%" engañoso).
function pctDelta(actual: number, anterior: number): number | null {
  if (!anterior) return null;
  return (actual - anterior) / anterior;
}

const DIAS = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];
const FRANJAS = [
  { nombre: "Madrugada (12am–6am)", desde: 0, hasta: 6 },
  { nombre: "Mañana (6am–12pm)", desde: 6, hasta: 12 },
  { nombre: "Tarde (12pm–6pm)", desde: 12, hasta: 18 },
  { nombre: "Noche (6pm–12am)", desde: 18, hasta: 24 },
];

type MomentoStats = { dia: string; franja: string; promedio: number; publicaciones: number };

// Agrupa las publicaciones por día de la semana + franja horaria y calcula
// la tasa de interacción promedio de cada combinación, para detectar cuándo
// conviene publicar. Necesita al menos un par de publicaciones por franja
// para que el promedio no sea ruido de una sola publicación.
function mejoresMomentos(media: InstagramMedia[]): MomentoStats[] {
  const grupos = new Map<string, { suma: number; cuenta: number }>();
  for (const m of media) {
    const tasa = tasaInteraccion(m);
    if (tasa === null) continue;
    const fecha = new Date(m.timestamp);
    const dia = DIAS[fecha.getDay()];
    const hora = fecha.getHours();
    const franja = FRANJAS.find((f) => hora >= f.desde && hora < f.hasta)?.nombre ?? FRANJAS[0].nombre;
    const key = `${dia}|${franja}`;
    const actual = grupos.get(key) ?? { suma: 0, cuenta: 0 };
    actual.suma += tasa;
    actual.cuenta += 1;
    grupos.set(key, actual);
  }
  return Array.from(grupos.entries())
    .map(([key, { suma, cuenta }]) => {
      const [dia, franja] = key.split("|");
      return { dia, franja, promedio: suma / cuenta, publicaciones: cuenta };
    })
    .filter((g) => g.publicaciones >= 2)
    .sort((a, b) => b.promedio - a.promedio);
}

const TIPO_METRIC_LABEL: Record<string, string> = {
  reach: "Alcance de la cuenta",
  profile_views: "Visitas al perfil",
  follower_count: "Seguidores nuevos",
};

type RendimientoTipo = { tipo: string; publicaciones: number; alcancePromedio: number; tasaPromedio: number };

// Promedio de alcance y tasa de interacción por tipo de contenido (Reel,
// Carrusel, Imagen, Video) — para ver de un vistazo qué formato le
// funciona mejor a esta cuenta, no solo publicación por publicación.
function rendimientoPorTipo(media: InstagramMedia[]): RendimientoTipo[] {
  const grupos = new Map<string, { alcance: number[]; tasas: number[] }>();
  for (const m of media) {
    const tipo = tipoLegible(m);
    const actual = grupos.get(tipo) ?? { alcance: [], tasas: [] };
    if (m.metricas.reach !== undefined) actual.alcance.push(m.metricas.reach);
    const tasa = tasaInteraccion(m);
    if (tasa !== null) actual.tasas.push(tasa);
    grupos.set(tipo, actual);
  }
  return Array.from(grupos.entries())
    .map(([tipo, { alcance, tasas }]) => ({
      tipo,
      publicaciones: Math.max(alcance.length, tasas.length),
      alcancePromedio: alcance.length ? alcance.reduce((a, b) => a + b, 0) / alcance.length : 0,
      tasaPromedio: tasas.length ? tasas.reduce((a, b) => a + b, 0) / tasas.length : 0,
    }))
    .sort((a, b) => b.tasaPromedio - a.tasaPromedio);
}

// -------- Hashtags --------

type RendimientoHashtag = { hashtag: string; usos: number; tasaPromedio: number; alcancePromedio: number };

function extraerHashtags(caption: string | null): string[] {
  if (!caption) return [];
  return Array.from(new Set((caption.match(/#[\p{L}0-9_]+/gu) ?? []).map((h) => h.toLowerCase())));
}

// Cuáles hashtags le funcionan mejor a esta cuenta — no cuáles son
// "populares" en general, sino cuáles le traen mejor tasa de interacción
// a ESTAS publicaciones específicamente.
function rendimientoPorHashtag(media: InstagramMedia[]): RendimientoHashtag[] {
  const grupos = new Map<string, { alcance: number[]; tasas: number[] }>();
  for (const m of media) {
    const tasa = tasaInteraccion(m);
    for (const h of extraerHashtags(m.caption)) {
      const actual = grupos.get(h) ?? { alcance: [], tasas: [] };
      if (m.metricas.reach !== undefined) actual.alcance.push(m.metricas.reach);
      if (tasa !== null) actual.tasas.push(tasa);
      grupos.set(h, actual);
    }
  }
  return Array.from(grupos.entries())
    .map(([hashtag, { alcance, tasas }]) => ({
      hashtag,
      usos: Math.max(alcance.length, tasas.length),
      alcancePromedio: alcance.length ? alcance.reduce((a, b) => a + b, 0) / alcance.length : 0,
      tasaPromedio: tasas.length ? tasas.reduce((a, b) => a + b, 0) / tasas.length : 0,
    }))
    .filter((h) => h.usos >= 2)
    .sort((a, b) => b.tasaPromedio - a.tasaPromedio);
}

// -------- Publicaciones atípicas --------

// Publicaciones que se salen claramente del promedio de la cuenta (más de
// 1.5 desviaciones estándar) — para notar de un vistazo qué se disparó o
// qué se hundió, sin tener que revisar publicación por publicación.
function publicacionesAtipicas(media: InstagramMedia[]): { positivas: InstagramMedia[]; negativas: InstagramMedia[] } {
  const conTasa = media
    .map((m) => ({ m, tasa: tasaInteraccion(m) }))
    .filter((x): x is { m: InstagramMedia; tasa: number } => x.tasa !== null);
  if (conTasa.length < 5) return { positivas: [], negativas: [] };
  const promedio = conTasa.reduce((a, x) => a + x.tasa, 0) / conTasa.length;
  const varianza = conTasa.reduce((a, x) => a + (x.tasa - promedio) ** 2, 0) / conTasa.length;
  const desviacion = Math.sqrt(varianza);
  if (desviacion === 0) return { positivas: [], negativas: [] };
  return {
    positivas: conTasa.filter((x) => x.tasa > promedio + 1.5 * desviacion).map((x) => x.m),
    negativas: conTasa.filter((x) => x.tasa < promedio - 1.5 * desviacion).map((x) => x.m),
  };
}

// -------- Racha de consistencia --------

function calcularRacha(media: InstagramMedia[]): { racha: number; diasSinPublicar: number } {
  const diasConPost = new Set(media.map((m) => new Date(m.timestamp).toDateString()));
  let racha = 0;
  const cursor = new Date();
  // Si hoy todavía no se publicó, no rompe la racha de ayer hacia atrás —
  // arranca a contar desde el primer día (hoy o ayer) que sí tenga post.
  while (racha < 365) {
    if (diasConPost.has(cursor.toDateString())) {
      racha += 1;
      cursor.setDate(cursor.getDate() - 1);
    } else if (racha === 0) {
      cursor.setDate(cursor.getDate() - 1);
      if (new Date().getTime() - cursor.getTime() > 2 * 86400000) break; // no cuenta si ya se rompió desde antier
    } else {
      break;
    }
  }
  const ultimaFecha = media.length
    ? new Date(Math.max(...media.map((m) => new Date(m.timestamp).getTime())))
    : null;
  const diasSinPublicar = ultimaFecha ? Math.floor((Date.now() - ultimaFecha.getTime()) / 86400000) : 0;
  return { racha, diasSinPublicar };
}

// -------- Longitud del caption --------

type RendimientoLongitud = { bucket: string; publicaciones: number; tasaPromedio: number };

function rendimientoPorLongitudCaption(media: InstagramMedia[]): RendimientoLongitud[] {
  const buckets: Record<string, { tasas: number[] }> = {
    "Corto (<100 caracteres)": { tasas: [] },
    "Medio (100-300)": { tasas: [] },
    "Largo (>300)": { tasas: [] },
  };
  for (const m of media) {
    const tasa = tasaInteraccion(m);
    if (tasa === null) continue;
    const len = m.caption?.length ?? 0;
    const bucket = len < 100 ? "Corto (<100 caracteres)" : len <= 300 ? "Medio (100-300)" : "Largo (>300)";
    buckets[bucket].tasas.push(tasa);
  }
  return Object.entries(buckets)
    .map(([bucket, { tasas }]) => ({
      bucket,
      publicaciones: tasas.length,
      tasaPromedio: tasas.length ? tasas.reduce((a, b) => a + b, 0) / tasas.length : 0,
    }))
    .filter((b) => b.publicaciones > 0);
}

// Fechas YYYY-MM-DD para pedir el período de 30 días anterior al actual
// (31 a 60 días atrás) — se usa para las comparaciones "vs. mes anterior".
function rangoPeriodoAnterior(): { since: string; until: string } {
  const fmt = (d: Date) => d.toISOString().slice(0, 10);
  const hoy = new Date();
  const finAnterior = new Date(hoy.getTime() - 31 * 86400000);
  const inicioAnterior = new Date(hoy.getTime() - 60 * 86400000);
  return { since: fmt(inicioAnterior), until: fmt(finAnterior) };
}

function descargarCSV(
  cliente: string,
  media: InstagramMedia[] | null,
  insights: MetaInsightRow[] | null,
  monedaAds: string
) {
  const filas: string[][] = [];
  if (insights && insights.length > 0) {
    filas.push(["Anuncios — últimos 30 días"]);
    filas.push([
      "Campaña",
      `Gasto (${monedaAds})`,
      "Impresiones",
      "Alcance",
      `CPC (${monedaAds})`,
      `CPM (${monedaAds})`,
      "CTR",
      "Compras",
      `Valor compras (${monedaAds})`,
      "ROAS",
      "Leads y conversaciones",
    ]);
    insights.forEach((r) => {
      const c = leerConversiones(r);
      filas.push([
        r.campaign_name,
        r.spend,
        r.impressions,
        r.reach,
        r.cpc,
        r.cpm,
        r.ctr,
        String(c.compras),
        String(c.valorCompras),
        c.roas === null ? "" : c.roas.toFixed(2),
        String(c.leads + c.conversaciones),
      ]);
    });
    filas.push([]);
  }
  if (media && media.length > 0) {
    filas.push(["Instagram — publicaciones"]);
    filas.push(["Fecha", "Tipo", "Alcance", "Interacción %", "Likes", "Comentarios", "Compartidos", "Guardados", "Reproducciones"]);
    media.forEach((m) => {
      const t = tasaInteraccion(m);
      filas.push([
        m.timestamp.slice(0, 10),
        tipoLegible(m),
        String(m.metricas.reach ?? ""),
        t !== null ? t.toFixed(1) : "",
        String(m.metricas.likes ?? ""),
        String(m.metricas.comments ?? ""),
        String(m.metricas.shares ?? ""),
        String(m.metricas.saved ?? ""),
        String(m.metricas.views ?? ""),
      ]);
    });
  }
  const csv = filas.map((fila) => fila.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\n");
  const blob = new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `asygnuz-${cliente.toLowerCase().replace(/\s+/g, "-")}-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

type Tab = "resumen" | "anuncios" | "instagram" | "tendencia";

export default function MetricasClientesPage() {
  const searchParams = useSearchParams();
  const [conexiones, setConexiones] = useState<Conexion[] | null>(null);
  const [errorLista, setErrorLista] = useState<string | null>(null);
  const [nuevoCliente, setNuevoCliente] = useState("");
  const [seleccionado, setSeleccionado] = useState<Conexion | null>(null);
  const [insights, setInsights] = useState<MetaInsightRow[] | null>(null);
  const [insightsAnterior, setInsightsAnterior] = useState<MetaInsightRow[] | null>(null);
  const [monedaAds, setMonedaAds] = useState("USD");
  const [errorInsights, setErrorInsights] = useState<string | null>(null);
  const [cargandoInsights, setCargandoInsights] = useState(false);
  const [media, setMedia] = useState<InstagramMedia[] | null>(null);
  const [historias, setHistorias] = useState<InstagramMedia[] | null>(null);
  const [errorInstagram, setErrorInstagram] = useState<string | null>(null);
  const [cargandoInstagram, setCargandoInstagram] = useState(false);
  const [tendencia, setTendencia] = useState<Record<string, PuntoDiario[]> | null>(null);
  const [demografia, setDemografia] = useState<InstagramDemografia | null>(null);
  const [postsFacebook, setPostsFacebook] = useState<FacebookPost[] | null>(null);
  const [errorFacebook, setErrorFacebook] = useState<string | null>(null);
  const [sheetsCopiado, setSheetsCopiado] = useState(false);
  const esAdmin = useIsAdmin();
  const gestionaPortales = useGestionaPortales();
  // Pegar el token de Instagram generado en developers.facebook.com.
  const [tokenPara, setTokenPara] = useState<string | null>(null);
  const [tokenTexto, setTokenTexto] = useState("");
  const [tokenGuardando, setTokenGuardando] = useState(false);
  const [tokenAviso, setTokenAviso] = useState<{ id: string; texto: string } | null>(null);

  async function guardarToken(c: Conexion) {
    setTokenGuardando(true);
    setTokenAviso(null);
    try {
      const res = await fetch(`/api/meta/conexiones/${c.id}/instagram-token`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: tokenTexto }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? "No se pudo guardar el token.");
      setTokenAviso({ id: c.id, texto: data.mensaje });
      setTokenTexto("");
      setTokenPara(null);
      await cargarConexiones();
    } catch (err) {
      setTokenAviso({ id: c.id, texto: err instanceof Error ? err.message : "No se pudo guardar el token." });
    } finally {
      setTokenGuardando(false);
    }
  }

  // El export_token ya no viene en la lista de conexiones (Kaneo #40): un
  // admin lo pide (GET) o lo rota (POST) al momento de copiarlo.
  async function copiarParaSheets(conexionId: string, rotar: boolean) {
    if (rotar && !confirm("Se genera un enlace nuevo y el que ya está pegado en Google Sheets deja de funcionar. ¿Continuar?")) return;
    const res = await fetch(`/api/meta/conexiones/${conexionId}/export-token`, { method: rotar ? "POST" : "GET" });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.token) {
      alert(json?.error ?? "No se pudo obtener el enlace para Sheets.");
      return;
    }
    const url = `${window.location.origin}/api/meta/exportar-publico?token=${json.token}`;
    await navigator.clipboard.writeText(`=IMPORTDATA("${url}")`);
    setSheetsCopiado(true);
    setTimeout(() => setSheetsCopiado(false), 2000);
  }
  const [notas, setNotas] = useState<Record<string, string>>({});
  const [guardandoNota, setGuardandoNota] = useState<string | null>(null);
  const [desconectando, setDesconectando] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("resumen");
  const [vistaCliente, setVistaCliente] = useState(false);

  async function cargarConexiones() {
    try {
      const res = await fetch("/api/meta/conexiones");
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setConexiones(data.conexiones);
    } catch (err) {
      setErrorLista(err instanceof Error ? err.message : "Error desconocido");
    }
  }

  useEffect(() => {
    cargarConexiones();
  }, []);

  async function desconectar(c: Conexion) {
    if (!confirm(`¿Desconectar "${c.cliente_nombre}"? Puedes volver a conectarla cuando quieras.`)) return;
    setDesconectando(c.id);
    try {
      const res = await fetch("/api/meta/desconectar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: c.id }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      if (seleccionado?.id === c.id) setSeleccionado(null);
      await cargarConexiones();
    } catch (err) {
      setErrorLista(err instanceof Error ? err.message : "Error desconocido");
    } finally {
      setDesconectando(null);
    }
  }

  async function guardarNota(mediaId: string, etiqueta: string) {
    if (!seleccionado) return;
    setGuardandoNota(mediaId);
    setNotas((prev) => {
      const next = { ...prev };
      if (etiqueta.trim()) next[mediaId] = etiqueta.trim();
      else delete next[mediaId];
      return next;
    });
    try {
      await fetch("/api/meta/publicacion-notas", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ conexionId: seleccionado.id, mediaId, etiqueta }),
      });
    } finally {
      setGuardandoNota(null);
    }
  }

  async function verMetricas(conexion: Conexion) {
    setSeleccionado(conexion);
    setTab("resumen");
    setInsights(null);
    setInsightsAnterior(null);
    setMonedaAds("USD");
    setErrorInsights(null);
    setCargandoInsights(true);
    setMedia(null);
    setHistorias(null);
    setErrorInstagram(null);
    setTendencia(null);
    setDemografia(null);
    setPostsFacebook(null);
    setErrorFacebook(null);
    setNotas({});

    const promesaAds = fetch(`/api/meta/insights?conexion_id=${conexion.id}`)
      .then((res) => res.json().then((data) => ({ res, data })))
      .then(({ res, data }) => {
        if (!res.ok) throw new Error(data.error);
        setInsights(data.insights);
        if (data.moneda) setMonedaAds(data.moneda);
      })
      .catch((err) => setErrorInsights(err instanceof Error ? err.message : "Error desconocido"))
      .finally(() => setCargandoInsights(false));

    if (conexion.ad_account_id) {
      fetch(`/api/meta/facebook-posts?conexion_id=${conexion.id}`)
        .then((res) => res.json().then((data) => ({ res, data })))
        .then(({ res, data }) => {
          if (!res.ok) throw new Error(data.error);
          setPostsFacebook(data.posts);
        })
        .catch((err) => setErrorFacebook(err instanceof Error ? err.message : "Error desconocido"));
    }

    const { since, until } = rangoPeriodoAnterior();
    const promesaAdsAnterior = fetch(`/api/meta/insights?conexion_id=${conexion.id}&since=${since}&until=${until}`)
      .then((res) => res.json().then((data) => ({ res, data })))
      .then(({ res, data }) => {
        if (res.ok) setInsightsAnterior(data.insights);
      })
      .catch(() => {
        // Comparación mes vs. mes anterior es un extra — si falla no tapa el resto.
      });

    if (conexion.instagram_business_id) {
      setCargandoInstagram(true);
      const promesaIg = fetch(`/api/meta/instagram?conexion_id=${conexion.id}`)
        .then((res) => res.json().then((data) => ({ res, data })))
        .then(({ res, data }) => {
          if (!res.ok) throw new Error(data.error);
          setMedia(data.media);
          setHistorias(data.historias);
        })
        .catch((err) => setErrorInstagram(err instanceof Error ? err.message : "Error desconocido"))
        .finally(() => setCargandoInstagram(false));
      const promesaTendencia = fetch(`/api/meta/instagram-tendencia?conexion_id=${conexion.id}`)
        .then((res) => res.json().then((data) => ({ res, data })))
        .then(({ res, data }) => {
          if (res.ok) setTendencia(data.tendencia);
        })
        .catch(() => {
          // La tendencia es un extra — si falla no debe tapar el resto del dashboard.
        });
      const promesaDemografia = fetch(`/api/meta/instagram-demografia?conexion_id=${conexion.id}`)
        .then((res) => res.json().then((data) => ({ res, data })))
        .then(({ res, data }) => {
          if (res.ok) setDemografia(data.demografia);
        })
        .catch(() => {
          // Demografía es un extra.
        });
      const promesaNotas = fetch(`/api/meta/publicacion-notas?conexion_id=${conexion.id}`)
        .then((res) => res.json().then((data) => ({ res, data })))
        .then(({ res, data }) => {
          if (res.ok) setNotas(data.notas);
        })
        .catch(() => {
          // Las etiquetas de campaña son un extra.
        });
      await Promise.all([promesaAds, promesaAdsAnterior, promesaIg, promesaTendencia, promesaDemografia, promesaNotas]);
    } else {
      await Promise.all([promesaAds, promesaAdsAnterior]);
    }
  }

  const conectado = searchParams.get("conectado");
  const errorConexion = searchParams.get("error");

  const totalGasto = insights?.reduce((acc, r) => acc + Number(r.spend), 0) ?? 0;
  const totalImpresiones = insights?.reduce((acc, r) => acc + Number(r.impressions), 0) ?? 0;
  const totalAlcanceAds = insights?.reduce((acc, r) => acc + Number(r.reach), 0) ?? 0;
  const cpmPonderado = totalImpresiones ? (totalGasto / totalImpresiones) * 1000 : 0;

  // Ventas que Meta atribuye a la pauta. El ROAS se saca de los totales
  // (valor total / gasto total): promediar el ROAS de cada campaña mentiría.
  const conversionesPorCampana =
    insights?.map((r) => ({ gasto: Number(r.spend) || 0, ...leerConversiones(r) })) ?? [];
  const totalCompras = conversionesPorCampana.reduce((acc, c) => acc + c.compras, 0);
  const totalValorCompras = conversionesPorCampana.reduce((acc, c) => acc + c.valorCompras, 0);
  const totalLeadsYConversaciones = conversionesPorCampana.reduce(
    (acc, c) => acc + c.leads + c.conversaciones,
    0
  );
  const roasTotal = roasDelTotal(conversionesPorCampana);

  const gastoAnterior = insightsAnterior?.reduce((acc, r) => acc + Number(r.spend), 0) ?? 0;
  const impresionesAnterior = insightsAnterior?.reduce((acc, r) => acc + Number(r.impressions), 0) ?? 0;

  // Con hasta 50 publicaciones recientes se puede aproximar el mes anterior
  // sin pedirle otra vez la API — se parte lo que ya se trajo por fecha.
  const hoyTs = Date.now();
  const mediaActual = media?.filter((m) => hoyTs - new Date(m.timestamp).getTime() <= 30 * 86400000) ?? [];
  const mediaAnterior =
    media?.filter((m) => {
      const dias = (hoyTs - new Date(m.timestamp).getTime()) / 86400000;
      return dias > 30 && dias <= 60;
    }) ?? [];

  const totalAlcanceIG = mediaActual.reduce((acc, m) => acc + (m.metricas.reach ?? 0), 0);
  const totalInteraccionesIG = mediaActual.reduce((acc, m) => acc + interacciones(m), 0);
  const totalAlcanceIGAnterior = mediaAnterior.reduce((acc, m) => acc + (m.metricas.reach ?? 0), 0);
  const totalInteraccionesIGAnterior = mediaAnterior.reduce((acc, m) => acc + interacciones(m), 0);

  const mejorPublicacion =
    media && media.length > 0 ? [...media].sort((a, b) => (b.metricas.reach ?? 0) - (a.metricas.reach ?? 0))[0] : null;
  const tasasValidas = media?.map(tasaInteraccion).filter((t): t is number => t !== null) ?? [];
  const tasaPromedio = tasasValidas.length ? tasasValidas.reduce((a, b) => a + b, 0) / tasasValidas.length : null;
  const momentos = media ? mejoresMomentos(media) : [];
  const publicacionesConTasa = media?.filter((m) => tasaInteraccion(m) !== null) ?? [];
  const topPublicaciones = [...publicacionesConTasa].sort(
    (a, b) => (tasaInteraccion(b) ?? 0) - (tasaInteraccion(a) ?? 0)
  );
  const mejores5 = topPublicaciones.slice(0, 5);
  // Solo se muestran las que peor rindieron si hay suficientes publicaciones
  // para que "peor" no sea simplemente repetir las mismas 5 de arriba.
  const peores5 = topPublicaciones.length > 8 ? [...topPublicaciones].reverse().slice(0, 5) : [];
  const porTipo = media ? rendimientoPorTipo(media) : [];
  const porHashtag = media ? rendimientoPorHashtag(media) : [];
  const { positivas: atipicasPositivas, negativas: atipicasNegativas } = media
    ? publicacionesAtipicas(media)
    : { positivas: [], negativas: [] };
  const { racha, diasSinPublicar } = media ? calcularRacha(media) : { racha: 0, diasSinPublicar: 0 };
  const porLongitud = media ? rendimientoPorLongitudCaption(media) : [];
  const interaccionesAds =
    insights?.reduce((acc, r) => acc + (r.actions?.reduce((a, b) => a + Number(b.value), 0) ?? 0), 0) ?? 0;
  const interaccionesCombinadas = interaccionesAds + totalInteraccionesIG;
  const costoPorInteraccion = interaccionesCombinadas > 0 ? totalGasto / interaccionesCombinadas : null;

  // Campañas: agrupa publicaciones que comparten la misma etiqueta manual.
  const campanas = new Map<string, InstagramMedia[]>();
  for (const m of media ?? []) {
    const etiqueta = notas[m.id];
    if (!etiqueta) continue;
    campanas.set(etiqueta, [...(campanas.get(etiqueta) ?? []), m]);
  }
  const rendimientoCampanas = Array.from(campanas.entries())
    .map(([etiqueta, posts]) => {
      const tasas = posts.map(tasaInteraccion).filter((t): t is number => t !== null);
      return {
        etiqueta,
        publicaciones: posts.length,
        alcanceTotal: posts.reduce((a, m) => a + (m.metricas.reach ?? 0), 0),
        tasaPromedio: tasas.length ? tasas.reduce((a, b) => a + b, 0) / tasas.length : 0,
      };
    })
    .sort((a, b) => b.tasaPromedio - a.tasaPromedio);

  // Calendario del mes en curso — un vistazo a qué días sí y qué días no
  // se publicó, para detectar huecos de consistencia.
  const hoyReal = new Date();
  const primerDiaMes = new Date(hoyReal.getFullYear(), hoyReal.getMonth(), 1);
  const diasEnMes = new Date(hoyReal.getFullYear(), hoyReal.getMonth() + 1, 0).getDate();
  const offsetInicial = primerDiaMes.getDay();
  const postsPorDia = new Map<number, InstagramMedia[]>();
  for (const m of media ?? []) {
    const fecha = new Date(m.timestamp);
    if (fecha.getFullYear() === hoyReal.getFullYear() && fecha.getMonth() === hoyReal.getMonth()) {
      const dia = fecha.getDate();
      postsPorDia.set(dia, [...(postsPorDia.get(dia) ?? []), m]);
    }
  }
  const celdasCalendario: (number | null)[] = [
    ...Array(offsetInicial).fill(null),
    ...Array.from({ length: diasEnMes }, (_, i) => i + 1),
  ];

  const tieneAds = Boolean(insights && insights.length > 0);
  const tieneIG = Boolean(seleccionado?.instagram_business_id);

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        title="Métricas por Cliente — Meta Ads"
        subtitle="Conecta la cuenta de anuncios de un cliente y consulta sus campañas sin salir del dashboard."
      />

      {conectado && (
        <p className="text-sm rounded-md border border-border bg-surface p-3 text-accent-bright print:hidden">
          "{conectado}" quedó conectado correctamente.
        </p>
      )}
      {errorConexion && (
        <p className="text-sm rounded-md border border-border bg-surface p-3 text-danger print:hidden">{errorConexion}</p>
      )}

      <div className="glass glass-hover rounded-2xl p-4 flex items-end gap-3 print:hidden">
        <label className="flex flex-col gap-1 text-sm flex-1 max-w-sm">
          Nombre del cliente
          <input
            value={nuevoCliente}
            onChange={(e) => setNuevoCliente(e.target.value)}
            placeholder="Ej. MIA, Expo 2160..."
            className="w-full"
          />
        </label>
        <a
          href={nuevoCliente ? `/api/meta/connect?cliente=${encodeURIComponent(nuevoCliente)}` : "#"}
          aria-disabled={!nuevoCliente}
          className={`text-sm rounded-md px-4 py-2 font-medium ${
            nuevoCliente
              ? "bg-accent text-accent-foreground"
              : "bg-surface-alt text-muted pointer-events-none"
          }`}
        >
          Conectar anuncios
        </a>
        <a
          href={nuevoCliente ? `/api/meta/instagram-connect?cliente=${encodeURIComponent(nuevoCliente)}` : "#"}
          aria-disabled={!nuevoCliente}
          className={`text-sm rounded-md px-4 py-2 font-medium border ${
            nuevoCliente
              ? "border-border hover:bg-surface-alt"
              : "border-border text-muted pointer-events-none opacity-50"
          }`}
        >
          Conectar Instagram
        </a>
      </div>

      <div className="print:hidden">
        <h2 className="text-sm font-semibold text-muted uppercase tracking-wide mb-3">Clientes conectados</h2>
        {errorLista && <p className="text-sm text-danger">{errorLista}</p>}
        {conexiones && conexiones.length === 0 && (
          <p className="text-sm text-muted">Todavía no has conectado ningún cliente.</p>
        )}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {conexiones?.map((c) => (
            <div
              key={c.id}
              className={`relative rounded-lg border p-4 transition ${
                seleccionado?.id === c.id ? "border-accent" : "border-border"
              } bg-surface`}
            >
              <button onClick={() => verMetricas(c)} className="text-left w-full hover:opacity-80">
                <p className="font-medium pr-16">{c.cliente_nombre}</p>
                <p className="text-xs text-muted mt-1">{c.ad_account_id ?? "sin cuenta de anuncios"}</p>
                <p className="text-xs text-muted">
                  {c.instagram_username ? `Instagram: @${c.instagram_username}` : "Instagram no conectado"}
                </p>
              </button>
              <button
                onClick={() => desconectar(c)}
                disabled={desconectando === c.id}
                className="absolute top-3 right-3 text-xs text-muted hover:text-danger disabled:opacity-50"
              >
                {desconectando === c.id ? "..." : "Desconectar"}
              </button>
              {!c.instagram_business_id && (
                <a
                  href={`/api/meta/instagram-connect?cliente=${encodeURIComponent(c.cliente_nombre)}`}
                  className="mt-2 inline-block text-xs rounded-md px-2 py-1 bg-surface-alt hover:bg-accent hover:text-accent-foreground transition"
                >
                  Conectar Instagram
                </a>
              )}
              {gestionaPortales && tokenPara !== c.id && (
                <button
                  type="button"
                  onClick={() => {
                    setTokenPara(c.id);
                    setTokenTexto("");
                    setTokenAviso(null);
                  }}
                  className="mt-2 ml-2 inline-block text-xs rounded-md px-2 py-1 bg-surface-alt hover:bg-accent hover:text-accent-foreground transition"
                >
                  Pegar token de Instagram
                </button>
              )}
              {tokenPara === c.id && (
                <form
                  className="mt-3 flex flex-col gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    guardarToken(c);
                  }}
                >
                  <label className="flex flex-col gap-1 text-xs text-muted">
                    Token de developers.facebook.com (Instagram → Generar tokens)
                    <input
                      type="password"
                      autoComplete="off"
                      spellCheck={false}
                      value={tokenTexto}
                      onChange={(e) => setTokenTexto(e.target.value)}
                      placeholder="IGAA…"
                      className="w-full text-xs"
                    />
                  </label>
                  <div className="flex gap-2">
                    <button
                      type="submit"
                      disabled={tokenGuardando || tokenTexto.trim().length < 40}
                      className="text-xs rounded-md px-3 py-1 bg-accent text-accent-foreground disabled:opacity-50"
                    >
                      {tokenGuardando ? "Revisando…" : "Guardar"}
                    </button>
                    <button type="button" onClick={() => setTokenPara(null)} className="text-xs text-muted hover:text-foreground">
                      Cancelar
                    </button>
                  </div>
                </form>
              )}
              {tokenAviso?.id === c.id && <p className="mt-2 text-xs text-muted" role="status">{tokenAviso.texto}</p>}
            </div>
          ))}
        </div>
      </div>

      {seleccionado && (
        <div className="flex flex-col gap-4 pt-4 border-t border-border print:text-black">
          {/* Encabezado solo visible al imprimir — el sidebar y los botones no salen en el PDF */}
          <div className="hidden print:flex items-center gap-3 pb-4 border-b border-border">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logo.png" alt="Asygnuz" className="h-8 w-auto" />
            <div>
              <p className="font-bold">Reporte de métricas — {seleccionado.cliente_nombre}</p>
              <p className="text-sm text-muted">
                Generado el {new Date().toLocaleDateString("es-CO", { year: "numeric", month: "long", day: "numeric" })}
              </p>
            </div>
          </div>

          <div className="flex items-center justify-between print:hidden">
            <h2 className="text-lg font-semibold">{seleccionado.cliente_nombre} — últimos 30 días</h2>
            <div className="flex items-center gap-2">
              <button
                onClick={() => setVistaCliente((v) => !v)}
                className={`text-sm rounded-md px-3 py-1.5 font-medium border ${
                  vistaCliente ? "bg-accent text-accent-foreground border-accent" : "border-border hover:bg-surface-alt"
                }`}
              >
                {vistaCliente ? "Vista de trabajo" : "Vista para cliente"}
              </button>
              <button
                onClick={() => descargarCSV(seleccionado.cliente_nombre, media, insights, monedaAds)}
                className="text-sm rounded-md border border-border px-3 py-1.5 hover:bg-surface-alt"
              >
                Descargar Excel
              </button>
              {esAdmin && (
                <>
                  <button
                    onClick={() => copiarParaSheets(seleccionado.id, false)}
                    className="text-sm rounded-md border border-border px-3 py-1.5 hover:bg-surface-alt"
                  >
                    {sheetsCopiado ? "¡Copiado!" : "Copiar para Sheets"}
                  </button>
                  <button
                    onClick={() => copiarParaSheets(seleccionado.id, true)}
                    title="Genera un enlace nuevo; el anterior deja de funcionar"
                    className="text-sm rounded-md border border-border px-3 py-1.5 hover:bg-surface-alt"
                  >
                    Rotar enlace
                  </button>
                </>
              )}
              <button
                onClick={() => window.print()}
                className="text-sm rounded-md bg-accent text-accent-foreground px-3 py-1.5 hover:bg-accent-bright"
              >
                Descargar PDF
              </button>
            </div>
          </div>
          <h2 className="hidden print:block text-lg font-semibold">Últimos 30 días</h2>

          {/* Pestañas — no se ven al imprimir, ahí sale todo junto */}
          <div className="flex gap-1 border-b border-border print:hidden">
            {(
              [
                ["resumen", "Resumen"],
                ["anuncios", "Anuncios"],
                ["instagram", "Instagram"],
                ["tendencia", "Tendencia"],
              ] as [Tab, string][]
            ).map(([valor, label]) => (
              <button
                key={valor}
                onClick={() => setTab(valor)}
                className={`text-sm px-3 py-2 border-b-2 -mb-px transition ${
                  tab === valor ? "border-accent text-foreground font-medium" : "border-transparent text-muted hover:text-foreground"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {cargandoInsights && <p className="text-sm text-muted print:hidden">Consultando Meta…</p>}
          {errorInsights &&
            (esErrorDeConexion(errorInsights) ? (
              <AvisoReconectar cliente={seleccionado.cliente_nombre} mensaje={errorInsights} tipo="anuncios" />
            ) : (
              <p className="text-sm text-danger print:hidden">No se pudo leer Meta: {errorInsights}</p>
            ))}

          {/* -------- RESUMEN -------- */}
          <div className={`${tab === "resumen" ? "flex" : "hidden"} print:flex flex-col gap-4`}>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              {tieneAds && (
                <>
                  <KpiCard
                    label="Inversión en anuncios (30d)"
                    value={moneda(String(totalGasto), monedaAds)}
                    delta={
                      pctDelta(totalGasto, gastoAnterior) !== null
                        ? { pct: pctDelta(totalGasto, gastoAnterior)! }
                        : undefined
                    }
                  />
                  <KpiCard
                    label="Impresiones"
                    value={numero(String(totalImpresiones))}
                    delta={
                      pctDelta(totalImpresiones, impresionesAnterior) !== null
                        ? { pct: pctDelta(totalImpresiones, impresionesAnterior)! }
                        : undefined
                    }
                  />
                </>
              )}
              {tieneIG && media && media.length > 0 && (
                <>
                  <KpiCard
                    label="Alcance orgánico (30d)"
                    value={numero(String(totalAlcanceIG))}
                    delta={
                      pctDelta(totalAlcanceIG, totalAlcanceIGAnterior) !== null
                        ? { pct: pctDelta(totalAlcanceIG, totalAlcanceIGAnterior)! }
                        : undefined
                    }
                  />
                  <KpiCard
                    label="Interacciones orgánicas (30d)"
                    value={numero(String(totalInteraccionesIG))}
                    delta={
                      pctDelta(totalInteraccionesIG, totalInteraccionesIGAnterior) !== null
                        ? { pct: pctDelta(totalInteraccionesIG, totalInteraccionesIGAnterior)! }
                        : undefined
                    }
                  />
                </>
              )}
            </div>

            {!tieneAds && !tieneIG && (
              <p className="text-sm text-muted">Conecta anuncios o Instagram para este cliente para ver su resumen.</p>
            )}

            {(costoPorInteraccion !== null || (media && media.length > 0)) && (
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                {costoPorInteraccion !== null && (
                  <KpiCard
                    label="Costo por interacción (anuncios + orgánico)"
                    value={moneda(String(costoPorInteraccion), monedaAds)}
                    hint="Toda la inversión en anuncios sobre el total de interacciones, pagadas y orgánicas."
                  />
                )}
                {media && media.length > 0 && (
                  <KpiCard
                    label="Consistencia"
                    value={racha > 0 ? `🔥 ${racha} día${racha === 1 ? "" : "s"} seguidos` : `⚠️ ${diasSinPublicar} días sin publicar`}
                    accentClassName={
                      racha > 0
                        ? "border-success/40 bg-success/10"
                        : diasSinPublicar >= 3
                          ? "border-danger/40 bg-danger/10"
                          : undefined
                    }
                  />
                )}
              </div>
            )}

            {momentos.length > 0 && (
              <div className="glass glass-hover rounded-2xl p-4">
                <h3 className="text-sm font-semibold text-muted uppercase tracking-wide mb-3">
                  Mejor momento para publicar (según el histórico de esta cuenta)
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                  {momentos.slice(0, 3).map((m, i) => (
                    <div key={`${m.dia}-${m.franja}`} className="rounded-md bg-surface-alt p-3 text-sm">
                      <p className="font-medium">
                        {i === 0 && "🏆 "}
                        {m.dia} — {m.franja}
                      </p>
                      <p className="text-muted text-xs mt-1">
                        {m.promedio.toFixed(1)}% interacción promedio · {m.publicaciones} publicaciones
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {mejores5.length > 0 && (
              <div>
                <h3 className="text-sm font-semibold text-muted uppercase tracking-wide mb-2">
                  Top 5 publicaciones (por tasa de interacción)
                </h3>
                <div className="grid grid-cols-2 md:grid-cols-5 gap-2">
                  {mejores5.map((m) => (
                    <a
                      key={m.id}
                      href={m.permalink}
                      target="_blank"
                      rel="noreferrer"
                      className="glass glass-hover rounded-2xl overflow-hidden text-xs flex flex-col"
                    >
                      {m.imagenUrl && (
                        /* eslint-disable-next-line @next/next/no-img-element */
                        <img src={m.imagenUrl} alt="" className="w-full aspect-square object-cover bg-surface-alt" />
                      )}
                      <div className="p-2">
                        <p className="font-medium">{tasaInteraccion(m)?.toFixed(1)}% interacción</p>
                        <p className="text-muted">
                          {tipoIcono(m)} {tipoLegible(m)} · {fechaCorta(m.timestamp)}
                        </p>
                      </div>
                    </a>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* -------- ANUNCIOS -------- */}
          <div className={`${tab === "anuncios" ? "flex" : "hidden"} print:flex flex-col gap-4`}>
            {insights && insights.length === 0 && (
              <p className="text-sm text-muted">Sin campañas con actividad en este período.</p>
            )}
            {insights && insights.length > 0 && (
              <>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                  <KpiCard
                    label="Inversión (30d)"
                    value={moneda(String(totalGasto), monedaAds)}
                    delta={
                      pctDelta(totalGasto, gastoAnterior) !== null
                        ? { pct: pctDelta(totalGasto, gastoAnterior)! }
                        : undefined
                    }
                  />
                  <KpiCard label="Impresiones" value={numero(String(totalImpresiones))} />
                  <KpiCard label="Alcance" value={numero(String(totalAlcanceAds))} />
                  <KpiCard label="CPM ponderado" value={moneda(String(cpmPonderado), monedaAds)} />
                </div>

                <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                  <KpiCard
                    label="ROAS (atribuido por Meta)"
                    value={totalCompras > 0 ? formatoRoas(roasTotal) : "—"}
                    hint={
                      totalCompras > 0
                        ? `${moneda(String(totalValorCompras), monedaAds)} vendidos por cada ${moneda(String(totalGasto), monedaAds)} invertidos`
                        : "Meta no tiene ventas atribuidas en el periodo. Mira la guía de abajo."
                    }
                  />
                  <KpiCard label="Compras atribuidas" value={numero(String(totalCompras))} />
                  <KpiCard
                    label="Valor de las compras"
                    value={totalCompras > 0 ? moneda(String(totalValorCompras), monedaAds) : "—"}
                  />
                  <KpiCard label="Leads y conversaciones" value={numero(String(totalLeadsYConversaciones))} />
                </div>

                {totalCompras === 0 && (
                  <div className="glass rounded-2xl p-4 text-sm flex flex-col gap-1.5">
                    <p className="font-semibold">¿Por qué no aparece ROAS?</p>
                    <p className="text-muted">
                      Meta solo calcula ROAS cuando recibe compras <strong>con valor</strong> y las puede atar a un
                      anuncio. Si la tienda está bien conectada y aun así sale vacío, casi siempre es una de estas:
                    </p>
                    <ul className="text-muted list-disc pl-5 flex flex-col gap-0.5">
                      <li>No ha habido ventas que vengan de un clic en un anuncio dentro de los 7 días anteriores.</li>
                      <li>Quien compró rechazó las cookies: el píxel no carga y Meta no sabe de qué anuncio vino.</li>
                      <li>La campaña no tiene el píxel de la tienda en «Seguimiento» (anuncio) o en la conversión (conjunto).</li>
                      <li>La API de Conversiones no tiene el token puesto en la tienda (Admin → Integraciones).</li>
                    </ul>
                    <p className="text-muted">
                      El ROAS real, contado con los pedidos pagados de la tienda, está en la tienda: Admin → Analítica.
                    </p>
                  </div>
                )}

                <div className="overflow-x-auto glass rounded-2xl">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-left text-xs uppercase tracking-wide text-muted border-b border-border">
                        <th className="p-3">Campaña</th>
                        <th className="p-3 text-right">Gasto ({monedaAds})</th>
                        <th className="p-3 text-right">Impresiones</th>
                        <th className="p-3 text-right">Alcance</th>
                        <th className="p-3 text-right">CPC ({monedaAds})</th>
                        <th className="p-3 text-right">CPM ({monedaAds})</th>
                        <th className="p-3 text-right">CTR</th>
                        <th className="p-3 text-right">Compras</th>
                        <th className="p-3 text-right">Valor ({monedaAds})</th>
                        <th className="p-3 text-right">ROAS</th>
                        <th className="p-3 text-right">Leads / Conv.</th>
                      </tr>
                    </thead>
                    <tbody>
                      {insights.map((r, i) => {
                        // Antes la columna mostraba la acción con el número más
                        // alto (casi siempre reproducciones o interacciones). Ahora
                        // solo lo que vale: ventas, su valor y el retorno.
                        const c = leerConversiones(r);
                        return (
                          <tr key={i} className="border-b border-border last:border-0">
                            <td className="p-3">{r.campaign_name}</td>
                            <td className="p-3 text-right">{moneda(r.spend, monedaAds)}</td>
                            <td className="p-3 text-right">{numero(r.impressions)}</td>
                            <td className="p-3 text-right">{numero(r.reach)}</td>
                            <td className="p-3 text-right">{moneda(r.cpc, monedaAds)}</td>
                            <td className="p-3 text-right">{moneda(r.cpm, monedaAds)}</td>
                            <td className="p-3 text-right">{Number(r.ctr).toFixed(2)}%</td>
                            <td className="p-3 text-right">{c.compras > 0 ? numero(String(c.compras)) : "—"}</td>
                            <td className="p-3 text-right">
                              {c.valorCompras > 0 ? moneda(String(c.valorCompras), monedaAds) : "—"}
                            </td>
                            <td className="p-3 text-right font-semibold">
                              {c.compras > 0 ? formatoRoas(c.roas) : "—"}
                            </td>
                            <td className="p-3 text-right">
                              {c.leads + c.conversaciones > 0 ? numero(String(c.leads + c.conversaciones)) : "—"}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            )}

            {errorFacebook &&
              (esErrorDeConexion(errorFacebook) ? (
                <AvisoReconectar cliente={seleccionado.cliente_nombre} mensaje={errorFacebook} tipo="anuncios" />
              ) : (
                <p className="text-sm text-danger">No se pudo leer Facebook: {errorFacebook}</p>
              ))}

            {postsFacebook && postsFacebook.length > 0 && (
              <div className="pt-4 border-t border-border">
                <h3 className="text-sm font-semibold text-muted uppercase tracking-wide mb-3">
                  Página de Facebook — contenido orgánico
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                  {postsFacebook.map((p) => (
                    <a
                      key={p.id}
                      href={p.permalink}
                      target="_blank"
                      rel="noreferrer"
                      className="glass glass-hover rounded-2xl overflow-hidden text-xs flex flex-col"
                    >
                      {p.imagenUrl && (
                        /* eslint-disable-next-line @next/next/no-img-element */
                        <img src={p.imagenUrl} alt="" className="w-full aspect-video object-cover bg-surface-alt" />
                      )}
                      <div className="p-3 flex flex-col gap-1">
                        <p className="text-muted">{fechaCorta(p.createdTime)}</p>
                        {p.message && <p className="line-clamp-2">{p.message}</p>}
                        <p className="text-muted mt-1">
                          👍 {numeroOMenos(p.metricas.post_reactions_by_type_total)} · 🖱️{" "}
                          {numeroOMenos(p.metricas.post_clicks)} · ▶️ {numeroOMenos(p.metricas.post_video_views)}
                        </p>
                      </div>
                    </a>
                  ))}
                </div>
              </div>
            )}
            {postsFacebook && postsFacebook.length === 0 && (
              <p className="text-sm text-muted">Sin publicaciones recientes en la Página de Facebook.</p>
            )}
          </div>

          {/* -------- INSTAGRAM -------- */}
          {tieneIG && (
            <div className={`${tab === "instagram" ? "flex" : "hidden"} print:flex flex-col gap-4`}>
              {cargandoInstagram && <p className="text-sm text-muted print:hidden">Consultando Instagram…</p>}
              {errorInstagram &&
                (esErrorDeConexion(errorInstagram) ? (
                  <AvisoReconectar cliente={seleccionado.cliente_nombre} mensaje={errorInstagram} tipo="instagram" />
                ) : (
                  <p className="text-sm text-danger print:hidden">No se pudo leer Instagram: {errorInstagram}</p>
                ))}

              {media && media.length > 0 && (
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                  <KpiCard label={`Publicaciones (últimas ${media.length})`} value={String(media.length)} />
                  <KpiCard
                    label="Alcance total"
                    value={numero(String(totalAlcanceIG))}
                    delta={
                      pctDelta(totalAlcanceIG, totalAlcanceIGAnterior) !== null
                        ? { pct: pctDelta(totalAlcanceIG, totalAlcanceIGAnterior)! }
                        : undefined
                    }
                  />
                  <KpiCard
                    label="Tasa de interacción promedio"
                    value={tasaPromedio !== null ? `${tasaPromedio.toFixed(1)}%` : "—"}
                  />
                  <KpiCard
                    label="Mejor publicación (alcance)"
                    value={mejorPublicacion ? numeroOMenos(mejorPublicacion.metricas.reach) : "—"}
                  />
                </div>
              )}

              {porTipo.length > 1 && (
                <div className="glass glass-hover rounded-2xl p-4">
                  <h3 className="text-sm font-semibold text-muted uppercase tracking-wide mb-3">
                    Rendimiento por tipo de contenido
                  </h3>
                  <ResponsiveContainer width="100%" height={180} className="print:hidden">
                    <BarChart data={porTipo}>
                      <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                      <XAxis
                        dataKey="tipo"
                        tick={{ fontSize: 11 }}
                        stroke="var(--muted)"
                        tickFormatter={(v) => `${TIPO_ICONO[v] ?? ""} ${v}`}
                      />
                      <YAxis tick={{ fontSize: 11 }} stroke="var(--muted)" unit="%" />
                      <Tooltip
                        formatter={(v) => `${Number(v).toFixed(1)}%`}
                        contentStyle={{ background: "var(--surface)", border: "1px solid var(--border)", fontSize: 12 }}
                      />
                      <Bar dataKey="tasaPromedio" name="Interacción promedio" fill="var(--accent-bright)" radius={[4, 4, 0, 0]} animationDuration={1400} animationEasing="ease-out" />
                    </BarChart>
                  </ResponsiveContainer>
                  <div className="overflow-x-auto mt-2">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="text-left text-xs uppercase tracking-wide text-muted border-b border-border">
                          <th className="p-2">Tipo</th>
                          <th className="p-2 text-right">Publicaciones</th>
                          <th className="p-2 text-right">Alcance promedio</th>
                          <th className="p-2 text-right">Interacción promedio</th>
                        </tr>
                      </thead>
                      <tbody>
                        {porTipo.map((t, i) => (
                          <tr key={t.tipo} className="border-b border-border last:border-0">
                            <td className="p-2 font-medium">
                              {i === 0 && "🏆 "}
                              {TIPO_ICONO[t.tipo] ?? ""} {t.tipo}
                            </td>
                            <td className="p-2 text-right">{t.publicaciones}</td>
                            <td className="p-2 text-right">{numero(String(Math.round(t.alcancePromedio)))}</td>
                            <td className="p-2 text-right">{t.tasaPromedio.toFixed(1)}%</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <p className="text-xs text-muted mt-2">
                    Esto te dice qué formato conviene usar más — no solo cuál publicación individual funcionó mejor.
                  </p>
                </div>
              )}

              {mejores5.length > 0 && (
                <div>
                  <h3 className="text-sm font-semibold text-muted uppercase tracking-wide mb-2">
                    Top 5 publicaciones (por tasa de interacción)
                  </h3>
                  <div className="grid grid-cols-2 md:grid-cols-5 gap-2">
                    {mejores5.map((m) => (
                      <a
                        key={m.id}
                        href={m.permalink}
                        target="_blank"
                        rel="noreferrer"
                        className="glass glass-hover rounded-2xl overflow-hidden text-xs flex flex-col"
                      >
                        {m.imagenUrl && (
                          /* eslint-disable-next-line @next/next/no-img-element */
                          <img src={m.imagenUrl} alt="" className="w-full aspect-square object-cover bg-surface-alt" />
                        )}
                        <div className="p-2">
                          <p className="font-medium">{tasaInteraccion(m)?.toFixed(1)}% interacción</p>
                          <p className="text-muted">
                            {tipoIcono(m)} {tipoLegible(m)} · {fechaCorta(m.timestamp)}
                          </p>
                        </div>
                      </a>
                    ))}
                  </div>
                </div>
              )}

              {peores5.length > 0 && (
                <div>
                  <h3 className="text-sm font-semibold text-muted uppercase tracking-wide mb-2">Lo que menos funcionó</h3>
                  <div className="grid grid-cols-2 md:grid-cols-5 gap-2">
                    {peores5.map((m) => (
                      <a
                        key={m.id}
                        href={m.permalink}
                        target="_blank"
                        rel="noreferrer"
                        className="glass glass-hover rounded-2xl overflow-hidden text-xs flex flex-col opacity-80"
                      >
                        {m.imagenUrl && (
                          /* eslint-disable-next-line @next/next/no-img-element */
                          <img src={m.imagenUrl} alt="" className="w-full aspect-square object-cover bg-surface-alt" />
                        )}
                        <div className="p-2">
                          <p className="font-medium">{tasaInteraccion(m)?.toFixed(1)}% interacción</p>
                          <p className="text-muted">
                            {tipoIcono(m)} {tipoLegible(m)} · {fechaCorta(m.timestamp)}
                          </p>
                        </div>
                      </a>
                    ))}
                  </div>
                </div>
              )}

              {(atipicasPositivas.length > 0 || atipicasNegativas.length > 0) && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {atipicasPositivas.length > 0 && (
                    <div className="rounded-lg border border-success/40 bg-success/10 p-4">
                      <h3 className="text-sm font-semibold uppercase tracking-wide mb-2">
                        🚀 Se dispararon vs. el promedio
                      </h3>
                      <ul className="text-sm flex flex-col gap-1">
                        {atipicasPositivas.map((m) => (
                          <li key={m.id}>
                            <a href={m.permalink} target="_blank" rel="noreferrer" className="hover:underline">
                              {tipoIcono(m)} {tasaInteraccion(m)?.toFixed(1)}% interacción · {fechaCorta(m.timestamp)}
                            </a>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {atipicasNegativas.length > 0 && (
                    <div className="rounded-lg border border-danger/40 bg-danger/10 p-4">
                      <h3 className="text-sm font-semibold uppercase tracking-wide mb-2">
                        📉 Se hundieron vs. el promedio
                      </h3>
                      <ul className="text-sm flex flex-col gap-1">
                        {atipicasNegativas.map((m) => (
                          <li key={m.id}>
                            <a href={m.permalink} target="_blank" rel="noreferrer" className="hover:underline">
                              {tipoIcono(m)} {tasaInteraccion(m)?.toFixed(1)}% interacción · {fechaCorta(m.timestamp)}
                            </a>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              {demografia && (demografia.edadGenero || demografia.ciudad || demografia.pais) && (
                <div className="glass glass-hover rounded-2xl p-4">
                  <h3 className="text-sm font-semibold text-muted uppercase tracking-wide mb-3">Audiencia</h3>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-sm">
                    {demografia.edadGenero && (
                      <div>
                        <p className="text-xs text-muted uppercase tracking-wide mb-1">Edad y género</p>
                        {demografia.edadGenero.slice(0, 5).map((d, i) => (
                          <p key={i}>
                            {d.dimension.join(" · ")}: <span className="font-medium">{numero(String(d.valor))}</span>
                          </p>
                        ))}
                      </div>
                    )}
                    {demografia.ciudad && (
                      <div>
                        <p className="text-xs text-muted uppercase tracking-wide mb-1">Top ciudades</p>
                        {demografia.ciudad.slice(0, 5).map((d, i) => (
                          <p key={i}>
                            {d.dimension.join(" · ")}: <span className="font-medium">{numero(String(d.valor))}</span>
                          </p>
                        ))}
                      </div>
                    )}
                    {demografia.pais && (
                      <div>
                        <p className="text-xs text-muted uppercase tracking-wide mb-1">Top países</p>
                        {demografia.pais.slice(0, 5).map((d, i) => (
                          <p key={i}>
                            {d.dimension.join(" · ")}: <span className="font-medium">{numero(String(d.valor))}</span>
                          </p>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
              {demografia && !demografia.edadGenero && !demografia.ciudad && !demografia.pais && (
                <p className="text-xs text-muted">
                  Meta todavía no muestra demografía de audiencia para esta cuenta — exige un mínimo de audiencia
                  (~100 personas) por desglose. No es un error, es una cuenta chica todavía.
                </p>
              )}

              {porHashtag.length > 0 && (
                <div className="glass glass-hover rounded-2xl p-4">
                  <h3 className="text-sm font-semibold text-muted uppercase tracking-wide mb-3">
                    Hashtags que mejor le funcionan a esta cuenta
                  </h3>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="text-left text-xs uppercase tracking-wide text-muted border-b border-border">
                          <th className="p-2">Hashtag</th>
                          <th className="p-2 text-right">Usos</th>
                          <th className="p-2 text-right">Alcance promedio</th>
                          <th className="p-2 text-right">Interacción promedio</th>
                        </tr>
                      </thead>
                      <tbody>
                        {porHashtag.slice(0, 10).map((h, i) => (
                          <tr key={h.hashtag} className="border-b border-border last:border-0">
                            <td className="p-2 font-medium">
                              {i === 0 && "🏆 "}
                              {h.hashtag}
                            </td>
                            <td className="p-2 text-right">{h.usos}</td>
                            <td className="p-2 text-right">{numero(String(Math.round(h.alcancePromedio)))}</td>
                            <td className="p-2 text-right">{h.tasaPromedio.toFixed(1)}%</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {porLongitud.length > 1 && (
                <div className="glass glass-hover rounded-2xl p-4">
                  <h3 className="text-sm font-semibold text-muted uppercase tracking-wide mb-3">
                    Captions cortos vs. largos
                  </h3>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                    {porLongitud.map((b) => (
                      <div key={b.bucket} className="rounded-md bg-surface-alt p-3 text-sm">
                        <p className="font-medium">{b.bucket}</p>
                        <p className="text-muted text-xs mt-1">
                          {b.tasaPromedio.toFixed(1)}% interacción promedio · {b.publicaciones} publicaciones
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {rendimientoCampanas.length > 0 && (
                <div className="glass glass-hover rounded-2xl p-4">
                  <h3 className="text-sm font-semibold text-muted uppercase tracking-wide mb-3">Rendimiento por campaña</h3>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="text-left text-xs uppercase tracking-wide text-muted border-b border-border">
                          <th className="p-2">Campaña</th>
                          <th className="p-2 text-right">Publicaciones</th>
                          <th className="p-2 text-right">Alcance total</th>
                          <th className="p-2 text-right">Interacción promedio</th>
                        </tr>
                      </thead>
                      <tbody>
                        {rendimientoCampanas.map((c) => (
                          <tr key={c.etiqueta} className="border-b border-border last:border-0">
                            <td className="p-2 font-medium">{c.etiqueta}</td>
                            <td className="p-2 text-right">{c.publicaciones}</td>
                            <td className="p-2 text-right">{numero(String(c.alcanceTotal))}</td>
                            <td className="p-2 text-right">{c.tasaPromedio.toFixed(1)}%</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <p className="text-xs text-muted mt-2">
                    Etiqueta publicaciones desde la tabla de abajo (columna "Campaña") para que aparezcan agrupadas aquí.
                  </p>
                </div>
              )}

              {celdasCalendario.length > 0 && (
                <div className="glass glass-hover rounded-2xl p-4 print:hidden">
                  <h3 className="text-sm font-semibold text-muted uppercase tracking-wide mb-3">
                    Calendario de {hoyReal.toLocaleDateString("es-CO", { month: "long", year: "numeric" })}
                  </h3>
                  <div className="grid grid-cols-7 gap-1 text-center text-xs text-muted mb-1">
                    {["D", "L", "M", "M", "J", "V", "S"].map((d, i) => (
                      <span key={i}>{d}</span>
                    ))}
                  </div>
                  <div className="grid grid-cols-7 gap-1">
                    {celdasCalendario.map((dia, i) => {
                      if (dia === null) return <span key={i} />;
                      const posts = postsPorDia.get(dia) ?? [];
                      const esFuturo = dia > hoyReal.getDate();
                      const sinPublicar = posts.length === 0 && !esFuturo;
                      return (
                        <div
                          key={i}
                          className={`aspect-square rounded-md border overflow-hidden relative flex items-center justify-center text-xs ${
                            sinPublicar ? "border-danger/40 bg-danger/5" : "border-border bg-surface-alt"
                          } ${esFuturo ? "opacity-40" : ""}`}
                          title={posts.length ? `${posts.length} publicación(es)` : undefined}
                        >
                          {posts[0]?.imagenUrl ? (
                            /* eslint-disable-next-line @next/next/no-img-element */
                            <img src={posts[0].imagenUrl} alt="" className="absolute inset-0 w-full h-full object-cover" />
                          ) : (
                            <span className={sinPublicar ? "text-danger" : "text-muted"}>{dia}</span>
                          )}
                          {posts.length > 0 && (
                            <span className="absolute bottom-0.5 right-0.5 bg-surface/90 rounded px-1 text-[10px] font-medium">
                              {dia}
                            </span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                  <p className="text-xs text-muted mt-2">Los días marcados en rojo son días ya pasados sin ninguna publicación.</p>
                </div>
              )}

              {historias && historias.length > 0 && (
                <div>
                  <h3 className="text-sm font-semibold text-muted uppercase tracking-wide mb-2">
                    Historias activas ahora ({historias.length})
                  </h3>
                  <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-2">
                    {historias.map((h) => (
                      <a
                        key={h.id}
                        href={h.permalink}
                        target="_blank"
                        rel="noreferrer"
                        className="glass glass-hover rounded-2xl overflow-hidden text-xs flex flex-col"
                      >
                        {h.imagenUrl && (
                          /* eslint-disable-next-line @next/next/no-img-element */
                          <img src={h.imagenUrl} alt="" className="w-full aspect-[9/16] object-cover bg-surface-alt" />
                        )}
                        <div className="p-2">
                          <p className="font-medium">Alcance: {numeroOMenos(h.metricas.reach)}</p>
                          <p className="text-muted">Respuestas: {numeroOMenos(h.metricas.replies)}</p>
                          <p className="text-muted">Navegación: {numeroOMenos(h.metricas.navigation)}</p>
                        </div>
                      </a>
                    ))}
                  </div>
                  <p className="text-xs text-muted mt-1">
                    Solo se pueden leer las historias mientras siguen activas (24h) — Meta no expone historial de historias vencidas.
                  </p>
                </div>
              )}

              {media && media.length === 0 && (
                <p className="text-sm text-muted">Sin publicaciones recientes en esta cuenta.</p>
              )}

              {!vistaCliente && media && media.length > 0 && (
                <div className="overflow-x-auto glass rounded-2xl">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-left text-xs uppercase tracking-wide text-muted border-b border-border">
                        <th className="p-3">Publicación</th>
                        <th className="p-3">Tipo</th>
                        <th className="p-3">Fecha</th>
                        <th className="p-3 text-right">Alcance</th>
                        <th className="p-3 text-right">Interacción</th>
                        <th className="p-3 text-right">Likes</th>
                        <th className="p-3 text-right">Comentarios</th>
                        <th className="p-3 text-right">Compartidos</th>
                        <th className="p-3 text-right">Guardados</th>
                        <th className="p-3 text-right">Reproducciones</th>
                        <th className="p-3 text-right">Tiempo viendo</th>
                        <th className="p-3 text-right">% Omisión</th>
                        <th className="p-3 print:hidden">Campaña</th>
                      </tr>
                    </thead>
                    <tbody>
                      {media.map((m) => (
                        <tr
                          key={m.id}
                          className={`border-b border-border last:border-0 ${
                            mejorPublicacion?.id === m.id ? "bg-surface-alt" : ""
                          }`}
                        >
                          <td className="p-3">
                            <a href={m.permalink} target="_blank" rel="noreferrer" className="flex items-center gap-3 hover:underline">
                              {m.imagenUrl ? (
                                /* eslint-disable-next-line @next/next/no-img-element */
                                <img
                                  src={m.imagenUrl}
                                  alt=""
                                  className="w-10 h-10 rounded object-cover shrink-0 bg-surface-alt"
                                />
                              ) : (
                                <span className="w-10 h-10 rounded shrink-0 bg-surface-alt" />
                              )}
                              <span className="max-w-xs truncate">
                                {mejorPublicacion?.id === m.id && "⭐ "}
                                {m.caption ? m.caption.slice(0, 60) : "(sin texto)"}
                              </span>
                            </a>
                          </td>
                          <td className="p-3">
                            <span className="text-xs rounded-full bg-surface-alt px-2 py-0.5">
                              {tipoIcono(m)} {tipoLegible(m)}
                            </span>
                          </td>
                          <td className="p-3 text-muted">{fechaCorta(m.timestamp)}</td>
                          <td className="p-3 text-right">{numeroOMenos(m.metricas.reach)}</td>
                          <td className="p-3 text-right">
                            {(() => {
                              const t = tasaInteraccion(m);
                              return t !== null ? `${t.toFixed(1)}%` : "—";
                            })()}
                          </td>
                          <td className="p-3 text-right">{numeroOMenos(m.metricas.likes)}</td>
                          <td className="p-3 text-right">{numeroOMenos(m.metricas.comments)}</td>
                          <td className="p-3 text-right">{numeroOMenos(m.metricas.shares)}</td>
                          <td className="p-3 text-right">{numeroOMenos(m.metricas.saved)}</td>
                          <td className="p-3 text-right">{numeroOMenos(m.metricas.views)}</td>
                          <td className="p-3 text-right">{tiempoVistoOMenos(m.metricas.ig_reels_avg_watch_time)}</td>
                          <td className="p-3 text-right">
                            {m.metricas.reels_skip_rate !== undefined ? `${m.metricas.reels_skip_rate.toFixed(0)}%` : "—"}
                          </td>
                          <td className="p-3 print:hidden">
                            <input
                              defaultValue={notas[m.id] ?? ""}
                              placeholder="Sin etiquetar"
                              onBlur={(e) => {
                                if (e.target.value !== (notas[m.id] ?? "")) guardarNota(m.id, e.target.value);
                              }}
                              disabled={guardandoNota === m.id}
                              className="w-32 text-xs"
                            />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* -------- TENDENCIA -------- */}
          {tieneIG && tendencia && Object.keys(tendencia).length > 0 && (
            <div className={`${tab === "tendencia" ? "grid" : "hidden"} print:grid grid-cols-1 md:grid-cols-2 gap-4`}>
              {Object.entries(tendencia).map(([metric, puntos]) => (
                <div key={metric} className="glass glass-hover rounded-2xl p-4">
                  <h3 className="text-sm font-semibold text-muted uppercase tracking-wide mb-3">
                    {TIPO_METRIC_LABEL[metric] ?? metric} — últimos 30 días
                  </h3>
                  <ResponsiveContainer width="100%" height={200}>
                    <LineChart data={puntos.map((p) => ({ ...p, fecha: fechaCorta(p.fecha) }))}>
                      <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                      <XAxis dataKey="fecha" tick={{ fontSize: 11 }} stroke="var(--muted)" />
                      <YAxis tick={{ fontSize: 11 }} stroke="var(--muted)" />
                      <Tooltip
                        contentStyle={{ background: "var(--surface)", border: "1px solid var(--border)", fontSize: 12 }}
                      />
                      <Line type="monotone" dataKey="valor" stroke="var(--accent-bright)" strokeWidth={2} dot={false} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
