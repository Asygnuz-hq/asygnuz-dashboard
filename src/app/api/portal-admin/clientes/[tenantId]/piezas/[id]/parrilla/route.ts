import { createAdminClient } from "@/lib/supabase/admin";
import { requireAsygnuzAdmin } from "@/lib/portal/adminAuth";
import { tenantIdValido } from "@/lib/portal/tenantId";
import { bodyValido } from "@/lib/api/validarBody";
import { agregarPiezaAParrillaSchema } from "@/lib/portal/schemas";
import { linkSegunFormato, type LinksDrive } from "@/lib/portal/piezasArchivos";

// Para qué aprobó el cliente la pieza → cómo se llama eso en la parrilla
// (catálogos FORMATOS y USOS de components/portal/parrilla/tipos.ts).
const FORMATO_POR_DESTINO: Record<string, string> = { historia: "Historia", feed: "Post", pauta: "Anuncio" };
const USO_POR_DESTINO: Record<string, string> = { historia: "Historias", feed: "Orgánico", pauta: "Pauta" };
const DESTINO_POR_FASE: Record<string, string> = { historias: "historia", fee: "feed", pauta: "pauta" };

// Un carrusel es carrusel y un video en el feed es reel, vaya donde vaya.
function formatoSugerido(tipoPieza: string, destino: string) {
  if (tipoPieza === "carrusel") return "Carrusel";
  if (tipoPieza === "video" && destino === "feed") return "Reels";
  return FORMATO_POR_DESTINO[destino] ?? null;
}

// Mientras no se corra supabase/schema-portal-parrilla-v4.sql la base no
// conoce ni la columna pieza_id ni el estado por_publicar.
function faltaMigracion(mensaje: string) {
  return /pieza_id|portal_contenido_estado_check/.test(mensaje);
}
const AVISO_MIGRACION = "Falta correr supabase/schema-portal-parrilla-v4.sql en Supabase para usar esto.";

// Pasa a la parrilla una pieza que el cliente ya aprobó en el portal: entra
// como "Por publicar" (editada, revisada y aprobada; solo falta publicarla),
// con el link de Drive. Una pieza puede ir más de una vez (como historia y
// como post, o en dos días), pero no repetida en el mismo día y formato.
// En el mismo paso sale de la pantalla de aprobación (archivada_en), salvo
// que pidan dejarla: así no queda ruido en "por aprobar".
export async function POST(request: Request, { params }: { params: Promise<{ tenantId: string; id: string }> }) {
  const { tenantId, id } = await params;
  if (!tenantIdValido(tenantId) || !tenantIdValido(id)) {
    return Response.json({ error: "id inválido" }, { status: 400 });
  }
  const auth = await requireAsygnuzAdmin();
  if (auth instanceof Response) return auth;

  const validado = await bodyValido(request, agregarPiezaAParrillaSchema);
  if (validado instanceof Response) return validado;
  const { fechaPublicacion, hora, tipo, linkDrive, copy, quitarDeAprobacion } = validado.data;

  const admin = createAdminClient();
  const { data: pieza, error: errorPieza } = await admin
    .from("portal_piezas")
    // "*" y no una lista: links_drive no existe hasta correr su SQL.
    .select("*")
    .eq("id", id)
    .eq("tenant_id", tenantId)
    .maybeSingle();
  if (errorPieza) return Response.json({ error: errorPieza.message }, { status: 500 });
  if (!pieza) return Response.json({ error: "No encontrada." }, { status: 404 });
  if (pieza.estado !== "aprobada") {
    return Response.json({ error: "Solo las piezas que el cliente aprobó pasan a la parrilla." }, { status: 409 });
  }

  const destino = (pieza.destinos as string[] | null)?.[0] ?? DESTINO_POR_FASE[pieza.fase] ?? "feed";
  const formato = tipo || formatoSugerido(pieza.tipo, destino);

  let repetida = admin
    .from("portal_contenido")
    .select("id")
    .eq("tenant_id", tenantId)
    .eq("pieza_id", id)
    .eq("fecha_publicacion", fechaPublicacion);
  repetida = formato ? repetida.eq("tipo", formato) : repetida.is("tipo", null);
  const { data: yaEsta, error: errorRepetida } = await repetida.limit(1);
  if (errorRepetida) {
    const migracion = faltaMigracion(errorRepetida.message);
    return Response.json({ error: migracion ? AVISO_MIGRACION : errorRepetida.message }, { status: migracion ? 409 : 500 });
  }
  if (yaEsta && yaEsta.length) {
    return Response.json(
      { error: `Esa pieza ya está en la parrilla ese día${formato ? ` como ${formato}` : ""}.` },
      { status: 409 }
    );
  }

  const { count } = await admin
    .from("portal_contenido")
    .select("id", { count: "exact", head: true })
    .eq("tenant_id", tenantId);

  const aprobada = pieza.decidido_en
    ? new Date(pieza.decidido_en).toLocaleDateString("es-CO", { day: "numeric", month: "short", timeZone: "America/Bogota" })
    : null;

  const { data, error } = await admin
    .from("portal_contenido")
    .insert({
      tenant_id: tenantId,
      pieza_id: id,
      titulo: pieza.titulo,
      tipo: formato,
      plataforma: "Instagram",
      uso: USO_POR_DESTINO[destino] ?? null,
      fecha_publicacion: fechaPublicacion,
      hora: hora || null,
      estado: "por_publicar",
      aprobacion_cliente: "aprobado",
      visible_cliente: true,
      // Si no lo escribieron, el link de Drive de la pieza en ese formato.
      link_drive: linkDrive || linkSegunFormato(pieza.links_drive as LinksDrive | null, formato) || null,
      copy: copy || null,
      notas: `Aprobada por el cliente en el portal${aprobada ? ` el ${aprobada}` : ""}.`,
      orden: count ?? 0,
    })
    .select("id, pieza_id, fecha_publicacion, hora, tipo, estado")
    .single();

  if (error) {
    const migracion = faltaMigracion(error.message);
    return Response.json({ error: migracion ? AVISO_MIGRACION : error.message }, { status: migracion ? 409 : 500 });
  }

  // La fila de la parrilla ya quedó: si archivar falla, se avisa sin perderla.
  if (quitarDeAprobacion === false || pieza.archivada_en) {
    return Response.json({ contenido: data, pieza });
  }
  const { data: archivada, error: errorArchivar } = await admin
    .from("portal_piezas")
    .update({ archivada_en: new Date().toISOString() })
    .eq("id", id)
    .eq("tenant_id", tenantId)
    .select()
    .maybeSingle();
  if (errorArchivar) {
    const aviso = /archivada_en/.test(errorArchivar.message)
      ? "Quedó en la parrilla, pero para sacarla de aprobación falta correr supabase/schema-portal-piezas-archivar.sql en Supabase."
      : `Quedó en la parrilla, pero no se pudo sacar de aprobación: ${errorArchivar.message}`;
    return Response.json({ contenido: data, pieza, aviso });
  }
  return Response.json({ contenido: data, pieza: archivada ?? pieza });
}
