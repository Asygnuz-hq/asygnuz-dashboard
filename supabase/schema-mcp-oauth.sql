-- ==============================================================================
-- Inicio de sesión (OAuth 2.1 + PKCE) del conector MCP del asistente, para
-- conectarlo desde claude.ai (Conectores personalizados). Requiere haber
-- corrido antes schema-mcp-asistente.sql. Se puede correr más de una vez.
--
-- Flujo: Claude se registra (cliente público, sin secreto) → la persona
-- inicia sesión en el dashboard y da "Permitir" → Claude canjea el código
-- (con PKCE) por un token que queda en mcp_tokens, revocable en /asistente.
-- ==============================================================================

-- Clientes registrados por Claude (registro dinámico). Solo se aceptan
-- direcciones de regreso de claude.ai, claude.com o del propio computador.
create table if not exists public.mcp_oauth_clientes (
  client_id text primary key,
  nombre text,
  redirect_uris text[] not null,
  creado_en timestamptz not null default now()
);

-- Códigos de autorización: un solo uso, 5 minutos. Se guarda el hash.
create table if not exists public.mcp_oauth_codigos (
  codigo_hash text primary key,
  client_id text not null references public.mcp_oauth_clientes(client_id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  persona text,
  rol text not null check (rol in ('admin', 'pm', 'equipo')),
  redirect_uri text not null,
  code_challenge text not null,
  expira_en timestamptz not null,
  usado_en timestamptz,
  creado_en timestamptz not null default now()
);

-- Los tokens que entrega el inicio de sesión viven en mcp_tokens (misma
-- revocación y bitácora). El token de refresco permite renovar sin volver a
-- pedir permiso; se cambia en cada uso.
alter table public.mcp_tokens
  add column if not exists client_id text references public.mcp_oauth_clientes(client_id) on delete set null,
  add column if not exists refresh_hash text unique,
  add column if not exists refresh_expira_en timestamptz;

alter table public.mcp_oauth_clientes enable row level security;
alter table public.mcp_oauth_codigos enable row level security;
revoke all on public.mcp_oauth_clientes from anon, authenticated;
revoke all on public.mcp_oauth_codigos from anon, authenticated;
grant all on public.mcp_oauth_clientes to service_role;
grant all on public.mcp_oauth_codigos to service_role;
