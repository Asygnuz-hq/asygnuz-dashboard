import { createAdminClient } from "@/lib/supabase/admin";
import { requireAsygnuzAdmin } from "@/lib/portal/adminAuth";
import { tenantIdValido } from "@/lib/portal/tenantId";
import { bodyValido } from "@/lib/api/validarBody";
import { actualizarPiezaSchema } from "@/lib/portal/schemas";
import { limpiarLinks, rutasDePieza } from "@/lib/portal/piezasArchivos";

export async function PUT(request: Request, { params }: { params: Promise<{ tenantId: string; id: string }> }) {
  const { tenantId, id } = await params;
  if (!tenantIdValido(tenantId) || !tenantIdValido(id)) {
    return Response.json({ error: "id inválido" }, { status: 400 });
  }
  const auth = await requireAsygnuzAdmin();
  if (auth instanceof Response) return auth;

  const validado = await bodyValido(request, actualizarPiezaSchema);
  if (validado instanceof Response) return validado;
  const { fase, entrega, titulo, formato, nota, orden, estado, linksDrive, archivada } = validado.data;

  const cambios: Record<string, unknown> = {};
  if (fase !== undefined) cambios.fase = fase;
  if (entrega !== undefined) cambios.entrega = entrega;
  if (titulo !== undefined) cambios.titulo = titulo;
  if (formato !== undefined) cambios.formato = formato || null;
  if (nota !== undefined) cambios.nota = nota || null;
  if (orden !== undefined) cambios.orden = orden;
  if (linksDrive !== undefined) cambios.links_drive = limpiarLinks(linksDrive);
  if (archivada !== undefined) cambios.archivada_en = archivada ? new Date().toISOString() : null;
  if (estado !== undefined) {
    cambios.estado = estado;
    // Devolver una pieza a pendiente borra la decisión anterior: si no, el
    // cliente vería "aprobada por Sebas" sobre una versión que ya cambió.
    if (estado === "pendiente") {
      cambios.decidido_por = null;
      cambios.decidido_en = null;
      cambios.comentario_cliente = null;
    }
  }
  if (Object.keys(cambios).length === 0) {
    return Response.json({ error: "No hay nada que cambiar." }, { status: 400 });
  }

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("portal_piezas")
    .update(cambios)
    .eq("id", id)
    .eq("tenant_id", tenantId)
    .select()
    .maybeSingle();

  if (error) {
    // Columnas que no existen hasta correr su SQL.
    const aviso = /links_drive/.test(error.message)
      ? "Para guardar links de Drive falta correr supabase/schema-portal-piezas-links-drive.sql en Supabase."
      : /archivada_en/.test(error.message)
        ? "Para quitar piezas de aprobación falta correr supabase/schema-portal-piezas-archivar.sql en Supabase."
        : null;
    return Response.json({ error: aviso ?? error.message }, { status: aviso ? 409 : 500 });
  }
  if (!data) return Response.json({ error: "No encontrada." }, { status: 404 });
  return Response.json({ pieza: data });
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ tenantId: string; id: string }> }) {
  const { tenantId, id } = await params;
  if (!tenantIdValido(tenantId) || !tenantIdValido(id)) {
    return Response.json({ error: "id inválido" }, { status: 400 });
  }
  const auth = await requireAsygnuzAdmin();
  if (auth instanceof Response) return auth;

  const admin = createAdminClient();
  // Se leen primero las rutas para poder borrar también los archivos: si solo
  // se borra la fila, el bucket queda lleno de piezas huérfanas. "*" y no
  // "storage_path, extras": extras no existe hasta correr el SQL del carrusel.
  const { data: pieza } = await admin
    .from("portal_piezas")
    .select("*")
    .eq("id", id)
    .eq("tenant_id", tenantId)
    .maybeSingle();
  if (!pieza) return Response.json({ error: "No encontrada." }, { status: 404 });

  const { error } = await admin.from("portal_piezas").delete().eq("id", id).eq("tenant_id", tenantId);
  if (error) return Response.json({ error: error.message }, { status: 500 });

  await admin.storage.from("portal-archivos").remove(rutasDePieza(pieza));
  return Response.json({ ok: true });
}
