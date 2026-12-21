-- Toma de inventario físico (entrega 1: toma, foto de saldos, hoja de conteo y grabado de conteos).
-- Es idempotente: se puede correr más de una vez sin dañar nada. No toca ninguna tabla existente.
-- Para deshacer:  drop table if exists public.inv_toma_lineas; drop table if exists public.inv_tomas;

create table if not exists public.inv_tomas (
  id uuid primary key default gen_random_uuid(),
  numero text not null unique,                               -- TOM-0000001 (correlativo 'inv_toma')
  tipo text not null check (tipo in ('total','ciclico')),    -- total = anual · ciclico = por selección
  fecha date not null,
  bodega_id uuid not null references public.inv_bodegas(id),
  estado text not null default 'abierta' check (estado in ('abierta','confirmada','ajustada')),
  notas text,
  ajuste_doc_id uuid references public.inv_docs(id),         -- la usa la entrega 2 (ajuste que corrige el inventario)
  anulado boolean not null default false,
  anulado_motivo text,
  anulado_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.inv_toma_lineas (
  id uuid primary key default gen_random_uuid(),
  toma_id uuid not null references public.inv_tomas(id) on delete cascade,
  item_tipo text not null check (item_tipo in ('ingrediente','producto')),
  item_id uuid not null,
  saldo_foto numeric not null default 0,                     -- saldo del sistema congelado al generar la hoja (g en materiales, uds en terminados)
  costo_std numeric not null default 0,                      -- costo estándar por g (materiales) o por ud (terminados) congelado en la foto
  foto_at timestamptz not null default now(),
  conteo numeric,                                            -- null = aún sin contar; 0 es un conteo válido
  conteo_at timestamptz,
  created_at timestamptz not null default now(),
  unique (toma_id, item_tipo, item_id)
);

create index if not exists inv_tomas_fecha_idx on public.inv_tomas(fecha);
create index if not exists inv_tomas_bodega_idx on public.inv_tomas(bodega_id);
create index if not exists inv_toma_lineas_toma_idx on public.inv_toma_lineas(toma_id);

alter table public.inv_tomas enable row level security;
alter table public.inv_toma_lineas enable row level security;
drop policy if exists auth_only on public.inv_tomas;
drop policy if exists auth_only on public.inv_toma_lineas;
create policy auth_only on public.inv_tomas for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');
create policy auth_only on public.inv_toma_lineas for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');

notify pgrst, 'reload schema';
