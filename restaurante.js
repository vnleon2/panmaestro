// ── 🍽️ RESTAURANTE · categoría COMIDA ──────────────────────────────────────
// (17 dic 2026) Tercer catálogo de productos terminados, hermano de Tipos de pan y
// Tipos de galleta: hallacas, platos, comida preparada. Funciona IDÉNTICO a Galletas:
//   · mismo maestro (tabla productos_terminados, tipo = 'restaurante', códigos C001, C002…)
//   · mismo maestro de ingredientes, mismas recetas (BOM con subrecetas) y mismas bodegas
//   · el nombre se guarda como nombre base y se muestra concatenado con el peso
//   · un pedido con estos productos es un pedido normal (Pan / Comercial): no hay otro tipo de pedido
//   · se clasifican en la categoría de Mercadeo «Comida» (código COMI)
// Prefijo de funciones: rest*   ·   Catálogo en memoria: G.tiposRestaurante
// Reutiliza los ayudantes de maestros.js (_sbProdEnsureMap, _prodListaFiltrada,
// _ordenProdIniciar, _claseCargar, _gallCostoDesdeReceta, _panRecEnsure, _sbRecLista).

const REST_PREFIJO = 'C';
const REST_CATEGORIA_COD = 'COMI';

// ── Categoría Comida (Mercadeo): se asigna sola al crear un producto ────────
async function restAsignarCategoria(uuid) {
  if (!uuid || !pmDB.disponible()) return;
  try {
    const cats = await pmDB.get('categorias', { activo: true });
    const c = (cats || []).find(x => x.codigo === REST_CATEGORIA_COD)
           || (cats || []).find(x => /^comida$/i.test(String(x.nombre || '').trim()));
    if (!c) { console.warn('[rest] No existe la categoría Comida en Mercadeo (corré sql_restaurante.sql)'); return; }
    const ya = await pmDB.get('producto_categoria', { producto_id: uuid });
    if (ya && ya.length) return;
    await pmDB.insert('producto_categoria', { producto_id: uuid, categoria_id: c.id });
  } catch (e) { console.warn('[rest] restAsignarCategoria:', e.message); }
}

// ── Carga de tipos restaurante desde Supabase (fuente primaria) ─────────────
async function restCargarSb() {
  if (!Array.isArray(G.tiposRestaurante)) G.tiposRestaurante = [];
  await _panRecEnsure();
  if (pmDB.disponible()) {
    try {
      await _sbProdEnsureMap();
      const rows = await pmDB.productos.listarRestaurante();
      if (rows) {
        const sb = rows.map(r => {
          const local = G.tiposRestaurante.find(p => p.id === r.codigo);
          const peso = r.peso_g || local?.peso || 0;
          return {
            id: r.codigo,
            nombreBase: r.nombre_base ?? r.nombre,
            nombre: pmNombreProd(r.nombre_base ?? r.nombre, peso),
            precio: r.precio_full || r.precio || 0,
            peso,
            recetaCod: r.receta_cod || local?.recetaCod || ''
          };
        });
        const inact = await _prodInactivosCodigos();
        const offline = G.tiposRestaurante.filter(p => !sb.find(s => s.id === p.id) && !inact.has(p.id));
        offline.forEach(p => pmAplicarNombre(p, p.nombreBase ?? p.nombre));
        G.tiposRestaurante = [...sb, ...offline];
        pmSave('sistema');
      }
      await _claseCargar(rows, 'rest-clase');
    } catch (e) { console.warn('[restCargarSb]', e.message); }
  }
  restRender();
}

// ── Alta ─────────────────────────────────────────────────────────────────────
function restAdd() {
  const nom  = document.getElementById('rest-nom').value.trim();
  const pr   = parseFloat(document.getElementById('rest-pr').value) || 0;
  const peso = parseFloat(document.getElementById('rest-peso').value) || 0;
  const rec  = (document.getElementById('rest-rec')?.value || '').trim();
  if (!nom) { pmToast('Ingresá el nombre', 'err'); return; }
  if (pmNombreTienePeso(nom)) { pmToast('El nombre no lleva el peso: escribilo solo en el campo Peso g y el sistema lo agrega al nombre', 'err'); return; }
  if (!Array.isArray(G.tiposRestaurante)) G.tiposRestaurante = [];
  const existing = G.tiposRestaurante.map(p => parseInt(String(p.id).replace(REST_PREFIJO, '')) || 0);
  const newId = REST_PREFIJO + String(Math.max(0, ...existing) + 1).padStart(3, '0');
  G.tiposRestaurante.push(pmAplicarNombre({ id: newId, precio: pr, recetaCod: rec }, nom, peso));
  pmSave('sistema');
  ['rest-nom', 'rest-pr', 'rest-peso'].forEach(i => { const e = document.getElementById(i); if (e) e.value = ''; });
  const recSel = document.getElementById('rest-rec'); if (recSel) recSel.value = '';
  restRender(); pmToast('Tipo de restaurante agregado ✓');
  if (pmDB.disponible()) {
    pmDB.productos.crear({ codigo: newId, nombre: nom, tipo: 'restaurante', presentacion: 'unidad', peso_g: peso || null, precio_full: pr, receta_cod: rec || null, activo: true })
      .then(rows => {
        if (rows?.[0]) {
          if (!_sbProdMap) _sbProdMap = {}; if (!_sbProdMapInv) _sbProdMapInv = {};
          _sbProdMap[newId] = rows[0].id; _sbProdMapInv[rows[0].id] = newId;
          restAsignarCategoria(rows[0].id);
        }
      })
      .catch(e => { console.warn('[pmDB] restAdd sync error:', e.message); pmToast('⚠️ Se guardó en pantalla pero no en Supabase: ' + e.message, 'err'); });
  }
}

// ── Lista ────────────────────────────────────────────────────────────────────
function restRender() {
  restRecetaPopulate();
  const dim = '<div style="font-size:10px;color:var(--cream2);opacity:.4">—</div>';
  _ordenProdIniciar('rest-orden', restRender);
  const lista = _prodListaFiltrada(G.tiposRestaurante || [], 'rest-search', 'rest-clase', 'rest-orden');
  const cnt = document.getElementById('rest-count');
  if (cnt) cnt.textContent = `Tipos restaurante (${lista.length})`;
  const cont = document.getElementById('rest-list');
  if (!cont) return;
  cont.innerHTML = lista.map(p => {
    const k = _gallCostoDesdeReceta(p);     // costo por pieza desde la receta (BOM), misma fórmula que pan y galleta
    const recBadge = p.recetaCod
      ? `<div style="font-family:'DM Mono',monospace;font-size:10px;color:var(--blue);background:rgba(74,128,192,.12);padding:2px 7px;border-radius:10px;border:1px solid rgba(74,128,192,.3)">${pmEsc(p.recetaCod)}</div>`
      : dim;
    const piezasCell = k ? `<div style="font-family:'DM Mono',monospace;font-size:10px;color:var(--cream2)">${k.piezas} pzs</div>` : dim;
    const cpgCell = k ? `<div style="font-family:'DM Mono',monospace;font-size:10px;color:var(--cream2)">₡${k.cpg.toFixed(2)}/g</div>` : dim;
    const costoTxt = k ? (k.costoUd < 100 ? '₡' + k.costoUd.toFixed(1) : pmMoney(Math.round(k.costoUd))) : '';
    const costoCell = k ? `<div style="font-family:'DM Mono',monospace;font-size:11px;color:var(--gold2);font-weight:600">${costoTxt}</div>` : dim;
    const margenColor = !k || k.margen === null ? 'var(--cream2)' : k.margen >= 40 ? 'var(--green)' : k.margen >= 20 ? 'var(--amber)' : 'var(--red)';
    const margenCell = k && k.margen !== null
      ? `<div style="font-family:'DM Mono',monospace;font-size:11px;color:${margenColor};font-weight:600">${k.margen.toFixed(1)}%</div>` : dim;
    return `
    <div class="item-row" id="rest-row-${p.id}">
      <div style="font-family:'DM Mono',monospace;font-size:10px;color:var(--gold3);min-width:44px">${pmEsc(p.id)}</div>
      <div class="item-name">${pmEsc(p.nombre)}</div>
      <div class="item-meta">${pmMoney(p.precio)}</div>
      ${recBadge}
      ${piezasCell}
      ${cpgCell}
      ${costoCell}
      ${margenCell}
      <div style="display:flex;gap:4px">
        <button class="btn btn-out btn-xs" onclick="restEdit('${p.id}')">✏️</button>
        <button class="btn btn-red btn-xs" onclick="restDel('${p.id}')">✕</button>
      </div>
    </div>`;
  }).join('') || '<div class="ph"><span class="ph-icon">🍽️</span>Sin tipos de restaurante</div>';
}

async function restRecetaPopulate() {
  await _panRecEnsure();
  const sel = document.getElementById('rest-rec');
  if (!sel) return;
  const recetas = pmOrdenar(_sbRecLista().filter(r => r.code && r.code.startsWith('R-')), 'name');
  const current = sel.value;
  sel.innerHTML = '<option value="">— Sin receta —</option>' +
    recetas.map(r => `<option value="${pmEsc(r.code)}"${r.code === current ? ' selected' : ''}>${pmEsc(r.name)} · ${pmEsc(r.code)}</option>`).join('');
}

// ── Edición (con control de conflicto, igual que galletas) ───────────────────
async function restEdit(id) {
  await _panRecEnsure();
  const p = (G.tiposRestaurante || []).find(x => x.id === id);
  if (!p) return;
  document.querySelectorAll('.rest-edit-form').forEach(el => el.remove());
  const row = document.getElementById('rest-row-' + id);
  if (!row) { restRender(); return; }
  if (!window._reEditUpdatedAt) window._reEditUpdatedAt = {};
  window._reEditUpdatedAt[id] = null;
  if (pmDB.disponible()) {
    await _sbProdEnsureMap();
    const uuidChk = _sbProdMap?.[id];
    if (uuidChk) {
      try { const actual = await pmDB.productos.obtener(uuidChk); window._reEditUpdatedAt[id] = actual?.updated_at || null; }
      catch (e) { console.warn('[pmDB] restEdit — no se pudo leer updated_at:', e.message); }
    }
  }
  const recetas = pmOrdenar(_sbRecLista().filter(r => r.code && r.code.startsWith('R-')), 'name');
  const recOpts = pmPickHTML({ id: 're-rec-' + id, value: p.recetaCod || '', ph: '— Sin receta — (escribí para buscar)', items: recetas.map(r => ({ v: r.code, label: r.name + ' · ' + r.code, orden: r.name })) });
  const inp = 'font-size:12px;padding:4px 7px;background:var(--sf);border:1px solid var(--border);border-radius:6px;color:var(--cream)';
  const form = document.createElement('div');
  form.className = 'rest-edit-form';
  form.style.cssText = 'padding:10px 12px;background:rgba(200,146,42,.06);border-top:1px solid var(--border);display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end';
  form.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:2px;flex:2;min-width:140px">
      <label style="font-size:11px;color:var(--cream2)">Nombre</label>
      <input id="re-nom-${id}" type="text" oninput="pmPrevNombre('re-nom-${id}','re-peso-${id}','re-prev-${id}')" value="${pmEsc(p.nombreBase ?? p.nombre)}" style="${inp}">
      <div id="re-prev-${id}" style="font-size:10px;color:var(--cream2)">Se mostrará como: ${pmEsc(pmNombreProd(p.nombreBase ?? p.nombre, p.peso))}</div>
    </div>
    <div style="display:flex;flex-direction:column;gap:2px;min-width:80px">
      <label style="font-size:11px;color:var(--cream2)">Precio ₡</label>
      <input id="re-pr-${id}" type="number" value="${p.precio || 0}" style="${inp};width:80px">
    </div>
    <div style="display:flex;flex-direction:column;gap:2px;min-width:70px">
      <label style="font-size:11px;color:var(--cream2)">Peso g</label>
      <input id="re-peso-${id}" type="number" oninput="pmPrevNombre('re-nom-${id}','re-peso-${id}','re-prev-${id}')" value="${p.peso || 0}" style="${inp};width:70px">
    </div>
    <div style="display:flex;flex-direction:column;gap:2px;flex:2;min-width:160px">
      <label style="font-size:11px;color:var(--cream2)">Receta</label>
      ${recOpts}
    </div>
    <div style="display:flex;gap:4px;padding-bottom:1px">
      <button class="btn btn-gold btn-sm" onclick="restEditSave('${id}')">💾 Guardar</button>
      <button class="btn btn-out btn-sm" onclick="restEditCancelar()">✕</button>
    </div>`;
  row.after(form);
  document.getElementById('re-nom-' + id)?.focus();
}

function restEditCancelar() { document.querySelectorAll('.rest-edit-form').forEach(el => el.remove()); }

async function restEditSave(id) {
  const p = (G.tiposRestaurante || []).find(x => x.id === id);
  if (!p) return;
  const nom  = document.getElementById('re-nom-' + id)?.value.trim();
  const pr   = parseFloat(document.getElementById('re-pr-' + id)?.value) || 0;
  const peso = parseFloat(document.getElementById('re-peso-' + id)?.value) || 0;
  const rec  = document.getElementById('re-rec-' + id)?.value || '';
  if (!nom) { pmToast('El nombre no puede estar vacío', 'err'); return; }
  if (pmNombreTienePeso(nom)) { pmToast('El nombre no lleva el peso: déjalo solo en el campo Peso g y el sistema lo agrega al nombre', 'err'); return; }

  if (pmDB.disponible()) {
    await _sbProdEnsureMap();
    const uuidChk = _sbProdMap?.[id];
    const stored = window._reEditUpdatedAt?.[id];
    if (uuidChk && stored) {
      try {
        const actual = await pmDB.productos.obtener(uuidChk);
        if (actual && actual.updated_at && actual.updated_at !== stored) {
          pmMostrarConflicto(
            `El tipo de restaurante "${p.nombre}" fue modificado en otro dispositivo o pestaña mientras lo editabas.`,
            () => { restEditCancelar(); restEdit(id); },
            () => { window._reEditUpdatedAt[id] = actual.updated_at; restEditSave(id); }
          );
          return;
        }
      } catch (e) { console.warn('[pmDB] restEditSave — verificación de conflicto falló, se guarda igual:', e.message); }
    }
  }

  pmAplicarNombre(p, nom, peso); p.precio = pr; p.recetaCod = rec;
  pmSave('sistema');
  restRender();
  pmToast('Actualizado ✓');
  if (pmDB.disponible()) {
    _sbProdEnsureMap().then(() => {
      const uuid = _sbProdMap?.[id];
      if (uuid) pmDB.productos.editar(uuid, { nombre: p.nombreBase, precio_full: p.precio, peso_g: p.peso || null, receta_cod: p.recetaCod || null })
        .catch(e => { console.warn('[pmDB] restEditSave sync error:', e.message); pmToast('⚠️ No se sincronizó a Supabase: ' + e.message, 'err'); });
    });
  }
}

// ── Baja (soft delete, como el resto) ────────────────────────────────────────
function restDel(id) {
  if (!confirm('¿Eliminar?')) return;
  G.tiposRestaurante = (G.tiposRestaurante || []).filter(x => x.id !== id);
  pmSave('sistema'); restRender();
  if (pmDB.disponible()) {
    _sbProdEnsureMap().then(() => {
      const uuid = _sbProdMap?.[id];
      if (uuid) pmDB.productos.eliminar(uuid).catch(e => console.warn('[pmDB] restDel sync error:', e.message));
    });
  }
}
