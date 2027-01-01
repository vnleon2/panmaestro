// ═══════════════════════════════════════════════════════════════
// 📈 Throughput — contabilidad de throughput de Goldratt (Teoría de Restricciones). Prefijo thr.
// NO GUARDA NADA: solo lee los asientos de la contabilidad (cont_*, ventas, recibos, gastos, pedidos) y los activos de Costos.
//   T  (Throughput)        = Ventas netas − Costos totalmente variables (materia prima e insumos)
//   OE (Gasto operativo)   = todo lo que cuesta convertir inversión en throughput (servicios, sueldo, promoción…)
//   I  (Inversión)         = inventarios + activos fijos a valor de compra
//   UN (Utilidad neta)     = T − OE (− reserva de depreciación)
//   ROI = UN / I  ·  Productividad = T / OE  ·  Rotación de la inversión = T / I
// ═══════════════════════════════════════════════════════════════

const _thr = { desde: '', hasta: '', atajo: 'mes', datos: null, cargando: 0 };
const THR_TVC = ['5101', '5103', '5104', '5107', '5117'];     // compras previas al inventario, costo de ventas, mermas/diferencias, variación de precio
const THR_OE_COSTO = ['5105', '5106', '5118', '5119'];               // mano de obra directa y carga fabril: son gasto operativo, no variables
const THR_INV = ['1301', '1302', '1303', '1304'];
const THR_FIJOS = ['1501', '1502'];

// ── Cálculo puro (se puede probar sin pantalla) ──
function thrCalc(asientos, cuentas, activos, desde, hasta) {
  const tipo = {}; (cuentas || []).forEach(c => { tipo[c.codigo] = c.tipo; });
  const nom = {}; (cuentas || []).forEach(c => { nom[c.codigo] = c.nombre; });
  asientos = (asientos || []).filter(a => !a.cierreEj);   // el cierre del ejercicio (31 dic) deja en cero las cuentas de resultado: no es movimiento del negocio
  const enPer = (asientos || []).filter(a => a.f >= desde && a.f <= hasta);
  const hastaH = (asientos || []).filter(a => a.f <= hasta);
  const saldoD = (lista, c) => lista.reduce((s, a) => s + (a.debe === c ? a.monto : 0) - (a.haber === c ? a.monto : 0), 0);   // deudor − acreedor
  const cods = new Set(); (asientos || []).forEach(a => { cods.add(a.debe); cods.add(a.haber); });
  let S = 0; const ventasDet = [];
  [...cods].filter(c => tipo[c] === 'ingreso').sort().forEach(c => { const v = -saldoD(enPer, c); if (v) { S += v; ventasDet.push({ c, n: nom[c] || c, v }); } });
  let TVC = 0; const tvcDet = [];
  THR_TVC.forEach(c => { const v = saldoD(enPer, c); if (v) { TVC += v; tvcDet.push({ c, n: nom[c] || c, v }); } });
  let OE = 0; const oeDet = [];
  [...cods].filter(c => (tipo[c] === 'gasto' && c !== '6105') || THR_OE_COSTO.includes(c)).sort().forEach(c => { const v = saldoD(enPer, c); if (v) { OE += v; oeDet.push({ c, n: nom[c] || c, v }); } });
  const T = S - TVC;
  // Reserva de depreciación (del módulo de Costos): (costo − residual) / vida útil, prorrateada por días del período
  const dias = Math.max(1, Math.round((new Date(hasta + 'T12:00:00') - new Date(desde + 'T12:00:00')) / 86400000) + 1);
  let reserva = 0;
  (activos || []).filter(x => x.activo !== false && Number(x.vida_util_meses) > 0).forEach(x => {
    const ini = String(x.inicio || '2000-01-01').slice(0, 10);
    const d0 = ini > desde ? ini : desde; if (d0 > hasta) return;
    const dd = Math.round((new Date(hasta + 'T12:00:00') - new Date(d0 + 'T12:00:00')) / 86400000) + 1;
    reserva += ((Number(x.costo) || 0) - (Number(x.valor_residual) || 0)) / Number(x.vida_util_meses) * (dd / 30.4375);
  });
  reserva = Math.round(reserva);
  // Goldratt: el inventario vale solo materiales. Lo que la contabilidad estándar le sumó de mano de obra y carga fabril aplicadas (5115/5116, menos lo ya llevado a 5108) se descuenta.
  const convInv = -(saldoD(hastaH, '5115') + saldoD(hastaH, '5116') + saldoD(hastaH, '5108'));
  const inv = THR_INV.reduce((s, c) => s + saldoD(hastaH, c), 0) - convInv;
  const fijos = THR_FIJOS.reduce((s, c) => s + saldoD(hastaH, c), 0) + saldoD(hastaH, '1590');
  const I = inv + fijos;
  const UN = T - OE - reserva;
  return { desde, hasta, dias, S, ventasDet, TVC, tvcDet, T, OE, oeDet, reserva, UN, inv, fijos, I,
    roi: I > 0 ? UN / I : null, roiAnual: I > 0 ? UN / I * (365 / dias) : null,
    prod: OE + reserva > 0 ? T / (OE + reserva) : null, rot: I > 0 ? T / I : null,
    equilibrio: T > 0 ? (OE + reserva) / T : null, tDia: T / dias };
}

// Throughput por semana (lunes a domingo) para ver el ritmo
function thrSemanas(asientos, desde, hasta) {
  const m = {};
  (asientos || []).filter(a => a.f >= desde && a.f <= hasta).forEach(a => {
    const d = new Date(a.f + 'T12:00:00'); const dow = (d.getDay() + 6) % 7; d.setDate(d.getDate() - dow);
    const k = d.toISOString().slice(0, 10); const w = m[k] = m[k] || { s: 0, tvc: 0 };
    if (a.haber === '4101' || a.haber === '4102' || a.haber === '4201') w.s += a.monto;
    if (a.debe === '4901') w.s -= a.monto;
    if (THR_TVC.includes(a.debe)) w.tvc += a.monto;
  });
  return Object.keys(m).sort().map(k => ({ k, s: m[k].s, tvc: m[k].tvc, t: m[k].s - m[k].tvc }));
}

// ── Pantalla ──
const _thrM = n => (typeof pmMoney === 'function' ? pmMoney(Math.round(n)) : '₡' + Math.round(n));
const _thrP = (v, d) => v == null ? '—' : (v * 100).toFixed(d == null ? 1 : d) + ' %';
const _thrX = v => v == null ? '—' : v.toFixed(2) + ' ×';

function thrRango(atajo) {
  const hoy = pmHoy(), y = hoy.slice(0, 4), m = hoy.slice(5, 7);
  if (atajo === 'mes') return [y + '-' + m + '-01', hoy];
  if (atajo === 'mesant') { const d = new Date(y + '-' + m + '-01T12:00:00'); d.setMonth(d.getMonth() - 1); const a = d.toISOString().slice(0, 10); const fin = new Date(y + '-' + m + '-01T12:00:00'); fin.setDate(0); return [a, fin.toISOString().slice(0, 10)]; }
  if (atajo === 'd30') return [pmSumarDias(hoy, -29), hoy];
  if (atajo === 'anio') return [y + '-01-01', hoy];
  if (atajo === 'todo') return [CONT_ARRANQUE, hoy];
  return [_thr.desde, _thr.hasta];
}
function thrAtajo(a) { _thr.atajo = a; if (a !== 'rango') { const r = thrRango(a); _thr.desde = r[0]; _thr.hasta = r[1]; } thrPintar(); }
function thrFechas(cual) {
  const d = document.getElementById('thr-d'), h = document.getElementById('thr-h');
  if (d && d.value) _thr.desde = d.value; if (h && h.value) _thr.hasta = h.value;
  if (_thr.hasta < _thr.desde) { if (cual === 'h') _thr.desde = _thr.hasta; else _thr.hasta = _thr.desde; } _thr.atajo = 'rango'; thrPintar();
}

async function thrCargar() {
  if (!pmDB.disponible()) return null;
  const [cuentas, activos] = await Promise.all([pmDB.get('cont_cuentas'), pmDB.get('cost_activos').catch(() => [])]);
  await contCargarBal();
  return { cuentas: cuentas || [], activos: activos || [], asientos: contAsientos(_cont.movs, _cont.manuales) };
}

async function thrInit() {
  const root = document.getElementById('thr-root'); if (!root) return;
  if (!pmDB.disponible()) { root.innerHTML = '<div class="ph"><span class="ph-icon">⚠️</span>Sin conexión a Supabase: este aplicativo lee de la contabilidad.</div>'; return; }
  if (!_thr.desde) { const r = thrRango('mes'); _thr.desde = r[0]; _thr.hasta = r[1]; }
  root.innerHTML = '<div class="ph"><span class="ph-icon">⏳</span>Calculando…</div>';
  const mi = ++_thr.cargando;
  try { const d = await thrCargar(); if (mi !== _thr.cargando) return; _thr.datos = d; thrPintar(); }
  catch (e) { root.innerHTML = '<div class="ph" style="color:var(--red)"><span class="ph-icon">⚠️</span>' + pmEsc(e.message) + '</div>'; }
}

function _thrCaja(titulo, valor, sub, color) {
  return `<div style="flex:1;min-width:150px;border:1px solid var(--border);border-radius:10px;padding:10px 14px;background:var(--bg3)">
    <div style="font-size:10px;text-transform:uppercase;letter-spacing:.8px;color:var(--cream2)">${titulo}</div>
    <div style="font-family:'Playfair Display',serif;font-size:24px;font-weight:900;color:${color || 'var(--gold2)'};line-height:1.15">${valor}</div>
    <div style="font-size:11px;color:var(--cream2)">${sub || ''}</div></div>`;
}
function _thrDet(lista) { return lista.length ? lista.map(x => `<div style="display:flex;justify-content:space-between;font-size:12px"><span>${pmEsc(x.c)} ${pmEsc(x.n)}</span><span style="font-family:'DM Mono',monospace">${_thrM(x.v)}</span></div>`).join('') : '<div style="font-size:12px;opacity:.6">sin movimientos</div>'; }

function thrPintar() {
  const root = document.getElementById('thr-root'); if (!root || !_thr.datos) return;
  const D = _thr.datos, r = thrCalc(D.asientos, D.cuentas, D.activos, _thr.desde, _thr.hasta);
  const at = (k, l) => `<button class="pill ${_thr.atajo === k ? 'on' : ''}" onclick="thrAtajo('${k}')">${l}</button>`;
  const inp = 'style="padding:5px 8px;border:1px solid var(--border);border-radius:6px;background:var(--bg3);color:inherit;font-size:13px"';
  const verde = 'var(--green,#2E6B45)', rojo = '#B3261E';
  const gana = r.UN >= 0;
  const sem = thrSemanas(D.asientos, _thr.desde, _thr.hasta);
  const maxT = Math.max(1, ...sem.map(x => Math.abs(x.t)));
  const lectura = r.T <= 0 ? 'Todavía no hay throughput en este período.' : (r.T >= r.OE + r.reserva
    ? `El negocio está <b>ganando</b>: cada ₡1 de gasto operativo (con reserva de depreciación) genera ₡${r.prod.toFixed(2)} de throughput.`
    : `El throughput no cubre el gasto operativo y la reserva: faltan <b>${_thrM(r.OE + r.reserva - r.T)}</b> para el equilibrio.`);
  root.innerHTML = `
    <div class="pills">${at('mes', 'Este mes')}${at('mesant', 'Mes anterior')}${at('d30', 'Últimos 30 días')}${at('anio', 'Este año')}${at('todo', 'Desde el arranque')}</div>
    <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:12px">
      <label style="font-size:12px">Desde <input type="date" id="thr-d" ${inp} value="${_thr.desde}" onchange="thrFechas('d')"></label>
      <label style="font-size:12px">Hasta <input type="date" id="thr-h" ${inp} value="${_thr.hasta}" onchange="thrFechas('h')"></label>
      <button class="btn btn-sm" onclick="thrInit()">🔄 Actualizar</button>
      <span style="font-size:11px;opacity:.7">Solo lectura: este aplicativo no guarda nada.</span></div>
    <div style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:10px">
      ${_thrCaja('T · Throughput', _thrM(r.T), 'Ventas netas − costos variables', r.T >= 0 ? verde : rojo)}
      ${_thrCaja('OE · Gasto operativo', _thrM(r.OE), 'Servicios, sueldo, promoción…')}
      ${_thrCaja('Reserva depreciación', _thrM(r.reserva), 'Equipo a valor de compra')}
      ${_thrCaja('UN · Utilidad neta', _thrM(r.UN), 'T − OE − reserva', gana ? verde : rojo)}
      ${_thrCaja('I · Inversión', _thrM(r.I), 'Inventarios + activos fijos')}</div>
    <div style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:14px">
      ${_thrCaja('ROI del período', _thrP(r.roi), 'UN ÷ I · anualizado ' + _thrP(r.roiAnual, 0), r.roi == null ? '' : (r.roi >= 0 ? verde : rojo))}
      ${_thrCaja('Productividad T ÷ OE', _thrX(r.prod), 'Meta: más de 1,00 ×')}
      ${_thrCaja('Rotación T ÷ I', _thrX(r.rot), 'Throughput por ₡ invertido')}
      ${_thrCaja('Punto de equilibrio', _thrP(r.equilibrio, 0), '% del T que se come el gasto')}
      ${_thrCaja('T por día', _thrM(r.tDia), r.dias + ' días')}</div>
    <div class="card" style="margin-bottom:12px"><div class="ctitle">Lectura</div><div style="font-size:14px">${lectura}</div></div>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:12px;margin-bottom:12px">
      <div class="card"><div class="ctitle">Ventas netas · ${_thrM(r.S)}</div>${_thrDet(r.ventasDet)}</div>
      <div class="card"><div class="ctitle">Costos totalmente variables · ${_thrM(r.TVC)}</div>${_thrDet(r.tvcDet)}</div>
      <div class="card"><div class="ctitle">Gasto operativo · ${_thrM(r.OE)}</div>${_thrDet(r.oeDet)}</div>
      <div class="card"><div class="ctitle">Inversión · ${_thrM(r.I)}</div>
        <div style="display:flex;justify-content:space-between;font-size:12px"><span>Inventarios</span><span style="font-family:'DM Mono',monospace">${_thrM(r.inv)}</span></div>
        <div style="display:flex;justify-content:space-between;font-size:12px"><span>Activos fijos a valor de compra</span><span style="font-family:'DM Mono',monospace">${_thrM(r.fijos)}</span></div></div></div>
    <div class="card"><div class="ctitle">Throughput por semana</div>${sem.length ? sem.map(x => `<div style="display:flex;align-items:center;gap:8px;font-size:12px;margin:3px 0"><span style="width:92px">${pmFmtDate(x.k)}</span>
      <div style="flex:1;background:var(--bg3);border-radius:4px;height:14px"><div style="width:${Math.round(Math.abs(x.t) / maxT * 100)}%;height:14px;border-radius:4px;background:${x.t >= 0 ? verde : rojo}"></div></div>
      <span style="width:200px;text-align:right;font-family:'DM Mono',monospace">${_thrM(x.t)} <span style="opacity:.6">(${_thrM(x.s)} − ${_thrM(x.tvc)})</span></span></div>`).join('') : '<div style="font-size:12px;opacity:.6">Sin movimientos en el período</div>'}</div>
    <div style="font-size:11px;opacity:.7;margin-top:10px">Costos variables = materia prima de lo vendido (costo de ventas 5103), mermas y diferencias (5104), variación de precio (5107) y las compras previas al 8 dic (5101); las compras actuales van a inventario y no son costo hasta que se venden. Mano de obra y carga fabril son gasto operativo, como pide Goldratt: aquí cuentan lo realmente pagado (5105/5106), no lo aplicado al estándar (5108/5115/5116), y la depreciación va como reserva (no se cuenta dos veces con 5109). La donación es gasto de promoción (OE), no costo variable.</div>`;
}

// ── KPI en el Dashboard ──
let _thrKpiT = 0;
async function thrKpi() {
  const box = document.getElementById('dash-thr'); if (!box || !pmDB.disponible()) return;
  if (Date.now() - _thrKpiT < 60000 && box.innerHTML) return;
  _thrKpiT = Date.now();
  try {
    const D = await thrCargar(); const r0 = thrRango('mes');
    const r = thrCalc(D.asientos, D.cuentas, D.activos, r0[0], r0[1]);
    const col = r.UN >= 0 ? 'var(--green,#2E6B45)' : '#B3261E';
    box.innerHTML = `<div class="card" style="cursor:pointer;margin:10px 0" onclick="showTab('pg-throughput')"><div class="ctitle">📈 Throughput del mes</div>
      <div style="display:flex;gap:18px;flex-wrap:wrap;align-items:flex-end">
        <div><div style="font-size:10px;opacity:.7">T</div><div style="font-family:'Playfair Display',serif;font-size:24px;font-weight:900;color:${col}">${_thrM(r.T)}</div></div>
        <div><div style="font-size:10px;opacity:.7">Gasto operativo</div><div style="font-size:16px;font-weight:700">${_thrM(r.OE + r.reserva)}</div></div>
        <div><div style="font-size:10px;opacity:.7">Utilidad neta</div><div style="font-size:16px;font-weight:700;color:${col}">${_thrM(r.UN)}</div></div>
        <div><div style="font-size:10px;opacity:.7">T ÷ OE</div><div style="font-size:16px;font-weight:700">${_thrX(r.prod)}</div></div>
        <div><div style="font-size:10px;opacity:.7">ROI mensual</div><div style="font-size:16px;font-weight:700">${_thrP(r.roi)}</div></div></div></div>`;
  } catch (e) { console.warn('[thr] kpi', e.message); }
}
