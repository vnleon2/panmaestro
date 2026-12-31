// costos_informe.js — Módulo de Costos · Informe de costo unitario (desglose completo por producto)
// Prefijo cstIc
// Depende de costos_unitarios.js (cstUnCalcular: el costo estándar por pieza del período elegido), costos_reportes.js (materiales de la receta con
// pmCostoReceta) y costos_budget.js (categorías de mercadeo de los productos).
//
// DISEÑO: SOLO LECTURA. Es una vista más de «Costo unitario» (Vista → Informe de costo unitario): no crea tablas ni cambia ningún costo.
//   Materiales = masa (harina, levadura, otros) + rellenos + coberturas + empaque
//   Costo de fábrica = materiales + mano de obra directa + carga fabril (CIF fijo y variable)
//   Costo estándar = costo de fábrica + gastos del período (venta, mercadeo y administración)
//   Utilidad neta = precio de venta (sin IVA) − costo estándar
// El desglose de materiales reparte el costo de materiales que ya calcula el estándar según el costo de cada línea de la receta (la masa con la
// merma de la receta; rellenos y coberturas ya traen la suya), de modo que la suma SIEMPRE cuadra con el costo estándar de la pantalla.
// Porcentajes: sobre el precio de venta y sobre el costo estándar. Clasificación: por categoría de mercadeo y, debajo, los productos
// por código (por defecto) o por nombre.

let _cstIcVer = 'valor';     // 'valor' (₡) | 'precio' (% s/ precio) | 'costo' (% s/ costo estándar)
let _cstIcSel = '';          // producto con la ficha abierta
let _cstIcBuscarTxt = '';
let _cstIcDatos = null;      // último cálculo (se recalcula al cambiar período o datos, no al buscar u ordenar)

const _CST_IC_LEVADURA = /levadur|yeast/i;

// Reparte el costo de materiales (sin empaque) de la pieza en masa (harina, levadura, prefermentos y subrecetas, otros), rellenos y coberturas
function cstIcMateriales(f, cache) {
  const z = { ok: false, harina: null, levadura: null, pref: null, otros: null, relleno: null, cobertura: null };
  if (f.mat === null || f.mat === undefined || !f.m || !f.m.ok || typeof pmCostoReceta !== 'function') return z;
  const r = f.m.receta;
  const c = pmCostoReceta(r, undefined, undefined, cache);
  if (!c || !(c.totalMerma > 0)) return z;
  const fm = pmFactorMerma(r.merma);   // la merma de la receta solo afecta a la masa; los rellenos y coberturas van sin merma
  const b = { harina: 0, levadura: 0, pref: 0, otros: 0, relleno: 0, cobertura: 0 };
  [...pmMasaAbierta(r, c, cache).lines, ...(c.lines || []).filter(l => l.isAddon)].forEach(l => {
    const costo = Number(l.cost) || 0;
    if (l.isAddon) b[l.tipo === 'cobertura' || l.tipo === 'pintura' ? 'cobertura' : 'relleno'] += costo;
    else if (l.flour) b.harina += costo * fm;
    else if (l.isSub) b.pref += costo * fm;   // subrecetas de la masa: biga, masa madre, poolish…
    else if (_CST_IC_LEVADURA.test(l.name || '')) b.levadura += costo * fm;
    else b.otros += costo * fm;   // el resto de los ingredientes de la masa
  });
  const k = f.mat / c.totalMerma;   // lleva el costo de la receta al costo de materiales de la pieza (peso del producto)
  return { ok: true, harina: b.harina * k, levadura: b.levadura * k, pref: b.pref * k, otros: b.otros * k, relleno: b.relleno * k, cobertura: b.cobertura * k };
}

function cstIcCalcular() {
  const r = cstUnCalcular();
  if (!r) return null;
  const cache = new Map();
  const per = typeof _cstPerActual === 'function' ? _cstPerActual() : null;
  const conStd = fn => (typeof pppConPreciosStd === 'function' ? pppConPreciosStd(per ? per.inicio : null, fn) : fn());
  const filas = r.filas.map(f => {
    const d = conStd(() => cstIcMateriales(f, cache));
    const masa = d.ok ? d.harina + d.levadura + d.pref + d.otros : null;
    const utilidad = f.precioSin !== null && f.precioSin !== undefined && f.total !== null && f.total !== undefined ? f.precioSin - f.total : null;
    return { p: f.p, f, d, masa, rel: d.ok ? d.relleno : null, cob: d.ok ? d.cobertura : null, emp: f.emp, mat: f.matEmp, mod: f.mod, fija: f.fija, vari: f.vari,
      carga: f.indirecto, fabrica: f.fabrica, gastos: f.gastos, total: f.total, precio: f.precioSin, utilidad, avisos: f.avisos };
  });
  return { r, filas };
}

// ── Formato ─────────────────────────────────────────────────
function _cstIcOk(x) { return x !== null && x !== undefined && isFinite(x); }
function _cstIcTxt(v, fila, ver) {
  if (!_cstIcOk(v)) return '—';
  if (ver === 'precio') return fila.precio > 0 ? _cstNum(v / fila.precio * 100, 1) + ' %' : '—';
  if (ver === 'costo') return fila.total > 0 ? _cstNum(v / fila.total * 100, 1) + ' %' : '—';
  return cstMoney(v, 2);
}

// Productos filtrados por la búsqueda, agrupados por categoría de mercadeo y ordenados por código o por nombre
function cstIcGrupos(filas) {
  const q = _cstIcBuscarTxt.toLowerCase().trim();
  const lista = filas.filter(x => !q || (x.p.nombre || '').toLowerCase().includes(q) || (x.p.codigo || '').toLowerCase().includes(q));
  const orden = pmOrdenGet('informe', 'codigo');
  const cats = typeof _cstBudCats !== 'undefined' ? _cstBudCats : [];
  const catDe = typeof _cstBudProdCat !== 'undefined' ? _cstBudProdCat : {};
  const grupos = [];
  const usadas = new Set();
  cats.forEach(c => {
    const l = lista.filter(x => catDe[x.p.id] === c.id);
    if (l.length) { grupos.push({ nombre: c.nombre, filas: pmOrdenarProds(l, orden, x => x.p.codigo, x => x.p.nombre) }); l.forEach(x => usadas.add(x.p.id)); }
  });
  const resto = lista.filter(x => !usadas.has(x.p.id));
  if (resto.length) grupos.push({ nombre: 'Sin categoría de mercadeo', filas: pmOrdenarProds(resto, orden, x => x.p.codigo, x => x.p.nombre) });
  return grupos;
}

// ── Pantalla ────────────────────────────────────────────────
// Se llama desde cstUnRender cuando la vista es «informe»: la barra de controles se pinta una sola vez (para no perder el foco al buscar)
function cstIcRender(tabla) {
  _cstIcDatos = cstIcCalcular();
  if (!document.getElementById('cstic-cuerpo')) {
    const orden = pmOrdenGet('informe', 'codigo');
    tabla.innerHTML = `<div class="card"><div class="row" style="align-items:flex-end">` +
      `<div class="col"><label>Ver</label><select id="cstic-ver" onchange="cstIcSetVer(this.value)"><option value="valor">Valores (moneda)</option><option value="precio">% sobre el precio de venta</option><option value="costo">% sobre el costo estándar</option></select></div>` +
      `<div class="col"><label>Ordenar por</label><select id="cstic-orden" onchange="cstIcOrden(this.value)"><option value="codigo" ${orden === 'codigo' ? 'selected' : ''}>Código</option><option value="nombre" ${orden === 'nombre' ? 'selected' : ''}>Nombre</option></select></div>` +
      `<div class="col" style="flex:2"><label>Buscar</label><input type="text" id="cstic-buscar" placeholder="Código o nombre del pan" oninput="cstIcBuscar(this.value)"></div>` +
      `<div class="col sm" style="flex:none"><button class="btn btn-out btn-sm" onclick="cstIcImprimir()">🖨 Imprimir</button> <button class="btn btn-out btn-sm" onclick="cstIcExportar()">⬇ CSV</button></div>` +
      `</div></div><div id="cstic-cuerpo"></div>`;
  }
  const sv = document.getElementById('cstic-ver'); if (sv) sv.value = _cstIcVer;
  const bq = document.getElementById('cstic-buscar'); if (bq) bq.value = _cstIcBuscarTxt;
  cstIcCuerpo();
}

function cstIcSetVer(v) { _cstIcVer = v === 'precio' || v === 'costo' ? v : 'valor'; cstIcCuerpo(); }
function cstIcOrden(v) { pmOrdenSet('informe', v); cstIcCuerpo(); }
function cstIcBuscar(v) { _cstIcBuscarTxt = String(v || ''); cstIcCuerpo(); }
function cstIcVerFicha(id) {
  _cstIcSel = _cstIcSel === id ? '' : id;
  cstIcCuerpo();
  if (_cstIcSel) { const el = document.getElementById('cstic-ficha'); if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }
}

function cstIcCuerpo() {
  const cuerpo = document.getElementById('cstic-cuerpo');
  if (!cuerpo) return;
  if (!_cstIcDatos) { cuerpo.innerHTML = _cstPh('🏷️', 'Elegí un período para calcular el costo estándar'); return; }
  const sel = _cstIcSel ? _cstIcDatos.filas.find(x => x.p.id === _cstIcSel) : null;
  cuerpo.innerHTML = (sel ? cstIcFichaHtml(sel) : '') + cstIcListadoHtml();
}

function cstIcListadoHtml() {
  const ver = _cstIcVer;
  const grupos = cstIcGrupos(_cstIcDatos.filas);
  const th = 'padding:6px 8px;text-align:right;font-size:11px;white-space:nowrap';
  const td = 'padding:5px 8px;text-align:right;white-space:nowrap';
  const bgH = 'background:linear-gradient(rgba(128,128,128,.10),rgba(128,128,128,.10)),var(--card,#fff);';
  const sep = 'border-left:1px solid var(--bdr)';
  const neg = x => (_cstIcOk(x) && x < 0 ? 'color:#b91c1c;' : '');
  const N = 20;
  let h = `<div style="overflow-x:auto"><table style="border-collapse:collapse;width:100%;font-size:12px"><thead><tr style="border-bottom:1px solid var(--bdr)">` +
    `<th style="${th};text-align:left">Código</th><th style="${th};text-align:left">Producto</th>` +
    `<th style="${th};${sep}">Harina</th><th style="${th}">Levadura</th><th style="${th}" title="Subrecetas de la masa: biga, masa madre, poolish…">Prefermentos</th><th style="${th}">Otros de la masa</th><th style="${th}">Rellenos</th><th style="${th}">Coberturas</th><th style="${th}">Empaque</th>` +
    `<th style="${th};${bgH}">MATERIALES</th>` +
    `<th style="${th};${sep}">Mano de obra</th><th style="${th}">CIF fijo</th><th style="${th}">CIF variable</th><th style="${th}" title="CIF fijo + CIF variable">Carga fabril</th>` +
    `<th style="${th};${sep};${bgH}">COSTO DE FÁBRICA</th><th style="${th}" title="Venta, mercadeo y administración imputados por kg de masa">Gastos</th>` +
    `<th style="${th};${bgH}">COSTO ESTÁNDAR</th>` +
    `<th style="${th};${sep}" title="Precio del maestro, sin IVA">Precio (sin IVA)</th><th style="${th};${bgH}">UTILIDAD NETA</th><th style="${th}">% util. s/ precio</th></tr></thead><tbody>`;
  if (!grupos.length) h += `<tr><td colspan="${N}" style="padding:14px;color:var(--cream2)">No hay productos para mostrar.</td></tr>`;
  grupos.forEach(g => {
    h += `<tr><td colspan="${N}" style="padding:9px 8px 3px;font-size:11px;font-weight:700;color:var(--gold,#b8860b);text-transform:uppercase">${pmEsc(g.nombre)}</td></tr>`;
    g.filas.forEach(x => {
      const T = v => _cstIcTxt(v, x, ver);
      const aviso = x.avisos.length ? ` <span style="color:#b45309;cursor:help" title="${pmEsc('Costo incompleto: ' + x.avisos.join('; '))}">⚠</span>` : '';
      const pu = _cstIcOk(x.utilidad) && x.precio > 0 ? _cstNum(x.utilidad / x.precio * 100, 1) + ' %' : '—';
      h += `<tr style="border-bottom:1px solid var(--bdr)"><td style="${td};text-align:left;color:var(--cream2)">${pmEsc(x.p.codigo || '')}</td>` +
        `<td style="${td};text-align:left;cursor:pointer" onclick="cstIcVerFicha('${x.p.id}')" title="Ver la ficha de costo">${_cstIcSel === x.p.id ? '▾' : '▸'} ${pmEsc(x.p.nombre)}${aviso}</td>` +
        `<td style="${td};${sep}">${T(x.d.harina)}</td><td style="${td}">${T(x.d.levadura)}</td><td style="${td}">${T(x.d.pref > 0 ? x.d.pref : null)}</td><td style="${td}">${T(x.d.otros)}</td><td style="${td}">${T(x.rel)}</td><td style="${td}">${T(x.cob)}</td><td style="${td}">${T(x.emp)}</td>` +
        `<td style="${td};font-weight:700;${bgH}">${T(x.mat)}</td>` +
        `<td style="${td};${sep}">${T(x.mod)}</td><td style="${td}">${T(x.fija)}</td><td style="${td}">${T(x.vari)}</td><td style="${td};font-weight:700">${T(x.carga)}</td>` +
        `<td style="${td};font-weight:700;${sep};${bgH}">${T(x.fabrica)}</td><td style="${td}">${T(x.gastos)}</td>` +
        `<td style="${td};font-weight:800;${bgH}">${T(x.total)}</td>` +
        `<td style="${td};${sep}">${T(x.precio)}</td><td style="${td};font-weight:800;${bgH}${neg(x.utilidad)}">${T(x.utilidad)}</td><td style="${td};${neg(x.utilidad)}">${pu}</td></tr>`;
    });
  });
  h += `</tbody></table></div>` +
    `<div style="font-size:11px;color:var(--cream2);margin:6px 2px 0">Toca un producto para abrir su ficha. Materiales = masa + rellenos + coberturas + empaque. Costo de fábrica = materiales + mano de obra + carga fabril. Costo estándar = costo de fábrica + gastos del período. ` +
    `Los precios son sin IVA. Prefermentos = subrecetas de la masa (biga, masa madre…); solo tienen valor en los panes que las usan.</div>`;
  return h;
}

// Ficha de un producto: el desglose vertical completo con % sobre el precio y % sobre el costo estándar
function cstIcFichaHtml(x) {
  const f = x.f, d = x.d;
  const per = typeof _cstPerActual === 'function' ? _cstPerActual() : null;
  const th = 'padding:6px 10px;text-align:right;font-size:11px;white-space:nowrap;color:var(--cream2)';
  const td = 'padding:4px 10px;text-align:right;white-space:nowrap;font-family:\'DM Mono\',monospace;font-size:12px';
  const bg = 'background:rgba(128,128,128,.10);';
  const pP = v => (_cstIcOk(v) && x.precio > 0 ? _cstNum(v / x.precio * 100, 1) + ' %' : '—');
  const pC = v => (_cstIcOk(v) && x.total > 0 ? _cstNum(v / x.total * 100, 1) + ' %' : '—');
  const M = v => (_cstIcOk(v) ? cstMoney(v, 2) : '—');
  // k: 'h' encabezado, 'd' detalle (con sangría), 'l' línea, 'T' total
  const fila = (k, t, v) => {
    if (k === 'h') return `<tr><td colspan="4" style="padding:10px 10px 2px;font-size:11px;font-weight:700;color:var(--gold,#b8860b);text-transform:uppercase">${t}</td></tr>`;
    const tot = k === 'T';
    const neg = tot && _cstIcOk(v) && v < 0 ? 'color:#b91c1c;' : '';
    return `<tr style="border-bottom:1px solid var(--bdr);${tot ? bg + 'font-weight:700;' : ''}"><td style="padding:4px 10px;${k === 'd' ? 'padding-left:28px;color:var(--cream2);' : ''}">${t}</td>` +
      `<td style="${td};${neg}">${M(v)}</td><td style="${td};${neg}">${pP(v)}</td><td style="${td};${neg}">${pC(v)}</td></tr>`;
  };
  const masaTxt = f.kgPz > 0 ? _cstNum(f.kgPz * 1000, 0) + ' g de masa cruda' : 'sin masa por pieza';
  const pesoTxt = Number(x.p.peso_g) > 0 ? _cstNum(Number(x.p.peso_g), 0) + ' g' : '—';
  const desglose = d.ok;
  return `<div id="cstic-ficha" class="card" style="margin-bottom:12px">` +
    `<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;flex-wrap:wrap"><div><div class="ctitle" style="margin:0">${pmEsc((x.p.codigo ? x.p.codigo + ' · ' : '') + x.p.nombre)}</div>` +
    `<div style="font-size:11px;color:var(--cream2);margin-top:2px">Peso del pan: <b>${pesoTxt}</b> · ${masaTxt}${f.m && f.m.ok ? ' · receta ' + pmEsc(f.m.receta.code) : ''}${per ? ' · período ' + pmEsc(per.codigo) + ' (' + pmEsc(per.estado) + ')' : ''}</div></div>` +
    `<button class="btn btn-out btn-sm" onclick="cstIcVerFicha('${x.p.id}')">✕ Cerrar</button></div>` +
    `<div style="overflow-x:auto;margin-top:6px"><table style="border-collapse:collapse;width:100%;min-width:420px;font-size:12px"><thead><tr style="border-bottom:1px solid var(--bdr)">` +
    `<th style="${th};text-align:left">Concepto</th><th style="${th}">Costo por pieza</th><th style="${th}">% s/ precio</th><th style="${th}">% s/ costo</th></tr></thead><tbody>` +
    fila('h', 'Materiales') +
    (desglose ? fila('d', 'Harina', d.harina) + fila('d', 'Levadura', d.levadura) + (d.pref > 0 ? fila('d', 'Prefermentos y subrecetas', d.pref) : '') + fila('d', 'Otros ingredientes de la masa', d.otros) : '') +
    fila('l', 'Masa', x.masa) + fila('l', 'Rellenos', x.rel) + fila('l', 'Coberturas', x.cob) + fila('l', 'Empaque', x.emp) + fila('T', 'Total materiales', x.mat) +
    fila('h', 'Conversión') +
    fila('l', 'Mano de obra directa', x.mod) + fila('d', 'CIF fijo', x.fija) + fila('d', 'CIF variable', x.vari) + fila('l', 'Carga fabril', x.carga) +
    fila('T', 'Costo de fábrica', x.fabrica) +
    fila('h', 'Gastos del período') + fila('l', 'Venta, mercadeo y administración', x.gastos) +
    fila('T', 'Costo estándar', x.total) +
    fila('h', 'Resultado') + fila('l', 'Precio de venta (sin IVA)', x.precio) + fila('T', 'Utilidad neta', x.utilidad) +
    `</tbody></table></div>` +
    (x.avisos.length ? `<div style="font-size:12px;margin-top:6px;color:#b45309">${x.avisos.map(a => '⚠ ' + pmEsc(a)).join('<br>')}</div>` : '') + `</div>`;
}

// ── Exportar e imprimir ─────────────────────────────────────
function _cstIcNum(n, dec) { return _cstIcOk(n) ? String(Number(Number(n).toFixed(dec === undefined ? 4 : dec))) : ''; }

function cstIcCsv() {
  const per = typeof _cstPerActual === 'function' ? _cstPerActual() : null;
  const esc = s => '"' + String(s === null || s === undefined ? '' : s).replace(/"/g, '""') + '"';
  const cab = ['categoria', 'codigo', 'producto', 'harina', 'levadura', 'prefermentos', 'otros_masa', 'masa', 'rellenos', 'coberturas', 'empaque', 'materiales', 'mano_obra', 'cif_fijo', 'cif_variable',
    'carga_fabril', 'costo_fabrica', 'gastos', 'costo_estandar', 'precio_sin_iva', 'utilidad_neta', 'pct_utilidad_s_precio', 'periodo', 'estado_periodo', 'observaciones'];
  const lineas = [cab.join(',')];
  cstIcGrupos(_cstIcDatos ? _cstIcDatos.filas : []).forEach(g => g.filas.forEach(x => {
    lineas.push([esc(g.nombre), esc(x.p.codigo), esc(x.p.nombre), _cstIcNum(x.d.harina), _cstIcNum(x.d.levadura), _cstIcNum(x.d.pref), _cstIcNum(x.d.otros), _cstIcNum(x.masa), _cstIcNum(x.rel), _cstIcNum(x.cob),
      _cstIcNum(x.emp), _cstIcNum(x.mat), _cstIcNum(x.mod), _cstIcNum(x.fija), _cstIcNum(x.vari), _cstIcNum(x.carga), _cstIcNum(x.fabrica), _cstIcNum(x.gastos), _cstIcNum(x.total),
      _cstIcNum(x.precio, 2), _cstIcNum(x.utilidad), _cstIcOk(x.utilidad) && x.precio > 0 ? _cstIcNum(x.utilidad / x.precio * 100, 2) : '',
      esc(per ? per.codigo : ''), esc(per ? per.estado : ''), esc(x.avisos.join(' | '))].join(','));
  }));
  return lineas.join('\r\n');
}

function cstIcExportar() {
  if (!_cstIcDatos) { pmToast('Elegí un período', 'err'); return; }
  const per = typeof _cstPerActual === 'function' ? _cstPerActual() : null;
  const blob = new Blob(['﻿' + cstIcCsv()], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `informe_costo_unitario_${per ? per.codigo : 'periodo'}_${pmHoy()}.csv`;
  document.body.appendChild(a); a.click(); document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

function cstIcImprimir() {
  const cuerpo = document.getElementById('cstic-cuerpo');
  if (!cuerpo || !_cstIcDatos) { pmToast('Elegí un período', 'err'); return; }
  const per = typeof _cstPerActual === 'function' ? _cstPerActual() : null;
  const w = window.open('', '_blank');
  if (!w) { pmToast('El navegador bloqueó la ventana — permití ventanas emergentes para imprimir', 'err'); return; }
  w.document.open();
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Informe de costo unitario</title>
<style>:root{--bdr:#ccc;--cream2:#555;--gold:#7a5c00;--card:#fff}body{font-family:Arial,sans-serif;font-size:11px;margin:14px;color:#111}h1{font-size:16px;margin:0 0 2px}.s{color:#555;margin-bottom:10px}
table{border-collapse:collapse}button{display:none}@media print{body{margin:6mm}}</style></head><body>
<h1>Informe de costo unitario</h1><div class="s">${per ? 'Período ' + pmEsc(per.codigo) + ' · ' + pmEsc(per.estado) + ' · ' : ''}${pmEsc(pmHoy())}</div>${cuerpo.innerHTML}</body></html>`);
  w.document.close();
  setTimeout(() => { try { w.focus(); w.print(); } catch (e) { /* el usuario puede imprimir a mano */ } }, 300);
}
