-- sql_mps_forecast_revisiones.sql
-- Rolling forecast: revisiones numeradas (RF-0001…) con cercas de tiempo (time fences).
--
-- Reglas (Victor, 11 dic 2026):
--   · Mercadeo revisa el forecast cada mes. Se revisa desde el 3.er mes en adelante.
--   · Con el mes en curso = offset 0: offset 0 y 1 CONGELADOS (en diciembre: dic y ene no se tocan),
--     offset 2 puede cambiar hasta ±30 %, offset 3 hasta ±80 %, offset 4 en adelante LIBRE.
--   · El % se mide por pan y por mes contra lo que hoy vale el forecast (la fila de mps_forecast o, si no hay, el budget).
--   · Dentro de las cercas no se agregan panes nuevos (base 0 → ±% de cero = 0); desde el mes libre sí.
--   · Cada revisión es un documento numerado: se crea, se edita su nota y se anula (sin borrarla, conserva el número).
--     Solo se anula la última revisión vigente y solo si nadie movió esas celdas después.
--   · Las cercas se validan AQUÍ (en la base), no solo en la pantalla: mps_forecast ya no se escribe directo.
--
-- Cambiar las cercas: update mps_forecast_politica set meses_congelados = 2, tramos = '[{"offset":2,"pct":30},{"offset":3,"pct":80}]' where id = 1;
-- Idempotente: se puede correr más de una vez.

create table if not exists mps_forecast_politica (
  id int primary key default 1 check (id = 1),
  meses_congelados int not null default 2 check (meses_congelados >= 0),
  tramos jsonb not null default '[{"offset":2,"pct":30},{"offset":3,"pct":80}]'::jsonb,
  updated_at timestamptz not null default now()
);
insert into mps_forecast_politica (id) values (1) on conflict (id) do nothing;

create sequence if not exists mps_forecast_rev_seq;

create table if not exists mps_forecast_rev (
  id uuid primary key default gen_random_uuid(),
  numero text not null unique,
  fecha date not null,
  mes_base date not null,
  nota text,
  anulada boolean not null default false,
  anulada_motivo text,
  anulada_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_mps_forecast_rev_fecha on mps_forecast_rev (fecha);

create table if not exists mps_forecast_rev_lin (
  id uuid primary key default gen_random_uuid(),
  rev_id uuid not null references mps_forecast_rev(id) on delete cascade,
  mes date not null check (extract(day from mes) = 1),
  producto_id uuid not null references productos_terminados(id),
  antes numeric(14,2) not null,
  despues numeric(14,2) not null check (despues >= 0),
  unique (rev_id, mes, producto_id)
);
create index if not exists idx_mps_forecast_rev_lin_rev on mps_forecast_rev_lin (rev_id);

alter table mps_forecast_politica enable row level security;
alter table mps_forecast_rev enable row level security;
alter table mps_forecast_rev_lin enable row level security;
drop policy if exists auth_only on mps_forecast_politica;
drop policy if exists auth_only on mps_forecast_rev;
drop policy if exists auth_only on mps_forecast_rev_lin;
create policy auth_only on mps_forecast_politica for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');
create policy auth_only on mps_forecast_rev for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');
create policy auth_only on mps_forecast_rev_lin for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');

drop trigger if exists trg_updated_at on mps_forecast_politica;
create trigger trg_updated_at before update on mps_forecast_politica for each row execute function pm_set_updated_at();
drop trigger if exists trg_updated_at on mps_forecast_rev;
create trigger trg_updated_at before update on mps_forecast_rev for each row execute function pm_set_updated_at();

-- ── Emitir una revisión ─────────────────────────────────────────────────────────────────
-- p_lineas: [{"mes":"2027-03-01","producto_id":"<uuid>","unidades":120}, …]  (solo lo que cambia)
create or replace function mps_forecast_revisar(p_nota text, p_lineas jsonb)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  v_hoy date := (now() at time zone 'America/Costa_Rica')::date;
  v_base date := date_trunc('month', (now() at time zone 'America/Costa_Rica'))::date;
  pol mps_forecast_politica%rowtype;
  l jsonb;
  v_mes date; v_prod uuid; v_nuevo numeric; v_off int; v_pct numeric; v_max_off int;
  v_ant numeric; v_lim numeric; v_nom text;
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
  insert into mps_forecast_rev (numero, fecha, mes_base, nota)
  values (v_num, v_hoy, v_base, nullif(trim(coalesce(p_nota, '')), '')) returning id into v_id;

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
  return jsonb_build_object('id', v_id, 'numero', v_num, 'cambios', n);
end;
$$;

-- ── Anular una revisión (sin borrarla) ──────────────────────────────────────────────────
create or replace function mps_forecast_anular_revision(p_id uuid, p_motivo text)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  r mps_forecast_rev%rowtype; l record; n int := 0; v_act numeric; v_ult text;
begin
  if nullif(trim(coalesce(p_motivo, '')), '') is null then raise exception 'Escribe el motivo de la anulación'; end if;
  select * into r from mps_forecast_rev where id = p_id for update;
  if not found then raise exception 'No se encontró la revisión'; end if;
  if r.anulada then raise exception '% ya está anulada', r.numero; end if;
  select numero into v_ult from mps_forecast_rev where not anulada order by numero desc limit 1;
  if v_ult <> r.numero then raise exception 'Solo se anula la última revisión vigente (%): anúlala primero', v_ult; end if;
  perform set_config('pm.forecast_rev', '1', true);
  for l in select * from mps_forecast_rev_lin where rev_id = p_id loop
    select unidades into v_act from mps_forecast where mes = l.mes and producto_id = l.producto_id;
    if v_act is distinct from l.despues then
      raise exception 'Una celda cambió después de % (otra edición): no se puede anular', r.numero;
    end if;
    update mps_forecast set unidades = l.antes where mes = l.mes and producto_id = l.producto_id;
    n := n + 1;
  end loop;
  update mps_forecast_rev set anulada = true, anulada_motivo = trim(p_motivo), anulada_at = now() where id = p_id;
  return jsonb_build_object('numero', r.numero, 'restauradas', n);
end;
$$;

-- ── mps_forecast ya no se escribe directo (mes en curso en adelante) ────────────────────
create or replace function mps_forecast_solo_revision()
returns trigger
language plpgsql
as $$
declare
  v_base date := date_trunc('month', (now() at time zone 'America/Costa_Rica'))::date;
  v_mes date := coalesce(NEW.mes, OLD.mes);
begin
  if (v_mes >= v_base or (TG_OP = 'UPDATE' and OLD.mes >= v_base))
     and coalesce(current_setting('pm.forecast_rev', true), '') <> '1' then
    raise exception 'El forecast solo se cambia con una revisión numerada (RF-) y respetando las cercas de tiempo' using errcode = 'P0001';
  end if;
  if TG_OP = 'DELETE' then return OLD; end if;
  return NEW;
end;
$$;
drop trigger if exists trg_forecast_solo_revision on mps_forecast;
create trigger trg_forecast_solo_revision before insert or update or delete on mps_forecast
  for each row execute function mps_forecast_solo_revision();

notify pgrst, 'reload schema';
