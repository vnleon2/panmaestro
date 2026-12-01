// cierre_mes.js — CIERRE DE MES (prefijo cim)
//
// Qué hace
//   1) Foto del mes: congela, por producto, el budget, el forecast, la venta real PAGADA y la producción
//      real (órdenes emitidas), más los totales en colones de ventas y gastos del mes.
//      Con esa foto después se comparan los tres indicadores (presupuesto vs forecast, presupuesto vs real,
//      forecast vs real). El forecast de un mes es un hecho de ese momento: por eso se congela aquí.
//   2) Alimentar el forecast desde el budget: copia el budget de un mes al rolling forecast de ese mes
//      (así lo toma el MPS). Un mes ya cerrado no se toca.
//
// Todo el cálculo vive en la base (sql_cierre_mes.sql): cierre_mes_calcular, cierre_mes_cerrar,
// forecast_desde_budget. Esta pantalla solo llama esas funciones y pinta.
//   · Mes abierto → vista previa en vivo (no guarda nada hasta presionar "Cerrar mes").
//   · Mes cerrado → se muestra la foto congelada. "Volver a tomar la foto" la reemplaza (sube la versión).
// El budget nunca se modifica.

let _cimMes = '';          // 'AAAA-MM' del cierre que se está viendo
let _cimFcMes = '';        // 'AAAA-MM' del mes a alimentar desde el budget
let _cimDatos = null;      // { cierre, filas, congelado }
let _cimReq = 0;

const _CIM_CEL = 'padding:4px 8px;border-bottom:1px solid #E2E8F0;font-size:12px';
const _CIM_NUM = ";text-align:right;font-family:'DM Mono',monospace;white-space:nowrap";
const _CIM_HEAD = 'font-size:10px;letter-spacing:.6px;text-transform:uppercase;color:var(--cream2)';
const CIM_MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

// ═══════════════════════════════════════════════════════════
// FUNCIONES PURAS (se prueban sin pantalla)
// ═══════════════════════════════════════════════════════════

// 'AAAA-MM' + n meses → 'AAAA-MM'
function cimSumarMes(ym, n) {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, m - 1 + n, 1);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
}

function cimNombreMes(ym) {
  const [y, m] = ym.split('-').map(Number);
  return CIM_MESES[m - 1] + ' ' + y;
}

// filas de la foto → totales por columna
function cimTotales(filas) {
  const t = { budget: 0, forecast: 0, venta_real: 0, prod_real: 0 };
  (filas || []).forEach(f => {
    t.budget += Number(f.budget) || 0;
    t.forecast += Number(f.forecast) || 0;
    t.venta_real += Number(f.venta_real) || 0;
    t.prod_real += Number(f.prod_real) || 0;
  });
  return t;
}

// desvíos de una fila (o del total): real − budget, real − forecast, forecast − budget
function cimDesvios(f) {
  const b = Number(f.budget) || 0, fc = Number(f.forecast) || 0, r = Number(f.venta_real) || 0;
  return { rb: r - b, rf: r - fc, fb: fc - b };
}

// resumen de ventas (tabla ventas) → { ventas, pagados, reversos }
function cimResumenVentas(rows) {
  let ventas = 0, pagados = 0, reversos = 0;
  (rows || []).forEach(v => {
    ventas += Number(v.total) || 0;
    if (v.es_reverso) reversos++; else pagados++;
  });
  return { ventas, pagados, reversos };
}

function cimFmt(v) {
  v = Number(v) || 0;
  if (Math.abs(v) < 0.004) return '';
  return Math.abs(v - Math.round(v)) < 0.005 ? Math.round(v).toLocaleString('es-CR') : v.toLocaleString('es-CR', { maximumFractionDigits: 1 });
}
function cimFmtDesv(v) {
  v = Number(v) || 0;
  if (Math.abs(v) < 0.004) return '';
  const s = cimFmt(v);
  return (v > 0 ? '+' : '') + s;
}
function cimColorDesv(v) { v = Number(v) || 0; return v > 0.004 ? 'var(--green,#2E6B45)' : v < -0.004 ? 'var(--red,#C0392B)' : 'inherit'; }

function _cimFaltaBase(e) { return /cierre_mes|forecast_desde_budget|42883|42P01|PGRST202|PGRST205/i.test((e && e.message) || ''); }

// ═══════════════════════════════════════════════════════════
// CARGA
// ═══════════════════════════════════════════════════════════

function cimInit() {
  const hoy = pmHoy().slice(0, 7);
  if (!_cimMes) _cimMes = hoy;
  if (!_cimFcMes) _cimFcMes = cimSumarMes(hoy, 1);
  const a = document.getElementById('cim-mes'); if (a) a.value = _cimMes;
  const b = document.getElementById('cim-fc-mes'); if (b) b.value = _cimFcMes;
  cimCargar();
  cimFcCargar();
}

function cimSetMes(v) {
  if (!/^\d{4}-\d{2}$/.test(v || '')) return;
  _cimMes = v;
  cimCargar();
}
function cimMesNav(d) {
  _cimMes = cimSumarMes(_cimMes, d);
  const a = document.getElementById('cim-mes'); if (a) a.value = _cimMes;
  cimCargar();
}

async function cimCargar() {
  const req = ++_cimReq;
  const out = document.getElementById('cim-foto');
  if (!out) return;
  out.innerHTML = '<div class="card" style="color:var(--cream2);font-size:13px">Calculando ' + pmEsc(cimNombreMes(_cimMes)) + '…</div>';
  try {
    const ini = _cimMes + '-01', fin = cimSumarMes(_cimMes, 1) + '-01';
    const cierres = await pmDB.get('cierre_mes', { mes: ini });
    const cierre = (cierres && cierres[0]) || null;
    let filas, congelado = false, enc;
    if (cierre) {
      congelado = true;
      filas = await pmDB.get('cierre_mes_det', { mes: ini }, '*&order=producto_cod.asc&limit=1000');
      enc = { ventas: Number(cierre.ventas_colones) || 0, gastos: Number(cierre.gastos_colones) || 0,
              pagados: cierre.pedidos_pagados || 0, reversos: cierre.reversos || 0 };
    } else {
      const [calc, vts, gts] = await Promise.all([
        pmDB.rpc('cierre_mes_calcular', { p_mes: ini }),
        pmDB.get('ventas', {}, `total,es_reverso&fecha_pago=gte.${ini}&fecha_pago=lt.${fin}&limit=2000`),
        pmDB.get('gastos', {}, `monto&fecha=gte.${ini}&fecha=lt.${fin}&limit=2000`)
      ]);
      filas = Array.isArray(calc) ? calc : [];
      const rv = cimResumenVentas(vts);
      enc = { ventas: rv.ventas, gastos: (gts || []).reduce((s, g) => s + (Number(g.monto) || 0), 0), pagados: rv.pagados, reversos: rv.reversos };
    }
    if (req !== _cimReq) return;
    _cimDatos = { cierre, filas: filas || [], congelado, enc };
    cimRender();
  } catch (e) {
    if (req !== _cimReq) return;
    out.innerHTML = `<div class="card" style="color:var(--red);font-size:13px">${_cimFaltaBase(e)
      ? 'Falta crear el cierre en la base. Corré <b>sql_cierre_mes.sql</b> en el editor SQL de Supabase y recargá.'
      : 'No se pudo calcular el cierre: ' + pmEsc(e.message)}</div>`;
  }
}

// ═══════════════════════════════════════════════════════════
// PANTALLA — FOTO DEL MES
// ═══════════════════════════════════════════════════════════

function cimOrden(v) { pmOrdenSet('cierre', v); cimRender(); }

function cimRender() {
  const out = document.getElementById('cim-foto');
  const d = _cimDatos;
  if (!out || !d) return;
  const t = cimTotales(d.filas);
  const td = cimDesvios(t);
  const cerr = d.cierre;
  const estado = d.congelado
    ? `<span style="background:#2E6B45;color:#fff;border-radius:10px;padding:2px 10px;font-size:11px">🔒 Cerrado · v${cerr.version} · ${pmEsc(new Date(cerr.cerrado_at).toLocaleString('es-CR'))}</span>`
    : '<span style="background:#B7791F;color:#fff;border-radius:10px;padding:2px 10px;font-size:11px">Abierto · vista previa (nada guardado)</span>';
  const kpi = (lab, val) => `<div style="flex:1;min-width:140px"><div style="${_CIM_HEAD}">${lab}</div><div style="font-size:18px;font-family:'DM Mono',monospace">${val}</div></div>`;
  const modoOrd = pmOrdenGet('cierre', 'codigo');
  const so = document.getElementById('cim-orden'); if (so) so.value = modoOrd;
  const filasOrd = pmOrdenarProds(d.filas, modoOrd, f => f.producto_cod, f => f.producto_nombre);
  const cuerpo = filasOrd.map(f => {
    const ds = cimDesvios(f);
    return `<tr>
      <td style="${_CIM_CEL}">${pmEsc(f.producto_cod)}</td>
      <td style="${_CIM_CEL}">${pmEsc(f.producto_nombre || '')}</td>
      <td style="${_CIM_CEL + _CIM_NUM}">${cimFmt(f.budget)}</td>
      <td style="${_CIM_CEL + _CIM_NUM}">${cimFmt(f.forecast)}</td>
      <td style="${_CIM_CEL + _CIM_NUM};font-weight:${Number(f.venta_real) > 0 ? 700 : 400}">${cimFmt(f.venta_real)}</td>
      <td style="${_CIM_CEL + _CIM_NUM}">${cimFmt(f.prod_real)}</td>
      <td style="${_CIM_CEL + _CIM_NUM};color:${cimColorDesv(ds.rb)}">${cimFmtDesv(ds.rb)}</td>
      <td style="${_CIM_CEL + _CIM_NUM};color:${cimColorDesv(ds.rf)}">${cimFmtDesv(ds.rf)}</td>
    </tr>`;
  }).join('');
  const th = (txt, num) => `<th style="${_CIM_HEAD};text-align:${num ? 'right' : 'left'};padding:6px 8px;border-bottom:2px solid #CBD5E0;position:sticky;top:0;background:var(--card,#fff)">${txt}</th>`;
  out.innerHTML = `
    <div class="card">
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:10px">
        <div style="font-size:16px;font-weight:700;text-transform:capitalize">${pmEsc(cimNombreMes(_cimMes))}</div>${estado}
      </div>
      <div style="display:flex;gap:14px;flex-wrap:wrap;margin-bottom:8px">
        ${kpi('Ventas (neto de reversos)', pmMoney(d.enc.ventas))}
        ${kpi('Gastos', pmMoney(d.enc.gastos))}
        ${kpi('Pedidos pagados', d.enc.pagados)}
        ${kpi('Reversos', d.enc.reversos)}
      </div>
      <div style="display:flex;gap:14px;flex-wrap:wrap">
        ${kpi('Unidades budget', cimFmt(t.budget) || '0')}
        ${kpi('Unidades forecast', cimFmt(t.forecast) || '0')}
        ${kpi('Unidades vendidas (pagadas)', cimFmt(t.venta_real) || '0')}
        ${kpi('Unidades producidas', cimFmt(t.prod_real) || '0')}
      </div>
      <div style="font-size:11px;color:var(--cream2);margin-top:8px">
        Real − budget: <b style="color:${cimColorDesv(td.rb)}">${cimFmtDesv(td.rb) || '0'}</b> ·
        Real − forecast: <b style="color:${cimColorDesv(td.rf)}">${cimFmtDesv(td.rf) || '0'}</b> ·
        Forecast − budget: <b style="color:${cimColorDesv(td.fb)}">${cimFmtDesv(td.fb) || '0'}</b> ·
        Producido − vendido: <b>${cimFmtDesv(t.prod_real - t.venta_real) || '0'}</b> (lo producido en el mes que se paga después queda en el mes en que se paga)
      </div>
      <div style="margin-top:12px;display:flex;gap:8px;align-items:flex-end;flex-wrap:wrap">
        <div class="col" style="flex:1;min-width:220px"><label>Notas del cierre (opcional)</label>
          <input type="text" id="cim-notas" value="${pmEsc(cerr ? (cerr.notas || '') : '')}" placeholder="Ej: 2 pedidos quedaron por pagar, se cobran en diciembre"></div>
        <div class="col" style="flex:none"><button class="btn btn-gold" onclick="cimCerrar()">${d.congelado ? '🔁 Volver a tomar la foto' : '🔒 Cerrar mes'}</button></div>
      </div>
    </div>
    <div class="card" style="overflow-x:auto">
      <table style="border-collapse:collapse;width:100%;min-width:640px">
        <thead><tr>${th('Código')}${th('Producto')}${th('Budget', 1)}${th('Forecast', 1)}${th('Vendido', 1)}${th('Producido', 1)}${th('Real − budget', 1)}${th('Real − forecast', 1)}</tr></thead>
        <tbody>${cuerpo || `<tr><td colspan="8" style="${_CIM_CEL};color:var(--cream2)">Sin movimiento en ${pmEsc(cimNombreMes(_cimMes))}.</td></tr>`}</tbody>
        <tfoot><tr>
          <td style="${_CIM_CEL};font-weight:700" colspan="2">TOTAL</td>
          <td style="${_CIM_CEL + _CIM_NUM};font-weight:700">${cimFmt(t.budget)}</td>
          <td style="${_CIM_CEL + _CIM_NUM};font-weight:700">${cimFmt(t.forecast)}</td>
          <td style="${_CIM_CEL + _CIM_NUM};font-weight:700">${cimFmt(t.venta_real)}</td>
          <td style="${_CIM_CEL + _CIM_NUM};font-weight:700">${cimFmt(t.prod_real)}</td>
          <td style="${_CIM_CEL + _CIM_NUM};font-weight:700;color:${cimColorDesv(td.rb)}">${cimFmtDesv(td.rb)}</td>
          <td style="${_CIM_CEL + _CIM_NUM};font-weight:700;color:${cimColorDesv(td.rf)}">${cimFmtDesv(td.rf)}</td>
        </tr></tfoot>
      </table>
    </div>`;
}

async function cimCerrar() {
  const d = _cimDatos;
  if (!d) return;
  const t = cimTotales(d.filas);
  const msg = (d.congelado
    ? 'Este mes YA está cerrado (v' + d.cierre.version + '). Volver a tomar la foto reemplaza la anterior con los números de hoy.\n\n'
    : 'Vas a cerrar ' + cimNombreMes(_cimMes) + '. Queda congelada la foto del mes.\n\n')
    + 'Budget: ' + (cimFmt(t.budget) || 0) + ' u · Forecast: ' + (cimFmt(t.forecast) || 0) + ' u\n'
    + 'Vendido (pagado): ' + (cimFmt(t.venta_real) || 0) + ' u · Producido: ' + (cimFmt(t.prod_real) || 0) + ' u\n'
    + 'Ventas: ' + pmMoney(d.enc.ventas) + ' · Gastos: ' + pmMoney(d.enc.gastos) + '\n\n¿Continuar?';
  if (!confirm(msg)) return;
  const notas = (document.getElementById('cim-notas') || {}).value || null;
  try {
    await pmDB.rpc('cierre_mes_cerrar', { p_mes: _cimMes + '-01', p_notas: notas });
    pmToast('Mes cerrado: ' + cimNombreMes(_cimMes) + ' ✓');
    await cimCargar();
  } catch (e) {
    pmToast('No se pudo cerrar: ' + e.message, 'err', 5000);
  }
}

// ═══════════════════════════════════════════════════════════
// PANTALLA — ALIMENTAR EL FORECAST DESDE EL BUDGET
// ═══════════════════════════════════════════════════════════

function cimFcSetMes(v) {
  if (!/^\d{4}-\d{2}$/.test(v || '')) return;
  _cimFcMes = v;
  cimFcCargar();
}

let _cimFc = null;   // { budget: filas, forecast: filas, cerrado }
async function cimFcCargar() {
  const out = document.getElementById('cim-fc-info');
  if (!out) return;
  out.innerHTML = '<span style="color:var(--cream2)">Leyendo…</span>';
  try {
    const ini = _cimFcMes + '-01';
    const [bud, fc, cer] = await Promise.all([
      pmDB.get('cost_budget_venta', { mes: ini }, 'producto_id,unidades&limit=1000'),
      pmDB.get('mps_forecast', { mes: ini }, 'producto_id,unidades&limit=1000'),
      pmDB.get('cierre_mes', { mes: ini }, 'mes')
    ]);
    _cimFc = { budget: bud || [], forecast: fc || [], cerrado: !!(cer && cer.length) };
    const sum = rows => rows.reduce((s, r) => s + (Number(r.unidades) || 0), 0);
    const nom = pmEsc(cimNombreMes(_cimFcMes));
    out.innerHTML = `
      <div><b>Budget de ${nom}:</b> ${_cimFc.budget.length} productos · ${cimFmt(sum(_cimFc.budget)) || 0} unidades</div>
      <div><b>Forecast actual de ${nom}:</b> ${_cimFc.forecast.length ? _cimFc.forecast.length + ' filas · ' + (cimFmt(sum(_cimFc.forecast)) || 0) + ' unidades' : 'sin filas corregidas (el MPS usa el budget)'}</div>
      ${_cimFc.cerrado ? '<div style="color:var(--red)">Este mes ya está cerrado: su forecast quedó congelado en la foto.</div>' : ''}`;
    const btn = document.getElementById('cim-fc-btn');
    if (btn) btn.disabled = _cimFc.cerrado || !_cimFc.budget.length;
  } catch (e) {
    out.innerHTML = '<span style="color:var(--red)">' + (_cimFaltaBase(e) ? 'Falta correr sql_cierre_mes.sql en Supabase.' : 'No se pudo leer: ' + pmEsc(e.message)) + '</span>';
  }
}

async function cimFcCopiar() {
  const f = _cimFc;
  if (!f || f.cerrado || !f.budget.length) return;
  const sum = rows => rows.reduce((s, r) => s + (Number(r.unidades) || 0), 0);
  const msg = 'Se va a reemplazar el forecast de ' + cimNombreMes(_cimFcMes) + ' (' + f.forecast.length + ' filas · ' + (cimFmt(sum(f.forecast)) || 0) + ' u) '
    + 'por el budget (' + f.budget.length + ' productos · ' + (cimFmt(sum(f.budget)) || 0) + ' u).\n\n'
    + 'Las correcciones manuales del forecast de ese mes se pierden. El budget no se toca.\n\n¿Continuar?';
  if (!confirm(msg)) return;
  try {
    const r = await pmDB.rpc('forecast_desde_budget', { p_mes: _cimFcMes + '-01' });
    const fila = Array.isArray(r) ? r[0] : r;
    pmToast('Forecast de ' + cimNombreMes(_cimFcMes) + ' = budget (' + ((fila && fila.n_nuevas) || 0) + ' productos) ✓');
    await cimFcCargar();
  } catch (e) {
    pmToast('No se pudo copiar: ' + e.message, 'err', 5000);
  }
}
