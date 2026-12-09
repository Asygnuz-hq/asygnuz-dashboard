-- WhatsApp: proyectos de Kaneo de un grupo interno — 2026-12-09
-- Pega en Supabase → SQL Editor → Run. Seguro de repetir. No borra datos.
--
-- Qué hace: en /whatsapp, a un grupo interno se le pueden elegir proyectos
-- de Kaneo (ej. solo [Software] Financieramente). El bot de ese grupo solo
-- ve las tareas, aprobaciones, parrilla y pauta de esos proyectos, y la
-- agenda de la mañana solo trae lo de ellos. Sin proyectos elegidos, sigue
-- mandando el enfoque (todos los [Growth] o [Software]).
--
-- Se guarda [{ "id": ..., "nombre": ... }]: el nombre lo pone el servidor
-- desde Kaneo al guardar, para decírselo al bot sin consultar Kaneo en cada
-- mensaje.

alter table public.wa_grupos add column if not exists kaneo_proyectos jsonb;
alter table public.wa_grupos drop constraint if exists wa_grupos_kaneo_proyectos_lista;
alter table public.wa_grupos add constraint wa_grupos_kaneo_proyectos_lista
  check (kaneo_proyectos is null or jsonb_typeof(kaneo_proyectos) = 'array');

-- Verificación: debe salir la columna.
select column_name, data_type from information_schema.columns
where table_name = 'wa_grupos' and column_name = 'kaneo_proyectos';
