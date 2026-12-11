-- ═══════════════════════════════════════════════════════════════
-- Pedidos de Pan y Galletas — precio por línea con motivo y donación
--   precio_lista : precio de lista (maestro) vigente al tomar la línea
--   nota_precio  : por qué el precio es distinto del de lista (queda en la línea)
--   donacion     : la línea se regala; su valor a precio de lista va a gastos de promoción al cerrar el pedido
-- Seguro de re-correr (IF NOT EXISTS). No toca datos existentes.
-- ═══════════════════════════════════════════════════════════════
alter table pedido_lineas add column if not exists precio_lista numeric;
alter table pedido_lineas add column if not exists nota_precio  text;
alter table pedido_lineas add column if not exists donacion     boolean not null default false;
