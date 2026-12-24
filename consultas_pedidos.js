// ═══════════════════════════════════════════════════════════════
// Consultas y reportes de Pedidos (10 dic 2026)
//   💼 Estado de cuenta  → cuentas por cobrar por cliente (pedidos no pagados − abonos)
//   🛍 Pedidos por producto → categoría de mercadeo primero, productos debajo
// Solo LEE de Supabase (pedidos, pedido_lineas, recibo, productos_terminados,
// categorias, producto_categoria). Prefijo pcq.
// ═══════════════════════════════════════════════════════════════

const _pcq = {
  tab: 'cxc',
  cxc: { desde: '', hasta: '', q: '', soloSaldo: true, incNoEnt: false, orden: 'saldo', tipos: { pan: true, galleta: true, comercial: true } },
  prod: { desde: '', hasta: '', modo: 'entrega', estado: 'todos', orden: 'codigo', tipos: { pan: true, galleta: true, comercial: true } },
  abiertos: {},
  cache: null,
  cargando: 0
};

const _PCQ_TIPOS = [['pan', '🍞 Pan'], ['galleta', '🍪 Galletas'], ['comercial', '🏪 Comercial']];
const _PCQ_ESTADOS = [['todos', 'Todos'], ['producir', '🥖 Por producir'], ['entregar', '🛵 Por entregar'], ['entregado_sin_pagar', '🔴 Por cobrar (entregados)'], ['pendientes', '🟡 Todo lo no cerrado'], ['cerrados', '✅ Cerrados'], ['pagados', '💰 Pagados']];

const _PCQ_CSS = `
.pcq-stats{display:flex;gap:8px;flex-wrap:wrap;margin:10px 0 14px}
.pcq-stat{text-align:center;border:1px solid VAR_BORDER;border-radius:8px;padding:8px 16px;background:VAR_BG}
.pcq-stat .l{font-size:10px;text-transform:uppercase;letter-spacing:.8px;color:VAR_MUTED}
.pcq-stat .v{font-family:'Playfair Display',serif;font-size:20px;font-weight:900;color:VAR_ACC;line-height:1.15}
table.pcq{width:100%;border-collapse:collapse;font-size:13px}
table.pcq th{text-align:left;font-size:10px;text-transform:uppercase;letter-spacing:.8px;color:VAR_MUTED;border-bottom:2px solid VAR_BORDER;padding:6px 8px}
table.pcq td{padding:6px 8px;border-bottom:1px solid VAR_BORDER}
table.pcq .n{text-align:right;font-family:'DM Mono',monospace}
table.pcq tr.cli{cursor:pointer;font-weight:600}
table.pcq tr.cli:hover td{background:VAR_HOVER}
table.pcq tr.det td{background:VAR_DET;font-size:12px;font-weight:400}
table.pcq tr.cat td{background:VAR_CAT;font-weight:800;border-top:2px solid VAR_BORDER}
table.pcq tr.tot td{font-weight:900;border-top:2px solid VAR_BORDER}
.pcq-rojo{color:#B3261E;font-weight:700}
.pcq-mini{font-size:11px;color:VAR_MUTED}
`;
const _pcqCssApp = () => _PCQ_CSS.replace(/VAR_BORDER/g, 'var(--border)').replace(/VAR_BG/g, 'var(--bg3)').replace(/VAR_MUTED/g, 'var(--cream2)').replace(/VAR_ACC/g, 'var(--gold2)').replace(/VAR_HOVER/g, 'rgba(46,107,69,.08)').replace(/VAR_DET/g, 'rgba(0,0,0,.025)').replace(/VAR_CAT/g, 'rgba(46,107,69,.12)');
const _pcqCssPrint = () => _PCQ_CSS.replace(/VAR_BORDER/g, '#d9cfb8').replace(/VAR_BG/g, '#fff').replace(/VAR_MUTED/g, '#7a6040').replace(/VAR_ACC/g, '#8A5A12').replace(/VAR_HOVER/g, '#fff').replace(/VAR_DET/g, '#faf6ea').replace(/VAR_CAT/g, '#efe6cc');

// ── Utilidades ─────────────────────────────────────────────────
function _pcqHoy() { return (typeof pmHoy === 'function') ? pmHoy() : new Date().toISOString().slice(0, 10); }
function _pcqDias(iso) {
  if (!iso) return 0;
  const a = new Date(_pcqHoy() + 'T12:00:00'), b = new Date(String(iso).slice(0, 10) + 'T12:00:00');
  return Math.max(0, Math.round((a - b) / 86400000));
}
function _pcqFecha(iso) { return iso ? pmFmtDate(String(iso).slice(0, 10)) : '—'; }
function _pcqNombreProd(pt) {
  const base = pt.nombre || '';
  return pmNombreTienePeso(base) ? base : pmNombreProd(base, pt.peso_g);
}
function _pcqTotalPed(p, lins) {
  const sub = (lins || []).reduce((s, l) => s + (parseFloat(l.precio_applied) || 0) * (Number(l.cantidad) || 1), 0);
  const env = Number(p.envio_monto) > 0 ? Number(p.envio_monto) : 0;
  return pmTotalDesde(sub, env);
}
function _pcqClave(p) { return p.cliente_id || ('n:' + String(p.cliente_nom || 'Sin cliente').trim().toLowerCase()); }

// Pedidos NO anulados en el rango de fechas (entrega o toma). Sin fechas → todos.
async function _pcqPedidos(desde, hasta, modo) {
  let q = '*&anulado=not.is.true&limit=5000&order=fecha.asc';
  if (desde || hasta) {
    const d = desde || '2000-01-01', h = hasta || '2099-12-31';
    q += (modo === 'toma')
      ? `&fecha=gte.${d}&fecha=lte.${h}`
      : `&or=(and(fecha_entrega.gte.${d},fecha_entrega.lte.${h}),and(fecha_entrega.is.null,fecha.gte.${d},fecha.lte.${h}))`;
  }
  return (await pmDB.get('pedidos', {}, q)) || [];
}

// ── Pantalla ───────────────────────────────────────────────────
function pcqAbrir(tab) {
  if (tab) _pcq.tab = tab;
  showTab('pg-ped-consultas');   // dispara pcqInit
}

function pcqInit() {
  if (!document.getElementById('pcq-css')) {
    const st = document.createElement('style');
    st.id = 'pcq-css'; st.textContent = _pcqCssApp();
    document.head.appendChild(st);
  }
  if (!_pcq.prod.desde) {
    const hoy = _pcqHoy();
    const dow = new Date(hoy + 'T12:00:00').getDay();
    _pcq.prod.desde = pmSumarDias(hoy, -((dow + 6) % 7));
    _pcq.prod.hasta = pmSumarDias(_pcq.prod.desde, 6);
  }
  pcqRender();
}

function pcqTab(t) { _pcq.tab = t; pcqRender(); }

function pcqRender() {
  const root = document.getElementById('pcq-root');
  if (!root) return;
  const t = _pcq.tab;
  const s = _pcq[t];
  const tipos = _PCQ_TIPOS.map(([k, l]) => `<label style="margin-right:10px;font-size:12px;white-space:nowrap"><input type="checkbox" ${s.tipos[k] ? 'checked' : ''} onchange="pcqSet('tipos.${k}',this.checked)"> ${l}</label>`).join('');
  const inp = 'style="padding:5px 8px;border:1px solid var(--border);border-radius:6px;background:var(--bg3);color:inherit;font-size:13px"';
  let filtros;
  if (t === 'cxc') {
    filtros = `
      <label class="pcq-mini">Desde <input type="date" ${inp} value="${s.desde}" onchange="pcqSet('desde',this.value)"></label>
      <label class="pcq-mini">Hasta <input type="date" ${inp} value="${s.hasta}" onchange="pcqSet('hasta',this.value)"></label>
      <input type="search" ${inp} placeholder="Buscar cliente…" value="${pmEsc(s.q)}" oninput="pcqBuscar(this.value)">
      <label class="pcq-mini">Orden <select ${inp} onchange="pcqSet('orden',this.value)">
        <option value="saldo" ${s.orden === 'saldo' ? 'selected' : ''}>Saldo mayor primero</option>
        <option value="nombre" ${s.orden === 'nombre' ? 'selected' : ''}>Nombre del cliente</option>
        <option value="codigo" ${s.orden === 'codigo' ? 'selected' : ''}>Código de cliente</option>
        <option value="antig" ${s.orden === 'antig' ? 'selected' : ''}>Más antiguo primero</option></select></label>
      <label style="font-size:12px"><input type="checkbox" ${s.soloSaldo ? 'checked' : ''} onchange="pcqSet('soloSaldo',this.checked)"> Solo con saldo</label>
      <label style="font-size:12px"><input type="checkbox" ${s.incNoEnt ? 'checked' : ''} onchange="pcqSet('incNoEnt',this.checked)"> Incluir pedidos aún no entregados</label>`;
  } else {
    filtros = `
      <label class="pcq-mini">Fecha de <select ${inp} onchange="pcqSet('modo',this.value)">
        <option value="entrega" ${s.modo === 'entrega' ? 'selected' : ''}>entrega</option>
        <option value="toma" ${s.modo === 'toma' ? 'selected' : ''}>toma del pedido</option></select></label>
      <label class="pcq-mini">Desde <input type="date" ${inp} value="${s.desde}" onchange="pcqSet('desde',this.value)"></label>
      <label class="pcq-mini">Hasta <input type="date" ${inp} value="${s.hasta}" onchange="pcqSet('hasta',this.value)"></label>
      <label class="pcq-mini">Estado <select ${inp} onchange="pcqSet('estado',this.value)">
        ${_PCQ_ESTADOS.map(([k, l]) => `<option value="${k}" ${s.estado === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="pcq-mini">Orden de productos <select ${inp} onchange="pcqSet('orden',this.value)">
        <option value="codigo" ${s.orden === 'codigo' ? 'selected' : ''}>Por código</option>
        <option value="nombre" ${s.orden === 'nombre' ? 'selected' : ''}>Por nombre</option></select></label>`;
  }
  root.innerHTML = `
    <div class="pills">
      <button class="pill ${t === 'cxc' ? 'on' : ''}" onclick="pcqTab('cxc')">💼 Estado de cuenta</button>
      <button class="pill ${t === 'prod' ? 'on' : ''}" onclick="pcqTab('prod')">🛍 Pedidos por producto</button>
      <button class="pill" onclick="showTab('pg-rep');repTab('pedfechas')">📅 Pedidos por fecha</button>
      <button class="pill" onclick="showTab('pg-rep');repTab('nopagados')">🔴 No pagados</button>
    </div>
    <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:8px">${filtros}</div>
    <div style="margin-bottom:8px">${tipos}
      <button class="btn btn-sm" onclick="pcqCargar()">🔄 Actualizar</button>
      <button class="btn btn-sm" onclick="pcqImprimir()">🖨️ Imprimir / PDF</button></div>
    <div id="pcq-out"><div class="ph"><span class="ph-icon">⏳</span>Cargando…</div></div>`;
  pcqCargar();
}

let _pcqBuscT = null;
function pcqBuscar(v) {
  _pcq.cxc.q = v;
  clearTimeout(_pcqBuscT);
  _pcqBuscT = setTimeout(() => { if (_pcq.cache && _pcq.cache.tab === 'cxc') pcqPintar(); }, 200);
}

function pcqSet(clave, val) {
  const s = _pcq[_pcq.tab];
  if (clave.startsWith('tipos.')) s.tipos[clave.slice(6)] = !!val;
  else s[clave] = val;
  if (s.hasta && s.desde && s.hasta < s.desde) s.hasta = s.desde;
  // Solo cambian los datos cuando cambian fechas / modo; lo demás se repinta.
  if (['desde', 'hasta', 'modo'].includes(clave)) pcqRender(); else if (_pcq.cache) pcqPintar(); else pcqCargar();
}

// ── Carga de datos ─────────────────────────────────────────────
async function pcqCargar() {
  const out = document.getElementById('pcq-out');
  if (!out) return;
  if (!pmDB.disponible()) { out.innerHTML = '<div class="ph"><span class="ph-icon">⚠️</span>Sin conexión a Supabase — estas consultas necesitan traer todos los pedidos.</div>'; return; }
  const tab = _pcq.tab, s = _pcq[tab];
  const mi = ++_pcq.cargando;
  try {
    if (tab === 'cxc') {
      const [peds, recs, clis] = await Promise.all([
        _pcqPedidos(s.desde, s.hasta, 'entrega'),
        pmDB.get('recibo', {}, '*&limit=5000'),
        pmDB.get('clientes', {}, 'id,codigo,nombre&limit=5000').catch(() => [])
      ]);
      const lineas = await pvTraerLineas(peds.map(p => p.id));
      if (mi !== _pcq.cargando) return;
      _pcq.cache = { tab, peds, lineas, recs: (recs || []).filter(r => r.estado !== 'anulado').concat(typeof dvlComoRecibos === 'function' ? await dvlComoRecibos() : []), clis: clis || [] };
    } else {
      const [peds, prods, cats, rel] = await Promise.all([
        _pcqPedidos(s.desde, s.hasta, s.modo),
        pmDB.get('productos_terminados', {}, 'id,codigo,nombre,peso_g&limit=5000'),
        pmDB.get('categorias', { activo: true }),
        pmDB.get('producto_categoria', {}, '*&limit=5000')
      ]);
      const lineas = await pvTraerLineas(peds.map(p => p.id));
      if (mi !== _pcq.cargando) return;
      _pcq.cache = { tab, peds, lineas, prods: prods || [], cats: cats || [], rel: rel || [] };
    }
    pcqPintar();
  } catch (e) {
    console.warn('[pcq]', e.message);
    out.innerHTML = `<div class="ph" style="color:var(--red)"><span class="ph-icon">⚠️</span>${pmEsc(e.message)}</div>`;
  }
}

// ── Estado de cuenta ───────────────────────────────────────────
function pcqCalcCxc() {
  const c = _pcq.cache, s = _pcq.cxc;
  const recPor = {};
  c.recs.forEach(r => { if (r.pedido_id) (recPor[r.pedido_id] = recPor[r.pedido_id] || []).push(r); });
  const cliPorId = {};
  c.clis.forEach(x => { cliPorId[x.id] = x; });
  const porCli = {};
  c.peds.forEach(p => {
    if (!s.tipos[p.tipo]) return;
    if (pmEstaPagado(p.status)) return;
    if (!s.incNoEnt && !pmEstaEntregado(p.status)) return;
    const total = _pcqTotalPed(p, c.lineas[p.id]);
    const rcs = recPor[p.id] || [];
    const abonado = rcs.reduce((a, r) => a + (Number(r.monto) || 0), 0);
    const saldo = Math.max(0, total - abonado);
    if (s.soloSaldo && saldo <= 0) return;
    const k = _pcqClave(p);
    const ci = cliPorId[p.cliente_id] || {};
    const g = porCli[k] = porCli[k] || { nombre: ci.nombre || p.cliente_nom || 'Sin cliente', codigo: ci.codigo || '', peds: [], facturado: 0, abonado: 0, saldo: 0, antig: 0 };
    const dias = _pcqDias(p.fecha_entrega || p.fecha);
    g.peds.push({ p, total, abonado, saldo, dias, rcs });
    g.facturado += total; g.abonado += Math.min(abonado, total); g.saldo += saldo; g.antig = Math.max(g.antig, saldo > 0 ? dias : 0);
  });
  let lista = Object.entries(porCli).map(([k, g]) => Object.assign({ k }, g));
  const q = String(s.q || '').trim().toLowerCase();
  if (q) lista = lista.filter(g => (g.nombre + ' ' + g.codigo).toLowerCase().includes(q));
  const cmp = {
    saldo: (a, b) => b.saldo - a.saldo,
    nombre: (a, b) => a.nombre.localeCompare(b.nombre, 'es'),
    codigo: (a, b) => (a.codigo || '￿').localeCompare(b.codigo || '￿') || a.nombre.localeCompare(b.nombre, 'es'),
    antig: (a, b) => b.antig - a.antig
  }[s.orden] || (() => 0);
  lista.sort(cmp);
  lista.forEach(g => g.peds.sort((a, b) => b.dias - a.dias));
  const tr = { t0: 0, t8: 0, t16: 0, t31: 0 };
  lista.forEach(g => g.peds.forEach(x => {
    if (x.saldo <= 0) return;
    if (x.dias <= 7) tr.t0 += x.saldo; else if (x.dias <= 15) tr.t8 += x.saldo; else if (x.dias <= 30) tr.t16 += x.saldo; else tr.t31 += x.saldo;
  }));
  const tot = lista.reduce((a, g) => ({ n: a.n + g.peds.length, fac: a.fac + g.facturado, ab: a.ab + g.abonado, sal: a.sal + g.saldo }), { n: 0, fac: 0, ab: 0, sal: 0 });
  // Por pagar a clientes: lo abonado supera el total (incluye pedidos ya pagados)
  const favor = c.peds.filter(p => s.tipos[p.tipo]).map(p => ({ p, monto: Math.round((recPor[p.id] || []).reduce((a, r) => a + (Number(r.monto) || 0), 0) - _pcqTotalPed(p, c.lineas[p.id])) }))
    .filter(x => x.monto > 0 && (!q || String(x.p.cliente_nom || '').toLowerCase().includes(q)));
  return { lista, tr, tot, favor };
}

function _pcqStat(l, v) { return `<div class="pcq-stat"><div class="l">${l}</div><div class="v">${v}</div></div>`; }
const _pcqTipoIc = { pan: '🍞', galleta: '🍪', comercial: '🏪' };

function pcqHtmlCxc(imprimir) {
  const { lista, tr, tot, favor } = pcqCalcCxc();
  const porPagar = favor.length ? `<div class="pcq-rojo" style="margin:6px 0">💸 Por pagar a clientes ${pmMoney(favor.reduce((a, x) => a + x.monto, 0))}: ${favor.map(x => `${pmEsc(x.p.cliente_nom || '')} (${pmEsc(x.p.numero_pedido || '')}) ${pmMoney(x.monto)}`).join(' · ')}</div>` : '';
  const stats = porPagar + `<div class="pcq-stats">${_pcqStat('Clientes', lista.length)}${_pcqStat('Pedidos', tot.n)}${_pcqStat('Facturado', pmMoney(tot.fac))}${_pcqStat('Abonado', pmMoney(tot.ab))}${_pcqStat('Por cobrar', pmMoney(tot.sal))}</div>
    <div class="pcq-stats">${_pcqStat('0–7 días', pmMoney(tr.t0))}${_pcqStat('8–15 días', pmMoney(tr.t8))}${_pcqStat('16–30 días', pmMoney(tr.t16))}${_pcqStat('Más de 30', pmMoney(tr.t31))}</div>`;
  if (!lista.length) return stats + '<div class="ph"><span class="ph-icon">✅</span>Sin cuentas por cobrar con estos filtros</div>';
  const filas = lista.map(g => {
    const abierto = imprimir || _pcq.abiertos[g.k];
    let h = `<tr class="cli" ${imprimir ? '' : `onclick="pcqAbrirCli(${JSON.stringify(g.k).replace(/"/g, '&quot;')})"`}>
      <td>${imprimir ? '' : (abierto ? '▾ ' : '▸ ')}${pmEsc(g.nombre)}${g.codigo ? ` <span class="pcq-mini">${pmEsc(g.codigo)}</span>` : ''}</td>
      <td class="n">${g.peds.length}</td><td class="n">${pmMoney(g.facturado)}</td><td class="n">${pmMoney(g.abonado)}</td>
      <td class="n ${g.saldo > 0 ? 'pcq-rojo' : ''}">${pmMoney(g.saldo)}</td><td class="n">${g.antig ? g.antig + ' d' : '—'}</td></tr>`;
    if (abierto) {
      h += g.peds.map(x => `<tr class="det"><td style="padding-left:26px">${_pcqTipoIc[x.p.tipo] || ''} <b>${pmEsc(x.p.numero_pedido || '')}</b> · ${_pcqFecha(x.p.fecha_entrega || x.p.fecha)} · ${pmEsc(x.p.status || '')}
          ${x.rcs.length ? `<div class="pcq-mini">Abonos: ${x.rcs.map(r => `${pmEsc(r.numero || '')} (${pmMoney(r.monto)} · ${_pcqFecha(r.fecha)})`).join(' · ')}</div>` : ''}</td>
        <td class="n"></td><td class="n">${pmMoney(x.total)}</td><td class="n">${pmMoney(Math.min(x.abonado, x.total))}</td>
        <td class="n ${x.saldo > 0 ? 'pcq-rojo' : ''}">${pmMoney(x.saldo)}</td><td class="n">${x.dias} d</td></tr>`).join('');
    }
    return h;
  }).join('');
  return stats + `<table class="pcq"><thead><tr><th>Cliente</th><th class="n">Pedidos</th><th class="n">Facturado</th><th class="n">Abonado</th><th class="n">Saldo</th><th class="n">Antigüedad</th></tr></thead>
    <tbody>${filas}<tr class="tot"><td>TOTAL</td><td class="n">${tot.n}</td><td class="n">${pmMoney(tot.fac)}</td><td class="n">${pmMoney(tot.ab)}</td><td class="n">${pmMoney(tot.sal)}</td><td></td></tr></tbody></table>
    ${imprimir ? '' : '<div class="pcq-mini" style="margin-top:8px">Toca un cliente para ver sus pedidos y abonos. Saldo = total del pedido (productos + envío) − recibos vigentes; los recibos anulados no cuentan.</div>'}`;
}

function pcqAbrirCli(k) { _pcq.abiertos[k] = !_pcq.abiertos[k]; pcqPintar(); }

// ── Pedidos por producto (categoría de mercadeo → productos) ───
function pcqCalcProd() {
  const c = _pcq.cache, s = _pcq.prod;
  const prodPor = {};
  c.prods.forEach(p => { prodPor[p.id] = p; });
  const catDeProd = {};
  c.rel.forEach(r => { catDeProd[r.producto_id] = r.categoria_id; });
  const catPor = {};
  c.cats.forEach(x => { catPor[x.id] = x; });
  const porProd = {};
  const pedsUsados = new Set();
  c.peds.forEach(p => {
    if (!s.tipos[p.tipo]) return;
    if (!pvPasaEstado(p, s.estado)) return;
    pedsUsados.add(p.id);
    (c.lineas[p.id] || []).forEach(l => {
      const pt = prodPor[l.producto_id];
      const key = l.producto_id;
      const g = porProd[key] = porProd[key] || { pt, cod: pt ? pt.codigo : '', nombre: pt ? _pcqNombreProd(pt) : '(producto no encontrado)', peds: new Set(), unid: 0, donadas: 0, monto: 0, cat: (pt && catPor[catDeProd[pt.id]]) || null };
      const cant = Number(l.cantidad) || 1;
      g.peds.add(p.id); g.unid += cant;
      if (l.donacion) g.donadas += cant;
      g.monto += (parseFloat(l.precio_applied) || 0) * cant;
    });
  });
  const cats = {};
  Object.values(porProd).forEach(g => {
    const ck = g.cat ? g.cat.id : '_sin';
    const cg = cats[ck] = cats[ck] || { nombre: g.cat ? g.cat.nombre : 'Sin categoría', orden: g.cat ? (g.cat.orden == null ? 9999 : g.cat.orden) : 99999, prods: [], unid: 0, monto: 0, peds: new Set() };
    cg.prods.push(g); cg.unid += g.unid; cg.monto += g.monto; g.peds.forEach(i => cg.peds.add(i));
  });
  const cmpP = s.orden === 'nombre'
    ? (a, b) => a.nombre.localeCompare(b.nombre, 'es')
    : (a, b) => String(a.cod || '￿').localeCompare(String(b.cod || '￿'), 'es', { numeric: true }) || a.nombre.localeCompare(b.nombre, 'es');
  const lista = Object.values(cats).sort((a, b) => a.orden - b.orden || a.nombre.localeCompare(b.nombre, 'es'));
  lista.forEach(cg => cg.prods.sort(cmpP));
  const tot = lista.reduce((a, cg) => ({ unid: a.unid + cg.unid, monto: a.monto + cg.monto }), { unid: 0, monto: 0 });
  tot.peds = pedsUsados.size;
  return { lista, tot };
}

function pcqHtmlProd() {
  const s = _pcq.prod;
  const { lista, tot } = pcqCalcProd();
  const stats = `<div class="pcq-stats">${_pcqStat('Pedidos', tot.peds)}${_pcqStat('Unidades', tot.unid)}${_pcqStat('Monto', pmMoney(tot.monto))}</div>
    <div class="pcq-mini" style="margin-bottom:8px">${s.modo === 'entrega' ? 'Entregas' : 'Pedidos tomados'} del ${pmFmtDate(s.desde)} al ${pmFmtDate(s.hasta)} · pedidos anulados no incluidos · unidades donadas valen ₡0</div>`;
  if (!lista.length) return stats + '<div class="ph"><span class="ph-icon">📭</span>Sin pedidos con estos filtros</div>';
  const filas = lista.map(cg => `<tr class="cat"><td colspan="2">🗂 ${pmEsc(cg.nombre)}</td><td class="n">${cg.peds.size}</td><td class="n">${cg.unid}</td><td class="n">${pmMoney(cg.monto)}</td></tr>` +
    cg.prods.map(g => `<tr><td>${pmEsc(g.cod || '')}</td><td>${pmEsc(g.nombre)}</td><td class="n">${g.peds.size}</td>
      <td class="n">${g.unid}${g.donadas ? ` <span class="pcq-mini">(${g.donadas} don.)</span>` : ''}</td><td class="n">${pmMoney(g.monto)}</td></tr>`).join('')).join('');
  return stats + `<table class="pcq"><thead><tr><th>Código</th><th>Producto</th><th class="n">Pedidos</th><th class="n">Unidades</th><th class="n">Monto</th></tr></thead>
    <tbody>${filas}<tr class="tot"><td colspan="2">TOTAL</td><td class="n">${tot.peds}</td><td class="n">${tot.unid}</td><td class="n">${pmMoney(tot.monto)}</td></tr></tbody></table>`;
}

// ── Pintar / imprimir ──────────────────────────────────────────
function pcqPintar() {
  const out = document.getElementById('pcq-out');
  if (!out || !_pcq.cache || _pcq.cache.tab !== _pcq.tab) return;
  out.innerHTML = _pcq.tab === 'cxc' ? pcqHtmlCxc(false) : pcqHtmlProd();
}

function pcqImprimir() {
  if (!_pcq.cache || _pcq.cache.tab !== _pcq.tab) { pmToast('Espera a que cargue el reporte', 'err'); return; }
  const cxc = _pcq.tab === 'cxc';
  const titulo = cxc ? 'Estado de cuenta por cliente' : 'Pedidos por producto';
  const s = _pcq[_pcq.tab];
  const rango = (s.desde || s.hasta) ? `del ${s.desde ? pmFmtDate(s.desde) : 'inicio'} al ${s.hasta ? pmFmtDate(s.hasta) : 'hoy'}` : 'todas las fechas';
  const w = window.open('', '_blank', 'width=900,height=700');
  if (!w) { pmToast('El navegador bloqueó la ventana de impresión', 'err'); return; }
  w.document.write(`<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>PanMaestro — ${titulo}</title>
    <link href="https://fonts.googleapis.com/css2?family=Playfair+Display:wght@700;900&family=DM+Sans:wght@400;600;700&display=swap" rel="stylesheet">
    <style>*{box-sizing:border-box;margin:0;padding:0}body{font-family:'DM Sans',sans-serif;font-size:13px;color:#1a1006;padding:28px;background:#fff}tr{page-break-inside:avoid}@media print{body{padding:14px}}${_pcqCssPrint()}</style></head><body>
    <div style="padding-bottom:10px;border-bottom:3px solid #1a1006;margin-bottom:14px">
      <div style="font-size:11px;font-weight:700;letter-spacing:2px;text-transform:uppercase;color:#8A5A12">PanMaestro</div>
      <div style="font-family:'Playfair Display',serif;font-size:24px;font-weight:900">${titulo}</div>
      <div style="font-size:12px;color:#7a6040">${rango} · emitido ${pmFmtDate(_pcqHoy())}</div></div>
    ${cxc ? pcqHtmlCxc(true) : pcqHtmlProd()}</body></html>`);
  w.document.close();
  w.focus();
  setTimeout(() => { try { w.print(); } catch (e) { /* el usuario imprime a mano */ } }, 600);
}
