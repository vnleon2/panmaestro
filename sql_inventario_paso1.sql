-- Inventario por bodegas (paso 1). Todo en gramos. Arranque en cero el 2026-12-08.
-- YA APLICADO en Supabase el 2026-12-08 (migración inventario_paso1_maestros_y_transacciones). Es idempotente.
create table if not exists public.inv_tipos_bodega (
  id uuid primary key default gen_random_uuid(),
  codigo text not null unique,
  nombre text not null,
  comportamiento text not null check (comportamiento in ('materiales','terminados','otra')),
  activo boolean not null default true,
  created_at timestamptz not null default now()
);
create table if not exists public.inv_bodegas (
  id uuid primary key default gen_random_uuid(),
  codigo text not null unique,
  nombre text not null,
  tipo_id uuid not null references public.inv_tipos_bodega(id),
  es_consumo boolean not null default false,
  activo boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.inv_docs (
  id uuid primary key default gen_random_uuid(),
  numero text not null unique,
  tipo text not null check (tipo in ('compra','devolucion','ajuste','transferencia','consumo','produccion','venta')),
  fecha date not null,
  bodega_id uuid not null references public.inv_bodegas(id),
  bodega_destino_id uuid references public.inv_bodegas(id),
  proveedor text, factura text, orden_compra text, concepto text, notas text, origen_ref text,
  anulado boolean not null default false, anulado_motivo text, anulado_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.inv_lineas (
  id uuid primary key default gen_random_uuid(),
  doc_id uuid not null references public.inv_docs(id) on delete cascade,
  item_tipo text not null check (item_tipo in ('ingrediente','producto')),
  item_id uuid not null,
  cantidad_g numeric not null,
  costo_real_total numeric,
  created_at timestamptz not null default now()
);
create index if not exists inv_docs_fecha_idx on public.inv_docs(fecha);
create index if not exists inv_docs_bodega_idx on public.inv_docs(bodega_id);
create index if not exists inv_lineas_doc_idx on public.inv_lineas(doc_id);
create index if not exists inv_lineas_item_idx on public.inv_lineas(item_tipo, item_id);
alter table public.inv_tipos_bodega enable row level security;
alter table public.inv_bodegas enable row level security;
alter table public.inv_docs enable row level security;
alter table public.inv_lineas enable row level security;
create policy auth_only on public.inv_tipos_bodega for all using (auth.role() = 'authenticated');
create policy auth_only on public.inv_bodegas for all using (auth.role() = 'authenticated');
create policy auth_only on public.inv_docs for all using (auth.role() = 'authenticated');
create policy auth_only on public.inv_lineas for all using (auth.role() = 'authenticated');
insert into public.inv_tipos_bodega (codigo, nombre, comportamiento) values
  ('MP','Materiales productivos','materiales'),('PT','Productos terminados','terminados'),
  ('SU','Suministros','otra'),('NP','No productivo','otra') on conflict (codigo) do nothing;
insert into public.inv_bodegas (codigo, nombre, tipo_id, es_consumo)
  select '01','Bodega principal de materiales', id, true from public.inv_tipos_bodega where codigo='MP' on conflict (codigo) do nothing;
insert into public.inv_bodegas (codigo, nombre, tipo_id, es_consumo)
  select '02','Bodega de productos terminados', id, false from public.inv_tipos_bodega where codigo='PT' on conflict (codigo) do nothing;

-- Paso 2 (YA APLICADO el 2026-12-08, migración inventario_paso2_consumo_op): el consumo de una OP guarda lo aprobado junto a lo real.
alter table public.inv_lineas add column if not exists cant_aprobada_g numeric;
alter table public.inv_lineas add column if not exists nota text;
create index if not exists inv_docs_origen_idx on public.inv_docs(origen_ref);
