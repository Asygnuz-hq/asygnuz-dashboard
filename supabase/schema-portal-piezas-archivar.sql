-- Portal de Cliente: sacar de aprobación las piezas que ya pasaron a la parrilla — 2026-12-04
-- Pega todo en Supabase → SQL Editor → New query → Run. Es seguro repetirlo.
--
-- Qué hace: archivada_en marca cuándo una pieza salió de la pantalla de
-- aprobación (ya está en la parrilla). No se borra nada: el equipo la ve en
-- "Ya en la parrilla" y la puede devolver. El cliente no la ve en su pantalla
-- de aprobar (la ve en la parrilla) y no puede cambiar esta columna: su update
-- sigue limitado a estado, comentario_cliente y destinos.

alter table portal_piezas add column if not exists archivada_en timestamptz;

-- Verificación: debe salir la columna archivada_en.
select column_name, data_type
from information_schema.columns
where table_name = 'portal_piezas' and column_name = 'archivada_en';
