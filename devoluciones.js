// devoluciones.js — "💸 Devolver": plata que se le regresa al cliente (prefijo dvl). Regla 24 dic 2026.
// Solo cuando lo cobrado supera el total del pedido. Documento DEV-0000001: se modifica o anula, nunca se borra.
// Contabilidad (caja.js): Debe 2101 (anticipo) o 1201 (cobrado después de entregar) · Haber Caja/Bancos.
// Para saldos y reportes cada devolución vigente cuenta como un recibo NEGATIVO (dvlComoRecibos).
// «Reversar venta» ya registra su propia salida de plata: esa no pasa por aquí.

async function dvlComoRecibos(filtro) {
  try {
    const r = (await pmDB.get('devolucion_cliente', Object.assign({ estado: 'vigente' }, filtro || {}))) || [];
    return r.map(d => ({ id: d.id, numero: d.numero, fecha: d.fecha, tipo: d.tipo, pedido_id: d.pedido_id, pedido_ref: d.pedido_ref,
      cliente_id: d.cliente_id, cliente_nom: d.cliente_nom, monto: -(Number(d.monto) || 0), metodo_pago: d.metodo_pago,
      referencia: d.referencia, estado: 'vigente', es_abono: true, es_devolucion: true, created_at: d.created_at }));
  } catch (e) { console.warn('[devoluciones]', e.message); return []; }   // falta correr sql_devolucion_cliente.sql
}

// Lo que se le debe al cliente: cobrado (neto de devoluciones) − total; un pedido anulado no tiene total.
function dvlPorPagar(total, netoCobrado, anulado) {
  return Math.max(0, Math.round(((Number(netoCobrado) || 0) - (anulado ? 0 : Number(total) || 0)) * 100) / 100);
}
async function _dvlTope(tipo, p, sinId) {
  const s = await rcbSaldoDe(tipo, p);
  let ya = 0;
  if (sinId) ya = Math.abs(((await dvlComoRecibos({ id: sinId }))[0] || {}).monto || 0);
  return dvlPorPagar(s.total, s.cobrado + ya, p.anulado || /anulad/i.test(p.status || ''));
}

function _dvlCampos(v, tope) {
  return [
    { id: 'monto', label: 'Monto a devolver (₡)', tipo: 'monto', valor: v.monto || tope, requerido: true },
    { id: 'fecha', label: 'Fecha', tipo: 'fecha', valor: String(v.fecha || pmHoy()).slice(0, 10), requerido: true },
    { id: 'metodo', label: 'Cómo se devuelve', tipo: 'botones', valor: v.metodo_pago || 'sinpe', opciones: [{ v: 'sinpe', t: 'SINPE' }, { v: 'efectivo', t: 'Efectivo' }, { v: 'transferencia', t: 'Transferencia' }, { v: 'otro', t: 'Otro' }] },
    { id: 'ref', label: 'Referencia (comprobante)', tipo: 'texto', valor: v.referencia || '' },
    { id: 'motivo', label: 'Motivo', tipo: 'texto', valor: v.motivo || '', requerido: true }
  ];
}
function _dvlValidar(tope) {
  return v => !(v.monto > 0) ? 'El monto debe ser mayor que 0' : v.monto > tope + 0.009 ? 'No puedes devolver más de ' + _rcbMon(tope) : '';
}
function _dvlDatos(d) {
  return { monto: Math.round(d.monto * 100) / 100, fecha: d.fecha, metodo_pago: ['sinpe', 'efectivo', 'transferencia', 'otro'].includes(d.metodo) ? d.metodo : 'sinpe', referencia: (d.ref || '').trim() || null, motivo: d.motivo.trim() };
}

async function dvlNueva(tipo, id) {
  const p = RCB_TIPOS[tipo] && RCB_TIPOS[tipo].buscar(id);
  if (!p || !p._sbId || !pmDB.disponible() || _rcb.ocupado) return;
  _rcb.ocupado = true;
  try {
    const tope = await _dvlTope(tipo, p);
    if (tope <= 0) { pmToast('No hay nada que devolver en este pedido', 'err'); return; }
    const d = await pmDialogo({ titulo: 'Devolver plata al cliente', info: 'Le debes <b>' + _rcbMon(tope) + '</b>', ok: 'Registrar devolución', campos: _dvlCampos({}, tope), validar: _dvlValidar(tope) });
    if (!d) return;
    const datos = _dvlDatos(d);
    const cie = await _rcbCerrado(datos.fecha); if (cie) { _rcbMsgCerrado(cie); return; }
    const n = await _corrSiguiente('devolucion');
    if (!n) throw new Error('no se pudo obtener el correlativo');
    const numero = _corrFmt(n, 'DEV-');
    await pmDB.insert('devolucion_cliente', Object.assign({ numero, tipo, pedido_id: p._sbId, pedido_ref: _rcbPref(p) || null, cliente_id: p.cliId ? String(p.cliId) : null, cliente_nom: p.cliNom || p.cli || null }, datos), false);
    pmToast('Devolución ' + numero + ' registrada ✓', 'ok');
    _rcbRefrescarModal();
  } catch (e) { pmToast('No se pudo registrar: ' + e.message + ' (¿corriste sql_devolucion_cliente.sql?)', 'err', 7000); }
  finally { _rcb.ocupado = false; }
}

async function _dvlVigente(devId) {
  const d = (await pmDB.get('devolucion_cliente', { id: devId }))[0];
  if (!d) return null;
  if (d.estado === 'anulada') { pmToast('Una devolución anulada no se toca', 'err'); return null; }
  const cie = await _rcbCerrado(d.fecha); if (cie) { _rcbMsgCerrado(cie); return null; }
  return d;
}
async function dvlModificar(devId) {
  try {
    const dv = await _dvlVigente(devId); if (!dv) return;
    const t = RCB_TIPOS[dv.tipo], p = _rcbPedidoLocal(dv);
    const tope = p && t ? await _dvlTope(dv.tipo, p, dv.id) : Number(dv.monto);   // sin el pedido a mano no se puede subir
    const d = await pmDialogo({ titulo: 'Modificar ' + dv.numero, info: 'Máximo permitido: <b>' + _rcbMon(tope) + '</b>', ok: 'Guardar cambios', campos: _dvlCampos(dv, tope), validar: _dvlValidar(tope) });
    if (!d) return;
    const datos = _dvlDatos(d);
    const cie = await _rcbCerrado(datos.fecha); if (cie) { _rcbMsgCerrado(cie); return; }
    await pmDB.update('devolucion_cliente', dv.id, datos);
    pmToast(dv.numero + ' modificada ✓', 'ok'); _dvlRefrescar();
  } catch (e) { pmToast('No se pudo modificar: ' + e.message, 'err', 6000); }
}
async function dvlAnular(devId) {
  try {
    const dv = await _dvlVigente(devId); if (!dv) return;
    const motivo = (prompt('Anular ' + dv.numero + '. Motivo (obligatorio):') || '').trim();
    if (!motivo) return;
    await pmDB.update('devolucion_cliente', dv.id, { estado: 'anulada', anulada_at: new Date().toISOString(), anulada_motivo: motivo });
    pmToast(dv.numero + ' anulada', 'ok'); _dvlRefrescar();
  } catch (e) { pmToast('No se pudo anular: ' + e.message, 'err', 6000); }
}

// ── Lista con filtro por fechas ────────────────────────────────
const _dvl = { desde: '', hasta: '', q: '' };
function _dvlRefrescar() { _rcbRefrescarModal(); if (document.getElementById('dvl-modal')) dvlLista(); }
function dvlCerrar() { const m = document.getElementById('dvl-modal'); if (m) m.remove(); }
function dvlFiltro(k, v) { _dvl[k] = v; dvlLista(); }
async function dvlLista() {
  if (!pmDB.disponible()) { pmToast('Sin conexión a Supabase', 'err'); return; }
  _rcbEstilo();
  if (!_dvl.desde) { _dvl.desde = pmHoy().slice(0, 8) + '01'; _dvl.hasta = pmHoy(); }
  let rows;
  try { rows = (await pmDB.get('devolucion_cliente', {})) || []; }
  catch (e) { pmToast('No pude leer las devoluciones: ' + e.message + ' (¿corriste sql_devolucion_cliente.sql?)', 'err', 7000); return; }
  const q = _dvl.q.trim().toLowerCase();
  rows = rows.filter(r => { const f = String(r.fecha).slice(0, 10); return f >= _dvl.desde && f <= _dvl.hasta && (!q || (r.numero + ' ' + r.cliente_nom + ' ' + r.pedido_ref).toLowerCase().includes(q)); })
    .sort((a, b) => String(a.numero).localeCompare(String(b.numero)));
  const total = rows.filter(r => r.estado === 'vigente').reduce((s, r) => s + _rcbN(r.monto), 0);
  let m = document.getElementById('dvl-modal');
  if (!m) { m = document.createElement('div'); m.id = 'dvl-modal'; m.onclick = e => { if (e.target === m) dvlCerrar(); }; m.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:10040;display:flex;align-items:flex-start;justify-content:center;padding:14px;overflow:auto'; document.body.appendChild(m); }
  m.innerHTML = '<div class="rcb-box"><div style="display:flex;justify-content:space-between;gap:8px"><b style="font-size:16px">💸 Devoluciones a clientes</b><button class="btn btn-out btn-sm" onclick="dvlCerrar()">✕ Cerrar</button></div>' +
    '<div style="display:flex;gap:8px;flex-wrap:wrap;margin:10px 0"><div><label>Desde</label><input type="date" value="' + _dvl.desde + '" onchange="dvlFiltro(\'desde\',this.value)"></div><div><label>Hasta</label><input type="date" value="' + _dvl.hasta + '" onchange="dvlFiltro(\'hasta\',this.value)"></div><div><label>Buscar</label><input type="text" value="' + pmEsc(_dvl.q) + '" onchange="dvlFiltro(\'q\',this.value)"></div></div>' +
    '<div style="overflow-x:auto"><table class="rcb-t"><thead><tr><th>Número</th><th>Fecha</th><th>Cliente · pedido</th><th>Cómo · motivo</th><th class="n">Monto</th><th></th></tr></thead><tbody>' +
    (rows.map(r => { const anu = r.estado === 'anulada'; return '<tr class="' + (anu ? 'anu' : '') + '"><td>' + pmEsc(r.numero) + '</td><td>' + pmEsc(String(r.fecha).slice(0, 10)) + '</td><td>' + pmEsc(r.cliente_nom || '') + ' · ' + pmEsc(r.pedido_ref || '') + '</td><td>' + pmEsc(r.metodo_pago) + (r.referencia ? ' ' + pmEsc(r.referencia) : '') + ' · ' + pmEsc(r.motivo) + (anu ? ' · anulada (' + pmEsc(r.anulada_motivo || '') + ')' : '') + '</td><td class="n">' + _rcbMon(r.monto) + '</td><td class="acc" style="white-space:nowrap">' + '<button class="btn btn-out btn-sm" title="Imprimir" onclick="dvlImprimir(\'' + r.id + '\')">🖨️</button> ' + (anu ? '' : '<button class="btn btn-out btn-sm" title="Modificar" onclick="dvlModificar(\'' + r.id + '\')">✏️</button> <button class="btn btn-red btn-sm" title="Anular" onclick="dvlAnular(\'' + r.id + '\')">🚫</button>') + '</td></tr>'; }).join('') || '<tr><td colspan="6">Sin devoluciones en esas fechas</td></tr>') +
    '</tbody></table></div><div style="margin-top:8px"><b>Total devuelto: ' + _rcbMon(total) + '</b></div></div>';
}

async function dvlImprimir(devId) {
  const w = window.open('', '_blank');
  if (!w) { pmToast('Permite las ventanas emergentes para imprimir', 'err'); return; }
  const r = (await pmDB.get('devolucion_cliente', { id: devId }))[0];
  if (!r) { w.close(); return; }
  w.document.write('<!DOCTYPE html><meta charset="utf-8"><title>' + pmEsc(r.numero) + '</title><body style="font-family:Arial,sans-serif;max-width:600px;margin:30px auto;color:#111"><h2>PanMaestro · Devolución ' + pmEsc(r.numero) + '</h2>' +
    [['Fecha', String(r.fecha).slice(0, 10)], ['Entregado a', r.cliente_nom], ['Pedido', r.pedido_ref], ['Forma', r.metodo_pago + (r.referencia ? ' · ref. ' + r.referencia : '')], ['Motivo', r.motivo]].map(x => '<p><b>' + x[0] + ':</b> ' + pmEsc(x[1] || '') + '</p>').join('') +
    '<h2>' + _rcbMon(r.monto) + '</h2>' + (r.estado === 'anulada' ? '<h2 style="color:#b00020">ANULADA · ' + pmEsc(r.anulada_motivo || '') + '</h2>' : '') +
    '<button onclick="window.print()">🖨️ Imprimir</button></body>');
  w.document.close();
}
