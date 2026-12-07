-- ASYGNUZ Dashboard — Asistente de WhatsApp (2026-12-05)
-- Pega en Supabase → SQL Editor → Run. Seguro de repetir. No borra datos.
-- Requiere haber corrido antes schema-propuestas-ia.sql.
--
-- Un número aparte, conectado con Evolution API, lee los grupos donde lo
-- agregan, guarda los mensajes, resume cada día y responde cuando lo llaman.
-- Quién puede preguntarle y qué ve depende de wa_personas (rol) y de
-- wa_grupos (tipo y modo). Solo el servidor (service_role) toca estas tablas.

create table if not exists public.wa_personas (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  -- Solo dígitos, con indicativo: 573001234567.
  telefono text not null,
  -- WhatsApp a veces oculta el número en los grupos y muestra un id (LID).
  lid text,
  nombre text not null,
  rol text not null check (rol in ('admin', 'pm', 'equipo', 'cliente')),
  kaneo_user_id text,
  bloqueado boolean not null default false,
  limite_diario integer not null default 30 check (limite_diario between 0 and 500),
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now(),
  unique (tenant_id, telefono)
);

create table if not exists public.wa_grupos (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  jid text not null,
  nombre text,
  -- null = recién detectado, sin configurar: solo se guardan sus mensajes.
  tipo text check (tipo in ('interno', 'cliente')),
  modo text not null default 'silencio' check (modo in ('silencio', 'mencion', 'activo')),
  cliente_nombre text,
  -- Datos a los que tiene acceso el bot en un grupo de cliente.
  meta_conexion_id uuid references public.meta_conexiones(id) on delete set null,
  tenant_cliente_id uuid references public.tenants(id) on delete set null,
  creado_en timestamptz not null default now(),
  unique (tenant_id, jid)
);

create table if not exists public.wa_mensajes (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  -- Id del mensaje en WhatsApp: el mismo evento no se guarda dos veces.
  wa_id text not null,
  chat_jid text not null,
  grupo_id uuid references public.wa_grupos(id) on delete cascade,
  autor_jid text,
  autor_telefono text,
  autor_nombre text,
  del_bot boolean not null default false,
  -- En mensajes del bot: a quién le respondió (para el límite diario).
  respuesta_a text,
  tipo text not null default 'texto' check (tipo in ('texto', 'audio', 'imagen', 'video', 'documento', 'otro')),
  texto text,
  enviado_en timestamptz not null,
  creado_en timestamptz not null default now(),
  unique (tenant_id, wa_id)
);

create index if not exists idx_wa_mensajes_grupo on public.wa_mensajes (grupo_id, enviado_en desc);
create index if not exists idx_wa_mensajes_chat on public.wa_mensajes (chat_jid, enviado_en desc);
create index if not exists idx_wa_mensajes_respuesta on public.wa_mensajes (respuesta_a, enviado_en desc) where del_bot;

-- Los resúmenes de grupos y los pedidos de WhatsApp usan las mismas tablas
-- que las reuniones: amplía los orígenes permitidos.
alter table public.ia_reuniones drop constraint if exists ia_reuniones_origen_check;
alter table public.ia_reuniones add constraint ia_reuniones_origen_check
  check (origen in ('drive', 'fathom', 'manual', 'whatsapp'));
alter table public.ia_propuestas drop constraint if exists ia_propuestas_origen_check;
alter table public.ia_propuestas add constraint ia_propuestas_origen_check
  check (origen in ('reunion', 'chat', 'whatsapp'));

alter table public.wa_personas enable row level security;
alter table public.wa_grupos enable row level security;
alter table public.wa_mensajes enable row level security;
revoke all on public.wa_personas from anon, authenticated;
revoke all on public.wa_grupos from anon, authenticated;
revoke all on public.wa_mensajes from anon, authenticated;
grant all on public.wa_personas to service_role;
grant all on public.wa_grupos to service_role;
grant all on public.wa_mensajes to service_role;
