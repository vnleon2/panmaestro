-- ═══════════════════════════════════════════════════════════════
-- Panes por unidad de venta (productos_terminados.panes_por_unidad)
--
-- peso_g sigue siendo el PESO DE VENTA (lo que se entrega por el precio).
-- panes_por_unidad dice cuántos panes trae esa unidad (default 1).
-- Peso de cada pan = peso_g ÷ panes_por_unidad (se calcula, no se guarda).
--   Ej.: Pan de Coco Paquete 4 → peso_g 240, panes_por_unidad 4 → 60 g c/u.
--
-- Para deshacer:  alter table productos_terminados drop column panes_por_unidad;
-- ═══════════════════════════════════════════════════════════════
alter table productos_terminados
  add column if not exists panes_por_unidad integer not null default 1
  check (panes_por_unidad >= 1);

comment on column productos_terminados.panes_por_unidad is
  'Cuántos panes trae la unidad de venta (default 1). Peso de cada pan = peso_g / panes_por_unidad.';

-- Los paquetes de 4 que ya existían (peso_g = peso del paquete)
update productos_terminados set panes_por_unidad = 4
 where codigo in ('P008','P009','P021','P024','P032','P049','P050','P051','P069','P070','P072');
