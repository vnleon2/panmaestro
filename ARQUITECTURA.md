# Arquitectura de PanMaestro

Documento técnico interno — insumo para el PDF explicativo de PanMaestro.
Describe cómo está armado el proyecto por dentro: módulos, convenciones de
nombres, patrones de sincronización con Supabase, y las decisiones de
diseño detrás de cada uno.

**Actualizado el 26 de julio de 2026**, sobre la línea base v1.0 del
sistema (ver `PanMaestro_Documentacion_v1.0.docx` para la documentación
completa de negocio/base de datos). Esta es la segunda versión de este
documento — reemplaza la escrita justo después de la primera ronda de
auditoría, que ya había quedado desactualizada en varios puntos (ver
sección 9, "Qué cambió desde la versión anterior").

---

## 1. Panorama general

PanMaestro es una SPA (single-page app) de un solo `index.html` que carga
**19** archivos `.js` en un orden fijo, más **2** herramientas standalone
(`labrec.html`, `utilidades.html`) que viven aparte pero comparten la
misma cuenta de Supabase.

No hay build step ni bundler — todo es JavaScript plano cargado con
`<script src="...">`, en el orden en que aparece en `index.html`. Los
19 archivos comparten un espacio de nombres global (`window`): cualquier
función o variable declarada en un módulo es visible para los que se
cargan después. Esto es intencional (permite que `pan.js` llame
funciones de `pm_core.js`, por ejemplo) pero también significa que el
**orden de carga importa** y que dos módulos nunca deben declarar una
función con el mismo nombre.

### Orden de carga (tal como queda en `index.html`)

```
supabase-js (CDN)
pm_db.js       ← capa de acceso a Supabase (fetch + retry)
pm_core.js     ← utilidades compartidas (fechas, dinero, escape HTML, toasts, modales)
dashboard.js
pan.js
galletas.js
comercial.js
produccion.js
reportes.js
gastos.js
costeo.js
gluten_morgen.js
recetario.js
hidratacion.js
maestros.js
catalogo.js
etiquetas.js
etiquetas_hoja.js
etiquetas_lote.js
mercadeo.js
mps.js
mps_ventas.js
mps_balance.js
mps_reporte.js
plan_libre.js
pm_app.js      ← bootstrap: navegación de pestañas + login/sesión (debe ir último)
```

`pm_app.js` va al final a propósito: define `showTab()`, que llama
funciones de *todos* los demás módulos, así que tiene que existir todo
lo demás antes de que se ejecute cualquier navegación.

---

## 2. Convención de prefijos por módulo

Cada módulo tiene un prefijo de función dominante, pensado para poder
adivinar en qué archivo vive una función con solo leer su nombre. En la
práctica **no es perfecto** — hay excepciones documentadas abajo.

| Archivo             | Prefijo(s) dominante(s)      | Qué maneja |
|----------------------|-------------------------------|------------|
| `dashboard.js`       | `dash`                        | Panel principal, resumen del día |
| `pan.js`             | `pp`                           | **Pedidos** de pan (no el catálogo de tipos de pan) |
| `galletas.js`        | `pg`                           | **Pedidos** de galletas (no el catálogo) |
| `restaurante.js`     | `rest`                         | **Catálogo** «Tipos restaurante» (categoría Comida: hallacas, platos): clon del maestro de galletas — tabla `productos_terminados` con `tipo='restaurante'`, códigos `C001…`, receta BOM, categoría de Mercadeo `COMI`. No tiene pedidos propios: sus productos se piden en Pan y Comercial (ver sección 12) |
| `comercial.js`       | `pc`, `lc`                     | Pedidos comerciales (`pc`); modal de línea de pedido comercial (`lc`) |
| `toma_rapida.js`     | `tr`                           | **Toma rápida** de pedidos (Pedidos → ⚡): pantalla grande para un agente, sin precios; cliente por teléfono o nombre libre; crea un pedido de Pan con el mismo patrón de `pan.js` y no modifica ningún módulo existente |
| `produccion.js`      | `prod`, `lote`                 | Plan de producción diario/semanal (`prod`); lotes de producción (`lote`) |
| `reportes.js`        | `rep`, `doc`, `contable`        | Reportes generales (`rep`); notas/facturas imprimibles (`doc`); conciliación pedidos↔ventas (`contable`) |
| `gastos.js`          | `gasto`                        | Registro de gastos |
| `costeo.js`          | `cv`, `mr`, `rec`, `rsc`, `ing` | Vista de costeo (`cv`); formulario Maestro de Recetas (`mr`); CRUD de recetas (`rec`); calculadora de sub-recetas (`rsc`); lectura de ingredientes para costeo (`ing`) |
| `gluten_morgen.js`   | `gm`, `personal`                | Importar/gestionar recetas de Gluten Morgen (`gm`); parser de Recetas Personales (`personal`) |
| `recetario.js`       | `recetario`                    | Vista de recetario para producción (cálculo por unidades) |
| `hidratacion.js`     | `hid`, `gm` (⚠️ ver nota)        | Calculadora de hidratación/DDT (`hid`); **también** el recetario-visor de Gluten Morgen (`gmRecetario*`) |
| `maestros.js`        | `pan`, `gall`, `ing`, `est`      | **Catálogo** de tipos de pan/galleta (⚠️ ver nota) y CRUD de ingredientes/estados |
| `catalogo.js`        | `cat`                           | Fotos de catálogo (Supabase Storage) |
| `etiquetas.js`       | `et`                            | Impresión de etiquetas de producto (integrada como pestaña propia — antes standalone) |
| `etiquetas_lote.js`  | `etl`                           | Etiquetas en lote: lista con tick, tipo (individual 7×4 / hoja carta) y cantidad por producto; imprime todo de una vez. Usa `etEtiquetaHtml` (etiquetas.js) y `ethContenido`/`ethEtiqueta` (etiquetas_hoja.js) |
| `mercadeo.js`        | `mkt`                           | Categorías, estilos y atributos de producto — módulo de marketing (ver sección 7) |
| `mps.js`             | `mps`                           | MPS (plan maestro de producción): hoja de estimado por pan y canal, calendario de entregas (ver sección 11) |
| `mps_balance.js`     | `mpb`                           | MPS: balance diario de inventario por pan (solo lectura; ver sección 11) |
| `mps_reporte.js`     | `mpr`                           | MPS: reporte del mes por pan (estimado, venta, producción, inventarios, falta producir); imprime y copia a Excel (solo lectura) |
| `mps_ventas.js`      | `mpv`                           | MPS: ventas reales por día/pan/canal, cargadas desde pedidos (tabla `mps_venta_real`, ver sección 11) |
| `plan_libre.js`      | `plan`, `cli`, `cp`              | Plan libre (`plan`); clientes (`cli`); precios especiales por cliente (`cp`) |
| `pm_core.js`         | `pm`                            | Utilidades compartidas: fechas, dinero, escape HTML, toasts, modales genéricos |
| `pm_db.js`           | `pmDB.*` (objeto, no prefijo suelto) | Toda la comunicación con Supabase |
| `pm_app.js`          | `showTab`, `pm*`                | Navegación de pestañas + login/sesión |

### ⚠️ Dos advertencias importantes de nomenclatura

**"pan" significa dos cosas distintas según el archivo.** En `pan.js`,
el prefijo `pp` (de "pedidos de pan") maneja los **pedidos** de clientes.
En `maestros.js`, funciones como `panAdd`/`panRender`/`panEdit` manejan
el **catálogo** de tipos de pan (nombre, precio, receta vinculada) — es
otra tabla (`productos_terminados`), otra pantalla, otro propósito.

**Hay dos cosas llamadas "gm".** `gluten_morgen.js` (prefijo `gm`)
maneja la importación y gestión de la biblioteca de recetas de Gluten
Morgen. Pero `hidratacion.js` también tiene funciones `gmRecetario*`
que son un **visor/escalador** de esas mismas recetas, usado desde la
pestaña de Hidratación.

---

## 3. Patrón de sincronización con Supabase

Todos los módulos de pedidos comparten hoy **un solo patrón**: local-first
con dual-write. Esto cambió desde la versión anterior de este documento
(ver sección 9) — Comercial se reescribió para dejar de ser la excepción.

### 3.1 Local-first con dual-write (`pan.js`, `galletas.js`, `comercial.js`)

El pedido se crea **al instante** en un array local (`G.pedidosPan`,
`G.pedidosGalletas`, `G.pedidosCom`), se guarda en `localStorage` vía
`pmSave()`, y la UI responde de inmediato sin esperar a Supabase. La
escritura a Supabase pasa en segundo plano:

```js
newPed._sbCreatePromise = pmDB.pedidos.crear({...})
  .then(rows => { if (rows?.[0]) newPed._sbId = rows[0].id; return rows; })
  .catch(e => { ... });
```

La promesa se guarda en el propio objeto (`_sbCreatePromise`). Si el
usuario agrega una línea al pedido *antes* de que esa promesa resuelva,
la función que agrega la línea espera (`await ped._sbCreatePromise`)
antes de intentar escribir la línea a Supabase.

**Comercial** (reescrito en el Punto 7 de la auditoría de julio 2026)
sigue exactamente este mismo patrón, con una particularidad: el número
de pedido (correlativo) no se puede asignar offline — se muestra
"⏳ pendiente" hasta sincronizar. También cachea clientes y precios
especiales localmente (`G.clientesCache`, `G.preciosClienteCache`),
algo que antes solo vivía en memoria y se perdía al recargar.

### 3.2 Híbrido (`costeo.js` / recetas)

Las recetas se cargan una vez a un caché (`_sbCosteoCargar()` →
`_sbRecCache`), se editan sobre la copia local (`G.recetas`), y al
guardar se escribe primero local (instantáneo) y después se dispara la
escritura a Supabase — parecido al patrón anterior, pero sin el
mecanismo de `_sbCreatePromise` para encadenar operaciones dependientes.
Este es el único módulo con optimistic locking real (ver sección 6).

### 3.3 Mayormente síncrono (Producción, Gastos, Maestros, Plan Libre, Mercadeo)

Piden y escriben contra Supabase en el momento, con algo de caché en
memoria (no persistente entre recargas). Mercadeo es un caso particular:
al ser una pantalla de administración de catálogo (no de punto de venta),
deliberadamente no usa `G`/`pmSave()` en absoluto — cada cambio se
guarda directo contra Supabase, sin capa offline (ver sección 7).

### ¿Cuál se usa dónde?

| Módulo | Patrón |
|---|---|
| Pan, Galletas, Comercial | Local-first + dual-write (`_sbCreatePromise`) |
| Costeo/Recetas | Híbrido — local-first sin `_sbCreatePromise`, con optimistic locking |
| Producción, Gastos, Maestros, Plan Libre | Mayormente síncrono contra Supabase, con caché en memoria |
| Mercadeo | Síncrono puro, sin caché local ni `G`/`pmSave()` (a propósito) |

---

## 4. Capa de acceso a datos: `pm_db.js`

Todo el proyecto habla con Supabase a través de un único punto de
entrada, el objeto global `pmDB`. Nunca se llama `fetch()` directo
fuera de este archivo.

- **Métodos genéricos**: `get`, `getById`, `insert`, `update`,
  `updateWhere`, `softDelete`, `hardDelete`, `upsert`.
- **Métodos de dominio**: agrupados por tabla (`pmDB.pedidos.crear()`,
  `pmDB.recetas.editar()`, etc.) — son atajos sobre los genéricos.
  `mercadeo.js` es el único módulo que **no** usa métodos de dominio
  propios — llama los genéricos directo (`pmDB.get('categorias', ...)`,
  etc.), a propósito, para no tener que tocar `pm_db.js` (ver sección 7).
- **Autenticación**: usa el JWT de sesión del usuario logueado si existe
  (`_getToken()`), con la clave pública ("publishable key") como
  respaldo si no hay sesión activa — RLS bloquea igual sin sesión válida
  en todas las tablas salvo la lectura de `catalogo_fotos`.
- **Retry/backoff**: toda petición pasa por `_fetch()`, que reintenta
  hasta 2 veces con espera creciente (400ms, 1200ms). Lecturas (`GET`)
  reintentan tanto en fallas de red como en errores 5xx del servidor.
  Escrituras (`POST`/`PATCH`/`DELETE`) **solo** reintentan si la
  petición nunca llegó a tocar el servidor.
- **`disponible()`**: refleja si la última petición pudo conectar. Se
  marca `false` en una falla de red pura y se recupera solo en la
  siguiente escritura/lectura exitosa.

---

## 5. Seguridad

- **RLS (Row Level Security)**: las **22** tablas de Supabase tienen
  RLS activo, confirmado por consulta en vivo a `pg_catalog` (no solo
  por revisión de código) el 26 de julio de 2026. 21 tablas usan la
  política `auth_only` (todo bloqueado sin sesión); `catalogo_fotos`
  tiene además una política de lectura pública, para el futuro sitio de
  pedidos online. Pendiente conocido: `productos_terminados` también
  va a necesitar SELECT público cuando se construya ese sitio.
- **Escape de HTML**: `pmEsc()` en `pm_core.js` escapa `& < > " '`.
  Aplicada en `pan.js`, `galletas.js` y `comercial.js` sobre todo texto
  que un cliente pudiera escribir antes de insertarlo vía `innerHTML`.
  Sigue sin aplicarse en el resto del proyecto — riesgo bajo porque son
  datos que el propio Victor escribe, no clientes externos.
- **Login en herramientas standalone**: `labrec.html` comparte la misma
  cuenta de Supabase Auth que `index.html`. `etiquetas_producto.html` y
  `consultarecetas.html` ya no existen — se integraron/descartaron (ver
  sección 9).
- **Gobernanza del repositorio**: la rama `main` en GitHub está
  protegida contra borrado y force-push (julio 2026) — sin exigir
  revisión de Pull Request, porque el flujo de trabajo es de un único
  desarrollador subiendo directo por la interfaz web.

---

## 6. Optimistic locking

Para detectar cuando dos dispositivos/pestañas editan el mismo registro
al mismo tiempo:

- Las tablas `recetas`, `ingredientes`, `productos_terminados` y
  `clientes` tienen una columna `updated_at` con un trigger de Postgres
  que la actualiza sola en cada `UPDATE`.
- `pmMostrarConflicto(mensaje, onRecargar, onSobrescribir)` en
  `pm_core.js` es el helper genérico reutilizable — abre un modal
  (`#m-conflicto` en `index.html`) con dos botones: Recargar (descarta
  lo escrito y trae la versión más reciente) o Sobrescribir (acepta la
  base nueva y guarda igual lo propio).

**Cobertura — ya completa en las 4 áreas planeadas:**

| Área | Módulo | Funciones |
|---|---|---|
| Recetas | `costeo.js` | `recEditar()` / `recSave()` — piloto original |
| Ingredientes | `maestros.js` | `ingEdit()` / `ingEditSave()` |
| Tipos de pan | `maestros.js` | `panEdit()` / `panEditSave()` |
| Tipos de galleta | `maestros.js` | `gallEdit()` |
| Clientes | `plan_libre.js` | `cliEditar()` / `cliSave()` |

Pendiente: probar el conflicto real (mismo registro editado en dos
pestañas a la vez) en los 4 casos nuevos — el mecanismo está
implementado y revisado, falta forzarlo en producción.

---

## 7. Módulo de Mercadeo (nuevo, julio 2026)

Categorías, estilos y atributos de producto — pensado como un módulo de
**marketing/surtido**, deliberadamente separado del núcleo operacional
de PanMaestro (visión a futuro: parte de un ERP más grande donde
Marketing es un módulo aparte).

**Regla de diseño estricta**: cero columnas nuevas en
`productos_terminados`. Todo vive en 6 tablas satélite:

- `categorias` + `producto_categoria` (relación 1:1 — un producto tiene
  una sola categoría).
- `estilos` + `producto_estilo` (relación 1:1 — un producto tiene un
  solo estilo, o ninguno).
- `atributos` + `producto_atributo` (relación muchos-a-muchos — un
  producto puede tener varios atributos a la vez, ej. sin gluten *y*
  vegano).

`es_masa_madre` (columna booleana en `productos_terminados`) es la
única excepción — es legado de antes de este módulo y se dejó como está,
no se migró a la tabla `atributos`.

`mercadeo.js` es el único módulo que no usa `G`/`pmSave()` en absoluto
(no necesita caché offline para una pantalla de administración de
catálogo) y el único que no tiene métodos de dominio propios en
`pm_db.js` — usa los genéricos directo. Si se borra el archivo, el botón
del menú y las 6 tablas, el resto de PanMaestro queda exactamente igual
que antes de que existiera.

**Nota operativa para quien vuelva a correr las migraciones**: después
de crear una tabla nueva vía el SQL Editor de Supabase (en vez de sus
migraciones propias), PostgREST puede tardar en darse cuenta —
error típico `PGRST205 "Could not find the table ... in the schema
cache"`. Se resuelve con `NOTIFY pgrst, 'reload schema';`.

---

## 8. Convenciones y decisiones de diseño notables

- **Fechas en hora local, no UTC**: `pmHoy()` arma la fecha con
  `getFullYear/getMonth/getDate` en vez de
  `new Date().toISOString().slice(0,10)`, porque este último convierte a
  UTC y en Costa Rica (UTC-6) eso corría la fecha al día siguiente entre
  las 6pm y medianoche.
- **Sub-recetas y addons referencian por código estable** (`R-0008`),
  no por id local (`Date.now()`).
- **Addon como ingrediente directo**: un relleno/cobertura puede ser
  `{tipo, ingrediente, ingredientId?, gPorUnidad, label}` en vez de
  `{tipo, recId, ...}` (una u otra, nunca ambas). Se costea con el precio/g
  del ingrediente, sin merma (igual que los addons de subreceta). Lo leen
  `pmCostoReceta`, Recetario, Explosión, Simulador y Etiquetas vía
  `pmAddonIng()`. Las líneas viejas con `recId` no cambian.
- **Códigos de receta nunca se reciclan**: `_pmNextRecCode()` toma el
  número más alto que exista (local + Supabase) y suma 1.
- **El código de una receta se bloquea al editar** (no al crear).
- **Comparaciones de id a prueba de tipo**: en `comercial.js` y
  `reportes.js`, las comparaciones de id de pedido usan
  `String(x.id) === String(y.id)` en vez de `===` directo — `pmId()`
  devuelve número, pero los `onclick` generados en HTML y los `<select>`
  siempre entregan string, y `número === texto` es siempre falso en JS.

---

## 9. Qué cambió desde la versión anterior de este documento

Esta es la segunda versión de `ARQUITECTURA.md`. Cambios principales
desde la primera (escrita justo después de la auditoría técnica, antes
del Punto 7 en adelante):

- **Comercial reescrito** — pasó de "Supabase-primario, síncrono, sin
  caché, no funciona offline" a local-first + dual-write, igual que
  Pan/Galletas (sección 3).
- **Optimistic locking extendido** — de "solo Recetas, piloto" a los 4
  módulos completos (sección 6).
- **Etiquetas integrada** — `etiquetas_producto.html` (standalone) se
  convirtió en `etiquetas.js`, pestaña propia dentro de PanMaestro.
- **Consulta Recetas descartada** — `consultarecetas.html` se eliminó
  por completo, era redundante con Recetario.
- **Menú rediseñado** — de 13 pestañas en fila plana a 6 grupos con
  dropdown en escritorio y menú hamburguesa en celular.
- **Módulo de Mercadeo agregado** — categorías/estilos/atributos de
  producto (sección 7), nuevo.
- **RLS verificado en vivo** — antes se documentaba por revisión de
  código; ahora está confirmado por consulta SQL directa a Supabase.
- **Gobernanza de repositorio** — rama `main` protegida, limpieza de
  Pull Requests obsoletas.
- **Versión 1.0 establecida** — ver
  `PanMaestro_Documentacion_v1.0.docx` para la documentación completa
  de negocio y base de datos (este archivo se enfoca solo en
  arquitectura técnica).

---

## 10. Deuda técnica conocida (a julio 2026)

- `pmEsc()` no aplicada fuera de pan/galletas/comercial — riesgo bajo,
  son datos propios de Victor, no de clientes externos.
- Optimistic locking implementado en los 4 módulos planeados, pero sin
  probar un conflicto real todavía en producción.
- `_sbProdMap` (código↔uuid de producto) vive solo en memoria, no
  persiste — una línea agregada 100% offline sin haber tenido conexión
  ni una vez en la sesión no puede sincronizar el producto hasta
  recuperar señal.
- Sin dump completo y versionado del esquema de base de datos en el
  repo — solo migraciones parciales (`gm_raw_schema_1.sql`,
  `sql_updated_at.sql`, `sql_categorias.sql`, `sql_estilos.sql`,
  `sql_atributos.sql`). El esquema completo de las 22 tablas vive en
  `PanMaestro_Documentacion_v1.0.docx`, no en un `.sql` único.
- Sin configuración de ESLint más allá de la básica agregada en julio
  2026 (reglas mínimas: variables sin usar, bloques vacíos, `==` vs
  `===` — sin `no-undef` porque el proyecto depende de globals
  compartidos entre archivos sin módulos ES).

---

## 11. Módulo MPS — plan maestro de producción (entrega 1, oct 2026)

Plan mensual de producción a nivel de **producto × canal**, por encima
del plan del día de Producción. Cadena objetivo: pedidos y estimado →
**MPS** → plan del día → orden de producción → variaciones. Los pedidos
no disparan la producción: consumen del estimado (los pedidos son parte
del estimado, no se suman a él).

**Entrega 1 (esta):** hoja de estimado + calendario de entregas.
- Hoja tipo Excel (`mps.js`): una fila por pan activo (tipo `pan`), columnas
  Comercial / Doméstico / Feria (unidades del mes) e inventario inicial;
  calcula total y kilos netos (unidades × `peso_g` del producto). Navegación
  con Enter/flechas/Tab y pegado de bloques desde Excel (orden de columnas:
  Comercial · Doméstico · Feria · Inv. inicial). Guardado por celda, en cola
  (una escritura a la vez), con `upsert` sobre `on_conflict`.
- Calendario por canal (`mps_calendario`: comercial mar/sáb, doméstico
  jue/sáb, feria vie — editable) y excepciones/feriados (`mps_excepciones`).
  De ahí salen los "días de entrega del mes" de cada canal.
- Estado del mes: borrador / aprobado (aprobado bloquea la hoja).

**Tablas propias** (`sql_mps.sql`, RLS auth_only, sin tocar tablas
existentes): `mps_periodos`, `mps_estimado`, `mps_inventario`,
`mps_calendario`, `mps_excepciones`. Deshacer todo: `drop table` de las 5.
`dia_semana` usa la convención de JavaScript (0 = domingo … 6 = sábado).

Como Mercadeo, no usa `G`/`pmSave()` ni agrega nada a `pm_db.js`; el
período del mes se crea en Supabase recién cuando se guarda la primera
celda.

**Entrega 2a: ventas reales** (`mps_ventas.js`, tabla `mps_venta_real`,
`sql_mps_ventas.sql`). Una fila por día × pan × canal. El botón "Traer ventas
de pedidos" lee `pedidos` (tipo pan → doméstico, comercial → comercial) y
`pedido_lineas`, ubica cada pedido en su día de entrega (`fecha_entrega`, si no
la fecha de toma), cuenta todo pedido no anulado y solo hasta hoy, y muestra
una vista previa antes de guardar. Filas con origen `manual` (feria,
correcciones) nunca se pisan. Límite: solo pedidos ya sincronizados a Supabase.

**Entrega 2b: balance diario** (`mps_balance.js`, solo lectura, sin tablas
nuevas). Por pan y por día del mes: estimado repartido entre los días de
entrega de cada canal (unidades enteras), pedidos comprometidos, venta real,
"venta usada", producción e inventario final (= anterior + producción − venta).
Día cerrado (anterior a hoy o con venta real) usa lo real, 0 si no hay filas;
día abierto o futuro usa, por canal, el mayor entre estimado y pedidos. La
producción se lee de `plan_produccion` (filas `pedido` + `libre`, sumadas).
En días cerrados, si el plan no tiene producción que cubra lo vendido, se asume
que se produjo lo vendido ("producción asumida", en cursiva): así el pasado sin
producción cargada no arrastra negativos falsos. Inventario negativo en rojo
(solo queda en días abiertos/futuros = lo que hay que producir) y listado de alertas arriba.
**Previsión por día** (`mps_prevision`, `sql_mps_prevision.sql`, opcional): para
un día y canal concretos reemplaza al estimado repartido (ej. "el viernes 4
hogazas en la feria"); los pedidos siguen contando si superan la previsión.
Si la tabla no existe el balance funciona igual y avisa. Mover producción se
sigue haciendo en Producción/Plan Libre.

**Entrega 2c: "Producir lo que falta"** (en `mps_balance.js`, sin tablas nuevas).
Botón en el balance: calcula por pan cuánto sumar al plan de cada día (desde hoy)
para que el inventario no baje de cero, muestra vista previa con kilos y, al
confirmar, ESCRIBE en `plan_produccion` como tipo `pedido` (el de la pantalla
Producción, que relee Supabase al abrir el día). No usa `libre`: Plan Libre vive
en el navegador y al guardar borraría lo escrito. Suma a la fila `pedido` del
día/pan si existe (UPDATE por id) o crea una; nunca baja ni borra. Produce el
mismo día en que aparece el faltante. Es idempotente: una segunda pasada no falta nada.

**Reporte del mes** (`mps_reporte.js`, solo lectura): una fila por pan con
estimado (comercial/doméstico/feria/total), venta real a hoy, venta prevista del
resto del mes, % del estimado, producción planeada y asumida, inventario inicial y
final, lo que falta producir y kilos netos, con aviso ("Falta producir N" / "Sin
estimado"). Reutiliza el cálculo del balance; se imprime y se copia a Excel.

**Pendiente (entregas siguientes):** chequeo de capacidad contra Costos
(`costos_capacidad.js`) y reporte estimado vs real por día de semana.

---

## 12. Cartera de clientes desde cotización (nov 2026)

`cartera.js` (prefijo `car*`, sub-pestaña **💼 Cartera de clientes** de Mercadeo y
ventas) convierte una cotización emitida en la cartera de un cliente comercial.
La cartera NO es una tabla nueva: es `precios_cliente`, la misma que ya lee el
pedido comercial (`comercial.js`).

- Por línea de la cotización se escribe: `precio_especial` = precio neto,
  `descuento_pct` = 0 (⚠️ `comercial.js` aplica `descuento_pct` ENCIMA de
  `precio_especial`; cargar el 20 % otra vez sería doble descuento),
  `precio_full` = precio al público cotizado a ese cliente (distinto al del
  maestro), `descuento_cotizado_pct` (informativo), `cotizacion_id` (origen),
  `fecha_desde/fecha_hasta` = fecha de la cotización y su vencimiento.
- Vigencia heredada: `comercial.js` ignora las líneas con `fecha_hasta` vencida
  (avisa con un toast); las sin `fecha_hasta` (cargadas a mano) no vencen.
- Una carga nueva reemplaza línea por línea (clave: cliente + producto + escala
  `comercial`); lo que la cotización no trae queda igual. Vista previa antes de
  cargar; botón «💼 Cargar a cartera» en la cotización emitida.
- Depende de `cotizador.js` (`_cotN`, `_cotFmt`, `_cotFecha`, `_cotVence`).
- SQL: `sql_cartera_cotizacion.sql` (3 columnas nuevas en `precios_cliente`).
- Nunca modifica el precio del maestro de panes.

---

## 13. Varias presentaciones de un mismo producto (nov 2026)

`presentaciones.js` (prefijo `prs*`) crea de un golpe varias presentaciones (pesos)
de un mismo pan o galleta. **No cambia la base de datos**: cada presentación sigue
siendo un producto de `productos_terminados` con su propio código (P0xx / G0xx); el
nombre guardado es solo el nombre base y el peso va en `peso_g` (la app arma
«Nombre 600 g», ver `pmNombreProd`). Una «familia» es el conjunto de productos con
el mismo nombre base (ej. Pan Masa Madre Tartine: P013, P063, P071, P001).

- Entradas: botón «＋ Presentaciones» del formulario de agregar (arrastra lo ya
  escrito) y botón «＋» en cada fila de la lista (agrega un tamaño a un producto
  existente, con nombre y receta ya puestos).
- Receta compartida por defecto; precio sugerido proporcional a los gramos de la
  primera presentación (o de una ya existente), redondeado a ₡50 y editable.
- Códigos consecutivos calculados una sola vez mirando lo local y `_sbProdMap`.
- Bloquea peso repetido y peso ya existente en la familia. Si Supabase falla en
  alguna fila, avisa cuáles quedaron solo locales.

## Ingeniería Industrial (ing_estandar.js, ing_subpasos.js, ing_horno.js)

Módulo independiente (SQL: `sql_ingenieria.sql` y `sql_ingenieria_subpasos.sql`; tablas `ing_programa_horno`, `ing_estandar`, `ing_estandar_etapa`; prefijos `ies`, `isp` e `ihr`).
- **Creación de estándar**: por producto, versiones borrador/vigente/archivado (un solo vigente). El estándar es la fuente de los tiempos. **Única vía a la ruta**: el botón «✅ Aprobar y aplicar a la ruta» (`iesAprobar`) deja el estándar vigente, graba `aprobado_por/aprobado_cod/aprobado_en` y reescribe `cost_rutas`/`cost_ruta_etapas`. Solo aprueban los usuarios de `app_aprobadores` (código de usuario por `user_id` de Supabase Auth). Un trigger (`ing_estandar_exige_aprobacion`, `sql_ingenieria_aprobacion.sql`) impide un vigente sin aprobación; un estándar aprobado no se edita (se clona como nueva versión). En Costos → Etapas y rutas las rutas son de solo lectura (`_cstRutBloqueada`, también el importador de rutas). Costos crea el pan (código y nombre); Ingeniería Industrial le hace el estándar.
- **Subpasos** (`ing_subpasos.js`, columna `subpasos` jsonb de `ing_estandar_etapa`): cada etapa se desglosa en acciones (a, b, c…) `{t, m (min-HH por tanda de la etapa), o: 'm' medido | 'e' estimado}`. REGLA: la suma de los subpasos = (min por tanda + min extra × tanda) × personas de la etapa; el editor y la lista avisan si no cuadra. `ispSugerir` arma el desglose por plantillas de etapa (suma exacta). La lista también marca si el estándar vigente coincide con la ruta de Costos (`iesCoincideRuta`).
- **Libro de estándar**: es la hoja de estándares de `costos_hoja.js`; `cstHojaDatos(p, lote, over)` acepta una ruta alternativa (`over`) y un programa de horneado. Lleva un **Anexo** con el detalle de cada operación en subpasos (de `ing_estandar_etapa.subpasos`; si la hoja parte de la ruta de Costos, toma los del estándar vigente por posición y etapa) y avisa si algún desglose no suma el tiempo de su etapa.
- **Programas de horneado** (UNOX): nombre + fases en JSON (fase 0 precalentamiento; pasos con h/m/s, temperatura, vapor, ventilador 0/1/2). Cómo se pasa al horno queda por definir.

## Reorganización del menú por dueño del dato (nov 2026)

Solo cambia el menú (index.html); no se tocan tablas ni pantallas. Regla: cada dato tiene un dueño y los demás módulos lo consultan.
- **Mercadeo**: Producto (Etiquetas, Empaques), Plaza (Tienda web), Ventas (Budget de ventas; luego rolling forecast).
- **Ingeniería Industrial**: fija estándares (Creación de estándar, Programas de horneado, Etapas y rutas). Capacidad pasará aquí al final.
- **Producción**: MPS (incluye el Presupuesto de producción a 12 meses), Órdenes, Programa semanal, MRP futuro.
- **Finanzas** (antes Costos): Módulo de presupuesto (consulta) y Módulo de costos; se nutre de los estándares de Ing. Industrial y del presupuesto de Ventas.

## MPS toma la demanda del rolling forecast (entrega 1)
- El forecast es de Ventas; el MPS solo lo consulta (`mpfDemandaMes(ym)` en `mps_forecast.js`: real si el mes pasó, si no forecast corregido o budget).
- Hoja «Estimado del mes»: columna **Forecast** (manda el total del mes), **Sin repartir** (forecast − canales), **A producir** (demanda − inventario inicial).
- Mes borrador: la demanda es el forecast; mes aprobado: manda lo aprobado y no se mueve (aviso si el forecast cambió).
- «Repartir el forecast»: suma exacta por canal (mayor resto); respeta la proporción ya escrita, si no usa la mezcla real del pan de los últimos 3 meses cerrados, si no la mezcla general.
- Sin tablas nuevas.

## MPS proyectado a 12 meses (`mps_proyectado.js`, prefijo `mpp`)
- Pestaña «MPS 12 meses» del MPS. Solo lectura, sin tablas nuevas: parte del rolling forecast (`mpfUnidades`).
- Política: inventario final = N días (por defecto 2) de la demanda del mes siguiente (forecast ÷ días de ese mes × N). Producción = demanda + objetivo − inventario inicial (≥ 0); el inventario final real es el inicial del mes que sigue.
- Mes en curso: inventario inicial de la hoja del MPS; si está aprobado, su demanda es lo aprobado.
- Kg y capacidad usada con `cstBudCalcular` sobre la producción.

## Equipos y capacidad de planta + plan de capacidad del MPS
- Ing. Industrial → «Equipos y capacidad» (`ing_equipos.js`, prefijo `iqp`, `sql_ingenieria_equipos.sql`): tabla `ing_equipo` (horno, batidora… con cantidad, horas útiles/día, capacidad por tanda) y `ing_etapa_equipo` (qué equipo usa cada etapa; si no se indica se sugiere por nombre: amasado → batidora, horneado → horno). Sin las tablas funciona con equipos de partida de solo lectura.
- MPS → pestaña «🏭 Capacidad» (`mps_capacidad.js`, prefijo `mpc`): carga = producción del MPS de 12 meses × horas por pieza del estándar (minutos de reloj por etapa en su equipo; gente = minutos × personas); capacidad = cantidad × horas/día × días operativos (lunes–sábado menos feriados de `mps_excepciones` sin canal); gente = HH de la nómina de Costos (producción + ociosa). Muestra uso por recurso y mes, cuello de botella, factible o no, horas que faltan y detalle por pan. Solo lectura.
- `mps_proyectado.js` expone `mppAsegurar()` y `mppPlan()` para que otros módulos usen la producción proyectada.

## Presupuesto maestro (`presupuesto_maestro.js`, prefijo `pbm`)
- Finanzas → Módulo de presupuesto → «Presupuesto maestro»: índice de consulta, sin datos ni tablas. Lista en orden (ventas, producción, materiales, compras, mano de obra, gastos de fábrica/venta/mercadeo/administración, distribución física, inversiones, estado de resultados, flujo de caja, balance) con su fuente, su estado (disponible / parcial / por programar) y el botón que abre el detalle.
- Por programar: distribución física (transporte = gasto de venta; bodegaje = gasto de fábrica, como centro de costos propio), calendario de inversiones, flujo de caja (ventas al contado) y balance. Después se mostrará la matriz de 12 meses de cada renglón y se definirá cómo se alimentan.

### Pedido → Hoja del panadero → Orden de producción (op_pedidos)
- Tabla `op_pedidos` (sql_op_pedidos.sql): cada fila = una OP cubre N unidades de un pan de un pedido (`pedido_tipo` P = tabla pedidos, R = promocional). Muchos a muchos.
- «Pedidos por producir» pasa los pedidos de origen a la hoja (`ped` dentro de cada fila de `hjp_hojas_dia.filas`); al emitir las OP, `hjpAsignarPedidos` reparte las unidades de cada OP entre esos pedidos (por fecha de entrega) y `_hjpGrabarEnlaces` las graba.
- El listado descuenta lo cubierto por OP **terminadas** (las emitidas/en proceso salen con «en OP-xxxx»; las anuladas no cuentan). Lo que una OP rinde de más que los pedidos ligados es «a inventario» (unidades producidas − ligadas), visible en Órdenes de producción, columna «Para pedidos».

### Ventas · Portafolio de clientes (portafolio_clientes.js, prefijo pfc)
- Pantalla `pg-portafolio-cli` en Mercadeo → Ventas. Es una vista de `precios_cliente` (la misma tabla del maestro de clientes y de los pedidos comerciales): buscar cliente (solo comerciales por defecto), ver lo asignado, agregar / editar (precio especial, descuento %, vence) / quitar (activo = false) e imprimir en carta.
- Precio cliente = (precio especial o precio lista del maestro) × (1 − desc %), la misma cuenta de `pcOpenLinea`. Al guardar se refresca `_sbPreciosClienteCargar` para que los pedidos vean el cambio.
- Vista **Rentabilidad** (`rentabilidad_cliente.js`, prefijo `rcl`): segunda vista del cliente elegido. Bloque 1 = portafolio vigente con precio venta del cliente (especial o lista), desc., precio PanMaestro, costo de la receta actual (`pmCostoPorGramo` × peso), utilidad y margen (verde ≥ 40 %). Bloque 2 = ventas reales del cliente por rango de fechas (entrega o toma, solo pagados opcional) con el precio congelado de cada pedido. Agrupado por categoría de mercadeo; por código o A→Z; imprime en carta horizontal. Solo lectura.

### Precios congelados en pedidos (sql_precios_congelados.sql)
- El monto de un pedido ya hecho (y su factura) no cambia al cambiar el catálogo o el portafolio: cada línea guarda su precio (`pedido_lineas.precio_applied` ⇄ `l.precio` local). `pmSubtotalPan/Gall`, la emisión de factura y los reportes usan `pmPrecioLineaPan/Gall(l)`; el precio de catálogo solo es respaldo de líneas viejas sin precio. Editar una línea solo la reprecia si cambia el producto.
- SQL (pendiente de aplicar en producción hasta el visto bueno del servidor): `pedidos.total` de Pan/Galleta se completa y se mantiene por trigger, y un candado impide cambiar `precio_applied` de un pedido con factura emitida.

## Políticas y parámetros del presupuesto (presupuesto_parametros.js, prefijo `ppp`)
- Pantalla `pg-pres-param` en Finanzas → Módulo de presupuesto. SQL: `sql_presupuesto_parametros.sql` (`pres_revision`, `pres_review_prog`, `pres_precio_mp`, `pres_politica`, `pres_politica_mp`).
- **Budget review**: constancia de versiones por año (V1 original, V2…), con componentes revisados, mes desde el que rige y nota. La decisión es gerencial: el sistema no valida ni aprueba. Anular conserva el número y el motivo. Calendario de reviews programadas. (Todavía no copia ni congela las matrices: eso va en la siguiente entrega.)
- **Precios de materias primas por trimestre** (`pres_precio_mp`): precio y cantidad en gramos, como el maestro de ingredientes. `pppCpgMes(nombre, 'AAAA-MM', cpgMaestro)` devuelve el ₡/g del trimestre del mes; si no hay, el último trimestre fijado (hasta 8 atrás); si no, el del maestro. Lo usa `costos_compras.js` (Compras de materiales) para valorar cada mes.
- **Políticas**: días de cobro, de pago, efectivo mínimo, frecuencia de review, inventario de materias primas por defecto y por material (`pres_politica_mp`). Aún no alimentan otros presupuestos.

### Corridas de presupuesto por versión (entrega 2 de presupuesto_parametros.js)
- SQL: `sql_presupuesto_corridas.sql` (`pres_corrida`, `pres_corrida_mes`, `pres_corrida_venta`, función `pres_corrida_congelar`). Una corrida es una foto: un trigger impide modificar sus cifras.
- Al registrar una versión (Budget review) se guarda su corrida con las cifras de hoy de Costos: `cstRbCalcular()` (cuadro de resultados presupuestarios), `cstComCalcular()` (materiales) y el Budget de ventas por producto, de enero a diciembre del año de la versión. `_cstBudInicio` y `_cstRbPrecio` se fijan durante el cálculo y se restauran siempre.
- En una review (V2…), los meses anteriores a «rige desde» se copian de la corrida de la versión anterior (`pres_corrida_congelar`, marcados `congelado`); solo los meses desde esa fecha se calculan. Una review no puede regir sobre meses cerrados (`cierre_mes`).
- Si la corrida falla a medias se borra la incompleta; la versión queda registrada y el botón «Guardar corrida» permite repetirla. Una corrida existente no se rehace.
- Pestaña «Comparar versiones»: dos corridas lado a lado (totales del año, diferencia y %, y detalle mes a mes con los meses congelados marcados).
- Entrega 3 · Producción y compras (`presupuesto_produccion.js`, prefijo `ppr`; SQL `sql_presupuesto_produccion.sql`: `pres_corrida_prod`, `pres_corrida_mat`; `pres_corrida_congelar` también las copia). Sale del BUDGET de la versión (no del rolling forecast): producción = venta + inventario final objetivo − inventario inicial, con `mppCalcular` del MPS y la política de inventario por pan (`mps_politica_inv`, días; sin fila = 0). Enero arranca con el inventario que la política pide al cierre de diciembre; en una review, con el inventario final del último mes congelado. Compras = recetas (`cstComIngredientesPieza`, subrecetas y merma) × unidades A PRODUCIR, valoradas al precio del trimestre de cada mes (`pppCpgMes`). Producción a costo estándar de fábrica = `cstUnCalcular().fabrica` con los materiales al precio del trimestre. Conceptos nuevos de la corrida: `produccion_un`, `compras_mp`, `costo_std_prod`. Pestaña «Producción y compras» (por categoría de mercadeo, orden por código o nombre; vistas: producción, ventas, inventario final, materiales en g y en ₡, materiales en g y en ₡, y «📊 ABC de compras»: ingredientes por valor, % y % acumulado, clase A hasta el 80 % del gasto, B hasta el 95 %, C el resto; los que no tienen precio, como el agua, van aparte; `pprAbc`).
- Entrega 4 · Flujo de caja presupuestado (`presupuesto_caja.js`, prefijo `ppc`; sin SQL nuevo: se guarda como conceptos `cf_*` y `depreciacion` en `pres_corrida_mes`). Cobros = ingresos (sin IVA) desfasados por `cxc_dias`; pagos de MP = compras de la producción desfasadas por `cxp_dias`; pagos de nómina y gastos = costos y gastos sin materiales − depreciación (la depreciación no sale de caja y va como reserva aparte; la nómina incluye el sueldo del propietario); flujo neto = throughput de caja; saldo = anterior + flujo, contra `efectivo_min`; saldo inicial = política `caja_inicial` (0 si vacía). Desfase de d días = floor(d/30) meses + la fracción del mes anterior; antes del primer mes se repite el primero. En una review los meses congelados aportan sus ingresos/compras (desfases) y el saldo al cierre del último mes congelado. Las corridas guardadas antes de esta entrega se calculan al abrirlas (`ppcFlujo` con las políticas de hoy). `pppTotales` no suma los saldos (`saldo: 'ini'|'fin'`). Pestaña «💵 Flujo de caja»: cobros, pagos, flujo, saldos, excedente/faltante sobre el mínimo y reserva de depreciación.

### Nómina estrictamente variable (presupuesto)
En la corrida de presupuesto la nómina es la mano de obra directa (minutos estándar de las rutas × tarifa) más la de apoyo (mantenimiento, gasto de fábrica), guardada en `mo_fija` (etiqueta «Mano de obra indirecta»). No se presupuesta la producción no absorbida, la ociosa ni la nómina fija de venta, mercadeo y administración (`pppConceptosMes`). La pantalla Resultados presupuestarios de Costos no cambia.

### Mes que pasa, mes que no se cambia (presupuesto)
El budget de ventas y el gasto fijo presupuestado de un mes anterior al actual (hora de Costa Rica) quedan en solo lectura: celdas deshabilitadas (`cstBudMesBloqueado`) y trigger `bloquear_mes_pasado_presupuesto` en `cost_budget_venta` y `cost_gasto_budget` (sql_presupuesto_bloqueo_meses.sql). Para lo que viene se usa una budget review. El rolling forecast no se bloquea por calendario, solo por cierre de mes.

### Compras contra el precio estándar (presupuesto_variaciones.js)
Pantalla «🛒 Compras contra estándar» en Costos · Variaciones de costo (`pg-costos-varcmp`, `ppvInit`). Lee las compras del inventario (`inv_docs` tipo compra, no anuladas, con `inv_lineas`) y compara lo pagado con el precio estándar del trimestre de la fecha de la compra (`pppCpgMes`: trimestre, trimestre anterior o maestro). Variación de precio = real − estándar sobre los gramos comprados (rojo = en contra). Filtro por fechas y orden por fecha, nombre o variación. Solo precio: la variación de volumen contra el presupuesto necesita una corrida del mismo mes.

### P&L ajustado con variaciones (presupuesto_pl_ajustado.js, cost_var_cuentas)
Regla de Víctor (9 dic 2026): el P&L (y el balance) se basan en el presupuesto; el P&L real es el presupuestado ajustado con las variaciones. Cada variación es real − estándar (positiva = en contra), se suman algebraicamente, la suma RESTA en el P&L y va íntegra al costo de ventas del mes (no queda en el balance). Toda variación nueva nace con su cuenta en `cost_var_cuentas` (VAR-001 precio de compra, VAR-002 volumen de materiales; sql_variaciones_cuentas.sql). Pantalla «🧾 P&L ajustado con variaciones» en Costos · Variaciones de costo: lee de la corrida vigente (última versión no anulada del año) el mes, resta las variaciones del mes (compras en vivo; volumen de materiales guardado) y muestra la utilidad ajustada. VAR-003 variación en gasto (reutiliza costos_varbud sobre el período que contiene el mes, repartida entre sus meses) y VAR-004 ventas contra Budget a precio de lista (Budget − real, positiva = se vendió menos).

### Balance general presupuestado (presupuesto_balance.js)
Pantalla «🏦 Balance general presupuestado» en Costos. Sale de la corrida vigente del año: caja (cf_caja_fin), cuentas por cobrar (acumulado de ingresos − cobros), inventario de MP (acumulado de compras − materiales), activos fijos netos (valor neto al arrancar el año − depreciación de la corrida), cuentas por pagar (compras y gastos − pagos) y patrimonio (inicial + utilidad después de materiales acumulada). Cuadra exacto con la V5 de 2027 (ene y feb verificados). Supuestos: sin compra de activos fijos ni inventario inicial de MP. Las variaciones no aparecen: van al costo de ventas del mes.

### Resultados presupuestarios alineado con la corrida
La pantalla de Costos «Resultados presupuestarios» ahora pasa cada mes por `pppConceptosMes` (la misma función que guarda la corrida), así que muestra la regla de nómina variable: mano de obra directa + mantenimiento como gasto de fábrica, sin producción no absorbida, ociosa ni nómina de venta/mercadeo/administración; y agrega materiales y «Utilidad después de materiales». Pantalla y V guardada dan los mismos números (con el mismo precio de ingresos: «actual»).

### Mantenimiento variable
Decisión de Víctor (9 dic 2026): la nómina es estrictamente variable, también el mantenimiento. En `pppConceptosMes` el mantenimiento = MOD del mes × (nómina de apoyo ÷ nómina productiva del reparto de Personal). Con el reparto actual la razón es ≈ 37,9 % (333 970 ÷ 880 468), así que en enero de 2027 pasa de ₡333 970 fijos a ≈ ₡45 018. `cstRbCalcular` entrega `prodNom` (directa + fija de producción + ociosa) para la razón. Las corridas guardadas son fotos: hay que anular la versión y registrar una nueva.

### Costo de ventas presupuestado y real (presupuesto_costo_ventas.js)
Dos pantallas de solo lectura en Costos. «🧮 Costo de ventas presupuestado»: de la corrida vigente, materiales + MOD + mantenimiento + gastos de fábrica (variables y fijos con depreciación), con ingresos y margen bruto. «🧮 Costo de ventas real» (Variaciones de costo): unidades vendidas pagadas del mes × costo estándar de fábrica de cada pan (cstUnCalcular) + variaciones de costo del mes (VAR-001 compras, VAR-003 gasto; el volumen ya está en las unidades reales), contra el presupuestado del mes. Por categoría de mercadeo y producto, orden por código o nombre.

### Nómina estimada alineada con la regla variable (costos_compras.js)
La pantalla «Nómina estimada» (Costos / presupuesto) ya no muestra fija de producción, ociosa ni nómina de venta/mercadeo/administración: la nómina presupuestada por mes es directa (HH del Budget × tarifa por HH) + mantenimiento variable (directa × apoyo ÷ nómina de producción cargada), igual que `pppConceptosMes` y la corrida. La nómina cargada del período queda como referencia, no como presupuesto. `cstNomCalcular` conserva los campos anteriores (los usa Resultados presupuestarios) y agrega `mant`, `nominaPres`, `prodNom` y `propMant`.

### Colisión de nombre cstNomRender (costos_personal.js vs costos_compras.js)
Las dos definían `cstNomRender` global; la de Nómina estimada (carga después) pisaba la de Conceptos de nómina de Personal, así que al guardar un reparto `cstPersRecargar` llamaba al render equivocado y la lista no se refrescaba bien. La de Personal ahora se llama `cstConcNomRender`. Regla: las funciones globales llevan prefijo único por módulo.

### Costo laboral: montos de solo lectura
En Costo laboral (costos_laboral.js) los montos por colaborador y concepto ya no se editan a mano: el sueldo y los conceptos se cambian en Personal y se reflejan con «Recalcular desde maestros». Una sola fuente de verdad; los ajustes puntuales de un mes real, si se necesitan, irán como línea aparte etiquetada.

---

## 12. Restaurante · categoría Comida (17 dic 2026)

Tercer catálogo de productos terminados, hermano de Tipos de pan y Tipos de
galleta, para vender comida (hallacas, platos). Decisiones:

- **Mismo maestro, mismas recetas, mismas bodegas.** Vive en
  `productos_terminados` con `tipo = 'restaurante'` y códigos `C001, C002…`.
  La receta es una receta normal (BOM con subrecetas) del Recetario; los
  ingredientes salen del maestro de ingredientes y el inventario usa las mismas
  bodegas. No hay tablas nuevas (ver `sql_restaurante.sql`).
- **Un pedido es un pedido.** No existe un «pedido de restaurante»: los platos
  salen en los selectores de **Pan** y **Comercial** (`G.tiposRestaurante` se
  suma con `pmTodosProductos()`; `pmNombrePan`/`pmPrecioPan` buscan ahí si el
  código no es de pan). Cobros, recibos, notas de crédito y producción
  funcionan igual.
- **Categoría de Mercadeo «Comida» (`COMI`).** `restAdd()` la asigna sola al
  crear el producto (`restAsignarCategoria`).
- **Reportes aparte.** El ABC de ventas muestra Comida como grupo propio
  (como Galletas) y los kilos de pan del dashboard la excluyen.
- Helper nuevo: `pmTodosProductos()` (pm_core.js) reemplaza el patrón
  `[...G.tiposPan, ...G.tiposGalleta]`; úsalo en cualquier lista de productos
  vendibles para que Comida no quede fuera.
- **Pendiente (fase 2):** separar Comida en el resto de reportes por producto
  (reporte de ventas, MPS, producción, costos), selector de presentaciones
  múltiples y exportar JSON de maestros.

