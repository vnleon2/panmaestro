// ── 📚 RECETARIO ──────────────────────────────────────────────
let _recetarioActual = null;
// SESIÓN — Ficha profesional: snapshot del último escalado calculado por
// recetarioEscalar(), reusado por recetarioImprimirFicha() para no recalcular
// (mismos ingLines/subLines/addonLines que ya muestra la vista de costeo).
let _recetarioLastData = null;

function recetarioRender() {
  recetarioFiltrar();
  document.getElementById('rec-vista').style.display = 'none';
}

// Búsqueda sin tildes ni mayúsculas
function _recNorm(t) { return String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''); }

// Panes (y galletas) que usan cada receta: recCode → [{cod, nombre}]
function _recetarioPanesPorReceta() {
  const m = new Map();
  try {
    _exItems().forEach(i => {
      if (!i.recCode) return;
      const k = String(i.recCode).toUpperCase();
      if (!m.has(k)) m.set(k, []);
      m.get(k).push({ cod: String(i.cod || ''), nombre: i.nombre || '' });
    });
  } catch (e) { /* sin catálogo: solo se busca por receta */ }
  return m;
}

function recetarioFiltrar() {
  const q   = _recNorm((document.getElementById('rec-sel-search').value||'').trim());
  const cat = document.getElementById('rec-sel-cat').value||'';
  const panes = _recetarioPanesPorReceta();
  const panesDe = r => panes.get(String(r.code || '').toUpperCase()) || [];
  // Only R-type recipes (not raw GM) — SESIÓN 11: ahora leído de Supabase
  let list = _sbRecLista().filter(r => r.code && r.code.startsWith('R-'));
  // Encuentra la receta por su nombre/código O por el nombre/código del pan que produce
  const porPan = new Set();
  if (q)   list = list.filter(r => {
    if (_recNorm(r.name).includes(q) || _recNorm(r.code).includes(q)) return true;
    if (panesDe(r).some(p => _recNorm(p.nombre).includes(q) || _recNorm(p.cod).includes(q))) { porPan.add(r.id); return true; }
    return false;
  });
  if (cat) list = list.filter(r => r.cat === cat);
  list.sort((a,b) => (a.code||'').localeCompare(b.code||''));

  const el = document.getElementById('rec-sel-list');
  const _recetarioSharedCache = new Map();
  if (!list.length) {
    el.innerHTML = '<div style="font-size:12px;color:var(--cream2);padding:8px">Sin recetas' + (q?` para "${q}"`:'') + '</div>';
    return;
  }

  el.innerHTML = list.map(r => {
    const c = pmCostoReceta(r, undefined, undefined, _recetarioSharedCache);
    const CAT = {pan:'🍞',pan_mm:'🌾',galleta:'🍪',masa:'🫧',relleno:'🍯',cobertura:'🍫',otro:'📦'};
    const icon = CAT[r.cat||'otro']||'📦';
    const active = _recetarioActual === r.id;
    return `<button onclick="recetarioSeleccionar('${r.id}')"
      style="padding:8px 14px;border-radius:8px;border:1px solid ${active?'var(--gold)':'var(--border)'};
        background:${active?'rgba(200,146,42,.15)':'var(--sf)'};color:var(--cream);cursor:pointer;
        font-size:12px;text-align:left;display:flex;flex-direction:column;gap:2px;min-width:140px">
      <span style="font-family:'DM Mono',monospace;font-size:10px;color:var(--gold2)">${r.code}</span>
      <span style="font-weight:600">${icon} ${r.name}</span>
      <span style="font-size:10px;color:var(--cream2)">${r.totalMass||1000}g · ${c.totalMerma>0?pmMoney(Math.round(c.totalMerma)):'sin costo'}</span>
      ${_recPanesLinea(panesDe(r), q, porPan.has(r.id))}
    </button>`;
  }).join('');
}

// Línea "Pan: A, B" bajo la receta; los panes que coinciden con la búsqueda van primero y en dorado
function _recPanesLinea(lista, q, porPan) {
  if (!lista.length) return '';
  const coincide = p => q && (_recNorm(p.nombre).includes(q) || _recNorm(p.cod).includes(q));
  const ord = lista.slice().sort((a, b) => (coincide(b) ? 1 : 0) - (coincide(a) ? 1 : 0));
  const vis = ord.slice(0, 3).map(p => coincide(p)
    ? '<b style="color:var(--gold2)">' + pmEsc(p.nombre) + '</b>' : pmEsc(p.nombre));
  const mas = ord.length > 3 ? ' +' + (ord.length - 3) : '';
  return '<span style="font-size:10px;color:var(--cream2);max-width:220px;white-space:normal">🍞 ' + vis.join(' · ') + mas + '</span>';
}

let _recVistaModo = 'escalador'; // 'escalador' | 'prefermentos' | 'amasado'

function recetarioSeleccionar(id) {
  _recetarioActual = id;
  recetarioFiltrar();
  const r = _sbGetRec(id) || (G.recetas||[]).find(x => x.id === id);
  if (!r) return;
  // Set masa objetivo to recipe's base mass en ambas vistas
  document.getElementById('rec-masa-obj').value = r.totalMass || 1000;
  if (document.getElementById('prem-masa-obj')) document.getElementById('prem-masa-obj').value = r.totalMass || 1000;
  if (typeof premPoblarTipos === 'function') premPoblarTipos();
  if (typeof premPoblarCultivos === 'function') premPoblarCultivos();
  recVistaMostrar(_recVistaModo);
}

// #rec-masa-obj es compartido entre Escalador y Amasado (Prefermentos usa
// su propio campo aparte) — este dispatcher decide a cuál vista repintar
// según el modo activo, para no duplicar el input de masa objetivo.
function recetarioMasaObjInput() {
  if (_recVistaModo === 'amasado') {
    if (typeof amasRender === 'function') amasRender();
  } else {
    recetarioEscalar();
  }
}

// Alterna entre el escalador, la calculadora de prefermentos y la guía de
// amasado — las tres vistas comparten la misma receta seleccionada
// (_recetarioActual); Escalador y Amasado además comparten #rec-masa-obj.
function recVistaMostrar(modo) {
  _recVistaModo = modo;
  const btnEsc   = document.getElementById('recModoEscaladorBtn');
  const btnPrem  = document.getElementById('recModoPrefermentosBtn');
  const btnAmas  = document.getElementById('recModoAmasadoBtn');
  if (btnEsc)  btnEsc.className  = 'btn btn-sm ' + (modo==='escalador'    ? 'btn-gold' : 'btn-out');
  if (btnPrem) btnPrem.className = 'btn btn-sm ' + (modo==='prefermentos'? 'btn-gold' : 'btn-out');
  if (btnAmas) btnAmas.className = 'btn btn-sm ' + (modo==='amasado'     ? 'btn-gold' : 'btn-out');

  const hayReceta = !!_recetarioActual;
  document.getElementById('rec-vista').style.display   = (modo==='escalador'     && hayReceta) ? 'block' : 'none';
  document.getElementById('prem-vista').style.display  = (modo==='prefermentos' && hayReceta) ? 'block' : 'none';
  document.getElementById('amas-vista').style.display  = (modo==='amasado'      && hayReceta) ? 'block' : 'none';

  if (!hayReceta) return;
  if (modo === 'escalador') {
    recetarioEscalar();
    document.getElementById('rec-vista').scrollIntoView({behavior:'smooth', block:'start'});
  } else if (modo === 'prefermentos') {
    if (typeof premRender === 'function') premRender();
    document.getElementById('prem-vista').scrollIntoView({behavior:'smooth', block:'start'});
  } else {
    if (typeof amasRender === 'function') amasRender();
    document.getElementById('amas-vista').scrollIntoView({behavior:'smooth', block:'start'});
  }
}

/**
 * SESIÓN 11 — Calculadora alternativa: unidades a fabricar × peso por unidad.
 * Solo calcula la masa objetivo y la mete en el campo de siempre — la lógica
 * de escalado y merma sigue siendo exactamente la misma (recetarioEscalar).
 */
function recetarioCalcularPorUnidades() {
  const uds    = parseFloat(document.getElementById('rec-unidades-obj').value);
  const pesoUd = parseFloat(document.getElementById('rec-peso-ud-obj').value);
  if (!uds || !pesoUd) return; // esperar a que ambos campos tengan valor
  const masaObj = Math.round(uds * pesoUd);
  document.getElementById('rec-masa-obj').value = masaObj;
  recetarioMasaObjInput();
}

async function recetarioEscalar() {
  const id = _recetarioActual;
  if (!id) return;
  // SESIÓN 11: mismo guard de seguridad que recEditar — si Supabase todavía
  // no terminó de cargar, esperamos antes de leer, para no calcular con
  // datos locales viejos/incompletos.
  if (pmDB.disponible() && !_sbRecCache) {
    await _sbCosteoCargar();
  }
  const r = _sbGetRec(id) || (G.recetas||[]).find(x => x.id === id);
  if (!r) return;
  recTjCerrarTodas();   // las tarjetas de subrecetas quedarían con cantidades viejas

  const masaObj    = parseFloat(document.getElementById('rec-masa-obj').value) || 1000;
  const merma      = r.merma || 0;
  const baseMasaR  = r.totalMass || 1000;
  const baseUnits  = r.units || 1;
  const pesoBaseUd = baseMasaR / baseUnits; // peso neto por unidad base

  // Factor de escala = masa deseada / masa base
  const factor     = masaObj / baseMasaR;

  // Unidades a producir = factor × unidades base
  const units      = Math.round(factor * baseUnits * 100) / 100;

  // Masa real a mezclar = masa objetivo + merma
  const masaTotal  = masaObj * pmFactorMerma(merma);

  // Calcular receta base (1× factor) para costo unitario de referencia
  const cBase = pmCostoReceta(r, baseMasaR * pmFactorMerma(merma));

  // Escalar: pmCostoReceta a masaTotal
  const c    = pmCostoReceta(r, masaTotal);
  const CAT  = {pan:'🍞', pan_mm:'🌾', galleta:'🍪', masa:'🫧', relleno:'🍯',cobertura:'🍫',otro:'📦'};
  const icon = CAT[r.cat||'otro']||'📦';

  // Separate line types
  const ingLines   = c.lines.filter(l => !l.isSub && !l.isAddon);
  const subLines   = c.lines.filter(l =>  l.isSub);

  // Addons: scale by factor (gPorUnidad × units)
  const addonLines = (r.addons||[]).map(addon => {
    if (addon.ingrediente) {
      if (!addon.gPorUnidad) return null;
      const iA   = pmAddonIng(addon);
      const gA   = addon.gPorUnidad * units;
      const cpgA = iA && iA.price && iA.qty ? iA.price / iA.qty : 0;
      const lblA = addon.label || pmIconoAddon(addon.tipo) + (iA?.nombre || addon.ingrediente);
      return { name: lblA, g: gA, cost: cpgA * gA,
               gPorUnidad: addon.gPorUnidad, tipo: addon.tipo, isAddon: true };
    }
    const ref = _sbRecLista().find(x => x.code === addon.recId);
    if (!ref || !addon.gPorUnidad) return null;
    const totalG  = addon.gPorUnidad * units;  // factor already in units
    const ca      = pmCostoReceta(ref, totalG);   // el relleno se pesa exacto, sin merma
    const label   = addon.label || pmIconoAddon(addon.tipo) + ref.name;
    return { name: label, g: totalG, cost: ca.total, recCode: ref.code,
             gPorUnidad: addon.gPorUnidad, tipo: addon.tipo, isAddon: true };
  }).filter(Boolean);

  const costIng    = ingLines.reduce((s,l)=>s+l.cost,0);
  const costSubs   = subLines.reduce((s,l)=>s+l.cost,0);
  const costMasa   = (costIng + costSubs) * pmFactorMerma(merma);
  const costAddons = addonLines.reduce((s,l)=>s+l.cost,0);
  const costTotal  = costMasa + costAddons; // costo de materiales (como antes)

  // SESIÓN 11: costo total incluyendo mano de obra y gastos generales,
  // usando los mismos porcentajes ya guardados en la receta (modPct/ggPct)
  const modPct2   = r.modPct !== undefined ? r.modPct : 80;
  const ggPct2    = r.ggPct  !== undefined ? r.ggPct  : 45;
  const costMOD2  = costTotal * modPct2 / 100;
  const costGG2   = costTotal * ggPct2  / 100;
  const costFinal = costTotal + costMOD2 + costGG2;

  const gMasa    = ingLines.reduce((s,l)=>s+l.g,0) + subLines.reduce((s,l)=>s+l.g,0);
  const gAddons  = addonLines.filter(l=>!pmSinPeso(l)).reduce((s,l)=>s+l.g,0);   // la pintura no pesa
  const pesoUnit = pesoBaseUd; // always the base unit weight

  // Snapshot para Ficha profesional (recetarioImprimirFicha) — mismos datos
  // ya calculados arriba, sin volver a llamar pmCostoReceta.
  _recetarioLastData = {
    r, icon, masaObj, merma, masaTotal, factor, units,
    pesoBaseUd, ingLines, subLines, addonLines
  };

  function row(label, pct, g, cost, style='') {
    return `<tr style="border-bottom:1px solid var(--border);${style}">
      <td style="padding:7px 10px;font-weight:500">${label}</td>
      <td style="padding:7px 10px;text-align:right;color:var(--cream2);font-size:12px">${pct?parseFloat(pct).toFixed(1)+'%':'—'}</td>
      <td style="padding:7px 10px;text-align:right;font-family:'DM Mono',monospace;font-size:15px;font-weight:700;color:var(--gold2)">${g>0?Math.round(g)+'g':'—'}</td>
      <td style="padding:7px 10px;text-align:right;font-family:'DM Mono',monospace;font-size:12px;color:var(--cream2)">${cost>0?pmMoney(Math.round(cost)):'—'}</td>
    </tr>`;
  }

  function subtotalRow(label, g, cost, color='var(--gold)') {
    return `<tr style="font-weight:700;background:rgba(200,146,42,.08)">
      <td style="padding:7px 10px;color:${color}" colspan="2">${label}</td>
      <td style="padding:7px 10px;text-align:right;font-family:'DM Mono',monospace;color:${color}">${Math.round(g)}g</td>
      <td style="padding:7px 10px;text-align:right;font-family:'DM Mono',monospace;color:${color}">${cost>0?pmMoney(Math.round(cost)):'—'}</td>
    </tr>`;
  }

  function sectionHeader(label, color='var(--cream2)', bg='rgba(200,146,42,.06)') {
    return `<tr><td colspan="4" style="padding:6px 10px;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:1px;background:${bg};color:${color}">${label}</td></tr>`;
  }

  // ── MASA section ─────────────────────────────────────────────
  let tbody = '';

  // Ingredientes
  if (ingLines.length) {
    tbody += sectionHeader('🌾 Ingredientes de masa');
    ingLines.forEach(l => {
      tbody += row((l.flour?'🌾 ':' ') + l.name, l.pct, l.g, l.cost);
    });
    tbody += subtotalRow('Subtotal ingredientes',
      ingLines.reduce((s,l)=>s+l.g,0),
      costIng);
  }

  // Sub-recetas
  if (subLines.length) {
    tbody += sectionHeader('🔗 Sub-recetas de masa', 'var(--blue)', 'rgba(74,128,192,.06)');
    subLines.forEach(l => {
      tbody += row(l.name + recTjChk(l.recCode, l.g, ''), l.pct, l.g, l.cost);
    });
    tbody += subtotalRow('Subtotal sub-recetas',
      subLines.reduce((s,l)=>s+l.g,0),
      costSubs, 'var(--blue)');
  }

  // Merma
  if (merma > 0) {
    tbody += `<tr style="border-top:1px dashed var(--border)">
      <td style="padding:5px 10px;font-size:11px;color:var(--cream2)" colspan="2">Merma ${merma}% (se mezcla pero no se vende)</td>
      <td style="padding:5px 10px;text-align:right;font-size:11px;color:var(--cream2);font-family:'DM Mono',monospace">+${Math.round(masaTotal-masaObj)}g</td>
      <td style="padding:5px 10px;text-align:right;font-size:11px;color:var(--cream2);font-family:'DM Mono',monospace">+${pmMoney(Math.round((costIng+costSubs)*(pmFactorMerma(merma)-1)))}</td>
    </tr>`;
  }

  // Total masa
  tbody += `<tr style="font-weight:800;background:rgba(200,146,42,.14);border-top:2px solid var(--gold)">
    <td style="padding:8px 10px;color:var(--gold)" colspan="2">TOTAL MASA</td>
    <td style="padding:8px 10px;text-align:right;font-family:'DM Mono',monospace;font-size:16px;color:var(--gold)">${Math.round(masaTotal)}g</td>
    <td style="padding:8px 10px;text-align:right;font-family:'DM Mono',monospace;color:var(--gold2)">${costMasa>0?pmMoney(Math.round(costMasa)):'—'}</td>
  </tr>`;

  // ── RELLENOS / COBERTURAS ─────────────────────────────────────
  if (addonLines.length) {
    tbody += sectionHeader('🎂 Rellenos y coberturas', 'var(--red)', 'rgba(192,64,64,.06)');
    addonLines.forEach(l => {
      const gU = l.gPorUnidad || 0;
      tbody += `<tr style="border-bottom:1px solid var(--border)">
        <td style="padding:7px 10px;font-weight:500">${l.name}${recTjChk(l.recCode, l.g, '')}</td>
        <td style="padding:7px 10px;text-align:right;color:var(--cream2);font-size:12px">${gU}g/ud</td>
        <td style="padding:7px 10px;text-align:right;font-family:'DM Mono',monospace;font-size:15px;font-weight:700;color:var(--gold2)">${Math.round(l.g)}g</td>
        <td style="padding:7px 10px;text-align:right;font-family:'DM Mono',monospace;font-size:12px;color:var(--cream2)">${l.cost>0?pmMoney(Math.round(l.cost)):'—'}</td>
      </tr>`;
    });
    tbody += `<tr style="font-weight:700;background:rgba(192,64,64,.08)">
      <td style="padding:7px 10px;color:var(--red)" colspan="2">Subtotal rellenos/coberturas</td>
      <td style="padding:7px 10px;text-align:right;font-family:'DM Mono',monospace;color:var(--red)">${Math.round(gAddons)}g</td>
      <td style="padding:7px 10px;text-align:right;font-family:'DM Mono',monospace;color:var(--red)">${costAddons>0?pmMoney(Math.round(costAddons)):'—'}</td>
    </tr>`;
  }

  // ── RESUMEN FINAL ─────────────────────────────────────────────
  tbody += `<tr style="background:rgba(0,0,0,.15);border-top:3px solid var(--gold)">
    <td colspan="4" style="padding:4px"></td>
  </tr>
  <tr style="background:rgba(200,146,42,.05)">
    <td style="padding:7px 10px;color:var(--cream2);font-size:12px" colspan="2">Factor de escala</td>
    <td style="padding:7px 10px;text-align:right;font-family:'DM Mono',monospace;font-weight:700;color:var(--gold)">×${factor.toFixed(2)}</td>
    <td style="padding:7px 10px;text-align:right;font-size:11px;color:var(--cream2)">${masaObj}g ÷ ${baseMasaR}g base</td>
  </tr>
  <tr style="background:rgba(200,146,42,.05)">
    <td style="padding:7px 10px;color:var(--cream2);font-size:12px" colspan="2">Unidades a producir</td>
    <td style="padding:7px 10px;text-align:right;font-family:'DM Mono',monospace;font-weight:700;color:var(--gold)">${Number.isInteger(units)?units:units.toFixed(1)} ud</td>
    <td style="padding:7px 10px;text-align:right;font-family:'DM Mono',monospace;font-size:12px;color:var(--cream2)">${Math.round(pesoBaseUd)}g/ud</td>
  </tr>
  <tr style="background:rgba(200,146,42,.05)">
    <td style="padding:7px 10px;color:var(--cream2);font-size:12px" colspan="2">Costo por unidad</td>
    <td style="padding:7px 10px;text-align:right;font-family:'DM Mono',monospace;font-weight:700;color:var(--cream2)">= costo base/ud</td>
    <td style="padding:7px 10px;text-align:right;font-family:'DM Mono',monospace;font-size:13px;font-weight:700;color:var(--gold2)">${costTotal>0?pmMoney(Math.round(costTotal/units)):'—'}/ud</td>
  </tr>
  <tr style="font-weight:900;background:rgba(200,146,42,.18);border-top:2px solid var(--gold)">
    <td style="padding:10px;font-size:15px;color:var(--gold)" colspan="2">COSTO TOTAL (${Number.isInteger(units)?units:units.toFixed(1)} ud)</td>
    <td style="padding:10px;text-align:right;font-family:'DM Mono',monospace;font-size:13px;color:var(--cream)">×${factor.toFixed(2)} base</td>
    <td style="padding:10px;text-align:right;font-family:'DM Mono',monospace;font-size:18px;color:var(--gold2)">${costTotal>0?pmMoney(Math.round(costTotal)):'Sin costo'}</td>
  </tr>
  <tr><td colspan="4" style="padding:3px"></td></tr>
  <tr style="background:rgba(74,128,192,.05)">
    <td style="padding:6px 10px;color:var(--cream2);font-size:12px" colspan="2">👷 Mano de obra (${modPct2}% de materiales)</td>
    <td style="padding:6px 10px;text-align:right;font-family:'DM Mono',monospace;font-size:12px;color:var(--blue)" colspan="2">${costMOD2>0?pmMoney(Math.round(costMOD2)):'—'}</td>
  </tr>
  <tr style="background:rgba(74,128,192,.05)">
    <td style="padding:6px 10px;color:var(--cream2);font-size:12px" colspan="2">🏭 Gastos generales (${ggPct2}% de materiales)</td>
    <td style="padding:6px 10px;text-align:right;font-family:'DM Mono',monospace;font-size:12px;color:var(--blue)" colspan="2">${costGG2>0?pmMoney(Math.round(costGG2)):'—'}</td>
  </tr>
  <tr style="font-weight:900;background:rgba(74,144,96,.16);border-top:2px solid var(--green)">
    <td style="padding:10px;font-size:14px;color:var(--green)" colspan="2">💰 COSTO TOTAL con MOD + gastos</td>
    <td style="padding:10px;text-align:right;font-family:'DM Mono',monospace;font-size:12px;color:var(--cream2)">${costFinal>0?pmMoney(Math.round(costFinal/units))+'/ud':'—'}</td>
    <td style="padding:10px;text-align:right;font-family:'DM Mono',monospace;font-size:18px;color:var(--green)">${costFinal>0?pmMoney(Math.round(costFinal)):'Sin costo'}</td>
  </tr>`;

  const notesHtml = r.notes ? `
    <div style="margin-top:16px;padding:12px;background:var(--bg3);border:1px solid var(--border);border-radius:8px">
      <div style="font-size:10px;text-transform:uppercase;letter-spacing:.8px;color:var(--gold);margin-bottom:6px">Procedimiento / Notas</div>
      <pre style="font-size:12px;color:var(--cream2);line-height:1.8;white-space:pre-wrap;font-family:'DM Sans',sans-serif">${r.notes}</pre>
    </div>` : '';

  document.getElementById('rec-vista-content').innerHTML = `
    <div id="rec-print-area">
      <div style="margin-bottom:16px;padding-bottom:12px;border-bottom:2px solid var(--gold);display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:8px">
        <div>
          <div style="font-family:'Playfair Display',serif;font-size:22px;font-weight:900;color:var(--cream)">${icon} ${r.name}</div>
          <div style="font-size:11px;font-family:'DM Mono',monospace;color:var(--gold2);margin-top:2px">${r.code} · factor ×${factor.toFixed(2)} · ${Number.isInteger(units)?units:units.toFixed(1)} unidades</div>
        </div>
        <div style="text-align:right">
          <div style="font-size:11px;color:var(--cream2)">Masa objetivo</div>
          <div style="font-family:'DM Mono',monospace;font-size:24px;font-weight:700;color:var(--gold)">${masaObj}g</div>
          ${merma>0?`<div style="font-size:10px;color:var(--cream2)">+${merma}% merma → ${Math.round(masaTotal)}g</div>`:''}
        </div>
      </div>
      <div style="overflow-x:auto;border:1px solid var(--border);border-radius:var(--r);margin-bottom:12px">
        <table style="width:100%;border-collapse:collapse;font-size:13px">
          <thead><tr style="background:rgba(200,146,42,.1)">
            <th style="padding:7px 10px;text-align:left">Componente</th>
            <th style="padding:7px 10px;text-align:right">% / Cant</th>
            <th style="padding:7px 10px;text-align:right;color:var(--gold)">Gramos</th>
            <th style="padding:7px 10px;text-align:right">Costo</th>
          </tr></thead>
          <tbody>${tbody}</tbody>
        </table>
      </div>
      ${notesHtml}
    </div>`;
}

function recetarioImprimir() {
  const area = document.getElementById('rec-print-area');
  if (!area) return;
  const r = _sbGetRec(_recetarioActual) || (G.recetas||[]).find(x => x.id === _recetarioActual);
  const masa = document.getElementById('rec-masa-obj').value;
  const w = window.open('','_blank','width=900,height=700');
  w.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8">
    <title>${r?r.name:'Receta'} — ${masa}g</title>
    <link href="https://fonts.googleapis.com/css2?family=Playfair+Display:wght@700;900&family=DM+Sans:wght@400;600&family=DM+Mono&display=swap" rel="stylesheet">
    <style>
      *{box-sizing:border-box;margin:0;padding:0}
      body{font-family:'DM Sans',sans-serif;font-size:13px;color:#1a1006;padding:28px;background:#fff}
      h1{font-family:'Playfair Display',serif;font-size:24px;font-weight:900;margin-bottom:4px}
      table{width:100%;border-collapse:collapse}
      th{background:#f5e8d0;padding:7px 10px;text-align:left;font-size:11px;text-transform:uppercase;letter-spacing:.6px}
      td{padding:8px 10px;border-bottom:1px solid #e8dcc8;vertical-align:middle}
      .tot td{font-weight:700;background:#fdf5e6;border-top:2px solid #C8922A;font-size:15px}
      .sub-hd td{background:#eaf0fa;font-size:10px;text-transform:uppercase;letter-spacing:.8px;color:#4060a0}
      .ing-hd td{background:#fdf5e6;font-size:10px;text-transform:uppercase;letter-spacing:.8px;color:#8a5a10}
      .mono{font-family:'DM Mono',monospace}
      .gold{color:#C8922A}
      pre{font-family:'DM Sans',sans-serif;white-space:pre-wrap;line-height:1.8;margin-top:8px;font-size:12px;color:#5a4020}
      .note-box{margin-top:16px;padding:12px;border:1px solid #e0c88a;border-radius:8px}
      .no-print{display:none}
      @media print{body{padding:16px}}
    </style>
  </head><body>`);
  w.document.write(area.innerHTML.replace(/var\(--[^)]+\)/g,'inherit').replace(/class="cpill"/g,''));
  w.document.write('</body></html>');
  w.document.close();
  w.focus();
  setTimeout(() => w.print(), 600);
}

// ── 🖨️ FICHA PROFESIONAL (formato tipo Instituto Lycée) ─────────
// Genera un procedimiento paso a paso. Si la receta ya tiene texto en
// "Notas / Procedimiento" (mr-notes / r.notes), se usa tal cual (una línea
// = un paso). Si no, se genera un procedimiento genérico según la categoría
// de la receta — editable a mano después, guardando el texto definitivo en
// el campo Notas / Procedimiento de la receta para que quede fijo.
function _recetarioGenerarProcedimiento(r, hayRelleno) {
  const notes = (r.notes || '').trim();
  if (notes) {
    return notes.split('\n').map(s => s.trim()).filter(Boolean);
  }

  const cat = r.cat || 'otro';
  const pasos = ['Pesar todos los ingredientes según la tabla anterior.'];

  if (cat === 'pan' || cat === 'pan_mm') {
    pasos.push('Incorporar todos los ingredientes en la amasadora (o en un bol) y amasar hasta obtener una masa homogénea y elástica.');
    pasos.push('Dejar reposar la masa hasta que duplique su volumen.');
    pasos.push('Dividir y formar las piezas según el peso por unidad indicado.');
    if (hayRelleno) pasos.push('Rellenar o cubrir cada pieza según corresponda.');
    pasos.push('Colocar en placas y dejar fermentar hasta que dupliquen su volumen.');
    pasos.push('Realizar cortes si corresponde y cocinar en horno hasta dorar.');
  } else if (cat === 'galleta') {
    pasos.push('Cremar mantequilla y azúcar; incorporar el resto de los ingredientes hasta obtener una masa homogénea.');
    pasos.push('Dejar reposar la masa en refrigeración si la receta lo requiere.');
    pasos.push('Dividir y formar las piezas según el peso por unidad indicado.');
    if (hayRelleno) pasos.push('Rellenar o decorar cada pieza según corresponda.');
    pasos.push('Cocinar en horno hasta dorar u obtener el punto deseado.');
  } else if (cat === 'masa') {
    pasos.push('Mezclar todos los ingredientes hasta obtener una masa homogénea.');
    pasos.push('Dejar reposar según la técnica correspondiente a esta masa base.');
    pasos.push('Utilizar como base o sub-receta dentro del proceso final del producto.');
  } else if (cat === 'relleno' || cat === 'cobertura') {
    pasos.push('Mezclar todos los ingredientes según la técnica correspondiente.');
    pasos.push(cat === 'relleno' ? 'Reservar y usar como relleno del producto final.' : 'Reservar y usar como cobertura del producto final.');
  } else {
    pasos.push('Mezclar todos los ingredientes según la técnica correspondiente al producto.');
    pasos.push('Formar o porcionar según el peso por unidad indicado.');
    if (hayRelleno) pasos.push('Rellenar o cubrir cada pieza según corresponda.');
    pasos.push('Cocinar u hornear hasta el punto deseado.');
  }
  return pasos;
}

function _fichaFilaIng(l) {
  return `<tr>
    <td class="c-num">${Math.round(l.g)}</td>
    <td class="c-num">g</td>
    <td>${(l.flour ? '🌾 ' : '') + l.name}</td>
    <td class="c-num">${l.pct ? parseFloat(l.pct).toFixed(1) + '%' : '—'}</td>
  </tr>`;
}

function _fichaFilaAddon(l) {
  return `<tr>
    <td class="c-num">${Math.round(l.g)}</td>
    <td class="c-num">g</td>
    <td>${l.name}</td>
    <td class="c-num">${l.gPorUnidad ? Math.round(l.gPorUnidad) + 'g/ud' : '—'}</td>
  </tr>`;
}

function recetarioImprimirFicha() {
  const d = _recetarioLastData;
  if (!d) { pmToast && pmToast('Seleccioná y escalá una receta primero'); return; }
  const { r, masaObj, merma, masaTotal, factor, units, ingLines, subLines, addonLines } = d;
  const unidadesTxt = Number.isInteger(units) ? units : units.toFixed(1);

  let ingRows = '';
  if (ingLines.length) {
    ingRows += `<tr class="sec"><td colspan="4">🌾 Ingredientes de masa</td></tr>`;
    ingRows += ingLines.map(_fichaFilaIng).join('');
  }
  if (subLines.length) {
    ingRows += `<tr class="sec"><td colspan="4">🔗 Sub-recetas de masa</td></tr>`;
    ingRows += subLines.map(_fichaFilaIng).join('');
  }

  const rellenoBlock = addonLines.length ? `
    <div class="lbl">Relleno / Cobertura</div>
    <table class="ing">
      <thead><tr><th>Cantidad</th><th>Unidad</th><th>Ingredientes</th><th>Observaciones</th></tr></thead>
      <tbody>${addonLines.map(_fichaFilaAddon).join('')}</tbody>
    </table>` : '';

  const pasos = _recetarioGenerarProcedimiento(r, addonLines.length > 0);
  const pasosHtml = pasos.map(p => `<li>${p}</li>`).join('');

  const w = window.open('', '_blank', 'width=850,height=1000');
  w.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8">
    <title>Ficha — ${r.name}</title>
    <style>
      @page { size: letter; margin: 1.6cm; }
      *{box-sizing:border-box}
      body{font-family:Georgia,'Times New Roman',serif;font-size:12.5px;color:#111;margin:0;padding:26px 30px;background:#fff}
      h1{text-align:center;font-size:19px;margin:0 0 2px;letter-spacing:.5px}
      h2{text-align:center;font-size:14px;margin:0 0 4px;text-decoration:underline}
      .meta{text-align:center;font-size:11px;color:#555;margin-bottom:18px}
      .box{border:1px solid #000;padding:7px 10px;font-weight:bold;font-size:13px;margin-bottom:12px}
      table.ing{width:100%;border-collapse:collapse;margin-bottom:14px;font-size:12px}
      table.ing th{background:#e6e6e6;border:1px solid #000;padding:5px 8px;text-align:center;font-size:11px;text-transform:uppercase;letter-spacing:.4px}
      table.ing td{border:1px solid #000;padding:5px 8px}
      table.ing td.c-num{text-align:center;font-family:'Courier New',monospace}
      tr.sec td{background:#f0f0f0;font-weight:bold;font-size:11px;text-transform:uppercase;letter-spacing:.6px}
      .lbl{font-weight:bold;margin:12px 0 4px;font-size:13px}
      .proc{border:1px solid #000;padding:12px 16px;margin-top:8px}
      .proc .t{font-weight:bold;margin-bottom:8px;font-size:13px}
      .proc ol{margin:0;padding-left:20px}
      .proc li{margin-bottom:6px;line-height:1.45}
      .note{font-size:11px;margin-top:12px;color:#333}
      .toolbar{margin-bottom:14px}
      .toolbar button{font-size:12px;padding:6px 14px;cursor:pointer}
      @media print{ .toolbar{display:none} }
    </style></head><body>
    <div class="toolbar"><button onclick="window.print()">🖨 Imprimir</button></div>
    <h1>PANADERO PROFESIONAL</h1>
    <h2>VARIEDADES DE PANES</h2>
    <div class="meta">PanMaestro · ${r.code} · factor ×${factor.toFixed(2)} · ${unidadesTxt} unidades</div>
    <div class="box">Nombre de la receta: ${(r.name || '').toUpperCase()}</div>
    <table class="ing">
      <thead><tr><th>Cantidad</th><th>Unidad</th><th>Ingredientes</th><th>Observaciones</th></tr></thead>
      <tbody>${ingRows}</tbody>
    </table>
    ${rellenoBlock}
    <div class="proc">
      <div class="t">Procedimiento:</div>
      <ol>${pasosHtml}</ol>
    </div>
    <div class="note">Masa objetivo: ${masaObj}g${merma > 0 ? ` (+${merma}% merma → ${Math.round(masaTotal)}g)` : ''} · Rendimiento: ${unidadesTxt} unidades.</div>
  </body></html>`);
  w.document.close();
  w.focus();
}



// ═══════════════════════════════════════════════════════════
// TARJETAS FLOTANTES DE SUBRECETAS (solo para mirar; no cambia ningún cálculo)
// ☐ en una subreceta → tarjeta con sus componentes para esa cantidad; si trae otra subreceta, otra ☐ y otro nivel.
// En PC la tarjeta se arrastra; en el celular sale como hoja inferior ajustada a la pantalla. La ✕ siempre se ve.
// ═══════════════════════════════════════════════════════════
const _recTj = {};      // id → { padre, chk }
let _recTjN = 0;

function recTjChk(code, g, padre) {
  if (!code || !(g > 0)) return '';
  return ` <input type="checkbox" class="rec-tj-chk" title="Ver los componentes de esta subreceta" data-code="${pmEsc(code)}" data-g="${g}" data-padre="${pmEsc(padre || '')}" onchange="recTjToggle(this)" style="margin-left:8px;transform:scale(1.35);cursor:pointer;vertical-align:middle">`;
}

function recTjCerrar(id) {
  Object.keys(_recTj).filter(k => _recTj[k].padre === id).forEach(recTjCerrar);   // las de más adentro también
  const t = _recTj[id]; if (!t) return;
  if (t.chk) t.chk.checked = false;
  const el = document.getElementById(id); if (el) el.remove();
  delete _recTj[id];
}

function recTjCerrarTodas() {
  Object.keys(_recTj).filter(k => !_recTj[k].padre).forEach(recTjCerrar);
  Object.keys(_recTj).forEach(recTjCerrar);
}

function recTjToggle(chk) {
  if (!chk.checked) { if (chk.dataset.tj) recTjCerrar(chk.dataset.tj); return; }
  const code = chk.dataset.code, g = parseFloat(chk.dataset.g) || 0, padre = chk.dataset.padre || '';
  const ref = (typeof _sbRecLista === 'function' ? _sbRecLista() : []).find(x => x.code === code);
  if (!ref || !(g > 0)) { chk.checked = false; pmToast('No se encontró esa subreceta', 'err'); return; }
  const c = pmCostoReceta(ref, g);
  const ls = c.lines.filter(l => !l.isAddon);
  const harina = ls.filter(l => l.flour).reduce((a, l) => a + l.g, 0);
  const id = 'rectj-' + (++_recTjN);
  chk.dataset.tj = id;
  _recTj[id] = { padre, chk };
  const filas = ls.map(l => {
    const pct = harina > 0 ? (Math.round(l.g / harina * 1000) / 10) + ' %' : '';
    return `<tr style="border-bottom:1px solid var(--border)"><td style="padding:5px 8px">${pmEsc(l.name)}${l.isSub ? recTjChk(l.recCode, l.g, id) : ''}</td><td style="padding:5px 8px;text-align:right;color:var(--cream2);font-size:12px">${pct}</td><td style="padding:5px 8px;text-align:right;font-family:'DM Mono',monospace;font-weight:700;color:var(--gold2)">${Math.round(l.g * 10) / 10} g</td></tr>`;
  }).join('');
  const movil = window.innerWidth <= 700;
  const n = Object.keys(_recTj).length - 1;
  const pos = movil
    ? `left:6px;right:6px;bottom:${6 + n * 6}px;max-height:60vh`
    : `left:${Math.min(window.innerWidth - 380, 60 + n * 30)}px;top:${90 + n * 30}px;width:360px;max-height:70vh`;
  const el = document.createElement('div');
  el.id = id;
  el.style.cssText = `position:fixed;${pos};z-index:${9000 + n};background:var(--bg2,#1d1a17);color:var(--cream,#f1e9dc);border:2px solid var(--gold,#c8922a);border-radius:10px;box-shadow:0 8px 28px rgba(0,0,0,.55);display:flex;flex-direction:column;overflow:hidden`;
  el.innerHTML = `<div class="rec-tj-h" style="display:flex;align-items:center;gap:8px;padding:8px 10px;background:rgba(200,146,42,.18);${movil ? '' : 'cursor:move;'}touch-action:none">
      <div style="flex:1;font-weight:700;font-size:13px">🔗 ${pmEsc(ref.name)} · ${Math.round(g)} g</div>
      <button type="button" onclick="recTjCerrar('${id}')" title="Cerrar" style="flex:none;min-width:34px;height:34px;border:0;border-radius:6px;background:#a33;color:#fff;font-size:18px;font-weight:700;cursor:pointer">✕</button>
    </div>
    <div style="overflow:auto"><table style="width:100%;border-collapse:collapse;font-size:13px"><tbody>${filas}
      <tr style="font-weight:800;background:rgba(200,146,42,.1)"><td style="padding:6px 8px">Total</td><td></td><td style="padding:6px 8px;text-align:right;font-family:'DM Mono',monospace">${Math.round(ls.reduce((a, l) => a + l.g, 0) * 10) / 10} g</td></tr>
    </tbody></table></div>`;
  document.body.appendChild(el);
  if (!movil) {
    const h = el.querySelector('.rec-tj-h');
    h.addEventListener('pointerdown', ev => {
      if (ev.target.closest('button')) return;
      const r0 = el.getBoundingClientRect(), dx = ev.clientX - r0.left, dy = ev.clientY - r0.top;
      const mv = e2 => { el.style.left = Math.max(0, Math.min(window.innerWidth - 60, e2.clientX - dx)) + 'px'; el.style.top = Math.max(0, Math.min(window.innerHeight - 40, e2.clientY - dy)) + 'px'; };
      const up = () => { document.removeEventListener('pointermove', mv); document.removeEventListener('pointerup', up); };
      document.addEventListener('pointermove', mv); document.addEventListener('pointerup', up);
    });
  }
}
