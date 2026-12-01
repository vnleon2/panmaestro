// reporte_produccion.js — REPORTE DE PRODUCCIÓN DEL MES (prefijo rpd)
//
// COLUMNAS
//   Código · Producto · Estimado de venta del mes · Estimado de producción del mes ·
//   Venta real acumulada del mes · Producción real acumulada del mes ·
//   Por producir (requerida − realizada) · Cumplimiento %
//
// DE DÓNDE SALE CADA COSA
//   · Estimado de venta      = demanda del rolling forecast del mes (la misma que usa el MPS 12 meses;
//                              si el mes en curso está aprobado en la hoja del MPS, lo aprobado).
//   · Estimado de producción = producción requerida del MPS 12 meses para ese mes (mppPlan, mps_proyectado.js).
//   · Venta real acumulada   = unidades PAGADAS en el mes (ventas_reales_matriz; los reversos restan).
//   · Producción real        = suma de las unidades de las ÓRDENES DE PRODUCCIÓN TERMINADAS (op_ordenes, estatus
//                              «terminada» con fecha de terminación dentro del mes), por código de pan.
//   · En curso               = unidades de las órdenes emitidas, en proceso o en cuarentena programadas en el mes
//                              (todavía no cuentan como producidas).
//   · Indicador de cantidad  = producción requerida − producción realizada (negativo = se produjo de más).
//   · Cumplimiento           = producción realizada ÷ producción requerida (— si no se requería producir).
// Solo lee: no escribe nada. Como el MPS nunca mira atrás, el mes se elige desde el mes en curso hacia adelante.

let _rpdMes = null;          // 'AAAA-MM'
let _rpdPlan = null;         // { dem, prod } por producto_id
let _rpdVenta = {};          // producto_id → unidades pagadas del mes
let _rpdOrd = {};            // codigo → unidades TERMINADAS del mes
let _rpdCurso = {};          // codigo → unidades en curso (emitida / en proceso / cuarentena) programadas en el mes
let _rpdOrdN = 0;            // órdenes terminadas del mes
let _rpdCursoN = 0;          // órdenes en curso del mes
let _rpdProds = [];
let _rpdSolo = false;
let _rpdOrden = 'codigo';    // 'codigo' | 'nombre'
let _rpdReq = 0;

// ═══════════════════════════════════════════════════════════
// FUNCIONES PURAS (se prueban sin pantalla)
// ═══════════════════════════════════════════════════════════

// filas de ventas_reales_matriz → { pid: unidades } del mes 'AAAA-MM'
function rpdVentaMes(filas, ym) {
  const m = {};
  (filas || []).forEach(f => {
    if (String(f.mes).slice(0, 7) !== ym) return;
    m[f.producto_id] = (m[f.producto_id] || 0) + (Number(f.unidades) || 0);
  });
  return m;
}

// órdenes → { codigo: unidades } del mes: solo las TERMINADAS cuentan como producidas (por su fecha de terminación)
function rpdOrdenesMes(ordenes, ym) {
  const m = {};
  (ordenes || []).forEach(o => {
    if (o.estado !== 'terminada') return;
    if (String(o.fecha_terminacion || '').slice(0, 7) !== ym) return;
    const c = String(o.producto_cod || '');
    m[c] = (m[c] || 0) + (Number(o.unidades) || 0);
  });
  return m;
}

// órdenes → { codigo: unidades } en curso (emitida, en proceso, cuarentena) programadas en el mes
function rpdOrdenesCurso(ordenes, ym) {
  const m = {};
  (ordenes || []).forEach(o => {
    if (!['emitida', 'en_proceso', 'cuarentena'].includes(o.estado)) return;
    if (String(o.fecha_inicio || '').slice(0, 7) !== ym) return;
    const c = String(o.producto_cod || '');
    m[c] = (m[c] || 0) + (Number(o.unidades) || 0);
  });
  return m;
}

// fila de un producto: indicador = requerida − realizada; cumplimiento = realizada ÷ requerida
function rpdFila(estVenta, estProd, ventaReal, prodReal, enCurso) {
  const req = Number(estProd) || 0, real = Number(prodReal) || 0;
  return {
    estVenta: Number(estVenta) || 0, estProd: req, ventaReal: Number(ventaReal) || 0, prodReal: real, enCurso: Number(enCurso) || 0,
    falta: req - real,
    cumpl: req > 0 ? real / req * 100 : null,
    hay: [estVenta, estProd, ventaReal, prodReal, enCurso].some(v => Math.abs(Number(v) || 0) > 0.004)
  };
}

function rpdFmt(v) {
  if (!v || Math.abs(v) < 0.004) return '';
  return Math.abs(v - Math.round(v)) < 0.005 ? Math.round(v).toLocaleString('es-CR') : v.toLocaleString('es-CR', { maximumFractionDigits: 1 });
}
function rpdFmtPct(p) { return p === null || p === undefined ? '—' : Math.round(p).toLocaleString('es-CR') + '%'; }

// ═══════════════════════════════════════════════════════════
// CARGA
// ═══════════════════════════════════════════════════════════

async function _rpdLeerOrdenes(ym) {
  const [y, m] = ym.split('-').map(Number);
  const fin = `${ym}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`;
  const out = [];
  for (let off = 0; ; off += 1000) {
    const rows = await pmDB.get('op_ordenes', {}, `*&or=(and(fecha_inicio.gte.${ym}-01,fecha_inicio.lte.${fin}),and(fecha_terminacion.gte.${ym}-01,fecha_terminacion.lte.${fin}))&order=fecha_inicio.asc&limit=1000&offset=${off}`);
    (rows || []).forEach(r => out.push(r));
    if (!rows || rows.length < 1000) break;
  }
  return out;
}

async function rpdInit() {
  const hoy = pmHoy().slice(0, 7);
  if (!_rpdMes || _rpdMes < hoy) _rpdMes = hoy;
  const sel = document.getElementById('rpd-mes');
  if (sel) {
    sel.innerHTML = Array.from({ length: 12 }, (_, i) => {
      const ym = _cstBudSumarMes(hoy, i);
      return `<option value="${ym}">${_cstBudMesTxt(ym)}${i === 0 ? ' (en curso)' : ''}</option>`;
    }).join('');
    sel.value = _rpdMes;
  }
  await rpdCargar();
}

async function rpdCargar() {
  const req = ++_rpdReq;
  const out = document.getElementById('rpd-tabla');
  if (out) out.innerHTML = '<div class="card" style="color:var(--cream2);font-size:13px">Cargando el reporte…</div>';
  try {
    if (typeof mppAsegurar !== 'function' || !(await mppAsegurar(_rpdMes))) throw new Error('No se pudieron cargar el forecast y el MPS');
    const ym = _rpdMes;
    const [filas, ords] = await Promise.all([
      pmDB.rpc('ventas_reales_matriz', { p_anio: parseInt(ym.slice(0, 4), 10) }),
      _rpdLeerOrdenes(ym).catch(e => {
        if (/PGRST205|Could not find the table|42P01|404/.test(e.message)) return [];   // aún sin órdenes
        throw e;
      })
    ]);
    if (req !== _rpdReq) return;
    const plan = mppPlan();
    _rpdPlan = { dem: {}, prod: {} };
    plan.pids.forEach(pid => {
      _rpdPlan.dem[pid] = (plan.R.dem[pid] && plan.R.dem[pid][ym]) || 0;
      _rpdPlan.prod[pid] = (plan.R.prod[pid] && plan.R.prod[pid][ym]) || 0;
    });
    _rpdVenta = rpdVentaMes(Array.isArray(filas) ? filas : [], ym);
    _rpdOrd = rpdOrdenesMes(ords, ym);
    _rpdCurso = rpdOrdenesCurso(ords, ym);
    _rpdOrdN = (ords || []).filter(o => o.estado === 'terminada' && String(o.fecha_terminacion || '').slice(0, 7) === ym).length;
    _rpdCursoN = (ords || []).filter(o => ['emitida', 'en_proceso', 'cuarentena'].includes(o.estado) && String(o.fecha_inicio || '').slice(0, 7) === ym).length;
    _rpdProds = _cstRutProd.slice();
    rpdRender();
  } catch (e) {
    if (req !== _rpdReq) return;
    const falta = /ventas_reales_matriz|42883|PGRST202/i.test(e.message);
    const faltaOp = /fecha_terminacion/i.test(e.message);
    if (out) out.innerHTML = `<div class="card" style="color:var(--red);font-size:13px">
      ${faltaOp ? 'Falta actualizar las órdenes en la base. Corré <b>sql_op_estatus_fechas.sql</b> en el editor SQL de Supabase y recargá.' : falta ? 'Falta la consulta en la base. Corré <b>sql_ventas_reales.sql</b> en el editor SQL de Supabase y recargá.'
              : 'No se pudo cargar el reporte: ' + pmEsc(e.message)}</div>`;
  }
}

// ═══════════════════════════════════════════════════════════
// PANTALLA
// ═══════════════════════════════════════════════════════════

function rpdSetMes(v) { if (/^\d{4}-\d{2}$/.test(v)) { _rpdMes = v; rpdCargar(); } }
function rpdSetOrden(v) { _rpdOrden = v === 'nombre' ? 'nombre' : 'codigo'; rpdRender(); }
function rpdToggleFiltro() { _rpdSolo = !_rpdSolo; rpdRender(); }

function rpdRender() {
  const out = document.getElementById('rpd-tabla');
  if (!out) return;
  const CEL = 'padding:4px 8px;border-bottom:1px solid #E2E8F0;font-size:12px';
  const NUM = ";text-align:right;font-family:'DM Mono',monospace;white-space:nowrap";

  const todos = _rpdProds.map(p => ({ p, f: rpdFila(_rpdPlan.dem[p.id], _rpdPlan.prod[p.id], _rpdVenta[p.id], _rpdOrd[String(p.codigo || '')], _rpdCurso[String(p.codigo || '')]) }));
  const conDatos = todos.filter(x => x.f.hay).length;
  const filas = _rpdSolo ? todos.filter(x => x.f.hay) : todos;
  const campo = _rpdOrden === 'nombre' ? 'nombre' : 'codigo';
  filas.sort((a, b) => String(a.p[campo] || '').localeCompare(String(b.p[campo] || ''), 'es', { numeric: true, sensitivity: 'base' })
    || String(a.p.codigo || '').localeCompare(String(b.p.codigo || ''), 'es', { numeric: true, sensitivity: 'base' }));

  const bf = document.getElementById('rpd-b-filtro');
  if (bf) { bf.classList.toggle('on', _rpdSolo); bf.textContent = _rpdSolo ? '👁 Mostrar todos los productos' : '🙈 Ocultar productos sin movimiento'; }
  const res = document.getElementById('rpd-resumen');
  if (res) res.textContent = `${conDatos} de ${todos.length} productos con estimado, venta u orden · ${_cstBudMesTxt(_rpdMes)} · ${_rpdOrdN} orden${_rpdOrdN === 1 ? '' : 'es'} terminada${_rpdOrdN === 1 ? '' : 's'} y ${_rpdCursoN} en curso`;

  if (!filas.length) { out.innerHTML = '<div class="card" style="color:var(--cream2);font-size:13px">No hay movimiento para ' + _cstBudMesTxt(_rpdMes) + '.</div>'; return; }

  const tot = { estVenta: 0, estProd: 0, ventaReal: 0, prodReal: 0, enCurso: 0 };
  const num = (v, bold) => `<td style="${CEL}${NUM}${bold && Math.abs(v) >= 0.004 ? ';font-weight:700' : ''}${v < 0 ? ';color:var(--red)' : ''}">${rpdFmt(v)}</td>`;
  const falta = v => `<td style="${CEL}${NUM};font-weight:700${v < 0 ? ';color:#B45309' : ''}" title="${v < 0 ? 'Se produjo de más' : ''}">${rpdFmt(v)}</td>`;
  const pct = p => p === null || p === undefined
    ? `<td style="${CEL}${NUM};color:var(--cream2)">—</td>`
    : `<td style="${CEL}${NUM};font-weight:700;color:${p >= 100 ? 'var(--green,#22A06B)' : p >= 80 ? '#B45309' : 'var(--red)'}">${rpdFmtPct(p)}</td>`;
  const cuerpo = filas.map(({ p, f }) => {
    tot.estVenta += f.estVenta; tot.estProd += f.estProd; tot.ventaReal += f.ventaReal; tot.prodReal += f.prodReal; tot.enCurso += f.enCurso;
    return `<tr>
      <td style="${CEL};white-space:nowrap;color:var(--cream2)">${pmEsc(p.codigo || '')}</td>
      <td style="${CEL};white-space:nowrap">${pmEsc(p.nombre || '')}</td>
      ${num(f.estVenta)}${num(f.estProd, true)}${num(f.ventaReal, true)}${num(f.prodReal, true)}${num(f.enCurso)}${falta(f.falta)}${pct(f.cumpl)}</tr>`;
  }).join('');
  const th = (t, r, tip) => `<th title="${tip || ''}" style="${CEL};background:#F1F5F9;font-weight:600;position:sticky;top:0;${r ? 'text-align:right' : 'text-align:left'}">${t}</th>`;

  out.innerHTML = `
    <div class="card" style="padding:0;overflow:auto;max-height:70vh">
      <table style="border-collapse:collapse;min-width:1060px;width:100%">
        <thead><tr>${th('Código')}${th('Producto')}
          ${th('Estimado de venta', 1, 'Rolling forecast del mes')}
          ${th('Estimado de producción', 1, 'Producción requerida del MPS 12 meses')}
          ${th('Venta real', 1, 'Unidades pagadas en el mes, acumulado a hoy')}
          ${th('Producción real', 1, 'Unidades de las órdenes TERMINADAS en el mes')}
          ${th('En curso', 1, 'Órdenes emitidas, en proceso o en cuarentena programadas en el mes: aún no cuentan como producidas')}
          ${th('Por producir', 1, 'Producción requerida − producción realizada (negativo = de más)')}
          ${th('Cumplimiento', 1, 'Producción realizada ÷ producción requerida')}</tr></thead>
        <tbody>${cuerpo}</tbody>
        <tfoot><tr style="background:#F8FAFC;font-weight:700">
          <td style="${CEL}"></td><td style="${CEL}">Total unidades</td>
          ${num(tot.estVenta, true)}${num(tot.estProd, true)}${num(tot.ventaReal, true)}${num(tot.prodReal, true)}${num(tot.enCurso, true)}${falta(tot.estProd - tot.prodReal)}${pct(tot.estProd > 0 ? tot.prodReal / tot.estProd * 100 : null)}</tr></tfoot>
      </table>
    </div>
    <div style="font-size:11px;color:var(--cream2);margin:6px 2px 0">
      <b>Estimado de producción</b> = lo que pide el MPS 12 meses. <b>Producción real</b> = unidades de las órdenes <b>terminadas</b> en el mes. <b>En curso</b> = órdenes emitidas, en proceso o en cuarentena (aún no cuentan).
      <b>Por producir</b> = requerida − realizada (ámbar si se produjo de más). <b>Cumplimiento</b> = realizada ÷ requerida.
    </div>`;
}
