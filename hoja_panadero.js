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
//
// NO escribe en Supabase, NO toca el objeto global G ni pmSave(), NO calcula
// costos y NO crea Órdenes de Producción. Solo guarda la lista que se está
// armando en localStorage (clave propia) para no perderla al recargar.
//
// PARA LA ORDEN DE PRODUCCIÓN (más adelante): hjpResultado() devuelve, ya
// calculado, un arreglo con un elemento por receta:
//   { recCode, recNombre, mermaPct, masaVendidaG, masaMezclarG, unidades,
//     productos: [{ cod, nombre, uds, pesoU, gramos }], docs, errores, avisos }
// donde docs son los mismos documentos que arma opgConstruir() (principal +
// subrecetas/rellenos/coberturas, con % panadero por documento).

const HJP_LS = 'pm_hjp_v1';

let _hjpFilas = [];
let _hjpFecha = '';
let _hjpEstiloOk = false;
let _hjpPlan = null;

function _hjpFilaNueva() { return { key: '', uds: '', peso: '' }; }

function _hjpGuardar() {
  try { localStorage.setItem(HJP_LS, JSON.stringify({ filas: _hjpFilas, fecha: _hjpFecha })); } catch (e) { /* sin almacenamiento */ }
}
function _hjpCargar() {
  try {
    const s = JSON.parse(localStorage.getItem(HJP_LS) || 'null');
    if (s && Array.isArray(s.filas) && s.filas.length) {
      _hjpFilas = s.filas.map(f => ({ key: String(f.key || ''), uds: f.uds === undefined ? '' : f.uds, peso: f.peso === undefined ? '' : f.peso }));
      _hjpFecha = s.fecha || '';
    }
  } catch (e) { /* datos viejos o dañados: se empieza en limpio */ }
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
  return { grupos: out, problemas };
}

// Para la Orden de Producción: el último cálculo hecho en pantalla.
function hjpResultado() { return (_hjpPlan || hjpCalcular()).grupos; }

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
.hjp-meta{display:grid;grid-template-columns:repeat(4,1fr);border:1px solid #111418;margin-bottom:6px}
.hjp-meta div{padding:5px 9px;border-right:1px solid #111418}
.hjp-meta div:last-child{border-right:none}
.hjp-meta small{display:block;font-size:10px;color:#4A5058}
.hjp-meta b{font-size:14px}
.hjp-err{border:1px solid #B3261E;color:#B3261E;padding:6px 9px;margin:8px 0;font-size:12px}
.hjp-obs{border:1px solid #111418;margin-top:14px;min-height:70px;padding:6px 9px;font-size:10px;color:#4A5058}
@media (max-width:640px){.hjp-meta{grid-template-columns:repeat(2,1fr)}.hjp-meta div:nth-child(2){border-right:none}.hjp-meta div{border-bottom:1px solid #111418}}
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
  return `<div class="hjp-doc"><div class="hjp-h3">${titulo}</div>
    <table class="hjp-t"><thead><tr><th>Ingrediente</th><th class="n">${base === 'harina' ? '% panadero' : '% del total'}</th><th class="n">Gramos</th><th class="ck">✓</th></tr></thead><tbody>
      ${filas}
      <tr class="tot"><td>Total</td><td class="n"></td><td class="n">${opgF(opgSumG(lineas))}</td><td></td></tr>
    </tbody></table></div>`;
}

function _hjpHojaHTML(plan) {
  const fecha = opgFechaTxt(_hjpFecha || pmHoy());
  const encabezado = (sub, num) => `<div class="hjp-hd"><div><div class="a">PanMaestro</div><div class="b">San Joaquín de Flores, Heredia</div></div>
      <div class="r"><div class="t">${pmEsc(sub)}</div><div class="nn">${pmEsc(num)}</div></div></div>`;

  // Página 1: qué se produce, agrupado por receta
  const filasProd = plan.grupos.map(g => {
    const prods = g.productos.map(p => `<tr><td>${pmEsc(p.cod)} · ${pmEsc(p.nombre)}</td><td class="n">${opgF(p.uds)}</td><td class="n">${opgF(p.pesoU)}</td><td class="n">${opgF(p.gramos)}</td></tr>`).join('');
    return `<tr class="sub"><td colspan="4">Receta ${pmEsc(g.recCode)} · ${pmEsc(g.recNombre)}</td></tr>${prods}
      <tr class="tot"><td>Masa de la receta (${opgF(g.unidades)} uds)</td><td class="n"></td><td class="n"></td><td class="n">${opgF(g.masaVendidaG)}</td></tr>`;
  }).join('');
  const resumen = `<section class="hjp-rec">
    ${encabezado('HOJA DEL PANADERO', fecha)}
    <div class="hjp-h3">QUÉ SE PRODUCE</div>
    <table class="hjp-t"><thead><tr><th>Pan</th><th class="n">Unidades</th><th class="n">Peso (g)</th><th class="n">Masa (g)</th></tr></thead><tbody>${filasProd}</tbody></table>
    <div class="hjp-h3">MASA A MEZCLAR POR RECETA (incluye la merma estándar)</div>
    <table class="hjp-t"><thead><tr><th>Receta</th><th class="n">Masa a vender (g)</th><th class="n">Merma</th><th class="n">Masa a mezclar</th></tr></thead><tbody>
      ${plan.grupos.map(g => `<tr><td>${pmEsc(g.recCode)} · ${pmEsc(g.recNombre)}</td><td class="n">${opgF(g.masaVendidaG)}</td><td class="n">${g.mermaPct > 0 ? opgF(g.mermaPct) + ' %' : '—'}</td><td class="n"><b>${opgF(g.masaMezclarG)} g</b> (${_hjpKg(g.masaMezclarG)})</td></tr>`).join('')}
    </tbody></table>
  </section>`;

  // Una página por receta: primer nivel y, debajo, cada subreceta con su 100 %
  const porReceta = plan.grupos.map(g => `<section class="hjp-rec">
    ${encabezado('RECETA ' + g.recCode, fecha)}
    <div class="hjp-meta">
      <div><small>Receta</small><b>${pmEsc(g.recNombre)}</b></div>
      <div><small>Masa a vender</small><b>${opgF(g.masaVendidaG)} g</b></div>
      <div><small>Merma estándar</small><b>${g.mermaPct > 0 ? opgF(g.mermaPct) + ' %' : '—'}</b></div>
      <div><small>Masa a mezclar</small><b>${opgF(g.masaMezclarG)} g · ${_hjpKg(g.masaMezclarG)}</b></div>
    </div>
    ${g.errores.length ? `<div class="hjp-err">⚠ La fórmula no cuadró, no la uses sin revisar: ${pmEsc(g.errores.join('; '))}</div>` : ''}
    ${g.docs.map(doc => _hjpDocHTML(doc, g.docs)).join('')}
    <div class="hjp-obs">Observaciones</div>
  </section>`).join('');

  return resumen + porReceta;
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
  `;
  document.head.appendChild(st);
  _hjpEstiloOk = true;
}

function _hjpOpciones(sel) {
  const items = _exItems();
  const grupo = (tipo, titulo) => {
    const lst = items.filter(i => i.tipo === tipo);
    if (!lst.length) return '';
    return `<optgroup label="${titulo}">` + lst.map(i => {
      const ok = i.recCode && _exRecPorCodigo(i.recCode);
      return `<option value="${pmEsc(i.key)}" ${i.key === sel ? 'selected' : ''} ${ok ? '' : 'disabled'}>${pmEsc(i.cod)} · ${pmEsc(i.nombre)}${ok ? '' : ' (sin receta ligada)'}</option>`;
    }).join('') + '</optgroup>';
  };
  return `<option value="">— Elegí el pan —</option>${grupo('pan', '🍞 Panes')}${grupo('galleta', '🍪 Galletas')}`;
}

function _hjpPesoDef(key) {
  const it = _exItems().find(i => i.key === key);
  const p = it ? _hjpRedondear(_exPesoDefecto(it)) : 0;
  return p > 0 ? String(p) : '';
}
function _hjpRedondear(x) { return Math.round(x * 10) / 10; }

function _hjpFilaHTML(f, i) {
  return `<div class="hjp-f" id="hjp-fila-${i}">
    <div class="c1"><label>Pan</label><select id="hjp-key-${i}" onchange="hjpSet(${i},'key',this.value)">${_hjpOpciones(f.key)}</select></div>
    <div class="c2"><label>Unidades</label><input id="hjp-uds-${i}" type="number" inputmode="decimal" min="0" step="any" value="${pmEsc(f.uds)}" oninput="hjpSet(${i},'uds',this.value)" style="text-align:right"></div>
    <div class="c3"><label>Peso (g)</label><input id="hjp-peso-${i}" type="number" inputmode="decimal" min="0" step="any" value="${pmEsc(f.peso)}" placeholder="${pmEsc(_hjpPesoDef(f.key))}" oninput="hjpSet(${i},'peso',this.value)" style="text-align:right"></div>
    <div class="c4" id="hjp-m-${i}"></div>
    <div><button class="btn btn-out btn-sm" onclick="hjpQuitar(${i})" aria-label="Quitar fila ${i + 1}" title="Quitar">×</button></div>
  </div>`;
}

function hjpPintarLista() {
  const el = document.getElementById('hjp-lista');
  if (!el) return;
  el.innerHTML = `
    <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:flex-end;justify-content:space-between">
      <div>
        <div style="font-weight:700">Qué se va a producir</div>
        <div class="hjp-mu">Elegí el pan y escribí cuántas unidades. Los panes de la misma receta se acumulan solos.</div>
      </div>
      <div><label style="font-size:11px;color:var(--cream2)">Fecha de producción</label>
        <input type="date" id="hjp-fecha" value="${pmEsc(_hjpFecha || pmHoy())}" oninput="hjpFechaSet(this.value)"></div>
    </div>
    <div id="hjp-filas">${_hjpFilas.map(_hjpFilaHTML).join('')}</div>
    <div style="display:flex;flex-wrap:wrap;gap:10px;margin-top:10px;align-items:center">
      <button class="btn btn-out btn-sm" onclick="hjpAgregar()">+ Agregar pan</button>
      <button class="btn btn-out btn-sm" onclick="hjpLimpiar()">Limpiar lista</button>
      <span style="flex:1"></span>
      <button class="btn btn-out btn-sm" onclick="hjpAOrdenes()">🧾 Generar órdenes con esta lista</button>
      <button class="btn btn-gold btn-sm" onclick="hjpImprimir()">🖨 Imprimir / guardar PDF</button>
    </div>`;
  _hjpFilas.forEach((f, i) => hjpPintarMasa(i));
}

function hjpPintarMasa(i) {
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
  if (!el) return;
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
    `<div class="hjp-hoja">${_hjpHojaHTML(plan)}</div>`;
}

async function hjpInit() {
  _hjpEstilo();
  if (!_hjpFilas.length) _hjpCargar();
  if (!_hjpFilas.length) _hjpFilas = [_hjpFilaNueva()];
  if (!_hjpFecha) _hjpFecha = pmHoy();
  if (pmDB.disponible() && typeof _sbRecCache !== 'undefined' && !_sbRecCache) {
    try { await _sbCosteoCargar(); } catch (e) { console.warn('[hjpInit]', e.message); }
  }
  hjpPintarLista();
  hjpPintarRes();
}

function hjpSet(i, campo, valor) {
  const f = _hjpFilas[i];
  if (!f) return;
  f[campo] = valor;
  if (campo === 'key') {
    f.peso = '';   // al cambiar de pan, el peso vuelve al del maestro
    const p = document.getElementById('hjp-peso-' + i);
    if (p) { p.value = ''; p.placeholder = _hjpPesoDef(valor); }
  }
  hjpPintarMasa(i);
  _hjpGuardar();
  hjpPintarRes();
}

function hjpFechaSet(v) { _hjpFecha = v || pmHoy(); _hjpGuardar(); hjpPintarRes(); }

function hjpAgregar() {
  _hjpFilas.push(_hjpFilaNueva());
  hjpPintarLista();
  _hjpGuardar();
}

function hjpQuitar(i) {
  _hjpFilas.splice(i, 1);
  if (!_hjpFilas.length) _hjpFilas = [_hjpFilaNueva()];
  hjpPintarLista();
  _hjpGuardar();
  hjpPintarRes();
}

function hjpLimpiar() {
  _hjpFilas = [_hjpFilaNueva()];
  hjpPintarLista();
  _hjpGuardar();
  hjpPintarRes();
}

function hjpImprimir() {
  const plan = _hjpPlan || hjpCalcular();
  if (!plan.grupos.length) { pmToast('Elegí un pan y las unidades', 'err'); return; }
  const w = window.open('', '_blank', 'width=900,height=1000');
  if (!w) { pmToast('El navegador bloqueó la ventana de impresión', 'err'); return; }
  w.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Hoja del panadero</title>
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
  const items = _exItems();
  const filas = [];
  _hjpFilas.forEach(f => {
    const it = items.find(x => x.key === f.key);
    if (it && parseFloat(f.uds) > 0) filas.push({ cod: it.cod, fecha: '', uds: f.uds, peso: f.peso });
  });
  if (!filas.length) { pmToast('Elegí al menos un pan y las unidades', 'err'); return; }
  const hayLista = (_opgFilas || []).some(x => String(x.cod || '').trim());
  if (hayLista && !confirm('Ya hay una lista en Órdenes de producción. ¿Reemplazarla con la de la hoja?')) return;
  _opgFilas = filas.concat([_opgFilaNueva()]);
  _opgFechaTanda = _hjpFecha || pmHoy();
  showTab('pg-opgen');
  pmToast('Lista pasada a Órdenes de producción ✓');
}
