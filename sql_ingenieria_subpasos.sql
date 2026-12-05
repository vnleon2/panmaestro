-- ═══════════════════════════════════════════════════════════════
-- Ingeniería Industrial — Subpasos de cada etapa del estándar
--
-- Cada etapa de un estándar (ing_estandar_etapa) se puede desglosar en
-- subpasos: acciones de manos con su tiempo. Se guardan como JSON dentro de
-- la misma fila de la etapa:
--   [{ "t": "Pesar las harinas", "m": 3.00, "o": "e" }, ...]
--     t = texto del subpaso
--     m = minutos-hombre por tanda de la etapa
--     o = 'm' medido / dado por Victor · 'e' estimado (pendiente de cronometrar)
-- REGLA: la suma de m de los subpasos = (min por tanda + min extra por unidad × tanda) × personas
-- de la etapa. La hoja de estándar los imprime como anexo.
--
-- Aditivo y seguro de correr más de una vez. Para deshacer:
--   alter table ing_estandar_etapa drop column if exists subpasos;
-- ═══════════════════════════════════════════════════════════════

alter table ing_estandar_etapa add column if not exists subpasos jsonb not null default '[]'::jsonb;

notify pgrst, 'reload schema';

-- Verificación: etapas con desglose y cuántas cuadran con el tiempo de la etapa
-- select count(*) etapas,
--        count(*) filter (where jsonb_array_length(subpasos) > 0) con_desglose,
--        count(*) filter (where abs((select coalesce(sum((s->>'m')::numeric), 0) from jsonb_array_elements(subpasos) s)
--                                   - round((t_tanda_min + t_unidad_min * q_tanda) * personas, 2)) <= 0.011) cuadran
--   from ing_estandar_etapa;
