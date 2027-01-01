// contabilidad.js — Costos/Finanzas · Contabilidad: plan de cuentas (maestro) y balance de comprobación. Prefijo cont.
// Tabla propia: cont_cuentas (codigo, nombre, tipo, activo; RLS).
// Los ASIENTOS NO SE GUARDAN: se calculan al vuelo desde los documentos que ya existen (siempre cuadran con ellos):
//   · Venta cobrada      → Debe Caja 1101 · Haber Ventas 4101        (un reverso de venta lo invierte)
//   · Cobro por recibo ANTES de entregar (prepago) → Debe Caja · Haber Anticipos de clientes 2101; al cerrarse la venta pasa de 2101 a 1201
//   · Cobro por recibo DESPUÉS de entregar (abono a una factura) → Debe Caja · Haber Cuentas por cobrar 1201 (directo)
//   · Compra inventario  → Debe Compras 5101 · Haber Caja 1101      (monto realmente pagado, todo al contado)
//   · Pago de servicios  → Debe Gastos 6101 · Haber Caja 1101
// Reusa cajCargarMovs() de caja.js. Más adelante se agregan asientos manuales y más cuentas sobre la marcha.
const CONT_MAP = { cobro: { debe: '1101', haber: '2101' }, aplic: { debe: '2101', haber: '1201' }, venta: { debe: '1101', haber: '1201' }, entrega: { debe: '1201', haber: '4101' }, compra: { debe: '5101', haber: '1101' }, gasto: { debe: '6101', haber: '1101' }, donacion: { debe: '6103', haber: '5102' } };   // donación: gasto de promoción, sin tocar Caja
const CONT_TIPOS = { activo: 'Activo', pasivo: 'Pasivo', patrimonio: 'Patrimonio', ingreso: 'Ingreso', costo: 'Costo', gasto: 'Gasto' };
const CONT_ARRANQUE = '2026-12-01'; // la contabilidad arranca este día; lo anterior no entra (la caja inicia con su asiento de apertura)
let _cont = { iva: { declara: false, tasa: 13, desde: '' }, vista: 'bal', cuentas: [], movs: [], manuales: [], desde: '', hasta: '', q: '', ver: 'bal' };
const _contEsc = t => typeof pmEsc === 'function' ? pmEsc(t) : String(t == null ? '' : t);
const _contM = n => (typeof pmMoney === 'function' ? pmMoney(Math.round(n)) : '₡' + Math.round(n));

async function contInit(vista) {
  _cont.vista = vista || 'bal';
  const root = document.getElementById(_cont.vista === 'plan' ? 'contplan-root' : _cont.vista === 'ape' ? 'contape-root' : 'contbal-root'); if (!root) return;
  if (!pmDB.disponible()) { pmToast('Sin conexión Supabase', 'err'); return; }
  const hoy = pmHoy();
  if (!_cont.desde) { _cont.desde = hoy.slice(0, 8) + '01'; _cont.hasta = hoy; }
  if (_cont.vista === 'bal' && contVigente()) { contRender(); return; }
  root.innerHTML = '<div class="ph"><span class="ph-icon">⏳</span>Cargando…</div>';
  try {
    _cont.cuentas = (await pmDB.get('cont_cuentas')) || [];
    if (_cont.vista === 'ape') {
      _cont.manuales = (await pmDB.get('cont_asientos')) || [];
      await contCargarIva();
    } else if (_cont.vista === 'bal') {
      await contCargarBal();
    }
  } catch (e) { root.innerHTML = '<div class="ph">No se pudo cargar: ' + _contEsc(e.message) + '</div>'; return; }
  contRender();
}
function contRender() { if (_cont.vista === 'plan') contRenderPlan(); else if (_cont.vista === 'ape') contRenderApe(); else contRenderBal(); }
function contPeriodo(t) { if (t === 'ant') { const y = +pmHoy().slice(0, 4) - 1; _cont.desde = y + '-01-01'; _cont.hasta = y + '-12-31'; contRender(); return; } const h = _cont.hasta || pmHoy(); _cont.desde = t === 'mes' ? h.slice(0, 8) + '01' : t === 'ytd' ? h.slice(0, 4) + '-01-01' : CONT_ARRANQUE; contRender(); }
function contSet(k, v) { _cont[k] = v; contRender(); }
// Atajo del menú: abre el Balance de comprobación directamente en una de sus vistas ('er' estado de resultados, 'bg' balance general)
function contAbrir(v) { _cont.ver = v; showTab('pg-cont-bal'); }
const _contEstilo = `<style>.ct-t{border-collapse:collapse;width:100%;font-size:12px}.ct-t th{padding:6px 8px;text-align:right;font-size:11px;border-bottom:1px solid var(--bdr);white-space:nowrap}.ct-t td{padding:5px 8px;text-align:right;border-bottom:1px solid var(--bdr)}.ct-t th.l,.ct-t td.l{text-align:left}.ct-t tr.tot td{font-weight:700;border-top:2px solid var(--bdr)}.ct-off{opacity:.45}</style>`;

// Tipo de gasto (campo «categoria» del gasto) → cuenta contable. Sin tipo, o tipo desconocido: 6101. «Retiro del propietario» NO es gasto: va a 3201 (patrimonio).
const CONT_CTA_GASTO = { 'servicios': '5106', 'servicios de fábrica': '5106', 'mercadeo y publicidad': '6104', 'comisiones y gastos financieros': '6106', 'fletes y delivery': '6107', 'mantenimiento': '6108', 'impuestos y patentes': '6109', 'otros gastos': '6110', 'retiro del propietario': '3201' };
function contCtaGasto(cat, porDefecto) { return CONT_CTA_GASTO[String(cat || '').trim().toLowerCase()] || porDefecto; }
// ── Asientos (puro): una línea Debe y otra Haber por movimiento ──
function contAsientos(movs, manuales) {
  const out = [];
  (manuales || []).forEach(a => { if (a.anulado) return; const m = Number(a.monto) || 0; if (m > 0) out.push({ f: a.fecha, det: a.concepto, tipo: 'manual', debe: a.debe_codigo, haber: a.haber_codigo, monto: m, id: a.id, cierreEj: /^Cierre del ejercicio/i.test(a.concepto || '') }); });
  (movs || []).forEach(m => {
    if (m.f < CONT_ARRANQUE || m.manual) return;   // los manuales entran por cont_asientos (no duplicar)
    if (m.tipo === 'directo') { const mt = Math.abs(Number(m.monto) || 0); if (mt > 0) out.push({ f: m.f, det: m.det, tipo: 'directo', debe: m.debe, haber: m.haber, monto: mt, moStd: m.moStd, varCod: m.varCod }); return; }   // asiento ya armado (inventarios)
    if (m.dev) { out.push({ f: m.f, det: m.det, tipo: 'devolucion', debe: m.dev, haber: String(m.met || '').toLowerCase() === 'efectivo' ? '1101' : '1102', monto: Math.abs(m.monto) }); return; }   // devolución al cliente
    // recibo posterior a la entrega (pos): baja la 1201 directo; prepago: anticipo 2101
    const mp = CONT_MAP[(m.rec && !m.pos) ? 'cobro' : m.tipo]; const monto = Math.abs(Number(m.monto) || 0);
    if (!mp || !(monto > 0)) return;
    // venta positiva y compra/gasto (monto negativo) siguen el mapa; un reverso de venta (monto negativo) lo invierte
    const inv = m.tipo === 'venta' && m.monto < 0;
    // gasto/compra con movimiento positivo = reverso (monto negativo en el documento): la plata VUELVE a Caja y se rebaja la cuenta del gasto
    const devGasto = (m.tipo === 'gasto' || m.tipo === 'compra') && m.monto > 0;
    // Caja (1101 efectivo) o Bancos/SINPE (1102) según cómo se cobró o pagó; sin dato → SINPE
    const cj = String(m.met || '').toLowerCase() === 'efectivo' ? '1101' : '1102';
    let dB = mp.debe === '1101' ? cj : mp.debe; const hB = mp.haber === '1101' ? cj : mp.haber;
    if (m.tipo === 'gasto') dB = contCtaGasto(m.cat, dB);   // tipo de gasto elegido al registrarlo → su cuenta (carga fabril, mercadeo, fletes, retiro del propietario…)
    if (devGasto) { out.push({ f: m.f, det: m.det, tipo: m.tipo, debe: hB, haber: dB, monto }); return; }
    out.push(inv ? { f: m.f, det: m.det, tipo: m.tipo, debe: '4901', haber: cj, monto } : { f: m.f, det: m.det, tipo: m.tipo, debe: dB, haber: hB, monto });
  });
  return contIvaSplit(contAnticipoMO(out));
}
// Anticipo a proveedor de mano de obra contratada (nomenclatura estándar, automático): un pago a la 2202 (cuenta por pagar, pasivo) que excede lo ya generado
// por pagar NO deja la 2202 con saldo deudor; el exceso se registra como ACTIVO en la 1202 (Debe 1202 / Haber caja·banco). Cuando las órdenes de producción
// generan más por pagar, el anticipo se aplica solo (Debe 2202 / Haber 1202). La 2202 nunca queda negativa. Puro; sin pagos adelantados no cambia nada.
const CONT_ANTICIPO_MO = '1202';
function contAnticipoMO(out) {
  const ord = out.map((a, i) => ({ a, i })).sort((x, y) => String(x.a.f).localeCompare(String(y.a.f)) || ((x.a.haber === '2202' ? 0 : 1) - (y.a.haber === '2202' ? 0 : 1)) || x.i - y.i);
  let bal = 0, ant = 0; const res = [];
  ord.forEach(({ a }) => {
    if (a.haber === '2202') {
      res.push(a); bal += a.monto;
      const x = Math.min(ant, bal);
      if (x > 0.004) { res.push({ f: a.f, tipo: 'directo', det: 'Aplicación del anticipo a proveedor de mano de obra contratada', debe: '2202', haber: CONT_ANTICIPO_MO, monto: x }); ant -= x; bal -= x; }
    } else if (a.debe === '2202' && (a.haber === '1101' || a.haber === '1102')) {
      const pagar = Math.max(0, Math.min(a.monto, bal)), exceso = a.monto - pagar;
      bal -= pagar;
      if (pagar > 0.004) res.push(Object.assign({}, a, { monto: pagar }));
      if (exceso > 0.004) { res.push(Object.assign({}, a, { debe: CONT_ANTICIPO_MO, monto: exceso, det: (a.det || '') + ' [anticipo: pagado de más a la 2202]' })); ant += exceso; }
    } else { res.push(a); if (a.debe === '2202') bal -= a.monto; }
  });
  return res;
}

// ── IVA (etapa 6) ──
// Por defecto PanMaestro NO declara IVA: no cambia ningún asiento. Si se activa (Balance de comprobación → IVA), desde la fecha elegida lo que se vende
// (entrega de pedido) ya trae el IVA incluido: se parte en Ventas (4101, neto) y IVA por pagar (2301). Un reverso/nota de crédito devuelve ambos.
// El IVA de las compras (1401 IVA crédito fiscal) se registra con un asiento manual por la factura del proveedor.
function contIvaSplit(out) {
  const c = _cont.iva || {}; if (!c.declara) return out;
  const t = Number(c.tasa) || 0; if (!(t > 0)) return out;
  const desde = c.desde || CONT_ARRANQUE, res = [];
  out.forEach(a => {
    const esVenta = a.haber === '4101', esRev = a.debe === '4901';
    if (a.tipo === 'manual' || a.f < desde || !(esVenta || esRev)) { res.push(a); return; }
    const neto = Math.round(a.monto / (1 + t / 100) * 100) / 100, iva = Math.round((a.monto - neto) * 100) / 100;
    res.push(Object.assign({}, a, { monto: neto }), Object.assign({}, a, { monto: iva, det: 'IVA · ' + a.det, haber: esVenta ? '2301' : a.haber, debe: esRev ? '2301' : a.debe }));
  });
  return res;
}
function contIvaPanel(per) {
  const c = _cont.iva || {}, deb = per.reduce((s, a) => s + (a.haber === '2301' ? a.monto : 0) - (a.debe === '2301' ? a.monto : 0), 0), cre = per.reduce((s, a) => s + (a.debe === '1401' ? a.monto : 0) - (a.haber === '1401' ? a.monto : 0), 0);
  return `<div class="card"><div class="ctitle">IVA</div><div class="row" style="align-items:flex-end"><div class="col"><label><input type="checkbox" ${c.declara ? 'checked' : ''} onchange="contIvaGuardar({declara:this.checked})"> Declaro IVA</label></div>
    <div class="col"><label>Tasa (%)</label><input type="number" min="0" step="0.5" value="${Number(c.tasa) || 13}" onchange="contIvaGuardar({tasa:this.value})"></div>
    <div class="col"><label>Desde</label><input type="date" value="${_contEsc(c.desde || '')}" onchange="contIvaGuardar({desde:this.value})"></div></div>
    <div style="font-size:11px;opacity:.75;margin-top:6px">${c.declara ? `En el período: IVA cobrado (débito fiscal) ${_contM(deb)} · IVA de compras (crédito fiscal, 1401) ${_contM(cre)} · <b>IVA a pagar ${_contM(deb - cre)}</b>.` : 'Hoy PanMaestro no declara IVA: la contabilidad no separa IVA y los precios se manejan sin IVA. Si activas esto, desde la fecha elegida lo entregado se parte en Ventas (neto) e IVA por pagar (2301).'}</div></div>`;
}
async function contIvaGuardar(cambio) {
  const c = Object.assign({ declara: false, tasa: 13, desde: '' }, _cont.iva, cambio); _cont.iva = c;
  const filas = { iva_declara: String(!!c.declara), iva_tasa: String(Number(c.tasa) || 13), iva_desde: c.desde || '' };
  try {
    const ex = (await pmDB.get('cont_config')) || [];
    for (const [clave, valor] of Object.entries(filas)) { const r = ex.find(x => x.clave === clave); if (r) await pmDB.update('cont_config', r.id, { valor }); else await pmDB.insert('cont_config', { clave, valor }, false); }
    pmToast('IVA guardado'); contRender();
  } catch (e) { pmToast('No se guardó: ' + e.message, 'err'); }
}
async function contCargarIva() {
  try { const m = {}; ((await pmDB.get('cont_config')) || []).forEach(r => { m[r.clave] = r.valor; }); _cont.iva = { declara: m.iva_declara === 'true', tasa: Number(m.iva_tasa) || 13, desde: m.iva_desde || '' }; _cont.cierre = m.cierre_hasta || ''; _cont.snaps = {}; Object.keys(m).forEach(k => { if (k.startsWith('cierre_snap_') && m[k]) { try { _cont.snaps[k.slice(12)] = JSON.parse(m[k]); } catch (e) { /* snapshot ilegible: se ignora */ } } }); }
  catch (e) { _cont.iva = { declara: false, tasa: 13, desde: '' }; }
  // Cuentas por cobrar (antigüedad): pedidos y recibos vigentes
  try { _cont.cxc = { peds: (await pmDB.pedidos.listar()) || [], recs: ((await pmDB.get('recibo')) || []).filter(r => r.estado !== 'anulado').concat(typeof dvlComoRecibos === 'function' ? await dvlComoRecibos() : []) }; } catch (e) { _cont.cxc = null; }
  // Control de facturación: pedidos que ya son venta (entregado / colocado en recepción / pagado) y no tienen factura.
  // Solo cuenta desde que arrancó la numeración (17 dic 2026): lo anterior no se toca.
  try {
    const ps = (await pmDB.get('pedidos', {}, 'id,numero_pedido,status,numero_factura,anulado,created_at,total,envio_monto')) || [];
    _cont.sinFactura = ps.filter(p => !p.anulado && !p.numero_factura && (Number(p.total) || 0) + (Number(p.envio_monto) || 0) > 0 &&   // los regalos en ₡0 no llevan factura
       String(p.created_at || '').slice(0, 10) >= '2026-12-17' && typeof pvEmiteFactura === 'function' && pvEmiteFactura(p.status)).map(p => p.numero_pedido || p.id);
  } catch (e) { _cont.sinFactura = null; }
}

// ── Estados financieros y cierre de mes (etapa 7) ──
// Estado de resultados: Ventas netas − Costo de ventas (estándar + todas las variaciones) = Utilidad bruta − Gastos = Utilidad neta.
// Balance general: Activos = Pasivos + Patrimonio (+ utilidad del ejercicio acumulada). El tipo de cuenta se toma del primer dígito del código.
const CONT_CV_ESTANDAR = ['5103', '5108'];
// cuentas de variación: se muestran en UNA línea («Variaciones») justo antes del total del costo de ventas
const CONT_CV_VARIACIONES = ['5104', '5105', '5106', '5107', '5109', '5110', '5111', '5115', '5116', '5117', '5118', '5119', '5120'];   // costo de ventas al estándar (materiales + conversión), a la cantidad real vendida
function contTipoCod(c) { return ({ 1: 'activo', 2: 'pasivo', 3: 'patrimonio', 4: 'ingreso', 5: 'costo', 6: 'gasto' })[String(c)[0]] || 'otro'; }
function contSaldoD(lista, c) { return lista.reduce((s, a) => s + (a.debe === c ? a.monto : 0) - (a.haber === c ? a.monto : 0), 0); }
// Variaciones del estado de resultados: una línea por variación (con su signo) y no las cuentas brutas de mano de obra y carga fabril
function contVariacionesER(costo) {
  const sv = c => (costo.find(x => x.c === c) || { v: 0 }).v;
  const grupos = [[['5104']], [['5107']], [['5117']], [['5118']], [['5119']], [['5120']],
    [['5105', '5115'], 'Variación de mano de obra (real − aplicada al estándar)'],
    [['5106', '5109', '5116'], 'Variación de carga fabril sin separar (real − aplicada)'],
    [['5110', '5111'], 'Nómina y beneficios en tránsito (debe quedar en 0)']];
  return grupos.map(g => ({ c: g[0].join('/'), n: g[1], v: g[0].reduce((t, c) => t + sv(c), 0) })).filter(x => Math.abs(x.v) >= 0.005);
}
function contEstados(asi, desde, hasta) {
  const per = asi.filter(a => !a.cierreEj && a.f >= desde && a.f <= hasta), acu = asi.filter(a => a.f <= hasta);   // los asientos de cierre del ejercicio no son ingresos ni gastos del período
  const cods = new Set(); asi.forEach(a => { cods.add(a.debe); cods.add(a.haber); });
  const lista = (lst, tipo, signo) => [...cods].filter(c => contTipoCod(c) === tipo).sort((a, b) => String(a).localeCompare(String(b), 'es', { numeric: true })).map(c => ({ c, v: signo * contSaldoD(lst, c) })).filter(x => Math.abs(x.v) >= 0.005);
  const suma = l => l.reduce((s, x) => s + x.v, 0);
  const ing = lista(per, 'ingreso', -1), costo = lista(per, 'costo', 1), gas = lista(per, 'gasto', 1);
  const cvStd = costo.filter(x => CONT_CV_ESTANDAR.includes(x.c)), cvVar = contVariacionesER(costo), cvOtros = costo.filter(x => !CONT_CV_ESTANDAR.includes(x.c) && !CONT_CV_VARIACIONES.includes(x.c));
  const ventas = suma(ing), cv = suma(costo), bruta = ventas - cv, gastos = suma(gas);
  const util = [...cods].filter(c => ['ingreso', 'costo', 'gasto'].includes(contTipoCod(c))).reduce((s, c) => s - contSaldoD(acu, c), 0);
  const act = lista(acu, 'activo', 1), pas = lista(acu, 'pasivo', -1), pat = lista(acu, 'patrimonio', -1);
  return { er: { ing, ventas, cvStd, cvVar, cvOtros, cvStdT: suma(cvStd), cvVarT: suma(cvVar), cv, bruta, gas, gastos, neta: bruta - gastos }, bg: { act, pas, pat, util, tA: suma(act), tP: suma(pas), tPat: suma(pat) } };
}
function contHtmlER(asi, nombre) {
  const e = contEstados(asi, _cont.desde, _cont.hasta).er, pct = v => e.ventas > 0 ? ` <span style="opacity:.55;font-size:10px">${(v / e.ventas * 100).toFixed(1)} %</span>` : '';
  const fila = (x, ind) => `<tr><td class="l" style="padding-left:${ind ? 22 : 8}px">${_contEsc(x.c)} ${_contEsc(x.n || nombre(x.c))}</td><td>${_contM(x.v)}</td></tr>`;
  const filaV = x => `<tr><td class="l" style="padding-left:22px">${_contEsc(x.c)} ${_contEsc(x.n || nombre(x.c))}</td><td>${x.v > 0 ? '+ ' : ''}${_contM(x.v)}</td></tr>`;
  const tot = (t, v, extra) => `<tr class="tot"><td class="l">${t}</td><td>${_contM(v)}<span style="white-space:nowrap">${extra || ''}</span></td></tr>`;
  const cierre = _cont.cierre || '', prox = contSiguienteMes(), listo = contFinMes(prox) < pmHoy();   // el botón nombra el mes que de verdad se cerraría
  return `<div class="card"><div class="ctitle">Estado de resultados · ${_contEsc(_cont.desde)} a ${_contEsc(_cont.hasta)}</div><div style="overflow-x:auto"><table class="ct-t"><tbody>
    <tr><td class="l" colspan="2"><b>Ingresos</b></td></tr>${e.ing.map(x => fila(x, 1)).join('')}${tot('Ventas netas', e.ventas)}
    <tr><td class="l" colspan="2"><b>Costo de ventas</b> · al estándar, con la cantidad real vendida</td></tr>${e.cvStd.map(x => fila(x, 1)).join('') || '<tr><td class="l" style="padding-left:22px;opacity:.6" colspan="2">Sin costo estándar en el período</td></tr>'}
    ${tot('Costo de ventas al estándar', e.cvStdT)}
    ${e.cvOtros.length ? '<tr><td class="l" colspan="2"><b>Otros costos</b> (compras previas al inventario, producción donada)</td></tr>' + e.cvOtros.map(x => fila(x, 1)).join('') : ''}
    <tr><td class="l" colspan="2"><b>Variaciones</b> · con su signo: + desfavorable (sube el costo), − favorable (lo baja)</td></tr>${e.cvVar.map(filaV).join('') || '<tr><td class="l" style="padding-left:22px;opacity:.6" colspan="2">Sin variaciones</td></tr>'}
    ${tot('Total variaciones', e.cvVarT)}
    ${tot('Costo de ventas total', e.cv, pct(e.cv))}${tot('Utilidad bruta', e.bruta, pct(e.bruta))}
    <tr><td class="l" colspan="2"><b>Gastos operativos</b></td></tr>${e.gas.map(x => fila(x, 1)).join('') || '<tr><td class="l" style="padding-left:22px;opacity:.6" colspan="2">Sin gastos</td></tr>'}${tot('Gastos operativos', e.gastos, pct(e.gastos))}
    ${tot('Utilidad neta', e.neta, pct(e.neta))}</tbody></table></div>
    <div style="font-size:11px;opacity:.7;margin-top:6px">Variación positiva = desfavorable (sube el costo); negativa = favorable (lo baja). La mano de obra y la carga fabril aplicadas (5115/5116) restan a las reales (5105/5106/5109): lo que queda es la variación.</div>
    <div class="row noprint" style="margin-top:10px;align-items:flex-end"><div class="col"><b>Cierre de mes:</b> ${cierre ? 'cerrado hasta ' + _contEsc(cierre) : 'ningún mes cerrado'}</div>
    <div class="col">${listo ? '<button class="btn btn-gold" onclick="contCerrarMes()">Cerrar el mes de ' + _contEsc(prox) + '</button>' : '<div style="font-size:12px;opacity:.8">' + _contEsc(prox) + ' se podrá cerrar cuando termine el mes.</div>'} ${cierre ? '<button class="btn btn-sm btn-out" onclick="contReabrirMes()">Reabrir último mes</button> <button class="btn btn-sm btn-out" onclick="contVerMargen()">📐 Margen de ' + _contEsc(cierre.slice(0, 7)) + '</button>' : ''}</div></div>
    <div class="noprint" style="font-size:11px;opacity:.7;margin-top:6px">Un mes cerrado no admite asientos manuales ni saldos de apertura con fecha dentro de él, salvo que lo reabras. Los asientos automáticos nacen de los documentos (pedidos, recibos, compras), que se anulan desde su propio módulo.</div></div>`;
}
// Presentación estándar: un saldo contrario a la naturaleza de la cuenta va entre paréntesis, sin signo menos (₡12 974 → ₡(12 974))
const _contMp = n => n < -0.5 ? '₡(' + _contM(-n).replace('₡', '') + ')' : _contM(n);
function contHtmlBG(asi, nombre) {
  const b = contEstados(asi, _cont.desde, _cont.hasta).bg, fila = x => `<tr><td class="l" style="padding-left:22px">${_contEsc(x.c)} ${_contEsc(nombre(x.c))}</td><td>${_contMp(x.v)}</td></tr>`;
  const tot = (t, v) => `<tr class="tot"><td class="l">${t}</td><td>${_contMp(v)}</td></tr>`;
  const dif = b.tA - (b.tP + b.tPat + b.util);
  return `<div class="card"><div class="ctitle">Balance general al ${_contEsc(_cont.hasta)}</div><div style="overflow-x:auto"><table class="ct-t"><tbody>
    <tr><td class="l" colspan="2"><b>Activos</b></td></tr>${b.act.map(fila).join('')}${tot('Total activos', b.tA)}
    <tr><td class="l" colspan="2"><b>Pasivos</b></td></tr>${b.pas.map(fila).join('') || '<tr><td class="l" style="padding-left:22px;opacity:.6" colspan="2">Sin deudas</td></tr>'}${tot('Total pasivos', b.tP)}
    <tr><td class="l" colspan="2"><b>Patrimonio</b></td></tr>${b.pat.map(fila).join('')}<tr><td class="l" style="padding-left:22px">Utilidad del ejercicio (acumulada)</td><td>${_contMp(b.util)}</td></tr>${tot('Total patrimonio', b.tPat + b.util)}
    ${tot('Pasivos + patrimonio', b.tP + b.tPat + b.util)}
    <tr><td class="l" style="opacity:.75">Comprobación: activos − pasivos = patrimonio</td><td style="opacity:.75">${_contMp(b.tA)} − ${_contMp(b.tP)} = ${_contMp(b.tA - b.tP)}</td></tr></tbody></table></div>
    <div style="font-size:11px;opacity:.7;margin-top:6px">${Math.abs(dif) < 0.5 ? '✓ Activos = Pasivos + Patrimonio: el balance cuadra.' : '⚠ No cuadra por ' + _contM(dif) + '.'} El inventario aparece a costo estándar (materiales; el producto terminado incluye la mano de obra y la carga fabril aplicadas) y los equipos a valor de compra menos la depreciación acumulada.</div></div>`;
}

// ── Estado de cambios en el patrimonio y Flujo de efectivo (estándar) ──
function contHtmlPat(asi, nombre) {
  const d = _cont.desde, h = _cont.hasta, ant = asi.filter(a => a.f < d), per = asi.filter(a => !a.cierreEj && a.f >= d && a.f <= h), todos = asi.filter(a => a.f <= h);
  const cap = l => -contSaldoD(l, '3101') - contSaldoD(l, '3301') - contSaldoD(l, '3302');
  const util = l => l.reduce((s, a) => { const t = contTipoCod(a.debe), u = contTipoCod(a.haber); return s + (['ingreso', 'costo', 'gasto'].includes(u) ? a.monto : 0) - (['ingreso', 'costo', 'gasto'].includes(t) ? a.monto : 0); }, 0);
  const ini = cap(ant) + util(ant) + contSaldoD(ant, '3201') * -1, aportes = -contSaldoD(per, '3101'), ut = util(per), ret = contSaldoD(per, '3201'), fin = ini + aportes + ut - ret;
  const bgFin = (() => { const b = contEstados(asi, d, h).bg; return b.tPat + b.util; })();
  const r = (t, v, b) => `<tr${b ? ' class="tot"' : ''}><td class="l">${t}</td><td>${_contMp(v)}</td></tr>`;
  return `<div class="card"><div class="ctitle">Estado de cambios en el patrimonio · ${_contEsc(d)} a ${_contEsc(h)}</div><div style="overflow-x:auto"><table class="ct-t"><tbody>
    ${r('Patrimonio al inicio del período', ini, 1)}${r('+ Aportes de capital (3101)', aportes)}${r('+ Utilidad (pérdida) del período', ut)}${r('− Retiros del propietario (3201)', -ret)}${r('Patrimonio al final del período', fin, 1)}</tbody></table></div>
    <div style="font-size:11px;opacity:.7;margin-top:6px">${Math.abs(fin - bgFin) < 0.5 ? '✓ Coincide con el patrimonio del Balance general.' : '⚠ Difiere del Balance general por ' + _contM(fin - bgFin) + '.'}</div></div>`;
}
// Flujo de efectivo (método directo): cada asiento que toca Caja (1101) o Bancos (1102) se clasifica por su contrapartida
function contHtmlFlu(asi, nombre) {
  const d = _cont.desde, h = _cont.hasta, esC = c => c === '1101' || c === '1102', ant = asi.filter(a => a.f < d), per = asi.filter(a => a.f >= d && a.f <= h);
  const sal = l => l.reduce((s, a) => s + (esC(a.debe) ? a.monto : 0) - (esC(a.haber) ? a.monto : 0), 0);
  const grupo = c => /^(15)/.test(c) ? 'Inversión' : /^(3|25)/.test(c) ? 'Financiamiento' : 'Operación';
  const g = { 'Operación': { e: {}, s: {} }, 'Inversión': { e: {}, s: {} }, 'Financiamiento': { e: {}, s: {} } };
  per.forEach(a => { if (esC(a.debe) === esC(a.haber)) return; const e = esC(a.debe), otra = e ? a.haber : a.debe, k = otra + ' ' + nombre(otra), t = g[grupo(otra)][e ? 'e' : 's']; t[k] = (t[k] || 0) + a.monto; });
  const sum = o => Object.values(o).reduce((s, v) => s + v, 0), filas = o => Object.entries(o).sort().map(([k, v]) => `<tr><td class="l" style="padding-left:22px">${_contEsc(k)}</td><td>${_contM(v)}</td></tr>`).join('');
  let neto = 0, html = '';
  Object.keys(g).forEach(k => { const e = sum(g[k].e), s = sum(g[k].s); neto += e - s; html += `<tr><td class="l" colspan="2"><b>Actividades de ${k.toLowerCase() === 'operación' ? 'operación' : k.toLowerCase()}</b></td></tr>${Object.keys(g[k].e).length ? '<tr><td class="l" style="padding-left:12px;opacity:.7" colspan="2">Entradas</td></tr>' + filas(g[k].e) : ''}${Object.keys(g[k].s).length ? '<tr><td class="l" style="padding-left:12px;opacity:.7" colspan="2">Salidas</td></tr>' + filas(g[k].s).replace(/<td>/g, '<td>(').replace(/<\/td><\/tr>/g, ')</td></tr>') : ''}<tr class="tot"><td class="l">Flujo neto de ${k.toLowerCase()}</td><td>${_contMp(e - s)}</td></tr>`; });
  const ini = sal(ant), fin = ini + neto, bal = sal(asi.filter(a => a.f <= h));
  return `<div class="card"><div class="ctitle">Flujo de efectivo · ${_contEsc(d)} a ${_contEsc(h)}</div><div style="overflow-x:auto"><table class="ct-t"><tbody>${html}
    <tr class="tot"><td class="l">Variación neta del efectivo</td><td>${_contMp(neto)}</td></tr><tr><td class="l">Efectivo al inicio (1101 + 1102)</td><td>${_contMp(ini)}</td></tr><tr class="tot"><td class="l">Efectivo al final</td><td>${_contMp(fin)}</td></tr></tbody></table></div>
    <div style="font-size:11px;opacity:.7;margin-top:6px">${Math.abs(fin - bal) < 0.5 ? '✓ Coincide con Caja + Bancos del Balance general.' : '⚠ Difiere del Balance general por ' + _contM(fin - bal) + '.'}</div></div>`;
}
async function contCfgSet(clave, valor) {
  const ex = (await pmDB.get('cont_config')) || [], r = ex.find(x => x.clave === clave);
  if (r) await pmDB.update('cont_config', r.id, { valor }); else await pmDB.insert('cont_config', { clave, valor }, false);
}
function contFinMes(ym) { const y = +ym.slice(0, 4), m = +ym.slice(5, 7); return ym + '-' + String(new Date(y, m, 0).getDate()).padStart(2, '0'); }
// ── Cierre de mes ──
// Al cerrar: (1) se verifica la contabilidad (chequeos de conciliación), (2) se guarda una foto del mes (saldos acumulados, movimiento, resultados) en cont_config
// «cierre_snap_AAAA-MM», (3) se congela (cierre_hasta: no admite asientos manuales ni apertura con fecha en él). Las cuentas NO se ponen en cero: todo lo acumulado
// del ejercicio sigue a la vista (mes, año a la fecha, acumulado). Un error de un mes cerrado se corrige con un asiento del mes abierto que explique a qué mes pertenece.
const CONT_REAL = c => ['1', '2', '3'].includes(String(c)[0]);
function contSaldosA(asi, hasta, sinCierre) { const s = {}; asi.forEach(a => { if (a.f > hasta || (sinCierre && a.cierreEj)) return; s[a.debe] = (s[a.debe] || 0) + a.monto; s[a.haber] = (s[a.haber] || 0) - a.monto; }); Object.keys(s).forEach(k => { s[k] = Math.round(s[k] * 100) / 100; if (Math.abs(s[k]) < 0.005) delete s[k]; }); return s; }
function contSiguienteMes() { const u = _cont.cierre; if (!u) return CONT_ARRANQUE.slice(0, 7); const y = +u.slice(0, 4), m = +u.slice(5, 7); return m === 12 ? (y + 1) + '-01' : y + '-' + String(m + 1).padStart(2, '0'); }
// Chequeos de conciliación al cierre. crit = impide cerrar.
function contChequeos(asi, ym) {
  const fin = contFinMes(ym), s = contSaldosA(asi, fin), v = k => s[k] || 0, res = [];
  const dif = Object.values(s).reduce((t, x) => t + x, 0);
  const cuentas = _cont.cuentas || [], nat = c => { const x = cuentas.find(y => y.codigo === c); return x && (x.tipo === 'pasivo' || CONT_ACREEDORAS.includes(c)) ? -1 : 1; };
  res.push({ t: 'Débitos = créditos', ok: Math.abs(dif) < 0.5, crit: true, det: Math.abs(dif) < 0.5 ? '' : 'Diferencia ' + _contM(dif) });
  const E = contEstados(asi.filter(a => a.f <= fin), CONT_ARRANQUE, fin).bg, d2 = E.tA - (E.tP + E.tPat + E.util);
  res.push({ t: 'Activos = Pasivos + Patrimonio', ok: Math.abs(d2) < 0.5, crit: true, det: Math.abs(d2) < 0.5 ? '' : 'No cuadra por ' + _contM(d2) });
  ['1101', '1102', '1301', '1302', '1303', '1201'].forEach(k => { if (v(k) < -0.5) res.push({ t: 'Saldo contrario a su naturaleza en ' + k + ' ' + (cuentas.find(y => y.codigo === k) || {}).nombre, ok: false, crit: false, det: _contM(v(k)) }); });
  ['2101', '2201', '2202', '2210'].forEach(k => { if (v(k) > 0.5) res.push({ t: 'Pasivo con saldo deudor en ' + k + ' ' + ((cuentas.find(y => y.codigo === k) || {}).nombre || ''), ok: false, crit: false, det: _contM(v(k)) + ' (debería ser anticipo en un activo)' }); });
  if (typeof _cont.invFis === 'function') {
    const fis = _cont.invFis(fin), c = v('1301'), dif = c - fis;
    res.push({ t: 'Materia prima: existencias al estándar = cuenta 1301', ok: Math.abs(dif) < 1, crit: false, det: Math.abs(dif) < 1 ? 'Coinciden (' + _contM(c) + ')' : 'Contabilidad ' + _contM(c) + ' · existencias ' + _contM(fis) + ' · diferencia ' + _contM(dif) + ' (si el mes cruza de trimestre, es el efecto del cambio de estándar; si no, hay un movimiento mal registrado)' });
  }
  const trans = v('5110') + v('5111');
  res.push({ t: 'Nómina y beneficios en tránsito (5110/5111) en cero', ok: Math.abs(trans) < 0.5, crit: false, det: Math.abs(trans) < 0.5 ? '' : _contM(trans) + ' sin distribuir' });
  // conciliación de costos: la conversión aplicada a producción (5115/5116) contra la real (5105/5106/5109) deja variaciones; deben estar registradas (5118/5119) o explicadas
  const aplic = -(v('5115') + v('5116')), real = v('5105') + v('5106') + v('5109') + v('5110') + v('5111'), vr = v('5118') + v('5119');
  res.push({ t: 'Conversión: real − aplicada al estándar', ok: true, crit: false, det: 'Real ' + _contM(real) + ' · aplicada ' + _contM(aplic) + ' · diferencia ' + _contM(real - aplic) + (Math.abs(vr) > 0.5 ? ' (variaciones de carga fabril: ' + _contM(vr) + ')' : '') });
  if (Array.isArray(_cont.sinFactura)) res.push({ t: 'Ventas con factura emitida', ok: !_cont.sinFactura.length, crit: false, det: _cont.sinFactura.length ? _cont.sinFactura.length + ' pedido(s) vendido(s) sin factura: ' + _cont.sinFactura.slice(0, 5).join(', ') + (_cont.sinFactura.length > 5 ? '…' : '') : '' });
  const pm = asi.filter(a => a.f > fin).length; if (pm) res.push({ t: 'Hay asientos posteriores al mes (se ignoran en este cierre)', ok: true, crit: false, det: pm + ' asientos' });
  return res;
}
function contVerMargen() { const ym = String(_cont.cierre || '').slice(0, 7); showTab('pg-margen-mes'); if (ym) mmInit(ym); }
async function contCerrarMes() {
  const ym = contSiguienteMes(), fin = contFinMes(ym);
  if (fin >= pmHoy()) { pmToast('El mes ' + ym + ' aún no termina: se cierra a partir del día siguiente a su último día', 'err'); return; }
  const asi = contAsientos(_cont.movs, _cont.manuales).sort((a, b) => String(a.f).localeCompare(String(b.f)));
  const ch = contChequeos(asi, ym), fallas = ch.filter(x => !x.ok), crit = fallas.filter(x => x.crit);
  const lista = ch.map(x => (x.ok ? '✓ ' : x.crit ? '✗ ' : '⚠ ') + x.t + (x.det ? ' — ' + x.det : '')).join('\n');
  if (crit.length) { alert('No se puede cerrar ' + ym + ': hay chequeos críticos sin cumplir.\n\n' + lista); return; }
  if (!confirm('Cerrar el mes ' + ym + '\n\n' + lista + '\n\nSe guarda la foto del mes y se congela: ya no admite asientos manuales con fecha hasta el ' + fin + '. Un error posterior se corrige con un asiento del mes abierto. ¿Cerrar?')) return;
  const e = contEstados(asi, ym + '-01', fin), eAcum = contEstados(asi, CONT_ARRANQUE, fin);
  const snap = { ym, fin, ts: new Date().toISOString(), saldos: contSaldosA(asi, fin), ventas: Math.round(e.er.ventas), cv: Math.round(e.er.cv), gastos: Math.round(e.er.gastos), neta: Math.round(e.er.neta), netaAcum: Math.round(eAcum.er.neta), activos: Math.round(e.bg.tA), pasivos: Math.round(e.bg.tP), patrimonio: Math.round(e.bg.tPat + e.bg.util), chequeos: ch.map(x => ({ t: x.t, ok: x.ok, det: x.det })) };
  try { await contCfgSet('cierre_snap_' + ym, JSON.stringify(snap)); await contCfgSet('cierre_hasta', fin); _cont.cierre = fin; (_cont.snaps = _cont.snaps || {})[ym] = snap; pmToast('Mes ' + ym + ' cerrado y guardado'); contRender(); contVerMargen(); } catch (er) { pmToast('No se guardó: ' + er.message, 'err'); }
}
// ── Cierre anual del ejercicio (estándar) ──
// Al terminar el año: cada cuenta de ingreso, costo y gasto se lleva a cero contra 3302 «Utilidad del período», y 3302 pasa a 3301 «Utilidades acumuladas».
// Son asientos con fecha 31 dic y concepto «Cierre del ejercicio AAAA …»; no cuentan como ingreso ni gasto en ningún reporte del período.
// Solo se cierra un año cuyos 12 meses ya están cerrados. Se puede anular (con motivo) y volver a hacer.
function contCierreEjPlan(asi, anio) {
  const desde = anio + '-01-01' > CONT_ARRANQUE ? anio + '-01-01' : CONT_ARRANQUE, hasta = anio + '-12-31', per = asi.filter(a => !a.cierreEj && a.f >= desde && a.f <= hasta);
  const cods = [...new Set(per.flatMap(a => [a.debe, a.haber]))].filter(c => ['ingreso', 'costo', 'gasto'].includes(contTipoCod(c))).sort((a, b) => String(a).localeCompare(String(b), 'es', { numeric: true }));
  const lin = [], R = n => Math.round(n * 100) / 100; let neta = 0;
  cods.forEach(c => { const sd = R(contSaldoD(per, c)); if (Math.abs(sd) < 0.5) return; neta -= sd; lin.push(sd > 0 ? { debe: '3302', haber: c, monto: sd } : { debe: c, haber: '3302', monto: -sd }); });
  neta = R(neta);
  if (Math.abs(neta) >= 0.5) lin.push(neta > 0 ? { debe: '3302', haber: '3301', monto: neta } : { debe: '3301', haber: '3302', monto: -neta });
  return { lin, neta };
}
function contCierreEjVigente(anio) { return (_cont.manuales || []).some(a => !a.anulado && String(a.concepto || '').startsWith('Cierre del ejercicio ' + anio)); }
async function contCerrarEjercicio(anio) {
  if (!_cont.cierre || _cont.cierre < anio + '-12-31') { pmToast('Primero cierra los 12 meses de ' + anio + ' (Cierres de mes)', 'err', 6000); return; }
  if (contCierreEjVigente(anio)) { pmToast('El ejercicio ' + anio + ' ya está cerrado', 'err'); return; }
  const asi = contAsientos(_cont.movs, _cont.manuales), pl = contCierreEjPlan(asi, anio);
  if (!pl.lin.length) { pmToast('No hay ingresos, costos ni gastos que cerrar en ' + anio, 'err'); return; }
  if (!confirm('Cerrar el ejercicio ' + anio + '\n\nIngresos, costos y gastos de ' + anio + ' quedan en cero contra 3302, y la ' + (pl.neta >= 0 ? 'utilidad' : 'pérdida') + ' de ' + _contM(Math.abs(pl.neta)) + ' pasa a 3301 Utilidades acumuladas.\n' + pl.lin.length + ' asientos con fecha ' + anio + '-12-31. Se puede anular con motivo.')) return;
  try {
    await pmDB.insert('cont_asientos', pl.lin.map((x, i) => ({ fecha: anio + '-12-31', concepto: 'Cierre del ejercicio ' + anio + ' · ' + ((x.debe === '3302' && x.haber === '3301') || (x.debe === '3301' && x.haber === '3302') ? 'resultado a utilidades acumuladas' : 'cuenta ' + (x.debe === '3302' ? x.haber : x.debe)), debe_codigo: x.debe, haber_codigo: x.haber, monto: x.monto })), false);
    pmToast('Ejercicio ' + anio + ' cerrado ✓'); await contInit('bal');
  } catch (e) { pmToast('No se cerró el ejercicio: ' + e.message, 'err'); }
}
async function contAnularEjercicio(anio) {
  const filas = (_cont.manuales || []).filter(a => !a.anulado && String(a.concepto || '').startsWith('Cierre del ejercicio ' + anio));
  if (!filas.length) return;
  const m = (prompt('Anular el cierre del ejercicio ' + anio + ' (' + filas.length + ' asientos). Motivo (obligatorio):') || '').trim();
  if (!m) { pmToast('Hace falta el motivo', 'err'); return; }
  try { for (const a of filas) await pmDB.update('cont_asientos', a.id, { anulado: true, anulado_motivo: m }); pmToast('Cierre del ejercicio ' + anio + ' anulado'); await contInit('bal'); }
  catch (e) { pmToast('No se anuló: ' + e.message, 'err'); }
}
async function contReabrirMes() {
  if (!_cont.cierre) return;
  const ym0 = _cont.cierre.slice(0, 7), y = +ym0.slice(0, 4), m = +ym0.slice(5, 7), pm = m === 1 ? (y - 1) + '-12' : y + '-' + String(m - 1).padStart(2, '0'), nuevo = contFinMes(pm) >= CONT_ARRANQUE ? contFinMes(pm) : '';
  if (!confirm('¿Reabrir el mes ' + ym0 + '? Se descarta su foto de cierre y se vuelve a guardar al cerrarlo de nuevo.')) return;
  try { await contCfgSet('cierre_hasta', nuevo); await contCfgSet('cierre_snap_' + ym0, ''); _cont.cierre = nuevo; if (_cont.snaps) delete _cont.snaps[ym0]; pmToast('Mes reabierto'); contRender(); } catch (er) { pmToast('No se guardó: ' + er.message, 'err'); }
}
// Pantalla «Cierres de mes»: estado de cada mes cerrado, su foto y control de integridad (¿cambió algo del mes después de cerrarlo?)
// Antigüedad de cuentas por cobrar: pedidos entregados y no pagados (entregado por pagar, colocado en recepción), neto de abonos, por días desde la entrega.
function contHtmlCxc(asi, nombre) {
  const d = _cont.cxc; if (!d) return '<div class="card"><div class="ctitle">Cuentas por cobrar</div><div style="font-size:12px;opacity:.75">No pude leer los pedidos (sin conexión). Reintenta al volver la conexión.</div></div>';
  const corte = _cont.hasta || pmHoy(), ms = x => new Date(String(x).slice(0, 10) + 'T00:00:00').getTime();
  const abonos = {}; d.recs.forEach(r => { if (r.pedido_id && String(r.fecha || r.created_at || '').slice(0, 10) <= corte) abonos[r.pedido_id] = (abonos[r.pedido_id] || 0) + (parseFloat(r.monto) || 0); });
  const TR = [['Al día (0–30)', 0, 30], ['31–60', 31, 60], ['61–90', 61, 90], ['Más de 90', 91, 1e9]];
  const lista = d.peds.filter(p => { const st = String(p.status || '').toLowerCase(); return !p.anulado && pmEstaEntregado(st) && !st.includes('pagado'); })
    .map(p => { const f = String(p.fecha_entrega || p.fecha || p.created_at || '').slice(0, 10), dias = Math.max(0, Math.floor((ms(corte) - ms(f)) / 864e5)), saldo = (parseFloat(p.total) || 0) - (abonos[p.id] || 0); return { p, f, dias, saldo, t: TR.findIndex(x => dias >= x[1] && dias <= x[2]) }; })
    .filter(x => x.saldo > 0.5 && x.f && x.f <= corte);
  const porCli = {}; lista.forEach(x => { const c = x.p.cliente_nom || '(sin cliente)'; const o = porCli[c] = porCli[c] || { n: 0, t: [0, 0, 0, 0], tot: 0 }; o.n++; o.t[x.t] += x.saldo; o.tot += x.saldo; });
  const tTr = TR.map((_, i) => lista.filter(x => x.t === i).reduce((s, x) => s + x.saldo, 0)), total = tTr.reduce((s, v) => s + v, 0);
  const cta = contSaldosA(asi, corte)['1201'] || 0, dif = cta - total;
  const filas = Object.entries(porCli).sort((a, b) => b[1].tot - a[1].tot).map(([c, o]) => `<tr><td class="l">${_contEsc(c)}</td><td>${o.n}</td>${o.t.map(v => `<td>${v ? _contM(v) : ''}</td>`).join('')}<td><b>${_contM(o.tot)}</b></td></tr>`).join('');
  const det = lista.sort((a, b) => b.dias - a.dias).map(x => `<tr><td class="l">${_contEsc(x.p.numero_pedido || '')}</td><td class="l">${_contEsc(x.p.cliente_nom || '')}</td><td class="l">${_contEsc(x.p.numero_factura || '—')}</td><td class="l">${_contEsc(x.f)}</td><td>${x.dias}</td><td>${_contM(x.saldo)}</td></tr>`).join('');
  return `<div class="card"><div class="ctitle">Antigüedad de cuentas por cobrar · al ${_contEsc(corte)}</div><div style="overflow-x:auto"><table class="ct-t"><thead><tr><th class="l">Cliente</th><th>Pedidos</th>${TR.map(x => `<th>${x[0]}</th>`).join('')}<th>Total</th></tr></thead><tbody>${filas || '<tr><td class="l" colspan="7">Sin saldos por cobrar</td></tr>'}<tr class="tot"><td class="l">Total</td><td>${lista.length}</td>${tTr.map(v => `<td>${_contM(v)}</td>`).join('')}<td>${_contM(total)}</td></tr></tbody></table></div>
    <div style="font-size:11px;opacity:.75;margin-top:6px">Días contados desde la entrega, neto de abonos. Incluye «Entregado por pagar» y «Colocado en recepción». ${Math.abs(dif) < 0.5 ? '✓ Coincide con la cuenta 1201 Cuentas por cobrar (' + _contM(cta) + ').' : '⚠ La cuenta 1201 marca ' + _contM(cta) + ' y el detalle suma ' + _contM(total) + ' (diferencia ' + _contM(dif) + '): revisa pedidos entregados antes del arranque contable o notas de crédito.'}</div></div>
    <div class="card"><div class="ctitle">Detalle por pedido</div><div style="overflow-x:auto"><table class="ct-t"><thead><tr><th class="l">Pedido</th><th class="l">Cliente</th><th class="l">Factura</th><th class="l">Entrega</th><th>Días</th><th>Saldo</th></tr></thead><tbody>${det || '<tr><td class="l" colspan="6">—</td></tr>'}</tbody></table></div></div>`;
}
function contHtmlCie(asi, nombre) {
  const sn = _cont.snaps || {}, meses = Object.keys(sn).sort(), prox = contSiguienteMes();
  const filas = meses.map(ym => {
    const s = sn[ym], dif = h => [...new Set([...Object.keys(h), ...Object.keys(s.saldos)])].filter(k => Math.abs((h[k] || 0) - (s.saldos[k] || 0)) >= 0.5), hoy = contSaldosA(asi, s.fin), hoyS = contSaldosA(asi, s.fin, true), cambios = dif(hoy).length && dif(hoyS).length ? dif(hoyS) : [];   // el cierre anual del ejercicio no cuenta como cambio de un mes ya cerrado
    const est = cambios.length ? `<span style="color:var(--red)">⚠ cambió: ${cambios.map(k => _contEsc(k) + ' (' + _contM((hoy[k] || 0) - (s.saldos[k] || 0)) + ')').join(', ')}</span>` : '<span style="color:var(--green,#2a7)">✓ intacto</span>';
    return `<tr><td class="l">${_contEsc(ym)}</td><td>${_contM(s.ventas)}</td><td>${_contM(s.neta)}</td><td>${_contM(s.netaAcum)}</td><td>${_contM(s.activos)}</td><td>${_contM(s.patrimonio)}</td><td class="l">${est}</td></tr>`;
  }).join('');
  const ch = contChequeos(asi, prox), puede = contFinMes(prox) < pmHoy();
  // Cierre anual del ejercicio: años con los 12 meses ya cerrados
  const anios = []; for (let y = +CONT_ARRANQUE.slice(0, 4); y <= +pmHoy().slice(0, 4); y++) anios.push(y);
  const filasEj = anios.map(y => { const hecho = contCierreEjVigente(y), listo = !!_cont.cierre && _cont.cierre >= y + '-12-31', pl = listo && !hecho ? contCierreEjPlan(asi, y) : null;
    return `<tr><td class="l">${y}</td><td class="l">${hecho ? '✓ cerrado' : listo ? 'listo para cerrar' : 'faltan meses por cerrar'}</td><td>${pl ? _contM(pl.neta) : ''}</td><td>${hecho ? `<button class="btn btn-sm btn-out" onclick="contAnularEjercicio(${y})">Anular cierre</button>` : listo ? `<button class="btn btn-sm btn-gold" onclick="contCerrarEjercicio(${y})">Cerrar ejercicio ${y}</button>` : ''}</td></tr>`; }).join('');
  const cardEj = `<div class="card"><div class="ctitle">Cierre anual del ejercicio</div><div style="overflow-x:auto"><table class="ct-t"><thead><tr><th class="l">Año</th><th class="l">Estado</th><th>Resultado del año</th><th></th></tr></thead><tbody>${filasEj}</tbody></table></div><div style="font-size:11px;opacity:.7;margin-top:6px">Lleva los ingresos, costos y gastos del año a cero contra 3302 y el resultado a 3301 Utilidades acumuladas. Requiere los 12 meses cerrados. Estos asientos no cuentan como ingreso o gasto en ningún reporte.</div></div>`;
  return `<div class="card"><div class="ctitle">Cierres de mes</div><div style="overflow-x:auto"><table class="ct-t"><thead><tr><th class="l">Mes</th><th>Ventas</th><th>Utilidad del mes</th><th>Utilidad acumulada</th><th>Activos</th><th>Patrimonio</th><th class="l">Integridad</th></tr></thead><tbody>${filas || '<tr><td class="l" colspan="7" style="opacity:.6">Ningún mes cerrado todavía</td></tr>'}</tbody></table></div>
    <div style="font-size:11px;opacity:.7;margin-top:6px">Si un mes cerrado «cambió», alguien modificó o anuló un documento de ese mes. No se reescribe el pasado: se registra un asiento de ajuste en el mes abierto, con la explicación de a qué mes pertenece.</div></div>
    <div class="card"><div class="ctitle">Próximo cierre: ${_contEsc(prox)}</div><div style="font-size:12px;line-height:1.7">${ch.map(x => (x.ok ? '✓ ' : x.crit ? '✗ ' : '⚠ ') + _contEsc(x.t) + (x.det ? ' — <span style="opacity:.75">' + _contEsc(x.det) + '</span>' : '')).join('<br>')}</div>
    <div class="row" style="margin-top:10px"><div class="col"><button class="btn btn-gold" ${puede ? '' : 'disabled'} onclick="contCerrarMes()">Cerrar ${_contEsc(prox)}</button> ${_cont.cierre ? '<button class="btn btn-sm btn-out" onclick="contReabrirMes()">Reabrir último mes</button> <button class="btn btn-sm btn-out" onclick="contVerMargen()">📐 Margen de ' + _contEsc(cierre.slice(0, 7)) + '</button>' : ''}</div></div>${puede ? '' : '<div style="font-size:11px;opacity:.7;margin-top:6px">Ese mes aún no termina.</div>'}</div>` + cardEj;
}
// Devuelve la fecha de cierre si la fecha dada cae en un mes cerrado (lee la configuración, por si la pantalla de Contabilidad aún no se abrió); si no, ''
async function contMesCerrado(f) { try { const x = ((await pmDB.get('cont_config')) || []).find(y => y.clave === 'cierre_hasta'), cie = x && x.valor || ''; return cie && String(f).slice(0, 10) <= cie ? cie : ''; } catch (e) { return ''; } }
const _contCerrado = f => !!_cont.cierre && String(f) <= _cont.cierre;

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
  const tabs = `<div class="pills"><button class="pill ${_cont.ver === 'bal' ? 'on' : ''}" onclick="contSet('ver','bal')">⚖️ Balance de comprobación</button><button class="pill ${_cont.ver === 'asi' ? 'on' : ''}" onclick="contSet('ver','asi')">📒 Asientos</button><button class="pill ${_cont.ver === 'aux' ? 'on' : ''}" onclick="contSet('ver','aux')">📑 Auxiliar por cuenta</button><button class="pill ${_cont.ver === 'er' ? 'on' : ''}" onclick="contSet('ver','er')">📈 Estado de resultados</button><button class="pill ${_cont.ver === 'bg' ? 'on' : ''}" onclick="contSet('ver','bg')">🏦 Balance general</button><button class="pill ${_cont.ver === 'pat' ? 'on' : ''}" onclick="contSet('ver','pat')">📊 Cambios en el patrimonio</button><button class="pill ${_cont.ver === 'flu' ? 'on' : ''}" onclick="contSet('ver','flu')">💵 Flujo de efectivo</button><button class="pill ${_cont.ver === 'cie' ? 'on' : ''}" onclick="contSet('ver','cie')">🔒 Cierres de mes</button><button class="pill ${_cont.ver === 'cxc' ? 'on' : ''}" onclick="contSet('ver','cxc')">🧾 Cuentas por cobrar</button><button class="pill ${_cont.ver === 'raz' ? 'on' : ''}" onclick="contSet('ver','raz')">📐 Razones e índices</button></div>`;
  const hora = _cont.calc ? new Date(_cont.calc.t0).toLocaleTimeString('es-CR', { hour: '2-digit', minute: '2-digit' }) : '';
  const filtros = `<div class="noprint" style="display:flex;gap:10px;align-items:center;justify-content:flex-end;margin-bottom:8px;font-size:12px"><span>Datos leídos a las <b>${hora}</b></span><button class="btn btn-sm btn-out" onclick="contActualizar()">🔄 Actualizar</button></div><div class="card"><div class="ctitle">Período</div><div class="row"><div class="col"><label>Desde</label><input type="date" value="${_cont.desde}" onchange="contSet('desde',this.value)"></div><div class="col"><label>Hasta</label><input type="date" value="${_cont.hasta}" onchange="contSet('hasta',this.value)"></div><div class="col"><label>Período rápido</label><div><button class="btn btn-sm btn-out" onclick="contPeriodo('mes')">Mes</button> <button class="btn btn-sm btn-out" onclick="contPeriodo('ytd')">Año a la fecha</button> <button class="btn btn-sm btn-out" onclick="contPeriodo('todo')">Acumulado</button> <button class="btn btn-sm btn-out" onclick="contPeriodo('ant')">Año anterior</button></div></div>${_cont.ver === 'asi' ? `<div class="col"><label>Buscar</label><input type="text" value="${_contEsc(_cont.q)}" placeholder="Cliente, proveedor, cuenta…" onchange="contSet('q',this.value)"></div>` : ''}</div></div>`;
  let cuerpo;
  if (_cont.ver === 'er') cuerpo = contHtmlER(asi, nombre); else if (_cont.ver === 'bg') cuerpo = contHtmlBG(asi, nombre);
  else if (_cont.ver === 'aux') cuerpo = contHtmlAux(asi, nombre);
  else if (_cont.ver === 'cie') cuerpo = contHtmlCie(asi, nombre);
  else if (_cont.ver === 'cxc') cuerpo = contHtmlCxc(asi, nombre);
  else if (_cont.ver === 'pat') cuerpo = contHtmlPat(asi, nombre);
  else if (_cont.ver === 'flu') cuerpo = contHtmlFlu(asi, nombre);
  else if (_cont.ver === 'raz') cuerpo = contHtmlRazones(asi, nombre);
  else if (_cont.ver === 'bal') {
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
  // Los estados y el análisis se muestran en pantalla; imprimir es un botón opcional
  if (['bal', 'er', 'bg', 'pat', 'flu', 'raz'].includes(_cont.ver)) cuerpo = `<div id="cont-print">${cuerpo}</div><div style="margin:8px 0"><button class="btn btn-out" onclick="contImprimir()">🖨️ Imprimir</button></div>`;
  root.innerHTML = _contEstilo + tabs + filtros + (_cont.ver === 'raz' ? '' : contIvaPanel(per)) + cuerpo;
}

// ── Auxiliar por cuenta (mayor auxiliar): cada asiento que toca una cuenta en un mes o rango, con saldo corrido ──
// Usa los mismos asientos del Balance de comprobación (ventas, compras, inventarios, manuales…), así que siempre cuadra con él.
const CONT_NAT_ACREEDORA = ['pasivo', 'patrimonio', 'ingreso'];
function contAuxMes(ym) { if (!/^\d{4}-\d{2}$/.test(ym || '')) return; _cont.desde = ym + '-01'; _cont.hasta = contFinMes(ym); contRender(); }
// Puro: { ini, filas:[{f,det,tipo,contra,debe,haber,saldo}], d, h, fin } para una cuenta y período. Saldo en la naturaleza de la cuenta (deudora o acreedora).
function contAuxCalcular(asi, cta, acreedora, desde, hasta) {
  const toca = a => a.debe === cta || a.haber === cta;
  const sg = x => acreedora ? -x : x;
  const ini = sg(asi.filter(a => a.f < desde && toca(a)).reduce((s, a) => s + (a.debe === cta ? a.monto : 0) - (a.haber === cta ? a.monto : 0), 0));
  let saldo = ini, d = 0, h = 0;
  const filas = asi.filter(a => a.f >= desde && a.f <= hasta && toca(a)).map(a => {
    const esD = a.debe === cta, m = a.monto;
    if (esD) d += m; else h += m;
    saldo += sg(esD ? m : -m);
    return { f: a.f, det: a.det, tipo: a.tipo, contra: esD ? a.haber : a.debe, debe: esD ? m : 0, haber: esD ? 0 : m, saldo };
  });
  return { ini, filas, d, h, fin: saldo };
}
function contHtmlAux(asi, nombre) {
  const cods = new Set(_cont.cuentas.map(c => c.codigo)); asi.forEach(a => { cods.add(a.debe); cods.add(a.haber); });
  const lista = [...cods].sort((a, b) => String(a).localeCompare(String(b), 'es', { numeric: true }));
  const cta = _cont.auxCta || '';
  const opts = '<option value="">— elige una cuenta —</option>' + lista.map(c => `<option value="${_contEsc(c)}" ${c === cta ? 'selected' : ''}>${_contEsc(c)} ${_contEsc(nombre(c))}</option>`).join('');
  const mesVal = (_cont.desde && _cont.hasta === contFinMes(_cont.desde.slice(0, 7)) && _cont.desde.endsWith('-01')) ? _cont.desde.slice(0, 7) : '';
  const head = `<div class="card"><div class="ctitle">Auxiliar por cuenta</div><div class="row"><div class="col" style="flex:2"><label>Cuenta</label><select onchange="contSet('auxCta',this.value)">${opts}</select></div><div class="col"><label>Mes</label><input type="month" value="${mesVal}" onchange="contAuxMes(this.value)"></div></div><div style="font-size:11px;opacity:.7;margin-top:6px">Elige la cuenta y el mes; también puedes usar «Desde / Hasta» de arriba para otro rango.</div></div>`;
  if (!cta) return head + '<div class="card" style="opacity:.7">Elige una cuenta para ver cada asiento que la mueve.</div>';
  const c = _cont.cuentas.find(x => x.codigo === cta);
  const tipo = c ? c.tipo : contTipoCod(cta);
  const acre = CONT_NAT_ACREEDORA.includes(tipo) || CONT_ACREEDORAS.includes(cta);
  const r = contAuxCalcular(asi, cta, acre, _cont.desde, _cont.hasta);
  const nat = acre ? 'acreedora' : 'deudora';
  const filas = r.filas.map(x => `<tr><td class="l">${_contEsc(x.f)}</td><td class="l">${_contEsc(x.det)}${x.tipo === 'manual' ? ' <span style="font-size:10px;opacity:.6">(manual)</span>' : ''}</td><td class="l">${_contEsc(x.contra)} ${_contEsc(nombre(x.contra))}</td><td>${x.debe ? _contM(x.debe) : ''}</td><td>${x.haber ? _contM(x.haber) : ''}</td><td>${_contM(x.saldo)}</td></tr>`).join('')
    || '<tr><td colspan="6" style="text-align:center;opacity:.6;padding:14px">Sin asientos en el período</td></tr>';
  return head + `<div class="card" id="cont-aux-print"><div class="ctitle">${_contEsc(cta)} · ${_contEsc(nombre(cta))}</div>
    <div style="font-size:12px;opacity:.75;margin-bottom:8px">Período ${_contEsc(_cont.desde)} a ${_contEsc(_cont.hasta)} · cuenta de naturaleza ${nat} · ${r.filas.length} asiento(s)</div>
    <div style="overflow-x:auto"><table class="ct-t"><thead><tr><th class="l">Fecha</th><th class="l">Detalle</th><th class="l">Contrapartida</th><th>Debe</th><th>Haber</th><th>Saldo</th></tr></thead><tbody>
    <tr><td class="l" colspan="5"><b>Saldo inicial</b></td><td><b>${_contM(r.ini)}</b></td></tr>${filas}
    <tr class="tot"><td class="l" colspan="3">Totales del período · saldo final</td><td>${_contM(r.d)}</td><td>${_contM(r.h)}</td><td>${_contM(r.fin)}</td></tr></tbody></table></div></div>
    <div style="margin-top:8px"><button class="btn btn-out" onclick="contAuxImprimir()">🖨️ Imprimir auxiliar</button></div>`;
}
function contAuxImprimir() {
  const el = document.getElementById('cont-aux-print'); if (!el) return;
  const w = window.open('', '_blank'); if (!w) { pmToast('Permite las ventanas emergentes para imprimir', 'err'); return; }
  w.document.write('<html><head><meta charset="utf-8"><title>Auxiliar por cuenta</title>' + _contEstilo + '<style>body{font-family:sans-serif;padding:16px}.ctitle{font-size:16px;font-weight:700;margin-bottom:4px}</style></head><body>' + el.innerHTML + '</body></html>');
  w.document.close(); w.focus(); setTimeout(() => w.print(), 300);
}

// Imprime lo que está en pantalla (estado financiero o análisis), sin botones ni controles
function contImprimir() {
  const el = document.getElementById('cont-print'); if (!el) return;
  const copia = el.cloneNode(true); copia.querySelectorAll('.noprint,button,input,select').forEach(x => x.remove());
  const w = window.open('', '_blank'); if (!w) { pmToast('Permite las ventanas emergentes para imprimir', 'err'); return; }
  w.document.write('<html><head><meta charset="utf-8"><title>PanMaestro · Estados financieros</title>' + _contEstilo + '<style>body{font-family:sans-serif;padding:16px;color:#2b1d12}.ctitle{font-size:16px;font-weight:700;margin-bottom:8px}.card{margin-bottom:16px}.ct-t{font-size:11px}</style></head><body><div style="font-size:18px;font-weight:700;margin-bottom:10px">PanMaestro</div>' + copia.innerHTML + '</body></html>');
  w.document.close(); w.focus(); setTimeout(() => w.print(), 300);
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
  if (_contCerrado(f)) { pmToast('Ese mes está cerrado (hasta ' + _cont.cierre + ')', 'err'); return; }
  try { await pmDB.insert('cont_asientos', { fecha: f, concepto: c, debe_codigo: d, haber_codigo: h, monto: m }, false); pmToast('Asiento registrado'); await contInit('bal'); }
  catch (e) { pmToast('No se guardó: ' + e.message, 'err'); }
}
async function contAsientoAnular(id) {
  const am = (_cont.manuales || []).find(x => String(x.id) === String(id)); if (am && _contCerrado(String(am.fecha).slice(0, 10))) { pmToast('Ese mes está cerrado (hasta ' + _cont.cierre + '): reábrelo para anular', 'err'); return; }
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
  if (_contCerrado(CONT_ARRANQUE)) { pmToast('El mes de arranque está cerrado: reábrelo para cambiar la apertura', 'err'); return; }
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
  const [peds, lins, vtas, ncsAll] = await Promise.all([_cajTodo('pedidos', 'created_at'), _cajTodo('pedido_lineas', 'id'), _cajTodo('ventas', 'created_at'), _cajTodo('nota_credito_pedido', 'created_at').catch(() => [])]);
  _cont.pd = { peds, lins, vtas, ncs: ncsAll || [] };
  const anul = new Set(peds.filter(p => p.anulado).map(p => p.id));
  const vAnul = new Set(vtas.filter(v => v.pedido_id && anul.has(v.pedido_id)).map(v => String(v.id).slice(0, 8)));
  _cont.movs = _cont.movs.filter(m => {
    if (m.vid && vAnul.has(String(m.vid).slice(0, 8))) return false;
    if (m.notas && /^REV-/.test(m.notas) && vAnul.has(String(m.notas).slice(4, 12))) return false;
    return true;
  });
  const linPor = {}; lins.forEach(l => { (linPor[l.pedido_id] = linPor[l.pedido_id] || []).push(l); });
  const vPor = {}; vtas.filter(v => v.pedido_id && !v.es_reverso).forEach(v => { (vPor[v.pedido_id] = vPor[v.pedido_id] || []).push(v); });
  const ncPor = {}; (ncsAll || []).filter(n => n.estado !== 'anulada').forEach(n => { (ncPor[n.pedido_id] = ncPor[n.pedido_id] || []).push(n); });   // notas de crédito vigentes por pedido
  peds.forEach(p => {
    if (p.anulado) return;
    const st = String(p.status || '').toLowerCase();
    if (!(pmEstaEntregado(st) || st.includes('pagado'))) return;   // aún sin entregar: no es venta
    const vs = vPor[p.id] || [];
    const pago = vs.map(v => String(v.fecha_pago || '').slice(0, 10)).filter(Boolean).sort()[0];
    if (pago && pago < CONT_ARRANQUE) return;   // se cobró antes de que arrancara la contabilidad
    if (st.includes('pagado') && !vs.length) return;   // figura pagado pero no hay venta registrada: no hay cobro que cerrar la cuenta
    const ncP = ncPor[p.id] || [];
    let monto = vs.reduce((s, v) => s + (Number(v.total) || 0), 0);
    if (monto > 0) monto += ncP.reduce((s, n) => s + (Number(n.monto) || 0), 0);   // la venta cobrada ya viene neta de notas de crédito: la entrega se reconoce por lo FACTURADO y la nota la rebaja aparte
    if (!(monto > 0)) { const sub = (linPor[p.id] || []).reduce((s, l) => s + (parseFloat(l.precio_applied) || 0) * (Number(l.cantidad) || 1), 0); monto = pmTotalDesde(sub, Number(p.envio_monto) > 0 ? Number(p.envio_monto) : 0); }
    if (!(monto > 0)) return;   // donaciones y pedidos en ₡0
    const f = String(p.fecha_entrega || p.fecha || '').slice(0, 10);
    _cont.movs.push({ f: f < CONT_ARRANQUE ? CONT_ARRANQUE : f, tipo: 'entrega', det: 'Entrega ' + (p.numero_pedido || '') + ' · ' + (p.cliente_nom || ''), monto: -monto });
    // Nota de crédito financiera sobre el pedido facturado: Debe 4901 Devoluciones y rebajas / Haber 1201 Cuentas por cobrar (no toca inventario ni costo de ventas)
    ncP.forEach(n => { const rb = Number(n.reembolso) || 0; if (rb > 0) _cont.movs.push({ f: String(n.fecha).slice(0, 10), tipo: 'directo', det: 'Devolución de dinero ' + n.numero + ' · ' + (p.cliente_nom || ''), debe: '1201', haber: n.reembolso_metodo === 'efectivo' ? '1101' : '1102', monto: rb }); });
    ncP.forEach(n => { const nf = String(n.fecha || '').slice(0, 10), mt = Number(n.monto) || 0; if (mt > 0) _cont.movs.push({ f: nf < CONT_ARRANQUE ? CONT_ARRANQUE : nf, tipo: 'directo', det: 'Nota de crédito ' + n.numero + (n.factura ? ' · factura ' + n.factura : '') + ' · ' + (p.cliente_nom || ''), debe: '4901', haber: '1201', monto: mt }); });
  });
}

// Carga todo lo que alimenta el balance (solo lectura) — también lo usa el aplicativo Throughput
// Una sola carga a la vez: si dos pantallas la piden juntas, comparten la misma (antes cada una empujaba sus asientos al mismo arreglo y salían duplicados/triplicados)
let _contBalP = null;
function contCargarBal() {
  if (!_contBalP) {
    const t0 = Date.now(), dia = pmHoy(); _cont.calc = null;
    _contBalP = _contSinRepetir(_contCargarBalReal).then(r => { _cont.calc = { t0, dia }; return r; }).finally(() => { _contBalP = null; });
  }
  return _contBalP;
}
// El cálculo se guarda mientras la app está abierta. Queda viejo si: se guardó/cambió algo, la app estuvo en segundo plano, cambió el día o se pide «Actualizar».
let _contOculta = 0;
function contVigente() { const c = _cont.calc; return !!c && c.dia === pmHoy() && c.t0 > (window.pmUltimaEscritura || 0) && c.t0 > _contOculta && (_cont.cuentas || []).length > 0; }
function contActualizar() { _cont.calc = null; contInit(_cont.vista); }
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { _contOculta = Date.now(); return; }
  const pg = document.getElementById('pg-cont-bal');
  if (pg && pg.classList.contains('on') && _cont.vista === 'bal' && !contVigente()) contInit('bal');
});
// Mientras dura la carga, una consulta idéntica se pide una sola vez (cada quien recibe su copia). Cualquier escritura vacía lo guardado; al terminar se descarta todo.
async function _contSinRepetir(fn) {
  const orig = {}, memo = new Map(), get = pmDB.get;
  const escrituras = ['insert', 'update', 'updateWhere', 'upsert', 'softDelete', 'hardDelete', 'hardDeleteMany', 'rpc'].filter(k => typeof pmDB[k] === 'function');
  escrituras.forEach(k => { orig[k] = pmDB[k]; pmDB[k] = (...a) => { memo.clear(); return orig[k](...a); }; });
  pmDB.get = (...a) => {
    const k = JSON.stringify(a);
    if (!memo.has(k)) { const p = get(...a); memo.set(k, p); p.catch(() => memo.delete(k)); }
    return memo.get(k).then(r => structuredClone(r));
  };
  try { return await fn(); }
  finally { pmDB.get = get; Object.assign(pmDB, orig); }
}
async function _contCargarBalReal() {
  if (typeof cajCargarTodo === 'function') { const r = await cajCargarTodo(); _cont.movs = r.movs.concat(r.aplic); } else _cont.movs = [];
  _cont.manuales = (await pmDB.get('cont_asientos')) || [];
  await contCargarIva();
  await contDevengar();
  await contInventarios();
}

// ── Inventarios (etapa 4) ──
// COSTEO ESTÁNDAR. Desde INV_ARRANQUE la compra de materia prima ya NO es gasto: entra a inventario (1301) a cantidad × estándar del TRIMESTRE
// (pres_precio_mp; si no hay, el precio del maestro). Toda la diferencia contra lo pagado va a 5107 y es parte del costo de ventas.
//   compra       → Debe 1301 (cant. × estándar) / Haber caja·banco (lo pagado) · variación de precio a 5107 (+ desfavorable, − favorable)
//   consumo OP   → Debe 1302 En proceso / Haber 1301 (g × costo estándar del ingrediente)
//   OP terminada → Debe 1303 Producto terminado / Haber 1302 (costo estándar de materiales de la OP); la diferencia contra lo consumido va a 5104
//                  + conversión estándar (módulo Costos): Debe 1303 / Haber 5115 MOD aplicada y 5116 CIF aplicada (unidades × estándar por pieza)
//   MOD y CIF reales: sueldo → 5105 · servicios → 5106 · depreciación mensual → 5109 (contra 1590). La diferencia real − aplicada queda en 5105/5106/5109
//   pedido entregado → Debe 5103 (materiales) + 5108 (conversión estándar) / Haber 1303, a la cantidad REAL vendida; donación → 6103 el costo completo (hasta 2026 la conversión iba a 5108; ese año ya está cerrado)
//   ajuste ± → 5117 (toma de inventario físico) o 5104 (variación de uso) / devolución a proveedor → 5107, contra 1301
//   COSTO DE VENTAS (estado de resultados) = 5103 + 5108 + todas las variaciones (5104, 5107, 5117, 5118, 5119 y el neto de 5105/5106/5109 − aplicado 5115/5116)
// Cuenta de variación de la toma de inventario físico (sobrantes y faltantes, materiales y producto terminado). Si se cambia, agregarla también a CONT_CV_VARIACIONES y a los grupos de contVariacionesER.
const CONT_CTA_VAR_INV = '5117';
function contInvAsientos(d, arranque) {
  const out = [], R = n => Math.round(n * 100) / 100;
  const ing = {}; (d.ings || []).forEach(i => { ing[i.id] = i; });
  const cpgM = i => (i && i.qty_base > 0 && i.precio_ref > 0) ? i.precio_ref / i.qty_base : 0;
  // estándar vigente del trimestre de la fecha (₡/g): precio fijado para el trimestre; si no hay, el último anterior y, si tampoco, el del maestro
  const stdG = (id, f) => { const i = ing[id]; if (!i) return 0; if (d.pidx && typeof pppBuscarPrecio === 'function') return pppBuscarPrecio(d.pidx, i.nombre, String(f).slice(0, 7), cpgM(i)).cpg || 0; return cpgM(i); };
  const prod = {}; (d.prods || []).forEach(p => { prod[p.id] = p; });
  const docs = {}; (d.docs || []).forEach(x => { docs[x.id] = x; });
  const cajaDe = x => String(x.metodo_pago || '').toLowerCase() === 'efectivo' ? '1101' : '1102';
  const ops = (d.ops || []).filter(o => o.estado !== 'anulada');
  const consumoOP = {};   // OP → valor de lo realmente consumido
  const ptSal = [];       // salida de producto terminado por ajuste negativo (despachado sin pedido registrado): unidades × costo estándar
  const ptIni = [];       // producto terminado que aparece por ajuste (inventario inicial): unidades × costo estándar
  const lineasVal = (l, f) => (Number(l.cantidad_g) || 0) * (l.item_tipo === 'ingrediente' ? stdG(l.item_id, f) : 0);
  const porDoc = {}; (d.lineas || []).forEach(l => { (porDoc[l.doc_id] = porDoc[l.doc_id] || []).push(l); });
  (d.docs || []).forEach(x => {
    if (x.anulado || String(x.fecha) < arranque) return;
    const f = String(x.fecha).slice(0, 10), ls = porDoc[x.id] || [];
    if (x.tipo === 'compra') {
      const std = ls.reduce((s, l) => s + lineasVal(l, f), 0), real = ls.reduce((s, l) => s + (Number(l.costo_real_total) || 0), 0), cj = cajaDe(x);
      const det = x.numero + ' · ' + [x.proveedor, x.factura ? 'fact. ' + x.factura : ''].filter(Boolean).join(' · ');
      if (Math.min(std, real) > 0) out.push({ f, tipo: 'directo', det: 'Compra ' + det, debe: '1301', haber: cj, monto: R(Math.min(std, real)) });
      if (real > std) out.push({ f, tipo: 'directo', det: 'Variación de precio · ' + det, debe: '5107', haber: cj, monto: R(real - std) });
      else if (std > real) out.push({ f, tipo: 'directo', det: 'Variación de precio · ' + det, debe: '1301', haber: '5107', monto: R(std - real) });
    } else if (x.tipo === 'devolucion') {
      // lo devuelto vuelve en dinero (Debe caja·banco) por lo realmente pagado; el inventario baja al estándar; la diferencia es variación de precio
      const v = ls.reduce((s, l) => s + lineasVal(l, f), 0), real = ls.reduce((s, l) => s + (Number(l.costo_real_total) || 0), 0), cj = cajaDe(x), dt = 'Devolución a proveedor ' + x.numero;
      if (v > 0 || real > 0) {
        const cobro = real > 0 ? real : v;   // sin monto real registrado, se asume devuelto al estándar
        out.push({ f, tipo: 'directo', det: dt, debe: cj, haber: '1301', monto: R(Math.min(cobro, v || cobro)) });
        if (cobro > v && v > 0) out.push({ f, tipo: 'directo', det: dt + ' · variación de precio', debe: cj, haber: '5107', monto: R(cobro - v) });
        else if (v > cobro) out.push({ f, tipo: 'directo', det: dt + ' · variación de precio', debe: '5107', haber: '1301', monto: R(v - cobro) });
      }
    } else if (x.tipo === 'consumo') {
      const v = ls.reduce((s, l) => s + lineasVal(l, f), 0);
      if (v > 0) { out.push({ f, tipo: 'directo', det: 'Consumo ' + (x.origen_ref || x.numero), debe: '1302', haber: '1301', monto: R(v) }); consumoOP[x.origen_ref] = (consumoOP[x.origen_ref] || 0) + v; }
    } else if (x.tipo === 'ajuste') {
      ls.forEach(l => { if (l.item_tipo === 'producto' && Number(l.cantidad_g) > 0 && prod[l.item_id]) ptIni.push({ f, cod: prod[l.item_id].codigo, un: Number(l.cantidad_g), num: x.numero, toma: l.nota === 'inventario' }); });
      ls.forEach(l => { if (l.item_tipo === 'producto' && Number(l.cantidad_g) < 0 && prod[l.item_id]) ptSal.push({ f, cod: prod[l.item_id].codigo, un: -Number(l.cantidad_g), num: x.numero, toma: l.nota === 'inventario' }); });
      // toma de inventario físico (línea con nota 'inventario', materiales y producto terminado) → CONT_CTA_VAR_INV (5117) Variación de inventario; el resto (variación de uso no reflejada en OP) → 5104
      ls.forEach(l => { if (l.item_tipo !== 'ingrediente') return; const v = lineasVal(l, f); if (!v) return; const cV = l.nota === 'inventario' ? CONT_CTA_VAR_INV : '5104';
        out.push({ f, tipo: 'directo', det: 'Ajuste ' + x.numero + (x.concepto ? ' · ' + x.concepto : ''), debe: v > 0 ? '1301' : cV, haber: v > 0 ? cV : '1301', monto: R(Math.abs(v)) }); });
    }
  });
  // OP terminadas → producto terminado (y cierre de la diferencia de materiales)
  const unitCosts = {};   // código de producto → [{f, c}] por fecha de terminación
  ops.filter(o => o.estado === 'terminada' && o.fecha_terminacion && String(o.fecha_terminacion) >= arranque).forEach(o => {
    const f = String(o.fecha_terminacion).slice(0, 10), std = Number(o.costo_std_total) || 0, un = Number(o.unidades_producidas) || Number(o.unidades) || 0;
    if (std > 0) {
      out.push({ f, tipo: 'directo', det: 'OP terminada ' + o.numero + ' → producto terminado', debe: '1303', haber: '1302', monto: R(std) });
      // conversión al estándar del módulo Costos: unidades producidas × estándar por pieza (mano de obra y carga fabril aplicadas)
      const cv = ((d.convAprob || {})[f.slice(0, 4)] || {})[o.producto_cod] || contConvDeFecha(d.convPer, f)[o.producto_cod] || { mod: 0, cif: 0 };   // el estándar del presupuesto aprobado del año manda; si no hay, el del período de Costos de ESA fecha
      if (un > 0 && cv.mod > 0) out.push({ f, tipo: 'directo', det: 'Mano de obra aplicada (estándar) ' + o.numero, debe: '1303', haber: '5115', monto: R(un * cv.mod) });
      // mano de obra CONTRATADA: las horas estándar se «compran» al proveedor de mano de obra → cuenta por pagar 2202 (Debe 5105 real = estándar por defecto)
      if (un > 0 && cv.mod > 0 && (d.moContr || 0) > 0) out.push({ f, tipo: 'directo', det: 'Mano de obra contratada por pagar (horas estándar) ' + o.numero, debe: '5105', haber: '2202', monto: R(un * cv.mod * d.moContr), moStd: true });
      if (un > 0 && cv.cif > 0) out.push({ f, tipo: 'directo', det: 'Carga fabril aplicada (estándar) ' + o.numero, debe: '1303', haber: '5116', monto: R(un * cv.cif), cifFija: R(un * (cv.fija || 0)) });
      (unitCosts[o.producto_cod] = unitCosts[o.producto_cod] || []).push({ f, c: un > 0 ? std / un : 0, k: un > 0 ? cv.mod + cv.cif : 0 });
    }
    const cons = consumoOP[o.numero];
    if (cons != null && std > 0 && Math.abs(cons - std) >= 0.5) out.push({ f, tipo: 'directo', det: 'Diferencia de materiales ' + o.numero, debe: cons > std ? '5104' : '1302', haber: cons > std ? '1302' : '5104', monto: R(Math.abs(cons - std)) });
  });
  // Pan hecho ANTES del arranque (no genera asientos de producción) pero que se entrega después: se costea con el último estándar de su OP anterior
  const unitPrev = {};
  ops.filter(o => o.estado === 'terminada' && o.fecha_terminacion && String(o.fecha_terminacion) < arranque && Number(o.costo_std_total) > 0).forEach(o => {
    const f = String(o.fecha_terminacion).slice(0, 10), un = Number(o.unidades_producidas) || Number(o.unidades) || 0; if (!(un > 0)) return;
    const cv = ((d.convAprob || {})[f.slice(0, 4)] || {})[o.producto_cod] || contConvDeFecha(d.convPer, f)[o.producto_cod] || { mod: 0, cif: 0 };
    (unitPrev[o.producto_cod] = unitPrev[o.producto_cod] || []).push({ f, c: Number(o.costo_std_total) / un, k: cv.mod + cv.cif });
  });
  // Ventas entregadas → costo de ventas (o gasto de promoción si es donación)
  const costoUn = (cod, f, campo) => { const l = ((unitCosts[cod] && unitCosts[cod].length) ? unitCosts[cod] : (unitPrev[cod] || [])).slice().sort((a, b) => a.f.localeCompare(b.f)); if (!l.length) return 0; const antes = l.filter(x => x.f <= f); return (antes.length ? antes[antes.length - 1] : l[0])[campo || 'c']; };
  // Inventario inicial de producto terminado (ajuste positivo): Debe 1303 / Haber 5104, igual que el de materiales — el pan hecho antes del arranque ya se pagó como gasto
  // Salida de producto terminado por ajuste (pan despachado sin pedido registrado): Debe 5104 / Haber 1303 al costo estándar
  ptSal.forEach(x => { const v = (costoUn(x.cod, x.f) + costoUn(x.cod, x.f, 'k')) * x.un; if (v > 0) out.push({ f: x.f, tipo: 'directo', det: (x.toma ? 'Faltante de producto terminado en toma de inventario ' : 'Salida de producto terminado ') + x.num + ' · ' + x.cod + ' × ' + x.un + ' uds', debe: x.toma ? CONT_CTA_VAR_INV : '5104', haber: '1303', monto: R(v) }); });
  ptIni.forEach(x => { const v = (costoUn(x.cod, x.f) + costoUn(x.cod, x.f, 'k')) * x.un; if (v > 0) out.push({ f: x.f, tipo: 'directo', det: (x.toma ? 'Sobrante de producto terminado en toma de inventario ' : 'Inventario inicial de producto terminado ') + x.num + ' · ' + x.cod + ' × ' + x.un + ' uds', debe: '1303', haber: x.toma ? CONT_CTA_VAR_INV : '5104', monto: R(v) }); });
  const linPor = {}; (d.lins || []).forEach(l => { (linPor[l.pedido_id] = linPor[l.pedido_id] || []).push(l); });
  (d.peds || []).forEach(p => {
    if (p.anulado) return;
    const st = String(p.status || '').toLowerCase(); if (!(pmEstaEntregado(st) || st.includes('pagado'))) return;
    const f = String(p.fecha_entrega || p.fecha || '').slice(0, 10); if (f < arranque) return;
    let cv = 0, cd = 0, kv = 0, kd = 0;   // materiales y conversión (vendido / donado), a cantidad real × estándar
    (linPor[p.id] || []).forEach(l => { const pr = prod[l.producto_id]; if (!pr) return; const q = Number(l.cantidad) || 1, v = costoUn(pr.codigo, f) * q, k = costoUn(pr.codigo, f, 'k') * q; if (l.donacion) { cd += v; kd += k; } else { cv += v; kv += k; } });
    const det = ' ' + (p.numero_pedido || '') + ' · ' + (p.cliente_nom || '');
    if (cv > 0) out.push({ f, tipo: 'directo', det: 'Costo de ventas (materiales)' + det, debe: '5103', haber: '1303', monto: R(cv) });
    if (kv > 0) out.push({ f, tipo: 'directo', det: 'Costo de ventas (conversión estándar)' + det, debe: '5108', haber: '1303', monto: R(kv) });
    if (cd > 0) out.push({ f, tipo: 'directo', det: 'Donación' + det, debe: '6103', haber: '1303', monto: R(cd) });
    if (kd > 0) out.push({ f, tipo: 'directo', det: 'Donación · conversión estándar' + det, debe: f >= '2027-01-01' ? '6103' : '5108', haber: '1303', monto: R(kd) });
  });
  // Producto devuelto: regresa a la bodega al costo estándar del día en que se vendió (rebaja el costo de ventas)
  const lineaPor = {}; (d.lins || []).forEach(l => { lineaPor[String(l.id)] = l; });
  const pedPor = {}; (d.peds || []).forEach(p => { pedPor[p.id] = p; });
  const devolver = (lid, uds, f, det) => {
    const l = lineaPor[String(lid)], pr = l && prod[l.producto_id], p = l && pedPor[l.pedido_id];
    if (!pr || !p || p.anulado || !(uds > 0) || f < arranque || l.donacion) return;
    const fv = String(p.fecha_entrega || p.fecha || '').slice(0, 10), v = costoUn(pr.codigo, fv) * uds, k = costoUn(pr.codigo, fv, 'k') * uds;
    if (v > 0) out.push({ f, tipo: 'directo', det: 'Devolución (materiales) ' + det, debe: '1303', haber: '5103', monto: R(v) });
    if (k > 0) out.push({ f, tipo: 'directo', det: 'Devolución (conversión estándar) ' + det, debe: '1303', haber: '5108', monto: R(k) });
  };
  const cont = typeof _cont !== 'undefined' && _cont.pd ? _cont.pd : {};
  (cont.ncs || []).filter(n => n.estado !== 'anulada' && n.tipo === 'devolucion').forEach(n => (n.detalle || []).forEach(x => devolver(x.linea_id, Number(x.cant_dev) || 0, String(n.fecha).slice(0, 10), n.numero)));
  (cont.vtas || []).filter(v => v.es_reverso && v.revierte_costo && !v.anulado).forEach(v => (Array.isArray(v.detalle) ? v.detalle : []).forEach(x => {
    const f = String(v.fecha_pago).slice(0, 10);
    if (/^L/.test(x.k)) devolver(x.k.slice(1), Number(x.cant) || 0, f, v.cliente_nom || '');
    else if (x.k === 'total') {   // reverso total: lo que no se había devuelto antes por línea
      const o = (cont.vtas || []).find(y => String(y.id) === String(v.venta_origen_id));
      (d.lins || []).filter(l => o && o.pedido_id && l.pedido_id === o.pedido_id).forEach(l => {
        const ya = (cont.vtas || []).filter(y => y.es_reverso && !y.anulado && String(y.venta_origen_id) === String(o.id)).reduce((t, y) => t + (Array.isArray(y.detalle) ? y.detalle : []).filter(z => z.k === 'L' + l.id).reduce((u, z) => u + (Number(z.cant) || 0), 0), 0);
        devolver(l.id, (Number(l.cantidad) || 0) - ya, f, v.cliente_nom || '');
      });
    }
  }));
  return out;
}
// Depreciación mensual de los activos (módulo Costos · cost_activos): Debe 5109 Depreciación de fábrica / Haber 1590, al cierre de cada mes ya terminado
// (línea recta: (costo − valor residual) ÷ vida útil), desde el mes de arranque de la contabilidad. Es parte de la carga fabril real.
function contDepAsientos(activos, hoy) {
  const out = [], R = n => Math.round(n * 100) / 100;
  const ult = (y, m) => new Date(y, m, 0).getDate();   // m de 1 a 12
  (activos || []).forEach(a => {
    if (a.activo === false) return;
    const costo = Number(a.costo) || 0, res = Number(a.valor_residual) || 0, vida = Number(a.vida_util_meses) || 0; if (!(costo > res) || !(vida > 0)) return;
    const cuota = (costo - res) / vida;
    let ym = String(a.inicio || CONT_ARRANQUE).slice(0, 7); if (ym < CONT_ARRANQUE.slice(0, 7)) ym = CONT_ARRANQUE.slice(0, 7);
    let n = 0, y = +ym.slice(0, 4), m = +ym.slice(5, 7);
    // meses ya transcurridos antes del arranque cuentan para la vida útil restante solo si el activo inició antes (se asume apertura a valor de compra: no se retroactivan)
    for (; n < vida; n++) {
      const f = y + '-' + String(m).padStart(2, '0') + '-' + String(ult(y, m)).padStart(2, '0');
      if (f > hoy) break;
      out.push({ f, tipo: 'directo', det: 'Depreciación ' + y + '-' + String(m).padStart(2, '0') + ' · ' + (a.nombre || ''), debe: '5109', haber: '1590', monto: R(cuota) });
      m++; if (m > 12) { m = 1; y++; }
    }
  });
  return out;
}
// Estándar de conversión por pieza (mano de obra y carga fabril) del módulo Costos, según el período de cada fecha. Si no se puede calcular, queda vacío y se avisa.
async function contConversion() {
  _cont.convPer = []; _cont.avisoConv = ''; _cont.convAprob = {}; _cont.cifPres = {};
  try {   // estándar congelado de cada presupuesto aprobado (pres_corrida_std)
    const revs = ((await pmDB.get('pres_revision', {}, '*&estado=eq.aprobada&anulada=eq.false&limit=50')) || []);
    for (const rv of revs) { const cor = ((await pmDB.get('pres_corrida', {}, '*&revision_id=eq.' + rv.id + '&limit=1')) || [])[0]; if (!cor) continue;
      const std = (await pmDB.get('pres_corrida_std', {}, '*&corrida_id=eq.' + cor.id + '&limit=2000')) || [], m = {};
      std.forEach(x => { if (x.mod != null && x.cif_fija != null && x.cif_var != null) m[x.codigo] = { mod: Number(x.mod), cif: Number(x.cif_fija) + Number(x.cif_var), fija: Number(x.cif_fija) }; });
      _cont.convAprob[String(rv.anio)] = m;
      // carga fabril fija presupuestada por mes = Σ (carga fija por pieza × unidades del año) ÷ 12 (base del presupuesto aprobado)
      _cont.cifPres[String(rv.anio)] = std.reduce((t, x) => t + (Number(x.cif_fija) || 0) * (Number(x.unidades_anio) || 0), 0) / 12; }
  } catch (e) { console.warn('[contConvAprob]', e.message); }
  try {
    if (typeof cstUnCalcular !== 'function' || typeof _cstGbAsegurar !== 'function') { _cont.avisoConv = 'El módulo de Costos no está cargado'; return; }
    if (!(await _cstGbAsegurar()) || !(await cstBudAsegurarCostos())) { _cont.avisoConv = 'Costos no está listo (falta su SQL)'; return; }
    await cstBudCargarDatos(); await cstGbCargarDatos(); await cstEmpCargarMaestros();
    if (typeof cstTasCargar === 'function') await cstTasCargar();
    await contConvPorPeriodo();
  } catch (e) { _cont.avisoConv = 'No se pudo leer Costos: ' + e.message; console.warn('[contConversion]', e); }
}
// Estándar de conversión de cada período de Costos aprobado. NO depende del período que esté seleccionado en pantalla:
// cambia la selección por un momento, calcula y la deja como estaba.
async function contConvPorPeriodo() {
  _cont.convPer = [];
  if (!_cstPeriodos.length) await cstPerCargar();
  const antes = _cstPerSel;
  try {
    for (const per of _cstPeriodos.filter(p => p.estado !== 'borrador')) {
      _cstPerSel = per.id; await cstTasCargar();
      const conv = {};
      cstRepCalcular().forEach(f => { const c = f.c; if (c && !c.sinRuta && c.avisos.length === 0 && c.completo !== undefined && c.mod != null && c.fija != null && c.vari != null) conv[f.p.codigo] = { mod: c.mod, cif: c.fija + c.vari }; });
      _cont.convPer.push({ inicio: per.inicio, fin: per.fin, meses: Number(per.meses) || 1, version: Number(per.version) || 1, conv });
    }
  } finally { _cstPerSel = antes; await cstTasCargar(); }
}
// Conversión que vale para una fecha: la del período que la cubre (primero el más corto y de mayor versión); si ninguno, el último anterior
function contConvDeFecha(periodos, f) {
  const orden = (a, b) => a.meses - b.meses || b.version - a.version;
  const cubren = (periodos || []).filter(p => p.inicio <= f && p.fin >= f).sort(orden);
  if (cubren.length) return cubren[0].conv;
  const previos = (periodos || []).filter(p => p.fin < f).sort((a, b) => b.fin.localeCompare(a.fin) || orden(a, b));
  return previos.length ? previos[0].conv : {};
}
// Tarifa estándar (₡/h) de la mano de obra contratada por año: la del presupuesto APROBADO (pres_corrida_insumo.nomina), promedio del personal contratado.
// Si el presupuesto no la guardó, se deriva del costo mensual cargado ÷ horas legales; sin presupuesto, la de la hoja de personal.
async function contTarifaEstandar() {
  const out = {}, HL = (typeof CST_HORAS_LEGALES === 'number' && CST_HORAS_LEGALES > 0) ? CST_HORAS_LEGALES : 190.67;
  try {
    const revs = (await pmDB.get('pres_revision', {}, '*&estado=eq.aprobada&anulada=eq.false&limit=50')) || [];
    for (const rv of revs) {
      const cor = ((await pmDB.get('pres_corrida', {}, '*&revision_id=eq.' + rv.id + '&limit=1')) || [])[0]; if (!cor) continue;
      const ins = ((await pmDB.get('pres_corrida_insumo', {}, '*&corrida_id=eq.' + cor.id + '&limit=1')) || [])[0]; if (!ins) continue;
      const ts = (ins.nomina || []).filter(c => c.modalidad === 'contratada').map(c => Number(c.tarifa_hora) > 0 ? Number(c.tarifa_hora) : (c.costo_mes && typeof c.costo_mes === 'object' ? Object.values(c.costo_mes).reduce((a, x) => a + (Number(x) || 0), 0) / HL : 0)).filter(t => t > 0);
      if (ts.length) out[String(rv.anio)] = ts.reduce((a, t) => a + t, 0) / ts.length;
    }
  } catch (e) { console.warn('[contTarifaEstandar]', e.message); }
  return out;
}
async function contInventarios() {
  const arr = (typeof INV_ARRANQUE === 'string') ? INV_ARRANQUE : '2026-12-01';
  // lo que antes de INV_ARRANQUE se compró sigue siendo gasto (5101); desde ahí, la compra va a inventario
  _cont.movs = _cont.movs.filter(m => !(m.tipo === 'compra' && !m.manual && m.f >= arr));
  const [docs, lineas, ings, prods, ops, pres, activos] = await Promise.all([_cajTodo('inv_docs', 'created_at'), _cajTodo('inv_lineas', 'created_at'), _cajTodo('ingredientes', 'created_at'), _cajTodo('productos_terminados', 'created_at'), _cajTodo('op_ordenes', 'created_at'),
    _cajTodo('pres_precio_mp', 'anio').catch(() => []), _cajTodo('cost_activos', 'created_at').catch(() => [])]);
  const pidx = (typeof pppIndexarPrecios === 'function') ? pppIndexarPrecios(pres) : null;
  await contConversion();
  const pd = _cont.pd || { peds: [], lins: [] };
  // parte de la mano de obra que es contratada = horas/mes del personal activo marcado «contratado» ÷ horas/mes de todo el personal activo (hoja de personal)
  let moContr = 0;
  try { const cs = ((await pmDB.get('cost_colaboradores')) || []).filter(c => c.activo !== false), tot = cs.reduce((a, c) => a + (Number(c.horas_mes) || 0), 0); if (tot > 0) moContr = cs.filter(c => c.nomina_contratada).reduce((a, c) => a + (Number(c.horas_mes) || 0), 0) / tot; }
  catch (e) { console.warn('[contMoContr]', e.message); }
  // Conciliación de materia prima: existencias físicas (documentos de inventario) valoradas al ESTÁNDAR del trimestre del corte vs. saldo de la 1301.
  // La 1301 entra y sale siempre a cantidad × estándar de la fecha del movimiento, así que dentro de un trimestre ambas cifras deben coincidir.
  _cont.invFis = fin => {
    const ing = {}; (ings || []).forEach(i => { ing[i.id] = i; });
    const dc = {}; (docs || []).forEach(x => { dc[x.id] = x; });
    const q = {};
    (lineas || []).forEach(l => {
      const x = dc[l.doc_id]; if (!x || x.anulado || String(x.fecha).slice(0, 10) < arr || String(x.fecha).slice(0, 10) > fin || l.item_tipo !== 'ingrediente') return;
      const sg = x.tipo === 'ajuste' ? 1 : ((typeof INV_TIPOS_DOC !== 'undefined' && INV_TIPOS_DOC[x.tipo]) ? INV_TIPOS_DOC[x.tipo].signo : 0);
      if (sg) q[l.item_id] = (q[l.item_id] || 0) + sg * (Number(l.cantidad_g) || 0);
    });
    const cpgM = i => (i && i.qty_base > 0 && i.precio_ref > 0) ? i.precio_ref / i.qty_base : 0;
    return Object.entries(q).reduce((t, [id, g]) => { const i = ing[id]; if (!i) return t; const c = (pidx && typeof pppBuscarPrecio === 'function') ? (pppBuscarPrecio(pidx, i.nombre, String(fin).slice(0, 7), cpgM(i)).cpg || 0) : cpgM(i); return t + g * c; }, 0);
  };
  const asOP = contInvAsientos({ docs, lineas, ings, prods, ops, peds: pd.peds, lins: pd.lins, pidx, convPer: _cont.convPer, convAprob: _cont.convAprob, moContr }, arr);
  asOP.forEach(a => _cont.movs.push(a));
  contDepAsientos(activos, pmHoy()).forEach(a => _cont.movs.push(a));
  // Nómina y pago de beneficios (documentos con número): asientos armados con tránsito y distribución automática
  try { const nom = (await pmDB.get('cont_nomina')) || []; nom.forEach(d => { if (String(d.fecha).slice(0, 10) >= CONT_ARRANQUE) cnmAsientos(d).forEach(a => _cont.movs.push(a)); });
    // Horas reales (HRS-): real (horas × tarifa real) − lo que las OP del mes ya generaron al estándar → variación de mano de obra contra 2202
    const gen = {}; asOP.filter(a => a.moStd).forEach(a => { const m = a.f.slice(0, 7); gen[m] = (gen[m] || 0) + a.monto; });
    const real = {}; nom.filter(d => d.tipo === 'horas_reales' && !d.anulado && String(d.fecha).slice(0, 10) >= CONT_ARRANQUE).forEach(d => { const m = String(d.fecha).slice(0, 7); const r = real[m] = real[m] || { v: 0, h: 0 }; r.v += (Number(d.horas) || 0) * (Number(d.tarifa) || 0); r.h += Number(d.horas) || 0; });
    const tarStd = await contTarifaEstandar();   // ₡/h estándar del presupuesto aprobado, por año
    Object.keys(real).forEach(m => {
      const r = real[m], g = gen[m] || 0, dif = Math.round((r.v - g) * 100) / 100; if (Math.abs(dif) < 0.5) return;
      const y = +m.slice(0, 4), mm = +m.slice(5, 7), f = m + '-' + String(new Date(y, mm, 0).getDate()).padStart(2, '0'), ts = tarStd[String(y)] || 0;
      const mov = (det, v, vc) => { v = Math.round(v * 100) / 100; if (Math.abs(v) >= 0.5) _cont.movs.push({ f, tipo: 'directo', det, debe: v > 0 ? '5105' : '2202', haber: v > 0 ? '2202' : '5105', monto: Math.abs(v), varCod: vc }); };
      if (ts > 0 && r.h > 0) {   // horas estándar = lo generado por las OP ÷ tarifa estándar; las dos variaciones suman exactamente la diferencia
        const hStd = g / ts, vH = (r.h - hStd) * ts, vT = (r.v / r.h - ts) * r.h;
        mov('Variación de horas (volumen) MOD contratada ' + m + ' · ' + (Math.round(r.h * 100) / 100) + ' h reales vs ' + (Math.round(hStd * 100) / 100) + ' h estándar × ' + Math.round(ts) + ' ₡/h', vH, 'VAR-005');
        mov('Variación de tarifa MOD contratada ' + m + ' · ' + Math.round(r.v / r.h) + ' ₡/h real vs ' + Math.round(ts) + ' ₡/h estándar × ' + (Math.round(r.h * 100) / 100) + ' h', vT, 'VAR-006');
      } else mov('Variación de mano de obra contratada ' + m + ' (sin tarifa estándar aprobada para separarla)', dif);
    }); }
  catch (e) { console.warn('[contNomina]', e.message); }
  // Carga fabril: la diferencia real − aplicada se separa en dos variaciones (teoría de costos estándar), sin cambiar el total
  //   gasto (VAR-009)   = carga real − (carga fija presupuestada + carga variable aplicada)
  //   volumen (VAR-010) = carga fija presupuestada − carga fija aplicada (capacidad no utilizada si es positiva)
  // Se saca de 5106 y va a 5118 / 5119; la suma de las dos es exactamente lo que antes quedaba neto en 5106/5109 − 5116.
  try {
    const mes = {};
    _cont.movs.forEach(a => { if (a.f < arr) return; const m = a.f.slice(0, 7), r = mes[m] = mes[m] || { real: 0, apT: 0, apF: 0 }, mt = Number(a.monto) || 0;
      if (a.debe === '5106' || a.debe === '5109') r.real += mt; if (a.haber === '5106' || a.haber === '5109') r.real -= mt;
      if (a.haber === '5116') { r.apT += mt; r.apF += Number(a.cifFija) || 0; } if (a.debe === '5116') { r.apT -= mt; r.apF -= Number(a.cifFija) || 0; } });
    Object.keys(mes).forEach(m => {
      const B = (_cont.cifPres || {})[m.slice(0, 4)]; if (!(B > 0)) return;
      const r = mes[m], y = +m.slice(0, 4), mm = +m.slice(5, 7), f = m + '-' + String(new Date(y, mm, 0).getDate()).padStart(2, '0');
      const U = B - r.apF, S = r.real - (B + (r.apT - r.apF));
      const mov = (det, v, cta, vc) => { v = Math.round(v * 100) / 100; if (Math.abs(v) >= 0.5) _cont.movs.push({ f, tipo: 'directo', det, debe: v > 0 ? cta : '5106', haber: v > 0 ? '5106' : cta, monto: Math.abs(v), varCod: vc }); };
      mov('Variación de gasto de carga fabril ' + m + ' · real ' + Math.round(r.real) + ' vs presupuesto fijo ' + Math.round(B) + ' + variable aplicada ' + Math.round(r.apT - r.apF), S, '5118', 'VAR-009');
      mov('Variación de volumen de carga fabril ' + m + ' · presupuesto fijo ' + Math.round(B) + ' vs aplicada ' + Math.round(r.apF) + ' (capacidad no utilizada si es positiva)', U, '5119', 'VAR-010');
    });
  } catch (e) { console.warn('[contCifVar]', e.message); }
}
