// ing_energia.js — Ingeniería Industrial · Energía por kilo (energía de PanMaestro / kg de pan vendido)
// Prefijo ien
// Depende de costos_horno_energia.js (cstEhCalcular y formato): la misma aplicación mes a mes que Costos.
//
// DISEÑO (solo lectura):
//   · Cada renglón es un recibo de luz (21 al 20), nombrado por el mes en que cierra.
//   · kg vendidos = venta real (pagada) del mes calendario con ese nombre; solo pan (sin galletas ni restaurante).
//     La venta se consulta por mes, así que no coincide día a día con el corte del recibo.

let _ienCalc = [], _ienDesde = '', _ienHasta = '';

// kg de pan vendidos por mes (sin galletas, restaurante ni cargos de 5 g o menos) — mismo criterio del Dashboard
function _ienKilos(filas, prods, meses) {
  const peso = {};
  (prods || []).forEach(p => { if (p.tipo !== 'galleta' && p.tipo !== 'restaurante' && Number(p.peso_g) > 5) peso[p.id] = Number(p.peso_g); });
  return meses.map(m => (filas || []).reduce((s, f) =>
    s + (String(f.mes).slice(0, 7) === m.key && peso[f.producto_id] ? (Number(f.unidades) || 0) * peso[f.producto_id] / 1000 : 0), 0));
}

// Cálculo (puro)
function ienCalcular(lecturas, recibos, filas, prods) {
  const lista = cstEhCalcular(recibos, lecturas).sort((a, b) => a.r.hasta.localeCompare(b.r.hasta));
  const kg = _ienKilos(filas, prods, lista.map(x => ({ key: x.r.hasta.slice(0, 7) })));
  return lista.map((x, i) => Object.assign(x, { kg: kg[i], porKg: kg[i] > 0 ? x.pm / kg[i] : null, colKg: kg[i] > 0 ? x.pmCol / kg[i] : null }));
}

function _ien2(n) { return Number(n).toLocaleString('es-CR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }

function ienFiltrar() {
  _ienDesde = document.getElementById('ien-desde').value;
  _ienHasta = document.getElementById('ien-hasta').value;
  ienRender();
}

function ienRender() {
  const out = document.getElementById('ien-tabla');
  if (!out) return;
  const lista = _ienCalc.filter(x => (!pmFechaCompleta(_ienDesde) || x.r.hasta >= _ienDesde) && (!pmFechaCompleta(_ienHasta) || x.r.desde <= _ienHasta));
  const t = lista.reduce((s, x) => { ['camara', 'camaraCol', 'horno', 'hornoCol', 'batidora', 'batidoraCol', 'pm', 'pmCol', 'kg'].forEach(k => { s[k] = (s[k] || 0) + x[k]; }); return s; }, {});
  t.porKg = t.kg > 0 ? t.pm / t.kg : null; t.colKg = t.kg > 0 ? t.pmCol / t.kg : null;
  const celdas = (mes, x) => [mes,
    x.colKg == null ? '—' : `<b>${_cstEhCol(x.colKg)}</b><br><span style="opacity:.65">${_ien2(x.porKg)} kWh</span>`,
    _cstEhKwh(x.kg), _cstEhCelda(x.pm, x.pmCol), _cstEhCelda(x.camara, x.camaraCol), _cstEhCelda(x.horno, x.hornoCol), _cstEhCelda(x.batidora, x.batidoraCol)];
  const rows = lista.map(x => ({ celdas: celdas(`<b>${_cstEhMes(x.r)}</b>` + (x.faltan > 0 ? `<br>⚠️ faltan ${x.faltan} d` : ''), x) }));
  if (rows.length) rows.push({ celdas: celdas('TOTAL', t), estilo: 'font-weight:700' });
  out.innerHTML = rows.length ? _cstEhTabla(['Mes', 'Por kilo', 'kg pan', 'PanMaestro', 'Cámara', 'Horno', 'Batidora'], rows) : 'No hay recibos de luz en ese rango (se cargan en Costos · Energía).';
}

async function ienInit() {
  const out = document.getElementById('ien-main');
  if (!out) return;
  out.innerHTML = '<div class="card" style="color:var(--cream2);font-size:13px">Cargando…</div>';
  try {
    const [lect, rec, prods] = await Promise.all([
      pmDB.get('cost_energia_horno', {}, '*&order=desde.asc&limit=2000'),
      pmDB.get('cost_energia_recibo', {}, '*&order=desde.asc&limit=1000'),
      pmDB.get('productos_terminados', {}),
    ]);
    const anios = [...new Set((rec || []).map(r => r.hasta.slice(0, 4)))];
    const filas = (await Promise.all(anios.map(a => pmDB.rpc('ventas_reales_matriz', { p_anio: +a })))).flatMap(x => x || []);
    _ienCalc = ienCalcular(lect || [], rec || [], filas, prods || []);
    out.innerHTML = `<div class="card"><div class="row"><div class="col"><label>Desde</label><input type="date" id="ien-desde" value="${_ienDesde}" onchange="ienFiltrar()"></div>
      <div class="col"><label>Hasta</label><input type="date" id="ien-hasta" value="${_ienHasta}" onchange="ienFiltrar()"></div></div></div>
      <div class="card" id="ien-tabla"></div>
      <div style="font-size:11px;color:var(--cream2);margin-top:6px">Mes = recibo que cierra ese mes (21 al 20). kg = pan vendido y pagado en el mes calendario. Cámara y batidora son estimados. No incluye kilos de galletas, aunque también usan el horno.</div>`;
    ienRender();
  } catch (e) {
    console.warn('[ienInit]', e.message);
    out.innerHTML = '<div class="card">⚠️ No se pudo calcular: ' + pmEsc(e.message) + '</div>';
  }
}
