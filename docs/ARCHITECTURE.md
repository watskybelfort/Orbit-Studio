# Arquitectura — Orbit Studio

## Visión general

```
┌────────────────────────────  apps/desktop (Electron)  ───────────────────────────┐
│  main process: ventana+DWM acrílico · IPC · FS (samples, .orbit) · claude-bridge  │
│  ┌──────────────────────────  renderer (packages/ui)  ─────────────────────────┐ │
│  │  React: Playlist · Piano Roll · Channel Rack · Mixer · Browser · Claude     │ │
│  │  Estado UI (zustand)  ←→  packages/core (modelo + bus de comandos)          │ │
│  │           │                        │                                        │ │
│  │           │                packages/collab (Yjs ⇄ modelo)                   │ │
│  │           ▼                        ▼                                        │ │
│  │  AudioContext ── MessagePort ── packages/engine (AudioWorklet DSP kernel)   │ │
│  └─────────────────────────────────────────────────────────────────────────────┘ │
└──────────────────────────────────────────────────────────────────────────────────┘
            ▲ WebSocket (rooms, presencia)                ▲ MCP (WS)
            │                                             │
     apps/server (colaboración)                    Claude Code / agentes
```

## Decisiones clave (y por qué)

1. **Electron + TypeScript + React.** Es la única vía que cumple a la vez: temas
   acrílicos reales en Windows (skill acrylic-theming, arquitectura A), UI muy
   pulida y rápida de iterar, colaboración web-native y multiplataforma después.
2. **Un solo AudioWorklet como kernel DSP.** No usamos el grafo de nodos de Web
   Audio para el motor: todo (voces, efectos, mixer, scheduler) corre dentro de
   un `AudioWorkletProcessor` propio. Ventajas: timing sample-accurate, routing
   libre sin límites del grafo, cero GC si preasignamos buffers, y el mismo
   kernel sirve para render offline (OfflineAudioContext).
3. **El modelo es la única verdad; toda mutación es un comando.** UI, atajos,
   colaboración y Claude usan el mismo bus de comandos (`core`). Cada comando
   tiene inverso (undo) y se aplica sobre el doc Yjs, así la colaboración y el
   undo por usuario salen del mismo mecanismo.
4. **Yjs para colaboración.** CRDT probado, tipos Y.Map/Y.Array mapean el modelo
   1:1 y awareness para presencia. El undo por usuario NO es de Yjs: el scoping
   por origen lo hace `ProjectStore` (ver `docs/HISTORY.md`).
5. **Claude entra por MCP, no por hacks.** `packages/claude-bridge` expone tools
   MCP que emiten comandos al mismo bus. Claude es, a efectos del sistema, un
   colaborador más con presencia propia.

## Paquetes

### `packages/core`
- `model/`: tipos del proyecto. Todas las entidades con `id` (nanoid).
- `commands.ts`: comandos serializables `{type, payload}` con `apply/invert`.
- `store.ts`: estado del proyecto + suscripciones granulares.
- `format.ts`: guardar/cargar `.orbit` (JSON con `formatVersion`).
- Sin dependencias de DOM ni de Electron: corre en renderer, server y tests.
- **Tonalidad del tema y afinación de voz (v3.19)**, dos campos aditivos del
  `Project` —un `.orbit` anterior no los trae y abre igual—:
  - `project.key?: ProjectKey` (`{ root, scale, source, confidence? }`): la
    tonalidad del tema. Ausente = «sin tonalidad» y cada herramienta cae a su
    detección. Solo la cambia `setProjectKey`, que en el MISMO paso mueve a la
    tonalidad nueva los slots `autotune` del mixer que seguían la anterior
    (`autotuneFollowsKey`) y deja los de tonalidad propia; el inverso devuelve
    las perillas tal cual.
  - `project.vocalTunes?: Record<clipId, VocalTune>`: la afinación NO
    destructiva de cada clip de voz —`sourceSampleId` (el original, lo que se
    analiza y se re-sintetiza), `resultSampleId` (lo que suena), estilo,
    carácter, la tonalidad usada y las notas con su destino—. El WAV afinado es
    una caché derivable; deshacer cambia el modelo, no el audio. Comandos:
    `setVocalTune` y `patchTunedNote` (valida la nota que resulta antes de
    mutar). La afinación se va con su clip: `removeClips`, `removePlaylistTrack`
    y `removeArrangement` se la llevan y su inverso la devuelve. Al cargar, una
    afinación sin su clip o sin su sample se poda. De qué sample parte una
    afinación nueva lo decide una sola función pura, `tuneSourceOf` en
    `model/vocal-tune.ts`: el original solo si lo que suena es el resultado de
    esa afinación; si el clip se procesó después, se parte de lo que suena.
- **Efectos de entrada y tomas impresas (v3.20)**, también aditivos (contrato
  completo en `docs/AUTOTUNE.md`):
  - `MixerTrack.inputSlots?` (`INPUT_SLOTS = 4`): la cadena «Entrada» de la
    pista, como el input FX de Reaper. Lo que va ahí se GRABA (suena en el
    monitor y queda impreso en la toma); lo que va en `slots` se aplica al
    reproducir. Comandos `setInputEffect`, `patchInputEffect`,
    `setInputEffectParam`, `moveEffectToInput` / `moveInputToEffect` (un paso
    de undo, conservan el id). La automatización no apunta a la entrada (no
    suena al reproducir). Todo lo que recorre efectos de una pista
    (`setProjectKey`, diff, grupos, rutas) mira las dos cadenas
    (`trackEffects` en `model/printed-take.ts`).
  - `EffectSlot.midiSource?`: canal cuyas notas manda el modo MIDI del
    Autotune; lo admiten `patchEffect`, `patchInputEffect` y
    `patchChannelEffect`.
  - `project.printedTakes?: Record<clipId, PrintedTake>`: la toma impresa
    (`printedSampleId`, lo que se oyó) y la cruda (`rawSampleId`) con copia de
    la cadena que la imprimió. `usePrintedTake` alterna cuál suena y, al pasar
    a la cruda, copia la cadena a los inserts con ids deterministas (iguales en
    cada cliente de la sala y en cada redo). Mismo ciclo de vida que
    `vocalTunes`: se va con su clip, se poda al cargar si le falta algo, y
    `tuneSourceOf` analiza la cruda cuando suena la impresa.

### `packages/engine`
- `dsp/`: unidades puras (osciladores, filtros SVF/biquad RBJ, envolventes,
  reverb, delay…). Funciones sobre `Float32Array`, sin alocaciones en proceso:
  `orbit/no-audio-thread-alloc` vigila las siete entradas por las que corre una
  muestra — `process`, `render`, `tick`, `read`/`write` (la línea de retardo) y
  `forward`/`inverse` (la FFT del convolutor).
- `dsp/fx-slot.ts` + `dsp/pdc-delay.ts` (v4.0): **un efecto puesto en su hueco**.
  `EffectUnit` es la unidad pura; `FxSlot` le añade la mezcla seco/mojado, el
  fundido de 10 ms al encenderla, apagarla, ponerla o quitarla con el audio
  sonando, el seco alineado si va tarde y el vaciado cuando para. Las tres
  cadenas (pista, canal y entrada) son listas de `FxSlot`. Todo `EffectUnit`
  trae `reset()`: queda como recién creado con los params de ahora, sin alocar.
  `PdcDelay` es la línea de la compensación de latencia: cambia de retardo con
  la misma curva y en las mismas muestras que el efecto que lo provoca, así que
  encenderlo ni chasquea ni desalinea las demás pistas. Las líneas se reservan al
  cambiar el proyecto (`reservePdc`), con sitio para el peor caso. Lo fija
  `test/fx-switch-v1.test.ts`.
- **Nada que no sea un número llega a la mezcla** (v4.0): un NaN se queda para
  siempre en los filtros de lo que venga detrás. Al entrar, `soundParam` (core)
  limpia lo que trae el proyecto o un mensaje; en `setParams`, todo selector se
  lee con `dsp/choice.ts`; y si una unidad falla, `FxSlot` deja sonar lo que le
  entró y la vacía. Un valor fuera de su perilla NO se recorta: el compositor
  pone ecualizadores ahí. Lo fija `test/fx-finite-v1.test.ts`, que recorre solo
  cada parámetro de cada efecto.
- `worklet/kernel.worklet.ts`: el kernel — recibe el **snapshot compilado** del
  proyecto (patrones→eventos absolutos), agenda con lookahead, renderiza bloques
  de 128 samples, aplica cadenas de efectos y routing, y postea medidores.
- `render/offline.ts`: mismo kernel sobre OfflineAudioContext (export).
- `protocol.ts`: mensajes UI⇄worklet tipados (transport, params, meters).
- `dsp/autotune.ts` + `dsp/autotune-detector.ts` (v3.19, reescrito en la
  v3.20): **Orbit Autotune**, afinación en tiempo real. Detector YIN con tasa
  y rango propios por tipo de voz, guarda de octava y decisión de voz por
  aperiodicidad + RMS + cruces por cero. Dos correctores con **latencia FIJA**
  (la expone `latency`, que es lo que permite alinear una toma impresa con una
  resta): **Directo** (de fábrica; dos cabezas de lectura, pocos ms, para
  cantar escuchándose) y **Formantes** (TD-PSOLA con marcas de época enganchadas
  por correlación: conserva las formantes y permite moverlas con `formant`).
  `EffectUnit` gana tres miembros opcionales que solo implementa el Autotune:
  `latency`, `setTargetNotes(flags)` (modo MIDI) y `readPitch(out)` (el
  historial de tono que pinta el panel). Todo se reserva en el constructor.
  Lo fijan `autotune-v1` / `autotune-v2` por medidas y los golden
  `fx-autotune-hard` (Directo) y `fx-autotune-formant` (Formantes). El modo 0 se llamó «Calidad» durante el desarrollo de la v3.20; se renombró porque el crítico midió que con voz grave real corrige peor que Directo: su fuerte es transponer y mover formantes, no afinar.
- **Entrada en vivo con cadena (v3.20)**, en `kernel-core.ts`: por cada ruta
  de entrada (la implícita incluida) `crudo → [captura cruda] → ganancia →
  cadena de entrada de SU pista → [captura impresa] → (si monitor) suma a la
  pista antes de sus inserts`. Cada ruta tiene sus propias instancias
  (`${slot.id}@${ruta}`) y solo existen mientras se escucha la entrada. El
  `InputCaptureChunk` trae `printedL/R` e `inputLatency`; reproducción y
  render offline ignoran `inputSlots` (bit a bit igual). Modo MIDI: por bloque,
  las notas vivas del canal `midiSource` (secuenciador + teclado) a
  `setTargetNotes`. `watchTune(slotId)` publica el tono del slot vigilado en
  `MeterFrame.tune` / `tuneLatency`.
  `watchSlots(slots)` hace lo mismo con cualquier efecto, hasta cuatro a la vez:
  niveles, reducción, valores vivos y, de uno, el audio (`MeterFrame.slot…`,
  `dsp/slot-meter.ts`). Un efecto cuenta lo suyo con `readMeter`/`readDetail`.
- **Mensajes ligeros de perilla (v3.20)**: `effectParam`, `effectState`,
  `inputEffectParam(s)` e `inputEffectState` cambian un efecto sin snapshot
  ni recompilar. Los manda `ui/state/app.ts` cuando el último cambio del store
  es solo una perilla o un encendido (la decisión es pura:
  `state/engine-fast-path.ts`); ante cualquier duda va el snapshot completo.
- `render/stretch.ts` (v3.19): el **time-stretch de clips es WSOLA con ataques
  bloqueados**. El motor de grains sigue en `kernel-core.ts`; aquí viven
  `stretchTransients` (recorre el sample y ALOCA: se llama al cargar el sample,
  nunca en `process()`) y `wsolaAlign` (aritmética sin alocaciones, apta para
  el hilo de audio). `engine.ts` calcula los ataques en el hilo principal y los
  manda transferidos en `loadSample.transients`; el kernel solo los calcula si
  no vienen. El export pasa por el mismo `loadSample`, así que suena igual.
- `render/stretch-plan.ts`: los **empalmes WSOLA se precalculan fuera del
  hilo de audio**. La cadena de arranques de grain es una función pura del
  índice de grain (`GrainChain`, en `stretch.ts`, la comparten kernel y
  precálculo). Al poner un snapshot, el kernel calcula la clave de cada clip
  estirado/transpuesto (sample, origen, `step`, `read`, hop…) y pide lo que le
  falta por el puerto (`stretchRequest`); `engine.ts` lo calcula a trozos con
  `StretchPlanner` y lo devuelve (`stretchPlan`). El render offline lo sirve en
  el acto con `serveStretchRequests`, así que el golden vigila el plan. Sin
  plan (aún no llegó, otro tempo, otro audio) el kernel busca en línea: exacto
  avanzando desde el ataque; aproximado tras un salto lejos del ataque (seek,
  cambio de tempo) hasta que llega el plan, con un empalme sin alinear esa vez
  (`GRAIN_FALLBACK_SPAN`, `test/stretch-plan-v1.test.ts`). El export siempre
  usa el plan. Coste: ~22 KB por minuto
  de clip, más el audio que retiene `engine.ts` SOLO de los samples que
  estira o transpone algún clip (`render/stretch-sources.ts`); si un clip pasa
  a estirarse después de decodificar su sample, el audio se trae del kernel a
  trozos (`stretchSourceRead` → `stretchSourceChunk`).
- Afinar al tema (v3.19), todo offline y fuera del kernel: `analysis/pitch-yin.ts`
  (YIN/pYIN con decisión de voz), `analysis/harmony.ts` (tonalidad y acorde por
  compás desde el MIDI de los patrones o desde el audio del beat),
  `render/vocal-notes.ts` (voz en notas, destino por acorde, estilos
  natural/moderno/duro, `tuneToSong`) y `render/pitch.ts` / `render/pitch-pvoc.ts`
  (PSOLA con marcas de época; vocoder de fase con preservación de formantes
  cuando alguna nota se mueve más de 4 semitonos).
- `compile.ts` → `countSampleRefs` / `sampleIsUsed`: de qué sample tira el
  proyecto, por fuente. `SampleRefCount` cuenta canales, slicers, zonas de
  keymap, clips de audio, desde la v3.19 **`vocalTunes`** y desde la v3.20
  **`printedTakes`** (la cruda y la impresa de cada toma). Las afinaciones
  que nombran el sample como original o como resultado. Sin ese campo, la
  recolección de samples de la sesión desregistraba el original en cuanto su
  entrada de undo salía del historial, y al reabrir la poda tiraba la afinación
  entera con sus notas editadas a mano.
- Regla heredada del engine de producción: low-end mono < 110 Hz en master,
  hats por ruido filtrado (nunca osciladores a frecuencias altas), `tanh` con
  moderación.

### `packages/ui`
- React 19 + zustand. Canvas 2D para piano roll/playlist (rendimiento), DOM
  para racks y mixer. Ninguna librería de componentes pesada: los widgets
  (perilla, fader, LED) son nuestros, tematizables por CSS variables.
- **Lo que pesa va en workers**, nunca en el hilo de la interfaz. Cada uno
  tiene un protocolo puro y un cliente que recibe la fábrica del worker por
  parámetro (para probarlo en node con uno de mentira), copia el PCM antes de
  transferirlo (la caché del editor no se vacía) y cancela con `terminate()`:
  - `state/tune-worker.ts` (+ `tune-worker-protocol.ts`): «Afinar al tema»
    entero —voz, armonía, notas y síntesis— con progreso por fases.
  - `editors/audio/audio-tools-worker.ts` (+ `audio-tools-protocol.ts`): las
    demás herramientas del Editor de audio — `harmony` (leer la armonía del tema
    antes de afinar), `curve` (la curva de tono para la vista de notas) y
    `correct` (la «Corrección simple», que antes corría síncrona).
  - Los de siempre: análisis de audio, stems y el render del export
    (`export/render-in-worker.ts`, que también mide el volumen del tema al abrir
    Exportar, en su propio carril).
- **`state/record-plan.ts`: dónde y en qué pista cae la próxima toma**, en una
  función pura. `resolveRecordTarget` elige la pista de cada entrada (y la ruta
  que materializa la implícita hereda su monitor y su ganancia);
  `planRecordStart` decide el beat de entrada, el pre-roll, el punch-out y si
  la toma se apila o continúa (modos `continuar` / `toma` / `cursor`, rejilla
  `compas` / `beat` / `libre`); `planNextTake` lo resume para la interfaz. El
  grabador (`state/recorder.ts`, al arrancar y al guardar) y la marca «Próxima
  toma» de la Playlist llaman a la MISMA función, así que no hay dos verdades;
  el solape lo clasifica `classifyOverlap` (`take-stack.ts`), que solo cuenta
  audio y nunca mutea patrones.
- **Grabar con autotune (v3.20)**: `state/printed-capture.ts` (puro) junta
  la cruda y la impresa por ruta, descarta `inputLatency` de la impresa,
  iguala duraciones y arma el `setPrintedTake` que entra en el MISMO batch que
  el clip; el diario de toma (`state/recording-journal.ts` +
  `apps/desktop/src/main/recording-journal.ts`) respalda las dos y la
  recuperación las restaura. El interruptor «Grabar con autotune»
  (`state/record-autotune.ts`) lee su estado del proyecto. El panel del
  Autotune (`editors/autotune/`) es SVG con tokens —no canvas, así que no
  necesita paleta literal— y sirve para inserts, entrada y efectos de canal.
- **Los flujos** (`state/flow-tune.ts`, `state/flow-match.ts`) son la única
  puerta a afinar, cuadrar, «Voz por encima» y el master a -14: los usan el
  menú, la paleta, la Playlist, el Mixer y el host de Claude (`claudeTuneHost`),
  y cada acción es un solo `store.dispatch`. La tonalidad leída del beat la
  fija `adoptBeatKey` (regla pura en `state/beat-key.ts`): solo si el tema no
  tenía, nunca encima de una manual.
- **Un solo nombre por cosa**: `shell/window-catalog.ts` da el nombre de cada
  ventana y `shell/glossary.ts` el vocabulario y los sinónimos de búsqueda; los
  avisos van por una sola cola (`state/toasts.ts`) con Deshacer sobre el bus.

### `packages/collab`
- `bindProject(ydoc, store)`: mapea el modelo a Y.Map/Y.Array y aplica cambios
  remotos al store. Awareness → presencia. El undo por origen lo hace el store
  de core, no Yjs.

### `packages/claude-bridge`
- Servidor MCP (WebSocket) dentro del main process. Tools → comandos de core.
- Feed de actividad: cada tool call se registra y la UI lo muestra en el panel.
- **Parte en dos, y el índice lo refleja**: `src/index.ts` es browser-safe
  (`TOOLS`, `ToolExecutor`, `adviseMix`) porque el executor corre en el
  **renderer**, que es donde vive el `ProjectStore` con el proyecto abierto; el
  main solo transporta. El lado Node —host WS, relay MCP stdio, `ws`— se pide
  por subruta (`@orbit/claude-bridge/node/ws-host`) y solo lo importa
  `apps/desktop`. De ahí que `ui→claude-bridge` sea una arista normal y no una
  fuga de Node al bundle.

### `packages/sound-library`
- `manifest.json` clasificado (categoría/género/tonalidad/BPM/tags).
- `src/composer/`: compositor determinista de beats (seis géneros y sus
  variantes); devuelve `Command[]` para aplicarlos en un solo batch.
- `generate/`: scripts Node que sintetizan contenido con las unidades de
  `engine` (determinista, semilla fija) → WAVs reproducibles. Son **dos** y no
  escriben en el mismo sitio:
  - `generate.ts` → `factory/`, el pack **Orbit Essentials** que viaja dentro
    del instalador y está versionado en el repo (390 grabaciones, 113 MB de
    115 de tope).
  - `warehouse.ts` → `userData/packs/warehouse/`, el pack **Warehouse**
    (techno/rave). No va en el repo ni en el instalador: se genera con
    `npm run pack:warehouse` en la misma carpeta y con el mismo manifest que
    usan los packs que pide Claude, así que el browser lo enseña sin aprender
    nada nuevo. Sus recetas salen de medir dos temas de referencia; los
    números están en la cabecera del script.
  - `wav-out.ts`: lo que comparten — normalizar a -1 dBFS, cortar la cola,
    fade anti-click, mono cuando L==R y releer el pico del archivo.

### `apps/desktop`
- `src/main/index.ts`: BrowserWindow con `titleBarStyle: 'hidden'` (con frame:
  sin él, DWM no compone el acrílico) y sin menú de aplicación (`app-menu.ts`:
  ni Ctrl+R ni DevTools fuera de desarrollo); acrílico por `backgroundMaterial`
  DWM (arquitectura A del skill); IPC tipado (preload en CJS con contextBridge,
  ventanas en `sandbox: true`); diálogos de archivo, uno a la vez
  (`dialog-lock.ts`); el browser escanea las carpetas del usuario bajo demanda
  (`folder:scan`), sin watcher. Caída o cuelgue del renderer → caja con
  Recargar/Cerrar (`renderer-recovery.ts`); registro en `userData/logs`
  (`main-log.ts`); `.orbit` por argumento o segunda instancia (`launch-args.ts`).
  El servidor de colaboración se carga con `import()` al hospedar.
- La opción semáforo Mac la dibuja `packages/ui/src/shell/TitleBar.tsx`; el
  main solo ejecuta minimize/maximize/close.
- `instalador/`: el instalador de Windows. NSIS (`installer.nsh`, dentro de las
  plantillas de electron-builder) descomprime y registra; `ventana/` es lo que se
  ve y lo que mueve archivos: un programa WPF que se compila con el compilador que
  trae Windows (`tools/instalador/ventana.mjs`) y viaja dentro. Se hablan con eventos de
  Windows con nombre. Antes de tocar nada la ventana comprueba el SHA-512 del
  paquete y el espacio, y pide a Orbit que se cierre; nadie lo mata. Al quitar,
  `Rutas.cs` valida cada ruta y `Datos.cs` solo borra nombres de sus listas.
  Actualizar no ejecuta el desinstalador de la versión de antes (`poner.nsh`): la
  nueva se descomprime en `.orbit-nueva`, se comprueba contra
  `resources/orbit-archivos.txt` (la lista que escribe
  `tools/instalador/inventario.mjs` al empaquetar) y `Motor.cs` cambia una por otra
  archivo a archivo, con vuelta atrás desde el disco si algo falla o se va la luz.
  Lo que no está en la lista de una versión no se mueve ni se borra, y un sonido de
  la lista con otro tamaño lo cambió la persona: queda al lado, con «(tuyo)». Hasta
  la 4.0.0 no hay lista, y lo que medía cada sonido está en `sonidos-de-antes.txt`.
  Si el motor muere a mitad, NSIS le pide `--devolver`, y solo dice que todo sigue
  igual si ese da 0. Instalar y quitar comparten un mutex, y el motor tiene el suyo.
  Se prueba sin instalar nada: `tools/instalador/ventana.test.ts` y
  `tools/qa/compilar-instalador.mjs`. La prueba con instaladores de verdad va en
  Windows Sandbox: `tools/instalador/sandbox/preparar.mjs` la deja lista.
- `src/main/ai/`: IA local (transcripción y stems). `model-catalog.ts` fija
  cada modelo archivo a archivo (revisión, tamaño, sha256); `model-store.ts`
  los baja a `userData/models` solo desde hosts de Hugging Face y con escritura
  atómica; `inference.ts` ejecuta Whisper (transformers.js) y HT-Demucs
  (onnxruntime-node) sobre PCM en Float32Array, dentro de `ai-worker.ts`, un
  `worker_thread` para no congelar el IPC del main. Son las únicas
  `dependencies` de la app: llevan binarios nativos que se cargan por ruta, así
  que van fuera del bundle (externals de electron-vite) y electron-builder las
  copia con solo los binarios win32-x64, desempaquetados del asar. El renderer
  decodifica y remuestrea (`decodeAudioData` a 16 kHz / 44.1 kHz), parte la
  batería con `splitDrums` de engine en un worker y mete el resultado por el
  bus de comandos.

### `apps/server`
- Node + `ws` + y-websocket protocol: rooms por código, persistencia snapshot
  del doc en disco, credenciales de sesión firmadas, lista de presencia.

## Convivir con versiones anteriores

Quien no ha actualizado comparte sala y archivos con quien sí. Tres reglas:

1. **Lo que quepa en `params`, en `params`.** Todas las versiones aceptan y conservan una clave que no conocen.
2. **Un archivo nuevo lo abre la v3.24.** Un destino de automatización de un `kind` nuevo, o un `param` de `mixer`
   fuera de su lista, hace que la v3.24 no abra el archivo: no se crean. Se cuelgan de un efecto con un nombre propio
   (`{ kind: 'effect', …, param: '$send:2' }`). Lo comprueba `core/test/reader-v324.test.ts` con el lector de la v3.24
   de verdad (`tools/compat/v324.mjs`), recorriendo las tablas de hoy.
3. **En una sala se habla con la versión del que va más atrás.** Cada cliente dice su `COMMANDS_VERSION`
   (`core/src/command-version.ts`) al conectar y el servidor reparte la más baja. Un comando o un campo que esa versión
   no conoce se apunta en su tabla y se dice con los de antes (`forVersion`); un efecto que no tiene, se rechaza
   diciendo por qué. Si alguien de antes entra con el log ya escrito, el servidor lo mete en la base, que sí sabe leer
   (`compactForOlder`). La interfaz que no quiera ofrecer algo así pregunta a `collab/room-accepts.ts`.

## Fronteras entre paquetes

Es la regla dura 6 de `CLAUDE.md`, y aquí está el porqué. El grafo, medido
sobre el árbol (`grep "from '@orbit/"` por paquete, v3.8):

```
                      apps/desktop  ─────────────┐
                            │                    ▼
                            ▼               apps/server
              ui ──────┬──────────┬───────────┐    │
              │        │          │           │    │
              ▼        ▼          ▼           │    │
      claude-bridge    │      sound-library    │    │
              │  ╲     │       ╱    │         │    │
              ▼   ╲    ▼      ╱     ▼      collab  │
           engine ◄─────────┘     engine      │    │
              │                     │         │    │
              └───────────► core ◄──┴─────────┴────┘
```

`core→∅` · `engine→core` · `collab→core` · `sound-library→core,engine` ·
`claude-bridge→core,engine,sound-library` ·
`ui→core,engine,collab,sound-library,claude-bridge`.
Y las hojas: `apps/server→core,collab`, `apps/desktop→` todo + `apps/server`
(el escritorio levanta el servidor de colaboración en su propio proceso, para
abrir sala sin lanzar nada aparte), y `apps/web→core,engine,sound-library,ui` (la página web:
el proyecto, el motor y el compositor de verdad, y de `ui` solo los iconos, que se pintan al
construir y no llegan al navegador).

### Qué protege, capa por capa

Es un **DAG por capas**, y esa es toda la propiedad que importa: si cada
paquete solo importa paquetes de capa estrictamente menor, no hay ciclo
posible, y el orden de las capas es el orden en que se puede razonar sobre el
sistema.

- **`core` no importa a nadie.** Es la capa 0 y es lo único innegociable: el
  modelo es la única verdad y no puede depender de quien lo dibuja, lo suena o
  lo sincroniza. Verificado: `packages/core` no tiene un solo `@orbit/*`, ni en
  `src/` ni en sus tests. Si algún día lo tiene, el ciclo ya está hecho.
- **`engine` y `collab` son hermanos sobre `core`.** Ninguno de los dos sabe
  del otro, y eso es lo que permite renderizar offline sin Yjs y colaborar sin
  AudioContext (`tools/qa/listen-peer.ts` es exactamente eso).
- **`sound-library` está por encima de `engine` a propósito**: su `generate/`
  sintetiza el contenido de fábrica *con las unidades del motor*, semilla fija,
  para que los WAVs sean reproducibles. Es la razón de ser del paquete.
- **`claude-bridge` está por encima de todo lo anterior** porque su superficie
  de tools lo obliga: `render` y `analyze_mix` son el motor, `generate_pack` es
  la librería. Un puente que solo hablase con `core` solo podría editar notas.
- **`ui` es la última capa** y puede con todas, que es lo que se espera del
  renderer.

### Dos matices que el grafo no dice, y sí son la regla

1. **De `core`, `engine` usa el modelo — nunca el estado.** La regla vieja decía
   `engine→core (tipos)`, y era falso desde el primer compilador: `compile.ts`
   importa una docena de funciones puras (`anyChannelSoloOn`, `resolveSend`,
   `resolveGroupBuses`…), `dsp/voices.ts` importa `DRUM_MAP` y `midiToHz`, y
   `kernel-core.ts` importa `MAX_INPUT_CHANNELS`. Todas salen de `model/`, y
   ninguna es estado. Lo que aquel `(tipos)` quería decir, y sí se sostiene, es
   que el motor **no toca `ProjectStore`, ni el bus de comandos, ni el
   historial**: compila el proyecto, no lo edita. Medido: cero apariciones de
   `ProjectStore`/`applyCommand`/`buildTreeView` en `packages/engine/src`. En
   sus tests sí aparecen —montan el proyecto de prueba con `applyCommand` y
   luego lo compilan—, que es conducir el modelo desde fuera, no depender de él.
2. **`ui` se empaqueta para el navegador.** No importa `apps/server` ni una
   subruta `node/` de otro paquete, aunque la arista esté permitida: se traería
   `ws` y `node:http` al bundle del renderer. Es un filo real, no teórico —
   `ui→claude-bridge` es legal y necesario, y `@orbit/claude-bridge/node/ws-host`
   está a un carácter de distancia—; por eso ese paquete parte su índice (ver
   arriba) y por eso `packages/ui/src/collab/collab-state.ts` lleva escrito a
   mano por qué no importa `@orbit/server`.

### Por qué se escribió la realidad y no al revés (v3.8)

Hasta la v3.8 esta lista decía `ui→core,engine,collab · collab→core ·
engine→core (tipos) · claude-bridge→core`: cuatro paquetes, cuando el árbol
tenía seis. `sound-library` ni figuraba. Doce imports reales la incumplían.

Se eligió **corregir la doc, no el código**, y conviene dejar por qué, porque
la tentación contraria es fuerte cuando uno lee «regla dura»:

- **La propia arquitectura ya documentaba las aristas «prohibidas» en prosa.**
  `sound-library` se describe desde el principio como *«scripts Node que
  sintetizan el contenido de fábrica con las unidades de `engine`»*, treinta
  líneas por encima de una lista que no le permitía importar `engine`. No es
  que el código se saliera del diseño: es que la lista se quedó en la v0.1 y no
  se volvió a medir.
- **Ninguna de las seis es una arista hacia arriba.** Ni una sola crea un ciclo,
  ni ensucia `core`. Todas van de capa alta a capa baja, que es precisamente lo
  que la regla quería garantizar. Lo que la regla prohibía de más era
  *profundidad*, no *dirección*, y la profundidad no hace daño.
- **Cada sitio dudoso ya tenía su razón escrita al lado.** El índice
  browser-safe de `claude-bridge`, el comentario de `collab-state.ts`, la
  cabecera de `package-boundaries.js` («se escribe la realidad, porque una regla
  que no pasa sobre el árbol tal cual está no la enciende nadie»). El linter de
  reglas duras ya hacía cumplir el grafo verdadero desde `038164b`: la doc era
  el único sitio del repo que seguía diciendo otra cosa.
- **Romperlas costaba más de lo que compraba.** `ui→sound-library` son ocho
  sitios y todos son el Browser usando el vocabulario de la librería
  (`SOUND_CATEGORIES`, `SoundEntry`, `analyzeSample`); romperlo obliga a
  duplicar la taxonomía en `ui` o a subirla a `core`, que es meter clasificación
  de samples en el modelo del proyecto. Peor arquitectura por una lista.

Lo que sí se estrechó en vez de simplemente rendirse a lo que había: el
`(tipos)` de `engine→core` pasó a ser la regla de verdad (el modelo, no el
estado) y el «`ui` es el renderer» dejó de ser un comentario suelto para ser
una comprobación. Las dos se verifican solas.

### Dónde se hace cumplir

El grafo se escribe **una sola vez**, en `tools/eslint/package-graph.json`.
Lo leen dos:

- `orbit/package-boundaries` (regla de ESLint, `npm run lint`) prohíbe la
  arista que no está, tanto por alias (`@orbit/otro`) como por relativo
  (`../../otro/src/x`, el que se cuela en una revisión humana), más los dos
  matices de arriba.
- `tools/eslint/package-graph.test.ts` (`npm run test`) compara ese JSON con lo
  que dicen `CLAUDE.md` y este archivo, y con los exports reales de `core`. Si
  alguien cambia uno de los tres y no los otros, falla — que es exactamente el
  fallo que estuvo abierto desde la v0.1 hasta la v3.8 sin que nada lo notara.

## Flujo de datos del audio

1. La UI edita el modelo → comando → store (+ Yjs si hay sesión).
2. Un **compilador de proyecto** (core) convierte patrones+playlist+automatización
   en una lista de eventos con tiempo absoluto en PPQ y curvas muestreadas.
3. El snapshot compilado se postea al worklet (transferable). Una perilla o un
   encendido de efecto va por mensaje directo (`state/engine-fast-path.ts`);
   el resto, snapshot completo con debounce, y las instancias de efecto se
   reutilizan por id, así que no pierden estado.
4. El worklet agenda por bloque: convierte PPQ→samples con el tempo map, dispara
   voces, procesa cadenas de efectos por pista en orden topológico del grafo de
   routing, aplica sends, sidechain y master chain.
5. Cada ~50 ms postea meters (peak/RMS por pista, CPU, posición) a la UI.

## Testing

- **Golden DSP**: render determinista (semilla fija) de proyectos de prueba →
  hash del WAV; cualquier cambio de sonido es un diff visible en el commit.
- Unit tests de core (comandos: apply+invert = identidad).
- Test de convergencia collab: N clientes aplican comandos aleatorios → estados
  finales idénticos.

## Convenciones

- TypeScript `strict`, ESM en todos los paquetes.
- Los paquetes no se importan entre sí salvo: `core→∅`, `engine→core`,
  `collab→core`, `sound-library→core,engine`,
  `claude-bridge→core,engine,sound-library`,
  `ui→core,engine,collab,sound-library,claude-bridge`. El porqué de cada arista
  —y los dos matices que la lista no dice— en «Fronteras entre paquetes», más
  arriba.
- Commits granulares en español: `feat(engine): compresor sidechain`, y push
  al terminar cada pieza. Release (tag) solo al final de cada versión.

## Idioma de la interfaz (v3.21)

Español e inglés, con una sola primitiva: `tr(es, en)` en `@orbit/core`
(`core/src/i18n.ts`), con las dos frases escritas juntas donde se usan, y
`trCount` para plurales. No hay catálogo de claves: el español sigue siendo la
fuente y se lee en el código como antes.

- **El idioma se fija al arrancar** (`localStorage['orbit.locale']`, leído en la
  primera llamada). Cambiarlo en Ajustes recarga la ventana tras la guardia de
  cambios sin guardar y reabre el mismo proyecto (`ui/src/i18n/locale.ts`). Por
  eso los catálogos que se arman al importar un módulo pueden usar `tr()`.
- **Sin `localStorage` el idioma es español**: tests en Node, workers y el
  AudioWorklet. Los tests de siempre no cambian; uno que quiera el inglés llama
  a `setLocale('en')`. El main de Electron lo recibe por `app:set-locale`.
- **Lo que se traduce es lo que se pinta, nunca el dato.** Nombres que se
  guardan y se comparan (la pista «Voz», «Pista N», las claves de `SCALES`, ids,
  `<option value>`) se quedan; para pintarlos hay funciones de etiqueta
  (`scaleLabel`, `KEY_ROOT_NAMES`, `channelParamOption`, `MENU_LABELS`).
- **Palabras de búsqueda** (paleta, Ajustes, ventanas): se guardan las dos
  lenguas en la misma cadena, así que se encuentra todo en cualquier idioma.
- Lo que aún sale en español en inglés: mensajes que nacen en workers y en el
  servidor de colaboración, y los prompts y herramientas de Claude (a propósito).
