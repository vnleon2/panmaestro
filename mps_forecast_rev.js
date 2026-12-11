// mps_forecast_rev.js — MPS · Rolling forecast: revisiones numeradas con cercas de tiempo (prefijo mfr)
//
// REGLAS (Victor, 11 dic 2026; sql_mps_forecast_revisiones.sql):
//   · Mercadeo revisa el forecast cada mes. El mes en curso es el «0»: los 2 primeros meses (en curso y siguiente) están
//     CONGELADOS; el 3.º puede cambiar hasta ±30 %, el 4.º hasta ±80 % y del 5.º en adelante es LIBRE.
//   · El % se mide por pan y por mes contra lo vigente (la fila del forecast o, si no hay, el budget).
//   · Los cambios se arman en un BORRADOR sobre la matriz y se emiten como una revisión numerada (RF-0001…). La base vuelve a
//     validar las cercas y es la única que escribe mps_forecast. La revisión se puede editar en su nota y anular (sin borrar;
//     solo la última vigente). Cambiar cantidades = emitir otra revisión.
//   · La lista de revisiones se filtra por fechas y se ordena por categoría de mercadeo y por código/nombre (como todo reporte).

let _mfrPol = null;       // mps_forecast_politica (meses_congelados, tramos)
let _mfrRevs = [];        // mps_forecast_rev
let _mfrCuentas = {};     // rev_id → número de celdas cambiadas
let _mfrBorr = {};        // borrador: 'producto_id|AAAA-MM' → unidades
let _mfrFalta = false;    // faltan las tablas (no se corrió el SQL)
let _mfrFil = { desde: '', hasta: '', q: '' };
let _mfrDet = null;       // { rev, lineas } de la revisión abierta
let _mfrExc = '';         // motivo de la EXCEPCIÓN EJECUTIVA activa (descongela solo el mes siguiente al actual); '' = sin excepción

const _MFR_POL_DEF = { meses_congelados: 2, tramos: [{ offset: 2, pct: 30 }, { offset: 3, pct: 80 }] };

function _mfrP() { return _mfrPol || _MFR_POL_DEF; }
function _mfrR2(n) { return Math.round(n * 100) / 100; }
function _mfrFecha(s) { const t = String(s || '').slice(0, 10).split('-'); return t.length === 3 ? t[2] + '/' + t[1] + '/' + t[0] : ''; }
function _mfrOffset(ym) {
  const a = _mpfHoy().split('-'), b = String(ym).split('-');
  return (Number(b[0]) - Number(a[0])) * 12 + (Number(b[1]) - Number(a[1]));
}

// Regla de un mes: { tipo: 'pasado' | 'congelado' | 'tramo' | 'libre', pct }
function mfrRegla(ym) {
  const off = _mfrOffset(ym), pol = _mfrP();
  if (off < 0) return { tipo: 'pasado' };
  // Excepción ejecutiva: solo el mes siguiente al actual, con motivo, sin tope de %
  if (_mfrExc && off === 1 && off < Number(pol.meses_congelados)) return { tipo: 'excepcion' };
  if (off < Number(pol.meses_congelados)) return { tipo: 'congelado' };
  const trs = (pol.tramos || []).map(t => ({ offset: Number(t.offset), pct: Number(t.pct) })).sort((a, b) => b.offset - a.offset);
  const maxOff = trs.length ? trs[0].offset : -1;
  const t = trs.find(x => x.offset <= off);
  if (off <= maxOff && t) return { tipo: 'tramo', pct: t.pct };
  return { tipo: 'libre' };
}
function mfrEtiqueta(ym) {
  const r = mfrRegla(ym);
  return r.tipo === 'pasado' ? 'real' : r.tipo === 'excepcion' ? '🔓 excepción' : r.tipo === 'congelado' ? '🔒 congelado' : r.tipo === 'tramo' ? '±' + r.pct + ' %' : 'libre';
}

// Lo vigente de una celda (sin el borrador): fila del forecast o budget
function mfrBase(pid, ym) { const f = _mpfFila(pid, ym); return f ? Number(f.unidades) : _cstBudUn(pid, ym); }
function mfrBorr(pid, ym) { return _mfrBorr[pid + '|' + ym]; }
// Unidades con el borrador incluido (solo para los totales de esta pantalla)
function mpfUnidadesBorr(pid, ym) {
  if (ym >= _mpfHoy()) { const d = mfrBorr(pid, ym); if (d !== undefined) return d; }
  return mpfUnidades(pid, ym);
}
// Rango permitido de una celda: { min, max } o null si es libre / no se puede
function mfrRango(pid, ym) {
  const r = mfrRegla(ym);
  if (r.tipo !== 'tramo') return null;
  const base = mfrBase(pid, ym), lim = _mfrR2(base * r.pct / 100);
  return { min: Math.max(0, _mfrR2(base - lim)), max: _mfrR2(base + lim), lim, pct: r.pct };
}
// Mensaje de error de un cambio, o null si cumple las cercas
function mfrCheck(pid, ym, nuevo) {
  const base = mfrBase(pid, ym);
  if (Math.abs(nuevo - base) < 0.005) return null;
  const r = mfrRegla(ym);
  if (r.tipo === 'pasado') return 'Ese mes ya pasó';
  if (r.tipo === 'excepcion') return null;
  if (r.tipo === 'congelado') return 'Mes congelado: no se toca';
  if (r.tipo === 'tramo') {
    const g = mfrRango(pid, ym);
    if (base === 0) return 'Sin unidades vigentes: dentro de las cercas no se agregan panes';
    if (nuevo < g.min - 0.005 || nuevo > g.max + 0.005) return `Fuera de la cerca: máximo ±${r.pct} % (de ${_cstNum(g.min, 0)} a ${_cstNum(g.max, 0)})`;
  }
  return null;
}

// ── Carga ───────────────────────────────────────────────────
async function mfrCargar() {
  _mfrFalta = false;
  try {
    const [pol, revs, lin] = await Promise.all([
      pmDB.get('mps_forecast_politica'),
      pmDB.get('mps_forecast_rev', {}, '*&order=numero.desc&limit=2000'),
      pmDB.get('mps_forecast_rev_lin', {}, 'rev_id&limit=50000')
    ]);
    _mfrPol = (pol && pol[0]) ? { meses_congelados: Number(pol[0].meses_congelados), tramos: pol[0].tramos || [] } : null;
    _mfrRevs = revs || [];
    _mfrCuentas = {};
    (lin || []).forEach(x => { _mfrCuentas[x.rev_id] = (_mfrCuentas[x.rev_id] || 0) + 1; });
  } catch (e) {
    _mfrRevs = []; _mfrCuentas = {}; _mfrPol = null;
    if (/PGRST205|Could not find the table|42P01|404/.test(e.message)) _mfrFalta = true;
    else console.warn('[mfrCargar]', e.message);
  }
}

// ── Celda de la matriz ──────────────────────────────────────
function _mfrEstiloCelda(pid, ym) {
  const d = mfrBorr(pid, ym);
  if (d === undefined) return { cls: '', tip: '' };
  const err = mfrCheck(pid, ym, d);
  return err ? { cls: 'err', tip: err } : { cls: 'borr', tip: 'Cambio en el borrador' };
}
function _mfrCssInput(cls, extra) {
  const bg = cls === 'err' ? '#FEE2E2' : cls === 'borr' ? '#FEF3C7' : '';
  const bd = cls === 'err' ? 'border:1px solid var(--red)' : '';
  return `width:62px;text-align:right;${bg ? 'background:' + bg + ';' : ''}${bd};${extra || ''}`;
}
function mfrCelda(p, ym, CEL) {
  const base = mfrBase(p.id, ym), bud = _cstBudUn(p.id, ym), r = mfrRegla(ym);
  if (!_mpfEdit) {   // lectura (MPS en Producción): solo el número vigente
    const corr0 = !!_mpfFila(p.id, ym);
    return `<td style="${CEL};text-align:right;font-family:'DM Mono',monospace;${corr0 ? 'font-weight:700' : ''}" title="Vigente: ${_cstNum(base, 0)} · Budget: ${_cstNum(bud, 0)}">${base > 0 ? _cstNum(base, 0) : '—'}</td>`;
  }
  const cerr = cstBudMesCerrado(ym);
  const d = mfrBorr(p.id, ym);
  const val = d !== undefined ? d : base;
  const sh = val > 0 ? String(val) : '';
  const corr = !!_mpfFila(p.id, ym);
  let tip = `Vigente: ${_cstNum(base, 0)} · Budget: ${_cstNum(bud, 0)}` + (ym === _mpfHoy() ? ` · Real a hoy: ${_cstNum(_mpfReal_(p.id, ym), 0)}` : '');
  if (cerr || r.tipo === 'congelado') {
    tip += cerr ? ' · Mes cerrado' : ' · Congelado';
    const stc = d !== undefined ? _mfrEstiloCelda(p.id, ym) : { cls: '', tip: '' };   // cambio del borrador en mes congelado → rojo
    if (stc.tip) tip += ' · ' + stc.tip;
    return `<td style="${CEL};background:#F1F5F9" title="${tip}"><input type="number" value="${sh}" disabled style="${_mfrCssInput(stc.cls, 'opacity:' + (stc.cls ? '1' : '.6') + ';cursor:not-allowed;' + (corr || stc.cls ? 'font-weight:700' : ''))}"></td>`;
  }
  const g = mfrRango(p.id, ym);
  if (r.tipo === 'excepcion') tip += ' · 🔓 Excepción ejecutiva: sin tope de %';
  if (g) tip += ` · Permitido: ${_cstNum(g.min, 0)} a ${_cstNum(g.max, 0)} (±${g.pct} %)`;
  const st = _mfrEstiloCelda(p.id, ym);
  if (st.tip) tip += ' · ' + st.tip;
  return `<td style="${CEL}" title="${tip}"><input id="mfr-${p.id}-${ym}" type="number" min="0" step="1" value="${sh}" placeholder="${bud > 0 ? bud : '—'}" onchange="mfrSet('${p.id}','${ym}',this.value)" onfocus="this.select()" style="${_mfrCssInput(st.cls, corr ? 'font-weight:700' : '')}"></td>`;
}
function mfrSet(pid, ym, valor) {
  const txt = String(valor).trim(), k = pid + '|' + ym, base = mfrBase(pid, ym);
  if (txt === '') delete _mfrBorr[k];
  else {
    const n = parseFloat(txt.replace(',', '.'));
    if (isNaN(n) || n < 0) { pmToast('Ingresa una cantidad de 0 o más', 'err'); delete _mfrBorr[k]; }
    else if (Math.abs(n - base) < 0.005) delete _mfrBorr[k];
    else _mfrBorr[k] = n;
  }
  const el = document.getElementById('mfr-' + pid + '-' + ym);
  if (el) {
    const d = mfrBorr(pid, ym), st = _mfrEstiloCelda(pid, ym);
    el.value = d !== undefined ? d : (base > 0 ? base : '');
    el.style.cssText = _mfrCssInput(st.cls, '');
    el.parentNode.title = st.tip || el.parentNode.title;
  }
  mfrBarra();
  mpfTotales();
}

// ── Barra del borrador y emisión ────────────────────────────
function _mfrErrores() {
  return Object.keys(_mfrBorr).filter(k => { const i = k.indexOf('|'); return mfrCheck(k.slice(0, i), k.slice(i + 1), _mfrBorr[k]); });
}
function mfrBarra() {
  const el = document.getElementById('mfr-barra');
  if (!el) return;
  if (!_mpfEdit) { el.innerHTML = ''; return; }
  const hoy = _mpfHoy();
  const m = n => _cstBudMesTxt(_cstBudSumarMes(hoy, n));
  const pol = _mfrP();
  const trs = (pol.tramos || []).slice().sort((a, b) => a.offset - b.offset);
  const cong = Number(pol.meses_congelados);
  const partes = [];
  if (cong > 0) partes.push('🔒 ' + (cong === 1 ? m(0) : m(0) + (cong > 2 ? ' a ' + m(cong - 1) : ' y ' + m(1))) + ' congelado' + (cong > 1 ? 's' : ''));
  trs.forEach(t => partes.push(`${m(Number(t.offset))} ±${t.pct} %`));
  const libre = (trs.length ? Number(trs[trs.length - 1].offset) : cong - 1) + 1;
  partes.push(`${m(libre)} en adelante libre`);
  const cercas = `<div style="font-size:12px"><b>Cercas de tiempo hoy:</b> ${partes.join(' · ')}. <span style="color:var(--cream2)">Se revisa desde ${m(cong)}; el % es por pan y por mes contra lo vigente.</span></div>`;
  if (_mfrFalta) { el.innerHTML = `<div class="card" style="border-color:#B45309"><b>Falta correr sql_mps_forecast_revisiones.sql</b> en Supabase para poder emitir revisiones.</div>`; return; }
  const n = Object.keys(_mfrBorr).length, malos = _mfrErrores().length;
  const mesExc = _cstBudMesTxt(_cstBudSumarMes(hoy, 1));
  const exc = cong >= 2
    ? (_mfrExc
      ? `<span style="font-size:12px;color:#B45309" title="${pmEsc(_mfrExc)}">🔓 <b>Excepción ejecutiva:</b> ${mesExc} abierto sin tope de %</span><button class="btn btn-out btn-sm" onclick="mfrQuitarExc()">Quitar excepción</button>`
      : `<button class="btn btn-out btn-sm" onclick="mfrExcepcion()" title="Abre solo ${mesExc} (el mes siguiente al actual) para esta revisión, con motivo obligatorio. Queda marcada en la revisión.">🔓 Excepción ejecutiva</button>`)
    : '';
  const accion = n
    ? `<span style="font-size:12px;${malos ? 'color:var(--red)' : ''}"><b>Borrador:</b> ${n} cambio${n === 1 ? '' : 's'}${malos ? ` · ${malos} fuera de las cercas (en rojo)` : ''}</span>
       <button class="btn btn-sm" ${malos ? 'disabled' : ''} onclick="mfrEmitir()">📝 Emitir revisión</button>
       <button class="btn btn-out btn-sm" onclick="mfrDescartar()">Descartar borrador</button>`
    : '<span style="font-size:12px;color:var(--cream2)">Escribe las nuevas cantidades en la matriz: se juntan en un borrador que se emite como una revisión numerada.</span>';
  el.innerHTML = `<div class="card" style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">${cercas}<span style="flex:1"></span>${exc}${accion}</div>`;
}
function mfrExcepcion() {
  const mes = _cstBudMesTxt(_cstBudSumarMes(_mpfHoy(), 1));
  const motivo = prompt('EXCEPCIÓN EJECUTIVA: se abre ' + mes + ' (el mes siguiente al actual, normalmente congelado) para los cambios de este borrador, sin tope de %.\nQueda marcada en la revisión con este motivo.\n\nMotivo (obligatorio):', '');
  if (motivo === null) return;
  if (!motivo.trim()) { pmToast('Escribe el motivo de la excepción', 'err'); return; }
  _mfrExc = motivo.trim();
  mpfRender();
}
function mfrQuitarExc() {
  const ym = _cstBudSumarMes(_mpfHoy(), 1);
  const lista = Object.keys(_mfrBorr).filter(k => k.endsWith('|' + ym));
  if (lista.length && !confirm('Se quitan también los ' + lista.length + ' cambio(s) del borrador en ' + _cstBudMesTxt(ym) + '. ¿Seguir?')) return;
  lista.forEach(k => { delete _mfrBorr[k]; });
  _mfrExc = '';
  mpfRender();
}
function mfrDescartar() {
  if ((Object.keys(_mfrBorr).length || _mfrExc) && !confirm('Se descartan todos los cambios del borrador. ¿Seguir?')) return;
  _mfrBorr = {}; _mfrExc = '';
  mpfRender();
}
async function mfrEmitir() {
  const ks = Object.keys(_mfrBorr);
  if (!ks.length) return;
  if (_mfrErrores().length) { pmToast('Hay cambios fuera de las cercas de tiempo', 'err'); return; }
  const nota = prompt('Nota de la revisión (opcional, por ejemplo el motivo):', '');
  if (nota === null) return;
  const lineas = ks.map(k => { const i = k.indexOf('|'); return { mes: k.slice(i + 1) + '-01', producto_id: k.slice(0, i), unidades: _mfrBorr[k] }; });
  try {
    const r = await pmDB.rpc('mps_forecast_revisar', { p_nota: nota.trim() || null, p_lineas: lineas, p_excepcion_motivo: _mfrExc || null });
    const res = Array.isArray(r) ? r[0] : r;
    _mfrBorr = {}; _mfrExc = '';
    pmToast(`Revisión ${res && res.numero ? res.numero : ''} emitida (${lineas.length} cambio${lineas.length === 1 ? '' : 's'}) ✓`);
    await mpfCargar();
  } catch (e) {
    pmToast('⚠️ ' + e.message, 'err', 8000);
  }
}

// ── Lista de revisiones ─────────────────────────────────────
function mfrFiltro(campo, v) { _mfrFil[campo] = v; mfrListaRender(); }
function mfrListaRender() {
  const el = document.getElementById('mfr-lista');
  if (!el) return;
  if (_mfrFalta) { el.innerHTML = ''; return; }
  const q = _mfrFil.q.trim().toLowerCase();
  const revs = _mfrRevs.filter(r => (!_mfrFil.desde || r.fecha >= _mfrFil.desde) && (!_mfrFil.hasta || r.fecha <= _mfrFil.hasta)
    && (!q || (r.numero + ' ' + (r.nota || '') + ' ' + (r.anulada_motivo || '')).toLowerCase().includes(q)));
  const ult = (_mfrRevs.find(r => !r.anulada) || {}).numero;
  const TD = 'padding:5px 8px;border-bottom:1px solid #E2E8F0;font-size:12px';
  const filas = revs.map(r => `<tr${r.anulada ? ' style="opacity:.55"' : ''}>
    <td style="${TD};font-weight:700">${pmEsc(r.numero)}</td><td style="${TD}">${_mfrFecha(r.fecha)}</td>
    <td style="${TD}">${_cstBudMesTxt(String(r.mes_base).slice(0, 7))}</td>
    <td style="${TD};text-align:right">${_mfrCuentas[r.id] || 0}</td>
    <td style="${TD}">${pmEsc(r.nota || '')}${r.excepcion ? `<br><span style="color:#B45309">🔓 EXCEPCIÓN EJECUTIVA${r.excepcion_motivo ? ': ' + pmEsc(r.excepcion_motivo) : ''}</span>` : ''}${r.anulada ? `<br><span style="color:var(--red)">ANULADA${r.anulada_motivo ? ': ' + pmEsc(r.anulada_motivo) : ''}</span>` : ''}</td>
    <td style="${TD};white-space:nowrap">
      <button class="btn btn-out btn-sm" onclick="mfrVer('${r.id}')">Ver</button>
      ${!_mpfEdit || r.anulada ? '' : `<button class="btn btn-out btn-sm" onclick="mfrEditarNota('${r.id}')">Nota</button>`}
      ${_mpfEdit && !r.anulada && r.numero === ult ? `<button class="btn btn-out btn-sm" onclick="mfrAnular('${r.id}')">Anular</button>` : ''}
    </td></tr>`).join('');
  el.innerHTML = `<div class="card" style="margin-top:10px">
    <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:8px">
      <div class="ctitle" style="margin:0">Revisiones del forecast</div><span style="flex:1"></span>
      <label style="font-size:12px">Desde <input type="date" value="${_mfrFil.desde}" onchange="mfrFiltro('desde',this.value)"></label>
      <label style="font-size:12px">Hasta <input type="date" value="${_mfrFil.hasta}" onchange="mfrFiltro('hasta',this.value)"></label>
      <input type="text" placeholder="Buscar número o nota" value="${pmEsc(_mfrFil.q)}" onchange="mfrFiltro('q',this.value)" style="width:170px">
    </div>
    ${revs.length ? `<table style="border-collapse:collapse;width:100%"><thead><tr style="${_MPF_HEAD}">
      <th style="${TD};text-align:left">Número</th><th style="${TD};text-align:left">Fecha</th><th style="${TD};text-align:left">Revisión de</th>
      <th style="${TD};text-align:right">Cambios</th><th style="${TD};text-align:left">Nota</th><th style="${TD}"></th></tr></thead><tbody>${filas}</tbody></table>`
      : '<div style="font-size:12px;color:var(--cream2)">Todavía no hay revisiones' + (_mfrRevs.length ? ' en ese rango de fechas.' : '. El forecast de 2027 se igualó al budget el 11/12/2026 y de ahí se revisa solo con revisiones numeradas.') + '</div>'}
    <div id="mfr-detalle"></div></div>`;
  if (_mfrDet) mfrDetalleRender();
}
async function mfrVer(id) {
  const rev = _mfrRevs.find(r => r.id === id);
  if (!rev) return;
  try {
    const lineas = await pmDB.get('mps_forecast_rev_lin', { rev_id: id }, '*&limit=5000');
    _mfrDet = { rev, lineas: (lineas || []).map(x => Object.assign({}, x, { mes: String(x.mes).slice(0, 7), antes: Number(x.antes), despues: Number(x.despues) })) };
    mfrDetalleRender();
  } catch (e) { pmToast('⚠️ ' + e.message, 'err'); }
}
function mfrCerrarDetalle() { _mfrDet = null; const el = document.getElementById('mfr-detalle'); if (el) el.innerHTML = ''; }
function mfrDetalleRender() {
  const el = document.getElementById('mfr-detalle');
  if (!el || !_mfrDet) return;
  const { rev, lineas } = _mfrDet;
  const ids = new Set(lineas.map(l => l.producto_id));
  const grupos = _cstBudGrupos(_cstRutProd.filter(p => ids.has(p.id)));   // categoría de mercadeo primero; código/nombre según el selector
  const TD = 'padding:4px 8px;border-bottom:1px solid #E2E8F0;font-size:12px';
  const num = v => _cstNum(v, 0);
  const cuerpo = grupos.map(g => `<tr style="background:#F1F5F9"><td colspan="6" style="${TD};font-weight:600">${pmEsc(g.nombre)}</td></tr>` +
    g.prods.map(p => lineas.filter(l => l.producto_id === p.id).sort((a, b) => a.mes.localeCompare(b.mes)).map(l => {
      const dif = l.despues - l.antes, pct = l.antes > 0 ? dif / l.antes * 100 : null;
      return `<tr><td style="${TD}">${pmEsc(p.nombre)}</td><td style="${TD}">${_cstBudMesTxt(l.mes)}</td><td style="${TD};text-align:right">${num(l.antes)}</td><td style="${TD};text-align:right">${num(l.despues)}</td>
        <td style="${TD};text-align:right">${dif > 0 ? '+' : ''}${num(dif)}</td><td style="${TD};text-align:right">${pct === null ? 'nuevo' : (pct > 0 ? '+' : '') + _cstNum(pct, 1) + ' %'}</td></tr>`;
    }).join('')).join('')).join('');
  const sum = lineas.reduce((a, l) => a + l.despues - l.antes, 0);
  el.innerHTML = `<div style="margin-top:12px;border-top:2px solid var(--bdr,#CBD5E1);padding-top:8px">
    <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap"><b>${pmEsc(rev.numero)}</b><span style="font-size:12px">${_mfrFecha(rev.fecha)} · ${lineas.length} cambios · ${sum > 0 ? '+' : ''}${num(sum)} unidades en total${rev.anulada ? ' · <span style="color:var(--red)">ANULADA</span>' : ''}</span>
      <span style="flex:1"></span>${pmOrdenSelHTML('matriz', 'nombre', 'mfrOrden')}<button class="btn btn-out btn-sm" onclick="mfrCerrarDetalle()">Cerrar</button></div>
    ${rev.nota ? `<div style="font-size:12px;margin:4px 0">${pmEsc(rev.nota)}</div>` : ''}
    ${rev.excepcion ? `<div style="font-size:12px;margin:4px 0;color:#B45309">🔓 Excepción ejecutiva${rev.excepcion_motivo ? ': ' + pmEsc(rev.excepcion_motivo) : ''}</div>` : ''}
    <table style="border-collapse:collapse;width:100%;margin-top:6px"><thead><tr style="${_MPF_HEAD}"><th style="${TD};text-align:left">Pan</th><th style="${TD};text-align:left">Mes</th>
      <th style="${TD};text-align:right">Antes</th><th style="${TD};text-align:right">Después</th><th style="${TD};text-align:right">Diferencia</th><th style="${TD};text-align:right">%</th></tr></thead><tbody>${cuerpo}</tbody></table></div>`;
}
function mfrOrden(v) { pmOrdenSet('matriz', v); mfrDetalleRender(); }

async function mfrEditarNota(id) {
  const r = _mfrRevs.find(x => x.id === id);
  if (!r || r.anulada) return;
  const nota = prompt('Nota de ' + r.numero + ':', r.nota || '');
  if (nota === null) return;
  try { await pmDB.update('mps_forecast_rev', id, { nota: nota.trim() || null }); r.nota = nota.trim() || null; mfrListaRender(); }
  catch (e) { pmToast('⚠️ ' + e.message, 'err'); }
}
async function mfrAnular(id) {
  const r = _mfrRevs.find(x => x.id === id);
  if (!r || r.anulada) return;
  const motivo = prompt('Motivo para anular ' + r.numero + ' (el forecast vuelve a lo que valía antes; la revisión no se borra):', '');
  if (motivo === null) return;
  if (!motivo.trim()) { pmToast('Escribe el motivo', 'err'); return; }
  try {
    await pmDB.rpc('mps_forecast_anular_revision', { p_id: id, p_motivo: motivo.trim() });
    pmToast(r.numero + ' anulada ✓');
    _mfrDet = null;
    await mpfCargar();
  } catch (e) { pmToast('⚠️ ' + e.message, 'err', 8000); }
}
