-- sql_mps_forecast_excepcion.sql
-- Excepción ejecutiva del rolling forecast: permite descongelar SOLO el mes siguiente al actual en una revisión,
-- sin tope de %, con motivo obligatorio. La revisión queda marcada (excepcion = true) con su motivo.
-- El mes en curso y los demás meses siguen con sus cercas. Requiere sql_mps_forecast_revisiones.sql.
-- La función completa (mps_forecast_revisar con 3 parámetros) está en la migración mps_forecast_excepcion_ejecutiva.
alter table mps_forecast_rev add column if not exists excepcion boolean not null default false;
alter table mps_forecast_rev add column if not exists excepcion_motivo text;
drop function if exists mps_forecast_revisar(text, jsonb);
-- create or replace function mps_forecast_revisar(p_nota text, p_lineas jsonb, p_excepcion_motivo text default null) … (ver la migración)
