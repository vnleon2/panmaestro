// planificar_hornada.js — PLANIFICAR HORNADA del pan de jamón (prefijo phn). Opción aparte y voluntaria.
//
// PARA QUÉ: con las cantidades a hornear, decir cuántos lotes de batidora hacen falta, qué va en cada bandeja de
//   cada hornada y cuánto tiempo toma. NO escribe en la base, no emite órdenes y ningún otro módulo depende de él.
// Las cantidades se escriben a mano o se traen de los pedidos por producir (mismas reglas que ese listado).
// Cada bandeja lleva un solo tamaño. Los ajustes quedan guardados en este equipo.

const PHN_LS = 'pm_planhornada';
let _phnCfg = null;      // { bandejas, lote, horno, bandeja:{cod:n}, masa:{cod:g} }
let _phnCant = {};       // { cod: unidades }
let _phnTiempos = {};    // { cod: { lote: min por lote, pieza: min por pan } } (de las rutas de Costos)
let _phnItems = [];

// ── Puras ─────────────────────────────────────────────────────
function phnBandejaDefecto(peso) { return peso >= 1200 ? 2 : peso >= 600 ? 3 : 0; }

// filas: [{ cod, nombre, cant, porBandeja, masa }] → lotes, sobrante y hornadas por bandeja
function phnPlanear(filas, bandejas, lote) {
  const usadas = (filas || []).filter(f => f.cant > 0);
  const masa = usadas.reduce((a, f) => a + f.cant * (f.masa || 0), 0);
  const nLotes = lote > 0 ? Math.ceil(masa / lote) : 0;
  const tray = [];
  usadas.filter(f => f.porBandeja > 0).forEach(f => {
    for (let q = f.cant; q > 0; q -= f.porBandeja) tray.push({ cod: f.cod, nombre: f.nombre, n: Math.min(q, f.porBandeja), cap: f.porBandeja });
  });
  const hornadas = [];
  if (bandejas > 0) for (let i = 0; i < tray.length; i += bandejas) hornadas.push(tray.slice(i, i + bandejas));
  return {
    masa, nLotes, sobra: nLotes * lote - masa, hornadas,
    panes: usadas.reduce((a, f) => a + f.cant, 0),
    sinBandeja: usadas.filter(f => !(f.porBandeja > 0)),
    sinMasa: usadas.filter(f => !(f.masa > 0))
  };
}

// ── Carga ─────────────────────────────────────────────────────
function _phnLeerCfg() {
  let c = {};
  try { c = JSON.parse(localStorage.getItem(PHN_LS) || '{}') || {}; } catch (e) { /* sin almacenamiento */ }
  return { bandejas: c.bandejas || 4, lote: c.lote || 4000, horno: c.horno || 33, bandeja: c.bandeja || {}, masa: c.masa || {} };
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
  _phnItems = _exItems().filter(i => i.tipo === 'pan' && /jam[oó]n/i.test(i.nombre)).map(i => {
    const peso = _exPesoDefecto(i);
    let masa = 0;
    try { const r = exCalcular(i, peso, 1); if (r) masa = Math.round(r.gMezcla / pmFactorMerma(r.merma)); } catch (e) { console.warn('[phn]', i.cod, e.message); }
    return { cod: i.cod, nombre: i.nombre, peso, masa };
  });
  phnRender();
  phnCargarTiempos();
}

async function phnCargarTiempos() {
  try {
    const [prods, rutas] = await Promise.all([
      pmDB.get('productos_terminados', {}),
      pmDB.get('cost_rutas', {}, 'producto_id,cost_ruta_etapas(unidad,t_tanda_min,t_unidad_min)')
    ]);
    const cod = {}; (prods || []).forEach(p => { cod[p.id] = p.codigo; });
    _phnTiempos = {};
    (rutas || []).forEach(r => {
      const et = r.cost_ruta_etapas || [];
      _phnTiempos[cod[r.producto_id]] = {
        lote: et.filter(x => x.unidad === 'kg').reduce((a, x) => a + Number(x.t_tanda_min || 0), 0),
        pieza: et.reduce((a, x) => a + Number(x.t_unidad_min || 0), 0)
      };
    });
    phnResultado();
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
    _phnCant = {};
    _phnItems.forEach(i => {
      const g = R.panes.find(x => String(x.cod).toUpperCase() === String(i.cod).toUpperCase());
      if (g) _phnCant[i.cod] = g.uds;
    });
    phnRender();
    const n = Object.keys(_phnCant).length;
    pmToast(n ? 'Cantidades traídas de los pedidos' : 'No hay pan de jamón pendiente en esos pedidos', n ? 'ok' : 'err');
  } catch (e) { pmToast('No pude leer los pedidos: ' + e.message, 'err', 8000); }
}

// ── Pantalla ──────────────────────────────────────────────────
function _phnFilas() {
  return _phnItems.map(i => ({
    cod: i.cod, nombre: i.nombre, cant: Number(_phnCant[i.cod]) || 0,
    porBandeja: _phnCfg.bandeja[i.cod] ?? phnBandejaDefecto(i.peso),
    masa: _phnCfg.masa[i.cod] ?? i.masa
  }));
}

function phnCant(cod, v) { _phnCant[cod] = Math.max(0, Math.floor(Number(v) || 0)); phnResultado(); }
function phnAjuste(campo, v, cod) {
  const n = Math.max(0, Math.floor(Number(v) || 0));
  if (cod) _phnCfg[campo][cod] = n; else _phnCfg[campo] = n;
  _phnGuardar(); phnResultado();
}
function phnLimpiar() { _phnCant = {}; phnRender(); }
function phnOrden(v) { pmOrdenSet('planhornada', v); phnRender(); }

function phnRender() {
  const out = document.getElementById('phn-cuerpo');
  if (!out) return;
  const so = document.getElementById('phn-orden'); if (so) so.value = pmOrdenGet('planhornada', 'codigo');
  const filas = pmOrdenarProds(_phnFilas(), pmOrdenGet('planhornada', 'codigo'), f => f.cod, f => f.nombre);
  const num = (val, on, ancho) => `<input type="number" min="0" step="1" inputmode="numeric" value="${val || ''}" onchange="${on}" style="width:${ancho}px">`;
  out.innerHTML = `
    <div class="card"><div style="overflow-x:auto"><table class="tbl" style="width:100%;font-size:12px">
      <thead><tr><th>Pan</th><th>Cantidad</th><th>Por bandeja</th><th>Masa por pan (g)</th></tr></thead>
      <tbody>${filas.map(f => `<tr><td>${pmEsc(f.cod)} · ${pmEsc(f.nombre)}</td>
        <td>${num(f.cant, `phnCant('${pmEsc(f.cod)}',this.value)`, 70)}</td>
        <td>${num(f.porBandeja, `phnAjuste('bandeja',this.value,'${pmEsc(f.cod)}')`, 60)}</td>
        <td>${num(f.masa, `phnAjuste('masa',this.value,'${pmEsc(f.cod)}')`, 80)}</td></tr>`).join('')}</tbody></table></div>
      <div class="row" style="gap:8px;margin-top:8px;flex-wrap:wrap;align-items:flex-end">
        <div class="col sm"><label>Lote de batidora (g)</label>${num(_phnCfg.lote, "phnAjuste('lote',this.value)", 100)}</div>
        <div class="col sm"><label>Bandejas del horno</label>${num(_phnCfg.bandejas, "phnAjuste('bandejas',this.value)", 70)}</div>
        <div class="col sm"><label>Minutos por hornada</label>${num(_phnCfg.horno, "phnAjuste('horno',this.value)", 70)}</div>
        <div class="col" style="flex:none"><button class="btn btn-out" onclick="phnLimpiar()">Borrar cantidades</button></div>
      </div></div>
    <div id="phn-res"></div>`;
  phnResultado();
}

function phnResultado() {
  const out = document.getElementById('phn-res');
  if (!out) return;
  const filas = _phnFilas(), P = phnPlanear(filas, _phnCfg.bandejas, _phnCfg.lote);
  if (!P.panes) { out.innerHTML = '<div class="card" style="font-size:13px;color:var(--cream2)">Escribe las cantidades o tráelas de los pedidos.</div>'; return; }
  const usadas = filas.filter(f => f.cant > 0);
  const t = f => _phnTiempos[f.cod] || {};
  const hayTiempos = usadas.every(f => _phnTiempos[f.cod]);
  const hm = m => `${Math.floor(Math.round(m) / 60)} h ${Math.round(m) % 60} min`;
  const avisos = [];
  if (P.sinBandeja.length) avisos.push('Falta "por bandeja" (no entran en las hornadas): ' + P.sinBandeja.map(f => f.cod).join(', '));
  if (P.sinMasa.length) avisos.push('Falta la masa por pan (los lotes salen cortos): ' + P.sinMasa.map(f => f.cod).join(', '));
  if (P.masa > 0 && P.sobra < P.masa * 0.03) avisos.push('La masa va justa: sobra menos del 3 % para la merma.');
  out.innerHTML = `
    <div class="card" id="phn-hoja">
      <div style="font-weight:700;font-size:15px">${P.panes} panes · ${P.nLotes} lote${P.nLotes === 1 ? '' : 's'} de ${lppGr(_phnCfg.lote)} · ${P.hornadas.length} hornada${P.hornadas.length === 1 ? '' : 's'}</div>
      <div style="font-size:12px;margin-top:4px">Masa necesaria ${lppGr(P.masa)} · sobra ${lppGr(P.sobra)}</div>
      ${avisos.map(a => `<div style="color:var(--red);font-size:12px;margin-top:4px">${pmEsc(a)}</div>`).join('')}
      ${P.hornadas.map((h, i) => {
        const libres = _phnCfg.bandejas - h.length;
        return `<div style="margin-top:10px;break-inside:avoid"><b>Hornada ${i + 1}</b>
        ${h.map((b, j) => `<div style="font-size:12px">Bandeja ${j + 1}: <b>${b.n}</b> × ${pmEsc(b.cod)} · ${pmEsc(b.nombre)}${b.n < b.cap ? ` <i>(caben ${b.cap - b.n} más)</i>` : ''}</div>`).join('')}
        ${libres > 0 ? `<div style="font-size:12px"><i>${libres} bandeja${libres === 1 ? '' : 's'} libre${libres === 1 ? '' : 's'}</i></div>` : ''}</div>`;
      }).join('')}
      ${hayTiempos ? `<div style="margin-top:10px;font-size:12px"><b>Tiempos aproximados</b><br>
        Trabajo de lotes hasta la nevera (sin la espera del reposo): ${hm(P.nLotes * Math.max(0, ...usadas.map(f => t(f).lote || 0)))}<br>
        Formado y empaque (sin el mise en place): ${hm(usadas.reduce((a, f) => a + f.cant * (t(f).pieza || 0), 0))}<br>
        Horno: ${hm(P.hornadas.length * _phnCfg.horno)}</div>` : ''}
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
