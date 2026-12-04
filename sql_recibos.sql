-- ════════════════════════════════════════════════════════════════
-- Recibos de cobro y abonos (4 dic 2026)
--
-- Cada pago que entra de un pedido (pan, galleta, comercial o promo) deja un
-- RECIBO con número propio (REC-0000001, correlativo tipo 'recibo').
--   · es_abono = true   → pago hecho con el botón Abonar (incluido el último)
--   · es_abono = false  → recibo automático al marcar el pedido Pagado
--                         (por el saldo que quedaba; si se reabre el pedido
--                         este recibo se anula solo)
-- El saldo de un pedido = total del pedido − recibos VIGENTES. Cuando el saldo
-- llega a 0 el sistema pasa el pedido a Pagado solo, y la VENTA (tabla ventas)
-- se crea UNA sola vez, por el mismo camino de siempre (no se duplica).
--
-- Un recibo no se borra: se ANULA (conserva su número, fecha y motivo) y deja
-- de contar en el saldo. También se puede modificar (monto, fecha, método,
-- referencia).
--
-- Seguro de correr más de una vez.
-- ════════════════════════════════════════════════════════════════

create table if not exists public.recibo (
  id             uuid primary key default gen_random_uuid(),
  numero         text not null unique,                 -- REC-0000001
  fecha          date not null default current_date,   -- fecha del pago
  tipo           text not null
                 check (tipo in ('com','pan','galleta','promo')),
  pedido_id      uuid not null,                        -- id del pedido en Supabase (sin FK: cuatro tablas posibles)
  pedido_ref     text,                                 -- número/etiqueta legible del pedido (ej. PED-0000123)
  cliente_id     text,
  cliente_nom    text,
  monto          numeric(14,2) not null check (monto > 0),
  metodo_pago    text not null default 'sinpe'
                 check (metodo_pago in ('efectivo','sinpe','transferencia','otro')),
  referencia     text,                                 -- comprobante SINPE / transferencia
  es_abono       boolean not null default true,
  total_pedido   numeric(14,2),                        -- total del pedido al emitir (informativo)
  notas          text,
  estado         text not null default 'vigente'
                 check (estado in ('vigente','anulado')),
  anulado_at     timestamptz,
  anulado_motivo text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

-- Búsquedas: por pedido (saldo), por fecha (reportes) y por cliente
create index if not exists recibo_pedido_idx on public.recibo (pedido_id);
create index if not exists recibo_fecha_idx  on public.recibo (fecha);
create index if not exists recibo_cliente_idx on public.recibo (cliente_nom);
create index if not exists recibo_estado_idx on public.recibo (estado);

drop trigger if exists trg_updated_at on public.recibo;
create trigger trg_updated_at before update on public.recibo
  for each row execute function pm_set_updated_at();

-- Seguridad: mismo patrón auth_only que el resto de las tablas
alter table public.recibo enable row level security;
drop policy if exists "auth_only" on public.recibo;
create policy "auth_only" on public.recibo
  for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');

-- Vista de apoyo para los reportes que vienen (estado de cuenta, cuentas por
-- cobrar con antigüedad): lo cobrado VIGENTE por pedido. El total del pedido
-- se calcula en la app (productos + envío + IVA), por eso aquí solo se suma
-- lo cobrado; el saldo = total del pedido − cobrado.
create or replace view public.v_recibo_cobrado as
select tipo,
       pedido_id,
       max(cliente_nom)                          as cliente_nom,
       count(*)                                  as n_recibos,
       sum(monto)                                as cobrado,
       min(fecha)                                as primer_pago,
       max(fecha)                                as ultimo_pago
  from public.recibo
 where estado = 'vigente'
 group by tipo, pedido_id;

notify pgrst, 'reload schema';
