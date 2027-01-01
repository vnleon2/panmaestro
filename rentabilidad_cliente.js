// rentabilidad_cliente.js — Ventas · Portafolio de clientes · REPORTE DE RENTABILIDAD (prefijo rcl)
//
// Va dentro de la pantalla "Portafolio de clientes" (portafolio_clientes.js), como una segunda vista del cliente elegido.
// Dos bloques:
//   (Costo = estándar del presupuesto aprobado; el portafolio permite simular precio y costo.)
//   1) PORTAFOLIO VIGENTE: por cada producto del portafolio, precio de venta del cliente (precio especial o lista),
//      descuento, precio PanMaestro (lo que se le cobra), costo de la receta actual, utilidad ₡ y margen %.
//   2) VENTAS REALES del cliente en un rango de fechas (con filtro): unidades, venta, costo, utilidad y margen por producto,
//      con los precios CONGELADOS de cada pedido (pedido_lineas.precio_applied), no los de hoy.
//
// Reglas:
//   · Costo = estándar del presupuesto aprobado (pres_vigente.js).
//   · Margen = (precio − costo) ÷ precio. Verde ≥ 40 % (política de margen), ámbar 20–40 %, rojo < 20 %.
//   · Clasificación: primero por categoría de mercadeo y debajo los productos; por defecto por código, o A→Z a pedido.
//   · No se escribe nada en la base de datos: es un reporte de consulta.
//   · Precios sin IVA; el envío no entra en la rentabilidad.

let _rclVista = 'port';          // 'port' (portafolio) | 'rent' (rentabilidad)
let _rclCats = [];               // categorias de mercadeo
let _rclProdCat = {};            // producto_id → categoria_id
let _rclDesde = '';
let _rclHasta = '';
let _rclFechaDe = 'entrega';     // 'entrega' | 'toma'
let _rclSoloPagados = false;
let _rclReal = null;             // { pedidos, lineas } del cliente para el rango (null = sin cargar)
let _rclRealCli = '';
let _rclCargando = false;

const RCL_META = 40;             // política de margen (% sobre el precio)

// ═══════════════════════════════════════════════════════════
// FUNCIONES PURAS (se prueban sin pantalla)
// ═══════════════════════════════════════════════════════════

// Costo de una unidad: el ESTÁNDAR del presupuesto aprobado (congelado). null si el producto no está presupuestado.
function rclCostoUd(prod) {
  return prod ? presVigente(prod.codigo).costo : null;
}

// ── Simulación (no guarda nada en la base): precio y costo a mano por producto, o un ± % general ──
let _rclSim = {}, _rclPP = 0, _rclPC = 0;
const _rclSimK = id => _pfcCli + '|' + id;
const _rclSimCalc = f => mmFila(f, _rclSim[_rclSimK(f.productoId)], _rclPP, _rclPC);
const _rclD = v => v === null || v === undefined ? '' : Math.round(v * 100) / 100;
function rclSim(id, campo, v, precio, costo) {
  const s2 = _rclSim[_rclSimK(id)] = _rclSim[_rclSimK(id)] || {};
  if (String(v).trim() === '') delete s2[campo]; else s2[campo] = Number(String(v).replace(',', '.'));
  const r = mmFila({ precio, costo }, s2, _rclPP, _rclPC);
  const u = document.getElementById('rcl-u-' + id), m = document.getElementById('rcl-m-' + id);
  if (u) u.textContent = r.sim.m === null ? '—' : pmMoney(Math.round(r.sim.m));
  if (m) { m.textContent = rclPct(r.sim.pct); m.style.color = rclColor(r.sim.pct); }
}
function rclSimPct(campo, v) { const n = Number(String(v).replace(',', '.')) || 0; if (campo === 'p') _rclPP = n; else _rclPC = n; pfcRender(); }
function rclSimLimpiar() { _rclSim = {}; _rclPP = 0; _rclPC = 0; pfcRender(); }

function rclMargen(precio, costo) {
  return precio > 0 && costo !== null && costo !== undefined ? (precio - costo) / precio * 100 : null;
}

function rclColor(m) {
  if (m === null || m === undefined) return '#8a7050';
  return m >= RCL_META ? '#2e7d32' : m >= 20 ? '#b8860b' : '#b91c1c';
}

function rclPct(m) { return m === null || m === undefined ? '—' : m.toFixed(1).replace('.', ',') + ' %'; }

// Filas del portafolio con costo, utilidad y margen. `filas` = salida de pfcFilas().
function rclFilasPortafolio(filas, prods, recetas) {
  const porId = {}; (prods || []).forEach(p => { porId[p.id] = p; });
  return (filas || []).map(f => {
    const p = porId[f.productoId] || null;
    const costo = rclCostoUd(p, recetas);
    const venta = f.especial !== null && f.especial !== undefined ? f.especial : f.lista;   // lo que el cliente cobra a su público
    return Object.assign({}, f, {
      venta, costo,
      utilidad: costo === null ? null : f.precio - costo,
      margen: rclMargen(f.precio, costo)
    });
  });
}

// Ventas reales por producto. pedidos = filas de pedidos del cliente ya filtradas; lineas = pedido_lineas de esos pedidos.
function rclVentasReales(pedidos, lineas, prods, recetas) {
  const ids = new Set((pedidos || []).map(p => p.id));
  const porId = {}; (prods || []).forEach(p => { porId[p.id] = p; });
  const acum = {};
  (lineas || []).forEach(l => {
    if (!ids.has(l.pedido_id)) return;
    const cant = Number(l.cantidad) || 0;
    if (!cant) return;
    const a = acum[l.producto_id] || (acum[l.producto_id] = { productoId: l.producto_id, unidades: 0, venta: 0 });
    a.unidades += cant;
    a.venta += cant * (Number(l.precio_applied) || 0);     // precio congelado del pedido
  });
  return Object.values(acum).map(a => {
    const p = porId[a.productoId] || null;
    const cu = rclCostoUd(p, recetas);
    const costo = cu === null ? null : cu * a.unidades;
    return {
      productoId: a.productoId, cod: p ? p.codigo || '' : '', nombre: p ? pfcNombre(p) : '(producto no encontrado)',
      unidades: a.unidades, venta: a.venta, precioProm: a.unidades ? a.venta / a.unidades : 0,
      costo, utilidad: costo === null ? null : a.venta - costo, margen: rclMargen(a.venta, costo)
    };
  });
}

// Pedidos del cliente que entran al reporte: sin anulados, dentro del rango (por fecha de entrega o de toma), opcional solo pagados.
function rclFiltrarPedidos(pedidos, clienteId, desde, hasta, fechaDe, soloPagados) {
  return (pedidos || []).filter(p => {
    if (p.cliente_id !== clienteId) return false;
    if (p.anulado) return false;
    const f = String((fechaDe === 'toma' ? p.fecha : (p.fecha_entrega || p.fecha)) || '').slice(0, 10);
    if (!f || (desde && f < desde) || (hasta && f > hasta)) return false;
    if (soloPagados && !pmEstaPagado(p.status)) return false;
    return true;
  });
}

// Agrupa por categoría de mercadeo (por su orden) y, debajo, los productos por código o A→Z.
function rclAgrupar(filas, prodCat, cats, orden) {
  const catPor = {}; (cats || []).forEach(c => { catPor[c.id] = c; });
  const cmp = orden === 'alfa'
    ? (a, b) => String(a.nombre).localeCompare(String(b.nombre), 'es', { numeric: true })
    : (a, b) => String(a.cod).localeCompare(String(b.cod), 'es', { numeric: true });
  const grupos = {};
  (filas || []).forEach(f => {
    const c = catPor[(prodCat || {})[f.productoId]] || null;
    const k = c ? c.id : '_sin';
    (grupos[k] = grupos[k] || { cat: c, filas: [] }).filas.push(f);
  });
  return Object.values(grupos)
    .sort((a, b) => (a.cat ? Number(a.cat.orden) || 0 : 1e9) - (b.cat ? Number(b.cat.orden) || 0 : 1e9)
      || String(a.cat ? a.cat.nombre : '~').localeCompare(String(b.cat ? b.cat.nombre : '~'), 'es'))
    .map(g => ({ nombre: g.cat ? g.cat.nombre : 'Sin categoría', filas: g.filas.sort(cmp) }));
}

// Totales de un conjunto de filas de ventas reales (margen ponderado)
function rclTotalesReales(filas) {
  const t = { unidades: 0, venta: 0, costo: 0, sinCosto: 0 };
  (filas || []).forEach(f => {
    t.unidades += f.unidades; t.venta += f.venta;
    if (f.costo === null) t.sinCosto += f.venta; else t.costo += f.costo;
  });
  const ventaCon = t.venta - t.sinCosto;     // el margen se mide solo sobre lo que tiene costo
  t.utilidad = ventaCon - t.costo;
  t.margen = rclMargen(ventaCon, t.costo);
  return t;
}

// ═══════════════════════════════════════════════════════════
// CARGA
// ═══════════════════════════════════════════════════════════

async function rclCargarBase() {
  await presVigenteCargar();
  if (_rclCats.length) return;
  try {
    const [cats, pc] = await Promise.all([pmDB.get('categorias', {}, '*&limit=500'), pmDB.get('producto_categoria', {}, '*&limit=5000')]);
    _rclCats = (cats || []).filter(c => c.activo !== false);
    _rclProdCat = {}; (pc || []).forEach(r => { _rclProdCat[r.producto_id] = r.categoria_id; });
  } catch (e) { _rclCats = []; _rclProdCat = {}; }     // sin categorías el reporte sale igual, en un solo grupo
}

function rclRangoDefecto() {
  if (_rclDesde && _rclHasta) return;
  const hoy = pmHoy();
  const d = new Date(hoy + 'T12:00:00'); d.setDate(d.getDate() - 90);
  _rclHasta = hoy; _rclDesde = d.toISOString().slice(0, 10);
}

async function rclCargarReal() {
  if (!_pfcCli) return;
  rclRangoDefecto();
  _rclCargando = true; rclRepintar();
  try {
    const peds = (await pmDB.get('pedidos', {}, `*&cliente_id=eq.${_pfcCli}&limit=5000`)) || [];
    const ok = rclFiltrarPedidos(peds, _pfcCli, _rclDesde, _rclHasta, _rclFechaDe, _rclSoloPagados);
    let lineas = [];
    for (let i = 0; i < ok.length; i += 40) {
      const lote = ok.slice(i, i + 40).map(p => p.id);
      const rows = await pmDB.get('pedido_lineas', {}, `*&pedido_id=in.(${lote.join(',')})&limit=5000`);
      lineas = lineas.concat(rows || []);
    }
    _rclReal = { pedidos: ok, lineas }; _rclRealCli = _pfcCli;
  } catch (e) {
    _rclReal = null;
    pmToast('No se pudieron cargar las ventas: ' + e.message, 'err', 6000);
  }
  _rclCargando = false; rclRepintar();
}

// ═══════════════════════════════════════════════════════════
// PANTALLA
// ═══════════════════════════════════════════════════════════

const _RCL_TH = 'padding:6px 8px;font-size:11px;text-transform:uppercase;letter-spacing:.4px;text-align:left;background:#EAF0E6;color:var(--gold2);white-space:nowrap';
const _RCL_TD = 'padding:6px 8px;border-bottom:1px solid var(--border);font-size:13px';
const _RCL_NUM = ";text-align:right;font-family:'DM Mono',monospace;white-space:nowrap";

async function rclAbrir(vista) {
  _rclVista = vista;
  if (vista === 'rent') {
    await rclCargarBase();
    rclRangoDefecto();
    if (_rclRealCli !== _pfcCli) _rclReal = null;
    pfcRender();
    if (!_rclReal) rclCargarReal();
  } else pfcRender();
}

function rclRepintar() { if (_rclVista === 'rent') pfcRender(); }

function rclCamb(campo, v) {
  if (campo === 'desde') _rclDesde = v;
  else if (campo === 'hasta') _rclHasta = v;
  else if (campo === 'de') _rclFechaDe = v;
  else if (campo === 'pagados') _rclSoloPagados = !!v;
  _rclReal = null;
}

function rclBarraVistas() {
  const b = (v, t) => `<button class="btn ${_rclVista === v ? 'btn-gold' : 'btn-out'}" onclick="rclAbrir('${v}')">${t}</button>`;
  return `<div style="display:flex;gap:6px;margin-bottom:10px">${b('port', '📋 Portafolio')}${b('rent', '📈 Rentabilidad')}</div>`;
}

function rclGruposHTML(grupos, columnas, celdas) {
  return grupos.map(g => `<tr><td colspan="${columnas}" style="padding:8px 8px 4px;background:#F3F7F0;font-weight:700;color:var(--gold2);font-size:12px;letter-spacing:.3px">${pmEsc(g.nombre)}</td></tr>` + g.filas.map(celdas).join('')).join('');
}

function rclPortafolioHTML(cli, hoy) {
  const filas = rclFilasPortafolio(pfcFilas(_pfcTodos, _pfcProds, cli.id, _pfcOrden, hoy), _pfcProds, _sbRecLista());
  if (!filas.length) return `<div style="padding:18px;text-align:center;color:var(--cream2);font-size:13px">Este cliente aún no tiene productos asignados.</div>`;
  const grupos = rclAgrupar(filas, _rclProdCat, _rclCats, _pfcOrden);
  const S = ';background:rgba(184,134,11,.10)';
  const inp = (f, c, v) => `<input type="number" step="0.01" min="0" inputmode="decimal" aria-label="${c === 'p' ? 'Precio' : 'Costo'} simulado" style="width:84px;text-align:right;font-size:12px;padding:3px 4px" value="${_rclD(v)}" oninput="rclSim('${f.productoId}','${c}',this.value,${f.precio},${f.costo})">`;
  const cuerpo = rclGruposHTML(grupos, 13, f => `<tr${f.vigente ? '' : ' style="opacity:.55"'}>
    <td style="${_RCL_TD};white-space:nowrap">${pmEsc(f.cod)}</td><td style="${_RCL_TD}">${pmEsc(f.nombre)}</td>
    <td style="${_RCL_TD}${_RCL_NUM}">${pmMoney(f.venta)}</td>
    <td style="${_RCL_TD}${_RCL_NUM}">${f.desc ? f.desc + ' %' : '—'}</td>
    <td style="${_RCL_TD}${_RCL_NUM};font-weight:700;color:var(--gold2)">${pmMoney(f.precio)}</td>
    <td style="${_RCL_TD}${_RCL_NUM}">${f.costo === null ? '<span title="No está en el presupuesto">sin costo</span>' : pmMoney(Math.round(f.costo))}</td>
    <td style="${_RCL_TD}${_RCL_NUM}">${f.utilidad === null ? '—' : pmMoney(Math.round(f.utilidad))}</td>
    <td style="${_RCL_TD}${_RCL_NUM};font-weight:700;color:${rclColor(f.margen)}">${rclPct(f.margen)}</td>
    <td style="${_RCL_TD}${_RCL_NUM}${S}">${inp(f, 'p', _rclSimCalc(f).sp)}</td><td style="${_RCL_TD}${_RCL_NUM}${S}">${inp(f, 'c', _rclSimCalc(f).sc)}</td>
    <td style="${_RCL_TD}${_RCL_NUM}${S}" id="rcl-u-${f.productoId}">${_rclSimCalc(f).sim.m === null ? '—' : pmMoney(Math.round(_rclSimCalc(f).sim.m))}</td>
    <td style="${_RCL_TD}${_RCL_NUM}${S};font-weight:700;color:${rclColor(_rclSimCalc(f).sim.pct)}" id="rcl-m-${f.productoId}">${rclPct(_rclSimCalc(f).sim.pct)}</td>
    <td style="${_RCL_TD};font-size:11px;color:var(--cream2)">${f.vigente ? '' : 'vencido'}</td></tr>`);
  const con = filas.filter(f => f.margen !== null);
  const bajo = con.filter(f => f.margen < RCL_META).length;
  const perd = con.filter(f => f.margen < 0).length;
  const prom = con.length ? con.reduce((s, f) => s + f.margen, 0) / con.length : null;
  return `<div style="font-size:12px;color:var(--cream2);margin-bottom:6px">${filas.length} productos · margen promedio simple <b style="color:${rclColor(prom)}">${rclPct(prom)}</b> · ${bajo} por debajo de ${RCL_META} %${perd ? ` · <b style="color:#b91c1c">${perd} con pérdida</b>` : ''}${filas.length - con.length ? ` · ${filas.length - con.length} sin costo` : ''}</div>
    <div class="row" style="gap:8px;flex-wrap:wrap;align-items:flex-end;margin-bottom:8px">
      <div class="col sm" style="min-width:130px"><label>Simular: precios ± %</label><input type="number" step="0.5" value="${_rclPP || ''}" placeholder="0" onchange="rclSimPct('p',this.value)"></div>
      <div class="col sm" style="min-width:130px"><label>Simular: costos ± %</label><input type="number" step="0.5" value="${_rclPC || ''}" placeholder="0" onchange="rclSimPct('c',this.value)"></div>
      <div class="col" style="flex:none"><button class="btn btn-out btn-sm" onclick="rclSimLimpiar()">↺ Volver al estándar</button></div></div>
    <div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;min-width:1180px"><thead><tr>
      <th style="${_RCL_TH}">Código</th><th style="${_RCL_TH}">Producto</th><th style="${_RCL_TH};text-align:right">Precio venta cliente</th><th style="${_RCL_TH};text-align:right">Desc.</th>
      <th style="${_RCL_TH};text-align:right">Precio de colocación</th><th style="${_RCL_TH};text-align:right">Costo std</th><th style="${_RCL_TH};text-align:right">Utilidad</th><th style="${_RCL_TH};text-align:right">Margen</th><th style="${_RCL_TH};text-align:right">Sim. precio</th><th style="${_RCL_TH};text-align:right">Sim. costo</th><th style="${_RCL_TH};text-align:right">Sim. utilidad</th><th style="${_RCL_TH};text-align:right">Sim. margen</th><th style="${_RCL_TH}"></th>
    </tr></thead><tbody>${cuerpo}</tbody></table></div>`;
}

function rclRealHTML(cli) {
  const filtros = `<div class="row" style="gap:8px;flex-wrap:wrap;align-items:flex-end;margin-bottom:10px">
    <div class="col sm" style="min-width:140px"><label for="rcl-d">Desde</label><input type="date" id="rcl-d" value="${_rclDesde}" onchange="rclCamb('desde',this.value)"></div>
    <div class="col sm" style="min-width:140px"><label for="rcl-h">Hasta</label><input type="date" id="rcl-h" value="${_rclHasta}" onchange="rclCamb('hasta',this.value)"></div>
    <div class="col sm" style="min-width:150px"><label for="rcl-de">Fecha por</label><select id="rcl-de" onchange="rclCamb('de',this.value)"><option value="entrega" ${_rclFechaDe === 'entrega' ? 'selected' : ''}>Entrega</option><option value="toma" ${_rclFechaDe === 'toma' ? 'selected' : ''}>Toma del pedido</option></select></div>
    <div class="col" style="flex:none"><label style="display:flex;align-items:center;gap:6px;margin-top:18px"><input type="checkbox" style="width:auto" ${_rclSoloPagados ? 'checked' : ''} onchange="rclCamb('pagados',this.checked)"> Solo pagados</label></div>
    <div class="col" style="flex:none"><button class="btn btn-gold" onclick="rclCargarReal()">Consultar</button></div>
  </div>`;
  if (_rclCargando) return filtros + `<div style="padding:14px;color:var(--cream2);font-size:13px">Cargando ventas…</div>`;
  if (!_rclReal) return filtros + `<div style="padding:14px;color:var(--cream2);font-size:13px">Elige el rango y pulsa Consultar.</div>`;
  const filas = rclVentasReales(_rclReal.pedidos, _rclReal.lineas, _pfcProds, _sbRecLista());
  if (!filas.length) return filtros + `<div style="padding:14px;color:var(--cream2);font-size:13px">Sin pedidos de este cliente en el rango.</div>`;
  const grupos = rclAgrupar(filas, _rclProdCat, _rclCats, _pfcOrden);
  const cuerpo = rclGruposHTML(grupos, 8, f => `<tr>
    <td style="${_RCL_TD};white-space:nowrap">${pmEsc(f.cod)}</td><td style="${_RCL_TD}">${pmEsc(f.nombre)}</td>
    <td style="${_RCL_TD}${_RCL_NUM}">${f.unidades}</td>
    <td style="${_RCL_TD}${_RCL_NUM}">${pmMoney(Math.round(f.precioProm))}</td>
    <td style="${_RCL_TD}${_RCL_NUM}">${pmMoney(Math.round(f.venta))}</td>
    <td style="${_RCL_TD}${_RCL_NUM}">${f.costo === null ? 'sin costo' : pmMoney(Math.round(f.costo))}</td>
    <td style="${_RCL_TD}${_RCL_NUM}">${f.utilidad === null ? '—' : pmMoney(Math.round(f.utilidad))}</td>
    <td style="${_RCL_TD}${_RCL_NUM};font-weight:700;color:${rclColor(f.margen)}">${rclPct(f.margen)}</td></tr>`);
  const t = rclTotalesReales(filas);
  return filtros + `<div style="font-size:12px;color:var(--cream2);margin-bottom:6px">${_rclReal.pedidos.length} pedido${_rclReal.pedidos.length === 1 ? '' : 's'} · ${t.unidades} unidades · venta <b>${pmMoney(Math.round(t.venta))}</b> · utilidad <b>${pmMoney(Math.round(t.utilidad))}</b> · margen <b style="color:${rclColor(t.margen)}">${rclPct(t.margen)}</b></div>
    <div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;min-width:760px"><thead><tr>
      <th style="${_RCL_TH}">Código</th><th style="${_RCL_TH}">Producto</th><th style="${_RCL_TH};text-align:right">Unid.</th><th style="${_RCL_TH};text-align:right">Precio prom.</th>
      <th style="${_RCL_TH};text-align:right">Venta</th><th style="${_RCL_TH};text-align:right">Costo</th><th style="${_RCL_TH};text-align:right">Utilidad</th><th style="${_RCL_TH};text-align:right">Margen</th>
    </tr></thead><tbody>${cuerpo}</tbody></table></div>
    <div style="font-size:11px;color:var(--cream2);margin-top:6px">Venta con el precio congelado de cada pedido (no cambia si cambia el portafolio). Sin envío ni IVA.</div>`;
}

function rclHTML(cli, hoy) {
  const th = 'font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:.7px;color:var(--cream2);margin:14px 0 6px';
  return `<div style="${th};margin-top:0">Portafolio vigente · margen sobre el costo estándar presupuestado</div>${rclPortafolioHTML(cli, hoy)}
    <div style="${th}">Ventas reales del cliente en el período</div>${rclRealHTML(cli)}
    <div style="font-size:11px;color:var(--cream2);margin-top:8px">Costo estándar: ${pmEsc(presVigenteTxt())}. La simulación no se guarda ni se imprime. Margen = (precio − costo) ÷ precio; verde desde ${RCL_META} %.</div>`;
}

// ═══════════════════════════════════════════════════════════
// IMPRESIÓN
// ═══════════════════════════════════════════════════════════

function rclImprimir() {
  const cli = _pfcClientes.find(c => c.id === _pfcCli); if (!cli) return;
  const hoy = pmHoy();
  const port = rclFilasPortafolio(pfcFilas(_pfcTodos, _pfcProds, cli.id, _pfcOrden, hoy), _pfcProds, _sbRecLista());
  if (!port.length) { pmToast('Este cliente no tiene productos para imprimir', 'err'); return; }
  const m = n => pmMoney(Math.round(n));
  const fila = (cols, extra) => `<tr${extra ? ' class="' + extra + '"' : ''}>${cols}</tr>`;
  const cat = (txt, n) => `<tr class="cat"><td colspan="${n}">${pmEsc(txt)}</td></tr>`;
  const mc = f => `<td class="n" style="color:${rclColor(f.margen)};font-weight:700">${rclPct(f.margen)}</td>`;
  const g1 = rclAgrupar(port, _rclProdCat, _rclCats, _pfcOrden);
  const cuerpo1 = g1.map(g => cat(g.nombre, 8) + g.filas.map(f => fila(
    `<td>${pmEsc(f.cod)}</td><td>${pmEsc(f.nombre)}</td><td class="n">${m(f.venta)}</td><td class="n">${f.desc ? f.desc + ' %' : ''}</td><td class="n p">${m(f.precio)}</td><td class="n">${f.costo === null ? 'sin costo' : m(f.costo)}</td><td class="n">${f.utilidad === null ? '' : m(f.utilidad)}</td>${mc(f)}`,
    f.vigente ? '' : 'v')).join('')).join('');
  const con = port.filter(f => f.margen !== null), bajo = con.filter(f => f.margen < RCL_META).length;
  const prom = con.length ? con.reduce((s, f) => s + f.margen, 0) / con.length : null;
  let bloque2 = '';
  if (_rclReal && _rclRealCli === cli.id) {
    const real = rclVentasReales(_rclReal.pedidos, _rclReal.lineas, _pfcProds, _sbRecLista());
    if (real.length) {
      const t = rclTotalesReales(real);
      const g2 = rclAgrupar(real, _rclProdCat, _rclCats, _pfcOrden);
      const cuerpo2 = g2.map(g => cat(g.nombre, 8) + g.filas.map(f => fila(
        `<td>${pmEsc(f.cod)}</td><td>${pmEsc(f.nombre)}</td><td class="n">${f.unidades}</td><td class="n">${m(f.precioProm)}</td><td class="n">${m(f.venta)}</td><td class="n">${f.costo === null ? 'sin costo' : m(f.costo)}</td><td class="n">${f.utilidad === null ? '' : m(f.utilidad)}</td>${mc(f)}`)).join('')).join('');
      bloque2 = `<h2>Ventas reales · ${pmEsc(pfcFecha(_rclDesde))} al ${pmEsc(pfcFecha(_rclHasta))} <small>(fecha de ${_rclFechaDe === 'toma' ? 'toma' : 'entrega'}${_rclSoloPagados ? ', solo pagados' : ''})</small></h2>
        <table><thead><tr><th style="width:8%">Código</th><th>Producto</th><th class="n" style="width:8%">Unid.</th><th class="n" style="width:12%">Precio prom.</th><th class="n" style="width:13%">Venta</th><th class="n" style="width:12%">Costo</th><th class="n" style="width:12%">Utilidad</th><th class="n" style="width:9%">Margen</th></tr></thead>
        <tbody>${cuerpo2}${fila(`<td colspan="2">TOTAL</td><td class="n">${t.unidades}</td><td></td><td class="n">${m(t.venta)}</td><td class="n">${m(t.costo)}</td><td class="n">${m(t.utilidad)}</td><td class="n" style="color:${rclColor(t.margen)}">${rclPct(t.margen)}</td>`, 'tot')}</tbody></table>
        <div class="nota">${_rclReal.pedidos.length} pedido(s). Venta con el precio congelado de cada pedido. Sin envío ni IVA.</div>`;
    }
  }
  const datos = [cli.codigo, cli.condicion_pago ? 'Pago: ' + cli.condicion_pago + (cli.dias_credito ? ' (' + cli.dias_credito + ' días)' : '') : ''].filter(Boolean).map(pmEsc).join(' · ');
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Rentabilidad · ${pmEsc(cli.nombre)}</title><style>
    @page{size:letter landscape;margin:12mm}
    *{box-sizing:border-box}
    body{font-family:Arial,Helvetica,sans-serif;font-size:11px;color:#1B2420;margin:0}
    .top{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:3px solid #2E6B45;padding-bottom:8px;margin-bottom:10px}
    .marca{font-family:Georgia,serif;font-size:22px;font-weight:700;color:#2E6B45}
    .marca small{display:block;font-family:Arial,sans-serif;font-size:10px;font-weight:400;color:#5A665F;letter-spacing:1.2px;text-transform:uppercase}
    .tit{text-align:right;font-size:10.5px;color:#5A665F}.tit b{display:block;font-size:15px;color:#1B2420}
    .cli{background:#EEF4EC;border-left:4px solid #2E6B45;padding:7px 12px;margin-bottom:10px;border-radius:0 6px 6px 0}
    .cli .n{font-size:15px;font-weight:700}.cli .d{color:#5A665F;margin-top:2px}
    h2{font-size:13px;margin:12px 0 6px;color:#2E6B45}h2 small{font-weight:400;color:#5A665F;font-size:10.5px}
    table{width:100%;border-collapse:collapse}
    th{background:#2E6B45;color:#fff;font-size:9px;text-transform:uppercase;letter-spacing:.5px;padding:5px 6px;text-align:left}
    td{padding:4.5px 6px;border-bottom:1px solid #D9E2DB}
    th.n,td.n{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}
    td.p{font-weight:700;color:#1F4D31}
    tr.cat td{background:#E3EEDF;font-weight:700;color:#1F4D31;font-size:10.5px;border-bottom:1px solid #B9CDB8}
    tr.v td{color:#999;text-decoration:line-through}
    tr.tot td{font-weight:700;border-top:2px solid #1B2420;background:#F6F9F5}
    thead{display:table-header-group}tr{page-break-inside:avoid}
    .resumen{margin:6px 0;color:#1B2420}
    .nota,.pie{margin-top:8px;color:#5A665F;font-size:9.5px}
    </style></head><body>
    <div class="top"><div class="marca">PanMaestro<small>Pan artesanal · Costa Rica</small></div>
      <div class="tit"><b>Rentabilidad de cliente</b>${pmEsc(pfcFecha(hoy))}</div></div>
    <div class="cli"><div class="n">${pmEsc(cli.nombre)}</div><div class="d">${datos || '&nbsp;'}</div></div>
    <h2>Portafolio vigente · margen sobre el costo estándar presupuestado</h2>
    <div class="resumen">${port.length} productos · margen promedio simple <b style="color:${rclColor(prom)}">${rclPct(prom)}</b> · ${bajo} por debajo de ${RCL_META} %</div>
    <table><thead><tr><th style="width:8%">Código</th><th>Producto</th><th class="n" style="width:13%">Precio venta cliente</th><th class="n" style="width:7%">Desc.</th><th class="n" style="width:13%">Precio de colocación</th><th class="n" style="width:11%">Costo std</th><th class="n" style="width:11%">Utilidad</th><th class="n" style="width:9%">Margen</th></tr></thead>
    <tbody>${cuerpo1}</tbody></table>
    ${bloque2}
    <div class="pie">Costo estándar: ${pmEsc(presVigenteTxt())}. Margen = (precio − costo) ÷ precio; verde desde ${RCL_META} %, ámbar 20–40 %, rojo bajo 20 %. Precios en colones, sin IVA. Impreso el ${pmEsc(pfcFecha(hoy))}.</div>
    <script>window.onload=function(){window.print()}<\/script></body></html>`;
  const w = window.open('', '_blank');
  if (!w) { pmToast('El navegador bloqueó la ventana de impresión', 'err'); return; }
  w.document.write(html);
  w.document.close();
}
