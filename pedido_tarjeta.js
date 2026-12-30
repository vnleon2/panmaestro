// ═══════════════════════════════════════════════════════════════════════════
// pedido_tarjeta.js — «Tarjeta de pedido» para el celular (prefijo pvTj*)
//
// Regla de Víctor (20 dic 2026): al tocar un pedido en el celular debe mostrarse
// como una tarjeta fácil de ver y revisar, con los botones de todas las acciones:
// imprimir, recibos, factura, nota de entrega, nota de crédito, historial, estado,
// y a la vista su número de factura, notas de crédito y órdenes de producción.
//
// · Sirve a los tres tipos de pedido (pan, galleta, comercial) con PV_CFG.
// · En pantalla ancha (> 700 px) todo sigue como estaba: la fila del pedido se
//   despliega con sus botones. En celular, tocar la fila abre esta tarjeta.
// · «✏️ Editar productos» baja la tarjeta y despliega el pedido tal como era
//   (marca la fila con .pv-forzar para que el celular la deje abierta).
// · No cambia datos por sí sola: cada botón llama a la función que ya existía.
//
// Usa: PV_CFG, pvChips, pvChipFechas, pvAnular, pvHistorial, pvNotaCredito,
// pvEmiteFactura (pedidos_vista.js / emision_factura.js), rcbVer (recibos.js),
// ppChgStatus / pgChgSt / pcChgSt, pp|pg|pcImprimirPedido, y los helpers de pm_core.js.
// ═══════════════════════════════════════════════════════════════════════════

let _pvTjEstiloOk = false;
let _pvTj = { kind: '', id: '', n: 0 };   // tarjeta abierta (n descarta respuestas tardías)
const _pvNcCache = {};                     // notas de crédito leídas por pedido (id de Supabase) para el visor

function _pvTjEstilo() {
  if (_pvTjEstiloOk) return;
  _pvTjEstiloOk = true;
  const st = document.createElement('style');
  st.textContent =
    '.pv-solomovil{display:none}' +
    '#pvtj{position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:9998;display:flex;align-items:center;justify-content:center;padding:16px}' +
    '#pvtj .pvtj-box{background:var(--bg,#fff);color:var(--cream,#222);border:1px solid var(--border,#ccc);border-radius:16px;width:100%;max-width:520px;max-height:92vh;overflow:auto;padding:16px 16px 18px;-webkit-overflow-scrolling:touch}' +
    '#pvtj .pvtj-top{display:flex;justify-content:space-between;gap:10px;align-items:flex-start}' +
    '#pvtj .pvtj-cli{font-family:"Playfair Display",serif;font-size:19px;font-weight:700;line-height:1.2}' +
    '#pvtj .pvtj-num{font-family:"DM Mono",monospace;font-size:12px;color:var(--cream2,#777);margin-top:2px}' +
    '#pvtj .pvtj-x{border:1px solid var(--border,#ccc);background:transparent;color:inherit;border-radius:50%;width:36px;height:36px;font-size:16px;cursor:pointer;flex:0 0 auto}' +
    '#pvtj .pvtj-chips{display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin:10px 0 4px}' +
    '#pvtj .pvtj-sec{border-top:1px solid var(--border,#ddd);margin-top:12px;padding-top:10px}' +
    '#pvtj .pvtj-h{font-size:11px;font-weight:700;letter-spacing:.8px;text-transform:uppercase;color:var(--cream2,#777);margin-bottom:6px}' +
    '#pvtj .pvtj-lin{display:flex;justify-content:space-between;gap:10px;padding:7px 0;border-bottom:1px dashed var(--border,#ddd);font-size:14px}' +
    '#pvtj .pvtj-lin:last-child{border-bottom:0}' +
    '#pvtj .pvtj-lin .q{color:var(--cream2,#777);font-size:12px;font-family:"DM Mono",monospace}' +
    '#pvtj .pvtj-lin .m{font-family:"DM Mono",monospace;font-weight:700;white-space:nowrap}' +
    '#pvtj .pvtj-tot{display:flex;justify-content:space-between;font-size:13px;padding:2px 0;color:var(--cream2,#777)}' +
    '#pvtj .pvtj-tot.g{font-size:18px;font-weight:800;color:var(--cream,#222);padding-top:6px}' +
    '#pvtj .pvtj-kv{display:flex;gap:8px;font-size:13px;padding:2px 0}' +
    '#pvtj .pvtj-kv b{min-width:84px;color:var(--cream2,#777);font-weight:600}' +
    '#pvtj .pvtj-doc{display:flex;justify-content:space-between;gap:8px;align-items:center;font-size:13px;padding:3px 0;flex-wrap:wrap}' +
    '#pvtj .pvtj-doc .n{font-family:"DM Mono",monospace;font-weight:700}' +
    '#pvtj .pvtj-doc .anu{text-decoration:line-through;opacity:.6}' +
    '#pvtj .pvtj-vacio{font-size:12px;color:var(--cream2,#777)}' +
    '#pvtj select{width:100%;font-size:15px;padding:10px;border-radius:10px;border:1px solid var(--border,#ccc);background:var(--sf,#fff);color:inherit}' +
    '#pvtj .pvtj-grid{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:6px}' +
    '#pvtj .pvtj-grid .btn{width:100%;padding:12px 8px;font-size:14px;justify-content:center;text-align:center;min-height:46px}' +
    '#pvtj .pvtj-grid .full{grid-column:1/3}' +
    '#pvdoc{position:fixed;inset:0;background:rgba(0,0,0,.6);z-index:10000;display:flex;align-items:center;justify-content:center;padding:12px}' +
    '#pvdoc .pvdoc-box{background:var(--bg,#fff);color:var(--cream,#222);border:1px solid var(--border,#ccc);border-radius:14px;width:100%;max-width:800px;height:94vh;display:flex;flex-direction:column;overflow:hidden}' +
    '#pvdoc .pvdoc-bar{display:flex;gap:6px;align-items:center;flex-wrap:wrap;padding:10px 12px;border-bottom:1px solid var(--border,#ddd)}' +
    '#pvdoc .pvdoc-tab{border:1px solid var(--border,#ccc);background:transparent;color:inherit;border-radius:8px;padding:6px 10px;font-size:12px;font-family:"DM Mono",monospace;cursor:pointer}' +
    '#pvdoc .pvdoc-tab.on{background:var(--gold,#c8922a);color:#fff;border-color:var(--gold,#c8922a)}' +
    '#pvdoc .pvdoc-tab.anu{text-decoration:line-through;opacity:.7}' +
    '#pvdoc .pvdoc-sp{flex:1}' +
    '#pvdoc .pvdoc-f{flex:1;width:100%;border:0;background:#fff}' +
    '@media(max-width:700px){' +
      '.pv-solomovil{display:inline-block}' +
      '.ped-card:not(.pv-forzar) .pv-acc{display:none!important}' +
      '.ped-card:not(.pv-forzar) .ped-body{display:none!important}' +
      '.ped-card:not(.pv-forzar) .pv-sub{display:none!important}' +
      '#pvtj{align-items:flex-end;padding:0}' +
      '#pvtj .pvtj-box{max-width:none;border-radius:18px 18px 0 0;max-height:94vh;padding-bottom:26px}' +
    '}';
  document.head.appendChild(st);
}
try { _pvTjEstilo(); } catch (e) { /* sin DOM todavía: se pone al abrir la primera tarjeta */ }

function pvMovil() {
  try { return window.matchMedia('(max-width:700px)').matches; } catch (e) { return false; }
}

// Pedido que queda desplegado en el celular (30 dic 2026): se recuerda aquí porque cada repintado de la lista
// rehace las filas y, si no, el formulario de «Agregar producto» volvía a quedar escondido.
let _pvForz = '';
function pvForzado(kind, id) { return _pvForz === kind + ':' + id; }
// Deja abierto el pedido (con su formulario) y lo lleva a la vista.
function pvForzar(kind, id) {
  _pvForz = kind + ':' + id;
  const sf = kind === 'pan' ? document.getElementById('sf-' + id) : kind === 'galleta' ? document.getElementById('sgf-' + id) : null;
  const body = document.getElementById((kind === 'pan' ? 'pb-' : kind === 'galleta' ? 'pgb-' : 'pb-sb-') + id);
  if (sf) sf.classList.add('open');
  if (body) { if (kind === 'com') body.classList.add('open'); else body.style.display = 'block'; }
  const card = body && body.closest('.ped-card');
  if (!card) return;
  card.classList.add('pv-forzar');
  setTimeout(() => { try { (sf || card).scrollIntoView({ behavior: 'smooth', block: sf ? 'center' : 'start' }); } catch (e) { /* sin scroll */ } }, 40);
}
function pvSoltar() { _pvForz = ''; }

// Se llama desde la fila del pedido: en celular abre la tarjeta y devuelve true
// (la fila no se despliega); en pantalla ancha devuelve false y todo sigue igual.
function pvTocar(el, kind, id) {
  if (!pvMovil()) return false;
  const card = el && el.closest ? el.closest('.ped-card') : null;
  if (card && card.classList.contains('pv-forzar')) { card.classList.remove('pv-forzar'); pvSoltar(); return true; }   // segundo toque: se recoge
  pvTarjeta(kind, id);
  return true;
}

function _pvTjPedido(kind, id) {
  const cfg = PV_CFG[kind];
  return cfg ? cfg.arr().find(x => String(x.id) === String(id)) : null;
}
function _pvTjIdJs(p) { return typeof p.id === 'number' ? String(p.id) : "'" + String(p.id).replace(/['\\]/g, '') + "'"; }
function _pvTjBloqueado(kind, p) { return kind === 'com' ? pmEstaPagado(p.status) : pmEsEstadoFinal(p.status); }
const _PV_TJ_NOMBRE = { pan: '🍞 Pan', galleta: '🍪 Galleta', com: '🏪 Comercial' };

function pvTjCerrar() {
  const m = document.getElementById('pvtj');
  if (m) m.remove();
  _pvTj.n++;
}

function pvTjFecha(kind, id, v) {
  if (kind === 'pan') ppSetEntrega(id, v); else pvSetEntrega(kind, id, v);
  pvTarjeta(kind, id);
}

function pvTarjeta(kind, id) {
  const p = _pvTjPedido(kind, id);
  if (!p) return;
  _pvTjEstilo();
  const cfg = PV_CFG[kind];
  const ij = _pvTjIdJs(p);
  const bloq = _pvTjBloqueado(kind, p);
  const nombre = kind === 'com' ? (p.cliNom || p.cli || '') : (p.cli || p.cliNom || '');
  const num = p.numPed ? pmEsc(p.numPed) : '⏳ sin número aún';

  // ── Productos
  const nomProd = l => (typeof _emNombre === 'function') ? _emNombre(kind, l.pid) : (l.pid || '(producto)');
  const preProd = l => (typeof _emPrecio === 'function') ? _emPrecio(kind, l) : (Number(l.precio) || 0);
  const lineas = (p.lineas || []).map(l => {
    const pr = preProd(l), c = Number(l.cant) || 1;
    return `<div class="pvtj-lin"><div><div>${pmEsc(nomProd(l))}</div><div class="q">${c} × ${pmMoney(pr)}${l.inst ? ' · 📌 ' + pmEsc(l.inst) : ''}${l.desc ? ' · −' + l.desc + '%' : ''}</div></div><div class="m">${pmMoney(pr * c)}</div></div>`;
  }).join('') || '<div class="pvtj-vacio">El pedido no tiene productos todavía.</div>';

  const sub = cfg.subtotal ? cfg.subtotal(p) : 0, tot = cfg.total(p);
  const fil = (t, v, g) => `<div class="pvtj-tot${g ? ' g' : ''}"><span>${t}</span><span>${pmMoney(v)}</span></div>`;
  let totHtml = '';
  if (kind === 'com') {
    totHtml += fil('Productos', sub);
    if (pmEnvioCom(p)) totHtml += fil('Envío', pmEnvioCom(p));
    if (pmIvaCom(p)) totHtml += fil('IVA ' + pmIvaPct() + '%', pmIvaCom(p));
    if (pmNcMonto(p)) totHtml += fil('Notas de crédito', -pmNcMonto(p));
  } else {
    const nc = pmNcMonto(p), extra = Math.round((pmTotalBrutoDe(kind, p) - sub) * 100) / 100;
    if (Math.abs(extra) > 0.5 || nc) totHtml += fil('Productos', sub);
    if (Math.abs(extra) > 0.5) totHtml += fil('Envío y otros', extra);
    if (nc) totHtml += fil('Notas de crédito', -nc);
  }
  totHtml += fil('Total', tot, true);

  // ── Entrega y datos
  const kv = (k, v) => v ? `<div class="pvtj-kv"><b>${k}</b><span>${pmEsc(v)}</span></div>` : '';
  // La fecha de entrega es logística: se puede reprogramar mientras no esté entregado ni cerrado (queda en el historial).
  const cambiaFecha = kind !== 'com' && !bloq && !pmEstaEntregado(p.status);
  const entrega =
      kv('Tomado', p.date ? pmFmtDate(p.date) : '')
    + (cambiaFecha
      ? `<div class="pvtj-kv"><b>Entrega</b><span><input type="date" value="${p.fechaEntrega || ''}" onchange="pvTjFecha('${kind}',${ij},this.value)">${p.horaEntrega ? ' · ' + pmEsc(p.horaEntrega) : ''}</span></div>`
      : kv('Entrega', p.fechaEntrega ? pmFmtDate(p.fechaEntrega) + (p.horaEntrega ? ' · ' + p.horaEntrega : '') : (p.horaEntrega || '')))
    + kv('Dirección', p.dirEntrega)
    + kv('Nota', p.nota)
    + kv('Canal', p.canal)
    + kv('Tomó', p.tomadoPor);

  // ── Cliente y datos de entrega (en el celular la fila que los trae está oculta)
  const vinc = kind === 'pan' ? 'ppVincularCliente' : kind === 'galleta' ? 'pgVincularCliente' : '';
  const datosHtml = p.anulado ? '' : `<div class="pvtj-sec"><div class="pvtj-h">Cliente y datos de entrega</div>
    ${vinc ? `<div class="pvtj-doc"><span>${p.cliId ? '✓ ' + pmEsc(((p.cliCod || '') + ' ' + (p.cliNom || p.cli || '')).trim()) : 'Sin cliente vinculado'}</span><button class="btn btn-out btn-sm" onclick="pvTjCerrar();${vinc}(${ij})">🔗 Vincular cliente</button></div>` : ''}
    ${pvDatosHtml(kind, p)}</div>`;

  // ── Estado
  const estOpts = (G.estados || []).map(e => `<option value="${pmEsc(e)}"${p.status === e ? ' selected' : ''}>${pmEsc(e)}</option>`).join('');
  const estadoHtml = bloq
    ? `<div class="pvtj-vacio">🔒 ${pmBadge(p.status)} Pedido cerrado: no se reabre; se corrige con nota de crédito.</div>`
    : `<select id="pvtj-est" onchange="pvTjEstado('${kind}',${ij},this.value)">${estOpts}</select>`;

  // ── Botones
  const b = (cls, acc, txt, extra) => `<button class="btn ${cls}${extra ? ' ' + extra : ''}" onclick="pvTjAccion('${kind}',${ij},'${acc}')">${txt}</button>`;
  // Una venta (entregada o pagada) o un pedido ya producido y reservado no se edita ni se anula: la app lo corrige con nota de crédito.
  const venta = typeof pvEsVenta === 'function' && pvEsVenta(p.status), reservado = typeof pvEsReservado === 'function' && pvEsReservado(p.status);
  const puedeEditar = !(p.anulado || bloq || venta || reservado);
  const hayFactura = !!p.numFac || (typeof pvEmiteFactura === 'function' && pvEmiteFactura(p.status));
  const botones =
      b('btn-gold', 'imprimir', '🖨️ Imprimir pedido')
    + b('btn-out', 'recibos', '🧾 Recibos / cobrar')
    + (hayFactura ? b('btn-out', 'factura', '🧾 Factura') + b('btn-out', 'nota', '📦 Nota de entrega') : '')
    + ((hayFactura || bloq) ? b('btn-red', 'nc', '↩️ Nota de crédito') : '')
    + b('btn-out', 'historial', '📜 Historial')
    + (bloq || venta || reservado ? '' : b('btn-out', 'editar', '✏️ Editar productos'))
    + (bloq || venta ? '' : b('btn-red', 'anular', '🚫 Anular pedido'));

  const html = `<div class="pvtj-box" role="dialog" aria-label="Pedido ${num}">
    <div class="pvtj-top">
      <div><div class="pvtj-cli">${_PV_TJ_NOMBRE[kind] ? _PV_TJ_NOMBRE[kind].split(' ')[0] : ''} ${pmEsc(nombre)}</div><div class="pvtj-num">${num} · ${_PV_TJ_NOMBRE[kind] || ''}</div></div>
      <button class="pvtj-x" aria-label="Cerrar" onclick="pvTjCerrar()">✕</button>
    </div>
    <div class="pvtj-chips">${pmBadge(p.status)}${pvChips(p)}</div>
    <div class="pvtj-sec"><div class="pvtj-h">Productos</div>${lineas}${totHtml}${puedeEditar ? `<div class="pvtj-grid">${b('btn-gold', 'agregar', '➕ Agregar producto', 'full')}</div>` : ''}<div id="pvtj-cobro"></div></div>
    ${entrega ? `<div class="pvtj-sec"><div class="pvtj-h">Entrega</div>${entrega}<div id="pvtj-otif"></div></div>` : ''}
    ${datosHtml}
    <div class="pvtj-sec"><div class="pvtj-h">Documentos</div>
      <div class="pvtj-doc"><span>Factura</span>${p.numFac ? `<span class="n">${pmEsc(p.numFac)}</span><button class="btn btn-out btn-xs" title="Ver la factura en pantalla" onclick="pvDocVer('${kind}',${ij},'fac')">👁 Ver</button>` : '<span class="pvtj-vacio">sin factura</span>'}</div>
      <div id="pvtj-ncs"><div class="pvtj-doc"><span>Notas de crédito</span><span class="pvtj-vacio">buscando…</span></div></div>
      <div id="pvtj-ops"><div class="pvtj-doc"><span>Orden de producción</span><span class="pvtj-vacio">buscando…</span></div></div>
    </div>
    <div class="pvtj-sec"><div class="pvtj-h">Estado</div>${estadoHtml}</div>
    <div class="pvtj-sec"><div class="pvtj-h">Acciones</div><div class="pvtj-grid">${botones}</div></div>
  </div>`;

  let m = document.getElementById('pvtj');
  if (!m) {
    m = document.createElement('div');
    m.id = 'pvtj';
    m.onclick = e => { if (e.target === m) pvTjCerrar(); };
    document.body.appendChild(m);
  }
  const scroll = (_pvTj.kind === kind && String(_pvTj.id) === String(p.id) && m.firstElementChild) ? m.firstElementChild.scrollTop : 0;
  m.innerHTML = html;
  if (scroll && m.firstElementChild) m.firstElementChild.scrollTop = scroll;
  _pvTj.kind = kind; _pvTj.id = p.id; _pvTj.n++;
  pvTjExtras(kind, p, _pvTj.n);
  otifTarjeta(p, _pvTj.n);
}

// Lo que se pide a la base (notas de crédito, órdenes de producción, lo cobrado): llega después de abrir.
async function pvTjExtras(kind, p, n) {
  const vigente = () => _pvTj.n === n && document.getElementById('pvtj');
  const poner = (id, h) => { const el = document.getElementById(id); if (el && vigente()) el.innerHTML = h; };
  if (!p._sbId || !pmDB.disponible()) {
    poner('pvtj-ncs', '<div class="pvtj-doc"><span>Notas de crédito</span><span class="pvtj-vacio">—</span></div>');
    poner('pvtj-ops', '<div class="pvtj-doc"><span>Orden de producción</span><span class="pvtj-vacio">—</span></div>');
    return;
  }
  const sb = p._sbId;
  // Notas de crédito
  try {
    const ncs = (await pmDB.get('nota_credito_pedido', {}, '*&pedido_id=eq.' + sb + '&order=created_at.asc')) || [];
    _pvNcCache[sb] = ncs;
    p.ncs = ncs;
    const ij = _pvTjIdJs(p);
    poner('pvtj-ncs', ncs.length
      ? ncs.map(c => `<div class="pvtj-doc"><span class="n${c.estado === 'anulada' ? ' anu' : ''}">${pmEsc(c.numero)}</span><span class="${c.estado === 'anulada' ? 'anu' : ''}">${pmFmtDateShort(c.fecha)} · ${pmEsc(c.motivo || '')}</span><span class="n ${c.estado === 'anulada' ? 'anu' : ''}">−${pmMoney(c.monto)}</span><button class="btn btn-out btn-xs" title="Ver la nota de crédito en pantalla" onclick="pvDocVer('${kind}',${ij},'${String(c.id).replace(/['\\]/g, '')}')">👁 Ver</button>${c.estado === 'anulada' || pmEstaPagado(p.status) ? '' : `<button class="btn btn-red btn-xs" title="Anular (conserva el número)" onclick="pcNcAnular(${ij},'${String(c.id).replace(/['\\]/g, '')}','${kind}')">🚫</button>`}</div>`).join('')
      : '<div class="pvtj-doc"><span>Notas de crédito</span><span class="pvtj-vacio">ninguna</span></div>');
  } catch (e) { poner('pvtj-ncs', '<div class="pvtj-doc"><span>Notas de crédito</span><span class="pvtj-vacio">no se pudo leer</span></div>'); }
  // Órdenes de producción
  try {
    const ops = (await pmDB.get('op_pedidos', {}, 'orden_id,producto_cod,unidades&pedido_id=eq.' + sb)) || [];
    let ords = [];
    if (ops.length) ords = (await pmDB.get('op_ordenes', {}, 'id,numero,estado,producto_nombre&id=in.(' + ops.map(o => o.orden_id).join(',') + ')')) || [];
    const por = {}; ords.forEach(o => { por[o.id] = o; });
    const EST = { emitida: 'Emitida', en_proceso: 'En proceso', cuarentena: 'Cuarentena', terminada: 'Terminada', anulada: 'Anulada' };
    poner('pvtj-ops', ops.length
      ? ops.map(o => { const r = por[o.orden_id] || {}; const an = r.estado === 'anulada'; return `<div class="pvtj-doc"><span class="n${an ? ' anu' : ''}">${pmEsc(r.numero || '—')}</span><span class="${an ? 'anu' : ''}">${pmEsc(r.producto_nombre || o.producto_cod || '')}</span><span>${pmEsc(EST[r.estado] || r.estado || '')}</span></div>`; }).join('')
      : '<div class="pvtj-doc"><span>Orden de producción</span><span class="pvtj-vacio">ninguna</span></div>');
  } catch (e) { poner('pvtj-ops', '<div class="pvtj-doc"><span>Orden de producción</span><span class="pvtj-vacio">no se pudo leer</span></div>'); }
  // Cobrado
  try {
    const rec = (await pmDB.get('recibo', { estado: 'vigente' }, 'monto&pedido_id=eq.' + sb)) || [];
    if (typeof dvlComoRecibos === 'function') rec.push(...await dvlComoRecibos({ pedido_id: sb }));
    const ab = rec.reduce((s, r) => s + (Number(r.monto) || 0), 0);
    const tot = PV_CFG[kind].total(p);
    let h = '';
    if (ab > 0) h += `<div class="pvtj-tot"><span>Cobrado (${rec.length} recibo${rec.length !== 1 ? 's' : ''})</span><span>${pmMoney(ab)}</span></div>`;
    if (!pmEstaPagado(p.status)) h += `<div class="pvtj-tot g" style="color:var(--red,#b42318)"><span>Por cobrar</span><span>${pmMoney(Math.max(0, tot - ab))}</span></div>`;
    poner('pvtj-cobro', h);
  } catch (e) { /* sin recibos que mostrar */ }
}

// Cambia el estado con la misma función de siempre (que aplica sus bloqueos y avisos) y repinta la tarjeta.
async function pvTjEstado(kind, id, st) {
  const p = _pvTjPedido(kind, id);
  if (!p) return;
  const sel = document.getElementById('pvtj-est');
  if (sel) sel.disabled = true;
  const fn = { pan: typeof ppChgStatus === 'function' ? ppChgStatus : null, galleta: typeof pgChgSt === 'function' ? pgChgSt : null, com: typeof pcChgSt === 'function' ? pcChgSt : null }[kind];
  try { if (fn) await fn(p.id, st); }
  catch (e) { pmToast('No se pudo cambiar el estado: ' + e.message, 'err', 6000); }
  if (document.getElementById('pvtj')) pvTarjeta(kind, id);
}

async function pvTjAccion(kind, id, acc) {
  const p = _pvTjPedido(kind, id);
  if (!p) return;
  const imprimir = { pan: typeof ppImprimirPedido === 'function' ? ppImprimirPedido : null, galleta: typeof pgImprimirPedido === 'function' ? pgImprimirPedido : null, com: typeof pcImprimirPedido === 'function' ? pcImprimirPedido : null }[kind];
  switch (acc) {
    case 'imprimir': if (imprimir) imprimir(p.id); break;
    case 'recibos': if (typeof rcbVer === 'function') rcbVer(kind, p.id); break;
    case 'factura':
      // Con factura ya emitida: primero se consulta en pantalla (y de ahí se imprime si se quiere).
      if (p.numFac && typeof pvDocVer === 'function') { pvDocVer(kind, p.id, 'fac'); break; }
      // sin número todavía: se emite como siempre (emDoc la numera y la muestra)
    // falls through
    case 'nota':
      if (typeof emDoc !== 'function') { pmToast('La emisión de documentos no está cargada', 'err'); break; }
      _em.kind = kind; _em.sel = p.id;
      emDoc(acc === 'factura' ? 'factura' : 'nota');
      break;
    case 'nc': pvTjCerrar(); pvNotaCredito(kind, p.id); break;
    case 'historial': pvHistorial(kind, p.id); break;
    case 'anular': pvTjCerrar(); pvAnular(kind, p.id); break;
    case 'agregar':
    case 'editar':
      pvTjCerrar();
      pvForzar(kind, p.id);
      if (acc === 'agregar' && kind === 'com' && typeof pcOpenLinea === 'function') pcOpenLinea(p.id);
      break;
  }
}


// ═══════════════════════════════════════════════════════════════════════════
// 👁 Visor de factura y notas de crédito dentro de la consulta del pedido (20 dic 2026)
// Regla de Víctor: la factura (y sus notas de crédito) se consulta primero en pantalla,
// en la misma consulta del pedido; imprimir es un botón opcional del visor.
// · Solo muestra: no numera ni emite nada (una factura sin número se emite con el botón Factura).
// · Pestañas: la factura, cada nota de crédito (anuladas tachadas) y «Todo» para verlo junto.
// · Usa _emPagina / _EM_CSS (emision_factura.js) y pcNcPagina / PC_NC_CSS (comercial.js).
// ═══════════════════════════════════════════════════════════════════════════
let _pvDoc = { docs: [], i: 0 };

function _pvDocNcs(p) { return (p && (p.ncs || (p._sbId && _pvNcCache[p._sbId]))) || []; }

function pvDocVer(kind, id, sel) {
  const p = _pvTjPedido(kind, id);
  if (!p) return;
  if (typeof _emPagina !== 'function' || typeof pcNcPagina !== 'function') { pmToast('Los documentos no están cargados todavía', 'err'); return; }
  const docs = [];
  if (p.numFac) docs.push({ k: 'fac', t: '🧾 ' + p.numFac, css: _EM_CSS, html: _emPagina(p, kind, 'factura') });
  _pvDocNcs(p).forEach(n => docs.push({ k: String(n.id), t: '↩️ ' + n.numero, anu: n.estado === 'anulada', css: PC_NC_CSS, html: pcNcPagina(p, n) }));
  if (!docs.length) { pmToast('Este pedido no tiene factura ni notas de crédito para ver', 'err', 4000); return; }
  if (docs.length > 1) docs.push({ k: 'todo', t: '📄 Todo', css: _EM_CSS + PC_NC_CSS, html: docs.map(d => d.html).join('') });
  let i = docs.findIndex(d => d.k === String(sel));
  if (i < 0) i = 0;
  _pvDoc = { docs, i };
  _pvTjEstilo();
  let m = document.getElementById('pvdoc');
  if (!m) {
    m = document.createElement('div');
    m.id = 'pvdoc';
    m.onclick = e => { if (e.target === m) pvDocCerrar(); };
    document.body.appendChild(m);
  }
  pvDocPintar();
}

function pvDocPintar() {
  const m = document.getElementById('pvdoc');
  if (!m) return;
  const { docs, i } = _pvDoc;
  const tabs = docs.map((d, j) => `<button class="pvdoc-tab${j === i ? ' on' : ''}${d.anu ? ' anu' : ''}" onclick="pvDocSel(${j})">${pmEsc(d.t)}</button>`).join('');
  m.innerHTML = `<div class="pvdoc-box" role="dialog" aria-label="Documento del pedido">
    <div class="pvdoc-bar">${tabs}<span class="pvdoc-sp"></span>
      <button class="btn btn-gold btn-sm" title="Imprimir lo que se ve" onclick="pvDocImprimir()">🖨️ Imprimir</button>
      <button class="btn btn-out btn-sm" onclick="pvDocCerrar()">Cerrar</button></div>
    <iframe id="pvdoc-f" class="pvdoc-f" title="Vista del documento"></iframe></div>`;
  const d = docs[i];
  document.getElementById('pvdoc-f').srcdoc = '<!DOCTYPE html><html><head><meta charset="UTF-8"><style>' + d.css + '</style></head><body>' + d.html + '</body></html>';
}

function pvDocSel(j) { if (_pvDoc.docs[j]) { _pvDoc.i = j; pvDocPintar(); } }

function pvDocImprimir() {
  const f = document.getElementById('pvdoc-f');
  try { f.contentWindow.focus(); f.contentWindow.print(); }
  catch (e) { pmToast('No se pudo abrir la impresión: ' + e.message, 'err', 5000); }
}

function pvDocCerrar() {
  const m = document.getElementById('pvdoc');
  if (m) m.remove();
}
