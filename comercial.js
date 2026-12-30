// ── 🏪 COMERCIAL ──────────────────────────────────────────
// Punto 7 del plan de auditoría (julio 2026): antes este módulo era
// "Supabase-primario" — sin copia local, cada pantalla pedía todo a
// Supabase en el momento y pcAdd() rechazaba crear un pedido sin
// conexión. Reescrito para seguir el mismo patrón local-first +
// dual-write que ya usan pan.js y galletas.js: el pedido se crea al
// instante en G.pedidosCom (persistido en localStorage) y se sincroniza
// a Supabase en segundo plano. Efecto colateral bueno: dashboard.js y
// reportes.js ya leían G.pedidosCom esperando encontrar los pedidos
// comerciales ahí — nunca los encontraban porque este archivo nunca
// escribía ese array. Ahora sí, así que sus cifras de ventas comerciales
// empiezan a cuadrar sin tocarles nada.

// ── Correlativos únicos y permanentes (tabla: correlativos) ──
async function _corrSiguiente(tipo) {
  if (!pmDB.disponible()) return null;
  try {
    const rows = await pmDB.get('correlativos', { tipo });
    if (rows && rows.length) {
      const siguiente = (rows[0].ultimo || 0) + 1;
      await pmDB.update('correlativos', rows[0].id, { ultimo: siguiente });
      return siguiente;
    } else {
      await pmDB.insert('correlativos', { tipo, ultimo: 1 }, false);
      return 1;
    }
  } catch(e) {
    console.warn('[correlativo] error:', e.message);
    return null;
  }
}
function _corrFmt(num, prefijo) {
  if (!num) return null;
  return prefijo + String(num).padStart(7, '0');
}

// ── Cargar clientes en el selector ──
async function pcCargarClientes() {
  const sel = document.getElementById('pc-cli-sel');
  if (!sel) return;
  const clientes = _sbCliCache || await _sbCliCargar();
  sel.innerHTML = '<option value="">— seleccionar cliente —</option>' +
    pmOrdenar(clientes,'nombre')
      .map(c => `<option value="${c.id}" data-nom="${pmEsc(c.nombre)}">${pmEsc(c.nombre)}${c.codigo ? ' · '+pmEsc(c.codigo) : ''}</option>`)
      .join('');
}

// Próxima fecha de entrega comprometida con los comercios: martes o sábado
// (el primero que llegue, contando hoy). Es solo la sugerencia inicial del
// campo "Entrega"; se puede cambiar o borrar.
function pcProximaEntrega() {
  const d = new Date(pmHoy() + 'T12:00:00');
  for (let i = 0; i < 7; i++) {
    const dow = d.getDay(); // 2 = martes, 6 = sábado
    if (dow === 2 || dow === 6) break;
    d.setDate(d.getDate() + 1);
  }
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

// ── Crear pedido comercial (local-first) ──
function pcAdd() {
  // Si se está viendo por entrega, el selector de fecha es el día de entrega:
  // el pedido nuevo se crea con la fecha de hoy.
  const fecha  = pvFechaNuevo('com');
  // Entrega (OBLIGATORIA). No se limpia al agregar: normalmente se anotan varios
  // pedidos seguidos para la misma entrega.
  const fechaEntrega = (document.getElementById('pc-entrega') || {}).value || '';
  if (!fechaEntrega) { pmToast('La fecha de entrega es obligatoria', 'err'); const e = document.getElementById('pc-entrega'); if (e) e.focus(); return; }
  const sel    = document.getElementById('pc-cli-sel');
  const cliId  = sel.value;
  const cliNom = sel.options[sel.selectedIndex]?.dataset?.nom || '';
  if (!cliId) { pmToast('Seleccioná un cliente', 'err'); return; }
  const newPed = {
    id: pmId(), date: fecha, cliId, cliNom,
    status: G.estados[0]||'Pedido', metodoPago: 'sinpe',
    numPed: null,      // se llena al sincronizar — mientras tanto se ve "pendiente"
    lineas: [], _sbId: null
  };
  if (fechaEntrega) newPed.fechaEntrega = fechaEntrega;
  G.pedidosCom.push(newPed);
  pmSave('comercial'); pcRender();
  sel.value = '';
  pmToast('Pedido iniciado ✓');
  pvAvisarSiOculto('com', newPed);
  if (pvMovil()) pvForzar('com', newPed.id);
  if (pmDB.disponible()) {
    newPed._sbCreatePromise = _pcCrearEnSupabase(newPed);
  }
}

// Crea el pedido en Supabase (con su correlativo) en segundo plano.
// Separado de pcAdd() para poder reintentarlo también desde pcCargarSb()
// con pedidos que quedaron pendientes de una sesión offline anterior.
async function _pcCrearEnSupabase(ped) {
  try {
    const numPed    = await _corrSiguiente('pedido_comercial');
    const numPedFmt = _corrFmt(numPed, 'PED-');
    const datos = {
      fecha: ped.date, cliente_nom: ped.cliNom, cliente_id: ped.cliId,
      tipo: 'comercial', status: ped.status, total: 0, numero_pedido: numPedFmt
    };
    if (ped.fechaEntrega) datos.fecha_entrega = ped.fechaEntrega;
    const rows = await pmDB.pedidos.crear(datos);
    if (rows?.[0]) {
      ped._sbId  = rows[0].id;
      ped.numPed = numPedFmt;
      pmSave('comercial'); pcRender();
    }
    return rows;
  } catch(e) {
    console.warn('[pmDB] pcAdd crear:', e.message);
    throw e;
  }
}

// ── Cargar pedidos comerciales desde Supabase (fuente de verdad cuando
// hay conexión) y fusionar con lo que haya local — mismo patrón que
// ppCargarSb() en pan.js. Antes de traer de Supabase, reintenta crear
// cualquier pedido que haya quedado pendiente (creado offline, todavía
// sin _sbId) — así el número de pedido "pendiente" se resuelve solo en
// cuanto vuelve la señal, sin que Victor tenga que hacer nada. ──
let _sbPedComLineasPendientes = [];

// La carga y el filtrado de la lista los hace la vista compartida con Pan y
// Galletas (pedidos_vista.js, kind 'com'): ver por CREACIÓN o por ENTREGA,
// filtro de estado, atajos (hoy / mañana / semana / pendientes / por cobrar)
// y, siempre, los pedidos abiertos de cualquier fecha. Aquí solo quedan las
// piezas propias de comercial que esa vista necesita.
async function pcCargarSb() { return pvCargar('com'); }

// Reintentar pedidos que quedaron sin crear en Supabase (creados offline):
// se resuelven solos en cuanto vuelve la señal.
async function pcReintentarPendientes() {
  const pendientes = G.pedidosCom.filter(p => !p._sbId && !p._sbCreatePromise);
  for (const p of pendientes) p._sbCreatePromise = _pcCrearEnSupabase(p).catch(()=>{});
  if (pendientes.length) await Promise.allSettled(pendientes.map(p => p._sbCreatePromise));
}

// Arma el pedido local a partir de la fila de Supabase y sus líneas, conservando
// lo que solo vive en este navegador (método de pago, ids locales de líneas).
function pcConstruirDeSb(sb, lineasSb, local) {
  const lineas = (lineasSb || []).map(l => {
    const localLin = local && local.lineas && local.lineas.find(x => x._sbId === l.id);
    return {
      lid: (localLin && localLin.lid) || pmId(),
      sbId: l.producto_id,
      pid: (typeof _sbProdMapInv !== 'undefined' && _sbProdMapInv && _sbProdMapInv[l.producto_id]) || '',
      cant: l.cantidad || 1,
      precio: l.precio_applied || 0,
      desc: l.descuento_pct || 0,
      _sbId: l.id
    };
  });
  const obj = Object.assign({}, local || {}, {
    id: (local && local.id) || pmId(),
    date: sb.fecha, cliId: sb.cliente_id, cliNom: sb.cliente_nom,
    status: sb.status, metodoPago: (local && local.metodoPago) || 'sinpe',
    numPed: sb.numero_pedido,
    numFac: sb.numero_factura || (local && local.numFac) || null,
    lineas, _sbId: sb.id
  });
  const fe = ('fecha_entrega' in sb) ? (sb.fecha_entrega || '') : ((local && local.fechaEntrega) || '');
  if (fe) obj.fechaEntrega = fe; else delete obj.fechaEntrega;
  pvDatosDesdeSb(obj, sb);
  // Envío: Supabase manda si la columna existe; si no (falta correr el SQL), lo local.
  if ('envio_monto' in sb) {
    if (Number(sb.envio_monto) > 0) obj.envio = Number(sb.envio_monto); else delete obj.envio;
    if (sb.envio_nota) obj.envioNota = sb.envio_nota; else delete obj.envioNota;
  }
  return obj;
}

// Envío del pedido (cargo propio, no un producto). campo: 'monto' | 'nota'.
// Local primero, luego Supabase; el total del pedido se vuelve a guardar.
function pcSetEnvio(pedId, campo, valor) {
  const p = G.pedidosCom.find(x => String(x.id) === String(pedId));
  if (!p) return;
  if (pvPagadoNoEdita(p)) return;
  const reabrir = () => setTimeout(()=>{ const b=document.getElementById('pb-sb-'+pedId); if(b) b.classList.add('open'); },20);
  if (campo === 'monto') {
    // Un pedido pagado ya tiene su venta registrada con el total de ese momento.
    if (typeof _pmEstaPagado === 'function' && _pmEstaPagado(p.status)) {
      pmToast('El pedido está pagado: el envío no se edita (reabrilo primero)', 'err'); pcRender(); reabrir(); return;
    }
    const txt = String(valor == null ? '' : valor).trim();
    const n = Math.round(Number(txt));
    if (txt !== '' && !(n >= 0)) { pmToast('El envío debe ser un monto en colones (0 o más)', 'err'); pcRender(); reabrir(); return; }
    if (n > 0) p.envio = n; else delete p.envio;
  } else {
    const t = String(valor || '').trim();
    if (t) p.envioNota = t; else delete p.envioNota;
  }
  pmSave('comercial'); pcRender(); reabrir();
  pmToast(campo === 'monto' ? (p.envio ? `Envío ${pmMoney(p.envio)} ✓` : 'Envío quitado ✓') : 'Nota de envío guardada ✓');
  if (!pmDB.disponible()) return;
  const previas = _sbPedComLineasPendientes.slice();
  const escritura = (async () => {
    await Promise.allSettled(previas);
    if (!p._sbId && p._sbCreatePromise) await p._sbCreatePromise.catch(()=>{});
    if (!p._sbId) throw new Error('el pedido todavía no se creó en Supabase');
    await pmDB.pedidos.editar(p._sbId, { envio_monto: p.envio || 0, envio_nota: p.envioNota || null, total: pmTotalCom(p) });
  })().catch(e => {
    console.warn('[pmDB] pcSetEnvio error:', e.message);
    pmToast('⚠️ Envío guardado solo local — no se sincronizó a Supabase (¿falta correr sql_pedido_envio.sql?): ' + e.message, 'err');
  });
  _sbPedComLineasPendientes.push(escritura);
  escritura.finally(() => { _sbPedComLineasPendientes = _sbPedComLineasPendientes.filter(x => x !== escritura); });
}

// Método de pago elegido por pedido — se guarda con el pedido local
// (antes vivía solo en memoria y se perdía al recargar, ver _pcMetodoPagoSel viejo)
function pcSetMetodoPago(id, v) {
  const p = G.pedidosCom.find(x => String(x.id) === String(id));
  if (p) { p.metodoPago = v; pmSave('comercial'); }
}

// Cambiar la fecha de entrega de un pedido ya creado (no puede quedar vacía).
// Local primero, luego Supabase.
function pcSetEntrega(pedId, v) {
  const p = G.pedidosCom.find(x => String(x.id) === String(pedId));
  if (!p) return;
  if (!v) {   // la fecha de entrega es obligatoria: no se puede dejar vacía
    pmToast('La fecha de entrega es obligatoria', 'err'); pcRender();
    setTimeout(()=>{ const b=document.getElementById('pb-sb-'+pedId); if(b) b.classList.add('open'); },20);
    return;
  }
  if (v === p.fechaEntrega) return;
  if (pvFechaNoEdita(p)) { pcRender(); return; }
  const motivo = otifPedirMotivo();
  if (!motivo) { pcRender(); return; }
  pvLog('com', p, 'Fecha de entrega', (p.fechaEntrega || '—') + ' → ' + v + ' (pidió: ' + motivo + ')');
  p.fechaEntrega = v;
  pmSave('comercial'); pcRender();
  setTimeout(()=>{ const b=document.getElementById('pb-sb-'+pedId); if(b) b.classList.add('open'); },20);
  pmToast(v ? `Entrega: ${pmFmtDate(v)} ✓` : 'Fecha de entrega quitada ✓');
  if (!pmDB.disponible()) return;
  (async () => {
    try {
      if (!p._sbId && p._sbCreatePromise) await p._sbCreatePromise.catch(()=>{});
      if (!p._sbId) throw new Error('el pedido todavía no se creó en Supabase');
      await otifGuardarFecha(p._sbId, v, motivo);
    } catch(e) {
      console.warn('[pmDB] pcSetEntrega error:', e.message);
      pmToast('⚠️ Fecha de entrega guardada solo local — no se sincronizó a Supabase: ' + e.message, 'err');
    }
  })();
}

// Trae de Supabase los pedidos comerciales cuya fecha de ENTREGA es `fecha` y
// que no están en este navegador (los tomó otro día u otro dispositivo). Los
// usa Producción. No duplica: compara por _sbId.
async function pcCargarPorEntrega(fecha) {
  if (!pmDB.disponible()) return;
  try {
    const rows = await pmDB.get('pedidos', { tipo: 'comercial', fecha_entrega: fecha }, '*');
    if (!rows || !rows.length) return;
    await _sbProdEnsureMap();
    let cambio = false;
    for (const sb of rows) {
      const local = G.pedidosCom.find(p => p._sbId === sb.id);
      if (local) {
        if (local.fechaEntrega !== sb.fecha_entrega) { local.fechaEntrega = sb.fecha_entrega; cambio = true; }
        continue;
      }
      let lineas = [];
      try {
        const lins = await pmDB.get('pedido_lineas', { pedido_id: sb.id }, '*');
        lineas = (lins||[]).map(l => ({
          lid: pmId(), sbId: l.producto_id, pid: _sbProdMapInv?.[l.producto_id] || '',
          cant: l.cantidad||1, precio: l.precio_applied||0, desc: l.descuento_pct||0, _sbId: l.id
        }));
      } catch(e) { console.warn('[pcCargarPorEntrega] lineas:', e.message); }
      const nuevoCom = {
        id: pmId(), date: sb.fecha, cliId: sb.cliente_id, cliNom: sb.cliente_nom,
        status: sb.status, metodoPago: 'sinpe', numPed: sb.numero_pedido,
        numFac: sb.numero_factura || null, lineas, _sbId: sb.id,
        fechaEntrega: sb.fecha_entrega,
        ...(Number(sb.envio_monto) > 0 ? { envio: Number(sb.envio_monto) } : {}),
        ...(sb.envio_nota ? { envioNota: sb.envio_nota } : {})
      };
      pvDatosDesdeSb(nuevoCom, sb);
      G.pedidosCom.push(nuevoCom);
      cambio = true;
    }
    if (cambio) pmSave('comercial');
  } catch(e) { console.warn('[pcCargarPorEntrega]', e.message); }
}

// ── Render lista de pedidos comerciales (puro, sin red — igual patrón
// que ppRender()) ──
function pcRender() { pvRender('com'); }

// Imprime / exporta a PDF un pedido comercial (ver pmImprimirPedidoUnico en pm_core.js)
function pcImprimirPedido(id) {
  const p = (G.pedidosCom || []).find(x => String(x.id) === String(id));
  pmImprimirPedidoUnico(p, 'com');
}

// Tarjeta de un pedido comercial (la lista y sus encabezados por fecha los
// arma pvRender en pedidos_vista.js).
function pcCard(p) {
  const prods = pmTodosProductos();
  const getProd = (pid) => prods.find(x => x.id === pid) || { nombre: pid || '(producto)', precio: 0 };
  const lineas = p.lineas || [];
  const tot    = pmTotalCom(p);
  // Un pedido pagado ya tiene su venta registrada: no se le cambia la cantidad
  const pagado = typeof _pmEstaPagado === 'function' && _pmEstaPagado(p.status);
  const lineasHtml = lineas.map(l => {
    const prod = getProd(l.pid);
    const subt = (l.precio||0) * (l.cant||1);
    return `<div class="linea">
      <div class="linea-info">
        <div class="linea-prod">${pmEsc(prod.nombre)}</div>
        ${l.desc ? `<div class="linea-inst">−${l.desc}% desc.</div>` : ''}
        <div style="font-size:10px;color:var(--cream2)">${pmMoney(l.precio||0)} c/u</div>
      </div>
      <input type="number" class="linea-cant-in" min="1" step="1" value="${l.cant}"${pagado ? ' disabled title="Pedido pagado: la cantidad no se edita"' : ''} onchange="pcSetCant('${p.id}','${l.lid}',this.value)">
      <div class="linea-tot">${pmMoney(subt)}</div>
      ${pagado ? '' : `<button class="btn btn-out btn-xs" title="Ajustar precio y cantidad (con motivo)" onclick="pcAjustarLinea('${p.id}','${l.lid}')">✏️</button><button class="btn btn-red btn-xs" onclick="pcDelLinea('${p.id}','${l.lid}')">✕</button>`}
    </div>`;
  }).join('');
  const estOpts = G.estados.map(e => `<option value="${e}"${p.status===e?' selected':''}>${e}</option>`).join('');
  const numBadge = p.numPed
    ? `<span style="font-family:'DM Mono',monospace;font-size:10px;color:var(--cream2);margin-left:8px">${pmEsc(p.numPed)}</span>`
    : `<span style="font-size:10px;color:var(--amber);margin-left:8px" title="Todavía sin conexión — el número aparece al sincronizar">⏳ pendiente</span>`;
  return `<div class="ped-card${pvForzado('com', p.id) ? ' pv-forzar' : ''}">
    <div class="ped-head" onclick="if(pvTocar(this,'com','${p.id}'))return;toggleBody('sb-${p.id}')">
      <div class="ped-cli">${pmEsc(p.cliNom)}
        ${numBadge}
        ${lineas.length ? `<span style="font-size:10px;color:var(--cream2);margin-left:6px">(${lineas.length} producto${lineas.length!==1?'s':''})</span>` : ''}
      </div>
      <div class="ped-meta">${pmFmtDateShort(p.date)}${p.fechaEntrega ? ' → 📅 ' + pmFmtDateShort(p.fechaEntrega) : ''}</div>
      ${pmBadge(p.status)}
      <div class="ped-total">${pmMoney(tot)}</div>
    </div>
    <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;padding:0 16px 8px">${pvChips(p)}</div>
    <div class="ped-body${lineas.length || pvForzado('com', p.id) ? ' open' : ''}" id="pb-sb-${p.id}">
      <div style="padding:2px 0 8px;display:flex;align-items:center;gap:10px;flex-wrap:wrap">
        <label style="font-size:11px;color:var(--cream2);display:flex;align-items:center;gap:6px">📅 Entrega
          <input type="date" value="${p.fechaEntrega||''}" ${pmFaltaEntregar(p)?'':'disabled'} onchange="pcSetEntrega('${p.id}',this.value)" style="padding:3px 6px;background:var(--bg);border:1px solid var(--border);border-radius:6px;color:var(--cream);font-size:11px">
        </label>
        ${p.fechaEntrega ? '' : '<span style="font-size:10px;color:var(--cream2)">(sin fecha: cuenta el día del pedido)</span>'}
      </div>
      ${lineasHtml}
      ${pcNcHtml(p, pagado)}
      <div style="margin-top:8px;display:flex;align-items:center;gap:8px;flex-wrap:wrap">
        <label style="font-size:11px;color:var(--cream2);display:flex;align-items:center;gap:6px" title="Cargo de envío del pedido (no es un producto)">🚚 Envío ₡
          <input type="number" min="0" step="1" value="${p.envio || ''}" placeholder="0"${pagado ? ' disabled title="Pedido pagado: el envío no se edita"' : ''} onchange="pcSetEnvio('${p.id}','monto',this.value)" style="width:90px;padding:3px 6px;background:var(--bg);border:1px solid var(--border);border-radius:6px;color:var(--cream);font-size:12px">
        </label>
        <input type="text" value="${pmEsc(p.envioNota || '')}" placeholder="Nota (opcional)" onchange="pcSetEnvio('${p.id}','nota',this.value)" style="flex:1;min-width:120px;padding:3px 6px;background:var(--bg);border:1px solid var(--border);border-radius:6px;color:var(--cream);font-size:11px">
      </div>
      ${pvDatosHtml('com', p)}
      ${(pmEnvioCom(p) || pmIvaCom(p) || pmNcMonto(p)) ? `<div style="margin-top:6px;font-size:11px;color:var(--cream2);text-align:right;line-height:1.6">
        Productos ${pmMoney(pmSubtotalCom(p))} · Envío ${pmMoney(pmEnvioCom(p))}${pmIvaCom(p) ? ` · IVA ${pmIvaPct()}% ${pmMoney(pmIvaCom(p))}` : ''}${pmNcMonto(p) ? ` · Notas de crédito −${pmMoney(pmNcMonto(p))}` : ''} · <strong style="color:var(--cream)">Total ${pmMoney(tot)}</strong>
      </div>` : ''}
      <div class="row" style="margin-top:10px;gap:6px">
        <select title="Método de pago" onchange="pcSetMetodoPago('${p.id}',this.value)" style="font-size:12px;flex:0 0 auto">${pmMetodoPagoOpts(p.metodoPago)}</select>
        <select onchange="pcChgSt('${p.id}',this.value)" style="flex:1;font-size:12px"${pmEstaPagado(p.status) ? ' disabled title="Pedido pagado: no se reabre; se corrige con nota de crédito"' : ''}>${estOpts}</select>
        ${pmEstaPagado(p.status) ? `<button class="btn btn-red btn-sm" title="Pedido pagado: se corrige con nota de crédito" onclick="pvNotaCredito('com','${p.id}')">↩️ Nota de crédito</button>` : `<button class="btn btn-out btn-sm" onclick="pcOpenLinea('${p.id}')">+ Producto</button>`}
        ${typeof rcbBoton === 'function' ? rcbBoton('com', p) : ''}
        <button class="btn btn-out btn-sm" title="Historial de cambios del pedido" onclick="pvHistorial('com','${p.id}')">📜</button>
        <button class="btn btn-out btn-sm" title="Imprimir / Guardar PDF" onclick="pcImprimirPedido('${p.id}')">🖨️ PDF</button>
        <button class="btn btn-red btn-sm" title="Anular el pedido (no se borra)" onclick="pvAnular('com','${p.id}')">🚫 Anular</button>
      </div>
    </div>
  </div>`;
}

// ── Cambiar estado pedido (local-first) ──
async function pcChgSt(pedId, st) {
  const p = G.pedidosCom.find(x => String(x.id) === String(pedId));
  if (!p) return;
  if (pvPagadoBloqueaCambio(p.status, st)) { pcRender(); return; }
  const prevSt = p.status;
  st = await pedValidarCambio(p, prevSt, st);   // reglas de estado (pedidos_reglas.js)
  if (!st || st === prevSt) { pcRender(); return; }
  pvLog('com', p, 'Estado', prevSt + ' → ' + st);
  p.status = st; pmSave('comercial'); pcRender();
  setTimeout(()=>{ const b=document.getElementById('pb-sb-'+pedId); if(b) b.classList.add('open'); },20);
  // Si el cambio lo saca de la vista actual (p. ej. se cerró estando en
  // Pendientes), se avisa dónde encontrarlo para poder reabrirlo.
  if (typeof pvCoincide === 'function' && !pvCoincide(p, _pvEstado.com, pvRango('com'))) {
    pmToast(`ℹ️ ${p.numPed || 'El pedido'} pasó a "${st}" y ya no sale en esta vista — buscalo por número o en Cerrados / Pagados`);
  }
  if (!pmDB.disponible()) return;

  const escritura = (async () => {
    if (!p._sbId && p._sbCreatePromise) await p._sbCreatePromise.catch(()=>{});
    if (p._sbId) await pmDB.pedidos.cambiarStatus(p._sbId, st).catch(e => console.warn('[pmDB] pcChgSt:', e.message));
    if (typeof pmFacturarAlEstado === 'function') await pmFacturarAlEstado('com', p, st);

    // Crear venta al marcar Pagado / En recepción pagado
    if ((st === 'Pagado' || st === 'En recepción pagado') && prevSt !== st) {
      // Recibo (recibos.js): emite el recibo por el saldo; si ya estaba cubierto por abonos no emite nada.
      if (typeof rcbAlPagar === 'function') await rcbAlPagar('com', p);
      const refId = 'COM-' + pedId;
      let exist;
      try { exist = await pmDB.ventas.dePedido(p._sbId, refId); }
      catch(e) { console.warn('[pmDB] pcVenta buscar:', e.message); pmToast('⚠️ No se pudo verificar la venta del pedido: ' + e.message, 'err'); return; }
      if (!exist.length) {
        try {
          await pmDB.ventas.crear({
            pedido_id:   p._sbId || null,
            fecha_pago:  pmHoy(),
            total:       pmTotalCom(p),
            metodo_pago: p.metodoPago || 'sinpe',
            cliente_nom: p.cliNom,
            tipo:        'comercial',
            notas:       refId
          });
          pmToast('Venta registrada ✓', 'ok');
        } catch(e) {
          console.warn('[pmDB] pcVenta crear:', e.message);
          pmToast('⚠️ No se pudo registrar la venta: ' + e.message, 'err');
        }
      }
    }
    // Un pedido pagado no se reabre: se corrige con nota de crédito (ver pvPagadoBloqueaCambio en pedidos_vista.js).
  })().catch(e => console.warn('[pmDB] pcChgSt error:', e.message));
  _sbPedComLineasPendientes.push(escritura);
  escritura.finally(() => { _sbPedComLineasPendientes = _sbPedComLineasPendientes.filter(x => x !== escritura); });
}

// ── Abrir modal producto — precios especiales desde la caché local
// (funciona offline usando G.preciosClienteCache — solo lista el portafolio
// del cliente, cae al catálogo completo si no tiene precios especiales) ──
async function pcOpenLinea(pedId) {
  const p = G.pedidosCom.find(x => String(x.id) === String(pedId));
  if (!p) return;
  if (pvPagadoNoEdita(p)) return;
  document.getElementById('lc-id').value     = pedId;
  document.getElementById('lc-cli-id').value = p.cliId || '';
  document.getElementById('lc-cliente-nom').textContent = p.cliNom || '';
  document.getElementById('lc-cant').value   = 1;
  document.getElementById('lc-precio').value = '';
  document.getElementById('lc-desc').value   = 0;
  document.getElementById('lc-precio-info').textContent = '';
  const sel = document.getElementById('lc-prod');
  mOpen('m-lc');

  // Asegurar que tengamos mapa de productos y precios especiales — si hay
  // conexión SIEMPRE se refresca al abrir (no se confía en si la caché ya
  // se disparó antes en segundo plano, para no toparse con un selector
  // abierto justo antes de que esa carga terminara). Si no hay conexión,
  // usa lo que ya esté cacheado localmente.
  if (pmDB.disponible()) {
    await _sbProdEnsureMap().catch(()=>{});
    await _sbPreciosClienteCargar().catch(()=>{});
  }

  const prods = pmTodosProductos();

  // Portafolio: solo se listan los productos que tienen precio especial
  // asignado a ESTE cliente — no el catálogo completo. Si el cliente no
  // tiene ningún precio especial configurado, recién ahí se cae al
  // catálogo completo a precio normal (mismo comportamiento que tenía
  // el comercial.js original — "productos según portafolio asignado").
  let opciones = [];
  if (p.cliId) {
    const rows = _sbPreciosClienteCache || G.preciosClienteCache || [];
    const todos = rows.filter(r => r.cliente_id === p.cliId);
    // Cartera cargada desde una cotización: tiene fecha_hasta (hereda la validez
    // de la cotización). Vencida = ya no se usa hasta cargar otra cotización.
    // Los precios sin fecha_hasta (cargados a mano) no vencen.
    const hoyC = pmHoy();
    const misPrecios = todos.filter(r => !r.fecha_hasta || String(r.fecha_hasta).slice(0, 10) >= hoyC);
    const nVenc = todos.length - misPrecios.length;
    if (nVenc) {
      pmToast(misPrecios.length
        ? nVenc + ' producto(s) de la cartera de este cliente están vencidos y no se ofrecen'
        : 'La cartera de este cliente está vencida: se ofrece el catálogo a precio normal. Cargá una cotización nueva en Mercadeo → Cartera de clientes', 'err', 6000);
    }
    opciones = misPrecios.map(r => {
      const prod = prods.find(x => (_sbProdMap?.[x.id] || '') === r.producto_id);
      if (!prod) return null;
      const precioBase = r.precio_especial != null ? r.precio_especial : prod.precio;
      const descPct     = r.descuento_pct || 0;
      const precioEf    = Math.round(precioBase * (1 - descPct/100));
      // Precio full cotizado a este cliente (si vino de una cotización); si no, el del maestro
      const precioFull  = r.precio_full != null ? Number(r.precio_full) : prod.precio;
      return { id: prod.id, sbId: r.producto_id, nombre: prod.nombre, precioFull, descPct, precioEfectivo: precioEf };
    }).filter(Boolean);
  }
  if (!opciones.length) {
    // Sin precios especiales — catálogo completo a precio normal
    opciones = prods.map(prod => ({
      id: prod.id, sbId: _sbProdMap?.[prod.id] || '', nombre: prod.nombre,
      precioFull: prod.precio, descPct: 0, precioEfectivo: prod.precio
    }));
  }

  sel.innerHTML = '<option value="">— seleccionar producto —</option>' +
    pmOrdenar(opciones,'nombre').map(o =>
      `<option value="${o.id}" data-sbid="${o.sbId}" data-precio="${o.precioEfectivo}" data-precio-full="${o.precioFull}" data-desc="${o.descPct}">
        ${pmEsc(o.nombre)} · ₡${o.precioEfectivo}${o.descPct ? ' (−'+o.descPct+'%)' : ''}
      </option>`).join('');
  sel.onchange = () => {
    const opt = sel.options[sel.selectedIndex];
    if (!opt.value) { document.getElementById('lc-precio-info').textContent=''; return; }
    const ef   = parseFloat(opt.dataset.precio)||0;
    const full = parseFloat(opt.dataset.precioFull)||0;
    const desc = parseFloat(opt.dataset.desc)||0;
    document.getElementById('lc-precio').value = ef;
    document.getElementById('lc-desc').value   = desc;
    document.getElementById('lc-precio-info').textContent =
      full !== ef ? `Precio normal ₡${full} → precio cliente ₡${ef}${desc?' (−'+desc+'%)':''}` : `Precio normal ₡${full}`;
  };
}

// ── Autorreparación de pedidos huérfanos ─────────────────────────────────
// Si Supabase rechaza una escritura porque el pedido_id ya no existe
// (23503 = violación de llave foránea) — por ejemplo, alguien borró la
// fila directo desde el panel de Supabase — el pedido local queda
// "colgado" apuntando a una fila muerta. En vez de fallar cada vez, se
// detecta este caso puntual y se recrea el pedido en Supabase (con un
// _sbId y numPed nuevos) antes de reintentar.
function _pcEsErrorPedidoInexistente(e) {
  const m = ((e && e.message) || '').toLowerCase();
  return m.includes('23503') && m.includes('pedidos');
}
async function _pcRecrearSiHuerfano(p, e) {
  if (!_pcEsErrorPedidoInexistente(e)) return false;
  console.warn('[pmDB] pedido huérfano (ya no existe en Supabase) — recreando:', p.id);
  p._sbId = null; p.numPed = null;
  p._sbCreatePromise = _pcCrearEnSupabase(p);
  await p._sbCreatePromise.catch(()=>{});
  return !!p._sbId;
}

// ── Guardar línea de pedido (local-first) ──
function lcSave() {
  const pedId = document.getElementById('lc-id').value;
  const p = G.pedidosCom.find(x => String(x.id) === String(pedId));
  if (!p) return;
  if (pvPagadoNoEdita(p)) return;
  const sel    = document.getElementById('lc-prod');
  const pid    = sel.value;
  const sbId   = sel.options[sel.selectedIndex]?.dataset?.sbid || '';
  const cant   = pvCantValida(document.getElementById('lc-cant').value);
  if (cant === null) return;
  const precio = parseFloat(document.getElementById('lc-precio').value) || 0;
  const desc   = parseFloat(document.getElementById('lc-desc').value) || 0;
  if (!pid)    { pmToast('Seleccioná un producto', 'err'); return; }
  if (!precio) { pmToast('Ingresá el precio', 'err'); return; }

  const lid = pmId();
  p.lineas.push({ lid, pid, sbId, cant, precio, desc, _sbId: null });
  pvLog('com', p, 'Línea agregada', pvNombreProd('com', pid) + ' ×' + cant);
  pmSave('comercial');
  mClose('m-lc'); pcRender();
  setTimeout(()=>{ const b=document.getElementById('pb-sb-'+pedId); if(b) b.classList.add('open'); },20);
  pmToast('Producto agregado ✓');

  if (!pmDB.disponible()) return;
  const linea = p.lineas.find(x => x.lid === lid);
  const escritura = (async () => {
    if (!p._sbId && p._sbCreatePromise) await p._sbCreatePromise.catch(()=>{});
    if (!p._sbId) return; // el pedido nunca llegó a crearse en Supabase, nada que hacer aún
    let prodSbId = sbId || _sbProdMap?.[pid];
    if (!prodSbId) { await _sbProdEnsureMap(true).catch(()=>{}); prodSbId = _sbProdMap?.[pid]; }
    if (!prodSbId) throw new Error('producto no sincronizado con Supabase todavía');
    let rows;
    try {
      rows = await pmDB.pedidos.lineas.agregar({
        pedido_id: p._sbId, producto_id: prodSbId,
        cantidad: linea.cant, precio_applied: precio, descuento_pct: desc
      });
    } catch(e) {
      if (await _pcRecrearSiHuerfano(p, e)) {
        rows = await pmDB.pedidos.lineas.agregar({
          pedido_id: p._sbId, producto_id: prodSbId,
          cantidad: linea.cant, precio_applied: precio, descuento_pct: desc
        });
      } else {
        throw e;
      }
    }
    if (rows?.[0]) linea._sbId = rows[0].id;
    const totalActual = pmTotalCom(p);
    await pmDB.update('pedidos', p._sbId, { total: totalActual });
    pmSave('comercial');
  })().catch(e => {
    console.warn('[pmDB] lcSave error:', e.message);
    pmToast('⚠️ Producto guardado solo local — no se sincronizó: ' + e.message, 'err');
  });
  _sbPedComLineasPendientes.push(escritura);
  escritura.finally(() => { _sbPedComLineasPendientes = _sbPedComLineasPendientes.filter(x => x !== escritura); });
}

// ── Eliminar línea de pedido (local-first) ──
// Cambiar la cantidad de una línea ya creada (antes había que borrarla y
// volverla a crear). Local-first, igual que pcDelLinea: se ve al instante y
// Supabase se actualiza en segundo plano, esperando primero a que terminen
// las escrituras pendientes (por si la línea todavía se está creando allá).
function pcSetCant(pedId, lid, valor) {
  const p = G.pedidosCom.find(x => String(x.id) === String(pedId));
  if (!p) return;
  if (pvPagadoNoEdita(p)) return;
  const l = p.lineas.find(x => String(x.lid) === String(lid));
  if (!l) return;
  const reabrir = () => setTimeout(()=>{ const b=document.getElementById('pb-sb-'+pedId); if(b) b.classList.add('open'); },20);
  if (typeof _pmEstaPagado === 'function' && _pmEstaPagado(p.status)) {
    pmToast('El pedido está pagado: la cantidad no se edita', 'err'); pcRender(); reabrir(); return;
  }
  const cant = parseInt(valor, 10);
  if (!(cant >= 1)) { pmToast('La cantidad debe ser al menos 1', 'err'); pcRender(); reabrir(); return; }
  if (cant === Number(l.cant)) return;
  pvLog('com', p, 'Cantidad editada', pvNombreProd('com', l.pid) + ': ' + l.cant + ' → ' + cant);
  l.cant = cant;
  pmSave('comercial'); pcRender(); reabrir();

  if (!pmDB.disponible()) return;
  const previas = _sbPedComLineasPendientes.slice();
  const escritura = (async () => {
    await Promise.allSettled(previas);
    // Solo se espera la creación si el pedido aún no está en Supabase y la promesa es real
    if (!p._sbId && typeof p._sbCreatePromise?.then === 'function') await p._sbCreatePromise.catch(()=>{});
    if (!p._sbId || !l._sbId) return; // nunca llegó a Supabase: lo cubre el insert, que lee l.cant al escribir
    await pmDB.update('pedido_lineas', l._sbId, { cantidad: l.cant });
    await pmDB.update('pedidos', p._sbId, { total: pmTotalCom(p) });
  })().catch(e => {
    console.warn('[pmDB] pcSetCant error:', e.message);
    pmToast('⚠️ Cantidad cambiada solo local — no se actualizó en Supabase: ' + e.message, 'err');
  });
  _sbPedComLineasPendientes.push(escritura);
  escritura.finally(() => { _sbPedComLineasPendientes = _sbPedComLineasPendientes.filter(x => x !== escritura); });
}

// ═══ Nota de crédito financiera sobre pedido FACTURADO y NO pagado ═══════════
// Con la factura emitida el monto facturado no se toca (la base de datos lo bloquea):
// se corrige con una nota de crédito. Esta es la FINANCIERA: solo corrige el monto;
// no mueve inventario ni reversa costo (el pan se horneó y se entregó). Asiento:
// Debe 4901 Devoluciones y rebajas / Haber 1201 Cuentas por cobrar (contabilidad.js).
// Usa el mismo correlativo NC-0000001 que «Reversar venta». Una nota no se borra: se ANULA.
// Un pedido ya pagado no pasa por aquí: se corrige desde «Reversar venta».
// Tabla: nota_credito_pedido (sql_nota_credito_pedido.sql).
const PC_MOTIVOS_NC = ['Producto dañado', 'Descuento acordado', 'Error de precio', 'Diferencia de cantidad', 'Cortesía / regalía', 'Otro'];
let _pcNcCobrado = null;   // lo abonado al pedido (recibos vigentes)
let _pcNcOcupado = false;
let _pcNcKind = 'com';     // tipo del pedido abierto en el modal: 'com' | 'pan' | 'galleta'
const _ncLista  = k => (k === 'pan' ? G.pedidosPan : k === 'galleta' ? G.pedidosGalletas : G.pedidosCom) || [];
const _ncBuscar = (k, id) => _ncLista(k).find(x => String(x.id) === String(id));
const _ncPrecio = (k, l) => k === 'pan' ? pmPrecioLineaPan(l) : k === 'galleta' ? pmPrecioLineaGall(l) : (l.precio || 0);
const _ncTotal  = (k, p) => k === 'pan' ? pmTotalPan(p) : k === 'galleta' ? pmTotalGall(p) : pmTotalCom(p);
function _ncRepintar(k, p) {
  if (k === 'pan') { if (typeof ppRender === 'function') ppRender(); return; }
  if (k === 'galleta') { if (typeof pgRender === 'function') pgRender(); return; }
  pcRender();
  setTimeout(() => { const b = document.getElementById('pb-sb-' + p.id); if (b) b.classList.add('open'); }, 20);
}

// Trae las notas de crédito de los pedidos indicados (ids de Supabase) y las deja en p.ncs.
async function pcCargarNcs(ids) {
  if (!pmDB.disponible() || !ids || !ids.length) return;
  const porPed = {};
  try {
    for (let i = 0; i < ids.length; i += 40) {
      const rows = await pmDB.get('nota_credito_pedido', {}, `*&pedido_id=in.(${ids.slice(i, i + 40).join(',')})&order=created_at.asc`);
      (rows || []).forEach(n => { (porPed[n.pedido_id] = porPed[n.pedido_id] || []).push(n); });
    }
  } catch (e) { return; }   // la tabla aún no existe (falta correr el SQL): no hay notas que mostrar
  const set = new Set(ids);
  let cambio = false;
  ['com', 'pan', 'galleta'].forEach(k => _ncLista(k).forEach(p => { if (p._sbId && set.has(p._sbId)) { p.ncs = porPed[p._sbId] || []; cambio = true; } }));
  if (cambio) pmSave('comercial');
}

// Bloque de la tarjeta: factura, botón de nota de crédito y notas emitidas.
function pcNcHtml(p, pagado) {
  const ncs = p.ncs || [];
  if (!p.numFac && !ncs.length) return '';
  const fila = n => {
    const anul = n.estado === 'anulada';
    return `<div style="display:flex;gap:8px;align-items:center;font-size:11px;padding:3px 0;flex-wrap:wrap">
      <b style="font-family:'DM Mono',monospace;${anul ? 'text-decoration:line-through;opacity:.6' : ''}">${pmEsc(n.numero)}</b>
      <span style="color:var(--cream2)">${pmFmtDateShort(n.fecha)}</span>
      <span style="flex:1;min-width:120px;${anul ? 'text-decoration:line-through;opacity:.6' : ''}">${pmEsc(n.motivo || '')}${n.nota ? ' — ' + pmEsc(n.nota) : ''}</span>
      ${anul ? '<i style="color:var(--cream2)">anulada</i>' : `<b>−${pmMoney(n.monto)}</b>`}
      <button class="btn btn-out btn-xs" title="Ver la nota de crédito en pantalla (desde ahí se imprime)" onclick="pvDocVer('com','${p.id}','${n.id}')">👁 Ver</button>
      ${anul || pagado ? '' : `<button class="btn btn-red btn-xs" title="Anular (conserva el número)" onclick="pcNcAnular('${p.id}','${n.id}')">🚫</button>`}
    </div>`;
  };
  return `<div style="margin-top:8px;padding:8px 10px;border:1px dashed var(--border);border-radius:8px">
    <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:12px">
      ${p.numFac ? `<span>🧾 Factura <b style="font-family:'DM Mono',monospace">${pmEsc(p.numFac)}</b></span><button class="btn btn-out btn-xs" title="Ver la factura en pantalla (desde ahí se imprime)" onclick="pvDocVer('com','${p.id}','fac')">👁 Ver</button>` : ''}
      <span style="flex:1"></span>
      ${p.numFac && !pagado ? `<button class="btn btn-out btn-xs" title="Corregir el monto facturado (no mueve inventario)" onclick="pcNcAbrir('${p.id}')">↩️ Nota de crédito</button>` : ''}
    </div>
    ${ncs.map(fila).join('')}
  </div>`;
}

// Cuánto se ha acreditado ya de una línea (notas vigentes).
function _pcNcAcreditado(p, key) {
  let t = 0;
  (p.ncs || []).filter(n => n.estado !== 'anulada').forEach(n => {
    (Array.isArray(n.detalle) ? n.detalle : []).forEach(d => { if (String(d.linea_id || d.lid) === String(key)) t += Number(d.monto) || 0; });
  });
  return t;
}
const _pcNcKey = l => String(l._sbId || l.lid);

async function pcNcAbrir(pedId, kind = 'com') {
  const p = _ncBuscar(kind, pedId);
  if (!p) return;
  if (typeof _pmEstaPagado === 'function' && _pmEstaPagado(p.status)) { pmToast('El pedido ya está pagado: se corrige desde «Reversar venta»', 'err', 5000); return; }
  if (!p.numFac && typeof pvEmiteFactura === 'function' && pvEmiteFactura(p.status) && typeof _emAsegurarFactura === 'function') await _emAsegurarFactura(p, kind);
  if (!p.numFac) { pmToast('Este pedido aún no tiene factura: márcalo como entregado (por pagar o en recepción) y vuelve a intentar', 'err', 6000); return; }
  if (!p._sbId || !pmDB.disponible()) { pmToast('La nota de crédito necesita conexión y el pedido sincronizado con Supabase', 'err', 5000); return; }
  await pcCargarNcs([p._sbId]);   // lo ya acreditado, al día
  _pcNcKind = kind;
  document.getElementById('nc-ped').value = pedId;
  document.getElementById('nc-tipo').value = 'financiera';
  document.getElementById('nc-titulo').textContent = (p.cliNom || p.cli || '') + ' · Factura ' + p.numFac + (p.numPed ? ' · ' + p.numPed : '');
  document.getElementById('nc-lineas').innerHTML =
    `<div style="display:flex;gap:8px;font-size:10px;text-transform:uppercase;letter-spacing:.6px;color:var(--cream2);padding-bottom:4px;border-bottom:1px solid var(--border)">
      <span style="flex:1">Producto</span><span style="width:78px;text-align:right">Facturado</span><span style="width:78px;text-align:right">Ya acreditado</span><span style="width:120px;text-align:right">Acreditar ₡</span></div>` +
    (p.lineas || []).map(l => {
      const key = _pcNcKey(l), precio = _ncPrecio(kind, l), fact = precio * (l.cant || 1), prev = _pcNcAcreditado(p, key), disp = Math.max(0, fact - prev);
      return `<div style="display:flex;gap:8px;align-items:center;font-size:12px;padding:5px 0;border-bottom:1px solid var(--border)">
        <span style="flex:1">${pmEsc(pvNombreProd(kind, l.pid))}<span style="color:var(--cream2);font-size:10px"> · ${l.cant || 1} × ${pmMoney(precio)}</span></span>
        <span style="width:78px;text-align:right;font-family:'DM Mono',monospace">${pmMoney(fact)}</span>
        <span style="width:78px;text-align:right;font-family:'DM Mono',monospace;color:var(--cream2)">${prev ? '−' + pmMoney(prev) : '—'}</span>
        <span style="width:120px;display:flex;gap:4px;justify-content:flex-end">
          <input type="number" class="nc-in" data-key="${pmEsc(key)}" data-disp="${disp}" min="0" max="${disp}" step="any" ${disp ? '' : 'disabled'} placeholder="0" oninput="pcNcResumen()" style="width:72px;padding:3px 5px;text-align:right;background:var(--bg);border:1px solid var(--border);border-radius:6px;color:var(--cream);font-size:12px">
          <button class="btn btn-out btn-xs" title="Acreditar toda la línea" ${disp ? '' : 'disabled'} onclick="pcNcTodo('${pmEsc(key)}')">todo</button>
        </span></div>`;
    }).join('');
  document.getElementById('nc-motivo').innerHTML = '<option value="">— Elige el motivo —</option>' + PC_MOTIVOS_NC.map(m => `<option value="${pmEsc(m)}">${pmEsc(m)}</option>`).join('');
  document.getElementById('nc-nota').value = '';
  _pcNcCobrado = null;
  if (typeof rcbDePedido === 'function' && typeof rcbCobrado === 'function') rcbDePedido(p._sbId).then(r => { _pcNcCobrado = rcbCobrado(r); pcNcResumen(); }).catch(() => {});
  pcNcResumen();
  mOpen('m-nc');
}

// Cambiar entre «solo monto» y «devolución» (en devolución se escriben unidades)
function pcNcTipo() {
  const p = _ncBuscar(_pcNcKind, document.getElementById('nc-ped').value);
  if (!p) return;
  const dev = document.getElementById('nc-tipo').value === 'devolucion';
  document.querySelectorAll('#nc-lineas .nc-in').forEach(i => {
    const l = (p.lineas || []).find(x => _pcNcKey(x) === i.dataset.key);
    if (!l) return;
    const uds = Math.max(0, (Number(l.cant) || 1) - _pcNcDevuelto(p, i.dataset.key));
    i.value = ''; i.dataset.uds = uds; i.step = dev ? '1' : 'any';
    i.max = dev ? uds : i.dataset.disp;
    i.placeholder = dev ? 'uds' : '0';
  });
  pcNcResumen();
}
function _pcNcDevuelto(p, key) {
  let t = 0;
  (p.ncs || []).filter(n => n.estado !== 'anulada' && n.tipo === 'devolucion').forEach(n =>
    (Array.isArray(n.detalle) ? n.detalle : []).forEach(d => { if (String(d.linea_id || d.lid) === String(key)) t += Number(d.cant_dev) || 0; }));
  return t;
}

function pcNcTodo(key) {
  const el = [...document.querySelectorAll('#nc-lineas .nc-in')].find(i => i.dataset.key === String(key));
  if (el) { el.value = document.getElementById('nc-tipo').value === 'devolucion' ? el.dataset.uds : el.dataset.disp; pcNcResumen(); }
}

// Lee lo digitado: líneas con monto, total y errores.
function _pcNcLeer(p) {
  const items = [], errores = [], kind = _pcNcKind;
  document.querySelectorAll('#nc-lineas .nc-in').forEach(i => {
    const txt = String(i.value).trim().replace(',', '.');
    if (txt === '') return;
    const m = Number(txt), disp = Number(i.dataset.disp) || 0;
    const l = (p.lineas || []).find(x => _pcNcKey(x) === i.dataset.key);
    if (!l) return;
    if (!isFinite(m) || m < 0) { errores.push('Monto inválido en ' + pvNombreProd(kind, l.pid)); return; }
    if (m === 0) return;
    if (document.getElementById('nc-tipo').value === 'devolucion') {
      const uds = Number(i.dataset.uds) || 0;
      if (!Number.isInteger(m) || m > uds) { errores.push('Devuelve entre 1 y ' + uds + ' unidades de ' + pvNombreProd(kind, l.pid)); return; }
      const monto = Math.min(disp, Math.round(m * _ncPrecio(kind, l) * 100) / 100);
      items.push({ l, monto, cant_dev: m });
      return;
    }
    if (m > disp + 0.001) { errores.push('Lo acreditado en ' + pvNombreProd(kind, l.pid) + ' supera lo disponible (' + pmMoney(disp) + ')'); return; }
    items.push({ l, monto: Math.round(m * 100) / 100 });
  });
  const total = Math.round(items.reduce((s, it) => s + it.monto, 0) * 100) / 100;
  return { items, total, errores };
}

function pcNcResumen() {
  const p = _ncBuscar(_pcNcKind, document.getElementById('nc-ped').value);
  const el = document.getElementById('nc-resumen');
  if (!p || !el) return;
  const { total, errores } = _pcNcLeer(p);
  const bruto = pmTotalBrutoDe(_pcNcKind, p), ya = pmNcMonto(p), nuevo = Math.max(0, bruto - ya - total);
  let html = `Total facturado: ${pmMoney(bruto)}${ya ? ` · Notas anteriores: −${pmMoney(ya)}` : ''}<br>Esta nota: <b>−${pmMoney(total)}</b> → Total a cobrar: <b>${pmMoney(nuevo)}</b>`;
  if (_pcNcCobrado != null && _pcNcCobrado > 0) {
    html += `<br>Abonado: ${pmMoney(_pcNcCobrado)} · Saldo por cobrar: <b>${pmMoney(Math.max(0, nuevo - _pcNcCobrado))}</b>`;
    if (_pcNcCobrado > nuevo + 0.001) html += `<div style="margin-top:6px;color:var(--amber)">⚠️ Lo abonado supera el nuevo total: quedaría saldo a favor del cliente. Revisa los recibos.</div>`;
  }
  if (errores.length) html += errores.map(e => `<div style="margin-top:4px;color:var(--red,#c0392b)">⚠️ ${pmEsc(e)}</div>`).join('');
  el.innerHTML = html;
}

async function pcNcEmitir() {
  if (_pcNcOcupado) return;
  const kind = _pcNcKind;
  const p = _ncBuscar(kind, document.getElementById('nc-ped').value);
  if (!p) return;
  if (pmEstaPagado(p.status)) { pvAvisoPagado(); return; }   // la nota de crédito de un pedido ENTREGADO por pagar sí se emite; la de uno pagado va por «Reversar venta»
  const { items, total, errores } = _pcNcLeer(p);
  if (errores.length) { pmToast(errores[0], 'err', 5000); return; }
  if (!items.length) { pmToast('Escribe cuánto acreditar en al menos una línea', 'err'); return; }
  const motivo = document.getElementById('nc-motivo').value;
  if (!motivo) { pmToast('Elige el motivo de la nota de crédito', 'err'); return; }
  const nota = document.getElementById('nc-nota').value.trim();
  const tipo = document.getElementById('nc-tipo').value;
  if (tipo === 'devolucion' && items.some(it => !it.l._sbId)) { pmToast('Recarga la app antes de devolver: falta sincronizar las líneas del pedido', 'err', 5000); return; }
  // Con abonos: primero se rebaja la deuda y solo se devuelve lo pagado de más
  const nuevoTotal = Math.max(0, pmTotalBrutoDe(kind, p) - pmNcMonto(p) - total);
  const antes = Math.max(0, pmTotalBrutoDe(kind, p) - pmNcMonto(p));
  const reembolso = Math.max(0, Math.round((Math.min(_pcNcCobrado || 0, antes) - nuevoTotal) * 100) / 100);
  if (reembolso > 0 && !await pmConfirmar('El cliente abonó más que el nuevo total. Hay que devolverle ' + pmMoney(reembolso) + ' por SINPE.\n¿Emitir la nota y registrar esa devolución?', { ok: 'Sí, emitir' })) return;
  _pcNcOcupado = true;
  try {
    const n = await _corrSiguiente('nota_credito');
    if (!n) { pmToast('Sin conexión: no se puede asignar el número de la nota de crédito. Prueba de nuevo con internet.', 'err', 6000); return; }
    const num = _corrFmt(n, 'NC-');
    const fila = {
      numero: num, fecha: pmHoy(), tipo, pedido_id: p._sbId, pedido_ref: p.numPed || null, factura: p.numFac,
      cliente_id: p.cliId ? String(p.cliId) : null, cliente_nom: p.cliNom || p.cli || null,
      monto: total, motivo, nota: nota || null,
      detalle: items.map(it => ({ cant_dev: it.cant_dev || 0, linea_id: it.l._sbId || null, lid: it.l.lid, pid: it.l.pid, nombre: pvNombreProd(kind, it.l.pid), cant: it.l.cant || 1, precio: _ncPrecio(kind, it.l), monto: it.monto }))
    };
    if (reembolso > 0) { fila.reembolso = reembolso; fila.reembolso_metodo = 'sinpe'; }
    let res;
    try { res = await pmDB.insert('nota_credito_pedido', fila); }
    catch (e) {
      pmToast(/nota_credito_pedido|PGRST205|does not exist/i.test(e.message) ? 'Falta correr sql_nota_credito_pedido.sql en Supabase' : 'No se pudo guardar la nota de crédito: ' + e.message, 'err', 7000);
      return;
    }
    const row = (Array.isArray(res) ? res[0] : res) || null;
    p.ncs = (p.ncs || []).concat(row ? [row] : []);
    if (!row) await pcCargarNcs([p._sbId]);   // el servidor no devolvió la fila: se vuelve a leer
    pvLog(kind, p, 'Nota de crédito', num + ' sobre factura ' + p.numFac + ': −₡' + total + ' · Motivo: ' + motivo + (nota ? ' — ' + nota : '') + ' · ' + items.map(it => pvNombreProd(kind, it.l.pid) + ' ₡' + it.monto).join(', '));
    try { await pmDB.update('pedidos', p._sbId, { total: _ncTotal(kind, p) }); } catch (e) { console.warn('[nc] total del pedido:', e.message); }
    pmSave('comercial'); mClose('m-nc'); _ncRepintar(kind, p);
    let saldoTxt = '';
    if (_pcNcCobrado != null && _pcNcCobrado >= _ncTotal(kind, p) - 0.001) saldoTxt = ' · El saldo quedó en ₡0: ya puedes marcar el pedido como Pagado';
    pmToast('Nota de crédito ' + num + ' emitida ✓' + saldoTxt, 'ok', 6000);
    if (typeof pvDocVer === 'function') pvDocVer(kind, p.id, row && row.id);   // primero en pantalla; imprimir es opcional
  } finally { _pcNcOcupado = false; }
}

async function pcNcAnular(pedId, ncId, kind = 'com') {
  const p = _ncBuscar(kind, pedId);
  if (p && p._sbId) await pcCargarNcs([p._sbId]);
  const n = p && (p.ncs || []).find(x => String(x.id) === String(ncId));
  if (!p || !n || n.estado === 'anulada') return;
  if (typeof _pmEstaPagado === 'function' && _pmEstaPagado(p.status)) { pmToast('El pedido ya está pagado: no se anulan sus notas de crédito desde aquí', 'err', 5000); return; }
  const motivo = await pmPedirMotivo('Anular la nota de crédito ' + n.numero, 'Monto <b>' + pmMoney(n.monto) + '</b>. No se borra: conserva su número y este motivo. El pedido vuelve a deber ese monto.');
  if (motivo === null) return;
  try {
    await pmDB.update('nota_credito_pedido', n.id, { estado: 'anulada', anulada_at: new Date().toISOString(), anulada_motivo: String(motivo).trim() });
    n.estado = 'anulada'; n.anulada_motivo = String(motivo).trim();
    pvLog(kind, p, 'Nota de crédito anulada', n.numero + ' (−₡' + n.monto + ') · ' + String(motivo).trim());
    try { await pmDB.update('pedidos', p._sbId, { total: _ncTotal(kind, p) }); } catch (e) { console.warn('[nc] total del pedido:', e.message); }
    pmSave('comercial'); _ncRepintar(kind, p);
    if (document.getElementById('pvtj')) pvTarjeta(kind, p.id);
    pmToast('Nota de crédito ' + n.numero + ' anulada (conserva su número)', 'ok');
  } catch (e) { pmToast('No se pudo anular: ' + e.message, 'err', 5000); }
}

// CSS y página (HTML) de la nota de crédito financiera: se reutilizan para imprimir una sola
// o varias juntas con las facturas (reporte «Facturas x Cliente»).
const PC_NC_CSS = `*{box-sizing:border-box;margin:0;padding:0}
    body{font-family:'Helvetica Neue',Arial,sans-serif;font-size:13px;color:#1a1a1a;background:#fff}
    .page{width:100%;max-width:720px;margin:0 auto;padding:32px 36px;position:relative}
    .header{display:flex;justify-content:space-between;align-items:flex-start;padding-bottom:16px;border-bottom:2px solid #1a1a1a;margin-bottom:24px}
    .brand{font-size:22px;font-weight:900;letter-spacing:-.5px}
    .brand-sub{font-size:10px;color:#777;margin-top:4px;text-transform:uppercase;letter-spacing:1.2px}
    .doc-label{font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:2px;color:#777;text-align:right}
    .doc-num{font-size:20px;font-weight:900;text-align:right;margin-top:4px}
    .meta{display:flex;gap:32px;margin-bottom:24px;flex-wrap:wrap}
    .meta-item label{font-size:10px;text-transform:uppercase;letter-spacing:.8px;color:#888;display:block;margin-bottom:3px}
    .meta-item .val{font-size:14px;font-weight:600}
    table{width:100%;border-collapse:collapse;margin-bottom:16px}
    thead tr{border-bottom:2px solid #1a1a1a}
    th{padding:8px 10px;text-align:left;font-size:10px;text-transform:uppercase;letter-spacing:.7px;color:#444;font-weight:700}
    th.r,td.r{text-align:right}
    td{padding:9px 10px;border-bottom:1px solid #e8e8e8;vertical-align:top}
    .sub{font-size:11px;color:#888}
    .total-row td{padding-top:12px;font-weight:700;font-size:14px;border-bottom:none;border-top:2px solid #1a1a1a}
    .nota{font-size:11px;color:#666;margin-top:12px;line-height:1.5}
    .anulada{position:absolute;top:140px;left:50%;transform:translateX(-50%) rotate(-12deg);font-size:64px;font-weight:900;color:rgba(192,57,43,.25);border:6px solid rgba(192,57,43,.25);padding:4px 24px;letter-spacing:4px}
    .footer{margin-top:28px;padding-top:14px;border-top:1px solid #ddd;font-size:10px;color:#aaa;text-align:center}`;
function pcNcPagina(p, n) {
  const mon = v => '₡' + Math.round(Number(v) || 0).toLocaleString('es-CR');
  const fecha = (() => { const d = new Date(String(n.fecha).slice(0, 10) + 'T12:00:00'); return isNaN(d) ? String(n.fecha || '') : d.toLocaleDateString('es-CR', { day: '2-digit', month: 'long', year: 'numeric' }); })();
  const det = (Array.isArray(n.detalle) ? n.detalle : []);
  const filas = det.map(d => `<tr><td>${pmEsc(d.nombre || '')}<div class="sub">${d.cant} × ${mon(d.precio)} facturado</div></td><td class="r">${mon(d.monto)}</td></tr>`).join('');
  return '<div class="page">' +
    (n.estado === 'anulada' ? '<div class="anulada">ANULADA</div>' : '') +
    '<div class="header"><div><div class="brand">PanMaestro</div><div class="brand-sub">Panadería artesanal</div></div>' +
    '<div><div class="doc-label">Nota de crédito</div><div class="doc-num">#' + pmEsc(n.numero) + '</div></div></div>' +
    '<div class="meta"><div class="meta-item"><label>Cliente</label><div class="val">' + pmEsc(n.cliente_nom || p.cliNom || '') + '</div></div>' +
    '<div class="meta-item"><label>Fecha</label><div class="val">' + pmEsc(fecha) + '</div></div>' +
    '<div class="meta-item"><label>Factura</label><div class="val">' + pmEsc(n.factura || p.numFac || '—') + '</div></div>' +
    '<div class="meta-item"><label>Pedido</label><div class="val">' + pmEsc(n.pedido_ref || p.numPed || '—') + '</div></div></div>' +
    '<table><thead><tr><th>Detalle</th><th class="r">Monto acreditado</th></tr></thead><tbody>' + filas +
    '<tr class="total-row"><td>Total acreditado</td><td class="r">' + mon(n.monto) + '</td></tr></tbody></table>' +
    '<div class="nota"><b>Motivo:</b> ' + pmEsc(n.motivo || '') + (n.nota ? ' — ' + pmEsc(n.nota) : '') + '<br>' +
    'Nota de crédito financiera: corrige el monto de la factura ' + pmEsc(n.factura || '') + '. No implica devolución de mercadería.' +
    (n.estado === 'anulada' ? '<br><b>Anulada:</b> ' + pmEsc(n.anulada_motivo || '') : '') + '</div>' +
    '<div class="footer">PanMaestro · Nota de crédito #' + pmEsc(n.numero) + '</div></div>';
}

function pcNcImprimir(pedId, ncId) {
  const p = G.pedidosCom.find(x => String(x.id) === String(pedId));
  const n = p && (p.ncs || []).find(x => String(x.id) === String(ncId));
  if (!n) return;
  const win = window.open('', '_blank');
  if (!win) { pmToast('El navegador bloqueó la ventana de impresión: permite ventanas emergentes', 'err', 5000); return; }
  win.document.write('<!DOCTYPE html><html><head><meta charset="UTF-8"><title>Nota de crédito ' + pmEsc(n.numero) + '</title><style>' + PC_NC_CSS + '</style></head><body>' +
    pcNcPagina(p, n) +
    '<script>window.onload=function(){window.print();}<\/script></body></html>');
  win.document.close();
}

// ── Ajustar una línea (precio y/o cantidad) con motivo obligatorio ──
// Para rebajas acordadas con el cliente (producto dañado, descuento, error de
// precio...) mientras el pedido NO esté pagado. Acepta precio 0 (regalía o
// producto dañado que no se cobra). Queda en el historial 📜 con el motivo.
// Un pedido pagado no se toca: se corrige con nota de crédito.
const PC_MOTIVOS_AJUSTE = ['Producto dañado', 'Descuento acordado', 'Error de precio', 'Error de cantidad', 'Cortesía / regalía', 'Otro'];
let _pcAjCobrado = null;   // lo abonado al pedido (recibos vigentes), si se pudo leer

function _pcAjCtx() {
  const p = G.pedidosCom.find(x => String(x.id) === String(document.getElementById('la-ped').value));
  const l = p && p.lineas.find(x => String(x.lid) === String(document.getElementById('la-lid').value));
  return { p, l };
}

function pcAjustarLinea(pedId, lid) {
  const p = G.pedidosCom.find(x => String(x.id) === String(pedId));
  if (!p || pvPagadoNoEdita(p)) return;
  const l = p.lineas.find(x => String(x.lid) === String(lid));
  if (!l) return;
  document.getElementById('la-ped').value = pedId;
  document.getElementById('la-lid').value = lid;
  document.getElementById('la-titulo').textContent = pvNombreProd('com', l.pid) + ' · ' + (p.cliNom || '');
  document.getElementById('la-cant').value = l.cant || 1;
  document.getElementById('la-precio').value = l.precio != null ? l.precio : 0;
  document.getElementById('la-motivo').innerHTML = '<option value="">— Elige el motivo —</option>' +
    PC_MOTIVOS_AJUSTE.map(m => `<option value="${pmEsc(m)}">${pmEsc(m)}</option>`).join('');
  document.getElementById('la-nota').value = '';
  _pcAjCobrado = null;
  if (p._sbId && typeof rcbDePedido === 'function' && typeof rcbCobrado === 'function') {
    rcbDePedido(p._sbId).then(r => { _pcAjCobrado = rcbCobrado(r); pcAjusteResumen(); }).catch(() => {});
  }
  pcAjusteResumen();
  mOpen('m-la');
}

// Vista previa en vivo: cuánto cambia la línea, el total y el saldo, con avisos.
function pcAjusteResumen() {
  const { p, l } = _pcAjCtx();
  const el = document.getElementById('la-resumen');
  if (!p || !l || !el) return;
  const cant = Number(document.getElementById('la-cant').value);
  const txt = String(document.getElementById('la-precio').value).trim().replace(',', '.');
  const precio = Number(txt);
  if (!(Number.isInteger(cant) && cant >= 1) || txt === '' || !isFinite(precio) || precio < 0) {
    el.innerHTML = '<span style="color:var(--cream2)">Escribe una cantidad entera de 1 o más y un precio de 0 o más.</span>';
    return;
  }
  const antes = (l.precio || 0) * (l.cant || 1);
  const totAntes = pmTotalCom(p);
  const totNuevo = pmTotalCom({ ...p, lineas: p.lineas.map(x => x === l ? { ...x, cant, precio } : x) });
  let html = `Línea: ${pmMoney(antes)} → <b>${pmMoney(precio * cant)}</b><br>Total del pedido: ${pmMoney(totAntes)} → <b>${pmMoney(totNuevo)}</b>`;
  const avisos = [];
  if (_pcAjCobrado != null && _pcAjCobrado > 0) {
    html += `<br>Abonado: ${pmMoney(_pcAjCobrado)} · Saldo por cobrar: <b>${pmMoney(Math.max(0, totNuevo - _pcAjCobrado))}</b>`;
    if (_pcAjCobrado > totNuevo) avisos.push('Lo abonado supera el nuevo total: quedaría saldo a favor del cliente. Revisa los recibos antes de cerrar el pedido.');
  }
  if (cant < (l.cant || 1)) avisos.push('Bajar la cantidad de producto ya entregado devuelve esas unidades a la bodega de productos terminados. Si el producto salió y se dañó, deja la cantidad y rebaja el precio.');
  if (p.numFac && precio !== (l.precio || 0)) avisos.push(`El pedido ya tiene factura ${p.numFac}: el precio no se cambia aquí. Usa «↩️ Nota de crédito» en la tarjeta del pedido.`);
  el.innerHTML = html + avisos.map(a => `<div style="margin-top:6px;color:var(--amber)">⚠️ ${pmEsc(a)}</div>`).join('');
}

function pcAjusteGuardar() {
  const { p, l } = _pcAjCtx();
  if (!p || !l) return;
  if (pvPagadoNoEdita(p)) return;
  const pedId = p.id;
  const cant = pvCantValida(document.getElementById('la-cant').value);
  if (cant === null) return;
  const txt = String(document.getElementById('la-precio').value).trim().replace(',', '.');
  const precio = Number(txt);
  if (txt === '' || !isFinite(precio) || precio < 0) { pmToast('Escribe un precio de 0 o más', 'err'); return; }
  const motivo = document.getElementById('la-motivo').value;
  if (!motivo) { pmToast('Elige el motivo del ajuste', 'err'); return; }
  const nota = document.getElementById('la-nota').value.trim();
  const cantAnt = l.cant || 1, precioAnt = l.precio || 0;
  if (cant === cantAnt && precio === precioAnt) { pmToast('No hay cambios que guardar'); return; }
  if (p.numFac && precio !== precioAnt) {
    pmToast(`El pedido ya tiene factura ${p.numFac}: el precio no se cambia aquí. Usa «↩️ Nota de crédito» en la tarjeta del pedido.`, 'err', 6000); return;
  }
  const cambios = [];
  if (cant !== cantAnt) cambios.push('cantidad ' + cantAnt + ' → ' + cant);
  if (precio !== precioAnt) cambios.push('precio ₡' + precioAnt + ' → ₡' + precio);
  pvLog('com', p, 'Línea ajustada', pvNombreProd('com', l.pid) + ': ' + cambios.join(', ') + ' · Motivo: ' + motivo + (nota ? ' — ' + nota : ''));
  l.cant = cant; l.precio = precio;
  pmSave('comercial'); mClose('m-la'); pcRender();
  setTimeout(()=>{ const b=document.getElementById('pb-sb-'+pedId); if(b) b.classList.add('open'); },20);
  pmToast('Línea ajustada ✓');

  if (!pmDB.disponible()) return;
  const previas = _sbPedComLineasPendientes.slice();
  const escritura = (async () => {
    await Promise.allSettled(previas);
    if (!p._sbId && typeof p._sbCreatePromise?.then === 'function') await p._sbCreatePromise.catch(()=>{});
    if (!p._sbId || !l._sbId) return; // nunca llegó a Supabase: lo cubre el insert, que lee l.cant y l.precio al escribir
    await pmDB.update('pedido_lineas', l._sbId, { cantidad: l.cant, precio_applied: l.precio });
    await pmDB.update('pedidos', p._sbId, { total: pmTotalCom(p) });
  })().catch(e => {
    console.warn('[pmDB] pcAjusteGuardar error:', e.message);
    pmToast('⚠️ Ajuste guardado solo local — no se actualizó en Supabase: ' + e.message, 'err', 7000);
  });
  _sbPedComLineasPendientes.push(escritura);
  escritura.finally(() => { _sbPedComLineasPendientes = _sbPedComLineasPendientes.filter(x => x !== escritura); });
}

function pcDelLinea(pedId, lid) {
  const p = G.pedidosCom.find(x => String(x.id) === String(pedId));
  if (!p) return;
  if (pvPagadoNoEdita(p)) return;
  const l = p.lineas.find(x => String(x.lid) === String(lid));
  if (l) pvLog('com', p, 'Línea quitada', pvNombreProd('com', l.pid) + ' ×' + l.cant);
  p.lineas = p.lineas.filter(x => String(x.lid) !== String(lid));
  pmSave('comercial'); pcRender();
  setTimeout(()=>{ const b=document.getElementById('pb-sb-'+pedId); if(b) b.classList.add('open'); },20);

  if (!pmDB.disponible() || !l) return;
  const escritura = (async () => {
    if (!l._sbId && p._sbCreatePromise) await p._sbCreatePromise.catch(()=>{});
    if (!l._sbId) return; // nunca llegó a existir en Supabase
    await pmDB.hardDelete('pedido_lineas', l._sbId);
    if (p._sbId) await pmDB.update('pedidos', p._sbId, { total: pmTotalCom(p) });
  })().catch(e => {
    console.warn('[pmDB] pcDelLinea error:', e.message);
    pmToast('⚠️ Línea borrada solo local — no se borró en Supabase: ' + e.message, 'err');
  });
  _sbPedComLineasPendientes.push(escritura);
  escritura.finally(() => { _sbPedComLineasPendientes = _sbPedComLineasPendientes.filter(x => x !== escritura); });
}

// ── Eliminar pedido completo (local-first) ──
// Ya no se borra: «eliminar» pasa a ANULAR (queda el número, el motivo y la fecha).
function pcDel(pedId) { return pvAnular('com', pedId); }
