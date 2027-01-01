// pm_app.js — Bootstrap de la aplicación PanMaestro
// Extraído de index.html en la sesión de limpieza (punto 4 del plan de auditoría).
// Contiene: navegación de pestañas (showTab, pmOpenModule) y autenticación
// (login/logout, verificación de sesión, arranque de la app en DOMContentLoaded).
// Debe cargarse DESPUÉS de todos los demás módulos (pm_core.js y los 15 módulos),
// tal como estaba el bloque de auth original al final de index.html.

// ── TAB NAVIGATION ──────────────────────────────────────────
// ── Pantalla anterior (flecha ← de la barra superior y botón/gesto «atrás» del teléfono) ──
let _navStack = [];      // pantallas por las que se pasó, la última es la anterior
let _navActual = null;

// ── Estilo nuevo (opcional): clase `nuevo` en <body>, recordada en localStorage ──
function pmAplicarEstilo() {
  let on = false;
  try { on = localStorage.getItem('pm_estilo') === 'nuevo'; } catch (e) { /* sin storage */ }
  document.body.classList.toggle('nuevo', on);
  const b = document.getElementById('btn-estilo');
  if (b) b.textContent = on ? '↩️ Estilo anterior' : '✨ Estilo nuevo';
  const m = document.querySelector('meta[name="theme-color"]');
  if (m) m.content = on ? '#F6F7F5' : '#FFFFFF';
}
function pmToggleEstilo() {
  let on = false;
  try { on = localStorage.getItem('pm_estilo') === 'nuevo'; localStorage.setItem('pm_estilo', on ? 'anterior' : 'nuevo'); } catch (e) { on = document.body.classList.contains('nuevo'); }
  pmAplicarEstilo();
  const d = document.getElementById('user-drop'); if (d) d.classList.remove('show');
}
document.addEventListener('DOMContentLoaded', pmAplicarEstilo);

// Cada paso (módulo, ventana o sub-pantalla) es una entrada de _navStack y una del historial
// con su profundidad {d}. La flecha ← y el «atrás» del teléfono deshacen UN paso a la vez.
let _navBack = false;              // hay un history.back() propio en camino
const _navCapas = new Map();       // ventana o sub-pantalla abierta → su entrada

function navBotonAtras() {
  const b = document.getElementById('nav-atras');
  if (b) b.style.display = _navStack.some(e => !e.muerto) ? 'flex' : 'none';
}
function _navPush(entrada) {
  _navStack.push(entrada);
  try { history.pushState({ d: _navStack.length }, ''); } catch (e) { /* sin historial */ }
  navBotonAtras();
}
// Abre el menú en el grupo (Costos, Finanzas…) al que pertenece una pantalla
function _navMenuDe(tab) {
  const btn = document.querySelector('#nav .nav-group .ntab[data-tab="' + tab + '"]') ||
    [...document.querySelectorAll('#nav .nav-group .ntab')].find(b => (b.getAttribute('onclick') || '').includes("'" + tab + "'"));
  const drop = btn && btn.closest('.group-drop'); if (!drop) return;
  setTimeout(() => {   // después del clic de la flecha, que cierra los desplegables
    document.querySelectorAll('.group-drop').forEach(d => d.classList.remove('show'));
    drop.classList.add('show');
    if (!pmMenuEsEscritorio()) document.getElementById('nav').classList.add('open');
    btn.scrollIntoView({ block: 'center' });
  }, 80);
}
function navNivel(volver) { _navPush({ tab: _navActual, volver }); }
function _navAplicar(e) {
  if (!e) return;
  if (e.clave) _navCapas.delete(e.clave);
  const sale = _navActual;
  if (e.tab !== _navActual) showTab(e.tab, true);
  if (e.tab === 'pg-dash' && sale !== 'pg-dash' && !e.volver) _navMenuDe(sale);   // se entró desde el menú: ← devuelve a ese grupo
  if (e.volver) e.volver();
  navBotonAtras();
  navRevisarLuego();               // si no se cerró (canceló una confirmación), se vuelve a anotar
}
function navAtras() {
  if (!_navStack.length) return;
  try { history.back(); } catch (e) { _navAplicar(_navStack.pop()); }
}
window.addEventListener('popstate', ev => {
  _navBack = false;
  const d = (ev.state && ev.state.d) || 0;
  if (d >= _navStack.length) { navRevisarLuego(); return; }
  const sacadas = _navStack.splice(d);
  const viva = sacadas.reverse().find(e => !e.muerto);
  if (viva) _navAplicar(viva); else navAtras();   // paso ya cerrado con su propio botón: se salta
});

// ── Ventanas y sub-pantallas: se detectan solas, sin tocar cada módulo ──
const _NAV_VISTAS = ['cv-nueva', 'cv-gm', 'cv-maestro', 'cv-personal', 'cv-nombres', 'rec-vista', 'prem-vista', 'amas-vista', 'gmrec-vista', 'cstrp-detalle', 'cstun-vista'];
const _NAV_CERRAR = /^([✕✖×]|([✕✖×‹←] ?)?(cerrar|cancelar|volver|lista|recetas)|[✕✖×])$/i;
let _navClaves = 0, _navPend = null;

function _navVisible(el) { return el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden'; }
function _navAbiertas() {
  const out = new Map();
  _NAV_VISTAS.forEach(id => { const el = document.getElementById(id); if (el && _navVisible(el) && el.textContent.trim()) out.set(id, el); });
  document.querySelectorAll('body > div, .modal-bg, #cli-precios-modal, #ing-picker-modal, #gm-modal, #cat-modal, .sim-modal').forEach(el => {
    if (el.id === 'pm-login') return;
    const cs = getComputedStyle(el);
    if (cs.position !== 'fixed' || cs.pointerEvents === 'none' || cs.opacity === '0' || !_navVisible(el)) return;
    const r = el.getBoundingClientRect();
    if (r.width < window.innerWidth * .9 || r.height < window.innerHeight * .9) return;
    if (!el.id && !el.dataset.navk) el.dataset.navk = 'capa' + (++_navClaves);
    out.set(el.id || el.dataset.navk, el);
  });
  const nav = document.getElementById('nav');
  if (nav && nav.classList.contains('open') && typeof pmMenuEsEscritorio === 'function' && !pmMenuEsEscritorio()) out.set('menu', nav);
  return out;
}
// Cierra usando el propio botón de la ventana (✕, Cerrar, Cancelar, ‹ Lista) para respetar su lógica.
function _navCerrarCapa(clave) {
  const el = _navAbiertas().get(clave);
  if (!el) return;
  if (clave === 'menu') { pmCloseNav(); return; }
  const btn = [...el.querySelectorAll('button, .modal-close, [data-cerrar]')].find(b => _NAV_CERRAR.test(b.textContent.trim()) && b.getClientRects().length);
  if (btn) btn.click();
  else if (el.classList.contains('open')) el.classList.remove('open');
  else if (el.parentElement === document.body && !el.hasAttribute('data-fija')) el.remove();
  else el.style.display = 'none';
}
function navRevisar() {
  if (_navBack) { navRevisarLuego(); return; }
  const abiertas = _navAbiertas();
  const cerradas = [..._navCapas.keys()].filter(k => !abiertas.has(k));
  const nuevas = [...abiertas.keys()].filter(k => !_navCapas.has(k));
  cerradas.forEach(k => { _navCapas.get(k).muerto = true; _navCapas.delete(k); });
  nuevas.forEach(k => {
    const entrada = { tab: _navActual, clave: k, volver: () => _navCerrarCapa(k) };
    _navCapas.set(k, entrada);
    const tope = _navStack[_navStack.length - 1];
    // Una ventana que reemplaza a otra en el mismo instante reutiliza su lugar.
    if (tope && tope.muerto && tope.clave) _navStack[_navStack.length - 1] = entrada;
    else _navPush(entrada);
  });
  // Cerrada con su propio botón y sin reemplazo: se retira su paso del historial.
  let n = 0;
  while (_navStack.length && _navStack[_navStack.length - 1].muerto && _navStack[_navStack.length - 1].clave) { _navStack.pop(); n++; }
  if (n) { _navBack = true; try { history.go(-n); } catch (e) { _navBack = false; } setTimeout(() => { _navBack = false; }, 600); }
  navBotonAtras();
}
function navRevisarLuego() {
  clearTimeout(_navPend);
  _navPend = setTimeout(navRevisar, 60);
}
document.addEventListener('DOMContentLoaded', () => {
  new MutationObserver(navRevisarLuego).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'class'] });
});

function showTab(id, desdeAtras) {
  if (!desdeAtras && _navActual && _navActual !== id) {
    _navPush({ tab: _navActual });
  }
  _navActual = id;
  navBotonAtras();
  document.querySelectorAll('.page').forEach(p => {
    p.classList.remove('on');
    p.style.display = 'none';
  });
  const page = document.getElementById(id);
  if (page) {
    page.classList.add('on');
    page.style.display = 'flex';
  }
  document.querySelectorAll('.ntab').forEach(t => t.classList.remove('on'));
  const btn = document.querySelector('.ntab[data-tab="' + id + '"]');
  if (btn) btn.classList.add('on');
  // Menú agrupado: resaltar también el botón de categoría (Pedidos/Recetas/etc)
  // al que pertenece la pestaña activa, para saber en qué grupo estás.
  document.querySelectorAll('.nav-toggle').forEach(t => t.classList.remove('on'));
  const grupo = btn ? btn.closest('.nav-group') : null;
  const toggle = grupo ? grupo.querySelector('.nav-toggle') : null;
  if (toggle) toggle.classList.add('on');
  const labels = {
    'pg-dash':'DASHBOARD','pg-pedidos':'PAN','pg-galletas':'GALLETAS',
    'pg-com':'COMERCIAL','pg-promo':'PROMOCIONAL','pg-toma-rapida':'TOMA RÁPIDA','pg-reversos':'REVERSOS','pg-throughput':'THROUGHPUT','pg-ped-consultas':'CONSULTAS DE PEDIDOS','pg-prod':'PRODUCCIÓN','pg-rep':'REPORTES',
    'pg-gastos':'PAGO DE SERVICIOS','pg-costeo':'COSTEO','pg-hid':'HIDRATACIÓN',
    'app-inner':'MAESTROS','pg-rec':'RECETARIO','pg-gmrec':'GLUTEN MORGEN',
    'pg-despacho':'PEDIDOS POR DESPACHAR','pg-zonas':'ZONAS Y RUTAS','pg-etiquetas':'ETIQUETAS','pg-mercadeo':'MERCADEO','pg-ventas-reales':'VENTAS REALES','pg-portafolio-cli':'PORTAFOLIO CLIENTES','pg-reporte-ventas':'REPORTE DE VENTAS','pg-rolling-forecast':'ROLLING FORECAST','pg-estimacion-clientes':'ESTIMACIÓN POR CLIENTE','pg-cuota-semanal':'CUOTA SEMANAL','pg-abc-ventas':'ABC DE VENTAS','pg-reporte-prod':'REPORTE DE PRODUCCIÓN','pg-cierre':'CIERRE DE MES','pg-listado-prod':'PEDIDOS POR PRODUCIR','pg-planhornada':'PLANIFICAR HORNADA','pg-tienda':'TIENDA WEB','pg-mps':'MPS','pg-opgen':'ÓRDENES','pg-hoja':'HOJA PANADERO','pg-hoja-control':'CONTROL PROCESO','pg-programacion':'PROGRAMACIÓN','pg-ing-estandar':'ING. INDUSTRIAL','pg-ing-horno':'ING. INDUSTRIAL','pg-ing-equipos':'ING. INDUSTRIAL','pg-presupuesto':'PRESUPUESTO','pg-pres-param':'PARÁMETROS DEL PRESUPUESTO','pg-depuracion':'DEPURACIÓN','pg-simulador':'SIMULADOR','pg-molde':'MASA POR MOLDE','pg-crq':'DÓNDE SE USA','pg-empaques':'COSTOS','pg-costos-config':'COSTOS','pg-costos-maestros':'COSTOS','pg-costos-personal':'COSTOS','pg-costos-laboral':'COSTOS','pg-costos-gastos':'COSTOS','pg-costos-capacidad':'COSTOS','pg-costos-rutas':'COSTOS','pg-costos-plan':'COSTOS','pg-costos-tarifas':'COSTOS','pg-costos-reportes':'COSTOS','pg-costos-equilibrio':'COSTOS','pg-costos-budget':'COSTOS','pg-costos-compras':'COSTOS','pg-costos-nomest':'COSTOS','pg-costos-gasbud':'COSTOS','pg-costos-activos':'COSTOS','pg-costos-resbud':'COSTOS','pg-costos-varbud':'COSTOS','pg-costos-varmat':'COSTOS','pg-costos-porop':'COSTOS','pg-costos-varcmp':'COSTOS','pg-costos-plajust':'COSTOS','pg-costos-balance':'COSTOS','pg-costos-cvpres':'COSTOS','pg-costos-cvreal':'COSTOS','pg-costos-vervta':'COSTOS','pg-costos-unitarios':'COSTOS','pg-costos-consulta':'COSTOS','pg-costos-horno':'COSTOS','pg-ing-energia':'ING. INDUSTRIAL','pg-inventario':'INVENTARIOS','pg-caja':'MOVIMIENTO DE CAJA','pg-cont-plan':'PLAN DE CUENTAS','pg-cont-bal':'BALANCE DE COMPROBACIÓN','pg-cont-nom':'NÓMINA Y BENEFICIOS','pg-pres-matriz':'MATRIZ PRESUPUESTARIA','pg-pres-stdcong':'COSTO ESTÁNDAR CONGELADO','pg-pres-precios':'PRECIOS DE VENTA Y MARGEN','pg-margen-mes':'MARGEN DEL MES','pg-inv-toma':'TOMA DE INVENTARIO','pg-inv-req':'REQUERIMIENTO VS INVENTARIO','pg-inv-pt':'PRODUCTO TERMINADO','pg-inv-prod':'BODEGAS'
  };
  const modEl = document.querySelector('.brand-mod');
  if (modEl) modEl.textContent = labels[id] || 'PANMAESTRO';
  const inits = {
    'pg-dash':    () => { document.getElementById('dash-date').value = pmHoy(); dashRender(); if (typeof dkgInit === 'function') dkgInit(); },
    'pg-etiquetas': () => { etRefrescarProductos(true); etCargarCatalogo(); ethInit(); etlInit(); },
    'pg-mercadeo': () => { mktInit(); },
    'pg-tienda': () => { tndInit(); },
    'pg-mps': () => { if (!_mpsPedidoVentas) _mpsModoVentas = false; _mpsPedidoVentas = false; mpsInit().then(mpsAplicarModo); },
    'pg-opgen': () => { opgInit(); },
    'pg-hoja': () => { hjpInit(); },
    'pg-hoja-control': () => { hcpInit(); },
    'pg-ing-estandar': () => { iesInit(); },
    'pg-ing-horno': () => { ihrInit(); },
    'pg-ing-equipos': () => { iqpInit(); },
    'pg-presupuesto': () => { pbmInit(); },
    'pg-pres-matriz': () => { pmxInit(); },
    'pg-pres-stdcong': () => { scgInit(); },
    'pg-pres-precios': () => { ppvInit(); },
    'pg-margen-mes': () => { mmInit(); },
    'pg-pres-param': () => { pppInit(); },
    'pg-depuracion': () => { depInit(); },
    'pg-ped-consultas': () => { pcqInit(); },
    'pg-simulador': () => { simInit(); },
    'pg-molde': () => { molInit(); },
    'pg-crq': () => { crqInit(); },
    'pg-promo': () => { prmInit(); },
    'pg-toma-rapida': () => { trInit(); },
    'pg-reversos': () => { rvsInit(); },
    'pg-empaques': () => { cstEmpInit(); },
    'pg-costos-config': () => { cstCfgInit(); },
    'pg-costos-maestros': () => { cstMaeInit(); },
    'pg-costos-personal': () => { cstPersInit(); },
    'pg-costos-laboral': () => { cstLabInit(); },
    'pg-costos-gastos': () => { cstGasInit(); },
    'pg-caja': () => { cajInit(); },
    'pg-cont-plan': () => { contInit('plan'); },
    'pg-cont-bal': () => { contInit('bal'); },
    'pg-cont-nom': () => { cnmInit(); },
    'pg-cont-ape': () => { contInit('ape'); },
    'pg-throughput': () => { thrInit(); },
    'pg-costos-compras': () => { cstComInit(); },
    'pg-costos-nomest': () => { cstNomInit(); },
    'pg-costos-gasbud': () => { cstGbInit(); },
    'pg-costos-activos': () => { cstActInit(); },
    'pg-costos-resbud': () => { cstRbInit(); },
    'pg-costos-varbud': () => { cstVbInit(); },
    'pg-costos-varmat': () => { cstVmInit(); },
    'pg-costos-porop': () => { cstOcInit(); },
    'pg-costos-varcmp': () => { pcvInit(); },
    'pg-costos-plajust': () => { pplInit(); },
    'pg-costos-balance': () => { pbgInit(); },
    'pg-costos-cvpres': () => { pcvPresInit(); },
    'pg-costos-cvreal': () => { pcvRealInit(); },
    'pg-costos-vervta': () => { cstVvInit(); },
    'pg-costos-unitarios': () => { cstUnInit(); },
    'pg-costos-capacidad': () => { cstCapInit(); },
    'pg-costos-rutas': () => { cstRutInit(); },
    'pg-costos-plan': () => { cstPlnInit(); },
    'pg-costos-tarifas': () => { cstTasInit(); },
    'pg-costos-reportes': () => { cstRepInit(); },
    'pg-costos-equilibrio': () => { cstEqInit(); },
    'pg-costos-budget': () => { cstBudInit(); },
    'pg-rolling-forecast': () => { mpfCargar(true); },
    'pg-estimacion-clientes': () => { eclInit(); },
    'pg-cuota-semanal': () => { cqsInit(); },
    'pg-abc-ventas': () => { abvInit(); },
    'pg-ventas-reales': () => { vrlInit(); },
    'pg-portafolio-cli': () => { pfcInit(); },
    'pg-reporte-ventas': () => { rvtInit(); },
    'pg-reporte-prod': () => { rpdInit(); },
    'pg-cierre': () => { cimInit(); },
    'pg-listado-prod': () => { lppInit(); },
    'pg-cocinero': () => { cckInit(); },
    'pg-planhornada': () => { phnInit(); },
    'pg-despacho': () => { dspCargar(); },
    'pg-zonas': () => { zonInit(); },
    'pg-costos-consulta': () => { cstConInit(); },
    'pg-costos-horno': () => { cstEhInit(); },
    'pg-ing-energia': () => { ienInit(); },
    'pg-inventario': () => { invInit('full'); },
    'pg-inv-toma': () => { invtInit(); },
    'pg-inv-req': () => { invreqInit(); },
    'pg-inv-pt': () => { invInit('pt'); },
    'pg-inv-prod': () => { invInit('prod'); },
    'pg-pedidos': () => { pvInit('pan'); },
    'pg-galletas':() => { pvInit('galleta'); },
    'pg-com':     () => { document.getElementById('pc-entrega').value = pcProximaEntrega(); pcCargarClientes(); pvInit('com'); },
    'pg-programacion': () => { prgInit(); },
    'pg-prod':    () => { document.getElementById('prod-date').value = pmHoy(); prodRenderConSb(); },
    'pg-rep':     () => { const rf=document.getElementById('r-fecha'); const rm=document.getElementById('r-mes'); if(rf&&!rf.value)rf.value=pmHoy(); if(rm&&!rm.value)rm.value=pmHoy().slice(0,7); repCurrentTab=repCurrentTab||'pan'; repRender(); },
    'pg-gastos':  () => { document.getElementById('g-fecha').value = pmHoy(); pmfEstado('gas').mes = pmHoy().slice(0,7); const gf = document.getElementById('g-filtro'); if (gf) gf.innerHTML = ''; gastoRender(); },
    'pg-costeo':  () => { _sbCosteoCargar().then(() => { cvMostrar('cv-lista'); recRender(); }); const el = document.getElementById('mro-margen-default'); if(el) el.value = G.margenDefault||40; },
    'pg-hid':     () => { hidCalc(); },
    'app-inner':  () => { currentTab = currentTab||'pan'; if(currentTab==='sync') pmSyncUIRefresh(); panRecetaPopulate(); panCargarSb(); ingCargarSb(); },
    'pg-rec':     () => { _sbCosteoCargar().then(() => recetarioRender()); },
    'pg-gmrec':   () => { gmRecetarioRender(); },
  };
  if (inits[id]) inits[id]();
}

// ── MODULE ROUTING ──────────────────────────────────────────
function pmOpenModule(filename) {
  const map = {
    'panmaestro_dashboard.html':  'pg-dash',
    'panmaestro_pedidos.html':    'pg-pedidos',
    'panmaestro_galletas.html':   'pg-galletas',
    'panmaestro_comercial.html':  'pg-com',
    'panmaestro_produccion.html': 'pg-prod',
    'panmaestro_reportes.html':   'pg-rep',
    'panmaestro_gastos.html':     'pg-gastos',
    'panmaestro_costeo.html':     'pg-costeo',
    'panmaestro_hidratacion.html':'pg-hid',
    'panmaestro_maestros.html':   'app-inner',
  };
  if (map[filename]) {
    showTab(map[filename]);
  } else {
    const href = window.location.href;
    const base = href.substring(0, href.lastIndexOf('/') + 1);
    const a = document.createElement('a');
    a.href = base + filename;
    a.target = '_blank';
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  }
}


// ─── SESIÓN 6 — FIN CACHE ────────────────────────────────────────────────────

// ─── SESIÓN 9 — AUTH SUPABASE ────────────────────────────────────────────────
// Usamos el cliente oficial @supabase/supabase-js para Auth.
// pm_db.js sigue usando fetch directo para las queries — Auth es independiente.

const PM_SB_URL = 'https://xmhokxmuxfkfypttvkjz.supabase.co';
const PM_SB_KEY = 'sb_publishable_pmKVIGa_lNxtzRos-iY_0Q_LXEcj77v';

let _sbAuthClient = null;

function _sbGetAuthClient() {
  if (_sbAuthClient) return _sbAuthClient;
  if (typeof supabase !== 'undefined' && supabase.createClient) {
    _sbAuthClient = supabase.createClient(PM_SB_URL, PM_SB_KEY);
    window._sbAuthClient = _sbAuthClient; // SESIÓN 11 fix: antes nunca se exponía en window
  }
  return _sbAuthClient;
}

// Mostrar/ocultar app vs login
function _pmMostrarApp() {
  document.getElementById('pm-login').style.display = 'none';
  document.getElementById('topbar').style.display = '';
  document.getElementById('app').style.display = '';
}

function _pmMostrarLogin() {
  document.getElementById('pm-login').style.display = 'flex';
  document.getElementById('topbar').style.display = 'none';
  document.getElementById('app').style.display = 'none';
}

async function pmLoginSubmit() {
  const email = document.getElementById('pm-login-email').value.trim();
  const pass  = document.getElementById('pm-login-pass').value;
  const errEl = document.getElementById('pm-login-error');
  const btnEl = document.getElementById('pm-login-btn');
  const ldEl  = document.getElementById('pm-login-loading');
  errEl.style.display = 'none';
  if (!email || !pass) {
    errEl.textContent = 'Completá email y contraseña.';
    errEl.style.display = 'block';
    return;
  }
  btnEl.style.display = 'none';
  ldEl.style.display = 'block';
  const client = _sbGetAuthClient();
  if (!client) {
    errEl.textContent = 'Error: cliente Supabase no disponible.';
    errEl.style.display = 'block';
    btnEl.style.display = 'block';
    ldEl.style.display = 'none';
    return;
  }
  try {
    const { data, error } = await client.auth.signInWithPassword({ email, password: pass });
    if (error) throw error;
    // Si pmInit no se llamó todavía (primer login), inicializar la app
    if (!window._pmInitDone) {
      pmInit('panmaestro', () => {
        window._pmInitDone = true;
        _pmMostrarApp();
        showTab('pg-dash');
        pmToast('Sesión iniciada ✓', 'ok');
      });
    } else {
      _pmMostrarApp();
      pmToast('Sesión iniciada ✓', 'ok');
    }
  } catch(e) {
    errEl.textContent = e.message === 'Invalid login credentials'
      ? 'Email o contraseña incorrectos.'
      : e.message;
    errEl.style.display = 'block';
    btnEl.style.display = 'block';
    ldEl.style.display = 'none';
  }
}

async function pmLogout() {
  if (!confirm('¿Cerrar sesión?')) return;
  const client = _sbGetAuthClient();
  if (client) await client.auth.signOut().catch(() => {});
  _pmMostrarLogin();
  document.getElementById('pm-login-email').value = '';
  document.getElementById('pm-login-pass').value = '';
  pmToast('Sesión cerrada');
}

async function _pmCheckSession() {
  const client = _sbGetAuthClient();
  if (!client) {
    // Supabase JS no cargó (offline/sin CDN) — dejar pasar igual
    console.warn('[Auth] Supabase JS no disponible — modo sin auth');
    return true;
  }
  const { data: { session } } = await client.auth.getSession();
  if (session) {
    // Renovar token automáticamente
    client.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_OUT') _pmMostrarLogin();
    });
    return true;
  }
  return false;
}

document.addEventListener('DOMContentLoaded', async () => {
  // Ocultar app mientras verificamos sesión
  document.getElementById('topbar').style.display = 'none';
  document.getElementById('app').style.display = 'none';

  const tieneSession = await _pmCheckSession();

  if (tieneSession) {
    // Solo arrancar la app si hay sesión válida
    pmInit('panmaestro', () => {
      window._pmInitDone = true;
      _pmMostrarApp();
      showTab('pg-dash');
    });
  } else {
    _pmMostrarLogin();
  }
});

// ── MENÚ AGRUPADO (punto estético, julio 2026) ──────────────────
// Escritorio: cada categoría (Pedidos, Recetas, etc) es un dropdown.
// Celular (≤860px, ver CSS): el hamburguesa abre un panel con todas
// las categorías apiladas y visibles, sin necesidad de tocar cada una.

function pmToggleGroup(btn) {
  const drop = btn.parentElement.querySelector('.group-drop');
  const yaAbierto = drop.classList.contains('show');
  document.querySelectorAll('.group-drop').forEach(d => d.classList.remove('show'));
  if (!yaAbierto) drop.classList.add('show');
}

function pmToggleUserMenu(e) {
  if (e) e.stopPropagation();
  document.querySelectorAll('.group-drop').forEach(d => d.classList.remove('show'));
  document.getElementById('user-drop').classList.toggle('show');
}

function pmToggleNavPanel() {
  document.getElementById('nav').classList.toggle('open');
}

// Cierra el panel de celular y cualquier dropdown de escritorio —
// se llama después de elegir una pestaña, para que el menú no se
// quede abierto tapando la pantalla.
function pmCloseNav() {
  document.getElementById('nav').classList.remove('open');
  document.querySelectorAll('.group-drop').forEach(d => d.classList.remove('show'));
  const ud = document.getElementById('user-drop');
  if (ud) ud.classList.remove('show');
}

// Cerrar los dropdowns de escritorio si se hace clic afuera del menú
// (sin esto, quedarían abiertos hasta elegir una pestaña).
document.addEventListener('click', (e) => {
  if (!e.target.closest('.nav-group') && !e.target.closest('.hamburger-btn')) {
    document.querySelectorAll('.group-drop').forEach(d => d.classList.remove('show'));
  }
  if (!e.target.closest('.user-menu')) {
    const ud = document.getElementById('user-drop');
    if (ud) ud.classList.remove('show');
  }
});


// Encabezados de dos filas (rowspan/colspan): la segunda fila se pega justo debajo de la primera al hacer scroll
(function () {
  let t = null;
  function ajustar() {
    document.querySelectorAll('.page thead').forEach(th => {
      const filas = th.querySelectorAll('tr');
      if (filas.length < 2) return;
      const h = filas[0].getBoundingClientRect().height;
      if (!(h > 0)) return;
      filas[1].querySelectorAll('th').forEach(c => { c.style.top = Math.round(h) + 'px'; });
    });
  }
  function programar() { clearTimeout(t); t = setTimeout(ajustar, 120); }
  if (typeof MutationObserver !== 'undefined') {
    const iniciar = () => new MutationObserver(programar).observe(document.body, { childList: true, subtree: true });
    if (document.body) iniciar(); else document.addEventListener('DOMContentLoaded', iniciar);
  }
})();

// ── Fechas: un clic en cualquier parte del campo abre el calendario (no solo en el iconito) ──
document.addEventListener('click', e => {
  const c = e.target;
  if (!c || c.tagName !== 'INPUT' || c.type !== 'date' || c.disabled || c.readOnly || typeof c.showPicker !== 'function') return;
  try { c.showPicker(); } catch (er) { /* el navegador no lo permite: queda el comportamiento normal */ }
});
