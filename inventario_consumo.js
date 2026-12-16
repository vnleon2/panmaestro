// inventario_consumo.js — Inventario · Paso 2: consumo real de materiales de cada Orden de Producción
// Depende de inventario.js (INV_ARRANQUE), ordenes_prod.js (_opgLista, opgCargarPaquete, _opgEstilo, opgF),
// pm_db.js, pm_picker.js y comercial.js (_corrSiguiente, _corrFmt).
//
// REGLAS (Víctor, 8 dic 2026):
//  · La OP es el reflejo de lo que se aprobó en la hoja del panadero (incluida la relación del levain):
//    esas cantidades ya vienen en las líneas de la OP (cant_std_g). Lo «aprobado» es el punto de partida.
//  · Antes de cerrarla se puede ajustar a voluntad lo realmente usado (más nuez, pistacho en vez de nuez…):
//    botón ⚖️ Consumo real. Se guarda en op_lineas.cant_real_g; lo que no estaba en la receta entra como línea
//    «extra» (es_extra) y la sustitución deja el material original en 0 g.
//  · Al pasar la OP a Terminada se genera SOLO un documento de consumo (CON-…) contra la bodega de consumo:
//    cantidad = real (si no se tocó, igual a lo aprobado). Solo materiales (las líneas de subreceta no cuentan,
//    para no duplicar: sus ingredientes ya están en sus propios documentos).
//  · Si la OP se reabre, el consumo se anula (conserva su número) y al volver a cerrarla se genera uno nuevo.
//  · Una OP cerrada con fecha anterior al arranque del inventario no genera consumo.
//  · Materiales de la OP (texto) se enlazan al maestro de Ingredientes por nombre; los que no se puedan enlazar
//    se avisan y quedan anotados en el documento.

const _invcNorm = t => String(t == null ? '' : t).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim().replace(/\s+/g, ' ');
const _invcCpg = i => (i && i.qty_base > 0 && i.precio_ref > 0) ? i.precio_ref / i.qty_base : 0;

// nombre de la OP → ingrediente del maestro (exacto; si no, el único cuyo nombre empiece por ese texto)
function _invcResolver(nombre, ings, mapa) {
  const n = _invcNorm(nombre);
  if (mapa[n]) return { ing: mapa[n], aprox: false };
  const cand = ings.filter(i => _invcNorm(i.nombre).startsWith(n + ' '));
  return cand.length === 1 ? { ing: cand[0], aprox: true } : { ing: null };
}

// ── Generar el consumo al terminar ──────────────────────────
async function invConsumoOP(o) {
  const fecha = String(o.fecha_terminacion || pmHoy()).slice(0, 10);
  if (fecha < INV_ARRANQUE) { pmToast(o.numero + ': cerrada antes del arranque del inventario (' + INV_ARRANQUE + '), no genera consumo'); return; }
  const previos = await pmDB.get('inv_docs', { tipo: 'consumo', origen_ref: o.numero });
  if ((previos || []).some(d => !d.anulado)) return;                       // ya tiene su consumo
  const bods = await pmDB.get('inv_bodegas', { es_consumo: true, activo: true });
  if (!bods || !bods.length) { pmToast('No hay bodega de consumo activa: la OP quedó terminada pero sin consumo', 'err', 8000); return; }
  const [lins, ings] = await Promise.all([pmDB.get('op_lineas', { orden_id: o.id }), pmDB.get('ingredientes')]);
  const mapa = {}; (ings || []).forEach(i => { mapa[_invcNorm(i.nombre)] = i; });
  const agg = {}, sin = new Set(), aprox = [];
  (lins || []).filter(l => !l.es_sub).forEach(l => {
    const apr = Number(l.cant_std_g) || 0;
    const real = l.cant_real_g == null ? apr : Number(l.cant_real_g) || 0;
    if (!(real > 0) && !(apr > 0)) return;
    const r = _invcResolver(l.ingrediente, ings || [], mapa);
    if (!r.ing) { if (real > 0) sin.add(l.ingrediente); return; }
    if (r.aprox) aprox.push(l.ingrediente + ' → ' + r.ing.nombre);
    const a = agg[r.ing.id] = agg[r.ing.id] || { real: 0, apr: 0 };
    a.real += real; a.apr += apr;
  });
  const filas = Object.entries(agg).filter(([, a]) => a.real > 0);
  if (!filas.length) { pmToast(o.numero + ': no encontré materiales del maestro para consumir', 'err', 8000); return; }
  const n = await _corrSiguiente('inv_consumo');
  if (!n) { pmToast('No pude numerar el consumo de ' + o.numero, 'err'); return; }
  const notas = [sin.size ? 'SIN ENLAZAR con el maestro (no descontados): ' + [...sin].join(', ') : '', aprox.length ? 'Enlazados por nombre parcial: ' + aprox.join('; ') : ''].filter(Boolean).join(' · ');
  const d = await pmDB.insert('inv_docs', { numero: _corrFmt(n, 'CON-'), tipo: 'consumo', fecha, bodega_id: bods[0].id, origen_ref: o.numero, concepto: 'Consumo de ' + o.numero, notas: notas || null });
  const id = Array.isArray(d) ? d[0].id : d.id;
  await pmDB.insert('inv_lineas', filas.map(([iid, a]) => ({ doc_id: id, item_tipo: 'ingrediente', item_id: iid, cantidad_g: Math.round(a.real * 100) / 100, cant_aprobada_g: Math.round(a.apr * 100) / 100 })), false);
  pmToast(_corrFmt(n, 'CON-') + ' · consumo de ' + o.numero + ' descontado de la bodega ' + bods[0].codigo + (sin.size ? ' — ⚠️ sin enlazar: ' + [...sin].join(', ') : ''), sin.size ? 'err' : 'ok', sin.size ? 9000 : 3500);
}

// ── Reabrir: se anula el consumo ────────────────────────────
async function invConsumoReversar(o) {
  const docs = await pmDB.get('inv_docs', { tipo: 'consumo', origen_ref: o.numero });
  const vivos = (docs || []).filter(d => !d.anulado);
  for (const d of vivos) {
    await pmDB.update('inv_docs', d.id, { anulado: true, anulado_motivo: o.numero + ' reabierta', anulado_at: new Date().toISOString(), updated_at: new Date().toISOString() });
  }
  if (vivos.length) pmToast('Consumo de ' + o.numero + ' reversado (' + vivos.map(d => d.numero).join(', ') + ' anulado)');
}

// ── Pantalla «Consumo real» de una OP ───────────────────────
let _invcEd = null;
async function opgConsumoReal(id) {
  const o = (typeof _opgLista !== 'undefined' ? _opgLista : []).find(x => x.id === id);
  if (!o) return;
  try {
    const [paq, ings] = await Promise.all([opgCargarPaquete(o), pmDB.get('ingredientes')]);
    const rows = [];
    paq.docs.forEach(d => d.lineas.filter(l => !l.es_sub).forEach(l => {
      const apr = Number(l.cant_std_g) || 0, real = l.cant_real_g == null ? apr : Number(l.cant_real_g) || 0;
      rows.push({ id: l.id, docId: d.id, doc: d.tipo === 'principal' ? 'Orden principal' : (d.titulo || d.tipo), nombre: l.ingrediente, apr, real, orig: l.cant_real_g == null ? null : real, extra: !!l.es_extra, nota: l.nota || '', nuevo: false });
    }));
    const prin = paq.docs.find(d => d.tipo === 'principal');
    _invcEd = { o, rows, ings: (ings || []).filter(i => i.activo !== false), principalId: prin ? prin.id : (paq.docs[0] || {}).id, solo: o.estado === 'terminada' || o.estado === 'anulada' };
    invcPintar();
  } catch (e) { pmToast('No pude abrir el consumo: ' + e.message, 'err'); }
}
function invcCerrar() { const m = document.getElementById('invc-m'); if (m) m.remove(); _invcEd = null; }
function invcReal(i, v) { _invcEd.rows[i].real = Math.max(0, Number(String(v).replace(',', '.')) || 0); invcResumen(); }
function invcSustituir(i) {
  const r = _invcEd.rows[i];
  _invcEd.rows.splice(i + 1, 0, { id: null, docId: r.docId, doc: r.doc, nombre: '', apr: 0, real: r.real, orig: null, extra: true, nota: 'sustituye a ' + r.nombre, nuevo: true });
  r.real = 0; invcPintar();
}
function invcAgregar() { _invcEd.rows.push({ id: null, docId: _invcEd.principalId, doc: 'Orden principal', nombre: '', apr: 0, real: 0, orig: null, extra: true, nota: 'extra', nuevo: true }); invcPintar(); }
function invcQuitar(i) { const r = _invcEd.rows[i]; if (r.nuevo) _invcEd.rows.splice(i, 1); else r.real = 0; invcPintar(); }
function _invcCostos() {
  const mapa = {}; _invcEd.ings.forEach(x => { mapa[_invcNorm(x.nombre)] = x; });
  let a = 0, r = 0;
  _invcEd.rows.forEach(x => {
    const res = _invcResolver(x.nombre, _invcEd.ings, mapa);
    const c = _invcCpg(res.ing);
    a += x.apr * c; r += x.real * c;
  });
  return { a, r };
}
function invcResumen() {
  const el = document.getElementById('invc-res'); if (!el) return;
  const c = _invcCostos(), d = c.r - c.a;
  const m = v => typeof cstMoney === 'function' ? cstMoney(v, 0) : Math.round(v);
  el.innerHTML = `Costo estándar de lo aprobado <b>${m(c.a)}</b> · de lo real <b>${m(c.r)}</b> · variación <b style="color:${d > 0.5 ? 'var(--red,#c0392b)' : 'inherit'}">${d > 0 ? '+' : ''}${m(d)}</b>`;
}
function invcPintar() {
  _opgEstilo();
  const e = _invcEd; if (!e) return;
  let m = document.getElementById('invc-m');
  if (!m) { m = document.createElement('div'); m.id = 'invc-m'; m.style.cssText = 'position:fixed;inset:0;z-index:9000;background:rgba(0,0,0,.55);display:flex;align-items:flex-start;justify-content:center;overflow:auto;padding:20px 10px'; document.body.appendChild(m); }
  const items = e.ings.map(i => ({ v: i.nombre, label: (i.codigo ? i.codigo + ' · ' : '') + i.nombre, orden: i.nombre }));
  const rows = e.rows.map((r, i) => {
    const dif = r.real - r.apr;
    const nom = r.nuevo ? pmPickHTML({ id: 'invc-p' + i, items, value: r.nombre, ph: 'Buscar ingrediente…', cb: v => { _invcEd.rows[i].nombre = v; invcResumen(); } }) : pmEsc(r.nombre) + (r.extra ? ' <span class="opg-mu">· ' + pmEsc(r.nota || 'extra') + '</span>' : '');
    return `<tr><td class="opg-mu">${pmEsc(r.doc)}</td><td style="min-width:240px">${nom}</td><td class="n">${r.extra ? '—' : opgF(r.apr)}</td>` +
      `<td class="n"><input type="number" min="0" step="any" value="${r.real}" ${e.solo ? 'disabled' : ''} style="width:110px;text-align:right" oninput="invcReal(${i},this.value)"></td>` +
      `<td class="n" style="${Math.abs(dif) > 0.004 ? 'font-weight:700' : 'opacity:.5'}">${Math.abs(dif) < 0.005 ? '—' : (dif > 0 ? '+' : '') + opgF(dif)}</td>` +
      `<td class="n" style="white-space:nowrap">${e.solo ? '' : `${r.nuevo ? '' : `<button class="btn btn-out btn-sm" title="Se usó otro material en lugar de éste" onclick="invcSustituir(${i})">↔ Sustituir</button> `}${r.nuevo || r.extra ? `<button class="btn btn-out btn-sm" onclick="invcQuitar(${i})">✕</button>` : ''}`}</td></tr>`;
  }).join('');
  m.innerHTML = `<div style="background:var(--sf,#fff);color:var(--cream,#1A202C);border-radius:12px;max-width:900px;width:100%;padding:16px">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:10px"><div style="font-weight:700;font-size:16px">⚖️ Consumo real · ${pmEsc(e.o.numero)} · ${pmEsc(e.o.producto_nombre || '')}</div><button class="btn btn-out btn-sm" onclick="invcCerrar()">✕</button></div>
    <div class="opg-mu" style="margin:6px 0 10px">${e.solo ? 'Esta orden ya está ' + pmEsc(e.o.estado === 'terminada' ? 'terminada: lo que ves es lo que se descontó. Para corregirlo, reábrela (se anula su consumo y se genera otro al cerrarla).' : 'anulada.') : 'Parte de lo aprobado en la hoja del panadero (incluido el levain). Cambia la cantidad real, sustituye un material por otro o agrega uno extra. Al terminar la orden se descuenta de la bodega de consumo lo que dejes aquí, en gramos.'}</div>
    <div class="opg-sc"><table class="opg-t" style="min-width:680px"><thead><tr><th>Documento</th><th>Material</th><th class="n">Aprobado (g)</th><th class="n">Real (g)</th><th class="n">Diferencia</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
    <div id="invc-res" style="margin:10px 0;font-size:12px"></div>
    <div style="display:flex;gap:8px;flex-wrap:wrap">${e.solo ? '' : '<button class="btn btn-gold" onclick="invcGuardar()">Guardar consumo real</button> <button class="btn btn-out" onclick="invcAgregar()">+ Agregar material extra</button> '}<button class="btn btn-out" onclick="invcCerrar()">${e.solo ? 'Cerrar' : 'Cancelar'}</button></div></div>`;
  invcResumen();
}
async function invcGuardar() {
  const e = _invcEd; if (!e || e.solo) return;
  const mapa = {}; e.ings.forEach(i => { mapa[_invcNorm(i.nombre)] = i; });
  for (const r of e.rows) {
    if (r.nuevo) {
      if (!r.nombre || !mapa[_invcNorm(r.nombre)]) { pmToast('Elige el material extra de la lista del maestro de Ingredientes', 'err'); return; }
      if (!(r.real > 0)) { pmToast('Todo material extra necesita una cantidad mayor que 0 (o quítalo con ✕)', 'err'); return; }
    }
  }
  try {
    let k = 0;
    for (const r of e.rows) {
      if (r.nuevo) {
        const ing = mapa[_invcNorm(r.nombre)];
        await pmDB.insert('op_lineas', { documento_id: r.docId || e.principalId, orden_id: e.o.id, orden: 900 + (k++), ingrediente: ing.nombre, pct_panadero: null, cant_std_g: 0, cpg_std: _invcCpg(ing), costo_std: 0, es_sub: false, es_extra: true, cant_real_g: r.real, nota: r.nota }, false);
      } else {
        const igual = r.orig === null ? Math.abs(r.real - r.apr) < 0.0001 : Math.abs(r.real - r.orig) < 0.0001;
        if (!igual) await pmDB.update('op_lineas', r.id, { cant_real_g: r.real });
      }
    }
    pmToast('Consumo real guardado en ' + e.o.numero);
    invcCerrar();
  } catch (err) { pmToast('No se guardó: ' + err.message, 'err', 8000); }
}

// ═══════════════════════════════════════════════════════════
// LO REAL SE CONGELA AL CERRAR LA OP (Víctor, 15 dic 2026)
//   · Estándar de la línea: cantidad STD (cant_std_g) × precio STD (cpg_std, el del trimestre al emitirse la OP).
//   · Real: cantidad real (cant_real_g; en blanco = la STD) × precio real (el del maestro de ingredientes el día del cierre).
//   · Variación de precio   = (precio real − precio STD) × cantidad real
//   · Variación de cantidad = (cantidad real − cantidad STD) × precio STD
//     (suman exactamente: costo real − costo estándar). Un material extra, sin precio STD, se valora a su precio real y su
//     cantidad entra completa como variación de cantidad. Solo materiales: las líneas de subreceta no cuentan.
//   · Al pasar a Terminada se guarda en op_lineas y op_ordenes (sql_op_real_congelado.sql); al reabrirla se borra, y se vuelve a
//     congelar con el precio del maestro del nuevo cierre.
// ═══════════════════════════════════════════════════════════
const _invcR4 = x => Math.round((Number(x) || 0) * 1e4) / 1e4;

// Cálculo (puro): lins = op_lineas de la orden, ings = ingredientes del maestro
function invRealCalcular(lins, ings) {
  const mapa = {}; (ings || []).forEach(i => { mapa[_invcNorm(i.nombre)] = i; });
  const filas = [], sin = [];
  const tot = { std: 0, real: 0, vp: 0, vc: 0 };
  (lins || []).filter(l => !l.es_sub).forEach(l => {
    const qs = Number(l.cant_std_g) || 0, ps = Number(l.cpg_std) || 0;
    const qr = l.cant_real_g == null ? qs : Number(l.cant_real_g) || 0;
    const r = _invcResolver(l.ingrediente, ings || [], mapa);
    let pr = _invcCpg(r.ing);
    if (!(pr > 0)) { pr = ps; if (qr > 0 && !(ps > 0)) sin.push(l.ingrediente); }   // sin precio real: queda el STD (variación de precio 0)
    const pe = ps > 0 ? ps : pr;                                                    // precio STD efectivo (el extra no tiene)
    const cr = qr * pr, vp = (pr - pe) * qr, vc = (qr - qs) * pe;
    filas.push({ id: l.id, cpg_real: Math.round(pr * 1e6) / 1e6, costo_real: _invcR4(cr), var_precio: _invcR4(vp), var_cantidad: _invcR4(vc) });
    tot.std += qs * pe; tot.real += cr; tot.vp += vp; tot.vc += vc;
  });
  return { filas, sin, tot: { std: _invcR4(tot.std), real: _invcR4(tot.real), vp: _invcR4(tot.vp), vc: _invcR4(tot.vc) } };
}

async function opgCongelarReal(o) {
  const [lins, ings] = await Promise.all([pmDB.get('op_lineas', { orden_id: o.id }), pmDB.get('ingredientes')]);
  const c = invRealCalcular(lins || [], ings || []);
  for (let i = 0; i < c.filas.length; i += 6) {
    await Promise.all(c.filas.slice(i, i + 6).map(f => pmDB.update('op_lineas', f.id, { cpg_real: f.cpg_real, costo_real: f.costo_real, var_precio: f.var_precio, var_cantidad: f.var_cantidad })));
  }
  const cambios = { costo_real_total: c.tot.real, var_precio_total: c.tot.vp, var_cantidad_total: c.tot.vc, real_congelado_en: new Date().toISOString() };
  await pmDB.update('op_ordenes', o.id, cambios);
  Object.assign(o, cambios);
  if (c.sin.length) pmToast(o.numero + ': sin precio real en el maestro para ' + c.sin.join(', ') + ' (quedó a precio STD)', 'err', 8000);
  return c;
}

async function opgDescongelarReal(o) {
  const lins = await pmDB.get('op_lineas', { orden_id: o.id });
  const vacio = { cpg_real: null, costo_real: null, var_precio: null, var_cantidad: null };
  const con = (lins || []).filter(l => l.costo_real != null || l.cpg_real != null);
  for (let i = 0; i < con.length; i += 6) await Promise.all(con.slice(i, i + 6).map(l => pmDB.update('op_lineas', l.id, vacio)));
  const cambios = { costo_real_total: null, var_precio_total: null, var_cantidad_total: null, real_congelado_en: null };
  await pmDB.update('op_ordenes', o.id, cambios);
  Object.assign(o, cambios);
}
