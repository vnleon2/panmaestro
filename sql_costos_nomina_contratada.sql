-- Modalidad de nómina por colaborador (ya aplicado en Supabase el 11 dic 2026)
alter table cost_colaboradores add column if not exists nomina_contratada boolean not null default false;
comment on column cost_colaboradores.nomina_contratada is 'false = nómina propia (su costo se distribuye completo a sus departamentos); true = nómina contratada (solo se aplica tarifa por hora × horas consumidas como MOD)';
