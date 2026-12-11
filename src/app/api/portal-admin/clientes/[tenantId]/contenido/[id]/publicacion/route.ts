import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireAsygnuzAdmin } from "@/lib/portal/adminAuth";
import { tenantIdValido } from "@/lib/portal/tenantId";
import { bodyValido } from "@/lib/api/validarBody";
import {
  destinosPublicacion,
  formatoParaPublicar,
  modoPublicacion,
  rutasDePieza,
  tipoDeRuta,
} from "@/lib/portal/piezasArchivos";
import { PERMISO_PUBLICAR } from "@/lib/meta/permisos";
import {
  momentoDePublicacion,
  pasoParaReintentar,
  procesarPublicacion,
  type PasoPublicacion,
} from "@/lib/meta/publicarInstagram";

export const maxDuration = 120;

const schema = z.object({
  accion: z.enum(["programar", "ahora", "cancelar"]),
  conexionId: z.string().uuid().nullable().optional(),
  // Dónde sale: si viene, la columna Formato de la fila queda igual.
  destino: z.enum(["foto", "reel", "carrusel", "historias"]).nullable().optional(),
});

const AVISO_MIGRACION = "Falta correr supabase/schema-publicacion-instagram.sql en Supabase para publicar desde la parrilla.";

// POST /api/portal-admin/clientes/[tenantId]/contenido/[id]/publicacion
// Programar la publicación en Instagram para la fecha y hora de la fila,
// publicarla ya (también para reintentar) o cancelar la programación.
export async function POST(request: Request, { params }: { params: Promise<{ tenantId: string; id: string }> }) {
  const { tenantId, id } = await params;
  if (!tenantIdValido(tenantId) || !tenantIdValido(id)) {
    return Response.json({ error: "id inválido" }, { status: 400 });
  }
  const auth = await requireAsygnuzAdmin();
  if (auth instanceof Response) return auth;

  const validado = await bodyValido(request, schema);
  if (validado instanceof Response) return validado;
  const { accion, conexionId, destino } = validado.data;

  const admin = createAdminClient();
  const { data: fila, error } = await admin
    .from("portal_contenido")
    .select("*")
    .eq("id", id)
    .eq("tenant_id", tenantId)
    .maybeSingle();
  if (error) return Response.json({ error: error.message }, { status: 500 });
  if (!fila) return Response.json({ error: "No encontrado." }, { status: 404 });
  if (!("publicacion_estado" in fila)) return Response.json({ error: AVISO_MIGRACION }, { status: 409 });

  const estado = fila.publicacion_estado as string | null;
  const responder = async () => {
    const { data } = await admin.from("portal_contenido").select("*").eq("id", id).maybeSingle();
    return data;
  };

  if (accion === "cancelar") {
    if (estado !== "programada" && estado !== "error") {
      return Response.json({ error: "Solo se cancela una publicación programada o con error." }, { status: 409 });
    }
    const { error: errorCancelar } = await admin
      .from("portal_contenido")
      .update({
        publicacion_estado: null,
        publicacion_error: null,
        publicacion_paso: null,
        estado: fila.estado === "programado" ? "por_publicar" : fila.estado,
      })
      .eq("id", id)
      .eq("tenant_id", tenantId)
      .in("publicacion_estado", ["programada", "error"]);
    if (errorCancelar) return Response.json({ error: errorCancelar.message }, { status: 500 });
    return Response.json({ contenido: await responder() });
  }

  if (estado === "publicada") return Response.json({ error: "Esta publicación ya salió en Instagram." }, { status: 409 });
  if (estado === "procesando") {
    return Response.json({ error: "Instagram la está procesando: en un momento queda publicada." }, { status: 409 });
  }

  // La cuenta tiene que ser de este cliente (amarrada a su portal) y tener
  // el permiso de publicar.
  const cuenta = conexionId ?? (fila.publicar_conexion_id as string | null);
  if (!cuenta) return Response.json({ error: "Elige la cuenta de Instagram." }, { status: 400 });
  const { data: amarre } = await admin
    .from("portal_meta_conexiones")
    .select("conexion_id")
    .eq("tenant_id", tenantId)
    .eq("conexion_id", cuenta)
    .maybeSingle();
  if (!amarre) return Response.json({ error: "Esa cuenta de Instagram no está amarrada al portal de este cliente." }, { status: 404 });
  const { data: conexion } = await admin
    .from("meta_conexiones")
    .select("instagram_access_token, instagram_scopes, instagram_username")
    .eq("id", cuenta)
    .maybeSingle();
  if (!conexion?.instagram_access_token) {
    return Response.json({ error: "Esa cuenta no tiene Instagram conectado." }, { status: 409 });
  }
  if (!((conexion.instagram_scopes as string[] | null) ?? []).includes(PERMISO_PUBLICAR)) {
    return Response.json(
      { error: `@${conexion.instagram_username ?? "la cuenta"} no tiene permiso para publicar: pega un token nuevo en Métricas → Clientes.` },
      { status: 409 }
    );
  }

  // Lo que se va a publicar tiene que tener sentido antes de programarlo.
  if (!fila.pieza_id) {
    return Response.json({ error: "Solo se publican las piezas que el cliente aprobó en el portal." }, { status: 409 });
  }
  const { data: pieza } = await admin
    .from("portal_piezas")
    .select("*")
    .eq("id", fila.pieza_id)
    .eq("tenant_id", tenantId)
    .maybeSingle();
  if (!pieza) return Response.json({ error: "La pieza de esta publicación ya no existe en el portal." }, { status: 409 });
  const laminas = rutasDePieza(pieza).map(tipoDeRuta);
  // Sin destino elegido: Formato, o Uso si dice «Historias».
  let formato = formatoParaPublicar(fila.tipo as string | null, fila.uso as string | null);
  if (destino) {
    const elegido = destinosPublicacion(laminas).find((d) => d.modo === destino);
    if (!elegido) {
      return Response.json({ error: "Esta pieza no se puede publicar ahí (un reel tiene que ser un video)." }, { status: 400 });
    }
    formato = elegido.formato;
  }
  const modo = modoPublicacion(formato, laminas);
  if ("error" in modo) return Response.json({ error: modo.error }, { status: 409 });

  if (accion === "programar") {
    const momento = momentoDePublicacion(fila.fecha_publicacion as string | null, fila.hora as string | null);
    if (!momento) return Response.json({ error: "Ponle fecha y hora a la fila para programarla." }, { status: 400 });
    if (momento.getTime() < Date.now() + 60_000) {
      return Response.json({ error: "Esa fecha y hora ya pasaron: cámbialas o usa «Publicar ahora»." }, { status: 400 });
    }
  }

  // Reintento: si algo alcanzó a salir, se sigue desde ahí (no se duplica).
  const continuar = estado === "error" ? pasoParaReintentar(fila.publicacion_paso as PasoPublicacion | null) : null;
  const { error: errorProgramar } = await admin
    .from("portal_contenido")
    .update({
      publicar_conexion_id: cuenta,
      // Si se sigue una publicación que salió a medias, el destino no cambia.
      tipo: continuar ? fila.tipo : formato,
      publicacion_estado: continuar ? "procesando" : "programada",
      publicacion_paso: continuar,
      publicacion_error: null,
      publicacion_bloqueo: null,
      estado: "programado",
    })
    .eq("id", id)
    .eq("tenant_id", tenantId);
  if (errorProgramar) return Response.json({ error: errorProgramar.message }, { status: 500 });

  if (accion === "programar") return Response.json({ contenido: await responder() });

  const resultado = await procesarPublicacion(id, { ahora: true });
  return Response.json({ contenido: await responder(), resultado });
}
