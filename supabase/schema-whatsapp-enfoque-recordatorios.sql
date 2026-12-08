-- WhatsApp: enfoque por grupo, recordatorios y agenda de la mañana — 2026-12-07
-- Pega en Supabase → SQL Editor → Run. Seguro de repetir. No borra datos.
--
-- Qué hace:
-- 1. Enfoque de cada grupo interno (general, marketing, software, dirección).
--    En marketing el bot solo habla de marketing; en software, de software.
-- 2. Recordatorios que la gente programa por WhatsApp ("recuérdame mañana a
--    las 9…", "recuérdale a Salomé el viernes…").
-- 3. Supabase llama al dashboard cada minuto, solo si hay un recordatorio
--    vencido, y a las 8:00 a. m. de lunes a viernes para la agenda del día en
--    los grupos internos en modo Activo. La clave entre Supabase y el
--    dashboard la genera este mismo SQL: nadie tiene que copiarla.

-- 1. Enfoque del grupo ------------------------------------------------------
alter table public.wa_grupos add column if not exists enfoque text;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'wa_grupos_enfoque_check') then
    alter table public.wa_grupos add constraint wa_grupos_enfoque_check
      check (enfoque is null or enfoque in ('general', 'marketing', 'software', 'direccion'));
  end if;
end $$;

-- 2. Recordatorios ----------------------------------------------------------
create table if not exists public.wa_recordatorios (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  chat_jid text not null,
  grupo_id uuid references public.wa_grupos(id) on delete cascade,
  creado_por uuid references public.wa_personas(id) on delete set null,
  creado_por_nombre text,
  texto text not null,
  -- Teléfonos a etiquetar.
  menciones text[] not null default '{}',
  enviar_en timestamptz not null,
  repetir text check (repetir in ('diario', 'lunes_a_viernes', 'semanal', 'mensual')),
  estado text not null default 'pendiente'
    check (estado in ('pendiente', 'enviando', 'enviado', 'cancelado', 'error')),
  enviado_en timestamptz,
  error text,
  creado_en timestamptz not null default now()
);
create index if not exists wa_recordatorios_pendientes_idx
  on public.wa_recordatorios (estado, enviar_en);
create index if not exists wa_recordatorios_creado_por_idx
  on public.wa_recordatorios (creado_por, estado);
-- Solo el servidor (service role) lee y escribe: sin políticas para nadie más.
alter table public.wa_recordatorios enable row level security;

-- 3. Clave entre Supabase y el dashboard -----------------------------------
create table if not exists public.app_secretos (
  nombre text primary key,
  valor text not null,
  creado_en timestamptz not null default now()
);
alter table public.app_secretos enable row level security;
insert into public.app_secretos (nombre, valor)
values ('crons_whatsapp', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''))
on conflict (nombre) do nothing;

-- 4. Llamadas programadas (pg_cron + pg_net) --------------------------------
create extension if not exists pg_net;
create extension if not exists pg_cron;

-- Cada minuto, pero solo llama si hay algo que enviar.
select cron.schedule(
  'whatsapp-recordatorios',
  '* * * * *',
  $$
  select net.http_get(
    url := 'https://app.asygnuz.com/api/cron/recordatorios',
    headers := jsonb_build_object('x-clave-cron', (select valor from public.app_secretos where nombre = 'crons_whatsapp')),
    timeout_milliseconds := 30000
  )
  where exists (
    select 1 from public.wa_recordatorios where estado = 'pendiente' and enviar_en <= now()
  );
  $$
);

-- 13:00 UTC = 8:00 a. m. en Colombia, de lunes a viernes.
select cron.schedule(
  'whatsapp-agenda-manana',
  '0 13 * * 1-5',
  $$
  select net.http_get(
    url := 'https://app.asygnuz.com/api/cron/agenda-manana',
    headers := jsonb_build_object('x-clave-cron', (select valor from public.app_secretos where nombre = 'crons_whatsapp')),
    timeout_milliseconds := 60000
  );
  $$
);

-- Verificación: deben salir los dos trabajos y la columna enfoque.
select jobname, schedule, active from cron.job where jobname like 'whatsapp-%';
select column_name from information_schema.columns
where table_name = 'wa_grupos' and column_name = 'enfoque';
