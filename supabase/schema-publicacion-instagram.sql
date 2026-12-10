-- Publicación automática en Instagram desde la parrilla — 2026-12-10
-- Pega en Supabase → SQL Editor → Run. Seguro de repetir. No borra datos.
-- Requiere: schema-portal-parrilla-v4.sql (pieza_id) y
-- schema-whatsapp-enfoque-recordatorios.sql (pg_cron, pg_net y la clave
-- crons_whatsapp en app_secretos).
--
-- Qué hace:
-- 1. Columnas en portal_contenido para programar y seguir cada publicación.
-- 2. Cada minuto, Supabase llama al dashboard SOLO si hay una publicación
--    cuya fecha y hora ya llegaron, o una que Instagram está procesando.

-- 1. Columnas -------------------------------------------------------------
alter table public.portal_contenido
  add column if not exists publicar_conexion_id uuid references public.meta_conexiones(id) on delete set null,
  add column if not exists publicacion_estado text,
  add column if not exists publicacion_error text,
  add column if not exists publicacion_paso jsonb,
  add column if not exists publicacion_bloqueo timestamptz,
  add column if not exists publicado_en timestamptz;

alter table public.portal_contenido drop constraint if exists portal_contenido_publicacion_estado_check;
alter table public.portal_contenido add constraint portal_contenido_publicacion_estado_check
  check (publicacion_estado is null or publicacion_estado in ('programada', 'procesando', 'publicada', 'error'));

create index if not exists portal_contenido_publicacion_idx
  on public.portal_contenido (publicacion_estado, fecha_publicacion)
  where publicacion_estado in ('programada', 'procesando');

-- 2. ¿Hay algo que publicar ya? (hora de Colombia) --------------------------
create or replace function public.hay_publicaciones_instagram()
returns boolean
language sql
stable
security definer set search_path = public
as $$
  select exists (
    select 1 from public.portal_contenido
    where publicacion_estado = 'procesando'
       or (publicacion_estado = 'programada'
           and fecha_publicacion is not null
           and hora is not null
           and (fecha_publicacion + hora) at time zone 'America/Bogota' <= now())
  );
$$;
revoke all on function public.hay_publicaciones_instagram() from public, anon, authenticated;

select cron.schedule(
  'instagram-publicar',
  '* * * * *',
  $$
  select net.http_get(
    url := 'https://app.asygnuz.com/api/cron/publicar-instagram',
    headers := jsonb_build_object('x-clave-cron', (select valor from public.app_secretos where nombre = 'crons_whatsapp')),
    timeout_milliseconds := 60000
  )
  where public.hay_publicaciones_instagram();
  $$
);

-- Verificación: deben salir el trabajo y las 6 columnas.
select jobname, schedule, active from cron.job where jobname = 'instagram-publicar';
select column_name from information_schema.columns
where table_name = 'portal_contenido'
  and column_name in ('publicar_conexion_id', 'publicacion_estado', 'publicacion_error',
                      'publicacion_paso', 'publicacion_bloqueo', 'publicado_en')
order by column_name;
