// costos_compras.js — Módulo de Costos · Compras de materiales y nómina estimada (desde el Budget de ventas)
// Prefijo cst (cstCom = compras; cstNom = nómina estimada)
// Depende de costos_budget.js (matriz de 12 meses, cstBudCalcular), costos_rutas.js (productos), costos_laboral.js
// (nómina) y del recetario (pmCostoReceta, _sbRecLista, _sbResolveIng).
//
// DISEÑO: SOLO LECTURA. No crea tablas ni escribe nada.
//   · Compras: explota la receta de cada producto (con sus subrecetas, rellenos y la merma de cada receta) hasta los
//     ingredientes. Cada pieza lleva la cantidad de ingredientes de su receta escalada a su peso (peso del producto ÷ masa de la receta),
//     igual que el costo de materiales de los reportes. Unidades del Budget × ingredientes por pieza = lo que hay que comprar cada mes.
//   · Nómina: mano de obra directa (HH del Budget × tasa de MOD por HH, que sale de los factores de asignación de la nómina)
//     + nómina fija (producción no absorbida, capacidad ociosa, apoyo, administración, mercadeo y venta). La nómina es la del período en Costo laboral.

let _cstComVer = 'kg';   // 'kg' | 'cr'

// ── Explosión de una receta hasta ingredientes (puro) ───────
function _cstComSumar(out, ing, g, factor, esAddon) {
  if (!(g > 0)) return;
  const i = esAddon ? pmAddonIng(ing) : _sbResolveIng(ing);
  const nombre = (i && i.nombre) || ing.productName || ing.manualName || ing.ingrediente || '(sin nombre)';
  const key = i ? (i.id || i.nombre) : nombre;
  const cpg = i && i.price && i.qty ? i.price / i.qty : 0;
  const e = out.get(key) || { nombre, g: 0, cpg };
  e.g += g * factor;
  if (!e.cpg && cpg) e.cpg = cpg;
  out.set(key, e);
}

// Gramos de cada ingrediente para hacer la receta r a su masa base; factor = multiplicador heredado (merma de las recetas padre)
function _cstComExplotar(r, targetMass, out, factor, visited) {
  const raiz = !visited;   // la merma se aplica una sola vez: la de la receta de arriba (igual que pmCostoReceta)
  visited = visited || new Set();
  if (r.code && visited.has(r.code)) return;
  if (r.code) visited = new Set([...visited, r.code]);
  const baseFlourPct = (r.flour || []).reduce((a, i) => a + (parseFloat(i.pct) || 0), 0);
  const otherPct = (r.other || []).reduce((a, i) => a + (parseFloat(i.pct) || 0), 0);
  const subsPct = (r.subrecs || []).reduce((a, s) => s.gFijos > 0 ? a : (parseFloat(s.pct) || 0) + a, 0);
  const totalPct = baseFlourPct + otherPct + subsPct;
  const refMass = targetMass || r.totalMass || 1000;
  const flourW = totalPct > 0 ? refMass * 100 / totalPct : refMass;
  const mf = raiz ? pmFactorMerma(r.merma || 0) : 1;
  (r.flour || []).forEach(ing => _cstComSumar(out, ing, flourW * (parseFloat(ing.pct) || 0) / 100, factor * mf, false));
  (r.other || []).forEach(ing => _cstComSumar(out, ing, flourW * (parseFloat(ing.pct) || 0) / 100, factor * mf, false));
  (r.subrecs || []).forEach(sub => {
    const ref = (_sbRecLista() || []).find(x => x.code === sub.recId);
    if (!ref) return;
    const subMass = sub.gFijos > 0 ? sub.gFijos : (sub.pct > 0 ? flourW * sub.pct / 100 : 0);
    if (subMass > 0) _cstComExplotar(ref, subMass, out, factor * mf, visited);
  });
  (r.addons || []).forEach(addon => {
    if (addon.ingrediente) {
      if (addon.gPorUnidad) _cstComSumar(out, addon, addon.gPorUnidad * (r.units || 1), factor, true);   // relleno: sin merma
      return;
    }
    const ref = (_sbRecLista() || []).find(x => x.code === addon.recId);
    if (!ref || !addon.gPorUnidad) return;
    _cstComExplotar(ref, addon.gPorUnidad * (r.units || 1), out, factor, visited);
  });
}

// Ingredientes de UNA pieza del producto: Map key → { nombre, g, cpg }  |  { motivo } si no se puede
function cstComIngredientesPieza(p, cache) {
  if (!p.receta_cod) return { motivo: 'no tiene receta ligada' };
  const r = (_sbRecLista() || []).find(x => x.code === p.receta_cod);
  if (!r) return { motivo: 'la receta ' + p.receta_cod + ' no existe' };
  const peso = Number(p.peso_g) > 0 ? Number(p.peso_g) : 0;
  if (!(peso > 0)) return { motivo: 'no tiene peso' };
  const c = pmCostoReceta(r, undefined, undefined, cache);
  if (!c || !(c.mass > 0)) return { motivo: 'la receta no tiene masa' };
  const out = new Map();
  _cstComExplotar(r, undefined, out, peso / pmMasaVendida(r, c.mass));
  return { mapa: out };
}

// Cálculo de compras: ingredientes × meses
function cstComCalcular() {
  const meses = _cstBudMeses();
  const cache = new Map();
  const ings = new Map();   // key → { nombre, cpg, g: [12] }
  const sinReceta = [];
  _cstRutProd.forEach(p => {
    const tieneUn = meses.some(m => _cstBudUn(p.id, m) > 0);
    if (!tieneUn) return;
    const x = cstComIngredientesPieza(p, cache);
    if (!x.mapa) { sinReceta.push({ p, motivo: x.motivo }); return; }
    x.mapa.forEach((e, k) => {
      const fila = ings.get(k) || { nombre: e.nombre, cpg: e.cpg, g: meses.map(() => 0) };
      if (!fila.cpg && e.cpg) fila.cpg = e.cpg;
      meses.forEach((m, i) => { fila.g[i] += e.g * _cstBudUn(p.id, m); });
      ings.set(k, fila);
    });
  });
  const filas = Array.from(ings.values()).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  // Precio de cada mes: el fijado para su trimestre (Políticas y parámetros del presupuesto); si no hay, el último
  // trimestre fijado antes y, si tampoco, el precio actual del maestro (f.cpg).
  const conTri = typeof pppCpgMes === 'function';
  filas.forEach(f => {
    f.cpgMes = meses.map(m => conTri ? pppCpgMes(f.nombre, m, f.cpg) : { cpg: f.cpg, origen: 'maestro' });
    f.variaPrecio = f.cpgMes.some(x => x.cpg !== f.cpgMes[0].cpg);
    f.dePrecioTri = f.cpgMes.some(x => x.origen !== 'maestro');
  });
  const costoMes = meses.map((m, i) => filas.reduce((a, f) => a + f.g[i] * f.cpgMes[i].cpg, 0));
  const sinPrecio = filas.filter(f => f.cpgMes.every(x => !(x.cpg > 0)));
  return { meses, filas, costoMes, sinReceta, sinPrecio };
}

// ── Pantalla de compras ─────────────────────────────────────
async function cstComInit() {
  try { _cstBudInicio = localStorage.getItem(CST_BUD_LS) || _cstBudInicio; } catch (e) { /* ok */ }
  if (!/^\d{4}-\d{2}$/.test(_cstBudInicio)) _cstBudInicio = _cstBudMesHoy();
  if (!(await cstBudAsegurarCostos())) return;
  await cstBudCargarDatos();
  if (typeof pppCargarPrecios === 'function') { try { await pppCargarPrecios(); } catch (e) { console.warn('[cstComInit] precios por trimestre', e.message); } }
  const ini = document.getElementById('cstcom-inicio');
  if (ini) ini.value = _cstBudInicio;
  await cstComCargarAprobado();
  cstComRender();
}

// ── Consumo congelado de la versión aprobada ────────────────
let _cstComApr = null, _cstComVivo = false;

async function cstComCargarAprobado() {
  _cstComApr = null;
  const anio = Number(String(_cstBudInicio).slice(0, 4));
  try {
    const rev = ((await pmDB.get('pres_revision', {}, `*&anio=eq.${anio}&estado=eq.aprobada&anulada=eq.false&order=version.desc&limit=1`)) || [])[0];
    if (!rev) return;
    const cor = ((await pmDB.get('pres_corrida', {}, `*&revision_id=eq.${rev.id}&limit=1`)) || [])[0];
    if (!cor) return;
    const mat = (await pmDB.get('pres_corrida_mat', {}, `*&corrida_id=eq.${cor.id}&limit=10000`)) || [];
    const emp = (await pmDB.get('pres_corrida_emp', {}, `*&corrida_id=eq.${cor.id}&limit=10000`)) || [];
    _cstComApr = { anio, version: rev.version, mat, emp };
  } catch (e) { console.warn('[cstCom] presupuesto aprobado', e.message); }
}

function cstComVivo(v) { _cstComVivo = !!v; cstComRender(); }

// Filas de pres_corrida_mat → la misma forma que devuelve cstComCalcular (puro)
function cstComDeCorrida(filasMat, anio) {
  const meses = Array.from({ length: 12 }, (x, i) => anio + '-' + String(i + 1).padStart(2, '0'));
  const m = new Map();
  (filasMat || []).forEach(x => {
    const i = meses.indexOf(String(x.mes).slice(0, 7));
    if (i < 0) return;
    const f = m.get(x.ingrediente) || { nombre: x.ingrediente, g: meses.map(() => 0), cpgMes: meses.map(() => ({ cpg: 0 })) };
    f.g[i] += Number(x.gramos) || 0;
    f.cpgMes[i] = { cpg: Number(x.precio_g) || 0 };
    m.set(x.ingrediente, f);
  });
  const filas = Array.from(m.values()).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  filas.forEach(f => {
    const p = f.cpgMes.filter(x => x.cpg > 0);
    f.variaPrecio = p.some(x => x.cpg !== p[0].cpg);
    f.dePrecioTri = true;
    f.precioRef = p.length ? p[0].cpg : 0;
  });
  return { meses, filas, costoMes: meses.map((x, i) => filas.reduce((a, f) => a + f.g[i] * f.cpgMes[i].cpg, 0)), sinReceta: [], sinPrecio: [] };
}

// Tabla de consumo de empaque congelado
function cstComEmpHtml(apr, meses, th, td) {
  const m = new Map();
  apr.emp.forEach(x => {
    const i = meses.indexOf(String(x.mes).slice(0, 7));
    if (i < 0) return;
    const f = m.get(x.empaque) || { q: meses.map(() => 0), v: meses.map(() => 0) };
    f.q[i] += Number(x.cantidad) || 0; f.v[i] += Number(x.valor) || 0;
    m.set(x.empaque, f);
  });
  if (!m.size) return '';
  const sum = a => a.reduce((s, x) => s + x, 0);
  const tot = meses.map((x, i) => Array.from(m.values()).reduce((a, f) => a + f.v[i], 0));
  return `<div style="font-weight:700;margin:14px 0 6px">Empaque (unidades)</div><div style="overflow-x:auto"><table style="border-collapse:collapse;width:100%;font-size:12px"><thead><tr style="border-bottom:1px solid var(--bdr)"><th style="${th};text-align:left">Empaque</th>${meses.map(x => `<th style="${th}">${pmEsc(_cstBudMesTxt(x))}</th>`).join('')}<th style="${th}">Total año</th></tr></thead><tbody>` +
    Array.from(m.keys()).sort((a, b) => a.localeCompare(b, 'es')).map(k => `<tr style="border-bottom:1px solid var(--bdr)"><td style="padding:4px 8px">${pmEsc(k)}</td>${m.get(k).q.map(q => `<td style="${td}">${q > 0 ? _cstNum(q, 0) : '—'}</td>`).join('')}<td style="${td};font-weight:700">${_cstNum(sum(m.get(k).q), 0)}</td></tr>`).join('') +
    `<tr style="font-weight:700"><td style="padding:6px 8px">Total empaque (₡)</td>${tot.map(v => `<td style="${td}">${v > 0 ? cstMoney(v, 0) : '—'}</td>`).join('')}<td style="${td}">${cstMoney(sum(tot), 0)}</td></tr></tbody></table></div>`;
}

function cstComSetInicio(v) {
  if (!/^\d{4}-\d{2}$/.test(v || '')) return;
  _cstBudInicio = v;
  try { localStorage.setItem(CST_BUD_LS, v); } catch (e) { /* ok */ }
  cstComCargarAprobado().then(cstComRender);
}

function cstComVer(v) { _cstComVer = v === 'cr' ? 'cr' : 'kg'; cstComRender(); }

function cstComRender() {
  const tabla = document.getElementById('cstcom-tabla');
  if (!tabla) return;
  if (typeof _sbRecLista !== 'function' || typeof pmCostoReceta !== 'function') { tabla.innerHTML = _cstPh('🛒', 'Las recetas todavía no están cargadas'); return; }
  const apr = _cstComApr && !_cstComVivo && _cstComApr.mat.length ? _cstComApr : null;
  const r = apr ? cstComDeCorrida(apr.mat, apr.anio) : cstComCalcular();
  const vkg = _cstComVer === 'kg';
  const th = 'padding:6px 8px;text-align:right;font-size:11px;white-space:nowrap';
  const td = 'padding:4px 8px;text-align:right';
  const fmtV = (g, cpg) => vkg ? (g > 0 ? _cstNum(g / 1000, 2) : '—') : (g > 0 && cpg > 0 ? cstMoney(g * cpg, 0) : '—');
  const hayTri = r.filas.some(f => f.dePrecioTri);
  const totalAnio = r.costoMes.reduce((a, x) => a + x, 0);
  const stat = (t, v, s) => `<div class="stat"><div class="stat-lbl">${t}</div><div class="stat-val" style="font-size:17px">${v}</div>${s ? `<div class="stat-sub">${s}</div>` : ''}</div>`;
  const mayor = r.costoMes.reduce((b, x, i) => x > b.v ? { v: x, i } : b, { v: 0, i: 0 });
  const stats = document.getElementById('cstcom-stats');
  if (stats) stats.innerHTML = stat('Materiales del año', cstMoney(totalAnio, 0), (hayTri ? 'al precio fijado de cada trimestre' : 'al precio actual de cada ingrediente')) +
    stat('Promedio mensual', cstMoney(totalAnio / 12, 0), '') +
    stat('Mes de más compra', mayor.v > 0 ? cstMoney(mayor.v, 0) : '—', mayor.v > 0 ? _cstBudMesTxt(r.meses[mayor.i]) : '') +
    stat('Ingredientes', String(r.filas.length), 'distintos en el año');
  const av = document.getElementById('cstcom-avisos');
  if (av) {
    const L = [];
    if (r.sinReceta.length) L.push(`⚠ ${r.sinReceta.length} producto${r.sinReceta.length === 1 ? '' : 's'} del Budget no entra${r.sinReceta.length === 1 ? '' : 'n'} en las compras: ${r.sinReceta.map(x => x.p.nombre + ' (' + x.motivo + ')').join(', ')}`);
    if (r.sinPrecio.length) L.push(`⚠ Sin precio en el maestro de ingredientes ni fijado por trimestre (su costo sale en cero): ${r.sinPrecio.map(f => f.nombre).join(', ')}`);
    av.innerHTML = L.length ? `<div class="card" style="border-color:var(--amber,#B45309)">${L.map(x => `<div style="font-size:12px;margin:3px 0">${pmEsc(x)}</div>`).join('')}</div>` : '';
  }
  let html = `<div style="overflow-x:auto"><table style="border-collapse:collapse;width:100%;font-size:12px"><thead><tr style="border-bottom:1px solid var(--bdr)"><th style="${th};text-align:left">Ingrediente</th>` +
    r.meses.map(m => `<th style="${th}">${pmEsc(_cstBudMesTxt(m))}</th>`).join('') + `<th style="${th}">Total año</th><th style="${th}">₡ / kg</th></tr></thead><tbody>`;
  if (!r.filas.length) html += `<tr><td colspan="${r.meses.length + 3}" style="padding:14px;color:var(--cream2)">El Budget de ventas todavía no tiene unidades con receta. Cargalas en 📈 Budget de ventas.</td></tr>`;
  r.filas.forEach(f => {
    const tot = f.g.reduce((a, x) => a + x, 0);
    html += `<tr style="border-bottom:1px solid var(--bdr)"><td style="padding:4px 8px;text-align:left">${pmEsc(f.nombre)}</td>` +
      f.g.map((g, i) => `<td style="${td}">${fmtV(g, f.cpgMes[i].cpg)}</td>`).join('') +
      `<td style="${td};font-weight:700">${vkg ? fmtV(tot, 0) : (tot > 0 ? cstMoney(f.g.reduce((a, g, i) => a + g * f.cpgMes[i].cpg, 0), 0) : '—')}</td>` +
      `<td style="${td}" ${f.variaPrecio ? 'title="El precio cambia de un trimestre a otro: se muestra el del primer mes"' : ''}>${(f.precioRef || f.cpgMes[0].cpg) > 0 ? cstMoney((f.precioRef || f.cpgMes[0].cpg) * 1000, 2) + (f.variaPrecio ? ' *' : '') : '—'}</td></tr>`;
  });
  html += `<tr style="font-weight:700"><td style="padding:6px 8px;text-align:left">Total materiales (₡)</td>` +
    r.costoMes.map(x => `<td style="${td}">${x > 0 ? cstMoney(x, 0) : '—'}</td>`).join('') + `<td style="${td}">${cstMoney(totalAnio, 0)}</td><td></td></tr></tbody></table></div>`;
  const aviso = !_cstComApr ? '' : `<div class="card" style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;font-size:12px"><b>${apr ? '🔒 Consumo presupuestado V' + apr.version + ' · ' + apr.anio + ' (aprobado, congelado)' : '⚙️ Cálculo en vivo con las recetas y precios de hoy (no es el presupuesto aprobado)'}</b><button class="btn btn-sm btn-out" onclick="cstComVivo(${apr ? 'true' : 'false'})">${apr ? 'Ver cálculo en vivo' : 'Ver presupuesto aprobado'}</button></div>`;
  tabla.innerHTML = aviso + html + (apr ? cstComEmpHtml(apr, r.meses, th, td) : '');
  const b1 = document.getElementById('cstcom-v-kg'), b2 = document.getElementById('cstcom-v-cr');
  if (b1) b1.className = 'btn btn-sm ' + (vkg ? 'btn-gold' : 'btn-out');
  if (b2) b2.className = 'btn btn-sm ' + (vkg ? 'btn-out' : 'btn-gold');
}

// ═══ Nómina estimada ════════════════════════════════════════
// Nómina presupuestada = lo que se aplica a la producción (mano de obra directa) + lo fijo.
//   · Directa: las HH que pide el Budget × la tasa de MOD por HH de cada departamento (los factores de asignación de la nómina).
//   · Fija de producción: la nómina asignada a producción que el Budget no absorbe (equipo pagado de más), más la capacidad ociosa que quede sin usar
//     (las HH directas que pasan de las productivas se cubren con horas ociosas: salen de la ociosa, no se suman).
//   · Apoyo (MOI) y administración / mercadeo / venta: nómina fija del período.
// Si el Budget pide más de lo que la nómina de producción cubre, lo que sobra se valora a la misma tasa (horas a sumar).
// Devuelve null si faltan tarifas / período
function cstNomCalcular() {
  const c = cstBudCalcular();
  if (!c.hayTarifas || !c.per) return null;
  const n = c.mesesPer || 1;
  const hhProdMes = c.hhProd / n, hhOciMes = c.hhOciosa / n;
  const hhEquipo = hhProdMes + hhOciMes;
  const rs = cstLabResumen();
  const poolMod = c.modPool / n;                 // nómina asignada a departamentos productivos, por mes
  const ociosa = rs.tot.OCIOSA / n;
  const apoyo = rs.tot.MOI / n;
  const admin = rs.tot.GASTO / n;
  const tasaHH = hhProdMes > 0 ? poolMod / hhProdMes : 0;
  const prodNom = poolMod + ociosa;               // nómina de producción cargada (base de la proporción de mantenimiento)
  const filas = c.porMes.map(x => {
    // Directa = todas las HH del Budget × tasa de MOD. Lo que pasa de las HH productivas se toma de la capacidad ociosa
    // (horas ya pagadas): sale de la ociosa, no se suma. Solo lo que pasa de todo el equipo es nómina nueva.
    const directa = x.modAp;
    const sobre = Math.max(0, x.modAp - poolMod);          // directa que excede la nómina de producción
    const deOciosa = Math.min(ociosa, sobre);               // la parte que se cubre con horas ociosas
    const sobra = Math.max(0, sobre - ociosa);              // lo que excede a todo el equipo: nómina a sumar
    const fijaProd = Math.max(0, poolMod - x.modAp);        // nómina de producción que el Budget no absorbe
    const ociosaRest = ociosa - deOciosa;
    const ocup = hhEquipo > 0 ? x.hh / hhEquipo * 100 : null;
    const extra = Math.max(0, x.hh - hhEquipo);
    // Regla de Víctor (9 dic 2026): la nómina presupuestada es estrictamente variable = directa (HH × tarifa) + mantenimiento
    // (directa × proporción de tiempo de apoyo del reparto). Sin fija de producción, ociosa ni nómina de venta/mercadeo/administración.
    const mant = prodNom > 0 ? directa * apoyo / prodNom : 0;
    return { ym: x.ym, un: x.un, kg: x.kg, hh: x.hh, ocup, extra, directa, fijaProd, ociosa: ociosaRest, deOciosa, apoyo, admin, sobra, mant, nominaPres: directa + mant, nomina: directa + fijaProd + ociosaRest + apoyo + admin };
  });
  return { per: c.per, filas, hhEquipo, hhProdMes, hhOciMes, poolMod, ociosa, apoyo, admin, tasaHH, prodNom, propMant: prodNom > 0 ? apoyo / prodNom : 0, nominaMes: poolMod + ociosa + apoyo + admin };
}

async function cstNomInit() {
  try { _cstBudInicio = localStorage.getItem(CST_BUD_LS) || _cstBudInicio; } catch (e) { /* ok */ }
  if (!/^\d{4}-\d{2}$/.test(_cstBudInicio)) _cstBudInicio = _cstBudMesHoy();
  if (!(await cstBudAsegurarCostos())) return;
  await cstBudCargarDatos();
  cstPerLlenarSelectId('cstnom-periodo', '— Sin períodos —');
  const ini = document.getElementById('cstnom-inicio');
  if (ini) ini.value = _cstBudInicio;
  cstNomRender();
}

function cstNomSetInicio(v) {
  if (!/^\d{4}-\d{2}$/.test(v || '')) return;
  _cstBudInicio = v;
  try { localStorage.setItem(CST_BUD_LS, v); } catch (e) { /* ok */ }
  cstNomRender();
}

async function cstNomElegirPer(id) {
  _cstPerSel = id || '';
  try { localStorage.setItem(CST_PER_LS, _cstPerSel); } catch (e) { /* ok */ }
  await cstTasCargar();
  cstNomRender();
}

function cstNomRender() {
  const tabla = document.getElementById('cstnom-tabla');
  if (!tabla) return;
  const stats = document.getElementById('cstnom-stats');
  const r = cstNomCalcular();
  if (!r) {
    if (stats) stats.innerHTML = '';
    tabla.innerHTML = _cstPh('👷', 'Elegí un período con nómina y tarifas para medir las horas del equipo');
    return;
  }
  const th = 'padding:6px 8px;text-align:right;font-size:11px;white-space:nowrap';
  const td = 'padding:5px 8px;text-align:right';
  const colorOcup = o => o === null ? '' : o > 100 ? 'var(--red)' : o > CST_PLN_OK ? '#B45309' : 'var(--green,#2e7d32)';
  const stat = (t, v, s) => `<div class="stat"><div class="stat-lbl">${t}</div><div class="stat-val" style="font-size:17px">${v}</div>${s ? `<div class="stat-sub">${s}</div>` : ''}</div>`;
  const conExtra = r.filas.filter(f => f.sobra > 0.5);
  const totDir = r.filas.reduce((a, f) => a + f.directa, 0), totMan = r.filas.reduce((a, f) => a + f.mant, 0);
  if (stats) stats.innerHTML = stat('Nómina presupuestada · 12 meses', cstMoney(totDir + totMan, 0), 'directa + mantenimiento, estrictamente variable') +
    stat('Tarifa por HH directa', '₡' + _cstNum(r.tasaHH, 2), `${_cstNum(r.hhProdMes, 1)} HH productivas al mes · período ${pmEsc(r.per.inicio)}`) +
    stat('Mantenimiento sobre la directa', _cstNum(r.propMant * 100, 1) + ' %', 'proporción de tiempo de apoyo del reparto de Personal') +
    stat('Nómina cargada (referencia)', cstMoney(r.nominaMes, 0), 'no se presupuesta: se paga por horas trabajadas') +
    stat('Meses que piden más de lo cargado', String(conExtra.length), conExtra.length ? 'el Budget exige más horas que todo el equipo' : 'la nómina actual alcanza');
  let html = `<div style="overflow-x:auto"><table style="border-collapse:collapse;width:100%;font-size:12px"><thead><tr style="border-bottom:1px solid var(--bdr)"><th style="${th};text-align:left">Mes</th><th style="${th}">Kg de masa</th><th style="${th}">HH del Budget</th><th style="${th}">Ocupación</th><th style="${th}" title="HH del Budget × tarifa por HH">Directa aplicada</th><th style="${th}" title="Directa × proporción de tiempo de apoyo">Mantenimiento (variable)</th><th style="${th}">Nómina presupuestada</th></tr></thead><tbody>`;
  r.filas.forEach(f => {
    html += `<tr style="border-bottom:1px solid var(--bdr)"><td style="${td};text-align:left">${pmEsc(_cstBudMesTxt(f.ym))}</td><td style="${td}">${_cstNum(f.kg, 1)}</td><td style="${td}">${_cstNum(f.hh, 1)}</td>` +
      `<td style="${td};color:${colorOcup(f.ocup)};font-weight:700">${f.ocup === null ? '—' : _cstNum(f.ocup, 1) + ' %'}</td><td style="${td}">${cstMoney(f.directa, 0)}</td><td style="${td}">${cstMoney(f.mant, 0)}</td><td style="${td};font-weight:700">${cstMoney(f.nominaPres, 0)}</td></tr>`;
  });
  html += `<tr style="font-weight:700;border-top:2px solid var(--bdr)"><td style="${td};text-align:left">Total</td><td style="${td}">${_cstNum(r.filas.reduce((a, f) => a + f.kg, 0), 1)}</td><td style="${td}">${_cstNum(r.filas.reduce((a, f) => a + f.hh, 0), 1)}</td><td style="${td}"></td><td style="${td}">${cstMoney(totDir, 0)}</td><td style="${td}">${cstMoney(totMan, 0)}</td><td style="${td}">${cstMoney(totDir + totMan, 0)}</td></tr>`;
  html += '</tbody></table></div>';
  tabla.innerHTML = html;
}
