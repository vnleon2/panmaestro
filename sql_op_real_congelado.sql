-- sql_op_real_congelado.sql — OP: lo REAL se congela al cerrar la orden (precio real del maestro, variaciones de precio y de cantidad)
-- Corrida en Supabase el 15 dic 2026. Idempotente (se puede correr varias veces).

-- Por línea de material (solo hojas: las líneas de subreceta no cuentan, igual que en el consumo de inventario)
alter table op_lineas
  add column if not exists cpg_real      numeric,   -- ₡ por gramo real: precio del maestro el día que se cerró la OP
  add column if not exists costo_real    numeric,   -- cantidad real × precio real
  add column if not exists var_precio    numeric,   -- (precio real − precio STD) × cantidad real
  add column if not exists var_cantidad  numeric;   -- (cantidad real − cantidad STD) × precio STD

-- Total de la orden (se llena al pasarla a Terminada y se borra al reabrirla)
alter table op_ordenes
  add column if not exists costo_real_total     numeric,
  add column if not exists var_precio_total     numeric,
  add column if not exists var_cantidad_total   numeric,
  add column if not exists real_congelado_en    timestamptz;
