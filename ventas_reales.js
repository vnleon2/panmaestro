// ventas_reales.js — Reporte de VENTAS REALES: matriz producto × mes del año
// Prefijo de función: vrl
//
// DE DÓNDE SALEN LOS NÚMEROS
//   Una sola consulta en la base: ventas_reales_matriz(año) (sql_ventas_reales.sql).
//   Regla contable: venta real = PAGADA (mes = fecha_pago). Los reversos restan
//   en el mes en que se hacen. La regalía de los promocionales no es venta.
//   Esta pantalla solo lee y pinta: no escribe nada.
//
// VISTA
//   · Parámetro único: el año.
//   · Una fila por producto, meses de enero a diciembre + total del año.
//   · Orden: por código o alfabético.
//   · Las celdas en cero se dejan vacías; las ventas mayores a cero van en negrita
//     (un mes con reversos que dejan saldo negativo sale en rojo).
//   · Botón de filtro: oculta las filas de productos sin venta en el año.
//   · Cifras en unidades o en colones.

let _vrlAnio = new Date().getFullYear();
let _vrlDatos = [];        // filas de la función: { mes, producto_id, unidades, monto }
let _vrlProds = [];        // productos de productos_terminados (peso > 5 g)
let _vrlOrden = 'cod';     // 'cod' | 'alfa'
let _vrlSoloVenta = false; // true → esconde filas sin venta
let _vrlModo = 'un';       // 'un' unidades | 'col' colones
let _vrlVenta = 'total';      // 'total' | 'cob' cobrada | 'pp' por pagar
let _vrlPP = [];            // entregado sin cobrar, mismo formato que la función
let _vrlReq = 0;           // descarta respuestas viejas si se cambia de año rápido

const VRL_MESES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
const VRL_CEL = 'padding:4px 8px;border-bottom:1px solid #E2E8F0;font-size:12px';
const VRL_NUM = ";text-align:right;font-family:'DM Mono',monospace;white-space:nowrap";

// ═══════════════════════════════════════════════════════════
// FUNCIONES PURAS (se prueban sin pantalla)
// ═══════════════════════════════════════════════════════════

// filas de la función → { [producto_id]: [12 valores] } según el modo
function vrlArmarMapa(filas, modo) {
  const mapa = {};
  (filas || []).forEach(f => {
    const m = parseInt(String(f.mes).slice(5, 7), 10) - 1;   // 'AAAA-MM-01' → 0..11
    if (!(m >= 0 && m < 12)) return;
    const v = Number(modo === 'col' ? f.monto : f.unidades) || 0;
    if (!mapa[f.producto_id]) mapa[f.producto_id] = new Array(12).fill(0);
    mapa[f.producto_id][m] += v;
  });
  return mapa;
}

// ¿el producto tuvo alguna venta (positiva o negativa) en el año?
function vrlTieneVenta(arr) { return !!arr && arr.some(v => Math.abs(v) > 0.004); }

// ordena una lista de productos por código o por nombre
function vrlOrdenar(prods, orden) {
  const col = (a, b) => String(a || '').localeCompare(String(b || ''), 'es', { numeric: true, sensitivity: 'base' });
  return prods.slice().sort(orden === 'alfa'
    ? (a, b) => col(a.nombre, b.nombre) || col(a.codigo, b.codigo)
    : (a, b) => col(a.codigo, b.codigo) || col(a.nombre, b.nombre));
}

// formato: cero → vacío; unidades sin decimales (con 1 decimal si no es entero)
function vrlFmt(v, modo) {
  if (!v || Math.abs(v) < 0.004) return '';
  if (modo === 'col') return Math.round(v).toLocaleString('es-CR');
  return Number.isInteger(Math.round(v * 100) / 100) || Math.abs(v - Math.round(v)) < 0.005
    ? Math.round(v).toLocaleString('es-CR')
    : v.toLocaleString('es-CR', { maximumFractionDigits: 1 });
}

// Entregado y sin cobrar: cuenta en el mes de la entrega, por cantidad × precio de línea (menos lo devuelto)
function vrlPorPagar(peds, lins, ncs, anio) {
  const mes = {};
  (peds || []).forEach(p => {
    const f = String(p.fecha_real || p.fecha_entrega || p.fecha || '');
    if (!p.anulado && pmEstaEntregado(p.status) && !pmEstaPagado(p.status) && f.slice(0, 4) === String(anio)) mes[p.id] = f.slice(0, 7) + '-01';
  });
  const filas = [], porLinea = {};
  (lins || []).forEach(l => {
    porLinea[l.id] = l;
    if (mes[l.pedido_id] && !l.donacion) filas.push({ mes: mes[l.pedido_id], producto_id: l.producto_id, unidades: Number(l.cantidad) || 0, monto: (Number(l.precio_applied) || 0) * (Number(l.cantidad) || 0) });
  });
  (ncs || []).filter(n => n.estado !== 'anulada' && n.tipo === 'devolucion' && mes[n.pedido_id]).forEach(n => (n.detalle || []).forEach(d => {
    const l = porLinea[d.linea_id];
    if (l) filas.push({ mes: mes[n.pedido_id], producto_id: l.producto_id, unidades: -(Number(d.cant_dev) || 0), monto: -(Number(d.monto) || 0) });
  }));
  return filas;
}
function vrlSetVenta(v) { _vrlVenta = v; vrlRender(); }

// ═══════════════════════════════════════════════════════════
// CARGA
// ═══════════════════════════════════════════════════════════

async function vrlInit() {
  const inp = document.getElementById('vrl-anio');
  if (inp) inp.value = _vrlAnio;
  await vrlCargar();
}

async function vrlCargar() {
  const req = ++_vrlReq;
  const out = document.getElementById('vrl-tabla');
  if (out) out.innerHTML = '<div class="card" style="color:var(--cream2);font-size:13px">Cargando ventas del ' + _vrlAnio + '…</div>';
  try {
    const [filas, prods] = await Promise.all([
      pmDB.rpc('ventas_reales_matriz', { p_anio: _vrlAnio }),
      pmDB.get('productos_terminados', {})
    ]);
    const [peds, lins, ncs] = await Promise.all([_invTodo('pedidos', 'id'), _invTodo('pedido_lineas', 'id'), pmDB.get('nota_credito_pedido').catch(() => [])]);
    if (req !== _vrlReq) return;   // llegó tarde: ya se pidió otro año
    _vrlPP = vrlPorPagar(peds, lins, ncs, _vrlAnio);
    _vrlDatos = Array.isArray(filas) ? filas : [];
    _vrlProds = (prods || [])
      .filter(p => Number(p.peso_g || 0) > 5)
      .map(p => Object.assign({}, p, { nombre: typeof pmNombreProd === 'function' ? pmNombreProd(p.nombre, p.peso_g) : p.nombre }));
    vrlRender();
  } catch (e) {
    if (req !== _vrlReq) return;
    const falta = /ventas_reales_matriz|42883|PGRST202/i.test(e.message);
    if (out) out.innerHTML = `<div class="card" style="color:var(--red);font-size:13px">
      ${falta ? 'Falta la consulta en la base. Corré <b>sql_ventas_reales.sql</b> en el editor SQL de Supabase y recargá.'
              : 'No se pudieron cargar las ventas: ' + pmEsc(e.message)}</div>`;
  }
}

// ═══════════════════════════════════════════════════════════
// PANTALLA
// ═══════════════════════════════════════════════════════════

function vrlSetAnio(v) {
  const a = parseInt(v, 10);
  if (!(a >= 2000 && a <= 2100)) return;
  _vrlAnio = a;
  const inp = document.getElementById('vrl-anio'); if (inp) inp.value = a;
  vrlCargar();
}
function vrlAnioNav(d) { vrlSetAnio(_vrlAnio + d); }
function vrlSetOrden(o) { _vrlOrden = o; vrlRender(); }
function vrlSetModo(m) { _vrlModo = m; vrlRender(); }
function vrlToggleFiltro() { _vrlSoloVenta = !_vrlSoloVenta; vrlRender(); }

function vrlRender() {
  const out = document.getElementById('vrl-tabla');
  if (!out) return;
  const modo = _vrlModo;
  const mapa = vrlArmarMapa(_vrlVenta === 'cob' ? _vrlDatos : _vrlVenta === 'pp' ? _vrlPP : _vrlDatos.concat(_vrlPP), modo);
  ['total', 'cob', 'pp'].forEach(v => { const b = document.getElementById('vrl-b-' + v); if (b) b.classList.toggle('on', _vrlVenta === v); });

  // Productos del maestro + cualquiera con venta que ya no esté activo/listado
  let filas = vrlOrdenar(_vrlProds.filter(p => p.activo !== false || vrlTieneVenta(mapa[p.id])), _vrlOrden);
  const conVenta = filas.filter(p => vrlTieneVenta(mapa[p.id])).length;
  const total = filas.length;
  if (_vrlSoloVenta) filas = filas.filter(p => vrlTieneVenta(mapa[p.id]));

  // Botones de estado
  const marca = (id, on) => { const b = document.getElementById(id); if (b) b.classList.toggle('on', !!on); };
  marca('vrl-b-cod', _vrlOrden === 'cod'); marca('vrl-b-alfa', _vrlOrden === 'alfa');
  marca('vrl-b-un', modo === 'un'); marca('vrl-b-col', modo === 'col');
  const bf = document.getElementById('vrl-b-filtro');
  if (bf) {
    bf.classList.toggle('on', _vrlSoloVenta);
    bf.textContent = _vrlSoloVenta ? '👁 Mostrar todos los productos' : '🙈 Ocultar productos sin venta';
  }
  const res = document.getElementById('vrl-resumen');
  if (res) res.textContent = `${conVenta} de ${total} productos con venta en ${_vrlAnio}` + (_vrlSoloVenta ? ' · mostrando solo esos' : '');

  if (!filas.length) {
    out.innerHTML = '<div class="card" style="color:var(--cream2);font-size:13px">'
      + (_vrlProds.length ? 'No hay ventas pagadas en ' + _vrlAnio + '.' : 'No hay productos en Maestros.') + '</div>';
    return;
  }

  const tMes = new Array(12).fill(0);
  const celda = (v) => {
    if (!v || Math.abs(v) < 0.004) return `<td style="${VRL_CEL}${VRL_NUM}"></td>`;
    const neg = v < 0;
    return `<td style="${VRL_CEL}${VRL_NUM};font-weight:700${neg ? ';color:var(--red)' : ''}">${vrlFmt(v, modo)}</td>`;
  };
  const cuerpo = filas.map(p => {
    const arr = mapa[p.id] || new Array(12).fill(0);
    arr.forEach((v, i) => { tMes[i] += v; });
    const tot = arr.reduce((a, b) => a + b, 0);
    return `<tr>
      <td style="${VRL_CEL};white-space:nowrap;color:var(--cream2)">${pmEsc(p.codigo || '')}</td>
      <td style="${VRL_CEL};white-space:nowrap">${pmEsc(p.nombre || '')}</td>
      ${arr.map(celda).join('')}${celda(tot)}</tr>`;
  }).join('');
  const gran = tMes.reduce((a, b) => a + b, 0);
  const th = (t, r) => `<th style="${VRL_CEL};background:#F1F5F9;font-weight:600;position:sticky;top:0;${r ? 'text-align:right' : 'text-align:left'}">${t}</th>`;

  out.innerHTML = `
    <div class="card" style="padding:0;overflow:auto;max-height:70vh">
      <table style="border-collapse:collapse;min-width:980px;width:100%">
        <thead><tr>${th('Código')}${th('Producto')}${VRL_MESES.map(m => th(m, 1)).join('')}${th('Total ' + _vrlAnio, 1)}</tr></thead>
        <tbody>${cuerpo}</tbody>
        <tfoot><tr style="background:#F8FAFC">
          <td style="${VRL_CEL}"></td><td style="${VRL_CEL};font-weight:700">Total ${modo === 'col' ? '₡' : 'unidades'}</td>
          ${tMes.map(celda).join('')}${celda(gran)}</tr></tfoot>
      </table>
    </div>
    <div style="font-size:11px;color:var(--cream2);margin:6px 2px 0">
      Venta real = pedido <b>pagado</b>, en el mes del pago. Los reversos restan en el mes en que se hacen (rojo si el mes queda negativo).
      La regalía de los pedidos promocionales no cuenta como venta. ${modo === 'col'
        ? 'Los colones son por producto: no incluyen envíos ni IVA, por eso puede diferir del total de ventas.' : ''}
    </div>`;
}
