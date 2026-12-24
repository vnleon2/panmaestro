-- Maestro de zonas / rutas de entrega y su asignación al pedido. Seguro de correr más de una vez.
-- Para deshacer:  alter table pedidos drop column if exists zona_ruta_id; drop table if exists zonas_ruta;
create table if not exists zonas_ruta (
  id uuid primary key default gen_random_uuid(),
  codigo text not null unique,
  nombre text not null,
  sectores text,
  activo boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table pedidos add column if not exists zona_ruta_id uuid references zonas_ruta(id);
create index if not exists idx_pedidos_zona_ruta on pedidos(zona_ruta_id);

drop trigger if exists trg_updated_at on zonas_ruta;
create trigger trg_updated_at before update on zonas_ruta for each row execute function pm_set_updated_at();

alter table zonas_ruta enable row level security;
drop policy if exists "auth_only" on zonas_ruta;
create policy "auth_only" on zonas_ruta for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');

notify pgrst, 'reload schema';

-- Devolución sobre pedido sin pagar: plata devuelta cuando lo abonado supera el nuevo total.
alter table nota_credito_pedido add column if not exists reembolso numeric(14,2) not null default 0;
alter table nota_credito_pedido add column if not exists reembolso_metodo text;
notify pgrst, 'reload schema';
