-- Portal de Cliente: de la pieza aprobada a la parrilla — 2026-12-03
-- Pega todo en Supabase → SQL Editor → New query → Run. Es seguro repetirlo.
--
-- Qué hace:
--   1. Agrega el estado "por_publicar": la pieza ya está editada, revisada y
--      aprobada por el cliente; solo falta publicarla. Va antes de
--      "programado", que es cuando ya quedó programada en la red.
--   2. Guarda de qué pieza aprobada salió cada fila de la parrilla, para que
--      la pantalla de piezas muestre "ya está en la parrilla" y no se agregue
--      dos veces.

begin;

alter table portal_contenido drop constraint if exists portal_contenido_estado_check;
alter table portal_contenido add constraint portal_contenido_estado_check
  check (estado in ('idea', 'grabacion', 'edicion', 'revision', 'por_publicar', 'programado', 'publicado'));

-- Si se borra la pieza, la fila de la parrilla se queda (con el link de Drive).
alter table portal_contenido add column if not exists pieza_id uuid
  references portal_piezas(id) on delete set null;
create index if not exists portal_contenido_pieza_id_idx
  on portal_contenido (pieza_id) where pieza_id is not null;

commit;

-- Verificación: el check debe incluir por_publicar y la columna pieza_id debe existir.
select pg_get_constraintdef(oid) as estados
from pg_constraint where conname = 'portal_contenido_estado_check';
select column_name, data_type
from information_schema.columns
where table_name = 'portal_contenido' and column_name = 'pieza_id';
