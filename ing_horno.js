// ing_horno.js — Ingeniería Industrial · Programas de horneado (prefijo ihr)
//
// DISEÑO: módulo independiente (tabla propia ing_programa_horno, sql_ingenieria.sql).
// Un programa de horneado del horno (UNOX) es un nombre y una lista de fases:
//   · Fase 0 = precalentamiento (temperatura y, si se quiere, ventilador).
//   · Fases 1, 2, 3… = pasos: tiempo (horas, minutos, segundos), temperatura,
//     cantidad de vapor y ventilador (0, 1 o 2).
// Las fases se guardan en JSON (columna fases) — cómo se pasa el programa al horno se define después.
// El estándar (ing_estandar.js) elige un programa y el libro de estándar lo imprime
// (ihrFasesHtml). Depende de pm_core.js (pmDB, pmEsc, pmToast).

let _ihrProgs = [];        // programas activos
let _ihrDraft = null;      // programa en edición
let _ihrJson = false;      // true = mostrando el cuadro de JSON

const IHR_VENT = [0, 1, 2];

// ── Utilidades ──────────────────────────────────────────────
function _ihrNum(v) {
  if (v === '' || v === null || v === undefined) return null;
  const n = parseFloat(String(v).replace(',', '.'));
  return isNaN(n) ? null : n;
}
function _ihrInt(v) { const n = _ihrNum(v); return n === null ? 0 : Math.max(0, Math.floor(n)); }
function _ihrSegundos(p) { return (p.h || 0) * 3600 + (p.m || 0) * 60 + (p.s || 0); }
function _ihrHms(seg) {
  const s = Math.max(0, Math.round(seg));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  const dos = n => String(n).padStart(2, '0');
  return h + ':' + dos(m) + ':' + dos(x);
}
function _ihrId(n) { return String(n); }
function _ihrVent(v) { return v === null || v === undefined || v === '' ? null : (IHR_VENT.includes(Number(v)) ? Number(v) : null); }

// fases (JSON guardado) <-> borrador de pantalla
function ihrFasesDeBorrador(d) {
  const fases = [{ fase: 0, tipo: 'precalentamiento', temperatura_c: d.pre.temperatura_c, ventilador: d.pre.ventilador }];
  d.pasos.forEach((p, i) => fases.push({
    fase: i + 1, horas: p.h || 0, minutos: p.m || 0, segundos: p.s || 0,
    temperatura_c: p.temp, vapor: p.vapor, ventilador: p.vent,
  }));
  return fases;
}

function ihrBorradorDeFases(fases) {
  const lista = Array.isArray(fases) ? fases : [];
  const f0 = lista.find(f => Number(f.fase) === 0) || {};
  const pasos = lista.filter(f => Number(f.fase) > 0).sort((a, b) => Number(a.fase) - Number(b.fase)).map(f => ({
    h: _ihrInt(f.horas), m: _ihrInt(f.minutos), s: _ihrInt(f.segundos),
    temp: _ihrNum(f.temperatura_c), vapor: _ihrNum(f.vapor), vent: _ihrVent(f.ventilador),
  }));
  return { pre: { temperatura_c: _ihrNum(f0.temperatura_c), ventilador: _ihrVent(f0.ventilador) }, pasos };
}

function _ihrBorradorNuevo() {
  return { id: null, numero: '', nombre: '', horno: 'UNOX', notas: '', pre: { temperatura_c: null, ventilador: null }, pasos: [{ h: 0, m: 0, s: 0, temp: null, vapor: null, vent: null }] };
}

function _ihrBorradorDePrograma(p) {
  const b = ihrBorradorDeFases(p.fases);
  return { id: p.id, numero: p.numero == null ? '' : p.numero, nombre: p.nombre || '', horno: p.horno || 'UNOX', notas: p.notas || '', pre: b.pre, pasos: b.pasos };
}

function ihrPrograma(id) { return _ihrProgs.find(p => _ihrId(p.id) === _ihrId(id)) || null; }

// Texto corto de un programa para listas y selectores
function ihrResumen(p) {
  const b = ihrBorradorDeFases(p.fases ? p.fases : []);
  const seg = b.pasos.reduce((a, x) => a + _ihrSegundos(x), 0);
  return `${b.pasos.length} paso${b.pasos.length === 1 ? '' : 's'} · ${_ihrHms(seg)}`;
}

// Tabla de fases para el libro de estándar (se inserta en el documento imprimible)
function ihrFasesHtml(prog) {
  if (!prog) return '';
  const E = pmEsc;
  const b = ihrBorradorDeFases(prog.fases);
  const v = x => (x === null || x === undefined ? '—' : E(String(x)));
  const filas = [`<tr><td>0 · Precalentamiento</td><td class="n">—</td><td class="n">${v(b.pre.temperatura_c)}</td><td class="n">—</td><td class="n">${v(b.pre.ventilador)}</td></tr>`]
    .concat(b.pasos.map((p, i) => `<tr><td>${i + 1}</td><td class="n">${_ihrHms(_ihrSegundos(p))}</td><td class="n">${v(p.temp)}</td><td class="n">${v(p.vapor)}</td><td class="n">${v(p.vent)}</td></tr>`));
  const total = b.pasos.reduce((a, x) => a + _ihrSegundos(x), 0);
  return `<table class="t" style="margin-top:6px"><thead><tr><th>Fase</th><th class="n">Tiempo (h:mm:ss)</th><th class="n">Temperatura (°C)</th><th class="n">Vapor</th><th class="n">Ventilador</th></tr></thead><tbody>
    ${filas.join('')}
    <tr class="tot"><td>Total de horneado</td><td class="n">${_ihrHms(total)}</td><td></td><td></td><td></td></tr></tbody></table>
    <div class="nota">Programa ${prog.numero == null ? '' : 'P' + E(prog.numero) + ' '}«${E(prog.nombre)}»${prog.horno ? ' · ' + E(prog.horno) : ''}${prog.notas ? ' · ' + E(prog.notas) : ''}</div>`;
}

// ── Carga ───────────────────────────────────────────────────
async function ihrCargar() {
  const rows = await pmDB.get('ing_programa_horno');
  _ihrProgs = (rows || []).filter(p => p.activo !== false).sort((a, b) => (a.numero == null ? 1e9 : a.numero) - (b.numero == null ? 1e9 : b.numero) || String(a.nombre).localeCompare(String(b.nombre), 'es'));
}

async function ihrInit() {
  if (!pmDB.disponible()) { pmToast('Sin conexión Supabase', 'err'); return; }
  try { await ihrCargar(); }
  catch (e) {
    console.warn('[ihrInit]', e.message);
    const el = document.getElementById('ihr-main');
    if (el) el.innerHTML = '<div class="ph"><span class="ph-icon">⚠️</span>No se pudieron cargar los programas — revisá la conexión y que sql_ingenieria.sql esté corrido en Supabase</div>';
    return;
  }
  ihrRender();
}

// ── Pantalla ────────────────────────────────────────────────
function ihrRender() {
  const el = document.getElementById('ihr-main');
  if (!el) return;
  if (_ihrDraft) { el.innerHTML = _ihrEditorHtml(); return; }
  const lista = _ihrProgs.map(p => `
    <div class="item-row" style="cursor:pointer" onclick="ihrAbrir('${_ihrId(p.id)}')">
      <div style="flex:1;min-width:0"><div style="font-weight:600">${p.numero == null ? '' : 'P' + pmEsc(p.numero) + ' · '}${pmEsc(p.nombre)}</div>
        <div style="font-size:11px;color:var(--cream2)">${pmEsc(p.horno || '')} · ${pmEsc(ihrResumen(p))}${p.notas ? ' · ' + pmEsc(p.notas) : ''}</div></div>
      <button class="btn btn-out btn-sm" onclick="event.stopPropagation();ihrAbrir('${_ihrId(p.id)}')">Abrir</button>
    </div>`).join('');
  el.innerHTML = `<div class="card">
    <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:8px">
      <div class="ctitle" style="margin:0;flex:1">Programas (${_ihrProgs.length})</div>
      <button class="btn btn-gold btn-sm" onclick="ihrNuevo()">＋ Nuevo programa</button>
    </div>
    ${lista || '<div class="ph"><span class="ph-icon">🔥</span>Todavía no hay programas — creá el primero</div>'}
  </div>`;
}

function _ihrEditorHtml() {
  const d = _ihrDraft;
  const nPasos = d.pasos.length;
  const optVent = v => `<option value="">—</option>` + IHR_VENT.map(x => `<option value="${x}" ${v === x ? 'selected' : ''}>${x}</option>`).join('');
  const num = (v) => (v === null || v === undefined ? '' : v);
  const filas = d.pasos.map((p, i) => `<tr>
      <td style="font-weight:600">${i + 1}</td>
      <td><input type="number" min="0" step="1" value="${p.h || 0}" style="width:64px" onchange="ihrPaso(${i},'h',this.value)"></td>
      <td><input type="number" min="0" step="1" value="${p.m || 0}" style="width:64px" onchange="ihrPaso(${i},'m',this.value)"></td>
      <td><input type="number" min="0" step="1" value="${p.s || 0}" style="width:64px" onchange="ihrPaso(${i},'s',this.value)"></td>
      <td><input type="number" min="0" step="1" value="${num(p.temp)}" style="width:80px" onchange="ihrPaso(${i},'temp',this.value)"></td>
      <td><input type="number" min="0" step="any" value="${num(p.vapor)}" style="width:80px" onchange="ihrPaso(${i},'vapor',this.value)"></td>
      <td><select style="width:72px" onchange="ihrPaso(${i},'vent',this.value)">${optVent(p.vent)}</select></td>
      <td style="white-space:nowrap">
        <button class="btn btn-out btn-xs" ${i === 0 ? 'disabled' : ''} onclick="ihrMoverPaso(${i},-1)" title="Subir">↑</button>
        <button class="btn btn-out btn-xs" ${i === nPasos - 1 ? 'disabled' : ''} onclick="ihrMoverPaso(${i},1)" title="Bajar">↓</button>
        <button class="btn btn-red btn-xs" onclick="ihrQuitarPaso(${i})" title="Quitar">✕</button>
      </td></tr>`).join('');
  const total = d.pasos.reduce((a, x) => a + _ihrSegundos(x), 0);
  const json = _ihrJson ? `<div class="card" style="margin-top:10px">
      <div class="ctitle">JSON del programa</div>
      <textarea id="ihr-json" rows="10" style="font-family:'DM Mono',monospace;font-size:11px">${pmEsc(JSON.stringify(ihrFasesDeBorrador(d), null, 2))}</textarea>
      <div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap">
        <button class="btn btn-out btn-sm" onclick="ihrCopiarJson()">📋 Copiar</button>
        <button class="btn btn-out btn-sm" onclick="ihrAplicarJson()">⬇ Usar este JSON en el programa</button>
      </div>
      <div style="font-size:11px;color:var(--cream2);margin-top:6px">Podés pegar aquí un JSON de fases y usarlo; la fase 0 es el precalentamiento.</div>
    </div>` : '';
  return `<div class="card">
    <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:10px">
      <button class="btn btn-out btn-sm" onclick="ihrCerrar()">‹ Programas</button>
      <div class="ctitle" style="margin:0;flex:1">${d.id ? 'Programa de horneado' : 'Nuevo programa de horneado'}</div>
    </div>
    <div class="row">
      <div class="col sm"><label>N.º en el horno (1–99)</label><input type="number" min="1" max="99" step="1" value="${num(d.numero)}" placeholder="Ej: 12" onchange="ihrCampo('numero',this.value)"></div>
      <div class="col" style="flex:2"><label>Nombre del programa</label><input type="text" id="ihr-nombre" value="${pmEsc(d.nombre)}" placeholder="Ej: Hogaza masa madre 800 g" onchange="ihrCampo('nombre',this.value)"></div>
      <div class="col sm"><label>Horno</label><input type="text" id="ihr-horno" value="${pmEsc(d.horno)}" onchange="ihrCampo('horno',this.value)"></div>
    </div>
    <div class="row" style="margin-top:8px">
      <div class="col"><label>Notas</label><input type="text" value="${pmEsc(d.notas)}" placeholder="Opcional" onchange="ihrCampo('notas',this.value)"></div>
    </div>

    <div class="sec" style="margin-top:14px"><h2>Fase 0 · Precalentamiento</h2></div>
    <div class="row">
      <div class="col sm"><label>Temperatura (°C)</label><input type="number" min="0" step="1" value="${num(d.pre.temperatura_c)}" onchange="ihrPre('temperatura_c',this.value)"></div>
      <div class="col sm"><label>Ventilador</label><select onchange="ihrPre('ventilador',this.value)">${optVent(d.pre.ventilador)}</select></div>
    </div>

    <div class="sec" style="margin-top:14px"><h2>Pasos de horneado</h2></div>
    <div style="overflow-x:auto"><table class="tbl" style="width:100%;font-size:12px">
      <thead><tr><th>Paso</th><th>Horas</th><th>Min</th><th>Seg</th><th>Temp. °C</th><th>Vapor</th><th>Ventilador</th><th></th></tr></thead>
      <tbody>${filas}</tbody></table></div>
    <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-top:8px">
      <button class="btn btn-out btn-sm" onclick="ihrAgregarPaso()">＋ Agregar paso</button>
      <span style="font-size:12px;color:var(--cream2)">Tiempo total de los pasos: <b id="ihr-total">${_ihrHms(total)}</b> (h:mm:ss)</span>
    </div>
    <div style="font-size:11px;color:var(--cream2);margin-top:4px">Vapor: escribí el valor con la escala que use el horno (0 = sin vapor). Ventilador: 0, 1 o 2.</div>

    <div style="display:flex;gap:8px;margin-top:14px;flex-wrap:wrap">
      <button class="btn btn-gold btn-sm" onclick="ihrGuardar()">💾 Guardar</button>
      <button class="btn btn-out btn-sm" onclick="ihrClonar()" ${d.id ? '' : 'disabled'}>⧉ Clonar</button>
      <button class="btn btn-out btn-sm" onclick="ihrToggleJson()">{ } JSON</button>
      <span style="flex:1"></span>
      <button class="btn btn-red btn-sm" onclick="ihrEliminar()" ${d.id ? '' : 'disabled'}>🗑 Eliminar</button>
    </div>
  </div>${json}`;
}

// ── Edición ─────────────────────────────────────────────────
function ihrNuevo() { _ihrDraft = _ihrBorradorNuevo(); _ihrJson = false; ihrRender(); }

function ihrAbrir(id) {
  const p = ihrPrograma(id);
  if (!p) return;
  _ihrDraft = _ihrBorradorDePrograma(p);
  _ihrJson = false;
  ihrRender();
}

function ihrCerrar() { _ihrDraft = null; _ihrJson = false; ihrRender(); }

function ihrCampo(k, v) { if (_ihrDraft) _ihrDraft[k] = v; }

function ihrPre(k, v) {
  if (!_ihrDraft) return;
  _ihrDraft.pre[k] = k === 'ventilador' ? (v === '' ? null : Number(v)) : _ihrNum(v);
}

function _ihrActualizarTotal() {
  const el = document.getElementById('ihr-total');
  if (el && _ihrDraft) el.textContent = _ihrHms(_ihrDraft.pasos.reduce((a, x) => a + _ihrSegundos(x), 0));
}

function ihrPaso(i, k, v) {
  const p = _ihrDraft && _ihrDraft.pasos[i];
  if (!p) return;
  if (k === 'h' || k === 'm' || k === 's') p[k] = _ihrInt(v);
  else if (k === 'vent') p.vent = v === '' ? null : Number(v);
  else p[k] = _ihrNum(v);
  _ihrActualizarTotal();
}

function ihrAgregarPaso() {
  if (!_ihrDraft) return;
  _ihrDraft.pasos.push({ h: 0, m: 0, s: 0, temp: null, vapor: null, vent: null });
  ihrRender();
}

function ihrQuitarPaso(i) {
  if (!_ihrDraft) return;
  _ihrDraft.pasos.splice(i, 1);
  ihrRender();
}

function ihrMoverPaso(i, dir) {
  if (!_ihrDraft) return;
  const j = i + dir;
  if (j < 0 || j >= _ihrDraft.pasos.length) return;
  const t = _ihrDraft.pasos[i]; _ihrDraft.pasos[i] = _ihrDraft.pasos[j]; _ihrDraft.pasos[j] = t;
  ihrRender();
}

// ── JSON ────────────────────────────────────────────────────
function ihrToggleJson() { _ihrJson = !_ihrJson; ihrRender(); }

function ihrCopiarJson() {
  const t = document.getElementById('ihr-json');
  if (!t) return;
  const txt = t.value;
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(txt).then(() => pmToast('JSON copiado ✓'), () => { t.select(); pmToast('Seleccionado: copialo con el menú del teléfono'); });
  } else { t.select(); pmToast('Seleccionado: copialo con el menú del teléfono'); }
}

function ihrAplicarJson() {
  const t = document.getElementById('ihr-json');
  if (!t || !_ihrDraft) return;
  let fases;
  try { fases = JSON.parse(t.value); } catch (e) { pmToast('El JSON no es válido', 'err'); return; }
  if (!Array.isArray(fases)) { pmToast('El JSON debe ser una lista de fases', 'err'); return; }
  const b = ihrBorradorDeFases(fases);
  _ihrDraft.pre = b.pre;
  _ihrDraft.pasos = b.pasos.length ? b.pasos : [{ h: 0, m: 0, s: 0, temp: null, vapor: null, vent: null }];
  pmToast('JSON aplicado — recordá guardar');
  ihrRender();
}

// ── Guardar / clonar / eliminar ─────────────────────────────
function _ihrFila(d) {
  return { numero: (n => n >= 1 && n <= 99 ? Math.floor(n) : null)(_ihrNum(d.numero)), nombre: String(d.nombre || '').trim(), horno: String(d.horno || '').trim() || 'UNOX', notas: String(d.notas || '').trim() || null, fases: ihrFasesDeBorrador(d) };
}

async function ihrGuardar() {
  const d = _ihrDraft;
  if (!d) return;
  const fila = _ihrFila(d);
  if (!fila.nombre) { pmToast('Escribí el nombre del programa', 'err'); return; }
  if (_ihrProgs.some(p => _ihrId(p.id) !== _ihrId(d.id) && String(p.nombre).toLowerCase() === fila.nombre.toLowerCase())) {
    pmToast('Ya existe un programa con ese nombre', 'err'); return;
  }
  if (d.numero !== '' && d.numero !== null && fila.numero === null) { pmToast('El número del horno va de 1 a 99', 'err'); return; }
  if (fila.numero !== null && _ihrProgs.some(p => _ihrId(p.id) !== _ihrId(d.id) && Number(p.numero) === fila.numero)) {
    pmToast('Ya existe un programa con el número ' + fila.numero, 'err'); return;
  }
  try {
    if (d.id) await pmDB.update('ing_programa_horno', d.id, fila);
    else {
      const rows = await pmDB.insert('ing_programa_horno', fila);
      d.id = rows && rows[0] ? rows[0].id : null;
    }
    await ihrCargar();
    if (d.id) _ihrDraft = _ihrBorradorDePrograma(ihrPrograma(d.id) || Object.assign({ id: d.id }, fila));
    pmToast('Programa guardado ✓');
    ihrRender();
  } catch (e) {
    console.warn('[ihrGuardar]', e.message);
    pmToast('⚠️ No se pudo guardar: ' + e.message, 'err', 5000);
  }
}

async function ihrClonar() {
  const d = _ihrDraft;
  if (!d || !d.id) return;
  const base = String(d.nombre || '').trim();
  let nombre = base + ' (copia)', n = 2;
  while (_ihrProgs.some(p => String(p.nombre).toLowerCase() === nombre.toLowerCase())) nombre = base + ' (copia ' + (n++) + ')';
  try {
    const rows = await pmDB.insert('ing_programa_horno', Object.assign(_ihrFila(d), { nombre, numero: null }));
    await ihrCargar();
    const nuevo = rows && rows[0] ? ihrPrograma(rows[0].id) : null;
    _ihrDraft = nuevo ? _ihrBorradorDePrograma(nuevo) : null;
    pmToast('Copia creada ✓ — ponele nombre, número y pasos');
    ihrRender();
  } catch (e) {
    console.warn('[ihrClonar]', e.message);
    pmToast('⚠️ No se pudo clonar: ' + e.message, 'err', 5000);
  }
}

async function ihrEliminar() {
  const d = _ihrDraft;
  if (!d || !d.id) return;
  const usos = (typeof iesUsosPrograma === 'function') ? iesUsosPrograma(d.id) : 0;
  const aviso = usos > 0 ? `\n\nLo usan ${usos} estándar${usos === 1 ? '' : 'es'}: quedarán sin programa de horneado.` : '';
  if (!confirm(`¿Eliminar el programa "${d.nombre}"?${aviso}`)) return;
  try {
    await pmDB.hardDelete('ing_programa_horno', d.id);
    await ihrCargar();
    _ihrDraft = null;
    pmToast('Programa eliminado');
    ihrRender();
  } catch (e) {
    console.warn('[ihrEliminar]', e.message);
    pmToast('⚠️ No se pudo eliminar: ' + e.message, 'err', 5000);
  }
}
