// costos_vervta.js — Módulo de Costos · Variaciones de costo · Ventas reales contra Budget y Rolling forecast
// Prefijo cst (cstVv)
// Depende de costos_budget.js (categorías de mercadeo, ventas reales por mes, cstBudAsegurarCostos) y pm_picker.js (orden).
//
// DISEÑO (solo lectura):
//   · Real     = venta REAL = PAGADA del mes (ventas_reales_matriz; los reversos restan).
//   · Budget   = cost_budget_venta del mes.
//   · Forecast = rolling forecast efectivo: la corrección de mps_forecast si existe; si no, el budget (igual que Reporte de ventas).
//   · Colones  = unidades × precio de venta de lista (precio_full): así la variación mide solo volumen, no precio.
//   · Variación = real − comparado: positiva = se vendió más de lo previsto (verde); negativa = menos (rojo).
// Clasificación: categoría de mercadeo y debajo los productos (por defecto por código, o por nombre).

let _cstVvMes = '';
let _cstVvDatos = { real: {}, bud: {}, fc: {}, prods: [] };

function _cstVvMesTxt(ym) {
  const N = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  return N[parseInt(ym.slice(5, 7), 10) - 1] + ' ' + ym.slice(0, 4);
}

async function cstVvInit() {
  if (!(await cstBudAsegurarCostos())) return;
  await cstBudCargarDatos();
  if (!/^\d{4}-\d{2}$/.test(_cstVvMes)) _cstVvMes = pmHoy().slice(0, 7);
  const sel = document.getElementById('cstvv-mes');
  if (sel) {
    const hoy = pmHoy().slice(0, 7), lista = [];
    for (let i = 12; i >= -3; i--) lista.push(_cstBudSumarMes(hoy, -i));
    if (!lista.includes(_cstVvMes)) lista.push(_cstVvMes);
    sel.innerHTML = lista.sort().reverse().map(ym => `<option value="${ym}" ${ym === _cstVvMes ? 'selected' : ''}>${pmEsc(_cstVvMesTxt(ym))}</option>`).join('');
  }
  await cstVvCargar();
}

async function cstVvElegirMes(ym) { _cstVvMes = ym; await cstVvCargar(); }

async function _cstVvLeerMes(tabla) {
  const rows = await pmDB.get(tabla, {}, `*&mes=eq.${_cstVvMes}-01&limit=1000`);
  const m = {};
  (rows || []).forEach(r => { m[r.producto_id] = Number(r.unidades) || 0; });
  return m;
}

async function cstVvCargar() {
  const out = document.getElementById('cstvv-tabla');
  if (out) out.innerHTML = '<div class="card" style="color:var(--cream2);font-size:13px">Cargando…</div>';
  try {
    const sig = _cstBudSumarMes(_cstVvMes, 1);
    const [por, bud, fc, prods] = await Promise.all([
      cstRealPorMes(_cstVvMes, sig),
      _cstVvLeerMes('cost_budget_venta'),
      _cstVvLeerMes('mps_forecast').catch(e => {
        if (/PGRST205|Could not find the table|42P01|404/.test(e.message)) return {};   // sin la tabla: todo vale el budget
        throw e;
      }),
      pmDB.get('productos_terminados', {}),
    ]);
    const efectivo = Object.assign({}, bud, fc);   // corrección del forecast si existe; si no, el budget
    _cstVvDatos = {
      real: por[_cstVvMes] || {}, bud, fc: efectivo,
      prods: (prods || []).map(p => Object.assign({}, p, { nombre: typeof pmNombreProd === 'function' ? pmNombreProd(p.nombre, p.peso_g) : p.nombre })),
    };
  } catch (e) {
    console.warn('[cstVvCargar]', e.message);
    pmToast('⚠️ No se pudieron leer las ventas: ' + e.message, 'err');
    return;
  }
  cstVvRender();
}

function cstVvOrden(v) { pmOrdenSet('vervta', v); cstVvRender(); }

function cstVvRender() {
  const tabla = document.getElementById('cstvv-tabla');
  if (!tabla) return;
  const ord = document.getElementById('cstvv-orden'); if (ord) ord.innerHTML = pmOrdenSelHTML('vervta', 'codigo', 'cstVvOrden');
  const D = _cstVvDatos;
  const filas = D.prods.map(p => {
    const precio = Number(p.precio_full) || 0;
    const real = Number(D.real[p.id]) || 0, bud = Number(D.bud[p.id]) || 0, fc = Number(D.fc[p.id]) || 0;
    return { p, precio, real, bud, fc, rB: real * precio, bB: bud * precio, fF: fc * precio };
  }).filter(f => f.real > 0.004 || f.bud > 0.004 || f.fc > 0.004);
  const orden = pmOrdenarProds(filas, pmOrdenGet('vervta', 'codigo'), f => f.p.codigo, f => f.p.nombre);
  const grupos = [], usadas = new Set();
  _cstBudCats.forEach(c => {
    const lst = orden.filter(f => _cstBudProdCat[f.p.id] === c.id);
    if (lst.length) { grupos.push({ nombre: c.nombre, filas: lst }); lst.forEach(f => usadas.add(f.p.id)); }
  });
  const resto = orden.filter(f => !usadas.has(f.p.id));
  if (resto.length) grupos.push({ nombre: 'Sin categoría de mercadeo', filas: resto });
  const sum = (fs, k) => fs.reduce((a, f) => a + f[k], 0);
  const tot = fs => ({ real: sum(fs, 'real'), bud: sum(fs, 'bud'), fc: sum(fs, 'fc'), rB: sum(fs, 'rB'), bB: sum(fs, 'bB'), fF: sum(fs, 'fF') });

  const stats = document.getElementById('cstvv-stats');
  const T = tot(filas);
  const M = x => (Math.abs(x) < 0.5 ? '—' : cstMoney(Math.round(x), 0));
  const U = x => (Math.abs(x) < 0.005 ? '—' : _cstNum(x, 0));
  const SU = x => (Math.abs(x) < 0.005 ? '—' : (x > 0 ? '+' : '') + _cstNum(x, 0));
  const SM = x => (Math.abs(x) < 0.5 ? '—' : (x > 0 ? '+' : '') + cstMoney(Math.round(x), 0));
  const col = v => (Math.abs(v) < 0.005 ? '' : v > 0 ? 'color:#15803d;' : 'color:#b91c1c;');   // vender de más = verde
  const PC = (v, b) => (b > 0.004 ? (v > 0 ? '+' : '') + _cstNum(v / b * 100, 1) + ' %' : '—');
  const stat = (t, v, s) => `<div class="stat"><div class="stat-lbl">${t}</div><div class="stat-val" style="font-size:17px">${v}</div>${s ? `<div class="stat-sub">${s}</div>` : ''}</div>`;
  if (stats) stats.innerHTML = stat('Venta real', M(T.rB) === '—' ? '₡0' : M(T.rB), U(T.real) + ' uds a precio de lista') +
    stat('Contra Budget', SM(T.rB - T.bB), T.bB > 0 ? PC(T.rB - T.bB, T.bB) + ' · budget ' + M(T.bB) : 'sin budget') +
    stat('Contra Forecast', SM(T.rB - T.fF), T.fF > 0 ? PC(T.rB - T.fF, T.fF) + ' · forecast ' + M(T.fF) : 'sin forecast') +
    stat('Unidades', SU(T.real - T.bud) + ' / ' + SU(T.real - T.fc), 'contra Budget / contra Forecast');
  const av = document.getElementById('cstvv-avisos');
  const L = [];
  if (!filas.length) L.push('ℹ El mes no tiene ventas reales, budget ni forecast.');
  if (_cstVvMes >= pmHoy().slice(0, 7)) L.push('ℹ El mes no ha terminado: la venta real es parcial.');
  const sinPrecio = filas.filter(f => f.precio <= 0);
  if (sinPrecio.length) L.push(`⚠ ${sinPrecio.length} producto${sinPrecio.length === 1 ? '' : 's'} sin precio de lista (valen ₡0): ` + sinPrecio.slice(0, 6).map(f => f.p.codigo).join(', ') + (sinPrecio.length > 6 ? '…' : ''));
  if (av) av.innerHTML = L.length ? `<div class="card">${L.map(x => `<div style="font-size:12px;margin:3px 0">${pmEsc(x)}</div>`).join('')}</div>` : '';
  if (!filas.length) { tabla.innerHTML = _cstPh('📈', 'Sin datos para ' + _cstVvMesTxt(_cstVvMes)); return; }

  const th = 'padding:6px 8px;text-align:right;font-size:11px;white-space:nowrap';
  const td = 'padding:4px 8px;text-align:right;white-space:nowrap';
  const fila = (nombre, t, estilo, pad) => `<tr style="${estilo}"><td style="${td};text-align:left;${pad || ''}">${nombre}</td>` +
    `<td style="${td}">${U(t.real)}</td><td style="${td}">${U(t.bud)}</td><td style="${td}">${U(t.fc)}</td>` +
    `<td style="${td};${col(t.real - t.bud)}">${SU(t.real - t.bud)}</td><td style="${td};${col(t.real - t.fc)}">${SU(t.real - t.fc)}</td>` +
    `<td style="${td};border-left:1px solid var(--bdr)">${M(t.rB)}</td><td style="${td}">${M(t.bB)}</td><td style="${td}">${M(t.fF)}</td>` +
    `<td style="${td};${col(t.rB - t.bB)}">${SM(t.rB - t.bB)}</td><td style="${td};${col(t.rB - t.fF)}">${SM(t.rB - t.fF)}</td>` +
    `<td style="${td};${col(t.rB - t.bB)}">${PC(t.rB - t.bB, t.bB)}</td><td style="${td};${col(t.rB - t.fF)}">${PC(t.rB - t.fF, t.fF)}</td></tr>`;
  let html = `<div style="overflow-x:auto"><table style="border-collapse:collapse;width:100%;font-size:12px"><thead>` +
    `<tr><th></th><th colspan="5" style="${th};text-align:center;border-bottom:1px solid var(--bdr)">UNIDADES</th><th colspan="7" style="${th};text-align:center;border-bottom:1px solid var(--bdr);border-left:1px solid var(--bdr)">COLONES (a precio de lista)</th></tr>` +
    `<tr style="border-bottom:1px solid var(--bdr)"><th style="${th};text-align:left">Categoría / producto</th>` +
    `<th style="${th}">Real</th><th style="${th}">Budget</th><th style="${th}">Forecast</th><th style="${th}">Var. vs Budget</th><th style="${th}">Var. vs Forecast</th>` +
    `<th style="${th};border-left:1px solid var(--bdr)">Real</th><th style="${th}">Budget</th><th style="${th}">Forecast</th><th style="${th}">Var. vs Budget</th><th style="${th}">Var. vs Forecast</th><th style="${th}">% Budget</th><th style="${th}">% Forecast</th></tr></thead><tbody>`;
  grupos.forEach(g => {
    html += fila(pmEsc(g.nombre), tot(g.filas), 'font-weight:700;background:rgba(128,128,128,.10);border-top:1px solid var(--bdr)');
    g.filas.forEach(f => { html += fila(pmEsc(f.p.codigo || '') + ' · ' + pmEsc(f.p.nombre), f, 'border-bottom:1px solid var(--bdr)', 'padding-left:20px'); });
  });
  html += fila('TOTAL', T, 'font-weight:800;border-top:2px solid var(--bdr)');
  html += '</tbody></table></div><div style="font-size:11px;color:var(--cream2);margin:6px 2px 0">Real = venta pagada del mes (los reversos restan). Forecast = rolling forecast efectivo: la corrección si existe; si no, el budget. Colones = unidades × precio de lista, así la variación mide solo volumen. Variación = real − comparado; en verde se vendió de más, en rojo de menos.</div>';
  tabla.innerHTML = html;
}
