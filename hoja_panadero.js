// hoja_panadero.js — "Hoja del panadero" (prefijo hjp)
//
// DISEÑO: módulo independiente, igual que mps.js y ordenes_prod.js.
// Es el papel que recibe el panadero para empezar a producir:
//   1. Marca los panes y escribe cuántas unidades de cada uno.
//   2. El sistema calcula la masa de cada línea (unidades × peso) y ACUMULA
//      por receta: los panes que comparten receta (p. ej. tartine de 600, 800
//      y 1000 g) suman en una sola masa.
//   3. Esa masa por receta entra al motor de Recetario (explosion.js:
//      exCalcular) y la hoja muestra la receta de primer nivel (con la merma
//      estándar aplicada UNA vez sobre el total) y, debajo, cada subreceta,
//      masa madre, relleno o cobertura con su propia composición.
//   No suma los materiales totales de todo el trabajo.
//   4. LOTES DE MEZCLA: la masa total de cada receta se reparte en los lotes que
//      el panadero va a mezclar (p. ej. 10 kg = 6 kg + 4 kg), puede ajustar la
//      relación del levain (masa madre : harina : agua) sin cambiar su cantidad
//      y, con su visto bueno, la hoja explota la receta POR LOTE (ver "LOTES DE
//      MEZCLA" más abajo). Recetario no se toca.
//
// NO toca el objeto global G ni pmSave(). Lo único que escribe en Supabase son
// las Órdenes de Producción que el panadero emite a propósito, una por lote y por
// pan (ver "ÓRDENES DE PRODUCCIÓN POR LOTE"); todo lo demás vive en localStorage
// (clave propia) para no perder la lista al recargar.
//
// PARA LA ORDEN DE PRODUCCIÓN (más adelante): hjpResultado() devuelve, ya
// calculado, un arreglo con un elemento por receta:
//   { recCode, recNombre, mermaPct, masaVendidaG, masaMezclarG, unidades,
//     productos: [{ cod, nombre, uds, pesoU, gramos }], docs, errores, avisos }
// donde docs son los mismos documentos que arma opgConstruir() (principal +
// subrecetas/rellenos/coberturas, con % panadero por documento).

const HJP_LS = 'pm_hjp_v1';   // clave vieja: ya no se usa (la hoja vive en la base); se borra al abrir

let _hjpFilas = [];
let _hjpFecha = '';
let _hjpEstiloOk = false;
let _hjpPlan = null;
let _hjpVista = 'lista';   // 'lista' (hojas emitidas) | 'hoja' (una hoja abierta)

// ── SIMULACIÓN («Simular hoja del panadero») ─────────────────
// La misma hoja, pero en memoria: nada se graba en Supabase (ni hoja, ni número, ni OP, ni hojas de control, ni localStorage).
// _hjpSim = null (hoja real) | { nombre } (simulación). _hjpSimMem guarda la simulación mientras la página siga abierta, para no perderla
// al pasar a otra pantalla; al recargar el navegador se pierde. «Nueva hoja» la vacía.
let _hjpSim = null, _hjpSimPend = false, _hjpSimMem = null;
function _hjpSimEtiqueta() { _hjpNube.numero = _hjpSim ? 'SIMULACIÓN' + (_hjpSim.nombre ? ' · ' + _hjpSim.nombre : '') : _hjpNube.numero; }
function _hjpSimSnap() { if (_hjpSim) _hjpSimMem = { nombre: _hjpSim.nombre, filas: _hjpClonar(_hjpFilas), lotes: _hjpClonar(_hjpLotes), fecha: _hjpFecha }; }
function hjpSimular() { _hjpSimPend = true; showTab('pg-hoja'); }
function _hjpSimCargar(snap) {
  _hjpSim = { nombre: snap ? snap.nombre : '' };
  _hjpFilas = snap ? _hjpClonar(snap.filas) : [_hjpFilaNueva()];
  _hjpLotes = snap ? _hjpClonar(snap.lotes) : {};
  _hjpFecha = snap ? snap.fecha : pmHoy();
  _hjpNube.id = null; _hjpNube.rev = null; _hjpNube.numero = null;
  _hjpSimEtiqueta(); _hjpSimSnap();
}
async function hjpSimNueva() {
  if (!_hjpSim) return;
  if (_hjpTienePanes() && !confirm('¿Descartar esta simulación y empezar una hoja en blanco?')) return;
  _hjpSimCargar(null);
  await _hjpEntrarHoja();
}
function hjpSimNombre(v) { if (!_hjpSim) return; _hjpSim.nombre = String(v || '').trim(); _hjpSimEtiqueta(); _hjpSimSnap(); }

function _hjpFilaNueva() { return { key: '', uds: '', peso: '' }; }

function _hjpLocal() { /* la verdad es la base; ya no se guarda copia local (la copia vieja era la que mezclaba hojas) */ }
function _hjpGuardar() { if (_hjpSim) { _hjpSimSnap(); return; } _hjpProgramarSubida(); }

// ── Hojas compartidas: UNA FILA POR HOJA en la base (hjp_hojas_dia, llave id) ──
// Cada hoja tiene su número HP-xxxx desde que se emite. Varias hojas pueden tener la misma fecha.
// rev evita que dos pantallas se pisen: si la base ya trae una revisión más nueva, se recarga en vez de sobrescribir.
const HJP_TABLA = 'hjp_hojas_dia';
const _hjpNube = { id: null, rev: null, numero: null, fecha: '', timer: null, subiendo: false, pendiente: false, ok: true };

function _hjpAplicarFila(r) {
  _hjpFilas = (Array.isArray(r.filas) ? r.filas : []).map(f => ({ key: String(f.key || ''), uds: f.uds === undefined ? '' : f.uds, peso: f.peso === undefined ? '' : f.peso, ped: Array.isArray(f.ped) ? f.ped : undefined }));
  if (!_hjpFilas.length) _hjpFilas = [_hjpFilaNueva()];
  _hjpLotes = (r.lotes && typeof r.lotes === 'object') ? r.lotes : {};
  _hjpFecha = r.fecha || pmHoy();
  _hjpNube.id = r.id; _hjpNube.rev = r.rev; _hjpNube.fecha = r.fecha; _hjpNube.numero = r.numero || null;
}
function _hjpErrTabla(e) {
  if (/hjp_hojas_dia|relation|schema|column/i.test(e.message)) {
    _hjpNube.ok = false;
    pmToast('Para manejar varias hojas corré sql_hoja_panadero_varias.sql en Supabase', 'err', 8000);
  }
}
// Trae UNA hoja por su id. Devuelve true si la cargó.
async function _hjpBajar(id) {
  if (!pmDB.disponible() || !_hjpNube.ok) return false;
  try {
    const r = await pmDB.get(HJP_TABLA, { id });
    if (r && r[0]) { _hjpAplicarFila(r[0]); return true; }
    return false;
  } catch (e) { _hjpErrTabla(e); console.warn('[hjpBajar]', e.message); return false; }
}
// Número de la hoja (HP-0001…): las hojas nuevas ya nacen con número; esto cubre hojas viejas que quedaron sin él.
function _hjpTienePanes() { return _hjpFilas.some(f => f.key); }
async function _hjpAsegurarNumero() {
  if (_hjpSim) return _hjpNube.numero;
  if (_hjpNube.numero || !_hjpNube.id || !_hjpTienePanes() || !pmDB.disponible() || !_hjpNube.ok) return _hjpNube.numero;
  const n = await _corrSiguiente('hoja_panadero');
  if (n) { _hjpNube.numero = 'HP-' + String(n).padStart(4, '0'); _hjpPintarNumero(); _hjpProgramarSubida(); }
  return _hjpNube.numero;
}
function _hjpPintarNumero() { const e = document.getElementById('hjp-num'); if (e) e.textContent = _hjpNube.numero || '—'; }
function _hjpTxtNumero() { return _hjpNube.numero ? ' ' + _hjpNube.numero : ''; }
function _hjpProgramarSubida() {
  if (_hjpSim) return;   // simulación: nada se graba
  if (!_hjpNube.id || !pmDB.disponible() || !_hjpNube.ok) return;
  clearTimeout(_hjpNube.timer);
  _hjpNube.timer = setTimeout(() => { _hjpNube.timer = null; _hjpSubir(); }, 900);
}
async function _hjpSubir() {
  if (_hjpSim) return;
  if (!_hjpNube.id) return;
  if (_hjpNube.subiendo) { _hjpNube.pendiente = true; return; }
  _hjpNube.subiendo = true;
  const id = _hjpNube.id;
  let conflicto = false;
  try {
    await _hjpAsegurarNumero();
    const num = _hjpNube.numero ? { numero: _hjpNube.numero } : {};
    const r = await pmDB.updateWhere(HJP_TABLA, { id, rev: _hjpNube.rev },
      Object.assign({ fecha: _hjpFecha || pmHoy(), filas: _hjpFilas, lotes: _hjpLotes, rev: _hjpNube.rev + 1 }, num));
    if (r && r.length) _hjpNube.rev += 1; else conflicto = true;
  } catch (e) {
    if (/numero/i.test(e.message) && /column|schema/i.test(e.message)) { _hjpNube.numero = null; pmToast('Para numerar la hoja corré sql_hoja_panadero_numero.sql', 'err', 6000); }
    else _hjpErrTabla(e);
    console.warn('[hjpSubir]', e.message);
  }
  _hjpNube.subiendo = false;
  if (conflicto) {
    await _hjpBajar(id);
    pmToast('Otro aparato cambió esta hoja: se cargó la versión más reciente', 'err', 5000);
    hjpPintarLista(); hjpPintarRes();
    return;
  }
  if (_hjpNube.pendiente) { _hjpNube.pendiente = false; _hjpSubir(); }
}
// Al volver a la pantalla: si otro aparato cambió la hoja abierta, se trae (salvo que haya cambios míos sin subir).
async function _hjpRefrescar() {
  if (_hjpSim) return;
  if (_hjpVista === 'lista') { hjpPintarIndice(); return; }
  if (_hjpNube.timer || _hjpNube.subiendo || !_hjpNube.id || !pmDB.disponible() || !_hjpNube.ok || _hjpNube.rev === null) return;
  try {
    const r = await pmDB.get(HJP_TABLA, { id: _hjpNube.id });
    if (r && r[0] && r[0].rev > _hjpNube.rev && !_hjpNube.timer && !_hjpNube.subiendo) {
      _hjpAplicarFila(r[0]); hjpPintarLista(); hjpPintarRes();
      pmToast('Hoja actualizada desde otro aparato');
    }
  } catch (e) { /* sin red: se sigue con lo que hay en pantalla */ }
}
if (typeof document !== 'undefined' && document.addEventListener) {
  document.addEventListener('visibilitychange', () => {
    const pg = document.getElementById('pg-hoja');
    if (document.visibilityState === 'visible' && pg && pg.classList.contains('on')) _hjpRefrescar();
  });
}

// ═══════════════════════════════════════════════════════════
// CÁLCULO (sin pantalla)
// ═══════════════════════════════════════════════════════════
function hjpCalcular() {
  const items = _exItems();
  const grupos = new Map();
  const problemas = [];
  _hjpFilas.forEach((f, i) => {
    const uds = parseFloat(f.uds);
    if (!f.key && !(uds > 0)) return;            // fila vacía
    const n = i + 1;
    const item = items.find(x => x.key === f.key);
    if (!item) { problemas.push('Fila ' + n + ': elegí un pan'); return; }
    if (!(uds > 0)) { problemas.push('Fila ' + n + ' (' + item.nombre + '): falta la cantidad de unidades'); return; }
    const r = item.recCode ? _exRecPorCodigo(item.recCode) : null;
    if (!r) { problemas.push('Fila ' + n + ' (' + item.nombre + '): el pan no tiene receta ligada'); return; }
    const pesoU = parseFloat(f.peso) > 0 ? parseFloat(f.peso) : _exPesoDefecto(item);
    if (!(pesoU > 0)) { problemas.push('Fila ' + n + ' (' + item.nombre + '): falta el peso por unidad'); return; }
    let g = grupos.get(r.code);
    if (!g) { g = { r, items: [], uds: 0, gramos: 0 }; grupos.set(r.code, g); }
    g.items.push({ item, uds, pesoU, gramos: uds * pesoU });
    g.uds += uds;
    g.gramos += uds * pesoU;
  });

  const out = [];
  grupos.forEach(g => {
    const pesoProm = g.gramos / g.uds;
    // Un "producto" virtual con la masa acumulada de la receta: así exCalcular
    // hace exactamente la misma cuenta que Recetario (masa + merma una sola vez).
    const pseudo = {
      key: '', tipo: g.items[0].item.tipo, cod: g.items.map(x => x.item.cod).join(' + '),
      nombre: g.items.map(x => x.item.nombre).join(' + '), peso: pesoProm, recCode: g.r.code
    };
    const d = exCalcular(pseudo, pesoProm, g.uds);
    if (!d) { problemas.push('Receta ' + g.r.code + ' · ' + g.r.name + ': no se pudo calcular (revisá masa total e ingredientes)'); return; }
    const b = opgConstruir(d);
    out.push({
      recCode: g.r.code, recNombre: g.r.name, mermaPct: d.merma || 0,
      masaVendidaG: opgR2(g.gramos), masaMezclarG: opgR2(d.gMezcla), unidades: g.uds,
      productos: g.items.map(x => ({ cod: x.item.cod, nombre: x.item.nombre, uds: x.uds, pesoU: x.pesoU, gramos: opgR2(x.gramos) })),
      docs: b.docs, errores: b.errores,
      avisos: b.avisos.filter(a => !/^sin costo/i.test(a))   // esta hoja no maneja costos
    });
  });
  hjpBasesComunes(out);
  hjpCompartirMezclas(out);
  return { grupos: out, problemas };
}

// UNA SOLA MASA. Si dos o más recetas de la hoja tienen como masa completa la misma receta (ej. los pan de jamón con R-0160)
// y esa receta no se pide sola, se agrega un grupo «solo mezcla» (sin panes propios) para que hjpCompartirMezclas las junte.
// Solo cuenta cuando la subreceta es TODA la masa: un levain o una biga compartidos no juntan las mezclas.
function hjpBasesComunes(grupos) {
  const comunes = new Map();   // código de la masa → { g, recetas }
  grupos.forEach(a => {
    const p = a.docs.find(d => d.tipo === 'principal');
    if (!p || p.lineas.length !== 1 || !p.lineas[0].es_sub) return;
    const sub = a.docs.find(d => d.sufijo === p.lineas[0].nota && d.tipo === 'subreceta');
    if (!sub) return;
    const cod = String(sub.receta || '').split(' · ')[0];
    if (grupos.some(x => x.recCode === cod)) return;
    // Una hoja que ya emitió OP antes de juntar las masas se queda como estaba
    const st = _hjpLotes[a.recCode], base = _hjpLotes[cod];
    if (st && st.ops && st.ops.length && !(base && base.ok != null)) return;
    const c = comunes.get(cod) || { g: 0, recetas: 0 };
    c.g += sub.cantidad_g; c.recetas++; comunes.set(cod, c);
  });
  comunes.forEach((c, cod) => {
    if (c.recetas < 2) return;
    const r = _exRecPorCodigo(cod); if (!r) return;
    const peso = c.g / pmFactorMerma(r.merma || 0);
    const d = exCalcular({ key: '', tipo: 'pan', cod, nombre: r.name, peso, recCode: cod }, peso, 1);
    if (!d) return;
    const b = opgConstruir(d);
    grupos.unshift({ recCode: cod, recNombre: r.name, mermaPct: 0, masaVendidaG: 0, masaMezclarG: 0, unidades: 0,
      productos: [], docs: b.docs, errores: b.errores, avisos: [], soloMezcla: true });
  });
}

// MEZCLA COMPARTIDA. Si una receta de la hoja (R-0148) lleva como subfórmula a otra receta que TAMBIÉN se pide en la hoja
// (R-0130), esa masa es una sola: el panadero hace UNA mezcla de R-0130 con la suma de lo que pide el pan de R-0130 más lo que
// lleva por dentro R-0148 (cantidades exactas, sin merma propia: la merma ya está arriba, en R-0148). Marca:
//  · B (R-0130): g.aportes = [{ rec, g }], g.masaPropiaG (lo suyo) y g.masaMezclarG = el total; sus documentos pasan a la masa total.
//  · A (R-0148): g.fuente = { rec, sufijo, g } y sus documentos de esa subfórmula quedan marcados (d.compartido) para no contar dos veces el levain.
// Solo se comparte si B no lleva rellenos ni coberturas (escalar la masa los escalaría también).
function hjpCompartirMezclas(grupos) {
  grupos.forEach(a => {
    if (a.fuente || (a.aportes && a.aportes.length)) return;
    const principal = a.docs.find(d => d.tipo === 'principal');
    if (!principal) return;
    for (const l of principal.lineas) {
      if (!l.es_sub || !l.nota) continue;
      const sub = a.docs.find(d => d.sufijo === l.nota && d.tipo === 'subreceta');
      if (!sub) continue;
      const cod = String(sub.receta || '').split(' · ')[0];
      const b = grupos.find(x => x.recCode === cod && x !== a);
      if (!b || b.fuente || b.docs.some(d => d.tipo === 'relleno' || d.tipo === 'cobertura')) continue;
      const marcar = [sub];
      for (let i = 0; i < marcar.length; i++) {
        (marcar[i].lineas || []).forEach(x => {
          const h = x.es_sub && x.nota ? a.docs.find(d => d.sufijo === x.nota) : null;
          if (h && marcar.indexOf(h) < 0) marcar.push(h);
        });
      }
      marcar.forEach(d => { d.compartido = true; });
      a.fuente = { rec: b.recCode, recNombre: b.recNombre, sufijo: sub.sufijo, g: sub.cantidad_g };
      (b.aportes = b.aportes || []).push({ rec: a.recCode, recNombre: a.recNombre, g: sub.cantidad_g });
      break;
    }
  });
  grupos.forEach(b => {
    if (!b.aportes || !b.aportes.length) return;
    const propia = b.masaMezclarG, total = opgR2(propia + b.aportes.reduce((x, y) => x + y.g, 0));
    b.masaPropiaG = propia;
    b.docs = hjpEscalarDocs(b.docs, propia > 0 ? total / propia : 1);   // «solo mezcla»: ya vienen con el total
    b.masaMezclarG = total;
  });
  return grupos;
}

// Para la Orden de Producción: el último cálculo hecho en pantalla.
function hjpResultado() { return (_hjpPlan || hjpCalcular()).grupos; }

// ═══════════════════════════════════════════════════════════
// LOTES DE MEZCLA (por receta común)
//
// La masa total de una receta (p. ej. 10 000 g) se reparte en los lotes que el
// panadero va a mezclar (p. ej. 6 000 + 4 000 g). Cuando da el visto bueno, la
// hoja explota la receta POR LOTE: mismos documentos de siempre (principal +
// levain/subrecetas/rellenos), con las cantidades de ese lote.
//
// LEVAIN: la CANTIDAD total de levain de cada lote sale de la receta y no se
// toca. Lo único que el panadero puede cambiar es la MEZCLA del refresco
// (masa madre : harina : agua), p. ej. 1:1:1 → 1:4:4 → 1:5:5, según la hora de
// refresco. Solo aplica si el levain es una subreceta de masa madre con sus tres
// líneas (masa madre + harina + agua); no se toca Recetario ni ninguna receta.
//
// Todo vive en la misma lista local de la hoja (localStorage); no escribe en
// Supabase ni crea órdenes de producción.
// ═══════════════════════════════════════════════════════════
let _hjpLotes = {};   // recCode → { lotes: null | ['6000','4000'], rel: null | {a,b,c}, ok: null | masa aprobada, ops: null | [OP emitidas], firma }
let _hjpOcupado = false;

function _hjpSt(rc) { return _hjpLotes[rc] || (_hjpLotes[rc] = { lotes: null, rel: null, ok: null, ops: null, firma: null, hojas: null }); }
function hjpHarinaMax() { return typeof AMAS_HARINA_MAX_G === 'number' ? AMAS_HARINA_MAX_G : 4000; }   // batidora de Victor (amasado.js)
function _hjpClonar(o) { return JSON.parse(JSON.stringify(o)); }

// Copia de los documentos con todas las cantidades (y costos) multiplicadas por f.
function hjpEscalarDocs(docs, f) {
  const out = _hjpClonar(docs);
  out.forEach(d => {
    d.cantidad_g = opgR2(d.cantidad_g * f);
    d.costo_std = opgR2((d.costo_std || 0) * f);
    (d.lineas || []).forEach(l => {
      l.cant_std_g = opgR2(l.cant_std_g * f);
      l.costo_std = Math.round((l.costo_std || 0) * f * 1e4) / 1e4;
    });
  });
  return out;
}

// Las tres líneas del levain: masa madre + harina + agua. null si no tiene esa forma.
function hjpPartesMM(doc) {
  const ls = (doc && doc.lineas) || [];
  const ini = ls.filter(l => !l.es_sub && EX_INOCULO_RE.test(l.ingrediente) && !EX_HARINA_RE.test(l.ingrediente));
  const har = ls.filter(l => !l.es_sub && EX_HARINA_RE.test(l.ingrediente));
  const agu = ls.filter(l => !l.es_sub && /^agua\b/i.test(l.ingrediente));
  if (ls.length !== 3 || ini.length !== 1 || har.length !== 1 || agu.length !== 1) return null;
  return { ini: ini[0], har: har[0], agu: agu[0] };
}

// Relación actual del levain según su fórmula: masa madre = 1. null si no se puede.
function hjpRelacion(doc) {
  const p = hjpPartesMM(doc);
  if (!p || !(p.ini.cant_std_g > 0)) return null;
  const r2 = x => Math.round(x * 100) / 100;
  return { a: 1, b: r2(p.har.cant_std_g / p.ini.cant_std_g), c: r2(p.agu.cant_std_g / p.ini.cant_std_g) };
}

// Reparte la MISMA cantidad total de levain con la relación a:b:c. Modifica el documento recibido.
function hjpAplicarRelacion(doc, a, b, c) {
  const p = hjpPartesMM(doc);
  if (!p || !(a > 0) || !(b > 0) || !(c > 0)) return doc;
  const total = opgSumG(doc.lineas), s = a + b + c;
  const poner = (l, g) => {
    l.cant_std_g = opgR2(g);
    l.costo_std = Math.round(l.cant_std_g * (l.cpg_std || 0) * 1e4) / 1e4;
  };
  poner(p.ini, total * a / s); poner(p.har, total * b / s); poner(p.agu, total * c / s);
  opgPcts(doc.lineas);
  doc.costo_std = opgR2(doc.lineas.reduce((x, l) => x + (l.costo_std || 0), 0));
  return doc;
}

// Si cambió el costo de un sub-documento, la línea que lo representa en el principal lo sigue.
function hjpSincronizarCostos(docs) {
  // De abajo hacia arriba: una masa madre dentro de una subreceta cambia el costo de esa subreceta, y este el del principal.
  for (let i = docs.length - 1; i >= 0; i--) {
    const doc = docs[i];
    if (doc.tipo === 'relleno' || doc.tipo === 'cobertura') continue;
    let cambio = false;
    (doc.lineas || []).forEach(l => {
      if (!l.es_sub || !l.nota) return;
      const sub = docs.find(d => d.sufijo === l.nota);
      if (!sub) return;
      l.costo_std = sub.costo_std;
      l.cpg_std = l.cant_std_g > 0 ? Math.round(sub.costo_std / l.cant_std_g * 1e6) / 1e6 : 0;
      cambio = true;
    });
    if (cambio) doc.costo_std = opgR2(doc.lineas.reduce((x, l) => x + (l.costo_std || 0), 0));
  }
  return docs;
}

// Cambia la primera relación de tres números que aparece en un nombre por la ajustada, respetando el estilo
// con que está escrita: «Mm 1: 5: 5» (con dos puntos) o «Mm 1 5 5» (solo espacios).
function _hjpRenombrarRel(txt, rel) {
  const n = x => String(Math.round(x * 100) / 100);
  const NUM = '\\d+(?:[.,]\\d+)?';
  const re = new RegExp('(?<![\\d.,])(' + NUM + ')(\\s*:\\s*|\\s+)(' + NUM + ')\\2(' + NUM + ')(?![\\d]|[.,]\\d)');
  return String(txt || '').replace(re, (m, a, sep) => [rel.a, rel.b, rel.c].map(n).join(/:/.test(sep) ? ': ' : ' '));
}

// Documentos de UN lote de mezcla (loteG gramos de masa a mezclar), con la relación del levain si se cambió.
function hjpDocsLote(g, loteG, rel) {
  const f = g.masaMezclarG > 0 ? loteG / g.masaMezclarG : 0;
  const docs = hjpEscalarDocs(g.docs, f);
  if (rel && rel.a > 0 && rel.b > 0 && rel.c > 0) {
    docs.filter(d => d.tipo === 'masa_madre' && hjpPartesMM(d)).forEach(d => {
      const form = hjpRelacion(d);   // la de la fórmula (maestro), antes de ajustar
      hjpAplicarRelacion(d, rel.a, rel.b, rel.c);
      d.ajuste = { rel: { a: rel.a, b: rel.b, c: rel.c }, form };
      // El nombre de la subreceta lleva la relación escrita («Mm 1: 5: 5 Base…»): se reescribe con la ajustada,
      // tanto en su título como en la línea que la representa en la receta de primer nivel.
      const viejo = String(d.titulo || '').replace(/^[^·]*· ?/, '');
      d.titulo = _hjpRenombrarRel(d.titulo, rel);
      docs.forEach(o => (o.lineas || []).forEach(l => {
        if (l.es_sub && l.nota === d.sufijo) l.ingrediente = _hjpRenombrarRel(l.ingrediente, rel);
      }));
    });
    hjpSincronizarCostos(docs);
  }
  return docs;
}

// Harina que entra a la batidora: la de la masa + la del levain (mismo criterio que amasado.js).
function hjpHarinaDocs(docs) {
  return (docs || []).filter(d => ['principal', 'masa_madre', 'subreceta'].includes(d.tipo))
    .reduce((a, d) => a + (d.lineas || []).filter(l => !l.es_sub && EX_HARINA_RE.test(l.ingrediente))
      .reduce((x, l) => x + (Number(l.cant_std_g) || 0), 0), 0);
}

function hjpLoteInfo(g, loteG, rel) {
  const docs = hjpDocsLote(g, loteG, rel);
  return { docs, harinaG: hjpHarinaDocs(docs) };
}

// Estado de los lotes de una receta: lotes definidos, si cuadran con la masa total y si tienen visto bueno.
// Lotes por defecto: los más parejos y los menos que quepan en la batidora (harina de cada lote ≤ máximo). Solo mientras la receta
// no tenga visto bueno ni OP: lo ya aprobado o emitido se queda como estaba (un solo lote si no se tocó).
function hjpLotesAuto(g) {
  const st = _hjpSt(g.recCode);
  if (st.ok != null || (st.ops && st.ops.length) || !(g.masaMezclarG > 0)) return [g.masaMezclarG];
  const h = hjpHarinaDocs(g.docs), max = hjpHarinaMax();
  const n = h > 0 ? Math.min(20, Math.max(1, Math.ceil(h / max - 1e-9))) : 1;
  if (n === 1) return [g.masaMezclarG];
  const base = Math.floor(g.masaMezclarG / n);
  const lotes = Array.from({ length: n }, () => base);
  lotes[n - 1] = Math.round(g.masaMezclarG - base * (n - 1));
  return lotes;
}

function hjpEstado(g) {
  const st = _hjpSt(g.recCode);
  if (g.fuente) {   // su masa de la subfórmula se mezcla en el lote de la otra receta: lotes y levain son los de esa
    const gb = _hjpGrupo(g.fuente.rec), eb = gb ? hjpEstado(gb) : null;
    const mm = g.docs.find(d => d.tipo === 'masa_madre' && hjpPartesMM(d)) || null;
    return { st, lotes: [g.masaMezclarG], suma: g.masaMezclarG, dif: 0, cuadra: true, mm, relForm: mm ? hjpRelacion(mm) : null,
      rel: mm && eb ? eb.rel : null, aprobado: !!(eb && eb.aprobado), hayLevain: g.docs.some(d => d.tipo === 'masa_madre'), compartida: true };
  }
  let lotes = st.lotes ? st.lotes.map(x => parseFloat(x) || 0) : hjpLotesAuto(g);
  // Un solo lote guardado que ya no coincide con la masa (se cambiaron los panes después): mientras no haya visto bueno ni OP,
  // sigue a la masa a mezclar en lugar de quedarse con el número viejo.
  if (st.lotes && lotes.length === 1 && st.ok == null && !(st.ops && st.ops.length) && Math.abs(lotes[0] - g.masaMezclarG) > 1) lotes = hjpLotesAuto(g);
  const suma = lotes.reduce((a, b) => a + b, 0);
  const dif = opgR2(suma - g.masaMezclarG);
  const cuadra = lotes.length > 0 && Math.abs(dif) <= 1 && lotes.every(x => x > 0);
  const mm = g.docs.find(d => d.tipo === 'masa_madre' && hjpPartesMM(d)) || null;
  const relForm = mm ? hjpRelacion(mm) : null;
  const rel = mm && st.rel && st.rel.a > 0 && st.rel.b > 0 && st.rel.c > 0 ? st.rel : null;
  const aprobado = cuadra && st.ok != null && Math.abs(st.ok - g.masaMezclarG) <= 0.5;
  return { st, lotes, suma, dif, cuadra, mm, relForm, rel, aprobado, hayLevain: g.docs.some(d => d.tipo === 'masa_madre') };
}

// Para la Orden de Producción (fase siguiente): recetas con visto bueno y sus lotes ya explotados.
function hjpLotesAprobados() {
  return hjpResultado().filter(g => hjpEstado(g).aprobado).map(g => {
    const e = hjpEstado(g);
    return {
      recCode: g.recCode, recNombre: g.recNombre, mermaPct: g.mermaPct, masaMezclarG: g.masaMezclarG,
      productos: g.productos, relacionLevain: e.rel || e.relForm || null,
      lotes: e.lotes.map((x, i) => { const inf = hjpLoteInfo(g, x, e.rel); return { n: i + 1, masaMezclarG: x, harinaG: inf.harinaG, docs: inf.docs }; })
    };
  });
}

// ═══════════════════════════════════════════════════════════
// ÓRDENES DE PRODUCCIÓN POR LOTE
//
// Cada lote de mezcla que se hace es una Orden de Producción (OP). Una OP de
// PanMaestro es "un pan": unidades × peso, y el reporte de producción suma esas
// unidades por código de pan. Por eso los panes del pedido se REPARTEN entre los
// lotes (de corrido, según los gramos de cada lote) y se emite una OP por cada
// pan de cada lote: un lote con dos panes distintos genera dos OP. Las unidades
// de todas las OP de una receta suman exactamente lo pedido, así el reporte sigue
// cuadrando. Los documentos de cada OP son los del lote, a la escala de ese pan.
// ═══════════════════════════════════════════════════════════
function _hjpProdsUnicos(g) {
  const m = new Map();
  g.productos.forEach(p => {
    const k = p.cod + '|' + p.pesoU;
    const x = m.get(k);
    if (x) { x.uds += p.uds; x.gramos = opgR2(x.gramos + p.gramos); } else m.set(k, Object.assign({}, p));
  });
  return [...m.values()];
}

function _hjpKeyOP(j, p) { return (j + 1) + '|' + p.cod + '|' + p.pesoU; }

// Reparte las unidades entre los lotes: cada lote recibe panes hasta llenar su masa (a vender).
function hjpRepartoLotes(g, lotes) {
  const prods = _hjpProdsUnicos(g);
  const ratio = g.masaMezclarG > 0 ? g.masaVendidaG / g.masaMezclarG : 1;
  const rem = prods.map(p => p.uds);
  return lotes.map((lg, j) => {
    let cap = lg * ratio;
    const ult = j === lotes.length - 1;
    const filas = [];
    prods.forEach((p, k) => {
      const u = ult ? rem[k] : Math.min(rem[k], Math.max(0, Math.round(cap / p.pesoU)));
      if (!(u > 0)) return;
      rem[k] -= u; cap -= u * p.pesoU;
      filas.push({ p, key: _hjpKeyOP(j, p), uds: u, gramos: u * p.pesoU });
    });
    return filas;
  });
}

// Las OP que saldrían de esta receta (sin guardar nada).
function hjpOPsPlan(g) {
  if (g.soloMezcla) return { drafts: [], avisos: [] };   // las OP salen de las recetas que usan la masa
  const e = hjpEstado(g);
  const rep = hjpRepartoLotes(g, e.lotes);
  const drafts = [], avisos = [];
  e.lotes.forEach((lg, j) => {
    const filas = rep[j];
    const tot = filas.reduce((a, x) => a + x.gramos, 0);
    if (!filas.length || !(tot > 0)) { avisos.push('El lote ' + (j + 1) + ' no recibió ningún pan: no genera OP (revisa los gramos de los lotes)'); return; }
    const inf = hjpLoteInfo(g, lg, e.rel);
    filas.forEach(x => {
      // En una mezcla compartida el lote lleva también la masa de otra receta: a este pan le toca solo su parte
      const share = g.masaPropiaG > 0 && g.masaVendidaG > 0 && lg > 0 ? x.gramos * (g.masaPropiaG / g.masaVendidaG) / lg : x.gramos / tot;
      const docs = hjpEscalarDocs(inf.docs, share);
      let ajuste = '';
      docs.forEach(d => {
        if (!d.ajuste) return;
        ajuste = 'Levain ' + _hjpRelTxt(d.ajuste.rel) + ' (fórmula ' + _hjpRelTxt(d.ajuste.form) + ')';
      });
      drafts.push({
        key: x.key, lote: j + 1, nLotes: e.lotes.length, cod: x.p.cod, nombre: x.p.nombre, uds: x.uds, pesoU: x.p.pesoU,
        masaG: opgR2(lg * share), merma: g.mermaPct, docs, ajuste,
        costo: opgR2(docs.filter(d => !d.en_principal).reduce((a, d) => a + (d.costo_std || 0), 0))
      });
    });
  });
  return { drafts, avisos };
}

// Huella de lo que se emitió: si la hoja cambia después, se avisa que las OP ya no coinciden.
function _hjpFirma(g) {
  const e = hjpEstado(g);
  return JSON.stringify([g.masaMezclarG, e.lotes, e.rel, _hjpProdsUnicos(g).map(p => [p.cod, p.uds, p.pesoU])]);
}

function _hjpTieneOPs(rc) { const st = _hjpLotes[rc]; return !!(st && st.ops && st.ops.length); }
// Con OP ya emitidas la receta queda bloqueada: cambiarla dejaría OP que no corresponden a la hoja.
function _hjpBloq(rc) {
  if (!_hjpTieneOPs(rc)) return false;
  pmToast('Esta receta ya tiene OP emitidas: no se puede cambiar. Anula las OP o usa «Olvidar OP» si hace falta rehacerla', 'err', 6000);
  hjpPintarRes();
  return true;
}

// ── Enlace pedido → OP ──
// Reparte las unidades de cada OP entre los pedidos de origen de ese pan (en el orden en que vinieron del listado: por fecha de
// entrega). Lo que no alcanza a ningún pedido queda «a inventario» (se calcula como unidades producidas − unidades ligadas).
// → Map: key de la OP → [{ id:'P123'|'R45', num, uds }]
function hjpAsignarPedidos(drafts, libre) {
  const items = typeof _exItems === 'function' ? _exItems() : [];
  const cola = new Map();   // COD → [{ id, num, falta }]
  _hjpFilas.forEach(f => {
    if (!f.key || !Array.isArray(f.ped)) return;
    const it = items.find(i => i.key === f.key); if (!it) return;
    const c = String(it.cod).toUpperCase();
    const q = cola.get(c) || []; cola.set(c, q);
    f.ped.forEach(p => {
      const l = libre && libre.get(p.id + '|' + c);
      q.push({ id: p.id, num: p.num, falta: l == null ? Number(p.uds) || 0 : Math.min(Number(p.uds) || 0, l) });
    });
  });
  const out = new Map();
  drafts.forEach(d => {
    const q = cola.get(String(d.cod).toUpperCase()) || [];
    let resto = Number(d.uds) || 0; const filas = [];
    for (const p of q) {
      if (resto <= 0) break;
      if (p.falta <= 0) continue;
      const t = Math.min(resto, p.falta); p.falta -= t; resto -= t;
      filas.push({ id: p.id, num: p.num, uds: Math.round(t * 100) / 100 });
    }
    out.set(d.key, filas);
  });
  return out;
}
// Una línea de pedido, una sola OP. Antes de emitir se mira en la base cuánto de cada línea ya está en otra OP vigente.
// propias: números de las OP que esta misma receta ya emitió desde esta hoja. cods: códigos que se van a emitir.
// → { libre: Map 'P123|P007' → unidades sin OP, choques: ['P045 de PAN-0000154 ya está en OP-0109'] }
async function _hjpRevisarOPPrevias(cods, propias) {
  const items = _exItems();
  const porCod = new Map();   // COD → { uds de la hoja, peds: [{ id, num, uds }] }
  _hjpFilas.forEach(f => {
    const it = f.key && items.find(i => i.key === f.key); if (!it) return;
    const c = String(it.cod).toUpperCase(); if (!cods.has(c)) return;
    const x = porCod.get(c) || { uds: 0, peds: [] }; porCod.set(c, x);
    x.uds += Number(f.uds) || 0;
    (f.ped || []).forEach(p => x.peds.push(p));
  });
  const libre = new Map(), choques = [];
  const ids = [...new Set([].concat(...[...porCod.values()].map(x => x.peds.map(p => String(p.id)))))];
  if (!ids.length) return { libre, choques };
  await _sbProdEnsureMap();
  const lineas = [];
  for (const [tipo, tabla] of [['P', 'pedido_lineas'], ['R', 'pedido_promo_det']]) {
    const sb = ids.filter(i => i.charAt(0) === tipo).map(i => i.slice(1));
    if (!sb.length) continue;
    (await pmDB.get(tabla, {}, `pedido_id,producto_id,cantidad&pedido_id=in.(${sb.join(',')})`) || [])
      .forEach(l => lineas.push({ k: tipo + l.pedido_id + '|' + String((_sbProdMapInv || {})[l.producto_id] || '').toUpperCase(), u: Number(l.cantidad) || 0 }));
  }
  const enlaces = (await pmDB.get('op_pedidos', {}, 'pedido_tipo,pedido_id,producto_cod,unidades,op_ordenes(numero,estado)&limit=5000')) || [];
  porCod.forEach((x, c) => {
    let claim = 0, repetido = 0; const donde = [];
    x.peds.forEach(p => {
      const k = p.id + '|' + c;
      const pedido = lineas.filter(l => l.k === k).reduce((a, l) => a + l.u, 0);
      const otras = enlaces.filter(e => e.pedido_tipo + e.pedido_id + '|' + String(e.producto_cod).toUpperCase() === k &&
        e.op_ordenes && e.op_ordenes.estado !== 'anulada' && !propias.has(e.op_ordenes.numero));
      const l = Math.max(0, pedido - otras.reduce((a, e) => a + (Number(e.unidades) || 0), 0));
      libre.set(k, l);
      const u = Number(p.uds) || 0, r = Math.max(0, u - l);
      claim += u;
      if (r > 0 && otras.length) { repetido += r; donde.push(`${p.num} ya está en ${[...new Set(otras.map(e => e.op_ordenes.numero))].join(', ')}`); }
    });
    if (repetido > 0 && x.uds > claim - repetido + 0.001) choques.push(c + ': ' + donde.join(' · '));
  });
  return { libre, choques };
}
async function _hjpGrabarEnlaces(ordenId, cod, filas) {
  if (!ordenId || !filas || !filas.length) return;
  await pmDB.insert('op_pedidos', filas.map(f => ({
    orden_id: ordenId, pedido_tipo: String(f.id).charAt(0), pedido_id: String(f.id).slice(1), pedido_num: f.num || null,
    producto_cod: cod, unidades: f.uds
  })));
  await pedSincronizarOP(filas.filter(f => String(f.id).charAt(0) === 'P').map(f => String(f.id).slice(1)));
}

async function hjpEmitirOPs(rc) {
  if (_hjpSim) { pmToast('Es una simulación: no se emiten órdenes de producción', 'err'); return; }
  if (_hjpOcupado) return;
  const g = _hjpGrupo(rc); if (!g) return;
  const e = hjpEstado(g), st = _hjpSt(rc);
  if (!e.aprobado) { pmToast('Primero da el visto bueno de los lotes', 'err'); return; }
  if (!pmDB.disponible()) { pmToast('Hace falta conexión con Supabase para emitir las OP', 'err'); return; }
  if (g.errores.length) { pmToast('La fórmula no cuadró, revísala antes de emitir: ' + g.errores[0], 'err', 7000); return; }
  const firma = _hjpFirma(g);
  if (_hjpTieneOPs(rc) && st.firma !== firma) { pmToast('La hoja cambió después de emitir: las OP ya no coinciden', 'err'); return; }
  await _hjpAsegurarNumero();   // el número HP-xxxx va en las notas de las OP
  // Antes de emitir se revisa la base: puede haber OP de esta hoja emitidas desde otro aparato.
  try {
    const sueltas = _hjpAdoptarOPs(g, rc, await _hjpOPsEnBase(g, _hjpFecha || pmHoy()));
    if (sueltas.length) { pmToast('Ya hay OP vigentes de esta receta y fecha que no calzan con estos lotes (' + sueltas.map(o => o.numero).join(', ') + '). Anúlalas en Órdenes de producción o ajusta los lotes', 'err', 8000); hjpPintarRes(); return; }
  } catch (err) { pmToast('No pude verificar las OP existentes: ' + err.message, 'err'); return; }
  const { drafts } = hjpOPsPlan(g);
  const hechas = st.ops ? st.ops.slice() : [];
  const pend = drafts.filter(d => !hechas.some(h => h.key === d.key));
  if (!pend.length) { pmToast('Esas OP ya estaban emitidas: quedaron enlazadas a la hoja'); hjpPintarRes(); return; }
  let previas;
  try { previas = await _hjpRevisarOPPrevias(new Set(pend.map(d => String(d.cod).toUpperCase())), new Set(hechas.map(h => h.numero))); }
  catch (err) { pmToast('No pude revisar si esos pedidos ya tienen OP, no emito: ' + err.message, 'err', 8000); return; }
  if (previas.choques.length) {
    alert('No se emite: una línea de pedido no puede tener dos OP.\n\n' + previas.choques.join('\n') +
      '\n\nQuita esas unidades de la hoja y vuelve a dar el visto bueno. Para hacer de más para inventario, agrega una fila nueva.');
    return;
  }
  if (!confirm('Se van a emitir ' + pend.length + ' orden' + (pend.length > 1 ? 'es' : '') + ' de producción de la receta ' + g.recCode +
    ' (' + e.lotes.length + ' lote' + (e.lotes.length > 1 ? 's' : '') + '). ¿Emitir?')) return;
  _hjpOcupado = true;
  hjpPintarRes();
  const fecha = _hjpFecha || pmHoy();
  const asig = hjpAsignarPedidos(drafts, previas.libre);
  let fallo = null, sinEnlace = false;
  for (const d of pend) {
    try {
      const c = { b: { docs: d.docs, orden: {
        producto_cod: d.cod, producto_nombre: d.nombre, receta_code: g.recCode, receta_nombre: g.recNombre,
        unidades: d.uds, peso_unidad_g: d.pesoU, masa_cruda_g: d.masaG, merma_pct: d.merma || 0,
        costo_std_total: d.costo, notas: 'Lote ' + d.lote + ' de ' + d.nLotes + ' · Hoja del panadero' + _hjpTxtNumero() + (d.ajuste ? ' · ' + d.ajuste : '')
      } } };
      const r = await opgEmitir({ fecha }, c);
      hechas.push({ key: d.key, lote: d.lote, cod: d.cod, nombre: d.nombre, uds: d.uds, numero: r.orden.numero, id: r.orden.id, creada: r.orden.created_at || new Date().toISOString() });
      try { await _hjpGrabarEnlaces(r.orden.id, d.cod, asig.get(d.key)); }
      catch (eEnl) { sinEnlace = true; console.warn('[hjpEmitirOPs] enlace con pedidos:', eEnl.message); }
      st.ops = hechas; st.firma = firma;
      _hjpGuardar();
    } catch (err) { fallo = { d, msg: err.message }; break; }
  }
  _hjpOcupado = false;
  hjpPintarRes();
  if (fallo) pmToast('⚠️ Se emitieron ' + hechas.length + ' en total; falló el lote ' + fallo.d.lote + ' · ' + fallo.d.cod + ': ' + fallo.msg + '. Puedes reintentar: no se duplican las ya emitidas', 'err', 10000);
  else pmToast('✓ ' + pend.length + ' orden' + (pend.length > 1 ? 'es emitidas' : ' emitida') + (sinEnlace ? ' — pero no se pudieron ligar a los pedidos (¿corriste sql_op_pedidos.sql?)' : ''), sinEnlace ? 'err' : 'ok', sinEnlace ? 9000 : 4000);
}

// Abre (o crea) la hoja de control de proceso de UN lote de mezcla, ya llena: panes del lote con su OP,
// masas y relación del levain de esta hoja. Una sola por lote: si ya existe, se abre esa.
async function hjpAbrirHojaControl(rc, j) {
  if (_hjpSim) { pmToast('Es una simulación: no se crean hojas de control', 'err'); return; }
  if (_hjpOcupado) return;
  const g = _hjpGrupo(rc); if (!g) return;
  const e = hjpEstado(g), st = _hjpSt(rc);
  if (!e.aprobado) { pmToast('Primero da el visto bueno de los lotes', 'err'); return; }
  st.hojas = st.hojas || {};
  const previa = st.hojas[j + 1];
  if (previa) { if (typeof hcpIrA === 'function') hcpIrA(previa.id); return; }
  if (!pmDB.disponible()) { pmToast('Hace falta conexión con Supabase para crear la hoja', 'err'); return; }
  await _hjpAsegurarNumero();   // el número HP-xxxx va en la nota de la hoja de control
  const lg = e.lotes[j];
  const filas = hjpRepartoLotes(g, e.lotes)[j] || [];
  if (!(lg > 0) || (!filas.length && !g.soloMezcla)) { pmToast('El lote ' + (j + 1) + ' no tiene panes: no hay qué poner en la hoja', 'err'); return; }
  _hjpOcupado = true; hjpPintarRes();
  let hoja = null;
  try {
    const n = x => String(Math.round(x * 100) / 100);
    const ops = st.ops || [];
    // id de cada OP (las emitidas antes de este cambio no lo guardaron: se busca por número)
    for (const h of ops) {
      if (h.id) continue;
      try { const r = await pmDB.get('op_ordenes', { numero: h.numero }); if (r && r[0]) h.id = r[0].id; } catch (_) { /* sin id: la hoja queda sin esa OP enlazada */ }
    }
    const inf = hjpLoteInfo(g, lg, e.rel);
    const mm = inf.docs.find(d => d.tipo === 'masa_madre');
    const rel = e.rel || e.relForm;
    const lineaMM = mm ? ((inf.docs.find(d => d.tipo === 'principal') || { lineas: [] }).lineas.find(l => l.es_sub && l.nota === mm.sufijo)) : null;
    // «Solo mezcla»: la merma es la de las recetas que usan la masa (la base no tiene panes propios)
    const merma = (g.soloMezcla ? ((_hjpGrupo(g.aportes[0].rec) || {}).mermaPct) : g.mermaPct) || 0;
    let num = await _corrSiguiente('hoja_control');
    if (!num) num = Math.floor(Math.random() * 9000) + 1000;
    const numero = 'HC-' + String(num).padStart(4, '0');
    const prods = filas.map((f, i) => {
      const op = ops.find(o => o.key === f.key) || {};
      return { orden: i + 1, producto_cod: f.p.cod, producto_nombre: f.p.nombre, cliente_nom: null,
        orden_id: op.id || null, op_numero: op.numero || null, masa_pedida_g: Math.round(f.gramos), merma_pct: merma,
        masa_inicial_g: Math.round(f.gramos * exFactorEntrada(_exRecPorCodigo(g.recCode), merma)) };
    });
    // Mezcla compartida: la hoja de control sigue TODA la masa del lote, así que también van los panes de la otra receta
    // (su parte de este lote), sin OP propia en esta hoja.
    if ((g.aportes || []).length && g.masaMezclarG > 0) {
      const frac = lg / g.masaMezclarG;
      g.aportes.forEach(a => {
        const g2 = _hjpGrupo(a.rec); if (!g2) return;
        const pu = _hjpProdsUnicos(g2), tot = pu.reduce((x, p) => x + p.gramos, 0);
        if (!(tot > 0)) return;
        pu.forEach(p => prods.push({ orden: prods.length + 1, producto_cod: p.cod, producto_nombre: p.nombre + ' (masa de ' + a.rec + ')', cliente_nom: null,
          orden_id: null, op_numero: null, merma_pct: g.soloMezcla ? g2.mermaPct : merma,
          // en «solo mezcla» se sigue la masa (sin relleno): pedida = lo que queda de esa masa ya sin merma
          masa_pedida_g: Math.round(g.soloMezcla ? a.g * frac * p.gramos / tot / pmFactorMerma(g2.mermaPct) : p.gramos * frac),
          masa_inicial_g: Math.round(a.g * frac * p.gramos / tot) }));
      });
    }
    const nota = 'Lote ' + (j + 1) + ' de ' + e.lotes.length + ' · Receta ' + g.recCode + ' · masa a mezclar ' + opgF(lg) + ' g · Hoja del panadero' + _hjpTxtNumero() + ((g.aportes || []).length ? ' · incluye masa para ' + g.aportes.map(a => a.rec).join(', ') : '');
    const ins = await pmDB.insert('hcp_hojas', {
      numero, fecha: _hjpFecha || pmHoy(), merma_pct: merma,
      levain_relacion: rel ? [rel.a, rel.b, rel.c].map(n).join(':') : null,
      levain_pct: lineaMM && lineaMM.pct_panadero != null ? lineaMM.pct_panadero : null,
      objetivo_testigo_pct: typeof HCP_OBJETIVO_DEF === 'number' ? HCP_OBJETIVO_DEF : 70,
      testigo_vaso_oz: typeof HCP_TESTIGO_VASO_OZ === 'number' ? HCP_TESTIGO_VASO_OZ : 2,
      testigo_peso_g: typeof HCP_TESTIGO_PESO_G === 'number' ? HCP_TESTIGO_PESO_G : 30,
      testigo_nivel_ini_pct: typeof HCP_TESTIGO_INI_PCT === 'number' ? HCP_TESTIGO_INI_PCT : 50,
      producto_cod: prods[0].producto_cod, producto_nombre: prods.map(p => p.producto_nombre).join(' + '),
      orden_id: (prods.find(p => p.orden_id) || {}).orden_id || null,
      op_numero: prods.map(p => p.op_numero).filter(Boolean).join(', ') || null,
      masa_pedida_g: prods.reduce((a, p) => a + p.masa_pedida_g, 0), masa_inicial_g: prods.reduce((a, p) => a + p.masa_inicial_g, 0),
      notas: nota
    });
    hoja = Array.isArray(ins) ? ins[0] : ins;
    if (!hoja || !hoja.id) throw new Error('Supabase no devolvió la hoja creada');
    await pmDB.insert('hcp_hoja_productos', prods.map(p => Object.assign({ hoja_id: hoja.id }, p)));
    st.hojas[j + 1] = { id: hoja.id, numero: hoja.numero || numero };
    _hjpGuardar();
    pmToast('✓ Hoja ' + numero + ' creada para el lote ' + (j + 1));
    _hjpOcupado = false; hjpPintarRes();
    if (typeof hcpIrA === 'function') hcpIrA(hoja.id);
    return;
  } catch (err) {
    // una hoja a medias es peor que ninguna: se deshace (los productos caen en cascada)
    if (hoja && hoja.id) { try { await pmDB.hardDelete('hcp_hojas', hoja.id); } catch (_) { /* nada más que hacer */ } }
    pmToast('No se pudo crear la hoja: ' + err.message, 'err', 8000);
  }
  _hjpOcupado = false; hjpPintarRes();
}

function hjpOlvidarOPs(rc) {
  if (!_hjpTieneOPs(rc)) return;
  if (!confirm('Esto solo borra el registro de OP en esta hoja; las OP ya emitidas siguen en Órdenes de producción (anúlalas allí si no van). ¿Continuar?')) return;
  const st = _hjpSt(rc); st.ops = null; st.firma = null;
  _hjpGuardar(); hjpPintarRes();
}

// ═══════════════════════════════════════════════════════════
// HOJA (pantalla e impresión)
// ═══════════════════════════════════════════════════════════
const _HJP_CSS = `
.hjp-hoja{background:#fff;color:#111418;font-family:Arial,Helvetica,sans-serif;font-size:13px;padding:14px;border-radius:8px}
.hjp-rec{page-break-after:always;break-after:page}
.hjp-rec:last-child{page-break-after:auto;break-after:auto}
.hjp-doc{page-break-inside:avoid;break-inside:avoid}
.hjp-hd{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:2px solid #111418;padding-bottom:8px;margin-bottom:10px}
.hjp-hd .a{font-size:20px;font-weight:700}
.hjp-hd .b{font-size:11px;color:#4A5058}
.hjp-hd .r{text-align:right}
.hjp-hd .t{font-size:11px;letter-spacing:.08em;color:#4A5058;font-weight:700}
.hjp-hd .nn{font-size:16px;font-weight:700}
.hjp-h3{font-size:12px;font-weight:700;letter-spacing:.04em;margin:14px 0 4px;page-break-after:avoid;break-after:avoid}
.hjp-t{width:100%;border-collapse:collapse;font-size:13px}
.hjp-t th,.hjp-t td{border:1px solid #111418;padding:5px 8px;text-align:left}
.hjp-t th{background:#E9EAEC;font-size:11px}
.hjp-t td.n,.hjp-t th.n{text-align:right;white-space:nowrap;font-family:'Courier New',monospace}
.hjp-t tr.tot td{background:#E9EAEC;font-weight:700}
.hjp-t tr.sub td{background:#F3F4F6;font-weight:700}
.hjp-t td.ck{width:46px;text-align:center}
.hjp-t .ref{color:#2B3F78;font-size:11px}
.hjp-t tr.hjp-dc td{color:#888;font-style:italic;font-size:11px}
.hjp-meta{display:grid;grid-template-columns:repeat(4,1fr);border:1px solid #111418;margin-bottom:6px}
.hjp-meta div{padding:5px 9px;border-right:1px solid #111418}
.hjp-meta div:last-child{border-right:none}
.hjp-meta small{display:block;font-size:10px;color:#4A5058}
.hjp-meta b{font-size:14px}
.hjp-aj{border:1px solid #B26A00;background:#FFF4E0;color:#7A4800;padding:4px 8px;margin:0 0 4px;font-size:11px}
.hjp-err{border:1px solid #B3261E;color:#B3261E;padding:6px 9px;margin:8px 0;font-size:12px}
.hjp-lvx{font-size:21px;font-weight:800;margin:22px 0 6px;letter-spacing:.01em}
.hjp-lvb{font-size:34px;font-weight:800;line-height:1.15;margin:10px 0}
.hjp-lvt{width:100%;border-collapse:collapse;margin-top:8px}
.hjp-lvt th,.hjp-lvt td{border:2px solid #111418;padding:10px 14px;font-size:24px;font-weight:800;text-align:left}
.hjp-lvt th{background:#E9EAEC;font-size:14px}
.hjp-lvt td.n,.hjp-lvt th.n{text-align:right;white-space:nowrap;font-family:'Courier New',monospace}
.hjp-lvt td.ck{width:60px;text-align:center}
.hjp-lvt tr.tot td{background:#E9EAEC}
.hjp-lvu{font-size:13px;color:#4A5058;margin-top:12px}
.hjp-obs{border:1px solid #111418;margin-top:14px;min-height:70px;padding:6px 9px;font-size:10px;color:#4A5058}
.hjp-t tr.subh td{background:#F3F4F6;font-weight:700;font-size:12px}
.hjp-t tr.ito td{font-weight:700;border-top:2px solid #111418}
.hjp-t td.ni{font-size:12px;color:#2B2F36}
.hjp-t td.n .ref{display:block;white-space:normal}
@media (max-width:640px){.hjp-meta{grid-template-columns:repeat(2,1fr)!important}.hjp-meta div{border-bottom:1px solid #111418;min-width:0}
.hjp-t{font-size:11px}.hjp-t th,.hjp-t td{padding:4px 3px}.hjp-t th.n{white-space:normal}.hjp-t td.ck{width:24px}.hjp-hd .a{font-size:17px}}
`;

function _hjpKg(g) { return opgF(g / 1000) + ' kg'; }

function _hjpDocHTML(doc, docs) {
  const lineas = doc.lineas || [];
  const base = opgBaseDe(lineas);
  const esPrincipal = doc.tipo === 'principal';
  const titulo = esPrincipal
    ? 'RECETA DE PRIMER NIVEL · FÓRMULA PANADERA'
    : String(OPG_TITULO[doc.tipo] || doc.tipo).toUpperCase() + ' · ' + pmEsc(String(doc.titulo || '').replace(/^[^·]*· ?/, '')) + ' — ' + opgF(doc.cantidad_g) + ' g';
  const filas = lineas.map(l => {
    const ref = l.es_sub && l.nota ? (docs || []).find(d => d.sufijo === l.nota) : null;
    const nota = ref ? ` <span class="ref">· ver ${pmEsc(String(ref.titulo || '').replace(/^[^·]*· ?/, ''))} abajo</span>` : '';
    const pct = l.pct_panadero === null || l.pct_panadero === undefined ? '—' : opgF(l.pct_panadero);
    return `<tr><td>${pmEsc(l.ingrediente)}${nota}</td><td class="n">${pct}</td><td class="n"><b>${opgF(l.cant_std_g)}</b></td><td class="ck"></td></tr>`;
  }).join('');
  const aviso = doc.ajuste
    ? `<div class="hjp-aj">Prepara el levain en relación <b>${pmEsc(_hjpRelTxt(doc.ajuste.rel))}</b> (masa madre : harina : agua), como indican los gramos de abajo.</div>` : '';
  return `<div class="hjp-doc"><div class="hjp-h3">${titulo}</div>${aviso}
    <table class="hjp-t"><thead><tr><th>Ingrediente</th><th class="n">${base === 'harina' ? '% panadero' : '% del total'}</th><th class="n">Gramos</th><th class="ck">✓</th></tr></thead><tbody>
      ${filas}
      <tr class="tot"><td>Total</td><td class="n"></td><td class="n">${opgF(opgSumG(lineas))}</td><td></td></tr>
    </tbody></table></div>`;
}

// ═══════════════════════════════════════════════════════════
// VISTA INDENTADA (padre → hijos, sin límite de niveles)
//
// Una sola tabla: la receta de primer nivel (con sus subrecetas, rellenos y coberturas como renglones),
// y debajo de cada renglón su detalle, un nivel más adentro. Cada subreceta lleva su PROPIO 100 % de harina;
// al final, los totales de la fórmula completa (harina, agua, sal, hidratación real).
// Es solo presentación: los documentos (docs) que usan las órdenes de producción, los lotes y el levain
// no se tocan. Si algo falla al armarla, la hoja vuelve sola a la lista por documentos de antes.
// ═══════════════════════════════════════════════════════════
let _hjpIndentada = true;
function hjpVistaIndentada(on) { _hjpIndentada = !!on; hjpPintarRes(); }

function _hjpNombreDoc(doc) { return String(doc.titulo || '').replace(/^[^·]*· ?/, ''); }

// El tipo del documento viene del nombre (OP): «Pan del Dia MM 800» cae como masa madre por llevar «MM».
// En la hoja se rotula como masa madre solo lo que lo es: nombre claro, o una mezcla sin sal.
function _hjpEtiquetaDoc(doc) {
  if (doc.tipo === 'relleno') return 'Relleno';
  if (doc.tipo === 'cobertura') return 'Cobertura';
  if (doc.tipo === 'masa_madre') {
    const sinSal = !(doc.lineas || []).some(l => /^sal\b/i.test(l.ingrediente));
    if (/masa madre|levain|starter|cultivo/i.test(_hjpNombreDoc(doc)) || sinSal) return 'Masa madre';
  }
  return 'Subreceta';
}

// Inóculo (masa madre) en harina + agua, con la hidratación que trae el nombre (igual que explosion.js).
function _hjpAbrirIno(nombre, g) {
  if (!EX_INOCULO_RE.test(nombre)) return null;
  const m = String(nombre).match(/(\d{2,3})\s*%?\s*$/);
  const hid = m ? parseFloat(m[1]) : 100;
  return { hid, supuesto: !m, filas: [
    { n: /centeno/i.test(nombre) ? 'Harina de centeno' : 'Harina', g: g * 100 / (100 + hid), pct: 100 },
    { n: 'Agua', g: g * hid / (100 + hid), pct: hid } ] };
}

function _hjpIndentadaHTML(docs) {
  const principal = (docs || []).find(d => d.tipo === 'principal');
  if (!principal) return (docs || []).map(d => _hjpDocHTML(d, docs)).join('');
  const rells = docs.filter(d => d.tipo === 'relleno' || d.tipo === 'cobertura');
  const pad = n => 8 + 18 * (n - 1);
  const _etq = d => _hjpEtiquetaDoc(d).toLowerCase() + (d.receta ? ' ' + String(d.receta).split(' · ')[0] : '');   // «subreceta R-0130»
  const filas = [];
  const hojas = [];                 // ingredientes finales { n, g } para los totales de la fórmula completa
  const vistos = new Set();

  // % del primer nivel: sobre su harina directa o, si no tiene, sobre el total (rellenos incluidos)
  const harinaN1 = principal.lineas.filter(l => !l.es_sub && EX_HARINA_RE.test(l.ingrediente)).reduce((a, l) => a + (l.cant_std_g || 0), 0);
  const totalN1 = opgSumG(principal.lineas) + rells.reduce((a, d) => a + (d.cantidad_g || 0), 0);
  const base1 = opgBaseDe(principal.lineas);
  const den1 = base1 === 'harina' ? harinaN1 : totalN1;
  const pct1 = g => den1 > 0 ? opgF(Math.round(g / den1 * 1000) / 10) : '—';

  const fila = (nivel, nombre, pct, g, extra) =>
    filas.push(`<tr><td class="ni" style="padding-left:${pad(nivel)}px">${nivel > 1 ? '↳ ' : ''}${pmEsc(nombre)}${extra || ''}</td><td class="n">${pct}</td><td class="n"><b>${opgF(g)}</b></td><td class="ck"></td></tr>`);

  // Composición del inóculo: "de los cuales", gris, cursiva y más sangrada; no es ingrediente adicional ni suma.
  const delCual = (nivel, x) =>
    filas.push(`<tr class="hjp-dc"><td class="ni" style="padding-left:${pad(nivel) + 26}px">de los cuales: ${pmEsc(x.n)}</td><td class="n">${opgF(x.pct)}</td><td class="n">${opgF(x.g)}</td><td class="ck"></td></tr>`);

  // Detalle de un documento (subreceta, relleno, cobertura) un nivel más adentro; recursivo.
  const detalle = (doc, nivel) => {
    if (vistos.has(doc.sufijo)) return;   // por si una subreceta se repitiera: no se abre dos veces
    vistos.add(doc.sufijo);
    if (doc.ajuste) filas.push(`<tr><td colspan="4" class="hjp-aj">Prepara el levain en relación <b>${pmEsc(_hjpRelTxt(doc.ajuste.rel))}</b> (masa madre : harina : agua), como indican los gramos de abajo.</td></tr>`);
    lineas(doc.lineas || [], nivel, opgBaseDe(doc.lineas || []));
    filas.push(`<tr class="ito"><td style="padding-left:${pad(nivel)}px">Total ${pmEsc(_hjpNombreDoc(doc))}</td><td class="n"></td><td class="n">${opgF(opgSumG(doc.lineas))}</td><td></td></tr>`);
  };
  const lineas = (ls, nivel, base) => {
    const harina = ls.filter(l => !l.es_sub && EX_HARINA_RE.test(l.ingrediente)).reduce((a, l) => a + (l.cant_std_g || 0), 0);
    const den = base === 'harina' ? harina : opgSumG(ls);
    ls.forEach(l => {
      const pct = den > 0 ? opgF(Math.round(l.cant_std_g / den * 1000) / 10) : '—';
      const ref = l.es_sub && l.nota ? docs.find(d => d.sufijo === l.nota) : null;
      if (ref) {
        fila(nivel, l.ingrediente, pct, l.cant_std_g, ` <span class="ref">· ${_etq(ref)} (abajo, % sobre ${opgBaseDe(ref.lineas) === 'harina' ? 'su harina' : 'su total'})</span>`);
        detalle(ref, nivel + 1);
        return;
      }
      const ino = l.es_sub ? null : _hjpAbrirIno(l.ingrediente, l.cant_std_g);
      if (ino) {
        fila(nivel, l.ingrediente, pct, l.cant_std_g, ` <span class="ref">· masa madre al ${opgF(ino.hid)} %${ino.supuesto ? ' (el nombre no lo dice: se supone 100 %)' : ''}</span>`);
        ino.filas.forEach(x => { delCual(nivel + 1, x); hojas.push({ n: x.n, g: x.g }); });
        return;
      }
      fila(nivel, l.ingrediente, pct, l.cant_std_g);
      if (!l.es_sub) hojas.push({ n: l.ingrediente, g: l.cant_std_g });
    });
  };

  // Nivel 1: la receta y, como renglones suyos, los rellenos y coberturas
  principal.lineas.forEach(l => {
    const ref = l.es_sub && l.nota ? docs.find(d => d.sufijo === l.nota) : null;
    if (ref && ref.compartido) {
      // Esa masa se mezcla en la receta de la que sale: aquí va UNA línea, sin desplegarla (así nadie la pesa dos veces).
      // Sus ingredientes sí cuentan para los totales de la fórmula completa.
      fila(1, l.ingrediente, pct1(l.cant_std_g), l.cant_std_g, ` <span class="ref">· ${_etq(ref)} · se toma de la mezcla de ${pmEsc(String(ref.receta || '').split(' · ')[0])}, no se mezcla aquí</span>`);
      const n0 = filas.length;
      detalle(ref, 2);
      filas.splice(n0);
      return;
    }
    if (ref) {
      fila(1, l.ingrediente, pct1(l.cant_std_g), l.cant_std_g, ` <span class="ref">· ${_etq(ref)} (abajo, % sobre ${opgBaseDe(ref.lineas) === 'harina' ? 'su harina' : 'su total'})</span>`);
      detalle(ref, 2);
      return;
    }
    const ino = l.es_sub ? null : _hjpAbrirIno(l.ingrediente, l.cant_std_g);
    if (ino) {
      fila(1, l.ingrediente, pct1(l.cant_std_g), l.cant_std_g, ` <span class="ref">· masa madre al ${opgF(ino.hid)} %</span>`);
      ino.filas.forEach(x => { delCual(2, x); hojas.push({ n: x.n, g: x.g }); });
      return;
    }
    fila(1, l.ingrediente, pct1(l.cant_std_g), l.cant_std_g);
    if (!l.es_sub) hojas.push({ n: l.ingrediente, g: l.cant_std_g });
  });
  rells.forEach(d => {
    fila(1, _hjpNombreDoc(d), pct1(d.cantidad_g), d.cantidad_g, ` <span class="ref">· ${_etq(d)} (abajo)</span>`);
    detalle(d, 2);
  });
  filas.push(`<tr class="tot"><td>Total de la receta de primer nivel (masa + rellenos y coberturas)</td><td class="n"></td><td class="n">${opgF(totalN1)}</td><td></td></tr>`);

  // Totales de la fórmula completa
  let H = 0, Aagua = 0, Aaporte = 0, sal = 0;
  hojas.forEach(h => {
    if (EX_HARINA_RE.test(h.n)) { H += h.g; return; }
    if (/^sal\b/i.test(h.n)) sal += h.g;
    const a = _exAguaDe(h.n);
    if (!a) return;
    if (a.k === 'agua') Aagua += a.w * h.g; else Aaporte += a.w * h.g;
  });
  if (H > 0) {
    const p = x => opgF(Math.round(x / H * 1000) / 10);
    filas.push(`<tr class="subh"><td colspan="4">TOTALES DE LA FÓRMULA COMPLETA (% sobre la harina total)</td></tr>
      <tr><td>Harina total</td><td class="n">100</td><td class="n"><b>${opgF(H)}</b></td><td></td></tr>
      <tr><td>Agua</td><td class="n">${p(Aagua)}</td><td class="n"><b>${opgF(Aagua)}</b></td><td></td></tr>
      ${sal > 0 ? `<tr><td>Sal</td><td class="n">${p(sal)}</td><td class="n"><b>${opgF(sal)}</b></td><td></td></tr>` : ''}
      <tr><td>Hidratación real (agua + lo que aportan leche, huevo y masa madre)</td><td class="n"><b>${p(Aagua + Aaporte)}</b></td><td class="n"></td><td></td></tr>`);
  }
  return `<div class="hjp-doc"><div class="hjp-h3">RECETA DE PRIMER NIVEL Y SUS SUBRECETAS · FÓRMULA PANADERA</div>
    <table class="hjp-t"><thead><tr><th>Ingrediente</th><th class="n">${base1 === 'harina' ? '% panadero' : '% del total'}</th><th class="n">Gramos</th><th class="ck">✓</th></tr></thead><tbody>
      ${filas.join('')}
    </tbody></table></div>`;
}

// Punto único para las dos páginas (total y por lote). Si la indentada falla, sale la lista de siempre.
function _hjpDocsHTML(docs) {
  if (_hjpIndentada) {
    try { return _hjpIndentadaHTML(docs); }
    catch (e) { console.error('Hoja del panadero: la vista indentada falló, se usa la lista por documentos', e); }
  }
  return (docs || []).map(doc => _hjpDocHTML(doc, docs)).join('');
}

// Hojas viejas guardaron el pedido sin el nombre del cliente: se busca en la base al abrirlas.
async function _hjpCompletarClientes() {
  const faltan = [];
  _hjpFilas.forEach(f => (f.ped || []).forEach(p => { if (!p.cliente && String(p.id).charAt(0) === 'P') faltan.push(p); }));
  if (!faltan.length || !pmDB.disponible()) return;
  try {
    const ids = [...new Set(faltan.map(p => String(p.id).slice(1)))];
    const r = await pmDB.get('pedidos', {}, 'id,cliente_nom&id=in.(' + ids.join(',') + ')');
    const nom = {}; (r || []).forEach(x => { nom['P' + x.id] = x.cliente_nom; });
    faltan.forEach(p => { if (nom[p.id]) p.cliente = nom[p.id]; });
  } catch (e) { console.warn('[hjpCompletarClientes]', e.message); }
}
// Al pie de la primera página: para quién es cada pan. Lo que no viene de un pedido se dice aparte.
function _hjpClientesHTML() {
  const items = _exItems();
  if (!_hjpFilas.some(f => (f.ped || []).length)) return '';
  const filas = _hjpFilas.filter(f => f.key && parseFloat(f.uds) > 0).map(f => {
    const it = items.find(x => x.key === f.key);
    const pan = it ? it.cod + ' · ' + it.nombre + ' ' + opgF(parseFloat(f.peso) > 0 ? parseFloat(f.peso) : _exPesoDefecto(it)) + ' g' : f.key;
    let resto = parseFloat(f.uds);
    const lineas = (f.ped || []).map(p => {
      const u = Math.min(Number(p.uds) || 0, resto); resto = opgR2(resto - u);
      return u > 0 ? `<tr><td>${pmEsc(p.cliente || '—')}</td><td>${pmEsc(p.num || '')}</td><td class="n">${opgF(u)}</td></tr>` : '';
    }).join('');
    const libre = resto > 0 ? `<tr><td>Sin pedido</td><td></td><td class="n">${opgF(resto)}</td></tr>` : '';
    return `<tr class="sub"><td colspan="3">${pmEsc(pan)}</td></tr>${lineas}${libre}`;
  }).join('');
  return `<div class="hjp-h3">PARA QUIÉN SON</div>
    <table class="hjp-t"><thead><tr><th>Cliente</th><th>Pedido</th><th class="n">Unidades</th></tr></thead><tbody>${filas}</tbody></table>`;
}

// ── Número de lote en la hoja ─────────────────────────────────
// El lote nace al emitir la OP (opgLote: n.º de OP + fecha de emisión + 2 dígitos). La hoja guarda de cada OP
// su fecha de creación («creada») para mostrar el mismo número en pantalla y en papel.
function _hjpLoteOP(h) {
  return h && h.numero && h.id && h.creada && typeof opgLote === 'function' ? opgLote({ numero: h.numero, id: h.id, created_at: h.creada }) : '';
}
function _hjpOPTxt(h) {
  if (!h) return 'OP y lote pendientes';
  const l = _hjpLoteOP(h);
  return '<b>' + pmEsc(h.numero) + '</b>' + (l ? ' · Lote <b>' + pmEsc(l) + '</b>' : '');
}
// Panes de un lote de mezcla (y de las recetas que toman masa de él) con su OP y lote
function _hjpOPsTarjeta(g, i, rep) {
  if (_hjpSim) return [];
  const linea = (p, h) => pmEsc(p.cod || p.p.cod) + ': ' + _hjpOPTxt(h);
  const propias = (rep[i] || []).map(r => linea(r, (_hjpSt(g.recCode).ops || []).find(o => o.key === r.key)));
  const ajenas = [];
  (g.aportes || []).forEach(a => (_hjpSt(a.rec).ops || []).forEach(h => ajenas.push(pmEsc(h.cod) + ': ' + _hjpOPTxt(h))));
  return propias.concat(ajenas);
}
function _hjpTablaOPsHTML(plan) {
  if (_hjpSim) return '';
  const filas = [];
  plan.grupos.forEach(g => {
    if (g.soloMezcla) return;
    const ops = _hjpSt(g.recCode).ops || [];
    hjpOPsPlan(g).drafts.forEach(d => {
      const h = ops.find(o => o.key === d.key);
      filas.push(`<tr><td>${pmEsc(d.cod)} · ${pmEsc(d.nombre)}</td><td class="n">${opgF(d.uds)}</td><td>${h ? '<b>' + pmEsc(h.numero) + '</b>' : 'pendiente'}</td>
        <td style="font-size:15px;white-space:nowrap"><b>${pmEsc(_hjpLoteOP(h)) || (h ? '—' : 'pendiente de OP')}</b></td></tr>`);
    });
  });
  if (!filas.length) return '';
  return `<div class="hjp-h3">ÓRDENES DE PRODUCCIÓN Y NÚMERO DE LOTE</div>
    <table class="hjp-t"><thead><tr><th>Pan</th><th class="n">Unidades</th><th>OP</th><th>Lote</th></tr></thead><tbody>${filas.join('')}</tbody></table>`;
}

function _hjpHojaHTML(plan) {
  const fecha = opgFechaTxt(_hjpFecha || pmHoy());
  const encabezado = (sub, num, fechaIzq) => `<div class="hjp-hd"><div><div class="a">PanMaestro</div><div class="b">San Joaquín de Flores, Heredia${fechaIzq ? ' · ' + pmEsc(fechaIzq) : ''}</div></div>
      <div class="r"><div class="t">${pmEsc(sub + (_hjpNube.numero ? ' · ' + _hjpNube.numero : ''))}</div><div class="nn">${pmEsc(num)}</div></div></div>`;
  // Título de las páginas de receta y de lote: «HOJA DEL PANADERO · Receta R-0001 · 10 000 g»
  // Las páginas de cada lote se llaman «Tarjeta de producción de lote» y llevan como referencia el número de la hoja (HP-xxxx).
  const tituloRec = (g, gramos, lote) => /^LOTE /.test(lote || '')
    ? encabezado('TARJETA DE PRODUCCIÓN DE LOTE', 'Receta ' + g.recCode + ' · ' + opgF(gramos) + ' g', fecha)
    : encabezado(_hjpNombreHoja().toUpperCase() + (lote ? ' · ' + lote : ''), 'Receta ' + g.recCode + ' · ' + opgF(gramos) + ' g', fecha);

  // Página 1: qué se produce, agrupado por receta
  const filasProd = plan.grupos.filter(g => !g.soloMezcla).map(g => {
    const prods = g.productos.map(p => `<tr><td>${pmEsc(p.cod)} · ${pmEsc(p.nombre)}</td><td class="n">${opgF(p.uds)}</td><td class="n">${opgF(p.pesoU)}</td><td class="n">${opgF(p.gramos)}</td></tr>`).join('');
    return `<tr class="sub"><td colspan="4">Receta ${pmEsc(g.recCode)} · ${pmEsc(g.recNombre)}</td></tr>${prods}
      <tr class="tot"><td>Masa de la receta (${opgF(g.unidades)} uds)</td><td class="n"></td><td class="n"></td><td class="n">${opgF(g.masaVendidaG)}</td></tr>`;
  }).join('');
  const resumen = `<section class="hjp-rec">
    ${encabezado(_hjpNombreHoja().toUpperCase(), fecha)}
    <div class="hjp-h3">QUÉ SE PRODUCE</div>
    <table class="hjp-t"><thead><tr><th>Pan</th><th class="n">Unidades</th><th class="n">Peso (g)</th><th class="n">Masa (g)</th></tr></thead><tbody>${filasProd}</tbody></table>
    ${_hjpTablaOPsHTML(plan)}
    <div class="hjp-h3">MASA A MEZCLAR POR RECETA (incluye la merma estándar)</div>
    <table class="hjp-t"><thead><tr><th>Receta</th><th class="n">Masa a vender (g)</th><th class="n">Merma</th><th class="n">Masa a mezclar</th><th>Lotes de mezcla</th></tr></thead><tbody>
      ${plan.grupos.map(g => {
        const e = hjpEstado(g);
        const lotesTxt = e.aprobado ? e.lotes.map(x => opgF(x)).join(' + ') + ' g' : '<span class="ref">sin visto bueno</span>';
        const nota = g.fuente ? `<br><span class="ref">de la mezcla de ${pmEsc(g.fuente.rec)}</span>` : (g.aportes || []).length ? `<br><span class="ref">incluye ${g.aportes.map(a => opgF(a.g) + ' g para ' + pmEsc(a.rec)).join(' + ')}</span>` : '';
        return `<tr><td>${pmEsc(g.recCode)} · ${pmEsc(g.recNombre)}</td><td class="n">${g.soloMezcla ? '—' : opgF(g.masaVendidaG)}</td><td class="n">${g.mermaPct > 0 ? opgF(g.mermaPct) + ' %' : '—'}</td><td class="n"><b>${opgF(g.masaMezclarG)} g</b> (${_hjpKg(g.masaMezclarG)})${nota}</td><td>${g.fuente ? '<span class="ref">con ' + pmEsc(g.fuente.rec) + '</span>' : lotesTxt}</td></tr>`;
      }).join('')}
    </tbody></table>
    ${_hjpClientesHTML()}
  </section>`;

  // Una página por receta: primer nivel y, debajo, cada subreceta con su 100 %
  // (es la receta con la MASA TOTAL; si hay lotes con visto bueno, siguen sus páginas por lote)
  // Documentos de la receta con la masa total y, si se cambió, la relación del levain de esta hoja
  const docsTotal = g => hjpDocsLote(g, g.masaMezclarG, hjpEstado(g).rel);
  // Con UN solo lote aprobado, la página TOTAL sería idéntica a «LOTE 1 DE 1»: se imprime solo la del lote.
  const unSoloLote = g => { const e = hjpEstado(g); return !g.fuente && e.aprobado && e.lotes.length === 1; };
  // ¿La receta lleva rellenos o coberturas? Entonces «masa a mezclar» es solo la masa y lo que va al horno incluye los rellenos.
  const conRell = g => docsTotal(g).some(d => d.tipo === 'relleno' || d.tipo === 'cobertura');
  const avisoMezcla = g => g.fuente
    ? `<div class="hjp-aj" style="font-size:14px;font-weight:700;padding:6px 8px;border:2px solid #000;margin:6px 0">LA MASA DE ${pmEsc(g.fuente.rec)} (${opgF(g.fuente.g)} g) NO SE MEZCLA AQUÍ: SE TOMA DE LA MEZCLA DE ${pmEsc(g.fuente.rec)} ${pmEsc(g.fuente.recNombre).toUpperCase()}. Aquí solo se arman los rellenos y los panes.</div>`
    : (g.aportes || []).length
      ? `<div class="hjp-aj" style="font-size:14px;font-weight:700;padding:6px 8px;border:2px solid #000;margin:6px 0">PREPARE ${pmEsc(g.recCode)} ${pmEsc(g.recNombre).toUpperCase()}: ${opgF(g.masaMezclarG)} g EN TOTAL = ${g.soloMezcla ? '' : opgF(g.masaPropiaG) + ' g PARA SUS PANES + '}${g.aportes.map(a => opgF(a.g) + ' g PARA ' + pmEsc(a.rec) + ' ' + pmEsc(a.recNombre).toUpperCase()).join(' + ')}. UNA SOLA MASA, DIVIDIDA EN LOTES QUE CABEN EN LA BATIDORA.</div>` : '';
  const porReceta = plan.grupos.map(g => unSoloLote(g) ? _hjpLotesHTML(g, tituloRec) : `<section class="hjp-rec">
    ${tituloRec(g, g.masaMezclarG, hjpEstado(g).aprobado || hjpEstado(g).lotes.length > 1 ? 'TOTAL' : '')}
    <div class="hjp-meta">
      <div><small>Receta</small><b>${pmEsc(g.recNombre)}</b></div>
      <div><small>${conRell(g) ? 'Total al horno (masa + rellenos)' : 'Masa a vender'}</small><b>${g.soloMezcla ? '—' : opgF(g.masaVendidaG) + ' g'}</b></div>
      <div><small>Merma estándar</small><b>${g.mermaPct > 0 ? opgF(g.mermaPct) + ' %' : '—'}</b></div>
      <div><small>${conRell(g) ? 'Masa a mezclar (sin rellenos)' : 'Masa a mezclar'}</small><b>${opgF(g.masaMezclarG)} g · ${_hjpKg(g.masaMezclarG)}</b></div>
    </div>
    ${g.errores.length ? `<div class="hjp-err">⚠ La fórmula no cuadró, no la uses sin revisar: ${pmEsc(g.errores.join('; '))}</div>` : ''}
    ${avisoMezcla(g)}
    ${_hjpDocsHTML(docsTotal(g))}
    <div class="hjp-obs">Observaciones</div>
  </section>${g.fuente ? '' : _hjpLotesHTML(g, tituloRec)}`).join('');

  return resumen + _hjpMaterialesHTML(plan, encabezado, fecha) + _hjpLevainPaginasHTML(plan, encabezado, fecha) + porReceta;
}

// ═══════════════════════════════════════════════════════════
// LEVAIN REQUERIDO POR LA HOJA
// Suma, por cada levain DISTINTO (misma fórmula: relación y harinas/masa madre), lo que piden todas las recetas
// de la hoja con sus lotes y la relación ajustada. Un levain de centeno y otro de integral salen por separado.
// ═══════════════════════════════════════════════════════════
function hjpLevainsRequeridos(plan) {
  const mapa = new Map();
  ((plan && plan.grupos) || []).forEach(g => {
    const docs = hjpDocsLote(g, g.masaMezclarG, hjpEstado(g).rel);
    docs.filter(d => d.tipo === 'masa_madre' && !d.compartido).forEach(d => {
      const nombre = String(d.titulo || '').replace(/^[^·]*· ?/, '').trim() || 'Levain';
      const lineas = d.lineas || [];
      const key = _hjpNorm(nombre) + '|' + lineas.map(l => _hjpNorm(l.ingrediente)).sort().join('|');
      let lv = mapa.get(key);
      if (!lv) { lv = { nombre, lineas: lineas.map(l => ({ ingrediente: l.ingrediente, g: 0 })), recetas: [], totalG: 0, rel: hjpRelacion(d) }; mapa.set(key, lv); }
      lineas.forEach(l => {
        const x = lv.lineas.find(y => _hjpNorm(y.ingrediente) === _hjpNorm(l.ingrediente));
        const q = Number(l.cant_std_g) || 0;
        if (x) x.g += q;
        lv.totalG += q;
      });
      [g.recCode].concat((g.aportes || []).map(x => x.rec)).forEach(rc => { if (!lv.recetas.includes(rc)) lv.recetas.push(rc); });
    });
  });
  return [...mapa.values()];
}

// Materiales de TODA la hoja para pedir al almacén, separados por preparación (batidora, masa madre, cobertura, relleno);
// dentro de cada una, cada ingrediente una sola vez. No se cuenta dos veces la masa compartida.
const HJP_GRUPOS_MAT = [['Para la batidora', ['principal', 'subreceta']], ['Para la masa madre', ['masa_madre']], ['Para la cobertura', ['cobertura']], ['Para el relleno', ['relleno']]];
function hjpAgruparMateriales(docs) {
  return HJP_GRUPOS_MAT.map(([nombre, tipos]) => {
    const mats = opgConsolidado(docs.filter(d => tipos.includes(d.tipo)));
    return { nombre, mats, total: mats.reduce((a, x) => a + x.g, 0) };
  }).filter(x => x.mats.length);
}
// masas: un resumen por mezcla (receta). unicos: cada ingrediente una sola vez, sumando toda la hoja.
function hjpMaterialesHoja(plan) {
  const todos = [], masas = [];
  ((plan && plan.grupos) || []).forEach(g => {
    const docs = hjpDocsLote(g, g.masaMezclarG, hjpEstado(g).rel).filter(d => !d.compartido);
    todos.push(...docs);
    const grupos = hjpAgruparMateriales(docs);
    if (grupos.length) masas.push({ titulo: g.recCode + ' · ' + g.recNombre, grupos, total: grupos.reduce((a, x) => a + x.total, 0) });
  });
  const unicos = opgConsolidado(todos);
  return { masas, unicos, total: unicos.reduce((a, x) => a + x.g, 0) };
}
function _hjpMaterialesFilas(grupos, fila) {
  return grupos.map(gr => `<tr class="sub"><td colspan="3"><b>${pmEsc(gr.nombre.toUpperCase())}</b></td></tr>` +
    gr.mats.map(fila).join('') +
    `<tr class="tot"><td>Subtotal ${pmEsc(gr.nombre.toLowerCase())}</td><td class="n">${opgF(gr.total)}</td><td></td></tr>`).join('');
}

function _hjpMaterialesHTML(plan, encabezado, fecha) {
  const { masas, unicos, total } = hjpMaterialesHoja(plan);
  if (!masas.length) return '';
  const fila = x => `<tr><td>${pmEsc(x.n)}</td><td class="n"><b>${opgF(x.g)}</b></td><td class="ck"></td></tr>`;
  const pagina = (titulo, nota, cuerpo, suma, rotulo) => `<section class="hjp-rec">
    ${encabezado(_hjpNombreHoja().toUpperCase() + ' · MATERIALES', 'Pedido al almacén', fecha)}
    <div class="hjp-h3">${pmEsc(titulo)}</div>
    <div class="hjp-mu" style="margin-bottom:4px">${nota}</div>
    <table class="hjp-t"><thead><tr><th>Material</th><th class="n">Gramos</th><th class="ck">✓</th></tr></thead><tbody>
      ${cuerpo}
      <tr class="tot"><td>${rotulo}</td><td class="n">${opgF(suma)}</td><td></td></tr>
    </tbody></table>
  </section>`;
  const varias = masas.length > 1;
  return masas.map(m => pagina('MATERIALES DE LA MASA · ' + m.titulo, 'Separados por preparación, para pesar.', _hjpMaterialesFilas(m.grupos, fila), m.total, varias ? 'TOTAL DE ESTA MASA' : 'TOTAL DE MATERIALES')).join('') +
    (varias ? pagina('TOTAL PARA EL ALMACÉN · CADA INGREDIENTE UNA SOLA VEZ', 'Suma de las ' + masas.length + ' masas. Pida esto al almacén.', unicos.map(fila).join(''), total, 'TOTAL DE MATERIALES') : '');
}

// Aviso en pantalla, antes de emitir: cuánto levain hay que dejar listo.
function _hjpLevainResumenHTML(plan) {
  const lvs = hjpLevainsRequeridos(plan);
  if (!lvs.length) return '';
  return `<div class="card" style="margin-bottom:8px"><div style="font-weight:700;margin-bottom:4px">🥖 Levain que necesitas preparar para esta hoja</div>` +
    lvs.map(lv => `<div style="font-size:13px;margin-top:3px"><b>${pmEsc(lv.nombre)} · ${opgF(lv.totalG)} g</b> — ${lv.lineas.map(l => pmEsc(l.ingrediente) + ' ' + opgF(l.g) + ' g').join(' · ')} <span class="hjp-mu">(${lv.recetas.map(pmEsc).join(', ')})</span></div>`).join('') +
    `</div>`;
}

// Página(s) de la hoja impresa: una por levain distinto, con letra grande.
function _hjpLevainPaginasHTML(plan, encabezado, fecha) {
  return hjpLevainsRequeridos(plan).map(lv => {
    const filas = lv.lineas.map(l => `<tr><td>${pmEsc(l.ingrediente)}</td><td class="n">${opgF(l.g)} g</td><td class="ck"></td></tr>`).join('');
    return `<section class="hjp-rec">
    ${encabezado(_hjpNombreHoja().toUpperCase() + ' · LEVAIN', 'Levain a preparar', fecha)}
    <div class="hjp-lvx">PARA COMPLETAR ESTA HOJA DE MANUFACTURA TIENE QUE PREPARAR:</div>
    <div class="hjp-lvb">LEVAIN ${pmEsc(lv.nombre)}</div>
    <div class="hjp-lvb">CANTIDAD TOTAL: ${opgF(lv.totalG)} g</div>
    <div class="hjp-lvx">Y LO PREPARA MEZCLANDO ESTOS MATERIALES:</div>
    <table class="hjp-lvt"><thead><tr><th>Material</th><th class="n">Gramos</th><th class="ck">✓</th></tr></thead><tbody>
      ${filas}
      <tr class="tot"><td>Total</td><td class="n">${opgF(lv.totalG)} g</td><td></td></tr>
    </tbody></table>
    <div class="hjp-lvu">Se usa en: ${lv.recetas.map(pmEsc).join(' · ')}</div>
    <div class="hjp-obs">Observaciones</div>
  </section>`;
  }).join('');
}

// Fórmula 1 : 3 : 2.4 para mostrar
function _hjpRelTxt(r) { return r ? [r.a, r.b, r.c].map(x => String(Math.round(x * 100) / 100)).join(' : ') : '—'; }

// Una página por lote (solo con visto bueno): la explosión de ese lote, con el levain que se va a usar.
function _hjpLotesHTML(g, tituloRec) {
  const e = hjpEstado(g);
  if (g.fuente) return '';
  // Con más de un lote la receta de CADA lote sale siempre (aunque aún no tenga visto bueno): el panadero pide los materiales
  // del total al almacén y necesita la receta de cada lote a mano. Con un solo lote basta la página del total.
  if (!e.aprobado && e.lotes.length < 2) return '';
  const n = e.lotes.length;
  const rep = hjpRepartoLotes(g, e.lotes);
  const ops = e.st.ops || [];
  return e.lotes.map((x, i) => {
    const inf = hjpLoteInfo(g, x, e.rel);
    const panes = rep[i].map(r => { const h = ops.find(o => o.key === r.key); return pmEsc(r.p.cod + ' · ' + r.p.nombre) + ' — ' + opgF(r.uds) + (r.uds === 1 ? ' ud' : ' uds') + ' de ' + opgF(r.p.pesoU) + ' g = ' + opgF(r.gramos) + ' g' + (h ? ' · ' + _hjpOPTxt(h) : ''); });
    const lev = e.rel ? _hjpRelTxt(e.rel) + ' (ajustada)' : (e.relForm ? _hjpRelTxt(e.relForm) + ' (de la fórmula)' : '—');
    return `<section class="hjp-rec">
    ${tituloRec(g, x, 'LOTE ' + (i + 1) + ' DE ' + n + (e.aprobado ? '' : ' · SIN VISTO BUENO'))}
    <div class="hjp-meta" style="grid-template-columns:repeat(5,1fr)">
      <div><small>Referencia</small><b>${_hjpNombreHoja()} ${pmEsc(_hjpNube.numero || '—')} · Lote ${i + 1} de ${n}${e.aprobado ? '' : ' · sin visto bueno'}</b></div>
      <div><small>Receta</small><b>${pmEsc(g.recNombre)}</b></div>
      <div><small>Masa a mezclar de este lote</small><b>${opgF(x)} g · ${_hjpKg(x)}</b></div>
      <div><small>Harina del lote (con la del levain)</small><b>${opgF(inf.harinaG)} g</b></div>
      <div><small>Levain · masa madre : harina : agua</small><b>${pmEsc(lev)}</b></div>
    </div>
    ${(g.aportes || []).length ? `<div class="hjp-aj" style="font-weight:700">Este lote incluye masa para: ${g.soloMezcla ? '' : pmEsc(g.recCode) + ' y '}${g.aportes.map(a => pmEsc(a.rec)).join(', ')}.</div>` : ''}
    ${(g.aportes || []).length && g.masaMezclarG > 0 ? `<div class="hjp-aj" style="font-weight:700;border:1.5px solid #000;padding:5px 8px;margin:6px 0">LOS ${opgF(x)} g DE ESTE LOTE SE DIVIDEN ASÍ: ${g.soloMezcla ? '' : opgF(Math.round(x * g.masaPropiaG / g.masaMezclarG * 10) / 10) + ' g PARA LOS PANES DE ' + pmEsc(g.recCode) + ' (los de abajo) + '}${g.aportes.map(a => opgF(Math.round(x * a.g / g.masaMezclarG * 10) / 10) + ' g PARA ' + pmEsc(a.rec) + ' ' + pmEsc(a.recNombre).toUpperCase() + ' (se entregan en masa; esos panes van en su propia tarjeta)').join(' + ')}.</div>` : ''}
    ${panes.length ? `<div class="hjp-h3">PANES DE ${(g.aportes || []).length ? pmEsc(g.recCode) + ' ' : ''}EN ESTE LOTE${ops.length ? ' · ORDEN DE PRODUCCIÓN' : ''}</div><div style="font-size:12px;line-height:1.6">${panes.join('<br>')}</div>` : ''}
    ${_hjpDocsHTML(inf.docs)}
    <div class="hjp-obs">Observaciones</div>
  </section>`;
  }).join('');
}

// ═══════════════════════════════════════════════════════════
// PANTALLA
// ═══════════════════════════════════════════════════════════
function _hjpEstilo() {
  if (_hjpEstiloOk) return;
  const st = document.createElement('style');
  st.id = 'hjp-style';
  st.textContent = _HJP_CSS + `
  .hjp-f{display:flex;flex-wrap:wrap;gap:8px;align-items:flex-end;padding:8px 0;border-bottom:1px solid var(--border)}
  .hjp-f .c1{flex:1 1 220px}
  .hjp-f .c2{flex:0 0 100px}
  .hjp-f .c3{flex:0 0 100px}
  .hjp-f .c4{flex:0 0 120px;font-weight:600;text-align:right;padding-bottom:8px}
  .hjp-f label{display:block;font-size:11px;color:var(--cream2);margin-bottom:2px}
  .hjp-mu{color:var(--cream2);font-size:11px}
  .hjp-ops{margin-top:12px;padding-top:10px;border-top:1px dashed var(--border2)}
  .hjp-op{display:flex;flex-wrap:wrap;gap:12px;align-items:center;padding:5px 0;border-bottom:1px solid var(--border);font-size:13px}
  .hjp-pick{position:relative}
  .hjp-pick input{width:100%}
  .hjp-menu{position:absolute;left:0;right:0;top:100%;z-index:60;max-height:340px;overflow:auto;background:#fff;border:1px solid #CBD5E0;border-radius:6px;box-shadow:0 6px 18px rgba(0,0,0,.18)}
  .hjp-g{position:sticky;top:0;padding:4px 8px;font-size:10px;letter-spacing:.5px;text-transform:uppercase;background:#F1F5F9;color:#64748B;font-weight:600}
  .hjp-o{padding:5px 8px;font-size:13px;cursor:pointer;color:#1A202C}
  .hjp-o.on,.hjp-o:hover{background:#FEF3C7}
  .hjp-o.off{opacity:.45;cursor:not-allowed}
  .hjp-vacio{padding:8px;font-size:12px;color:#64748B}
  .hjp-lt{margin-bottom:10px}
  .hjp-lh{flex:1 1 180px;padding-bottom:8px;font-size:12px}
  .hjp-lev{margin-top:10px;padding-top:8px;border-top:1px dashed var(--border)}
  .hjp-ok{color:#2E6B45;font-size:12px;font-weight:600}
  .hjp-mal{color:var(--red);font-size:12px}
  `;
  document.head.appendChild(st);
  _hjpEstiloOk = true;
}

// ── Selector de pan: por grupos, en orden alfabético y con buscador por caracteres ──
// El catálogo se arma UNA vez (no una lista de opciones por fila): sin tildes ni mayúsculas para buscar.
const _HJP_FAMILIAS = [
  { id: 'pan_mm', nombre: '🌾 Pan de masa madre' }, { id: 'pan', nombre: '🍞 Pan' },
  { id: 'boll', nombre: '🥐 Pan dulce y bollería' }, { id: 'galleta', nombre: '🍪 Galletas' }, { id: 'otro', nombre: 'Otros' },
];
let _hjpCat = null;
function _hjpNorm(t) { return String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(); }
function _hjpCatalogo() {
  if (_hjpCat) return _hjpCat;
  _hjpCat = _exItems().map(it => {
    const r = it.recCode ? _exRecPorCodigo(it.recCode) : null;
    const fam = typeof _pvClase === 'function' ? _pvClase(r, { nombre: it.nombre, tipo: it.tipo }) : (it.tipo === 'galleta' ? 'galleta' : 'pan');
    return { key: it.key, cod: it.cod, nombre: it.nombre, fam: _HJP_FAMILIAS.some(f => f.id === fam) ? fam : 'otro', ok: !!r,
             label: it.cod + ' · ' + it.nombre, norm: _hjpNorm(it.cod + ' ' + it.nombre) };
  }).sort((a, b) => _hjpNorm(a.nombre).localeCompare(_hjpNorm(b.nombre), 'es') || String(a.cod).localeCompare(String(b.cod), 'es', { numeric: true }));
  return _hjpCat;
}
function _hjpEtiqueta(key) { const c = _hjpCatalogo().find(x => x.key === key); return c ? c.label : ''; }
let _hjpMenuI = -1;     // fila con el menú abierto
let _hjpMenuSel = 0;    // opción resaltada (para el teclado)
function _hjpMenuHTML(filtro) {
  const palabras = _hjpNorm(filtro).split(/\s+/).filter(Boolean);
  const lst = _hjpCatalogo().filter(c => palabras.every(w => c.norm.includes(w)));
  if (!lst.length) return '<div class="hjp-vacio">Ningún pan coincide.</div>';
  let n = 0, h = '';
  _HJP_FAMILIAS.forEach(f => {
    const g = lst.filter(c => c.fam === f.id);
    if (!g.length) return;
    h += `<div class="hjp-g">${f.nombre} · ${g.length}</div>` + g.map(c => {
      const idx = n++;
      return `<div class="hjp-o ${c.ok ? '' : 'off'} ${idx === _hjpMenuSel ? 'on' : ''}" data-i="${idx}" ${c.ok ? `data-k="${pmEsc(c.key)}"` : ''} onmousedown="event.preventDefault();hjpElegir(${_hjpMenuI},'${pmEsc(c.key)}')">${pmEsc(c.label)}${c.ok ? '' : ' (sin receta ligada)'}</div>`;
    }).join('');
  });
  return h;
}
function hjpAbrir(i) {
  _hjpMenuI = i; _hjpMenuSel = 0;
  const m = document.getElementById('hjp-menu-' + i), t = document.getElementById('hjp-txt-' + i);
  if (!m || !t) return;
  t.select();
  m.innerHTML = _hjpMenuHTML('');   // al abrir se ve toda la lista; al escribir se filtra
  m.style.display = 'block';
}
function hjpFiltrar(i, txt) {
  _hjpMenuI = i; _hjpMenuSel = 0;
  const m = document.getElementById('hjp-menu-' + i);
  if (!m) return;
  m.innerHTML = _hjpMenuHTML(txt);
  m.style.display = 'block';
  const primero = m.querySelector('.hjp-o[data-k]');
  if (primero) { m.querySelectorAll('.hjp-o.on').forEach(e => e.classList.remove('on')); primero.classList.add('on'); _hjpMenuSel = parseInt(primero.dataset.i, 10) || 0; }
}
function hjpCerrar(i) {
  const m = document.getElementById('hjp-menu-' + i), t = document.getElementById('hjp-txt-' + i);
  if (m) m.style.display = 'none';
  const f = _hjpFilas[i];
  if (t && f) t.value = _hjpEtiqueta(f.key);   // si no eligió nada, vuelve a mostrar el pan que tenía
  if (_hjpMenuI === i) _hjpMenuI = -1;
}
function hjpElegir(i, key) {
  const t = document.getElementById('hjp-txt-' + i), m = document.getElementById('hjp-menu-' + i);
  if (m) m.style.display = 'none';
  _hjpMenuI = -1;
  hjpSet(i, 'key', key);   // primero el dato: el blur de abajo vuelve a pintar el texto desde la fila
  if (t) { t.value = _hjpEtiqueta(key); t.blur(); }
}
function hjpTecla(ev, i) {
  const m = document.getElementById('hjp-menu-' + i);
  if (!m) return;
  const ops = Array.from(m.querySelectorAll('.hjp-o[data-k]'));
  const cur = ops.findIndex(o => o.classList.contains('on'));
  const pinta = k => { ops.forEach(o => o.classList.remove('on')); if (ops[k]) { ops[k].classList.add('on'); _hjpMenuSel = parseInt(ops[k].dataset.i, 10) || 0; ops[k].scrollIntoView({ block: 'nearest' }); } };
  if (ev.key === 'ArrowDown') { ev.preventDefault(); if (m.style.display === 'none') hjpAbrir(i); else pinta(Math.min(ops.length - 1, cur + 1)); }
  else if (ev.key === 'ArrowUp') { ev.preventDefault(); pinta(Math.max(0, cur - 1)); }
  else if (ev.key === 'Enter') { ev.preventDefault(); const o = ops[Math.max(0, cur)]; if (o) hjpElegir(i, o.dataset.k); }
  else if (ev.key === 'Escape') { hjpCerrar(i); }
}

function _hjpPesoDef(key) {
  const it = _exItems().find(i => i.key === key);
  const p = it ? _hjpRedondear(_exPesoDefecto(it)) : 0;
  return p > 0 ? String(p) : '';
}
function _hjpRedondear(x) { return Math.round(x * 10) / 10; }

function _hjpFilaHTML(f, i) {
  return `<div class="hjp-f" id="hjp-fila-${i}">
    <div class="c1 hjp-pick"><label>Pan</label>
      <input type="text" id="hjp-txt-${i}" value="${pmEsc(_hjpEtiqueta(f.key))}" placeholder="Escribí parte del nombre o el código…" autocomplete="off" onfocus="hjpAbrir(${i})" oninput="hjpFiltrar(${i},this.value)" onkeydown="hjpTecla(event,${i})" onblur="hjpCerrar(${i})">
      <div class="hjp-menu" id="hjp-menu-${i}" style="display:none"></div></div>
    <div class="c2"><label>Unidades</label><input id="hjp-uds-${i}" type="number" inputmode="decimal" min="0" step="any" value="${pmEsc(f.uds)}" oninput="hjpSet(${i},'uds',this.value)" style="text-align:right"></div>
    <div class="c3"><label>Peso (g)</label><input id="hjp-peso-${i}" type="number" inputmode="decimal" min="0" step="any" value="${pmEsc(f.peso)}" placeholder="${pmEsc(_hjpPesoDef(f.key))}" oninput="hjpSet(${i},'peso',this.value)" style="text-align:right"></div>
    <div class="c4" id="hjp-m-${i}"></div>
    <div><button class="btn btn-out btn-sm" onclick="hjpQuitar(${i})" aria-label="Quitar fila ${i + 1}" title="Quitar">×</button></div>
    <div id="hjp-ped-${i}" style="display:contents">${hjlFilaHTML(f, i)}</div>
  </div>`;
}

function hjpPintarLista() {
  const el = document.getElementById('hjp-lista');
  if (!el || _hjpVista !== 'hoja') return;
  el.innerHTML = `
    ${_hjpSim ? `<div class="card" style="border:1px dashed var(--gold);margin-bottom:10px"><div style="display:flex;flex-wrap:wrap;gap:10px;align-items:flex-end">
        <div style="flex:1 1 220px"><div style="font-weight:700">🧪 Simulación: nada de lo que hagas aquí se guarda</div>
          <div class="hjp-mu">Vive solo en esta pantalla (no emite OP, no toma número, no toca Supabase). Puedes imprimir la hoja o las tarjetas de lote.</div></div>
        <div><label style="font-size:11px;color:var(--cream2)">Nombre de la simulación</label>
          <input type="text" value="${pmEsc(_hjpSim.nombre)}" placeholder="Ej.: Semana de Navidad" oninput="hjpSimNombre(this.value)" style="min-width:200px"></div>
        <button class="btn btn-gold btn-sm" onclick="hjpSimNueva()">🆕 Nueva hoja</button>
        <button class="btn btn-out btn-sm" onclick="hjpVolverLista()">Salir</button></div></div>`
      : `<div style="margin-bottom:10px"><button class="btn btn-out btn-sm" onclick="hjpVolverLista()">← Hojas emitidas</button></div>`}
    <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:flex-end;justify-content:space-between">
      <div>
        <div style="font-weight:700">Qué se va a producir</div>
        <div class="hjp-mu">Elegí el pan y escribí cuántas unidades. Los panes de la misma receta se acumulan solos.</div>
      </div>
      <div><label style="font-size:11px;color:var(--cream2)">Fecha de producción</label>
        <input type="date" id="hjp-fecha" value="${pmEsc(_hjpFecha || pmHoy())}" oninput="hjpFechaSet(this.value)"></div>
      <div><label style="font-size:11px;color:var(--cream2)">Hoja N.º</label>
        <div id="hjp-num" style="font-weight:700;font-size:16px;padding:4px 0">${_hjpSim ? 'Simulación' : pmEsc(_hjpNube.numero || '—')}</div></div>
    </div>
    <div id="hjp-filas">${_hjpFilas.map(_hjpFilaHTML).join('')}</div>
    <div style="display:flex;flex-wrap:wrap;gap:10px;margin-top:10px;align-items:center">
      <button class="btn btn-out btn-sm" onclick="hjpAgregar()">+ Agregar pan</button>
      <button class="btn btn-out btn-sm" onclick="hjpLimpiar()">Limpiar lista</button>
      <span style="flex:1"></span>
      ${_hjpSim ? '' : '<button class="btn btn-out btn-sm" onclick="hjpAOrdenes()">🧾 Generar órdenes con esta lista</button>'}
      ${!_hjpSim && _hjpEsCocina(_hjpFilas) ? '<button class="btn btn-out btn-sm" onclick="hjpVerComanda()">🍽️ Comanda del cocinero (hojas, pabilo y clientes)</button>' : ''}
      <button class="btn btn-out btn-sm" onclick="hjpImprimirSolicitud()">🖨 Solicitud a bodega</button>
      <button class="btn btn-out btn-sm" onclick="hjpImprimirTarjetas()">🖨 Tarjetas de lote</button>
      <button class="btn btn-gold btn-sm" onclick="hjpImprimir()">🖨 Imprimir / guardar PDF</button>
    </div>`;
  _hjpFilas.forEach((f, i) => hjpPintarMasa(i));
}

function hjpPintarMasa(i) {
  if (_hjpVista !== 'hoja') return;
  const c = document.getElementById('hjp-m-' + i);
  const f = _hjpFilas[i];
  if (!c || !f) return;
  const uds = parseFloat(f.uds);
  const it = _exItems().find(x => x.key === f.key);
  const pesoU = parseFloat(f.peso) > 0 ? parseFloat(f.peso) : (it ? _exPesoDefecto(it) : 0);
  c.textContent = uds > 0 && pesoU > 0 ? opgF(uds * pesoU) + ' g' : '';
}

function hjpPintarRes() {
  const el = document.getElementById('hjp-res');
  if (!el || _hjpVista !== 'hoja') return;
  _hjpPlan = hjpCalcular();
  const plan = _hjpPlan;
  const avisos = [];
  plan.grupos.forEach(g => (g.avisos || []).forEach(a => avisos.push(g.recCode + ': ' + a)));
  const probl = plan.problemas.length
    ? `<div class="card" style="color:var(--red);font-size:12px">${plan.problemas.map(p => '• ' + pmEsc(p)).join('<br>')}</div>` : '';
  if (!plan.grupos.length) {
    el.innerHTML = probl + '<div class="card hjp-mu">Elegí al menos un pan y las unidades para ver la hoja.</div>';
    return;
  }
  el.innerHTML = probl +
    (avisos.length ? `<div class="card hjp-mu">ℹ️ ${avisos.map(pmEsc).join('<br>ℹ️ ')}</div>` : '') +
    _hjpLevainResumenHTML(plan) +
    _hjpPanelHTML(plan) +
    `<div class="card hjp-mu" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">Vista de la receta en la hoja:
      <button class="btn ${_hjpIndentada ? '' : 'btn-out '}btn-sm" onclick="hjpVistaIndentada(true)">Indentada</button>
      <button class="btn ${_hjpIndentada ? 'btn-out ' : ''}btn-sm" onclick="hjpVistaIndentada(false)">Por documentos</button></div>` +
    `<div class="hjp-hoja">${_hjpHojaHTML(plan)}</div>`;
  _hjpSincOPs(plan);
}

// ── Sincronía con la base ─────────────────────────────────────
// El estado de la hoja (lotes, visto bueno, OP emitidas) se guarda en cada aparato. Si la hoja se abre
// en otro (el celular, por ejemplo) parecía virgen y dejaba emitir de nuevo. Ahora se consultan las OP
// vigentes de la base (misma receta y fecha, emitidas desde esta hoja) y se enlazan a la hoja.
const _hjpSincHechas = {};
async function _hjpOPsEnBase(g, fecha) {
  const r = await pmDB.get('op_ordenes', { receta_code: g.recCode, fecha_inicio: fecha });
  // Solo las de ESTA hoja: con varias hojas el mismo día y la misma receta, no se deben mezclar las OP de una con las de otra.
  const num = _hjpNube.numero;
  const esMia = num ? new RegExp('Hoja del panadero ' + num + '(?!\\d)') : /Hoja del panadero(?! HP-\d)/;
  return (r || []).filter(o => o.estado !== 'anulada' && esMia.test(o.notas || ''));
}
// Enlaza a la hoja las OP de la base que corresponden a sus lotes. Devuelve las que no calzan.
function _hjpAdoptarOPs(g, rc, base) {
  const st = _hjpSt(rc), { drafts } = hjpOPsPlan(g);
  const hechas = st.ops ? st.ops.slice() : [];
  const sueltas = [];
  base.forEach(o => {
    if (hechas.some(h => h.id === o.id || h.numero === o.numero)) return;
    const m = /Lote (\d+) de (\d+)/.exec(o.notas || '');
    const d = m && drafts.find(x => x.lote === Number(m[1]) && x.nLotes === Number(m[2]) && x.cod === o.producto_cod && !hechas.some(h => h.key === x.key));
    if (d) hechas.push({ key: d.key, lote: d.lote, cod: d.cod, nombre: d.nombre, uds: d.uds, numero: o.numero, id: o.id, creada: o.created_at });
    else sueltas.push(o);
  });
  if (hechas.length && (!st.ops || hechas.length !== st.ops.length)) { st.ops = hechas; st.firma = _hjpFirma(g); _hjpGuardar(); }
  return sueltas;
}
// Quita de la hoja una OP anulada. Si ya no queda ninguna, la hoja vuelve a poder emitir (y a recalcular lotes).
function _hjpSoltarOP(st, h) {
  st.ops = (st.ops || []).filter(x => x !== h);
  if (!st.ops.length) { st.ops = null; st.firma = null; }
  _hjpGuardar();
}
// Lo llama Órdenes de producción cuando una OP cambia de estatus: si se anuló, la hoja abierta la suelta al instante.
function hjpOPCambio(o) {
  if (_hjpSim) return;
  if (!o || o.estado !== 'anulada') return;
  let cambio = false;
  Object.keys(_hjpLotes).forEach(rc => {
    const st = _hjpLotes[rc];
    (st && st.ops || []).slice().forEach(h => { if (h.id === o.id || h.numero === o.numero) { _hjpSoltarOP(st, h); cambio = true; } });
  });
  if (cambio) { Object.keys(_hjpSincHechas).forEach(k => delete _hjpSincHechas[k]); if (_hjpVista === 'hoja') hjpPintarRes(); }
}
async function _hjpSincOPs(plan) {
  if (_hjpSim) return;   // simulación: no se enlaza con OP de la base
  if (!pmDB.disponible()) return;
  const fecha = _hjpFecha || pmHoy();
  let cambio = false, repintar = false;
  for (const g of plan.grupos) {
    const k = g.recCode + '|' + fecha;
    if (_hjpSincHechas[k]) continue;
    _hjpSincHechas[k] = true;
    try {
      const antes = (_hjpSt(g.recCode).ops || []).length;
      const base = await _hjpOPsEnBase(g, fecha);
      _hjpAdoptarOPs(g, g.recCode, base);
      if ((_hjpSt(g.recCode).ops || []).length !== antes) cambio = true;
      // OP que la hoja tiene registradas pero que ya se anularon en Órdenes de producción: la hoja deja de contarlas
      const st0 = _hjpSt(g.recCode);
      for (const h of (st0.ops || []).slice()) {
        if (base.some(x => x.id === h.id || x.numero === h.numero) || !h.numero) continue;
        const r = await pmDB.get('op_ordenes', { numero: h.numero });
        if (r && r[0] && r[0].estado === 'anulada') { _hjpSoltarOP(st0, h); cambio = true; repintar = true; }
      }
      // estado actual de cada OP (para ver cuáles ya se terminaron)
      (_hjpSt(g.recCode).ops || []).forEach(h => {
        const o = base.find(x => x.id === h.id || x.numero === h.numero); if (!o) return;
        if (o.created_at && (h.creada !== o.created_at || h.id !== o.id)) { h.creada = o.created_at; h.id = o.id; repintar = true; _hjpGuardar(); }
        if (h.estado !== o.estado || h.terminada !== (o.fecha_terminacion || null)) { h.estado = o.estado; h.terminada = o.fecha_terminacion || null; repintar = true; }
      });
    } catch (e) { delete _hjpSincHechas[k]; console.warn('[hjpSincOPs]', e.message); }
  }
  if (cambio) { pmToast('Esta hoja ya tenía OP emitidas: se enlazaron'); hjpPintarRes(); }
  else if (repintar) hjpPintarRes();
}

// ── Panel de lotes de mezcla (pantalla; no se imprime) ─────────
function _hjpPanelHTML(plan) {
  return plan.grupos.map(g => {
    const e = hjpEstado(g);
    const rc = pmEsc(g.recCode);
    const max = hjpHarinaMax();
    if (g.fuente) {
      return `<div class="card hjp-lt">
      <div style="font-weight:700">${rc} ${pmEsc(g.recNombre)}</div>
      <div class="hjp-mu">Los <b>${opgF(g.fuente.g)} g</b> de <b>${pmEsc(g.fuente.rec)} ${pmEsc(g.fuente.recNombre)}</b> que lleva esta receta NO se mezclan aparte: salen de la mezcla de ${pmEsc(g.fuente.rec)} (lotes y levain se definen allá).</div>
      ${e.aprobado ? _hjpOPsHTML(g, e, rc) : `<div class="hjp-mu" style="margin-top:6px">Da el visto bueno de los lotes de ${pmEsc(g.fuente.rec)} para poder emitir las OP de esta receta.</div>`}
    </div>`;
    }
    const aporteTxt = (g.aportes || []).length
      ? `<div class="hjp-mu"><b>Mezcla compartida:</b> ${g.soloMezcla ? '' : opgF(g.masaPropiaG) + ' g de esta receta + '}${g.aportes.map(a => opgF(a.g) + ' g para ' + pmEsc(a.rec) + ' ' + pmEsc(a.recNombre)).join(' + ')} = <b>${opgF(g.masaMezclarG)} g</b>. Una sola masa: cada lote cabe en la batidora.</div>` : '';
    const filas = e.lotes.map((x, i) => {
      const inf = hjpLoteInfo(g, x, e.rel);
      const pasa = inf.harinaG > max;
      return `<div class="hjp-f">
        <div class="c3"><label>Lote ${i + 1} · masa (g)</label><input type="number" inputmode="decimal" min="0" step="any" value="${pmEsc(x || '')}" onchange="hjpLoteSet('${rc}',${i},this.value)" style="text-align:right"></div>
        <div class="hjp-lh${pasa ? ' hjp-mal' : ''}">${x > 0 ? 'harina: <b>' + opgF(inf.harinaG) + ' g</b>' + (pasa ? ' ⚠ pasa de ' + opgF(max) + ' g (tu batidora)' : '') : ''}</div>
        ${e.lotes.length > 1 ? `<div><button class="btn btn-out btn-sm" onclick="hjpLoteQuitar('${rc}',${i})" aria-label="Quitar lote ${i + 1}" title="Quitar este lote">×</button></div>` : ''}
      </div>`;
    }).join('');
    const estado = e.cuadra
      ? `<span class="hjp-ok">✔ Los lotes suman ${opgF(e.suma)} g y cuadran con la masa a mezclar</span>`
      : `<span class="hjp-mal">${e.dif > 0 ? 'Sobran ' + opgF(e.dif) : 'Faltan ' + opgF(-e.dif)} g: los lotes suman ${opgF(e.suma)} g y la masa a mezclar es ${opgF(g.masaMezclarG)} g. Ajusta un lote o pulsa «dividir en … lotes parejos».</span>`;

    let levain = '';
    if (e.mm) {
      const r = e.rel || e.relForm;
      levain = `<div class="hjp-lev"><div style="font-weight:600;margin-bottom:4px">Levain · masa madre : harina : agua</div>
        <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center">
          <input id="hjp-ra-${rc}" type="number" step="any" min="0" value="${r.a}" onchange="hjpRelSet('${rc}')" style="width:70px;text-align:right"> :
          <input id="hjp-rb-${rc}" type="number" step="any" min="0" value="${r.b}" onchange="hjpRelSet('${rc}')" style="width:70px;text-align:right"> :
          <input id="hjp-rc-${rc}" type="number" step="any" min="0" value="${r.c}" onchange="hjpRelSet('${rc}')" style="width:70px;text-align:right">
          ${e.rel ? `<button class="btn btn-out btn-sm" onclick="hjpRelReset('${rc}')">Volver a la de la fórmula (${pmEsc(_hjpRelTxt(e.relForm))})</button>` : `<span class="hjp-mu">es la de la fórmula</span>`}
        </div>
        <div class="hjp-mu" style="margin-top:3px">La cantidad total de levain no cambia: solo el reparto entre masa madre, harina y agua del refresco (por la hora a la que lo refrescas).</div></div>`;
    } else if (e.hayLevain) {
      levain = `<div class="hjp-mu" style="margin-top:6px">El levain de esta receta no tiene la forma masa madre + harina + agua, así que su relación no se puede cambiar desde aquí.</div>`;
    }

    const vb = e.aprobado
      ? `<span class="hjp-ok">✅ Visto bueno dado: ${e.lotes.length} lote${e.lotes.length > 1 ? 's' : ''} (${e.lotes.map(x => opgF(x)).join(' + ')} g). Abajo está la tarjeta de producción de cada lote.</span>
         <button class="btn btn-out btn-sm" onclick="hjpQuitarVB('${rc}')">Quitar visto bueno</button>`
      : `<button class="btn btn-gold btn-sm" ${e.cuadra ? '' : 'disabled'} onclick="hjpVistoBueno('${rc}')">✅ Dar visto bueno y explotar los lotes</button>`;

    return `<div class="card hjp-lt">
      <div style="font-weight:700">Lotes de mezcla · ${rc} ${pmEsc(g.recNombre)}</div>
      ${aporteTxt}
      <div class="hjp-mu">Masa a mezclar de esta receta: <b>${opgF(g.masaMezclarG)} g</b> (${_hjpKg(g.masaMezclarG)}) — define cuántos lotes mezclas y de cuántos gramos. Con dos lotes, el otro se ajusta solo.</div>
      ${filas}
      <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:8px">
        <button class="btn btn-out btn-sm" onclick="hjpLoteAgregar('${rc}')">+ Agregar lote</button>
        <span class="hjp-mu">o dividir en</span>
        <input id="hjp-n-${rc}" type="number" min="1" step="1" value="${e.lotes.length}" style="width:56px;text-align:right">
        <button class="btn btn-out btn-sm" onclick="hjpDividir('${rc}')">lotes parejos</button>
        <span style="flex:1"></span>${estado}
      </div>
      ${levain}
      <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin-top:10px">${vb}</div>
      ${e.aprobado ? _hjpOPsHTML(g, e, rc) : ''}
    </div>`;
  }).join('');
}

function _hjpOPsHTML(g, e, rc) {
  if (_hjpSim) return '<div class="hjp-ops hjp-mu">🧪 Simulación: aquí no se emiten órdenes de producción ni hojas de control. Imprime la hoja o las tarjetas de lote desde arriba.</div>';
  const st = e.st, plan = hjpOPsPlan(g);
  const hechas = st.ops || [];
  const coincide = !hechas.length || st.firma === _hjpFirma(g);
  const pend = plan.drafts.filter(d => !hechas.some(h => h.key === d.key));
  const filas = plan.drafts.map(d => {
    const h = hechas.find(x => x.key === d.key);
    return `<div class="hjp-op"><span>Lote ${d.lote}</span><span style="flex:1 1 180px"><b>${pmEsc(d.cod)}</b> · ${pmEsc(d.nombre)}</span>
      <span>${opgF(d.uds)} × ${opgF(d.pesoU)} g</span><span>masa ${opgF(d.masaG)} g</span>
      <span>${h ? `<b class="hjp-ok">${pmEsc(h.numero)}</b>${_hjpLoteOP(h) ? ' · Lote <b>' + pmEsc(_hjpLoteOP(h)) + '</b>' : ''}${h.estado === 'terminada' ? ' ✅ terminada' + (h.terminada ? ' ' + pmEsc(String(h.terminada).slice(5).split('-').reverse().join('/')) : '') : h.estado === 'en_proceso' ? ' ▶ en proceso' : ''}` : '<span class="hjp-mu">sin emitir</span>'}</span></div>`;
  }).join('');
  const avisos = plan.avisos.map(a => `<div class="hjp-mal">⚠ ${pmEsc(a)}</div>`).join('');
  let accion;
  if (_hjpOcupado) accion = '<span class="hjp-mu">Emitiendo…</span>';
  else if (!coincide) accion = `<span class="hjp-mal">⚠ La hoja cambió después de emitir: las OP de abajo ya no coinciden con los lotes.</span>
    <button class="btn btn-out btn-sm" onclick="hjpOlvidarOPs('${rc}')">Olvidar OP de esta hoja</button>`;
  else if (g.soloMezcla) accion = '<span class="hjp-mu">Las órdenes de producción se emiten en cada receta que usa esta masa (abajo).</span>';
  else if (pend.length) accion = `<button class="btn btn-gold btn-sm" onclick="hjpEmitirOPs('${rc}')">🧾 ${hechas.length ? 'Emitir las ' + pend.length + ' que faltan' : 'Emitir ' + pend.length + ' orden' + (pend.length > 1 ? 'es' : '') + ' de producción'}</button>`;
  else accion = `<span class="hjp-ok">✅ ${hechas.length} OP emitida${hechas.length > 1 ? 's' : ''} (una por pan de cada lote). La receta queda bloqueada.</span>
    <button class="btn btn-out btn-sm" onclick="hjpOlvidarOPs('${rc}')">Olvidar OP de esta hoja</button>`;
  const hojas = (st.hojas || {});
  const filasHC = e.lotes.map((x, j) => {
    const h = hojas[j + 1];
    return `<div class="hjp-op"><span>Lote ${j + 1}</span><span style="flex:1 1 180px">${opgF(x)} g de masa</span>
      ${h ? `<b class="hjp-ok">${pmEsc(h.numero)}</b><button class="btn btn-out btn-sm" onclick="hjpAbrirHojaControl('${rc}',${j})">Abrir la hoja</button>`
          : `<button class="btn btn-out btn-sm" onclick="hjpAbrirHojaControl('${rc}',${j})">📋 Abrir hoja de control de este lote</button>`}</div>`;
  }).join('');
  const bloqueHC = `<div style="margin-top:12px;font-weight:600;margin-bottom:4px">Hojas de control de proceso (una por lote)</div>
    <div class="hjp-mu" style="margin-bottom:4px">Crea la hoja ya llena: los panes del lote con su OP, la masa y la relación del levain de esta hoja. Después la completas en el mesón.</div>${filasHC}`;
  return `<div class="hjp-ops"><div style="font-weight:600;margin-bottom:4px">Órdenes de producción por lote</div>
    <div class="hjp-mu" style="margin-bottom:4px">Los panes del pedido se reparten entre los lotes y cada pan de cada lote es una OP (un lote con dos panes = dos OP). Las unidades suman lo pedido, así tu reporte de producción no se altera.</div>
    ${filas}${avisos}
    <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:8px">${accion}</div>${g.fuente ? '' : bloqueHC}</div>`;
}

function _hjpGrupo(rc) { return ((_hjpPlan || hjpCalcular()).grupos || []).find(x => x.recCode === rc) || null; }
function _hjpCambio(rc) { _hjpSt(rc).ok = null; _hjpGuardar(); hjpPintarRes(); }   // cualquier cambio quita el visto bueno

function hjpLoteSet(rc, i, v) {
  if (_hjpBloq(rc)) return;
  const g = _hjpGrupo(rc); if (!g) return;
  const st = _hjpSt(rc);
  const lotes = st.lotes ? st.lotes.slice() : hjpEstado(g).lotes.map(String);
  lotes[i] = v;
  // con dos lotes, el otro absorbe la diferencia
  if (lotes.length === 2) {
    const otro = 1 - i, x = parseFloat(v) || 0, resto = opgR2(g.masaMezclarG - x);
    if (x > 0 && resto > 0) lotes[otro] = String(resto);
  }
  st.lotes = lotes;
  _hjpCambio(rc);
}

function hjpLoteAgregar(rc) {
  if (_hjpBloq(rc)) return;
  const g = _hjpGrupo(rc); if (!g) return;
  const st = _hjpSt(rc), e = hjpEstado(g);
  const lotes = e.lotes.slice();
  if (e.cuadra) {                      // parte el último lote en dos mitades
    const ult = lotes[lotes.length - 1], mitad = Math.floor(ult / 2);
    lotes[lotes.length - 1] = ult - mitad; lotes.push(mitad);
  } else {                             // lo que falta para completar la masa
    lotes.push(Math.max(0, opgR2(g.masaMezclarG - e.suma)));
  }
  st.lotes = lotes.map(String);
  _hjpCambio(rc);
}

function hjpLoteQuitar(rc, i) {
  if (_hjpBloq(rc)) return;
  const g = _hjpGrupo(rc); if (!g) return;
  const st = _hjpSt(rc), e = hjpEstado(g);
  if (e.lotes.length < 2) return;
  const lotes = e.lotes.slice(); lotes.splice(i, 1);
  st.lotes = lotes.map(String);
  _hjpCambio(rc);
}

function hjpDividir(rc) {
  if (_hjpBloq(rc)) return;
  const g = _hjpGrupo(rc); if (!g) return;
  const n = parseInt((document.getElementById('hjp-n-' + rc) || {}).value, 10);
  if (!(n >= 1 && n <= 20)) { pmToast('Escribe cuántos lotes parejos (de 1 a 20)', 'err'); return; }
  const base = Math.floor(g.masaMezclarG / n);
  const lotes = Array.from({ length: n }, () => base);
  lotes[n - 1] = Math.round(g.masaMezclarG - base * (n - 1));   // el último lleva el resto
  _hjpSt(rc).lotes = lotes.map(String);
  _hjpCambio(rc);
}

function hjpRelSet(rc) {
  if (_hjpBloq(rc)) return;
  const g = _hjpGrupo(rc); if (!g) return;
  const e = hjpEstado(g), st = _hjpSt(rc);
  const v = k => parseFloat((document.getElementById('hjp-r' + k + '-' + rc) || {}).value);
  const a = v('a'), b = v('b'), c = v('c');
  if (!(a > 0 && b > 0 && c > 0)) { pmToast('La relación necesita tres números mayores que cero', 'err'); hjpPintarRes(); return; }
  const f = e.relForm;
  const igual = f && Math.abs(a - f.a) < 0.005 && Math.abs(b - f.b) < 0.005 && Math.abs(c - f.c) < 0.005;
  st.rel = igual ? null : { a, b, c };
  _hjpCambio(rc);
}

function hjpRelReset(rc) {
  if (_hjpBloq(rc)) return; _hjpSt(rc).rel = null; _hjpCambio(rc); }

function hjpVistoBueno(rc) {
  if (_hjpBloq(rc)) return;
  const g = _hjpGrupo(rc); if (!g) return;
  const e = hjpEstado(g);
  if (!e.cuadra) { pmToast('Los lotes tienen que sumar la masa a mezclar', 'err'); return; }
  const max = hjpHarinaMax();
  const pasan = e.lotes.map((x, i) => ({ i: i + 1, h: hjpLoteInfo(g, x, e.rel).harinaG })).filter(l => l.h > max);
  if (pasan.length && !confirm('El lote ' + pasan.map(l => l.i + ' (' + opgF(l.h) + ' g de harina)').join(', ') +
    ' pasa del máximo de ' + opgF(max) + ' g de harina de tu batidora. ¿Dar el visto bueno de todas formas?')) return;
  _hjpSt(rc).lotes = e.lotes.map(String);   // lo aprobado queda fijo aunque cambie el reparto automático
  _hjpSt(rc).ok = g.masaMezclarG;
  _hjpGuardar();
  hjpPintarRes();
  pmToast('Visto bueno dado ✓ — lotes explotados');
}

function hjpQuitarVB(rc) { if (_hjpBloq(rc)) return; _hjpCambio(rc); }

// Al entrar a la pantalla: se ve la LISTA de hojas emitidas (nunca una hoja llena por sorpresa).
async function hjpInit() {
  _hjpEstilo();
  if (typeof pppAsegurarPrecios === 'function') await pppAsegurarPrecios();   // precios STD del trimestre para el costo que congela la OP
  try { localStorage.removeItem(HJP_LS); } catch (e) { /* nada */ }
  _hjpCat = null;   // el catálogo se rearma cada vez que se abre (por si cambió el maestro o las recetas)
  if (_hjpNube.timer) { clearTimeout(_hjpNube.timer); _hjpNube.timer = null; await _hjpSubir(); }   // no perder lo último que se tecleó
  const entraSim = _hjpSimPend; _hjpSimPend = false;
  _hjpSim = entraSim ? { nombre: '' } : null;
  _hjpVista = 'lista';
  _hjpPintarTitulo();
  _hjpNube.id = null; _hjpNube.rev = null; _hjpNube.numero = null;
  if (entraSim) {   // simulación en memoria: retoma la que había o abre una en blanco
    _hjpSimCargar(_hjpSimMem);
    await _hjpEntrarHoja();
    return;
  }
  if (_hjpAbrirPendiente) {   // viene de «Pedidos por producir»: se abre directo la hoja recién emitida
    const h = _hjpAbrirPendiente; _hjpAbrirPendiente = null;
    _hjpAplicarFila(h);
    await _hjpEntrarHoja();
    return;
  }
  await hjpPintarIndice();
}

function _hjpResumenHoja(r) {
  const filas = (Array.isArray(r.filas) ? r.filas : []).filter(f => f && f.key);
  const items = _exItems();
  const cods = [...new Set(filas.map(f => { const it = items.find(x => x.key === f.key); return it ? it.cod : null; }).filter(Boolean))];
  const lotes = (r.lotes && typeof r.lotes === 'object') ? r.lotes : {};
  const ops = Object.keys(lotes).reduce((a, k) => a + ((lotes[k] && lotes[k].ops) ? lotes[k].ops.length : 0), 0);
  return { nPanes: filas.length, cods, ops, cocina: _hjpEsCocina(filas) };
}

let _hjpIdx = [];                                   // hojas traídas de la base (se filtran en pantalla)

async function hjpPintarIndice() {
  const el = document.getElementById('hjp-lista');
  const res = document.getElementById('hjp-res');
  if (!el) return;
  if (res) res.innerHTML = '';
  _hjpVista = 'lista';
  _hjpPintarTitulo();
  if (!pmfEstado('hjp').estado) pmfEstado('hjp').estado = 'activa';   // por defecto: solo las vigentes
  if (!pmDB.disponible() || !_hjpNube.ok) {
    el.innerHTML = '<div class="hjp-mu">Hace falta conexión con Supabase para ver y emitir hojas del panadero.</div>';
    return;
  }
  el.innerHTML = '<div class="hjp-mu">Cargando hojas emitidas…</div>';
  try { _hjpIdx = await pmDB.get(HJP_TABLA, {}) || []; }
  catch (e) { _hjpErrTabla(e); el.innerHTML = '<div class="hjp-mal">No pude cargar las hojas: ' + pmEsc(e.message) + '</div>'; return; }
  if (_hjpVista !== 'lista') return;   // mientras cargaba, abrió una hoja
  _hjpIdx.sort((a, b) => String(b.numero || '').localeCompare(String(a.numero || '')) || String(b.created_at || '').localeCompare(String(a.created_at || '')));
  el.innerHTML = `
    <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between;margin-bottom:10px">
      <div><div style="font-weight:700">Hojas del panadero emitidas</div>
        <div class="hjp-mu">Toca una para abrirla aquí mismo. Cada hoja tiene su número y no se mezcla con las demás. Una hoja anulada conserva su número.</div></div>
      <button class="btn btn-gold btn-sm" onclick="hjpNuevaHoja()">➕ Emitir nueva hoja</button>
    </div>
    ${pmfHTML('hjp', { onChange: '_hjpRenderIndice', estados: [['activa', 'Vigentes'], ['anulada', 'Anuladas'], ['todas', 'Todas']], txt: 'HP-0003 o P055', conservarEstado: true })}
    <div id="hjp-idx-tabla"></div>`;
  _hjpRenderIndice();
}

function _hjpRenderIndice() {
  const el = document.getElementById('hjp-idx-tabla');
  if (!el) return;
  const lst = _hjpIdx.filter(r => {
    const est = r.estado === 'anulada' ? 'anulada' : 'activa';
    if (!pmfPasaEstado('hjp', est)) return false;
    if (!pmfPasaFecha('hjp', r.fecha)) return false;   // Mes trae todo el mes; Desde/Hasta afinan dentro de él
    const x = _hjpResumenHoja(r);
    return pmfPasaTexto('hjp', r.numero, x.cods.join(' '));
  });
  const filas = lst.map(r => {
    const x = _hjpResumenHoja(r), anul = r.estado === 'anulada';
    const estado = anul ? '<span class="hjp-mal">ANULADA</span>' + (r.anulada_motivo ? ' <span class="hjp-mu">· ' + pmEsc(r.anulada_motivo) + '</span>' : '')
      : !x.nPanes ? '<span class="hjp-mu">En blanco</span>' : x.ops ? '<span class="hjp-ok">✅ ' + x.ops + ' OP emitida' + (x.ops > 1 ? 's' : '') + '</span>' : 'En preparación';
    const id = pmEsc(r.id);
    return `<tr ${anul ? 'style="opacity:.6"' : `style="cursor:pointer" onclick="hjpAbrirHoja('${id}')"`}>
      <td><b ${anul ? 'style="text-decoration:line-through"' : ''}>${pmEsc(r.numero || '—')}</b>${x.cocina ? ' <span class="hjp-mu">🍽️ Cocinero</span>' : ''}</td><td>${pmEsc(opgFechaTxt(r.fecha))}</td>
      <td>${x.nPanes ? x.nPanes + (x.cocina ? ' plato' + (x.nPanes > 1 ? 's' : '') : ' pan' + (x.nPanes > 1 ? 'es' : '')) + ' · <span class="hjp-mu">' + pmEsc(x.cods.join(', ')) + '</span>' : '—'}</td>
      <td>${estado}</td>
      <td style="text-align:right;white-space:nowrap">${anul ? '' : `<button class="btn btn-out btn-sm" onclick="event.stopPropagation();hjpAbrirHoja('${id}')">Abrir</button> <button class="btn btn-out btn-sm" onclick="event.stopPropagation();hjpAnular('${id}')">Anular</button>`}</td></tr>`;
  }).join('');
  el.innerHTML = lst.length
    ? `<div class="hjp-mu" style="margin-bottom:4px">${lst.length} hoja${lst.length > 1 ? 's' : ''} · ${pmfDescripcion('hjp')}</div><table class="hjp-t" style="font-size:13px"><thead><tr><th>Hoja N.º</th><th>Fecha</th><th>Panes</th><th>Estado</th><th></th></tr></thead><tbody>${filas}</tbody></table>`
    : '<div class="hjp-mu">' + (_hjpIdx.length ? 'Ninguna hoja coincide con los filtros.' : 'Todavía no hay hojas emitidas. Usa «Emitir nueva hoja».') + '</div>';
}

// Anular = marcar la hoja como anulada (el número se conserva, no se borra nada). Si tiene OP vigentes, primero se anulan esas OP.
async function hjpAnular(id) {
  const r = _hjpIdx.find(x => x.id === id);
  if (!r || r.estado === 'anulada') return;
  const lotes = (r.lotes && typeof r.lotes === 'object') ? r.lotes : {};
  const ops = Object.keys(lotes).reduce((a, k) => a.concat((lotes[k] && lotes[k].ops) || []), []);
  const vivas = [];
  try {
    for (const o of ops) {
      const f = await pmDB.get('op_ordenes', { numero: o.numero });
      if (f && f[0] && f[0].estado !== 'anulada') vivas.push(o.numero);
    }
  } catch (e) { pmToast('No pude verificar las OP de la hoja: ' + e.message, 'err'); return; }
  if (vivas.length) { pmToast('La hoja ' + (r.numero || '') + ' tiene OP vigentes (' + vivas.join(', ') + '). Anúlalas primero en Órdenes de producción', 'err', 9000); return; }
  const motivo = prompt('Anular la hoja ' + (r.numero || '') + '. Escribe el motivo (queda registrado; el número no se reutiliza):');
  if (motivo === null) return;
  if (!motivo.trim()) { pmToast('Hace falta un motivo para anular', 'err'); return; }
  try {
    const u = await pmDB.updateWhere(HJP_TABLA, { id, rev: r.rev }, { estado: 'anulada', anulada_motivo: motivo.trim(), anulada_at: new Date().toISOString(), rev: (r.rev || 1) + 1 });
    if (!u || !u.length) { pmToast('Otro aparato cambió esa hoja: recarga la lista e intenta de nuevo', 'err'); hjpPintarIndice(); return; }
  } catch (e) { _hjpErrTabla(e); pmToast('No se pudo anular: ' + e.message, 'err', 8000); return; }
  pmToast('✓ Hoja ' + (r.numero || '') + ' anulada');
  hjpPintarIndice();
}

// Abre una hoja ya emitida (en esta misma pantalla).
async function hjpAbrirHoja(id) {
  if (_hjpOcupado) return;
  if (!(await _hjpBajar(id))) { pmToast('No pude abrir esa hoja', 'err'); return; }
  const ix = _hjpIdx.find(x => x.id === id);
  if (ix && ix.estado === 'anulada') { pmToast('Esa hoja está anulada', 'err'); return; }
  await _hjpEntrarHoja();
}
async function _hjpEntrarHoja() {
  _hjpVista = 'hoja'; _hjpPlan = null;
  _hjpPintarTitulo();
  Object.keys(_hjpSincHechas).forEach(k => delete _hjpSincHechas[k]);
  if (pmDB.disponible() && typeof _sbRecCache !== 'undefined' && !_sbRecCache) {
    try { await _sbCosteoCargar(); } catch (e) { console.warn('[hjpInit]', e.message); }
  }
  await _hjpCompletarClientes();
  hjpPintarLista();
  hjpPintarRes();
  window.scrollTo(0, 0);
}
// Crea una hoja con número nuevo en la base (en blanco, o ya con filas {key, uds, peso}). Devuelve la fila o null (con aviso).
async function _hjpCrearHoja(filas, fecha) {
  if (!pmDB.disponible() || !_hjpNube.ok) { pmToast('Hace falta conexión con Supabase para emitir la hoja', 'err'); return null; }
  let hoja = null;
  try {
    for (let intento = 0; intento < 5 && !hoja; intento++) {
      const n = await _corrSiguiente('hoja_panadero');
      if (!n) throw new Error('no se pudo sacar el número nuevo');
      const numero = 'HP-' + String(n).padStart(4, '0');
      try {
        const ins = await pmDB.insert(HJP_TABLA, { numero, fecha: fecha || pmHoy(), filas: filas || [], lotes: {}, rev: 1 });
        hoja = Array.isArray(ins) ? ins[0] : ins;
      } catch (e) { if (!/duplicate|23505|409|already exists/i.test(e.message)) throw e; /* número repetido desde otro aparato: se saca el siguiente */ }
    }
    if (!hoja || !hoja.id) throw new Error('Supabase no devolvió la hoja creada');
  } catch (e) { _hjpErrTabla(e); pmToast('No se pudo emitir la hoja: ' + e.message, 'err', 8000); return null; }
  return hoja;
}
// Emite una hoja en blanco con número nuevo y la abre.
async function hjpNuevaHoja() {
  if (_hjpOcupado) return;
  const hoja = await _hjpCrearHoja([]);
  if (!hoja) return;
  _hjpAplicarFila(hoja);
  pmToast('✓ Hoja ' + hoja.numero + ' emitida (en blanco)');
  await _hjpEntrarHoja();
}
// ── Hoja del cocinero: la que solo lleva Comida (restaurante). Es la misma hoja (número, lotes, OP), con su propio título.
function _hjpEsCocina(filas) {
  const con = (filas || []).filter(f => f && f.key);
  return con.length > 0 && con.every(f => String(f.key).startsWith('C:'));
}
const _hjpNombreHoja = () => _hjpEsCocina(_hjpFilas) ? 'Hoja del cocinero' : 'Hoja del panadero';
function _hjpPintarTitulo() {
  const tit = document.querySelector('#pg-hoja .pg-title');
  if (tit) tit.textContent = _hjpSim ? '🧪 Simular hoja del panadero' : (_hjpVista === 'hoja' && _hjpEsCocina(_hjpFilas) ? '🍽️ Hoja del cocinero' : '📋 Hoja del panadero');
}
// Desde la hoja: la comanda del cocinero (gramos, hojas, pabilo y reparto por cliente) con esos mismos pedidos ya marcados.
function hjpVerComanda() {
  const ids = [];
  _hjpFilas.forEach(f => (f.ped || []).forEach(p => { if (String(p.id).charAt(0) === 'P') ids.push(String(p.id).slice(1)); }));
  cckAbrirCon(ids);
}
// Desde «Pedidos por producir»: emite la hoja ya con los panes y unidades de los pedidos marcados y la deja abierta.
// filas: [{ key, uds, ped:[{id,num,uds}] }]  (el peso queda vacío = el del maestro; ped = pedidos de origen, para ligar las OP a los pedidos). Devuelve el número de la hoja o null.
let _hjpAbrirPendiente = null;
// comida (opcional): filas de restaurante, que salen en una hoja aparte (la del cocinero). Devuelve { panadero, cocinero } o null.
async function hjpEmitirDesdeListado(filas, comida) {
  if (_hjpOcupado) return null;
  const limpiar = l => (l || []).map(f => ({ key: String(f.key), uds: f.uds, peso: '', ped: f.ped || [] }));
  const pan = limpiar(filas), coc = limpiar(comida);
  if (!pan.length && !coc.length) { pmToast('No hay productos que pasar a la hoja', 'err'); return null; }
  const hPan = pan.length ? await _hjpCrearHoja(pan) : null;
  if (pan.length && !hPan) return null;
  const hCoc = coc.length ? await _hjpCrearHoja(coc) : null;
  const abrir = hPan || hCoc;
  if (!abrir) return null;
  _hjpAbrirPendiente = abrir;
  showTab('pg-hoja');   // hjpInit abre la hoja pendiente en vez de la lista
  return { panadero: hPan ? hPan.numero : null, cocinero: hCoc ? hCoc.numero : null };
}
async function hjpVolverLista() {
  if (_hjpNube.timer) { clearTimeout(_hjpNube.timer); _hjpNube.timer = null; await _hjpSubir(); }
  while (_hjpNube.subiendo) await new Promise(r => setTimeout(r, 100));
  await hjpInit();
}

function hjpSet(i, campo, valor) {
  const f = _hjpFilas[i];
  if (!f) return;
  f[campo] = valor;
  if (campo === 'key') {
    f.peso = '';   // al cambiar de pan, el peso vuelve al del maestro
    delete f.ped;  // y ya no es el pan de los pedidos de origen
    const p = document.getElementById('hjp-peso-' + i);
    if (p) { p.value = ''; p.placeholder = _hjpPesoDef(valor); }
    const l = document.getElementById('hjp-ped-' + i);
    if (l) l.innerHTML = hjlFilaHTML(f, i);
  }
  hjpPintarMasa(i);
  _hjpGuardar();
  _hjpResDiferido();
}

// La hoja completa (explosión de recetas) es lo pesado: mientras se escribe, se recalcula al soltar la tecla.
let _hjpResT = null;
function _hjpResDiferido() { clearTimeout(_hjpResT); _hjpResT = setTimeout(hjpPintarRes, 180); }

function hjpFechaSet(v) {
  if (Object.keys(_hjpLotes).some(_hjpTieneOPs)) {
    pmToast('Esta hoja ya tiene OP emitidas con su fecha: no se puede cambiar la fecha. Emite una hoja nueva para otro día', 'err', 6000);
    const f = document.getElementById('hjp-fecha'); if (f) f.value = _hjpFecha || pmHoy();
    return;
  }
  _hjpFecha = v || pmHoy();
  // Solo cambia la fecha de esta hoja: no trae ni pisa ninguna otra. Las OP ya emitidas conservan su fecha.
  Object.keys(_hjpSincHechas).forEach(k => delete _hjpSincHechas[k]);
  _hjpGuardar(); hjpPintarRes();
}

function hjpAgregar() {
  _hjpFilas.push(_hjpFilaNueva());
  hjpPintarLista();
  _hjpGuardar();
}

function hjpQuitar(i) {
  const q = _hjpFilas[i];
  if (q && (q.ped || []).length && !confirm('Esta fila es del pedido ' + q.ped.map(p => p.num).join(', ') +
    '. Si la quitas y la agregas de nuevo, vuelve a ligarla con «🔗 Ligar pedido». ¿Quitar?')) return;
  _hjpFilas.splice(i, 1);
  if (!_hjpFilas.length) _hjpFilas = [_hjpFilaNueva()];
  hjpPintarLista();
  _hjpGuardar();
  hjpPintarRes();
}

function hjpLimpiar() {
  if (Object.keys(_hjpLotes).some(_hjpTieneOPs) && !confirm('Ya emitiste OP desde esta hoja. Limpiar solo borra la hoja; las OP siguen en Órdenes de producción. ¿Limpiar?')) return;
  _hjpFilas = [_hjpFilaNueva()];
  _hjpLotes = {};
  hjpPintarLista();
  _hjpGuardar();
  hjpPintarRes();
}

function hjpImprimir() {
  const plan = _hjpPlan || hjpCalcular();
  if (!plan.grupos.length) { pmToast('Elegí un pan y las unidades', 'err'); return; }
  // El navegador propone el título de la ventana como nombre del archivo PDF: «Hoja de panadero Receta R-0001 10000 g»
  const nombre = (_hjpEsCocina(_hjpFilas) ? 'Hoja de cocinero ' : 'Hoja de panadero ') + plan.grupos.map(g => 'Receta ' + g.recCode + ' ' + Math.round(g.masaMezclarG) + ' g').join(' + ');
  const w = window.open('', '_blank', 'width=900,height=1000');
  if (!w) { pmToast('El navegador bloqueó la ventana de impresión', 'err'); return; }
  w.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>${pmEsc(nombre)}</title>
    <style>
      @page{size:letter;margin:1.2cm}
      body{margin:0;padding:14px;background:#fff}
      .tb{margin-bottom:12px}.tb button{font-size:12px;padding:6px 14px;cursor:pointer}
      @media print{.tb{display:none}body{padding:0}}
      ${_HJP_CSS}
      .hjp-hoja{padding:0}
    </style></head><body>
    <div class="tb"><button onclick="window.print()">🖨 Imprimir / guardar PDF</button></div>
    <div class="hjp-hoja">${_hjpHojaHTML(plan)}</div>
  </body></html>`);
  w.document.close();
  w.focus();
}

// Pasa la lista de la hoja al Generador de órdenes (una orden por pan: ahí se
// guarda el costo estándar de cada producto). No emite nada: solo precarga la
// lista y la fecha para que se revise y se pulse "Generar".
function hjpAOrdenes() {
  if (_hjpFilas.some(x => (x.ped || []).length)) {
    alert('Esta hoja viene de pedidos: emite las órdenes desde la misma hoja (visto bueno y «Emitir orden de producción»), así quedan ligadas y no se repiten.');
    return;
  }
  if (_hjpSim) { pmToast('Es una simulación: no se pasa nada a Órdenes de producción', 'err'); return; }
  const items = _exItems();
  const filas = [];
  _hjpFilas.forEach(f => {
    const it = items.find(x => x.key === f.key);
    if (it && parseFloat(f.uds) > 0) filas.push({ cod: it.cod, fecha: '', uds: f.uds, peso: f.peso });
  });
  if (!filas.length) { pmToast('Elegí al menos un pan y las unidades', 'err'); return; }
  // Esa pantalla arma cada orden desde el maestro: no conoce los lotes ni la relación del levain de esta hoja.
  // Si la hoja ya tiene visto bueno o un levain ajustado, las OP se emiten desde el panel de cada receta.
  try {
    const plan = hjpCalcular();
    const conAjuste = (plan.grupos || []).filter(g => { const e = hjpEstado(g); return e.aprobado || e.rel; });
    if (conAjuste.length) {
      pmToast('Esta hoja ya tiene lotes con visto bueno o un levain ajustado (' + conAjuste.map(g => g.recCode).join(', ') +
        '). Emite las OP desde el panel de cada receta («Emitir órdenes de producción»): así llevan los lotes y la relación del levain. Este botón las armaría desde el maestro', 'err', 12000);
      return;
    }
  } catch (e) { /* si no se pudo calcular, sigue el camino de siempre */ }
  if (Object.keys(_hjpLotes).some(_hjpTieneOPs) && !confirm('Ya emitiste OP por lote desde esta hoja; generar de nuevo duplicaría la producción. ¿Seguir de todas formas?')) return;
  const hayLista = (_opgFilas || []).some(x => String(x.cod || '').trim());
  if (hayLista && !confirm('Ya hay una lista en Órdenes de producción. ¿Reemplazarla con la de la hoja?')) return;
  _opgFilas = filas.concat([_opgFilaNueva()]);
  _opgFechaTanda = _hjpFecha || pmHoy();
  showTab('pg-opgen');
  pmToast('Lista pasada a Órdenes de producción ✓');
}

// ═══════════════════════════════════════════════════════════
// IMPRESIONES SUELTAS PARA EL PISO DE PRODUCCIÓN (sencillas, solo reporte)
//   · Solicitud a bodega: cada material una sola vez, con casilla para marcar lo entregado.
//   · Tarjeta de lote: una por lote — hoja, fecha, cantidad, fórmula, referencia, lote x de x y lo que se agrega a la batidora.
// Son solo presentación: usan el mismo cálculo de la hoja y no cambian nada.
// ═══════════════════════════════════════════════════════════
const _HJP_CSS_PISO = `
.pz-tj{page-break-after:always;break-after:page;padding:4px 0}
.pz-tj:last-child{page-break-after:auto;break-after:auto}
.pz-hd{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:3px solid #000;padding-bottom:6px;margin-bottom:10px}
.pz-hd .a{font-size:22px;font-weight:800}.pz-hd .t{font-size:13px;font-weight:700;letter-spacing:.08em;text-align:right}
.pz-g{display:grid;grid-template-columns:1fr 1fr;gap:6px 14px;margin-bottom:12px}
.pz-g div{border:1.5px solid #000;padding:5px 8px}.pz-g small{display:block;font-size:10px;letter-spacing:.06em;text-transform:uppercase;color:#333}
.pz-g b{font-size:19px}.pz-g .gr{grid-column:1/3}
.pz-t{width:100%;border-collapse:collapse;font-size:17px}
.pz-t th{font-size:11px;text-align:left;border-bottom:2px solid #000;padding:4px 6px;text-transform:uppercase}
.pz-t td{padding:8px 6px;border-bottom:1px solid #999}
.pz-t .n{text-align:right;font-weight:800;font-variant-numeric:tabular-nums}.pz-t .ck{width:46px;text-align:center}
.pz-t .ck:after{content:'';display:inline-block;width:20px;height:20px;border:2px solid #000}
.pz-t th.ck:after{display:none}
.pz-t tr.tot td{font-weight:800;border-top:2px solid #000;border-bottom:none}
.pz-t tr.sub td{background:#eee;font-weight:800;font-size:13px;border-bottom:2px solid #000}
.pz-nota{font-size:12px;margin:8px 0}.pz-obs{margin-top:16px;border:1.5px solid #000;height:90px;padding:4px 8px;font-size:11px}
.pz-firma{display:flex;gap:30px;margin-top:26px;font-size:12px}.pz-firma div{flex:1;border-top:1.5px solid #000;padding-top:3px}
`;
function _hjpVentanaPiso(nombre, cuerpo) {
  const w = window.open('', '_blank', 'width=900,height=1000');
  if (!w) { pmToast('El navegador bloqueó la ventana de impresión', 'err'); return; }
  w.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>${pmEsc(nombre)}</title><style>
    @page{size:letter;margin:1.2cm}body{margin:0;padding:14px;background:#fff;font-family:Arial,Helvetica,sans-serif;color:#000}
    .tb{margin-bottom:12px}.tb button{font-size:12px;padding:6px 14px;cursor:pointer}@media print{.tb{display:none}body{padding:0}}
    ${_HJP_CSS_PISO}</style></head><body><div class="tb"><button onclick="window.print()">🖨 Imprimir / guardar PDF</button></div>${cuerpo}</body></html>`);
  w.document.close(); w.focus();
}
function _hjpPlanPiso() {
  const plan = _hjpPlan || hjpCalcular();
  if (!plan.grupos.length) { pmToast('Elegí un pan y las unidades', 'err'); return null; }
  return plan;
}
const _hjpHdPiso = (titulo, fecha) => `<div class="pz-hd"><div><div class="a">PanMaestro</div><div style="font-size:11px">San Joaquín de Flores, Heredia</div></div><div class="t">${pmEsc(titulo)}<br>${pmEsc(_hjpNube.numero || '')} · ${pmEsc(fecha)}</div></div>`;

function hjpImprimirSolicitud() {
  const plan = _hjpPlanPiso(); if (!plan) return;
  const { masas, unicos, total } = hjpMaterialesHoja(plan);
  if (!masas.length) { pmToast('La hoja no tiene materiales que pedir', 'err'); return; }
  const fila = x => `<tr><td>${pmEsc(x.n)}</td><td class="n">${opgF(x.g)}</td><td class="ck"></td></tr>`;
  const fecha = opgFechaTxt(_hjpFecha || pmHoy());
  const cuerpo = `<section class="pz-tj">${_hjpHdPiso('SOLICITUD A BODEGA', fecha)}
    <div class="pz-nota">${_hjpNombreHoja()} <b>${pmEsc(_hjpNube.numero || '—')}</b> · ${pmEsc(fecha)} · Producción: ${plan.grupos.map(g => pmEsc(g.recCode + ' ' + g.recNombre)).join(' · ')}</div>
    <table class="pz-t"><thead><tr><th>Material</th><th class="n">Gramos</th><th class="ck">✓</th></tr></thead><tbody>
      ${masas.length > 1 ? unicos.map(fila).join('') : _hjpMaterialesFilas(masas[0].grupos, fila)}
      <tr class="tot"><td>Total de materiales</td><td class="n">${opgF(total)}</td><td></td></tr>
    </tbody></table>
    <div class="pz-firma"><div>Solicita (panadero)</div><div>Entrega (bodega)</div><div>Recibe</div></div></section>`;
  _hjpVentanaPiso('Solicitud a bodega ' + (_hjpNube.numero || ''), cuerpo);
}

function hjpImprimirTarjetas() {
  const plan = _hjpPlanPiso(); if (!plan) return;
  const fecha = opgFechaTxt(_hjpFecha || pmHoy());
  let tarjetas = '';
  plan.grupos.forEach(g => {
    // La masa de una receta con «fuente» se mezcla en el lote de la otra; su tarjeta sale solo si tiene algo propio que pesar (relleno, cobertura)
    if (g.fuente && !g.docs.some(d => !d.compartido && (d.tipo === 'relleno' || d.tipo === 'cobertura'))) return;
    const e = hjpEstado(g), n = e.lotes.length, rep = hjpRepartoLotes(g, e.lotes);
    e.lotes.forEach((x, i) => {
      const docs = hjpLoteInfo(g, x, e.rel).docs.filter(d => !d.compartido);
      // cada preparación por separado; el levain ya preparado entra a la batidora como una sola línea
      const grupos = hjpAgruparMateriales(docs.filter(d => d.tipo !== 'masa_madre'));
      const levains = docs.filter(d => d.tipo === 'masa_madre').map(d => ({ n: String(d.titulo || '').replace(/^[^·]*· ?/, '').trim() || 'Levain', g: opgSumG(d.lineas || []) }));
      const gLev = levains.reduce((a, l) => a + l.g, 0);
      if (levains.length && !grupos.some(x => x.nombre === 'Para la batidora')) grupos.unshift({ nombre: 'Para la batidora', mats: [], total: 0 });
      const fila = m => `<tr><td>${pmEsc(m.n)}</td><td class="n">${opgF(m.g)}</td><td class="ck"></td></tr>`;
      const filasLev = levains.map(l => `<tr><td>LEVAIN ${pmEsc(l.n)}${e.rel ? ' <small>(' + pmEsc(_hjpRelTxt(e.rel)) + ')</small>' : ''}</td><td class="n">${opgF(l.g)}</td><td class="ck"></td></tr>`).join('');
      const bloques = grupos.map(gr => {
        const bat = gr.nombre === 'Para la batidora';
        return `<div class="pz-nota" style="font-size:15px;font-weight:800">${pmEsc(bat ? 'AGREGAR A LA BATIDORA' : gr.nombre.toUpperCase())}</div>
        <table class="pz-t"><thead><tr><th>Material</th><th class="n">Gramos</th><th class="ck">✓</th></tr></thead><tbody>
          ${gr.mats.map(fila).join('')}${bat ? filasLev : ''}
          <tr class="tot"><td>Total ${pmEsc(gr.nombre.toLowerCase())}</td><td class="n">${opgF(gr.total + (bat ? gLev : 0))}</td><td></td></tr>
        </tbody></table>`;
      }).join('');
      const total = grupos.reduce((a, x) => a + x.total, 0) + gLev;
      const panes = (rep[i] || []).map(r => pmEsc(r.p.nombre) + ': ' + opgF(r.uds) + ' ud' + (r.uds === 1 ? '' : 's')).join(' · ');
      tarjetas += `<section class="pz-tj">${_hjpHdPiso('TARJETA DE LOTE', fecha)}
        <div class="pz-g">
          <div><small>Hoja N.º</small><b>${pmEsc(_hjpNube.numero || '—')}</b></div><div><small>Fecha</small><b>${pmEsc(fecha)}</b></div>
          <div class="gr"><small>Fórmula</small><b>${pmEsc(g.recCode)} · ${pmEsc(g.recNombre)}</b></div>
          <div><small>Cantidad del lote</small><b>${opgF(x)} g</b></div><div><small>Lote</small><b>${i + 1} de ${n}</b></div>
          <div class="gr"><small>Referencia</small><b>${pmEsc(_hjpNube.numero || '—')} · lote ${i + 1} de ${n} · ${pmEsc(g.recCode)}</b></div>
        </div>
        ${panes ? `<div class="pz-nota"><b>Panes de este lote:</b> ${panes}</div>` : ''}
        ${_hjpOPsTarjeta(g, i, rep).length ? `<div class="pz-nota" style="font-size:15px;border:2px solid #000;padding:5px 8px"><b>ORDEN Y LOTE DE PRODUCCIÓN</b><br>${_hjpOPsTarjeta(g, i, rep).join('<br>')}</div>` : ''}
        ${g.fuente ? `<div class="pz-nota" style="font-size:15px;font-weight:800">MASA: tomar ${opgF(g.fuente.g)} g de la mezcla de ${pmEsc(g.fuente.rec)} ${pmEsc(g.fuente.recNombre)} (no se mezcla aquí).</div>` : ''}
        ${e.aprobado ? '' : '<div class="pz-nota">(lote sin visto bueno)</div>'}${bloques}
        <div class="pz-nota" style="font-size:14px;font-weight:800;text-align:right">${g.fuente ? 'TOTAL A PESAR AQUÍ (sin la masa): ' : 'TOTAL DEL LOTE (todo): '}${opgF(total)} g</div>
        <div class="pz-obs">Observaciones</div></section>`;
    });
  });
  if (!tarjetas) { pmToast('No hay lotes que imprimir', 'err'); return; }
  _hjpVentanaPiso('Tarjetas de lote ' + (_hjpNube.numero || ''), tarjetas);
}
