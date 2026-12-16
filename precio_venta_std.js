// ═══════════════════════════════════════════════════════════════
// precio_venta_std.js — Reporte "💲 Precio de venta a STD" (prefijo pvs*)
//
// Misma hoja, misma lógica y mismos campos que «Precio de venta» (precio_venta.js), pero con otra fuente de datos:
//   · Ingredientes  → igual que «Precio de venta» (costo de la receta con merma, pmCostoReceta) + EMPAQUE del producto
//                     (maestro de empaques asignado a cada pan en Costos, a su precio vigente).
//   · Mano de obra  → costo ESTÁNDAR vigente: minutos de la ruta × tarifa por hora del período (Costos).
//   · Otros costos  → costo ESTÁNDAR vigente: CIF variable + CIF fijo de fábrica (a capacidad normal) + gastos del período
//                     (venta, mercadeo y administración por kg).
//   · Margen e IVA  → igual que «Precio de venta» (receta / estimado / manual); se pueden cambiar en pantalla.
// Solo lectura: no escribe en Supabase. Reusa los cálculos de costos_reportes.js (cstRepCalcular) y de precio_venta.js.
// ═══════════════════════════════════════════════════════════════

let _pvsSel = '';         // clave del producto seleccionado ('P:P001' | 'G:G001')
let _pvsOv  = {};         // margen / IVA editados a mano, por clave de producto
let _pvsFilas = null;     // resultado de cstRepCalcular() de esta pantalla (se recalcula al cambiar de período)

// Carga lo mismo que «Costos unitarios» (maestros, rutas, tarifas del período, gastos y empaques) sin pintar esa pantalla
async function _pvsCargar() {
  if (!pmDB.disponible()) return false;
  if (!(await _cstGbAsegurar())) return false;
  if (!(await cstBudAsegurarCostos())) return false;
  await cstBudCargarDatos();
  await cstGbCargarDatos();
  await cstEmpCargarMaestros();
  return true;
}

function _pvsRecalcular() {
  _pvsFilas = _cstPerActual() ? cstRepCalcular() : [];
}

// Fila del costo estándar de un producto (el código P001 / G001 es el mismo en los tipos de pan/galleta y en Costos)
function _pvsFila(item) {
  const cod = String(item.key || '').slice(2);
  return (_pvsFilas || []).find(f => f.p && f.p.codigo === cod) || null;
}

function _pvsItems() {
  return _pvItems().filter(i => i.tipo !== 'otro').map(i => Object.assign({ cod: i.key.slice(2) }, i));
}

// ── Supuestos: solo margen e IVA (la mano de obra y los otros costos son estándar) ──
function _pvsSupuestos(r, item, f) {
  const base = _pvSupuestos(r, item);
  const ov = _pvsOv[item.key] || {};
  const pick = (campo, orig) => (ov[campo] !== undefined && ov[campo] !== '') ? { v: parseFloat(ov[campo]) || 0, origen: 'manual' } : orig;
  const ivaStd = f && f.iva !== null && f.iva !== undefined ? { v: Number(f.iva) || 0, origen: 'estandar' } : base.iva;
  return { clase: base.clase, claseLabel: base.claseLabel, margen: pick('margen', base.margen), iva: pick('iva', ivaStd) };
}

// ── Cálculo (colones enteros, para que la hoja cuadre) ─────────
function _pvsCalcular(r, item, s, f) {
  const per = typeof _cstPerActual === 'function' ? _cstPerActual() : null;
  const base = typeof pppConPreciosStd === 'function'
    ? pppConPreciosStd(per ? per.inicio : null, () => _pvCalcular(r, item, _pvSupuestos(r, item)))
    : _pvCalcular(r, item, _pvSupuestos(r, item));   // ingredientes de la receta (no usa MOD/GG de este cálculo)
  if (!base) return { error: 'La receta aún no tiene costo calculable (revisa que tenga ingredientes con precio y masa total).' };
  const faltan = [];
  if (f.mod === null || f.fija === null || f.vari === null) faltan.push(...f.avisos.filter(a => a.startsWith('Conversión')));
  if (f.mod !== null && f.capa2 === null) faltan.push('Gastos del período: faltan los kg de ventas normales o la masa de la pieza');
  if (f.mod === null && !faltan.length) faltan.push('Conversión: el costo estándar de mano de obra no está disponible para este período');
  if (faltan.length) return { error: 'El costo estándar de este producto está incompleto:', detalle: faltan };

  // Empaque: una fila por empaque asignado, a su precio vigente; el redondeo se ajusta para que la suma cuadre con el total
  const lineasEmp = ((typeof _cstProdEmp !== 'undefined' && _cstProdEmp[f.p.id]) || []).map(l => {
    const e = (typeof _cstEmpaques !== 'undefined' ? _cstEmpaques : []).find(x => x.id === l.empaque_id);
    return { nombre: 'Empaque: ' + (e ? e.nombre : 'empaque'), exacto: l.cantidad * cstPrecioVigente(l.empaque_id) };
  });
  const empR = Math.round(f.emp || 0);
  lineasEmp.forEach(x => { x.v = Math.round(x.exacto); });
  const difE = empR - lineasEmp.reduce((a, x) => a + x.v, 0);
  if (lineasEmp.length && difE !== 0) lineasEmp[0].v += difE;

  const matR = base.matR, mat = matR + empR;
  const modR = Math.round(f.mod);
  const variR = Math.round(f.vari), fijaR = Math.round(f.fija), gastosR = Math.round(f.capa2);
  const ggR = variR + fijaR + gastosR;
  const costo = mat + modR + ggR;

  const m = s.margen.v / 100;
  if (m >= 1) return { error: 'El margen debe ser menor de 100 %.' };
  const neto   = Math.round(costo / (1 - m));
  const ivaR   = Math.round(neto * s.iva.v / 100);
  const final  = neto + ivaR;
  const paso   = final < 200 ? 5 : final < 1000 ? 25 : 50;
  const carta  = Math.ceil(final / paso) * paso;
  const netoCarta   = carta / (1 + s.iva.v / 100);
  const margenCarta = netoCarta > 0 ? (netoCarta - costo) / netoCarta * 100 : 0;
  const sinEmpaque = !lineasEmp.length;

  return { c: base.c, peso: base.peso, ings: base.ings, matR, lineasEmp, empR, mat, modR, variR, fijaR, gastosR, ggR, costo, neto, ivaR, final, carta, paso, margenCarta,
           merma: base.merma, sinEmpaque, avisos: f.avisos || [] };
}

// ── "Lectura del analista": observaciones por reglas ───────────
function _pvsLectura(r, item, s, d, perTxt) {
  const out = [];
  const pct = (a, b) => b > 0 ? Math.round(a / b * 100) : 0;

  const top = d.ings.find(x => x.nombre !== 'Otros ingredientes');
  if (top && d.matR > 0) {
    const share = pct(top.v, d.matR);
    // +10 % en ese ingrediente: la mano de obra y los otros costos estándar no dependen del precio de materiales
    const dCosto  = top.exacto * 0.10;
    const dPrecio = dCosto / (1 - s.margen.v / 100) * (1 + s.iva.v / 100);
    out.push(`<b>${pmEsc(top.nombre)}</b> es el ingrediente que más pesa: ${share}% del costo de ingredientes. Si su precio sube 10%, el precio final sube cerca de ${pmMoney(Math.round(dPrecio))} por unidad (la mano de obra y los otros costos estándar no cambian con el precio de los ingredientes).`);
  }

  const base = d.costo || 1;
  out.push(`De cada ${pmMoney(100)} de costo, ${pmMoney(pct(d.mat, base))} son materiales (con empaque), ${pmMoney(pct(d.modR, base))} mano de obra y ${pmMoney(pct(d.ggR, base))} otros costos.`);

  if (item.precio > 0) {
    const netoAct   = item.precio / (1 + s.iva.v / 100);
    const margenAct = (netoAct - d.costo) / netoAct * 100;
    const dif = item.precio - d.carta;
    if (margenAct >= s.margen.v - 0.05) {
      out.push(`Con el precio actual de ${pmMoney(item.precio)} el margen real es ${margenAct.toFixed(1)}%, igual o por encima del objetivo de ${s.margen.v}%.${dif > 0 ? ' Hay espacio para bajar el precio sin salir del objetivo.' : ''}`);
    } else {
      out.push(`Con el precio actual de ${pmMoney(item.precio)} el margen real es ${margenAct.toFixed(1)}%, por debajo del objetivo de ${s.margen.v}%. Para llegar al objetivo faltan ${pmMoney(d.carta - item.precio)} por unidad.`);
    }
    out.push(`<span style="color:#666">Se asume que el precio actual ya incluye impuesto.</span>`);
  }

  out.push(`Mano de obra y otros costos son <b>costo estándar vigente</b>${perTxt ? ' del período ' + pmEsc(perTxt) : ''}: minutos de la ruta × tarifa por hora, CIF a capacidad normal y gastos del período por kg. No son un porcentaje de los ingredientes.`);
  if (d.sinEmpaque) out.push('Este producto no tiene empaque asignado en Costos: el costo de materiales no incluye empaque.');
  const est = ['margen', 'iva'].filter(k => s[k].origen === 'estimado');
  if (est.length) {
    const nom = { margen: 'margen', iva: 'impuesto' };
    out.push(`Estimado con referencia de ${s.claseLabel.toLowerCase()} (no hay dato propio): ${est.map(k => nom[k]).join(', ')}.`);
  }
  if (d.merma > 0) out.push(`Los ingredientes incluyen ${d.merma}% de merma de la receta.`);
  return out;
}

// ── Alertas del producto: rojo / amarillo / verde (mismas reglas que «Precio de venta») ──
function _pvsAlertas(item, s, d) {
  const rojo = [], amarillo = [];
  if (item.precio > 0) {
    const netoAct = item.precio / (1 + s.iva.v / 100);
    const margenAct = netoAct > 0 ? (netoAct - d.costo) / netoAct * 100 : -Infinity;
    if (netoAct < d.costo) {
      rojo.push(`El precio actual de ${pmMoney(item.precio)} (${pmMoney(Math.round(netoAct))} sin IVA) está por debajo del costo de ${pmMoney(d.costo)}: cada unidad vendida pierde ${pmMoney(Math.round(d.costo - netoAct))}.`);
    } else if (margenAct < PV_MARGEN_MIN) {
      amarillo.push(`El margen real con el precio actual es ${margenAct.toFixed(1)} %, menor de ${PV_MARGEN_MIN} %.`);
    }
  } else {
    amarillo.push('Falta el precio de lista: no se puede comparar el precio actual con el costo (se indica en Maestros).');
  }
  if (!(item.peso > 0)) amarillo.push('Falta el peso del producto: los materiales se calcularon con el rendimiento de la receta (se indica en Maestros).');
  if (d.sinEmpaque) amarillo.push('Falta asignar el empaque del producto (Costos → Empaques): el costo no incluye empaque.');
  return { rojo, amarillo };
}

function _pvsAlertasHTML(item, s, d) {
  const a = _pvsAlertas(item, s, d);
  const nivel = a.rojo.length ? 'rojo' : a.amarillo.length ? 'amarillo' : 'verde';
  const estilo = { rojo: ['#fde8e8', '#b42318', '🔴'], amarillo: ['#fff4d6', '#8a5a00', '🟡'], verde: ['#e4f4e8', '#1e5a1a', '🟢'] }[nivel];
  const titulo = { rojo: 'ALERTA', amarillo: 'REVISAR', verde: 'TODO EN ORDEN' }[nivel];
  const lineas = nivel === 'verde'
    ? ['No hay nada que corregir: el precio actual cubre el costo estándar con margen suficiente.']
    : a.rojo.concat(a.amarillo);
  return `<div class="pv-alertas" style="background:${estilo[0]};border:1.5px solid ${estilo[1]};color:#161616;padding:8px 14px;margin-top:14px">
    <h3 style="margin:0 0 4px;font-size:14px;color:${estilo[1]}">${estilo[2]} ${titulo}</h3>
    <ul style="margin:0;padding-left:18px;font-size:12px;line-height:1.45">${lineas.map(t => `<li>${pmEsc(t)}</li>`).join('')}</ul>
  </div>`;
}

// ── Hoja (misma para pantalla e impresión) ─────────────────────
function _pvsEtiqueta(o) {
  if (o === 'estandar') return '<span class="pv-tag pv-estandar">estándar</span>';
  return _pvEtiqueta(o);
}

function _pvsHojaHTML(item, r, s, d, perTxt, conLectura) {
  const hoy = new Date().toLocaleDateString('es-CR', { day: '2-digit', month: 'long', year: 'numeric' });
  const filaIng = d.ings.map(x => `<tr><td>${pmEsc(x.nombre)}</td><td class="n">${pmMoney(x.v)}</td></tr>`).join('');
  const filaEmp = d.lineasEmp.map(x => `<tr><td>${pmEsc(x.nombre)}</td><td class="n">${pmMoney(x.v)}</td></tr>`).join('');
  const alertas = conLectura ? _pvsAlertasHTML(item, s, d) : '';
  const lectura = conLectura
    ? `<div class="pv-lectura"><h3>LECTURA DEL ANALISTA</h3><ul>${_pvsLectura(r, item, s, d, perTxt).map(t => `<li>${t}</li>`).join('')}</ul></div>`
    : '';
  const pesoTxt = item.peso ? `${Math.round(d.peso)} g` : `${Math.round(d.peso)} g (rendimiento de receta)`;
  return `
  <div class="pv-hoja">
    <h1>CÓMO CALCULAR<br>EL PRECIO DE VENTA A STD</h1>
    <div class="pv-sub">${pmEsc(item.nombre)} · ${pesoTxt} · receta ${pmEsc(r.code || '')}${perTxt ? ' · costo estándar ' + pmEsc(perTxt) : ''}</div>
    <div class="pv-grid">
      <div class="pv-col">
        <h3>1. ¿QUÉ NECESITAS?</h3>
        <p>Antes de poner precio, calcula cuánto cuesta producir una unidad, a costo estándar vigente.</p>
        <ul class="pv-mini"><li>Ingredientes y empaque</li><li>Mano de obra</li><li>Otros costos</li></ul>
        <hr>
        <h3>2. INGREDIENTES Y EMPAQUE</h3>
        <p>Costo de cada ingrediente y del empaque en una unidad${d.merma > 0 ? ` (ingredientes con ${d.merma}% de merma)` : ''}.</p>
        <table class="pv-t"><thead><tr><th>Concepto</th><th>Costo</th></tr></thead><tbody>${filaIng}
          <tr class="tot"><td>Total ingredientes</td><td class="n">${pmMoney(d.matR)}</td></tr>
          ${filaEmp || '<tr><td>Empaque (sin empaque asignado)</td><td class="n">' + pmMoney(0) + '</td></tr>'}
          <tr class="tot"><td>Total materiales con empaque</td><td class="n">${pmMoney(d.mat)}</td></tr></tbody></table>
        <hr>
        <h3>3. MANO DE OBRA</h3>
        <p>Tiempo de la ruta de elaboración × tarifa por hora del período ${_pvsEtiqueta('estandar')}</p>
        <p class="b">Mano de obra: ${pmMoney(d.modR)}</p>
        <hr>
        <h3>4. OTROS COSTOS</h3>
        <p>Gastos de fábrica a capacidad normal y gastos del período (venta, mercadeo y administración) ${_pvsEtiqueta('estandar')}</p>
        <table class="pv-t"><thead><tr><th>Concepto</th><th>Costo</th></tr></thead><tbody>
          <tr><td>Gasto de fábrica variable</td><td class="n">${pmMoney(d.variR)}</td></tr>
          <tr><td>Gasto de fábrica fijo</td><td class="n">${pmMoney(d.fijaR)}</td></tr>
          <tr><td>Gastos del período</td><td class="n">${pmMoney(d.gastosR)}</td></tr></tbody></table>
        <p class="b">Otros costos: ${pmMoney(d.ggR)}</p>
      </div>
      <div class="pv-col">
        <h3>5. COSTO REAL</h3>
        <p>Suma ingredientes con empaque, mano de obra y otros costos.</p>
        <table class="pv-t"><thead><tr><th>Concepto</th><th>Costo</th></tr></thead><tbody>
          <tr><td>Ingredientes y empaque</td><td class="n">${pmMoney(d.mat)}</td></tr>
          <tr><td>Mano de obra</td><td class="n">${pmMoney(d.modR)}</td></tr>
          <tr><td>Otros costos</td><td class="n">${pmMoney(d.ggR)}</td></tr>
          <tr class="tot"><td>Costo total de producción</td><td class="n">${pmMoney(d.costo)}</td></tr></tbody></table>
        <hr>
        <h3>6. MARGEN DE BENEFICIO</h3>
        <p>Margen objetivo: ${s.margen.v}% ${_pvsEtiqueta(s.margen.origen)}<br>El costo representa el ${(100 - s.margen.v)}% del precio de venta antes de impuestos.</p>
        <p class="f">Precio antes de impuestos = Costo total ÷ ${((100 - s.margen.v) / 100).toFixed(2)}<br>${pmMoney(d.costo)} ÷ ${((100 - s.margen.v) / 100).toFixed(2)} = ${pmMoney(d.neto)}</p>
        <p class="b">Precio antes de impuestos: ${pmMoney(d.neto)}</p>
        <hr>
        <h3>7. IMPUESTOS</h3>
        <p class="f">IVA ${s.iva.v}% ${_pvsEtiqueta(s.iva.origen)}<br>${pmMoney(d.neto)} × ${s.iva.v}% = ${pmMoney(d.ivaR)}<br>${pmMoney(d.neto)} + ${pmMoney(d.ivaR)} = ${pmMoney(d.final)}</p>
        <hr>
        <h3>8. PRECIO FINAL</h3>
        <p>Precio calculado: ${pmMoney(d.final)}</p>
        <p class="b">Precio recomendado en carta: ${pmMoney(d.carta)}</p>
        <p class="f">Redondeado a ₡${d.paso} · margen efectivo ${d.margenCarta.toFixed(1)}%${item.precio > 0 ? `<br>Precio actual de lista: ${pmMoney(item.precio)}` : ''}</p>
      </div>
    </div>
    ${alertas}
    ${lectura}
    <div class="pv-pie">Victor's Bakery &amp; Sweets · PanMaestro · ${hoy}</div>
  </div>`;
}

function _pvsPerTxt() { const p = _cstPerActual(); return p ? _cstPerTxt(p) : ''; }

function _pvsCtx(key) {
  const item = _pvsItems().find(i => i.key === key);
  if (!item || !item.recCode) return null;
  const r = _pvRecPorCodigo(item.recCode);
  const f = _pvsFila(item);
  if (!r || !f) return null;
  const s = _pvsSupuestos(r, item, f);
  const d = _pvsCalcular(r, item, s, f);
  return { item, r, f, s, d };
}

// ── Pantalla del reporte (se llama desde repRender) ────────────
async function pvsReporteHTML() {
  _pvAsegurarEstilo();
  if (!document.getElementById('pvs-style')) {
    const st = document.createElement('style'); st.id = 'pvs-style';
    st.textContent = '.pv-estandar{background:#e2d4f3;color:#4a2a7a}';
    document.head.appendChild(st);
  }
  if (pmDB.disponible() && !_sbRecCache) { await _sbCosteoCargar(); }
  const ok = await _pvsCargar();
  if (!ok) return '<div class="card">No se pudo cargar el costo estándar (revisa la conexión y los maestros de Costos).</div>';
  _pvsRecalcular();
  const items = _pvsItems();
  if (!_pvsSel || !items.find(i => i.key === _pvsSel)) {
    const primero = items.find(i => i.recCode && _pvRecPorCodigo(i.recCode) && _pvsFila(i)) || items.find(i => i.recCode && _pvRecPorCodigo(i.recCode));
    _pvsSel = primero ? primero.key : '';
  }
  setTimeout(pvsActualizar, 0);
  return `
  <div class="card no-print" style="margin-bottom:12px">
    <div class="row">
      <div class="col"><label>Producto</label>
        ${pmPickPanes({ id: 'pvs-sel', items, value: _pvsSel, cb: pvsElegir, recOk: i => i.recCode && _pvRecPorCodigo(i.recCode) })}
      </div>
      <div class="col" style="display:flex;gap:8px;align-items:flex-end;flex-wrap:wrap">
        <button class="btn btn-gold btn-sm" onclick="pvsImprimir()">🖨 Imprimir</button>
        <button class="btn btn-out btn-sm" onclick="pvsImprimirTodos()">🖨 Todos los productos</button>
      </div>
    </div>
    <div id="pvs-supuestos" style="margin-top:10px"></div>
  </div>
  <div id="pvs-hoja-out"></div>`;
}

function pvsElegir(key) { _pvsSel = key; pvsActualizar(); }

async function pvsElegirPer(id) {
  _cstPerSel = id || '';
  try { localStorage.setItem(CST_PER_LS, _cstPerSel); } catch (e) { /* ok */ }
  await cstTasCargar();
  _pvsRecalcular();
  pvsActualizar();
}

function pvsEditar(campo, valor) {
  _pvsOv[_pvsSel] = _pvsOv[_pvsSel] || {};
  if (valor === '') delete _pvsOv[_pvsSel][campo]; else _pvsOv[_pvsSel][campo] = valor;
  _pvsPintarHoja();   // solo la hoja: no se tocan los inputs para no perder el foco
}

function pvsRestablecer() { delete _pvsOv[_pvsSel]; pvsActualizar(); }

function _pvsPintarHoja() {
  const out = document.getElementById('pvs-hoja-out');
  if (!out) return;
  const ctx = _pvsCtx(_pvsSel);
  if (!ctx) { out.innerHTML = '<div class="card">Este producto no tiene receta ligada o no está en el maestro de productos de Costos, o no hay un período de costos elegido (Maestros → Tipos de pan/galleta; Costos → Etapas y rutas).</div>'; return; }
  if (ctx.d.error) {
    out.innerHTML = `<div class="card">${pmEsc(ctx.d.error)}${ctx.d.detalle ? '<ul style="margin:6px 0 0;padding-left:18px;font-size:12px">' + ctx.d.detalle.map(t => `<li>${pmEsc(t)}</li>`).join('') + '</ul>' : ''}</div>`;
    return;
  }
  out.innerHTML = _pvsHojaHTML(ctx.item, ctx.r, ctx.s, ctx.d, _pvsPerTxt(), true);
}

function pvsActualizar() {
  const box = document.getElementById('pvs-supuestos');
  if (!box) return;
  const ctx = _pvsCtx(_pvsSel);
  const campoPer = `
    <div class="col"><label>Período del costo estándar</label><select id="pvs-periodo" onchange="pvsElegirPer(this.value)"></select></div>`;
  if (!ctx) { box.innerHTML = `<div class="row">${campoPer}</div>`; cstPerLlenarSelectId('pvs-periodo', '— Sin períodos —'); _pvsPintarHoja(); return; }
  const { s, d } = ctx;
  const campo = (k, lab, suf) => `
    <div class="col sm"><label>${lab} ${_pvsEtiqueta(s[k].origen)}</label>
      <input type="number" step="1" min="0" value="${s[k].v}" oninput="pvsEditar('${k}', this.value)" style="text-align:right"> <span style="font-size:11px;color:var(--cream2)">${suf}</span></div>`;
  // Mano de obra y otros costos: valor estándar del período (₡ por unidad), solo lectura
  const fijo = (lab, v, suf) => `
    <div class="col sm"><label>${lab} ${_pvsEtiqueta('estandar')}</label>
      <input type="number" value="${v === null || v === undefined ? '' : v}" disabled style="text-align:right"> <span style="font-size:11px;color:var(--cream2)">${suf}</span></div>`;
  box.innerHTML = `
    <div style="font-size:11px;color:var(--cream2);margin-bottom:6px">Supuestos (${pmEsc(s.claseLabel)}). La mano de obra y los otros costos salen del costo estándar vigente del período; el margen y el IVA se pueden cambiar aquí y la hoja se recalcula.</div>
    <div class="row">
      ${campoPer}
      ${fijo('Mano de obra', d && !d.error ? d.modR : null, '₡ por unidad')}
      ${fijo('Otros costos', d && !d.error ? d.ggR : null, '₡ por unidad')}
      ${campo('margen', 'Margen', '%')}
      ${campo('iva', 'IVA', '%')}
      <div class="col sm" style="display:flex;align-items:flex-end"><button class="btn btn-out btn-sm" onclick="pvsRestablecer()">↺ Restablecer</button></div>
    </div>`;
  cstPerLlenarSelectId('pvs-periodo', '— Sin períodos —');
  _pvsPintarHoja();
}

// ── Impresión ──────────────────────────────────────────────────
function pvsImprimir() {
  const ctx = _pvsCtx(_pvsSel);
  if (!ctx || ctx.d.error) { pmToast('Selecciona un producto con costo estándar calculable', 'err'); return; }
  _pvVentana(_pvsHojaHTML(ctx.item, ctx.r, ctx.s, ctx.d, _pvsPerTxt(), true), 'Precio de venta a STD — ' + ctx.item.nombre);
}

function pvsImprimirTodos() {
  const hojas = [];
  let omitidos = 0;
  _pvsItems().forEach(i => {
    const ctx = _pvsCtx(i.key);
    if (!ctx || ctx.d.error) { omitidos++; return; }
    hojas.push(_pvsHojaHTML(ctx.item, ctx.r, ctx.s, ctx.d, _pvsPerTxt(), true));
  });
  if (!hojas.length) { pmToast('No hay productos con costo estándar calculable', 'err'); return; }
  _pvVentana(hojas.join(''), 'Precio de venta a STD — todos los productos');
  if (omitidos) pmToast(`${hojas.length} hojas generadas; ${omitidos} producto(s) sin receta, ruta o costo estándar quedaron fuera`);
}
