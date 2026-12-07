-- Portal de Cliente: sacar de aprobación las piezas que YA están en la parrilla — 2026-12-07
-- Pega todo en Supabase → SQL Editor → New query → Run.
--
-- Qué hace:
-- 1. Crea archivada_en si todavía no existe (lo mismo que schema-portal-piezas-archivar.sql).
-- 2. Limpieza de una sola vez: las piezas aprobadas que ya tienen al menos una
--    fila en la parrilla salen de "por aprobar". No se borra nada: quedan en
--    "Ya en la parrilla" y se pueden devolver a aprobación desde el dashboard.
--
-- Desde ahora el dashboard las saca solo al pasarlas a la parrilla. Si alguna
-- vez se vuelve a correr, también saca las que se devolvieron a mano.

alter table portal_piezas add column if not exists archivada_en timestamptz;

update portal_piezas p
set archivada_en = now()
where p.archivada_en is null
  and p.estado = 'aprobada'
  and exists (select 1 from portal_contenido c where c.pieza_id = p.id);

-- Verificación: cuántas siguen en aprobación y cuántas ya pasaron.
select
  count(*) filter (where archivada_en is null) as en_aprobacion,
  count(*) filter (where archivada_en is not null) as ya_en_parrilla
from portal_piezas;
