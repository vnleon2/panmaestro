// ing_energia.js — Ingeniería Industrial · Energía por kilo (kWh del horno / kg de pan vendido)
// Prefijo ien
// Depende de costos_horno_energia.js (tablas de energía, _cstEhDia y formato).
//
// DISEÑO (solo lectura, por mes calendario):
//   · kWh horno = lecturas cargadas en Costos · Energía del horno, repartidas por día.
//   · kg vendidos = venta real (pagada) del mes: ventas_reales_matriz; solo pan (sin galletas ni restaurante).
//   · ₡/kg = kWh/kg × ₡ por kWh del recibo que cierra en el mes (si aún no hay, el último anterior).

// kg de pan vendidos por mes (sin galletas, restaurante ni cargos de 5 g o menos) — mismo criterio del Dashboard
function _ienKilos(filas, prods, meses) {
  const peso = {};
  (prods || []).forEach(p => { if (p.tipo !== 'galleta' && p.tipo !== 'restaurante' && Number(p.peso_g) > 5) peso[p.id] = Number(p.peso_g); });
  return meses.map(m => (filas || []).reduce((s, f) =>
    s + (String(f.mes).slice(0, 7) === m.key && peso[f.producto_id] ? (Number(f.unidades) || 0) * peso[f.producto_id] / 1000 : 0), 0));
}

// Cálculo (puro)
function ienCalcular(lecturas, recibos, filas, prods) {
  const meses = {};
  lecturas.filter(l => !l.anulado).forEach(l => {
    const a = _cstEhDia(l.desde), b = _cstEhDia(l.hasta);
    for (let d = a; d <= b; d++) {
      const key = new Date(d * 86400000).toISOString().slice(0, 7);
      const m = meses[key] = meses[key] || { key, kwh: 0, dias: 0 };
      m.kwh += Number(l.kwh) / (b - a + 1);
      m.dias++;
    }
  });
  const lista = Object.values(meses).filter(m => m.kwh > 0).sort((x, y) => x.key.localeCompare(y.key));
  const kg = _ienKilos(filas, prods, lista);
  const rec = recibos.filter(r => !r.anulado && Number(r.kwh) > 0).sort((x, y) => x.hasta.localeCompare(y.hasta));
  return lista.map((m, i) => {
    const r = rec.filter(x => x.hasta.slice(0, 7) <= m.key).pop();
    const precio = r ? Number(r.monto) / Number(r.kwh) : 0;
    const porKg = kg[i] > 0 ? m.kwh / kg[i] : null;
    const diasMes = new Date(Date.UTC(+m.key.slice(0, 4), +m.key.slice(5, 7), 0)).getUTCDate();
    return { key: m.key, kwh: m.kwh, kg: kg[i], porKg, colKg: porKg == null ? null : porKg * precio, faltan: diasMes - m.dias };
  });
}

function _ien2(n) { return Number(n).toLocaleString('es-CR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }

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
    const anios = [...new Set((lect || []).flatMap(l => [l.desde.slice(0, 4), l.hasta.slice(0, 4)]))];
    const filas = (await Promise.all(anios.map(a => pmDB.rpc('ventas_reales_matriz', { p_anio: +a })))).flatMap(x => x || []);
    const calc = ienCalcular(lect || [], rec || [], filas, prods || []);
    const cab = ['Mes', 'kWh horno', 'kg pan vendido', 'kWh/kg', '₡/kg'];
    const rows = calc.map(x => ({ celdas: [
      x.key.slice(5) + '/' + x.key.slice(0, 4) + (x.faltan > 0 ? ` ⚠️ faltan ${x.faltan} d` : ''),
      _cstEhKwh(x.kwh), _cstEhKwh(x.kg),
      x.porKg == null ? '—' : _ien2(x.porKg), x.colKg == null ? '—' : _cstEhCol(x.colKg),
    ] }));
    out.innerHTML = '<div class="card">' + (rows.length ? _cstEhTabla(cab, rows) : 'Aún no hay lecturas del horno (se cargan en Costos · Energía del horno).') +
      '</div><div style="font-size:11px;color:var(--cream2);margin-top:6px">Venta = pedidos pagados del mes. No incluye kilos de galletas, aunque también usan el horno.</div>';
  } catch (e) {
    console.warn('[ienInit]', e.message);
    out.innerHTML = '<div class="card">⚠️ No se pudo calcular: ' + pmEsc(e.message) + '</div>';
  }
}
