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
  ESTADO_LABEL as ESTADO_CONTENIDO_LABEL,
  ESTADO_COLOR as ESTADO_CONTENIDO_COLOR,
} from "@/components/portal/TarjetaSeccion";
import { FORMATOS, diaCorto, fechaCorta, horaCorta } from "@/components/portal/parrilla/tipos";
import { MediaPieza, type Lamina } from "@/components/portal/MediaPieza";
import { useFirmasVigentes } from "@/lib/portal/useFirmasVigentes";
import { FUENTE_DISPLAY } from "@/lib/portal/fuente";
import { ESTADOS_PIEZA, FASES_PIEZA } from "@/lib/portal/schemas";
import {
  MAXIMO_LAMINAS,
  TAMANO_MAXIMO_PIEZA,
  linkSegunFormato,
  rutasDePieza,
  tipoDeRuta,
  type LinksDrive,
} from "@/lib/portal/piezasArchivos";
import { createClient } from "@/lib/supabase/client";

type EstadoPieza = (typeof ESTADOS_PIEZA)[number];
type FasePieza = (typeof FASES_PIEZA)[number];

type Cliente = { id: string; nombre: string; slug: string };
type Pieza = {
  id: string;
  fase: FasePieza;
  entrega: string;
  titulo: string;
  tipo: "imagen" | "video" | "carrusel";
  storage_path: string;
  // Láminas 2..N de un carrusel (la portada es storage_path).
  extras?: string[] | null;
  // Dónde está en Drive, por formato ("9x16", "4x5").
  links_drive?: LinksDrive | null;
  // Cuándo salió de la pantalla de aprobación (ya pasó a la parrilla).
  archivada_en?: string | null;
  formato: string | null;
  nota: string | null;
  estado: EstadoPieza;
  destinos: string[] | null;
  comentario_cliente: string | null;
  decidido_en: string | null;
};

// Una fila de la parrilla que salió de esta pieza.
type EntradaParrilla = {
  id: string;
  fecha_publicacion: string | null;
  hora: string | null;
  tipo: string | null;
  estado: string;
};

// Lo que se llena al pasar una pieza aprobada a la parrilla.
// "quitar": al agregarla, sacarla de la pantalla de aprobación.
type FormParrilla = { fecha: string; hora: string; tipo: string; linkDrive: string; quitar: boolean };

// Para qué la aprobó el cliente → formato de la parrilla (mismo criterio que
// la ruta .../piezas/[id]/parrilla).
const FORMATO_POR_DESTINO: Record<string, string> = { historia: "Historia", feed: "Post", pauta: "Anuncio" };
const DESTINO_POR_FASE: Record<string, string> = { historias: "historia", fee: "feed", pauta: "pauta" };

// Mañana en la hora de Colombia, como AAAA-MM-DD: la fecha que más se usa.
function mananaISO() {
  const d = new Date(Date.now() + 24 * 3600 * 1000);
  return d.toLocaleDateString("en-CA", { timeZone: "America/Bogota" });
}

// Un archivo elegido que todavía no se sube: acá recibe su título y su
// comentario antes de que lo vea el cliente.
type PorSubir = {
  clave: string;
  archivo: File;
  titulo: string;
  nota: string;
  // URL local del navegador para la miniatura (URL.createObjectURL).
  vista: string;
};

// Los archivos suben directo a Storage con URL firmada (no pasan por Vercel,
// que corta en 4,5 MB), así que el límite es el de Supabase: 50 MB.
const MAXIMO_POR_ARCHIVO = TAMANO_MAXIMO_PIEZA;

function megas(bytes: number) {
  return (bytes / 1_000_000).toLocaleString("es-CO", { maximumFractionDigits: 1 });
}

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
  // Todas las láminas firmadas de cada pieza, en orden (carruseles).
  const [laminas, setLaminas] = useState<Record<string, string[]>>({});
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<string | null>(null);
  const [subiendo, setSubiendo] = useState(false);

  const [fase, setFase] = useState<FasePieza>("historias");
  const [entrega, setEntrega] = useState("");
  const [formato, setFormato] = useState("");
  const inputArchivos = useRef<HTMLInputElement>(null);

  const [porSubir, setPorSubir] = useState<PorSubir[]>([]);
  // Carrusel: toda la tanda es una sola pieza, con un título y un comentario.
  const [comoCarrusel, setComoCarrusel] = useState(false);
  const [tituloCarrusel, setTituloCarrusel] = useState("");
  const [notaCarrusel, setNotaCarrusel] = useState("");
  const [progreso, setProgreso] = useState<string | null>(null);
  // Comentarios que se están editando en piezas ya subidas (id → borrador).
  const [notasEditando, setNotasEditando] = useState<Record<string, string>>({});
  // Parrilla: en qué días ya está cada pieza, y los formularios abiertos.
  const [parrilla, setParrilla] = useState<Record<string, EntradaParrilla[]>>({});
  const [parrillaActiva, setParrillaActiva] = useState(true);
  const [agregando, setAgregando] = useState<Record<string, FormParrilla>>({});
  const [guardandoParrilla, setGuardandoParrilla] = useState<string | null>(null);
  // false: piezas en aprobación; true: las que ya salieron (en la parrilla).
  const [verArchivadas, setVerArchivadas] = useState(false);
  // Links de Drive que se están editando (id → borrador por formato).
  const [linksEditando, setLinksEditando] = useState<Record<string, { "9x16": string; "4x5": string }>>({});

  // Las miniaturas de la tanda ocupan memoria del navegador hasta que se
  // liberan: al subirlas, al quitarlas o al salir de la página.
  const porSubirRef = useRef<PorSubir[]>([]);
  useEffect(() => {
    porSubirRef.current = porSubir;
  }, [porSubir]);
  useEffect(() => () => porSubirRef.current.forEach((p) => URL.revokeObjectURL(p.vista)), []);

  // Las URL firmadas vencen en 1 hora: se renuevan al volver a la pestaña o
  // cuando un archivo no carga. Solo URLs: no pisa lo que se esté editando.
  const { marcarFirmado, alFallarArchivo } = useFirmasVigentes(async () => {
    const lista = await api(`/api/portal-admin/clientes/${tenantId}/piezas`);
    setUrls(lista.urls);
    setLaminas(lista.laminas ?? {});
  });

  async function cargar() {
    try {
      const [ficha, lista] = await Promise.all([
        api(`/api/portal-admin/clientes/${tenantId}`),
        api(`/api/portal-admin/clientes/${tenantId}/piezas`),
      ]);
      setCliente(ficha.cliente);
      setPiezas(lista.piezas);
      setUrls(lista.urls);
      setLaminas(lista.laminas ?? {});
      marcarFirmado();
      setParrilla(lista.parrilla ?? {});
      setParrillaActiva(lista.parrillaActiva !== false);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Error cargando.");
    }
    setLoading(false);
  }

  useEffect(() => {
    cargar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenantId]);

  // Elegir archivos ya no sube nada: los deja en la tanda para ponerles título
  // y comentario. Se pueden ir sumando archivos de varias carpetas.
  function agregarArchivos(archivos: FileList) {
    const nuevos = Array.from(archivos).map((archivo) => ({
      clave: crypto.randomUUID(),
      archivo,
      // El nombre del archivo, sin extensión, es el título por defecto.
      titulo: archivo.name.replace(/\.[^.]+$/, "").slice(0, 160),
      nota: "",
      vista: URL.createObjectURL(archivo),
    }));
    setPorSubir((prev) => [...prev, ...nuevos]);
    // El título del carrusel arranca con el nombre de la primera lámina.
    if (!tituloCarrusel.trim() && nuevos.length) setTituloCarrusel(nuevos[0].titulo);
    if (inputArchivos.current) inputArchivos.current.value = "";
  }

  // En un carrusel el orden importa: la primera lámina es la portada.
  function moverEnTanda(clave: string, paso: -1 | 1) {
    setPorSubir((prev) => {
      const i = prev.findIndex((p) => p.clave === clave);
      const j = i + paso;
      if (i < 0 || j < 0 || j >= prev.length) return prev;
      const copia = [...prev];
      [copia[i], copia[j]] = [copia[j], copia[i]];
      return copia;
    });
  }

  // Sube los archivos directo a Storage con URL firmada (no pasan por Vercel)
  // y devuelve sus rutas, en el mismo orden.
  async function subirArchivos(archivos: File[]): Promise<string[]> {
    const { subidas } = (await api(`/api/portal-admin/clientes/${tenantId}/piezas/subida`, {
      method: "POST",
      body: JSON.stringify({ archivos: archivos.map((a) => ({ tipo: a.type, tamano: a.size })) }),
    })) as { subidas: { ruta: string; token: string }[] };
    const supabase = createClient();
    for (let k = 0; k < archivos.length; k++) {
      const { error } = await supabase.storage
        .from("portal-archivos")
        .uploadToSignedUrl(subidas[k].ruta, subidas[k].token, archivos[k], { contentType: archivos[k].type });
      if (error) throw new Error(error.message);
    }
    return subidas.map((s) => s.ruta);
  }

  async function registrar(rutas: string[], titulo: string, nota: string): Promise<Pieza> {
    const data = await api(`/api/portal-admin/clientes/${tenantId}/piezas`, {
      method: "POST",
      body: JSON.stringify({
        fase,
        entrega: entrega.trim(),
        titulo: titulo.trim().slice(0, 160),
        formato: formato.trim() || undefined,
        nota: nota.trim() || undefined,
        rutas,
      }),
    });
    return data.pieza;
  }

  function cambiarEnTanda(clave: string, campo: "titulo" | "nota", valor: string) {
    setPorSubir((prev) => prev.map((p) => (p.clave === clave ? { ...p, [campo]: valor } : p)));
  }

  function quitarDeLaTanda(item: PorSubir) {
    URL.revokeObjectURL(item.vista);
    setPorSubir((prev) => prev.filter((p) => p.clave !== item.clave));
  }

  // Se suben de a una, en serie, para poder decir cuál falló y dejarla en la
  // tanda. Un carrusel es una sola pieza con todas las láminas.
  async function subir() {
    if (!porSubir.length) return;
    if (!entrega.trim()) {
      setMessage("Ponle nombre a la entrega antes de subir (ej. «Diciembre» o «Semana 1»).");
      return;
    }
    const carrusel = comoCarrusel && porSubir.length > 1;
    if (carrusel && !tituloCarrusel.trim()) {
      setMessage("Ponle título al carrusel antes de subir.");
      return;
    }
    if (carrusel && porSubir.length > MAXIMO_LAMINAS) {
      setMessage(`Un carrusel puede tener hasta ${MAXIMO_LAMINAS} láminas.`);
      return;
    }
    const sinTitulo = carrusel ? undefined : porSubir.find((p) => !p.titulo.trim());
    if (sinTitulo) {
      setMessage(`Ponle título a ${sinTitulo.archivo.name} antes de subir.`);
      return;
    }
    const pesada = porSubir.find((p) => p.archivo.size > MAXIMO_POR_ARCHIVO);
    if (pesada) {
      setMessage(`${pesada.archivo.name} pesa ${megas(pesada.archivo.size)} MB y el máximo es 50 MB.`);
      return;
    }
    setSubiendo(true);
    setMessage(null);
    const nuevas: Pieza[] = [];
    const quedan: PorSubir[] = [];
    const errores: string[] = [];

    if (carrusel) {
      try {
        setProgreso(`Subiendo el carrusel (${porSubir.length} láminas)…`);
        const rutas = await subirArchivos(porSubir.map((p) => p.archivo));
        nuevas.push(await registrar(rutas, tituloCarrusel, notaCarrusel));
        porSubir.forEach((p) => URL.revokeObjectURL(p.vista));
        setTituloCarrusel("");
        setNotaCarrusel("");
        setComoCarrusel(false);
      } catch (err) {
        quedan.push(...porSubir);
        errores.push(`el carrusel: ${err instanceof Error ? err.message : "no se pudo subir"}`);
      }
    } else {
      for (const [k, item] of porSubir.entries()) {
        setProgreso(`Subiendo ${k + 1} de ${porSubir.length}…`);
        try {
          const rutas = await subirArchivos([item.archivo]);
          nuevas.push(await registrar(rutas, item.titulo, item.nota));
          URL.revokeObjectURL(item.vista);
        } catch (err) {
          quedan.push(item);
          errores.push(`${item.archivo.name}: ${err instanceof Error ? err.message : "no se pudo subir"}`);
        }
      }
    }

    // Lo que no subió se queda en la tanda, con su título y su comentario,
    // para reintentar sin volver a escribir nada.
    setPorSubir(quedan);
    setPiezas((prev) => [...prev, ...nuevas]);
    if (errores.length) setMessage(`No se subieron: ${errores.join(" · ")}.`);
    if (nuevas.length) {
      // Las URL firmadas de las recién subidas llegan en la próxima carga.
      const lista = await api(`/api/portal-admin/clientes/${tenantId}/piezas`).catch(() => null);
      if (lista) {
        setUrls(lista.urls);
        setLaminas(lista.laminas ?? {});
        marcarFirmado();
      }
    }
    setProgreso(null);
    setSubiendo(false);
  }

  // Láminas firmadas de una pieza, cada una con su tipo (foto o video).
  function laminasDe(p: Pieza): Lamina[] {
    const rutas = rutasDePieza(p);
    const firmadas = laminas[p.id] ?? (urls[p.id] ? [urls[p.id]] : []);
    return firmadas
      .map((url, k) => ({ url, tipo: tipoDeRuta(rutas[k] ?? p.storage_path) }))
      .filter((l) => l.url);
  }

  async function guardarNota(id: string) {
    const texto = (notasEditando[id] ?? "").trim().slice(0, 500);
    try {
      const data = await api(`/api/portal-admin/clientes/${tenantId}/piezas/${id}`, {
        method: "PUT",
        // Vacío borra el comentario: la ruta lo guarda como null.
        body: JSON.stringify({ nota: texto }),
      });
      setPiezas((prev) => prev.map((p) => (p.id === id ? data.pieza : p)));
      cerrarNota(id);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "No se pudo guardar el comentario.");
    }
  }

  function cerrarNota(id: string) {
    setNotasEditando((prev) => {
      const copia = { ...prev };
      delete copia[id];
      return copia;
    });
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

  function abrirParrilla(p: Pieza) {
    const destino = p.destinos?.[0] ?? DESTINO_POR_FASE[p.fase] ?? "feed";
    // Un carrusel es carrusel y un video en el feed es reel, vaya donde vaya.
    const tipo =
      p.tipo === "carrusel"
        ? "Carrusel"
        : p.tipo === "video" && destino === "feed"
          ? "Reels"
          : FORMATO_POR_DESTINO[destino] ?? "Post";
    setAgregando((prev) => ({
      ...prev,
      // El link de Drive sale solo de la pieza, en el formato que toca.
      [p.id]: { fecha: mananaISO(), hora: "", tipo, linkDrive: linkSegunFormato(p.links_drive, tipo), quitar: true },
    }));
  }

  function cambiarParrilla(id: string, campo: keyof FormParrilla, valor: string | boolean) {
    setAgregando((prev) => ({ ...prev, [id]: { ...prev[id], [campo]: valor } }));
  }

  // Sacar una pieza de la pantalla de aprobación (o devolverla). No se borra:
  // queda en "Ya en la parrilla" y se puede volver a agregar a la parrilla.
  async function archivar(id: string, valor: boolean) {
    try {
      const data = await api(`/api/portal-admin/clientes/${tenantId}/piezas/${id}`, {
        method: "PUT",
        body: JSON.stringify({ archivada: valor }),
      });
      setPiezas((prev) => prev.map((p) => (p.id === id ? data.pieza : p)));
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "No se pudo cambiar.");
    }
  }

  // Al cambiar el formato, el link de Drive sigue al formato (Historia → 9:16,
  // el resto → 4:5), salvo que lo hayan cambiado a mano.
  function cambiarFormatoParrilla(p: Pieza, tipo: string) {
    setAgregando((prev) => {
      const actual = prev[p.id];
      const automatico = linkSegunFormato(p.links_drive, actual.tipo);
      const linkDrive = !actual.linkDrive || actual.linkDrive === automatico ? linkSegunFormato(p.links_drive, tipo) : actual.linkDrive;
      return { ...prev, [p.id]: { ...actual, tipo, linkDrive } };
    });
  }

  function abrirLinks(p: Pieza) {
    setLinksEditando((prev) => ({
      ...prev,
      [p.id]: { "9x16": p.links_drive?.["9x16"] ?? "", "4x5": p.links_drive?.["4x5"] ?? "" },
    }));
  }

  function cerrarLinks(id: string) {
    setLinksEditando((prev) => {
      const copia = { ...prev };
      delete copia[id];
      return copia;
    });
  }

  async function guardarLinks(id: string) {
    const borrador = linksEditando[id];
    if (!borrador) return;
    try {
      const data = await api(`/api/portal-admin/clientes/${tenantId}/piezas/${id}`, {
        method: "PUT",
        body: JSON.stringify({ linksDrive: { "9x16": borrador["9x16"].trim(), "4x5": borrador["4x5"].trim() } }),
      });
      setPiezas((prev) => prev.map((p) => (p.id === id ? data.pieza : p)));
      cerrarLinks(id);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "No se pudieron guardar los links de Drive.");
    }
  }

  function cerrarParrilla(id: string) {
    setAgregando((prev) => {
      const copia = { ...prev };
      delete copia[id];
      return copia;
    });
  }

  async function agregarAParrilla(p: Pieza) {
    const form = agregando[p.id];
    if (!form) return;
    setGuardandoParrilla(p.id);
    setMessage(null);
    try {
      const data = await api(`/api/portal-admin/clientes/${tenantId}/piezas/${p.id}/parrilla`, {
        method: "POST",
        body: JSON.stringify({
          fechaPublicacion: form.fecha,
          hora: form.hora,
          tipo: form.tipo,
          linkDrive: form.linkDrive.trim(),
          // El servidor la saca de aprobación en el mismo paso.
          quitarDeAprobacion: form.quitar,
        }),
      });
      setParrilla((prev) => ({ ...prev, [p.id]: [...(prev[p.id] ?? []), data.contenido] }));
      if (data.pieza) setPiezas((prev) => prev.map((x) => (x.id === p.id ? data.pieza : x)));
      cerrarParrilla(p.id);
      if (data.aviso) setMessage(data.aviso);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "No se pudo pasar a la parrilla.");
    }
    setGuardandoParrilla(null);
  }

  async function borrar(id: string) {
    try {
      await api(`/api/portal-admin/clientes/${tenantId}/piezas/${id}`, { method: "DELETE" });
      setPiezas((prev) => prev.filter((p) => p.id !== id));
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "No se pudo borrar.");
    }
  }

  // Lo que ya salió de aprobación (pasó a la parrilla) se ve aparte, para que
  // la pantalla no se llene de piezas que ya están resueltas.
  const archivadas = useMemo(() => piezas.filter((p) => p.archivada_en), [piezas]);
  const visibles = useMemo(
    () => piezas.filter((p) => (verArchivadas ? p.archivada_en : !p.archivada_en)),
    [piezas, verArchivadas]
  );

  // Fase (en el orden del flujo) y, dentro de cada fase, entrega. El orden lo
  // pone FASES_PIEZA, no la base: por SQL saldría alfabético.
  const porFase = useMemo(
    () =>
      FASES_PIEZA.map((f) => {
        const deLaFase = visibles.filter((p) => p.fase === f);
        const mapa = new Map<string, Pieza[]>();
        deLaFase.forEach((p) => {
          const lista = mapa.get(p.entrega) ?? [];
          lista.push(p);
          mapa.set(p.entrega, lista);
        });
        return { fase: f, total: deLaFase.length, entregas: Array.from(mapa.entries()) };
      }),
    [visibles]
  );

  // Los conteos son de lo que sigue en aprobación.
  const conteo = useMemo(() => {
    const c: Record<EstadoPieza, number> = { pendiente: 0, aprobada: 0, rechazada: 0 };
    piezas.filter((p) => !p.archivada_en).forEach((p) => c[p.estado]++);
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
          aprobar por él: solo subir, comentar, devolver a «por revisar» y borrar.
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
              placeholder="Diciembre"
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
        </div>
        <input
          ref={inputArchivos}
          type="file"
          multiple
          accept="image/png,image/jpeg,image/webp,video/mp4,video/quicktime"
          disabled={subiendo}
          onChange={(e) => e.target.files?.length && agregarArchivos(e.target.files)}
          className="text-sm text-muted file:mr-3 file:rounded-lg file:border file:border-border file:bg-surface-alt file:px-3 file:py-1.5 file:text-sm file:text-foreground"
        />
        <p className="text-xs text-muted">
          PNG, JPG, WEBP, MP4 o MOV (reels), hasta 50 MB cada uno. Elegir no sube nada todavía:
          primero revisas el título y, si quieres, le dejas un comentario al cliente en cada pieza.
          Si eliges varias fotos de un mismo post, márcalas como carrusel y el cliente las aprueba
          juntas. La fase, la entrega y el formato valen para toda la tanda; la fase se puede cambiar
          después, pieza por pieza.
        </p>

        {porSubir.length > 1 && (
          <label className="flex items-start gap-2 rounded-lg border border-border bg-background p-2.5 text-sm">
            <input
              type="checkbox"
              checked={comoCarrusel}
              onChange={(e) => setComoCarrusel(e.target.checked)}
              disabled={subiendo}
              className="mt-0.5 h-4 w-4"
            />
            <span>
              <span className="font-semibold">Es un carrusel</span>
              <span className="block text-xs text-muted">
                Las {porSubir.length} láminas se suben como una sola pieza, en este orden (la primera es la
                portada). Máximo {MAXIMO_LAMINAS}.
              </span>
            </span>
          </label>
        )}

        {comoCarrusel && porSubir.length > 1 && (
          <div className="flex flex-col gap-1.5">
            <input
              value={tituloCarrusel}
              onChange={(e) => setTituloCarrusel(e.target.value)}
              maxLength={160}
              aria-label="Título del carrusel"
              placeholder="Título del carrusel"
              className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-sm text-foreground"
            />
            <textarea
              value={notaCarrusel}
              onChange={(e) => setNotaCarrusel(e.target.value)}
              maxLength={500}
              rows={2}
              aria-label="Comentario para el cliente sobre el carrusel"
              placeholder="Comentario para el cliente (opcional)"
              className="resize-y rounded-lg border border-border bg-background px-2.5 py-1.5 text-sm text-foreground"
            />
          </div>
        )}

        {porSubir.length > 0 && (
          <div className="flex flex-col gap-2">
            {porSubir.map((item, k) => (
              <div key={item.clave} className="flex gap-3 rounded-lg border border-border bg-background p-2.5">
                <div className="relative h-[96px] w-[72px] shrink-0 overflow-hidden rounded-md bg-surface-alt">
                  {item.archivo.type.startsWith("video/") ? (
                    <video src={item.vista} muted playsInline preload="metadata" className="h-full w-full object-contain" />
                  ) : (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={item.vista} alt="" className="h-full w-full object-contain" />
                  )}
                  {comoCarrusel && porSubir.length > 1 && (
                    <span className="absolute left-1 top-1 rounded bg-black/75 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                      {k + 1}
                    </span>
                  )}
                </div>
                <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                  {comoCarrusel && porSubir.length > 1 ? (
                    <p className="truncate text-xs text-muted">
                      {k === 0 ? "Portada · " : `Lámina ${k + 1} · `}
                      {item.archivo.name}
                    </p>
                  ) : (
                    <>
                      <input
                        value={item.titulo}
                        onChange={(e) => cambiarEnTanda(item.clave, "titulo", e.target.value)}
                        maxLength={160}
                        aria-label={`Título de ${item.archivo.name}`}
                        placeholder="Título de la pieza"
                        className="rounded-lg border border-border bg-surface px-2.5 py-1.5 text-sm text-foreground"
                      />
                      <textarea
                        value={item.nota}
                        onChange={(e) => cambiarEnTanda(item.clave, "nota", e.target.value)}
                        maxLength={500}
                        rows={2}
                        aria-label={`Comentario para el cliente sobre ${item.archivo.name}`}
                        placeholder="Comentario para el cliente (opcional)"
                        className="resize-y rounded-lg border border-border bg-surface px-2.5 py-1.5 text-sm text-foreground"
                      />
                    </>
                  )}
                  {item.archivo.size > MAXIMO_POR_ARCHIVO && (
                    <p className="text-xs text-warning">
                      Pesa {megas(item.archivo.size)} MB y el máximo es 50 MB: hazle una versión más liviana.
                    </p>
                  )}
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  {comoCarrusel && porSubir.length > 1 && (
                    <div className="flex gap-1">
                      <button
                        type="button"
                        onClick={() => moverEnTanda(item.clave, -1)}
                        disabled={subiendo || k === 0}
                        aria-label={`Mover ${item.archivo.name} antes`}
                        className="rounded-lg border border-border px-2 py-1 text-xs font-semibold text-muted hover:text-foreground disabled:opacity-40"
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        onClick={() => moverEnTanda(item.clave, 1)}
                        disabled={subiendo || k === porSubir.length - 1}
                        aria-label={`Mover ${item.archivo.name} después`}
                        className="rounded-lg border border-border px-2 py-1 text-xs font-semibold text-muted hover:text-foreground disabled:opacity-40"
                      >
                        ↓
                      </button>
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => quitarDeLaTanda(item)}
                    disabled={subiendo}
                    aria-label={`Quitar ${item.archivo.name}`}
                    className="rounded-lg border border-border px-2 py-1 text-xs font-semibold text-muted hover:text-foreground disabled:opacity-50"
                  >
                    Quitar
                  </button>
                </div>
              </div>
            ))}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={subir}
                disabled={subiendo}
                className="rounded-lg border border-success bg-success px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
              >
                {subiendo
                  ? progreso ?? "Subiendo…"
                  : comoCarrusel && porSubir.length > 1
                    ? `Subir carrusel de ${porSubir.length} láminas`
                    : `Subir ${porSubir.length} ${porSubir.length === 1 ? "pieza" : "piezas"}`}
              </button>
              <button
                type="button"
                onClick={() => {
                  porSubir.forEach((p) => URL.revokeObjectURL(p.vista));
                  setPorSubir([]);
                }}
                disabled={subiendo}
                className="rounded-lg border border-border px-3 py-2 text-sm font-semibold text-muted hover:text-foreground disabled:opacity-50"
              >
                Cancelar
              </button>
            </div>
          </div>
        )}
      </section>

      {piezas.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {!verArchivadas &&
            ESTADOS_PIEZA.map((e) => (
              <span
                key={e}
                className="flex items-center gap-1.5 rounded-full border border-border px-3 py-1.5 font-semibold text-muted"
              >
                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: ESTADO_COLOR[e] }} aria-hidden />
                {ESTADO_LABEL[e]} · {conteo[e]}
              </span>
            ))}
          <button
            type="button"
            onClick={() => setVerArchivadas((v) => !v)}
            aria-pressed={verArchivadas}
            className={`rounded-full border px-3 py-1.5 font-semibold ${
              verArchivadas ? "border-foreground bg-foreground text-background" : "border-border text-muted hover:text-foreground"
            }`}
          >
            {verArchivadas ? "← Volver a las piezas para aprobar" : `Ya en la parrilla · ${archivadas.length}`}
          </button>
        </div>
      )}

      {verArchivadas && (
        <p className="max-w-prose text-xs text-muted">
          Estas piezas ya salieron de la pantalla de aprobación (el cliente tampoco las ve ahí). Se pueden volver a
          agregar a la parrilla o devolver a aprobación.
        </p>
      )}

      {piezas.length === 0 ? (
        <p className="text-sm text-muted">Todavía no has subido ninguna pieza para este cliente.</p>
      ) : visibles.length === 0 ? (
        <p className="text-sm text-muted">
          {verArchivadas
            ? "Ninguna pieza ha salido de aprobación todavía."
            : "No queda nada en aprobación: todo lo decidido ya pasó a la parrilla."}
        </p>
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
                          <MediaPieza laminas={laminasDe(p)} titulo={p.titulo} variante="tarjeta" alFallar={alFallarArchivo} />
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
                        {p.id in notasEditando ? (
                          <div className="flex flex-col gap-1.5">
                            <textarea
                              value={notasEditando[p.id]}
                              onChange={(e) =>
                                setNotasEditando((prev) => ({ ...prev, [p.id]: e.target.value }))
                              }
                              maxLength={500}
                              rows={2}
                              aria-label={`Comentario para el cliente sobre ${p.titulo}`}
                              placeholder="Comentario para el cliente. Déjalo vacío para quitarlo."
                              className="resize-y rounded-lg border border-border bg-background px-2.5 py-1.5 text-sm text-foreground"
                            />
                            <div className="flex flex-wrap gap-2 text-xs">
                              <button
                                type="button"
                                onClick={() => guardarNota(p.id)}
                                className="rounded-lg border border-border px-2.5 py-1.5 font-semibold hover:text-foreground"
                              >
                                Guardar comentario
                              </button>
                              <button
                                type="button"
                                onClick={() => cerrarNota(p.id)}
                                className="rounded-lg border border-border px-2.5 py-1.5 font-semibold text-muted hover:text-foreground"
                              >
                                Cancelar
                              </button>
                            </div>
                          </div>
                        ) : (
                          p.nota && (
                            <p className="whitespace-pre-wrap break-words rounded-lg bg-surface-alt px-2.5 py-2 text-xs">
                              <span className="font-semibold">Comentario para el cliente: </span>
                              {p.nota}
                            </p>
                          )
                        )}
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

                        {p.id in linksEditando ? (
                          <div className="flex flex-wrap items-end gap-2 text-xs">
                            <label className="flex min-w-[200px] flex-1 flex-col gap-1 text-muted">
                              Drive 9:16 (historia)
                              <input
                                type="url"
                                value={linksEditando[p.id]["9x16"]}
                                onChange={(ev) =>
                                  setLinksEditando((prev) => ({ ...prev, [p.id]: { ...prev[p.id], "9x16": ev.target.value } }))
                                }
                                placeholder="https://drive.google.com/…"
                                className="rounded-lg border border-border bg-background px-2 py-1.5 text-xs text-foreground"
                              />
                            </label>
                            <label className="flex min-w-[200px] flex-1 flex-col gap-1 text-muted">
                              Drive 4:5 (feed)
                              <input
                                type="url"
                                value={linksEditando[p.id]["4x5"]}
                                onChange={(ev) =>
                                  setLinksEditando((prev) => ({ ...prev, [p.id]: { ...prev[p.id], "4x5": ev.target.value } }))
                                }
                                placeholder="https://drive.google.com/…"
                                className="rounded-lg border border-border bg-background px-2 py-1.5 text-xs text-foreground"
                              />
                            </label>
                            <button
                              type="button"
                              onClick={() => guardarLinks(p.id)}
                              className="rounded-lg border border-border px-2.5 py-1.5 font-semibold hover:text-foreground"
                            >
                              Guardar links
                            </button>
                            <button
                              type="button"
                              onClick={() => cerrarLinks(p.id)}
                              className="rounded-lg border border-border px-2.5 py-1.5 font-semibold text-muted hover:text-foreground"
                            >
                              Cancelar
                            </button>
                          </div>
                        ) : (
                          <p className="flex flex-wrap items-center gap-1.5 text-xs">
                            <span className="text-muted">Drive:</span>
                            {(["9x16", "4x5"] as const).map((f) =>
                              p.links_drive?.[f] ? (
                                <a
                                  key={f}
                                  href={p.links_drive[f]}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="rounded-full border border-border px-2 py-0.5 font-semibold hover:text-foreground"
                                >
                                  {f === "9x16" ? "9:16" : "4:5"} ↗
                                </a>
                              ) : null
                            )}
                            {!p.links_drive?.["9x16"] && !p.links_drive?.["4x5"] && (
                              <span className="text-muted">sin links</span>
                            )}
                            <button
                              type="button"
                              onClick={() => abrirLinks(p)}
                              className="font-semibold text-muted underline hover:text-foreground"
                            >
                              {p.links_drive?.["9x16"] || p.links_drive?.["4x5"] ? "Editar" : "Agregar links"}
                            </button>
                          </p>
                        )}

                        {p.estado === "aprobada" && (
                          <div className="flex flex-col gap-2 rounded-lg border border-border px-2.5 py-2 text-xs">
                            {(parrilla[p.id] ?? []).length > 0 && (
                              <p className="flex flex-wrap items-center gap-1.5">
                                <span className="font-semibold">En la parrilla:</span>
                                {(parrilla[p.id] ?? []).map((e) => (
                                  <Link
                                    key={e.id}
                                    href={`/portal-admin/${tenantId}/parrilla`}
                                    title={ESTADO_CONTENIDO_LABEL[e.estado] ?? e.estado}
                                    className="rounded-full border px-2 py-0.5 font-semibold hover:opacity-80"
                                    style={{
                                      borderColor: ESTADO_CONTENIDO_COLOR[e.estado],
                                      color: ESTADO_CONTENIDO_COLOR[e.estado],
                                    }}
                                  >
                                    {[
                                      e.tipo,
                                      e.fecha_publicacion &&
                                        `${diaCorto(e.fecha_publicacion)} ${fechaCorta(e.fecha_publicacion)}`,
                                      e.hora && horaCorta(e.hora),
                                      ESTADO_CONTENIDO_LABEL[e.estado] ?? e.estado,
                                    ]
                                      .filter(Boolean)
                                      .join(" · ")}
                                  </Link>
                                ))}
                              </p>
                            )}
                            {p.id in agregando ? (
                              <form
                                onSubmit={(ev) => {
                                  ev.preventDefault();
                                  agregarAParrilla(p);
                                }}
                                className="flex flex-wrap items-end gap-2"
                              >
                                <label className="flex flex-col gap-1 text-muted">
                                  Fecha
                                  <input
                                    type="date"
                                    required
                                    value={agregando[p.id].fecha}
                                    onChange={(ev) => cambiarParrilla(p.id, "fecha", ev.target.value)}
                                    className="rounded-lg border border-border bg-background px-2 py-1.5 text-xs text-foreground"
                                  />
                                </label>
                                <label className="flex flex-col gap-1 text-muted">
                                  Hora (opcional)
                                  <input
                                    type="time"
                                    value={agregando[p.id].hora}
                                    onChange={(ev) => cambiarParrilla(p.id, "hora", ev.target.value)}
                                    className="rounded-lg border border-border bg-background px-2 py-1.5 text-xs text-foreground"
                                  />
                                </label>
                                <label className="flex flex-col gap-1 text-muted">
                                  Formato
                                  <select
                                    value={agregando[p.id].tipo}
                                    onChange={(ev) => cambiarFormatoParrilla(p, ev.target.value)}
                                    className="rounded-lg border border-border bg-background px-2 py-1.5 text-xs text-foreground"
                                  >
                                    {Object.keys(FORMATOS).map((f) => (
                                      <option key={f} value={f}>
                                        {f}
                                      </option>
                                    ))}
                                  </select>
                                </label>
                                <label className="flex min-w-[220px] flex-1 flex-col gap-1 text-muted">
                                  Link de Drive {agregando[p.id].tipo === "Historia" ? "(9:16)" : "(4:5)"}
                                  <input
                                    type="url"
                                    value={agregando[p.id].linkDrive}
                                    onChange={(ev) => cambiarParrilla(p.id, "linkDrive", ev.target.value)}
                                    placeholder="https://drive.google.com/…"
                                    className="rounded-lg border border-border bg-background px-2 py-1.5 text-xs text-foreground"
                                  />
                                </label>
                                {!p.archivada_en && (
                                  <label className="flex items-center gap-1.5 self-center text-muted">
                                    <input
                                      type="checkbox"
                                      checked={agregando[p.id].quitar}
                                      onChange={(ev) => cambiarParrilla(p.id, "quitar", ev.target.checked)}
                                      className="h-4 w-4"
                                    />
                                    Quitar de aprobación
                                  </label>
                                )}
                                <button
                                  type="submit"
                                  disabled={guardandoParrilla === p.id}
                                  className="rounded-lg border border-success bg-success px-3 py-1.5 font-bold text-white disabled:opacity-50"
                                >
                                  {guardandoParrilla === p.id ? "Agregando…" : "Agregar"}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => cerrarParrilla(p.id)}
                                  className="rounded-lg border border-border px-2.5 py-1.5 font-semibold text-muted hover:text-foreground"
                                >
                                  Cancelar
                                </button>
                              </form>
                            ) : parrillaActiva ? (
                              <button
                                type="button"
                                onClick={() => abrirParrilla(p)}
                                className="self-start rounded-lg border border-success px-2.5 py-1.5 font-semibold text-success hover:bg-success hover:text-white"
                              >
                                {(parrilla[p.id] ?? []).length > 0
                                  ? "＋ Agregar otra vez a la parrilla"
                                  : "＋ Agregar a la parrilla"}
                              </button>
                            ) : (
                              <p className="text-muted">
                                Para pasar piezas a la parrilla falta correr schema-portal-parrilla-v4.sql en Supabase.
                              </p>
                            )}
                          </div>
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
                          {!(p.id in notasEditando) && (
                            <button
                              type="button"
                              onClick={() =>
                                setNotasEditando((prev) => ({ ...prev, [p.id]: p.nota ?? "" }))
                              }
                              className="rounded-lg border border-border px-2.5 py-1.5 font-semibold text-muted hover:text-foreground"
                            >
                              {p.nota ? "Editar comentario" : "Comentar"}
                            </button>
                          )}
                          {p.estado !== "pendiente" && !p.archivada_en && (
                            <button
                              type="button"
                              onClick={() => devolverAPendiente(p.id)}
                              className="rounded-lg border border-border px-2.5 py-1.5 font-semibold text-muted hover:text-foreground"
                            >
                              Volver a por revisar
                            </button>
                          )}
                          {p.archivada_en ? (
                            <button
                              type="button"
                              onClick={() => archivar(p.id, false)}
                              className="rounded-lg border border-border px-2.5 py-1.5 font-semibold text-muted hover:text-foreground"
                            >
                              Devolver a aprobación
                            </button>
                          ) : (
                            p.estado !== "pendiente" && (
                              <button
                                type="button"
                                onClick={() => archivar(p.id, true)}
                                className="rounded-lg border border-border px-2.5 py-1.5 font-semibold text-muted hover:text-foreground"
                              >
                                Quitar de aprobación
                              </button>
                            )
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
