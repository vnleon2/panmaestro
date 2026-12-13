// contab_nomina.js — Finanzas · Contabilidad · Nómina y beneficios (prefijo cnm)
// Dos documentos, con número, que se crean, se modifican y se anulan (sin borrar; conservan su número):
//   · NOM-… Nómina: el pago del sueldo a una persona + la provisión de sus beneficios (cargas sociales, aguinaldo, vacaciones, cesantía).
//       Debe 5110 Nómina pagada (tránsito)      / Haber Caja o Banco        (sueldo pagado)
//       Anticipo: si a la persona ya se le adelantó plata (1202 Anticipos de sueldo), el documento la cancela en vez de pagarla otra vez:
//         Debe 5110 / Haber 1202 por el anticipo y Haber Caja o Banco solo por el neto. «Sueldo» es el sueldo total del período (horas × tarifa);
//         el costo nace aquí, una sola vez; el adelanto solo movió plata el día que se dio.
//       Debe 5111 Beneficios de nómina (tránsito) / Haber 2210 Provisión       (beneficios provisionados)
//       y de inmediato, automáticamente, 5110 y 5111 se reparten según el reparto de tiempo de la persona (foto al emitir):
//       productivo → 5105 MOD real · apoyo → 5106 carga fabril real · ventas → 6111 · mercadeo → 6104 · administración → 6112 · ocioso → 6113.
//       Nómina contratada: todo a 5105 (se costea por horas). Las cuentas de tránsito quedan siempre en cero.
//   · PBN-… Pago de beneficios: cuando de verdad se erogan (CCSS, INS, aguinaldo…): Debe 2210 Provisión / Haber Caja o Banco.
// Los asientos NO se guardan: Contabilidad los calcula de estos documentos (anular un documento los quita).
// Tabla cont_nomina (ver sql en el chat / sql_cont_nomina.sql).

const CNM_TIPO_CTA = { productivo: '5105', apoyo: '5106', venta: '6111', mercadeo: '6104', administracion: '6112', ociosa: '6113' };
let _cnm = { docs: [], colabs: [], reparto: [], deps: [], conceptos: [], desde: '', hasta: '', q: '', tipo: '', edit: null, cierre: '', cargado: false };
const _cnmEsc = t => typeof pmEsc === 'function' ? pmEsc(t) : String(t == null ? '' : t);
const _cnmM = n => (typeof pmMoney === 'function' ? pmMoney(Math.round(n)) : '₡' + Math.round(n));

// ── Reglas puras ──
// Distribución del costo de una persona: [{cta, pct}] a partir de su reparto de tiempo
function cnmDistribucion(colab, reparto, deps) {
  if (!colab || colab.nomina_contratada) return [{ cta: '5105', pct: 100 }];
  const m = {};
  (reparto || []).forEach(r => { const d = (deps || []).find(x => x.id === r.depto_id); const cta = CNM_TIPO_CTA[d ? d.tipo : ''] || '6110'; m[cta] = (m[cta] || 0) + (Number(r.pct_tiempo !== undefined ? r.pct_tiempo : r.pct) || 0); });
  const l = Object.entries(m).filter(([, p]) => p > 0).map(([cta, pct]) => ({ cta, pct }));
  return l.length ? l : [{ cta: '5105', pct: 100 }];
}
// Reparte un monto según los porcentajes; el último absorbe el redondeo
function cnmReparte(monto, dist) {
  const tot = dist.reduce((s, x) => s + x.pct, 0) || 100; let acu = 0;
  return dist.map((x, i) => { const v = i === dist.length - 1 ? Math.round((monto - acu) * 100) / 100 : Math.round(monto * x.pct / tot * 100) / 100; acu += v; return { cta: x.cta, v }; });
}
// Asientos de un documento (puro). Un documento anulado no genera nada.
function cnmAsientos(d) {
  const out = [];
  if (!d || d.anulado) return out;
  const f = String(d.fecha).slice(0, 10), caja = d.medio === 'efectivo' ? '1101' : '1102', n = d.numero, quien = d.colaborador_nom ? ' · ' + d.colaborador_nom : '';
  const s = Number(d.sueldo) || 0, b = Number(d.beneficios) || 0;
  if (d.tipo === 'pago_beneficios') { if (b > 0) out.push({ f, tipo: 'directo', det: 'Pago de beneficios ' + n + (d.concepto ? ' · ' + d.concepto : ''), debe: '2210', haber: caja, monto: b }); return out; }
  const dist = Array.isArray(d.distribucion) && d.distribucion.length ? d.distribucion : [{ cta: '5105', pct: 100 }];
  if (s > 0) {
    const a = cnmAnticipo(d);   // parte ya adelantada (1202); lo demás sale de Caja o Banco
    if (a > 0) out.push({ f, tipo: 'directo', det: 'Anticipo de sueldo aplicado ' + n + quien, debe: '5110', haber: '1202', monto: a });
    if (s - a > 0) out.push({ f, tipo: 'directo', det: 'Nómina pagada ' + n + quien, debe: '5110', haber: caja, monto: s - a });
    cnmReparte(s, dist).forEach(x => { if (x.v > 0) out.push({ f, tipo: 'directo', det: 'Distribución de nómina ' + n + quien, debe: x.cta, haber: '5110', monto: x.v }); });
  }
  if (b > 0) {
    out.push({ f, tipo: 'directo', det: 'Provisión de beneficios ' + n + quien, debe: '5111', haber: '2210', monto: b });
    cnmReparte(b, dist).forEach(x => { if (x.v > 0) out.push({ f, tipo: 'directo', det: 'Distribución de beneficios ' + n + quien, debe: x.cta, haber: '5111', monto: x.v }); });
  }
  return out;
}
// Lo que sale de Caja por un documento (para el libro de Caja)
function cnmSalidaCaja(d) { return !d || d.anulado ? 0 : d.tipo === 'pago_beneficios' ? (Number(d.beneficios) || 0) : (Number(d.sueldo) || 0) - cnmAnticipo(d); }
// Anticipo que el documento cancela contra el sueldo (nunca más que el sueldo)
function cnmAnticipo(d) { return !d || d.tipo === 'pago_beneficios' ? 0 : Math.min(Math.max(Number(d.anticipo) || 0, 0), Number(d.sueldo) || 0); }
function cnmSiguienteNumero(docs, tipo) {
  const pre = tipo === 'pago_beneficios' ? 'PBN' : 'NOM';
  const mx = docs.filter(d => String(d.numero).startsWith(pre + '-')).reduce((a, d) => Math.max(a, parseInt(String(d.numero).slice(4), 10) || 0), 0);
  return pre + '-' + String(mx + 1).padStart(7, '0');
}
function cnmBeneficiosDefecto(colab, conceptos) {
  const total = (conceptos || []).filter(c => c.activo !== false).reduce((s, c) => s + (c.tipo === 'pct' ? Number(colab.sueldo_base) * Number(c.valor) / 100 : Number(c.valor)), 0);
  return Math.max(0, Math.round(total - Number(colab.sueldo_base)));
}

// ── Carga y pantalla ──
async function cnmInit() {
  const root = document.getElementById('contnom-root'); if (!root) return;
  if (!pmDB.disponible()) { pmToast('Sin conexión Supabase', 'err'); return; }
  const hoy = pmHoy();
  if (!_cnm.desde) { _cnm.desde = hoy.slice(0, 8) + '01'; _cnm.hasta = hoy; }
  root.innerHTML = '<div class="ph"><span class="ph-icon">⏳</span>Cargando…</div>';
  try {
    const [docs, col, rep, deps, con, cfg] = await Promise.all([pmDB.get('cont_nomina'), pmDB.get('cost_colaboradores'), pmDB.get('cost_colab_depto'), pmDB.get('cost_departamentos'), pmDB.get('cost_conceptos_nomina'), pmDB.get('cont_config').catch(() => [])]);
    _cnm.docs = docs || []; _cnm.colabs = (col || []).filter(c => c.activo !== false); _cnm.reparto = rep || []; _cnm.deps = deps || []; _cnm.conceptos = con || [];
    const c = (cfg || []).find(x => x.clave === 'cierre_hasta'); _cnm.cierre = c ? c.valor || '' : '';
    _cnm.cargado = true;
  } catch (e) { root.innerHTML = '<div class="ph">No se pudo cargar: ' + _cnmEsc(e.message) + ' (¿corriste el SQL de cont_nomina?)</div>'; return; }
  cnmRender();
}
function cnmSet(k, v) { _cnm[k] = v; cnmRender(); }
const _cnmCerrado = f => !!_cnm.cierre && String(f) <= _cnm.cierre;
function _cnmSaldoProvision() { return _cnm.docs.filter(d => !d.anulado).reduce((s, d) => s + (d.tipo === 'pago_beneficios' ? -(Number(d.beneficios) || 0) : (Number(d.beneficios) || 0)), 0); }

function cnmRender() {
  const root = document.getElementById('contnom-root'); if (!root) return;
  const e = _cnm.edit, ed = e ? _cnm.docs.find(d => d.id === e) : null;
  const q = String(_cnm.q || '').toLowerCase();
  const lista = _cnm.docs.filter(d => String(d.fecha).slice(0, 10) >= _cnm.desde && String(d.fecha).slice(0, 10) <= _cnm.hasta && (!_cnm.tipo || d.tipo === _cnm.tipo) &&
    (!q || (d.numero + ' ' + (d.colaborador_nom || '') + ' ' + (d.concepto || '')).toLowerCase().includes(q))).sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)) || String(b.numero).localeCompare(String(a.numero)));
  const vig = lista.filter(d => !d.anulado);
  const tS = vig.reduce((s, d) => s + (d.tipo === 'nomina' ? Number(d.sueldo) || 0 : 0), 0), tB = vig.reduce((s, d) => s + (d.tipo === 'nomina' ? Number(d.beneficios) || 0 : 0), 0), tP = vig.reduce((s, d) => s + (d.tipo === 'pago_beneficios' ? Number(d.beneficios) || 0 : 0), 0);
  const tipoSel = ed ? ed.tipo : (document.getElementById('cnm-tipo') || {}).value || 'nomina';
  const colOpts = _cnm.colabs.map(c => `<option value="${c.id}" ${ed && ed.colaborador_id === c.id ? 'selected' : ''}>${_cnmEsc(c.codigo + ' · ' + c.nombre)}${c.nomina_contratada ? ' (contratada)' : ''}</option>`).join('');
  const st = '<style>.cn-t{border-collapse:collapse;width:100%;font-size:12px}.cn-t th{padding:6px 8px;text-align:right;font-size:11px;border-bottom:1px solid var(--bdr);white-space:nowrap}.cn-t td{padding:5px 8px;text-align:right;border-bottom:1px solid var(--bdr)}.cn-t th.l,.cn-t td.l{text-align:left}.cn-off{opacity:.45;text-decoration:line-through}.cn-k{display:flex;flex-wrap:wrap;gap:10px;margin:8px 0}.cn-k div{flex:1 1 150px;border:1px solid var(--bdr);border-radius:8px;padding:8px 10px}.cn-k small{display:block;font-size:10px;opacity:.7;text-transform:uppercase}.cn-k b{font-size:16px}</style>';
  const form = `<div class="card"><div class="ctitle">${ed ? '✏️ Modificando ' + _cnmEsc(ed.numero) : 'Nuevo documento'}</div>
    <div class="row"><div class="col"><label>Documento</label><select id="cnm-tipo" ${ed ? 'disabled' : ''} onchange="cnmRender()"><option value="nomina" ${tipoSel === 'nomina' ? 'selected' : ''}>Nómina (pago de sueldo + provisión de beneficios)</option><option value="pago_beneficios" ${tipoSel === 'pago_beneficios' ? 'selected' : ''}>Pago de beneficios (cargas, aguinaldo, vacaciones…)</option></select></div>
      <div class="col"><label>Fecha</label><input type="date" id="cnm-f" value="${_cnmEsc(ed ? String(ed.fecha).slice(0, 10) : pmHoy())}"></div>
      <div class="col"><label>Sale de</label><select id="cnm-met"><option value="sinpe" ${ed && ed.medio === 'sinpe' || !ed ? 'selected' : ''}>Banco / SINPE</option><option value="efectivo" ${ed && ed.medio === 'efectivo' ? 'selected' : ''}>Efectivo</option></select></div></div>
    ${tipoSel === 'nomina' ? `<div class="row"><div class="col" style="flex:2"><label>Colaborador</label><select id="cnm-col" onchange="cnmDefectos();cnmPreview()" ${ed ? 'disabled' : ''}><option value="">— Elegir —</option>${colOpts}</select></div>
      <div class="col"><label>Horas trabajadas (contratada)</label><input type="number" id="cnm-h" min="0" step="0.25" value="${ed && Number(ed.horas) ? Number(ed.horas) : ''}" oninput="cnmDefectosHoras()"></div>
      <div class="col"><label>Sueldo del período (₡)</label><input type="number" id="cnm-s" min="0" step="1" value="${ed ? Number(ed.sueldo) : ''}" oninput="cnmPreview()"></div>
      <div class="col"><label>Anticipos que se descuentan (₡)</label><input type="number" id="cnm-a" min="0" step="1" value="${ed ? Number(ed.anticipo) || 0 : ''}" oninput="cnmPreview()"></div>
      <div class="col"><label>Beneficios provisionados (₡)</label><input type="number" id="cnm-b" min="0" step="1" value="${ed ? Number(ed.beneficios) : ''}" oninput="cnmPreview()"></div></div>
      <div id="cnm-prev" style="font-size:12px;margin-top:6px"></div>`
    : `<div class="row"><div class="col" style="flex:2"><label>Concepto</label><input type="text" id="cnm-c" placeholder="CCSS, INS, aguinaldo…" value="${_cnmEsc(ed ? ed.concepto || '' : '')}"></div>
      <div class="col"><label>Monto pagado (₡)</label><input type="number" id="cnm-m" min="0" step="1" value="${ed ? Number(ed.beneficios) : ''}"></div></div>
      <div style="font-size:12px;margin-top:6px">Saldo de la provisión de beneficios: <b>${_cnmM(_cnmSaldoProvision())}</b></div>`}
    <div style="margin-top:8px"><button class="btn btn-gold" onclick="cnmGuardar()">${ed ? 'Guardar cambios' : 'Emitir documento'}</button> ${ed ? '<button class="btn btn-out" onclick="cnmSet(\'edit\',null)">Cancelar</button>' : ''}
      <span style="font-size:11px;opacity:.7">El sueldo y los beneficios pasan por cuentas de tránsito y se reparten solos según el reparto de tiempo de la persona.</span></div></div>`;
  const filtros = `<div class="card"><div class="ctitle">Documentos</div><div class="row">
    <div class="col"><label>Desde</label><input type="date" value="${_cnm.desde}" onchange="cnmSet('desde',this.value)"></div><div class="col"><label>Hasta</label><input type="date" value="${_cnm.hasta}" onchange="cnmSet('hasta',this.value)"></div>
    <div class="col"><label>Tipo</label><select onchange="cnmSet('tipo',this.value)"><option value="">Todos</option><option value="nomina" ${_cnm.tipo === 'nomina' ? 'selected' : ''}>Nómina</option><option value="pago_beneficios" ${_cnm.tipo === 'pago_beneficios' ? 'selected' : ''}>Pago de beneficios</option></select></div>
    <div class="col"><label>Buscar</label><input type="text" value="${_cnmEsc(_cnm.q)}" placeholder="Número, persona, concepto…" onchange="cnmSet('q',this.value)"></div></div>
    <div class="cn-k"><div><small>Sueldos del período</small><b>${_cnmM(tS)}</b></div><div><small>Beneficios provisionados</small><b>${_cnmM(tB)}</b></div><div><small>Beneficios pagados</small><b>${_cnmM(tP)}</b></div><div><small>Saldo de la provisión (a hoy)</small><b>${_cnmM(_cnmSaldoProvision())}</b></div></div>
    <div style="overflow-x:auto"><table class="cn-t"><thead><tr><th class="l">Número</th><th class="l">Fecha</th><th class="l">Documento</th><th class="l">Persona / concepto</th><th>Sueldo</th><th>Anticipo</th><th>Beneficios</th><th class="l">Sale de</th><th class="l">Estado</th><th></th></tr></thead><tbody>` +
    (lista.map(d => `<tr class="${d.anulado ? 'cn-off' : ''}"><td class="l">${_cnmEsc(d.numero)}</td><td class="l">${_cnmEsc(String(d.fecha).slice(0, 10))}</td><td class="l">${d.tipo === 'nomina' ? 'Nómina' : 'Pago de beneficios'}</td><td class="l">${_cnmEsc(d.tipo === 'nomina' ? (d.colaborador_nom || '') + (Number(d.horas) > 0 ? ' · ' + Number(d.horas) + ' h' : '') : d.concepto || '')}</td><td>${d.tipo === 'nomina' ? _cnmM(d.sueldo) : ''}</td><td>${d.tipo === 'nomina' && cnmAnticipo(d) > 0 ? _cnmM(cnmAnticipo(d)) : ''}</td><td>${_cnmM(d.beneficios)}</td><td class="l">${d.medio === 'efectivo' ? 'Efectivo' : 'Banco / SINPE'}</td><td class="l">${d.anulado ? 'Anulado' + (d.anulado_motivo ? ' · ' + _cnmEsc(d.anulado_motivo) : '') : 'Vigente'}</td>` +
      `<td style="white-space:nowrap">${d.anulado ? '' : `<button class="btn btn-sm btn-out" onclick="cnmEditar('${d.id}')">Modificar</button> <button class="btn btn-sm btn-out" onclick="cnmAnular('${d.id}')">Anular</button>`}</td></tr>`).join('') || '<tr><td colspan="10" style="text-align:center;opacity:.6;padding:14px">Sin documentos en el período</td></tr>') + '</tbody></table></div></div>';
  root.innerHTML = st + form + filtros;
  if (tipoSel === 'nomina') cnmPreview();
}
function _cnmColab() { const id = (document.getElementById('cnm-col') || {}).value; return _cnm.colabs.find(c => c.id === id) || (_cnm.edit ? _cnm.colabs.find(c => c.id === (_cnm.docs.find(d => d.id === _cnm.edit) || {}).colaborador_id) : null) || null; }
function cnmDefectos() {
  const c = _cnmColab(); if (!c) return;
  if (c.nomina_contratada) { cnmDefectosHoras(); return; }   // contratada: se paga por horas trabajadas, no el mes completo
  const s = document.getElementById('cnm-s'), b = document.getElementById('cnm-b');
  if (s && !s.value) s.value = Math.round(Number(c.sueldo_base) || 0);
  if (b && !b.value) b.value = cnmBeneficiosDefecto(c, _cnm.conceptos);
}
// Nómina contratada: lo que se paga es tarifa por hora × horas trabajadas (la tarifa ya trae los beneficios: costo cargado ÷ 190,67 h).
// Sueldo y beneficios del documento son esa misma cantidad dividida en sus dos partes, proporcional a las horas del período.
const CNM_HORAS_LEGALES = typeof CST_HORAS_LEGALES !== 'undefined' ? CST_HORAS_LEGALES : 190.67;
function cnmDefectosHoras() {
  const c = _cnmColab(); if (!c || !c.nomina_contratada) return;
  const s = document.getElementById('cnm-s'), b = document.getElementById('cnm-b'), h = Number((document.getElementById('cnm-h') || {}).value) || 0;
  if (!s || !b) return;
  if (!(h > 0)) { s.value = ''; b.value = ''; cnmPreview(); return; }
  const f = h / CNM_HORAS_LEGALES;
  s.value = Math.round((Number(c.sueldo_base) || 0) * f);
  b.value = Math.round(cnmBeneficiosDefecto(c, _cnm.conceptos) * f);
  cnmPreview();
}
function cnmPreview() {
  const el = document.getElementById('cnm-prev'); if (!el) return;
  const c = _cnmColab(), s = Number((document.getElementById('cnm-s') || {}).value) || 0, b = Number((document.getElementById('cnm-b') || {}).value) || 0, an = Math.min(Number((document.getElementById('cnm-a') || {}).value) || 0, s);
  if (!c) { el.innerHTML = '<span style="opacity:.6">Elige al colaborador para ver cómo se reparte.</span>'; return; }
  const ed = _cnm.edit ? _cnm.docs.find(d => d.id === _cnm.edit) : null;
  const dist = ed && Array.isArray(ed.distribucion) && ed.distribucion.length ? ed.distribucion : cnmDistribucion(c, _cnm.reparto.filter(r => r.colaborador_id === c.id), _cnm.deps);
  const rs = cnmReparte(s, dist), rb = cnmReparte(b, dist), nom = {}; (typeof _cont !== 'undefined' && _cont.cuentas ? _cont.cuentas : []).forEach(x => { nom[x.codigo] = x.nombre; });
  el.innerHTML = `<b>Se reparte así</b>${c.nomina_contratada ? ' (nómina contratada: todo a mano de obra directa)' : ''}: ` + dist.map((x, i) => `${_cnmEsc(x.cta)} ${_cnmEsc(nom[x.cta] || '')} ${Math.round(x.pct * 100) / 100} % → sueldo ${_cnmM(rs[i].v)}${b > 0 ? ' + beneficios ' + _cnmM(rb[i].v) : ''}`).join(' · ') + (s > 0 ? `<br><b>Sale de ${document.getElementById('cnm-met') && document.getElementById('cnm-met').value === 'efectivo' ? 'Efectivo' : 'Banco / SINPE'}:</b> ${_cnmM(s - an)}${an > 0 ? ' (sueldo ' + _cnmM(s) + ' − anticipo ya entregado ' + _cnmM(an) + ')' : ''}` : '');
}
function cnmEditar(id) { const d = _cnm.docs.find(x => x.id === id); if (!d) return; if (_cnmCerrado(String(d.fecha).slice(0, 10))) { pmToast('Ese mes está cerrado (hasta ' + _cnm.cierre + '): reábrelo para modificar', 'err'); return; } _cnm.edit = id; cnmRender(); window.scrollTo && window.scrollTo(0, 0); }
async function cnmGuardar() {
  const ed = _cnm.edit ? _cnm.docs.find(d => d.id === _cnm.edit) : null;
  const tipo = ed ? ed.tipo : document.getElementById('cnm-tipo').value, f = document.getElementById('cnm-f').value, medio = document.getElementById('cnm-met').value;
  if (!f) { pmToast('Falta la fecha', 'err'); return; }
  if (_cnmCerrado(f)) { pmToast('Ese mes está cerrado (hasta ' + _cnm.cierre + ')', 'err'); return; }
  let datos;
  if (tipo === 'nomina') {
    const c = _cnmColab(); if (!c) { pmToast('Elige al colaborador', 'err'); return; }
    const s = Number(document.getElementById('cnm-s').value) || 0, b = Number(document.getElementById('cnm-b').value) || 0, an = Number(document.getElementById('cnm-a').value) || 0;
    if (!(s > 0) && !(b > 0)) { pmToast('Indica el sueldo o los beneficios', 'err'); return; }
    if (an < 0 || an > s) { pmToast('El anticipo que se descuenta no puede ser mayor que el sueldo del período', 'err'); return; }
    const hs = Number((document.getElementById('cnm-h') || {}).value) || 0;
    if (c.nomina_contratada && !(hs > 0)) { pmToast('Nómina contratada: indica las horas trabajadas (se paga tarifa × horas)', 'err'); return; }
    datos = { tipo, fecha: f, colaborador_id: c.id, colaborador_nom: c.nombre, sueldo: s, anticipo: an, horas: hs, beneficios: b, medio, distribucion: ed && ed.distribucion ? ed.distribucion : cnmDistribucion(c, _cnm.reparto.filter(r => r.colaborador_id === c.id), _cnm.deps) };
  } else {
    const m = Number(document.getElementById('cnm-m').value) || 0, conc = document.getElementById('cnm-c').value.trim();
    if (!(m > 0)) { pmToast('Indica el monto pagado', 'err'); return; }
    if (!ed && m > _cnmSaldoProvision() + 0.5 && !confirm('El pago (' + _cnmM(m) + ') supera el saldo de la provisión (' + _cnmM(_cnmSaldoProvision()) + ').\n¿Emitirlo de todos modos?')) return;
    datos = { tipo, fecha: f, concepto: conc, sueldo: 0, beneficios: m, medio };
  }
  try {
    if (ed) { await pmDB.update('cont_nomina', ed.id, Object.assign({}, datos, { updated_at: new Date().toISOString() })); pmToast('Documento ' + ed.numero + ' modificado'); }
    else { const numero = cnmSiguienteNumero(_cnm.docs, tipo); await pmDB.insert('cont_nomina', Object.assign({ numero }, datos), false); pmToast('Documento ' + numero + ' emitido'); }
    _cnm.edit = null; await cnmInit();
  } catch (e) { pmToast('No se guardó: ' + e.message, 'err'); }
}
async function cnmAnular(id) {
  const d = _cnm.docs.find(x => x.id === id); if (!d) return;
  if (_cnmCerrado(String(d.fecha).slice(0, 10))) { pmToast('Ese mes está cerrado (hasta ' + _cnm.cierre + '): reábrelo para anular', 'err'); return; }
  const motivo = prompt('Motivo de la anulación de ' + d.numero + ':'); if (!motivo) return;
  try { await pmDB.update('cont_nomina', id, { anulado: true, anulado_motivo: motivo, anulado_at: new Date().toISOString() }); pmToast(d.numero + ' anulado'); await cnmInit(); }
  catch (e) { pmToast('No se guardó: ' + e.message, 'err'); }
}
