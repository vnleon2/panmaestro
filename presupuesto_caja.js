// presupuesto_caja.js — Finanzas · Flujo de caja presupuestado por versión (entrega 4)
// Prefijo de función: ppc   ·   Depende de presupuesto_parametros.js (ppp) y presupuesto_produccion.js (ppr: compras de materias primas).
//
// QUÉ HACE (con las cifras de la corrida de cada versión; sin tablas nuevas, usa pres_corrida_mes):
//   Cobros     = ingresos por ventas (sin IVA), desfasados por los días de cobro de la política (0 = al contado).
//   Pagos MP   = compras de materia prima de la producción, desfasadas por los días de pago a proveedores (0 = al contado).
//   Pagos op.  = nómina y gastos del mes (costos y gastos sin materiales) MENOS la depreciación, que no sale de caja: se muestra aparte
//                como reserva (la plata de depreciaciones y amortizaciones se aparta). La nómina incluye el sueldo del propietario.
//   Flujo neto = cobros − pagos (el «throughput de caja» del mes). Saldo = saldo anterior + flujo. Se compara con el efectivo mínimo.
// Desfase por días: d días = floor(d / 30) meses completos + la fracción restante tomada del mes anterior. Antes del primer mes se supone
// que el negocio ya venía funcionando igual (el primer mes se repite hacia atrás), como en el inventario inicial del MPS.
// Saldo inicial: el de la política «Caja al inicio del año» (0 si está vacío); en una review, el saldo al cierre del último mes congelado.
// Se guarda en la corrida (conceptos cf_*): una foto, congelable. Las corridas anteriores a esta entrega se calculan al abrirlas.

let _ppcUI = { cor: '', datos: {}, cargando: false };

// ═══════════════════════════════════════════════════════════
// FUNCIONES PURAS (se prueban sin pantalla)
// ═══════════════════════════════════════════════════════════

// Valor desfasado de una serie { 'AAAA-MM': valor } en el mes ym, por `dias` de plazo
function ppcDesfase(serie, ym, dias, sumarMes) {
  const d = Math.max(0, Number(dias) || 0);
  const q = Math.floor(d / 30), r = (d % 30) / 30;
  const claves = Object.keys(serie).sort();
  const base = claves.length ? serie[claves[0]] : 0;
  const f = m => serie[m] !== undefined ? serie[m] : base;
  return (1 - r) * f(sumarMes(ym, -q)) + (r > 0 ? r * f(sumarMes(ym, -q - 1)) : 0);
}

// meses: 'AAAA-MM' a calcular, en orden; val[ym] = { ingresos, compras_mp, total, depreciacion };
// hist = { 'AAAA-MM': { ingresos, compras_mp } } de meses anteriores ya conocidos (congelados); pol = { cxc, cxp, min, cajaIni };
// cajaPrev = saldo al cierre del mes anterior (null → el inicial de la política). Devuelve { ym: { cf_*, depreciacion } }
function ppcFlujo(meses, val, hist, pol, cajaPrev, sumarMes) {
  const serie = k => {
    const o = {};
    Object.keys(hist || {}).forEach(m => { if (hist[m] && hist[m][k] !== undefined) o[m] = Number(hist[m][k]) || 0; });
    meses.forEach(m => { o[m] = Number((val[m] || {})[k]) || 0; });
    return o;
  };
  const sIng = serie('ingresos'), sDesc = serie('descuentos'), sMp = serie('compras_mp');
  const sEmp = serie('empaque');
  Object.keys(sMp).forEach(m => { sMp[m] += sEmp[m] || 0; });   // el empaque se compra y paga como las materias primas
  Object.keys(sIng).forEach(m => { sIng[m] -= sDesc[m] || 0; });   // se cobra la venta menos el descuento comercial
  let saldo = cajaPrev !== null && cajaPrev !== undefined ? Number(cajaPrev) : (Number(pol.cajaIni) || 0);
  const out = {};
  meses.forEach(ym => {
    const v = val[ym] || {};
    const dep = Number(v.depreciacion) || 0;
    const cobros = ppcDesfase(sIng, ym, pol.cxc, sumarMes);
    const pagoMp = ppcDesfase(sMp, ym, pol.cxp, sumarMes);
    const pagoOp = (Number(v.total) || 0) - dep;
    const flujo = cobros - pagoMp - pagoOp;
    const ini = saldo;
    saldo = ini + flujo;
    out[ym] = { cf_cobros: cobros, cf_pago_mp: pagoMp, cf_pago_op: pagoOp, cf_flujo: flujo, cf_caja_ini: ini, cf_caja_fin: saldo, cf_min: Number(pol.min) || 0, depreciacion: dep };
  });
  return out;
}

// Resumen del año a partir de { ym: fila de ppcFlujo }: caja más baja y meses bajo el mínimo
function ppcResumen(filas, meses) {
  let bajo = null, bajoYm = null, faltan = 0, flujo = 0;
  meses.forEach(ym => {
    const f = filas[ym];
    if (!f) return;
    flujo += f.cf_flujo;
    if (bajo === null || f.cf_caja_fin < bajo) { bajo = f.cf_caja_fin; bajoYm = ym; }
    if (f.cf_caja_fin < f.cf_min - 0.005) faltan++;
  });
  return { bajo, bajoYm, faltan, flujo, cierre: filas[meses[meses.length - 1]] ? filas[meses[meses.length - 1]].cf_caja_fin : null };
}

// Política vigente (de las que se cargan en Políticas): { cxc, cxp, min, cajaIni }
function ppcPoliticas(pol) {
  const v = k => { const f = (pol || []).find(x => x.clave === k); return f && f.valor !== null && f.valor !== undefined ? Number(f.valor) || 0 : 0; };
  return { cxc: v('cxc_dias'), cxp: v('cxp_dias'), min: v('efectivo_min'), cajaIni: v('caja_inicial') };
}

// ═══════════════════════════════════════════════════════════
// PANTALLA: pestaña «Flujo de caja» de Políticas y parámetros
// ═══════════════════════════════════════════════════════════

async function ppcCargar(corridaId) {
  if (_ppcUI.cargando) return;
  _ppcUI.cargando = true;
  try { _ppcUI.datos[corridaId] = (await pmDB.get('pres_corrida_mes', { corrida_id: corridaId }, '*&limit=2000')) || []; }
  catch (e) { console.warn('[ppc] corrida', e.message); _ppcUI.datos[corridaId] = []; }
  finally { _ppcUI.cargando = false; }
  if (_pppTab === 'caja') pppRender();
}
function ppcSetCor(v) { _ppcUI.cor = v; pppRender(); }

function _pppHtmlCaja() {
  if (_pppSinCorrida) return `<div class="card" style="border-color:var(--amber,#B45309)"><div style="font-weight:600">Falta crear las tablas de las corridas</div>
      <div style="font-size:12px;margin-top:4px">Corre <code>sql_presupuesto_corridas.sql</code> en Supabase y vuelve a abrir esta pantalla.</div></div>`;
  const cors = _pppCorridasDelAnio();
  if (!cors.length) return `<div class="card" style="color:var(--cream2);font-size:13px">Todavía no hay corridas guardadas de ${_pppAnio}. El flujo de caja se guarda al registrar cada versión en «Budget review».</div>`;
  if (!cors.some(c => c.id === _ppcUI.cor)) _ppcUI.cor = cors[cors.length - 1].id;
  const cor = cors.find(c => c.id === _ppcUI.cor);
  if (!_ppcUI.datos[cor.id]) { ppcCargar(cor.id); return '<div class="card" style="color:var(--cream2)">Cargando flujo de caja…</div>'; }
  const filasMes = _ppcUI.datos[cor.id];
  const meses = Array.from({ length: 12 }, (_, i) => _pppAnio + '-' + String(i + 1).padStart(2, '0'));
  const guardado = filasMes.some(f => f.concepto === 'cf_caja_fin');
  const congel = new Set(filasMes.filter(f => f.congelado).map(f => String(f.mes).slice(0, 7)));
  let F = {};
  if (guardado) {
    ['cf_cobros', 'cf_pago_mp', 'cf_pago_op', 'cf_flujo', 'cf_caja_ini', 'cf_caja_fin', 'cf_min', 'depreciacion'].forEach(k => {
      const m = pppPorMes(filasMes, k);
      meses.forEach(ym => { F[ym] = F[ym] || {}; F[ym][k] = m[ym] ? m[ym].monto : 0; });
    });
  } else {
    // Corrida de antes de esta entrega: se calcula al abrirla, con los ingresos, compras y costos guardados y las políticas de hoy
    const val = {};
    ['ingresos', 'descuentos', 'compras_mp', 'empaque', 'total', 'depreciacion'].forEach(k => {
      const m = pppPorMes(filasMes, k);
      meses.forEach(ym => { val[ym] = val[ym] || {}; val[ym][k] = m[ym] ? m[ym].monto : 0; });
    });
    F = ppcFlujo(meses, val, {}, ppcPoliticas(_pppPol), null, pppSumarMes);
  }
  const R = ppcResumen(F, meses);
  const CEL = 'padding:4px 6px;border-bottom:1px solid #E2E8F0;font-size:12px';
  const MONO = ";text-align:right;font-family:'DM Mono',monospace;white-space:nowrap";
  const HEAD = 'font-size:10px;letter-spacing:.6px;text-transform:uppercase;color:var(--cream2)';
  const crc = v => v === 0 || v === undefined || v === null ? '—' : _pppFmt(v, 'c');
  const roj = v => v < -0.5 ? ';color:#B91C1C' : '';
  const fila = (t, k, o) => {
    o = o || {};
    const vs = meses.map(ym => o.calc ? o.calc(F[ym]) : F[ym][k]);
    const anio = o.anio === 'ini' ? vs[0] : o.anio === 'fin' ? vs[11] : vs.reduce((a, b) => a + b, 0);
    return `<tr style="${o.neg ? 'background:#F1F5F9;' : ''}${o.b ? 'font-weight:700;' : ''}"><td style="${CEL};white-space:nowrap${o.memo ? ';color:var(--cream2);font-style:italic' : ''}">${t}</td>
      ${vs.map(v => `<td style="${CEL}${MONO}${o.neg ? roj(v) : ''}">${crc(v)}</td>`).join('')}<td style="${CEL}${MONO};font-weight:700${o.neg ? roj(anio) : ''}">${crc(anio)}</td></tr>`;
  };
  const th = ym => `<th style="${CEL};${HEAD};text-align:right" title="${congel.has(ym) ? 'Mes congelado: viene de la versión anterior' : ''}">${PPP_MESES[Number(ym.slice(5)) - 1].slice(0, 3)}${congel.has(ym) ? ' 🔒' : ''}</th>`;
  const opt = cors.map(c => `<option value="${c.id}" ${c.id === cor.id ? 'selected' : ''}>V${c.version}${c.version === 1 ? ' · original' : ''} · ${_pppFecha(String(c.created_at).slice(0, 10))}</option>`).join('');
  const hay = filasMes.length > 0;
  return `<div class="card"><div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-bottom:8px">
      <label style="font-size:12px">Versión <select style="${_PPP_INP}" onchange="ppcSetCor(this.value)">${opt}</select></label></div>
    ${guardado ? '' : `<div style="font-size:11px;color:#B45309;margin-bottom:8px">Esta versión se guardó antes del flujo de caja: se calcula al abrirla, con las cifras guardadas y las políticas de hoy${hay ? ' (su depreciación no se guardó: los pagos incluyen la depreciación y la reserva sale en cero)' : ''}.</div>`}
    <div style="display:flex;gap:18px;flex-wrap:wrap;font-size:12px;margin-bottom:8px">
      <div><span style="color:var(--cream2)">Flujo neto del año</span><br><b style="${roj(R.flujo)}">${_pppFmt(R.flujo, 'c')}</b></div>
      <div><span style="color:var(--cream2)">Caja al cierre del año</span><br><b style="${roj(R.cierre || 0)}">${_pppFmt(R.cierre || 0, 'c')}</b></div>
      <div><span style="color:var(--cream2)">Caja más baja</span><br><b style="${roj(R.bajo || 0)}">${_pppFmt(R.bajo || 0, 'c')}${R.bajoYm ? ' · ' + PPP_MESES[Number(R.bajoYm.slice(5)) - 1] : ''}</b></div>
      <div><span style="color:var(--cream2)">Meses bajo el efectivo mínimo</span><br><b style="${R.faltan ? 'color:#B91C1C' : ''}">${R.faltan}</b></div></div>
    <div style="overflow-x:auto"><table style="border-collapse:collapse;width:100%"><thead><tr><th style="${CEL};text-align:left;${HEAD}">Concepto</th>${meses.map(th).join('')}<th style="${CEL};${HEAD};text-align:right">Año</th></tr></thead><tbody>
      ${fila('Cobros de ventas', 'cf_cobros')}
      ${fila('Pagos de materias primas', 'cf_pago_mp')}
      ${fila('Pagos de nómina y gastos (sin depreciación)', 'cf_pago_op')}
      ${fila('Flujo neto del mes (throughput de caja)', 'cf_flujo', { b: true, neg: true })}
      ${fila('Caja al inicio', 'cf_caja_ini', { anio: 'ini' })}
      ${fila('Caja al cierre', 'cf_caja_fin', { b: true, neg: true, anio: 'fin' })}
      ${fila('Efectivo mínimo (política)', 'cf_min', { anio: 'fin' })}
      ${fila('Excedente / (faltante) sobre el mínimo', '', { b: true, neg: true, anio: 'fin', calc: f => f.cf_caja_fin - f.cf_min })}
      ${fila('Depreciación a reservar (no sale de caja)', 'depreciacion', { memo: true })}
    </tbody></table></div>
    <div style="font-size:11px;color:var(--cream2);margin-top:8px">Cobros y pagos siguen los días de la política de cobro y de pago (0 = al contado; el pago a proveedores solo desfasa las materias primas, la nómina y los gastos se pagan en el mes). Ventas y compras van sin IVA. La nómina incluye el sueldo del propietario. La depreciación no sale de caja: se aparta aparte, por eso va en la última línea. Saldo inicial: el de «Caja al inicio del año» en Políticas (0 si está vacío). Es una foto de la corrida.</div></div>`;
}
