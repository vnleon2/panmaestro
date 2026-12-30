// hoja_ligar.js — Ligar (o volver a ligar) un pedido a una fila de la Hoja del panadero (prefijo hjl)
//
// PARA QUÉ: si se quita un pan de la hoja y se agrega de nuevo, la fila queda «sin pedido». Aquí se le vuelve a
// poner su pedido; y si la hoja ya emitió OP, se graba también el enlace pedido → OP (op_pedidos).

// ── Puras ─────────────────────────────────────────────────────
// Reparte las unidades de la fila entre los pedidos marcados (en el orden dado). peds: [{id,num,cliente,libre}]
function hjlRepartir(udsFila, peds) {
  let resto = Number(udsFila) || 0;
  const out = [];
  peds.forEach(p => {
    const u = Math.round(Math.min(resto, p.libre) * 100) / 100;
    if (u <= 0) return;
    resto -= u;
    out.push({ id: p.id, num: p.num, cliente: p.cliente, uds: u });
  });
  return out;
}
// Enlaces que faltan grabar. ops: OP de esta hoja de un mismo pan [{id,uds}] · enlaces: op_pedidos de esas OP
// [{orden_id,pedido_tipo,pedido_id,unidades}] · peds: [{id:'P12',num,uds}] de las filas de ese pan.
// → Map ordenId → [{id,num,uds}]
function hjlFaltantes(ops, enlaces, peds) {
  const ya = {}, usado = {};
  enlaces.forEach(e => {
    const k = e.pedido_tipo + e.pedido_id, u = Number(e.unidades) || 0;
    ya[k] = (ya[k] || 0) + u; usado[e.orden_id] = (usado[e.orden_id] || 0) + u;
  });
  const out = new Map();
  peds.forEach(p => {
    const k = String(p.id);
    const cubierto = Math.min(ya[k] || 0, Number(p.uds) || 0);
    ya[k] = (ya[k] || 0) - cubierto;
    let falta = (Number(p.uds) || 0) - cubierto;
    ops.forEach(o => {
      const libre = (Number(o.uds) || 0) - (usado[o.id] || 0);
      const u = Math.round(Math.min(falta, libre) * 100) / 100;
      if (u <= 0) return;
      falta -= u; usado[o.id] = (usado[o.id] || 0) + u;
      if (!out.has(o.id)) out.set(o.id, []);
      out.get(o.id).push({ id: k, num: p.num, uds: u });
    });
  });
  return out;
}

// ── Pantalla ──────────────────────────────────────────────────
function hjlFilaHTML(f, i) {
  if (!f.key || _hjpSim) return '';
  const peds = f.ped || [];
  const txt = peds.length
    ? 'Pedido: ' + peds.map(p => pmEsc((p.num || '') + (p.cliente ? ' · ' + p.cliente : '')) + ' ×' + opgF(p.uds)).join(' | ')
    : '<span style="color:var(--gold2)">Sin pedido</span>';
  return `<div style="flex:1 1 100%;display:flex;flex-wrap:wrap;gap:8px;align-items:center" class="hjp-mu"><span>${txt}</span>
    <button class="btn btn-out btn-sm" onclick="hjlAbrir(${i})">🔗 ${peds.length ? 'Cambiar pedido' : 'Ligar pedido'}</button></div>`;
}

let _hjl = null;   // { fila, cod, hoja, lista: [...] }

function _hjlOpsHoja(cod) {
  const ops = [];
  Object.keys(_hjpLotes).forEach(rc => ((_hjpLotes[rc] && _hjpLotes[rc].ops) || []).forEach(o => {
    if (String(o.cod).toUpperCase() === cod) ops.push(o);
  }));
  return ops;
}

async function hjlAbrir(i) {
  const f = _hjpFilas[i];
  const it = f && _exItems().find(x => x.key === f.key);
  if (!it) return;
  if (!(parseFloat(f.uds) > 0)) { pmToast('Primero escribe las unidades de esa fila', 'err'); return; }
  if (!pmDB.disponible()) { pmToast('Hace falta conexión con Supabase para ver los pedidos', 'err'); return; }
  const cod = String(it.cod).toUpperCase();
  try {
    await _sbProdEnsureMap();
    const [peds, promos, clientes, enlaces] = await Promise.all([
      pmDB.get('pedidos', {}, 'id,numero_pedido,fecha_entrega,cliente_nom,status,anulado,pedido_lineas(producto_id,cantidad)&order=fecha_entrega.desc&limit=1000'),
      pmDB.get('pedido_promo', {}, 'id,titulo,cliente_id,fecha_entrega,pedido_promo_det(producto_id,cantidad)&estado=eq.confirmado&limit=1000'),
      pmDB.get('clientes', {}, 'id,nombre&limit=1000'),
      pmDB.get('op_pedidos', {}, 'orden_id,pedido_tipo,pedido_id,producto_cod,unidades,op_ordenes(numero,estado)&limit=5000')
    ]);
    const nom = {}; (clientes || []).forEach(c => { nom[c.id] = c.nombre; });
    const deEstaHoja = new Set(_hjlOpsHoja(cod).map(o => o.id));
    const vivos = (enlaces || []).filter(e => e.op_ordenes && e.op_ordenes.estado !== 'anulada' && String(e.producto_cod).toUpperCase() === cod);
    // unidades que ya usan las otras filas de esta hoja
    const otras = {};
    _hjpFilas.forEach((x, k) => {
      const xt = k !== i && _exItems().find(y => y.key === x.key);
      if (xt && String(xt.cod).toUpperCase() === cod) (x.ped || []).forEach(p => { otras[p.id] = (otras[p.id] || 0) + (Number(p.uds) || 0); });
    });
    const marcados = new Set((f.ped || []).map(p => String(p.id)));
    const lista = [];
    const sumar = (id, num, cliente, entrega, lineas) => {
      const uds = (lineas || []).filter(l => String((_sbProdMapInv || {})[l.producto_id] || '').toUpperCase() === cod)
        .reduce((a, l) => a + (Number(l.cantidad) || 0), 0);
      if (!(uds > 0)) return;
      const enOtraOP = vivos.filter(e => e.pedido_tipo + e.pedido_id === id && !deEstaHoja.has(e.orden_id))
        .reduce((a, e) => a + (Number(e.unidades) || 0), 0);
      const libre = uds - enOtraOP - (otras[id] || 0);
      const enEstaOP = vivos.some(e => e.pedido_tipo + e.pedido_id === id && deEstaHoja.has(e.orden_id));
      if (libre > 0) lista.push({ id, num, cliente, entrega, libre, enEstaOP, marcado: marcados.has(id) });
    };
    (peds || []).filter(p => !p.anulado && (_pedPre(p.status) || marcados.has('P' + p.id)))
      .forEach(p => sumar('P' + p.id, p.numero_pedido || 'sin número', p.cliente_nom || '', p.fecha_entrega, p.pedido_lineas));
    (promos || []).forEach(o => sumar('R' + o.id, 'PRM · ' + (o.titulo || 'promocional'), nom[o.cliente_id] || '', o.fecha_entrega, o.pedido_promo_det));
    _hjl = { fila: i, cod, hoja: _hjpNube.id, lista };
    _hjlPintar(it);
  } catch (e) { pmToast('No pude traer los pedidos: ' + e.message, 'err', 7000); }
}

function hjlCerrar() { const m = document.getElementById('hjl-modal'); if (m) m.remove(); _hjl = null; }

function _hjlPintar(it) {
  const viejo = document.getElementById('hjl-modal'); if (viejo) viejo.remove();
  const f = _hjpFilas[_hjl.fila];
  const filas = _hjl.lista.map((p, k) => `<label style="display:flex;gap:10px;align-items:center;padding:8px 0;border-bottom:1px solid var(--border);cursor:pointer">
      <input type="checkbox" id="hjl-ck-${k}" ${p.marcado ? 'checked' : ''} ${p.marcado && p.enEstaOP ? 'disabled' : ''} style="width:18px;height:18px;flex:0 0 auto">
      <span style="flex:1"><b>${pmEsc(p.cliente || '—')}</b> · ${pmEsc(p.num)}<br><span class="hjp-mu">entrega ${pmEsc(p.entrega ? opgFechaTxt(p.entrega) : 'sin fecha')} · ${opgF(p.libre)} u por ligar${p.marcado && p.enEstaOP ? ' · ya está en la OP' : ''}</span></span></label>`).join('');
  const m = document.createElement('div');
  m.id = 'hjl-modal';
  m.style.cssText = 'position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,.6);display:flex;align-items:center;justify-content:center;padding:14px';
  m.innerHTML = `<div class="card" style="width:100%;max-width:460px;max-height:85vh;overflow:auto;margin:0">
    <div style="font-weight:700">¿Para qué pedido es?</div>
    <div class="hjp-mu" style="margin-bottom:6px">${pmEsc(it.cod + ' · ' + it.nombre)} · ${opgF(parseFloat(f.uds))} u en esta fila</div>
    ${filas || '<div class="hjp-mu">No hay pedidos pendientes con este producto.</div>'}
    <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:12px">
      <button class="btn btn-out btn-sm" onclick="hjlCerrar()">Cancelar</button>
      ${filas ? '<button class="btn btn-gold btn-sm" id="hjl-ok" onclick="hjlGuardar()">Guardar</button>' : ''}</div></div>`;
  document.body.appendChild(m);
}

async function hjlGuardar() {
  if (!_hjl) return;
  const { fila, cod, hoja, lista } = _hjl;
  const f = _hjpFilas[fila];
  if (!f || hoja !== _hjpNube.id) { hjlCerrar(); return; }
  const elegidos = lista.filter((p, k) => (document.getElementById('hjl-ck-' + k) || {}).checked)
    .sort((a, b) => (b.enEstaOP - a.enEstaOP) || String(a.entrega || '9999').localeCompare(String(b.entrega || '9999')));
  const ped = hjlRepartir(f.uds, elegidos);
  const fuera = elegidos.filter(p => !ped.some(x => x.id === p.id));
  if (fuera.length) { pmToast('Las unidades de la fila no alcanzan para ' + fuera.map(p => p.num).join(', ') + ': súbelas o desmarca', 'err', 7000); return; }
  f.ped = ped.length ? ped : undefined;
  hjlCerrar();
  hjpPintarLista(); _hjpGuardar(); hjpPintarRes();
  const ops = _hjlOpsHoja(cod);
  if (!ops.length || !ped.length) { pmToast(ped.length ? '✓ Pedido ligado a la hoja' : '✓ La fila quedó sin pedido'); return; }
  try {
    const vivas = [];
    for (const o of ops) {
      const r = await pmDB.get('op_ordenes', { numero: o.numero });
      if (r && r[0] && r[0].estado !== 'anulada') vivas.push({ id: r[0].id, numero: o.numero, uds: o.uds });
    }
    const enlaces = vivas.length ? await pmDB.get('op_pedidos', {}, `orden_id,pedido_tipo,pedido_id,unidades&orden_id=in.(${vivas.map(o => o.id).join(',')})`) || [] : [];
    const todos = [];
    _hjpFilas.forEach(x => {
      const xt = _exItems().find(y => y.key === x.key);
      if (xt && String(xt.cod).toUpperCase() === cod) todos.push(...(x.ped || []));
    });
    const nuevos = hjlFaltantes(vivas, enlaces, todos);
    for (const [ordenId, filas] of nuevos) await _hjpGrabarEnlaces(ordenId, cod, filas);
    const nums = vivas.filter(o => nuevos.has(o.id)).map(o => o.numero);
    pmToast(nums.length ? '✓ Pedido ligado a la hoja y a ' + nums.join(', ') : '✓ Pedido ligado a la hoja (las OP ya no tenían unidades libres o ya lo tenían)', 'ok', 6000);
  } catch (e) { pmToast('La hoja quedó ligada, pero no pude ligar la OP: ' + e.message + '. Repite «Cambiar pedido» y Guardar', 'err', 9000); }
}
