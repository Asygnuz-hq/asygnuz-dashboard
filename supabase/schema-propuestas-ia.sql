-- ASYGNUZ Dashboard — Base de agentes: reuniones y propuestas con aprobación (2026-12-04)
-- Pega en Supabase → SQL Editor → Run. Seguro de repetir. No borra datos.
--
-- Flujo: n8n manda la transcripción de una reunión → Claude arma acta y
-- tareas propuestas → la persona marcada con aprueba_propuestas las aprueba
-- en /aprobaciones → solo entonces se crean en Kaneo, ya asignadas.
-- Ningún agente escribe directo en Kaneo.
--
-- Las tablas no tienen políticas RLS a propósito (como agente_auditoria):
-- solo el servidor (service_role) las lee y escribe, y cada ruta comprueba
-- el permiso antes.

-- Quién puede aprobar. Es permiso de la PERSONA, no del tenant: hoy JM y el PM.
alter table profiles add column if not exists aprueba_propuestas boolean not null default false;

create or replace function public.aprueba_propuestas()
returns boolean
language sql
stable
security definer set search_path = public
as $$
  select coalesce((select aprueba_propuestas from profiles where id = auth.uid()), false);
$$;

create table if not exists public.ia_reuniones (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  origen text not null check (origen in ('drive', 'fathom', 'manual')),
  -- Id del archivo en Drive o de la grabación: la misma reunión no entra dos veces.
  origen_id text,
  titulo text not null,
  fecha date,
  enlace text,
  transcripcion text not null,
  estado text not null default 'recibida' check (estado in ('recibida', 'procesando', 'lista', 'error')),
  error text,
  -- { resumen, cliente, decisiones[], pendientes[] }
  acta jsonb,
  modelo text,
  tokens_entrada integer,
  tokens_salida integer,
  creado_en timestamptz not null default now(),
  procesado_en timestamptz
);

create unique index if not exists ia_reuniones_origen_unico
  on public.ia_reuniones (tenant_id, origen, origen_id)
  where origen_id is not null;

create index if not exists idx_ia_reuniones_tenant
  on public.ia_reuniones (tenant_id, creado_en desc);

create table if not exists public.ia_propuestas (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  reunion_id uuid references public.ia_reuniones(id) on delete cascade,
  origen text not null check (origen in ('reunion', 'chat')),
  titulo text not null,
  descripcion text not null default '',
  kaneo_project_id text,
  kaneo_user_id text,
  -- El nombre tal como se dijo, cuando no coincide con nadie de Kaneo.
  responsable_mencionado text,
  fecha_limite date,
  prioridad text not null default 'no-priority'
    check (prioridad in ('no-priority', 'low', 'medium', 'high', 'urgent')),
  -- Frase de la reunión que respalda la tarea.
  cita text,
  estado text not null default 'pendiente'
    check (estado in ('pendiente', 'aprobada', 'descartada', 'error')),
  motivo_descarte text,
  kaneo_task_id text,
  error text,
  decidido_por uuid references auth.users(id) on delete set null,
  decidido_en timestamptz,
  creado_en timestamptz not null default now()
);

create index if not exists idx_ia_propuestas_tenant_estado
  on public.ia_propuestas (tenant_id, estado, creado_en desc);

create index if not exists idx_ia_propuestas_reunion
  on public.ia_propuestas (reunion_id);

alter table public.ia_reuniones enable row level security;
alter table public.ia_propuestas enable row level security;
revoke all on public.ia_reuniones from anon, authenticated;
revoke all on public.ia_propuestas from anon, authenticated;
grant all on public.ia_reuniones to service_role;
grant all on public.ia_propuestas to service_role;

-- Marca a quién aprueba (cambia los correos y corre solo esta parte):
-- update profiles set aprueba_propuestas = true
-- where id in (select id from auth.users where email in ('CORREO_JM', 'CORREO_PM'));

-- =========================================================================
-- Verificación:
--   select u.email from profiles p join auth.users u on u.id = p.id
--   where p.aprueba_propuestas = true;
-- =========================================================================
