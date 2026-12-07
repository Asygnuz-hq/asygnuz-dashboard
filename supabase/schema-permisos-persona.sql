-- ASYGNUZ Dashboard — Permisos por persona (2026-12-06)
-- Pega en Supabase → SQL Editor → Run. Seguro de repetir. No borra datos.
-- Requiere: schema-tenants.sql, schema-seguridad-sprint0.sql,
-- schema-propuestas-ia.sql y schema-portal-admin-solo-jm.sql.
--
-- Hasta ahora los módulos eran del tenant: todo el equipo de ASYGNUZ veía
-- Financiero y Nómina. Ahora cada persona puede tener su propia lista
-- (profiles.modulos_permitidos). null = todos los del tenant, así que para
-- los usuarios actuales no cambia nada.
--
-- Qué hace:
--  1) profiles.modulos_permitidos (jsonb, lista de módulos o null).
--  2) modulos_habilitados_tenant() devuelve tenant ∩ persona: el switcher,
--     el menú y el filtro de rutas del proxy lo respetan solos.
--  3) usuario_tiene_modulo(m) y políticas RESTRICTIVAS en las tablas de
--     Financiero y Nómina: sin el módulo, la sesión no las lee ni escribe
--     aunque vaya directo a la API de Supabase. El servidor (service_role)
--     no se ve afectado.
--  4) El trigger de profiles ahora también impide que alguien que no es
--     admin cambie modulos_permitidos, aprueba_propuestas o
--     gestiona_portales (antes cualquier miembro del tenant podía).

-- =========================================================================
-- 1. Columna por persona
-- =========================================================================
alter table profiles add column if not exists modulos_permitidos jsonb;
alter table profiles drop constraint if exists profiles_modulos_permitidos_lista;
alter table profiles add constraint profiles_modulos_permitidos_lista
  check (modulos_permitidos is null or jsonb_typeof(modulos_permitidos) = 'array');

-- =========================================================================
-- 2. Módulos efectivos = tenant ∩ persona
-- =========================================================================
-- Solo se recortan los 6 módulos principales. Los flags secundarios del
-- tenant (analitica, prospeccion, casos_negocio, asistente_ia...) pasan tal
-- cual: no abren ninguna ruta por sí solos, porque la ruta exige además su
-- módulo principal.
create or replace function public.modulos_habilitados_tenant()
returns jsonb
language sql
stable
security definer set search_path = public
as $$
  select case
    when p.modulos_permitidos is null then t.modulos_habilitados
    else coalesce(
      (
        select jsonb_object_agg(
          e.k,
          case
            when e.k in ('financiero', 'marketing_pauta', 'crm', 'operacion', 'nomina', 'portal_cliente')
              then to_jsonb(e.v = 'true'::jsonb and p.modulos_permitidos ? e.k)
            else e.v
          end
        )
        from jsonb_each(t.modulos_habilitados) as e(k, v)
      ),
      '{}'::jsonb
    )
  end
  from tenants t
  join profiles p on p.tenant_id = t.id
  where p.id = auth.uid();
$$;

create or replace function public.usuario_tiene_modulo(modulo text)
returns boolean
language sql
stable
security definer set search_path = public
as $$
  select coalesce((public.modulos_habilitados_tenant() ->> modulo) = 'true', false);
$$;

-- =========================================================================
-- 3. Políticas restrictivas por módulo
-- =========================================================================
-- RESTRICTIVE se suma (AND) a las políticas que ya existen (tenant, 2FA,
-- emergencia) sin tocarlas. `(select ...)` hace que la función se evalúe
-- una vez por consulta y no por fila.
--
-- Algunas tablas las leen vistas de los dos módulos (v_costo_equipo_mes de
-- Nómina lee configuracion; v_rentabilidad_cliente de Financiero lee
-- control_mensual_tareas), así que quedan para quien tenga Financiero O
-- Nómina. Lo puramente contable queda solo para Financiero.
do $$
declare
  t text;
begin
  -- Solo Financiero.
  foreach t in array array[
    'ingresos', 'gastos_fijos', 'gastos_variables', 'inversiones', 'cuentas',
    'movimientos_cuenta', 'deudas_personales', 'fundacion_donaciones',
    'mercado_watchlist', 'actividades_cliente', 'cobros_clientes'
  ]
  loop
    if to_regclass('public.' || t) is not null then
      execute format('drop policy if exists "modulo_requerido" on public.%I;', t);
      execute format(
        'create policy "modulo_requerido" on public.%I as restrictive for all to authenticated '
        'using ((select public.usuario_tiene_modulo(''financiero''))) '
        'with check ((select public.usuario_tiene_modulo(''financiero'')));',
        t
      );
    end if;
  end loop;

  -- Financiero o Nómina.
  foreach t in array array[
    'clientes', 'configuracion', 'equipo', 'disenadores', 'control_mensual_tareas',
    'empleados', 'contratos', 'nominas', 'nominas_detalle', 'ausencias',
    'asignaciones_proyecto', 'onboarding_checklists'
  ]
  loop
    if to_regclass('public.' || t) is not null then
      execute format('drop policy if exists "modulo_requerido" on public.%I;', t);
      execute format(
        'create policy "modulo_requerido" on public.%I as restrictive for all to authenticated '
        'using ((select public.usuario_tiene_modulo(''financiero'') or public.usuario_tiene_modulo(''nomina''))) '
        'with check ((select public.usuario_tiene_modulo(''financiero'') or public.usuario_tiene_modulo(''nomina'')));',
        t
      );
    end if;
  end loop;
end $$;

-- =========================================================================
-- 4. profiles: solo un admin del mismo tenant cambia permisos
-- =========================================================================
-- Misma función de schema-seguridad-sprint0.sql, con tres columnas más.
create or replace function public.proteger_profiles()
returns trigger
language plpgsql
security definer set search_path = public
as $$
declare
  es_admin boolean;
begin
  if auth.uid() is null then
    return new;
  end if;

  if new.tenant_id is distinct from old.tenant_id then
    raise exception 'El tenant de un usuario no se puede cambiar desde la app.';
  end if;

  es_admin := exists (
    select 1 from profiles
    where id = auth.uid() and rol = 'admin' and tenant_id = old.tenant_id
  );

  if new.rol is distinct from old.rol and not es_admin then
    raise exception 'Solo un admin puede cambiar el rol de un usuario.';
  end if;

  if (new.modulos_permitidos is distinct from old.modulos_permitidos
      or new.aprueba_propuestas is distinct from old.aprueba_propuestas
      or new.gestiona_portales is distinct from old.gestiona_portales)
     and not es_admin then
    raise exception 'Solo un admin puede cambiar los permisos de un usuario.';
  end if;

  return new;
end;
$$;

-- =========================================================================
-- Cómo dejar a una persona solo con Operación (ej. el PM):
--   update profiles set modulos_permitidos = '["operacion"]'::jsonb
--   where id = (select id from auth.users where email = 'CORREO');
-- Volver a "todo lo del tenant":
--   update profiles set modulos_permitidos = null where id = ...;
--
-- Verificación:
--   select u.email, p.rol, p.modulos_permitidos
--   from profiles p join auth.users u on u.id = p.id order by u.email;
--   select tablename, policyname, permissive from pg_policies
--   where policyname = 'modulo_requerido' order by tablename;
-- =========================================================================
