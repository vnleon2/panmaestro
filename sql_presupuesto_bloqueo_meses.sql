-- PanMaestro · Presupuesto: mes que pasa, mes que no se cambia
-- Idempotente. Un mes anterior al mes actual (hora de Costa Rica) no admite insertar, cambiar ni borrar
-- en el budget de ventas (cost_budget_venta) ni en el gasto fijo presupuestado (cost_gasto_budget).
-- Para lo que viene se usa una budget review. El rolling forecast (mps_forecast) no se toca: solo lo bloquea el cierre de mes.

create or replace function public.bloquear_mes_pasado_presupuesto()
returns trigger
language plpgsql
security invoker
as $$
declare
  v_hoy date := date_trunc('month', (now() at time zone 'America/Costa_Rica'))::date;
  v_mes date;
begin
  if TG_OP in ('UPDATE', 'DELETE') then
    v_mes := date_trunc('month', OLD.mes::date)::date;
    if v_mes < v_hoy then
      raise exception 'El mes % ya pasó: el presupuesto no se cambia (usa una budget review para lo que viene)', to_char(v_mes, 'YYYY-MM') using errcode = 'P0001';
    end if;
  end if;
  if TG_OP in ('INSERT', 'UPDATE') then
    v_mes := date_trunc('month', NEW.mes::date)::date;
    if v_mes < v_hoy then
      raise exception 'El mes % ya pasó: el presupuesto no se cambia (usa una budget review para lo que viene)', to_char(v_mes, 'YYYY-MM') using errcode = 'P0001';
    end if;
  end if;
  if TG_OP = 'DELETE' then return OLD; end if;
  return NEW;
end;
$$;

drop trigger if exists trg_mes_pasado_budget_venta on public.cost_budget_venta;
create trigger trg_mes_pasado_budget_venta
  before insert or update or delete on public.cost_budget_venta
  for each row execute function public.bloquear_mes_pasado_presupuesto();

drop trigger if exists trg_mes_pasado_gasto_budget on public.cost_gasto_budget;
create trigger trg_mes_pasado_gasto_budget
  before insert or update or delete on public.cost_gasto_budget
  for each row execute function public.bloquear_mes_pasado_presupuesto();

notify pgrst, 'reload schema';
