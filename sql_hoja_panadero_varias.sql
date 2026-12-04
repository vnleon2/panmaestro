-- ═══════════════════════════════════════════════════════════════
-- Hoja del panadero: VARIAS hojas por fecha (una fila por hoja, con su número HP-xxxx)
--   Antes la llave era la fecha (una sola hoja por día): pedir una hoja nueva devolvía la del día y la pisaba.
--   Ahora la llave es un id propio; el número HP-xxxx sigue siendo único (índice uq_hjp_hojas_dia_numero).
-- Las hojas que ya existen se conservan tal cual (reciben su id solo).
-- Seguro de re-correr. No borra datos.
-- ═══════════════════════════════════════════════════════════════
alter table hjp_hojas_dia add column if not exists id uuid default gen_random_uuid();
update hjp_hojas_dia set id = gen_random_uuid() where id is null;
alter table hjp_hojas_dia alter column id set not null;

do $$
begin
  if exists (select 1 from pg_constraint where conrelid = 'hjp_hojas_dia'::regclass and contype = 'p'
             and conkey = (select array_agg(attnum) from pg_attribute where attrelid = 'hjp_hojas_dia'::regclass and attname = 'fecha')) then
    alter table hjp_hojas_dia drop constraint hjp_hojas_dia_pkey;
    alter table hjp_hojas_dia add primary key (id);
  end if;
end $$;

create index if not exists ix_hjp_hojas_dia_fecha on hjp_hojas_dia(fecha);
alter table hjp_hojas_dia add column if not exists numero text;
create unique index if not exists uq_hjp_hojas_dia_numero on hjp_hojas_dia(numero) where numero is not null;

notify pgrst, 'reload schema';
-- Para deshacer (solo si no hay dos hojas con la misma fecha):
--   alter table hjp_hojas_dia drop constraint hjp_hojas_dia_pkey; alter table hjp_hojas_dia add primary key (fecha);
