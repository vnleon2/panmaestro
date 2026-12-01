-- Hoja de Control del Proceso (hcp_*) — 2 cambios, SOLO ADITIVOS (no borra ni modifica datos existentes)
-- 1) Parámetros del testigo: vasito de 2 oz, 30 g de masa, arranca al 50 % del vaso
-- 2) Uno o más productos por hoja, cada uno con su orden de producción OPCIONAL

-- ===== 1) Parámetros del testigo (a nivel de hoja) =====
-- Las hojas existentes (HC-0001) reciben automáticamente 2 oz / 30 g / 50 %.
alter table public.hcp_hojas
  add column if not exists testigo_vaso_oz       numeric default 2,
  add column if not exists testigo_peso_g        numeric default 30,
  add column if not exists testigo_nivel_ini_pct numeric default 50;

-- ===== 2) Productos por hoja =====
create table if not exists public.hcp_hoja_productos (
  id              uuid primary key default gen_random_uuid(),
  hoja_id         uuid not null references public.hcp_hojas(id) on delete cascade,
  orden           int  not null default 1,          -- posición del producto dentro de la hoja
  producto_cod    text,
  producto_nombre text,
  cliente_nom     text,
  orden_id        uuid references public.op_ordenes(id) on delete set null,  -- OPCIONAL
  op_numero       text,                                                      -- OPCIONAL
  masa_pedida_g   numeric,
  merma_pct       numeric,
  masa_inicial_g  numeric,
  notas           text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create index if not exists hcp_hoja_productos_hoja_idx on public.hcp_hoja_productos(hoja_id);

alter table public.hcp_hoja_productos enable row level security;
drop policy if exists auth_only on public.hcp_hoja_productos;
create policy auth_only on public.hcp_hoja_productos
  for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');

drop trigger if exists trg_updated_at on public.hcp_hoja_productos;
create trigger trg_updated_at before update on public.hcp_hoja_productos
  for each row execute function pm_set_updated_at();

-- ===== 3) Copiar el producto que ya tienen las hojas existentes =====
-- (hcp_hojas NO se toca: sus columnas de producto quedan como están)
insert into public.hcp_hoja_productos
  (hoja_id, orden, producto_cod, producto_nombre, cliente_nom, orden_id, op_numero,
   masa_pedida_g, merma_pct, masa_inicial_g)
select h.id, 1, h.producto_cod, h.producto_nombre, h.cliente_nom, h.orden_id, h.op_numero,
       h.masa_pedida_g, h.merma_pct, h.masa_inicial_g
from public.hcp_hojas h
where (h.producto_cod is not null or h.orden_id is not null)
  and not exists (select 1 from public.hcp_hoja_productos p where p.hoja_id = h.id);

notify pgrst, 'reload schema';
