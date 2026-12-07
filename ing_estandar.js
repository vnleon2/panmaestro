// ing_estandar.js — Ingeniería Industrial · Creación de estándar (prefijo ies)
//
// DISEÑO: módulo independiente (tablas propias ing_estandar e ing_estandar_etapa, sql_ingenieria.sql).
// El ESTÁNDAR es la fuente única de los tiempos de un producto; lo demás se deriva de él:
//   · "Aplicar a ruta de Costos" escribe la ruta (cost_rutas + cost_ruta_etapas) a partir del estándar vigente.
//   · "Libro de estándar" imprime la hoja de estándares de producción (costos_hoja.js) con los datos del estándar.
// Cada producto tiene versiones (borrador, vigente, archivado); solo una vigente. Se puede clonar una versión
// (misma pieza, nueva versión) o llevarla a otro producto.
// ÚNICA VÍA a la ruta de Costos: el estándar se APRUEBA (iesAprobar) con el código del aprobador (app_aprobadores);
// al aprobar queda vigente y escribe la ruta. Costos crea el pan (código y nombre); Ingeniería Industrial le hace el estándar.
//
// Lee de Costos: etapas, rutas, productos, receta y cálculo de la hoja (cstRutDatos, cstRutaCalc, cstHojaDatos,
// cstHojaHtml). Solo escribe fuera de sus tablas al "Aplicar a ruta de Costos".
// Cada etapa se puede desglosar en SUBPASOS (ing_subpasos.js, columna subpasos de ing_estandar_etapa): la suma de los
// subpasos de una etapa debe ser igual al tiempo de esa etapa en la ruta. El libro y la hoja de Costos los imprimen
// como anexo. La lista avisa si un estándar vigente no coincide con la ruta de Costos.
// Depende de pm_core.js, costos_*.js, ing_horno.js e ing_subpasos.js.

let _iesEst = [];            // estándares (cabecera)
let _iesLin = {};            // estandar_id -> líneas ordenadas
let _iesDraft = null;        // estándar en edición
let _iesClonar = false;      // panel de clonar abierto
let _iesLibro = false;       // libro (vista previa) abierto
let _iesFiltro = { q: '', estado: '' };
let _iesSpAbierto = {};      // índice de etapa -> panel de subpasos abierto
let _iesAprobador = null;    // {user_id, codigo, nombre} si el usuario conectado puede aprobar estándares; null si no

const IES_ESTADOS = { borrador: 'Borrador', vigente: 'Vigente', archivado: 'Archivado' };

// ── Utilidades ──────────────────────────────────────────────
function _iesId(x) { return String(x); }
function _iesV(x) { return x === null || x === undefined || x === '' ? '' : x; }
function _iesNum(v) {
  if (v === '' || v === null || v === undefined) return null;
  const n = parseFloat(String(v).replace(',', '.'));
  return isNaN(n) ? null : n;
}
function _iesProd(id) { return _cstRutProd.find(x => _iesId(x.id) === _iesId(id)) || null; }
function _iesEtapa(id) { return _cstEtapas.find(x => _iesId(x.id) === _iesId(id)) || null; }
function _iesDeEstandar(id) { return _iesEst.find(e => _iesId(e.id) === _iesId(id)) || null; }
function _iesDeProducto(prodId) { return _iesEst.filter(e => _iesId(e.producto_id) === _iesId(prodId)); }
function _iesSigVersion(prodId) { return _iesDeProducto(prodId).reduce((m, e) => Math.max(m, Number(e.version) || 0), 0) + 1; }
function _iesN(n, d) { return n === null || n === undefined || isNaN(n) ? '—' : _cstNum(n, d === undefined ? 2 : d); }
function _iesProdTxt(p) { return (p.codigo ? p.codigo + ' · ' : '') + p.nombre; }

function iesUsosPrograma(id) { return _iesEst.filter(e => e.programa_horno_id && _iesId(e.programa_horno_id) === _iesId(id)).length; }

// UD/tanda por defecto (cada etapa puede cambiarlo a mano):
//  · etapa en piezas  → las «Piezas por lote» del encabezado (o el lote automático);
//  · etapa en kg      → los kg de masa del lote;
//  · Horneado (UD/hornada) → las piezas que caben en IES_HORNADA_KG kg de masa, redondeando hacia abajo.
const IES_HORNADA_KG = 8;
function _iesEsHorneado(l) { const et = _iesEtapa(l.etapa_id); return !!et && /horne/i.test(et.nombre || ''); }
function _iesDefectoQ(draft, l) {
  const horno = _iesEsHorneado(l);
  if (horno && l.unidad === 'kg') return IES_HORNADA_KG;
  let r = null;
  try { r = iesDatos(draft); } catch (e) { r = null; }
  if (!r) return 1;
  if (horno) return r.mi.g > 0 ? Math.max(1, Math.floor(IES_HORNADA_KG * 1000 / r.mi.g + 1e-9)) : 1;
  if (l.unidad === 'pz') return r.lote > 0 ? r.lote : 1;
  return r.masaLoteG > 0 ? Math.round(r.masaLoteG / 10) / 100 : 1;
}

// Corre un cambio del encabezado/línea y deja al día las líneas cuyo UD/tanda seguía en su valor por defecto
// (las que el usuario cambió a mano no se tocan). Devuelve true si alguna línea cambió.
function _iesSincDefectos(mutar) {
  const d = _iesDraft;
  const antes = d.lineas.map(l => _iesDefectoQ(d, l));
  mutar();
  let cambio = false;
  d.lineas.forEach((l, i) => {
    if (Number(l.q_tanda) !== antes[i]) return;
    const n = _iesDefectoQ(d, l);
    if (n !== antes[i]) { l.q_tanda = n; cambio = true; }
  });
  return cambio;
}

function _iesLineaNueva(etapa, draft) {
  const l = { etapa_id: etapa ? etapa.id : '', unidad: etapa && etapa.unidad_defecto === 'pz' ? 'pz' : 'kg', q_tanda: 1, t_tanda_min: 0, t_unidad_min: 0, personas: 1, nota: '', subpasos: [] };
  if (draft) l.q_tanda = _iesDefectoQ(draft, l);
  return l;
}

// Celda UD/tanda de una línea; en Horneado va resaltada y se titula UD/hornada.
function _iesTdQ(l, i) {
  const inp = `<input type="number" min="0" step="any" value="${_iesV(l.q_tanda)}" style="width:72px" onchange="iesLinea(${i},'q_tanda',this.value)">`;
  if (!_iesEsHorneado(l)) return `<td>${inp}</td>`;
  return `<td style="background:rgba(224,170,60,.22)" title="Piezas por hornada: por defecto las que caben en ${IES_HORNADA_KG} kg de masa, redondeado hacia abajo"><div style="font-size:10px;font-weight:700;color:#b8860b;white-space:nowrap">UD/hornada</div>${inp}</td>`;
}

function _iesBorradorNuevo(prodId) {
  return { id: null, producto_id: _iesId(prodId), version: 0, estado: 'borrador', lote_piezas: '', masa_pieza_g: '', lote_tope_masa_kg: '', programa_horno_id: '', observaciones: '', origen: 'manual', lineas: [] };
}

// Subpasos tal como se guardan: solo con texto, tiempo numérico y origen m/e
function _iesSubLimpios(arr) {
  return (Array.isArray(arr) ? arr : []).map(s => ({ t: String(s.t || '').trim(), m: Number(s.m) || 0, o: s.o === 'm' ? 'm' : 'e' })).filter(s => s.t || s.m > 0);
}

function _iesBorradorDe(e) {
  return {
    id: e.id, producto_id: _iesId(e.producto_id), version: Number(e.version), estado: e.estado,
    lote_piezas: _iesV(e.lote_piezas), masa_pieza_g: _iesV(e.masa_pieza_g), lote_tope_masa_kg: _iesV(e.lote_tope_masa_kg),
    programa_horno_id: e.programa_horno_id || '', observaciones: e.observaciones || '', origen: e.origen || 'manual',
    aprobado_por: e.aprobado_por || null, aprobado_cod: e.aprobado_cod || null, aprobado_en: e.aprobado_en || null,
    lineas: (_iesLin[e.id] || []).map(l => ({
      etapa_id: _iesId(l.etapa_id), unidad: l.unidad === 'pz' ? 'pz' : 'kg', q_tanda: Number(l.q_tanda), t_tanda_min: Number(l.t_tanda_min),
      t_unidad_min: Number(l.t_unidad_min), personas: Number(l.personas), nota: l.nota || '', subpasos: _iesSubLimpios(l.subpasos),
    })),
  };
}

// ── Cálculo (puro, sobre un borrador) ───────────────────────
function _iesLineasCalc(draft) {
  return draft.lineas.map((l, i) => ({
    etapa_id: l.etapa_id, orden: i + 1, unidad: l.unidad === 'pz' ? 'pz' : 'kg',
    q_tanda: Number(l.q_tanda) || 0, t_tanda_min: Number(l.t_tanda_min) || 0, t_unidad_min: Number(l.t_unidad_min) || 0, personas: Number(l.personas) || 0,
    subpasos: l.subpasos || [],
  }));
}

function _iesEtiqueta(draft) {
  return draft.id ? `Estándar v${draft.version} (${IES_ESTADOS[draft.estado] || draft.estado})` : 'Estándar nuevo (sin guardar)';
}

// Datos de la hoja (costos_hoja.js) armados con el estándar y no con la ruta guardada en Costos
function iesDatos(draft) {
  const p = _iesProd(draft.producto_id);
  if (!p) return null;
  const masa = _iesNum(draft.masa_pieza_g);
  const over = {
    ruta: { id: 'estandar', producto_id: p.id, masa_pieza_g: masa > 0 ? masa : null },
    lineas: _iesLineasCalc(draft),
    programa: draft.programa_horno_id ? ihrPrograma(draft.programa_horno_id) : null,
    etiqueta: _iesEtiqueta(draft),
  };
  const d0 = cstHojaDatos(p, 0, over);
  const loteSel = parseInt(draft.lote_piezas, 10);
  let lote = loteSel > 0 ? loteSel : d0.auto;
  const tope = _iesNum(draft.lote_tope_masa_kg);
  if (!(loteSel > 0) && tope > 0 && d0.mi.g > 0 && lote > 0) lote = Math.max(1, Math.min(lote, Math.floor(tope * 1000 / d0.mi.g + 1e-9)));
  return lote > 0 && lote !== d0.auto ? cstHojaDatos(p, lote, over) : d0;
}

function _iesPendientes(d, draft) {
  const out = d.avisos.slice();
  if (draft.lineas.length && !d.filas.some(f => f.esHorno || /horne/i.test(f.etapa))) out.push('Ninguna etapa es de horneado: agregá la etapa de horno');
  if (!draft.programa_horno_id) out.push('Falta elegir el programa de horneado');
  draft.lineas.forEach((l, i) => {
    const st = ispEstado(l, l.subpasos);
    if (st.estado === 'dif') out.push(`Etapa ${(i + 1) * 10}: los subpasos suman ${_iesN(st.suma, 2)} min-HH y la etapa ${_iesN(st.esp, 2)} (diferencia ${_iesN(st.dif, 2)})`);
  });
  return out;
}

// ── Carga ───────────────────────────────────────────────────
async function iesCargar() {
  const [est, lin] = await Promise.all([pmDB.get('ing_estandar'), pmDB.get('ing_estandar_etapa')]);
  _iesEst = (est || []).map(e => Object.assign({}, e, { version: Number(e.version) }));
  _iesLin = {};
  (lin || []).forEach(l => {
    const x = Object.assign({}, l, { orden: Number(l.orden) });
    (_iesLin[x.estandar_id] = _iesLin[x.estandar_id] || []).push(x);
  });
  Object.values(_iesLin).forEach(ls => ls.sort((a, b) => a.orden - b.orden));
}

// Lo mismo que carga Reportes de costo, para que la hoja calcule igual (tarifas, período, horno)
async function _iesCargarCostos() {
  await cstCfgCargar();
  await cstRutDatos();
  try {
    await cstPersonalDatos();
    await cstPerCargar();
    if (typeof cstPerInicial === 'function') cstPerInicial();
    await cstTasCargar();
  } catch (e) { console.warn('[iesCargarCostos] tarifas no cargadas:', e.message); }
}

// ¿El usuario conectado es aprobador? (tabla app_aprobadores: su código queda grabado en cada aprobación)
async function iesCargarAprobador() {
  _iesAprobador = null;
  try {
    const c = window._sbAuthClient;
    if (!c) return;
    const { data } = await c.auth.getUser();
    const uid = data && data.user && data.user.id;
    if (!uid) return;
    const rows = await pmDB.get('app_aprobadores');
    const a = (rows || []).find(r => String(r.user_id) === String(uid) && r.activo !== false);
    if (a) _iesAprobador = { user_id: a.user_id, codigo: a.codigo, nombre: a.nombre || '' };
  } catch (e) { console.warn('[iesCargarAprobador]', e.message); }
}

async function iesInit() {
  if (!pmDB.disponible()) { pmToast('Sin conexión Supabase', 'err'); return; }
  const el = document.getElementById('ies-main');
  if (el && !_iesDraft) el.innerHTML = '<div class="ph"><span class="ph-icon">⏳</span>Cargando…</div>';
  try {
    await _iesCargarCostos();
    await ihrCargar();
    await iesCargar();
    await iesCargarAprobador();
  } catch (e) {
    console.warn('[iesInit]', e.message);
    if (el) el.innerHTML = '<div class="ph"><span class="ph-icon">⚠️</span>No se pudo cargar — revisá la conexión y que sql_ingenieria.sql esté corrido en Supabase</div>';
    return;
  }
  iesRender();
}

// ── Pantalla: lista ─────────────────────────────────────────
function iesRender() {
  const el = document.getElementById('ies-main');
  if (!el) return;
  if (_iesDraft) { el.innerHTML = _iesEditorHtml(); iesRefrescarCalc(); return; }
  el.innerHTML = _iesListaHtml();
}

function _iesHhPz(e) {
  const p = _iesProd(e.producto_id);
  const lin = _iesLin[e.id] || [];
  if (!p || !lin.length) return null;
  try {
    const ruta = { id: 'estandar', producto_id: p.id, masa_pieza_g: Number(e.masa_pieza_g) > 0 ? Number(e.masa_pieza_g) : null };
    const rc = cstRutaCalc(p, ruta, lin.map(l => ({ etapa_id: l.etapa_id, unidad: l.unidad, q_tanda: Number(l.q_tanda), t_tanda_min: Number(l.t_tanda_min), t_unidad_min: Number(l.t_unidad_min), personas: Number(l.personas) })));
    return rc.parcial ? null : rc.total.hhPz;
  } catch (err) { return null; }
}

// ¿La ruta de Costos del producto dice lo mismo que este estándar? (misma etapa, base, tanda, tiempos y personas, en el mismo orden)
function iesCoincideRuta(e) {
  const ruta = _cstRutaDe(e.producto_id);
  if (!ruta) return 'sinruta';
  const rl = _cstRutaLineas(ruta.id), el = _iesLin[e.id] || [];
  if (rl.length !== el.length) return 'difiere';
  const eq = (a, b) => Math.abs(Number(a) - Number(b)) < 0.0005;
  for (let i = 0; i < rl.length; i++) {
    const a = rl[i], b = el[i];
    if (_iesId(a.etapa_id) !== _iesId(b.etapa_id) || a.unidad !== b.unidad || !eq(a.q_tanda, b.q_tanda) || !eq(a.t_tanda_min, b.t_tanda_min) || !eq(a.t_unidad_min, b.t_unidad_min) || !eq(a.personas, b.personas)) return 'difiere';
  }
  return 'igual';
}

function _iesBadgeRuta(e) {
  if (e.estado !== 'vigente') return '<span style="color:var(--cream2)">—</span>';
  const r = iesCoincideRuta(e);
  if (r === 'igual') return '<span style="color:var(--green,#2E6B45)">✓ Coincide</span>';
  if (r === 'sinruta') return '<span style="color:var(--cream2)">Sin ruta</span>';
  return '<span style="color:#b45309" title="La ruta de Costos tiene tiempos distintos a este estándar: abrilo y pulsá «Aplicar a ruta de Costos», o corregí el estándar">⚠ Difiere</span>';
}

// Desglose: etapas con subpasos que cuadran / etapas
function _iesBadgeDesglose(e) {
  const ls = _iesLin[e.id] || [];
  if (!ls.length) return '<span style="color:var(--cream2)">—</span>';
  let ok = 0, dif = 0;
  ls.forEach(l => { const st = ispEstado(l, l.subpasos); if (st.estado === 'ok') ok++; else if (st.estado === 'dif') dif++; });
  const col = dif ? '#b45309' : ok === ls.length ? 'var(--green,#2E6B45)' : 'var(--cream2)';
  return `<span style="color:${col}">${dif ? '⚠ ' : ok === ls.length ? '✓ ' : ''}${ok} de ${ls.length}</span>`;
}

// Subpasos del estándar vigente para la hoja de Costos (que parte de la ruta): se toman por posición y etapa
function iesSubpasosDeRuta(prodId, idx, lin) {
  const e = _iesEst.find(x => _iesId(x.producto_id) === _iesId(prodId) && x.estado === 'vigente');
  const l = e && (_iesLin[e.id] || [])[idx];
  if (!l || _iesId(l.etapa_id) !== _iesId(lin.etapa_id)) return null;
  return _iesSubLimpios(l.subpasos);
}

function _iesListaHtml() {
  const q = (_iesFiltro.q || '').trim().toLowerCase();
  const items = _iesEst.map(e => ({ e, p: _iesProd(e.producto_id) }))
    .filter(x => (!_iesFiltro.estado || x.e.estado === _iesFiltro.estado)
      && (!q || ((x.p ? _iesProdTxt(x.p) : x.e.producto_cod || '').toLowerCase().includes(q))))
    .sort((a, b) => String(a.p ? a.p.nombre : '').localeCompare(String(b.p ? b.p.nombre : ''), 'es') || b.e.version - a.e.version);
  const conEst = new Set(_iesEst.map(e => _iesId(e.producto_id)));
  const sinEst = _cstRutProd.filter(p => !conEst.has(_iesId(p.id))).length;
  const vig = _iesEst.filter(e => e.estado === 'vigente').length;
  const filas = items.map(({ e, p }) => {
    const prog = e.programa_horno_id ? ihrPrograma(e.programa_horno_id) : null;
    const selOk = e.estado === 'borrador' && (_iesLin[e.id] || []).length;
    return `<tr style="cursor:pointer" onclick="iesAbrir('${_iesId(e.id)}')">
      <td style="width:30px" onclick="event.stopPropagation()">${selOk ? `<input type="checkbox" ${_iesSelAp.has(_iesId(e.id)) ? 'checked' : ''} onclick="iesAprMarcar('${_iesId(e.id)}')">` : ''}</td>
      <td style="font-family:'DM Mono',monospace;font-size:10px">${pmEsc(p ? p.codigo || '' : e.producto_cod || '')}</td>
      <td>${pmEsc(p ? p.nombre : '(producto no encontrado)')}</td>
      <td style="text-align:right">v${e.version}</td>
      <td><span class="badge">${pmEsc(IES_ESTADOS[e.estado] || e.estado)}</span></td>
      <td style="font-size:11px">${pmEsc(e.aprobado_cod || '—')}</td>
      <td style="text-align:right">${(_iesLin[e.id] || []).length}</td>
      <td style="text-align:right">${_iesN(_iesHhPz(e), 2)}</td>
      <td>${_iesBadgeRuta(e)}</td>
      <td>${_iesBadgeDesglose(e)}</td>
      <td>${pmEsc(prog ? (prog.numero == null ? '' : 'P' + prog.numero + ' · ') + prog.nombre : '—')}</td></tr>`;
  }).join('');
  return `<div class="card">
    <div style="font-size:12px;margin-bottom:10px">${_iesEst.length} estándar${_iesEst.length === 1 ? '' : 'es'} · ${vig} vigente${vig === 1 ? '' : 's'} · ${sinEst} producto${sinEst === 1 ? '' : 's'} sin estándar</div>
    <div class="row">
      <div class="col" style="flex:2"><label>Crear estándar para…</label>${pmPickHTML({ id: 'ies-nuevo-prod', ph: 'Buscar producto…', items: _cstRutProd.map(p => ({ v: p.id, label: _iesProdTxt(p) + (conEst.has(_iesId(p.id)) ? '' : ' (sin estándar)'), orden: p.nombre })) })}</div>
      <div class="col sm" style="align-self:flex-end"><button class="btn btn-gold btn-sm" onclick="iesNuevo()">＋ Nuevo estándar</button></div>
    </div>
  </div>
  <div class="card">
    <div class="row">
      <div class="col" style="flex:2"><label>Buscar</label><input type="text" value="${pmEsc(_iesFiltro.q)}" placeholder="Nombre o código..." oninput="iesFiltro('q',this.value)"></div>
      <div class="col sm"><label>Estado</label><select onchange="iesFiltro('estado',this.value)"><option value="">Todos</option>${Object.keys(IES_ESTADOS).map(k => `<option value="${k}" ${_iesFiltro.estado === k ? 'selected' : ''}>${IES_ESTADOS[k]}</option>`).join('')}</select></div>
    </div>
    ${(() => {
      const borr = _iesEst.filter(e => e.estado === 'borrador' && (_iesLin[e.id] || []).length).length;
      if (!borr) return '';
      return `<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:8px;font-size:12px">
        <span>${borr} borrador${borr === 1 ? '' : 'es'} por aprobar</span>
        <button class="btn btn-out btn-sm" onclick="iesAprMarcarTodos(${_iesSelAp.size === borr ? 'false' : 'true'})">${_iesSelAp.size === borr ? 'Desmarcar' : 'Marcar todos los borradores'}</button>
        <button class="btn btn-green btn-sm" id="ies-btn-aprobar-varios" onclick="iesAprobarVarios()" ${_iesSelAp.size && _iesAprobador ? '' : 'disabled'} title="${_iesAprobador ? 'Aprueba los marcados con tu código' : 'Tu usuario no está autorizado para aprobar estándares'}">✅ Aprobar seleccionados${_iesSelAp.size ? ' (' + _iesSelAp.size + ')' : ''}</button></div>`;
    })()}
    <div style="overflow-x:auto;margin-top:8px"><table class="tbl" style="width:100%;font-size:12px">
      <thead><tr><th></th><th>Código</th><th>Producto</th><th style="text-align:right">Versión</th><th>Estado</th><th title="Código de quien aprobó">Aprobó</th><th style="text-align:right">Etapas</th><th style="text-align:right">min-HH/pz</th><th title="¿La ruta de Costos dice lo mismo que el estándar vigente?">Ruta de Costos</th><th title="Etapas con subpasos que suman el tiempo de la etapa">Desglose</th><th>Programa de horneado</th></tr></thead>
      <tbody id="ies-filas">${filas || '<tr><td colspan="11" style="text-align:center;color:var(--cream2)">Todavía no hay estándares</td></tr>'}</tbody></table></div>
  </div>`;
}

function iesFiltro(k, v) {
  _iesFiltro[k] = v;
  const pos = document.getElementById('ies-filas');
  if (!pos) return;
  // se re-dibuja toda la lista sin perder el foco del buscador
  const foco = document.activeElement;
  const id = foco && foco.tagName === 'INPUT' ? foco.selectionStart : null;
  iesRender();
  if (id !== null) { const inp = document.querySelector('#ies-main input[type=text]'); if (inp) { inp.focus(); try { inp.setSelectionRange(id, id); } catch (e) { /* ok */ } } }
}

// ── Pantalla: editor ────────────────────────────────────────
function _iesEditorHtml() {
  const d = _iesDraft;
  const p = _iesProd(d.producto_id);
  const guardado = !!d.id;
  const progs = ihrOpciones(d.programa_horno_id);
  const etapas = _cstEtapas.filter(e => e.activo !== false).map(e => {
    const dep = _cstDeps.find(x => _iesId(x.id) === _iesId(e.depto_id));
    return `<option value="${pmEsc(e.id)}">${pmEsc(e.nombre)}${dep ? ' · ' + pmEsc(dep.codigo) : ''}</option>`;
  }).join('');
  const optEtapa = id => _cstEtapas.filter(e => e.activo !== false || _iesId(e.id) === _iesId(id)).map(e => {
    const dep = _cstDeps.find(x => _iesId(x.id) === _iesId(e.depto_id));
    return `<option value="${pmEsc(e.id)}" ${_iesId(e.id) === _iesId(id) ? 'selected' : ''}>${pmEsc(e.nombre)}${dep ? ' · ' + pmEsc(dep.codigo) : ''}</option>`;
  }).join('');
  const nLin = d.lineas.length;
  const filas = d.lineas.map((l, i) => `<tr>
      <td style="font-weight:600">${(i + 1) * 10}</td>
      <td><select style="min-width:150px" onchange="iesLinea(${i},'etapa_id',this.value)">${optEtapa(l.etapa_id)}</select></td>
      <td><select style="width:96px" onchange="iesLinea(${i},'unidad',this.value)"><option value="kg" ${l.unidad === 'kg' ? 'selected' : ''}>kg de masa</option><option value="pz" ${l.unidad === 'pz' ? 'selected' : ''}>pieza</option></select></td>
      ${_iesTdQ(l, i)}
      <td><input type="number" min="0" step="any" value="${_iesV(l.t_tanda_min)}" style="width:72px" onchange="iesLinea(${i},'t_tanda_min',this.value)"></td>
      <td><input type="number" min="0" step="any" value="${_iesV(l.t_unidad_min)}" style="width:72px" onchange="iesLinea(${i},'t_unidad_min',this.value)"></td>
      <td><input type="number" min="0" step="any" value="${_iesV(l.personas)}" style="width:64px" onchange="iesLinea(${i},'personas',this.value)"></td>
      <td style="text-align:right" id="ies-hh-${i}">—</td>
      <td style="white-space:nowrap">
        <button class="btn btn-out btn-xs" ${i === 0 ? 'disabled' : ''} onclick="iesMoverLinea(${i},-1)" title="Subir">↑</button>
        <button class="btn btn-out btn-xs" ${i === nLin - 1 ? 'disabled' : ''} onclick="iesMoverLinea(${i},1)" title="Bajar">↓</button>
        <button class="btn btn-red btn-xs" onclick="iesQuitarLinea(${i})" title="Quitar">✕</button>
      </td></tr>
      <tr><td></td><td colspan="8" style="padding:0 6px 8px 6px">
        <button class="btn btn-out btn-xs" onclick="iesSpToggle(${i})">${_iesSpAbierto[i] ? '▾' : '▸'} Subpasos <span id="ies-sp-badge-${i}"></span></button>
        ${_iesSpAbierto[i] ? _iesSpPanelHtml(i) : ''}
      </td></tr>`).join('');
  return `<div class="card">
    <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:10px">
      <button class="btn btn-out btn-sm" onclick="iesCerrar()">‹ Estándares</button>
      <div class="ctitle" style="margin:0;flex:1">${pmEsc(p ? p.nombre : 'Estándar')}${guardado ? ' · v' + d.version : ' · nuevo'}</div>
      <span class="badge">${pmEsc(IES_ESTADOS[d.estado] || d.estado)}</span>
    </div>

    <div class="sec"><h2>1 · Producto y estado</h2></div>
    <div class="row">
      <div class="col" style="flex:2"><label>Producto</label>${pmPickHTML({ id: 'ies-prod', disabled: !!guardado, value: d.producto_id, ph: 'Buscar producto…', cb: iesCambiarProducto, items: _cstRutProd.map(x => ({ v: x.id, label: _iesProdTxt(x), orden: x.nombre })) })}</div>
      <div class="col sm"><label>Estado</label>${d.estado === 'vigente'
        ? '<div style="padding:7px 0;font-size:13px">✅ Vigente (aprobado)</div>'
        : `<select onchange="iesCab('estado',this.value)">${['borrador', 'archivado'].map(k => `<option value="${k}" ${d.estado === k ? 'selected' : ''}>${IES_ESTADOS[k]}</option>`).join('')}</select>`}</div>
    </div>
    ${d.estado === 'vigente' ? `<div style="font-size:12px;color:var(--cream2);margin-top:6px">Aprobado por <b>${pmEsc(d.aprobado_cod || '—')}</b>${d.aprobado_en ? ' el ' + pmEsc(new Date(d.aprobado_en).toLocaleString('es-CR', { dateStyle: 'medium', timeStyle: 'short' })) : ''}. Esta hoja es la fuente de la ruta de Costos. Para cambiarla: <b>⧉ Clonar</b> como nueva versión y aprobarla.</div>` : ''}

    <div class="sec" style="margin-top:14px"><h2>2 · Datos base</h2></div>
    <div class="row">
      <div class="col sm"><label>Masa cruda por pieza (g)</label><input type="number" min="0" step="any" id="ies-masa" value="${_iesV(d.masa_pieza_g)}" onchange="iesCab('masa_pieza_g',this.value)"></div>
      <div class="col sm"><label>Piezas por lote</label><input type="number" min="1" step="1" id="ies-lote" value="${_iesV(d.lote_piezas)}" onchange="iesCab('lote_piezas',this.value)"></div>
      <div class="col sm"><label>Tope de masa por tanda (kg)</label><input type="number" min="0" step="any" id="ies-tope" value="${_iesV(d.lote_tope_masa_kg)}" onchange="iesCab('lote_tope_masa_kg',this.value)"></div>
    </div>
    <div style="font-size:11px;color:var(--cream2);margin-top:4px">Los campos vacíos se calculan solos (se ven abajo): la masa sale del peso y la merma de la receta; el lote es lo que cabe en la batidora, limitado por el tope si lo ponés.</div>
    <div class="row" style="margin-top:8px">
      <div class="col" style="flex:2"><label>Programa de horneado</label><select onchange="iesCab('programa_horno_id',this.value)"><option value="">— Sin programa —</option>${progs}</select></div>
      <div class="col sm" style="align-self:flex-end"><button class="btn btn-out btn-sm" onclick="showTab('pg-ing-horno');ihrInit()">🔥 Programas…</button></div>
    </div>
    <div class="row" style="margin-top:8px">
      <div class="col"><label>Observaciones</label><textarea rows="2" onchange="iesCab('observaciones',this.value)">${pmEsc(d.observaciones)}</textarea></div>
    </div>

    <div class="sec" style="margin-top:14px"><h2>3 · Resultado calculado</h2></div>
    <div id="ies-calc"></div>

    <div class="sec" style="margin-top:14px"><h2>4 · Etapas (hoja de ruta)</h2></div>
    <div style="overflow-x:auto"><table class="tbl" style="width:100%;font-size:12px">
      <thead><tr><th>Op.</th><th>Etapa</th><th>Base</th><th title="Unidades por tanda (por defecto las piezas por lote, o los kg de masa del lote si la base es kg). En Horneado es UD/hornada: las piezas que caben en 8 kg de masa">UD/tanda</th><th>Min / tanda</th><th>Min extra / unidad</th><th>Personas</th><th style="text-align:right">min-HH / pz</th><th></th></tr></thead>
      <tbody>${filas || '<tr><td colspan="9" style="text-align:center;color:var(--cream2)">Sin etapas: agregá la primera</td></tr>'}</tbody></table></div>
    <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:8px">
      <select id="ies-nueva-etapa" style="width:auto;min-width:200px">${etapas}</select>
      <button class="btn btn-out btn-sm" onclick="iesAgregarLinea()">＋ Agregar etapa</button>
    </div>
    <div style="font-size:11px;color:var(--cream2);margin-top:4px">Solo cuenta el tiempo de manos (no esperas de fermentación ni reposos). Min por unidad = min por tanda ÷ tanda + min extra. El horneado: tanda = piezas por carga, minutos de la hornada y personas.</div>
    <div style="font-size:11px;color:var(--cream2);margin-top:4px"><b>Subpasos:</b> cada etapa se puede desglosar en acciones (a, b, c…). Los tiempos de los subpasos se miden en min-HH por tanda de la etapa y <b>deben sumar</b> el tiempo de la etapa; el libro los imprime como anexo.
      <button class="btn btn-out btn-xs" style="margin-left:6px" onclick="iesSugerirTodas()">✨ Sugerir desglose de todas las etapas</button></div>

    <div style="display:flex;gap:8px;margin-top:14px;flex-wrap:wrap">
      <button class="btn btn-gold btn-sm" onclick="iesGuardar()" ${d.estado === 'vigente' ? 'disabled title="Un estándar aprobado no se edita: clonalo como nueva versión"' : ''}>💾 Guardar</button>
      <button class="btn btn-out btn-sm" onclick="iesToggleClonar()" ${guardado ? '' : 'disabled'}>⧉ Clonar</button>
      <button class="btn btn-out btn-sm" onclick="iesToggleLibro()">📖 Libro de estándar</button>
      ${d.estado === 'vigente' ? '' : `<button class="btn btn-green btn-sm" onclick="iesAprobar()" ${_iesAprobador ? '' : 'disabled'} title="${_iesAprobador ? 'Aprueba la hoja con tu código (' + pmEsc(_iesAprobador.codigo) + ') y la aplica a la ruta de Costos' : 'Tu usuario no está autorizado para aprobar estándares'}">✅ Aprobar y aplicar a la ruta</button>`}
      <span style="flex:1"></span>
      <button class="btn btn-red btn-sm" onclick="iesEliminar()" ${guardado && d.estado !== 'vigente' ? '' : 'disabled'} title="${guardado && d.estado === 'vigente' ? 'Un estándar vigente no se elimina: archivalo primero' : ''}">🗑 Eliminar</button>
    </div>
    ${_iesClonar ? `<div style="margin-top:10px;padding:10px;border:1px dashed var(--gold);border-radius:8px">
      <label>Clonar a…</label>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:4px"><span style="flex:1;min-width:200px">${pmPickHTML({ id: 'ies-clon-prod', value: d.producto_id, ph: 'Buscar producto…', items: _cstRutProd.map(x => ({ v: x.id, label: _iesProdTxt(x) + (_iesId(x.id) === _iesId(d.producto_id) ? ' (mismo producto: nueva versión)' : ''), orden: x.nombre })) })}</span>
        <button class="btn btn-gold btn-sm" onclick="iesClonarCrear()">Crear copia</button>
        <button class="btn btn-out btn-sm" onclick="iesToggleClonar()">Cancelar</button></div>
      <div style="font-size:11px;color:var(--cream2);margin-top:4px">La copia queda como borrador con las mismas etapas. Si es otro producto, la masa, el lote y el tope se calculan de nuevo para ese producto.</div></div>` : ''}
    <div id="ies-libro">${_iesLibro ? _iesLibroMarco() : ''}</div>
  </div>`;
}

function ihrOpciones(actualId) {
  return _ihrProgs.map(p => `<option value="${pmEsc(p.id)}" ${actualId && String(p.id) === String(actualId) ? 'selected' : ''}>${p.numero == null ? '' : 'P' + pmEsc(p.numero) + ' · '}${pmEsc(p.nombre)}</option>`).join('');
}

function _iesLibroMarco() {
  return `<div class="sec" style="margin-top:14px"><h2>Libro de estándar</h2></div>
    <div style="display:flex;gap:8px;margin-bottom:8px;flex-wrap:wrap">
      <button class="btn btn-gold btn-sm" onclick="iesLibroImprimir()">🖨 Imprimir / PDF</button>
      <button class="btn btn-out btn-sm" onclick="iesToggleLibro()">Cerrar</button></div>
    <iframe id="ies-frame" style="width:100%;height:960px;border:1px solid #CBD5E1;border-radius:6px;background:#fff"></iframe>`;
}

// Recalcula el panel de resultado, los min-HH de cada fila y el libro, sin redibujar los campos (no se pierde el foco)
function iesRefrescarCalc() {
  const d = _iesDraft;
  const el = document.getElementById('ies-calc');
  if (!d || !el) return;
  let r;
  try { r = iesDatos(d); } catch (e) { console.warn('[iesRefrescarCalc]', e.message); el.innerHTML = '<div class="ph"><span class="ph-icon">⚠️</span>No se pudo calcular: ' + pmEsc(e.message) + '</div>'; return; }
  if (!r) { el.innerHTML = '<div class="nota">Elegí un producto</div>'; return; }
  const m = document.getElementById('ies-masa'), l = document.getElementById('ies-lote');
  if (m) m.placeholder = r.mi.g > 0 ? _iesN(r.mi.g, 1) + ' (automática)' : 'sin dato';
  if (l) l.placeholder = r.auto ? r.auto + ' (automático)' : '';
  r.filas.forEach((f, i) => { const c = document.getElementById('ies-hh-' + i); if (c) c.textContent = _iesN(f.hhPz, 2); });
  d.lineas.forEach((l, i) => { _iesSpRefrescar(i); });
  const pend = _iesPendientes(r, d);
  const res = r.resumen;
  el.innerHTML = `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:8px;font-size:12px">
      <div><span style="color:var(--cream2)">Receta</span><br><b>${r.receta ? pmEsc(r.receta.code + ' · ' + r.receta.name) : '—'}</b></div>
      <div><span style="color:var(--cream2)">Peso terminado</span><br><b>${r.mi.peso > 0 ? _iesN(r.mi.peso, 1) + ' g' : '—'}</b></div>
      <div><span style="color:var(--cream2)">Masa cruda por pieza</span><br><b>${r.mi.g > 0 ? _iesN(r.mi.g, 1) + ' g' : '—'}</b> <span style="color:var(--cream2)">(${r.mi.origen === 'ruta' ? 'escrita a mano' : r.mi.origen === 'receta' ? pmEsc(cstMasaPiezaFormula(r.mi)) : 'peso del producto'})</span></div>
      <div><span style="color:var(--cream2)">Lote estándar</span><br><b>${r.lote > 0 ? r.lote + ' pz = ' + _iesN(r.masaLoteG / 1000, 2) + ' kg de masa' : '—'}</b></div>
      <div><span style="color:var(--cream2)">Batidora</span><br><b>${r.rec.pctLimite === null ? '—' : _iesN(r.rec.harinaLoteG, 0) + ' g de ' + _iesN(r.limite, 0) + ' g (' + _iesN(r.rec.pctLimite, 0) + ' %)'}</b></div>
      <div><span style="color:var(--cream2)">min-HH por pieza / por lote / por kg</span><br><b>${_iesN(res.hhPz, 2)} / ${_iesN(res.hhLote, 1)} / ${_iesN(res.hhKg, 2)}</b></div>
      <div><span style="color:var(--cream2)">Minutos de reloj por pieza</span><br><b>${_iesN(res.relojPz, 2)}</b></div>
      <div><span style="color:var(--cream2)">Horas de horno por lote</span><br><b>${_iesN(res.hornoHLote, 2)}</b></div>
    </div>
    ${pend.length ? `<div style="margin-top:8px;font-size:12px;color:#b45309"><b>Datos que faltan o conviene revisar:</b><br>${pend.map(a => '⚠ ' + pmEsc(a)).join('<br>')}</div>` : '<div style="margin-top:8px;font-size:12px;color:var(--green,#2E6B45)">✓ Sin pendientes</div>'}`;
  const fr = document.getElementById('ies-frame');
  if (fr) fr.srcdoc = cstHojaHtml(r);
}

// ── Subpasos ────────────────────────────────────────────────
function _iesCtxProd(prodId) { return ispCtx(_iesProd(prodId) || {}); }

function _iesSpEstadoTxt(i) {
  const l = _iesDraft && _iesDraft.lineas[i];
  if (!l) return '';
  const st = ispEstado(l, l.subpasos);
  if (st.estado === 'vacio') return `<span style="color:var(--cream2)">Sin desglose · la etapa tiene ${_iesN(st.esp, 2)} min-HH por tanda</span>`;
  if (st.estado === 'ok') return `<span style="color:var(--green,#2E6B45)">✓ Suman ${_iesN(st.suma, 2)} min-HH = la etapa</span>`;
  return `<span style="color:#b45309">⚠ Suman ${_iesN(st.suma, 2)} y la etapa tiene ${_iesN(st.esp, 2)} min-HH (${st.dif > 0 ? 'sobran' : 'faltan'} ${_iesN(Math.abs(st.dif), 2)})</span>`;
}

function _iesSpPanelHtml(i) {
  const l = _iesDraft.lineas[i];
  const letra = j => String.fromCharCode(97 + (j % 26));
  const n = l.subpasos.length;
  const filas = l.subpasos.map((s, j) => {
    const seg = ispSegPorPieza(l, s.m);
    return `<tr>
      <td style="width:24px;font-weight:600">${letra(j)})</td>
      <td><input type="text" value="${pmEsc(s.t)}" style="width:100%;min-width:220px" onchange="iesSpCampo(${i},${j},'t',this.value)"></td>
      <td><input type="number" min="0" step="any" value="${_iesV(s.m)}" style="width:80px" onchange="iesSpCampo(${i},${j},'m',this.value)"></td>
      <td id="ies-sp-seg-${i}-${j}" style="font-size:11px;color:var(--cream2);white-space:nowrap">${seg === null ? '' : _iesN(seg, 0) + ' s por pieza'}</td>
      <td><select style="width:96px" onchange="iesSpCampo(${i},${j},'o',this.value)"><option value="e" ${s.o !== 'm' ? 'selected' : ''}>Estimado</option><option value="m" ${s.o === 'm' ? 'selected' : ''}>Medido</option></select></td>
      <td style="white-space:nowrap">
        <button class="btn btn-out btn-xs" ${j === 0 ? 'disabled' : ''} onclick="iesSpMover(${i},${j},-1)">↑</button>
        <button class="btn btn-out btn-xs" ${j === n - 1 ? 'disabled' : ''} onclick="iesSpMover(${i},${j},1)">↓</button>
        <button class="btn btn-red btn-xs" onclick="iesSpQuitar(${i},${j})">✕</button></td></tr>`;
  }).join('');
  return `<div style="margin-top:6px;padding:8px;border:1px solid var(--line,#ddd);border-radius:8px">
    <table style="width:100%;font-size:12px"><thead><tr><th></th><th style="text-align:left">Subpaso (acción de manos)</th><th style="text-align:left">min-HH por tanda</th><th></th><th style="text-align:left">Tiempo</th><th></th></tr></thead>
    <tbody>${filas || '<tr><td colspan="6" style="color:var(--cream2)">Sin subpasos</td></tr>'}</tbody></table>
    <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:6px">
      <button class="btn btn-out btn-xs" onclick="iesSpAgregar(${i})">＋ Subpaso</button>
      <button class="btn btn-out btn-xs" onclick="iesSugerir(${i})">✨ Sugerir desglose</button>
      <span id="ies-sp-st-${i}" style="font-size:12px">${_iesSpEstadoTxt(i)}</span></div></div>`;
}

// Actualiza solo los textos de estado (sin redibujar los campos: no se pierde el foco)
function _iesSpRefrescar(i) {
  const l = _iesDraft && _iesDraft.lineas[i];
  if (!l) return;
  const b = document.getElementById('ies-sp-badge-' + i);
  if (b) {
    const st = ispEstado(l, l.subpasos);
    b.innerHTML = st.estado === 'vacio' ? '<span style="color:var(--cream2)">(sin desglose)</span>'
      : st.estado === 'ok' ? `<span style="color:var(--green,#2E6B45)">(${st.n} · ✓ suman ${_iesN(st.suma, 2)})</span>` : `<span style="color:#b45309">(${st.n} · ⚠ suman ${_iesN(st.suma, 2)} de ${_iesN(st.esp, 2)})</span>`;
  }
  const s = document.getElementById('ies-sp-st-' + i);
  if (s) s.innerHTML = _iesSpEstadoTxt(i);
  l.subpasos.forEach((sp, j) => { const c = document.getElementById(`ies-sp-seg-${i}-${j}`); if (c) { const seg = ispSegPorPieza(l, sp.m); c.textContent = seg === null ? '' : _iesN(seg, 0) + ' s por pieza'; } });
}

function iesSpToggle(i) { _iesSpAbierto[i] = !_iesSpAbierto[i]; iesRender(); }

function iesSpAgregar(i) {
  const l = _iesDraft && _iesDraft.lineas[i];
  if (!l) return;
  l.subpasos.push({ t: '', m: 0, o: 'e' });
  _iesSpAbierto[i] = true;
  iesRender();
}

function iesSpQuitar(i, j) { const l = _iesDraft && _iesDraft.lineas[i]; if (l) { l.subpasos.splice(j, 1); iesRender(); } }

function iesSpMover(i, j, dir) {
  const l = _iesDraft && _iesDraft.lineas[i];
  if (!l) return;
  const k = j + dir;
  if (k < 0 || k >= l.subpasos.length) return;
  const t = l.subpasos[j]; l.subpasos[j] = l.subpasos[k]; l.subpasos[k] = t;
  iesRender();
}

function iesSpCampo(i, j, k, v) {
  const l = _iesDraft && _iesDraft.lineas[i];
  const s = l && l.subpasos[j];
  if (!s) return;
  if (k === 'm') s.m = _iesNum(v) === null ? 0 : _iesNum(v);
  else if (k === 'o') s.o = v === 'm' ? 'm' : 'e';
  else s.t = String(v);
  iesRefrescarCalc();
}

// Desglose sugerido por reglas (plantillas por etapa); suma exacta el tiempo de la etapa. Los tiempos que Victor midió van como «Medido».
function iesSugerir(i) {
  const l = _iesDraft && _iesDraft.lineas[i];
  if (!l) return;
  if (l.subpasos.length && !confirm('Esta etapa ya tiene subpasos. ¿Reemplazarlos por la sugerencia?')) return;
  const et = _iesEtapa(l.etapa_id);
  l.subpasos = ispSugerir(l, et ? et.codigo : '', _iesCtxProd(_iesDraft.producto_id), et ? et.nombre : '');
  _iesSpAbierto[i] = true;
  iesRender();
}

function iesSugerirTodas() {
  const d = _iesDraft;
  if (!d || !d.lineas.length) return;
  const con = d.lineas.filter(l => l.subpasos.length).length;
  if (con && !confirm(`${con} etapa${con === 1 ? ' ya tiene' : 's ya tienen'} subpasos y se reemplazarán por la sugerencia. ¿Continuar?`)) return;
  const ctx = _iesCtxProd(d.producto_id);
  d.lineas.forEach(l => { const et = _iesEtapa(l.etapa_id); l.subpasos = ispSugerir(l, et ? et.codigo : '', ctx, et ? et.nombre : ''); });
  pmToast('Desglose sugerido ✓ — revisá los tiempos y marcá como «Medido» los que cronometres');
  iesRender();
}

// ── Edición ─────────────────────────────────────────────────
function iesNuevo() {
  const id = (document.getElementById('ies-nuevo-prod') || {}).value;
  if (!id) { pmToast('Elegí primero el producto', 'err'); return; }
  _iesDraft = _iesBorradorNuevo(id);
  _iesClonar = false; _iesLibro = false;
  iesRender();
}

function iesAbrir(id) {
  const e = _iesDeEstandar(id);
  if (!e) return;
  _iesDraft = _iesBorradorDe(e);
  _iesClonar = false; _iesLibro = false; _iesSpAbierto = {};
  iesRender();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function iesCerrar() { _iesDraft = null; _iesClonar = false; _iesLibro = false; _iesSpAbierto = {}; iesRender(); }

function iesCambiarProducto(id) { if (_iesDraft && !_iesDraft.id) { _iesDraft.producto_id = _iesId(id); iesRender(); } }

function iesCab(k, v) {
  if (!_iesDraft) return;
  if (k === 'estado' && v === 'vigente') return; // vigente solo se llega aprobando
  if (k === 'lote_piezas' || k === 'masa_pieza_g' || k === 'lote_tope_masa_kg') {
    // el UD/tanda por defecto de las líneas sigue al encabezado (las cambiadas a mano no se tocan)
    if (_iesSincDefectos(() => { _iesDraft[k] = v; })) iesRender(); else iesRefrescarCalc();
    return;
  }
  _iesDraft[k] = v;
  iesRefrescarCalc();
}

function iesLinea(i, k, v) {
  const l = _iesDraft && _iesDraft.lineas[i];
  if (!l) return;
  if (k === 'etapa_id' || k === 'unidad') {
    // al cambiar etapa o base, si el UD/tanda seguía en su valor por defecto pasa al nuevo valor por defecto
    const sigue = Number(l.q_tanda) === _iesDefectoQ(_iesDraft, l);
    if (k === 'etapa_id') l.etapa_id = _iesId(v); else l.unidad = v === 'pz' ? 'pz' : 'kg';
    if (sigue) l.q_tanda = _iesDefectoQ(_iesDraft, l);
    iesRender();
    return;
  }
  l[k] = _iesNum(v) === null ? 0 : _iesNum(v);
  iesRefrescarCalc();
}

function iesAgregarLinea() {
  if (!_iesDraft) return;
  const id = (document.getElementById('ies-nueva-etapa') || {}).value;
  const et = _iesEtapa(id);
  if (!et) { pmToast('No hay etapas: se crean en Costos → Etapas y rutas', 'err'); return; }
  _iesDraft.lineas.push(_iesLineaNueva(et, _iesDraft));
  iesRender();
}

function iesQuitarLinea(i) { if (_iesDraft) { _iesDraft.lineas.splice(i, 1); _iesSpAbierto = {}; iesRender(); } }

function iesMoverLinea(i, dir) {
  if (!_iesDraft) return;
  const j = i + dir, ls = _iesDraft.lineas;
  if (j < 0 || j >= ls.length) return;
  const t = ls[i]; ls[i] = ls[j]; ls[j] = t;
  _iesSpAbierto = {};
  iesRender();
}

function iesToggleClonar() { _iesClonar = !_iesClonar; iesRender(); }

function iesToggleLibro() { _iesLibro = !_iesLibro; iesRender(); }

function iesLibroImprimir() {
  const fr = document.getElementById('ies-frame');
  if (fr && fr.contentWindow) {
    try { fr.contentWindow.focus(); fr.contentWindow.print(); return; } catch (e) { /* se prueba con ventana nueva */ }
  }
  const r = _iesDraft ? iesDatos(_iesDraft) : null;
  if (!r) return;
  const w = window.open('', '_blank');
  if (!w) { pmToast('El navegador bloqueó la ventana — permití ventanas emergentes para imprimir', 'err'); return; }
  w.document.open(); w.document.write(cstHojaHtml(r)); w.document.close();
  setTimeout(() => { try { w.focus(); w.print(); } catch (e) { /* imprimir a mano */ } }, 300);
}

// ── Guardar ─────────────────────────────────────────────────
function _iesCabecera(d) {
  const p = _iesProd(d.producto_id);
  const lote = parseInt(d.lote_piezas, 10), masa = _iesNum(d.masa_pieza_g), tope = _iesNum(d.lote_tope_masa_kg);
  return {
    producto_id: _iesId(d.producto_id), producto_cod: p ? p.codigo || null : null, version: d.version, estado: d.estado,
    lote_piezas: lote > 0 ? lote : null, masa_pieza_g: masa > 0 ? masa : null, lote_tope_masa_kg: tope > 0 ? tope : null,
    programa_horno_id: d.programa_horno_id || null, observaciones: String(d.observaciones || '').trim() || null, origen: d.origen || 'manual',
    aprobado_por: d.aprobado_por || null, aprobado_cod: d.aprobado_cod || null, aprobado_en: d.aprobado_en || null,
  };
}

function _iesFilasEtapas(estandarId, lineas) {
  return lineas.map((l, i) => ({
    estandar_id: estandarId, orden: i + 1, etapa_id: _iesId(l.etapa_id), unidad: l.unidad === 'pz' ? 'pz' : 'kg',
    q_tanda: Number(l.q_tanda), t_tanda_min: Number(l.t_tanda_min) || 0, t_unidad_min: Number(l.t_unidad_min) || 0, personas: Number(l.personas) || 0,
    nota: String(l.nota || '').trim() || null,
    subpasos: _iesSubLimpios(l.subpasos),
  }));
}

// Guarda el borrador en pantalla. Devuelve true si quedó guardado.
// Candado: si ya hay un guardado en curso (doble clic, clic + aprobación) la segunda llamada se descarta.
// Sin él, dos guardados simultáneos leían las mismas etapas viejas, las borraban y cada uno insertaba las suyas
// (etapas duplicadas, 7-dic-2026).
let _iesGuardando = false;
async function iesGuardar(silencioso) {
  if (_iesGuardando) return false;
  _iesGuardando = true;
  try { return await _iesGuardarCore(silencioso); }
  finally { _iesGuardando = false; }
}

async function _iesGuardarCore(silencioso) {
  const d = _iesDraft;
  if (!d) return false;
  if (!_iesProd(d.producto_id)) { pmToast('Elegí el producto', 'err'); return false; }
  for (let i = 0; i < d.lineas.length; i++) {
    const l = d.lineas[i];
    if (!(Number(l.q_tanda) > 0)) { pmToast(`Etapa ${(i + 1) * 10}: la tanda debe ser mayor que 0`, 'err'); return false; }
    if (!(Number(l.t_tanda_min) > 0) && !(Number(l.t_unidad_min) > 0)) { pmToast(`Etapa ${(i + 1) * 10}: falta el tiempo`, 'err'); return false; }
  }
  if (d.estado === 'vigente' && !d.lineas.length) { pmToast('Un estándar vigente necesita al menos una etapa', 'err'); return false; }
  if (d.estado === 'vigente' && !d._aprobando) { pmToast('Un estándar aprobado no se edita: usá ⧉ Clonar para crear la nueva versión', 'err', 5000); return false; }
  try {
    // un solo vigente por producto: primero se archiva el anterior
    if (d.estado === 'vigente') {
      for (const o of _iesDeProducto(d.producto_id)) {
        if (o.estado === 'vigente' && _iesId(o.id) !== _iesId(d.id)) await pmDB.update('ing_estandar', o.id, { estado: 'archivado' });
      }
    }
    if (!d.id) {
      d.version = _iesSigVersion(d.producto_id);
      const rows = await pmDB.insert('ing_estandar', _iesCabecera(d));
      if (!rows || !rows[0]) throw new Error('no se creó el estándar');
      d.id = rows[0].id;
    } else {
      await pmDB.update('ing_estandar', d.id, _iesCabecera(d));
      const viejas = (_iesLin[d.id] || []).map(l => l.id);
      if (viejas.length) await pmDB.hardDeleteMany('ing_estandar_etapa', viejas);
    }
    if (d.lineas.length) await pmDB.insert('ing_estandar_etapa', _iesFilasEtapas(d.id, d.lineas), false);
    await iesCargar();
    const e = _iesDeEstandar(d.id);
    if (e) _iesDraft = _iesBorradorDe(e);
    if (!silencioso) { pmToast('Estándar guardado ✓'); iesRender(); }
    return true;
  } catch (e) {
    console.warn('[iesGuardar]', e.message);
    pmToast('⚠️ No se pudo guardar: ' + _cstErr(e, 'sql_ingenieria.sql'), 'err', 6000);
    try { await iesCargar(); } catch (x) { /* ok */ }
    return false;
  }
}

async function iesClonarCrear() {
  const d = _iesDraft;
  if (!d || !d.id) return;
  const destino = (document.getElementById('ies-clon-prod') || {}).value || d.producto_id;
  const mismo = _iesId(destino) === _iesId(d.producto_id);
  const copia = {
    id: null, producto_id: _iesId(destino), version: 0, estado: 'borrador',
    lote_piezas: mismo ? d.lote_piezas : '', masa_pieza_g: mismo ? d.masa_pieza_g : '', lote_tope_masa_kg: mismo ? d.lote_tope_masa_kg : '',
    programa_horno_id: d.programa_horno_id, observaciones: d.observaciones, origen: 'clon',
    lineas: d.lineas.map(l => Object.assign({}, l, { subpasos: (l.subpasos || []).map(x => Object.assign({}, x)) })),
  };
  _iesDraft = copia;
  _iesClonar = false;
  const ok = await iesGuardar(true);
  if (ok) pmToast(mismo ? `Nueva versión v${_iesDraft.version} creada como borrador ✓` : 'Estándar clonado al otro producto ✓ — revisá los tiempos');
  else _iesDraft = d;
  iesRender();
}

async function iesEliminar() {
  const d = _iesDraft;
  if (!d || !d.id || d.estado === 'vigente') return;
  const p = _iesProd(d.producto_id);
  if (!confirm(`¿Eliminar el estándar v${d.version} de "${p ? p.nombre : ''}"? No se puede deshacer.`)) return;
  try {
    await pmDB.hardDelete('ing_estandar', d.id);
    await iesCargar();
    _iesDraft = null;
    pmToast('Estándar eliminado');
    iesRender();
  } catch (e) {
    console.warn('[iesEliminar]', e.message);
    pmToast('⚠️ No se pudo eliminar: ' + _cstErr(e, 'sql_ingenieria.sql'), 'err', 6000);
  }
}

// ── Aplicar a la ruta de Costos ─────────────────────────────
// Aprobación: única vía para que un estándar quede vigente y alimente la ruta de Costos.
// Graba el código del aprobador y la fecha; luego escribe la ruta desde la hoja.
async function iesAprobar() {
  const d = _iesDraft;
  if (!d) return;
  if (!_iesAprobador) { pmToast('Tu usuario no está autorizado para aprobar estándares', 'err'); return; }
  const p = _iesProd(d.producto_id);
  if (!p) { pmToast('Elegí el producto', 'err'); return; }
  if (!d.lineas.length) { pmToast('El estándar no tiene etapas', 'err'); return; }
  const dat = iesDatos(d);
  const pend = dat ? _iesPendientes(dat, d) : [];
  const dif = pend.filter(x => /subpasos suman/.test(x));
  if (dif.length) { pmToast('No se puede aprobar: ' + dif[0] + (dif.length > 1 ? ` (y ${dif.length - 1} más)` : ''), 'err', 7000); return; }
  const ruta0 = _cstRutaDe(p.id);
  const nAct = ruta0 ? _cstRutaLineas(ruta0.id).length : 0;
  const aviso = pend.length ? `\n\nPendientes (no bloquean):\n- ${pend.join('\n- ')}` : '';
  if (!confirm(`Aprobar con tu código «${_iesAprobador.codigo}» el estándar de "${p.nombre}".\nQueda vigente y reemplaza la ruta de Costos (${nAct} etapa${nAct === 1 ? '' : 's'} actuales por ${d.lineas.length} del estándar).${aviso}\n\n¿Aprobar?`)) return;
  await _iesAprobarCore(p);
  iesRender();
}

// Núcleo de la aprobación sobre _iesDraft: lo deja vigente con el código del aprobador y escribe la ruta de Costos.
// Devuelve 'ok' | 'ruta' (aprobado pero la ruta no se pudo escribir) | 'no' (no se aprobó).
async function _iesAprobarCore(p, silencioso) {
  const d = _iesDraft;
  const antes = { estado: d.estado, por: d.aprobado_por, cod: d.aprobado_cod, en: d.aprobado_en };
  d.estado = 'vigente'; d._aprobando = true;
  d.aprobado_por = _iesAprobador.user_id; d.aprobado_cod = _iesAprobador.codigo; d.aprobado_en = new Date().toISOString();
  const ok = await iesGuardar(true);
  if (!ok) {
    if (_iesDraft) { _iesDraft.estado = antes.estado; _iesDraft.aprobado_por = antes.por; _iesDraft.aprobado_cod = antes.cod; _iesDraft.aprobado_en = antes.en; delete _iesDraft._aprobando; }
    return 'no';
  }
  try {
    const dd = _iesDraft;
    const masa = _iesNum(dd.masa_pieza_g) > 0 ? _iesNum(dd.masa_pieza_g) : null;
    let ruta = _cstRutaDe(p.id);
    if (!ruta) {
      const rows = await pmDB.insert('cost_rutas', { producto_id: p.id, masa_pieza_g: masa });
      ruta = rows && rows[0];
      if (!ruta) throw new Error('no se creó la ruta');
    } else {
      await pmDB.update('cost_rutas', ruta.id, { masa_pieza_g: masa });
      const viejas = _cstRutaLineas(ruta.id).map(l => l.id);
      if (viejas.length) await pmDB.hardDeleteMany('cost_ruta_etapas', viejas);
    }
    await pmDB.insert('cost_ruta_etapas', dd.lineas.map((l, i) => ({
      ruta_id: ruta.id, etapa_id: l.etapa_id, orden: i + 1, unidad: l.unidad === 'pz' ? 'pz' : 'kg',
      q_tanda: Number(l.q_tanda), t_tanda_min: Number(l.t_tanda_min) || 0, t_unidad_min: Number(l.t_unidad_min) || 0, personas: Number(l.personas) || 0,
    })), false);
    await cstRutDatos();
    if (!silencioso) pmToast(`Estándar aprobado por ${_iesAprobador.codigo} ✓ — la ruta de Costos quedó igual a la hoja`, 'ok', 5000);
    return 'ok';
  } catch (e) {
    console.warn('[iesAprobar]', e.message);
    if (!silencioso) pmToast('⚠️ El estándar quedó aprobado pero la ruta no se pudo escribir: ' + _cstErr(e, 'sql_costos_rutas.sql') + ' — la lista mostrará «⚠ Difiere»; avisame para reintentar', 'err', 9000);
    try { await cstRutDatos(); } catch (x) { /* ok */ }
    return 'ruta';
  }
}

// ── Aprobar varios borradores desde la lista ──
let _iesSelAp = new Set();   // ids de estándares marcados en la lista
function iesAprMarcar(id) { if (_iesSelAp.has(id)) _iesSelAp.delete(id); else _iesSelAp.add(id); iesRender(); }
function iesAprMarcarTodos(on) {
  _iesSelAp = new Set(on ? _iesEst.filter(e => e.estado === 'borrador' && (_iesLin[e.id] || []).length).map(e => _iesId(e.id)) : []);
  iesRender();
}
async function iesAprobarVarios() {
  if (!_iesAprobador) { pmToast('Tu usuario no está autorizado para aprobar estándares', 'err'); return; }
  const ests = _iesEst.filter(e => _iesSelAp.has(_iesId(e.id)) && e.estado === 'borrador');
  if (!ests.length) { pmToast('Marca al menos un borrador', 'err'); return; }
  // se validan todos antes de aprobar ninguno
  const listos = [], rechazados = [];
  ests.forEach(e => {
    const d = _iesBorradorDe(e), p = _iesProd(d.producto_id);
    if (!p) { rechazados.push(`${e.producto_cod || '?'}: producto no encontrado`); return; }
    if (!d.lineas.length) { rechazados.push(`${p.codigo || p.nombre}: sin etapas`); return; }
    const dat = iesDatos(d);
    const dif = (dat ? _iesPendientes(dat, d) : []).filter(x => /subpasos suman/.test(x));
    if (dif.length) { rechazados.push(`${p.codigo || p.nombre}: ${dif[0]}`); return; }
    listos.push({ d, p });
  });
  if (!listos.length) { pmToast('Ninguno se puede aprobar: ' + rechazados.join(' · '), 'err', 9000); return; }
  const txt = listos.map(x => `• ${x.p.codigo || ''} ${x.p.nombre} (v${x.d.version})`).join('\n');
  if (!confirm(`Aprobar con tu código «${_iesAprobador.codigo}» ${listos.length} estándar${listos.length === 1 ? '' : 'es'}:\n${txt}\n\nCada uno queda vigente, archiva su versión anterior y reemplaza la ruta de Costos.` +
    (rechazados.length ? `\n\nNo se aprobarán (revísalos):\n- ${rechazados.join('\n- ')}` : '') + '\n\n¿Aprobar?')) return;
  const btn = document.getElementById('ies-btn-aprobar-varios');
  let ok = 0; const fallos = [];
  for (let k = 0; k < listos.length; k++) {
    if (btn) { btn.disabled = true; btn.textContent = `Aprobando ${k + 1}/${listos.length}…`; }
    _iesDraft = listos[k].d;
    const r = await _iesAprobarCore(listos[k].p, true);
    if (r === 'ok') ok++; else fallos.push(`${listos[k].p.codigo || listos[k].p.nombre}${r === 'ruta' ? ' (aprobado, falta escribir la ruta)' : ''}`);
  }
  _iesDraft = null; _iesSelAp = new Set();
  try { await iesCargar(); } catch (e) { /* ok */ }
  const malos = fallos.concat(rechazados);
  pmToast(`Aprobados por ${_iesAprobador.codigo}: ${ok} de ${ests.length}` + (malos.length ? ' — revisar: ' + malos.join(' · ') : ' ✓'), malos.length ? 'err' : 'ok', malos.length ? 10000 : 5000);
  iesRender();
}

