-- =============================================================================
-- LASHSTUDIOBYMIRI — Seguridad de la base de datos (Supabase)
--
-- Qué hace:
--   * Activa Row Level Security (RLS) en bookings, config y page_changes.
--   * El público SOLO puede: ver textos/horarios/config de la página y CREAR un turno nuevo.
--     No puede ver nombres de clientas, ni borrar, ni modificar turnos, ni cambiar la página.
--   * Solo los emails cargados en public.admin_emails (Miri) pueden ver todo y editar.
--   * Crea la vista public.booked_slots: horarios ocupados SIN nombres, para el calendario.
--
-- Cómo usarlo (una sola vez):
--   1. Publicá primero la versión nueva de la página (la que pide usuario y contraseña).
--   2. Supabase → Authentication → Users → "Add user": creá el usuario de Miri con
--      email y contraseña (marcá "Auto confirm user").
--   3. Supabase → Authentication → Sign In / Providers: desactivá "Allow new users to sign up".
--   4. Cambiá el email de abajo (TU_EMAIL_DE_ADMIN) por el email del paso 2.
--   5. Supabase → SQL Editor → pegá TODO este archivo → Run.
--
-- Se puede volver a correr sin problema (es idempotente).
-- =============================================================================

begin;

-- ---------- Admins ----------
create table if not exists public.admin_emails (
  email text primary key
);
alter table public.admin_emails enable row level security;
revoke all on public.admin_emails from anon, authenticated;

insert into public.admin_emails (email)
values (lower('TU_EMAIL_DE_ADMIN'))
on conflict (email) do nothing;

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.admin_emails
    where email = lower(coalesce(auth.jwt() ->> 'email', ''))
  );
$$;
revoke all on function public.is_admin() from public;
grant execute on function public.is_admin() to anon, authenticated;

-- ---------- Borrar políticas viejas (por si alguna dejaba todo abierto) ----------
do $$
declare pol record;
begin
  for pol in
    select policyname, tablename from pg_policies
    where schemaname = 'public' and tablename in ('bookings', 'config', 'page_changes')
  loop
    execute format('drop policy if exists %I on public.%I', pol.policyname, pol.tablename);
  end loop;
end $$;

-- ---------- bookings (turnos) ----------
alter table public.bookings enable row level security;

-- Cualquiera puede reservar un turno NUEVO (no pisar uno existente: eso da error 409)
create policy "public_insert_bookings" on public.bookings
  for insert to anon, authenticated
  with check (
    length(id::text) between 5 and 120
    and length(coalesce(service::text, '')) <= 1000
  );

-- Solo la admin ve los turnos completos (con nombres), los edita o los borra
create policy "admin_select_bookings" on public.bookings
  for select to authenticated using (public.is_admin());
create policy "admin_update_bookings" on public.bookings
  for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "admin_delete_bookings" on public.bookings
  for delete to authenticated using (public.is_admin());

-- Vista pública para el calendario: solo qué horarios están ocupados, sin datos personales.
-- (Es de solo lectura y no expone la columna "service", que es donde se guarda el nombre.)
drop view if exists public.booked_slots;
create view public.booked_slots as
  select id, date, time from public.bookings;
revoke all on public.booked_slots from anon, authenticated;
grant select on public.booked_slots to anon, authenticated;

-- ---------- config (WhatsApp y alias) ----------
alter table public.config enable row level security;
create policy "public_read_config" on public.config
  for select to anon, authenticated using (true);
create policy "admin_insert_config" on public.config
  for insert to authenticated with check (public.is_admin());
create policy "admin_update_config" on public.config
  for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "admin_delete_config" on public.config
  for delete to authenticated using (public.is_admin());

-- ---------- page_changes (textos, fotos y horarios de la página) ----------
alter table public.page_changes enable row level security;
create policy "public_read_page_changes" on public.page_changes
  for select to anon, authenticated using (true);
create policy "admin_insert_page_changes" on public.page_changes
  for insert to authenticated with check (public.is_admin());
create policy "admin_update_page_changes" on public.page_changes
  for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "admin_delete_page_changes" on public.page_changes
  for delete to authenticated using (public.is_admin());

commit;

-- ---------- Comprobación rápida (opcional) ----------
-- select tablename, rowsecurity from pg_tables
--   where schemaname = 'public' and tablename in ('bookings','config','page_changes','admin_emails');
-- select * from pg_policies where schemaname = 'public';
