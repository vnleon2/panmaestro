-- Hoja del panadero: poder ANULAR una hoja (queda registrada con su número y el motivo; no se borra).
-- Seguro de re-correr. Para deshacer:  alter table hjp_hojas_dia drop column if exists estado, drop column if exists anulada_motivo, drop column if exists anulada_at;
alter table hjp_hojas_dia add column if not exists estado text not null default 'activa';
alter table hjp_hojas_dia add column if not exists anulada_motivo text;
alter table hjp_hojas_dia add column if not exists anulada_at timestamptz;
create index if not exists ix_hjp_hojas_dia_estado on hjp_hojas_dia(estado);
notify pgrst, 'reload schema';
