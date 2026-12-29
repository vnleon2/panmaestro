// presupuesto_parametros.js — Finanzas · Módulo de presupuesto · Políticas y parámetros (prefijo ppp)
//
// Qué hace (entrega 1)
//   1) Budget reviews: registra cuándo se revisó el presupuesto (V1 original, V2, V3…), qué componentes se
//      revisaron y desde qué mes rige. La decisión de revisar es gerencial: el sistema no valida ni aprueba,
//      solo deja constancia. Anular no borra: conserva el número y el motivo. Calendario de reviews programadas.
//   2) Precios de materias primas por trimestre: parámetro dinámico que se fija cada trimestre. El presupuesto
//      de materiales (Compras de materiales) valora cada mes con el precio de SU trimestre; si el trimestre no
//      tiene precio usa el último fijado antes, y si no hay ninguno, el precio actual del maestro de ingredientes.
//   3) Políticas del presupuesto: días de cobro y de pago, efectivo mínimo, días de inventario por materia prima.
//
// Tablas: sql_presupuesto_parametros.sql (pres_revision, pres_review_prog, pres_precio_mp, pres_politica, pres_politica_mp)
// y sql_presupuesto_corridas.sql (pres_corrida, pres_corrida_mes, pres_corrida_venta).
//
// Entrega 2 · Corrida de presupuesto por versión
//   Al registrar una versión se guarda su CORRIDA: una foto del presupuesto de ese año (Budget de ventas por producto y el cuadro
//   de resultados presupuestarios mes a mes, con los materiales de Compras). En una budget review los meses ANTERIORES al
//   «rige desde» se copian de la versión anterior (congelados); solo los meses desde esa fecha se calculan con las cifras de hoy.
//   Los meses ya cerrados no se pueden revisar. La pestaña «Comparar versiones» pone dos corridas lado a lado.
//   Las cifras salen de los mismos cálculos de Costos (cstRbCalcular, cstComCalcular): aquí no se inventa nada.

const PPP_MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const PPP_COMPONENTES = ['Ventas', 'Nómina', 'Gastos de fábrica', 'Gastos de venta', 'Gastos de mercadeo', 'Gastos administrativos', 'Precios de materias primas', 'Políticas'];
const PPP_POLITICAS = [
  { k: 'review_meses', t: 'Frecuencia habitual de la budget review', u: 'meses', ayuda: 'Por práctica suele ser semestral (6). Solo orienta el calendario.' },
  { k: 'cxc_dias', t: 'Días de cobro (cuentas por cobrar)', u: 'días', ayuda: 'Hoy se vende al contado: 0.' },
  { k: 'cxp_dias', t: 'Días de pago a proveedores (cuentas por pagar)', u: 'días', ayuda: 'Se aplica a las compras de materias primas (la nómina y los gastos se pagan en el mes). Hoy las compras son al contado: 0.' },
  { k: 'caja_inicial', t: 'Caja al inicio del año del presupuesto', u: '₡', ayuda: 'Saldo de caja con que arranca el flujo de caja presupuestado de enero. Vacío = 0.' },
  { k: 'efectivo_min', t: 'Efectivo mínimo a mantener', u: '₡', ayuda: 'Colchón de caja que el flujo de caja presupuestado debe respetar.' },
  { k: 'inv_mp_dias', t: 'Inventario de materias primas por defecto', u: 'días', ayuda: 'Se aplica a las materias primas que no tengan su propia política abajo.' }
];
// Conceptos de la corrida (todo se suma por mes; los totales del año son la suma de los 12 meses)
const PPP_CONCEPTOS = [
  { k: 'unidades', t: 'Unidades del Budget de ventas', f: 'n' },
  { k: 'kg', t: 'Producción prevista (kg de masa)', f: 'n1' },
  { k: 'ingresos', t: 'Ingresos por ventas (precio actual sin IVA)', f: 'c', sub: true },
  { k: 'descuentos', t: 'Descuentos comerciales', f: 'c' },
  { k: 'materiales', t: 'Materiales (Compras de materiales)', f: 'c' },
  { k: 'empaque', t: 'Empaque de los productos', f: 'c' },
  { k: 'produccion_un', t: 'Producción presupuestada (unidades, con la política de inventario)', f: 'n' },
  { k: 'compras_mp', t: 'Compras de materia prima presupuestadas (al precio del trimestre)', f: 'c' },
  { k: 'costo_std_prod', t: 'Producción presupuestada a costo estándar de fábrica', f: 'c' },
  { k: 'mod', t: 'Mano de obra directa', f: 'c' },
  { k: 'mo_fija', t: 'Mano de obra indirecta (mantenimiento)', f: 'c' },
  { k: 'gf_var', t: 'Gastos de fábrica variables', f: 'c' },
  { k: 'gf_fijo', t: 'Gastos de fábrica fijos (con depreciación)', f: 'c' },
  { k: 'costo_prod', t: 'Subtotal costos de producción (sin materiales)', f: 'c', sub: true },
  { k: 'g_venta', t: 'Gastos de venta', f: 'c' },
  { k: 'g_mercadeo', t: 'Gastos de mercadeo', f: 'c' },
  { k: 'g_admin', t: 'Gastos administrativos', f: 'c' },
  { k: 'gastos', t: 'Total gastos (venta, mercadeo y administración)', f: 'c', sub: true },
  { k: 'total', t: 'Total costos y gastos (sin materiales)', f: 'c', sub: true },
  { k: 'utilidad', t: 'Utilidad del cuadro de resultados (sin materiales)', f: 'c', sub: true },
  { k: 'utilidad_mat', t: 'Utilidad después de materiales', f: 'c', sub: true },
  { k: 'depreciacion', t: 'Depreciación incluida en los costos (no sale de caja)', f: 'c' },
  { k: 'cf_cobros', t: 'Caja · Cobros de ventas', f: 'c' },
  { k: 'cf_pago_mp', t: 'Caja · Pagos de materias primas y empaque', f: 'c' },
  { k: 'cf_pago_op', t: 'Caja · Pagos de nómina y gastos (sin depreciación)', f: 'c' },
  { k: 'cf_flujo', t: 'Caja · Flujo neto del año (throughput de caja)', f: 'c', sub: true },
  { k: 'cf_caja_ini', t: 'Caja · Saldo al inicio del año', f: 'c', saldo: 'ini' },
  { k: 'cf_caja_fin', t: 'Caja · Saldo al cierre del año', f: 'c', sub: true, saldo: 'fin' },
  { k: 'cf_min', t: 'Caja · Efectivo mínimo (política)', f: 'c', saldo: 'fin' }
];
const _PPP_INP = 'padding:5px 8px;background:var(--sf);border:1px solid var(--border);border-radius:6px;color:var(--cream);font-size:12px';
const _PPP_CEL = 'padding:4px 8px;border-bottom:1px solid #E2E8F0;font-size:12px';

let _pppTab = 'rev';          // rev | pre | pol
let _pppAnio = new Date().getFullYear();
let _pppTri = Math.ceil((new Date().getMonth() + 1) / 3);
let _pppRev = [], _pppProg = [], _pppPrecios = [], _pppPol = [], _pppPolMp = [];
let _pppSinTabla = false;
let _pppSinCorrida = false;     // falta correr sql_presupuesto_corridas.sql
let _pppSinProd = false;        // falta correr sql_presupuesto_produccion.sql
let _pppNuevaRev = false;
let _pppCorridas = [];          // encabezados de pres_corrida
let _pppCmp = { a: '', b: '', conc: 'total', datos: {}, cargando: false };
let _pppGenerando = false;

// ═══════════════════════════════════════════════════════════
// FUNCIONES PURAS (se prueban sin pantalla)
// ═══════════════════════════════════════════════════════════

// 'AAAA-MM' → { anio, tri }
function pppTrimestreDe(ym) {
  const m = /^(\d{4})-(\d{2})/.exec(ym || '');
  if (!m) return null;
  return { anio: Number(m[1]), tri: Math.ceil(Number(m[2]) / 3) };
}

// (anio, tri) retrocede n trimestres
function pppTriAtras(anio, tri, n) {
  const idx = anio * 4 + (tri - 1) - n;
  return { anio: Math.floor(idx / 4), tri: (idx % 4 + 4) % 4 + 1 };
}

function pppClaveTri(nombre, anio, tri) { return nombre + '|' + anio + '|' + tri; }

// Índice de precios: Map nombre|anio|tri → ₡ por gramo
function pppIndexarPrecios(filas) {
  const idx = new Map();
  (filas || []).forEach(f => {
    const p = Number(f.precio), q = Number(f.qty);
    if (p > 0 && q > 0) idx.set(pppClaveTri(f.ingrediente, Number(f.anio), Number(f.trimestre)), p / q);
  });
  return idx;
}

// ₡/g de una materia prima en un mes: precio de su trimestre; si no hay, el último trimestre anterior con precio
// (hasta 8 trimestres atrás); si tampoco, el del maestro (cpgMaestro). Devuelve { cpg, origen: 'trimestre'|'anterior'|'maestro' }
function pppBuscarPrecio(idx, nombre, ym, cpgMaestro) {
  const t = pppTrimestreDe(ym);
  if (t && idx) {
    for (let n = 0; n <= 8; n++) {
      const a = pppTriAtras(t.anio, t.tri, n);
      const v = idx.get(pppClaveTri(nombre, a.anio, a.tri));
      if (v > 0) return { cpg: v, origen: n === 0 ? 'trimestre' : 'anterior' };
    }
  }
  return { cpg: Number(cpgMaestro) || 0, origen: 'maestro' };
}

// ── Precio estándar del trimestre para el costeo ──────────────
// Regla de Victor (15 dic 2026): el estándar de materiales de un período se valora al precio estándar del trimestre donde
// empieza (diciembre 2026 = T4 2026; enero a marzo 2027 = T1 2027). Mientras corre pppConPreciosStd, _sbResolveIng entrega
// cada ingrediente con el precio del trimestre (pres_precio_mp); si el ingrediente no tiene precio ahí ni en trimestres
// anteriores, queda el del maestro. Fuera de este bloque, todo sigue con el precio del maestro.
let _pppStdCtx = null;
function pppStdPrecio(i, nombre) {
  const c = _pppStdCtx;
  if (!c || !i || !(Number(i.price) > 0) || !(Number(i.qty) > 0)) return i;
  const r = pppBuscarPrecio(c.idx, i.nombre || nombre || '', c.ym, Number(i.price) / Number(i.qty));
  if (r.origen === 'maestro') return i;
  return Object.assign({}, i, { price: r.cpg * Number(i.qty) });
}
async function pppAsegurarPrecios() {
  if (typeof pmDB === 'undefined' || !pmDB.disponible()) return;
  try { await pppCargarPrecios(); } catch (e) { console.warn('[pppAsegurarPrecios]', e.message); }
}
function pppConPreciosStd(inicio, fn) {
  const ym = /^\d{4}-\d{2}/.test(String(inicio || '')) ? String(inicio).slice(0, 7) : null;
  const prev = _pppStdCtx;
  _pppStdCtx = ym && _pppIdxPrecios && _pppIdxPrecios.size ? { idx: _pppIdxPrecios, ym } : null;
  try { return fn(); } finally { _pppStdCtx = prev; }
}

// Próxima versión de un año (cuenta también las anuladas: el número no se reutiliza)
function pppSiguienteVersion(revs, anio) {
  return (revs || []).filter(r => Number(r.anio) === Number(anio)).reduce((m, r) => Math.max(m, Number(r.version) || 0), 0) + 1;
}

// Primera review programada pendiente desde hoy (AAAA-MM-DD). Devuelve { fila, dias } o null
function pppProxima(prog, hoy) {
  const pend = (prog || []).filter(p => !p.hecha && String(p.fecha) >= hoy).sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)));
  if (!pend.length) return null;
  const d = Math.round((new Date(pend[0].fecha + 'T00:00:00') - new Date(hoy + 'T00:00:00')) / 86400000);
  return { fila: pend[0], dias: d };
}

// ── Corrida de presupuesto (puras) ───────────────────────────

function pppFechaMes(ym) { return ym + '-01'; }

function pppSumarMes(ym, n) {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, m - 1 + n, 1);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
}

// Cifras de un mes de la corrida: c = columna de cstRbCalcular(); unidades del Budget; materiales de Compras
function pppConceptosMes(c, unidades, materiales) {
  const m = Number(materiales) || 0;
  const n = v => Number(v) || 0;
  // La nómina es estrictamente variable: en el presupuesto entra la mano de obra directa (minutos estándar de las
  // rutas × tarifa) y la de apoyo (mantenimiento), que es gasto de fábrica. No se presupuesta la producción no
  // absorbida, la ociosa ni la nómina fija de venta, mercadeo y administración.
  // El mantenimiento (apoyo) también es variable: se mueve con la producción en la proporción de tiempo del reparto de Personal
  // (horas de apoyo ÷ horas de producción) aplicada a la mano de obra directa del mes.
  const prodNom = n(c.prodNom);
  const fija = n(c.moFija), ap = prodNom > 0 ? n(c.mod) * n(c.apoyo) / prodNom : 0, nv = n(c.nomVen), nm = n(c.nomMer), na = n(c.nomAdm);
  const quita = fija + nv + nm + na - ap;   // lo que se saca del cálculo de Costos
  return {
    unidades: n(unidades), kg: n(c.kg), ingresos: n(c.ingresos), materiales: m,
    mod: n(c.mod), mo_fija: ap, gf_var: n(c.g && c.g.fab && c.g.fab.v), gf_fijo: n(c.g && c.g.fab && c.g.fab.f), costo_prod: n(c.costoProd) - fija + ap,
    g_venta: n(c.subVen) - nv, g_mercadeo: n(c.subMer) - nm, g_admin: n(c.subAdm) - na, gastos: n(c.gastos) - nv - nm - na, total: n(c.total) - quita,
    utilidad: n(c.utilidad) + quita, utilidad_mat: n(c.utilidad) + quita - m
  };
}

// Descuentos comerciales por mes: unidades estimadas de cada cliente × (precio full − su precio comercial del portafolio).
// Las ventas van a precio full; este es el ajuste del P&L. docs = est_cli_doc vigentes; precios = precios_cliente activos.
function pppDescuentos(docs, lineas, precios, productos, clientes) {
  const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  const full = {};
  (productos || []).forEach(p => { full[p.id] = Number(p.precio_full) || 0; });
  const porNombre = {};
  (clientes || []).forEach(c => { porNombre[norm(c.nombre)] = c.id; });
  const neto = {};
  (precios || []).filter(x => x.activo !== false).forEach(x => {
    const base = Number(x.precio_especial) || full[x.producto_id] || 0;
    neto[x.cliente_id + '|' + x.producto_id] = base * (1 - (Number(x.descuento_pct) || 0) / 100);
  });
  const cliDe = {};
  (docs || []).filter(d => !d.anulada).forEach(d => (d.clientes || []).forEach(c => { cliDe[d.id + '|' + c.uid] = c.cliente_id || porNombre[norm(c.nombre)]; }));
  const out = {};
  (lineas || []).forEach(l => {
    const k = cliDe[l.doc_id + '|' + l.cli] + '|' + l.producto_id;
    if (neto[k] === undefined) return;
    const ym = String(l.mes).slice(0, 7);
    out[ym] = (out[ym] || 0) + (Number(l.unidades) || 0) * ((full[l.producto_id] || 0) - neto[k]);   // neto: si el precio comercial supera la lista, resta
  });
  return out;
}

async function pppCargarDescuentos() {
  const docs = (await pmDB.get('est_cli_doc', {}, 'id,anulada,clientes&limit=1000')) || [];
  const lineas = [];
  for (const d of docs.filter(x => !x.anulada)) lineas.push(...((await pmDB.get('est_cli_lin', { doc_id: d.id }, '*&limit=100000')) || []));
  const [precios, productos, clientes] = await Promise.all([
    pmDB.get('precios_cliente', {}, '*&limit=10000'), pmDB.get('productos_terminados', {}), pmDB.get('clientes', {}, 'id,nombre&limit=10000')]);
  return pppDescuentos(docs, lineas, precios, productos, clientes);
}

// Filas de pres_corrida_mes de los meses indicados
function pppFilasMes(corridaId, meses, valoresPorMes) {
  const out = [];
  (meses || []).forEach(ym => {
    const v = valoresPorMes[ym] || {};
    PPP_CONCEPTOS.forEach(c => out.push({ corrida_id: corridaId, mes: pppFechaMes(ym), concepto: c.k, monto: Number(v[c.k]) || 0, congelado: false }));
  });
  return out;
}

// Meses que se congelan en una review: los anteriores a «rige desde» que la corrida anterior sí tiene
function pppMesesCongelar(mesesPrev, rigeYm) {
  return Array.from(new Set(mesesPrev || [])).filter(ym => ym < rigeYm).sort();
}

// Primer mes que una review puede regir: el siguiente al último mes cerrado del año (null si no hay cerrados)
function pppMinRige(cerrados, anio) {
  const ys = Array.from(cerrados || []).filter(ym => ym.startsWith(anio + '-')).sort();
  return ys.length ? pppSumarMes(ys[ys.length - 1], 1) : null;
}

// Total del año por concepto
function pppTotales(filas) {
  const t = {}, por = {};
  PPP_CONCEPTOS.forEach(c => { t[c.k] = 0; });
  (filas || []).forEach(f => {
    if (t[f.concepto] === undefined) return;
    const m = String(f.mes).slice(0, 7);
    por[f.concepto] = por[f.concepto] || {};
    por[f.concepto][m] = (por[f.concepto][m] || 0) + (Number(f.monto) || 0);
  });
  // Los saldos (caja inicial, caja al cierre, efectivo mínimo) no se suman: valen el primer o el último mes
  PPP_CONCEPTOS.forEach(c => {
    const o = por[c.k];
    if (!o) return;
    const ms = Object.keys(o).sort();
    t[c.k] = c.saldo === 'ini' ? o[ms[0]] : c.saldo === 'fin' ? o[ms[ms.length - 1]] : ms.reduce((a, m) => a + o[m], 0);
  });
  return t;
}

// { 'AAAA-MM': { monto, congelado } } de un concepto
function pppPorMes(filas, concepto) {
  const o = {};
  (filas || []).filter(f => f.concepto === concepto).forEach(f => { o[String(f.mes).slice(0, 7)] = { monto: Number(f.monto) || 0, congelado: !!f.congelado }; });
  return o;
}

function pppDif(a, b) { const d = b - a; return { d, pct: Math.abs(a) > 0.0001 ? d / Math.abs(a) * 100 : null }; }

function _pppFmt(x, f) {
  const n = Number(x) || 0;
  if (f === 'c') return (n < 0 ? '−₡' : '₡') + Math.abs(Math.round(n)).toLocaleString('es-CR');
  return n.toLocaleString('es-CR', { maximumFractionDigits: f === 'n1' ? 1 : 0 });
}

// ═══════════════════════════════════════════════════════════
// CARGA
// ═══════════════════════════════════════════════════════════

async function _pppGet(tabla, select) {
  try { return (await pmDB.get(tabla, {}, select || '*')) || []; }
  catch (e) {
    if (/42P01|does not exist|relation|schema cache/i.test(e.message || '')) _pppSinTabla = true;
    else console.warn('[ppp] ' + tabla, e.message);
    return [];
  }
}

// La usa Compras de materiales (y cualquier otro presupuesto que valore materias primas)
let _pppIdxPrecios = new Map();
async function pppCargarPrecios() {
  _pppPrecios = await _pppGet('pres_precio_mp');
  _pppIdxPrecios = pppIndexarPrecios(_pppPrecios);
  return _pppIdxPrecios;
}
function pppCpgMes(nombre, ym, cpgMaestro) { return pppBuscarPrecio(_pppIdxPrecios, nombre, ym, cpgMaestro); }

async function pppCargarTodo() {
  _pppSinTabla = false;
  const [rev, prog, pre, pol, polmp] = await Promise.all([
    _pppGet('pres_revision', '*&order=anio.desc,version.desc&limit=500'),
    _pppGet('pres_review_prog', '*&order=fecha.asc&limit=500'),
    _pppGet('pres_precio_mp', '*&limit=5000'),
    _pppGet('pres_politica'),
    _pppGet('pres_politica_mp', '*&limit=2000')
  ]);
  await _pppCargarMesesRev();
  _pppRev = rev; _pppProg = prog; _pppPrecios = pre; _pppPol = pol; _pppPolMp = polmp;
  _pppIdxPrecios = pppIndexarPrecios(pre);
  // Corridas: si falta su SQL, el resto de la pantalla sigue funcionando
  _pppSinCorrida = false;
  try { _pppCorridas = (await pmDB.get('pres_corrida', {}, '*&order=anio.desc,version.desc&limit=500')) || []; }
  catch (e) {
    _pppCorridas = [];
    if (/42P01|does not exist|relation|schema cache/i.test(e.message || '')) _pppSinCorrida = true; else console.warn('[ppp] pres_corrida', e.message);
  }
  // Producción y compras de la corrida (entrega 3): si falta su SQL, lo demás sigue funcionando
  _pppSinProd = false;
  if (!_pppSinCorrida) {
    try { await pmDB.get('pres_corrida_prod', {}, 'id&limit=1'); await pmDB.get('pres_corrida_mat', {}, 'id&limit=1'); }
    catch (e) { if (/42P01|does not exist|relation|schema cache|PGRST205/i.test(e.message || '')) _pppSinProd = true; else console.warn('[ppp] pres_corrida_prod', e.message); }
  }
  _pppCerr = await pppCerrados();
  _pppCmp.datos = {};
  _pprUI.datos = {};
}

let _pppCerr = new Set();     // meses cerrados ('AAAA-MM')
async function pppCerrados() {
  try { const c = await pmDB.get('cierre_mes', {}, 'mes'); return new Set((c || []).map(x => String(x.mes).slice(0, 7))); }
  catch (e) { return new Set(); }   // sin la tabla de cierre no hay meses cerrados
}

// ── Generar la corrida de una versión ────────────────────────
// Deja cargado lo que hace falta de Costos. Devuelve '' si todo bien, o el motivo.
async function pppAsegurarCostos() {
  if (typeof cstRbCalcular !== 'function' || typeof cstComCalcular !== 'function') return 'Faltan los módulos de Costos';
  try {
    if (!(await _cstGbAsegurar())) return 'No se pudo cargar el presupuesto de gastos de Costos';
    if (!(await cstBudAsegurarCostos())) return 'No se pudo cargar Costos (período, tarifas y rutas)';
    await cstBudCargarDatos(); await cstGbCargarDatos(); await pppCargarPrecios(); if (typeof ppvCargar === 'function') await ppvCargar();
  } catch (e) { return e.message || 'Error al cargar Costos'; }
  return '';
}

// Presupuesto de un año (enero a diciembre) con las cifras de hoy. Devuelve { meses, valores, ventas, periodo } o { error }
function pppCalcularAnio(anio) {
  const ini = _cstBudInicio, pr = _cstRbPrecio;
  _cstBudInicio = anio + '-01'; _cstRbPrecio = 'actual';
  try {
    const r = cstRbCalcular();
    if (!r) return { error: 'Costos no tiene un período con nómina y tarifas: elige uno en Costo laboral.' };
    const com = cstComCalcular();
    const valores = {}, ventas = [];
    r.meses.forEach((ym, i) => {
      let un = 0;
      _cstRutProd.forEach(p => {
        const u = _cstBudUn(p.id, ym);
        if (u > 0) { un += u; ventas.push({ ym, producto_id: p.id, codigo: p.codigo || '', nombre: p.nombre || '', unidades: u }); }
      });
      valores[ym] = pppConceptosMes(r.cols[i], un, com.costoMes[i]);
      try { valores[ym].depreciacion = typeof cstActDepPorDepto === 'function' ? Object.values(cstActDepPorDepto(ym) || {}).reduce((a, x) => a + (Number(x) || 0), 0) : 0; }
      catch (e) { valores[ym].depreciacion = 0; }
    });
    return { meses: r.meses, valores, ventas, periodo: r.per && typeof _cstPerTxt === 'function' ? _cstPerTxt(r.per) : '' };
  } finally { _cstBudInicio = ini; _cstRbPrecio = pr; }
}

async function _pppInsertarLotes(tabla, filas) {
  for (let i = 0; i < filas.length; i += 400) await pmDB.insert(tabla, filas.slice(i, i + 400), false);
}

// Guarda la corrida de una versión. Los meses anteriores a «rige desde» se copian (congelados) de la corrida de la versión
// anterior; los demás se calculan con las cifras de hoy. Si algo falla a medias, se borra la corrida incompleta.
async function pppGenerarCorrida(rev) {
  if (_pppSinCorrida) return { error: 'Falta correr sql_presupuesto_corridas.sql en Supabase' };
  if (_pppSinProd) return { error: 'Falta correr sql_presupuesto_produccion.sql en Supabase' };
  if (_pppCorridas.some(c => c.revision_id === rev.id)) return { error: 'Esa versión ya tiene su corrida: es una foto y no se rehace' };
  const e0 = await pppAsegurarCostos();
  if (e0) return { error: e0 };
  const calc = pppCalcularAnio(rev.anio);
  if (calc.error) return calc;
  const prevRev = _pppRev.filter(r => Number(r.anio) === Number(rev.anio) && !r.anulada && r.version < rev.version && _pppCorridas.some(c => c.revision_id === r.id))
    .sort((a, b) => b.version - a.version)[0];
  const prevCor = prevRev ? _pppCorridas.find(c => c.revision_id === prevRev.id) : null;
  const rigeYm = String(rev.rige_desde).slice(0, 7);
  let congelar = [];
  if (prevCor && rev.tipo === 'revision') {
    try {
      const f = await pmDB.get('pres_corrida_mes', { corrida_id: prevCor.id }, 'mes&concepto=eq.unidades&limit=100');
      congelar = pppMesesCongelar((f || []).map(x => String(x.mes).slice(0, 7)), rigeYm);
    } catch (e) { return { error: 'No se pudo leer la corrida anterior: ' + e.message }; }
  }
  const calcular = calc.meses.filter(ym => !congelar.includes(ym));
  // Producción y compras de los meses que se calculan (entrega 3). En una review, el inventario con que arranca el primer mes
  // calculado es el inventario final del último mes congelado de la versión anterior.
  const e1 = await pprAsegurar();
  if (e1) return { error: e1 };
  let semilla = null;
  if (calcular.length && congelar.length && prevCor) {
    const ymPrev = pppSumarMes(calcular[0], -1);
    if (congelar.includes(ymPrev)) {
      try { semilla = await pprSemillaDe(prevCor.id, ymPrev); }
      catch (e) { return { error: 'No se pudo leer la producción de la corrida anterior: ' + e.message }; }
    }
  }
  const pr = pprCalcular(rev.anio, calcular, semilla);
  if (pr.error) return pr;
  calcular.forEach(ym => Object.assign(calc.valores[ym], pr.valores[ym]));
  // Descuentos comerciales: las ventas quedan a precio full y el ajuste resta en la utilidad
  let desc;
  try { desc = await pppCargarDescuentos(); }
  catch (e) { return { error: 'No se pudieron calcular los descuentos comerciales: ' + e.message }; }
  calcular.forEach(ym => {
    const v = calc.valores[ym], d = desc[ym] || 0;
    v.descuentos = d; v.utilidad -= d; v.utilidad_mat -= d + (Number(v.empaque) || 0);
  });
  // Flujo de caja (entrega 4): los meses anteriores (congelados) aportan sus ingresos y compras para los desfases y su saldo de caja
  let hist = {}, cajaPrev = null;
  if (calcular.length && congelar.length && prevCor) {
    try {
      const fm = (await pmDB.get('pres_corrida_mes', { corrida_id: prevCor.id }, 'mes,concepto,monto&limit=3000')) || [];
      const ymPrev = pppSumarMes(calcular[0], -1);
      fm.forEach(x => {
        const ym = String(x.mes).slice(0, 7);
        if ((x.concepto === 'ingresos' || x.concepto === 'descuentos' || x.concepto === 'compras_mp' || x.concepto === 'empaque') && congelar.includes(ym)) { hist[ym] = hist[ym] || {}; hist[ym][x.concepto] = Number(x.monto) || 0; }
        if (x.concepto === 'cf_caja_fin' && ym === ymPrev) cajaPrev = Number(x.monto) || 0;
      });
    } catch (e) { return { error: 'No se pudo leer la caja de la corrida anterior: ' + e.message }; }
  }
  const cfl = ppcFlujo(calcular, calc.valores, hist, ppcPoliticas(_pppPol), cajaPrev, pppSumarMes);
  calcular.forEach(ym => Object.assign(calc.valores[ym], cfl[ym]));
  let cabId = null;
  try {
    const cab = await pmDB.insert('pres_corrida', { revision_id: rev.id, anio: rev.anio, version: rev.version, periodo: calc.periodo || null, meses_congelados: congelar.length });
    const fila = Array.isArray(cab) ? cab[0] : cab;
    cabId = fila && fila.id;
    if (!cabId) throw new Error('No se pudo crear la corrida');
    if (congelar.length) await pmDB.rpc('pres_corrida_congelar', { p_origen: prevCor.id, p_destino: cabId, p_meses: congelar.map(pppFechaMes) });
    await _pppInsertarLotes('pres_corrida_mes', pppFilasMes(cabId, calcular, calc.valores));
    await _pppInsertarLotes('pres_corrida_venta', calc.ventas.filter(v => !congelar.includes(v.ym)).map(v => ({
      corrida_id: cabId, mes: pppFechaMes(v.ym), producto_id: v.producto_id, codigo: v.codigo, nombre: v.nombre, unidades: v.unidades, congelado: false })));
    await _pppInsertarLotes('pres_corrida_prod', pprFilasProd(cabId, pr.R, pr.prods, calcular, pr.semilla, pppFechaMes));
    await _pppInsertarLotes('pres_corrida_mat', pprFilasMat(cabId, pr.compras, pppFechaMes));
    await _pppInsertarLotes('pres_corrida_emp', pprFilasEmp(cabId, pr.emp, pppFechaMes));
    return { ok: true, avisos: pr.avisos, congelados: congelar.length, calculados: calcular.length, sinPrevia: rev.tipo === 'revision' && !prevCor };
  } catch (e) {
    if (cabId) { try { await pmDB.hardDelete('pres_corrida', cabId); } catch (e2) { console.warn('[ppp] limpiar corrida incompleta', e2.message); } }
    return { error: e.message };
  }
}

function _pppIngs() {
  const o = (typeof G !== 'undefined' && G && G.ingredientes) ? G.ingredientes : {};
  return Object.keys(o).sort((a, b) => a.localeCompare(b, 'es')).map(n => ({ nombre: n, price: Number(o[n].price) || 0, qty: Number(o[n].qty) || 0 }));
}

// ═══════════════════════════════════════════════════════════
// PANTALLA
// ═══════════════════════════════════════════════════════════

async function pppInit() {
  const el = document.getElementById('ppp-main');
  if (!el) return;
  el.innerHTML = '<div class="card" style="color:var(--cream2)">Cargando…</div>';
  await pppCargarTodo();
  pppRender();
}

function pppSetTab(t) { _pppTab = t; _pppNuevaRev = false; pppRender(); }
function pppSetAnio(v) { const a = parseInt(v, 10); if (a >= 2000 && a <= 2100) { _pppAnio = a; pppRender(); } }
function pppSetTri(t) { _pppTri = t; pppRender(); }

function pppRender() {
  const el = document.getElementById('ppp-main');
  if (!el) return;
  if (_pppSinTabla) {
    el.innerHTML = `<div class="card" style="border-color:var(--amber,#B45309)"><div style="font-weight:600">Falta crear las tablas</div>
      <div style="font-size:12px;margin-top:4px">Corre <code>sql_presupuesto_parametros.sql</code> en Supabase (SQL Editor) y vuelve a abrir esta pantalla.</div></div>`;
    return;
  }
  const tab = (k, t) => `<button class="btn btn-sm ${_pppTab === k ? 'btn-gold' : 'btn-out'}" onclick="pppSetTab('${k}')">${t}</button>`;
  const anio = `<label style="font-size:12px">Año <input type="number" value="${_pppAnio}" min="2000" max="2100" style="width:80px;${_PPP_INP}" onchange="pppSetAnio(this.value)"></label>`;
  const cuerpo = _pppTab === 'rev' ? _pppHtmlRev() : _pppTab === 'cmp' ? _pppHtmlCmp() : _pppTab === 'prod' ? _pppHtmlProd() : _pppTab === 'caja' ? _pppHtmlCaja() : _pppTab === 'pre' ? _pppHtmlPre() : _pppHtmlPol();
  el.innerHTML = `<div class="card" style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
      ${tab('rev', '📅 Budget review')} ${tab('cmp', '⚖ Comparar versiones')} ${tab('prod', '🏭 Producción y compras')} ${tab('caja', '💵 Flujo de caja')} ${tab('pre', '🌾 Precios por trimestre')} ${tab('pol', '📐 Políticas')}
      <span style="flex:1"></span>${_pppTab === 'pol' ? '' : anio}
    </div>${cuerpo}`;
}

// ── 1. Budget review ─────────────────────────────────────────
function _pppFecha(f) { const [y, m, d] = String(f).slice(0, 10).split('-'); return d + '/' + m + '/' + y; }
function _pppMesTxt(f) { const [y, m] = String(f).slice(0, 7).split('-'); return PPP_MESES[Number(m) - 1] + ' ' + y; }

function _pppHtmlRev() {
  const hoy = pmHoy();
  const revs = _pppRev.filter(r => Number(r.anio) === _pppAnio);
  const vig = revs.filter(r => !r.anulada).sort((a, b) => b.version - a.version)[0];
  const prx = pppProxima(_pppProg, hoy);
  const stat = (t, v, s) => `<div class="stat"><div class="stat-lbl">${t}</div><div class="stat-val" style="font-size:17px">${v}</div>${s ? `<div class="stat-sub">${s}</div>` : ''}</div>`;
  const stats = `<div class="stats" style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:10px">` +
    stat('Versión vigente ' + _pppAnio, vig ? 'V' + vig.version : '—', vig ? (vig.tipo === 'original' ? 'presupuesto original' : 'revisión del ' + _pppFecha(vig.fecha)) : 'sin registrar') +
    stat('Reviews registradas', String(revs.filter(r => !r.anulada && r.tipo === 'revision').length), 'en ' + _pppAnio) +
    stat('Próxima review', prx ? _pppFecha(prx.fila.fecha) : '—', prx ? (prx.dias === 0 ? 'hoy' : 'en ' + prx.dias + ' día' + (prx.dias === 1 ? '' : 's')) : 'ninguna programada') + `</div>`;

  const hist = revs.length ? revs.map(r => {
    const tag = r.tipo === 'original' ? 'Original' : 'Revisión';
    return `<div class="item-row" style="align-items:flex-start;${r.anulada ? 'opacity:.55' : ''}">
      <div style="width:42px;font-weight:700">V${r.version}</div>
      <div style="flex:1;min-width:0">
        <div style="font-weight:600">${tag} · ${_pppFecha(r.fecha)} · rige desde ${_pppMesTxt(r.rige_desde)} ${r.anulada ? '<span style="color:#B91C1C;font-size:11px">ANULADA</span>' : r.estado === 'aprobada' ? '<span style="color:var(--green,#22A06B);font-size:11px">✅ APROBADA · congelada' + (r.aprobada_en ? ' el ' + _pppFecha(String(r.aprobada_en).slice(0, 10)) : '') + '</span>' : r.estado === 'reemplazada' ? '<span style="font-size:11px;opacity:.7">Reemplazada por una versión posterior</span>' : '<span style="color:#B45309;font-size:11px">Borrador (sin aprobar)</span>'}</div>
        <div style="font-size:11px;color:var(--cream2)">${(r.componentes || []).length ? pmEsc((r.componentes || []).join(' · ')) : 'Presupuesto completo'}</div>
        ${r.nota ? `<div style="font-size:12px;margin-top:2px">${pmEsc(r.nota)}</div>` : ''}
        ${r.anulada && r.motivo_anulacion ? `<div style="font-size:11px;color:#B91C1C">Motivo: ${pmEsc(r.motivo_anulacion)}</div>` : ''}
        ${_pppEstadoCorrida(r)}
      </div>
      ${r.anulada || _pppSinCorrida || _pppCorridas.some(c => c.revision_id === r.id) ? '' : `<button class="btn btn-gold btn-sm" ${_pppGenerando ? 'disabled' : ''} onclick="pppGuardarCorridaDe('${r.id}')">Guardar corrida</button>`}
      ${r.anulada || r.estado !== 'borrador' || _pppSinCorrida || !_pppCorridas.some(c => c.revision_id === r.id) ? '' : `<button class="btn btn-gold btn-sm" ${_pppGenerando ? 'disabled' : ''} onclick="pppAprobarRev('${r.id}')">✅ Aprobar</button>`}
      ${r.anulada || r.estado === 'aprobada' ? '' : `<button class="btn btn-out btn-sm" onclick="pppAnularRev('${r.id}')">Anular</button>`}
    </div>`;
  }).join('') : `<div style="color:var(--cream2);font-size:12px;padding:8px">Todavía no hay versiones de ${_pppAnio}. Registra el presupuesto original (V1) cuando quede listo.</div>`;

  const sigV = pppSiguienteVersion(_pppRev, _pppAnio);
  const orig = sigV === 1;
  let mesIni = orig ? _pppAnio + '-01' : (hoy.slice(0, 4) === String(_pppAnio) ? hoy.slice(0, 7) : _pppAnio + '-01');
  const minRige = orig ? null : pppMinRige(_pppCerr, _pppAnio);   // los meses cerrados no se revisan
  if (minRige && mesIni < minRige) mesIni = minRige;
  const form = _pppNuevaRev ? `<div class="card" style="border-color:var(--gold)">
      <div style="font-weight:600;margin-bottom:6px">${orig ? 'Registrar presupuesto original (V1)' : 'Registrar budget review (V' + sigV + ')'}</div>
      <div style="font-size:11px;color:var(--cream2);margin-bottom:6px">La decisión es gerencial y el sistema no valida cifras. Al guardar se toma la corrida (foto) del presupuesto: los meses antes de «rige desde» quedan congelados con lo de la versión anterior y los demás se calculan con las cifras de hoy.${minRige ? ' Meses cerrados hasta ' + pppSumarMes(minRige, -1) + ': no se pueden revisar.' : ''}</div>
      <div style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:8px">${PPP_COMPONENTES.map((c, i) => `<label style="font-size:12px"><input type="checkbox" id="ppp-c-${i}" ${orig ? 'checked' : ''}> ${pmEsc(c)}</label>`).join('')}</div>
      <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-bottom:8px">
        <label style="font-size:12px">Fecha <input type="date" id="ppp-r-fecha" value="${hoy}" style="${_PPP_INP}"></label>
        <label style="font-size:12px">Rige desde <input type="month" id="ppp-r-rige" value="${mesIni}" ${minRige ? `min="${minRige}"` : ''} style="${_PPP_INP}"></label>
        <input type="text" id="ppp-r-nota" placeholder="Nota (motivo de la revisión)" style="flex:1;min-width:200px;${_PPP_INP}">
      </div>
      <button class="btn btn-gold btn-sm" onclick="pppGuardarRev()">Guardar V${sigV}</button>
      <button class="btn btn-out btn-sm" onclick="_pppNuevaRev=false;pppRender()">Cancelar</button>
    </div>` : '';

  const prog = _pppProg.filter(p => Number(p.anio) === _pppAnio);
  const progHtml = prog.length ? prog.map(p => `<div class="item-row" style="${p.hecha ? 'opacity:.55' : ''}">
      <div style="width:90px;font-weight:600">${_pppFecha(p.fecha)}</div>
      <div style="flex:1;min-width:0"><span style="font-size:12px">${pmEsc(p.tipo)}</span> ${p.nota ? '· <span style="font-size:12px">' + pmEsc(p.nota) + '</span>' : ''}</div>
      ${p.hecha ? '<span style="font-size:11px;color:var(--cream2)">hecha</span>' : `<button class="btn btn-out btn-sm" onclick="pppProgHecha('${p.id}')">Marcar hecha</button>`}
      <button class="btn btn-out btn-sm" onclick="pppProgQuitar('${p.id}')">Quitar</button>
    </div>`).join('') : `<div style="color:var(--cream2);font-size:12px;padding:8px">No hay reviews programadas para ${_pppAnio}.</div>`;

  return stats + `<div class="card">
      <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px"><div style="font-weight:600;flex:1">Versiones del presupuesto ${_pppAnio}</div>
        ${_pppNuevaRev ? '' : `<button class="btn btn-gold btn-sm" onclick="_pppNuevaRev=true;pppRender()">${orig ? '+ Registrar original (V1)' : '+ Registrar budget review'}</button>`}</div>
      ${hist}</div>${form}
    <div class="card">
      <div style="font-weight:600;margin-bottom:6px">Calendario de reviews ${_pppAnio}</div>${progHtml}
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:8px">
        <input type="date" id="ppp-p-fecha" style="${_PPP_INP}">
        <select id="ppp-p-tipo" style="${_PPP_INP}"><option value="semestral">semestral</option><option value="trimestral">trimestral</option><option value="otra">otra</option></select>
        <input type="text" id="ppp-p-nota" placeholder="Nota" style="flex:1;min-width:160px;${_PPP_INP}">
        <button class="btn btn-out btn-sm" onclick="pppProgAgregar()">+ Programar</button>
      </div></div>`;
}

async function pppGuardarRev() {
  const fecha = (document.getElementById('ppp-r-fecha') || {}).value;
  const rige = (document.getElementById('ppp-r-rige') || {}).value;
  const nota = ((document.getElementById('ppp-r-nota') || {}).value || '').trim();
  if (!fecha || !/^\d{4}-\d{2}$/.test(rige || '')) { pmToast('Indica la fecha y el mes desde el que rige', 'err'); return; }
  const comps = PPP_COMPONENTES.filter((c, i) => (document.getElementById('ppp-c-' + i) || {}).checked);
  if (!comps.length) { pmToast('Marca al menos un componente revisado', 'err'); return; }
  if (_pppGenerando) return;
  const ver = pppSiguienteVersion(_pppRev, _pppAnio);
  if (ver > 1) {
    const min = pppMinRige(await pppCerrados(), _pppAnio);
    if (min && rige < min) { pmToast('Los meses cerrados no se revisan: esta review puede regir desde ' + min + ' en adelante', 'err'); return; }
  }
  _pppGenerando = true;
  try {
    const ins = await pmDB.insert('pres_revision', { anio: _pppAnio, version: ver, tipo: ver === 1 ? 'original' : 'revision', componentes: comps, rige_desde: rige + '-01', fecha, nota: nota || null });
    _pppNuevaRev = false;
    await pppCargarTodo();
    const rev = _pppRev.find(r => Number(r.anio) === _pppAnio && Number(r.version) === ver) || (Array.isArray(ins) ? ins[0] : ins);
    pmToast('V' + ver + ' registrada. Tomando la corrida del presupuesto…');
    pppRender();
    const r = await pppGenerarCorrida(rev);
    pppAvisoCorrida(ver, r);
  } catch (e) { pmToast('No se pudo guardar: ' + e.message, 'err'); }
  finally { _pppGenerando = false; await pppCargarTodo(); pppRender(); }
}

function pppAvisoCorrida(ver, r) {
  if (r && r.ok) pmToast('V' + ver + ' guardada con su corrida ✓ (' + r.calculados + ' mes' + (r.calculados === 1 ? '' : 'es') + ' calculados' + (r.congelados ? ', ' + r.congelados + ' congelados' : '') + ')' + (r.sinPrevia ? '. No había corrida de la versión anterior: los meses previos salieron con las cifras de hoy' : '') + (r.avisos && r.avisos.length ? '. Ojo: ' + r.avisos.join('; ') : ''), 'ok', 9000);
  else pmToast('V' + ver + ' quedó registrada, pero sin corrida: ' + ((r && r.error) || 'error desconocido') + '. Puedes guardarla luego con «Guardar corrida».', 'err', 8000);
}

// Corrida de una versión ya registrada que quedó sin ella
async function pppGuardarCorridaDe(id) {
  const rev = _pppRev.find(x => x.id === id);
  if (!rev || _pppGenerando) return;
  _pppGenerando = true; pppRender();
  try { pppAvisoCorrida(rev.version, await pppGenerarCorrida(rev)); }
  catch (e) { pmToast('No se pudo guardar la corrida: ' + e.message, 'err'); }
  finally { _pppGenerando = false; await pppCargarTodo(); pppRender(); }
}

function _pppEstadoCorrida(r) {
  if (_pppSinCorrida) return '';
  const c = _pppCorridas.find(x => x.revision_id === r.id);
  if (c) return `<div style="font-size:11px;color:var(--green,#22A06B)">✓ Corrida guardada${Number(c.meses_congelados) ? ' · ' + c.meses_congelados + ' mes' + (Number(c.meses_congelados) === 1 ? '' : 'es') + ' congelado' + (Number(c.meses_congelados) === 1 ? '' : 's') : ''}${c.periodo ? ' · ' + pmEsc(c.periodo) : ''}</div>`;
  return r.anulada ? '' : '<div style="font-size:11px;color:#B45309">Sin corrida guardada</div>';
}

// Aprobar una versión: congela la foto (ya inmutable), guarda el costo estándar por producto y las cifras de entrada
// (período de Costos, nómina por modalidad, reparto, factores de distribución, precios por trimestre). El presupuesto de ventas y de gastos
// del año queda bloqueado en la base hasta que se registre una budget review. Solo la última versión vigente del año se aprueba.
async function pppAprobarRev(id) {
  const rev = _pppRev.find(x => x.id === id), cor = rev && _pppCorridas.find(c => c.revision_id === id);
  if (!rev || !cor || _pppGenerando) return;
  if (rev.anulada || rev.estado !== 'borrador') { pmToast('Esa versión no se puede aprobar', 'err'); return; }
  const ult = _pppRev.filter(r => Number(r.anio) === Number(rev.anio) && !r.anulada).reduce((m, r) => Math.max(m, Number(r.version) || 0), 0);
  if (Number(rev.version) !== ult) { pmToast('Solo se aprueba la última versión vigente del año (V' + ult + ')', 'err'); return; }
  _pppGenerando = true; pppRender();
  try {
    const e0 = await pppAsegurarCostos(); if (e0) throw new Error(e0);
    const per = typeof _cstPerActual === 'function' ? _cstPerActual() : null;
    if (!per) throw new Error('Costos no tiene un período elegido');
    if (!String(cor.periodo || '').startsWith(per.codigo + ' · v' + per.version)) throw new Error('La corrida se hizo con el período «' + cor.periodo + '» y en Costos está elegido «' + _cstPerTxt(per) + '». Elige el mismo período, o registra una budget review con el período correcto.');
    if (per.estado !== 'aprobado') throw new Error('El período de Costos «' + _cstPerTxt(per) + '» está en ' + per.estado + ': apruébalo primero (nómina, estándares y factores deben estar aprobados).');
    const un = cstUnCalcular(); if (!un) throw new Error('No se pudo calcular el costo estándar');
    const incompletos = un.filas.filter(f => f.un > 0 && f.fabrica === null);
    if (incompletos.length && !confirm('Hay ' + incompletos.length + ' producto(s) con presupuesto de ventas y sin costo estándar completo (' + incompletos.slice(0, 5).map(f => f.p.codigo).join(', ') + '…).\n¿Aprobar de todos modos?')) throw new Error('Aprobación cancelada');
    const nota = prompt('Nota de la aprobación (opcional):', '') || null;
    const [cols, rep] = await Promise.all([pmDB.get('cost_colaboradores'), pmDB.get('cost_colab_depto')]);
    const nomina = (cols || []).filter(c => c.activo !== false).map(c => { let costo = null, tarifa = null; try { costo = cstCostoMesPorTrat(c); tarifa = cstEsContratada(c) ? cstTarifaHora(costo) : null; } catch (e) { /* ok */ }
      return { codigo: c.codigo, nombre: c.nombre, modalidad: c.nomina_contratada ? 'contratada' : 'propia', costo_mes: costo, tarifa_hora: tarifa, reparto: (rep || []).filter(r => r.colaborador_id === c.id).map(r => ({ depto_id: r.depto_id, pct: r.pct_tiempo !== undefined ? r.pct_tiempo : r.pct })) }; });
    const precios = {};
    const pres = (await pmDB.get('pres_precio_mp', {}, '*&anio=eq.' + rev.anio + '&limit=5000')) || [];
    pres.forEach(x => { precios['T' + x.trimestre] = (precios['T' + x.trimestre] || 0) + 1; });
    await pmDB.insert('pres_corrida_insumo', { corrida_id: cor.id, periodo_costos: _cstPerTxt(per), estado_periodo: per.estado, nomina, factores: { tasa_gasto_kg: un.tasaKg, kg_normales: un.kgNormales, gasto_total: un.gastoTotal, origen: un.origen }, precios: { precios_por_trimestre: precios } }, false);
    const filas = un.filas.map(f => ({ corrida_id: cor.id, producto_id: f.p.id, codigo: f.p.codigo || '', nombre: f.p.nombre || '', kg_pieza: f.kgPz, materiales: f.mat, empaque: f.emp, mod: f.mod, cif_fija: f.fija, cif_var: f.vari, gastos_periodo: f.gastos, fabrica: f.fabrica, total: f.total, unidades_anio: f.un }));
    await _pppInsertarLotes('pres_corrida_std', filas);
    const prev = _pppRev.find(r => Number(r.anio) === Number(rev.anio) && r.estado === 'aprobada' && !r.anulada);
    if (prev) await pmDB.update('pres_revision', prev.id, { estado: 'reemplazada' });
    await pmDB.update('pres_revision', rev.id, { estado: 'aprobada', aprobada_en: new Date().toISOString(), aprobada_nota: nota, periodo_costos: _cstPerTxt(per) });
    pmToast('V' + rev.version + ' aprobada ✓ Presupuesto ' + rev.anio + ' congelado (' + filas.length + ' costos estándar guardados)');
  } catch (e) { pmToast('No se aprobó: ' + e.message, 'err', 9000); }
  finally { _pppGenerando = false; await pppCargarTodo(); pppRender(); }
}

async function pppAnularRev(id) {
  const r = _pppRev.find(x => x.id === id);
  if (!r) return;
  if (r.estado === 'aprobada') { pmToast('V' + r.version + ' está aprobada y congelada: para cambiarla registra una budget review (nueva versión)', 'err', 7000); return; }
  const motivo = prompt('Anular la V' + r.version + ' de ' + r.anio + '. No se borra: conserva su número. Escribe el motivo:');
  if (!motivo || !motivo.trim()) return;
  try { await pmDB.update('pres_revision', id, { anulada: true, motivo_anulacion: motivo.trim() }); pmToast('Versión anulada'); await pppCargarTodo(); pppRender(); }
  catch (e) { pmToast('No se pudo anular: ' + e.message, 'err'); }
}

async function pppProgAgregar() {
  const fecha = (document.getElementById('ppp-p-fecha') || {}).value;
  if (!fecha) { pmToast('Indica la fecha de la review', 'err'); return; }
  const tipo = (document.getElementById('ppp-p-tipo') || {}).value || 'semestral';
  const nota = ((document.getElementById('ppp-p-nota') || {}).value || '').trim();
  try { await pmDB.insert('pres_review_prog', { anio: Number(fecha.slice(0, 4)), fecha, tipo, nota: nota || null }); pmToast('Review programada ✓'); await pppCargarTodo(); pppRender(); }
  catch (e) { pmToast('No se pudo guardar: ' + e.message, 'err'); }
}
async function pppProgHecha(id) {
  try { await pmDB.update('pres_review_prog', id, { hecha: true }); await pppCargarTodo(); pppRender(); }
  catch (e) { pmToast('No se pudo actualizar: ' + e.message, 'err'); }
}
async function pppProgQuitar(id) {
  if (!confirm('¿Quitar esta review del calendario?')) return;
  try { await pmDB.hardDelete('pres_review_prog', id); await pppCargarTodo(); pppRender(); }
  catch (e) { pmToast('No se pudo quitar: ' + e.message, 'err'); }
}


// ── Comparar versiones ───────────────────────────────────────
function _pppCorridasDelAnio() {
  const vivas = new Set(_pppRev.filter(r => !r.anulada).map(r => r.id));
  return _pppCorridas.filter(c => Number(c.anio) === _pppAnio && vivas.has(c.revision_id)).sort((a, b) => a.version - b.version);
}

async function pppCmpCargar(ids) {
  if (_pppCmp.cargando) return;
  _pppCmp.cargando = true;
  try {
    for (const id of ids) {
      try { _pppCmp.datos[id] = (await pmDB.get('pres_corrida_mes', { corrida_id: id }, '*&limit=2000')) || []; }
      catch (e) { console.warn('[ppp] corrida', e.message); _pppCmp.datos[id] = []; }
    }
  } finally { _pppCmp.cargando = false; }
  if (_pppTab === 'cmp') pppRender();
}

function pppCmpSet(k, v) { _pppCmp[k] = v; pppRender(); }

function _pppHtmlCmp() {
  if (_pppSinCorrida) return `<div class="card" style="border-color:var(--amber,#B45309)"><div style="font-weight:600">Falta crear las tablas de las corridas</div>
      <div style="font-size:12px;margin-top:4px">Corre <code>sql_presupuesto_corridas.sql</code> en Supabase y vuelve a abrir esta pantalla.</div></div>`;
  const cors = _pppCorridasDelAnio();
  if (!cors.length) return `<div class="card" style="color:var(--cream2);font-size:13px">Todavía no hay corridas guardadas de ${_pppAnio}. Se guardan al registrar cada versión en «Budget review».</div>`;
  if (!cors.some(c => c.id === _pppCmp.a)) _pppCmp.a = cors[0].id;
  if (!cors.some(c => c.id === _pppCmp.b)) _pppCmp.b = cors[cors.length - 1].id;
  const faltan = [_pppCmp.a, _pppCmp.b].filter((id, i, a) => a.indexOf(id) === i && !_pppCmp.datos[id]);
  if (faltan.length) { pppCmpCargar(faltan); return '<div class="card" style="color:var(--cream2)">Cargando corridas…</div>'; }
  const ca = cors.find(c => c.id === _pppCmp.a), cb = cors.find(c => c.id === _pppCmp.b);
  const fa = _pppCmp.datos[ca.id], fb = _pppCmp.datos[cb.id];
  const ta = pppTotales(fa), tb = pppTotales(fb);
  const opt = (sel) => cors.map(c => `<option value="${c.id}" ${c.id === sel ? 'selected' : ''}>V${c.version}${c.version === 1 ? ' · original' : ''} · ${_pppFecha(String(c.created_at).slice(0, 10))}</option>`).join('');
  const th = 'padding:6px 8px;font-size:11px;text-align:right;white-space:nowrap';
  const td = 'padding:4px 8px;text-align:right;font-size:12px;border-bottom:1px solid #E2E8F0';
  const col = d => (Math.abs(d) < 0.5 ? '' : d > 0 ? 'color:#15803D' : 'color:#B91C1C');
  const filas = PPP_CONCEPTOS.map(c => {
    const x = pppDif(ta[c.k], tb[c.k]);
    const sel = _pppCmp.conc === c.k;
    return `<tr style="cursor:pointer;${c.sub ? 'font-weight:700;' : ''}${sel ? 'background:rgba(184,134,11,.12)' : ''}" onclick="pppCmpSet('conc','${c.k}')">
      <td style="${td};text-align:left">${pmEsc(c.t)}</td><td style="${td}">${_pppFmt(ta[c.k], c.f)}</td><td style="${td}">${_pppFmt(tb[c.k], c.f)}</td>
      <td style="${td};${col(x.d)}">${Math.abs(x.d) < 0.5 ? '—' : (x.d > 0 ? '+' : '') + _pppFmt(x.d, c.f)}</td>
      <td style="${td};${col(x.d)}">${x.pct === null || Math.abs(x.d) < 0.5 ? '—' : (x.pct > 0 ? '+' : '') + x.pct.toFixed(1) + ' %'}</td></tr>`;
  }).join('');
  const conc = PPP_CONCEPTOS.find(c => c.k === _pppCmp.conc) || PPP_CONCEPTOS[0];
  const ma = pppPorMes(fa, conc.k), mb = pppPorMes(fb, conc.k);
  const meses = Array.from({ length: 12 }, (_, i) => _pppAnio + '-' + String(i + 1).padStart(2, '0'));
  const filasMes = meses.map(ym => {
    const a = ma[ym], b = mb[ym];
    const dif = a && b ? b.monto - a.monto : null;
    return `<tr><td style="${td};text-align:left">${_pppMesTxt(ym)}</td><td style="${td}">${a ? _pppFmt(a.monto, conc.f) : '—'}</td><td style="${td}">${b ? _pppFmt(b.monto, conc.f) : '—'}</td>
      <td style="${td};${dif === null ? '' : col(dif)}">${dif === null || Math.abs(dif) < 0.5 ? '—' : (dif > 0 ? '+' : '') + _pppFmt(dif, conc.f)}</td>
      <td style="${td};text-align:left;font-size:11px;color:var(--cream2)">${b && b.congelado ? '🔒 congelado' : ''}</td></tr>`;
  }).join('');
  return `<div class="card"><div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-bottom:8px">
      <label style="font-size:12px">Versión A <select style="${_PPP_INP}" onchange="pppCmpSet('a',this.value)">${opt(ca.id)}</select></label>
      <label style="font-size:12px">contra versión B <select style="${_PPP_INP}" onchange="pppCmpSet('b',this.value)">${opt(cb.id)}</select></label></div>
      <div style="font-size:11px;color:var(--cream2);margin-bottom:6px">Totales del año ${_pppAnio} de cada corrida (foto del presupuesto al registrar la versión). Diferencia = B − A. Toca un renglón para ver el detalle mes a mes. Los materiales se muestran aparte: los costos y la utilidad del cuadro de resultados no los incluyen.</div>
      <div style="overflow-x:auto"><table style="border-collapse:collapse;width:100%"><thead><tr style="border-bottom:1px solid var(--bdr)">
        <th style="${th};text-align:left">Concepto</th><th style="${th}">V${ca.version}</th><th style="${th}">V${cb.version}</th><th style="${th}">Diferencia</th><th style="${th}">%</th></tr></thead><tbody>${filas}</tbody></table></div></div>
    <div class="card"><div style="font-weight:600;margin-bottom:6px">${pmEsc(conc.t)} · mes a mes</div>
      <div style="overflow-x:auto"><table style="border-collapse:collapse;width:100%;max-width:640px"><thead><tr style="border-bottom:1px solid var(--bdr)">
        <th style="${th};text-align:left">Mes</th><th style="${th}">V${ca.version}</th><th style="${th}">V${cb.version}</th><th style="${th}">Diferencia</th><th style="${th};text-align:left"></th></tr></thead><tbody>${filasMes}</tbody></table></div></div>`;
}

// ── 2. Precios por trimestre ─────────────────────────────────
// ── Candado del estándar por trimestre (regla de Victor, 16 dic 2026) ───────────────────────────
// El estándar no cambia con efecto retroactivo: los precios de un trimestre solo se modifican en el MES CABECERA del trimestre
// (ene, abr, jul, oct) y estando en ese mes calendario, con motivo (business review). Un trimestre aún SIN precios se puede
// fijar por primera vez mientras no haya empezado. Fuera de eso, no. Los cambios reales de precio se ven como variación en las compras.
// Devuelve '' si se puede, o el motivo del bloqueo. Puro.
// meses: parámetro del sistema con los meses en que hay budget review (por defecto 1, 4, 7, 10 = cabecera de cada trimestre).
function pppTriBloqueo(anio, tri, hoyYm, tienePrecios, meses) {
  const cab = anio + '-' + String(tri * 3 - 2).padStart(2, '0'), mes = String(hoyYm).slice(0, 7);
  const ok = (Array.isArray(meses) && meses.length ? meses : [1, 4, 7, 10]).map(Number);
  if (mes === cab && ok.includes(tri * 3 - 2)) return '';
  if (!tienePrecios && cab > mes) return '';
  const nm = ['', 'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'][tri * 3 - 2];
  return 'El estándar de T' + tri + ' ' + anio + ' no se cambia con efecto retroactivo: solo se modifica en ' + nm + ' ' + anio + ' (mes cabecera del trimestre) y si ese mes es de budget review, mediante una budget review. Hoy es ' + mes + '. Las alzas reales de precio se ven como variación en las compras.';
}
function _pppBloqueo() {
  return pppTriBloqueo(_pppAnio, _pppTri, pmHoy(), _pppPrecios.some(r => Number(r.anio) === _pppAnio && Number(r.trimestre) === _pppTri), _pppMesesRev);
}
// Meses de budget review: parámetro del sistema (cont_config › std_meses_review), editable desde esta pantalla.
let _pppMesesRev = [1, 4, 7, 10];
async function _pppCargarMesesRev() {
  try { const r = ((await pmDB.get('cont_config')) || []).find(x => x.clave === 'std_meses_review'); if (r && r.valor) { const m = String(r.valor).split(',').map(x => parseInt(x, 10)).filter(x => x >= 1 && x <= 12); if (m.length) _pppMesesRev = [...new Set(m)].sort((a, b) => a - b); } }
  catch (e) { /* sin parámetro: se usan los de cabecera de trimestre */ }
}
async function pppGuardarMesesRev() {
  const el = document.getElementById('ppp-mesesrev'); if (!el) return;
  const m = [...new Set(String(el.value).split(/[ ,;]+/).map(x => parseInt(x, 10)).filter(x => x >= 1 && x <= 12))].sort((a, b) => a - b);
  if (!m.length) { pmToast('Escribe al menos un mes (1 a 12), separados por coma', 'err'); return; }
  const motivo = (prompt('Los meses de budget review son un parámetro del sistema. Nuevo valor: ' + m.join(', ') + '\nMotivo del cambio (obligatorio):') || '').trim();
  if (!motivo) { pmToast('Sin motivo no se cambia el parámetro', 'err'); return; }
  try {
    const ex = ((await pmDB.get('cont_config')) || []).find(x => x.clave === 'std_meses_review');
    if (ex) await pmDB.update('cont_config', ex.id, { valor: m.join(',') }); else await pmDB.insert('cont_config', { clave: 'std_meses_review', valor: m.join(',') }, false);
    await pmDB.insert('cont_config', { clave: 'bitacora_std_' + Date.now(), valor: JSON.stringify({ ts: new Date().toISOString(), parametro: 'std_meses_review', nuevo: m, motivo }) }, false);
    _pppMesesRev = m; pmToast('Meses de budget review: ' + m.join(', ') + ' ✓'); pppRender();
  } catch (e) { pmToast('No se guardó: ' + e.message, 'err'); }
}
// Deja constancia de la business review (quién, cuándo, por qué y qué cambió) en cont_config; no se borra.
async function _pppBitacora(motivo, cambios) {
  try { await pmDB.insert('cont_config', { clave: 'bitacora_std_' + Date.now(), valor: JSON.stringify({ ts: new Date().toISOString(), anio: _pppAnio, tri: _pppTri, motivo, cambios }) }, false); }
  catch (e) { console.warn('[bitácora std]', e.message); }
}
function _pppFilaPre(nombre, anio, tri) {
  return _pppPrecios.find(r => r.ingrediente === nombre && Number(r.anio) === anio && Number(r.trimestre) === tri) || null;
}

function _pppHtmlPre() {
  const ings = _pppIngs();
  const ant = pppTriAtras(_pppAnio, _pppTri, 1);
  const tabs = [1, 2, 3, 4].map(t => `<button class="btn btn-sm ${_pppTri === t ? 'btn-gold' : 'btn-out'}" onclick="pppSetTri(${t})">T${t}</button>`).join(' ');
  const th = 'padding:6px 8px;font-size:11px;text-align:right;white-space:nowrap';
  const filas = ings.map((g, i) => {
    const f = _pppFilaPre(g.nombre, _pppAnio, _pppTri);
    const fa = _pppFilaPre(g.nombre, ant.anio, ant.tri);
    const cpgMae = g.qty > 0 ? g.price / g.qty : 0;
    const cpgAnt = fa ? Number(fa.precio) / Number(fa.qty) : 0;
    const cpgAct = f ? Number(f.precio) / Number(f.qty) : 0;
    const dif = cpgAct > 0 && cpgAnt > 0 ? (cpgAct / cpgAnt - 1) * 100 : null;
    return `<tr><td style="${_PPP_CEL}">${pmEsc(g.nombre)}</td>
      <td style="${_PPP_CEL};text-align:right">${cpgMae > 0 ? cstMoney(cpgMae * 1000, 2) : '—'}</td>
      <td style="${_PPP_CEL};text-align:right">${cpgAnt > 0 ? cstMoney(cpgAnt * 1000, 2) : '—'}</td>
      <td style="${_PPP_CEL};text-align:right"><input type="number" step="any" min="0" id="ppp-pr-${i}" value="${f ? Number(f.precio) : ''}" style="width:100px;text-align:right;${_PPP_INP}"></td>
      <td style="${_PPP_CEL};text-align:right"><input type="number" step="any" min="0" id="ppp-qt-${i}" value="${f ? Number(f.qty) : ''}" placeholder="1000" style="width:80px;text-align:right;${_PPP_INP}"></td>
      <td style="${_PPP_CEL};text-align:right">${cpgAct > 0 ? cstMoney(cpgAct * 1000, 2) : '—'}</td>
      <td style="${_PPP_CEL};text-align:right">${dif === null ? '—' : (dif > 0 ? '+' : '') + dif.toFixed(1) + ' %'}</td></tr>`;
  }).join('');
  return `<div class="card">
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:6px"><div style="font-weight:600">Precios de compra · ${_pppAnio}</div> ${tabs}<span style="flex:1"></span>
        <button class="btn btn-out btn-sm" onclick="pppTraerMaestro()">⬇ Traer precios del maestro a T${_pppTri}</button>
        <button class="btn btn-out btn-sm" onclick="pppRellenar('anterior')">Rellenar vacíos con T${ant.tri} ${ant.anio}</button>
        <button class="btn btn-gold btn-sm" onclick="pppGuardarPrecios()">Guardar T${_pppTri}</button></div>
      <div style="font-size:12px;margin-bottom:8px;display:flex;gap:8px;align-items:center;flex-wrap:wrap">Meses de budget review (parámetro del sistema; cambiar estándares solo en el mes cabecera de trimestre que esté en esta lista): <input id="ppp-mesesrev" value="${_pppMesesRev.join(', ')}" style="width:110px;${_PPP_INP}"> <button class="btn btn-out btn-sm" onclick="pppGuardarMesesRev()">Guardar</button></div>
      ${_pppBloqueo() ? `<div style="font-size:12px;padding:8px 10px;margin-bottom:8px;border:1px solid var(--bdr);border-radius:8px">🔒 ${pmEsc(_pppBloqueo())}</div>` : ''}
      <div style="font-size:11px;color:var(--cream2);margin-bottom:8px">El precio del trimestre es el estándar (presupuesto y variaciones de compra) y solo cambia aquí; el maestro de ingredientes sigue siendo el precio vigente para lo demás. El precio se fija una vez por trimestre: «precio» es lo que cuestan «cantidad» gramos (como en el maestro de ingredientes). Compras de materiales valora cada mes con el precio de su trimestre; si no hay, usa el último trimestre fijado y, si no, el precio actual del maestro. Las columnas ₡/kg son solo de lectura.</div>
      <div style="overflow-x:auto"><table style="border-collapse:collapse;width:100%"><thead><tr style="border-bottom:1px solid var(--bdr)">
        <th style="${th};text-align:left">Materia prima</th><th style="${th}">₡/kg maestro</th><th style="${th}">₡/kg T${ant.tri} ${ant.anio}</th>
        <th style="${th}">Precio T${_pppTri}</th><th style="${th}">Cantidad (g)</th><th style="${th}">₡/kg T${_pppTri}</th><th style="${th}">Var. vs T${ant.tri}</th></tr></thead>
        <tbody>${filas || `<tr><td colspan="7" style="padding:14px;color:var(--cream2)">No hay ingredientes cargados.</td></tr>`}</tbody></table></div></div>`;
}

function pppRellenar(modo) {
  const ings = _pppIngs();
  const ant = pppTriAtras(_pppAnio, _pppTri, 1);
  ings.forEach((g, i) => {
    const pr = document.getElementById('ppp-pr-' + i), qt = document.getElementById('ppp-qt-' + i);
    if (!pr || !qt || pr.value !== '') return;
    if (modo === 'maestro' && g.price > 0 && g.qty > 0) { pr.value = g.price; qt.value = g.qty; }
    if (modo === 'anterior') { const fa = _pppFilaPre(g.nombre, ant.anio, ant.tri); if (fa) { pr.value = Number(fa.precio); qt.value = Number(fa.qty); } }
  });
}

// Acto voluntario: toma los precios que hay HOY en el maestro de ingredientes y los fija como estándar del trimestre
// elegido (año y trimestre en pantalla). Pide confirmación; si el trimestre ya tenía precios, los reemplaza.
async function pppTraerMaestro() {
  { const b = _pppBloqueo(); if (b) { pmToast(b, 'err', 9000); return; } }
  const lista = _pppIngs().filter(g => g.price > 0 && g.qty > 0);
  if (!lista.length) { pmToast('El maestro de ingredientes no tiene precios', 'err'); return; }
  const ya = lista.map(g => _pppFilaPre(g.nombre, _pppAnio, _pppTri)).filter(Boolean);
  const msg = 'Fijar el precio estándar de T' + _pppTri + ' ' + _pppAnio + ' con lo que hoy está en el maestro de ingredientes.\n\n' +
    lista.length + ' materias primas.' + (ya.length ? '\n' + ya.length + ' ya tienen precio en este trimestre y se reemplazan.' : '') +
    '\n\nA partir de aquí el precio del trimestre solo cambia desde esta pantalla.\n¿Confirmas?';
  if (!confirm(msg)) return;
  try {
    if (ya.length) await pmDB.hardDeleteMany('pres_precio_mp', ya.map(f => f.id));
    await pmDB.insert('pres_precio_mp', lista.map(g => ({ ingrediente: g.nombre, anio: _pppAnio, trimestre: _pppTri, precio: g.price, qty: g.qty })), false);
    pmToast('T' + _pppTri + ' ' + _pppAnio + ' fijado con ' + lista.length + ' precios del maestro ✓');
    await pppCargarTodo(); pppRender();
  } catch (e) { pmToast('No se pudo fijar el trimestre: ' + e.message, 'err'); await pppCargarTodo(); pppRender(); }
}

async function pppGuardarPrecios() {
  const ings = _pppIngs();
  let n = 0;
  const b = _pppBloqueo(); if (b) { pmToast(b, 'err', 9000); return; }
  const cambios = [];
  ings.forEach((g, i) => {
    const pr = parseFloat((document.getElementById('ppp-pr-' + i) || {}).value), ex = _pppFilaPre(g.nombre, _pppAnio, _pppTri);
    if (pr > 0 ? (!ex || Number(ex.precio) !== pr) : !!ex) cambios.push({ ing: g.nombre, antes: ex ? Number(ex.precio) : null, despues: pr > 0 ? pr : null });
  });
  let motivo = '';
  if (cambios.some(c => c.antes !== null)) {   // cambia un estándar ya fijado: es una budget review y lleva motivo
    motivo = (prompt('Cambio de estándar de T' + _pppTri + ' ' + _pppAnio + ' (' + cambios.filter(c => c.antes !== null).length + ' precio(s) ya fijados).\nMotivo de la budget review (obligatorio):') || '').trim();
    if (!motivo) { pmToast('Sin motivo no se cambia un estándar ya fijado', 'err'); return; }
  }
  try {
    for (let i = 0; i < ings.length; i++) {
      const pr = parseFloat((document.getElementById('ppp-pr-' + i) || {}).value);
      const qtRaw = parseFloat((document.getElementById('ppp-qt-' + i) || {}).value);
      const qt = qtRaw > 0 ? qtRaw : 1000;
      const ex = _pppFilaPre(ings[i].nombre, _pppAnio, _pppTri);
      if (pr > 0) {
        if (ex) { if (Number(ex.precio) !== pr || Number(ex.qty) !== qt) { await pmDB.update('pres_precio_mp', ex.id, { precio: pr, qty: qt }); n++; } }
        else { await pmDB.insert('pres_precio_mp', { ingrediente: ings[i].nombre, anio: _pppAnio, trimestre: _pppTri, precio: pr, qty: qt }); n++; }
      } else if (ex) { await pmDB.hardDelete('pres_precio_mp', ex.id); n++; }
    }
    if (n && cambios.length) await _pppBitacora(motivo || 'Fijación inicial del trimestre', cambios);
    pmToast(n ? 'Precios de T' + _pppTri + ' guardados (' + n + ' cambio' + (n === 1 ? '' : 's') + ') ✓' : 'No hay cambios');
    await pppCargarTodo(); pppRender();
  } catch (e) { pmToast('No se pudo guardar: ' + e.message, 'err'); }
}

// ── 3. Políticas ─────────────────────────────────────────────
function _pppHtmlPol() {
  const val = k => { const f = _pppPol.find(x => x.clave === k); return f && f.valor !== null && f.valor !== undefined ? Number(f.valor) : ''; };
  const gen = PPP_POLITICAS.map(p => `<div class="item-row" style="align-items:flex-start">
      <div style="flex:1;min-width:0"><div style="font-weight:600;font-size:13px">${pmEsc(p.t)}</div><div style="font-size:11px;color:var(--cream2)">${pmEsc(p.ayuda)}</div></div>
      <input type="number" step="any" min="0" id="ppp-pol-${p.k}" value="${val(p.k)}" style="width:110px;text-align:right;${_PPP_INP}"> <span style="font-size:12px;width:36px">${p.u}</span></div>`).join('');
  const ings = _pppIngs();
  const dMp = n => { const f = _pppPolMp.find(x => x.ingrediente === n); return f ? Number(f.dias) : ''; };
  const filas = ings.map((g, i) => `<tr><td style="${_PPP_CEL}">${pmEsc(g.nombre)}</td>
      <td style="${_PPP_CEL};text-align:right"><input type="number" step="any" min="0" max="365" id="ppp-dm-${i}" value="${dMp(g.nombre)}" placeholder="${val('inv_mp_dias') === '' ? '—' : val('inv_mp_dias')}" style="width:90px;text-align:right;${_PPP_INP}"></td></tr>`).join('');
  return `<div class="card"><div style="display:flex;align-items:center;gap:8px;margin-bottom:6px"><div style="font-weight:600;flex:1">Políticas generales del presupuesto</div>
      <button class="btn btn-gold btn-sm" onclick="pppGuardarPol()">Guardar políticas</button></div>${gen}
      <div style="font-size:11px;color:var(--cream2);margin-top:6px">El inventario final de producto terminado se fija por pan, en días, en Producción → MPS (política de inventario). Estas políticas alimentarán el flujo de caja y el presupuesto de compras cuando se programen.</div></div>
    <div class="card"><div style="font-weight:600;margin-bottom:4px">Inventario por materia prima (días)</div>
      <div style="font-size:11px;color:var(--cream2);margin-bottom:6px">Vacío = usa el valor por defecto de arriba.</div>
      <div style="overflow-x:auto"><table style="border-collapse:collapse;width:100%;max-width:520px"><thead><tr style="border-bottom:1px solid var(--bdr)"><th style="padding:6px 8px;font-size:11px;text-align:left">Materia prima</th><th style="padding:6px 8px;font-size:11px;text-align:right">Días</th></tr></thead>
      <tbody>${filas || `<tr><td colspan="2" style="padding:14px;color:var(--cream2)">No hay ingredientes cargados.</td></tr>`}</tbody></table></div></div>`;
}

async function pppGuardarPol() {
  try {
    for (const p of PPP_POLITICAS) {
      const raw = (document.getElementById('ppp-pol-' + p.k) || {}).value;
      const v = raw === '' || raw === undefined ? null : parseFloat(raw);
      if (v !== null && !(v >= 0)) { pmToast('«' + p.t + '» debe ser 0 o más', 'err'); return; }
      const ex = _pppPol.find(x => x.clave === p.k);
      const actual = ex && ex.valor !== null && ex.valor !== undefined ? Number(ex.valor) : null;
      if (actual !== v && (ex || v !== null)) await pmDB.upsert('pres_politica', { clave: p.k, valor: v });
    }
    const ings = _pppIngs();
    for (let i = 0; i < ings.length; i++) {
      const raw = (document.getElementById('ppp-dm-' + i) || {}).value;
      const v = raw === '' || raw === undefined ? null : parseFloat(raw);
      if (v !== null && !(v >= 0 && v <= 365)) { pmToast('Los días de ' + ings[i].nombre + ' deben ir de 0 a 365', 'err'); return; }
      const ex = _pppPolMp.find(x => x.ingrediente === ings[i].nombre);
      if (v === null && ex) await pmDB.hardDelete('pres_politica_mp', ex.id);
      else if (v !== null && ex && Number(ex.dias) !== v) await pmDB.update('pres_politica_mp', ex.id, { dias: v });
      else if (v !== null && !ex) await pmDB.insert('pres_politica_mp', { ingrediente: ings[i].nombre, dias: v });
    }
    pmToast('Políticas guardadas ✓');
    await pppCargarTodo(); pppRender();
  } catch (e) { pmToast('No se pudo guardar: ' + e.message, 'err'); }
}
