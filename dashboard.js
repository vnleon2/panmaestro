// ── 📊 DASHBOARD ──────────────────────────────────────────
function dashNav(d) {
  const dt = new Date(document.getElementById('dash-date').value + 'T12:00:00');
  dt.setDate(dt.getDate()+d);
  document.getElementById('dash-date').value = dt.toISOString().slice(0,10);
  dashRender();
}

// ── Sincronización general desde Supabase ──
async function syncGeneral() {
  if (!pmDB.disponible()) { pmToast('Sin conexión a Supabase','err'); return; }
  const btn = document.getElementById('sync-btn');
  const st  = document.getElementById('sync-status');
  if (btn) { btn.disabled = true; btn.textContent = '⏳ Sincronizando...'; }
  if (st) st.textContent = '';
  const t0 = Date.now();
  try {
    await Promise.all([
      panCargarSb().catch(e => console.warn('sync pan:', e.message)),
      gallCargarSb().catch(e => console.warn('sync gall:', e.message)),
      restCargarSb().catch(e => console.warn('sync rest:', e.message)),
      ingCargarSb().catch(e => console.warn('sync ing:', e.message)),
      _sbCosteoCargar().catch(e => console.warn('sync costeo:', e.message)),
      _sbCliCargar().catch(e => console.warn('sync cli:', e.message)),
      estCargarSb().catch(e => console.warn('sync estados:', e.message)),
    ]);
    const seg = ((Date.now() - t0) / 1000).toFixed(1);
    if (st) st.textContent = `✓ Sincronizado en ${seg}s`;
    pmToast('Sincronización completa ✓');
  } catch(e) {
    if (st) st.textContent = 'Error en sincronización';
    pmToast('Error al sincronizar','err');
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '☁️ Sincronizar todo'; }
  }
}

// Los pedidos del mes también salen de Supabase. Antes las tarjetas "Pedidos del mes" y "Ventas est. del mes" leían solo
// la copia de este aparato, que se llena únicamente al abrir las pantallas de pedidos: en un aparato que no las había
// abierto salían en 0. Igual que con los gastos: se traen los del mes, se mezclan en G y se repinta si algo cambió.
let _dashPedSbT = {};
async function dashPedidosSincSB(mes, forzar) {
  if (typeof pmDB === 'undefined' || !pmDB.disponible() || typeof PV_CFG === 'undefined') return false;
  if (!forzar && Date.now() - (_dashPedSbT[mes] || 0) < 20000) return false;
  _dashPedSbT[mes] = Date.now();
  const [y, m] = mes.split('-').map(Number);
  const ultimo = new Date(y, m, 0).getDate();
  let rows;
  try {
    rows = await pmDB.get('pedidos', {}, `*&fecha=gte.${mes}-01&fecha=lte.${mes}-${String(ultimo).padStart(2, '0')}`);
  } catch (e) { console.warn('[dashboard] no se pudieron leer los pedidos de Supabase:', e.message); return false; }
  if (!Array.isArray(rows) || !rows.length) return false;
  try {
    await _sbProdEnsureMap();
    const lineas = await pvTraerLineas(rows.map(r => r.id));
    if (rows.some(r => r.cliente_id) && (typeof _sbCliCache === 'undefined' || !_sbCliCache)) {
      try { await _sbCliCargar(); } catch (e) { /* sin clientes: se muestra lo que haya */ }
    }
    let cambio = false;
    const porTipo = { pan: 'pan', galleta: 'galleta', comercial: 'com' };
    for (const tipo of Object.keys(porTipo)) {
      const cfg = PV_CFG[porTipo[tipo]];
      const sbRows = rows.filter(r => r.tipo === tipo);
      if (!sbRows.length) continue;
      const arr = cfg.arr().slice();
      for (const sb of sbRows) {
        const i = arr.findIndex(p => p._sbId === sb.id);
        const nuevo = pvConstruirSeguro(sb, lineas, i >= 0 ? arr[i] : null, cfg);
        if (i < 0 || JSON.stringify(arr[i]) !== JSON.stringify(nuevo)) { if (i >= 0) arr[i] = nuevo; else arr.push(nuevo); cambio = true; }
      }
      if (cambio) { cfg.setArr(arr); pmSave(cfg.saveKey || 'pedidos'); }
    }
    // Si un pedido trae un producto que este aparato aún no conoce, se refresca el catálogo (si no, saldría a ₡0)
    const conocidos = new Set(pmTodosProductos().map(x => x.id));
    const faltan = [...G.pedidosPan, ...G.pedidosGalletas, ...G.pedidosCom]
      .some(p => String(p.date || '').slice(0, 7) === mes && (p.lineas || []).some(l => l.pid && !conocidos.has(l.pid)));
    if (faltan) { try { await panCargarSb(); await gallCargarSb(); await restCargarSb(); cambio = true; } catch (e) { console.warn('[dashboard] catálogo:', e.message); } }
    return cambio;
  } catch (e) { console.warn('[dashboard] pedidos:', e.message); return false; }
}

function dashRender() {
  if (typeof thrKpi === 'function') thrKpi();   // KPI de Throughput (Goldratt), solo lectura
  if (typeof gastosSincSB === 'function') gastosSincSB().then(c => { if (c) dashRender(); });   // los gastos vienen de Supabase
  if (typeof dashPedidosSincSB === 'function') {
    const f0 = document.getElementById('dash-date').value || pmHoy();
    dashPedidosSincSB(f0.slice(0, 7)).then(c => { if (c) dashRender(); });                      // y los pedidos del mes también
  }
  const fecha = document.getElementById('dash-date').value || pmHoy();
  const x = new Date(fecha+'T12:00:00');
  document.getElementById('dash-label').textContent =
    `${DIAS_L[x.getDay()]} ${x.getDate()} de ${MESES_L[x.getMonth()]} ${x.getFullYear()}`;

  const pan  = G.pedidosPan.filter(p=>p.date===fecha);
  const gall = G.pedidosGalletas.filter(p=>p.date===fecha);
  const com  = G.pedidosCom.filter(p=>p.date===fecha);

  // Los cuadros de arriba son del MES de la fecha elegida; la lista de abajo sigue siendo del día
  const mes = fecha.slice(0,7);
  const delMes = p => String(p.date||'').slice(0,7) === mes && !p.anulado;   // un pedido anulado no cuenta ni como pedido ni como venta
  const panM  = G.pedidosPan.filter(delMes);
  const gallM = G.pedidosGalletas.filter(delMes);
  const comM  = G.pedidosCom.filter(delMes);
  const gastosM = G.gastos.filter(g=>String(g.fecha||'').slice(0,7) === mes);

  let rev = 0;
  panM.forEach(p=>rev+=pmTotalPan(p));
  gallM.forEach(p=>rev+=pmTotalGall(p));
  comM.forEach(p=>rev+=pmTotalCom(p));
  const gast = gastosM.reduce((s,g)=>s+g.monto,0);
  // Pendiente = aún no pagado (pan, galletas y comerciales), con la misma regla de "pagado" del resto del sistema
  const pend = [...panM, ...gallM, ...comM].filter(p => !pmEstaPagado(p.status)).length;
  const etqMes = MESES_L[x.getMonth()] + ' ' + x.getFullYear();

  document.getElementById('dash-stats').innerHTML = `
    <div class="stat"><div class="stat-lbl">Pedidos del mes</div><div class="stat-val">${panM.length+gallM.length+comM.length}</div><div class="stat-sub">${pend} pendientes · ${etqMes}</div></div>
    <div class="stat"><div class="stat-lbl">Ventas est. del mes</div><div class="stat-val" style="font-size:16px">${pmMoney(rev)}</div></div>
    <div class="stat"><div class="stat-lbl">Gastos del mes</div><div class="stat-val" style="font-size:16px;color:var(--red)">${pmMoney(gast)}</div></div>
    <div class="stat"><div class="stat-lbl">Margen del mes</div><div class="stat-val" style="font-size:16px;color:var(--green)">${pmMoney(rev-gast)}</div></div>
    <div class="stat" id="dash-logro" onclick="showTab('pg-reporte-ventas')" style="cursor:pointer" title="Abrir el Reporte de ventas"><div class="stat-lbl">Logro vs rolling forecast</div><div class="stat-val" style="font-size:16px">…</div><div class="stat-sub">calculando</div></div>
  `;
  if (typeof dkgLogroPintar === 'function') dkgLogroPintar(fecha);

  const all = [
    ...pan.map(p=>({...p,tipo:'pan'})),
    ...gall.map(p=>({...p,tipo:'gall'})),
    ...com.map(p=>({...p,tipo:'com'}))
  ];

  const el = document.getElementById('dash-list');
  if (!all.length) { el.innerHTML='<div class="ph"><span class="ph-icon">📭</span>Sin pedidos para este día</div>'; return; }
  el.innerHTML = all.map(p=>{
    const icon = p.tipo==='pan'?'🍞':p.tipo==='gall'?'🍪':'🏪';
    const tot  = p.tipo==='pan'?pmTotalPan(p):p.tipo==='gall'?pmTotalGall(p):pmTotalCom(p);
    const items = p.lineas.map(l=>{
      const nom = p.tipo==='gall'?pmNombreGall(l.pid):pmNombrePan(l.pid);
      return `${l.cant}× ${nom}`;
    }).join(', ');
    return `<div class="ped-card">
      <div class="ped-head" style="cursor:default">
        <div class="ped-cli">${icon} ${pmEsc(p.cli)}</div>
        <div class="ped-meta" style="font-size:11px;color:var(--cream2);max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${items||'Sin productos'}</div>
        ${pmBadge(p.status)}
        <div class="ped-total">${pmMoney(tot)}</div>
      </div>
    </div>`;
  }).join('');
}
