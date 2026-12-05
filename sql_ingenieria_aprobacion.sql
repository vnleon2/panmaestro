-- ═══════════════════════════════════════════════════════════════════
-- Ingeniería Industrial · Aprobación del estándar
-- Regla: la ruta de Costos SOLO la escribe un estándar APROBADO. Al aprobar queda
-- grabado quién (código de usuario) y cuándo, y la hoja pasa a ser la fuente de los pasos.
-- Idempotente: se puede correr más de una vez.
-- Rollback:
--   drop trigger if exists trg_ing_estandar_aprobacion on ing_estandar;
--   drop function if exists ing_estandar_exige_aprobacion();
--   alter table ing_estandar drop column if exists aprobado_por, drop column if exists aprobado_cod, drop column if exists aprobado_en;
--   drop table if exists app_aprobadores;
-- ═══════════════════════════════════════════════════════════════════

-- 1 · Quién aprobó y cuándo
alter table ing_estandar
  add column if not exists aprobado_por uuid,
  add column if not exists aprobado_cod text,
  add column if not exists aprobado_en  timestamptz;

-- 2 · Quién puede aprobar (código de usuario de cada aprobador)
create table if not exists app_aprobadores (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  codigo     text not null unique,
  nombre     text,
  activo     boolean not null default true,
  created_at timestamptz not null default now()
);
alter table app_aprobadores enable row level security;
drop policy if exists auth_only on app_aprobadores;
create policy auth_only on app_aprobadores for all
  using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');

-- Primer aprobador: el dueño. El código es provisional; se cambia con:
--   update app_aprobadores set codigo = 'XX' where user_id = '0a773115-4dd3-4b89-ac98-2e6c7c988824';
insert into app_aprobadores (user_id, codigo, nombre)
select id, 'vnleon2', 'Víctor León' from auth.users where email = 'vnleon2@gmail.com'
on conflict (user_id) do nothing;

-- 3 · Los estándares que ya existían y alimentan las rutas actuales quedan como aprobados por migración
update ing_estandar
   set aprobado_cod = 'MIGRACION', aprobado_en = now()
 where estado in ('vigente', 'archivado') and aprobado_cod is null;

-- 4 · Candado: un estándar no puede estar vigente sin aprobación
create or replace function ing_estandar_exige_aprobacion() returns trigger
language plpgsql as $$
begin
  if new.estado = 'vigente' and (new.aprobado_cod is null or new.aprobado_en is null) then
    raise exception 'Un estándar vigente necesita aprobación (aprobado_cod y aprobado_en)';
  end if;
  return new;
end $$;

drop trigger if exists trg_ing_estandar_aprobacion on ing_estandar;
create trigger trg_ing_estandar_aprobacion
  before insert or update on ing_estandar
  for each row execute function ing_estandar_exige_aprobacion();

notify pgrst, 'reload schema';

-- Verificación:
--   select estado, count(*), count(aprobado_cod) from ing_estandar group by 1;
--   select * from app_aprobadores;
