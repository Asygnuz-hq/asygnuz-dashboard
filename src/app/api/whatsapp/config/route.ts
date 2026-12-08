import { createAdminClient } from "@/lib/supabase/admin";
import { proyectoEnEnfoque } from "@/lib/asistente/enfoque";
import { requireAsygnuzAdmin } from "@/lib/portal/adminAuth";
import { ASYGNUZ_TENANT_ID } from "@/lib/constantes";
import { contextoKaneo } from "@/lib/propuestas/procesar";
import { idDeJid } from "@/lib/whatsapp/evento";

const TENANT = ASYGNUZ_TENANT_ID;

// GET /api/whatsapp/config
// Todo lo que muestra /whatsapp. Solo quien gestiona portales (JM): la lista
// de personas decide quién puede preguntarle al asistente.
export async function GET() {
  const auth = await requireAsygnuzAdmin();
  if (auth instanceof Response) return auth;

  const admin = createAdminClient();
  const hace7dias = new Date(Date.now() - 7 * 86400_000).toISOString();
  const [personas, grupos, recientes, conexiones, tenants] = await Promise.all([
    admin
      .from("wa_personas")
      // "*": tenant_cliente_id no existe hasta correr su SQL.
      .select("*")
      .eq("tenant_id", TENANT)
      .order("nombre"),
    admin
      .from("wa_grupos")
      // "*": kaneo_project_id no existe hasta correr su SQL.
      .select("*")
      .eq("tenant_id", TENANT)
      .order("creado_en", { ascending: false }),
    admin
      .from("wa_mensajes")
      .select("autor_jid, autor_telefono, autor_nombre")
      .eq("tenant_id", TENANT)
      .eq("del_bot", false)
      .gte("enviado_en", hace7dias)
      .limit(3000),
    admin.from("meta_conexiones").select("id, cliente_nombre").eq("tenant_id", TENANT).order("cliente_nombre"),
    admin.from("tenants").select("id, nombre").neq("id", TENANT).order("nombre"),
  ]);
  const { data: portalProyectos } = await admin.from("portal_kaneo_proyectos").select("tenant_id, kaneo_project_nombre");
  const proyectosPorPortal: Record<string, string[]> = {};
  for (const f of portalProyectos ?? []) {
    (proyectosPorPortal[f.tenant_id as string] ??= []).push(f.kaneo_project_nombre as string);
  }
  const fallo = personas.error ?? grupos.error ?? recientes.error;
  if (fallo) return Response.json({ error: fallo.message }, { status: 500 });

  // Quién escribió esta semana y no está en la lista: así se agrega fácil.
  const conocidos = new Set(
    (personas.data ?? []).flatMap((p) => [p.telefono, p.lid].filter((v): v is string => Boolean(v)))
  );
  const desconocidos = new Map<string, { id: string; esTelefono: boolean; nombre: string | null; mensajes: number }>();
  for (const r of recientes.data ?? []) {
    const id = r.autor_telefono ?? idDeJid(r.autor_jid);
    if (!id || conocidos.has(id)) continue;
    const actual = desconocidos.get(id);
    if (actual) actual.mensajes++;
    else desconocidos.set(id, { id, esTelefono: Boolean(r.autor_telefono), nombre: r.autor_nombre, mensajes: 1 });
  }

  let personasKaneo: { id: string; nombre: string }[] = [];
  let proyectosKaneo: { id: string; nombre: string }[] = [];
  try {
    ({ personas: personasKaneo, proyectos: proyectosKaneo } = await contextoKaneo(TENANT));
  } catch {
    // Sin Kaneo la página funciona igual; solo no se puede asociar usuario.
  }

  return Response.json({
    configurado: Boolean(
      process.env.EVOLUTION_API_URL &&
        process.env.EVOLUTION_API_KEY &&
        process.env.EVOLUTION_INSTANCIA &&
        process.env.WHATSAPP_WEBHOOK_SECRET
    ),
    personas: personas.data ?? [],
    grupos: grupos.data ?? [],
    desconocidos: [...desconocidos.values()].sort((a, b) => b.mensajes - a.mensajes).slice(0, 30),
    conexiones: conexiones.data ?? [],
    tenants: tenants.data ?? [],
    personasKaneo,
    proyectosKaneo,
    proyectosPorPortal,
    // Qué proyectos ve un grupo de marketing y uno de software (por prefijo).
    proyectosPorEnfoque: {
      marketing: proyectosKaneo.filter((p) => proyectoEnEnfoque(p.nombre, "marketing")).map((p) => p.nombre),
      software: proyectosKaneo.filter((p) => proyectoEnEnfoque(p.nombre, "software")).map((p) => p.nombre),
    },
  });
}
