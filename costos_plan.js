// costos_plan.js — Módulo de Costos · Plan de producción del período (por semanas)
// Prefijo cst (cstPln = pantalla y datos, cstPlnCalc = cálculo puro)
// Depende de costos_core.js, costos_maestros.js, costos_personal.js, costos_laboral.js,
// costos_gastos.js, costos_capacidad.js, costos_rutas.js y costos_tasas.js.
//
// DISEÑO: instrumento del módulo de Costos (más adelante será parte del MRP). Tabla propia
// cost_plan (sql_costos_plan.sql), colgada de cost_periodos. Lee productos, rutas y tarifas;
// NUNCA escribe en ellos.
// - El plan va semana por semana: las semanas de lunes a domingo que tocan el período
//   (octubre 2026: 28 sep–4 oct, 5–11, 12–18, 19–25 y 26 oct–1 nov). Los días que caen fuera
//   del período quedan bloqueados y no cuentan.
// - Por cada producto y día se asigna la cantidad de piezas que estará disponible como
//   producto terminado.
// - Cada pieza consume su ruta (entrega 6): horas-hombre por departamento, horas de reloj
//   (horno, máquina, cámara) y kg de masa. Se mide contra lo que el período tiene de capacidad:
//     · base de cada departamento productivo (kg de masa, horas-horno, HH...) ÷ su capacidad normal
//     · horas-hombre usadas ÷ horas-hombre productivas de la nómina del departamento
// - Simplificación: el consumo se cuenta el día en que el producto queda disponible; no se
//   adelanta al día en que realmente se amasa u hornea.

let _cstPlnRows = [];    // cost_plan del período seleccionado
let _cstPlnIds = [];     // productos que están en la hoja (con cantidades o recién agregados)
let _cstPlnSem = 1;      // semana que se está viendo (1 = la primera del período)
let _cstPlnMpsOk = false;  // true si se pudo leer el MPS (forecast/budget) para marcar los panes que no están en él
let _cstPlnSolo = false;  // true = mostrar solo los productos con producción en la semana que se ve

const CST_PLN_DIAS = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
const CST_PLN_MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const CST_PLN_NO_HABIL = [6];   // posiciones (0 = lunes) de los días que no se planean por defecto (el reparto del forecast no usa el domingo). Si Producción ▸ Análisis de programación semanal programa el domingo, ese día SÍ se ve y se cuenta
// Overtime: trabajar el domingo no es overtime por sí solo. Solo son horas extra las que pasan de 48 h de trabajo en la semana (por persona).
const CST_PLN_TOPE_SEM_H = 48;
const CST_PLN_MAX_SEM = 6;
const CST_PLN_OK = 85;   // % de uso hasta el cual la capacidad se considera holgada
const _CST_PLN_COL = { ok: '#2f855a', medio: '#b7791f', alto: 'var(--red)' };

// ── Calendario (puro) ───────────────────────────────────────
function _cstPlnMs(iso) { const p = String(iso).split('-').map(Number); return Date.UTC(p[0], p[1] - 1, p[2]); }
function _cstPlnIso(ms) {
  const d = new Date(ms);
  return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0') + '-' + String(d.getUTCDate()).padStart(2, '0');
}
function _cstPlnCorto(iso) { const p = String(iso).split('-'); return parseInt(p[2], 10) + ' ' + CST_PLN_MESES[parseInt(p[1], 10) - 1]; }

// ¿El día cuenta en el plan? Los hábiles sí; el domingo (no hábil) solo si está dentro del período: lo que se programe ahí se ve y se cuenta
function _cstPlnDiaCuenta(s, i) { return !!(s.activos[i] || (CST_PLN_NO_HABIL.includes(i) && s.dentro && s.dentro[i])); }
// Personas activas de la nómina (para el tope de 48 h por persona); 0 si la nómina no está cargada
function _cstPlnPersonas() {
  try { return (typeof _cstColabs !== 'undefined' && Array.isArray(_cstColabs) ? _cstColabs : []).filter(c => c.activo !== false).length; } catch (e) { return 0; }
}
// Overtime de una semana: horas-hombre del plan por encima de 48 h × personas. null si no se puede medir.
function cstPlnOvertime(hh) {
  const n = _cstPlnPersonas();
  if (!(n > 0) || hh === null || hh === undefined || isNaN(hh)) return null;
  const tope = CST_PLN_TOPE_SEM_H * n;
  return { n, tope, exceso: Math.max(0, hh - tope), porPersona: hh / n };
}
// Semanas de lunes a domingo que tocan el período. Cada una: n (1...), fechas[7], activos[7]
// (el día cae dentro del período) y las puntas con su rótulo.
function cstPlnSemanasLista(inicio, fin) {
  if (!inicio || !fin) return { lista: [], recortado: false };
  const a = _cstPlnMs(inicio), b = _cstPlnMs(fin);
  if (isNaN(a) || isNaN(b) || b < a) return { lista: [], recortado: false };
  const dow = new Date(a).getUTCDay();            // 0 = domingo
  let lunes = a - ((dow + 6) % 7) * 86400000;
  const lista = [];
  let recortado = false;
  while (lunes <= b) {
    if (lista.length >= CST_PLN_MAX_SEM) { recortado = true; break; }
    const fechas = [0, 1, 2, 3, 4, 5, 6].map(i => _cstPlnIso(lunes + i * 86400000));
    const activos = [0, 1, 2, 3, 4, 5, 6].map(i => { const m = lunes + i * 86400000; return m >= a && m <= b && !CST_PLN_NO_HABIL.includes(i); });
    const dentro = [0, 1, 2, 3, 4, 5, 6].map(i => { const m = lunes + i * 86400000; return m >= a && m <= b; });   // el día cae dentro del período (hábil o no)
    lista.push({ n: lista.length + 1, fechas, activos, dentro, diasAct: activos.filter(Boolean).length, ini: fechas[0], fin: fechas[6] });
    lunes += 7 * 86400000;
  }
  return { lista, recortado };
}

// ── Utilidades ──────────────────────────────────────────────
function _cstPlnProd(id) { return _cstRutProd.find(p => p.id === id) || null; }

// ── Selector de productos ───────────────────────────────────
// Muestra TODOS los productos activos que aún no están en el plan: primero los que tienen ruta
// (entran al cálculo de capacidad) y luego los que no; dentro de cada bloque por familia y por código.
const CST_PLN_FAMILIAS = [
  { id: 'pan_mm', nombre: 'Pan de masa madre' }, { id: 'pan', nombre: 'Pan' },
  { id: 'boll', nombre: 'Pan dulce y bollería' }, { id: 'galleta', nombre: 'Galletas' }, { id: 'otro', nombre: 'Otros' },
];
function _cstPlnFamilia(p) {
  const r = typeof cstRecetaProd === 'function' ? cstRecetaProd(p) : null;
  if (typeof _pvClase === 'function') return _pvClase(r, { nombre: p.nombre, tipo: p.tipo });
  return p.tipo === 'galleta' ? 'galleta' : p.tipo === 'pan' ? 'pan' : 'otro';
}
function _cstPlnTieneRuta(p) { const r = _cstRutaDe(p.id); return !!(r && _cstRutaLineas(r.id).length); }
// Texto sin tildes ni mayúsculas, para buscar «masa madre» y encontrar «Masa Madre» o «Pan de Jamón» con «jamon».
function _cstPlnNorm(t) { return String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(); }
function _cstPlnCoincide(p, filtro) {
  const palabras = _cstPlnNorm(filtro).split(/\s+/).filter(Boolean);
  if (!palabras.length) return true;
  const txt = _cstPlnNorm((p.codigo || '') + ' ' + (p.nombre || ''));
  return palabras.every(w => txt.includes(w));
}
function _cstPlnCant(prodId, semana, dia) {
  const r = _cstPlnRows.find(x => x.producto_id === prodId && x.semana === semana && x.dia === dia);
  return r ? Number(r.cantidad) : 0;
}
function _cstPlnSemList() {
  const per = _cstPerActual();
  return per ? cstPlnSemanasLista(per.inicio, per.fin) : { lista: [], recortado: false };
}
function _cstPlnColor(pct) { return pct > 100 ? _CST_PLN_COL.alto : pct > CST_PLN_OK ? _CST_PLN_COL.medio : _CST_PLN_COL.ok; }
function _cstPlnFmt(n, dec) { return n === null || n === undefined || isNaN(n) ? '—' : _cstNum(n, dec === undefined ? 1 : dec); }
function _cstPlnRangoTxt(s) { return _cstPlnCorto(s.ini) + ' – ' + _cstPlnCorto(s.fin); }

// ── Cálculo (puro) ──────────────────────────────────────────
// ids: productos de la hoja · cant(prodId, semana, dia): piezas · semanas: lista de semanas del
// período · tarifas: tarifas por departamento · sel: número de la semana que se está viendo.
// Devuelve el consumo por producto, los totales por día de la semana elegida, el resumen por
// semana y el uso de capacidad por departamento en todo el período.
function cstPlnCalc(ids, cant, semanas, tarifas, sel) {
  const z7 = () => [0, 0, 0, 0, 0, 0, 0];
  const suma = a => a.reduce((x, y) => x + y, 0);
  const tot = { pz: z7(), kg: z7(), hh: z7() };          // días de la semana elegida
  const horasDia = {};                                    // depto_id → horas por día (semana elegida)
  const dem = {};                                         // depto_id → consumo de su base
  tarifas.forEach(t => { dem[t.depto_id] = { q: 0, hh: 0, qSel: 0, hhSel: 0 }; });
  const porSemana = semanas.map(s => ({ s, pz: 0, kg: 0, hh: 0, horas: 0 }));
  const filas = [];
  const sinMedir = [];

  ids.forEach(id => {
    const prod = _cstPlnProd(id);
    if (!prod) return;
    const ruta = _cstRutaDe(id);
    const lineas = ruta ? _cstRutaLineas(ruta.id) : [];
    const sinRuta = !ruta || !lineas.length;
    const rc = sinRuta ? null : cstRutaCalc(prod, ruta, lineas);
    const kgPz = rc ? rc.kgPz : cstMasaPiezaKg(prod, null);
    const f = { prod, dias: z7(), pzSel: 0, kgSel: 0, hhSel: 0, pzTot: 0, kgTot: 0, hhTot: 0, kgPz, hhPz: 0, sinRuta, avisos: [] };
    if (sinRuta) f.avisos.push('no tiene ruta: no consume horas, solo suma kg');
    else rc.avisos.forEach(a => f.avisos.push(a));
    if (!(kgPz > 0)) f.avisos.push('no tiene masa por pieza (peso del producto o de la ruta)');

    const cons = {};                                      // depto_id → { hh, h } por pieza
    if (rc) {
      rc.filas.forEach(x => {
        const dId = x.etapa ? x.etapa.depto_id : '';
        const c = cons[dId] = cons[dId] || { hh: 0, h: 0 };
        if (x.minPz !== null) { c.hh += x.hhPz / 60; c.h += x.minPz / 60; }
      });
    }
    Object.keys(cons).forEach(dId => { f.hhPz += cons[dId].hh; });

    semanas.forEach((s, i) => {
      const dias = [1, 2, 3, 4, 5, 6, 7].map(d => (_cstPlnDiaCuenta(s, d - 1) ? cant(id, s.n, d) : 0));
      const pz = suma(dias);
      const esSel = s.n === sel;
      f.pzTot += pz;
      porSemana[i].pz += pz; porSemana[i].kg += pz * kgPz; porSemana[i].hh += pz * f.hhPz;
      tarifas.forEach(t => {
        const c = cons[t.depto_id] || { hh: 0, h: 0 };
        let q = null;
        if (t.driver_codigo === 'HH') q = c.hh;
        else if (CST_TAS_HORAS.includes(t.driver_codigo)) q = c.h;
        else if (t.driver_codigo === 'KG_MASA') q = cons[t.depto_id] ? kgPz : 0;
        else if (t.driver_codigo === 'PIEZA') q = cons[t.depto_id] ? 1 : 0;
        const d = dem[t.depto_id];
        if (q === null) { if (pz > 0 && !sinMedir.includes(t.depto.nombre)) sinMedir.push(t.depto.nombre); }
        else { d.q += q * pz; if (esSel) d.qSel += q * pz; }
        d.hh += c.hh * pz;
        if (esSel) d.hhSel += c.hh * pz;
        if (CST_TAS_HORAS.includes(t.driver_codigo)) {
          porSemana[i].horas += c.h * pz;
          if (esSel) { const arr = horasDia[t.depto_id] = horasDia[t.depto_id] || z7(); dias.forEach((n, k) => { arr[k] += c.h * n; }); }
        }
      });
      if (esSel) {
        f.dias = dias; f.pzSel = pz; f.kgSel = pz * kgPz; f.hhSel = pz * f.hhPz;
        dias.forEach((n, k) => { tot.pz[k] += n; tot.kg[k] += n * kgPz; tot.hh[k] += n * f.hhPz; });
      }
    });
    f.kgTot = f.pzTot * kgPz; f.hhTot = f.pzTot * f.hhPz;
    filas.push(f);
  });

  const deptos = tarifas.map(t => {
    const d = dem[t.depto_id];
    const cap = t.cap > 0 ? t.cap : 0;
    const hhDisp = t.hh > 0 ? t.hh : 0;
    return {
      t, qSel: d.qSel, qMes: d.q, cap, pct: cap > 0 ? d.q / cap * 100 : null,
      hhSel: d.hhSel, hhMes: d.hh, hhDisp, pctHH: hhDisp > 0 ? d.hh / hhDisp * 100 : null,
      horas: horasDia[t.depto_id] || null,
    };
  });
  return {
    filas, deptos, tot, porSemana, sinMedir,
    pzSel: suma(tot.pz), kgSel: suma(tot.kg), hhSel: suma(tot.hh),
    pzMes: suma(porSemana.map(x => x.pz)), kgMes: suma(porSemana.map(x => x.kg)), hhMes: suma(porSemana.map(x => x.hh)),
  };
}

function _cstPlnCalcular() {
  const tas = cstTasActuales();
  return cstPlnCalc(_cstPlnIds, _cstPlnCant, _cstPlnSemList().lista, tas.tarifas, _cstPlnSem);
}

// ── Carga ───────────────────────────────────────────────────
async function cstPlnInit() {
  if (!pmDB.disponible()) { pmToast('Sin conexión Supabase', 'err'); return; }
  await cstCfgCargar();
  try {
    await cstPersonalDatos();
    await cstPerCargar();
    await cstRutDatos();
  } catch (e) {
    console.warn('[cstPlnInit]', e.message);
    pmToast('⚠️ ' + _cstErr(e, 'sql_costos_maestros.sql, sql_costos_personal.sql, sql_costos_gastos.sql, sql_costos_rutas.sql y sql_costos_plan.sql'), 'err');
    return;
  }
  cstPerInicial();
  await cstPlnCargar();
  cstPerLlenarSelectId('cstpl-periodo');
  cstPlnRender();
}

// Solo las filas del plan (sin recalcular tarifas); mantiene los productos ya agregados a la hoja
async function _cstPlnCargarFilas() {
  _cstPlnRows = [];
  if (!_cstPerSel) return;
  try {
    const r = await pmDB.get('cost_plan', { periodo_id: _cstPerSel });
    _cstPlnRows = (r || []).map(x => Object.assign({}, x, { semana: Number(x.semana), dia: Number(x.dia), cantidad: Number(x.cantidad) }));
  } catch (e) {
    console.warn('[cstPlnCargarFilas]', e.message);
    pmToast('⚠️ ' + _cstErr(e, 'sql_costos_plan.sql'), 'err');
  }
  _cstPlnRows.forEach(r => { if (!_cstPlnIds.includes(r.producto_id) && _cstPlnProd(r.producto_id)) _cstPlnIds.push(r.producto_id); });
  _cstPlnIds.sort((a, b) => _cstPlnProd(a).nombre.localeCompare(_cstPlnProd(b).nombre, 'es'));
}

// Carga lo que hace falta para saber qué panes están en el MPS (forecast corregido o, si no, budget) en los meses del período.
async function _cstPlnCargarMps() {
  _cstPlnMpsOk = false;
  try {
    if (typeof mpfUnidades !== 'function') return;
    const meses = _cstGasMesesPer();
    if (!meses.length) return;
    await cstBudCargarDatos();
    const r = await pmDB.get('mps_forecast');
    _mpfRows = (r || []).map(x => Object.assign({}, x, { mes: String(x.mes).slice(0, 7), unidades: Number(x.unidades) }));
    try { _mpfReal = await cstRealPorMes(meses[0], _cstBudSumarMes(meses[meses.length - 1], 1)); } catch (e) { _mpfReal = {}; }
    _cstPlnMpsOk = true;
  } catch (e) { console.warn('[_cstPlnCargarMps]', e.message); }
}
// ¿Tiene el pan unidades en el MPS en algún mes del período?
function _cstPlnEnMps(id) {
  const meses = _cstGasMesesPer();
  return meses.some(ym => (Number(mpfUnidades(id, ym)) || 0) > 0);
}

async function cstPlnCargar() {
  await cstTasCargar();   // capacidad, reparto, nómina, gastos y tarifas del período
  await _cstPlnCargarMps();
  _cstPlnIds = [];
  await _cstPlnCargarFilas();
  // semana inicial: la que contiene hoy, o la primera
  const lista = _cstPlnSemList().lista;
  const hoy = pmHoy();
  const act = lista.find(s => hoy >= s.ini && hoy <= s.fin);
  _cstPlnSem = act ? act.n : 1;
}

async function cstPlnElegirPer(id) {
  _cstPerSel = id || '';
  try { localStorage.setItem(CST_PER_LS, _cstPerSel); } catch (e) { /* ok */ }
  await cstPlnCargar();
  cstPlnRender();
}

function cstPlnSolo() { _cstPlnSolo = !_cstPlnSolo; cstPlnRender(); }

function cstPlnSemana(n) {
  _cstPlnSem = n;
  cstPlnRender();
}

// ── Cargar desde el MPS (rolling forecast) ──────────────────
// Reparte las unidades mensuales del MPS (real si el mes ya pasó; forecast corregido; si no, el Budget) entre los días
// activos de cada mes dentro del período. Es un punto de partida: no cambia el Budget ni el forecast, y lo que quede en el
// plan se puede ajustar a mano. Reemplaza las cantidades de los productos que tengan unidades en el MPS.
function cstPlnDesdeMpsCalc(meses, unFn) {
  const { lista } = _cstPlnSemList();
  const out = [];
  const prods = new Set();
  meses.forEach(ym => {
    const dias = [];
    lista.forEach(s => s.fechas.forEach((f, i) => { if (s.activos[i] && f.slice(0, 7) === ym) dias.push({ n: s.n, dia: i + 1 }); }));
    if (!dias.length) return;
    _cstRutProd.forEach(p => {
      const q = Math.round(Number(unFn(p.id, ym)) || 0);
      if (q <= 0) return;
      prods.add(p.id);
      mpbRepartir(q, dias.length).forEach((v, k) => { if (v > 0) out.push({ producto_id: p.id, semana: dias[k].n, dia: dias[k].dia, cantidad: v }); });
    });
  });
  return { filas: out, productos: [...prods] };
}

async function cstPlnDesdeMps() {
  const per = _cstPerActual();
  if (!per) { pmToast('Elegí un período', 'err'); return; }
  if (typeof mpfUnidades !== 'function') { pmToast('Falta el módulo del MPS', 'err'); return; }
  const meses = _cstGasMesesPer();
  if (!meses.length) { pmToast('El período no tiene fechas válidas', 'err'); return; }
  try {
    await cstBudCargarDatos();
    const r = await pmDB.get('mps_forecast');
    _mpfRows = (r || []).map(x => Object.assign({}, x, { mes: String(x.mes).slice(0, 7), unidades: Number(x.unidades) }));
  } catch (e) { _mpfRows = []; console.warn('[cstPlnDesdeMps forecast]', e.message); }
  try { _mpfReal = await cstRealPorMes(meses[0], _cstBudSumarMes(meses[meses.length - 1], 1)); } catch (e) { _mpfReal = {}; console.warn('[cstPlnDesdeMps real]', e.message); }
  const calc = cstPlnDesdeMpsCalc(meses, mpfUnidades);
  if (!calc.filas.length) { pmToast('El MPS no tiene unidades en los meses de este período', 'err'); return; }
  if (!confirm(`Se cargan ${calc.productos.length} productos desde el MPS (rolling forecast de ${meses.join(', ')}), repartidos en los días del período. Las cantidades que ya tengan esos productos en el plan se reemplazan. El Budget y el forecast no cambian. ¿Seguir?`)) return;
  const ids = new Set(calc.productos);
  const borrar = _cstPlnRows.filter(r => ids.has(r.producto_id)).map(r => r.id);
  try {
    await pmDB.hardDeleteMany('cost_plan', borrar);
    await pmDB.insert('cost_plan', calc.filas.map(f => Object.assign({ periodo_id: _cstPerSel }, f)), false);
    pmToast(`✅ Plan cargado desde el MPS: ${calc.productos.length} productos`, 'ok');
  } catch (e) {
    console.warn('[cstPlnDesdeMps]', e.message);
    pmToast('⚠️ No se pudo cargar: ' + _cstErr(e, 'sql_costos_plan.sql'), 'err');
  }
  await _cstPlnCargarFilas();
  cstPlnRender();
}

// ── Pantalla ────────────────────────────────────────────────
const _CST_PLN_TH = 'padding:6px 8px;font-size:10px;letter-spacing:.5px;text-transform:uppercase;color:var(--cream2);text-align:right;white-space:nowrap;border-bottom:1px solid #E2E8F0';
const _CST_PLN_TD = 'padding:5px 8px;text-align:right;font-family:\'DM Mono\',monospace;font-size:12px;white-space:nowrap;border-bottom:1px solid #F1F5F9';
// Celda con piezas (> 0): se pinta para que la semana se lea de un vistazo
const _CST_PLN_CON = 'background:#FEF3C7;border-color:#D69E2E;font-weight:700';
function cstPlnRender() {
  const per = _cstPerActual();
  const estEl = document.getElementById('cstpl-estado');
  const tabEl = document.getElementById('cstpl-tabla');
  if (!estEl || !tabEl) return;
  if (!per) {
    estEl.textContent = '';
    ['cstpl-stats', 'cstpl-avisos', 'cstpl-cap', 'cstpl-sems', 'cstpl-pills'].forEach(i => { const e = document.getElementById(i); if (e) e.innerHTML = ''; });
    tabEl.innerHTML = _cstPh('📅', 'Creá primero un período en Costo laboral y cargá sus datos');
    return;
  }
  const { lista } = _cstPlnSemList();
  if (!lista.length) {
    estEl.textContent = '';
    tabEl.innerHTML = _cstPh('📅', 'El período no tiene fechas válidas: revisalas en Costo laboral');
    return;
  }
  if (!lista.some(s => s.n === _cstPlnSem)) _cstPlnSem = 1;
  const semAct = lista.find(s => s.n === _cstPlnSem);
  estEl.innerHTML = `<span class="badge ${per.estado === 'borrador' ? 'b0' : 'b3'}">${pmEsc(per.estado)}</span> <span style="font-size:11px;color:var(--cream2)">${pmEsc(per.inicio)} → ${pmEsc(per.fin)} · ${lista.length} semanas (de lunes a sábado: el domingo no es hábil y los días fuera del período no cuentan)</span>`;

  // pestañas de semana
  const pills = document.getElementById('cstpl-pills');
  if (pills) pills.innerHTML = lista.map(s => `<button class="pill ${s.n === _cstPlnSem ? 'on' : ''}" onclick="cstPlnSemana(${s.n})">Sem ${s.n} · ${pmEsc(_cstPlnRangoTxt(s))}</button>`).join('');

  // Esta hoja es SOLO LECTURA: el plan se arma en Producción ▸ Análisis de programación semanal (al aprobarla reescribe esto).
  const tieneProd = id => [1, 2, 3, 4, 5, 6, 7].some(d => _cstPlnDiaCuenta(semAct, d - 1) && _cstPlnCant(id, semAct.n, d) > 0);
  const visibles = _cstPlnSolo ? _cstPlnIds.filter(tieneProd) : _cstPlnIds;
  const ocultos = _cstPlnIds.length - visibles.length;
  const barra = `<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:10px">
      <div style="flex:1 1 280px;font-size:12px;color:var(--cream2);background:#F8FAFC;border:1px solid #E2E8F0;border-radius:8px;padding:8px 10px">🔒 <b>Solo lectura.</b> El plan se arma y se aprueba en <b>Producción ▸ Análisis de programación semanal</b>; aquí se ve cómo queda en piezas, kg y horas-hombre.</div>
      <button class="btn btn-out btn-sm" onclick="cstPlnSolo()" title="Alterna entre ver todos los productos del plan o solo los que tienen piezas esta semana">${_cstPlnSolo ? '👁 Solo con producción esta semana (' + ocultos + ' ocultos) · ver todos' : '👁 Ver solo los de esta semana'}</button></div>`;

  if (!_cstPlnIds.length) {
    tabEl.innerHTML = barra + _cstPh('🗓️', 'El plan está vacío — se arma en Producción ▸ Análisis de programación semanal (ahí también se trae el forecast del MPS)');
    cstPlnActualizar();
    return;
  }
  const fila = id => {
    const p = _cstPlnProd(id);
    const celdas = [1, 2, 3, 4, 5, 6, 7].map(d => {
      if (!_cstPlnDiaCuenta(semAct, d - 1)) return `<td style="${_CST_PLN_TD};padding:3px 4px;background:#F8FAFC;color:#CBD5E0;text-align:center" title="Fuera del período">·</td>`;
      const v = _cstPlnCant(id, semAct.n, d);
      if (CST_PLN_NO_HABIL.includes(d - 1) && !(v > 0)) return `<td style="${_CST_PLN_TD};padding:3px 4px;background:#F8FAFC;color:#CBD5E0;text-align:center" title="Domingo sin producción programada">·</td>`;
      return `<td style="${_CST_PLN_TD};padding:3px 4px;${v > 0 ? _CST_PLN_CON : 'color:#CBD5E0'}">${v > 0 ? _cstNum(v, 0) : '·'}</td>`;
    }).join('');
    return `<tr>
      <td style="${_CST_PLN_TD};text-align:left;font-family:inherit;min-width:190px;white-space:normal">${pmEsc(p.nombre)}${_cstPlnMpsOk && !_cstPlnEnMps(id) ? '<div style="font-size:10px;color:#B45309" title="Este pan no tiene unidades en el MPS (forecast ni budget) en los meses del período: producirlo es decisión tuya">◆ fuera del MPS</div>' : ''}<div id="cstpl-av-${id}" style="font-size:10px;color:var(--red)"></div></td>
      <td style="${_CST_PLN_TD}" id="cstpl-kgpz-${id}"></td>${celdas}
      <td style="${_CST_PLN_TD}" id="cstpl-pz-${id}"></td>
      <td style="${_CST_PLN_TD}" id="cstpl-kg-${id}"></td>
      <td style="${_CST_PLN_TD}" id="cstpl-hh-${id}"></td>
      <td style="${_CST_PLN_TD}" id="cstpl-pt-${id}"></td>
      <td style="${_CST_PLN_TD}"></td></tr>`;
  };
  tabEl.innerHTML = barra + `<div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse">
    <thead><tr><th style="${_CST_PLN_TH};text-align:left">Producto</th><th style="${_CST_PLN_TH}">kg/pz</th>
      ${CST_PLN_DIAS.map((d, i) => `<th style="${_CST_PLN_TH};${_cstPlnDiaCuenta(semAct, i) ? '' : 'opacity:.4'}">${d}<div style="font-size:10px;letter-spacing:0;text-transform:none">${pmEsc(_cstPlnCorto(semAct.fechas[i]))}</div></th>`).join('')}
      <th style="${_CST_PLN_TH}">Pz/sem</th><th style="${_CST_PLN_TH}">Kg/sem</th><th style="${_CST_PLN_TH}">HH/sem</th><th style="${_CST_PLN_TH}">Pz período</th><th style="${_CST_PLN_TH}"></th></tr></thead>
    <tbody>${visibles.length ? visibles.map(fila).join('') : `<tr><td colspan="13" style="${_CST_PLN_TD};text-align:left;font-family:inherit;color:var(--cream2)">Ningún producto tiene piezas esta semana.</td></tr>`}</tbody>
    <tfoot id="cstpl-pie"></tfoot></table></div>
    <div style="font-size:11px;color:var(--cream2);margin-top:6px">Cantidad = piezas que estarán disponibles como producto terminado ese día (en dorado, los días con producción; el domingo solo aparece si Producción lo programó). Solo lectura: lo que se programa en Producción ▸ Análisis de programación semanal. Estás viendo la semana ${semAct.n}; las demás están en las pestañas de arriba.</div>`;
  cstPlnActualizar();
}

// Recalcula totales y capacidad sin tocar las celdas editables (no pierde el foco)
function cstPlnActualizar() {
  const per = _cstPerActual();
  if (!per) return;
  const { lista, recortado } = _cstPlnSemList();
  if (!lista.length) return;
  const r = _cstPlnCalcular();
  const set = (id, txt) => { const e = document.getElementById(id); if (e) e.textContent = txt; };
  r.filas.forEach(f => {
    set('cstpl-kgpz-' + f.prod.id, f.kgPz > 0 ? _cstNum(f.kgPz, 3) : '—');
    set('cstpl-pz-' + f.prod.id, _cstPlnFmt(f.pzSel, 1));
    set('cstpl-kg-' + f.prod.id, _cstPlnFmt(f.kgSel, 2));
    set('cstpl-hh-' + f.prod.id, f.sinRuta ? '—' : _cstPlnFmt(f.hhSel, 2));
    set('cstpl-pt-' + f.prod.id, _cstPlnFmt(f.pzTot, 1));
    const av = document.getElementById('cstpl-av-' + f.prod.id);
    if (av) av.textContent = f.avisos.length ? '⚠ ' + f.avisos[0] : '';
  });

  // pie de la tabla: totales por día de la semana que se ve
  const pie = document.getElementById('cstpl-pie');
  if (pie) {
    const fila = (rot, arr, tot, dec) => `<tr style="font-weight:600"><td style="${_CST_PLN_TD};text-align:left;font-family:inherit">${rot}</td><td style="${_CST_PLN_TD}"></td>
      ${arr.map(v => `<td style="${_CST_PLN_TD}">${v > 0 ? _cstNum(v, dec) : '·'}</td>`).join('')}
      <td style="${_CST_PLN_TD}">${_cstPlnFmt(tot, dec)}</td><td style="${_CST_PLN_TD}"></td><td style="${_CST_PLN_TD}"></td><td style="${_CST_PLN_TD}"></td><td style="${_CST_PLN_TD}"></td></tr>`;
    let h = fila('Piezas del día', r.tot.pz, r.pzSel, 1) + fila('Kg de masa del día', r.tot.kg, r.kgSel, 2) + fila('Horas-hombre del día', r.tot.hh, r.hhSel, 2);
    r.deptos.forEach(d => {
      if (d.horas) h += fila('Horas de ' + pmEsc(d.t.depto.nombre.toLowerCase()) + ' del día', d.horas, d.horas.reduce((a, x) => a + x, 0), 2);
    });
    pie.innerHTML = h;
  }

  // resumen
  const stat = (lbl, val, sub) => `<div class="stat"><div class="stat-lbl">${lbl}</div><div class="stat-val" style="font-size:17px">${val}</div>${sub ? `<div class="stat-sub">${sub}</div>` : ''}</div>`;
  const conPct = r.deptos.filter(d => d.pct !== null);
  const tope = conPct.length ? conPct.reduce((a, d) => (d.pct > a.pct ? d : a)) : null;
  const kgNorm = _cstTasKg();
  const stats = document.getElementById('cstpl-stats');
  if (stats) stats.innerHTML =
    stat('Piezas en el período', _cstPlnFmt(r.pzMes, 0), `semana ${_cstPlnSem}: ${_cstPlnFmt(r.pzSel, 0)}`) +
    stat('Kg de masa en el período', _cstPlnFmt(r.kgMes, 1), `semana ${_cstPlnSem}: ${_cstPlnFmt(r.kgSel, 1)} kg`) +
    stat('Horas-hombre en el período', _cstPlnFmt(r.hhMes, 1), `semana ${_cstPlnSem}: ${_cstPlnFmt(r.hhSel, 1)} h`) +
    stat('Plan vs kg normales', kgNorm > 0 ? _cstPlnFmt(r.kgMes / kgNorm * 100, 0) + ' %' : '—', kgNorm > 0 ? `kg normales de ventas: ${_cstNum(kgNorm, 0)}` : 'definí los kg normales en Tarifas') +
    stat('Cuello de botella', tope ? _cstPlnFmt(tope.pct, 0) + ' %' : '—', tope ? pmEsc(tope.t.depto.nombre) : 'sin capacidad definida');

  // resumen por semana
  const sems = document.getElementById('cstpl-sems');
  if (sems) {
    const hayHoras = r.deptos.some(d => d.horas !== null || CST_TAS_HORAS.includes(d.t.driver_codigo));
    sems.innerHTML = `<div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse">
      <thead><tr><th style="${_CST_PLN_TH};text-align:left">Semana</th><th style="${_CST_PLN_TH};text-align:left">Fechas</th><th style="${_CST_PLN_TH}">Piezas</th><th style="${_CST_PLN_TH}">Kg de masa</th><th style="${_CST_PLN_TH}">Horas-hombre</th><th style="${_CST_PLN_TH}" title="Solo es overtime lo que pasa de ${CST_PLN_TOPE_SEM_H} h de trabajo en la semana por persona. Trabajar el domingo no es overtime por sí solo.">Overtime (h)</th>${hayHoras ? `<th style="${_CST_PLN_TH}">Horas de horno</th>` : ''}</tr></thead>
      <tbody>${r.porSemana.map(x => `<tr style="cursor:pointer;${x.s.n === _cstPlnSem ? 'background:#FFF8E6' : ''}" onclick="cstPlnSemana(${x.s.n})">
        <td style="${_CST_PLN_TD};text-align:left;font-family:inherit">Semana ${x.s.n}${x.s.diasAct < 7 - CST_PLN_NO_HABIL.length ? ` <span style="font-size:10px;color:var(--cream2)">(${x.s.diasAct} días)</span>` : ''}</td>
        <td style="${_CST_PLN_TD};text-align:left;font-family:inherit">${pmEsc(_cstPlnRangoTxt(x.s))}</td>
        <td style="${_CST_PLN_TD}">${_cstPlnFmt(x.pz, 1)}</td><td style="${_CST_PLN_TD}">${_cstPlnFmt(x.kg, 2)}</td><td style="${_CST_PLN_TD}">${_cstPlnFmt(x.hh, 2)}</td>${(() => { const o = cstPlnOvertime(x.hh); return o ? `<td style="${_CST_PLN_TD};${o.exceso > 0 ? 'color:#B45309;font-weight:600' : 'color:#15803D'}" title="${_cstPlnFmt(o.porPersona, 1)} h por persona (${o.n} personas activas) · tope ${o.tope} h">${o.exceso > 0 ? _cstPlnFmt(o.exceso, 1) : '0 ✓'}</td>` : `<td style="${_CST_PLN_TD};color:#CBD5E0" title="Falta la nómina para medir el tope de ${CST_PLN_TOPE_SEM_H} h por persona">—</td>`; })()}${hayHoras ? `<td style="${_CST_PLN_TD}">${_cstPlnFmt(x.horas, 2)}</td>` : ''}</tr>`).join('')}
        <tr style="font-weight:600"><td style="${_CST_PLN_TD};text-align:left;font-family:inherit" colspan="2">Total del período</td>
        <td style="${_CST_PLN_TD}">${_cstPlnFmt(r.pzMes, 1)}</td><td style="${_CST_PLN_TD}">${_cstPlnFmt(r.kgMes, 2)}</td><td style="${_CST_PLN_TD}">${_cstPlnFmt(r.hhMes, 2)}</td><td style="${_CST_PLN_TD}">${(() => { const t = r.porSemana.map(x => cstPlnOvertime(x.hh)); return t.every(Boolean) ? _cstPlnFmt(t.reduce((a, o) => a + o.exceso, 0), 1) : '—'; })()}</td>${hayHoras ? `<td style="${_CST_PLN_TD}">${_cstPlnFmt(r.porSemana.reduce((a, x) => a + x.horas, 0), 2)}</td>` : ''}</tr></tbody></table></div>
      <div style="font-size:11px;color:var(--cream2);margin-top:6px">Overtime = horas-hombre de la semana que pasan de ${CST_PLN_TOPE_SEM_H} h por persona (tope = ${CST_PLN_TOPE_SEM_H} h × personas activas de la nómina). Trabajar el domingo no es overtime por sí solo: solo cuenta si la semana completa excede las ${CST_PLN_TOPE_SEM_H} h.</div>`;
  }

  // avisos
  const avisos = [];
  if (recortado) avisos.push(`El período tiene más de ${CST_PLN_MAX_SEM} semanas: el plan solo cubre las primeras ${CST_PLN_MAX_SEM}`);
  r.filas.filter(f => f.avisos.length).forEach(f => avisos.push(`${f.prod.nombre}: ${f.avisos.join(' · ')}`));
  r.sinMedir.forEach(n => avisos.push(`${n}: la base de capacidad no se puede medir con las rutas`));
  r.deptos.forEach(d => { if (!(d.cap > 0)) avisos.push(`${d.t.depto.nombre}: no tiene capacidad normal — definila en Capacidad y reparto`); });
  const av = document.getElementById('cstpl-avisos');
  if (av) av.innerHTML = avisos.length
    ? `<div class="card" style="border-color:var(--red)"><div class="ctitle" style="color:var(--red)">Revisar</div>${avisos.map(a => `<div style="font-size:12px;margin-bottom:3px">⚠ ${pmEsc(a)}</div>`).join('')}</div>` : '';

  // capacidad usada (todo el período)
  const capEl = document.getElementById('cstpl-cap');
  if (capEl) {
    const barra = pct => pct === null ? '' : `<div style="height:6px;background:#E2E8F0;border-radius:3px;margin-top:3px;min-width:90px"><div style="height:6px;border-radius:3px;width:${Math.min(100, pct)}%;background:${_cstPlnColor(pct)}"></div></div>`;
    const celda = pct => pct === null ? '—' : `<b style="color:${_cstPlnColor(pct)}">${_cstNum(pct, 0)} %</b>${barra(pct)}`;
    capEl.innerHTML = r.deptos.length ? `<div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse">
      <thead><tr><th style="${_CST_PLN_TH};text-align:left">Departamento</th><th style="${_CST_PLN_TH};text-align:left">Base</th>
        <th style="${_CST_PLN_TH}">Plan de la semana ${_cstPlnSem}</th><th style="${_CST_PLN_TH}">Plan del período</th><th style="${_CST_PLN_TH}">Capacidad normal</th><th style="${_CST_PLN_TH}">Capacidad usada</th>
        <th style="${_CST_PLN_TH}">HH del plan</th><th style="${_CST_PLN_TH}">HH productivas</th><th style="${_CST_PLN_TH}">HH usadas</th></tr></thead>
      <tbody>${r.deptos.map(d => `<tr><td style="${_CST_PLN_TD};text-align:left;font-family:inherit">${pmEsc(d.t.depto.codigo + ' · ' + d.t.depto.nombre)}</td>
        <td style="${_CST_PLN_TD};text-align:left;font-family:inherit">${pmEsc(d.t.driver_id ? _cstDrvNombre(d.t.driver_id) : 'sin definir')}</td>
        <td style="${_CST_PLN_TD}">${_cstPlnFmt(d.qSel, 2)}</td><td style="${_CST_PLN_TD}">${_cstPlnFmt(d.qMes, 1)}</td>
        <td style="${_CST_PLN_TD}">${d.cap > 0 ? _cstNum(d.cap, 1) : '—'}</td><td style="${_CST_PLN_TD};min-width:110px">${celda(d.pct)}</td>
        <td style="${_CST_PLN_TD}">${_cstPlnFmt(d.hhMes, 1)}</td><td style="${_CST_PLN_TD}">${d.hhDisp > 0 ? _cstNum(d.hhDisp, 1) : '—'}</td>
        <td style="${_CST_PLN_TD};min-width:110px">${celda(d.pctHH)}</td></tr>`).join('')}</tbody></table></div>
      <div style="font-size:11px;color:var(--cream2);margin-top:6px">Capacidad usada = consumo de todo el período en la base del departamento ÷ su capacidad normal. HH usadas = horas-hombre que pide la ruta ÷ horas-hombre productivas de la nómina. Verde hasta ${CST_PLN_OK} %, ámbar hasta 100 %, rojo si se pasa.</div>`
      : _cstPh('📐', 'No hay departamentos productivos con capacidad: definilos en Capacidad y reparto');
  }
}
