// ═══════════════════════════════════════════════════════════════════════════
// 📅 VISTA DE PEDIDOS — Pan y Galletas (1 nov 2026)
//
// Antes: Pedidos de Pan/Galletas solo se podían consultar por la fecha en que
// se TOMÓ el pedido. Ahora hay dos formas de mirar la misma lista:
//   · Ver por CREACIÓN → pedidos tomados ese día (como siempre)
//   · Ver por ENTREGA  → pedidos que hay que entregar ese día (fecha de
//     entrega; si el pedido no tiene, cuenta su fecha de toma)
// y un filtro de ESTADO:
//   · Todos | Pendientes (falta pagarlo O entregarlo) | Cerrados (pagado Y
//     entregado) | Por cobrar (no pagado, esté entregado o no)
// más botones rápidos (hoy por creación, hoy por entrega, mañana, esta
// semana, todos los pendientes, todo lo por cobrar).
//
// Todo el módulo sirve a tres pantallas (kind = 'pan' | 'galleta' | 'com').
// 'com' (Pedidos Comerciales, 7 nov 2026) abre en "Pendientes · todas las
// fechas" y al elegir un estado pendiente/por cobrar muestra todas las fechas;
// poner una fecha o tocar Mañana/Esta semana lo acota a ese día o rango.
// pan.js/galletas.js solo delegan aquí ppCargarSb/ppRender (y pgCargarSb/
// pgRender), así que el resto del código no cambia de forma de llamarlas.
//
// La regla de "pagado / entregado / cerrado" vive en pm_core.js
// (pmEstaPagado, pmEstaEntregado, pmEstaCerrado, pmDiasAtraso).
// ═══════════════════════════════════════════════════════════════════════════

const PV_CFG = {
  pan: {
    tipo: 'pan', icono: '🍞', lsKey: 'pm_pedvista_pan',
    arr: () => G.pedidosPan,
    setArr: v => { G.pedidosPan = v; },
    ids: { fecha: 'pp-fecha', lbl: 'pp-fecha-lbl', lista: 'pp-list', badge: 'pp-tot-badge', barra: 'pp-vista-bar', entrega: 'pp-entrega' },
    bodyPrefix: 'pb-',
    card: p => ppCard(p),
    catalogo: () => [...(G.tiposPan || []), ...(G.tiposRestaurante || [])],   // un pedido de Pan también puede llevar platos de Restaurante (Comida)
    refrescarCatalogo: async () => { await panCargarSb(); if (typeof restCargarSb === 'function') await restCargarSb(); },
    total: p => pmTotalPan(p),
    subtotal: p => pmSubtotalPan(p),
    pend: () => _sbPedidoLineasPendientes,
    limpiarPend: () => { _sbPedidoLineasPendientes = []; },
    lblCreacion: 'Fecha del pedido'
  },
  galleta: {
    tipo: 'galleta', icono: '🍪', lsKey: 'pm_pedvista_galleta',
    arr: () => G.pedidosGalletas,
    setArr: v => { G.pedidosGalletas = v; },
    ids: { fecha: 'pg-fecha', lbl: 'pg-fecha-lbl', lista: 'pg-list', badge: 'pg-tot-badge', barra: 'pg-vista-bar', entrega: 'pg-entrega' },
    bodyPrefix: 'pgb-',
    card: p => pgCard(p),
    catalogo: () => G.tiposGalleta,
    refrescarCatalogo: () => gallCargarSb(),
    total: p => pmTotalGall(p),
    subtotal: p => pmSubtotalGall(p),
    pend: () => _sbLineasPendientesGalletas,
    limpiarPend: () => { _sbLineasPendientesGalletas = []; },
    lblCreacion: 'Fecha'
  },
  com: {
    tipo: 'comercial', icono: '🏪', lsKey: 'pm_pedvista_com',
    arr: () => G.pedidosCom,
    setArr: v => { G.pedidosCom = v; },
    ids: { fecha: 'pc-fecha', lbl: 'pc-fecha-lbl', lista: 'pc-list', badge: 'pc-tot-badge', barra: 'pc-vista-bar', entrega: 'pc-entrega' },
    bodyPrefix: 'pb-sb-',
    card: p => pcCard(p),
    catalogo: () => pmTodosProductos(),
    refrescarCatalogo: async () => { await panCargarSb(); await gallCargarSb(); if (typeof restCargarSb === 'function') await restCargarSb(); },
    total: p => pmTotalCom(p),
    subtotal: p => pmSubtotalCom(p),
    pend: () => _sbPedComLineasPendientes,
    limpiarPend: () => { _sbPedComLineasPendientes = []; },
    lblCreacion: 'Fecha del pedido',
    saveKey: 'comercial',
    estadoTodasFechas: true,
    // 11 nov 2026: en Comerciales, "todas las fechas" sirve con CUALQUIER estado
    // (Cerrados, Pagados, Todos) y hay buscador por # de pedido / cliente. Antes,
    // al elegir Cerrados o Todos se volvía al día del selector y un pedido cerrado
    // por error desaparecía de la lista sin forma de verlo ni reabrirlo.
    todasCualquierEstado: true,
    busqueda: true,
    construir: (sb, lineasSb, local) => pcConstruirDeSb(sb, lineasSb, local),
    antes: () => pcReintentarPendientes(),
    ordenar: (a, b) => String(b.numPed || '').localeCompare(String(a.numPed || ''))
  }
};

// Estado de la vista de cada pantalla (en memoria; solo "Ver por" se recuerda).
//   modo   : 'creacion' | 'entrega'
//   estado : 'todos' | 'pendientes' | 'cerrados' | 'cobrar'
//   rango  : 'dia' (la fecha del selector) | 'manana' | 'semana' | 'ult7' | 'rango' (Desde/Hasta elegidos) | 'todas'
//   busq   : texto buscado (# de pedido o cliente); si hay, ignora fechas y estado
const _pvEstado = {
  pan:     { modo: 'creacion', estado: 'todos', rango: 'dia', busq: '', desde: '', hasta: '' },
  galleta: { modo: 'creacion', estado: 'todos', rango: 'dia', busq: '', desde: '', hasta: '' },
  com:     { modo: 'entrega', estado: 'pendientes', rango: 'todas', busq: '', desde: '', hasta: '' }
};
const _pvReq = { pan: 0, galleta: 0, com: 0 };        // descarta respuestas que llegan tarde
const _pvCargando = { pan: false, galleta: false, com: false };

// ── Rango de fechas de la vista (null = todas las fechas) ───────────────────
// Número de pedido para pan y galletas (como los comerciales, que ya lo traían): PAN-0000001 / GAL-0000001.
// Sale de la tabla correlativos (tipos pedido_pan y pedido_galleta). Devuelve null si no hay conexión.
async function pvNumeroNuevo(tipo) {
  const cfg = tipo === 'galleta' ? { c: 'pedido_galleta', pre: 'GAL-' } : { c: 'pedido_pan', pre: 'PAN-' };
  try { return _corrFmt(await _corrSiguiente(cfg.c), cfg.pre); } catch (e) { return null; }
}

function pvRango(kind) {
  const st = _pvEstado[kind], cfg = PV_CFG[kind];
  const hoy = pmHoy();
  if (st.busq) return null;                      // buscando: en todas las fechas
  if (st.rango === 'rango')  return { desde: st.desde || st.hasta || hoy, hasta: st.hasta || st.desde || hoy };
  if (st.rango === 'ult7')   return { desde: pmSumarDias(hoy, -6), hasta: hoy };
  if (st.rango === 'manana') { const d = pmSumarDias(hoy, 1); return { desde: d, hasta: d }; }
  if (st.rango === 'semana') return { desde: hoy, hasta: pmSumarDias(hoy, 6) };
  if (st.rango === 'todas')  return null;
  const el = document.getElementById(cfg.ids.fecha);
  const f = (el && el.value) || hoy;
  return { desde: f, hasta: f };
}

// Fecha que cuenta para la vista actual: la de toma o la de entrega.
function pvFechaClave(p, st) {
  return String((st.modo === 'entrega' ? pmFechaProd(p) : p.date) || '');
}

function pvEnRango(p, st, r) {
  if (!r) return true;
  const f = pvFechaClave(p, st);
  return f >= r.desde && f <= r.hasta;
}

function pvPasaEstado(p, estado) {
  switch (estado) {
    case 'pendientes': return !pmEstaCerrado(p);
    // Cada pedido abierto cae en una sola de estas tres (24 dic 2026)
    case 'producir':   return pmFaltaProducir(p);
    case 'entregar':   return pmFaltaEntregar(p) && !pmFaltaProducir(p);
    case 'entregado_sin_pagar': return pmEstaEntregado(p.status) && !pmEstaPagado(p.status);
    case 'cerrados':   return pmEstaCerrado(p);
    case 'pagados':    return pmEstaPagado(p.status);
    case 'cobrar':     return !pmEstaPagado(p.status);
    default:           return true;
  }
}

// Texto buscado dentro del # de pedido o del cliente (sin importar mayúsculas).
function pvPasaBusq(p, q) {
  const t = String(q || '').trim().toLowerCase();
  if (!t) return true;
  return [p.numPed, p.cliNom, p.cli].map(x => String(x || '').toLowerCase()).join(' ').includes(t);
}

function pvCoincide(p, st, r) {
  // Los anulados solo se ven en la vista «Anulados»; en las demás no cuentan (ni en la caché)
  if (p.anulado) return st.estado === 'anulados' && (st.busq ? pvPasaBusq(p, st.busq) : pvEnRango(p, st, r));
  if (st.estado === 'anulados') return false;
  if (st.busq) return pvPasaBusq(p, st.busq);
  return pvEnRango(p, st, r) && pvPasaEstado(p, st.estado);
}

// Lista de pedidos que muestra la vista ahora mismo (desde la caché local).
const _pvAnulados = { pan: [], galleta: [], com: [] };   // vista «🚫 Anulados» (caché aparte)
function pvLista(kind) {
  const cfg = PV_CFG[kind], st = _pvEstado[kind];
  const r = pvRango(kind);
  const lista = (st.estado === 'anulados' ? (_pvAnulados[kind] || []) : cfg.arr()).filter(p => pvCoincide(p, st, r));
  // Un solo día por creación: se deja el orden de siempre (el de captura).
  // Cualquier otra vista se ordena por fecha para poder agrupar por día.
  const simple = st.modo === 'creacion' && st.rango === 'dia' && !st.busq;
  if (!simple) lista.sort((a, b) => pvFechaClave(a, st).localeCompare(pvFechaClave(b, st)) || (cfg.ordenar ? cfg.ordenar(a, b) : 0));
  else if (cfg.ordenar) lista.sort(cfg.ordenar);
  return lista;
}

// ── Textos ──────────────────────────────────────────────────────────────────
const _PV_ESTADOS = [
  ['todos', 'Todos'], ['pendientes', '🟡 Pendientes'], ['cerrados', '✅ Cerrados'], ['pagados', '💰 Pagados'], ['cobrar', '🔴 Por cobrar'], ['anulados', '🚫 Anulados']
];

function pvEtiquetaVista(kind) {
  const st = _pvEstado[kind];
  const r = pvRango(kind);
  const que = st.modo === 'entrega' ? 'entregas' : 'pedidos tomados';
  let donde;
  if (st.busq)                    donde = `de todas las fechas que contienen «${st.busq}»`;
  else if (st.rango === 'ult7')   donde = `de los últimos 7 días (${pmFmtDateShort(r.desde)} al ${pmFmtDateShort(r.hasta)})`;
  else if (st.rango === 'rango')  donde = `del ${pmFmtDate(r.desde)} al ${pmFmtDate(r.hasta)}`;
  else if (st.rango === 'manana')      donde = `de mañana (${pmFmtDate(r.desde)})`;
  else if (st.rango === 'semana') donde = `de esta semana (${pmFmtDateShort(r.desde)} al ${pmFmtDateShort(r.hasta)})`;
  else if (st.rango === 'todas')  donde = 'de todas las fechas';
  else donde = `del ${pmFmtDate(r.desde)}`;
  const est = st.busq ? '' : ({ todos: '', pendientes: ' · pendientes', cerrados: ' · cerrados', pagados: ' · pagados', cobrar: ' · por cobrar', anulados: ' · anulados' }[st.estado] || '');
  return `${que} ${donde}${est}`;
}

function pvUnidades(lista) {
  return lista.reduce((s, p) => s + (p.lineas || []).reduce((a, l) => a + (l.cant || 0), 0), 0);
}

// ── Chips visibles en cada pedido (pago / estado / atraso / fechas) ─────────
function _pvChip(txt, color, rgb, title) {
  return `<span title="${title}" style="font-size:10px;color:${color};background:rgba(${rgb},.1);border:1px solid rgba(${rgb},.25);border-radius:8px;padding:1px 7px;white-space:nowrap">${txt}</span>`;
}

function pvChips(p) {
  const pagado = pmEstaPagado(p.status);
  const cerrado = pmEstaCerrado(p);
  let h = pagado
    ? _pvChip('💰 Pagado', 'var(--green)', '22,163,74', 'Ya está pagado')
    : _pvChip('🔴 Por cobrar', 'var(--red)', '220,38,38', 'Todavía falta cobrarlo');
  h += cerrado
    ? _pvChip('✅ Cerrado', 'var(--cream2)', '120,120,120', 'Pagado y entregado')
    : _pvChip('🟡 Abierto', 'var(--gold)', '200,146,42', 'Falta pagarlo o entregarlo');
  const dias = pmDiasAtraso(p);
  if (dias > 0) h += _pvChip(`⚠️ Atrasado ${dias} d`, 'var(--red)', '220,38,38', 'La fecha de entrega ya pasó y el pedido sigue sin entregar');
  if (p.horaEntrega) h += _pvChip('🕐 ' + pmEsc(p.horaEntrega), 'var(--cream2)', '120,120,120', 'Hora de entrega');
  if (p.nota) h += _pvChip('📝 nota', 'var(--gold)', '200,146,42', pmEsc(p.nota));
  const kind = G.pedidosPan.includes(p) ? 'pan' : G.pedidosGalletas.includes(p) ? 'galleta' : 'com';
  const favor = p._sbId ? Math.round((_pvAbonos[p._sbId] || 0) - PV_CFG[kind].total(p)) : 0;
  if (favor > 0) h += _pvChip('💸 Por pagar al cliente ' + pmMoney(favor), 'var(--red)', '220,38,38', 'Lo abonado supera el total del pedido');
  if (p._sbId && _pvAvisoOP[p._sbId]) h += _pvChip('🔴 Cambió después de la OP', 'var(--red)', '220,38,38', pmEsc(_pvAvisoOP[p._sbId].cambios.join(' | '))) + `<button class="btn btn-out btn-xs" onclick="event.stopPropagation();pvEnterado('${p._sbId}')">✔ Producción enterada</button>`;
  return h;
}

// ── Semáforo rojo: el pedido cambió después de emitir su OP (24 dic 2026) ─────
// Rojo mientras el último cambio sea posterior a la última OP ligada y al último «Producción enterada».
const PV_CAMBIOS_OP = ['Línea agregada', 'Línea editada', 'Línea quitada', 'Cantidad editada', 'Línea ajustada', 'Fecha de entrega', 'Anulado'];
let _pvAvisoOP = {};   // pedido_id → { num, cli, cambios: [texto] }
let _pvAvisoOPTs = 0;
function pvCambiosOP(enlaces, peds, hist) {
  const t = v => new Date(v).getTime() || 0, desde = {}, res = {};
  enlaces.forEach(e => { if (e.pedido_tipo === 'P' && e.op_ordenes && e.op_ordenes.estado !== 'anulada') desde[e.pedido_id] = Math.max(desde[e.pedido_id] || 0, t(e.created_at)); });
  hist.forEach(h => { if (h.accion === 'Producción enterada' && desde[h.pedido_id]) desde[h.pedido_id] = Math.max(desde[h.pedido_id], t(h.created_at)); });
  peds.forEach(p => {
    if (!desde[p.id] || (!p.anulado && !pmFaltaEntregar(p))) return;
    const c = hist.filter(h => h.pedido_id === p.id && PV_CAMBIOS_OP.includes(h.accion) && t(h.created_at) > desde[p.id]);
    if (c.length) res[p.id] = { num: p.numero_pedido, cli: p.cliente_nom, cambios: c.map(h => h.accion + (h.detalle ? ': ' + h.detalle : '')) };
  });
  return res;
}
async function pvCargarAvisosOP() {
  _pvAvisoOPTs = Date.now();
  if (!pmDB.disponible()) return _pvAvisoOP;
  try {
    const enlaces = (await pmDB.get('op_pedidos', {}, 'pedido_tipo,pedido_id,created_at,op_ordenes(estado)&pedido_tipo=eq.P&limit=5000')) || [];
    const ids = [...new Set(enlaces.map(e => e.pedido_id))];
    const peds = [], hist = [];
    for (let i = 0; i < ids.length; i += 100) {
      const lista = ids.slice(i, i + 100).join(',');
      peds.push(...((await pmDB.get('pedidos', {}, 'id,numero_pedido,cliente_nom,status,anulado&id=in.(' + lista + ')')) || []));
      hist.push(...((await pmDB.get('pedido_historial', {}, 'pedido_id,accion,detalle,created_at&pedido_id=in.(' + lista + ')&order=created_at.asc&limit=5000')) || []));
    }
    const antes = JSON.stringify(_pvAvisoOP);
    _pvAvisoOP = pvCambiosOP(enlaces, peds, hist);
    if (JSON.stringify(_pvAvisoOP) !== antes) ['pan', 'galleta', 'com'].forEach(k => { if (document.getElementById(PV_CFG[k].ids.barra)) pvRender(k); });
  } catch (e) { console.warn('[avisoOP]', e.message); }
  return _pvAvisoOP;
}
async function pvEnterado(sbId) {
  try {
    await pmDB.insert('pedido_historial', { pedido_id: sbId, accion: 'Producción enterada', usuario: (await pvUsuario()) || null }, false);
    pmToast('Anotado: producción enterada ✓');
    await pvCargarAvisosOP();
    pvBannerOP();
  } catch (e) { pmToast('No se guardó: ' + e.message, 'err'); }
}
// Cartel en «Pedidos por producir»
function pvBannerOP() {
  const out = document.getElementById(_pvBannerDe);
  if (!out) return;
  let el = document.getElementById('pv-op-aviso');
  if (!el) { el = document.createElement('div'); el.id = 'pv-op-aviso'; out.parentNode.insertBefore(el, out); }
  const l = Object.entries(_pvAvisoOP);
  el.innerHTML = l.length ? `<div class="card" style="border:2px solid var(--red);font-size:13px"><b style="color:var(--red)">🔴 ${l.length} pedido(s) cambiaron después de su OP</b>${l.map(([id, a]) => `<div style="margin-top:8px"><b>${pmEsc(a.num || '')} · ${pmEsc(a.cli || '')}</b><br>${a.cambios.map(pmEsc).join('<br>')}<br><button class="btn btn-out btn-sm" onclick="pvEnterado('${id}')">✔ Producción enterada</button></div>`).join('')}</div>` : '';
}
const _pvBannerDe = 'lpp-hoja';

function pvChipFechas(p) {
  let h = '';
  if (p.date) h += `<span title="Fecha en que se tomó el pedido" style="font-size:11px;color:var(--cream2);background:rgba(120,120,120,.08);border:1px solid rgba(120,120,120,.2);border-radius:8px;padding:1px 7px;white-space:nowrap">📝 Tomado ${pmFmtDate(p.date)}</span>`;
  if (p.fechaEntrega) h += `<span title="Fecha de entrega" style="font-size:11px;color:var(--blue);background:rgba(37,99,235,.08);border:1px solid rgba(37,99,235,.2);border-radius:8px;padding:1px 7px;white-space:nowrap">📅 Entrega ${pmFmtDate(p.fechaEntrega)}</span>`;
  return h;
}

// ── Anulados ────────────────────────────────────────────────────────────────
// Un pedido NUNCA se borra: se anula (queda con su número, el motivo y la fecha) y deja de contar en todo.
// Pagado: primero se reversa la venta (Reversos → nota de crédito), así la contabilidad queda con su rastro.
function pvCardAnulado(p, cfg) {
  const num = p.numPed ? '#' + pmEsc(p.numPed) + ' · ' : '';
  const f = p.anuladoAt ? String(p.anuladoAt).slice(0, 10).split('-').reverse().join('/') : '';
  return `<div class="card" style="opacity:.75;border-left:4px solid var(--red)">
    <div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:center">
      <div><b style="text-decoration:line-through">${num}${pmEsc(p.cli || '—')}</b> <span class="badge" style="background:#F6E5E5;color:#9B3030">ANULADO</span></div>
      <div style="font-size:12px;color:var(--cream2)">${pmFmtDate(p.date)}${p.fechaEntrega ? ' · entrega ' + pmFmtDate(p.fechaEntrega) : ''}</div></div>
    <div style="font-size:12px;color:var(--cream2);margin-top:4px">Motivo: <b>${pmEsc(p.anuladoMotivo || '—')}</b>${f ? ' · anulado el ' + f : ''}</div></div>`;
}

async function pvAnular(kind, id) {
  const cfg = PV_CFG[kind];
  const p = cfg.arr().find(x => String(x.id) === String(id));
  if (!p || p.anulado) return;
  if (pvEsVenta(p.status)) {
    pmToast('Un pedido entregado o pagado es una venta: no se anula ni se reabre, se corrige con una nota de crédito (↩️ Reversar venta).', 'err', 9000);
    return;
  }
  const etiqueta = (p.numPed ? '#' + p.numPed + ' · ' : '') + (p.cli || 'sin cliente');
  const motivo = await pmPedirMotivo('Anular el pedido ' + etiqueta, 'El pedido no se borra: queda con su número y este motivo, y deja de contar en reportes, producción y cartera.');
  if (motivo === null) return;
  if (!p._sbId && p._sbCreatePromise) { try { await p._sbCreatePromise; } catch (e) { /* si no llegó a la base, es solo local */ } }
  if (p._sbId) {
    if (!pmDB.disponible()) { pmToast('Hace falta conexión con Supabase para anular el pedido', 'err'); return; }
    try { await pmDB.pedidos.anular(p._sbId, motivo.trim()); }
    catch (e) {
      const falta = /anulado|column|42703/i.test(e.message);
      pmToast(falta ? 'Para anular pedidos corré sql_anulaciones.sql en Supabase' : 'No se pudo anular: ' + e.message, 'err', 8000);
      return;
    }
  }
  pvLog(kind, p, 'Anulado', motivo.trim());
  pvSincDonacion(kind, p, { quitar: true });
  // Sale de la lista de trabajo (queda en la vista «🚫 Anulados»)
  cfg.setArr(cfg.arr().filter(x => x !== p));
  pmSave(cfg.saveKey || 'pedidos');
  pvRender(kind);
  pmToast('✓ Pedido anulado');
}

// ── Carga de un día de entrega (para avisar antes de prometer) ──
function pvCargaDia(fecha) {
  let pedidos = 0, unidades = 0;
  ['pan', 'galleta', 'com'].forEach(k => {
    PV_CFG[k].arr().forEach(p => {
      if (p.anulado) return;
      if ((p.fechaEntrega || p.date) !== fecha) return;
      pedidos++; unidades += (p.lineas || []).reduce((a, l) => a + (l.cant || 0), 0);
    });
  });
  return { pedidos, unidades };
}

// ── Hoja de entrega: imprime lo que se ve en pantalla, por fecha de entrega y hora ──
function pvHojaEntrega(kind) {
  const lista = pvLista(kind).filter(p => !p.anulado);
  if (!lista.length) { pmToast('No hay pedidos en pantalla para la hoja de entrega', 'err'); return; }
  const todos = pmTodosProductos();
  const nom = l => kind === 'galleta' ? pmNombreGall(l.pid) : kind === 'com' ? ((todos.find(x => x.id === l.pid) || {}).nombre || l.pid) : pmNombrePan(l.pid);
  const cliDe = p => kind === 'com' ? (p.cliNom || '') : (p.cli || '');
  const orden = lista.slice().sort((a, b) =>
    String(a.fechaEntrega || a.date || '').localeCompare(String(b.fechaEntrega || b.date || ''))
    || String(a.horaEntrega || '99').localeCompare(String(b.horaEntrega || '99'))
    || cliDe(a).localeCompare(cliDe(b)));
  const mon = n => '₡' + Math.round(n).toLocaleString('es-CR');
  let fechaAnt = '', totU = 0, totC = 0;
  const filas = orden.map(p => {
    const f = p.fechaEntrega || p.date || '';
    const u = (p.lineas || []).reduce((a, l) => a + (l.cant || 0), 0);
    const saldo = pmEstaPagado(p.status) ? 0 : pvSaldo(kind, p);
    totU += u; totC += saldo;
    const cab = f !== fechaAnt ? `<tr class="dia"><td colspan="5">📅 ${pmEsc(pmFmtDate(f))}</td></tr>` : '';
    fechaAnt = f;
    const items = (p.lineas || []).map(l => `${l.cant}× ${pmEsc(nom(l))}${l.inst ? ' <i>(' + pmEsc(l.inst) + ')</i>' : ''}`).join('<br>');
    return cab + `<tr>
      <td class="h">${pmEsc(p.horaEntrega || '—')}</td>
      <td><b>${pmEsc(cliDe(p))}</b><div class="s">${pmEsc(p.numPed || '#' + p.id)}${p.canal ? ' · ' + pmEsc(p.canal) : ''}</div>${p.dirEntrega ? `<div class="s">📍 ${pmEsc(p.dirEntrega)}</div>` : ''}${p.nota ? `<div class="n">📝 ${pmEsc(p.nota)}</div>` : ''}</td>
      <td>${items}</td>
      <td class="r">${u}</td>
      <td class="r">${saldo > 0 ? '<b>' + mon(saldo) + '</b>' : '<span class="s">pagado</span>'}</td></tr>`;
  }).join('');
  const titulo = kind === 'galleta' ? 'Hoja de entrega · galletas' : kind === 'com' ? 'Hoja de entrega · comercial' : 'Hoja de entrega · pan';
  const win = window.open('', '_blank');
  if (!win) { pmToast('El navegador bloqueó la ventana de impresión', 'err'); return; }
  win.document.write(`<!DOCTYPE html><html><head><meta charset="UTF-8"><title>${titulo}</title><style>
    *{box-sizing:border-box;margin:0;padding:0}body{font-family:Arial,sans-serif;font-size:12px;color:#1a1a1a;padding:24px}
    h1{font-size:20px}.sub{color:#666;margin:2px 0 14px}table{width:100%;border-collapse:collapse}
    th{text-align:left;font-size:10px;text-transform:uppercase;letter-spacing:.7px;color:#555;border-bottom:2px solid #1a1a1a;padding:6px}
    td{padding:7px 6px;border-bottom:1px solid #ddd;vertical-align:top}.r{text-align:right;white-space:nowrap}.h{white-space:nowrap;font-weight:700}
    .s{font-size:11px;color:#666}.n{font-size:11px;color:#8a4b00;margin-top:2px}tr.dia td{background:#f1f1f1;font-weight:700;border-bottom:none}
    tfoot td{font-weight:700;border-top:2px solid #1a1a1a;border-bottom:none}
    @media print{body{padding:10px}tr{page-break-inside:avoid}}</style></head><body>
    <h1>PanMaestro · ${titulo}</h1><div class="sub">${orden.length} pedido(s) · impreso el ${pmEsc(pmFmtDate(pmHoy()))}</div>
    <table><thead><tr><th>Hora</th><th>Cliente / entrega</th><th>Pedido</th><th class="r">Unid.</th><th class="r">Cobrar</th></tr></thead>
    <tbody>${filas}</tbody><tfoot><tr><td colspan="3" class="r">Totales</td><td class="r">${totU}</td><td class="r">${mon(totC)}</td></tr></tfoot></table>
    <script>window.onload=function(){setTimeout(function(){window.print()},300)}</script></body></html>`);
  win.document.close();
}

// ── Ciclo del pedido (regla de Victor, 16 dic 2026) ──
//  · Pedido / En proceso: venta potencial, se modifica al 100 %.
//  · Por entregar: ya producido y reservado (inventario reservado), no despachado → NO se modifica (se regresa a En proceso o se anula).
//  · Entregado / Entregado por pagar / Colocado en recepción / Pagado: es VENTA → solo lectura, se corrige con NOTA DE CRÉDITO.
function pvEsVenta(st) { const s = String(st || '').toLowerCase(); return pmEstaPagado(s) || pmEstaEntregado(s) || s.includes('recepción'); }
function pvEsReservado(st) { const s = String(st || '').toLowerCase(); return !pvEsVenta(s) && s.includes('por entregar'); }
function pvAvisoPagado(st) { const pre = /por producir|en proceso/i.test(String(st || '')); pmToast(pre ? '🔒 Pedido prepagado: su pago ya está registrado y no se edita ni se reabre. Para corregirlo usa ↩️ Nota de crédito.' : '🔒 Este pedido ya es una venta: no se edita ni se reabre. Para corregirlo usa ↩️ Nota de crédito.', 'err', 6500); }
function pvAvisoReservado() { pmToast('🔒 Pedido por entregar (ya producido, inventario reservado): no se modifica. Regrésalo a «En proceso» para liberar la reserva y cambiarlo, o anúlalo.', 'err', 7500); }
function pvPagadoNoEdita(p) { if (!p) return false; if (pvEsVenta(p.status)) { pvAvisoPagado(p.status); return true; } if (pvEsReservado(p.status)) { pvAvisoReservado(); return true; } return false; }
// Una venta (entregada o pagada) no vuelve atrás por cambio de estado; lo pagado tampoco deja de estar pagado
function pvPagadoBloqueaCambio(prev, nuevo) { if ((pvEsVenta(prev) && !pvEsVenta(nuevo)) || (pmEstaPagado(prev) && !pmEstaPagado(nuevo))) { pvAvisoPagado(prev); return true; } return false; }
// Entregado (pagado o no): la fecha ya es historia y no se cambia, para no maquillar el OTIF.
// Lo prepagado sin entregar sí puede moverse de fecha.
function pvFechaNoEdita(p) { if (pmFaltaEntregar(p)) return false; pmToast('🔒 Pedido ya entregado: la fecha de entrega no se cambia.', 'err', 6000); return true; }
// Cantidad válida = entero ≥ 1. Antes un vacío o 0 se volvía 1 en silencio y un negativo pasaba.
function pvCantValida(v) {
  const n = Number(String(v === undefined || v === null ? '' : v).trim().replace(',', '.'));
  if (!Number.isInteger(n) || n < 1) { pmToast('La cantidad debe ser un número entero de 1 o más', 'err', 4500); return null; }
  return n;
}
// Abre «Reversar venta» ya filtrada en la venta de ese pedido.
function pvNotaCredito(kind, id) {
  const p = PV_CFG[kind].arr().find(x => String(x.id) === String(id));
  if (!p) return;
  if (!pmEstaPagado(p.status) && typeof pcNcAbrir === 'function') { pcNcAbrir(p.id, kind); return; }   // aún sin cobrar: nota financiera sobre la factura
  window._rvsPend = ({ pan: 'PAN-', galleta: 'GALL-', com: 'COM-' }[kind]) + p.id;   // reversos.js lo toma al abrir la pestaña
  showTab('pg-reversos');
}

// ── Abonos (recibos vigentes) por pedido: el «por cobrar» del resumen es pedido − abonos ──
// Mapa pedido_id (Supabase) → monto cobrado. Se refresca solo, sin bloquear la pantalla.
let _pvAbonos = {}, _pvAbonosTs = 0, _pvAbonosCargando = false;
function pvAbonosRefrescar() { _pvAbonosTs = 0; try { ['pan', 'galleta', 'com'].forEach(k => { if (document.getElementById(PV_CFG[k].ids.barra)) pvRenderBarra(k, pvLista(k)); }); } catch (e) {} }
async function _pvCargarAbonos() {
  if (_pvAbonosCargando || !pmDB.disponible()) return;
  _pvAbonosCargando = true; _pvAbonosTs = Date.now();
  try {
    const rows = (await pmDB.get('recibo', { estado: 'vigente' }, 'pedido_id,monto&limit=5000')) || [];
    if (typeof dvlComoRecibos === 'function') rows.push(...await dvlComoRecibos());
    const m = {};
    rows.forEach(r => { m[r.pedido_id] = (m[r.pedido_id] || 0) + (Number(r.monto) || 0); });
    const cambio = JSON.stringify(m) !== JSON.stringify(_pvAbonos);
    _pvAbonos = m;
    _pvAbonosCargando = false;
    if (cambio) ['pan', 'galleta', 'com'].forEach(k => { if (document.getElementById(PV_CFG[k].ids.barra)) pvRenderBarra(k, pvLista(k), true); });
  } catch (e) { console.warn('[pvAbonos]', e.message); _pvAbonosCargando = false; }
}
// Saldo de un pedido = total − abonos vigentes (nunca negativo).
function pvSaldo(kind, p) {
  const tot = PV_CFG[kind].total(p);
  const ab = p._sbId ? (_pvAbonos[p._sbId] || 0) : 0;
  return Math.max(0, Math.round((tot - ab) * 100) / 100);
}

// ── Barra de consulta + resumen ─────────────────────────────────────────────
function pvRenderBarra(kind, lista, sinRecargar) {
  const cfg = PV_CFG[kind], st = _pvEstado[kind];
  if (!sinRecargar && Date.now() - _pvAbonosTs > 3000) _pvCargarAbonos();
  if (!sinRecargar && Date.now() - _pvAvisoOPTs > 3000) pvCargarAvisosOP();
  const el = document.getElementById(cfg.ids.barra);
  if (!el) return;
  const hoy = pmHoy();
  const fechaEl = document.getElementById(cfg.ids.fecha);
  const f = (fechaEl && fechaEl.value) || hoy;
  const btn = (activo, onclick, txt, title) =>
    `<button class="btn btn-sm ${activo ? 'btn-gold' : 'btn-out'}" ${title ? `title="${title}"` : ''} onclick="${onclick}">${txt}</button>`;
  const lbl = t => `<span style="font-size:11px;font-weight:600;letter-spacing:.8px;text-transform:uppercase;color:var(--cream2)">${t}</span>`;

  const modos = btn(st.modo === 'creacion', `pvSetModo('${kind}','creacion')`, '📝 Creación', 'Pedidos según el día en que se tomaron')
              + btn(st.modo === 'entrega',  `pvSetModo('${kind}','entrega')`,  '🚚 Entrega',  'Pedidos según el día en que hay que entregarlos');
  const estados = _PV_ESTADOS.map(([v, t]) => btn(st.estado === v, `pvSetEstado('${kind}','${v}')`, t)).join('');
  const rapidos =
      btn(st.modo === 'creacion' && st.rango === 'dia' && f === hoy, `pvQuick('${kind}','hoy_cre')`, 'Hoy · creación')
    + btn(st.modo === 'entrega'  && st.rango === 'dia' && f === hoy, `pvQuick('${kind}','hoy_ent')`, 'Hoy · entrega')
    + btn(st.rango === 'manana', `pvQuick('${kind}','manana')`, 'Mañana')
    + btn(st.rango === 'semana', `pvQuick('${kind}','semana')`, 'Esta semana', 'Los próximos 7 días, por fecha de entrega')
    + (cfg.todasCualquierEstado
      ? btn(st.rango === 'ult7' && !st.busq, `pvQuick('${kind}','ult7')`, 'Últimos 7 días', 'Desde hace 6 días hasta hoy, con el estado elegido')
      + btn(st.rango === 'todas' && !st.busq, `pvQuick('${kind}','todas')`, '📚 Todas las fechas', 'Sin límite de fecha, con el estado elegido')
      : '')
    + btn(st.rango === 'todas' && st.estado === 'pendientes', `pvQuick('${kind}','pend')`, '🟡 Todos los pendientes', 'Todo lo que falta pagar o entregar, de cualquier fecha')
    + btn(st.rango === 'todas' && st.estado === 'cobrar', `pvQuick('${kind}','cobrar')`, '💰 Por cobrar', 'Todo lo que falta cobrar, esté entregado o no, de cualquier fecha')
    + btn(false, `pvHojaEntrega('${kind}')`, '🗒️ Hoja de entrega', 'Imprime lo que ves en pantalla, ordenado por fecha y hora, con dirección, nota y lo que hay que cobrar');

  // Rango propio: Desde / Hasta. Siempre muestra el rango que se está viendo;
  // al cambiar una fecha se pasa a «rango» y se conservan «Ver por» y el estado.
  const rr = pvRango(kind);
  const inpF = 'padding:4px 8px;background:var(--bg);border:1px solid var(--border);border-radius:6px;color:var(--cream);font-size:12px';
  const filaRango = `<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:8px">${lbl('Rango')}
      <span style="font-size:11px;color:var(--cream2)" title="Trae todo el mes; después puedes afinar con Desde/Hasta">Mes</span><input type="month" id="pv-mes-${kind}" value="${rr && rr.desde && rr.desde.slice(0, 7) === rr.hasta.slice(0, 7) && rr.desde.slice(8) === '01' ? rr.desde.slice(0, 7) : ''}" onchange="pvMesCambio('${kind}',this.value)" style="${inpF}">
      <span style="font-size:11px;color:var(--cream2)">Desde</span><input type="date" id="pv-desde-${kind}" value="${rr ? rr.desde : ''}" onchange="pvRangoCambio('${kind}')" style="${inpF}">
      <span style="font-size:11px;color:var(--cream2)">Hasta</span><input type="date" id="pv-hasta-${kind}" value="${rr ? rr.hasta : ''}" onchange="pvRangoCambio('${kind}')" style="${inpF}">
      <span style="font-size:11px;color:var(--cream2)">por ${st.modo === 'entrega' ? 'fecha de entrega' : 'fecha de creación'}, con el estado elegido</span></div>`;
  const n = lista.length;
  const unid = pvUnidades(lista);
  const total = lista.reduce((s, p) => s + cfg.total(p), 0);
  const porCobrar = lista.filter(p => !pmEstaPagado(p.status));
  const montoCobrar = porCobrar.reduce((s, p) => s + pvSaldo(kind, p), 0);   // saldo = pedido − abonos
  const abonado = porCobrar.reduce((s, p) => s + Math.min(cfg.total(p), p._sbId ? (_pvAbonos[p._sbId] || 0) : 0), 0);
  const atrasados = lista.filter(p => pmDiasAtraso(p) > 0).length;

  const resumen = `<div style="font-size:12px;color:var(--cream2);margin-top:10px;line-height:1.7">
      Mostrando <strong style="color:var(--cream)">${pvEtiquetaVista(kind)}</strong>
      ${_pvCargando[kind] ? '<span style="color:var(--gold)"> · ⏳ actualizando…</span>' : ''}<br>
      <strong style="color:var(--cream)">${n}</strong> pedido(s)${st.estado === 'anulados' ? ' anulado(s) · no cuentan en ningún total ni reporte' : ` · <strong style="color:var(--gold)">${unid}</strong> unidad(es) · total <strong style="color:var(--cream)">${pmMoney(total)}</strong>
      ${porCobrar.length ? ` · <span style="color:var(--red)">💰 por cobrar ${pmMoney(montoCobrar)} (${porCobrar.length})${abonado > 0 ? ` <span style="color:var(--cream2)" title="Ya descontados los abonos">· abonado ${pmMoney(abonado)}</span>` : ''}</span>` : ''}
      ${atrasados ? ` · <span style="color:var(--red)">⚠️ ${atrasados} atrasado(s)</span>` : ''}`}
    </div>`;

  // El buscador vive dentro de la barra, que se vuelve a pintar al cargar:
  // se guarda y se devuelve el foco para no cortar lo que se está escribiendo.
  const act = document.activeElement;
  const foco = act && act.id === 'pv-busq-' + kind ? { a: act.selectionStart, b: act.selectionEnd } : null;
  el.innerHTML = `<div class="card" style="padding:12px 16px">
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:8px">${lbl('Ver por')}${modos}<span style="width:10px"></span>${lbl('Estado')}${estados}</div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">${lbl('Rápido')}${rapidos}</div>
      ${filaRango}
      ${cfg.busqueda ? `<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:8px">${lbl('Buscar')}
        <input id="pv-busq-${kind}" type="search" value="${pmEsc(st.busq)}" placeholder="# de pedido o cliente (ej. 25)" oninput="pvSetBusq('${kind}',this.value)"
          title="Busca en todas las fechas y todos los estados (también cerrados y pagados)"
          style="flex:1;min-width:180px;max-width:320px;padding:5px 10px;background:var(--bg);border:1px solid var(--border);border-radius:8px;color:var(--cream);font-size:12px"></div>` : ''}
      ${resumen}
    </div>`;
  if (foco) {
    const inp = document.getElementById('pv-busq-' + kind);
    if (inp) { inp.focus(); try { inp.setSelectionRange(foco.a, foco.b); } catch (e) { /* sin selección */ } }
  }
}

function pvActualizarEtiquetaFecha(kind) {
  const cfg = PV_CFG[kind], st = _pvEstado[kind];
  const lbl = document.getElementById(cfg.ids.lbl);
  if (!lbl) return;
  lbl.textContent = st.modo === 'entrega' ? 'Entregas del día' : cfg.lblCreacion;
  const inp = document.getElementById(cfg.ids.fecha);
  if (inp) inp.title = st.modo === 'entrega'
    ? 'Se muestran los pedidos que hay que entregar este día. Un pedido nuevo se crea con la fecha de hoy.'
    : 'Día en que se toma el pedido (y día que se está viendo).';
}

// Al ver entregas de un día, el campo "Entrega (opcional)" del pedido nuevo
// se rellena solo con ese día (y se vacía al salir de esa vista), salvo que
// Victor ya haya escrito otra fecha a mano.
function pvPrefillEntrega(kind) {
  const cfg = PV_CFG[kind], st = _pvEstado[kind];
  const el = document.getElementById(cfg.ids.entrega);
  if (!el) return;
  let auto = '';
  if (st.modo === 'entrega') {
    if (st.rango === 'dia') auto = (document.getElementById(cfg.ids.fecha).value || pmHoy());
    else if (st.rango === 'manana') auto = pmSumarDias(pmHoy(), 1);
  }
  if (auto) {
    if (!el.value || el.dataset.auto === '1') { el.value = auto; el.dataset.auto = '1'; }
  } else if (el.dataset.auto === '1') {
    el.value = ''; el.dataset.auto = '0';
  }
}

// ── Pintar la lista ─────────────────────────────────────────────────────────
function pvActualizarBadge(kind) {
  const cfg = PV_CFG[kind];
  const badge = document.getElementById(cfg.ids.badge);
  if (!badge) return;
  const u = pvUnidades(pvLista(kind));
  badge.textContent = u ? `${u} unidad(es)` : '';
}

function pvRender(kind) {
  const cfg = PV_CFG[kind], st = _pvEstado[kind];
  const el = document.getElementById(cfg.ids.lista);
  if (!el) return;
  const lista = pvLista(kind);
  pvActualizarBadge(kind);
  pvRenderBarra(kind, lista);
  if (!lista.length) {
    el.innerHTML = `<div class="ph"><span class="ph-icon">${cfg.icono}</span>Sin ${pvEtiquetaVista(kind)}${st.rango === 'dia' && st.estado === 'todos' && st.modo === 'creacion' ? ' — agregá uno arriba' : ''}</div>`;
    return;
  }
  const multi = st.rango !== 'dia' || !!st.busq;
  if (!multi) { el.innerHTML = lista.map(p => p.anulado ? pvCardAnulado(p, cfg) : cfg.card(p)).join(''); return; }
  // Varios días: se agrupa con un encabezado por fecha.
  const grupos = {};
  lista.forEach(p => { (grupos[pvFechaClave(p, st)] = grupos[pvFechaClave(p, st)] || []).push(p); });
  const hoy = pmHoy();
  let html = '';
  Object.keys(grupos).sort().forEach(f => {
    const g = grupos[f];
    const pasada = st.modo === 'entrega' && f < hoy;
    html += `<div style="display:flex;justify-content:space-between;align-items:center;margin:16px 2px 8px;padding-bottom:5px;border-bottom:2px solid var(--border);font-size:13px;font-weight:700;color:${pasada ? 'var(--red)' : 'var(--cream)'}">
        <span>${st.modo === 'entrega' ? '🚚' : '📝'} ${f ? pmFmtDate(f) : 'Sin fecha'}${f === hoy ? ' · hoy' : ''}${pasada ? ' · fecha pasada' : ''}</span>
        <span style="font-size:11px;font-weight:600;color:var(--cream2)">${g.length} pedido(s) · ${pvUnidades(g)} unid.</span>
      </div>`;
    html += g.map(p => p.anulado ? pvCardAnulado(p, cfg) : cfg.card(p)).join('');
  });
  el.innerHTML = html;
}

// ── Cargar desde Supabase ───────────────────────────────────────────────────
function pvQuery(cfg, st, r) {
  let q = `*&tipo=eq.${cfg.tipo}`;
  if (st.estado === 'anulados') q += '&anulado=eq.true';     // vista de anulados: SOLO los anulados
  if (st.busq) {
    // Buscando: todas las fechas y todos los estados (así aparece también un
    // pedido cerrado o pagado). Se quitan los signos que rompen el filtro.
    const t = encodeURIComponent(String(st.busq).trim().replace(/[,()*%]/g, ' ').replace(/\s+/g, ' ').trim());
    if (t) q += `&or=(numero_pedido.ilike.*${t}*,cliente_nom.ilike.*${t}*)`;
    return q;
  }
  if (r) {
    if (st.modo === 'entrega') {
      // Fecha de entrega en el rango; los que no tienen, por su fecha de toma.
      q += `&or=(and(fecha_entrega.gte.${r.desde},fecha_entrega.lte.${r.hasta}),and(fecha_entrega.is.null,fecha.gte.${r.desde},fecha.lte.${r.hasta}))`;
    } else {
      q += `&fecha=gte.${r.desde}&fecha=lte.${r.hasta}`;
    }
  } else {
    // "Todas las fechas": se filtra el estado en el servidor para no traer
    // todo el historial. Con un rango de fechas NO se filtra por estado, así
    // la caché local de ese día queda completa (la usan otros reportes).
    if (st.estado === 'cobrar') q += '&status=not.ilike.*pagado*';
    // Pendiente = todo lo que no esté en estado final (Pagado / En recepción pagado)
    else if (st.estado === 'pendientes') q += '&status=not.ilike.pagado&status=not.ilike.*recep*pagado*';
    else if (st.estado === 'cerrados') q += '&or=(status.ilike.pagado,status.ilike.*recep*pagado*)';
    else if (st.estado === 'pagados') q += '&status=ilike.*pagado*';
  }
  return q;
}

async function pvTraerPorId(ids) {
  const out = [];
  for (let i = 0; i < ids.length; i += 40) {
    const rows = await pmDB.get('pedidos', {}, `*&id=in.(${ids.slice(i, i + 40).join(',')})`);
    if (rows) out.push(...rows);
  }
  return out;
}

async function pvTraerLineas(ids) {
  const porPedido = {};
  // Pedidos cuyas líneas NO se pudieron confirmar (la consulta falló, o devolvió
  // 0 filas para un lote de pedidos que sí debían tener líneas, p. ej. sesión
  // vencida o señal caída). Quien reconstruye el pedido NO debe borrar las líneas
  // que ya tiene en este navegador por culpa de un fallo así.
  const dudosos = new Set();
  Object.defineProperty(porPedido, 'dudosos', { value: dudosos, enumerable: false });
  for (let i = 0; i < ids.length; i += 40) {
    const lote = ids.slice(i, i + 40);
    try {
      const rows = await pmDB.get('pedido_lineas', {}, `*&pedido_id=in.(${lote.join(',')})`);
      if (!rows || !rows.length) lote.forEach(id => dudosos.add(id));
      (rows || []).forEach(l => { (porPedido[l.pedido_id] = porPedido[l.pedido_id] || []).push(l); });
    } catch (e) {
      console.warn('[pvTraerLineas]', e.message);
      lote.forEach(id => dudosos.add(id));
    }
  }
  return porPedido;
}

// Reconstruye un pedido desde Supabase, pero si sus líneas no se pudieron
// confirmar conserva las que ya tenía en este navegador (antes quedaba sin
// productos y esa copia vacía se guardaba encima).
function pvConstruirSeguro(sb, lineasPorPedido, local, cfg) {
  const nuevo = pvConstruir(sb, lineasPorPedido[sb.id], local, cfg);
  const dudoso = lineasPorPedido.dudosos && lineasPorPedido.dudosos.has(sb.id);
  if (dudoso && local && (local.lineas || []).length && !(nuevo.lineas || []).length) nuevo.lineas = local.lineas;
  return nuevo;
}

function pvConstruir(sb, lineasSb, local, cfg) {
  if (cfg && cfg.construir) return cfg.construir(sb, lineasSb, local);
  const lineas = (lineasSb || []).map(l => {
    const pid = (typeof _sbProdMapInv !== 'undefined' && _sbProdMapInv) ? (_sbProdMapInv[l.producto_id] || '') : '';
    return { lid: l.id, _sbId: l.id, pid, cant: l.cantidad || 1, inst: l.instruccion || '',
      ...(l.precio_applied != null ? { precio: Number(l.precio_applied) } : {}), ...pvPrecioDesdeSb(l) };   // precio congelado del pedido
  }).filter(l => l.pid);
  // Vínculo con el cliente: Supabase manda si lo tiene; si no, se conserva lo local.
  const cliId = sb.cliente_id || (local && local.cliId) || null;
  let cliCod = (local && local.cliCod) || null;
  let cliNom = (local && local.cliNom) || null;
  if (sb.cliente_id && (!local || sb.cliente_id !== local.cliId)) {
    const c = (typeof _sbCliCache !== 'undefined' && _sbCliCache || []).find(x => x.id === sb.cliente_id);
    if (c) { cliCod = c.codigo || cliCod; cliNom = c.nombre || cliNom; }
  }
  // Fecha de entrega: Supabase manda si la columna existe; si no, lo local.
  const fechaEntrega = ('fecha_entrega' in sb) ? (sb.fecha_entrega || '') : ((local && local.fechaEntrega) || '');
  // Se parte de lo local para no perder campos que solo viven aquí (método de pago…).
  const obj = Object.assign({}, local || {}, {
    id: (local && local.id) || pmId(),
    date: sb.fecha, cli: sb.cliente_nom, status: sb.status,
    lineas, _sbId: sb.id, cliId, cliCod, cliNom
  });
  if (sb.anulado) { obj.anulado = true; obj.anuladoMotivo = sb.anulado_motivo || ''; obj.anuladoAt = sb.anulado_at || ''; }
  else { delete obj.anulado; delete obj.anuladoMotivo; delete obj.anuladoAt; }
  if (fechaEntrega) obj.fechaEntrega = fechaEntrega; else delete obj.fechaEntrega;
  pvDatosDesdeSb(obj, sb);
  // Envío: Supabase manda si la columna existe; si no (falta el SQL), lo local.
  if ('envio_monto' in sb) {
    if (Number(sb.envio_monto) > 0) obj.envio = Number(sb.envio_monto); else delete obj.envio;
    if (sb.envio_nota) obj.envioNota = sb.envio_nota; else delete obj.envioNota;
  }
  // Número de pedido y de factura (los usa la Emisión de factura): Supabase manda si los trae.
  if (sb.numero_pedido) obj.numPed = sb.numero_pedido;
  if (sb.numero_factura) obj.numFac = sb.numero_factura;
  return obj;
}

async function pvCargar(kind) {
  const cfg = PV_CFG[kind], st = _pvEstado[kind];
  const req = ++_pvReq[kind];
  pvRender(kind);                       // al instante, desde lo que ya hay en el navegador
  if (!pmDB.disponible()) return;
  _pvCargando[kind] = true;
  pvRenderBarra(kind, pvLista(kind));
  try {
    // Esperar escrituras de líneas en vuelo para no pisar una línea recién agregada.
    if (cfg.pend().length) {
      await Promise.allSettled(cfg.pend());
      cfg.limpiarPend();
    }
    if (cfg.antes) await cfg.antes();
    await _sbProdEnsureMap();
    const r = pvRango(kind);
    let rows;
    try {
      rows = await pmDB.get('pedidos', {}, pvQuery(cfg, st, r));
    } catch (e) {
      // La columna fecha_entrega todavía no existe (falta correr el SQL): se
      // trae por fecha de toma y el filtro de entrega se aplica en pantalla.
      if (st.modo === 'entrega' && /fecha_entrega/.test(e.message)) {
        rows = await pmDB.get('pedidos', {}, pvQuery(cfg, Object.assign({}, st, { modo: 'creacion' }), r));
      } else throw e;
    }
    if (req !== _pvReq[kind]) return;   // el usuario ya cambió de vista
    if (st.estado === 'anulados') {
      // Los anulados se muestran aparte y NO se mezclan con los pedidos de trabajo (otros módulos leen esos arreglos).
      _pvAnulados[kind] = (rows || []).map(sb => pvConstruir(sb, [], null, cfg));
      return;   // el finally repinta
    }
    const sbRows = rows || [];
    const traidos = new Set(sbRows.map(s => s.id));

    // Pedidos de la caché que deberían salir en esta vista pero Supabase no
    // devolvió: o ya cambiaron (se pagaron desde otro aparato) o se borraron.
    // Se vuelven a pedir por id para dejar la caché al día.
    const sospechosos = cfg.arr().filter(p => p._sbId && !traidos.has(p._sbId) && pvCoincide(p, st, r));
    let extra = [];
    if (sospechosos.length) extra = await pvTraerPorId(sospechosos.map(p => p._sbId));
    if (req !== _pvReq[kind]) return;

    const todos = sbRows.concat(extra);
    const vivos = new Set(todos.map(s => s.id));
    const lineasPorPedido = await pvTraerLineas(todos.map(s => s.id));
    if (req !== _pvReq[kind]) return;
    if (todos.some(s => s.cliente_id) && (typeof _sbCliCache === 'undefined' || !_sbCliCache)) {
      try { await _sbCliCargar(); } catch (e) { /* sin clientes: se muestra lo que haya */ }
    }

    let arr = cfg.arr().slice();
    const borrados = new Set(sospechosos.filter(p => !vivos.has(p._sbId)));
    if (borrados.size) arr = arr.filter(p => !borrados.has(p));
    for (const sb of todos) {
      const i = arr.findIndex(p => p._sbId === sb.id);
      const nuevo = pvConstruirSeguro(sb, lineasPorPedido, i >= 0 ? arr[i] : null, cfg);
      if (i >= 0) arr[i] = nuevo; else arr.push(nuevo);
    }
    cfg.setArr(arr);
    if (typeof pcCargarNcs === 'function') { try { await pcCargarNcs(todos.map(s => s.id)); } catch (e) { /* sin notas: se ve el pedido normal */ } }
    pmSave(cfg.saveKey || 'pedidos');
    // El catálogo de panes/galletas de este navegador solo se actualizaba al
    // abrir Maestros o con "Sincronizar todo". Si un pedido trae un producto
    // creado después (otro aparato, o hace poco), salía con el código en vez
    // del nombre y con precio ₡0. Aquí se detecta y se refresca el catálogo.
    const conocidos = new Set((cfg.catalogo() || []).map(x => x.id));
    const faltan = cfg.arr().some(p => pvCoincide(p, st, r) && (p.lineas || []).some(l => l.pid && !conocidos.has(l.pid)));
    if (faltan) {
      try { await cfg.refrescarCatalogo(); } catch (e) { console.warn('[pvCargar] catálogo:', e.message); }
    }
  } catch (e) {
    console.warn('[pvCargar]', kind, e.message);
  } finally {
    if (req === _pvReq[kind]) { _pvCargando[kind] = false; pvRender(kind); }
  }
}

// ── Acciones de la barra ────────────────────────────────────────────────────
function pvSetModo(kind, modo) {
  const cfg = PV_CFG[kind], st = _pvEstado[kind];
  st.modo = modo;
  try { localStorage.setItem(cfg.lsKey, modo); } catch (e) { /* sin almacenamiento: no se recuerda */ }
  pvPrefillEntrega(kind);
  pvActualizarEtiquetaFecha(kind);
  pvCargar(kind);
}

function pvSetEstado(kind, estado) {
  const cfg = PV_CFG[kind], st = _pvEstado[kind];
  st.estado = estado;
  st.busq = '';
  // Pedidos Comerciales: elegir Pendientes / Por cobrar muestra todas las fechas.
  if (cfg.estadoTodasFechas && (estado === 'pendientes' || estado === 'cobrar') && st.rango !== 'rango') st.rango = 'todas';
  // Pan y Galletas: "todas las fechas" solo tiene sentido para pendientes o por
  // cobrar. Comerciales lo admite con cualquier estado (Cerrados, Pagados, Todos).
  if (!cfg.todasCualquierEstado && st.rango === 'todas' && estado !== 'pendientes' && estado !== 'cobrar') {
    st.rango = 'dia';
    const el = document.getElementById(cfg.ids.fecha);
    if (el && !el.value) el.value = pmHoy();
  }
  pvPrefillEntrega(kind);
  pvCargar(kind);
}

function pvQuick(kind, q) {
  const cfg = PV_CFG[kind], st = _pvEstado[kind];
  const fechaEl = document.getElementById(cfg.ids.fecha);
  switch (q) {
    case 'hoy_cre': st.modo = 'creacion'; st.rango = 'dia'; fechaEl.value = pmHoy(); break;
    case 'hoy_ent': st.modo = 'entrega';  st.rango = 'dia'; fechaEl.value = pmHoy(); break;
    case 'manana':  st.modo = 'entrega';  st.rango = 'manana'; break;
    case 'semana':  st.modo = 'entrega';  st.rango = 'semana'; break;
    case 'pend':    st.modo = 'entrega';  st.rango = 'todas'; st.estado = 'pendientes'; break;
    case 'cobrar':  st.modo = 'creacion'; st.rango = 'todas'; st.estado = 'cobrar'; break;
    case 'ult7':    st.rango = 'ult7'; break;      // conserva "Ver por" y estado
    case 'todas':   st.rango = 'todas'; break;     // conserva "Ver por" y estado
  }
  st.busq = '';
  if (!fechaEl.value) fechaEl.value = pmHoy();
  pvPrefillEntrega(kind);
  pvActualizarEtiquetaFecha(kind);
  pvCargar(kind);
}

// Cambió Desde o Hasta: filtra por ese rango (por creación o entrega según
// «Ver por») y conserva el estado elegido. Con una sola fecha puesta, el rango
// es ese día.
function pvRangoCambio(kind) {
  const st = _pvEstado[kind];
  const d = (document.getElementById('pv-desde-' + kind) || {}).value || '';
  const h = (document.getElementById('pv-hasta-' + kind) || {}).value || '';
  if (!d && !h) return;
  // Fecha a medias mientras se escribe (año 0002, etc.): se espera a que esté completa
  if ((d && !pmFechaCompleta(d)) || (h && !pmFechaCompleta(h))) return;
  let desde = d || h, hasta = h || d;
  if (desde > hasta) { const x = desde; desde = hasta; hasta = x; }
  st.desde = desde; st.hasta = hasta; st.rango = 'rango'; st.busq = '';
  pvPrefillEntrega(kind);
  pvCargar(kind);
}

// Eligió un MES: trae todo el mes. Después se afina cambiando Desde / Hasta.
function pvMesCambio(kind, mes) {
  if (!/^\d{4}-\d{2}$/.test(mes || '')) return;
  const st = _pvEstado[kind];
  const [y, m] = mes.split('-').map(Number);
  st.desde = mes + '-01';
  st.hasta = mes + '-' + String(new Date(y, m, 0).getDate()).padStart(2, '0');
  st.rango = 'rango'; st.busq = '';
  pvPrefillEntrega(kind);
  pvCargar(kind);
}

// Cambió el selector de fecha: vuelve a "un solo día".
function pvFechaCambio(kind) {
  _pvEstado[kind].rango = 'dia';
  _pvEstado[kind].busq = '';
  pvPrefillEntrega(kind);
  pvCargar(kind);
}

// Buscador (# de pedido o cliente): espera a que se deje de escribir y busca en
// todas las fechas y estados, para poder encontrar y reabrir un pedido cerrado.
const _pvBusqTimer = {};
function pvSetBusq(kind, v) {
  _pvEstado[kind].busq = String(v || '').trim();
  pvRender(kind);                       // filtra al instante lo que ya hay en el navegador
  clearTimeout(_pvBusqTimer[kind]);
  _pvBusqTimer[kind] = setTimeout(() => pvCargar(kind), 350);
}

// Al abrir la pestaña: hoy, todos los estados y el último "Ver por" usado.
function pvInit(kind) {
  const cfg = PV_CFG[kind], st = _pvEstado[kind];
  let modo = 'creacion';
  try { if (localStorage.getItem(cfg.lsKey) === 'entrega') modo = 'entrega'; } catch (e) { /* sin almacenamiento */ }
  st.modo = modo; st.estado = 'todos'; st.rango = 'dia'; st.busq = ''; st.desde = ''; st.hasta = '';
  if (cfg.estadoTodasFechas) { st.estado = 'pendientes'; st.rango = 'todas'; }
  document.getElementById(cfg.ids.fecha).value = pmHoy();
  pvPrefillEntrega(kind);
  pvActualizarEtiquetaFecha(kind);
  pvCargar(kind);
}

// ── Pedido nuevo ────────────────────────────────────────────────────────────
// Fecha de CREACIÓN de un pedido nuevo: la del selector cuando se ve por
// creación (como siempre); si se está viendo por entrega, ese selector es el
// día de entrega, así que el pedido nuevo se crea con la fecha de hoy.
function pvFechaNuevo(kind) {
  const cfg = PV_CFG[kind], st = _pvEstado[kind];
  if (st.modo === 'entrega') return pmHoy();
  const el = document.getElementById(cfg.ids.fecha);
  return (el && el.value) || pmHoy();
}

// Si el pedido recién creado no cae dentro de la vista (por ejemplo, se está
// viendo "Cerrados"), se avisa para que no parezca que se perdió.
function pvAvisarSiOculto(kind, ped) {
  const st = _pvEstado[kind];
  if (!pvCoincide(ped, st, pvRango(kind))) {
    pmToast('ℹ️ El pedido se creó, pero queda fuera de la vista actual (cambiá "Ver por" o el estado para verlo)');
  }
}

// ── Envío de un pedido de Pan / Galletas (cargo propio, no un producto) ──────
// Fila con monto y nota, más el desglose productos + envío (+ IVA) si aplica.
// Los comerciales tienen su propia versión en comercial.js (pcSetEnvio).
function pvNombreProd(kind, pid) {
  try {
    if (kind === 'galleta') return pmNombreGall(pid);
    if (kind === 'com') { const t = pmTodosProductos().find(x => x.id === pid); return t ? t.nombre : pid; }
    return pmNombrePan(pid);
  } catch (e) { return pid; }
}
// ── Precio por línea (Pan y Galletas) ──────────────────────────────
// El precio de la línea es el de lista (maestro) salvo que se escriba otro: entonces se pregunta POR QUÉ y queda la nota en la
// línea. Si el motivo es «Donación», la línea se cobra ₡0 y su valor a costo estándar pasa a gastos de promoción cuando el
// pedido se entrega/cierra (categoría «Promoción (donación)»: es gasto, NO salida de caja).
const PV_CAT_DONACION = 'Promoción (donación)';
const PV_MOTIVOS_PRECIO = [
  { v: 'Descuento acordado con el cliente', t: 'Descuento acordado con el cliente' },
  { v: 'Cliente frecuente', t: 'Cliente frecuente' },
  { v: 'Cortesía de la casa', t: 'Cortesía de la casa' },
  { v: 'Precio de lista desactualizado', t: 'Precio de lista desactualizado' },
  { v: 'Donación', t: 'Donación (se cobra ₡0 · va a gastos de promoción)' },
  { v: 'Otro', t: 'Otro (escribir el motivo)' }
];
function pvListaDe(kind, pid) { return kind === 'galleta' ? pmPrecioGall(pid) : pmPrecioPan(pid); }
function pvSugerirPrecio(inputId, kind, pid) {            // cb del buscador: pone el precio de lista en el campo
  const el = document.getElementById(inputId);
  if (el) el.value = pvListaDe(kind, pid);
}
// Resuelve el precio de una línea: vacío o igual a la lista → sin nota; distinto → pregunta el motivo.
// previo = la línea tal como estaba (para no volver a preguntar si el precio no cambió). → objeto o null si cancela.
async function pvResolverPrecio(kind, pid, cant, valorTxt, previo) {
  const lista = Number(pvListaDe(kind, pid)) || 0;
  const txt = String(valorTxt == null ? '' : valorTxt).trim().replace(',', '.');
  const nuevo = txt === '' ? lista : Number(txt);
  if (!isFinite(nuevo) || nuevo < 0) { pmToast('El precio no es válido', 'err'); return null; }
  // Precio sin tocar en una línea que ya existía (aunque la lista haya cambiado desde entonces): no se pregunta nada
  if (previo && previo.pid === pid && previo.precio != null && nuevo === Number(previo.precio) && txt !== '') {
    return { precio: nuevo, precioLista: previo.precioLista != null ? previo.precioLista : null, notaPrecio: previo.notaPrecio || null, donacion: !!previo.donacion };
  }
  if (nuevo === lista) return { precio: lista, precioLista: lista, notaPrecio: null, donacion: false };
  const nom = pvNombreProd(kind, pid);
  const dif = nuevo - lista;
  const d = await pmDialogo({
    titulo: '¿Por qué cambia el precio?',
    info: '<b>' + pmEsc(nom) + '</b> × ' + cant + '<br>Precio de lista <b>' + pmMoney(lista) + '</b> → <b>' + pmMoney(nuevo) + '</b> (' + (dif < 0 ? '−' : '+') + pmMoney(Math.abs(dif)) + ' por unidad)',
    ok: 'Guardar precio',
    campos: [
      { id: 'motivo', label: 'Motivo', tipo: 'select', valor: 'Descuento acordado con el cliente', opciones: PV_MOTIVOS_PRECIO },
      { id: 'detalle', label: 'Nota (queda en la línea del pedido)', tipo: 'area', placeholder: 'Opcional, salvo con «Otro»' }
    ],
    validar: v => (v.motivo === 'Otro' && v.detalle.length < 3) ? 'Con «Otro» escribe el motivo' : ''
  });
  if (!d) return null;
  const nota = d.motivo + (d.detalle ? ' — ' + d.detalle : '');
  if (d.motivo === 'Donación') return { precio: 0, precioLista: lista, notaPrecio: nota, donacion: true };
  return { precio: nuevo, precioLista: lista, notaPrecio: nota, donacion: false };
}
// Celdas «Precio» y «Total» de una línea (la nota y la donación se ven sin abrir nada)
function pvCeldasPrecio(kind, l) {
  const lista = l.precioLista != null ? Number(l.precioLista) : null;
  const unit = kind === 'galleta' ? pmPrecioLineaGall(l) : pmPrecioLineaPan(l);
  const cant = Number(l.cant) || 1;
  const nota = l.notaPrecio ? ' title="' + pmEsc(l.notaPrecio) + '"' : '';
  let precio;
  if (l.donacion) precio = '<span' + nota + ' style="color:var(--gold)">🎁 Donación</span><div style="font-size:10px;color:var(--cream2)">lista ' + pmMoney(lista || 0) + '</div>';
  else if (lista != null && unit !== lista) precio = '<span' + nota + '>' + pmMoney(unit) + ' <span style="font-size:10px">📝</span></span><div style="font-size:10px;color:var(--cream2);text-decoration:line-through">' + pmMoney(lista) + '</div>';
  else precio = pmMoney(unit);
  const nt = l.notaPrecio ? '<div style="font-size:10px;color:var(--cream2);max-width:200px">' + pmEsc(l.notaPrecio) + '</div>' : '';
  return '<td style="padding:6px 10px;white-space:nowrap">' + precio + nt + '</td><td style="padding:6px 10px;font-weight:600;white-space:nowrap">' + pmMoney(unit * cant) + '</td>';
}
// Campos extra de la línea para Supabase
function pvCamposPrecio(l) {
  return { precio_lista: l.precioLista != null ? l.precioLista : null, nota_precio: l.notaPrecio || null, donacion: !!l.donacion };
}
// Lo que viene de Supabase a la línea local
function pvPrecioDesdeSb(l) {
  return Object.assign(
    l.precio_lista != null ? { precioLista: Number(l.precio_lista) } : {},
    l.nota_precio ? { notaPrecio: l.nota_precio } : {},
    l.donacion ? { donacion: true } : {});
}

// Donaciones → gastos de promoción (idempotente por pedido; se llama al cambiar de estado y al tocar líneas)
const PV_CIERRA = ['pagado', 'entregado por pagar', 'en recepcion pagado'];
function pvPedidoCerrado(status) {
  const n = String(status || '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();
  return PV_CIERRA.includes(n);
}
// Costo estándar por unidad de un pan: el de su OP más reciente no anulada (costo_std_total ÷ unidades). 0 si no hay.
async function pvCostoStd(pid) {
  try {
    const pr = (await pmDB.get('productos_terminados', {}, 'codigo&id=eq.' + pid + '&limit=1')) || [];
    const cod = pr[0] && pr[0].codigo; if (!cod) return 0;
    const ops = (await pmDB.get('op_ordenes', {}, 'numero,unidades,costo_std_total,estado&producto_cod=eq.' + encodeURIComponent(cod) + '&estado=neq.anulada&costo_std_total=gt.0&order=numero.desc&limit=20')) || [];
    const o = ops.find(x => Number(x.unidades) > 0);
    return o ? Number(o.costo_std_total) / Number(o.unidades) : 0;
  } catch (e) { return 0; }
}
async function pvSincDonacion(kind, p, opt) {
  try {
    if (!p || !pmDB.disponible() || !p.numPed) return;
    const don = (p.lineas || []).filter(l => l.donacion);
    if (!don.length && !p._donGasto && !(opt && opt.quitar)) return;
    const marca = 'DON-' + p.numPed;
    const cstd = {};   // costo estándar por unidad de cada pan donado (OP más reciente); sin OP → cae al precio de lista
    for (const l of don) { if (!(l.pid in cstd)) cstd[l.pid] = await pvCostoStd(l.pid); }
    const sinOP = [];
    const monto = Math.round(don.reduce((s, l) => {
      const c = cstd[l.pid];
      if (!(c > 0)) sinOP.push(l.pid);
      return s + (c > 0 ? c : (Number(l.precioLista) || 0)) * (Number(l.cant) || 1);
    }, 0));
    const quiere = !(opt && opt.quitar) && !p.anulado && pvPedidoCerrado(p.status) && monto > 0;
    const ex = (await pmDB.get('gastos', {}, 'id,monto,fecha,proveedor_nom,detalle&detalle=ilike.*' + marca + '*&limit=5')) || [];
    if (!quiere) {
      for (const g of ex) {   // el pedido ya no cierra / se anuló / sin donaciones: el gasto sale (queda en Anulados)
        await pmDB.insert('gastos_anulados', { gasto_id: g.id, fecha: g.fecha, proveedor_nom: g.proveedor_nom, detalle: g.detalle || '', monto: g.monto, motivo: 'Pedido ' + p.numPed + ': ya no aplica la donación', original: g });
        await pmDB.gastos.eliminar(g.id);
      }
      p._donGasto = false;
      if (ex.length && typeof gastosSincSB === 'function') gastosSincSB(true);
      return;
    }
    const cli = kind === 'com' ? (p.cliNom || '') : (p.cli || '');
    const detalle = '[' + marca + '] Donación' + (cli ? ' a ' + cli : '') + ': ' + don.map(l => pvNombreProd(kind, l.pid) + ' ×' + l.cant).join(', ') + ' (a costo estándar' + (sinOP.length ? '; sin OP previa de ' + sinOP.map(x => pvNombreProd(kind, x)).join(', ') + ' → precio de lista' : '') + ')';
    if (ex.length) {
      if (Math.round(Number(ex[0].monto)) !== monto || ex[0].detalle !== detalle) await pmDB.update('gastos', ex[0].id, { monto, detalle });
    } else {
      await pmDB.gastos.crear({ fecha: String(p.fechaEntrega || pmHoy()).slice(0, 10), proveedor_nom: 'Gastos de promoción', detalle, monto, categoria: PV_CAT_DONACION });
      pmToast('🎁 ' + pmMoney(monto) + ' pasan a gastos de promoción (donación)', 'ok', 4500);
    }
    p._donGasto = true;
    if (typeof gastosSincSB === 'function') gastosSincSB(true);
  } catch (e) { console.warn('[pvSincDonacion]', e.message); pmToast('⚠️ No se pudo registrar la donación en gastos: ' + e.message, 'err', 6000); }
}

// ── Historial de cambios del pedido (quién cambió qué y cuándo) ──
// Tabla pedido_historial (sql_pedido_historial.sql). Se escribe en segundo plano: nunca frena ni rompe la operación.
async function pvUsuario() {
  try {
    const c = window._sbAuthClient;
    if (c) { const { data } = await c.auth.getSession(); const m = data && data.session && data.session.user && data.session.user.email; if (m) return m; }
  } catch (e) { /* sin sesión */ }
  try { return localStorage.getItem('pm_tr_agente') || ''; } catch (e) { return ''; }
}
function pvLog(kind, p, accion, detalle) {
  if (!p || !pmDB.disponible()) return;
  (async () => {
    try {
      if (!p._sbId && p._sbCreatePromise) await p._sbCreatePromise.catch(() => {});
      if (!p._sbId) return;   // el pedido nunca llegó a Supabase: no hay dónde colgar el historial
      await pmDB.insert('pedido_historial', { pedido_id: p._sbId, accion, detalle: String(detalle || '').slice(0, 500) || null, usuario: (await pvUsuario()) || null }, false);
    } catch (e) { console.warn('[pvLog]', e.message); }
  })();
}
async function pvHistorial(kind, id) {
  const p = PV_CFG[kind].arr().find(x => String(x.id) === String(id));
  if (!p) return;
  if (!p._sbId) { pmToast('Este pedido todavía no está en Supabase: aún no tiene historial', 'err'); return; }
  let rows = [];
  try { rows = (await pmDB.get('pedido_historial', { pedido_id: p._sbId }, '*&order=created_at.asc&limit=500')) || []; }
  catch (e) { pmToast(/pedido_historial|PGRST205|does not exist/i.test(e.message) ? 'Falta correr sql_pedido_historial.sql en Supabase' : 'No se pudo leer el historial: ' + e.message, 'err', 6000); return; }
  const f = s => { const d = new Date(s); return isNaN(d) ? '' : d.toLocaleString('es-CR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }); };
  const filas = rows.length ? rows.map(r => `<tr><td style="white-space:nowrap;padding:5px 8px">${pmEsc(f(r.created_at))}</td><td style="padding:5px 8px"><b>${pmEsc(r.accion)}</b></td><td style="padding:5px 8px">${pmEsc(r.detalle || '')}</td><td style="padding:5px 8px;color:var(--cream2)">${pmEsc(r.usuario || '')}</td></tr>`).join('')
    : '<tr><td colspan="4" style="padding:14px;color:var(--cream2)">Sin cambios registrados todavía (el historial empieza desde que se activó).</td></tr>';
  const m = document.createElement('div');
  m.id = 'pv-hist-modal';
  m.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:9999;display:flex;align-items:flex-start;justify-content:center;padding:40px 12px;overflow:auto';
  m.onclick = e => { if (e.target === m) m.remove(); };
  m.innerHTML = `<div style="background:var(--bg,#fff);color:var(--cream,#222);border:1px solid var(--border,#ccc);border-radius:12px;max-width:760px;width:100%;padding:18px 20px">
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px"><b style="font-size:16px">📜 Historial · ${pmEsc(p.numPed || '#' + p.id)} · ${pmEsc(kind === 'com' ? (p.cliNom || '') : (p.cli || ''))}</b><button class="btn btn-out btn-sm" onclick="document.getElementById('pv-hist-modal').remove()">Cerrar</button></div>
    <table style="width:100%;border-collapse:collapse;font-size:12px"><thead><tr style="background:rgba(200,146,42,.1)"><th style="text-align:left;padding:5px 8px">Cuándo</th><th style="text-align:left;padding:5px 8px">Qué</th><th style="text-align:left;padding:5px 8px">Detalle</th><th style="text-align:left;padding:5px 8px">Quién</th></tr></thead><tbody>${filas}</tbody></table></div>`;
  document.body.appendChild(m);
}

// ── Datos de entrega y toma del pedido: nota, hora, dirección, canal, tomado por ──
// (columnas en sql_pedido_datos_entrega.sql; no son dinero, así que se pueden editar aunque esté pagado)
const PV_CANALES = ['WhatsApp', 'Teléfono', 'Web', 'En persona', 'Feria', 'Otro'];
const PV_DATOS = {   // clave → propiedad local · columna en Supabase
  nota:    { prop: 'nota',        col: 'nota_pedido' },
  hora:    { prop: 'horaEntrega', col: 'hora_entrega' },
  dir:     { prop: 'dirEntrega',  col: 'direccion_entrega' },
  canal:   { prop: 'canal',       col: 'canal' },
  tomado:  { prop: 'tomadoPor',   col: 'tomado_por' }
};
// Trae los datos de una fila de Supabase al pedido local (si la columna existe, manda Supabase).
function pvDatosDesdeSb(obj, sb) {
  Object.keys(PV_DATOS).forEach(k => {
    const d = PV_DATOS[k];
    if (d.col in sb) { if (sb[d.col]) obj[d.prop] = sb[d.col]; else delete obj[d.prop]; }
  });
}
// Para crear el pedido en Supabase: solo lo que tenga valor.
function pvDatosASb(p, datos) {
  Object.keys(PV_DATOS).forEach(k => { const v = p[PV_DATOS[k].prop]; if (v) datos[PV_DATOS[k].col] = v; });
  return datos;
}
function pvDatosHtml(kind, p) {
  const inp = 'padding:3px 6px;background:var(--bg);border:1px solid var(--border);border-radius:6px;color:var(--cream);font-size:11px';
  const f = (k, ph, w, tit) => `<input type="text" value="${pmEsc(p[PV_DATOS[k].prop] || '')}" placeholder="${ph}" title="${tit}" onchange="pvSetDato('${kind}','${p.id}','${k}',this.value)" style="${inp};${w}">`;
  return `<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-top:6px;width:100%">
      ${f('hora', '🕐 Hora / ventana', 'width:110px', 'Hora o ventana de entrega, ej. 9:30 o 8-10 am')}
      ${f('dir', '📍 Dirección / zona de entrega', 'flex:1;min-width:160px', 'Dirección o zona de entrega')}
      ${f('nota', '📝 Nota del pedido (sin bolsa, llamar al llegar…)', 'flex:1;min-width:180px', 'Nota general del pedido')}
      <select title="Canal por el que entró el pedido" onchange="pvSetDato('${kind}','${p.id}','canal',this.value)" style="${inp}"><option value="">Canal…</option>${PV_CANALES.map(c => `<option${p.canal === c ? ' selected' : ''}>${c}</option>`).join('')}</select>
      ${f('tomado', '👤 Tomado por', 'width:110px', 'Quién tomó el pedido')}
    </div>`;
}
function pvSetDato(kind, id, k, valor) {
  const cfg = PV_CFG[kind], d = PV_DATOS[k];
  const p = cfg.arr().find(x => String(x.id) === String(id));
  if (!p || !d) return;
  const v = String(valor == null ? '' : valor).trim().slice(0, 300);
  pvLog(kind, p, 'Dato del pedido', k + ': ' + (p[d.prop] || '—') + ' → ' + (v || '—'));
  if (v) p[d.prop] = v; else delete p[d.prop];
  pmSave(cfg.saveKey || 'pedidos');
  pmToast('Guardado ✓');
  if (pmDB.disponible() && (p._sbId || p._sbCreatePromise)) {
    (async () => {
      try {
        if (!p._sbId && p._sbCreatePromise) await p._sbCreatePromise.catch(() => {});
        if (!p._sbId) throw new Error('el pedido todavía no se creó en Supabase');
        await pmDB.pedidos.editar(p._sbId, { [d.col]: v || null });
      } catch (e) {
        const falta = /column|42703|nota_pedido|hora_entrega|direccion_entrega|canal|tomado_por/i.test(e.message);
        console.warn('[pmDB] pvSetDato error:', e.message);
        pmToast(falta ? '⚠️ Falta correr sql_pedido_datos_entrega.sql en Supabase; quedó guardado solo en este navegador' : '⚠️ Guardado solo local — no se sincronizó: ' + e.message, 'err', 7000);
      }
    })();
  }
}

function pvEnvioHtml(kind, p, locked) {
  const cfg = PV_CFG[kind];
  const envio = pmEnvioCom(p), sub = cfg.subtotal(p), iva = pmIvaDesde(sub, envio);
  const dis = (locked || pvEsVenta(p.status)) ? ' disabled title="Pedido entregado o pagado: el envío no se edita"' : '';
  return `<label style="font-size:11px;color:var(--cream2);display:flex;align-items:center;gap:6px" title="Cargo de envío del pedido (no es un producto)">🚚 Envío ₡
      <input type="number" min="0" step="1" value="${p.envio || ''}" placeholder="0"${dis} onchange="pvSetEnvio('${kind}','${p.id}','monto',this.value)" style="width:90px;padding:3px 6px;background:var(--bg);border:1px solid var(--border);border-radius:6px;color:var(--cream);font-size:12px">
    </label>
    <input type="text" value="${pmEsc(p.envioNota || '')}" placeholder="Nota de envío (opcional)"${dis} onchange="pvSetEnvio('${kind}','${p.id}','nota',this.value)" style="flex:1;min-width:120px;max-width:260px;padding:3px 6px;background:var(--bg);border:1px solid var(--border);border-radius:6px;color:var(--cream);font-size:11px">
    ${(envio || iva) ? `<span style="font-size:11px;color:var(--cream2)">Productos ${pmMoney(sub)} · Envío ${pmMoney(envio)}${iva ? ` · IVA ${pmIvaPct()}% ${pmMoney(iva)}` : ''} · <strong style="color:var(--cream)">Total ${pmMoney(cfg.total(p))}</strong></span>` : ''}`;
}

function pvSetEnvio(kind, id, campo, valor) {
  const cfg = PV_CFG[kind];
  const p = cfg.arr().find(x => String(x.id) === String(id));
  if (!p) return;
  const reabrir = () => setTimeout(() => { const b = document.getElementById(cfg.bodyPrefix + id); if (b) b.style.display = 'block'; }, 20);
  // Entregado o pagado ya es venta: ni el monto ni la nota de envío se editan.
  if (pvEsVenta(p.status)) { pvAvisoPagado(p.status); pvRender(kind); reabrir(); return; }
  if (campo === 'monto') {
    const txt = String(valor == null ? '' : valor).trim();
    const n = Math.round(Number(txt));
    if (txt !== '' && !(n >= 0)) { pmToast('El envío debe ser un monto en colones (0 o más)', 'err'); pvRender(kind); reabrir(); return; }
    if (n > 0) p.envio = n; else delete p.envio;
  } else {
    const t = String(valor || '').trim();
    if (t) p.envioNota = t; else delete p.envioNota;
  }
  pmSave(cfg.saveKey || 'pedidos');
  pvRender(kind);
  reabrir();
  pmToast(campo === 'monto' ? (p.envio ? `Envío ${pmMoney(p.envio)} ✓` : 'Envío quitado ✓') : 'Nota de envío guardada ✓');
  if (pmDB.disponible() && (p._sbId || p._sbCreatePromise)) {
    (async () => {
      try {
        if (!p._sbId && p._sbCreatePromise) await p._sbCreatePromise.catch(() => {});
        if (!p._sbId) throw new Error('el pedido todavía no se creó en Supabase');
        await pmDB.pedidos.editar(p._sbId, { envio_monto: p.envio || 0, envio_nota: p.envioNota || null });
      } catch (e) {
        console.warn('[pmDB] pvSetEnvio error:', e.message);
        pmToast('⚠️ Envío guardado solo local — no se sincronizó a Supabase (¿falta correr sql_pedido_envio.sql?): ' + e.message, 'err');
      }
    })();
  }
}

// ── Fecha de entrega de un pedido ya creado (Galletas; Pan tiene ppSetEntrega) ─
function pvSetEntrega(kind, id, v) {
  const cfg = PV_CFG[kind];
  const p = cfg.arr().find(x => x.id === id);
  if (!p) return;
  if (!v) {   // la fecha de entrega es obligatoria: no se puede dejar vacía
    pmToast('La fecha de entrega es obligatoria', 'err'); pvRender(kind);
    setTimeout(() => { const b = document.getElementById(cfg.bodyPrefix + id); if (b) b.style.display = 'block'; }, 20);
    return;
  }
  if (v === p.fechaEntrega) return;
  if (pvFechaNoEdita(p)) { pvRender(kind); return; }
  const motivo = otifPedirMotivo();
  if (!motivo) { pvRender(kind); return; }
  pvLog(kind, p, 'Fecha de entrega', (p.fechaEntrega || '—') + ' → ' + v + ' (pidió: ' + motivo + ')');
  p.fechaEntrega = v;
  pmSave(cfg.saveKey || 'pedidos');
  pvRender(kind);
  setTimeout(() => { const b = document.getElementById(cfg.bodyPrefix + id); if (b) b.style.display = 'block'; }, 20);
  pmToast(v ? `Entrega: ${pmFmtDate(v)} ✓` : 'Fecha de entrega quitada ✓');
  if (pmDB.disponible() && (p._sbId || p._sbCreatePromise)) {
    (async () => {
      try {
        if (!p._sbId && p._sbCreatePromise) await p._sbCreatePromise.catch(() => {});
        if (!p._sbId) throw new Error('el pedido todavía no se creó en Supabase');
        await otifGuardarFecha(p._sbId, v, motivo);
      } catch (e) {
        console.warn('[pmDB] pvSetEntrega error:', e.message);
        pmToast('⚠️ Fecha de entrega guardada solo local — no se sincronizó a Supabase: ' + e.message, 'err');
      }
    })();
  }
}
