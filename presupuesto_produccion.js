// presupuesto_produccion.js — Finanzas · Presupuesto de producción y de compras por versión (entrega 3)
// Prefijo de función: ppr   ·   Depende de presupuesto_parametros.js (ppp), mps_proyectado.js (mppCalcular, política de inventario),
// costos_compras.js (cstComIngredientesPieza), costos_unitarios.js (cstUnCalcular) y costos_budget.js (_cstBudUn, categorías).
//
// QUÉ HACE (todo sale de cálculos que ya existen; aquí no se inventa ninguno):
//   1. PRODUCCIÓN (unidades): para cada pan y mes, producción = venta del Budget + inventario final objetivo − inventario inicial.
//      Es el MISMO cálculo del MPS (mppCalcular) con la política de inventario de cada pan (días, tabla mps_politica_inv).
//      Sin política = 0 días: se produce justo lo vendido. Enero arranca con el inventario que la política pide al cierre de
//      diciembre; en una review, con el inventario final del último mes congelado de la versión anterior.
//   2. COMPRAS (gramos): con reposición inmediata, lo que se compra es lo que consume la producción. Se aplica la receta de cada pan
//      (subrecetas y merma incluidas, como en Compras de materiales) a las unidades A PRODUCIR.
//   3. VALOR: las compras se valoran al precio estándar del trimestre al que pertenece cada mes; la producción, al costo estándar de
//      fábrica del pan (materiales + empaque + mano de obra + CIF, de Costos), con los materiales al precio del trimestre.
// Todo se guarda dentro de la corrida de cada versión (pres_corrida_prod, pres_corrida_mat) y, por tanto, se congela igual que ella.

let _pprUI = { cor: '', vista: 'prod', datos: {}, cargando: false };

// ═══════════════════════════════════════════════════════════
// FUNCIONES PURAS (se prueban sin pantalla)
// ═══════════════════════════════════════════════════════════

// Inventario con que arranca el primer mes: el que la política pide al cierre del mes anterior (días × demanda diaria del primer mes)
function pprSemilla(pids, ym, dem, diasDe, diasDelMes) {
  const o = {};
  pids.forEach(pid => {
    const d = Number(diasDe(pid)) || 0;
    const f = Math.round(dem(pid, ym)) || 0;
    o[pid] = d > 0 ? Math.ceil(f / diasDelMes(ym) * d - 1e-9) : 0;
  });
  return o;
}

// Filas de pres_corrida_prod: una por pan y mes con algo que contar. R = resultado de mppCalcular
function pprFilasProd(corridaId, R, prods, meses, semilla, fechaMes) {
  const out = [];
  prods.forEach(p => {
    let ini = Number(semilla && semilla[p.id]) || 0;
    meses.forEach(ym => {
      const venta = (R.dem[p.id] && R.dem[p.id][ym]) || 0;
      const prod = (R.prod[p.id] && R.prod[p.id][ym]) || 0;
      const fin = (R.inv[p.id] && R.inv[p.id][ym]) || 0;
      if (venta || prod || fin || ini) out.push({ corrida_id: corridaId, mes: fechaMes(ym), producto_id: p.id, codigo: p.codigo || '', nombre: p.nombre || '',
        ventas: venta, inv_inicial: ini, produccion: prod, inv_final: fin, congelado: false });
      ini = fin;
    });
  });
  return out;
}

// Requerimientos de materiales de la producción. prods: [{id,…}]; prod[pid][ym] = unidades a producir;
// ingPieza(p) → { mapa: Map(key → { nombre, g, cpg }) } | { motivo }; precio(nombre, ym, cpgMaestro) → { cpg, origen }
function pprCompras(prods, prod, meses, ingPieza, precio) {
  const ings = new Map(), sinReceta = [];
  prods.forEach(p => {
    const un = meses.map(ym => (prod[p.id] && prod[p.id][ym]) || 0);
    if (!un.some(u => u > 0)) return;
    const x = ingPieza(p);
    if (!x.mapa) { sinReceta.push({ p, motivo: x.motivo }); return; }
    x.mapa.forEach((e, k) => {
      const f = ings.get(k) || { nombre: e.nombre, cpg: e.cpg, g: meses.map(() => 0) };
      if (!f.cpg && e.cpg) f.cpg = e.cpg;
      un.forEach((u, i) => { f.g[i] += e.g * u; });
      ings.set(k, f);
    });
  });
  const filas = Array.from(ings.values()).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  filas.forEach(f => {
    f.cpgMes = meses.map(ym => precio(f.nombre, ym, f.cpg));
    f.valor = f.g.map((g, i) => g * (Number(f.cpgMes[i].cpg) || 0));
  });
  const costoMes = meses.map((m, i) => filas.reduce((a, f) => a + f.valor[i], 0));
  const sinPrecio = filas.filter(f => f.cpgMes.every(x => !(Number(x.cpg) > 0)));
  return { meses, filas, costoMes, sinReceta, sinPrecio };
}

// Consumo de empaque de la producción. lineasDe(pid) → [{ empaque_id, cantidad }]; info(id) → { nombre, precio }
function pprEmpaques(prods, prod, meses, lineasDe, info) {
  const m = new Map();
  prods.forEach(p => {
    (lineasDe(p.id) || []).forEach(l => {
      const i = info(l.empaque_id);
      const f = m.get(l.empaque_id) || { nombre: i.nombre, precio: Number(i.precio) || 0, q: meses.map(() => 0) };
      meses.forEach((ym, k) => { f.q[k] += ((prod[p.id] && prod[p.id][ym]) || 0) * (Number(l.cantidad) || 0); });
      m.set(l.empaque_id, f);
    });
  });
  const filas = Array.from(m.values()).filter(f => f.q.some(q => q > 0)).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  return { meses, filas, costoMes: meses.map((ym, k) => filas.reduce((a, f) => a + f.q[k] * f.precio, 0)) };
}

// Filas de pres_corrida_emp
function pprFilasEmp(corridaId, emp, fechaMes) {
  const out = [];
  emp.filas.forEach(f => emp.meses.forEach((ym, i) => {
    if (!(f.q[i] > 0)) return;
    out.push({ corrida_id: corridaId, mes: fechaMes(ym), empaque: f.nombre, cantidad: f.q[i], precio_u: f.precio, valor: f.q[i] * f.precio, congelado: false });
  }));
  return out;
}

// Filas de pres_corrida_mat
function pprFilasMat(corridaId, compras, fechaMes) {
  const out = [];
  compras.filas.forEach(f => compras.meses.forEach((ym, i) => {
    if (!(f.g[i] > 0)) return;
    out.push({ corrida_id: corridaId, mes: fechaMes(ym), ingrediente: f.nombre, gramos: f.g[i], precio_g: Number(f.cpgMes[i].cpg) || 0, valor: f.valor[i], congelado: false });
  }));
  return out;
}

// Producción valorada al costo estándar: stdPz(p, ym) → costo por pieza | null (sin costo estándar completo)
function pprValorStd(prods, prod, meses, stdPz) {
  const valorMes = meses.map(() => 0), sinCosto = [];
  prods.forEach(p => {
    const un = meses.map(ym => (prod[p.id] && prod[p.id][ym]) || 0);
    if (!un.some(u => u > 0)) return;
    let falta = false;
    meses.forEach((ym, i) => {
      if (!(un[i] > 0)) return;
      const c = stdPz(p, ym);
      if (c === null || c === undefined || !isFinite(c)) { falta = true; return; }
      valorMes[i] += un[i] * c;
    });
    if (falta) sinCosto.push(p);
  });
  return { valorMes, sinCosto };
}

// ABC de compras: ingredientes de mayor a menor valor. Clase A = los que reúnen el primer 80 % del gasto (el que cruza el corte entra en A),
// B = hasta el 95 %, C = el resto. Los que no tienen valor (sin precio, como el agua) no entran: van aparte en `sin`.
// filas: [{ n, g, v }]  →  { filas: [{ n, g, v, pct, acum, clase }], sin, total, res: { A|B|C: { n, v, pct } } }
function pprAbc(filas, cortes) {
  const ca = (cortes && cortes[0]) || 80, cb = (cortes && cortes[1]) || 95;
  const con = filas.filter(f => f.v > 0).sort((a, b) => b.v - a.v || a.n.localeCompare(b.n, 'es'));
  const sin = filas.filter(f => !(f.v > 0)).sort((a, b) => a.n.localeCompare(b.n, 'es'));
  const total = con.reduce((a, f) => a + f.v, 0);
  let acum = 0;
  const out = con.map(f => {
    const antes = total > 0 ? acum / total * 100 : 0;
    acum += f.v;
    return Object.assign({}, f, { pct: total > 0 ? f.v / total * 100 : 0, acum: total > 0 ? acum / total * 100 : 0, clase: antes < ca ? 'A' : antes < cb ? 'B' : 'C' });
  });
  const res = { A: { n: 0, v: 0, pct: 0 }, B: { n: 0, v: 0, pct: 0 }, C: { n: 0, v: 0, pct: 0 } };
  out.forEach(f => { res[f.clase].n++; res[f.clase].v += f.v; });
  Object.keys(res).forEach(k => { res[k].pct = total > 0 ? res[k].v / total * 100 : 0; });
  return { filas: out, sin, total, res };
}

// ═══════════════════════════════════════════════════════════
// CÁLCULO CON LOS DATOS CARGADOS
// ═══════════════════════════════════════════════════════════

async function pprAsegurar() {
  if (typeof mppCalcular !== 'function' || typeof cstComIngredientesPieza !== 'function' || typeof cstUnCalcular !== 'function') return 'Faltan los módulos de MPS o de Costos';
  try { await mppCargarPolitica(); } catch (e) { console.warn('[ppr] política de inventario', e.message); }
  return '';
}

// meses: los 'AAAA-MM' que se calculan (consecutivos, dentro del año); semilla: { pid: inventario inicial del primer mes } o null (política)
function pprCalcular(anio, meses, semilla) {
  if (!meses.length) return { meses: [], R: { prod: {}, inv: {}, dem: {}, obj: {} }, prods: [], valores: {}, compras: { meses: [], filas: [], costoMes: [], sinReceta: [], sinPrecio: [] }, emp: { meses: [], filas: [], costoMes: [] }, sinCosto: [], avisos: [], semilla: {} };
  const ini = _cstBudInicio, pr = _cstRbPrecio;
  _cstBudInicio = anio + '-01'; _cstRbPrecio = 'actual';
  try {
    const prods = _cstRutProd.slice();
    const pids = prods.map(p => p.id);
    const ultimo = anio + '-12';
    // El mes que sigue al último solo fija el inventario final de diciembre: se estima igual a diciembre (como en el MPS)
    const dem = (pid, ym) => String(ym).slice(0, 4) === String(anio) ? _cstBudUn(pid, ym) : _cstBudUn(pid, ultimo);
    const diasDe = pid => (typeof _mppPol !== 'undefined' && _mppPol[pid]) || 0;
    const sem = semilla || pprSemilla(pids, meses[0], dem, diasDe, mppDiasDelMes);
    const mesSig = pppSumarMes(meses[meses.length - 1], 1);
    const R = mppCalcular(pids, meses, mesSig, dem, sem, diasDe);
    const cache = new Map(), memo = new Map();
    const ingPieza = p => { if (!memo.has(p.id)) memo.set(p.id, cstComIngredientesPieza(p, cache)); return memo.get(p.id); };
    const precio = (n, ym, cpg) => typeof pppCpgMes === 'function' ? pppCpgMes(n, ym, cpg) : { cpg, origen: 'maestro' };
    const compras = pprCompras(prods, R.prod, meses, ingPieza, precio);
    const emp = pprEmpaques(prods, R.prod, meses, pid => _cstProdEmp[pid], id => {
      const e = _cstEmpaques.find(x => x.id === id);
      return { nombre: e ? (e.codigo ? e.codigo + ' · ' : '') + e.nombre : '(empaque sin ficha)', precio: cstPrecioVigente(id) };
    });
    const un = cstUnCalcular();
    const base = new Map(((un && un.filas) || []).map(f => [f.p.id, f]));
    const stdPz = (p, ym) => {
      const f = base.get(p.id);
      if (!f || f.fabrica === null || f.mat === null) return null;
      const x = ingPieza(p);
      if (!x.mapa) return f.fabrica;
      let mt = 0;
      x.mapa.forEach(e => { mt += e.g * (Number(precio(e.nombre, ym, e.cpg).cpg) || 0); });
      return f.fabrica - f.mat + mt;
    };
    const std = pprValorStd(prods, R.prod, meses, stdPz);
    const valores = {};
    meses.forEach((ym, i) => {
      valores[ym] = {
        produccion_un: prods.reduce((a, p) => a + ((R.prod[p.id] && R.prod[p.id][ym]) || 0), 0),
        compras_mp: compras.costoMes[i],
        empaque: emp.costoMes[i],
        costo_std_prod: std.valorMes[i]
      };
    });
    const avisos = [];
    if (typeof _mppPolFalta !== 'undefined' && _mppPolFalta) avisos.push('Falta la tabla de la política de inventario del MPS: todos los panes se tomaron con 0 días');
    if (compras.sinReceta.length) avisos.push(compras.sinReceta.length + ' pan(es) con producción no tienen receta utilizable y no suman materiales');
    if (std.sinCosto.length) avisos.push(std.sinCosto.length + ' pan(es) sin costo estándar completo: su producción no se valoró');
    return { meses, R, prods, valores, compras, emp, sinCosto: std.sinCosto, avisos, semilla: sem };
  } finally { _cstBudInicio = ini; _cstRbPrecio = pr; }
}

// Inventario final del mes anterior en la corrida previa (para arrancar una review): { pid: inv_final }
async function pprSemillaDe(corridaPrevId, ymPrev) {
  const f = await pmDB.get('pres_corrida_prod', { corrida_id: corridaPrevId, mes: pppFechaMes(ymPrev) }, 'producto_id,inv_final&limit=2000');
  const o = {};
  (f || []).forEach(x => { o[x.producto_id] = Number(x.inv_final) || 0; });
  return o;
}

// ═══════════════════════════════════════════════════════════
// PANTALLA: pestaña «Producción y compras» de Políticas y parámetros
// ═══════════════════════════════════════════════════════════

async function pprCargar(corridaId) {
  if (_pprUI.cargando) return;
  _pprUI.cargando = true;
  try {
    const meses = Array.from({ length: 12 }, (_, i) => _pppAnio + '-' + String(i + 1).padStart(2, '0'));
    const get = (t, ym, sel) => pmDB.get(t, { corrida_id: corridaId, mes: pppFechaMes(ym) }, sel + '&limit=1000').catch(e => { console.warn('[ppr] ' + t, e.message); return []; });
    const [prod, mat, mes] = await Promise.all([
      Promise.all(meses.map(ym => get('pres_corrida_prod', ym, '*'))),
      Promise.all(meses.map(ym => get('pres_corrida_mat', ym, '*'))),
      pmDB.get('pres_corrida_mes', { corrida_id: corridaId }, '*&limit=2000').catch(() => [])
    ]);
    if (!_cstBudCats.length) {
      try {
        const [cats, rel] = await Promise.all([pmDB.get('categorias', { activo: true }), pmDB.get('producto_categoria')]);
        _cstBudCats = (cats || []).sort((a, b) => (a.orden || 0) - (b.orden || 0) || (a.nombre || '').localeCompare(b.nombre || '', 'es'));
        _cstBudProdCat = {};
        (rel || []).forEach(x => { _cstBudProdCat[x.producto_id] = x.categoria_id; });
      } catch (e) { console.warn('[ppr] categorías', e.message); }
    }
    _pprUI.datos[corridaId] = { prod: [].concat(...prod), mat: [].concat(...mat), mes: mes || [] };
  } finally { _pprUI.cargando = false; }
  if (_pppTab === 'prod') pppRender();
}

function pprSetCor(v) { _pprUI.cor = v; pppRender(); }
function pprSetVista(v) { _pprUI.vista = v; pppRender(); }
function pprOrden(v) { pmOrdenSet('matriz', v); pppRender(); }

// Panes agrupados por categoría de mercadeo y ordenados por código o nombre (preferencia del módulo)
function _pprGrupos(prods) {
  const lista = pmOrdenarProds(prods, pmOrdenGet('matriz', 'codigo'));
  const grupos = [], usadas = new Set();
  (_cstBudCats || []).forEach(c => {
    const l = lista.filter(p => _cstBudProdCat[p.id] === c.id);
    if (l.length) { grupos.push({ nombre: c.nombre, prods: l }); l.forEach(p => usadas.add(p.id)); }
  });
  const resto = lista.filter(p => !usadas.has(p.id));
  if (resto.length) grupos.push({ nombre: 'Sin categoría de mercadeo', prods: resto });
  return grupos;
}

function _pppHtmlProd() {
  if (typeof _pppSinProd !== 'undefined' && _pppSinProd) return `<div class="card" style="border-color:var(--amber,#B45309)"><div style="font-weight:600">Falta crear las tablas de producción y compras</div>
      <div style="font-size:12px;margin-top:4px">Corre <code>sql_presupuesto_produccion.sql</code> en Supabase y vuelve a abrir esta pantalla.</div></div>`;
  if (_pppSinCorrida) return `<div class="card" style="border-color:var(--amber,#B45309)"><div style="font-weight:600">Falta crear las tablas de las corridas</div>
      <div style="font-size:12px;margin-top:4px">Corre <code>sql_presupuesto_corridas.sql</code> y luego <code>sql_presupuesto_produccion.sql</code> en Supabase.</div></div>`;
  const cors = _pppCorridasDelAnio();
  if (!cors.length) return `<div class="card" style="color:var(--cream2);font-size:13px">Todavía no hay corridas guardadas de ${_pppAnio}. El presupuesto de producción y de compras se guarda al registrar cada versión en «Budget review».</div>`;
  if (!cors.some(c => c.id === _pprUI.cor)) _pprUI.cor = cors[cors.length - 1].id;
  const cor = cors.find(c => c.id === _pprUI.cor);
  if (!_pprUI.datos[cor.id]) { pprCargar(cor.id); return '<div class="card" style="color:var(--cream2)">Cargando producción y compras…</div>'; }
  const D = _pprUI.datos[cor.id];
  const meses = Array.from({ length: 12 }, (_, i) => _pppAnio + '-' + String(i + 1).padStart(2, '0'));
  const congel = new Set([].concat(D.prod, D.mat).filter(x => x.congelado).map(x => String(x.mes).slice(0, 7)));
  const V = _pprUI.vista;
  const CEL = 'padding:4px 6px;border-bottom:1px solid #E2E8F0;font-size:12px';
  const MONO = ";text-align:right;font-family:'DM Mono',monospace;white-space:nowrap";
  const HEAD = 'font-size:10px;letter-spacing:.6px;text-transform:uppercase;color:var(--cream2)';
  const encab = (ult) => `<tr>${`<th style="${CEL};text-align:left;${HEAD}">${V === 'mat' || V === 'matcr' ? 'Materia prima' : 'Pan'}</th>`}${meses.map(ym => `<th style="${CEL};${HEAD};text-align:right" title="${congel.has(ym) ? 'Mes congelado: viene de la versión anterior' : ''}">${PPP_MESES[Number(ym.slice(5)) - 1].slice(0, 3)}${congel.has(ym) ? ' 🔒' : ''}</th>`).join('')}<th style="${CEL};${HEAD};text-align:right">${ult}</th></tr>`;
  const num = (v, d) => v ? Number(v).toLocaleString('es-CR', { maximumFractionDigits: d || 0 }) : '—';
  const btn = (k, t) => `<button class="btn btn-sm ${V === k ? 'btn-gold' : 'btn-out'}" onclick="pprSetVista('${k}')">${t}</button>`;
  let cuerpo = '';
  if (V === 'abc') {
    const por = new Map();
    D.mat.forEach(x => {
      const f = por.get(x.ingrediente) || { n: x.ingrediente, g: 0, v: 0 };
      f.g += Number(x.gramos) || 0; f.v += Number(x.valor) || 0;
      por.set(x.ingrediente, f);
    });
    const A = pprAbc(Array.from(por.values()));
    const col = { A: '#B91C1C', B: '#B45309', C: '#64748B' };
    const pc = v => v.toLocaleString('es-CR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + ' %';
    const tarj = ['A', 'B', 'C'].map(k => `<div style="flex:1;min-width:150px;border:1px solid #E2E8F0;border-left:4px solid ${col[k]};border-radius:6px;padding:8px 10px">
        <div style="font-weight:700;color:${col[k]}">Clase ${k}</div><div style="font-size:12px"><b>${A.res[k].n}</b> ingrediente${A.res[k].n === 1 ? '' : 's'}</div>
        <div style="font-size:12px"><b>${pc(A.res[k].pct)}</b> del gasto · ${_pppFmt(A.res[k].v, 'c')}</div></div>`).join('');
    cuerpo = `<div style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:10px">${tarj}</div>
      <table style="border-collapse:collapse;width:100%"><thead><tr>
        <th style="${CEL};text-align:right;${HEAD}">#</th><th style="${CEL};text-align:left;${HEAD}">Ingrediente</th><th style="${CEL};text-align:center;${HEAD}">Clase</th>
        <th style="${CEL};text-align:right;${HEAD}">Total año (g)</th><th style="${CEL};text-align:right;${HEAD}">₡ por kg (prom.)</th><th style="${CEL};text-align:right;${HEAD}">Valor (₡)</th>
        <th style="${CEL};text-align:right;${HEAD}">% del gasto</th><th style="${CEL};text-align:right;${HEAD}">% acumulado</th></tr></thead><tbody>
      ${A.filas.map((f, i) => `<tr><td style="${CEL}${MONO};color:var(--cream2)">${i + 1}</td><td style="${CEL};white-space:nowrap">${pmEsc(f.n)}</td>
        <td style="${CEL};text-align:center;font-weight:700;color:${col[f.clase]}">${f.clase}</td><td style="${CEL}${MONO}">${num(f.g, 0)}</td>
        <td style="${CEL}${MONO}">${f.g > 0 ? _pppFmt(f.v / f.g * 1000, 'c') : '—'}</td><td style="${CEL}${MONO};font-weight:600">${_pppFmt(f.v, 'c')}</td>
        <td style="${CEL}${MONO}">${pc(f.pct)}</td><td style="${CEL}${MONO}">${pc(f.acum)}</td></tr>`).join('') || `<tr><td colspan="8" style="padding:14px;color:var(--cream2)">Esta corrida no tiene materiales con valor.</td></tr>`}
      <tr style="background:#F1F5F9;font-weight:700"><td style="${CEL}"></td><td style="${CEL}">Total</td><td style="${CEL}"></td><td style="${CEL}${MONO}">${num(A.filas.reduce((a, f) => a + f.g, 0), 0)}</td><td style="${CEL}"></td><td style="${CEL}${MONO}">${_pppFmt(A.total, 'c')}</td><td style="${CEL}${MONO}">100,0 %</td><td style="${CEL}"></td></tr></tbody></table>
      ${A.sin.length ? `<div style="font-size:11px;color:var(--cream2);margin-top:8px">Sin precio (no suman al gasto): ${A.sin.map(f => pmEsc(f.n) + ' (' + num(f.g, 0) + ' g)').join(', ')}.</div>` : ''}
      <div style="font-size:11px;color:var(--cream2);margin-top:6px">Clase A: los ingredientes que reúnen el primer 80 % del gasto en materias primas; B, hasta el 95 %; C, el resto. Son los que conviene negociar primero cuando se fijan los precios del trimestre.</div>`;
  } else if (V === 'mat' || V === 'matcr') {
    const por = new Map();
    D.mat.forEach(x => {
      const ym = String(x.mes).slice(0, 7), i = meses.indexOf(ym);
      if (i < 0) return;
      const f = por.get(x.ingrediente) || { n: x.ingrediente, g: meses.map(() => 0), v: meses.map(() => 0) };
      f.g[i] += Number(x.gramos) || 0; f.v[i] += Number(x.valor) || 0;
      por.set(x.ingrediente, f);
    });
    const filas = Array.from(por.values()).sort((a, b) => a.n.localeCompare(b.n, 'es'));
    const k = V === 'mat' ? 'g' : 'v';
    const fmt = v => V === 'mat' ? num(v, 0) : (v ? _pppFmt(v, 'c') : '—');
    const tot = meses.map((m, i) => filas.reduce((a, f) => a + f[k][i], 0));
    cuerpo = `<table style="border-collapse:collapse;width:100%"><thead>${encab('Total año')}</thead><tbody>
      ${filas.map(f => `<tr><td style="${CEL};white-space:nowrap">${pmEsc(f.n)}</td>${meses.map((m, i) => `<td style="${CEL}${MONO}${f[k][i] ? '' : ';color:#94A3B8'}">${fmt(f[k][i])}</td>`).join('')}<td style="${CEL}${MONO};font-weight:700">${fmt(f[k].reduce((a, b) => a + b, 0))}</td></tr>`).join('') || `<tr><td colspan="14" style="padding:14px;color:var(--cream2)">Esta corrida no tiene materiales.</td></tr>`}
      <tr style="background:#F1F5F9;font-weight:700"><td style="${CEL}">Total</td>${tot.map(v => `<td style="${CEL}${MONO}">${fmt(v)}</td>`).join('')}<td style="${CEL}${MONO}">${fmt(tot.reduce((a, b) => a + b, 0))}</td></tr></tbody></table>`;
  } else {
    const campo = V === 'ven' ? 'ventas' : V === 'inv' ? 'inv_final' : 'produccion';
    const prods = new Map();
    D.prod.forEach(x => { if (!prods.has(x.producto_id)) prods.set(x.producto_id, { id: x.producto_id, codigo: x.codigo, nombre: x.nombre, v: meses.map(() => 0) }); });
    D.prod.forEach(x => { const i = meses.indexOf(String(x.mes).slice(0, 7)); if (i >= 0) prods.get(x.producto_id).v[i] = Number(x[campo]) || 0; });
    const grupos = _pprGrupos(Array.from(prods.values()));
    const suma = f => V === 'inv' ? (f.v[11] || 0) : f.v.reduce((a, b) => a + b, 0);
    const tot = meses.map((m, i) => Array.from(prods.values()).reduce((a, f) => a + f.v[i], 0));
    cuerpo = `<table style="border-collapse:collapse;width:100%"><thead>${encab(V === 'inv' ? 'Cierre' : 'Total año')}</thead><tbody>
      ${grupos.map(g => `<tr style="background:#F1F5F9"><td style="${CEL};font-weight:600" colspan="14">${pmEsc(g.nombre)}</td></tr>
        ${g.prods.map(p => `<tr><td style="${CEL};white-space:nowrap">${pmEsc(p.nombre)}</td>${p.v.map(v => `<td style="${CEL}${MONO}${v ? '' : ';color:#94A3B8'}">${num(v)}</td>`).join('')}<td style="${CEL}${MONO};font-weight:700">${num(suma(p))}</td></tr>`).join('')}`).join('') || `<tr><td colspan="14" style="padding:14px;color:var(--cream2)">Esta corrida no tiene producción.</td></tr>`}
      <tr style="background:#F1F5F9;font-weight:700"><td style="${CEL}">Total</td>${tot.map(v => `<td style="${CEL}${MONO}">${num(v)}</td>`).join('')}<td style="${CEL}${MONO}">${num(V === 'inv' ? tot[11] : tot.reduce((a, b) => a + b, 0))}</td></tr></tbody></table>`;
  }
  const T = pppTotales(D.mes);
  const opt = cors.map(c => `<option value="${c.id}" ${c.id === cor.id ? 'selected' : ''}>V${c.version}${c.version === 1 ? ' · original' : ''} · ${_pppFecha(String(c.created_at).slice(0, 10))}</option>`).join('');
  return `<div class="card"><div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-bottom:8px">
      <label style="font-size:12px">Versión <select style="${_PPP_INP}" onchange="pprSetCor(this.value)">${opt}</select></label>
      ${btn('prod', 'Producción (un)')} ${btn('ven', 'Ventas (un)')} ${btn('inv', 'Inventario final (un)')} ${btn('mat', 'Materiales (g)')} ${btn('matcr', 'Materiales (₡)')} ${btn('abc', '📊 ABC de compras')}
      <span style="flex:1"></span>${pmOrdenSelHTML('matriz', 'codigo', 'pprOrden')}</div>
    <div style="display:flex;gap:18px;flex-wrap:wrap;font-size:12px;margin-bottom:8px">
      <div><span style="color:var(--cream2)">Unidades a producir en el año</span><br><b>${_pppFmt(T.produccion_un, 'n')}</b></div>
      <div><span style="color:var(--cream2)">Compras de materia prima (precio del trimestre)</span><br><b>${_pppFmt(T.compras_mp, 'c')}</b></div>
      <div><span style="color:var(--cream2)">Producción a costo estándar de fábrica</span><br><b>${_pppFmt(T.costo_std_prod, 'c')}</b></div></div>
    <div style="overflow-x:auto">${cuerpo}</div>
    <div style="font-size:11px;color:var(--cream2);margin-top:8px">Producción = venta del Budget + inventario final que pide la política de cada pan (días, la misma del MPS) − inventario inicial. Las compras son lo que consume esa producción (reposición inmediata), valoradas al precio estándar del trimestre de cada mes. 🔒 = mes congelado de la versión anterior. Es una foto de la corrida: no cambia si luego se mueven el Budget o las recetas.</div></div>`;
}
