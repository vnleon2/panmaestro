// ═══════════════ ANÁLISIS FINANCIERO · razones e índices (Contabilidad) ═══════════════
// Todo se calcula al vuelo desde los mismos asientos de los estados financieros: no guarda nada.
// Saldos del balance: a la fecha «Hasta». Resultados: del período «Desde – Hasta».

// Puro: cifras base y razones del período. Una razón sin denominador queda en null.
function contRazonesCalcular(asi, desde, hasta, hoy) {
  const e = contEstados(asi, desde, hasta), er = e.er, bg = e.bg;
  const s = contSaldosA(asi, hasta);
  const suma = re => Object.keys(s).filter(c => re.test(c)).reduce((t, c) => t + s[c], 0);
  const ac = suma(/^1[1-4]/), anc = suma(/^1[5-9]/), pc = -suma(/^2[1-4]/), plp = -suma(/^2[5-9]/);
  const inv = suma(/^13/), efectivo = suma(/^110[12]$/), cxc = suma(/^1201$/), cxp = -suma(/^220[12]$/);
  const activos = bg.tA, pasivos = bg.tP, patrimonio = bg.tPat + bg.util;
  const ini = desde > CONT_ARRANQUE ? desde : CONT_ARRANQUE, fin = hoy && hasta > hoy ? hoy : hasta;
  const dias = Math.max(0, Math.round((Date.parse(fin) - Date.parse(ini)) / 86400000) + 1);
  const div = (a, b) => Math.abs(b) >= 0.5 ? a / b : null;
  const dInv = er.cv > 0 ? inv / er.cv * dias : null, dCob = er.ventas > 0 ? cxc / er.ventas * dias : null, dPag = er.cv > 0 ? cxp / er.cv * dias : null;
  return {
    e, dias, ac, anc, pc, plp, inv, efectivo, cxc, cxp, activos, pasivos, patrimonio,
    corriente: div(ac, pc), acida: div(ac - inv, pc), caja: div(efectivo, pc), capTrabajo: ac - pc,
    deuda: div(pasivos, activos), deudaPat: div(pasivos, patrimonio), autonomia: div(patrimonio, activos), apalanca: div(activos, patrimonio),
    mBruto: div(er.bruta, er.ventas), mNeto: div(er.neta, er.ventas), cvSV: div(er.cv, er.ventas), gasSV: div(er.gastos, er.ventas),
    roa: div(er.neta, activos), roe: div(er.neta, patrimonio), rotAct: div(er.ventas, activos), rotInv: div(er.cv, inv),
    dInv, dCob, dPag, ciclo: dInv === null || dCob === null || dPag === null ? null : dInv + dCob - dPag,
  };
}
// Meses con movimiento hasta la fecha «Hasta»: ventas, utilidad y margen neto de cada uno
function contRazonesMeses(asi, hasta) {
  const meses = [...new Set(asi.filter(a => !a.cierreEj && a.f <= hasta).map(a => a.f.slice(0, 7)))].sort().slice(-12);
  return meses.map(ym => { const er = contEstados(asi, ym + '-01', contFinMes(ym)).er; return { ym, ventas: er.ventas, neta: er.neta, margen: er.ventas > 0 ? er.neta / er.ventas : null }; })
    .filter(x => Math.abs(x.ventas) >= 0.5 || Math.abs(x.neta) >= 0.5);
}

const _RAZ_COLOR = { bien: '#8a6d1f', ojo: '#c26a1b', mal: '#a33b2a' };
const _RAZ_TXT = { bien: 'Bien', ojo: 'Atención', mal: 'Alerta' };
const _razX = v => v === null ? '—' : v.toLocaleString('es-CR', { maximumFractionDigits: 2, minimumFractionDigits: 2 }) + ' veces';
const _razP = v => v === null ? '—' : (v * 100).toFixed(1) + ' %';
const _razD = v => v === null ? '—' : Math.round(v) + ' días';
// semáforo: «alto» = más es mejor; si no, menos es mejor. Son referencias generales, no reglas.
const _razS = (v, bien, ojo, alto) => v === null ? '' : (alto ? v >= bien : v <= bien) ? 'bien' : (alto ? v >= ojo : v <= ojo) ? 'ojo' : 'mal';

function _razTarjeta(nombre, valor, formula, sem) {
  return `<div style="border:1px solid var(--bdr,#ddd);border-left:5px solid ${sem ? _RAZ_COLOR[sem] : 'var(--bdr,#ccc)'};border-radius:10px;padding:10px 12px;break-inside:avoid">
    <div style="font-size:12px;opacity:.75">${nombre}</div><div style="font-size:21px;font-weight:700;line-height:1.3">${valor}</div>
    ${sem ? `<div style="font-size:11px;font-weight:700;color:${_RAZ_COLOR[sem]}">${_RAZ_TXT[sem]}</div>` : ''}
    <div style="font-size:11px;opacity:.65">${formula}</div></div>`;
}
const _razGrupo = (titulo, tarjetas) => `<div class="card"><div class="ctitle">${titulo}</div><div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:8px">${tarjetas.join('')}</div></div>`;
function _razBarras(titulo, filas, total) {
  return `<div style="margin-bottom:10px"><div style="font-weight:700;font-size:12px;margin-bottom:4px">${titulo}</div>${filas.map(([n, v]) => { if (Math.abs(v) < 0.5) v = 0; const p = Math.abs(total) >= 0.5 ? v / total : 0; return `<div style="font-size:11px;margin-bottom:5px;break-inside:avoid"><div style="display:flex;justify-content:space-between;gap:8px"><span>${n}</span><span style="white-space:nowrap">${_contM(v)} · ${_razP(p)}</span></div><div style="height:7px;background:rgba(140,110,80,.18);border-radius:4px"><div style="height:7px;border-radius:4px;width:${Math.min(100, Math.abs(p) * 100)}%;background:${v < 0 ? _RAZ_COLOR.mal : '#b5652f'};-webkit-print-color-adjust:exact;print-color-adjust:exact"></div></div></div>`; }).join('')}</div>`;
}

function contHtmlRazones(asi, nombre) {
  const r = contRazonesCalcular(asi, _cont.desde, _cont.hasta, pmHoy()), er = r.e.er;
  const sinDatos = Math.abs(r.activos) < 0.5 && Math.abs(er.ventas) < 0.5;
  if (sinDatos) return '<div class="card" style="opacity:.75">No hay asientos para analizar en este período. Elige otras fechas arriba.</div>';
  const deuda = (v, f) => r.pc >= 0.5 ? f(v) : 'Sin deudas';
  const meses = contRazonesMeses(asi, _cont.hasta), maxV = Math.max(1, ...meses.map(m => m.ventas));
  const alertas = [];
  if (er.neta < 0) alertas.push('El período cerró con pérdida.');
  if (r.corriente !== null && r.corriente < 1) alertas.push('Los activos de corto plazo no alcanzan para pagar las deudas de corto plazo.');
  if (r.patrimonio < 0) alertas.push('El patrimonio es negativo.');
  if (Math.abs(contSaldosA(asi, _cont.hasta)['6102'] || 0) < 0.5 && er.neta > 0) alertas.push('No hay remuneración del propietario registrada (6102): la utilidad y los márgenes no descuentan tu trabajo.');
  if (r.dias < 60) alertas.push('El período tiene ' + r.dias + ' días: ROA, ROE y rotaciones son del período, no anuales.');
  return `<div class="card"><div class="ctitle">Análisis financiero · ${_contEsc(_cont.desde)} a ${_contEsc(_cont.hasta)}</div>
      <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:8px">${[['Ventas netas', er.ventas], ['Utilidad neta', er.neta], ['Activos', r.activos], ['Patrimonio', r.patrimonio], ['Capital de trabajo', r.capTrabajo], ['Caja y bancos', r.efectivo]].map(([n, v]) => _razTarjeta(n, _contMp(v), '', '')).join('')}</div>
      ${alertas.length ? `<ul style="font-size:12px;margin:10px 0 0;padding-left:18px">${alertas.map(a => `<li>${a}</li>`).join('')}</ul>` : ''}</div>`
    + _razGrupo('💧 Liquidez', [
      _razTarjeta('Razón corriente', deuda(r.corriente, _razX), 'Activo corriente ÷ pasivo corriente', _razS(r.corriente, 1.5, 1, true)),
      _razTarjeta('Prueba ácida', deuda(r.acida, _razX), '(Activo corriente − inventarios) ÷ pasivo corriente', _razS(r.acida, 1, 0.7, true)),
      _razTarjeta('Razón de efectivo', deuda(r.caja, _razX), 'Caja y bancos ÷ pasivo corriente', _razS(r.caja, 0.5, 0.2, true))])
    + _razGrupo('🏦 Endeudamiento y solvencia', [
      _razTarjeta('Endeudamiento', _razP(r.deuda), 'Pasivos ÷ activos', _razS(r.deuda, 0.4, 0.6, false)),
      _razTarjeta('Deuda sobre patrimonio', _razP(r.deudaPat), 'Pasivos ÷ patrimonio', r.patrimonio > 0 ? _razS(r.deudaPat, 0.7, 1.5, false) : 'mal'),
      _razTarjeta('Autonomía', _razP(r.autonomia), 'Patrimonio ÷ activos', _razS(r.autonomia, 0.6, 0.4, true))])
    + _razGrupo('📈 Rentabilidad', [
      _razTarjeta('Margen bruto', _razP(r.mBruto), 'Utilidad bruta ÷ ventas', _razS(r.mBruto, 0.4, 0.25, true)),
      _razTarjeta('Margen neto', _razP(r.mNeto), 'Utilidad neta ÷ ventas', _razS(r.mNeto, 0.1, 0.03, true)),
      _razTarjeta('Costo de ventas', _razP(r.cvSV), 'Costo de ventas ÷ ventas', ''),
      _razTarjeta('Gastos operativos', _razP(r.gasSV), 'Gastos ÷ ventas', ''),
      _razTarjeta('ROA', _razP(r.roa), 'Utilidad neta ÷ activos', ''),
      _razTarjeta('ROE', _razP(r.roe), 'Utilidad neta ÷ patrimonio', '')])
    + _razGrupo('🔁 Actividad y ciclo de efectivo', [
      _razTarjeta('Días de inventario', _razD(r.dInv), 'Inventarios ÷ costo de ventas × ' + r.dias, ''),
      _razTarjeta('Días de cobro', _razD(r.dCob), 'Por cobrar ÷ ventas × ' + r.dias, ''),
      _razTarjeta('Días de pago', _razD(r.dPag), 'Proveedores y mano de obra ÷ costo de ventas × ' + r.dias, ''),
      _razTarjeta('Ciclo de efectivo', _razD(r.ciclo), 'Inventario + cobro − pago', ''),
      _razTarjeta('Rotación de inventario', _razX(r.rotInv), 'Costo de ventas ÷ inventarios', ''),
      _razTarjeta('Rotación de activos', _razX(r.rotAct), 'Ventas ÷ activos', '')])
    + `<div class="card"><div class="ctitle">🧩 DuPont · de dónde sale el ROE</div><div style="font-size:14px">Margen neto <b>${_razP(r.mNeto)}</b> × rotación de activos <b>${_razX(r.rotAct)}</b> × apalancamiento <b>${_razX(r.apalanca)}</b> = ROE <b>${_razP(r.roe)}</b></div></div>`
    + `<div class="card"><div class="ctitle">📊 Análisis vertical</div>
      ${_razBarras('Activos (% del total)', [['Caja y bancos', r.efectivo], ['Por cobrar', r.cxc], ['Inventarios', r.inv], ['Otros corrientes', r.ac - r.efectivo - r.cxc - r.inv], ['Equipo y mobiliario (neto)', r.anc]], r.activos)}
      ${_razBarras('Cómo se financian (% del total)', [['Deudas de corto plazo', r.pc], ['Deudas de largo plazo', r.plp], ['Patrimonio', r.patrimonio]], r.activos)}
      ${_razBarras('Resultado (% de las ventas)', [['Costo de ventas', er.cv], ['Gastos operativos', er.gastos], ['Utilidad neta', er.neta]], er.ventas)}</div>`
    + `<div class="card"><div class="ctitle">🗓️ Tendencia mensual</div><div style="overflow-x:auto"><table class="ct-t"><thead><tr><th class="l">Mes</th><th>Ventas</th><th>Utilidad</th><th>Margen neto</th></tr></thead><tbody>${meses.map(m => `<tr><td class="l">${m.ym}<div style="height:5px;width:${Math.max(0, m.ventas / maxV * 100)}%;min-width:2px;background:#b5652f;border-radius:3px;-webkit-print-color-adjust:exact;print-color-adjust:exact"></div></td><td>${_contM(m.ventas)}</td><td>${_contMp(m.neta)}</td><td>${_razP(m.margen)}</td></tr>`).join('')}</tbody></table></div>
      <div style="font-size:11px;opacity:.7;margin-top:6px">Saldos del balance al ${_contEsc(_cont.hasta)}; resultados del período. Los semáforos son referencias generales para orientarte, no reglas.</div></div>`;
}
