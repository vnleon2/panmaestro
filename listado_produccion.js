// listado_produccion.js — LISTADO PARA PLANEAR LA PRODUCCIÓN (pedidos por producir) (prefijo lpp)
//
// PARA QUÉ: antes de armar la Hoja del panadero y de emitir órdenes de producción, ver de un vistazo QUÉ se pidió:
//   por cada pan (código y nombre) los pedidos que lo piden (número, cliente, tipo y fecha de entrega), la suma de
//   unidades y los GRAMOS NETOS (unidades × peso objetivo del maestro, SIN merma); y al final el total por RECETA
//   en gramos netos, que es lo que se lleva a la Hoja del panadero (ella aplica la merma una sola vez por receta).
//
// QUÉ ENTRA (todo lo que todavía está por producir):
//   · Pedidos regulares (pan y galletas) y comerciales con estatus "Pedido" (el primer estado, antes de "En proceso").
//   · Pedidos promocionales CONFIRMADOS (no borrador ni anulados): cuentan TODAS las unidades pedidas, regalía incluida,
//     porque también se hornea.
//   · Productos de peso ≤ 5 g (cargos como el envío) no cuentan.
// Los gramos netos de cada pan usan el peso objetivo del maestro (el mismo que usa la Hoja del panadero).
// Un pan sin receta ligada muestra sus unidades pero sin gramos, y se avisa.
// YA PRODUCIDO: se descuenta lo que cubren las órdenes de producción TERMINADAS (tabla op_pedidos, ver sql_op_pedidos.sql);
//   lo que está en una OP emitida o en proceso sigue pendiente pero con el aviso «en OP-xxxx».
// Solo LEE: no escribe nada. Parámetros opcionales: entrega desde / hasta.

let _lppDatos = null;      // { pedidos, promos, prods }
let _lppDesde = '';
let _lppHasta = '';
let _lppEstado = 'Pedido';
let _lppReq = 0;
let _lppSel = new Set();   // ids de pedidos marcados (P123 / R45) para generar la hoja del panadero

const LPP_TIPO = { pan: 'Pan', galleta: 'Galleta', comercial: 'Comercial', promo: 'Promocional' };

// ═══════════════════════════════════════════════════════════
// FUNCIONES PURAS (se prueban sin pantalla)
// ═══════════════════════════════════════════════════════════

// ¿entra el pedido por su fecha de entrega? (sin fecha: entra siempre; se avisa en la lista)
function lppEnRango(entrega, desde, hasta) {
  if (!entrega) return true;
  const e = String(entrega).slice(0, 10);
  if (desde && e < desde) return false;
  if (hasta && e > hasta) return false;
  return true;
}

// pedidos: pedidos con pedido_lineas(producto_id,cantidad) ya filtrados por estatus;
// promos: pedido_promo con pedido_promo_det(producto_id,cantidad) (ya sin borradores ni anulados);
// prods: productos_terminados (id, codigo, nombre, peso_g);
// info(cod) → { nombre, peso (g objetivo del maestro), recCode, recNombre } | null  (la pone la pantalla)
// clientes: { id: nombre } para los promocionales.
// cob (opcional): { 'P123|P007': { term: unidades cubiertas por OP terminadas, act: por OP emitidas/en proceso, ops: ['OP-0061'] } }
// Lo cubierto por OP TERMINADAS se descuenta de lo pedido; lo que está en OP activas se avisa pero sigue pendiente.
function lppConstruir(pedidos, promos, prods, info, clientes, desde, hasta, soloIds, cob) {
  const cobT = {}; Object.keys(cob || {}).forEach(k => { cobT[k] = { term: cob[k].term || 0, act: cob[k].act || 0, ops: cob[k].ops || [] }; });
  const porId = {}; (prods || []).forEach(p => { porId[p.id] = p; });
  const panes = new Map();
  const sumar = (pid, uds, ped) => {
    const p = porId[pid]; if (!p) return;
    if ((Number(p.peso_g) || 0) <= 5) return;            // cargos (envío)
    const cod = String(p.codigo || '').trim(); if (!cod) return;
    let u = Number(uds) || 0; if (u <= 0) return;
    const c = cobT[ped.id + '|' + cod.toUpperCase()];
    if (c && c.term > 0) { const t = Math.min(u, c.term); c.term -= t; u -= t; if (u <= 0) return; }   // ya producido (OP terminada)
    let g = panes.get(cod);
    if (!g) {
      const i = (info && info(cod)) || null;
      g = { cod, nombre: (i && i.nombre) || p.nombre || cod, peso: (i && i.peso > 0 ? i.peso : Number(p.peso_g)) || 0,
            recCode: i ? i.recCode || '' : '', recNombre: i ? i.recNombre || '' : '', pedidos: [], uds: 0, gr: 0 };
      panes.set(cod, g);
    }
    const prev = g.pedidos.find(x => x.id === ped.id);
    const enOP = c && c.act > 0 ? c.ops : [];
    if (prev) { prev.uds += u; enOP.forEach(n => { if (!prev.enOP.includes(n)) prev.enOP.push(n); }); }
    else g.pedidos.push({ id: ped.id, num: ped.num, cliente: ped.cliente, tipo: ped.tipo, entrega: ped.entrega, uds: u, enOP: enOP.slice() });
    g.uds += u;
  };

  (pedidos || []).forEach(o => {
    if (!lppEnRango(o.fecha_entrega, desde, hasta)) return;
    const tipo = o.tipo === 'galleta' ? 'galleta' : o.tipo === 'comercial' ? 'comercial' : 'pan';
    if (soloIds && !soloIds.has('P' + o.id)) return;
    const ped = { id: 'P' + o.id, num: o.numero_pedido || 'sin número', cliente: o.cliente_nom || '', tipo, entrega: o.fecha_entrega || '' };
    (o.pedido_lineas || []).forEach(l => sumar(l.producto_id, l.cantidad, ped));
  });
  (promos || []).forEach(o => {
    if (o.estado === 'anulado' || o.estado === 'borrador') return;
    if (!lppEnRango(o.fecha_entrega, desde, hasta)) return;
    if (soloIds && !soloIds.has('R' + o.id)) return;
    const ped = { id: 'R' + o.id, num: 'PRM · ' + (o.titulo || 'promocional'), cliente: (clientes && clientes[o.cliente_id]) || '', tipo: 'promo', entrega: o.fecha_entrega || '' };
    (o.pedido_promo_det || []).forEach(l => sumar(l.producto_id, l.cantidad, ped));   // TODO lo pedido, regalía incluida
  });

  const orden = (a, b) => String(a.entrega || '9999').localeCompare(String(b.entrega || '9999')) || String(a.num).localeCompare(String(b.num), 'es', { numeric: true });
  const lista = pmOrdenarProds([...panes.values()], pmOrdenGet('listado', 'codigo'), g => g.cod, g => g.nombre);
  lista.forEach(g => { g.pedidos.sort(orden); g.gr = g.recCode && g.peso > 0 ? g.uds * g.peso : null; });

  // total por receta: los panes que comparten receta se suman en una sola línea
  const recs = new Map();
  lista.forEach(g => {
    if (!g.recCode) return;
    let r = recs.get(g.recCode);
    if (!r) { r = { recCode: g.recCode, recNombre: g.recNombre, panes: [], uds: 0, gr: 0 }; recs.set(g.recCode, r); }
    r.panes.push(g.cod); r.uds += g.uds; r.gr += g.gr || 0;
  });
  const recetas = [...recs.values()].sort((a, b) => String(a.recCode).localeCompare(String(b.recCode), 'es', { numeric: true }));
  const sinReceta = lista.filter(g => !g.recCode);
  return {
    panes: lista, recetas, sinReceta,
    totalUds: lista.reduce((a, g) => a + g.uds, 0),
    totalGr: recetas.reduce((a, r) => a + r.gr, 0),
    nPedidos: new Set(lista.flatMap(g => g.pedidos.map(p => p.id))).size,
    sinFecha: new Set(lista.flatMap(g => g.pedidos.filter(p => !p.entrega).map(p => p.id))).size
  };
}

function lppGr(v) { return v === null || v === undefined ? '—' : Math.round(Number(v)).toLocaleString('es-CR') + ' g'; }
function lppUd(v) { return Number(v).toLocaleString('es-CR', { maximumFractionDigits: 1 }); }
function lppFecha(iso) {
  const p = String(iso || '').slice(0, 10).split('-').map(Number);
  if (p.length < 3 || !p[0]) return 'sin fecha';
  return new Date(p[0], p[1] - 1, p[2]).toLocaleDateString('es-CR', { weekday: 'short', day: 'numeric', month: 'short' });
}

// ═══════════════════════════════════════════════════════════
// CARGA
// ═══════════════════════════════════════════════════════════

async function lppInit() { await lppCargar(); }

// El orden de los panes (código / nombre) se aplica al construir el listado: se vuelve a cargar con el nuevo orden.
function lppOrden(v) { pmOrdenSet('listado', v); lppCargar(); }

function lppSetRango() {
  const _d = (document.getElementById('lpp-desde') || {}).value || '', _h = (document.getElementById('lpp-hasta') || {}).value || '';
  if ((_d && !pmFechaCompleta(_d)) || (_h && !pmFechaCompleta(_h))) return;   // fecha a medias al escribir
  _lppDesde = (document.getElementById('lpp-desde') || {}).value || '';
  _lppHasta = (document.getElementById('lpp-hasta') || {}).value || '';
  lppRender();
}
function lppLimpiarRango() {
  _lppDesde = ''; _lppHasta = '';
  const d = document.getElementById('lpp-desde'), h = document.getElementById('lpp-hasta');
  if (d) d.value = ''; if (h) h.value = '';
  lppRender();
}

async function lppCargar() {
  const so = document.getElementById('lpp-orden'); if (so) so.value = pmOrdenGet('listado', 'codigo');
  const req = ++_lppReq;
  const out = document.getElementById('lpp-hoja');
  if (out) out.innerHTML = '<div class="card" style="color:var(--cream2);font-size:13px">Cargando los pedidos por producir…</div>';
  try {
    if (pmDB.disponible() && typeof _sbRecCache !== 'undefined' && !_sbRecCache && typeof _sbCosteoCargar === 'function') {
      try { await _sbCosteoCargar(); } catch (e) { console.warn('[lppCargar]', e.message); }
    }
    if (typeof restCargarSb === 'function' && !(G.tiposRestaurante || []).length) { try { await restCargarSb(); } catch (e) { console.warn('[lppCargar] restaurante', e.message); } }
    // el primer estado del flujo (orden 1) es el de "pedido por producir"
    try {
      const es = await pmDB.get('estados_pedido', {}, 'nombre,orden&order=orden.asc&limit=1');
      if (es && es[0] && es[0].nombre) _lppEstado = es[0].nombre;
    } catch (e) { /* queda 'Pedido' */ }
    const selP = 'id,numero_pedido,fecha,fecha_entrega,cliente_nom,tipo,status,pedido_lineas(producto_id,cantidad)';
    const [pedidos, promos, prods, clientes] = await Promise.all([
      pmDB.get('pedidos', {}, `${selP}&status=in.(${[_lppEstado, 'Por producir prepagado'].map(x => '"' + x + '"').map(encodeURIComponent).join(',')})&limit=1000`),
      pmDB.get('pedido_promo', {}, 'id,titulo,cliente_id,fecha_entrega,estado,pedido_promo_det(producto_id,cantidad)&estado=eq.confirmado&limit=1000'),
      pmDB.get('productos_terminados', {}),
      pmDB.get('clientes', {}, 'id,nombre&limit=1000')
    ]);
    if (req !== _lppReq) return;
    // lo que ya cubren las órdenes de producción (op_pedidos); si la tabla aún no existe, todo sigue pendiente
    let enlaces = [];
    try { enlaces = (await pmDB.get('op_pedidos', {}, 'pedido_tipo,pedido_id,producto_cod,unidades,op_ordenes(numero,estado)&limit=5000')) || []; }
    catch (e) { if (!/PGRST205|PGRST200|Could not find|42P01|404/.test(e.message)) console.warn('[lppCargar] op_pedidos:', e.message); }
    if (req !== _lppReq) return;
    const nom = {}; (clientes || []).forEach(c => { nom[c.id] = c.nombre; });
    _lppDatos = { pedidos: pedidos || [], promos: promos || [], prods: prods || [], clientes: nom, cob: lppCobertura(enlaces) };
    lppRender();
    pvCargarAvisosOP().then(pvBannerOP);
  } catch (e) {
    if (req !== _lppReq) return;
    if (out) out.innerHTML = `<div class="card" style="color:var(--red);font-size:13px">No se pudo cargar el listado: ${pmEsc(e.message)}</div>`;
  }
}

// filas de op_pedidos (con su orden) → { 'P123|P007': { term, act, ops } }. Las OP anuladas no cuentan.
function lppCobertura(enlaces) {
  const m = {};
  (enlaces || []).forEach(e => {
    const o = e.op_ordenes || {};
    if (!o.estado || o.estado === 'anulada') return;
    const k = e.pedido_tipo + e.pedido_id + '|' + String(e.producto_cod).toUpperCase();
    const c = m[k] || (m[k] = { term: 0, act: 0, ops: [] });
    const u = Number(e.unidades) || 0;
    if (o.estado === 'terminada') c.term += u; else { c.act += u; if (!c.ops.includes(o.numero)) c.ops.push(o.numero); }
  });
  return m;
}

// peso objetivo, receta y nombre de un pan, con las mismas funciones que usa la Hoja del panadero
function lppInfo(cod) {
  const item = _exItems().find(i => String(i.cod).toUpperCase() === String(cod).toUpperCase());
  if (!item) return null;
  const r = item.recCode ? _exRecPorCodigo(item.recCode) : null;
  return { nombre: item.nombre, peso: _exPesoDefecto(item), recCode: r ? r.code : '', recNombre: r ? r.name : '' };
}

// soloPendiente: para generar la hoja. Lo que ya está en una OP (emitida o terminada) no vuelve a salir.
function lppSoloPendiente(cob) {
  const m = {};
  Object.keys(cob || {}).forEach(k => { m[k] = { term: (cob[k].term || 0) + (cob[k].act || 0), act: 0, ops: [] }; });
  return m;
}
function lppArmar(soloIds, soloPendiente) {
  if (!_lppDatos) return null;
  return lppConstruir(_lppDatos.pedidos, _lppDatos.promos, _lppDatos.prods, lppInfo, _lppDatos.clientes, _lppDesde, _lppHasta, soloIds || null, soloPendiente ? lppSoloPendiente(_lppDatos.cob) : _lppDatos.cob);
}

// Lo marcado que no vuelve a pasar porque ya tiene OP: ['P045 de PAN-0000154 (OP-0109)']
function lppYaConOP(soloIds) {
  const R = lppArmar(soloIds, true), fuera = [];
  lppArmar(soloIds).panes.forEach(g => g.pedidos.forEach(p => {
    const q = ((R.panes.find(x => x.cod === g.cod) || {}).pedidos || []).find(x => x.id === p.id);
    if (p.uds - (q ? q.uds : 0) > 0.001) fuera.push(`${g.cod} de ${p.num} (${p.enOP.join(', ') || 'con OP'})`);
  }));
  return fuera;
}

// Pedidos únicos (un pedido puede pedir varios panes) con sus unidades totales, por fecha de entrega y número
function lppPedidosUnicos(R) {
  const m = new Map();
  R.panes.forEach(g => g.pedidos.forEach(p => {
    const x = m.get(p.id) || Object.assign({}, p, { uds: 0, enOP: [] });
    if (!m.has(p.id)) m.set(p.id, x);
    x.uds += p.uds;
    (p.enOP || []).forEach(n => { if (!x.enOP.includes(n)) x.enOP.push(n); });
  }));
  return [...m.values()].sort((a, b) => String(a.entrega || '9999').localeCompare(String(b.entrega || '9999')) || String(a.num).localeCompare(String(b.num), 'es', { numeric: true }));
}

// ═══════════════════════════════════════════════════════════
// PANTALLA E IMPRESIÓN
// ═══════════════════════════════════════════════════════════

const _LPP_CSS = `
.lpp-hoja{background:#fff;color:#111418;font-family:Arial,Helvetica,sans-serif;font-size:13px;padding:14px;border-radius:8px}
.lpp-hd{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:2px solid #111418;padding-bottom:8px;margin-bottom:10px}
.lpp-hd .a{font-size:20px;font-weight:700}.lpp-hd .b{font-size:11px;color:#4A5058}
.lpp-pan{break-inside:avoid;page-break-inside:avoid;margin-bottom:12px}
.lpp-t{width:100%;border-collapse:collapse;font-size:12px}
.lpp-t th,.lpp-t td{border:1px solid #111418;padding:4px 8px;text-align:left}
.lpp-t th{background:#E9EAEC;font-size:11px}
.lpp-t td.n,.lpp-t th.n{text-align:right;white-space:nowrap;font-family:'Courier New',monospace}
.lpp-t tr.pan td{background:#DDE3EA;font-weight:700;font-size:13px}
.lpp-t tr.sub td{background:#F3F4F6;font-weight:700}
.lpp-t tr.tot td{background:#111418;color:#fff;font-weight:700}
.lpp-h3{font-size:13px;font-weight:700;margin:16px 0 4px;break-after:avoid;page-break-after:avoid}
.lpp-aviso{border:1px solid #B3261E;color:#B3261E;padding:6px 9px;margin:8px 0;font-size:12px}
.lpp-nota{font-size:11px;color:#4A5058;margin-top:6px}
`;

function _lppHojaHTML(R) {
  const rango = _lppDesde || _lppHasta ? ` · entrega ${_lppDesde ? 'desde ' + _lppDesde : ''}${_lppHasta ? ' hasta ' + _lppHasta : ''}` : '';
  const bloques = R.panes.map(g => `
    <div class="lpp-pan"><table class="lpp-t">
      <tr class="pan"><td colspan="5">${pmEsc(g.cod)} · ${pmEsc(g.nombre)}${g.peso ? ' · ' + lppUd(g.peso) + ' g' : ''}${g.recCode ? '' : ' <span style="color:#B3261E">· sin receta ligada</span>'}</td></tr>
      <tr><th>Pedido</th><th>Cliente</th><th>Tipo</th><th>Entrega</th><th class="n">Unidades</th></tr>
      ${g.pedidos.map(p => `<tr><td>${pmEsc(p.num)}${p.enOP && p.enOP.length ? ' <i style="color:#7A5A00">· en ' + pmEsc(p.enOP.join(', ')) + '</i>' : ''}</td><td>${pmEsc(p.cliente)}</td><td>${LPP_TIPO[p.tipo] || ''}</td><td>${pmEsc(lppFecha(p.entrega))}</td><td class="n">${lppUd(p.uds)}</td></tr>`).join('')}
      <tr class="sub"><td colspan="4">Total ${pmEsc(g.cod)} · gramos netos = unidades × peso objetivo</td><td class="n">${lppUd(g.uds)} u · ${lppGr(g.gr)}</td></tr>
    </table></div>`).join('');
  const recetas = R.recetas.length ? `
    <div class="lpp-h3">TOTAL POR RECETA · gramos netos requeridos (lo que va a la Hoja del panadero)</div>
    <table class="lpp-t">
      <tr><th>Receta</th><th>Panes que la usan</th><th class="n">Unidades</th><th class="n">Gramos netos</th></tr>
      ${R.recetas.map(r => `<tr><td>${pmEsc(r.recCode)} · ${pmEsc(r.recNombre)}</td><td>${pmEsc(r.panes.join(', '))}</td><td class="n">${lppUd(r.uds)}</td><td class="n"><b>${lppGr(r.gr)}</b></td></tr>`).join('')}
      <tr class="tot"><td colspan="2">TOTAL GENERAL</td><td class="n">${lppUd(R.totalUds)}</td><td class="n">${lppGr(R.totalGr)}</td></tr>
    </table>
    <div class="lpp-nota">Gramos netos = unidades × peso objetivo del maestro, sin merma. La Hoja del panadero aplica la merma una sola vez por receta.</div>` : '';
  const avisos = [];
  if (R.sinReceta.length) avisos.push(`Sin receta ligada (no suman gramos): ${R.sinReceta.map(g => g.cod + ' ' + g.nombre).join(', ')}.`);
  if (R.sinFecha) avisos.push(`${R.sinFecha} pedido${R.sinFecha === 1 ? '' : 's'} sin fecha de entrega.`);
  return `
    <div class="lpp-hd"><div><div class="a">Pedidos por producir</div><div class="b">Estatus "${pmEsc(_lppEstado)}" + promocionales confirmados${pmEsc(rango)}</div></div>
      <div class="b" style="text-align:right">${R.nPedidos} pedido${R.nPedidos === 1 ? '' : 's'} · ${R.panes.length} pan${R.panes.length === 1 ? '' : 'es'} · ${lppUd(R.totalUds)} u</div></div>
    ${bloques}${recetas}
    ${avisos.map(a => `<div class="lpp-aviso">${pmEsc(a)}</div>`).join('')}`;
}

function lppRender() {
  const out = document.getElementById('lpp-hoja');
  if (!out) return;
  if (!document.getElementById('lpp-style')) {
    const st = document.createElement('style'); st.id = 'lpp-style'; st.textContent = _LPP_CSS; document.head.appendChild(st);
  }
  const R = lppArmar();
  if (!R) return;
  if (!R.panes.length) {
    out.innerHTML = `<div class="card" style="color:var(--cream2);font-size:13px">No hay pedidos con estatus "${pmEsc(_lppEstado)}" ni promocionales confirmados${_lppDesde || _lppHasta ? ' en ese rango de entrega' : ''}.</div>`;
    return;
  }
  // lo marcado que ya no está en la lista (otra fecha, ya producido) se descarta
  const visibles = new Set(lppPedidosUnicos(R).map(p => p.id));
  [..._lppSel].forEach(id => { if (!visibles.has(id)) _lppSel.delete(id); });
  out.innerHTML = _lppSelHTML(R) + `<div class="lpp-hoja">${_lppHojaHTML(R)}</div>`;
}

// ── Marcar pedidos y generar la Hoja del panadero ──
function _lppSelHTML(R) {
  const ps = lppPedidosUnicos(R);
  const todos = ps.length > 0 && ps.every(p => _lppSel.has(p.id));
  const filas = ps.map(p => `<tr style="cursor:pointer" onclick="lppMarcar('${p.id}')">
    <td style="width:34px"><input type="checkbox" ${_lppSel.has(p.id) ? 'checked' : ''} onclick="event.stopPropagation();lppMarcar('${p.id}')"></td>
    <td>${pmEsc(p.num)}${p.enOP && p.enOP.length ? ' <span style="color:var(--gold2);font-size:11px">⏳ en ' + pmEsc(p.enOP.join(', ')) + '</span>' : ''}</td><td>${pmEsc(p.cliente)}</td><td>${LPP_TIPO[p.tipo] || ''}</td><td>${pmEsc(lppFecha(p.entrega))}</td><td style="text-align:right">${lppUd(p.uds)}</td></tr>`).join('');
  return `<div class="card" id="lpp-sel" style="margin-bottom:10px">
    <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;justify-content:space-between">
      <div><div style="font-weight:700">Marca los pedidos para la hoja del panadero</div>
        <div style="font-size:11px;color:var(--cream2)">Se suman los panes y unidades de lo marcado y se emite una hoja nueva ya llena, lista para terminarla.</div></div>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
        <button class="btn btn-out btn-sm" onclick="lppMarcarTodos(${todos ? 'false' : 'true'})">${todos ? 'Desmarcar todos' : 'Marcar todos'}</button>
        <button class="btn btn-gold" id="lpp-btn-hoja" onclick="lppGenerarHoja()" ${_lppSel.size ? '' : 'disabled'}>📋 Generar hoja del panadero${_lppSel.size ? ' (' + _lppSel.size + ')' : ''}</button>
      </div>
    </div>
    <div style="overflow-x:auto;margin-top:8px"><table class="tbl" style="width:100%;font-size:12px">
      <thead><tr><th></th><th>Pedido</th><th>Cliente</th><th>Tipo</th><th>Entrega</th><th style="text-align:right">Unidades</th></tr></thead>
      <tbody>${filas}</tbody></table></div></div>`;
}
function lppMarcar(id) { if (_lppSel.has(id)) _lppSel.delete(id); else _lppSel.add(id); lppRender(); }
function lppMarcarTodos(on) {
  const R = lppArmar();
  _lppSel = new Set(on && R ? lppPedidosUnicos(R).map(p => p.id) : []);
  lppRender();
}
async function lppGenerarHoja() {
  if (!_lppSel.size) { pmToast('Marca al menos un pedido', 'err'); return; }
  // Las OP se vuelven a leer ahora: pudieron emitirse después de cargar la lista.
  try {
    _lppDatos.cob = lppCobertura(await pmDB.get('op_pedidos', {}, 'pedido_tipo,pedido_id,producto_cod,unidades,op_ordenes(numero,estado)&limit=5000'));
  } catch (e) {
    if (!/PGRST205|PGRST200|Could not find|42P01|404/.test(e.message)) { pmToast('No pude revisar las OP ya emitidas, no genero la hoja: ' + e.message, 'err', 8000); return; }
  }
  const R = lppArmar(new Set(_lppSel), true), fuera = lppYaConOP(new Set(_lppSel));
  if (!R.panes.length) {
    pmToast(fuera.length ? 'Todo lo marcado ya tiene OP, no hay nada nuevo que producir: ' + fuera.join(' · ') : 'Los pedidos marcados no tienen panes', 'err', 9000);
    return;
  }
  const items = _exItems();
  // La Comida (restaurante) no va en la hoja del panadero: sale en su propia hoja, la del cocinero.
  const filas = [], comida = [], sinItem = [], sinRec = [];
  R.panes.forEach(g => {
    const it = items.find(i => String(i.cod).toUpperCase() === String(g.cod).toUpperCase());
    if (!it) { sinItem.push(g.cod); return; }
    if (!g.recCode) sinRec.push(g.cod);
    (it.tipo === 'restaurante' ? comida : filas).push({ key: it.key, uds: Math.round(g.uds * 100) / 100, ped: g.pedidos.map(p => ({ id: p.id, num: p.num, cliente: p.cliente, uds: p.uds })) });
  });
  if (!filas.length && !comida.length) { pmToast('Ningún producto marcado se encuentra en el catálogo de la hoja', 'err'); return; }
  const btn = document.getElementById('lpp-btn-hoja');
  if (btn) { btn.disabled = true; btn.textContent = 'Emitiendo…'; }
  const res = await hjpEmitirDesdeListado(filas, comida);
  if (!res && btn) { btn.disabled = false; btn.textContent = '📋 Generar hoja del panadero (' + _lppSel.size + ')'; }
  if (res) {
    _lppSel = new Set();
    const partes = [];
    if (res.panadero) partes.push(`Hoja del panadero ${res.panadero} (${filas.length} producto${filas.length === 1 ? '' : 's'})`);
    if (res.cocinero) partes.push(`Hoja del cocinero ${res.cocinero} (${comida.length} plato${comida.length === 1 ? '' : 's'})`);
    const falta = comida.length && !res.cocinero;
    pmToast('✓ ' + partes.join(' y ') +
      (falta ? ' — no se pudo emitir la del cocinero: marca de nuevo los pedidos con comida' : '') +
      (fuera.length ? ` — no pasó porque ya tiene OP: ${fuera.join(' · ')}` : '') +
      (sinRec.length ? ` — sin receta ligada: ${sinRec.join(', ')}` : '') + (sinItem.length ? ` — no se pasaron (no están en el catálogo): ${sinItem.join(', ')}` : ''),
      sinRec.length || sinItem.length || falta ? 'err' : 'ok', fuera.length || sinRec.length || sinItem.length || falta ? 10000 : 6000);
  }
}

function lppImprimir() {
  const R = lppArmar();
  if (!R || !R.panes.length) { pmToast('No hay pedidos por producir para imprimir', 'err'); return; }
  const w = window.open('', '_blank', 'width=900,height=1000');
  if (!w) { pmToast('El navegador bloqueó la ventana de impresión', 'err'); return; }
  w.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Pedidos por producir</title>
    <style>
      @page{size:letter;margin:1.2cm}
      body{margin:0;padding:14px;background:#fff}
      .tb{margin-bottom:12px}.tb button{font-size:12px;padding:6px 14px;cursor:pointer}
      @media print{.tb{display:none}body{padding:0}}
      ${_LPP_CSS}
      .lpp-hoja{padding:0}
    </style></head><body>
    <div class="tb"><button onclick="window.print()">🖨 Imprimir / guardar PDF</button></div>
    <div class="lpp-hoja">${_lppHojaHTML(R)}</div>
  </body></html>`);
  w.document.close();
  w.focus();
}
