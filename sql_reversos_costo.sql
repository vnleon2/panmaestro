-- ════════════════════════════════════════════════════════════════
-- Reversos: ¿revierten el costo? (29 nov 2026)
--
-- Al crear un reverso se escoge:
--   · Nota de crédito (prorrateo / vencimiento): el pan ya se horneó, el costo
--     NO se revierte  → revierte_costo = false (lo de siempre).
--   · Devolución sin daños: el costo SÍ se revierte → revierte_costo = true.
-- El «🧮 Control de ventas» resta el costo de los reversos marcados así.
--
-- Seguro de correr más de una vez.
-- ════════════════════════════════════════════════════════════════
alter table public.ventas add column if not exists revierte_costo boolean not null default false;
notify pgrst, 'reload schema';
