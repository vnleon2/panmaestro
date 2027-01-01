// pres_vigente.js — Precio y costo OFICIALES: los del presupuesto APROBADO del año en curso.
// Regla de Víctor: si se mira el precio de un producto, el precio es el presupuestado y los costos son los presupuestados.
// SOLO LECTURA: no recalcula nada. Costo = pres_corrida_std (congelado al aprobar); precio = matriz pres_precio_venta del mes
// (sin IVA) y, si el pan no tiene precio en la matriz, el precio de lista. Lo usan Maestros, Consulta de productos y Costo unitario.

let _pvig = { estado: 'sin-cargar', anio: '', ym: '', version: null, std: {}, precio: {} };

async function presVigenteCargar() {
  const ym = pmHoy().slice(0, 7), anio = ym.slice(0, 4);
  const d = { estado: 'sin-conexion', anio, ym, version: null, std: {}, precio: {} };
  try {   // siempre se intenta leer: si no hay conexión, el catch lo deja dicho
      const rev = ((await pmDB.get('pres_revision', {}, `*&anio=eq.${anio}&anulada=eq.false&estado=eq.aprobada&order=version.desc&limit=1`)) || [])[0];
      const cor = rev ? ((await pmDB.get('pres_corrida', {}, `*&revision_id=eq.${rev.id}&limit=1`)) || [])[0] : null;
      d.estado = 'sin-presupuesto';
      if (cor) {
        const [std, precios] = await Promise.all([
          pmDB.get('pres_corrida_std', {}, `*&corrida_id=eq.${cor.id}&limit=2000`),
          pmDB.get('pres_precio_venta', {}, `*&mes=eq.${ym}-01&limit=5000`)]);
        const porId = {};
        (precios || []).forEach(x => { if (Number(x.precio) > 0) porId[x.producto_id] = Number(x.precio); });
        (std || []).forEach(s => { d.std[s.codigo] = s; if (porId[s.producto_id]) d.precio[s.codigo] = porId[s.producto_id]; });
        d.version = rev.version; d.estado = 'ok';
      }
  } catch (e) { console.warn('[presVigenteCargar]', e.message); }
  _pvig = d;
  return d;
}

// Datos de un producto por código. precioLista = respaldo cuando la matriz no tiene precio ese mes.
function presVigente(codigo, precioLista) {
  const s = _pvig.std[codigo] || null;
  const n = v => (v === null || v === undefined ? null : Number(v));
  const precio = _pvig.precio[codigo] || Number(precioLista) || 0;
  const costo = s ? n(s.total) : null;
  return { s, precio, costo, deMatriz: !!_pvig.precio[codigo], margen: costo !== null && precio > 0 ? (precio - costo) / precio * 100 : null };
}

function presVigenteDesglose(s) {
  if (!s || s.total === null) return '';
  const m = v => '₡' + Number(v || 0).toFixed(2);
  return `Materiales ${m(s.materiales)} · Empaque ${m(s.empaque)} · Mano de obra ${m(s.mod)} · Fábrica fija ${m(s.cif_fija)} · Fábrica variable ${m(s.cif_var)} · Gastos ${m(s.gastos_periodo)}`;
}

function presVigenteTxt() {
  if (_pvig.estado === 'ok') return `Precio y costo del Presupuesto ${_pvig.anio} aprobado (versión ${_pvig.version})`;
  if (_pvig.estado === 'sin-presupuesto') return `No hay presupuesto ${_pvig.anio} aprobado: sin costo ni margen oficial`;
  if (_pvig.estado === 'sin-conexion') return 'Sin conexión: no se pudo leer el presupuesto';
  return 'Leyendo el presupuesto…';
}
