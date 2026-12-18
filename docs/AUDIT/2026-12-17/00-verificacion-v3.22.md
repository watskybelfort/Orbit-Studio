# Paso 0 — verificación de lo entregado en la v3.22.0 («respira»)

Revisión de solo lectura del 17-12-2026 sobre `v3.21.0..v3.22.0` (22 commits,
72 archivos). HEAD = `v3.22.0` (`d88a217`). Se contrastó lo prometido (cabecera
de `docs/PLAN.md`, mensajes de commit, `README.md`, `docs/FEATURES.md`,
`docs/GOLDEN.md`, `docs/ARCHITECTURE.md`) con el código que quedó. No se tocó
código ni git; solo se corrieron tests acotados por archivo y el banco de
stretch.

Resumen: lo central funciona y está cableado de verdad (el plan de stretch, el
despachador del puente de Claude, las capas de cursor de Playlist y Piano Roll,
el golden). Los fallos que se encontraron son de **clase sin cerrar** (el
arreglo entró en unos lienzos o unas voces y no en sus gemelos), de
**documentación que se quedó atrás** respecto a commits posteriores de la
misma versión, y de **cifras de rendimiento que no se reproducen**.

---

## Hallazgos

### H1 · Los lienzos que no pasaron a `fitCanvas`: el Orbit Scope se realoja en cada fotograma a 125/150 %

- **Dónde:** `packages/ui/src/scope/ScopePanel.tsx:85` (bucle rAF permanente),
  `packages/ui/src/editors/automation/AutomationEditor.tsx:555`,
  `packages/ui/src/editors/audio/AudioEditor.tsx:269`,
  `packages/ui/src/editors/audio/VocalNotesView.tsx:151`.
- **Prometido:** commits `1021fef` y `3243ee2` («el lienzo ya no se borra ni
  emborrona con la escala de Windows al 125/150 %»); la cabecera de
  `editors/canvas/canvas-paint.ts` explica la causa: `canvas.width !== w * dpr`
  con dpr fraccionario da SIEMPRE distinto, así que cada dibujo reasigna el
  tamaño (borra y realoja el búfer) y la escala no casa con el búfer truncado.
- **Hay:** el arreglo (`fitCanvas`/`backingSize`) entró en Playlist,
  SectionLane, Piano Roll y los espectros del Mixer. Los cuatro lienzos de
  arriba conservan el patrón exacto que la cabecera describe como bug. El peor
  es `ScopePanel`: su `drawLoop` corre en cada fotograma mientras el Scope está
  abierto, así que a 125 % realoja el búfer y hace `getComputedStyle` 60–240
  veces por segundo — el mismo coste que el Mixer dejó de pagar en `3243ee2`
  («Igual que el Orbit Scope», dice el propio Mixer en su bucle).
  `SampleWave.tsx:86` y `PluginView.tsx:189` redondean el tamaño pero siguen
  con `setTransform(dpr)` en vez de la escala exacta del búfer (borroso leve).
- **Cómo se comprueba:**
  `grep -rnE "\.width (!==|=) [^;]*\* ?dpr" packages/ui/src` lista los cuatro;
  en la app, Windows al 125 %, abrir el Orbit Scope y perfilar: un
  `canvas.width =` por fotograma.
- **Severidad:** medio (Scope) / bajo (los otros tres: solo redibujan por
  dependencias, pero salen borrosos).
- **Propuesta:** pasar los seis a `fitCanvas(canvas, w, h, dpr)` y
  `setTransform(size.scaleX, 0, 0, size.scaleY, 0, 0)`; en `ScopePanel`, además,
  `TokenCache` por versión de tema en vez de `getComputedStyle` por fotograma.
  Añadir a `packages/ui/test/canvas-paint.test.ts` un test de fuente que falle
  si algún `.tsx` de `packages/ui/src` vuelve a escribir `canvas.width = … * dpr`
  sin `fitCanvas` (la clase, no el archivo).
- **Archivos:** `ScopePanel.tsx`, `AutomationEditor.tsx`, `AudioEditor.tsx`,
  `VocalNotesView.tsx`, `SampleWave.tsx`, `PluginView.tsx`,
  `packages/ui/test/canvas-paint.test.ts`.

### H2 · La clase «`tick` por muestra que devuelve un double» solo se cerró en el 808 y la batería

- **Dónde:** `packages/engine/src/dsp/reverb.ts:114-119` (`Comb.tick`,
  `AllpassFV.tick` por muestra y canal), `dsp/effects.ts:150, 588-589,
  793-794, 827, 865` (seguidor, allpass del phaser, `SVF.tick` del autofiltro,
  compresor, HP del mono), `dsp/prisma-voice.ts:1736-1737` (`filtL.tick` /
  `filtR.tick`), `dsp/voices.ts:127, 210, 233, 322, 380-382, 579, 701, 1005,
  1103` (`ADSR.tick()`).
- **Prometido:** `3bf3324` diagnostica que `this.tone.tick(s, 0)` por muestra
  sale empaquetado en HeapNumber «cuando V8 no inlinea la llamada, cosa que
  depende de lo que el proceso haya ejecutado antes. En el worklet, donde
  suenan instrumentos y efectos de todo tipo, esa historia es la normal»; PLAN:
  «Basura en el worklet: … de MB/s a casi cero».
- **Hay:** se reescribieron `Sub808Voice` y `DrumVoice` por bloques; el resto
  de llamadas por muestra con el mismo perfil (método de otra clase, double de
  vuelta) siguen. Pasan `alloc-dsp-heap-v1` porque cada fixture se mide en un
  `KernelCore` recién creado, con la historia de inlineado de ese fixture solo
  — justo la condición que el propio `3bf3324` dice que no es la del worklet.
  El control del test («y la medida muerde») demuestra que un `tick` no
  inlineado empaqueta.
- **Cómo se comprueba:** variante de `alloc-dsp-heap-v1` que, antes de medir
  cada fixture, haga sonar en el MISMO proceso todos los demás (historia
  megamórfica como la del worklet), y mirar `fx-reverb`, `fx-autofilter`,
  `inst-prisma-default` y cualquier voz con `ADSR`.
- **Severidad:** medio (la afirmación «casi cero en el worklet» no está
  demostrada; si salta, es GC en el hilo de audio).
- **Propuesta:** (1) el test de «historia mezclada» de arriba como caso de
  `alloc-dsp-heap-v1`; (2) lo que dé positivo, a `processBlock`/`fill` como se
  hizo con `SVF`, `Biquad` y `Noise` (`ADSR.fill(buf, n)`,
  `Comb.processBlock`).
- **Archivos:** `packages/engine/test/alloc-dsp-heap-v1.test.ts`,
  `dsp/reverb.ts`, `dsp/effects.ts`, `dsp/env.ts`, `dsp/voices.ts`,
  `dsp/prisma-voice.ts`.

### H3 · La cifra del stretch no se reproduce: hoy 132–147 ms/s con plan, no 27

- **Dónde:** `docs/PLAN.md:32` («6 clips 253 → 27 ms/s, mismo sonido»);
  `packages/engine/bench/stretch-bench.ts`.
- **Prometido:** PLAN y `2dd9bcd`: 253 → 27 ms de CPU por segundo con 6 clips.
  `8794a92` ya corrige a «~26 → ~49» por la lectura sinc, pero el PLAN se
  quedó con el 27 y con «mismo sonido» (el sonido sí cambió en `8794a92` y
  `c0b0e75`).
- **Hay:** `npx tsx packages/engine/bench/stretch-bench.ts 6 10 ambos` en esta
  máquina (CPU al 20 %, sin saturar): `inline 443,1 ms/s`, `plan 147,4 ms/s`;
  repetido solo `plan`: `131,8 ms/s`. La mejora relativa sigue (×3), pero el
  número absoluto es 3–5 veces el documentado y la proporción no es la ×9
  anunciada.
- **Cómo se comprueba:** el comando de arriba; para atribuirlo, el mismo banco
  en `2dd9bcd`, `8794a92`, `c0b0e75` y `v3.22.0` en la misma máquina (lo que
  no se pudo hacer aquí sin tocar git).
- **Severidad:** medio (afirmación de rendimiento que no se sostiene con su
  propio banco).
- **Propuesta:** medir la serie de commits con el banco, corregir la línea del
  PLAN con la cifra de `v3.22.0` y la máquina, y si el salto viene de
  `pairCoherence`/sinc por par de grains, abrir tarea de coste. Que el banco
  imprima el commit y la carga de CPU junto al número.
- **Archivos:** `docs/PLAN.md`, `packages/engine/bench/stretch-bench.ts`
  (opcional), y lo que diga la bisección en `kernel-core.ts`/`render/stretch.ts`.

### H4 · Las cifras de cabecera (36 → 16 %, 49 → 17 %, Prisma ×1,7) no tienen medida reproducible en el repo

- **Dónde:** `docs/PLAN.md:20-24`, `README.md` («v3.22.0 — respira»), commit
  `09b0776`.
- **Prometido:** «Medido en la app … medidor de CPU del motor, mediana 36 % →
  16 % solo MIDI y 49 % → 17 % con audio»; «Prisma ×1,7 / catálogo entero
  ×1,62» con «banco (ms por segundo de audio por voz)».
- **Hay:** no hay script que reproduzca la medida en la app (trap de 6 partes,
  semilla 7, 84 clips) ni banco de Prisma en `packages/engine/bench/` (solo
  `stretch-bench.ts` y `stretch-quality.ts`); `grep -rln "semilla 7|84 clips"`
  solo encuentra texto.
- **Cómo se comprueba:** `ls packages/engine/bench`;
  `grep -rn "prisma" packages/engine/bench`.
- **Severidad:** bajo (no hay indicio de que sea falso, pero no se puede
  repetir y H3 muestra que las cifras derivan).
- **Propuesta:** `packages/engine/bench/prisma-bench.ts` (presets del catálogo,
  ms/s por voz, como `stretch-bench`) y un `tools/qa/engine-load.mjs` que monte
  el proyecto de la medida por CDP (`tools/qa/cdp.mjs` ya existe) y lea el
  medidor; citar ambos en el PLAN.
- **Archivos:** `packages/engine/bench/prisma-bench.ts` (nuevo),
  `tools/qa/engine-load.mjs` (nuevo), `docs/PLAN.md`.

### H5 · Documentación que sigue diciendo «sin plan suena bit a bit igual»

- **Dónde:** `docs/ARCHITECTURE.md:147-148`;
  `packages/engine/src/render/stretch-plan.ts:29-31`;
  `packages/engine/src/protocol.ts:494`;
  `packages/engine/src/render/stretch-sources.ts:19`;
  `packages/engine/src/kernel-core.ts:1059`.
- **Prometido:** `c0b0e75` quitó las anclas: el respaldo en línea es exacto
  solo hasta `GRAIN_FALLBACK_SPAN` (4) grains del ataque y «más allá arranca
  APROXIMADO … y vuelve a la cadena exacta cuando llega el plan (un empalme sin
  alinear al llegar, una vez)» (`render/stretch.ts:200-218`, y así lo cuenta
  `docs/GOLDEN.md`).
- **Hay:** cinco sitios siguen afirmando que sin plan «suena igual» / «bit a
  bit igual». El propio `test/stretch-plan-v1.test.ts:276` comprueba lo
  contrario («sin plan, el respaldo se desvía»). Es decir: en vivo, tras un
  seek o un cambio de tempo, lo que suena hasta que llega el plan NO es lo que
  da el export.
- **Cómo se comprueba:** `grep -n "suena igual\|bit a bit igual"` en esos
  archivos frente a `render/stretch.ts:200-218`.
- **Severidad:** bajo (doc), pero relevante para H6.
- **Propuesta:** reescribir las cinco frases: «sin plan, exacto avanzando
  desde el ataque; aproximado tras un salto lejos del ataque hasta que llega el
  plan; el export siempre usa el plan».
- **Archivos:** los cinco listados.

### H6 · Minimizada, el planificador de stretch corre a 1 tarea/s: el ahorro de CPU desaparece justo en el caso que arregló la versión

- **Dónde:** `packages/engine/src/render/stretch-plan.ts:276`
  (`schedule = setTimeout(run, 0)`, trozos de 6 ms) y
  `apps/desktop/src/main/index.ts:99` + `594-612` (solo
  `disable-renderer-backgrounding`; `webPreferences` sin
  `backgroundThrottling: false`).
- **Prometido:** PLAN/README: «Con la ventana minimizada, Orbit ya no se queda
  mudo», y el comentario de `index.ts` (un DAW «tiene que seguir trabajando
  minimizado (… atender a Claude)»).
- **Hay:** el switch mantiene la prioridad del proceso, pero no quita el
  estrangulado de temporizadores de una página oculta (Chromium: ~1 vez por
  segundo, y alineado a 1 minuto para cadenas largas tras 5 min oculta; eso lo
  controla `backgroundThrottling`, no este switch). El `StretchPlanner` se
  reprograma con `setTimeout(…, 0)` en cada trozo de 6 ms, así que con la
  ventana oculta calcula ~6 ms por segundo. Caso real: Claude cambia el tempo
  (`compose_beat`, `set_tempo`) con la ventana minimizada → todas las claves
  de plan cambian → el kernel vuelve al cálculo en línea (el coste de la
  v3.21) y, tras el salto, al respaldo aproximado de H5, durante lo que tarde
  el planificador estrangulado. No rompe el sonido, pero anula la ganancia en
  el escenario que esta versión dice cubrir.
- **Cómo se comprueba:** con 84 clips estirados, minimizar, cambiar el tempo
  por el puente de Claude y leer por CDP `engine` → número de clips con plan
  (`stretchPlannedClips` vía un `queued`/diagnóstico) y el medidor de CPU
  durante 30 s; comparar con la ventana visible. No se pudo correr aquí.
- **Severidad:** medio (a confirmar en la app).
- **Propuesta:** programar el planificador con un `MessageChannel`
  (`port.postMessage` no se estrangula como `setTimeout` en páginas ocultas) o
  sacarlo a un Worker dedicado; alternativa más ancha:
  `backgroundThrottling: false` en la ventana principal, medida en batería.
  Test: inyectar un `schedule` y comprobar que `engine.ts` no usa
  `setTimeout` (lectura de fuente).
- **Archivos:** `packages/engine/src/engine.ts` (pasar `schedule`),
  `packages/engine/src/render/stretch-plan.ts`, opcional
  `apps/desktop/src/main/index.ts`, `packages/engine/test/stretch-plan-v1.test.ts`.

### H7 · Las mejoras de sonido de Prisma y la cuerda pulsada no tienen test que fije sus medidas

- **Dónde:** `packages/engine/src/dsp/prisma-voice.ts:613-727` (cuerda),
  mips (`a59eeb3`), drive ×2 (`cfc67f4`), ruido con unísono (`55c63fe`).
- **Prometido:** «< 1 cent de C2 a E7»; «peor alias −81,2 dB», «salto de
  agudos entre semitonos 1,6 dB»; «alias sierra C4 drive 0,6: −43,9 dB»;
  «correlación 0,34–0,56 → 0,002».
- **Hay:** solo hashes en `prisma-bitexact.test.ts` (que el propio flujo
  regraba en cada cambio) y un test grueso de mips en `prisma-v1.test.ts:387`.
  Ningún fixture del golden lleva cuerda pulsada ni ruido con unísono (lo
  dicen los commits). El stretch sí tiene su `stretch-quality-v1`; Prisma no.
- **Cómo se comprueba:** `grep -rln -i "cents\|alias\|correlaci" packages/engine/test`.
- **Severidad:** medio (una regresión de afinación o de alias pasaría con un
  hash regrabado).
- **Propuesta:** `packages/engine/test/prisma-quality-v1.test.ts` con cuatro
  medidas con tolerancia: afinación de la cuerda (cents por autocorrelación en
  C2, F#4, C7), alias de una sierra con drive 0,6 en C4, continuidad de agudos
  entre semitonos (teclas 60–72) y correlación L/R de una capa de ruido con
  unísono. Y un fixture de golden con pluck.
- **Archivos:** `packages/engine/test/prisma-quality-v1.test.ts` (nuevo),
  `packages/engine/test/golden/fixtures.ts` (+ línea base aceptada a
  conciencia).

### H8 · `docs/GOLDEN.md` no cuenta dos de los diffs de sonido aceptados y tiene dos secciones «5»

- **Dónde:** `docs/GOLDEN.md:202` y `:226`.
- **Prometido:** regla 5 de `CLAUDE.md` («el porqué de cada decisión, con sus
  medidas, en `docs/GOLDEN.md`»); PLAN: «cuatro cambios de sonido aceptados».
- **Hay:** la sección nueva «5. Calidad del stretch y la cadena sin anclas
  (v3.22)» dice «Dos aceptaciones» y solo cubre el stretch. Los diffs de
  `a59eeb3` (mips de Prisma: `inst-prisma-default`, 4 medidas) y `cfc67f4`
  (drive ×2: `inst-prisma-default`, 13 medidas, Δ ≤ 0,17 dB) movieron la línea
  base y solo están explicados en el mensaje de commit. Además hay dos
  `### 5.` (la nueva y la del Autotune v3.19).
- **Cómo se comprueba:** `grep -n -i "mip\|drive" docs/GOLDEN.md` (nada de
  v3.22); `git show --stat a59eeb3 cfc67f4` (ambos tocan `baseline.json`).
- **Severidad:** bajo.
- **Propuesta:** añadir «Prisma: mips cada 4 semitonos y drive ×2 (v3.22)»
  con las tablas de los dos commits y renumerar la sección.
- **Archivos:** `docs/GOLDEN.md`.

### H9 · Techo obsoleto en `alloc-dsp-heap-v1`: `fx-strip-eq` sigue con 3600 KB/s

- **Dónde:** `packages/engine/test/alloc-dsp-heap-v1.test.ts:118-128`.
- **Prometido:** `b04b47d`: `StripEq` por bloques, «< 0,1 KB/s» en los filtros.
- **Hay:** el arreglo está (`kernel-core.ts:4138`, `processBlock`), pero el test
  de `dsp/` mantiene a `fx-strip-eq` como excepción con techo de 3600 KB/s y un
  comentario que dice que «llama a `Biquad.tick` por muestra: ~3 MB/s». Ese
  techo dejaría pasar una regresión de 3,5 MB/s en `dsp/` para ese fixture
  (hoy la cubre a medias `alloc-heap-v1`, con otro proyecto).
- **Cómo se comprueba:** leer el `CEILING` y `StripEq.process`.
- **Severidad:** bajo.
- **Propuesta:** quitar `fx-strip-eq` de `CEILING` (vuelve al `BUDGET` de 40)
  y su párrafo.
- **Archivos:** `packages/engine/test/alloc-dsp-heap-v1.test.ts`.

### H10 · El código nuevo de `render/stretch.ts` que corre por muestra no lo vigila el lint de alocaciones

- **Dónde:** `eslint.config.js:296-299` (`entries: ['wsolaAlign']` para
  `render/stretch.ts`); `render/stretch.ts:248-330` (`GrainChain.load`,
  `anchor`, `link`, `firstSilent`) y `:426-470` (`SourceReader.read`).
- **Prometido:** regla dura 2 (cero alocaciones en el hilo de audio) y el
  comentario del propio config («lo que llega al bloque es `wsolaAlign`»).
- **Hay:** desde esta versión llegan al bloque también `GrainChain` y
  `SourceReader` (los llama `readGrainPair` por muestra/grain). Hoy no alocan
  (revisado a mano), pero ni el lint ni `stretch-wsola-v1` («no aloca», que
  solo lee `wsolaAlign` y `corr`) los cubren; el comentario del config quedó
  desfasado.
- **Cómo se comprueba:** leer las entradas del override de `stretch.ts`.
- **Severidad:** bajo.
- **Propuesta:** `entries: ['wsolaAlign', 'load', 'anchor', 'link',
  'firstSilent', 'read']` y actualizar el comentario.
- **Archivos:** `eslint.config.js`.

### H11 · `docs/FEATURES.md` no tiene ni una fila de la v3.22

- **Dónde:** `docs/FEATURES.md` (`grep -c "| v3.22 |"` → 0; v3.21 tiene 6,
  v3.20 tiene 9).
- **Prometido:** el PLAN remite a FEATURES para las funciones por versión.
- **Hay:** solo se actualizó el contador del golden (fila v3.7). Faltan el
  plan de stretch, la calidad del stretch, los mips/drive/ruido de Prisma, la
  cuerda afinada, la capa de cursor y nitidez de los editores, y la app
  minimizada / puente de Claude con recarga.
- **Severidad:** bajo.
- **Propuesta:** filas `| v3.22 |` en las secciones de motor, editores y
  Claude, con las cifras ya corregidas por H3.
- **Archivos:** `docs/FEATURES.md`.

---

## Verificado y correcto

- **Tests nuevos de la versión, en verde**: 16 archivos / 148 tests
  (`stretch-plan-v1`, `stretch-sources-v1`, `stretch-quality-v1`,
  `prisma-bitexact`, `alloc-heap-v1`, `alloc-dsp-heap-v1`,
  `hang-claude-dispatch`, `hang-renderer-priority`,
  `claude-bridge-listener-once`, `canvas-env`, `canvas-paint`,
  `mixer-spectrum-gate`, `pianoroll-playhead`, `playlist-pattern-preview`,
  `playlist-playhead-layer`, `playlist-wave-paint`) con `npx vitest run <rutas>`.
- **Golden**: `golden.test.ts` + `prisma-v1` + `stretch-wsola-v1`, 91 tests en
  verde sobre `v3.22.0`; la línea base tiene 30 fixtures y entra
  `audio-clip-sustained` como dice FEATURES/CLAUDE.md.
- **Plan de stretch cableado de punta a punta** (no es lógica huérfana):
  kernel pide (`bindStretchPlans` → `stretchOutbox`), el worklet lo envía tras
  cada mensaje y tras un `process()` con snapshot en cola
  (`kernel.worklet.ts`), `engine.ts` lo atiende con `StretchPlanner` y
  devuelve `stretchPlan`; el render offline lo sirve con
  `serveStretchRequests` (`render/offline.ts`), así que el golden vigila el
  plan. Leído en código.
- **Sample reemplazado con el mismo id**: `loadSample` es el único camino
  (`grep "'loadSample'"`), `engine.ts` llama a `keepStretchSource` → `forget`
  → `forgetSample` ANTES de mandar el audio nuevo, y el kernel tira sus planes
  (`dropStretchPlans`) y valida `frames`/`transientCount`; un plan viejo en
  vuelo llega antes que el `loadSample` y se descarta. No hay carrera.
- **Retención de audio en la UI**: `StretchSourceStore` solo guarda samples de
  clips estirados/transpuestos, los suelta al dejar de usarse y trae del
  kernel a trozos con token (trozos viejos ignorados). La copia retenida es
  `getChannelData()`, no los buffers transferidos (que son `.slice()`).
- **Puente de Claude**: `claude-dispatch.ts` sustituye de verdad al
  `ipcMain.once` anterior (no queda copia en `index.ts`); `did-navigate`,
  `render-process-gone` y `closed` llegan al despachador solo para la ventana
  principal; `claude:ready/unready` filtran por `event.sender`; el preload
  avisa al registrar/quitar; en `state/claude.ts` se suelta la escucha vieja
  antes de registrar la nueva (orden correcto con el booleano `ready`).
- **`disable-renderer-backgrounding`**: a nivel de módulo, antes de
  `whenReady`, fuera del `if (debugPort)`. No hay otras `BrowserWindow` en el
  main (las desacopladas son `window.open` del mismo renderer), así que no se
  aplica donde no convenga. Ver H6 para lo que NO cubre.
- **Capas de cursor sin «test contra copia»**: Playlist importa y usa
  `frameWork`, `playheadSignature`, `snapToDevice`, `PatternPreviewCache`,
  `LruBudget` y `traceEnvelope`; Piano Roll usa `pianoRollPlayheadVisible`,
  `pianoRollPlayheadBeat` y `pianoRollFrameWork`; Mixer usa `SpectrumGate` y
  `fitCanvas`. Leído en los `.tsx`.
- **Sin regresión de repintado en la Playlist**: el `draw` de la capa estática
  no lee nada dependiente del tiempo (`positionBeats`, `performance.now`) y la
  toma en vivo sigue repintándose entera mientras se graba (`frameWork`). La
  condición del bucle (`playing && playMode === 'song'`) es la misma que en
  v3.21.
- **Campos numéricos sin inicializar en `dsp/`**: ninguna clase de `dsp/`,
  `kernel-core.ts` ni `render/stretch.ts` declara un `number` sin valor (los
  que salen en el grep son interfaces); `env.ts` y `reverb.ts`, no tocados,
  ya inicializan.
- **Cuerda pulsada**: solo hay una implementación Karplus–Strong
  (`PluckOsc`), así que el arreglo no deja gemelos.
- **Mensaje `setTempo` del kernel**: no lo envía nadie (los cambios de tempo
  llegan como snapshot), así que la geometría de clip cacheada al poner el
  snapshot no puede quedar desfasada por ese camino.
- **Subidas de timeout** (`test-timeouts`, `release-ci-notes`,
  `recording-store`): llevan el motivo escrito y la medida, como pide
  CLAUDE.md; `stretch-plan-v1` se abarató en vez de subirlo.

## No pude comprobar

- **Medidas en la app** (36 → 16 %, 49 → 17 %, compose_beat 155–369 ms
  minimizada, cuelgue al minimizar): requieren la app abierta por CDP y la
  v3.21 en paralelo; no hay script en el repo (H4).
- **H6 en vivo**: el estrangulado de `setTimeout` con la ventana oculta está
  razonado a partir de cómo Chromium separa prioridad de proceso y
  temporizadores; falta medirlo en la app.
- **Bisección de H3**: correr el banco en commits anteriores exigía un
  worktree o un checkout, fuera del alcance de solo lectura.
- **Suite completa** (5594 tests / 5557 en verde del PLAN y del badge del
  README), `typecheck`, `lint` y `build`: no se corrieron por haber otros
  agentes en la máquina.
- **Escucha**: los cambios de sonido aceptados (stretch, mips, drive, ruido)
  se aceptaron de oído; aquí solo se comprobó que el golden casa con la línea
  base.
