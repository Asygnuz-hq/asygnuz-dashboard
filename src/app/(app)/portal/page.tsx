"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { useTenantActual } from "@/lib/useTenantActual";
import { useAvance } from "@/lib/portal/useAvance";
import {
  VistaPortal,
  type ProyectoVista,
  type PilarVista,
  type EnlaceVista,
  type ReunionVista,
  type ArchivoVista,
  type ContenidoVista,
  type PiezaVista,
} from "@/components/portal/VistaPortal";
import type { HojaTrabajo } from "@/lib/portal/hojasTipos";

type ArchivoConRuta = ArchivoVista & { storage_path: string };

export default function PortalClientePage() {
  const tenant = useTenantActual();
  const avance = useAvance("/api/portal/avance");
  const [loading, setLoading] = useState(true);
  const [proyecto, setProyecto] = useState<ProyectoVista | null>(null);
  const [pilares, setPilares] = useState<PilarVista[]>([]);
  const [enlaces, setEnlaces] = useState<EnlaceVista[]>([]);
  const [reuniones, setReuniones] = useState<ReunionVista[]>([]);
  const [archivos, setArchivos] = useState<ArchivoConRuta[]>([]);
  const [contenido, setContenido] = useState<ContenidoVista[]>([]);
  const [hojas, setHojas] = useState<HojaTrabajo[]>([]);
  const [piezas, setPiezas] = useState<PiezaVista[]>([]);

  useEffect(() => {
    async function cargar() {
      const supabase = createClient();
      const [p, pi, e, r, a, c, h, pz] = await Promise.all([
        supabase.from("portal_proyecto").select("*").maybeSingle(),
        supabase.from("portal_pilares").select("*").order("orden"),
        supabase.from("portal_enlaces").select("*").order("orden"),
        supabase.from("portal_reuniones").select("*").order("fecha", { ascending: false }),
        supabase.from("portal_archivos").select("*").order("subido_en", { ascending: false }),
        supabase.from("portal_contenido").select("id, estado, aprobacion_cliente").order("orden"),
        supabase.from("portal_hojas").select("*").order("orden"),
        // "*" y filtro en el navegador: archivada_en no existe hasta correr su SQL.
        supabase.from("portal_piezas").select("*").order("orden"),
      ]);
      setProyecto(p.data);
      setPilares(pi.data ?? []);
      setEnlaces(e.data ?? []);
      setReuniones(r.data ?? []);
      setArchivos(a.data ?? []);
      setContenido(c.data ?? []);
      setHojas((h.data ?? []) as HojaTrabajo[]);
      // Lo que ya pasó a la parrilla no cuenta como pieza por aprobar.
      setPiezas(((pz.data ?? []) as (PiezaVista & { archivada_en?: string | null })[]).filter((p) => !p.archivada_en));
      setLoading(false);
    }
    cargar();
  }, []);

  async function descargar(archivo: ArchivoVista) {
    const conRuta = archivos.find((a) => a.id === archivo.id);
    if (!conRuta) return;
    const supabase = createClient();
    const { data, error } = await supabase.storage
      .from("portal-archivos")
      .createSignedUrl(conRuta.storage_path, 60);
    if (error || !data) {
      alert("No se pudo generar el link de descarga. Intenta de nuevo.");
      return;
    }
    window.open(data.signedUrl, "_blank");
  }

  if (loading) {
    return (
      <div className="flex flex-col gap-6">
        <div className="skeleton h-56 rounded-3xl" />
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="skeleton h-36 rounded-2xl" />
          <div className="skeleton h-36 rounded-2xl" />
        </div>
      </div>
    );
  }

  return (
    <VistaPortal
      nombreTenant={tenant?.nombre ?? null}
      logoUrl={tenant?.logoUrl ?? null}
      taglinePortal={tenant?.taglinePortal ?? null}
      colorAcento={tenant?.colorAcento ?? null}
      proyecto={proyecto}
      pilares={pilares}
      contenido={contenido}
      enlaces={enlaces}
      archivos={archivos}
      reuniones={reuniones}
      hojas={hojas}
      hrefParrilla="/portal/parrilla"
      hrefHojas="/portal/hojas"
      piezas={piezas}
      hrefPiezas="/portal/piezas"
      onDescargarArchivo={descargar}
      avance={avance}
    />
  );
}
