// ing_equipos.js — Ingeniería Industrial · Equipos y capacidad de planta (prefijo iqp)
//
// DISEÑO: módulo independiente (tablas propias ing_equipo e ing_etapa_equipo, sql_ingenieria_equipos.sql).
// Los equipos y sus horas por día los fija Ingeniería; Producción solo los consulta (plan de capacidad del MPS).
// · Tabla de equipos: nombre, tipo (horno / batidora / otro), cantidad, horas útiles por día y capacidad por tanda.
// · Cada etapa del maestro de etapas (Costos) dice qué equipo usa. Si no se ha indicado, se sugiere por el nombre
//   (amasado/mezclado → batidora, horneado → horno).
// · La gente no se define aquí: sale de la nómina de Costos.
// Si las tablas todavía no existen, se usan dos equipos de partida (solo lectura) para que el plan de capacidad funcione.

let _iqpEq = [];          // equipos
let _iqpMap = [];         // ing_etapa_equipo
let _iqpSinTabla = false; // las tablas no existen todavía

const IQP_TIPOS = [{ id: 'horno', t: 'Horno' }, { id: 'batidora', t: 'Batidora' }, { id: 'otro', t: 'Otro' }];
const IQP_PARTIDA = [
  { id: 'def-horno', nombre: 'Horno UNOX', tipo: 'horno', cantidad: 1, horas_dia: 8, capacidad_kg: null, capacidad_nota: null, activo: true },
  { id: 'def-batidora', nombre: 'Batidora 20 L', tipo: 'batidora', cantidad: 1, horas_dia: 8, capacidad_kg: 4, capacidad_nota: 'kg de harina por tanda', activo: true }
];

// ── Funciones puras ─────────────────────────────────────────
function iqpSugerido(et) {
  const n = ((et && et.nombre) || '') + ' ' + ((et && et.codigo) || '');
  if (/amas|mezcl/i.test(n)) return 'batidora';
  if (/horne|hornea|cocci/i.test(n)) return 'horno';
  return null;
}

// Equipo que usa una etapa: lo indicado; si no se indicó nada, el sugerido por su nombre; si no, ninguno.
function iqpEquipoDeEtapa(et) {
  if (!et) return null;
  const activos = _iqpEq.filter(e => e.activo !== false);
  const m = _iqpMap.find(x => x.etapa_id === et.id);
  if (m) return activos.find(e => e.id === m.equipo_id) || null;
  const t = iqpSugerido(et);
  return t ? (activos.find(e => e.tipo === t) || null) : null;
}

// ── Carga (sin dibujar): también la usa el plan de capacidad ──
async function iqpCargar() {
  _iqpSinTabla = false;
  try {
    const [eq, mp] = await Promise.all([pmDB.get('ing_equipo'), pmDB.get('ing_etapa_equipo')]);
    _iqpEq = (eq || []).sort((a, b) => String(a.nombre).localeCompare(String(b.nombre), 'es'));
    _iqpMap = mp || [];
  } catch (e) {
    if (!/PGRST205|Could not find the table|42P01|404/.test(e.message)) throw e;
    _iqpSinTabla = true;
    _iqpEq = IQP_PARTIDA.map(x => Object.assign({}, x));
    _iqpMap = [];
  }
}

async function iqpInit() {
  const el = document.getElementById('iqp-main');
  if (!pmDB.disponible()) { pmToast('Sin conexión Supabase', 'err'); return; }
  if (el) el.innerHTML = '<div class="ph"><span class="ph-icon">⏳</span>Cargando…</div>';
  try {
    if (typeof _iesCargarCostos === 'function') await _iesCargarCostos();
    await iqpCargar();
  } catch (e) {
    console.warn('[iqpInit]', e.message);
    if (el) el.innerHTML = '<div class="ph"><span class="ph-icon">⚠️</span>No se pudo cargar: ' + pmEsc(e.message) + '</div>';
    return;
  }
  iqpRender();
}

// ── Pantalla ────────────────────────────────────────────────
function iqpRender() {
  const el = document.getElementById('iqp-main');
  if (!el) return;
  const dis = _iqpSinTabla ? 'disabled' : '';
  const num = (v) => v === null || v === undefined ? '' : v;
  const filas = _iqpEq.map(e => `
    <div class="item-row" style="flex-wrap:wrap;gap:8px;align-items:flex-end">
      <label style="font-size:11px;flex:2;min-width:150px">Equipo<input ${dis} value="${pmEsc(e.nombre)}" onchange="iqpEqSet('${e.id}','nombre',this.value)"></label>
      <label style="font-size:11px">Tipo<select ${dis} onchange="iqpEqSet('${e.id}','tipo',this.value)">${IQP_TIPOS.map(t => `<option value="${t.id}" ${t.id === e.tipo ? 'selected' : ''}>${t.t}</option>`).join('')}</select></label>
      <label style="font-size:11px">Cantidad<input ${dis} type="number" min="1" step="1" value="${num(e.cantidad)}" style="width:64px" onchange="iqpEqSet('${e.id}','cantidad',this.value)"></label>
      <label style="font-size:11px">Horas útiles/día<input ${dis} type="number" min="0" max="24" step="0.5" value="${num(e.horas_dia)}" style="width:84px" onchange="iqpEqSet('${e.id}','horas_dia',this.value)"></label>
      <label style="font-size:11px">Capacidad/tanda (kg harina)<input ${dis} type="number" min="0" step="0.5" value="${num(e.capacidad_kg)}" style="width:96px" placeholder="—" onchange="iqpEqSet('${e.id}','capacidad_kg',this.value)"></label>
      <label style="font-size:11px;flex:2;min-width:140px">Nota<input ${dis} value="${pmEsc(e.capacidad_nota || '')}" onchange="iqpEqSet('${e.id}','capacidad_nota',this.value)"></label>
      <button class="btn btn-red btn-xs" ${dis} onclick="iqpEqDel('${e.id}')">✕</button>
    </div>`).join('') || '<div class="ph"><span class="ph-icon">🏭</span>Sin equipos</div>';
  const etapas = (typeof _cstEtapas !== 'undefined' ? _cstEtapas : []).filter(x => x.activo !== false)
    .sort((a, b) => (a.orden || 0) - (b.orden || 0) || String(a.nombre).localeCompare(String(b.nombre), 'es'));
  const activos = _iqpEq.filter(e => e.activo !== false);
  const mapa = etapas.map(et => {
    const m = _iqpMap.find(x => x.etapa_id === et.id);
    const sug = iqpSugerido(et);
    const actual = iqpEquipoDeEtapa(et);
    return `<div class="item-row">
      <div style="flex:1;min-width:0"><b>${pmEsc(et.codigo || '')}</b> ${pmEsc(et.nombre)}${!m && actual ? ' <span style="font-size:11px;color:var(--cream2)">(sugerido por el nombre)</span>' : ''}</div>
      <select ${dis} onchange="iqpMapSet('${et.id}',this.value)" style="max-width:220px">
        <option value="" ${!actual ? 'selected' : ''}>— sin equipo —</option>
        ${activos.map(e => `<option value="${e.id}" ${actual && actual.id === e.id ? 'selected' : ''}>${pmEsc(e.nombre)}</option>`).join('')}
      </select>
    </div>`;
  }).join('') || '<div class="ph"><span class="ph-icon">🧭</span>No hay etapas en el maestro de Costos</div>';
  el.innerHTML = `
    ${_iqpSinTabla ? `<div class="card" style="border-color:#B45309"><div style="font-size:12px;color:#B45309">⚠ Faltan las tablas de equipos. Corré <b>sql_ingenieria_equipos.sql</b> en el editor SQL de Supabase y recargá. Mientras tanto el plan de capacidad usa estos equipos de partida y no se pueden editar.</div></div>` : ''}
    <div class="card">
      <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:8px">
        <div class="ctitle" style="margin:0">Equipos y su capacidad</div><span style="flex:1"></span>
        <button class="btn btn-gold btn-sm" ${dis} onclick="iqpEqAdd()">+ Agregar equipo</button>
      </div>
      ${filas}
      <div style="font-size:11px;color:var(--cream2);margin-top:8px">Capacidad al mes de un equipo = cantidad × horas útiles por día × días operativos (lunes a sábado, menos los feriados del calendario del MPS). La <b>gente</b> no se define aquí: sale de la nómina de Costos.</div>
    </div>
    <div class="card">
      <div class="ctitle">Qué equipo usa cada etapa</div>
      ${mapa}
      <div style="font-size:11px;color:var(--cream2);margin-top:8px">El plan de capacidad suma los minutos de reloj de cada etapa (según el estándar) al equipo que elijas aquí. Las etapas sin equipo solo consumen gente.</div>
    </div>`;
}

// ── Edición ─────────────────────────────────────────────────
async function iqpEqSet(id, campo, valor) {
  const e = _iqpEq.find(x => x.id === id);
  if (!e || _iqpSinTabla) return;
  let v;
  if (campo === 'nombre') { v = String(valor).trim(); if (!v) { pmToast('El equipo necesita un nombre', 'err'); iqpRender(); return; } }
  else if (campo === 'tipo') { v = IQP_TIPOS.some(t => t.id === valor) ? valor : 'otro'; }
  else if (campo === 'capacidad_nota') { v = String(valor).trim() || null; }
  else {
    const n = parseFloat(String(valor).replace(',', '.'));
    if (campo === 'capacidad_kg' && String(valor).trim() === '') v = null;
    else if (isNaN(n) || n < 0) { pmToast('Número no válido', 'err'); iqpRender(); return; }
    else if (campo === 'cantidad') v = Math.max(1, Math.round(n));
    else if (campo === 'horas_dia') v = Math.min(24, n);
    else if (campo === 'capacidad_kg') v = n > 0 ? n : null;
    else return;
  }
  try { await pmDB.update('ing_equipo', id, { [campo]: v }); e[campo] = v; }
  catch (err) { pmToast('⚠️ No se pudo guardar: ' + err.message, 'err'); await iqpCargar(); }
  iqpRender();
}

async function iqpEqAdd() {
  if (_iqpSinTabla) return;
  try {
    const rows = await pmDB.insert('ing_equipo', { nombre: 'Equipo nuevo', tipo: 'otro', cantidad: 1, horas_dia: 8 });
    if (rows && rows[0]) _iqpEq.push(rows[0]);
    iqpRender();
  } catch (err) { pmToast('⚠️ No se pudo agregar: ' + err.message, 'err'); }
}

async function iqpEqDel(id) {
  const e = _iqpEq.find(x => x.id === id);
  if (!e || _iqpSinTabla) return;
  if (!confirm(`¿Quitar el equipo "${e.nombre}"? Las etapas que lo usaban quedan sin equipo.`)) return;
  try { await pmDB.hardDelete('ing_equipo', id); await iqpCargar(); }
  catch (err) { pmToast('⚠️ No se pudo quitar: ' + err.message, 'err'); }
  iqpRender();
}

async function iqpMapSet(etapaId, equipoId) {
  if (_iqpSinTabla) return;
  try {
    const rows = await pmDB.upsert('ing_etapa_equipo?on_conflict=etapa_id', [{ etapa_id: etapaId, equipo_id: equipoId || null }]);
    const fila = (rows && rows[0]) || { etapa_id: etapaId, equipo_id: equipoId || null };
    _iqpMap = _iqpMap.filter(x => x.etapa_id !== etapaId).concat([fila]);
  } catch (err) { pmToast('⚠️ No se pudo guardar: ' + err.message, 'err'); await iqpCargar(); }
  iqpRender();
}
