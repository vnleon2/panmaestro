-- Mano de obra contratada: pago al proveedor (PMO) y horas reales (HRS)
alter table cont_nomina add column if not exists tarifa numeric not null default 0;
alter table cont_nomina drop constraint if exists cont_nomina_tipo_check;
alter table cont_nomina add constraint cont_nomina_tipo_check check (tipo in ('nomina','pago_beneficios','pago_mo','horas_reales'));
