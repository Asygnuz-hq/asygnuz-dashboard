-- WhatsApp: seguimiento de grupos de clientes — 2026-12-07
-- Pega en Supabase → SQL Editor → Run. Seguro de repetir. No borra datos.
-- Requiere haber corrido antes schema-whatsapp-enfoque-recordatorios.sql
-- (crea la clave app_secretos y activa pg_cron y pg_net).
--
-- Qué hace:
-- 1. En cada grupo de cliente se elige el encargado del equipo y dónde avisar.
-- 2. Cada 15 minutos en horario laboral revisa si algún cliente lleva más de
--    2 horas hábiles sin respuesta y avisa (una vez por cada racha).
-- 3. Los viernes a las 4 p. m. el encargado recibe por privado el borrador
--    del informe de la semana de su cliente, para revisarlo y reenviarlo.

alter table public.wa_grupos
  add column if not exists encargado_id uuid references public.wa_personas(id) on delete set null,
  add column if not exists grupo_aviso_id uuid references public.wa_grupos(id) on delete set null,
  add column if not exists alerta_sin_respuesta_desde timestamptz;

-- 13:00 a 23:45 UTC = 8:00 a. m. a 6:45 p. m. en Colombia, de lunes a viernes.
select cron.schedule(
  'whatsapp-sin-respuesta',
  '*/15 13-23 * * 1-5',
  $$
  select net.http_get(
    url := 'https://app.asygnuz.com/api/cron/sin-respuesta',
    headers := jsonb_build_object('x-clave-cron', (select valor from public.app_secretos where nombre = 'crons_whatsapp')),
    timeout_milliseconds := 30000
  );
  $$
);

-- 21:00 UTC del viernes = 4:00 p. m. en Colombia.
select cron.schedule(
  'whatsapp-informe-clientes',
  '0 21 * * 5',
  $$
  select net.http_get(
    url := 'https://app.asygnuz.com/api/cron/informe-clientes',
    headers := jsonb_build_object('x-clave-cron', (select valor from public.app_secretos where nombre = 'crons_whatsapp')),
    timeout_milliseconds := 60000
  );
  $$
);

-- Verificación: deben salir los cuatro trabajos de WhatsApp.
select jobname, schedule, active from cron.job where jobname like 'whatsapp-%' order by jobname;
