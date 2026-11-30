// mps_proyectado.js — MPS · MPS proyectado a 12 meses (producción requerida por pan y mes)
// Prefijo de función: mpp
//
// DISEÑO: solo lectura. Parte del rolling forecast (mps_forecast.js) y calcula, mes a mes:
//   inventario final objetivo = (forecast del mes siguiente ÷ días de ese mes) × días de inventario  (lineal)
//   producción del mes        = forecast del mes + inventario final objetivo − inventario inicial (nunca < 0)
//   inventario final real     = inventario inicial + producción − forecast   (es el inicial del mes que sigue)
// · Política: 2 días de inventario final (editable, se recuerda en este navegador). Base por defecto = PROMEDIO DE VENTA
//   REAL (pagada) DE LOS 6 MESES COMPLETOS ANTERIORES al mes en curso: objetivo = 2 × (unidades vendidas ÷ días de esos 6 meses),
//   igual todos los meses, y SOLO para panes con historial y con estimado (> 0) en el mes siguiente; si ese mes es cero → objetivo 0. La otra base (forecast del mes siguiente ÷ días × días) sigue disponible en el selector.
// · La ventana arranca en el mes en curso y va 12 meses hacia adelante: NUNCA mira hacia atrás (los meses pasados son real, no plan).
// · Un mes SIN demanda no se produce (producción = 0), aunque el mes siguiente tenga estimado: el colchón se arma en el primer mes con demanda.
// · Mes en curso: inventario inicial = el guardado en la hoja del MPS del mes (0 si no hay).
//   Si ese mes está aprobado, su demanda es lo aprobado (suma de canales) y no se mueve.
// · El mes 13 (que solo fija el inventario final del mes 12) se estima igual al mes 12 si no tiene budget ni forecast.
// · No escribe en ninguna tabla. Los kg y la capacidad usada salen de Costos (cstBudCalcular) sobre la PRODUCCIÓN.

const MPP_LS = 'pm_mpp_dias';
let _mppDias = 2;
const MPP_LS_BASE = 'pm_mpp_base';
let _mppBase = 'prom6';        // prom6 = promedio de venta real de 6 meses | fc = forecast del mes siguiente
let _mppTasa = {};             // producto_id → unidades por día (promedio de los 6 meses completos anteriores)
let _mppTasaInfo = null;       // { desde, hasta, dias } de la ventana del promedio; null si no se pudo leer
let _mppVista = 'prod';        // prod | dem | inv
let _mppApr = null;            // { producto_id: unidades aprobadas } si el mes en curso está aprobado
let _mppInvIni = {};           // producto_id → inventario inicial del mes en curso
let _mppRes = null;            // último cálculo
let _mppReq = 0;

// ── Cálculo puro ────────────────────────────────────────────
function mppDiasDelMes(ym) { const [y, m] = ym.split('-').map(Number); return new Date(y, m, 0).getDate(); }

// pids: productos; meses: ['AAAA-MM'×12]; mesSig: el mes que sigue al último;
// dem(pid, ym) → unidades de demanda; invIni: { pid: inventario inicial del primer mes }; dias: días de inventario final.
function mppCalcular(pids, meses, mesSig, dem, invIni, dias, tasa) {
  const prod = {}, inv = {}, dm = {}, obj = {};
  pids.forEach(pid => {
    prod[pid] = {}; inv[pid] = {}; dm[pid] = {}; obj[pid] = {};
    let ini = Number(invIni[pid]) || 0;
    meses.forEach((ym, i) => {
      const sig = i + 1 < meses.length ? meses[i + 1] : mesSig;
      const f = Math.round(dem(pid, ym)) || 0;
      const fSig = Math.round(dem(pid, sig)) || 0;
      // Con tasa (unidades/día de la venta real de 6 meses): el colchón solo se da si el pan TIENE HISTORIAL (tasa > 0)
      // y TIENE ESTIMADO para el mes siguiente (fSig > 0). Si el mes que sigue es cero, el objetivo es cero.
      // Sin tasa → forecast del mes siguiente ÷ días de ese mes.
      const objetivo = tasa ? (fSig > 0 ? Math.max(0, Math.ceil((Number(tasa[pid]) || 0) * dias - 1e-9)) : 0)
                            : Math.ceil(fSig / mppDiasDelMes(sig) * dias - 1e-9);
      // Mes sin demanda → no se produce (el inventario que ya hay se conserva para el mes siguiente).
      const p = f <= 0 ? 0 : Math.max(0, Math.ceil(f + objetivo - ini - 1e-9));
      const fin = ini + p - f;
      dm[pid][ym] = f; obj[pid][ym] = objetivo; prod[pid][ym] = p; inv[pid][ym] = fin;
      ini = fin;
    });
  });
  return { prod, inv, dem: dm, obj };
}

// ── Carga ───────────────────────────────────────────────────
// Deja cargado todo lo que hace falta para calcular (sin dibujar). Devuelve false si no se pudo.
async function mppAsegurar() {
  try { const d = parseFloat(localStorage.getItem(MPP_LS)); if (d >= 0) _mppDias = d; } catch (e) { /* ok */ }
  try { const b = localStorage.getItem(MPP_LS_BASE); if (b === 'prom6' || b === 'fc') _mppBase = b; } catch (e) { /* ok */ }
  if (typeof mpfDatosBase !== 'function' || !(await mpfDatosBase())) return false;
  const hoy = pmHoy().slice(0, 7);
  _mppApr = null; _mppInvIni = {};
  const per = await pmDB.get('mps_periodos', { mes: hoy + '-01' });
  const periodo = per && per[0];
  if (periodo) {
    const inv = await pmDB.get('mps_inventario', { periodo_id: periodo.id });
    (inv || []).forEach(r => { _mppInvIni[r.producto_id] = Number(r.inv_inicial) || 0; });
    if (periodo.estado === 'aprobado') {
      const est = await pmDB.get('mps_estimado', { periodo_id: periodo.id });
      _mppApr = {};
      (est || []).forEach(r => { _mppApr[r.producto_id] = (_mppApr[r.producto_id] || 0) + (Number(r.cantidad) || 0); });
    }
  }
  await mppCargarTasa(hoy);
  return true;
}

// Promedio de venta real (pagada) de los 6 meses COMPLETOS anteriores al mes en curso, en unidades por día.
// Lee ventas_reales_matriz(año) (sql_ventas_reales.sql). Si no se puede leer, la base cae al forecast.
async function mppCargarTasa(hoy) {
  _mppTasa = {}; _mppTasaInfo = null;
  try {
    const meses = Array.from({ length: 6 }, (_, i) => _cstBudSumarMes(hoy, i - 6));   // hoy-6 … hoy-1
    const anios = Array.from(new Set(meses.map(m => parseInt(m.slice(0, 4), 10))));
    const lotes = await Promise.all(anios.map(a => pmDB.rpc('ventas_reales_matriz', { p_anio: a })));
    const dias = meses.reduce((a, m) => a + mppDiasDelMes(m), 0);
    const set = new Set(meses);
    const suma = {};
    lotes.forEach(l => (l || []).forEach(f => {
      if (set.has(String(f.mes).slice(0, 7))) suma[f.producto_id] = (suma[f.producto_id] || 0) + (Number(f.unidades) || 0);
    }));
    Object.keys(suma).forEach(pid => { _mppTasa[pid] = Math.max(0, suma[pid]) / dias; });
    _mppTasaInfo = { desde: meses[0], hasta: meses[5], dias };
  } catch (e) {
    console.warn('[mppCargarTasa]', e.message);   // sin la consulta: la base cae al forecast
  }
}

async function mppCargar() {
  const root = document.getElementById('mpp-root');
  if (!root) return;
  const req = ++_mppReq;
  root.innerHTML = '<div class="ph"><span class="ph-icon">⏳</span>Cargando...</div>';
  try {
    if (!(await mppAsegurar())) { root.innerHTML = '<div class="ph"><span class="ph-icon">⚠️</span>No se pudieron cargar los datos del forecast y de Costos</div>'; return; }
  } catch (e) {
    if (req !== _mppReq) return;
    console.warn('[mppCargar]', e.message);
    root.innerHTML = '<div class="ph" style="flex-direction:column;gap:6px"><span class="ph-icon">⚠️</span>No se pudo cargar: ' + pmEsc(e.message) + '</div>';
    return;
  }
  if (req !== _mppReq) return;
  mppRender();
}

// Plan de producción de los 12 meses con los datos ya cargados (lo usa también el plan de capacidad).
function mppPlan() {
  const hoy = pmHoy().slice(0, 7);
  const meses = Array.from({ length: 12 }, (_, i) => _cstBudSumarMes(hoy, i));
  const mesSig = _cstBudSumarMes(hoy, 12);
  const dem0 = (pid, ym) => (ym === hoy && _mppApr) ? (_mppApr[pid] || 0) : mpfUnidades(pid, ym);
  // El mes 13 (solo sirve para el inventario final del mes 12) se estima igual al mes 12, salvo que ya tenga budget o forecast.
  // Con la base de promedio de 6 meses NO se inventa el mes 13: si no tiene budget ni forecast, el pan no recibe colchón en el mes 12.
  const dem = (pid, ym) => { if (ym !== mesSig || mppUsaProm6()) return dem0(pid, ym); const v = dem0(pid, ym); return v > 0 ? v : dem0(pid, meses[11]); };
  const pids = _cstRutProd.map(p => p.id);
  const R = mppCalcular(pids, meses, mesSig, dem, _mppInvIni, _mppDias, mppUsaProm6() ? _mppTasa : null);
  const C = cstBudCalcular((pid, ym) => (R.prod[pid] && R.prod[pid][ym]) || 0, meses);
  return { hoy, meses, mesSig, dem, pids, R, C };
}

function mppUsaProm6() { return _mppBase === 'prom6' && !!_mppTasaInfo; }
function mppBase(v) {
  _mppBase = v === 'fc' ? 'fc' : 'prom6';
  try { localStorage.setItem(MPP_LS_BASE, _mppBase); } catch (e) { /* ok */ }
  mppRender();
}

function mppDias(v) {
  const n = parseFloat(String(v).replace(',', '.'));
  if (isNaN(n) || n < 0 || n > 31) { pmToast('Días de inventario: un número entre 0 y 31', 'err'); mppRender(); return; }
  _mppDias = n;
  try { localStorage.setItem(MPP_LS, String(n)); } catch (e) { /* ok */ }
  mppRender();
}
function mppVista(v) { _mppVista = v; mppRender(); }
// Filtro de comodidad: oculta los panes cuyos 12 meses están en cero en la vista actual.
let _mppSolo = false;
function mppSolo() { _mppSolo = !_mppSolo; mppRender(); }

// ── Pintado ─────────────────────────────────────────────────
function mppRender() {
  const root = document.getElementById('mpp-root');
  if (!root) return;
  if (!_cstRutProd.length) { root.innerHTML = '<div class="ph"><span class="ph-icon">🍞</span>No hay productos activos en Maestros</div>'; return; }
  const { hoy, meses, mesSig, dem, pids, R, C } = mppPlan();
  _mppRes = R;
  const M = _mppVista === 'dem' ? R.dem : _mppVista === 'inv' ? R.inv : R.prod;
  const CEL = 'padding:4px 6px;border-bottom:1px solid #E2E8F0;font-size:12px';
  const MONO = ";text-align:right;font-family:'DM Mono',monospace;white-space:nowrap";
  const HEAD = 'font-size:10px;letter-spacing:.6px;text-transform:uppercase;color:var(--cream2)';
  const th = (t, r) => `<th style="${CEL};${r ? 'text-align:right' : 'text-align:left'};${HEAD}">${t}</th>`;
  const grupos = _cstBudGrupos(_cstRutProd.slice());
  const celda = (p, ym) => {
    const v = M[p.id][ym];
    const tip = `Demanda ${_cstNum(R.dem[p.id][ym], 0)} · inventario final objetivo ${_cstNum(R.obj[p.id][ym], 0)} · inventario final ${_cstNum(R.inv[p.id][ym], 0)}`;
    return `<td style="${CEL}${MONO}${v ? '' : ';color:#94A3B8'}" title="${tip}">${v ? _cstNum(v, 0) : '—'}</td>`;
  };
  const conDatos = p => !_mppSolo || meses.some(ym => M[p.id][ym] > 0);
  let ocultos = 0;
  grupos.forEach(g => { g.vis = g.prods.filter(conDatos); ocultos += g.prods.length - g.vis.length; });
  const filas = grupos.filter(g => g.vis.length).map(g => `
    <tr style="background:#F1F5F9"><td style="${CEL};font-weight:600">${pmEsc(g.nombre)}</td>${meses.map(() => `<td style="${CEL}"></td>`).join('')}</tr>
    ${g.vis.map(p => `<tr><td style="${CEL};white-space:nowrap">${pmEsc(p.nombre)}</td>${meses.map(ym => celda(p, ym)).join('')}</tr>`).join('')}`).join('');
  const suma = (mat, ym) => pids.reduce((a, pid) => a + (mat[pid][ym] || 0), 0);
  const col = { ok: 'var(--green,#22A06B)', medio: '#B45309', alto: 'var(--red)' };
  const pie = (lbl, fn, bold) => `<tr style="background:#F8FAFC"><td style="${CEL};font-weight:600">${lbl}</td>${meses.map((ym, i) => { const r = fn(ym, i); return `<td style="${CEL}${MONO};${bold ? 'font-weight:600' : ''};color:${r.c || ''}" title="${r.t || ''}">${r.v}</td>`; }).join('')}</tr>`;
  const num = (n, d) => n > 0 ? _cstNum(n, d || 0) : '—';
  const exceden = [];
  C.porMes.forEach(m => { if (m.un > 0 && m.uso !== null && m.uso > 100) exceden.push(m); });
  const th_ = `<thead><tr>${th('Unidades por mes')}${meses.map(ym => th(`${_cstBudMesTxt(ym)}${ym === hoy ? '<br><span style="font-weight:400;text-transform:none;letter-spacing:0">en curso' + (_mppApr ? ' · aprobado' : '') + '</span>' : ''}`, 1)).join('')}</tr></thead>`;
  const titulo = { prod: 'A producir', dem: 'Demanda (forecast)', inv: 'Inventario final' }[_mppVista];
  const avisos = [];
  if (!C.hayTarifas) avisos.push('No hay un período con capacidad cargada en Costos: no se puede medir la capacidad.');
  exceden.forEach(m => avisos.push(`${_cstBudMesTxt(m.ym)}: la producción usa ${_cstFmtPct(m.uso)} de la capacidad (${m.donde}).`));
  if (C.sinMasa.length) avisos.push(`Sin masa por pieza (no suman kg): ${C.sinMasa.slice(0, 5).map(p => p.nombre).join(', ')}${C.sinMasa.length > 5 ? ` y ${C.sinMasa.length - 5} más` : ''}.`);
  root.innerHTML = `
    <div class="card" style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
      <label style="font-size:12px">Inventario final (días)
        <input type="number" min="0" max="31" step="0.5" value="${_mppDias}" onchange="mppDias(this.value)" style="width:64px;text-align:right"></label>
      <label style="font-size:12px">Base del inventario
        <select onchange="mppBase(this.value)">
          <option value="prom6" ${_mppBase === 'prom6' ? 'selected' : ''}>Promedio de venta de 6 meses</option>
          <option value="fc" ${_mppBase === 'fc' ? 'selected' : ''}>Forecast del mes siguiente</option>
        </select></label>
      <label style="font-size:12px">Ver
        <select onchange="mppVista(this.value)">
          <option value="prod" ${_mppVista === 'prod' ? 'selected' : ''}>A producir</option>
          <option value="dem" ${_mppVista === 'dem' ? 'selected' : ''}>Demanda (forecast)</option>
          <option value="inv" ${_mppVista === 'inv' ? 'selected' : ''}>Inventario final</option>
        </select></label>
      <button class="btn btn-out btn-sm" onclick="mppSolo()" title="Oculta los panes con todos los meses en cero">${_mppSolo ? '👁 Solo con números (' + ocultos + ' ocultos) · ver todos' : '👁 Ocultar panes en cero'}</button>
      <span style="flex:1"></span>
      <b style="font-size:12px;color:var(--cream2)">${titulo} · 12 meses desde ${_cstBudMesTxt(hoy)}</b>
    </div>
    ${avisos.length ? `<div class="card" style="border-color:${exceden.length ? 'var(--red)' : '#B45309'}"><div class="ctitle" style="color:${exceden.length ? 'var(--red)' : '#B45309'}">Revisar</div>${avisos.map(a => `<div style="font-size:12px;margin-bottom:3px">⚠ ${pmEsc(a)}</div>`).join('')}</div>` : ''}
    <div class="card" style="padding:0;overflow-x:auto">
      <table style="border-collapse:collapse;min-width:1000px;width:100%">
        ${th_}
        <tbody>${filas}</tbody>
        <tfoot>
          ${pie('Total a producir (u)', ym => ({ v: num(suma(R.prod, ym)) }), 1)}
          ${pie('Total kg de masa', (ym, i) => ({ v: num(C.porMes[i].kg, 1) }), 1)}
          ${pie('Capacidad usada', (ym, i) => { const m = C.porMes[i], nv = _cstBudNivel(m.uso); return { v: m.un > 0 && m.uso !== null ? _cstFmtPct(m.uso) : '—', c: nv && m.un > 0 ? col[nv] : '', t: m.un > 0 && m.donde ? 'Limita: ' + m.donde : '' }; }, 1)}
          ${pie('Demanda (u)', ym => ({ v: num(suma(R.dem, ym)) }))}
          ${pie('Inventario final (u)', ym => ({ v: num(suma(R.inv, ym)) }))}
        </tfoot>
      </table>
    </div>
    <div style="font-size:11px;color:var(--cream2);margin:4px 2px 0">Cada mes: <b>producción = demanda + inventario final objetivo − inventario inicial</b>. El inventario final objetivo son <b>${_mppDias} día${_mppDias === 1 ? '' : 's'}</b> ${mppUsaProm6()
      ? `de la <b>venta real promedio de los 6 meses completos anteriores</b> (${_cstBudMesTxt(_mppTasaInfo.desde)} a ${_cstBudMesTxt(_mppTasaInfo.hasta)}, ${_mppTasaInfo.dias} días; pagada, con reversos restando), igual todos los meses, y solo para el pan que tiene historial de venta y estimado en el mes siguiente (si el mes que sigue es cero, no hay colchón)`
      : `de la demanda del <b>mes siguiente</b> (forecast ÷ días de ese mes × días)${_mppBase === 'prom6' ? ' — no se pudo leer la venta real, se usa el forecast' : ''}`}, y el inventario final de un mes es el inicial del próximo. El mes en curso parte del inventario inicial guardado en «Estimado del mes». Pasa el cursor sobre una celda para ver demanda, objetivo e inventario. El mes 13 (solo para el inventario final del último mes) se estima igual al mes 12 mientras no tenga budget. Todo sale del rolling forecast: si Ventas lo corrige, esto se recalcula.</div>`;
}
