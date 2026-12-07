-- ASYGNUZ Dashboard — Equipo en WhatsApp, contexto del asistente y accesos (2026-12-07)
-- Pega en Supabase → SQL Editor → Run. Seguro de repetir. No borra datos.
-- Requiere: schema-whatsapp-asistente.sql y schema-permisos-persona.sql
-- (este último va incluido al inicio del SQL completo que se pega).
--
-- Qué hace:
--  1) Registra al equipo en la lista del asistente de WhatsApp con su rol.
--  2) Crea asistente_conocimiento: el contexto fijo que el asistente sabe
--     siempre (equipo, procesos...). Se edita en /asistente/conocimiento.
--  3) Deja a socios y PM con su acceso al dashboard. Si a alguien le falta
--     la cuenta, la tabla final lo dice: créala y vuelve a correr esto.

-- =========================================================================
-- 1. Equipo en el asistente de WhatsApp
--    admin: todo · pm: todo (por WhatsApp no hay finanzas para nadie)
--    equipo: Kaneo, actas y resúmenes, sin pauta
-- =========================================================================
insert into public.wa_personas (tenant_id, telefono, nombre, rol, kaneo_user_id) values
  ('af1f801b-9da5-42e6-ba81-2920bd4f4c57', '573135375069', 'Juan Manuel Marín', 'admin', '3XF6DlFRWOclleu1bxJW7cCB4n6cANeU'),
  ('af1f801b-9da5-42e6-ba81-2920bd4f4c57', '573205389740', 'Andrés Agudelo', 'admin', '7018WF6hYYSPkGbWaHLBLJtkTxIsWL0l'),
  ('af1f801b-9da5-42e6-ba81-2920bd4f4c57', '573207688687', 'John Agudelo', 'admin', 'GryJ5yjY4pohMzO7QeLHCbrj03yByEO9'),
  ('af1f801b-9da5-42e6-ba81-2920bd4f4c57', '573176777441', 'Juan Pablo Ríos', 'admin', null),
  ('af1f801b-9da5-42e6-ba81-2920bd4f4c57', '573135384352', 'Manuel Alejandro Cardona', 'pm', 'GRAAf4X2dvpEfVfhLHOIEN9pyRDpdWrg'),
  ('af1f801b-9da5-42e6-ba81-2920bd4f4c57', '573023313543', 'Salomé Castro', 'equipo', null),
  ('af1f801b-9da5-42e6-ba81-2920bd4f4c57', '573206249948', 'Santiago Gallo', 'equipo', null),
  ('af1f801b-9da5-42e6-ba81-2920bd4f4c57', '573002566553', 'Nicolás Loaiza', 'equipo', 'idyY7hnNCvn3v5r4GvJkKALjdm4UBc8l'),
  ('af1f801b-9da5-42e6-ba81-2920bd4f4c57', '573152569327', 'Nicolás Cardona', 'equipo', null)
on conflict (tenant_id, telefono) do update
  set nombre = excluded.nombre,
      rol = excluded.rol,
      kaneo_user_id = coalesce(excluded.kaneo_user_id, public.wa_personas.kaneo_user_id),
      actualizado_en = now();

-- =========================================================================
-- 2. Contexto fijo del asistente
-- =========================================================================
create table if not exists public.asistente_conocimiento (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  titulo text not null check (char_length(titulo) between 1 and 120),
  contenido text not null check (char_length(contenido) between 1 and 6000),
  -- equipo: solo uso interno · clientes: portal y grupos de clientes · todos
  para text not null default 'equipo' check (para in ('equipo', 'clientes', 'todos')),
  activo boolean not null default true,
  orden integer not null default 100,
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now()
);
create index if not exists asistente_conocimiento_tenant on public.asistente_conocimiento (tenant_id, orden);

-- Solo el servidor la toca (las rutas comprueban que sea un admin de ASYGNUZ).
alter table public.asistente_conocimiento enable row level security;
revoke all on public.asistente_conocimiento from anon, authenticated;
grant all on public.asistente_conocimiento to service_role;

-- Contexto inicial: solo si todavía no hay nada (repetir el SQL no duplica).
insert into public.asistente_conocimiento (tenant_id, titulo, contenido, para, activo, orden)
select 'af1f801b-9da5-42e6-ba81-2920bd4f4c57', v.titulo, v.contenido, v.para, v.activo, v.orden
from (values
  (
    'Equipo y roles',
    $t$- Juan Manuel Marín (JM): socio. Dirige ASYGNUZ, administra el dashboard y aprueba tareas.
- Andrés Agudelo: socio.
- John Agudelo: socio.
- Juan Pablo Ríos: socio.
- Manuel Alejandro Cardona: Product Manager. Agenda las reuniones de trabajo, aprueba las tareas que salen de ellas y reparte el trabajo del equipo.
- Salomé Castro: diseñadora gráfica (piezas, carruseles, historias, artes).
- Santiago Gallo: diseñador y filmmaker (grabación, edición de video y reels).
- Nicolás Loaiza: desarrollador junior, enfocado en el Service Desk (soporte e incidencias de clientes).
- Nicolás Cardona: ciberseguridad.

Al proponer una tarea, sugiere responsable según el tipo de trabajo: diseño gráfico → Salomé; video y grabación → Santiago; soporte o incidencias de clientes → Nicolás Loaiza; seguridad → Nicolás Cardona; coordinación y prioridades → Manuel. Si no está claro, déjala sin responsable para que Manuel la asigne.$t$,
    'equipo', true, 10
  ),
  (
    'Cómo trabajamos',
    $t$- Las tareas nacen de las reuniones de trabajo (las notas de Gemini que llegan a la carpeta "Reuniones ASYGNUZ") y de pedidos explícitos de clientes por WhatsApp o por el portal.
- Toda tarea propuesta llega primero a Aprobaciones en el dashboard. Solo cuando la aprueban pasa a Kaneo, para que Kaneo quede limpio.
- Los grupos de WhatsApp dan un resumen diario; no crean tareas solos.
- Contenido: el equipo sube las piezas al portal del cliente, el cliente las aprueba allí y luego pasan a la parrilla como "Por publicar".
- Pauta: cada lunes sale el informe semanal por cliente y todos los días un vigía revisa las campañas.
- Las reuniones de trabajo las agenda Manuel desde la cuenta de reuniones; al cerrar, se dicen los compromisos con nombre y fecha.$t$,
    'equipo', true, 20
  ),
  (
    'Clientes activos (por completar)',
    $t$Escribe aquí cada cliente activo con una línea: nombre de la marca, qué le hacemos (pauta, contenido, web, soporte), quién lo lleva en el equipo y cualquier cosa que el asistente deba saber. Activa este tema cuando lo completes.$t$,
    'equipo', false, 30
  ),
  (
    'Servicios de ASYGNUZ (por completar)',
    $t$Describe los servicios de la agencia en lenguaje sencillo. No pongas precios ni tarifas aquí si este tema es visible para clientes. Activa este tema cuando lo completes.$t$,
    'todos', false, 40
  ),
  (
    'Cómo atendemos a los clientes',
    $t$- Para pedir un cambio o algo nuevo, el cliente lo escribe en su grupo de WhatsApp o en su portal; el equipo lo revisa y le confirma.
- Las piezas de contenido se aprueban en el portal, en la sección de aprobar. Allí el cliente puede aprobar o pedir cambios con un comentario.
- El asistente no promete fechas ni precios: eso lo confirma el equipo.$t$,
    'clientes', true, 50
  )
) as v(titulo, contenido, para, activo, orden)
where not exists (
  select 1 from public.asistente_conocimiento
  where tenant_id = 'af1f801b-9da5-42e6-ba81-2920bd4f4c57'
);

-- =========================================================================
-- 3. Accesos al dashboard
--    Socios: admin con todos los módulos. PM: todo menos Financiero y Nómina.
--    A JM no se le toca nada. Juan Pablo: cuando tenga cuenta, agrega su
--    correo en la lista y vuelve a correr el SQL.
-- =========================================================================
do $$
declare
  r record;
  v_user uuid;
begin
  for r in
    select * from (values
      ('andres.agudelo@asygnuz.com', 'admin', null::jsonb),
      ('johnaagudelo@gmail.com', 'admin', null::jsonb),
      -- ('CORREO_DE_JUAN_PABLO', 'admin', null::jsonb),
      ('macardonat@eafit.edu.co', 'miembro', '["marketing_pauta", "crm", "operacion", "portal_cliente"]'::jsonb)
    ) as t(correo, rol, modulos)
  loop
    select id into v_user from auth.users where lower(email) = lower(r.correo);
    if v_user is null then
      raise notice 'Falta crear la cuenta de %', r.correo;
      continue;
    end if;
    update public.profiles
      set tenant_id = 'af1f801b-9da5-42e6-ba81-2920bd4f4c57',
          rol = r.rol,
          modulos_permitidos = r.modulos,
          aprueba_propuestas = true
      where id = v_user;
    -- Para que si el perfil se vuelve a crear, siga en ASYGNUZ.
    update auth.users
      set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb)
        || jsonb_build_object('tenant_id', 'af1f801b-9da5-42e6-ba81-2920bd4f4c57')
      where id = v_user;
  end loop;
end $$;

-- =========================================================================
-- Resultado: cómo quedó todo
-- =========================================================================
select seccion, quien, detalle, estado from (
  select 1 as o, 'WhatsApp' as seccion, nombre as quien, rol as detalle,
    case when kaneo_user_id is null then 'sin usuario de Kaneo' else 'con Kaneo' end as estado
  from public.wa_personas
  where tenant_id = 'af1f801b-9da5-42e6-ba81-2920bd4f4c57'
  union all
  select 2, 'Contexto', titulo, para, case when activo then 'activo' else 'inactivo: complétalo' end
  from public.asistente_conocimiento
  where tenant_id = 'af1f801b-9da5-42e6-ba81-2920bd4f4c57'
  union all
  select 3, 'Dashboard', v.correo,
    case when u.id is null then '-' else coalesce(p.rol, '-') || ' · ' || coalesce(p.modulos_permitidos::text, 'todos los módulos') end,
    case
      when u.id is null then 'FALTA CREAR LA CUENTA'
      when p.tenant_id = 'af1f801b-9da5-42e6-ba81-2920bd4f4c57' then 'listo'
      else 'revisar'
    end
  from (values ('andres.agudelo@asygnuz.com'), ('johnaagudelo@gmail.com'), ('macardonat@eafit.edu.co')) as v(correo)
  left join auth.users u on lower(u.email) = v.correo
  left join public.profiles p on p.id = u.id
) as resumen
order by o, quien;
