-- ASYGNUZ Dashboard — Portal de Cliente: aprobación de piezas (2026-12-01)
-- Pega este script completo en Supabase → SQL Editor → New query → Run.
-- Es seguro volver a correrlo. No borra datos.
-- Requiere: schema-portal-cliente.sql (tenants, current_tenant_id(), mfa_ok(),
-- bucket 'portal-archivos').
--
-- Qué resuelve: el equipo sube las piezas terminadas (imágenes y videos) y el
-- cliente entra a su portal y marca cada una con chulo (aprobar) o equis
-- (rechazar), dejando por escrito qué cambiar.
--
-- El portal tiene TRES FASES fijas, en este orden: historias, fee y pauta.
-- Son fijas a propósito (check constraint, no tabla aparte): el flujo de
-- aprobación de la agencia es ese y no cambia por cliente. Dentro de cada
-- fase, 'entrega' sigue siendo texto libre para agrupar tandas
-- ("Semana 1", "Pauta diciembre").
--
-- Esto rompe a propósito la regla "el cliente SOLO lee" de
-- schema-portal-cliente.sql, y es la ÚNICA excepción. Está acotada en tres
-- capas, porque una sola no basta:
--   1. RLS: solo filas de su propio tenant.
--   2. Permisos por columna: se le revoca el UPDATE de tabla (Supabase se lo
--      da por defecto a 'authenticated') y se le devuelve solo sobre estado y
--      comentario_cliente. No puede tocar el título, el archivo ni el tenant.
--   3. Trigger: quién decidió y cuándo los pone la base con auth.uid() y
--      now(), nunca el navegador. Así la firma de la aprobación no se puede
--      falsear desde el cliente.

-- =========================================================================
-- 1. Tabla
-- =========================================================================

create table if not exists portal_piezas (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  -- Fase del flujo. Fija: 'historias' | 'fee' | 'pauta'. Es el primer nivel
  -- de agrupación y lo que el cliente ve como pestañas en su portal.
  fase text not null default 'pauta' check (fase in ('historias', 'fee', 'pauta')),
  -- Agrupador libre DENTRO de la fase: "Semana 1", "Pauta diciembre", etc.
  entrega text not null default 'Piezas',
  titulo text not null,
  -- 'imagen' | 'video'. Define si la ficha pinta <img> o <video>.
  tipo text not null default 'imagen' check (tipo in ('imagen', 'video')),
  -- Etiqueta libre que se muestra sobre la pieza: "1080x1350", "9:16"...
  formato text,
  storage_path text not null,
  -- Advertencia nuestra sobre la pieza (p. ej. "el producto está sin stock").
  -- La escribe el equipo; el cliente solo la lee.
  nota text,
  orden int not null default 0,
  estado text not null default 'pendiente'
    check (estado in ('pendiente', 'aprobada', 'rechazada')),
  comentario_cliente text,
  decidido_por uuid references auth.users(id) on delete set null,
  decidido_en timestamptz,
  creado_en timestamptz not null default now()
);

-- Para una base donde ya se corrió la versión anterior (sin fase): agrega la
-- columna sin tocar las filas existentes, que quedan en 'pauta'.
alter table portal_piezas add column if not exists fase text not null default 'pauta';
update portal_piezas set fase = 'pauta' where fase is null or fase not in ('historias', 'fee', 'pauta');
alter table portal_piezas drop constraint if exists portal_piezas_fase_valida;
alter table portal_piezas add constraint portal_piezas_fase_valida
  check (fase in ('historias', 'fee', 'pauta'));

drop index if exists portal_piezas_tenant_idx;
create index if not exists portal_piezas_tenant_idx on portal_piezas (tenant_id, fase, entrega, orden);

-- Destinos: PARA DÓNDE aprueba el cliente cada pieza. Los elige él, puede
-- marcar varios (una misma foto sirve para feed, historia y pauta) y por eso
-- es un arreglo y no una columna de texto. 'fase' sigue siendo de nosotros:
-- dónde la entregamos. Son cosas distintas y por eso conviven.
alter table portal_piezas add column if not exists destinos text[] not null default '{}';

alter table portal_piezas drop constraint if exists portal_piezas_destinos_validos;
-- 2026-12-03: el destino 'reel' pasó a llamarse 'feed'. Se renombra antes de
-- poner la regla para que el script siga siendo seguro de volver a correr.
update portal_piezas set destinos = array_replace(destinos, 'reel', 'feed')
 where 'reel' = any(destinos);
alter table portal_piezas add constraint portal_piezas_destinos_validos
  check (destinos <@ array['feed', 'historia', 'pauta']::text[]);

-- El comentario del cliente entra por RLS sin pasar por zod, así que el
-- límite de tamaño lo pone la base.
alter table portal_piezas drop constraint if exists portal_piezas_comentario_largo;
alter table portal_piezas add constraint portal_piezas_comentario_largo
  check (comentario_cliente is null or length(comentario_cliente) <= 2000);

-- =========================================================================
-- 2. Trigger: la firma de la decisión la pone la base, no el navegador
-- =========================================================================

create or replace function public.portal_piezas_firmar_decision()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
begin
  -- service_role (rutas /api/portal-admin/*) escribe lo que necesite: ahí el
  -- candado es la ruta, que ya comprobó quién llama.
  if auth.role() = 'service_role' then
    return new;
  end if;

  if new.estado is distinct from old.estado then
    if new.estado = 'pendiente' then
      new.decidido_por := null;
      new.decidido_en := null;
    else
      new.decidido_por := auth.uid();
      new.decidido_en := now();
    end if;
  elsif new.destinos is distinct from old.destinos then
    -- Cambiar a dónde va una pieza también es una decisión del cliente.
    new.decidido_por := coalesce(old.decidido_por, auth.uid());
    new.decidido_en := now();
  elsif new.comentario_cliente is distinct from old.comentario_cliente then
    -- Editar la nota de rechazo también cuenta como actividad del cliente.
    new.decidido_por := coalesce(old.decidido_por, auth.uid());
    new.decidido_en := now();
  end if;

  return new;
end;
$$;

drop trigger if exists portal_piezas_firmar on portal_piezas;
create trigger portal_piezas_firmar
  before update on portal_piezas
  for each row execute function public.portal_piezas_firmar_decision();

-- =========================================================================
-- 3. RLS + permisos por columna
-- =========================================================================

alter table portal_piezas enable row level security;

drop policy if exists "cliente_lee_sus_piezas" on portal_piezas;
create policy "cliente_lee_sus_piezas" on portal_piezas
  for select to authenticated
  using (tenant_id = public.current_tenant_id());

drop policy if exists "cliente_decide_sus_piezas" on portal_piezas;
create policy "cliente_decide_sus_piezas" on portal_piezas
  for update to authenticated
  using (tenant_id = public.current_tenant_id())
  with check (tenant_id = public.current_tenant_id());

drop policy if exists "mfa_requerido" on portal_piezas;
create policy "mfa_requerido" on portal_piezas
  as restrictive for all to authenticated
  using (public.mfa_ok()) with check (public.mfa_ok());

-- Supabase le concede UPDATE sobre toda la tabla a 'authenticated' por
-- defecto. Sin este revoke, la policy de arriba dejaría al cliente cambiar
-- también el título o el archivo de su propia pieza.
revoke all on portal_piezas from anon, authenticated;
grant select on portal_piezas to authenticated;
grant update (estado, comentario_cliente, destinos) on portal_piezas to authenticated;
-- anon se queda sin nada: no hay policy para él, pero tampoco privilegio.

-- =========================================================================
-- 4. Verificación
-- =========================================================================
-- Qué columnas puede escribir el cliente (debe devolver exactamente
-- estado y comentario_cliente):
--   select column_name from information_schema.column_privileges
--   where table_name = 'portal_piezas' and grantee = 'authenticated'
--     and privilege_type = 'UPDATE';
--   (debe devolver exactamente: estado, comentario_cliente, destinos)
--
-- Policies:
--   select policyname, cmd from pg_policies where tablename = 'portal_piezas';
--
-- Piezas por fase y estado:
--   select fase, estado, count(*) from portal_piezas group by fase, estado
--   order by fase, estado;
