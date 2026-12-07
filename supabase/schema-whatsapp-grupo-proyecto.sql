-- WhatsApp: proyecto de Kaneo de cada grupo de cliente — 2026-12-07
-- Pega en Supabase → SQL Editor → Run. Seguro de repetir. No borra datos.
--
-- Qué hace: en /whatsapp se elige el proyecto de Kaneo de cada grupo de
-- cliente. En ese grupo el cliente solo puede preguntar por el avance de ese
-- proyecto, y sus pedidos llegan a Aprobaciones con el proyecto ya puesto.
-- Si no se elige, se usa el proyecto conectado al portal del cliente.

alter table public.wa_grupos add column if not exists kaneo_project_id text;

-- Verificación: debe salir la columna.
select column_name from information_schema.columns
where table_name = 'wa_grupos' and column_name = 'kaneo_project_id';
