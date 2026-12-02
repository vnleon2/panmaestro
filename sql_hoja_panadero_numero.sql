-- Número correlativo de la Hoja del panadero (HP-0001, HP-0002…).
-- Solo agrega una columna a la tabla creada antes; el correlativo usa la tabla correlativos (tipo 'hoja_panadero').
-- Seguro de re-correr. Para deshacer:  alter table hjp_hojas_dia drop column if exists numero;
alter table hjp_hojas_dia add column if not exists numero text;
create unique index if not exists uq_hjp_hojas_dia_numero on hjp_hojas_dia(numero) where numero is not null;
notify pgrst, 'reload schema';
