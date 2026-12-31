// receta_facil.js — Costeo › 📱 Ver / cargar fácil (prefijo rf)
// Pantalla para celular sobre las MISMAS recetas. No tiene guardado propio: al guardar llena el
// formulario de siempre (recEditar / recNuevo) y usa recSave, así no se pierden notas, márgenes,
// etiquetas ni la verificación de cambios hechos en otro dispositivo.
// Peso por unidad = pan terminado (masa + rellenos y coberturas; la pintura no pesa). La merma es solo de la masa.
let _rf = { r: null, sel: null, orden: 'codigo', sucio: false, abiertos: {} };
const _RF_TIPOS = {
  masa: ['🫧 Masa madre / prefermento', 'Va dentro de la masa, en % de la harina'],
  relleno: ['🍯 Relleno', 'Gramos por unidad; suma al peso'],
  cobertura: ['🍫 Cobertura', 'Gramos por unidad; suma al peso'],
  pintura: ['🥚 Pintura', 'Gramos por unidad; no suma peso']
};
const _RF_CATS = [['pan', '🍞 Pan'], ['pan_mm', '🌾 Pan masa madre'], ['galleta', '🍪 Galletas'], ['masa', '🌾 Masas'], ['relleno', '🍯 Relleno'], ['cobertura', '🍫 Cobertura'], ['otro', '📦 Otros']];
const _rfNum = v => Math.max(0, parseFloat(String(v).replace(',', '.')) || 0);
const _rfTxt = v => String(Math.round(v * 1000) / 1000).replace('.', ',');
const _rfG = v => (v < 10 ? v.toFixed(1).replace('.', ',') : Math.round(v).toLocaleString('es-CR')) + ' g';
const _rfLimpio = v => String(v).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const _rfRecetas = () => _sbRecLista().filter(r => r.code && r.code.startsWith('R-'));
const _rfRec = code => _rfRecetas().find(r => r.code === code);
const _rfNomIng = l => (_sbResolveIng({ ingredientId: l.ingredientId, productName: l.n }) || {}).nombre || l.n;

async function rfAbrir() {
  cvMostrar('cv-facil');
  _rf.r = null; _rf.sel = null; _rf.sucio = false;
  navNivel(_rfVolverLista);
  document.getElementById('cv-facil').innerHTML = '<div class="ph"><span class="ph-icon">⏳</span>Cargando...</div>';
  if (pmDB.disponible() && !_sbRecCache) await _sbCosteoCargar();
  rfRender();
}
function rfSalir() { navAtras(); }
// Atrás desde la pantalla: vuelve a la lista de recetas.
function _rfVolverLista() {
  if (document.getElementById('cv-facil').style.display === 'none' && !_rf.sucio) { cvMostrar('cv-lista'); recRender(); return; }
  if (_rf.sucio && !confirm('Hay cambios sin guardar. ¿Salir sin guardar?')) { navNivel(_rfVolverLista); return; }
  _rf.sucio = false; _rf.sel = null; cvMostrar('cv-lista'); recRender();
}

// De la receta guardada al estado de la pantalla.
function _rfCargar(r) {
  const units = r.units || 1;
  const lin = (l, flour) => ({ n: l.productName || l.manualName || '', ingredientId: l.ingredientId || '', pct: parseFloat(l.pct) || 0, flour });
  const adds = (r.addons || []).map(a => Object.assign({}, a));
  const pesa = adds.filter(a => !pmSinPeso(a)).reduce((s, a) => s + (parseFloat(a.gPorUnidad) || 0), 0);
  return {
    id: r.id, upd: r.updated_at || null, code: r.code, name: r.name, cat: r.cat || 'pan', units, merma: r.merma || 0,
    peso: Math.round(((r.totalMass || 1000) / units + pesa) * 1000) / 1000,
    lines: (r.flour || []).map(l => lin(l, true)).concat((r.other || []).map(l => lin(l, false))),
    subs: (r.subrecs || []).map(s => Object.assign({}, s)), adds
  };
}
function rfElegirReceta(id) {
  if (_rf.sucio && !confirm('Hay cambios sin guardar. ¿Cambiar de receta sin guardar?')) { rfRender(); return; }
  const r = id && _sbGetRec(id);
  _rf.r = r ? _rfCargar(r) : null; _rf.sucio = false; _rf.abiertos = {}; rfRender();
}
function rfNueva() {
  if (_rf.sucio && !confirm('Hay cambios sin guardar. ¿Empezar una nueva sin guardar?')) return;
  _rf.r = { id: '', upd: null, code: _pmNextRecCode(), name: '', cat: 'pan', units: 1, merma: 0, peso: 500, lines: [], subs: [], adds: [] };
  _rf.sucio = false; _rf.abiertos = {}; rfRender();
}

// Gramos de cada línea, con la misma base que pmCostoReceta.
function _rfCalc(x) {
  const addU = x.adds.filter(a => !pmSinPeso(a)).reduce((s, a) => s + (parseFloat(a.gPorUnidad) || 0), 0);
  const masa = Math.max(0, x.peso - addU) * x.units;
  const mezclar = masa * pmFactorMerma(x.merma);
  const tot = x.lines.reduce((s, l) => s + l.pct, 0) + x.subs.reduce((s, l) => l.gFijos > 0 ? s : s + (parseFloat(l.pct) || 0), 0);
  const harina = tot > 0 ? mezclar * 100 / tot : 0;
  return { addU, masa, mezclar, harina };
}

function rfSet(k, v) {
  const x = _rf.r;
  if (k === 'name') x.name = v;
  else if (k === 'cat') x.cat = v;
  else if (k === 'units') x.units = Math.max(1, Math.round(_rfNum(v)) || 1);
  else if (k === 'merma') x.merma = Math.min(_rfNum(v), 99);
  else if (k === 'peso') {
    const nuevo = _rfNum(v);
    if (!nuevo) { rfRender(); return; }
    // Rellenos, coberturas y pintura mantienen la proporción con el peso del pan.
    const f = nuevo / x.peso;
    x.adds.forEach(a => { a.gPorUnidad = Math.round((parseFloat(a.gPorUnidad) || 0) * f * 100) / 100; });
    x.peso = nuevo;
  }
  _rf.sucio = true;
  if (k !== 'name' && k !== 'cat') rfRender();
}
function rfPct(i, v) { _rf.r.lines[i].pct = _rfNum(v); _rf.sucio = true; rfRender(); }
function rfHarina(i) { const l = _rf.r.lines[i]; l.flour = !l.flour; _rf.sucio = true; rfRender(); }
function rfSubVal(i, v) { const s = _rf.r.subs[i]; if (s.gFijos > 0) s.gFijos = _rfNum(v); else s.pct = _rfNum(v); _rf.sucio = true; rfRender(); }
function rfAddVal(i, v) { _rf.r.adds[i].gPorUnidad = _rfNum(v); _rf.sucio = true; rfRender(); }
function rfVer(k) { _rf.abiertos[k] = !_rf.abiertos[k]; rfRender(); }

// ── Selector (ingredientes y subrecetas) ──
function rfSel(modo, i, tipo) {
  if (!_rf.sel) navNivel(_rfCerrarSel);
  _rf.sel = { modo, i, tipo }; rfRender(); window.scrollTo(0, 0);
}
function _rfCerrarSel() { _rf.sel = null; cvMostrar('cv-facil'); rfRender(); }
function rfCerrar() { navAtras(); }
function rfQuitar() {
  const s = _rf.sel, x = _rf.r;
  ({ ing: x.lines, sub: x.subs, add: x.adds })[s.modo].splice(s.i, 1);
  _rf.sucio = true; _rf.abiertos = {}; navAtras();
}
function _rfOpciones() {
  const s = _rf.sel;
  const ings = Object.entries(_sbIngLista()).map(([n, o]) => ({ txt: n, ing: n, ingredientId: (o && o.sbId) || _sbIngMapNom?.[n] || '' }));
  const recs = f => _rfRecetas().filter(r => r.code !== _rf.r.code && f(String(r.cat || '').toLowerCase())).map(r => ({ txt: r.code + ' · ' + r.name, recId: r.code }));
  let out;
  if (s.modo === 'ing' || s.modo === 'addIng') out = ings;
  else if (s.modo === 'sub' || s.tipo === 'masa') out = recs(c => c !== 'relleno' && c !== 'cobertura');
  else if (s.tipo === 'pintura') out = ings;
  else out = recs(c => c === s.tipo).concat(ings);
  return out.sort((a, b) => a.txt.localeCompare(b.txt, 'es'));
}
function rfBuscar(q) {
  const el = document.getElementById('rf-ops');
  const lista = _rfOpciones().map((o, k) => [o, k]).filter(([o]) => _rfLimpio(o.txt).includes(_rfLimpio(q)));
  el.innerHTML = lista.slice(0, 60).map(([o, k]) => `<button onclick="rfElegir(${k})" style="${_RF_OP}">${pmEsc(o.txt)}</button>`).join('')
    + `<div style="padding:10px 14px;font-size:13px;color:#6b4a33">${lista.length > 60 ? 'Se ven 60 de ' + lista.length + '. Escribe para buscar.' : lista.length ? lista.length + ' opciones' : 'Nada con ese nombre.'}</div>`;
}
function rfElegir(k) {
  const s = _rf.sel, x = _rf.r, o = _rfOpciones()[k];
  if (s.modo === 'ing') Object.assign(x.lines[s.i], { n: o.ing, ingredientId: o.ingredientId });
  else if (s.modo === 'addIng') x.lines.push({ n: o.ing, ingredientId: o.ingredientId, pct: 0, flour: /^(harina|s[eé]mola)/i.test(o.ing) });
  else if (s.modo === 'sub') x.subs[s.i].recId = o.recId;
  else if (s.tipo === 'masa') x.subs.push({ recId: o.recId, pct: 0, gFijos: 0, label: '' });
  else {
    const a = s.modo === 'add' ? x.adds[s.i] : { tipo: s.tipo, gPorUnidad: 0, label: '' };
    delete a.recId; delete a.ingrediente; delete a.ingredientId;
    if (o.recId) a.recId = o.recId; else { a.ingrediente = o.ing; if (o.ingredientId) a.ingredientId = o.ingredientId; }
    if (s.modo !== 'add') x.adds.push(a);
  }
  _rf.sucio = true; navAtras();
}

// ── Guardar: pasa por el formulario y el guardado de siempre ──
async function rfGuardar() {
  const x = _rf.r, c = _rfCalc(x);
  if (!x.name.trim()) { pmToast('Ponle nombre a la receta', 'err'); return; }
  if (!x.lines.length && !x.subs.length && !x.adds.length) { pmToast('La receta no tiene ingredientes', 'err'); return; }
  if (x.lines.some(l => !(l.pct > 0)) || x.subs.some(s => !(s.gFijos > 0) && !(s.pct > 0)) || x.adds.some(a => !(a.gPorUnidad > 0))) {
    pmToast('Hay líneas en 0: ponles cantidad o quítalas', 'err'); return;
  }
  if ((x.lines.length || x.subs.length) && !(c.masa > 0)) { pmToast('Los rellenos pesan más que el pan', 'err'); return; }
  if (x.id && !confirm('¿Guardar los cambios en ' + x.code + ' · ' + x.name + '?')) return;

  if (x.id) {
    await recEditar(x.id);
    if (document.getElementById('mr-id').value !== x.id) { pmToast('No se encontró la receta; no se guardó', 'err'); return; }
    window._mrEditUpdatedAt = x.upd; // comparar contra lo que se abrió aquí
  } else {
    recNuevo(); cvMostrar('cv-nueva');
    document.getElementById('mr-margen').value = '';
  }
  const pon = (id, v) => { document.getElementById(id).value = v; };
  pon('mr-name', x.name.trim()); pon('mr-cat', x.cat); pon('mr-units', x.units); pon('mr-merma', x.merma);
  pon('mr-masa', Math.round((x.lines.length || x.subs.length ? c.masa : c.addU * x.units) * 1000) / 1000);
  ['mr-ing-list', 'mr-sub-list', 'mr-addon-list'].forEach(id => { document.getElementById(id).innerHTML = ''; });
  x.lines.filter(l => l.flour).concat(x.lines.filter(l => !l.flour)).forEach(l => mrAddIng(l.n, l.pct, l.flour, l.ingredientId));
  x.subs.forEach(s => mrAddSub(s));
  x.adds.forEach(a => mrAddAddon(a));
  mrRefreshEmpty();
  await recSave();
  // Si recSave no guardó (aviso o conflicto) se queda en el formulario completo, con todo a la vista.
  if (document.getElementById('cv-lista').style.display === 'none') return;
  _rf.sucio = false;
  cvMostrar('cv-facil');
  const r = _rfRecetas().find(y => y.code === x.code);
  _rf.r = r ? _rfCargar(r) : null; rfRender();
}

// ── Pintar ──
const _RF_CAJA = 'box-sizing:border-box;height:46px;font-weight:700;border-radius:10px;color:#2b1a10;background:#fff';
const _RF_OP = 'display:block;width:100%;min-height:50px;border:0;border-bottom:1px solid #e6dccb;background:#fff;text-align:left;padding:8px 14px;font-size:16px;color:#2b1a10';
const _RF_MAS = 'width:100%;height:50px;border-radius:12px;border:2px dashed #8a3b1c;background:transparent;color:#8a3b1c;font-size:15px;font-weight:700';

function rfRender() {
  const root = document.getElementById('cv-facil');
  if (!root) return;
  const x = _rf.r;
  const caja = h => `<div style="max-width:480px;margin:0 auto;background:#f6f0e4;color:#2b1a10;border-radius:16px;padding:12px;display:flex;flex-direction:column;gap:12px">${h}</div>`;
  const boton = (t, f, estilo) => `<button onclick="${f}" style="min-height:46px;border-radius:10px;border:2px solid #8a3b1c;background:transparent;color:#8a3b1c;font-weight:700;padding:0 14px;${estilo || ''}">${t}</button>`;

  if (x && _rf.sel) {
    const s = _rf.sel;
    const titulo = s.modo === 'ing' ? 'Cambiar ingrediente' : s.modo === 'addIng' ? 'Agregar ingrediente' : s.modo === 'sub' ? 'Cambiar subreceta' : s.tipo ? _RF_TIPOS[s.tipo][0] : '¿Qué vas a agregar?';
    let h = `<div style="display:flex;gap:8px;align-items:center">${boton('‹ Volver', 'rfCerrar()')}<b style="font-size:18px">${titulo}</b></div>`;
    if (['ing', 'sub', 'add'].includes(s.modo)) h += boton('🗑 Quitar de la receta', 'rfQuitar()', 'border-color:#9b1c1c;color:#9b1c1c;background:#fff');
    if (s.modo === 'addSub' && !s.tipo) {
      h += Object.entries(_RF_TIPOS).map(([k, t]) => `<button onclick="rfSel('addSub',null,'${k}')" style="${_RF_OP};border-radius:14px;min-height:64px"><b>${t[0]}</b><br><span style="font-size:13px;color:#6b4a33">${t[1]}</span></button>`).join('');
      root.innerHTML = caja(h); return;
    }
    root.innerHTML = caja(h + `<input type="text" aria-label="Buscar" placeholder="🔎 Buscar..." oninput="rfBuscar(this.value)" style="width:100%;${_RF_CAJA};border:2px solid #7a5a1e;padding:0 14px;font-size:17px">
      <div id="rf-ops" style="background:#fff;border-radius:14px;overflow:hidden"></div>`);
    rfBuscar(''); return;
  }

  const lista = pmOrdenar(_rfRecetas(), _rf.orden === 'nombre' ? 'name' : 'code');
  let h = `<div style="display:flex;gap:8px;flex-wrap:wrap">${boton('‹ Recetas', 'rfSalir()')}${boton('+ Nueva', 'rfNueva()', 'background:#a0481f;color:#fff')}
      <select aria-label="Ordenar" onchange="_rf.orden=this.value;rfRender()" style="${_RF_CAJA};width:auto;margin-left:auto;padding:0 8px"><option value="codigo"${_rf.orden === 'codigo' ? ' selected' : ''}>Por código</option><option value="nombre"${_rf.orden === 'nombre' ? ' selected' : ''}>Por nombre</option></select></div>
    <select aria-label="Receta" onchange="rfElegirReceta(this.value)" style="width:100%;${_RF_CAJA};border:2px solid #7a5a1e;padding:0 8px">
      <option value="">— Abrir una receta —</option>${lista.map(r => `<option value="${pmEsc(r.id)}"${x && x.id === r.id ? ' selected' : ''}>${pmEsc(r.code + ' · ' + r.name)}</option>`).join('')}</select>`;
  if (!x) { root.innerHTML = caja(h + '<div style="text-align:center;color:#6b4a33;padding:20px">Abre una receta o toca <b>+ Nueva</b>.</div>'); return; }

  const c = _rfCalc(x);
  const entrada = (val, on, ancho, label) => `<input type="text" inputmode="decimal" aria-label="${pmEsc(label)}" value="${val}" onfocus="this.select()" onchange="${on}" style="width:${ancho};${_RF_CAJA};text-align:right;border:2px solid #4a3a2c;padding:0 8px;font-size:18px">`;
  const fila = (nombre, control, gramos) => `<div style="display:grid;grid-template-columns:minmax(0,1fr) 108px 74px;align-items:center;gap:8px;padding:8px 10px;border-bottom:1px solid #e6dccb"><div>${nombre}</div><div style="display:flex;align-items:center;gap:4px">${control}</div><div style="text-align:right;font-weight:700">${gramos}</div></div>`;
  const nom = (txt, f) => `<button onclick="${f}" style="min-height:44px;border:0;background:transparent;text-align:left;padding:0;font-size:15px;color:#2b1a10">${pmEsc(txt)} <span style="color:#a0481f">▾</span></button>`;
  const campo = (t, k, v) => `<label style="background:#fff;border-radius:12px;padding:8px;display:flex;flex-direction:column;justify-content:space-between;gap:4px;font-size:11px;font-weight:700;color:#6b4a33">${t}${entrada(_rfTxt(v), `rfSet('${k}',this.value)`, '100%', t)}</label>`;
  const interior = (code, gramos) => {
    const r = _rfRec(code);
    if (!r) return '<div style="padding:8px 14px;color:#9b1c1c">⚠️ No se encontró ' + pmEsc(code) + '</div>';
    return pmCostoReceta(r, gramos).lines.filter(l => !l.isAddon).map(l => `<div style="display:flex;justify-content:space-between;gap:8px;padding:7px 14px;border-bottom:1px solid #e6dccb;font-size:14px"><span>${pmEsc(l.name)}</span><b>${_rfG(l.g)}</b></div>`).join('');
  };
  const ver = (k, code, gramos) => `<button onclick="rfVer('${k}')" style="width:100%;min-height:40px;border:0;border-bottom:1px solid #e6dccb;background:#fffaf2;color:#8a3b1c;font-weight:700">${_rf.abiertos[k] ? '▴ Ocultar ingredientes' : '▾ Ver ingredientes'}</button>${_rf.abiertos[k] ? interior(code, gramos) : ''}`;

  h += `<input type="text" aria-label="Nombre de la receta" placeholder="Nombre de la receta" value="${pmEsc(x.name).replace(/"/g, '&quot;')}" oninput="rfSet('name',this.value)" style="width:100%;${_RF_CAJA};border:2px solid #7a5a1e;padding:0 12px;font-size:17px">
    <div style="display:flex;gap:8px;align-items:center"><b style="color:#8f4a1c">${pmEsc(x.code)}</b>
      <select aria-label="Categoría" onchange="rfSet('cat',this.value)" style="flex:1;${_RF_CAJA};padding:0 8px">${_RF_CATS.map(([k, t]) => `<option value="${k}"${x.cat === k ? ' selected' : ''}>${t}</option>`).join('')}</select></div>
    <div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px">${campo('Unidades', 'units', x.units)}${campo('Peso por unidad (g)', 'peso', x.peso)}${campo('Merma STD (%)', 'merma', x.merma)}</div>
    <div style="background:#fff;border-radius:14px;overflow:hidden">
      <div style="display:flex;justify-content:space-between;padding:10px;background:#f6c36b;font-weight:700"><span>🫓 MASA</span><span>${_rfG(c.mezclar)} a mezclar</span></div>
      ${x.lines.map((l, i) => fila(nom(_rfNomIng(l), `rfSel('ing',${i})`) + `<button onclick="rfHarina(${i})" aria-pressed="${l.flour}" style="display:block;border:1px solid ${l.flour ? '#7a5a1e' : '#cbbfa8'};background:${l.flour ? '#f6c36b' : '#fff'};border-radius:8px;font-size:11px;padding:3px 8px;color:#3b1d0d">${l.flour ? '🌾 es harina' : 'no es harina'}</button>`,
        entrada(_rfTxt(l.pct), `rfPct(${i},this.value)`, '82px', 'Porcentaje de ' + l.n) + '<span>%</span>', _rfG(c.harina * l.pct / 100))).join('')}
      ${x.subs.map((s, i) => {
        const r = _rfRec(s.recId), fijo = s.gFijos > 0, g = fijo ? s.gFijos : c.harina * (s.pct || 0) / 100;
        return fila(nom('🫧 ' + (s.label || (r ? r.name : s.recId)), `rfSel('sub',${i})`), entrada(_rfTxt(fijo ? s.gFijos : s.pct || 0), `rfSubVal(${i},this.value)`, '82px', 'Cantidad de ' + s.recId) + `<span>${fijo ? 'g' : '%'}</span>`, _rfG(g)) + ver('s' + i, s.recId, g);
      }).join('')}
      <div style="padding:10px">${`<button onclick="rfSel('addIng')" style="${_RF_MAS}">+ Agregar ingrediente</button>`}</div>
      <div style="padding:0 12px 10px;font-size:13px;color:#6b4a33">Masa que se vende ${_rfG(c.masa)} · merma ${_rfG(c.mezclar - c.masa)}</div>
    </div>
    ${x.adds.map((a, i) => {
      const t = _RF_TIPOS[a.tipo] ? _RF_TIPOS[a.tipo][0] : '📦 Otro';
      const r = a.recId ? _rfRec(a.recId) : null, total = (a.gPorUnidad || 0) * x.units;
      const n = a.label || (a.recId ? (r ? r.code + ' · ' + r.name : a.recId) : _rfNomIng({ n: a.ingrediente, ingredientId: a.ingredientId }));
      return `<div style="background:#fff;border-radius:14px;overflow:hidden"><div style="padding:8px 10px;background:#fde3b0"><b>${t}</b><br>${nom(n, `rfSel('add',${i},'${_RF_TIPOS[a.tipo] ? a.tipo : 'relleno'}')`)}</div>
        ${fila('<span style="font-size:13px;color:#6b4a33">Gramos por unidad</span>', entrada(_rfTxt(a.gPorUnidad || 0), `rfAddVal(${i},this.value)`, '82px', 'Gramos de ' + n) + '<span>g</span>', _rfG(total))}
        ${a.recId ? ver('a' + i, a.recId, total) : ''}</div>`;
    }).join('')}
    <button onclick="rfSel('addSub')" style="${_RF_MAS}">+ Agregar subreceta</button>
    <div style="background:#8a3b1c;color:#fff;border-radius:14px;padding:12px;display:flex;justify-content:space-between;font-weight:700"><span>Pan terminado</span><span>${_rfG(c.masa + c.addU * x.units)}</span></div>
    <button onclick="rfGuardar()" style="height:54px;border-radius:12px;border:0;background:#a0481f;color:#fff;font-size:16px;font-weight:700">💾 Guardar receta</button>`;
  root.innerHTML = caja(h);
}
