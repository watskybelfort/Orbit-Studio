# Auditoría 2026-12-17 · Lane 02 — motor (`packages/engine/**`)

Alcance: kernel (`kernel-core.ts`), worklet, `dsp/**`, `render/**` (offline, stems, codificadores).
Base: `d88a217` (v3.22.0). Auditoría de solo lectura: no se tocó código del repo. Enfoque: pulido y
optimización.

Las sondas viven en `out/audit-motor/` (ignorado por git). Las de `.ts` se corren con
`npx tsx out/audit-motor/<script>.ts`. Las de `.test.ts` importan `sound-library` (que arrastra el
`?worker&url` del worklet y tsx no lo resuelve), así que van con
`npx vitest run out/audit-motor/<x>.test.ts --reporter=verbose`.

**Sobre los tiempos:** se midieron con otros agentes trabajando en la máquina (CPU al ~29 % antes
de empezar). Los **absolutos** están inflados; lo que vale es la **comparación** dentro de cada
sonda (antes/después, original/candidata), que corre en las mismas condiciones.

---

## Los dos abiertos de la v3.22

### A1 · Automatización de `channelParam` / `effect` / `channelFx` (~4,5 KB/s por curva)

- **Dónde:** `kernel-core.ts:2331`, `2366`, `2374` (`applyAutomation`), y su gemela en `writeParam`
  `2486/2521/2529` (LFOs).
- **Medido** (`out/audit-motor/tempo-alloc.test.ts`, kernel con `fx-delay` y una curva sobre el
  `feedback` del delay): **~12 KB/s por curva** sobre un efecto. Se reparten en
  `applyAutomation` 5,8 KB/s (la escritura `params[key] = v`) y el `setParams` del efecto,
  6,0 KB/s, que **se rehace entero en cada bloque**: el delay recalcula su biquad de realimentación
  375 veces por segundo. El 4,5 KB/s del PLAN es la mitad de la escritura, en un `channelParam`.
- **Lo que no se esperaba:** con una curva **plana** (el mismo valor en todos los puntos) sale lo
  mismo, **19,1 frente a 20,4 KB/s**. Hoy se escribe y se llama a `setParams` aunque el valor no
  haya cambiado.
- **Propuesta en dos pasos:**
  1. **(pequeño, sin golden)** No escribir si no cambia. En los tres `case` y en `writeParam`:
     `if (+slot.params[t.key] === value) break;`. El `+` hace falta por lo mismo que en
     `StripEq.update`: comparar un valor sin tipo con un double obliga al JIT a empaquetarlo.
     Escribir un valor idéntico no cambia nada audible, así que el golden queda igual. Se quitan la
     basura y el `setParams` en todos los tramos planos o sostenidos, que en una curva real son la
     mayoría. Test: en `alloc-heap-v1`, una curva plana sobre `effect` < 1 KB/s.
  2. **(decidir)** Con la curva **en movimiento** sigue habiendo ~12 KB/s. Quitarlo de verdad exige
     que `params` deje de ser `Record<string, number>`: un `Float64Array` con índices por tipo de
     efecto, resueltos en `compile.ts`, y que los `setParams` de `dsp/` lean por índice. Eso cambia
     la forma pública del modelo y toca los ~17 `setParams`.
- **Recomendación: hacer el paso 1 y cerrar el abierto.** A 12 KB/s, la generación joven de V8
  (semiespacio de 1 a 16 MB) hace un scavenge cada 80 s o más por curva, y con objetos que mueren
  jóvenes eso es una pausa sub-milisegundo. Lo que se cazó en la v3.22 eran MB/s. Se deja escrito
  como techo en `alloc-heap-v1` («una curva en movimiento < 16 KB/s»), igual que los techos del
  autotune.
- **Severidad:** baja. **¿Mueve el golden?** No (paso 1). **Tamaño:** paso 1 pequeño, paso 2 grande.
- **Archivos:** `packages/engine/src/kernel-core.ts`, `packages/engine/test/alloc-heap-v1.test.ts`.

### A2 · Autotune: ~82 KB/s por detección

- **Medido** (`alloc-dsp-heap-v1` con `DSP_HEAP_OUT`, informe en
  `out/audit-motor/dsp-heap.tsv`):
  - `fx-autotune-hard` (Directo): **82,9 KB/s**. `pickNote` 33,1, `onDetect` 21,1,
    `directReset` 16,8.
  - `fx-autotune-formant`: **52,3 KB/s**. `onDetect` 21,4, `usable` 6,2, `startChain` 5,7.
  - Los números de línea del perfilador no casan con el fuente (vitest transforma), así que lo
    único fiable es el nombre de la función.
- **Qué pasa:** son unas 200 detecciones por segundo y ~400 B por detección (~25 HeapNumbers):
  - `pickNote(midi, hyst)` recibe dos doubles por una llamada que no se inlina y se le llama
    hasta cuatro veces por detección (`autotune.ts:745/755/802/803`).
  - `onDetect` escribe una docena de doubles en campos (`center`, `ctrlA`, `ctrlB`, `vibPhase`,
    `nearerAcc`, `settleLeft`, `onsetLeft`, `curCorr`, `curP`, `lastRms`…). Es el mismo patrón que
    el `dHead` del Directo ya resolvió.
- **Propuesta:** el mismo tratamiento que `dHead` y `AT_DR`, que ya está probado en este archivo:
  1. `PICK_IO = new Float64Array(2)` de módulo para la entrada de `pickNote`. La nota que devuelve
     es un entero, así que no empaqueta.
  2. El estado de control en un `Float64Array` `ctl` con índices nombrados
     (`C_CENTER`, `C_CTRL_A`…).
  3. `usable(k, now)` / `halfGrain` / `grainFr` con la misma técnica.

  Criterio de hecho: borrar las dos entradas de `CEILING` en `alloc-dsp-heap-v1` y que pasen con el
  `BUDGET` común de 40 KB/s. Los números salen iguales bit a bit: el golden no se mueve, y
  `fx-autotune-*` lo comprueba solo.
- **Severidad:** baja (es por detección, no por muestra). Pero el Directo es el efecto de monitor en
  vivo, que es donde un tirón se oye más. **¿Mueve el golden?** No. **Tamaño:** pequeño a medio.
- **Archivos:** `packages/engine/src/dsp/autotune.ts`, `packages/engine/test/alloc-dsp-heap-v1.test.ts`.

---

## Hallazgos

### H1 · El Convolver regenera su IR en el hilo de audio: de 47 a 227 ms por paso de perilla

- **Dónde:** `dsp/convolver.ts:400` (`OrbitConvolver.set` → `buildSyntheticIr` + `setIr`, que
  además hace `new ConvStage` con todas las FFT de la cola). Lo llama `setParams`, y `setParams`
  corre en el worklet. Tres caminos:
  - el mensaje `effectParam` (`kernel-core.ts:780`), que es el camino rápido de la perilla;
  - la automatización/LFO (`kernel-core.ts:2366`);
  - `setSnapshot` → `ensureUnit` → `createEffect`, al añadir el efecto o abrir un proyecto.
- **Medido** (`out/audit-motor/conv-set.ts`, un paso de rejilla de `decay` en cada llamada):
  **47 ms** (decay 1,8 s), **152 ms** (4 s) y **227 ms** (8 s). El quantum es de 2,67 ms, así que
  son de 18 a 85 quanta sin audio por cada paso. Arrastrar `decay` de 1 a 3 s cruza 40 pasos de la
  rejilla de 50 ms: varios segundos de cortes. Además, `setIr` tira la FDL, y la cola que sonaba se
  corta en seco.
- **Propuesta:** construir la IR **y los espectros de las particiones** fuera del hilo de audio,
  con el mismo buzón que los planes de stretch:
  - el kernel pide `convolverIr { slotId, size, decay, damp, sr }`;
  - la UI (o un worker) responde con los `Float32Array` transferidos;
  - `OrbitConvolver` cambia a la IR nueva con un fundido de 1 o 2 bloques entre el convolver viejo
    y el nuevo.

  Mientras llega, suena la IR anterior. Offline, `serveStretchRequests` ya enseña cómo servir el
  buzón en el acto, así que el render sigue siendo determinista.
- **Severidad:** alta (cortes de audio reproducibles con una perilla de fábrica).
- **¿Mueve el golden?** No en `fx-convolver`: el render offline sirve la IR antes del primer bloque.
- **Tamaño:** grande.
- **Archivos:** `dsp/convolver.ts`, `dsp/effects.ts` (ConvolverUnit), `kernel-core.ts` (buzón),
  `protocol.ts`, `render/offline.ts`, `engine.ts` (y el lado UI que sirve).

### H2 · El peor bloque del Convolver pasa del quantum

- **Dónde:** `dsp/convolver.ts:160` (`ConvStage.compute`). Las etapas de 1024 y 4096 hacen su par
  FFT + IFFT completo (2048 y 8192 puntos) **en un solo bloque**, por los dos canales.
  `spreadMac` reparte las multiplicaciones, pero no las FFT. Como 4096 es múltiplo de 1024, cada 32
  bloques coinciden las dos etapas.
- **Medido** (`out/audit-motor/conv-bench.ts`, 20 s a 48 kHz):

  | decay | media por bloque | p50 | p99 | máx |
  | --- | --- | --- | --- | --- |
  | 1,8 s | 0,46 ms | 0,08 ms | 7,0 ms | 21 ms |
  | 8 s | 0,67 ms | 0,17 ms | 7,6 ms | 17 ms |

  Quantum: 2,667 ms. Una FFT de 8192 puntos sola (`fft-bench.ts`) cuesta 0,73 ms, y el cierre de
  la etapa larga hace cuatro. El comentario de la cabecera («peor bloque 1,6 ms») está medido en
  otra carga. Aun dividiendo por 3, el p99 sigue rondando el quantum. Según `fx-bench.ts`, es de
  lejos el efecto más caro: 125 ms/s, frente a los 26 del autotune.
- **Propuesta, de menos a más:**
  1. **(medio, golden ≈)** Empaquetar L y R en una sola FFT compleja. La entrada es real:
     `FFT(xL + i·xR)` da los dos espectros por simetría, e `IFFT(YL + i·YR)` devuelve
     `yL + i·yR`. Es la mitad de FFT en las tres etapas. El MAC se queda igual.
  2. **(medio)** Desfasar el cierre de la etapa 1024 medio periodo respecto al de la 4096, para que
     no coincidan. La latencia de bloque lo permite si su desplazamiento de IR crece en lo mismo.
  3. **(grande)** Repartir la FFT de las etapas de cola entre sub-bloques: las pasadas de mariposas
     son independientes por nivel. Para eso cada etapa de bloque B tiene que cubrir desplazamientos
     ≥ 2B (esquema de Gardner/García), con la etapa de 128 llegando hasta 2048.
  4. Doblar el escalado 1/N de `Fft.inverse` en el overlap-add. Es una pasada menos y sale bit a
     bit igual si se multiplica en el mismo orden.
- **Severidad:** alta. Un solo Convolver puede tirar un quantum en una máquina cargada, y el
  callback de Chromium solo lo absorbe si el resto del bloque va holgado.
- **¿Mueve el golden?** Sí: 1 y 3 cambian el redondeo de `fx-convolver` (hash; las medidas
  perceptuales quedan dentro de tolerancia). 2 desplaza la latencia. 4 no lo mueve.
- **Tamaño:** grande (1 y 2 juntos son medio).
- **Archivos:** `dsp/convolver.ts`, `dsp/fft.ts`, `test/golden/baseline.json` (con `--accept`).

### H3 · Sin compensación de latencia (PDC): una pista con Autotune suena 5 o 17 ms tarde respecto al beat

- **Dónde:** `kernel-core.ts`, cadena de inserts de canal (`~3171`) y de pista (`~3427`). La
  `latency` de cada unidad solo se usa en la cadena de **entrada** (`runInputChain`,
  `kernel-core.ts:3675`) para alinear la toma impresa. Ni el kernel ni `compile.ts` compensan los
  inserts del mixer.
- **Medido** (`out/audit-motor/lat.ts`, un impulso por la unidad):
  - Autotune Directo: **240 muestras (5,0 ms)**.
  - Autotune Formantes: **832 muestras (17,3 ms)**.
  - Limitador: **64 muestras (1,3 ms)**, y no las declara (ver H8).

  Con el flujo del producto (voz siempre por encima del beat, dobles y ad-libs en otras pistas),
  la voz principal con Autotune sale 5 ms tarde en la reproducción **y en el export**. Contra un
  doble sin afinar, 5 ms es un filtro peine con las muescas cada 200 Hz: «phasing» en la voz.
- **Propuesta:**
  - **PDC clásico.** En `setSnapshot`, latencia por camino = suma de `latency` de los slots
    activos (canal + pista). En cada punto de suma (`routeTo`, envíos, master), las ramas más cortas
    se retrasan con una `DelayLine` preasignada hasta igualar la más larga del destino.
  - **La alternativa barata**, solo para contenido del proyecto (no para la entrada en vivo):
    adelantar los clips y eventos de esa pista `L` muestras al leerlos (`elapsedSec + L/sr` en los
    clips; disparar las notas `L` antes). No añade latencia global, pero no cubre un envío que
    salga antes del insert.

  Cualquiera de las dos cambia cuándo suena una pista con Autotune.
- **Severidad:** alta (desalinea la voz en el export, que es el entregable).
- **¿Mueve el golden?** Sí: `fx-autotune-hard`, `fx-autotune-formant` y, si el limitador declara
  latencia, `fx-master-chain`. La salida se adelanta exactamente la latencia, y las medidas lo
  verán como desplazamiento.
- **Tamaño:** grande.
- **Archivos:** `kernel-core.ts`, `dsp/effects.ts` (latencias), `protocol.ts` (si se expone),
  `test/golden/baseline.json`.

### H4 · Al desmutear o quitar un solo, sale la cola congelada de cuando se muteó

- **Dónde:** `kernel-core.ts:3427` (pista muteada: buffers a cero y **los slots no se procesan**) y
  `kernel-core.ts:3171` (canal muteado con inserts: no se procesa su cadena). El estado de delay,
  reverb y convolver se queda congelado tal cual estaba y arranca donde lo dejó al volver.
- **Medido** (`out/audit-motor/mute-tail.test.ts`): sinte con delay (feedback 0,6) en la pista 1.
  Se mutea en plena cola, se esperan **10 s** y se desmutea. Corriendo, esa cola ya estaría a unos
  −8 000 dB. Lo que sale en los 0,1 s siguientes tiene un **pico de 0,407 (−7,8 dBFS)**, casi el
  0,413 que había al mutear. Quitar un solo (`mixerAudible`) desmutea todas las pistas a la vez, así
  que todas sueltan su cola vieja juntas.
- **Propuesta:** añadir `reset?(): void` opcional a `EffectUnit`, con un cuerpo que vacía líneas y
  estado (`OrbitConvolver.clear` y `DelayLine.clear` ya existen). El kernel recuerda el `audible`
  del bloque anterior por pista y por canal con inserts, y en el flanco `false → true` llama
  `reset()` en sus unidades antes de procesar. Es entre bloques y sin alocar.

  La alternativa es seguir procesando la cadena muteada con entrada cero para que la cola decaiga
  sola. Es más «de mesa», pero cuesta CPU en cada pista muteada.
- **Severidad:** media (un estallido de audio viejo con un gesto muy común).
- **¿Mueve el golden?** No: ningún fixture mutea a mitad.
- **Tamaño:** pequeño.
- **Archivos:** `dsp/effects.ts`, `dsp/convolver.ts`, `dsp/reverb.ts`, `kernel-core.ts`, test nuevo
  `test/mute-tail-v1.test.ts`.

### H5 · Ganancias en escalera: los faders, el pan, los envíos, el mix y el mute saltan por bloque o por snapshot

- **Dónde:** el volumen y el pan de canal se aplican constantes en todo el bloque
  (`kernel-core.ts:3146`, `3203`). Lo mismo pasa con:
  - volumen, pan y ancho de pista (`3484`);
  - nivel y pan de envío (`3592`);
  - `mix` de slot (`3193`, `3453`);
  - el mute (`3427`: corte a cero en la muestra 0 del bloque).

  Los filtros sí están suavizados (`COEF_SMOOTH_SECONDS`); las ganancias no. Y el fader del mixer
  no va por el camino rápido (`ui/src/state/engine-fast-path.ts` solo cubre `effect*`). Llega por
  snapshot, con el debounce de 40 a 120 ms de `ui/src/state/app.ts`. O sea, arrastrar un fader
  da **escalones cada ≤120 ms**, no cada bloque.
- **Medido** (cálculo directo sobre un seno de 50 Hz a −5 dBFS, escalera de 128 muestras frente a
  rampa continua). Error de escalera:
  - **−41,8 dBFS RMS** en un duck de 1/16 a 140 BPM, el «bombeo» del 808;
  - −53,9 dBFS en un fade de un beat;
  - −65,9 dBFS en uno de un compás.

  Es un zumbido a ~375 Hz, justo donde el 808 no tiene nada que lo tape. Con escalones de 120 ms
  del snapshot, cada salto es un clic.
- **Propuesta:** en el kernel, guardar la ganancia **aplicada** en el bloque anterior por canal,
  pista, envío y slot, y aplicar una rampa lineal dentro del bloque
  (`g = g0 + (g1 − g0)·i/n`). Si el salto es grande (snapshot, mute), un one-pole de ~5 ms que
  cruza varios bloques. Para no mover el golden, mantener el bucle actual tal cual cuando
  `g0 === g1`: la rampa reescribe el producto `l·vol·pg` en otro orden y cambiaría el último bit.
  El mute pasa a ser una rampa a 0 en un bloque.
- **Severidad:** media.
- **¿Mueve el golden?** No con la guarda `g0 === g1`, salvo fixtures con LFO o automatización
  sobre ganancias (hoy ninguno, según `fixtures.ts`). Se confirma con `golden:update`.
- **Tamaño:** medio.
- **Archivos:** `kernel-core.ts`, `test/` (test nuevo de escalón máximo entre muestras con un fader
  en movimiento).

### H6 · Exportar stems renderiza el proyecto ENTERO una vez por stem: podarlo da de 5 a 10×

- **Dónde:** `render/offline.ts:257` (`renderStems`). Solo silencia **pistas**. Los canales que
  van a pistas silenciadas siguen sintetizando sus voces y corriendo sus inserts para tirarlo luego
  a cero.
- **Medido** (`out/audit-motor/stems.test.ts`, beat de trap con semilla 7: 6 canales, 224 beats,
  97 s de audio, 44,1 kHz):
  - 6 stems: **250 s** hoy, **46 s** con la poda (5,4×);
  - por pista y en los 32 primeros beats (`stems-dbg.test.ts`): 6,5→1,1 · 3,9→0,4 · 3,7→0,4 ·
    3,9→0,8 · 4,0→3,5 · 3,9→0,8 s.

  La poda es esta: canal con `audible: false` si su `mixerTrack` no está en
  `audibleTracksForStem ∪ sidechainKeysFor`, y fuera los `audioClips` de esas pistas. Es
  **exactamente lo que hace el solo** en `compile.ts:341` (`channel.audible &&= soloSources…`):
  el stem podado suena igual que la pista en solo dentro de la app.
- **Matiz medido:** 4 de 6 stems salen **idénticos bit a bit**. Dos difieren:
  - pista 4: a partir de 6,8 s, máx. 0,09;
  - pista 5: desde la muestra 64, máx. 0,45.

  Hay estado **compartido entre canales**: el robo de voces es global (`MAX_VOICES = 64`,
  `kernel-core.ts:186`) y el pool de cuerdas de Prisma es de módulo (`prisma-voice.ts:249`,
  `pluckFree`, 48 líneas). Con todo sonando, un canal pierde voces o cuerdas por culpa de los
  demás. El podado es el que no las pierde. Es decir: el podado es más fiel a la pista en solo, y el
  de hoy es más fiel a «lo que pasaba en la mezcla».
- **Propuesta:** podar en `renderStems` y decirlo en el comentario (el stem es la pista en solo).
  Si se quiere conservar la equivalencia exacta con la mezcla, la otra vía es un solo render con
  N buses de salida. Eso es grande.
- **Severidad:** media (export de stems 5× más lento de lo necesario).
- **¿Mueve el golden?** No: el golden no renderiza stems. Sí cambia bits de algunos stems, por lo
  dicho.
- **Tamaño:** pequeño (la poda).
- **Archivos:** `render/offline.ts`, `test/stems-v1.test.ts`.

### H7 · El fin de nota va a granularidad de bloque: cada nota se acorta entre 0 y 2,7 ms

- **Dónde:** `kernel-core.ts:3097`. El `noteOff` se da si `posBeats >= offBeat` **después** de
  avanzar `posBeats` al final del bloque y **antes** de renderizarlo. El release empieza en la
  muestra 0 del bloque en el que cae el fin, no en su muestra. El note-on sí es exacto
  (`pendingOffset`).

  Resultado: el gate de cada nota tiene un jitter de 0 a 127 muestras, y una nota que nace y muere
  dentro del mismo bloque suena entera en release. En hats de 1/32 a 140 BPM (54 ms) son hasta un
  5 % de la nota, y varía nota a nota.
- **Propuesta:** `renderInto` ya acepta `[from, to)`. El kernel puede partir el render de la voz:
  `renderInto(…, from, k)`, `noteOff()`, `renderInto(…, k, n)`, con
  `k = round((offBeat − blockStart)/spb)`. Las voces no cambian.
- **Severidad:** media (timing). **¿Mueve el golden?** Sí, casi todos los `inst-*`: el release se
  desplaza hasta 2,7 ms. **Tamaño:** medio.
- **Archivos:** `kernel-core.ts`, `test/golden/baseline.json` (con `--accept`).

### H8 · El limitador no declara su latencia (64 muestras)

- **Dónde:** `dsp/effects.ts:195` (`LimiterUnit`, `LOOKAHEAD = 64`). No tiene `latency`.
- **Efecto:** en una cadena de **entrada**, `runInputChain` suma `latency` para alinear la toma
  impresa con la cruda, así que un limitador ahí la deja 64 muestras corrida. También es una pieza
  que H3 necesita.
- **Propuesta:** `readonly latency = LOOKAHEAD;`.
- **Severidad:** baja. **¿Mueve el golden?** No (el valor solo se lee en la entrada).
  **Tamaño:** pequeño.
- **Archivos:** `dsp/effects.ts`, `test/input-fx-kernel.test.ts`.

### H9 · Techo obsoleto en `alloc-dsp-heap-v1`: `fx-strip-eq` a 3600 KB/s cuando mide 6,5

- **Dónde:** `test/alloc-dsp-heap-v1.test.ts:128`. El comentario dice que `StripEq` llama a
  `Biquad.tick` por muestra (~3 MB/s), pero ya va por `processBlock` (`kernel-core.ts:4138`).
- **Medido:** `fx-strip-eq` **6,5 KB/s** (`out/audit-motor/dsp-heap.tsv`). Con ese techo, una
  regresión de 500 veces pasaría en verde.
- **Propuesta:** borrar la entrada (pasa con el `BUDGET` de 40) y su párrafo del comentario.
- **Severidad:** baja (red de seguridad desafilada). **¿Mueve el golden?** No. **Tamaño:** pequeño.
- **Archivos:** `test/alloc-dsp-heap-v1.test.ts`.

### H10 · Compresor: `log10` + `pow` por muestra también bajo el umbral

- **Dónde:** `dsp/effects.ts:151`. Por debajo de `threshold − knee/2`, `gr = 0` y
  `g = 10^0 · makeup = makeup` exacto, pero se calculan igual el `log10` y el `pow`.
- **Medido** (`out/audit-motor/micro.ts`, la mitad del tiempo bajo el umbral): **6,96→4,68** y
  **5,44→4,83 ms/s** (de 10 a 30 %), con **0 muestras distintas**. La candidata compara la
  envolvente con `10^((thr − knee/2)/20)`, precalculado en `setParams` con un margen de 1e-12 para
  que el borde vaya por el camino largo.
- **Severidad:** baja (hay un compresor en casi cada pista). **¿Mueve el golden?** No
  (0 diferencias medidas; se confirma con `golden:update`). **Tamaño:** pequeño.
- **Archivos:** `dsp/effects.ts`.

### H11 · Chorus y distorsión: constantes recalculadas por muestra

- **Chorus** (`effects.ts:493`): `Math.sqrt((1 ± pan)/2)` por voz y por muestra, cuando solo
  depende de `v` y `voices`. Precalculado en `setParams` y con las fases en `Float64Array`
  (`micro.ts`): **28,6→25,3** y **14,9→14,0 ms/s**, **0 muestras distintas**. El grueso es el
  `Math.sin` por voz.
- **Distorsión** (`effects.ts:647`): `Math.tanh(k * 0.25)` en el denominador, por muestra, es
  constante en el bloque. Sacarlo del bucle da el mismo double: bit a bit igual por construcción.
  La mitad de los `tanh` del modo por defecto.
- **Severidad:** baja. **¿Mueve el golden?** No. **Tamaño:** pequeño.
- **Archivos:** `dsp/effects.ts`.

### H12 · Phaser: 2·etapas `Math.tan` + `pow` + `sin` por muestra

- **Dónde:** `effects.ts:582`. Por muestra se recalcula `Allpass1.set` en cada etapa y canal
  (8 `tan` con 4 etapas), aunque luego un one-pole de 5 ms los suaviza. Medido en `fx-bench.ts`:
  22 ms/s, el tercer efecto más caro.
- **Propuesta:** LFO y `set` cada 16 muestras. El one-pole ya rellena la escalera, y el barrido es
  de décimas de Hz. Calcular `apsR` como `apsL·1,03` no ahorra `tan`.
- **Severidad:** baja. **¿Mueve el golden?** Sí, `fx-phaser` (diferencia mínima; aceptar tras
  escuchar). **Tamaño:** pequeño.
- **Archivos:** `dsp/effects.ts`, `test/golden/baseline.json`.

### H13 · Export a 16 bits sin dither

- **Dónde:** `render/wav.ts:49` y `render/flac.ts:297`: `Math.round(x·32767)` sin ruido de dither.
  En `packages/*/src` no aparece «dither» en ningún sitio.
- **Efecto:** en colas de reverb y fades de un master a −14 LUFS, la cuantización a 16 bits es
  distorsión correlada con la señal, no ruido. Se oye con ganancia alta o tras normalizar.
- **Propuesta:** TPDF (dos uniformes del LCG determinista de `osc.ts`, ±1 LSB) solo a 16 bits, con
  semilla fija para que dos exports den el mismo archivo. A 24 bits y en float, nada.
- **Severidad:** baja a media (calidad del entregable). **¿Mueve el golden?** No: el golden
  compara el render en float y los flujos Opus, no el WAV. Sí cambia el hash de los tests de
  WAV/FLAC de 16 bits. **Tamaño:** pequeño.
- **Archivos:** `render/wav.ts`, `render/flac.ts`, `test/flac.test.ts`.

### H14 · Prisma es ~80 % del coste de un beat real

- **Medido** (`out/audit-motor/trap-cost.test.ts`, trap con semilla 7, 20 s a 48 kHz, cada canal
  solo). Todo junto: **28,7 %** de tiempo real.

  | canal | coste |
  | --- | --- |
  | drums (sampler) | 2,6 – 2,9 % |
  | 808 (Prisma mono + compresor) | 4,4 % |
  | **pad (Prisma, unísono 3, release 3,5 s)** | **23,8 %** |
  | resto | 3,3 % |

  Perfil del pad solo (`prisma-prof.ts`, `--cpu-prof`): **58 % en los `block()` de los
  osciladores**, 7 % en `layersPass`, 12 % en el kernel.
- **Qué hay:** el oscilador de tabla (`prisma-voice.ts:352`) ya está escrito en línea. Lo que
  queda por muestra:
  - 4 lecturas con interpolación (dos mips × dos formas, por el morph de `wave = 0,5`);
  - las búsquedas `TABLES[lo*MIPS+m]`;
  - `mipPos` (un `log2`) en cada muestra en que `dt` cambia, que con LFO o glide de tono es
    en todas.
- **Propuestas:**
  - **(bit a bit igual)** Sacar del bucle `ta/tb/tc/td` y recalcularlos solo cuando cambian `lo`,
    `m0` o `m1`.
  - **(mueve el golden)** Mips y fundido por bloque o cada 16 muestras en vez de por muestra.
  - **(mueve el golden)** Limitar las voces en release de un pad (hoy se acumulan hasta 80).

  Antes, un perfil con números de línea reales (el de tsx los colapsa) para elegir.
- **Severidad:** media (es el que manda en la CPU). **¿Mueve el golden?** El primero no; los otros
  dos sí (`inst-prisma-default`). **Tamaño:** grande (investigación + escucha).
- **Archivos:** `dsp/prisma-voice.ts`.

---

## No es un bug

- **`updateEffectTempos` dentro de `process()`.** La firma del lint dice «lo llama solo
  `setSnapshot`», y es falso: `syncEffectTempos` lo llama en cada bloque en que cambia el tempo,
  que con una curva de tempo son todos. Usa `for…of` y `?? []`. **Medido** con tempo en rampa y un
  delay: 8,0 KB/s frente a 8,6 sin curva, o sea, nada atribuible (V8 elimina los iteradores aquí).
  Sobra corregir el comentario de la firma.
- **`encodeWav` con `for (const ch of [left, right])` por muestra.** Parecía un array por frame.
  Medido (`wav-bench.ts`, 3 min en estéreo): 453 frente a 447 ms a 16 bits y 406 frente a 466 a
  24, salida idéntica. V8 lo elimina; no vale la pena tocarlo.
- **`renderProject` guarda un `slice()` por bloque y concatena al final.** Son ~33 000 copias de
  512 B en 97 s de audio, despreciables frente a los 50 s de DSP del mismo render. Preasignar con
  la estimación y doblar sería más limpio, pero no se notaría.
- **Ley de pan con `1.414` y no `Math.SQRT2`.** Al centro da 0,99985 (−0,0013 dB). Cambiarlo
  movería todo el golden por un error inaudible.
- **Voces de un canal muteado que siguen renderizándose** (`kernel-core.ts:3145`). Es a propósito
  (comentario): la envolvente sigue avanzando para que desmutear no las haga nacer a mitad.
- **El LCG `Noise` y las semillas de Prisma** no comparten estado de módulo entre voces. El único
  estado de módulo es el pool de cuerdas (ver H6), que está documentado como tal.
- **FLAC de 24 bits: 3,8 s por 3 min de estéreo.** Corre en el worker de export; aceptable.
- **Exports sin uso fuera de su archivo** (`keyScalePcs`, `chordPcs`, `polyblep`,
  `MultiSamplerVoice`, `epochMarks`, `MAX_IR_SECONDS`, `ENGINE_VERSION`,
  `PVOC_THRESHOLD_SEMITONES`, `sidechainKeysFor`). Se usan dentro de su módulo o son API pública
  del paquete. No es código muerto.

## No pude comprobar

- **El comportamiento real en el worklet de Electron** (subejecuciones con H2, cortes con H1): todo
  se midió en Node con el mismo `KernelCore`. El callback de Chromium agrupa varios quanta, y solo
  la app con el medidor de carga dice cuánto se come un pico de 7 ms. La forma de comprobarlo es la
  de la memoria «Ver la app por CDP»: Convolver en el master, girar `decay` y mirar el
  `KernelLoadMeter` y los underruns.
- **Los absolutos de CPU:** la máquina tenía otros agentes; el PLAN midió el beat al 16 % y aquí
  sale al 28,7 %. Las comparaciones antes/después sí son válidas.
- **Dónde exactamente empaqueta el Autotune:** el perfilador de heap bajo vitest da nombres de
  función pero no líneas fiables. A2 se apoya en el patrón ya resuelto en el mismo archivo, no en
  la línea exacta.
- **Si H5 se oye en la app con el fader real:** el escalón de 120 ms viene del debounce de la UI
  (lane de estado), y su medida aquí es analítica.
- **Otras frecuencias de muestreo en tiempo real** (44,1 y 96 kHz). A 96 kHz, H1 dura el doble
  (IR del doble de muestras), por construcción; no se midió.
- **Prisma con perfil por línea:** `--cpu-prof` bajo tsx colapsa las líneas; H14 se queda a nivel
  de función.

---

## Tabla

| # | Hallazgo | Severidad | Tamaño | ¿Golden? | Archivos |
| --- | --- | --- | --- | --- | --- |
| A1 | Automatización de params: escribir solo si cambia; aceptar ~12 KB/s con la curva en movimiento | baja | pequeño (paso 1) / grande (paso 2) | no | `kernel-core.ts`, `alloc-heap-v1.test.ts` |
| A2 | Autotune 52–83 KB/s: `pickNote` y estado de control a `Float64Array` | baja | pequeño-medio | no | `dsp/autotune.ts`, `alloc-dsp-heap-v1.test.ts` |
| H1 | Convolver regenera su IR en el hilo de audio (47–227 ms por paso) | alta | grande | no | `dsp/convolver.ts`, `dsp/effects.ts`, `kernel-core.ts`, `protocol.ts`, `render/offline.ts`, `engine.ts` |
| H2 | Peor bloque del Convolver ~7 ms (p99) > quantum | alta | grande (medio: L+R en una FFT y desfase) | sí (`fx-convolver`) | `dsp/convolver.ts`, `dsp/fft.ts` |
| H3 | Sin PDC: Autotune 5/17 ms tarde respecto al beat, también en export | alta | grande | sí (`fx-autotune-*`, `fx-master-chain`) | `kernel-core.ts`, `dsp/effects.ts` |
| H4 | Cola congelada al desmutear o quitar un solo (−7,8 dBFS tras 10 s) | media | pequeño | no | `dsp/effects.ts`, `dsp/convolver.ts`, `dsp/reverb.ts`, `kernel-core.ts` |
| H5 | Ganancias en escalera (fader por snapshot, mute en seco): zumbido −42 dBFS en un duck | media | medio | no (con guarda) | `kernel-core.ts` |
| H6 | Stems renderizan todo por stem: poda 5,4× (igual al solo) | media | pequeño | no | `render/offline.ts`, `stems-v1.test.ts` |
| H7 | Note-off a granularidad de bloque (0–2,7 ms antes) | media | medio | sí (`inst-*`) | `kernel-core.ts` |
| H8 | Limitador no declara `latency` (64) | baja | pequeño | no | `dsp/effects.ts` |
| H9 | Techo `fx-strip-eq` 3600 KB/s (mide 6,5) | baja | pequeño | no | `alloc-dsp-heap-v1.test.ts` |
| H10 | Compresor: `log10`/`pow` bajo el umbral (−10/30 %, bit a bit igual) | baja | pequeño | no | `dsp/effects.ts` |
| H11 | Chorus (`sqrt` por voz) y distorsión (`tanh` constante) por muestra | baja | pequeño | no | `dsp/effects.ts` |
| H12 | Phaser: `tan` por etapa y muestra | baja | pequeño | sí (`fx-phaser`) | `dsp/effects.ts` |
| H13 | Export a 16 bits sin dither | baja-media | pequeño | no | `render/wav.ts`, `render/flac.ts` |
| H14 | Prisma ≈ 80 % del coste de un beat (pad 23,8 %) | media | grande | parcial (`inst-prisma-default`) | `dsp/prisma-voice.ts` |
