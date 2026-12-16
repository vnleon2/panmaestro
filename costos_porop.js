// costos_porop.js — Módulo de Costos · Costo estándar por orden de producción terminada
// Prefijo cst (cstOc)
// Depende de costos_reportes.js (cstRepCalcular), costos_tasas.js (cstTasActuales, cstTasCostoProducto: MOD y CIF por pieza),
// costos_budget.js (categorías de mercadeo) y pm_picker.js (orden por código / nombre).
//
// DISEÑO: SOLO LECTURA. No crea tablas, no guarda y no contabiliza nada: calcula al momento, para cada OP terminada del rango de fechas,
// lo que le corresponde A COSTO ESTÁNDAR:
//   · Materiales = costo estándar de materiales que la OP congeló al emitirse (op_ordenes.costo_std_total, receta con merma, sin empaque),
//                  ajustado a las unidades realmente producidas si difieren de las planeadas.
//   · MOD        = horas-hombre de la ruta del producto × tarifa de MOD del período, por las unidades producidas.
//   · CIF        = CIF fijo (a capacidad normal) + CIF variable, por las tarifas del período y la ruta, por las unidades producidas.
// Es lo APLICADO a estándar. No se suma a la nómina ni a los gastos reales del período: la diferencia entre lo aplicado y lo incurrido
// es la variación (capacidad, gasto, volumen), que se mira aparte. Por eso este reporte no puede duplicar costo: no escribe nada.
// Clasificación: categoría de mercadeo y debajo las OP por producto (por defecto por código, o por nombre).

let _cstOcDesde = '';
let _cstOcHasta = '';
let _cstOcOrdenes = [];   // OP terminadas del rango (filas de op_ordenes)
let _cstOcFilas = [];     // resultado calculado

async function cstOcInit() {
  if (!(await cstBudAsegurarCostos())) return;
  await cstBudCargarDatos();
  const hoy = pmHoy();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(_cstOcDesde)) _cstOcDesde = hoy.slice(0, 7) + '-01';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(_cstOcHasta)) _cstOcHasta = hoy;
  // Tarifas: por defecto las del período que contiene la fecha final del rango (si existe)
  cstOcPeriodoDelRango(false);
  await cstTasCargar();
  cstPerLlenarSelectId('cstoc-periodo', '— Sin períodos —');
  const d = document.getElementById('cstoc-desde'); if (d) d.value = _cstOcDesde;
  const h = document.getElementById('cstoc-hasta'); if (h) h.value = _cstOcHasta;
  await cstOcCargar();
}

// Elige el período de tarifas que contiene la fecha final del rango. Con «forzar» falso, solo si hay uno que la contenga.
function cstOcPeriodoDelRango(forzar) {
  const f = _cstOcHasta;
  const lista = (typeof _cstPeriodos !== 'undefined' ? _cstPeriodos : []).filter(p => String(p.inicio).slice(0, 10) <= f && f <= String(p.fin).slice(0, 10));
  if (!lista.length) return false;
  const aprobado = lista.find(p => p.estado !== 'borrador') || lista[0];
  if (forzar || _cstPerSel !== aprobado.id) _cstPerSel = aprobado.id;
  return true;
}

async function cstOcFechas() {
  const d = (document.getElementById('cstoc-desde') || {}).value || '';
  const h = (document.getElementById('cstoc-hasta') || {}).value || '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || !/^\d{4}-\d{2}-\d{2}$/.test(h)) { pmToast('Indicá las dos fechas', 'err'); return; }
  if (d > h) { pmToast('La fecha inicial no puede ser posterior a la final', 'err'); return; }
  _cstOcDesde = d; _cstOcHasta = h;
  if (cstOcPeriodoDelRango(true)) { await cstTasCargar(); cstPerLlenarSelectId('cstoc-periodo', '— Sin períodos —'); }
  await cstOcCargar();
}

async function cstOcElegirPer(id) {
  _cstPerSel = id || '';
  try { localStorage.setItem(CST_PER_LS, _cstPerSel); } catch (e) { /* ok */ }
  await cstTasCargar();
  cstOcRender();
}

async function cstOcCargar() {
  _cstOcOrdenes = [];
  try {
    const sel = `*&estado=eq.terminada&fecha_terminacion=gte.${_cstOcDesde}&fecha_terminacion=lte.${_cstOcHasta}&order=fecha_terminacion.asc,numero.asc&limit=2000`;
    _cstOcOrdenes = (await pmDB.get('op_ordenes', {}, sel)) || [];
  } catch (e) {
    console.warn('[cstOcCargar]', e.message);
    pmToast('⚠️ No se pudieron leer las órdenes de producción', 'err');
  }
  cstOcRender();
}

// Cálculo (puro): una fila por OP terminada
function cstOcCalcular() {
  const tas = cstTasActuales();
  const porCod = new Map();
  _cstRutProd.forEach(p => porCod.set(String(p.codigo), p));
  const cache = new Map();   // producto → conversión por pieza
  return _cstOcOrdenes.map(o => {
    const p = porCod.get(String(o.producto_cod)) || null;
    const plan = Number(o.unidades) || 0;
    const real = Number(o.unidades_producidas) > 0 ? Number(o.unidades_producidas) : 0;
    const avisos = [];
    // Materiales: el estándar congelado de la OP, a las unidades producidas
    let mat = Number(o.costo_std_total) || 0;
    if (plan > 0 && real > 0 && Math.abs(real - plan) > 1e-9) mat = mat * real / plan;
    if (!(real > 0)) avisos.push('la OP no tiene unidades producidas');
    // Conversión: MOD y CIF por pieza × unidades producidas
    let mod = null, fija = null, vari = null;
    if (!p) avisos.push('el producto ' + o.producto_cod + ' no está en el maestro con ruta');
    else {
      if (!cache.has(p.id)) cache.set(p.id, cstTasCostoProducto(p, tas));
      const c = cache.get(p.id);
      if (c.sinRuta) avisos.push('no tiene ruta de elaboración');
      else if (c.avisos.length) avisos.push(...c.avisos);
      else { mod = c.mod * real; fija = c.fija * real; vari = c.vari * real; }
    }
    const cif = fija !== null ? fija + vari : null;
    const total = mat + (mod || 0) + (cif || 0);
    // Lo real congelado al cerrar la OP (null si se cerró antes de existir este congelado)
    const congelada = o.real_congelado_en != null;
    const vp = congelada ? Number(o.var_precio_total) || 0 : null, vc = congelada ? Number(o.var_cantidad_total) || 0 : null;
    return { o, p, real, mat, mod, fija, vari, cif, total, avisos, vp, vc };
  });
}

function _cstOcGrupos(filas) {
  const modo = pmOrdenGet('porop', 'codigo');
  // Por producto (código o nombre) y, dentro del producto, por fecha y número de OP (el orden de entrada se conserva)
  const orden = pmOrdenarProds(filas, modo, f => f.o.producto_cod, f => f.o.producto_nombre);
  const grupos = [];
  const usadas = new Set();
  _cstBudCats.forEach(c => {
    const lst = orden.filter(f => f.p && _cstBudProdCat[f.p.id] === c.id);
    if (lst.length) { grupos.push({ nombre: c.nombre, filas: lst }); lst.forEach(f => usadas.add(f)); }
  });
  const resto = orden.filter(f => !usadas.has(f));
  if (resto.length) grupos.push({ nombre: 'Sin categoría de mercadeo', filas: resto });
  grupos.forEach(g => {
    g.real = g.filas.reduce((a, f) => a + f.real, 0);
    g.mat = g.filas.reduce((a, f) => a + f.mat, 0);
    g.mod = g.filas.reduce((a, f) => a + (f.mod || 0), 0);
    g.cif = g.filas.reduce((a, f) => a + (f.cif || 0), 0);
    g.total = g.filas.reduce((a, f) => a + f.total, 0);
    g.vp = g.filas.reduce((a, f) => a + (f.vp || 0), 0);
    g.vc = g.filas.reduce((a, f) => a + (f.vc || 0), 0);
  });
  return grupos;
}

function cstOcOrden(v) { pmOrdenSet('porop', v); cstOcRender(); }

function cstOcRender() {
  const tabla = document.getElementById('cstoc-tabla');
  if (!tabla) return;
  const stats = document.getElementById('cstoc-stats');
  const av = document.getElementById('cstoc-avisos');
  const ord = document.getElementById('cstoc-orden'); if (ord) ord.innerHTML = pmOrdenSelHTML('porop', 'codigo', 'cstOcOrden');
  const filas = cstOcCalcular();
  _cstOcFilas = filas;
  const M = x => cstMoney(x, 2);
  const U = x => _cstNum(x, 0);
  const th = 'padding:6px 8px;text-align:right;font-size:11px;white-space:nowrap';
  const td = 'padding:4px 8px;text-align:right;white-space:nowrap';
  const stat = (t, v, s) => `<div class="stat"><div class="stat-lbl">${t}</div><div class="stat-val" style="font-size:17px">${v}</div>${s ? `<div class="stat-sub">${s}</div>` : ''}</div>`;
  const tMat = filas.reduce((a, f) => a + f.mat, 0), tMod = filas.reduce((a, f) => a + (f.mod || 0), 0), tCif = filas.reduce((a, f) => a + (f.cif || 0), 0);
  const tTot = tMat + tMod + tCif, tUds = filas.reduce((a, f) => a + f.real, 0);
  const tVp = filas.reduce((a, f) => a + (f.vp || 0), 0), tVc = filas.reduce((a, f) => a + (f.vc || 0), 0);
  const sinReal = filas.filter(f => f.vp === null);
  const V = x => (x > 0.004 ? '+' : '') + M(x);   // variación: + = costó más que el estándar
  const colV = x => (x > 0.004 ? 'color:var(--red,#c0392b)' : (x < -0.004 ? 'color:var(--grn,#2e7d32)' : 'opacity:.6'));
  if (stats) stats.innerHTML = stat('Materiales', M(tMat), 'costo estándar de la OP') + stat('Mano de obra (MOD)', M(tMod), 'ruta × tarifa del período') +
    stat('Carga fabril (CIF)', M(tCif), 'fijo + variable, a estándar') + stat('Costo estándar aplicado', M(tTot), filas.length + ' OP · ' + U(tUds) + ' uds') +
    stat('Variación de precio', V(tVp), 'real vs STD, materiales') + stat('Variación de cantidad', V(tVc), 'real vs STD, materiales');
  const L = [];
  if (!filas.length) L.push('ℹ No hay órdenes de producción terminadas entre esas fechas.');
  const per = typeof _cstPerActual === 'function' ? _cstPerActual() : null;
  if (!per) L.push('⚠ No hay un período de tarifas elegido: la MOD y el CIF quedan en cero.');
  const sinConv = filas.filter(f => f.mod === null);
  if (sinConv.length) L.push(`⚠ ${sinConv.length} OP sin MOD ni CIF (quedan en cero): ` + sinConv.slice(0, 5).map(f => f.o.numero + ' (' + f.avisos[0] + ')').join('; ') + (sinConv.length > 5 ? '…' : ''));
  if (sinReal.length) L.push(`⚠ ${sinReal.length} OP sin lo real congelado (se cerraron antes de este control o no se guardó): sus variaciones no se muestran. Puedes congelarlas con el botón de abajo, con el precio del maestro de hoy.`);
  L.push('ℹ Variaciones: lo real se congela al cerrar la OP (cantidad real × precio del maestro de ese día, contra cantidad y precio estándar). Una OP reabierta pierde lo congelado y se vuelve a congelar al cerrarla.');
  L.push('ℹ Solo lectura: es lo aplicado a costo estándar a lo producido. No se suma a la nómina ni a los gastos reales del período (la diferencia es variación) y no se contabiliza.');
  if (av) av.innerHTML = `<div class="card">${L.map(x => `<div style="font-size:12px;margin:3px 0">${pmEsc(x)}</div>`).join('')}</div>`;
  if (!filas.length) { tabla.innerHTML = _cstPh('🧾', 'Sin OP terminadas del ' + pmEsc(_cstOcDesde) + ' al ' + pmEsc(_cstOcHasta)); return; }
  const grupos = _cstOcGrupos(filas);
  let html = `<div style="overflow-x:auto"><table style="border-collapse:collapse;width:100%;font-size:12px"><thead><tr style="border-bottom:1px solid var(--bdr)">` +
    `<th style="${th};text-align:left">Categoría / OP · producto</th><th style="${th}">Terminada</th><th style="${th}">Uds</th>` +
    `<th style="${th}">Materiales</th><th style="${th}">MOD</th><th style="${th}">CIF</th><th style="${th}">Costo estándar</th><th style="${th}">Var. precio</th><th style="${th}">Var. cantidad</th></tr></thead><tbody>`;
  grupos.forEach(gr => {
    html += `<tr style="font-weight:700;background:rgba(128,128,128,.10);border-top:1px solid var(--bdr)"><td style="${td};text-align:left">${pmEsc(gr.nombre)}</td>` +
      `<td style="${td}"></td><td style="${td}">${U(gr.real)}</td><td style="${td}">${M(gr.mat)}</td><td style="${td}">${M(gr.mod)}</td><td style="${td}">${M(gr.cif)}</td><td style="${td}">${M(gr.total)}</td><td style="${td};${colV(gr.vp)}">${V(gr.vp)}</td><td style="${td};${colV(gr.vc)}">${V(gr.vc)}</td></tr>`;
    gr.filas.forEach(f => {
      const aviso = f.avisos.length ? ` <span title="${pmEsc(f.avisos.join(' · '))}" style="color:var(--red);cursor:help">⚠</span>` : '';
      const nom = (f.o.producto_nombre || (f.p ? f.p.nombre : ''));
      html += `<tr style="border-bottom:1px solid var(--bdr)"><td style="${td};text-align:left;padding-left:20px;white-space:normal">${pmEsc(f.o.numero || '')} · ${pmEsc(f.o.producto_cod || '')} · ${pmEsc(nom)}${aviso}</td>` +
        `<td style="${td}">${pmEsc(String(f.o.fecha_terminacion || '').slice(0, 10))}</td><td style="${td}">${U(f.real)}</td>` +
        `<td style="${td}">${M(f.mat)}</td><td style="${td}">${f.mod === null ? '—' : M(f.mod)}</td><td style="${td}">${f.cif === null ? '—' : M(f.cif)}</td><td style="${td}">${M(f.total)}</td><td style="${td};${f.vp === null ? '' : colV(f.vp)}">${f.vp === null ? '—' : V(f.vp)}</td><td style="${td};${f.vc === null ? '' : colV(f.vc)}">${f.vc === null ? '—' : V(f.vc)}</td></tr>`;
    });
  });
  html += `<tr style="font-weight:800;border-top:2px solid var(--bdr)"><td style="${td};text-align:left">TOTAL (${filas.length} OP)</td><td style="${td}"></td><td style="${td}">${U(tUds)}</td>` +
    `<td style="${td}">${M(tMat)}</td><td style="${td}">${M(tMod)}</td><td style="${td}">${M(tCif)}</td><td style="${td}">${M(tTot)}</td><td style="${td};${colV(tVp)}">${V(tVp)}</td><td style="${td};${colV(tVc)}">${V(tVc)}</td></tr>`;
  html += '</tbody></table></div><div style="font-size:11px;color:var(--cream2);margin:6px 2px 0">Materiales: estándar congelado en la OP al emitirla (receta con merma, sin empaque). MOD y CIF: ruta del producto × tarifas del período elegido, por las unidades producidas; capacidad ociosa y gastos de venta, mercadeo y administración no se cargan. Todo a costo estándar.</div>';
  if (sinReal.length) html += `<div style="margin:10px 2px"><button class="btn btn-out btn-sm" onclick="cstOcCongelarFaltantes()">🧊 Congelar lo real de las ${sinReal.length} OP sin congelar</button></div>`;
  tabla.innerHTML = html;
}

// Congela lo real de las OP terminadas del rango que no lo tienen (usa el precio del maestro de hoy). Pide confirmación.
async function cstOcCongelarFaltantes() {
  const faltan = _cstOcOrdenes.filter(o => o.real_congelado_en == null);
  if (!faltan.length) return;
  if (!confirm('Congelar lo real de ' + faltan.length + ' OP terminadas que no lo tienen.\n\nSe usa el precio del maestro de ingredientes de HOY y la cantidad real registrada (en blanco = la estándar). Al reabrir una OP se borra y se vuelve a congelar al cerrarla.\n\n¿Confirmas?')) return;
  let n = 0;
  try {
    for (const o of faltan) { await opgCongelarReal(o); n++; }
    pmToast(n + ' OP con lo real congelado ✓');
  } catch (e) { pmToast('Se congelaron ' + n + ' de ' + faltan.length + ': ' + e.message + ' ¿Corriste sql_op_real_congelado.sql?', 'err', 9000); }
  await cstOcCargar();
}
