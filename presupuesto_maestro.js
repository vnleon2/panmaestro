// presupuesto_maestro.js — Finanzas · Módulo de presupuesto · Presupuesto maestro (prefijo pbm)
//
// DISEÑO: pantalla de CONSULTA, sin datos propios ni tablas. Es el índice del presupuesto maestro en su orden
// natural (de las ventas a los estados financieros). Cada renglón dice de qué departamento fuente sale, si ya
// existe o está por programar, y abre la pantalla de detalle. Más adelante cada renglón mostrará su matriz de
// 12 meses y de aquí se verá cómo se alimentan entre sí. Cada dato tiene un solo dueño; aquí solo se consulta.

// estado: ok = disponible · parcial = existe en parte · pend = por programar
const PBM_ITEMS = [
  { n: 1, t: 'Presupuesto de ventas', fuente: 'Mercadeo → Ventas', estado: 'ok', tab: 'pg-costos-budget', nota: 'Budget por pan y mes; el rolling forecast lo corrige hacia adelante.' },
  { n: 2, t: 'Presupuesto de producción', fuente: 'Producción → MPS', estado: 'ok', mps: 'pro', nota: 'MPS de 12 meses con inventario final de N días, y su chequeo de capacidad (horno, batidora, gente).' },
  { n: 3, t: 'Presupuesto de materiales', fuente: 'Producción (MPS) + recetas', estado: 'ok', tab: 'pg-costos-compras', nota: 'Consumo de ingredientes y empaques según el plan.' },
  { n: 4, t: 'Presupuesto de compras', fuente: 'Producción (MRP) + Costos', estado: 'parcial', tab: 'pg-costos-compras', nota: 'Hoy sale junto al de materiales. Falta el calendario de compras (inventario de materiales, plazos): llega con el MRP.' },
  { n: 5, t: 'Presupuesto de mano de obra', fuente: 'Costos (personal) + estándares', estado: 'ok', tab: 'pg-costos-nomest', nota: 'Nómina estimada: directa y fija.' },
  { n: 6, t: 'Gastos de fábrica', fuente: 'Costos (gasto fijo y departamentos productivos)', estado: 'ok', tab: 'pg-costos-gasbud', nota: 'Gasto fijo presupuestado de la serie 5, con la depreciación de los departamentos productivos. El bodegaje entra aquí (centro de costos propio, por programar).' },
  { n: 7, t: 'Gastos de venta', fuente: 'Costos (gasto fijo)', estado: 'ok', tab: 'pg-costos-gasbud', nota: 'Serie 6. El transporte se presupuesta aquí.' },
  { n: 8, t: 'Gastos de mercadeo', fuente: 'Costos (gasto fijo)', estado: 'ok', tab: 'pg-costos-gasbud', nota: 'Serie 7.' },
  { n: 9, t: 'Gastos administrativos', fuente: 'Costos (gasto fijo)', estado: 'ok', tab: 'pg-costos-gasbud', nota: 'Serie 8 (no estaba en la lista, pero ya existe y entra al estado de resultados).' },
  { n: 10, t: 'Distribución física', fuente: 'Función: transporte + bodegaje', estado: 'pend', nota: 'Por programar. Transporte = gasto de venta. Bodegaje = gasto de fábrica (se maneja como centro de costos propio, con sus cuentas, dentro de los gastos de fábrica).' },
  { n: 11, t: 'Presupuesto de inversiones', fuente: 'Costos (activos)', estado: 'parcial', tab: 'pg-costos-activos', nota: 'Hoy lleva los activos y su depreciación. Falta el calendario de compras de activos (cuándo y cuánto se invierte); el balance supone que no hay compras.' },
  { n: 12, t: 'Estado de resultados presupuestado', fuente: 'Costos (ingresos, costos y gastos)', estado: 'ok', tab: 'pg-costos-resbud', nota: 'Ingresos, costos de producción y gastos de venta, mercadeo y administración, mes a mes.' },
  { n: 13, t: 'Flujo de caja presupuestado', fuente: 'Finanzas → Módulo de presupuesto', estado: 'ok', tab: 'pg-pres-param', nota: 'Cobros y pagos desfasados por los días de cobro y pago, nómina y gastos sin depreciación, saldo contra el efectivo mínimo (pestaña «Flujo de caja» de cada versión, en Políticas y parámetros). Falta el financiamiento.' },
  { n: 14, t: 'Balance general presupuestado', fuente: 'Costos', estado: 'ok', tab: 'pg-costos-balance', nota: 'Caja, cuentas por cobrar, inventario de materiales, activos fijos netos, cuentas por pagar y patrimonio; cuadra con la corrida vigente. Supone que no se compran activos.' }
];
const PBM_EXTRA = { t: 'Real contra presupuesto', tab: 'pg-costos-varbud', nota: 'Variaciones de gasto: lo real del período contra lo presupuestado.' };

const PBM_ESTADO = {
  ok: { txt: '✓ Disponible', color: 'var(--green,#22A06B)' },
  parcial: { txt: '◐ Parcial', color: '#B45309' },
  pend: { txt: '🕓 Por programar', color: 'var(--cream2)' }
};

function pbmAbrir(i) {
  const it = i === 'extra' ? PBM_EXTRA : PBM_ITEMS[i];
  if (!it) return;
  if (it.mps && typeof mpsAbrirTab === 'function') { mpsAbrirTab(it.mps); return; }
  if (it.tab) showTab(it.tab);
}

function pbmInit() {
  const el = document.getElementById('pbm-main');
  if (!el) return;
  const conteo = { ok: 0, parcial: 0, pend: 0 };
  PBM_ITEMS.forEach(x => { conteo[x.estado]++; });
  const fila = (x, i) => {
    const e = PBM_ESTADO[x.estado];
    const abre = x.tab || x.mps;
    return `<div class="item-row" style="align-items:flex-start;gap:10px;${abre ? 'cursor:pointer' : ''}" ${abre ? `onclick="pbmAbrir(${i})"` : ''}>
      <div style="width:24px;font-weight:700;color:var(--cream2)">${x.n}</div>
      <div style="flex:1;min-width:0">
        <div style="font-weight:600">${pmEsc(x.t)} <span style="font-size:11px;font-weight:600;color:${e.color}">${e.txt}</span></div>
        <div style="font-size:11px;color:var(--cream2)">Fuente: ${pmEsc(x.fuente)}</div>
        <div style="font-size:12px;margin-top:2px">${pmEsc(x.nota)}</div>
      </div>
      ${abre ? `<button class="btn btn-out btn-sm" onclick="event.stopPropagation();pbmAbrir(${i})">Abrir</button>` : ''}
    </div>`;
  };
  el.innerHTML = `
    <div class="card">
      <div style="font-size:13px"><b>${conteo.ok}</b> disponibles · <b>${conteo.parcial}</b> parciales · <b>${conteo.pend}</b> por programar</div>
      <div style="font-size:11px;color:var(--cream2);margin-top:4px">Módulo de consulta: cada presupuesto lo fija su departamento fuente y aquí se ven en el orden del presupuesto maestro. Después de programar lo que falta, cada renglón mostrará su matriz de 12 meses y veremos cómo se alimentan entre sí.</div>
    </div>
    <div class="card">${PBM_ITEMS.map(fila).join('')}</div>
    <div class="card"><div class="item-row" style="cursor:pointer" onclick="pbmAbrir('extra')">
      <div style="flex:1"><div style="font-weight:600">${pmEsc(PBM_EXTRA.t)}</div><div style="font-size:12px">${pmEsc(PBM_EXTRA.nota)}</div></div>
      <button class="btn btn-out btn-sm" onclick="event.stopPropagation();pbmAbrir('extra')">Abrir</button></div></div>`;
}
