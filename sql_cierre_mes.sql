-- sql_cierre_mes.sql — CIERRE DE MES: la foto congelada del mes
--
-- Una foto por mes y por producto con lo que se necesita para los tres indicadores:
--   · budget        (cost_budget_venta)
--   · forecast      (mps_forecast; si el producto no tiene fila corregida, vale el budget — igual que
--                    la pantalla del Rolling forecast)
--   · venta_real    (ventas_reales_matriz: lo PAGADO en el mes; reversos restan)
--   · prod_real     (órdenes de producción emitidas con fecha de inicio en el mes, sin anuladas)
-- y, en el encabezado, los totales en colones del mes: ventas (neto de reversos) y gastos.
--
-- Funciones (security invoker → respetan RLS, solo usuarios autenticados):
--   cierre_mes_calcular(p_mes)  → lee y calcula la foto SIN guardar nada (vista previa)
--   cierre_mes_cerrar(p_mes, p_notas) → guarda la foto. Si el mes ya estaba cerrado, la reemplaza
--                                       y sube la versión (el historial de versiones queda en el contador).
-- Reglas: venta = pagado (mes = fecha_pago); el forecast de un mes es un hecho de ese momento, por eso
-- se congela aquí; el budget nunca se toca.

create table if not exists public.cierre_mes (
  mes                 date primary key,              -- siempre el día 1 del mes
  cerrado_at          timestamptz not null default now(),
  version             int not null default 1,
  ventas_colones      numeric not null default 0,    -- neto: ventas pagadas del mes menos reversos
  gastos_colones      numeric not null default 0,
  pedidos_pagados     int not null default 0,
  reversos            int not null default 0,
  unidades_budget     numeric not null default 0,
  unidades_forecast   numeric not null default 0,
  unidades_real       numeric not null default 0,
  unidades_producidas numeric not null default 0,
  notas               text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create table if not exists public.cierre_mes_det (
  id              uuid primary key default gen_random_uuid(),
  mes             date not null references public.cierre_mes(mes) on delete cascade,
  producto_id     uuid references public.productos_terminados(id),
  producto_cod    text not null,
  producto_nombre text,
  budget          numeric not null default 0,
  forecast        numeric not null default 0,
  venta_real      numeric not null default 0,
  prod_real       numeric not null default 0,
  created_at      timestamptz not null default now(),
  unique (mes, producto_cod)
);
create index if not exists cierre_mes_det_mes_idx on public.cierre_mes_det(mes);

alter table public.cierre_mes     enable row level security;
alter table public.cierre_mes_det enable row level security;
drop policy if exists auth_only on public.cierre_mes;
drop policy if exists auth_only on public.cierre_mes_det;
create policy auth_only on public.cierre_mes     for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');
create policy auth_only on public.cierre_mes_det for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');

-- ── Vista previa: la foto del mes, sin guardar ──────────────────────────────
create or replace function public.cierre_mes_calcular(p_mes date)
returns table (
  producto_id uuid, producto_cod text, producto_nombre text,
  budget numeric, forecast numeric, venta_real numeric, prod_real numeric
)
language sql
stable
security invoker
set search_path = public
as $$
  with m as (select date_trunc('month', p_mes)::date as mes),
  b as (select c.producto_id, sum(c.unidades) u from cost_budget_venta c, m where c.mes = m.mes group by 1),
  f as (select c.producto_id, sum(c.unidades) u from mps_forecast c, m where c.mes = m.mes group by 1),
  r as (select x.producto_id, sum(x.unidades) u
          from m, ventas_reales_matriz(extract(year from m.mes)::int) x
         where x.mes = m.mes group by 1),
  o as (select o.producto_cod, sum(o.unidades) u
          from op_ordenes o, m
         where o.estado is distinct from 'anulada'
           and o.fecha_inicio >= m.mes and o.fecha_inicio < (m.mes + interval '1 month')
         group by 1),
  prods as (
    select pt.id, pt.codigo,
           trim(pt.nombre || case when coalesce(pt.peso_g, 0) > 0
                                  then ' ' || trim_scale(pt.peso_g)::text || ' g' else '' end) as nombre
      from productos_terminados pt
     where pt.id in (select producto_id from b union select producto_id from f union select producto_id from r)
        or pt.codigo in (select producto_cod from o)
  )
  select p.id, p.codigo, p.nombre,
         coalesce(b.u, 0),
         coalesce(f.u, b.u, 0),               -- forecast corregido; si no hay fila, el budget
         coalesce(r.u, 0),
         coalesce(o.u, 0)
    from prods p
    left join b on b.producto_id = p.id
    left join f on f.producto_id = p.id
    left join r on r.producto_id = p.id
    left join o on o.producto_cod = p.codigo
   order by p.codigo;
$$;

-- ── Cerrar el mes: guarda la foto (si ya existía, la reemplaza y sube la versión) ──
create or replace function public.cierre_mes_cerrar(p_mes date, p_notas text default null)
returns public.cierre_mes
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_mes date := date_trunc('month', p_mes)::date;
  v_fin date := (date_trunc('month', p_mes) + interval '1 month')::date;
  v_ver int;
  v_ventas numeric; v_gastos numeric; v_pag int; v_rev int;
  v_row public.cierre_mes;
begin
  select version + 1 into v_ver from cierre_mes where mes = v_mes;
  v_ver := coalesce(v_ver, 1);

  select coalesce(sum(total), 0),
         count(*) filter (where not coalesce(es_reverso, false)),
         count(*) filter (where coalesce(es_reverso, false))
    into v_ventas, v_pag, v_rev
    from ventas where fecha_pago >= v_mes and fecha_pago < v_fin;
  select coalesce(sum(monto), 0) into v_gastos from gastos where fecha >= v_mes and fecha < v_fin;

  delete from cierre_mes_det where mes = v_mes;
  insert into cierre_mes (mes, cerrado_at, version, ventas_colones, gastos_colones, pedidos_pagados, reversos, notas, updated_at)
  values (v_mes, now(), v_ver, v_ventas, v_gastos, v_pag, v_rev, p_notas, now())
  on conflict (mes) do update
     set cerrado_at = now(), version = excluded.version, ventas_colones = excluded.ventas_colones,
         gastos_colones = excluded.gastos_colones, pedidos_pagados = excluded.pedidos_pagados,
         reversos = excluded.reversos, notas = excluded.notas, updated_at = now();

  insert into cierre_mes_det (mes, producto_id, producto_cod, producto_nombre, budget, forecast, venta_real, prod_real)
  select v_mes, c.producto_id, c.producto_cod, c.producto_nombre, c.budget, c.forecast, c.venta_real, c.prod_real
    from cierre_mes_calcular(v_mes) c;

  update cierre_mes cm
     set unidades_budget     = coalesce(d.b, 0),
         unidades_forecast   = coalesce(d.f, 0),
         unidades_real       = coalesce(d.r, 0),
         unidades_producidas = coalesce(d.p, 0)
    from (select sum(budget) b, sum(forecast) f, sum(venta_real) r, sum(prod_real) p
            from cierre_mes_det where mes = v_mes) d
   where cm.mes = v_mes
  returning cm.* into v_row;

  return v_row;
end;
$$;

-- ── Alimentar el forecast de un mes desde su budget ─────────────────────────
-- Reemplaza TODAS las filas del forecast de ese mes por las del budget (así el MPS toma ese estimado).
-- Es la acción de "pongo el budget de diciembre y alimenta el rolling forecast de diciembre".
-- Un mes ya cerrado no se toca (su foto ya está congelada).
create or replace function public.forecast_desde_budget(p_mes date)
returns table (n_borradas int, n_nuevas int, total_unidades numeric)
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_mes date := date_trunc('month', p_mes)::date;
  v_b int; v_n int; v_u numeric;
begin
  if exists (select 1 from cierre_mes where mes = v_mes) then
    raise exception 'El mes % ya está cerrado: su forecast quedó congelado en la foto del cierre.', to_char(v_mes, 'YYYY-MM');
  end if;
  delete from mps_forecast where mes = v_mes;
  get diagnostics v_b = row_count;
  insert into mps_forecast (mes, producto_id, unidades)
  select mes, producto_id, unidades from cost_budget_venta where mes = v_mes;
  get diagnostics v_n = row_count;
  select coalesce(sum(unidades), 0) into v_u from mps_forecast where mes = v_mes;
  return query select v_b, v_n, v_u;
end;
$$;

notify pgrst, 'reload schema';
