// caja.js — Finanzas · Movimiento de caja (SOLO LECTURA). Prefijo caj.
//   Libro de Caja: Caja = ventas cobradas − gastos − compras de inventario (Debe = entra, Haber = sale; cuenta contra: Ventas / Gastos / Compras) (todo al contado: la fecha del documento es la fecha de la caja).
//   · Ventas:  tabla ventas, por fecha_pago (los reversos / devoluciones de venta vienen en negativo y restan).
//   · Gastos:  tabla gastos, por fecha.
//   · Compras: documentos «compra» de Inventario no anulados, con lo REALMENTE pagado (suma de costo_real_total de sus líneas).
//   Las compras se anotan una sola vez, en Inventario: ya no hay que cargarlas también en Gastos (desde el arranque del inventario).
let _caj = { desde: '', hasta: '', tipo: '', q: '', movs: [], cargado: false };

function _cajEsc(t) { return typeof pmEsc === 'function' ? pmEsc(t) : String(t == null ? '' : t); }
const _cajM = n => (typeof pmMoney === 'function' ? pmMoney(Math.round(n)) : '₡' + Math.round(n));

async function cajInit() {
  const root = document.getElementById('caj-root'); if (!root) return;
  if (!pmDB.disponible()) { pmToast('Sin conexión Supabase', 'err'); return; }
  const hoy = pmHoy();
  if (!_caj.desde) { _caj.desde = hoy.slice(0, 8) + '01'; _caj.hasta = hoy; }
  root.innerHTML = '<div class="ph"><span class="ph-icon">⏳</span>Cargando…</div>';
  try { _caj.movs = await cajCargarMovs(); _caj.cargado = true; }
  catch (e) { root.innerHTML = '<div class="ph">No se pudo cargar: ' + _cajEsc(e.message) + '</div>'; return; }
  cajRender();
}
// Movimientos de caja (ventas, pago de servicios y compras de inventario) — también los usa Contabilidad.
const CAJ_ARRANQUE = '2026-12-01'; // el libro de Caja arranca este día, con su asiento de apertura (lo anterior no era un saldo real)
async function cajCargarMovs() { return (await cajCargarTodo()).movs; }
// Devuelve { movs, aplic }.
//  · movs  = movimientos que mueven la Caja (ventas cobradas, cobros por recibo, servicios, compras).
//  · aplic = parte de una venta que ya se había cobrado por recibos (abono/prepago): reconoce la venta pero NO mueve Caja.
// Un recibo vigente entra a Caja el día que se recibió; la venta del pedido solo suma lo NO cubierto por sus recibos (sin contar doble).
async function cajCargarTodo() {
  const [vtas, gas, docs, lins, recs, asis, ctas] = await Promise.all([
    _cajTodo('ventas', 'created_at'), _cajTodo('gastos', 'created_at'), _cajTodo('inv_docs', 'created_at'), _cajTodo('inv_lineas', 'created_at'), _cajTodo('recibo', 'created_at'), _cajTodo('cont_asientos', 'created_at'), _cajTodo('cont_cuentas', 'created_at'),
  ]);
  const m = [], aplic = [], rem = {};
  recs.filter(r => r.estado !== 'anulado').forEach(r => {
    const f = String(r.fecha || '').slice(0, 10), mt = Number(r.monto) || 0; if (!f || !(mt > 0)) return;
    if (r.pedido_id) rem[r.pedido_id] = (rem[r.pedido_id] || 0) + mt;
    m.push({ f, tipo: 'venta', rec: true, det: 'Cobro ' + r.numero + ' · ' + (r.cliente_nom || '') + (r.pedido_ref ? ' · ' + r.pedido_ref : '') + (r.notas === 'Prepago (anticipo)' ? ' (prepago)' : r.es_abono ? ' (abono)' : ''), monto: mt, met: r.metodo_pago });
  });
  vtas.forEach(v => {
    const f = String(v.fecha_pago || '').slice(0, 10); if (!f) return;
    let t = Number(v.total) || 0;
    const det = (v.es_reverso ? 'Reverso · ' : 'Venta · ') + (v.cliente_nom || '') + (v.es_reverso && v.motivo ? ' (' + v.motivo + ')' : '');
    if (!v.es_reverso && t > 0 && v.pedido_id && rem[v.pedido_id] > 0) {
      const cub = Math.min(t, rem[v.pedido_id]); rem[v.pedido_id] -= cub; t -= cub;
      aplic.push({ f, tipo: 'aplic', det: 'Venta cubierta por cobros anteriores · ' + (v.cliente_nom || ''), monto: cub });
    }
    if (t !== 0) m.push({ f, tipo: 'venta', det, monto: v.es_reverso ? (Number(v.total) || 0) : t, met: v.metodo_pago, vid: v.id, notas: v.notas });
  });
  gas.forEach(g => { if (g.categoria === 'Promoción (donación)') return;   // donación = gasto de promoción, no sale plata de Caja
    const f = String(g.fecha || '').slice(0, 10); if (f) m.push({ f, tipo: 'gasto', det: [g.proveedor_nom, g.detalle].filter(Boolean).join(' · '), monto: -(Number(g.monto) || 0), met: g.metodo_pago, cat: g.categoria }); });
  const inicio = typeof INV_ARRANQUE === 'string' ? INV_ARRANQUE : '2026-12-08';
  const pagado = {}; lins.forEach(l => { pagado[l.doc_id] = (pagado[l.doc_id] || 0) + (Number(l.costo_real_total) || 0); });
  docs.filter(d => d.tipo === 'compra' && !d.anulado && String(d.fecha) >= inicio).forEach(d => {
    m.push({ f: String(d.fecha).slice(0, 10), tipo: 'compra', det: d.numero + ' · ' + [d.proveedor, d.factura ? 'fact. ' + d.factura : ''].filter(Boolean).join(' · '), monto: -(pagado[d.id] || 0), met: d.metodo_pago });
  });
  // Asientos manuales que tocan la Caja (apertura, remuneración del propietario, aportes…): la otra cuenta decide cómo se clasifica
  const cta = {}; ctas.forEach(c => { cta[c.codigo] = c; });
  const esCaja = x => x === '1101' || x === '1102';   // efectivo (1101) y banco/SINPE (1102) forman «la caja» que se concilia
  asis.filter(a => !a.anulado && esCaja(a.debe_codigo) !== esCaja(a.haber_codigo)).forEach(a => {
    const entra = esCaja(a.debe_codigo), otra = cta[entra ? a.haber_codigo : a.debe_codigo] || { codigo: entra ? a.haber_codigo : a.debe_codigo, nombre: '', tipo: '' };
    const t = Number(a.monto) || 0; if (!(t > 0)) return;
    const tipo = !entra && otra.tipo === 'gasto' ? 'gasto' : !entra && otra.tipo === 'costo' ? 'compra' : 'otro';
    m.push({ f: String(a.fecha).slice(0, 10), tipo, manual: true, cta: otra.codigo + ' ' + otra.nombre, det: a.concepto, monto: entra ? t : -t });
  });
  const desde = x => x.f >= CAJ_ARRANQUE;
  return { movs: m.filter(desde).sort((a, b) => a.f.localeCompare(b.f)), aplic: aplic.sort((a, b) => a.f.localeCompare(b.f)) };
}
async function _cajTodo(tabla, orden) {
  let out = [], off = 0;
  for (;;) {
    const r = await pmDB.get(tabla, {}, `*&order=${orden}.asc&limit=1000&offset=${off}`);
    out = out.concat(r || []); if (!r || r.length < 1000) break; off += 1000;
  }
  return out;
}
function cajSet(k, v) { _caj[k] = v; cajRender(); }
// Pago de sueldo: asiento Debe 5105 Mano de obra directa (real; se compara con la aplicada al estándar) / Haber 1101 Caja (cont_asientos)
async function cajSueldo() {
  const f = document.getElementById('caj-s-f').value, m = Number(document.getElementById('caj-s-m').value), n = document.getElementById('caj-s-n').value.trim();
  const cajaCta = (document.getElementById('caj-s-met') || {}).value === 'efectivo' ? '1101' : '1102';
  if (!f || !(m > 0)) { pmToast('Indicá fecha y monto del sueldo', 'err'); return; }
  const saldo = (_caj.movs || []).filter(x => x.f <= f).reduce((a, x) => a + x.monto, 0);
  if (m > saldo && !confirm('El monto (' + _cajM(m) + ') supera el saldo de Caja a esa fecha (' + _cajM(saldo) + ').\n¿Registrarlo de todos modos?')) return;
  try {
    await pmDB.insert('cont_asientos', { fecha: f, concepto: 'Sueldo — remuneración del propietario' + (n ? ' · ' + n : ''), debe_codigo: '5105', haber_codigo: cajaCta, monto: m }, false);
    pmToast('Pago de sueldo registrado'); await cajInit();
  } catch (e) { pmToast('No se guardó: ' + e.message, 'err'); }
}

function cajRender() {
  const root = document.getElementById('caj-root'); if (!root) return;
  const q = String(_caj.q || '').toLowerCase();
  const ant = _caj.movs.filter(x => x.f < _caj.desde).reduce((a, x) => a + x.monto, 0);   // saldo inicial: todo lo anterior al período
  const per = _caj.movs.filter(x => x.f >= _caj.desde && x.f <= _caj.hasta);
  const suma = t => per.filter(x => x.tipo === t).reduce((a, x) => a + x.monto, 0);
  const ven = suma('venta'), gas = -suma('gasto'), com = -suma('compra'), otr = suma('otro');
  const lista = per.filter(x => (!_caj.tipo || x.tipo === _caj.tipo) && (!q || (x.det + ' ' + x.tipo).toLowerCase().includes(q)));
  const nom = { venta: '🟢 Ventas cobradas', gasto: '🔴 Pago de servicios', compra: '🔴 Compra de inventario', otro: '🟣 Apertura y otros' };
  const cta = { venta: 'Ventas', gasto: 'Gastos', compra: 'Compras' };   // cuenta contra la que se mueve la Caja
  let acum = ant;
  const filas = lista.map(x => { acum += x.monto;
    return `<tr><td class="l">${_cajEsc(x.f)}</td><td class="l">${nom[x.tipo]}</td><td class="l">${_cajEsc(x.det)}</td><td class="l">${_cajEsc(x.cta || cta[x.tipo])}</td><td>${x.monto > 0 ? _cajM(x.monto) : ''}</td><td class="caj-neg">${x.monto < 0 ? _cajM(-x.monto) : ''}</td><td>${_cajM(acum)}</td></tr>`; }).join('');
  const opt = (v, t) => `<option value="${v}" ${_caj.tipo === v ? 'selected' : ''}>${t}</option>`;
  root.innerHTML = `<style>.caj-t{border-collapse:collapse;width:100%;font-size:12px}.caj-t th{padding:6px 8px;text-align:right;font-size:11px;border-bottom:1px solid var(--bdr)}.caj-t td{padding:5px 8px;text-align:right;border-bottom:1px solid var(--bdr)}.caj-t th.l,.caj-t td.l{text-align:left}.caj-neg{color:var(--red,#c0392b)}.caj-k{display:flex;flex-wrap:wrap;gap:10px;margin:8px 0}.caj-k div{flex:1 1 150px;border:1px solid var(--bdr);border-radius:8px;padding:8px 10px}.caj-k small{display:block;font-size:10px;opacity:.7;text-transform:uppercase}.caj-k b{font-size:16px}</style>
    <div class="card"><div class="ctitle">💵 Pago de sueldo (remuneración del propietario)</div><div class="row">
      <div class="col"><label>Fecha</label><input type="date" id="caj-s-f" value="${pmHoy()}"></div>
      <div class="col"><label>Monto (₡)</label><input type="number" id="caj-s-m" min="0" step="1"></div>
      <div class="col"><label>Sale de</label><select id="caj-s-met"><option value="sinpe">Banco / SINPE</option><option value="efectivo">Efectivo</option></select></div>
      <div class="col" style="flex:2"><label>Nota (opcional)</label><input type="text" id="caj-s-n" placeholder="Ej.: sueldo diciembre, quincena…"></div></div>
      <div style="margin-top:8px"><button class="btn btn-gold" onclick="cajSueldo()">Registrar pago de sueldo</button> <span style="font-size:11px;opacity:.7">Sale de Caja y sube la mano de obra directa real (5105), que se compara con la aplicada al estándar. Se anula desde Contabilidad → Asientos.</span></div></div>
    <div class="card"><div class="ctitle">Período</div><div class="row">
      <div class="col"><label>Desde</label><input type="date" value="${_caj.desde}" onchange="cajSet('desde',this.value)"></div>
      <div class="col"><label>Hasta</label><input type="date" value="${_caj.hasta}" onchange="cajSet('hasta',this.value)"></div>
      <div class="col"><label>Movimiento</label><select onchange="cajSet('tipo',this.value)">${opt('', 'Todos')}${opt('venta', 'Ventas cobradas')}${opt('gasto', 'Pago de servicios')}${opt('compra', 'Compras de inventario')}</select></div>
      <div class="col"><label>Buscar</label><input type="text" value="${_cajEsc(_caj.q)}" placeholder="Cliente, proveedor, factura…" onchange="cajSet('q',this.value)"></div></div>
      <div class="caj-k"><div><small>Saldo inicial</small><b>${_cajM(ant)}</b></div><div><small>+ Ventas cobradas</small><b>${_cajM(ven)}</b></div><div><small>− Pago de servicios y gastos</small><b class="caj-neg">${_cajM(gas)}</b></div><div><small>− Compras de inventario</small><b class="caj-neg">${_cajM(com)}</b></div><div><small>= Throughput del período (liquidez)</small><b>${_cajM(ven - gas - com)}</b></div><div><small>± Apertura y otros</small><b>${_cajM(otr)}</b></div><div><small>Saldo final</small><b>${_cajM(ant + ven - gas - com + otr)}</b></div></div></div>
    <div class="card"><div class="ctitle">${lista.length} movimientos</div><div style="overflow-x:auto"><table class="caj-t"><thead><tr><th class="l">Fecha</th><th class="l">Tipo</th><th class="l">Detalle</th><th class="l">Cuenta contra</th><th>Debe (entra)</th><th>Haber (sale)</th><th>Saldo de caja</th></tr></thead><tbody>${filas || '<tr><td colspan="7" style="text-align:center;opacity:.6;padding:14px">Sin movimientos en el período</td></tr>'}</tbody></table></div>
      <div style="font-size:11px;opacity:.7;margin-top:6px">Libro de Caja, todo al contado: venta = cargo a Caja / abono a Ventas · gasto = cargo a Gastos / abono a Caja · compra de inventario = cargo a Compras / abono a Caja. Las compras salen de Inventario (con lo realmente pagado) y ya no se anotan también en Gastos.</div></div>`;
}
