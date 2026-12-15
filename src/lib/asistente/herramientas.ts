import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
// Los helpers de herramientas del SDK trabajan con zod v4 (ver extraccion.ts).
import { z } from "zod/v4";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  fetchForecast,
  fetchProjects,
  fetchProjectTasks,
  type KaneoConfig,
} from "@/lib/kaneo/client";
import { getKaneoConfigForTenant } from "@/lib/kaneo/tenant-config";
import { fetchInsights, fetchMonedaCuentaAnuncios, type MetaConexion } from "@/lib/meta/client";
import { contextoKaneo } from "@/lib/propuestas/procesar";
import { insertarPropuesta, type Solicitud } from "@/lib/propuestas/insertar";
import { avanceDeProyectos, clientesDeProyectos, tareasAbiertasDe } from "./kaneoDirecto";
import { fechaValida } from "@/lib/propuestas/schemas";
import {
  enfoqueLimitaProyectos,
  enfoqueVeCarga,
  enfoqueVeParrilla,
  enfoqueVePauta,
  proyectoVisible,
  type Enfoque,
  type ProyectoFoco,
} from "./enfoque";
import {
  cancelarRecordatorio,
  crearRecordatorio,
  listarRecordatorios,
  type QuienProgramaWa,
} from "@/lib/whatsapp/recordatorios";

// Qué datos puede tocar el asistente. Lo decide el servidor según quién
// pregunta y desde dónde (dashboard, chat 1 a 1 o grupo); nunca el modelo.
// En un grupo de cliente no existe ninguna herramienta que lea datos de otro
// cliente o del equipo: el bloqueo no depende de que la IA obedezca.
export type Alcance =
  | {
      tipo: "interno";
      rol: "admin" | "pm" | "equipo";
      kaneoUserId: string | null;
      // En un grupo: de qué se habla ahí (ver enfoque.ts). Sin valor, "todo".
      enfoque?: Enfoque;
      // En un grupo: proyectos elegidos en /whatsapp. Si hay, solo esos.
      proyectos?: ProyectoFoco[] | null;
    }
  | {
      tipo: "cliente";
      clienteNombre: string;
      // Cuentas de Meta de esta marca (el portal puede tener varias; un
      // grupo de WhatsApp, una). Las pone el servidor, nunca el modelo.
      metaConexionIds: string[];
      tenantClienteId: string | null;
      // Proyectos de Kaneo de esta marca (los elige JM en /whatsapp o salen
      // de su portal). El cliente solo puede preguntar por estos.
      kaneoProyectoIds: string[];
    };

export type ContextoAsistente = {
  // Tenant de ASYGNUZ (la agencia), dueño de Kaneo, reuniones y propuestas.
  tenantId: string;
  alcance: Alcance;
  origenPropuesta: "chat" | "whatsapp" | "portal";
  // Lectura de conexiones de Meta: con la sesión en el dashboard, o por el
  // tenant de ASYGNUZ desde WhatsApp (no hay sesión).
  meta: {
    listar: () => Promise<MetaConexion[]>;
    leer: (id: string) => Promise<MetaConexion | null>;
  };
  // Solo desde WhatsApp: dónde se está hablando y quién de la lista escribe.
  // Con esto se programan recordatorios en ese mismo chat.
  whatsapp?: { chatJid: string; grupoId: string | null; persona: QuienProgramaWa | null };
  // Quién está pidiendo y desde dónde: queda en la solicitud de Aprobaciones.
  solicitud?: Solicitud;
};

// Una herramienta que falla le devuelve el motivo al modelo en vez de cortar
// la conversación: así puede decirle a la persona qué no pudo consultar.
async function seguro(nombre: string, fn: () => Promise<string>): Promise<string> {
  try {
    return await fn();
  } catch (err) {
    console.error(`[asistente] ${nombre}`, err);
    return `No pude consultar esto (${nombre}). Dile a la persona que falló y sigue con lo que tengas.`;
  }
}

const numero = (v: string | undefined) => (v === undefined ? null : Number(v));

async function resumenPauta(conexion: MetaConexion, desde?: string, hasta?: string): Promise<string> {
  if (!conexion.ad_account_id) return `${conexion.cliente_nombre} no tiene cuenta de anuncios conectada.`;
  const conFechas = fechaValida(desde) && fechaValida(hasta);
  const [filas, moneda] = await Promise.all([
    fetchInsights(conexion, conFechas ? { since: desde, until: hasta } : {}),
    fetchMonedaCuentaAnuncios(conexion),
  ]);
  return JSON.stringify({
    cliente: conexion.cliente_nombre,
    moneda,
    periodo: conFechas ? { desde, hasta } : "últimos 30 días",
    campanas: filas.map((f) => ({
      campana: f.campaign_name,
      gasto: numero(f.spend),
      alcance: numero(f.reach),
      impresiones: numero(f.impressions),
      clics: numero(f.clicks),
      ctr: numero(f.ctr),
      cpc: numero(f.cpc),
      cpm: numero(f.cpm),
      frecuencia: numero(f.frequency),
      acciones: (f.actions ?? [])
        .filter((a) => Number(a.value) > 0)
        .slice(0, 8)
        .map((a) => ({ tipo: a.action_type, valor: Number(a.value) })),
    })),
  });
}

function isoBogota(desplazamientoDias = 0): string {
  return new Date(Date.now() - 5 * 3600_000 + desplazamientoDias * 86400_000).toISOString().slice(0, 10);
}

const escaparLike = (t: string) => t.replace(/[%_\\]/g, "\\$&");

const periodo = {
  desde: z.string().optional().describe("AAAA-MM-DD"),
  hasta: z.string().optional().describe("AAAA-MM-DD"),
};

export function herramientasAsistente(ctx: ContextoAsistente, propuestasCreadas: string[]) {
  let kaneo: Promise<{ config: KaneoConfig; workspaceId: string }> | null = null;
  const kaneoDelTenant = () => (kaneo ??= getKaneoConfigForTenant(ctx.tenantId));

  async function guardarPropuesta(t: {
    titulo: string;
    descripcion: string;
    proyecto_id?: string | null;
    responsable_id?: string | null;
    fecha_limite?: string | null;
    prioridad?: "no-priority" | "low" | "medium" | "high" | "urgent";
  }) {
    if (!t.titulo.trim()) return "Falta el título.";
    const { proyectos, personas } = await contextoKaneo(ctx.tenantId);
    const { error } = await insertarPropuesta(
      createAdminClient(),
      {
        tenant_id: ctx.tenantId,
        origen: ctx.origenPropuesta,
        titulo: t.titulo.trim().slice(0, 200),
        descripcion: t.descripcion.trim().slice(0, 2000),
        kaneo_project_id: proyectos.some((p) => p.id === t.proyecto_id) ? t.proyecto_id : null,
        kaneo_user_id: personas.some((p) => p.id === t.responsable_id) ? t.responsable_id : null,
        fecha_limite: fechaValida(t.fecha_limite) ? t.fecha_limite : null,
        prioridad: t.prioridad ?? "no-priority",
      },
      ctx.solicitud
    );
    if (error) throw error;
    propuestasCreadas.push(t.titulo.trim());
    // Al cliente no se le habla de Kaneo ni de la bandeja interna.
    return ctx.alcance.tipo === "cliente"
      ? "Listo: el pedido quedó anotado y el equipo de ASYGNUZ lo revisa."
      : "Listo: quedó en la bandeja de aprobaciones. Aún no está en Kaneo; el PM la revisa.";
  }

  // Recordatorios: solo por WhatsApp y solo para el equipo (en un grupo de
  // cliente los programa alguien del equipo, nunca el cliente).
  function herramientasRecordatorio() {
    const wa = ctx.whatsapp;
    const persona = wa?.persona;
    if (!wa || !persona || persona.rol === "cliente") return [];
    const crear = betaZodTool({
      name: "crear_recordatorio",
      description:
        "Programa un recordatorio que el bot publica a la hora indicada en este mismo chat, etiquetando a las personas que digan. Úsala cuando pidan 'recuérdame', 'recuérdale a', 'avísale a' o algo parecido con una fecha u hora.",
      inputSchema: z.object({
        fecha_hora: z.string().describe("Fecha y hora de Colombia, formato AAAA-MM-DD HH:MM en 24 horas. Si no dicen hora, usa 08:00."),
        texto: z.string().describe("Qué hay que recordar, corto y claro, como se le diría a la persona"),
        mencionar: z
          .array(z.string())
          .optional()
          .describe("Nombres de las personas a etiquetar tal como los dijeron. Para quien lo pide, 'yo'."),
        repetir: z.enum(["diario", "lunes_a_viernes", "semanal", "mensual"]).nullable().optional(),
        en_privado: z.boolean().optional().describe("true si lo quiere por chat privado y no en este chat"),
      }),
      run: (r) => seguro("crear_recordatorio", () => crearRecordatorio({ chatJid: wa.chatJid, grupoId: wa.grupoId }, persona, r)),
    });
    const listar = betaZodTool({
      name: "mis_recordatorios",
      description: "Recordatorios pendientes que programó esta persona o que están programados en este chat, con su id.",
      inputSchema: z.object({}),
      run: () => seguro("mis_recordatorios", () => listarRecordatorios(persona, wa.chatJid)),
    });
    const cancelar = betaZodTool({
      name: "cancelar_recordatorio",
      description: "Cancela un recordatorio pendiente por su id (sácalo antes con mis_recordatorios).",
      inputSchema: z.object({ id: z.string() }),
      run: ({ id }) => seguro("cancelar_recordatorio", () => cancelarRecordatorio(persona, id)),
    });
    return [crear, listar, cancelar];
  }

  // ---------- Grupo de WhatsApp o portal de un cliente: solo sus datos ----------
  if (ctx.alcance.tipo === "cliente") {
    const alcance = ctx.alcance;

    const pautaDeLaMarca = betaZodTool({
      name: "pauta_de_la_marca",
      description: `Resultados de Meta Ads de ${alcance.clienteNombre} por campaña. Sin fechas, trae los últimos 30 días.`,
      inputSchema: z.object(periodo),
      run: ({ desde, hasta }) =>
        seguro("pauta_de_la_marca", async () => {
          if (alcance.metaConexionIds.length === 0) return "Esta marca no tiene una cuenta de Meta asociada.";
          const resumenes: string[] = [];
          for (const id of alcance.metaConexionIds) {
            const conexion = await ctx.meta.leer(id);
            if (conexion) resumenes.push(await resumenPauta(conexion, desde, hasta));
          }
          if (resumenes.length === 0) return "No encontré la cuenta de Meta de esta marca.";
          return resumenes.length === 1 ? resumenes[0] : `[${resumenes.join(",")}]`;
        }),
    });

    const estadoDePiezas = betaZodTool({
      name: "estado_de_piezas",
      description: `Parrilla de contenido de ${alcance.clienteNombre}: cada pieza con título, formato, estado (grabación, edición, revisión, publicado) y fecha de publicación. Solo lectura.`,
      inputSchema: z.object({}),
      run: () =>
        seguro("estado_de_piezas", async () => {
          if (!alcance.tenantClienteId) return "Esta marca no tiene un portal de cliente asociado.";
          const { data, error } = await createAdminClient()
            .from("portal_contenido")
            .select("titulo, tipo, estado, fecha_publicacion")
            .eq("tenant_id", alcance.tenantClienteId)
            .eq("visible_cliente", true)
            .order("fecha_publicacion", { ascending: true, nullsFirst: false })
            .limit(60);
          if (error) throw error;
          return JSON.stringify(data ?? []);
        }),
    });

    const avanceDelProyecto = betaZodTool({
      name: "avance_del_proyecto",
      description: `Avance del trabajo de ASYGNUZ para ${alcance.clienteNombre}: porcentaje, tareas en curso, en revisión, atrasadas y próximas entregas (14 días).`,
      inputSchema: z.object({}),
      run: () =>
        seguro("avance_del_proyecto", async () => {
          if (alcance.kaneoProyectoIds.length === 0) {
            return "Esta marca todavía no tiene un proyecto conectado. Dile que el equipo le cuenta el avance directamente.";
          }
          return JSON.stringify(await avanceDeProyectos(ctx.tenantId, alcance.kaneoProyectoIds));
        }),
    });

    const anotarPedido = betaZodTool({
      name: "anotar_pedido",
      description:
        "Anota un pedido del cliente (un cambio, una pieza, algo que el equipo debe hacer). Queda para que el equipo lo revise; no promete fechas.",
      inputSchema: z.object({
        titulo: z.string().describe("Empieza con un verbo en infinitivo, máximo 80 caracteres"),
        descripcion: z.string().describe("Lo que pidió el cliente, en sus palabras, máximo 3 líneas"),
      }),
      run: (t) =>
        seguro("anotar_pedido", () =>
          guardarPropuesta({
            titulo: t.titulo,
            descripcion: `${alcance.clienteNombre}: ${t.descripcion}`,
            // Con un solo proyecto, el pedido llega a Aprobaciones ya ubicado.
            proyecto_id: alcance.kaneoProyectoIds.length === 1 ? alcance.kaneoProyectoIds[0] : null,
          })
        ),
    });

    const misPedidos = betaZodTool({
      name: "mis_pedidos",
      description: `Pedidos que ${alcance.clienteNombre} le ha hecho al equipo (por WhatsApp o el portal) en los últimos 60 días y en qué van.`,
      inputSchema: z.object({}),
      run: () =>
        seguro("mis_pedidos", async () => {
          const admin = createAdminClient();
          // Los pedidos se guardan como "Marca: lo que pidió". El nombre del
          // grupo y el del portal pueden no ser idénticos: se buscan los dos.
          const nombres = new Set([alcance.clienteNombre.trim()]);
          if (alcance.tenantClienteId) {
            const { data } = await admin.from("tenants").select("nombre").eq("id", alcance.tenantClienteId).maybeSingle();
            if (data?.nombre) nombres.add((data.nombre as string).trim());
          }
          const desde = new Date(Date.now() - 60 * 86400_000).toISOString();
          const filas = (
            await Promise.all(
              [...nombres].filter(Boolean).map(async (n) => {
                const { data, error } = await admin
                  .from("ia_propuestas")
                  .select("id, titulo, estado, creado_en")
                  .eq("tenant_id", ctx.tenantId)
                  .in("origen", ["whatsapp", "portal"])
                  .ilike("descripcion", `${escaparLike(n)}:%`)
                  .gte("creado_en", desde)
                  .order("creado_en", { ascending: false })
                  .limit(30);
                if (error) throw error;
                return data ?? [];
              })
            )
          ).flat();
          const unicos = [...new Map(filas.map((f) => [f.id, f])).values()];
          // Al cliente no se le dice "descartada" ni el motivo: es interno.
          const estado: Record<string, string> = {
            pendiente: "en revisión del equipo",
            aprobada: "aprobado, ya está en el plan de trabajo",
            descartada: "revisado por el equipo",
            error: "en revisión del equipo",
          };
          return JSON.stringify(
            unicos.map((f) => ({ pedido: f.titulo, estado: estado[f.estado as string] ?? "en revisión", fecha: (f.creado_en as string).slice(0, 10) }))
          );
        }),
    });

    return [pautaDeLaMarca, avanceDelProyecto, estadoDePiezas, misPedidos, anotarPedido, ...herramientasRecordatorio()];
  }

  // ---------- Equipo interno ----------
  const alcance = ctx.alcance;
  const enfoque: Enfoque = alcance.enfoque ?? "todo";
  const veDinero = (alcance.rol === "admin" || alcance.rol === "pm") && enfoqueVePauta(enfoque);
  const foco = alcance.proyectos?.length ? alcance.proyectos : null;
  const enEnfoque = (p: { id: string; nombre: string }) => proyectoVisible(p, enfoque, foco);
  const limitaProyectos = Boolean(foco) || enfoqueLimitaProyectos(enfoque);
  const fueraDeEnfoque = foco
    ? `En este grupo solo se ven estos proyectos: ${foco.map((p) => p.nombre).join(", ")}.`
    : enfoque === "marketing"
      ? "En este grupo solo se ven proyectos de marketing ([Growth])."
      : "En este grupo solo se ven proyectos de software ([Software]).";
  // Con proyectos elegidos, la parrilla y la pauta son solo las de los
  // clientes conectados a esos proyectos (por su portal).
  let clientesFoco: ReturnType<typeof clientesDeProyectos> | null = null;
  const clientesDelFoco = () => (clientesFoco ??= clientesDeProyectos(foco ? foco.map((p) => p.id) : []));
  const sinClienteEnFoco =
    "Los proyectos de este grupo no están conectados al portal de ningún cliente, así que aquí no hay parrilla ni pauta que mostrar.";

  // Proyectos y personas de Kaneo, ya filtrados por el enfoque del grupo.
  let contextoFiltrado: ReturnType<typeof contextoKaneo> | null = null;
  const kaneoDelEnfoque = () =>
    (contextoFiltrado ??= contextoKaneo(ctx.tenantId).then((c) => ({
      ...c,
      proyectos: c.proyectos.filter(enEnfoque),
    })));

  const proyectosYPersonas = betaZodTool({
    name: "proyectos_y_personas",
    description:
      "Lista los proyectos activos y las personas del equipo en Kaneo, con sus ids. Úsala antes de consultar las tareas de un proyecto o de proponer una tarea.",
    inputSchema: z.object({}),
    run: () => seguro("proyectos_y_personas", async () => JSON.stringify(await kaneoDelEnfoque())),
  });

  const tareasDeProyecto = betaZodTool({
    name: "tareas_de_proyecto",
    description:
      "Tareas de un proyecto de Kaneo con número, título, estado, prioridad, responsable y fecha límite. Por defecto solo las abiertas.",
    inputSchema: z.object({
      proyecto_id: z.string().describe("Id del proyecto, sacado de proyectos_y_personas"),
      incluir_cerradas: z.boolean().optional(),
    }),
    run: ({ proyecto_id, incluir_cerradas }) =>
      seguro("tareas_de_proyecto", async () => {
        const { config, workspaceId } = await kaneoDelTenant();
        const proyectos = await fetchProjects(config, workspaceId);
        const proyecto = proyectos.find((p) => p.id === proyecto_id);
        if (!proyecto) {
          return "Ese proyecto no existe en Kaneo. Usa proyectos_y_personas para ver los ids.";
        }
        if (!enEnfoque({ id: proyecto.id, nombre: proyecto.name })) return fueraDeEnfoque;
        const tareas = (await fetchProjectTasks(config, proyecto_id)).filter(
          (t) => incluir_cerradas || t.status !== "done"
        );
        return JSON.stringify({
          total: tareas.length,
          tareas: tareas.slice(0, 100).map((t) => ({
            numero: t.number,
            titulo: t.title,
            estado: t.status,
            prioridad: t.priority,
            responsable: t.assigneeName,
            fecha_limite: t.dueDate?.slice(0, 10) ?? null,
          })),
        });
      }),
  });

  const misTareas = betaZodTool({
    name: "mis_tareas",
    description: "Tareas abiertas de la persona que pregunta, en todos los proyectos, ordenadas por fecha límite.",
    inputSchema: z.object({}),
    run: () =>
      seguro("mis_tareas", async () => {
        if (!alcance.kaneoUserId) return "No sé cuál es tu usuario de Kaneo. Pídele a JM que lo asocie en la lista de WhatsApp.";
        const tareas = await tareasAbiertasDe(ctx.tenantId, alcance.kaneoUserId, enEnfoque);
        return JSON.stringify({ total: tareas.length, tareas: tareas.slice(0, 60) });
      }),
  });

  const cargaDelEquipo = betaZodTool({
    name: "carga_del_equipo",
    description:
      "Carga de trabajo del equipo según Kaneo para los próximos días: por persona, tareas próximas, vencidas, utilización y estado (ok, tight = justo, overloaded = sobrecargado).",
    inputSchema: z.object({
      dias: z.number().int().min(1).max(60).optional().describe("Ventana en días; por defecto la de Kaneo"),
    }),
    run: ({ dias }) =>
      seguro("carga_del_equipo", async () => {
        const { config, workspaceId } = await kaneoDelTenant();
        const f = await fetchForecast(config, workspaceId, dias);
        return JSON.stringify({
          ventana_dias: f.windowDays,
          equipo: { proximas: f.team.upcoming, vencidas: f.team.overdue, utilizacion: f.team.utilization, estado: f.team.status },
          personas: f.people.map((p) => ({
            nombre: p.userName,
            proximas: p.upcoming,
            vencidas: p.overdue,
            utilizacion: p.utilization,
            estado: p.status,
          })),
          sin_asignar: f.unassigned,
          cumplimiento_a_tiempo_pct: f.scheduleReliability.onTimePercentage,
        });
      }),
  });

  const reunionesRecientes = betaZodTool({
    name: "reuniones_recientes",
    description:
      "Actas de las últimas reuniones y resúmenes diarios de los grupos de WhatsApp: título, fecha, resumen, decisiones y pendientes. Puedes filtrar por una palabra del título (por ejemplo el nombre del cliente o del grupo).",
    inputSchema: z.object({
      buscar: z.string().optional(),
      limite: z.number().int().min(1).max(10).optional(),
    }),
    run: ({ buscar, limite }) =>
      seguro("reuniones_recientes", async () => {
        let consulta = createAdminClient()
          .from("ia_reuniones")
          .select("titulo, fecha, origen, acta")
          .eq("tenant_id", ctx.tenantId)
          .eq("estado", "lista")
          .order("creado_en", { ascending: false })
          .limit(limite ?? 5);
        if (buscar?.trim()) {
          consulta = consulta.ilike("titulo", `%${buscar.trim().replace(/[%_\\]/g, "\\$&")}%`);
        }
        const { data, error } = await consulta;
        if (error) throw error;
        return JSON.stringify(data ?? []);
      }),
  });

  const proponerTarea = betaZodTool({
    name: "proponer_tarea",
    description:
      "Deja una tarea propuesta en la bandeja de aprobaciones. No la crea en Kaneo: el PM la revisa y la aprueba. Úsala cuando la persona pida crear, anotar o asignar una tarea.",
    inputSchema: z.object({
      titulo: z.string().describe("Empieza con un verbo en infinitivo, máximo 80 caracteres"),
      descripcion: z.string().describe("Máximo 3 líneas de contexto"),
      proyecto_id: z.string().nullable(),
      responsable_id: z.string().nullable(),
      fecha_limite: z.string().nullable().describe("AAAA-MM-DD o null"),
      prioridad: z.enum(["no-priority", "low", "medium", "high", "urgent"]),
    }),
    run: (t) =>
      seguro("proponer_tarea", async () => {
        if (limitaProyectos && t.proyecto_id) {
          const { proyectos } = await kaneoDelEnfoque();
          if (!proyectos.some((p) => p.id === t.proyecto_id)) return fueraDeEnfoque;
        }
        // Grupo de un solo proyecto: la tarea va a ese si no dijeron otro.
        return guardarPropuesta({ ...t, proyecto_id: t.proyecto_id ?? (foco?.length === 1 ? foco[0].id : null) });
      }),
  });

  const parrilla = betaZodTool({
    name: "parrilla",
    description:
      "Parrilla de contenido de los clientes: pieza, cliente, formato, plataforma, fecha y hora de publicación, estado (idea, grabacion, edicion, revision, por_publicar, programado, publicado) y aprobación del cliente. Sin fechas trae desde ayer hasta 14 días adelante. Solo lectura.",
    inputSchema: z.object({
      cliente: z.string().optional().describe("Nombre o parte del nombre del cliente"),
      ...periodo,
      // Los 7 estados de la parrilla v4 (ESTADOS_CONTENIDO): antes solo 4 y no se podía filtrar "por publicar".
      estado: z.enum(["idea", "grabacion", "edicion", "revision", "por_publicar", "programado", "publicado"]).optional(),
    }),
    run: ({ cliente, desde, hasta, estado }) =>
      seguro("parrilla", async () => {
        const admin = createAdminClient();
        let tenantIds: string[] | null = null;
        if (foco) {
          tenantIds = (await clientesDelFoco()).tenantIds;
          if (!tenantIds.length) return sinClienteEnFoco;
        }
        if (cliente?.trim()) {
          const { data } = await admin
            .from("tenants")
            .select("id")
            .ilike("nombre", `%${escaparLike(cliente.trim())}%`)
            .neq("id", ctx.tenantId);
          const encontrados = data?.map((t) => t.id as string).filter((id) => !tenantIds || tenantIds.includes(id)) ?? [];
          if (!encontrados.length) {
            return foco ? fueraDeEnfoque : "No encontré un cliente con ese nombre en el portal.";
          }
          tenantIds = encontrados;
        }
        let consulta = admin
          .from("portal_contenido")
          .select("*, tenants(nombre)")
          .gte("fecha_publicacion", fechaValida(desde) ? desde : isoBogota(-1))
          .lte("fecha_publicacion", fechaValida(hasta) ? hasta : isoBogota(14))
          .order("fecha_publicacion")
          .limit(120);
        if (tenantIds) consulta = consulta.in("tenant_id", tenantIds);
        if (estado) consulta = consulta.eq("estado", estado);
        const { data, error } = await consulta;
        if (error) throw error;
        return JSON.stringify(
          (data ?? []).map((p) => ({
            cliente: (p.tenants as { nombre?: string } | null)?.nombre ?? null,
            pieza: p.titulo,
            formato: p.tipo ?? null,
            plataforma: p.plataforma ?? null,
            fecha: p.fecha_publicacion,
            hora: p.hora ?? null,
            estado: p.estado,
            aprobacion_cliente: p.aprobacion_cliente ?? null,
            campana: p.campana ?? null,
          }))
        );
      }),
  });

  const aprobaciones = betaZodTool({
    name: "aprobaciones",
    description:
      "Lee la bandeja de Aprobaciones: tareas propuestas (de reuniones, del chat y pedidos de clientes) que Manuel aprueba en el dashboard antes de pasar a Kaneo. Trae título, proyecto, responsable, fecha límite, origen y estado. Por defecto las pendientes. Solo lectura.",
    inputSchema: z.object({
      estado: z.enum(["pendiente", "aprobada", "descartada"]).optional(),
      dias: z.number().int().min(1).max(90).optional().describe("Para aprobadas o descartadas: cuántos días atrás (14 por defecto)"),
    }),
    run: ({ estado, dias }) =>
      seguro("aprobaciones", async () => {
        const { proyectos, personas } = await kaneoDelEnfoque();
        const elegido = estado ?? "pendiente";
        let consulta = createAdminClient()
          .from("ia_propuestas")
          .select("titulo, descripcion, estado, origen, kaneo_project_id, kaneo_user_id, responsable_mencionado, fecha_limite, prioridad, creado_en, decidido_en")
          .eq("tenant_id", ctx.tenantId)
          .eq("estado", elegido)
          .order("creado_en", { ascending: false })
          .limit(60);
        if (elegido !== "pendiente") {
          consulta = consulta.gte("creado_en", new Date(Date.now() - (dias ?? 14) * 86400_000).toISOString());
        }
        if (limitaProyectos) {
          if (!proyectos.length) return JSON.stringify({ total: 0, propuestas: [] });
          consulta = consulta.in("kaneo_project_id", proyectos.map((p) => p.id));
        }
        const { data, error } = await consulta;
        if (error) throw error;
        const proyecto = new Map(proyectos.map((p) => [p.id, p.nombre]));
        const persona = new Map(personas.map((p) => [p.id, p.nombre]));
        return JSON.stringify({
          total: data?.length ?? 0,
          propuestas: (data ?? []).map((p) => ({
            titulo: p.titulo,
            detalle: (p.descripcion as string).slice(0, 240),
            proyecto: p.kaneo_project_id ? proyecto.get(p.kaneo_project_id as string) ?? null : null,
            responsable: p.kaneo_user_id ? persona.get(p.kaneo_user_id as string) ?? null : p.responsable_mencionado,
            fecha_limite: p.fecha_limite,
            prioridad: p.prioridad,
            origen: p.origen,
            propuesta_el: (p.creado_en as string).slice(0, 10),
            decidida_el: p.decidido_en ? (p.decidido_en as string).slice(0, 10) : null,
          })),
        });
      }),
  });

  const herramientas = [
    proyectosYPersonas,
    tareasDeProyecto,
    misTareas,
    // La carga es de todo el equipo: no va en un grupo de pocos proyectos.
    ...(enfoqueVeCarga(enfoque) && !foco ? [cargaDelEquipo] : []),
    reunionesRecientes,
    proponerTarea,
    ...(enfoqueVeParrilla(enfoque) ? [parrilla] : []),
    aprobaciones,
    ...herramientasRecordatorio(),
  ];
  if (!veDinero) return herramientas;

  const clientesConPauta = betaZodTool({
    name: "clientes_con_pauta",
    description: "Clientes con cuenta de Meta conectada al dashboard: id de la conexión, nombre y si tienen cuenta de anuncios.",
    inputSchema: z.object({}),
    run: () =>
      seguro("clientes_con_pauta", async () => {
        let conexiones = await ctx.meta.listar();
        if (foco) {
          const { metaConexionIds } = await clientesDelFoco();
          if (!metaConexionIds.length) return sinClienteEnFoco;
          conexiones = conexiones.filter((c) => metaConexionIds.includes(c.id));
        }
        return JSON.stringify(
          conexiones.map((c) => ({ id: c.id, cliente: c.cliente_nombre, tiene_anuncios: Boolean(c.ad_account_id) }))
        );
      }),
  });

  const pautaDeCliente = betaZodTool({
    name: "pauta_de_cliente",
    description:
      "Resultados de Meta Ads de un cliente por campaña en un periodo: gasto, alcance, impresiones, clics, CTR, CPC, CPM, frecuencia y acciones (leads, mensajes, compras). Sin fechas, trae los últimos 30 días.",
    inputSchema: z.object({
      conexion_id: z.string().describe("Id de la conexión, sacado de clientes_con_pauta"),
      ...periodo,
    }),
    run: ({ conexion_id, desde, hasta }) =>
      seguro("pauta_de_cliente", async () => {
        if (foco && !(await clientesDelFoco()).metaConexionIds.includes(conexion_id)) return fueraDeEnfoque;
        const conexion = await ctx.meta.leer(conexion_id);
        if (!conexion) return "No encontré esa conexión. Usa clientes_con_pauta para ver los ids.";
        return resumenPauta(conexion, desde, hasta);
      }),
  });

  return [...herramientas, clientesConPauta, pautaDeCliente];
}
