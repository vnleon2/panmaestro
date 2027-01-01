// ── ⚙️ MAESTROS ──────────────────────────────────────────
let currentTab = 'pan';
function mTab(tab, btn) {
  currentTab = tab;
  ['pan','galleta','restaurante','ing','clientes','estados','catalogo','sync','backup'].forEach(t => {
    const el = document.getElementById('mt-' + t);
    if (el) el.style.display = t === tab ? 'block' : 'none';
  });
  document.querySelectorAll('#m-pills .pill').forEach(p => p.classList.remove('on'));
  if (btn) btn.classList.add('on');
  const renders = {pan:panCargarSb, galleta:gallCargarSb, restaurante:restCargarSb, ing:ingCargarSb, clientes:() => { _sbCliCache = null; cliRender(); }, estados:estCargarSb, catalogo:catRender};
  if (renders[tab]) renders[tab]();
  if (tab === 'sync') pmSyncUIRefresh();
  if (tab === 'backup' && typeof mexRenderGrupos === 'function') mexRenderGrupos();
}

// ─── MAESTROS — PRODUCTOS TERMINADOS (pan y galleta) ────────────────────────
// Sesión 4: escribe en localStorage + Supabase simultáneamente.
// _sbProdMap: cache local { codigo → uuid } para no consultar Supabase en cada op.
// _sbProdMapInv: inverso { uuid → codigo } para lookup en lotes
let _sbProdMap = null;
let _sbProdMapInv = null;
async function _sbProdEnsureMap(forzar = false) {
  // FIX: antes, si la carga fallaba (red, error), igual se guardaba
  // `_sbProdMap = {}` — un objeto vacío es "verdadero" en JS, así que la
  // condición de arriba nunca volvía a intentar cargar el mapa el resto
  // de la sesión. Además, si un producto se creaba/sincronizaba DESPUÉS
  // de la primera carga, el mapa quedaba desactualizado sin forma de
  // refrescarlo. Ahora se puede forzar un refresco (forzar=true) y un
  // fallo real ya no se cachea como si fuera un mapa válido.
  if (_sbProdMap && !forzar) return;
  try {
    const rows = await pmDB.productos.listar();
    const map = {}, inv = {};
    (rows||[]).forEach(r => { map[r.codigo] = r.id; inv[r.id] = r.codigo; });
    _sbProdMap = map;
    _sbProdMapInv = inv;
  } catch(e) {
    console.warn('[pmDB] _sbProdEnsureMap error:', e.message);
    // No se cachea el fallo — _sbProdMap queda como estaba (null la
    // primera vez) para poder reintentar en la próxima llamada.
  }
}

// Vista previa en vivo: "Se mostrará como: Pan Piñita Anisado 280 g"
function pmPrevNombre(idNom, idPeso, idPrev) {
  const el = document.getElementById(idPrev);
  if (!el) return;
  const nom = document.getElementById(idNom)?.value || '';
  const peso = parseFloat(document.getElementById(idPeso)?.value) || 0;
  if (pmNombreTienePeso(nom)) {
    el.style.color = 'var(--red)';
    el.textContent = '⚠ El nombre no lleva el peso: escríbelo solo en Peso g';
  } else {
    el.style.color = 'var(--cream2)';
    el.textContent = 'Se mostrará como: ' + (pmNombreProd(nom, peso) || '—');
  }
}

// ── Panes por unidad de venta ───────────────────────────────
// peso_g = PESO DE VENTA (lo que se entrega por el precio). panes_por_unidad = cuántos panes trae
// (por defecto 1). Peso de cada pan = peso de venta ÷ panes por unidad (se calcula, no se guarda).
function panPPU(p) { const n = parseInt(p && p.ppu, 10); return n >= 1 ? n : 1; }
function panPesoCadaUno(peso, ppu) {
  const w = Number(peso) || 0, n = parseInt(ppu, 10) >= 1 ? parseInt(ppu, 10) : 1;
  return w > 0 ? w / n : 0;
}
function panFmtG(g) { return (Math.round(g * 10) / 10).toString().replace('.', ',') + ' g'; }
// Formulario: se escribe el peso de CADA pan y los panes por unidad; el peso de venta se calcula
// (cada pan × panes) y se pone en su campo (solo lectura). Con 1 pan por unidad, venta = cada pan.
function panPPUCalc(cadaId, ppuId, ventaId, outId) {
  const cada = parseFloat(document.getElementById(cadaId)?.value) || 0;
  const raw = document.getElementById(ppuId)?.value;
  const ppu = raw === '' || raw == null ? 1 : Number(raw);
  const venta = document.getElementById(ventaId), out = document.getElementById(outId);
  const ok = Number.isInteger(ppu) && ppu >= 1;
  const total = cada > 0 && ok ? Math.round(cada * ppu * 100) / 100 : 0;
  if (venta) { venta.value = total || ''; venta.dispatchEvent(new Event('input')); }
  if (!out) return;
  if (!(cada > 0)) { out.style.color = 'var(--red)'; out.textContent = '⚠ Falta el peso de cada pan'; return; }
  if (!ok) { out.style.color = 'var(--red)'; out.textContent = '⚠ Panes por unidad: un número entero, 1 o más'; return; }
  out.style.color = 'var(--cream2)';
  out.textContent = ppu === 1 ? 'Se vende de a 1 pan: ' + panFmtG(total) : ppu + ' × ' + panFmtG(cada) + ' = ' + panFmtG(total);
}

function panAdd() {
  const nom = document.getElementById('pan-nom').value.trim();
  const pr  = parseFloat(document.getElementById('pan-pr').value)||0;
  const peso= parseFloat(document.getElementById('pan-peso').value)||0;
  const ppuRaw = document.getElementById('pan-ppu').value;
  const ppu = ppuRaw === '' ? 1 : Number(ppuRaw);
  const rec = document.getElementById('pan-rec').value.trim();
  if (!nom) { pmToast('Ingresá el nombre','err'); return; }
  if (!(peso > 0)) { pmToast('Falta el peso de venta (g): el horno y el empaque lo necesitan','err'); return; }
  if (!Number.isInteger(ppu) || ppu < 1) { pmToast('Panes por unidad: un número entero, 1 o más','err'); return; }
  if (pmNombreTienePeso(nom)) { pmToast('El nombre no lleva el peso: escribilo solo en el campo Peso g y el sistema lo agrega al nombre', 'err'); return; }
  const existing = G.tiposPan.map(p => parseInt(p.id.replace('P',''))||0);
  const next = String(Math.max(0,...existing)+1).padStart(3,'0');
  const newId = 'P'+next;
  G.tiposPan.push(pmAplicarNombre({ id:newId, precio:pr, recetaCod: rec, ppu }, nom, peso));
  pmSave('sistema');
  document.getElementById('pan-nom').value='';
  document.getElementById('pan-pr').value='';
  document.getElementById('pan-peso').value='';
  document.getElementById('pan-cada').value='';
  document.getElementById('pan-ppu').value='1';
  panPPUCalc('pan-cada','pan-ppu','pan-peso','pan-ppu-res');
  document.getElementById('pan-rec').value='';
  panRender();
  pmToast('Tipo de pan agregado ✓');
  // Supabase — dual write
  if (pmDB.disponible()) {
    // FIX: antes un fallo acá solo dejaba un console.warn — invisible.
    // Si esto falla, el tipo de pan queda SOLO local (como pasó con
    // "Pan del Día") y cualquier pedido que lo use nunca podrá
    // sincronizar su línea a Supabase, sin ninguna pista de por qué.
    pmDB.productos.crear({ codigo:newId, nombre:nom, tipo:'pan', presentacion:'unidad', peso_g:peso||null, panes_por_unidad:ppu, precio_full:pr, receta_cod:rec||null, activo:true })
      .then(rows => { if (rows?.[0]) { if(!_sbProdMap)_sbProdMap={}; if(!_sbProdMapInv)_sbProdMapInv={}; _sbProdMap[newId]=rows[0].id; _sbProdMapInv[rows[0].id]=newId; } else {
        pmToast('⚠️ "' + nom + '" guardado solo local — revisá la sincronización con Supabase', 'err');
      } })
      .catch(e => {
        console.warn('[pmDB] panAdd sync error:', e.message);
        pmToast('⚠️ "' + nom + '" guardado solo local — no se sincronizó a Supabase: ' + e.message, 'err');
      });
  }
}

// ── Carga tipos de pan desde Supabase (fuente primaria) ──
// Códigos de productos desactivados en la nube (para no mantenerlos como «locales sin conexión»)
async function _prodInactivosCodigos() {
  try { const r = await pmDB.get('productos_terminados', { activo: false }); return new Set((r || []).map(x => x.codigo)); }
  catch (e) { return new Set(); }
}

async function panCargarSb() {
  panRender();   // pinta ya lo guardado en el aparato; la nube lo refresca después
  await presVigenteCargar();
  await _panRecEnsure();
  if (pmDB.disponible()) {
    try {
      await _sbProdEnsureMap();
      const rows = await pmDB.productos.listarPanes();
      if (rows && rows.length) {
        // Reconstruir G.tiposPan desde SB manteniendo orden y campos locales
        const sbPanes = rows.map(r => {
          const local = G.tiposPan.find(p => p.id === r.codigo);
          const peso = r.peso_g || local?.peso || 0;
          return {
            id: r.codigo,
            nombreBase: r.nombre_base ?? r.nombre,                  // lo que se guarda
            nombre: pmNombreProd(r.nombre_base ?? r.nombre, peso),  // lo que se muestra: nombre + peso
            precio: r.precio_full || r.precio || 0,
            peso,
            ppu: r.panes_por_unidad >= 1 ? r.panes_por_unidad : (local?.ppu || 1),
            recetaCod: r.receta_cod || local?.recetaCod || ''
          };
        });
        // Mantener panes locales que no estén en SB (offline)
        // Un pan desactivado en la nube no debe quedarse vivo en este aparato (aunque no esté en la lista de activos)
        const _inactP = await _prodInactivosCodigos();
        const offline = G.tiposPan.filter(p => !sbPanes.find(s => s.id === p.id) && !_inactP.has(p.id));
        offline.forEach(p => pmAplicarNombre(p, p.nombreBase ?? p.nombre));
        G.tiposPan = [...sbPanes, ...offline];
        pmSave('sistema');
      }
      await panClasesCargar(rows);
    } catch(e) { console.warn('[panCargarSb]', e.message); }
  }
  panRender();
}

// ── CLASE del tipo de pan ──────────────────────────────────
// La clase sale de lo que ya existe, sin columnas nuevas: la categoría de
// Mercadeo (Masas saladas, Galletas, Otros…, tabla producto_categoria) y la
// marca es_masa_madre de productos_terminados. Solo se LEE.
let _panClase = {};   // código de pan → { cat: 'Masas saladas' | '', mm: true/false }
async function panClasesCargar(rows) { return _claseCargar(rows, 'pan-clase'); }
async function gallClasesCargar(rows) { return _claseCargar(rows, 'gall-clase'); }
async function _claseCargar(rows, selId) {
  try {
    const [cats, rel] = await Promise.all([pmDB.get('categorias', { activo: true }), pmDB.get('producto_categoria')]);
    const catPorId = {};
    (cats || []).forEach(c => { catPorId[c.id] = c; });
    const catDeProd = {};
    (rel || []).forEach(r => { catDeProd[r.producto_id] = r.categoria_id; });
    (rows || []).forEach(r => {
      const c = catPorId[catDeProd[r.id]];
      _panClase[r.codigo] = { cat: c ? c.nombre : '', mm: !!r.es_masa_madre };
    });
    // opciones del filtro, en el orden de las categorías de Mercadeo
    const sel = document.getElementById(selId);
    if (sel) {
      const actual = sel.value;
      const ordenadas = (cats || []).slice().sort((a, b) => (a.orden || 0) - (b.orden || 0));
      sel.innerHTML = '<option value="">Todas las clases</option><option value="__mm">Masa madre</option>' +
        ordenadas.map(c => `<option value="${pmEsc(c.nombre)}">${pmEsc(c.nombre)}</option>`).join('') +
        '<option value="__sin">Sin clase</option>';
      if ([...sel.options].some(o => o.value === actual)) sel.value = actual;
    }
  } catch (e) { console.warn('[_claseCargar]', e.message); }
}

function _panClaseTexto(id) {
  const c = _panClase[id];
  if (!c) return 'Sin clase';
  return [c.cat, c.mm ? 'Masa madre' : ''].filter(Boolean).join(' · ') || 'Sin clase';
}

// ── Orden de las listas: por código o alfabético (se recuerda la elección) ──
function _ordenProdGet(sel) {
  const v = document.getElementById(sel)?.value;
  if (v) return v;
  try { return localStorage.getItem('pm_' + sel) || 'cod'; } catch (e) { return 'cod'; }
}
function _ordenProdSet(sel) {
  const v = document.getElementById(sel)?.value || 'cod';
  try { localStorage.setItem('pm_' + sel, v); } catch (e) {}
}
function _ordenProdAplicar(lista, modo) {
  return modo === 'alfa'
    ? pmOrdenar(lista, p => p.nombre)
    : lista.slice().sort((a,b) => (a.id||'').localeCompare(b.id||'', 'es', { numeric: true }));
}
function _ordenProdIniciar(sel, render) {
  const el = document.getElementById(sel);
  if (!el || el.dataset.ini) return;
  el.dataset.ini = '1';
  try { el.value = localStorage.getItem('pm_' + sel) || 'cod'; } catch (e) {}
  el.onchange = () => { _ordenProdSet(sel); render(); };
}

// Lista filtrada (búsqueda por código o nombre + categoría), con el orden elegido
function _prodListaFiltrada(todos, idBuscar, idClase, idOrden) {
  const q = (document.getElementById(idBuscar)?.value||'').toLowerCase().trim();
  const fc = document.getElementById(idClase)?.value || '';
  const lista = (todos || []).filter(p => {
    if (q && !String(p.nombre||'').toLowerCase().includes(q) && !String(p.id||'').toLowerCase().includes(q)) return false;
    if (!fc) return true;
    const c = _panClase[p.id] || { cat: '', mm: false };
    if (fc === '__mm') return c.mm;
    if (fc === '__sin') return !c.cat && !c.mm;
    return c.cat === fc;
  });
  return _ordenProdAplicar(lista, _ordenProdGet(idOrden));
}
function _panListaFiltrada() { return _prodListaFiltrada(G.tiposPan, 'pan-search', 'pan-clase', 'pan-orden'); }

// Costo de la receta vinculada → { cpg, costo, margen } (null si no hay)
function _panCostoFila(p) {
  const v = presVigente(p.id, p.precio);   // presupuesto aprobado, no se recalcula
  return { cpg: v.costo !== null && p.peso > 0 ? v.costo / p.peso : null, costo: v.costo, margen: v.margen, precio: v.precio, s: v.s };
}
// Precio a mostrar: el presupuestado; si el de lista es otro, se avisa
function _prodPrecioTxt(precio, lista) {
  return pmMoney(precio) + (Number(lista) > 0 && Math.abs(precio - lista) > 0.005 ? `<div style="font-size:10px;color:var(--red)">lista ${pmMoney(lista)}</div>` : '');
}

// ── Reporte del maestro: se ve en pantalla y se imprime con el botón (respeta búsqueda y clase) ──
function panReporte() {
  const list = _panListaFiltrada();
  if (!list.length) { pmToast('No hay tipos de pan para listar con ese filtro', 'err'); return; }
  const sel = document.getElementById('pan-clase');
  const filtro = sel && sel.value ? sel.options[sel.selectedIndex].text : 'Todas las clases';
  const filas = list.map(p => {
    const k = _panCostoFila(p);
    return `<tr><td>${pmEsc(p.id)}</td><td>${pmEsc(p.nombre)}</td><td>${pmEsc(_panClaseTexto(p.id))}</td>
      <td class="n">${p.peso ? pmEsc(p.peso) + ' g' : '—'}</td><td class="n">${pmEsc(pmMoney(k.precio))}</td>
      <td>${pmEsc(p.recetaCod || '—')}</td><td class="n">${k.costo !== null ? pmEsc(pmMoney(Math.round(k.costo))) : '—'}</td>
      <td class="n">${k.margen !== null ? k.margen.toFixed(1) + '%' : '—'}</td></tr>`;
  }).join('');
  const w = window.open('', '_blank');
  if (!w) { pmToast('El navegador bloqueó la ventana de impresión', 'err'); return; }
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Maestro de tipos de pan</title>
    <style>body{font-family:Arial,sans-serif;font-size:11px;margin:16px}h1{font-size:15px;margin:0 0 4px}
    p{margin:0 0 10px;color:#555}table{border-collapse:collapse;width:100%}
    th,td{border:1px solid #bbb;padding:3px 6px;text-align:left;vertical-align:top}th{background:#eee}
    td.n{text-align:right;white-space:nowrap}</style></head>
    <body><h1>Maestro de tipos de pan — ${pmEsc(filtro)}</h1><p>${pmEsc(pmHoy())} · ${list.length} tipos · ${pmEsc(presVigenteTxt())}</p>
    <table><thead><tr><th>Código</th><th>Nombre</th><th>Clase</th><th>Peso</th><th>Precio</th><th>Receta</th><th>Costo</th><th>Margen</th></tr></thead>
    <tbody>${filas}</tbody></table>
    </body></html>`);
  w.document.close();
  pmVistaPrevia(w);
}

// ── Programa "Nombre": mayúscula inicial en cada palabra ──
// Usa depTitulo() (depuracion.js): "pan de AJO 80G" → "Pan de Ajo 80g"
// (de/del/la/y… quedan en minúscula, medidas como 80g). Solo propone:
// el cambio ocurre únicamente en las filas que marques y confirmes.
function panNombreToggle() {
  const panel = document.getElementById('pan-nombre-panel');
  if (!panel) return;
  if (panel.style.display !== 'none') { panel.style.display = 'none'; return; }
  panel.style.display = 'block';
  panNombreRender();
}

function _panNombreSugeridos() {
  return G.tiposPan.map(p => ({ id: p.id, actual: p.nombreBase ?? p.nombre ?? '', sug: depTitulo(p.nombreBase ?? p.nombre ?? '') }))
    .filter(x => x.sug && x.sug !== x.actual)
    .sort((a,b) => a.id.localeCompare(b.id));
}

function panNombreRender() {
  const panel = document.getElementById('pan-nombre-panel');
  if (!panel) return;
  if (typeof depTitulo !== 'function') { panel.innerHTML = '<div class="card">⚠️ No se cargó depuracion.js</div>'; return; }
  const lista = _panNombreSugeridos();
  let html = `<div class="card"><div class="ctitle">Aa Nombre — ${lista.length} por corregir</div>
    <div style="font-size:12px;color:var(--cream2);line-height:1.5">Marca los que quieras cambiar y presiona Aplicar. Ojo: el bot de pedidos por WhatsApp reconoce el producto por su nombre, y los pedidos viejos conservan el nombre anterior.</div>`;
  if (!lista.length) {
    html += '<div style="margin-top:8px;font-size:13px">✅ Todos los nombres ya tienen mayúscula inicial en cada palabra.</div></div>';
    panel.innerHTML = html; return;
  }
  html += `<div style="margin:8px 0;display:flex;gap:6px">
      <button class="btn btn-out btn-xs" onclick="panNombreMarcar(true)">Marcar todos</button>
      <button class="btn btn-out btn-xs" onclick="panNombreMarcar(false)">Desmarcar</button>
      <button class="btn btn-gold btn-xs" onclick="panNombreAplicar()">Aplicar a los marcados</button>
    </div>`;
  const tx = 'text-transform:none;letter-spacing:normal;';
  html += lista.map(x => `<div class="item-row" style="gap:10px;align-items:center">
      <input type="checkbox" class="pan-nom-chk" value="${pmEsc(x.id)}" style="width:auto;flex:none;margin:0">
      <span style="${tx}font-family:'DM Mono',monospace;font-size:10px;color:var(--gold3);min-width:44px;flex:none">${pmEsc(x.id)}</span>
      <span style="${tx}flex:1;min-width:140px;font-size:12px;color:var(--cream2);font-weight:400">${pmEsc(x.actual)}</span>
      <span style="${tx}flex:1;min-width:140px;font-size:13px;font-weight:600">${pmEsc(x.sug)}</span>
    </div>`).join('');
  html += '</div>';
  panel.innerHTML = html;
}

function panNombreMarcar(v) {
  document.querySelectorAll('.pan-nom-chk').forEach(c => { c.checked = v; });
}

async function panNombreAplicar() {
  const ids = [...document.querySelectorAll('.pan-nom-chk:checked')].map(c => c.value);
  if (!ids.length) { pmToast('Marca al menos un nombre', 'err'); return; }
  if (!confirm('¿Cambiar el nombre de ' + ids.length + ' tipo(s) de pan?')) return;
  const sug = {};
  _panNombreSugeridos().forEach(x => { sug[x.id] = x.sug; });
  let fallos = 0;
  const hayNube = pmDB.disponible();
  if (hayNube) await _sbProdEnsureMap();
  for (const id of ids) {
    const p = G.tiposPan.find(x => x.id === id);
    if (!p || !sug[id]) continue;
    pmAplicarNombre(p, sug[id]);
    if (hayNube) {
      const uuid = _sbProdMap?.[id];
      if (uuid) {
        try { await pmDB.productos.editar(uuid, { nombre: p.nombreBase }); }
        catch (e) { fallos++; console.warn('[panNombreAplicar]', id, e.message); }
      }
    }
  }
  pmSave('sistema');
  panRender();
  panNombreRender();
  pmToast(fallos ? `⚠️ Cambiados en pantalla; ${fallos} no se sincronizaron a Supabase` : 'Nombres actualizados ✓', fallos ? 'err' : undefined);
}

// ── Carga tipos de galleta desde Supabase (fuente primaria) ──
async function gallCargarSb() {
  await presVigenteCargar();
  await _panRecEnsure();
  if (pmDB.disponible()) {
    try {
      await _sbProdEnsureMap();
      const rows = await pmDB.productos.listarGalletas();
      if (rows && rows.length) {
        const sbGalletas = rows.map(r => {
          const local = G.tiposGalleta.find(p => p.id === r.codigo);
          const peso = r.peso_g || local?.peso || 0;
          return {
            id: r.codigo,
            nombreBase: r.nombre_base ?? r.nombre,                  // lo que se guarda
            nombre: pmNombreProd(r.nombre_base ?? r.nombre, peso),  // lo que se muestra: nombre + peso
            precio: r.precio_full || r.precio || 0,
            peso,
            recetaCod: r.receta_cod || local?.recetaCod || ''
          };
        });
        const _inactG = await _prodInactivosCodigos();
        const offline = G.tiposGalleta.filter(p => !sbGalletas.find(s => s.id === p.id) && !_inactG.has(p.id));
        offline.forEach(p => pmAplicarNombre(p, p.nombreBase ?? p.nombre));
        G.tiposGalleta = [...sbGalletas, ...offline];
        pmSave('sistema');
      }
      await gallClasesCargar(rows);
    } catch(e) { console.warn('[gallCargarSb]', e.message); }
  }
  gallRender();
}

function panRender() {
  try { _panRenderInterno(); }
  catch (e) {
    console.warn('[panRender]', e);
    const el = document.getElementById('pan-list');
    if (el) el.innerHTML = '<div class="ph"><span class="ph-icon">⚠️</span>No se pudo mostrar la lista: ' + pmEsc(e.message) + '</div>';
  }
}
function _panPesoTag(p) {
  if (!(Number(p.peso) > 0)) return '<div style="font-size:10px;color:var(--red);font-weight:600">⚠ Sin peso de venta</div>';
  const n = panPPU(p);
  return n > 1 ? `<div style="font-size:10px;color:var(--cream2)">${n} panes × ${panFmtG(p.peso / n)} = ${panFmtG(p.peso)}</div>` : '';
}
function _panRenderInterno() {
  _ordenProdIniciar('pan-orden', panRender);
  const list = _panListaFiltrada();
  document.getElementById('pan-count').innerHTML = `Tipos de pan (${list.length}) <div style="font-size:11px;font-weight:400;color:var(--cream2)">${pmEsc(presVigenteTxt())}</div>`;
  document.getElementById('pan-list').innerHTML = list.map(p => {
    // Calcular costo desde receta vinculada
    const { cpg: cpgRec, costo: costoTipoPan, margen: margenReal, precio: precioPres, s: std } = _panCostoFila(p);
    const cpgCell = cpgRec !== null
      ? `<div style="font-family:'DM Mono',monospace;font-size:10px;color:var(--cream2)">₡${cpgRec.toFixed(2)}/g</div>`
      : `<div style="font-size:10px;color:var(--cream2);opacity:.4">—</div>`;
    const costoCell = costoTipoPan !== null
      ? `<div title="${pmEsc(presVigenteDesglose(std))}" style="font-family:'DM Mono',monospace;font-size:11px;color:var(--gold2);font-weight:600">${pmMoney(Math.round(costoTipoPan))}</div>`
      : `<div style="font-size:10px;color:var(--cream2);opacity:.4">—</div>`;
    const margenColor = margenReal === null ? 'var(--cream2)' : margenReal >= 40 ? 'var(--green)' : margenReal >= 20 ? 'var(--amber)' : 'var(--red)';
    const margenCell = margenReal !== null
      ? `<div style="font-family:'DM Mono',monospace;font-size:11px;color:${margenColor};font-weight:600">${margenReal.toFixed(1)}%</div>`
      : `<div style="font-size:10px;color:var(--cream2);opacity:.4">—</div>`;
    return `
    <div class="item-row" id="pan-row-${p.id}">
      <div style="font-family:'DM Mono',monospace;font-size:10px;color:var(--gold3);min-width:44px">${p.id}</div>
      <div class="item-name">${pmEsc(p.nombre)}${_panPesoTag(p)}</div>
      <div style="font-size:10px;color:var(--cream2);white-space:nowrap">${pmEsc(_panClaseTexto(p.id))}</div>
      <div class="item-meta">${_prodPrecioTxt(precioPres, p.precio)}</div>
      ${p.recetaCod ? `<div style="font-family:'DM Mono',monospace;font-size:10px;color:var(--blue);background:rgba(74,128,192,.12);padding:2px 7px;border-radius:10px;border:1px solid rgba(74,128,192,.3)">${p.recetaCod}</div>` : `<div style="font-size:10px;color:var(--cream2);opacity:.4">—</div>`}
      ${cpgCell}
      ${costoCell}
      ${margenCell}
      <div style="display:flex;gap:4px">
        <button class="btn btn-out btn-xs" title="Agregar otra presentación (peso) de este pan" onclick="prsAbrirDesde('pan','${p.id}')">＋</button>
        <button class="btn btn-out btn-xs" onclick="panEdit('${p.id}')">✏️</button>
        <button class="btn btn-red btn-xs" onclick="panDel('${p.id}')">✕</button>
      </div>
    </div>`;
  }).join('') || '<div class="ph"><span class="ph-icon">🍞</span>Sin tipos de pan</div>';
}

// Las recetas viven en una caché de Supabase (_sbRecCache) que solo se llena
// al abrir Costeo. Si se abre Maestros primero, la lista salía incompleta
// (solo las recetas locales). Esto la carga antes de armar los desplegables.
async function _panRecEnsure() {
  if (typeof _sbRecCache !== 'undefined' && _sbRecCache === null && pmDB.disponible() && typeof _sbCosteoCargar === 'function') {
    try { await _sbCosteoCargar(); } catch (e) { console.warn('[_panRecEnsure]', e.message); }
  }
}

// ── Poblar dropdown de recetas en formulario de tipos de pan ──
async function panRecetaPopulate() {
  await _panRecEnsure();
  const sel = document.getElementById('pan-rec');
  if (!sel) return;
  const recetas = pmOrdenar(_sbRecLista().filter(r => r.code && r.code.startsWith('R-')), 'name');
  const current = sel.value;
  sel.innerHTML = '<option value="">— Sin receta —</option>' +
    recetas.map(r => `<option value="${r.code}"${r.code===current?' selected':''}>${r.name} · ${r.code}</option>`).join('');
}

async function panEdit(id) {
  await _panRecEnsure();
  const p = G.tiposPan.find(x => x.id===id);
  if (!p) return;
  document.querySelectorAll('.pan-edit-form').forEach(el => el.remove());
  const row = document.getElementById('pan-row-' + id);
  if (!row) { panRender(); return; }
  // Punto 5 del plan de auditoría — optimistic locking: leemos el updated_at
  // REAL de Supabase (no el de la copia local G.tiposPan, que puede estar
  // desactualizada) con el que se abre este formulario.
  if (!window._peEditUpdatedAt) window._peEditUpdatedAt = {};
  window._peEditUpdatedAt[id] = null;
  if (pmDB.disponible()) {
    await _sbProdEnsureMap();
    const uuidChk = _sbProdMap?.[id];
    if (uuidChk) {
      try {
        const actual = await pmDB.productos.obtener(uuidChk);
        window._peEditUpdatedAt[id] = actual?.updated_at || null;
      } catch (e) { console.warn('[pmDB] panEdit — no se pudo leer updated_at:', e.message); }
    }
  }
  const recetas = pmOrdenar(_sbRecLista().filter(r => r.code && r.code.startsWith('R-')), 'name');
  const recOpts = pmPickHTML({ id: 'pe-rec-' + id, value: p.recetaCod || '', ph: '— Sin receta — (escribí para buscar)', items: recetas.map(r => ({ v: r.code, label: r.name + ' · ' + r.code, orden: r.name })) });
  const form = document.createElement('div');
  form.className = 'pan-edit-form';
  form.style.cssText = 'padding:10px 12px;background:rgba(200,146,42,.06);border-top:1px solid var(--border);display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end';
  form.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:2px;flex:2;min-width:140px">
      <label style="font-size:11px;color:var(--cream2)">Nombre</label>
      <input id="pe-nom-${id}" type="text" oninput="pmPrevNombre('pe-nom-${id}','pe-peso-${id}','pe-prev-${id}')" value="${(p.nombreBase ?? p.nombre).replace(/"/g,'&quot;')}" style="font-size:12px;padding:4px 7px;background:var(--sf);border:1px solid var(--border);border-radius:6px;color:var(--cream)">
      <div id="pe-prev-${id}" style="font-size:10px;color:var(--cream2)">Se mostrará como: ${pmEsc(pmNombreProd(p.nombreBase ?? p.nombre, p.peso))}</div>
    </div>
    <div style="display:flex;flex-direction:column;gap:2px;min-width:80px">
      <label style="font-size:11px;color:var(--cream2)">Precio ₡</label>
      <input id="pe-pr-${id}" type="number" value="${p.precio||0}" style="font-size:12px;padding:4px 7px;background:var(--sf);border:1px solid var(--border);border-radius:6px;color:var(--cream);width:80px">
    </div>
    <div style="display:flex;flex-direction:column;gap:2px;min-width:80px">
      <label style="font-size:11px;color:var(--cream2)">Peso de cada pan g</label>
      <input id="pe-cada-${id}" type="number" step="any" oninput="panPPUCalc('pe-cada-${id}','pe-ppu-${id}','pe-peso-${id}','pe-res-${id}')" value="${panPPU(p) > 0 && p.peso > 0 ? Math.round(p.peso / panPPU(p) * 10000) / 10000 : ''}" style="font-size:12px;padding:4px 7px;background:var(--sf);border:1px solid var(--border);border-radius:6px;color:var(--cream);width:80px">
    </div>
    <div style="display:flex;flex-direction:column;gap:2px;min-width:70px">
      <label style="font-size:11px;color:var(--cream2)" title="Cuántos panes trae la unidad de venta">Panes/unidad</label>
      <input id="pe-ppu-${id}" type="number" min="1" step="1" oninput="panPPUCalc('pe-cada-${id}','pe-ppu-${id}','pe-peso-${id}','pe-res-${id}')" value="${panPPU(p)}" style="font-size:12px;padding:4px 7px;background:var(--sf);border:1px solid var(--border);border-radius:6px;color:var(--cream);width:70px">
    </div>
    <div style="display:flex;flex-direction:column;gap:2px;min-width:90px">
      <label style="font-size:11px;color:var(--cream2)">Peso de venta g</label>
      <input id="pe-peso-${id}" type="number" readonly oninput="pmPrevNombre('pe-nom-${id}','pe-peso-${id}','pe-prev-${id}')" value="${p.peso||''}" style="font-size:12px;padding:4px 7px;background:var(--bg);border:1px solid var(--border);border-radius:6px;color:var(--gold2);width:90px">
      <div id="pe-res-${id}" style="font-size:10px;color:var(--cream2);white-space:nowrap"></div>
    </div>
    <div style="display:flex;flex-direction:column;gap:2px;flex:2;min-width:160px">
      <label style="font-size:11px;color:var(--cream2)">Receta</label>
      ${recOpts}
    </div>
    <div style="display:flex;gap:4px;padding-bottom:1px">
      <button class="btn btn-gold btn-sm" onclick="panEditSave('${id}')">💾 Guardar</button>
      <button class="btn btn-out btn-sm" onclick="panEditCancelar()">✕</button>
    </div>`;
  row.after(form);
  panPPUCalc('pe-cada-' + id, 'pe-ppu-' + id, 'pe-peso-' + id, 'pe-res-' + id);
  document.getElementById('pe-nom-' + id)?.focus();
}

function panEditCancelar() {
  document.querySelectorAll('.pan-edit-form').forEach(el => el.remove());
}

async function panEditSave(id) {
  const p = G.tiposPan.find(x => x.id===id);
  if (!p) return;
  const nom  = document.getElementById('pe-nom-'  + id)?.value.trim();
  const pr   = parseFloat(document.getElementById('pe-pr-'   + id)?.value)||0;
  const peso = parseFloat(document.getElementById('pe-peso-' + id)?.value)||0;
  const ppuRaw = document.getElementById('pe-ppu-' + id)?.value;
  const ppu  = ppuRaw === '' || ppuRaw == null ? 1 : Number(ppuRaw);
  const rec  = document.getElementById('pe-rec-'  + id)?.value || '';
  if (!nom) { pmToast('El nombre no puede estar vacío','err'); return; }
  if (!(peso > 0)) { pmToast('Falta el peso de venta (g): el horno y el empaque lo necesitan','err'); return; }
  if (!Number.isInteger(ppu) || ppu < 1) { pmToast('Panes por unidad: un número entero, 1 o más','err'); return; }
  if (pmNombreTienePeso(nom)) { pmToast('El nombre no lleva el peso: déjalo solo en el campo Peso g y el sistema lo agrega al nombre', 'err'); return; }

  // Punto 5 del plan de auditoría — optimistic locking: verificamos que
  // nadie más haya cambiado este tipo de pan mientras lo editábamos.
  if (pmDB.disponible()) {
    await _sbProdEnsureMap();
    const uuidChk = _sbProdMap?.[id];
    const storedUpdatedAt = window._peEditUpdatedAt?.[id];
    if (uuidChk && storedUpdatedAt) {
      try {
        const actual = await pmDB.productos.obtener(uuidChk);
        if (actual && actual.updated_at && actual.updated_at !== storedUpdatedAt) {
          pmMostrarConflicto(
            `El tipo de pan "${p.nombre}" fue modificado en otro dispositivo o pestaña mientras lo editabas.`,
            () => { panEditCancelar(); panEdit(id); }, // Recargar — descarta lo que escribiste acá
            () => {
              window._peEditUpdatedAt[id] = actual.updated_at;
              panEditSave(id);
            }
          );
          return; // pausar acá — no seguir guardando hasta que Victor elija
        }
      } catch (e) {
        console.warn('[pmDB] panEditSave — verificación de conflicto falló, se guarda igual:', e.message);
      }
    }
  }

  pmAplicarNombre(p, nom, peso); p.precio = pr; p.recetaCod = rec; p.ppu = ppu;
  pmSave('sistema');
  panRender();
  pmToast('Actualizado ✓');
  if (pmDB.disponible()) {
    _sbProdEnsureMap().then(() => {
      const uuid = _sbProdMap?.[id];
      if (uuid) pmDB.productos.editar(uuid, { nombre:p.nombreBase, precio_full:p.precio, peso_g:p.peso||null, panes_por_unidad:p.ppu||1, receta_cod:p.recetaCod||null })
        .catch(e => console.warn('[pmDB] panEditSave sync error:', e.message));
    });
  }
}

function panDel(id) {
  if (!confirm('¿Eliminar este tipo de pan?')) return;
  G.tiposPan = G.tiposPan.filter(x => x.id!==id);
  pmSave('sistema'); panRender(); pmToast('Eliminado');
  // Supabase — soft delete
  if (pmDB.disponible()) {
    _sbProdEnsureMap().then(() => {
      const uuid = _sbProdMap?.[id];
      if (uuid) pmDB.productos.eliminar(uuid)
        .catch(e => console.warn('[pmDB] panDel sync error:', e.message));
    });
  }
}

// ─── GALLETAS ────────────────────────────────────────────────────────────────

function gallAdd() {
  const nom = document.getElementById('gall-nom').value.trim();
  const pr  = parseFloat(document.getElementById('gall-pr').value)||0;
  const peso= parseFloat(document.getElementById('gall-peso').value)||0;
  const rec = (document.getElementById('gall-rec')?.value || '').trim();
  if (!nom) { pmToast('Ingresá el nombre','err'); return; }
  if (pmNombreTienePeso(nom)) { pmToast('El nombre no lleva el peso: escribilo solo en el campo Peso g y el sistema lo agrega al nombre', 'err'); return; }
  const existing = G.tiposGalleta.map(p => parseInt(p.id.replace('G',''))||0);
  const next = String(Math.max(0,...existing)+1).padStart(3,'0');
  const newId = 'G'+next;
  G.tiposGalleta.push(pmAplicarNombre({ id:newId, precio:pr, recetaCod: rec }, nom, peso));
  pmSave('sistema');
  document.getElementById('gall-nom').value='';
  document.getElementById('gall-pr').value='';
  document.getElementById('gall-peso').value='';
  const recSel = document.getElementById('gall-rec'); if (recSel) recSel.value='';
  gallRender(); pmToast('Tipo de galleta agregado ✓');
  // Supabase — dual write
  if (pmDB.disponible()) {
    pmDB.productos.crear({ codigo:newId, nombre:nom, tipo:'galleta', presentacion:'unidad', peso_g:peso||null, precio_full:pr, receta_cod:rec||null, activo:true })
      .then(rows => { if (rows?.[0]) { if(!_sbProdMap)_sbProdMap={}; if(!_sbProdMapInv)_sbProdMapInv={}; _sbProdMap[newId]=rows[0].id; _sbProdMapInv[rows[0].id]=newId; } })
      .catch(e => console.warn('[pmDB] gallAdd sync error:', e.message));
  }
}

// Costo por galleta desde la receta vinculada. Misma fórmula que Tipos de pan:
// costo total (con MOD y GG) ÷ masa total de la receta = costo por gramo,
// y × peso de la pieza = costo por unidad. Las sub-recetas (ej. pasta base)
// ya las resuelve pmCostoReceta().
function _gallCostoDesdeReceta(p) {
  const v = presVigente(p.id, p.precio);   // presupuesto aprobado, no se recalcula
  if (v.costo === null) return null;
  const rec = p.recetaCod ? _sbRecLista().find(r => r.code === p.recetaCod) : null;
  const piezas = rec && p.peso > 0 ? Math.floor(rec.totalMass / p.peso) : null;
  return { cpg: p.peso > 0 ? v.costo / p.peso : null, costoUd: v.costo, margen: v.margen, precio: v.precio, piezas, s: v.s };
}

function gallRender() {
  gallRecetaPopulate();
  const dim = '<div style="font-size:10px;color:var(--cream2);opacity:.4">—</div>';
  _ordenProdIniciar('gall-orden', gallRender);
  const gList = _prodListaFiltrada(G.tiposGalleta, 'gall-search', 'gall-clase', 'gall-orden');
  document.getElementById('gall-count').innerHTML = `Tipos galleta (${gList.length}) <div style="font-size:11px;font-weight:400;color:var(--cream2)">${pmEsc(presVigenteTxt())}</div>`;
  document.getElementById('gall-list').innerHTML = gList.map(p => {
    const k = _gallCostoDesdeReceta(p);
    const recBadge = p.recetaCod
      ? `<div style="font-family:'DM Mono',monospace;font-size:10px;color:var(--blue);background:rgba(74,128,192,.12);padding:2px 7px;border-radius:10px;border:1px solid rgba(74,128,192,.3)">${p.recetaCod}</div>`
      : dim;
    const piezasCell = k && k.piezas !== null
      ? `<div style="font-family:'DM Mono',monospace;font-size:10px;color:var(--cream2)">${k.piezas} pzs</div>`
      : dim;
    const cpgCell = k && k.cpg !== null
      ? `<div style="font-family:'DM Mono',monospace;font-size:10px;color:var(--cream2)">₡${k.cpg.toFixed(2)}/g</div>`
      : dim;
    // Galletas son baratas: debajo de ₡100 se muestra un decimal para no perder precisión
    const costoTxt = k ? (k.costoUd < 100 ? '₡' + k.costoUd.toFixed(1) : pmMoney(Math.round(k.costoUd))) : '';
    const costoCell = k
      ? `<div style="font-family:'DM Mono',monospace;font-size:11px;color:var(--gold2);font-weight:600">${costoTxt}</div>`
      : dim;
    const margenColor = !k || k.margen === null ? 'var(--cream2)' : k.margen >= 40 ? 'var(--green)' : k.margen >= 20 ? 'var(--amber)' : 'var(--red)';
    const margenCell = k && k.margen !== null
      ? `<div style="font-family:'DM Mono',monospace;font-size:11px;color:${margenColor};font-weight:600">${k.margen.toFixed(1)}%</div>`
      : dim;
    return `
    <div class="item-row" id="gall-row-${p.id}">
      <div style="font-family:'DM Mono',monospace;font-size:10px;color:var(--gold3);min-width:44px">${p.id}</div>
      <div class="item-name">${p.nombre}</div>
      <div class="item-meta">${_prodPrecioTxt(k ? k.precio : presVigente(p.id, p.precio).precio, p.precio)}</div>
      ${recBadge}
      ${piezasCell}
      ${cpgCell}
      ${costoCell}
      ${margenCell}
      <div style="display:flex;gap:4px">
        <button class="btn btn-out btn-xs" title="Agregar otra presentación (peso) de esta galleta" onclick="prsAbrirDesde('galleta','${p.id}')">＋</button>
        <button class="btn btn-out btn-xs" onclick="gallEdit('${p.id}')">✏️</button>
        <button class="btn btn-red btn-xs" onclick="gallDel('${p.id}')">✕</button>
      </div>
    </div>`;
  }).join('') || '<div class="ph"><span class="ph-icon">🍪</span>Sin tipos de galleta</div>';
}

// ── Poblar dropdown de recetas en formulario de tipos de galleta ──
async function gallRecetaPopulate() {
  await _panRecEnsure();
  const sel = document.getElementById('gall-rec');
  if (!sel) return;
  const recetas = pmOrdenar(_sbRecLista().filter(r => r.code && r.code.startsWith('R-')), 'name');
  const current = sel.value;
  sel.innerHTML = '<option value="">— Sin receta —</option>' +
    recetas.map(r => `<option value="${r.code}"${r.code===current?' selected':''}>${r.name} · ${r.code}</option>`).join('');
}

async function gallEdit(id) {
  await _panRecEnsure();
  const p = G.tiposGalleta.find(x => x.id===id);
  if (!p) return;
  document.querySelectorAll('.gall-edit-form').forEach(el => el.remove());
  const row = document.getElementById('gall-row-' + id);
  if (!row) { gallRender(); return; }
  // Punto 5 del plan de auditoría — optimistic locking: leemos el updated_at
  // REAL de Supabase (no el de la copia local) con el que se abre este formulario.
  if (!window._geEditUpdatedAt) window._geEditUpdatedAt = {};
  window._geEditUpdatedAt[id] = null;
  if (pmDB.disponible()) {
    await _sbProdEnsureMap();
    const uuidChk = _sbProdMap?.[id];
    if (uuidChk) {
      try {
        const actual = await pmDB.productos.obtener(uuidChk);
        window._geEditUpdatedAt[id] = actual?.updated_at || null;
      } catch (e) { console.warn('[pmDB] gallEdit — no se pudo leer updated_at:', e.message); }
    }
  }
  const recetas = pmOrdenar(_sbRecLista().filter(r => r.code && r.code.startsWith('R-')), 'name');
  const recOpts = pmPickHTML({ id: 'ge-rec-' + id, value: p.recetaCod || '', ph: '— Sin receta — (escribí para buscar)', items: recetas.map(r => ({ v: r.code, label: r.name + ' · ' + r.code, orden: r.name })) });
  const form = document.createElement('div');
  form.className = 'gall-edit-form';
  form.style.cssText = 'padding:10px 12px;background:rgba(200,146,42,.06);border-top:1px solid var(--border);display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end';
  form.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:2px;flex:2;min-width:140px">
      <label style="font-size:11px;color:var(--cream2)">Nombre</label>
      <input id="ge-nom-${id}" type="text" oninput="pmPrevNombre('ge-nom-${id}','ge-peso-${id}','ge-prev-${id}')" value="${(p.nombreBase ?? p.nombre).replace(/"/g,'&quot;')}" style="font-size:12px;padding:4px 7px;background:var(--sf);border:1px solid var(--border);border-radius:6px;color:var(--cream)">
      <div id="ge-prev-${id}" style="font-size:10px;color:var(--cream2)">Se mostrará como: ${pmEsc(pmNombreProd(p.nombreBase ?? p.nombre, p.peso))}</div>
    </div>
    <div style="display:flex;flex-direction:column;gap:2px;min-width:80px">
      <label style="font-size:11px;color:var(--cream2)">Precio ₡</label>
      <input id="ge-pr-${id}" type="number" value="${p.precio||0}" style="font-size:12px;padding:4px 7px;background:var(--sf);border:1px solid var(--border);border-radius:6px;color:var(--cream);width:80px">
    </div>
    <div style="display:flex;flex-direction:column;gap:2px;min-width:70px">
      <label style="font-size:11px;color:var(--cream2)">Peso g</label>
      <input id="ge-peso-${id}" type="number" oninput="pmPrevNombre('ge-nom-${id}','ge-peso-${id}','ge-prev-${id}')" value="${p.peso||0}" style="font-size:12px;padding:4px 7px;background:var(--sf);border:1px solid var(--border);border-radius:6px;color:var(--cream);width:70px">
    </div>
    <div style="display:flex;flex-direction:column;gap:2px;flex:2;min-width:160px">
      <label style="font-size:11px;color:var(--cream2)">Receta</label>
      ${recOpts}
    </div>
    <div style="display:flex;gap:4px;padding-bottom:1px">
      <button class="btn btn-gold btn-sm" onclick="gallEditSave('${id}')">💾 Guardar</button>
      <button class="btn btn-out btn-sm" onclick="gallEditCancelar()">✕</button>
    </div>`;
  row.after(form);
  document.getElementById('ge-nom-' + id)?.focus();
}

function gallEditCancelar() {
  document.querySelectorAll('.gall-edit-form').forEach(el => el.remove());
}

async function gallEditSave(id) {
  const p = G.tiposGalleta.find(x => x.id===id);
  if (!p) return;
  const nom  = document.getElementById('ge-nom-'  + id)?.value.trim();
  const pr   = parseFloat(document.getElementById('ge-pr-'   + id)?.value)||0;
  const peso = parseFloat(document.getElementById('ge-peso-' + id)?.value)||0;
  const rec  = document.getElementById('ge-rec-'  + id)?.value || '';
  if (!nom) { pmToast('El nombre no puede estar vacío','err'); return; }
  if (pmNombreTienePeso(nom)) { pmToast('El nombre no lleva el peso: déjalo solo en el campo Peso g y el sistema lo agrega al nombre', 'err'); return; }

  // Punto 5 del plan de auditoría — optimistic locking: verificamos que
  // nadie más haya cambiado este tipo de galleta mientras lo editábamos.
  if (pmDB.disponible()) {
    await _sbProdEnsureMap();
    const uuidChk = _sbProdMap?.[id];
    const storedUpdatedAt = window._geEditUpdatedAt?.[id];
    if (uuidChk && storedUpdatedAt) {
      try {
        const actual = await pmDB.productos.obtener(uuidChk);
        if (actual && actual.updated_at && actual.updated_at !== storedUpdatedAt) {
          pmMostrarConflicto(
            `El tipo de galleta "${p.nombre}" fue modificado en otro dispositivo o pestaña mientras lo editabas.`,
            () => { gallEditCancelar(); gallEdit(id); }, // Recargar — descarta lo que escribiste acá
            () => {
              window._geEditUpdatedAt[id] = actual.updated_at;
              gallEditSave(id);
            }
          );
          return; // pausar acá — no seguir guardando hasta que Victor elija
        }
      } catch (e) {
        console.warn('[pmDB] gallEditSave — verificación de conflicto falló, se guarda igual:', e.message);
      }
    }
  }

  pmAplicarNombre(p, nom, peso); p.precio = pr; p.recetaCod = rec;
  pmSave('sistema');
  gallRender();
  pmToast('Actualizado ✓');
  if (pmDB.disponible()) {
    _sbProdEnsureMap().then(() => {
      const uuid = _sbProdMap?.[id];
      if (uuid) pmDB.productos.editar(uuid, { nombre:p.nombreBase, precio_full:p.precio, peso_g:p.peso||null, receta_cod:p.recetaCod||null })
        .catch(e => console.warn('[pmDB] gallEditSave sync error:', e.message));
    });
  }
}

function gallDel(id) {
  if (!confirm('¿Eliminar?')) return;
  G.tiposGalleta=G.tiposGalleta.filter(x=>x.id!==id);
  pmSave('sistema'); gallRender();
  // Supabase — soft delete
  if (pmDB.disponible()) {
    _sbProdEnsureMap().then(() => {
      const uuid = _sbProdMap?.[id];
      if (uuid) pmDB.productos.eliminar(uuid)
        .catch(e => console.warn('[pmDB] gallDel sync error:', e.message));
    });
  }
}

// ─── INGREDIENTES ─────────────────────────────────────────────────────────────
// Cache local { nombre → uuid } para ingredientes en Supabase
let _sbIngMap = null;
let _sbIngById = null; // { uuid → registro completo del ingrediente } — SESIÓN 11: migración a id estable
async function _sbIngEnsureMap() {
  if (_sbIngMap) return;
  try {
    // Load ALL ingredients including inactive to detect existing records
    const rows = await pmDB.get('ingredientes', {}, '*');
    _sbIngMap = {};
    _sbIngCache = {};
    _sbIngById = {};
    (rows||[]).forEach(r => {
      _sbIngMap[r.nombre] = r.id;
      _sbIngCache[r.nombre] = r;
      _sbIngById[r.id] = { price: r.precio_ref||0, qty: r.qty_base||1000, sbId: r.id, codigo: r.codigo, nombre: r.nombre };
    });
  } catch(e) { _sbIngMap = {}; _sbIngCache = {}; _sbIngById = {}; }
}

// ── Carga ingredientes desde Supabase (fuente primaria) ──
async function ingCargarSb() {
  if (pmDB.disponible()) {
    try {
      const rows = await pmDB.ingredientes.listar();
      if (rows && rows.length) {
        if (!_sbIngMap) _sbIngMap = {};
        if (!_sbIngCache) _sbIngCache = {};
        if (!_sbIngById) _sbIngById = {};
        rows.forEach(r => {
          _sbIngMap[r.nombre] = r.id;
          _sbIngCache[r.nombre] = r; // guardar objeto completo para acceder a codigo
          _sbIngById[r.id] = { price: r.precio_ref||0, qty: r.qty_base||1000, sbId: r.id, codigo: r.codigo, nombre: r.nombre }; // lookup estable por id — SESIÓN 11
          G.ingredientes[r.nombre] = { price: r.precio_ref||0, qty: r.qty_base||1000 };
        });
        pmSave('maestros');
      }
    } catch(e) { console.warn('[ingCargarSb]', e.message); }
  }
  ingRender();
}

async function ingAdd() {
  const nom = document.getElementById('ing-nom').value.trim();
  const pr  = parseFloat(document.getElementById('ing-pr').value)||0;
  const qty = parseFloat(document.getElementById('ing-qty').value)||1000;
  if (!nom) { pmToast('Ingresá el nombre','err'); return; }
  const key = nom.split(' ').map(w=>w.charAt(0).toUpperCase()+w.slice(1)).join(' ');
  G.ingredientes[key] = { price:pr, qty };
  pmSave('maestros');
  document.getElementById('ing-nom').value='';
  document.getElementById('ing-pr').value='';
  document.getElementById('ing-qty').value='';
  ingRender();
  // Mostrar mensaje persistente de debug
  const dbgDiv = document.getElementById('ing-debug') || (() => {
    const d = document.createElement('div');
    d.id = 'ing-debug';
    d.style.cssText = 'background:#1a1a2e;color:#fff;padding:12px;margin:8px 0;border-radius:8px;font-size:12px;white-space:pre-wrap;border:1px solid #gold';
    document.getElementById('ing-list').before(d);
    return d;
  })();
  const log = (msg) => { dbgDiv.textContent += msg + '\n'; };
  dbgDiv.textContent = '⏳ Iniciando...\n';

  try {
    log('1. Cargando mapa SB...');
    _sbIngMap = null; _sbIngCache = null; // forzar recarga
    await _sbIngEnsureMap();
    log(`2. Mapa cargado: ${Object.keys(_sbIngMap||{}).length} ingredientes`);
    
    const existing = _sbIngMap?.[key];
    log(`3. ¿Existe "${key}"? ${existing ? 'SÍ → ' + existing : 'NO'}`);
    
    if (existing) {
      const cachedRec = _sbIngCache?.[key];
      const updateData = { precio_ref:pr, qty_base:qty, activo:true };
      if (!cachedRec?.codigo) {
        const allRows = await pmDB.get('ingredientes', {}, '*');
        const nums = (allRows||[]).map(r => r.codigo||'')
          .filter(c => c.startsWith('ING-'))
          .map(c => parseInt(c.replace('ING-',''))||0);
        const nextNum = nums.length ? Math.max(...nums) + 1 : 1;
        updateData.codigo = `ING-${String(nextNum).padStart(3,'0')}`;
        log(`4. Asignando código: ${updateData.codigo}`);
      } else {
        log(`4. Ya tiene código: ${cachedRec.codigo}`);
      }
      await pmDB.ingredientes.editar(existing, updateData);
      if (_sbIngCache?.[key]) { _sbIngCache[key] = {..._sbIngCache[key], ...updateData}; }
      log(`5. ✅ Actualizado en SB`);
    } else {
      log('4. Calculando siguiente código...');
      const allRows = await pmDB.get('ingredientes', {}, '*');
      const nums = (allRows||[]).map(r => r.codigo||'')
        .filter(c => c.startsWith('ING-'))
        .map(c => parseInt(c.replace('ING-',''))||0);
      const nextNum = nums.length ? Math.max(...nums) + 1 : 1;
      const codigo = `ING-${String(nextNum).padStart(3,'0')}`;
      log(`5. Código asignado: ${codigo}`);
      log(`6. Creando en SB...`);
      const rows = await pmDB.ingredientes.crear({ codigo, nombre:key, unidad:'g', precio_ref:pr, qty_base:qty, activo:true });
      log(`7. Respuesta SB: ${JSON.stringify(rows)}`);
      if (rows?.[0]) {
        if (!_sbIngMap) _sbIngMap = {};
        if (!_sbIngCache) _sbIngCache = {};
        _sbIngMap[key] = rows[0].id;
        _sbIngCache[key] = rows[0];
        log(`8. ✅ Creado con ID: ${rows[0].id}`);
      } else {
        log('8. ❌ Sin respuesta de SB - rows vacío');
      }
    }
    await ingCargarSb();
    log('9. ✅ COMPLETADO');
  } catch(e) {
    log(`❌ ERROR: ${e.message}`);
    console.warn('[ingAdd]', e.message);
  }
}

// ── Vista tabla de ingredientes por código ──
let _ingVistaTabla = false;

function ingSetVista(codigosMode) {
  _ingVistaTabla = codigosMode;
  const tabAlfa = document.getElementById('ing-tab-alfa');
  const tabCod  = document.getElementById('ing-tab-cod');
  if (tabAlfa && tabCod) {
    if (codigosMode) {
      tabAlfa.style.cssText = '';
      tabAlfa.className = 'btn btn-out btn-sm';
      tabCod.style.cssText = 'background:rgba(200,146,42,.15);border:1px solid var(--gold);color:var(--gold)';
      tabCod.className = 'btn btn-sm';
    } else {
      tabAlfa.style.cssText = 'background:rgba(200,146,42,.15);border:1px solid var(--gold);color:var(--gold)';
      tabAlfa.className = 'btn btn-sm';
      tabCod.style.cssText = '';
      tabCod.className = 'btn btn-out btn-sm';
    }
  }
  ingRender();
}

function ingRenderTabla(keys, sbCodMap) {
  const rows = keys
    .map(k => ({ k, cod: sbCodMap[k] || '' }))
    .sort((a,b) => a.cod.localeCompare(b.cod) || a.k.localeCompare(b.k));

  return `<table style="width:100%;border-collapse:collapse;font-size:12px">
    <thead>
      <tr style="background:rgba(200,146,42,.1);text-align:left">
        <th style="padding:7px 10px;font-weight:600;letter-spacing:.5px">Código</th>
        <th style="padding:7px 10px;font-weight:600">Ingrediente</th>
        <th style="padding:7px 10px;font-weight:600;text-align:right">Precio</th>
        <th style="padding:7px 10px;font-weight:600;text-align:right">Base g</th>
        <th style="padding:7px 10px;font-weight:600;text-align:right">₡/g</th>
      </tr>
    </thead>
    <tbody>
      ${rows.map(({k, cod}) => {
        const ing = G.ingredientes[k];
        const cpg = ing.price && ing.qty ? (ing.price/ing.qty).toFixed(2) : '—';
        return `<tr style="border-bottom:1px solid var(--border)">
          <td style="padding:6px 10px;font-family:'DM Mono',monospace;font-size:10px;color:var(--gold3)">${cod||'—'}</td>
          <td style="padding:6px 10px;font-weight:500">${k}</td>
          <td style="padding:6px 10px;text-align:right;font-family:'DM Mono',monospace">${pmMoney(ing.price)}</td>
          <td style="padding:6px 10px;text-align:right;font-family:'DM Mono',monospace">${ing.qty}g</td>
          <td style="padding:6px 10px;text-align:right;font-family:'DM Mono',monospace;color:var(--gold2)">₡${cpg}</td>
        </tr>`;
      }).join('')}
    </tbody>
  </table>`;
}

function ingRender() {
  const q = (document.getElementById('ing-search')?.value||'').toLowerCase();
  // Construir lista con código desde _sbIngMap invertido
  const sbCodMap = {}; // nombre → codigo
  if (_sbIngMap) {
    // _sbIngMap = { nombre → uuid }, necesitamos el codigo
    // Lo tenemos en _sbIngCache si está cargado
    (_sbIngCache ? Object.values(_sbIngCache) : []).forEach(r => {
      if (r && r.nombre && r.codigo) sbCodMap[r.nombre] = r.codigo;
    });
  }
  const keys = Object.keys(G.ingredientes)
    .filter(k => !q || k.toLowerCase().includes(q))
    .sort((a,b) => a.localeCompare(b, 'es'));
  document.getElementById('ing-count').textContent = `Ingredientes (${keys.length})`;
  if (_ingVistaTabla) {
    document.getElementById('ing-list').innerHTML = keys.length
      ? ingRenderTabla(keys, sbCodMap)
      : '<div class="ph"><span class="ph-icon">🌾</span>Sin ingredientes</div>';
    return;
  }
  document.getElementById('ing-list').innerHTML = keys.map(k => {
    const ing = G.ingredientes[k];
    const cpg = ing.price && ing.qty ? (ing.price/ing.qty).toFixed(2) : '—';
    const cod = sbCodMap[k] ? `<span style="font-family:'DM Mono',monospace;font-size:10px;color:var(--gold3);min-width:60px">${sbCodMap[k]}</span>` : '';
    return `<div class="item-row">
      ${cod}
      <div class="item-name">${k}</div>
      <div class="item-meta">${pmMoney(ing.price)} / ${ing.qty}g · <span style="color:var(--gold2)">₡${cpg}/g</span></div>
      <div style="display:flex;gap:4px">
        <button class="btn btn-out btn-xs" onclick="ingEdit('${k}')">✏️</button>
        <button class="btn btn-red btn-xs" onclick="ingDel('${k}')">✕</button>
      </div>
    </div>`;
  }).join('') || '<div class="ph"><span class="ph-icon">🌾</span>Sin ingredientes</div>';
}

async function ingEdit(nom) {
  const ing = G.ingredientes[nom];
  if (!ing) return;
  await _sbIngEnsureMap();
  // Punto 5 del plan de auditoría — optimistic locking: guardamos con qué
  // updated_at se abrió esta fila, para detectar en ingEditSave() si otro
  // dispositivo/pestaña cambió el ingrediente mientras lo editábamos.
  if (!window._ieEditUpdatedAt) window._ieEditUpdatedAt = {};
  window._ieEditUpdatedAt[nom] = _sbIngCache?.[nom]?.updated_at || null;
  const rows = document.querySelectorAll('#ing-list .item-row');
  let targetRow = null;
  rows.forEach(row => {
    if (row.querySelector('.item-name')?.textContent === nom) targetRow = row;
  });
  if (!targetRow) return;
  const cod = _sbIngCache?.[nom]?.codigo || '—';
  const key = nom.replace(/[^a-z0-9]/gi,'_');
  targetRow.innerHTML = `
    <span style="font-family:'DM Mono',monospace;font-size:10px;color:var(--gold3);min-width:60px">${cod}</span>
    <input type="text" id="ie-nom-${key}" value="${nom.replace(/"/g,'&quot;')}"
      style="flex:1;min-width:120px;padding:5px 8px;background:var(--sf);border:1px solid var(--gold);border-radius:6px;color:var(--cream);font-size:12px"
      placeholder="Nombre">
    <input type="number" id="ie-price-${key}" value="${ing.price||0}" min="0"
      style="width:90px;padding:5px 8px;background:var(--sf);border:1px solid var(--border);border-radius:6px;color:var(--cream);font-size:12px"
      placeholder="Precio">
    <input type="number" id="ie-qty-${key}" value="${ing.qty||1000}" min="1"
      style="width:80px;padding:5px 8px;background:var(--sf);border:1px solid var(--border);border-radius:6px;color:var(--cream);font-size:12px"
      placeholder="g base">
    <button class="btn btn-gold btn-xs" onclick="ingEditSave('${nom}')">💾</button>
    <button class="btn btn-out btn-xs" onclick="ingRender()">✕</button>`;
  targetRow.querySelector('input').focus();
}

/**
 * Renombrar es seguro para el costeo: pmCostoReceta() ya resuelve por
 * ingredientId (estable) y ahora también toma el NOMBRE en vivo del
 * maestro cuando hay id — ver fix en pmCostoReceta(). Las líneas de
 * receta guardan el texto viejo (productName/manualName) pero eso ya
 * no importa para costear ni para mostrar el nombre en Costeo.
 *
 * Lo único que hay que migrar con cuidado son los CACHÉS LOCALES
 * (G.ingredientes, _sbIngMap, _sbIngCache, _sbIngById) — todos están
 * indexados por nombre salvo _sbIngById. Si solo escribiéramos la
 * clave nueva sin borrar la vieja, quedaría un ingrediente "fantasma"
 * duplicado con el nombre anterior (mismo bug que ya vimos con otros
 * módulos). Por eso el rename borra la clave vieja explícitamente en
 * los 3 cachés keyed-by-name, además de actualizar Supabase por uuid.
 */
async function ingEditSave(nomOriginal) {
  const key   = nomOriginal.replace(/[^a-z0-9]/gi,'_');
  const nomEl = document.getElementById('ie-nom-'   + key);
  const prEl  = document.getElementById('ie-price-' + key);
  const qtyEl = document.getElementById('ie-qty-'   + key);
  if (!prEl || !qtyEl) return;

  const nuevoNombre = (nomEl?.value || nomOriginal).trim();
  const price = parseFloat(prEl.value)  || 0;
  const qty   = parseFloat(qtyEl.value) || 1000;

  if (!nuevoNombre) { pmToast('El nombre no puede quedar vacío','err'); return; }

  const renombrando = nuevoNombre !== nomOriginal;
  if (renombrando && G.ingredientes[nuevoNombre]) {
    pmToast(`Ya existe un ingrediente llamado "${nuevoNombre}" — elegí otro nombre o borrá el duplicado primero`, 'err');
    return;
  }

  // Punto 5 del plan de auditoría — optimistic locking: verificamos que
  // nadie más haya cambiado este ingrediente mientras lo editábamos.
  // Solo aplica cuando hay conexión y ya sabemos con qué updated_at se
  // abrió la fila — si no, no hay con qué comparar y se guarda como siempre.
  if (pmDB.disponible()) {
    await _sbIngEnsureMap();
    const uuidChk = _sbIngMap?.[nomOriginal];
    const storedUpdatedAt = window._ieEditUpdatedAt?.[nomOriginal];
    if (uuidChk && storedUpdatedAt) {
      try {
        const actual = await pmDB.ingredientes.obtener(uuidChk);
        if (actual && actual.updated_at && actual.updated_at !== storedUpdatedAt) {
          pmMostrarConflicto(
            `El ingrediente "${nomOriginal}" fue modificado en otro dispositivo o pestaña mientras lo editabas.`,
            () => { ingEdit(nomOriginal); }, // Recargar lo más reciente — descarta lo que escribiste acá
            () => {
              window._ieEditUpdatedAt[nomOriginal] = actual.updated_at;
              ingEditSave(nomOriginal);
            }
          );
          return; // pausar acá — no seguir guardando hasta que Victor elija
        }
      } catch (e) {
        console.warn('[pmDB] ingEditSave — verificación de conflicto falló, se guarda igual:', e.message);
      }
    }
  }

  // Local — mismo patrón "local primero, avisar si falla Supabase" que ya usa panAdd/panEditSave
  if (renombrando) {
    G.ingredientes[nuevoNombre] = { price, qty };
    delete G.ingredientes[nomOriginal];
  } else {
    G.ingredientes[nomOriginal] = { price, qty };
  }
  pmSave('maestros');
  ingRender();
  pmToast(renombrando ? `Renombrado a "${nuevoNombre}" ✓` : nomOriginal + ' actualizado ✓');

  if (pmDB.disponible()) {
    await _sbIngEnsureMap();
    const uuid = _sbIngMap?.[nomOriginal] || (renombrando ? _sbIngMap?.[nuevoNombre] : null);
    if (!uuid) {
      console.warn('[pmDB] ingEditSave: no se encontró uuid para', nomOriginal);
      if (renombrando) pmToast('⚠️ Renombrado solo local — no se encontró el registro en Supabase, revisá la sincronización', 'err');
      return;
    }
    const payload = { precio_ref:price, qty_base:qty };
    if (renombrando) payload.nombre = nuevoNombre;
    try {
      await pmDB.ingredientes.editar(uuid, payload);
      if (renombrando) {
        // Migrar claves en los 3 cachés locales indexados por nombre —
        // sin esto queda una entrada fantasma con el nombre viejo.
        if (_sbIngMap) { _sbIngMap[nuevoNombre] = uuid; delete _sbIngMap[nomOriginal]; }
        if (_sbIngCache) {
          const row = _sbIngCache[nomOriginal];
          if (row) { _sbIngCache[nuevoNombre] = { ...row, nombre: nuevoNombre }; delete _sbIngCache[nomOriginal]; }
        }
        if (_sbIngById && _sbIngById[uuid]) _sbIngById[uuid].nombre = nuevoNombre;
        ingRender();
      }
    } catch(e) {
      console.warn('[pmDB] ingEditSave sync error:', e.message);
      pmToast('⚠️ "' + nuevoNombre + '" guardado local pero no se sincronizó a Supabase: ' + e.message, 'err');
    }
  }
}

function ingDel(nom) {
  const uuid = _sbIngMap?.[nom] || null;
  // SESIÓN 11: revisar contra la lista completa (Supabase + local), no solo local
  const usedIn = _sbRecLista().filter(r => {
    return [...(r.flour||[]), ...(r.other||[])].some(i =>
      (uuid && i.ingredientId === uuid) || i.productName === nom || i.manualName === nom);
  }).map(r => r.code + ' ' + r.name);
  if (usedIn.length) {
    pmToast('Usado en: ' + usedIn.slice(0,3).join(', ') + (usedIn.length>3?' y más...':'') + ' — no se puede eliminar', 'err');
    return;
  }
  if (!confirm(`¿Eliminar "${nom}"?`)) return;
  delete G.ingredientes[nom];
  pmSave('maestros'); ingRender();
  // Supabase — soft delete
  if (pmDB.disponible()) {
    _sbIngEnsureMap().then(() => {
      const uuid = _sbIngMap?.[nom];
      if (uuid) {
        pmDB.ingredientes.eliminar(uuid)
          .catch(e => console.warn('[pmDB] ingDel sync error:', e.message));
        delete _sbIngMap[nom];
      }
    });
  }
}

async function estAdd() {
  const v = document.getElementById('est-nuevo').value.trim();
  if (!v || G.estados.includes(v)) return;
  G.estados.push(v);
  pmSave('sistema');
  document.getElementById('est-nuevo').value='';
  estRender(); pmToast('Estado agregado ✓');
  if (pmDB.disponible()) {
    // FIX: si este estado ya existía y se había "borrado" (borrado suave,
    // activo:false — ver estDel), insertar una fila nueva con el mismo
    // nombre choca con la restricción de unicidad en Supabase (409
    // Conflict). Se revisa primero si ya hay una fila con este nombre
    // (activa o no) y, si existe, se reactiva en vez de insertar una
    // duplicada.
    (async () => {
      try {
        const existing = await pmDB.get('estados_pedido', { nombre: v });
        if (existing?.[0]) {
          await pmDB.update('estados_pedido', existing[0].id, { activo: true });
        } else {
          await pmDB.insert('estados_pedido', { nombre: v, activo: true }, false);
        }
      } catch(e) {
        console.warn('[estAdd SB]', e.message);
        pmToast('⚠️ "' + v + '" se guardó local pero no en Supabase: ' + e.message, 'err');
      }
    })();
  }
}

async function instAdd() {
  const v = document.getElementById('inst-nuevo').value.trim();
  if (!v || G.instrucciones.includes(v)) return;
  G.instrucciones.push(v);
  pmSave('sistema');
  document.getElementById('inst-nuevo').value='';
  estRender(); pmToast('Instrucción agregada ✓');
  if (pmDB.disponible()) {
    // FIX: mismo caso que estAdd() — reactivar en vez de insertar
    // duplicado si ya existe una fila (activa o no) con este texto.
    (async () => {
      try {
        const existing = await pmDB.get('instrucciones_especiales', { texto: v });
        if (existing?.[0]) {
          await pmDB.update('instrucciones_especiales', existing[0].id, { activo: true });
        } else {
          await pmDB.insert('instrucciones_especiales', { texto: v, activo: true }, false);
        }
      } catch(e) {
        console.warn('[instAdd SB]', e.message);
        pmToast('⚠️ "' + v + '" se guardó local pero no en Supabase: ' + e.message, 'err');
      }
    })();
  }
}

async function estCargarSb() {
  if (pmDB.disponible()) {
    try {
      const estados = await pmDB.estados.listar();
      if (estados && estados.length) {
        // Siempre en el orden de la tabla (columna orden), no en el que la base devuelva ese día
        const nombresEst = estados.slice().sort((a, b) => (a.orden ?? 999) - (b.orden ?? 999)).map(e => e.nombre).filter(Boolean);
        // Mergear: conservar los fijos (primeros 4) + los de SB
        const fijos = G.estados.slice(0, 4);
        const extras = nombresEst.filter(n => !fijos.includes(n));
        G.estados = [...fijos, ...extras];
      }
      const instrucciones = await pmDB.instrucciones.listar();
      if (instrucciones && instrucciones.length) {
        const textos = instrucciones.map(i => i.texto).filter(Boolean);
        G.instrucciones = [...new Set([...G.instrucciones, ...textos])];
      }
      pmSave('sistema');
    } catch(e) { console.warn('[estCargarSb]', e.message); }
  }
  estRender();
}

function estRender() {
  document.getElementById('est-list').innerHTML = G.estados.map((e,i) => `
    <div class="item-row">
      ${pmBadge(e)}
      <div class="item-name" style="margin-left:8px">${e}</div>
      ${i>3 ? `<button class="btn btn-red btn-xs" onclick="estDel(${i})">✕</button>` : '<span style="font-size:10px;color:var(--cream2)">fijo</span>'}
    </div>`).join('');
  document.getElementById('inst-list').innerHTML = G.instrucciones.map((inst,i) => `
    <div class="item-row">
      <div class="item-name">📌 ${inst}</div>
      <button class="btn btn-red btn-xs" onclick="instDel(${i})">✕</button>
    </div>`).join('');
}

async function estDel(i) {
  const nombre = G.estados[i];
  G.estados.splice(i,1); pmSave('sistema'); estRender();
  if (pmDB.disponible() && nombre) {
    try {
      const rows = await pmDB.get('estados_pedido', { nombre });
      if (rows?.[0]) pmDB.update('estados_pedido', rows[0].id, { activo: false })
        .catch(e => {
          console.warn('[estDel SB]', e.message);
          pmToast('⚠️ "' + nombre + '" se borró local pero no en Supabase: ' + e.message, 'err');
        });
    } catch(e) {
      console.warn('[estDel SB]', e.message);
      pmToast('⚠️ "' + nombre + '" se borró local pero no en Supabase: ' + e.message, 'err');
    }
  }
}
async function instDel(i) {
  const texto = G.instrucciones[i];
  G.instrucciones.splice(i,1); pmSave('sistema'); estRender();
  if (pmDB.disponible() && texto) {
    try {
      const rows = await pmDB.get('instrucciones_especiales', { texto });
      if (rows?.[0]) pmDB.update('instrucciones_especiales', rows[0].id, { activo: false })
        .catch(e => {
          console.warn('[instDel SB]', e.message);
          pmToast('⚠️ Instrucción borrada local pero no en Supabase: ' + e.message, 'err');
        });
    } catch(e) {
      console.warn('[instDel SB]', e.message);
      pmToast('⚠️ Instrucción borrada local pero no en Supabase: ' + e.message, 'err');
    }
  }
}



function resetOps() {
  if (!confirm('¿Eliminar TODOS los pedidos y gastos? Los maestros se mantienen.')) return;
  G.pedidosPan=[]; G.pedidosGalletas=[]; G.pedidosCom=[]; G.gastos=[];
  pmSave('sistema'); pmToast('Pedidos y gastos eliminados');
}

function onDataLoaded() {
  // Called after data loads - refresh active tab
  const activeTab = document.querySelector('.page.on');
  if (activeTab && activeTab.id === 'pg-rep') repRender();
}
