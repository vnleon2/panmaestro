// ing_estandar.js — Ingeniería Industrial · Creación de estándar (prefijo ies)
//
// DISEÑO: módulo independiente (tablas propias ing_estandar e ing_estandar_etapa, sql_ingenieria.sql).
// El ESTÁNDAR es la fuente única de los tiempos de un producto; lo demás se deriva de él:
//   · "Aplicar a ruta de Costos" escribe la ruta (cost_rutas + cost_ruta_etapas) a partir del estándar vigente.
//   · "Libro de estándar" imprime la hoja de estándares de producción (costos_hoja.js) con los datos del estándar.
// Cada producto tiene versiones (borrador, vigente, archivado); solo una vigente. Se puede clonar una versión
// (misma pieza, nueva versión) o llevarla a otro producto.
// Las rutas que ya existen en Costos se importan una sola vez como estándar v1 (iesImportarRutas).
//
// Lee de Costos: etapas, rutas, productos, receta y cálculo de la hoja (cstRutDatos, cstRutaCalc, cstHojaDatos,
// cstHojaHtml). Solo escribe fuera de sus tablas al "Aplicar a ruta de Costos".
// Depende de pm_core.js, costos_*.js y ing_horno.js.

let _iesEst = [];            // estándares (cabecera)
let _iesLin = {};            // estandar_id -> líneas ordenadas
let _iesDraft = null;        // estándar en edición
let _iesClonar = false;      // panel de clonar abierto
let _iesLibro = false;       // libro (vista previa) abierto
let _iesFiltro = { q: '', estado: '' };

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

function _iesLineaNueva(etapa) {
  return { etapa_id: etapa ? etapa.id : '', unidad: etapa && etapa.unidad_defecto === 'pz' ? 'pz' : 'kg', q_tanda: 1, t_tanda_min: 0, t_unidad_min: 0, personas: 1, nota: '' };
}

function _iesBorradorNuevo(prodId) {
  return { id: null, producto_id: _iesId(prodId), version: 0, estado: 'borrador', lote_piezas: '', masa_pieza_g: '', lote_tope_masa_kg: '', programa_horno_id: '', observaciones: '', origen: 'manual', lineas: [] };
}

function _iesBorradorDe(e) {
  return {
    id: e.id, producto_id: _iesId(e.producto_id), version: Number(e.version), estado: e.estado,
    lote_piezas: _iesV(e.lote_piezas), masa_pieza_g: _iesV(e.masa_pieza_g), lote_tope_masa_kg: _iesV(e.lote_tope_masa_kg),
    programa_horno_id: e.programa_horno_id || '', observaciones: e.observaciones || '', origen: e.origen || 'manual',
    lineas: (_iesLin[e.id] || []).map(l => ({
      etapa_id: _iesId(l.etapa_id), unidad: l.unidad === 'pz' ? 'pz' : 'kg', q_tanda: Number(l.q_tanda), t_tanda_min: Number(l.t_tanda_min),
      t_unidad_min: Number(l.t_unidad_min), personas: Number(l.personas), nota: l.nota || '',
    })),
  };
}

// ── Cálculo (puro, sobre un borrador) ───────────────────────
function _iesLineasCalc(draft) {
  return draft.lineas.map((l, i) => ({
    etapa_id: l.etapa_id, orden: i + 1, unidad: l.unidad === 'pz' ? 'pz' : 'kg',
    q_tanda: Number(l.q_tanda) || 0, t_tanda_min: Number(l.t_tanda_min) || 0, t_unidad_min: Number(l.t_unidad_min) || 0, personas: Number(l.personas) || 0,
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

async function iesInit() {
  if (!pmDB.disponible()) { pmToast('Sin conexión Supabase', 'err'); return; }
  const el = document.getElementById('ies-main');
  if (el && !_iesDraft) el.innerHTML = '<div class="ph"><span class="ph-icon">⏳</span>Cargando…</div>';
  try {
    await _iesCargarCostos();
    await ihrCargar();
    await iesCargar();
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

function _iesListaHtml() {
  const q = (_iesFiltro.q || '').trim().toLowerCase();
  const items = _iesEst.map(e => ({ e, p: _iesProd(e.producto_id) }))
    .filter(x => (!_iesFiltro.estado || x.e.estado === _iesFiltro.estado)
      && (!q || ((x.p ? _iesProdTxt(x.p) : x.e.producto_cod || '').toLowerCase().includes(q))))
    .sort((a, b) => String(a.p ? a.p.nombre : '').localeCompare(String(b.p ? b.p.nombre : ''), 'es') || b.e.version - a.e.version);
  const conEst = new Set(_iesEst.map(e => _iesId(e.producto_id)));
  const candidatos = _cstRutProd.filter(p => !conEst.has(_iesId(p.id)) && _cstRutaDe(p.id) && _cstRutaLineas(_cstRutaDe(p.id).id).length);
  const sinEst = _cstRutProd.filter(p => !conEst.has(_iesId(p.id))).length;
  const vig = _iesEst.filter(e => e.estado === 'vigente').length;
  const opcProd = pmOrdenar(_cstRutProd, 'nombre').map(p => `<option value="${pmEsc(p.id)}">${pmEsc(_iesProdTxt(p))}${conEst.has(_iesId(p.id)) ? '' : ' (sin estándar)'}</option>`).join('');
  const filas = items.map(({ e, p }) => {
    const prog = e.programa_horno_id ? ihrPrograma(e.programa_horno_id) : null;
    return `<tr style="cursor:pointer" onclick="iesAbrir('${_iesId(e.id)}')">
      <td style="font-family:'DM Mono',monospace;font-size:10px">${pmEsc(p ? p.codigo || '' : e.producto_cod || '')}</td>
      <td>${pmEsc(p ? p.nombre : '(producto no encontrado)')}</td>
      <td style="text-align:right">v${e.version}</td>
      <td><span class="badge">${pmEsc(IES_ESTADOS[e.estado] || e.estado)}</span></td>
      <td style="text-align:right">${(_iesLin[e.id] || []).length}</td>
      <td style="text-align:right">${_iesN(_iesHhPz(e), 2)}</td>
      <td>${pmEsc(prog ? (prog.numero == null ? '' : 'P' + prog.numero + ' · ') + prog.nombre : '—')}</td></tr>`;
  }).join('');
  return `<div class="card">
    <div style="font-size:12px;margin-bottom:10px">${_iesEst.length} estándar${_iesEst.length === 1 ? '' : 'es'} · ${vig} vigente${vig === 1 ? '' : 's'} · ${sinEst} producto${sinEst === 1 ? '' : 's'} sin estándar</div>
    <div class="row">
      <div class="col" style="flex:2"><label>Crear estándar para…</label><select id="ies-nuevo-prod"><option value="">— Elegí el producto —</option>${opcProd}</select></div>
      <div class="col sm" style="align-self:flex-end"><button class="btn btn-gold btn-sm" onclick="iesNuevo()">＋ Nuevo estándar</button></div>
    </div>
    ${candidatos.length ? `<div style="margin-top:10px;padding:10px;border:1px dashed var(--gold);border-radius:8px;font-size:12px">
      ${candidatos.length} producto${candidatos.length === 1 ? ' tiene' : 's tienen'} ruta en Costos y todavía no ${candidatos.length === 1 ? 'tiene' : 'tienen'} estándar.
      <button class="btn btn-out btn-sm" style="margin-left:8px" id="ies-btn-importar" onclick="iesImportarRutas()">📥 Importar ${candidatos.length} ruta${candidatos.length === 1 ? '' : 's'} como estándar v1</button></div>` : ''}
  </div>
  <div class="card">
    <div class="row">
      <div class="col" style="flex:2"><label>Buscar</label><input type="text" value="${pmEsc(_iesFiltro.q)}" placeholder="Nombre o código..." oninput="iesFiltro('q',this.value)"></div>
      <div class="col sm"><label>Estado</label><select onchange="iesFiltro('estado',this.value)"><option value="">Todos</option>${Object.keys(IES_ESTADOS).map(k => `<option value="${k}" ${_iesFiltro.estado === k ? 'selected' : ''}>${IES_ESTADOS[k]}</option>`).join('')}</select></div>
    </div>
    <div style="overflow-x:auto;margin-top:8px"><table class="tbl" style="width:100%;font-size:12px">
      <thead><tr><th>Código</th><th>Producto</th><th style="text-align:right">Versión</th><th>Estado</th><th style="text-align:right">Etapas</th><th style="text-align:right">min-HH/pz</th><th>Programa de horneado</th></tr></thead>
      <tbody id="ies-filas">${filas || '<tr><td colspan="7" style="text-align:center;color:var(--cream2)">Todavía no hay estándares</td></tr>'}</tbody></table></div>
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
      <td><input type="number" min="0" step="any" value="${_iesV(l.q_tanda)}" style="width:72px" onchange="iesLinea(${i},'q_tanda',this.value)"></td>
      <td><input type="number" min="0" step="any" value="${_iesV(l.t_tanda_min)}" style="width:72px" onchange="iesLinea(${i},'t_tanda_min',this.value)"></td>
      <td><input type="number" min="0" step="any" value="${_iesV(l.t_unidad_min)}" style="width:72px" onchange="iesLinea(${i},'t_unidad_min',this.value)"></td>
      <td><input type="number" min="0" step="any" value="${_iesV(l.personas)}" style="width:64px" onchange="iesLinea(${i},'personas',this.value)"></td>
      <td style="text-align:right" id="ies-hh-${i}">—</td>
      <td style="white-space:nowrap">
        <button class="btn btn-out btn-xs" ${i === 0 ? 'disabled' : ''} onclick="iesMoverLinea(${i},-1)" title="Subir">↑</button>
        <button class="btn btn-out btn-xs" ${i === nLin - 1 ? 'disabled' : ''} onclick="iesMoverLinea(${i},1)" title="Bajar">↓</button>
        <button class="btn btn-red btn-xs" onclick="iesQuitarLinea(${i})" title="Quitar">✕</button>
      </td></tr>`).join('');
  const opcProd = pmOrdenar(_cstRutProd, 'nombre').map(x => `<option value="${pmEsc(x.id)}" ${_iesId(x.id) === _iesId(d.producto_id) ? 'selected' : ''}>${pmEsc(_iesProdTxt(x))}</option>`).join('');
  const opcClon = pmOrdenar(_cstRutProd, 'nombre').map(x => `<option value="${pmEsc(x.id)}" ${_iesId(x.id) === _iesId(d.producto_id) ? 'selected' : ''}>${pmEsc(_iesProdTxt(x))}${_iesId(x.id) === _iesId(d.producto_id) ? ' (mismo producto: nueva versión)' : ''}</option>`).join('');
  return `<div class="card">
    <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:10px">
      <button class="btn btn-out btn-sm" onclick="iesCerrar()">‹ Estándares</button>
      <div class="ctitle" style="margin:0;flex:1">${pmEsc(p ? p.nombre : 'Estándar')}${guardado ? ' · v' + d.version : ' · nuevo'}</div>
      <span class="badge">${pmEsc(IES_ESTADOS[d.estado] || d.estado)}</span>
    </div>

    <div class="sec"><h2>1 · Producto y estado</h2></div>
    <div class="row">
      <div class="col" style="flex:2"><label>Producto</label><select ${guardado ? 'disabled' : ''} onchange="iesCambiarProducto(this.value)">${opcProd}</select></div>
      <div class="col sm"><label>Estado</label><select onchange="iesCab('estado',this.value)">${Object.keys(IES_ESTADOS).map(k => `<option value="${k}" ${d.estado === k ? 'selected' : ''}>${IES_ESTADOS[k]}</option>`).join('')}</select></div>
    </div>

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
      <thead><tr><th>Op.</th><th>Etapa</th><th>Base</th><th>Tanda</th><th>Min / tanda</th><th>Min extra / unidad</th><th>Personas</th><th style="text-align:right">min-HH / pz</th><th></th></tr></thead>
      <tbody>${filas || '<tr><td colspan="9" style="text-align:center;color:var(--cream2)">Sin etapas: agregá la primera</td></tr>'}</tbody></table></div>
    <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:8px">
      <select id="ies-nueva-etapa" style="width:auto;min-width:200px">${etapas}</select>
      <button class="btn btn-out btn-sm" onclick="iesAgregarLinea()">＋ Agregar etapa</button>
    </div>
    <div style="font-size:11px;color:var(--cream2);margin-top:4px">Solo cuenta el tiempo de manos (no esperas de fermentación ni reposos). Min por unidad = min por tanda ÷ tanda + min extra. El horneado: tanda = piezas por carga, minutos de la hornada y personas.</div>

    <div style="display:flex;gap:8px;margin-top:14px;flex-wrap:wrap">
      <button class="btn btn-gold btn-sm" onclick="iesGuardar()">💾 Guardar</button>
      <button class="btn btn-out btn-sm" onclick="iesToggleClonar()" ${guardado ? '' : 'disabled'}>⧉ Clonar</button>
      <button class="btn btn-out btn-sm" onclick="iesToggleLibro()">📖 Libro de estándar</button>
      <button class="btn btn-green btn-sm" onclick="iesAplicarRuta()">🧭 Aplicar a ruta de Costos</button>
      <span style="flex:1"></span>
      <button class="btn btn-red btn-sm" onclick="iesEliminar()" ${guardado && d.estado !== 'vigente' ? '' : 'disabled'} title="${guardado && d.estado === 'vigente' ? 'Un estándar vigente no se elimina: archivalo primero' : ''}">🗑 Eliminar</button>
    </div>
    ${_iesClonar ? `<div style="margin-top:10px;padding:10px;border:1px dashed var(--gold);border-radius:8px">
      <label>Clonar a…</label>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:4px"><select id="ies-clon-prod" style="flex:1;min-width:200px">${opcClon}</select>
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
  _iesClonar = false; _iesLibro = false;
  iesRender();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function iesCerrar() { _iesDraft = null; _iesClonar = false; _iesLibro = false; iesRender(); }

function iesCambiarProducto(id) { if (_iesDraft && !_iesDraft.id) { _iesDraft.producto_id = _iesId(id); iesRender(); } }

function iesCab(k, v) {
  if (!_iesDraft) return;
  _iesDraft[k] = v;
  iesRefrescarCalc();
}

function iesLinea(i, k, v) {
  const l = _iesDraft && _iesDraft.lineas[i];
  if (!l) return;
  if (k === 'etapa_id') l.etapa_id = _iesId(v);
  else if (k === 'unidad') l.unidad = v === 'pz' ? 'pz' : 'kg';
  else l[k] = _iesNum(v) === null ? 0 : _iesNum(v);
  iesRefrescarCalc();
}

function iesAgregarLinea() {
  if (!_iesDraft) return;
  const id = (document.getElementById('ies-nueva-etapa') || {}).value;
  const et = _iesEtapa(id);
  if (!et) { pmToast('No hay etapas: se crean en Costos → Etapas y rutas', 'err'); return; }
  _iesDraft.lineas.push(_iesLineaNueva(et));
  iesRender();
}

function iesQuitarLinea(i) { if (_iesDraft) { _iesDraft.lineas.splice(i, 1); iesRender(); } }

function iesMoverLinea(i, dir) {
  if (!_iesDraft) return;
  const j = i + dir, ls = _iesDraft.lineas;
  if (j < 0 || j >= ls.length) return;
  const t = ls[i]; ls[i] = ls[j]; ls[j] = t;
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
  };
}

function _iesFilasEtapas(estandarId, lineas) {
  return lineas.map((l, i) => ({
    estandar_id: estandarId, orden: i + 1, etapa_id: _iesId(l.etapa_id), unidad: l.unidad === 'pz' ? 'pz' : 'kg',
    q_tanda: Number(l.q_tanda), t_tanda_min: Number(l.t_tanda_min) || 0, t_unidad_min: Number(l.t_unidad_min) || 0, personas: Number(l.personas) || 0,
    nota: String(l.nota || '').trim() || null,
  }));
}

// Guarda el borrador en pantalla. Devuelve true si quedó guardado.
async function iesGuardar(silencioso) {
  const d = _iesDraft;
  if (!d) return false;
  if (!_iesProd(d.producto_id)) { pmToast('Elegí el producto', 'err'); return false; }
  for (let i = 0; i < d.lineas.length; i++) {
    const l = d.lineas[i];
    if (!(Number(l.q_tanda) > 0)) { pmToast(`Etapa ${(i + 1) * 10}: la tanda debe ser mayor que 0`, 'err'); return false; }
    if (!(Number(l.t_tanda_min) > 0) && !(Number(l.t_unidad_min) > 0)) { pmToast(`Etapa ${(i + 1) * 10}: falta el tiempo`, 'err'); return false; }
  }
  if (d.estado === 'vigente' && !d.lineas.length) { pmToast('Un estándar vigente necesita al menos una etapa', 'err'); return false; }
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
    lineas: d.lineas.map(l => Object.assign({}, l)),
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
async function iesAplicarRuta() {
  const d = _iesDraft;
  if (!d) return;
  const p = _iesProd(d.producto_id);
  if (!p) { pmToast('Elegí el producto', 'err'); return; }
  if (!d.lineas.length) { pmToast('El estándar no tiene etapas', 'err'); return; }
  const ruta0 = _cstRutaDe(p.id);
  const nAct = ruta0 ? _cstRutaLineas(ruta0.id).length : 0;
  if (!confirm(`Esto guarda el estándar como VIGENTE y reemplaza la ruta de "${p.nombre}" en Costos (${nAct} etapa${nAct === 1 ? '' : 's'} actuales por ${d.lineas.length} del estándar). ¿Continuar?`)) return;
  const estadoAntes = d.estado;
  d.estado = 'vigente';
  if (!(await iesGuardar(true))) { if (_iesDraft) _iesDraft.estado = estadoAntes; iesRender(); return; }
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
    pmToast('Ruta de Costos actualizada desde el estándar ✓', 'ok', 4000);
  } catch (e) {
    console.warn('[iesAplicarRuta]', e.message);
    pmToast('⚠️ El estándar quedó guardado pero la ruta no se pudo escribir: ' + _cstErr(e, 'sql_costos_rutas.sql') + ' — volvé a pulsar «Aplicar»', 'err', 8000);
    try { await cstRutDatos(); } catch (x) { /* ok */ }
  }
  iesRender();
}

// ── Importar las rutas que ya existen ───────────────────────
async function iesImportarRutas() {
  const conEst = new Set(_iesEst.map(e => _iesId(e.producto_id)));
  const lista = _cstRutProd.filter(p => !conEst.has(_iesId(p.id)) && _cstRutaDe(p.id) && _cstRutaLineas(_cstRutaDe(p.id).id).length);
  if (!lista.length) { pmToast('No hay rutas por importar'); return; }
  if (!confirm(`Se crearán ${lista.length} estándar${lista.length === 1 ? '' : 'es'} v1 (vigentes) copiando las rutas actuales de Costos. Las rutas no se tocan. ¿Continuar?`)) return;
  const btn = document.getElementById('ies-btn-importar');
  if (btn) btn.disabled = true;
  let ok = 0;
  const fallos = [];
  for (let k = 0; k < lista.length; k++) {
    const p = lista[k], ruta = _cstRutaDe(p.id);
    if (btn) btn.textContent = `Importando ${k + 1}/${lista.length}…`;
    try {
      const rows = await pmDB.insert('ing_estandar', {
        producto_id: _iesId(p.id), producto_cod: p.codigo || null, version: 1, estado: 'vigente',
        masa_pieza_g: Number(ruta.masa_pieza_g) > 0 ? Number(ruta.masa_pieza_g) : null, origen: 'ruta',
      });
      const est = rows && rows[0];
      if (!est) throw new Error('no se creó el estándar');
      await pmDB.insert('ing_estandar_etapa', _cstRutaLineas(ruta.id).map((l, i) => ({
        estandar_id: est.id, orden: i + 1, etapa_id: _iesId(l.etapa_id), unidad: l.unidad === 'pz' ? 'pz' : 'kg',
        q_tanda: Number(l.q_tanda), t_tanda_min: Number(l.t_tanda_min) || 0, t_unidad_min: Number(l.t_unidad_min) || 0, personas: Number(l.personas) || 0,
      })), false);
      ok++;
    } catch (e) { fallos.push(`${p.codigo || p.nombre}: ${e.message}`); }
  }
  try { await iesCargar(); } catch (e) { /* ok */ }
  pmToast(`Estándares importados: ${ok} de ${lista.length}` + (fallos.length ? ' — hubo problemas, mirá la consola' : ' ✓'), fallos.length ? 'err' : 'ok', 5000);
  if (fallos.length) console.warn('[iesImportarRutas]', fallos);
  iesRender();
}
