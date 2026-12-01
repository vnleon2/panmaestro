// mps_proyectado.js — MPS · MPS proyectado a 12 meses (producción requerida por pan y mes)
// Prefijo de función: mpp
//
// DISEÑO: solo lectura. El MPS es un DERIVADO del rolling forecast (mps_forecast.js) y calcula, mes a mes:
//   inventario final objetivo = (forecast del mes siguiente ÷ días de ese mes) × días de política de ESE pan
//   producción del mes        = forecast del mes + inventario final objetivo − inventario inicial (nunca < 0)
//   inventario final real     = inventario inicial + producción − forecast   (es el inicial del mes que sigue)
// · La política de inventario es un parámetro PROPIO de cada pan, en días (tabla mps_politica_inv, sql_mps_politica_inv.sql).
//   Sin fila = 0 días: se produce justo lo que pide el forecast.
// · La ventana arranca en el primer mes de la matriz (el mismo selector de las demás matrices de 12 meses) y va 12 meses hacia adelante.
//   Nunca antes del mes en curso: NUNCA mira hacia atrás (los meses pasados son real, no plan).
// · Un mes SIN demanda no se produce (producción = 0), aunque el mes siguiente tenga estimado: el colchón se arma en el primer mes con demanda.
// · Primer mes: inventario inicial = el guardado en la hoja del MPS de ESE mes (0 si no hay); se escribe en la columna «Inv. inicial».
//   Si ese mes está aprobado, su demanda es lo aprobado (suma de canales) y no se mueve.
// · El mes 13 (que solo fija el inventario final del mes 12) se estima igual al mes 12 si no tiene budget ni forecast.
// · Solo escribe en mps_politica_inv (la política de cada pan). Los kg y la capacidad usada salen de Costos (cstBudCalcular) sobre la PRODUCCIÓN.

let _mppPol = {};              // producto_id → días de inventario final (política de cada pan; sin fila = 0)
let _mppPolFalta = false;      // true si la tabla mps_politica_inv no existe todavía
let _mppVista = 'prod';        // prod | dem | inv
let _mppApr = null;            // { producto_id: unidades aprobadas } si el mes en curso está aprobado
let _mppInvIni = {};           // producto_id → inventario inicial del mes en curso
let _mppIni = '';              // primer mes de la matriz (AAAA-MM): el MISMO de las demás matrices de 12 meses, nunca antes del mes en curso
let _mppPeriodo = null;        // fila de mps_periodos del mes en curso (null si todavía no existe)
let _mppRes = null;            // último cálculo
let _mppReq = 0;

// ── Cálculo puro ────────────────────────────────────────────
function mppDiasDelMes(ym) { const [y, m] = ym.split('-').map(Number); return new Date(y, m, 0).getDate(); }

// pids: productos; meses: ['AAAA-MM'×12]; mesSig: el mes que sigue al último;
// dem(pid, ym) → unidades de demanda; invIni: { pid: inventario inicial del primer mes };
// diasDe(pid) → días de inventario final de ese pan (su política).
function mppCalcular(pids, meses, mesSig, dem, invIni, diasDe) {
  const prod = {}, inv = {}, dm = {}, obj = {};
  pids.forEach(pid => {
    prod[pid] = {}; inv[pid] = {}; dm[pid] = {}; obj[pid] = {};
    let ini = Number(invIni[pid]) || 0;
    const dias = Number(diasDe(pid)) || 0;
    meses.forEach((ym, i) => {
      const sig = i + 1 < meses.length ? meses[i + 1] : mesSig;
      const f = Math.round(dem(pid, ym)) || 0;
      const fSig = Math.round(dem(pid, sig)) || 0;
      const objetivo = Math.ceil(fSig / mppDiasDelMes(sig) * dias - 1e-9);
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
// Primer mes de la matriz: el compartido (_cstBudInicio / CST_BUD_LS), pero nunca antes del mes en curso.
function mppInicioCompartido() {
  const hoy = pmHoy().slice(0, 7);
  try { _cstBudInicio = localStorage.getItem(CST_BUD_LS) || _cstBudInicio; } catch (e) { /* ok */ }
  const ini = /^\d{4}-\d{2}$/.test(_cstBudInicio) ? _cstBudInicio : hoy;
  return ini < hoy ? hoy : ini;
}

// inicio (opcional): fuerza el primer mes (lo usa el reporte de producción para que su mes quede dentro de la ventana).
async function mppAsegurar(inicio) {
  if (typeof mpfDatosBase !== 'function' || !(await mpfDatosBase())) return false;
  _mppIni = /^\d{4}-\d{2}$/.test(inicio || '') ? inicio : mppInicioCompartido();
  _mppApr = null; _mppInvIni = {};
  const per = await pmDB.get('mps_periodos', { mes: _mppIni + '-01' });
  const periodo = per && per[0];
  _mppPeriodo = periodo || null;
  if (periodo) {
    const inv = await pmDB.get('mps_inventario', { periodo_id: periodo.id });
    (inv || []).forEach(r => { _mppInvIni[r.producto_id] = Number(r.inv_inicial) || 0; });
    if (periodo.estado === 'aprobado') {
      const est = await pmDB.get('mps_estimado', { periodo_id: periodo.id });
      _mppApr = {};
      (est || []).forEach(r => { _mppApr[r.producto_id] = (_mppApr[r.producto_id] || 0) + (Number(r.cantidad) || 0); });
    }
  }
  await mppCargarPolitica();
  return true;
}

// Política de inventario de cada pan (días). Sin la tabla o sin fila = 0 días.
async function mppCargarPolitica() {
  _mppPol = {}; _mppPolFalta = false;
  try {
    const r = await pmDB.get('mps_politica_inv');
    (r || []).forEach(x => { _mppPol[x.producto_id] = Number(x.dias) || 0; });
  } catch (e) {
    if (/PGRST205|Could not find the table|42P01|404/.test(e.message)) _mppPolFalta = true;
    else console.warn('[mppCargarPolitica]', e.message);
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
  const hoy = _mppIni || mppInicioCompartido();   // primer mes de la matriz
  const meses = Array.from({ length: 12 }, (_, i) => _cstBudSumarMes(hoy, i));
  const mesSig = _cstBudSumarMes(hoy, 12);
  const dem0 = (pid, ym) => (ym === hoy && _mppApr) ? (_mppApr[pid] || 0) : mpfUnidades(pid, ym);
  // El mes 13 (solo sirve para el inventario final del mes 12) se estima igual al mes 12, salvo que ya tenga budget o forecast.
  const dem = (pid, ym) => { if (ym !== mesSig) return dem0(pid, ym); const v = dem0(pid, ym); return v > 0 ? v : dem0(pid, meses[11]); };
  const pids = _cstRutProd.map(p => p.id);
  const R = mppCalcular(pids, meses, mesSig, dem, _mppInvIni, pid => _mppPol[pid] || 0);
  const C = cstBudCalcular((pid, ym) => (R.prod[pid] && R.prod[pid][ym]) || 0, meses);
  return { hoy, meses, mesSig, dem, pids, R, C };
}

// Inventario inicial del mes en curso (el primero de la matriz): se guarda en la misma hoja del MPS
// del mes («Estimado del mes»), así que los dos lados siempre dicen lo mismo. Los meses siguientes se derivan.
async function mppSetIni(pid, valor) {
  const txt = String(valor).trim();
  const n = txt === '' ? 0 : parseFloat(txt.replace(',', '.'));
  if (isNaN(n) || n < 0) { pmToast('Inventario inicial: un número de 0 o más', 'err'); mppRender(); return; }
  if (_mppPeriodo && _mppPeriodo.estado === 'aprobado') { pmToast('El mes está aprobado: reábrelo en «Estimado del mes» para cambiar el inventario inicial', 'err'); mppRender(); return; }
  try {
    const per = await mpsAsegurarPeriodo(_mppIni);
    _mppPeriodo = _mppPeriodo || per;
    await pmDB.upsert('mps_inventario?on_conflict=periodo_id,producto_id', [{ periodo_id: per.id, producto_id: pid, inv_inicial: n }]);
    _mppInvIni[pid] = n;
  } catch (e) {
    console.warn('[mppSetIni]', e.message);
    pmToast('⚠️ No se pudo guardar: ' + e.message, 'err');
  }
  mppRender();
}

async function mppSetPol(pid, valor) {
  const txt = String(valor).trim();
  const n = txt === '' ? 0 : parseFloat(txt.replace(',', '.'));
  if (isNaN(n) || n < 0 || n > 31) { pmToast('Días de inventario: un número entre 0 y 31', 'err'); mppRender(); return; }
  try {
    await pmDB.upsert('mps_politica_inv?on_conflict=producto_id', [{ producto_id: pid, dias: n, updated_at: new Date().toISOString() }]);
    if (n === 0) delete _mppPol[pid]; else _mppPol[pid] = n;
  } catch (e) {
    console.warn('[mppSetPol]', e.message);
    pmToast('⚠️ No se pudo guardar: ' + e.message, 'err');
    await mppCargarPolitica();
  }
  mppRender();
}
// Cambia el primer mes de la matriz (compartido con las demás matrices de 12 meses).
function mppSetInicio(v) {
  if (!/^\d{4}-\d{2}$/.test(v || '')) return;
  if (v < pmHoy().slice(0, 7)) { pmToast('El MPS no mira hacia atrás: el primer mes es el mes en curso o uno posterior', 'err'); mppRender(); return; }
  _cstBudInicio = v;
  try { localStorage.setItem(CST_BUD_LS, v); } catch (e) { /* ok */ }
  mppCargar();
}
function mppVista(v) { _mppVista = v; mppRender(); }
// Filtro de comodidad: oculta los panes cuyos 12 meses están en cero en la vista actual.
let _mppSolo = false;
function mppSolo() { _mppSolo = !_mppSolo; mppRender(); }
function mppOrden(v) { pmOrdenSet('matriz', v); mppRender(); }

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
  const aprob = !!(_mppPeriodo && _mppPeriodo.estado === 'aprobado');
  const celdaIni = p => `<td style="${CEL}" title="${aprob ? 'Mes aprobado: no se cambia' : 'Inventario inicial de ' + _cstBudMesTxt(hoy) + ' (lo que hay al arrancar el mes). Los meses siguientes parten del final del anterior.'}"><input type="number" min="0" step="1" value="${_mppInvIni[p.id] || 0}" ${aprob ? 'disabled' : ''} onchange="mppSetIni('${p.id}',this.value)" onfocus="this.select()" style="width:54px;text-align:right${aprob ? ';opacity:.55' : ''}"></td>`;
  const celdaPol = p => `<td style="${CEL}" title="Política de inventario final de este pan, en días (0 = producir justo el forecast)"><input type="number" min="0" max="31" step="0.5" value="${_mppPol[p.id] || 0}" onchange="mppSetPol('${p.id}',this.value)" onfocus="this.select()" style="width:54px;text-align:right"></td>`;
  const conDatos = p => !_mppSolo || meses.some(ym => M[p.id][ym] > 0);
  let ocultos = 0;
  grupos.forEach(g => { g.vis = g.prods.filter(conDatos); ocultos += g.prods.length - g.vis.length; });
  const filas = grupos.filter(g => g.vis.length).map(g => `
    <tr style="background:#F1F5F9"><td style="${CEL};font-weight:600">${pmEsc(g.nombre)}</td><td style="${CEL}"></td><td style="${CEL}"></td>${meses.map(() => `<td style="${CEL}"></td>`).join('')}</tr>
    ${g.vis.map(p => `<tr><td style="${CEL};white-space:nowrap">${pmEsc(p.nombre)}</td>${celdaIni(p)}${celdaPol(p)}${meses.map(ym => celda(p, ym)).join('')}</tr>`).join('')}`).join('');
  const suma = (mat, ym) => pids.reduce((a, pid) => a + (mat[pid][ym] || 0), 0);
  const col = { ok: 'var(--green,#22A06B)', medio: '#B45309', alto: 'var(--red)' };
  const pie = (lbl, fn, bold) => `<tr style="background:#F8FAFC"><td style="${CEL};font-weight:600">${lbl}</td><td style="${CEL}${MONO}">${lbl === 'Total a producir (u)' ? num(pids.reduce((a, pid) => a + (_mppInvIni[pid] || 0), 0)) : ''}</td><td style="${CEL}"></td>${meses.map((ym, i) => { const r = fn(ym, i); return `<td style="${CEL}${MONO};${bold ? 'font-weight:600' : ''};color:${r.c || ''}" title="${r.t || ''}">${r.v}</td>`; }).join('')}</tr>`;
  const num = (n, d) => n > 0 ? _cstNum(n, d || 0) : '—';
  const exceden = [];
  C.porMes.forEach(m => { if (m.un > 0 && m.uso !== null && m.uso > 100) exceden.push(m); });
  const mesActual = pmHoy().slice(0, 7);
  const th_ = `<thead><tr>${th('Unidades por mes')}${th('Inv. inicial<br><span style="font-weight:400;text-transform:none;letter-spacing:0">' + _cstBudMesTxt(hoy) + '</span>', 1)}${th('Inv. final (días)', 1)}${meses.map(ym => th(`${_cstBudMesTxt(ym)}${ym === mesActual || (ym === hoy && _mppApr) ? '<br><span style="font-weight:400;text-transform:none;letter-spacing:0">' + [ym === mesActual ? 'en curso' : '', ym === hoy && _mppApr ? 'aprobado' : ''].filter(Boolean).join(' · ') + '</span>' : ''}`, 1)).join('')}</tr></thead>`;
  const titulo = { prod: 'A producir', dem: 'Demanda (forecast)', inv: 'Inventario final' }[_mppVista];
  const avisos = [];
  if (!C.hayTarifas) avisos.push('No hay un período con capacidad cargada en Costos: no se puede medir la capacidad.');
  exceden.forEach(m => avisos.push(`${_cstBudMesTxt(m.ym)}: la producción usa ${_cstFmtPct(m.uso)} de la capacidad (${m.donde}).`));
  if (C.sinMasa.length) avisos.push(`Sin masa por pieza (no suman kg): ${C.sinMasa.slice(0, 5).map(p => p.nombre).join(', ')}${C.sinMasa.length > 5 ? ` y ${C.sinMasa.length - 5} más` : ''}.`);
  root.innerHTML = `
    <div class="card" style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
      <label style="font-size:12px">Primer mes de la matriz
        <input type="month" min="${mesActual}" value="${hoy}" onchange="mppSetInicio(this.value)"></label>
      <label style="font-size:12px">Ver
        <select onchange="mppVista(this.value)">
          <option value="prod" ${_mppVista === 'prod' ? 'selected' : ''}>A producir</option>
          <option value="dem" ${_mppVista === 'dem' ? 'selected' : ''}>Demanda (forecast)</option>
          <option value="inv" ${_mppVista === 'inv' ? 'selected' : ''}>Inventario final</option>
        </select></label>
      ${pmOrdenSelHTML('matriz', 'nombre', 'mppOrden')}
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
    ${_mppPolFalta ? '<div class="card" style="border-color:#B45309;font-size:12px">⚠ Falta la tabla de la política de inventario: corré <b>sql_mps_politica_inv.sql</b> en el editor SQL y recargá. Mientras tanto todos los panes valen 0 días.</div>' : ''}
    <div style="font-size:11px;color:var(--cream2);margin:4px 2px 0">Este MPS es un <b>derivado del rolling forecast</b>: si Ventas corrige el forecast, esto se recalcula. Cada mes: <b>producción = demanda + inventario final objetivo − inventario inicial</b>. El inventario final objetivo de cada pan son los <b>días de su política</b> (columna «Inv. final (días)», 0 = producir justo lo del forecast) sobre la demanda del <b>mes siguiente</b> (forecast ÷ días de ese mes × días), y el inventario final de un mes es el inicial del próximo. El inventario inicial del primer mes lo escribes en la columna «Inv. inicial» (es el mismo que usa «Estimado del mes»): si lo cambias o pones días de política, todos los números de la matriz se recalculan. Pasa el cursor sobre una celda para ver demanda, objetivo e inventario. El mes 13 (solo para el inventario final del último mes) se estima igual al mes 12 mientras no tenga budget.</div>`;
}
