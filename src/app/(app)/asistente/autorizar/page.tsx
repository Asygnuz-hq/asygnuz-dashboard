import { createClient } from "@/lib/supabase/server";
import { validarPedido } from "@/lib/mcp/autorizacion";

export const dynamic = "force-dynamic";

// Pantalla de permiso del conector MCP: Claude manda aquí a la persona para
// que dé "Permitir". La sesión (y el 2FA) la exige el proxy antes de llegar.
export default async function AutorizarPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const params = await searchParams;
  const pedido = await validarPedido(params);

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const { data: puede } = await supabase.rpc("aprueba_propuestas");
  const nombre = (user?.user_metadata?.full_name as string | undefined) ?? user?.email ?? "";

  const caja = "glass rounded-2xl border border-border p-6 flex flex-col gap-4 max-w-lg w-full mx-auto mt-10";

  if ("error" in pedido) {
    return (
      <div className={caja}>
        <h1 className="font-display text-lg font-semibold">No se puede conectar</h1>
        <p className="text-sm text-muted">{pedido.error}</p>
      </div>
    );
  }
  if (puede !== true) {
    return (
      <div className={caja}>
        <h1 className="font-display text-lg font-semibold">Sin permiso</h1>
        <p className="text-sm text-muted">Tu cuenta no puede conectar el asistente con Claude. Pídeselo a Manuel.</p>
      </div>
    );
  }

  const regreso = new URL(pedido.redirectUri).host;
  const app = pedido.cliente.nombre || "Claude";

  return (
    <form method="post" action="/api/oauth/autorizar" className={caja}>
      <div className="flex flex-col gap-1">
        <h1 className="font-display text-lg font-semibold">{app} quiere usar el asistente de ASYGNUZ</h1>
        <p className="text-xs text-muted">
          Como {nombre}. Al aceptar, vuelves a {regreso}.
        </p>
      </div>
      <ul className="text-sm flex flex-col gap-1.5 list-disc pl-5">
        <li>
          Leer lo que tú ves en el dashboard: Kaneo, Aprobaciones, reuniones y parrilla; y según tus permisos, finanzas,
          nómina, CRM, portales de clientes, bandeja de Instagram y pauta.
        </li>
        <li>Proponer tareas: quedan en Aprobaciones hasta que las apruebes.</li>
        <li>No puede crear, cambiar, aprobar ni publicar nada.</li>
      </ul>
      <p className="text-[11px] text-muted">Puedes quitar el acceso cuando quieras en Asistente → Conectar con Claude.</p>
      {(["client_id", "redirect_uri", "code_challenge", "code_challenge_method", "response_type", "state"] as const).map(
        (k) => params[k] !== undefined && <input key={k} type="hidden" name={k} value={params[k]} />
      )}
      <div className="flex gap-2">
        <button
          type="submit"
          name="decision"
          value="permitir"
          className="px-4 py-2 text-xs font-semibold rounded-xl bg-foreground text-background hover:opacity-90"
        >
          Permitir
        </button>
        <button
          type="submit"
          name="decision"
          value="cancelar"
          className="px-4 py-2 text-xs font-semibold rounded-xl border border-border text-foreground hover:bg-foreground/5"
        >
          Cancelar
        </button>
      </div>
    </form>
  );
}
