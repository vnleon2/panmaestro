-- Nómina y beneficios (documentos numerados NOM-/PBN-, anulables sin borrar)
create table if not exists cont_nomina (
  id uuid primary key default gen_random_uuid(),
  numero text not null unique,
  tipo text not null check (tipo in ('nomina','pago_beneficios')),
  fecha date not null,
  colaborador_id uuid,
  colaborador_nom text,
  sueldo numeric not null default 0,
  beneficios numeric not null default 0,
  medio text not null default 'sinpe' check (medio in ('efectivo','sinpe')),
  concepto text,
  distribucion jsonb,
  anulado boolean not null default false,
  anulado_motivo text,
  anulado_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table cont_nomina enable row level security;
create policy auth_only on cont_nomina for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');
insert into cont_cuentas (codigo,nombre,tipo,activo) values
('5110','Nómina pagada (cuenta de tránsito: se distribuye sola)','costo',true),
('5111','Beneficios de nómina (cuenta de tránsito: se distribuye sola)','costo',true),
('2210','Provisión de beneficios de nómina (cargas, aguinaldo, vacaciones, cesantía)','pasivo',true),
('6111','Gastos de venta (personal)','gasto',true),
('6112','Gastos de administración (personal)','gasto',true),
('6113','Capacidad ociosa (personal)','gasto',true)
on conflict do nothing;
