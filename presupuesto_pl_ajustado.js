// presupuesto_pl_ajustado.js — Costos · Variaciones de costo · P&L ajustado con variaciones (prefijo ppl)
// REGLA: el P&L real = P&L presupuestado (corrida vigente) ajustado con la suma algebraica de las variaciones.
//   Cada variación es real − estándar (positiva = en contra). Su suma RESTA en el P&L y va íntegra al costo de ventas del mes.
// Depende de presupuesto_variaciones.js (pcvCalcular, pcvCargar), costos_core.js (cstMoney) y de las tablas pres_* y
// cost_variacion_materiales. Las cuentas de variación están en cost_var_cuentas (sql_variaciones_cuentas.sql).

// Cálculo (puro). base: { concepto: monto } del mes presupuestado o null; vars: [{codigo, nombre, monto, fuente}]
function pplAjustar(base, vars) {
  const n = v => Number(v) || 0;
  const lista = (vars || []).map(v => ({ ...v, monto: n(v.monto) }));
  const totalVar = lista.reduce((a, v) => a + v.monto, 0);
  const utilBase = base ? n(base.utilidad_mat) : null;
  return { vars: lista, totalVar, utilBase, utilAjustada: utilBase === null ? null : utilBase - totalVar };
}


// VAR-003 · Reutiliza «Real contra presupuesto» (costos_varbud) sobre el período de costos que contiene el mes.
async function _pplVarGasto(ym) {
  if (!(await _cstGbAsegurar()) || !(await cstBudAsegurarCostos())) return { codigo: 'VAR-003', monto: 0, fuente: 'faltan las tablas de costos' };
  await cstGbCargarDatos();
  const per = (_cstPeriodos || []).find(p => String(p.inicio).slice(0, 7) <= ym && ym <= String(p.fin).slice(0, 7));
  if (!per) return { codigo: 'VAR-003', monto: 0, fuente: 'ningún período de costos cubre este mes' };
  const antes = _cstPerSel;
  try {
    _cstPerSel = per.id;
    await cstGasCargar();
    const r = cstVbCalcular();
    if (!r || !r.nReal) return { codigo: 'VAR-003', monto: 0, fuente: 'período ' + per.codigo + ' sin gasto real cargado' };
    const n = Number(per.meses) > 0 ? Number(per.meses) : 1;
    return { codigo: 'VAR-003', monto: r.varia / n, fuente: 'período ' + per.codigo + ': real − presupuesto ' + cstMoney(Math.round(r.varia), 0) + ', repartido entre ' + n + ' mes(es)' };
  } finally {
    _cstPerSel = antes;
    try { await cstGasCargar(); } catch (e) { /* ok */ }
  }
}

// VAR-004 · Ventas reales (pagadas) − Budget, en colones a precio de lista; se presenta como Budget − real para que positiva = en contra.
async function _pplVarVentas(ym) {
  if (!(await cstBudAsegurarCostos())) return { codigo: 'VAR-004', monto: 0, fuente: 'faltan las tablas de costos' };
  const sig = _cstBudSumarMes(ym, 1);
  const [por, bud, prods] = await Promise.all([
    cstRealPorMes(ym, sig),
    pmDB.get('cost_budget_venta', {}, `*&mes=eq.${ym}-01&limit=1000`),
    pmDB.get('productos_terminados', {}),
  ]);
  const real = por[ym] || {}, b = {};
  (bud || []).forEach(r => { b[r.producto_id] = Number(r.unidades) || 0; });
  let monto = 0, hay = false;
  (prods || []).forEach(p => {
    const pr = Number(p.precio_full) || 0;
    const r = Number(real[p.id]) || 0, u = b[p.id] || 0;
    if (r > 0 || u > 0) hay = true;
    monto += (u - r) * pr;
  });
  return { codigo: 'VAR-004', monto, fuente: hay ? 'Budget − ventas reales pagadas, a precio de lista (positiva = se vendió menos)' : 'sin Budget ni ventas en el mes' };
}

// VAR-001 · compras del mes contra el precio estándar (la usan el P&L ajustado y el costo de ventas real)
async function pplVarCompras(ym) {
  try {
    try { await pppCargarPrecios(); } catch (e) { /* usa el maestro */ }
    await pcvCargar();
    const pd = _pcvUI.datos || { docs: [], lineas: [], ings: new Map() };
    const [y, m] = ym.split('-').map(Number);
    const ult = new Date(y, m, 0).getDate();
    const r = pcvCalcular(pd.docs, pd.lineas, pd.ings, (n, ymm, cpg) => (typeof pppCpgMes === 'function' ? pppCpgMes(n, ymm, cpg) : { cpg, origen: 'maestro' }), ym + '-01', ym + '-' + String(ult).padStart(2, '0'));
    return { codigo: 'VAR-001', monto: r.tot.varia, fuente: r.filas.length ? r.filas.length + ' líneas de compra' + (r.tot.sinStd > 0 ? ' (' + cstMoney(Math.round(r.tot.sinStd), 0) + ' sin precio estándar, no incluidas)' : '') : 'sin compras en el mes' };
  } catch (e) { return { codigo: 'VAR-001', monto: 0, fuente: 'no se pudo calcular: ' + e.message }; }
}

let _pplUI = { mes: '', datos: null, cargando: false };

function _pplMesDefecto() { return (typeof pmHoy === 'function' ? pmHoy() : new Date().toISOString().slice(0, 10)).slice(0, 7); }

async function pplInit() {
  if (!_pplUI.mes) _pplUI.mes = _pplMesDefecto();
  _pplUI.datos = null;
  pplRender();
  await pplCargar();
}

async function pplSetMes(v) {
  if (!/^\d{4}-\d{2}$/.test(v || '')) return;
  _pplUI.mes = v;
  await pplCargar();
}

async function pplCargar() {
  if (_pplUI.cargando) return;
  _pplUI.cargando = true;
  const ym = _pplUI.mes;
  const anio = Number(ym.slice(0, 4));
  const d = { base: null, version: null, vars: [], cuentas: [], error: '' };
  try {
    d.cuentas = (await pmDB.get('cost_var_cuentas', {}, '*&order=codigo')) || [];
  } catch (e) { d.error = 'Falta correr sql_variaciones_cuentas.sql en Supabase'; }
  try {
    // P&L presupuestado: corrida de la última versión vigente (no anulada) del año
    const revs = (await pmDB.get('pres_revision', {}, `*&anio=eq.${anio}&anulada=eq.false&order=version.desc&limit=1`)) || [];
    if (revs.length) {
      const cor = (await pmDB.get('pres_corrida', {}, `*&revision_id=eq.${revs[0].id}&limit=1`)) || [];
      if (cor.length) {
        const filas = (await pmDB.get('pres_corrida_mes', {}, `concepto,monto&corrida_id=eq.${cor[0].id}&mes=eq.${ym}-01&limit=200`)) || [];
        if (filas.length) { d.base = {}; filas.forEach(f => { d.base[f.concepto] = Number(f.monto) || 0; }); d.version = revs[0].version; }
      }
    }
  } catch (e) { console.warn('[ppl] presupuesto', e.message); }
  d.vars.push(await pplVarCompras(ym));
  try {
    // VAR-002 · variación de volumen de materiales guardada para el mes
    const g = (await pmDB.get('cost_variacion_materiales', { mes: ym + '-01' })) || [];
    d.vars.push({ codigo: 'VAR-002', monto: g.reduce((a, x) => a + (Number(x.variacion_vol) || 0), 0), fuente: g.length ? g.length + ' productos guardados' : 'mes sin guardar en Consumo de materiales' });
  } catch (e) { d.vars.push({ codigo: 'VAR-002', monto: 0, fuente: 'sin datos' }); }
  try {
    // VAR-003 · gasto real contra presupuesto del período que contiene el mes (repartido en partes iguales entre sus meses)
    d.vars.push(await _pplVarGasto(ym));
  } catch (e) { d.vars.push({ codigo: 'VAR-003', monto: 0, fuente: 'no se pudo calcular: ' + e.message }); }
  try {
    // VAR-004 · ventas del mes contra el Budget, a precio de lista (positiva = se vendió menos de lo presupuestado)
    d.vars.push(await _pplVarVentas(ym));
  } catch (e) { d.vars.push({ codigo: 'VAR-004', monto: 0, fuente: 'no se pudo calcular: ' + e.message }); }
  _pplUI.datos = d;
  _pplUI.cargando = false;
  pplRender();
}

function pplRender() {
  const el = document.getElementById('ppl-cont');
  if (!el) return;
  const d = _pplUI.datos;
  const sel = `<div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:12px">
    <label style="font-size:12px">Mes <input type="month" value="${_pplUI.mes}" onchange="pplSetMes(this.value)" style="${typeof _PPP_INP !== 'undefined' ? _PPP_INP : ''}"></label>
    <button class="btn btn-ghost" onclick="pplCargar()">↻ Actualizar</button></div>`;
  if (!d) { el.innerHTML = sel + '<div style="padding:16px;color:var(--muted)">Cargando…</div>'; return; }
  const M = v => cstMoney(Math.round(v), 0);
  const nombre = c => { const x = d.cuentas.find(k => k.codigo === c); return x ? x.nombre : c; };
  const calc = pplAjustar(d.base, d.vars.map(v => ({ ...v, nombre: nombre(v.codigo) })));
  const th = 'padding:7px 10px;text-align:right;border-bottom:1px solid var(--border);font-size:12px';
  const tl = th.replace('text-align:right', 'text-align:left');
  const col = v => (v > 0 ? 'color:#e57373' : v < 0 ? 'color:#81c784' : '');
  const fb = (t, k, neg) => d.base ? `<tr><td style="${tl}">${t}</td><td style="${th}">${neg ? '(' + M(d.base[k] || 0) + ')' : M(d.base[k] || 0)}</td></tr>` : '';
  let h = sel + (d.error ? `<div style="color:#e57373;margin-bottom:8px">${pmEsc(d.error)}</div>` : '');
  h += `<table style="width:100%;max-width:760px;border-collapse:collapse">`;
  if (d.base) {
    h += `<tr><td colspan="2" style="${tl};font-weight:700">P&amp;L presupuestado · versión V${d.version}</td></tr>` +
      fb('Ingresos por ventas', 'ingresos') + fb('Descuentos comerciales', 'descuentos', true) + fb('Materiales', 'materiales', true) + fb('Empaque', 'empaque', true) + fb('Mano de obra directa', 'mod', true) +
      fb('Mano de obra indirecta (mantenimiento)', 'mo_fija', true) +
      `<tr><td style="${tl}">Gastos de fábrica (variables y fijos)</td><td style="${th}">(${M((d.base.gf_var || 0) + (d.base.gf_fijo || 0))})</td></tr>` +
      fb('Gastos de venta, mercadeo y administración', 'gastos', true) +
      `<tr><td style="${tl};font-weight:700">Utilidad presupuestada (después de materiales)</td><td style="${th};font-weight:700">${M(d.base.utilidad_mat || 0)}</td></tr>`;
  } else {
    h += `<tr><td colspan="2" style="${tl};color:var(--muted)">No hay presupuesto guardado para ${pmEsc(_pplUI.mes)} (sin versión vigente de ese año): se muestran solo las variaciones.</td></tr>`;
  }
  h += `<tr><td colspan="2" style="${tl};font-weight:700;padding-top:14px">Variaciones del mes (real − estándar; positiva = en contra)</td></tr>`;
  calc.vars.forEach(v => {
    h += `<tr><td style="${tl}">${pmEsc(v.codigo)} · ${pmEsc(v.nombre)}<div style="font-size:11px;color:var(--muted)">${pmEsc(v.fuente || '')}</div></td><td style="${th};${col(v.monto)}">${M(v.monto)}</td></tr>`;
  });
  h += `<tr><td style="${tl};font-weight:700">Suma algebraica de las variaciones (resta en el P&amp;L, al costo de ventas)</td><td style="${th};font-weight:700;${col(calc.totalVar)}">${M(calc.totalVar)}</td></tr>`;
  if (calc.utilAjustada !== null) {
    h += `<tr><td style="${tl};font-weight:700;padding-top:10px">UTILIDAD AJUSTADA (presupuestada − variaciones)</td><td style="${th};font-weight:700;padding-top:10px">${M(calc.utilAjustada)}</td></tr>`;
  }
  h += `</table><div style="font-size:11px;color:var(--muted);margin-top:10px">Las variaciones del mes van íntegras al costo de ventas del mes. Cada variación nueva se registra con su cuenta en el catálogo (VAR-xxx).</div>`;
  el.innerHTML = h;
}
