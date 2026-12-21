// inventario_toma.js — Toma de inventario físico · Entrega 1 (toma, foto de saldos, hoja de conteo y grabado de conteos)
// Prefijo invt. Depende de inventario.js (_inv, _invMovs, _invItemsDe, _invNombreItem, _invEsPT, _invQ, _invCmp, _invOrdenBtns,
// _invSel, _invN, _invNorm, _invById, _invNomBod, _invTodo, INV_ARRANQUE), pm_db.js, pm_core.js y comercial.js (_corrSiguiente, _corrFmt).
//
// Flujo (reglas de Victor, 21 dic 2026):
//   1. Se marca si la toma es TOTAL (anual) o CÍCLICA y se escoge la bodega.
//   2. Grupo 1 = ítems con algún saldo · Grupo 2 = ítems en cero. Cada uno con su casilla para marcar lo que se va a contar.
//      En una toma Total todo viene marcado; en una cíclica se marca a mano. Lo que no se marca NO se toca.
//   3. Al crear la toma se CONGELA el saldo del sistema de cada ítem marcado (foto) junto con su costo estándar:
//      la variación se compara contra esa foto, no contra el saldo vivo. Se compara el conteo físico contra el saldo final (sin restar reservas).
//   4. La hoja de conteo se ve primero en pantalla (código, nombre y espacio en blanco, SIN el saldo del sistema: conteo a ciegas);
//      Imprimir es un botón opcional.
//   5. Los conteos se graban en otra pantalla. Un 0 es un conteo válido; vacío = sin contar.
// Entrega 2: «Confirmar conteo» → pantalla de variación (unidades y costo estándar congelados, con espacio para corregir el conteo) →
// botón «Corregir inventario»: crea UN ajuste (AJU-…, origen_ref = número de la toma, concepto con el número de la toma) por la variación
// congelada (conteo − saldo de la foto), que se suma al saldo actual, y la toma queda «Ajustada». Los ítems sin contar no se ajustan.
// Contabilidad lo lleva a la cuenta de variación de inventario (CONT_CTA_VAR_INV, 5117): sobrante → Haber, faltante → Debe.
// Si el ajuste se anula, la toma vuelve a quedar «Confirmada» y se puede corregir de nuevo.
// Documento: se crea, se modifica (mientras esté abierta) y se anula sin borrar (conserva su número). La lista se filtra por fechas.

let _invt = {
  cargado: false, error: '', tomas: [], lineas: [],
  vista: 'lista',                                   // lista | sel (nueva o modificar) | toma (hoja y conteos)
  sub: 'hoja',                                      // dentro de una toma: hoja | conteo
  cur: null,                                        // id de la toma abierta
  f: { desde: '', hasta: '', estado: '', bodega: '', q: '' },
  sel: null,                                        // { editId, tipo, bodega, fecha, notas, marc:{key:true}, q }
};

const INVT_ESTADOS = { abierta: 'Abierta (contando)', confirmada: 'Confirmada', ajustada: 'Ajustada' };
const _invtFH = iso => { try { return new Date(iso).toLocaleString('es-CR', { dateStyle: 'short', timeStyle: 'short', hour12: false, timeZone: 'America/Costa_Rica' }); } catch (e) { return ''; } };
// Estado efectivo: una toma «ajustada» cuyo ajuste fue anulado vuelve a ser «confirmada»
function _invtEstadoEf(t) {
  if (t.anulado) return 'anulada';
  if (t.estado === 'ajustada' && t.ajuste_doc_id) { const d = _invById(_inv.docs, t.ajuste_doc_id); if (d && d.anulado) return 'confirmada'; }
  return t.estado;
}
function _invtEstadoTxt(t) {
  if (t.anulado) return 'Anulada' + (t.anulado_motivo ? ' · ' + t.anulado_motivo : '');
  const ef = _invtEstadoEf(t), d = t.ajuste_doc_id ? _invById(_inv.docs, t.ajuste_doc_id) : null;
  if (ef === 'confirmada' && t.estado === 'ajustada') return 'Confirmada (el ajuste ' + (d ? d.numero : '') + ' fue anulado)';
  if (ef === 'ajustada') return 'Ajustada' + (d ? ' · ' + d.numero : ' · sin variaciones');
  return INVT_ESTADOS[ef] || ef;
}
const _invtMon = n => (n < 0 ? '−' : '') + '₡' + _invN(Math.abs(n), 0);
const _invtUnS = (bodegaId, n) => (n > 0 ? '+' : n < 0 ? '−' : '') + _invQ(bodegaId, Math.abs(n));
// Variación de una línea: conteo físico − saldo congelado (null si aún no se contó)
function _invtDelta(l) { if (l.conteo == null) return null; const v = Number(l.conteo) - Number(l.saldo_foto || 0); return Math.abs(v) < 0.0001 ? 0 : v; }

// ── Carga ───────────────────────────────────────────────────
async function invtInit() {
  _invt.vista = 'lista'; _invt.cur = null; _invt.sel = null;
  await invInit('toma');          // carga bodegas, maestros, movimientos y costos (y llama a invRender → invtRender)
  await invtCargar();
  invtRender();
}
async function invtCargar() {
  try {
    const [t, l] = await Promise.all([_invTodo('inv_tomas'), _invTodo('inv_toma_lineas')]);
    _invt.tomas = t || []; _invt.lineas = l || []; _invt.error = '';
  } catch (e) {
    _invt.tomas = []; _invt.lineas = [];
    _invt.error = 'No pude cargar las tomas (' + e.message + '). Si es la primera vez, falta correr sql_inventario_toma.sql en Supabase.';
  }
  _invt.cargado = true;
}

// ── Render ──────────────────────────────────────────────────
function invtRender() {
  const root = document.getElementById('invtoma-root');
  if (!root) return;
  if (!_invt.cargado || !_inv.cargado) { root.innerHTML = '<div class="ph"><span class="ph-icon">⏳</span>Cargando…</div>'; return; }
  let h = _invt.error ? `<div class="card" style="border-color:var(--red,#c0392b)">⚠️ ${pmEsc(_invt.error)}</div>` : '';
  if (_invt.vista === 'sel' && _invt.sel) h += _invtHtmlSel();
  else if (_invt.vista === 'toma' && _invById(_invt.tomas, _invt.cur)) h += _invtHtmlToma();
  else { _invt.vista = 'lista'; h += _invtHtmlLista(); }
  root.innerHTML = h;
}
function invtF(k, v) { _invt.f[k] = v; invtRender(); }
function invtVolver() { _invt.vista = 'lista'; _invt.cur = null; _invt.sel = null; invtRender(); }

// ── Lista de tomas ──────────────────────────────────────────
function _invtHtmlLista() {
  const f = _invt.f, q = _invNorm(f.q);
  const bodOpts = [{ v: '', t: 'Todas' }].concat(_inv.bodegas.map(b => ({ v: b.id, t: b.codigo + ' ' + b.nombre })));
  const estOpts = [{ v: '', t: 'Todos' }, { v: 'abierta', t: 'Abiertas (contando)' }, { v: 'confirmada', t: 'Confirmadas' }, { v: 'ajustada', t: 'Ajustadas' }, { v: 'anulada', t: 'Anuladas' }];
  const tomas = _invt.tomas.filter(t => (!f.desde || t.fecha >= f.desde) && (!f.hasta || t.fecha <= f.hasta) && (!f.bodega || t.bodega_id === f.bodega) &&
    (!f.estado || (f.estado === 'anulada' ? t.anulado : (!t.anulado && t.estado === f.estado))) &&
    (!q || _invNorm([t.numero, t.notas, _invNomBod(t.bodega_id)].join(' ')).includes(q)))
    .sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)) || String(b.numero).localeCompare(String(a.numero)));
  let h = `<div class="card"><div class="ctitle">Buscar tomas de inventario</div><div class="row">` +
    `<div class="col"><label>Desde</label><input type="date" value="${f.desde}" onchange="invtF('desde',this.value)"></div>` +
    `<div class="col"><label>Hasta</label><input type="date" value="${f.hasta}" onchange="invtF('hasta',this.value)"></div>` +
    `<div class="col"><label>Estado</label>${_invSel('invt-f-est', estOpts, f.estado, "invtF('estado',this.value)")}</div>` +
    `<div class="col"><label>Bodega</label>${_invSel('invt-f-bod', bodOpts, f.bodega, "invtF('bodega',this.value)")}</div>` +
    `<div class="col"><label>Buscar</label><input type="text" value="${pmEsc(f.q)}" placeholder="Número, bodega, notas…" onchange="invtF('q',this.value)"></div></div>` +
    `<div style="margin-top:8px"><button class="btn btn-gold" onclick="invtNueva()">+ Nueva toma de inventario</button></div></div>`;
  h += `<div class="card"><div class="ctitle">${tomas.length} tomas</div><div style="overflow-x:auto"><table class="inv-t inv-lt"><thead><tr><th class="l">Número</th><th class="l">Fecha</th><th class="l">Tipo</th><th class="l">Bodega</th><th>Ítems</th><th>Contados</th><th class="l">Estado</th><th></th></tr></thead><tbody>`;
  if (!tomas.length) h += '<tr><td colspan="8" style="text-align:center;opacity:.6;padding:14px">No hay tomas con ese filtro</td></tr>';
  tomas.forEach(t => {
    const ls = _invt.lineas.filter(l => l.toma_id === t.id), cont = ls.filter(l => l.conteo != null).length;
    const ef = _invtEstadoEf(t), puedeMod = ef === 'abierta', puedeAnu = !t.anulado && ef !== 'ajustada';
    h += `<tr class="${t.anulado ? 'inv-anu' : ''}"><td class="l" data-l="Número">${pmEsc(t.numero)}</td><td class="l" data-l="Fecha">${pmEsc(t.fecha)}</td>` +
      `<td class="l" data-l="Tipo">${t.tipo === 'total' ? 'Total (anual)' : 'Cíclica'}</td><td class="l" data-l="Bodega">${pmEsc(_invNomBod(t.bodega_id))}</td>` +
      `<td data-l="Ítems">${ls.length}</td><td data-l="Contados">${cont} de ${ls.length}</td><td class="l" data-l="Estado">${pmEsc(_invtEstadoTxt(t))}</td><td>` +
      `<button class="btn btn-sm btn-out" onclick="invtAbrir('${t.id}')">${puedeMod ? 'Hoja y conteo' : ef === 'confirmada' ? 'Variación' : 'Ver'}</button>` +
      `${puedeMod ? ` <button class="btn btn-sm btn-out" onclick="invtModificar('${t.id}')">Modificar</button>` : ''}` +
      `${puedeAnu ? ` <button class="btn btn-sm btn-out" onclick="invtAnular('${t.id}')">Anular</button>` : ''}</td></tr>`;
  });
  return h + '</tbody></table></div></div>';
}

// ── Selección de ítems (nueva toma / modificar) ─────────────
function invtNueva() {
  _invt.sel = { editId: null, tipo: '', bodega: '', fecha: pmHoy() < INV_ARRANQUE ? INV_ARRANQUE : pmHoy(), notas: '', marc: {}, q: '' };
  _invt.vista = 'sel'; invtRender();
}
function invtModificar(id) {
  const t = _invById(_invt.tomas, id);
  if (!t || t.anulado || t.estado !== 'abierta') { pmToast('Esta toma ya no se puede modificar', 'err'); return; }
  const marc = {}; _invt.lineas.filter(l => l.toma_id === id).forEach(l => { marc[l.item_tipo + ':' + l.item_id] = true; });
  _invt.sel = { editId: id, tipo: t.tipo, bodega: t.bodega_id, fecha: t.fecha, notas: t.notas || '', marc, q: '' };
  _invt.vista = 'sel'; invtRender();
}
// Saldo actual del sistema por ítem de una bodega: todo documento no anulado hasta hoy (incluye los movimientos automáticos de producto terminado)
function _invtSaldos(bodegaId) {
  const hoy = pmHoy(), sal = {};
  _invMovs().forEach(m => { if (m.bodega === bodegaId && m.fecha <= hoy) sal[m.key] = (sal[m.key] || 0) + m.g; });
  return sal;
}
function _invtGrupos(bodegaId, extra) {
  const sal = _invtSaldos(bodegaId), g1 = [], g2 = [];
  _invItemsDe(bodegaId).forEach(it => {
    const s = sal[it.k] || 0;
    if (Math.abs(s) > 0.0001) g1.push(Object.assign({}, it, { saldo: s }));
    else if (it.activo || extra[it.k]) g2.push(Object.assign({}, it, { saldo: 0 }));
  });
  return { g1, g2 };
}
function _invtLeerCab() {
  const s = _invt.sel; if (!s) return;
  const f = document.getElementById('invt-fecha'), n = document.getElementById('invt-notas');
  if (f) s.fecha = f.value; if (n) s.notas = n.value;
}
function _invtMarcarTodoTipo() {
  const s = _invt.sel; s.marc = {};
  if (s.tipo === 'total' && s.bodega) { const g = _invtGrupos(s.bodega, {}); g.g1.concat(g.g2).forEach(i => { s.marc[i.k] = true; }); }
}
function invtSelTipo(v) { _invtLeerCab(); _invt.sel.tipo = v; _invtMarcarTodoTipo(); invtRender(); }
function invtSelBodega(v) { _invtLeerCab(); _invt.sel.bodega = v; _invtMarcarTodoTipo(); invtRender(); }
function invtSelQ(v) { _invtLeerCab(); _invt.sel.q = v; invtRender(); }
function invtMarca(k, on) { _invt.sel.marc[k] = !!on; _invtContador(); }
function _invtContador() { const e = document.getElementById('invt-n'); if (e) e.textContent = Object.keys(_invt.sel.marc).filter(k => _invt.sel.marc[k]).length; }
// Marca o quita las marcas de los ítems visibles de un grupo (1 = con saldo, 2 = en cero)
function invtMarcarGrupo(n, on) {
  _invtLeerCab();
  const s = _invt.sel, q = _invNorm(s.q), ex = {}; Object.keys(s.marc).forEach(k => { ex[k] = true; });
  const g = _invtGrupos(s.bodega, ex), lista = n === 1 ? g.g1 : g.g2;
  lista.filter(i => !q || _invNorm(i.cod + ' ' + i.nombre).includes(q)).forEach(i => { if (on) s.marc[i.k] = true; else delete s.marc[i.k]; });
  invtRender();
}
function _invtFilasAgrupadas(lista, esPT, ncol, filaFn) {
  if (!esPT) return lista.slice().sort(_invCmp).map(filaFn).join('');
  const gr = {}; lista.forEach(i => { const c = _inv.prodCat[i.id] || ''; (gr[c] = gr[c] || []).push(i); });
  const orden = _inv.cats.map(c => c.id).concat(['']); Object.keys(gr).forEach(c => { if (!orden.includes(c)) orden.push(c); });
  let h = '';
  orden.forEach(cid => { if (!gr[cid]) return; const cat = _invById(_inv.cats, cid); h += `<tr class="inv-grp"><td colspan="${ncol}">${pmEsc(cat ? cat.nombre : 'Sin categoría de mercadeo')}</td></tr>` + gr[cid].sort(_invCmp).map(filaFn).join(''); });
  return h;
}
function _invtHtmlSel() {
  const s = _invt.sel, ed = !!s.editId, q = _invNorm(s.q);
  const bods = _inv.bodegas.filter(b => b.activo || b.id === s.bodega);
  const bodOpts = [{ v: '', t: '— Elegí la bodega —' }].concat(bods.map(b => ({ v: b.id, t: b.codigo + ' ' + b.nombre })));
  const nMarc = Object.keys(s.marc).filter(k => s.marc[k]).length;
  let h = `<div class="card"><div class="ctitle">${ed ? 'Modificar ' + pmEsc((_invById(_invt.tomas, s.editId) || {}).numero || 'toma') : 'Nueva toma de inventario físico'}</div>` +
    `<div class="row"><div class="col"><label>Tipo de toma</label><div>` +
    `<button class="btn btn-sm ${s.tipo === 'total' ? 'btn-gold' : 'btn-out'}" onclick="invtSelTipo('total')">🗓 Total (anual)</button> ` +
    `<button class="btn btn-sm ${s.tipo === 'ciclico' ? 'btn-gold' : 'btn-out'}" onclick="invtSelTipo('ciclico')">🔄 Cíclico</button></div></div>` +
    `<div class="col"><label>Bodega</label><select id="invt-bod" ${ed ? 'disabled' : ''} onchange="invtSelBodega(this.value)">${bodOpts.map(o => `<option value="${pmEsc(o.v)}" ${o.v === s.bodega ? 'selected' : ''}>${pmEsc(o.t)}</option>`).join('')}</select></div>` +
    `<div class="col"><label>Fecha de la toma</label><input type="date" id="invt-fecha" value="${s.fecha}" min="${INV_ARRANQUE}"></div>` +
    `<div class="col" style="flex:2"><label>Notas</label><input type="text" id="invt-notas" value="${pmEsc(s.notas)}"></div></div></div>`;
  if (!s.tipo || !s.bodega) {
    return h + `<div class="card" style="opacity:.8">Marcá el tipo de toma y escogé la bodega: aquí aparecerán, en el grupo 1, los ítems con saldo y, en el grupo 2, los que están en cero, cada uno con su casilla para marcar lo que vas a contar.</div>` +
      `<div class="inv-barra" style="margin:6px 0 14px"><button class="btn btn-out" onclick="invtVolver()">Cancelar</button></div>`;
  }
  const esPT = _invEsPT(s.bodega), ex = {}; Object.keys(s.marc).forEach(k => { ex[k] = true; });
  const g = _invtGrupos(s.bodega, ex);
  const foto = {}; if (ed) _invt.lineas.filter(l => l.toma_id === s.editId).forEach(l => { foto[l.item_tipo + ':' + l.item_id] = l; });
  h += `<div class="card"><div class="row"><div class="col"><label>Buscar en los dos grupos</label><input type="text" value="${pmEsc(s.q)}" placeholder="Nombre o código…" onchange="invtSelQ(this.value)"></div>${_invOrdenBtns()}` +
    `<div class="col"><label>Marcados para contar</label><div style="font-size:20px;font-weight:700" id="invt-n">${nMarc}</div></div></div>` +
    `<div style="font-size:11px;color:var(--cream2);margin-top:6px">${s.tipo === 'total' ? 'Toma total: viene todo marcado; quitá las marcas de lo que no vas a contar.' : 'Toma cíclica: marcá solo lo que vas a contar.'} Lo que no marcás no se toca. El saldo de cada ítem se congela al guardar la toma.</div></div>`;
  const tabla = (lista, titulo, n, nota) => {
    const vis = lista.filter(i => !q || _invNorm(i.cod + ' ' + i.nombre).includes(q));
    const fila = i => `<tr><td data-l="Contar"><input type="checkbox" style="width:auto;min-height:0" ${s.marc[i.k] ? 'checked' : ''} onchange="invtMarca('${i.k}',this.checked)"></td>` +
      `<td class="l" data-l="Código">${pmEsc(i.cod)}</td><td class="l" data-l="${esPT ? 'Producto' : 'Material'}">${pmEsc(i.nombre)}</td>` +
      `<td class="${i.saldo < -0.0001 ? 'inv-neg' : ''}" data-l="Saldo del sistema">${_invQ(s.bodega, i.saldo)}${foto[i.k] ? `<div style="font-size:10px;opacity:.75">foto ${_invQ(s.bodega, foto[i.k].saldo_foto)}</div>` : ''}</td></tr>`;
    return `<div class="card"><div class="ctitle">${titulo} · ${vis.length}</div><div style="font-size:11px;color:var(--cream2);margin-bottom:6px">${nota}</div>` +
      `<div style="margin-bottom:8px"><button class="btn btn-sm btn-out" onclick="invtMarcarGrupo(${n},true)">Marcar todos</button> <button class="btn btn-sm btn-out" onclick="invtMarcarGrupo(${n},false)">Quitar marcas</button></div>` +
      `<div style="overflow-x:auto"><table class="inv-t inv-lt"><thead><tr><th>Contar</th><th class="l">Código</th><th class="l">${esPT ? 'Producto' : 'Material'}</th><th>Saldo del sistema</th></tr></thead><tbody>` +
      (_invtFilasAgrupadas(vis, esPT, 4, fila) || '<tr><td colspan="4" style="text-align:center;opacity:.6;padding:14px">Sin ítems</td></tr>') + '</tbody></table></div></div>';
  };
  h += tabla(g.g1, 'Grupo 1 · con saldo', 1, 'Ítems que tienen algún saldo en el sistema.') + tabla(g.g2, 'Grupo 2 · en cero', 2, 'Ítems con saldo cero: también se pueden contar por si hay algo físico que el sistema no tiene.');
  h += `<div class="inv-barra" style="margin:6px 0 14px"><button class="btn btn-gold" onclick="${ed ? 'invtGuardarEdicion()' : 'invtCrear()'}">${ed ? 'Guardar cambios' : 'Crear toma y generar la hoja'}</button> <button class="btn btn-out" onclick="invtVolver()">Cancelar</button></div>`;
  return h;
}

// ── Foto de saldos (congela saldo del sistema y costo estándar de cada ítem marcado) ──
// Conversión estándar por pieza (mano de obra + carga fabril) del presupuesto aprobado del año de la toma: el producto terminado se valora al estándar COMPLETO
async function _invtCargarConv(fecha) {
  _invt.conv = {};
  try {
    const anio = Number(String(fecha).slice(0, 4));
    const revs = ((await pmDB.get('pres_revision', {}, '*&estado=eq.aprobada&anulada=eq.false&limit=50')) || []).filter(r => Number(r.anio) === anio);
    for (const rv of revs) {
      const cor = ((await pmDB.get('pres_corrida', {}, '*&revision_id=eq.' + rv.id + '&limit=1')) || [])[0]; if (!cor) continue;
      ((await pmDB.get('pres_corrida_std', {}, '*&corrida_id=eq.' + cor.id + '&limit=2000')) || []).forEach(x => {
        if (x.mod != null && x.cif_fija != null && x.cif_var != null) _invt.conv[x.codigo] = Number(x.mod) + Number(x.cif_fija) + Number(x.cif_var);
      });
    }
  } catch (e) { console.warn('[invtConv]', e.message); }
}
function _invtFoto(bodegaId, keys, fecha) {
  const sal = _invtSaldos(bodegaId), ahora = new Date().toISOString();
  return keys.map(k => {
    const i = k.indexOf(':'), tipo = k.slice(0, i), id = k.slice(i + 1), it = _invNombreItem(tipo, id, fecha);
    const conv = tipo === 'producto' ? Number((_invt.conv || {})[it.cod]) || 0 : 0;
    return { item_tipo: tipo, item_id: id, saldo_foto: sal[k] || 0, costo_std: (it.cpg || 0) + conv, foto_at: ahora };
  });
}
async function invtCrear() {
  _invtLeerCab();
  const s = _invt.sel, keys = Object.keys(s.marc).filter(k => s.marc[k]);
  if (!s.tipo) { pmToast('Marcá si la toma es Total o Cíclica', 'err'); return; }
  if (!s.bodega) { pmToast('Elegí la bodega', 'err'); return; }
  if (!s.fecha || s.fecha < INV_ARRANQUE) { pmToast('La fecha no puede ser anterior al arranque (' + INV_ARRANQUE + ')', 'err'); return; }
  if (!keys.length) { pmToast('Marcá al menos un ítem para contar', 'err'); return; }
  const otra = _invt.tomas.find(t => !t.anulado && t.estado === 'abierta' && t.bodega_id === s.bodega);
  if (otra && !confirm(`Ya hay una toma abierta en esta bodega (${otra.numero}). ¿Crear otra de todos modos?`)) return;
  try {
    await invInit('toma');   // datos al día antes de congelar el saldo
    await _invtCargarConv(s.fecha);
    const n = await _corrSiguiente('inv_toma');
    if (!n) { pmToast('No pude asignar el número de la toma', 'err'); return; }
    const d = await pmDB.insert('inv_tomas', { numero: _corrFmt(n, 'TOM-'), tipo: s.tipo, fecha: s.fecha, bodega_id: s.bodega, estado: 'abierta', anulado: false, notas: (s.notas || '').trim() || null });
    const id = Array.isArray(d) ? d[0].id : d.id;
    await pmDB.insert('inv_toma_lineas', _invtFoto(s.bodega, keys, s.fecha).map(l => Object.assign({ toma_id: id }, l)), false);
    await invtCargar();
    _invt.sel = null; _invt.cur = id; _invt.vista = 'toma'; _invt.sub = 'hoja';
    pmToast('Creada ' + _corrFmt(n, 'TOM-') + ' · saldos congelados'); invtRender();
  } catch (e) { pmToast('No se guardó: ' + e.message, 'err'); }
}
async function invtGuardarEdicion() {
  _invtLeerCab();
  const s = _invt.sel, t = _invById(_invt.tomas, s.editId), keys = Object.keys(s.marc).filter(k => s.marc[k]);
  if (!t || t.anulado || t.estado !== 'abierta') { pmToast('Esta toma ya no se puede modificar', 'err'); return; }
  if (!s.tipo) { pmToast('Marcá si la toma es Total o Cíclica', 'err'); return; }
  if (!s.fecha || s.fecha < INV_ARRANQUE) { pmToast('La fecha no puede ser anterior al arranque (' + INV_ARRANQUE + ')', 'err'); return; }
  if (!keys.length) { pmToast('La toma necesita al menos un ítem', 'err'); return; }
  const ls = _invt.lineas.filter(l => l.toma_id === t.id), tiene = {}; ls.forEach(l => { tiene[l.item_tipo + ':' + l.item_id] = l; });
  const quitar = ls.filter(l => !s.marc[l.item_tipo + ':' + l.item_id]), agregar = keys.filter(k => !tiene[k]);
  if (quitar.some(l => l.conteo != null) && !confirm('Vas a quitar ítems que ya tienen conteo grabado. ¿Continuar?')) return;
  try {
    if (agregar.length) await invInit('toma');   // los ítems nuevos se congelan con datos al día; los que ya estaban conservan su foto
    await pmDB.update('inv_tomas', t.id, { tipo: s.tipo, fecha: s.fecha, notas: (s.notas || '').trim() || null, updated_at: new Date().toISOString() });
    if (quitar.length) await pmDB.hardDeleteMany('inv_toma_lineas', quitar.map(l => l.id));
    if (agregar.length) { await _invtCargarConv(s.fecha); await pmDB.insert('inv_toma_lineas', _invtFoto(t.bodega_id, agregar, s.fecha).map(l => Object.assign({ toma_id: t.id }, l)), false); }
    await invtCargar();
    _invt.sel = null; _invt.cur = t.id; _invt.vista = 'toma'; _invt.sub = 'hoja';
    pmToast('Cambios guardados en ' + t.numero); invtRender();
  } catch (e) { pmToast('No se guardó: ' + e.message, 'err'); }
}
async function invtAnular(id) {
  const t = _invById(_invt.tomas, id);
  if (!t || t.anulado) return;
  if (_invtEstadoEf(t) === 'ajustada') { pmToast('La toma ya ajustó el inventario: para deshacerlo anulá el ajuste en Transacciones', 'err'); return; }
  const m = prompt(`Anular ${t.numero}. Motivo (obligatorio). La toma se conserva con su número:`);
  if (m === null) return;
  if (!m.trim()) { pmToast('Hace falta el motivo', 'err'); return; }
  try {
    await pmDB.update('inv_tomas', id, { anulado: true, anulado_motivo: m.trim(), anulado_at: new Date().toISOString(), updated_at: new Date().toISOString() });
    await invtCargar(); pmToast('Anulada ' + t.numero); invtRender();
  } catch (e) { pmToast('No se anuló: ' + e.message, 'err'); }
}

// ── Toma abierta: hoja de conteo y grabado de conteos ───────
function invtAbrir(id) { const t = _invById(_invt.tomas, id), ef = t ? _invtEstadoEf(t) : ''; _invt.cur = id; _invt.vista = 'toma'; _invt.sub = (ef === 'confirmada' || ef === 'ajustada') ? 'var' : 'hoja'; invtRender(); }
function invtSub(s) { _invt.sub = s; invtRender(); }
// Ítems de la toma con su nombre del maestro (el orden y la agrupación por categoría de mercadeo los da _invtFilasAgrupadas)
function _invtItemsToma(t) {
  return _invt.lineas.filter(l => l.toma_id === t.id).map(l => {
    const n = _invNombreItem(l.item_tipo, l.item_id, t.fecha);
    return { l, id: l.item_id, cod: n.cod, nombre: n.nombre, k: l.item_tipo + ':' + l.item_id, activo: true };
  });
}
function _invtHtmlToma() {
  const t = _invById(_invt.tomas, _invt.cur), esPT = _invEsPT(t.bodega_id), ef = _invtEstadoEf(t);
  if (_invt.sub === 'conteo' && ef !== 'abierta') _invt.sub = 'var';
  if (_invt.sub === 'var' && ef === 'abierta') _invt.sub = 'hoja';
  const its = _invtItemsToma(t), cont = its.filter(x => x.l.conteo != null).length, uni = esPT ? 'uds' : 'g';
  const abierta = ef === 'abierta';
  const foto = its.reduce((m, x) => (!m || String(x.l.foto_at) < m ? String(x.l.foto_at) : m), '');
  const pill = (k, txt) => `<button class="pill ${_invt.sub === k ? 'on' : ''}" onclick="invtSub('${k}')">${txt}</button> `;
  let h = `<div class="card"><div class="ctitle">${pmEsc(t.numero)} · ${t.tipo === 'total' ? 'Toma total (anual)' : 'Toma cíclica'}${t.anulado ? ' (ANULADA)' : ''}</div>` +
    `<div style="font-size:13px;line-height:1.6">Bodega <b>${pmEsc(_invNomBod(t.bodega_id))}</b> · Fecha <b>${pmEsc(t.fecha)}</b> · ${its.length} ítems · ${cont} contados · ${pmEsc(_invtEstadoTxt(t))}` +
    `${foto ? `<br>Saldos del sistema congelados el ${pmEsc(_invtFH(foto))}` : ''}${t.notas ? `<br>${pmEsc(t.notas)}` : ''}</div>` +
    `<div style="margin-top:8px"><button class="btn btn-sm btn-out" onclick="invtVolver()">← Lista de tomas</button> ` + pill('hoja', '📋 Hoja de conteo') +
    (abierta ? pill('conteo', '✍️ Grabar conteos') : '') + (ef === 'confirmada' || ef === 'ajustada' ? pill('var', '📊 Variación') : '') + `</div></div>`;
  if (_invt.sub === 'var') return h + _invtHtmlVar(t, its, ef);
  if (_invt.sub === 'conteo') {
    const fila = x => `<tr><td class="l" data-l="Código">${pmEsc(x.cod)}</td><td class="l" data-l="${esPT ? 'Producto' : 'Material'}">${pmEsc(x.nombre)}</td>` +
      `<td data-l="Conteo (${uni})"><input type="number" inputmode="decimal" min="0" step="any" class="invt-in" id="invt-c-${x.l.id}" value="${x.l.conteo == null ? '' : x.l.conteo}" style="width:130px;text-align:right" ${abierta ? '' : 'disabled'} onkeydown="invtEnter(event)"> ${uni}</td></tr>`;
    h += `<div class="card"><div class="row"><div class="col" style="flex:2"><div style="font-size:12px;color:var(--cream2)">Anotá lo que contaste de cada ítem (${esPT ? 'unidades' : 'gramos'}). Un <b>0</b> es un conteo válido; si lo dejás vacío queda «sin contar» y no se ajusta. Con Enter pasás al siguiente.</div></div>${_invOrdenBtns()}</div></div>` +
      `<div class="card"><div class="ctitle">${its.length} ítems · ${cont} contados</div><div style="overflow-x:auto"><table class="inv-t inv-lt"><thead><tr><th class="l">Código</th><th class="l">${esPT ? 'Producto' : 'Material'}</th><th>Conteo (${uni})</th></tr></thead><tbody>` +
      _invtFilasAgrupadas(its, esPT, 3, fila) + '</tbody></table></div></div>' +
      `<div class="inv-barra" style="margin:6px 0 14px"><button class="btn btn-out" onclick="invtGrabarConteos()">Guardar conteos</button> <button class="btn btn-gold" onclick="invtConfirmar()">Confirmar conteo → ver variación</button> <button class="btn btn-out" onclick="invtSub('hoja')">Ver la hoja</button></div>`;
  } else {
    const fila = x => `<tr><td class="l" data-l="Código">${pmEsc(x.cod)}</td><td class="l" data-l="${esPT ? 'Producto' : 'Material'}">${pmEsc(x.nombre)}</td><td data-l="Unidad">${uni}</td><td data-l="Conteo" style="min-width:140px;border:1px solid var(--bdr)">&nbsp;</td></tr>`;
    h += `<div class="card"><div class="row"><div class="col" style="flex:2"><div style="font-size:12px;color:var(--cream2)">Esta es la hoja para contar: no muestra el saldo del sistema (conteo a ciegas). Imprimirla es opcional.</div></div>${_invOrdenBtns()}</div>` +
      `<div style="margin-top:8px"><button class="btn btn-sm btn-out" onclick="invtImprimir('${t.id}')">🖨 Imprimir</button> ${abierta ? `<button class="btn btn-gold" onclick="invtSub('conteo')">Grabar conteos →</button>` : ''}</div></div>` +
      `<div class="card"><div class="ctitle">${its.length} ítems por contar</div><div style="overflow-x:auto"><table class="inv-t inv-lt"><thead><tr><th class="l">Código</th><th class="l">${esPT ? 'Producto' : 'Material'}</th><th>Unidad</th><th>Conteo</th></tr></thead><tbody>` +
      _invtFilasAgrupadas(its, esPT, 4, fila) + '</tbody></table></div></div>';
  }
  return h;
}

// ── Variación: conteo físico − saldo congelado, en unidades y a costo estándar congelado ──
function invtSoloVar(v) { _invt.soloVar = !!v; invtRender(); }
function _invtHtmlVar(t, its, ef) {
  const esPT = _invEsPT(t.bodega_id), uni = esPT ? 'uds' : 'g', edita = ef === 'confirmada';
  const cta = typeof CONT_CTA_VAR_INV !== 'undefined' ? CONT_CTA_VAR_INV : '5117';
  const vis = its.filter(x => !_invt.soloVar || x.l.conteo == null || _invtDelta(x.l) !== 0);
  const fila = x => {
    const l = x.l, v = _invtDelta(l), val = v == null ? null : v * Number(l.costo_std || 0);
    return `<tr><td class="l" data-l="Código">${pmEsc(x.cod)}</td><td class="l" data-l="${esPT ? 'Producto' : 'Material'}">${pmEsc(x.nombre)}</td>` +
      `<td data-l="Saldo congelado">${_invQ(t.bodega_id, l.saldo_foto)}</td>` +
      `<td data-l="Conteo (${uni})"><input type="number" inputmode="decimal" min="0" step="any" class="invt-in" id="invt-v-${l.id}" value="${l.conteo == null ? '' : l.conteo}" style="width:120px;text-align:right" ${edita ? '' : 'disabled'} oninput="invtRecalc()" onkeydown="invtEnter(event)"></td>` +
      `<td id="invt-vu-${l.id}" class="${v < 0 ? 'inv-neg' : ''}" data-l="Variación (${uni})">${v == null ? '—' : _invtUnS(t.bodega_id, v)}</td>` +
      `<td data-l="Costo estándar">₡${_invN(l.costo_std, 2)} /${esPT ? 'ud' : 'g'}</td>` +
      `<td id="invt-vc-${l.id}" class="${val < 0 ? 'inv-neg' : ''}" data-l="Variación en costo">${val == null ? '—' : _invtMon(val)}</td></tr>`;
  };
  const d = t.ajuste_doc_id ? _invById(_inv.docs, t.ajuste_doc_id) : null;
  let h = `<div class="card"><div class="row"><div class="col" style="flex:2"><div style="font-size:12px;color:var(--cream2)">Variación = conteo físico − saldo del sistema congelado al crear la toma, valorada al costo estándar congelado.` +
    `${esPT ? ' El producto terminado se valora al estándar completo (materiales + mano de obra + carga fabril).' : ''}` +
    `${edita ? ' Podés <b>corregir el conteo</b> aquí mismo; lo vacío queda sin contar y no se ajusta.' : ''}</div></div>${_invOrdenBtns()}` +
    `<div class="col"><label>Mostrar</label><label style="font-weight:400"><input type="checkbox" ${_invt.soloVar ? 'checked' : ''} onchange="invtSoloVar(this.checked)"> Solo con variación</label></div></div></div>`;
  h += `<div class="card"><div class="ctitle">Resumen</div><div class="row">` +
    `<div class="col"><label>Sobrantes</label><div style="font-size:18px;font-weight:700" id="invt-t-sob">—</div></div>` +
    `<div class="col"><label>Faltantes</label><div style="font-size:18px;font-weight:700" id="invt-t-fal">—</div></div>` +
    `<div class="col"><label>Neto (al costo estándar)</label><div style="font-size:18px;font-weight:700" id="invt-t-net">—</div></div>` +
    `<div class="col"><label>Sin contar (no se ajustan)</label><div style="font-size:18px;font-weight:700" id="invt-t-sin">—</div></div></div></div>`;
  h += `<div class="card"><div class="ctitle">${vis.length} ítems</div><div style="overflow-x:auto"><table class="inv-t inv-lt"><thead><tr><th class="l">Código</th><th class="l">${esPT ? 'Producto' : 'Material'}</th><th>Saldo congelado</th><th>Conteo (${uni})</th><th>Variación (${uni})</th><th>Costo estándar</th><th>Variación en costo</th></tr></thead><tbody>` +
    (_invtFilasAgrupadas(vis, esPT, 7, fila) || '<tr><td colspan="7" style="text-align:center;opacity:.6;padding:14px">Sin ítems</td></tr>') + '</tbody></table></div></div>';
  if (edita) {
    h += `<div class="card"><div class="row"><div class="col"><label>Fecha del ajuste</label><input type="date" id="invt-fa" value="${t.fecha}" min="${INV_ARRANQUE}"></div>` +
      `<div class="col" style="flex:3"><div style="font-size:12px;color:var(--cream2)">«Corregir inventario» crea un ajuste (+/−) con concepto «Ajuste por toma de inventario ${pmEsc(t.numero)}» y deja el inventario igual a lo contado. El monto va a contabilidad como costo: el faltante suma y el sobrante resta (cuenta ${cta} Variación de inventario).</div></div></div></div>` +
      `<div class="inv-barra" style="margin:6px 0 14px"><button class="btn btn-out" onclick="invtGuardarVar()">Guardar corrección de conteo</button> <button class="btn btn-gold" onclick="invtCorregir()">Corregir inventario</button> <button class="btn btn-out" onclick="invtImprimirVar('${t.id}')">🖨 Imprimir</button> <button class="btn btn-out" onclick="invtReabrir()">Reabrir conteo</button></div>`;
  } else {
    h += `<div class="card">Inventario corregido con el ajuste <b>${d ? pmEsc(d.numero) : '—'}</b>${d ? ' del ' + pmEsc(d.fecha) : ' (no hubo variaciones, no hizo falta ajuste)'}. Si necesitás deshacerlo, anulá el ajuste en Transacciones: la toma vuelve a quedar confirmada.</div>` +
      `<div class="inv-barra" style="margin:6px 0 14px"><button class="btn btn-out" onclick="invtImprimirVar('${t.id}')">🖨 Imprimir</button></div>`;
  }
  setTimeout(invtRecalc, 0);
  return h;
}
// Recalcula variación y totales mientras se corrige el conteo (sin guardar)
function invtRecalc() {
  const t = _invById(_invt.tomas, _invt.cur); if (!t) return;
  const set = (id, txt, neg) => { const e = document.getElementById(id); if (e) { e.textContent = txt; e.className = neg ? 'inv-neg' : ''; } };
  let sob = 0, fal = 0, sin = 0;
  _invt.lineas.filter(l => l.toma_id === t.id).forEach(l => {
    const inp = document.getElementById('invt-v-' + l.id); if (!inp) return;
    const raw = String(inp.value).trim().replace(',', '.'), n = Number(raw);
    if (raw === '' || !isFinite(n) || n < 0) { set('invt-vu-' + l.id, '—'); set('invt-vc-' + l.id, '—'); sin++; return; }
    let v = n - Number(l.saldo_foto || 0); if (Math.abs(v) < 0.0001) v = 0;
    const val = v * Number(l.costo_std || 0);
    set('invt-vu-' + l.id, _invtUnS(t.bodega_id, v), v < 0); set('invt-vc-' + l.id, _invtMon(val), val < 0);
    if (val > 0) sob += val; else if (val < 0) fal += val;
  });
  set('invt-t-sob', _invtMon(sob)); set('invt-t-fal', _invtMon(fal), fal < 0); set('invt-t-net', _invtMon(sob + fal), sob + fal < 0); set('invt-t-sin', String(sin));
}

function invtEnter(ev) {
  if (ev.key !== 'Enter') return;
  ev.preventDefault();
  const ins = Array.from(document.querySelectorAll('.invt-in')), i = ins.indexOf(ev.target);
  if (i >= 0 && ins[i + 1]) { ins[i + 1].focus(); ins[i + 1].select(); }
}
// Lee los conteos escritos en pantalla (prefijo del id) y devuelve solo los que cambiaron; null si alguno no es válido
function _invtLeerCambios(t, prefijo) {
  const cambios = [];
  for (const l of _invt.lineas.filter(x => x.toma_id === t.id)) {
    const el = document.getElementById(prefijo + l.id); if (!el) continue;
    const raw = String(el.value).trim().replace(',', '.'), v = raw === '' ? null : Number(raw);
    if (v !== null && (!isFinite(v) || v < 0)) { pmToast('Hay un conteo que no es un número válido (no puede ser negativo)', 'err'); if (el.focus) el.focus(); return null; }
    if (v !== (l.conteo == null ? null : Number(l.conteo))) cambios.push({ l, v });
  }
  return cambios;
}
async function _invtGuardarCambios(cambios) {
  for (let i = 0; i < cambios.length; i += 10) {
    await Promise.all(cambios.slice(i, i + 10).map(c => pmDB.update('inv_toma_lineas', c.l.id, { conteo: c.v, conteo_at: c.v == null ? null : new Date().toISOString() })));
  }
  await invtCargar();
}
async function invtGrabarConteos() {
  const t = _invById(_invt.tomas, _invt.cur);
  if (!t || _invtEstadoEf(t) !== 'abierta') { pmToast('Esta toma ya no admite conteos', 'err'); return; }
  const cambios = _invtLeerCambios(t, 'invt-c-'); if (cambios === null) return;
  if (!cambios.length) { pmToast('No hay conteos nuevos que guardar'); return; }
  try {
    await _invtGuardarCambios(cambios); invtRender();
    const ls = _invt.lineas.filter(l => l.toma_id === t.id);
    pmToast(`Conteos guardados · ${ls.filter(l => l.conteo != null).length} de ${ls.length} contados`);
  } catch (e) { pmToast('No se guardaron los conteos: ' + e.message, 'err'); }
}
// Confirmar el conteo: guarda lo pendiente, pasa la toma a «confirmada» y muestra la variación
async function invtConfirmar() {
  const t = _invById(_invt.tomas, _invt.cur);
  if (!t || _invtEstadoEf(t) !== 'abierta') { pmToast('Esta toma ya no admite conteos', 'err'); return; }
  const cambios = _invtLeerCambios(t, 'invt-c-'); if (cambios === null) return;
  try {
    if (cambios.length) await _invtGuardarCambios(cambios);
    const ls = _invt.lineas.filter(l => l.toma_id === t.id), n = ls.filter(l => l.conteo != null).length, sin = ls.length - n;
    if (!n) { pmToast('Grabá al menos un conteo antes de confirmar', 'err'); invtRender(); return; }
    if (sin && !confirm(`Hay ${sin} ítems marcados que están sin contar: NO se ajustarán. ¿Confirmar el conteo?`)) { invtRender(); return; }
    await pmDB.update('inv_tomas', t.id, { estado: 'confirmada', updated_at: new Date().toISOString() });
    await invtCargar(); _invt.sub = 'var'; pmToast('Conteo confirmado · revisá la variación'); invtRender();
  } catch (e) { pmToast('No se confirmó: ' + e.message, 'err'); }
}
async function invtGuardarVar() {
  const t = _invById(_invt.tomas, _invt.cur);
  if (!t || _invtEstadoEf(t) !== 'confirmada') { pmToast('Esta toma ya no admite correcciones de conteo', 'err'); return; }
  const cambios = _invtLeerCambios(t, 'invt-v-'); if (cambios === null) return;
  if (!cambios.length) { pmToast('No hay correcciones que guardar'); return; }
  try { await _invtGuardarCambios(cambios); invtRender(); pmToast('Conteo corregido'); }
  catch (e) { pmToast('No se guardó: ' + e.message, 'err'); }
}
async function invtReabrir() {
  const t = _invById(_invt.tomas, _invt.cur);
  if (!t || _invtEstadoEf(t) !== 'confirmada') return;
  if (t.estado === 'ajustada') { pmToast('El ajuste anterior está anulado: corregí el conteo aquí y volvé a corregir el inventario', 'err'); return; }
  try { await pmDB.update('inv_tomas', t.id, { estado: 'abierta', updated_at: new Date().toISOString() }); await invtCargar(); _invt.sub = 'conteo'; invtRender(); }
  catch (e) { pmToast('No se pudo reabrir: ' + e.message, 'err'); }
}
// Corregir inventario: UN ajuste por la variación congelada de cada ítem contado; el inventario queda igual a lo contado
async function invtCorregir() {
  const t = _invById(_invt.tomas, _invt.cur);
  if (!t || _invtEstadoEf(t) !== 'confirmada') { pmToast('Esta toma no está lista para corregir el inventario', 'err'); return; }
  const cambios = _invtLeerCambios(t, 'invt-v-'); if (cambios === null) return;
  const fe = document.getElementById('invt-fa'), fecha = fe && fe.value ? fe.value : t.fecha;
  if (fecha < INV_ARRANQUE) { pmToast('La fecha no puede ser anterior al arranque (' + INV_ARRANQUE + ')', 'err'); return; }
  try {
    if (cambios.length) await _invtGuardarCambios(cambios);
    const ls = _invt.lineas.filter(l => l.toma_id === t.id && l.conteo != null);
    const aj = ls.map(l => ({ l, v: _invtDelta(l) })).filter(x => x.v !== 0);
    const val = x => x.v * Number(x.l.costo_std || 0), sob = aj.reduce((a, x) => a + Math.max(val(x), 0), 0), fal = aj.reduce((a, x) => a + Math.min(val(x), 0), 0);
    if (typeof contMesCerrado === 'function') {
      const cie = await contMesCerrado(fecha);
      if (cie) { pmToast('El mes está cerrado (hasta el ' + cie + '): poné la fecha del ajuste dentro de un mes abierto y explicá a qué mes corresponde.', 'err', 7000); invtRender(); return; }
    }
    const msg = aj.length ? `Se va a corregir el inventario de ${_invNomBod(t.bodega_id)} con ${aj.length} ajustes (${_invtMon(sob)} sobrantes, ${_invtMon(fal)} faltantes, neto ${_invtMon(sob + fal)} al costo estándar). El inventario queda igual a lo contado y el monto va a contabilidad. ¿Continuar?`
      : 'No hay variaciones: la toma se cerrará sin crear ajuste. ¿Continuar?';
    if (!confirm(msg)) { invtRender(); return; }
    let docId = null;
    if (aj.length) {
      // por si un intento anterior alcanzó a crear el ajuste y falló al cerrar la toma: no se duplica
      const previo = (await pmDB.get('inv_docs', { origen_ref: t.numero, tipo: 'ajuste' }) || []).find(d => !d.anulado);
      if (previo) docId = previo.id;
      else {
        const n = await _corrSiguiente('inv_ajuste');
        if (!n) { pmToast('No pude asignar el número del ajuste', 'err'); return; }
        const d = await pmDB.insert('inv_docs', { numero: _corrFmt(n, 'AJU-'), tipo: 'ajuste', fecha, bodega_id: t.bodega_id, concepto: 'Ajuste por toma de inventario ' + t.numero,
          notas: 'Variación contra el saldo congelado de la toma ' + t.numero, origen_ref: t.numero, anulado: false });
        docId = Array.isArray(d) ? d[0].id : d.id;
        try {
          await pmDB.insert('inv_lineas', aj.map(x => ({ doc_id: docId, item_tipo: x.l.item_tipo, item_id: x.l.item_id, cantidad_g: x.v, costo_real_total: null, nota: 'inventario' })), false);
        } catch (e) { try { await pmDB.hardDeleteMany('inv_docs', [docId]); } catch (e2) { /* sin más */ } throw e; }
      }
    }
    await pmDB.update('inv_tomas', t.id, { estado: 'ajustada', ajuste_doc_id: docId, updated_at: new Date().toISOString() });
    await invInit('toma'); await invtCargar(); _invt.sub = 'var';
    pmToast(docId ? 'Inventario corregido con el ajuste ' + (_invById(_inv.docs, docId) || {}).numero : 'Toma cerrada sin variaciones'); invtRender();
  } catch (e) { pmToast('No se corrigió el inventario: ' + e.message, 'err', 7000); }
}

// Imprimir es opcional: abre la hoja en una ventana con el botón 🖨 (no lanza la impresora sola)
function invtImprimir(id) {
  const t = _invById(_invt.tomas, id); if (!t) return;
  const esPT = _invEsPT(t.bodega_id), its = _invtItemsToma(t), uni = esPT ? 'uds' : 'g';
  let n = 0;
  const fila = x => `<tr><td>${++n}</td><td class="l">${pmEsc(x.cod)}</td><td class="l">${pmEsc(x.nombre)}</td><td>${uni}</td><td class="c">&nbsp;</td></tr>`;
  const cuerpo = _invtFilasAgrupadas(its, esPT, 5, fila);
  const w = window.open('', '_blank'); if (!w) { pmToast('El navegador bloqueó la ventana: permite ventanas emergentes para imprimir', 'err'); return; }
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Hoja de conteo ${pmEsc(t.numero)}</title><style>
    body{font-family:Arial,sans-serif;font-size:12px;margin:18px;color:#111}h1{font-size:16px;margin:0 0 4px}.sub{color:#555;margin-bottom:10px}
    table{border-collapse:collapse;width:100%}th,td{padding:5px 6px;text-align:right;border-bottom:1px solid #ccc}th.l,td.l{text-align:left}th{font-size:11px;border-bottom:2px solid #333}
    td.c{border:1px solid #666;width:160px;height:26px}.inv-grp td{background:#eee;font-weight:700;text-align:left}.tb{margin-bottom:12px}.tb button{padding:7px 16px;font-size:14px}
    .firmas{margin-top:22px;display:flex;gap:40px}.firmas div{flex:1;border-top:1px solid #333;padding-top:4px;font-size:11px}@media print{.tb{display:none}}
  </style></head><body><div class="tb"><button onclick="window.print()">🖨 Imprimir / guardar PDF</button> <button onclick="window.close()">Cerrar</button></div>
  <h1>PanMaestro — Hoja de conteo · ${pmEsc(t.numero)}</h1><div class="sub">${t.tipo === 'total' ? 'Toma total (anual)' : 'Toma cíclica'} · Bodega ${pmEsc(_invNomBod(t.bodega_id))} · Fecha ${pmEsc(t.fecha)} · ${its.length} ítems · cantidades en ${esPT ? 'unidades' : 'gramos'}</div>
  <table><thead><tr><th>#</th><th class="l">Código</th><th class="l">${esPT ? 'Producto' : 'Material'}</th><th>Unidad</th><th>Conteo</th></tr></thead><tbody>${cuerpo}</tbody></table>
  <div class="firmas"><div>Contó</div><div>Revisó</div><div>Fecha y hora</div></div></body></html>`);
  w.document.close();
}

// Imprimir la variación es opcional: se abre en una ventana con el botón 🖨 (no lanza la impresora sola). Solo ítems contados.
function invtImprimirVar(id) {
  const t = _invById(_invt.tomas, id); if (!t) return;
  const esPT = _invEsPT(t.bodega_id), its = _invtItemsToma(t).filter(x => x.l.conteo != null);
  let n = 0, sob = 0, fal = 0;
  const fila = x => {
    const l = x.l, v = _invtDelta(l), val = v * Number(l.costo_std || 0); n++; if (val > 0) sob += val; else fal += val;
    return `<tr class="${v < 0 ? 'neg' : ''}"><td>${n}</td><td class="l">${pmEsc(x.cod)}</td><td class="l">${pmEsc(x.nombre)}</td><td>${_invQ(t.bodega_id, l.saldo_foto)}</td><td>${_invQ(t.bodega_id, l.conteo)}</td><td>${_invtUnS(t.bodega_id, v)}</td><td>₡${_invN(l.costo_std, 2)}</td><td>${_invtMon(val)}</td></tr>`;
  };
  const cuerpo = _invtFilasAgrupadas(its, esPT, 8, fila);
  const w = window.open('', '_blank'); if (!w) { pmToast('El navegador bloqueó la ventana: permite ventanas emergentes para imprimir', 'err'); return; }
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Variación ${pmEsc(t.numero)}</title><style>
    body{font-family:Arial,sans-serif;font-size:12px;margin:18px;color:#111}h1{font-size:16px;margin:0 0 4px}.sub{color:#555;margin-bottom:10px}
    table{border-collapse:collapse;width:100%}th,td{padding:4px 6px;text-align:right;border-bottom:1px solid #ccc}th.l,td.l{text-align:left}th{font-size:11px;border-bottom:2px solid #333}
    .neg td{color:#a00}.inv-grp td{background:#eee;font-weight:700;text-align:left}.tot{margin-top:12px;font-size:13px}.tb{margin-bottom:12px}.tb button{padding:7px 16px;font-size:14px}@media print{.tb{display:none}}
  </style></head><body><div class="tb"><button onclick="window.print()">🖨 Imprimir / guardar PDF</button> <button onclick="window.close()">Cerrar</button></div>
  <h1>PanMaestro — Variación de la toma ${pmEsc(t.numero)}</h1><div class="sub">${t.tipo === 'total' ? 'Toma total (anual)' : 'Toma cíclica'} · Bodega ${pmEsc(_invNomBod(t.bodega_id))} · Fecha ${pmEsc(t.fecha)} · ${pmEsc(_invtEstadoTxt(t))} · variación = conteo − saldo congelado, al costo estándar congelado</div>
  <table><thead><tr><th>#</th><th class="l">Código</th><th class="l">${esPT ? 'Producto' : 'Material'}</th><th>Saldo congelado</th><th>Conteo</th><th>Variación</th><th>Costo estándar</th><th>Variación en costo</th></tr></thead><tbody>${cuerpo}</tbody></table>
  <div class="tot">Sobrantes <b>${_invtMon(sob)}</b> · Faltantes <b>${_invtMon(fal)}</b> · Neto <b>${_invtMon(sob + fal)}</b></div></body></html>`);
  w.document.close();
}
