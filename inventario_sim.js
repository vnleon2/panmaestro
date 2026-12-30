// inventario_sim.js — DISPONIBILIDAD PARA PLANEAR (prefijo invs)
//
// PARA QUÉ: escoger uno o varios productos con una cantidad y ver, antes de comprometerse, qué material falta o sobra.
// CÁLCULO: unidades × peso del maestro, explotado con la misma regla de la hoja del panadero (la merma se aplica una sola
//   vez, en la receta que se formula, y cubre también los rellenos). Se compara con el saldo de la bodega menos lo
//   reservado en OP abiertas. Vive como segunda vista de «Requerimiento vs inventario».
// Solo LEE: no escribe nada.

let _invs = { filas: [{ key: '', uds: '' }] };

// Explota los productos escogidos. Devuelve { req: Map nombre → { nombre, g }, problemas: [], n, uds }
function invsRequerido(filas, items) {
  const req = new Map(), problemas = [];
  let n = 0, uds = 0;
  filas.forEach((f, i) => {
    const u = Number(f.uds) || 0, item = items.find(x => x.key === f.key);
    if (!item || !(u > 0)) return;
    const r = item.recCode ? _exRecPorCodigo(item.recCode) : null, peso = _exPesoDefecto(item);
    const base = r ? _exMasaBase(r) + _exAddBase(r) : 0;
    if (!r || !(base > 0) || !(peso > 0)) { problemas.push(item.nombre + (r ? ' (sin peso o sin masa)' : ' (sin receta)')); return; }
    const kAdd = peso * u / pmMasaVendida(r, base), k = kAdd * pmFactorMerma(r.merma || 0);
    n++; uds += u;
    (function hojas(nodos, enRelleno) {
      nodos.forEach(nd => {
        if (nd.hijos) { hojas(nd.hijos, enRelleno || nd.tipo === 'addon'); return; }
        const e = req.get(nd.n.toLowerCase()) || { nombre: nd.n, g: 0 };
        e.g += nd.g * (enRelleno ? kAdd : k); req.set(nd.n.toLowerCase(), e);
      });
    })(exExpandir(r));
  });
  return { req, problemas, n, uds };
}

function _invsNombre(it) { const p = _exPesoDefecto(it); return pmNombreTienePeso(it.nombre) || !(p > 0) ? it.nombre : pmNombreProd(it.nombre, p); }

function _invsCalcular() {
  const R = invsRequerido(_invs.filas, _exItems());
  const mapa = {}; _inv.ings.forEach(i => { mapa[_invcNorm(i.nombre)] = i; });
  const saldos = {}, sal = _invtSaldos(_invr.bodega);
  Object.keys(sal).forEach(k => { if (k.indexOf('ingrediente:') === 0) saldos[k.slice(12)] = sal[k]; });
  const C = invrComparar(R.req, _inv.ings, saldos, _inv.resMat || {}, nom => _invcResolver(nom, _inv.ings, mapa).ing || null);
  return Object.assign(R, C);
}

function invsSet(i, k, v) { _invs.filas[i][k] = v; _invsPintar(); }
function invsAgregar() { _invs.filas.push({ key: '', uds: '' }); invrRender(); }
function invsQuitar(i) { _invs.filas.splice(i, 1); if (!_invs.filas.length) _invs.filas.push({ key: '', uds: '' }); invrRender(); }
function invsLimpiar() { _invs.filas = [{ key: '', uds: '' }]; invrRender(); }

function invsHtml() {
  const bods = _inv.bodegas.filter(b => b.activo && _invTipo(b).comportamiento !== 'terminados');
  const items = _exItems().slice().sort((a, b) => _invr.orden === 'nombre' ? String(a.nombre).localeCompare(String(b.nombre), 'es') : String(a.cod).localeCompare(String(b.cod), 'es', { numeric: true }));
  const opciones = sel => '<option value="">— escoge un producto —</option>' + [['pan', 'Pan'], ['galleta', 'Galletas'], ['restaurante', 'Comida']].map(([t, lbl]) => {
    const g = items.filter(x => x.tipo === t);
    return g.length ? `<optgroup label="${lbl}">${g.map(x => `<option value="${pmEsc(x.key)}" ${x.key === sel ? 'selected' : ''}>${pmEsc(x.cod + ' · ' + _invsNombre(x))}</option>`).join('')}</optgroup>` : '';
  }).join('');
  const filas = _invs.filas.map((f, i) => `<div class="row" style="align-items:flex-end">` +
    `<div class="col" style="flex:3"><label>Producto</label><select onchange="invsSet(${i},'key',this.value)">${opciones(f.key)}</select></div>` +
    `<div class="col xs"><label>Cantidad</label><input type="number" inputmode="numeric" min="0" step="1" value="${pmEsc(f.uds)}" oninput="invsSet(${i},'uds',this.value)"></div>` +
    `<div class="col xs"><button class="btn btn-sm btn-out" title="Quitar" onclick="invsQuitar(${i})">✕</button></div></div>`).join('');
  return `<div class="card"><div class="row">` +
    `<div class="col"><label>Bodega</label><select onchange="invrCampo('bodega',this.value)">${bods.map(b => `<option value="${b.id}" ${b.id === _invr.bodega ? 'selected' : ''}>${pmEsc(b.codigo ? b.codigo + ' · ' : '')}${pmEsc(b.nombre)}</option>`).join('')}</select></div>` +
    `<div class="col"><label>Ordenar por</label><select onchange="invrCampo('orden',this.value)"><option value="codigo" ${_invr.orden === 'codigo' ? 'selected' : ''}>Código</option><option value="nombre" ${_invr.orden === 'nombre' ? 'selected' : ''}>Nombre</option></select></div>` +
    `<div class="col"><label>Mostrar</label><label style="font-weight:400"><input type="checkbox" ${_invr.soloFalta ? 'checked' : ''} onchange="invrCampo('soloFalta',this.checked)"> Solo lo que falta</label></div></div></div>` +
    `<div class="card"><div class="ctitle">¿Qué quieres producir?</div>${filas}` +
    `<div style="margin-top:8px"><button class="btn btn-sm btn-gold" onclick="invsAgregar()">+ Otro producto</button> <button class="btn btn-sm btn-out" onclick="invsLimpiar()">Limpiar</button></div>` +
    `<div style="font-size:11px;color:var(--cream2);margin-top:6px">Solo consulta, no graba nada. Lo que ya tiene OP abierta sale como reservado: no lo vuelvas a sumar aquí.</div></div>` +
    `<div id="invs-res">${_invsResultado()}</div>`;
}

function _invsResultado() {
  const R = _invsCalcular();
  const aviso = t => `<div class="card" style="color:var(--red);font-size:12px">${t}</div>`;
  let h = '';
  if (R.problemas.length) h += aviso('No se pudieron calcular: ' + pmEsc(R.problemas.join(', ')) + '.');
  if (!R.n) return h + '<div class="ph"><span class="ph-icon">🧮</span>Escoge un producto y pon la cantidad</div>';
  if (R.sinEnlazar.length) h += aviso('Ingredientes de receta que no encuentro en el maestro (no se comparan): ' + pmEsc(R.sinEnlazar.map(x => x.nombre + ' ' + lppGr(x.g)).join(', ')) + '.');
  const nFalta = R.filas.filter(x => x.falta).length, filas = _invrOrdenadas(R.filas);
  return h + `<div class="card"><div class="ctitle">${lppUd(R.uds)} unidades · ${nFalta ? `<span style="color:var(--red)">${nFalta} materiales no alcanzan</span>` : 'todo alcanza ✓'}</div>` +
    `<div style="margin-bottom:8px"><button class="btn btn-sm btn-out" onclick="invsImprimir()">🖨 Imprimir</button></div>` +
    `<div style="overflow-x:auto"><table class="inv-t inv-lt"><thead>${_invrCabecera()}</thead><tbody>` +
    (_invrFilasHtml(filas, false) || '<tr><td colspan="8" style="text-align:center;opacity:.6;padding:14px">Nada falta</td></tr>') + '</tbody></table></div></div>';
}

function _invsPintar() { const e = document.getElementById('invs-res'); if (e) e.innerHTML = _invsResultado(); }

function invsImprimir() {
  const R = _invsCalcular(), items = _exItems(), b = _invById(_inv.bodegas, _invr.bodega);
  const prods = _invs.filas.map(f => { const it = items.find(x => x.key === f.key); return it && Number(f.uds) > 0 ? pmEsc(lppUd(f.uds) + ' × ' + it.cod + ' ' + _invsNombre(it)) : ''; }).filter(Boolean);
  const w = window.open('', '_blank'); if (!w) { pmToast('El navegador bloqueó la ventana: permite ventanas emergentes para imprimir', 'err'); return; }
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Disponibilidad para planear</title><style>
    body{font-family:Arial,sans-serif;font-size:12px;margin:18px;color:#111}h1{font-size:16px;margin:0 0 4px}.sub{color:#555;margin-bottom:10px}
    table{border-collapse:collapse;width:100%}th,td{padding:4px 6px;text-align:right;border-bottom:1px solid #ccc}th.l,td.l{text-align:left}th{font-size:11px;border-bottom:2px solid #333}
    .neg td{color:#a00;font-weight:700}.tb{margin-bottom:12px}.tb button{padding:7px 16px;font-size:14px}@media print{.tb{display:none}}
  </style></head><body><div class="tb"><button onclick="window.print()">🖨 Imprimir / guardar PDF</button> <button onclick="window.close()">Cerrar</button></div>
  <h1>PanMaestro — Disponibilidad para planear</h1><div class="sub">${prods.join(' · ')}<br>Bodega ${pmEsc(b ? b.nombre : '')} · al ${pmEsc(pmHoy())}</div>
  <table><thead>${_invrCabecera()}</thead><tbody>${_invrFilasHtml(_invrOrdenadas(R.filas), true)}</tbody></table></body></html>`);
  w.document.close();
}
