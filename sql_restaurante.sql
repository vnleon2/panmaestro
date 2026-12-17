-- ════════════════════════════════════════════════════════════════════════
-- Restaurante · categoría COMIDA (17 dic 2026)
--
-- Nuevo catálogo "Tipos restaurante" (hallacas, platos, comida preparada).
-- Vive en la MISMA tabla productos_terminados con tipo = 'restaurante'
-- (códigos C001, C002…): mismo maestro de ingredientes, mismas recetas (BOM)
-- y mismas bodegas. Un pedido con estos productos es un pedido normal.
-- No crea tablas nuevas. Seguro de re-correr.
-- ════════════════════════════════════════════════════════════════════════

-- 1) Categoría de Mercadeo «Comida» (orden 8, después de las 7 existentes)
insert into categorias (codigo, nombre, orden) values
  ('COMI', 'Comida', 8)
on conflict (codigo) do nothing;

-- 2) Que productos_terminados.tipo acepte 'restaurante'.
--    a) Si la columna es un tipo ENUM, se agrega el valor.
do $$
declare t text;
begin
  select udt_name into t from information_schema.columns
   where table_schema = 'public' and table_name = 'productos_terminados' and column_name = 'tipo';
  if t is not null and exists (select 1 from pg_type where typname = t and typtype = 'e') then
    execute format('alter type %I add value if not exists %L', t, 'restaurante');
  end if;
end $$;

--    b) Si existe un CHECK que limita tipo a pan/galleta, se reemplaza por uno que
--       también acepta restaurante (y 'otro', que ya usa el sistema).
do $$
declare r record;
begin
  for r in
    select conname from pg_constraint
     where conrelid = 'public.productos_terminados'::regclass
       and contype = 'c'
       and pg_get_constraintdef(oid) ilike '%tipo%'
       and pg_get_constraintdef(oid) ilike '%galleta%'
  loop
    execute format('alter table public.productos_terminados drop constraint %I', r.conname);
  end loop;
end $$;

--    c) Se vuelve a poner la validación, ahora con restaurante incluido.
alter table public.productos_terminados
  add constraint productos_terminados_tipo_check
  check (tipo = any (array['pan'::text, 'galleta'::text, 'restaurante'::text]));

-- Verificación rápida:
-- select codigo, nombre, orden from categorias order by orden;
-- select codigo, nombre, tipo from productos_terminados where tipo = 'restaurante' order by codigo;
