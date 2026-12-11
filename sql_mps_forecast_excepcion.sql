-- sql_mps_forecast_excepcion.sql
-- Excepción ejecutiva del rolling forecast: permite descongelar SOLO el mes siguiente al actual en una revisión,
-- sin tope de %, con motivo obligatorio. La revisión queda marcada (excepcion = true) con su motivo.
-- El mes en curso y los demás meses siguen con sus cercas. Requiere sql_mps_forecast_revisiones.sql.
alter table mps_forecast_rev add column if not exists excepcion boolean not null default false;
alter table mps_forecast_rev add column if not exists excepcion_motivo text;

drop function if exists mps_forecast_revisar(text, jsonb);

create or replace function public.mps_forecast_revisar(p_nota text, p_lineas jsonb, p_excepcion_motivo text default null)
 returns jsonb
 language plpgsql
 set search_path to 'public'
as $function$
declare
  v_hoy date := (now() at time zone 'America/Costa_Rica')::date;
  v_base date := date_trunc('month', (now() at time zone 'America/Costa_Rica'))::date;
  pol mps_forecast_politica%rowtype;
  l jsonb;
  v_mes date; v_prod uuid; v_nuevo numeric; v_off int; v_pct numeric; v_max_off int;
  v_ant numeric; v_lim numeric; v_nom text;
  v_exc boolean := nullif(trim(coalesce(p_excepcion_motivo, '')), '') is not null;
  v_uso_exc boolean := false;
  errs text[] := '{}';
  cambios jsonb := '[]'::jsonb;
  v_id uuid; v_num text; n int := 0;
begin
  select * into pol from mps_forecast_politica where id = 1;
  if not found then raise exception 'Falta la política de cercas de tiempo (mps_forecast_politica)'; end if;
  if p_lineas is null or jsonb_typeof(p_lineas) <> 'array' or jsonb_array_length(p_lineas) = 0 then
    raise exception 'No hay cambios para revisar';
  end if;
  select coalesce(max((t->>'offset')::int), -1) into v_max_off from jsonb_array_elements(pol.tramos) t;

  for l in select * from jsonb_array_elements(p_lineas) loop
    v_mes := date_trunc('month', (l->>'mes')::date)::date;
    v_prod := (l->>'producto_id')::uuid;
    v_nuevo := (l->>'unidades')::numeric;
    select coalesce(codigo || ' ' || nombre, v_prod::text) into v_nom from productos_terminados where id = v_prod;
    v_nom := coalesce(v_nom, v_prod::text) || ' ' || to_char(v_mes, 'YYYY-MM');
    if v_nuevo is null or v_nuevo < 0 then errs := errs || (v_nom || ': cantidad inválida'); continue; end if;

    select coalesce((select unidades from mps_forecast where mes = v_mes and producto_id = v_prod),
                    (select unidades from cost_budget_venta where mes = v_mes and producto_id = v_prod), 0) into v_ant;
    if v_nuevo = v_ant then continue; end if;

    v_off := (extract(year from v_mes)::int * 12 + extract(month from v_mes)::int)
           - (extract(year from v_base)::int * 12 + extract(month from v_base)::int);
    if v_off < 0 then errs := errs || (v_nom || ': ese mes ya pasó'); continue; end if;

    -- Excepción ejecutiva: solo el mes siguiente al actual, con motivo, sin tope de %
    if v_off = 1 and v_exc and v_off < pol.meses_congelados then
      v_uso_exc := true;
      cambios := cambios || jsonb_build_object('mes', v_mes, 'producto_id', v_prod, 'antes', v_ant, 'despues', v_nuevo);
      continue;
    end if;

    if v_off < pol.meses_congelados then errs := errs || (v_nom || ': mes congelado'); continue; end if;

    v_pct := null;
    if v_off <= v_max_off then
      select (t->>'pct')::numeric into v_pct from jsonb_array_elements(pol.tramos) t
       where (t->>'offset')::int <= v_off order by (t->>'offset')::int desc limit 1;
    end if;
    if v_pct is not null then
      v_lim := round(v_ant * v_pct / 100, 2);
      if abs(v_nuevo - v_ant) > v_lim then
        errs := errs || case when v_ant = 0
          then v_nom || ': sin unidades vigentes, no se agregan panes dentro de las cercas'
          else format('%s: vigente %s, nuevo %s, máximo ±%s %% (±%s)', v_nom, v_ant, v_nuevo, v_pct, v_lim) end;
        continue;
      end if;
    end if;
    cambios := cambios || jsonb_build_object('mes', v_mes, 'producto_id', v_prod, 'antes', v_ant, 'despues', v_nuevo);
  end loop;

  if array_length(errs, 1) > 0 then
    raise exception 'La revisión no cumple las cercas de tiempo (% error(es)): %', array_length(errs, 1), array_to_string(errs[1:6], ' · ') using errcode = 'P0001';
  end if;
  if jsonb_array_length(cambios) = 0 then
    raise exception 'No hay cambios: todas las cantidades son iguales a las vigentes' using errcode = 'P0001';
  end if;

  perform set_config('pm.forecast_rev', '1', true);
  v_num := 'RF-' || lpad(nextval('mps_forecast_rev_seq')::text, 4, '0');
  insert into mps_forecast_rev (numero, fecha, mes_base, nota, excepcion, excepcion_motivo)
  values (v_num, v_hoy, v_base, nullif(trim(coalesce(p_nota, '')), ''), v_uso_exc,
          case when v_uso_exc then trim(p_excepcion_motivo) end) returning id into v_id;

  for l in select * from jsonb_array_elements(cambios) loop
    insert into mps_forecast_rev_lin (rev_id, mes, producto_id, antes, despues)
    values (v_id, (l->>'mes')::date, (l->>'producto_id')::uuid, (l->>'antes')::numeric, (l->>'despues')::numeric);
    update mps_forecast set unidades = (l->>'despues')::numeric
     where mes = (l->>'mes')::date and producto_id = (l->>'producto_id')::uuid;
    if not found then
      insert into mps_forecast (mes, producto_id, unidades)
      values ((l->>'mes')::date, (l->>'producto_id')::uuid, (l->>'despues')::numeric);
    end if;
    n := n + 1;
  end loop;
  return jsonb_build_object('id', v_id, 'numero', v_num, 'cambios', n, 'excepcion', v_uso_exc);
end;
$function$;
