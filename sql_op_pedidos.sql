-- ═══════════════════════════════════════════════════════════════
-- Enlace pedido → orden de producción (op_pedidos)
--
-- Cada fila dice: «esta OP cubre N unidades de este pan de este pedido».
-- Es de muchos a muchos: una OP puede juntar unidades de varios pedidos y un pedido puede salir de varias OP.
-- El enlace lo graba solo la Hoja del panadero al emitir las OP (lo que sobre queda «a inventario»).
-- «Pedidos por producir» descuenta lo cubierto por OP TERMINADAS; una OP anulada no cuenta.
--
-- pedido_tipo: 'P' = pedido de la tabla pedidos (pan, galleta, comercial) · 'R' = pedido promocional
-- Seguro de correr más de una vez. Para deshacer: drop table if exists op_pedidos;
-- ═══════════════════════════════════════════════════════════════

create table if not exists op_pedidos (
  id uuid primary key default gen_random_uuid(),
  orden_id uuid not null references op_ordenes(id) on delete cascade,
  pedido_tipo text not null check (pedido_tipo in ('P', 'R')),
  pedido_id text not null,
  pedido_num text,                                   -- PAN-0000142 · PED-0000066 · PRM · título
  producto_cod text not null,                        -- 'P023'
  unidades numeric not null check (unidades > 0),
  created_at timestamptz not null default now()
);
create index if not exists idx_op_pedidos_orden on op_pedidos (orden_id);
create index if not exists idx_op_pedidos_pedido on op_pedidos (pedido_tipo, pedido_id);

alter table op_pedidos enable row level security;
drop policy if exists "auth_only" on op_pedidos;
create policy "auth_only" on op_pedidos
  for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');

-- ── Carga inicial de lo que ya se produjo (por lo que Víctor confirmó) ──
--   PAN-0000142 (Juan Lobo, P007 ×1)   ← OP-0060
--   PED-0000066 (Dimarkit, P023 ×3)    ← OP-0058
-- (el P057 ×3 de PED-0000066 queda pendiente: no hay OP de P057)
insert into op_pedidos (orden_id, pedido_tipo, pedido_id, pedido_num, producto_cod, unidades)
select o.id, 'P', p.id::text, p.numero_pedido, v.cod, v.uds
  from (values ('OP-0060', 'PAN-0000142', 'P007', 1), ('OP-0058', 'PED-0000066', 'P023', 3)) as v(op, ped, cod, uds)
  join op_ordenes o on o.numero = v.op
  join pedidos p on p.numero_pedido = v.ped
 where not exists (select 1 from op_pedidos x where x.orden_id = o.id and x.pedido_id = p.id::text and x.producto_cod = v.cod);

notify pgrst, 'reload schema';

-- Verificación (debe devolver 2 filas):
-- select o.numero, x.pedido_num, x.producto_cod, x.unidades from op_pedidos x join op_ordenes o on o.id = x.orden_id order by 1;
