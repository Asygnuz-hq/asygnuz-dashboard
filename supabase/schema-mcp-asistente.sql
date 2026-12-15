-- ==============================================================================
-- Conector MCP del asistente (app.asygnuz.com/api/mcp).
-- Claude (Claude Code u otro cliente MCP) usa las herramientas del asistente
-- del dashboard con un token personal. Solo lee y propone tareas a
-- Aprobaciones: nada pasa a Kaneo sin que Manuel lo apruebe.
-- Correr ANTES de desplegar. Se puede correr más de una vez.
-- ==============================================================================

-- Un token por conexión (ej. "Claude Code del Mac"). Se guarda solo el hash.
-- rol: lo que veía la persona en el asistente al crear el token (admin y pm
-- ven pauta; equipo no).
create table if not exists public.mcp_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  nombre text not null,
  persona text,
  rol text not null check (rol in ('admin', 'pm', 'equipo')),
  token_hash text not null unique,
  prefijo text not null,
  creado_en timestamptz not null default now(),
  expira_en timestamptz not null,
  ultimo_uso_en timestamptz,
  revocado_en timestamptz
);

create index if not exists idx_mcp_tokens_user on public.mcp_tokens (user_id, creado_en desc);

-- Bitácora: cada herramienta que llama Claude, con sus argumentos y si funcionó.
create table if not exists public.mcp_auditoria (
  id uuid primary key default gen_random_uuid(),
  token_id uuid not null references public.mcp_tokens(id) on delete cascade,
  herramienta text not null,
  argumentos jsonb not null default '{}'::jsonb,
  ok boolean not null,
  error text,
  creado_en timestamptz not null default now()
);

create index if not exists idx_mcp_auditoria_token on public.mcp_auditoria (token_id, creado_en desc);

-- Solo el servidor (service_role) los toca.
alter table public.mcp_tokens enable row level security;
alter table public.mcp_auditoria enable row level security;
revoke all on public.mcp_tokens from anon, authenticated;
revoke all on public.mcp_auditoria from anon, authenticated;
grant all on public.mcp_tokens to service_role;
grant all on public.mcp_auditoria to service_role;
