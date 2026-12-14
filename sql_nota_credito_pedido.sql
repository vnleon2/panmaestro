-- ════════════════════════════════════════════════════════════════
-- Nota de crédito sobre pedido FACTURADO y NO pagado (14 dic 2026)
--
-- Cuando un pedido comercial ya tiene factura y se entregó, pero aún no se
-- ha cobrado todo (no hay venta registrada), el monto facturado no se puede
-- tocar: se corrige con una NOTA DE CRÉDITO.
--
--   · tipo 'financiera' (la que se usa hoy): solo corrige el MONTO. No mueve
--     inventario ni reversa costo (el producto se horneó y se entregó).
--     Asiento: Debe 4901 Devoluciones y rebajas / Haber 1201 Cuentas por cobrar.
--   · tipo 'devolucion' (reservado, aún sin pantalla): la que además devuelve
--     mercadería al inventario.
--
-- Usa el MISMO correlativo 'nota_credito' (NC-0000001) que "Reversar venta".
-- El total a cobrar del pedido = productos + envío − notas de crédito vigentes.
-- Una nota no se borra: se ANULA (conserva su número, fecha y motivo).
--
-- Seguro de correr más de una vez.
-- ════════════════════════════════════════════════════════════════

create table if not exists public.nota_credito_pedido (
  id             uuid primary key default gen_random_uuid(),
  numero         text not null unique,                  -- NC-0000001
  fecha          date not null default current_date,
  tipo           text not null default 'financiera'
                 check (tipo in ('financiera','devolucion')),
  pedido_id      uuid not null,                         -- pedidos.id (sin FK, igual que recibo)
  pedido_ref     text,                                  -- PED-0000123
  factura        text,                                  -- FAC-… sobre la que se emite
  cliente_id     text,
  cliente_nom    text,
  monto          numeric(14,2) not null check (monto > 0),
  motivo         text not null,
  nota           text,
  detalle        jsonb,                                 -- [{linea_id, pid, nombre, cant, precio, monto}]
  estado         text not null default 'vigente'
                 check (estado in ('vigente','anulada')),
  anulada_at     timestamptz,
  anulada_motivo text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

create index if not exists nota_credito_pedido_ped_idx    on public.nota_credito_pedido (pedido_id);
create index if not exists nota_credito_pedido_fecha_idx  on public.nota_credito_pedido (fecha);
create index if not exists nota_credito_pedido_cli_idx    on public.nota_credito_pedido (cliente_nom);
create index if not exists nota_credito_pedido_estado_idx on public.nota_credito_pedido (estado);

drop trigger if exists trg_updated_at on public.nota_credito_pedido;
create trigger trg_updated_at before update on public.nota_credito_pedido
  for each row execute function pm_set_updated_at();

alter table public.nota_credito_pedido enable row level security;
drop policy if exists "auth_only" on public.nota_credito_pedido;
create policy "auth_only" on public.nota_credito_pedido
  for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');

notify pgrst, 'reload schema';
