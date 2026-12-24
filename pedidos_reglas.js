// pedidos_reglas.js — Reglas de estados del pedido (Victor, 24 dic 2026). Prefijo ped.
//
//  Pedido → En proceso → Por entregar → Entregado por pagar → Pagado  (y su camino prepagado)
//  · Sin producto terminado no se avanza sin OP («En proceso») y no se llega a «Por entregar» ni a entregado.
//  · El pedido sale completo o no sale. Al terminar la OP pasa solo a «Por entregar».
//  · Cubre una línea: unidades de OP terminada ligadas al pedido + existencia libre de la bodega de producto terminado.
//  · Los productos de restaurante (comida del día) no llevan existencia: no se les exige.

// ── Puras ─────────────────────────────────────────────────────
const _pedNorm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
const _pedPre = s => !_pedNorm(s) || ['pedido', 'en proceso', 'por producir prepagado', 'en proceso prepagado'].includes(_pedNorm(s));
const _pedPrepago = s => _pedNorm(s).includes('prepagado');

// lineas: [{cod,nombre,uds}]  cob: {COD:{term,act}}  libre: {COD:uds sin dueño}
// → { listo: todo cubierto ya · conOP: cubierto contando las OP abiertas · faltan:[{nombre,uds}] sin OP ni existencia }
function pedEvaluar(lineas, cob, libre) {
  const nec = {}; lineas.forEach(l => { (nec[l.cod] = nec[l.cod] || { nombre: l.nombre, uds: 0 }).uds += l.uds; });
  let listo = true; const faltan = [];
  Object.keys(nec).forEach(c => {
    const e = cob[c] || { term: 0, act: 0 }, st = e.term + Math.max(0, libre[c] || 0);
    if (st < nec[c].uds) listo = false;
    if (st + e.act < nec[c].uds) faltan.push({ nombre: nec[c].nombre, uds: nec[c].uds - st - e.act });
  });
  return { listo, conOP: !faltan.length, faltan };
}

// ¿Se puede pasar de prev a nuevo? → { ok, nuevo, msg }
function pedDecidir(prev, nuevo, ev) {
  if (!_pedPre(prev)) return { ok: true, nuevo };
  const falta = ev.faltan.map(f => f.uds + ' × ' + f.nombre).join(', ');
  if (_pedPre(nuevo)) {
    if (!_pedNorm(nuevo).includes('en proceso')) return { ok: true, nuevo };
    if (ev.listo) return { ok: true, nuevo: _pedPrepago(nuevo) ? 'Por entregar prepagado' : 'Por entregar', msg: 'Ya hay producto terminado: el pedido pasa directo a «Por entregar».' };
    if (ev.conOP) return { ok: true, nuevo };
    return { ok: false, msg: 'No puede pasar a «En proceso»: no hay orden de producción ni existencia para ' + falta + '. Emite la OP primero.' };
  }
  if (ev.listo) return { ok: true, nuevo };
  return { ok: false, msg: 'No puede pasar a «' + nuevo + '»: el pedido sale completo o no sale. ' + (ev.conOP ? 'La OP todavía no está terminada.' : 'Falta ' + falta + '.') };
}

// ── Datos ─────────────────────────────────────────────────────
async function _pedDatos() {
  const [tipos, bodegas, prods, docs, lineas, estados, peds, lins, enlaces, promos] = await Promise.all([
    pmDB.get('inv_tipos_bodega'), pmDB.get('inv_bodegas'), pmDB.get('productos_terminados'), _invTodo('inv_docs'), _invTodo('inv_lineas'),
    pmDB.get('estados_pedido'), _invTodo('pedidos', 'id'), _invTodo('pedido_lineas', 'id'),
    pmDB.get('op_pedidos', {}, 'orden_id,pedido_tipo,pedido_id,producto_cod,unidades,op_ordenes(numero,estado)&limit=5000'),
    pmDB.get('pedido_promo', {}, 'id,estado,pedido_promo_det(producto_id,cantidad)&estado=eq.confirmado&limit=1000').catch(() => []),
  ]);
  _inv.tipos = tipos || []; _inv.bodegas = bodegas || []; _inv.docs = docs || []; _inv.lineas = lineas || [];
  _inv.prods = (prods || []).map(p => ({ id: p.id, cod: p.codigo || '', tipo: p.tipo, activo: p.activo !== false, peso: Number(p.peso_g) || 0, nombre: pmNombreTienePeso(p.nombre) ? p.nombre : pmNombreProd(p.nombre, p.peso_g) }));
  await invCargarAuto();
  const bpt = invBodegaPT();
  if (!bpt) throw new Error('no hay bodega de producto terminado');

  const prod = {}; _inv.prods.forEach(p => { if (p.peso > 5 && p.cod && p.tipo !== 'restaurante') prod[p.id] = { cod: String(p.cod).trim().toUpperCase(), nombre: p.nombre }; });
  const stock = {};
  _invMovs().forEach(m => { if (m.bodega === bpt.id && m.itemTipo === 'producto' && prod[m.item]) stock[prod[m.item].cod] = (stock[prod[m.item].cod] || 0) + m.g; });
  const porPed = {}; (lins || []).forEach(l => { const x = prod[l.producto_id], q = Number(l.cantidad) || 0; if (x && q > 0) (porPed[l.pedido_id] = porPed[l.pedido_id] || []).push({ cod: x.cod, nombre: x.nombre, uds: q }); });
  const vendidos = new Set((estados || []).filter(e => e.genera_venta || ['entregado por pagar', 'colocado en recepcion'].includes(_pedNorm(e.nombre))).map(e => e.nombre));
  const cob = lppCobertura(enlaces);
  const promo = (promos || []).map(o => ({ k: 'R' + o.id, lineas: (o.pedido_promo_det || []).map(l => prod[l.producto_id] ? { cod: prod[l.producto_id].cod, uds: Number(l.cantidad) || 0 } : null).filter(Boolean) }));
  return { peds: peds || [], porPed, vendidos, cob, stock, promo, enlaces: enlaces || [] };
}

function _pedEvaluarPedido(D, id) {
  const libre = Object.assign({}, D.stock);
  const resta = (k, lineas, reservado) => lineas.forEach(l => { const e = D.cob[k + '|' + l.cod]; libre[l.cod] = (libre[l.cod] || 0) - (reservado ? l.uds : Math.min(l.uds, e ? e.term : 0)); });
  D.peds.filter(p => p.id !== id && !p.anulado && !D.vendidos.has(p.status)).forEach(p => resta('P' + p.id, D.porPed[p.id] || [], _pedNorm(p.status).includes('por entregar')));
  D.promo.forEach(o => resta(o.k, o.lineas, false));
  const cob = {}; (D.porPed[id] || []).forEach(l => { cob[l.cod] = D.cob['P' + id + '|' + l.cod]; });
  return pedEvaluar(D.porPed[id] || [], cob, libre);
}

// Portero de los cambios de estado hechos a mano. Devuelve el estado a grabar, o null si no se permite.
async function pedValidarCambio(p, prev, nuevo) {
  if (!_pedPre(prev) || (_pedPre(nuevo) && !_pedNorm(nuevo).includes('en proceso'))) return nuevo;
  if (!pmDB.disponible()) return nuevo;   // sin conexión no se puede revisar la existencia
  try {
    if (!p._sbId && p._sbCreatePromise) await p._sbCreatePromise.catch(() => {});
    if (!p._sbId) return nuevo;
    const r = pedDecidir(prev, nuevo, _pedEvaluarPedido(await _pedDatos(), p._sbId));
    if (r.msg) pmToast((r.ok ? 'ℹ️ ' : '🔒 ') + r.msg, r.ok ? 'ok' : 'err', 8000);
    return r.ok ? r.nuevo : null;
  } catch (e) {
    console.warn('[pedValidarCambio]', e.message);
    pmToast('No pude revisar la existencia: ' + e.message + '. No se cambió el estado.', 'err', 7000);
    return null;
  }
}

// Avance automático al emitir, ligar o terminar una OP: Pedido → En proceso → Por entregar (nunca retrocede)
async function pedSincronizarOP(ids) {
  ids = [...new Set((ids || []).filter(Boolean))];
  if (!ids.length || !pmDB.disponible()) return;
  try {
    const D = await _pedDatos(); let n = 0;
    for (const id of ids) {
      const p = D.peds.find(x => x.id === id);
      if (!p || p.anulado || !_pedPre(p.status)) continue;
      if (!D.enlaces.some(e => e.pedido_tipo === 'P' && String(e.pedido_id) === String(id) && e.op_ordenes && e.op_ordenes.estado !== 'anulada')) continue;
      const ev = _pedEvaluarPedido(D, id), pre = _pedPrepago(p.status);
      const nuevo = ev.listo ? (pre ? 'Por entregar prepagado' : 'Por entregar') : ev.conOP ? (pre ? 'En proceso prepagado' : 'En proceso') : null;
      if (!nuevo || nuevo === p.status) continue;
      await pmDB.pedidos.cambiarStatus(id, nuevo);
      p.status = nuevo; n++;
      [G.pedidosPan, G.pedidosGalletas, G.pedidosCom].forEach(a => (a || []).forEach(x => { if (x._sbId === id) x.status = nuevo; }));
    }
    if (n) { pmSave('pedidos'); pmSave('comercial'); pmToast('📦 ' + n + ' pedido(s) avanzaron de estado por su OP', 'ok', 4500); }
  } catch (e) { console.warn('[pedSincronizarOP]', e.message); pmToast('La OP quedó grabada, pero no pude avanzar los pedidos: ' + e.message, 'err', 7000); }
}

// ── Devolución / nota de crédito por número de factura ────────
async function pedDevolucion() {
  const d = await pmDialogo({
    titulo: '↩️ Devolución / nota de crédito', ok: 'Buscar factura',
    info: 'Escribe el número de factura (o el número de pedido).',
    campos: [{ id: 'num', label: 'Factura', tipo: 'texto', requerido: true }]
  });
  if (!d) return;
  const t = String(d.num).trim().toUpperCase();
  try {
    const peds = (await _invTodo('pedidos', 'id')).filter(p => !p.anulado);
    const fin = v => String(v || '').toUpperCase();
    let hay = peds.filter(p => fin(p.numero_factura) === t || fin(p.numero_pedido) === t);
    if (!hay.length && /^\d+$/.test(t)) hay = peds.filter(p => Number(fin(p.numero_factura).replace(/\D/g, '')) === Number(t));
    if (hay.length !== 1) { pmToast(hay.length ? 'Hay ' + hay.length + ' facturas con ese número: escríbelo completo' : 'No encontré la factura ' + t, 'err', 5000); return; }
    const ped = hay[0];
    if (!pmEstaEntregado(ped.status) && !pmEstaPagado(ped.status)) { pmToast('Ese pedido aún no es una venta: se corrige editándolo o anulándolo', 'err', 6000); return; }
    const x = await pedLocal(ped.tipo, ped.id);
    if (!x) { pmToast('No pude abrir ese pedido: recarga la app y repite', 'err', 6000); return; }
    pvNotaCredito(x.kind, x.p.id);
  } catch (e) { pmToast('No pude buscar la factura: ' + e.message, 'err', 6000); }
}

// Pedido local (el que manejan las pantallas de Pedidos); si no está cargado, se trae del servidor.
async function pedLocal(tipo, sbId) {
  const kind = tipo === 'comercial' ? 'com' : tipo === 'galleta' ? 'galleta' : 'pan';
  const buscar = () => (PV_CFG[kind].arr() || []).find(x => x._sbId === sbId);
  if (!buscar()) {
    Object.assign(_pvEstado[kind], { estado: 'todos', rango: 'todas', busq: '' });
    await pvCargar(kind);
  }
  const p = buscar();
  return p ? { kind, p } : null;
}
