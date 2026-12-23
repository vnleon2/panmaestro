// inventario.js — Inventario por bodegas · Paso 1 (maestros + transacciones manuales + existencias + kardex)
// Prefijo inv. Todo en GRAMOS. Valoración a costo estándar (ingredientes: precio_ref ÷ qty_base).
// Depende de pm_db.js, pm_core.js (pmEsc, pmToast, pmHoy, pmNombreProd), pm_picker.js, comercial.js (_corrSiguiente, _corrFmt)
// y costos_core.js (cstMoney).
//
// Maestros que se leen (nunca se duplican): ingredientes (materiales) y productos_terminados (panes y galletas).
// Tablas propias: inv_tipos_bodega, inv_bodegas, inv_docs, inv_lineas, inv_ubicaciones (todas con RLS).
//
// Ecuación por bodega:
//   materiales / otras: inicial + compras − devoluciones − consumo ± ajustes ± transferencias = final
//   terminados:         inicial + producción cerrada − ventas ± ajustes ± transferencias = final
// En este paso solo hay documentos manuales (compra, devolución, ajuste, transferencia).
// El consumo de las OP y el movimiento automático de producto terminado llegan en los pasos 2 y 3.
// Documentos: se crean, se modifican y se anulan (sin borrar, conservan su número).

const INV_ARRANQUE = '2026-12-01';
const INV_TIPOS_DOC = {
  compra:        { nombre: 'Compra',                 pref: 'CMP-', signo: 1 },
  devolucion:    { nombre: 'Devolución a proveedor', pref: 'DEV-', signo: -1 },
  ajuste:        { nombre: 'Ajuste (+/−)',           pref: 'AJU-', signo: 0 },
  transferencia: { nombre: 'Transferencia',          pref: 'TRF-', signo: 0 },
  consumo:       { nombre: 'Consumo de OP',          pref: 'CON-', signo: -1 },
  produccion:    { nombre: 'OP cerrada',             pref: 'PRD-', signo: 1 },
  venta:         { nombre: 'Pedido vendido',         pref: 'VTA-', signo: -1 },
  devventa:      { nombre: 'Devolución de venta',    pref: 'REV-', signo: 1 },
};
const INV_MANUALES = ['compra', 'devolucion', 'ajuste', 'transferencia'];
// El ajuste que genera una toma de inventario físico (origen_ref = número de la toma) no se modifica a mano: llevaría otras líneas y perdería la marca contable. Solo se anula (la toma vuelve a quedar confirmada).
const _invEsDeToma = d => /^TOM-/.test(String(d.origen_ref || ''));

let _inv = {
  cargado: false, tab: 'bod', orden: 'cod',
  tipos: [], bodegas: [], docs: [], lineas: [], ubis: [],
  ings: [], prods: [], cats: [], prodCat: {},
  f: { desde: '', hasta: '', tipo: '', bodega: '', q: '' },          // filtros de transacciones
  ex: { bodega: '', corte: '', q: '', soloSaldo: true, soloMov: true },   // existencias
  kx: { bodega: '', desde: '', hasta: '', q: '', item: '', soloMov: true },   // kardex
  cm: { desde: '', hasta: '', q: '', anul: false, vista: 'doc' },    // consulta de compras (orden cronológico)
  form: null,                                                         // documento en edición
  modo: 'full',                                                       // full = pantalla completa · pt = consulta de Ventas · prod = consulta de Producción · toma = toma de inventario físico
  auto: { movs: [] }, ptCosto: {},                                    // movimientos automáticos de producto terminado (paso 3)
};

// ── Utilidades ──────────────────────────────────────────────
const _invN = (n, d = 1) => (Number(n) || 0).toLocaleString('es-CR', { maximumFractionDigits: d });
const _invG = n => _invN(n, 1) + ' g';
// En bodegas de productos terminados la cantidad son UNIDADES (panes y galletas); en las demás, gramos.
const _invQ = (bodegaId, n) => _invEsPT(bodegaId) ? _invN(n, 2) + ' uds' : _invG(n);
const _invNorm = t => String(t == null ? '' : t).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const _invById = (arr, id) => arr.find(x => x.id === id);
function _invEstilo() {
  if (document.getElementById('inv-estilo')) return;
  const s = document.createElement('style');
  s.id = 'inv-estilo';
  s.textContent = '.inv-t{border-collapse:collapse;width:100%;font-size:12px}.inv-t th{padding:6px 8px;text-align:right;font-size:11px;white-space:nowrap;border-bottom:1px solid var(--bdr)}' +
    '.inv-t td{padding:5px 8px;text-align:right;border-bottom:1px solid var(--bdr)}.inv-t th.l,.inv-t td.l{text-align:left}.inv-neg{color:var(--red,#c0392b);font-weight:700}' +
    '.inv-anu td{opacity:.5;text-decoration:line-through}.inv-grp td{background:rgba(214,158,46,.12);font-weight:700;text-align:left}' +
    // Celular: las tablas de transacciones y de ítems (clase inv-lt) pasan a tarjetas de una columna, con campos grandes y la barra de Guardar siempre a la vista
    '@media(max-width:700px){' +
    '.inv-lt,.inv-lt tbody,.inv-lt tfoot,.inv-lt tr,.inv-lt td{display:block;width:100%}.inv-lt thead{display:none}.inv-lt td:empty{display:none}' +
    '.inv-lt tr{border:1px solid var(--border2);border-radius:10px;padding:8px 10px;margin-bottom:10px;background:var(--bg2)}' +
    '.inv-lt td{border:0;padding:4px 0;text-align:left!important;font-size:14px}' +
    '.inv-lt td[data-l]::before{content:attr(data-l);display:block;font-size:11px;opacity:.7;margin-bottom:2px}' +
    '.inv-lt td input,.inv-lt td select{width:100%!important;min-height:44px;font-size:16px;text-align:left!important}' +
    '.inv-lt .pmpk input[type=text]{min-height:44px;font-size:16px}.inv-lt td[data-l="#"]{display:none}' +
    '.inv-lt td .btn{min-height:40px;font-size:14px;margin:2px 4px 2px 0}' +
    '.inv-barra{position:sticky;bottom:0;z-index:5;display:flex;gap:8px;padding:10px 0;background:var(--bg);border-top:1px solid var(--border2)}' +
    '.inv-barra .btn{flex:1;min-height:46px;font-size:15px}' +
    '}';
  document.head.appendChild(s);
}

async function _invTodo(tabla, orden) {
  let out = [], off = 0;
  for (;;) {
    const r = await pmDB.get(tabla, {}, `*&order=${orden || 'created_at'}.asc&limit=1000&offset=${off}`);
    out = out.concat(r || []);
    if (!r || r.length < 1000) break;
    off += 1000;
  }
  return out;
}

// ── Carga ───────────────────────────────────────────────────
async function invInit(modo) {
  _invEstilo();
  modo = modo || 'full';
  if (_inv.modo !== modo) { _inv.modo = modo; _inv.tab = modo === 'full' ? 'bod' : 'ex'; _inv.form = null; }
  // Las tres pantallas (Inventarios, consulta de Ventas y consulta de Producción) comparten los mismos id internos
  // (inv-cuerpo, inv-e-b…): se vacían las otras para que getElementById encuentre siempre la pantalla activa.
  ['inv-root', 'invpt-root', 'invprod-root', 'invtoma-root', 'invreq-root'].forEach(id => { if (id !== _invRootId()) { const o = document.getElementById(id); if (o) o.innerHTML = ''; } });
  const root = document.getElementById(_invRootId());
  if (!pmDB.disponible()) { pmToast('Sin conexión Supabase', 'err'); return; }
  if (root && !_inv.cargado) root.innerHTML = '<div class="ph"><span class="ph-icon">⏳</span>Cargando…</div>';
  try {
    const [tipos, bodegas, docs, lineas, ings, prods, cats, rel, ubis, pres] = await Promise.all([
      pmDB.get('inv_tipos_bodega'), pmDB.get('inv_bodegas'), _invTodo('inv_docs'), _invTodo('inv_lineas'),
      pmDB.get('ingredientes'), pmDB.get('productos_terminados'), pmDB.get('categorias'), pmDB.get('producto_categoria'),
      pmDB.get('inv_ubicaciones').catch(() => []),   // maestro de ubicaciones (previsión, aún sin uso)
      // precios estándar de materia prima fijados por trimestre (los mismos que usa Contabilidad)
      (typeof _cajTodo === 'function' ? _cajTodo('pres_precio_mp', 'anio') : pmDB.get('pres_precio_mp')).catch(() => []),
    ]);
    _inv.ubis = ubis || [];
    _inv.pidx = (typeof pppIndexarPrecios === 'function') ? pppIndexarPrecios(pres || []) : null;
    _inv.tipos = tipos || []; _inv.bodegas = bodegas || []; _inv.docs = docs || []; _inv.lineas = lineas || [];
    _inv.ings = (ings || []).map(i => ({ id: i.id, cod: i.codigo || '', nombre: i.nombre || '', activo: i.activo !== false,
      cpg: i.qty_base > 0 && i.precio_ref > 0 ? i.precio_ref / i.qty_base : 0 }));
    _inv.prods = (prods || []).map(p => ({ id: p.id, cod: p.codigo || '', tipo: p.tipo, activo: p.activo !== false,
      peso: Number(p.peso_g) || 0, nombre: pmNombreTienePeso(p.nombre) ? (p.nombre || '') : pmNombreProd(p.nombre, p.peso_g) }));
    _inv.cats = (cats || []).sort((a, b) => (a.orden || 0) - (b.orden || 0));
    _inv.prodCat = {}; (rel || []).forEach(r => { _inv.prodCat[r.producto_id] = r.categoria_id; });
    _inv.cargado = true;
    if (typeof invCargarReservadoMat === 'function') { try { await invCargarReservadoMat(); } catch (er) { _inv.resMat = {}; console.warn('[invCargarReservadoMat]', er.message); } }
    if (typeof invCargarAuto === 'function') { try { await invCargarAuto(); } catch (ea) { console.warn('[invCargarAuto]', ea.message); pmToast('No pude calcular los movimientos automáticos de producto terminado: ' + ea.message, 'err', 6000); } }
  } catch (e) {
    console.warn('[invInit]', e.message);
    if (root) root.innerHTML = '<div class="ph">⚠️ No pude cargar el inventario: ' + pmEsc(e.message) + '</div>';
    return;
  }
  if (!_inv.ex.corte) _inv.ex.corte = pmHoy();
  if (!_inv.kx.hasta) _inv.kx.hasta = pmHoy();
  if (!_inv.kx.desde) _inv.kx.desde = INV_ARRANQUE;
  const bm = _inv.bodegas.find(b => b.activo && (modo === 'pt' ? _invTipo(b).comportamiento === 'terminados' : _invTipo(b).comportamiento !== 'terminados'));
  const bOk = id => { const b = _invById(_inv.bodegas, id); return !!b && (modo !== 'pt' || _invTipo(b).comportamiento === 'terminados'); };
  if ((!_inv.ex.bodega || !bOk(_inv.ex.bodega)) && bm) _inv.ex.bodega = bm.id;
  if ((!_inv.kx.bodega || !bOk(_inv.kx.bodega)) && bm) _inv.kx.bodega = bm.id;
  invRender();
}

function _invRootId() { return _inv.modo === 'pt' ? 'invpt-root' : _inv.modo === 'prod' ? 'invprod-root' : _inv.modo === 'toma' ? 'invtoma-root' : _inv.modo === 'req' ? 'invreq-root' : 'inv-root'; }
function invTab(t) { _inv.tab = t; _inv.form = null; invRender(); }
function _invTipo(b) { return _invById(_inv.tipos, b.tipo_id) || { comportamiento: 'otra', nombre: '?' }; }
function _invEsPT(bodegaId) { const b = _invById(_inv.bodegas, bodegaId); return !!b && _invTipo(b).comportamiento === 'terminados'; }
// La bodega de consumo (01 materiales) muestra lo reservado en OP abiertas y el disponible (se calcula al instante, sin campo en base de datos)
function _invMatRes(bodegaId) { const b = _invById(_inv.bodegas, bodegaId); return !!b && !!b.es_consumo && !_invEsPT(bodegaId); }
function _invItemsDe(bodegaId) {
  return _invEsPT(bodegaId) ? _inv.prods.map(p => ({ k: 'producto:' + p.id, ...p })) : _inv.ings.map(i => ({ k: 'ingrediente:' + i.id, ...i }));
}
// Ingredientes: se valoran al ESTÁNDAR del trimestre de `mes` (AAAA-MM), igual que Contabilidad (precio fijado en el presupuesto aprobado);
// si el trimestre no tiene precio, el último anterior y, si tampoco, el del maestro. El precio vivo del maestro no mueve el estándar:
// sus cambios aparecen como variación de precio en las compras.
function _invNombreItem(tipo, id, mes) {
  const it = tipo === 'producto' ? _invById(_inv.prods, id) : _invById(_inv.ings, id);
  const stdIng = i => (mes && _inv.pidx && typeof pppBuscarPrecio === 'function') ? (pppBuscarPrecio(_inv.pidx, i.nombre, String(mes).slice(0, 7), i.cpg || 0).cpg || 0) : (i.cpg || 0);
  return it ? { cod: it.cod, nombre: it.nombre, cpg: tipo === 'producto' ? ((_inv.ptCosto || {})[id] || 0) : stdIng(it) } : { cod: '', nombre: '(maestro sin ese ítem)', cpg: 0 };
}

// ── Movimientos (puro): todo documento no anulado ───────────
function _invMovs() {
  const docs = {}; _inv.docs.forEach(d => { docs[d.id] = d; });
  const out = [];
  _inv.lineas.forEach(l => {
    const d = docs[l.doc_id];
    if (!d || d.anulado || d.fecha < INV_ARRANQUE) return;
    const g = Number(l.cantidad_g) || 0;
    const base = { fecha: d.fecha, num: d.numero, doc: d.tipo, itemTipo: l.item_tipo, item: l.item_id, key: l.item_tipo + ':' + l.item_id };
    if (d.tipo === 'transferencia') {
      out.push({ ...base, bodega: d.bodega_id, mov: 'transf', g: -g, nota: '→ ' + _invNomBod(d.bodega_destino_id) });
      out.push({ ...base, bodega: d.bodega_destino_id, mov: 'transf', g: g, nota: '← ' + _invNomBod(d.bodega_id) });
    } else if (d.tipo === 'ajuste') {
      out.push({ ...base, bodega: d.bodega_id, mov: 'ajuste', g, nota: d.concepto || '' });
    } else {
      const s = INV_TIPOS_DOC[d.tipo] ? INV_TIPOS_DOC[d.tipo].signo : 0;
      out.push({ ...base, bodega: d.bodega_id, mov: d.tipo, g: s * g, nota: d.proveedor || d.origen_ref || '' });
    }
  });
  return out.concat(_inv.auto.movs || []);
}
function _invNomBod(id) { const b = _invById(_inv.bodegas, id); return b ? b.codigo + ' ' + b.nombre : '?'; }
function _invSaldoBodega(bodegaId) { return _invMovs().filter(m => m.bodega === bodegaId).reduce((a, m) => a + m.g, 0); }

// ── Render general ──────────────────────────────────────────
function invRender() {
  const root = document.getElementById(_invRootId());
  if (!root) return;
  // Toma de inventario físico (inventario_toma.js): su propia pantalla, sin pestañas de Inventarios
  if (_inv.modo === 'req') return;   // la pantalla Requerimiento vs inventario se pinta sola (inventario_req.js)
  if (_inv.modo === 'toma') { if (typeof _invtLeerCab === 'function') _invtLeerCab(); if (typeof invtRender === 'function') invtRender(); return; }
  const pill = (t, txt) => `<button class="pill ${_inv.tab === t ? 'on' : ''}" onclick="invTab('${t}')">${txt}</button>`;
  const pills = _inv.modo === 'full' ? pill('bod', '🏬 Bodegas') + pill('trx', '🧾 Transacciones') + pill('cmp', '🛒 Compras') + pill('ex', '📦 Existencias') + pill('kx', '📒 Kardex') + pill('ubi', '📍 Ubicaciones') :
    _inv.modo === 'prod' ? pill('ex', '📦 Existencias') + pill('kx', '📒 Kardex') : '';
  root.innerHTML = (pills ? `<div class="pills">${pills}</div>` : '') +
    `<div id="inv-cuerpo"></div>`;
  const c = root.querySelector('#inv-cuerpo');
  if (_inv.tab === 'bod') c.innerHTML = _invHtmlBodegas();
  else if (_inv.tab === 'trx') c.innerHTML = _inv.form ? _invHtmlForm() : _invHtmlTrx();
  else if (_inv.tab === 'cmp') c.innerHTML = _invHtmlCmp();
  else if (_inv.tab === 'ubi') c.innerHTML = _invHtmlUbi();
  else if (_inv.tab === 'ex') c.innerHTML = _invHtmlEx();
  else c.innerHTML = _invHtmlKx();
  if (_inv.tab === 'trx' && _inv.form) _invPintarLineas();
}
const _invSel = (id, opts, val, on) => `<select id="${id}" onchange="${on}">${opts.map(o => `<option value="${pmEsc(o.v)}" ${String(o.v) === String(val) ? 'selected' : ''}>${pmEsc(o.t)}</option>`).join('')}</select>`;
const _invOrdenBtns = () => `<div class="col"><label>Ordenar por</label><div><button class="btn btn-sm ${_inv.orden === 'cod' ? 'btn-gold' : 'btn-out'}" onclick="invOrden('cod')">Código</button> <button class="btn btn-sm ${_inv.orden === 'nom' ? 'btn-gold' : 'btn-out'}" onclick="invOrden('nom')">Nombre</button></div></div>`;
function invOrden(o) { _inv.orden = o; invRender(); }
const _invCmp = (a, b) => _inv.orden === 'nom' ? _invNorm(a.nombre).localeCompare(_invNorm(b.nombre), 'es') : String(a.cod).localeCompare(String(b.cod), 'es', { numeric: true });

// ── Bodegas y tipos ─────────────────────────────────────────
function _invHtmlBodegas() {
  const th = 'class="l"';
  let h = `<div class="card"><div class="ctitle">Bodegas</div><div style="overflow-x:auto"><table class="inv-t"><thead><tr><th ${th}>Código</th><th ${th}>Nombre</th><th ${th}>Tipo</th><th>Existencia total</th><th>Estado</th><th></th></tr></thead><tbody>`;
  [..._inv.bodegas].sort((a, b) => a.codigo.localeCompare(b.codigo, 'es', { numeric: true })).forEach(b => {
    const t = _invTipo(b);
    const sal = _invSaldoBodega(b.id);
    h += `<tr class="${b.activo ? '' : 'inv-anu'}"><td class="l">${pmEsc(b.codigo)}</td><td class="l">${pmEsc(b.nombre)}${b.es_consumo ? ' <span title="Las OP descargan de aquí">⚙️ consumo de OP</span>' : ''}</td><td class="l">${pmEsc(t.nombre)}</td>` +
      `<td>${_invQ(b.id, sal)}</td><td>${b.activo ? 'Activa' : 'Inactiva'}</td><td>` +
      `<button class="btn btn-sm btn-out" onclick="invBodEditar('${b.id}')">Editar</button> ` +
      `<button class="btn btn-sm btn-out" onclick="invBodActivar('${b.id}')">${b.activo ? 'Desactivar' : 'Activar'}</button></td></tr>`;
  });
  h += '</tbody></table></div></div>';
  const ed = _inv.bodEd;
  const tiposAct = _inv.tipos.filter(t => t.activo);
  h += `<div class="card"><div class="ctitle">${ed && ed.id ? 'Editar bodega' : 'Nueva bodega'}</div><div class="row">` +
    `<div class="col"><label>Código</label><input type="text" id="inv-b-cod" value="${pmEsc(ed ? ed.codigo : '')}" ${ed && ed.id ? 'disabled' : ''} placeholder="03"></div>` +
    `<div class="col" style="flex:2"><label>Nombre</label><input type="text" id="inv-b-nom" value="${pmEsc(ed ? ed.nombre : '')}"></div>` +
    `<div class="col"><label>Tipo de bodega</label>${_invSel('inv-b-tipo', tiposAct.map(t => ({ v: t.id, t: t.nombre })), ed ? ed.tipo_id : (tiposAct[0] || {}).id, '')}</div>` +
    `<div class="col"><label>Consumo de OP</label><label style="font-weight:400"><input type="checkbox" id="inv-b-cons" ${ed && ed.es_consumo ? 'checked' : ''}> Es la bodega de consumo</label></div></div>` +
    `<div style="margin-top:8px"><button class="btn btn-gold" onclick="invBodGuardar()">${ed && ed.id ? 'Guardar cambios' : 'Crear bodega'}</button> ${ed ? '<button class="btn btn-out" onclick="_inv.bodEd=null;invRender()">Cancelar</button>' : ''}</div>` +
    `<div style="font-size:11px;color:var(--cream2);margin-top:6px">Las bodegas no se borran: se desactivan y conservan su historial. Solo puede haber una bodega de consumo (las OP descargan de ella en el paso 2); debe ser de un tipo «Materiales productivos».</div></div>`;
  h += `<div class="card"><div class="ctitle">Tipos de bodega</div><div style="overflow-x:auto"><table class="inv-t"><thead><tr><th class="l">Código</th><th class="l">Nombre</th><th class="l">Cómo se mueve</th><th>Estado</th><th></th></tr></thead><tbody>`;
  const comp = { materiales: 'Compras, devoluciones, consumo de OP, ajustes y transferencias', terminados: 'Automática: OP cerradas − pedidos vendidos (+ ajustes y transferencias)', otra: 'Solo transacciones con concepto y transferencias' };
  _inv.tipos.forEach(t => {
    h += `<tr class="${t.activo ? '' : 'inv-anu'}"><td class="l">${pmEsc(t.codigo)}</td><td class="l">${pmEsc(t.nombre)}</td><td class="l">${pmEsc(comp[t.comportamiento])}</td><td>${t.activo ? 'Activo' : 'Inactivo'}</td>` +
      `<td><button class="btn btn-sm btn-out" onclick="invTipoActivar('${t.id}')">${t.activo ? 'Desactivar' : 'Activar'}</button></td></tr>`;
  });
  h += `</tbody></table></div><div class="row" style="margin-top:10px"><div class="col"><label>Código</label><input type="text" id="inv-t-cod" placeholder="SU2"></div><div class="col" style="flex:2"><label>Nombre del tipo</label><input type="text" id="inv-t-nom"></div>` +
    `<div class="col"><label>Se mueve como</label>${_invSel('inv-t-comp', [{ v: 'otra', t: 'Otra (transacciones)' }, { v: 'materiales', t: 'Materiales productivos' }], 'otra', '')}</div></div>` +
    `<div style="margin-top:8px"><button class="btn btn-gold" onclick="invTipoCrear()">Crear tipo</button></div></div>`;
  return h;
}
function invBodEditar(id) { _inv.bodEd = Object.assign({}, _invById(_inv.bodegas, id)); invRender(); }
async function invBodGuardar() {
  const cod = document.getElementById('inv-b-cod').value.trim(), nom = document.getElementById('inv-b-nom').value.trim();
  const tipo = document.getElementById('inv-b-tipo').value, cons = document.getElementById('inv-b-cons').checked;
  const ed = _inv.bodEd;
  if (!cod || !nom || !tipo) { pmToast('Falta código, nombre o tipo', 'err'); return; }
  if (!(ed && ed.id) && _inv.bodegas.some(b => b.codigo === cod)) { pmToast('Ya existe una bodega con ese código', 'err'); return; }
  const t = _invById(_inv.tipos, tipo);
  if (cons && t.comportamiento !== 'materiales') { pmToast('La bodega de consumo debe ser de tipo «Materiales productivos»', 'err'); return; }
  if (ed && ed.id) {
    const bOrig = _invById(_inv.bodegas, ed.id);
    const hayMov = _inv.docs.some(d => d.bodega_id === ed.id || d.bodega_destino_id === ed.id);
    if (hayMov && bOrig.tipo_id !== tipo) { pmToast('No se puede cambiar el tipo de una bodega con movimientos', 'err'); return; }
  }
  try {
    if (cons) await pmDB.updateWhere('inv_bodegas', { es_consumo: true }, { es_consumo: false });
    if (ed && ed.id) await pmDB.update('inv_bodegas', ed.id, { nombre: nom, tipo_id: tipo, es_consumo: cons, updated_at: new Date().toISOString() });
    else await pmDB.insert('inv_bodegas', { codigo: cod, nombre: nom, tipo_id: tipo, es_consumo: cons }, false);
    _inv.bodEd = null; pmToast('Bodega guardada'); await invInit();
  } catch (e) { pmToast('No se guardó: ' + e.message, 'err'); }
}
async function invBodActivar(id) {
  const b = _invById(_inv.bodegas, id);
  if (b.activo) {
    const sal = _invSaldoBodega(id);
    if (b.es_consumo) { pmToast('Es la bodega de consumo: designá otra antes de desactivarla', 'err'); return; }
    if (Math.abs(sal) > 0.0001 && !confirm(`La bodega ${b.codigo} todavía tiene ${_invQ(id, sal)} de existencia. ¿Desactivarla igual?`)) return;
  }
  try { await pmDB.update('inv_bodegas', id, { activo: !b.activo, updated_at: new Date().toISOString() }); await invInit(); }
  catch (e) { pmToast('No se guardó: ' + e.message, 'err'); }
}
async function invTipoCrear() {
  const cod = document.getElementById('inv-t-cod').value.trim().toUpperCase(), nom = document.getElementById('inv-t-nom').value.trim();
  const comp = document.getElementById('inv-t-comp').value;
  if (!cod || !nom) { pmToast('Falta código o nombre', 'err'); return; }
  if (_inv.tipos.some(t => t.codigo === cod)) { pmToast('Ya existe ese código de tipo', 'err'); return; }
  try { await pmDB.insert('inv_tipos_bodega', { codigo: cod, nombre: nom, comportamiento: comp }, false); pmToast('Tipo creado'); await invInit(); }
  catch (e) { pmToast('No se guardó: ' + e.message, 'err'); }
}
async function invTipoActivar(id) {
  const t = _invById(_inv.tipos, id);
  if (t.activo && _inv.bodegas.some(b => b.activo && b.tipo_id === id)) { pmToast('Hay bodegas activas de este tipo', 'err'); return; }
  try { await pmDB.update('inv_tipos_bodega', id, { activo: !t.activo }); await invInit(); }
  catch (e) { pmToast('No se guardó: ' + e.message, 'err'); }
}

// ── Ubicaciones (previsión): pasillo · rack · piso · nicho ───
// Hoy nada se ubica: todo está en «00000» (sin ubicación). El maestro queda listo para cuando se use;
// inv_lineas.ubicacion_id (vacío = 00000) permitirá ubicar cada ítem en cualquier lado.
function _invHtmlUbi() {
  let h = `<div class="card"><div class="ctitle">📍 Ubicaciones</div><div style="font-size:12px;color:var(--cream2);margin-bottom:8px">Por previsión: hoy no se usan, todo el inventario está en la ubicación por defecto <b>00000</b>. Más adelante cada ítem podrá ubicarse por pasillo · rack · piso · nicho.</div>` +
    `<div style="overflow-x:auto"><table class="inv-t"><thead><tr><th class="l">Código</th><th>Pasillo</th><th>Rack</th><th>Piso</th><th>Nicho</th><th class="l">Descripción</th><th>Estado</th><th></th></tr></thead><tbody>`;
  [..._inv.ubis].sort((a, b) => String(a.codigo).localeCompare(String(b.codigo), 'es', { numeric: true })).forEach(u => {
    h += `<tr class="${u.activo ? '' : 'inv-anu'}"><td class="l">${pmEsc(u.codigo)}</td><td>${pmEsc(u.pasillo) || '—'}</td><td>${pmEsc(u.rack) || '—'}</td><td>${pmEsc(u.piso) || '—'}</td><td>${pmEsc(u.nicho) || '—'}</td><td class="l">${pmEsc(u.descripcion)}</td><td>${u.activo ? 'Activa' : 'Inactiva'}</td>` +
      `<td>${u.codigo === '00000' ? '' : `<button class="btn btn-sm btn-out" onclick="invUbiActivar('${u.id}')">${u.activo ? 'Desactivar' : 'Activar'}</button>`}</td></tr>`;
  });
  h += `</tbody></table></div><div class="row" style="margin-top:10px"><div class="col"><label>Pasillo</label><input type="text" id="inv-u-pas" placeholder="A"></div><div class="col"><label>Rack</label><input type="text" id="inv-u-rack" placeholder="01"></div>` +
    `<div class="col"><label>Piso</label><input type="text" id="inv-u-piso" placeholder="2"></div><div class="col"><label>Nicho</label><input type="text" id="inv-u-nicho" placeholder="03"></div>` +
    `<div class="col" style="flex:2"><label>Descripción (opcional)</label><input type="text" id="inv-u-desc"></div></div>` +
    `<div style="margin-top:8px"><button class="btn btn-gold" onclick="invUbiCrear()">Crear ubicación</button></div></div>`;
  return h;
}
async function invUbiCrear() {
  const v = id => (document.getElementById(id).value || '').trim();
  const pasillo = v('inv-u-pas'), rack = v('inv-u-rack'), piso = v('inv-u-piso'), nicho = v('inv-u-nicho');
  if (!pasillo && !rack && !piso && !nicho) { pmToast('Indicá al menos pasillo, rack, piso o nicho', 'err'); return; }
  const codigo = [pasillo, rack, piso, nicho].map(x => x || '0').join('-').toUpperCase();
  if (_inv.ubis.some(u => u.codigo === codigo)) { pmToast('Ya existe la ubicación ' + codigo, 'err'); return; }
  try { await pmDB.insert('inv_ubicaciones', { codigo, pasillo, rack, piso, nicho, descripcion: v('inv-u-desc') }, false); pmToast('Ubicación ' + codigo + ' creada'); await invInit(); }
  catch (e) { pmToast('No se guardó: ' + e.message, 'err'); }
}
async function invUbiActivar(id) {
  const u = _invById(_inv.ubis, id); if (!u) return;
  try { await pmDB.update('inv_ubicaciones', id, { activo: !u.activo }); await invInit(); }
  catch (e) { pmToast('No se guardó: ' + e.message, 'err'); }
}

// ── Transacciones: lista ────────────────────────────────────
// true mientras el año de un filtro de fecha todavía se está tecleando
const _invFechaAMedias = (k, v) => ['desde', 'hasta', 'corte'].includes(k) && !!v && String(v) < '2000';
function invFiltro(k, v) { if (_invFechaAMedias(k, v)) return; _inv.f[k] = v; invRender(); }
function _invHtmlTrx() {
  const f = _inv.f;
  const bodOpts = [{ v: '', t: 'Todas' }].concat(_inv.bodegas.map(b => ({ v: b.id, t: b.codigo + ' ' + b.nombre })));
  const tipoOpts = [{ v: '', t: 'Todos' }].concat(Object.keys(INV_TIPOS_DOC).map(k => ({ v: k, t: INV_TIPOS_DOC[k].nombre })));
  const q = _invNorm(f.q);
  const docs = _inv.docs.filter(d => (!f.desde || d.fecha >= f.desde) && (!f.hasta || d.fecha <= f.hasta) && (!f.tipo || d.tipo === f.tipo) &&
    (!f.bodega || d.bodega_id === f.bodega || d.bodega_destino_id === f.bodega) &&
    (!q || _invNorm([d.numero, d.proveedor, d.factura, d.orden_compra, d.concepto, d.notas].join(' ')).includes(q)))
    .sort((a, b) => b.fecha.localeCompare(a.fecha) || b.numero.localeCompare(a.numero));
  let h = `<div class="card"><div class="ctitle">Buscar transacciones</div><div class="row">` +
    `<div class="col"><label>Desde</label><input type="date" value="${f.desde}" onchange="invFiltro('desde',this.value)"></div>` +
    `<div class="col"><label>Hasta</label><input type="date" value="${f.hasta}" onchange="invFiltro('hasta',this.value)"></div>` +
    `<div class="col"><label>Tipo</label>${_invSel('inv-f-tipo', tipoOpts, f.tipo, "invFiltro('tipo',this.value)")}</div>` +
    `<div class="col"><label>Bodega</label>${_invSel('inv-f-bod', bodOpts, f.bodega, "invFiltro('bodega',this.value)")}</div>` +
    `<div class="col"><label>Buscar</label><input type="text" id="inv-f-q" value="${pmEsc(f.q)}" placeholder="Número, proveedor, factura, concepto…" onchange="invFiltro('q',this.value)"></div></div>` +
    `<div style="margin-top:8px"><button class="btn btn-gold" onclick="invNuevo('compra')">+ Compra</button> <button class="btn btn-out" onclick="invNuevo('devolucion')">+ Devolución</button> <button class="btn btn-out" onclick="invNuevo('ajuste')">+ Ajuste</button> <button class="btn btn-out" onclick="invNuevo('transferencia')">+ Transferencia</button></div></div>`;
  h += `<div class="card"><div class="ctitle">${docs.length} transacciones</div><div style="overflow-x:auto"><table class="inv-t inv-lt"><thead><tr><th class="l">Número</th><th class="l">Fecha</th><th class="l">Tipo</th><th class="l">Bodega</th><th class="l">Detalle</th><th>Ítems</th><th class="l">Estado</th><th></th></tr></thead><tbody>`;
  if (!docs.length) h += '<tr><td colspan="8" style="text-align:center;opacity:.6;padding:14px">No hay transacciones con ese filtro</td></tr>';
  docs.forEach(d => {
    const ls = _inv.lineas.filter(l => l.doc_id === d.id);
    const det = [d.proveedor, d.factura ? 'Fact. ' + d.factura : '', d.orden_compra ? 'OC ' + d.orden_compra : '', d.concepto].filter(Boolean).join(' · ');
    const manual = INV_MANUALES.includes(d.tipo), edita = manual && !_invEsDeToma(d);
    h += `<tr class="${d.anulado ? 'inv-anu' : ''}"><td class="l" data-l="Número">${pmEsc(d.numero)}</td><td class="l" data-l="Fecha">${pmEsc(d.fecha)}</td><td class="l" data-l="Tipo">${pmEsc((INV_TIPOS_DOC[d.tipo] || {}).nombre || d.tipo)}</td>` +
      `<td class="l" data-l="Bodega">${pmEsc(_invNomBod(d.bodega_id))}${d.bodega_destino_id ? ' → ' + pmEsc(_invNomBod(d.bodega_destino_id)) : ''}</td><td class="l" data-l="Detalle">${pmEsc(det)}</td><td data-l="Ítems">${ls.length}</td>` +
      `<td class="l" data-l="Estado">${d.anulado ? 'Anulada' + (d.anulado_motivo ? ' · ' + pmEsc(d.anulado_motivo) : '') : 'Vigente'}</td><td>` +
      `<button class="btn btn-sm btn-out" onclick="invAbrir('${d.id}')">${edita && !d.anulado ? 'Ver / modificar' : 'Ver'}</button>` +
      `${manual && !d.anulado ? ` <button class="btn btn-sm btn-out" onclick="invAnular('${d.id}')">Anular</button>` : ''}</td></tr>`;
  });
  return h + '</tbody></table></div></div>';
}


// ── Consulta de compras: listado en orden cronológico estricto ─────────────
// Orden: fecha de la compra, luego hora en que se grabó, luego número. Se ve primero en pantalla; Imprimir es un botón aparte.
function invCm(k, v) { if (_invFechaAMedias(k, v)) return; _inv.cm[k] = v; invRender(); }
const _invMon = n => '₡' + _invN(n, 0);
function _invHoraDoc(d) {
  if (!d.created_at) return '';
  try { return new Date(d.created_at).toLocaleTimeString('es-CR', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'America/Costa_Rica' }); } catch (e) { return ''; }
}
function _invCmDatos() {
  const c = _inv.cm, q = _invNorm(c.q), nomIng = {};
  _inv.ings.forEach(i => { nomIng[i.id] = i.nombre; });
  const lsPor = {}; _inv.lineas.forEach(l => { (lsPor[l.doc_id] = lsPor[l.doc_id] || []).push(l); });
  const f10 = d => String(d.fecha).slice(0, 10);
  const docs = _inv.docs.filter(d => d.tipo === 'compra' && (c.anul || !d.anulado) && (!c.desde || f10(d) >= c.desde) && (!c.hasta || f10(d) <= c.hasta) &&
    (!q || _invNorm([d.numero, d.proveedor, d.factura, d.concepto, d.notas].join(' ') + ' ' + (lsPor[d.id] || []).map(l => nomIng[l.item_id] || '').join(' ')).includes(q)))
    .sort((a, b) => f10(a).localeCompare(f10(b)) || String(a.created_at || '').localeCompare(String(b.created_at || '')) || String(a.numero).localeCompare(String(b.numero)));
  return { docs, lsPor, nomIng, f10 };
}
function _invCmTabla(imprimir) {
  const c = _inv.cm, { docs, lsPor, nomIng, f10 } = _invCmDatos();
  const tot = d => (lsPor[d.id] || []).reduce((a, l) => a + (Number(l.costo_real_total) || 0), 0);
  const acc = imprimir ? '' : ' inv-lt';
  const btnVer = d => imprimir ? '' : `<td><button class="btn btn-sm btn-out" onclick="invAbrir('${d.id}')">Ver / modificar</button></td>`;
  let h = '', acum = 0, n = 0;
  if (c.vista === 'item') {
    h = `<table class="inv-t${acc}"><thead><tr><th>#</th><th class="l">Fecha</th><th class="l">Hora</th><th class="l">Número</th><th class="l">Proveedor</th><th class="l">Ingrediente</th><th>Cantidad (g)</th><th>Monto (₡)</th><th>₡ por g</th>${imprimir ? '' : '<th></th>'}</tr></thead><tbody>`;
    docs.forEach(d => {
      const ls = (lsPor[d.id] || []).slice().sort((a, b) => _invNorm(nomIng[a.item_id] || '').localeCompare(_invNorm(nomIng[b.item_id] || ''), 'es'));
      ls.forEach(l => {
        const g = Math.abs(Number(l.cantidad_g)) || 0, m = Number(l.costo_real_total) || 0;
        if (!d.anulado) { acum += m; } n++;
        h += `<tr class="${d.anulado ? 'inv-anu' : ''}"><td data-l="#">${n}</td><td class="l" data-l="Fecha">${pmEsc(f10(d))}</td><td class="l" data-l="Hora">${pmEsc(_invHoraDoc(d))}</td><td class="l" data-l="Número">${pmEsc(d.numero)}${d.anulado ? ' (anulada)' : ''}</td>` +
          `<td class="l" data-l="Proveedor">${pmEsc(d.proveedor || '')}</td><td class="l" data-l="Ingrediente">${pmEsc(nomIng[l.item_id] || '?')}</td><td data-l="Cantidad (g)">${_invN(g, 1)}</td><td data-l="Monto (₡)">${m ? _invN(m, 0) : '—'}</td><td data-l="₡ por g">${g > 0 && m ? _invN(m / g, 2) : '—'}</td>${imprimir ? '' : (l === ls[0] ? btnVer(d) : '<td></td>')}</tr>`;
      });
    });
    h += `</tbody><tfoot><tr><td class="l" colspan="7"><b>Total pagado (sin anuladas)</b></td><td><b>${_invN(acum, 0)}</b></td><td colspan="${imprimir ? 1 : 2}"></td></tr></tfoot></table>`;
  } else {
    h = `<table class="inv-t${acc}"><thead><tr><th>#</th><th class="l">Fecha</th><th class="l">Hora</th><th class="l">Número</th><th class="l">Proveedor</th><th class="l">Factura</th><th class="l">Concepto</th><th>Ítems</th><th>Total pagado (₡)</th><th>Acumulado (₡)</th>${imprimir ? '' : '<th></th>'}</tr></thead><tbody>`;
    docs.forEach(d => {
      const t = tot(d); if (!d.anulado) acum += t; n++;
      h += `<tr class="${d.anulado ? 'inv-anu' : ''}"><td data-l="#">${n}</td><td class="l" data-l="Fecha">${pmEsc(f10(d))}</td><td class="l" data-l="Hora">${pmEsc(_invHoraDoc(d))}</td><td class="l" data-l="Número">${pmEsc(d.numero)}${d.anulado ? ' (anulada)' : ''}</td>` +
        `<td class="l" data-l="Proveedor">${pmEsc(d.proveedor || '')}</td><td class="l" data-l="Factura">${pmEsc(d.factura || '')}</td><td class="l" data-l="Concepto">${pmEsc(d.concepto || '')}</td><td data-l="Ítems">${(lsPor[d.id] || []).length}</td>` +
        `<td data-l="Total pagado (₡)">${t ? _invN(t, 0) : '—'}</td><td data-l="Acumulado (₡)">${_invN(acum, 0)}</td>${btnVer(d)}</tr>`;
    });
    h += `</tbody><tfoot><tr><td class="l" colspan="8"><b>Total pagado (sin anuladas)</b></td><td><b>${_invN(acum, 0)}</b></td><td colspan="${imprimir ? 1 : 2}"></td></tr></tfoot></table>`;
  }
  if (!n) h = '<div style="text-align:center;opacity:.6;padding:14px">No hay compras con ese filtro</div>';
  return { html: h, n, total: acum };
}
function _invHtmlCmp() {
  const c = _inv.cm, r = _invCmTabla(false);
  return `<div class="card"><div class="ctitle">Compras · orden cronológico</div><div class="row">` +
    `<div class="col"><label>Desde</label><input type="date" value="${c.desde}" onchange="invCm('desde',this.value)"></div>` +
    `<div class="col"><label>Hasta</label><input type="date" value="${c.hasta}" onchange="invCm('hasta',this.value)"></div>` +
    `<div class="col"><label>Buscar</label><input type="text" value="${pmEsc(c.q)}" placeholder="Proveedor, número, factura, ingrediente…" onchange="invCm('q',this.value)"></div></div>` +
    `<div style="margin-top:8px"><button class="btn btn-sm ${c.vista === 'doc' ? 'btn-gold' : 'btn-out'}" onclick="invCm('vista','doc')">Por compra</button> <button class="btn btn-sm ${c.vista === 'item' ? 'btn-gold' : 'btn-out'}" onclick="invCm('vista','item')">Por ingrediente</button> ` +
    `<span style="display:inline-flex;gap:6px;align-items:center;margin:0 8px;font-size:13px;white-space:nowrap"><input type="checkbox" id="inv-cm-anul" style="width:auto;min-height:0" ${c.anul ? 'checked' : ''} onchange="invCm('anul',this.checked)"><span onclick="document.getElementById('inv-cm-anul').click()">Mostrar anuladas</span></span> ` +
    `<button class="btn btn-sm btn-out" onclick="invCmImprimir()">🖨 Imprimir</button></div></div>` +
    `<div class="card"><div class="ctitle">${r.n} ${c.vista === 'item' ? 'líneas' : 'compras'} · total pagado ${_invMon(r.total)}</div><div style="overflow-x:auto">${r.html}</div></div>`;
}
// Imprimir es opcional: abre el listado en una ventana con el botón 🖨 (no lanza la impresora sola)
function invCmImprimir() {
  const c = _inv.cm, r = _invCmTabla(true), rango = (c.desde || c.hasta) ? `${c.desde || 'inicio'} a ${c.hasta || 'hoy'}` : 'todas las fechas';
  const w = window.open('', '_blank'); if (!w) { pmToast('El navegador bloqueó la ventana: permite ventanas emergentes para imprimir', 'err'); return; }
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Compras en orden cronológico</title><style>
    body{font-family:Arial,sans-serif;font-size:12px;margin:18px;color:#111}h1{font-size:16px;margin:0 0 4px}.sub{color:#555;margin-bottom:10px}
    table{border-collapse:collapse;width:100%}th,td{padding:4px 6px;text-align:right;border-bottom:1px solid #ccc}th.l,td.l{text-align:left}th{font-size:11px;border-bottom:2px solid #333}
    .inv-anu td{opacity:.5;text-decoration:line-through}.tb{margin-bottom:12px}.tb button{padding:7px 16px;font-size:14px}@media print{.tb{display:none}}
  </style></head><body><div class="tb"><button onclick="window.print()">🖨 Imprimir / guardar PDF</button> <button onclick="window.close()">Cerrar</button></div>
  <h1>PanMaestro — Compras en orden cronológico (${c.vista === 'item' ? 'por ingrediente' : 'por compra'})</h1><div class="sub">${pmEsc(rango)} · ${r.n} ${c.vista === 'item' ? 'líneas' : 'compras'} · total pagado ${_invMon(r.total)}</div>${r.html}</body></html>`);
  w.document.close();
}

// ── Transacciones: formulario ───────────────────────────────
function invNuevo(tipo) {
  const b = _inv.bodegas.find(x => x.activo && (tipo === 'ajuste' || tipo === 'transferencia' ? true : _invTipo(x).comportamiento !== 'terminados'));
  _inv.form = { id: null, tipo, fecha: pmHoy() < INV_ARRANQUE ? INV_ARRANQUE : pmHoy(), bodega_id: b ? b.id : '', bodega_destino_id: '', proveedor: '', factura: '', orden_compra: '', concepto: '', notas: '',
    lineas: [{ item_id: '', g: '', sign: 1, costo: '' }], solo: false };
  invRender();
}
function invAbrir(id) {
  const d = _invById(_inv.docs, id);
  const ls = _inv.lineas.filter(l => l.doc_id === id);
  const manual = INV_MANUALES.includes(d.tipo) && !d.anulado && !_invEsDeToma(d);
  _inv.form = Object.assign({}, d, { solo: !manual, lineas: ls.map(l => ({ item_id: l.item_id, g: Math.abs(Number(l.cantidad_g)), sign: Number(l.cantidad_g) < 0 ? -1 : 1, costo: l.costo_real_total == null ? '' : l.costo_real_total, tipo: l.item_tipo, apr: l.cant_aprobada_g })) });
  _inv.tab = 'trx'; invRender();
}
function _invHtmlForm() {
  const f = _inv.form, T = INV_TIPOS_DOC[f.tipo] || { nombre: f.tipo };
  const dis = f.solo ? 'disabled' : '';
  const bods = _inv.bodegas.filter(b => b.activo || b.id === f.bodega_id || b.id === f.bodega_destino_id);
  const bodOk = f.tipo === 'compra' || f.tipo === 'devolucion' ? bods.filter(b => _invTipo(b).comportamiento !== 'terminados') : bods;
  const bo = [{ v: '', t: '— Elegí —' }].concat(bodOk.map(b => ({ v: b.id, t: b.codigo + ' ' + b.nombre })));
  const bd = [{ v: '', t: '— Elegí —' }].concat(bods.filter(b => b.id !== f.bodega_id).map(b => ({ v: b.id, t: b.codigo + ' ' + b.nombre })));
  let h = `<div class="card"><div class="ctitle">${f.id ? pmEsc(f.numero) + ' · ' : 'Nueva '}${pmEsc(T.nombre)}${f.anulado ? ' (ANULADA)' : ''}</div><div class="row">` +
    `<div class="col"><label>Fecha</label><input type="date" id="inv-d-fecha" value="${f.fecha}" min="${INV_ARRANQUE}" ${dis}></div>` +
    `<div class="col"><label>${f.tipo === 'transferencia' ? 'Bodega de origen' : 'Bodega'}</label><select id="inv-d-bod" onchange="invFormBodega(this.value)" ${dis}>${bo.map(o => `<option value="${o.v}" ${o.v === f.bodega_id ? 'selected' : ''}>${pmEsc(o.t)}</option>`).join('')}</select></div>` +
    (f.tipo === 'transferencia' ? `<div class="col"><label>Bodega de destino</label><select id="inv-d-dest" onchange="invFormDest(this.value)" ${dis}>${bd.map(o => `<option value="${o.v}" ${o.v === f.bodega_destino_id ? 'selected' : ''}>${pmEsc(o.t)}</option>`).join('')}</select></div>` : '') +
    `</div>`;
  if (f.tipo === 'compra' || f.tipo === 'devolucion') {
    h += `<div class="row"><div class="col"><label>Proveedor</label><input type="text" id="inv-d-prov" value="${pmEsc(f.proveedor)}" ${dis}></div>` +
      `<div class="col"><label>Factura</label><input type="text" id="inv-d-fac" value="${pmEsc(f.factura)}" ${dis}></div>` +
      `<div class="col"><label>Orden de compra</label><input type="text" id="inv-d-oc" value="${pmEsc(f.orden_compra)}" placeholder="(módulo futuro)" ${dis}></div></div>`;
  }
  h += `<div class="row"><div class="col" style="flex:2"><label>Concepto${f.tipo === 'ajuste' ? ' (obligatorio)' : ''}</label><input type="text" id="inv-d-conc" value="${pmEsc(f.concepto)}" ${dis}></div>` +
    `<div class="col" style="flex:2"><label>Notas</label><input type="text" id="inv-d-notas" value="${pmEsc(f.notas)}" ${dis}></div></div></div>`;
  h += `<div class="card"><div class="ctitle">Ítems (en ${_invEsPT(f.bodega_id) ? 'unidades' : 'gramos'})</div><div id="inv-d-lineas"></div>` +
    (f.solo ? '' : `<button class="btn btn-sm btn-out" onclick="invFormAgregar()">+ Agregar ítem</button>`) + `</div>`;
  h += `<div class="inv-barra" style="margin:6px 0 14px">${f.solo ? '' : '<button class="btn btn-gold" onclick="invGuardar()">Guardar</button> '}<button class="btn btn-out" onclick="_inv.form=null;invRender()">${f.solo ? 'Volver' : 'Cancelar'}</button></div>`;
  return h;
}
function _invLeerCabecera() {
  const f = _inv.form, g = id => { const e = document.getElementById(id); return e ? e.value : null; };
  if (f.solo) return;
  const v = { fecha: g('inv-d-fecha'), proveedor: g('inv-d-prov'), factura: g('inv-d-fac'), orden_compra: g('inv-d-oc'), concepto: g('inv-d-conc'), notas: g('inv-d-notas') };
  Object.keys(v).forEach(k => { if (v[k] !== null) f[k] = v[k]; });
}
function invFormBodega(v) { _invLeerCabecera(); _inv.form.bodega_id = v; _inv.form.lineas.forEach(l => { l.item_id = ''; }); if (_inv.form.bodega_destino_id === v) _inv.form.bodega_destino_id = ''; invRender(); }
function invFormDest(v) {
  _invLeerCabecera(); const f = _inv.form;
  if (v && _invEsPT(v) !== _invEsPT(f.bodega_id)) { pmToast('Una transferencia solo puede ser entre bodegas de la misma clase (materiales con materiales, terminados con terminados)', 'err'); f.bodega_destino_id = ''; invRender(); return; }
  f.bodega_destino_id = v;
}
function invFormAgregar() { _invLeerCabecera(); _inv.form.lineas.push({ item_id: '', g: '', sign: 1, costo: '' }); invRender(); }
function invFormQuitar(i) { _invLeerCabecera(); _inv.form.lineas.splice(i, 1); if (!_inv.form.lineas.length) _inv.form.lineas.push({ item_id: '', g: '', sign: 1, costo: '' }); invRender(); }
function _invPintarLineas() {
  const f = _inv.form, el = document.getElementById('inv-d-lineas');
  if (!el) return;
  const items = _invItemsDe(f.bodega_id).filter(i => i.activo || f.lineas.some(l => l.item_id === i.id))
    .map(i => ({ v: i.id, label: (i.cod ? i.cod + ' · ' : '') + i.nombre, orden: _inv.orden === 'nom' ? i.nombre : i.cod }));
  const dis = f.solo;
  let h = '<div style="overflow-x:auto"><table class="inv-t inv-lt"><thead><tr><th class="l" style="min-width:260px">Ítem (del maestro)</th>' + (f.tipo === 'ajuste' ? '<th>+ / −</th>' : '') + '<th>Cantidad (' + (_invEsPT(f.bodega_id) ? 'uds' : 'g') + ')</th>' + (f.tipo === 'consumo' ? '<th>Aprobado en la OP (g)</th>' : '') + (f.tipo === 'compra' ? '<th>Monto pagado (₡) · sale de caja</th>' : '') + '<th></th></tr></thead><tbody>';
  f.lineas.forEach((l, i) => {
    h += `<tr><td class="l" data-l="Ítem (del maestro)">${dis ? pmEsc((items.find(x => x.v === l.item_id) || {}).label || '') : pmPickHTML({ id: 'inv-d-it' + i, items, value: l.item_id, ph: _invEsPT(f.bodega_id) ? 'Buscar pan o galleta…' : 'Buscar ingrediente…', cb: v => { _inv.form.lineas[i].item_id = v; } })}</td>` +
      (f.tipo === 'ajuste' ? `<td data-l="Suma o resta"><select ${dis ? 'disabled' : ''} onchange="_inv.form.lineas[${i}].sign=Number(this.value)"><option value="1" ${l.sign > 0 ? 'selected' : ''}>+ Suma</option><option value="-1" ${l.sign < 0 ? 'selected' : ''}>− Resta</option></select></td>` : '') +
      `<td data-l="Cantidad (${_invEsPT(f.bodega_id) ? 'uds' : 'g'})"><input type="number" inputmode="decimal" min="0" step="any" value="${l.g}" style="width:120px;text-align:right" ${dis ? 'disabled' : ''} oninput="_inv.form.lineas[${i}].g=this.value"></td>` +
      (f.tipo === 'consumo' ? `<td data-l="Aprobado en la OP (g)">${l.apr == null ? '—' : _invN(l.apr)}</td>` : '') +
      (f.tipo === 'compra' ? `<td data-l="Monto pagado (₡) · sale de caja"><input type="number" inputmode="decimal" min="0" step="any" value="${l.costo}" style="width:130px;text-align:right" ${dis ? 'disabled' : ''} oninput="_inv.form.lineas[${i}].costo=this.value"></td>` : '') +
      `<td>${dis ? '' : `<button class="btn btn-sm btn-out" onclick="invFormQuitar(${i})">✕ Quitar ítem</button>`}</td></tr>`;
  });
  el.innerHTML = h + '</tbody></table></div>';
}

async function invGuardar() {
  _invLeerCabecera();
  const f = _inv.form;
  const lin = f.lineas.filter(l => l.item_id || Number(l.g));
  if (!f.fecha || f.fecha < INV_ARRANQUE) { pmToast('La fecha no puede ser anterior al arranque (' + INV_ARRANQUE + ')', 'err'); return; }
  if (!f.bodega_id) { pmToast('Elegí la bodega', 'err'); return; }
  if (f.tipo === 'transferencia' && (!f.bodega_destino_id || f.bodega_destino_id === f.bodega_id)) { pmToast('Elegí una bodega de destino distinta', 'err'); return; }
  if (f.tipo === 'ajuste' && !String(f.concepto || '').trim()) { pmToast('El ajuste necesita un concepto', 'err'); return; }
  if (!lin.length) { pmToast('Agregá al menos un ítem', 'err'); return; }
  const vistos = new Set();
  for (const l of lin) {
    if (!l.item_id) { pmToast('Hay una línea sin ítem', 'err'); return; }
    if (!(Number(l.g) > 0)) { pmToast('Todas las cantidades deben ser mayores que 0', 'err'); return; }
    if (vistos.has(l.item_id)) { pmToast('Un ítem está repetido: sumá las cantidades en una sola línea', 'err'); return; }
    if (f.tipo === 'compra' && !(Number(l.costo) > 0)) { pmToast('Indicá lo pagado (₡) en cada línea de la compra: es la salida de caja', 'err'); return; }
    vistos.add(l.item_id);
  }
  // Mes cerrado (Contabilidad › Cierres de mes): no se crea ni se modifica un documento con fecha dentro de él.
  if (typeof contMesCerrado === 'function') {
    const orig = f.id ? _invById(_inv.docs, f.id) : null;
    const cie = await contMesCerrado(f.fecha) || (orig ? await contMesCerrado(orig.fecha) : '');
    if (cie) { pmToast('El mes está cerrado (hasta el ' + cie + '): registrá el ajuste con fecha de este mes y explicá a qué mes corresponde.', 'err', 7000); return; }
  }
  const itemTipo = _invEsPT(f.bodega_id) ? 'producto' : 'ingrediente';
  const cab = { fecha: f.fecha, bodega_id: f.bodega_id, bodega_destino_id: f.tipo === 'transferencia' ? f.bodega_destino_id : null,
    proveedor: (f.proveedor || '').trim() || null, factura: (f.factura || '').trim() || null, orden_compra: (f.orden_compra || '').trim() || null,
    concepto: (f.concepto || '').trim() || null, notas: (f.notas || '').trim() || null };
  const filas = d => lin.map(l => ({ doc_id: d, item_tipo: itemTipo, item_id: l.item_id,
    cantidad_g: f.tipo === 'ajuste' ? (l.sign < 0 ? -1 : 1) * Number(l.g) : Number(l.g), costo_real_total: f.tipo === 'compra' && l.costo !== '' ? Number(l.costo) : null }));
  try {
    if (f.id) {
      await pmDB.update('inv_docs', f.id, Object.assign({}, cab, { updated_at: new Date().toISOString() }));
      const viejas = _inv.lineas.filter(l => l.doc_id === f.id).map(l => l.id);
      if (viejas.length) await pmDB.hardDeleteMany('inv_lineas', viejas);
      await pmDB.insert('inv_lineas', filas(f.id), false);
    } else {
      const T = INV_TIPOS_DOC[f.tipo];
      const n = await _corrSiguiente('inv_' + f.tipo);
      if (!n) { pmToast('No pude asignar el número del documento', 'err'); return; }
      const d = await pmDB.insert('inv_docs', Object.assign({ numero: _corrFmt(n, T.pref), tipo: f.tipo }, cab));
      const id = Array.isArray(d) ? d[0].id : d.id;
      await pmDB.insert('inv_lineas', filas(id), false);
      pmToast('Guardada ' + _corrFmt(n, T.pref));
    }
    _inv.form = null; await invInit();
  } catch (e) { pmToast('No se guardó: ' + e.message, 'err'); }
}
async function invAnular(id) {
  const d = _invById(_inv.docs, id);
  const cie = typeof contMesCerrado === 'function' ? await contMesCerrado(d.fecha) : '';
  if (cie) { pmToast('El mes de ' + d.numero + ' está cerrado (hasta el ' + cie + '): no se anula. Corregilo con un documento de este mes que explique a qué mes corresponde.', 'err', 7000); return; }
  const m = prompt(`Anular ${d.numero}. Motivo (obligatorio). El documento se conserva con su número:`);
  if (m === null) return;
  if (!m.trim()) { pmToast('Hace falta el motivo', 'err'); return; }
  try { await pmDB.update('inv_docs', id, { anulado: true, anulado_motivo: m.trim(), anulado_at: new Date().toISOString(), updated_at: new Date().toISOString() }); pmToast('Anulada ' + d.numero); await invInit(); }
  catch (e) { pmToast('No se anuló: ' + e.message, 'err'); }
}

// ── Existencias ─────────────────────────────────────────────
// Todo el maestro que corresponde a la bodega (terminados → productos; las demás → materiales), para ver también lo que no se ha movido
function _invMaestro(esPT) {
  const lista = esPT ? _inv.prods.filter(p => (p.peso || 0) > 5) : _inv.ings;   // ≤ 5 g = línea de cobro (envío)
  return lista.filter(x => x.activo !== false).map(x => ({ key: (esPT ? 'producto:' : 'ingrediente:') + x.id, itemTipo: esPT ? 'producto' : 'ingrediente', item: x.id }));
}

// Ver todos implica ver también los que están en cero; pedir «con existencia» vuelve a limitar a los que tienen movimiento
function invEx(k, v) {
  if (_invFechaAMedias(k, v)) return; _inv.ex[k] = v;
  if (k === 'soloMov' && !v) _inv.ex.soloSaldo = false;
  if (k === 'soloSaldo' && v) _inv.ex.soloMov = true;
  invRender();
}
function _invBodSel(id, val, on) { return _invSel(id, _inv.bodegas.filter(b => _inv.modo !== 'pt' || _invTipo(b).comportamiento === 'terminados').map(b => ({ v: b.id, t: b.codigo + ' ' + b.nombre + (b.activo ? '' : ' (inactiva)') })), val, on); }
function _invHtmlEx() {
  const e = _inv.ex, esPT = _invEsPT(e.bodega);
  const movs = _invMovs().filter(m => m.bodega === e.bodega && m.fecha <= e.corte);
  const sal = {}; movs.forEach(m => { sal[m.key] = sal[m.key] || { itemTipo: m.itemTipo, item: m.item, g: 0 }; sal[m.key].g += m.g; });
  const matRes = _invMatRes(e.bodega), resMat = _inv.resMat || {};
  if (matRes) Object.keys(resMat).forEach(id => { if (resMat[id] > 0 && !sal['ingrediente:' + id]) sal['ingrediente:' + id] = { itemTipo: 'ingrediente', item: id, g: 0 }; });
  if (!e.soloMov) _invMaestro(esPT).forEach(m => { if (!sal[m.key]) sal[m.key] = { itemTipo: m.itemTipo, item: m.item, g: 0 }; });
  const q = _invNorm(e.q);
  let filas = Object.values(sal).map(s => Object.assign({}, s, _invNombreItem(s.itemTipo, s.item, e.corte))).filter(s => (!e.soloSaldo || Math.abs(s.g) > 0.0001 || (matRes && (resMat[s.item] || 0) > 0)) && (!q || _invNorm(s.cod + ' ' + s.nombre).includes(q)));
  let h = `<div class="card"><div class="ctitle">Existencias al corte</div><div class="row">` +
    `<div class="col"><label>Bodega</label>${_invBodSel('inv-e-b', e.bodega, "invEx('bodega',this.value)")}</div>` +
    `<div class="col"><label>Corte (hasta)</label><input type="date" value="${e.corte}" onchange="invEx('corte',this.value)"></div>` +
    `<div class="col"><label>Buscar</label><input type="text" value="${pmEsc(e.q)}" placeholder="Nombre o código…" onchange="invEx('q',this.value)"></div>${_invOrdenBtns()}` +
    `<div class="col"><label>Mostrar</label><label style="font-weight:400"><input type="checkbox" ${e.soloMov ? 'checked' : ''} onchange="invEx('soloMov',this.checked)"> Solo con movimiento</label><label style="font-weight:400"><input type="checkbox" ${e.soloSaldo ? 'checked' : ''} onchange="invEx('soloSaldo',this.checked)"> Solo con existencia</label></div></div></div>`;
  const conCosto = _inv.modo !== 'pt';   // la consulta de Ventas no muestra costos
  const nCol = (conCosto ? 5 : 3) + (matRes ? 2 : 0);
  let total = 0;
  const filaHtml = s => {
    const val = s.g * s.cpg; if (val) total += val;
    const cC = esPT ? (s.cpg ? cstMoney(s.cpg, 2) + ' /ud' : '—') : (s.cpg ? cstMoney(s.cpg * 1000, 2) + ' /kg' : '—');
    return `<tr><td class="l">${pmEsc(s.cod)}</td><td class="l">${pmEsc(s.nombre)}</td><td class="${s.g < -0.0001 ? 'inv-neg' : ''}">${_invQ(e.bodega, s.g)}${esPT && (_inv.reservado || {})[s.item] ? `<div style="font-size:10px;opacity:.75">reservado ${_invQ(e.bodega, _inv.reservado[s.item])} · disponible ${_invQ(e.bodega, s.g - _inv.reservado[s.item])}</div>` : ''}</td>${matRes ? `<td>${(resMat[s.item] || 0) > 0 ? _invG(resMat[s.item]) : '—'}</td><td class="${s.g - (resMat[s.item] || 0) < -0.0001 ? 'inv-neg' : ''}">${_invG(s.g - (resMat[s.item] || 0))}</td>` : ''}${conCosto ? `<td>${cC}</td><td>${s.cpg ? cstMoney(val, 0) : '—'}</td>` : ''}</tr>`;
  };
  let body = '';
  if (esPT) {
    const grupos = {};
    filas.forEach(s => { const c = _inv.prodCat[s.item] || ''; (grupos[c] = grupos[c] || []).push(s); });
    const orden = _inv.cats.map(c => c.id).concat(['']);
    orden.forEach(cid => {
      if (!grupos[cid]) return;
      const cat = _invById(_inv.cats, cid);
      body += `<tr class="inv-grp"><td colspan="${nCol}">${pmEsc(cat ? cat.nombre : 'Sin categoría de mercadeo')}</td></tr>` + grupos[cid].sort(_invCmp).map(filaHtml).join('');
    });
  } else body = filas.sort(_invCmp).map(filaHtml).join('');
  h += `<div class="card"><div class="ctitle">${filas.length} ítems${esPT ? ' · productos terminados por categoría de mercadeo' : ''}${conCosto && total ? ' · valor a costo estándar ' + cstMoney(total, 0) : ''}</div><div style="overflow-x:auto"><table class="inv-t"><thead><tr><th class="l">Código</th><th class="l">${esPT ? 'Producto' : 'Material'}</th><th>Existencia</th>${matRes ? '<th>Reservado en OP</th><th>Disponible</th>' : ''}${conCosto ? '<th>Costo estándar</th><th>Valor</th>' : ''}</tr></thead><tbody>` +
    (body || '<tr><td colspan="' + nCol + '" style="text-align:center;opacity:.6;padding:14px">Sin existencias al corte (todo arranca en cero el ' + INV_ARRANQUE + ')</td></tr>') + '</tbody></table></div>' +
    (matRes ? '<div style="font-size:11px;color:var(--cream2);margin-top:6px">Reservado en OP = lo que piden las órdenes emitidas, en proceso o en cuarentena (aún sin terminar). Disponible = existencia − reservado. Se calcula al instante, no se guarda; el inventario baja solo cuando la OP se termina.</div>' : '') + (esPT ? '<div style="font-size:11px;color:var(--cream2);margin-top:6px">Existencia en unidades: OP terminadas − pedidos vendidos ± ajustes ± transferencias, calculada al instante.' + (conCosto ? ' El costo estándar por unidad es el de materiales de la última OP del producto.' : '') + '</div>' : '') + '</div>';
  return h;
}

// ── Kardex ──────────────────────────────────────────────────
function invKx(k, v) { if (_invFechaAMedias(k, v)) return; _inv.kx[k] = v; if (k === 'bodega') _inv.kx.item = ''; invRender(); }
function _invHtmlKx() {
  const k = _inv.kx, esPT = _invEsPT(k.bodega);
  const todos = _invMovs().filter(m => m.bodega === k.bodega && m.fecha <= k.hasta);
  const r = {};
  todos.forEach(m => {
    const x = r[m.key] = r[m.key] || { itemTipo: m.itemTipo, item: m.item, ini: 0, compra: 0, devolucion: 0, consumo: 0, produccion: 0, venta: 0, devventa: 0, ajuste: 0, transf: 0, fin: 0 };
    if (m.fecha < k.desde) x.ini += m.g; else x[m.mov] += m.g;
    x.fin += m.g;
  });
  const matRes = _invMatRes(k.bodega), resMat = _inv.resMat || {};
  if (matRes) Object.keys(resMat).forEach(id => { if (resMat[id] > 0 && !r['ingrediente:' + id]) r['ingrediente:' + id] = { itemTipo: 'ingrediente', item: id, ini: 0, compra: 0, devolucion: 0, consumo: 0, produccion: 0, venta: 0, devventa: 0, ajuste: 0, transf: 0, fin: 0 }; });
  if (!k.soloMov) _invMaestro(esPT).forEach(m => { if (!r[m.key]) r[m.key] = { itemTipo: m.itemTipo, item: m.item, ini: 0, compra: 0, devolucion: 0, consumo: 0, produccion: 0, venta: 0, devventa: 0, ajuste: 0, transf: 0, fin: 0 }; });
  const conMov = new Set(todos.filter(m => m.fecha >= k.desde).map(m => m.key));   // movimiento DENTRO del período
  const q = _invNorm(k.q);
  const filas = Object.entries(r).filter(([key]) => !k.soloMov || conMov.has(key)).map(([key, x]) => Object.assign({ key }, x, _invNombreItem(x.itemTipo, x.item, k.hasta))).filter(x => !q || _invNorm(x.cod + ' ' + x.nombre).includes(q)).sort(_invCmp);
  const col = esPT ? [['produccion', 'OP cerradas'], ['venta', 'Pedidos vendidos'], ['devventa', 'Devoluciones de venta'], ['ajuste', 'Ajustes'], ['transf', 'Transferencias']] :
    [['compra', 'Compras'], ['devolucion', 'Devoluciones'], ['consumo', 'Consumo OP'], ['ajuste', 'Ajustes'], ['transf', 'Transferencias']];
  const c = (v, neg) => `<td class="${neg && v < -0.0001 ? 'inv-neg' : ''}">${Math.abs(v) < 0.0001 ? '—' : _invN(v)}</td>`;
  let h = `<div class="card"><div class="ctitle">Kardex por bodega (${esPT ? 'unidades' : 'gramos'})</div><div class="row">` +
    `<div class="col"><label>Bodega</label>${_invBodSel('inv-k-b', k.bodega, "invKx('bodega',this.value)")}</div>` +
    `<div class="col"><label>Desde</label><input type="date" value="${k.desde}" min="${INV_ARRANQUE}" onchange="invKx('desde',this.value)"></div>` +
    `<div class="col"><label>Hasta</label><input type="date" value="${k.hasta}" onchange="invKx('hasta',this.value)"></div>` +
    `<div class="col"><label>Buscar</label><input type="text" value="${pmEsc(k.q)}" placeholder="Nombre o código…" onchange="invKx('q',this.value)"></div>${_invOrdenBtns()}` +
    `<div class="col"><label>Mostrar</label><label style="font-weight:400"><input type="checkbox" ${k.soloMov ? 'checked' : ''} onchange="invKx('soloMov',this.checked)"> Solo con movimiento</label></div></div></div>`;
  h += `<div class="card"><div class="ctitle">Inicial ${esPT ? '+ OP cerradas − vendidos + devoluciones' : '+ compras − devoluciones − consumo'} ± ajustes ± transferencias = final</div><div style="overflow-x:auto"><table class="inv-t"><thead><tr><th class="l">Código</th><th class="l">${esPT ? 'Producto' : 'Material'}</th><th>Inicial</th>${col.map(x => `<th>${x[1]}</th>`).join('')}<th>Final</th>${matRes ? '<th>Reservado en OP</th><th>Disponible</th>' : ''}</tr></thead><tbody>`;
  if (!filas.length) h += `<tr><td colspan="${col.length + 4 + (matRes ? 2 : 0)}" style="text-align:center;opacity:.6;padding:14px">Sin movimientos en esta bodega entre ${pmEsc(k.desde)} y ${pmEsc(k.hasta)}</td></tr>`;
  filas.forEach(x => {
    h += `<tr style="cursor:pointer" onclick="invKx('item','${x.key}')"><td class="l">${pmEsc(x.cod)}</td><td class="l">${pmEsc(x.nombre)}</td>${c(x.ini)}${col.map(cc => c(x[cc[0]])).join('')}${c(x.fin, true)}${matRes ? `<td>${(resMat[x.item] || 0) > 0 ? _invN(resMat[x.item]) : '—'}</td>${c(x.fin - (resMat[x.item] || 0), true)}` : ''}</tr>`;
  });
  h += '</tbody></table></div><div style="font-size:11px;color:var(--cream2);margin-top:6px">Tocá una fila para ver sus movimientos uno a uno.' + (matRes ? ' Reservado en OP = lo que piden las órdenes aún sin terminar (emitidas, en proceso o en cuarentena), al día de hoy; Disponible = Final − Reservado.' : '') + '</div></div>';
  if (k.item) {
    const mv = _invMovs().filter(m => m.bodega === k.bodega && m.key === k.item && m.fecha <= k.hasta).sort((a, b) => a.fecha.localeCompare(b.fecha) || a.num.localeCompare(b.num));
    let acum = 0; const ini = mv.filter(m => m.fecha < k.desde).reduce((a, m) => a + m.g, 0); acum = ini;
    const it = _invNombreItem(k.item.split(':')[0], k.item.split(':')[1], k.hasta);
    h += `<div class="card"><div class="ctitle">Movimientos de ${pmEsc(it.cod)} · ${pmEsc(it.nombre)}</div><div style="overflow-x:auto"><table class="inv-t"><thead><tr><th class="l">Fecha</th><th class="l">Documento</th><th class="l">Detalle</th><th>Entra / sale</th><th>Saldo</th></tr></thead><tbody>` +
      `<tr><td class="l" colspan="3">Saldo inicial al ${pmEsc(k.desde)}</td><td></td><td>${_invQ(k.bodega, ini)}</td></tr>`;
    mv.filter(m => m.fecha >= k.desde).forEach(m => {
      acum += m.g;
      h += `<tr><td class="l">${pmEsc(m.fecha)}</td><td class="l">${pmEsc(m.num)}</td><td class="l">${pmEsc((INV_TIPOS_DOC[m.doc] || {}).nombre || m.doc)} ${pmEsc(m.nota)}</td><td>${m.g > 0 ? '+' : ''}${_invN(m.g)}</td><td class="${acum < -0.0001 ? 'inv-neg' : ''}">${_invQ(k.bodega, acum)}</td></tr>`;
    });
    h += '</tbody></table></div></div>';
  }
  return h;
}
