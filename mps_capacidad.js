// mps_capacidad.js — MPS · Plan de capacidad (RCCP) a 12 meses (prefijo mpc)
//
// DISEÑO: solo lectura. Toma la producción del MPS proyectado (mps_proyectado.js) y dice si se puede producir:
//   carga de cada recurso = Σ (unidades a producir × horas por pieza que pide el estándar de ese pan)
//   capacidad del equipo  = cantidad × horas útiles por día × días operativos del mes   (Ing. Industrial → Equipos y capacidad)
//   capacidad de la gente = horas-hombre disponibles de la nómina de Costos (producción + capacidad ociosa)
// Recursos restrictivos: cada equipo de la tabla (horno, batidora…) y la gente.
// Las horas por pieza salen del estándar (ruta de Costos): minutos de reloj de cada etapa, cada una asignada a su equipo;
// las horas-hombre = minutos de reloj × personas de la etapa. No escribe en ninguna tabla.
// Días operativos: lunes a sábado, menos las excepciones de todos los canales (feriados) del calendario del MPS.

let _mpcExc = [];          // mps_excepciones
let _mpcSel = '';          // mes elegido para el detalle por pan
let _mpcReq = 0;

// ── Funciones puras ─────────────────────────────────────────
// Días operativos de un mes 'AAAA-MM': de lunes a sábado, menos las fechas con excepción para todos los canales.
function mpcDiasOperativos(ym, excepciones) {
  const [y, m] = ym.split('-').map(Number);
  const n = new Date(y, m, 0).getDate();
  const libres = new Set((excepciones || []).filter(e => !e.canal).map(e => String(e.fecha).slice(0, 10)));
  let dias = 0;
  for (let d = 1; d <= n; d++) {
    const dow = new Date(y, m - 1, d).getDay();
    const f = ym + '-' + String(d).padStart(2, '0');
    if (dow !== 0 && !libres.has(f)) dias++;
  }
  return dias;
}

// meses: ['AAAA-MM']; prod: { pid: { ym: unidades } }
// tasas: { pid: { hh: horas-hombre por pieza, eq: { equipo_id: horas de reloj por pieza } } }
// equipos: [{ id, nombre, tipo, cantidad, horas_dia }]; diasOp: { ym: días }; hhDisp: horas-hombre al mes (null = sin dato)
function mpcCalcular(meses, prod, tasas, equipos, diasOp, hhDisp) {
  const recursos = equipos.map(e => ({ id: e.id, nombre: e.nombre, tipo: e.tipo, equipo: e }))
    .concat([{ id: 'gente', nombre: 'Gente', tipo: 'gente', equipo: null }]);
  const carga = {}, cap = {}, uso = {};
  recursos.forEach(r => { carga[r.id] = {}; cap[r.id] = {}; uso[r.id] = {}; });
  meses.forEach(ym => {
    recursos.forEach(r => { carga[r.id][ym] = 0; });
    Object.keys(prod).forEach(pid => {
      const u = (prod[pid] && prod[pid][ym]) || 0;
      const t = tasas[pid];
      if (!(u > 0) || !t) return;
      equipos.forEach(e => { carga[e.id][ym] += u * (t.eq[e.id] || 0); });
      carga.gente[ym] += u * (t.hh || 0);
    });
    equipos.forEach(e => { cap[e.id][ym] = Number(e.cantidad) * Number(e.horas_dia) * (diasOp[ym] || 0); });
    cap.gente[ym] = hhDisp > 0 ? hhDisp : null;
    recursos.forEach(r => {
      const c = cap[r.id][ym];
      // Capacidad sin dato (la gente sin período con horas productivas) no es capacidad cero: no se mide, no se cuenta como ∞.
      uso[r.id][ym] = c === null ? null : c > 0 ? carga[r.id][ym] / c * 100 : (carga[r.id][ym] > 0 ? Infinity : null);
    });
  });
  const porMes = meses.map(ym => {
    let cuello = null, max = null;
    recursos.forEach(r => { const u = uso[r.id][ym]; if (u !== null && (max === null || u > max)) { max = u; cuello = r; } });
    const sobre = recursos.filter(r => uso[r.id][ym] !== null && uso[r.id][ym] > 100);
    return { ym, cuello, max, factible: sobre.length === 0, sobre, faltan: sobre.map(r => ({ r, h: carga[r.id][ym] - (cap[r.id][ym] || 0) })) };
  });
  return { recursos, carga, cap, uso, porMes };
}

// ── Consumo estándar de cada pan (horas por pieza) ──────────
function mpcTasas() {
  const tasas = {}, sinRuta = [], sinMasa = [];
  _cstRutProd.forEach(p => {
    const ruta = _cstRutaDe(p.id);
    const lineas = ruta ? _cstRutaLineas(ruta.id) : [];
    if (!ruta || !lineas.length) { sinRuta.push(p); return; }
    const c = cstRutaCalc(p, ruta, lineas);
    const t = { hh: 0, eq: {}, parcial: c.parcial };
    c.filas.forEach(f => {
      if (f.minPz === null) return;
      const eq = iqpEquipoDeEtapa(f.etapa);
      if (eq) t.eq[eq.id] = (t.eq[eq.id] || 0) + f.minPz / 60;
      if (f.hhPz !== null) t.hh += f.hhPz / 60;
    });
    if (c.parcial) sinMasa.push(p);
    tasas[p.id] = t;
  });
  return { tasas, sinRuta, sinMasa };
}

// ── Carga ───────────────────────────────────────────────────
async function mpcCargar() {
  const root = document.getElementById('mpc-root');
  if (!root) return;
  const req = ++_mpcReq;
  root.innerHTML = '<div class="ph"><span class="ph-icon">⏳</span>Calculando…</div>';
  try {
    if (typeof mppAsegurar !== 'function' || !(await mppAsegurar())) { root.innerHTML = '<div class="ph"><span class="ph-icon">⚠️</span>No se pudieron cargar los datos del forecast y de Costos</div>'; return; }
    await iqpCargar();
    try { _mpcExc = (await pmDB.get('mps_excepciones')) || []; } catch (e) { _mpcExc = []; }
  } catch (e) {
    if (req !== _mpcReq) return;
    console.warn('[mpcCargar]', e.message);
    root.innerHTML = '<div class="ph" style="flex-direction:column;gap:6px"><span class="ph-icon">⚠️</span>No se pudo cargar: ' + pmEsc(e.message) + '</div>';
    return;
  }
  if (req !== _mpcReq) return;
  mpcRender();
}

function mpcMes(ym) { _mpcSel = ym; mpcRender(); }

// ── Pintado ─────────────────────────────────────────────────
function mpcRender() {
  const root = document.getElementById('mpc-root');
  if (!root) return;
  if (!_cstRutProd.length) { root.innerHTML = '<div class="ph"><span class="ph-icon">🍞</span>No hay productos activos en Maestros</div>'; return; }
  const P = mppPlan();
  const { meses, R, C } = P;
  const equipos = _iqpEq.filter(e => e.activo !== false);
  const { tasas, sinRuta, sinMasa } = mpcTasas();
  const diasOp = {}; meses.forEach(ym => { diasOp[ym] = mpcDiasOperativos(ym, _mpcExc); });
  const hhDisp = C.hayTarifas || C.hhProd > 0 || C.hhOciosa > 0 ? (C.hhProd + C.hhOciosa) / (C.mesesPer || 1) : null;
  const K = mpcCalcular(meses, R.prod, tasas, equipos, diasOp, hhDisp);
  const CEL = 'padding:4px 6px;border-bottom:1px solid #E2E8F0;font-size:12px';
  const MONO = ";text-align:right;font-family:'DM Mono',monospace;white-space:nowrap";
  const HEAD = 'font-size:10px;letter-spacing:.6px;text-transform:uppercase;color:var(--cream2)';
  const th = (t, r) => `<th style="${CEL};${r ? 'text-align:right' : 'text-align:left'};${HEAD}">${t}</th>`;
  const colNivel = { ok: 'var(--green,#22A06B)', medio: '#B45309', alto: 'var(--red)' };
  const h = n => _cstNum(n, 1);
  const pct = u => u === null ? '—' : (u === Infinity ? '∞' : _cstFmtPct(u));

  // ── Veredicto
  const malos = K.porMes.filter(m => !m.factible);
  const sinProd = K.porMes.every(m => !(R.prod && Object.keys(R.prod).some(pid => (R.prod[pid][m.ym] || 0) > 0)));
  let veredicto;
  if (sinProd) veredicto = { ok: null, t: 'No hay producción en el MPS de 12 meses (sin forecast ni budget).' };
  else if (!malos.length) {
    const peor = K.porMes.filter(m => m.cuello).sort((a, b) => b.max - a.max)[0];
    veredicto = { ok: true, t: `El plan es factible los 12 meses${hhDisp > 0 ? '' : ' en horno y batidora (la gente no se pudo medir)'}. El mayor aprieto es ${peor ? peor.cuello.nombre + ' en ' + _cstBudMesTxt(peor.ym) + ' (' + pct(peor.max) + ')' : 'ninguno'}.` };
  } else {
    veredicto = { ok: false, t: `El plan NO es factible en ${malos.length} de 12 meses: ${malos.slice(0, 4).map(m => `${_cstBudMesTxt(m.ym)} (${m.sobre.map(r => r.nombre + ' ' + pct(K.uso[r.id][m.ym])).join(', ')})`).join('; ')}${malos.length > 4 ? ` y ${malos.length - 4} más` : ''}.` };
  }
  const avisos = [];
  if (!equipos.length) avisos.push('No hay equipos definidos: agrégalos en Ingeniería Industrial → Equipos y capacidad.');
  if (_iqpSinTabla) avisos.push('Usando equipos de partida (horno 8 h/día y batidora de 4 kg de harina). Corre sql_ingenieria_equipos.sql para poder editarlos.');
  equipos.forEach(e => { if (!meses.some(ym => K.carga[e.id][ym] > 0)) avisos.push(`Ninguna etapa de los estándares usa «${e.nombre}»: asígnalas en Equipos y capacidad.`); });
  if (!(hhDisp > 0)) avisos.push('La gente no se puede medir: falta un período de Costos con personal y horas productivas.');
  if (sinRuta.length) avisos.push(`Sin estándar o ruta (no suman horas): ${sinRuta.slice(0, 6).map(p => p.nombre).join(', ')}${sinRuta.length > 6 ? ` y ${sinRuta.length - 6} más` : ''}.`);
  if (sinMasa.length) avisos.push(`Sin masa por pieza (horas incompletas): ${sinMasa.slice(0, 6).map(p => p.nombre).join(', ')}${sinMasa.length > 6 ? ` y ${sinMasa.length - 6} más` : ''}.`);

  // ── Matriz de recursos × meses
  const encMes = ym => th(_cstBudMesTxt(ym) + `<br><span style="font-weight:400;text-transform:none;letter-spacing:0">${diasOp[ym]} días</span>`, 1);
  const celdaUso = (r, ym) => {
    const u = K.uso[r.id][ym], c = K.cap[r.id][ym], ca = K.carga[r.id][ym];
    const nv = _cstBudNivel(u === Infinity ? 1000 : u);
    return `<td style="${CEL}${MONO};cursor:pointer;color:${nv ? colNivel[nv] : ''};font-weight:600;${_mpcSel === ym ? 'background:#FFF8E6' : ''}" onclick="mpcMes('${ym}')" title="Carga ${h(ca)} h · capacidad ${c === null ? 'sin dato' : h(c) + ' h'}">${pct(u)}<div style="font-weight:400;font-size:10px;color:var(--cream2)">${h(ca)} / ${c === null ? '—' : h(c)} h</div></td>`;
  };
  const filasRec = K.recursos.map(r => {
    const sub = r.tipo === 'gente' ? 'horas-hombre · nómina de Costos' : `${r.equipo.cantidad} × ${r.equipo.horas_dia} h/día${r.equipo.capacidad_kg ? ' · ' + r.equipo.capacidad_kg + ' kg harina por tanda' : ''}`;
    return `<tr><td style="${CEL};white-space:nowrap"><b>${pmEsc(r.nombre)}</b><div style="font-size:10px;color:var(--cream2)">${pmEsc(sub)}</div></td>${meses.map(ym => celdaUso(r, ym)).join('')}</tr>`;
  }).join('');
  const pieCuello = `<tr style="background:#F8FAFC"><td style="${CEL};font-weight:600">Cuello de botella</td>${K.porMes.map(m => `<td style="${CEL}${MONO};font-size:11px">${m.cuello ? pmEsc(m.cuello.nombre) : '—'}</td>`).join('')}</tr>`;
  const pieFact = `<tr style="background:#F8FAFC"><td style="${CEL};font-weight:600">¿Factible?</td>${K.porMes.map(m => `<td style="${CEL}${MONO};font-weight:700;color:${m.max === null ? '' : m.factible ? 'var(--green,#22A06B)' : 'var(--red)'}" title="${m.factible ? '' : m.faltan.map(f => 'Faltan ' + h(f.h) + ' h de ' + f.r.nombre).join(' · ')}">${m.max === null ? '—' : m.factible ? '✓ Sí' : '✗ No'}</td>`).join('')}</tr>`;
  const pieFalta = `<tr style="background:#F8FAFC"><td style="${CEL};font-weight:600">Faltan (horas)</td>${K.porMes.map(m => `<td style="${CEL}${MONO};font-size:11px;color:var(--red)">${m.factible ? '—' : m.faltan.map(f => h(f.h) + ' h ' + pmEsc(f.r.nombre)).join('<br>')}</td>`).join('')}</tr>`;

  // ── Detalle del mes: qué pan consume cada recurso
  const ym = _mpcSel && meses.includes(_mpcSel) ? _mpcSel : ((malos[0] || K.porMes.slice().sort((a, b) => (b.max || 0) - (a.max || 0))[0] || {}).ym || meses[0]);
  _mpcSel = ym;
  const filasDet = _cstRutProd.map(p => {
    const u = (R.prod[p.id] && R.prod[p.id][ym]) || 0, t = tasas[p.id];
    if (!(u > 0) || !t) return null;
    return { p, u, eq: equipos.map(e => u * (t.eq[e.id] || 0)), hh: u * t.hh };
  }).filter(Boolean);
  const refTot = K.recursos.map(r => K.carga[r.id][ym]);
  filasDet.sort((a, b) => {
    const sc = f => Math.max(...K.recursos.map((r, i) => { const v = i < equipos.length ? f.eq[i] : f.hh; return K.cap[r.id][ym] > 0 ? v / K.cap[r.id][ym] : 0; }), 0);
    return sc(b) - sc(a);
  });
  const detalle = filasDet.map(f => `<tr><td style="${CEL};white-space:nowrap">${pmEsc(f.p.nombre)}</td><td style="${CEL}${MONO}">${_cstNum(f.u, 0)}</td>${f.eq.map(v => `<td style="${CEL}${MONO}">${v > 0 ? h(v) : '—'}</td>`).join('')}<td style="${CEL}${MONO}">${f.hh > 0 ? h(f.hh) : '—'}</td></tr>`).join('');
  const detTot = `<tr style="background:#F8FAFC;font-weight:600"><td style="${CEL}">Total ${_cstBudMesTxt(ym)}</td><td style="${CEL}${MONO}">${_cstNum(filasDet.reduce((a, f) => a + f.u, 0), 0)}</td>${refTot.map(v => `<td style="${CEL}${MONO}">${h(v)}</td>`).join('')}</tr>`;

  root.innerHTML = `
    <div class="card" style="border-color:${veredicto.ok === null ? '' : veredicto.ok ? 'var(--green,#22A06B)' : 'var(--red)'}">
      <div style="font-size:14px;font-weight:700;color:${veredicto.ok === null ? '' : veredicto.ok ? 'var(--green,#22A06B)' : 'var(--red)'}">${veredicto.ok === null ? '' : veredicto.ok ? '✅ ' : '❌ '}${pmEsc(veredicto.t)}</div>
      <div style="font-size:11px;color:var(--cream2);margin-top:4px">Producción del MPS de 12 meses (con la política de inventario de cada pan) contra horno, batidora y gente. Toca un mes para ver qué panes pesan más.</div>
    </div>
    ${avisos.length ? `<div class="card" style="border-color:#B45309"><div class="ctitle" style="color:#B45309">Revisar</div>${avisos.map(a => `<div style="font-size:12px;margin-bottom:3px">⚠ ${pmEsc(a)}</div>`).join('')}</div>` : ''}
    <div class="card" style="padding:0;overflow-x:auto">
      <table style="border-collapse:collapse;min-width:1000px;width:100%">
        <thead><tr>${th('Uso de cada recurso')}${meses.map(encMes).join('')}</tr></thead>
        <tbody>${filasRec}</tbody>
        <tfoot>${pieCuello}${pieFact}${pieFalta}</tfoot>
      </table>
    </div>
    <div class="card" style="padding:0;overflow-x:auto">
      <div style="padding:10px 12px 0"><div class="ctitle" style="margin:0">Detalle de ${_cstBudMesTxt(ym)} — horas por pan</div></div>
      <table style="border-collapse:collapse;min-width:520px;width:100%">
        <thead><tr>${th('Pan')}${th('A producir', 1)}${equipos.map(e => th(pmEsc(e.nombre) + ' (h)', 1)).join('')}${th('Gente (HH)', 1)}</tr></thead>
        <tbody>${detalle || `<tr><td colspan="${equipos.length + 3}" style="${CEL}">Sin producción este mes</td></tr>`}${filasDet.length ? detTot : ''}</tbody>
      </table>
    </div>
    <div style="font-size:11px;color:var(--cream2);margin:4px 2px 0">Horas = unidades a producir × minutos de reloj por pieza del estándar de cada pan, cada etapa en su equipo. Capacidad de un equipo = cantidad × horas útiles por día × días operativos (lunes a sábado menos feriados). La gente es la nómina de Costos (producción + capacidad ociosa) contra horas-hombre del estándar. Es un chequeo mensual: el chequeo por día va en la programación semanal. Los equipos y su capacidad se editan en Ingeniería Industrial → Equipos y capacidad.</div>`;
}
