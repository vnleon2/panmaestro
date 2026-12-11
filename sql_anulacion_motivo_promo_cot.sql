-- Motivo y fecha al anular pedidos promocionales y cotizaciones (10 dic 2026).
-- Anular no borra: queda el número, el motivo y cuándo. Seguro de correr más de una vez.
alter table pedido_promo add column if not exists anulado_motivo text;
alter table pedido_promo add column if not exists anulado_at timestamptz;
alter table cotizacion add column if not exists anulado_motivo text;
alter table cotizacion add column if not exists anulado_at timestamptz;
notify pgrst, 'reload schema';
