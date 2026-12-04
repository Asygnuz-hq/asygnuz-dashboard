-- Portal de Cliente: carruseles en las piezas para aprobar — 2026-12-03
-- Pega todo en Supabase → SQL Editor → New query → Run. Es seguro repetirlo.
--
-- Qué hace: una pieza puede ser un carrusel (varias fotos o videos que el
-- cliente aprueba juntos). La portada sigue en storage_path, así las piezas
-- viejas no cambian; las demás láminas van en extras, en orden.
-- Instagram acepta hasta 20 láminas: portada + 19.

begin;

alter table portal_piezas drop constraint if exists portal_piezas_tipo_check;
alter table portal_piezas add constraint portal_piezas_tipo_check
  check (tipo in ('imagen', 'video', 'carrusel'));

alter table portal_piezas add column if not exists extras text[] not null default '{}';
alter table portal_piezas drop constraint if exists portal_piezas_extras_max;
alter table portal_piezas add constraint portal_piezas_extras_max
  check (cardinality(extras) <= 19);

commit;

-- Verificación: debe salir la columna extras y el check con 'carrusel'.
select column_name, data_type, column_default
from information_schema.columns
where table_name = 'portal_piezas' and column_name = 'extras';
select pg_get_constraintdef(oid) as tipos
from pg_constraint where conname = 'portal_piezas_tipo_check';
