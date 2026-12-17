// abc_ventas.js — Mercadeo › Estrategia de venta › Consulta ABC de ventas en kg (prefijo abv)
//
// REGLAS (Victor, 11 dic 2026):
//   · Análisis ABC del histórico de PEDIDOS, medido en KILOS vendidos (unidades × peso_g ÷ 1000).
//   · Pan y galletas van SEPARADOS: cada uno tiene su propio ranking y su propio 100 %. Lo que es galleta lo dice
//     productos_terminados.tipo (un pedido comercial puede traer las dos cosas; cada línea cae donde le toca).
//   · Tres segmentos con color: A verde, B ámbar, C rojo. Corte editable (por defecto A hasta 80 % y B hasta 95 % acumulado).
//     Regla del corte: un producto es A si, ANTES de sumarlo, el acumulado de kilos aún no llegaba al corte de A
//     (así el producto que cruza el 80 % queda en A); igual para B. El resto es C.
//   · Cuenta como venta: pedidos NO anulados (pan, galletas, comercial) y pedidos promocionales confirmados o más avanzados.
//     NO cuenta: las líneas donadas (donacion) ni la regalía de los promocionales (no se vendieron), ni los cargos de
//     peso ≤ 5 g (envío).
//   · Fechas: por entrega (por defecto) o por toma del pedido; se puede filtrar por estado y por tipo de pedido.
//   · Orden y agrupación: el ranking ABC va por kilos, pero se puede ver por código o por nombre y agrupado por
//     categoría de mercadeo (categoría primero, productos debajo). El segmento no cambia con el orden de la vista.
// Solo LEE de Supabase (pedidos, pedido_lineas, pedido_promo, pedido_promo_det, productos_terminados, categorias,
// producto_categoria). No escribe nada.
// Reutiliza: pvTraerLineas / pvPasaEstado (pedidos_vista.js), pmNombreProd (pm_core.js).

const _abv = {
  desde: '', hasta: '', modo: 'entrega', estado: 'todos',
  tipos: { pan: true, galleta: true, comercial: true, promo: true },
  ver: 'ambos', orden: 'kg', agrupar: false, cutA: 80, cutB: 95,
  cache: null, cargando: 0
};

const _ABV_ESTADOS = [['todos', 'Todos'], ['pendientes', '🟡 Pendientes'], ['cerrados', '✅ Cerrados'], ['pagados', '💰 Pagados'], ['cobrar', '🔴 Por cobrar']];
const _ABV_TIPOS = [['pan', '🍞 Pan'], ['galleta', '🍪 Galletas'], ['comercial', '🏪 Comercial'], ['promo', '🎁 Promocionales']];
const _ABV_LIMITE = 5000;

const _ABV_CSS = `
.abv-stats{display:flex;gap:8px;flex-wrap:wrap;margin:10px 0 14px}
.abv-stat{text-align:center;border:1px solid VAR_BORDER;border-radius:8px;padding:8px 16px;background:VAR_BG}
.abv-stat .l{font-size:10px;text-transform:uppercase;letter-spacing:.8px;color:VAR_MUTED}
.abv-stat .v{font-family:'Playfair Display',serif;font-size:20px;font-weight:900;color:VAR_ACC;line-height:1.15}
.abv-sec{margin:0 0 26px}
.abv-sec h3{font-family:'Playfair Display',serif;font-size:19px;margin:0 0 8px}
.abv-chips{display:flex;gap:8px;flex-wrap:wrap;margin:6px 0}
.abv-chip{border-radius:8px;padding:6px 12px;font-size:12px;border:2px solid transparent}
.abv-chip b{font-size:15px;margin-right:4px}
.abv-barra{display:flex;height:16px;border-radius:8px;overflow:hidden;margin:8px 0 12px;border:1px solid VAR_BORDER}
.abv-barra span{display:block;height:100%}
table.abv{width:100%;border-collapse:collapse;font-size:13px}
table.abv th{text-align:left;font-size:10px;text-transform:uppercase;letter-spacing:.8px;color:VAR_MUTED;border-bottom:2px solid VAR_BORDER;padding:6px 8px}
table.abv td{padding:6px 8px;border-bottom:1px solid VAR_BORDER}
table.abv .n{text-align:right;font-family:'DM Mono',monospace;white-space:nowrap}
table.abv .c{text-align:center}
table.abv tr.cat td{background:VAR_CAT;font-weight:800;border-top:2px solid VAR_BORDER}
table.abv tr.tot td{font-weight:900;border-top:2px solid VAR_BORDER}
.abv-mini{font-size:11px;color:VAR_MUTED}
#abv-root input[type=checkbox]{width:auto;padding:0;margin:0 5px 0 0;vertical-align:middle;box-shadow:none}
#abv-root label:has(>input[type=checkbox]){display:inline-flex;align-items:center;text-transform:none;letter-spacing:0;font-weight:500;cursor:pointer}
.abv-chip.abv-A{background:rgba(46,125,79,.20)} .abv-chip.abv-B{background:rgba(224,160,30,.24)} .abv-chip.abv-C{background:rgba(190,50,42,.18)}
table.abv tr.abv-A td{background:rgba(46,125,79,.20)} table.abv tr.abv-B td{background:rgba(224,160,30,.24)} table.abv tr.abv-C td{background:rgba(190,50,42,.18)}
.abv-chip.abv-A{border-color:#2E7D4F} .abv-chip.abv-B{border-color:#D99A12} .abv-chip.abv-C{border-color:#BE322A}
.abv-barra .abv-A{background:#2E7D4F} .abv-barra .abv-B{background:#E0A01E} .abv-barra .abv-C{background:#BE322A}
.abv-b{display:inline-block;min-width:24px;padding:1px 7px;border-radius:12px;font-weight:900;font-size:12px;color:#fff;text-align:center}
.abv-b.abv-A{background:#2E7D4F} .abv-b.abv-B{background:#C98A14} .abv-b.abv-C{background:#BE322A}
@media print{.abv-chip,.abv-b,.abv-barra span,table.abv tr td{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
`;
const _abvCssApp = () => _ABV_CSS.replace(/VAR_BORDER/g, 'var(--border)').replace(/VAR_BG/g, 'var(--bg3)').replace(/VAR_MUTED/g, 'var(--cream2)').replace(/VAR_ACC/g, 'var(--gold2)').replace(/VAR_CAT/g, 'rgba(46,107,69,.12)');
const _abvCssPrint = () => _ABV_CSS.replace(/VAR_BORDER/g, '#d9cfb8').replace(/VAR_BG/g, '#fff').replace(/VAR_MUTED/g, '#7a6040').replace(/VAR_ACC/g, '#8A5A12').replace(/VAR_CAT/g, '#efe6cc');

// ═══════════════════════════════════════════════════════════
// FUNCIONES PURAS (se prueban sin pantalla)
// ═══════════════════════════════════════════════════════════

function abvKg(n) { return (Number(n) || 0).toLocaleString('es-CR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
function abvPct(n) { return (Math.round((Number(n) || 0) * 10) / 10).toLocaleString('es-CR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + ' %'; }
function abvNum(n) { return (Math.round((Number(n) || 0) * 100) / 100).toLocaleString('es-CR', { maximumFractionDigits: 2 }); }

function abvNombre(pt) {
  const base = pt.nombre || '';
  return pmNombreTienePeso(base) ? base : pmNombreProd(base, pt.peso_g);
}

// Ordena por kilos (mayor primero; empate por código), numera, y asigna A/B/C. Devuelve el total de kg.
function abvSegmentar(items, cutA, cutB) {
  items.sort((a, b) => b.kg - a.kg || String(a.cod || '').localeCompare(String(b.cod || ''), 'es', { numeric: true }));
  const tot = items.reduce((a, x) => a + x.kg, 0);
  let acum = 0;
  items.forEach((x, i) => {
    const antes = tot > 0 ? acum / tot * 100 : 0;
    x.rank = i + 1;
    x.seg = antes < cutA - 1e-9 ? 'A' : antes < cutB - 1e-9 ? 'B' : 'C';
    x.pct = tot > 0 ? x.kg / tot * 100 : 0;
    acum += x.kg;
    x.acum = tot > 0 ? acum / tot * 100 : 0;
  });
  return tot;
}

// ¿El estado de un pedido promocional pasa el filtro de estado de la pantalla?
function abvPromoPasa(estado, filtro) {
  switch (filtro) {
    case 'pendientes': return estado === 'confirmado' || estado === 'producido';
    case 'cerrados':   return estado === 'entregado' || estado === 'cobrado';
    case 'pagados':    return estado === 'cobrado';
    case 'cobrar':     return estado !== 'cobrado';
    default:           return true;
  }
}

// d = { peds, lineas{pedido_id→[]}, promoCab, promoDet, prods, cats, rel }, f = filtros de pantalla
function abvCalcular(d, f) {
  const prodPor = {}; (d.prods || []).forEach(p => { prodPor[p.id] = p; });
  const catDe = {}; (d.rel || []).forEach(r => { catDe[r.producto_id] = r.categoria_id; });
  const catPor = {}; (d.cats || []).forEach(c => { catPor[c.id] = c; });
  const acc = {};
  const avisos = { sinProducto: 0, donadas: 0, regalias: 0 };
  const pedidos = new Set();

  const sumar = (pid, cant, pesoAlt, clavePed) => {
    const pt = prodPor[pid];
    const peso = Number(pt ? pt.peso_g : pesoAlt) || 0;
    if (!pt) { avisos.sinProducto++; return; }
    if (peso <= 5 || !(cant > 0)) return;            // cargo (envío) o línea en cero: no es pan
    const g = acc[pid] = acc[pid] || {
      id: pid, cod: pt.codigo || '', nombre: abvNombre(pt),
      tipo: pt.tipo === 'galleta' ? 'galleta' : pt.tipo === 'restaurante' ? 'restaurante' : 'pan',
      cat: catPor[catDe[pid]] || null, peds: new Set(), unid: 0, kg: 0
    };
    g.peds.add(clavePed); g.unid += cant; g.kg += cant * peso / 1000;
    pedidos.add(clavePed);
  };

  (d.peds || []).forEach(p => {
    if (!f.tipos[p.tipo]) return;
    if (!pvPasaEstado(p, f.estado)) return;
    (d.lineas[p.id] || []).forEach(l => {
      const cant = Number(l.cantidad) || 0;
      if (l.donacion) { avisos.donadas += cant; return; }
      sumar(l.producto_id, cant, 0, 'p' + p.id);
    });
  });

  if (f.tipos.promo) {
    const okPromo = new Set((d.promoCab || []).filter(c => abvPromoPasa(c.estado, f.estado)).map(c => c.id));
    (d.promoDet || []).forEach(l => {
      if (!okPromo.has(l.pedido_id)) return;
      const reg = Number(l.regalia_cant) || 0;
      avisos.regalias += reg;
      sumar(l.producto_id, (Number(l.cantidad) || 0) - reg, l.peso_g, 'r' + l.pedido_id);
    });
  }

  const salida = { pedidos: pedidos.size, avisos };
  ['pan', 'galleta', 'restaurante'].forEach(tipo => {
    const items = Object.values(acc).filter(g => g.tipo === tipo);
    const tot = abvSegmentar(items, f.cutA, f.cutB);
    const seg = { A: { n: 0, kg: 0 }, B: { n: 0, kg: 0 }, C: { n: 0, kg: 0 } };
    items.forEach(x => { seg[x.seg].n++; seg[x.seg].kg += x.kg; x.pedidos = x.peds.size; });
    salida[tipo] = { items, tot, seg, unid: items.reduce((a, x) => a + x.unid, 0) };
  });
  return salida;
}

// Orden de la vista (no cambia el segmento): kg = ranking ABC, código o nombre
function abvOrdenar(items, orden) {
  const cmp = orden === 'nombre'
    ? (a, b) => a.nombre.localeCompare(b.nombre, 'es')
    : orden === 'codigo'
      ? (a, b) => String(a.cod || '￿').localeCompare(String(b.cod || '￿'), 'es', { numeric: true }) || a.nombre.localeCompare(b.nombre, 'es')
      : (a, b) => a.rank - b.rank;
  return items.slice().sort(cmp);
}

// ═══════════════════════════════════════════════════════════
// PANTALLA
// ═══════════════════════════════════════════════════════════

function _abvHoy() { return (typeof pmHoy === 'function') ? pmHoy() : new Date().toISOString().slice(0, 10); }

function abvInit() {
  if (!document.getElementById('abv-css')) {
    const st = document.createElement('style');
    st.id = 'abv-css'; st.textContent = _abvCssApp();
    document.head.appendChild(st);
  }
  if (!_abv.desde && !_abv.hasta && !_abv.iniciado) {
    _abv.iniciado = true;
    _abv.hasta = _abvHoy();
    _abv.desde = _abv.hasta.slice(0, 4) + '-01-01';
  }
  abvRender();
}

function abvPreset(p) {
  const hoy = _abvHoy();
  _abv.hasta = hoy;
  if (p === 'mes') _abv.desde = hoy.slice(0, 8) + '01';
  else if (p === '90') _abv.desde = pmSumarDias(hoy, -90);
  else if (p === 'anio') _abv.desde = hoy.slice(0, 4) + '-01-01';
  else { _abv.desde = ''; _abv.hasta = ''; }
  abvRender();
}

function abvRender() {
  const root = document.getElementById('abv-root');
  if (!root) return;
  const s = _abv;
  const inp = 'style="padding:5px 8px;border:1px solid var(--border);border-radius:6px;background:var(--bg3);color:inherit;font-size:13px"';
  const inpN = 'style="width:62px;padding:5px 8px;border:1px solid var(--border);border-radius:6px;background:var(--bg3);color:inherit;font-size:13px"';
  const opt = (arr, cur) => arr.map(([k, l]) => `<option value="${k}" ${cur === k ? 'selected' : ''}>${l}</option>`).join('');
  const tipos = _ABV_TIPOS.map(([k, l]) => `<label style="margin-right:10px;font-size:12px;white-space:nowrap"><input type="checkbox" ${s.tipos[k] ? 'checked' : ''} onchange="abvSet('tipos.${k}',this.checked)"> ${l}</label>`).join('');
  root.innerHTML = `
    <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:8px">
      <label class="abv-mini">Fecha de <select ${inp} onchange="abvSet('modo',this.value)">${opt([['entrega', 'entrega'], ['toma', 'toma del pedido']], s.modo)}</select></label>
      <label class="abv-mini">Desde <input type="date" ${inp} value="${s.desde}" onchange="abvSet('desde',this.value)"></label>
      <label class="abv-mini">Hasta <input type="date" ${inp} value="${s.hasta}" onchange="abvSet('hasta',this.value)"></label>
      <span class="abv-mini">
        <button class="btn btn-sm" onclick="abvPreset('mes')">Este mes</button>
        <button class="btn btn-sm" onclick="abvPreset('90')">90 días</button>
        <button class="btn btn-sm" onclick="abvPreset('anio')">Este año</button>
        <button class="btn btn-sm" onclick="abvPreset('todo')">Todo</button></span>
      <label class="abv-mini">Estado <select ${inp} onchange="abvSet('estado',this.value)">${opt(_ABV_ESTADOS, s.estado)}</select></label>
    </div>
    <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:8px">
      <label class="abv-mini">Ver <select ${inp} onchange="abvSet('ver',this.value)">${opt([['ambos', 'Pan, galletas y comida'], ['pan', '🍞 Solo pan'], ['galleta', '🍪 Solo galletas'], ['restaurante', '🍽️ Solo comida']], s.ver)}</select></label>
      <label class="abv-mini">Orden <select ${inp} onchange="abvSet('orden',this.value)">${opt([['kg', 'Ranking ABC (kg)'], ['codigo', 'Por código'], ['nombre', 'Por nombre']], s.orden)}</select></label>
      <label style="font-size:12px"><input type="checkbox" ${s.agrupar ? 'checked' : ''} onchange="abvSet('agrupar',this.checked)"> Agrupar por categoría de mercadeo</label>
      <label class="abv-mini">Corte A hasta <input type="number" id="abv-cut-a" min="1" max="98" step="1" ${inpN} value="${s.cutA}" onchange="abvSet('cutA',this.value)"> %</label>
      <label class="abv-mini">Corte B hasta <input type="number" id="abv-cut-b" min="2" max="99" step="1" ${inpN} value="${s.cutB}" onchange="abvSet('cutB',this.value)"> %</label>
    </div>
    <div style="margin-bottom:8px">${tipos}
      <button class="btn btn-sm" onclick="abvCargar()">🔄 Actualizar</button>
      <button class="btn btn-sm" onclick="abvImprimir()">🖨️ Imprimir / PDF</button></div>
    <div id="abv-out"><div class="ph"><span class="ph-icon">⏳</span>Cargando…</div></div>`;
  abvCargar();
}

function abvSet(clave, val) {
  const s = _abv;
  if (clave.startsWith('tipos.')) s.tipos[clave.slice(6)] = !!val;
  else if (clave === 'cutA' || clave === 'cutB') {
    let n = Math.round(Number(val)) || 0;
    if (clave === 'cutA') { s.cutA = Math.min(98, Math.max(1, n || 80)); if (s.cutB <= s.cutA) s.cutB = Math.min(99, s.cutA + 1); }
    else { s.cutB = Math.min(99, Math.max(2, n || 95)); if (s.cutB <= s.cutA) s.cutA = Math.max(1, s.cutB - 1); }
    const a = document.getElementById('abv-cut-a'), b = document.getElementById('abv-cut-b');
    if (a) a.value = s.cutA;
    if (b) b.value = s.cutB;   // los dos cuadritos quedan coherentes sin volver a traer los pedidos
    if (s.cache) abvPintar();
    return;
  }
  else s[clave] = val;
  if (s.hasta && s.desde && s.hasta < s.desde) s.hasta = s.desde;
  if (['desde', 'hasta', 'modo'].includes(clave)) abvRender();
  else if (s.cache) abvPintar();
  else abvCargar();
}

// Pedidos NO anulados en el rango de fechas (entrega o toma). Sin fechas → todos.
async function _abvPedidos(desde, hasta, modo) {
  let q = `*&anulado=not.is.true&limit=${_ABV_LIMITE}&order=fecha.asc`;
  if (desde || hasta) {
    const d = desde || '2000-01-01', h = hasta || '2099-12-31';
    q += (modo === 'toma')
      ? `&fecha=gte.${d}&fecha=lte.${h}`
      : `&or=(and(fecha_entrega.gte.${d},fecha_entrega.lte.${h}),and(fecha_entrega.is.null,fecha.gte.${d},fecha.lte.${h}))`;
  }
  return (await pmDB.get('pedidos', {}, q)) || [];
}

// Pedidos promocionales confirmados o más avanzados (el borrador y el anulado no cuentan)
async function _abvPromo(desde, hasta, modo) {
  const col = modo === 'toma' ? 'fecha_pedido' : 'fecha_entrega';
  let q = '*&estado=in.(confirmado,producido,entregado,cobrado)&limit=2000';
  if (desde) q += `&${col}=gte.${desde}`;
  if (hasta) q += `&${col}=lte.${hasta}`;
  const cab = (await pmDB.get('pedido_promo', {}, q)) || [];
  const det = [];
  const ids = cab.map(c => c.id);
  for (let i = 0; i < ids.length; i += 40) {
    const rows = await pmDB.get('pedido_promo_det', {}, `*&pedido_id=in.(${ids.slice(i, i + 40).join(',')})`);
    if (rows) det.push(...rows);
  }
  return { cab, det };
}

async function abvCargar() {
  const out = document.getElementById('abv-out');
  if (!out) return;
  if (!pmDB.disponible()) { out.innerHTML = '<div class="ph"><span class="ph-icon">⚠️</span>Sin conexión a Supabase — esta consulta necesita traer los pedidos.</div>'; return; }
  const s = _abv, mi = ++s.cargando;
  out.innerHTML = '<div class="ph"><span class="ph-icon">⏳</span>Cargando…</div>';
  try {
    const [peds, prods, cats, rel, promo] = await Promise.all([
      _abvPedidos(s.desde, s.hasta, s.modo),
      pmDB.get('productos_terminados', {}, 'id,codigo,nombre,peso_g,tipo&limit=5000'),
      pmDB.get('categorias', { activo: true }),
      pmDB.get('producto_categoria', {}, '*&limit=5000'),
      _abvPromo(s.desde, s.hasta, s.modo).catch(e => { console.warn('[abv] promocionales no incluidos:', e.message); return { cab: [], det: [], error: e.message }; })
    ]);
    const lineas = await pvTraerLineas(peds.map(p => p.id));
    if (mi !== s.cargando) return;
    s.cache = { peds, lineas, prods: prods || [], cats: cats || [], rel: rel || [], promoCab: promo.cab, promoDet: promo.det, promoError: promo.error || '' };
    abvPintar();
  } catch (e) {
    if (mi !== s.cargando) return;
    console.warn('[abv]', e.message);
    out.innerHTML = `<div class="ph" style="color:var(--red)"><span class="ph-icon">⚠️</span>${pmEsc(e.message)}</div>`;
  }
}

// ── HTML ───────────────────────────────────────────────────

function _abvStat(l, v) { return `<div class="abv-stat"><div class="l">${l}</div><div class="v">${v}</div></div>`; }

function _abvFila(x, mostrarCat) {
  return `<tr class="abv-${x.seg}"><td class="n">${x.rank}</td><td>${pmEsc(x.cod || '')}</td>
    <td>${pmEsc(x.nombre)}${mostrarCat ? ` <span class="abv-mini">· ${pmEsc(x.cat ? x.cat.nombre : 'Sin categoría')}</span>` : ''}</td>
    <td class="n">${x.pedidos}</td><td class="n">${abvNum(x.unid)}</td><td class="n"><b>${abvKg(x.kg)}</b></td>
    <td class="n">${abvPct(x.pct)}</td><td class="n">${abvPct(x.acum)}</td><td class="c"><span class="abv-b abv-${x.seg}">${x.seg}</span></td></tr>`;
}

function abvHtmlGrupo(g, icono, titulo) {
  if (!g.items.length) return `<div class="abv-sec"><h3>${icono} ${titulo}</h3><div class="ph"><span class="ph-icon">📭</span>Sin ventas de ${titulo.toLowerCase()} con estos filtros</div></div>`;
  const n = g.items.length;
  const chips = ['A', 'B', 'C'].map(k => {
    const x = g.seg[k];
    return `<div class="abv-chip abv-${k}"><b>${k}</b> ${x.n} ${x.n === 1 ? 'producto' : 'productos'} (${abvPct(x.n / n * 100)}) · ${abvKg(x.kg)} kg (${abvPct(g.tot > 0 ? x.kg / g.tot * 100 : 0)})</div>`;
  }).join('');
  const barra = ['A', 'B', 'C'].map(k => `<span class="abv-${k}" style="width:${g.tot > 0 ? g.seg[k].kg / g.tot * 100 : 0}%" title="${k}: ${abvKg(g.seg[k].kg)} kg"></span>`).join('');
  let filas = '';
  if (_abv.agrupar) {
    const cats = {};
    g.items.forEach(x => {
      const k = x.cat ? x.cat.id : '_sin';
      const c = cats[k] = cats[k] || { nombre: x.cat ? x.cat.nombre : 'Sin categoría', orden: x.cat ? (x.cat.orden == null ? 9999 : x.cat.orden) : 99999, items: [], kg: 0, unid: 0 };
      c.items.push(x); c.kg += x.kg; c.unid += x.unid;
    });
    filas = Object.values(cats).sort((a, b) => a.orden - b.orden || a.nombre.localeCompare(b.nombre, 'es')).map(c =>
      `<tr class="cat"><td colspan="4">🗂 ${pmEsc(c.nombre)} <span class="abv-mini">(${c.items.length})</span></td><td class="n">${abvNum(c.unid)}</td><td class="n">${abvKg(c.kg)}</td><td class="n">${abvPct(g.tot > 0 ? c.kg / g.tot * 100 : 0)}</td><td></td><td></td></tr>` +
      abvOrdenar(c.items, _abv.orden).map(x => _abvFila(x, false)).join('')).join('');
  } else {
    filas = abvOrdenar(g.items, _abv.orden).map(x => _abvFila(x, true)).join('');
  }
  return `<div class="abv-sec"><h3>${icono} ${titulo} <span class="abv-mini">· ${abvKg(g.tot)} kg · ${n} ${n === 1 ? 'producto' : 'productos'}</span></h3>
    <div class="abv-chips">${chips}</div><div class="abv-barra">${barra}</div>
    <table class="abv"><thead><tr><th class="n">#</th><th>Código</th><th>Producto</th><th class="n">Pedidos</th><th class="n">Unidades</th><th class="n">Kg</th><th class="n">% de los kg</th><th class="n">% acumulado</th><th class="c">Seg.</th></tr></thead>
    <tbody>${filas}<tr class="tot"><td colspan="4">TOTAL ${titulo.toUpperCase()}</td><td class="n">${abvNum(g.unid)}</td><td class="n">${abvKg(g.tot)}</td><td class="n">100,0 %</td><td></td><td></td></tr></tbody></table></div>`;
}

function abvHtml() {
  const s = _abv, c = s.cache;
  const r = abvCalcular(c, s);
  const grupos = [];
  const ver = t => s.ver === 'ambos' || s.ver === t;
  if (ver('pan')) grupos.push(abvHtmlGrupo(r.pan, '🍞', 'Pan'));
  if (ver('galleta')) grupos.push(abvHtmlGrupo(r.galleta, '🍪', 'Galletas'));
  if (ver('restaurante') && r.restaurante.items.length) grupos.push(abvHtmlGrupo(r.restaurante, '🍽️', 'Comida'));
  const rango = (s.desde || s.hasta) ? `del ${s.desde ? pmFmtDate(s.desde) : 'inicio'} al ${s.hasta ? pmFmtDate(s.hasta) : 'hoy'}` : 'todas las fechas';
  const kgTot = ['pan', 'galleta', 'restaurante'].reduce((t, k) => t + (ver(k) ? r[k].tot : 0), 0);
  const nProd = ['pan', 'galleta', 'restaurante'].reduce((t, k) => t + (ver(k) ? r[k].items.length : 0), 0);
  const stats = `<div class="abv-stats">${_abvStat('Pedidos', r.pedidos)}${_abvStat('Productos vendidos', nProd)}${_abvStat('Kilos', abvKg(kgTot))}</div>
    <div class="abv-mini" style="margin-bottom:10px">${s.modo === 'entrega' ? 'Entregas' : 'Pedidos tomados'} ${rango} · pedidos anulados no incluidos ·
      <b style="color:#2E7D4F">A</b> hasta ${s.cutA} % acumulado de los kg · <b style="color:#C98A14">B</b> hasta ${s.cutB} % · <b style="color:#BE322A">C</b> el resto</div>`;
  const notas = [];
  if (r.avisos.donadas) notas.push(`${abvNum(r.avisos.donadas)} unidades donadas no cuentan como venta`);
  if (r.avisos.regalias) notas.push(`${abvNum(r.avisos.regalias)} unidades de regalía en promocionales no cuentan como venta`);
  if (r.avisos.sinProducto) notas.push(`${r.avisos.sinProducto} línea(s) sin producto en el maestro quedaron fuera`);
  if (c.peds.length >= _ABV_LIMITE) notas.push(`<b style="color:#B3261E">Ojo: llegó al límite de ${_ABV_LIMITE} pedidos; acorta el rango de fechas para no dejar pedidos fuera</b>`);
  if (c.promoError) notas.push(`Los pedidos promocionales no se pudieron leer (${pmEsc(c.promoError)})`);
  return stats + grupos.join('') + (notas.length ? `<div class="abv-mini">${notas.join(' · ')}</div>` : '') +
    `<div class="abv-mini" style="margin-top:8px">Kg = unidades × peso del producto ÷ 1000. Un producto es A mientras el acumulado anterior a él no llegue al corte de A (el que cruza el corte queda en A); igual para B. El segmento sale siempre del ranking por kilos, aunque veas la lista por código o por nombre.</div>`;
}

function abvPintar() {
  const out = document.getElementById('abv-out');
  if (!out || !_abv.cache) return;
  out.innerHTML = abvHtml();
}

function abvImprimir() {
  if (!_abv.cache) { pmToast('Espera a que cargue la consulta', 'err'); return; }
  const w = window.open('', '_blank', 'width=1000,height=750');
  if (!w) { pmToast('El navegador bloqueó la ventana de impresión', 'err'); return; }
  w.document.write(`<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>PanMaestro — ABC de ventas en kg</title>
    <link href="https://fonts.googleapis.com/css2?family=Playfair+Display:wght@700;900&family=DM+Sans:wght@400;600;700&display=swap" rel="stylesheet">
    <style>*{box-sizing:border-box;margin:0;padding:0}body{font-family:'DM Sans',sans-serif;font-size:13px;color:#1a1006;padding:28px;background:#fff}tr{page-break-inside:avoid}.abv-sec{page-break-inside:auto}@media print{body{padding:14px}}${_abvCssPrint()}</style></head><body>
    <div style="padding-bottom:10px;border-bottom:3px solid #1a1006;margin-bottom:14px">
      <div style="font-size:11px;font-weight:700;letter-spacing:2px;text-transform:uppercase;color:#8A5A12">PanMaestro</div>
      <div style="font-family:'Playfair Display',serif;font-size:24px;font-weight:900">ABC de ventas en kg</div>
      <div style="font-size:12px;color:#7a6040">emitido ${pmFmtDate(_abvHoy())}</div></div>
    ${abvHtml()}</body></html>`);
  w.document.close();
  w.focus();
  setTimeout(() => { try { w.print(); } catch (e) { /* el usuario imprime a mano */ } }, 600);
}
