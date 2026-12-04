// pm_filtro.js — filtro común de listas y reportes (prefijo pmf)
//
// Un solo componente para todo documento o reporte que se busca por fechas:
//   · MES   → trae TODO el mes.
//   · RANGO → «desde / hasta» afina: si hay mes, el rango se aplica DENTRO del mes;
//             si no hay mes, el rango manda solo.
//   · Cualquiera de los dos funciona solo, sin el otro.
//   · ESTADO y BÚSQUEDA son opcionales (cada módulo dice cuáles lleva).
//
// Uso:
//   const html = pmfHTML('cot', { onChange: 'cotRenderLista', estados: [['','Todas'],['vigente','Vigentes']], txt: 'Buscar cliente o N.º' });
//   ...en cada pintado de la lista:
//   const lista = filas.filter(r => pmfPasaFecha('cot', r.fecha) && pmfPasaEstado('cot', r.estado) && pmfPasaTexto('cot', r.numero, r.cliente));
//
// Depende de: pm_core.js (pmEsc). No toca G ni Supabase.

const _pmf = {};      // id → { mes, desde, hasta, estado, txt }
const _pmfCb = {};    // id → nombre de la función que repinta

function pmfEstado(id) { return _pmf[id] || (_pmf[id] = { mes: '', desde: '', hasta: '', estado: '', txt: '' }); }

function _pmfUltimoDia(mes) {
  const [y, m] = mes.split('-').map(Number);
  return mes + '-' + String(new Date(y, m, 0).getDate()).padStart(2, '0');
}

// Rango de fechas resultante {desde, hasta} (ISO yyyy-mm-dd) o null si no hay ninguno puesto.
function pmfRango(id) {
  const s = pmfEstado(id);
  const mesOk = /^\d{4}-\d{2}$/.test(s.mes);
  if (!mesOk && !s.desde && !s.hasta) return null;
  let desde = mesOk ? s.mes + '-01' : '0000-01-01';
  let hasta = mesOk ? _pmfUltimoDia(s.mes) : '9999-12-31';
  if (s.desde && s.desde > desde) desde = s.desde;      // el rango afina dentro del mes
  if (s.hasta && s.hasta < hasta) hasta = s.hasta;
  return { desde, hasta };
}

// ¿Esa fecha (ISO o con hora) entra en el filtro? Sin filtro de fechas, siempre.
function pmfPasaFecha(id, fecha) {
  const r = pmfRango(id);
  if (!r) return true;
  const f = String(fecha || '').slice(0, 10);
  if (!f) return false;
  return f >= r.desde && f <= r.hasta;
}

function pmfPasaEstado(id, estado) {
  const e = pmfEstado(id).estado;
  return !e || e === 'todas' || e === 'todos' || e === estado;
}

// Texto buscado dentro de cualquiera de los campos (sin tildes ni mayúsculas).
function _pmfNorm(t) { return String(t == null ? '' : t).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase(); }
function pmfPasaTexto(id, ...campos) {
  const q = _pmfNorm(pmfEstado(id).txt).trim();
  if (!q) return true;
  const hay = _pmfNorm(campos.join(' '));
  return q.split(/\s+/).every(w => hay.includes(w));
}

// Para consultas al servidor (PostgREST): '&campo=gte.X&campo=lte.Y' o '' si no hay filtro de fechas.
function pmfQuery(id, campo) {
  const r = pmfRango(id);
  if (!r) return '';
  return (r.desde > '0000-01-01' ? '&' + campo + '=gte.' + r.desde : '') + (r.hasta < '9999-12-31' ? '&' + campo + '=lte.' + r.hasta : '');
}

// Frase corta de lo que se está viendo, para el encabezado de un reporte.
function pmfDescripcion(id) {
  const s = pmfEstado(id), r = pmfRango(id);
  if (!r) return 'todas las fechas';
  const f = iso => iso.split('-').reverse().join('/');
  if (/^\d{4}-\d{2}$/.test(s.mes) && !s.desde && !s.hasta) return 'mes ' + s.mes.split('-').reverse().join('/');
  if (/^\d{4}-\d{2}$/.test(s.mes)) return 'mes ' + s.mes.split('-').reverse().join('/') + ', del ' + f(r.desde) + ' al ' + f(r.hasta);
  if (!s.desde) return 'hasta el ' + f(r.hasta);
  if (!s.hasta) return 'desde el ' + f(r.desde);
  return 'del ' + f(r.desde) + ' al ' + f(r.hasta);
}

function pmfSet(id, k, v) {
  pmfEstado(id)[k] = v || '';
  const aviso = document.getElementById('pmf-aviso-' + id);
  const r = pmfRango(id);
  if (aviso) aviso.textContent = r && r.desde > r.hasta ? 'El rango queda fuera del mes elegido: no hay fechas que mostrar.' : '';
  const fn = _pmfCb[id] && window[_pmfCb[id]];
  if (typeof fn === 'function') fn();
}

function pmfLimpiar(id, conservarEstado) {
  const s = pmfEstado(id);
  s.mes = ''; s.desde = ''; s.hasta = ''; s.txt = '';
  if (!conservarEstado) s.estado = '';
  ['mes', 'desde', 'hasta', 'txt', 'estado'].forEach(k => { const e = document.getElementById('pmf-' + k + '-' + id); if (e) e.value = (k === 'estado' ? s.estado : ''); });
  const aviso = document.getElementById('pmf-aviso-' + id); if (aviso) aviso.textContent = '';
  const fn = _pmfCb[id] && window[_pmfCb[id]];
  if (typeof fn === 'function') fn();
}

// Dibuja los controles. opts: { onChange:'nombreFuncion', estados:[[valor,texto]…], txt:'placeholder' | false, mes:false para ocultar el mes }
function pmfHTML(id, opts) {
  opts = opts || {};
  const s = pmfEstado(id);
  _pmfCb[id] = opts.onChange || '';
  const e = x => (typeof pmEsc === 'function' ? pmEsc(x) : String(x == null ? '' : x));
  const lbl = t => `<label style="font-size:11px;color:var(--cream2);display:block;margin-bottom:2px">${t}</label>`;
  const q = JSON.stringify(id).replace(/"/g, '&quot;');
  let h = `<div class="pmf" style="display:flex;flex-wrap:wrap;gap:8px;align-items:flex-end;margin:8px 0">`;
  if (opts.mes !== false) h += `<div>${lbl('Mes (trae todo el mes)')}<input type="month" id="pmf-mes-${e(id)}" value="${e(s.mes)}" onchange="pmfSet(${q},'mes',this.value)"></div>`;
  h += `<div>${lbl('Desde')}<input type="date" id="pmf-desde-${e(id)}" value="${e(s.desde)}" onchange="pmfSet(${q},'desde',this.value)"></div>
        <div>${lbl('Hasta')}<input type="date" id="pmf-hasta-${e(id)}" value="${e(s.hasta)}" onchange="pmfSet(${q},'hasta',this.value)"></div>`;
  if (opts.estados && opts.estados.length) {
    h += `<div>${lbl('Estado')}<select id="pmf-estado-${e(id)}" onchange="pmfSet(${q},'estado',this.value)">${opts.estados.map(([v, t]) => `<option value="${e(v)}" ${s.estado === v ? 'selected' : ''}>${e(t)}</option>`).join('')}</select></div>`;
  }
  if (opts.txt !== false && opts.txt !== undefined) h += `<div>${lbl('Buscar')}<input type="text" id="pmf-txt-${e(id)}" value="${e(s.txt)}" placeholder="${e(opts.txt)}" oninput="pmfSet(${q},'txt',this.value)"></div>`;
  h += `<button class="btn btn-out btn-sm" onclick="pmfLimpiar(${q}, ${opts.conservarEstado ? 'true' : 'false'})">Quitar filtros</button>
        <span id="pmf-aviso-${e(id)}" style="font-size:11px;color:var(--red)"></span></div>`;
  return h;
}
