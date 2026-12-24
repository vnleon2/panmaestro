// planificar_hornada.js — PLANIFICAR HORNADA de cualquier pan (prefijo phn). Opción aparte y voluntaria.
//
// PARA QUÉ: con las cantidades a hornear, decir cuántos lotes de batidora hacen falta, qué va en cada bandeja de
//   cada hornada y cuánto tiempo toma. NO escribe en la base, no emite órdenes y ningún otro módulo depende de él.
// Las cantidades se escriben a mano o se traen de los pedidos por producir (mismas reglas que ese listado).
// El usuario arma la lista de panes y da cantidad, masa por pan, panes por bandeja y minutos de horno.
// Cada bandeja lleva un solo pan; en una hornada solo se juntan panes con los mismos minutos.
// Los lotes de batidora se calculan por receta. Los ajustes quedan guardados en este equipo.

const PHN_LS = 'pm_planhornada';
let _phnCfg = null;      // { bandejas, lote, bandeja:{cod:n}, masa:{cod:g}, min:{cod:min} }
let _phnLista = [];      // códigos de los panes a hornear
let _phnCant = {};       // { cod: unidades }
let _phnTiempos = {};    // { cod: { lote: min por lote, pieza: min por pan } } (de las rutas de Costos)
let _phnItems = [];      // todos los panes
let _phnMasaRec = {};    // { cod: masa por pan según receta }

// ── Puras ─────────────────────────────────────────────────────
function phnBandejaDefecto(nombre, peso) { return /jam[oó]n/i.test(nombre) ? (peso >= 1200 ? 2 : peso >= 600 ? 3 : 0) : 0; }
function phnMinDefecto(nombre) { return /jam[oó]n/i.test(nombre) ? 33 : 0; }

// filas: [{ cod, nombre, receta, cant, porBandeja, masa, min }] → lotes por receta y hornadas por bandejas
function phnPlanear(filas, bandejas, lote) {
  const usadas = (filas || []).filter(f => f.cant > 0);
  const recs = new Map();
  usadas.forEach(f => {
    const k = f.receta || f.cod;
    const r = recs.get(k) || { receta: k, masa: 0, cods: [] };
    r.masa += f.cant * (f.masa || 0); r.cods.push(f.cod); recs.set(k, r);
  });
  const recetas = [...recs.values()].map(r => {
    const nLotes = lote > 0 ? Math.ceil(r.masa / lote) : 0;
    return Object.assign(r, { nLotes, sobra: nLotes * lote - r.masa });
  });
  const grupos = new Map();
  usadas.filter(f => f.porBandeja > 0 && f.min > 0).forEach(f => {
    const t = grupos.get(f.min) || [];
    for (let q = f.cant; q > 0; q -= f.porBandeja) t.push({ cod: f.cod, nombre: f.nombre, n: Math.min(q, f.porBandeja), cap: f.porBandeja });
    grupos.set(f.min, t);
  });
  const hornadas = [];
  if (bandejas > 0) grupos.forEach((t, min) => { for (let i = 0; i < t.length; i += bandejas) hornadas.push({ min, trays: t.slice(i, i + bandejas) }); });
  return {
    recetas, hornadas,
    nLotes: recetas.reduce((a, r) => a + r.nLotes, 0),
    horno: hornadas.reduce((a, h) => a + h.min, 0),
    panes: usadas.reduce((a, f) => a + f.cant, 0),
    sinDatos: usadas.filter(f => !(f.porBandeja > 0 && f.min > 0)),
    sinMasa: usadas.filter(f => !(f.masa > 0))
  };
}

// ── Carga ─────────────────────────────────────────────────────
function _phnLeerCfg() {
  let c = {};
  try { c = JSON.parse(localStorage.getItem(PHN_LS) || '{}') || {}; } catch (e) { /* sin almacenamiento */ }
  return { bandejas: c.bandejas || 4, lote: c.lote || 4000, bandeja: c.bandeja || {}, masa: c.masa || {}, min: c.min || {} };
}
function _phnGuardar() { try { localStorage.setItem(PHN_LS, JSON.stringify(_phnCfg)); } catch (e) { /* sin almacenamiento */ } }

async function phnInit() {
  const out = document.getElementById('phn-cuerpo');
  if (!out) return;
  _phnCfg = _phnCfg || _phnLeerCfg();
  if (!_phnItems.length) out.innerHTML = '<div class="card" style="font-size:13px;color:var(--cream2)">Cargando…</div>';
  try {
    if (pmDB.disponible() && typeof _sbRecCache !== 'undefined' && !_sbRecCache && typeof _sbCosteoCargar === 'function') await _sbCosteoCargar();
  } catch (e) { console.warn('[phn] recetas', e.message); }
  _phnItems = _exItems().filter(i => i.tipo === 'pan').map(i => ({ cod: i.cod, nombre: i.nombre, peso: _exPesoDefecto(i), receta: i.recCode, item: i }));
  _phnMasaRec = {};
  phnRender();
  phnCargarTiempos();
}

// masa a mezclar por pan según su receta: CON merma, sin rellenos
function phnMasaReceta(i) {
  if (_phnMasaRec[i.cod] === undefined) {
    let m = 0;
    try { const r = exCalcular(i.item, i.peso, 1); if (r) m = Math.round(r.gMezcla); } catch (e) { console.warn('[phn]', i.cod, e.message); }
    _phnMasaRec[i.cod] = m;
  }
  return _phnMasaRec[i.cod];
}
function phnAgregar() {
  const cod = (document.getElementById('phn-nuevo') || {}).value;
  if (cod && !_phnLista.includes(cod)) _phnLista.push(cod);
  phnRender();
}
function phnQuitar(cod) { _phnLista = _phnLista.filter(c => c !== cod); delete _phnCant[cod]; phnRender(); }

async function phnCargarTiempos() {
  try {
    const [prods, rutas] = await Promise.all([
      pmDB.get('productos_terminados', {}),
      pmDB.get('cost_rutas', {}, 'producto_id,cost_ruta_etapas(unidad,t_tanda_min,t_unidad_min,cost_etapas(nombre))')
    ]);
    const cod = {}; (prods || []).forEach(p => { cod[p.id] = p.codigo; });
    _phnTiempos = {};
    (rutas || []).forEach(r => {
      const et = r.cost_ruta_etapas || [];
      _phnTiempos[cod[r.producto_id]] = {
        lote: et.filter(x => x.unidad === 'kg').reduce((a, x) => a + Number(x.t_tanda_min || 0), 0),
        pieza: et.reduce((a, x) => a + Number(x.t_unidad_min || 0), 0),
        horno: Number((et.find(x => /hornead/i.test((x.cost_etapas || {}).nombre || '')) || {}).t_tanda_min || 0)
      };
    });
    phnRender();
  } catch (e) { console.warn('[phn] tiempos', e.message); }
}

// Unidades pedidas y aún sin producir, con las reglas de "Pedidos por producir"
async function phnTraerPedidos() {
  const desde = (document.getElementById('phn-desde') || {}).value || '', hasta = (document.getElementById('phn-hasta') || {}).value || '';
  try {
    let estado = 'Pedido';
    try { const es = await pmDB.get('estados_pedido', {}, 'nombre,orden&order=orden.asc&limit=1'); if (es && es[0]) estado = es[0].nombre; } catch (e) { /* 'Pedido' */ }
    const [pedidos, promos, prods, enlaces] = await Promise.all([
      pmDB.get('pedidos', {}, `id,numero_pedido,fecha_entrega,cliente_nom,tipo,status,pedido_lineas(producto_id,cantidad)&status=in.(${[estado, 'Por producir prepagado'].map(x => '"' + x + '"').map(encodeURIComponent).join(',')})&limit=1000`),
      pmDB.get('pedido_promo', {}, 'id,titulo,cliente_id,fecha_entrega,estado,pedido_promo_det(producto_id,cantidad)&estado=eq.confirmado&limit=1000'),
      pmDB.get('productos_terminados', {}),
      pmDB.get('op_pedidos', {}, 'pedido_tipo,pedido_id,producto_cod,unidades,op_ordenes(numero,estado)&limit=5000').catch(e => {
        if (/PGRST205|PGRST200|Could not find|42P01|404/.test(e.message)) return [];
        throw e;
      })
    ]);
    const R = lppConstruir(pedidos || [], promos || [], prods || [], null, {}, desde, hasta, null, lppCobertura(enlaces));
    _phnLista = []; _phnCant = {};
    _phnItems.forEach(i => {
      const g = R.panes.find(x => String(x.cod).toUpperCase() === String(i.cod).toUpperCase());
      if (g) { _phnLista.push(i.cod); _phnCant[i.cod] = g.uds; }
    });
    phnRender();
    const n = Object.keys(_phnCant).length;
    pmToast(n ? 'Cantidades traídas de los pedidos' : 'No hay pan pendiente en esos pedidos', n ? 'ok' : 'err');
  } catch (e) { pmToast('No pude leer los pedidos: ' + e.message, 'err', 8000); }
}

// ── Pantalla ──────────────────────────────────────────────────
function _phnFilas() {
  return _phnItems.filter(i => _phnLista.includes(i.cod)).map(i => ({
    cod: i.cod, nombre: i.nombre, receta: i.receta, cant: Number(_phnCant[i.cod]) || 0,
    porBandeja: _phnCfg.bandeja[i.cod] ?? phnBandejaDefecto(i.nombre, i.peso),
    masa: _phnCfg.masa[i.cod] ?? phnMasaReceta(i),
    min: _phnCfg.min[i.cod] ?? ((_phnTiempos[i.cod] || {}).horno || phnMinDefecto(i.nombre))
  }));
}

function phnCant(cod, v) { _phnCant[cod] = Math.max(0, Math.floor(Number(v) || 0)); phnResultado(); }
function phnAjuste(campo, v, cod) {
  const n = Math.max(0, Math.floor(Number(v) || 0));
  if (cod) _phnCfg[campo][cod] = n; else _phnCfg[campo] = n;
  _phnGuardar(); phnResultado();
}
function phnLimpiar() { _phnLista = []; _phnCant = {}; phnRender(); }
function phnOrden(v) { pmOrdenSet('planhornada', v); phnRender(); }

function phnRender() {
  const out = document.getElementById('phn-cuerpo');
  if (!out) return;
  const so = document.getElementById('phn-orden'); if (so) so.value = pmOrdenGet('planhornada', 'codigo');
  const ordenar = l => pmOrdenarProds(l, pmOrdenGet('planhornada', 'codigo'), f => f.cod, f => f.nombre);
  const filas = ordenar(_phnFilas());
  const num = (val, on) => `<input type="number" min="0" step="1" inputmode="numeric" value="${val || ''}" oninput="${on}" style="width:100%">`;
  const campo = (rot, val, on) => `<div style="flex:1;min-width:70px"><label>${rot}</label>${num(val, on)}</div>`;
  out.innerHTML = `
    <div class="card">
      <label>Agregar pan a la lista</label>
      <div style="display:flex;gap:8px"><select id="phn-nuevo" style="flex:1;min-width:0">${ordenar(_phnItems.filter(i => !_phnLista.includes(i.cod))).map(i => `<option value="${pmEsc(i.cod)}">${pmEsc(i.cod)} · ${pmEsc(i.nombre)}</option>`).join('')}</select>
        <button class="btn btn-gold" onclick="phnAgregar()">➕ Agregar</button></div>
      ${filas.map(f => `<div style="border-top:1px solid rgba(128,128,128,.3);margin-top:10px;padding-top:8px">
        <div style="display:flex;justify-content:space-between;gap:8px;align-items:center"><b style="font-size:13px">${pmEsc(f.cod)} · ${pmEsc(f.nombre)}</b>
          <button class="btn btn-out btn-sm" onclick="phnQuitar('${pmEsc(f.cod)}')">✕</button></div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          ${campo('Cantidad', f.cant, `phnCant('${pmEsc(f.cod)}',this.value)`)}
          ${campo('Masa por pan con merma (g)', f.masa, `phnAjuste('masa',this.value,'${pmEsc(f.cod)}')`)}
          ${campo('Por bandeja', f.porBandeja, `phnAjuste('bandeja',this.value,'${pmEsc(f.cod)}')`)}
          ${campo('Minutos horno', f.min, `phnAjuste('min',this.value,'${pmEsc(f.cod)}')`)}
        </div><div id="phn-est-${pmEsc(f.cod)}" style="font-size:12px;margin-top:4px"></div></div>`).join('')}
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px;align-items:flex-end">
        ${campo('Número de bandejas del horno', _phnCfg.bandejas, "phnAjuste('bandejas',this.value)")}
        ${campo('Lote de batidora (g)', _phnCfg.lote, "phnAjuste('lote',this.value)")}
        <button class="btn btn-gold" onclick="phnVerPlan()">🧮 Ver plan de hornada</button>
        <button class="btn btn-out" onclick="phnLimpiar()">Vaciar lista</button>
      </div></div>
    <div id="phn-res"></div>`;
  phnResultado();
}

// qué le falta a un pan para entrar en las hornadas
function phnFalta(f) {
  return [[f.cant, 'cantidad'], [f.porBandeja, 'panes por bandeja'], [f.min, 'minutos de horno']].filter(x => !(x[0] > 0)).map(x => x[1]);
}
function phnVerPlan() {
  phnResultado();
  const r = document.getElementById('phn-res');
  if (r) r.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function phnResultado() {
  const out = document.getElementById('phn-res');
  if (!out) return;
  const filas = _phnFilas(), P = phnPlanear(filas, _phnCfg.bandejas, _phnCfg.lote);
  filas.forEach(f => {
    const e = document.getElementById('phn-est-' + f.cod);
    if (!e) return;
    const falta = phnFalta(f);
    e.style.color = falta.length ? 'var(--red)' : 'var(--cream2)';
    e.textContent = falta.length ? '⚠️ Falta: ' + falta.join(', ')
      : `✔ ${f.cant} panes en ${Math.ceil(f.cant / f.porBandeja)} bandeja(s) · ${f.min} min`;
  });
  if (!P.panes) { out.innerHTML = '<div class="card" style="font-size:13px;color:var(--cream2)">Agrega los panes y escribe las cantidades, o tráelos de los pedidos.</div>'; return; }
  const usadas = filas.filter(f => f.cant > 0);
  const t = c => _phnTiempos[c] || {};
  const sinRuta = usadas.filter(f => !_phnTiempos[f.cod]).map(f => f.cod);
  const hm = m => `${Math.floor(Math.round(m) / 60)} h ${Math.round(m) % 60} min`;
  const avisos = [];
  if (P.sinDatos.length) avisos.push('Faltan "por bandeja" o "minutos" (no entran en las hornadas): ' + P.sinDatos.map(f => f.cod).join(', '));
  if (P.sinMasa.length) avisos.push('Falta la masa por pan (los lotes salen cortos): ' + P.sinMasa.map(f => f.cod).join(', '));
  if (!(_phnCfg.bandejas > 0)) avisos.push('Falta el número de bandejas.');
  out.innerHTML = `
    <div class="card" id="phn-hoja">
      <div style="font-weight:700;font-size:15px">${P.panes} panes · ${P.nLotes} lote${P.nLotes === 1 ? '' : 's'} · ${P.hornadas.length} hornada${P.hornadas.length === 1 ? '' : 's'}</div>
      ${avisos.map(a => `<div style="color:var(--red);font-size:12px;margin-top:4px">${pmEsc(a)}</div>`).join('')}
      <div style="margin-top:8px"><b>Lotes de batidora de ${lppGr(_phnCfg.lote)}</b>
      ${P.recetas.map(r => `<div style="font-size:12px">${pmEsc(r.receta)} (${pmEsc(r.cods.join(', '))}): <b>${r.nLotes} lote${r.nLotes === 1 ? '' : 's'}</b> · masa ${lppGr(r.masa)} · sobra ${lppGr(r.sobra)}</div>`).join('')}</div>
      ${P.hornadas.map((h, i) => {
        const libres = _phnCfg.bandejas - h.trays.length;
        return `<div style="margin-top:10px;break-inside:avoid"><b>Hornada ${i + 1} · ${h.min} min</b>
        ${h.trays.map((b, j) => `<div style="font-size:12px">Bandeja ${j + 1}: <b>${b.n}</b> × ${pmEsc(b.cod)} · ${pmEsc(b.nombre)}${b.n < b.cap ? ` <i>(caben ${b.cap - b.n} más)</i>` : ''}</div>`).join('')}
        ${libres > 0 ? `<div style="font-size:12px"><i>${libres} bandeja${libres === 1 ? '' : 's'} libre${libres === 1 ? '' : 's'}</i></div>` : ''}</div>`;
      }).join('')}
      <div style="margin-top:10px;font-size:12px"><b>Tiempos aproximados</b><br>
        Horno: ${hm(P.horno)}
        ${sinRuta.length ? `<br><i>Sin ruta de tiempos: ${pmEsc(sinRuta.join(', '))}</i>` : `<br>
        Trabajo de lotes (sin esperas de reposo): ${hm(P.recetas.reduce((a, r) => a + r.nLotes * Math.max(0, ...r.cods.map(c => t(c).lote || 0)), 0))}<br>
        Trabajo por pieza (formado y empaque): ${hm(usadas.reduce((a, f) => a + f.cant * (t(f.cod).pieza || 0), 0))}`}</div>
    </div>
    <button class="btn btn-gold" onclick="phnImprimir()">🖨 Imprimir</button>`;
}

function phnImprimir() {
  const h = document.getElementById('phn-hoja');
  if (!h) return;
  const w = window.open('', '_blank');
  if (!w) { pmToast('Permite las ventanas emergentes para imprimir', 'err'); return; }
  w.document.write(`<!doctype html><meta charset="utf-8"><title>Plan de hornada</title><body style="font-family:Arial,sans-serif;color:#111"><h2>Plan de hornada</h2>${h.innerHTML}</body>`);
  w.document.close(); w.focus(); w.print();
}
