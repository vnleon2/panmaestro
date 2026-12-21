// ═══════════════════════════════════════════════════════════
// TOMA RÁPIDA DE PEDIDOS — prefijo `tr`
// Opción aparte dentro de Pedidos (menú → ⚡ Toma rápida). Pensada para un agente
// que SOLO toma pedidos: pantalla grande, pocos toques y SIN precios (el precio se
// le informa al cliente por teléfono, aparte).
//
// No modifica ningún módulo existente. Crea el pedido igual que «Pedidos → Pan»
// (mismo objeto en G.pedidosPan, mismo número PAN-…, mismas tablas pedidos y
// pedido_lineas, precio congelado al tomarlo), así que el pedido aparece en esa
// lista y sigue el mismo camino (modificar, anular, producir, cobrar).
// Solo LEE de otros módulos: G.tiposPan, G.tiposRestaurante (Comida: hallacas…), G.estados, _sbCliCache, pmDB, helpers pm*.
// ═══════════════════════════════════════════════════════════

const _tr = {
  cli: null,          // cliente del maestro elegido (o null = nombre libre)
  tel: '',            // teléfono digitado
  nombre: '',         // nombre digitado (o lo que sea)
  entrega: '',        // fecha de entrega ISO (obligatoria)
  cat: 'all',         // categoría de mercadeo seleccionada
  sort: 'code',       // 'code' | 'name'
  q: '',              // búsqueda de pan
  qty: {},            // código de pan → cantidad
  pick: null,         // pan que se está cantidando
  pickQty: '',
  guardando: false,
  nota: '',           // nota del pedido
  canal: 'Teléfono',  // por dónde entró
  agente: '',         // quién toma el pedido (se recuerda en este equipo)
  ultimo: null,       // último pedido guardado (para la confirmación)
  catPorCodigo: null, // código de pan → { nombre, orden } (categoría de mercadeo)
  armado: false
};
const TR_PINS_KEY = 'pm_tr_pins';
const TR_RAPIDOS = [1, 2, 3, 6, 12, 24];
const TR_AGENTE_KEY = 'pm_tr_agente';
const TR_CAP_KEY = 'pm_cap_dia';   // límite diario de unidades (opcional)
try { _tr.agente = localStorage.getItem(TR_AGENTE_KEY) || ''; } catch (e) { /* sin almacenamiento */ }

// Catálogo de la toma rápida: panes + Comida del módulo Restaurante (hallacas…). Un pedido de Pan
// también puede llevar platos de Restaurante (igual que «Pedidos → Pan»), así que se ofrecen juntos.
function trCatalogo() { return [...(G.tiposPan || []), ...(G.tiposRestaurante || [])]; }

// Último pedido (no anulado) de un cliente del maestro, para «Repetir último pedido».
function trUltimoDe(cli) {
  if (!cli || !cli.id) return null;
  const l = (G.pedidosPan || []).filter(p => p.cliId === cli.id && !p.anulado && (p.lineas || []).length);
  l.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  return l[0] || null;
}
function trRepetir() {
  const u = trUltimoDe(_tr.cli);
  if (!u) return;
  _tr.qty = {};
  u.lineas.forEach(x => { if (trCatalogo().find(t => t.id === x.pid)) _tr.qty[x.pid] = (_tr.qty[x.pid] || 0) + (Number(x.cant) || 0); });
  trRenderResumen();
  pmToast('Copié el último pedido (' + pmFmtDate(u.date) + '); ajusta lo que haga falta');
}
function trSetDato(k, v) {
  _tr[k] = String(v || '').trim().slice(0, 300);
  if (k === 'agente') { try { localStorage.setItem(TR_AGENTE_KEY, _tr.agente); } catch (e) { /* sin almacenamiento */ } }
}

// ── utilidades ──────────────────────────────────────────────
function trEl(id) { return document.getElementById(id); }
function trDigitos(s) { return String(s == null ? '' : s).replace(/\D/g, ''); }
function trUnidades() { return Object.values(_tr.qty).reduce((a, n) => a + (n > 0 ? n : 0), 0); }
function trFechaLbl(iso) {
  if (!iso) return '—';
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('es-VE', { weekday: 'short', day: 'numeric', month: 'short' });
}
function trPins() {
  try { return JSON.parse(localStorage.getItem(TR_PINS_KEY) || '[]'); } catch (e) { return []; }
}
function trGuardarPins(arr) {
  try { localStorage.setItem(TR_PINS_KEY, JSON.stringify(arr)); } catch (e) { /* sin almacenamiento: no pasa nada */ }
}
function trClientes() { return (typeof _sbCliCache !== 'undefined' && _sbCliCache) || G.clientesCache || []; }

// Nombre que se guarda en el pedido: el cliente del maestro, o lo escrito (con el teléfono si lo dio).
function trNombreFinal() {
  if (_tr.cli) return _tr.cli.nombre;
  const n = _tr.nombre.trim(), t = _tr.tel.trim();
  if (n && t) return n + ' · ' + t;
  return n || t;
}

// ── carga de datos de apoyo ─────────────────────────────────
async function trCargarDatos() {
  // La Comida (hallacas) vive en G.tiposRestaurante: si aún no se cargó, se trae de Supabase.
  try { if (!(G.tiposRestaurante || []).length && typeof restCargarSb === 'function') await restCargarSb(); } catch (e) { console.warn('[tr] restaurante:', e.message); }
  try { if (!(typeof _sbCliCache !== 'undefined' && _sbCliCache)) await _sbCliCargar(); } catch (e) { console.warn('[tr] clientes:', e.message); }
  if (_tr.catPorCodigo || !pmDB.disponible()) return;
  try {
    const [cats, rel] = await Promise.all([pmDB.get('categorias', { activo: true }), pmDB.get('producto_categoria')]);
    await _sbProdEnsureMap();
    const catPorId = {};
    (cats || []).forEach(c => { catPorId[c.id] = c; });
    const mapa = {};
    (rel || []).forEach(r => {
      const cod = (_sbProdMapInv || {})[r.producto_id], c = catPorId[r.categoria_id];
      if (cod && c) mapa[cod] = { nombre: c.nombre, orden: c.orden || 0 };
    });
    _tr.catPorCodigo = mapa;
  } catch (e) { console.warn('[tr] categorías:', e.message); }
}

// ── lista de panes (categoría primero, luego código o nombre) ──
function trPanes() {
  const cat = c => (_tr.catPorCodigo && _tr.catPorCodigo[c.id]) || { nombre: 'Sin categoría', orden: 9999 };
  const cmp = _tr.sort === 'name'
    ? (a, b) => a.nombre.localeCompare(b.nombre, 'es')
    : (a, b) => String(a.id).localeCompare(String(b.id), 'es', { numeric: true });
  return trCatalogo().map(p => ({ p, cat: cat(p) }))
    .sort((a, b) => (a.cat.orden - b.cat.orden) || a.cat.nombre.localeCompare(b.cat.nombre, 'es') || cmp(a.p, b.p));
}
function trCoincide(p) {
  const palabras = _tr.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!palabras.length) return true;
  const heno = (p.nombre + ' ' + p.id).toLowerCase();
  return palabras.every(w => heno.includes(w));
}

// ── armado de la pantalla (una sola vez) ────────────────────
const TR_INPUT = 'width:100%;box-sizing:border-box;height:60px;font-size:22px;padding:0 16px;border-radius:10px';
const TR_BTN = 'min-height:56px;padding:0 20px;font-size:18px;font-weight:600;border-radius:10px;cursor:pointer;white-space:normal;max-width:100%';

function trInit() {
  const raiz = trEl('tr-root');
  if (!raiz) return;
  if (!_tr.armado) {
    if (!_tr.entrega) _tr.entrega = pmHoy();
    // En el celular no se muestra la lista de cuadros: se escribe el nombre y se escoge de las sugerencias.
    if (!document.getElementById('tr-estilo-cel')) {
      const st = document.createElement('style');
      st.id = 'tr-estilo-cel';
      st.textContent = '.tr-solo-cel{display:none}@media (max-width:760px){.tr-solo-pc{display:none!important}.tr-solo-cel{display:block}}';
      document.head.appendChild(st);
    }
    raiz.innerHTML = `
    <div style="display:flex;flex-wrap:wrap;gap:16px;align-items:flex-start">
      <div style="flex:999 1 560px;min-width:0;display:flex;flex-direction:column;gap:16px">

        <div class="card">
          <div class="ctitle" style="font-size:20px">1. ¿Quién llama?</div>
          <label style="font-size:14px">Teléfono del cliente (si lo da)</label>
          <input type="tel" id="tr-tel" inputmode="tel" autocomplete="off" placeholder="Ej.: 7056 5587" oninput="trTel(this.value)" style="${TR_INPUT}">
          <div id="tr-cli-res" style="margin:8px 0"></div>
          <label style="font-size:14px">Nombre (o lo que sea)</label>
          <input type="text" id="tr-nom" autocomplete="off" placeholder="Escribe el nombre si no dio teléfono" oninput="trNom(this.value)" style="${TR_INPUT}">
          <div id="tr-cli-nom-res" style="margin:8px 0"></div>
          <div id="tr-cli-frec"></div>
        </div>

        <div class="card">
          <div class="ctitle" style="font-size:20px">2. ¿Para cuándo lo quiere? <span style="font-size:12px;font-weight:400;color:var(--cream2)">(obligatoria)</span></div>
          <div id="tr-fechas" style="display:flex;flex-wrap:wrap;gap:10px;align-items:center"></div>
        </div>

        <div class="card">
          <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between">
            <div class="ctitle" style="font-size:20px;margin:0">3. ¿Qué panes pide?</div>
            <div class="tr-solo-pc" style="display:flex;gap:8px;align-items:center"><span style="font-size:13px;color:var(--cream2)">Ordenar:</span>
              <button id="tr-s-code" class="btn btn-out" onclick="trSort('code')" style="min-height:44px">Por código</button>
              <button id="tr-s-name" class="btn btn-out" onclick="trSort('name')" style="min-height:44px">Por nombre</button></div>
          </div>
          <label style="font-size:14px;margin-top:10px">Buscar pan por nombre o código</label>
          <input type="text" id="tr-q" autocomplete="off" placeholder="Ej.: piñita, P020, jamón" oninput="trQ(this.value)" onkeydown="trQKey(event)" style="${TR_INPUT}">
          <div id="tr-pick"></div>
          <div id="tr-sugg"></div>
          <div class="tr-solo-cel" id="tr-hint-cel" style="margin:12px 0;font-size:15px;color:var(--cream2)">Escribe el nombre del pan (o su código) y toca el que quieras para indicar la cantidad.</div>
          <div id="tr-cats" class="tr-solo-pc" style="display:flex;flex-wrap:wrap;gap:8px;margin:12px 0"></div>
          <div id="tr-grid" class="tr-solo-pc" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:12px"></div>
        </div>
      </div>

      <div id="tr-resumen" class="card" style="flex:1 1 340px;min-width:0"></div>
    </div>`;
    _tr.armado = true;
  }
  trRenderTodo();
  trCargarDatos().then(() => { trRenderCliFrec(); trRenderProd(); });
}

function trRenderTodo() {
  trRenderCliRes(); trRenderCliFrec(); trRenderFechas(); trRenderProd(); trRenderResumen();
}

// ── 1. cliente ──────────────────────────────────────────────
function trTel(v) {
  _tr.tel = v;
  if (_tr.cli && trDigitos(_tr.cli.telefono) !== trDigitos(v)) _tr.cli = null;
  trRenderCliRes(); trRenderResumen();
}
function trNom(v) {
  _tr.nombre = v;
  if (_tr.cli && _tr.cli.nombre !== v) _tr.cli = null;
  trRenderCliRes(); trRenderResumen();
}
function trElegirCli(id) {
  const c = trClientes().find(x => String(x.id) === String(id));
  if (!c) return;
  _tr.cli = c; _tr.nombre = c.nombre;
  if (c.telefono) _tr.tel = c.telefono;
  const n = trEl('tr-nom'), t = trEl('tr-tel');
  if (n) n.value = c.nombre;
  if (t && c.telefono) t.value = c.telefono;
  trRenderCliRes(); trRenderCliFrec(); trRenderResumen();
}
function trBtnCli(c) {
  return `<button class="btn btn-out" data-id="${pmEsc(c.id)}" onclick="trElegirCli(this.dataset.id)" style="${TR_BTN};text-align:left">
    ${pmEsc(c.nombre)}<span style="display:block;font-size:12px;font-weight:400;color:var(--cream2)">${pmEsc(c.codigo || '')}${c.telefono ? ' · ' + pmEsc(c.telefono) : ''}</span></button>`;
}
function trRenderCliRes() {
  const res = trEl('tr-cli-res'), resNom = trEl('tr-cli-nom-res');
  if (!res || !resNom) return;
  if (_tr.cli) {
    res.innerHTML = `<div style="padding:12px 16px;border-radius:10px;border:2px solid var(--gold);font-size:18px">✓ Cliente del maestro: <b>${pmEsc(_tr.cli.nombre)}</b> <span style="color:var(--cream2);font-size:13px">${pmEsc(_tr.cli.codigo || '')}</span></div>`;
    resNom.innerHTML = '';
    return;
  }
  const d = trDigitos(_tr.tel);
  if (d.length >= 4) {
    const hits = trClientes().filter(c => { const cd = trDigitos(c.telefono); return cd && (cd.endsWith(d) || cd.includes(d)); }).slice(0, 5);
    res.innerHTML = hits.length
      ? `<div style="font-size:13px;color:var(--cream2);margin-bottom:6px">Clientes con ese número:</div><div style="display:flex;flex-wrap:wrap;gap:8px">${hits.map(trBtnCli).join('')}</div>`
      : `<div style="font-size:14px;color:var(--cream2)">Ese número no está en la base. Escribe el nombre abajo y el pedido se guarda con el teléfono.</div>`;
  } else {
    res.innerHTML = '';
  }
  const n = _tr.nombre.trim().toLowerCase();
  if (n.length >= 2 && d.length < 4) {
    const hits = trClientes().filter(c => String(c.nombre || '').toLowerCase().includes(n)).slice(0, 5);
    resNom.innerHTML = hits.length
      ? `<div style="font-size:13px;color:var(--cream2);margin-bottom:6px">¿Es alguno de estos? (si no, sigue escribiendo y se guarda tal cual)</div><div style="display:flex;flex-wrap:wrap;gap:8px">${hits.map(trBtnCli).join('')}</div>`
      : '';
  } else {
    resNom.innerHTML = '';
  }
  // Nombre + teléfono que no están en la base → se puede guardar como cliente nuevo (un toque)
  if (!_tr.cli && n.length >= 2 && d.length >= 7 && !trClientes().some(c => { const cd = trDigitos(c.telefono); return cd && cd.slice(-8) === d.slice(-8); })) {
    resNom.innerHTML += `<button class="btn btn-out" onclick="trCrearCliente()" style="min-height:56px;font-size:16px;margin-top:8px">➕ Guardar a ${pmEsc(_tr.nombre.trim())} como cliente nuevo</button>`;
  }
}
// Crea el cliente en el maestro (código CLI-#### siguiente) y lo deja elegido.
async function trCrearCliente() {
  const nom = _tr.nombre.trim(), tel = _tr.tel.trim();
  if (nom.length < 2 || trDigitos(tel).length < 7) { pmToast('Faltan el nombre y el teléfono del cliente', 'err'); return; }
  if (!pmDB.disponible()) { pmToast('Sin conexión: no se puede crear el cliente ahora', 'err'); return; }
  for (let intento = 1; intento <= 3; intento++) {
    try {
      const lista = (typeof _sbCliCargar === 'function') ? await _sbCliCargar() : trClientes();
      const max = (lista || []).reduce((m, c) => { const x = /^CLI-(\d+)$/.exec(c.codigo || ''); return x ? Math.max(m, Number(x[1])) : m; }, 0);
      const cod = 'CLI-' + String(max + 1).padStart(4, '0');
      const rows = await pmDB.clientes.crear({ codigo: cod, nombre: nom, tipo: 'regular', telefono: tel, condicion_pago: 'contado', activo: true });
      const c = rows && rows[0];
      if (!c) throw new Error('no se creó el cliente');
      if (typeof _sbCliCache !== 'undefined' && !_sbCliCache.some(x => x.id === c.id)) _sbCliCache.push(c);
      pmToast('Cliente ' + cod + ' creado ✓', 'ok');
      trElegirCli(c.id);
      return;
    } catch (e) {
      if (intento >= 3 || !/duplicate|unique|23505|ya existe/i.test(e.message)) { pmToast('No se pudo crear el cliente: ' + e.message, 'err', 6000); return; }
    }
  }
}
// Frecuentes: fijados (⭐) primero, luego los que más han pedido en los últimos 60 días (según los pedidos de pan cargados).
function trFrecuentes() {
  const desde = pmSumarDias(pmHoy(), -60);
  const cuenta = {};
  (G.pedidosPan || []).forEach(p => {
    if (!p.cli || String(p.date || '') < desde) return;
    const clave = p.cliNom || p.cli;
    const k = String(clave).trim();
    if (!k) return;
    const e = cuenta[k] || (cuenta[k] = { nombre: k, cliId: p.cliId || '', n: 0 });
    e.n++;
    if (p.cliId) e.cliId = p.cliId;
  });
  const pins = trPins();
  pins.forEach(nom => { if (!cuenta[nom]) cuenta[nom] = { nombre: nom, cliId: '', n: 0 }; });
  return Object.values(cuenta)
    .map(e => ({ ...e, pin: pins.includes(e.nombre) }))
    .sort((a, b) => (b.pin - a.pin) || (b.n - a.n) || a.nombre.localeCompare(b.nombre, 'es'))
    .slice(0, 8);
}
function trRenderCliFrec() {
  const box = trEl('tr-cli-frec');
  if (!box) return;
  const f = trFrecuentes();
  if (!f.length) { box.innerHTML = ''; return; }
  box.innerHTML = `<div style="font-size:13px;color:var(--cream2);margin:6px 0">Clientes frecuentes (últimos 60 días). La estrella fija un cliente de primero.</div>
    <div style="display:flex;flex-wrap:wrap;gap:10px">${f.map(c => {
      const on = _tr.cli ? _tr.cli.nombre === c.nombre : _tr.nombre === c.nombre;
      return `<div style="display:flex;border:2px solid ${on ? 'var(--gold)' : 'var(--border)'};border-radius:10px;overflow:hidden">
        <button class="btn btn-out" data-n="${pmEsc(c.nombre)}" data-id="${pmEsc(c.cliId)}" onclick="trElegirFrec(this.dataset.n,this.dataset.id)" style="${TR_BTN};border:0;border-radius:0;text-align:left">${pmEsc(c.nombre)}<span style="display:block;font-size:11px;font-weight:400;color:var(--cream2)">${c.pin ? 'Fijado · ' : ''}${c.n} ${c.n === 1 ? 'pedido' : 'pedidos'}</span></button>
        <button class="btn btn-out" aria-label="${c.pin ? 'Quitar de fijados' : 'Fijar'} a ${pmEsc(c.nombre)}" data-n="${pmEsc(c.nombre)}" onclick="trPin(this.dataset.n)" style="min-width:48px;border:0;border-left:1px solid var(--border);border-radius:0;font-size:22px">${c.pin ? '★' : '☆'}</button>
      </div>`;
    }).join('')}</div>`;
}
function trElegirFrec(nombre, cliId) {
  const c = cliId ? trClientes().find(x => String(x.id) === String(cliId)) : trClientes().find(x => x.nombre === nombre);
  if (c) { trElegirCli(c.id); return; }
  _tr.cli = null; _tr.nombre = nombre; _tr.tel = '';
  const n = trEl('tr-nom'), t = trEl('tr-tel');
  if (n) n.value = nombre;
  if (t) t.value = '';
  trRenderCliRes(); trRenderCliFrec(); trRenderResumen();
}
function trPin(nombre) {
  const pins = trPins(), i = pins.indexOf(nombre);
  if (i >= 0) pins.splice(i, 1); else pins.push(nombre);
  trGuardarPins(pins);
  trRenderCliFrec();
}

// ── 2. fecha de entrega ─────────────────────────────────────
function trFecha(iso) { _tr.entrega = iso; trRenderFechas(); trRenderResumen(); }
function trRenderFechas() {
  const box = trEl('tr-fechas');
  if (!box) return;
  const hoy = pmHoy();
  const dias = [['Hoy', 0], ['Mañana', 1], ['Pasado mañana', 2]];
  box.innerHTML = dias.map(([t, n]) => {
    const iso = pmSumarDias(hoy, n), on = _tr.entrega === iso;
    return `<button class="btn ${on ? 'btn-gold' : 'btn-out'}" data-f="${iso}" onclick="trFecha(this.dataset.f)" style="min-height:64px;padding:6px 22px;text-align:center"><b style="display:block;font-size:18px">${t}</b><span style="font-size:13px;font-weight:400">${trFechaLbl(iso)}</span></button>`;
  }).join('') + `<label for="tr-fecha-otra" style="font-size:14px;margin:0 4px 0 10px">Otra fecha</label>
    <input type="date" id="tr-fecha-otra" value="${pmEsc(_tr.entrega)}" min="${hoy}" oninput="trFecha(this.value)" style="height:60px;font-size:18px;padding:0 12px;border-radius:10px">
    <div id="tr-carga" style="width:100%;font-size:14px;margin-top:6px"></div>`;
  trRenderCarga();
}
// Cuánto lleva ya ese día de entrega (pan + galletas + comercial, sin anulados) y aviso si pasa el límite.
function trRenderCarga() {
  const el = trEl('tr-carga');
  if (!el || !_tr.entrega) return;
  const c = pvCargaDia(_tr.entrega);
  let cap = 0; try { cap = Number(localStorage.getItem(TR_CAP_KEY)) || 0; } catch (e) { /* sin almacenamiento */ }
  const nuevo = trUnidades();
  const total = c.unidades + nuevo;
  const pasa = cap > 0 && total > cap;
  el.style.color = pasa ? 'var(--red)' : 'var(--cream2)';
  el.innerHTML = `📦 Ese día ya lleva <b>${c.pedidos}</b> pedido(s) · <b>${c.unidades}</b> unidades${nuevo ? ` (con este pedido: <b>${total}</b>)` : ''}`
    + (cap > 0 ? ` · límite ${cap}${pasa ? ' — <b>⚠️ se pasa del límite, avisa antes de prometer</b>' : ''}` : '')
    + ` · <a href="#" onclick="trFijarLimite();return false" style="color:var(--gold)">${cap > 0 ? 'cambiar límite' : 'fijar límite diario'}</a>`;
}
async function trFijarLimite() {
  let actual = 0; try { actual = Number(localStorage.getItem(TR_CAP_KEY)) || 0; } catch (e) { /* */ }
  const d = await pmDialogo({ titulo: 'Límite diario', info: 'Unidades (panes + galletas) a partir de las cuales avisa al tomar pedidos. Vacío o 0 para quitarlo.', ok: 'Guardar', campos: [{ id: 'n', label: 'Unidades por día', tipo: 'numero', valor: actual || '' }] });
  if (!d) return;
  const n = Math.max(0, Math.round(d.n || 0));
  try { localStorage.setItem(TR_CAP_KEY, String(n)); } catch (e) { /* */ }
  trRenderCarga();
}

// ── 3. panes ────────────────────────────────────────────────
function trSort(s) { _tr.sort = s; trRenderProd(); }
function trCat(c) { _tr.cat = c; trRenderProd(); }
function trQ(v) { _tr.q = v; _tr.pick = null; trRenderProd(); }
function trSugeridos() {
  const q = _tr.q.trim().toLowerCase();
  if (!q) return [];
  return trPanes().filter(x => trCoincide(x.p))
    .sort((a, b) => {
      const ea = (a.p.nombre.toLowerCase().startsWith(q) || String(a.p.id).toLowerCase().startsWith(q)) ? 0 : 1;
      const eb = (b.p.nombre.toLowerCase().startsWith(q) || String(b.p.id).toLowerCase().startsWith(q)) ? 0 : 1;
      return ea - eb;
    }).slice(0, 6).map(x => x.p);
}
function trQKey(e) {
  if (e.key !== 'Enter') return;
  e.preventDefault();
  const s = trSugeridos();
  if (s.length) trPick(s[0].id);
}
function trPick(codigo) {
  _tr.pick = codigo; _tr.pickQty = '';
  trRenderProd();
  const inp = trEl('tr-cant');
  if (inp) inp.focus();
}
function trPickCant(v) {
  _tr.pickQty = v;
  const b = trEl('tr-pick-ok');
  if (b) { const ok = parseInt(v, 10) > 0; b.disabled = !ok; b.style.opacity = ok ? '1' : '.5'; }
}
function trPickRapido(n) {
  _tr.pickQty = String(n);
  const inp = trEl('tr-cant');
  if (inp) inp.value = String(n);
  trPickCant(String(n));
}
function trPickKey(e) {
  if (e.key === 'Enter') { e.preventDefault(); trPickOk(); }
}
function trPickOk() {
  const n = parseInt(_tr.pickQty, 10);
  if (!(n > 0) || !_tr.pick) return;
  _tr.qty[_tr.pick] = (_tr.qty[_tr.pick] || 0) + n;
  _tr.pick = null; _tr.pickQty = ''; _tr.q = '';
  const q = trEl('tr-q');
  if (q) { q.value = ''; q.focus(); }
  trRenderProd(); trRenderResumen();
}
function trPickCancel() { _tr.pick = null; _tr.pickQty = ''; trRenderProd(); }
function trMas(codigo) { _tr.qty[codigo] = (_tr.qty[codigo] || 0) + 1; trRenderProd(); trRenderResumen(); }
function trMenos(codigo) {
  const n = (_tr.qty[codigo] || 0) - 1;
  if (n > 0) _tr.qty[codigo] = n; else delete _tr.qty[codigo];
  trRenderProd(); trRenderResumen();
}
function trQuitar(codigo) { delete _tr.qty[codigo]; trRenderProd(); trRenderResumen(); }

function trRenderProd() {
  const grid = trEl('tr-grid');
  if (!grid) return;
  const sc = trEl('tr-s-code'), sn = trEl('tr-s-name');
  if (sc) sc.className = 'btn ' + (_tr.sort === 'code' ? 'btn-gold' : 'btn-out');
  if (sn) sn.className = 'btn ' + (_tr.sort === 'name' ? 'btn-gold' : 'btn-out');
  const todos = trPanes();

  // cantidad: recuadro grande para el pan escogido
  const pick = trEl('tr-pick');
  const pp = _tr.pick ? trCatalogo().find(x => x.id === _tr.pick) : null;
  if (pick) {
    pick.innerHTML = pp ? `<div style="margin:12px 0;padding:16px;border:3px solid var(--gold);border-radius:12px;display:flex;flex-direction:column;gap:12px">
      <div style="font-size:13px;color:var(--cream2)">${pmEsc(pp.id)}</div>
      <div style="font-size:26px;font-weight:700">${pmEsc(pp.nombre)}</div>
      <label for="tr-cant" style="font-size:16px;margin:0">¿Cuántos? ${(_tr.qty[pp.id] || 0) > 0 ? `<span style="color:var(--cream2)">(ya lleva ${_tr.qty[pp.id]} en el pedido)</span>` : ''}</label>
      <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center">
        <input type="number" id="tr-cant" inputmode="numeric" min="1" placeholder="0" value="${pmEsc(_tr.pickQty)}" oninput="trPickCant(this.value)" onkeydown="trPickKey(event)" style="width:150px;height:76px;font-size:44px;text-align:center;font-weight:700;border-radius:12px">
        ${TR_RAPIDOS.map(n => `<button class="btn btn-out" onclick="trPickRapido(${n})" style="min-height:64px;min-width:68px;font-size:24px;font-weight:700">${n}</button>`).join('')}
      </div>
      <div style="display:flex;flex-wrap:wrap;gap:10px">
        <button id="tr-pick-ok" class="btn btn-gold" onclick="trPickOk()" ${parseInt(_tr.pickQty, 10) > 0 ? '' : 'disabled'} style="min-height:64px;padding:0 28px;font-size:20px;font-weight:700;opacity:${parseInt(_tr.pickQty, 10) > 0 ? '1' : '.5'}">Agregar al pedido</button>
        <button class="btn btn-out" onclick="trPickCancel()" style="min-height:64px;font-size:16px">Cambiar pan</button>
      </div></div>` : '';
  }

  // sugerencias mientras escribe
  const sug = trEl('tr-sugg');
  if (sug) {
    const s = pp ? [] : trSugeridos();
    sug.innerHTML = s.length ? `<div style="margin:12px 0;padding:10px;border:2px solid var(--gold);border-radius:12px">
      <div style="font-size:13px;color:var(--cream2);margin-bottom:6px">Toca el pan para indicar la cantidad (o presiona Enter para escoger el primero)</div>
      ${s.map(p => `<button class="btn btn-out" data-c="${pmEsc(p.id)}" onclick="trPick(this.dataset.c)" style="display:flex;width:100%;justify-content:space-between;align-items:center;gap:10px;min-height:64px;margin-bottom:6px;text-align:left;font-size:19px;white-space:normal">
        <span style="min-width:0;flex:1"><span style="font-size:12px;color:var(--cream2)">${pmEsc(p.id)}</span><br><b>${pmEsc(p.nombre)}</b></span>
        <span style="white-space:nowrap;font-size:15px">${(_tr.qty[p.id] || 0) > 0 ? _tr.qty[p.id] + ' en el pedido · ' : ''}+ Agregar</span></button>`).join('')}</div>` : '';
  }

  // categorías (píldoras con unidades)
  const catsBox = trEl('tr-cats');
  if (catsBox) {
    const nombres = [], vistos = {};
    todos.forEach(x => { if (!vistos[x.cat.nombre]) { vistos[x.cat.nombre] = 1; nombres.push(x.cat.nombre); } });
    const unid = c => todos.filter(x => c === 'all' || x.cat.nombre === c).reduce((a, x) => a + (_tr.qty[x.p.id] || 0), 0);
    catsBox.innerHTML = ['all'].concat(nombres).map(c => {
      const u = unid(c), on = _tr.cat === c;
      return `<button class="btn ${on ? 'btn-gold' : 'btn-out'}" data-c="${pmEsc(c)}" onclick="trCat(this.dataset.c)" style="${TR_BTN}">${c === 'all' ? 'Todos' : pmEsc(c)}${u > 0 ? ` <span style="margin-left:6px;padding:1px 8px;border-radius:999px;background:var(--gold);color:#000;font-size:13px">${u}</span>` : ''}</button>`;
    }).join('');
  }

  // tarjetas
  const vis = todos.filter(x => (_tr.cat === 'all' || x.cat.nombre === _tr.cat) && trCoincide(x.p));
  grid.innerHTML = vis.length ? vis.map(({ p, cat }) => {
    const n = _tr.qty[p.id] || 0;
    return `<div style="border:${n > 0 ? '3px solid var(--gold)' : '2px solid var(--border)'};border-radius:12px;padding:12px;display:flex;flex-direction:column;gap:10px">
      <div style="display:flex;justify-content:space-between;gap:8px;font-size:12px;color:var(--cream2)"><span>${pmEsc(p.id)}</span><span>${pmEsc(cat.nombre)}</span></div>
      <div style="font-size:19px;font-weight:700;line-height:1.2;min-height:46px">${pmEsc(p.nombre)}</div>
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
        <button class="btn btn-out" aria-label="Quitar uno" data-c="${pmEsc(p.id)}" onclick="trMenos(this.dataset.c)" style="width:60px;height:60px;font-size:32px;${n === 0 ? 'opacity:.35' : ''}">−</button>
        <b style="flex:1;text-align:center;font-size:36px;${n > 0 ? 'color:var(--gold)' : 'color:var(--cream2)'}">${n}</b>
        <button class="btn btn-gold" aria-label="Agregar uno" data-c="${pmEsc(p.id)}" onclick="trMas(this.dataset.c)" style="width:60px;height:60px;font-size:32px">+</button>
      </div></div>`;
  }).join('') : '<div style="padding:24px;text-align:center;color:var(--cream2)">No hay panes con esa búsqueda.</div>';
}

// ── resumen y guardado ──────────────────────────────────────
function trRenderResumen() {
  const box = trEl('tr-resumen');
  if (!box) return;
  trRenderCarga();
  if (_tr.ultimo) {
    const u = _tr.ultimo;
    box.innerHTML = `<div class="ctitle" style="font-size:22px">✓ Pedido guardado</div>
      <div style="font-size:20px;margin:8px 0">N.º <b>${pmEsc(u.num || 'se asigna al sincronizar')}</b></div>
      <div style="font-size:17px">${pmEsc(u.cli)}</div>
      <div style="font-size:17px;margin-bottom:8px">${u.unidades} panes para ${pmEsc(trFechaLbl(u.entrega))}</div>
      ${u.aviso ? `<div style="font-size:13px;color:var(--red);margin-bottom:8px">${pmEsc(u.aviso)}</div>` : ''}
      <div style="font-size:13px;color:var(--cream2);margin-bottom:14px">Recuerda informarle el precio al cliente por teléfono. El pedido se modifica o se anula desde Pedidos → Pan.</div>
      <button class="btn btn-gold" onclick="trNuevo()" style="width:100%;min-height:72px;font-size:22px;font-weight:700">Tomar otro pedido</button>`;
    return;
  }
  const lineas = trPanes().filter(x => (_tr.qty[x.p.id] || 0) > 0);
  const cli = trNombreFinal();
  const listo = !!cli && !!_tr.entrega && lineas.length > 0;
  const falta = !cli ? 'Falta el nombre o el teléfono del cliente.' : !_tr.entrega ? 'Falta la fecha de entrega.' : !lineas.length ? 'Falta agregar al menos un pan.' : 'Listo para guardar.';
  box.innerHTML = `<div class="ctitle" style="font-size:20px">Pedido en curso</div>
    <div style="font-size:16px;line-height:1.6"><span style="color:var(--cream2)">Cliente: </span><b>${pmEsc(cli || 'sin indicar')}</b><br><span style="color:var(--cream2)">Entrega: </span><b>${pmEsc(trFechaLbl(_tr.entrega))}</b></div>
    <div style="border-top:1px solid var(--border);margin:10px 0"></div>
    ${(!lineas.length && trUltimoDe(_tr.cli)) ? `<button class="btn btn-out" onclick="trRepetir()" style="width:100%;min-height:60px;font-size:18px;margin-bottom:10px">↻ Repetir el último pedido de ${pmEsc(_tr.cli.nombre)}</button>` : ''}
    ${lineas.length ? lineas.map(({ p }) => `<div style="border:1px solid var(--border);border-radius:10px;padding:10px;margin-bottom:8px">
      <div style="font-weight:600;font-size:16px;margin-bottom:6px">${pmEsc(p.nombre)}</div>
      <div style="display:flex;align-items:center;gap:8px">
        <button class="btn btn-out" aria-label="Quitar uno" data-c="${pmEsc(p.id)}" onclick="trMenos(this.dataset.c)" style="width:52px;height:52px;font-size:26px">−</button>
        <b style="min-width:48px;text-align:center;font-size:28px;color:var(--gold)">${_tr.qty[p.id]}</b>
        <button class="btn btn-gold" aria-label="Agregar uno" data-c="${pmEsc(p.id)}" onclick="trMas(this.dataset.c)" style="width:52px;height:52px;font-size:26px">+</button>
        <span style="flex:1"></span>
        <button class="btn btn-out" data-c="${pmEsc(p.id)}" onclick="trQuitar(this.dataset.c)" style="min-height:52px">Quitar</button>
      </div></div>`).join('') : '<div style="padding:16px 4px;color:var(--cream2);font-size:15px">Aún no hay panes. Toca + en el pan que pida el cliente.</div>'}
    <div style="border-top:1px solid var(--border);margin:10px 0"></div>
    <div style="display:flex;justify-content:space-between;font-size:18px"><span>Total de panes</span><b style="font-size:26px">${trUnidades()}</b></div>
    <div style="display:flex;justify-content:space-between;font-size:14px;color:var(--cream2);margin-bottom:12px"><span>Productos distintos</span><b>${lineas.length}</b></div>
    <div style="display:flex;flex-direction:column;gap:8px;margin-bottom:12px">
      <input type="text" value="${pmEsc(_tr.nota)}" placeholder="📝 Nota del pedido (sin bolsa, llamar al llegar…)" onchange="trSetDato('nota',this.value)" style="padding:12px;font-size:16px;border-radius:10px">
      <div style="display:flex;gap:8px">
        <select onchange="trSetDato('canal',this.value)" style="flex:1;padding:12px;font-size:16px;border-radius:10px">${PV_CANALES.map(c => `<option${_tr.canal === c ? ' selected' : ''}>${c}</option>`).join('')}</select>
        <input type="text" value="${pmEsc(_tr.agente)}" placeholder="👤 Tomado por" onchange="trSetDato('agente',this.value)" style="flex:1;padding:12px;font-size:16px;border-radius:10px">
      </div>
    </div>
    <button class="btn btn-gold" onclick="trGuardar()" ${listo && !_tr.guardando ? '' : 'disabled'} style="width:100%;min-height:76px;font-size:24px;font-weight:700;${listo && !_tr.guardando ? '' : 'opacity:.5;cursor:not-allowed'}">${_tr.guardando ? 'Guardando…' : 'Guardar pedido'}</button>
    <div style="font-size:13px;color:var(--cream2);margin:8px 0 12px">${falta}</div>
    <button class="btn btn-out" onclick="trNuevo()" style="width:100%;min-height:52px">Empezar de nuevo</button>`;
}

function trNuevo() {
  _tr.cli = null; _tr.tel = ''; _tr.nombre = ''; _tr.entrega = pmHoy(); _tr.cat = 'all'; _tr.q = '';
  _tr.qty = {}; _tr.pick = null; _tr.pickQty = ''; _tr.ultimo = null; _tr.guardando = false; _tr.nota = '';
  ['tr-tel', 'tr-nom', 'tr-q'].forEach(id => { const e = trEl(id); if (e) e.value = ''; });
  trRenderTodo();
  const t = trEl('tr-tel');
  if (t) t.focus();
}

// Crea el pedido igual que «Pedidos → Pan» (ppAdd + ppAddLinea): primero local, al instante,
// y luego Supabase (pedido con su número PAN-… y una línea por pan con el precio congelado).
async function trGuardar() {
  if (_tr.guardando) return;
  const cli = trNombreFinal();
  const sel = Object.keys(_tr.qty).filter(k => _tr.qty[k] > 0);
  if (!cli) { pmToast('Falta el nombre o el teléfono del cliente', 'err'); return; }
  if (!_tr.entrega) { pmToast('La fecha de entrega es obligatoria', 'err'); return; }
  if (!sel.length) { pmToast('Agrega al menos un pan', 'err'); return; }
  _tr.guardando = true; trRenderResumen();

  const fecha = pmHoy();
  const ped = { id: pmId(), date: fecha, cli, status: (G.estados && G.estados[0]) || 'Pedido', lineas: [], fechaEntrega: _tr.entrega };
  ped.canal = _tr.canal || ''; if (_tr.nota) ped.nota = _tr.nota; if (_tr.agente) ped.tomadoPor = _tr.agente;
  if (!ped.canal) delete ped.canal;
  if (_tr.cli) { ped.cliId = _tr.cli.id; ped.cliCod = _tr.cli.codigo; ped.cliNom = _tr.cli.nombre; }
  sel.forEach((pid, i) => ped.lineas.push({ lid: pmId() + i, pid, cant: _tr.qty[pid], inst: '', precio: pmPrecioPan(pid), precioLista: pmPrecioPan(pid) }));
  G.pedidosPan.push(ped);
  pmSave('pedidos');
  if (typeof ppRender === 'function') { try { ppRender(); } catch (e) { console.warn('[tr] ppRender:', e.message); } }

  let aviso = '';
  if (pmDB.disponible()) {
    const datos = { fecha, cliente_nom: cli, tipo: 'pan', status: ped.status, total: 0, fecha_entrega: _tr.entrega };
    if (_tr.cli) datos.cliente_id = _tr.cli.id;
    pvDatosASb(ped, datos);
    ped._sbCreatePromise = pvNumeroNuevo('pan')
      .then(num => { if (!num) throw new Error('no se pudo obtener el número correlativo'); datos.numero_pedido = num; ped.numPed = num; return pmDB.pedidos.crear(datos); })
      .then(rows => { if (rows && rows[0]) ped._sbId = rows[0].id; return rows; });
    const escritura = (async () => {
      await ped._sbCreatePromise;
      if (!ped._sbId) throw new Error('el pedido no se creó en Supabase');
      await _sbProdEnsureMap();
      for (const l of ped.lineas) {
        let uuid = _sbProdMap && _sbProdMap[l.pid];
        if (!uuid) { await _sbProdEnsureMap(true); uuid = _sbProdMap && _sbProdMap[l.pid]; }
        if (!uuid) throw new Error('el producto ' + l.pid + ' no está en Supabase');
        const rows = await pmDB.pedidos.lineas.agregar({ pedido_id: ped._sbId, producto_id: uuid, cantidad: l.cant, precio_applied: l.precio, instruccion: null, precio_lista: l.precioLista != null ? l.precioLista : l.precio });
        if (rows && rows[0]) l._sbId = rows[0].id;
      }
      pmSave('pedidos');
    })();
    // misma protección que usa pan.js: ppCargarSb espera las escrituras pendientes antes de recargar
    if (typeof _sbPedidoLineasPendientes !== 'undefined') {
      _sbPedidoLineasPendientes.push(escritura.catch(() => {}));
    }
    try { await escritura; } catch (e) {
      console.warn('[tr] guardar:', e.message);
      aviso = 'Quedó guardado solo en este equipo; no se pudo subir a Supabase (' + e.message + '). Usa ☁️ Sync en Pedidos → Pan: ahí se le asigna el número.';
    }
  } else {
    aviso = 'Sin conexión: el pedido quedó guardado en este equipo. Usa ☁️ Sync en Pedidos → Pan cuando vuelva la conexión.';
  }
  _tr.ultimo = { num: ped.numPed || '', cli, unidades: trUnidades(), entrega: _tr.entrega, aviso };
  _tr.guardando = false;
  trRenderResumen();
  pmToast('Pedido guardado ✓' + (ped.numPed ? ' ' + ped.numPed : ''), aviso ? 'err' : 'ok');
}
