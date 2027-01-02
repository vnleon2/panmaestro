// Este archivo conserva el módulo de CLIENTES Y PRECIOS ESPECIALES.
// (El «Plan Libre» se quitó: lo cubre el plan semanal; sus registros viejos siguen en plan_produccion tipo 'libre'.)

// ─── SESIÓN 10 — CLIENTES Y PRECIOS ESPECIALES ──────────────────────────────
// Fuente primaria: Supabase (tablas clientes + precios_cliente)
// Los clientes NO viven en localStorage G — solo en Supabase

let _sbCliCache = null;

// ── Cargar clientes desde Supabase ──
// Punto 7 del plan de auditoría: antes esto vivía SOLO en memoria — si no
// había conexión (incluso al recargar la página), el selector de cliente
// quedaba vacío sin remedio. Ahora se persiste en G.clientesCache
// (localStorage) y se usa como respaldo offline.
async function _sbCliCargar() {
  if (!pmDB.disponible()) {
    _sbCliCache = G.clientesCache || [];
    return _sbCliCache;
  }
  try {
    const rows = await pmDB.clientes.listar();
    _sbCliCache = rows || [];
    G.clientesCache = _sbCliCache;
    pmSave('clientes');
    // Refrescar precios especiales en segundo plano — no bloquea el
    // selector de clientes, que ya puede mostrarse con lo de arriba.
    _sbPreciosClienteCargar().catch(()=>{});
    return _sbCliCache;
  } catch(e) {
    console.warn('[pmDB] cliCargar:', e.message);
    _sbCliCache = G.clientesCache || [];
    return _sbCliCache;
  }
}

// ── Cargar TODOS los precios especiales (punto 7) ──────────────────────
// Antes se pedían uno por uno por cliente (pmDB.get('precios_cliente',
// {cliente_id})) justo al abrir un pedido comercial — si no había señal
// en ESE momento, no se veía ningún precio especial. Ahora se trae todo
// de una vez cuando hay conexión y se guarda en G.preciosClienteCache
// para usar offline después.
let _sbPreciosClienteCache = null;
async function _sbPreciosClienteCargar() {
  if (!pmDB.disponible()) {
    _sbPreciosClienteCache = G.preciosClienteCache || [];
    return _sbPreciosClienteCache;
  }
  try {
    const rows = await pmDB.clientes.listarTodosPrecios();
    _sbPreciosClienteCache = rows || [];
    G.preciosClienteCache = _sbPreciosClienteCache;
    pmSave('clientes');
    return _sbPreciosClienteCache;
  } catch(e) {
    console.warn('[pmDB] preciosClienteCargar:', e.message);
    _sbPreciosClienteCache = G.preciosClienteCache || [];
    return _sbPreciosClienteCache;
  }
}

// Buscar el precio especial de un cliente para un producto en la caché
// local — funciona offline. Devuelve la fila de precios_cliente o null.
function _precioClienteLocal(clienteId, productoId) {
  const rows = _sbPreciosClienteCache || G.preciosClienteCache || [];
  return rows.find(r => r.cliente_id === clienteId && r.producto_id === productoId) || null;
}

// ── Generar próximo código ──
async function _cliNextCodigo() {
  const clientes = _sbCliCache || await _sbCliCargar();
  const nums = clientes
    .map(c => c.codigo || '')
    .filter(c => /^CLI-\d+$/.test(c))
    .map(c => parseInt(c.replace('CLI-', '')));
  const max = nums.length ? Math.max(...nums) : 0;
  return 'CLI-' + String(max + 1).padStart(4, '0');
}

// ── Mostrar/ocultar campo días crédito ──
function cliCondPagoChange() {
  const val = document.getElementById('cli-condpago').value;
  document.getElementById('cli-dias-col').style.display = val === 'credito' ? 'block' : 'none';
}

// ── Abrir formulario nuevo cliente ──
async function cliNuevo() {
  document.getElementById('cli-edit-id').value  = '';
  document.getElementById('cli-nom').value      = '';
  document.getElementById('cli-tipo').value     = 'regular';
  document.getElementById('cli-tel').value      = '';
  document.getElementById('cli-condpago').value = 'contado';
  document.getElementById('cli-dias').value     = '7';
  document.getElementById('cli-dias-col').style.display = 'none';
  document.getElementById('cli-form-title').textContent = 'Nuevo cliente';
  document.getElementById('cli-email').value    = '';
  document.getElementById('cli-dir-fact').value = '';
  document.getElementById('cli-dir-env').value  = '';
  _cliZonas('');
  const next = await _cliNextCodigo();
  document.getElementById('cli-cod').value = next;
  const fc = document.getElementById('cli-form-card');
  fc.style.display = 'block';
  fc.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  document.getElementById('cli-nom').focus();
}

// Lista de zonas del formulario. Si no cargan, el selector queda deshabilitado y no se toca la zona guardada.
async function _cliZonas(sel) {
  const s = document.getElementById('cli-zona'); if (!s) return;
  s.disabled = true; s.innerHTML = '<option value="">Cargando…</option>';
  try {
    const zs = (await pmDB.get('zonas_ruta', {}, '*&order=codigo.asc')) || [];
    s.innerHTML = '<option value="">Sin zona</option>' + zs.filter(z => z.activo || z.id === sel).map(z => `<option value="${z.id}">${pmEsc(z.codigo + ' · ' + z.nombre)}</option>`).join('');
    s.value = sel || ''; s.disabled = false;
  } catch (e) { s.innerHTML = '<option value="">No se pudieron cargar las zonas</option>'; }
}

// ── Render lista de clientes ──
async function cliRender() {
  const el = document.getElementById('cli-list');
  if (!el) return;
  el.innerHTML = '<div class="ph" style="padding:10px 0"><span class="ph-icon" style="font-size:20px">⏳</span>Cargando...</div>';
  const clientes = await _sbCliCargar();
  const q = (document.getElementById('cli-search')?.value || '').toLowerCase();
  const lista = clientes
    .filter(c => !q || c.nombre.toLowerCase().includes(q))
    .sort((a, b) => (a.codigo||'').localeCompare(b.codigo||''));
  const countEl = document.getElementById('cli-count');
  if (countEl) countEl.textContent = 'Clientes (' + lista.length + ')';
  if (!lista.length) {
    el.innerHTML = q
      ? '<div class="ph"><span class="ph-icon">🔍</span>Sin resultados para esa búsqueda</div>'
      : '<div class="ph"><span class="ph-icon">👥</span>Sin clientes — presioná "+ Nuevo cliente"</div>';
    return;
  }
  const tipoBadge = t => {
    const map = {
      comercial: ['var(--gold)',  'rgba(200,146,42,.15)', 'rgba(200,146,42,.3)',  'Comercial'],
      mayorista: ['var(--blue)',  'rgba(74,128,192,.12)', 'rgba(74,128,192,.3)',  'Mayorista'],
      minorista: ['var(--cream2)','rgba(100,100,100,.1)', 'rgba(100,100,100,.2)', 'Minorista'],
      regular:   ['var(--cream2)','rgba(74,128,192,.08)', 'rgba(74,128,192,.2)',  'Regular'],
    };
    const [color, bg, border, label] = map[t] || map.regular;
    return '<span style="font-size:10px;font-weight:600;color:'+color+';background:'+bg+';border:1px solid '+border+';border-radius:10px;padding:1px 8px">'+label+'</span>';
  };
  const condBadge = c => {
    if (!c.condicion_pago || c.condicion_pago === 'contado')
      return '<span style="font-size:10px;color:var(--green)">💵 Contado</span>';
    const dias = c.dias_credito || 7;
    return '<span style="font-size:10px;color:var(--blue)">📅 Crédito ' + dias + 'd</span>';
  };
  el.innerHTML = lista.map(c => {
    const nomEsc = pmEsc(c.nombre.replace(/'/g, "\\'"));
    return '<div class="item-row" style="align-items:center;gap:8px">' +
      '<div style="flex:1;min-width:0">' +
        '<div class="item-name" style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">' +
          '<span style="font-family:\'DM Mono\',monospace;font-size:10px;color:var(--cream2);background:rgba(46,107,69,.08);border:1px solid var(--border);border-radius:6px;padding:1px 7px">' + pmEsc(c.codigo||'') + '</span>' +
          '<span style="font-weight:600">' + pmEsc(c.nombre) + '</span>' +
          tipoBadge(c.tipo||'regular') +
        '</div>' +
        '<div style="font-size:11px;color:var(--cream2);margin-top:3px;display:flex;gap:10px;flex-wrap:wrap">' +
          (c.telefono ? '<span>📞 ' + pmEsc(c.telefono) + '</span>' : '') +
          (c.email ? '<span>✉️ ' + pmEsc(c.email) + '</span>' : '') +
          condBadge(c) +
          (c.direccion_facturacion ? '<span style="font-size:10px">📍 ' + pmEsc(c.direccion_facturacion) + '</span>' : '') +
        '</div>' +
      '</div>' +
      '<div style="display:flex;gap:5px;flex-shrink:0">' +
        '<button class="btn btn-out btn-sm" onclick="cliEditar(\''+c.id+'\')">✎</button>' +
        '<button class="btn btn-out btn-sm" onclick="cliPreciosVer(\''+c.id+'\',\''+nomEsc+'\')">💲</button>' +
        '<button class="btn btn-red btn-xs" onclick="cliDel(\''+c.id+'\')">✕</button>' +
      '</div>' +
    '</div>';
  }).join('');
}

// ── Guardar cliente (nuevo o edición) ──
async function cliSave() {
  if (!pmDB.disponible()) { pmToast('Sin conexión Supabase', 'err'); return; }
  const editId = document.getElementById('cli-edit-id').value;
  const cod    = document.getElementById('cli-cod').value.trim().toUpperCase();
  const nom    = document.getElementById('cli-nom').value.trim();
  const tipo   = document.getElementById('cli-tipo').value;
  const tel    = document.getElementById('cli-tel').value.trim();
  const cond   = document.getElementById('cli-condpago').value;
  const dias   = cond === 'credito' ? (parseInt(document.getElementById('cli-dias').value) || 7) : null;
  const email  = document.getElementById('cli-email').value.trim() || null;
  const dirFact = document.getElementById('cli-dir-fact').value.trim() || null;
  const dirEnv  = document.getElementById('cli-dir-env').value.trim() || null;
  if (!nom) { pmToast('Completá el nombre', 'err'); return; }
  if (!cod) { pmToast('El código es requerido', 'err'); return; }
  const clientes = _sbCliCache || await _sbCliCargar();
  const dup = clientes.find(c => c.codigo === cod && c.id !== editId);
  if (dup) { pmToast('Código ' + cod + ' ya existe — ' + dup.nombre, 'err'); return; }
  const datos = { codigo: cod, nombre: nom, tipo, telefono: tel || null, condicion_pago: cond, dias_credito: dias, email, direccion_facturacion: dirFact, direccion_envio: dirEnv };
  const zonaSel = document.getElementById('cli-zona');
  if (zonaSel && !zonaSel.disabled) datos.zona_ruta_id = zonaSel.value || null;
  try {
    if (editId) {
      // Punto 5 del plan de auditoría — optimistic locking: verificamos
      // que nadie más haya cambiado este cliente mientras lo editábamos.
      if (window._cliEditUpdatedAt) {
        try {
          const actual = await pmDB.clientes.obtener(editId);
          if (actual && actual.updated_at && actual.updated_at !== window._cliEditUpdatedAt) {
            pmMostrarConflicto(
              `El cliente "${actual.nombre || nom}" fue modificado en otro dispositivo o pestaña mientras lo editabas.`,
              () => { cliEditar(editId); }, // Recargar — descarta lo que escribiste acá
              () => {
                window._cliEditUpdatedAt = actual.updated_at;
                cliSave();
              }
            );
            return; // pausar acá — no seguir guardando hasta que Victor elija
          }
        } catch (e) {
          console.warn('[pmDB] cliSave — verificación de conflicto falló, se guarda igual:', e.message);
        }
      }
      await pmDB.clientes.editar(editId, datos);
      pmToast('Cliente actualizado ✓', 'ok');
    } else {
      const rows = await pmDB.clientes.crear({ ...datos, activo: true });
      pmToast('Cliente agregado ✓', 'ok');
      // Si hay un pedido de pan esperando vinculación, vincular automáticamente
      if (window._ppVincularPedId && rows?.[0]) {
        const pedId = window._ppVincularPedId;
        const p     = G.pedidosPan.find(x => x.id === pedId);
        if (p) {
          p.cliId  = rows[0].id;
          p.cliCod = cod;
          p.cliNom = nom;
          pmSave('pedidos');
          pmToast(`Vinculado con pedido de ${p.cli} ✓`, 'ok');
          // FIX: mismo bug que ppConfirmarVinculo — antes esto tampoco
          // se sincronizaba a Supabase.
          if (pmDB.disponible() && (p._sbId || p._sbCreatePromise)) {
            (async () => {
              try {
                if (!p._sbId && p._sbCreatePromise) await p._sbCreatePromise.catch(()=>{});
                if (!p._sbId) throw new Error('el pedido todavía no se creó en Supabase');
                await pmDB.pedidos.editar(p._sbId, { cliente_id: rows[0].id });
              } catch(e) {
                console.warn('[pmDB] ppVincular (nuevo cliente) error:', e.message);
                pmToast('⚠️ Vínculo guardado solo local — no se sincronizó a Supabase: ' + e.message, 'err');
              }
            })();
          }
        }
        window._ppVincularPedId = null;
      }
      if (window._pgVincularPedId && rows?.[0]) {
        const pedId = window._pgVincularPedId;
        const p     = G.pedidosGalletas.find(x => x.id === pedId);
        if (p) {
          p.cliId  = rows[0].id;
          p.cliCod = cod;
          p.cliNom = nom;
          pmSave('pedidos');
          pmToast(`Vinculado con pedido de ${p.cli} ✓`, 'ok');
          // FIX: mismo bug — antes tampoco se sincronizaba a Supabase.
          if (pmDB.disponible() && (p._sbId || p._sbCreatePromise)) {
            (async () => {
              try {
                if (!p._sbId && p._sbCreatePromise) await p._sbCreatePromise.catch(()=>{});
                if (!p._sbId) throw new Error('el pedido todavía no se creó en Supabase');
                await pmDB.pedidos.editar(p._sbId, { cliente_id: rows[0].id });
              } catch(e) {
                console.warn('[pmDB] pgVincular (nuevo cliente) error:', e.message);
                pmToast('⚠️ Vínculo guardado solo local — no se sincronizó a Supabase: ' + e.message, 'err');
              }
            })();
          }
        }
        window._pgVincularPedId = null;
      }
    }
    cliCancelarEdicion();
    _sbCliCache = null;
    cliRender();
  } catch(e) {
    pmToast('Error al guardar cliente', 'err');
    console.error('[pmDB] cliSave:', e);
  }
}

// ── Editar cliente existente ──
function cliEditar(id) {
  const c = (_sbCliCache || []).find(x => x.id === id);
  if (!c) return;
  // Punto 5 del plan de auditoría — optimistic locking: guardamos con qué
  // updated_at se abrió este formulario, para detectar en cliSave() si
  // otro dispositivo/pestaña cambió el cliente mientras lo editábamos.
  window._cliEditUpdatedAt = c.updated_at || null;
  document.getElementById('cli-edit-id').value   = id;
  document.getElementById('cli-cod').value        = c.codigo || '';
  document.getElementById('cli-nom').value        = c.nombre;
  document.getElementById('cli-tipo').value       = c.tipo || 'regular';
  document.getElementById('cli-tel').value        = c.telefono || '';
  document.getElementById('cli-condpago').value   = c.condicion_pago || 'contado';
  document.getElementById('cli-dias').value       = c.dias_credito || 7;
  document.getElementById('cli-dias-col').style.display = (c.condicion_pago === 'credito') ? 'block' : 'none';
  document.getElementById('cli-email').value      = c.email || '';
  document.getElementById('cli-dir-fact').value   = c.direccion_facturacion || '';
  document.getElementById('cli-dir-env').value    = c.direccion_envio || '';
  _cliZonas(c.zona_ruta_id);
  document.getElementById('cli-form-title').textContent = 'Editar — ' + c.nombre;
  const fc = document.getElementById('cli-form-card');
  fc.style.display = 'block';
  fc.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

// ── Cancelar / cerrar formulario ──
function cliCancelarEdicion() {
  document.getElementById('cli-form-card').style.display = 'none';
  document.getElementById('cli-edit-id').value = '';
}

// ── Eliminar cliente (soft delete) ──
async function cliDel(id) {
  const c = (_sbCliCache || []).find(x => x.id === id);
  if (!confirm('¿Eliminar a ' + (c?.nombre || 'este cliente') + '?')) return;
  if (!pmDB.disponible()) { pmToast('Sin conexión Supabase', 'err'); return; }
  try {
    await pmDB.clientes.eliminar(id);
    _sbCliCache = null;
    cliRender();
    pmToast('Cliente eliminado');
  } catch(e) {
    pmToast('Error al eliminar', 'err');
  }
}

// ── Abrir modal portafolio de precios ──
async function cliPreciosVer(clienteId, clienteNom) {
  document.getElementById('cli-precios-id').value = clienteId;
  document.getElementById('cli-precios-nombre').textContent = clienteNom;
  document.getElementById('cli-precios-modal').style.display = 'block';
  cpCancelarEdicion();
  await _sbProdEnsureMap();
  const prods = pmTodosProductos();
  const sel = document.getElementById('cp-prod');
  sel.innerHTML = '<option value="">— seleccionar producto —</option>' +
    pmOrdenar(prods,'nombre').map(p => '<option value="' + p.id + '">' + p.nombre + (p.precio ? ' · ₡'+p.precio : '') + '</option>').join('');
  document.getElementById('cp-precio').value = '';
  document.getElementById('cp-desc').value   = '0';
  await cpListarPrecios(clienteId);
}

function cliPreciosCerrar() {
  document.getElementById('cli-precios-modal').style.display = 'none';
}

// ── Listar portafolio ──
let _cpRows = [];   // precios del cliente abierto, para precargar la ficha
async function cpListarPrecios(clienteId) {
  const el = document.getElementById('cli-precios-list');
  _cpRows = [];
  el.innerHTML = '<div class="ph" style="padding:8px 0"><span class="ph-icon" style="font-size:18px">⏳</span></div>';
  if (!pmDB.disponible()) { el.innerHTML = '<div class="ph"><span class="ph-icon">⚠️</span>Sin conexión Supabase</div>'; return; }
  try {
    const rows = await pmDB.get('precios_cliente', { cliente_id: clienteId, activo: true });
    if (!rows || !rows.length) {
      el.innerHTML = '<div class="ph" style="padding:10px 0"><span class="ph-icon">💲</span>Sin productos en el portafolio</div>';
      return;
    }
    const escalaColor = { comercial:'var(--gold)', mayorista:'var(--blue)', minorista:'var(--cream2)', vip:'var(--green)' };
    // Un producto creado después de la primera carga del mapa no está en el
    // inverso uuid→código: sin refrescar, la línea salía con el UUID como nombre.
    if (rows.some(r => !_sbProdMapInv?.[r.producto_id])) await _sbProdEnsureMap(true);
    const prods = pmTodosProductos();
    _cpRows = rows;
    el.innerHTML =
      '<div style="font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:.6px;color:var(--cream2);margin-bottom:8px">Portafolio (' + rows.length + ' producto' + (rows.length!==1?'s':'') + ')</div>' +
      rows.map(r => {
        const codigo = _sbProdMapInv?.[r.producto_id] || '';
        const prod   = prods.find(p => p.id === codigo) || { nombre: r.producto_id, precio: 0 };
        const esc    = r.escala || '';
        const escLabel = esc.charAt(0).toUpperCase() + esc.slice(1);
        return '<div style="background:var(--sf);border-radius:10px;padding:12px;margin-bottom:8px;border:1px solid var(--border)">' +
          '<div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:8px">' +
            '<div>' +
              '<div style="font-weight:600;font-size:13px">' + prod.nombre + '</div>' +
              '<span style="font-size:10px;font-weight:700;color:'+(escalaColor[esc]||'var(--cream2)')+';background:rgba(46,107,69,.08);border-radius:10px;padding:1px 8px;border:1px solid var(--border)">' + escLabel + '</span>' +
            '</div>' +
            '<div style="display:flex;gap:5px">' +
              '<button class="btn btn-gold btn-xs" onclick="cpEditar(\''+r.id+'\')">✎ Editar</button>' +
              '<button class="btn btn-red btn-xs" onclick="cpEliminar(\''+r.id+'\',\''+clienteId+'\')">✕</button>' +
            '</div>' +
          '</div>' +
          '<div style="display:flex;gap:16px;font-family:\'DM Mono\',monospace;font-size:12px">' +
            '<span>Precio full: <b style="color:var(--cream2)">₡'+(r.precio_full != null ? Number(r.precio_full) : (prod.precio||0))+'</b></span>' +
            (r.precio_especial ? '<span>Precio especial: <b style="color:var(--gold)">₡'+r.precio_especial+'</b></span>' : '') +
            (r.descuento_pct   ? '<span>Descuento: <b style="color:var(--red)">'+r.descuento_pct+'%</b></span>' : '') +
            (r.fecha_hasta     ? '<span>Vence: <b>'+String(r.fecha_hasta).slice(0,10).split('-').reverse().join('/')+'</b></span>' : '') +
          '</div>' +
        '</div>';
      }).join('');
  } catch(e) {
    el.innerHTML = '<div class="ph"><span class="ph-icon">⚠️</span>Error: ' + e.message + '</div>';
  }
}

// ── Guardar precio (nuevo o edición) ──
async function cpGuardar() {
  const clienteId    = document.getElementById('cli-precios-id').value;
  const editPrecioId = document.getElementById('cp-edit-id').value;
  const prodLocalId  = document.getElementById('cp-prod').value;
  const escala       = document.getElementById('cp-escala').value;
  const precio       = parseFloat(document.getElementById('cp-precio').value) || null;
  const descPct      = parseFloat(document.getElementById('cp-desc').value) || 0;
  if (!prodLocalId) { pmToast('Seleccioná un producto', 'err'); return; }
  if (!precio && !descPct) { pmToast('Ingresá precio o descuento', 'err'); return; }
  await _sbProdEnsureMap();
  const productoSbId = _sbProdMap?.[prodLocalId];
  if (!productoSbId) { pmToast('Producto sin UUID en Supabase', 'err'); return; }
  try {
    if (editPrecioId) {
      await pmDB.update('precios_cliente', editPrecioId, { escala, precio_especial: precio, descuento_pct: descPct });
      pmToast('Precio actualizado ✓', 'ok');
    } else {
      const exist = await pmDB.get('precios_cliente', { cliente_id: clienteId, producto_id: productoSbId, escala });
      if (exist && exist.length > 0) {
        await pmDB.update('precios_cliente', exist[0].id, { precio_especial: precio, descuento_pct: descPct, activo: true });
        pmToast('Precio actualizado ✓', 'ok');
      } else {
        await pmDB.insert('precios_cliente', { cliente_id: clienteId, producto_id: productoSbId, escala, precio_especial: precio, descuento_pct: descPct, activo: true });
        pmToast('Producto agregado al portafolio ✓', 'ok');
      }
    }
    cpCancelarEdicion();
    await cpListarPrecios(clienteId);
  } catch(e) {
    pmToast('Error al guardar precio: ' + e.message, 'err');
    console.error('[pmDB] cpGuardar:', e);
  }
}

// ── Editar precio existente: la ficha se abre con lo que ya tiene ──
function cpCargarFicha(r) {
  document.getElementById('cp-edit-id').value          = r.id;
  document.getElementById('cp-form-title').textContent = 'Editar precio';
  document.getElementById('cp-save-btn').textContent   = '💾 Guardar';
  document.getElementById('cp-cancel-btn').style.display = 'inline-block';
  document.getElementById('cp-prod').value   = _sbProdMapInv?.[r.producto_id] || '';
  document.getElementById('cp-escala').value = r.escala || 'comercial';
  document.getElementById('cp-precio').value = r.precio_especial != null ? Number(r.precio_especial) : '';
  document.getElementById('cp-desc').value   = Number(r.descuento_pct) || 0;
}

function cpEditar(precioId) {
  const r = _cpRows.find(x => String(x.id) === String(precioId));
  if (!r) return;
  cpCargarFicha(r);
  document.getElementById('cp-form-title').scrollIntoView({ behavior:'smooth', block:'nearest' });
}

// Al escoger producto (o cambiar la escala): si el cliente ya lo tiene, se muestra para cambiarlo
function cpElegir(porEscala) {
  const prod   = document.getElementById('cp-prod').value;
  const escala = document.getElementById('cp-escala').value;
  const suyos  = _cpRows.filter(x => _sbProdMapInv?.[x.producto_id] === prod);
  const r = suyos.find(x => x.escala === escala) || (porEscala ? null : suyos[0]);
  if (r) { cpCargarFicha(r); return; }
  cpCancelarEdicion();
  document.getElementById('cp-prod').value   = prod;
  document.getElementById('cp-escala').value = escala;
}

// ── Cancelar edición de precio ──
function cpCancelarEdicion() {
  document.getElementById('cp-edit-id').value         = '';
  document.getElementById('cp-form-title').textContent = 'Agregar producto';
  document.getElementById('cp-save-btn').textContent   = '+ Agregar';
  document.getElementById('cp-cancel-btn').style.display = 'none';
  document.getElementById('cp-prod').value = '';
  document.getElementById('cp-precio').value = '';
  document.getElementById('cp-desc').value   = '0';
}

// ── Eliminar precio del portafolio ──
async function cpEliminar(precioId, clienteId) {
  if (!confirm('¿Quitar este producto del portafolio?')) return;
  try {
    await pmDB.softDelete('precios_cliente', precioId);
    pmToast('Producto eliminado del portafolio');
    await cpListarPrecios(clienteId);
  } catch(e) {
    pmToast('Error al eliminar precio', 'err');
  }
}

// ── Listado de clientes: se ve en pantalla y se imprime con el botón · código · nombre · teléfono · dirección ──
// Respeta el filtro de búsqueda de la pantalla (vacío = todos los clientes).
async function cliImprimirListado() {
  const clientes = await _sbCliCargar();
  const q = (document.getElementById('cli-search')?.value || '').toLowerCase();
  const lista = clientes
    .filter(c => !q || (c.nombre || '').toLowerCase().includes(q))
    .sort((a, b) => (a.codigo || '').localeCompare(b.codigo || ''));
  const filas = lista.map(c => `<tr><td>${pmEsc(c.codigo || '')}</td><td>${pmEsc(c.nombre || '')}</td>
    <td>${pmEsc(c.telefono || '')}</td><td>${pmEsc(c.direccion || '')}</td></tr>`).join('');
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Listado de clientes</title><style>
    @page{size:letter;margin:12mm}body{font-family:Arial,sans-serif;font-size:11px;color:#111}
    h1{font-size:15px;margin:0 0 2px}.sub{color:#555;margin-bottom:8px}
    table{width:100%;border-collapse:collapse}th,td{border-bottom:1px solid #CCC;padding:3px 5px;text-align:left}
    th{background:#EEE;font-size:10px;text-transform:uppercase}thead{display:table-header-group}tr{page-break-inside:avoid}
    </style></head><body><h1>PanMaestro · Listado de clientes</h1>
    <div class="sub">${lista.length} clientes · ${pmHoy()}</div>
    <table><thead><tr><th style="width:12%">Código</th><th style="width:32%">Nombre</th><th style="width:18%">Teléfono</th><th>Dirección</th></tr></thead>
    <tbody>${filas}</tbody></table>
    </body></html>`;
  const w = window.open('', '_blank');
  if (!w) { pmToast('El navegador bloqueó la ventana del listado', 'err'); return; }
  w.document.write(html);
  w.document.close();
  pmVistaPrevia(w);
}
