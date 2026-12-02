-- ═══════════════════════════════════════════════════════════════
-- Programación de la semana — versiones aprobadas
--   prg_programas : una fila por aprobación (semana = lunes, versión 1, 2, 3…).
--                   Solo una queda 'aprobado' por semana; las anteriores pasan a 'reemplazado'.
--                   resumen = programa aprobado {codigo: [Lun..Sáb]} para comparar luego.
--   prg_detalle   : de dónde sale cada pieza (pedido, extra o ajuste) — trazabilidad.
-- No toca ninguna tabla existente. Seguro de re-correr.
-- Para deshacer:  drop table if exists prg_detalle; drop table if exists prg_programas;
-- ═══════════════════════════════════════════════════════════════
create table if not exists prg_programas (
  id uuid primary key default gen_random_uuid(),
  lunes date not null,
  version integer not null default 1,
  estado text not null default 'aprobado' check (estado in ('aprobado','reemplazado')),
  resumen jsonb not null default '{}'::jsonb,
  aprobado_en timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (lunes, version)
);
create table if not exists prg_detalle (
  id uuid primary key default gen_random_uuid(),
  programa_id uuid not null references prg_programas(id) on delete cascade,
  fecha_prod date not null,
  producto_id uuid not null references productos_terminados(id),
  cantidad numeric(14,2) not null,
  origen text not null check (origen in ('pedido','extra','ajuste')),
  cliente text,
  ref_pedido text,
  fecha_entrega date,
  motivo text,
  created_at timestamptz not null default now()
);
create index if not exists idx_prg_prog_lunes on prg_programas(lunes);
create index if not exists idx_prg_det_prog on prg_detalle(programa_id);

drop trigger if exists trg_updated_at on prg_programas;
create trigger trg_updated_at before update on prg_programas for each row execute function pm_set_updated_at();

alter table prg_programas enable row level security;
drop policy if exists "auth_only" on prg_programas;
create policy "auth_only" on prg_programas for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');
alter table prg_detalle enable row level security;
drop policy if exists "auth_only" on prg_detalle;
create policy "auth_only" on prg_detalle for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');

notify pgrst, 'reload schema';
