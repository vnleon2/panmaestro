// portafolio_clientes.js — Ventas · Portafolio de clientes (prefijo pfc)
//
// UNA VISTA de lo que ya existe, no un dato nuevo: la tabla precios_cliente (la misma del maestro de clientes y de los pedidos
// comerciales). Aquí se busca un cliente, se ve lo que tiene asignado y se puede asignar un producto, cambiarle precio / descuento /
// vigencia, o quitarlo.
//
//   · Por defecto solo clientes comerciales (casilla para incluir a los regulares).
//   · Precio del cliente = (precio especial, o el precio del maestro si no hay) × (1 − descuento %), redondeado:
//     la misma cuenta que usan los pedidos comerciales (comercial.js · pcOpenLinea).
//   · Vence (fecha_hasta): pasada esa fecha el producto ya no se ofrece en los pedidos (viene de las cotizaciones); vacío = no vence.
//   · Quitar un producto lo desactiva (activo = false), igual que en el maestro de clientes.
//   · Al guardar o quitar se refresca la caché de precios que usan los pedidos.
//   · Imprimir: portafolio del cliente en una hoja carta.
//   · Vista «Rentabilidad» (rentabilidad_cliente.js): margen de cada producto sobre el costo de la receta actual, ventas reales del
//     cliente por rango de fechas, impresión; se ordena por código o A→Z, agrupado por categoría de mercadeo.

let _pfcClientes = [];     // clientes activos
let _pfcProds = [];        // productos_terminados activos
let _pfcTodos = [];        // precios_cliente activos de todos los clientes
let _pfcCli = '';          // id del cliente elegido
let _pfcBusca = '';
let _pfcRegulares = false; // incluir clientes regulares
let _pfcOrden = 'cod';     // 'cod' | 'alfa'
let _pfcEdit = null;       // null = nada · 'nuevo' · id de la fila que se edita
let _pfcCargado = false;

// ═══════════════════════════════════════════════════════════
// FUNCIONES PURAS (se prueban sin pantalla)
// ═══════════════════════════════════════════════════════════

// Precio que paga el cliente: (precio especial, o el del maestro) × (1 − descuento %)
function pfcPrecioCliente(precioEsp, precioLista, descPct) {
  const base = precioEsp !== null && precioEsp !== undefined && precioEsp !== '' ? Number(precioEsp) : Number(precioLista) || 0;
  return Math.round(base * (1 - (Number(descPct) || 0) / 100));
}

// ¿sigue vigente? (sin fecha = no vence)
function pfcVigente(fechaHasta, hoy) {
  return !fechaHasta || String(fechaHasta).slice(0, 10) >= hoy;
}

// Nombre que se muestra = nombre base + peso (regla del maestro de productos: pm_core.js · pmNombreProd)
function pfcNombre(p) { return typeof pmNombreProd === 'function' ? pmNombreProd(p.nombre, p.peso_g) : String(p.nombre || ''); }

function pfcNorm(t) { return String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase(); }

// productos del selector: por nombre (A→Z); al escribir quedan los que coinciden (nombre o código, sin importar tildes)
// y van primero los que EMPIEZAN por lo escrito
function pfcFiltrarProds(prods, texto) {
  const q = pfcNorm(texto).trim();
  const palabras = q.split(/\s+/).filter(Boolean);
  const nombre = p => pfcNombre(p);
  const empieza = p => q && (pfcNorm(nombre(p)).startsWith(q) || pfcNorm(p.codigo).startsWith(q)) ? 0 : 1;
  return (prods || [])
    .filter(p => { const t = pfcNorm(nombre(p) + ' ' + (p.codigo || '')); return palabras.every(w => t.includes(w)); })
    .sort((a, b) => empieza(a) - empieza(b) || nombre(a).localeCompare(nombre(b), 'es', { numeric: true }));
}

function pfcOpcionesProd(prods) {
  return prods.map(p => `<option value="${p.id}" data-lista="${Number(p.precio_full) || 0}">${pmEsc(pfcNombre(p))} · ${pmEsc(p.codigo || '')} · ${pmMoney(p.precio_full)}</option>`).join('');
}

// productos que aún se pueden agregar al portafolio del cliente elegido
function pfcDisponibles() {
  const ya = new Set(_pfcTodos.filter(r => r.cliente_id === _pfcCli && r.activo !== false).map(r => r.producto_id));
  return _pfcProds.filter(p => !ya.has(p.id) && Number(p.peso_g) > 5);
}

// al escribir en el buscador de producto, la lista se posiciona en la primera coincidencia
function pfcBuscarProd(v) {
  const sel = document.getElementById('pfc-prod'); if (!sel) return;
  const lista = pfcFiltrarProds(pfcDisponibles(), v);
  sel.innerHTML = lista.length ? pfcOpcionesProd(lista) : '<option value="">— ningún producto coincide —</option>';
  sel.selectedIndex = v.trim() || !lista.length ? 0 : -1;
  sel.scrollTop = 0;
  pfcCalc();
}

// clientes que se ofrecen para elegir
function pfcFiltrarClientes(clientes, busca, regulares) {
  const q = pfcNorm(busca).trim();
  return (clientes || [])
    .filter(c => c.activo !== false)
    .filter(c => regulares || c.tipo === 'comercial')
    .filter(c => !q || pfcNorm(c.nombre).includes(q) || pfcNorm(c.codigo).includes(q))
    .sort((a, b) => String(a.nombre || '').localeCompare(String(b.nombre || ''), 'es'));
}

// filas del portafolio de un cliente, ya unidas con el producto, ordenadas por código o por nombre
function pfcFilas(precios, prods, clienteId, orden, hoy) {
  const porId = {}; (prods || []).forEach(p => { porId[p.id] = p; });
  const filas = (precios || [])
    .filter(r => r.cliente_id === clienteId && r.activo !== false)
    .map(r => {
      const p = porId[r.producto_id] || null;
      const lista = p ? Number(p.precio_full) || 0 : 0;
      return {
        id: r.id, productoId: r.producto_id, cod: p ? p.codigo || '' : '', nombre: p ? pfcNombre(p) : '(producto no encontrado)',
        peso: p ? Number(p.peso_g) || 0 : 0, lista,
        especial: r.precio_especial === null || r.precio_especial === undefined ? null : Number(r.precio_especial),
        desc: Number(r.descuento_pct) || 0, vence: r.fecha_hasta ? String(r.fecha_hasta).slice(0, 10) : '',
        cotizacion: !!r.cotizacion_id, escala: r.escala || 'comercial',
        precio: pfcPrecioCliente(r.precio_especial, lista, r.descuento_pct),
        vigente: pfcVigente(r.fecha_hasta, hoy)
      };
    });
  const cmp = orden === 'alfa'
    ? (a, b) => String(a.nombre).localeCompare(String(b.nombre), 'es', { numeric: true })
    : (a, b) => String(a.cod).localeCompare(String(b.cod), 'es', { numeric: true });
  return filas.sort(cmp);
}

function pfcFecha(iso) {
  const p = String(iso || '').slice(0, 10).split('-');
  return p.length === 3 && p[0] ? p[2] + '/' + p[1] + '/' + p[0] : '';
}

// ═══════════════════════════════════════════════════════════
// CARGA
// ═══════════════════════════════════════════════════════════

async function pfcInit() {
  pfcPintarMarco();
  const out = document.getElementById('pfc-cuerpo');
  if (!pmDB.disponible()) { out.innerHTML = '<div class="card" style="color:var(--red);font-size:13px">Sin conexión con Supabase.</div>'; return; }
  out.innerHTML = '<div class="card" style="color:var(--cream2);font-size:13px">Cargando clientes y portafolios…</div>';
  try {
    const [clis, prods, precios] = await Promise.all([
      pmDB.get('clientes', {}, '*&limit=2000'),
      pmDB.get('productos_terminados', {}, '*&limit=2000'),
      pmDB.get('precios_cliente', {}, '*&activo=eq.true&limit=5000')
    ]);
    _pfcClientes = clis || [];
    _pfcProds = (prods || []).filter(p => p.activo !== false);
    _pfcTodos = precios || [];
    _pfcCargado = true;
    pfcRender();
  } catch (e) {
    out.innerHTML = `<div class="card" style="color:var(--red);font-size:13px">No se pudo cargar: ${pmEsc(e.message)}</div>`;
  }
}

async function pfcRecargarPrecios() {
  _pfcTodos = (await pmDB.get('precios_cliente', {}, '*&activo=eq.true&limit=5000')) || [];
  try { await _sbPreciosClienteCargar(); } catch (e) { /* la caché de pedidos se refresca sola la próxima vez */ }
}

// ═══════════════════════════════════════════════════════════
// PANTALLA
// ═══════════════════════════════════════════════════════════

function pfcPintarMarco() {
  const pg = document.getElementById('pg-portafolio-cli');
  if (!pg || document.getElementById('pfc-cuerpo')) return;
  pg.insertAdjacentHTML('beforeend', '<div id="pfc-cuerpo"></div>');
}

function pfcRender() {
  const out = document.getElementById('pfc-cuerpo');
  if (!out) return;
  const hoy = pmHoy();
  const lista = pfcFiltrarClientes(_pfcClientes, _pfcBusca, _pfcRegulares);
  const cuenta = {}; _pfcTodos.forEach(r => { cuenta[r.cliente_id] = (cuenta[r.cliente_id] || 0) + 1; });
  const MAX = 14;
  const chips = lista.slice(0, MAX).map(c => {
    const on = c.id === _pfcCli;
    return `<button class="btn ${on ? 'btn-gold' : 'btn-out'}" style="margin:0 6px 6px 0" onclick="pfcElegir('${c.id}')">${pmEsc(c.nombre)} <span style="opacity:.75;font-size:11px">· ${cuenta[c.id] || 0}</span></button>`;
  }).join('');
  const mas = lista.length > MAX ? `<div style="font-size:11px;color:var(--cream2)">Hay ${lista.length - MAX} más: escribe en el buscador para encontrarlo.</div>` : '';
  const buscador = `<div class="card">
    <div class="row" style="align-items:flex-end;gap:8px;flex-wrap:wrap">
      <div class="col" style="min-width:220px;flex:2"><label for="pfc-q">Buscar cliente (nombre o código)</label>
        <input type="search" id="pfc-q" value="${pmEsc(_pfcBusca)}" placeholder="Escribe para buscar…" oninput="pfcBuscar(this.value)"></div>
      <div class="col" style="flex:none"><label style="display:flex;align-items:center;gap:6px;margin-top:18px"><input type="checkbox" style="width:auto" ${_pfcRegulares ? 'checked' : ''} onchange="pfcToggleRegulares(this.checked)"> Incluir clientes regulares</label></div>
    </div>
    <div style="margin-top:10px">${chips || '<span style="font-size:12px;color:var(--cream2)">Ningún cliente coincide.</span>'}${mas}</div>
  </div>`;
  const cli = _pfcClientes.find(c => c.id === _pfcCli);
  out.innerHTML = buscador + (cli ? pfcClienteHTML(cli, hoy) : `<div class="card" style="color:var(--cream2);font-size:13px;text-align:center;padding:24px">Elige un cliente para ver su portafolio.</div>`);
}

function pfcClienteHTML(cli, hoy) {
  const filas = pfcFilas(_pfcTodos, _pfcProds, cli.id, _pfcOrden, hoy);
  const venc = filas.filter(f => !f.vigente).length;
  const marca = (id, on) => `class="btn ${on ? 'btn-gold' : 'btn-out'}" id="${id}"`;
  const th = 'padding:6px 8px;font-size:11px;text-transform:uppercase;letter-spacing:.4px;text-align:left;background:#EAF0E6;color:var(--gold2);white-space:nowrap';
  const td = 'padding:6px 8px;border-bottom:1px solid var(--border);font-size:13px';
  const num = ";text-align:right;font-family:'DM Mono',monospace;white-space:nowrap";
  const cuerpo = filas.length ? filas.map(f => `<tr${f.vigente ? '' : ' style="opacity:.55"'}>
      <td style="${td};white-space:nowrap">${pmEsc(f.cod)}</td>
      <td style="${td}">${pmEsc(f.nombre)}${f.cotizacion ? ' <span class="badge" style="background:rgba(46,107,69,.1);color:var(--green)" title="Viene de una cotización">cotización</span>' : ''}</td>
      <td style="${td}${num}">${pmMoney(f.lista)}</td>
      <td style="${td}${num}">${f.especial === null ? '<span style="color:var(--cream2)">—</span>' : pmMoney(f.especial)}</td>
      <td style="${td}${num}">${f.desc ? f.desc + '%' : '<span style="color:var(--cream2)">—</span>'}</td>
      <td style="${td}${num};font-weight:700;color:var(--gold2)">${pmMoney(f.precio)}</td>
      <td style="${td};white-space:nowrap">${f.vence ? (f.vigente ? pmEsc(pfcFecha(f.vence)) : '<span class="badge" style="background:rgba(179,38,30,.1);color:var(--red)">vencido ' + pmEsc(pfcFecha(f.vence)) + '</span>') : '<span style="color:var(--cream2)">sin vencimiento</span>'}</td>
      <td style="${td};white-space:nowrap;text-align:right"><button class="btn btn-gold btn-xs" onclick="pfcEditar('${f.id}')">✎ Editar</button> <button class="btn btn-red btn-xs" onclick="pfcQuitar('${f.id}')" aria-label="Quitar ${pmEsc(f.nombre)}">✕</button></td>
    </tr>`).join('') : `<tr><td colspan="8" style="${td};text-align:center;color:var(--cream2);padding:18px">Este cliente aún no tiene productos asignados.</td></tr>`;
  const rent = typeof _rclVista !== 'undefined' && _rclVista === 'rent';
  const tabla = `${_pfcEdit ? pfcFormHTML(cli, filas) : ''}
    <div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;min-width:760px">
      <thead><tr><th style="${th}">Código</th><th style="${th}">Producto</th><th style="${th};text-align:right" title="Precio del maestro de productos">Precio de lista</th><th style="${th};text-align:right" title="Precio al que el cliente va a vender el producto">Precio especial</th><th style="${th};text-align:right" title="Descuento que PanMaestro da al cliente sobre el precio especial">Descuento</th><th style="${th};text-align:right" title="Precio con el que se factura y se valora el pedido">Precio de colocación</th><th style="${th}">Vence</th><th style="${th}"></th></tr></thead>
      <tbody>${cuerpo}</tbody></table></div>
    <div style="font-size:11px;color:var(--cream2);margin-top:8px">Precio de colocación = precio especial (lo que el cliente venderá; si no hay, el de lista) − descuento. Es con el que se factura y se valora el pedido comercial. Ej.: lista 3 500, el cliente lo venderá a 4 500, descuento 20 % → 3 600. Los pedidos ya hechos conservan el precio con que se tomaron. Precios sin IVA.</div>`;
  return `<div class="card">
    ${rclBarraVistas()}
    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;flex-wrap:wrap;margin-bottom:10px">
      <div>
        <div style="font-family:'Playfair Display',serif;font-size:20px;color:var(--gold2)">${pmEsc(cli.nombre)}</div>
        <div style="font-size:12px;color:var(--cream2)">${cli.codigo ? pmEsc(cli.codigo) + ' · ' : ''}${cli.tipo === 'comercial' ? 'Comercial' : 'Regular'}${cli.condicion_pago ? ' · ' + pmEsc(cli.condicion_pago) : ''}${cli.dias_credito ? ' · ' + cli.dias_credito + ' días de crédito' : ''}${cli.telefono ? ' · ' + pmEsc(cli.telefono) : ''}</div>
        <div style="font-size:12px;color:var(--cream2);margin-top:2px">${filas.length} producto${filas.length === 1 ? '' : 's'} en el portafolio${venc ? ` · <span style="color:var(--red)">${venc} vencido${venc === 1 ? '' : 's'} (no se ofrece${venc === 1 ? '' : 'n'} en los pedidos)</span>` : ''}</div>
      </div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
        <button ${marca('pfc-b-cod', _pfcOrden === 'cod')} onclick="pfcSetOrden('cod')">Por código</button>
        <button ${marca('pfc-b-alfa', _pfcOrden === 'alfa')} onclick="pfcSetOrden('alfa')">A→Z</button>
        ${rent ? '' : '<button class="btn btn-gold" onclick="pfcNuevo()">+ Agregar producto</button>'}
        <button class="btn btn-out" onclick="${rent ? 'rclImprimir()' : 'pfcImprimir()'}" ${filas.length ? '' : 'disabled'}>🖨 Imprimir</button>
      </div>
    </div>
    ${rent ? rclHTML(cli, hoy) : tabla}
  </div>`;
}

function pfcFormHTML(cli, filas) {
  const nuevo = _pfcEdit === 'nuevo';
  const f = nuevo ? null : filas.find(x => x.id === _pfcEdit);
  if (!nuevo && !f) { _pfcEdit = null; return ''; }
  const opciones = nuevo ? pfcOpcionesProd(pfcFiltrarProds(pfcDisponibles(), '')) : '';
  const lista = nuevo ? 0 : f.lista;
  const caja = 'width:100%';
  return `<div style="background:var(--sf);border:1px solid var(--border);border-radius:10px;padding:14px;margin-bottom:12px">
    <div style="font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:.7px;color:var(--cream2);margin-bottom:10px">${nuevo ? 'Agregar producto al portafolio' : 'Editar · ' + pmEsc(f.cod) + ' ' + pmEsc(f.nombre)}</div>
    <div class="row" style="gap:8px;flex-wrap:wrap;align-items:flex-end">
      ${nuevo ? `<div class="col" style="flex:3;min-width:240px"><label for="pfc-prod-q">Producto</label><input type="search" id="pfc-prod-q" style="${caja};margin-bottom:6px" placeholder="Escribe el nombre o código…" autocomplete="off" oninput="pfcBuscarProd(this.value)"><select id="pfc-prod" size="8" style="${caja};height:auto" aria-label="Lista de productos" onchange="pfcCalc()">${opciones}</select></div>` : ''}
      <div class="col sm" style="min-width:130px"><label for="pfc-esp">Precio especial ₡ (venta del cliente)</label><input type="number" id="pfc-esp" min="0" step="1" value="${!nuevo && f.especial !== null ? f.especial : ''}" placeholder="precio lista" oninput="pfcCalc()"></div>
      <div class="col sm" style="min-width:100px"><label for="pfc-desc">Descuento %</label><input type="number" id="pfc-desc" min="0" max="100" step="0.1" value="${nuevo ? 0 : f.desc}" oninput="pfcCalc()"></div>
      <div class="col sm" style="min-width:150px"><label for="pfc-vence">Vence (opcional)</label><input type="date" id="pfc-vence" value="${nuevo ? '' : f.vence}"></div>
      <div class="col" style="flex:none"><label>Precio de colocación</label><div id="pfc-calc" data-lista="${lista}" style="font-family:'DM Mono',monospace;font-weight:700;font-size:16px;color:var(--gold2);padding:6px 0">—</div></div>
    </div>
    <div style="display:flex;gap:6px;margin-top:10px"><button class="btn btn-gold" onclick="pfcGuardar()">💾 Guardar</button><button class="btn btn-out" onclick="pfcCancelar()">Cancelar</button></div>
  </div>`;
}

// precio de colocación en vivo dentro del formulario
function pfcCalc() {
  const el = document.getElementById('pfc-calc'); if (!el) return;
  let lista = Number(el.dataset.lista) || 0;
  const sel = document.getElementById('pfc-prod');
  if (sel) { const o = sel.options[sel.selectedIndex]; lista = o && o.value ? Number(o.dataset.lista) || 0 : 0; }
  const esp = document.getElementById('pfc-esp').value;
  const desc = document.getElementById('pfc-desc').value;
  if (sel && !sel.value) { el.textContent = '—'; return; }
  el.textContent = pmMoney(pfcPrecioCliente(esp === '' ? null : esp, lista, desc));
}

// ── Acciones ──
function pfcBuscar(v) {
  _pfcBusca = v;
  pfcRender();
  const q = document.getElementById('pfc-q');
  if (q) { q.focus(); q.setSelectionRange(v.length, v.length); }
}
function pfcToggleRegulares(on) { _pfcRegulares = !!on; pfcRender(); }
function pfcElegir(id) {
  _pfcCli = id; _pfcEdit = null; pfcRender();
  if (typeof _rclVista !== 'undefined' && _rclVista === 'rent') { _rclReal = null; rclCargarReal(); }   // la rentabilidad sigue al cliente elegido
}
function pfcSetOrden(o) { _pfcOrden = o; pfcRender(); }
function pfcNuevo() {
  _pfcEdit = 'nuevo'; pfcRender();
  const sel = document.getElementById('pfc-prod'); if (sel) sel.selectedIndex = -1;
  pfcCalc();
  const q = document.getElementById('pfc-prod-q'); if (q) q.focus();
}
function pfcEditar(id) { _pfcEdit = id; pfcRender(); pfcCalc(); const f = document.getElementById('pfc-esp'); if (f) f.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
function pfcCancelar() { _pfcEdit = null; pfcRender(); }

async function pfcGuardar() {
  if (!_pfcCli || !_pfcEdit) return;
  const num = id => { const v = document.getElementById(id).value; return v === '' ? null : Number(v); };
  const esp = num('pfc-esp'), desc = num('pfc-desc') || 0;
  const vence = document.getElementById('pfc-vence').value || null;
  if (esp !== null && !(esp >= 0)) { pmToast('El precio especial no es válido', 'err'); return; }
  if (!(desc >= 0 && desc <= 100)) { pmToast('El descuento debe estar entre 0 y 100 %', 'err'); return; }
  try {
    if (_pfcEdit === 'nuevo') {
      const prod = document.getElementById('pfc-prod').value;
      if (!prod) { pmToast('Elige un producto', 'err'); return; }
      // si el producto ya estuvo en este portafolio y se quitó, se reactiva esa fila en vez de duplicarla
      const previa = await pmDB.get('precios_cliente', { cliente_id: _pfcCli, producto_id: prod });
      if (previa && previa.length) {
        await pmDB.update('precios_cliente', previa[0].id, { precio_especial: esp, descuento_pct: desc, fecha_hasta: vence, activo: true });
      } else {
        await pmDB.insert('precios_cliente', { cliente_id: _pfcCli, producto_id: prod, escala: 'comercial', precio_especial: esp, descuento_pct: desc, fecha_hasta: vence, activo: true });
      }
      pmToast('Producto agregado al portafolio ✓');
    } else {
      await pmDB.update('precios_cliente', _pfcEdit, { precio_especial: esp, descuento_pct: desc, fecha_hasta: vence });
      pmToast('Portafolio actualizado ✓');
    }
    _pfcEdit = null;
    await pfcRecargarPrecios();
    pfcRender();
  } catch (e) {
    pmToast('No se pudo guardar: ' + e.message, 'err', 6000);
  }
}

async function pfcQuitar(id) {
  const f = pfcFilas(_pfcTodos, _pfcProds, _pfcCli, _pfcOrden, pmHoy()).find(x => x.id === id);
  if (!confirm('¿Quitar ' + (f ? f.cod + ' ' + f.nombre : 'este producto') + ' del portafolio?')) return;
  try {
    await pmDB.softDelete('precios_cliente', id);
    pmToast('Producto quitado del portafolio');
    await pfcRecargarPrecios();
    pfcRender();
  } catch (e) {
    pmToast('No se pudo quitar: ' + e.message, 'err', 6000);
  }
}

// ── Impresión: portafolio del cliente en una hoja carta ──
function pfcImprimir() {
  const cli = _pfcClientes.find(c => c.id === _pfcCli); if (!cli) return;
  const hoy = pmHoy();
  const filas = pfcFilas(_pfcTodos, _pfcProds, cli.id, _pfcOrden, hoy);
  if (!filas.length) { pmToast('Este cliente no tiene productos para imprimir', 'err'); return; }
  const venc = filas.filter(f => !f.vigente).length;
  const cuerpo = filas.map(f => `<tr class="${f.vigente ? '' : 'v'}">
    <td class="c">${pmEsc(f.cod)}</td><td>${pmEsc(f.nombre)}</td>
    <td class="n">${pmMoney(f.lista)}</td><td class="n">${f.desc ? f.desc + '%' : ''}</td>
    <td class="n p">${pmMoney(f.precio)}</td><td class="c">${f.vence ? (f.vigente ? pmEsc(pfcFecha(f.vence)) : 'Vencido') : ''}</td></tr>`).join('');
  const datos = [cli.codigo, cli.condicion_pago ? 'Pago: ' + cli.condicion_pago + (cli.dias_credito ? ' (' + cli.dias_credito + ' días)' : '') : '', cli.telefono].filter(Boolean).map(pmEsc).join(' · ');
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Portafolio · ${pmEsc(cli.nombre)}</title><style>
    @page{size:letter;margin:14mm}
    *{box-sizing:border-box}
    body{font-family:Arial,Helvetica,sans-serif;font-size:11.5px;color:#1B2420;margin:0}
    .top{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:3px solid #2E6B45;padding-bottom:8px;margin-bottom:12px}
    .marca{font-family:Georgia,serif;font-size:22px;font-weight:700;color:#2E6B45;letter-spacing:.3px}
    .marca small{display:block;font-family:Arial,sans-serif;font-size:10px;font-weight:400;color:#5A665F;letter-spacing:1.2px;text-transform:uppercase}
    .tit{text-align:right;font-size:10.5px;color:#5A665F}.tit b{display:block;font-size:15px;color:#1B2420}
    .cli{background:#EEF4EC;border-left:4px solid #2E6B45;padding:8px 12px;margin-bottom:12px;border-radius:0 6px 6px 0}
    .cli .n{font-size:16px;font-weight:700}.cli .d{color:#5A665F;margin-top:2px}
    table{width:100%;border-collapse:collapse}
    th{background:#2E6B45;color:#fff;font-size:9.5px;text-transform:uppercase;letter-spacing:.5px;padding:6px 7px;text-align:left}
    td{padding:6px 7px;border-bottom:1px solid #D9E2DB}
    tbody tr:nth-child(even) td{background:#F6F9F5}
    th.n,td.n{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}
    td.c{white-space:nowrap}
    td.p{font-weight:700;color:#1F4D31;font-size:12.5px}
    tr.v td{color:#999;text-decoration:line-through}
    thead{display:table-header-group}tr{page-break-inside:avoid}
    .pie{margin-top:12px;color:#5A665F;font-size:10px;display:flex;justify-content:space-between;gap:12px}
    </style></head><body>
    <div class="top"><div class="marca">PanMaestro<small>Pan artesanal · Costa Rica</small></div>
      <div class="tit"><b>Portafolio de precios</b>${pmEsc(pfcFecha(hoy))}</div></div>
    <div class="cli"><div class="n">${pmEsc(cli.nombre)}</div><div class="d">${datos || '&nbsp;'}</div></div>
    <table><thead><tr><th style="width:8%">Código</th><th>Producto</th><th class="n" style="width:13%">Precio de lista</th><th class="n" style="width:9%">Desc.</th><th class="n" style="width:14%">Precio de colocación</th><th style="width:12%">Vigencia</th></tr></thead>
    <tbody>${cuerpo}</tbody></table>
    <div class="pie"><span>${filas.length} producto${filas.length === 1 ? '' : 's'} · Precios en colones, sin IVA.${venc ? ' Los tachados están vencidos y no se ofrecen.' : ''}</span><span>Impreso el ${pmEsc(pfcFecha(hoy))}</span></div>
    <script>window.onload=function(){window.print()}<\/script></body></html>`;
  const w = window.open('', '_blank');
  if (!w) { pmToast('El navegador bloqueó la ventana de impresión', 'err'); return; }
  w.document.write(html);
  w.document.close();
}
