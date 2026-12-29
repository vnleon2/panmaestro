// estimacion_clientes.js — Mercadeo › Estrategia de venta › Estimación por cliente (prefijo ecl)
//
// REGLAS (Victor, 11 dic 2026; sql_estimacion_clientes.sql):
//   · Estimador de ventas de abajo hacia arriba: se escribe una lista LIBRE de clientes (no se valida contra Maestros),
//     cada uno con su canal (comercial, doméstico, feria), y por cliente se estima una cantidad por pan y por mes (ventana de 4 meses).
//   · «Resultado por producto»: cada pan con los clientes que lo comprarían, las cantidades parciales y el total por mes.
//   · «Actualizar rolling forecast» NO escribe el forecast: arma el BORRADOR de la pantalla del Rolling forecast, donde se validan
//     las cercas de tiempo (rojo si no cumple, excepción ejecutiva para el mes siguiente) y se emite como revisión numerada.
//     Sustituye la columna completa de cada mes donde se estimó algo (el pan sin estimar queda en 0); los meses sin ninguna
//     estimación no se tocan.
//   · Cada estimación es un documento numerado (EST-0000001…): se crea, se modifica y se anula (sin borrar, conserva el número);
//     la lista se filtra por fechas y por texto.
// Reutiliza de Costos: productos (_cstRutProd), categorías de mercadeo (_cstBudCats/_cstBudProdCat) y la carga de datos.
// Reutiliza del forecast: _mfrBorr, mfrBase, mfrRegla, mfrEtiqueta, mfrCargar, mpfCargar (mps_forecast*.js).

const ECL_CANALES = { comercial: 'Comercial', domestico: 'Doméstico', feria: 'Feria' };
let _eclDocs = [];          // est_cli_doc
let _eclTot = {};           // doc_id → unidades estimadas
let _eclFor = {};           // 'producto_id|AAAA-MM' → unidades vigentes del forecast (para comparar)
let _eclFil = { desde: '', hasta: '', q: '' };
let _eclF = null;           // documento abierto: { id, numero, fecha, nota, mes0, clientes[], cel{}, sel, anulada, motivo, vista, sucio }
let _eclFalta = false;
let _eclQ = '';             // buscador de panes dentro de la matriz
let _eclSolo = false;       // solo panes con cantidad para el cliente

function _eclR(n) { return Math.round(n * 100) / 100; }
function _eclUid() { return 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
function _eclFecha(s) { const t = String(s || '').slice(0, 10).split('-'); return t.length === 3 ? t[2] + '/' + t[1] + '/' + t[0] : ''; }
function _eclMeses() { return [0, 1, 2, 3].map(i => _cstBudSumarMes(_eclF.mes0, i)); }
function _eclCanal(c) { return ECL_CANALES[c] || c; }
function _eclRoot() { return document.getElementById('ecl-root'); }

// ── Carga ───────────────────────────────────────────────────
async function eclInit() {
  const root = _eclRoot();
  if (!root) return;
  root.innerHTML = '<div class="ph"><span class="ph-icon">⏳</span>Cargando...</div>';
  if (!(await cstBudAsegurarCostos())) { root.innerHTML = '<div class="ph"><span class="ph-icon">⚠️</span>No se pudieron cargar los datos de Costos</div>'; return; }
  await cstBudCargarDatos();
  _eclFalta = false;
  try {
    const [docs, lin, fc] = await Promise.all([
      pmDB.get('est_cli_doc', {}, '*&order=numero.desc&limit=2000'),
      pmDB.get('est_cli_lin', {}, 'doc_id,unidades&limit=100000'),
      pmDB.get('mps_forecast')
    ]);
    _eclDocs = docs || [];
    _eclTot = {};
    (lin || []).forEach(x => { _eclTot[x.doc_id] = (_eclTot[x.doc_id] || 0) + Number(x.unidades); });
    _eclFor = {};
    (fc || []).forEach(r => { _eclFor[r.producto_id + '|' + String(r.mes).slice(0, 7)] = Number(r.unidades); });
  } catch (e) {
    _eclDocs = [];
    if (/PGRST205|Could not find the table|42P01|404/.test(e.message)) _eclFalta = true;
    else pmToast('⚠️ ' + e.message, 'err');
  }
  eclRender();
}
function eclVig(pid, ym) { const k = pid + '|' + ym; return k in _eclFor ? _eclFor[k] : _cstBudUn(pid, ym); }

// ── Utilidades de la matriz ─────────────────────────────────
function _eclGrupos(prods) {
  prods = pmOrdenarProds(prods, pmOrdenGet('estcli', 'codigo'));
  const grupos = [], usadas = new Set();
  _cstBudCats.forEach(c => {
    const lst = prods.filter(p => _cstBudProdCat[p.id] === c.id);
    if (lst.length) { grupos.push({ nombre: c.nombre, prods: lst }); lst.forEach(p => usadas.add(p.id)); }
  });
  const resto = prods.filter(p => !usadas.has(p.id));
  if (resto.length) grupos.push({ nombre: 'Sin categoría de mercadeo', prods: resto });
  return grupos;
}
function eclOrden(v) { pmOrdenSet('estcli', v); eclRender(); }
function _eclCel(uid, pid, ym) { return _eclF.cel[uid + '|' + pid + '|' + ym] || 0; }
function _eclTotCli(uid) { let t = 0; Object.keys(_eclF.cel).forEach(k => { if (k.startsWith(uid + '|')) t += _eclF.cel[k]; }); return t; }
function _eclTotProdMes(pid, ym) { let t = 0; _eclF.clientes.forEach(c => { t += _eclCel(c.uid, pid, ym); }); return t; }
function _eclTotMes(ym) { let t = 0; _cstRutProd.forEach(p => { t += _eclTotProdMes(p.id, ym); }); return t; }
function _eclHay() { return Object.keys(_eclF.cel).length > 0; }

// ── Pantalla: lista de estimaciones ─────────────────────────
function eclRender() {
  const root = _eclRoot();
  if (!root) return;
  if (_eclFalta) { root.innerHTML = '<div class="card" style="border-color:#B45309"><b>Falta correr sql_estimacion_clientes.sql</b> en Supabase para usar la estimación por cliente.</div>'; return; }
  if (_eclF) { eclEditorRender(); return; }
  const q = _eclFil.q.trim().toLowerCase();
  const docs = _eclDocs.filter(d => (!_eclFil.desde || d.fecha >= _eclFil.desde) && (!_eclFil.hasta || d.fecha <= _eclFil.hasta)
    && (!q || (d.numero + ' ' + (d.nota || '') + ' ' + (d.anulada_motivo || '') + ' ' + (d.clientes || []).map(c => c.nombre).join(' ')).toLowerCase().includes(q)));
  const TD = 'padding:6px 8px;border-bottom:1px solid #E2E8F0;font-size:12px';
  const filas = docs.map(d => {
    const ms = _cstBudMesTxt(String(d.mes_desde).slice(0, 7)) + ' → ' + _cstBudMesTxt(_cstBudSumarMes(String(d.mes_desde).slice(0, 7), 3));
    return `<tr${d.anulada ? ' style="opacity:.55"' : ''}>
      <td style="${TD};font-weight:700">${pmEsc(d.numero)}</td><td style="${TD}">${_eclFecha(d.fecha)}</td><td style="${TD}">${ms}</td>
      <td style="${TD};text-align:right">${(d.clientes || []).length}</td><td style="${TD};text-align:right">${_cstNum(_eclTot[d.id] || 0, 0)}</td>
      <td style="${TD}">${pmEsc(d.nota || '')}${d.anulada ? `<br><span style="color:var(--red)">ANULADA${d.anulada_motivo ? ': ' + pmEsc(d.anulada_motivo) : ''}</span>` : ''}</td>
      <td style="${TD};white-space:nowrap"><button class="btn btn-out btn-sm" onclick="eclAbrir('${d.id}')">${d.anulada ? 'Ver' : 'Abrir'}</button></td></tr>`;
  }).join('');
  root.innerHTML = `
    <div class="card">
      <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
        <label style="font-size:12px;display:flex;align-items:center;gap:6px">Desde <input type="date" value="${_eclFil.desde}" onchange="eclFiltro('desde',this.value)"></label>
        <label style="font-size:12px;display:flex;align-items:center;gap:6px">Hasta <input type="date" value="${_eclFil.hasta}" onchange="eclFiltro('hasta',this.value)"></label>
        <input type="text" placeholder="Buscar número, nota o cliente…" value="${pmEsc(_eclFil.q)}" onchange="eclFiltro('q',this.value)" style="width:240px">
        <span style="flex:1"></span>
        <button class="btn btn-gold btn-sm" onclick="eclNueva()">＋ Nueva estimación</button>
      </div>
    </div>
    <div class="card" style="padding:0;overflow-x:auto">
      <table style="border-collapse:collapse;width:100%;min-width:760px"><thead><tr style="font-size:10px;text-transform:uppercase;color:var(--cream2)">
        <th style="${TD};text-align:left">Número</th><th style="${TD};text-align:left">Fecha</th><th style="${TD};text-align:left">Ventana</th>
        <th style="${TD};text-align:right">Clientes</th><th style="${TD};text-align:right">Unidades</th><th style="${TD};text-align:left">Nota</th><th style="${TD}"></th></tr></thead>
        <tbody>${filas || `<tr><td colspan="7" style="${TD};text-align:center;color:var(--cream2)">${_eclDocs.length ? 'Ninguna estimación coincide con el filtro' : 'Aún no hay estimaciones: crea la primera con «Nueva estimación»'}</td></tr>`}</tbody></table>
    </div>
    <div style="font-size:11px;color:var(--cream2);margin:4px 2px 0">Aquí estimas lo que venderás por cliente, pan y mes. Al terminar, «Actualizar rolling forecast» arma el borrador del forecast para que se revise contra las cercas de tiempo y se emita como revisión numerada.</div>`;
}
function eclFiltro(k, v) { _eclFil[k] = v; eclRender(); }

// ── Abrir / crear ───────────────────────────────────────────
function eclNueva() {
  _eclF = { id: null, numero: '', fecha: pmHoy(), nota: '', mes0: _cstBudSumarMes(pmHoy().slice(0, 7), 1), clientes: [], cel: {}, sel: null, anulada: false, motivo: '', vista: 'cli', sucio: false };
  _eclQ = ''; _eclSolo = false;
  eclRender();
}
async function eclAbrir(id) {
  const d = _eclDocs.find(x => x.id === id);
  if (!d) return;
  let lin = [];
  try { lin = await pmDB.get('est_cli_lin', { doc_id: id }, '*&limit=100000') || []; } catch (e) { pmToast('⚠️ ' + e.message, 'err'); return; }
  const cel = {};
  lin.forEach(l => { cel[l.cli + '|' + l.producto_id + '|' + String(l.mes).slice(0, 7)] = Number(l.unidades); });
  const clientes = (d.clientes || []).map(c => ({ uid: c.uid, nombre: c.nombre, canal: c.canal, cliente_id: c.cliente_id }));
  _eclF = { id, numero: d.numero, fecha: String(d.fecha).slice(0, 10), nota: d.nota || '', mes0: String(d.mes_desde).slice(0, 7), clientes, cel, sel: clientes[0] ? clientes[0].uid : null, anulada: !!d.anulada, motivo: d.anulada_motivo || '', vista: 'cli', sucio: false };
  _eclQ = ''; _eclSolo = false;
  eclRender();
}
async function eclCerrar() {
  if (_eclF && _eclF.sucio && !confirm('Hay cambios sin guardar. ¿Salir sin guardar?')) return;
  _eclF = null;
  await eclInit();
}
function eclCab(k, v) { _eclF[k] = v; _eclF.sucio = true; }
function eclMesNav(d) { _eclF.mes0 = _cstBudSumarMes(_eclF.mes0, d); _eclF.sucio = true; eclEditorRender(); }
function eclVista(v) { _eclF.vista = v; eclEditorRender(); }

// ── Clientes ────────────────────────────────────────────────
function eclAddCliente() {
  const n = document.getElementById('ecl-cn'), c = document.getElementById('ecl-cc');
  const nombre = (n.value || '').trim();
  if (!nombre) { pmToast('Escribe el nombre del cliente', 'err'); return; }
  nombre.split(/\n|;/).map(s => s.trim()).filter(Boolean).forEach(nm => {
    const cli = { uid: _eclUid(), nombre: nm, canal: c.value };
    _eclF.clientes.push(cli); _eclF.sel = cli.uid;
  });
  _eclF.sucio = true;
  eclEditorRender();
}
function eclSelCliente(uid) { _eclF.sel = uid; eclEditorRender(); }
function eclCanalCli(uid, v) { const c = _eclF.clientes.find(x => x.uid === uid); if (c) { c.canal = v; _eclF.sucio = true; eclEditorRender(); } }
function eclRenCliente(uid) {
  const c = _eclF.clientes.find(x => x.uid === uid);
  const v = c && prompt('Nombre del cliente:', c.nombre);
  if (v && v.trim()) { c.nombre = v.trim(); _eclF.sucio = true; eclEditorRender(); }
}
function eclQuitarCliente(uid) {
  const c = _eclF.clientes.find(x => x.uid === uid);
  if (!c) return;
  const t = _eclTotCli(uid);
  if (t > 0 && !confirm(`${c.nombre} tiene ${_cstNum(t, 0)} unidades estimadas. ¿Quitarlo con sus cantidades?`)) return;
  _eclF.clientes = _eclF.clientes.filter(x => x.uid !== uid);
  Object.keys(_eclF.cel).forEach(k => { if (k.startsWith(uid + '|')) delete _eclF.cel[k]; });
  if (_eclF.sel === uid) _eclF.sel = _eclF.clientes[0] ? _eclF.clientes[0].uid : null;
  _eclF.sucio = true;
  eclEditorRender();
}

// ── Cantidades ──────────────────────────────────────────────
function eclSet(pid, ym, valor) {
  const uid = _eclF.sel, k = uid + '|' + pid + '|' + ym, txt = String(valor).trim();
  if (txt === '') delete _eclF.cel[k];
  else {
    const n = parseFloat(txt.replace(',', '.'));
    if (isNaN(n) || n < 0) { pmToast('Ingresa una cantidad de 0 o más', 'err'); delete _eclF.cel[k]; }
    else if (n === 0) delete _eclF.cel[k];
    else _eclF.cel[k] = _eclR(n);
  }
  _eclF.sucio = true;
  const set = (id, t) => { const el = document.getElementById(id); if (el) el.textContent = t; };
  _eclMeses().forEach(m => { let t = 0; _cstRutProd.forEach(p => { t += _eclCel(uid, p.id, m); }); set('ecl-tm-' + m, t > 0 ? _cstNum(t, 0) : '—'); });
  let tp = 0; _eclMeses().forEach(m => { tp += _eclCel(uid, pid, m); });
  set('ecl-tp-' + pid, tp > 0 ? _cstNum(tp, 0) : '—');
  const tc = _eclTotCli(uid); set('ecl-tc-' + uid, tc > 0 ? _cstNum(tc, 0) + ' u' : '—');
}
function eclBuscar(v) {
  _eclQ = String(v || '').toLowerCase();
  document.querySelectorAll('#ecl-matriz tr[data-q]').forEach(tr => { tr.style.display = !_eclQ || tr.dataset.q.includes(_eclQ) ? '' : 'none'; });
}
function eclSolo() { _eclSolo = !_eclSolo; eclEditorRender(); }

// ── Editor ──────────────────────────────────────────────────
function eclEditorRender() {
  const root = _eclRoot(), f = _eclF;
  if (!root || !f) return;
  const meses = _eclMeses(), ro = f.anulada;
  const dis = ro ? 'disabled' : '';
  const cab = `<div class="card">
    <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
      <button class="btn btn-out btn-sm" onclick="eclCerrar()">← Estimaciones</button>
      <b style="font-size:15px">${f.id ? pmEsc(f.numero) : 'Nueva estimación'}</b>${ro ? '<span class="badge" style="background:rgba(220,38,38,.12);color:var(--red)">ANULADA</span>' : ''}
      <label style="font-size:12px;display:flex;align-items:center;gap:6px">Fecha <input type="date" value="${f.fecha}" ${dis} onchange="eclCab('fecha',this.value)"></label>
      <label style="font-size:12px;display:flex;align-items:center;gap:6px;flex:1;min-width:200px">Nota <input type="text" value="${pmEsc(f.nota)}" ${dis} placeholder="Ej. estimación de enero a abril" onchange="eclCab('nota',this.value)" style="flex:1"></label>
    </div>
    <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-top:8px">
      <button class="btn btn-out btn-sm" onclick="eclMesNav(-1)" title="Mover la ventana un mes atrás">◀</button>
      <b style="font-size:13px">${_cstBudMesTxt(meses[0])} → ${_cstBudMesTxt(meses[3])}</b>
      <button class="btn btn-out btn-sm" onclick="eclMesNav(1)" title="Mover la ventana un mes adelante">▶</button>
      <span style="font-size:11px;color:var(--cream2)">4 meses. ${meses.map(m => _cstBudMesTxt(m) + ' ' + mfrEtiqueta(m)).join(' · ')}</span>
      <span style="flex:1"></span>
      ${ro ? '' : `<button class="btn btn-sm" onclick="eclGuardar()">💾 Guardar${f.sucio ? ' *' : ''}</button>`}
      ${(!ro && f.id) ? '<button class="btn btn-out btn-sm" onclick="eclAnular()">Anular</button>' : ''}
    </div>
  </div>
  <div class="pills"><button class="pill ${f.vista === 'cli' ? 'on' : ''}" onclick="eclVista('cli')">👥 Por cliente</button><button class="pill ${f.vista === 'prod' ? 'on' : ''}" onclick="eclVista('prod')">📦 Resultado por producto</button></div>`;
  root.innerHTML = cab + (f.vista === 'cli' ? _eclVistaCliente(meses, dis) : _eclVistaProducto(meses));
}

function _eclVistaCliente(meses, dis) {
  const f = _eclF;
  const lista = f.clientes.map(c => {
    const t = _eclTotCli(c.uid), on = c.uid === f.sel;
    return `<div style="display:flex;gap:6px;align-items:center;padding:6px 8px;border-bottom:1px solid #E2E8F0;${on ? 'background:#FEF3C7' : ''};cursor:pointer" onclick="eclSelCliente('${c.uid}')">
      <div style="flex:1;min-width:0"><b style="font-size:13px">${pmEsc(c.nombre)}</b><br><span style="font-size:11px;color:var(--cream2)">${_eclCanal(c.canal)} · <span id="ecl-tc-${c.uid}">${t > 0 ? _cstNum(t, 0) + ' u' : '—'}</span></span></div>
      ${dis ? '' : `<select onclick="event.stopPropagation()" onchange="eclCanalCli('${c.uid}',this.value)" style="width:auto;font-size:11px">${Object.keys(ECL_CANALES).map(k => `<option value="${k}" ${c.canal === k ? 'selected' : ''}>${ECL_CANALES[k]}</option>`).join('')}</select>
      <button class="btn btn-out btn-sm" title="Renombrar" onclick="event.stopPropagation();eclRenCliente('${c.uid}')">✎</button>
      <button class="btn btn-out btn-sm" title="Quitar" onclick="event.stopPropagation();eclQuitarCliente('${c.uid}')">✕</button>`}</div>`;
  }).join('');
  const panel = `<div class="card" style="padding:0;min-width:300px;max-width:380px;flex:0 0 340px">
    <div style="padding:8px"><div class="ctitle" style="margin-bottom:6px">Clientes (${f.clientes.length})</div>
      ${dis ? '' : `<div style="display:flex;gap:6px;flex-wrap:wrap"><input type="text" id="ecl-cn" placeholder="Nombre (libre; varios separados por ;)" style="flex:1;min-width:140px" onkeydown="if(event.key==='Enter')eclAddCliente()">
        <select id="ecl-cc" style="width:auto">${Object.keys(ECL_CANALES).map(k => `<option value="${k}">${ECL_CANALES[k]}</option>`).join('')}</select>
        <button class="btn btn-gold btn-sm" onclick="eclAddCliente()">＋</button></div>`}</div>
    ${lista || '<div style="padding:10px;font-size:12px;color:var(--cream2)">Agrega los clientes que vas a estimar.</div>'}</div>`;
  const cli = f.clientes.find(c => c.uid === f.sel);
  let matriz;
  if (!cli) matriz = '<div class="card" style="flex:1"><div class="ph"><span class="ph-icon">👥</span>Agrega o escoge un cliente para estimar lo que le venderás</div></div>';
  else {
    const TH = 'padding:4px 6px;border-bottom:1px solid #E2E8F0;font-size:10px;letter-spacing:.6px;text-transform:uppercase;color:var(--cream2)';
    const CEL = 'padding:3px 6px;border-bottom:1px solid #E2E8F0;font-size:12px';
    const grupos = _eclGrupos(_cstRutProd.slice());
    const filas = grupos.map(g => {
      const ps = g.prods.filter(p => !_eclSolo || meses.some(m => _eclCel(cli.uid, p.id, m) > 0));
      if (!ps.length) return '';
      return `<tr style="background:#F1F5F9"><td colspan="${meses.length + 2}" style="${CEL};font-weight:600">${pmEsc(g.nombre)}</td></tr>` + ps.map(p => {
        let tp = 0; meses.forEach(m => { tp += _eclCel(cli.uid, p.id, m); });
        return `<tr data-q="${pmEsc((p.codigo + ' ' + p.nombre).toLowerCase())}"${_eclQ && !(p.codigo + ' ' + p.nombre).toLowerCase().includes(_eclQ) ? ' style="display:none"' : ''}>
          <td style="${CEL};white-space:nowrap"><span style="color:var(--cream2);font-size:11px">${pmEsc(p.codigo || '')}</span> ${pmEsc(p.nombre)}</td>
          ${meses.map(m => { const v = _eclCel(cli.uid, p.id, m); return `<td style="${CEL}"><input type="number" min="0" step="1" value="${v > 0 ? v : ''}" ${dis} onchange="eclSet('${p.id}','${m}',this.value)" onfocus="this.select()" style="width:70px;text-align:right"></td>`; }).join('')}
          <td style="${CEL};text-align:right;font-weight:600" id="ecl-tp-${p.id}">${tp > 0 ? _cstNum(tp, 0) : '—'}</td></tr>`;
      }).join('');
    }).join('');
    matriz = `<div style="flex:1;min-width:360px"><div class="card" style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
        <b>${pmEsc(cli.nombre)}</b><span style="font-size:12px;color:var(--cream2)">${_eclCanal(cli.canal)}</span><span style="flex:1"></span>
        ${pmOrdenSelHTML('estcli', 'codigo', 'eclOrden')}
        <input type="text" placeholder="Buscar pan…" value="${pmEsc(_eclQ)}" oninput="eclBuscar(this.value)" style="width:160px">
        <button class="btn btn-out btn-sm" onclick="eclSolo()">${_eclSolo ? '👁 Ver todos los panes' : '👁 Solo con cantidad'}</button></div>
      <div class="card" style="padding:0;overflow-x:auto"><table id="ecl-matriz" style="border-collapse:collapse;width:100%;min-width:520px">
        <thead><tr><th style="${TH};text-align:left">Pan (unidades al mes)</th>${meses.map(m => `<th style="${TH};text-align:right">${_cstBudMesTxt(m)}</th>`).join('')}<th style="${TH};text-align:right">Total</th></tr></thead>
        <tbody>${filas}</tbody>
        <tfoot><tr style="background:#F8FAFC"><td style="${CEL};font-weight:600">Total de este cliente</td>${meses.map(m => { let t = 0; _cstRutProd.forEach(p => { t += _eclCel(cli.uid, p.id, m); }); return `<td style="${CEL};text-align:right;font-weight:600" id="ecl-tm-${m}">${t > 0 ? _cstNum(t, 0) : '—'}</td>`; }).join('')}<td style="${CEL}"></td></tr></tfoot>
      </table></div></div>`;
  }
  return `<div style="display:flex;gap:10px;align-items:flex-start;flex-wrap:wrap">${panel}${matriz}</div>`;
}

function _eclVistaProducto(meses) {
  const f = _eclF;
  const TH = 'padding:4px 6px;border-bottom:1px solid #E2E8F0;font-size:10px;letter-spacing:.6px;text-transform:uppercase;color:var(--cream2)';
  const CEL = 'padding:4px 6px;border-bottom:1px solid #E2E8F0;font-size:12px';
  const MONO = ";text-align:right;font-family:'DM Mono',monospace;white-space:nowrap";
  const n = v => v > 0 ? _cstNum(v, 0) : '—';
  const grupos = _eclGrupos(_cstRutProd.slice());
  const filas = grupos.map(g => {
    const ps = g.prods.filter(p => meses.some(m => _eclTotProdMes(p.id, m) > 0));
    if (!ps.length) return '';
    return `<tr style="background:#F1F5F9"><td colspan="${meses.length + 2}" style="${CEL};font-weight:600">${pmEsc(g.nombre)}</td></tr>` + ps.map(p => {
      const tot = meses.reduce((a, m) => a + _eclTotProdMes(p.id, m), 0);
      const det = f.clientes.filter(c => meses.some(m => _eclCel(c.uid, p.id, m) > 0)).map(c => {
        const t = meses.reduce((a, m) => a + _eclCel(c.uid, p.id, m), 0);
        return `<tr><td style="${CEL};padding-left:26px;color:var(--cream2)">${pmEsc(c.nombre)} <span style="font-size:10px">· ${_eclCanal(c.canal)}</span></td>${meses.map(m => `<td style="${CEL}${MONO};color:var(--cream2)">${n(_eclCel(c.uid, p.id, m))}</td>`).join('')}<td style="${CEL}${MONO};color:var(--cream2)">${n(t)}</td></tr>`;
      }).join('');
      return `<tr><td style="${CEL};font-weight:600;white-space:nowrap"><span style="color:var(--cream2);font-size:11px">${pmEsc(p.codigo || '')}</span> ${pmEsc(p.nombre)}</td>${meses.map(m => `<td style="${CEL}${MONO};font-weight:600">${n(_eclTotProdMes(p.id, m))}</td>`).join('')}<td style="${CEL}${MONO};font-weight:700">${n(tot)}</td></tr>${det}`;
    }).join('');
  }).join('');
  const vigMes = m => _cstRutProd.reduce((a, p) => a + eclVig(p.id, m), 0);
  const pie = (lbl, fn, bold) => `<tr style="background:#F8FAFC"><td style="${CEL};font-weight:600">${lbl}</td>${meses.map(m => `<td style="${CEL}${MONO};${bold ? 'font-weight:700' : ''}">${fn(m)}</td>`).join('')}<td style="${CEL}"></td></tr>`;
  const hay = meses.some(m => _eclTotMes(m) > 0);
  const aplicables = meses.filter(m => _eclTotMes(m) > 0);
  return `<div class="card" style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
      ${pmOrdenSelHTML('estcli', 'codigo', 'eclOrden')}<span style="flex:1"></span>
      <span style="font-size:12px;color:var(--cream2)">${hay ? 'Meses con estimación: ' + aplicables.map(m => _cstBudMesTxt(m)).join(', ') : 'Aún no hay cantidades estimadas'}</span>
      ${f.anulada ? '' : `<button class="btn btn-gold btn-sm" ${hay ? '' : 'disabled'} onclick="eclActualizar()" title="Arma el borrador del Rolling forecast con estos totales; allí se validan las cercas y se emite la revisión">🔭 Actualizar rolling forecast</button>`}</div>
    <div class="card" style="padding:0;overflow-x:auto"><table style="border-collapse:collapse;width:100%;min-width:560px">
      <thead><tr><th style="${TH};text-align:left">Pan · clientes</th>${meses.map(m => `<th style="${TH};text-align:right">${_cstBudMesTxt(m)}</th>`).join('')}<th style="${TH};text-align:right">Total</th></tr></thead>
      <tbody>${filas || `<tr><td colspan="${meses.length + 2}" style="${CEL};text-align:center;color:var(--cream2)">Sin cantidades estimadas</td></tr>`}</tbody>
      <tfoot>${pie('Total estimado', m => n(_eclTotMes(m)), 1)}${pie('Forecast vigente hoy', m => n(vigMes(m)))}
      ${pie('Diferencia', m => { const d = _eclTotMes(m) - vigMes(m); return _eclTotMes(m) > 0 ? (d > 0 ? '+' : '') + _cstNum(d, 0) : '—'; })}</tfoot></table></div>
    <div style="font-size:11px;color:var(--cream2);margin:4px 2px 0">«Actualizar rolling forecast» sustituye la columna completa de cada mes donde estimaste algo (el pan sin estimar queda en 0) y deja los demás meses como están. No escribe el forecast: arma el borrador en Mercadeo › Rolling forecast, donde se validan las cercas de tiempo y se emite como revisión numerada.</div>`;
}

// ── Guardar / anular ────────────────────────────────────────
async function eclGuardar(silencio) {
  const f = _eclF;
  if (!f || f.anulada) return false;
  if (!f.fecha) { pmToast('Falta la fecha', 'err'); return false; }
  const cab = { fecha: f.fecha, mes_desde: f.mes0 + '-01', nota: (f.nota || '').trim() || null, clientes: f.clientes.map(c => ({ uid: c.uid, nombre: c.nombre, canal: c.canal, cliente_id: c.cliente_id })) };
  const uids = new Set(f.clientes.map(c => c.uid));
  const filas = id => Object.keys(f.cel).filter(k => f.cel[k] > 0 && uids.has(k.split('|')[0])).map(k => {
    const [cli, pid, ym] = k.split('|');
    return { doc_id: id, cli, mes: ym + '-01', producto_id: pid, unidades: f.cel[k] };
  });
  try {
    let id = f.id;
    if (id) {
      await pmDB.update('est_cli_doc', id, Object.assign({}, cab, { updated_at: new Date().toISOString() }));
      const viejas = (await pmDB.get('est_cli_lin', { doc_id: id }, 'id&limit=100000') || []).map(x => x.id);
      if (viejas.length) await pmDB.hardDeleteMany('est_cli_lin', viejas);
    } else {
      const n = await _corrSiguiente('est_cliente');
      if (!n) { pmToast('No pude asignar el número del documento', 'err'); return false; }
      const d = await pmDB.insert('est_cli_doc', Object.assign({ numero: _corrFmt(n, 'EST-') }, cab));
      const r = Array.isArray(d) ? d[0] : d;
      id = r.id; f.id = id; f.numero = r.numero || _corrFmt(n, 'EST-');
    }
    const lns = filas(id);
    for (let i = 0; i < lns.length; i += 400) await pmDB.insert('est_cli_lin', lns.slice(i, i + 400), false);
    f.sucio = false;
    if (!silencio) pmToast('Guardada ' + f.numero);
    eclEditorRender();
    return true;
  } catch (e) { pmToast('⚠️ ' + e.message, 'err'); return false; }
}
async function eclAnular() {
  const f = _eclF;
  if (!f || !f.id) return;
  const m = prompt(`Anular ${f.numero}. Motivo (obligatorio). El documento se conserva con su número:`);
  if (!m || !m.trim()) return;
  try {
    await pmDB.update('est_cli_doc', f.id, { anulada: true, anulada_motivo: m.trim(), anulada_at: new Date().toISOString(), updated_at: new Date().toISOString() });
    pmToast('Anulada ' + f.numero);
    _eclF = null;
    await eclInit();
  } catch (e) { pmToast('⚠️ ' + e.message, 'err'); }
}

// ── Actualizar rolling forecast (arma el BORRADOR; no escribe el forecast) ──
async function eclActualizar() {
  const f = _eclF;
  if (!f || f.anulada) return;
  const meses = _eclMeses().filter(m => _eclTotMes(m) > 0);
  if (!meses.length) { pmToast('No hay cantidades estimadas', 'err'); return; }
  await mfrCargar();
  const aplicables = meses.filter(m => _mfrOffset(m) >= 1), fuera = meses.filter(m => _mfrOffset(m) < 1);
  if (!aplicables.length) { pmToast('Los meses estimados ya pasaron o son el mes en curso (congelado): no hay nada que enviar al forecast', 'err'); return; }
  const txt = 'Se sustituirá la columna completa de: ' + aplicables.map(m => _cstBudMesTxt(m) + ' (' + mfrEtiqueta(m) + ')').join(', ') + '.\n'
    + 'Los panes sin estimación quedan en 0 y los meses no estimados no se tocan.' + (fuera.length ? '\nNo se incluyen (ya pasaron o es el mes en curso): ' + fuera.map(m => _cstBudMesTxt(m)).join(', ') + '.' : '')
    + '\n\nEsto arma el BORRADOR del Rolling forecast: allí se validan las cercas de tiempo y se emite como revisión numerada. ¿Seguir?';
  if (!confirm(txt)) return;
  if ((f.sucio || !f.id) && !(await eclGuardar(true))) return;
  await mpfCargar(true);   // trae el forecast vigente y el presupuesto para comparar
  let cambios = 0;
  aplicables.forEach(ym => {
    Object.keys(_mfrBorr).forEach(k => { if (k.endsWith('|' + ym)) delete _mfrBorr[k]; });
    _cstRutProd.forEach(p => {
      const nuevo = _eclTotProdMes(p.id, ym), base = mfrBase(p.id, ym);
      if (Math.abs(nuevo - base) >= 0.005) { _mfrBorr[p.id + '|' + ym] = nuevo; cambios++; }
    });
  });
  showTab('pg-rolling-forecast');
  pmToast(cambios ? `Borrador armado: ${cambios} cambio${cambios === 1 ? '' : 's'} en el Rolling forecast. Revisa las cercas y emite la revisión.` : 'El forecast ya coincide con la estimación: no hay cambios', cambios ? 'ok' : 'err', 5000);
}
