// inventario_req.js — REQUERIMIENTO DE MATERIALES vs INVENTARIO (prefijo invr)
//
// PARA QUÉ: saber si lo que hay en la bodega alcanza para los pedidos que todavía NO tienen orden de producción.
// QUÉ ENTRA: los mismos pedidos por producir del Listado de producción (regulares, comerciales y promocionales confirmados),
//   con fecha de entrega dentro del rango (por defecto desde mañana hasta el 25 dic) y SIN OP: lo que ya cubre cualquier orden de
//   producción no anulada (terminada, emitida o en proceso) no se cuenta, porque su material ya está en esa OP.
//   Los pedidos sin fecha de entrega no entran (se avisa cuántos quedaron fuera).
// CÁLCULO: unidades × peso del maestro = gramos netos por receta; cada receta se explota hasta ingredientes (subrecetas y merma, igual
//   que el costo de materiales). Ese requerimiento se compara con el saldo de la bodega a hoy, menos lo reservado en OP abiertas.
// Solo LEE (salvo «Ligar automático», en op_ligar.js, y solo al aprobarlo). La consulta sale primero en pantalla; Imprimir es un botón opcional.

let _invr = { modo: 'pedidos', cargado: false, error: '', bodega: '', desde: '', hasta: '', soloFalta: false, orden: 'codigo', datos: null, R: null, req: 0 };

const INVR_HASTA_DEF = '2026-12-25';

function _invrManana() { const d = new Date(pmHoy() + 'T12:00:00'); d.setDate(d.getDate() + 1); return d.toISOString().slice(0, 10); }

// ── Funciones puras (se prueban sin pantalla) ───────────────
// req: Map clave → { nombre, g }; ings: [{id,cod,nombre}]; saldos: { id: g }; reservado: { id: g }; resolver(nombre) → ing | null
// Devuelve { filas, sinEnlazar }; fila = { id, cod, nombre, req, saldo, res, disp, dif, falta }
function invrComparar(req, ings, saldos, reservado, resolver) {
  const por = new Map(), sinEnlazar = [];
  req.forEach(e => {
    const ing = resolver(e.nombre);
    if (!ing) { sinEnlazar.push({ nombre: e.nombre, g: e.g }); return; }
    const f = por.get(ing.id) || { id: ing.id, cod: ing.cod || '', nombre: ing.nombre, req: 0 };
    f.req += e.g; por.set(ing.id, f);
  });
  const filas = [...por.values()].map(f => {
    const saldo = Number((saldos || {})[f.id]) || 0, res = Number((reservado || {})[f.id]) || 0, disp = saldo - res;
    const dif = disp - f.req;
    return Object.assign(f, { saldo, res, disp, dif, falta: dif < -0.0001 });
  });
  void ings;
  return { filas, sinEnlazar };
}

// ── Carga ───────────────────────────────────────────────────
async function invreqInit() {
  if (!_invr.desde) _invr.desde = _invrManana();
  if (!_invr.hasta) _invr.hasta = INVR_HASTA_DEF;
  await invInit('req');
  if (!_invr.bodega || !_invById(_inv.bodegas, _invr.bodega)) {
    const b = _inv.bodegas.find(x => x.activo && _invTipo(x).comportamiento !== 'terminados');
    _invr.bodega = b ? b.id : '';
  }
  await invrCargar();
}

async function invrCargar() {
  const req = ++_invr.req, root = document.getElementById('invreq-root');
  if (root) root.innerHTML = '<div class="ph"><span class="ph-icon">⏳</span>Calculando el requerimiento…</div>';
  try {
    if (pmDB.disponible() && typeof _sbRecCache !== 'undefined' && !_sbRecCache && typeof _sbCosteoCargar === 'function') { try { await _sbCosteoCargar(); } catch (e) { console.warn('[invrCargar]', e.message); } }
    let estado = 'Pedido';
    try { const es = await pmDB.get('estados_pedido', {}, 'nombre,orden&order=orden.asc&limit=1'); if (es && es[0] && es[0].nombre) estado = es[0].nombre; } catch (e) { /* queda 'Pedido' */ }
    const selP = 'id,numero_pedido,fecha,fecha_entrega,cliente_nom,tipo,status,pedido_lineas(producto_id,cantidad)';
    const [pedidos, promos, prods, clientes] = await Promise.all([
      pmDB.get('pedidos', {}, `${selP}&status=in.(${[estado, 'Por producir prepagado'].map(x => '"' + x + '"').map(encodeURIComponent).join(',')})&limit=1000`),
      pmDB.get('pedido_promo', {}, 'id,titulo,cliente_id,fecha_entrega,estado,pedido_promo_det(producto_id,cantidad)&estado=eq.confirmado&limit=1000'),
      pmDB.get('productos_terminados', {}),
      pmDB.get('clientes', {}, 'id,nombre&limit=1000')
    ]);
    let enlaces = [];
    try { enlaces = (await pmDB.get('op_pedidos', {}, 'pedido_tipo,pedido_id,producto_cod,unidades,op_ordenes(numero,estado)&limit=5000')) || []; }
    catch (e) { if (!/PGRST205|PGRST200|Could not find|42P01|404/.test(e.message)) console.warn('[invrCargar] op_pedidos:', e.message); }
    if (req !== _invr.req) return;
    const nom = {}; (clientes || []).forEach(c => { nom[c.id] = c.nombre; });
    _invr.datos = { pedidos: pedidos || [], promos: promos || [], prods: prods || [], clientes: nom, cob: lppCobertura(enlaces) };
    _invr.cargado = true; _invr.error = '';
    if (typeof restCargarSb === 'function' && !(G.tiposRestaurante || []).length) { try { await restCargarSb(); } catch (e) { console.warn('[invrCargar] restaurante', e.message); } }
    invrCalcular(); invrRender();
  } catch (e) {
    if (req !== _invr.req) return;
    _invr.error = e.message; invrRender();
  }
}

// Pedidos sin OP del rango → gramos netos por receta → ingredientes → comparación con el inventario
function invrCalcular() {
  const D = _invr.datos; if (!D) { _invr.R = null; return; }
  const cob = {}; Object.keys(D.cob || {}).forEach(k => { const c = D.cob[k]; cob[k] = { term: (c.term || 0) + (c.act || 0), act: 0, ops: [] }; });   // cualquier OP viva cubre
  const conFecha = o => !!o.fecha_entrega;
  const sinFecha = new Set();
  D.pedidos.forEach(o => { if (!conFecha(o)) sinFecha.add('P' + o.id); });
  D.promos.forEach(o => { if (!conFecha(o)) sinFecha.add('R' + o.id); });
  const L = lppConstruir(D.pedidos.filter(conFecha), D.promos.filter(conFecha), D.prods, lppInfo, D.clientes, _invr.desde, _invr.hasta, null, cob);
  const out = new Map(), cache = new Map(), sinReceta = [];
  L.recetas.forEach(rc => {
    const r = (_sbRecLista() || []).find(x => x.code === rc.recCode);
    const c = r ? pmCostoReceta(r, undefined, undefined, cache) : null;
    if (!r || !c || !(c.mass > 0)) { sinReceta.push(rc.recNombre || rc.recCode); return; }
    _cstComExplotar(r, undefined, out, rc.gr / pmMasaVendida(r, c.mass));
  });
  const mapa = {}; _inv.ings.forEach(i => { mapa[_invcNorm(i.nombre)] = i; });
  const resolver = nombre => _invcResolver(nombre, _inv.ings, mapa).ing || null;
  const saldos = {}, sal = _invtSaldos(_invr.bodega);
  Object.keys(sal).forEach(k => { if (k.indexOf('ingrediente:') === 0) saldos[k.slice(12)] = sal[k]; });
  const C = invrComparar(out, _inv.ings, saldos, _inv.resMat || {}, resolver);
  _invr.R = { L, filas: C.filas, sinEnlazar: C.sinEnlazar, sinReceta, sinFecha: sinFecha.size };
}

// ── Pantalla ────────────────────────────────────────────────
function invrCampo(k, v) { _invr[k] = v; _invr.lig = null; if (k === 'bodega' || k === 'desde' || k === 'hasta') invrCalcular(); invrRender(); }
function _invrOrdenadas(filas) {
  const f = filas.filter(x => !_invr.soloFalta || x.falta);
  return f.sort((a, b) => _invr.orden === 'nombre' ? String(a.nombre).localeCompare(String(b.nombre), 'es') : String(a.cod).localeCompare(String(b.cod), 'es', { numeric: true }) || String(a.nombre).localeCompare(String(b.nombre), 'es'));
}
function _invrFilasHtml(filas, imp) {
  return filas.map(f => `<tr class="${f.falta ? 'neg' : ''}"><td class="l">${pmEsc(f.cod)}</td><td class="l">${pmEsc(f.nombre)}</td>` +
    `<td>${lppGr(f.req)}</td><td>${lppGr(f.saldo)}</td><td>${lppGr(f.res)}</td><td>${lppGr(f.disp)}</td>` +
    `<td>${f.falta ? '−' + lppGr(-f.dif) : lppGr(f.dif)}</td><td class="l">${f.falta ? (imp ? 'FALTA' : '⚠️ Falta') : '✓ Alcanza'}</td></tr>`).join('');
}
function _invrCabecera() {
  return '<tr><th class="l">Código</th><th class="l">Material</th><th>Requerido</th><th>Saldo hoy</th><th>Reservado en OP</th><th>Disponible</th><th>Sobra / (falta)</th><th class="l">Estado</th></tr>';
}
function invrRender() {
  const root = document.getElementById('invreq-root'); if (!root) return;
  if (_invr.error) { root.innerHTML = '<div class="ph">⚠️ ' + pmEsc(_invr.error) + '</div>'; return; }
  if (!_invr.cargado || !_invr.R) { root.innerHTML = '<div class="ph"><span class="ph-icon">⏳</span>Cargando…</div>'; return; }
  const pill = (m, t) => `<button class="pill ${_invr.modo === m ? 'on' : ''}" onclick="invrCampo('modo','${m}')">${t}</button> `;
  const pills = `<div class="card">${pill('pedidos', '📋 Por pedidos')}${pill('productos', '🧮 Por productos que escojo')}</div>`;
  if (_invr.modo === 'productos') { root.innerHTML = pills + invsHtml(); return; }
  const R = _invr.R, L = R.L, filas = _invrOrdenadas(R.filas), nFalta = R.filas.filter(x => x.falta).length;
  const bods = _inv.bodegas.filter(b => b.activo && _invTipo(b).comportamiento !== 'terminados');
  let h = pills + `<div class="card"><div class="row">` +
    `<div class="col"><label>Bodega</label><select onchange="invrCampo('bodega',this.value)">${bods.map(b => `<option value="${b.id}" ${b.id === _invr.bodega ? 'selected' : ''}>${pmEsc(b.codigo ? b.codigo + ' · ' : '')}${pmEsc(b.nombre)}</option>`).join('')}</select></div>` +
    `<div class="col"><label>Entrega desde</label><input type="date" value="${_invr.desde}" onchange="invrCampo('desde',this.value)"></div>` +
    `<div class="col"><label>Entrega hasta</label><input type="date" value="${_invr.hasta}" onchange="invrCampo('hasta',this.value)"></div>` +
    `<div class="col"><label>Ordenar por</label><select onchange="invrCampo('orden',this.value)"><option value="codigo" ${_invr.orden === 'codigo' ? 'selected' : ''}>Código</option><option value="nombre" ${_invr.orden === 'nombre' ? 'selected' : ''}>Nombre</option></select></div>` +
    `<div class="col"><label>Mostrar</label><label style="font-weight:400"><input type="checkbox" ${_invr.soloFalta ? 'checked' : ''} onchange="invrCampo('soloFalta',this.checked)"> Solo lo que falta</label></div></div>` +
    `<div style="font-size:12px;color:var(--cream2);margin-top:6px">Pedidos por producir <b>sin OP</b> con entrega del ${pmEsc(_invr.desde)} al ${pmEsc(_invr.hasta)}: <b>${L.nPedidos}</b> pedidos · <b>${lppUd(L.totalUds)}</b> unidades. ` +
    `Disponible = saldo de la bodega hoy − lo reservado en OP abiertas. ${nFalta ? `<b style="color:var(--red)">${nFalta} materiales no alcanzan.</b>` : '<b>Todo alcanza.</b>'}</div>` +
    `<div style="margin-top:8px"><button class="btn btn-sm btn-out" onclick="ligBuscar()">🔗 Ligar automático</button> <button class="btn btn-sm btn-out" onclick="invrImprimir()">🖨 Imprimir</button></div></div>`;
  h += ligHtml();
  if (R.sinFecha) h += `<div class="card" style="color:var(--red);font-size:12px">${R.sinFecha} pedido(s) sin fecha de entrega no entran en este cálculo.</div>`;
  if (L.sinReceta.length || R.sinReceta.length) h += `<div class="card" style="color:var(--red);font-size:12px">Sin requerimiento calculado (sin receta o sin masa): ${pmEsc([...L.sinReceta.map(g => g.cod + ' ' + g.nombre), ...R.sinReceta].join(', '))}.</div>`;
  if (R.sinEnlazar.length) h += `<div class="card" style="color:var(--red);font-size:12px">Ingredientes de receta que no encuentro en el maestro de inventario (no se comparan): ${pmEsc(R.sinEnlazar.map(x => x.nombre + ' ' + lppGr(x.g)).join(', '))}.</div>`;
  h += `<div class="card"><div class="ctitle">${filas.length} materiales</div><div style="overflow-x:auto"><table class="inv-t inv-lt"><thead>${_invrCabecera()}</thead><tbody>` +
    (_invrFilasHtml(filas, false) || '<tr><td colspan="8" style="text-align:center;opacity:.6;padding:14px">No hay pedidos sin OP en ese rango</td></tr>') + '</tbody></table></div></div>';
  root.innerHTML = h;
}

function invrImprimir() {
  const R = _invr.R; if (!R) return;
  const filas = _invrOrdenadas(R.filas), b = _invById(_inv.bodegas, _invr.bodega);
  const w = window.open('', '_blank'); if (!w) { pmToast('El navegador bloqueó la ventana: permite ventanas emergentes para imprimir', 'err'); return; }
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Requerimiento vs inventario</title><style>
    body{font-family:Arial,sans-serif;font-size:12px;margin:18px;color:#111}h1{font-size:16px;margin:0 0 4px}.sub{color:#555;margin-bottom:10px}
    table{border-collapse:collapse;width:100%}th,td{padding:4px 6px;text-align:right;border-bottom:1px solid #ccc}th.l,td.l{text-align:left}th{font-size:11px;border-bottom:2px solid #333}
    .neg td{color:#a00;font-weight:700}.tb{margin-bottom:12px}.tb button{padding:7px 16px;font-size:14px}@media print{.tb{display:none}}
  </style></head><body><div class="tb"><button onclick="window.print()">🖨 Imprimir / guardar PDF</button> <button onclick="window.close()">Cerrar</button></div>
  <h1>PanMaestro — Requerimiento de materiales vs inventario</h1><div class="sub">Pedidos por producir SIN OP · entrega ${pmEsc(_invr.desde)} al ${pmEsc(_invr.hasta)} · ${R.L.nPedidos} pedidos, ${lppUd(R.L.totalUds)} unidades · Bodega ${pmEsc(b ? b.nombre : '')} · al ${pmEsc(pmHoy())}</div>
  <table><thead>${_invrCabecera()}</thead><tbody>${_invrFilasHtml(filas, true)}</tbody></table></body></html>`);
  w.document.close();
}
