// ═══════════════════════════════════════════════════════════════
// Hoja de control de proceso (prefijo hcp) — módulo independiente
//
// Registro cronológico de una tanda de masa (sobre todo masa madre):
// pedido + merma, levain, lotes, eventos con hora (temperatura de la masa,
// testigo, prueba del dedo, notas), horneado y calificación del resultado.
// Todo es opcional: solo la hoja (número automático) y la hora/etapa de cada
// evento son obligatorios. La orden de producción es opcional.
//
// Tablas propias: hcp_hojas, hcp_lotes, hcp_eventos (sql_hoja_control.sql) y
// hcp_hoja_productos (sql_hoja_control_v2.sql: 1 o más productos por hoja, cada
// uno con su orden de producción OPCIONAL).
// No escribe en ninguna tabla existente. Depende de pm_core.js (pmEsc,
// pmToast, pmHoy), pm_db.js (pmDB) y comercial.js (_corrSiguiente).
//
// TESTIGO: vasito (2 oz) con 30 g de masa que al arrancar llega al 50 % del
// vaso. Cada lectura es el % de llenado del vaso (columna testigo_mm, nombre
// histórico: guarda el %, no milímetros). Crecimiento = (nivel − nivel inicial)
// / nivel inicial × 100; con inicial 50 %, el vaso lleno (100 %) = +100 %.
// ═══════════════════════════════════════════════════════════════

const HCP_OBJETIVO_DEF = 70;   // % de crecimiento del testigo que da la masa por lista
const HCP_TESTIGO_VASO_OZ = 2;      // vasito del testigo (onzas)
const HCP_TESTIGO_PESO_G = 30;      // masa con la que se llena el testigo (g)
const HCP_TESTIGO_INI_PCT = 50;     // nivel del vaso al arrancar (% del vaso)
const HCP_ETAPAS = ['Refresco levain', 'Autólisis', 'Mezcla levain', 'Amasado V1', 'Amasado V2',
  'Pliegue', 'Reposo', 'División en lotes', 'Testigo', 'Prueba del dedo', 'Preformado',
  'Formado', 'Nevera', 'Sale de nevera', 'Horneado', 'Nota'];

let _hcp = { hojas: [], ordenes: [], cur: null, lotes: [], eventos: [], productos: [] };

function _hcpNum(v) {
  if (v === '' || v == null) return null;
  const n = parseFloat(String(v).replace(',', '.'));
  return isNaN(n) ? null : n;
}
function _hcpFila(r) { return Array.isArray(r) ? r[0] : r; }
function _hcpHM(iso) {
  const d = new Date(iso);
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
}
function _hcpAhoraHM() { return _hcpHM(new Date().toISOString()); }

async function hcpInit() {
  if (!pmDB.disponible()) { document.getElementById('hcp-main').innerHTML = '<div class="card">Sin conexión a Supabase.</div>'; return; }
  try {
    const [h, o] = await Promise.all([pmDB.get('hcp_hojas', {}), pmDB.get('op_ordenes', {})]);
    _hcp.hojas = (h || []).sort((a, b) => (b.numero || '').localeCompare(a.numero || ''));
    _hcp.ordenes = (o || []).sort((a, b) => (b.numero || '').localeCompare(a.numero || ''));
  } catch (e) { pmToast('No pude cargar las hojas: ' + e.message, 'err'); }
  if (_hcp.cur) { hcpAbrir(_hcp.cur.id); } else { hcpRenderLista(); }
}

// «← Hojas»: sale de la hoja abierta y muestra la lista (con «Nueva hoja» y «Hoja en blanco»).
// hcpInit() reabre la hoja actual si la hay, por eso aquí se suelta primero.
function hcpVolver() { _hcp.cur = null; return hcpInit(); }

// ── Lista ───────────────────────────────────────────────────────
function hcpRenderLista() {
  _hcp.cur = null;
  if (!pmfEstado('hcp').estado) pmfEstado('hcp').estado = 'activas';   // por defecto: abiertas y cerradas (sin las anuladas)
  document.getElementById('hcp-main').innerHTML =
    '<div class="row" style="margin-bottom:12px"><button class="btn btn-gold" onclick="hcpNueva()">➕ Nueva hoja</button><button class="btn btn-out" onclick="hcpImprimir(true)">🖨️ Hoja en blanco</button></div>' +
    pmfHTML('hcp', { onChange: 'hcpRenderTabla', estados: [['activas', 'Abiertas y cerradas'], ['abierta', 'Abiertas'], ['cerrada', 'Cerradas'], ['anulada', 'Anuladas'], ['todas', 'Todas']], txt: 'N.º, producto u OP', conservarEstado: true }) +
    '<div id="hcp-tabla"></div>';
  hcpRenderTabla();
}

// Solo repinta las hojas (así el filtro no pierde el foco al escribir)
function hcpRenderTabla() {
  const el = document.getElementById('hcp-tabla');
  if (!el) return;
  const est = pmfEstado('hcp').estado;
  const lista = _hcp.hojas.filter(h => {
    if (est === 'activas' ? h.estado === 'anulada' : !pmfPasaEstado('hcp', h.estado)) return false;
    return pmfPasaFecha('hcp', h.fecha) && pmfPasaTexto('hcp', h.numero, h.producto_nombre, h.op_numero);   // Mes trae todo el mes; Desde/Hasta afinan dentro de él
  });
  const filas = lista.map(h => `
    <div class="card" style="cursor:pointer;${h.estado === 'anulada' ? 'opacity:.65' : ''}" onclick="hcpAbrir('${h.id}')">
      <div style="display:flex;justify-content:space-between;gap:8px;align-items:center">
        <b ${h.estado === 'anulada' ? 'style="text-decoration:line-through"' : ''}>${pmEsc(h.numero)}</b>
        <span class="badge" style="background:${h.estado === 'abierta' ? '#E6F2EA' : h.estado === 'anulada' ? '#F6E5E5' : '#EEE'};color:${h.estado === 'anulada' ? '#9B3030' : '#2E6B45'}">${pmEsc(h.estado)}</span>
      </div>
      <div style="font-size:12px;color:#5F6F63">${pmEsc(h.fecha)} · ${pmEsc(h.producto_nombre || 'Sin producto')}${h.op_numero ? ' · ' + pmEsc(h.op_numero) : ''}</div>
    </div>`).join('') || '<div class="card" style="color:#5F6F63">' + (_hcp.hojas.length ? 'Ninguna hoja coincide con el filtro.' : 'Aún no hay hojas. Crea la primera.') + '</div>';
  el.innerHTML = '<div style="font-size:11px;color:#5F6F63;margin:2px 2px 8px">' + lista.length + ' hoja(s) · ' + pmfDescripcion('hcp') + '</div>' + filas;
}

async function hcpNueva() {
  let n = await _corrSiguiente('hoja_control');
  if (!n) n = Math.floor(Math.random() * 9000) + 1000;   // respaldo si falla el correlativo
  const numero = 'HC-' + String(n).padStart(4, '0');
  try {
    const r = _hcpFila(await pmDB.insert('hcp_hojas', {
      numero, fecha: pmHoy(), merma_pct: 11, levain_relacion: '1:1:1', objetivo_testigo_pct: HCP_OBJETIVO_DEF,
      testigo_vaso_oz: HCP_TESTIGO_VASO_OZ, testigo_peso_g: HCP_TESTIGO_PESO_G, testigo_nivel_ini_pct: HCP_TESTIGO_INI_PCT }));
    _hcp.hojas.unshift(r);
    pmToast('Hoja ' + numero + ' creada');
    await hcpAbrir(r.id);
  } catch (e) { pmToast('No se pudo crear: ' + e.message, 'err'); }
}

// ── Detalle ─────────────────────────────────────────────────────
async function hcpAbrir(id) {
  try {
    const [h, l, ev, pr] = await Promise.all([pmDB.getById('hcp_hojas', id),
      pmDB.get('hcp_lotes', { hoja_id: id }), pmDB.get('hcp_eventos', { hoja_id: id }),
      pmDB.get('hcp_hoja_productos', { hoja_id: id })]);
    _hcp.cur = h;
    _hcp.lotes = (l || []).sort((a, b) => a.lote - b.lote);
    _hcp.eventos = (ev || []).sort((a, b) => new Date(a.hora) - new Date(b.hora));
    _hcp.productos = (pr || []).sort((a, b) => (a.orden || 0) - (b.orden || 0));
    // Hoja sin filas de producto (anterior al cambio o recién creada): se arma la
    // primera con lo que ya tiene la hoja. No modifica la hoja.
    if (!_hcp.productos.length) {
      const r = _hcpFila(await pmDB.insert('hcp_hoja_productos', {
        hoja_id: h.id, orden: 1, producto_cod: h.producto_cod || null, producto_nombre: h.producto_nombre || null,
        cliente_nom: h.cliente_nom || null, orden_id: h.orden_id || null, op_numero: h.op_numero || null,
        masa_pedida_g: h.masa_pedida_g, merma_pct: h.merma_pct, masa_inicial_g: h.masa_inicial_g }));
      if (r) _hcp.productos = [r];
    }
    hcpRenderDetalle();
  } catch (e) { pmToast('No pude abrir la hoja: ' + e.message, 'err'); }
}

function _hcpCampo(label, campo, tipo, ph) {
  const h = _hcp.cur;
  const v = h[campo] == null ? '' : h[campo];
  return `<div style="flex:1;min-width:120px"><label>${label}</label>
    <input type="${tipo || 'text'}" ${tipo === 'number' ? 'step="any" inputmode="decimal"' : ''} value="${pmEsc(v)}" placeholder="${pmEsc(ph || '')}"
      onchange="hcpGuardar('${campo}', this.value, '${tipo || 'text'}')"></div>`;
}

function hcpRenderDetalle() {
  const h = _hcp.cur;
  const masaIni = _hcpTotal('masa_inicial_g');
  const sumLotes = _hcp.lotes.reduce((s, l) => s + (l.peso_g || 0), 0);
  const nota = (masaIni != null && sumLotes) ? `<div style="font-size:11px;color:#5F6F63;margin-top:4px">Masa inicial calculada: ${masaIni.toLocaleString('es-CR')} g · lotes suman ${sumLotes.toLocaleString('es-CR')} g</div>` : '';
  const prods = _hcp.productos.map((p, i) => `
    <div style="border-bottom:1px solid #EEF2EC;padding:8px 0">
      <div class="row">
        <div style="width:26px"><label>N.º</label><div style="padding:7px 0;font-weight:700">${i + 1}</div></div>
        <div style="flex:2;min-width:180px"><label>Orden de producción (opcional)</label>
          <select onchange="hcpProdOrden('${p.id}', this.value)">${_hcpOpcionesOrden(p.orden_id)}</select>
          ${_hcpLoteOP(p) ? '<div style="font-size:14px;margin-top:4px">Lote <b>' + pmEsc(_hcpLoteOP(p)) + '</b></div>' : ''}</div>
        ${_hcp.productos.length > 1 ? `<button class="btn btn-out btn-xs" title="Quitar este producto" onclick="hcpProdBorrar('${p.id}')">✕</button>` : ''}
      </div>
      <div class="row" style="margin-top:6px">
        ${_hcpCampoProd(p, 'Producto', 'producto_nombre', 'text')}${_hcpCampoProd(p, 'Cliente', 'cliente_nom', 'text')}
      </div>
      <div class="row" style="margin-top:6px">
        ${_hcpCampoProd(p, 'Masa pedida (g)', 'masa_pedida_g', 'number')}${_hcpCampoProd(p, 'Merma %', 'merma_pct', 'number')}
        <div style="flex:1;min-width:120px"><label>Masa inicial (g)</label><div style="padding:7px 0;font-weight:700">${p.masa_inicial_g != null ? Math.round(p.masa_inicial_g).toLocaleString('es-CR') : '—'}</div></div>
      </div>
    </div>`).join('');
  const califs = [['res_grenado', 'Greñado'], ['res_color', 'Color'], ['res_miga', 'Miga'], ['res_sabor', 'Sabor']].map(([c, t]) =>
    `<div style="flex:1;min-width:80px"><label>${t} (1-5)</label><select onchange="hcpGuardar('${c}', this.value, 'number')">
      <option value="">—</option>${[1, 2, 3, 4, 5].map(n => `<option ${h[c] === n ? 'selected' : ''}>${n}</option>`).join('')}</select></div>`).join('');

  document.getElementById('hcp-main').innerHTML = `
  <div class="row" style="margin-bottom:10px">
    <button class="btn btn-out btn-sm" onclick="hcpVolver()">← Hojas</button>
    <b style="font-size:16px;align-self:center">${pmEsc(h.numero)}</b>
    <button class="btn btn-out btn-sm" onclick="hcpImprimir(false)">🖨️ Imprimir</button>
    <select style="width:auto" onchange="hcpGuardar('estado', this.value, 'text')">
      ${['abierta', 'cerrada', 'anulada'].map(s => `<option ${h.estado === s ? 'selected' : ''}>${s}</option>`).join('')}</select>
  </div>

  <div class="card"><b>Hoja</b>
    <div class="row" style="margin-top:6px">
      ${_hcpCampo('Fecha', 'fecha', 'date')}
      ${_hcpCampo('Merma % por defecto (productos nuevos)', 'merma_pct', 'number')}
    </div>
  </div>

  <div class="card"><b>Productos</b> <span style="font-size:11px;color:#5F6F63">— uno o más; la orden de producción de cada uno es opcional</span>
    ${prods}
    <button class="btn btn-out btn-sm" style="margin-top:8px" onclick="hcpProdAgregar()">➕ Agregar producto</button>${nota}
  </div>

  <div class="card"><b>Testigo</b> <span style="font-size:11px;color:#5F6F63">— vasito con masa; se registra el % de llenado del vaso</span>
    <div class="row" style="margin-top:6px">
      ${_hcpCampo('Vaso (oz)', 'testigo_vaso_oz', 'number', String(HCP_TESTIGO_VASO_OZ))}
      ${_hcpCampo('Peso inicial (g)', 'testigo_peso_g', 'number', String(HCP_TESTIGO_PESO_G))}
      ${_hcpCampo('Nivel inicial (% del vaso)', 'testigo_nivel_ini_pct', 'number', String(HCP_TESTIGO_INI_PCT))}
      ${_hcpCampo('Objetivo de crecimiento %', 'objetivo_testigo_pct', 'number', String(HCP_OBJETIVO_DEF))}
    </div>
    <div style="font-size:11px;color:#5F6F63;margin-top:4px">Nivel del vaso para llegar al objetivo: <b>${_hcpNivelObjetivo().toFixed(0)} %</b> (crecimiento = (nivel − ${_hcpNivelIni()}) ÷ ${_hcpNivelIni()} × 100)</div>
  </div>

  <div class="card"><b>Levain y ambiente</b>
    <div class="row" style="margin-top:6px">
      ${_hcpCampo('Relación', 'levain_relacion', 'text', '1:1:1')}${_hcpCampo('% levain', 'levain_pct', 'number')}
      ${_hcpCampo('Refresco (hora)', 'levain_refresco_hora', 'time')}${_hcpCampo('Temp levain °C', 'levain_temp_c', 'number')}
    </div>
    <div class="row" style="margin-top:6px">
      <div style="flex:1;min-width:120px"><label>Estado levain</label><select onchange="hcpGuardar('levain_estado', this.value, 'text')">
        ${['', 'joven', 'en su punto', 'pasado'].map(s => `<option ${h.levain_estado === s ? 'selected' : ''} value="${s}">${s || '—'}</option>`).join('')}</select></div>
      ${_hcpCampo('Ambiente °C', 'temp_ambiente_c', 'number')}${_hcpCampo('Agua °C', 'agua_temp_c', 'number')}
      ${_hcpCampo('Lote de harina', 'harina_lote', 'text')}${_hcpCampo('Operario', 'operario', 'text')}
    </div>
  </div>

  <div class="card"><b>Lotes</b>
    ${_hcp.lotes.map(l => `<div class="row" style="margin-top:6px;border-bottom:1px solid #EEF2EC;padding-bottom:6px">
      <div style="width:44px"><label>Lote</label><div style="padding:7px 0;font-weight:700">${l.lote}</div></div>
      <div style="flex:1;min-width:90px"><label>Tapa</label><input value="${pmEsc(l.tapa || '')}" onchange="hcpLote('${l.id}','tapa',this.value)"></div>
      <div style="flex:1;min-width:100px"><label>Descripción</label><input value="${pmEsc(l.descripcion || '')}" placeholder="con semilla / sin semilla" onchange="hcpLote('${l.id}','descripcion',this.value)"></div>
      <div style="flex:1;min-width:80px"><label>Peso g</label><input type="number" step="any" value="${l.peso_g ?? ''}" onchange="hcpLote('${l.id}','peso_g',this.value)"></div>
      <div style="flex:1;min-width:90px"><label>Nivel inicial % (opc.)</label><input type="number" step="any" value="${l.testigo_base_mm ?? ''}" placeholder="${_hcpNivelIni()}" onchange="hcpLote('${l.id}','testigo_base_mm',this.value)"></div>
      <button class="btn btn-out btn-xs" onclick="hcpBorrar('hcp_lotes','${l.id}')">✕</button></div>`).join('')}
    <button class="btn btn-out btn-sm" style="margin-top:8px" onclick="hcpAgregarLote()">➕ Agregar lote</button>
  </div>

  <div class="card"><b>Registro del proceso</b>
    <div class="row" style="margin-top:6px">
      <div style="width:90px"><label>Hora</label><input type="time" id="hcp-e-hora" value="${_hcpAhoraHM()}"></div>
      <div style="flex:2;min-width:140px"><label>Etapa</label><input id="hcp-e-etapa" list="hcp-etapas" placeholder="Pliegue, Testigo…"></div>
      <div style="width:90px"><label>Lote</label><select id="hcp-e-lote"><option value="">Todos</option>${_hcp.lotes.map(l => `<option value="${l.lote}">${l.lote}</option>`).join('')}</select></div>
    </div>
    <div class="row" style="margin-top:6px">
      <div style="flex:1;min-width:90px"><label>Temp masa °C</label><input id="hcp-e-temp" type="number" step="any" inputmode="decimal"></div>
      <div style="flex:1;min-width:90px"><label>Testigo % (nivel del vaso)</label><input id="hcp-e-test" type="number" step="any" inputmode="decimal"></div>
      <div style="flex:1;min-width:110px"><label>Dedo</label><select id="hcp-e-dedo"><option value="">—</option>
        <option value="rapido">vuelve rápido</option><option value="lento">vuelve lento</option><option value="no_vuelve">no vuelve</option></select></div>
    </div>
    <div style="margin-top:6px"><label>Nota</label><input id="hcp-e-nota"></div>
    <datalist id="hcp-etapas">${HCP_ETAPAS.map(e => `<option value="${e}">`).join('')}</datalist>
    <button class="btn btn-gold" style="margin-top:8px" onclick="hcpAgregarEvento()">➕ Registrar</button>
    <div id="hcp-proy" style="margin-top:10px"></div>
    <div style="margin-top:10px;overflow-x:auto">${hcpTablaEventos()}</div>
  </div>

  <div class="card"><b>Horneado y resultado</b>
    <div class="row" style="margin-top:6px">
      ${_hcpCampo('Horno °C', 'horno_temp_c', 'number')}${_hcpCampo('Tiempo (min)', 'horno_min', 'number')}${_hcpCampo('Vapor', 'vapor', 'text')}
    </div>
    <div class="row" style="margin-top:6px">${califs}</div>
    <div style="margin-top:6px"><label>Notas del resultado</label><textarea onchange="hcpGuardar('res_notas', this.value, 'text')">${pmEsc(h.res_notas || '')}</textarea></div>
    <div style="margin-top:6px"><label>Notas generales</label><textarea onchange="hcpGuardar('notas', this.value, 'text')">${pmEsc(h.notas || '')}</textarea></div>
  </div>`;
  hcpProyeccion();
}

// ── Cálculos del testigo ────────────────────────────────────────
// Nivel inicial del vaso (% del vaso): el de la hoja; 50 % si no se ha puesto.
function _hcpNivelIni() {
  const n = _hcp.cur && _hcp.cur.testigo_nivel_ini_pct;
  return n > 0 ? Number(n) : HCP_TESTIGO_INI_PCT;
}
// Nivel del vaso (%) en el que el crecimiento alcanza el objetivo.
function _hcpNivelObjetivo() {
  const obj = (_hcp.cur && _hcp.cur.objetivo_testigo_pct) || HCP_OBJETIVO_DEF;
  return _hcpNivelIni() * (1 + obj / 100);
}
// testigo_mm guarda el % de llenado del vaso (nombre de columna histórico).
// Base de un lote: su nivel inicial propio si lo tiene; si no, el de la hoja.
function hcpCrecimiento(ev) {
  if (ev.testigo_mm == null) return null;
  const lote = _hcp.lotes.find(l => l.lote === ev.lote);
  const base = (lote && lote.testigo_base_mm > 0) ? Number(lote.testigo_base_mm) : _hcpNivelIni();
  return (ev.testigo_mm - base) / base * 100;
}

function hcpTablaEventos() {
  if (!_hcp.eventos.length) return '<div style="color:#5F6F63;font-size:12px">Aún no hay registros.</div>';
  const dedoTxt = { rapido: 'rápido', lento: 'lento', no_vuelve: 'no vuelve' };
  return `<table style="width:100%;border-collapse:collapse;font-size:12px"><thead><tr style="text-align:left;color:#5F6F63">
    <th>Hora</th><th>Etapa</th><th>Lote</th><th>°C</th><th>Testigo</th><th>Crec.</th><th>Dedo</th><th>Nota</th><th></th></tr></thead><tbody>` +
    _hcp.eventos.map(e => {
      const c = hcpCrecimiento(e);
      return `<tr style="border-top:1px solid #EEF2EC"><td>${_hcpHM(e.hora)}</td><td>${pmEsc(e.etapa)}</td><td>${e.lote ?? 'todos'}</td>
        <td>${e.temp_masa_c ?? ''}</td><td>${e.testigo_mm != null ? e.testigo_mm + ' %' : ''}</td>
        <td>${c != null ? c.toFixed(0) + ' %' : ''}</td><td>${dedoTxt[e.dedo] || ''}</td><td>${pmEsc(e.nota || '')}</td>
        <td><button class="btn btn-out btn-xs" onclick="hcpBorrar('hcp_eventos','${e.id}')">✕</button></td></tr>`;
    }).join('') + '</tbody></table>';
}

// Proyección: por lote, ritmo entre las dos últimas lecturas → hora estimada de llegar al objetivo
function hcpProyeccion() {
  const el = document.getElementById('hcp-proy');
  if (!el) return;
  const obj = _hcp.cur.objetivo_testigo_pct || HCP_OBJETIVO_DEF;
  const grupos = {};
  _hcp.eventos.forEach(e => {
    const c = hcpCrecimiento(e);
    if (c == null) return;
    const k = e.lote == null ? 0 : e.lote;
    (grupos[k] = grupos[k] || []).push({ t: new Date(e.hora).getTime(), c });
  });
  const lineas = Object.keys(grupos).map(k => {
    const pts = grupos[k];
    const ult = pts[pts.length - 1];
    const nom = k == 0 ? 'Masa' : 'Lote ' + k;
    if (ult.c >= obj) return `✅ ${nom}: ${ult.c.toFixed(0)} % — llegó al objetivo (${obj} %)`;
    if (pts.length < 2) return `${nom}: ${ult.c.toFixed(0)} % (falta otra lectura para proyectar)`;
    const prev = pts[pts.length - 2];
    const ritmo = (ult.c - prev.c) / ((ult.t - prev.t) / 60000);   // % por minuto
    if (ritmo <= 0) return `${nom}: ${ult.c.toFixed(0)} % — sin avance entre las dos últimas lecturas`;
    const min = (obj - ult.c) / ritmo;
    const eta = new Date(ult.t + min * 60000);
    return `⏱ ${nom}: ${ult.c.toFixed(0)} % → ${obj} % hacia las <b>${_hcpHM(eta.toISOString())}</b> (≈ ${Math.round(min)} min, ritmo actual; la fermentación se acelera, tómalo como tope)`;
  });
  el.innerHTML = lineas.length ? `<div style="background:#F4F8F2;border:1px solid #E1E8DD;border-radius:8px;padding:8px;font-size:12px;line-height:1.6">${lineas.join('<br>')}</div>` : '';
}

// ── Guardado ────────────────────────────────────────────────────
async function hcpGuardar(campo, valor, tipo) {
  const v = tipo === 'number' ? _hcpNum(valor) : (valor === '' ? null : valor);
  try {
    const r = _hcpFila(await pmDB.update('hcp_hojas', _hcp.cur.id, { [campo]: v }));
    if (r) _hcp.cur = r;
    // estos campos cambian cálculos visibles (crecimiento, nivel objetivo): refresca
    if (['objetivo_testigo_pct', 'testigo_nivel_ini_pct', 'estado'].includes(campo)) hcpRenderDetalle();
  } catch (e) { pmToast('No se guardó: ' + e.message, 'err'); }
}

// ── Productos de la hoja (hcp_hoja_productos) ───────────────────
function _hcpOpcionesOrden(sel) {
  return '<option value="">— sin orden —</option>' + _hcp.ordenes.map(o =>
    `<option value="${o.id}" ${o.id === sel ? 'selected' : ''}>${pmEsc(o.numero)} · ${pmEsc(o.producto_nombre || '')}</option>`).join('');
}
function _hcpCampoProd(p, label, campo, tipo) {
  const v = p[campo] == null ? '' : p[campo];
  return `<div style="flex:1;min-width:120px"><label>${label}</label>
    <input type="${tipo}" ${tipo === 'number' ? 'step="any" inputmode="decimal"' : ''} value="${pmEsc(v)}"
      onchange="hcpProdCampo('${p.id}', '${campo}', this.value, '${tipo}')"></div>`;
}
function _hcpTotal(campo) {
  const v = _hcp.productos.map(p => p[campo]).filter(x => x != null).map(Number);
  return v.length ? v.reduce((a, b) => a + b, 0) : null;
}
function _hcpMasaIni(masa, merma, cod) {
  return masa != null ? Math.round(masa * exFactorEntradaProd(cod, merma || 0)) : null;
}

// Número de lote de la OP de un producto de la hoja (nace al emitir la orden)
function _hcpLoteOP(p) {
  const o = _hcp.ordenes.find(x => x.id === p.orden_id || (p.op_numero && x.numero === p.op_numero));
  return o && typeof opgLote === 'function' ? opgLote(o) : '';
}

// Mantiene hcp_hojas al día con los productos (la lista de hojas y otros reportes
// leen producto/OP/masa de la hoja): nombres unidos, OP, y masas sumadas.
async function _hcpSincronizarHoja() {
  const ps = _hcp.productos;
  const p1 = ps[0] || {};
  const conOrden = ps.find(p => p.orden_id) || {};
  const datos = {
    producto_cod: p1.producto_cod || null,
    producto_nombre: ps.map(p => p.producto_nombre).filter(Boolean).join(' + ') || null,
    cliente_nom: p1.cliente_nom || null,
    orden_id: conOrden.orden_id || null,
    op_numero: ps.map(p => p.op_numero).filter(Boolean).join(', ') || null,
    masa_pedida_g: _hcpTotal('masa_pedida_g'),
    masa_inicial_g: _hcpTotal('masa_inicial_g'),
  };
  const r = _hcpFila(await pmDB.update('hcp_hojas', _hcp.cur.id, datos));
  if (r) _hcp.cur = r;
  const i = _hcp.hojas.findIndex(x => x.id === _hcp.cur.id);
  if (i >= 0) _hcp.hojas[i] = _hcp.cur;
}

async function _hcpProdActualizar(id, datos) {
  const r = _hcpFila(await pmDB.update('hcp_hoja_productos', id, datos));
  const i = _hcp.productos.findIndex(p => p.id === id);
  if (i >= 0 && r) _hcp.productos[i] = r;
  await _hcpSincronizarHoja();
  hcpRenderDetalle();
}

async function hcpProdAgregar() {
  const n = _hcp.productos.reduce((m, p) => Math.max(m, p.orden || 0), 0) + 1;
  try {
    const r = _hcpFila(await pmDB.insert('hcp_hoja_productos', { hoja_id: _hcp.cur.id, orden: n, merma_pct: _hcp.cur.merma_pct }));
    _hcp.productos.push(r);
    hcpRenderDetalle();
  } catch (e) { pmToast('No se pudo agregar: ' + e.message, 'err'); }
}

async function hcpProdCampo(id, campo, valor, tipo) {
  const p = _hcp.productos.find(x => x.id === id);
  if (!p) return;
  const v = tipo === 'number' ? _hcpNum(valor) : (valor.trim() === '' ? null : valor.trim());
  const datos = { [campo]: v };
  if (campo === 'masa_pedida_g' || campo === 'merma_pct') {
    const masa = campo === 'masa_pedida_g' ? v : p.masa_pedida_g;
    const merma = campo === 'merma_pct' ? v : p.merma_pct;
    datos.masa_inicial_g = _hcpMasaIni(masa, merma, p.producto_cod);
  }
  try { await _hcpProdActualizar(id, datos); } catch (e) { pmToast('No se guardó: ' + e.message, 'err'); }
}

// Elegir (u quitar) la orden de producción de ESTE producto — opcional.
async function hcpProdOrden(id, ordenId) {
  const p = _hcp.productos.find(x => x.id === id);
  if (!p) return;
  const o = _hcp.ordenes.find(x => x.id === ordenId);
  const merma = o && o.merma_pct != null ? o.merma_pct : p.merma_pct;
  const datos = o ? { orden_id: o.id, op_numero: o.numero, producto_cod: o.producto_cod, producto_nombre: o.producto_nombre,
      merma_pct: merma, masa_inicial_g: _hcpMasaIni(p.masa_pedida_g, merma, o.producto_cod) }
    : { orden_id: null, op_numero: null };
  try { await _hcpProdActualizar(id, datos); } catch (e) { pmToast('No se pudo vincular: ' + e.message, 'err'); }
}

async function hcpProdBorrar(id) {
  if (_hcp.productos.length < 2) return;
  if (!confirm('¿Quitar este producto de la hoja?')) return;
  try {
    await pmDB.hardDelete('hcp_hoja_productos', id);
    _hcp.productos = _hcp.productos.filter(p => p.id !== id);
    await _hcpSincronizarHoja();
    hcpRenderDetalle();
  } catch (e) { pmToast('No se pudo quitar: ' + e.message, 'err'); }
}

async function hcpAgregarLote() {
  const n = _hcp.lotes.reduce((m, l) => Math.max(m, l.lote), 0) + 1;
  try {
    const r = _hcpFila(await pmDB.insert('hcp_lotes', { hoja_id: _hcp.cur.id, lote: n }));
    _hcp.lotes.push(r);
    hcpRenderDetalle();
  } catch (e) { pmToast('No se pudo agregar: ' + e.message, 'err'); }
}

async function hcpLote(id, campo, valor) {
  const num = ['peso_g', 'testigo_base_mm'].includes(campo);
  try {
    const r = _hcpFila(await pmDB.update('hcp_lotes', id, { [campo]: num ? _hcpNum(valor) : (valor || null) }));
    const i = _hcp.lotes.findIndex(l => l.id === id);
    if (i >= 0 && r) _hcp.lotes[i] = r;
    document.getElementById('hcp-main') && hcpRenderDetalle();
  } catch (e) { pmToast('No se guardó: ' + e.message, 'err'); }
}

async function hcpAgregarEvento() {
  const etapa = document.getElementById('hcp-e-etapa').value.trim();
  if (!etapa) { pmToast('Escribe o elige la etapa', 'err'); return; }
  const hm = document.getElementById('hcp-e-hora').value || _hcpAhoraHM();
  const loteV = document.getElementById('hcp-e-lote').value;
  const fecha = _hcp.cur.fecha || pmHoy();
  const datos = {
    hoja_id: _hcp.cur.id, etapa,
    hora: new Date(fecha + 'T' + hm + ':00').toISOString(),
    lote: loteV === '' ? null : parseInt(loteV, 10),
    temp_masa_c: _hcpNum(document.getElementById('hcp-e-temp').value),
    testigo_mm: _hcpNum(document.getElementById('hcp-e-test').value),
    dedo: document.getElementById('hcp-e-dedo').value || null,
    nota: document.getElementById('hcp-e-nota').value.trim() || null,
  };
  try {
    const r = _hcpFila(await pmDB.insert('hcp_eventos', datos));
    _hcp.eventos.push(r);
    _hcp.eventos.sort((a, b) => new Date(a.hora) - new Date(b.hora));
    hcpRenderDetalle();
  } catch (e) { pmToast('No se registró: ' + e.message, 'err'); }
}

async function hcpBorrar(tabla, id) {
  if (!confirm('¿Borrar este registro?')) return;
  try {
    await pmDB.hardDelete(tabla, id);
    if (tabla === 'hcp_eventos') _hcp.eventos = _hcp.eventos.filter(e => e.id !== id);
    else if (tabla === 'hcp_lotes') _hcp.lotes = _hcp.lotes.filter(l => l.id !== id);
    hcpRenderDetalle();
  } catch (e) { pmToast('No se pudo borrar: ' + e.message, 'err'); }
}

// ── Impresión ───────────────────────────────────────────────────
// hcpImprimir(false) imprime la hoja abierta; hcpImprimir(true) imprime una
// hoja en blanco (renglones para anotar a mano en el obrador).
function hcpImprimir(enBlanco) {
  const h = enBlanco ? {} : (_hcp.cur || {});
  const v = x => (x == null || enBlanco) ? '' : pmEsc(x);
  const linea = (t, x) => `<td class="k">${t}</td><td>${v(x)}</td>`;
  const dedoTxt = { rapido: 'rápido', lento: 'lento', no_vuelve: 'no vuelve' };
  const lotes = enBlanco ? [] : _hcp.lotes;
  const evs = enBlanco ? [] : _hcp.eventos;
  const prods = enBlanco ? [] : _hcp.productos;
  const filasProd = Array.from({ length: Math.max(3, prods.length) }, (_, i) => {
    const p = prods[i] || {};
    return `<tr><td>${prods[i] ? i + 1 : ''}</td><td>${pmEsc(p.producto_nombre || '')}</td><td>${pmEsc(p.cliente_nom || '')}</td><td>${pmEsc(p.op_numero || '')}${_hcpLoteOP(p) ? '<br><b>Lote ' + pmEsc(_hcpLoteOP(p)) + '</b>' : ''}</td>
      <td>${p.masa_pedida_g ?? ''}</td><td>${p.merma_pct ?? ''}</td><td>${p.masa_inicial_g != null ? Math.round(p.masa_inicial_g) : ''}</td></tr>`;
  }).join('');
  // parámetros del testigo: se imprimen siempre (también en la hoja en blanco)
  const tVaso = h.testigo_vaso_oz ?? HCP_TESTIGO_VASO_OZ, tPeso = h.testigo_peso_g ?? HCP_TESTIGO_PESO_G,
    tIni = h.testigo_nivel_ini_pct ?? HCP_TESTIGO_INI_PCT;
  const filasLotes = Array.from({ length: Math.max(4, lotes.length) }, (_, i) => {
    const l = lotes[i] || {};
    return `<tr><td>${l.lote ?? ''}</td><td>${pmEsc(l.tapa || '')}</td><td>${pmEsc(l.descripcion || '')}</td><td>${l.peso_g ?? ''}</td><td>${l.testigo_base_mm ?? ''}</td></tr>`;
  }).join('');
  const filasEv = Array.from({ length: Math.max(22, evs.length + 4) }, (_, i) => {
    const e = evs[i];
    if (!e) return '<tr><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td></tr>';
    const c = hcpCrecimiento(e);
    return `<tr><td>${_hcpHM(e.hora)}</td><td>${pmEsc(e.etapa)}</td><td>${e.lote ?? ''}</td><td>${e.temp_masa_c ?? ''}</td>
      <td>${e.testigo_mm ?? ''}</td><td>${c != null ? c.toFixed(0) + ' %' : ''}</td><td>${dedoTxt[e.dedo] || ''}</td><td>${pmEsc(e.nota || '')}</td></tr>`;
  }).join('');
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${enBlanco ? 'Hoja de control de proceso' : pmEsc(h.numero)}</title>
  <style>
   @page{size:letter;margin:10mm}
   body{font-family:Arial,sans-serif;font-size:11px;color:#111}
   h1{font-size:16px;margin:0 0 6px;display:flex;justify-content:space-between}
   table{width:100%;border-collapse:collapse;margin-bottom:8px}
   td,th{border:1px solid #444;padding:3px 5px;height:18px;text-align:left;vertical-align:top}
   th{background:#EEE;font-size:10px}.k{background:#F4F4F4;width:14%;font-weight:700;font-size:10px}
   h2{font-size:12px;margin:6px 0 3px}
  </style></head><body>
  <h1><span>🌡️ Hoja de control de proceso</span><span>${enBlanco ? 'N.º ________' : pmEsc(h.numero)}</span></h1>
  <table>
   <tr>${linea('Fecha', h.fecha)}${linea('Operario', h.operario)}${linea('Lote harina', h.harina_lote)}</tr>
   <tr>${linea('Levain relación', h.levain_relacion)}${linea('% levain', h.levain_pct)}${linea('Refresco hora', h.levain_refresco_hora)}</tr>
   <tr>${linea('Temp levain °C', h.levain_temp_c)}${linea('Estado levain', h.levain_estado)}${linea('Ambiente °C', h.temp_ambiente_c)}</tr>
   <tr>${linea('Agua °C', h.agua_temp_c)}${linea('Objetivo crecimiento %', h.objetivo_testigo_pct)}<td class="k">Testigo</td><td>Vaso ${tVaso} oz · ${tPeso} g · inicia al ${tIni} %</td></tr>
  </table>
  <h2>Productos</h2>
  <table><thead><tr><th style="width:5%">N.º</th><th>Producto</th><th>Cliente</th><th style="width:11%">Orden prod.</th><th style="width:11%">Masa pedida g</th><th style="width:8%">Merma %</th><th style="width:11%">Masa inicial g</th></tr></thead><tbody>${filasProd}</tbody></table>
  <h2>Lotes</h2>
  <table><thead><tr><th style="width:8%">Lote</th><th>Tapa</th><th>Descripción</th><th>Peso g</th><th>Nivel inicial %</th></tr></thead><tbody>${filasLotes}</tbody></table>
  <h2>Registro del proceso</h2>
  <table><thead><tr><th style="width:8%">Hora</th><th>Etapa</th><th style="width:6%">Lote</th><th style="width:8%">Temp °C</th><th style="width:9%">Testigo %</th><th style="width:8%">Crec.</th><th style="width:10%">Dedo</th><th>Nota</th></tr></thead><tbody>${filasEv}</tbody></table>
  <h2>Horneado y resultado</h2>
  <table>
   <tr>${linea('Horno °C', h.horno_temp_c)}${linea('Tiempo min', h.horno_min)}${linea('Vapor', h.vapor)}</tr>
   <tr>${linea('Greñado 1-5', h.res_grenado)}${linea('Color 1-5', h.res_color)}${linea('Miga 1-5', h.res_miga)}</tr>
   <tr>${linea('Sabor 1-5', h.res_sabor)}<td class="k">Notas</td><td colspan="3">${v(h.res_notas || h.notas)}</td></tr>
  </table>
  <script>window.onload=function(){window.print()}<\/script></body></html>`;
  const w = window.open('', '_blank');
  if (!w) { pmToast('El navegador bloqueó la ventana de impresión', 'err'); return; }
  w.document.write(html);
  w.document.close();
}

// Abre la hoja indicada desde otra pantalla (p. ej. la Hoja del panadero).
function hcpIrA(id) { _hcp.cur = { id }; showTab('pg-hoja-control'); }
