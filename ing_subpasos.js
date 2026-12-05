// ing_subpasos.js — Ingeniería Industrial · desglose de cada etapa del estándar en subpasos (prefijo isp)
//
// DISEÑO: lógica PURA (sin DOM ni Supabase), para poder probarla en node. La usan ing_estandar.js (editor y lista)
// y costos_hoja.js (anexo de la hoja de estándar).
//
// Un SUBPASO es una acción de manos dentro de una etapa de la ruta: { t: texto, m: min-HH por tanda de la etapa, o: 'm' | 'e' }
//   · m = minutos-hombre que consume el subpaso en UNA tanda de la etapa (la tanda de esa línea de la ruta: kg de masa o piezas).
//   · o = origen del tiempo: 'm' medido/dado por Victor, 'e' estimado (pendiente de cronometrar).
// REGLA: la suma de los subpasos de una etapa = minutos-hombre de la etapa por tanda
//        = (min por tanda + min extra por unidad × tanda) × personas.
// Así la hoja de estándar y la ruta de Costos dicen lo mismo: el paso es la suma de sus subpasos.

const ISP_TOL = 0.011;   // tolerancia de la suma (redondeo a 2 decimales)

function ispR2(n) { return Math.round(n * 100) / 100; }

// min-HH que debe sumar el desglose de una línea de ruta (por tanda de la línea)
function ispEsperado(lin) {
  const q = Number(lin.q_tanda) || 0, tt = Number(lin.t_tanda_min) || 0, tu = Number(lin.t_unidad_min) || 0, pers = Number(lin.personas) || 0;
  return ispR2((tt + tu * q) * pers);
}

function ispSuma(subs) { return ispR2((subs || []).reduce((a, s) => a + (Number(s.m) || 0), 0)); }

// { esp, suma, dif, n, estado: 'vacio' | 'ok' | 'dif' }
function ispEstado(lin, subs) {
  const esp = ispEsperado(lin), suma = ispSuma(subs), n = (subs || []).length;
  const dif = ispR2(suma - esp);
  return { esp, suma, dif, n, estado: !n ? 'vacio' : Math.abs(dif) <= ISP_TOL ? 'ok' : 'dif' };
}

// Reparte `total` entre partes con pesos; la última absorbe el redondeo para que la suma sea exacta
function ispReparto(total, partes) {
  const sw = partes.reduce((a, p) => a + p.w, 0);
  let acum = 0;
  const out = partes.map((p, i) => {
    const m = i === partes.length - 1 ? ispR2(total - acum) : ispR2(total * p.w / sw);
    acum = ispR2(acum + m);
    return { t: p.t, m, o: p.o || 'e' };
  });
  return out.filter(s => s.m > 0);
}

// Contexto del producto para elegir la plantilla
function ispCtx(prod) {
  const nombre = String((prod && prod.nombre) || '');
  const peso = Number(prod && prod.peso_g) || 0;
  const mm = !!(prod && prod.es_masa_madre) || /masa madre/i.test(nombre);
  return {
    nombre, peso, mm,
    molde: /molde/i.test(nombre),
    jamon: /jam[oó]n/i.test(nombre),
    // hogazas, batards y panes de molde de masa madre se rebanan; baguettes, canillas y ciabattas no
    rebana: mm && peso >= 500 && !/(baguette|canilla|ciabatta|barra|andino)/i.test(nombre),
  };
}

// Desglose sugerido para una línea de ruta. `lin` = línea (unidad, q_tanda, t_tanda_min, t_unidad_min, personas),
// `cod` = código de la etapa (ETA-10…), `ctx` = ispCtx(producto). Devuelve subpasos que suman exacto lo esperado.
function ispSugerir(lin, cod, ctx, nombreEtapa) {
  const total = ispEsperado(lin);
  if (!(total > 0)) return [];
  const q = Number(lin.q_tanda) || 0;
  const porPz = lin.unidad === 'pz' && q > 0 ? (Number(lin.t_tanda_min) || 0) / q + (Number(lin.t_unidad_min) || 0) : 0;   // min por pieza de la etapa
  const c = ctx || {};
  let p;
  switch (cod) {
    case 'ETA-10':
      p = c.mm
        ? [{ t: 'Alistar la estación y revisar el levain', w: 20 }, { t: 'Pesar las harinas', w: 30 }, { t: 'Pesar el agua y la sal', w: 20 },
          { t: 'Pesar el levain y los ingredientes menores', w: 20 }, { t: 'Llevar a la batidora y registrar el lote', w: 10 }]
        : [{ t: 'Alistar la estación y los utensilios', w: 20 }, { t: 'Pesar las harinas', w: 25 }, { t: 'Pesar los líquidos', w: 15 },
          { t: 'Pesar sal, levadura y demás ingredientes', w: 25 }, { t: 'Llevar a la batidora y registrar el lote', w: 15 }];
      break;
    case 'ETA-20':
      p = [{ t: 'Cargar la batidora en orden', w: 2 }, { t: 'Vigilar el amasado y ajustar el agua', w: 3 }, { t: 'Descargar la masa y tapar el recipiente', w: 2 }];
      break;
    case 'ETA-30':
      p = (Number(lin.t_tanda_min) || 0) >= 5
        ? [1, 2, 3].map(n => ({ t: `Pliegue ${n} (estirar y doblar la masa)`, w: 1 }))
        : [{ t: 'Revisar el punto y la temperatura de la masa', w: 2 }, { t: 'Tapar y mover el recipiente', w: 1 }];
      break;
    case 'ETA-40': {
      const medido = lin.unidad === 'pz' && Math.abs(porPz - 0.5) < 0.011;   // 10 s porcionar + 20 s preformar (tiempos de Victor)
      p = lin.unidad === 'pz'
        ? [{ t: 'Porcionar y pesar las piezas', w: 1, o: medido ? 'm' : 'e' }, { t: 'Preformar (bolear)', w: 2, o: medido ? 'm' : 'e' }]
        : [{ t: 'Porcionar y pesar las piezas', w: 40 }, { t: 'Preformar (bolear)', w: 60 }];
      break;
    }
    case 'ETA-50':
      p = c.jamon || porPz >= 10
        ? [{ t: 'Porcionar la masa', w: 10 }, { t: 'Estirar la masa', w: 20 }, { t: 'Medir y colocar el relleno', w: 30 }, { t: 'Enrollar y sellar', w: 30 }, { t: 'Acomodar en la bandeja y pincelar', w: 10 }]
        : [{ t: 'Formar y tensar la pieza', w: 2 }, { t: 'Acomodar en cesto, molde o bandeja', w: 1 }];
      break;
    case 'ETA-70':
      p = [{ t: c.molde ? 'Acomodar los moldes en la bandeja y greñar' : 'Preparar las piezas y greñar', w: 35 }, { t: 'Cargar el horno y arrancar el programa', w: 16 },
        { t: 'Vigilar el color y el vapor', w: 27 }, { t: 'Descargar al rack', w: 22 }];
      break;
    case 'ETA-90':
      if (c.peso >= 500) {
        // pan de 500 g o más: 1 pan cada 40 s (embolsar, sellar y etiquetar); en masa madre se rebana: 1,5 min en total (tiempos de Victor)
        p = [];
        if (c.molde) p.push({ t: 'Desmoldar y pasar al rack de enfriado', w: 0.33, o: 'e' });
        if (c.rebana) p.push({ t: 'Rebanar', w: 0.83, o: 'm' });
        p.push({ t: 'Embolsar, sellar y etiquetar', w: 0.67, o: 'm' });
      } else {
        p = [{ t: 'Embolsar y sellar', w: 70 }, { t: 'Etiquetar y acomodar en la caja', w: 30 }];
      }
      break;
    default:
      p = [{ t: nombreEtapa || 'Etapa', w: 1 }];
  }
  return ispReparto(total, p);
}

// Desglose en texto corto, p. ej. "4,00 min (30 s por pieza × 8)": tiempo por pieza de un subpaso en una etapa por pieza
function ispSegPorPieza(lin, m) {
  const q = Number(lin.q_tanda) || 0;
  if (lin.unidad !== 'pz' || !(q > 0) || !(Number(lin.personas) > 0)) return null;
  return (Number(m) || 0) / q * 60;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { ispR2, ispEsperado, ispSuma, ispEstado, ispReparto, ispCtx, ispSugerir, ispSegPorPieza, ISP_TOL };
}
