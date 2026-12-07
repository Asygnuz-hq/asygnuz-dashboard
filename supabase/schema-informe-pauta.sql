-- ASYGNUZ Dashboard — Informe semanal de pauta y vigía de campañas (2026-12-07)
-- Pega en Supabase → SQL Editor → Run. Seguro de repetir. No borra datos.
--
-- pauta_informes: un informe por semana (lunes a domingo) con los números de
--   Meta Ads por cliente y el análisis de Claude. Lo genera el cron del lunes.
-- pauta_alertas: lo que encuentra el vigía cada día (reglas fijas, sin IA).
--   La misma alerta (clave) no se repite el mismo día.
-- Solo el servidor (service_role) lee y escribe; la página pasa por /api,
-- que exige sesión y el módulo Marketing y Pauta.

create table if not exists public.pauta_informes (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  semana_inicio date not null,
  semana_fin date not null,
  resumen_general text not null default '',
  alertas jsonb not null default '[]'::jsonb,
  recomendaciones jsonb not null default '[]'::jsonb,
  -- [{ conexion_id, cliente, moneda, actual, anterior, variacion, campanas, error, resumen }]
  por_cliente jsonb not null default '[]'::jsonb,
  modelo text,
  tokens_entrada integer not null default 0,
  tokens_salida integer not null default 0,
  enviado_whatsapp boolean not null default false,
  creado_en timestamptz not null default now(),
  unique (tenant_id, semana_inicio)
);

create table if not exists public.pauta_alertas (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  fecha date not null,
  clave text not null,
  conexion_id uuid references public.meta_conexiones(id) on delete cascade,
  cliente_nombre text not null,
  campana text,
  tipo text not null check (tipo in (
    'sin_resultados', 'costo_disparado', 'presupuesto_agotandose', 'tope_cuenta',
    'cuenta_con_problemas', 'token_vencido', 'token_por_vencer'
  )),
  mensaje text not null,
  datos jsonb not null default '{}'::jsonb,
  creado_en timestamptz not null default now(),
  unique (tenant_id, fecha, clave)
);

create index if not exists idx_pauta_alertas_tenant_fecha
  on public.pauta_alertas (tenant_id, fecha desc);

alter table public.pauta_informes enable row level security;
alter table public.pauta_alertas enable row level security;
revoke all on public.pauta_informes from anon, authenticated;
revoke all on public.pauta_alertas from anon, authenticated;
grant all on public.pauta_informes to service_role;
grant all on public.pauta_alertas to service_role;

-- =========================================================================
-- Verificación:
--   select semana_inicio, left(resumen_general, 80), tokens_entrada, tokens_salida, enviado_whatsapp
--   from pauta_informes order by semana_inicio desc;
--   select fecha, cliente_nombre, tipo, mensaje from pauta_alertas order by creado_en desc limit 30;
-- =========================================================================
