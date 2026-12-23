# 90 · Crítico de código

Revisión de los 113 hallazgos de cuatro informes: [00 · verificación de la v3.24](00-verificacion-v3.24.md),
[01 · menús y ventanas](01-menus-ventanas.md), [02 · plugins](02-plugins.md) y
[04 · rendimiento](04-rendimiento-tecnologia.md). Hecha el 23-dic-2026 sobre la v3.24.0 (`e38f14f`), por alguien que no
participó en la auditoría y que intentó refutarla leyendo el código. Los informes 03, 05, 06, 07, 08 y 09 los miré solo
para cruzar duplicados y contradicciones.

## Índice

1. [Lo esencial](#1-lo-esencial)
2. [Cómo leer esto](#2-cómo-leer-esto)
3. [Qué corregir antes de construir](#3-qué-corregir-antes-de-construir)
4. [Los 113 veredictos](#4-los-113-veredictos)
5. [Qué tiene que existir antes](#5-qué-tiene-que-existir-antes)
6. [Orden para una sola versión](#6-orden-para-una-sola-versión)
7. [Lo pedido dos veces y lo que se contradice](#7-lo-pedido-dos-veces-y-lo-que-se-contradice)
8. [Lo que nadie propuso](#8-lo-que-nadie-propuso)
9. [Riesgos](#9-riesgos)
10. [Qué comprobé y qué no](#10-qué-comprobé-y-qué-no)

---

## 1. Lo esencial

1. **La auditoría es buena.** De los 113 hallazgos no encontré ninguno falso. 75 valen como están, 36 hay que ajustarlos y 2 no
   los pude comprobar.
2. **Pero nueve arreglos, hechos tal cual, traen un fallo nuevo:** MEN-01, V24-02, V24-06, V24-24, PLG-03, PLG-06, PLG-07,
   PLG-12 y REN-06. En §3 está qué falla y cómo hacerlo bien.
3. **Encontré dos fallos que nadie traía**, los dos provocados con el código real (§8):
   - Un error al pintar **una** ventana deja **toda** la app en blanco. No hay ninguna barrera de errores.
   - Una ventana suelta se corta por abajo en cuanto la escala pasa del 100 %. Al 115 % se pierden 90 px de 600.
4. **La sala y la vuelta atrás son el riesgo mayor.** La v4 va a convivir con la v3.24. Un campo nuevo dentro de un lote hace
   que la otra persona pierda el lote entero. Un efecto nuevo le deja la app en blanco en cuanto lo abre.
5. **Cabe en una versión si se corta bien.** Hay 55 de prioridad 1: 35 cortos, 17 medianos y 3 grandes (MEN-13, PLG-11 y
   PLG-16). PLG-02 sube a grande.
6. **El orden manda más que la lista.** Primero la red y los cimientos. Después, lo que se ve. El sonido, con un solo agente en
   el motor y un crítico de oído.

---

## 2. Cómo leer esto

- **Veredicto.** *Confirmado*: es cierto y la propuesta vale. *Ajustar*: es cierto, pero hay que cambiar cómo, cuándo o
  cuánto. *Sin verificar*: no lo pude comprobar.
- **Prioridad.** 1, entra en la v4 sí o sí. 2, si cabe. 3, en otra versión o cuando alguien toque ese archivo. 4, no hacerlo.
- **Cómo.** **E**: lo ejecuté yo. **L**: lo leí en el código. **M**: me fío de la medida del informe y leí la causa.
- Los guiones están en `out/v4/critico-codigo/`, que no se versiona.

---

## 3. Qué corregir antes de construir

### 3.1 Sala y Deshacer

**V24-06 · El género no puede ir dentro del lote ni aparte.**
- Dentro: el validador de la v3.24 rechaza `setMeta` con `genre`, y con él cae el beat **entero**. Probado.
- Aparte: son dos pasos de Deshacer. Con un Ctrl+Z el beat sigue ahí. Probado. La pantalla promete «Ctrl+Z lo deshace
  entero» (`packages/ui/src/state/composer.ts:393`).
- **Hacer:** dentro del lote solo fuera de sala. En sala, leer `useComposerStore.last.plan.genre`, que ya existe y vale
  mientras dura la sesión. Y ampliar `ENTIDADES.meta` (`packages/core/src/model/entity-schema.ts:208`): sin eso el comando
  falla también en local.

**V24-13 va antes que la ventana de plugin.**
- `commandEffect` devuelve `null` para cualquier `batch`. Probado con un nodo de EQ y con un preajuste.
- `null` quiere decir «no sé qué toca». Si dos personas editan a la vez, el proyecto se vuelve a derivar y el Deshacer se vacía.
- Un nodo del EQ (PLG-12), un preajuste (PLG-16), el A/B (PLG-17) y las macros de Prisma (V24-02) son lotes.
- **Hacer:** que un lote de valores conmute si conmutan todos sus hijos. Después, efectos de entrada y envíos.

**PLG-06 · Falta el destino que llega sin `slotId` cuando el proyecto ya está abierto.**
- El informe rellena los ids al cargar. Pero un cliente viejo o Claude pueden crear una curva después, solo con número.
- Al mover el efecto, esa curva se queda apuntando al hueco: el fallo de hoy.
- **Hacer:** al mover, fijar primero el `slotId` de todas las referencias a ese hueco, en el mismo lote.

### 3.2 Sonido

**V24-02 · La migración de Prisma necesita una marca.**
- El informe dice que las macros se vuelcan «una vez» a sus perillas, pero no cómo saberlo. Sin una marca guardada se vuelcan
  **cada vez** que se abre, y se pierde lo que la persona giró.
- Hay que volcar el valor que **suena**, no el que enseña la perilla. En 76 de las 540 no coinciden, por redondeo: 0,60
  contra 0,595. Es como mucho un 0,5 % del recorrido, y aun así el proyecto viejo dejaría de sonar bit a bit igual.
- La macro guardada va aparte de la automatizada. Si no, una curva sobre la macro acabaría escribiendo la perilla.

**PLG-07 · Seguir la receta del informe 07, no la del 02.**
- `alignDry` solo escribe la línea del seco cuando la mezcla es parcial (`packages/engine/src/kernel-core.ts:2702` y `:2713-2716`).
- Con la mezcla al 100 %, al apagar un Limiter o un Autotune el seco saldría de una línea vacía: un hueco.
- El 07 ya lo midió (§6.1) y trae el código (A.5).

**PLG-03 · Falta la otra mitad de la regla del retorno.**
- El informe decide al insertar: si la pista recibe un envío, mezcla 1. Quien monta un retorno hace lo contrario: pone la
  reverb y luego crea el envío. Se le quedaría al 25 %.
- **Hacer:** al crear el primer envío hacia una pista sin canal, clip ni entrada propios, la mezcla que siga en su valor de
  fábrica sube a 1, en el mismo lote. Los envíos nacen en `Mixer.tsx:1795` y en `GraphEditor.tsx:184` y `:247`; Claude no crea.
- No valdría decidir solo por «no tiene fuentes propias»: quien prepara una pista vacía para la voz volvería a oír solo reverb.

**PLG-02 · Es grande, no mediano.**
- `REVERB_NOTCH` (`packages/sound-library/src/composer/genres.ts:314`) y las ganancias del máster se afinaron con la melodía
  al 100 % de reverb. Al cambiar la mezcla hay que rehacerlas en cinco géneros, midiendo y escuchando.

**V24-05 · Son dos encargos.**
- Que la perilla llegue al motor sin recompilar: corto. Que la nota que ya suena la obedezca: mediano, y en Prisma, grande.
- El golden no lo cubre. Un proyecto viejo con curvas sobre un instrumento va a sonar distinto: hay que decirlo en las notas.

### 3.3 Interfaz

**MEN-01 · El puente del menú falla en las ventanas sueltas.**
- El informe compara `e.timeStamp` con `performance.now()`. Cada ventana cuenta desde su propio origen: 1.160 ms en la hija
  contra 5.183 en la principal, en el mismo clic.
- Probé cuatro formas con el `MenuPortal` real y clics de verdad:

| Cómo cierra | Ventana principal | Ventana suelta |
|---|---|---|
| Hoy | El menú no se queda abierto | Tampoco |
| El puente del informe | Bien | **El clic de fuera ya no lo cierra** |
| Con el reloj de la ventana del menú | Bien | Bien |
| Escuchando en captura y saltándose lo de dentro | Bien | Bien |

- **Hacer:** la captura (`packages/ui/src/widgets/MenuPortal.tsx:117`). El menú ve el clic antes que nadie: puede comérselo sobre un
  canvas (MEN-06) y reconocer el botón que lo abrió (MEN-07). Esos dos no los probé.

**MEN-13 · Que no convivan dos familias de menús.**
- El plan migra los menús uno a uno. Con la versión a medias habría dos estilos y dos comportamientos.
- **Hacer:** rehacer por dentro `MenuPortal`, `MenuList` y `FloatingPanel` sobre el núcleo nuevo, con las mismas props. Todos
  los menús ganan el primer día y la migración deja de tener prisa. Diálogos, globos y color, después.

**PLG-23 sube: va antes que PLG-11, PLG-18 y PLG-24.** Hoy hay dos listas de efectos (`Mixer.tsx` y `FxTab.tsx`), duplicadas
a propósito. Todo lo nuevo se escribiría dos veces.

**PLG-16 · 30 preajustes buenos, no 69.** El propio informe los llama candidatos. Solo entran los que pase el crítico de oído.

**MEN-18 · Primero el puente.** Que el controlador de globos lea también `title`. Si un botón de icono no tiene otro nombre,
antes hay que pasarlo a `aria-label`. Así salen los 429 de golpe. No lo he probado.

### 3.4 Rendimiento

**REN-02 · La red prueba la mitad.**
- El test propuesto comprueba qué **escribe** cada comando. Nadie comprueba qué **lee** cada tira.
- Una tira que lee el tempo y solo escucha `mixer:3` se queda vieja, y el test pasa en verde.
- **Hacer:** en desarrollo, un `Proxy` que anote lo que lee cada tira al pintar y avise si no está suscrita. Y empezar por
  core, Mixer y rack.

**REN-06 · Reabrir el motor no está probado.**
- A `engine.dispose()` no lo llama nadie en la app. El informe dice que falta reenviar proyecto y samples. Faltan también
  plugins, impulsos de reverb, micro, medidores y la grabación.
- La calibración de latencia guarda la latencia base (`packages/ui/src/state/latency-calibration.ts:135`). Al cambiar el búfer
  caduca, y hay que decirlo.

### 3.5 Lo que choca con algo ya decidido

| Id | Choca con | Salida |
|---|---|---|
| V24-07 | «Con cada parte por separado» fue un encargo del dueño (`docs/PLAN.md:355`) | Una acción, «Juntar la batería» |
| V24-22 | Una clave ausente vale lo de fábrica: cambiar `params.ts` cambia los `.orbit` viejos (07 §7) | Poner el estilo al insertar |
| V24-24 | Los análisis se buscan por su clave: con el tempo dentro, desaparecen al tocar el tempo | Anotar con qué tempo se midió |
| V24-25 | Está hecho así a propósito y escrito (`packages/ui/src/state/record-autotune.ts:180`) | Decirlo en pantalla |
| V24-16 | PLG-21 prohíbe tocar core y V24-16 lleva el glosario a core | Traducir con una función en core, sin tocar `spec.label` |

---

## 4. Los 113 veredictos

| Prioridad | Cuántos | Qué es |
|---|--:|---|
| 1 | 55 | Entra sí o sí |
| 2 | 37 | Entra si cabe |
| 3 | 16 | Otra versión |
| 4 | 5 | No hacerlo |

### 4.1 · Verificación de la v3.24

| Id | Veredicto | Prio. | Cómo | Motivo |
|---|---|:-:|:-:|---|
| V24-01 | **ajustar** | 1 | L | Cierto: ni `ui/src/state/composer.ts` ni `composer-tools.ts:260` fijan el patrón activo, y diez sitios deciden por su cuenta cuál es «el primero» (90 §8.9). No cambiar esa regla a «el primero con notas»: fijar el patrón al componer y dejar un solo ayudante. Si está sonando, no tocar modo ni cursor. |
| V24-02 | **ajustar** | 1 | E | Cierto: 133 presets y 540 perillas pisadas (recontado). La migración necesita una marca guardada, y la macro guardada, aparte de la automatizada. Al volcar, escribir el valor que SUENA y no el que enseña la perilla: en 76 no coinciden, por redondeo (0,5 % como mucho), y el sonido viejo cambiaría un poco. Es M/L. Antes que V24-05. |
| V24-03 | confirmado | 1 | L | Cierto: `composer-form.ts:197` sale sin mirar el tema si no hay contenido, y el puente tampoco lo mira. `composer-project-context.test.ts:32` fija el fallo: se cambia en el mismo commit. |
| V24-04 | **ajustar** | 1 | L | Cierto (`engine/src/dsp/voices.ts:693-697`, `:864-866`, `:1192`). Es la parte de motor de PRO-03: un solo encargo. En Nova se pierde también `def.transpose`, no solo la octava. El golden no se mueve: sus dos slides son de Orbit Sub. Elegir un rango de glide y uno solo. |
| V24-05 | **ajustar** | 1 | L | Cierto: la UI nunca manda `channelParam` y las voces leen al nacer. Partirlo: camino rápido, también al proyecto en cola (S), y parámetros vivos en las voces (M; en Prisma, L). El golden no lo cubre: hacen falta fixtures nuevos. Un proyecto viejo con curvas sonará distinto. |
| V24-06 | **ajustar** | 1 | E | Cierto. Pero con `genre` dentro del lote, una sala con la v3.24 rechaza el beat ENTERO; y en un comando aparte son dos pasos de Deshacer, cuando la pantalla promete uno (`composer.ts:393`). Las dos cosas, probadas. Dentro del lote solo fuera de sala; en sala, leer `useComposerStore.last.plan.genre`, que ya existe. Ampliar `ENTIDADES.meta`: sin eso falla también en local. |
| V24-07 | **ajustar** | 3 | L | El dato es cierto, pero es un encargo escrito del dueño: «con cada parte por separado» (`docs/PLAN.md:355`). Que sea una acción, «Juntar la batería», y no lo que sale por defecto. |
| V24-08 | **ajustar** | 2 | M | Cierto (`engine/src/analysis/key.ts:52`). El arreglo solo se probó con bucles de Orbit Sub, y ese umbral lo usan todos los análisis: antes, beats enteros y 808 de WAV. |
| V24-09 | confirmado | 2 | L | Cierto: `perc: []` en trap (`genres.ts:606`) y boom bap (`:1002`). La frase que lo niega se corrige ya; los ritmos nuevos, con crítico de sonido y después de PLG-02. |
| V24-10 | confirmado | 1 | E | Cierto: el carril lleva la clase de tecla blanca (`PianoRoll.tsx:1997`, `native.css:2904`) con la letra clara del tema (`pianoroll.css:464`). Sale 1,34:1 calculado con los tokens. Es DIS-06: se hace una vez. |
| V24-11 | confirmado | 1 | L | Cierto: `.pl-empty--hint .pl-add` solo cambia `pointer-events` y conserva el margen de la barra (`playlist.css:174`). |
| V24-12 | confirmado | 1 | L | Cierto: `PrismaPanel.tsx:357` y `NovaPanel.tsx:119` mandan `params` entero. `setChannelParam` ya existe y conmuta. Es además requisito de V24-05: con `patchChannel` no hay camino rápido. |
| V24-13 | **ajustar** | 1 | E | Cierto y más urgente de lo que dice. `commandEffect` devuelve null para un `batch` (probado), y un nodo del EQ (PLG-12), un preajuste (PLG-16) y el A/B (PLG-17) son lotes: en sala borrarían el Deshacer. Lotes de valores, efectos de entrada y envíos, antes que la ventana de plugin; LFO, rutas y marcadores pueden esperar. |
| V24-14 | confirmado | 2 | L | Cierto: `MenuBar.tsx:255-275` mide con la separación del modo en que ya está. Si DIS-12 rehace la barra en esta versión, se arregla ahí y no dos veces. |
| V24-15 | confirmado | 1 | L | Cierto (`editors/rack/filters.ts:73-83`). `rack-filters.test.ts:75` fija el fallo: cambia con él. |
| V24-16 | **ajustar** | 2 | L | Cierto, pero choca con PLG-21: uno lleva el glosario a core y el otro prohíbe tocar core. Salida: una función de traducción en core, que usen `paramref.ts:152,168,175` y la UI, sin cambiar `spec.label`, que es dato. |
| V24-17 | confirmado | 2 | L | Cierto: techno y rave caen en «generico» (`mix-advisor.ts:733-734`). Pide referencias medidas y oído, y necesita V24-06 para saber el género. |
| V24-18 | confirmado | 1 | L | Cierto: `LIMITER` sin true peak en techno y rave (`genres.ts:278`, `:1136`, `:1191`). `composer.test.ts:421` fija el fallo; el golden no lo toca. Con el limitador Suave del informe 07 §6.2, para ajustar la ganancia una sola vez. |
| V24-19 | **ajustar** | 2 | L | Cierto: `electron-builder.yml` no firma nada. No es trabajo de código sino dinero e identidad: lo decide el dueño, con INS-15 y WEB-22 delante. No bloquea la versión. |
| V24-20 | **ajustar** | 1 | L | Cierto: `addSamplerChannels` no lee `keyRoot` (`sound-actions.ts:546-582`). Hacerlo como PRO-04, con un parámetro `root`, y no antes con `pitch` y luego otra vez. `root` pasa por una sala con la v3.24 (probado). |
| V24-21 | **ajustar** | 2 | L | Cierto solo al mover la Fuerza: `STRENGTH_KEYS` no lleva `tracking` (`simple-model.ts:40`). Elegir un estilo sí lo devuelve, porque `presetCommand` fija todas las claves. |
| V24-22 | **ajustar** | 3 | L | Cierto (velocidad 0, cantidad 1, detección 0,5). Se arregla al INSERTAR, nunca cambiando los valores de `params.ts`: rompería «clave ausente = valor de fábrica», de la que dependen los `.orbit` viejos (informe 07 §7). |
| V24-23 | confirmado | 2 | L | Cierto: `NOTE_LABELS` en `compose-placement.ts:59`, `composer-form.ts:264` y `ComposerPanel.tsx:248`. `keyRootName` ya existe en core. |
| V24-24 | **ajustar** | 3 | L | Cierto, pero sumar el tempo a la clave borraría esos análisis de la vista cada vez que se toca el tempo: se buscan por la clave (`audio-analysis.ts:237`, `:317`, `:345`). Mejor anotar con qué tempo se midió y remedir solo si influyó. |
| V24-25 | **ajustar** | 3 | L | No es un descuido: `record-autotune.ts:180` lo explica («una guitarra: no es nuestra») y `:194` lo hace a propósito. Basta con decirlo en pantalla. No preparar un insert. |
| V24-26 | **ajustar** | 4 | L | Cierto y raro: solo al cambiar de idioma con historial abierto. El M está subestimado, porque las etiquetas nacen en cientos de `dispatch`. No compensa. |
| V24-27 | confirmado | 3 | L | Cierto (`effects.ts:650-676`). Mueve un golden, el del phaser, a −81 dB: hay que aceptarlo con motivo. Hacerlo dentro del informe 07 §6.1, no suelto. |
| V24-28 | confirmado | 3 | L | Cierto por lectura: solo la tabla tiene camino rápido. Nadie ha medido qué se gana en un tema real; sin esa cifra no entra. |
| V24-29 | confirmado | 4 | L | Cierto: tres FFT. Unificarlas mueve números de análisis sin que se note nada. Releer la librería en cada llamada es una decisión escrita (`state/claude.ts:105-117`). |
| V24-30 | confirmado | 4 | L | Decisión escrita y medida: 17,6 ms por compactación. Dejarlo. |
| V24-31 | confirmado | 2 | L | Cierto en lo que miré (PLAN:38, FEATURES §8 y §1). Cada corrección va en el commit de su arreglo, no en uno al final. |
| V24-32 | confirmado | 2 | L | Cierto: `monitor-autotune.test.ts:182` busca un texto que ya no existe y pasa siempre. Hacerlo al principio: es la red de la versión. |
| V24-33 | confirmado | 2 | L | Cierto: `stop()` no espera al puerto. Son diez líneas y lo usan todos los agentes de esta versión: el primer día. |

### 4.2 · Menús y ventanas

| Id | Veredicto | Prio. | Cómo | Motivo |
|---|---|:-:|:-:|---|
| MEN-01 | **ajustar** | 1 | E | Cierto: con el `MenuPortal` real y un clic de verdad, no se queda abierto. El puente del informe arregla la ventana principal, pero en una suelta el clic de fuera deja de cerrar: cada ventana cuenta el tiempo desde su origen (probado). Valen dos salidas, probadas en las dos ventanas: el reloj de la ventana del menú, o escuchar en captura y saltarse lo de dentro. Mejor la captura: facilita MEN-06 y MEN-07. |
| MEN-02 | confirmado | 1 | L | Cierto: `.menu-portal` no fija ancho y se mide con `left` ya puesto. Dos líneas de CSS. |
| MEN-03 | confirmado | 1 | L | Cierto y faltan sitios: además de `shell.css:88` y `widgets.css:251`, usan `100vh` a secas `mixer.css:867`, `effect-menu.css:9`, `about.css:9` y, el peor, `detached.css:5`: corta por abajo cualquier ventana suelta con la escala por encima del 100 % (medido, 90 §8.3). |
| MEN-04 | confirmado | 1 | L | Cierto: `native.css:60` (`gap: 28px`) gana a `rack.css:785`. Una línea. |
| MEN-05 | confirmado | 1 | E | Cierto: reproducido con React y teclas de verdad. Tres Esc: la primera escucha corre tres veces y la del arpegiador, ninguna. Riff no tiene escucha. |
| MEN-06 | **ajustar** | 1 | L | Cierto: `Playlist.tsx:1770` no mira si había un menú abierto. Lo quita la familia; si MEN-13 se retrasa hay puente S: que `MenuPortal` se coma el clic de cierre cuando cae en un `<canvas>`. |
| MEN-07 | confirmado | 1 | L | Cierto por código: se cierra en `pointerdown` y el botón reabre en `click` (`Mixer.tsx:1309`, `:1361`). |
| MEN-08 | confirmado | 1 | L | Cierto: `effect-groups.ts:76` solo usa `includes`, y «autofilter» contiene «auto». Función pura con test. |
| MEN-09 | confirmado | 1 | L | Cierto: `cloneStyles` corre una vez (`DetachedWindow.tsx:85`) y el CSS de un panel perezoso llega después. El observador va junto al que ya copia los atributos. |
| MEN-10 | confirmado | 1 | L | Cierto: `Mixer.tsx:2056` pasa `anchor={null}`. Una línea. |
| MEN-11 | confirmado | 1 | E | Cierto: con el `MenuButton` real, ↓ abre y el foco se queda en el botón. El efecto que enfoca corre con la lista aún en `visibility: hidden`. |
| MEN-12 | confirmado | 2 | L | Cierto: al salir de la fila, el submenú se cierra en el acto (`menu-list.tsx:256`). Función pura con prototipo probado. Va dentro de MEN-13. |
| MEN-13 | **ajustar** | 1 | L | La pieza central, probada en prototipo. Dos cambios: que `MenuPortal`, `MenuList` y `FloatingPanel` pasen a ser una capa fina sobre el núcleo nuevo, para que todos los menús ganen el primer día; y que diálogos, globos y color vayan después. No publicar con dos familias conviviendo. |
| MEN-14 | confirmado | 1 | E | `appearance: base-select` existe en el Chromium de la app (comprobado). Una hoja de CSS viste los 93 de golpe; `PopupButton`, después y por archivos. Hay que cambiar `THEMING.md:134`. |
| MEN-15 | confirmado | 1 | L | Cierto: dos columnas reservadas, de 14 y 17 px más la separación (`native.css:82-92`), aunque no haya marcas. CSS. |
| MEN-16 | confirmado | 1 | L | Cierto: solo entran con opacidad y no tienen salida. `THEMING.md:130` prohibía `transform` por las ventanas que se arrastran; el envoltorio sin transformar respeta ese motivo. Sale con MEN-13. |
| MEN-17 | confirmado | 1 | L | Cierto: `fallback={null}` (`InternalWindow.tsx:417`, `:510`) y React retiene 300 ms tras un hueco (`FALLBACK_THROTTLE_MS`). Una función y un test. Sin precargar mientras suena o se graba. |
| MEN-18 | **ajustar** | 2 | L | Cierto: más de 400 `title`. M es corto si se convierten uno a uno. Puente: que el controlador lea también `title` y lo retire mientras enseña el globo; salen todos de golpe y la conversión va por archivos. Si el botón no tiene otro nombre, antes pasa a `aria-label`. No lo he probado. |
| MEN-19 | confirmado | 2 | L | Cierto: seis `<dialog>` con el mismo código, y una paleta en 1200 que el panel del Autotune (3999) tapa. Lo segundo cae solo con la capa superior de MEN-13. |
| MEN-20 | confirmado | 1 | L | Cierto: `FloatingPanel.tsx:78` solo oye Esc con el foco dentro, no lo mueve al abrir y su `role="dialog"` no tiene nombre. Es DIS-08. |
| MEN-21 | confirmado | 2 | L | Cierto: un velo que se come el clic y Esc solo en el campo (`Browser.tsx:1593-1640`). Pasa a la familia. |
| MEN-22 | confirmado | 3 | L | Cierto: viven dentro del editor. Con Esc arreglado (MEN-05) deja de doler; que se muevan puede esperar. |
| MEN-23 | confirmado | 2 | L | Cierto: solo el clip de audio tiene menú, y hoy no se ve (MEN-01). Respetar el clic derecho que borra. «Hacer único» y «Seleccionar iguales» no existen: son función nueva, no solo menú. |
| MEN-24 | confirmado | 3 | L | Cierto: la misma onda para tres ventanas (`window-catalog.ts`). Es DIS-27. |
| MEN-25 | confirmado | 3 | L | Cierto: diez `input type="color"` en siete archivos. Se ve poco para lo que cuesta. |
| MEN-26 | confirmado | 2 | L | Cierto (`ChannelEditor.tsx:55`). Un `??`. |
| MEN-27 | confirmado | 2 | L | Cierto: solo la barra pasa de menú en menú. Sale de la familia. |
| MEN-28 | confirmado | 2 | L | Cierto: `MenuPortal` enfoca siempre el primer control. Sale de la familia. |
| MEN-29 | confirmado | 3 | L | Cierto: Navegador, barra de ventana y Escucharme no tienen menú contextual. Función nueva: después de la familia. |
| MEN-30 | confirmado | 3 | L | Cierto: `iw-guide` va en el flujo, entre la cabecera y el cuerpo, y nadie oye Esc. |
| MEN-31 | confirmado | 2 | E | Cierto: con el componente real, apuntar a la fila apagada abre «Vaciar la lista». Una condición en `menu-list.tsx:256`. |
| MEN-32 | confirmado | 2 | L | Buena pieza y sin comandos nuevos. Que salgan de ella el «+» de efectos (PLG-30) y la lista de preajustes; paleta y canales, después. |
| MEN-33 | **ajustar** | 2 | E | Buena idea, y ya viene hecha: ESLint 10.9.1 trae supresiones con recuento por archivo (`--suppress-rule`, `--prune-suppressions`). La regla nace como error y sin contador propio. El primer día, para que nadie añada más. |

### 4.3 · Plugins

| Id | Veredicto | Prio. | Cómo | Motivo |
|---|---|:-:|:-:|---|
| PLG-01 | confirmado | 1 | L | Cierto: `core/src/model/templates.ts:81-98` escribe `mix: 1`. Solo toca proyectos nuevos. La reverb que llega por envío se queda en 1. |
| PLG-02 | **ajustar** | 1 | L | Cierto: `FxChoice` no tiene `mix` (`genres.ts:76`). Esfuerzo L, no M: `REVERB_NOTCH` y las ganancias de máster se afinaron con ese sonido y hay que rehacerlas en cinco géneros, con crítico. Antes que V24-09. |
| PLG-03 | **ajustar** | 1 | L | Cierto en los cuatro sitios. Pero la regla del retorno solo mira el momento de insertar: quien monta un retorno pone la reverb ANTES de crear el envío, y se le quedaría al 25 %. Falta la otra mitad: al crear el primer envío hacia una pista sin fuentes propias, la mezcla que siga en su valor de fábrica sube a 1 en el mismo lote. |
| PLG-04 | confirmado | 1 | L | Cierto por código: el editor sale dentro de una lista de 220 a 300 px. Lo resuelve PLG-11; si esa ventana no llega, el puente con `scrollIntoView`. |
| PLG-05 | confirmado | 1 | L | Cierto: el pulgar lleva `pointer-events: none` (`widgets.css:74`) y `Fader.tsx:125` pregunta por él: nunca acierta. Es IOS-02. |
| PLG-06 | **ajustar** | 1 | E | Cierto. `slotId` pasa el validador de la v3.24 en comandos y en archivos (probado). Falta un caso: destinos que llegan sin `slotId` después de cargar (un cliente viejo, Claude). Al mover, primero se les fija el id, en el mismo lote. Va antes que PLG-18. |
| PLG-07 | **ajustar** | 1 | L | Cierto: `runSlots` salta el efecto apagado sin rampa y `PdcDelay` cambia de lectura de golpe. El arreglo del 02 se queda corto: la línea del seco se escribe hoy solo con mezcla parcial, y al apagar un Limiter o un Autotune sonaría un hueco. Seguir la receta ya medida del informe 07 (§6.1 y A.5). |
| PLG-08 | confirmado | 1 | L | Cierto: ningún efecto salvo el Autotune tiene `reset`. Mismo sitio y mismo agente que PLG-07. Sin crear memoria en el hilo de audio. |
| PLG-09 | confirmado | 1 | L | Cierto: `runInputChain` mezcla el seco sin retrasarlo (`kernel-core.ts:4588-4613`) y tampoco lleva rampa. Se graba en la toma: no hay arreglo después. |
| PLG-10 | confirmado | 1 | L | Cierto: `engine-fast-path.ts` no cubre los efectos de canal y el motor ya entiende el mensaje. Añadir a la vez `patchEffect` dentro de un lote: sin eso, pasar preajustes recompila. |
| PLG-11 | **ajustar** | 1 | L | Cierto, y es el centro de la versión. Acotar: una ventana, un cuerpo común de perillas para los 17 y gráfica propia solo para EQ y dinámica. Antes, la lista única (PLG-23). Sus menús y su Esc, de MEN-13. |
| PLG-12 | **ajustar** | 1 | E | Cierto: `EqAnalyzer` no tiene punteros. Antes va V24-13: un nodo manda dos parámetros en un lote, y en sala cada tic borraría el Deshacer (probado). Un gesto, un paso. Pensado ya para siete bandas (07 §6), o se hace dos veces. |
| PLG-13 | confirmado | 1 | L | Cierto: `MeterFrame` no lleva nada por efecto. El diseño por préstamo, con arrays reservados, respeta la regla del hilo de audio. Añadir de una vez el `readDetail` del informe 07 (C4). |
| PLG-14 | confirmado | 1 | L | Cierto: se ajusta a ciegas. Necesita PLG-13 y PLG-11. Es lo que más cambia para quien mezcla una voz. |
| PLG-15 | **ajustar** | 2 | L | L para catorce efectos. Hacer Filter, Drive, Delay, Reverb y Stereo; al resto le bastan perillas y nivel. |
| PLG-16 | **ajustar** | 1 | L | 69 preajustes que nadie ha escuchado no son calidad. Unos 30: Comp, Limiter, EQ, Reverb, Delay, Drive y Filter, solo los que pase el crítico. Una sola lista con los cinco por efecto del informe 07. Los archivos del usuario pueden ir después. |
| PLG-17 | confirmado | 2 | L | No existe. Es un lote: depende de V24-13 y PLG-10. El estado A/B es de la ventana, no del proyecto. |
| PLG-18 | confirmado | 1 | E | Cierto: el «⋯» solo mueve entre cadenas. `moveEffect` lo rechaza una sala con la v3.24 (probado): hace falta el lote de reserva que el propio informe prevé. Darlo de alta en `collab/src/roles.ts:121`, o un invitado podría reordenar el máster. |
| PLG-19 | confirmado | 3 | L | No existe. Trae disco, saneado e IPC. Copiar y pegar cadenas (PLG-18) ya cubre el día a día. |
| PLG-20 | confirmado | 2 | E | Cierto. `$mix` cabe en archivos y salas de la v3.24 sin romper nada (probado). El encendido necesita antes la rampa de PLG-07. |
| PLG-21 | confirmado | 1 | L | Cierto: el valor solo sale en `title` (`Knob.tsx:197`). Es DIS-11 e IOS-03: una vez, en `Knob`. Las etiquetas, como diga V24-16. |
| PLG-22 | confirmado | 2 | L | Cierto: no hay ninguna marca. Usa el `slotLive` de PLG-13. |
| PLG-23 | **ajustar** | 1 | L | Cierto: dos copias de la lista, en `Mixer.tsx` y `FxTab.tsx`. Sube de prioridad: va ANTES que PLG-11, 18 y 24, o todo se escribe dos veces. |
| PLG-24 | confirmado | 1 | M | Cierto: interruptor de 8 px. Se hace dentro de PLG-23. |
| PLG-25 | confirmado | 2 | L | Cierto: «Sin parámetros.» (`Mixer.tsx:1039`). Sale casi gratis con PLG-13 y PLG-11. |
| PLG-26 | confirmado | 2 | L | Cierto: `shapeBlock` no sobremuestrea y multiplica por 0,5 y 0,4; la cuenta da −12 dB en Hard y −14 en Fold a Drive 0, como dice. Es el informe 07 §6.3: una vez. Con claves nuevas el golden no se mueve. |
| PLG-27 | confirmado | 2 | L | Cierto: la lista incluye la propia pista. Quitarla es una línea y va ya; el filtro del detector, con PRO-09 y 07 C7. |
| PLG-28 | **ajustar** | 2 | L | Cierto: ocho divisiones fijas (`effects.ts:404`). Nunca ampliar esa lista, que correría las curvas ya guardadas (07 §7.2): clave nueva. En esta versión, solo milisegundos y tresillos del delay. |
| PLG-29 | **ajustar** | 2 | E | Duplica el informe 07 §5 y PRO-12. Dos como mucho: recorte suave y de-esser. Cada efecto nuevo pasa por 13 sitios (07 §8), y la v3.24, al abrir un efecto que no conoce, se queda en blanco ENTERA (provocado; y la sala lo deja pasar). Antes: 90 §8.1 y §8.2. |
| PLG-30 | confirmado | 2 | L | Cierto. Se monta sobre MEN-32 y el orden de MEN-08. |
| PLG-31 | confirmado | 2 | L | Cierto: `FloatingPanel` solo lleva título. Mover el contenido tal cual cuando la ventana común esté probada. |
| PLG-32 | confirmado | 3 | L | Cierto: `SoundTab.tsx` pinta las perillas de corrido y solo Nova y Prisma tienen botón de preajustes. Es DIS-22. Fuera de esta versión, salvo los nombres de las macros. |
| PLG-33 | confirmado | 3 | L | Cierto y pequeño (`NovaPanel.tsx:82-97`). Que lo haga quien toque ese archivo por V24-12. |
| PLG-34 | **ajustar** | 3 | L | A medias: la galería ya llama a `rescanPlugins` al instalar y quitar. Falta el botón y, sobre todo, la escala: sin rango, `paramRefValue` devuelve de 0 a 1 (`paramref.ts:195-212`). |
| PLG-35 | confirmado | 3 | L | Cierto: `new Float32Array(2048)` por cuadro (`kernel-core.ts:4794`). El modo `reuse` ya existe al lado. Que lo haga quien toque PLG-13. |

### 4.4 · Rendimiento

| Id | Veredicto | Prio. | Cómo | Motivo |
|---|---|:-:|:-:|---|
| REN-01 | confirmado | 1 | M | Cierto: transiciones de 40 ms en alto y posición (`widgets.css:106`, `:125`), React en cada cuadro y dos leyes distintas: dB en el máster, lineal en las pistas. A la vez que DIS-03 y con un solo dueño de `Mixer.tsx`. No toca el motor. |
| REN-02 | **ajustar** | 2 | L | Cierto: el store avisa a todos (`store.ts:193`). La red propuesta solo vigila a quien ESCRIBE: nada comprueba que una tira se suscriba a todo lo que LEE, y ahí nacen las pantallas que no se actualizan. Hacer core, Mixer y rack; Playlist y Piano Roll, cuando se rehagan. |
| REN-03 | confirmado | 1 | L | Cierto: la ventana espera a `ready-to-show` (`main/index.ts:992`). Es INS-09, que además pone el logo: un solo encargo. Hasta que pinta la interfaz no hay botón de cerrar (`titleBarStyle: hidden`): aceptable. |
| REN-04 | confirmado | 1 | E | Fechas comprobadas en el calendario oficial: la 43 acaba el 5-ene-2027; la 45, el 27-abr. El preload no usa nada de lo que quitan y las hijas siguen en el mismo proceso. Va LO PRIMERO: todo lo demás se prueba encima. |
| REN-05 | confirmado | 1 | E | Cierto: nadie lee los cortes. `playbackStats`, con `underrunEvents`, existe en el Chromium de la app (comprobado). Barato y honesto. |
| REN-06 | **ajustar** | 2 | E | `balanced` da 10 ms, igual que hoy (comprobado). Pero a `engine.dispose()` no lo llama nadie en la app: reabrir exige también plugins, impulsos, micro, medidores y grabación. Y la calibración guarda la latencia base (`state/latency-calibration.ts:135`): cambiar el búfer la caduca. |
| REN-07 | **ajustar** | 2 | L | Es INS-02, 03, 04 y 06: un solo encargo, con el instalador. La clave que firma no sale del PC del dueño. Solo se nota desde la versión SIGUIENTE a la que lo lleve. |
| REN-08 | confirmado | 1 | L | Cierto: `masterSides` no tiene suelo, `live-loudness.ts:70` no se duerme y `useActiveKeys` se suscribe a las notas de todos los canales. El suelo de −100 dB va antes que REN-01. |
| REN-09 | confirmado | 2 | L | No existe `tools/perf`. Hacer la foto del «antes» al empezar, aunque el guion se pula después. |
| REN-10 | confirmado | 1 | L | Es una línea del diseño de MEN-13: colgar del `<dialog>` más cercano. Mismo encargo. |
| REN-11 | sin verificar | 4 | — | No medí los 130 ms. A cambio mueve el origen de la página: `localStorage`, CSP, workers y worklet. No en esta versión. |
| REN-12 | sin verificar | 4 | E | Hoy no se puede probar: `renderQuantumSize` no existe en este Chromium (comprobado). Reabrir tras REN-04, y solo si el contador de REN-05 enseña cortes. |


---

## 5. Qué tiene que existir antes

| Primero | Después | Por qué |
|---|---|---|
| Barrera de errores (§8.1) | Todo lo que rehace una ventana | Un fallo se queda en su ventana |
| REN-04 (Electron 45) | Todo | Lo demás se prueba encima. La 43 se queda sin parches el 5-ene-2027 |
| Corpus de `.orbit` (§8.6) | V24-02, V24-04, V24-05, PLG-06, PLG-07 | Es la única prueba de que lo viejo suena igual |
| Versión de la sala (§8.2) | PLG-18, PLG-29, PRO-02, PRO-11 | Sin ella no se sabe qué se puede mandar |
| V24-12 | V24-02 → V24-05 | El camino rápido necesita `setChannelParam` |
| V24-13 | PLG-12, PLG-16, PLG-17, macros de Prisma | Son lotes |
| PLG-23 | PLG-11, PLG-18, PLG-24 | Una sola lista |
| PLG-06 | PLG-18 → PLG-19 | Mover sin romper las curvas |
| PLG-07 | PLG-08, PLG-20 | El `reset` va al acabar la rampa |
| PLG-10 | PLG-16, PLG-17 | Pasar preajustes sin recompilar |
| PLG-13 | PLG-14, PLG-22, PLG-25, PLG-34 | Sin dato por efecto no hay gráfica |
| MEN-13, con REN-10 | PLG-11, MEN-12, 16, 19 a 22, 25, 27, 28, 30, 32 | Menús, capas y Esc |
| REN-08 | REN-01 | El suelo de −100 dB deja dormir al medidor |
| 07 §7.3 | Cualquier parámetro nuevo | Un LFO sobre una clave que falta no hace nada |

---

## 6. Orden para una sola versión

- **Ola 0 · La red.** REN-04. Barrera de errores. Corpus de `.orbit`. V24-32 y V24-33. MEN-33, para que nadie añada `title` ni
  `<select>` nuevos. La foto del «antes» de REN-09. Versión de la sala. Cuatro de estos son prioridad 2 por tamaño, pero cuestan
  horas y protegen todo lo demás.
- **Ola 1 · Lo corto que se nota.** V24-01, 03, 06, 10, 11, 12 y 15. MEN-01 a MEN-11, MEN-15 y MEN-17. PLG-01, 03, 05 y 10.
  REN-03, 05 y 08. Ventanas sueltas cortadas (§8.3).
- **Ola 2 · Los cimientos.** V24-13. PLG-06. PLG-23 con PLG-24. MEN-13 con REN-10. PLG-13. REN-01 con DIS-03. 07 §7.3.
- **Ola 3 · Lo que se ve.** PLG-11, y dentro PLG-04, 12, 14 y 21. MEN-14, 16 y 20. PLG-18. PLG-16.
- **Ola 4 · El sonido.** Un solo agente en el motor y un crítico de oído. V24-02, 05, 04, 18 y 20. PLG-07, 08, 09 y 02. Puede ir
  a la vez que la 3: toca otros archivos.
- **Ola 5 · Si cabe.** Los 37 de prioridad 2, por grupos completos.
- **Cierre.** V24-31, golden, corpus, sala entre v3.24 y v4 con dos equipos, y unos días de uso real.

**Línea de corte.** Si no cabe, se cae la ola 5 entera. Nunca un prioridad 1 a medias. Si falta más, sale PLG-16: la ventana
de plugin vale sin preajustes.

---

## 7. Lo pedido dos veces y lo que se contradice

**Un solo encargo para cada fila:**

| Es lo mismo | Manda |
|---|---|
| V24-04 · PRO-03 | PRO-03, con lo de Nova que añade V24-04 |
| V24-20 · PRO-04 | PRO-04, con el parámetro `root` |
| V24-10 · DIS-06 | DIS-06 |
| V24-14 · DIS-12 | DIS-12 |
| V24-19 · INS-15 · WEB-22, 23 | INS-15. Decide el dueño |
| MEN-05, 20 · DIS-08 | MEN-05 y MEN-20 |
| MEN-13, 15, 16, 27 · DIS-07 · IOS-07 | MEN-13, con las medidas de DIS-07 |
| MEN-14 · DIS-10 | MEN-14 |
| MEN-16 · DIS-16 | DIS-16 pone las curvas; MEN-16, el código |
| MEN-19 · DIS-36 | MEN-19 |
| MEN-24 · DIS-27 | DIS-27 |
| PLG-04, 11, 12, 14, 15 · DIS-04 · IOS-12 | PLG, con el dibujo de DIS-04 |
| PLG-05 · IOS-02 | PLG-05 |
| PLG-21 · DIS-11 · IOS-03 | DIS-11, dentro de `Knob` |
| PLG-13 · 07 C4 | PLG-13, con el `readDetail` del 07 |
| PLG-07, 08, 09 · 07 §6.1 | 07 §6.1 |
| PLG-26 · 07 §6.3 | 07 §6.3 |
| PLG-27 · PRO-09 · 07 C7 | PRO-09 |
| PLG-16 · los presets del 07 | Una sola tabla en core |
| PLG-29 · 07 §5 · PRO-12 | 07 §5 |
| REN-01 · DIS-03 | REN-01, con el dibujo de DIS-03 |
| REN-03 · INS-09 | INS-09 |
| REN-07 · INS-02, 03, 04, 06, 20 | INS |

**Lo que se contradice:**

- **V24-16 y PLG-21**, sobre tocar core. Salida en §3.5.
- **PLG-07 en el 02 y en el 07.** Manda el 07: tiene la medida.
- **PLG-28 y 07 §7.2.** Ampliar la lista de divisiones del delay correría las curvas ya guardadas. Clave nueva.
- **`docs/THEMING.md`** prohíbe dos cosas que la v4 va a hacer: animar con `transform` (`:130`) y vestir los `<select>` (`:134`).
  Hay que reescribir esas dos líneas en el mismo commit, con el porqué.

---

## 8. Lo que nadie propuso

### 8.1 Una barrera de errores por ventana · prioridad 1 · S

- **Hoy.** No hay ninguna: ni `componentDidCatch` ni `getDerivedStateFromError` en `packages/` ni en `apps/`. La raíz se monta
  sin opciones (`apps/desktop/src/renderer/main.tsx:4`). Si algo falla al pintar, React desmonta **todo**.
- **Provocado** con la pestaña «Efectos» real (`FxTab.tsx`): un proyecto con un efecto que la v3.24 no conoce abre bien. Al
  pulsar su nombre, `Cannot read properties of undefined (reading 'length')` y la página se queda con **cero** elementos.
- El informe 07 (§7.3) ya leyó esa línea y propone `?? []`. Hace falta. Pero tapa un caso; la barrera los tapa todos.
- **Por qué ahora.** Esta versión rehace una docena de ventanas. Algo se va a escapar.
- **Qué hacer.** Una barrera alrededor del contenido de cada ventana, panel y ventana suelta: «Esta ventana ha fallado · Volver a
  abrir · Copiar el error». Y otra en la raíz, con «Guardar una copia». Un test por lectura del código: ninguna ventana del
  catálogo sin barrera.

### 8.2 Saber qué versión hay en la sala · prioridad 1 · M

- **Hoy.** La presencia no lleva versión. El 02 (§8.4) lo propone, pero solo para mover efectos.
- **Lo que pasa con la v3.24 en la sala**, probado con su validador:

| La v4 manda | La v3.24 |
|---|---|
| Un tipo de comando nuevo | Lo rechaza |
| Un campo nuevo en un cambio de `meta` o de canal | Lo rechaza; si va en un lote, cae el lote entero |
| Una clave nueva en `params` | La acepta y la conserva |
| `slotId` o `$mix` en un destino | Los acepta |
| Un efecto de tipo nuevo | Lo acepta. Al abrirlo, la app se le queda en blanco |

- **Qué hacer.** Que la presencia diga la versión de comandos de cada cliente y del servidor. Una función, `salaEntiende(x)`. Si
  alguien va atrás, se usa el camino viejo o se dice: «Alguien de la sala tiene la 3.24 y no puede usar
  esto». Y una regla: **lo que quepa en `params`, en `params`**.

### 8.3 Las ventanas sueltas se cortan con la escala por encima del 100 % · prioridad 1 · S

- **Dónde.** `packages/ui/src/shell/detached.css:5`: `height: 100vh`. La escala es un `zoom` en `<html>`, y `100vh` se multiplica.
- **Medido** con las hojas de estilo reales, ventana de 600 px de alto:

| Escala | El pie queda en | ¿Se ve? |
|--:|--:|---|
| 80 % | 480 | Sí, y sobran 120 px |
| 100 % | 600 | Sí |
| 115 % | 690 | **No** |
| 125 % | 750 | **No** |
| 150 % | 900 | **No** |

- No se puede bajar: el cuerpo no se desplaza. Lo que caiga en esa franja no se alcanza.
- **Arreglo, probado:** `height: 100%`. El pie queda en 600 en las cinco escalas.

### 8.4 Una regla para los archivos nuevos · prioridad 1 · S

- Un `.orbit` con un destino de automatización de tipo nuevo (`send`), o con un parámetro fuera de lista en `mixer`, **no abre**
  en la v3.24. No es que suene distinto: el archivo no se abre. Probado con su lector.
- `{ kind: 'effect', …, param: '$send:2' }` sí abre, compila y pasa la sala. Es la forma de hacer PRO-11.
- **Qué hacer.** Escribirlo en `docs/ARCHITECTURE.md`. Y un test que abra con el lector de la v3.24 un proyecto que use todo lo nuevo.

### 8.5 Una sola tabla de «qué escribe cada comando» · prioridad 2 · M

- Hoy hay tres listas a mano: `packages/ui/src/state/engine-fast-path.ts`, `packages/collab/src/commute.ts` y
  `packages/collab/src/roles.ts:121`. REN-02 añade la cuarta. Cada comando nuevo hay que recordarlo en todas.
- **Qué hacer.** Una tabla en core, y que las demás lean de ella. Un test recorre los 75 tipos.

### 8.6 Un corpus de proyectos de la v3.24 · prioridad 1 · M

- El golden monta sus 30 renders por código. Ninguno abre un `.orbit`: una migración mal hecha no movería ni un hash.
- **Qué hacer.** Unos diez `.orbit`: uno por plantilla, uno por género del compositor, uno con curvas y LFO, uno con voz. Se
  renderizan con la v3.24 y se guarda la huella. Cada ola se compara. Lo que cambie a propósito se anota con su motivo.

### 8.7 Una sola migración al abrir, con marca · prioridad 1 · S

- En el proyecto migran dos cosas: las macros de Prisma (V24-02) y los `slotId` (PLG-06). En los ajustes, la apariencia (informe
  03). Cada informe cuenta la suya.
- **Qué hacer.** Las del proyecto, en un solo sitio, `packages/core/src/format.ts`, en orden y con una marca de lo ya hecho. Abrir
  dos veces tiene que dar lo mismo que abrir una.

### 8.8 Un gesto, un Deshacer: la prueba · prioridad 1 · S

- Los informes lo piden para cada pieza y nadie lo prueba para todas.
- **Qué hacer.** Un test, solo y en sala, con: nodo de EQ, preajuste, A/B, macro de Prisma, mover un efecto y componer. Un
  Deshacer deja el proyecto idéntico. Rehacer lo devuelve.

### 8.9 Un solo «patrón activo» · prioridad 2 · S

- Diez sitios deciden por su cuenta qué patrón se usa si no hay ninguno: `LiveView.tsx:62`, `PianoRoll.tsx:160`,
  `Playlist.tsx:364`, `ChannelRack.tsx:210`, `default-commands.ts:91`, `live-input.ts:382`, `project-file.ts:137`,
  `app.ts:228`, `layouts.ts:569` y `executor.ts:1554`. V24-01 arregla el síntoma; esto, la causa.

### 8.10 Medir en un equipo modesto y en reposo · prioridad 1 · S

- Las cifras del 04 salen de un sobremesa potente con la CPU al 100 % por otros procesos. El propio informe lo anota como no
  comprobado (§10), pero nadie lo puso como tarea.
- El cristal, los desenfoques y las animaciones no se han medido en una gráfica integrada, que es lo que lleva un portátil.
- **Qué hacer.** Repetir REN-09 en un portátil normal antes de cerrar la ola 3. Si no llega a 60 cuadros, menos desenfoque.

### 8.11 Unos días de uso real antes de publicar · prioridad 1 · S

- El 05 prevé una beta para probar el actualizador. Nadie la prevé para hacer música.
- **Qué hacer.** Una `4.0.0-beta` con dos o tres proyectos de verdad del dueño, trabajando sobre copias.

### 8.12 Un dueño por archivo · prioridad 1

| Archivo | Líneas | Lo piden |
|---|--:|---|
| `packages/engine/src/kernel-core.ts` | 5.209 | V24-04, V24-05, PLG-07, 08, 09, 13, 20, 35 |
| `packages/ui/src/theme/native.css` | 5.299 | V24-10, V24-11, MEN-04, 14, 15, 16 y casi todo DIS |
| `packages/ui/src/editors/playlist/Playlist.tsx` | 3.841 | MEN-06, 23, REN-02, DIS |
| `packages/ui/src/editors/pianoroll/PianoRoll.tsx` | 2.374 | MEN-05, 22, 23, REN-02 |
| `packages/ui/src/editors/mixer/Mixer.tsx` | 2.139 | PLG-03, 04, 11, 12, 14, 18, 22 a 25, MEN-07, 10, REN-01, 02 |

- Lo primero en `Mixer.tsx` es partirlo: lista de efectos, analizador, tira y medidores. Sin eso no hay dos agentes que quepan.

### 8.13 Un solo oído para todo lo que cambia el sonido · prioridad 1

- V24-02, 04, 05, 18 y 20, PLG-02, 16 y 26, y el limitador Suave tocan lo mismo: el equilibrio y el nivel. Si cada uno se
  aprueba por separado, el conjunto no lo ha escuchado nadie.
- **Qué hacer.** Un crítico, siempre el mismo, con los mismos ocho temas al empezar y al acabar la ola 4.

---

## 9. Riesgos

1. **Sala mixta.** §8.2. Es el único riesgo que hace perder trabajo a otra persona.
2. **Un error deja la app en blanco.** §8.1. Sube con cada ventana que se rehace.
3. **Proyectos viejos que suenan distinto.** V24-04 y V24-05 lo hacen a propósito. V24-02, si la migración no es exacta. Hay que
   contarlo en las notas de la versión, con el efecto y cómo volver.
4. **Demasiadas piezas grandes a la vez.** MEN-13, PLG-11, PLG-16 y PLG-02 de esta lista, más DIS-12, 13 y 17. Las de interfaz
   pasan casi todas por `Mixer.tsx` o `native.css`.
5. **Dos familias de menús conviviendo** si MEN-13 se queda a medias. §3.3.
6. **Tests que leen el texto del código.** Van a caer por decenas al mover archivos. La tentación será aflojarlos. Cada uno se
   cambia con su arreglo y se comprueba que vuelve a morder.
7. **Nadie ha escuchado nada.** Ni los informes ni yo. Todo lo del sonido está medido, no oído.
8. **Vuelta atrás.** Quien pruebe la v4 y vuelva a la v3.24 puede no abrir su proyecto. §8.4.
9. **Electron.** La 43 se queda sin parches el 5-ene-2027. Si REN-04 se deja para el final, se prueba todo dos veces.
10. **REN-06** estrena `dispose()`. Si sale mal, se nota como «Orbit se queda mudo al tocar un ajuste».

---

## 10. Qué comprobé y qué no

**Ejecutado por mí:**

| Qué | Con qué | Resultado |
|---|---|---|
| Presets y perillas pisadas | `prisma-macros.ts` | 133 y 540, como dice el 00 |
| Perilla contra sonido | `prisma-desajuste2.ts` | 76 no coinciden; la mayor diferencia, 0,5 % del recorrido |
| Comandos nuevos en la v3.24 | `sala-mixta.ts` | `genre`, `moveEffect` y `cutGroup`, rechazados. `root`, `slotId` y `$mix`, aceptados |
| Archivos nuevos en la v3.24 | `abrir-v4-en-v324.ts`, `destino-envio2.ts` | Abre todo menos los destinos de tipo nuevo |
| Lotes en sala | `commandEffect` real | Un parámetro, sí. Un lote, `null` |
| Dos comandos, un Deshacer | `un-deshacer.ts` | El género aparte son dos pasos. Un gesto que mezcla comandos distintos se deshace y se rehace bien |
| Reloj entre ventanas | `reloj/`, Electron oculto y clic real | 1.160 contra 5.183 |
| MEN-01, 05, 11 y 31 | `menus/`, componentes y teclas reales | Los cuatro, ciertos |
| Cuatro formas de cerrar un menú | `captura/`, `MenuPortal` real en dos ventanas | La del informe falla en la suelta; reloj propio y captura, bien |
| Lo que trae el Chromium 150 | `plataforma/` | `popover`, anclaje, `base-select` y `playbackStats`, sí. `renderQuantumSize`, no |
| Ventana suelta con escala | `zoom/`, hojas de estilo reales | Cortada por encima del 100 % |
| Efecto desconocido | `sin-barrera/`, `FxTab` real | Toda la página en blanco |
| Contraste del carril | Tokens del tema oscuro | 1,34:1 |
| Fechas de Electron | Calendario oficial | 43: 5-ene-2027. 45: 27-abr-2027 |

**No comprobado:**

- Las cifras de tiempo de REN-01, REN-02, REN-03 y REN-11. Leí la causa; la medida es del informe.
- MEN-02, MEN-03 y MEN-04 en pantalla. Leí las hojas de estilo.
- Nada en la app instalada ni con la ventana a la vista. Todo fue con ventanas ocultas y componentes sueltos.
- Nada de oído.
- No corrí la suite, ni builds, ni empaquetados: la máquina estaba cargada.
- Qué hacen el audio y el autoguardado cuando la pantalla se queda en blanco.
- Los informes 08 y 09, solo por el índice. El 03 y el 05, por el índice y las secciones que cito.
