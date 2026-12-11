// contabilidad.js — Costos/Finanzas · Contabilidad: plan de cuentas (maestro) y balance de comprobación. Prefijo cont.
// Tabla propia: cont_cuentas (codigo, nombre, tipo, activo; RLS).
// Los ASIENTOS NO SE GUARDAN: se calculan al vuelo desde los documentos que ya existen (siempre cuadran con ellos):
//   · Venta cobrada      → Debe Caja 1101 · Haber Ventas 4101        (un reverso de venta lo invierte)
//   · Cobro por recibo (abono/prepago) → Debe Caja 1101 · Haber Anticipos de clientes 2101; al cerrarse la venta, lo ya cobrado pasa de 2101 a Ventas 4101
//   · Compra inventario  → Debe Compras 5101 · Haber Caja 1101      (monto realmente pagado, todo al contado)
//   · Pago de servicios  → Debe Gastos 6101 · Haber Caja 1101
// Reusa cajCargarMovs() de caja.js. Más adelante se agregan asientos manuales y más cuentas sobre la marcha.
const CONT_MAP = { cobro: { debe: '1101', haber: '2101' }, aplic: { debe: '2101', haber: '1201' }, venta: { debe: '1101', haber: '1201' }, entrega: { debe: '1201', haber: '4101' }, compra: { debe: '5101', haber: '1101' }, gasto: { debe: '6101', haber: '1101' }, donacion: { debe: '6103', haber: '5102' } };   // donación: gasto de promoción, sin tocar Caja
const CONT_TIPOS = { activo: 'Activo', pasivo: 'Pasivo', patrimonio: 'Patrimonio', ingreso: 'Ingreso', costo: 'Costo', gasto: 'Gasto' };
const CONT_ARRANQUE = '2026-12-01'; // la contabilidad arranca este día; lo anterior no entra (la caja inicia con su asiento de apertura)
let _cont = { vista: 'bal', cuentas: [], movs: [], manuales: [], desde: '', hasta: '', q: '', ver: 'bal' };
const _contEsc = t => typeof pmEsc === 'function' ? pmEsc(t) : String(t == null ? '' : t);
const _contM = n => (typeof pmMoney === 'function' ? pmMoney(Math.round(n)) : '₡' + Math.round(n));

async function contInit(vista) {
  _cont.vista = vista || 'bal';
  const root = document.getElementById(_cont.vista === 'plan' ? 'contplan-root' : _cont.vista === 'ape' ? 'contape-root' : 'contbal-root'); if (!root) return;
  if (!pmDB.disponible()) { pmToast('Sin conexión Supabase', 'err'); return; }
  const hoy = pmHoy();
  if (!_cont.desde) { _cont.desde = hoy.slice(0, 8) + '01'; _cont.hasta = hoy; }
  root.innerHTML = '<div class="ph"><span class="ph-icon">⏳</span>Cargando…</div>';
  try {
    _cont.cuentas = (await pmDB.get('cont_cuentas')) || [];
    if (_cont.vista === 'ape') {
      _cont.manuales = (await pmDB.get('cont_asientos')) || [];
    } else if (_cont.vista === 'bal') {
      await contCargarBal();
    }
  } catch (e) { root.innerHTML = '<div class="ph">No se pudo cargar: ' + _contEsc(e.message) + '</div>'; return; }
  contRender();
}
function contRender() { if (_cont.vista === 'plan') contRenderPlan(); else if (_cont.vista === 'ape') contRenderApe(); else contRenderBal(); }
function contSet(k, v) { _cont[k] = v; contRender(); }
const _contEstilo = `<style>.ct-t{border-collapse:collapse;width:100%;font-size:12px}.ct-t th{padding:6px 8px;text-align:right;font-size:11px;border-bottom:1px solid var(--bdr);white-space:nowrap}.ct-t td{padding:5px 8px;text-align:right;border-bottom:1px solid var(--bdr)}.ct-t th.l,.ct-t td.l{text-align:left}.ct-t tr.tot td{font-weight:700;border-top:2px solid var(--bdr)}.ct-off{opacity:.45}</style>`;

// ── Asientos (puro): una línea Debe y otra Haber por movimiento ──
function contAsientos(movs, manuales) {
  const out = [];
  (manuales || []).forEach(a => { if (a.anulado) return; const m = Number(a.monto) || 0; if (m > 0) out.push({ f: a.fecha, det: a.concepto, tipo: 'manual', debe: a.debe_codigo, haber: a.haber_codigo, monto: m, id: a.id }); });
  (movs || []).forEach(m => {
    if (m.f < CONT_ARRANQUE || m.manual) return;   // los manuales entran por cont_asientos (no duplicar)
    const mp = CONT_MAP[m.rec ? 'cobro' : m.tipo]; const monto = Math.abs(Number(m.monto) || 0);
    if (!mp || !(monto > 0)) return;
    // venta positiva y compra/gasto (monto negativo) siguen el mapa; un reverso de venta (monto negativo) lo invierte
    const inv = m.tipo === 'venta' && m.monto < 0;
    // Caja (1101 efectivo) o Bancos/SINPE (1102) según cómo se cobró o pagó; sin dato → SINPE
    const cj = String(m.met || '').toLowerCase() === 'efectivo' ? '1101' : '1102';
    const dB = mp.debe === '1101' ? cj : mp.debe, hB = mp.haber === '1101' ? cj : mp.haber;
    out.push(inv ? { f: m.f, det: m.det, tipo: m.tipo, debe: '4901', haber: cj, monto } : { f: m.f, det: m.det, tipo: m.tipo, debe: dB, haber: hB, monto });
  });
  return out;
}

// ── Plan de cuentas ──
function contRenderPlan() {
  const root = document.getElementById('contplan-root'); if (!root) return;
  const usadas = new Set(Object.values(CONT_MAP).flatMap(x => [x.debe, x.haber]));
  const filas = [..._cont.cuentas].sort((a, b) => String(a.codigo).localeCompare(String(b.codigo), 'es', { numeric: true })).map(c => `<tr class="${c.activo ? '' : 'ct-off'}"><td class="l">${_contEsc(c.codigo)}</td><td class="l">${_contEsc(c.nombre)}</td><td class="l">${CONT_TIPOS[c.tipo] || c.tipo}</td><td>${c.activo ? 'Activa' : 'Inactiva'}</td>` +
    `<td>${usadas.has(c.codigo) ? '<span title="La usan los asientos automáticos" style="font-size:11px;opacity:.7">en uso</span>' : `<button class="btn btn-sm btn-out" onclick="contCuentaActivar('${c.id}')">${c.activo ? 'Desactivar' : 'Activar'}</button>`}</td></tr>`).join('');
  root.innerHTML = _contEstilo + `<div class="card"><div class="ctitle">Plan de cuentas</div><div style="overflow-x:auto"><table class="ct-t"><thead><tr><th class="l">Código</th><th class="l">Cuenta</th><th class="l">Tipo</th><th>Estado</th><th></th></tr></thead><tbody>${filas}</tbody></table></div>
    <div class="row" style="margin-top:10px"><div class="col"><label>Código</label><input type="text" id="cont-c-cod" placeholder="1201"></div><div class="col" style="flex:2"><label>Nombre de la cuenta</label><input type="text" id="cont-c-nom"></div>
    <div class="col"><label>Tipo</label><select id="cont-c-tipo">${Object.entries(CONT_TIPOS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></div></div>
    <div style="margin-top:8px"><button class="btn btn-gold" onclick="contCuentaCrear()">Crear cuenta</button></div>
    <div style="font-size:11px;opacity:.7;margin-top:8px">Las cuentas «en uso» las toman los asientos automáticos (Caja, Ventas, Compras, Pago de servicios). Las demás se podrán usar cuando se agreguen asientos manuales.</div></div>`;
}
async function contCuentaCrear() {
  const cod = document.getElementById('cont-c-cod').value.trim(), nom = document.getElementById('cont-c-nom').value.trim(), tipo = document.getElementById('cont-c-tipo').value;
  if (!cod || !nom) { pmToast('Falta código o nombre', 'err'); return; }
  if (_cont.cuentas.some(c => c.codigo === cod)) { pmToast('Ya existe una cuenta con ese código', 'err'); return; }
  try { await pmDB.insert('cont_cuentas', { codigo: cod, nombre: nom, tipo }, false); pmToast('Cuenta creada'); await contInit('plan'); }
  catch (e) { pmToast('No se guardó: ' + e.message, 'err'); }
}
async function contCuentaActivar(id) {
  const c = _cont.cuentas.find(x => String(x.id) === String(id)); if (!c) return;
  try { await pmDB.update('cont_cuentas', id, { activo: !c.activo }); await contInit('plan'); }
  catch (e) { pmToast('No se guardó: ' + e.message, 'err'); }
}

// ── Balance de comprobación y asientos ──
function contRenderBal() {
  const root = document.getElementById('contbal-root'); if (!root) return;
  const asi = contAsientos(_cont.movs, _cont.manuales).sort((a, b) => String(a.f).localeCompare(String(b.f)));
  const antes = asi.filter(a => a.f < _cont.desde), per = asi.filter(a => a.f >= _cont.desde && a.f <= _cont.hasta);
  const cod = new Set(_cont.cuentas.map(c => c.codigo)); asi.forEach(a => { cod.add(a.debe); cod.add(a.haber); });
  const nombre = c => { const x = _cont.cuentas.find(y => y.codigo === c); return x ? x.nombre : '(cuenta no creada)'; };
  const filas = [...cod].sort((a, b) => String(a).localeCompare(String(b), 'es', { numeric: true })).map(c => {
    const ini = antes.reduce((s, a) => s + (a.debe === c ? a.monto : 0) - (a.haber === c ? a.monto : 0), 0);
    const d = per.reduce((s, a) => s + (a.debe === c ? a.monto : 0), 0), h = per.reduce((s, a) => s + (a.haber === c ? a.monto : 0), 0);
    return { c, n: nombre(c), ini, d, h, fin: ini + d - h };
  });
  const t = k => filas.reduce((s, x) => s + x[k], 0);
  const sal = v => v >= 0 ? [_contM(v), ''] : ['', _contM(-v)];
  const tabs = `<div class="pills"><button class="pill ${_cont.ver === 'bal' ? 'on' : ''}" onclick="contSet('ver','bal')">⚖️ Balance de comprobación</button><button class="pill ${_cont.ver === 'asi' ? 'on' : ''}" onclick="contSet('ver','asi')">📒 Asientos</button></div>`;
  const filtros = `<div class="card"><div class="ctitle">Período</div><div class="row"><div class="col"><label>Desde</label><input type="date" value="${_cont.desde}" onchange="contSet('desde',this.value)"></div><div class="col"><label>Hasta</label><input type="date" value="${_cont.hasta}" onchange="contSet('hasta',this.value)"></div>${_cont.ver === 'asi' ? `<div class="col"><label>Buscar</label><input type="text" value="${_contEsc(_cont.q)}" placeholder="Cliente, proveedor, cuenta…" onchange="contSet('q',this.value)"></div>` : ''}</div></div>`;
  let cuerpo;
  if (_cont.ver === 'bal') {
    cuerpo = `<div class="card"><div class="ctitle">Balance de comprobación · ${_contEsc(_cont.desde)} a ${_contEsc(_cont.hasta)}</div><div style="overflow-x:auto"><table class="ct-t"><thead><tr><th class="l">Cuenta</th><th class="l">Nombre</th><th>Saldo inicial</th><th>Débitos</th><th>Créditos</th><th>Saldo final deudor</th><th>Saldo final acreedor</th></tr></thead><tbody>` +
      filas.map(x => { const [sd, sa] = sal(x.fin); return `<tr><td class="l">${_contEsc(x.c)}</td><td class="l">${_contEsc(x.n)}</td><td>${_contM(x.ini)}</td><td>${_contM(x.d)}</td><td>${_contM(x.h)}</td><td>${sd}</td><td>${sa}</td></tr>`; }).join('') +
      `<tr class="tot"><td class="l" colspan="2">Totales</td><td>${_contM(t('ini'))}</td><td>${_contM(t('d'))}</td><td>${_contM(t('h'))}</td><td>${_contM(filas.filter(x => x.fin >= 0).reduce((s, x) => s + x.fin, 0))}</td><td>${_contM(-filas.filter(x => x.fin < 0).reduce((s, x) => s + x.fin, 0))}</td></tr></tbody></table></div>
      <div style="font-size:11px;opacity:.7;margin-top:6px">${Math.abs(t('d') - t('h')) < 0.5 ? '✓ Débitos = créditos: el balance cuadra.' : '⚠ Débitos y créditos no cuadran.'} Los asientos se calculan de entregas de pedidos (venta devengada contra Cuentas por cobrar), cobros, abonos y prepagos, compras de inventario, pago de servicios y donaciones (desde el 1 dic 2026) más los asientos manuales (como la apertura de caja).</div></div>`;
  } else {
    const q = String(_cont.q || '').toLowerCase();
    const lista = per.filter(a => !q || (a.det + ' ' + a.debe + ' ' + a.haber + ' ' + nombre(a.debe) + ' ' + nombre(a.haber)).toLowerCase().includes(q));
    cuerpo = `<div class="card"><div class="ctitle">${lista.length} asientos</div><div style="overflow-x:auto"><table class="ct-t"><thead><tr><th class="l">Fecha</th><th class="l">Detalle</th><th class="l">Debe (cargo)</th><th class="l">Haber (abono)</th><th>Monto</th><th></th></tr></thead><tbody>` +
      (lista.map(a => `<tr><td class="l">${_contEsc(a.f)}</td><td class="l">${_contEsc(a.det)}${a.tipo === 'manual' ? ' <span style="font-size:10px;opacity:.6">(manual)</span>' : ''}</td><td class="l">${_contEsc(a.debe)} ${_contEsc(nombre(a.debe))}</td><td class="l">${_contEsc(a.haber)} ${_contEsc(nombre(a.haber))}</td><td>${_contM(a.monto)}</td><td>${a.tipo === 'manual' ? `<button class="btn btn-sm btn-out" onclick="contAsientoAnular('${a.id}')">Anular</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="6" style="text-align:center;opacity:.6;padding:14px">Sin asientos en el período</td></tr>') + '</tbody></table></div></div>' + contFormManual();
  }
  root.innerHTML = _contEstilo + tabs + filtros + cuerpo;
}

// ── Asientos manuales (cargo/abono entre dos cuentas del plan) ──
function contFormManual() {
  const op = _cont.cuentas.filter(c => c.activo).sort((a, b) => String(a.codigo).localeCompare(String(b.codigo), 'es', { numeric: true })).map(c => `<option value="${_contEsc(c.codigo)}">${_contEsc(c.codigo)} ${_contEsc(c.nombre)}</option>`).join('');
  return `<div class="card"><div class="ctitle">Nuevo asiento manual</div><div class="row"><div class="col"><label>Fecha</label><input type="date" id="cont-m-f" value="${pmHoy()}"></div><div class="col" style="flex:2"><label>Concepto</label><input type="text" id="cont-m-c"></div></div>
    <div class="row"><div class="col"><label>Debe (cargo)</label><select id="cont-m-d">${op}</select></div><div class="col"><label>Haber (abono)</label><select id="cont-m-h">${op}</select></div><div class="col"><label>Monto (₡)</label><input type="number" id="cont-m-m" min="0" step="1"></div></div>
    <div style="margin-top:8px"><button class="btn btn-gold" onclick="contAsientoCrear()">Registrar asiento</button></div></div>`;
}
async function contAsientoCrear() {
  const f = document.getElementById('cont-m-f').value, c = document.getElementById('cont-m-c').value.trim(), d = document.getElementById('cont-m-d').value, h = document.getElementById('cont-m-h').value, m = Number(document.getElementById('cont-m-m').value);
  if (!f || !c || !(m > 0)) { pmToast('Faltan fecha, concepto o monto', 'err'); return; }
  if (d === h) { pmToast('Debe y haber no pueden ser la misma cuenta', 'err'); return; }
  try { await pmDB.insert('cont_asientos', { fecha: f, concepto: c, debe_codigo: d, haber_codigo: h, monto: m }, false); pmToast('Asiento registrado'); await contInit('bal'); }
  catch (e) { pmToast('No se guardó: ' + e.message, 'err'); }
}
async function contAsientoAnular(id) {
  const motivo = prompt('Motivo de la anulación:'); if (!motivo) return;
  try { await pmDB.update('cont_asientos', id, { anulado: true, anulado_motivo: motivo }); pmToast('Asiento anulado'); await contInit('bal'); }
  catch (e) { pmToast('No se guardó: ' + e.message, 'err'); }
}

// ── Saldos de apertura (1 dic 2026) ──
// Cada cuenta de balance (activo/pasivo) lleva su saldo inicial; la contrapartida es 3101 Capital y aportes.
// Guardar crea asientos manuales de AJUSTE por la diferencia (no se borra nada; lo anterior sigue visible en Asientos).
const CONT_ACREEDORAS = ['1590'];   // cuentas de activo con saldo acreedor (depreciación acumulada)
function _contNormalHaber(c) { return c.tipo === 'pasivo' || CONT_ACREEDORAS.includes(c.codigo); }
function contSaldoApertura(c) {
  let s = 0;
  (_cont.manuales || []).forEach(a => {
    if (a.anulado || String(a.fecha).slice(0, 10) !== CONT_ARRANQUE || !/^Apertura/i.test(a.concepto || '')) return;
    const m = Number(a.monto) || 0;
    if (a.debe_codigo === c.codigo && a.haber_codigo === '3101') s += _contNormalHaber(c) ? -m : m;
    if (a.haber_codigo === c.codigo && a.debe_codigo === '3101') s += _contNormalHaber(c) ? m : -m;
  });
  return s;
}
function contRenderApe() {
  const root = document.getElementById('contape-root'); if (!root) return;
  const cs = _cont.cuentas.filter(c => (c.tipo === 'activo' || c.tipo === 'pasivo') && c.activo).sort((a, b) => String(a.codigo).localeCompare(String(b.codigo), 'es', { numeric: true }));
  const fila = c => `<tr><td class="l">${_contEsc(c.codigo)}</td><td class="l">${_contEsc(c.nombre)}</td><td class="l">${c.tipo === 'pasivo' ? 'Pasivo' : (_contNormalHaber(c) ? 'Activo (acreedora)' : 'Activo')}</td>
    <td><input type="number" step="1" id="ape-${_contEsc(c.codigo)}" value="${Math.round(contSaldoApertura(c))}" oninput="contApeTotales()" style="width:130px;text-align:right"></td></tr>`;
  root.innerHTML = _contEstilo + `<div class="card"><div class="ctitle">Saldos de apertura al ${_contEsc(CONT_ARRANQUE)}</div>
    <div style="font-size:12px;opacity:.8;margin-bottom:8px">Escribe con cuánto arranca cada cuenta (en positivo, como saldo normal de la cuenta). La contrapartida es <b>3101 Capital y aportes</b>: es lo que tú pusiste en PanMaestro. El inventario arranca en cero y los equipos se llevan aparte, así que lo normal es llenar solo Caja, Bancos y, si aplica, Equipo y deudas.</div>
    <div style="overflow-x:auto"><table class="ct-t"><thead><tr><th class="l">Cuenta</th><th class="l">Nombre</th><th class="l">Naturaleza</th><th>Saldo inicial (₡)</th></tr></thead><tbody>${cs.map(fila).join('')}
    <tr class="tot"><td class="l" colspan="3">Capital y aportes (3101) = activos − pasivos − depreciación acumulada</td><td id="ape-cap" style="text-align:right">—</td></tr></tbody></table></div>
    <div style="margin-top:10px"><button class="btn btn-gold" onclick="contApeGuardar()">Guardar saldos de apertura</button></div>
    <div style="font-size:11px;opacity:.7;margin-top:8px">Al guardar se crean asientos manuales de ajuste con fecha ${_contEsc(CONT_ARRANQUE)} por la diferencia contra lo que ya estaba (la apertura de caja de ₡20 000 ya cuenta). No se borra nada.</div></div>`;
  contApeTotales();
}
function _contApeLeer() {
  const out = {};
  _cont.cuentas.filter(c => (c.tipo === 'activo' || c.tipo === 'pasivo') && c.activo).forEach(c => { const el = document.getElementById('ape-' + c.codigo); if (el) out[c.codigo] = { c, v: Number(el.value) || 0 }; });
  return out;
}
function contApeTotales() {
  const d = _contApeLeer(); let cap = 0;
  Object.values(d).forEach(x => { cap += _contNormalHaber(x.c) ? -x.v : x.v; });
  // activos suman; pasivos y depreciación acumulada restan
  const el = document.getElementById('ape-cap'); if (el) el.textContent = _contM(cap);
}
async function contApeGuardar() {
  const d = _contApeLeer(); let n = 0;
  try {
    for (const x of Object.values(d)) {
      const dif = Math.round(x.v - contSaldoApertura(x.c)); if (!dif) continue;
      // Saldo normal deudor: más saldo → Debe cuenta / Haber 3101. Saldo normal acreedor: más saldo → Debe 3101 / Haber cuenta.
      const haber = _contNormalHaber(x.c);
      const aumenta = dif > 0, m = Math.abs(dif);
      const debeCuenta = haber ? !aumenta : aumenta;
      await pmDB.insert('cont_asientos', { fecha: CONT_ARRANQUE, concepto: 'Apertura · ' + x.c.codigo + ' ' + x.c.nombre + ' (ajuste de saldo inicial)', debe_codigo: debeCuenta ? x.c.codigo : '3101', haber_codigo: debeCuenta ? '3101' : x.c.codigo, monto: m }, false);
      n++;
    }
    pmToast(n ? 'Saldos de apertura guardados (' + n + ' asiento' + (n > 1 ? 's' : '') + ')' : 'No hay cambios', 'ok');
    await contInit('ape');
  } catch (e) { pmToast('No se guardó: ' + e.message, 'err'); }
}

// ── Ventas devengadas y cuentas por cobrar (etapa 3) ──
// La venta se reconoce al ENTREGAR el pedido: Debe 1201 Cuentas por cobrar / Haber 4101 Ventas. El cobro (o la venta cerrada
// como Pagado) acredita 1201. Pedidos anulados no cuentan (ni sus ventas ni los reversos de esas ventas). Si el pedido se pagó
// antes del arranque de la contabilidad no se reconoce; si se entregó antes pero se cobró después, se reconoce el día del arranque.
async function contDevengar() {
  const [peds, lins, vtas] = await Promise.all([_cajTodo('pedidos', 'created_at'), _cajTodo('pedido_lineas', 'id'), _cajTodo('ventas', 'created_at')]);
  const anul = new Set(peds.filter(p => p.anulado).map(p => p.id));
  const vAnul = new Set(vtas.filter(v => v.pedido_id && anul.has(v.pedido_id)).map(v => String(v.id).slice(0, 8)));
  _cont.movs = _cont.movs.filter(m => {
    if (m.vid && vAnul.has(String(m.vid).slice(0, 8))) return false;
    if (m.notas && /^REV-/.test(m.notas) && vAnul.has(String(m.notas).slice(4, 12))) return false;
    return true;
  });
  const linPor = {}; lins.forEach(l => { (linPor[l.pedido_id] = linPor[l.pedido_id] || []).push(l); });
  const vPor = {}; vtas.filter(v => v.pedido_id && !v.es_reverso).forEach(v => { (vPor[v.pedido_id] = vPor[v.pedido_id] || []).push(v); });
  peds.forEach(p => {
    if (p.anulado) return;
    const st = String(p.status || '').toLowerCase();
    if (!(st.includes('entregado') || st.includes('pagado'))) return;   // aún sin entregar: no es venta
    const vs = vPor[p.id] || [];
    const pago = vs.map(v => String(v.fecha_pago || '').slice(0, 10)).filter(Boolean).sort()[0];
    if (pago && pago < CONT_ARRANQUE) return;   // se cobró antes de que arrancara la contabilidad
    if (st.includes('pagado') && !vs.length) return;   // figura pagado pero no hay venta registrada: no hay cobro que cerrar la cuenta
    let monto = vs.reduce((s, v) => s + (Number(v.total) || 0), 0);
    if (!(monto > 0)) { const sub = (linPor[p.id] || []).reduce((s, l) => s + (parseFloat(l.precio_applied) || 0) * (Number(l.cantidad) || 1), 0); monto = pmTotalDesde(sub, Number(p.envio_monto) > 0 ? Number(p.envio_monto) : 0); }
    if (!(monto > 0)) return;   // donaciones y pedidos en ₡0
    const f = String(p.fecha_entrega || p.fecha || '').slice(0, 10);
    _cont.movs.push({ f: f < CONT_ARRANQUE ? CONT_ARRANQUE : f, tipo: 'entrega', det: 'Entrega ' + (p.numero_pedido || '') + ' · ' + (p.cliente_nom || ''), monto: -monto });
  });
}

// Carga todo lo que alimenta el balance (solo lectura) — también lo usa el aplicativo Throughput
async function contCargarBal() {
  if (typeof cajCargarTodo === 'function') { const r = await cajCargarTodo(); _cont.movs = r.movs.concat(r.aplic); } else _cont.movs = [];
  // Donaciones (gastos de categoría «Promoción (donación)»): la Caja las salta; aquí entran como Debe 6103 / Haber 5102
  try { const dons = (await pmDB.get('gastos', {}, 'fecha,detalle,monto&categoria=eq.' + encodeURIComponent('Promoción (donación)') + '&limit=5000')) || [];
    dons.forEach(g => _cont.movs.push({ f: String(g.fecha || '').slice(0, 10), tipo: 'donacion', det: g.detalle || 'Donación', monto: -(Number(g.monto) || 0) })); } catch (e) { console.warn('[cont] donaciones', e.message); }
  _cont.manuales = (await pmDB.get('cont_asientos')) || [];
  await contDevengar();
}
