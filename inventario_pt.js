// inventario_pt.js — Inventario · Paso 3: producto terminado automático
// Depende de inventario.js (_inv, INV_ARRANQUE, _invTodo, _invTipo, _invById), pm_db.js y comercial.js.
//
// La bodega de productos terminados NO lleva transacciones de entrada ni salida: su existencia es una ECUACIÓN que se
// calcula al instante (nada se guarda, así que nunca queda desfasada si una OP o un pedido cambian):
//     inicial (cero el 8 dic 2026) + OP terminadas − pedidos vendidos ± ajustes ± transferencias = final
//   · Al cerrar una OP ocurren dos cosas a la vez: se descargan sus materiales de la bodega de consumo (inventario_consumo.js)
//     y se cargan sus unidades a la bodega de producto terminado (aquí). La OP está atada a sus pedidos (op_pedidos): se muestran en el kardex.
//   · OP terminadas: op_ordenes en estatus «terminada» con fecha de terminación desde el arranque; suman
//     unidades_producidas (si no se anotaron, las unidades de la orden) del producto cuyo código es producto_cod.
//   · Pedidos vendidos: pedidos en estatus Pagado, En recepción pagado (genera_venta) o Entregado por pagar, no anulados, con su fecha de entrega
//     (si no tiene, la del pedido). Restan la cantidad de cada línea. Las líneas de cobro (envío: producto de 5 g o menos)
//     no son pan y no cuentan.
//   · Las unidades de esta bodega son UNIDADES (panes y galletas), no gramos.
//   · La entrada y la salida automáticas van a la primera bodega activa de tipo «Productos terminados» (por código).
//   · Costo estándar por unidad (solo para valorar): materiales de la última OP del producto ÷ sus unidades.

function invBodegaPT() {
  return _inv.bodegas.filter(b => b.activo && _invTipo(b).comportamiento === 'terminados')
    .sort((a, b) => String(a.codigo).localeCompare(String(b.codigo), 'es', { numeric: true }))[0] || null;
}

async function invCargarAuto() {
  const bpt = invBodegaPT();
  _inv.auto = { movs: [] }; _inv.ptCosto = {};
  if (!bpt) return;
  const [ops, estados, peds, lins, enl] = await Promise.all([
    pmDB.get('op_ordenes'), pmDB.get('estados_pedido'), _invTodo('pedidos', 'id'), _invTodo('pedido_lineas', 'id'),
    pmDB.get('op_pedidos', {}, 'orden_id,pedido_num,unidades&limit=5000').catch(() => []),   // pedidos a los que está atada cada OP
  ]);
  const paraPed = {}; (enl || []).forEach(e => { (paraPed[e.orden_id] = paraPed[e.orden_id] || []).push(e.pedido_num); });
  const porCod = {}; _inv.prods.forEach(p => { porCod[p.cod] = p; });
  const movs = [];

  // OP terminadas → suman
  (ops || []).filter(o => o.estado === 'terminada').forEach(o => {
    const f = String(o.fecha_terminacion || '').slice(0, 10);
    const p = porCod[o.producto_cod];
    if (!f || f < INV_ARRANQUE || !p) return;
    const u = o.unidades_producidas != null ? Number(o.unidades_producidas) : Number(o.unidades);
    if (!(u > 0)) return;
    movs.push({ fecha: f, num: o.numero, doc: 'produccion', itemTipo: 'producto', item: p.id, key: 'producto:' + p.id, bodega: bpt.id, mov: 'produccion', g: u, nota: paraPed[o.id] ? '· para pedido(s) ' + [...new Set(paraPed[o.id])].join(', ') : '' });
  });

  // Pedidos vendidos → restan
  // El pan sale de la bodega cuando el pedido se entrega o se paga: genera_venta + «Entregado por pagar» (aunque aún no esté cobrado)
  const _norm = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
  const vende = new Set((estados || []).filter(e => e.genera_venta || _norm(e.nombre) === 'entregado por pagar').map(e => e.nombre));
  const pedidos = {}; (peds || []).filter(p => vende.has(p.status) && !p.anulado).forEach(p => { pedidos[p.id] = p; });
  const prodId = {}; _inv.prods.forEach(p => { prodId[p.id] = p; });
  (lins || []).forEach(l => {
    const ped = pedidos[l.pedido_id];
    if (!ped || !prodId[l.producto_id]) return;
    if ((prodId[l.producto_id].peso || 0) <= 5) return;   // peso ≤ 5 g = línea de cobro (envío), no es pan
    const f = String(ped.fecha_entrega || ped.fecha || '').slice(0, 10);
    const q = Number(l.cantidad) || 0;
    if (!f || f < INV_ARRANQUE || !(q > 0)) return;
    movs.push({ fecha: f, num: ped.numero_pedido || 'Pedido', doc: 'venta', itemTipo: 'producto', item: l.producto_id, key: 'producto:' + l.producto_id, bodega: bpt.id, mov: 'venta', g: -q, nota: ped.cliente_nom || '' });
  });
  _inv.auto = { movs };

  // Costo estándar por unidad: la OP más reciente de cada producto (no anulada)
  const vistos = {};
  (ops || []).filter(o => o.estado !== 'anulada' && Number(o.unidades) > 0 && Number(o.costo_std_total) > 0)
    .sort((a, b) => String(b.numero).localeCompare(String(a.numero)))
    .forEach(o => { const p = porCod[o.producto_cod]; if (p && !vistos[p.id]) { vistos[p.id] = 1; _inv.ptCosto[p.id] = Number(o.costo_std_total) / Number(o.unidades); } });
}
