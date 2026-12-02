import { createClient } from "@/lib/supabase/server";
import { bloqueoMfa } from "@/lib/api/mfa";
import { validarState } from "@/lib/metaState";
import {
  exchangeCodeForToken,
  exchangeForLongLivedToken,
  fetchCuentasDisponibles,
  fechaExpiracion,
} from "@/lib/meta/client";

// Meta redirige aquí después de que el cliente autoriza el login. Cambia el
// código por un token de larga duración (~60 días), detecta las cuentas de
// anuncios a las que tiene acceso esa persona y las deja guardadas
// temporalmente en meta_conexiones_pendientes — no se guarda ninguna todavía
// porque la misma cuenta de Facebook puede tener acceso a varios portafolios
// de Business Manager distintos (ej. el de un cliente, el de otro negocio),
// y hay que dejar elegir cuál es la correcta en /metricas/clientes/elegir.
export async function GET(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    // Meta nos devuelve por navegación del navegador, no por fetch: un JSON
    // 401 acá es una pantalla en blanco sin salida. Esta ruta además no pasa
    // por el proxy (src/proxy.ts excluye /api/), así que es la única que
    // puede llegar sin sesión aunque la persona creyera tenerla. Se manda a
    // iniciar sesión y se vuelve a /metricas/clientes para reintentar.
    // El code de Meta NO se arrastra en la URL: es de un solo uso y ya quedó
    // atado a un state que vence, así que la conexión se reinicia limpia.
    return Response.redirect(
      new URL(
        `/login?volver=${encodeURIComponent("/metricas/clientes")}&motivo=${encodeURIComponent(
          "Se venció la sesión durante la conexión con Meta. Entra y vuelve a conectar."
        )}`,
        request.url
      ),
      302
    );
  }
  const bloqueo = await bloqueoMfa(supabase);
  if (bloqueo) return bloqueo;

  const { searchParams } = new URL(request.url);
  const code = searchParams.get("code");
  const state = searchParams.get("state");
  const errorMeta = searchParams.get("error_description") ?? searchParams.get("error");

  if (errorMeta) {
    return Response.redirect(
      new URL(`/metricas/clientes?error=${encodeURIComponent(errorMeta)}`, request.url),
      302
    );
  }
  if (!code || !state) {
    return Response.json({ error: "Falta el código o el state de Meta." }, { status: 400 });
  }

  const estadoValido = await validarState(state);
  if (!estadoValido) {
    return Response.json({ error: "State inválido o vencido. Vuelve a iniciar la conexión." }, { status: 400 });
  }
  const { clienteNombre } = estadoValido;

  try {
    const shortLivedToken = await exchangeCodeForToken(code);
    const { access_token, expires_in } = await exchangeForLongLivedToken(shortLivedToken);
    const cuentas = await fetchCuentasDisponibles(access_token);

    if (cuentas.length === 0) {
      return Response.redirect(
        new URL(
          `/metricas/clientes?error=${encodeURIComponent(
            "No se encontró ninguna cuenta de anuncios asociada a ese login."
          )}`,
          request.url
        ),
        302
      );
    }

    const expiraEn = fechaExpiracion(expires_in);

    const { data: pendiente, error: dbError } = await supabase
      .from("meta_conexiones_pendientes")
      .insert({
        cliente_nombre: clienteNombre,
        access_token,
        token_expira_en: expiraEn,
        cuentas,
        conectado_por: user.id,
      })
      .select("id")
      .single();

    if (dbError) throw new Error(dbError.message);

    return Response.redirect(
      new URL(`/metricas/clientes/elegir?pendiente=${pendiente.id}`, request.url),
      302
    );
  } catch (err) {
    const mensaje = err instanceof Error ? err.message : "Error desconocido conectando con Meta";
    return Response.redirect(
      new URL(`/metricas/clientes?error=${encodeURIComponent(mensaje)}`, request.url),
      302
    );
  }
}
