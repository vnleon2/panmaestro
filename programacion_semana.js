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
const PRG_DIAS = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];   // el domingo no es hábil

let _prgLunes = '';        // lunes (AAAA-MM-DD) de la semana que se ve
let _prgFechas = [];       // 7 fechas Lun..Dom
let _prgPlan = {};         // cod → [cantidad Lun..Sáb] (plan general, solo lectura)
let _prgPlanOk = false;    // true si se pudo leer el plan general
let _prgLineas = [];       // líneas de pedido por cubrir
let _prgAsig = {};         // key de línea → fecha de producción
let _prgExtras = [];       // {id, cod, fecha, cant, motivo}
let _prgAjuste = {};       // 'cod|fecha' → delta manual (piezas)
let _prgCargando = false;
let _prgCtx = [];          // por día 0..5: {per, n, dia} del cost_plan que lo cubre
let _prgCostRows = {};     // periodo_id → filas de cost_plan
let _prgHecho = {};        // cod → {fecha: unidades} de OP terminadas (por fecha de terminación)
let _prgApr = null;        // última versión aprobada de esta semana (o null)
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

// Día de arranque por defecto: el anterior a la entrega, dentro de lunes–sábado.
function prgDiaDefecto(entrega) {
  let f = pmSumarDias(entrega, -1);
  const i = prgIdxDia(f);
  if (i < 0) return _prgFechas[0];          // la entrega es el lunes: arranca ese mismo día
  if (i === 6) return _prgFechas[5];        // domingo no hábil → sábado
  return f;
}

// ── Borrador local ──────────────────────────────────────────
function prgGuardar() {
  try {
    const t = JSON.parse(localStorage.getItem(PRG_LS) || '{}');
    t[_prgLunes] = { asig: _prgAsig, extras: _prgExtras, ajuste: _prgAjuste };
    localStorage.setItem(PRG_LS, JSON.stringify(t));
  } catch (e) { /* sin almacenamiento: queda en memoria */ }
}
function prgRestaurar() {
  _prgAsig = {}; _prgExtras = []; _prgAjuste = {};
  try {
    const b = (JSON.parse(localStorage.getItem(PRG_LS) || '{}'))[_prgLunes];
    if (b) { _prgAsig = b.asig || {}; _prgExtras = b.extras || []; _prgAjuste = b.ajuste || {}; }
  } catch (e) { /* borrador dañado: se ignora */ }
}

// ── Nombres y orden ─────────────────────────────────────────
function prgNombre(cod) {
  const tp = (G.tiposPan || []).find(p => p.id === cod) || (G.tiposGalleta || []).find(p => p.id === cod);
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
      if (!ent || prgIdxDia(ent) < 0 || pmEstaCerrado(p)) return;
      (p.lineas || []).forEach((l, i) => {
        if (!l.pid) return;
        out.push({ key: tipo + ':' + (p._sbId || p.id) + ':' + i, tipo, ico, cli: cli(p), cod: l.pid, cant: Number(l.cant) || 1, entrega: ent });
      });
    });
  });
  out.sort((a, b) => a.entrega.localeCompare(b.entrega) || a.cli.localeCompare(b.cli, 'es') || a.cod.localeCompare(b.cod, 'es', { numeric: true }));
  return out;
}
function prgDiaDe(l) { return _prgAsig[l.key] && prgIdxDia(_prgAsig[l.key]) >= 0 ? _prgAsig[l.key] : prgDiaDefecto(l.entrega); }

// ── Cálculo del programa (puro, sin DOM) ────────────────────
// Devuelve {cods, pedido[cod][i], extra[cod][i], aj[cod][i], prog[cod][i], plan[cod][i]} con i = 0..5.
function prgCalcular(lineas, asigDe, extras, ajuste, plan, fechas) {
  const z = () => [0, 0, 0, 0, 0, 0];
  const R = { pedido: {}, extra: {}, aj: {}, prog: {}, plan: plan || {} };
  const tocar = c => { ['pedido', 'extra', 'aj', 'prog'].forEach(k => { if (!R[k][c]) R[k][c] = z(); }); if (!R.plan[c]) R.plan[c] = z(); };
  Object.keys(R.plan).forEach(tocar);
  lineas.forEach(l => { const i = fechas.indexOf(asigDe(l)); if (i < 0 || i > 5) return; tocar(l.cod); R.pedido[l.cod][i] += l.cant; });
  extras.forEach(e => { const i = fechas.indexOf(e.fecha); if (i < 0 || i > 5) return; tocar(e.cod); R.extra[e.cod][i] += Number(e.cant) || 0; });
  Object.keys(ajuste).forEach(k => {
    const [c, f] = k.split('|'); const i = fechas.indexOf(f);
    if (i < 0 || i > 5) return; tocar(c); R.aj[c][i] += Number(ajuste[k]) || 0;
  });
  Object.keys(R.prog).forEach(c => { for (let i = 0; i < 6; i++) R.prog[c][i] = Math.max(0, R.pedido[c][i] + R.extra[c][i] + R.aj[c][i]); });
  R.cods = Object.keys(R.prog);
  return R;
}
function prgSuma(a) { return (a || []).reduce((x, y) => x + y, 0); }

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
    for (let i = 0; i < 6; i++) {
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
        if (!_prgPlan[cod]) _prgPlan[cod] = [0, 0, 0, 0, 0, 0];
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
  _prgCargando = true; prgRender();
  // El catálogo de panes y galletas de este aparato puede estar corto o viejo (solo se refresca al abrir Maestros): se trae de Supabase
  try { if (typeof panCargarSb === 'function') await panCargarSb(); if (typeof gallCargarSb === 'function') await gallCargarSb(); } catch (e) { console.warn('[prg] catálogo:', e.message); }
  try {
    await Promise.all(_prgFechas.map(f => Promise.all([ppCargarPorEntrega(f), pcCargarPorEntrega(f)])));
  } catch (e) { console.warn('[prg] pedidos:', e.message); }
  await prgCargarPlan();
  await prgCargarAprobado();
  _prgHecho = await prgCargarHecho(_prgFechas[0], _prgFechas[6]);
  _prgLineas = prgRecogerLineas();
  _prgCargando = false; prgRender();
}
async function prgCargarAprobado() {
  _prgApr = null; _prgTablaOk = true;
  if (!pmDB.disponible()) return;
  try {
    const r = (await pmDB.get('prg_programas', { lunes: _prgLunes, estado: 'aprobado' })) || [];
    _prgApr = r.sort((a, b) => b.version - a.version)[0] || null;
  } catch (e) { _prgTablaOk = false; console.warn('[prgCargarAprobado]', e.message); }
}
// ¿El programa que se ve es igual al aprobado?
function prgIgualAprobado(R) {
  if (!_prgApr) return false;
  const a = _prgApr.resumen || {};
  const cods = new Set(Object.keys(a).concat(R.cods));
  for (const c of cods) {
    const x = a[c] || [0, 0, 0, 0, 0, 0], y = R.prog[c] || [0, 0, 0, 0, 0, 0];
    for (let i = 0; i < 6; i++) if ((Number(x[i]) || 0) !== (Number(y[i]) || 0)) return false;
  }
  return true;
}

// ── Aprobar: guarda la versión, reescribe el plan general (Costos) y el plan del día ──
async function prgAprobar() {
  if (!pmDB.disponible()) { pmToast('Sin conexión a Supabase', 'err'); return; }
  const R = prgCalcularActual();
  if (!R.cods.some(c => prgSuma(R.prog[c]) > 0)) { pmToast('No hay nada programado para aprobar', 'err'); return; }
  const faltaPlan = _prgCtx.filter(Boolean).length < 6;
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
    for (let i = 0; i < 6; i++) {
      const cx = _prgCtx[i]; if (!cx) continue;
      const viejas = (_prgCostRows[cx.per] || []).filter(r => Number(r.semana) === cx.n && Number(r.dia) === cx.dia).map(r => r.id);
      if (viejas.length) await pmDB.hardDeleteMany('cost_plan', viejas);
      const nuevas = R.cods.filter(c => R.prog[c][i] > 0).map(c => ({ periodo_id: cx.per, producto_id: uuid(c), semana: cx.n, dia: cx.dia, cantidad: R.prog[c][i] }));
      if (nuevas.length) await pmDB.insert('cost_plan', nuevas, false);
    }
    // 4. plan del día (Producción)
    if (!G.planProduccion) G.planProduccion = {};
    for (let i = 0; i < 6; i++) {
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
function prgSetDia(key, iso) { _prgAsig[key] = iso; prgGuardar(); prgRender(); }
let _prgFoco = null;   // celda 'cod|i' donde quedó el cursor al dar Enter: se vuelve a poner tras repintar
function prgSetCelda(cod, i, valor, el) {
  _prgFoco = (el && document.activeElement === el) ? cod + '|' + i : null;   // con Enter el cursor sigue en la celda; con Tab/clic se respeta a dónde fue
  const R = prgCalcularActual();
  const f = _prgFechas[i], base = R.pedido[cod][i] + R.extra[cod][i];
  const v = Math.max(0, parseInt(valor, 10) || 0);
  const k = cod + '|' + f;
  if (v === base) delete _prgAjuste[k]; else _prgAjuste[k] = v - base;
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
  const tp = (G.tiposPan || []).find(p => p.id === cod) || (G.tiposGalleta || []).find(p => p.id === cod);
  return tp ? (Number(tp.peso) || 0) : 0;
}
// Puro (sin DOM): devuelve {cod → [ajuste Lun..Sáb]} y los avisos
function prgRepartirForecast(R, loteG) {
  const aj = {}, avisos = { sinPeso: [], excede: [], uno: 0, varios: 0 };
  R.cods.forEach(c => {
    const base = [0, 1, 2, 3, 4, 5].map(i => R.pedido[c][i] + R.extra[c][i]);   // lo ya fijo por pedidos y extras
    let resto = Math.max(0, prgSuma(R.plan[c]) - prgSuma(base));
    if (!resto) return;
    const peso = prgPesoDe(c);
    if (!peso) avisos.sinPeso.push(c);
    const tope = peso ? Math.max(1, Math.floor(loteG / peso)) : Infinity;        // unidades por lote en un día
    const v = [0, 0, 0, 0, 0, 0];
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
function prgRestablecer() {
  if (!confirm('¿Descartar los cambios de esta semana (días movidos, ajustes y extras)?')) return;
  _prgAsig = {}; _prgExtras = []; _prgAjuste = {}; prgGuardar(); prgRender();
}
// Lista de «Algo no pedido»: todos los panes y galletas activos del catálogo, filtrable por código o nombre
function _prgNorm(t) { return String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(); }
function prgProdsExtra(filtro) {
  const ws = _prgNorm(filtro).split(/\s+/).filter(Boolean);
  const cods = prgOrdenarCods(((G.tiposPan || []).map(p => p.id)).concat((G.tiposGalleta || []).map(p => p.id)));
  return cods.filter(c => ws.every(w => _prgNorm(c + ' ' + prgNombre(c)).includes(w)));
}
function prgOpcionesExtra(filtro) {
  const l = prgProdsExtra(filtro), esc = pmEsc;
  const cab = `<option value="">— ${filtro && filtro.trim() ? l.length + ' coincidencia' + (l.length === 1 ? '' : 's') : 'Elegí un producto (' + l.length + ')'} —</option>`;
  return cab + l.map(c => `<option value="${esc(c)}">${esc(c)} · ${esc(prgNombre(c))}</option>`).join('');
}
// Filtra mientras se escribe, sin repintar la pantalla (no pierde el foco ni el scroll); con texto deja elegido el primero
function prgBuscarExtra(txt) {
  const sel = document.getElementById('prg-x-prod'); if (!sel) return;
  sel.innerHTML = prgOpcionesExtra(txt);
  if (txt.trim()) { const o = sel.querySelector('option[value]:not([value=""])'); if (o) sel.value = o.value; }
}
function prgAgregarExtra() {
  const cod = document.getElementById('prg-x-prod').value, fecha = document.getElementById('prg-x-dia').value;
  const cant = parseInt(document.getElementById('prg-x-cant').value, 10) || 0;
  const motivo = (document.getElementById('prg-x-motivo').value || '').trim();
  if (!cod || !cant || cant < 1) { pmToast('Elegí el producto y una cantidad', 'err'); return; }
  if (!motivo) { pmToast('Escribí el motivo (para casa, prueba…)', 'err'); return; }
  _prgExtras.push({ id: 'x' + Date.now(), cod, fecha, cant, motivo });
  prgGuardar(); prgRender();
}
function prgQuitarExtra(id) { _prgExtras = _prgExtras.filter(e => e.id !== id); prgGuardar(); prgRender(); }
function prgCalcularActual() {
  const R = prgCalcular(_prgLineas, prgDiaDe, _prgExtras, _prgAjuste, JSON.parse(JSON.stringify(_prgPlan)), _prgFechas);
  // lo producido sin estar programado también se ve (aparece con programado 0)
  Object.keys(_prgHecho).forEach(c => {
    if (R.prog[c]) return;
    ['pedido', 'extra', 'aj', 'prog'].forEach(k => { R[k][c] = [0, 0, 0, 0, 0, 0]; });
    if (!R.plan[c]) R.plan[c] = [0, 0, 0, 0, 0, 0];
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
    <span style="flex:1"></span>${pmOrdenSelHTML('prg', 'codigo', 'prgOrdenar')}</div>`;
  if (_prgCargando) h += '<div class="hint">Cargando pedidos y plan general…</div>';

  // 1. Plan general (lectura)
  h += `<div class="card" style="margin-bottom:14px"><div class="ctitle">1 · Plan general de la semana <span class="hint" style="font-weight:400">(el forecast del MPS repartido en los días · Costos ▸ Programa semanal solo lo muestra)</span></div><div style="margin:6px 0 10px"><button class="btn btn-out btn-sm" onclick="prgTraerForecastMps()" title="Reparte las unidades mensuales del MPS (rolling forecast) entre los días del período de Costos y las deja como plan general">📥 Traer forecast del MPS</button></div>`;
  const cPlan = cods.filter(c => prgSuma(R.plan[c]) > 0);
  if (!_prgPlanOk) h += '<div class="hint">No se pudo leer el plan general (sin conexión o sin período de Costos para estas fechas). Igual podés programar con los pedidos.</div>';
  else if (!cPlan.length) h += '<div class="hint">No hay plan general cargado para esta semana.</div>';
  else {
    h += `<div style="overflow-x:auto"><table style="border-collapse:collapse;width:100%"><thead><tr><th style="${th};text-align:left">Producto</th>${_prgFechas.slice(0, 6).map((f, i) => `<th style="${th}">${PRG_DIAS[i]}<br><span style="font-weight:400;color:#888">${prgTxtDia(f).split(' ')[1]}</span></th>`).join('')}<th style="${th}">Total</th></tr></thead><tbody>`;
    cPlan.forEach(c => { h += `<tr><td style="${td}">${esc(c)} · ${esc(prgNombre(c))}</td>${R.plan[c].map(v => `<td style="${td};text-align:center;color:${v ? 'inherit' : '#bbb'}">${v || '·'}</td>`).join('')}<td style="${td};text-align:center"><b>${prgSuma(R.plan[c])}</b></td></tr>`; });
    h += '</tbody></table></div>';
  }
  h += '</div>';

  // 2. Pedidos por cubrir
  h += `<div class="card" style="margin-bottom:14px"><div class="ctitle">2 · Pedidos por cubrir <span class="hint" style="font-weight:400">(abiertos, con entrega esta semana · el día de producción arranca el día anterior)</span></div>`;
  if (!_prgLineas.length) h += '<div class="hint">No hay pedidos abiertos con entrega en esta semana.</div>';
  else {
    h += `<div style="overflow-x:auto"><table style="border-collapse:collapse;width:100%"><thead><tr><th style="${th};text-align:left">Cliente</th><th style="${th};text-align:left">Producto</th><th style="${th}">Cant.</th><th style="${th}">Entrega</th><th style="${th}">Producir el</th></tr></thead><tbody>`;
    _prgLineas.forEach(l => {
      const dia = prgDiaDe(l), alerta = dia >= l.entrega;
      const opts = _prgFechas.slice(0, 6).map(f => `<option value="${f}" ${f === dia ? 'selected' : ''}>${prgTxtDia(f)}</option>`).join('');
      h += `<tr><td style="${td}">${l.ico} ${esc(l.cli)}</td><td style="${td}">${esc(l.cod)} · ${esc(prgNombre(l.cod))}</td><td style="${td};text-align:center">${l.cant}</td><td style="${td};text-align:center">${prgTxtDia(l.entrega)}</td>
        <td style="${td};text-align:center"><select onchange="prgSetDia('${esc(l.key)}',this.value)" style="width:auto">${opts}</select>${alerta ? ' <span title="Se produce el mismo día de la entrega o después" style="color:#b45309">⚠️</span>' : ''}</td></tr>`;
    });
    h += '</tbody></table></div>';
  }
  h += '</div>';

  // 3. Programa resultante
  h += `<div class="card" style="margin-bottom:14px"><div class="ctitle">3 · Programa de la semana <span class="hint" style="font-weight:400">(lo pedido manda · podés ajustar cada celda)</span></div><div style="margin:6px 0 10px;display:flex;flex-wrap:wrap;gap:8px;align-items:center"><button class="btn btn-out btn-sm" onclick="prgAplicarLote()" title="El forecast que los pedidos no cubren se programa desde el lunes, en un día si cabe en el lote de ${PRG_LOTE_MASA_G} g de masa y en varios si no">🧮 Acomodar forecast por lotes</button><span class="hint">Lo pedido va el día antes · el resto del forecast, por lotes de ${PRG_LOTE_MASA_G} g de masa desde el lunes</span></div>`;
  if (!cods.length) h += '<div class="hint">Todavía no hay nada que programar.</div>';
  else {
    h += `<div style="overflow-x:auto"><table style="border-collapse:collapse;width:100%"><thead><tr><th style="${th};text-align:left">Producto</th>${_prgFechas.slice(0, 6).map((f, i) => `<th style="${th}">${PRG_DIAS[i]}<br><span style="font-weight:400;color:#888">${prgTxtDia(f).split(' ')[1]}</span></th>`).join('')}<th style="${th}">Plan</th><th style="${th}">Programado</th><th style="${th}">Dif.</th><th style="${th}">Hecho</th><th style="${th}">Falta</th></tr></thead><tbody>`;
    const tot = { plan: 0, prog: 0, hecho: 0 };
    cods.forEach(c => {
      const p = prgSuma(R.plan[c]), g = prgSuma(R.prog[c]), d = g - p, hh = prgHechoSem(c); tot.plan += p; tot.prog += g; tot.hecho += hh;
      const celdas = R.prog[c].map((v, i) => {
        const nota = [R.extra[c][i] ? 'extra ' + R.extra[c][i] : '', R.aj[c][i] ? 'ajuste ' + (R.aj[c][i] > 0 ? '+' : '') + R.aj[c][i] : ''].filter(Boolean).join(' · ');
        const marca = R.aj[c][i] || R.extra[c][i];
        return `<td style="${td};text-align:center"><input type="number" min="0" value="${v}" onchange="prgSetCelda('${esc(c)}',${i},this.value,this)" data-prg="${esc(c)}|${i}" style="width:58px;text-align:center;${marca ? 'background:#fef3c7' : ''}" title="${esc(nota || (R.pedido[c][i] ? 'pedidos ' + R.pedido[c][i] : ''))}">${R.plan[c][i] && R.plan[c][i] !== v ? `<div style="font-size:10px;color:#888">plan ${R.plan[c][i]}</div>` : ''}${prgHechoDia(c, i) ? `<div style="font-size:11px;font-weight:700;color:${prgHechoDia(c, i) >= v ? '#15803d' : '#b45309'}" title="OP terminadas ese día">✔ ${prgHechoDia(c, i)}</div>` : ''}</td>`;
      }).join('');
      h += `<tr><td style="${td}">${esc(c)} · ${esc(prgNombre(c))}</td>${celdas}<td style="${td};text-align:center;color:#888">${p || '·'}</td><td style="${td};text-align:center"><b>${g}</b></td><td style="${td};text-align:center;color:${d > 0 ? '#b45309' : d < 0 ? '#2563eb' : '#888'}">${d > 0 ? '▲ ' + d : d < 0 ? '▼ ' + (-d) : '='}</td><td style="${td};text-align:center;color:#15803d"><b>${hh || '·'}</b></td><td style="${td};text-align:center">${g - hh > 0 ? '<span style="color:#b45309">' + (g - hh) + '</span>' : g > 0 ? '✅' : '·'}</td></tr>`;
    });
    const dd = tot.prog - tot.plan;
    h += `<tr><td style="${td}"><b>Total</b></td>${[0, 1, 2, 3, 4, 5].map(i => `<td style="${td};text-align:center"><b>${cods.reduce((s, c) => s + R.prog[c][i], 0)}</b></td>`).join('')}<td style="${td};text-align:center;color:#888">${tot.plan}</td><td style="${td};text-align:center"><b>${tot.prog}</b></td><td style="${td};text-align:center">${dd > 0 ? '▲ ' + dd : dd < 0 ? '▼ ' + (-dd) : '='}</td><td style="${td};text-align:center;color:#15803d"><b>${tot.hecho}</b></td><td style="${td};text-align:center">${Math.max(0, tot.prog - tot.hecho)}</td></tr>`;
    h += `</tbody></table></div><div class="hint" style="margin-top:6px">▲ más que el plan general (pedidos o extras que lo superan) · ▼ plan sin pedido que desaparece · celdas amarillas = ajuste manual o extra · ✔ = producido (OP terminadas, por su fecha de terminación).</div>`;
  }
  h += '</div>';

  // Extras sin pedido
  h += `<div class="card" style="margin-bottom:14px"><div class="ctitle">➕ Algo no pedido <span class="hint" style="font-weight:400">(pan para la casa, prueba experimental…)</span></div>
    <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:flex-end">
      <div style="font-size:12px;flex:2 1 260px">Producto<br>
        <input type="search" id="prg-x-buscar" placeholder="Buscar por código o nombre…" oninput="prgBuscarExtra(this.value)" onkeydown="if(event.key==='Enter'){event.preventDefault();document.getElementById('prg-x-cant').focus();document.getElementById('prg-x-cant').select();}" style="width:100%;margin-bottom:4px">
        <select id="prg-x-prod" style="width:100%">${prgOpcionesExtra('')}</select></div>
      <label style="font-size:12px">Día<br><select id="prg-x-dia" style="width:auto">${_prgFechas.slice(0, 6).map(f => `<option value="${f}">${prgTxtDia(f)}</option>`).join('')}</select></label>
      <label style="font-size:12px">Cantidad<br><input id="prg-x-cant" type="number" min="1" value="1" style="width:70px"></label>
      <label style="font-size:12px">Motivo<br><input id="prg-x-motivo" type="text" placeholder="Para la casa / prueba…" style="width:200px"></label>
      <button class="btn btn-gold btn-sm" onclick="prgAgregarExtra()">Agregar</button></div>`;
  if (_prgExtras.length) h += `<div style="margin-top:8px;font-size:13px">${_prgExtras.map(e => `<div>• ${prgTxtDia(e.fecha)} · ${e.cant} × ${esc(prgNombre(e.cod))} — <i>${esc(e.motivo)}</i> <button class="btn btn-out btn-sm" style="padding:0 6px" onclick="prgQuitarExtra('${e.id}')">✕</button></div>`).join('')}</div>`;
  h += '</div>';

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
