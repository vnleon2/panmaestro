// ── Tablas en celular ──
// En pantallas angostas las tablas anchas se deslizan de lado dentro de su tarjeta. Aquí las hacemos cómodas:
//  · letra y espacios compactos (CSS en pm_style_v2.css, clase .pm-tscroll),
//  · primera columna fija mientras se desliza (para no perder qué fila es),
//  · un aviso «desliza» que desaparece al primer deslizamiento.
// No cambia datos ni cálculos: solo presentación, y solo en pantallas de hasta 600 px.
(function () {
  const mq = window.matchMedia('(max-width:600px)');
  let obs = null, tmr = null, busy = false;
  function envoltura(t) {
    for (let e = t.parentElement, k = 0; e && k < 4 && !e.classList.contains('page'); e = e.parentElement, k++) {
      const o = getComputedStyle(e).overflowX;
      if (o === 'auto' || o === 'scroll') return e;
    }
    return null;
  }
  function procesar() {
    busy = true;
    try {
      document.querySelectorAll('.page table').forEach(t => {
        if (t.closest('.modal-bg, [data-no-tscroll]')) return;
        const w = envoltura(t); if (!w) return;
        if (w.scrollWidth <= w.clientWidth + 2) { w.classList.remove('pm-tscroll'); return; }
        if (!w.classList.contains('pm-tscroll')) {
          w.classList.add('pm-tscroll');
          if (!window._pmTHint && !w.previousElementSibling?.classList?.contains('pm-thint')) {
            const h = document.createElement('div'); h.className = 'pm-thint'; h.textContent = '↔ Desliza de lado para ver más columnas';
            w.parentNode.insertBefore(h, w);
            w.addEventListener('scroll', () => { window._pmTHint = true; document.querySelectorAll('.pm-thint').forEach(x => x.remove()); }, { passive: true, once: true });
          }
        }
        const c1 = t.querySelector('tbody td, tbody th, thead th');
        t.classList.toggle('pm-t-fija', !(c1 && c1.querySelector('input[type=checkbox],input[type=radio]')));
      });
    } finally { busy = false; }
  }
  function agendar() { if (busy) return; clearTimeout(tmr); tmr = setTimeout(procesar, 250); }
  function activar() {
    if (mq.matches) { if (!obs) { obs = new MutationObserver(agendar); obs.observe(document.body, { childList: true, subtree: true }); } agendar(); }
    else if (obs) { obs.disconnect(); obs = null; document.querySelectorAll('.pm-tscroll').forEach(x => x.classList.remove('pm-tscroll')); document.querySelectorAll('.pm-thint').forEach(x => x.remove()); }
  }
  (mq.addEventListener ? mq.addEventListener('change', activar) : mq.addListener(activar));
  window.addEventListener('resize', agendar);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', activar); else activar();
})();
