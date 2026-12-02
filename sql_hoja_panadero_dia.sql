-- ═══════════════════════════════════════════════════════════════
-- Hoja del panadero compartida entre aparatos (una hoja por fecha)
--   filas : los panes y unidades de la hoja
--   lotes : lotes de mezcla, relación del levain, visto bueno, OP emitidas y hojas de control por receta
--   rev   : número de revisión; sirve para que dos pantallas no se pisen (gana la que va al día)
-- No toca ninguna tabla existente. Seguro de re-correr.
-- Para deshacer:  drop table if exists hjp_hojas_dia;
-- ═══════════════════════════════════════════════════════════════
create table if not exists hjp_hojas_dia (
  fecha date primary key,
  filas jsonb not null default '[]'::jsonb,
  lotes jsonb not null default '{}'::jsonb,
  rev integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists trg_updated_at on hjp_hojas_dia;
create trigger trg_updated_at before update on hjp_hojas_dia for each row execute function pm_set_updated_at();

alter table hjp_hojas_dia enable row level security;
drop policy if exists "auth_only" on hjp_hojas_dia;
create policy "auth_only" on hjp_hojas_dia for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');

notify pgrst, 'reload schema';
