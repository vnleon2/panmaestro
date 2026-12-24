// ═══════════════════════════════════════════════════════════════
// PROGRAMACIÓN DE LA SEMANA — parte 1 (lectura y asignación)
// Producción ▸ 📅 Programación de la semana
//
// Flujo del planificador:
//   1. Plan general de la semana: el forecast del MPS (botón «Traer forecast del MPS»), guardado en cost_plan.
//      Costos ▸ Programa semanal es solo un lector de ese plan: aquí se arma, allá se ve.
//   2. Pedidos por cubrir (pan, galletas y comerciales abiertos con entrega en la semana):
//      cada línea arranca el DÍA ANTERIOR a la entrega y se puede mover libremente.
//   3. Programa de la semana = lo pedido manda sobre el plan general. Lo del plan sin pedido
//      desaparece (se muestra como diferencia). Se puede ajustar celda por celda y agregar
//      «extras» sin pedido (pan para la casa, pruebas…) con su motivo.
// En esta parte el borrador se guarda en este equipo; la aprobación (que reescribe el plan
// general y el plan del día) viene en la parte 2.
// Prefijo: prg
// ═══════════════════════════════════════════════════════════════

const PRG_LS = 'pm_prg_borrador_v1';
const PRG_DIAS = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];   // el domingo solo cuenta si se marca «Trabajo el domingo»

let _prgLunes = '';        // lunes (AAAA-MM-DD) de la semana que se ve
let _prgDom = false;       // ☑ «Trabajo el domingo»: habilita el domingo de esta semana (por defecto apagado)
let _prgDomExplicito = false;   // true si el usuario ya marcó o desmarcó la casilla en esta semana
let _prgYaDom = new Set();     // líneas de pedido (lunes de esta semana) que ya se programaron el domingo anterior (versión aprobada de la semana pasada)
let _prgFechas = [];       // 7 fechas Lun..Dom
let _prgPlan = {};         // cod → [cantidad Lun..Sáb] (plan general, solo lectura)
let _prgPlanOk = false;    // true si se pudo leer el plan general
let _prgLineas = [];       // líneas de pedido por cubrir
let _prgAsig = {};         // key de línea → fecha de producción
let _prgExtras = [];       // {id, cod, fecha, cant, motivo} (los de antes; ahora lo escrito a mano en las celdas es ajuste)
let _prgVista = (() => { try { const v = localStorage.getItem('pm_prg_vista'); return v === 'prog' || v === 'sinprog' ? v : 'todos'; } catch (e) { return 'todos'; } })();   // 'todos' | 'prog' (solo lo programado) | 'sinprog' (con propuesta sin programar)
let _prgTocadas = new Set();   // filas que se están editando: no se esconden al cambiar de valor (solo mientras dura la sesión)
let _prgFilas = [];        // códigos que el usuario agregó a la tabla a mano (aparecen aunque estén en cero)
let _prgMes = '';          // 'AAAA-MM' del mes que se compara (el de la mayoría de los días de la semana)
let _prgFcMes = {};        // cod → rolling forecast del mes (corrección si existe; si no, budget)
let _prgFcFuente = {};     // cod → 'forecast' | 'budget' | 'real'
let _prgHechoMes = {};     // cod → unidades producidas en el mes (OP terminadas)
let _prgAjuste = {};       // 'cod|fecha' → delta manual (piezas)
let _prgCargando = false;
let _prgAprRefs = new Set();   // pedidos (ref) que ya cubría la versión aprobada
let _prgHayBorrador = false;   // true si este aparato tiene cambios guardados para la semana que se ve
let _prgCtx = [];          // por día 0..5: {per, n, dia} del cost_plan que lo cubre
let _prgCostRows = {};     // periodo_id → filas de cost_plan
let _prgHecho = {};        // cod → {fecha: unidades} de OP terminadas (por fecha de terminación)
let _prgApr = null;        // última versión aprobada de esta semana (o null)
let _prgAprPed = {};        // 'cod|fecha' → unidades de pedidos que tenía la versión aprobada
let _prgVistos = null;      // 'cod|fecha' → unidades de pedidos cuando se guardó el borrador de este equipo
let _prgTablaOk = true;    // false si falta correr sql_programacion_semana.sql

// ── Fechas ──────────────────────────────────────────────────
function prgLunesDe(iso) {
  const d = new Date((iso || pmHoy()) + 'T12:00:00');
  return pmSumarDias(iso || pmHoy(), -((d.getDay() + 6) % 7));
}
function prgTxtDia(iso) {
  const d = new Date(iso + 'T12:00:00');
  return DIAS[d.getDay()] + ' ' + d.getDate() + '/' + (d.getMonth() + 1);
}
function prgIdxDia(iso) { return _prgFechas.indexOf(iso); }   // 0..6
function prgND() { return _prgDom ? 7 : 6; }                  // días que se muestran y cuentan: Lun–Sáb, más el domingo si está marcado
// ¿La entrega cae en esta semana? Con el domingo marcado también cuenta el lunes siguiente (se produce el domingo)
function prgEnSemana(iso) { return prgIdxDia(iso) >= 0 || (_prgDom && iso === pmSumarDias(_prgLunes, 7)); }

// Día de arranque por defecto: el anterior a la entrega. El domingo solo si está marcado «Trabajo el domingo»; si no, sábado.
function prgDiaDefecto(entrega) {
  let f = pmSumarDias(entrega, -1);
  const i = prgIdxDia(f);
  if (i < 0) return _prgFechas[0];          // la entrega es el lunes: arranca ese mismo día (el domingo anterior es de la semana pasada)
  if (i === 6 && !_prgDom) return _prgFechas[5];   // domingo sin marcar → sábado
  return f;
}

// ── Borrador local ──────────────────────────────────────────
function prgGuardar() {
  try {
    const t = JSON.parse(localStorage.getItem(PRG_LS) || '{}');
    _prgVistos = prgPedidoCeldas(_prgLineas);
    t[_prgLunes] = { asig: _prgAsig, extras: _prgExtras, ajuste: _prgAjuste, filas: _prgFilas, vistos: _prgVistos };
    if (_prgDomExplicito) t[_prgLunes].dom = _prgDom;
    localStorage.setItem(PRG_LS, JSON.stringify(t));
  } catch (e) { /* sin almacenamiento: queda en memoria */ }
}
function prgRestaurar() {
  _prgAsig = {}; _prgExtras = []; _prgAjuste = {}; _prgFilas = []; _prgDom = false; _prgDomExplicito = false; _prgHayBorrador = false; _prgVistos = null;
  try {
    const b = (JSON.parse(localStorage.getItem(PRG_LS) || '{}'))[_prgLunes];
    if (b) { _prgHayBorrador = true; _prgAsig = b.asig || {}; _prgExtras = b.extras || []; _prgAjuste = b.ajuste || {}; _prgFilas = b.filas || []; _prgVistos = b.vistos || null; if (typeof b.dom === 'boolean') { _prgDom = b.dom; _prgDomExplicito = true; } }
  } catch (e) { /* borrador dañado: se ignora */ }
}

// ── Nombres y orden ─────────────────────────────────────────
function prgNombre(cod) {
  const tp = (G.tiposPan || []).find(p => p.id === cod) || (G.tiposGalleta || []).find(p => p.id === cod) || pmGetRest(cod);
  return tp ? tp.nombre : cod;
}
function prgOrdenar(v) { pmOrdenSet('prg', v); prgRender(); }
function prgOrdenarCods(cods) {
  return pmOrdenarProds(cods.map(c => ({ codigo: c, nombre: prgNombre(c) })), pmOrdenGet('prg', 'codigo')).map(x => x.codigo);
}

// ── Pedidos por cubrir ──────────────────────────────────────
function prgRecogerLineas() {
  const out = [];
  const grupos = [['pan', G.pedidosPan, p => p.cli || '—', '🍞'], ['gall', G.pedidosGalletas, p => p.cli || '—', '🍪'],
                  ['com', G.pedidosCom, p => (p.cliNom || '—'), '🏪']];
  grupos.forEach(([tipo, arr, cli, ico]) => {
    (arr || []).forEach(p => {
      const ent = pmFechaProd(p);
      if (!ent || !prgEnSemana(ent) || !pmFaltaProducir(p)) return;
      (p.lineas || []).forEach((l, i) => {
        if (!l.pid) return;
        const key = tipo + ':' + (p._sbId || p.id) + ':' + i;
        if (ent === _prgLunes && _prgYaDom.has(key)) return;   // ya quedó programado el domingo anterior
        out.push({ key, tipo, ico, cli: cli(p), cod: l.pid, cant: Number(l.cant) || 1, entrega: ent });
      });
    });
  });
  out.sort((a, b) => a.entrega.localeCompare(b.entrega) || a.cli.localeCompare(b.cli, 'es') || a.cod.localeCompare(b.cod, 'es', { numeric: true }));
  return out;
}
function prgDiaDe(l) { const a = _prgAsig[l.key], i = a ? prgIdxDia(a) : -1; return i >= 0 && i < prgND() ? a : prgDiaDefecto(l.entrega); }

// ── Cálculo del programa (puro, sin DOM) ────────────────────
// Devuelve {cods, pedido[cod][i], extra[cod][i], aj[cod][i], prog[cod][i], plan[cod][i]} con i = 0..6 (6 = domingo; solo cuenta si nd = 7).
function prgCalcular(lineas, asigDe, extras, ajuste, plan, fechas, nd) {
  nd = nd || 7;
  const z = () => [0, 0, 0, 0, 0, 0, 0];
  const R = { pedido: {}, extra: {}, aj: {}, prog: {}, plan: plan || {} };
  const tocar = c => { ['pedido', 'extra', 'aj', 'prog'].forEach(k => { if (!R[k][c]) R[k][c] = z(); }); if (!R.plan[c]) R.plan[c] = z(); };
  Object.keys(R.plan).forEach(tocar);
  lineas.forEach(l => { const i = fechas.indexOf(asigDe(l)); if (i < 0 || i >= nd) return; tocar(l.cod); R.pedido[l.cod][i] += l.cant; });
  extras.forEach(e => { const i = fechas.indexOf(e.fecha); if (i < 0 || i >= nd) return; tocar(e.cod); R.extra[e.cod][i] += Number(e.cant) || 0; });
  Object.keys(ajuste).forEach(k => {
    const [c, f] = k.split('|'); const i = fechas.indexOf(f);
    if (i < 0 || i >= nd) return; tocar(c); R.aj[c][i] += Number(ajuste[k]) || 0;
  });
  Object.keys(R.prog).forEach(c => { for (let i = 0; i < 7; i++) R.prog[c][i] = Math.max(0, R.pedido[c][i] + R.extra[c][i] + R.aj[c][i]); });
  R.cods = Object.keys(R.prog);
  return R;
}
function prgSuma(a) { return (a || []).reduce((x, y) => x + y, 0); }

// ── El pedido CONSUME lo previsto (regla 24 dic 2026) ──
// Lo escrito a mano o traído del forecast no se suma a un pedido que entra después: queda el mayor de los dos.
// Puro: ajuste, nuevas y tope son {'cod|fecha': n}; devuelve el ajuste ya descontado.
function prgAbsorber(ajuste, nuevas, tope) {
  const r = Object.assign({}, ajuste);
  Object.keys(r).forEach(k => {
    const q = Math.min(r[k], nuevas[k] || 0, tope ? (tope[k] || 0) : Infinity);
    if (q > 0) { r[k] -= q; if (!r[k]) delete r[k]; }
  });
  return r;
}
function prgPedidoCeldas(lineas) {
  const R = prgCalcular(lineas, prgDiaDe, [], {}, {}, _prgFechas, 7), o = {};
  Object.keys(R.pedido).forEach(c => R.pedido[c].forEach((n, i) => { if (n) o[c + '|' + _prgFechas[i]] = n; }));
  return o;
}
// Compara los pedidos de ahora con los que se conocían (borrador de este equipo o versión aprobada)
function prgConsumirNuevos() {
  const visto = _prgVistos || (_prgApr ? _prgAprPed : null);
  if (!visto) return;
  const ahora = prgPedidoCeldas(_prgLineas), nuevas = {};
  Object.keys(ahora).forEach(k => { nuevas[k] = Math.max(0, ahora[k] - (visto[k] || 0)); });
  let tope = null;
  if (!_prgVistos) {   // contra la aprobada solo se consume lo que no venía de pedidos
    tope = {};
    Object.keys(_prgApr.resumen || {}).forEach(c => _prgFechas.forEach((f, i) => {
      const k = c + '|' + f;
      tope[k] = Math.max(0, (Number(_prgApr.resumen[c][i]) || 0) - (visto[k] || 0));
    }));
  }
  _prgAjuste = prgAbsorber(_prgAjuste, nuevas, tope);
}

// ── Producido: OP terminadas por fecha de terminación ──
// Devuelve {cod: {AAAA-MM-DD: unidades}}. Usa las unidades realmente producidas; si no se anotaron, las de la OP.
async function prgCargarHecho(ini, fin) {
  const r = {};
  if (!pmDB.disponible()) return r;
  try {
    const ops = (await pmDB.get('op_ordenes', { estado: 'terminada' }, `*&fecha_terminacion=gte.${ini}&fecha_terminacion=lte.${fin}`)) || [];
    ops.forEach(o => {
      const u = o.unidades_producidas !== null && o.unidades_producidas !== undefined ? Number(o.unidades_producidas) : Number(o.unidades);
      const c = o.producto_cod, f = String(o.fecha_terminacion || '').slice(0, 10);
      if (!c || !f || !isFinite(u)) return;
      (r[c] = r[c] || {})[f] = (r[c][f] || 0) + u;
    });
  } catch (e) { console.warn('[prgCargarHecho]', e.message); }
  return r;
}

// ── Plan general (cost_plan) ────────────────────────────────
// Para cada día de la semana busca el período de Costos que lo cubre (aprobado primero, si no la
// versión más reciente) y toma la cantidad de su semana/día. Una semana puede cruzar dos períodos.
async function prgCargarPlan() {
  _prgPlan = {}; _prgPlanOk = false; _prgCtx = []; _prgCostRows = {};
  if (!pmDB.disponible()) return;
  try {
    await _sbProdEnsureMap();
    const inv = {}; Object.keys(_sbProdMap || {}).forEach(c => { inv[_sbProdMap[c]] = c; });
    const pers = (await pmDB.get('cost_periodos', {})) || [];
    const cache = {};
    for (let i = 0; i < 7; i++) {
      const iso = _prgFechas[i];
      const cand = pers.filter(p => p.inicio <= iso && iso <= p.fin)
        .sort((a, b) => (a.estado === 'aprobado' ? 0 : 1) - (b.estado === 'aprobado' ? 0 : 1) || b.version - a.version)[0];
      if (!cand) continue;
      if (!cache[cand.id]) cache[cand.id] = (await pmDB.get('cost_plan', { periodo_id: cand.id })) || [];
      _prgCostRows[cand.id] = cache[cand.id];
      const sem = cstPlnSemanasLista(cand.inicio, cand.fin).lista.find(s => s.fechas.includes(iso));
      if (!sem) continue;
      const dia = sem.fechas.indexOf(iso) + 1;
      _prgCtx[i] = { per: cand.id, n: sem.n, dia };
      cache[cand.id].forEach(r => {
        if (Number(r.semana) !== sem.n || Number(r.dia) !== dia) return;
        const cod = inv[r.producto_id]; if (!cod) return;
        if (!_prgPlan[cod]) _prgPlan[cod] = [0, 0, 0, 0, 0, 0, 0];
        _prgPlan[cod][i] += Number(r.cantidad) || 0;
      });
    }
    _prgPlanOk = true;
  } catch (e) { console.warn('[prgCargarPlan]', e.message); }
}

// ── Carga y navegación ──────────────────────────────────────
async function prgInit() {
  _prgLunes = prgLunesDe(pmHoy());
  await prgCargarSemana();
}
async function prgCargarSemana() {
  _prgFechas = [0, 1, 2, 3, 4, 5, 6].map(i => pmSumarDias(_prgLunes, i));
  prgRestaurar();
  _prgTocadas = new Set(); _prgCargando = true; prgRender();
  // El catálogo de panes y galletas de este aparato puede estar corto o viejo (solo se refresca al abrir Maestros): se trae de Supabase
  try { if (typeof panCargarSb === 'function') await panCargarSb(); if (typeof gallCargarSb === 'function') await gallCargarSb(); if (typeof restCargarSb === 'function') await restCargarSb(); } catch (e) { console.warn('[prg] catálogo:', e.message); }
  try {
    await Promise.all(_prgFechas.concat([pmSumarDias(_prgLunes, 7)]).map(f => Promise.all([ppCargarPorEntrega(f), pcCargarPorEntrega(f)])));   // + el lunes siguiente (se produce el domingo si está marcado)
  } catch (e) { console.warn('[prg] pedidos:', e.message); }
  await prgCargarPlan();
  await prgCargarAprobado();
  await prgCargarDomAnterior();
  // Si la semana ya tiene algo en domingo (plan general o versión aprobada) y no se tocó la casilla, el domingo se muestra solo
  if (!_prgDomExplicito && (Object.values(_prgPlan).some(a => Number(a[6]) > 0) || Object.values((_prgApr && _prgApr.resumen) || {}).some(a => Number(a[6]) > 0))) _prgDom = true;
  _prgHecho = await prgCargarHecho(_prgFechas[0], _prgFechas[6]);
  await prgCargarMes();
  _prgLineas = prgRecogerLineas();
  prgPartirDeAprobado();
  prgConsumirNuevos();
  if (_prgHayBorrador) prgGuardar();
  _prgCargando = false; prgRender();
}
// Sin cambios propios en este aparato y con una versión aprobada, la pantalla arranca mostrando TODO el programa aprobado
// (pedidos + lo movido o ajustado a mano), igual en el cel y en la compu. Los pedidos que entraron DESPUÉS de aprobar
// no se tocan: se suman encima y se ven como cambio sin aprobar.
function prgPartirDeAprobado() {
  if (_prgHayBorrador || !_prgApr || !_prgApr.resumen) return;
  const base = prgCalcular(_prgLineas.filter(l => _prgAprRefs.has(l.key)), prgDiaDe, _prgExtras, {}, {}, _prgFechas, 7);
  const apr = _prgApr.resumen;
  _prgAjuste = {};
  Object.keys(apr).forEach(c => {
    for (let i = 0; i < 7; i++) {
      const b = base.prog[c] ? base.prog[c][i] : 0;
      const d = (Number(apr[c][i]) || 0) - b;
      if (d) _prgAjuste[c + '|' + _prgFechas[i]] = d;
    }
  });
  Object.keys(base.prog).forEach(c => {
    if (apr[c]) return;
    for (let i = 0; i < 7; i++) if (base.prog[c][i]) _prgAjuste[c + '|' + _prgFechas[i]] = -base.prog[c][i];
  });
}
// Rolling forecast del mes y lo producido en el mes por código (para ver cuánto falta). El mes es el de la mayoría de los días de la semana.
async function prgCargarMes() {
  _prgMes = (_prgFechas[3] || _prgFechas[0]).slice(0, 7); _prgFcMes = {}; _prgFcFuente = {}; _prgHechoMes = {};
  if (!pmDB.disponible()) return;
  try {
    await _sbProdEnsureMap();
    const inv = {}; Object.keys(_sbProdMap || {}).forEach(c => { inv[_sbProdMap[c]] = c; });
    if (typeof mpfDemandaMes === 'function') {
      const d = await mpfDemandaMes(_prgMes);
      Object.keys(d).forEach(pid => { const c = inv[pid]; if (c) { _prgFcMes[c] = Number(d[pid].un) || 0; _prgFcFuente[c] = d[pid].fuente; } });
    }
    const [y, m] = _prgMes.split('-').map(Number);
    const h = await prgCargarHecho(_prgMes + '-01', _prgMes + '-' + String(new Date(y, m, 0).getDate()).padStart(2, '0'));
    Object.keys(h).forEach(c => { _prgHechoMes[c] = prgSuma(Object.values(h[c])); });
  } catch (e) { console.warn('[prgCargarMes]', e.message); }
}
// Pedidos del lunes de esta semana que la semana pasada ya dejó programados el domingo (versión aprobada): no se repiten aquí
async function prgCargarDomAnterior() {
  _prgYaDom = new Set();
  if (!pmDB.disponible()) return;
  try {
    const dom = pmSumarDias(_prgLunes, -1);
    const pr = ((await pmDB.get('prg_programas', { lunes: pmSumarDias(_prgLunes, -7), estado: 'aprobado' })) || []).sort((a, b) => b.version - a.version)[0];
    if (!pr) return;
    const det = (await pmDB.get('prg_detalle', { programa_id: pr.id, origen: 'pedido' })) || [];
    det.forEach(d => { if (String(d.fecha_prod).slice(0, 10) === dom && d.ref_pedido) _prgYaDom.add(d.ref_pedido); });
  } catch (e) { console.warn('[prgCargarDomAnterior]', e.message); }
}
async function prgCargarAprobado() {
  _prgApr = null; _prgTablaOk = true; _prgAprPed = {};
  if (!pmDB.disponible()) return;
  try {
    const r = (await pmDB.get('prg_programas', { lunes: _prgLunes, estado: 'aprobado' })) || [];
    _prgApr = r.sort((a, b) => b.version - a.version)[0] || null;
    _prgAprRefs = new Set();
    if (_prgApr) { const det = (await pmDB.get('prg_detalle', { programa_id: _prgApr.id, origen: 'pedido' })) || []; det.forEach(d => { if (d.ref_pedido) _prgAprRefs.add(d.ref_pedido); });
      await _sbProdEnsureMap();
      const inv = {}; Object.keys(_sbProdMap || {}).forEach(c => { inv[_sbProdMap[c]] = c; });
      det.forEach(d => { const c = inv[d.producto_id]; if (!c) return; const k = c + '|' + String(d.fecha_prod).slice(0, 10); _prgAprPed[k] = (_prgAprPed[k] || 0) + (Number(d.cantidad) || 0); });
    }
  } catch (e) { _prgTablaOk = false; console.warn('[prgCargarAprobado]', e.message); }
}
// ¿El programa que se ve es igual al aprobado?
function prgIgualAprobado(R) {
  if (!_prgApr) return false;
  const a = _prgApr.resumen || {};
  const cods = new Set(Object.keys(a).concat(R.cods));
  for (const c of cods) {
    const x = a[c] || [0, 0, 0, 0, 0, 0, 0], y = R.prog[c] || [0, 0, 0, 0, 0, 0, 0];
    for (let i = 0; i < 7; i++) if ((Number(x[i]) || 0) !== (Number(y[i]) || 0)) return false;
  }
  return true;
}

// ── Aprobar: guarda la versión, reescribe el plan general (Costos) y el plan del día ──
async function prgAprobar() {
  if (!pmDB.disponible()) { pmToast('Sin conexión a Supabase', 'err'); return; }
  const R = prgCalcularActual();
  if (!R.cods.some(c => prgSuma(R.prog[c]) > 0)) { pmToast('No hay nada programado para aprobar', 'err'); return; }
  const nd = (_prgApr && Object.values(_prgApr.resumen || {}).some(a => Number(a[6]) > 0)) ? 7 : prgND();   // si la versión aprobada tenía domingo, se reescribe (queda vacío si ya no)
  const faltaPlan = _prgCtx.filter(Boolean).length < prgND();
  const msg = `¿Aprobar el programa de la semana?\n\n• Reemplaza el plan general de Costos de esta semana${faltaPlan ? ' (OJO: algunos días no tienen período de Costos y no se actualizarán)' : ''}.\n• Fija el plan del día en Producción.${_prgApr ? '\n• Sustituye la versión ' + _prgApr.version + ' ya aprobada.' : ''}`;
  if (!confirm(msg)) return;
  let pid = null, cerrada = false;
  try {
    await _sbProdEnsureMap();
    const uuid = c => (_sbProdMap || {})[c];
    const sinMapa = R.cods.filter(c => prgSuma(R.prog[c]) > 0 && !uuid(c));
    if (sinMapa.length) { pmToast('Productos sin enlazar a la base: ' + sinMapa.join(', '), 'err'); return; }
    // 1. versión
    const prev = (await pmDB.get('prg_programas', { lunes: _prgLunes })) || [];
    const version = prev.reduce((m, p) => Math.max(m, p.version), 0) + 1;
    const resumen = {}; R.cods.forEach(c => { if (prgSuma(R.prog[c]) > 0) resumen[c] = R.prog[c]; });
    const cab = await pmDB.insert('prg_programas', { lunes: _prgLunes, version, estado: 'aprobado', resumen });
    pid = cab && cab[0] && cab[0].id;
    if (!pid) throw new Error('no se creó la versión');
    // 2. detalle (trazabilidad)
    const fila = o => Object.assign({ programa_id: pid, cliente: null, ref_pedido: null, fecha_entrega: null, motivo: null }, o);
    const det = [];
    _prgLineas.forEach(l => { if (uuid(l.cod)) det.push(fila({ fecha_prod: prgDiaDe(l), producto_id: uuid(l.cod), cantidad: l.cant, origen: 'pedido', cliente: l.cli, ref_pedido: l.key, fecha_entrega: l.entrega })); });
    _prgExtras.forEach(e => { if (uuid(e.cod)) det.push(fila({ fecha_prod: e.fecha, producto_id: uuid(e.cod), cantidad: e.cant, origen: 'extra', motivo: e.motivo })); });
    Object.keys(_prgAjuste).forEach(k => { const [c, f] = k.split('|'); if (uuid(c) && _prgAjuste[k]) det.push(fila({ fecha_prod: f, producto_id: uuid(c), cantidad: _prgAjuste[k], origen: 'ajuste', motivo: 'ajuste manual' })); });
    if (det.length) await pmDB.insert('prg_detalle', det, false);
    // 3. plan general (cost_plan): cada día se reescribe completo
    for (let i = 0; i < nd; i++) {
      const cx = _prgCtx[i]; if (!cx) continue;
      const viejas = (_prgCostRows[cx.per] || []).filter(r => Number(r.semana) === cx.n && Number(r.dia) === cx.dia).map(r => r.id);
      if (viejas.length) await pmDB.hardDeleteMany('cost_plan', viejas);
      const nuevas = R.cods.filter(c => R.prog[c][i] > 0).map(c => ({ periodo_id: cx.per, producto_id: uuid(c), semana: cx.n, dia: cx.dia, cantidad: R.prog[c][i] }));
      if (nuevas.length) await pmDB.insert('cost_plan', nuevas, false);
    }
    // 4. plan del día (Producción)
    if (!G.planProduccion) G.planProduccion = {};
    for (let i = 0; i < nd; i++) {
      const f = _prgFechas[i];
      const filas = R.cods.filter(c => R.prog[c][i] > 0).map(c => ({ fecha: f, producto_id: uuid(c), cantidad: R.prog[c][i], tipo: 'pedido', nota: 'Programación semana ' + _prgLunes + ' v' + version }));
      await pmDB.planProduccion.guardar(filas, f, 'pedido');
      G.planProduccion[f] = {}; filas.forEach(x => { const c = R.cods.find(k => uuid(k) === x.producto_id); G.planProduccion[f][c] = { prod: x.cantidad, nota: x.nota }; });
    }
    // 5. recién ahora la versión anterior queda reemplazada
    for (const p of prev.filter(p => p.estado === 'aprobado')) await pmDB.update('prg_programas', p.id, { estado: 'reemplazado' });
    cerrada = true;
    pmSave('sistema');
    pmToast('✅ Programa aprobado (versión ' + version + ')');
    await prgCargarSemana();
  } catch (e) {
    if (pid && !cerrada) { try { await pmDB.hardDelete('prg_programas', pid); } catch (x) { /* queda como borrador huérfano */ } }
    console.warn('[prgAprobar]', e.message);
    pmToast('No pude aprobar: ' + e.message + (/prg_|relation|schema/i.test(e.message) ? ' — corré sql_programacion_semana.sql' : ''), 'err', 6000);
  }
}

function prgSemana(n) { _prgLunes = n === 0 ? prgLunesDe(pmHoy()) : pmSumarDias(_prgLunes, 7 * n); prgCargarSemana(); }

// ── Acciones ────────────────────────────────────────────────
// ☑ «Trabajo el domingo»: apagado la semana es de lunes a sábado; encendido el domingo es otro día de producción
function prgSetDom(v) {
  _prgDom = !!v; _prgDomExplicito = true;
  _prgLineas = prgRecogerLineas();   // con el domingo marcado entran los pedidos del lunes siguiente
  prgConsumirNuevos();
  prgGuardar(); prgRender();
}
function prgSetDia(key, iso) { _prgAsig[key] = iso; prgGuardar(); prgRender(); }
let _prgFoco = null;   // celda 'cod|i' donde quedó el cursor al dar Enter: se vuelve a poner tras repintar
function prgSetCelda(cod, i, valor, el) {
  _prgFoco = (el && document.activeElement === el) ? cod + '|' + i : null;   // con Enter el cursor sigue en la celda; con Tab/clic se respeta a dónde fue
  const R = prgCalcularActual();
  const f = _prgFechas[i], base = R.pedido[cod][i] + R.extra[cod][i];
  const v = Math.max(0, parseInt(valor, 10) || 0);
  const k = cod + '|' + f;
  if (v === base) delete _prgAjuste[k]; else _prgAjuste[k] = v - base;
  _prgTocadas.add(cod);   // con un filtro puesto, la fila que estás tocando no desaparece mientras la editas
  prgGuardar(); prgRender();
}
// ── Regla del lote para el forecast ─────────────────────────
// Lo pedido se produce el día anterior a la entrega (como siempre). Lo que el plan general (rolling forecast)
// asigna a la semana y NO está cubierto por pedidos ni extras (el faltante) se programa por lotes de masa:
//   · si cabe en un lote (PRG_LOTE_MASA_G de masa total por pan) → un solo día, el primer día hábil (lunes);
//   · si no cabe → varios días seguidos desde el lunes, cada uno hasta el tope del lote.
// Masa = unidades × peso (g) del producto. Escribe ajustes manuales (celdas amarillas), así que se puede revisar y
// cambiar celda por celda antes de aprobar.
const PRG_LOTE_MASA_G = 4000;
function prgPesoDe(cod) {
  const tp = (G.tiposPan || []).find(p => p.id === cod) || (G.tiposGalleta || []).find(p => p.id === cod) || pmGetRest(cod);
  return tp ? (Number(tp.peso) || 0) : 0;
}
// Puro (sin DOM): devuelve {cod → [ajuste Lun..Sáb]} y los avisos
function prgRepartirForecast(R, loteG) {
  const aj = {}, avisos = { sinPeso: [], excede: [], uno: 0, varios: 0 };
  R.cods.forEach(c => {
    const base = [0, 1, 2, 3, 4, 5, 6].map(i => R.pedido[c][i] + R.extra[c][i]);   // lo ya fijo por pedidos y extras (domingo incluido)
    let resto = Math.max(0, prgSuma(R.plan[c]) - prgSuma(base));
    if (!resto) return;
    const peso = prgPesoDe(c);
    if (!peso) avisos.sinPeso.push(c);
    const tope = peso ? Math.max(1, Math.floor(loteG / peso)) : Infinity;        // unidades por lote en un día
    const v = [0, 0, 0, 0, 0, 0, 0];
    for (let i = 0; i < 6 && resto > 0; i++) {
      const lugar = tope - base[i];
      if (lugar <= 0) continue;
      const poner = Math.min(resto, lugar);
      v[i] = poner; resto -= poner;
    }
    if (resto > 0) { v[5] += resto; avisos.excede.push(c); }                       // no cabe en la semana: lo que sobra va el sábado
    aj[c] = v;
    if (v.filter(x => x > 0).length > 1) avisos.varios++; else avisos.uno++;
  });
  return { aj, avisos };
}
function prgAplicarLote() {
  const R = prgCalcularActual();
  const { aj, avisos } = prgRepartirForecast(R, PRG_LOTE_MASA_G);
  const cods = Object.keys(aj);
  if (!cods.length) { pmToast('No hay forecast pendiente: lo pedido ya cubre el plan general', 'err'); return; }
  if (!confirm(`Se acomoda el forecast pendiente de ${cods.length} producto(s) por lotes de ${PRG_LOTE_MASA_G} g de masa, desde el lunes.\n\nEsto reemplaza los ajustes manuales de esos productos. ¿Continuar?`)) return;
  cods.forEach(c => {
    _prgFechas.slice(0, 6).forEach((f, i) => {
      const k = c + '|' + f;
      if (aj[c][i] > 0) _prgAjuste[k] = aj[c][i]; else delete _prgAjuste[k];
    });
  });
  prgGuardar(); prgRender();
  let msg = `Forecast acomodado: ${avisos.uno} en un solo día, ${avisos.varios} en varios días`;
  if (avisos.sinPeso.length) msg += ` · sin peso en Maestros (se puso en un solo día): ${avisos.sinPeso.join(', ')}`;
  if (avisos.excede.length) msg += ` · no cabe en la semana, lo que sobra quedó el sábado: ${avisos.excede.join(', ')}`;
  pmToast(msg, avisos.sinPeso.length || avisos.excede.length ? 'err' : undefined);
}
// Costos ▸ Programa semanal ahora es solo lector: el forecast del MPS entra al plan desde aquí (el período es el de la semana que se ve).
async function prgTraerForecastMps() {
  if (!pmDB.disponible()) { pmToast('Sin conexión a Supabase', 'err'); return; }
  const cx = _prgCtx.find(Boolean);
  if (!cx) { pmToast('Esta semana no tiene un período de Costos: créalo en Costos ▸ Costo laboral', 'err'); return; }
  try {
    await cstCfgCargar(); await cstPersonalDatos(); await cstPerCargar(); await cstRutDatos();
    _cstPerSel = cx.per;
    await cstPlnCargar();
  } catch (e) { console.warn('[prgTraerForecastMps]', e.message); pmToast('No se pudieron cargar los datos de Costos: ' + e.message, 'err'); return; }
  await cstPlnDesdeMps();      // pide confirmación, reemplaza las cantidades de esos productos en el plan y avisa
  await prgCargarSemana();     // el paso 1 se actualiza con lo nuevo
}
const PRG_VERDE = 'background:#d4f1dd';   // celda que viene de pedidos
const PRG_BEIGE = 'background:#f1e4c8';   // celda que escribió el usuario
function prgMesTxt() {
  const m = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  const [y, n] = (_prgMes || '').split('-').map(Number);
  return n ? m[n - 1] + ' ' + y : 'mes';
}
// Opciones del selector de «Agregar un código a producir»: todos los panes y galletas activos, ordenados por código o por nombre
function prgItemsAgregar() {
  const modo = pmOrdenGet('prg', 'codigo');
  const todos = pmTodosProductos();
  return todos.map(t => ({ v: t.id, label: t.id + ' · ' + prgNombre(t.id), orden: modo === 'nombre' ? prgNombre(t.id) : t.id }));
}
// Agregar un código a producir: aparece una fila con las celdas en cero y el cursor en el lunes; lo que escribas queda en beige
function prgAgregarFila(cod) {
  if (!cod) return;
  if (!_prgFilas.includes(cod)) _prgFilas.push(cod);
  prgGuardar();
  _prgFoco = cod + '|0';
  prgRender();
}
// Vistas de la tabla: todos · solo lo programado · con propuesta (plan) sin programar. Tocar la activa vuelve a «todos».
function prgVista(modo) {
  _prgVista = _prgVista === modo ? 'todos' : modo;
  _prgTocadas = new Set();
  try { localStorage.setItem('pm_prg_vista', _prgVista); } catch (e) { /* sin almacenamiento */ }
  prgRender();
}
// ¿Tiene propuesta (plan general) y nada programado? → debería programarse y falta escribirlo
function prgSinProgramar(R, c) { return prgSuma(R.plan[c]) > 0 && prgSuma(R.prog[c]) === 0; }
function prgFilasVisibles(R, cods) {
  if (_prgVista === 'prog') return cods.filter(c => prgSuma(R.prog[c]) > 0 || prgHechoSem(c) > 0 || _prgFilas.includes(c) || _prgTocadas.has(c));
  if (_prgVista === 'sinprog') return cods.filter(c => prgSinProgramar(R, c) || _prgTocadas.has(c));
  return cods;
}
function prgQuitarFila(cod) { _prgFilas = _prgFilas.filter(c => c !== cod); prgGuardar(); prgRender(); }
function prgRestablecer() {
  if (!confirm('¿Descartar los cambios de esta semana (días movidos, ajustes y extras)?')) return;
  try { const t = JSON.parse(localStorage.getItem(PRG_LS) || '{}'); delete t[_prgLunes]; localStorage.setItem(PRG_LS, JSON.stringify(t)); } catch (e) { /* sin almacenamiento */ }
  prgCargarSemana();
}
function prgQuitarExtra(id) { _prgExtras = _prgExtras.filter(e => e.id !== id); prgGuardar(); prgRender(); }
function prgCalcularActual() {
  const R = prgCalcular(_prgLineas, prgDiaDe, _prgExtras, _prgAjuste, JSON.parse(JSON.stringify(_prgPlan)), _prgFechas, prgND());
  if (prgND() < 7) Object.keys(R.plan).forEach(c => { R.plan[c][6] = 0; });   // sin domingo, el plan del domingo no cuenta
  // lo que el usuario agregó a mano aparece aunque esté en cero
  _prgFilas.forEach(c => {
    if (R.prog[c]) return;
    ['pedido', 'extra', 'aj', 'prog'].forEach(k => { R[k][c] = [0, 0, 0, 0, 0, 0, 0]; });
    if (!R.plan[c]) R.plan[c] = [0, 0, 0, 0, 0, 0, 0];
    R.cods.push(c);
  });
  // lo producido sin estar programado también se ve (aparece con programado 0)
  Object.keys(_prgHecho).forEach(c => {
    if (R.prog[c]) return;
    ['pedido', 'extra', 'aj', 'prog'].forEach(k => { R[k][c] = [0, 0, 0, 0, 0, 0, 0]; });
    if (!R.plan[c]) R.plan[c] = [0, 0, 0, 0, 0, 0, 0];
    R.cods.push(c);
  });
  return R;
}
// Producido de un producto en el día i (0..5) y en la semana
function prgHechoDia(c, i) { return ((_prgHecho[c] || {})[_prgFechas[i]]) || 0; }
function prgHechoSem(c) { return Object.keys(_prgHecho[c] || {}).reduce((s, f) => s + (_prgFechas.slice(0, 7).includes(f) ? _prgHecho[c][f] : 0), 0); }

// ── Pantalla ────────────────────────────────────────────────
function prgRender() {
  const el = document.getElementById('prg-main'); if (!el) return;
  if (!_prgFechas.length) { el.innerHTML = ''; return; }
  // Repintar no debe mover al usuario: se guarda el scroll (vertical y de cada tabla) para ponerlo igual al terminar
  const _sy = window.scrollY;
  const _ix = Array.from(el.querySelectorAll('div[style*="overflow-x:auto"]')).map(d => d.scrollLeft);
  const esc = pmEsc;
  const R = prgCalcularActual();
  const cods = prgOrdenarCods(R.cods);
  const f0 = new Date(_prgFechas[0] + 'T12:00:00'), f6 = new Date(_prgFechas[6] + 'T12:00:00');
  const mes = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  const titulo = `${f0.getDate()} ${mes[f0.getMonth()]} – ${f6.getDate()} ${mes[f6.getMonth()]} ${f6.getFullYear()}`;
  const esActual = _prgLunes === prgLunesDe(pmHoy());
  const th = 'padding:5px 8px;font-size:12px;text-align:center;border-bottom:1px solid var(--border,#ddd)';
  const td = 'padding:4px 8px;font-size:13px;border-bottom:1px solid var(--border,#eee)';

  let h = `<div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:12px">
    <button class="btn btn-out btn-sm" onclick="prgSemana(-1)">‹ Anterior</button>
    <b style="font-size:15px">Semana del ${titulo}${esActual ? ' · en curso' : ''}</b>
    <button class="btn btn-out btn-sm" onclick="prgSemana(1)">Siguiente ›</button>
    ${esActual ? '' : '<button class="btn btn-out btn-sm" onclick="prgSemana(0)">Esta semana</button>'}
    <label style="display:flex;align-items:center;gap:6px;font-size:13px;cursor:pointer;padding:3px 10px;border:1px solid ${_prgDom ? '#15803d' : 'var(--border,#ddd)'};border-radius:6px;${_prgDom ? 'background:#d4f1dd' : ''}" title="Habilita el domingo como día de producción de esta semana. Apagado: la semana va de lunes a sábado"><input type="checkbox" ${_prgDom ? 'checked' : ''} onchange="prgSetDom(this.checked)"> Trabajo el domingo</label>
    <span style="flex:1"></span>${pmOrdenSelHTML('prg', 'codigo', 'prgOrdenar')}</div>`;
  if (_prgCargando) h += '<div class="hint">Cargando pedidos y plan general…</div>';

  // 1. Plan general (lectura)
  h += `<div class="card" style="margin-bottom:14px"><div class="ctitle">1 · Plan general de la semana <span class="hint" style="font-weight:400">(el forecast del MPS repartido en los días · Costos ▸ Programa semanal solo lo muestra)</span></div><div style="margin:6px 0 10px"><button class="btn btn-out btn-sm" onclick="prgTraerForecastMps()" title="Reparte las unidades mensuales del MPS (rolling forecast) entre los días del período de Costos y las deja como plan general">📥 Traer forecast del MPS</button></div>`;
  const cPlan = cods.filter(c => prgSuma(R.plan[c]) > 0);
  if (!_prgPlanOk) h += '<div class="hint">No se pudo leer el plan general (sin conexión o sin período de Costos para estas fechas). Igual podés programar con los pedidos.</div>';
  else if (!cPlan.length) h += '<div class="hint">No hay plan general cargado para esta semana.</div>';
  else {
    h += `<div style="overflow-x:auto"><table style="border-collapse:collapse;width:100%"><thead><tr><th style="${th};text-align:left">Producto</th>${_prgFechas.slice(0, prgND()).map((f, i) => `<th style="${th}">${PRG_DIAS[i]}<br><span style="font-weight:400;color:#888">${prgTxtDia(f).split(' ')[1]}</span></th>`).join('')}<th style="${th}">Total</th></tr></thead><tbody>`;
    cPlan.forEach(c => { h += `<tr><td style="${td}">${esc(c)} · ${esc(prgNombre(c))}</td>${R.plan[c].slice(0, prgND()).map(v => `<td style="${td};text-align:center;color:${v ? 'inherit' : '#bbb'}">${v || '·'}</td>`).join('')}<td style="${td};text-align:center"><b>${prgSuma(R.plan[c])}</b></td></tr>`; });
    h += '</tbody></table></div>';
  }
  h += '</div>';

  // 2. Pedidos por cubrir
  h += `<div class="card" style="margin-bottom:14px"><div class="ctitle">2 · Pedidos por cubrir <span class="hint" style="font-weight:400">(abiertos, con entrega esta semana · el día de producción arranca el día anterior${_prgDom ? ' · con el domingo marcado, los pedidos del lunes siguiente se producen el domingo' : ''})</span></div>`;
  if (!_prgLineas.length) h += '<div class="hint">No hay pedidos abiertos con entrega en esta semana.</div>';
  else {
    h += `<div style="overflow-x:auto"><table style="border-collapse:collapse;width:100%"><thead><tr><th style="${th};text-align:left">Cliente</th><th style="${th};text-align:left">Producto</th><th style="${th}">Cant.</th><th style="${th}">Entrega</th><th style="${th}">Producir el</th></tr></thead><tbody>`;
    _prgLineas.forEach(l => {
      const dia = prgDiaDe(l), alerta = dia >= l.entrega;
      const opts = _prgFechas.slice(0, prgND()).map(f => `<option value="${f}" ${f === dia ? 'selected' : ''}>${prgTxtDia(f)}</option>`).join('');
      h += `<tr><td style="${td}">${l.ico} ${esc(l.cli)}</td><td style="${td}">${esc(l.cod)} · ${esc(prgNombre(l.cod))}</td><td style="${td};text-align:center">${l.cant}</td><td style="${td};text-align:center">${prgTxtDia(l.entrega)}</td>
        <td style="${td};text-align:center"><select onchange="prgSetDia('${esc(l.key)}',this.value)" style="width:auto">${opts}</select>${alerta ? ' <span title="Se produce el mismo día de la entrega o después" style="color:#b45309">⚠️</span>' : ''}</td></tr>`;
    });
    h += '</tbody></table></div>';
  }
  h += '</div>';

  // 3. Programa resultante
  h += `<div class="card" style="margin-bottom:14px"><div class="ctitle">3 · Programa de la semana <span class="hint" style="font-weight:400">(lo pedido manda · podés ajustar cada celda)</span></div><div style="margin:6px 0 10px;display:flex;flex-wrap:wrap;gap:8px;align-items:center"><button class="btn btn-out btn-sm" onclick="prgAplicarLote()" title="El forecast que los pedidos no cubren se programa desde el lunes, en un día si cabe en el lote de ${PRG_LOTE_MASA_G} g de masa y en varios si no">🧮 Acomodar forecast por lotes</button><span class="hint">Lo pedido va el día antes · el resto del forecast, por lotes de ${PRG_LOTE_MASA_G} g de masa desde el lunes</span></div>
    <div style="margin:0 0 10px;display:flex;flex-wrap:wrap;gap:10px;align-items:flex-end"><div style="font-size:12px;flex:2 1 300px">➕ Agregar un código a producir (escribe parte del nombre o el código)<br>${pmPickHTML({ id: 'prg-add', items: prgItemsAgregar(), value: '', ph: 'Buscar pan o galleta…', cb: v => prgAgregarFila(v) })}</div>${pmOrdenSelHTML('prg', 'codigo', 'prgOrdenar')}<button class="btn ${_prgVista === 'prog' ? 'btn-gold' : 'btn-out'} btn-sm" onclick="prgVista('prog')" title="Esconde los códigos que solo tienen propuesta y no programaste; tócalo otra vez para ver todos">${_prgVista === 'prog' ? '👁 Solo lo programado (' + (cods.length - prgFilasVisibles(R, cods).length) + ' ocultos) · ver todos' : '👁 Ver solo lo programado'}</button><button class="btn ${_prgVista === 'sinprog' ? 'btn-gold' : 'btn-out'} btn-sm" onclick="prgVista('sinprog')" title="Los códigos con propuesta (plan) que todavía no tienen nada programado: los que faltan por escribir; tócalo otra vez para ver todos">${_prgVista === 'sinprog' ? '📝 Con propuesta sin programar · ver todos' : '📝 Con propuesta sin programar (' + cods.filter(c => prgSinProgramar(R, c)).length + ')'}</button></div>`;
  if (!cods.length) h += '<div class="hint">Todavía no hay nada que programar.</div>';
  else {
    h += `<div style="overflow-x:auto"><table style="border-collapse:collapse;width:100%"><thead><tr><th style="${th};text-align:left">Producto</th>${_prgFechas.slice(0, prgND()).map((f, i) => `<th style="${th}">${PRG_DIAS[i]}<br><span style="font-weight:400;color:#888">${prgTxtDia(f).split(' ')[1]}</span></th>`).join('')}<th style="${th}">Plan</th><th style="${th}">Programado</th><th style="${th}">Dif.</th><th style="${th}">Hecho</th><th style="${th}" title="Programado de la semana menos lo hecho en la semana">Falta sem.</th><th style="${th};border-left:2px solid #d9c9a3" title="Rolling forecast del mes (la corrección si existe; si no, el budget)">Forecast ${prgMesTxt()}</th><th style="${th}" title="OP terminadas en el mes">Producido mes</th><th style="${th}" title="Forecast del mes menos lo producido en el mes">Por producir mes</th></tr></thead><tbody>`;
    const tot = { plan: 0, prog: 0, hecho: 0, fc: 0, pm: 0, pf: 0 };
    const visibles = prgFilasVisibles(R, cods);
    visibles.forEach(c => {
      const p = prgSuma(R.plan[c]), g = prgSuma(R.prog[c]), d = g - p, hh = prgHechoSem(c); tot.plan += p; tot.prog += g; tot.hecho += hh;
      const celdas = R.prog[c].slice(0, prgND()).map((v, i) => {
        const nota = [R.extra[c][i] ? 'extra ' + R.extra[c][i] : '', R.aj[c][i] ? 'ajuste ' + (R.aj[c][i] > 0 ? '+' : '') + R.aj[c][i] : ''].filter(Boolean).join(' · ');
        const marca = R.aj[c][i] || R.extra[c][i];
        const color = marca ? PRG_BEIGE : (R.pedido[c][i] > 0 ? PRG_VERDE : '');   // beige = lo escribiste tú · verde = viene de pedidos
        return `<td style="${td};text-align:center"><input type="number" min="0" value="${v}" onchange="prgSetCelda('${esc(c)}',${i},this.value,this)" data-prg="${esc(c)}|${i}" style="width:58px;text-align:center;${color}" title="${esc(nota || (R.pedido[c][i] ? 'pedidos ' + R.pedido[c][i] : ''))}">${R.plan[c][i] && R.plan[c][i] !== v ? `<div style="font-size:10px;color:#888">plan ${R.plan[c][i]}</div>` : ''}${prgHechoDia(c, i) ? `<div style="font-size:11px;font-weight:700;color:${prgHechoDia(c, i) >= v ? '#15803d' : '#b45309'}" title="OP terminadas ese día">✔ ${prgHechoDia(c, i)}</div>` : ''}</td>`;
      }).join('');
      const fc = _prgFcMes[c], pmes = _prgHechoMes[c] || 0, pf = fc > 0 ? Math.max(0, fc - pmes) : null;
      tot.pm += pmes; if (fc > 0) { tot.fc += fc; tot.pf += pf; }
      const colMes = `<td style="${td};text-align:center;border-left:2px solid #d9c9a3" title="${esc(_prgFcFuente[c] ? 'Fuente: ' + _prgFcFuente[c] : 'Sin forecast ni budget en el mes')}">${fc > 0 ? fc : '—'}</td><td style="${td};text-align:center;color:#15803d">${pmes || '·'}</td><td style="${td};text-align:center">${pf === null ? '—' : pf > 0 ? '<b style="color:#b45309">' + pf + '</b>' : '✅'}</td>`;
      const quitar = _prgFilas.includes(c) && !g ? ` <button class="btn btn-out btn-sm" style="padding:0 6px" title="Quitar de la tabla" onclick="prgQuitarFila('${esc(c)}')">✕</button>` : '';
      h += `<tr><td style="${td}">${esc(c)} · ${esc(prgNombre(c))}${quitar}</td>${celdas}<td style="${td};text-align:center;color:#888">${p || '·'}</td><td style="${td};text-align:center"><b>${g}</b></td><td style="${td};text-align:center;color:${d > 0 ? '#b45309' : d < 0 ? '#2563eb' : '#888'}">${d > 0 ? '▲ ' + d : d < 0 ? '▼ ' + (-d) : '='}</td><td style="${td};text-align:center;color:#15803d"><b>${hh || '·'}</b></td><td style="${td};text-align:center">${g - hh > 0 ? '<span style="color:#b45309">' + (g - hh) + '</span>' : g > 0 ? '✅' : '·'}</td>${colMes}</tr>`;
    });
    if (!visibles.length) h += `<tr><td colspan="15" style="${td};color:#888">${_prgVista === 'sinprog' ? 'No queda ninguno con propuesta sin programar. ✅' : 'Nada programado todavía: escribe una cantidad en una celda, agrega un código o toca «ver todos».'}</td></tr>`;
    const dd = tot.prog - tot.plan;
    h += `<tr><td style="${td}"><b>Total</b></td>${[0, 1, 2, 3, 4, 5, 6].slice(0, prgND()).map(i => `<td style="${td};text-align:center"><b>${visibles.reduce((s, c) => s + R.prog[c][i], 0)}</b></td>`).join('')}<td style="${td};text-align:center;color:#888">${tot.plan}</td><td style="${td};text-align:center"><b>${tot.prog}</b></td><td style="${td};text-align:center">${dd > 0 ? '▲ ' + dd : dd < 0 ? '▼ ' + (-dd) : '='}</td><td style="${td};text-align:center;color:#15803d"><b>${tot.hecho}</b></td><td style="${td};text-align:center">${Math.max(0, tot.prog - tot.hecho)}</td><td style="${td};text-align:center;border-left:2px solid #d9c9a3"><b>${tot.fc}</b></td><td style="${td};text-align:center;color:#15803d"><b>${tot.pm}</b></td><td style="${td};text-align:center"><b>${tot.pf}</b></td></tr>`;
    h += `</tbody></table></div><div class="hint" style="margin-top:6px">▲ más que el plan general (pedidos o extras que lo superan) · ▼ plan sin pedido que desaparece · <span style="background:#d4f1dd;padding:1px 6px;border-radius:4px">verde</span> = viene de pedidos (el día anterior a la entrega) · <span style="background:#f1e4c8;padding:1px 6px;border-radius:4px">beige</span> = lo escribiste tú · ✔ = producido (OP terminadas, por su fecha de terminación) · Forecast / Producido / Por producir son del mes completo. Con un filtro puesto los totales son de las filas que ves.</div>`;
  }
  h += '</div>';

  // Extras de antes (ya no se crean aparte: lo que escribas en una celda queda como ajuste beige)
  if (_prgExtras.length) h += `<div class="card" style="margin-bottom:14px"><div class="ctitle">Extras de antes</div><div style="font-size:13px">${_prgExtras.map(e => `<div>• ${prgTxtDia(e.fecha)} · ${e.cant} × ${esc(prgNombre(e.cod))} — <i>${esc(e.motivo)}</i> <button class="btn btn-out btn-sm" style="padding:0 6px" onclick="prgQuitarExtra('${e.id}')">✕</button></div>`).join('')}</div></div>`;

  const igual = prgIgualAprobado(R);
  const estado = !_prgTablaOk ? '<span style="color:#b45309">⚠️ Falta correr sql_programacion_semana.sql para poder aprobar.</span>'
    : _prgApr ? (igual ? `✅ Aprobado — versión ${_prgApr.version}, ${new Date(_prgApr.aprobado_en).toLocaleString('es-CR')}` : `⚠️ Hay cambios sin aprobar (la versión ${_prgApr.version} aprobada sigue vigente)`)
    : 'Todavía sin aprobar.';
  h += `<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center"><button class="btn btn-gold btn-sm" onclick="prgAprobar()" ${_prgTablaOk && !(_prgApr && igual) ? '' : 'disabled'}>✅ Aprobar programación</button><button class="btn btn-out btn-sm" onclick="prgRestablecer()">↺ Descartar cambios</button><span style="font-size:13px">${estado}</span></div>
    <div class="hint" style="margin-top:8px">Al aprobar: queda como el programa de la semana, reescribe el plan general de Costos y fija el plan del día en Producción. Si llegan pedidos nuevos, ajustás y aprobás otra versión.</div>`;
  el.innerHTML = h;
  // Se devuelve el scroll donde estaba y el cursor a la celda donde se dio Enter (para seguir con el mouse o el teclado)
  window.scrollTo(window.scrollX, _sy);
  el.querySelectorAll('div[style*="overflow-x:auto"]').forEach((d, k) => { if (_ix[k]) d.scrollLeft = _ix[k]; });
  if (_prgFoco) {
    const inp = Array.from(el.querySelectorAll('input[data-prg]')).find(x => x.dataset.prg === _prgFoco);
    _prgFoco = null;
    if (inp) { inp.focus({ preventScroll: true }); inp.select(); }
  }
}
