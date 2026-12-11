// presupuesto_std_congelado.js — Finanzas · Presupuesto · Costo estándar congelado (prefijo scg). SOLO LECTURA.
// Muestra el costo estándar por pan que quedó guardado (foto inmutable) al aprobar una versión del presupuesto
// (tabla pres_corrida_std). NO recalcula nada: lo que ves es lo que se congeló, sin importar el período de Costos seleccionado.
// Orden: categoría de mercadeo primero y debajo los panes (por código o por nombre). Todo a 2 decimales.
// Con «Mes» elegido agrega las unidades presupuestadas de ese mes (pres_corrida_venta) y el costo estándar total del mes.

let _scg = { anio: new Date().getFullYear(), revId: null, mes: '', q: '', datos: null, cargando: false };
const _scgN = v => (v === null || v === undefined || v === '' || isNaN(Number(v))) ? null : Number(v);
const _scgF = v => { const n = _scgN(v); return n === null ? '—' : n.toLocaleString('es-CR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); };
const _scgU = v => { const n = _scgN(v); return n === null ? '—' : n.toLocaleString('es-CR', { maximumFractionDigits: 2 }); };

// ── Cálculo puro ──
// std: filas de pres_corrida_std · cats: categorias · rel: producto_categoria · uni: {producto_id: unidades del mes} (o null)
// → [{ cat, filas:[{...std, un, costoMes}], tot:{un, costoMes}, sinCosto }] ordenado por categoría y luego por código/nombre
function scgAgrupar(std, cats, rel, uni, modo, filtro) {
  const catDe = {}; (rel || []).forEach(x => { catDe[x.producto_id] = x.categoria_id; });
  const catPor = {}; (cats || []).forEach(c => { catPor[c.id] = c; });
  const q = String(filtro || '').trim().toLowerCase();
  const grupos = {};
  (std || []).forEach(s => {
    if (q && !(String(s.codigo || '').toLowerCase().includes(q) || String(s.nombre || '').toLowerCase().includes(q))) return;
    const cid = catDe[s.producto_id] && catPor[catDe[s.producto_id]] ? catDe[s.producto_id] : '_sin';
    const g = grupos[cid] = grupos[cid] || { cat: cid === '_sin' ? { nombre: 'Sin categoría', orden: 9999 } : catPor[cid], filas: [], tot: { un: 0, costoMes: 0 }, sinCosto: 0 };
    const completo = _scgN(s.fabrica) !== null && _scgN(s.total) !== null;
    const un = uni ? (_scgN(uni[s.producto_id]) || 0) : null;
    const costoMes = uni && completo ? un * Number(s.total) : null;
    g.filas.push(Object.assign({}, s, { completo, un, costoMes }));
    if (!completo) g.sinCosto++;
    if (uni) { g.tot.un += un; if (costoMes !== null) g.tot.costoMes += costoMes; }
  });
  return Object.values(grupos)
    .sort((a, b) => (Number(a.cat.orden) || 0) - (Number(b.cat.orden) || 0) || String(a.cat.nombre).localeCompare(String(b.cat.nombre), 'es'))
    .map(g => { g.filas = (typeof pmOrdenarProds === 'function' ? pmOrdenarProds(g.filas, modo) : g.filas); return g; });
}

// CSV (punto y coma, coma decimal) con las mismas columnas que la pantalla
function scgCsv(grupos, conMes) {
  const num = v => { const n = _scgN(v); return n === null ? '' : n.toFixed(2).replace('.', ','); };
  const cab = ['categoria', 'codigo', 'producto', 'materiales', 'empaque', 'mod', 'cif_fija', 'cif_variable', 'costo_fabrica', 'gasto_periodo', 'costo_estandar'];
  if (conMes) cab.push('unidades_mes', 'costo_total_mes');
  const l = [cab.join(';')];
  grupos.forEach(g => g.filas.forEach(f => {
    const r = [g.cat.nombre, f.codigo, f.nombre, num(f.materiales), num(f.empaque), num(f.mod), num(f.cif_fija), num(f.cif_var), num(f.fabrica), num(f.gastos_periodo), num(f.total)];
    if (conMes) r.push(num(f.un), num(f.costoMes));
    l.push(r.map(x => '"' + String(x == null ? '' : x).replace(/"/g, '""') + '"').join(';'));
  }));
  return l.join('\r\n');
}

// ── Pantalla ──
async function scgInit() { _scg.datos = null; scgRender(); await scgCargar(); }
async function scgSetAnio(v) { const a = parseInt(v, 10); if (!(a > 2000)) return; _scg.anio = a; _scg.revId = null; _scg.mes = ''; await scgCargar(); }
async function scgSetRev(v) { _scg.revId = v; _scg.mes = ''; await scgCargar(); }
async function scgSetMes(v) { _scg.mes = v; await scgCargar(true); }
function scgSetQ(v) { _scg.q = v; scgRender(); }
function scgOrden(v) { pmOrdenSet('scg', v); scgRender(); }

async function scgCargar(soloMes) {
  if (_scg.cargando) return;
  _scg.cargando = true;
  const d = soloMes && _scg.datos ? _scg.datos : { revs: [], rev: null, cor: null, std: [], insumo: null, cats: [], rel: [], meses: [], uni: null, error: '' };
  try {
    if (!soloMes) {
      d.revs = (await pmDB.get('pres_revision', {}, `*&anio=eq.${_scg.anio}&anulada=eq.false&order=version.desc&limit=50`)) || [];
      d.rev = d.revs.find(r => String(r.id) === String(_scg.revId)) || d.revs.find(r => r.estado === 'aprobada') || d.revs[0] || null;
      if (d.rev) {
        _scg.revId = d.rev.id;
        d.cor = ((await pmDB.get('pres_corrida', {}, `*&revision_id=eq.${d.rev.id}&limit=1`)) || [])[0] || null;
        if (d.cor) {
          const [std, ins, cats, rel, mm] = await Promise.all([
            pmDB.get('pres_corrida_std', {}, `*&corrida_id=eq.${d.cor.id}&limit=2000`),
            pmDB.get('pres_corrida_insumo', {}, `*&corrida_id=eq.${d.cor.id}&limit=1`),
            pmDB.get('categorias', { activo: true }), pmDB.get('producto_categoria'),
            pmDB.get('pres_corrida_venta', {}, `mes&corrida_id=eq.${d.cor.id}&limit=10000`)]);
          d.std = std || []; d.insumo = (ins || [])[0] || null; d.cats = cats || []; d.rel = rel || [];
          d.meses = Array.from(new Set((mm || []).map(x => String(x.mes).slice(0, 7)))).sort();
        }
      }
    }
    d.uni = null;
    if (_scg.mes && d.cor) {
      const vs = (await pmDB.get('pres_corrida_venta', {}, `producto_id,unidades&corrida_id=eq.${d.cor.id}&mes=eq.${_scg.mes}-01&limit=5000`)) || [];
      d.uni = {}; vs.forEach(x => { d.uni[x.producto_id] = (d.uni[x.producto_id] || 0) + (Number(x.unidades) || 0); });
    }
  } catch (e) { d.error = 'No se pudo leer el costo estándar congelado: ' + e.message; }
  _scg.datos = d; _scg.cargando = false; scgRender();
}

function scgDescargar() {
  const d = _scg.datos; if (!d || !d.std.length) return;
  const g = scgAgrupar(d.std, d.cats, d.rel, d.uni, pmOrdenGet('scg', 'codigo'), _scg.q);
  const blob = new Blob(['﻿' + scgCsv(g, !!d.uni)], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
  a.download = `costo_estandar_congelado_${_scg.anio}_V${d.rev ? d.rev.version : ''}${_scg.mes ? '_' + _scg.mes : ''}.csv`;
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}

function scgRender() {
  const el = document.getElementById('scg-main'); if (!el) return;
  const d = _scg.datos;
  const esc = typeof pmEsc === 'function' ? pmEsc : (s => String(s == null ? '' : s));
  const TH = 'padding:5px 8px;text-align:right;border-bottom:1px solid var(--bdr);font-size:11px;white-space:nowrap';
  const TL = TH.replace('text-align:right', 'text-align:left');
  const MN = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
  const estTxt = r => r.estado === 'aprobada' ? '✅ aprobada · congelada' : r.estado === 'reemplazada' ? 'reemplazada' : 'borrador';
  const barRev = d && d.revs.length ? `<div class="col"><label>Versión</label><select onchange="scgSetRev(this.value)">${d.revs.map(r => `<option value="${r.id}" ${d.rev && String(d.rev.id) === String(r.id) ? 'selected' : ''}>V${r.version} · ${estTxt(r)}</option>`).join('')}</select></div>` : '';
  const barMes = d && d.meses.length ? `<div class="col"><label>Mes (unidades y costo del mes)</label><select onchange="scgSetMes(this.value)"><option value="">Solo costo por pieza</option>${d.meses.map(ym => `<option value="${ym}" ${_scg.mes === ym ? 'selected' : ''}>${MN[Number(ym.slice(5)) - 1]} ${ym.slice(0, 4)}</option>`).join('')}</select></div>` : '';
  const bar = `<div class="card"><div class="row" style="align-items:flex-end">
    <div class="col"><label>Año</label><input type="number" value="${_scg.anio}" min="2020" max="2100" onchange="scgSetAnio(this.value)"></div>
    ${barRev}${barMes}
    <div class="col">${pmOrdenSelHTML('scg', 'codigo', 'scgOrden')}</div>
    <div class="col"><label>Buscar pan</label><input type="text" value="${esc(_scg.q)}" placeholder="código o nombre" oninput="scgSetQ(this.value)"></div>
    <div class="col" style="flex:0"><button class="btn btn-out" onclick="scgDescargar()">⬇ CSV</button></div>
    <div class="col" style="flex:0"><button class="btn btn-out" onclick="window.print()">🖨 Imprimir</button></div></div></div>`;
  if (!d) { el.innerHTML = bar + '<div class="ph">Cargando…</div>'; return; }
  if (d.error) { el.innerHTML = bar + `<div class="card" style="color:#B91C1C">${esc(d.error)}</div>`; return; }
  if (!d.rev) { el.innerHTML = bar + `<div class="card">No hay versiones del presupuesto para ${_scg.anio}. Se registran en Finanzas › Presupuesto › Políticas y parámetros › Budget reviews.</div>`; return; }
  if (!d.std.length) { el.innerHTML = bar + `<div class="card">La V${d.rev.version} de ${_scg.anio} (${estTxt(d.rev)}) no tiene costo estándar guardado. El costo estándar se congela al <b>aprobar</b> la versión.</div>`; return; }
  const grupos = scgAgrupar(d.std, d.cats, d.rel, d.uni, pmOrdenGet('scg', 'codigo'), _scg.q);
  const conMes = !!d.uni;
  const ncol = conMes ? 12 : 10;
  const encab = `<tr><th style="${TL}">Código</th><th style="${TL}">Pan</th><th style="${TH}">Materiales</th><th style="${TH}">Empaque</th><th style="${TH}">MOD</th><th style="${TH}">CIF fija</th><th style="${TH}">CIF variable</th><th style="${TH}">Costo de fábrica</th><th style="${TH}">Gasto del período</th><th style="${TH};font-weight:700">Costo estándar</th>${conMes ? `<th style="${TH}">Unid. mes</th><th style="${TH};font-weight:700">Costo del mes</th>` : ''}</tr>`;
  let totUn = 0, totCosto = 0, sinCosto = 0;
  const cuerpo = grupos.map(g => {
    totUn += g.tot.un; totCosto += g.tot.costoMes; sinCosto += g.sinCosto;
    const cab = `<tr><td colspan="${ncol - 1}" style="${TL};font-weight:700;padding-top:12px;color:var(--gold,#b8860b)">${esc(g.cat.nombre)} <span style="font-weight:400;color:var(--cream2)">· ${g.filas.length} panes</span></td><td style="${TH}"></td></tr>`;
    const fs = g.filas.map(f => `<tr${f.completo ? '' : ' style="opacity:.6"'}><td style="${TL}">${esc(f.codigo)}</td><td style="${TL}">${esc(f.nombre)}${f.completo ? '' : ' <span style="color:#B91C1C;font-size:10px">sin ruta · costo incompleto</span>'}</td>
      <td style="${TH}">${_scgF(f.materiales)}</td><td style="${TH}">${_scgF(f.empaque)}</td><td style="${TH}">${_scgF(f.mod)}</td><td style="${TH}">${_scgF(f.cif_fija)}</td><td style="${TH}">${_scgF(f.cif_var)}</td><td style="${TH}">${_scgF(f.fabrica)}</td><td style="${TH}">${_scgF(f.gastos_periodo)}</td><td style="${TH};font-weight:700">${_scgF(f.total)}</td>${conMes ? `<td style="${TH}">${_scgU(f.un)}</td><td style="${TH};font-weight:700">${_scgF(f.costoMes)}</td>` : ''}</tr>`).join('');
    const pie = conMes ? `<tr><td colspan="${ncol - 2}" style="${TL};font-weight:700">Total ${esc(g.cat.nombre)}</td><td style="${TH};font-weight:700">${_scgU(g.tot.un)}</td><td style="${TH};font-weight:700">${_scgF(g.tot.costoMes)}</td></tr>` : '';
    return cab + fs + pie;
  }).join('');
  const granTotal = conMes ? `<tr><td colspan="${ncol - 2}" style="${TL};font-weight:700;border-top:2px solid var(--bdr)">TOTAL ${MN[Number(_scg.mes.slice(5)) - 1].toUpperCase()} ${_scg.mes.slice(0, 4)} (costo estándar × unidades presupuestadas)</td><td style="${TH};font-weight:700;border-top:2px solid var(--bdr)">${_scgU(totUn)}</td><td style="${TH};font-weight:700;border-top:2px solid var(--bdr)">${_scgF(totCosto)}</td></tr>` : '';
  const ins = d.insumo;
  const per = ins && ins.periodo_costos ? `Período de Costos: <b>${esc(ins.periodo_costos)}</b>. ` : '';
  const aprob = d.rev.aprobada_en ? `Aprobada el ${String(d.rev.aprobada_en).slice(0, 10).split('-').reverse().join('/')}. ` : '';
  el.innerHTML = bar + `<div class="card"><div style="font-size:12px;margin-bottom:8px">V${d.rev.version} de ${_scg.anio} · ${estTxt(d.rev)}. ${aprob}${per}Valores en ₡ <b>por pieza</b>, tal como se congelaron. Costo estándar = materiales + empaque + MOD + CIF + gasto del período.${sinCosto ? ` <span style="color:#B91C1C">${sinCosto} pan(es) sin ruta: costo incompleto, no entran en el total.</span>` : ''}</div>
    <div style="overflow-x:auto"><table style="border-collapse:collapse;width:100%">${encab}${cuerpo}${granTotal}</table></div></div>`;
}
