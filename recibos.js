// ═══════════════════════════════════════════════════════════════
// recibos.js — "🧾 Recibos y abonos" (prefijo rcb*)
//
// Flujo (4 dic 2026, definido por Victor):
//   · Pedido que se paga completo: al marcarlo Pagado se emite solo un recibo
//     por el saldo (método = el del pedido; SINPE por defecto).
//   · Cliente que abona: desde el pedido, botón "🧾 Recibos" → ➕ Abonar →
//     monto, método y referencia → se emite un recibo. Puede hacer más abonos.
//     Cuando el saldo llega a 0 el pedido pasa solo a Pagado.
//   · La VENTA (tabla ventas) NO se duplica: se crea una sola vez, por el
//     camino de siempre (pcChgSt / ppChgStatus / pgChgSt), cuando el pedido
//     queda Pagado. Los abonos solo mueven recibos y saldo.
//   · Un recibo no se borra: se ANULA (conserva su número) o se MODIFICA.
//     Anular un recibo devuelve su monto al saldo.
//   · es_abono=true  → pago hecho con el botón Abonar (incluido el último).
//     es_abono=false → recibo automático emitido al marcar Pagado.
//     Al sacar un pedido de Pagado solo se anulan solos los automáticos
//     ("pedido reabierto"); los abonos son plata recibida y se conservan.
//
// Tabla: recibo (sql_recibos.sql). Correlativo: _corrSiguiente('recibo').
// Depende de comercial.js (_corrSiguiente, _corrFmt) y pm_core.js.
//
// Para los reportes que vienen (estado de cuenta, cuentas por cobrar,
// listado de recibos) ya están listos rcbListar() y rcbSaldoDe().
// ═══════════════════════════════════════════════════════════════

const RCB_TIPOS = {
  com: {
    nombre: 'comercial',
    buscar: id => (G.pedidosCom || []).find(x => String(x.id) === String(id)),
    total: p => pmTotalCom(p),
    cambiarEstado: (id, st) => pcChgSt(id, st),
    idJs: id => "'" + id + "'"
  },
  pan: {
    nombre: 'de pan',
    buscar: id => (G.pedidosPan || []).find(x => String(x.id) === String(id)),
    total: p => pmTotalPan(p),
    cambiarEstado: (id, st) => ppChgStatus(Number(id), st),
    idJs: id => String(id)
  },
  galleta: {
    nombre: 'de galletas',
    buscar: id => (G.pedidosGalletas || []).find(x => String(x.id) === String(id)),
    total: p => pmTotalGall(p),
    cambiarEstado: (id, st) => pgChgSt(Number(id), st),
    idJs: id => String(id)
  }
};

const _rcb = { ocupado: false, estiloOk: false, tipo: '', id: '' };

function _rcbN(v) { const n = parseFloat(v); return isNaN(n) ? 0 : n; }
function _rcbMon(n) { return pmMoney(Math.round(_rcbN(n))); }
function _rcbPref(p) { return p.numPed || p.numero_pedido || ''; }

// Estados que cuentan como "pagado" para efectos de la venta (igual que los
// módulos de pedidos: 'Pagado' y 'En recepción pagado').
function _rcbEsPagado(st) {
  return st === 'Pagado' || st === 'En recepción pagado' || st === 'en recepción pagado';
}

// ── Datos ──────────────────────────────────────────────────────
// Recibos de un pedido (todos, vigentes y anulados), del más viejo al más nuevo.
async function rcbDePedido(sbId) {
  if (!sbId) return [];
  const r = await pmDB.get('recibo', { pedido_id: sbId });
  return (r || []).concat(typeof dvlComoRecibos === 'function' ? await dvlComoRecibos({ pedido_id: sbId }) : []).sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)) || String(a.numero).localeCompare(String(b.numero)));
}

function rcbCobrado(recibos) {
  return (recibos || []).filter(r => r.estado !== 'anulado').reduce((s, r) => s + _rcbN(r.monto), 0);
}

// Saldo de un pedido local: total − recibos vigentes (nunca negativo).
async function rcbSaldoDe(tipo, p) {
  const t = RCB_TIPOS[tipo];
  if (p._sbId && typeof pcCargarNcs === 'function') await pcCargarNcs([p._sbId]);   // el total va neto de notas de crédito
  const total = Math.round(t.total(p));
  const cobrado = rcbCobrado(await rcbDePedido(p._sbId));
  return { total, cobrado, saldo: Math.max(0, Math.round((total - cobrado) * 100) / 100) };
}

// Base para los reportes: recibos con filtros (todos opcionales).
// { desde:'2026-12-01', hasta:'2026-12-31', cliente:'texto', estado:'vigente'|'anulado', tipo:'com' }
async function rcbListar(f = {}) {
  let rows = (await pmDB.get('recibo', {})) || [];
  if (f.desde)   rows = rows.filter(r => String(r.fecha) >= f.desde);
  if (f.hasta)   rows = rows.filter(r => String(r.fecha) <= f.hasta);
  if (f.estado)  rows = rows.filter(r => r.estado === f.estado);
  if (f.tipo)    rows = rows.filter(r => r.tipo === f.tipo);
  if (f.cliente) { const q = String(f.cliente).toLowerCase(); rows = rows.filter(r => String(r.cliente_nom || '').toLowerCase().includes(q)); }
  return rows.sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)) || String(a.numero).localeCompare(String(b.numero)));
}

// ── Emisión ────────────────────────────────────────────────────
// Un mes cerrado no se toca: crear, modificar o anular un recibo con fecha de un mes ya cerrado se bloquea (se corrige con un registro del mes abierto que lo explique).
async function _rcbCerrado(fecha) { try { return (typeof contMesCerrado === 'function' && fecha) ? (await contMesCerrado(String(fecha).slice(0, 10))) : ''; } catch (e) { return ''; } }
function _rcbMsgCerrado(cie) { pmToast('Ese recibo es de un mes cerrado (hasta ' + cie + '). Registra la corrección en el mes abierto y explica a qué mes pertenece.', 'err', 7000); }
async function _rcbCrear(tipo, p, datos) {
  const _cie = await _rcbCerrado(datos.fecha || pmHoy()); if (_cie) { _rcbMsgCerrado(_cie); throw new Error('mes cerrado (hasta ' + _cie + ')'); }
  const n = await _corrSiguiente('recibo');
  if (!n) throw new Error('no se pudo obtener el correlativo del recibo');
  const t = RCB_TIPOS[tipo];
  const fila = {
    numero: _corrFmt(n, 'REC-'),
    fecha: datos.fecha || pmHoy(),
    tipo,
    pedido_id: p._sbId,
    pedido_ref: _rcbPref(p) || null,
    cliente_id: p.cliId ? String(p.cliId) : null,
    cliente_nom: p.cliNom || p.cli || null,
    monto: Math.round(datos.monto * 100) / 100,
    metodo_pago: datos.metodo || 'sinpe',
    referencia: (datos.referencia || '').trim() || null,
    es_abono: !!datos.esAbono,
    total_pedido: Math.round(t.total(p)),
    notas: datos.notas || null
  };
  const r = await pmDB.insert('recibo', fila);
  return (r && r[0]) || fila;
}

// Llamado por pcChgSt / ppChgStatus / pgChgSt cuando el pedido pasa a Pagado.
// Si quedaba saldo, emite el recibo automático por ese saldo. Si el saldo ya era
// 0 (cerrado por abonos) no emite nada: no se duplica.
async function rcbAlPagar(tipo, p) {
  try {
    if (!p || !p._sbId || !pmDB.disponible()) return;
    const { saldo } = await rcbSaldoDe(tipo, p);
    if (saldo <= 0) return;
    const rec = await _rcbCrear(tipo, p, { monto: saldo, metodo: p.metodoPago || 'sinpe', esAbono: false });
    pmToast('Recibo ' + rec.numero + ' emitido ✓', 'ok');
  } catch (e) {
    console.warn('[recibo] al pagar:', e.message);
    pmToast('⚠️ El pedido quedó pagado pero no se pudo emitir el recibo: ' + e.message + ' (¿corriste sql_recibos.sql?)', 'err', 7000);
  }
}

// Llamado cuando el pedido sale de Pagado: anula solo los recibos automáticos.
async function rcbAlReabrir(tipo, p) {
  try {
    if (!p || !p._sbId || !pmDB.disponible()) return;
    const cierres = (await rcbDePedido(p._sbId)).filter(r => r.estado !== 'anulado' && !r.es_abono);   // automáticos
    for (const r of cierres) {
      const cie = await _rcbCerrado(r.fecha); if (cie) { _rcbMsgCerrado(cie); continue; }
      await pmDB.update('recibo', r.id, { estado: 'anulado', anulado_at: new Date().toISOString(), anulado_motivo: 'Pedido reabierto' });
    }
    if (cierres.length) pmToast('Recibo automático anulado (pedido reabierto)', 'ok', 3500);
  } catch (e) {
    console.warn('[recibo] al reabrir:', e.message);
    pmToast('⚠️ No se pudo anular el recibo automático: ' + e.message, 'err', 6000);
  }
}

// ── Abonar ─────────────────────────────────────────────────────
async function rcbAbonar(tipo, id, prepago) {   // prepago=true: registra la plata recibida SIN cerrar el pedido (sigue su curso hasta la entrega)
  if (_rcb.ocupado) return;
  const t = RCB_TIPOS[tipo]; const p = t && t.buscar(id);
  if (!p) return;
  if (!pmDB.disponible()) { pmToast('Sin conexión a Supabase: los recibos solo viven en la nube', 'err', 4500); return; }
  if (!p._sbId) { pmToast('El pedido aún se está guardando en la nube — esperá un momento y reintentá', 'err', 4500); return; }
  if (_rcbEsPagado(p.status)) { pmToast('El pedido ya está pagado. Si hay que corregir, reabrilo o anulá el recibo.', 'err', 4500); return; }
  _rcb.ocupado = true;
  try {
    const { total, cobrado, saldo } = await rcbSaldoDe(tipo, p);
    if (saldo <= 0) { pmToast('Este pedido no tiene saldo pendiente', 'err', 3500); return; }
    const d = await pmDialogo({
      titulo: prepago ? 'Prepago (si cubre el total, pasa a prepagado)' : 'Abono al pedido',
      info: 'Total <b>' + _rcbMon(total) + '</b> · abonado <b>' + _rcbMon(cobrado) + '</b> · saldo <b>' + _rcbMon(saldo) + '</b>',
      ok: 'Emitir recibo',
      campos: [
        { id: 'monto', label: 'Monto (₡)', tipo: 'monto', valor: saldo, requerido: true },
        { id: 'metodo', label: 'Método de pago', tipo: 'botones', valor: p.metodoPago || 'sinpe', opciones: [{v:'sinpe',t:'SINPE'},{v:'efectivo',t:'Efectivo'},{v:'transferencia',t:'Transferencia'},{v:'otro',t:'Otro'}] },
        { id: 'ref', label: 'Referencia (comprobante SINPE, opcional)', tipo: 'texto' }
      ],
      validar: v => !(v.monto > 0) ? 'El monto debe ser mayor que 0' : v.monto > saldo + 0.009 ? 'El abono (' + _rcbMon(v.monto) + ') supera el saldo (' + _rcbMon(saldo) + ')' : ''
    });
    if (!d) return;
    const monto = d.monto;
    const metodo = ['sinpe', 'efectivo', 'transferencia', 'otro'].includes(d.metodo) ? d.metodo : 'sinpe';
    const ref = d.ref;
    const cubre = monto >= saldo - 0.009;
    const cierra = !prepago && cubre && pmEstaEntregado(p.status);   // sin entrega no hay «Pagado» (regla 24 dic 2026)
    const rec = await _rcbCrear(tipo, p, { monto, metodo, referencia: ref, esAbono: true, notas: prepago ? 'Prepago (anticipo)' : null });
    pmToast('Recibo ' + rec.numero + ' emitido ✓', 'ok');
    if (cierra) {
      pmToast('Saldo en 0 — el pedido pasa a Pagado', 'ok', 3500);
      await t.cambiarEstado(id, /recepci/i.test(p.status) ? 'En recepción pagado' : 'Pagado');
    } else if (cubre && !pmEstaEntregado(p.status)) {
      const camino = { 'pedido': 'Por producir prepagado', 'en proceso': 'En proceso prepagado', 'por entregar': 'Por entregar prepagado' }[String(p.status || 'Pedido').toLowerCase()];
      if (camino) { await t.cambiarEstado(id, camino); pmToast('Pagado por adelantado: el pedido pasa a «' + camino + '»', 'ok', 5000); }
    }
    rcbImprimir(rec.id, rec);
    if (typeof pvAbonosRefrescar === 'function') pvAbonosRefrescar();
    if (document.getElementById('rcb-modal')) rcbVer(tipo, id);
  } catch (e) {
    pmToast('No se pudo emitir el recibo: ' + e.message + ' (¿corriste sql_recibos.sql?)', 'err', 6500);
  } finally { _rcb.ocupado = false; }
}

// ── Modificar / anular ─────────────────────────────────────────
async function rcbModificar(reciboId) {
  const r = (await pmDB.get('recibo', { id: reciboId }))[0];
  if (!r) return;
  if (r.estado === 'anulado') { pmToast('Un recibo anulado no se modifica', 'err', 3500); return; }
  { const cie = await _rcbCerrado(r.fecha); if (cie) { _rcbMsgCerrado(cie); return; } }
  const t = RCB_TIPOS[r.tipo]; const p = _rcbPedidoLocal(r);
  const otros = rcbCobrado((await rcbDePedido(r.pedido_id)).filter(x => x.id !== r.id));
  const total = p ? Math.round(t.total(p)) : _rcbN(r.total_pedido);
  const tope = Math.max(0, total - otros);
  const d = await pmDialogo({
    titulo: 'Modificar recibo ' + r.numero,
    info: 'Máximo permitido: <b>' + _rcbMon(tope) + '</b>',
    ok: 'Guardar cambios',
    campos: [
      { id: 'monto', label: 'Monto (₡)', tipo: 'monto', valor: r.monto, requerido: true },
      { id: 'fecha', label: 'Fecha del pago', tipo: 'fecha', valor: String(r.fecha).slice(0, 10), requerido: true },
      { id: 'metodo', label: 'Método de pago', tipo: 'botones', valor: r.metodo_pago, opciones: [{v:'sinpe',t:'SINPE'},{v:'efectivo',t:'Efectivo'},{v:'transferencia',t:'Transferencia'},{v:'otro',t:'Otro'}] },
      { id: 'ref', label: 'Referencia (opcional)', tipo: 'texto', valor: r.referencia || '' }
    ],
    validar: v => !(v.monto > 0) ? 'El monto debe ser mayor que 0' : (total && v.monto > tope + 0.009) ? 'El monto supera el saldo disponible (' + _rcbMon(tope) + ')' : !/^\d{4}-\d{2}-\d{2}$/.test(v.fecha) ? 'Fecha inválida' : ''
  });
  if (!d) return;
  const monto = d.monto, fecha = d.fecha, met = d.metodo, ref = d.ref;
  try {
    await pmDB.update('recibo', r.id, { monto, fecha, metodo_pago: met, referencia: ref.trim() || null });
    pmToast('Recibo ' + r.numero + ' modificado ✓', 'ok');
    _rcbRefrescarModal();
  } catch (e) { pmToast('No se pudo modificar: ' + e.message, 'err', 5000); }
}

function _rcbPedidoLocal(r) {
  const lista = r.tipo === 'com' ? G.pedidosCom : r.tipo === 'pan' ? G.pedidosPan : G.pedidosGalletas;
  return (lista || []).find(x => x._sbId === r.pedido_id) || null;
}

async function rcbAnular(reciboId) {
  const r = (await pmDB.get('recibo', { id: reciboId }))[0];
  if (!r || r.estado === 'anulado') return;
  { const cie = await _rcbCerrado(r.fecha); if (cie) { _rcbMsgCerrado(cie); return; } }
  const motivo = await pmPedirMotivo('Anular el recibo ' + r.numero, 'Monto <b>' + _rcbMon(r.monto) + '</b>. No se borra: conserva su número y este motivo.');
  if (motivo === null) return;
  try {
    await pmDB.update('recibo', r.id, { estado: 'anulado', anulado_at: new Date().toISOString(), anulado_motivo: motivo.trim() });
    pmToast('Recibo ' + r.numero + ' anulado (conserva su número)', 'ok');
    // Si el pedido estaba Pagado y deja de estar cubierto, se reabre.
    const p = _rcbPedidoLocal(r);
    if (p && _rcbEsPagado(p.status)) {
      const { saldo } = await rcbSaldoDe(r.tipo, p);
      if (saldo > 0 && await pmConfirmar('Con este recibo anulado el pedido queda con saldo de ' + _rcbMon(saldo) + '.\n¿Sacarlo de "Pagado" (entregado por pagar)? Se anula también su venta.', { ok: 'Sí, sacarlo de Pagado' })) {
        await RCB_TIPOS[r.tipo].cambiarEstado(p.id, 'Entregado por pagar');
      }
    }
    _rcbRefrescarModal();
  } catch (e) { pmToast('No se pudo anular: ' + e.message, 'err', 5000); }
}

// ── Ventana del pedido: saldo + recibos ────────────────────────
function rcbBoton(tipo, p) {
  const t = RCB_TIPOS[tipo];
  return '<button class="btn btn-out btn-sm" title="Recibos y abonos de este pedido" onclick="rcbVer(\'' + tipo + '\',' + (tipo === 'com' ? "'" + p.id + "'" : p.id) + ')">🧾 Recibos</button>';
}

function _rcbEstilo() {
  if (_rcb.estiloOk) return;
  _rcb.estiloOk = true;
  const st = document.createElement('style');
  st.textContent =
    '#rcb-modal{position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:9999;display:flex;align-items:flex-start;justify-content:center;padding:40px 12px;overflow:auto}' +
    '#rcb-modal .rcb-box,#dvl-modal .rcb-box{background:var(--bg,#fff);color:var(--cream,#222);border:1px solid var(--border,#ccc);border-radius:12px;max-width:760px;width:100%;padding:18px 20px}' +
    '.rcb-t{width:100%;border-collapse:collapse;font-size:12px;margin-top:8px}' +
    '.rcb-t th{text-align:left;padding:5px 8px;background:rgba(200,146,42,.1)}' +
    '.rcb-t td{padding:5px 8px;border-top:1px solid var(--border,#ddd)}' +
    '.rcb-t td.n,.rcb-t th.n{text-align:right}' +
    '.rcb-t tr.anu td{opacity:.5;text-decoration:line-through}' +
    '.rcb-t tr.anu td.acc{text-decoration:none}' +
    '.rcb-cards{display:flex;gap:10px;flex-wrap:wrap;margin:10px 0}' +
    '.rcb-card{flex:1;min-width:120px;border:1px solid var(--border,#ddd);border-radius:8px;padding:8px 10px}' +
    '.rcb-card b{display:block;font-size:16px;margin-top:2px}';
  document.head.appendChild(st);
}

async function rcbVer(tipo, id) {
  const t = RCB_TIPOS[tipo]; const p = t && t.buscar(id);
  if (!p) return;
  _rcbEstilo();
  _rcb.tipo = tipo; _rcb.id = id;
  let m = document.getElementById('rcb-modal');
  if (!m) { m = document.createElement('div'); m.id = 'rcb-modal'; m.onclick = e => { if (e.target === m) rcbCerrar(); }; document.body.appendChild(m); }
  m.innerHTML = '<div class="rcb-box">Cargando recibos…</div>';
  if (!pmDB.disponible() || !p._sbId) {
    m.innerHTML = '<div class="rcb-box">Sin conexión a Supabase o el pedido aún no se guarda en la nube. <button class="btn btn-out btn-sm" onclick="rcbCerrar()">Cerrar</button></div>';
    return;
  }
  let recibos = [];
  try { recibos = await rcbDePedido(p._sbId); }
  catch (e) { m.innerHTML = '<div class="rcb-box">No se pudieron cargar los recibos: ' + pmEsc(e.message) + ' (¿corriste sql_recibos.sql?) <button class="btn btn-out btn-sm" onclick="rcbCerrar()">Cerrar</button></div>'; return; }
  const total = Math.round(t.total(p));
  const cobrado = rcbCobrado(recibos);
  const saldo = Math.max(0, total - cobrado);
  const porPagar = typeof dvlPorPagar === 'function' ? dvlPorPagar(total, cobrado, p.anulado || /anulad/i.test(p.status || '')) : 0;
  const pagado = _rcbEsPagado(p.status);
  const estado = pagado ? 'Cancelado (pagado)' : cobrado > 0 ? 'Abonado' : 'Por pagar';
  const filas = recibos.map(r => {
    const anu = r.estado === 'anulado';
    if (r.es_devolucion) return '<tr><td>' + pmEsc(r.numero) + '</td><td>' + pmEsc(String(r.fecha).slice(0, 10)) + '</td><td>' + pmEsc(r.metodo_pago) + (r.referencia ? ' · ' + pmEsc(r.referencia) : '') + '</td><td>Devolución</td><td class="n">−' + _rcbMon(-r.monto) + '</td><td class="acc" style="white-space:nowrap"><button class="btn btn-out btn-sm" title="Modificar" onclick="dvlModificar(\'' + r.id + '\')">✏️</button> <button class="btn btn-red btn-sm" title="Anular" onclick="dvlAnular(\'' + r.id + '\')">🚫</button></td></tr>';
    return '<tr class="' + (anu ? 'anu' : '') + '">' +
      '<td>' + pmEsc(r.numero) + '</td><td>' + pmEsc(String(r.fecha).slice(0, 10)) + '</td>' +
      '<td>' + pmEsc(r.metodo_pago) + (r.referencia ? ' · ' + pmEsc(r.referencia) : '') + '</td>' +
      '<td>' + (r.notas === 'Prepago (anticipo)' ? 'Prepago' : r.es_abono ? 'Abono' : 'Pago total') + (anu ? ' · anulado' + (r.anulado_motivo ? ' (' + pmEsc(r.anulado_motivo) + ')' : '') : '') + '</td>' +
      '<td class="n">' + _rcbMon(r.monto) + '</td>' +
      '<td class="acc" style="white-space:nowrap">' +
        '<button class="btn btn-out btn-sm" title="Imprimir" onclick="rcbImprimir(\'' + r.id + '\')">🖨️</button> ' +
        (anu ? '' : '<button class="btn btn-out btn-sm" title="Modificar" onclick="rcbModificar(\'' + r.id + '\')">✏️</button> <button class="btn btn-red btn-sm" title="Anular" onclick="rcbAnular(\'' + r.id + '\')">🚫</button>') +
      '</td></tr>';
  }).join('');
  m.innerHTML = '<div class="rcb-box">' +
    '<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">' +
      '<div><b style="font-size:16px">🧾 Recibos · ' + pmEsc(p.cliNom || p.cli || '') + '</b>' +
      '<div style="font-size:11px;opacity:.7">Pedido ' + t.nombre + (_rcbPref(p) ? ' ' + pmEsc(_rcbPref(p)) : '') + ' · ' + pmEsc(estado) + '</div></div>' +
      '<button class="btn btn-out btn-sm" onclick="rcbCerrar()">✕ Cerrar</button></div>' +
    '<div class="rcb-cards">' +
      '<div class="rcb-card">Total del pedido<b>' + _rcbMon(total) + '</b></div>' +
      '<div class="rcb-card">Abonado / cobrado<b>' + _rcbMon(cobrado) + '</b></div>' +
      '<div class="rcb-card">Saldo<b>' + _rcbMon(saldo) + '</b></div>' +
      (porPagar > 0 ? '<div class="rcb-card" style="color:var(--red)">Por pagar al cliente<b>' + _rcbMon(porPagar) + '</b></div>' : '') + '</div>' +
    (porPagar > 0 ? '<button class="btn btn-gold" onclick="dvlNueva(\'' + tipo + '\',' + RCB_TIPOS[tipo].idJs(id) + ')">💸 Devolver</button> ' : '') +
    (saldo > 0 && !pagado ? '<button class="btn btn-gold" onclick="rcbAbonar(\'' + tipo + '\',' + RCB_TIPOS[tipo].idJs(id) + ')">➕ Abonar</button> <button class="btn btn-out" title="Registra la plata recibida sin cerrar el pedido" onclick="rcbAbonar(\'' + tipo + '\',' + RCB_TIPOS[tipo].idJs(id) + ',true)">💵 Recibir prepago</button>' : '') +
    (recibos.length
      ? '<table class="rcb-t"><thead><tr><th>Recibo</th><th>Fecha</th><th>Pago</th><th>Tipo</th><th class="n">Monto</th><th></th></tr></thead><tbody>' + filas + '</tbody></table>'
      : '<div style="font-size:12px;opacity:.7;margin-top:10px">Todavía no hay recibos. Se emite uno al marcar Pagado, con ➕ Abonar si el cliente paga por partes, o con 💵 Recibir prepago si pagó por adelantado y el pedido aún no se entrega.</div>') +
    '</div>';
}

function rcbCerrar() { if (typeof pvAbonosRefrescar === 'function') pvAbonosRefrescar(); const m = document.getElementById('rcb-modal'); if (m) m.remove(); }
function _rcbRefrescarModal() { if (typeof pvAbonosRefrescar === 'function') pvAbonosRefrescar(); if (document.getElementById('rcb-modal') && _rcb.tipo) rcbVer(_rcb.tipo, _rcb.id); }

// ── Impresión ──────────────────────────────────────────────────
async function rcbImprimir(reciboId, filaYa) {
  const win = window.open('', '_blank');   // se abre ya, antes de los await (bloqueadores de ventanas)
  if (!win) { pmToast('El navegador bloqueó la ventana de impresión', 'err', 5000); return; }
  try {
    const r = filaYa || (await pmDB.get('recibo', { id: reciboId }))[0];
    if (!r) { win.close(); return; }
    const todos = await rcbDePedido(r.pedido_id);
    // Saldo antes / después de ESTE recibo: se cuentan los vigentes anteriores (por fecha y número).
    const previos = todos.filter(x => x.estado !== 'anulado' && x.id !== r.id &&
      (String(x.fecha) < String(r.fecha) || (String(x.fecha) === String(r.fecha) && String(x.numero) < String(r.numero))));
    const total = _rcbN(r.total_pedido);
    const antes = Math.max(0, total - rcbCobrado(previos));
    const despues = r.estado === 'anulado' ? antes : Math.max(0, antes - _rcbN(r.monto));
    const mon = n => '₡' + Math.round(n).toLocaleString('es-CR');
    const f = String(r.fecha).slice(0, 10).split('-').reverse().join('/');
    const anu = r.estado === 'anulado';
    // El título de la ventana es el nombre que propone el navegador al «Guardar como PDF»:
    // «REC-0000123 Nombre del cliente» (sin caracteres que un nombre de archivo no admite).
    const tituloArchivo = (String(r.numero || '') + ' ' + String(r.cliente_nom || '')).replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim();
    win.document.write('<!DOCTYPE html><html><head><meta charset="utf-8"><title>' + pmEsc(tituloArchivo) + '</title><style>' +
      "*{box-sizing:border-box;margin:0;padding:0}body{font-family:'Helvetica Neue',Arial,sans-serif;font-size:13px;color:#1a1a1a;background:#fff}" +
      '.page{width:100%;max-width:640px;margin:0 auto;padding:32px 36px;position:relative}' +
      '.header{display:flex;justify-content:space-between;align-items:flex-start;padding-bottom:14px;border-bottom:2px solid #1a1a1a;margin-bottom:22px}' +
      '.brand{font-size:22px;font-weight:900}.doc-label{font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:2px;color:#777;text-align:right}' +
      '.doc-num{font-size:20px;font-weight:900;text-align:right;margin-top:4px}' +
      '.row{display:flex;justify-content:space-between;padding:8px 0;border-bottom:1px solid #e6e6e6}.row label{color:#777;text-transform:uppercase;font-size:10px;letter-spacing:.8px}' +
      '.monto{margin:22px 0;padding:14px;border:2px solid #1a1a1a;text-align:center;font-size:24px;font-weight:900}' +
      '.sal{display:flex;gap:10px;margin-top:6px}.sal div{flex:1;border:1px solid #ccc;padding:8px;text-align:center;font-size:11px;color:#555}.sal b{display:block;font-size:15px;color:#1a1a1a}' +
      '.anu{color:#b00020;font-weight:900;text-align:center;font-size:22px;margin-top:14px;border:2px solid #b00020;padding:6px}' +
      '.firma{margin-top:46px;display:flex;justify-content:flex-end}.firma div{border-top:1px solid #1a1a1a;width:220px;text-align:center;padding-top:4px;font-size:11px;color:#555}' +
      '@media print{.noprint{display:none}}</style></head><body><div class="page">' +
      '<div class="header"><div><div class="brand">PanMaestro</div></div><div><div class="doc-label">Recibo de pago</div><div class="doc-num">' + pmEsc(r.numero) + '</div></div></div>' +
      '<div class="row"><label>Fecha</label><span>' + f + '</span></div>' +
      '<div class="row"><label>Recibido de</label><span>' + pmEsc(r.cliente_nom || '') + '</span></div>' +
      '<div class="row"><label>Concepto</label><span>' + (r.notas === 'Prepago (anticipo)' ? 'Prepago' : r.es_abono ? 'Abono' : 'Pago') + ' al pedido' + (r.pedido_ref ? ' ' + pmEsc(r.pedido_ref) : '') + '</span></div>' +
      '<div class="row"><label>Forma de pago</label><span>' + pmEsc(r.metodo_pago) + (r.referencia ? ' · ref. ' + pmEsc(r.referencia) : '') + '</span></div>' +
      '<div class="monto">' + mon(_rcbN(r.monto)) + '</div>' +
      '<div class="sal"><div>Total del pedido<b>' + mon(total) + '</b></div><div>Saldo anterior<b>' + mon(antes) + '</b></div><div>Saldo pendiente<b>' + mon(despues) + '</b></div></div>' +
      (anu ? '<div class="anu">ANULADO' + (r.anulado_motivo ? ' — ' + pmEsc(r.anulado_motivo) : '') + '</div>' : '') +
      '<div class="firma"><div>Recibí conforme</div></div>' +
      '<div class="noprint" style="margin-top:26px;text-align:center"><button onclick="window.print()" style="padding:8px 18px;font-size:14px">🖨️ Imprimir / Guardar PDF</button></div>' +
      '</div></body></html>');
    win.document.close();
  } catch (e) {
    win.close();
    pmToast('No se pudo armar el recibo: ' + e.message, 'err', 5000);
  }
}
