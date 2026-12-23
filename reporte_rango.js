// ══════════════════════════════════════════════════════════════
// 📅 REPORTES DE PEDIDOS POR RANGO DE FECHAS (prefijo rgo)
//
// Pan del día, Galletas y Comercial pedían una fecha puntual. Ahora usan
// Desde / Hasta (si «Hasta» queda vacío, es un solo día), traen los pedidos del
// rango desde Supabase y muestran una lista con casillas: se escogen todos o
// algunos y el reporte (y, en Comercial, la nota de entrega / factura) sale
// solo con los escogidos.
// La fecha que cuenta es la del pedido (p.date), igual que antes.
// ══════════════════════════════════════════════════════════════

const _rgo = { fuera: { pan: new Set(), galleta: new Set(), com: new Set() }, ids: { pan: [], galleta: [], com: [] }, clave: {} };
const RGO_TABS = { pan: 'pan', galletas: 'galleta', comercial: 'com' };

function rgoRango() {
  const d = document.getElementById('r-fecha');
  const h = document.getElementById('r-hasta');
  let desde = (d && d.value) || pmHoy();
  let hasta = (h && h.value) || desde;
  if (hasta < desde) { hasta = desde; if (h) h.value = hasta; }
  return { desde, hasta };
}

function rgoTxt() {
  const r = rgoRango();
  return r.desde === r.hasta ? pmFmtDate(r.desde) : `${pmFmtDate(r.desde)} al ${pmFmtDate(r.hasta)}`;
}

// Muestra u oculta «Hasta» según la pestaña de Reportes activa.
function rgoBarra(tab) {
  const col = document.getElementById('r-hasta-col');
  const lbl = document.getElementById('r-fecha-lbl');
  const rango = !!RGO_TABS[tab];
  if (col) col.style.display = rango ? '' : 'none';
  // «No pagados» trae su propio filtro: la barra general de Fecha / Mes no aplica
  const barra = document.getElementById('rep-barra-fechas');
  if (barra) barra.style.display = tab === 'nopagados' ? 'none' : '';
  if (lbl) lbl.textContent = rango ? 'Desde' : 'Fecha';
  // Pestañas por mes: «Desde / Hasta (afina)» recortan dentro del mes (o mandan solas si el mes se deja vacío)
  const porMes = ['gastos', 'ventas', 'mensual', 'contable', 'facxcli'].includes(tab);
  ['r-mrango-1', 'r-mrango-2', 'r-mrango-3'].forEach(id => { const e = document.getElementById(id); if (e) e.style.display = porMes ? '' : 'none'; });
}

function rgoLimpiar() { _rgo.clave = {}; }

// Cambió una fecha: se vuelven a traer los pedidos y se marcan todos.
function rgoCambio() {
  const _d = (document.getElementById('r-fecha') || {}).value || '', _h = (document.getElementById('r-hasta') || {}).value || '';
  if ((_d && !pmFechaCompleta(_d)) || (_h && !pmFechaCompleta(_h))) return;   // fecha a medias al escribir
  rgoLimpiar();
  ['pan', 'galleta', 'com'].forEach(k => _rgo.fuera[k].clear());
  repRender();
}

// Trae del servidor los pedidos del rango y los deja en la caché local (G.pedidos…).
async function rgoCargar(tab) {
  const kind = RGO_TABS[tab];
  if (!kind || typeof pmDB === 'undefined' || !pmDB.disponible()) return;
  const r = rgoRango();
  const clave = r.desde + '|' + r.hasta;
  if (_rgo.clave[kind] === clave) return;
  const st = _pvEstado[kind];
  const copia = Object.assign({}, st);
  Object.assign(st, { modo: 'creacion', estado: 'todos', rango: 'rango', busq: '', desde: r.desde, hasta: r.hasta });
  try {
    await pvCargar(kind);
    _rgo.clave[kind] = clave;
  } catch (e) {
    console.warn('[rgo] no se pudo traer el rango:', e.message);
  } finally {
    Object.assign(st, copia);
  }
}

function rgoFiltrar(kind, arr) {
  const r = rgoRango();
  return (arr || []).filter(p => p.date >= r.desde && p.date <= r.hasta)
    .sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.cliNom || a.cli || '').localeCompare(String(b.cliNom || b.cli || ''), 'es'));
}

function rgoSel(kind, lista) {
  return lista.filter(p => !_rgo.fuera[kind].has(String(p.id)));
}

function rgoToggle(kind, id, on) {
  if (on) _rgo.fuera[kind].delete(String(id)); else _rgo.fuera[kind].add(String(id));
  repRender();
}

function rgoTodos(kind, on) {
  _rgo.fuera[kind].clear();
  if (!on) _rgo.ids[kind].forEach(id => _rgo.fuera[kind].add(String(id)));
  repRender();
}

// Lista de pedidos del rango con casillas (no se imprime).
function rgoPanel(kind, lista, totalFn) {
  _rgo.ids[kind] = lista.map(p => p.id);
  const sel = lista.filter(p => !_rgo.fuera[kind].has(String(p.id))).length;
  const filas = lista.map(p => {
    const on = !_rgo.fuera[kind].has(String(p.id));
    const num = p.numPed ? ` · ${pmEsc(p.numPed)}` : '';
    return `<label style="display:flex;align-items:center;gap:10px;padding:9px 12px;border-bottom:1px solid var(--border);cursor:pointer;font-size:13px;text-transform:none;letter-spacing:0;font-weight:400;color:var(--cream)">
      <input type="checkbox" style="width:auto" ${on ? 'checked' : ''} onchange="rgoToggle('${kind}','${String(p.id).replace(/'/g, '')}',this.checked)">
      <span style="flex:1;min-width:0"><b>${pmEsc(p.cliNom || p.cli || '(sin cliente)')}</b><span style="color:var(--cream2);font-size:11px"> · ${pmFmtDateShort ? pmFmtDateShort(p.date) : p.date}${num}</span></span>
      <span style="font-family:'DM Mono',monospace;font-size:12px">${pmMoney(totalFn(p))}</span>
    </label>`;
  }).join('');
  return `<div class="card no-print" style="padding:0">
    <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:10px 12px;border-bottom:1px solid var(--border)">
      <div style="flex:1;font-weight:600;font-size:13px">Pedidos del rango · ${sel} de ${lista.length} escogidos</div>
      <button class="btn btn-out btn-sm" onclick="rgoTodos('${kind}',true)">Todos</button>
      <button class="btn btn-out btn-sm" onclick="rgoTodos('${kind}',false)">Ninguno</button>
    </div>
    <div style="max-height:280px;overflow-y:auto">${filas}</div>
  </div>`;
}
