// ── 💰 GASTOS ──────────────────────────────────────────

// La verdad de los gastos es Supabase. G.gastos es solo la copia de cada aparato (y el celular podía tenerla vacía o vieja:
// el inicio y la pestaña Gastos salían en ₡0 aunque el reporte, que sí lee de Supabase, los mostraba). Esta función
// trae los gastos de Supabase y los deja en G.gastos; devuelve true si algo cambió (para repintar).
let _gasSbT = 0;
async function gastosSincSB(forzar) {
  if (typeof pmDB === 'undefined' || !pmDB.disponible()) return false;
  if (!forzar && Date.now() - _gasSbT < 20000) return false;
  _gasSbT = Date.now();
  let rows;
  try { rows = await pmDB.get('gastos', {}, '*'); } catch (e) { console.warn('[gastos] no se pudo leer de Supabase:', e.message); return false; }
  if (!Array.isArray(rows)) return false;
  const locales = G.gastos || [];
  const porSb = new Map(locales.filter(g => g._sbId != null).map(g => [String(g._sbId), g]));
  const deSb = rows.map(r => {
    const l = porSb.get(String(r.id));
    return { id: l ? l.id : -Number(r.id), fecha: String(r.fecha || '').slice(0, 10), prov: r.proveedor_nom || '', det: r.detalle || '', monto: Number(r.monto) || 0, cat: r.categoria || '', _sbId: r.id };
  });
  // Los que este aparato anotó y aún no tienen _sbId se conservan, salvo que ya estén en Supabase (misma fecha, proveedor y monto)
  const clave = g => [g.fecha, String(g.prov || '').trim().toLowerCase(), Math.round(g.monto * 100)].join('|');
  const enSb = new Set(deSb.map(clave));
  const pendientes = locales.filter(g => g._sbId == null && !enSb.has(clave(g)));
  const nuevo = [...deSb, ...pendientes];
  const firma = a => a.map(g => g.id + ':' + (g._sbId == null ? '' : g._sbId) + ':' + g.fecha + ':' + g.monto + ':' + g.prov + ':' + g.det + ':' + (g.cat || '')).sort().join('|');
  if (firma(nuevo) === firma(locales)) return false;
  G.gastos = nuevo;
  if (typeof pmSaveLocal === 'function') pmSaveLocal();
  return true;
}
async function gastoAdd() {
  const fecha = document.getElementById('g-fecha').value || pmHoy();
  const prov  = document.getElementById('g-prov').value.trim();
  const det   = document.getElementById('g-det').value.trim();
  const monto = parseFloat(document.getElementById('g-monto').value)||0;
  if (!prov||!monto) { pmToast('Completá proveedor y monto','err'); return; }
  const cie = typeof contMesCerrado === 'function' ? await contMesCerrado(fecha) : '';
  if (cie) { pmToast('Ese mes está cerrado (hasta ' + cie + '). Registrá el gasto con fecha del mes abierto y explicá en el detalle a qué mes pertenece.', 'err', 8000); return; }
  const newId = pmId();
  const cat = (document.getElementById('g-cat') || {}).value || '';
  const met = (document.getElementById('g-met') || {}).value === 'efectivo' ? 'efectivo' : 'sinpe';
  G.gastos.push({ id: newId, fecha, prov, det, monto, metodo: met, cat, _sbId: null });
  document.getElementById('g-prov').value='';
  document.getElementById('g-det').value='';
  document.getElementById('g-monto').value='';
  pmSave('sistema'); gastoRender(); pmToast('Gasto registrado ✓');
  // ── Sesión 8: dual write a Supabase ──
  if (pmDB.disponible()) {
    pmDB.gastos.crear({ fecha, proveedor_nom: prov, detalle: det, monto, metodo_pago: met, categoria: cat || null })
      .then(rows => {
        if (rows?.[0]?.id) {
          const g = G.gastos.find(x => x.id === newId);
          if (g) g._sbId = rows[0].id;
        }
      })
      .catch(e => console.warn('[pmDB] gastoAdd:', e.message));
  }
}

let _gasAnulados = [];   // gastos anulados (tabla gastos_anulados), solo para la vista «Anuladas»

async function gastoCargarAnulados() {
  if (!pmDB.disponible()) { _gasAnulados = []; return; }
  try { _gasAnulados = await pmDB.get('gastos_anulados', {}) || []; }
  catch (e) { _gasAnulados = []; if (/gastos_anulados|relation|schema/i.test(e.message)) pmToast('Para ver gastos anulados corré sql_anulaciones.sql en Supabase', 'err', 6000); }
  gastoRender();
}

function gastoRender() {
  gastosSincSB().then(c => { if (c) gastoRender(); });
  const fil = document.getElementById('g-filtro');
  if (fil && !fil.innerHTML) fil.innerHTML = pmfHTML('gas', { onChange: 'gastoRender', estados: [['', 'Vigentes'], ['anulado', 'Anulados']], txt: 'Proveedor o detalle', conservarEstado: true });
  const s = pmfEstado('gas');
  const anul = s.estado === 'anulado';
  if (anul && !gastoRender._cargoAnul) { gastoRender._cargoAnul = true; gastoCargarAnulados(); }
  if (!anul) gastoRender._cargoAnul = false;
  const base = anul ? _gasAnulados.map(a => ({ id: a.id, fecha: a.fecha, prov: a.proveedor_nom || '', det: a.detalle || '', monto: Number(a.monto) || 0, motivo: a.motivo, anuladoAt: a.anulado_at })) : G.gastos;
  // Mes trae todo el mes; Desde/Hasta afinan dentro de él (el filtro común hace ambas cosas)
  const list0 = base.filter(g => pmfPasaFecha('gas', g.fecha) && pmfPasaTexto('gas', g.prov, g.det));
  const list = [...list0].sort((a,b) => String(b.fecha).localeCompare(String(a.fecha)) || (b.id > a.id ? 1 : -1));
  const total = list.reduce((s,g)=>s+g.monto,0);
  const prom  = list.length ? total/list.length : 0;
  document.getElementById('g-stats').innerHTML = `
    <div class="stat"><div class="stat-lbl">${anul ? 'Total anulado (no cuenta)' : 'Total'}</div><div class="stat-val" style="font-size:18px;color:var(--red)">${pmMoney(total)}</div><div class="stat-sub">${list.length} registros · ${pmfDescripcion('gas')}</div></div>
    <div class="stat"><div class="stat-lbl">Promedio</div><div class="stat-val" style="font-size:18px">${pmMoney(Math.round(prom))}</div><div class="stat-sub">por registro</div></div>
  `;
  const el = document.getElementById('g-list');
  if (!list.length) { el.innerHTML=`<div class="ph"><span class="ph-icon">💰</span>${anul ? 'Sin gastos anulados' : 'Sin gastos registrados'} para ese filtro</div>`; return; }
  el.innerHTML = list.map(g => anul ? `
    <div class="item-row" style="opacity:.7">
      <div style="min-width:48px;font-size:10px;color:var(--cream2)">${pmFmtDateShort(g.fecha)}</div>
      <div style="flex:1"><div class="item-name" style="text-decoration:line-through">${pmEsc(g.prov)}</div><div style="font-size:11px;color:var(--cream2)">${pmEsc(g.det||'')} · <b>Motivo:</b> ${pmEsc(g.motivo || '—')}</div></div>
      <div style="font-family:'DM Mono',monospace;font-size:13px;color:var(--cream2);text-decoration:line-through">${pmMoney(g.monto)}</div>
      <span class="badge" style="background:#F6E5E5;color:#9B3030">ANULADO</span>
    </div>` : `
    <div class="item-row">
      <div style="min-width:48px;font-size:10px;color:var(--cream2)">${pmFmtDateShort(g.fecha)}</div>
      <div style="flex:1"><div class="item-name">${g.prov}</div><div style="font-size:11px;color:var(--cream2)">${g.det||''}${g.cat ? ' · <b>' + pmEsc(g.cat) + '</b>' : ''}</div></div>
      <div style="font-family:'DM Mono',monospace;font-size:13px;color:var(--gold2)">${pmMoney(g.monto)}</div>
      <button class="btn btn-red btn-xs" title="Anular el gasto (no se borra)" onclick="gastoAnular(${g.id})">🚫 Anular</button>
    </div>`).join('');
}

// Anular = el gasto pasa a gastos_anulados con su motivo y deja de contar (reportes, cierre de mes). No se pierde.
async function gastoAnular(id) {
  const g = G.gastos.find(x => x.id === id);
  if (!g) return;
  const cie = typeof contMesCerrado === 'function' ? await contMesCerrado(g.fecha) : '';
  if (cie) { pmToast('Ese gasto es de un mes cerrado (hasta ' + cie + '): no se anula. Corregilo con un asiento del mes abierto que explique el mes al que pertenece.', 'err', 8000); return; }
  const motivo = prompt('Anular el gasto de ' + g.prov + ' por ' + pmMoney(g.monto) + ' (' + g.fecha + ').\nNo se borra: queda en «Anulados» con este motivo y deja de contar.\n\nMotivo de la anulación:');
  if (motivo === null) return;
  if (!motivo.trim()) { pmToast('Hace falta un motivo para anular', 'err'); return; }
  if (g._sbId) {
    if (!pmDB.disponible()) { pmToast('Hace falta conexión con Supabase para anular el gasto', 'err'); return; }
    let auditoId = null;
    try {
      const orig = (await pmDB.get('gastos', { id: g._sbId })) || [];
      const r = await pmDB.insert('gastos_anulados', {
        gasto_id: g._sbId, fecha: g.fecha, proveedor_nom: g.prov, detalle: g.det || '', monto: g.monto,
        motivo: motivo.trim(), original: orig[0] || null
      });
      auditoId = Array.isArray(r) ? (r[0] || {}).id : (r || {}).id;
      await pmDB.gastos.eliminar(g._sbId);
    } catch (e) {
      if (auditoId) { try { await pmDB.hardDelete('gastos_anulados', auditoId); } catch (_) { /* nada más que hacer */ } }   // no dejar una anulación a medias
      pmToast(/gastos_anulados|relation|schema/i.test(e.message) ? 'Para anular gastos corré sql_anulaciones.sql en Supabase' : 'No se pudo anular: ' + e.message, 'err', 8000);
      return;
    }
  }
  G.gastos = G.gastos.filter(x => x.id !== id);
  pmSave('sistema'); gastoRender();
  pmToast('✓ Gasto anulado');
}
