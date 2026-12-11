-- ════════════════════════════════════════════════════════════════
-- Datos de entrega y toma del pedido (10 dic 2026)
--   nota_pedido        → nota general del pedido («sin bolsa», «llamar al llegar»)
--   hora_entrega       → hora o ventana de entrega (texto libre, ej. 9:30 o 8-10 am)
--   direccion_entrega  → dirección o zona de entrega
--   canal              → por dónde entró el pedido (WhatsApp, Teléfono, Web, En persona, Feria, Otro)
--   tomado_por         → quién tomó el pedido
-- Todas opcionales. Seguro de correr más de una vez.
-- ════════════════════════════════════════════════════════════════
alter table pedidos add column if not exists nota_pedido text;
alter table pedidos add column if not exists hora_entrega text;
alter table pedidos add column if not exists direccion_entrega text;
alter table pedidos add column if not exists canal text;
alter table pedidos add column if not exists tomado_por text;
notify pgrst, 'reload schema';
