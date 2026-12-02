-- Conecta One Star y Lumia al Portal de Cliente — 2026-12-01
-- Pega en Supabase → SQL Editor → New query → Run. Seguro de repetir: si el
-- tenant ya existe no lo duplica ni le pisa la ficha.
-- Requiere: schema-portal-cliente.sql y schema-portal-piezas.sql ya corridos.
--
-- Qué hace: deja a los dos clientes con el módulo portal_cliente activo y su
-- ficha creada, listos para que el equipo les suba piezas desde
-- /portal-admin y ellos las aprueben desde /portal/piezas.
--
-- Lo que este script NO hace, a propósito: crear los usuarios. El usuario se
-- crea a mano en Authentication → Users → Add user (ahí se define la
-- contraseña, que no debe quedar escrita en ningún archivo del repo) y
-- después se corre el bloque del final para vincularlo a su tenant.

do $$
declare
  v_id uuid;
begin
  -- ---------------------------------------------------------------- One Star
  select id into v_id from tenants where slug = 'one-star';
  if v_id is null then
    v_id := public.crear_tenant('One Star', 'one-star', '{"portal_cliente": true}'::jsonb);
  end if;

  insert into portal_proyecto (tenant_id, tipo_proyecto, descripcion)
  values (
    v_id,
    'Contenido y pauta',
    'Tienda de tenis urbanos y running originales: Converse, Vans, New Balance, On, Hoka y Skechers. Acá quedan las piezas de pauta e historias para que las revises antes de publicar.'
  )
  on conflict (tenant_id) do nothing;

  -- ------------------------------------------------------------------ Lumia
  select id into v_id from tenants where slug = 'lumia';
  if v_id is null then
    v_id := public.crear_tenant('Lumia', 'lumia', '{"portal_cliente": true}'::jsonb);
  end if;

  insert into portal_proyecto (tenant_id, tipo_proyecto, descripcion)
  values (
    v_id,
    'Contenido y marca',
    'Clínica odontológica. Acá quedan los carruseles, historias y videos para que los revises antes de publicar.'
  )
  on conflict (tenant_id) do nothing;
end $$;

-- =========================================================================
-- Vincular a las personas del cliente (correr DESPUÉS de crear cada usuario
-- en Authentication → Users). Descomenta y cambia los correos:
-- =========================================================================
--   select public.asignar_usuario_a_tenant('sebas@correo-de-one-star.com', 'one-star', 'admin');
--   select public.asignar_usuario_a_tenant('contacto@correo-de-lumia.com', 'lumia', 'admin');
--
-- El rol 'admin' acá es "admin de SU tenant", no de ASYGNUZ: le deja ver su
-- propio portal y marcar sus piezas, nada más.

-- =========================================================================
-- Verificación
-- =========================================================================
--   select slug, nombre, modulos_habilitados from tenants
--   where slug in ('one-star', 'lumia');
--
--   select t.slug, count(p.id) as piezas
--   from tenants t left join portal_piezas p on p.tenant_id = t.id
--   where t.slug in ('one-star', 'lumia') group by t.slug;
