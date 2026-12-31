// cocinero.js — PRODUCCIÓN ▸ RESTAURANTE: HOJA DEL COCINERO (prefijo cck)
//
// PARA QUÉ: el cocinero (comida: hallacas, etc.) ve los pedidos que llevan Comida y genera una hoja con la receta
//   en GRAMOS. La hoja se escala cambiando los gramos que se quieren obtener: la receta recalcula todo
//   considerando la merma (mismo motor de la explosión: exCalcular).
// COMANDA: por defecto es una hoja por pedido (por cliente). Si se marca «Juntar en un solo lote» y se escogen
//   varios pedidos, sale una hoja por plato con la suma de todos y abajo el reparto por cliente.
// GRAMOS A OBTENER: por defecto unidades × peso de venta del maestro; el cocinero lo puede cambiar por gramos.
// Solo LEE: no escribe nada. Depende de explosion.js (exCalcular, _exItems) y de las recetas cargadas.

let _cckPedidos = [];
let _cckSel = new Set();
let _cckJuntar = false;
let _cckGramos = {};     // clave de bloque → gramos a obtener escritos a mano
let _cckReq = 0;

const CCK_ESTADOS = ['Pedido', 'En proceso', 'Por producir prepagado', 'En proceso prepagado'];

// Ingredientes que en la receta son SIMBÓLICOS (no pesan, para no contar en el peso de venta) pero el cocinero
// necesita ver en cantidad real. gUd = gramos reales por unidad obtenida; nota = cómo se usa.
const CCK_PSEUDO = [
  { re: /hojas? de pl[aá]tano/i, gUd: 80, nota: '2 hojas + 1 tira auxiliar (≈30 × 30 cm) por hallaca' },
  { re: /pabilo/i, mUd: 1.5, gPorM: 30 / 35, nota: '1,5 m por hallaca (30 g rinden 35 m)' }
];
function _cckPseudo(nombre) { return CCK_PSEUDO.find(x => x.re.test(String(nombre || ''))) || null; }

function _cckF(x) { return Number(x).toLocaleString('es-CR', { minimumFractionDigits: 0, maximumFractionDigits: 1 }); }

async function cckInit() { await cckCargar(); }

// Abre la pantalla del cocinero con esos pedidos ya marcados (desde la hoja del cocinero HP-xxxx).
function cckAbrirCon(ids) {
  _cckSel = new Set(ids || []);
  ['cck-desde', 'cck-hasta'].forEach(x => { const el = document.getElementById(x); if (el) el.value = ''; });
  showTab('pg-cocinero');
}

async function cckCargar() {
  const req = ++_cckReq;
  const out = document.getElementById('cck-lista');
  if (out) out.innerHTML = '<div style="color:var(--cream2);font-size:13px">Cargando pedidos con Comida…</div>';
  try {
    if (typeof restCargarSb === 'function' && !(G.tiposRestaurante || []).length) { try { await restCargarSb(); } catch (e) { console.warn('[cck] restCargarSb', e.message); } }
    if (pmDB.disponible() && typeof _sbRecCache !== 'undefined' && !_sbRecCache && typeof _sbCosteoCargar === 'function') {
      try { await _sbCosteoCargar(); } catch (e) { console.warn('[cck] recetas', e.message); }
    }
    const st = CCK_ESTADOS.map(x => encodeURIComponent('"' + x + '"')).join(',');
    const sel = 'id,numero_pedido,fecha_entrega,cliente_nom,status,pedido_lineas(producto_id,cantidad)';
    const rows = await pmDB.get('pedidos', {}, `${sel}&status=in.(${st})&order=fecha_entrega.asc&limit=1000`);
    // Las líneas guardan el id de Supabase; el catálogo de Comida se identifica por código (C001).
    if (typeof _sbProdEnsureMap === 'function') {
      const inv = _sbProdMapInv || {};
      await _sbProdEnsureMap((rows || []).some(o => (o.pedido_lineas || []).some(l => !inv[l.producto_id])));
    }
    if (req !== _cckReq) return;
    const codDe = id => (typeof _sbProdMapInv !== 'undefined' && _sbProdMapInv && _sbProdMapInv[id]) || id;
    _cckPedidos = (rows || []).map(o => ({
      id: o.id, num: o.numero_pedido || 'sin número', cli: o.cliente_nom || '', entrega: o.fecha_entrega || '', status: o.status,
      lineas: (o.pedido_lineas || []).map(l => ({ pid: codDe(l.producto_id), cant: Number(l.cantidad) || 0 })).filter(l => pmGetRest(l.pid))
    })).filter(o => o.lineas.length);
    _cckSel = new Set([..._cckSel].filter(id => _cckPedidos.some(o => o.id === id)));
    cckRender();
  } catch (e) {
    if (req !== _cckReq) return;
    if (out) out.innerHTML = `<div style="color:var(--red);font-size:13px">No se pudieron cargar los pedidos: ${pmEsc(e.message)}</div>`;
  }
}

function _cckVisibles() {
  const d = (document.getElementById('cck-desde') || {}).value || '';
  const h = (document.getElementById('cck-hasta') || {}).value || '';
  return _cckPedidos.filter(o => {
    const e = String(o.entrega || '').slice(0, 10);
    if (e && d && e < d) return false;
    if (e && h && e > h) return false;
    return true;
  });
}

function cckRender() {
  const lista = _cckVisibles();
  const out = document.getElementById('cck-lista');
  if (out) {
    out.innerHTML = lista.length ? `<table class="rep-tbl"><thead><tr>
        <th style="width:34px"></th><th>Pedido</th><th>Cliente</th><th>Entrega</th><th>Platos</th><th>Estado</th></tr></thead><tbody>` +
      lista.map(o => `<tr>
        <td><input type="checkbox" ${_cckSel.has(o.id) ? 'checked' : ''} onchange="cckMarcar(${JSON.stringify(o.id)},this.checked)"></td>
        <td style="font-family:'DM Mono',monospace">${pmEsc(o.num)}</td>
        <td style="font-weight:600">${pmEsc(o.cli)}</td>
        <td>${o.entrega ? pmFmtDateShort(String(o.entrega).slice(0, 10)) : '—'}</td>
        <td>${o.lineas.map(l => `${_cckF(l.cant)} × ${pmEsc(pmNombreRest(l.pid))}`).join('<br>')}</td>
        <td>${pmEsc(o.status)}</td></tr>`).join('') + '</tbody></table>'
      : '<div class="ph" style="padding:12px 0"><span class="ph-icon">🍽️</span>No hay pedidos con Comida por preparar en ese rango</div>';
  }
  cckHojas();
}

function cckMarcar(id, on) { if (on) _cckSel.add(id); else _cckSel.delete(id); cckHojas(); }
function cckTodos(on) { _cckVisibles().forEach(o => { if (on) _cckSel.add(o.id); else _cckSel.delete(o.id); }); cckRender(); }
function cckJuntar(on) { _cckJuntar = !!on; cckHojas(); }
function cckSetGramos(clave, v) {
  const n = parseFloat(String(v).replace(',', '.'));
  if (n > 0) _cckGramos[clave] = n; else delete _cckGramos[clave];
  cckHojas();
}
function cckRestablecer() { _cckGramos = {}; cckHojas(); }

// ── Armado de grupos: una hoja por pedido, o un lote con los pedidos juntos ──
function _cckGrupos() {
  const sel = _cckPedidos.filter(o => _cckSel.has(o.id));
  if (!sel.length) return [];
  const agrupar = (id, titulo, peds) => {
    const m = new Map();
    peds.forEach(o => o.lineas.forEach(l => {
      const x = m.get(l.pid) || { pid: l.pid, uds: 0, reparto: [] };
      x.uds += l.cant;
      x.reparto.push({ cli: o.cli, num: o.num, entrega: o.entrega, cant: l.cant });
      m.set(l.pid, x);
    }));
    return { id, titulo, peds, platos: [...m.values()] };
  };
  if (_cckJuntar && sel.length > 1) return [agrupar('LOTE', 'Lote: ' + sel.length + ' pedidos juntos', sel)];
  return sel.map(o => agrupar('P' + o.id, o.cli + ' · ' + o.num + (o.entrega ? ' · entrega ' + pmFmtDateShort(String(o.entrega).slice(0, 10)) : ''), [o]));
}

function _cckFilas(nodos, nivel, uds) {
  let h = '';
  (nodos || []).forEach(nd => {
    const pad = nivel ? ` style="padding-left:${nivel * 16}px"` : '';
    const ps = _cckPseudo(nd.n);
    if (nd.tipo === 'ing' && ps) {
      const cant = ps.gUd ? `${_cckF(ps.gUd * uds)} g` : ps.mUd ? `${_cckF(ps.mUd * uds)} m (≈ ${_cckF(ps.mUd * uds * ps.gPorM)} g)` : '—';
      h += `<tr><td${pad}>${pmEsc(nd.n)} <span style="font-size:11px;color:var(--cream2)">· ${pmEsc(ps.nota)}</span></td><td class="n">${cant}</td></tr>`;
    } else if (nd.tipo === 'ing') {
      h += `<tr><td${pad}>${pmEsc(nd.n)}</td><td class="n">${_cckF(nd.g)} g</td></tr>`;
    } else {
      const hijos = nd.hijos || [];
      const soloSimb = hijos.length > 0 && hijos.every(x => x.tipo === 'ing' && _cckPseudo(x.n));
      h += `<tr class="grp"><td${pad}><b>${pmEsc(nd.n)}</b></td><td class="n"><b>${soloSimb ? '' : _cckF(nd.g) + ' g'}</b></td></tr>`;
      h += _cckFilas(hijos, nivel + 1, uds);
    }
  });
  return h;
}

function _cckBloque(g, pl, imprimir) {
  const item = _exItems().find(i => i.key === 'C:' + pl.pid);
  const nombre = pmNombreRest(pl.pid);
  if (!item || !item.recCode) return `<div class="card"><b>${pmEsc(nombre)}</b> — sin receta ligada, no se puede escalar.</div>`;
  const pesoU = _exPesoDefecto(item);
  const clave = g.id + '|' + pl.pid;
  const porDefecto = pesoU > 0 ? Math.round(pl.uds * pesoU * 10) / 10 : 0;
  const gramos = _cckGramos[clave] > 0 ? _cckGramos[clave] : porDefecto;
  const d = gramos > 0 ? exCalcular(item, gramos, 1) : null;
  if (!d) return `<div class="card"><b>${pmEsc(nombre)}</b> — no se pudo calcular la receta.</div>`;
  const total = d.gMezcla + (d.gAddons || 0) + (d.gPintura || 0);
  const udsEq = pesoU > 0 ? gramos / pesoU : 0;
  const manual = _cckGramos[clave] > 0 && Math.abs(gramos - porDefecto) > 0.05;
  const entrada = imprimir
    ? `<b>${_cckF(gramos)} g</b>`
    : `<input type="number" min="1" step="any" value="${gramos}" style="width:120px" onchange="cckSetGramos(${JSON.stringify(clave)},this.value)"> g`;
  const reparto = pl.reparto.length > 1 || _cckJuntar
    ? `<div style="font-size:12px;margin:6px 0">Reparto: ${pl.reparto.map(r => `${pmEsc(r.cli)} (${_cckF(r.cant)})`).join(' · ')}</div>` : '';
  return `
  <div class="card" style="margin-bottom:12px;page-break-inside:avoid">
    <div style="font-family:'Playfair Display',serif;font-size:17px;font-weight:700">${pmEsc(nombre)} <span style="font-size:12px;color:var(--cream2)">· ${pmEsc(d.r.name || d.r.code || '')}</span></div>
    <div style="margin:6px 0;font-size:13px">Pedido: <b>${_cckF(pl.uds)}</b> ud · peso de venta ${_cckF(pesoU)} g</div>
    ${reparto}
    <div style="margin:8px 0;font-size:14px">Gramos a obtener: ${entrada}
      <span style="font-size:12px;color:var(--cream2)">≈ ${_cckF(udsEq)} ud${manual ? ' · cambiado a mano' : ''}</span></div>
    <table class="rep-tbl"><thead><tr><th>Ingrediente</th><th style="text-align:right">Cantidad</th></tr></thead><tbody>
      ${_cckFilas(d.arbol, 0, udsEq)}
      <tr class="tot"><td>Total a preparar sin envoltura (con merma ${_cckF(d.merma)} %)</td><td class="n">${_cckF(total)} g</td></tr>
    </tbody></table>
    ${d.r.notes ? `<div style="margin-top:8px;font-size:12px;white-space:pre-wrap"><b>Procedimiento</b>\n${pmEsc(d.r.notes)}</div>` : ''}
  </div>`;
}

function _cckHojasHTML(imprimir) {
  const grupos = _cckGrupos();
  if (!grupos.length) return '';
  return grupos.map(g => `
    <div style="margin-bottom:18px">
      <div style="font-family:'Playfair Display',serif;font-size:19px;font-weight:900;padding:8px 12px;border-left:4px solid var(--gold,#c8922a);margin-bottom:8px">🍽️ ${pmEsc(g.titulo)}</div>
      ${g.platos.map(pl => _cckBloque(g, pl, imprimir)).join('')}
    </div>`).join('');
}

function cckHojas() {
  const el = document.getElementById('cck-hojas');
  if (!el) return;
  const h = _cckHojasHTML(false);
  el.innerHTML = h || '<div class="ph" style="padding:12px 0"><span class="ph-icon">👆</span>Marca uno o más pedidos para generar la hoja del cocinero</div>';
  const btn = document.getElementById('cck-print');
  if (btn) btn.disabled = !h;
}

function cckImprimir() {
  const h = _cckHojasHTML(true);
  if (!h) { pmToast('Marca al menos un pedido', 'err'); return; }
  const w = window.open('', '_blank', 'width=900,height=1000');
  if (!w) { pmToast('El navegador bloqueó la ventana de impresión', 'err'); return; }
  w.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Hoja del cocinero</title>
    <style>@page{size:letter;margin:1.2cm}body{font-family:Arial,sans-serif;font-size:13px;color:#000;padding:14px}
    .card{border:1px solid #999;border-radius:6px;padding:10px;margin-bottom:12px}
    table{width:100%;border-collapse:collapse}th,td{border-bottom:1px solid #ccc;padding:4px 6px;text-align:left}
    td.n,th[style]{text-align:right}tr.grp td{background:#f3f3f3}tr.tot td{font-weight:bold;border-top:2px solid #000}
    .tb{margin-bottom:12px}@media print{.tb{display:none}}</style></head><body>
    <div class="tb"><button onclick="window.print()">🖨 Imprimir / guardar PDF</button></div>
    <h2>Hoja del cocinero · ${pmEsc(new Date().toLocaleDateString('es-CR'))}</h2>${h}</body></html>`);
  w.document.close();
}
