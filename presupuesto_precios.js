// presupuesto_precios.js — Finanzas · Presupuesto · Precios de venta (matriz de 12 meses) y margen contra el costo estándar (prefijo ppv).
// 1) MATRIZ de precios: un precio por pan y por mes (sin IVA, como el maestro del producto). Es la base de la venta presupuestada en colones
//    (unidades del Budget × precio del mes). Se siembra con el precio de lista actual. Con el presupuesto del año aprobado queda congelado
//    (la base lo bloquea): solo cambia con una budget review.
// 2) MARGEN: compara, por pan y por mes, el precio de la matriz con el costo estándar congelado de la versión (pres_corrida_std) y calcula el margen.
// Categoría de mercadeo primero y debajo los panes (por código o por nombre). Todo a 2 decimales.

let _ppv = { map: {}, ids: {}, cargado: false };   // cache global: 'producto_id|AAAA-MM' → precio / id de la fila
const _ppvS = { anio: new Date().getFullYear(), vista: 'matriz', mes: '', rev: null, obj: 40, q: '', datos: null, cargando: false };
const _ppvN = v => (v === null || v === undefined || v === '' || isNaN(Number(v))) ? null : Number(v);
const _ppvF = v => { const n = _ppvN(v); return n === null ? '—' : n.toLocaleString('es-CR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); };
const _ppvU = v => { const n = _ppvN(v); return n === null ? '—' : n.toLocaleString('es-CR', { maximumFractionDigits: 2 }); };
const PPV_MN = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

// ── Cache de precios (lo usan también los Resultados presupuestados y la corrida del presupuesto) ──
async function ppvCargar() {
  _ppv = { map: {}, ids: {}, cargado: false };
  try {
    const rows = (await pmDB.get('pres_precio_venta', {}, '*&limit=20000')) || [];
    rows.forEach(r => { const k = r.producto_id + '|' + String(r.mes).slice(0, 7); _ppv.map[k] = Number(r.precio); _ppv.ids[k] = r.id; });
    _ppv.cargado = true;
  } catch (e) { console.warn('[ppvCargar]', e.message); }
}
// Precio sin IVA presupuestado de un pan en un mes (AAAA-MM); null si no hay en la matriz
function ppvPrecioMes(productoId, ym) { const v = _ppv.map[productoId + '|' + ym]; return v > 0 ? v : null; }

// ── Cálculos puros ──
// Margen de un pan: precio (sin IVA) contra el costo estándar total y contra el costo de fábrica
function ppvMargen(precio, total, fabrica) {
  const p = _ppvN(precio), t = _ppvN(total), f = _ppvN(fabrica);
  if (!(p > 0) || t === null) return { margen: null, pct: null, brutoPct: null };
  return { margen: p - t, pct: (p - t) / p * 100, brutoPct: f !== null ? (p - f) / p * 100 : null };
}

// Agrupa por categoría de mercadeo (por su orden) y dentro por código o nombre
function ppvAgrupar(prods, cats, rel, modo, filtro) {
  const catDe = {}; (rel || []).forEach(x => { catDe[x.producto_id] = x.categoria_id; });
  const catPor = {}; (cats || []).forEach(c => { catPor[c.id] = c; });
  const q = String(filtro || '').trim().toLowerCase();
  const grupos = {};
  (prods || []).forEach(p => {
    if (q && !(String(p.codigo || '').toLowerCase().includes(q) || String(p.nombre || '').toLowerCase().includes(q))) return;
    const cid = catDe[p.id] && catPor[catDe[p.id]] ? catDe[p.id] : '_sin';
    const g = grupos[cid] = grupos[cid] || { cat: cid === '_sin' ? { nombre: 'Sin categoría', orden: 9999 } : catPor[cid], filas: [] };
    g.filas.push(p);
  });
  return Object.values(grupos)
    .sort((a, b) => (Number(a.cat.orden) || 0) - (Number(b.cat.orden) || 0) || String(a.cat.nombre).localeCompare(String(b.cat.nombre), 'es'))
    .map(g => { g.filas = (typeof pmOrdenarProds === 'function' ? pmOrdenarProds(g.filas, modo) : g.filas); return g; });
}

// ¿El presupuesto del año está congelado? (hay una versión aprobada y ninguna más nueva en borrador) — igual que la base
function ppvCongelado(revs) {
  const vig = (revs || []).filter(r => !r.anulada);
  const apr = vig.filter(r => r.estado === 'aprobada').reduce((m, r) => Math.max(m, Number(r.version) || 0), 0);
  if (!apr) return false;
  return !vig.some(r => r.estado === 'borrador' && Number(r.version) > apr);
}

// Filas del cuadro de margen de un mes: precio de la matriz (o lista si falta) contra el costo estándar congelado
function ppvFilasMargen(prods, std, uni, ym, obj) {
  const sPor = {}; (std || []).forEach(s => { sPor[s.producto_id] = s; });
  return (prods || []).map(p => {
    const s = sPor[p.id] || null;
    const pm = ppvPrecioMes(p.id, ym), precio = pm || _ppvN(p.precio_full), deLista = !pm;
    const m = ppvMargen(precio, s ? s.total : null, s ? s.fabrica : null);
    const un = uni ? (_ppvN(uni[p.id]) || 0) : 0;
    const completo = !!s && _ppvN(s.total) !== null;
    return Object.assign({}, p, { precio, deLista, total: s ? _ppvN(s.total) : null, fabrica: s ? _ppvN(s.fabrica) : null, completo,
      margen: m.margen, pct: m.pct, brutoPct: m.brutoPct, un, venta: precio > 0 ? un * precio : 0,
      costo: completo ? un * Number(s.total) : 0, bajoObj: m.pct !== null && m.pct < obj });
  });
}

function ppvCsv(grupos, ym) {
  const num = v => { const n = _ppvN(v); return n === null ? '' : n.toFixed(2).replace('.', ','); };
  const l = [['mes', 'categoria', 'codigo', 'producto', 'precio_sin_iva', 'costo_estandar', 'margen', 'margen_pct_sobre_precio', 'margen_bruto_pct', 'unidades', 'venta_presupuestada', 'costo_estandar_total', 'margen_total'].join(';')];
  grupos.forEach(g => g.filas.forEach(f => {
    l.push([ym, g.cat.nombre, f.codigo, f.nombre, num(f.precio), num(f.total), num(f.margen), num(f.pct), num(f.brutoPct), num(f.un), num(f.venta), num(f.costo), num(f.completo ? f.venta - f.costo : null)]
      .map(x => '"' + String(x == null ? '' : x).replace(/"/g, '""') + '"').join(';'));
  }));
  return l.join('\r\n');
}

// ── Pantalla ──
async function ppvInit() { if (!_ppvS.mes) _ppvS.mes = new Date().getFullYear() === _ppvS.anio ? new Date().toISOString().slice(0, 7) : _ppvS.anio + '-01'; _ppvS.datos = null; ppvRender(); await ppvCargarPantalla(); }
async function ppvSetAnio(v) { const a = parseInt(v, 10); if (!(a > 2000)) return; _ppvS.anio = a; _ppvS.mes = a + '-' + (_ppvS.mes || '01').slice(5); _ppvS.rev = null; await ppvCargarPantalla(); }
async function ppvSetVista(v) { _ppvS.vista = v; await ppvCargarPantalla(); }
async function ppvSetMes(v) { _ppvS.mes = v; await ppvCargarPantalla(); }
async function ppvSetRev(v) { _ppvS.rev = v; await ppvCargarPantalla(); }
function ppvSetObj(v) { const n = Number(v); if (n >= 0 && n < 100) { _ppvS.obj = n; ppvRender(); } }
function ppvSetQ(v) { _ppvS.q = v; ppvRender(); }
function ppvOrden(v) { pmOrdenSet('ppv', v); ppvRender(); }

async function ppvCargarPantalla() {
  if (_ppvS.cargando) return;
  _ppvS.cargando = true;
  const d = { prods: [], cats: [], rel: [], revs: [], rev: null, congelado: false, std: [], uni: null, error: '' };
  try {
    await ppvCargar();
    const [prods, cats, rel, revs] = await Promise.all([
      pmDB.get('productos_terminados', {}, '*&limit=3000'), pmDB.get('categorias', { activo: true }), pmDB.get('producto_categoria'),
      pmDB.get('pres_revision', {}, `*&anio=eq.${_ppvS.anio}&anulada=eq.false&order=version.desc&limit=50`)]);
    d.prods = (prods || []).filter(p => p.activo !== false && Number(p.precio_full) > 0);
    d.cats = cats || []; d.rel = rel || []; d.revs = revs || [];
    d.congelado = ppvCongelado(d.revs);
    d.rev = d.revs.find(r => String(r.id) === String(_ppvS.rev)) || d.revs.find(r => r.estado === 'aprobada') || d.revs[0] || null;
    if (_ppvS.vista === 'margen' && d.rev) {
      const cor = ((await pmDB.get('pres_corrida', {}, `*&revision_id=eq.${d.rev.id}&limit=1`)) || [])[0];
      if (cor) {
        const [std, vs] = await Promise.all([
          pmDB.get('pres_corrida_std', {}, `*&corrida_id=eq.${cor.id}&limit=2000`),
          pmDB.get('pres_corrida_venta', {}, `producto_id,unidades&corrida_id=eq.${cor.id}&mes=eq.${_ppvS.mes}-01&limit=5000`)]);
        d.std = std || []; d.uni = {}; (vs || []).forEach(x => { d.uni[x.producto_id] = (d.uni[x.producto_id] || 0) + (Number(x.unidades) || 0); });
      }
    }
  } catch (e) { d.error = 'No se pudo cargar: ' + e.message; }
  _ppvS.datos = d; _ppvS.cargando = false; ppvRender();
}

// Edita un precio de la matriz (vacío = quitar el precio de ese mes)
async function ppvEditar(pid, ym, valor) {
  const v = String(valor).trim() === '' ? null : Number(String(valor).replace(',', '.'));
  if (v !== null && !(v >= 0)) { pmToast('Precio inválido', 'err'); return ppvRender(); }
  const k = pid + '|' + ym;
  try {
    if (v === null) { if (_ppv.ids[k]) await pmDB.hardDelete('pres_precio_venta', _ppv.ids[k]); delete _ppv.map[k]; delete _ppv.ids[k]; }
    else if (_ppv.ids[k]) { await pmDB.update('pres_precio_venta', _ppv.ids[k], { precio: v }); _ppv.map[k] = v; }
    else { const r = await pmDB.insert('pres_precio_venta', { producto_id: pid, mes: ym + '-01', precio: v }); if (r && r.id) _ppv.ids[k] = r.id; _ppv.map[k] = v; }
  } catch (e) { pmToast(e.message || 'No se pudo guardar', 'err'); await ppvCargarPantalla(); }
}

// Llena con el precio de lista actual los meses del año que no tienen precio
async function ppvCompletar() {
  const d = _ppvS.datos; if (!d || d.congelado) return;
  const filas = [];
  d.prods.forEach(p => { for (let m = 1; m <= 12; m++) { const ym = _ppvS.anio + '-' + String(m).padStart(2, '0'); if (!_ppv.map[p.id + '|' + ym]) filas.push({ producto_id: p.id, mes: ym + '-01', precio: Number(p.precio_full) }); } });
  if (!filas.length) { pmToast('Todos los meses ya tienen precio', 'ok'); return; }
  if (!confirm(`Se llenarán ${filas.length} celdas vacías de ${_ppvS.anio} con el precio de lista actual. ¿Continuar?`)) return;
  try { await pmDB.insert('pres_precio_venta', filas, false); pmToast('Precios completados', 'ok'); }
  catch (e) { pmToast(e.message || 'No se pudo completar', 'err'); }
  await ppvCargarPantalla();
}

function ppvDescargar() {
  const d = _ppvS.datos; if (!d) return;
  const g = ppvAgrupar(ppvFilasMargen(d.prods, d.std, d.uni, _ppvS.mes, _ppvS.obj), d.cats, d.rel, pmOrdenGet('ppv', 'codigo'), _ppvS.q);
  const blob = new Blob(['﻿' + ppvCsv(g, _ppvS.mes)], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `margen_presupuestado_${_ppvS.mes}.csv`;
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}

function ppvRender() {
  const el = document.getElementById('ppv-main'); if (!el) return;
  const d = _ppvS.datos;
  const esc = typeof pmEsc === 'function' ? pmEsc : (s => String(s == null ? '' : s));
  const TH = 'padding:4px 6px;text-align:right;border-bottom:1px solid var(--bdr);font-size:11px;white-space:nowrap';
  const TL = TH.replace('text-align:right', 'text-align:left');
  const meses = Array.from({ length: 12 }, (_, i) => _ppvS.anio + '-' + String(i + 1).padStart(2, '0'));
  const estTxt = r => r.estado === 'aprobada' ? '✅ aprobada · congelada' : r.estado === 'reemplazada' ? 'reemplazada' : 'borrador';
  const bar = `<div class="card"><div class="row" style="align-items:flex-end">
    <div class="col"><label>Año</label><input type="number" value="${_ppvS.anio}" min="2020" max="2100" onchange="ppvSetAnio(this.value)"></div>
    <div class="col"><label>Ver</label><select onchange="ppvSetVista(this.value)"><option value="matriz" ${_ppvS.vista === 'matriz' ? 'selected' : ''}>Matriz de precios de venta (12 meses)</option><option value="margen" ${_ppvS.vista === 'margen' ? 'selected' : ''}>Margen contra el costo estándar</option></select></div>
    ${_ppvS.vista === 'margen' ? `<div class="col"><label>Mes</label><select onchange="ppvSetMes(this.value)">${meses.map(ym => `<option value="${ym}" ${_ppvS.mes === ym ? 'selected' : ''}>${PPV_MN[Number(ym.slice(5)) - 1]} ${ym.slice(0, 4)}</option>`).join('')}</select></div>
    ${d && d.revs.length ? `<div class="col"><label>Costo estándar de la versión</label><select onchange="ppvSetRev(this.value)">${d.revs.map(r => `<option value="${r.id}" ${d.rev && String(d.rev.id) === String(r.id) ? 'selected' : ''}>V${r.version} · ${estTxt(r)}</option>`).join('')}</select></div>` : ''}
    <div class="col" style="flex:0"><label>Margen objetivo %</label><input type="number" style="width:80px" value="${_ppvS.obj}" min="0" max="99" onchange="ppvSetObj(this.value)"></div>` : ''}
    <div class="col">${pmOrdenSelHTML('ppv', 'codigo', 'ppvOrden')}</div>
    <div class="col"><label>Buscar pan</label><input type="text" value="${esc(_ppvS.q)}" placeholder="código o nombre" oninput="ppvSetQ(this.value)"></div>
    ${_ppvS.vista === 'margen' ? '<div class="col" style="flex:0"><button class="btn btn-out" onclick="ppvDescargar()">⬇ CSV</button></div>' : '<div class="col" style="flex:0"><button class="btn btn-out" onclick="ppvCompletar()">Completar vacíos con precio de lista</button></div>'}
    <div class="col" style="flex:0"><button class="btn btn-out" onclick="window.print()">🖨 Imprimir</button></div></div></div>`;
  if (!d) { el.innerHTML = bar + '<div class="ph">Cargando…</div>'; return; }
  if (d.error) { el.innerHTML = bar + `<div class="card" style="color:#B91C1C">${esc(d.error)}</div>`; return; }
  const modo = pmOrdenGet('ppv', 'codigo');
  const estado = `<div style="font-size:12px;margin-bottom:8px">${d.congelado ? '🔒 <b>Presupuesto ' + _ppvS.anio + ' aprobado y congelado</b>: los precios solo cambian con una budget review.' : 'Presupuesto ' + _ppvS.anio + ' sin aprobar (o con una budget review en curso): los precios se pueden editar.'}</div>`;

  if (_ppvS.vista === 'matriz') {
    const grupos = ppvAgrupar(d.prods, d.cats, d.rel, modo, _ppvS.q);
    const enc = `<tr><th style="${TL}">Código</th><th style="${TL}">Pan</th><th style="${TH}">Lista actual</th>${meses.map(ym => `<th style="${TH}">${PPV_MN[Number(ym.slice(5)) - 1]}</th>`).join('')}</tr>`;
    const cuerpo = grupos.map(g => `<tr><td colspan="${15}" style="${TL};font-weight:700;padding-top:12px;color:var(--gold,#b8860b)">${esc(g.cat.nombre)} <span style="font-weight:400;color:var(--cream2)">· ${g.filas.length} panes</span></td></tr>` +
      g.filas.map(p => `<tr><td style="${TL}">${esc(p.codigo)}</td><td style="${TL}">${esc(p.nombre)}</td><td style="${TH};color:var(--cream2)">${_ppvF(p.precio_full)}</td>` +
        meses.map(ym => { const v = _ppv.map[p.id + '|' + ym]; return `<td style="${TH}"><input type="number" step="0.01" min="0" style="width:78px;text-align:right;font-size:11px;padding:2px 4px" value="${v === undefined ? '' : v}" ${d.congelado ? 'disabled' : ''} onchange="ppvEditar('${p.id}','${ym}',this.value)"></td>`; }).join('') + '</tr>').join('')).join('');
    el.innerHTML = bar + `<div class="card">${estado}<div style="font-size:11px;color:var(--cream2);margin-bottom:6px">Precio de venta <b>sin IVA</b> por pan y por mes, en ₡. La venta presupuestada del mes es unidades del Budget × el precio de ese mes. Celda vacía = sin precio ese mes.</div>
      <div style="overflow-x:auto"><table style="border-collapse:collapse;width:100%">${enc}${cuerpo}</table></div></div>`;
    return;
  }

  if (!d.rev) { el.innerHTML = bar + `<div class="card">No hay versiones del presupuesto para ${_ppvS.anio}.</div>`; return; }
  if (!d.std.length) { el.innerHTML = bar + `<div class="card">La V${d.rev.version} de ${_ppvS.anio} no tiene costo estándar guardado: se congela al <b>aprobar</b> la versión.</div>`; return; }
  const filas = ppvFilasMargen(d.prods, d.std, d.uni, _ppvS.mes, _ppvS.obj);
  const grupos = ppvAgrupar(filas, d.cats, d.rel, modo, _ppvS.q);
  const enc = `<tr><th style="${TL}">Código</th><th style="${TL}">Pan</th><th style="${TH}">Precio sin IVA</th><th style="${TH}">Costo estándar</th><th style="${TH}">Margen ₡</th><th style="${TH};font-weight:700">Margen % s/precio</th><th style="${TH}">Margen bruto % (s/fábrica)</th><th style="${TH}">Unid.</th><th style="${TH}">Venta presup. ₡</th><th style="${TH}">Costo estándar ₡</th><th style="${TH};font-weight:700">Margen total ₡</th></tr>`;
  let tUn = 0, tV = 0, tC = 0, sinCosto = 0, deLista = 0;
  const tot = (v, c) => { const mt = v - c; return { mt, pct: v > 0 ? mt / v * 100 : null }; };
  const cuerpo = grupos.map(g => {
    let gu = 0, gv = 0, gc = 0;
    const fs = g.filas.map(f => {
      if (f.completo) { gu += f.un; gv += f.venta; gc += f.costo; } else if (f.un > 0) { sinCosto++; }
      if (f.deLista && f.un > 0) deLista++;
      const col = f.bajoObj ? 'color:#B91C1C' : '';
      return `<tr${f.completo ? '' : ' style="opacity:.6"'}><td style="${TL}">${esc(f.codigo)}</td><td style="${TL}">${esc(f.nombre)}${f.completo ? '' : ' <span style="color:#B91C1C;font-size:10px">sin costo estándar completo</span>'}</td>
        <td style="${TH}">${_ppvF(f.precio)}${f.deLista ? '*' : ''}</td><td style="${TH}">${_ppvF(f.total)}</td><td style="${TH};${col}">${_ppvF(f.margen)}</td><td style="${TH};font-weight:700;${col}">${f.pct === null ? '—' : _ppvF(f.pct) + ' %'}</td><td style="${TH}">${f.brutoPct === null ? '—' : _ppvF(f.brutoPct) + ' %'}</td>
        <td style="${TH}">${f.un ? _ppvU(f.un) : ''}</td><td style="${TH}">${f.un && f.completo ? _ppvF(f.venta) : ''}</td><td style="${TH}">${f.un && f.completo ? _ppvF(f.costo) : ''}</td><td style="${TH};font-weight:700">${f.un && f.completo ? _ppvF(f.venta - f.costo) : ''}</td></tr>`;
    }).join('');
    tUn += gu; tV += gv; tC += gc;
    const t = tot(gv, gc);
    return `<tr><td colspan="11" style="${TL};font-weight:700;padding-top:12px;color:var(--gold,#b8860b)">${esc(g.cat.nombre)} <span style="font-weight:400;color:var(--cream2)">· ${g.filas.length} panes</span></td></tr>${fs}
      <tr><td colspan="5" style="${TL};font-weight:700">Total ${esc(g.cat.nombre)}</td><td style="${TH};font-weight:700">${t.pct === null ? '—' : _ppvF(t.pct) + ' %'}</td><td style="${TH}"></td><td style="${TH};font-weight:700">${_ppvU(gu)}</td><td style="${TH};font-weight:700">${_ppvF(gv)}</td><td style="${TH};font-weight:700">${_ppvF(gc)}</td><td style="${TH};font-weight:700">${_ppvF(gv - gc)}</td></tr>`;
  }).join('');
  const T = tot(tV, tC);
  const granTotal = `<tr><td colspan="5" style="${TL};font-weight:700;border-top:2px solid var(--bdr)">TOTAL ${PPV_MN[Number(_ppvS.mes.slice(5)) - 1].toUpperCase()} ${_ppvS.mes.slice(0, 4)}</td><td style="${TH};font-weight:700;border-top:2px solid var(--bdr)">${T.pct === null ? '—' : _ppvF(T.pct) + ' %'}</td><td style="${TH};border-top:2px solid var(--bdr)"></td><td style="${TH};font-weight:700;border-top:2px solid var(--bdr)">${_ppvU(tUn)}</td><td style="${TH};font-weight:700;border-top:2px solid var(--bdr)">${_ppvF(tV)}</td><td style="${TH};font-weight:700;border-top:2px solid var(--bdr)">${_ppvF(tC)}</td><td style="${TH};font-weight:700;border-top:2px solid var(--bdr)">${_ppvF(tV - tC)}</td></tr>`;
  el.innerHTML = bar + `<div class="card">${estado}<div style="font-size:12px;margin-bottom:8px">Precio de la matriz del mes (sin IVA) contra el costo estándar congelado de la V${d.rev.version} (${estTxt(d.rev)}). Margen % = (precio − costo estándar) ÷ precio; en rojo los que quedan bajo el objetivo de ${_ppvS.obj} %. Costo estándar = materiales + empaque + MOD + CIF + gasto del período.
    ${deLista ? `<br>* ${deLista} pan(es) con unidades no tienen precio en la matriz de ese mes: se usó el precio de lista actual.` : ''}${sinCosto ? `<br><span style="color:#B91C1C">${sinCosto} pan(es) con unidades no tienen costo estándar completo (sin ruta): no entran en los totales.</span>` : ''}</div>
    <div style="overflow-x:auto"><table style="border-collapse:collapse;width:100%">${enc}${cuerpo}${granTotal}</table></div></div>`;
}
