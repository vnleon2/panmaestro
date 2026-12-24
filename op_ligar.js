// op_ligar.js — LIGAR AUTOMÁTICO: pedidos por producir ↔ OP terminadas con unidades libres (prefijo lig)
//
// PARA QUÉ: cuando una OP se hizo antes de que existiera el pedido, queda suelta y el pedido sigue pidiendo materiales.
// REGLAS: pedidos por producir del rango de la pantalla de Requerimiento, por entrega más próxima; OP terminadas del mismo
//   producto (la más reciente primero) con unidades sin ligar; y NUNCA más de lo que queda en existencia sin dueño
//   (bodega de producto terminado − «Por entregar» − lo ya ligado a otros pedidos sin entregar).
// Se muestra la propuesta y solo graba lo marcado cuando se aprueba.

// ── Función pura ────────────────────────────────────────────
// demandas: [{tipo,id,num,cliente,entrega,cod,uds}] (ya sin lo que cubre alguna OP)
// ops: [{id,numero,fecha,cod,libre}]   disponible: { COD: unidades sin dueño en bodega }
function ligProponer(demandas, ops, disponible) {
  const disp = Object.assign({}, disponible), libres = ops.map(o => Object.assign({}, o))
    .sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)) || String(b.numero).localeCompare(String(a.numero)));
  const filas = [], sinStock = new Set();
  demandas.slice().sort((a, b) => String(a.entrega || '9999').localeCompare(String(b.entrega || '9999')) || String(a.num).localeCompare(String(b.num), 'es', { numeric: true }))
    .forEach(d => {
      let falta = d.uds;
      libres.filter(o => o.cod === d.cod).forEach(o => {
        if (falta <= 0 || o.libre <= 0) return;
        const u = Math.min(falta, o.libre, Math.max(0, disp[d.cod] || 0));
        if (u <= 0) { sinStock.add(d.cod); return; }
        filas.push(Object.assign({}, d, { uds: u, ordenId: o.id, opNum: o.numero, opFecha: o.fecha }));
        falta -= u; o.libre -= u; disp[d.cod] -= u;
      });
    });
  return { filas, sinStock: [...sinStock] };
}

// ── Carga (datos frescos) ───────────────────────────────────
async function _ligCalcular() {
  const [docs, lineas, ops, peds, lins, promos, enlaces, estados] = await Promise.all([
    _invTodo('inv_docs'), _invTodo('inv_lineas'), pmDB.get('op_ordenes'), _invTodo('pedidos', 'id'), _invTodo('pedido_lineas', 'id'),
    pmDB.get('pedido_promo', {}, 'id,titulo,cliente_id,fecha_entrega,estado,pedido_promo_det(producto_id,cantidad)&estado=eq.confirmado&limit=1000'),
    pmDB.get('op_pedidos', {}, 'orden_id,pedido_tipo,pedido_id,producto_cod,unidades,op_ordenes(numero,estado)&limit=5000'),
    pmDB.get('estados_pedido'),
  ]);
  _inv.docs = docs || []; _inv.lineas = lineas || [];
  await invCargarAuto();
  const bpt = invBodegaPT();
  if (!bpt) throw new Error('No hay bodega de producto terminado: sin existencia no se puede ligar.');

  const prod = {}; _inv.prods.forEach(p => { if (p.peso > 5 && p.cod) prod[p.id] = String(p.cod).trim().toUpperCase(); });
  const disp = {};
  _invMovs().forEach(m => { if (m.bodega === bpt.id && m.itemTipo === 'producto' && prod[m.item]) disp[prod[m.item]] = (disp[prod[m.item]] || 0) + m.g; });

  const cob = lppCobertura(enlaces);
  const norm = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
  const vendidos = new Set((estados || []).filter(e => e.genera_venta || ['entregado por pagar', 'colocado en recepcion'].includes(norm(e.nombre))).map(e => e.nombre));
  const porPed = {}; (lins || []).forEach(l => { (porPed[l.pedido_id] = porPed[l.pedido_id] || []).push(l); });
  const porCodigo = lista => { const m = {}; (lista || []).forEach(l => { const c = prod[l.producto_id], q = Number(l.cantidad) || 0; if (c && q > 0) m[c] = (m[c] || 0) + q; }); return m; };

  // lo que ya tiene dueño pero sigue en la bodega
  (peds || []).filter(p => !p.anulado && !vendidos.has(p.status)).forEach(p => {
    const q = porCodigo(porPed[p.id]), porEntregar = norm(p.status).includes('por entregar');
    Object.keys(q).forEach(c => { const e = cob['P' + p.id + '|' + c]; disp[c] = (disp[c] || 0) - (porEntregar ? q[c] : Math.min(q[c], e ? e.term : 0)); });
  });
  (promos || []).forEach(o => { const q = porCodigo(o.pedido_promo_det); Object.keys(q).forEach(c => { const e = cob['R' + o.id + '|' + c]; disp[c] = (disp[c] || 0) - Math.min(q[c], e ? e.term : 0); }); });

  // demanda: los mismos pedidos del Requerimiento, menos lo que ya cubre cualquier OP viva
  const D = _invr.datos, demandas = [];
  const pedir = (tipo, o, num, cliente, lista) => {
    if (!o.fecha_entrega || !lppEnRango(o.fecha_entrega, _invr.desde, _invr.hasta)) return;
    const q = porCodigo(lista);
    Object.keys(q).forEach(c => {
      const e = cob[tipo + o.id + '|' + c], u = q[c] - (e ? e.term + e.act : 0);
      if (u > 0) demandas.push({ tipo, id: String(o.id), num, cliente, entrega: o.fecha_entrega, cod: c, uds: u });
    });
  };
  D.pedidos.forEach(o => pedir('P', o, o.numero_pedido || 'sin número', o.cliente_nom || '', o.pedido_lineas));
  (promos || []).forEach(o => pedir('R', o, 'PRM · ' + (o.titulo || 'promocional'), D.clientes[o.cliente_id] || '', o.pedido_promo_det));

  // OP terminadas desde el arranque con unidades sin ligar
  const ligado = {}; (enlaces || []).forEach(e => { if (e.op_ordenes && e.op_ordenes.estado !== 'anulada') ligado[e.orden_id] = (ligado[e.orden_id] || 0) + (Number(e.unidades) || 0); });
  const libres = (ops || []).filter(o => o.estado === 'terminada' && String(o.fecha_terminacion || '').slice(0, 10) >= INV_ARRANQUE).map(o => ({
    id: o.id, numero: o.numero, fecha: String(o.fecha_terminacion).slice(0, 10), cod: String(o.producto_cod || '').trim().toUpperCase(),
    libre: Number(o.unidades_producidas != null ? o.unidades_producidas : o.unidades) - (ligado[o.id] || 0)
  })).filter(o => o.libre > 0);

  return ligProponer(demandas, libres, disp);
}

// ── Pantalla ────────────────────────────────────────────────
const _ligClave = f => [f.tipo, f.id, f.cod, f.ordenId].join('|');
function _ligNombre(cod) { const p = _inv.prods.find(x => String(x.cod).trim().toUpperCase() === cod); return p ? p.nombre : cod; }

async function ligBuscar() {
  if (_invr.ligOcupado) return;
  _invr.ligOcupado = true;
  try { _invr.lig = await _ligCalcular(); _invr.lig.marc = new Set(_invr.lig.filas.map(_ligClave)); }
  catch (e) { console.warn('[ligBuscar]', e.message); pmToast('No pude armar la propuesta: ' + e.message, 'err', 6000); }
  _invr.ligOcupado = false; invrRender();
}
function ligMarcar(i, v) { const k = _ligClave(_invr.lig.filas[i]); if (v) _invr.lig.marc.add(k); else _invr.lig.marc.delete(k); }
function ligCerrar() { _invr.lig = null; invrRender(); }

async function ligGrabar() {
  const P = _invr.lig; if (!P || _invr.ligOcupado) return;
  if (!P.marc.size) { pmToast('No hay nada marcado', 'err'); return; }
  _invr.ligOcupado = true;
  try {
    // se recalcula por si algo cambió mientras se revisaba
    const ahora = new Map((await _ligCalcular()).filas.map(f => [_ligClave(f), f]));
    const marcadas = P.filas.filter(f => P.marc.has(_ligClave(f)));
    if (marcadas.some(f => !ahora.has(_ligClave(f)) || ahora.get(_ligClave(f)).uds < f.uds)) {
      _invr.ligOcupado = false; pmToast('Los datos cambiaron: revisa la propuesta nueva', 'err', 5000); return ligBuscar();
    }
    await pmDB.insert('op_pedidos', marcadas.map(f => ({ orden_id: f.ordenId, pedido_tipo: f.tipo, pedido_id: f.id, pedido_num: f.num, producto_cod: f.cod, unidades: f.uds })));
    pmToast('✓ ' + marcadas.length + ' enlace(s) grabado(s)');
    await pedSincronizarOP(marcadas.filter(f => f.tipo === 'P').map(f => f.id));
    _invr.lig = null; _invr.ligOcupado = false;
    await invrCargar();
  } catch (e) {
    _invr.ligOcupado = false; console.warn('[ligGrabar]', e.message); pmToast('No pude grabar: ' + e.message, 'err', 6000);
  }
}

function ligHtml() {
  const P = _invr.lig; if (!P) return '';
  const nota = P.sinStock.length ? `<div style="font-size:12px;color:var(--red);margin-top:6px">Hay OP sin ligar, pero sin existencia libre (no se ligan): ${pmEsc(P.sinStock.map(c => _ligNombre(c)).join(', '))}.</div>` : '';
  if (!P.filas.length) return `<div class="card"><div class="ctitle">🔗 Ligar automático</div>No hay nada que ligar en ese rango: ningún pedido pendiente tiene una OP terminada con unidades libres y en existencia.${nota}<div style="margin-top:8px"><button class="btn btn-sm btn-out" onclick="ligCerrar()">Cerrar</button></div></div>`;
  return `<div class="card"><div class="ctitle">🔗 Propuesta de enlaces (aún no se graba nada)</div><div style="overflow-x:auto"><table class="inv-t inv-lt"><thead><tr><th></th><th class="l">Entrega</th><th class="l">Pedido</th><th class="l">Cliente</th><th class="l">Producto</th><th>Unidades</th><th class="l">OP</th><th class="l">Terminada</th></tr></thead><tbody>` +
    P.filas.map((f, i) => `<tr><td><input type="checkbox" ${P.marc.has(_ligClave(f)) ? 'checked' : ''} onchange="ligMarcar(${i},this.checked)"></td><td class="l">${pmEsc(f.entrega)}</td><td class="l">${pmEsc(f.num)}</td><td class="l">${pmEsc(f.cliente)}</td><td class="l">${pmEsc(_ligNombre(f.cod))}</td><td>${lppUd(f.uds)}</td><td class="l">${pmEsc(f.opNum)}</td><td class="l">${pmEsc(f.opFecha)}</td></tr>`).join('') +
    `</tbody></table></div>${nota}<div style="margin-top:8px"><button class="btn btn-sm" onclick="ligGrabar()">✓ Grabar lo marcado</button> <button class="btn btn-sm btn-out" onclick="ligCerrar()">Cancelar</button></div></div>`;
}
