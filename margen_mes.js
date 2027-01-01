// margen_mes.js — Análisis de margen de un mes: Budget (precio, costo estándar, margen) contra 4 columnas para SIMULAR
// (precio, costo, margen ₡ y margen %). Prefijo mm. SOLO LECTURA: la simulación no cambia presupuesto, maestro ni contabilidad
// (queda guardada solo en este aparato, por mes). Budget = versión aprobada del año: pres_corrida_std + pres_precio_venta.

const _mm = { ym: '', datos: null, soloMov: true, q: '', pp: 0, pc: 0, sim: {}, turno: 0 };
const _mmN = v => (v === null || v === undefined || v === '' || isNaN(Number(v))) ? null : Number(v);
const _mmF = v => v === null ? '—' : v.toLocaleString('es-CR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const _mmPc = v => v === null ? '—' : v.toLocaleString('es-CR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + ' %';
const _mmLS = () => 'pm_margen_sim_' + _mm.ym;

// Cálculo puro de una fila: Budget y simulado (lo escrito a mano manda; si no, Budget ajustado con el % general)
function mmFila(f, sim, pp, pc) {
  const marg = (p, c) => p > 0 && c !== null ? { m: p - c, pct: (p - c) / p * 100 } : { m: null, pct: null };
  const ajusta = (v, pct) => v === null || !Number(pct) ? v : Math.round(v * (1 + Number(pct) / 100) * 100) / 100;
  const s = sim || {};
  const sp = _mmN(s.p) !== null ? _mmN(s.p) : ajusta(f.precio, pp);
  const sc = _mmN(s.c) !== null ? _mmN(s.c) : ajusta(f.costo, pc);
  return { bud: marg(f.precio, f.costo), sp, sc, sim: marg(sp, sc) };
}
// Totales ponderados por las unidades vendidas en el mes (solo panes con precio y costo)
function mmTotales(filas, sims, pp, pc) {
  const t = { un: 0, vb: 0, cb: 0, vs: 0, cs: 0 };
  filas.forEach(f => {
    const r = mmFila(f, sims[f.id], pp, pc);
    if (!(f.un > 0) || r.bud.m === null || r.sim.m === null) return;
    t.un += f.un; t.vb += f.un * f.precio; t.cb += f.un * f.costo; t.vs += f.un * r.sp; t.cs += f.un * r.sc;
  });
  t.mb = t.vb - t.cb; t.ms = t.vs - t.cs;
  t.pb = t.vb > 0 ? t.mb / t.vb * 100 : null; t.ps = t.vs > 0 ? t.ms / t.vs * 100 : null;
  return t;
}

// Por defecto, el último mes cerrado; si no hay cierres, el mes anterior
async function _mmMesInicial() {
  try {
    const r = ((await pmDB.get('cont_config', {}, '*&clave=eq.cierre_hasta&limit=1')) || [])[0];
    if (r && /^\d{4}-\d{2}/.test(r.valor || '')) return r.valor.slice(0, 7);
  } catch (e) { /* ok */ }
  const [a, m] = pmHoy().split('-').map(Number);
  return m === 1 ? (a - 1) + '-12' : a + '-' + String(m - 1).padStart(2, '0');
}

async function mmInit(ym) {
  if (ym) _mm.ym = ym;
  mmRender();
  if (!_mm.ym) _mm.ym = await _mmMesInicial();
  await mmCargar();
}
async function mmSetMes(v) { if (/^\d{4}-\d{2}$/.test(v || '')) { _mm.ym = v; await mmCargar(); } }

async function mmCargar() {
  const turno = ++_mm.turno, ym = _mm.ym;
  _mm.datos = null; mmRender();
  const d = { filas: [], cats: [], rel: [], rev: null, deLista: 0, error: '' };
  try {
    const [a, m] = ym.split('-').map(Number);
    const fin = ym + '-' + String(new Date(a, m, 0).getDate()).padStart(2, '0');
    const [prods, cats, rel, revs, precios, peds] = await Promise.all([
      pmDB.get('productos_terminados', {}, '*&limit=3000'), pmDB.get('categorias', { activo: true }), pmDB.get('producto_categoria'),
      pmDB.get('pres_revision', {}, `*&anio=eq.${a}&anulada=eq.false&estado=eq.aprobada&order=version.desc&limit=1`),
      pmDB.get('pres_precio_venta', {}, `*&mes=eq.${ym}-01&limit=5000`),
      pmDB.get('pedidos', {}, `id,status,anulado&fecha_entrega=gte.${ym}-01&fecha_entrega=lte.${fin}&anulado=eq.false&limit=5000`)]);
    d.rev = (revs || [])[0] || null; d.cats = cats || []; d.rel = rel || [];
    const std = {};
    if (d.rev) {
      const cor = ((await pmDB.get('pres_corrida', {}, `*&revision_id=eq.${d.rev.id}&limit=1`)) || [])[0];
      if (cor) ((await pmDB.get('pres_corrida_std', {}, `*&corrida_id=eq.${cor.id}&limit=2000`)) || []).forEach(s => { std[s.producto_id] = s; });
    }
    const vendidos = (peds || []).filter(p => typeof pvEmiteFactura !== 'function' || pvEmiteFactura(p.status)).map(p => p.id);
    const un = {};
    for (let i = 0; i < vendidos.length; i += 80) {
      ((await pmDB.get('pedido_lineas', {}, `producto_id,cantidad&pedido_id=in.(${vendidos.slice(i, i + 80).join(',')})&limit=5000`)) || [])
        .forEach(l => { un[l.producto_id] = (un[l.producto_id] || 0) + (Number(l.cantidad) || 0); });
    }
    const pm = {}; (precios || []).forEach(x => { if (Number(x.precio) > 0) pm[x.producto_id] = Number(x.precio); });
    d.filas = (prods || []).filter(p => (p.activo !== false && (p.tipo === 'pan' || p.tipo === 'galleta')) || un[p.id] > 0).map(p => ({
      id: p.id, codigo: p.codigo, nombre: pmNombreProd(p.nombre, p.peso_g), un: un[p.id] || 0,
      precio: pm[p.id] || _mmN(p.precio_full), deLista: !pm[p.id], costo: std[p.id] ? _mmN(std[p.id].total) : null }));
  } catch (e) { d.error = 'No se pudo cargar: ' + e.message; }
  if (turno !== _mm.turno) return;
  try { _mm.sim = JSON.parse(localStorage.getItem(_mmLS()) || '{}') || {}; } catch (e) { _mm.sim = {}; }
  _mm.datos = d; mmRender();
}

function _mmGuardar() { try { localStorage.setItem(_mmLS(), JSON.stringify(_mm.sim)); } catch (e) { /* ok */ } }
function _mmVisibles() {
  const q = _mm.q.trim().toLowerCase();
  return _mm.datos.filas.filter(f => (!_mm.soloMov || f.un > 0) && (!q || (f.codigo + ' ' + f.nombre).toLowerCase().includes(q)));
}
// Escribir en una celda actualiza solo su fila y los totales (no se pierde el cursor)
function mmEditar(id, campo, v) {
  const s = _mm.sim[id] = _mm.sim[id] || {};
  if (String(v).trim() === '') delete s[campo]; else s[campo] = Number(String(v).replace(',', '.'));
  _mmGuardar();
  const f = _mm.datos.filas.find(x => x.id === id), r = mmFila(f, s, _mm.pp, _mm.pc);
  const m = document.getElementById('mm-m-' + id), p = document.getElementById('mm-p-' + id);
  if (m) m.innerHTML = _mmF(r.sim.m);
  if (p) p.innerHTML = _mmPc(r.sim.pct);
  const t = document.getElementById('mm-totales'); if (t) t.innerHTML = _mmTotalesHtml();
}
function mmPct(campo, v) { _mm[campo] = Number(String(v).replace(',', '.')) || 0; mmRender(); }
function mmLimpiar() { _mm.sim = {}; _mm.pp = 0; _mm.pc = 0; _mmGuardar(); mmRender(); }
function mmSoloMov(v) { _mm.soloMov = !!v; mmRender(); }
function mmBuscar(v) { _mm.q = v; const t = document.getElementById('mm-tabla'); if (t) t.innerHTML = _mmTablaHtml(); }
function mmOrden(v) { pmOrdenSet('mm', v); mmRender(); }

function _mmTotalesHtml() {
  const t = mmTotales(_mmVisibles(), _mm.sim, _mm.pp, _mm.pc), dif = t.ms - t.mb;
  const st = (a, b, c) => `<div class="stat"><div class="stat-lbl">${a}</div><div class="stat-val" style="font-size:16px">${b}</div><div class="stat-sub">${c}</div></div>`;
  return st('Margen Budget del mes', '₡' + _mmF(t.mb), _mmPc(t.pb) + ' sobre ₡' + _mmF(t.vb)) +
    st('Margen simulado', '₡' + _mmF(t.ms), _mmPc(t.ps) + ' sobre ₡' + _mmF(t.vs)) +
    st('Diferencia', (dif < 0 ? '−' : '+') + '₡' + _mmF(Math.abs(dif)), 'con ' + t.un.toLocaleString('es-CR') + ' unidades vendidas');
}

function _mmTablaHtml() {
  const d = _mm.datos, vis = _mmVisibles();
  if (!vis.length) return '<div class="ph">No hay productos para mostrar' + (_mm.soloMov ? ' (quita «Solo con movimiento» para ver todos)' : '') + '.</div>';
  const TH = 'padding:5px 6px;text-align:right;font-size:11px;border-bottom:1px solid var(--bdr)';
  const TD = 'padding:4px 6px;text-align:right;font-size:12px;border-bottom:1px solid var(--bdr);white-space:nowrap';
  const L = 'text-align:left;white-space:normal;min-width:130px;position:sticky;left:0;background:var(--card,#fff)';
  const S = 'background:rgba(184,134,11,.10)';
  const inp = (f, c, v) => `<input type="number" step="0.01" min="0" inputmode="decimal" style="width:82px;text-align:right;font-size:12px;padding:3px 4px" value="${v === null ? '' : Math.round(v * 100) / 100}" oninput="mmEditar('${f.id}','${c}',this.value)">`;
  let h = `<div style="overflow-x:auto"><table style="border-collapse:collapse;width:100%"><thead>
    <tr><th style="${TH};${L}" rowspan="2">Producto</th><th style="${TH}" rowspan="2">Vendidas</th><th style="${TH};text-align:center" colspan="3">BUDGET</th><th style="${TH};${S};text-align:center" colspan="4">SIMULACIÓN</th></tr>
    <tr><th style="${TH}">Precio</th><th style="${TH}">Costo std</th><th style="${TH}">Margen</th><th style="${TH};${S}">Precio</th><th style="${TH};${S}">Costo</th><th style="${TH};${S}">Margen ₡</th><th style="${TH};${S}">Margen %</th></tr></thead><tbody>`;
  const grupos = ppvAgrupar(vis, d.cats, d.rel, pmOrdenGet('mm', 'codigo'), '');
  grupos.forEach(g => {
    h += `<tr><td colspan="9" style="padding:10px 6px 3px;font-size:11px;font-weight:700;color:var(--gold,#b8860b);text-transform:uppercase">${pmEsc(g.cat.nombre)}</td></tr>`;
    g.filas.forEach(f => {
      const r = mmFila(f, _mm.sim[f.id], _mm.pp, _mm.pc);
      h += `<tr><td style="${TD};${L}">${pmEsc(f.codigo)} · ${pmEsc(f.nombre)}</td><td style="${TD}">${f.un || '—'}</td>` +
        `<td style="${TD}">${_mmF(f.precio)}${f.deLista ? '<span title="Precio de lista: no hay precio de ese mes en la matriz">*</span>' : ''}</td><td style="${TD}">${_mmF(f.costo)}</td>` +
        `<td style="${TD}">${_mmF(r.bud.m)}<div style="font-size:10px;color:var(--cream2)">${_mmPc(r.bud.pct)}</div></td>` +
        `<td style="${TD};${S}">${inp(f, 'p', r.sp)}</td><td style="${TD};${S}">${inp(f, 'c', r.sc)}</td>` +
        `<td style="${TD};${S};font-weight:700" id="mm-m-${f.id}">${_mmF(r.sim.m)}</td><td style="${TD};${S};font-weight:700" id="mm-p-${f.id}">${_mmPc(r.sim.pct)}</td></tr>`;
    });
  });
  return h + '</tbody></table></div>';
}

function mmRender() {
  const el = document.getElementById('mm-main'); if (!el) return;
  const d = _mm.datos;
  const bar = `<div class="card noprint"><div class="row" style="align-items:flex-end">
    <div class="col"><label>Mes</label><input type="month" value="${_mm.ym}" onchange="mmSetMes(this.value)"></div>
    <div class="col"><label>Simular: precios ± %</label><input type="number" step="0.5" value="${_mm.pp || ''}" placeholder="0" onchange="mmPct('pp',this.value)"></div>
    <div class="col"><label>Simular: costos ± %</label><input type="number" step="0.5" value="${_mm.pc || ''}" placeholder="0" onchange="mmPct('pc',this.value)"></div>
    <div class="col">${pmOrdenSelHTML('mm', 'codigo', 'mmOrden')}</div>
    <div class="col"><label>Buscar</label><input type="text" value="${pmEsc(_mm.q)}" placeholder="código o nombre" oninput="mmBuscar(this.value)"></div></div>
    <div class="row" style="align-items:center;margin-top:8px"><label style="display:flex;gap:6px;align-items:center;font-size:12px"><input type="checkbox" ${_mm.soloMov ? 'checked' : ''} onchange="mmSoloMov(this.checked)"> Solo con movimiento en el mes</label>
    <button class="btn btn-out btn-sm" onclick="mmLimpiar()">↺ Volver al Budget</button><button class="btn btn-out btn-sm" onclick="window.print()">🖨 Imprimir</button></div></div>`;
  if (!d) { el.innerHTML = bar + '<div class="ph">Cargando…</div>'; return; }
  if (d.error) { el.innerHTML = bar + `<div class="card" style="color:#B91C1C">${pmEsc(d.error)}</div>`; return; }
  const fuente = d.rev ? `Budget ${_mm.ym.slice(0, 4)} aprobado (versión ${d.rev.version}) · ${_mm.ym}` : `No hay presupuesto ${_mm.ym.slice(0, 4)} aprobado`;
  el.innerHTML = bar + `<div class="stats" id="mm-totales">${_mmTotalesHtml()}</div>
    <div class="card"><div style="font-size:12px;margin-bottom:6px"><b>${pmEsc(fuente)}</b><br><span style="color:var(--cream2)">Precios sin IVA. * = precio de lista. La simulación no cambia nada del presupuesto; queda solo en este aparato.</span></div>
    <div id="mm-tabla">${_mmTablaHtml()}</div></div>`;
}
