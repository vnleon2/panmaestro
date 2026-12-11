// pm_menu.js — Menú lateral de PanMaestro
// Convierte el menú de arriba en una barra lateral agrupada en recuadros, con buscador.
// Va DESPUÉS de pm_app.js: redefine pmToggleGroup / pmCloseNav / showTab para el modo lateral.
// El modo se recuerda en localStorage («pm_menu»: 'lateral' por defecto, 'superior' para volver al de antes).

const PM_MENU_KEY = 'pm_menu';
const PM_MENU_OCULTO = 'pm_menu_oculto';
let _pmShowTabOrig = null;

function pmMenuLateralOn() {
  try { return localStorage.getItem(PM_MENU_KEY) !== 'superior'; } catch (e) { return true; }
}
function pmMenuEsEscritorio() { return window.matchMedia('(min-width:861px)').matches; }

// «📋 Pedidos ▾» → chip con el icono + texto (la flechita la pone el CSS)
function pmMenuPrepararEtiquetas() {
  const nav = document.getElementById('nav'); if (!nav) return;
  const re = /^((?:\p{Extended_Pictographic}️?(?:‍\p{Extended_Pictographic}️?)*))\s*(.*?)\s*▾?\s*$/u;
  nav.querySelectorAll('.nav-toggle, #nav>.ntab').forEach(b => {
    if (b.dataset.menuListo) return;
    const m = re.exec(b.textContent.trim());
    if (!m) return;
    b.dataset.menuListo = '1';
    b.innerHTML = '<span class="nt-ic" aria-hidden="true">' + m[1] + '</span><span class="nt-txt"></span>';
    b.querySelector('.nt-txt').textContent = m[2];
  });
}

function pmMenuPonerBuscador() {
  const nav = document.getElementById('nav'); if (!nav || document.getElementById('nav-search-in')) return;
  const box = document.createElement('div');
  box.className = 'nav-search';
  box.innerHTML = '<span class="ns-ic">🔍</span><input id="nav-search-in" type="search" placeholder="Buscar en el menú…" autocomplete="off" aria-label="Buscar en el menú"><button type="button" class="ns-x" aria-label="Borrar búsqueda">✕</button>';
  nav.insertBefore(box, nav.firstChild);
  const vacio = document.createElement('div');
  vacio.className = 'nav-vacio'; vacio.textContent = 'No encontré nada con ese nombre';
  box.after(vacio);
  const inp = box.querySelector('input');
  inp.addEventListener('input', () => pmMenuBuscar(inp.value));
  inp.addEventListener('keydown', e => {
    if (e.key === 'Escape') { inp.value = ''; pmMenuBuscar(''); }
    else if (e.key === 'Enter') {
      const p = nav.querySelector('.group-drop .ntab.coincide, #nav>.ntab.coincide');
      if (p) p.click();
    }
  });
  box.querySelector('.ns-x').onclick = () => { inp.value = ''; pmMenuBuscar(''); inp.focus(); };
}

function pmMenuNorm(s) { return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase(); }

function pmMenuBuscar(txt) {
  const nav = document.getElementById('nav'); if (!nav) return;
  const q = pmMenuNorm(txt).trim();
  const box = nav.querySelector('.nav-search'); if (box) box.classList.toggle('con-texto', !!txt);
  nav.classList.toggle('buscando', !!q);
  nav.classList.remove('sin-resultados');
  nav.querySelectorAll('.ntab').forEach(t => { t.classList.remove('nf', 'coincide'); });
  nav.querySelectorAll('.nav-group, .pres-box').forEach(g => g.classList.remove('sin'));
  if (!q) return;
  let total = 0;
  const palabras = q.split(/\s+/);
  nav.querySelectorAll('.ntab').forEach(t => {
    const ok = palabras.every(p => pmMenuNorm(t.textContent).includes(p));
    t.classList.toggle('coincide', ok); t.classList.toggle('nf', !ok);
    if (ok) total++;
  });
  nav.querySelectorAll('.pres-box').forEach(b => { if (!b.querySelector('.ntab.coincide')) b.classList.add('sin'); });
  nav.querySelectorAll('.nav-group').forEach(g => { if (!g.querySelector('.ntab.coincide')) g.classList.add('sin'); });
  if (!total) nav.classList.add('sin-resultados');
}

// Un solo grupo abierto a la vez (acordeón)
function pmMenuAbrirGrupo(grupo, abrir) {
  document.querySelectorAll('#nav .nav-group').forEach(g => { if (g !== grupo) g.classList.remove('abierto'); });
  if (grupo) grupo.classList.toggle('abierto', abrir);
}

// Abre el grupo de la pantalla activa y deja a la vista su opción
function pmMenuSincronizar(alDesplazar) {
  if (!document.body.classList.contains('lateral')) return;
  const on = document.querySelector('#nav .group-drop .ntab.on');
  const grupo = on ? on.closest('.nav-group') : null;
  if (grupo) pmMenuAbrirGrupo(grupo, true);
  if (alDesplazar) {
    const el = on || document.querySelector('#nav>.ntab.on');
    if (el && el.scrollIntoView) { try { el.scrollIntoView({ block: 'nearest' }); } catch (e) { /* sin scroll */ } }
  }
}

// ── Redefiniciones (pm_app.js las declaró; estas las reemplazan en modo lateral) ──
const _pmToggleGroupOrig = typeof pmToggleGroup === 'function' ? pmToggleGroup : null;
pmToggleGroup = function (btn) {
  if (!document.body.classList.contains('lateral')) { if (_pmToggleGroupOrig) _pmToggleGroupOrig(btn); return; }
  const nav = document.getElementById('nav');
  if (nav && nav.classList.contains('buscando')) return;      // buscando: todo está a la vista
  const grupo = btn.closest('.nav-group');
  pmMenuAbrirGrupo(grupo, !grupo.classList.contains('abierto'));
};
const _pmCloseNavOrig = typeof pmCloseNav === 'function' ? pmCloseNav : null;
pmCloseNav = function () {
  if (!document.body.classList.contains('lateral')) { if (_pmCloseNavOrig) _pmCloseNavOrig(); return; }
  document.getElementById('nav').classList.remove('open');        // el panel del celular se cierra
  const ud = document.getElementById('user-drop'); if (ud) ud.classList.remove('show');
  // en escritorio la barra se queda como está (grupo abierto), para seguir navegando
};
_pmShowTabOrig = typeof showTab === 'function' ? showTab : null;
if (_pmShowTabOrig) {
  showTab = function () {
    const r = _pmShowTabOrig.apply(this, arguments);
    try { pmMenuSincronizar(true); } catch (e) { /* el menú nunca debe romper la navegación */ }
    return r;
  };
}

// ── Modo lateral / superior y barra oculta ──
function pmMenuAplicar() {
  const on = pmMenuLateralOn();
  document.body.classList.toggle('lateral', on);
  let oculto = false;
  try { oculto = localStorage.getItem(PM_MENU_OCULTO) === '1'; } catch (e) { /* sin storage */ }
  document.body.classList.toggle('menu-oculto', on && oculto);
  const b = document.getElementById('btn-menu-modo');
  if (b) b.textContent = on ? '⬆️ Menú superior' : '⬅️ Menú lateral';
  const c = document.getElementById('menu-colapsar');
  if (c) c.setAttribute('aria-label', document.body.classList.contains('menu-oculto') ? 'Mostrar el menú' : 'Ocultar el menú');
  if (on) pmMenuSincronizar(false);
}
function pmMenuToggleModo() {
  try { localStorage.setItem(PM_MENU_KEY, pmMenuLateralOn() ? 'superior' : 'lateral'); } catch (e) { /* sin storage */ }
  pmMenuAplicar();
  const d = document.getElementById('user-drop'); if (d) d.classList.remove('show');
}
function pmMenuColapsar() {
  if (!pmMenuEsEscritorio()) { pmToggleNavPanel(); return; }
  const oculto = document.body.classList.toggle('menu-oculto');
  try { localStorage.setItem(PM_MENU_OCULTO, oculto ? '1' : '0'); } catch (e) { /* sin storage */ }
  pmMenuAplicar();
}

function pmMenuInit() {
  const nav = document.getElementById('nav'); if (!nav) return;
  pmMenuPrepararEtiquetas();
  pmMenuPonerBuscador();
  // botón ☰ para mostrar/ocultar la barra (escritorio)
  const top = document.getElementById('topbar');
  if (top && !document.getElementById('menu-colapsar')) {
    const c = document.createElement('button');
    c.id = 'menu-colapsar'; c.className = 'menu-colapsar'; c.type = 'button'; c.textContent = '☰'; c.title = 'Mostrar / ocultar el menú';
    c.onclick = pmMenuColapsar;
    const atras = document.getElementById('nav-atras');
    top.insertBefore(c, atras ? atras.nextSibling : top.firstChild);
  }
  // opción en el menú de usuario
  const ud = document.getElementById('user-drop');
  if (ud && !document.getElementById('btn-menu-modo')) {
    const b = document.createElement('button');
    b.id = 'btn-menu-modo'; b.type = 'button'; b.onclick = pmMenuToggleModo;
    ud.insertBefore(b, ud.firstChild);
  }
  pmMenuAplicar();
  // Ctrl+K enfoca el buscador
  document.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K') && document.body.classList.contains('lateral')) {
      e.preventDefault();
      if (!pmMenuEsEscritorio()) document.getElementById('nav').classList.add('open');
      else document.body.classList.remove('menu-oculto');
      const i = document.getElementById('nav-search-in'); if (i) { i.focus(); i.select(); }
    }
  });
  window.matchMedia('(min-width:861px)').addEventListener && window.matchMedia('(min-width:861px)').addEventListener('change', () => pmMenuAplicar());
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', pmMenuInit);
else pmMenuInit();
