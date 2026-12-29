// presupuesto_balance.js — Costos · Balance general presupuestado (prefijo pbg)
// Sale de la corrida vigente (última versión no anulada del año) y de los activos depreciables.
// SUPUESTOS: sin compras de activos fijos e inventario inicial de materias primas en cero. Lo que la corrida cobra o paga
// distinto de lo que vende o gasta queda como cuenta por cobrar o por pagar. El patrimonio inicial es lo que tenía la empresa al arrancar el año
// (caja + inventario + activos fijos netos) y crece con la utilidad después de materiales de cada mes.
//   Caja            = cf_caja_fin de la corrida
//   Inventario MP   = acumulado de (compras de MP − materiales consumidos)
//   Por cobrar      = acumulado de (ingresos − cobros)
//   Por pagar       = acumulado de (compras de MP − pagos de MP) + (costos y gastos sin depreciación − pagos de nómina y gastos)
//   Activos netos   = valor neto al arrancar el año − depreciación acumulada de la corrida
//   Patrimonio      = patrimonio inicial + utilidad después de materiales acumulada
// Cuadre: Activos − Patrimonio debe dar cero cada mes; si no da, el presupuesto tiene un movimiento que el balance no recoge.

// Cálculo (puro). meses: [{ ym, c: {concepto: monto} }] en orden; ini: { afNeto, invMP } al arrancar el año.
function pbgCalcular(meses, ini) {
  const n = v => Number(v) || 0;
  if (!meses.length) return { filas: [], patIni: 0 };
  const c0 = meses[0].c;
  const patIni = n(c0.cf_caja_ini) + n(ini && ini.invMP) + n(ini && ini.afNeto);
  let inv = n(ini && ini.invMP), af = n(ini && ini.afNeto), util = 0, cxc = 0, cxp = 0;
  const filas = meses.map(m => {
    inv += n(m.c.compras_mp) - n(m.c.materiales);
    af -= n(m.c.depreciacion);
    util += n(m.c.utilidad_mat);
    cxc += n(m.c.ingresos) - n(m.c.descuentos) - n(m.c.cf_cobros);
    cxp += (n(m.c.compras_mp) + n(m.c.empaque) - n(m.c.cf_pago_mp)) + (n(m.c.costo_prod) + n(m.c.gastos) - n(m.c.depreciacion) - n(m.c.cf_pago_op));
    const caja = n(m.c.cf_caja_fin);
    const activos = caja + cxc + inv + af, patrimonio = patIni + util;
    return { ym: m.ym, caja, cxc, inv, af, activos, cxp, utilAcum: util, patrimonio, pasPat: cxp + patrimonio, dif: activos - (cxp + patrimonio) };
  });
  return { filas, patIni };
}

// Valor neto de los activos que ya existían al arrancar el año (costo − depreciación acumulada hasta diciembre anterior)
function pbgActivosNetos(activos, anio) {
  const idx = ym => parseInt(ym.slice(0, 4), 10) * 12 + parseInt(ym.slice(5, 7), 10) - 1;
  const corte = anio * 12;   // índice de enero del año
  let neto = 0;
  (activos || []).forEach(a => {
    if (a.activo === false) return;
    const ini = idx(String(a.inicio).slice(0, 7));
    if (ini >= corte) return;   // los que arrancan dentro del año no se asumen (no hay compra en caja)
    const vida = Number(a.vida_util_meses) || 0;
    const costo = Number(a.costo) || 0, res = Number(a.valor_residual) || 0;
    const usados = Math.max(0, Math.min(vida, corte - ini));
    neto += costo - (vida > 0 ? (costo - res) / vida * usados : 0);
  });
  return neto;
}

let _pbgUI = { anio: new Date().getFullYear() + 1, datos: null, cargando: false };

async function pbgInit() { _pbgUI.datos = null; pbgRender(); await pbgCargar(); }
async function pbgSetAnio(v) { const a = parseInt(v, 10); if (!(a > 2000)) return; _pbgUI.anio = a; await pbgCargar(); }

async function pbgCargar() {
  if (_pbgUI.cargando) return;
  _pbgUI.cargando = true;
  const anio = _pbgUI.anio;
  const d = { version: null, meses: [], ini: { afNeto: 0, invMP: 0 }, error: '' };
  try {
    const revs = (await pmDB.get('pres_revision', {}, `*&anio=eq.${anio}&anulada=eq.false&order=version.desc&limit=1`)) || [];
    if (revs.length) {
      const cor = (await pmDB.get('pres_corrida', {}, `*&revision_id=eq.${revs[0].id}&limit=1`)) || [];
      if (cor.length) {
        const filas = (await pmDB.get('pres_corrida_mes', {}, `mes,concepto,monto&corrida_id=eq.${cor[0].id}&limit=5000`)) || [];
        const por = {};
        filas.forEach(f => { const ym = String(f.mes).slice(0, 7); (por[ym] = por[ym] || {})[f.concepto] = Number(f.monto) || 0; });
        d.meses = Object.keys(por).sort().map(ym => ({ ym, c: por[ym] }));
        d.version = revs[0].version;
      }
    }
    const act = (await pmDB.get('cost_activos')) || [];
    d.ini.afNeto = pbgActivosNetos(act, anio);
  } catch (e) { d.error = e.message || String(e); }
  _pbgUI.datos = d;
  _pbgUI.cargando = false;
  pbgRender();
}

function pbgRender() {
  const el = document.getElementById('pbg-cont');
  if (!el) return;
  const d = _pbgUI.datos;
  const sel = `<div style="display:flex;gap:10px;align-items:center;margin-bottom:12px">
    <label style="font-size:12px">Año <input type="number" value="${_pbgUI.anio}" min="2020" max="2100" onchange="pbgSetAnio(this.value)" style="width:90px;${typeof _PPP_INP !== 'undefined' ? _PPP_INP : ''}"></label>
    <button class="btn btn-ghost" onclick="pbgCargar()">↻ Actualizar</button></div>`;
  if (!d) { el.innerHTML = sel + '<div style="padding:16px;color:var(--muted)">Cargando…</div>'; return; }
  if (d.error) { el.innerHTML = sel + `<div style="color:#e57373">${pmEsc(d.error)}</div>`; return; }
  if (!d.meses.length) { el.innerHTML = sel + `<div style="padding:16px;color:var(--muted)">No hay una corrida guardada y vigente para ${_pbgUI.anio}. Se registra en Finanzas → Módulo de presupuesto → Políticas y parámetros → Budget review.</div>`; return; }
  const r = pbgCalcular(d.meses, d.ini);
  const M = v => cstMoney(Math.round(v), 0);
  const th = 'padding:5px 8px;text-align:right;border-bottom:1px solid var(--border);font-size:11px;white-space:nowrap';
  const tl = th.replace('text-align:right', 'text-align:left;position:sticky;left:0;background:var(--bg,#fff)');
  const fila = (t, f, o = {}) => `<tr style="${o.b ? 'font-weight:700' : ''}"><td style="${tl}">${t}</td>${r.filas.map(x => `<td style="${th}">${M(f(x))}</td>`).join('')}</tr>`;
  const sec = t => `<tr><td colspan="${r.filas.length + 1}" style="${tl};font-weight:700;padding-top:12px">${t}</td></tr>`;
  let h = sel + `<div style="font-size:12px;margin-bottom:8px">Versión V${d.version} de ${_pbgUI.anio} · patrimonio inicial ${M(r.patIni)}</div><div style="overflow-x:auto"><table style="border-collapse:collapse;min-width:100%">`;
  h += `<tr><td style="${tl}"></td>${r.filas.map(x => `<td style="${th};font-weight:700">${pmEsc(x.ym)}</td>`).join('')}</tr>`;
  h += sec('Activos') + fila('Caja', x => x.caja) + fila('Cuentas por cobrar', x => x.cxc) + fila('Inventario de materias primas', x => x.inv) + fila('Activos fijos netos', x => x.af) + fila('TOTAL ACTIVOS', x => x.activos, { b: 1 });
  h += sec('Pasivos y patrimonio') + fila('Cuentas por pagar', x => x.cxp) + fila('Patrimonio inicial', () => r.patIni) + fila('Utilidad acumulada (después de materiales)', x => x.utilAcum) + fila('TOTAL PASIVOS Y PATRIMONIO', x => x.pasPat, { b: 1 });
  h += sec('Cuadre') + fila('Activos − pasivos y patrimonio (debe ser 0)', x => x.dif, { b: 1 });
  h += `</table></div><div style="font-size:11px;color:var(--muted);margin-top:10px">Supuestos: sin compra de activos fijos y sin inventario inicial de materias primas. Las variaciones se llevan íntegras al costo de ventas del mes, por eso no aparecen en el balance presupuestado.</div>`;
  el.innerHTML = h;
}
