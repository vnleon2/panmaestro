-- ═══════════════════════════════════════════════════════════════════
-- Número de pedido para PAN y GALLETAS (los comerciales ya lo tenían: PED-0000066…)
-- Formato: PAN-0000001 y GAL-0000001, en orden de creación. Los pedidos nuevos lo reciben
-- al crearse (correlativos pedido_pan / pedido_galleta). Idempotente: solo toca los que no tienen número.
-- Rollback:
--   update pedidos set numero_pedido = null where tipo in ('pan','galleta') and numero_pedido ~ '^(PAN|GAL)-';
--   delete from correlativos where tipo in ('pedido_pan','pedido_galleta');
-- ═══════════════════════════════════════════════════════════════════
with n as (
  select id, tipo, row_number() over (partition by tipo order by created_at, id) rn
  from pedidos where tipo in ('pan','galleta') and numero_pedido is null)
update pedidos p
   set numero_pedido = (case n.tipo when 'pan' then 'PAN-' else 'GAL-' end) || lpad(n.rn::text, 7, '0')
  from n where p.id = n.id;

insert into correlativos (tipo, ultimo)
select 'pedido_pan', coalesce(max(substring(numero_pedido from 5)::int), 0) from pedidos where tipo = 'pan' and numero_pedido like 'PAN-%'
 having not exists (select 1 from correlativos where tipo = 'pedido_pan');
insert into correlativos (tipo, ultimo)
select 'pedido_galleta', coalesce(max(substring(numero_pedido from 5)::int), 0) from pedidos where tipo = 'galleta' and numero_pedido like 'GAL-%'
 having not exists (select 1 from correlativos where tipo = 'pedido_galleta');

-- Verificación:
select tipo, count(*) total, count(numero_pedido) con_numero, min(numero_pedido) primero, max(numero_pedido) ultimo
from pedidos group by tipo order by 1;
