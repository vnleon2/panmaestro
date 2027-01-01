// ── 🖨 REPORTES ──────────────────────────────────────────
// ─── DOCUMENTOS — NOTA DE ENTREGA Y FACTURA ──────────────────────────────────
// Estados que se consideran "cerrados" (no aparecen en la lista)
const _DOC_ESTADOS_CERRADOS = ['pagado','entregado','colocado en recepción','en recepción pagado'];

function _docEstaAbierto(p) {
  const st = (p.status || '').toLowerCase();
  return !_DOC_ESTADOS_CERRADOS.some(c => st.includes(c));
}

async function repDocumentosRender() {
  // Punto 7 del plan de auditoría: los pedidos comerciales ahora viven
  // local en G.pedidosCom (comercial.js pasó a local-first), así que ya
  // no hace falta pedirlos a Supabase acá.
  const pedidos = G.pedidosCom
    .filter(_docEstaAbierto)
    .sort((a,b) => (b.numPed||'').localeCompare(a.numPed||''));

  if (!pedidos.length) {
    return '<div class="ph" style="padding:24px"><span class="ph-icon">📄</span>No hay pedidos comerciales abiertos</div>';
  }

  const filas = pedidos.map(p => {
    const lineas = p.lineas || [];
    const tot    = pmTotalCom(p);
    const items  = lineas.length;
    return `<div style="display:flex;align-items:center;gap:12px;padding:10px 14px;border-bottom:1px solid var(--border)">
      <input type="checkbox" class="doc-check" value="${p.id}"
        style="width:18px;height:18px;accent-color:var(--gold);cursor:pointer;flex-shrink:0">
      <div style="flex:1;min-width:0">
        <div style="font-weight:600;font-size:14px">${pmEsc(p.cliNom)}</div>
        <div style="font-size:11px;color:var(--cream2);margin-top:2px">
          ${pmFmtDateShort(p.date)} · ${p.numPed||'pendiente'} · ${items} producto${items!==1?'s':''} · ${pmMoney(tot)}
        </div>
      </div>
      <span style="font-size:11px;font-weight:600;padding:2px 10px;border-radius:10px;border:1px solid var(--border);color:var(--cream2)">${p.status}</span>
    </div>`;
  }).join('');

  return `<div class="card" style="padding:0;overflow:hidden">
    <div style="display:flex;justify-content:space-between;align-items:center;padding:14px 16px;border-bottom:1px solid var(--border)">
      <div>
        <div class="ctitle" style="margin-bottom:2px">📄 Documentos</div>
        <div style="font-size:11px;color:var(--cream2)">Pedidos abiertos — seleccioná uno o varios para imprimir</div>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="btn btn-out btn-sm" onclick="docSelTodos()">☑ Todos</button>
        <button class="btn btn-out btn-sm" onclick="docImprimirNota()">📋 Nota entrega</button>
        <button class="btn btn-gold btn-sm" onclick="docImprimirFactura()">🧾 Factura</button>
      </div>
    </div>
    <div id="doc-lista">${filas}</div>
  </div>`;
}

function docSelTodos() {
  const checks = document.querySelectorAll('.doc-check');
  const todosOn = [...checks].every(c => c.checked);
  checks.forEach(c => c.checked = !todosOn);
}

function _docGetSeleccionados() {
  const ids = [...document.querySelectorAll('.doc-check:checked')].map(c => c.value);
  if (!ids.length) { pmToast('Seleccioná al menos un pedido', 'err'); return null; }
  return ids.map(id => G.pedidosCom.find(p => String(p.id) === String(id))).filter(Boolean);
}

function docImprimirNota() {
  const peds = _docGetSeleccionados();
  if (!peds) return;
  _docAbrir(peds, 'nota');
}

function docImprimirFactura() {
  const peds = _docGetSeleccionados();
  if (!peds) return;
  _docAbrir(peds, 'factura');
}

function _docAbrir(peds, tipo) {
  const WIN_CSS = `
    *{box-sizing:border-box;margin:0;padding:0}
    body{font-family:'Helvetica Neue',Arial,sans-serif;font-size:13px;color:#1a1a1a;background:#fff;padding:0}
    .page{width:100%;max-width:720px;margin:0 auto;padding:32px 36px;page-break-after:always}
    .page:last-child{page-break-after:auto}
    .header{display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:28px;padding-bottom:16px;border-bottom:2px solid #1a1a1a}
    .brand{font-size:22px;font-weight:900;letter-spacing:-.5px;color:#1a1a1a}
    .brand-sub{font-size:11px;color:#666;margin-top:3px;text-transform:uppercase;letter-spacing:1px}
    .doc-tipo{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:2px;color:#666;text-align:right}
    .doc-num{font-size:20px;font-weight:900;color:#1a1a1a;text-align:right;margin-top:4px}
    .meta{display:flex;gap:32px;margin-bottom:24px}
    .meta-block label{font-size:10px;text-transform:uppercase;letter-spacing:.8px;color:#888;display:block;margin-bottom:3px}
    .meta-block .val{font-size:14px;font-weight:600}
    table{width:100%;border-collapse:collapse;margin-bottom:20px}
    thead tr{border-bottom:2px solid #1a1a1a}
    th{padding:8px 10px;text-align:left;font-size:10px;text-transform:uppercase;letter-spacing:.7px;color:#444;font-weight:700}
    th.r{text-align:right}
    td{padding:9px 10px;border-bottom:1px solid #e8e8e8;font-size:13px}
    td.r{text-align:right;font-weight:600}
    .total-row{border-top:2px solid #1a1a1a;border-bottom:none}
    .total-row td{padding-top:12px;font-weight:700;font-size:15px}
    .footer{margin-top:32px;padding-top:16px;border-top:1px solid #ddd;font-size:10px;color:#999;text-align:center}
    .sin-precio td.r{color:#fff}
    @media print{body{padding:0}.page{padding:28px 32px}}
  `;

  const esFactura = tipo === 'factura';

  const paginas = peds.map((p, idx) => {
    const fecha  = pmFmtDateShort ? pmFmtDateShort(p.date) : p.date;
    const docNum = String(p.id).slice(-6).padStart(6,'0');
    const lineas = (p.lineas || []).map(l => {
      const nombre = pmNombrePan(l.pid);
      const precio = l.precio != null ? l.precio : pmPrecioPan(l.pid) * (1-(l.desc||0)/100);
      const subtot = precio * (l.cant||1);
      const precioCol = esFactura
        ? `<td class="r">₡${precio.toLocaleString('es-CR')}</td><td class="r">₡${subtot.toLocaleString('es-CR')}</td>`
        : '';
      return `<tr>
        <td>${nombre}</td>
        <td class="r">${l.cant}</td>
        ${precioCol}
      </tr>`;
    }).join('');

    const totalRow = esFactura ? (() => {
      const tot = pmTotalComBruto(p);   // la factura no cambia: las notas de crédito van aparte
      return pmFilasEnvioIva(p, 3) + `<tr class="total-row">
        <td colspan="2">Total</td>
        <td class="r"></td>
        <td class="r">₡${tot.toLocaleString('es-CR')}</td>
      </tr>`;
    })() : '';

    const colHeaders = esFactura
      ? '<th class="r">Precio unit.</th><th class="r">Subtotal</th>'
      : '';

    return `<div class="page">
      <div class="header">
        <div>
          <div class="brand">Victor's Bakery &amp; Sweets</div>
          <div class="brand-sub">Panadería artesanal</div>
        </div>
        <div>
          <div class="doc-tipo">${esFactura ? 'Factura' : 'Nota de entrega'}</div>
          <div class="doc-num">#${docNum}</div>
        </div>
      </div>
      <div class="meta">
        <div class="meta-block"><label>Cliente</label><div class="val">${pmEsc(p.cliNom)}</div></div>
        <div class="meta-block"><label>Fecha</label><div class="val">${fecha}</div></div>
        <div class="meta-block"><label>Estado</label><div class="val">${p.status}</div></div>
      </div>
      <table>
        <thead><tr>
          <th>Producto</th>
          <th class="r">Cant.</th>
          ${colHeaders}
        </tr></thead>
        <tbody>
          ${lineas}
          ${totalRow}
        </tbody>
      </table>
      <div class="footer">Victor's Bakery &amp; Sweets — ${esFactura ? 'Factura' : 'Nota de entrega'} #${docNum}</div>
    </div>`;
  }).join('');

  const titulo = esFactura ? 'Facturas' : 'Notas de entrega';
  const win = window.open('', '_blank');
  win.document.write(`<!DOCTYPE html><html><head>
    <meta charset="UTF-8">
    <title>${titulo} — Victor's Bakery & Sweets</title>
    <style>${WIN_CSS}</style>
  </head><body>${paginas}<script>window.onload=()=>{window.print();}<\/script></body></html>`);
  win.document.close();
}

// ─── REPORTE CONTABLE — CONCILIACIÓN PEDIDOS vs VENTAS ───────────────────────
// ── Pedidos de Pan/Galleta pagados de un mes, sin depender de si ese día
// se visitó localmente en la pestaña de Pedidos ──
// PROBLEMA ENCONTRADO: pgCargarSb()/ppCargarSb() solo traen a G.pedidosPan/
// G.pedidosGalletas los pedidos del DÍA que está seleccionado en esa
// pestaña — no un mes completo. Si un mes (ej. agosto 2026) nunca se abrió
// día por día en Pedidos > Pan/Galleta en este navegador, G.pedidosPan/
// G.pedidosGalletas quedan vacíos para esas fechas, y el reporte/recálculo
// no encontraba nada que corregir aunque el descuadre sí existiera en
// Supabase. Esta función trae los pedidos DIRECTO de Supabase para el mes
// completo (igual que ya se hacía con Comercial), y calcula el total desde
// pedido_lineas.precio_applied (precio al momento del pedido) en vez del
// precio de catálogo actual — más preciso para conciliar.
async function _pmPedidosPagadosDelMes(tipo, mes) {
  const prefix = tipo === 'pan' ? 'PAN-' : 'GALL-';
  const out = [];
  const vistos = new Set();

  if (pmDB.disponible()) {
    let todos = [];
    try { todos = await pmDB.get('pedidos', { tipo }, '*'); }
    catch(e) { console.warn('[pmDB] _pmPedidosPagadosDelMes:', e.message); todos = []; }
    const filtrados = (todos||[]).filter(p => {
      const f = p.fecha || '';
      const st = (p.status||'').toLowerCase();
      return repFechaOk(f) && (st.includes('pagado') || st.includes('recepción'));
    });
    for (const sb of filtrados) {
      let total = 0;
      try {
        const lins = await pmDB.get('pedido_lineas', { pedido_id: sb.id }, '*');
        total = await _repMontoLineas(sb, lins);
      } catch(e) { console.warn('[pmDB] lineas de pedido', sb.id, e.message); }
      out.push({ _sbId: sb.id, date: sb.fecha, cli: sb.cliente_nom, status: sb.status, total, refId: null });
      vistos.add(sb.id);
    }
  }

  // Pedidos que solo viven en el caché local (nunca sincronizaron a
  // Supabase — offline puro) — se completan aparte, usando el precio de
  // catálogo actual porque no hay precio_applied guardado para ellos.
  const arrLocal = tipo === 'pan' ? G.pedidosPan : G.pedidosGalletas;
  const totalFn  = tipo === 'pan' ? pmTotalPan : pmTotalGall;
  arrLocal.filter(p => {
    const st = (p.status||'').toLowerCase();
    return repFechaOk(p.date||'') && (st.includes('pagado')||st.includes('recepción'))
      && (!p._sbId || !vistos.has(p._sbId));
  }).forEach(p => {
    out.push({ _sbId: p._sbId||null, date: p.date, cli: p.cliNom||p.cli, status: p.status, total: totalFn(p), refId: prefix+p.id });
  });

  return out;
}

async function repContable(mes) {
  if (!pmDB.disponible()) return '<div class="ph"><span class="ph-icon">⚠️</span>Sin conexión a Supabase</div>';

  const [anio, mesN] = mes.split('-');

  // Cargar ventas del mes desde Supabase — esta es la fuente de verdad:
  // la venta se contabiliza el día que se paga, no el día del pedido.
  let ventas = [];
  try {
    const todas = await pmDB.get('ventas', {});
    ventas = (todas||[]).filter(v => {
      const f = v.fecha_pago || v.created_at?.slice(0,10) || '';
      return repFechaOk(f);
    });
  } catch(e) {
    return `<div class="ph"><span class="ph-icon">⚠️</span>Error al cargar ventas: ${e.message}</div>`;
  }

  // ── Construir filas de conciliación ──
  // REDISEÑO (11 sep 2026): antes esto arrancaba desde los PEDIDOS del mes
  // (filtrados por la fecha del pedido) y buscaba su venta — así, un
  // pedido hecho en agosto pero marcado "Pagado" recién en septiembre
  // salía como "sin venta" en el reporte de agosto, aunque la venta sí
  // existiera (fechada en septiembre, que es como corresponde: la venta
  // se contabiliza el día que se paga, no el día del pedido — práctica
  // contable confirmada por Victor). Ahora arranca desde las VENTAS del
  // mes (ya cargadas arriba por fecha_pago) y busca su pedido de origen
  // para comparar montos — así el reporte de un mes muestra exactamente
  // lo que se pagó ese mes, sin importar cuándo se hizo el pedido.
  const filas = [];
  const _pedidoCache = {}; // evita pedir el mismo pedido dos veces

  for (const v of ventas) {
    const montoVen = parseFloat(v.total) || 0;
    let montoPed   = montoVen; // si no hay pedido de origen, no hay diferencia que mostrar
    let ref        = v.notas || '—';
    let cliente    = v.cliente_nom || '—';
    let fechaRef   = v.fecha_pago || '';
    const tipoLbl  = v.tipo === 'comercial' ? '🏪 Comercial'
                    : v.tipo === 'pan'       ? '🍞 Pan'
                    : v.tipo === 'galleta'   ? '🍪 Galleta'
                    : (v.tipo || '—');

    if (v.pedido_id) {
      try {
        let ped = _pedidoCache[v.pedido_id];
        if (ped === undefined) {
          ped = await pmDB.getById('pedidos', v.pedido_id);
          _pedidoCache[v.pedido_id] = ped;
        }
        if (ped) {
          cliente  = ped.cliente_nom || cliente;
          ref      = ped.numero_pedido || ref;
          fechaRef = ped.fecha || fechaRef;
          if (v.tipo === 'comercial') {
            montoPed = parseFloat(ped.total) || montoVen;
          } else {
            const lins = await pmDB.get('pedido_lineas', { pedido_id: ped.id }, '*');
            montoPed = await _repMontoLineas(ped, lins);
          }
        }
      } catch(e) { console.warn('[repContable] no se pudo cargar pedido', v.pedido_id, e.message); }
    }

    filas.push({
      tipo: tipoLbl,
      ref,
      cliente,
      fecha: pmFmtDateShort(v.fecha_pago || fechaRef),
      montoPed,
      montoVen,
      venta: v,
      diff: montoPed - montoVen
    });
  }

  // Ordenar por fecha de pago
  filas.sort((a,b) => a.fecha.localeCompare(b.fecha));

  // Totales
  const totalPeds  = filas.reduce((s,f) => s + f.montoPed, 0);
  const totalVents = filas.reduce((s,f) => s + f.montoVen, 0);
  const totalDiff  = totalPeds - totalVents;
  const conDiff    = filas.filter(f => Math.abs(f.diff) > 1).length;

  if (!filas.length) {
    return `<div class="card">
      <div class="ctitle">📊 Conciliación Contable</div>
      <div class="ph"><span class="ph-icon">📊</span>Sin ventas registradas en ${mes}</div>
    </div>`;
  }

  const rows = filas.map(f => {
    const tieneDiff = Math.abs(f.diff) > 1;
    const estado = tieneDiff
      ? `<span style="color:var(--amber);font-weight:700">⚠️ Dif. ${pmMoney(Math.abs(f.diff))}</span>`
      : `<span style="color:var(--green);font-weight:700">✓</span>`;
    const ventaCell = `<span id="vc-val-${f.venta.id}" style="font-family:'DM Mono',monospace">${pmMoney(f.montoVen)}</span>`;
    const editBtn = tieneDiff
      ? `<button class="btn btn-out btn-xs no-print" style="margin-left:6px;font-size:10px" onclick="contableEditVenta('${f.venta.id}',${f.montoVen})">✏️</button>`
      : '';
    return `<tr style="border-bottom:1px solid var(--border)">
      <td style="padding:8px 10px;font-size:11px;color:var(--cream2)">${f.fecha}</td>
      <td style="padding:8px 10px;font-size:11px">${f.tipo}</td>
      <td style="padding:8px 10px;font-weight:600">${f.cliente}</td>
      <td style="padding:8px 10px;font-size:10px;color:var(--cream2);font-family:'DM Mono',monospace">${f.ref}</td>
      <td style="padding:8px 10px;text-align:right;font-family:'DM Mono',monospace;font-weight:700">${pmMoney(f.montoPed)}</td>
      <td style="padding:8px 10px;text-align:right" id="vc-cell-${f.venta.id}">
        ${ventaCell}${editBtn}
      </td>
      <td style="padding:8px 10px;text-align:center" id="vc-estado-${f.venta.id}">${estado}</td>
    </tr>`;
  }).join('');

  const alertas = conDiff > 0 ? `
    <div style="background:rgba(220,38,38,.08);border:1px solid rgba(220,38,38,.2);border-radius:10px;padding:12px 16px;margin-bottom:16px">
      <span style="color:var(--amber);font-size:13px">⚠️ ${conDiff} venta(s) con diferencia de monto contra su pedido de origen</span>
    </div>` : `
    <div style="background:rgba(22,163,74,.08);border:1px solid rgba(22,163,74,.2);border-radius:10px;padding:12px 16px;margin-bottom:16px">
      <span style="color:var(--green);font-size:13px">✓ Conciliación completa — todas las ventas cuadran con su pedido</span>
    </div>`;


  return `<div class="card" id="rep-contable-inner">
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px;flex-wrap:wrap;gap:8px">
      <div>
        <div style="font-family:'Playfair Display',serif;font-size:20px;font-weight:900;color:var(--cream)">📊 Conciliación Contable</div>
        <div style="font-size:12px;color:var(--cream2);margin-top:2px">${mes} · ${filas.length} venta(s) registrada(s)</div>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
        ${repStatBox('Pedidos', pmMoney(totalPeds))}
        ${repStatBox('Ventas', pmMoney(totalVents))}
        ${repStatBox('Diferencia', pmMoney(Math.abs(totalDiff)))}
        ${conDiff>0 ? `<button class="btn btn-out btn-sm no-print" onclick="contableRecalcularTodo('${mes}')">🔧 Recalcular todo</button>` : ''}
        <button class="btn btn-gold btn-sm no-print" onclick="repPrintSection('rep-contable-inner')">🖨 Imprimir</button>
      </div>
    </div>
    ${alertas}
    <div style="overflow-x:auto">
      <table style="width:100%;border-collapse:collapse;font-size:13px">
        <thead><tr style="border-bottom:2px solid var(--border);background:rgba(200,146,42,.06)">
          <th style="padding:8px 10px;text-align:left;font-size:10px;text-transform:uppercase;letter-spacing:.6px">Fecha</th>
          <th style="padding:8px 10px;text-align:left;font-size:10px;text-transform:uppercase;letter-spacing:.6px">Tipo</th>
          <th style="padding:8px 10px;text-align:left;font-size:10px;text-transform:uppercase;letter-spacing:.6px">Cliente</th>
          <th style="padding:8px 10px;text-align:left;font-size:10px;text-transform:uppercase;letter-spacing:.6px">Referencia</th>
          <th style="padding:8px 10px;text-align:right;font-size:10px;text-transform:uppercase;letter-spacing:.6px">Pedido</th>
          <th style="padding:8px 10px;text-align:right;font-size:10px;text-transform:uppercase;letter-spacing:.6px">Venta</th>
          <th style="padding:8px 10px;text-align:center;font-size:10px;text-transform:uppercase;letter-spacing:.6px">Estado</th>
        </tr></thead>
        <tbody>${rows}</tbody>
        <tfoot><tr style="border-top:2px solid var(--border);background:rgba(200,146,42,.08)">
          <td colspan="4" style="padding:10px;font-weight:700">TOTAL</td>
          <td style="padding:10px;text-align:right;font-family:'DM Mono',monospace;font-weight:900;color:var(--gold)">${pmMoney(totalPeds)}</td>
          <td style="padding:10px;text-align:right;font-family:'DM Mono',monospace;font-weight:900;color:var(--gold)">${pmMoney(totalVents)}</td>
          <td style="padding:10px;text-align:center;font-weight:700;color:${Math.abs(totalDiff)<1?'var(--green)':'var(--red)'}">
            ${Math.abs(totalDiff)<1?'✓ Cuadrado':'⚠️ Dif. '+pmMoney(Math.abs(totalDiff))}
          </td>
        </tr></tfoot>
      </table>
    </div>
  </div>`;
}

// ── Edición directa de venta en conciliación contable ──
function contableEditVenta(ventaId, montoActual) {
  const cell = document.getElementById('vc-cell-' + ventaId);
  if (!cell) return;
  cell.innerHTML = `
    <input type="number" id="vc-input-${ventaId}" value="${montoActual}" min="0" step="1"
      style="width:110px;padding:4px 7px;background:var(--sf);border:1px solid var(--gold);border-radius:6px;color:var(--cream);font-size:12px;font-family:'DM Mono',monospace;text-align:right">
    <button class="btn btn-gold btn-xs no-print" style="margin-left:4px;font-size:10px" onclick="contableGuardarVenta('${ventaId}')">💾</button>
    <button class="btn btn-out btn-xs no-print" style="margin-left:2px;font-size:10px" onclick="repRender()">✕</button>`;
  document.getElementById('vc-input-' + ventaId)?.focus();
}

async function contableGuardarVenta(ventaId) {
  const input = document.getElementById('vc-input-' + ventaId);
  if (!input) return;
  const nuevoTotal = parseFloat(input.value);
  if (isNaN(nuevoTotal) || nuevoTotal < 0) { pmToast('Monto inválido', 'err'); return; }
  try {
    await pmDB.update('ventas', ventaId, { total: nuevoTotal });
    pmToast('Venta actualizada ✓');
    repRender();
  } catch(e) {
    pmToast('Error al guardar: ' + e.message, 'err');
  }
}

// ── Recalcular todo: corrige de un solo golpe las ventas del mes cuyo
// monto no coincide con el de su pedido de origen. REDISEÑO (11 sep
// 2026): antes esta función también intentaba "crear ventas faltantes"
// buscando pedidos del mes sin venta — pero eso partía del mismo error
// de fondo que el reporte (comparaba por fecha del PEDIDO, no de pago),
// así que nunca encontraba nada real que crear y corría el riesgo de
// duplicar una venta que en realidad ya existía, solo que fechada en
// otro mes (que es correcto: la venta se contabiliza cuando se paga).
// Ahora solo corrige montos — igual que hace el reporte para armar sus
// filas: parte de las ventas del mes y las compara contra su pedido.
async function contableRecalcularTodo(mes) {
  if (!pmDB.disponible()) { pmToast('Sin conexión a Supabase', 'err'); return; }
  if (!confirm(`Esto va a corregir el monto de las ventas de ${mes} que no coincidan con su pedido de origen. ¿Continuar?`)) return;

  let ventas = [];
  try {
    const todas = await pmDB.get('ventas', {});
    ventas = (todas||[]).filter(v => {
      const f = v.fecha_pago || v.created_at?.slice(0,10) || '';
      return f.startsWith(mes);
    });
  } catch(e) { pmToast('Error al cargar ventas: ' + e.message, 'err'); return; }

  let corregidas = 0, errores = 0;
  const _pedidoCache = {};

  for (const v of ventas) {
    if (!v.pedido_id) continue; // sin pedido de origen no hay con qué comparar
    try {
      let ped = _pedidoCache[v.pedido_id];
      if (ped === undefined) {
        ped = await pmDB.getById('pedidos', v.pedido_id);
        _pedidoCache[v.pedido_id] = ped;
      }
      if (!ped) continue;

      let montoPed;
      if (v.tipo === 'comercial') {
        montoPed = parseFloat(ped.total) || 0;
      } else {
        const lins = await pmDB.get('pedido_lineas', { pedido_id: ped.id }, '*');
        montoPed = await _repMontoLineas(ped, lins);
      }

      if (Math.abs(montoPed - (parseFloat(v.total)||0)) > 1) {
        await pmDB.update('ventas', v.id, { total: montoPed });
        corregidas++;
      }
    } catch(e) { errores++; console.warn('[pmDB] recalcularTodo:', e.message); }
  }

  pmToast(`✓ ${corregidas} venta(s) corregida(s)${errores?', '+errores+' con error':''}`, errores ? 'err' : 'ok');
  repRender();
}

let repCurrentTab = 'pan';
function repTab(tab, btn) {
  repCurrentTab = tab;
  if (typeof rgoLimpiar === 'function') { rgoLimpiar(); rgoBarra(tab); }
  document.querySelectorAll('#rep-pills .pill').forEach(p => p.classList.remove('on'));
  if (btn) btn.classList.add('on');
  repRender();
}

async function repRender() {
  const fechaEl = document.getElementById('r-fecha');
  const mesEl   = document.getElementById('r-mes');
  if (!fechaEl) { setTimeout(repRender, 100); return; }
  if (!fechaEl.value) fechaEl.value = pmHoy();
  // Pestañas por mes: Gastos, Ventas y Mensual aceptan el mes vacío cuando hay un rango (el rango manda solo);
  // las demás siempre necesitan un mes.
  const _rangoMes = !!((document.getElementById('r-mdesde') || {}).value || (document.getElementById('r-mhasta') || {}).value);
  const _mesOpcional = ['gastos', 'ventas', 'mensual'].includes(repCurrentTab) && _rangoMes;
  if (mesEl && !mesEl.value && !_mesOpcional) mesEl.value = pmHoy().slice(0,7);
  const fecha = fechaEl.value;
  // Facturas por Cliente: si se escribió Desde / Hasta, el rango manda solo (puede cruzar meses); el mes solo vale sin rango.
  const _rangoManda = repCurrentTab === 'facxcli' && _rangoMes;
  const mes   = _rangoManda ? '' : (mesEl ? mesEl.value : pmHoy().slice(0,7));
  repFiltroFechas(mes);
  const out   = document.getElementById('rep-out');
  if (!out) { console.error('rep-out NOT FOUND'); return; }
  try {
    let html = '';
    if (typeof rgoBarra === 'function') { rgoBarra(repCurrentTab); await rgoCargar(repCurrentTab); }
    if (repCurrentTab === 'pan')              html = repPan(fecha);
    else if (repCurrentTab === 'galletas')    html = repGall(fecha);
    else if (repCurrentTab === 'comercial')   html = await repCom(fecha);
    else if (repCurrentTab === 'produccion')  html = repProduccion(fecha);
    else if (repCurrentTab === 'gastos')      html = await repGastos(mes);
    else if (repCurrentTab === 'ventas')      html = await repVentas(mes);
    else if (repCurrentTab === 'mensual')     html = await repMensual(mes);
    else if (repCurrentTab === 'documentos')  html = await repDocumentosRender();
    else if (repCurrentTab === 'emision')     html = await emisionRender();
    else if (repCurrentTab === 'contable')    html = await repContable(mes);
    else if (repCurrentTab === 'facxcli')     html = await repFacturasCliente(mes);
    else if (repCurrentTab === 'nopagados')   html = await repNoPagados();
    else if (repCurrentTab === 'otif')        html = await otifReporte();
    else if (repCurrentTab === 'precioventa') html = await pvReporteHTML();
    else if (repCurrentTab === 'precioventastd') html = await pvsReporteHTML();
    else if (repCurrentTab === 'explosion')   html = await exReporteHTML();
    else if (repCurrentTab === 'control')     html = await rcReporteHTML();
    else if (repCurrentTab === 'pedfechas')   html = await repPedidosFecha();
    else html = '<div style="padding:20px;color:var(--cream)">Tab: ' + repCurrentTab + ' — no reconocido</div>';
    out.innerHTML = html;
  } catch(e) {
    out.innerHTML = '<div style="padding:20px;background:#c04040;color:#fff;border-radius:8px"><strong>Error en reporte:</strong><br>' + e.message + '<br><small>' + e.stack + '</small></div>';
    console.error('repRender error:', e);
  }
}

function repStatBox(label, val, color='var(--gold2)') {
  return `<div style="text-align:center;background:var(--bg3);border:1px solid var(--border);border-radius:8px;padding:8px 14px">
    <div style="font-size:10px;color:var(--cream2);text-transform:uppercase;letter-spacing:.8px">${label}</div>
    <div style="font-family:'Playfair Display',serif;font-size:22px;font-weight:900;color:${color};line-height:1.1">${val}</div>
  </div>`;
}

function repPrintSection(id) {
  const el = document.getElementById(id);
  if (!el) return;
  const w = window.open('','_blank','width=900,height=700');
  w.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8">
    <title>PanMaestro — Reporte</title>
    <link rel="preconnect" href="https://fonts.googleapis.com">
    <link href="https://fonts.googleapis.com/css2?family=Playfair+Display:wght@700;900&family=DM+Sans:wght@400;600&family=DM+Mono&display=swap" rel="stylesheet">
    <style>
      *{box-sizing:border-box;margin:0;padding:0}
      body{font-family:'DM Sans',sans-serif;font-size:13px;color:#1a1006;padding:32px;background:#fff}
      h1{font-family:'Playfair Display',serif;font-size:22px;font-weight:900;margin-bottom:4px}
      h2{font-family:'Playfair Display',serif;font-size:15px;font-weight:700;padding:6px 0 4px;border-bottom:2px solid #C8922A;margin:16px 0 8px;display:flex;justify-content:space-between}
      .rep-header{display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:20px;flex-wrap:wrap;gap:12px}
      .stats{display:flex;gap:12px;flex-wrap:wrap}
      .stat{text-align:center;border:1px solid #e0c88a;border-radius:8px;padding:8px 16px}
      .stat-label{font-size:10px;text-transform:uppercase;letter-spacing:.8px;color:#7a6040}
      .stat-val{font-family:'Playfair Display',serif;font-size:22px;font-weight:900;color:#C8922A;line-height:1.1}
      table{width:100%;border-collapse:collapse;margin-bottom:6px}
      th{background:#f5e8d0;padding:6px 10px;text-align:left;font-size:11px;text-transform:uppercase;letter-spacing:.6px}
      td{padding:6px 10px;border-bottom:1px solid #e8dcc8}
      tfoot td{font-weight:700;background:#fdf5e6;border-top:2px solid #C8922A}
      .badge{display:inline-block;padding:2px 8px;border-radius:20px;font-size:10px;font-weight:700;background:#e8dcc8;color:#5a3a10}
      .inst{font-size:10px;color:#4060a0}
      .mono{font-family:'DM Mono',monospace}
      .no-data{color:#999;padding:16px;text-align:center}
      .no-print{display:none!important}
      @media print{body{padding:16px}}
    </style>
  </head><body>`);
  w.document.write(el.innerHTML);
  w.document.write('</body></html>');
  w.document.close();
  w.focus();
  setTimeout(() => w.print(), 600);
}

function repPan(fecha) {
  const todos = rgoFiltrar('pan', G.pedidosPan);
  const peds = rgoSel('pan', todos);
  const panel = rgoPanel('pan', todos, pmTotalPan);
  if (todos.length && !peds.length) return panel + '<div class="ph"><span class="ph-icon">☑️</span>Escoge al menos un pedido de la lista</div>';
  if (!peds.length) {
    const total = G.pedidosPan.length;
    const fechas = [...new Set(G.pedidosPan.map(p=>p.date))].sort().reverse().slice(0,5);
    const sugerencias = fechas.length ? `<div style="margin-top:14px;font-size:12px;color:var(--cream2)">
      Fechas con pedidos: ${fechas.map(f=>`<button class="btn btn-out btn-sm" style="margin:2px" onclick="document.getElementById('r-fecha').value='${f}';repRender()">${pmFmtDateShort(f)}</button>`).join(' ')}
    </div>` : '<div style="margin-top:10px;font-size:12px;color:var(--cream2)">No hay pedidos de pan en el sistema aún.</div>';
    return `<div class="ph" style="flex-direction:column;align-items:flex-start;padding:24px">
      <span style="font-size:32px">📋</span>
      <div style="font-size:15px;font-weight:600;color:var(--cream);margin:8px 0 4px">Sin pedidos de pan para ${rgoTxt()}</div>
      <div style="font-size:12px;color:var(--cream2)">Total en sistema: <strong>${total}</strong> pedido(s)</div>
      ${sugerencias}
    </div>`;
  }
  let totalU=0, totalRev=0, comU=0, comRev=0;
  const esComida = pid => !!(typeof pmGetRest === 'function' && pmGetRest(pid));
  const byProd = {};
  peds.forEach(p => {
    p.lineas.forEach(l => {
      if (esComida(l.pid)) { comU += l.cant||1; comRev += pmPrecioLineaPan(l)*(l.cant||1); }
      else { totalU += l.cant||1; totalRev += pmPrecioLineaPan(l)*(l.cant||1); }
      if (!byProd[l.pid]) byProd[l.pid] = [];
      byProd[l.pid].push({cli:p.cli, cant:l.cant||1, inst:l.inst||'', status:p.status, pr:pmPrecioLineaPan(l)});
    });
  });

  let inner = `
    <div class="rep-header">
      <div>
        <div style="font-family:'Playfair Display',serif;font-size:20px;font-weight:900;color:var(--cream)">🍞 Reporte Pan del Día</div>
        <div style="font-size:12px;color:var(--cream2);margin-top:2px">${rgoTxt()}</div>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
        ${repStatBox('Clientes', peds.length)}
        ${repStatBox('Unidades', totalU)}
        ${repStatBox('Total pan', pmMoney(totalRev))}
        ${comU ? repStatBox('🍽️ Comida (ud)', comU) + repStatBox('Total comida', pmMoney(comRev)) + repStatBox('Total general', pmMoney(totalRev + comRev)) : ''}
        <button class="btn btn-gold btn-sm no-print" onclick="repPrintSection('rep-pan-inner')" style="align-self:flex-end">🖨 Imprimir</button>
      </div>
    </div>`;

  const _repPanBloque = pan => {
    const rows = byProd[pan.id];
    if (!rows) return;
    const tot = rows.reduce((s,r)=>s+r.cant, 0);
    const rev = rows.reduce((s,r)=>s+r.pr*r.cant, 0);
    inner += `
      <div style="margin-bottom:18px">
        <div style="font-family:'Playfair Display',serif;font-size:15px;font-weight:700;
          padding:8px 12px;border-left:4px solid var(--gold);background:rgba(200,146,42,.08);
          margin-bottom:8px;display:flex;justify-content:space-between;align-items:center;border-radius:0 8px 8px 0">
          <span>${pan.nombre}</span>
          <span style="font-size:13px;color:var(--cream2)">${tot} ud · ${pmMoney(rev)}</span>
        </div>
        <table class="rep-tbl">
          <thead><tr>
            <th>Cliente</th><th>Cant.</th><th>Instrucción</th><th>Estado</th>
            <th style="text-align:right">Subtotal</th>
          </tr></thead>
          <tbody>
            ${rows.map(r=>`<tr>
              <td style="font-weight:600">${pmEsc(r.cli)}</td>
              <td style="font-family:'DM Mono',monospace;font-weight:700">${r.cant}</td>
              <td style="font-size:11px;color:var(--blue)">${pmEsc(r.inst)||'—'}</td>
              <td>${pmBadge(r.status)}</td>
              <td style="text-align:right;font-family:'DM Mono',monospace">${pmMoney(r.pr*r.cant)}</td>
            </tr>`).join('')}
          </tbody>
        </table>
      </div>`;
  };
  G.tiposPan.forEach(_repPanBloque);
  if (comU) {
    inner += `<div style="font-family:'Playfair Display',serif;font-size:17px;font-weight:900;color:var(--cream);margin:26px 0 10px;padding-top:10px;border-top:2px solid var(--gold)">🍽️ Comida</div>`;
    (G.tiposRestaurante || []).forEach(_repPanBloque);
  }

  // Resumen por cliente al final
  const byCli = {};
  peds.forEach(p => {
    const t = (p.lineas||[]).reduce((s,l)=>s+l.cant,0);
    const m = pmTotalPan(p);
    if (t) byCli[p.cli] = { unid:t, total:m, status:p.status };
  });
  inner += `
    <div style="margin-top:10px">
      <div style="font-family:'Playfair Display',serif;font-size:15px;font-weight:700;
        padding:8px 12px;border-left:4px solid var(--blue);background:rgba(74,128,192,.08);
        margin-bottom:8px;border-radius:0 8px 8px 0">Resumen por cliente</div>
      <table class="rep-tbl">
        <thead><tr><th>Cliente</th><th>Unidades</th><th>Estado</th><th style="text-align:right">Total</th></tr></thead>
        <tbody>
          ${Object.entries(byCli).map(([cli,d])=>`<tr>
            <td style="font-weight:600">${pmEsc(cli)}</td>
            <td style="font-family:'DM Mono',monospace;font-weight:700">${d.unid}</td>
            <td>${pmBadge(d.status)}</td>
            <td style="text-align:right;font-family:'DM Mono',monospace">${pmMoney(d.total)}</td>
          </tr>`).join('')}
        </tbody>
        <tfoot><tr>
          <td><strong>TOTAL</strong></td>
          <td><strong>${totalU}</strong></td>
          <td></td>
          <td style="text-align:right;font-family:'DM Mono',monospace"><strong>${pmMoney(totalRev)}</strong></td>
        </tr></tfoot>
      </table>
    </div>`;

  return panel + `<div class="card" id="rep-pan-inner">${inner}</div>`;
}

function repGall(fecha) {
  const todos = rgoFiltrar('galleta', G.pedidosGalletas);
  const peds = rgoSel('galleta', todos);
  const panel = rgoPanel('galleta', todos, pmTotalGall);
  if (todos.length && !peds.length) return panel + '<div class="ph"><span class="ph-icon">☑️</span>Escoge al menos un pedido de la lista</div>';
  if (!peds.length) {
    const total = G.pedidosGalletas.length;
    const fechas = [...new Set(G.pedidosGalletas.map(p=>p.date))].sort().reverse().slice(0,5);
    const sugerencias = fechas.length ? `<div style="margin-top:14px;font-size:12px;color:var(--cream2)">
      Fechas con pedidos: ${fechas.map(f=>`<button class="btn btn-out btn-sm" style="margin:2px" onclick="document.getElementById('r-fecha').value='${f}';repRender()">${pmFmtDateShort(f)}</button>`).join(' ')}
    </div>` : '<div style="margin-top:10px;font-size:12px;color:var(--cream2)">No hay pedidos de galletas en el sistema aún.</div>';
    return `<div class="ph" style="flex-direction:column;align-items:flex-start;padding:24px">
      <span style="font-size:32px">🍪</span>
      <div style="font-size:15px;font-weight:600;color:var(--cream);margin:8px 0 4px">Sin pedidos de galletas para ${rgoTxt()}</div>
      <div style="font-size:12px;color:var(--cream2)">Total en sistema: <strong>${total}</strong> pedido(s)</div>
      ${sugerencias}
    </div>`;
  }
  let totalU=0, totalRev=0;
  const byProd = {};
  peds.forEach(p => {
    p.lineas.forEach(l => {
      totalU += l.cant||1;
      totalRev += pmPrecioLineaGall(l)*(l.cant||1);
      if (!byProd[l.pid]) byProd[l.pid] = [];
      byProd[l.pid].push({cli:p.cli, cant:l.cant||1, inst:l.inst||'', status:p.status, pr:pmPrecioLineaGall(l)});
    });
  });

  let inner = `
    <div class="rep-header">
      <div>
        <div style="font-family:'Playfair Display',serif;font-size:20px;font-weight:900;color:var(--cream)">🍪 Reporte Galletas del Día</div>
        <div style="font-size:12px;color:var(--cream2);margin-top:2px">${rgoTxt()}</div>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
        ${repStatBox('Clientes', peds.length)}
        ${repStatBox('Unidades', totalU)}
        ${repStatBox('Total', pmMoney(totalRev))}
        <button class="btn btn-gold btn-sm no-print" onclick="repPrintSection('rep-gall-inner')" style="align-self:flex-end">🖨 Imprimir</button>
      </div>
    </div>`;

  G.tiposGalleta.forEach(gal => {
    const rows = byProd[gal.id];
    if (!rows) return;
    const tot = rows.reduce((s,r)=>s+r.cant, 0);
    const rev = rows.reduce((s,r)=>s+r.pr*r.cant, 0);
    inner += `
      <div style="margin-bottom:18px">
        <div style="font-family:'Playfair Display',serif;font-size:15px;font-weight:700;
          padding:8px 12px;border-left:4px solid var(--gold);background:rgba(200,146,42,.08);
          margin-bottom:8px;display:flex;justify-content:space-between;align-items:center;border-radius:0 8px 8px 0">
          <span>${gal.nombre}</span>
          <span style="font-size:13px;color:var(--cream2)">${tot} ud · ${pmMoney(rev)}</span>
        </div>
        <table class="rep-tbl">
          <thead><tr>
            <th>Cliente</th><th>Cant.</th><th>Instrucción</th><th>Estado</th>
            <th style="text-align:right">Subtotal</th>
          </tr></thead>
          <tbody>
            ${rows.map(r=>`<tr>
              <td style="font-weight:600">${pmEsc(r.cli)}</td>
              <td style="font-family:'DM Mono',monospace;font-weight:700">${r.cant}</td>
              <td style="font-size:11px;color:var(--blue)">${pmEsc(r.inst)||'—'}</td>
              <td>${pmBadge(r.status)}</td>
              <td style="text-align:right;font-family:'DM Mono',monospace">${pmMoney(r.pr*r.cant)}</td>
            </tr>`).join('')}
          </tbody>
        </table>
      </div>`;
  });

  const byCli = {};
  peds.forEach(p => {
    const t = (p.lineas||[]).reduce((s,l)=>s+l.cant,0);
    const m = pmTotalGall(p);
    if (t) byCli[p.cli] = { unid:t, total:m, status:p.status };
  });
  inner += `
    <div style="margin-top:10px">
      <div style="font-family:'Playfair Display',serif;font-size:15px;font-weight:700;
        padding:8px 12px;border-left:4px solid var(--blue);background:rgba(74,128,192,.08);
        margin-bottom:8px;border-radius:0 8px 8px 0">Resumen por cliente</div>
      <table class="rep-tbl">
        <thead><tr><th>Cliente</th><th>Unidades</th><th>Estado</th><th style="text-align:right">Total</th></tr></thead>
        <tbody>
          ${Object.entries(byCli).map(([cli,d])=>`<tr>
            <td style="font-weight:600">${pmEsc(cli)}</td>
            <td style="font-family:'DM Mono',monospace;font-weight:700">${d.unid}</td>
            <td>${pmBadge(d.status)}</td>
            <td style="text-align:right;font-family:'DM Mono',monospace">${pmMoney(d.total)}</td>
          </tr>`).join('')}
        </tbody>
        <tfoot><tr>
          <td><strong>TOTAL</strong></td>
          <td><strong>${totalU}</strong></td>
          <td></td>
          <td style="text-align:right;font-family:'DM Mono',monospace"><strong>${pmMoney(totalRev)}</strong></td>
        </tr></tfoot>
      </table>
    </div>`;

  return panel + `<div class="card" id="rep-gall-inner">${inner}</div>`;
}

async function repCom(fecha) {
  // Punto 7 del plan de auditoría: pedidos comerciales ahora viven local
  // en G.pedidosCom — ya no hace falta pedirlos a Supabase acá.
  const todos = rgoFiltrar('com', G.pedidosCom);
  const peds = rgoSel('com', todos);
  const panel = rgoPanel('com', todos, pmTotalCom);
  if (!todos.length) return `<div class="ph"><span class="ph-icon">🏪</span>Sin pedidos comerciales para ${rgoTxt()}</div>`;
  if (!peds.length) return panel + '<div class="ph"><span class="ph-icon">☑️</span>Escoge al menos un pedido de la lista</div>';

  const prods = pmTodosProductos();
  const getProd = pid => prods.find(p => p.id === pid) || { nombre: pid || '(producto)', precio: 0 };

  const pedsFiltro = peds;

  let totalGlobal = 0, totalBruto = 0, totalNc = 0;
  const bloques = pedsFiltro.map(p => {
    const lineas = p.lineas || [];
    const tot    = pmTotalCom(p);                  // a cobrar (neto de notas de crédito)
    const bruto  = pmTotalComBruto(p);             // lo facturado originalmente
    const ncsV   = (p.ncs || []).filter(n => n.estado !== 'anulada');
    const ncsA   = (p.ncs || []).filter(n => n.estado === 'anulada');
    const ncMonto = pmNcMonto(p);
    const envio  = pmEnvioCom(p);
    totalGlobal += tot; totalBruto += bruto; totalNc += ncMonto;

    const rows = lineas.map(l => {
      const prod   = getProd(l.pid);
      const pr     = l.precio || 0;
      const subtot = pr * (l.cant||1);
      // Notas de crédito que tocan esta línea
      const clave = String(l._sbId || l.lid);
      const ncLin = [];
      ncsV.forEach(n => (Array.isArray(n.detalle) ? n.detalle : []).forEach(d => {
        if (String(d.linea_id || d.lid) === clave) ncLin.push(`↩️ ${pmEsc(n.numero)} −${pmMoney(Number(d.monto) || 0)}`);
      }));
      const marcaNc = ncLin.length ? `<div style="font-size:10px;color:var(--red);margin-top:2px">${ncLin.join(' · ')}</div>` : '';
      return `<tr>
        <td>${pmEsc(prod.nombre)}${marcaNc}</td>
        <td style="text-align:center;font-family:'DM Mono',monospace;font-weight:700">${l.cant}</td>
        <td style="text-align:right;color:var(--cream2);font-family:'DM Mono',monospace">${l.desc||0}%</td>
        <td style="text-align:right;font-family:'DM Mono',monospace">${pmMoney(pr)}</td>
        <td style="text-align:right;font-family:'DM Mono',monospace;font-weight:700;color:var(--gold)">${pmMoney(subtot)}</td>
      </tr>`;
    }).join('');

    return `<div style="background:var(--sf);border-radius:12px;padding:16px;margin-bottom:12px;border:1px solid var(--border)">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px">
        <div>
          <div style="font-weight:700;font-size:15px">${pmEsc(p.cliNom)}</div>
          <div style="font-size:11px;color:var(--cream2);margin-top:2px">
            ${pmFmtDate(p.date)} · ${p.numPed||'pendiente'} · ${pmBadge(p.status)}
          </div>
        </div>
        <div style="text-align:right">
          ${ncMonto > 0 ? `<div style="font-family:'DM Mono',monospace;font-size:12px;color:var(--cream2);text-decoration:line-through">${pmMoney(bruto)}</div>` : ''}
          <div style="font-family:'DM Mono',monospace;font-size:18px;font-weight:900;color:var(--gold)">${pmMoney(tot)}</div>
        </div>
      </div>
      <table style="width:100%;border-collapse:collapse;font-size:13px">
        <thead><tr style="border-bottom:1px solid var(--border)">
          <th style="padding:6px 8px;text-align:left;font-size:10px;text-transform:uppercase;letter-spacing:.6px">Producto</th>
          <th style="padding:6px 8px;text-align:center;font-size:10px;text-transform:uppercase;letter-spacing:.6px">Cant.</th>
          <th style="padding:6px 8px;text-align:right;font-size:10px;text-transform:uppercase;letter-spacing:.6px">Desc.</th>
          <th style="padding:6px 8px;text-align:right;font-size:10px;text-transform:uppercase;letter-spacing:.6px">Precio unit.</th>
          <th style="padding:6px 8px;text-align:right;font-size:10px;text-transform:uppercase;letter-spacing:.6px">Subtotal</th>
        </tr></thead>
        <tbody>${rows}</tbody>
        <tfoot>${(ncMonto > 0 || ncsA.length || envio > 0) ? (() => {
          const f = (txt, val, est) => `<tr><td colspan="4" style="padding:4px 8px;text-align:right;color:var(--cream2);${est || ''}">${txt}</td><td style="padding:4px 8px;text-align:right;font-family:'DM Mono',monospace;${est || ''}">${val}</td></tr>`;
          let h = '';
          if (envio > 0) h += f('Productos', pmMoney(pmSubtotalCom(p))) + f('Envío', pmMoney(envio));
          h += f(`Total facturado${p.numFac ? ' · ' + pmEsc(p.numFac) : ''}`, pmMoney(bruto), 'font-weight:700');
          ncsV.forEach(n => { h += f(`↩️ ${pmEsc(n.numero)} · ${pmFmtDate(n.fecha)}${n.motivo ? ' · ' + pmEsc(n.motivo) : ''}`, '−' + pmMoney(Number(n.monto) || 0), 'color:var(--red)'); });
          ncsA.forEach(n => { h += f(`${pmEsc(n.numero)} · ANULADA (no cuenta)`, pmMoney(Number(n.monto) || 0), 'text-decoration:line-through;opacity:.55'); });
          return h;
        })() : ''}<tr style="border-top:2px solid var(--border)">
          <td colspan="4" style="padding:8px;font-weight:700">${ncMonto > 0 ? 'Total a cobrar' : 'Total'} ${pmEsc(p.cliNom)}</td>
          <td style="padding:8px;text-align:right;font-family:'DM Mono',monospace;font-weight:900;color:var(--gold)">${pmMoney(tot)}</td>
        </tr></tfoot>
      </table>
    </div>`;
  }).join('');

  const resumen = pedsFiltro.length > 1
    ? `<div style="text-align:right;padding:12px 4px;font-family:'DM Mono',monospace;font-size:16px;font-weight:900;color:var(--gold);border-top:2px solid var(--border);margin-top:4px">
        ${totalNc > 0 ? `<span style="font-size:12px;font-weight:400;color:var(--cream2)">Facturado ${pmMoney(totalBruto)} − notas de crédito ${pmMoney(totalNc)} · </span>` : ''}Total general: ${pmMoney(totalGlobal)}
       </div>`
    : '';

  window._repComPeds = pedsFiltro;

  return panel + `<div class="card" id="rep-com-inner">
    <div class="rep-header" style="margin-bottom:16px">
      <div>
        <div style="font-family:'Playfair Display',serif;font-size:20px;font-weight:900;color:var(--cream)">🏪 Reporte Comercial</div>
        <div style="font-size:12px;color:var(--cream2);margin-top:2px">${rgoTxt()}</div>
      </div>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
        ${repStatBox('Pedidos', pedsFiltro.length)}
        ${totalNc > 0 ? repStatBox('Facturado', pmMoney(totalBruto)) + repStatBox('Notas de crédito', '−' + pmMoney(totalNc)) : ''}
        ${repStatBox(totalNc > 0 ? 'Total a cobrar' : 'Total', pmMoney(totalGlobal))}
        <button class="btn btn-out btn-sm no-print" onclick="repComImprimir(window._repComPeds,'nota')">📋 Nota entrega</button>
        <button class="btn btn-gold btn-sm no-print" onclick="repComImprimir(window._repComPeds,'factura')">🧾 Factura</button>
      </div>
    </div>
    ${bloques}
    ${resumen}
  </div>`;
}

// CSS de las facturas / notas de entrega impresas (reutilizado por «Facturas x Cliente»).
const REP_COM_CSS = `
    *{box-sizing:border-box;margin:0;padding:0}
    body{font-family:'Helvetica Neue',Arial,sans-serif;font-size:13px;color:#1a1a1a;background:#fff}
    .page{width:100%;max-width:720px;margin:0 auto;padding:32px 36px;page-break-after:always}
    .page:last-child{page-break-after:auto}
    .header{display:flex;justify-content:space-between;align-items:flex-start;padding-bottom:16px;border-bottom:2px solid #1a1a1a;margin-bottom:24px}
    .brand{font-size:22px;font-weight:900;letter-spacing:-.5px}
    .brand-sub{font-size:10px;color:#777;margin-top:4px;text-transform:uppercase;letter-spacing:1.2px}
    .doc-label{font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:2px;color:#777;text-align:right}
    .doc-num{font-size:20px;font-weight:900;text-align:right;margin-top:4px}
    .meta{display:flex;gap:32px;margin-bottom:24px}
    .meta-item label{font-size:10px;text-transform:uppercase;letter-spacing:.8px;color:#888;display:block;margin-bottom:3px}
    .meta-item .val{font-size:14px;font-weight:600}
    table{width:100%;border-collapse:collapse;margin-bottom:16px}
    thead tr{border-bottom:2px solid #1a1a1a}
    th{padding:8px 10px;text-align:left;font-size:10px;text-transform:uppercase;letter-spacing:.7px;color:#444;font-weight:700}
    th.r,td.r{text-align:right}
    td{padding:9px 10px;border-bottom:1px solid #e8e8e8;vertical-align:middle}
    .total-row td{padding-top:12px;font-weight:700;font-size:14px;border-bottom:none;border-top:2px solid #1a1a1a}
    .footer{margin-top:28px;padding-top:14px;border-top:1px solid #ddd;font-size:10px;color:#aaa;text-align:center}
    @media print{.page{padding:28px 32px}}
  `;
// Una página (factura o nota de entrega) de un pedido comercial.
function _repComPagina(p, esFactura) {
    const docNum  = esFactura ? (p.numFac || 'FAC-???????') : (p.numPed || 'PED-???????');
    const fecha   = pmFmtDateShort ? pmFmtDateShort(p.date) : p.date;
    const lineas  = p.lineas || [];

    const filas = lineas.map(l => {
      const prod   = pmTodosProductos().find(x=>x.id===l.pid) || { nombre: l.pid, precio: 0 };
      const nombre = prod.nombre;
      const cant   = l.cant || 1;
      if (esFactura) {
        const precio = l.precio || 0;
        const subtot = precio * cant;
        return `<tr>
          <td>${pmEsc(nombre)}</td>
          <td class="r">${cant}</td>
          <td class="r">₡${precio.toLocaleString('es-CR',{minimumFractionDigits:0})}</td>
          <td class="r">₡${subtot.toLocaleString('es-CR',{minimumFractionDigits:0})}</td>
        </tr>`;
      } else {
        return `<tr>
          <td>${pmEsc(nombre)}</td>
          <td class="r">${cant}</td>
        </tr>`;
      }
    }).join('');

    const totalRow = esFactura ? (() => {
      const tot = pmTotalComBruto(p);   // lo facturado: las notas de crédito van aparte
      return pmFilasEnvioIva(p, 3) + `<tr class="total-row">
        <td colspan="2">Total</td>
        <td class="r"></td>
        <td class="r">₡${tot.toLocaleString('es-CR',{minimumFractionDigits:0})}</td>
      </tr>`;
    })() : '';

    const colHeaders = esFactura
      ? '<th class="r">Precio unit.</th><th class="r">Subtotal</th>'
      : '';

    return `<div class="page">
      <div class="header">
        <div>
          <div class="brand">Victor's Bakery &amp; Sweets</div>
          <div class="brand-sub">Panadería artesanal</div>
        </div>
        <div>
          <div class="doc-label">${esFactura ? 'Factura' : 'Nota de entrega'}</div>
          <div class="doc-num">#${docNum}</div>
          ${esFactura && p.numCtrl ? `<div class="doc-label" style="margin-top:4px">N° de control ${String(p.numCtrl).padStart(8,'0')}</div>` : ''}
        </div>
      </div>
      <div class="meta">
        <div class="meta-item"><label>Cliente</label><div class="val">${pmEsc(p.cliNom)}</div></div>
        <div class="meta-item"><label>Fecha</label><div class="val">${fecha}</div></div>
        <div class="meta-item"><label>Estado</label><div class="val">${p.status}</div></div>
        ${esFactura && p.numPed ? `<div class="meta-item"><label>N° Pedido</label><div class="val">${p.numPed}</div></div>` : ''}
      </div>
      <table>
        <thead><tr>
          <th>Producto</th>
          <th class="r">Cantidad</th>
          ${colHeaders}
        </tr></thead>
        <tbody>${filas}${totalRow}</tbody>
      </table>
      <div class="footer">Victor's Bakery &amp; Sweets · ${esFactura ? 'Factura' : 'Nota de entrega'} #${docNum}</div>
    </div>`;
}

async function repComImprimir(peds, tipo) {
  // peds puede ser array de objetos o IDs — normalizar
  const esFactura = tipo === 'factura';
  const lista = (Array.isArray(peds) ? peds : []).filter(p => !(esFactura && pmEsRegalo('com', p)));   // los regalos no se facturan
  if (!lista.length) { pmToast(esFactura ? 'No hay pedidos para facturar (los regalos en ₡0 no llevan factura)' : 'No hay pedidos para imprimir', 'err'); return; }

  // Si es factura, asignar correlativo único por pedido (solo una vez).
  // El número se persiste también en Supabase (columna numero_factura de
  // "pedidos") — antes solo se guardaba en G.pedidosCom/localStorage, así
  // que cada vez que pcCargarSb() reconstruía el pedido desde Supabase
  // (con solo abrir la pestaña o cambiar de fecha) el numFac se perdía y
  // la próxima impresión le asignaba un número nuevo — de ahí facturas
  // "cambiando" de número (9/10/11 para el mismo pedido).
  if (esFactura) {
    for (const p of lista) { if (!p.numFac || !p.numCtrl) await _emAsegurarFactura(p, 'com'); }
  }

  const CSS = REP_COM_CSS;
  const paginas = lista.map(p => _repComPagina(p, esFactura)).join('');

  const titulo = esFactura ? 'Facturas' : 'Notas de entrega';
  const win = window.open('', '_blank');
  win.document.write(`<!DOCTYPE html><html><head>
    <meta charset="UTF-8">
    <title>${titulo} — Victor's Bakery &amp; Sweets</title>
    <style>${CSS}</style>
  </head><body>${paginas}<script>window.onload=()=>{window.print();}<\/script></body></html>`);
  win.document.close();
}

// ── Refrescar pedidos de UN cliente directo desde Supabase (para reportes) ──
// El reporte "Facturas por Cliente" necesita ser confiable como fuente de
// verdad — no puede depender de lo que ya esté cacheado en G.pedidosCom,
// porque ese caché solo se refresca cuando se visita la pestaña Comercial
// en la fecha exacta de cada pedido. Si se corrige algo directo en
// Supabase (ej. por SQL), el navegador no se entera hasta que ese pedido
// puntual se recargue — causa real de ver un número de factura viejo/
// incorrecto en el reporte después de corregirlo en la base de datos.
async function _repFacXCliRefrescar(cliId) {
  if (!pmDB.disponible()) return;
  try {
    await _sbProdEnsureMap();
    const rows = await pmDB.get('pedidos', { tipo: 'comercial', cliente_id: cliId }, '*');
    if (!rows) return;
    const frescos = [];
    for (const sb of rows) {
      let lineasSb = [];
      try { lineasSb = await pmDB.get('pedido_lineas', { pedido_id: sb.id }, '*'); } catch(e) {}
      const local = G.pedidosCom.find(p => p._sbId === sb.id);
      // Mismo armado que la pantalla de Pedidos Comerciales: conserva lo local (notas de crédito,
      // fecha de entrega, datos de entrega) en vez de reconstruir el pedido a medias.
      frescos.push(pcConstruirDeSb(sb, lineasSb, local));
    }
    // Reemplazar en G.pedidosCom solo los pedidos de este cliente que ya
    // están en Supabase — se conserva todo lo demás (otros clientes,
    // pedidos offline sin _sbId todavía).
    const idsFrescos = new Set(frescos.map(p => p._sbId));
    const resto = G.pedidosCom.filter(p => !idsFrescos.has(p._sbId));
    G.pedidosCom = [...resto, ...frescos];
    await pcCargarNcs(frescos.map(p => p._sbId));   // notas de crédito vigentes y anuladas de estos pedidos
    pmSave('sistema');
  } catch(e) { console.warn('[repFacturasCliente] refresco:', e.message); }
}

// ── 🧾 Facturas por Cliente (consulta) ──
// Reporte de consulta: Victor elige cliente + mes y ve, para ese cliente,
// todos los pedidos comerciales del mes con su N° de pedido, N° de
// factura (si ya se emitió) y estatus — sin tener que revisar pedido
// por pedido. Usa G.pedidosCom (local-first, ver punto 7 de la
// auditoría) filtrado por cliId + date.startsWith(mes).
async function repFacturasCliente(mes) {
  const clientes = _sbCliCache || await _sbCliCargar();
  const selEl  = document.getElementById('rep-facxcli-cli');
  const cliId  = selEl ? selEl.value : (window._repFacXCliSel || '');
  window._repFacXCliSel = cliId;

  const cliOpts = (clientes||[]).slice()
    .sort((a,b) => (a.nombre||'').localeCompare(b.nombre||''))
    .map(c => `<option value="${c.id}" ${String(c.id)===String(cliId)?'selected':''}>${pmEsc(c.nombre)}</option>`)
    .join('');

  const selectorHtml = `<div class="no-print" style="margin-bottom:16px">
    <label style="font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:.7px;color:var(--cream2);display:block;margin-bottom:6px">Cliente</label>
    <select id="rep-facxcli-cli" onchange="repRender()"
      style="padding:8px 12px;background:var(--sf);border:1px solid var(--border);border-radius:8px;color:var(--cream);font-size:13px;width:100%;max-width:320px">
      <option value="">— Seleccionar cliente —</option>
      ${cliOpts}
    </select>
  </div>`;

  const header = `<div class="rep-header" style="margin-bottom:16px">
    <div>
      <div style="font-family:'Playfair Display',serif;font-size:20px;font-weight:900;color:var(--cream)">🧾 Facturas por Cliente</div>
      <div style="font-size:12px;color:var(--cream2);margin-top:2px">${mes || pmfDescripcion('repm')}</div>
    </div>
  </div>`;

  if (!cliId) {
    return `<div class="card">${header}${selectorHtml}<div class="ph"><span class="ph-icon">🧾</span>Seleccioná un cliente para ver sus pedidos y facturas del mes</div></div>`;
  }

  const cli  = (clientes||[]).find(c => String(c.id) === String(cliId));

  // Traer siempre lo más fresco de Supabase para este cliente antes de
  // filtrar/mostrar — evita mostrar datos viejos cacheados localmente.
  await _repFacXCliRefrescar(cliId);

  const peds = (G.pedidosCom||[])
    .filter(p => String(p.cliId) === String(cliId) && repFechaOk(p.date||''))
    .sort((a,b) => (a.date||'').localeCompare(b.date||''));

  window._repFacXCliPeds = peds;

  if (!peds.length) {
    return `<div class="card">${header}${selectorHtml}<div class="ph"><span class="ph-icon">🧾</span>${cli?pmEsc(cli.nombre)+' — s':'S'}in pedidos comerciales en ${mes || pmfDescripcion('repm')}</div></div>`;
  }

  // ── Estado de cuenta: facturado − notas de crédito − abonos (recibos vigentes) = saldo ──
  const ids = new Set(peds.map(p => p._sbId).filter(Boolean));
  let recibos = [];
  try {
    if (pmDB.disponible() && typeof rcbDePedido === 'function') {
      recibos = ((await pmDB.get('recibo', { cliente_id: cliId })) || []).filter(r => ids.has(r.pedido_id));
      if (typeof dvlComoRecibos === 'function') recibos.push(...(await dvlComoRecibos()).filter(r => ids.has(r.pedido_id)));
    }
  } catch (e) { console.warn('[estado de cuenta] recibos:', e.message); }
  recibos.sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)) || String(a.numero).localeCompare(String(b.numero)));
  const vigentes = r => r.estado !== 'anulado';
  const _n = v => { const x = parseFloat(v); return isNaN(x) ? 0 : x; };
  const pagadoSt = st => st === 'Pagado' || st === 'En recepción pagado' || st === 'en recepción pagado';

  const t = { fact: 0, nc: 0, abo: 0, saldo: 0 };
  const hayNc = peds.some(p => (p.ncs || []).length > 0);   // vigentes y anuladas: todas se listan para marcarlas
  const lineas = peds.map(p => {
    const fact  = pmTotalComBruto(p);
    const nc    = pmNcMonto(p);
    const neto  = Math.max(0, fact - nc);
    const cobrado = recibos.filter(r => r.pedido_id === p._sbId && vigentes(r)).reduce((x, r) => x + _n(r.monto), 0);
    const pagado = pagadoSt(p.status);
    // Pedido pagado: nada por cobrar; si no tiene recibos (dato antiguo) se toma el neto como abonado
    const abo   = pagado ? Math.max(cobrado, neto) : cobrado;
    const saldo = pagado ? 0 : Math.max(0, Math.round((neto - cobrado) * 100) / 100);
    t.fact += fact; t.nc += nc; t.abo += abo; t.saldo += saldo;
    return { p, fact, nc, abo, saldo };
  });
  window._repFacXCliPeds = peds;
  const th = (txt, der) => `<th style="padding:6px 8px;text-align:${der ? 'right' : 'left'};font-size:10px;text-transform:uppercase;letter-spacing:.6px">${txt}</th>`;
  const mono = 'font-family:\'DM Mono\',monospace';
  // Nota de crédito como sub-fila del pedido, con su casilla para imprimir.
  const ncFila = (n, i, j) => {
    const anul = n.estado === 'anulada';
    const tach = anul ? ';text-decoration:line-through' : '';
    return `<tr style="background:rgba(255,255,255,.03)${anul ? ';opacity:.6' : ''}">
      <td colspan="3" style="padding-left:22px;font-size:12px"><label class="no-print" style="cursor:pointer;margin-right:6px"><input type="checkbox" class="fxc-chk" data-ped="${i}" data-nc="${j}" onchange="repFxcContar()" title="Marcar la nota de crédito para imprimir"></label>↳ Nota de crédito <b style="${mono}${tach}">${pmEsc(n.numero)}</b> · ${pmFmtDateShort(n.fecha)}${n.motivo ? ' · ' + pmEsc(n.motivo) : ''}</td>
      <td style="font-size:12px">${anul ? 'Anulada' : 'Vigente'}</td>
      <td></td>
      <td style="text-align:right;${mono}${tach}">−${pmMoney(_n(n.monto))}</td>
      <td></td><td></td>
    </tr>`;
  };
  const rows = lineas.map(({ p, fact, nc, abo, saldo }, i) => `<tr>
      <td><label class="no-print" style="cursor:pointer;margin-right:6px"><input type="checkbox" class="fxc-chk" data-ped="${i}" onchange="repFxcContar()" title="Marcar la factura para imprimir"></label>${pmFmtDate(p.date)}</td>
      <td style="${mono}">${p.numPed || 'pendiente'}</td>
      <td style="${mono}">${p.numFac || '—'}</td>
      <td>${pmBadge(p.status)}</td>
      <td style="text-align:right;${mono}">${pmMoney(fact)}</td>
      ${hayNc ? `<td style="text-align:right;${mono};color:var(--cream2)">${nc ? '−' + pmMoney(nc) + '<div style="font-size:10px">' + (p.ncs || []).filter(n => n.estado !== 'anulada').map(n => pmEsc(n.numero)).join(', ') + '</div>' : '—'}</td>` : ''}
      <td style="text-align:right;${mono};color:var(--cream2)">${abo ? '−' + pmMoney(abo) : '—'}</td>
      <td style="text-align:right;${mono};font-weight:700;color:var(--gold)">${pmMoney(saldo)}</td>
    </tr>${(p.ncs || []).map((n, j) => ncFila(n, i, j)).join('')}`).join('');
  window._repFxcDatos = { cli: cli?.nombre || '', titulo: mes || pmfDescripcion('repm'), lineas, t };
  const colsAntes = 4;
  const recRows = recibos.map(r => {
    const anul = r.estado === 'anulado';
    return `<tr style="${anul ? 'text-decoration:line-through;opacity:.55' : ''}">
      <td>${pmFmtDate(r.fecha)}</td>
      <td style="${mono}">${pmEsc(r.numero)}</td>
      <td style="${mono}">${pmEsc(r.pedido_ref || '')}</td>
      <td>${pmEsc(r.metodo_pago || '')}${r.referencia ? ' · ' + pmEsc(r.referencia) : ''}${anul ? ' · ANULADO' : ''}</td>
      <td style="text-align:right;${mono}">${pmMoney(_n(r.monto))}</td>
    </tr>`;
  }).join('');
  const recibosHtml = recibos.length ? `
    <div style="font-weight:700;font-size:13px;margin:18px 0 6px;color:var(--cream)">Recibos (abonos y pagos)</div>
    <table style="width:100%;border-collapse:collapse;font-size:12px">
      <thead><tr style="border-bottom:1px solid var(--border)">${th('Fecha')}${th('N° Recibo')}${th('Pedido')}${th('Forma de pago')}${th('Monto', true)}</tr></thead>
      <tbody>${recRows}</tbody>
      <tfoot><tr style="border-top:2px solid var(--border)"><td colspan="4" style="padding:8px;font-weight:700">Total recibido (vigentes)</td>
        <td style="padding:8px;text-align:right;${mono};font-weight:900">${pmMoney(recibos.filter(vigentes).reduce((x, r) => x + _n(r.monto), 0))}</td></tr></tfoot>
    </table>` : '<div style="font-size:12px;color:var(--cream2);margin-top:14px">Sin recibos registrados en este período.</div>';

  return `<div class="card" id="rep-facxcli-inner">
    ${header}
    ${selectorHtml}
    <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:14px">
      <div style="font-weight:700;font-size:15px;color:var(--cream)">${pmEsc(cli?.nombre||'')}</div>
      ${repStatBox('Pedidos', peds.length)}
      ${repStatBox('Facturado', pmMoney(t.fact))}
      ${t.nc ? repStatBox('Notas de crédito', '−' + pmMoney(t.nc)) : ''}
      ${repStatBox('Abonado', pmMoney(t.abo))}
      ${repStatBox('Saldo por cobrar', pmMoney(t.saldo))}
      <button class="btn btn-out btn-sm no-print" onclick="repPrintSection('rep-facxcli-inner')">🖨 Imprimir lista</button>
      <button class="btn btn-gold btn-sm no-print" onclick="repComImprimir(window._repFacXCliPeds,'factura')">🧾 Facturas</button>
    </div>
    <div class="no-print" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:0 0 12px;padding:10px;border:1px dashed var(--border);border-radius:8px">
      <span style="font-size:12px;color:var(--cream2)">Marca con ✔ los documentos que quieres imprimir:</span>
      <button class="btn btn-out btn-sm" onclick="repFxcMarcar(true)">☑ Marcar todo</button>
      <button class="btn btn-out btn-sm" onclick="repFxcMarcar(false)">☐ Ninguno</button>
      <label style="font-size:12px;color:var(--cream2);cursor:pointer"><input type="checkbox" id="fxc-resumen" checked> Incluir resumen</label>
      <button class="btn btn-gold btn-sm" onclick="repFxcImprimir()">🖨 Imprimir marcados (<span id="fxc-cuenta">0</span>)</button>
    </div>
    <table style="width:100%;border-collapse:collapse;font-size:13px">
      <thead><tr style="border-bottom:1px solid var(--border)">
        ${th('Fecha')}${th('N° Pedido')}${th('N° Factura')}${th('Estatus')}${th('Facturado', true)}${hayNc ? th('Notas de crédito', true) : ''}${th('Abonado', true)}${th('Saldo', true)}
      </tr></thead>
      <tbody>${rows}</tbody>
      <tfoot><tr style="border-top:2px solid var(--border);font-weight:900">
        <td colspan="${colsAntes}" style="padding:8px">${mes ? 'Totales del mes' : 'Totales del período'}</td>
        <td style="padding:8px;text-align:right;${mono}">${pmMoney(t.fact)}</td>
        ${hayNc ? `<td style="padding:8px;text-align:right;${mono}">−${pmMoney(t.nc)}</td>` : ''}
        <td style="padding:8px;text-align:right;${mono}">−${pmMoney(t.abo)}</td>
        <td style="padding:8px;text-align:right;${mono};color:var(--gold)">${pmMoney(t.saldo)}</td>
      </tr></tfoot>
    </table>
    ${recibosHtml}
  </div>`;
}

// ── Facturas x Cliente: marcar documentos (facturas y notas de crédito) y imprimir los marcados ──
function repFxcContar() {
  const n = document.querySelectorAll('#rep-facxcli-inner .fxc-chk:checked').length;
  const el = document.getElementById('fxc-cuenta');
  if (el) el.textContent = n;
}
function repFxcMarcar(v) {
  document.querySelectorAll('#rep-facxcli-inner .fxc-chk').forEach(c => { c.checked = !!v; });
  repFxcContar();
}
// Página de resumen: una línea por factura del cliente en el rango, con sus notas de crédito, abonos y saldo.
function _repFxcResumen(d) {
  const mon = v => '₡' + Math.round(Number(v) || 0).toLocaleString('es-CR');
  const filas = d.lineas.map(({ p, fact, nc, abo, saldo }) => `<tr>
      <td>${pmFmtDateShort(p.date)}</td><td>${pmEsc(p.numPed || '—')}</td><td>${pmEsc(p.numFac || '—')}</td>
      <td class="r">${mon(fact)}</td>
      <td class="r">${nc ? '−' + mon(nc) + '<div class="sub">' + (p.ncs || []).filter(n => n.estado !== 'anulada').map(n => pmEsc(n.numero)).join(', ') + '</div>' : '—'}</td>
      <td class="r">${abo ? '−' + mon(abo) : '—'}</td>
      <td class="r">${mon(saldo)}</td></tr>`).join('');
  const t = d.t;
  return `<div class="page">
    <div class="header">
      <div><div class="brand">Victor's Bakery &amp; Sweets</div><div class="brand-sub">Panadería artesanal</div></div>
      <div><div class="doc-label">Resumen de facturas</div><div class="doc-num" style="font-size:14px">${pmEsc(d.titulo)}</div></div>
    </div>
    <div class="meta"><div class="meta-item"><label>Cliente</label><div class="val">${pmEsc(d.cli)}</div></div>
      <div class="meta-item"><label>Facturas</label><div class="val">${d.lineas.length}</div></div></div>
    <table>
      <thead><tr><th>Fecha</th><th>Pedido</th><th>Factura</th><th class="r">Facturado</th><th class="r">Notas de crédito</th><th class="r">Abonado</th><th class="r">Saldo</th></tr></thead>
      <tbody>${filas}
        <tr class="total-row"><td colspan="3">Totales</td><td class="r">${mon(t.fact)}</td><td class="r">${t.nc ? '−' + mon(t.nc) : '—'}</td><td class="r">−${mon(t.abo)}</td><td class="r">${mon(t.saldo)}</td></tr>
      </tbody>
    </table>
    <div class="footer">Victor's Bakery &amp; Sweets · Resumen de facturas · ${pmEsc(d.cli)}</div>
  </div>`;
}
async function repFxcImprimir() {
  const peds = window._repFacXCliPeds || [], d = window._repFxcDatos;
  if (!d) return;
  const marcas = [...document.querySelectorAll('#rep-facxcli-inner .fxc-chk:checked')];
  const conResumen = !!(document.getElementById('fxc-resumen') || {}).checked;
  if (!marcas.length && !conResumen) { pmToast('Marca al menos un documento o incluye el resumen', 'err', 3500); return; }
  const win = window.open('', '_blank');   // se abre ya, antes de los await (bloqueadores de ventanas)
  if (!win) { pmToast('El navegador bloqueó la ventana de impresión: permite ventanas emergentes', 'err', 5000); return; }
  try {
    const porPed = new Map();
    marcas.forEach(c => {
      const i = Number(c.dataset.ped);
      const o = porPed.get(i) || { fac: false, ncs: [] };
      if (c.dataset.nc !== undefined) o.ncs.push(Number(c.dataset.nc)); else o.fac = true;
      porPed.set(i, o);
    });
    let paginas = conResumen ? _repFxcResumen(d) : '';
    // Orden de la hoja: por pedido, primero su factura y luego sus notas de crédito.
    for (const i of [...porPed.keys()].sort((a, b) => a - b)) {
      const p = peds[i], o = porPed.get(i);
      if (!p) continue;
      if (o.fac && !pmEsRegalo('com', p)) {
        if (!p.numFac || !p.numCtrl) await _emAsegurarFactura(p, 'com');
        paginas += _repComPagina(p, true);
      }
      o.ncs.sort((a, b) => a - b).forEach(j => { if ((p.ncs || [])[j]) paginas += pcNcPagina(p, p.ncs[j]); });
    }
    const extra = '.page{position:relative}.sub{font-size:11px;color:#888}.meta{flex-wrap:wrap}.nota{font-size:11px;color:#666;margin-top:12px;line-height:1.5}' +
      '.anulada{position:absolute;top:140px;left:50%;transform:translateX(-50%) rotate(-12deg);font-size:64px;font-weight:900;color:rgba(192,57,43,.25);border:6px solid rgba(192,57,43,.25);padding:4px 24px;letter-spacing:4px}';
    win.document.write('<!DOCTYPE html><html><head><meta charset="UTF-8"><title>Facturas — ' + pmEsc(d.cli) + '</title><style>' + REP_COM_CSS + extra + '</style></head><body>' +
      paginas + '<script>window.onload=function(){window.print();}<\/script></body></html>');
    win.document.close();
  } catch (e) {
    try { win.close(); } catch (_) {}
    pmToast('No se pudo preparar la impresión: ' + e.message, 'err', 5000);
  }
}

function repProduccion(fecha) {
  // Igual que la pestaña Producción: pedidos que se entregan ese día.
  const peds = G.pedidosPan.filter(p => pmFechaProd(p) === fecha);
  const plan = (G.planProduccion && G.planProduccion[fecha]) ? G.planProduccion[fecha] : {};

  // Aggregate pedidos de pan regulares
  const byProd = {};
  peds.forEach(p => {
    p.lineas.forEach(l => {
      if (!byProd[l.pid]) byProd[l.pid] = { pedido:0, clientes:[] };
      byProd[l.pid].pedido += (l.cant||1);
      byProd[l.pid].clientes.push({ cli:p.cli, cant:l.cant||1, inst:l.inst||'', status:p.status });
    });
  });

  // Sumar pedidos comerciales del día — ahora viven local en G.pedidosCom
  const comHoy = G.pedidosCom.filter(p => pmFechaProd(p) === fecha && _docEstaAbierto(p));
  comHoy.forEach(p => {
    (p.lineas||[]).forEach(l => {
      if (!l.pid) return;
      if (!byProd[l.pid]) byProd[l.pid] = { pedido:0, clientes:[] };
      byProd[l.pid].pedido += (l.cant||1);
      byProd[l.pid].clientes.push({ cli: p.cliNom + ' 🏪', cant: l.cant||1, inst: '', status: p.status });
    });
  });

  // All pids: from orders + from plan
  const allPids = new Set([...Object.keys(byProd), ...Object.keys(plan)]);

  if (!allPids.size) {
    return `<div class="ph" style="flex-direction:column;align-items:flex-start;padding:24px">
      <span style="font-size:32px">🔥</span>
      <div style="font-size:15px;font-weight:600;color:var(--cream);margin:8px 0 4px">Sin datos de producción para ${pmFmtDate(fecha)}</div>
      <div style="font-size:12px;color:var(--cream2)">Cargá pedidos y guardá el plan en el módulo Producción.</div>
    </div>`;
  }

  let totalPedido=0, totalPlan=0;
  const ordered = [
    ...pmTodosProductos().filter(p => allPids.has(p.id)),
    ...[...allPids].filter(pid => !pmTodosProductos().find(p=>p.id===pid)).map(pid=>({id:pid,nombre:pid}))
  ];

  const rows = ordered.map(pan => {
    const pedido = byProd[pan.id]?.pedido || 0;
    const prod   = plan[pan.id]?.prod ?? pedido;
    const nota   = plan[pan.id]?.nota || '';
    const diff   = prod - pedido;
    totalPedido += pedido;
    totalPlan   += prod;

    let estado, estadoColor, estadoIcon;
    if (prod === 0 && pedido === 0) {
      estado='Sin datos'; estadoColor='var(--cream2)'; estadoIcon='—';
    } else if (prod === 0) {
      estado='Sin plan'; estadoColor='var(--red)'; estadoIcon='❌';
    } else if (diff < 0) {
      estado=`Falta ${Math.abs(diff)}`; estadoColor='var(--red)'; estadoIcon='❌';
    } else if (diff === 0) {
      estado='Exacto'; estadoColor='var(--amber)'; estadoIcon='⚠️';
    } else {
      estado=`Sobran ${diff}`; estadoColor='var(--green)'; estadoIcon='✅';
    }

    const clientesHtml = (byProd[pan.id]?.clientes||[]).map(c =>
      `<div style="font-size:11px;color:var(--cream2)">
        ${c.cli} <span style="color:var(--gold2);font-family:'DM Mono',monospace">${c.cant}</span>
        ${c.inst?`<span style="color:var(--blue)"> · ${c.inst}</span>`:''}
        ${pmBadge(c.status)}
      </div>`
    ).join('');

    return `<tr style="border-bottom:1px solid var(--border)">
      <td style="padding:8px 10px;vertical-align:top">
        <div style="font-weight:700;font-size:13px">${pan.nombre}</div>
        <div style="margin-top:3px">${clientesHtml||'<span style="font-size:11px;color:var(--cream2);font-style:italic">Sin pedidos</span>'}</div>
        ${nota?`<div style="font-size:11px;color:var(--blue);margin-top:2px">📝 ${nota}</div>`:''}
      </td>
      <td style="padding:8px 10px;text-align:center;font-family:'DM Mono',monospace;font-size:18px;font-weight:700;color:var(--cream2)">
        ${pedido||'—'}
      </td>
      <td style="padding:8px 10px;text-align:center;font-family:'DM Mono',monospace;font-size:18px;font-weight:700;color:var(--gold)">
        ${prod||'—'}
      </td>
      <td style="padding:8px 10px;text-align:center">
        <span style="font-size:20px">${estadoIcon}</span>
        <div style="font-size:11px;font-weight:600;color:${estadoColor};margin-top:2px">${estado}</div>
      </td>
    </tr>`;
  }).join('');

  const statsPedido = totalPedido;
  const statsPlan   = totalPlan;
  const statsDiff   = totalPlan - totalPedido;
  const diffColor   = statsDiff < 0 ? 'var(--red)' : statsDiff === 0 ? 'var(--amber)' : 'var(--green)';
  const diffLabel   = statsDiff < 0 ? `${statsDiff} faltan` : statsDiff === 0 ? 'Exacto' : `+${statsDiff} extra`;

  const inner = `
    <div class="rep-header">
      <div>
        <div style="font-family:'Playfair Display',serif;font-size:20px;font-weight:900;color:var(--cream)">🔥 Pedidos vs Plan de Producción</div>
        <div style="font-size:12px;color:var(--cream2);margin-top:2px">${pmFmtDate(fecha)}</div>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
        ${repStatBox('Pedido', statsPedido + ' ud', 'var(--cream2)')}
        ${repStatBox('Plan', statsPlan + ' ud', 'var(--gold)')}
        ${repStatBox('Balance', diffLabel, diffColor)}
        <button class="btn btn-gold btn-sm no-print" onclick="repPrintSection('rep-prod-inner')" style="align-self:flex-end">🖨 Imprimir</button>
      </div>
    </div>
    <table style="width:100%;border-collapse:collapse">
      <thead>
        <tr style="background:rgba(200,146,42,.1)">
          <th style="padding:7px 10px;text-align:left;font-size:11px;text-transform:uppercase;letter-spacing:.6px">Pan</th>
          <th style="padding:7px 10px;text-align:center;font-size:11px;text-transform:uppercase;letter-spacing:.6px;width:80px">Pedido</th>
          <th style="padding:7px 10px;text-align:center;font-size:11px;text-transform:uppercase;letter-spacing:.6px;color:var(--gold);width:80px">Plan</th>
          <th style="padding:7px 10px;text-align:center;font-size:11px;text-transform:uppercase;letter-spacing:.6px;width:100px">Estado</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
      <tfoot>
        <tr style="background:rgba(200,146,42,.08);font-weight:700">
          <td style="padding:8px 10px">TOTAL</td>
          <td style="padding:8px 10px;text-align:center;font-family:'DM Mono',monospace">${totalPedido}</td>
          <td style="padding:8px 10px;text-align:center;font-family:'DM Mono',monospace;color:var(--gold)">${totalPlan}</td>
          <td style="padding:8px 10px;text-align:center;font-weight:700;color:${diffColor}">${diffLabel}</td>
        </tr>
      </tfoot>
    </table>`;

  return `<div class="card" id="rep-prod-inner">${inner}</div>`;
}

// ── Filtro de fechas de los reportes por mes (Gastos, Ventas, Mensual, Contable…) ──
// MES trae todo el mes; «Desde / Hasta (afina)» recortan DENTRO del mes. Si el mes se deja vacío, el rango manda solo
// (Gastos, Ventas y Mensual lo permiten). Lo dibuja repRender; aquí solo se lee.
function repFiltroFechas(mes) {
  const s = pmfEstado('repm');
  s.mes = mes || '';
  s.desde = (document.getElementById('r-mdesde') || {}).value || '';
  s.hasta = (document.getElementById('r-mhasta') || {}).value || '';
}
function repFechaOk(f) { return pmfPasaFecha('repm', f); }
function repMesRango() {
  const d = (document.getElementById('r-mdesde') || {}).value || '';
  const h = (document.getElementById('r-mhasta') || {}).value || '';
  if ((d && !pmFechaCompleta(d)) || (h && !pmFechaCompleta(h))) return;   // fecha a medias al escribir
  repRender();
}
function repMesLimpiarRango() {
  ['r-mdesde', 'r-mhasta'].forEach(id => { const e = document.getElementById(id); if (e) e.value = ''; });
  repRender();
}

// ── Sesión 8: repGastos lee de Supabase con fallback a G.gastos ──
async function repGastos(mes) {
  let list;
  let fuenteSb = false;
  if (pmDB.disponible()) {
    try {
      const rows = await pmDB.get('gastos', {}, '*');
      // Mes + rango (filtro común): el mes trae todo el mes y Desde/Hasta afinan
      const sbRows = (rows || []).filter(r => r.fecha && repFechaOk(r.fecha));
      if (sbRows.length) {
        list = sbRows.map(r => ({
          fecha: r.fecha,
          prov: r.proveedor_nom || '—',
          det: r.detalle || '',
          monto: parseFloat(r.monto) || 0
        }));
        fuenteSb = true;
      }
    } catch(e) { console.warn('[pmDB] repGastos:', e.message); }
  }
  // Fallback a localStorage
  if (!list) {
    list = G.gastos.filter(g => repFechaOk(g.fecha)).map(g => ({
      fecha: g.fecha, prov: g.prov, det: g.det || '', monto: g.monto
    }));
  }
  list.sort((a,b) => a.fecha.localeCompare(b.fecha));
  const total = list.reduce((s,g) => s + g.monto, 0);
  const byProv = {};
  list.forEach(g => { if (!byProv[g.prov]) byProv[g.prov] = 0; byProv[g.prov] += g.monto; });
  const fuenteLabel = fuenteSb
    ? '<span style="font-size:10px;color:var(--green);margin-left:8px">● Supabase</span>'
    : '<span style="font-size:10px;color:var(--cream2);margin-left:8px">● localStorage</span>';
  return `<div class="card">
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;flex-wrap:wrap;gap:10px">
      <div><div class="rep-ph">💰 Gastos · ${pmfDescripcion('repm')}${fuenteLabel}</div></div>
      <div style="display:flex;gap:8px">${repStatBox('Total',pmMoney(total),'var(--red)')}${repStatBox('Registros',list.length)}</div>
    </div>
    <div style="margin-bottom:12px">
      <div class="ctitle">Por proveedor</div>
      <table class="rep-tbl">
        <thead><tr><th>Proveedor</th><th style="text-align:right">Total</th><th style="text-align:right">%</th></tr></thead>
        <tbody>
          ${Object.entries(byProv).sort((a,b)=>b[1]-a[1]).map(([p,m])=>`<tr>
            <td style="font-weight:500">${p}</td>
            <td style="text-align:right;font-family:'DM Mono',monospace">${pmMoney(m)}</td>
            <td style="text-align:right;color:var(--cream2)">${total?((m/total)*100).toFixed(1)+'%':'—'}</td>
          </tr>`).join('')}
        </tbody>
      </table>
    </div>
    <div class="ctitle">Detalle completo</div>
    <table class="rep-tbl">
      <thead><tr><th>Fecha</th><th>Proveedor</th><th>Detalle</th><th style="text-align:right">Monto</th></tr></thead>
      <tbody>
        ${list.map(g=>`<tr>
          <td style="font-size:11px;color:var(--cream2)">${pmFmtDateShort(g.fecha)}</td>
          <td style="font-weight:500">${g.prov}</td>
          <td style="font-size:11px;color:var(--cream2)">${g.det||'—'}</td>
          <td style="text-align:right;font-family:'DM Mono',monospace">${pmMoney(g.monto)}</td>
        </tr>`).join('')}
      </tbody>
      <tfoot><tr><td colspan="3">TOTAL</td><td style="text-align:right;font-family:'DM Mono',monospace">${pmMoney(total)}</td></tr></tfoot>
    </table>
  </div>`;
}

function diffLabelCorto(d) { return (d > 0 ? '+' : '−') + pmMoney(Math.abs(d)); }

// ── Sesión 8: repVentas — lee tabla ventas desde Supabase ──
async function repVentas(mes) {
  const out = document.getElementById('rep-out');
  if (out) out.innerHTML = '<div class="ph"><span class="ph-icon" style="font-size:28px">⏳</span>Cargando ventas desde Supabase...</div>';

  if (!pmDB.disponible()) {
    return `<div class="ph"><span class="ph-icon">⚠️</span>Sin conexión a Supabase — las ventas solo viven en la nube</div>`;
  }

  let ventas = [], pedidosSb = [], todosPeds = [], recsVig = [];
  try {
    // Leer ventas del periodo (mes y/o rango, filtro en cliente)
    const allVentas = await pmDB.ventas.listar();
    ventas = (allVentas || []).filter(v => repFechaOk(v.fecha_pago));
    // Leer pedidos cerrados del periodo para el comparativo
    const allPeds = await pmDB.pedidos.listar();
    todosPeds = allPeds || [];
    try { recsVig = ((await pmDB.get('recibo')) || []).filter(r => r.estado !== 'anulado'); if (typeof dvlComoRecibos === 'function') recsVig.push(...await dvlComoRecibos()); } catch (e) { console.warn('[Registro de Ventas] recibos:', e.message); }
    pedidosSb = (allPeds || []).filter(p =>
      repFechaOk(p.fecha) &&
      (p.status === 'Pagado' || p.status === 'En recepción pagado')
    );
  } catch(e) {
    return `<div class="ph"><span class="ph-icon">⚠️</span>Error al cargar ventas: ${e.message}</div>`;
  }

  if (!ventas.length) {
    return `<div class="ph" style="flex-direction:column;align-items:flex-start;padding:24px">
      <span style="font-size:32px">💳</span>
      <div style="font-size:15px;font-weight:600;color:var(--cream);margin:8px 0 4px">Sin ventas registradas para ${pmfDescripcion('repm')}</div>
      <div style="font-size:12px;color:var(--cream2)">Las ventas se crean automáticamente cuando un pedido pasa a estado Pagado.</div>
    </div>`;
  }

  // Agrupar por día
  const byDia = {};
  ventas.forEach(v => {
    const d = v.fecha_pago;
    if (!byDia[d]) byDia[d] = { total: 0, count: 0, metodos: {} };
    byDia[d].total += parseFloat(v.total) || 0;
    if (!v.es_reverso) byDia[d].count++;
    const mp = v.metodo_pago || 'efectivo';
    byDia[d].metodos[mp] = (byDia[d].metodos[mp] || 0) + (parseFloat(v.total) || 0);
  });

  // Agrupar por método de pago
  const byMetodo = {};
  ventas.forEach(v => {
    const mp = v.metodo_pago || 'efectivo';
    if (!byMetodo[mp]) byMetodo[mp] = { total: 0, count: 0 };
    byMetodo[mp].total += parseFloat(v.total) || 0;
    if (!v.es_reverso) byMetodo[mp].count++;
  });

  // Agrupar por cliente (para ventas comerciales)
  // FIX: antes se descartaban en silencio las ventas sin cliente_nom
  // (con .filter(v => v.cliente_nom)) — el dinero seguía sumando en el
  // total general de arriba, pero desaparecía de esta tabla sin ningún
  // aviso, lo que hacía parecer que "faltaba" plata. Ahora esas ventas
  // se agrupan bajo un rótulo visible en vez de excluirse.
  const byCliente = {};
  ventas.forEach(v => {
    const cli = v.cliente_nom || '(sin nombre de cliente)';
    if (!byCliente[cli]) byCliente[cli] = { total: 0, count: 0 };
    byCliente[cli].total += parseFloat(v.total) || 0;
    if (!v.es_reverso) byCliente[cli].count++;
  });

  const rowsCliente = Object.entries(byCliente).sort((a,b) => b[1].total - a[1].total).map(([cli, v]) =>
    `<tr style="border-bottom:1px solid var(--border)">
      <td style="padding:8px 10px;font-weight:600">${pmEsc(cli)}</td>
      <td style="padding:8px 10px;text-align:center;font-family:'DM Mono',monospace;color:var(--cream2)">${v.count}</td>
      <td style="padding:8px 10px;text-align:right;font-family:'DM Mono',monospace;font-weight:700;color:var(--gold)">${pmMoney(v.total)}</td>
    </tr>`
  ).join('');

  const secClientes = Object.keys(byCliente).length ? `
    <div style="font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:.7px;color:var(--cream2);margin:16px 0 8px">Por cliente</div>
    <table style="width:100%;border-collapse:collapse;font-size:13px;margin-bottom:16px">
      <thead><tr style="border-bottom:2px solid var(--border)">
        <th style="padding:7px 10px;text-align:left;font-size:10px;text-transform:uppercase;letter-spacing:.6px">Cliente</th>
        <th style="padding:7px 10px;text-align:center;font-size:10px;text-transform:uppercase;letter-spacing:.6px">Ventas</th>
        <th style="padding:7px 10px;text-align:right;font-size:10px;text-transform:uppercase;letter-spacing:.6px">Total</th>
      </tr></thead>
      <tbody>${rowsCliente}</tbody>
    </table>` : '';

  const totalVentas  = ventas.reduce((s,v) => s + (parseFloat(v.total)||0), 0);
  const totalPedidos = pedidosSb.reduce((s,p) => s + (parseFloat(p.total)||0), 0);
  const diff         = totalVentas - totalPedidos;
  const metodoLabels = { efectivo:'Efectivo', sinpe:'SINPE', transferencia:'Transferencia', otro:'Otro' };
  const metodoIcons  = { efectivo:'💵', sinpe:'📱', transferencia:'🏦', otro:'💱' };

  const rowsDia = Object.entries(byDia).sort(([a],[b])=>a.localeCompare(b)).map(([d, v]) => {
    const metodosStr = Object.entries(v.metodos)
      .map(([mp,m]) => `<span style="font-size:10px;background:rgba(200,146,42,.12);border:1px solid rgba(200,146,42,.3);border-radius:10px;padding:1px 7px;margin-right:4px;color:var(--gold2)">${metodoIcons[mp]||'💱'} ${metodoLabels[mp]||mp}: ${pmMoney(m)}</span>`)
      .join('');
    return `<tr style="border-bottom:1px solid var(--border)">
      <td style="padding:8px 10px;font-weight:600">${pmFmtDate(d)}</td>
      <td style="padding:8px 10px;text-align:center;font-family:'DM Mono',monospace;color:var(--cream2)">${v.count}</td>
      <td style="padding:8px 10px;text-align:right;font-family:'DM Mono',monospace;font-size:15px;font-weight:700;color:var(--gold)">${pmMoney(v.total)}</td>
      <td style="padding:8px 10px">${metodosStr}</td>
    </tr>`;
  });

  const rowsMetodo = Object.entries(byMetodo).sort((a,b)=>b[1].total-a[1].total).map(([mp,v]) => {
    return `<tr>
      <td style="padding:7px 10px;font-weight:600">${metodoIcons[mp]||'💱'} ${metodoLabels[mp]||mp}</td>
      <td style="padding:7px 10px;text-align:center;font-family:'DM Mono',monospace;color:var(--cream2)">${v.count}</td>
      <td style="padding:7px 10px;text-align:right;font-family:'DM Mono',monospace;color:var(--gold)">${pmMoney(v.total)}</td>
      <td style="padding:7px 10px;text-align:right;color:var(--cream2)">${totalVentas?((v.total/totalVentas)*100).toFixed(1)+'%':'—'}</td>
    </tr>`;
  });

  // ── Facturado (devengado) vs cobrado, y conciliación de la diferencia ──
  // Facturado = pedidos ENTREGADOS en el período (pagados o por pagar): la venta se reconoce al entregar (Contabilidad).
  // Cobrado = ventas por fecha de pago. La diferencia entre ambos es la cuenta por cobrar.
  const _stP = p => String(p.status || '').toLowerCase();
  const _entregado = p => !p.anulado && (pmEstaEntregado(_stP(p)) || _stP(p).includes('pagado'));
  const _fEnt = p => String(p.fecha_entrega || p.fecha || '').slice(0, 10);
  const pedPorId = {}; todosPeds.forEach(p => { pedPorId[p.id] = p; });
  const totalFacturado = todosPeds.filter(p => _entregado(p) && repFechaOk(_fEnt(p))).reduce((s, p) => s + (parseFloat(p.total) || 0), 0);
  const abonosPor = {}; recsVig.forEach(r => { if (r.pedido_id) abonosPor[r.pedido_id] = (abonosPor[r.pedido_id] || 0) + (parseFloat(r.monto) || 0); });
  const porCobrarLista = todosPeds.filter(p => !p.anulado && pmEstaEntregado(_stP(p)) && !_stP(p).includes('pagado'))
    .map(p => ({ p, saldo: (parseFloat(p.total) || 0) - (abonosPor[p.id] || 0) })).filter(x => x.saldo > 0.5);
  const totalPorCobrar = porCobrarLista.reduce((s, x) => s + x.saldo, 0);
  // Conciliación: diferencia = A + C − B + D
  const vtaPed = {}; ventas.forEach(v => { if (!v.es_reverso && v.pedido_id) vtaPed[v.pedido_id] = (vtaPed[v.pedido_id] || 0) + (parseFloat(v.total) || 0); });
  const filasA = [], filasC = [], filasB = [];
  ventas.forEach(v => {
    const t = parseFloat(v.total) || 0, ped = v.pedido_id ? pedPorId[v.pedido_id] : null;
    if (!ped) filasC.push({ ref: v.es_reverso ? (v.numero_nc || 'Reverso') : 'Venta sin pedido', cli: v.cliente_nom || '', f: v.fecha_pago, t });
    else if (!v.es_reverso && !repFechaOk(String(ped.fecha || '').slice(0, 10))) filasA.push({ ref: ped.numero_pedido || '', cli: ped.cliente_nom || v.cliente_nom || '', f: ped.fecha, t });
  });
  pedidosSb.forEach(p => { if (!vtaPed[p.id]) filasB.push({ ref: p.numero_pedido || '', cli: p.cliente_nom || '', f: p.fecha, t: parseFloat(p.total) || 0 }); });
  const sumA = filasA.reduce((s, x) => s + x.t, 0), sumB = filasB.reduce((s, x) => s + x.t, 0), sumC = filasC.reduce((s, x) => s + x.t, 0);
  const sumD = diff - sumA - sumC + sumB;
  const _fila = (x, signo) => `<tr><td style="padding:4px 8px">${pmEsc(x.ref)}</td><td style="padding:4px 8px">${pmEsc(x.cli)}</td><td style="padding:4px 8px;white-space:nowrap">${pmFmtDate(x.f)}</td><td style="padding:4px 8px;text-align:right;font-family:'DM Mono',monospace">${signo < 0 ? '−' : ''}${pmMoney(Math.abs(x.t))}</td></tr>`;
  const _sec = (titulo, filas, signo) => filas.length ? `<tr><td colspan="4" style="padding:8px 8px 2px;font-size:11px;font-weight:600;color:var(--cream2)">${titulo}</td></tr>${filas.map(x => _fila(x, signo)).join('')}` : '';
  const secConciliacion = Math.abs(diff) < 1 ? '' : `
    <details style="margin-bottom:16px"><summary style="cursor:pointer;font-size:12px;font-weight:600;color:var(--cream2)">¿De dónde sale la diferencia? (${diffLabelCorto(diff)})</summary>
      <table style="width:100%;border-collapse:collapse;font-size:12px;margin-top:6px"><tbody>
        ${_sec('➕ Cobrado en el período, de pedidos hechos en otro período', filasA, 1)}
        ${_sec('➕ Ventas sin pedido ligado, reversos y notas de crédito', filasC, 1)}
        ${_sec('➖ Pedidos del período pagados pero cobrados en otro período', filasB, -1)}
        ${Math.abs(sumD) >= 1 ? `<tr><td colspan="3" style="padding:8px 8px 2px;font-size:11px;font-weight:600;color:var(--cream2)">± Otras diferencias (monto de la venta distinto al del pedido)</td><td style="padding:8px;text-align:right;font-family:'DM Mono',monospace">${sumD < 0 ? '−' : ''}${pmMoney(Math.abs(sumD))}</td></tr>` : ''}
        <tr style="border-top:2px solid var(--border);font-weight:700"><td colspan="3" style="padding:6px 8px">Diferencia explicada</td><td style="padding:6px 8px;text-align:right;font-family:'DM Mono',monospace">${diff < 0 ? '−' : '+'}${pmMoney(Math.abs(diff))}</td></tr>
      </tbody></table></details>`;

  const diffColor = Math.abs(diff) < 1 ? 'var(--green)' : diff > 0 ? 'var(--amber)' : 'var(--red)';
  const diffLabel = Math.abs(diff) < 1 ? 'Coinciden ✓' : diff > 0 ? `+${pmMoney(diff)} ventas > pedidos` : `${pmMoney(diff)} ventas < pedidos`;

  return `<div class="card" id="rep-ventas-inner">
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px;flex-wrap:wrap;gap:10px">
      <div>
        <div style="font-family:'Playfair Display',serif;font-size:20px;font-weight:900;color:var(--cream)">💳 Registro de Ventas</div>
        <div style="font-size:12px;color:var(--cream2);margin-top:2px">${pmfDescripcion('repm')} · desde Supabase</div>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
        ${repStatBox('Total cobrado', pmMoney(totalVentas))}
        ${repStatBox('Transacciones', ventas.filter(v => !v.es_reverso).length, 'var(--cream2)')}
        <button class="btn btn-gold btn-sm no-print" onclick="repPrintSection('rep-ventas-inner')">🖨 Imprimir</button>
      </div>
    </div>

    <!-- Comparativo vs pedidos cerrados -->
    <div style="background:rgba(200,146,42,.07);border:1px solid var(--border);border-radius:10px;padding:12px 16px;margin-bottom:16px;display:flex;align-items:center;gap:16px;flex-wrap:wrap">
      <div style="flex:1">
        <div style="font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:.7px;color:var(--cream2);margin-bottom:6px">Comparativo vs pedidos pagados</div>
        <div style="display:flex;gap:20px;flex-wrap:wrap">
          <div><div style="font-size:10px;color:var(--cream2)">Ventas registradas</div><div style="font-family:'DM Mono',monospace;font-size:16px;font-weight:700;color:var(--gold)">${pmMoney(totalVentas)}</div></div>
          <div><div style="font-size:10px;color:var(--cream2)">Total pedidos cerrados</div><div style="font-family:'DM Mono',monospace;font-size:16px;font-weight:700;color:var(--cream2)">${pmMoney(totalPedidos)}</div><div style="font-size:10px;color:var(--cream2)">${pedidosSb.length} pedidos</div></div>
          <div><div style="font-size:10px;color:var(--cream2)">Diferencia</div><div style="font-family:'DM Mono',monospace;font-size:16px;font-weight:700;color:${diffColor}">${diffLabel}</div></div>
        </div>
      </div>
    </div>

    <!-- Facturado (devengado) vs cobrado -->
    <div style="background:rgba(200,146,42,.07);border:1px solid var(--border);border-radius:10px;padding:12px 16px;margin-bottom:12px">
      <div style="font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:.7px;color:var(--cream2);margin-bottom:6px">Facturado vs cobrado</div>
      <div style="display:flex;gap:20px;flex-wrap:wrap">
        <div><div style="font-size:10px;color:var(--cream2)">Facturado (entregado) en el período</div><div style="font-family:'DM Mono',monospace;font-size:16px;font-weight:700;color:var(--gold)">${pmMoney(totalFacturado)}</div></div>
        <div><div style="font-size:10px;color:var(--cream2)">Cobrado en el período</div><div style="font-family:'DM Mono',monospace;font-size:16px;font-weight:700;color:var(--cream2)">${pmMoney(totalVentas)}</div></div>
        <div><div style="font-size:10px;color:var(--cream2)">Por cobrar hoy (entregado por pagar, neto de abonos)</div><div style="font-family:'DM Mono',monospace;font-size:16px;font-weight:700;color:var(--amber)">${pmMoney(totalPorCobrar)}</div><div style="font-size:10px;color:var(--cream2)">${porCobrarLista.length} pedido${porCobrarLista.length === 1 ? '' : 's'}</div></div>
      </div>
    </div>
    ${secConciliacion}

    <!-- Por cliente -->
    ${secClientes}

    <!-- Por método de pago -->
    <div class="ctitle">Por método de pago</div>
    <table class="rep-tbl" style="margin-bottom:16px">
      <thead><tr><th>Método</th><th style="text-align:center">Transacc.</th><th style="text-align:right">Total</th><th style="text-align:right">%</th></tr></thead>
      <tbody>${rowsMetodo.join('')}</tbody>
    </table>

    <!-- Por día -->
    <div class="ctitle">Detalle por día</div>
    <table class="rep-tbl">
      <thead><tr>
        <th>Fecha</th>
        <th style="text-align:center">Ventas</th>
        <th style="text-align:right">Total ₡</th>
        <th>Métodos</th>
      </tr></thead>
      <tbody>${rowsDia.join('')}</tbody>
      <tfoot><tr>
        <td>TOTAL</td>
        <td style="text-align:center;font-family:'DM Mono',monospace">${ventas.length}</td>
        <td style="text-align:right;font-family:'DM Mono',monospace;font-weight:700;color:var(--gold)">${pmMoney(totalVentas)}</td>
        <td></td>
      </tr></tfoot>
    </table>
  </div>`;
}

// ── Sesión 8: repMensual con ventas de Supabase ──
async function repMensual(mes) {
  // Obtener ventas de Supabase para el mes (más preciso que calcular desde pedidos)
  let ventasSbPorDia = null; // { fecha_pago → total } si Supabase disponible
  let gastosSbPorDia = null;
  if (pmDB.disponible()) {
    try {
      const allV = await pmDB.ventas.listar();
      const allG = await pmDB.get('gastos', {}, '*');
      ventasSbPorDia = {};
      (allV||[]).filter(v=>repFechaOk(v.fecha_pago)).forEach(v=>{
        ventasSbPorDia[v.fecha_pago] = (ventasSbPorDia[v.fecha_pago]||0) + (parseFloat(v.total)||0);
      });
      gastosSbPorDia = {};
      (allG||[]).filter(g=>repFechaOk(g.fecha)).forEach(g=>{
        gastosSbPorDia[g.fecha] = (gastosSbPorDia[g.fecha]||0) + (parseFloat(g.monto)||0);
      });
    } catch(e) { console.warn('[pmDB] repMensual:', e.message); }
  }

  // Fallback: fechas desde localStorage
  const dates = new Set([
    ...G.pedidosPan.filter(p=>repFechaOk(p.date)).map(p=>p.date),
    ...G.pedidosGalletas.filter(p=>repFechaOk(p.date)).map(p=>p.date),
    ...G.pedidosCom.filter(p=>repFechaOk(p.date)).map(p=>p.date),
    ...(ventasSbPorDia ? Object.keys(ventasSbPorDia) : []),
    ...(gastosSbPorDia ? Object.keys(gastosSbPorDia) : []),
  ]);
  const sorted = [...dates].sort();
  if (!sorted.length) return `<div class="ph"><span class="ph-icon">📅</span>Sin datos para ${pmfDescripcion('repm')}</div>`;

  let totRev=0, totGast=0;
  const fuenteVentas = ventasSbPorDia ? '● Supabase' : '● localStorage';
  const fuenteColor  = ventasSbPorDia ? 'var(--green)' : 'var(--cream2)';

  const rows = sorted.map(d => {
    let rev;
    if (ventasSbPorDia) {
      rev = ventasSbPorDia[d] || 0;
    } else {
      rev = 0;
      G.pedidosPan.filter(p=>p.date===d).forEach(p=>rev+=pmTotalPan(p));
      G.pedidosGalletas.filter(p=>p.date===d).forEach(p=>rev+=pmTotalGall(p));
      G.pedidosCom.filter(p=>p.date===d).forEach(p=>rev+=pmTotalCom(p));
    }
    const gast = gastosSbPorDia
      ? (gastosSbPorDia[d] || 0)
      : G.gastos.filter(g=>g.fecha===d).reduce((s,g)=>s+g.monto,0);
    totRev+=rev; totGast+=gast;
    const margen=rev-gast;
    return `<tr>
      <td>${pmFmtDate(d)}</td>
      <td style="text-align:right;font-family:'DM Mono',monospace;color:var(--gold2)">${pmMoney(rev)}</td>
      <td style="text-align:right;font-family:'DM Mono',monospace;color:var(--red)">${gast?pmMoney(gast):'—'}</td>
      <td style="text-align:right;font-family:'DM Mono',monospace;color:${margen>=0?'var(--green)':'var(--red)'}">${pmMoney(margen)}</td>
    </tr>`;
  });

  return `<div class="card">
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;flex-wrap:wrap;gap:10px">
      <div>
        <div class="rep-ph">📅 Resumen · ${pmfDescripcion('repm')}</div>
        <div style="font-size:10px;color:${fuenteColor};margin-top:3px">${fuenteVentas}</div>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        ${repStatBox('Ventas',pmMoney(totRev))}
        ${repStatBox('Gastos',pmMoney(totGast),'var(--red)')}
        ${repStatBox('Margen',pmMoney(totRev-totGast),'var(--green)')}
      </div>
    </div>
    <table class="rep-tbl">
      <thead><tr><th>Fecha</th><th style="text-align:right">Ventas</th><th style="text-align:right">Gastos</th><th style="text-align:right">Margen</th></tr></thead>
      <tbody>${rows.join('')}</tbody>
      <tfoot><tr>
        <td>TOTAL</td>
        <td style="text-align:right;font-family:'DM Mono',monospace">${pmMoney(totRev)}</td>
        <td style="text-align:right;font-family:'DM Mono',monospace">${pmMoney(totGast)}</td>
        <td style="text-align:right;font-family:'DM Mono',monospace">${pmMoney(totRev-totGast)}</td>
      </tr></tfoot>
    </table>
  </div>`;
}

// ─── PEDIDOS NO PAGADOS (independiente de fecha) ─────────────────────────────
// Reporte pedido por Victor (27 sep 2026): ver TODOS los pedidos en estatus
// "no pagado" sin importar de qué fecha son — hoy los demás reportes de
// Pan/Galletas/Comercial siempre filtran por un día o mes puntual.
//
// OJO: NO se reutiliza _docEstaAbierto/_DOC_ESTADOS_CERRADOS acá — ese
// criterio fue pensado para "Documentos" (¿todavía hace falta imprimir nota/
// factura?) y considera cerrado cualquier estado que contenga "entregado",
// lo cual da falso positivo con "Entregado por pagar" (bug real encontrado
// por Victor: un pedido comercial en ese estado no aparecía en este reporte
// aunque claramente no está pagado). Para PAGO usamos una regla propia y
// más precisa: un pedido está pagado solo si su estado contiene la palabra
// "pagado" — cubre "Pagado", "En recepción pagado" y "Por entregar
// prepagado" (pagado por adelantado), y deja correctamente como NO pagado
// a "Entregado por pagar", "Colocado en recepción", "Pedido", etc.
function _pmEstaPagado(status) {
  return pmEstaPagado(status); // misma regla, ahora compartida en pm_core.js
}

// Igual que _pmPedidosPagadosDelMes (Reporte Contable), trae los pedidos
// DIRECTO de Supabase (no de G.pedidosPan/G.pedidosGalletas, que solo tienen
// cacheado el día seleccionado en cada pestaña) y completa con lo que solo
// viva local sin sincronizar todavía.
async function _pmPedidosNoPagadosGlobal(tipo) {
  const out = [];
  const vistos = new Set();
  let error = null;

  if (pmDB.disponible()) {
    let todos = [];
    try { todos = await pmDB.get('pedidos', { tipo }, '*'); }
    catch(e) {
      console.warn('[pmDB] _pmPedidosNoPagadosGlobal:', e.message);
      error = e.message;
      todos = [];
    }
    (todos||[]).forEach(p => vistos.add(p.id));
    const filtrados = (todos||[]).filter(p => !_pmEstaPagado(p.status));
    // Notas de crédito y recibos (abonos) vigentes por pedido: lo que falta por cobrar es factura − NC − abonos
    const ncPor = {}, abPor = {};
    try {
      ((await pmDB.get('nota_credito_pedido')) || []).filter(n => n.estado !== 'anulada' && n.pedido_id).forEach(n => { ncPor[n.pedido_id] = (ncPor[n.pedido_id] || 0) + (Number(n.monto) || 0); });
      ((await pmDB.get('recibo')) || []).filter(r => r.estado !== 'anulado' && r.pedido_id).forEach(r => { abPor[r.pedido_id] = (abPor[r.pedido_id] || 0) + (Number(r.monto) || 0); });
      if (typeof dvlComoRecibos === 'function') (await dvlComoRecibos()).forEach(r => { abPor[r.pedido_id] = (abPor[r.pedido_id] || 0) + r.monto; });
    } catch(e) { console.warn('[pmDB] NC/recibos en No pagados:', e.message); }
    for (const sb of filtrados) {
      let total = 0;
      try {
        const lins = await pmDB.get('pedido_lineas', { pedido_id: sb.id }, '*');
        total = (lins||[]).reduce((s,l) => s + (parseFloat(l.precio_applied)||0) * (l.cantidad||1), 0);
        // Pedidos comerciales: el envío (y el IVA, si aplica) también se cobra.
        total = pmTotalDesde(total, Number(sb.envio_monto) > 0 ? Number(sb.envio_monto) : 0);
      } catch(e) { console.warn('[pmDB] lineas de pedido', sb.id, e.message); }
      const nc = Math.round((ncPor[sb.id] || 0) * 100) / 100, abonos = Math.round((abPor[sb.id] || 0) * 100) / 100;
      out.push({ _sbId: sb.id, date: sb.fecha, entrega: sb.fecha_entrega||'', cli: sb.cliente_nom, status: sb.status, bruto: total, nc, abonos, total: Math.max(0, Math.round((total - nc - abonos) * 100) / 100), numPed: sb.numero_pedido||null });
    }
  }

  // Pedidos que solo viven en el caché local (offline puro, aún sin
  // sincronizar) — se completan aparte con el total calculado localmente.
  const arrLocal = tipo === 'pan' ? G.pedidosPan : tipo === 'galleta' ? G.pedidosGalletas : G.pedidosCom;
  const totalFn  = tipo === 'pan' ? pmTotalPan   : tipo === 'galleta' ? pmTotalGall   : pmTotalCom;
  (arrLocal||[]).filter(p => !_pmEstaPagado(p.status) && (!p._sbId || !vistos.has(p._sbId)))
    .forEach(p => {
      const t = totalFn(p); out.push({ _sbId: p._sbId||null, date: p.date, entrega: p.fechaEntrega||'', cli: p.cliNom||p.cli, status: p.status, bruto: t, nc: 0, abonos: 0, total: t, numPed: p.numPed||null });
    });

  return { peds: out.sort((a,b) => (a.date||'').localeCompare(b.date||'')), error };
}

// Filtro propio del reporte: por fecha de emisión o de entrega (Desde / Hasta) y por
// regulares (Pan + Galletas) o comerciales. Sin fechas, salen todos los no pagados.
const _npFiltro = { base: 'emision', desde: '', hasta: '', tipo: 'todos' };
let _npDatos = null;   // lo traído de la base: al cambiar el filtro solo se repinta

async function repNoPagados() {
  if (!pmDB.disponible()) return '<div class="ph"><span class="ph-icon">⚠️</span>Sin conexión a Supabase — este reporte necesita traer todos los pedidos, no solo lo cacheado localmente</div>';

  const [pan, gall, com] = await Promise.all([
    _pmPedidosNoPagadosGlobal('pan'),
    _pmPedidosNoPagadosGlobal('galleta'),
    _pmPedidosNoPagadosGlobal('comercial')
  ]);
  _npDatos = { pan, gall, com };

  const f = _npFiltro;
  const op = (v, actual, t) => `<option value="${v}" ${v === actual ? 'selected' : ''}>${t}</option>`;
  const campo = (t, control) => `<div><label style="font-size:11px;color:var(--cream2);display:block;margin-bottom:2px">${t}</label>${control}</div>`;
  return `<div class="card no-print">
    <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:flex-end">
      ${campo('Buscar por fecha de', `<select id="np-base" onchange="repNpFiltrar()">${op('emision', f.base, 'Emisión')}${op('entrega', f.base, 'Entrega')}</select>`)}
      ${campo('Desde', `<input type="date" id="np-desde" value="${f.desde}" onchange="repNpFiltrar()">`)}
      ${campo('Hasta', `<input type="date" id="np-hasta" value="${f.hasta}" onchange="repNpFiltrar()">`)}
      ${campo('Pedidos', `<select id="np-tipo" onchange="repNpFiltrar()">${op('todos', f.tipo, 'Todos')}${op('regulares', f.tipo, 'Regulares (pan y galletas)')}${op('comerciales', f.tipo, 'Comerciales')}</select>`)}
      <button class="btn btn-out btn-sm" onclick="repNpLimpiar()">Quitar filtros</button>
    </div>
  </div>
  <div id="np-cuerpo">${_repNpCuerpo()}</div>`;
}

function repNpFiltrar() {
  const v = id => (document.getElementById(id) || {}).value || '';
  const desde = v('np-desde'), hasta = v('np-hasta');
  if ((desde && !pmFechaCompleta(desde)) || (hasta && !pmFechaCompleta(hasta))) return;   // fecha a medias al escribir
  Object.assign(_npFiltro, { base: v('np-base'), desde, hasta, tipo: v('np-tipo') });
  const el = document.getElementById('np-cuerpo');
  if (el) el.innerHTML = _repNpCuerpo();
}

function repNpLimpiar() {
  Object.assign(_npFiltro, { base: 'emision', desde: '', hasta: '', tipo: 'todos' });
  [['np-base', 'emision'], ['np-desde', ''], ['np-hasta', ''], ['np-tipo', 'todos']].forEach(([id, val]) => { const e = document.getElementById(id); if (e) e.value = val; });
  repNpFiltrar();
}

// Fecha que manda según el filtro. Un pedido sin fecha de entrega cuenta por su emisión
// (así se produce), para que no desaparezca de una consulta por entrega.
function _repNpFecha(p) {
  return String((_npFiltro.base === 'entrega' && p.entrega) || p.date || '').slice(0, 10);
}

function _repNpCuerpo() {
  const f = _npFiltro;
  const dmy = iso => iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '—';
  const cuantos = n => n + ' pedido' + (n !== 1 ? 's' : '');
  if (f.desde && f.hasta && f.desde > f.hasta) return '<div class="ph"><span class="ph-icon">⚠️</span>«Desde» es posterior a «Hasta»: revisa las fechas</div>';

  const filtrar = g => g.peds
    .filter(p => { const d = _repNpFecha(p); return (!f.desde || d >= f.desde) && (!f.hasta || d <= f.hasta); })
    .sort((a, b) => _repNpFecha(a).localeCompare(_repNpFecha(b)) || String(a.cli || '').localeCompare(String(b.cli || ''), 'es'));

  const bloques = [
    { clave: 'regulares',   titulo: 'PEDIDOS REGULARES',   grupos: [{ label: '🍞 Pan', ..._npDatos.pan }, { label: '🍪 Galletas', ..._npDatos.gall }] },
    { clave: 'comerciales', titulo: 'PEDIDOS COMERCIALES', grupos: [{ label: '🏪 Comercial', ..._npDatos.com }] },
  ].filter(b => f.tipo === 'todos' || f.tipo === b.clave);

  const fila = p => {
    const det = ['Facturado ' + pmMoney(p.bruto)].concat(p.nc ? ['NC −' + pmMoney(p.nc)] : [], p.abonos ? ['Abonos −' + pmMoney(p.abonos)] : []).join(' · ');
    const num = p.numPed ? pmEsc(p.numPed) + ' · ' : '';
    return `<div style="padding:10px 4px;border-bottom:1px solid var(--border,rgba(255,255,255,.12))">
      <div style="display:flex;justify-content:space-between;align-items:baseline;gap:10px">
        <div style="font-weight:600;min-width:0;overflow-wrap:anywhere">${pmEsc(p.cli||'')}</div>
        <div style="font-family:'DM Mono',monospace;font-weight:700;color:var(--gold);white-space:nowrap;font-size:15px">${pmMoney(p.total)}</div>
      </div>
      <div style="font-size:12px;color:var(--cream2);margin-top:4px">${num}Emisión ${dmy(p.date)} · Entrega ${p.entrega ? dmy(p.entrega) : 'sin fecha'} · ${pmBadge(p.status)}</div>
      <div style="font-size:11px;color:var(--cream2);margin-top:3px;font-family:'DM Mono',monospace">${det}</div>
    </div>`;
  };

  let totalGeneral = 0, cantGeneral = 0;
  const resumen = [];
  const secciones = bloques.map(b => {
    let totalB = 0, cantB = 0;
    const cuerpo = b.grupos.map(g => {
      if (g.error) return `<div class="ph" style="padding:14px;color:var(--red)"><span class="ph-icon">⚠️</span>${g.label}: error al consultar — ${pmEsc(g.error)}</div>`;
      const peds = filtrar(g);
      const sub = peds.reduce((s, p) => s + p.total, 0);
      totalB += sub; cantB += peds.length;
      if (!peds.length) return `<div class="ph" style="padding:14px"><span class="ph-icon">✅</span>${g.label}: sin pedidos pendientes de pago</div>`;
      return `<div style="margin-bottom:12px">
        <div style="display:flex;justify-content:space-between;align-items:baseline;font-weight:600;margin-top:8px">
          <span>${g.label}</span>
          <span style="font-size:12px;color:var(--cream2);font-weight:400">${cuantos(peds.length)} · ${pmMoney(sub)}</span>
        </div>
        ${peds.map(fila).join('')}
      </div>`;
    }).join('');
    totalGeneral += totalB; cantGeneral += cantB;
    resumen.push({ titulo: b.titulo, cant: cantB, total: totalB });
    return `<div style="margin-bottom:22px">
      <div class="rep-ph" style="display:flex;justify-content:space-between;align-items:baseline;gap:10px;flex-wrap:wrap;border-bottom:2px solid var(--gold);padding-bottom:4px">
        <span>${b.titulo}</span>
        <span style="font-size:12px">${cuantos(cantB)} · ${pmMoney(totalB)}</span>
      </div>
      ${cuerpo}
    </div>`;
  }).join('');

  const nombreBase = f.base === 'entrega' ? 'entrega' : 'emisión';
  const periodo = !f.desde && !f.hasta ? 'Todas las fechas'
    : 'Por fecha de ' + nombreBase + ': ' + (f.desde && f.hasta ? 'del ' + dmy(f.desde) + ' al ' + dmy(f.hasta) : f.desde ? 'desde el ' + dmy(f.desde) : 'hasta el ' + dmy(f.hasta));
  const avisoSinEntrega = f.base === 'entrega' ? ' · Los pedidos sin fecha de entrega cuentan por su emisión' : '';

  return `<div class="card" id="rep-nopagados-inner">
    <div class="rep-header" style="margin-bottom:14px">
      <div>
        <div class="rep-ph">🔴 Pedidos No Pagados</div>
        <div style="font-size:11px;color:var(--cream2);margin-top:2px">${periodo}${avisoSinEntrega}</div>
      </div>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
        ${resumen.length > 1 ? resumen.map(r => repStatBox(r.titulo === 'PEDIDOS REGULARES' ? 'Regulares' : 'Comerciales', pmMoney(r.total))).join('') : ''}
        ${repStatBox('Pedidos', cantGeneral)}
        ${repStatBox('Total pendiente', pmMoney(totalGeneral), 'var(--red)')}
        <button class="btn btn-out btn-sm no-print" onclick="repPrintSection('rep-nopagados-inner')">🖨 Imprimir</button>
      </div>
    </div>
    ${secciones}
  </div>`;
}

// Monto a cobrar de un pedido de pan/galletas leído de la base: líneas + envío − notas de crédito vigentes.
async function _repMontoLineas(ped, lins) {
  const sub = (lins || []).reduce((s, l) => s + (parseFloat(l.precio_applied) || 0) * (l.cantidad || 1), 0);
  const ncs = (await pmDB.get('nota_credito_pedido', { pedido_id: ped.id })) || [];
  const nc = ncs.filter(n => n.estado !== 'anulada').reduce((s, n) => s + (Number(n.monto) || 0), 0);
  return Math.max(0, pmTotalDesde(sub, Number(ped.envio_monto) > 0 ? Number(ped.envio_monto) : 0) - nc);
}
