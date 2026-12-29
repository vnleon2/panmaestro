// presupuesto_matriz.js — Finanzas · Presupuesto · Matriz presupuestaria de 12 meses (prefijo pmx). SOLO LECTURA.
// Una sola pantalla con el presupuesto completo mes a mes y un filtro por rubro:
//   Todo · Ventas y producción (unidades) · Nómina · Gastos de fábrica (por departamento) · Gastos de venta · Gastos de mercadeo ·
//   Gastos administrativos · Compras de materiales (g y ₡) · Costo de ventas · Estado de resultados · Balance general.
// Fuentes (nada se inventa): la corrida de la versión vigente del año (pres_corrida_mes / _venta / _mat) y el gasto fijo presupuestado
// (cost_gasto_budget) con su depreciación (cost_activos). Costo de ventas, resultados y balance usan los mismos cálculos de sus pantallas
// (pcvPresupuesto y pbgCalcular), así que cuadran con ellas.

let _pmx = { anio: new Date().getFullYear() + 1, ver: 'todo', datos: null, cargando: false };
const PMX_VISTAS = [['todo', 'Todo (matriz general)'], ['unid', 'Ventas y producción (unidades)'], ['nom', 'Nómina'], ['fab', 'Gastos de fábrica por departamento'], ['vta', 'Gastos de venta'], ['mer', 'Gastos de mercadeo'], ['adm', 'Gastos administrativos'], ['comp', 'Compras de materiales'], ['cv', 'Costo de ventas'], ['pl', 'Estado de resultados (P&L)'], ['bal', 'Balance general']];
const PMX_SERIE = { fab: 5, vta: 6, mer: 7, adm: 8 };
const _pmxN = v => Number(v) || 0;
const _pmxC = v => (typeof cstMoney === 'function' ? cstMoney(Math.round(v), 0) : '₡' + Math.round(v));
const _pmxU = v => Math.round(v).toLocaleString('es-CR');
const _pmxG = v => Math.round(v).toLocaleString('es-CR') + ' g';

// ── Cálculos puros ──
// Gastos presupuestados por serie → { depto: { 'AAAA-MM': monto } } con la depreciación de fábrica por departamento aparte
function pmxGastosPorSerie(rows, cuentaDe, deprecDe, serie) {
  const out = {};
  (rows || []).forEach(r => {
    const c = cuentaDe(r.cuenta_id); if (!c || Number(c.serie) !== serie || (deprecDe && deprecDe(c))) return;
    const k = r.depto_id || '';
    (out[k] = out[k] || {})[r.mes] = (out[k][r.mes] || 0) + _pmxN(r.monto);
  });
  return out;
}
// Estado de resultados de un mes (c = conceptos de la corrida)
function pmxResultados(c) {
  const cv = pcvPresupuesto(c), g = { v: _pmxN(c.g_venta), m: _pmxN(c.g_mercadeo), a: _pmxN(c.g_admin) };
  const bruta = cv.ing - cv.desc - cv.cv, gastos = g.v + g.m + g.a;
  return { ing: cv.ing, desc: cv.desc, cv: cv.cv, bruta, gv: g.v, gm: g.m, ga: g.a, gastos, oper: bruta - gastos };
}

// ── Carga ──
async function pmxInit() { _pmx.datos = null; pmxRender(); await pmxCargar(); }
async function pmxSetAnio(v) { const a = parseInt(v, 10); if (!(a > 2000)) return; _pmx.anio = a; await pmxCargar(); }
function pmxSetVer(v) { _pmx.ver = v; pmxRender(); }
function pmxOrden(v) { pmOrdenSet('pmx', v); pmxRender(); }
async function pmxCargar() {
  if (_pmx.cargando) return;
  _pmx.cargando = true;
  const anio = _pmx.anio, d = { version: null, estado: '', meses: [], error: '' };
  try {
    const revs = (await pmDB.get('pres_revision', {}, `*&anio=eq.${anio}&anulada=eq.false&order=version.desc&limit=1`)) || [];
    if (revs.length) {
      d.version = revs[0].version; d.estado = revs[0].estado || 'borrador';
      const cor = ((await pmDB.get('pres_corrida', {}, `*&revision_id=eq.${revs[0].id}&limit=1`)) || [])[0];
      if (cor) {
        const [filas, ventas, mats, cats, rel, deps, activos, gastos, cuentas] = await Promise.all([
          pmDB.get('pres_corrida_mes', {}, `mes,concepto,monto&corrida_id=eq.${cor.id}&limit=5000`),
          pmDB.get('pres_corrida_venta', {}, `mes,producto_id,codigo,nombre,unidades&corrida_id=eq.${cor.id}&limit=10000`),
          pmDB.get('pres_corrida_mat', {}, `mes,ingrediente,gramos,precio_g,valor&corrida_id=eq.${cor.id}&limit=10000`),
          pmDB.get('categorias', { activo: true }), pmDB.get('producto_categoria'),
          pmDB.get('cost_departamentos'), pmDB.get('cost_activos'), pmDB.get('cost_gasto_budget'), pmDB.get('cost_cuentas')]);
        const por = {};
        (filas || []).forEach(f => { const ym = String(f.mes).slice(0, 7); (por[ym] = por[ym] || {})[f.concepto] = _pmxN(f.monto); });
        d.meses = Object.keys(por).sort().map(ym => ({ ym, c: por[ym] }));
        d.ventas = (ventas || []).map(x => ({ ym: String(x.mes).slice(0, 7), id: x.producto_id, codigo: x.codigo, nombre: x.nombre, un: _pmxN(x.unidades) }));
        d.mats = (mats || []).map(x => ({ ym: String(x.mes).slice(0, 7), ing: x.ingrediente, g: _pmxN(x.gramos), v: _pmxN(x.valor) }));
        d.cats = cats || []; d.prodCat = {}; (rel || []).forEach(x => { d.prodCat[x.producto_id] = x.categoria_id; });
        d.deps = deps || []; d.activos = activos || []; d.cuentas = cuentas || [];
        d.gastos = (gastos || []).map(x => Object.assign({}, x, { mes: String(x.mes).slice(0, 7) }));
        d.ini = { afNeto: pbgActivosNetos(activos || [], anio), invMP: 0 };
      }
    }
  } catch (e) { d.error = e.message || String(e); }
  _pmx.datos = d; _pmx.cargando = false; pmxRender();
}

// Depreciación mensual por departamento (misma regla de costos_gasbud: línea recta desde el mes de inicio)
function _pmxDep(activos, ym) {
  const idx = s => parseInt(s.slice(0, 4), 10) * 12 + parseInt(s.slice(5, 7), 10) - 1, out = {};
  (activos || []).forEach(a => {
    if (a.activo === false) return;
    const vida = _pmxN(a.vida_util_meses), i0 = idx(String(a.inicio).slice(0, 7)), k = idx(ym);
    if (vida > 0 && k >= i0 && k < i0 + vida) out[a.depto_id || ''] = (out[a.depto_id || ''] || 0) + (_pmxN(a.costo) - _pmxN(a.valor_residual)) / vida;
  });
  return out;
}

// ── Pantalla ──
function pmxRender() {
  const el = document.getElementById('pmx-main'); if (!el) return;
  const d = _pmx.datos;
  const TH = 'padding:5px 8px;text-align:right;border-bottom:1px solid var(--bdr);font-size:11px;white-space:nowrap';
  const TL = TH.replace('text-align:right', 'text-align:left;position:sticky;left:0;background:var(--bg,#fff)');
  const bar = `<div class="card"><div class="row" style="align-items:flex-end">
    <div class="col"><label>Año</label><input type="number" value="${_pmx.anio}" min="2020" max="2100" onchange="pmxSetAnio(this.value)"></div>
    <div class="col" style="flex:2"><label>Ver</label><select onchange="pmxSetVer(this.value)">${PMX_VISTAS.map(v => `<option value="${v[0]}" ${_pmx.ver === v[0] ? 'selected' : ''}>${v[1]}</option>`).join('')}</select></div>
    <div class="col">${pmOrdenSelHTML('pmx', 'codigo', 'pmxOrden')}</div>
    <div class="col" style="flex:0"><button class="btn btn-out" onclick="pmxCargar()">↻ Actualizar</button></div></div></div>`;
  if (!d) { el.innerHTML = bar + '<div class="ph">Cargando…</div>'; return; }
  if (d.error) { el.innerHTML = bar + `<div class="card" style="color:#B91C1C">${pmEsc(d.error)}</div>`; return; }
  if (!d.meses.length) { el.innerHTML = bar + `<div class="card">No hay una corrida guardada para ${_pmx.anio}. Se registra en Finanzas › Presupuesto › Políticas y parámetros › Budget reviews.</div>`; return; }
  const ms = d.meses.map(m => m.ym), MN = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
  const encab = `<tr><th style="${TL}"></th>${ms.map(ym => `<th style="${TH}">${MN[Number(ym.slice(5)) - 1]}</th>`).join('')}<th style="${TH};font-weight:700">Año</th></tr>`;
  const sec = t => `<tr><td colspan="${ms.length + 2}" style="${TL};font-weight:700;padding-top:12px;color:var(--gold,#b8860b)">${t}</td></tr>`;
  const fila = (t, vals, f, o = {}) => { const tot = o.saldo ? vals[vals.length - 1] : vals.reduce((a, x) => a + x, 0);
    return `<tr style="${o.b ? 'font-weight:700;' : ''}${o.sangria ? '' : ''}"><td style="${TL};${o.sangria ? 'padding-left:20px' : ''}">${t}</td>${vals.map(v => `<td style="${TH}">${f(v)}</td>`).join('')}<td style="${TH};font-weight:700">${o.sinTot ? '' : f(tot)}</td></tr>`; };
  const cm = k => d.meses.map(m => _pmxN(m.c[k]));
  const nombreDep = id => { const x = d.deps.find(z => z.id === id); return x ? (x.codigo ? x.codigo + ' · ' : '') + x.nombre : 'Compartido'; };
  const html = {};

  // Unidades: ventas y producción, y detalle por producto agrupado por categoría de mercadeo
  html.unid = () => {
    let h = sec('Ventas y producción (unidades)') + fila('Unidades vendidas (Budget de ventas)', cm('unidades'), _pmxU, { b: true }) + fila('Producción presupuestada (con inventario final)', cm('produccion_un'), _pmxU) + fila('Masa a producir (g)', cm('kg').map(x => x * 1000), _pmxG);
    const ord = pmOrdenGet('pmx', 'codigo'), prods = {};
    d.ventas.forEach(v => { const p = prods[v.id] = prods[v.id] || { id: v.id, codigo: v.codigo, nombre: v.nombre, m: {} }; p.m[v.ym] = (p.m[v.ym] || 0) + v.un; });
    const grupos = {}; Object.values(prods).forEach(p => { const k = d.prodCat[p.id] || 'sin'; (grupos[k] = grupos[k] || []).push(p); });
    Object.keys(grupos).sort((a, b) => { const na = (d.cats.find(c => c.id === a) || { nombre: '~' }).nombre, nb = (d.cats.find(c => c.id === b) || { nombre: '~' }).nombre; return String(na).localeCompare(nb, 'es'); }).forEach(k => {
      const cat = d.cats.find(c => c.id === k);
      h += sec('Por producto · ' + pmEsc(cat ? cat.nombre : 'Sin categoría de mercadeo'));
      pmOrdenarProds(grupos[k], ord).forEach(p => { h += fila(pmEsc((p.codigo ? p.codigo + ' · ' : '') + p.nombre), ms.map(ym => p.m[ym] || 0), _pmxU, { sangria: true }); });
    });
    return h;
  };
  html.nom = () => sec('Nómina mensual presupuestada') + fila('Mano de obra directa', cm('mod'), _pmxC) + fila('Mano de obra indirecta (mantenimiento)', cm('mo_fija'), _pmxC) +
    fila('Total nómina', ms.map((_, i) => _pmxN(cm('mod')[i]) + _pmxN(cm('mo_fija')[i])), _pmxC, { b: true });
  const gastoSerie = k => () => {
    const serie = PMX_SERIE[k], cuentaDe = id => d.cuentas.find(c => c.id === id), dep = c => /deprec/i.test(String(c.nombre || '').normalize('NFD').replace(/[̀-ͯ]/g, ''));
    const porD = pmxGastosPorSerie(d.gastos, cuentaDe, dep, serie), titulo = { fab: 'Gastos de fábrica', vta: 'Gastos de venta', mer: 'Gastos de mercadeo', adm: 'Gastos administrativos' }[k];
    const totales = ms.map(() => 0); let h = sec(titulo + ' · por departamento');
    Object.keys(porD).sort((a, b) => nombreDep(a).localeCompare(nombreDep(b), 'es', { numeric: true })).forEach(id => { const v = ms.map(ym => porD[id][ym] || 0); v.forEach((x, i) => { totales[i] += x; }); h += fila(pmEsc(nombreDep(id)), v, _pmxC, { sangria: true }); });
    if (k === 'fab') { const dep2 = {}; ms.forEach((ym, i) => { const dm = _pmxDep(d.activos, ym); Object.keys(dm).forEach(id => { (dep2[id] = dep2[id] || ms.map(() => 0))[i] += dm[id]; }); });
      Object.keys(dep2).forEach(id => { dep2[id].forEach((x, i) => { totales[i] += x; }); h += fila('Depreciación · ' + pmEsc(nombreDep(id)), dep2[id], _pmxC, { sangria: true }); }); }
    return h + fila('Total ' + titulo.toLowerCase(), totales, _pmxC, { b: true });
  };
  html.fab = gastoSerie('fab'); html.vta = gastoSerie('vta'); html.mer = gastoSerie('mer'); html.adm = gastoSerie('adm');
  html.comp = () => {
    let h = sec('Compras de materiales') + fila('Materiales consumidos (₡)', cm('materiales'), _pmxC) + fila('Empaque consumido (₡)', cm('empaque'), _pmxC) + fila('Compras de materia prima (₡, al precio del trimestre)', cm('compras_mp'), _pmxC, { b: true });
    const porIng = {}; d.mats.forEach(x => { const p = porIng[x.ing] = porIng[x.ing] || { g: {}, v: {} }; p.g[x.ym] = (p.g[x.ym] || 0) + x.g; p.v[x.ym] = (p.v[x.ym] || 0) + x.v; });
    const nombres = Object.keys(porIng).sort((a, b) => String(a).localeCompare(b, 'es'));
    h += sec('Consumo por ingrediente (gramos)'); nombres.forEach(n => { h += fila(pmEsc(n), ms.map(ym => porIng[n].g[ym] || 0), _pmxG, { sangria: true }); });
    h += sec('Consumo por ingrediente (₡)'); nombres.forEach(n => { h += fila(pmEsc(n), ms.map(ym => porIng[n].v[ym] || 0), _pmxC, { sangria: true }); });
    return h;
  };
  html.cv = () => { const r = d.meses.map(m => pcvPresupuesto(m.c)); const f = k => r.map(x => x[k]);
    return sec('Estado de costo de ventas presupuestado') + fila('Materiales', f('mat'), _pmxC) + fila('Empaque', f('emp'), _pmxC) + fila('Mano de obra directa', f('mod'), _pmxC) + fila('Mano de obra indirecta', f('man'), _pmxC) + fila('Gastos de fábrica variables', f('gv'), _pmxC) + fila('Gastos de fábrica fijos (con depreciación)', f('gf'), _pmxC) + fila('Costo de ventas', f('cv'), _pmxC, { b: true }) +
      fila('Costo de ventas por unidad vendida', r.map((x, i) => _pmxN(cm('unidades')[i]) > 0 ? x.cv / cm('unidades')[i] : 0), _pmxC, { sinTot: true }); };
  html.pl = () => { const r = d.meses.map(m => pmxResultados(m.c)); const f = k => r.map(x => x[k]);
    return sec('Estado de resultados presupuestado') + fila('Ingresos por ventas', f('ing'), _pmxC, { b: true }) + fila('(−) Descuentos comerciales', f('desc'), _pmxC) + fila('(−) Costo de ventas', f('cv'), _pmxC) + fila('Utilidad bruta', f('bruta'), _pmxC, { b: true }) +
      fila('Gastos de venta', f('gv'), _pmxC, { sangria: true }) + fila('Gastos de mercadeo', f('gm'), _pmxC, { sangria: true }) + fila('Gastos administrativos', f('ga'), _pmxC, { sangria: true }) + fila('Total gastos de operación', f('gastos'), _pmxC) + fila('Utilidad operativa', f('oper'), _pmxC, { b: true }); };
  html.bal = () => { const b = pbgCalcular(d.meses, d.ini).filas, f = k => b.map(x => x[k]), S = { saldo: true };
    return sec('Balance general presupuestado (saldos al cierre de cada mes)') + fila('Caja', f('caja'), _pmxC, S) + fila('Cuentas por cobrar', f('cxc'), _pmxC, S) + fila('Inventario de materias primas', f('inv'), _pmxC, S) + fila('Activos fijos netos', f('af'), _pmxC, S) + fila('Total activos', f('activos'), _pmxC, Object.assign({ b: true }, S)) +
      fila('Cuentas por pagar', f('cxp'), _pmxC, S) + fila('Patrimonio (inicial + utilidad acumulada)', f('patrimonio'), _pmxC, S) + fila('Pasivo + patrimonio', f('pasPat'), _pmxC, Object.assign({ b: true }, S)) + fila('Diferencia (debe ser 0)', f('dif'), _pmxC, S); };

  const orden = _pmx.ver === 'todo' ? ['unid', 'nom', 'fab', 'vta', 'mer', 'adm', 'comp', 'cv', 'pl', 'bal'] : [_pmx.ver];
  const cuerpo = orden.map(k => (k === 'comp' && _pmx.ver === 'todo') ? (sec('Compras de materiales') + fila('Materiales consumidos (₡)', cm('materiales'), _pmxC) + fila('Empaque consumido (₡)', cm('empaque'), _pmxC) + fila('Compras de materia prima (₡)', cm('compras_mp'), _pmxC, { b: true })) : (k === 'unid' && _pmx.ver === 'todo') ? (sec('Ventas y producción (unidades)') + fila('Unidades vendidas', cm('unidades'), _pmxU, { b: true }) + fila('Producción presupuestada', cm('produccion_un'), _pmxU)) : html[k]()).join('');
  const est = d.estado === 'aprobada' ? '<span style="color:var(--green,#22A06B)">✅ aprobada · congelada</span>' : '<span style="color:#B45309">borrador (sin aprobar)</span>';
  el.innerHTML = bar + `<div class="card"><div style="font-size:12px;margin-bottom:8px">Versión V${d.version} de ${_pmx.anio} · ${est} · unidades en piezas, producción y compras en gramos, dinero en colones</div>
    <div style="overflow-x:auto"><table style="border-collapse:collapse;min-width:100%;font-size:12px"><thead>${encab}</thead><tbody>${cuerpo}</tbody></table></div></div>`;
}
