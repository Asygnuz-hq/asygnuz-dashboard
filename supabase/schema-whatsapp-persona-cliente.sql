-- WhatsApp: a qué cliente pertenece cada persona con rol Cliente — 2026-12-07
-- Pega en Supabase → SQL Editor → Run. Seguro de repetir. No borra datos.
--
-- Qué hace: en /whatsapp, a una persona con rol Cliente se le elige su
-- cliente. La lista muestra "Cliente · Marca" y, si le escribe al bot por
-- chat directo, el bot le responde solo con los datos de esa marca (pauta,
-- avance de su proyecto y piezas). En los grupos manda el cliente del grupo.

alter table public.wa_personas
  add column if not exists tenant_cliente_id uuid references public.tenants(id) on delete set null;

-- Verificación: debe salir la columna.
select column_name from information_schema.columns
where table_name = 'wa_personas' and column_name = 'tenant_cliente_id';
