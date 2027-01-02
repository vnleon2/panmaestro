// planificar_hornada.js — PLANIFICAR HORNADA de cualquier pan (prefijo phn). Opción aparte y voluntaria.
//
// PARA QUÉ: con las cantidades a hornear, decir cuántos lotes de batidora hacen falta, qué va en cada bandeja de
//   cada hornada y cuánto tiempo toma. Solo guarda lo escogido (tabla plan_hornada); no emite órdenes y ningún otro módulo depende de él.
// Las cantidades se escriben a mano o se traen de los pedidos por producir (mismas reglas que ese listado).
// El usuario arma la lista de panes y da cantidad, masa por pan, panes por bandeja y minutos de horno.
// Cada bandeja lleva un solo pan; en una hornada solo se juntan panes con los mismos minutos.
// Los lotes de batidora se calculan por receta. Lo escogido y los ajustes quedan guardados (ver sql_plan_hornada.sql).

const PHN_LS = 'pm_planhornada';
const PHN_LS_PLAN = 'pm_planhornada_plan';   // copia en el equipo de lo escogido
let _phnListo = false;    // no se guarda hasta haber recuperado lo guardado
let _phnCola = Promise.resolve(), _phnEspera = null, _phnAviso = false;
let _phnCfg = null;      // { bandejas, harina, bandeja:{cod:n}, masa:{cod:g}, min:{cod:min} }
let _phnLista = [];      // códigos de los panes a hornear
let _phnCant = {};       // { cod: unidades }
let _phnTiempos = {};    // { cod: { lote: min por lote, pieza: min por pan } } (de las rutas de Costos)
let _phnItems = [];      // todos los panes
let _phnMasaRec = {};    // { cod: masa por pan según receta }
let _phnSel = new Set(); // posiciones de _phnOrigen escogidas para hornear
let _phnOrigen = [];     // lo traído: órdenes de producción sin terminar y pedidos sin OP, con el día en que hay que hornear

// ── Puras ─────────────────────────────────────────────────────
function phnBandejaDefecto(nombre, peso) { return /jam[oó]n/i.test(nombre) ? (peso >= 1200 ? 2 : peso >= 600 ? 3 : 0) : 0; }
function phnMinDefecto(nombre) { return /jam[oó]n/i.test(nombre) ? 33 : 0; }

// La masa que se bate: una receta sin harina propia cuya masa es toda otra receta (ej. la de semillas sobre la del día,
// que solo le agrega relleno y cobertura después) se bate junto con esa otra.
function phnBase(code, buscar) {
  let c = code;
  for (let i = 0; i < 5; i++) {
    const r = buscar(c);
    if (!r || (r.flour || []).length || (r.subrecs || []).length !== 1 || Number(r.subrecs[0].pct) !== 100) break;
    c = r.subrecs[0].recId;
  }
  return c;
}

// filas: [{ cod, nombre, receta, cant, porBandeja, masa, min, hpg }] (hpg = harina por gramo de masa)
// lote = harina máxima que admite la batidora. → lotes por masa y hornadas por bandejas
function phnPlanear(filas, bandejas, lote) {
  const usadas = (filas || []).filter(f => f.cant > 0);
  const recs = new Map();
  usadas.forEach(f => {
    const k = f.receta || f.cod;
    const r = recs.get(k) || { receta: k, masa: 0, harina: 0, sinHarina: false, cods: [] };
    r.masa += f.cant * (f.masa || 0); r.cods.push(f.cod); recs.set(k, r);
    if (f.hpg > 0) r.harina += f.cant * (f.masa || 0) * f.hpg; else r.sinHarina = true;
  });
  const recetas = [...recs.values()].map(r => {
    const tope = r.sinHarina ? r.masa : r.harina;   // sin la harina de la receta se limita por masa (queda del lado seguro)
    const nLotes = lote > 0 ? Math.ceil(tope / lote) : 0;
    return Object.assign(r, { nLotes });
  });
  const grupos = new Map();
  usadas.filter(f => f.porBandeja > 0 && f.min > 0).forEach(f => {
    const k = (f.prog || '') + '|' + f.min, g = grupos.get(k) || { min: f.min, prog: f.prog || '', trays: [] }, t = g.trays;
    for (let q = f.cant; q > 0; q -= f.porBandeja) t.push({ cod: f.cod, nombre: f.nombre, n: Math.min(q, f.porBandeja), cap: f.porBandeja });
    grupos.set(k, g);
  });
  const hornadas = [];
  if (bandejas > 0) grupos.forEach(g => { for (let i = 0; i < g.trays.length; i += bandejas) hornadas.push({ min: g.min, prog: g.prog, trays: g.trays.slice(i, i + bandejas) }); });
  return {
    recetas, hornadas,
    nLotes: recetas.reduce((a, r) => a + r.nLotes, 0),
    horno: hornadas.reduce((a, h) => a + h.min, 0),
    panes: usadas.reduce((a, f) => a + f.cant, 0),
    sinDatos: usadas.filter(f => !(f.porBandeja > 0 && f.min > 0)),
    sinMasa: usadas.filter(f => !(f.masa > 0))
  };
}

// día en que hay que hornear: el día hábil anterior a la entrega (ni domingo ni feriado)
function phnHornearEl(entrega, feriados) {
  const p = String(entrega || '').slice(0, 10).split('-').map(Number);
  if (p.length < 3 || !p[0]) return '';
  const d = new Date(Date.UTC(p[0], p[1] - 1, p[2]));
  const iso = () => d.toISOString().slice(0, 10);
  do { d.setUTCDate(d.getUTCDate() - 1); } while (d.getUTCDay() === 0 || (feriados && feriados.has(iso())));
  return iso();
}

// ops: OP sin terminar · enlaces: op_pedidos · peds: { 'P<id>'|'R<id>': { num, cliente, entrega } }
// Con rango de entrega, la OP entra si alguno de sus pedidos cae en él (sin pedido, por su fecha de inicio).
function phnFilasOP(ops, enlaces, peds, feriados, desde, hasta) {
  return (ops || []).map(o => {
    const ligados = (enlaces || []).filter(e => e.orden_id === o.id).map(e => peds[e.pedido_tipo + e.pedido_id]
      || { num: e.pedido_num || 'pedido', cliente: '', entrega: '' });
    const entregas = ligados.map(p => String(p.entrega || '').slice(0, 10)).filter(Boolean).sort();
    if (desde || hasta) {
      const fechas = entregas.length ? entregas : [String(o.fecha_inicio || '').slice(0, 10)];
      if (!fechas.some(x => lppEnRango(x, desde, hasta))) return null;
    }
    const entrega = entregas[0] || '';
    return { op: o.numero, cod: String(o.producto_cod || '').toUpperCase(), nombre: o.producto_nombre || '', uds: Number(o.unidades) || 0,
             pedidos: ligados, entrega, hornear: entrega ? phnHornearEl(entrega, feriados) : String(o.fecha_inicio || '').slice(0, 10) };
  }).filter(Boolean);
}

// ── Programa del horno (los de Ingeniería Industrial) ──
let _phnProgStd = {};    // { cod: id del programa de su estándar vigente }
// lo escogido a mano manda (también «sin programa»); si no, el del estándar
function phnProgDe(cod) {
  const id = ((_phnCfg || {}).prog || {})[cod] ?? _phnProgStd[cod] ?? '';
  return id && typeof ihrPrograma === 'function' && ihrPrograma(id) ? String(id) : '';
}
// minutos de horno del programa (suma de sus pasos, redondeada hacia arriba)
function phnProgMin(id) {
  const p = id ? ihrPrograma(id) : null;
  return p ? Math.ceil(ihrBorradorDeFases(p.fases).pasos.reduce((a, x) => a + _ihrSegundos(x), 0) / 60) : 0;
}
const phnProgNombre = p => (p.numero == null ? '' : 'P' + p.numero + ' · ') + p.nombre;
// el programa escogido para un pan se le pone también a los de la lista que no tengan ninguno (se puede cambiar)
function phnPrograma(cod, id) {
  _phnCfg.prog = _phnCfg.prog || {};
  const otros = id ? _phnLista.filter(c => c !== cod && !phnProgDe(c)) : [];
  [cod, ...otros].forEach(c => { _phnCfg.prog[c] = id; delete _phnCfg.min[c]; });   // los minutos salen del programa
  _phnGuardar(); phnRender(); phnGuardarPlan();
}

// ── Cuándo voy a hornear ──
let _phnCuando = '';     // 'aaaa-mm-ddThh:mm'
const phnHora = d => d.getHours() + ':' + String(d.getMinutes()).padStart(2, '0');
const phnDia = d => d.toLocaleDateString('es-CR', { weekday: 'long', day: 'numeric', month: 'long' });
// horas en que entra y sale cada hornada, una detrás de otra
function phnHorario(cuando, hornadas) {
  let t = new Date(cuando || '').getTime();
  if (!t) return [];
  return hornadas.map(h => { const ini = new Date(t); t += h.min * 60000; return { entra: phnHora(ini), sale: phnHora(new Date(t)) }; });
}
function phnCuando(v) { _phnCuando = v || ''; phnResultado(); phnGuardarPlan(); }

// ── Lo escogido se guarda ──
// clave estable de una fila: la OP, o el pedido y el pan si todavía no tiene OP
function phnClave(x) { return x.op ? 'OP:' + x.op : 'P:' + ((x.pedidos[0] || {}).id || '') + ':' + x.cod; }

// foto de lo que hay en pantalla: lo marcado (con sus unidades) y las cantidades por pan
function phnFoto() {
  const sel = {};
  _phnSel.forEach(k => { const x = _phnOrigen[k]; if (x) sel[phnClave(x)] = { cod: x.cod, uds: x.uds }; });
  const cant = {};
  _phnLista.forEach(c => { cant[c] = Number(_phnCant[c]) || 0; });
  return { sel, cant, cuando: _phnCuando };
}

// aplica lo guardado a las filas de hoy. Lo que se puso de más se conserva; un pan cuyas filas
// marcadas ya no están (se horneó o se anuló la OP) sale de la lista.
function phnRecuperar(foto, origen) {
  const sel = new Set(), cant = {};
  const guardadas = Object.entries((foto || {}).sel || {});
  origen.forEach((x, k) => { if (guardadas.some(g => g[0] === phnClave(x))) sel.add(k); });
  Object.entries((foto || {}).cant || {}).forEach(([cod, n]) => {
    const mias = guardadas.filter(g => g[1].cod === String(cod).toUpperCase());
    const hoy = [...sel].filter(k => origen[k].cod === String(cod).toUpperCase());
    if (mias.length && !hoy.length) return;
    const extra = n - mias.reduce((a, g) => a + g[1].uds, 0);
    cant[cod] = Math.max(0, extra + hoy.reduce((a, k) => a + origen[k].uds, 0));
  });
  return { sel, cant };
}

async function phnLeerPlan() {
  let local = null;
  try { local = JSON.parse(localStorage.getItem(PHN_LS_PLAN) || 'null'); } catch (e) { /* sin almacenamiento */ }
  await _phnCola;
  try {
    const r = await pmDB.get('plan_hornada', {}, 'datos&id=eq.1');
    return (r && r[0] && r[0].datos) || local;
  } catch (e) {
    if (!/PGRST205|PGRST200|Could not find|42P01|404/.test(e.message)) console.warn('[phn] plan', e.message);
    return local;
  }
}

function phnGuardarPlan() {
  if (!_phnListo) return;
  const datos = Object.assign(phnFoto(), { cfg: _phnCfg });
  try { localStorage.setItem(PHN_LS_PLAN, JSON.stringify(datos)); } catch (e) { /* sin almacenamiento */ }
  clearTimeout(_phnEspera);
  _phnEspera = setTimeout(() => {
    _phnCola = _phnCola.then(() => pmDB.upsert('plan_hornada', { id: 1, datos, updated_at: new Date().toISOString() })).catch(e => {
      if (!_phnAviso) { _phnAviso = true; pmToast('Lo escogido quedó guardado solo en este equipo (falta correr sql_plan_hornada.sql o no hay conexión)', 'err', 8000); }
      console.warn('[phn] guardar', e.message);
    });
  }, 400);
}

// qué tan lleno va el horno en una hornada (las bandejas vacías cuentan con la capacidad del pan que más cabe)
function phnOcupacion(h, bandejas) {
  const panes = h.trays.reduce((a, b) => a + b.n, 0);
  const cupo = h.trays.reduce((a, b) => a + b.cap, 0) + Math.max(0, bandejas - h.trays.length) * Math.max(0, ...h.trays.map(b => b.cap));
  return { panes, cupo, caben: cupo - panes, pct: cupo > 0 ? Math.round(100 * panes / cupo) : 0, minPorPan: panes > 0 ? h.min / panes : 0 };
}
function phnAvisoHorno(h, bandejas) {
  const o = phnOcupacion(h, bandejas), porPan = o.minPorPan.toLocaleString('es-CR', { maximumFractionDigits: 1 });
  if (!(o.caben > 0)) return `<div style="font-size:12px;color:#15803d">✔ Horno lleno: ${o.panes} panes · ${porPan} min de horno por pan</div>`;
  return `<div style="font-size:13px;color:var(--red);font-weight:700">⚠️ Vas a prender el horno ${h.min} min por ${o.panes} pan${o.panes === 1 ? '' : 'es'} y caben ${o.cupo} (${o.pct} % lleno): ${porPan} min de horno por pan. Con la misma energía te entran ${o.caben} más.</div>`;
}

// ── Carga ─────────────────────────────────────────────────────
function _phnLeerCfg() {
  let c = {};
  try { c = JSON.parse(localStorage.getItem(PHN_LS) || '{}') || {}; } catch (e) { /* sin almacenamiento */ }
  return { bandejas: c.bandejas || 4, harina: c.harina || 4000, bandeja: c.bandeja || {}, masa: c.masa || {}, min: c.min || {}, prog: c.prog || {} };
}
function _phnGuardar() { try { localStorage.setItem(PHN_LS, JSON.stringify(_phnCfg)); } catch (e) { /* sin almacenamiento */ } }

async function phnInit() {
  _phnListo = false;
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
  phnCargarProgramas();
  await phnTraerPedidos(true);   // al entrar se ve lo pendiente con lo que ya estaba escogido
}

// harina por gramo de masa (sin rellenos ni coberturas)
function phnHarinaPorGramo(code) {
  try {
    const r = _exRecPorCodigo(code), m = r ? _exMasaBase(r) : 0;
    if (!(m > 0)) return 0;
    return exHojas(exExpandir(r).filter(n => n.tipo !== 'addon')).filter(h => EX_HARINA_RE.test(h.n)).reduce((a, h) => a + h.g, 0) / m;
  } catch (e) { console.warn('[phn] harina', code, e.message); return 0; }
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
  phnRender(); phnGuardarPlan();
}
function phnQuitar(cod) {
  _phnSel.forEach(k => { if (_phnOrigen[k].cod === String(cod).toUpperCase()) _phnSel.delete(k); });
  _phnLista = _phnLista.filter(c => c !== cod); delete _phnCant[cod]; phnRender(); phnGuardarPlan();
}

async function phnCargarProgramas() {
  try {
    await ihrCargar();
    const std = await pmDB.get('ing_estandar', {}, 'producto_cod,programa_horno_id&estado=eq.vigente');
    _phnProgStd = {};
    (std || []).forEach(x => { if (x.programa_horno_id) _phnProgStd[String(x.producto_cod).toUpperCase()] = x.programa_horno_id; });
    phnRender();
  } catch (e) { console.warn('[phn] programas', e.message); }
}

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

// Lo que falta hornear: las órdenes de producción sin terminar (con su pedido) y los pedidos que aún no tienen OP
async function phnTraerPedidos(alEntrar) {
  try {
    let estado = 'Pedido';
    try { const es = await pmDB.get('estados_pedido', {}, 'nombre,orden&order=orden.asc&limit=1'); if (es && es[0]) estado = es[0].nombre; } catch (e) { /* 'Pedido' */ }
    const opcional = q => q.catch(e => {
      if (/PGRST205|PGRST200|Could not find|42P01|404/.test(e.message)) return [];
      throw e;
    });
    const [pedidos, promos, prods, enlaces, ops, excep] = await Promise.all([
      pmDB.get('pedidos', {}, `id,numero_pedido,fecha_entrega,cliente_nom,tipo,status,pedido_lineas(producto_id,cantidad)&status=in.(${[estado, 'Por producir prepagado'].map(x => '"' + x + '"').map(encodeURIComponent).join(',')})&limit=1000`),
      pmDB.get('pedido_promo', {}, 'id,titulo,cliente_id,fecha_entrega,estado,pedido_promo_det(producto_id,cantidad)&estado=eq.confirmado&limit=1000'),
      pmDB.get('productos_terminados', {}),
      opcional(pmDB.get('op_pedidos', {}, 'orden_id,pedido_tipo,pedido_id,pedido_num,producto_cod,unidades,op_ordenes(numero,estado)&limit=5000')),
      opcional(pmDB.get('op_ordenes', {}, 'id,numero,estado,producto_cod,producto_nombre,unidades,fecha_inicio&estado=not.in.(terminada,anulada)&order=numero.asc&limit=1000')),
      pmDB.get('mps_excepciones', {}).catch(() => [])
    ]);
    // pedidos ligados a esas OP, en cualquier estatus
    const abiertas = new Set((ops || []).map(o => o.id));
    const ids = t => [...new Set((enlaces || []).filter(e => e.pedido_tipo === t && abiertas.has(e.orden_id)).map(e => e.pedido_id))];
    const peds = {};
    (promos || []).forEach(o => { peds['R' + o.id] = { num: 'PRM · ' + (o.titulo || 'promocional'), cliente: '', entrega: o.fecha_entrega }; });
    if (ids('P').length) {
      (await pmDB.get('pedidos', {}, `id,numero_pedido,cliente_nom,fecha_entrega&id=in.(${ids('P').join(',')})`) || [])
        .forEach(o => { peds['P' + o.id] = { num: o.numero_pedido || 'sin número', cliente: o.cliente_nom || '', entrega: o.fecha_entrega }; });
    }
    // feriado = fecha sin entrega en los tres canales
    const porFecha = {};
    (excep || []).forEach(x => { (porFecha[x.fecha] = porFecha[x.fecha] || new Set()).add(x.canal); });
    const feriados = new Set(Object.keys(porFecha).filter(f => porFecha[f].size >= 3));

    _phnOrigen = phnFilasOP(ops, enlaces, peds, feriados, '', '');   // el rango solo filtra lo que se ve
    const R = lppConstruir(pedidos || [], promos || [], prods || [], null, {}, '', '', null, lppSoloPendiente(lppCobertura(enlaces)));
    R.panes.forEach(g => g.pedidos.forEach(p => _phnOrigen.push({
      op: '', cod: String(g.cod).toUpperCase(), nombre: g.nombre, uds: p.uds, pedidos: [p], entrega: p.entrega, hornear: phnHornearEl(p.entrega, feriados)
    })));
    _phnOrigen.sort((a, b) => (a.hornear || '9999').localeCompare(b.hornear || '9999') || a.cod.localeCompare(b.cod) || a.op.localeCompare(b.op));

    // nada entra solo: queda marcado lo que ya se había escogido
    const foto = _phnListo ? phnFoto() : await phnLeerPlan();
    if (!_phnListo && foto && foto.cfg) { _phnCfg = Object.assign(_phnLeerCfg(), foto.cfg); _phnGuardar(); }
    const r = phnRecuperar(foto, _phnOrigen);
    _phnCuando = (foto && foto.cuando) || '';
    _phnSel = r.sel; _phnCant = {}; _phnLista = [];
    Object.keys(r.cant).forEach(c => { if (_phnItems.some(i => i.cod === c)) { _phnLista.push(c); _phnCant[c] = r.cant[c]; } });
    _phnListo = true;
    phnRender();
    if (!alEntrar) pmToast(_phnOrigen.length ? 'Marca lo que vas a hornear' : 'No hay pan pendiente de hornear', _phnOrigen.length ? 'ok' : 'err');
  } catch (e) { pmToast('No pude leer órdenes y pedidos: ' + e.message, 'err', 8000); }
}

// marcar o desmarcar suma o resta sus unidades; lo que se haya puesto de más a mano se conserva
function phnSumar(k, si) {
  const x = _phnOrigen[k];
  if (!x || _phnSel.has(k) === si) return;
  const it = _phnItems.find(i => String(i.cod).toUpperCase() === x.cod);
  if (!it) { pmToast('El pan ' + x.cod + ' no está en la lista de panes', 'err'); return; }
  if (si) _phnSel.add(k); else _phnSel.delete(k);
  _phnCant[it.cod] = Math.max(0, (Number(_phnCant[it.cod]) || 0) + (si ? x.uds : -x.uds));
  if (_phnCant[it.cod] > 0) { if (!_phnLista.includes(it.cod)) _phnLista.push(it.cod); }
  else { _phnLista = _phnLista.filter(c => c !== it.cod); delete _phnCant[it.cod]; }
}
function phnElegir(k, si) { phnSumar(k, si); phnRender(); phnGuardarPlan(); }
function phnElegirTodos(si) { _phnOrigen.forEach((x, k) => { if (!si || phnEnVista(x)) phnSumar(k, si); }); phnRender(); phnGuardarPlan(); }
// el rango de entrega filtra la tabla; lo marcado se ve siempre
function phnEnVista(x) {
  const v = id => (document.getElementById(id) || {}).value || '';
  return lppEnRango(x.entrega, v('phn-desde'), v('phn-hasta'));
}

// soloElegidas: para imprimir
function phnOrigenHtml(soloElegidas) {
  if (!_phnOrigen.length || (soloElegidas && !_phnSel.size)) return '';
  const hoy = new Date().toLocaleDateString('en-CA');
  return `<div class="card" id="phn-origen" style="overflow-x:auto"><b>${soloElegidas ? 'Lo escogido para hornear' : 'Escoge lo que vas a hornear'}</b>
    ${soloElegidas ? '' : `<button class="btn btn-out btn-sm" onclick="phnElegirTodos(true)">Marcar todo</button> <button class="btn btn-out btn-sm" onclick="phnElegirTodos(false)">Desmarcar</button>`}
    <table style="width:100%;font-size:12px;border-collapse:collapse;margin-top:6px"><thead><tr style="text-align:left">
      <th></th><th>Hornear a más tardar</th><th>Orden</th><th>Pan</th><th style="text-align:right">Ud</th><th>Pedido</th><th>Entrega</th></tr></thead><tbody>
    ${_phnOrigen.map((x, k) => (soloElegidas ? !_phnSel.has(k) : !_phnSel.has(k) && !phnEnVista(x)) ? '' : `<tr style="border-top:1px solid rgba(128,128,128,.3)">
      <td>${soloElegidas ? '✔' : `<input type="checkbox" style="width:auto" ${_phnSel.has(k) ? 'checked' : ''} onchange="phnElegir(${k},this.checked)">`}</td>
      <td${x.hornear && x.hornear < hoy ? ' style="color:var(--red)"' : ''}><b>${x.hornear ? lppFecha(x.hornear) : 'sin fecha'}</b></td>
      <td>${x.op ? pmEsc(x.op) : '<i>sin OP</i>'}</td><td>${pmEsc(x.cod)} · ${pmEsc(x.nombre)}</td><td style="text-align:right">${lppUd(x.uds)}</td>
      <td>${x.pedidos.length ? x.pedidos.map(p => pmEsc(p.num + (p.cliente ? ' · ' + p.cliente : ''))).join('<br>') : '<i>sin pedido</i>'}</td>
      <td>${x.entrega ? lppFecha(x.entrega) : '—'}</td></tr>`).join('')}
    </tbody></table></div>`;
}

// ── Pantalla ──────────────────────────────────────────────────
function _phnFilas() {
  return _phnItems.filter(i => _phnLista.includes(i.cod)).map(i => ({
    cod: i.cod, nombre: i.nombre, receta: phnBase(i.receta, _exRecPorCodigo), hpg: phnHarinaPorGramo(i.receta), cant: Number(_phnCant[i.cod]) || 0,
    porBandeja: _phnCfg.bandeja[i.cod] ?? phnBandejaDefecto(i.nombre, i.peso),
    masa: _phnCfg.masa[i.cod] ?? phnMasaReceta(i),
    prog: phnProgDe(i.cod),
    min: _phnCfg.min[i.cod] ?? (phnProgMin(phnProgDe(i.cod)) || (_phnTiempos[i.cod] || {}).horno || phnMinDefecto(i.nombre))
  }));
}

function phnCant(cod, v) { _phnCant[cod] = Math.max(0, Math.floor(Number(v) || 0)); phnResultado(); phnGuardarPlan(); }
function phnAjuste(campo, v, cod) {
  const n = Math.max(0, Math.floor(Number(v) || 0));
  if (cod) _phnCfg[campo][cod] = n; else _phnCfg[campo] = n;
  _phnGuardar(); phnResultado(); phnGuardarPlan();
}
function phnLimpiar() { _phnLista = []; _phnCant = {}; _phnSel = new Set(); _phnCuando = ''; phnRender(); phnGuardarPlan(); }
function phnOrden(v) { pmOrdenSet('planhornada', v); phnRender(); }

function phnRender() {
  const out = document.getElementById('phn-cuerpo');
  if (!out) return;
  const so = document.getElementById('phn-orden'); if (so) so.value = pmOrdenGet('planhornada', 'codigo');
  const ordenar = l => pmOrdenarProds(l, pmOrdenGet('planhornada', 'codigo'), f => f.cod, f => f.nombre);
  const filas = ordenar(_phnFilas());
  const num = (val, on) => `<input type="number" min="0" step="1" inputmode="numeric" value="${val || ''}" oninput="${on}" style="width:100%">`;
  const campo = (rot, val, on) => `<div style="flex:1;min-width:70px"><label>${rot}</label>${num(val, on)}</div>`;
  out.innerHTML = phnOrigenHtml() + `
    <div class="card">
      <label>Agregar pan a la lista</label>
      <div style="display:flex;gap:8px"><select id="phn-nuevo" style="flex:1;min-width:0">${ordenar(_phnItems.filter(i => !_phnLista.includes(i.cod))).map(i => `<option value="${pmEsc(i.cod)}">${pmEsc(i.cod)} · ${pmEsc(i.nombre)}</option>`).join('')}</select>
        <button class="btn btn-gold" onclick="phnAgregar()">➕ Agregar</button></div>
      ${filas.map(f => `<div style="border-top:1px solid rgba(128,128,128,.3);margin-top:10px;padding-top:8px">
        <div style="display:flex;justify-content:space-between;gap:8px;align-items:center"><b style="font-size:13px">${pmEsc(f.cod)} · ${pmEsc(f.nombre)}</b>
          <button class="btn btn-out btn-sm" onclick="phnQuitar('${pmEsc(f.cod)}')">✕</button></div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          ${campo('Cantidad a hornear', f.cant, `phnCant('${pmEsc(f.cod)}',this.value)`)}
          ${campo('Masa por pan con merma (g)', f.masa, `phnAjuste('masa',this.value,'${pmEsc(f.cod)}')`)}
          ${campo('Por bandeja', f.porBandeja, `phnAjuste('bandeja',this.value,'${pmEsc(f.cod)}')`)}
          ${campo('Minutos horno', f.min, `phnAjuste('min',this.value,'${pmEsc(f.cod)}')`)}
        </div>
        <label style="font-size:11px;color:var(--cream2);display:block;margin-top:4px">Programa de horno<br><select style="max-width:100%" onchange="phnPrograma('${pmEsc(f.cod)}',this.value)"><option value="">— Sin programa —</option>${(typeof _ihrProgs === 'undefined' ? [] : _ihrProgs).map(p => `<option value="${pmEsc(p.id)}"${String(p.id) === f.prog ? ' selected' : ''}>${pmEsc(phnProgNombre(p))} · ${phnProgMin(p.id)} min</option>`).join('')}</select></label><div id="phn-est-${pmEsc(f.cod)}" style="font-size:12px;margin-top:4px"></div></div>`).join('')}
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px;align-items:flex-end">
        <label style="font-size:11px;color:var(--cream2);display:block">Voy a hornear (día y hora)<br><input type="datetime-local" value="${pmEsc(_phnCuando)}" onchange="phnCuando(this.value)"></label>
        ${campo('Número de bandejas del horno', _phnCfg.bandejas, "phnAjuste('bandejas',this.value)")}
        ${campo('Harina máx. por lote (g)', _phnCfg.harina, "phnAjuste('harina',this.value)")}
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
  const filas = _phnFilas(), P = phnPlanear(filas, _phnCfg.bandejas, _phnCfg.harina);
  filas.forEach(f => {
    const e = document.getElementById('phn-est-' + f.cod);
    if (!e) return;
    const falta = phnFalta(f);
    e.style.color = falta.length ? 'var(--red)' : 'var(--cream2)';
    e.textContent = falta.length ? '⚠️ Falta: ' + falta.join(', ')
      : `✔ ${f.cant} panes en ${Math.ceil(f.cant / f.porBandeja)} bandeja(s) · ${f.min} min`;
    // lo pedido es solo referencia: cuánto se hornea lo decide quien planifica
    const req = _phnOrigen.filter((x, k) => _phnSel.has(k) && x.cod === String(f.cod).toUpperCase()).reduce((a, x) => a + x.uds, 0);
    if (req > 0) e.textContent = `Requerido: ${lppUd(req)}${f.cant > req ? ' · de más: ' + lppUd(f.cant - req) : f.cant < req ? ' · faltan: ' + lppUd(req - f.cant) : ''} · ` + e.textContent;
  });
  if (!P.panes) { out.innerHTML = '<div class="card" style="font-size:13px;color:var(--cream2)">Agrega los panes y escribe las cantidades, o tráelos de las órdenes y pedidos.</div>'; return; }
  const usadas = filas.filter(f => f.cant > 0);
  const t = c => _phnTiempos[c] || {};
  const sinRuta = usadas.filter(f => !_phnTiempos[f.cod]).map(f => f.cod);
  const hm = m => `${Math.floor(Math.round(m) / 60)} h ${Math.round(m) % 60} min`;
  const avisos = [];
  if (P.sinDatos.length) avisos.push('Faltan "por bandeja" o "minutos" (no entran en las hornadas): ' + P.sinDatos.map(f => f.cod).join(', '));
  if (P.sinMasa.length) avisos.push('Falta la masa por pan (los lotes salen cortos): ' + P.sinMasa.map(f => f.cod).join(', '));
  if (!(_phnCfg.bandejas > 0)) avisos.push('Falta el número de bandejas.');
  const horario = phnHorario(_phnCuando, P.hornadas);
  out.innerHTML = `
    <div class="card" id="phn-hoja">
      ${_phnCuando ? `<div style="font-weight:700;font-size:16px;margin-bottom:4px">🔥 Horneo: ${pmEsc(phnDia(new Date(_phnCuando)))}, ${phnHora(new Date(_phnCuando))}</div>` : ''}
      <div style="font-weight:700;font-size:15px">${P.panes} panes · ${P.nLotes} lote${P.nLotes === 1 ? '' : 's'} · ${P.hornadas.length} hornada${P.hornadas.length === 1 ? '' : 's'}</div>
      ${avisos.map(a => `<div style="color:var(--red);font-size:12px;margin-top:4px">${pmEsc(a)}</div>`).join('')}
      <div style="margin-top:8px"><b>Lotes de batidora (hasta ${lppGr(_phnCfg.harina)} de harina)</b>
      ${P.recetas.map(r => `<div style="font-size:12px">${pmEsc(r.receta)} (${pmEsc(r.cods.join(', '))}): <b>${r.nLotes} lote${r.nLotes === 1 ? '' : 's'}</b> · masa ${lppGr(r.masa)}${r.sinHarina ? '' : ' · harina ' + lppGr(r.harina)}</div>`).join('')}</div>
      ${P.hornadas.map((h, i) => {
        const libres = _phnCfg.bandejas - h.trays.length;
        return `<div style="margin-top:10px;break-inside:avoid"><b>Hornada ${i + 1}${h.prog ? ' · ' + pmEsc(phnProgNombre(ihrPrograma(h.prog))) : ''} · ${h.min} min${horario[i] ? ` · entra ${horario[i].entra}, sale ${horario[i].sale}` : ''}</b>${phnAvisoHorno(h, _phnCfg.bandejas)}
        ${h.trays.map((b, j) => `<div style="font-size:12px">Bandeja ${j + 1}: <b>${b.n}</b> × ${pmEsc(b.cod)} · ${pmEsc(b.nombre)}${b.n < b.cap ? ` <i>(caben ${b.cap - b.n} más)</i>` : ''}</div>`).join('')}
        ${libres > 0 ? `<div style="font-size:12px"><i>${libres} bandeja${libres === 1 ? '' : 's'} libre${libres === 1 ? '' : 's'}</i></div>` : ''}</div>`;
      }).join('')}
      ${[...new Set(P.hornadas.map(h => h.prog).filter(Boolean))].map(id => `<div class="phn-prog" style="margin-top:10px;font-size:12px;break-inside:avoid;overflow-x:auto"><b>Programa de horno ${pmEsc(phnProgNombre(ihrPrograma(id)))}</b>
        <style>.phn-prog table{border-collapse:collapse}.phn-prog td,.phn-prog th{border:1px solid #999;padding:2px 6px;text-align:center}</style>${ihrFasesHtml(ihrPrograma(id))}</div>`).join('')}
      <div style="margin-top:10px;font-size:12px"><b>Tiempos aproximados</b><br>
        Horno: ${hm(P.horno)}
        ${sinRuta.length ? `<br><i>Sin ruta de tiempos: ${pmEsc(sinRuta.join(', '))}</i>` : `<br>
        Trabajo de lotes (sin esperas de reposo): ${hm(P.recetas.reduce((a, r) => a + r.nLotes * Math.max(0, ...r.cods.map(c => t(c).lote || 0)), 0))}<br>
        Trabajo por pieza (formado y empaque): ${hm(usadas.reduce((a, f) => a + f.cant * (t(f.cod).pieza || 0), 0))}`}</div>
    </div>
    <button class="btn btn-gold" onclick="phnImprimir()">🖨 Imprimir</button>`;
}

// «Hornada OP-0127 OP-0128 del 03-01-2027»: las órdenes escogidas y el día del horneo
function phnNombreArchivo() {
  const ops = [...new Set([..._phnSel].map(k => (_phnOrigen[k] || {}).op).filter(Boolean))].sort();
  const f = _phnCuando ? new Date(_phnCuando) : new Date(), z = n => String(n).padStart(2, '0');
  return 'Hornada ' + (ops.length ? (ops.length > 3 ? ops[0] + ' a ' + ops[ops.length - 1] : ops.join(' ')) + ' ' : '') + 'del ' + z(f.getDate()) + '-' + z(f.getMonth() + 1) + '-' + f.getFullYear();
}

function phnImprimir() {
  const h = document.getElementById('phn-hoja');
  if (!h) return;
  const w = window.open('', '_blank');
  if (!w) { pmToast('Permite las ventanas emergentes para imprimir', 'err'); return; }
  w.document.write(`<!doctype html><meta charset="utf-8"><title>${pmEsc(phnNombreArchivo())}</title><body style="font-family:Arial,sans-serif;color:#111"><h2>Plan de hornada</h2>${phnOrigenHtml(true)}${h.innerHTML}</body>`);
  w.document.close(); w.focus(); w.print();
}
