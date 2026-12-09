// presupuesto_parametros.js — Finanzas · Módulo de presupuesto · Políticas y parámetros (prefijo ppp)
//
// Qué hace (entrega 1)
//   1) Budget reviews: registra cuándo se revisó el presupuesto (V1 original, V2, V3…), qué componentes se
//      revisaron y desde qué mes rige. La decisión de revisar es gerencial: el sistema no valida ni aprueba,
//      solo deja constancia. Anular no borra: conserva el número y el motivo. Calendario de reviews programadas.
//   2) Precios de materias primas por trimestre: parámetro dinámico que se fija cada trimestre. El presupuesto
//      de materiales (Compras de materiales) valora cada mes con el precio de SU trimestre; si el trimestre no
//      tiene precio usa el último fijado antes, y si no hay ninguno, el precio actual del maestro de ingredientes.
//   3) Políticas del presupuesto: días de cobro y de pago, efectivo mínimo, días de inventario por materia prima.
//
// Tablas: sql_presupuesto_parametros.sql (pres_revision, pres_review_prog, pres_precio_mp, pres_politica, pres_politica_mp).
// Esta entrega NO copia ni congela las matrices del presupuesto: eso va en la siguiente (versiones de cada componente).

const PPP_MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const PPP_COMPONENTES = ['Ventas', 'Nómina', 'Gastos de fábrica', 'Gastos de venta', 'Gastos de mercadeo', 'Gastos administrativos', 'Precios de materias primas', 'Políticas'];
const PPP_POLITICAS = [
  { k: 'review_meses', t: 'Frecuencia habitual de la budget review', u: 'meses', ayuda: 'Por práctica suele ser semestral (6). Solo orienta el calendario.' },
  { k: 'cxc_dias', t: 'Días de cobro (cuentas por cobrar)', u: 'días', ayuda: 'Hoy se vende al contado: 0.' },
  { k: 'cxp_dias', t: 'Días de pago a proveedores (cuentas por pagar)', u: 'días', ayuda: 'Hoy las compras son al contado: 0.' },
  { k: 'efectivo_min', t: 'Efectivo mínimo a mantener', u: '₡', ayuda: 'Colchón de caja que el flujo de caja presupuestado debe respetar.' },
  { k: 'inv_mp_dias', t: 'Inventario de materias primas por defecto', u: 'días', ayuda: 'Se aplica a las materias primas que no tengan su propia política abajo.' }
];
const _PPP_INP = 'padding:5px 8px;background:var(--sf);border:1px solid var(--border);border-radius:6px;color:var(--cream);font-size:12px';
const _PPP_CEL = 'padding:4px 8px;border-bottom:1px solid #E2E8F0;font-size:12px';

let _pppTab = 'rev';          // rev | pre | pol
let _pppAnio = new Date().getFullYear();
let _pppTri = Math.ceil((new Date().getMonth() + 1) / 3);
let _pppRev = [], _pppProg = [], _pppPrecios = [], _pppPol = [], _pppPolMp = [];
let _pppSinTabla = false;
let _pppNuevaRev = false;

// ═══════════════════════════════════════════════════════════
// FUNCIONES PURAS (se prueban sin pantalla)
// ═══════════════════════════════════════════════════════════

// 'AAAA-MM' → { anio, tri }
function pppTrimestreDe(ym) {
  const m = /^(\d{4})-(\d{2})/.exec(ym || '');
  if (!m) return null;
  return { anio: Number(m[1]), tri: Math.ceil(Number(m[2]) / 3) };
}

// (anio, tri) retrocede n trimestres
function pppTriAtras(anio, tri, n) {
  const idx = anio * 4 + (tri - 1) - n;
  return { anio: Math.floor(idx / 4), tri: (idx % 4 + 4) % 4 + 1 };
}

function pppClaveTri(nombre, anio, tri) { return nombre + '|' + anio + '|' + tri; }

// Índice de precios: Map nombre|anio|tri → ₡ por gramo
function pppIndexarPrecios(filas) {
  const idx = new Map();
  (filas || []).forEach(f => {
    const p = Number(f.precio), q = Number(f.qty);
    if (p > 0 && q > 0) idx.set(pppClaveTri(f.ingrediente, Number(f.anio), Number(f.trimestre)), p / q);
  });
  return idx;
}

// ₡/g de una materia prima en un mes: precio de su trimestre; si no hay, el último trimestre anterior con precio
// (hasta 8 trimestres atrás); si tampoco, el del maestro (cpgMaestro). Devuelve { cpg, origen: 'trimestre'|'anterior'|'maestro' }
function pppBuscarPrecio(idx, nombre, ym, cpgMaestro) {
  const t = pppTrimestreDe(ym);
  if (t && idx) {
    for (let n = 0; n <= 8; n++) {
      const a = pppTriAtras(t.anio, t.tri, n);
      const v = idx.get(pppClaveTri(nombre, a.anio, a.tri));
      if (v > 0) return { cpg: v, origen: n === 0 ? 'trimestre' : 'anterior' };
    }
  }
  return { cpg: Number(cpgMaestro) || 0, origen: 'maestro' };
}

// Próxima versión de un año (cuenta también las anuladas: el número no se reutiliza)
function pppSiguienteVersion(revs, anio) {
  return (revs || []).filter(r => Number(r.anio) === Number(anio)).reduce((m, r) => Math.max(m, Number(r.version) || 0), 0) + 1;
}

// Primera review programada pendiente desde hoy (AAAA-MM-DD). Devuelve { fila, dias } o null
function pppProxima(prog, hoy) {
  const pend = (prog || []).filter(p => !p.hecha && String(p.fecha) >= hoy).sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)));
  if (!pend.length) return null;
  const d = Math.round((new Date(pend[0].fecha + 'T00:00:00') - new Date(hoy + 'T00:00:00')) / 86400000);
  return { fila: pend[0], dias: d };
}

// ═══════════════════════════════════════════════════════════
// CARGA
// ═══════════════════════════════════════════════════════════

async function _pppGet(tabla, select) {
  try { return (await pmDB.get(tabla, {}, select || '*')) || []; }
  catch (e) {
    if (/42P01|does not exist|relation|schema cache/i.test(e.message || '')) _pppSinTabla = true;
    else console.warn('[ppp] ' + tabla, e.message);
    return [];
  }
}

// La usa Compras de materiales (y cualquier otro presupuesto que valore materias primas)
let _pppIdxPrecios = new Map();
async function pppCargarPrecios() {
  _pppPrecios = await _pppGet('pres_precio_mp');
  _pppIdxPrecios = pppIndexarPrecios(_pppPrecios);
  return _pppIdxPrecios;
}
function pppCpgMes(nombre, ym, cpgMaestro) { return pppBuscarPrecio(_pppIdxPrecios, nombre, ym, cpgMaestro); }

async function pppCargarTodo() {
  _pppSinTabla = false;
  const [rev, prog, pre, pol, polmp] = await Promise.all([
    _pppGet('pres_revision', '*&order=anio.desc,version.desc&limit=500'),
    _pppGet('pres_review_prog', '*&order=fecha.asc&limit=500'),
    _pppGet('pres_precio_mp', '*&limit=5000'),
    _pppGet('pres_politica'),
    _pppGet('pres_politica_mp', '*&limit=2000')
  ]);
  _pppRev = rev; _pppProg = prog; _pppPrecios = pre; _pppPol = pol; _pppPolMp = polmp;
  _pppIdxPrecios = pppIndexarPrecios(pre);
}

function _pppIngs() {
  const o = (typeof G !== 'undefined' && G && G.ingredientes) ? G.ingredientes : {};
  return Object.keys(o).sort((a, b) => a.localeCompare(b, 'es')).map(n => ({ nombre: n, price: Number(o[n].price) || 0, qty: Number(o[n].qty) || 0 }));
}

// ═══════════════════════════════════════════════════════════
// PANTALLA
// ═══════════════════════════════════════════════════════════

async function pppInit() {
  const el = document.getElementById('ppp-main');
  if (!el) return;
  el.innerHTML = '<div class="card" style="color:var(--cream2)">Cargando…</div>';
  await pppCargarTodo();
  pppRender();
}

function pppSetTab(t) { _pppTab = t; _pppNuevaRev = false; pppRender(); }
function pppSetAnio(v) { const a = parseInt(v, 10); if (a >= 2000 && a <= 2100) { _pppAnio = a; pppRender(); } }
function pppSetTri(t) { _pppTri = t; pppRender(); }

function pppRender() {
  const el = document.getElementById('ppp-main');
  if (!el) return;
  if (_pppSinTabla) {
    el.innerHTML = `<div class="card" style="border-color:var(--amber,#B45309)"><div style="font-weight:600">Falta crear las tablas</div>
      <div style="font-size:12px;margin-top:4px">Corre <code>sql_presupuesto_parametros.sql</code> en Supabase (SQL Editor) y vuelve a abrir esta pantalla.</div></div>`;
    return;
  }
  const tab = (k, t) => `<button class="btn btn-sm ${_pppTab === k ? 'btn-gold' : 'btn-out'}" onclick="pppSetTab('${k}')">${t}</button>`;
  const anio = `<label style="font-size:12px">Año <input type="number" value="${_pppAnio}" min="2000" max="2100" style="width:80px;${_PPP_INP}" onchange="pppSetAnio(this.value)"></label>`;
  const cuerpo = _pppTab === 'rev' ? _pppHtmlRev() : _pppTab === 'pre' ? _pppHtmlPre() : _pppHtmlPol();
  el.innerHTML = `<div class="card" style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
      ${tab('rev', '📅 Budget review')} ${tab('pre', '🌾 Precios por trimestre')} ${tab('pol', '📐 Políticas')}
      <span style="flex:1"></span>${_pppTab === 'pol' ? '' : anio}
    </div>${cuerpo}`;
}

// ── 1. Budget review ─────────────────────────────────────────
function _pppFecha(f) { const [y, m, d] = String(f).slice(0, 10).split('-'); return d + '/' + m + '/' + y; }
function _pppMesTxt(f) { const [y, m] = String(f).slice(0, 7).split('-'); return PPP_MESES[Number(m) - 1] + ' ' + y; }

function _pppHtmlRev() {
  const hoy = pmHoy();
  const revs = _pppRev.filter(r => Number(r.anio) === _pppAnio);
  const vig = revs.filter(r => !r.anulada).sort((a, b) => b.version - a.version)[0];
  const prx = pppProxima(_pppProg, hoy);
  const stat = (t, v, s) => `<div class="stat"><div class="stat-lbl">${t}</div><div class="stat-val" style="font-size:17px">${v}</div>${s ? `<div class="stat-sub">${s}</div>` : ''}</div>`;
  const stats = `<div class="stats" style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:10px">` +
    stat('Versión vigente ' + _pppAnio, vig ? 'V' + vig.version : '—', vig ? (vig.tipo === 'original' ? 'presupuesto original' : 'revisión del ' + _pppFecha(vig.fecha)) : 'sin registrar') +
    stat('Reviews registradas', String(revs.filter(r => !r.anulada && r.tipo === 'revision').length), 'en ' + _pppAnio) +
    stat('Próxima review', prx ? _pppFecha(prx.fila.fecha) : '—', prx ? (prx.dias === 0 ? 'hoy' : 'en ' + prx.dias + ' día' + (prx.dias === 1 ? '' : 's')) : 'ninguna programada') + `</div>`;

  const hist = revs.length ? revs.map(r => {
    const tag = r.tipo === 'original' ? 'Original' : 'Revisión';
    return `<div class="item-row" style="align-items:flex-start;${r.anulada ? 'opacity:.55' : ''}">
      <div style="width:42px;font-weight:700">V${r.version}</div>
      <div style="flex:1;min-width:0">
        <div style="font-weight:600">${tag} · ${_pppFecha(r.fecha)} · rige desde ${_pppMesTxt(r.rige_desde)} ${r.anulada ? '<span style="color:#B91C1C;font-size:11px">ANULADA</span>' : ''}</div>
        <div style="font-size:11px;color:var(--cream2)">${(r.componentes || []).length ? pmEsc((r.componentes || []).join(' · ')) : 'Presupuesto completo'}</div>
        ${r.nota ? `<div style="font-size:12px;margin-top:2px">${pmEsc(r.nota)}</div>` : ''}
        ${r.anulada && r.motivo_anulacion ? `<div style="font-size:11px;color:#B91C1C">Motivo: ${pmEsc(r.motivo_anulacion)}</div>` : ''}
      </div>
      ${r.anulada ? '' : `<button class="btn btn-out btn-sm" onclick="pppAnularRev('${r.id}')">Anular</button>`}
    </div>`;
  }).join('') : `<div style="color:var(--cream2);font-size:12px;padding:8px">Todavía no hay versiones de ${_pppAnio}. Registra el presupuesto original (V1) cuando quede listo.</div>`;

  const sigV = pppSiguienteVersion(_pppRev, _pppAnio);
  const orig = sigV === 1;
  const mesIni = orig ? _pppAnio + '-01' : (hoy.slice(0, 4) === String(_pppAnio) ? hoy.slice(0, 7) : _pppAnio + '-01');
  const form = _pppNuevaRev ? `<div class="card" style="border-color:var(--gold)">
      <div style="font-weight:600;margin-bottom:6px">${orig ? 'Registrar presupuesto original (V1)' : 'Registrar budget review (V' + sigV + ')'}</div>
      <div style="font-size:11px;color:var(--cream2);margin-bottom:6px">Es una constancia: la decisión es gerencial y el sistema no valida cifras. Los meses ya cerrados no se tocan.</div>
      <div style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:8px">${PPP_COMPONENTES.map((c, i) => `<label style="font-size:12px"><input type="checkbox" id="ppp-c-${i}" ${orig ? 'checked' : ''}> ${pmEsc(c)}</label>`).join('')}</div>
      <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-bottom:8px">
        <label style="font-size:12px">Fecha <input type="date" id="ppp-r-fecha" value="${hoy}" style="${_PPP_INP}"></label>
        <label style="font-size:12px">Rige desde <input type="month" id="ppp-r-rige" value="${mesIni}" style="${_PPP_INP}"></label>
        <input type="text" id="ppp-r-nota" placeholder="Nota (motivo de la revisión)" style="flex:1;min-width:200px;${_PPP_INP}">
      </div>
      <button class="btn btn-gold btn-sm" onclick="pppGuardarRev()">Guardar V${sigV}</button>
      <button class="btn btn-out btn-sm" onclick="_pppNuevaRev=false;pppRender()">Cancelar</button>
    </div>` : '';

  const prog = _pppProg.filter(p => Number(p.anio) === _pppAnio);
  const progHtml = prog.length ? prog.map(p => `<div class="item-row" style="${p.hecha ? 'opacity:.55' : ''}">
      <div style="width:90px;font-weight:600">${_pppFecha(p.fecha)}</div>
      <div style="flex:1;min-width:0"><span style="font-size:12px">${pmEsc(p.tipo)}</span> ${p.nota ? '· <span style="font-size:12px">' + pmEsc(p.nota) + '</span>' : ''}</div>
      ${p.hecha ? '<span style="font-size:11px;color:var(--cream2)">hecha</span>' : `<button class="btn btn-out btn-sm" onclick="pppProgHecha('${p.id}')">Marcar hecha</button>`}
      <button class="btn btn-out btn-sm" onclick="pppProgQuitar('${p.id}')">Quitar</button>
    </div>`).join('') : `<div style="color:var(--cream2);font-size:12px;padding:8px">No hay reviews programadas para ${_pppAnio}.</div>`;

  return stats + `<div class="card">
      <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px"><div style="font-weight:600;flex:1">Versiones del presupuesto ${_pppAnio}</div>
        ${_pppNuevaRev ? '' : `<button class="btn btn-gold btn-sm" onclick="_pppNuevaRev=true;pppRender()">${orig ? '+ Registrar original (V1)' : '+ Registrar budget review'}</button>`}</div>
      ${hist}</div>${form}
    <div class="card">
      <div style="font-weight:600;margin-bottom:6px">Calendario de reviews ${_pppAnio}</div>${progHtml}
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:8px">
        <input type="date" id="ppp-p-fecha" style="${_PPP_INP}">
        <select id="ppp-p-tipo" style="${_PPP_INP}"><option value="semestral">semestral</option><option value="trimestral">trimestral</option><option value="otra">otra</option></select>
        <input type="text" id="ppp-p-nota" placeholder="Nota" style="flex:1;min-width:160px;${_PPP_INP}">
        <button class="btn btn-out btn-sm" onclick="pppProgAgregar()">+ Programar</button>
      </div></div>`;
}

async function pppGuardarRev() {
  const fecha = (document.getElementById('ppp-r-fecha') || {}).value;
  const rige = (document.getElementById('ppp-r-rige') || {}).value;
  const nota = ((document.getElementById('ppp-r-nota') || {}).value || '').trim();
  if (!fecha || !/^\d{4}-\d{2}$/.test(rige || '')) { pmToast('Indica la fecha y el mes desde el que rige', 'err'); return; }
  const comps = PPP_COMPONENTES.filter((c, i) => (document.getElementById('ppp-c-' + i) || {}).checked);
  if (!comps.length) { pmToast('Marca al menos un componente revisado', 'err'); return; }
  const ver = pppSiguienteVersion(_pppRev, _pppAnio);
  try {
    await pmDB.insert('pres_revision', { anio: _pppAnio, version: ver, tipo: ver === 1 ? 'original' : 'revision', componentes: comps, rige_desde: rige + '-01', fecha, nota: nota || null });
    pmToast('V' + ver + ' registrada ✓');
    _pppNuevaRev = false;
    await pppCargarTodo(); pppRender();
  } catch (e) { pmToast('No se pudo guardar: ' + e.message, 'err'); }
}

async function pppAnularRev(id) {
  const r = _pppRev.find(x => x.id === id);
  if (!r) return;
  const motivo = prompt('Anular la V' + r.version + ' de ' + r.anio + '. No se borra: conserva su número. Escribe el motivo:');
  if (!motivo || !motivo.trim()) return;
  try { await pmDB.update('pres_revision', id, { anulada: true, motivo_anulacion: motivo.trim() }); pmToast('Versión anulada'); await pppCargarTodo(); pppRender(); }
  catch (e) { pmToast('No se pudo anular: ' + e.message, 'err'); }
}

async function pppProgAgregar() {
  const fecha = (document.getElementById('ppp-p-fecha') || {}).value;
  if (!fecha) { pmToast('Indica la fecha de la review', 'err'); return; }
  const tipo = (document.getElementById('ppp-p-tipo') || {}).value || 'semestral';
  const nota = ((document.getElementById('ppp-p-nota') || {}).value || '').trim();
  try { await pmDB.insert('pres_review_prog', { anio: Number(fecha.slice(0, 4)), fecha, tipo, nota: nota || null }); pmToast('Review programada ✓'); await pppCargarTodo(); pppRender(); }
  catch (e) { pmToast('No se pudo guardar: ' + e.message, 'err'); }
}
async function pppProgHecha(id) {
  try { await pmDB.update('pres_review_prog', id, { hecha: true }); await pppCargarTodo(); pppRender(); }
  catch (e) { pmToast('No se pudo actualizar: ' + e.message, 'err'); }
}
async function pppProgQuitar(id) {
  if (!confirm('¿Quitar esta review del calendario?')) return;
  try { await pmDB.hardDelete('pres_review_prog', id); await pppCargarTodo(); pppRender(); }
  catch (e) { pmToast('No se pudo quitar: ' + e.message, 'err'); }
}

// ── 2. Precios por trimestre ─────────────────────────────────
function _pppFilaPre(nombre, anio, tri) {
  return _pppPrecios.find(r => r.ingrediente === nombre && Number(r.anio) === anio && Number(r.trimestre) === tri) || null;
}

function _pppHtmlPre() {
  const ings = _pppIngs();
  const ant = pppTriAtras(_pppAnio, _pppTri, 1);
  const tabs = [1, 2, 3, 4].map(t => `<button class="btn btn-sm ${_pppTri === t ? 'btn-gold' : 'btn-out'}" onclick="pppSetTri(${t})">T${t}</button>`).join(' ');
  const th = 'padding:6px 8px;font-size:11px;text-align:right;white-space:nowrap';
  const filas = ings.map((g, i) => {
    const f = _pppFilaPre(g.nombre, _pppAnio, _pppTri);
    const fa = _pppFilaPre(g.nombre, ant.anio, ant.tri);
    const cpgMae = g.qty > 0 ? g.price / g.qty : 0;
    const cpgAnt = fa ? Number(fa.precio) / Number(fa.qty) : 0;
    const cpgAct = f ? Number(f.precio) / Number(f.qty) : 0;
    const dif = cpgAct > 0 && cpgAnt > 0 ? (cpgAct / cpgAnt - 1) * 100 : null;
    return `<tr><td style="${_PPP_CEL}">${pmEsc(g.nombre)}</td>
      <td style="${_PPP_CEL};text-align:right">${cpgMae > 0 ? cstMoney(cpgMae * 1000, 2) : '—'}</td>
      <td style="${_PPP_CEL};text-align:right">${cpgAnt > 0 ? cstMoney(cpgAnt * 1000, 2) : '—'}</td>
      <td style="${_PPP_CEL};text-align:right"><input type="number" step="any" min="0" id="ppp-pr-${i}" value="${f ? Number(f.precio) : ''}" style="width:100px;text-align:right;${_PPP_INP}"></td>
      <td style="${_PPP_CEL};text-align:right"><input type="number" step="any" min="0" id="ppp-qt-${i}" value="${f ? Number(f.qty) : ''}" placeholder="1000" style="width:80px;text-align:right;${_PPP_INP}"></td>
      <td style="${_PPP_CEL};text-align:right">${cpgAct > 0 ? cstMoney(cpgAct * 1000, 2) : '—'}</td>
      <td style="${_PPP_CEL};text-align:right">${dif === null ? '—' : (dif > 0 ? '+' : '') + dif.toFixed(1) + ' %'}</td></tr>`;
  }).join('');
  return `<div class="card">
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:6px"><div style="font-weight:600">Precios de compra · ${_pppAnio}</div> ${tabs}<span style="flex:1"></span>
        <button class="btn btn-out btn-sm" onclick="pppTraerMaestro()">⬇ Traer precios del maestro a T${_pppTri}</button>
        <button class="btn btn-out btn-sm" onclick="pppRellenar('anterior')">Rellenar vacíos con T${ant.tri} ${ant.anio}</button>
        <button class="btn btn-gold btn-sm" onclick="pppGuardarPrecios()">Guardar T${_pppTri}</button></div>
      <div style="font-size:11px;color:var(--cream2);margin-bottom:8px">El precio del trimestre es el estándar (presupuesto y variaciones de compra) y solo cambia aquí; el maestro de ingredientes sigue siendo el precio vigente para lo demás. El precio se fija una vez por trimestre: «precio» es lo que cuestan «cantidad» gramos (como en el maestro de ingredientes). Compras de materiales valora cada mes con el precio de su trimestre; si no hay, usa el último trimestre fijado y, si no, el precio actual del maestro. Las columnas ₡/kg son solo de lectura.</div>
      <div style="overflow-x:auto"><table style="border-collapse:collapse;width:100%"><thead><tr style="border-bottom:1px solid var(--bdr)">
        <th style="${th};text-align:left">Materia prima</th><th style="${th}">₡/kg maestro</th><th style="${th}">₡/kg T${ant.tri} ${ant.anio}</th>
        <th style="${th}">Precio T${_pppTri}</th><th style="${th}">Cantidad (g)</th><th style="${th}">₡/kg T${_pppTri}</th><th style="${th}">Var. vs T${ant.tri}</th></tr></thead>
        <tbody>${filas || `<tr><td colspan="7" style="padding:14px;color:var(--cream2)">No hay ingredientes cargados.</td></tr>`}</tbody></table></div></div>`;
}

function pppRellenar(modo) {
  const ings = _pppIngs();
  const ant = pppTriAtras(_pppAnio, _pppTri, 1);
  ings.forEach((g, i) => {
    const pr = document.getElementById('ppp-pr-' + i), qt = document.getElementById('ppp-qt-' + i);
    if (!pr || !qt || pr.value !== '') return;
    if (modo === 'maestro' && g.price > 0 && g.qty > 0) { pr.value = g.price; qt.value = g.qty; }
    if (modo === 'anterior') { const fa = _pppFilaPre(g.nombre, ant.anio, ant.tri); if (fa) { pr.value = Number(fa.precio); qt.value = Number(fa.qty); } }
  });
}

// Acto voluntario: toma los precios que hay HOY en el maestro de ingredientes y los fija como estándar del trimestre
// elegido (año y trimestre en pantalla). Pide confirmación; si el trimestre ya tenía precios, los reemplaza.
async function pppTraerMaestro() {
  const lista = _pppIngs().filter(g => g.price > 0 && g.qty > 0);
  if (!lista.length) { pmToast('El maestro de ingredientes no tiene precios', 'err'); return; }
  const ya = lista.map(g => _pppFilaPre(g.nombre, _pppAnio, _pppTri)).filter(Boolean);
  const msg = 'Fijar el precio estándar de T' + _pppTri + ' ' + _pppAnio + ' con lo que hoy está en el maestro de ingredientes.\n\n' +
    lista.length + ' materias primas.' + (ya.length ? '\n' + ya.length + ' ya tienen precio en este trimestre y se reemplazan.' : '') +
    '\n\nA partir de aquí el precio del trimestre solo cambia desde esta pantalla.\n¿Confirmas?';
  if (!confirm(msg)) return;
  try {
    if (ya.length) await pmDB.hardDeleteMany('pres_precio_mp', ya.map(f => f.id));
    await pmDB.insert('pres_precio_mp', lista.map(g => ({ ingrediente: g.nombre, anio: _pppAnio, trimestre: _pppTri, precio: g.price, qty: g.qty })), false);
    pmToast('T' + _pppTri + ' ' + _pppAnio + ' fijado con ' + lista.length + ' precios del maestro ✓');
    await pppCargarTodo(); pppRender();
  } catch (e) { pmToast('No se pudo fijar el trimestre: ' + e.message, 'err'); await pppCargarTodo(); pppRender(); }
}

async function pppGuardarPrecios() {
  const ings = _pppIngs();
  let n = 0;
  try {
    for (let i = 0; i < ings.length; i++) {
      const pr = parseFloat((document.getElementById('ppp-pr-' + i) || {}).value);
      const qtRaw = parseFloat((document.getElementById('ppp-qt-' + i) || {}).value);
      const qt = qtRaw > 0 ? qtRaw : 1000;
      const ex = _pppFilaPre(ings[i].nombre, _pppAnio, _pppTri);
      if (pr > 0) {
        if (ex) { if (Number(ex.precio) !== pr || Number(ex.qty) !== qt) { await pmDB.update('pres_precio_mp', ex.id, { precio: pr, qty: qt }); n++; } }
        else { await pmDB.insert('pres_precio_mp', { ingrediente: ings[i].nombre, anio: _pppAnio, trimestre: _pppTri, precio: pr, qty: qt }); n++; }
      } else if (ex) { await pmDB.hardDelete('pres_precio_mp', ex.id); n++; }
    }
    pmToast(n ? 'Precios de T' + _pppTri + ' guardados (' + n + ' cambio' + (n === 1 ? '' : 's') + ') ✓' : 'No hay cambios');
    await pppCargarTodo(); pppRender();
  } catch (e) { pmToast('No se pudo guardar: ' + e.message, 'err'); }
}

// ── 3. Políticas ─────────────────────────────────────────────
function _pppHtmlPol() {
  const val = k => { const f = _pppPol.find(x => x.clave === k); return f && f.valor !== null && f.valor !== undefined ? Number(f.valor) : ''; };
  const gen = PPP_POLITICAS.map(p => `<div class="item-row" style="align-items:flex-start">
      <div style="flex:1;min-width:0"><div style="font-weight:600;font-size:13px">${pmEsc(p.t)}</div><div style="font-size:11px;color:var(--cream2)">${pmEsc(p.ayuda)}</div></div>
      <input type="number" step="any" min="0" id="ppp-pol-${p.k}" value="${val(p.k)}" style="width:110px;text-align:right;${_PPP_INP}"> <span style="font-size:12px;width:36px">${p.u}</span></div>`).join('');
  const ings = _pppIngs();
  const dMp = n => { const f = _pppPolMp.find(x => x.ingrediente === n); return f ? Number(f.dias) : ''; };
  const filas = ings.map((g, i) => `<tr><td style="${_PPP_CEL}">${pmEsc(g.nombre)}</td>
      <td style="${_PPP_CEL};text-align:right"><input type="number" step="any" min="0" max="365" id="ppp-dm-${i}" value="${dMp(g.nombre)}" placeholder="${val('inv_mp_dias') === '' ? '—' : val('inv_mp_dias')}" style="width:90px;text-align:right;${_PPP_INP}"></td></tr>`).join('');
  return `<div class="card"><div style="display:flex;align-items:center;gap:8px;margin-bottom:6px"><div style="font-weight:600;flex:1">Políticas generales del presupuesto</div>
      <button class="btn btn-gold btn-sm" onclick="pppGuardarPol()">Guardar políticas</button></div>${gen}
      <div style="font-size:11px;color:var(--cream2);margin-top:6px">El inventario final de producto terminado se fija por pan, en días, en Producción → MPS (política de inventario). Estas políticas alimentarán el flujo de caja y el presupuesto de compras cuando se programen.</div></div>
    <div class="card"><div style="font-weight:600;margin-bottom:4px">Inventario por materia prima (días)</div>
      <div style="font-size:11px;color:var(--cream2);margin-bottom:6px">Vacío = usa el valor por defecto de arriba.</div>
      <div style="overflow-x:auto"><table style="border-collapse:collapse;width:100%;max-width:520px"><thead><tr style="border-bottom:1px solid var(--bdr)"><th style="padding:6px 8px;font-size:11px;text-align:left">Materia prima</th><th style="padding:6px 8px;font-size:11px;text-align:right">Días</th></tr></thead>
      <tbody>${filas || `<tr><td colspan="2" style="padding:14px;color:var(--cream2)">No hay ingredientes cargados.</td></tr>`}</tbody></table></div></div>`;
}

async function pppGuardarPol() {
  try {
    for (const p of PPP_POLITICAS) {
      const raw = (document.getElementById('ppp-pol-' + p.k) || {}).value;
      const v = raw === '' || raw === undefined ? null : parseFloat(raw);
      if (v !== null && !(v >= 0)) { pmToast('«' + p.t + '» debe ser 0 o más', 'err'); return; }
      const ex = _pppPol.find(x => x.clave === p.k);
      const actual = ex && ex.valor !== null && ex.valor !== undefined ? Number(ex.valor) : null;
      if (actual !== v && (ex || v !== null)) await pmDB.upsert('pres_politica', { clave: p.k, valor: v });
    }
    const ings = _pppIngs();
    for (let i = 0; i < ings.length; i++) {
      const raw = (document.getElementById('ppp-dm-' + i) || {}).value;
      const v = raw === '' || raw === undefined ? null : parseFloat(raw);
      if (v !== null && !(v >= 0 && v <= 365)) { pmToast('Los días de ' + ings[i].nombre + ' deben ir de 0 a 365', 'err'); return; }
      const ex = _pppPolMp.find(x => x.ingrediente === ings[i].nombre);
      if (v === null && ex) await pmDB.hardDelete('pres_politica_mp', ex.id);
      else if (v !== null && ex && Number(ex.dias) !== v) await pmDB.update('pres_politica_mp', ex.id, { dias: v });
      else if (v !== null && !ex) await pmDB.insert('pres_politica_mp', { ingrediente: ings[i].nombre, dias: v });
    }
    pmToast('Políticas guardadas ✓');
    await pppCargarTodo(); pppRender();
  } catch (e) { pmToast('No se pudo guardar: ' + e.message, 'err'); }
}
