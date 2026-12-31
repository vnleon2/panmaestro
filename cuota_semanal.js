// cuota_semanal.js — Mercadeo › Ventas › Cuota semanal (prefijo cqs)
// Toma las unidades del mes de la Estimación por cliente (no las cambia) y las reparte por semana y día de entrega.
// Colones = unidades × precio de lista actual de cada pan.
// El detalle por pan de cada semana sale de la mezcla de panes de cada cliente en la estimación.
let _cqs = { mes: '', vista: 'u', doc: null, cli: [], filaId: null, sucio: false, error: '', ver: 'cli', orden: 'codigo', prod: {} };
const _CQS_COL = ['#f2b84b', '#e08a3c', '#c2562d', '#8a3b1c', '#5c2410'];

// Semanas de despacho (martes a sábado) cuyo martes cae en el mes.
function _cqsSemanas(ym) {
  const [a, m] = ym.split('-').map(Number), out = [];
  for (let d = 1; d <= new Date(a, m, 0).getDate(); d++) {
    if (new Date(a, m - 1, d).getDay() !== 2) continue;
    const fin = new Date(a, m - 1, d + 4);
    out.push({ ini: d, fin: fin.getDate(), txt: d + '–' + fin.getDate() });
  }
  return out;
}
// Reparto entero que siempre suma el total.
function _cqsRepartir(total, pesos) {
  const suma = pesos.reduce((a, b) => a + b, 0) || 1;
  const exacto = pesos.map(p => total * p / suma), res = exacto.map(Math.floor);
  let falta = Math.round(total - res.reduce((a, b) => a + b, 0));
  exacto.map((v, i) => [v - res[i], i]).sort((x, y) => y[0] - x[0]).forEach(([, i]) => { if (falta > 0) { res[i]++; falta--; } });
  return res;
}
// Comerciales parejo; doméstico y feria más fuertes en las semanas de quincena.
function _cqsSugerido(c, semanas) {
  const pesos = semanas.map(s => c.canal === 'comercial' ? 1 : ((s.ini <= 17 && s.fin >= 13) || s.ini >= 24 ? 1.6 : 1));
  return _cqsRepartir(c.u, pesos);
}

// Panes por semana de un cliente: conserva las cantidades de la semana y la mezcla de panes de su estimación.
function _cqsMezcla(c) {
  const ids = Object.keys(c.panes), total = c.sem.reduce((a, b) => a + b, 0);
  let rem = _cqsRepartir(total, ids.map(id => c.panes[id]));
  const out = {}; ids.forEach(id => { out[id] = []; });
  c.sem.forEach((q, i) => {
    const a = i === c.sem.length - 1 ? rem : _cqsRepartir(q, rem);
    ids.forEach((id, k) => { out[id][i] = a[k]; });
    rem = rem.map((v, k) => v - a[k]);
  });
  return out;
}

async function cqsInit() {
  const root = document.getElementById('cqs-root');
  if (!root) return;
  if (!_cqs.mes) {
    const h = pmHoy(), [a, m, d] = h.split('-').map(Number);
    // Desde el 25 se planifica el mes siguiente.
    const f = new Date(a, m - 1 + (d >= 25 ? 1 : 0), 1);
    _cqs.mes = f.getFullYear() + '-' + String(f.getMonth() + 1).padStart(2, '0');
  }
  root.innerHTML = '<div class="ph"><span class="ph-icon">⏳</span>Cargando...</div>';
  _cqs.doc = null; _cqs.cli = []; _cqs.filaId = null; _cqs.sucio = false; _cqs.error = '';
  try {
    const ym = _cqs.mes;
    const docs = await pmDB.get('est_cli_doc', {}, '*&order=numero.desc&limit=2000') || [];
    _cqs.doc = docs.find(d => {
      const i = String(d.mes_desde).slice(0, 7), [a, m] = i.split('-').map(Number), f = new Date(a, m + 2, 1);
      const fin = f.getFullYear() + '-' + String(f.getMonth() + 1).padStart(2, '0');
      return !d.anulada && i <= ym && ym <= fin;
    }) || null;
    if (_cqs.doc) {
      const [lin, prods, guard, cats, rel] = await Promise.all([
        pmDB.get('est_cli_lin', { doc_id: _cqs.doc.id, mes: ym + '-01' }, 'cli,producto_id,unidades&limit=100000'),
        pmDB.get('productos_terminados', {}, 'id,codigo,nombre,peso_g,precio_full&limit=5000'),
        pmDB.get('ventas_cuota_sem', { mes: ym + '-01' }, '*'),
        pmDB.get('categorias', {}, '*&limit=1000'),
        pmDB.get('producto_categoria', {}, 'producto_id,categoria_id&limit=10000')
      ]);
      const precio = {}, cat = {}, deProd = {};
      (cats || []).forEach(k => { cat[k.id] = k; });
      (rel || []).forEach(r => { deProd[r.producto_id] = cat[r.categoria_id]; });
      _cqs.prod = {};
      (prods || []).forEach(p => {
        precio[p.id] = Number(p.precio_full) || 0;
        const k = deProd[p.id], peso = Number(p.peso_g);
        _cqs.prod[p.id] = { codigo: p.codigo || '', precio: precio[p.id],
          nombre: (p.nombre || '') + (peso && !new RegExp(peso + '\\s*g\\b', 'i').test(p.nombre) ? ' ' + peso + ' g' : ''),
          cat: k ? k.nombre : 'Sin categoría', catOrden: k ? Number(k.orden) || 0 : 9999 };
      });
      const fila = (guard || [])[0];
      _cqs.filaId = fila ? fila.id : null;
      const datos = (fila && fila.datos) || {}, semanas = _cqsSemanas(ym);
      _cqs.cli = (_cqs.doc.clientes || []).map(c => {
        const ls = (lin || []).filter(l => l.cli === c.uid);
        const x = { uid: c.uid, nombre: c.nombre, canal: c.canal,
          u: ls.reduce((a, l) => a + Number(l.unidades), 0),
          col: ls.reduce((a, l) => a + Number(l.unidades) * (precio[l.producto_id] || 0), 0) };
        x.panes = {}; ls.forEach(l => { x.panes[l.producto_id] = (x.panes[l.producto_id] || 0) + Number(l.unidades); });
        const g = datos[c.uid] || {};
        x.sem = Array.isArray(g.sem) && g.sem.length === semanas.length ? g.sem.slice() : _cqsSugerido(x, semanas);
        x.entrega = g.entrega != null ? g.entrega : (c.canal === 'comercial' ? 'Mar y Vie' : 'Jueves');
        return x;
      }).filter(x => x.u > 0).sort((a, b) => b.u - a.u);
    }
  } catch (e) { _cqs.error = e.message; }
  cqsRender();
}

function cqsMes(v) {
  if (!v) return;
  if (_cqs.sucio && !confirm('Hay cambios sin guardar. ¿Cambiar de mes sin guardar?')) { cqsRender(); return; }
  _cqs.mes = v; cqsInit();
}
function cqsVista(v) { _cqs.vista = v; cqsRender(); }
function cqsVer(v) { _cqs.ver = v; cqsRender(); }
function cqsOrden(v) { _cqs.orden = v; cqsRender(); }
function cqsSet(uid, i, v) {
  const c = _cqs.cli.find(x => x.uid === uid); if (!c) return;
  const n = Math.max(0, Math.round(Number(String(v).replace(',', '.')) || 0));
  c.sem[i] = n; _cqs.sucio = true; cqsRender();
}
function cqsEntrega(uid, v) { const c = _cqs.cli.find(x => x.uid === uid); if (c) { c.entrega = v.trim(); _cqs.sucio = true; cqsRender(); } }
function cqsSugerir() {
  if (!confirm('¿Volver al reparto sugerido? Reemplaza las cantidades por semana (se graba solo si presionas Guardar).')) return;
  const semanas = _cqsSemanas(_cqs.mes);
  _cqs.cli.forEach(c => { c.sem = _cqsSugerido(c, semanas); });
  _cqs.sucio = true; cqsRender();
}
async function cqsGuardar() {
  const datos = {};
  _cqs.cli.forEach(c => { datos[c.uid] = { sem: c.sem, entrega: c.entrega }; });
  try {
    if (_cqs.filaId) await pmDB.update('ventas_cuota_sem', _cqs.filaId, { datos, updated_at: new Date().toISOString() });
    else {
      const d = await pmDB.insert('ventas_cuota_sem', { mes: _cqs.mes + '-01', datos });
      const r = Array.isArray(d) ? d[0] : d; _cqs.filaId = r ? r.id : null;
    }
    _cqs.sucio = false; pmToast('Cuota semanal guardada'); cqsRender();
  } catch (e) { pmToast('⚠️ ' + e.message, 'err'); }
}

function cqsRender() {
  const root = document.getElementById('cqs-root');
  if (!root) return;
  const col = _cqs.vista === 'c', semanas = _cqsSemanas(_cqs.mes);
  const cab = `<div class="card" style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
    <label style="font-size:12px;display:flex;align-items:center;gap:6px">Mes <input type="month" value="${_cqs.mes}" onchange="cqsMes(this.value)" style="width:auto"></label>
    <div class="pills" style="margin:0"><button class="pill ${col ? '' : 'on'}" onclick="cqsVista('u')">🍞 Unidades</button><button class="pill ${col ? 'on' : ''}" onclick="cqsVista('c')">₡ Colones</button></div>
    <span style="flex:1"></span>
    ${_cqs.cli.length ? `<button class="btn btn-out btn-sm" onclick="cqsSugerir()">↺ Sugerido</button><button class="btn btn-gold btn-sm" onclick="cqsGuardar()">💾 Guardar${_cqs.sucio ? ' *' : ''}</button>` : ''}
  </div>`;
  if (_cqs.error) { root.innerHTML = cab + `<div class="card" style="border-color:#B45309">⚠️ ${pmEsc(_cqs.error)}</div>`; return; }
  if (!_cqs.doc || !_cqs.cli.length) { root.innerHTML = cab + '<div class="card">No hay Estimación por cliente con cantidades para este mes.</div>'; return; }

  const mez = {}; _cqs.cli.forEach(c => { mez[c.uid] = _cqsMezcla(c); });
  const info = id => _cqs.prod[id] || { codigo: '', nombre: '(pan no encontrado)', precio: 0, cat: 'Sin categoría', catOrden: 9999 };
  const val = (c, i) => col ? Object.keys(mez[c.uid]).reduce((a, id) => a + mez[c.uid][id][i] * info(id).precio, 0) : (c.sem[i] || 0);
  const valCli = c => semanas.reduce((a, s, i) => a + val(c, i), 0);
  const f = v => (col ? '₡' : '') + Math.round(v).toLocaleString('es-CR');
  const totSem = semanas.map((s, i) => _cqs.cli.reduce((a, c) => a + val(c, i), 0));
  const TD = 'padding:6px;border-bottom:1px solid #E2E8F0;font-size:12px';
  const FIJA = 'position:sticky;left:0;z-index:1;min-width:120px;';
  const TH = TD + ';font-size:10px;text-transform:uppercase;background:#f6c36b;color:#3b1d0d';
  const semTh = semanas.map(s => `<th style="${TH};text-align:right">${s.txt}</th>`).join('');
  const nombre = c => `<td style="${TD};${FIJA}background:#fbeedd;color:#3b1d0d"><b>${pmEsc(c.nombre)}</b></td>`;
  const totalFila = (vals, total, extra) => `<tr style="background:#8a3b1c;color:#fff;font-weight:700"><td style="${TD};${FIJA}background:#8a3b1c">TOTAL</td>
    ${vals.map(t => `<td style="${TD};text-align:right">${t}</td>`).join('')}<td style="${TD};text-align:right">${total}</td>${extra}</tr>`;
  const tabla = (titulo, extraTh, filas) => `<div class="card" style="padding:0;overflow-x:auto"><table style="border-collapse:collapse;width:100%">
    <thead><tr><th style="${TH};${FIJA}text-align:left;background:#f6c36b">${titulo}</th>${semTh}<th style="${TH};text-align:right">Total</th>${extraTh}</tr></thead>
    <tbody>${filas}</tbody></table></div>`;

  // Sección 1: editar (siempre en unidades).
  const n = v => Math.round(v).toLocaleString('es-CR');
  const editar = _cqs.cli.map(c => {
    const rep = c.sem.reduce((a, b) => a + b, 0), dif = rep - c.u;
    return `<tr>${nombre(c)}
      ${semanas.map((s, i) => `<td style="${TD};text-align:right;background:#fff4cc"><input type="number" min="0" step="1" value="${c.sem[i] || 0}" onfocus="this.select()" onchange="cqsSet('${c.uid}',${i},this.value)" style="width:56px;text-align:right"></td>`).join('')}
      <td style="${TD};text-align:right;font-weight:700">${n(rep)}${dif ? `<br><span style="color:var(--red);font-size:10px">${dif > 0 ? 'sobran ' + dif : 'faltan ' + (-dif)} de ${n(c.u)}</span>` : ''}</td>
      <td style="${TD}"><input type="text" value="${pmEsc(c.entrega)}" onchange="cqsEntrega('${c.uid}',this.value)" style="width:96px"></td>
      <td style="${TD};text-align:right">₡${n(c.col / c.u)}</td></tr>`;
  }).join('') + totalFila(semanas.map((s, i) => n(_cqs.cli.reduce((a, c) => a + (c.sem[i] || 0), 0))),
    n(_cqs.cli.reduce((a, c) => a + c.sem.reduce((x, y) => x + y, 0), 0)), `<td style="${TD}"></td><td style="${TD}"></td>`);

  // Sección 2: ver por cliente (consolidado), por pan, o cliente con sus panes.
  const num = v => `<td style="${TD};text-align:right">${v}</td>`;
  const suma = a => a.reduce((x, y) => x + y, 0);
  // Filas de panes: primero categoría de mercadeo; dentro, por código o por nombre.
  const filasPan = porPan => {
    const ids = Object.keys(porPan).filter(id => suma(porPan[id]) > 0).sort((x, y) => {
      const p = info(x), q = info(y);
      return p.catOrden - q.catOrden || p.cat.localeCompare(q.cat) || String(p[_cqs.orden]).localeCompare(String(q[_cqs.orden]), 'es', { numeric: true });
    });
    let cat = null;
    return ids.map(id => {
      const p = info(id), vals = porPan[id].map(u => col ? u * p.precio : u);
      const titulo = p.cat === cat ? '' : `<tr><td colspan="${semanas.length + 2}" style="${TD};background:#fde3b0;color:#3b1d0d;font-weight:700">${pmEsc(p.cat)}</td></tr>`;
      cat = p.cat;
      return titulo + `<tr><td style="${TD};${FIJA}background:#fffaf2;color:#3b1d0d">${pmEsc(p.codigo)} ${pmEsc(p.nombre)}</td>${vals.map(v => num(f(v))).join('')}<td style="${TD};text-align:right;font-weight:700">${f(suma(vals))}</td></tr>`;
    }).join('');
  };
  const filaCli = c => `<tr>${nombre(c)}${semanas.map((s, i) => num(f(val(c, i)))).join('')}<td style="${TD};text-align:right;font-weight:700">${f(valCli(c))}</td></tr>`;
  let cuerpo;
  if (_cqs.ver === 'pan') {
    const tot = {};
    _cqs.cli.forEach(c => Object.keys(mez[c.uid]).forEach(id => {
      tot[id] = tot[id] || semanas.map(() => 0);
      mez[c.uid][id].forEach((u, i) => { tot[id][i] += u; });
    }));
    cuerpo = filasPan(tot);
  } else if (_cqs.ver === 'det') {
    cuerpo = _cqs.cli.map(c => filaCli(c) + filasPan(mez[c.uid])).join('');
  } else cuerpo = _cqs.cli.map(filaCli).join('');
  const ver = cuerpo + totalFila(totSem.map(f), f(suma(totSem)), '');
  const pill = (k, t) => `<button class="pill ${_cqs.ver === k ? 'on' : ''}" onclick="cqsVer('${k}')">${t}</button>`;
  const selector = `<div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin:10px 0 6px">
    <div class="pills" style="margin:0">${pill('cli', '👥 Por cliente')}${pill('pan', '🍞 Por pan')}${pill('det', '🔎 Cliente y pan')}</div>
    ${_cqs.ver === 'cli' ? '' : `<label style="font-size:12px">Ordenar por <select onchange="cqsOrden(this.value)" style="width:auto"><option value="codigo" ${_cqs.orden === 'codigo' ? 'selected' : ''}>Código</option><option value="nombre" ${_cqs.orden === 'nombre' ? 'selected' : ''}>Nombre</option></select></label>`}
  </div>`;

  const maxCli = Math.max(1, ..._cqs.cli.map(c => valCli(c)));
  const leyenda = semanas.map((s, i) => `<span style="display:inline-flex;align-items:center;gap:4px;font-size:11px"><i style="width:10px;height:10px;border-radius:2px;background:${_CQS_COL[i]}"></i>${s.txt}</span>`).join(' ');
  const barras = _cqs.cli.map(c => `<div style="display:flex;align-items:center;gap:8px;margin:4px 0">
    <div style="width:120px;font-size:11px;text-align:right;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${pmEsc(c.nombre)}</div>
    <div style="flex:1;display:flex;height:16px">${semanas.map((s, i) => `<div title="${s.txt}: ${f(val(c, i))}" style="width:${val(c, i) / maxCli * 100}%;background:${_CQS_COL[i]}"></div>`).join('')}</div>
    <div style="min-width:62px;font-size:11px">${f(valCli(c))}</div></div>`).join('');
  const maxSem = Math.max(1, ...totSem);
  const columnas = totSem.map((t, i) => `<div style="flex:1;display:flex;flex-direction:column;justify-content:flex-end;align-items:center;gap:3px;font-size:11px">
    <b>${f(t)}</b><div style="width:60%;max-width:56px;height:${Math.round(t / maxSem * 120)}px;background:${_CQS_COL[i]};border-radius:4px 4px 0 0"></div><span>${semanas[i].txt}</span></div>`).join('');

  root.innerHTML = cab + `
    ${tabla('✏️ Cliente (unidades)', `<th style="${TH};text-align:left">Entrega</th><th style="${TH};text-align:right">₡ por unid.</th>`, editar)}
    ${selector}
    ${tabla('👀 ' + (_cqs.ver === 'pan' ? 'Pan' : 'Cliente') + ' (en ' + (col ? 'colones' : 'unidades') + ')', '', ver)}
    <div class="card"><div class="ctitle">Por cliente</div><div style="margin-bottom:8px;display:flex;gap:10px;flex-wrap:wrap">${leyenda}</div>${barras}</div>
    <div class="card"><div class="ctitle">Por semana</div><div style="display:flex;gap:6px;align-items:flex-end;height:165px">${columnas}</div></div>
    <div style="font-size:11px;color:var(--cream2);margin:4px 2px">Cuota de ${pmEsc(_cqs.doc.numero)} (Estimación por cliente). Aquí solo se reparte por semana; la estimación no cambia. Colones a precio de lista actual.</div>`;
}
