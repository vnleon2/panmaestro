// mps_forecast.js — MPS · Rolling forecast (matriz de 12 meses por producto)
// Prefijo de función: mpf
//
// DISEÑO: el MPS como rolling forecast, con la misma matriz del Budget de ventas (Costos).
//   · Meses ya vividos: se llenan solos con lo realmente VENDIDO = PAGADO (ventas_reales_matriz), sin canales; no se editan.
//   · Mes en curso y siguientes: valen lo que diga el budget hasta que se corrijan a mano. Lo corregido
//     queda en mps_forecast (sql_mps_forecast.sql). Borrar la celda vuelve al budget.
//   · El budget NUNCA cambia solo: aquí solo se lee.
//   · Venta = producción (sin inventario). Muestra el desvío contra el budget y la capacidad de cada mes.
//   · Los canales (comercial, doméstico, feria) siguen en la hoja "Estimado del mes"; el reparto por canal
//     queda para un módulo de demand manager más adelante.
// Reutiliza de Costos: la carga de datos, el cálculo de capacidad (cstBudCalcular) y los grupos por categoría
// de mercadeo (costos_budget.js).

// El primer mes de la matriz es el MISMO de todas las matrices de 12 meses de Costos (_cstBudInicio, guardado en CST_BUD_LS).
let _mpfRows = [];        // mps_forecast
let _mpfReal = {};        // 'AAAA-MM' → { producto_id: unidades reales }
let _mpfReq = 0;
let _mpfEdit = false;     // true = pantalla de Mercadeo (se cambia el forecast); false = lectura (MPS en Producción)
function _mpfRoot() { return document.getElementById(_mpfEdit ? 'mpf-root-mkt' : 'mpf-root'); }

const _MPF_CEL = 'padding:4px 6px;border-bottom:1px solid #E2E8F0;font-size:12px';
const _MPF_MONO = ";text-align:right;font-family:'DM Mono',monospace;white-space:nowrap";
const _MPF_HEAD = 'font-size:10px;letter-spacing:.6px;text-transform:uppercase;color:var(--cream2)';

function _mpfHoy() { return pmHoy().slice(0, 7); }
function _mpfMeses() { return _cstBudMeses(); }
function _mpfFila(pid, ym) { return _mpfRows.find(r => r.producto_id === pid && r.mes === ym) || null; }
function _mpfReal_(pid, ym) { return (_mpfReal[ym] && _mpfReal[ym][pid]) || 0; }

// Unidades de un producto en un mes: real si ya pasó; forecast corregido si existe; si no, el budget.
function mpfUnidades(pid, ym) {
  if (ym < _mpfHoy()) return _mpfReal_(pid, ym);
  const f = _mpfFila(pid, ym);
  return f ? Number(f.unidades) : _cstBudUn(pid, ym);
}
function mpfEsCorregido(pid, ym) { return ym >= _mpfHoy() && !!_mpfFila(pid, ym); }

// Demanda de UN mes para el MPS: { producto_id: { un, fuente } }, con la misma regla de mpfUnidades
// (real si el mes ya pasó; si no, forecast corregido o, en su defecto, budget). No dibuja nada ni
// necesita cargar Costos: solo lee 1 mes de cada tabla. El MPS la consulta, nunca la modifica.
async function mpfDemandaMes(ym) {
  const out = {};
  if (ym < _mpfHoy()) {
    const real = await cstRealPorMes(ym, _cstBudSumarMes(ym, 1));
    Object.keys(real[ym] || {}).forEach(pid => { out[pid] = { un: real[ym][pid], fuente: 'real' }; });
    return out;
  }
  const [bud, fc] = await Promise.all([
    pmDB.get('cost_budget_venta', { mes: ym + '-01' }),
    pmDB.get('mps_forecast', { mes: ym + '-01' })
  ]);
  (bud || []).forEach(r => { out[r.producto_id] = { un: Number(r.unidades) || 0, fuente: 'budget' }; });
  (fc || []).forEach(r => { out[r.producto_id] = { un: Number(r.unidades) || 0, fuente: 'forecast' }; });
  return out;
}

// Deja cargado lo necesario para consultar el forecast sin dibujar la pantalla (lo usa el MPS proyectado).
async function mpfDatosBase() {
  if (!(await cstBudAsegurarCostos())) return false;
  await cstBudCargarDatos();
  try {
    const r = await pmDB.get('mps_forecast');
    _mpfRows = (r || []).map(x => Object.assign({}, x, { mes: String(x.mes).slice(0, 7), unidades: Number(x.unidades) }));
  } catch (e) {
    _mpfRows = [];
    if (!/PGRST205|Could not find the table|42P01|404/.test(e.message)) throw e;   // sin la tabla = todo vale lo del budget
  }
  return true;
}

// ── Carga ───────────────────────────────────────────────────
async function mpfCargar(edit) {
  if (edit !== undefined) _mpfEdit = !!edit;   // sin argumento conserva el modo (navegación de meses, etc.)
  const root = _mpfRoot();
  if (!root) return;
  const otro = document.getElementById(_mpfEdit ? 'mpf-root' : 'mpf-root-mkt');
  if (otro) otro.innerHTML = '';              // evita ids repetidos entre las dos pantallas
  const req = ++_mpfReq;
  try { _cstBudInicio = localStorage.getItem(CST_BUD_LS) || _cstBudInicio; } catch (e) { /* ok */ }
  if (!/^\d{4}-\d{2}$/.test(_cstBudInicio)) _cstBudInicio = _cstBudMesHoy();
  root.innerHTML = '<div class="ph"><span class="ph-icon">⏳</span>Cargando...</div>';
  if (!(await cstBudAsegurarCostos())) { root.innerHTML = '<div class="ph"><span class="ph-icon">⚠️</span>No se pudieron cargar los datos de Costos</div>'; return; }
  await cstBudCargarDatos();   // budget y categorías de mercadeo
  try {
    const r = await pmDB.get('mps_forecast');
    _mpfRows = (r || []).map(x => Object.assign({}, x, { mes: String(x.mes).slice(0, 7), unidades: Number(x.unidades) }));
  } catch (e) {
    _mpfRows = [];
    const falta = /PGRST205|Could not find the table|42P01|404/.test(e.message);
    if (falta) { root.innerHTML = '<div class="ph" style="flex-direction:column;gap:6px"><span class="ph-icon">⚠️</span>Falta la tabla del forecast. Corré <b>sql_mps_forecast.sql</b> en el editor SQL y recargá la pantalla.</div>'; return; }
    pmToast('⚠️ ' + e.message, 'err');
  }
  await mfrCargar();   // cercas de tiempo y revisiones (mps_forecast_rev.js)
  try {
    _mpfReal = await cstRealPorMes(_cstBudMeses()[0], _cstBudSumarMes(_mpfHoy(), 1));   // meses vividos y lo real a hoy del mes en curso
  } catch (e) { console.warn('[mpfCargar real]', e.message); _mpfReal = {}; }
  if (req !== _mpfReq) return;
  mpfRender();
}

// Filtro de comodidad: oculta los panes con los 12 meses en cero.
let _mpfSolo = false;
function mpfSolo() { _mpfSolo = !_mpfSolo; mpfRender(); }
function mpfOrden(v) { pmOrdenSet('matriz', v); mpfRender(); }
function mpfSetInicio(v) {
  if (!/^\d{4}-\d{2}$/.test(v || '')) return;
  _cstBudInicio = v;
  try { localStorage.setItem(CST_BUD_LS, v); } catch (e) { /* ok */ }
  mpfCargar();
}
function mpfNav(d) { mpfSetInicio(_cstBudSumarMes(_cstBudMeses()[0], d)); }
function mpfHoy() { mpfSetInicio(_cstBudMesHoy()); }

// ── Guardar ─────────────────────────────────────────────────
// El forecast ya no se escribe celda por celda: los cambios se arman en un borrador y se emiten como una revisión numerada
// con cercas de tiempo (mps_forecast_rev.js: mfrSet / mfrEmitir). La base rechaza cualquier otra escritura.

// ── Pintado ─────────────────────────────────────────────────
function mpfRender() {
  const root = _mpfRoot();
  if (!root) return;
  if (!_cstRutProd.length) { root.innerHTML = '<div class="ph"><span class="ph-icon">🍞</span>No hay productos activos en Maestros</div>'; return; }
  const meses = _mpfMeses();
  const hoy = _mpfHoy();
  const grupos = _cstBudGrupos(_cstRutProd.slice());
  const th = (t, r, extra) => `<th ${extra || ''} style="${_MPF_CEL};${r ? 'text-align:right' : 'text-align:left'};${_MPF_HEAD}">${t}</th>`;
  const encMes = ym => {
    const rot = ym < hoy ? 'real' : (ym === hoy ? 'en curso · ' : '') + mfrEtiqueta(ym);
    return th(`${_cstBudMesTxt(ym)}<br><span style="font-weight:400;text-transform:none;letter-spacing:0">${rot}</span>`, 1);
  };
  const celda = (p, ym) => {
    if (ym < hoy) {
      const v = _mpfReal_(p.id, ym);
      return `<td style="${_MPF_CEL}${_MPF_MONO};background:#F1F5F9" title="Vendido real">${v > 0 ? _cstNum(v, 0) : '—'}</td>`;
    }
    return mfrCelda(p, ym, _MPF_CEL);
  };
  const conDatos = p => !_mpfSolo || meses.some(ym => (ym < hoy ? _mpfReal_(p.id, ym) : mpfUnidades(p.id, ym)) > 0);
  let ocultos = 0;
  grupos.forEach(g => { g.vis = g.prods.filter(conDatos); ocultos += g.prods.length - g.vis.length; });
  const filas = grupos.filter(g => g.vis.length).map(g => `
    <tr style="background:#F1F5F9"><td style="${_MPF_CEL};font-weight:600">${pmEsc(g.nombre)}</td>${meses.map(() => `<td style="${_MPF_CEL}"></td>`).join('')}</tr>
    ${g.vis.map(p => `<tr><td style="${_MPF_CEL};white-space:nowrap">${pmEsc(p.nombre)}</td>${meses.map(ym => celda(p, ym)).join('')}</tr>`).join('')}`).join('');
  const pie = (id, lbl, bold) => `<tr style="background:#F8FAFC"><td style="${_MPF_CEL};font-weight:600">${lbl}</td>${meses.map((ym, i) => `<td style="${_MPF_CEL}${_MPF_MONO};${bold ? 'font-weight:600' : ''}" id="mpf-${id}-${i}">—</td>`).join('')}</tr>`;
  root.innerHTML = `
    <div class="card" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
      <button class="btn btn-out btn-sm" onclick="mpfNav(-1)">◀</button>
      <label style="font-size:12px;display:flex;align-items:center;gap:6px">Primer mes de la matriz <input type="month" value="${meses[0]}" onchange="mpfSetInicio(this.value)"></label>
      <span style="font-size:12px;color:var(--cream2)">${_cstBudMesTxt(meses[0])} → ${_cstBudMesTxt(meses[11])}</span>
      <button class="btn btn-out btn-sm" onclick="mpfNav(1)">▶</button>
      <button class="btn btn-out btn-sm" onclick="mpfHoy()">Hoy</button>
      ${pmOrdenSelHTML('matriz', 'nombre', 'mpfOrden')}
      <button class="btn btn-out btn-sm" onclick="mpfSolo()" title="Oculta los panes con todos los meses en cero">${_mpfSolo ? '👁 Solo con números (' + ocultos + ' ocultos) · ver todos' : '👁 Ocultar panes en cero'}</button>
    </div>
    ${_mpfEdit ? '' : `<div class="card" style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;border-color:#B45309"><span style="font-size:12px">👁 <b>Solo lectura.</b> El rolling forecast lo cambia Mercadeo; aquí se consulta para producir.</span><span style="flex:1"></span><button class="btn btn-out btn-sm" onclick="showTab('pg-rolling-forecast')">🎯 Ir a Mercadeo › Rolling forecast</button></div>`}
    <div id="mfr-barra"></div>
    <div class="stats" id="mpf-stats"></div>
    <div id="mpf-avisos"></div>
    <div class="card" style="padding:0;overflow-x:auto">
      <table style="border-collapse:collapse;min-width:1000px;width:100%">
        <thead><tr>${th('Unidades por mes')}${meses.map(encMes).join('')}</tr></thead>
        <tbody>${filas}</tbody>
        <tfoot>
          ${pie('un', 'Total unidades (forecast)', 1)}
          ${pie('kg', 'Total kg de masa', 1)}
          ${pie('cap', 'Capacidad usada', 1)}
          ${pie('bud', 'Budget (unidades)')}
          ${pie('dev', 'Desvío contra el budget')}
        </tfoot>
      </table>
    </div>
    <div style="font-size:11px;color:var(--cream2);margin:4px 2px 0">Los meses con «real» son lo <b>realmente vendido</b> y no se editan. Cada celda muestra lo <b>vigente</b> del forecast (en negrita lo que ya se corrigió). ${_mpfEdit ? 'Los meses congelados no se tocan; los demás se cambian en el borrador respetando el % de su cerca y se emiten como una <b>revisión numerada</b>.' : 'Las revisiones se emiten en <b>Mercadeo › Rolling forecast</b>.'} El budget no cambia solo. El reparto por canal sigue en «Estimado del mes».</div>
    <div id="mfr-lista"></div>`;
  mfrBarra();
  mfrListaRender();
  mpfTotales();
}

function mpfTotales() {
  const meses = _mpfMeses();
  const hoy = _mpfHoy();
  const C = cstBudCalcular(mpfUnidadesBorr, meses);
  const set = (id, html, color, title) => { const el = document.getElementById(id); if (el) { el.innerHTML = html; el.style.color = color || ''; el.title = title || ''; } };
  const col = { ok: 'var(--green,#22A06B)', medio: '#B45309', alto: 'var(--red)' };
  const exceden = [];
  C.porMes.forEach((m, i) => {
    set(`mpf-un-${i}`, m.un > 0 ? _cstNum(m.un, 0) : '—');
    set(`mpf-kg-${i}`, m.kg > 0 ? _cstNum(m.kg, 1) : '—');
    const nv = _cstBudNivel(m.uso);
    set(`mpf-cap-${i}`, m.un > 0 && m.uso !== null ? _cstFmtPct(m.uso) : '—', nv && m.un > 0 ? col[nv] : '', m.un > 0 && m.donde ? 'Limita: ' + m.donde : '');
    if (m.ym >= hoy && m.un > 0 && m.uso !== null && m.uso > 100) exceden.push(m);
    const bud = _cstRutProd.reduce((a, p) => a + _cstBudUn(p.id, m.ym), 0);
    set(`mpf-bud-${i}`, bud > 0 ? _cstNum(bud, 0) : '—');
    const dev = bud > 0 ? (m.un - bud) / bud * 100 : null;
    set(`mpf-dev-${i}`, dev === null ? '—' : (dev > 0 ? '+' : '') + _cstNum(dev, 1) + ' %', dev === null || Math.abs(dev) < 0.05 ? '' : dev < 0 ? '#B45309' : 'var(--green,#22A06B)', dev === null ? '' : `${_cstNum(m.un - bud, 0)} unidades`);
  });
  const fut = C.porMes.filter(m => m.ym >= hoy && m.kg > 0);
  const stat = (lbl, val, sub) => `<div class="stat"><div class="stat-lbl">${lbl}</div><div class="stat-val" style="font-size:17px">${val}</div>${sub ? `<div class="stat-sub">${sub}</div>` : ''}</div>`;
  const real = C.porMes.filter(m => m.ym < hoy && m.un > 0);
  const stats = document.getElementById('mpf-stats');
  if (stats) {
    const kgFut = fut.reduce((a, m) => a + m.kg, 0);
    stats.innerHTML =
      stat('Meses vividos con venta', String(real.length), real.length ? `${_cstNum(real.reduce((a, m) => a + m.un, 0), 0)} unidades reales` : 'sin ventas reales en la ventana') +
      stat('Forecast de lo que viene', kgFut > 0 ? _cstNum(kgFut, 0) + ' kg' : '—', fut.length ? `${fut.length} mes${fut.length === 1 ? '' : 'es'} con unidades` : '') +
      stat('Meses que exceden la capacidad', C.hayTarifas ? String(exceden.length) : '—', C.hayTarifas ? (exceden.length ? exceden.map(m => _cstBudMesTxt(m.ym)).join(', ') : 'ninguno') : 'falta un período con capacidad');
  }
  const av = [];
  if (!C.hayTarifas) av.push({ r: 0, t: 'No hay un período con capacidad cargada en Costos: no se puede medir la capacidad (se define en Capacidad y reparto).' });
  exceden.forEach(m => av.push({ r: 1, t: `${_cstBudMesTxt(m.ym)}: el forecast usa ${_cstFmtPct(m.uso)} de la capacidad (${m.donde}).` }));
  if (C.sinMasa.length) av.push({ r: 0, t: `Sin masa por pieza (no suman kg): ${C.sinMasa.slice(0, 5).map(p => p.nombre).join(', ')}${C.sinMasa.length > 5 ? ` y ${C.sinMasa.length - 5} más` : ''}.` });
  const avEl = document.getElementById('mpf-avisos');
  if (avEl) {
    const rojo = av.some(a => a.r);
    avEl.innerHTML = av.length ? `<div class="card" style="border-color:${rojo ? 'var(--red)' : '#B45309'}"><div class="ctitle" style="color:${rojo ? 'var(--red)' : '#B45309'}">Revisar</div>${av.map(a => `<div style="font-size:12px;margin-bottom:3px;color:${a.r ? 'var(--red)' : '#B45309'}">⚠ ${pmEsc(a.t)}</div>`).join('')}</div>` : '';
  }
}
