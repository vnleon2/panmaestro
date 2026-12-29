// costos_horno_energia.js — Módulo de Costos · Energía del horno
// Prefijo cst (cstEh)
// Tablas: cost_energia_recibo (recibo de luz por período de facturación) y cost_energia_horno (lecturas de la app del horno).
//
// DISEÑO:
//   · Cada recibo (ej. del 21 al 20) se cruza con las lecturas del horno. Una lectura que cruza el corte se reparte por días.
//   · ₡ de un equipo = sus kWh × (₡ del recibo ÷ kWh del recibo).
//   · PanMaestro = horno (lecturas) + cámara y batidora (kWh estimados, guardados en cada recibo). Resto = recibo − PanMaestro.
//   · Cobertura: si faltan días sin lectura del horno, se avisa en el renglón.
//   · No contabiliza nada: el pago de la luz sigue en Gastos. Las lecturas y recibos se anulan, no se borran.

let _cstEhRec = [], _cstEhHor = [];
let _cstEhDesde = '', _cstEhHasta = '', _cstEhAnul = false;

// ── Cálculo (puro) ────────────────────────────────────────────
function _cstEhDia(iso) { return Math.round(Date.parse(iso + 'T00:00:00Z') / 86400000); }

function cstEhCalcular(recibos, lecturas) {
  const vivas = lecturas.filter(l => !l.anulado);
  return recibos.filter(r => !r.anulado).map(r => {
    const a = _cstEhDia(r.desde), b = _cstEhDia(r.hasta);
    let horno = 0;
    const cubiertos = new Set();
    vivas.forEach(l => {
      const c = _cstEhDia(l.desde), d = _cstEhDia(l.hasta);
      const ini = Math.max(a, c), fin = Math.min(b, d);
      if (fin < ini) return;
      horno += Number(l.kwh) * (fin - ini + 1) / (d - c + 1);
      for (let x = ini; x <= fin; x++) cubiertos.add(x);
    });
    const kwh = Number(r.kwh) || 0, monto = Number(r.monto) || 0;
    const precio = kwh > 0 ? monto / kwh : 0;
    const camara = Number(r.camara_kwh) || 0, batidora = Number(r.batidora_kwh) || 0;
    const pm = horno + camara + batidora;
    return {
      r, kwh, monto, precio, horno, hornoCol: horno * precio,
      camara, camaraCol: camara * precio, batidora, batidoraCol: batidora * precio,
      pm, pmCol: pm * precio,
      resto: kwh - pm, restoCol: monto - pm * precio,
      pct: kwh > 0 ? pm / kwh * 100 : 0,
      faltan: (b - a + 1) - cubiertos.size,
    };
  });
}

// ── Formato ───────────────────────────────────────────────────
function _cstEhKwh(n) { return Number(n || 0).toLocaleString('es-CR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }); }
function _cstEhCol(n) { return pmMoney(Math.round(n || 0)); }
function _cstEhF(iso) { return iso.slice(8, 10) + '/' + iso.slice(5, 7) + '/' + iso.slice(2, 4); }

const _CSTEH_MESES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
// El mes de un recibo es el mes en que cierra (21 nov al 20 dic = Dic)
function _cstEhMes(r) { return _CSTEH_MESES[+r.hasta.slice(5, 7) - 1] + ' ' + r.hasta.slice(0, 4); }
function _cstEhCelda(kwh, col) { return `${_cstEhCol(col)}<br><span style="opacity:.65">${_cstEhKwh(kwh)} kWh</span>`; }

// ── Carga ─────────────────────────────────────────────────────
async function cstEhInit() {
  const out = document.getElementById('csteh-resumen');
  if (out) out.innerHTML = '<div class="card" style="color:var(--cream2);font-size:13px">Cargando…</div>';
  try {
    const [rec, hor] = await Promise.all([
      pmDB.get('cost_energia_recibo', {}, '*&order=desde.asc&limit=1000'),
      pmDB.get('cost_energia_horno', {}, '*&order=desde.asc&limit=2000'),
    ]);
    _cstEhRec = rec || []; _cstEhHor = hor || [];
  } catch (e) {
    console.warn('[cstEhInit]', e.message);
    if (out) out.innerHTML = '<div class="card">⚠️ No se pudo leer la energía: ' + pmEsc(e.message) + '</div>';
    return;
  }
  cstEhRender();
}

function cstEhFiltrar() {
  _cstEhDesde = document.getElementById('csteh-desde').value;
  _cstEhHasta = document.getElementById('csteh-hasta').value;
  _cstEhAnul = document.getElementById('csteh-anul').checked;
  cstEhRender();
}

// Un período entra en el filtro si se cruza con el rango pedido.
function _cstEhEnRango(x) {
  return (!pmFechaCompleta(_cstEhDesde) || x.hasta >= _cstEhDesde) && (!pmFechaCompleta(_cstEhHasta) || x.desde <= _cstEhHasta);
}

// ── Pantalla ──────────────────────────────────────────────────
function _cstEhTabla(cab, filas) {
  const th = cab.map((c, i) => `<th style="padding:6px 8px;text-align:${i ? 'right' : 'left'}">${c}</th>`).join('');
  const tr = filas.map(f => `<tr style="border-bottom:1px solid var(--bdr);${f.estilo || ''}">` +
    f.celdas.map((c, i) => `<td style="padding:6px 8px;text-align:${i ? 'right' : 'left'};white-space:nowrap">${c}</td>`).join('') + '</tr>').join('');
  return `<div style="overflow-x:auto"><table style="border-collapse:collapse;width:100%;font-size:12px"><thead><tr style="border-bottom:1px solid var(--bdr)">${th}</tr></thead><tbody>${tr}</tbody></table></div>`;
}

function _cstEhVista(imprimir) {
  const calc = cstEhCalcular(_cstEhRec, _cstEhHor).filter(x => _cstEhEnRango(x.r));
  const claves = ['kwh', 'monto', 'horno', 'hornoCol', 'camara', 'camaraCol', 'batidora', 'batidoraCol', 'pm', 'pmCol', 'resto', 'restoCol'];
  const t = calc.reduce((s, x) => { claves.forEach(k => { s[k] += x[k]; }); return s; }, Object.fromEntries(claves.map(k => [k, 0])));
  const pct = t.kwh > 0 ? t.pm / t.kwh * 100 : 0;
  const boton = (fn, id, txt) => `<button class="btn btn-out btn-sm" onclick="${fn}('${id}')">${txt}</button>`;

  const celdasDe = x => [_cstEhCelda(x.camara, x.camaraCol), _cstEhCelda(x.horno, x.hornoCol), _cstEhCelda(x.batidora, x.batidoraCol),
    _cstEhCelda(x.pm, x.pmCol), _cstEhCelda(x.kwh, x.monto), _cstEhKwh(x.pct) + ' %', _cstEhCelda(x.resto, x.restoCol)];
  const filas = calc.map(x => {
    const celdas = [
      `<b>${_cstEhMes(x.r)}</b><br><span style="opacity:.65">${_cstEhF(x.r.desde)} al ${_cstEhF(x.r.hasta)}</span>${x.faltan > 0 ? ` <span title="Días sin lectura del horno">⚠️ faltan ${x.faltan} d</span>` : ''}`,
      ...celdasDe(x),
    ];
    if (!imprimir) celdas.push(boton('cstEhEditarRecibo', x.r.id, '✏️') + ' ' + boton('cstEhAnularRecibo', x.r.id, 'Anular'));
    return { celdas };
  });
  if (calc.length) {
    const celdas = ['TOTAL', ...celdasDe(Object.assign({ pct }, t))];
    if (!imprimir) celdas.push('');
    filas.push({ celdas, estilo: 'font-weight:700' });
  }
  const cab = ['Mes', 'Cámara', 'Horno', 'Batidora', 'PanMaestro', 'Recibo', '% PM', 'Resto'];
  if (!imprimir) cab.push('');

  const lect = _cstEhHor.filter(l => (_cstEhAnul || !l.anulado) && _cstEhEnRango(l));
  const cabL = ['Lectura', 'kWh', 'Nota'];
  if (!imprimir) cabL.push('');
  const filasL = lect.map(l => {
    const celdas = [`${_cstEhF(l.desde)} al ${_cstEhF(l.hasta)}`, _cstEhKwh(l.kwh), pmEsc(l.nota || '') + (l.anulado ? ' · ANULADA' : '')];
    if (!imprimir) celdas.push(l.anulado ? '' : boton('cstEhEditarLectura', l.id, '✏️') + ' ' + boton('cstEhAnularLectura', l.id, 'Anular'));
    return { celdas, estilo: l.anulado ? 'opacity:.5' : '' };
  });

  return {
    calc, t, pct,
    recibos: calc.length ? _cstEhTabla(cab, filas) : '<div style="font-size:13px">No hay recibos en ese rango.</div>',
    lecturas: lect.length ? _cstEhTabla(cabL, filasL) : '<div style="font-size:13px">No hay lecturas en ese rango.</div>',
  };
}

function cstEhRender() {
  const out = document.getElementById('csteh-resumen');
  if (!out) return;
  const v = _cstEhVista(false);
  const stat = (l, val, sub) => `<div class="stat"><div class="stat-lbl">${l}</div><div class="stat-val">${val}</div><div class="stat-sub">${sub}</div></div>`;
  document.getElementById('csteh-stats').innerHTML =
    stat('PanMaestro', _cstEhCol(v.t.pmCol), _cstEhKwh(v.t.pm) + ' kWh') +
    stat('Factura', _cstEhKwh(v.t.kwh) + ' kWh', _cstEhCol(v.t.monto)) +
    stat('Peso de PanMaestro', _cstEhKwh(v.pct) + ' %', 'del consumo facturado');
  out.innerHTML = v.recibos;
  document.getElementById('csteh-lecturas').innerHTML = v.lecturas;
}

// ── Crear / modificar / anular ────────────────────────────────
async function _cstEhEditar(tabla, lista, id, esRecibo) {
  const x = id ? lista.find(i => i.id === id) : null;
  const campos = [
    { id: 'desde', label: 'Desde', tipo: 'fecha', requerido: true, valor: x ? x.desde : '' },
    { id: 'hasta', label: 'Hasta (incluido)', tipo: 'fecha', requerido: true, valor: x ? x.hasta : '' },
    { id: 'kwh', label: esRecibo ? 'kWh facturados' : 'kWh del horno', tipo: 'texto', requerido: true, valor: x ? String(Number(x.kwh)) : '', ayuda: 'Decimales con punto o coma, sin separador de miles' },
  ];
  if (esRecibo) campos.push({ id: 'monto', label: 'Monto pagado ₡', tipo: 'texto', requerido: true, valor: x ? String(Number(x.monto)) : '', ayuda: 'Sin separador de miles' });
  if (esRecibo) [['camara_kwh', 'Cámara de refrigeración, kWh del período (estimado 108)', 108], ['batidora_kwh', 'Batidora, kWh del período (estimado 2)', 2]].forEach(([k, label, def]) =>
    campos.push({ id: k, label, tipo: 'texto', requerido: true, valor: String(x ? Number(x[k]) || 0 : def) }));
  campos.push({ id: 'nota', label: 'Nota', tipo: 'texto', valor: x ? x.nota || '' : '' });
  const num = s => /^\d+([.,]\d+)?$/.test(String(s).trim()) ? Number(String(s).trim().replace(',', '.')) : NaN;
  const r = await pmDialogo({
    titulo: (x ? 'Modificar ' : 'Nuevo ') + (esRecibo ? 'recibo de luz' : 'consumo del horno'), ok: 'Guardar', campos,
    validar: v => {
      if (v.hasta < v.desde) return '«Hasta» no puede ser antes de «Desde».';
      if (isNaN(num(v.kwh)) || (esRecibo && [v.monto, v.camara_kwh, v.batidora_kwh].some(n => isNaN(num(n))))) return 'Escribí solo números, sin separador de miles.';
      if (lista.some(i => !i.anulado && i.id !== id && i.desde <= v.hasta && i.hasta >= v.desde)) return 'Esas fechas se cruzan con otro registro. Modificá o anulá el otro primero.';
      return null;
    },
  });
  if (!r) return;
  const datos = { desde: r.desde, hasta: r.hasta, kwh: num(r.kwh), nota: r.nota || null };
  if (esRecibo) Object.assign(datos, { monto: num(r.monto), camara_kwh: num(r.camara_kwh), batidora_kwh: num(r.batidora_kwh) });
  try {
    if (x) await pmDB.update(tabla, x.id, datos); else await pmDB.insert(tabla, datos);
    pmToast('✅ Guardado');
  } catch (e) { pmToast('⚠️ No se guardó: ' + e.message, 'err'); }
  await cstEhInit();
}

async function _cstEhAnular(tabla, id) {
  const r = await pmDialogo({ titulo: '¿Anular este registro?', info: 'No se borra, solo deja de contar.', ok: 'Anular', peligro: true, campos: [] });
  if (!r) return;
  try { await pmDB.update(tabla, id, { anulado: true }); pmToast('Anulado'); }
  catch (e) { pmToast('⚠️ No se anuló: ' + e.message, 'err'); }
  await cstEhInit();
}

function cstEhNuevaLectura() { _cstEhEditar('cost_energia_horno', _cstEhHor, null, false); }
function cstEhEditarLectura(id) { _cstEhEditar('cost_energia_horno', _cstEhHor, id, false); }
function cstEhAnularLectura(id) { _cstEhAnular('cost_energia_horno', id); }
function cstEhNuevoRecibo() { _cstEhEditar('cost_energia_recibo', _cstEhRec, null, true); }
function cstEhEditarRecibo(id) { _cstEhEditar('cost_energia_recibo', _cstEhRec, id, true); }
function cstEhAnularRecibo(id) { _cstEhAnular('cost_energia_recibo', id); }

// ── Imprimir ──────────────────────────────────────────────────
function cstEhImprimir() {
  const v = _cstEhVista(true);
  const w = window.open('', '_blank', 'width=1100,height=900');
  if (!w) { pmToast('El navegador bloqueó la ventana de impresión', 'err'); return; }
  w.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Energía de PanMaestro</title>
    <style>@page{size:letter landscape;margin:1cm}body{font-family:Arial,Helvetica,sans-serif;padding:14px}h1{font-size:18px}h2{font-size:14px}@media print{.tb{display:none}}</style></head><body>
    <div class="tb"><button onclick="window.print()">🖨 Imprimir / guardar PDF</button></div>
    <h1>PanMaestro — Energía</h1><h2>Aplicación de energía mes a mes</h2>${v.recibos}
    <h2>Lecturas del horno</h2>${v.lecturas}
  </body></html>`);
  w.document.close();
  w.focus();
}
