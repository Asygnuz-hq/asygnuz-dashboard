-- Aprobaciones: quién pidió cada tarea y desde dónde.
-- Requiere haber corrido antes schema-propuestas-ia.sql.
-- Se puede correr más de una vez.
--
-- solicitante: la persona (de WhatsApp, del portal o del dashboard).
-- grupo: el grupo de WhatsApp o «Portal de <cliente>». Vacío en un chat
--        1 a 1, en el asistente del dashboard y en las de reuniones (esas
--        van bajo su reunión).

alter table public.ia_propuestas add column if not exists solicitante text;
alter table public.ia_propuestas add column if not exists grupo text;

-- Las que ya entraron: los pedidos que el bot anotó en un grupo de cliente
-- llevan en la descripción "<cliente>: … Pedido en WhatsApp de <persona>."
-- De ahí sale la persona y, como grupo, el nombre del cliente.
update public.ia_propuestas
   set solicitante = nullif(substring(descripcion from 'Pedido en WhatsApp de (.+)\.\s*$'), 'el cliente'),
       grupo = coalesce(grupo, nullif(trim(split_part(descripcion, ':', 1)), ''))
 where origen = 'whatsapp'
   and solicitante is null
   and descripcion ~ 'Pedido en WhatsApp de .+\.\s*$';

-- Verificación: deben salir las dos columnas.
--   select column_name from information_schema.columns
--   where table_name = 'ia_propuestas' and column_name in ('solicitante', 'grupo');
