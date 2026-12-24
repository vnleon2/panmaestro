// logistica.js — LOGÍSTICA: maestro de zonas/rutas y «Pedidos por despachar» (prefijo dsp). Requiere sql_zonas_ruta.sql y sql_rutas_reparto.sql.
//
// Logística filtra por fecha de entrega, marca pedidos, les asigna zona/ruta y fecha prometida, e imprime la hoja
// de ruta. No cambia estatus, inventario ni contabilidad: la entrega se sigue marcando en el pedido.

const DSP_LISTOS = ['Por entregar', 'Por entregar prepagado'];
const DSP_EN_PRODUCCION = ['Pedido', 'En proceso', 'Por producir prepagado', 'En proceso prepagado'];
let _dsp = { peds: [], zonas: [], prods: {}, clientes: {}, sinTabla: false };
let _dspSel = new Set();
let _dspReq = 0;

// ── Puras ─────────────────────────────────────────────────────
// La ruta de reparto vive en la zona (centro + 2 km a la redonda)
function dspRutaDe(p, zonas) { const z = zonas.find(x => x.id === p.zona_ruta_id); return (z && z.ruta) || ''; }
function dspFiltrar(peds, desde, hasta, zona, ruta, zonas) {
  return peds.filter(p => {
    const e = String(p.fecha_entrega || '').slice(0, 10);
    if (e && ((desde && e < desde) || (hasta && e > hasta))) return false;   // sin fecha: se muestra siempre
    if (ruta && (ruta === 'sin' ? dspRutaDe(p, zonas) : dspRutaDe(p, zonas) !== ruta)) return false;
    if (zona === 'sin') return !p.zona_ruta_id;
    return !zona || p.zona_ruta_id === zona;
  });
}
// Orden de reparto: ruta → zona (por código; lo que no tiene va al final) → fecha → hora → cliente
function dspOrdenar(peds, zonas) {
  const cod = {}; zonas.forEach(z => { cod[z.id] = z.codigo; });
  const k = p => [dspRutaDe(p, zonas) || '\uffff', cod[p.zona_ruta_id] || '\uffff', p.fecha_entrega || '\uffff', p.hora_entrega || '\uffff', p.cliente_nom || ''];
  return peds.slice().sort((a, b) => {
    const x = k(a), y = k(b);
    for (let i = 0; i < x.length; i++) { const c = String(x[i]).localeCompare(String(y[i]), 'es', { numeric: true }); if (c) return c; }
    return 0;
  });
}

// ── Datos ─────────────────────────────────────────────────────
async function _dspZonas() {
  try { _dsp.zonas = (await pmDB.get('zonas_ruta', {}, '*&order=codigo.asc')) || []; _dsp.sinTabla = false; }
  catch (e) { _dsp.zonas = []; _dsp.sinTabla = true; }
}
const _dspZona = id => _dsp.zonas.find(z => z.id === id);
const _dspZonaTxt = id => { const z = _dspZona(id); return z ? z.codigo + ' · ' + z.nombre : 'Sin zona'; };
const _dspAvisoSql = '<div class="card" style="color:var(--red);font-size:13px">Falta crear la tabla de zonas: corre <b>sql_zonas_ruta.sql</b> en Supabase.</div>';
const _dspF = d => d ? String(d).slice(8, 10) + '/' + String(d).slice(5, 7) : 'sin fecha';
function _dspDir(p) { const c = _dsp.clientes[p.cliente_id] || {}; return p.direccion_entrega || c.direccion_envio || c.direccion || ''; }
function _dspTel(p) { return (_dsp.clientes[p.cliente_id] || {}).telefono || ''; }
function _dspPanes(p) {
  return (p.pedido_lineas || []).map(l => {
    const x = _dsp.prods[l.producto_id];
    if (!x || (Number(x.peso_g) || 0) <= 5) return '';   // cargos (envío)
    return (Number(l.cantidad) || 0) + ' × ' + pmNombreProd(x.nombre, x.peso_g);
  }).filter(Boolean);
}

async function dspCargar() {
  const out = document.getElementById('dsp-lista'); if (!out) return;
  const req = ++_dspReq;
  out.innerHTML = '<div class="card" style="font-size:13px">Cargando…</div>';
  try {
    await _dspZonas();
    const est = DSP_LISTOS.concat(document.getElementById('dsp-todos').checked ? DSP_EN_PRODUCCION : []);
    const sel = 'id,tipo,numero_pedido,fecha_entrega,hora_entrega,direccion_entrega,cliente_id,cliente_nom,status,anulado,nota_pedido,fecha_prometida,pedido_lineas(producto_id,cantidad)' + (_dsp.sinTabla ? '' : ',zona_ruta_id');
    const [peds, prods, cli] = await Promise.all([
      pmDB.get('pedidos', {}, `${sel}&status=in.(${est.map(x => encodeURIComponent('"' + x + '"')).join(',')})&limit=1000`),
      pmDB.get('productos_terminados', {}),
      pmDB.get('clientes', {}, 'id,telefono,direccion,direccion_envio' + (_dsp.sinTabla ? '' : ',zona_ruta_id') + '&limit=2000')
    ]);
    if (req !== _dspReq) return;
    _dsp.peds = (peds || []).filter(p => !p.anulado);
    _dsp.prods = {}; (prods || []).forEach(p => { _dsp.prods[p.id] = p; });
    _dsp.clientes = {}; (cli || []).forEach(c => { _dsp.clientes[c.id] = c; });
    // Sin zona en el pedido → la habitual del cliente
    _dsp.peds.forEach(p => { if (!p.zona_ruta_id) p.zona_ruta_id = (_dsp.clientes[p.cliente_id] || {}).zona_ruta_id || null; });
    const rs = document.getElementById('dsp-ruta'), rprev = rs.value;
    rs.innerHTML = '<option value="">Todas</option><option value="sin">Sin ruta</option>' + [...new Set(_dsp.zonas.map(z => z.ruta).filter(Boolean))].sort().map(r => `<option value="${pmEsc(r)}">${pmEsc(r)}</option>`).join('');
    rs.value = rprev; if (rs.selectedIndex < 0) rs.value = '';
    const zs = document.getElementById('dsp-zona'), prev = zs.value;
    zs.innerHTML = '<option value="">Todas</option><option value="sin">Sin zona</option>' + _dsp.zonas.map(z => `<option value="${z.id}">${pmEsc(z.codigo + ' · ' + z.nombre)}</option>`).join('');
    zs.value = prev; if (zs.selectedIndex < 0) zs.value = '';
    document.getElementById('dsp-asig').innerHTML = _dsp.zonas.filter(z => z.activo).map(z => `<option value="${z.id}">${pmEsc(z.codigo + ' · ' + z.nombre)}</option>`).join('') || '<option value="">(crea las zonas primero)</option>';
    dspRender();
  } catch (e) {
    if (req === _dspReq) out.innerHTML = `<div class="card" style="color:var(--red);font-size:13px">No se pudo cargar: ${pmEsc(e.message)}</div>`;
  }
}

function _dspVisibles() {
  const v = id => document.getElementById(id).value;
  return dspOrdenar(dspFiltrar(_dsp.peds, v('dsp-desde'), v('dsp-hasta'), v('dsp-zona'), v('dsp-ruta'), _dsp.zonas), _dsp.zonas);
}

function dspRender() {
  const vis = _dspVisibles(), ids = new Set(vis.map(p => p.id));
  _dspSel = new Set([..._dspSel].filter(i => ids.has(i)));   // solo queda marcado lo que se ve
  document.getElementById('dsp-n').textContent = `${vis.length} pedido(s) · ${_dspSel.size} marcado(s)`;
  let grupo;
  document.getElementById('dsp-lista').innerHTML = (_dsp.sinTabla ? _dspAvisoSql : '') + (vis.length ? vis.map(p => {
    const r = dspRutaDe(p, _dsp.zonas);
    const enc = r === grupo ? '' : `<div style="font-size:13px;font-weight:700;margin:12px 0 6px">🛵 ${pmEsc(r || 'Sin ruta')} · ${vis.filter(x => dspRutaDe(x, _dsp.zonas) === r).length} pedido(s)</div>`;
    grupo = r;
    return enc + `
    <label class="card" style="display:flex;gap:10px;align-items:flex-start;cursor:pointer;margin-bottom:8px;text-transform:none;letter-spacing:0;font-weight:400;color:var(--cream)">
      <input type="checkbox" style="width:auto;min-width:0;margin-top:3px" ${_dspSel.has(p.id) ? 'checked' : ''} onchange="dspMarcar('${p.id}',this.checked)">
      <div style="flex:1;font-size:13px;line-height:1.45">
        <b>${pmEsc(p.cliente_nom || '')}</b> · ${pmEsc(p.numero_pedido || '')}<br>
        Entrega ${_dspF(p.fecha_entrega)} ${pmEsc(p.hora_entrega || '')} · Prometida ${_dspF(p.fecha_prometida)}<br>
        <b>${pmEsc(_dspZonaTxt(p.zona_ruta_id))}</b> · ${pmEsc(p.status)}<br>
        ${pmEsc(_dspDir(p) || 'Sin dirección')} ${pmEsc(_dspTel(p))}<br>
        <span style="color:var(--cream2)">${_dspPanes(p).map(pmEsc).join('<br>')}</span>
      </div>
    </label>`;
  }).join('') : '<div class="card" style="font-size:13px;color:var(--cream2)">No hay pedidos con ese filtro.</div>');
}

function dspMarcar(id, on) { if (on) _dspSel.add(id); else _dspSel.delete(id); dspRender(); }
function dspMarcarTodos(on) { _dspSel = new Set(on ? _dspVisibles().map(p => p.id) : []); dspRender(); }

async function _dspGuardarMarcados(cambio, texto) {
  if (!_dspSel.size) { pmToast('Marca al menos un pedido', 'err'); return; }
  let mal = 0;
  for (const id of _dspSel) {
    try { await pmDB.pedidos.editar(id, cambio); Object.assign(_dsp.peds.find(p => p.id === id), cambio); }
    catch (e) { mal++; console.warn('[dsp]', e.message); }
  }
  pmToast(mal ? `No se guardaron ${mal} pedido(s)` : texto, mal ? 'err' : 'ok');
  dspRender();
}
function dspAsignarZona() {
  const z = document.getElementById('dsp-asig').value;
  if (!z) { pmToast('Primero crea las zonas en «Zonas y rutas»', 'err'); return; }
  const clis = [...new Set([..._dspSel].map(id => (_dsp.peds.find(p => p.id === id) || {}).cliente_id).filter(Boolean))];
  return _dspGuardarMarcados({ zona_ruta_id: z }, 'Zona asignada ✓').then(() => _dspAprenderZona(clis, z));
}
// Solo llena la zona habitual vacía: una entrega a otra dirección no pisa la del cliente
async function _dspAprenderZona(clis, zona) {
  for (const id of clis) {
    const c = _dsp.clientes[id];
    if (!c || c.zona_ruta_id) continue;
    try { await pmDB.clientes.editar(id, { zona_ruta_id: zona }); c.zona_ruta_id = zona; if (typeof _sbCliCache !== 'undefined') _sbCliCache = null; }
    catch (e) { console.warn('[dsp] zona del cliente:', e.message); }
  }
}
function dspAsignarPrometida() {
  const f = document.getElementById('dsp-prom').value;
  if (!f) { pmToast('Escoge la fecha prometida', 'err'); return; }
  return _dspGuardarMarcados({ fecha_prometida: f }, 'Fecha prometida guardada ✓');
}

function dspImprimir() {
  const marc = _dspVisibles().filter(p => _dspSel.has(p.id));
  if (!marc.length) { pmToast('Marca los pedidos de la hoja de ruta', 'err'); return; }
  const w = window.open('', '_blank', 'width=1000,height=900');
  if (!w) { pmToast('El navegador bloqueó la ventana de impresión', 'err'); return; }
  let zona, html = '';
  marc.forEach((p, i) => {
    if (i === 0 || p.zona_ruta_id !== zona) {
      zona = p.zona_ruta_id;
      html += `${i ? '</tbody></table>' : ''}<h2>${pmEsc((dspRutaDe(p, _dsp.zonas) || 'Sin ruta') + ' — ' + _dspZonaTxt(zona))}</h2><table><thead><tr><th>#</th><th>Entrega</th><th>Cliente / pedido</th><th>Dirección y teléfono</th><th>Productos</th><th>Cobro</th><th>Recibido por</th></tr></thead><tbody>`;
    }
    html += `<tr><td>${i + 1}</td><td>${_dspF(p.fecha_entrega)}<br>${pmEsc(p.hora_entrega || '')}</td><td>${pmEsc(p.cliente_nom || '')}<br>${pmEsc(p.numero_pedido || '')}</td><td>${pmEsc(_dspDir(p))}<br>${pmEsc(_dspTel(p))}${p.nota_pedido ? '<br><i>' + pmEsc(p.nota_pedido) + '</i>' : ''}</td><td>${_dspPanes(p).map(pmEsc).join('<br>')}</td><td>${/prepagado/i.test(p.status) ? 'Prepagado' : 'Por cobrar'}</td><td style="width:110px"></td></tr>`;
  });
  w.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Hoja de ruta</title><style>
    @page{size:letter landscape;margin:1cm}body{font-family:sans-serif;font-size:11px}h2{font-size:14px;margin:12px 0 4px}
    table{width:100%;border-collapse:collapse}th,td{border:1px solid #777;padding:4px;text-align:left;vertical-align:top}
    @media print{button{display:none}}</style></head><body><button onclick="window.print()">🖨 Imprimir / guardar PDF</button>
    <h1 style="font-size:17px">PanMaestro · Hoja de ruta</h1>${html}</tbody></table></body></html>`);
  w.document.close();
}

// ── Entrega: sale completo, inventario, factura y cuenta por cobrar (las reglas del pedido hacen el resto) ──
async function dspEntregar() {
  const marc = _dspVisibles().filter(p => _dspSel.has(p.id) && DSP_LISTOS.includes(p.status));
  if (!marc.length) { pmToast('Marca pedidos que estén «Por entregar»', 'err', 4000); return; }
  const fecha = document.getElementById('dsp-real').value || pmHoy();
  if (fecha > pmHoy()) { pmToast('La fecha real no puede ser futura', 'err'); return; }
  if (!await pmConfirmar('¿Marcar ' + marc.length + ' pedido(s) como entregados el ' + _dspF(fecha) + '?\nSale el inventario, nace la factura y ya no se pueden modificar.', { ok: 'Sí, entregados' })) return;
  const sin = [];
  for (const s of marc) {
    const x = await pedLocal(s.tipo, s.id);
    if (!x) { sin.push(s.numero_pedido); continue; }
    const p = x.p;
    // Prepagado ya cubierto por recibos → «Pagado»; si no, queda por cobrar
    let nuevo = 'Entregado por pagar';
    if (/prepagado/i.test(s.status)) { try { if ((await rcbSaldoDe(x.kind, p)).saldo <= 0.009) nuevo = 'Pagado'; } catch (e) { console.warn('[dsp]', e.message); } }
    await RCB_TIPOS[x.kind].cambiarEstado(p.id, nuevo);
    if (p.status !== nuevo) { sin.push(s.numero_pedido); continue; }
    try { await pmDB.pedidos.editar(s.id, { fecha_real: fecha }); } catch (e) { console.warn('[dsp] fecha real:', e.message); }
  }
  pmToast(sin.length ? 'No se pudieron marcar: ' + sin.join(', ') : 'Entrega registrada ✓', sin.length ? 'err' : 'ok', 5000);
  await dspCargar();
}

// ── Maestro de zonas / rutas (no se borran: se desactivan) ────
let _dspOrd = 'codigo';
async function zonInit() { await _dspZonas(); zonRender(); }
function zonOrden(v) { _dspOrd = v; zonRender(); }
function zonRender() {
  const out = document.getElementById('zon-lista'); if (!out) return;
  if (_dsp.sinTabla) { out.innerHTML = _dspAvisoSql; return; }
  const zs = _dsp.zonas.slice().sort((a, b) => String(a[_dspOrd]).localeCompare(String(b[_dspOrd]), 'es', { numeric: true }));
  out.innerHTML = zs.length ? zs.map(z => `
    <div class="card" style="margin-bottom:8px;display:flex;gap:10px;align-items:center;${z.activo ? '' : 'opacity:.55'}">
      <div style="flex:1;font-size:13px"><b>${pmEsc(z.codigo)} · ${pmEsc(z.nombre)}</b>${z.ruta ? ' · 🛵 ' + pmEsc(z.ruta) : ''}${z.activo ? '' : ' (inactiva)'}<br><span style="color:var(--cream2)">${pmEsc(z.sectores || '')}</span></div>
      <button class="btn btn-out btn-sm" onclick="zonEditar('${z.id}')">✏️ Editar</button>
      <button class="btn btn-out btn-sm" onclick="zonActivar('${z.id}',${!z.activo})">${z.activo ? 'Desactivar' : 'Activar'}</button>
    </div>`).join('') : '<div class="card" style="font-size:13px;color:var(--cream2)">Todavía no hay zonas. Crea la primera.</div>';
}
async function zonEditar(id) {
  const z = id ? _dspZona(id) : null;
  const d = await pmDialogo({
    titulo: z ? 'Modificar zona' : 'Nueva zona / ruta', ok: 'Guardar',
    campos: [
      { id: 'codigo', label: 'Código (ordena la hoja de ruta)', tipo: 'texto', valor: z ? z.codigo : 'Z' + String(_dsp.zonas.length + 1).padStart(2, '0'), requerido: true },
      { id: 'nombre', label: 'Nombre', tipo: 'texto', valor: z ? z.nombre : '', requerido: true },
      { id: 'sectores', label: 'Sectores o barrios (opcional)', tipo: 'texto', valor: z ? z.sectores || '' : '' },
      { id: 'ruta', label: 'Ruta de reparto (opcional, ej. R01 Flores)', tipo: 'texto', valor: z ? z.ruta || '' : '' }
    ],
    validar: v => !String(v.codigo).trim() || !String(v.nombre).trim() ? 'Código y nombre son obligatorios' : _dsp.zonas.some(x => x.id !== id && x.codigo.toLowerCase() === String(v.codigo).trim().toLowerCase()) ? 'Ya existe una zona con ese código' : ''
  });
  if (!d) return;
  const fila = { codigo: String(d.codigo).trim(), nombre: String(d.nombre).trim(), sectores: String(d.sectores || '').trim() || null, ruta: String(d.ruta || '').trim() || null };
  try { if (z) await pmDB.update('zonas_ruta', id, fila); else await pmDB.insert('zonas_ruta', fila); pmToast('Zona guardada ✓'); }
  catch (e) { pmToast('No se guardó: ' + e.message, 'err', 5000); }
  await zonInit();
}
async function zonActivar(id, on) {
  try { await pmDB.update('zonas_ruta', id, { activo: on }); } catch (e) { pmToast('No se guardó: ' + e.message, 'err', 5000); }
  await zonInit();
}
