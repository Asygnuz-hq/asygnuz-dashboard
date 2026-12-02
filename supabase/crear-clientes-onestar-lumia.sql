-- Conecta One Star y Lumia al Portal de Cliente — 2026-12-02
-- Pega en Supabase → SQL Editor → New query → Run. Seguro de repetir: si el
-- tenant ya existe no lo duplica ni le borra la ficha.
-- Requiere: schema-portal-cliente.sql, schema-portal-exclusivo.sql y
-- schema-portal-piezas.sql ya corridos.
--
-- Qué hace: deja a los dos clientes con el módulo portal_cliente activo, su
-- marca (logo, color, tagline) y su ficha creada, listos para que el equipo
-- les suba piezas desde /portal-admin y ellos las aprueben en /portal/piezas.
--
-- Lumia YA existe en producción (ver seed-portal-lumia.sql): acá solo se le
-- asegura el módulo portal_cliente, sin tocarle marca ni ficha.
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
  -- Marca tomada de public/onestar/media/. Si el tenant ya existe, se le
  -- actualiza la marca pero se le respetan los módulos que ya tuviera.
  insert into tenants (nombre, slug, subdominio, logo_url, color_acento, tagline_portal, splash_habilitado, modulos_habilitados)
  values (
    'One Star',
    'one-star',
    'onestar',
    '/onestar/media/onestar-logo.svg',
    '#E31C23',
    'Tenis urbanos y running originales · Converse, Vans, New Balance, On, Hoka y Skechers',
    true,
    '{"portal_cliente": true}'::jsonb
  )
  on conflict (slug) do update set
    nombre = excluded.nombre,
    subdominio = coalesce(tenants.subdominio, excluded.subdominio),
    logo_url = coalesce(tenants.logo_url, excluded.logo_url),
    color_acento = coalesce(tenants.color_acento, excluded.color_acento),
    tagline_portal = coalesce(tenants.tagline_portal, excluded.tagline_portal),
    modulos_habilitados = tenants.modulos_habilitados || '{"portal_cliente": true}'::jsonb
  returning id into v_id;

  insert into portal_proyecto (tenant_id, tipo_proyecto, descripcion)
  values (
    v_id,
    'Contenido y pauta',
    'Tienda de tenis urbanos y running originales: Converse, Vans, New Balance, On, Hoka y Skechers. Acá quedan las piezas de historias, fee y pauta para que las revises antes de publicar.'
  )
  on conflict (tenant_id) do nothing;

  -- ------------------------------------------------------------------ Lumia
  -- Ya existe con su seed completo: solo se le garantiza el módulo.
  update tenants
     set modulos_habilitados = modulos_habilitados || '{"portal_cliente": true}'::jsonb
   where slug = 'lumia';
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
--   select slug, nombre, color_acento, modulos_habilitados from tenants
--   where slug in ('one-star', 'lumia');
--
--   select t.slug, p.fase, count(p.id) as piezas
--   from tenants t left join portal_piezas p on p.tenant_id = t.id
--   where t.slug in ('one-star', 'lumia') group by t.slug, p.fase order by t.slug;
