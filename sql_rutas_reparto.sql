-- Rutas de reparto (centro + 2 km a la redonda) y zona habitual del cliente. Seguro de correr más de una vez.
-- Para deshacer:  alter table clientes drop column if exists zona_ruta_id; alter table zonas_ruta drop column if exists ruta;
alter table zonas_ruta add column if not exists ruta text;
alter table clientes add column if not exists zona_ruta_id uuid references zonas_ruta(id);

update zonas_ruta z set ruta = v.ruta
from (values
  ('R01 Flores',       array['ZON 01-01','ZON 01-02','ZON 01-03']),
  ('R02 Belén',        array['ZON 02-01','ZON 02-02','ZON 02-03']),
  ('R03 Heredia',      array['ZON 03-01','ZON 03-02','ZON 03-03']),
  ('R04 Uruca-Sabana', array['ZON 05-01','ZON 05-02','ZON 05-03','ZON 05-04']),
  ('R05 Escazú',       array['ZON 06-01','ZON 06-03','ZON 06-04']),
  ('R06 Santa Ana',    array['ZON 07-01']),
  ('R07 Lindora',      array['ZON 07-02']),
  ('R08 Alajuela',     array['ZON 04-01'])
) v(ruta, codigos)
where z.codigo = any(v.codigos) and z.ruta is null;

notify pgrst, 'reload schema';
