// ── OTIF: motivo de reprogramación, datos en la tarjeta del pedido y reporte ──
// Requiere sql_otif.sql. Sin él, la app sigue funcionando como antes.

// Devuelve 'cliente' | 'panaderia', o null si se cancela.
function otifPedirMotivo() {
  const r = window.prompt('¿Quién pidió el cambio de fecha?\n1 = El cliente (mueve la fecha prometida)\n2 = La panadería (la promesa queda igual)');
  if (r === null) return null;
  const m = { '1': 'cliente', '2': 'panaderia' }[r.trim()];
  if (!m) pmToast('Escribe 1 o 2: la fecha no se cambió', 'err');
  return m || null;
}

async function otifGuardarFecha(sbId, fecha, motivo) {
  try {
    await pmDB.pedidos.editar(sbId, { fecha_entrega: fecha, motivo_reprog: motivo });
  } catch (e) {
    if (!/motivo_reprog/.test(e.message)) throw e;
    await pmDB.pedidos.editar(sbId, { fecha_entrega: fecha });   // falta correr sql_otif.sql
  }
}

const _otifEntregado = st => pmEstaEntregado(st) || ['pagado', 'en recepción pagado'].includes(String(st || '').trim().toLowerCase());

async function otifTarjeta(p, n) {
  if (!p._sbId || !pmDB.disponible()) return;
  let r;
  try {
    r = (await pmDB.get('pedidos', {}, 'status,fecha_solicitada,fecha_prometida,fecha_real,unidades_faltantes&id=eq.' + p._sbId))[0];
  } catch (e) { console.warn('[otif]', e.message); return; }
  const c = document.getElementById('pvtj-otif');
  if (!c || !r || n !== _pvTj.n) return;
  const kv = (k, v) => `<div class="pvtj-kv"><b>${k}</b><span>${v}</span></div>`;
  const f = d => d ? pmFmtDate(d) : '—';
  const ya = _otifEntregado(r.status);
  c.innerHTML =
      kv('Solicitada', ya ? f(r.fecha_solicitada) : `<input type="date" value="${r.fecha_solicitada || ''}" onchange="otifEditar('${p._sbId}','fecha_solicitada',this.value)">`)
    + kv('Prometida', f(r.fecha_prometida))
    + kv('Real', f(r.fecha_real))
    + (ya ? kv('Faltaron (unid.)', `<input type="number" min="0" step="1" value="${r.unidades_faltantes || 0}" style="width:70px" onchange="otifEditar('${p._sbId}','unidades_faltantes',this.value)">`) : '');
}

async function otifEditar(sbId, campo, v) {
  const val = campo === 'unidades_faltantes' ? Math.max(0, Math.round(Number(v) || 0)) : (v || null);
  try { await pmDB.pedidos.editar(sbId, { [campo]: val }); pmToast('Guardado ✓'); }
  catch (e) { pmToast('⚠️ No se guardó: ' + e.message, 'err'); }
}

// Puro: clasifica un pedido. null = todavía no vence, no se mide.
function otifEvaluar(r, hoy) {
  if (r.anulado || !r.fecha_prometida || (!r.fecha_real && r.fecha_prometida >= hoy)) return null;
  const ot = !!r.fecha_real && r.fecha_real <= r.fecha_prometida;
  const full = !!r.fecha_real && !(Number(r.unidades_faltantes) > 0);
  return { ot, full, otif: ot && full };
}

let _otif = { desde: '', hasta: '', html: '' };
function otifFiltro(k, v) { _otif[k] = v; repRender(); }

async function otifReporte() {
  const hoy = pmHoy();
  if (!_otif.desde) _otif.desde = hoy.slice(0, 7) + '-01';
  if (!_otif.hasta) _otif.hasta = hoy;
  const filtro = `<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px">
    <label>Prometida desde <input type="date" value="${_otif.desde}" onchange="otifFiltro('desde',this.value)"></label>
    <label>hasta <input type="date" value="${_otif.hasta}" onchange="otifFiltro('hasta',this.value)"></label></div>`;
  let rows;
  try {
    rows = await pmDB.get('pedidos', {}, `numero_pedido,cliente_nom,tipo,anulado,fecha_solicitada,fecha_prometida,fecha_real,ultimo_motivo,unidades_faltantes&fecha_prometida=gte.${_otif.desde}&fecha_prometida=lte.${_otif.hasta}&order=fecha_prometida.asc&limit=1000`) || [];
  } catch (e) {
    return filtro + `<div>⚠️ No se pudo consultar (¿ya corriste sql_otif.sql?): ${pmEsc(e.message)}</div>`;
  }
  const ev = rows.map(r => ({ r, e: otifEvaluar(r, hoy) })).filter(x => x.e);
  const pct = k => ev.length ? Math.round(ev.filter(x => x.e[k]).length * 100 / ev.length) + ' %' : '—';
  const si = v => v ? '✅' : '❌';
  const f = d => d ? pmFmtDate(d) : '—';
  _otif.html = `<h3>OTIF · ${f(_otif.desde)} a ${f(_otif.hasta)}</h3>
    <p><b>OTIF ${pct('otif')}</b> · A tiempo ${pct('ot')} · Completo ${pct('full')} · ${ev.length} pedidos medidos${rows.length === 1000 ? ' (tope de 1000: acorta el rango)' : ''}</p>
    <div style="overflow-x:auto"><table style="width:100%;font-size:12px"><tr><th>Pedido</th><th>Cliente</th><th>Solicitada</th><th>Prometida</th><th>Real</th><th>Cambio</th><th>A tiempo</th><th>Completo</th></tr>` +
    ev.map(({ r, e }) => `<tr><td>${pmEsc(r.numero_pedido || '')}</td><td>${pmEsc(r.cliente_nom || '')}</td><td>${f(r.fecha_solicitada)}</td><td>${f(r.fecha_prometida)}</td><td>${f(r.fecha_real)}</td><td>${pmEsc(r.ultimo_motivo || '')}</td><td>${si(e.ot)}</td><td>${si(e.full)}</td></tr>`).join('') +
    '</table></div>';
  return filtro + _otif.html + '<button class="btn btn-out" onclick="otifImprimir()">🖨️ Imprimir</button>';
}

function otifImprimir() {
  const w = window.open('', '_blank');
  if (!w) return;
  w.document.write('<meta charset="utf-8"><style>body{font-family:sans-serif}table{border-collapse:collapse}td,th{border:1px solid #999;padding:4px}</style>' + _otif.html);
  w.document.close(); w.print();
}
