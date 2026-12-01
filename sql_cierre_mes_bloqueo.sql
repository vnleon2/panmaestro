-- PanMaestro · Mes cerrado = mes bloqueado (budget y rolling forecast)
-- Depende de sql_cierre_mes.sql (tabla cierre_mes). Idempotente.
-- Si el mes tiene fila en cierre_mes, no se puede insertar, cambiar ni borrar
-- su budget (cost_budget_venta) ni su forecast (mps_forecast).

create or replace function public.bloquear_mes_cerrado()
returns trigger
language plpgsql
security invoker
as $$
declare
  v_mes date;
begin
  v_mes := date_trunc('month', coalesce(NEW.mes, OLD.mes)::date)::date;
  if exists (select 1 from public.cierre_mes where mes = v_mes) then
    raise exception 'El mes % está cerrado: no se puede cambiar su % (hay que reabrirlo primero)',
      to_char(v_mes, 'YYYY-MM'),
      case TG_TABLE_NAME when 'cost_budget_venta' then 'budget' else 'forecast' end
      using errcode = 'P0001';
  end if;
  -- si se mueve una fila a otro mes, también el mes de destino debe estar abierto
  if TG_OP = 'UPDATE' and date_trunc('month', OLD.mes::date) <> date_trunc('month', NEW.mes::date) then
    if exists (select 1 from public.cierre_mes where mes = date_trunc('month', OLD.mes::date)::date) then
      raise exception 'El mes % está cerrado', to_char(OLD.mes::date, 'YYYY-MM') using errcode = 'P0001';
    end if;
  end if;
  if TG_OP = 'DELETE' then return OLD; end if;
  return NEW;
end;
$$;

drop trigger if exists trg_bloq_cierre_budget on public.cost_budget_venta;
create trigger trg_bloq_cierre_budget
  before insert or update or delete on public.cost_budget_venta
  for each row execute function public.bloquear_mes_cerrado();

drop trigger if exists trg_bloq_cierre_forecast on public.mps_forecast;
create trigger trg_bloq_cierre_forecast
  before insert or update or delete on public.mps_forecast
  for each row execute function public.bloquear_mes_cerrado();

notify pgrst, 'reload schema';
