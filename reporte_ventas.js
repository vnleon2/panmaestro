// reporte_ventas.js — REPORTE DE VENTAS: cuota del mes y del año por producto
// Prefijo de función: rvt
//
// COLUMNAS
//   Código · Producto · Venta del mes · Estimado del mes · Cuota cubierta % ·
//   Ventas del año acumulado · Estimado del año · Venta por cubrir %
//
// DE DÓNDE SALE CADA COSA
//   · VENTA (mes y acumulado del año) = venta REAL = PAGADA: ventas_reales_matriz(año)
//     (sql_ventas_reales.sql). Mes de fecha_pago; los reversos restan.
//   · ESTIMADO = ROLLING FORECAST efectivo: la corrección de mps_forecast si existe; si no, el
//     budget (cost_budget_venta). Para los meses ya vividos es el estimado que quedó cargado
//     (no la venta). Estimado del año = enero a diciembre del año elegido.
//   · Cuota cubierta %   = venta del mes ÷ estimado del mes.
//   · Venta por cubrir % = (estimado del año − ventas acumuladas) ÷ estimado del año
//                          (negativo = ya se pasó del estimado del año).
//   · Ventas del año acumulado = de enero al mes elegido (incluido).
// Solo lee: no escribe nada. Parámetros: año y mes.

let _rvtAnio = new Date().getFullYear();
let _rvtMes = new Date().getMonth() + 1;   // 1..12
let _rvtReal = {};      // producto_id → [12] unidades pagadas
let _rvtEst = {};       // producto_id → [12] estimado (rolling efectivo)
let _rvtProds = [];
let _rvtOrden = 'cod';
let _rvtSoloVenta = false;
let _rvtReq = 0;

const RVT_MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
const RVT_CEL = 'padding:4px 8px;border-bottom:1px solid #E2E8F0;font-size:12px';
const RVT_NUM = ";text-align:right;font-family:'DM Mono',monospace;white-space:nowrap";

// ═══════════════════════════════════════════════════════════
// FUNCIONES PURAS (se prueban sin pantalla)
// ═══════════════════════════════════════════════════════════

// filas de ventas_reales_matriz → { pid: [12] }
function rvtMapaReal(filas) {
  const m = {};
  (filas || []).forEach(f => {
    const i = parseInt(String(f.mes).slice(5, 7), 10) - 1;
    if (!(i >= 0 && i < 12)) return;
    (m[f.producto_id] = m[f.producto_id] || new Array(12).fill(0))[i] += Number(f.unidades) || 0;
  });
  return m;
}

// budget + correcciones del rolling → { pid: [12] } con la regla: corrección si existe, si no budget
function rvtMapaEst(budget, forecast) {
  const m = {}, corr = new Set();
  const mesIdx = r => parseInt(String(r.mes).slice(5, 7), 10) - 1;
  (budget || []).forEach(r => {
    const i = mesIdx(r); if (!(i >= 0 && i < 12)) return;
    (m[r.producto_id] = m[r.producto_id] || new Array(12).fill(0))[i] = Number(r.unidades) || 0;
  });
  (forecast || []).forEach(r => {
    const i = mesIdx(r); if (!(i >= 0 && i < 12)) return;
    (m[r.producto_id] = m[r.producto_id] || new Array(12).fill(0))[i] = Number(r.unidades) || 0;
  });
  return m;
}

// porcentaje o null si no se puede (divisor 0)
function rvtPct(num, den) { return den > 0 ? num / den * 100 : null; }

// fila de un producto para el mes elegido (mes 1..12)
function rvtFila(real, est, mes) {
  const r = real || new Array(12).fill(0), e = est || new Array(12).fill(0);
  const suma = (a, n) => a.slice(0, n).reduce((x, y) => x + y, 0);
  const ventaMes = r[mes - 1], estMes = e[mes - 1];
  const acum = suma(r, mes), estAnio = suma(e, 12);
  return {
    ventaMes, estMes, cuota: rvtPct(ventaMes, estMes),
    acum, estAnio, porCubrir: estAnio > 0 ? (estAnio - acum) / estAnio * 100 : null,
    hay: [ventaMes, estMes, acum, estAnio].some(v => Math.abs(v) > 0.004)
  };
}

function rvtOrdenar(prods, orden) {
  const col = (a, b) => String(a || '').localeCompare(String(b || ''), 'es', { numeric: true, sensitivity: 'base' });
  return prods.slice().sort(orden === 'alfa'
    ? (a, b) => col(a.nombre, b.nombre) || col(a.codigo, b.codigo)
    : (a, b) => col(a.codigo, b.codigo) || col(a.nombre, b.nombre));
}

function rvtFmt(v) {
  if (!v || Math.abs(v) < 0.004) return '';
  return Math.abs(v - Math.round(v)) < 0.005 ? Math.round(v).toLocaleString('es-CR') : v.toLocaleString('es-CR', { maximumFractionDigits: 1 });
}
function rvtFmtPct(p) { return p === null || p === undefined ? '—' : Math.round(p).toLocaleString('es-CR') + '%'; }

// ═══════════════════════════════════════════════════════════
// CARGA
// ═══════════════════════════════════════════════════════════

// lee una tabla con columna mes (fecha día 1) de todo el año, de 1000 en 1000
async function _rvtLeerAnio(tabla, anio) {
  const out = [];
  for (let off = 0; ; off += 1000) {
    const rows = await pmDB.get(tabla, {}, `*&mes=gte.${anio}-01-01&mes=lte.${anio}-12-31&order=mes.asc&limit=1000&offset=${off}`);
    (rows || []).forEach(r => out.push(r));
    if (!rows || rows.length < 1000) break;
  }
  return out;
}

async function rvtInit() {
  const a = document.getElementById('rvt-anio'); if (a) a.value = _rvtAnio;
  const m = document.getElementById('rvt-mes');
  if (m && !m.options.length) m.innerHTML = RVT_MESES.map((n, i) => `<option value="${i + 1}">${n}</option>`).join('');
  if (m) m.value = _rvtMes;
  await rvtCargar();
}

async function rvtCargar() {
  const req = ++_rvtReq;
  const out = document.getElementById('rvt-tabla');
  if (out) out.innerHTML = '<div class="card" style="color:var(--cream2);font-size:13px">Cargando el reporte de ' + _rvtAnio + '…</div>';
  try {
    const [filas, bud, fc, prods] = await Promise.all([
      pmDB.rpc('ventas_reales_matriz', { p_anio: _rvtAnio }),
      _rvtLeerAnio('cost_budget_venta', _rvtAnio),
      _rvtLeerAnio('mps_forecast', _rvtAnio).catch(e => {
        if (/PGRST205|Could not find the table|42P01|404/.test(e.message)) return [];   // sin la tabla: todo vale el budget
        throw e;
      }),
      pmDB.get('productos_terminados', {})
    ]);
    if (req !== _rvtReq) return;
    _rvtReal = rvtMapaReal(Array.isArray(filas) ? filas : []);
    _rvtEst = rvtMapaEst(bud, fc);
    _rvtProds = (prods || [])
      .filter(p => Number(p.peso_g || 0) > 5)
      .map(p => Object.assign({}, p, { nombre: typeof pmNombreProd === 'function' ? pmNombreProd(p.nombre, p.peso_g) : p.nombre }));
    rvtRender();
  } catch (e) {
    if (req !== _rvtReq) return;
    const falta = /ventas_reales_matriz|42883|PGRST202/i.test(e.message);
    if (out) out.innerHTML = `<div class="card" style="color:var(--red);font-size:13px">
      ${falta ? 'Falta la consulta en la base. Corré <b>sql_ventas_reales.sql</b> en el editor SQL de Supabase y recargá.'
              : 'No se pudo cargar el reporte: ' + pmEsc(e.message)}</div>`;
  }
}

// ═══════════════════════════════════════════════════════════
// PANTALLA
// ═══════════════════════════════════════════════════════════

function rvtSetAnio(v) {
  const a = parseInt(v, 10);
  if (!(a >= 2000 && a <= 2100)) return;
  _rvtAnio = a; const i = document.getElementById('rvt-anio'); if (i) i.value = a;
  rvtCargar();
}
function rvtAnioNav(d) { rvtSetAnio(_rvtAnio + d); }
function rvtSetMes(v) { const m = parseInt(v, 10); if (m >= 1 && m <= 12) { _rvtMes = m; rvtRender(); } }
function rvtSetOrden(o) { _rvtOrden = o; rvtRender(); }
function rvtToggleFiltro() { _rvtSoloVenta = !_rvtSoloVenta; rvtRender(); }

function rvtRender() {
  const out = document.getElementById('rvt-tabla');
  if (!out) return;
  const mes = _rvtMes;

  const todos = rvtOrdenar(_rvtProds, _rvtOrden)
    .map(p => ({ p, f: rvtFila(_rvtReal[p.id], _rvtEst[p.id], mes) }))
    .filter(x => x.p.activo !== false || x.f.hay);
  const conDatos = todos.filter(x => x.f.hay).length;
  const filas = _rvtSoloVenta ? todos.filter(x => x.f.hay) : todos;

  const marca = (id, on) => { const b = document.getElementById(id); if (b) b.classList.toggle('on', !!on); };
  marca('rvt-b-cod', _rvtOrden === 'cod'); marca('rvt-b-alfa', _rvtOrden === 'alfa');
  const bf = document.getElementById('rvt-b-filtro');
  if (bf) { bf.classList.toggle('on', _rvtSoloVenta); bf.textContent = _rvtSoloVenta ? '👁 Mostrar todos los productos' : '🙈 Ocultar productos sin venta ni estimado'; }
  const res = document.getElementById('rvt-resumen');
  if (res) res.textContent = `${conDatos} de ${todos.length} productos con venta o estimado · ${RVT_MESES[mes - 1]} ${_rvtAnio}`;

  if (!filas.length) {
    out.innerHTML = '<div class="card" style="color:var(--cream2);font-size:13px">' + (_rvtProds.length ? 'No hay ventas ni estimado para ' + RVT_MESES[mes - 1] + ' ' + _rvtAnio + '.' : 'No hay productos en Maestros.') + '</div>';
    return;
  }

  const tot = { ventaMes: 0, estMes: 0, acum: 0, estAnio: 0 };
  const num = (v, bold) => `<td style="${RVT_CEL}${RVT_NUM}${v && Math.abs(v) >= 0.004 && bold ? ';font-weight:700' : ''}${v < 0 ? ';color:var(--red)' : ''}">${rvtFmt(v)}</td>`;
  const pct = (p, inv) => {
    if (p === null || p === undefined) return `<td style="${RVT_CEL}${RVT_NUM};color:var(--cream2)">—</td>`;
    const color = inv ? (p < 0 ? 'var(--green,#22A06B)' : '') : (p >= 100 ? 'var(--green,#22A06B)' : '');
    return `<td style="${RVT_CEL}${RVT_NUM};font-weight:700${color ? ';color:' + color : ''}">${rvtFmtPct(p)}</td>`;
  };
  const cuerpo = filas.map(({ p, f }) => {
    tot.ventaMes += f.ventaMes; tot.estMes += f.estMes; tot.acum += f.acum; tot.estAnio += f.estAnio;
    return `<tr>
      <td style="${RVT_CEL};white-space:nowrap;color:var(--cream2)">${pmEsc(p.codigo || '')}</td>
      <td style="${RVT_CEL};white-space:nowrap">${pmEsc(p.nombre || '')}</td>
      ${num(f.ventaMes, true)}${num(f.estMes)}${pct(f.cuota)}${num(f.acum, true)}${num(f.estAnio)}${pct(f.porCubrir, true)}</tr>`;
  }).join('');
  const th = (t, r, tip) => `<th title="${tip || ''}" style="${RVT_CEL};background:#F1F5F9;font-weight:600;position:sticky;top:0;${r ? 'text-align:right' : 'text-align:left'}">${t}</th>`;
  const cuotaT = rvtPct(tot.ventaMes, tot.estMes);
  const porCubrirT = tot.estAnio > 0 ? (tot.estAnio - tot.acum) / tot.estAnio * 100 : null;

  out.innerHTML = `
    <div class="card" style="padding:0;overflow:auto;max-height:70vh">
      <table style="border-collapse:collapse;min-width:900px;width:100%">
        <thead><tr>${th('Código')}${th('Producto')}
          ${th('Venta del mes', 1, 'Unidades pagadas en el mes elegido')}
          ${th('Estimado del mes', 1, 'Rolling forecast del mes')}
          ${th('Cuota cubierta', 1, 'Venta del mes ÷ estimado del mes')}
          ${th('Ventas del año', 1, 'Acumulado de enero al mes elegido')}
          ${th('Estimado del año', 1, 'Rolling forecast de enero a diciembre')}
          ${th('Por cubrir', 1, '(Estimado del año − ventas acumuladas) ÷ estimado del año')}</tr></thead>
        <tbody>${cuerpo}</tbody>
        <tfoot><tr style="background:#F8FAFC;font-weight:700">
          <td style="${RVT_CEL}"></td><td style="${RVT_CEL}">Total unidades</td>
          ${num(tot.ventaMes, true)}${num(tot.estMes, true)}${pct(cuotaT)}${num(tot.acum, true)}${num(tot.estAnio, true)}${pct(porCubrirT, true)}</tr></tfoot>
      </table>
    </div>
    <div style="font-size:11px;color:var(--cream2);margin:6px 2px 0">
      <b>Venta</b> = pedidos <b>pagados</b> (los reversos restan). <b>Estimado</b> = rolling forecast (la corrección si existe; si no, el budget).
      <b>Cuota cubierta</b> = venta del mes ÷ estimado del mes. <b>Por cubrir</b> = lo que falta del estimado del año (en verde y negativo si ya se pasó).
    </div>`;
}
