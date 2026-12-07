-- ASYGNUZ Dashboard — Asistente en el portal de clientes (2026-12-06)
-- Pega en Supabase → SQL Editor → Run. Seguro de repetir. No borra datos.
-- Requiere haber corrido antes schema-propuestas-ia.sql y
-- schema-whatsapp-asistente.sql.
--
-- El asistente del portal se activa por cliente con la llave "asistente_ia"
-- dentro de tenants.modulos_habilitados (jsonb): no hace falta columna nueva.
-- Se prende desde Portales de Clientes → el cliente → "Asistente IA en el
-- portal", o a mano:
--   update tenants
--   set modulos_habilitados = modulos_habilitados || '{"asistente_ia": true}'::jsonb
--   where id = 'ID_DEL_CLIENTE';

-- Registro de cada pregunta de un cliente. Sirve para el límite diario por
-- usuario y para que el equipo vea qué preguntan los clientes. Solo el
-- servidor (service_role) la lee y escribe.
create table if not exists public.portal_asistente_registro (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  pregunta text not null,
  respuesta text,
  error text,
  pedidos integer not null default 0,
  creado_en timestamptz not null default now()
);

create index if not exists idx_portal_asistente_usuario
  on public.portal_asistente_registro (user_id, creado_en desc);
create index if not exists idx_portal_asistente_tenant
  on public.portal_asistente_registro (tenant_id, creado_en desc);

alter table public.portal_asistente_registro enable row level security;
revoke all on public.portal_asistente_registro from anon, authenticated;
grant all on public.portal_asistente_registro to service_role;

-- Los pedidos que anota el cliente desde el portal caen en la bandeja de
-- Aprobaciones de ASYGNUZ con origen 'portal'.
alter table public.ia_propuestas drop constraint if exists ia_propuestas_origen_check;
alter table public.ia_propuestas add constraint ia_propuestas_origen_check
  check (origen in ('reunion', 'chat', 'whatsapp', 'portal'));

-- =========================================================================
-- Verificación:
--   select id, nombre, modulos_habilitados->>'asistente_ia' as asistente
--   from tenants where modulos_habilitados->>'portal_cliente' = 'true';
-- Qué preguntan los clientes:
--   select r.creado_en, t.nombre, r.pregunta, r.respuesta
--   from portal_asistente_registro r join tenants t on t.id = r.tenant_id
--   order by r.creado_en desc limit 50;
-- =========================================================================
