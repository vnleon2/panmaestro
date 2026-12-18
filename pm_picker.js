// ═══════════════════════════════════════════════════════════════
// pm_picker.js — Selector común con buscador (reemplaza al <select> largo)
//
// Por qué: un <select> con ~100 opciones repetido en cada fila hace lenta la
// pantalla y no se puede buscar. Este selector:
//   · muestra un campo de texto; al tocarlo se abre la lista (sin tildes ni
//     mayúsculas, varias palabras, busca en nombre y código);
//   · agrupa y ordena alfabético dentro de cada grupo;
//   · arma el menú SOLO al abrirlo (las filas no cargan opciones);
//   · flechas ↑ ↓, Enter y Esc; al elegir llama a opts.cb(valor).
//
// Uso:
//   pmPickHTML({ id:'mi-sel', items:[{v:'P1', label:'P001 · Ciabatta', grupo:'pan', off:false}],
//                value:'P1', grupos:[{id:'pan', nombre:'🍞 Panes'}], ph:'Buscar…',
//                cb: v => algo(v), vacio:'— Elegí —', disabled:false })
//   → devuelve HTML: <input type=hidden id="mi-sel"> (el valor, igual que un select)
//     + <input id="mi-sel-txt"> (lo que se ve) + el menú.
//   pmPickSet(id, valor)   cambia el valor desde código (sin llamar a cb)
//   pmPickVal(id)          valor actual
// ═══════════════════════════════════════════════════════════════

const _pmPk = {};          // id → { items, value, cb, grupos, vacio, sel }
let _pmPkEstiloOk = false;
const PM_PK_MAX = 150;     // máximo de opciones dibujadas por búsqueda (si hay más, se pide afinar)

function _pmPkEstilo() {
  if (_pmPkEstiloOk) return;
  _pmPkEstiloOk = true;
  const s = document.createElement('style');
  s.textContent = `
  .pmpk{position:relative;width:100%}
  .pmpk input[type=text]{width:100%;box-sizing:border-box}
  .pmpk-m{position:fixed;z-index:9999;max-height:320px;overflow:auto;background:var(--sf,#fff);color:var(--cream,#1A202C);border:1px solid var(--gold,#D69E2E);border-radius:8px;box-shadow:0 8px 24px rgba(0,0,0,.35);display:none;min-width:220px}
  .pmpk-g{position:sticky;top:0;padding:4px 10px;font-size:10px;letter-spacing:.6px;text-transform:uppercase;background:var(--bg,#F1F5F9);color:var(--cream2,#64748B);font-weight:600}
  .pmpk-o{padding:6px 10px;font-size:13px;cursor:pointer}
  .pmpk-o.on,.pmpk-o:hover{background:rgba(214,158,46,.28)}
  .pmpk-o.off{opacity:.45;cursor:not-allowed}
  .pmpk-v{padding:8px 10px;font-size:12px;opacity:.7}
  `;
  document.head.appendChild(s);
}

function _pmPkNorm(t) { return String(t == null ? '' : t).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase(); }
function _pmPkEsc(t) { return String(t == null ? '' : t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }

function pmPickHTML(o) {
  _pmPkEstilo();
  const items = (o.items || []).map(it => Object.assign({}, it, { _n: _pmPkNorm((it.label || '') + ' ' + (it.buscar || '')) }));
  const grupos = o.grupos && o.grupos.length ? o.grupos : [{ id: '', nombre: '' }];
  // orden alfabético dentro de cada grupo (el orden de grupos lo da quien llama)
  items.sort((a, b) => _pmPkNorm(a.orden || a.label).localeCompare(_pmPkNorm(b.orden || b.label), 'es', { numeric: true }));
  _pmPk[o.id] = { items, value: o.value == null ? '' : String(o.value), cb: o.cb || null, grupos, vacio: o.vacio || '', sel: 0, vis: [] };
  const cur = items.find(i => String(i.v) === _pmPk[o.id].value);
  const ph = o.ph || 'Escribí para buscar…';
  const dis = o.disabled ? ' disabled' : '';
  const i = `'${o.id}'`;
  return `<span class="pmpk"><input type="hidden" id="${o.id}" value="${_pmPkEsc(_pmPk[o.id].value)}">` +
    `<input type="text" id="${o.id}-txt" value="${_pmPkEsc(cur ? cur.label : '')}" placeholder="${_pmPkEsc(ph)}" autocomplete="off"${dis}` +
    ` onfocus="pmPkAbrir(${i})" oninput="pmPkFiltrar(${i},this.value)" onkeydown="pmPkTecla(event,${i})" onblur="pmPkCerrar(${i})">` +
    `<div class="pmpk-m" id="${o.id}-m"></div></span>`;
}

function pmPickVal(id) { return _pmPk[id] ? _pmPk[id].value : ''; }

function pmPickSet(id, valor) {
  const p = _pmPk[id]; if (!p) return;
  p.value = valor == null ? '' : String(valor);
  const h = document.getElementById(id), t = document.getElementById(id + '-txt');
  if (h) h.value = p.value;
  const cur = p.items.find(i => String(i.v) === p.value);
  if (t) t.value = cur ? cur.label : '';
}

function _pmPkMenuHTML(p, filtro) {
  const w = _pmPkNorm(filtro).split(/\s+/).filter(Boolean);
  const ok = p.items.filter(i => w.every(x => i._n.includes(x)));
  p.vis = [];
  if (!ok.length) return '<div class="pmpk-v">Nada coincide.</div>';
  let h = '', n = 0, corte = false;
  p.grupos.forEach(g => {
    const lst = ok.filter(i => (i.grupo || '') === g.id);
    if (!lst.length) return;
    if (g.nombre) h += `<div class="pmpk-g">${_pmPkEsc(g.nombre)} · ${lst.length}</div>`;
    for (const it of lst) {
      if (n >= PM_PK_MAX) { corte = true; break; }
      const idx = p.vis.push(it) - 1; n++;
      h += `<div class="pmpk-o${it.off ? ' off' : ''}${idx === p.sel ? ' on' : ''}" data-i="${idx}" onmousedown="event.preventDefault();pmPkElegir('${'%ID%'}',${idx})">${_pmPkEsc(it.label)}${it.off ? _pmPkEsc(it.offTxt || '') : ''}</div>`;
    }
  });
  if (corte) h += `<div class="pmpk-v">Hay más: seguí escribiendo para afinar.</div>`;
  return h;
}

function _pmPkPintar(id, filtro) {
  const p = _pmPk[id], m = document.getElementById(id + '-m'), t = document.getElementById(id + '-txt');
  if (!p || !m || !t) return;
  p.sel = 0;
  m.innerHTML = _pmPkMenuHTML(p, filtro).split('%ID%').join(id);
  // primera opción elegible resaltada
  const k = p.vis.findIndex(i => !i.off);
  p.sel = k;   // -1 si ninguna es elegible: no se resalta nada
  m.querySelectorAll('.pmpk-o.on').forEach(e => e.classList.remove('on'));
  const el = m.querySelector('.pmpk-o[data-i="' + p.sel + '"]'); if (el) el.classList.add('on');
  _pmPkPos(id);
  m.style.display = 'block';
}

// posición fija junto al campo (no se recorta dentro de tablas ni tarjetas).
// Usa el alto VISIBLE (visualViewport): en el celular el teclado tapa la parte de abajo y la lista debe caber arriba o abajo del campo.
function _pmPkPos(id) {
  const m = document.getElementById(id + '-m'), t = document.getElementById(id + '-txt');
  if (!m || !t) return;
  const vv = window.visualViewport;
  const altoVis = vv ? vv.height + vv.offsetTop : window.innerHeight;
  const r = t.getBoundingClientRect();
  const abajo = altoVis - r.bottom, arriba = r.top - (vv ? vv.offsetTop : 0);
  const alto = Math.min(320, m.scrollHeight + 4);
  m.style.left = Math.max(4, Math.min(r.left, window.innerWidth - Math.max(r.width, 220) - 4)) + 'px';
  m.style.width = Math.max(r.width, 220) + 'px';
  if (abajo < alto && arriba > abajo) { m.style.top = ''; m.style.bottom = (window.innerHeight - r.top) + 'px'; m.style.maxHeight = Math.max(120, Math.min(320, arriba - 8)) + 'px'; }
  else { m.style.bottom = ''; m.style.top = r.bottom + 'px'; m.style.maxHeight = Math.max(120, Math.min(320, abajo - 8)) + 'px'; }
}

function pmPkAbrir(id) {
  const t = document.getElementById(id + '-txt'); if (!t) return;
  t.select();
  _pmPkPintar(id, '');            // al abrir se ve toda la lista; al escribir se filtra
}
function pmPkFiltrar(id, txt) { _pmPkPintar(id, txt); }
function pmPkCerrar(id) {
  const p = _pmPk[id], m = document.getElementById(id + '-m'), t = document.getElementById(id + '-txt');
  if (m) m.style.display = 'none';
  if (p && t) {                    // si no eligió nada, vuelve a mostrar lo que tenía
    const cur = p.items.find(i => String(i.v) === p.value);
    t.value = cur ? cur.label : '';
  }
}
function pmPkElegir(id, idx) {
  const p = _pmPk[id]; if (!p) return;
  const it = p.vis[idx];
  if (!it || it.off) return;
  pmPickSet(id, it.v);
  const m = document.getElementById(id + '-m'); if (m) m.style.display = 'none';
  const t = document.getElementById(id + '-txt'); if (t) t.blur();
  if (p.cb) p.cb(String(it.v));
}
function pmPkTecla(ev, id) {
  const p = _pmPk[id], m = document.getElementById(id + '-m');
  if (!p || !m) return;
  const ops = Array.from(m.querySelectorAll('.pmpk-o'));
  const pinta = k => {
    if (!ops.length) return;
    k = Math.max(0, Math.min(ops.length - 1, k));
    ops.forEach(o => o.classList.remove('on'));
    ops[k].classList.add('on'); p.sel = parseInt(ops[k].dataset.i, 10) || 0;
    ops[k].scrollIntoView({ block: 'nearest' });
  };
  const cur = ops.findIndex(o => o.classList.contains('on'));
  if (ev.key === 'ArrowDown') { ev.preventDefault(); if (m.style.display !== 'block') pmPkAbrir(id); else pinta(cur + 1); }
  else if (ev.key === 'ArrowUp') { ev.preventDefault(); pinta(cur - 1); }
  else if (ev.key === 'Enter') { ev.preventDefault(); if (cur >= 0) pmPkElegir(id, parseInt(ops[cur].dataset.i, 10)); }
  else if (ev.key === 'Escape') { pmPkCerrar(id); }
}
// Si la pantalla se desplaza, el menú abierto se cierra (está fijo y quedaría flotando)
// Con el campo enfocado (teclado abierto en el celular) el navegador desplaza la pantalla solo: ahí la lista NO se cierra, se reubica.
window.addEventListener('scroll', e => {
  document.querySelectorAll('.pmpk-m').forEach(m => {
    if (m.style.display !== 'block' || m.contains(e.target)) return;
    const t = document.getElementById(m.id.replace(/-m$/, '-txt'));
    if (t && document.activeElement === t) _pmPkPos(m.id.replace(/-m$/, '')); else m.style.display = 'none';
  });
}, true);
function _pmPkReubicar() {
  document.querySelectorAll('.pmpk-m').forEach(m => { if (m.style.display === 'block') _pmPkPos(m.id.replace(/-m$/, '')); });
}
window.addEventListener('resize', _pmPkReubicar);
if (window.visualViewport) { window.visualViewport.addEventListener('resize', _pmPkReubicar); window.visualViewport.addEventListener('scroll', _pmPkReubicar); }

// ── Ayudante para panes y galletas ─────────────────────────────
// items: [{key,tipo,cod,nombre,recCode}] (como _exItems / _pvItems).
// recOk(it): true si el producto tiene receta ligada (si no, sale deshabilitado).
// porCod: el valor es el código (ordenes) en vez de la key.
const _PM_PK_FAM = [
  { id: 'pan_mm', nombre: '🌾 Pan de masa madre' }, { id: 'pan', nombre: '🍞 Pan' },
  { id: 'boll', nombre: '🥐 Pan dulce y bollería' }, { id: 'galleta', nombre: '🍪 Galletas' }, { id: 'comida', nombre: '🍽️ Comida' }, { id: 'otro', nombre: '📦 Otros' },
];
function pmPickPanes(o) {
  const items = (o.items || []).map(it => {
    const rec = o.recOk ? o.recOk(it) : true;
    let fam = it.tipo === 'galleta' ? 'galleta' : it.tipo === 'restaurante' ? 'comida' : (it.tipo === 'otro' ? 'otro' : 'pan');
    if (typeof _pvClase === 'function' && it.tipo !== 'otro') {
      try {
        const r = (it.recCode && typeof _exRecPorCodigo === 'function') ? _exRecPorCodigo(it.recCode) : null;
        const c = _pvClase(r, { nombre: it.nombre, tipo: it.tipo });
        if (_PM_PK_FAM.some(f => f.id === c)) fam = c;
      } catch (e) { /* si falla la clasificación queda en Pan/Galletas */ }
    }
    return { v: o.porCod ? it.cod : it.key, label: (it.cod ? it.cod + ' · ' : '') + it.nombre, orden: it.nombre,
             grupo: fam, off: !rec, offTxt: ' (sin receta ligada)' };
  });
  return pmPickHTML({ id: o.id, items, value: o.value, cb: o.cb, grupos: _PM_PK_FAM, ph: o.ph || 'Escribí parte del nombre o el código…', vacio: o.vacio, disabled: o.disabled });
}


// ═══════════════════════════════════════════════════════════════
// ORDEN DE PRODUCTOS (código / nombre) — compartido por reportes y matrices
//   pmOrdenGet(clave, defecto)  → 'codigo' | 'nombre' (se recuerda en este navegador)
//   pmOrdenSet(clave, valor)
//   pmOrdenarProds(lista, modo, fCod?, fNom?) → copia ordenada
//   pmOrdenSelHTML(clave, defecto, nombreFuncion) → selector «Ordenar por» (llama nombreFuncion(valor))
// ═══════════════════════════════════════════════════════════════
const PM_ORDEN_LS = 'pm_orden_prod_v1';
function pmOrdenGet(clave, defecto) {
  try { const o = JSON.parse(localStorage.getItem(PM_ORDEN_LS) || '{}'); return o[clave] === 'codigo' || o[clave] === 'nombre' ? o[clave] : defecto; }
  catch (e) { return defecto; }
}
function pmOrdenSet(clave, v) {
  try { const o = JSON.parse(localStorage.getItem(PM_ORDEN_LS) || '{}'); o[clave] = v === 'nombre' ? 'nombre' : 'codigo'; localStorage.setItem(PM_ORDEN_LS, JSON.stringify(o)); } catch (e) { /* sin almacenamiento */ }
}
function pmOrdenarProds(lista, modo, fCod, fNom) {
  const c = fCod || (x => x.codigo), n = fNom || (x => x.nombre);
  const col = (a, b) => String(a || '').localeCompare(String(b || ''), 'es', { numeric: true, sensitivity: 'base' });
  return (lista || []).slice().sort(modo === 'nombre'
    ? (a, b) => col(n(a), n(b)) || col(c(a), c(b))
    : (a, b) => col(c(a), c(b)) || col(n(a), n(b)));
}
function pmOrdenSelHTML(clave, defecto, fn) {
  const v = pmOrdenGet(clave, defecto);
  return `<label style="font-size:12px;display:flex;align-items:center;gap:6px">Ordenar por
    <select onchange="${fn}(this.value)" style="width:auto"><option value="codigo" ${v === 'codigo' ? 'selected' : ''}>Código</option><option value="nombre" ${v === 'nombre' ? 'selected' : ''}>Nombre</option></select></label>`;
}
