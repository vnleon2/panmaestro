// costos_varmat.js — Módulo de Costos · Variaciones de costo · Consumo de materiales contra el Budget
// Prefijo cst (cstVm)
// Depende de costos_reportes.js (cstRepMateriales: costo estándar de materiales por pieza), costos_budget.js (Budget de ventas,
// categorías de mercadeo, ventas reales por mes) y pm_picker.js (orden por código / nombre).
//
// DISEÑO (costo estándar, variación de volumen de materiales):
//   · Presupuesto de materiales = costo estándar unitario de materiales × unidades del Budget del mes.
//   · Consumo estándar          = costo estándar unitario de materiales × unidades reales (venta real = producción).
//   · Variación de volumen      = consumo estándar − presupuesto   (positiva = se consumió más de lo presupuestado → rojo).
// Materiales = solo la receta (sin empaque). El costo estándar unitario es el de la receta × peso (con merma), igual que
// Reportes de costo. Compras y variación de precio de compra: pendientes (no hay libro de compras).
// La pantalla calcula sin la tabla; «Guardar el mes» deja la foto en cost_variacion_materiales (sql_costos_varmat.sql).
// Clasificación: categoría de mercadeo y debajo los productos (por defecto por código, o por nombre).

let _cstVmMes = '';        // 'AAAA-MM'
let _cstVmReal = {};       // producto_id → unidades reales del mes
let _cstVmFilas = [];      // resultado calculado
let _cstVmGuardado = null; // { n, fecha } del mes ya guardado, si hay

function _cstVmMesTxt(ym) {
  const N = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  return N[parseInt(ym.slice(5, 7), 10) - 1] + ' ' + ym.slice(0, 4);
}

// Mes por defecto: el mes anterior (último mes completo)
function _cstVmMesDefecto() { return _cstBudSumarMes(pmHoy().slice(0, 7), -1); }

async function cstVmInit() {
  if (!(await cstBudAsegurarCostos())) return;
  await cstBudCargarDatos();
  if (typeof cstEmpCargarMaestros === 'function') { try { await cstEmpCargarMaestros(); } catch (e) { /* el empaque no entra aquí */ } }
  if (!/^\d{4}-\d{2}$/.test(_cstVmMes)) _cstVmMes = _cstVmMesDefecto();
  cstVmLlenarMeses();
  await cstVmCargarMes();
}

function cstVmLlenarMeses() {
  const sel = document.getElementById('cstvm-mes');
  if (!sel) return;
  const hoy = pmHoy().slice(0, 7);
  const lista = [];
  for (let i = 12; i >= -1; i--) lista.push(_cstBudSumarMes(hoy, -i));
  if (!lista.includes(_cstVmMes)) lista.push(_cstVmMes);
  sel.innerHTML = lista.sort().reverse().map(ym => `<option value="${ym}" ${ym === _cstVmMes ? 'selected' : ''}>${pmEsc(_cstVmMesTxt(ym))}</option>`).join('');
}

async function cstVmElegirMes(ym) {
  _cstVmMes = ym;
  await cstVmCargarMes();
}

async function cstVmCargarMes() {
  _cstVmReal = {};
  try {
    const por = await cstRealPorMes(_cstVmMes, _cstBudSumarMes(_cstVmMes, 1));
    _cstVmReal = por[_cstVmMes] || {};
  } catch (e) { console.warn('[cstVmCargarMes]', e.message); pmToast('⚠️ No se pudieron leer las ventas reales del mes', 'err'); }
  _cstVmGuardado = null;
  try {
    const g = await pmDB.get('cost_variacion_materiales', { mes: _cstVmMes + '-01' });
    if (g && g.length) _cstVmGuardado = { n: g.length, fecha: g.map(x => x.updated_at).sort().pop() };
  } catch (e) { /* sin la tabla: la pantalla igual calcula */ }
  cstVmRender();
}

// Cálculo (puro): una fila por producto con presupuesto o consumo
function cstVmCalcular() {
  const cache = new Map();
  const filas = [];
  _cstRutProd.forEach(p => {
    const bud = _cstBudUn(p.id, _cstVmMes);
    const real = Number(_cstVmReal[p.id]) || 0;
    if (!(bud > 0) && !(real > 0)) return;
    const m = cstRepMateriales(p, typeof _cstRutaDe === 'function' ? _cstRutaDe(p.id) : null, cache);
    const cu = m.ok ? m.matPz : null;
    const presupuesto = cu !== null ? cu * bud : 0;
    const consumo = cu !== null ? cu * real : 0;
    filas.push({ p, bud, real, cu, presupuesto, consumo, varia: consumo - presupuesto, aviso: m.ok ? '' : m.motivo });
  });
  return filas;
}

function _cstVmGrupos(filas) {
  const modo = pmOrdenGet('varmat', 'codigo');
  const orden = pmOrdenarProds(filas, modo, f => f.p.codigo, f => f.p.nombre);
  const grupos = [];
  const usadas = new Set();
  _cstBudCats.forEach(c => {
    const lst = orden.filter(f => _cstBudProdCat[f.p.id] === c.id);
    if (lst.length) { grupos.push({ nombre: c.nombre, filas: lst }); lst.forEach(f => usadas.add(f.p.id)); }
  });
  const resto = orden.filter(f => !usadas.has(f.p.id));
  if (resto.length) grupos.push({ nombre: 'Sin categoría de mercadeo', filas: resto });
  grupos.forEach(g => {
    g.bud = g.filas.reduce((a, f) => a + f.bud, 0);
    g.real = g.filas.reduce((a, f) => a + f.real, 0);
    g.presupuesto = g.filas.reduce((a, f) => a + f.presupuesto, 0);
    g.consumo = g.filas.reduce((a, f) => a + f.consumo, 0);
    g.varia = g.consumo - g.presupuesto;
  });
  return grupos;
}

function cstVmOrden(v) { pmOrdenSet('varmat', v); cstVmRender(); }

function cstVmRender() {
  const tabla = document.getElementById('cstvm-tabla');
  if (!tabla) return;
  const stats = document.getElementById('cstvm-stats');
  const av = document.getElementById('cstvm-avisos');
  const ord = document.getElementById('cstvm-orden'); if (ord) ord.innerHTML = pmOrdenSelHTML('varmat', 'codigo', 'cstVmOrden');
  const filas = cstVmCalcular();
  _cstVmFilas = filas;
  const M = x => (Math.abs(x) < 0.5 ? '—' : cstMoney(Math.round(x), 0));
  const U = x => (Math.abs(x) < 0.005 ? '—' : _cstNum(x, 0));
  const col = v => (Math.abs(v) < 0.5 ? '' : v > 0 ? 'color:#b91c1c;' : 'color:#15803d;');   // consumir de más = rojo
  const PC = v => (v === null ? '—' : (v > 0 ? '+' : '') + _cstNum(v, 1) + ' %');
  const th = 'padding:6px 8px;text-align:right;font-size:11px;white-space:nowrap';
  const td = 'padding:4px 8px;text-align:right';
  const stat = (t, v, s) => `<div class="stat"><div class="stat-lbl">${t}</div><div class="stat-val" style="font-size:17px">${v}</div>${s ? `<div class="stat-sub">${s}</div>` : ''}</div>`;
  const pres = filas.reduce((a, f) => a + f.presupuesto, 0), cons = filas.reduce((a, f) => a + f.consumo, 0), varia = cons - pres;
  if (stats) stats.innerHTML = stat('Presupuesto de materiales', M(pres) === '—' ? '₡0' : M(pres), 'costo estándar × Budget') +
    stat('Consumo estándar', M(cons) === '—' ? '₡0' : M(cons), 'costo estándar × venta real') +
    stat('Variación de volumen', (varia > 0.5 ? '+' : '') + (M(varia) === '—' ? '₡0' : M(varia)), varia > 0.5 ? 'se consumió de más' : varia < -0.5 ? 'se consumió de menos' : 'sin diferencia') +
    stat('Ejecución', pres > 0 ? _cstNum(cons / pres * 100, 1) + ' %' : '—', 'consumo ÷ presupuesto');
  const L = [];
  if (!filas.length) L.push('ℹ El mes no tiene Budget de ventas ni ventas reales: no hay nada que comparar.');
  const sinCosto = filas.filter(f => f.cu === null);
  if (sinCosto.length) L.push(`⚠ ${sinCosto.length} producto${sinCosto.length === 1 ? '' : 's'} sin costo estándar de materiales (quedan en cero): ` + sinCosto.slice(0, 6).map(f => f.p.codigo + ' (' + f.aviso + ')').join('; ') + (sinCosto.length > 6 ? '…' : ''));
  if (_cstVmMes >= pmHoy().slice(0, 7)) L.push('ℹ El mes no ha terminado: las ventas reales son parciales, la variación aún no es definitiva.');
  if (av) av.innerHTML = L.length ? `<div class="card">${L.map(x => `<div style="font-size:12px;margin:3px 0">${pmEsc(x)}</div>`).join('')}</div>` : '';
  const g = document.getElementById('cstvm-guardado');
  if (g) g.innerHTML = _cstVmGuardado
    ? `<span style="font-size:11px;color:var(--cream2)">Ya hay una foto guardada de ${pmEsc(_cstVmMesTxt(_cstVmMes))} (${_cstVmGuardado.n} productos); guardar de nuevo la reemplaza.</span>`
    : `<span style="font-size:11px;color:var(--cream2)">Este mes aún no se ha guardado.</span>`;
  if (!filas.length) { tabla.innerHTML = _cstPh('🍞', 'Sin datos para ' + _cstVmMesTxt(_cstVmMes)); return; }
  const grupos = _cstVmGrupos(filas);
  const pcv = (v, base) => (base > 0.005 ? PC(v / base * 100) : '—');
  let html = `<div style="overflow-x:auto"><table style="border-collapse:collapse;width:100%;font-size:12px"><thead><tr style="border-bottom:1px solid var(--bdr)">` +
    `<th style="${th};text-align:left">Categoría / producto</th><th style="${th}">Uds Budget</th><th style="${th}">Uds reales</th><th style="${th}">Costo estándar / ud</th>` +
    `<th style="${th}">Presupuesto</th><th style="${th}">Consumo estándar</th><th style="${th}">Variación de volumen</th><th style="${th}">%</th></tr></thead><tbody>`;
  grupos.forEach(gr => {
    html += `<tr style="font-weight:700;background:rgba(128,128,128,.10);border-top:1px solid var(--bdr)"><td style="${td};text-align:left">${pmEsc(gr.nombre)}</td>` +
      `<td style="${td}">${U(gr.bud)}</td><td style="${td}">${U(gr.real)}</td><td style="${td}"></td><td style="${td}">${M(gr.presupuesto)}</td><td style="${td}">${M(gr.consumo)}</td>` +
      `<td style="${td};${col(gr.varia)}">${M(gr.varia)}</td><td style="${td};${col(gr.varia)}">${pcv(gr.varia, gr.presupuesto)}</td></tr>`;
    gr.filas.forEach(f => {
      html += `<tr style="border-bottom:1px solid var(--bdr)"><td style="${td};text-align:left;padding-left:20px">${pmEsc(f.p.codigo || '')} · ${pmEsc(f.p.nombre)}${f.cu === null ? ' <span title="' + pmEsc(f.aviso) + '" style="color:var(--red);cursor:help">⚠</span>' : ''}</td>` +
        `<td style="${td}">${U(f.bud)}</td><td style="${td}">${U(f.real)}</td><td style="${td}">${f.cu === null ? '—' : cstMoney(f.cu, 0)}</td>` +
        `<td style="${td}">${M(f.presupuesto)}</td><td style="${td}">${M(f.consumo)}</td><td style="${td};${col(f.varia)}">${M(f.varia)}</td><td style="${td};${col(f.varia)}">${pcv(f.varia, f.presupuesto)}</td></tr>`;
    });
  });
  const tb = filas.reduce((a, f) => a + f.bud, 0), tr = filas.reduce((a, f) => a + f.real, 0);
  html += `<tr style="font-weight:800;border-top:2px solid var(--bdr)"><td style="${td};text-align:left">TOTAL</td><td style="${td}">${U(tb)}</td><td style="${td}">${U(tr)}</td><td style="${td}"></td>` +
    `<td style="${td}">${M(pres)}</td><td style="${td}">${M(cons)}</td><td style="${td};${col(varia)}">${M(varia)}</td><td style="${td};${col(varia)}">${pcv(varia, pres)}</td></tr>`;
  html += '</tbody></table></div><div style="font-size:11px;color:var(--cream2);margin:6px 2px 0">Variación de volumen = consumo estándar − presupuesto, ambos al costo estándar de materiales de la receta (sin empaque). En rojo, lo que se consumió de más; en verde, de menos. Venta real = producción. La variación de precio de compra llegará cuando haya libro de compras.</div>';
  tabla.innerHTML = html;
}

async function cstVmGuardar() {
  if (!_cstVmFilas.length) { pmToast('No hay datos que guardar en este mes', 'err'); return; }
  const mes = _cstVmMes + '-01';
  try {
    const previas = await pmDB.get('cost_variacion_materiales', { mes });
    await pmDB.hardDeleteMany('cost_variacion_materiales', (previas || []).map(x => x.id));
    const rows = _cstVmFilas.map(f => ({
      mes, producto_id: f.p.id, uds_budget: f.bud, uds_real: f.real,
      costo_std_unit: f.cu === null ? 0 : f.cu, presupuesto: f.presupuesto, consumo_std: f.consumo, variacion_vol: f.varia,
    }));
    await pmDB.insert('cost_variacion_materiales', rows, false);
    _cstVmGuardado = { n: rows.length, fecha: new Date().toISOString() };
    pmToast('✅ Variación de ' + _cstVmMesTxt(_cstVmMes) + ' guardada (' + rows.length + ' productos)');
    cstVmRender();
  } catch (e) {
    console.warn('[cstVmGuardar]', e.message);
    pmToast('⚠️ ' + _cstErr(e, 'sql_costos_varmat.sql'), 'err');
  }
}
