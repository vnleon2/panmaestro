-- Nómina y beneficios: anticipo de sueldo aplicado (cancela 1202 en vez de sacar la plata otra vez de Caja o Banco)
alter table cont_nomina add column if not exists anticipo numeric not null default 0;
comment on column cont_nomina.anticipo is 'Parte del sueldo ya adelantada (cuenta 1202 Anticipos de sueldo); el documento la cancela en vez de sacarla otra vez de Caja o Banco';

-- Nómina contratada: horas trabajadas que respaldan el pago (tarifa por hora × horas, no el mes completo)
alter table cont_nomina add column if not exists horas numeric not null default 0;
comment on column cont_nomina.horas is 'Horas trabajadas que respaldan el pago (nómina contratada: tarifa por hora x horas, no el mes completo)';
