// presupuesto_variaciones.js — Costos · Variaciones de costo · Compras contra el precio estándar (prefijo pcv)
//
// Compara lo que se PAGÓ en cada compra (módulo de inventario: documentos tipo «compra», no anulados) contra el precio
// ESTÁNDAR de la materia prima del trimestre (pantalla «Precios por trimestre»; si no hay, el del trimestre anterior y,
// si tampoco, el del maestro de ingredientes). Variación de precio = real − estándar sobre los gramos comprados:
//   · positiva (rojo)  = se pagó más que el estándar (en contra)
//   · negativa (verde) = se pagó menos que el estándar (a favor)
// Depende de presupuesto_parametros.js (pppCargarPrecios, pppCpgMes, _PPP_INP) y del inventario (inv_docs, inv_lineas).
// Funciones puras arriba (se prueban sin pantalla); pantalla abajo.

// ── Puras ───────────────────────────────────────────────────

// docs: inv_docs (tipo compra); lineas: inv_lineas; ings: Map id → { nombre, cpg }; precio(nombre, ym, cpgMaestro) → { cpg, origen }
// desde/hasta: 'AAAA-MM-DD' (opcionales). Devuelve { filas, porIng, tot }
function pcvCalcular(docs, lineas, ings, precio, desde, hasta) {
  const docPor = new Map();
  (docs || []).forEach(d => {
    if (d.tipo !== 'compra' || d.anulado) return;
    const f = String(d.fecha).slice(0, 10);
    if (desde && f < desde) return;
    if (hasta && f > hasta) return;
    docPor.set(d.id, d);
  });
  const filas = [];
  (lineas || []).forEach(l => {
    const d = docPor.get(l.doc_id);
    if (!d || l.item_tipo !== 'ingrediente') return;
    const ing = ings.get(l.item_id) || { nombre: '(ingrediente eliminado)', cpg: 0 };
    const g = Number(l.cantidad_g) || 0;
    const real = Number(l.costo_real_total) || 0;
    const ym = String(d.fecha).slice(0, 7);
    const p = precio(ing.nombre, ym, ing.cpg) || { cpg: 0, origen: 'maestro' };
    const cpgStd = Number(p.cpg) || 0;
    const std = g * cpgStd;
    const tieneStd = cpgStd > 0 && g > 0;
    filas.push({
      fecha: String(d.fecha).slice(0, 10), numero: d.numero, proveedor: d.proveedor || '', factura: d.factura || '',
      nombre: ing.nombre, g, real, cpgReal: g > 0 ? real / g : 0, cpgStd, std: tieneStd ? std : null, origen: p.origen,
      varia: tieneStd ? real - std : null, pct: tieneStd ? (real - std) / std * 100 : null
    });
  });
  const por = new Map();
  filas.forEach(f => {
    const e = por.get(f.nombre) || { nombre: f.nombre, g: 0, real: 0, std: 0, varia: 0, sinStd: 0 };
    e.g += f.g; e.real += f.real;
    if (f.std === null) e.sinStd += f.real; else { e.std += f.std; e.varia += f.varia; }
    por.set(f.nombre, e);
  });
  const porIng = Array.from(por.values()).map(e => Object.assign(e, { pct: e.std > 0 ? e.varia / e.std * 100 : null }));
  const tot = porIng.reduce((a, e) => ({ g: a.g + e.g, real: a.real + e.real, std: a.std + e.std, varia: a.varia + e.varia, sinStd: a.sinStd + e.sinStd }),
    { g: 0, real: 0, std: 0, varia: 0, sinStd: 0 });
  tot.pct = tot.std > 0 ? tot.varia / tot.std * 100 : null;
  return { filas, porIng, tot };
}

function pcvOrdenar(filas, orden) {
  const c = (a, b) => String(a).localeCompare(String(b), 'es');
  const f = filas.slice();
  if (orden === 'nombre') f.sort((a, b) => c(a.nombre, b.nombre) || c(a.fecha, b.fecha));
  else if (orden === 'varia') f.sort((a, b) => Math.abs(b.varia || 0) - Math.abs(a.varia || 0) || c(a.nombre, b.nombre));
  else f.sort((a, b) => c(a.fecha, b.fecha) || c(a.numero, b.numero) || c(a.nombre, b.nombre));
  return f;
}

// ── Pantalla ────────────────────────────────────────────────
let _pcvUI = { desde: '', hasta: '', orden: 'fecha', datos: null, cargando: false };

function _pcvRango() {
  if (!_pcvUI.desde) { const h = pmHoy(); _pcvUI.desde = h.slice(0, 7) + '-01'; _pcvUI.hasta = h; }
}

async function pcvCargar() {
  if (_pcvUI.cargando) return;
  _pcvUI.cargando = true;
  try {
    const [docs, lineas, ings] = await Promise.all([
      pmDB.get('inv_docs', {}, '*&tipo=eq.compra&order=fecha.desc&limit=5000'),
      pmDB.get('inv_lineas', {}, '*&item_tipo=eq.ingrediente&limit=20000'),
      pmDB.get('ingredientes', {}, 'id,nombre,precio_ref,qty_base&limit=5000')
    ]);
    const mapa = new Map();
    (ings || []).forEach(i => mapa.set(i.id, { nombre: i.nombre, cpg: i.precio_ref && i.qty_base ? Number(i.precio_ref) / Number(i.qty_base) : 0 }));
    _pcvUI.datos = { docs: docs || [], lineas: lineas || [], ings: mapa, error: '' };
  } catch (e) {
    _pcvUI.datos = { docs: [], lineas: [], ings: new Map(), error: e.message || String(e) };
  }
  _pcvUI.cargando = false;
  pcvRender();
}

function pcvSet(k, v) { _pcvUI[k] = v; pcvRender(); }

async function pcvInit() {
  _pcvUI.datos = null;
  pcvRender();
  try { await pppCargarPrecios(); } catch (e) { console.warn('[pcv] precios', e.message); }
  await pcvCargar();
}

function pcvRender() {
  const el = document.getElementById('pcv-cont');
  if (el) el.innerHTML = _pcvHtml();
}

function _pcvG(v) { return Number(v).toLocaleString('es-CR', { maximumFractionDigits: 0 }) + ' g'; }
function _pcvC(v) { return v === null || v === undefined ? '—' : '₡' + Math.round(v).toLocaleString('es-CR'); }
function _pcvCg(v) { return v > 0 ? '₡' + Number(v).toLocaleString('es-CR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—'; }

function _pcvHtml() {
  _pcvRango();
  if (!_pcvUI.datos) { return '<div class="card" style="color:var(--cream2)">Cargando compras…</div>'; }
  const D = _pcvUI.datos;
  if (D.error) return `<div class="card" style="border-color:var(--amber,#B45309)"><div style="font-weight:600">No se pudieron leer las compras</div><div style="font-size:12px;margin-top:4px">${pmEsc(D.error)}</div></div>`;
  const precio = (n, ym, cpg) => typeof pppCpgMes === 'function' ? pppCpgMes(n, ym, cpg) : { cpg, origen: 'maestro' };
  const R = pcvCalcular(D.docs, D.lineas, D.ings, precio, _pcvUI.desde, _pcvUI.hasta);
  const CEL = 'padding:4px 6px;border-bottom:1px solid #E2E8F0;font-size:12px';
  const MONO = ";text-align:right;font-family:'DM Mono',monospace;white-space:nowrap";
  const HEAD = 'font-size:10px;letter-spacing:.6px;text-transform:uppercase;color:var(--cream2)';
  const col = v => v === null || v === undefined || Math.abs(v) < 0.5 ? '' : v > 0 ? ';color:#B91C1C' : ';color:#15803D';
  const pct = v => v === null || v === undefined ? '—' : (v > 0 ? '+' : '') + v.toFixed(1) + ' %';
  const origen = o => o === 'trimestre' ? 'trimestre' : o === 'anterior' ? 'trim. anterior' : 'maestro';
  const filas = pcvOrdenar(R.filas, _pcvUI.orden);
  const ord = (v, t) => `<option value="${v}" ${_pcvUI.orden === v ? 'selected' : ''}>${t}</option>`;
  const resumen = R.porIng.slice().sort((a, b) => String(a.nombre).localeCompare(String(b.nombre), 'es')).map(e => `<tr>
      <td style="${CEL}">${pmEsc(e.nombre)}</td><td style="${CEL}${MONO}">${_pcvG(e.g)}</td><td style="${CEL}${MONO}">${_pcvC(e.real)}</td>
      <td style="${CEL}${MONO}">${e.std > 0 ? _pcvC(e.std) : '—'}</td><td style="${CEL}${MONO};font-weight:700${col(e.varia)}">${e.std > 0 ? _pcvC(e.varia) : '—'}</td>
      <td style="${CEL}${MONO}${col(e.varia)}">${pct(e.pct)}</td></tr>`).join('');
  const detalle = filas.map(f => `<tr>
      <td style="${CEL};white-space:nowrap">${pmEsc(f.fecha)}</td><td style="${CEL};white-space:nowrap">${pmEsc(f.numero || '')}</td>
      <td style="${CEL}">${pmEsc(f.proveedor)}${f.factura ? ' · fact. ' + pmEsc(f.factura) : ''}</td><td style="${CEL}">${pmEsc(f.nombre)}</td>
      <td style="${CEL}${MONO}">${_pcvG(f.g)}</td><td style="${CEL}${MONO}">${_pcvC(f.real)}</td><td style="${CEL}${MONO}">${_pcvCg(f.cpgReal)}</td>
      <td style="${CEL}${MONO}" title="Estándar tomado de: ${origen(f.origen)}">${_pcvCg(f.cpgStd)}</td><td style="${CEL}${MONO}">${_pcvC(f.std)}</td>
      <td style="${CEL}${MONO};font-weight:700${col(f.varia)}">${_pcvC(f.varia)}</td><td style="${CEL}${MONO}${col(f.varia)}">${pct(f.pct)}</td></tr>`).join('');
  const th = (t, r) => `<th style="${CEL};${HEAD};text-align:${r ? 'right' : 'left'}">${t}</th>`;
  return `<div class="card">
    <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-bottom:10px">
      <label style="font-size:12px">Desde <input type="date" value="${_pcvUI.desde}" style="${_PPP_INP}" onchange="pcvSet('desde',this.value)"></label>
      <label style="font-size:12px">Hasta <input type="date" value="${_pcvUI.hasta}" style="${_PPP_INP}" onchange="pcvSet('hasta',this.value)"></label>
      <label style="font-size:12px">Ordenar <select style="${_PPP_INP}" onchange="pcvSet('orden',this.value)">${ord('fecha', 'por fecha')}${ord('nombre', 'por nombre')}${ord('varia', 'por variación')}</select></label>
      <button class="btn btn-out btn-sm" onclick="pcvInit()">↻ Actualizar</button>
    </div>
    <div style="font-size:11px;color:var(--cream2);margin-bottom:8px">Real − estándar sobre los gramos comprados. Rojo = se pagó más que el estándar; verde = se pagó menos. Compras del módulo de inventario (las anuladas no cuentan); el estándar es el precio del trimestre de la fecha de la compra.</div>
    ${R.filas.length ? `<div style="display:flex;gap:18px;flex-wrap:wrap;font-size:12px;margin-bottom:10px">
      <div><span style="color:var(--cream2)">Comprado</span><br><b>${_pcvC(R.tot.real)}</b></div>
      <div><span style="color:var(--cream2)">A precio estándar</span><br><b>${_pcvC(R.tot.std)}</b></div>
      <div><span style="color:var(--cream2)">Variación de precio</span><br><b style="${col(R.tot.varia).slice(1)}">${_pcvC(R.tot.varia)} · ${pct(R.tot.pct)}</b></div>
      ${R.tot.sinStd > 0 ? `<div><span style="color:var(--cream2)">Sin precio estándar</span><br><b style="color:#B45309">${_pcvC(R.tot.sinStd)}</b></div>` : ''}</div>
    <div style="font-weight:600;font-size:12px;margin-bottom:4px">Por materia prima</div>
    <div style="overflow-x:auto;margin-bottom:12px"><table style="border-collapse:collapse;width:100%"><thead><tr>${th('Materia prima')}${th('Comprado', 1)}${th('₡ real', 1)}${th('₡ estándar', 1)}${th('Variación ₡', 1)}${th('%', 1)}</tr></thead><tbody>${resumen}</tbody></table></div>
    <div style="font-weight:600;font-size:12px;margin-bottom:4px">Detalle por compra</div>
    <div style="overflow-x:auto"><table style="border-collapse:collapse;width:100%"><thead><tr>${th('Fecha')}${th('Documento')}${th('Proveedor')}${th('Materia prima')}${th('Gramos', 1)}${th('₡ real', 1)}${th('₡/g real', 1)}${th('₡/g estándar', 1)}${th('₡ estándar', 1)}${th('Variación ₡', 1)}${th('%', 1)}</tr></thead><tbody>${detalle}</tbody></table></div>`
      : '<div style="color:var(--cream2);font-size:13px">No hay compras en ese rango de fechas.</div>'}
  </div>`;
}
