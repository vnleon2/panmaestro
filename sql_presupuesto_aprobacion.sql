-- PanMaestro · Presupuesto: aprobación y congelamiento (idempotente)
-- Aprobar una versión congela volúmenes, costos y cifras de entrada hasta que se registre una budget review.
alter table pres_revision add column if not exists estado text not null default 'borrador';
alter table pres_revision drop constraint if exists pres_revision_estado_chk;
alter table pres_revision add constraint pres_revision_estado_chk check (estado in ('borrador','aprobada','reemplazada'));
alter table pres_revision add column if not exists aprobada_en timestamptz;
alter table pres_revision add column if not exists aprobada_nota text;
alter table pres_revision add column if not exists periodo_costos text;
create unique index if not exists uq_pres_revision_aprobada on pres_revision(anio) where estado = 'aprobada' and not anulada;

-- Costo estándar por producto, congelado al aprobar (una fila por producto)
create table if not exists pres_corrida_std (
  id uuid primary key default gen_random_uuid(),
  corrida_id uuid not null references pres_corrida(id) on delete cascade,
  producto_id uuid, codigo text, nombre text,
  kg_pieza numeric(14,6), materiales numeric(20,4), empaque numeric(20,4), mod numeric(20,4),
  cif_fija numeric(20,4), cif_var numeric(20,4), gastos_periodo numeric(20,4), fabrica numeric(20,4), total numeric(20,4),
  unidades_anio numeric(14,2),
  created_at timestamptz not null default now()
);
create unique index if not exists uq_pres_corrida_std on pres_corrida_std(corrida_id, codigo);
-- Cifras de entrada congeladas: período de Costos, nómina por modalidad, reparto, factores de distribución, precios por trimestre
create table if not exists pres_corrida_insumo (
  id uuid primary key default gen_random_uuid(),
  corrida_id uuid not null unique references pres_corrida(id) on delete cascade,
  periodo_costos text, estado_periodo text,
  nomina jsonb, factores jsonb, precios jsonb,
  created_at timestamptz not null default now()
);
create or replace function pres_corrida_inmutable2() returns trigger as $$
begin raise exception 'El costo estándar y las cifras de entrada de un presupuesto aprobado no se modifican (tabla %).', tg_table_name; end; $$ language plpgsql;
drop trigger if exists trg_inmutable on pres_corrida_std;
create trigger trg_inmutable before update on pres_corrida_std for each row execute function pres_corrida_inmutable2();
drop trigger if exists trg_inmutable on pres_corrida_insumo;
create trigger trg_inmutable before update on pres_corrida_insumo for each row execute function pres_corrida_inmutable2();

-- ¿El presupuesto del año está congelado? = hay una versión aprobada y no hay una review (borrador) posterior abierta
create or replace function presupuesto_congelado(p_anio integer) returns boolean as $$
  select exists (select 1 from pres_revision a where a.anio = p_anio and a.estado = 'aprobada' and not a.anulada)
     and not exists (select 1 from pres_revision b where b.anio = p_anio and b.estado = 'borrador' and not b.anulada
                     and b.version > (select max(a.version) from pres_revision a where a.anio = p_anio and a.estado = 'aprobada' and not a.anulada));
$$ language sql stable;

create or replace function bloquear_presupuesto_aprobado() returns trigger as $$
declare v_anio integer;
begin
  if TG_OP in ('UPDATE','DELETE') then
    v_anio := extract(year from OLD.mes::date)::integer;
    if presupuesto_congelado(v_anio) then raise exception 'El presupuesto % está aprobado y congelado: para cambiarlo registra una budget review', v_anio using errcode = 'P0001'; end if;
  end if;
  if TG_OP in ('INSERT','UPDATE') then
    v_anio := extract(year from NEW.mes::date)::integer;
    if presupuesto_congelado(v_anio) then raise exception 'El presupuesto % está aprobado y congelado: para cambiarlo registra una budget review', v_anio using errcode = 'P0001'; end if;
  end if;
  if TG_OP = 'DELETE' then return OLD; end if;
  return NEW;
end; $$ language plpgsql;
drop trigger if exists trg_presupuesto_aprobado_venta on cost_budget_venta;
create trigger trg_presupuesto_aprobado_venta before insert or update or delete on cost_budget_venta for each row execute function bloquear_presupuesto_aprobado();
drop trigger if exists trg_presupuesto_aprobado_gasto on cost_gasto_budget;
create trigger trg_presupuesto_aprobado_gasto before insert or update or delete on cost_gasto_budget for each row execute function bloquear_presupuesto_aprobado();

alter table pres_corrida_std enable row level security;
drop policy if exists auth_only on pres_corrida_std;
create policy auth_only on pres_corrida_std for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');
alter table pres_corrida_insumo enable row level security;
drop policy if exists auth_only on pres_corrida_insumo;
create policy auth_only on pres_corrida_insumo for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');
notify pgrst, 'reload schema';
