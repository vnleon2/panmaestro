// pm_impresion.js — todo lo que se imprime lleva referencia y fecha en el nombre del archivo.
// El navegador nombra el PDF con el <title> del documento: aquí se le completa la fecha si no trae una.
(function () {
  const hoy = () => { const d = new Date(), z = n => String(n).padStart(2, '0'); return z(d.getDate()) + '-' + z(d.getMonth() + 1) + '-' + d.getFullYear(); };
  window.pmNombreArchivo = function (titulo) {
    const t = String(titulo || 'Reporte').replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim();
    return /\b20\d\d\b/.test(t) ? t : t + ' del ' + hoy();
  };

  // reportes en ventana aparte: al cerrar el documento se completa su título
  const abrir = window.open;
  window.open = function () {
    const w = abrir.apply(window, arguments);
    try {
      const d = w.document, cerrar = d.close;
      d.close = function () { cerrar.call(d); if (d.title) d.title = window.pmNombreArchivo(d.title); };
    } catch (e) { /* ventana de otro sitio o bloqueada */ }
    return w;
  };

  // «Imprimir» sobre la misma pantalla: el nombre es el de la pantalla abierta
  let antes = null;
  window.addEventListener('beforeprint', () => {
    const t = document.querySelector('.page.on .pg-title');
    if (!t) return;
    antes = document.title;
    document.title = window.pmNombreArchivo(t.textContent.replace(/^[^0-9A-Za-zÁÉÍÓÚÑáéíóúñ]+/, ''));
  });
  window.addEventListener('afterprint', () => { if (antes !== null) { document.title = antes; antes = null; } });
})();
