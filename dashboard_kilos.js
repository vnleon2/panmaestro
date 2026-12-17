// dashboard_kilos.js — Dashboard · gráfico de kilos de pan vendidos por mes (siempre 6 meses, móvil) con línea de tendencia
// Prefijo: dkg
//
// DE DÓNDE SALE
//   · Venta = venta REAL (pagada, con reversos): ventas_reales_matriz(año) (sql_ventas_reales.sql), mes de fecha_pago.
//   · Kilos = unidades × peso_g ÷ 1000 de productos_terminados (tipo pan y comercial; galletas no; peso > 5 g).
//   · Ventana: el mes en curso y los 5 anteriores (siempre 6, cruza de año si hace falta). Se recalcula cada vez que
//     se abre PanMaestro / el Dashboard.
//   · Tendencia: recta de mínimos cuadrados sobre los 6 meses (el mes en curso, aún incompleto, va con barra más tenue).
// Solo lee: no escribe nada.

let _dkgDatos = null;     // { meses:[{key,y,m,etq}], kg:[6], tend:{pend,b,fit:[6]} }
let _dkgReq = 0;
let _dkgLogro = {};     // año → { real:{pid:[12]}, est:{pid:[12]}, pids:Set } (se vacía cada vez que se abre el Dashboard)
const DKG_MES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

// ── Funciones puras ─────────────────────────────────────────

// Los 6 meses que terminan en el mes de "hoy" (Date o 'YYYY-MM-DD'), del más viejo al más nuevo.
function dkgMeses(hoy) {
  const h = typeof hoy === 'string' ? new Date(hoy + 'T12:00:00') : hoy;
  const out = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(h.getFullYear(), h.getMonth() - i, 1);
    const y = d.getFullYear(), m = d.getMonth() + 1;
    out.push({ y, m, key: y + '-' + String(m).padStart(2, '0'), etq: DKG_MES[m - 1] + ' ' + String(y).slice(2) });
  }
  return out;
}

// filas de ventas_reales_matriz (de uno o dos años) + productos → kilos por mes
function dkgKilos(filas, prods, meses) {
  const peso = {};
  (prods || []).forEach(p => { if (p.tipo !== 'galleta' && p.tipo !== 'restaurante' && Number(p.peso_g) > 5) peso[p.id] = Number(p.peso_g); });
  const idx = {}; meses.forEach((x, i) => { idx[x.key] = i; });
  const kg = new Array(meses.length).fill(0);
  (filas || []).forEach(f => {
    const i = idx[String(f.mes).slice(0, 7)];
    if (i == null || !peso[f.producto_id]) return;
    kg[i] += (Number(f.unidades) || 0) * peso[f.producto_id] / 1000;
  });
  return kg;
}

// Recta de mínimos cuadrados y = b + pend·x (x = 0..n-1)
function dkgTendencia(v) {
  const n = v.length;
  let sx = 0, sy = 0, sxy = 0, sxx = 0;
  v.forEach((y, x) => { sx += x; sy += y; sxy += x * y; sxx += x * x; });
  const den = n * sxx - sx * sx;
  const pend = den ? (n * sxy - sx * sy) / den : 0;
  const b = (sy - pend * sx) / n;
  return { pend, b, fit: v.map((_, x) => b + pend * x) };
}

function dkgFmt(n) {
  return (Math.round(n * 10) / 10).toLocaleString('es-CR', { minimumFractionDigits: 0, maximumFractionDigits: 1 });
}

// SVG: barras + línea de tendencia. grande=true añade ejes, etiquetas y valores.
function dkgSvg(d, grande) {
  const W = grande ? 640 : 220, H = grande ? 300 : 70;
  const m = grande ? { l: 44, r: 14, t: 16, b: 30 } : { l: 4, r: 4, t: 6, b: 4 };
  const n = d.kg.length;
  const max = Math.max(1, ...d.kg, ...d.tend.fit) * 1.12;
  const pw = W - m.l - m.r, ph = H - m.t - m.b;
  const paso = pw / n, bw = paso * 0.58;
  const X = i => m.l + paso * i + paso / 2;
  const Y = v => m.t + ph - Math.max(0, v) / max * ph;
  let s = `<svg viewBox="0 0 ${W} ${H}" width="100%" style="display:block;max-width:100%" role="img" aria-label="Kilos de pan vendidos por mes, últimos 6 meses">`;
  if (grande) {
    for (let k = 0; k <= 4; k++) {
      const v = max / 1.12 * k / 4, y = Y(v);
      s += `<line x1="${m.l}" x2="${W - m.r}" y1="${y}" y2="${y}" stroke="var(--cream2)" stroke-opacity=".18"/>` +
           `<text x="${m.l - 6}" y="${y + 4}" text-anchor="end" font-size="11" fill="var(--cream2)">${dkgFmt(v)}</text>`;
    }
  }
  d.kg.forEach((v, i) => {
    const encurso = i === n - 1;
    const y = Y(v);
    s += `<rect x="${X(i) - bw / 2}" y="${y}" width="${bw}" height="${Math.max(0, m.t + ph - y)}" rx="${grande ? 3 : 1.5}" fill="var(--gold2)" fill-opacity="${encurso ? .45 : .85}"/>`;
    if (grande) {
      s += `<text x="${X(i)}" y="${y - 5}" text-anchor="middle" font-size="12" font-weight="600" fill="var(--cream)">${dkgFmt(v)}</text>` +
           `<text x="${X(i)}" y="${H - 10}" text-anchor="middle" font-size="12" fill="var(--cream2)">${pmEsc(d.meses[i].etq)}${encurso ? '*' : ''}</text>`;
    }
  });
  const pts = d.tend.fit.map((v, i) => `${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join(' ');
  s += `<polyline points="${pts}" fill="none" stroke="${d.tend.pend >= 0 ? 'var(--green)' : 'var(--red)'}" stroke-width="${grande ? 2.5 : 2}" stroke-linecap="round" stroke-dasharray="${grande ? '6 4' : '4 3'}"/>`;
  return s + '</svg>';
}

// ── Pantalla ────────────────────────────────────────────────

function dkgTarjetaHtml(estado) {
  const base = `<div id="dkg-card" class="card" style="margin:0 0 12px;padding:10px 12px;cursor:pointer" onclick="dkgAbrir()" title="Toca para verlo grande">`;
  if (estado === 'cargando') return base + `<div style="font-size:12px;color:var(--cream2)">📈 Kilos de pan vendidos · cargando…</div></div>`;
  if (estado && estado.error) return base + `<div style="font-size:12px;color:var(--cream2)">📈 Kilos de pan vendidos · no se pudo cargar (${pmEsc(estado.error)})</div></div>`;
  const d = estado, n = d.kg.length, ult = d.kg[n - 1];
  const flecha = d.tend.pend > 0.05 ? '▲' : d.tend.pend < -0.05 ? '▼' : '►';
  const col = d.tend.pend > 0.05 ? 'var(--green)' : d.tend.pend < -0.05 ? 'var(--red)' : 'var(--cream2)';
  return base +
    `<div style="display:flex;align-items:center;gap:14px;flex-wrap:wrap">` +
      `<div style="min-width:130px"><div style="font-size:11px;color:var(--cream2)">📈 Kilos de pan vendidos</div>` +
      `<div style="font-family:'DM Mono',monospace;font-size:18px;color:var(--gold2)">${dkgFmt(ult)} kg</div>` +
      `<div style="font-size:11px;color:var(--cream2)">${pmEsc(d.meses[n - 1].etq)} (en curso)</div>` +
      `<div style="font-size:11px;color:${col}">${flecha} ${d.tend.pend >= 0 ? '+' : ''}${dkgFmt(d.tend.pend)} kg/mes</div></div>` +
      `<div style="flex:1;min-width:160px;max-width:300px">${dkgSvg(d, false)}</div>` +
    `</div></div>`;
}

async function dkgInit() {
  const el = document.getElementById('dash-kilos');
  if (!el) return;
  const req = ++_dkgReq;
  _dkgLogro = {};
  el.innerHTML = dkgTarjetaHtml('cargando');
  try {
    const meses = dkgMeses(new Date());
    const anios = [...new Set(meses.map(x => x.y))];
    const [prods, ...porAnio] = await Promise.all([
      pmDB.get('productos_terminados', {}),
      ...anios.map(a => pmDB.rpc('ventas_reales_matriz', { p_anio: a }))
    ]);
    if (req !== _dkgReq) return;
    const filas = [].concat(...porAnio.map(f => Array.isArray(f) ? f : []));
    const kg = dkgKilos(filas, prods, meses);
    _dkgDatos = { meses, kg, tend: dkgTendencia(kg) };
    el.innerHTML = dkgTarjetaHtml(_dkgDatos);
  } catch (e) {
    if (req !== _dkgReq) return;
    _dkgDatos = null;
    const falta = /ventas_reales_matriz|42883|PGRST202/i.test(e.message);
    el.innerHTML = dkgTarjetaHtml({ error: falta ? 'falta correr sql_ventas_reales.sql' : e.message });
  }
}

function dkgAbrir() {
  if (!_dkgDatos) return;
  const d = _dkgDatos, n = d.kg.length;
  const total = d.kg.reduce((a, b) => a + b, 0);
  const prom = total / n;
  const filas = d.meses.map((x, i) => `<tr><td style="padding:3px 10px">${pmEsc(x.etq)}${i === n - 1 ? ' *' : ''}</td><td style="padding:3px 10px;text-align:right;font-family:'DM Mono',monospace">${dkgFmt(d.kg[i])} kg</td></tr>`).join('');
  const ov = document.createElement('div');
  ov.id = 'dkg-modal';
  ov.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.6);z-index:9999;display:flex;align-items:center;justify-content:center;padding:12px';
  ov.onclick = e => { if (e.target === ov) dkgCerrar(); };
  ov.innerHTML = `<div class="card" style="background:var(--bg2,#1d1d1f);max-width:700px;width:100%;max-height:92vh;overflow:auto;padding:16px">` +
    `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px">` +
      `<div style="font-family:'Playfair Display',serif;font-size:18px;color:var(--gold2)">📈 Kilos de pan vendidos · últimos 6 meses</div>` +
      `<button class="btn btn-out btn-sm" onclick="dkgCerrar()">✕ Cerrar</button></div>` +
    dkgSvg(d, true) +
    `<div style="font-size:12px;color:var(--cream2);margin:6px 2px">Barras = kilos vendidos (pagados) por mes · línea punteada = tendencia (${d.tend.pend >= 0 ? 'sube' : 'baja'} unos ${dkgFmt(Math.abs(d.tend.pend))} kg por mes) · promedio de los 6 meses: ${dkgFmt(prom)} kg.</div>` +
    `<table style="font-size:12px;border-collapse:collapse;margin-top:6px">${filas}</table>` +
    `<div style="font-size:11px;color:var(--cream2);margin-top:8px">* Mes en curso, todavía incompleto. Kilos = unidades pagadas × peso del pan (galletas no entran); los reversos restan.</div>` +
    `</div>`;
  document.body.appendChild(ov);
}

function dkgCerrar() {
  const ov = document.getElementById('dkg-modal');
  if (ov) ov.remove();
}
document.addEventListener('keydown', e => { if (e.key === 'Escape') dkgCerrar(); });

// ── Logro del mes contra el rolling forecast ────────────────
// Misma cuenta que el Reporte de ventas (reporte_ventas.js): unidades pagadas del mes ÷ estimado del mes
// (rolling forecast efectivo: corrección de mps_forecast si existe, si no el budget), sobre los productos con peso > 5 g.

function dkgLogroTotales(real, est, prods, mesIdx) {
  let r = 0, e = 0;
  (prods || []).forEach(p => {
    if (!(Number(p.peso_g) > 5)) return;
    r += ((real || {})[p.id] || [])[mesIdx] || 0;
    e += ((est || {})[p.id] || [])[mesIdx] || 0;
  });
  return { real: r, est: e, pct: e > 0 ? r / e * 100 : null };
}

async function dkgLogroDatos(anio) {
  if (_dkgLogro[anio]) return _dkgLogro[anio];
  const [filas, bud, fc, prods] = await Promise.all([
    pmDB.rpc('ventas_reales_matriz', { p_anio: anio }),
    _rvtLeerAnio('cost_budget_venta', anio),
    _rvtLeerAnio('mps_forecast', anio).catch(e => {
      if (/PGRST205|Could not find the table|42P01|404/.test(e.message)) return [];
      throw e;
    }),
    pmDB.get('productos_terminados', {})
  ]);
  const d = { real: rvtMapaReal(Array.isArray(filas) ? filas : []), est: rvtMapaEst(bud, fc), prods: prods || [] };
  _dkgLogro[anio] = d;
  return d;
}

let _dkgLogroReq = 0;
async function dkgLogroPintar(fecha) {
  const req = ++_dkgLogroReq;
  const pone = (val, sub, color) => {
    const el = document.getElementById('dash-logro');
    if (!el) return;
    el.innerHTML = `<div class="stat-lbl">Logro vs rolling forecast</div><div class="stat-val" style="font-size:16px${color ? ';color:' + color : ''}">${val}</div><div class="stat-sub">${sub}</div>`;
  };
  try {
    const anio = parseInt(fecha.slice(0, 4), 10), mesIdx = parseInt(fecha.slice(5, 7), 10) - 1;
    const d = await dkgLogroDatos(anio);
    if (req !== _dkgLogroReq) return;
    const t = dkgLogroTotales(d.real, d.est, d.prods, mesIdx);
    if (t.pct === null) { pone('—', 'sin estimado cargado para ' + DKG_MES[mesIdx].toLowerCase()); return; }
    const color = t.pct >= 100 ? 'var(--green)' : t.pct >= 70 ? 'var(--gold2)' : 'var(--red)';
    pone(Math.round(t.pct).toLocaleString('es-CR') + '%', `${dkgFmt(t.real)} de ${dkgFmt(t.est)} unidades · ${DKG_MES[mesIdx].toLowerCase()}`, color);
  } catch (e) {
    if (req !== _dkgLogroReq) return;
    pone('—', 'no se pudo calcular');
  }
}
