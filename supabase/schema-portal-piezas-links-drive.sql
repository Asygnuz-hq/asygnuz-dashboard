-- Portal de Cliente: links de Drive de cada pieza — 2026-12-04
-- Pega todo en Supabase → SQL Editor → New query → Run. Es seguro repetirlo.
--
-- Qué hace: cada pieza guarda dónde está en Drive, por formato
-- ({"9x16": "https://drive…", "4x5": "https://drive…"}). Al pasarla a la
-- parrilla, el link sale solo: Historia → 9:16; post, carrusel y reels → 4:5.
-- El cliente puede leerlo (select de la tabla) pero no cambiarlo: su update
-- sigue limitado a estado, comentario_cliente y destinos.

alter table portal_piezas add column if not exists links_drive jsonb not null default '{}'::jsonb;

-- Verificación: debe salir la columna links_drive.
select column_name, data_type, column_default
from information_schema.columns
where table_name = 'portal_piezas' and column_name = 'links_drive';
