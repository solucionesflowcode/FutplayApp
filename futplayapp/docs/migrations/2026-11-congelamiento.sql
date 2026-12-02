-- Congelamiento de membresías. Aplicar ANTES del deploy (la API usa estas funciones).
--
--  * Congelar y reactivar son una sola operación (todo o nada).
--  * Congelada no puede comprar otro plan, aunque haya pasado su vencimiento original.
--  * Se reactiva a mano o sola, 1 mes después de congelarla.
--  * Mientras está congelada no se editan fechas, tokens ni estado.

-- ─── 0. Dato: vencimiento corrido a mano para compensar (confirmado por el club) ───
-- Al reactivar se sumaban otra vez los días. Vuelve a su fecha original.
update public.membresia m
   set fecha_vencimiento = m.fecha_inicio + interval '30 days'
  from public.usuario u
 where u.id = m.usuario_id
   and u.nombre = 'Gonzalo Andres Silva Garcia'
   and m.congelada
   and m.fecha_vencimiento = '2026-12-13 03:00:00+00';

-- ─── 1. Compra: una congelada cuenta como plan vigente ───
create or replace function public.usuario_tiene_membresia_vigente(p_usuario_id uuid)
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $$
  select exists (
    select 1 from public.membresia m
    where m.usuario_id = p_usuario_id
      and (auth.uid() is null or auth.uid() = p_usuario_id or public.check_is_staff())
      and (
        m.congelada = true
        or (m.estado = true
            and m.fecha_inicio <= now() and m.fecha_vencimiento >= now()
            and m.tokens_usados < m.tokens_totales)
      )
  );
$$;

-- ─── 2. Congelar ───
-- Cancela las reservas futuras y devuelve sus tokens a ESTA membresía (los
-- partidos no gastan token). Se puede congelar una cerrada por tokens si una
-- reserva futura le devuelve saldo.
create or replace function public.congelar_membresia(p_membresia_id uuid)
returns integer
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  m        membresia%rowtype;
  v_total  integer;
  v_tokens integer;
begin
  select * into m from membresia where id = p_membresia_id for update;
  if not found then
    raise exception 'Membresía no encontrada' using errcode = 'P0002';
  end if;
  if m.congelada then
    raise exception 'La membresía ya está congelada';
  end if;
  if not m.estado and not coalesce(m.sin_tokens, false) then
    raise exception 'Solo se puede congelar una membresía activa';
  end if;
  if not (m.fecha_inicio <= now() and m.fecha_vencimiento >= now()) then
    raise exception 'Solo se puede congelar una membresía dentro de su vigencia';
  end if;
  if not m.estado and exists (
    select 1 from membresia o
     where o.usuario_id = m.usuario_id and o.id <> m.id and o.estado
       and o.fecha_inicio <= now() and o.fecha_vencimiento >= now()
       and o.tokens_usados < o.tokens_totales
  ) then
    raise exception 'El alumno tiene otra membresía activa: congela esa';
  end if;

  with canceladas as (
    update clase_usuario cu
       set asistencia = 'cancelado'
      from clase c
     where c.id = cu.clase_id
       and cu.usuario_id = m.usuario_id
       and cu.asistencia in ('sin_confirmar', 'pendiente', 'confirmado_whatsapp')
       and c.fecha_hora > now()
    returning c.tipo_evento
  )
  select count(*), count(*) filter (where tipo_evento is distinct from 'partido')
    into v_total, v_tokens
    from canceladas;

  -- Igual que devolver_token: baja los usados y lo que sobre suma al total.
  m.tokens_totales := m.tokens_totales + greatest(v_tokens - m.tokens_usados, 0);
  m.tokens_usados  := greatest(m.tokens_usados - v_tokens, 0);

  if m.tokens_usados >= m.tokens_totales then
    -- La excepción deshace también las cancelaciones.
    raise exception 'No se puede congelar una membresía sin tokens: no tiene saldo que pausar';
  end if;

  update membresia
     set tokens_usados = m.tokens_usados,
         tokens_totales = m.tokens_totales,
         estado = true,
         sin_tokens = false,
         congelada = true,
         fecha_congelamiento = now()
   where id = m.id;

  return v_total;
end $$;

-- ─── 3. Reactivar ───
-- El vencimiento se corre por el tiempo que estuvo congelada.
create or replace function public.reactivar_membresia(p_membresia_id uuid)
returns timestamptz
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  m       membresia%rowtype;
  v_vence timestamptz;
begin
  select * into m from membresia where id = p_membresia_id for update;
  if not found then
    raise exception 'Membresía no encontrada' using errcode = 'P0002';
  end if;
  if not m.congelada then
    raise exception 'La membresía no está congelada';
  end if;
  if m.fecha_congelamiento is null then
    raise exception 'La membresía no tiene fecha de congelamiento registrada';
  end if;

  update membresia
     set congelada = false,
         fecha_congelamiento = null,
         fecha_vencimiento = m.fecha_vencimiento + (now() - m.fecha_congelamiento),
         estado = (m.tokens_usados < m.tokens_totales),
         sin_tokens = (m.tokens_usados >= m.tokens_totales)
   where id = m.id
  returning fecha_vencimiento into v_vence;

  return v_vence;
end $$;

-- ─── 4. Reactivación automática al mes ───
create or replace function public.reactivar_congeladas_al_mes()
returns integer
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  r record;
  n integer := 0;
begin
  for r in
    select id from membresia
     where congelada and fecha_congelamiento + interval '1 month' <= now()
       for update skip locked
  loop
    perform reactivar_membresia(r.id);
    n := n + 1;
  end loop;
  return n;
end $$;

revoke all on function public.congelar_membresia(uuid) from public, anon, authenticated;
revoke all on function public.reactivar_membresia(uuid) from public, anon, authenticated;
revoke all on function public.reactivar_congeladas_al_mes() from public, anon, authenticated;
grant execute on function public.congelar_membresia(uuid) to service_role;
grant execute on function public.reactivar_membresia(uuid) to service_role;

-- Cada hora. cron.schedule con el mismo nombre reemplaza el trabajo.
select cron.schedule('futplay-reactivar-congeladas', '5 * * * *',
                     'select public.reactivar_congeladas_al_mes()');

-- ─── 5. Congelada: no se editan fechas, tokens ni estado ───
create or replace function public.proteger_membresia_congelada()
returns trigger
language plpgsql
set search_path to 'public'
as $$
begin
  if old.congelada and new.congelada and (
       new.fecha_inicio, new.fecha_vencimiento, new.fecha_congelamiento,
       new.tokens_totales, new.tokens_usados, new.estado, new.sin_tokens
     ) is distinct from (
       old.fecha_inicio, old.fecha_vencimiento, old.fecha_congelamiento,
       old.tokens_totales, old.tokens_usados, old.estado, old.sin_tokens
     ) then
    raise exception 'La membresía está congelada: reactívala antes de editar fechas, tokens o estado';
  end if;
  return new;
end $$;

drop trigger if exists trg_membresia_congelada_protegida on public.membresia;
create trigger trg_membresia_congelada_protegida
  before update on public.membresia
  for each row execute function public.proteger_membresia_congelada();
