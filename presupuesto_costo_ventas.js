// presupuesto_costo_ventas.js — Costos · Costo de ventas presupuestado y real (prefijo pcv). SOLO LECTURA.
//   · Presupuestado: de la corrida vigente del año (última versión no anulada). Costo de ventas = materiales + mano de obra directa
//     + mantenimiento + gastos de fábrica variables y fijos (con depreciación). Los gastos de venta, mercadeo y administración no son costo de ventas.
//   · Real: unidades realmente vendidas (pagadas) × costo estándar de fábrica de cada pan (Costos unitarios), más las variaciones de costo
//     del mes (suma algebraica; positiva = en contra, suma al costo). Entran la VAR-001 (precio de compra) y la VAR-003 (gasto). La VAR-002 (volumen)
//     y la VAR-004 (ventas) no entran: el volumen ya está en las unidades reales.
// Depende de presupuesto_pl_ajustado.js (pplVarCompras, _pplVarGasto), costos_budget.js (ventas reales, categorías) y costos_unitarios.js.

// Cálculo (puros)
function pcvPresupuesto(c) {
  const n = v => Number(v) || 0;
  const mat = n(c.materiales), mod = n(c.mod), man = n(c.mo_fija), gv = n(c.gf_var), gf = n(c.gf_fijo);
  const emp = n(c.empaque);
  const cv = mat + emp + mod + man + gv + gf, ing = n(c.ingresos), kg = n(c.kg);
  const desc = n(c.descuentos);
  return { mat, emp, mod, man, gv, gf, cv, ing, desc, margen: ing - desc - cv, kg };
}
// filas: [{ un, fabrica }] (fabrica = costo estándar de fábrica por unidad, null si falta); vars: [{ monto }]
function pcvReal(filas, vars) {
  let std = 0, uds = 0, sinCosto = 0;
  (filas || []).forEach(f => {
    const un = Number(f.un) || 0;
    if (!(un > 0)) return;
    uds += un;
    if (f.fabrica === null || f.fabrica === undefined || !isFinite(f.fabrica)) sinCosto += un; else std += un * Number(f.fabrica);
  });
  const totalVar = (vars || []).reduce((a, v) => a + (Number(v.monto) || 0), 0);
  return { std, uds, sinCosto, totalVar, real: std + totalVar };
}

// Corrida vigente de un año: { version, meses: [{ ym, c }] } o null
async function pcvCorridaAnio(anio) {
  const revs = (await pmDB.get('pres_revision', {}, `*&anio=eq.${anio}&anulada=eq.false&order=version.desc&limit=1`)) || [];
  if (!revs.length) return null;
  const cor = (await pmDB.get('pres_corrida', {}, `*&revision_id=eq.${revs[0].id}&limit=1`)) || [];
  if (!cor.length) return null;
  const filas = (await pmDB.get('pres_corrida_mes', {}, `mes,concepto,monto&corrida_id=eq.${cor[0].id}&limit=5000`)) || [];
  const por = {};
  filas.forEach(f => { const ym = String(f.mes).slice(0, 7); (por[ym] = por[ym] || {})[f.concepto] = Number(f.monto) || 0; });
  const meses = Object.keys(por).sort().map(ym => ({ ym, c: por[ym] }));
  return meses.length ? { version: revs[0].version, meses } : null;
}

const _PCV_TH = 'padding:6px 8px;text-align:right;font-size:11px;white-space:nowrap';
const _PCV_TD = 'padding:4px 8px;text-align:right;white-space:nowrap';

// ═══ Presupuestado ═══════════════════════════════════════
let _pcvP = { anio: new Date().getFullYear() + 1, datos: null };

async function pcvPresInit() { _pcvP.datos = null; pcvPresRender(); await pcvPresCargar(); }
async function pcvPresSetAnio(v) { const a = parseInt(v, 10); if (!(a > 2000)) return; _pcvP.anio = a; await pcvPresCargar(); }
async function pcvPresCargar() {
  try { _pcvP.datos = { corrida: await pcvCorridaAnio(_pcvP.anio), error: '' }; }
  catch (e) { _pcvP.datos = { corrida: null, error: e.message || String(e) }; }
  pcvPresRender();
}

function pcvPresRender() {
  const el = document.getElementById('pcvp-cont');
  if (!el) return;
  const d = _pcvP.datos;
  const sel = `<div style="display:flex;gap:10px;align-items:center;margin-bottom:12px">
    <label style="font-size:12px">Año <input type="number" value="${_pcvP.anio}" min="2020" max="2100" onchange="pcvPresSetAnio(this.value)" style="width:90px;${typeof _PPP_INP !== 'undefined' ? _PPP_INP : ''}"></label>
    <button class="btn btn-ghost" onclick="pcvPresCargar()">↻ Actualizar</button></div>`;
  if (!d) { el.innerHTML = sel + '<div style="padding:16px;color:var(--muted)">Cargando…</div>'; return; }
  if (d.error) { el.innerHTML = sel + `<div style="color:#e57373">${pmEsc(d.error)}</div>`; return; }
  if (!d.corrida) { el.innerHTML = sel + `<div style="padding:16px;color:var(--muted)">No hay una corrida guardada y vigente para ${_pcvP.anio}. Se registra en Finanzas → Módulo de presupuesto → Políticas y parámetros → Budget review.</div>`; return; }
  const R = d.corrida.meses.map(m => Object.assign({ ym: m.ym }, pcvPresupuesto(m.c)));
  const suma = k => R.reduce((a, x) => a + x[k], 0);
  const M = v => (Math.abs(v) < 0.5 ? '—' : cstMoney(Math.round(v), 0));
  const fila = (t, k, o = {}) => `<tr style="border-bottom:1px solid var(--bdr);${o.b ? 'font-weight:700;background:rgba(128,128,128,.10);' : ''}"><td style="${_PCV_TD};text-align:left;${o.b ? '' : 'padding-left:22px;'}">${t}</td>${R.map(x => `<td style="${_PCV_TD}">${M(x[k])}</td>`).join('')}<td style="${_PCV_TD};font-weight:700">${M(suma(k))}</td></tr>`;
  const pct = (a, b) => (b > 0 ? _cstNum(a / b * 100, 1) + ' %' : '—');
  let h = sel + `<div style="font-size:12px;margin-bottom:8px">Versión V${d.corrida.version} de ${_pcvP.anio}</div><div style="overflow-x:auto"><table style="border-collapse:collapse;width:100%;font-size:12px"><thead><tr style="border-bottom:1px solid var(--bdr)"><th style="${_PCV_TH};text-align:left"></th>${R.map(x => `<th style="${_PCV_TH}">${pmEsc(x.ym)}</th>`).join('')}<th style="${_PCV_TH}">Total año</th></tr></thead><tbody>`;
  h += fila('Materiales', 'mat') + fila('Empaque', 'emp') + fila('Mano de obra directa', 'mod') + fila('Mantenimiento (mano de obra indirecta)', 'man') + fila('Gastos de fábrica variables', 'gv') + fila('Gastos de fábrica fijos (con depreciación)', 'gf');
  h += fila('COSTO DE VENTAS PRESUPUESTADO', 'cv', { b: 1 });
  h += fila('Ingresos por ventas', 'ing') + fila('(−) Descuentos comerciales', 'desc') + fila('Margen bruto (ingresos − descuentos − costo de ventas)', 'margen', { b: 1 });
  h += `<tr style="border-bottom:1px solid var(--bdr)"><td style="${_PCV_TD};text-align:left;padding-left:22px">Margen bruto sobre ventas</td>${R.map(x => `<td style="${_PCV_TD}">${pct(x.margen, x.ing)}</td>`).join('')}<td style="${_PCV_TD}">${pct(suma('margen'), suma('ing'))}</td></tr>`;
  h += `<tr style="border-bottom:1px solid var(--bdr)"><td style="${_PCV_TD};text-align:left;padding-left:22px">Costo de ventas por kg de masa</td>${R.map(x => `<td style="${_PCV_TD}">${x.kg > 0 ? cstMoney(x.cv / x.kg, 2) : '—'}</td>`).join('')}<td style="${_PCV_TD}">${suma('kg') > 0 ? cstMoney(suma('cv') / suma('kg'), 2) : '—'}</td></tr>`;
  h += `</tbody></table></div><div style="font-size:11px;color:var(--cream2);margin-top:8px">Solo lectura. Sale de la corrida guardada. No incluye gastos de venta, mercadeo ni administración. En el presupuesto venta = producción, así que lo producido es lo vendido.</div>`;
  el.innerHTML = h;
}

// ═══ Real ═══════════════════════════════════════════════
let _pcvR = { mes: '', datos: null, cargando: false };

async function pcvRealInit() {
  if (!(await cstBudAsegurarCostos())) return;
  await cstBudCargarDatos();
  if (!/^\d{4}-\d{2}$/.test(_pcvR.mes)) _pcvR.mes = pmHoy().slice(0, 7);
  const sel = document.getElementById('pcvr-mes');
  if (sel) {
    const hoy = pmHoy().slice(0, 7), lista = [];
    for (let i = 12; i >= -1; i--) lista.push(_cstBudSumarMes(hoy, -i));
    if (!lista.includes(_pcvR.mes)) lista.push(_pcvR.mes);
    sel.innerHTML = lista.sort().reverse().map(ym => `<option value="${ym}" ${ym === _pcvR.mes ? 'selected' : ''}>${pmEsc(_cstVvMesTxt(ym))}</option>`).join('');
  }
  _pcvR.datos = null;
  pcvRealRender();
  await pcvRealCargar();
}
async function pcvRealElegirMes(ym) { _pcvR.mes = ym; await pcvRealCargar(); }
function pcvRealOrden(v) { pmOrdenSet('cvreal', v); pcvRealRender(); }

async function pcvRealCargar() {
  if (_pcvR.cargando) return;
  _pcvR.cargando = true;
  const ym = _pcvR.mes;
  const d = { filas: [], vars: [], pres: null, version: null, avisos: [], error: '' };
  try {
    // Costo estándar de fábrica por pan (Costos unitarios), incluso de los panes sin Budget
    await cstGbCargarDatos();
    const solo = _cstUnSoloBudget; _cstUnSoloBudget = false;
    let u = null;
    try { u = cstUnCalcular(); } finally { _cstUnSoloBudget = solo; }
    if (!u) d.avisos.push('Costos no tiene un período con nómina y tarifas: elige uno en Costo laboral.');
    const std = {};
    ((u && u.filas) || []).forEach(f => { std[f.p.id] = { p: f.p, fabrica: f.fabrica }; });
    const por = await cstRealPorMes(ym, _cstBudSumarMes(ym, 1));
    const real = por[ym] || {};
    Object.keys(real).forEach(pid => {
      const un = Number(real[pid]) || 0;
      if (!(un > 0) || !std[pid]) return;
      d.filas.push({ p: std[pid].p, un, fabrica: std[pid].fabrica });
    });
    // Variaciones de costo del mes (VAR-001 compras, VAR-003 gasto)
    d.vars.push(await pplVarCompras(ym));
    try { d.vars.push(await _pplVarGasto(ym)); } catch (e) { d.vars.push({ codigo: 'VAR-003', monto: 0, fuente: 'no se pudo calcular: ' + e.message }); }
    // Presupuestado del mes, de la corrida vigente
    const cor = await pcvCorridaAnio(Number(ym.slice(0, 4)));
    if (cor) { const m = cor.meses.find(x => x.ym === ym); if (m) { d.pres = pcvPresupuesto(m.c); d.version = cor.version; } }
  } catch (e) { d.error = e.message || String(e); }
  _pcvR.datos = d;
  _pcvR.cargando = false;
  pcvRealRender();
}

function pcvRealRender() {
  const el = document.getElementById('pcvr-tabla');
  if (!el) return;
  const ord = document.getElementById('pcvr-orden'); if (ord) ord.innerHTML = pmOrdenSelHTML('cvreal', 'codigo', 'pcvRealOrden');
  const d = _pcvR.datos;
  if (!d) { el.innerHTML = '<div class="card" style="color:var(--cream2);font-size:13px">Cargando…</div>'; return; }
  if (d.error) { el.innerHTML = `<div class="card" style="color:#e57373">${pmEsc(d.error)}</div>`; return; }
  const R = pcvReal(d.filas, d.vars);
  const M = v => (Math.abs(v) < 0.5 ? '—' : cstMoney(Math.round(v), 0));
  const SM = v => (Math.abs(v) < 0.5 ? '—' : (v > 0 ? '+' : '') + cstMoney(Math.round(v), 0));
  const col = v => (Math.abs(v) < 0.5 ? '' : v > 0 ? 'color:#b91c1c;' : 'color:#15803d;');   // más costo = rojo
  const stat = (t, v, s) => `<div class="stat"><div class="stat-lbl">${t}</div><div class="stat-val" style="font-size:17px">${v}</div>${s ? `<div class="stat-sub">${s}</div>` : ''}</div>`;
  const dif = d.pres ? R.real - d.pres.cv : null;
  const stats = document.getElementById('pcvr-stats');
  if (stats) stats.innerHTML = stat('Costo de ventas real', M(R.real) === '—' ? '₡0' : M(R.real), R.uds ? _cstNum(R.uds, 0) + ' uds vendidas' : 'sin ventas pagadas') +
    stat('A costo estándar', M(R.std), 'unidades reales × costo de fábrica') +
    stat('Variaciones de costo', SM(R.totalVar), 'positiva = en contra') +
    stat('Contra el presupuesto', d.pres ? SM(dif) : '—', d.pres ? 'presupuestado ' + M(d.pres.cv) + ' · V' + d.version : 'sin corrida para el mes');
  const av = [];
  if (_pcvR.mes >= pmHoy().slice(0, 7)) av.push('ℹ El mes no ha terminado: la venta real es parcial.');
  if (R.sinCosto > 0) av.push(`⚠ ${_cstNum(R.sinCosto, 0)} unidades vendidas de panes sin costo estándar completo (valen ₡0 aquí): revisa Costos unitarios.`);
  d.avisos.forEach(a => av.push('⚠ ' + a));
  const avEl = document.getElementById('pcvr-avisos');
  if (avEl) avEl.innerHTML = av.length ? `<div class="card">${av.map(x => `<div style="font-size:12px;margin:3px 0">${pmEsc(x)}</div>`).join('')}</div>` : '';
  // Productos por categoría de mercadeo y, debajo, por código o nombre
  const filas = d.filas.map(f => Object.assign({}, f, { sub: f.fabrica === null || f.fabrica === undefined ? null : f.un * f.fabrica }));
  const orden = pmOrdenarProds(filas, pmOrdenGet('cvreal', 'codigo'), f => f.p.codigo, f => f.p.nombre);
  const grupos = [], usadas = new Set();
  _cstBudCats.forEach(c => {
    const lst = orden.filter(f => _cstBudProdCat[f.p.id] === c.id);
    if (lst.length) { grupos.push({ nombre: c.nombre, filas: lst }); lst.forEach(f => usadas.add(f.p.id)); }
  });
  const resto = orden.filter(f => !usadas.has(f.p.id));
  if (resto.length) grupos.push({ nombre: 'Sin categoría de mercadeo', filas: resto });
  const tg = fs => ({ un: fs.reduce((a, f) => a + f.un, 0), sub: fs.reduce((a, f) => a + (f.sub || 0), 0) });
  const fila = (nom, un, uni, sub, est, pad) => `<tr style="${est}"><td style="${_PCV_TD};text-align:left;${pad || ''}">${nom}</td><td style="${_PCV_TD}">${_cstNum(un, 0)}</td><td style="${_PCV_TD}">${uni === null ? '' : (uni === undefined ? '<span title="sin costo estándar">⚠</span>' : cstMoney(uni, 2))}</td><td style="${_PCV_TD}">${sub === null ? '—' : M(sub)}</td></tr>`;
  let h = `<div style="overflow-x:auto"><table style="border-collapse:collapse;width:100%;max-width:820px;font-size:12px"><thead><tr style="border-bottom:1px solid var(--bdr)"><th style="${_PCV_TH};text-align:left">Categoría / producto</th><th style="${_PCV_TH}">Uds vendidas</th><th style="${_PCV_TH}">Costo estándar de fábrica (unidad)</th><th style="${_PCV_TH}">Costo de ventas a estándar</th></tr></thead><tbody>`;
  if (!grupos.length) h += `<tr><td colspan="4" style="${_PCV_TD};text-align:left;color:var(--cream2)">Sin ventas pagadas en ${pmEsc(_cstVvMesTxt(_pcvR.mes))}.</td></tr>`;
  grupos.forEach(g => {
    const t = tg(g.filas);
    h += fila(pmEsc(g.nombre), t.un, null, t.sub, 'font-weight:700;background:rgba(128,128,128,.10);border-top:1px solid var(--bdr)');
    g.filas.forEach(f => { h += fila(pmEsc(f.p.codigo || '') + ' · ' + pmEsc(f.p.nombre), f.un, f.fabrica === null ? undefined : f.fabrica, f.sub, 'border-bottom:1px solid var(--bdr)', 'padding-left:20px'); });
  });
  h += fila('COSTO DE VENTAS A ESTÁNDAR', R.uds, null, R.std, 'font-weight:700;border-top:2px solid var(--bdr)');
  h += `<tr><td colspan="4" style="${_PCV_TD};text-align:left;font-weight:700;padding-top:14px">Variaciones de costo del mes (real − estándar; positiva = en contra, suma al costo)</td></tr>`;
  d.vars.forEach(v => { h += `<tr style="border-bottom:1px solid var(--bdr)"><td colspan="3" style="${_PCV_TD};text-align:left;padding-left:20px">${pmEsc(v.codigo)}<div style="font-size:11px;color:var(--cream2)">${pmEsc(v.fuente || '')}</div></td><td style="${_PCV_TD};${col(v.monto)}">${SM(v.monto)}</td></tr>`; });
  h += `<tr style="font-weight:800;border-top:2px solid var(--bdr)"><td colspan="3" style="${_PCV_TD};text-align:left">COSTO DE VENTAS REAL</td><td style="${_PCV_TD}">${M(R.real)}</td></tr>`;
  if (d.pres) {
    h += `<tr><td colspan="3" style="${_PCV_TD};text-align:left;padding-left:20px">Costo de ventas presupuestado del mes (V${d.version})</td><td style="${_PCV_TD}">${M(d.pres.cv)}</td></tr>` +
      `<tr style="font-weight:700"><td colspan="3" style="${_PCV_TD};text-align:left;padding-left:20px">Diferencia (real − presupuestado)</td><td style="${_PCV_TD};${col(dif)}">${SM(dif)}</td></tr>`;
  }
  h += `</tbody></table></div><div style="font-size:11px;color:var(--cream2);margin:6px 2px 0">Solo lectura. Real = ventas pagadas del mes (los reversos restan) × costo estándar de fábrica de cada pan, más las variaciones de costo del mes (precio de compra y gasto). La variación de volumen no se suma: el volumen ya está en las unidades reales. La diferencia contra el presupuesto mezcla volumen, precio y gasto.</div>`;
  el.innerHTML = h;
}
