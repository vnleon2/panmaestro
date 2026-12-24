-- Devolución de plata al cliente (SINPE por defecto). Comprobante DEV-0000001. No se borra: se anula.
create table if not exists public.devolucion_cliente (
  id             uuid primary key default gen_random_uuid(),
  numero         text not null unique,
  fecha          date not null default current_date,
  tipo           text not null check (tipo in ('com','pan','galleta','promo')),
  pedido_id      uuid not null,
  pedido_ref     text,
  cliente_id     text,
  cliente_nom    text,
  monto          numeric(14,2) not null check (monto > 0),
  metodo_pago    text not null default 'sinpe' check (metodo_pago in ('efectivo','sinpe','transferencia','otro')),
  referencia     text,
  motivo         text not null,
  estado         text not null default 'vigente' check (estado in ('vigente','anulada')),
  anulada_at     timestamptz,
  anulada_motivo text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index if not exists devolucion_cliente_ped_idx   on public.devolucion_cliente (pedido_id);
create index if not exists devolucion_cliente_fecha_idx on public.devolucion_cliente (fecha);
drop trigger if exists trg_updated_at on public.devolucion_cliente;
create trigger trg_updated_at before update on public.devolucion_cliente
  for each row execute function pm_set_updated_at();
alter table public.devolucion_cliente enable row level security;
drop policy if exists "auth_only" on public.devolucion_cliente;
create policy "auth_only" on public.devolucion_cliente
  for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');
notify pgrst, 'reload schema';
