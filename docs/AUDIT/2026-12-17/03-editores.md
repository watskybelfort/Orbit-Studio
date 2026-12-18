# Auditoría 2026-12-17 · Lane 03 — Editores

Alcance: `packages/ui/src/editors/**`, `packages/ui/src/plugins/**`,
`packages/ui/src/widgets/**`, `packages/ui/src/composer/**` (≈39 000 líneas),
sobre `d88a217` (v3.22.0). Solo lectura: no se arrancó la app (el puerto 9223
lo usa otro agente), no se tocó código ni git. Lo que se pudo medir se midió
con un experimento aislado contra `@orbit/core` (ver H1); el resto es lectura
del código con la ruta de reproducción escrita.

Formato: `archivo:línea` · qué pasa · cómo se reproduce · severidad · propuesta ·
tamaño (pequeño = cabe en esta ronda / grande = documentar) · archivos del arreglo.

---

## Hallazgos

### H1 · El Piano Roll no se repinta tras un `patchNotes`/`addNotes` que no hizo él mismo (undo incluido)

- **Dónde:** `packages/ui/src/editors/pianoroll/PianoRoll.tsx:250-254` (memo de
  `notes`), `:602` (deps de `draw`), `:1672` (deps de `drawMini`).
- **Qué pasa:** `notes` es `pattern.notes[channelId]`, que el núcleo muta EN SITIO.
  El comentario de `:245-249` lo sabe y por eso mete `project` en las deps del
  memo, pero el memo devuelve **la misma referencia**, así que `draw` (que
  depende de `notes`, `pattern`, `channel`… y no de `project`) conserva su
  identidad y `useEffect(() => draw(), [draw])` no corre. Medido con `tsx`
  contra el store real: tras `addNotes` (añadir al final), `patchNotes` y `undo()`
  de un `patchNotes`, `pattern.notes[ch]`, `pattern` y `channels[ch]` son las
  mismas referencias (`true/true/true`). Las acciones propias del Piano Roll
  no lo notan porque casi todas hacen `setSelection(...)` o llaman a `draw()`
  ellas mismas (y al mover notas, el último fotograma del fantasma ya coincide
  con el resultado).
- **Reproducir:** (a) mover notas en el Piano Roll y Ctrl+Z → el lienzo sigue
  mostrándolas movidas mientras el modelo (y el hit-test) ya están en la
  posición vieja; (b) con el Piano Roll abierto sobre un canal de batería, poner
  un paso en el Channel Rack → la nota no aparece hasta el siguiente scroll o
  zoom; (c) lo mismo con un `patchNotes` de Claude (MCP) o de un colaborador.
  También el minimapa (`drawMini`).
- **Severidad:** alto (lo que se ve no es lo que hay ni lo que se toca).
- **Propuesta:** añadir `project` (la instantánea por versión de `useProject`,
  que es justo la señal de invalidación que pide su contrato) a las deps de
  `draw` y `drawMini`, como ya hace la Playlist (`Playlist.tsx:1602`). Fijarlo
  con un test de código fuente al estilo de `hook-deps-sync.test.ts`: «si el
  cuerpo lee `notes`, las deps listan `project`».
- **Tamaño:** pequeño.
- **Archivos:** `editors/pianoroll/PianoRoll.tsx`, `test/hook-deps-sync.test.ts` (o uno nuevo).

### H2 · Pintar pasos arrastrando en el Channel Rack deja un undo por paso

- **Dónde:** `packages/ui/src/editors/rack/ChannelRack.tsx:1599-1625` (`paint`/`erase`),
  `:1795-1808` (`onPointerDown`/`onPointerEnter`).
- **Qué pasa:** cada celda que cruza el arrastre despacha su propio `addNotes`
  (o `removeNotes`) sin agrupar. Un `mergeKey` NO sirve aquí: el store conserva
  el inverso del primero y el comando del último (`store.ts:203-212`), así que
  con comandos no acumulativos el undo solo quitaría una nota.
- **Reproducir:** arrastrar con el botón izquierdo por 16 pasos vacíos → Ctrl+Z
  quita UN paso; hacen falta 16. Igual con el derecho para borrar.
- **Severidad:** medio.
- **Propuesta:** el mismo patrón que ya usan la Playlist (`paintGhost`) y el
  pincel del Piano Roll (`d.painted`, un solo `addNotes` al soltar): acumular
  en un ref durante el gesto, pintar la celda como pendiente y despachar un
  único `addNotes`/`removeNotes` en `pointerup`/`pointercancel` (escuchado en la
  ventana del rack, porque `pointerenter` no captura).
- **Tamaño:** pequeño.
- **Archivos:** `editors/rack/ChannelRack.tsx`, `editors/rack/steps.ts` (lógica pura + test).

### H3 · El undo agrupa gestos por reloj (800 ms), no por gesto; `onCommit` de los widgets es un prop muerto

- **Dónde:** `packages/core/src/store.ts:81` y `:203-212` (ventana de fusión);
  `packages/ui/src/widgets/Knob.tsx:29-30`, `Fader.tsx:19`, `NumberScrubber.tsx:17`
  (prop `onCommit`, «para cerrar el mergeKey del undo»); `Playlist.tsx:2110`,
  `:2134`, `:2142` (mergeKeys por clip, no por gesto).
- **Qué pasa:** (1) un arrastre que se para más de 800 ms (afinar un fader,
  pensar dónde dejar un clip) se parte en varios pasos de undo; (2) dos
  gestos distintos sobre el mismo control/clip separados por <800 ms se funden
  en uno. Los widgets anuncian un `onCommit` para cerrar la ráfaga, pero
  **ningún llamador del repo lo pasa** (`grep "onCommit=" packages` → 0) y el
  store tampoco tiene con qué cerrarla. `VelocityGraph.tsx:58` ya usa un
  `mergeKey` nuevo por gesto, que arregla (2) pero no (1).
- **Reproducir:** mover el fader de una pista, quedarse quieto 1 s, seguir
  moviendo, soltar → Ctrl+Z deja el fader a medio camino. Mover un clip y,
  enseguida, volver a moverlo → un Ctrl+Z deshace los dos.
- **Severidad:** medio.
- **Propuesta:** opción `gesture: true` en el dispatch que ignore la ventana de
  tiempo mientras el `mergeKey` sea el mismo, y un `store.sealMerge()` que lo
  cierre; los widgets llaman a `sealMerge` en su `onCommit` (o lo hacen ellos
  mismos en `pointerup`), y los editores generan el `mergeKey` por gesto como
  `VelocityGraph`. Borrar `onCommit` si se decide no usarlo.
- **Tamaño:** grande (toca `core` y todos los llamadores de los widgets).
- **Archivos:** `core/src/store.ts`, `widgets/Knob.tsx`, `widgets/Fader.tsx`,
  `widgets/NumberScrubber.tsx`, `editors/playlist/Playlist.tsx`,
  `editors/automation/AutomationEditor.tsx`, `editors/graph/GraphEditor.tsx`, tests de core.

### H4 · El Channel Rack entero se re-renderiza en cada paso mientras suena el patrón

- **Dónde:** `packages/ui/src/editors/rack/ChannelRack.tsx:205-209` (selector
  `playStep` en el componente raíz), `:1455` (`ChannelRow` sin `memo`),
  `:1787` y `:1856` (consumidores).
- **Qué pasa:** `playStep` vive en `ChannelRack`, así que cada semicorchea
  (≈9 veces/s a 140 BPM) re-renderiza la raíz: recalcula `visibleRows`, los
  contadores de filtro (`filterCount`, O(canales) por filtro), y todas las
  filas con sus 16+ celdas y decenas de closures nuevas, aunque solo cambia una
  clase CSS por fila.
- **Reproducir:** proyecto con 20+ canales, modo PAT, play; el profiler de
  React muestra un commit completo del rack por paso.
- **Severidad:** medio.
- **Propuesta:** sacar la suscripción a un componente hoja (`<StepCursor>` en la
  rejilla de cada fila, o que cada fila se suscriba con su propio selector) y
  envolver `ChannelRow` en `memo`. Igual para `MiniPreview`.
- **Tamaño:** pequeño.
- **Archivos:** `editors/rack/ChannelRack.tsx`.

### H5 · El Apuntador de letras se re-renderiza a ~20 Hz y reinicia su rAF en cada frame de medidores

- **Dónde:** `packages/ui/src/editors/prompter/Prompter.tsx:107` y `:140-159`.
- **Qué pasa:** se suscribe a `positionBeats` en crudo; `engine.onMeters`
  (`state/app.ts:180-195`) lo actualiza ~20 veces/s sonando. Cada cambio
  re-renderiza el Prompter entero y, como `positionBeats` está en las deps del
  efecto, cancela y vuelve a crear el bucle rAF que precisamente existe para
  no depender de esos frames.
- **Reproducir:** abrir el Apuntador, play; el profiler muestra ~20 commits/s
  del componente aunque el cursor de palabra no cambie.
- **Severidad:** medio.
- **Propuesta:** el mismo selector que la Playlist:
  `useUiStore((s) => (s.playing ? -1 : s.positionBeats))`.
- **Tamaño:** pequeño.
- **Archivos:** `editors/prompter/Prompter.tsx` (+ caso en `test/meter-consumers.test.ts`).

### H6 · Tres editores de lienzo no se portaron a `fitCanvas`: realojan el búfer en cada dibujo con dpr fraccionario

- **Dónde:** `packages/ui/src/editors/automation/AutomationEditor.tsx:553-566`,
  `editors/audio/AudioEditor.tsx:264-276`, `editors/audio/VocalNotesView.tsx:149-160`.
- **Qué pasa:** el bug que `editors/canvas/canvas-paint.ts:9-16` documenta y
  arregla para Playlist/Piano Roll/Mixer sigue aquí: `canvas.width !== w * dpr`
  con dpr 1,25/1,5 (Windows a 125/150 %) es siempre distinto, así que cada
  dibujo reasigna el tamaño (borra y realoja el búfer) y la escala no casa con
  el búfer truncado (borroso). Además leen `getComputedStyle` + N
  `getPropertyValue` por dibujo (lo que `TokenCache` evita) y usan
  `window.devicePixelRatio` en vez del de la ventana dueña (el editor
  desacoplado en otra pantalla).
- **Reproducir:** Windows a 125 %, editor de automatización con ancho impar,
  arrastrar un punto: cada pointermove realoja el lienzo.
- **Severidad:** medio.
- **Propuesta:** `fitCanvas(canvas, w, h, ownerDpr)` y `TokenCache` +
  `useThemeVersion`, como `Playlist.tsx:996-1000`, más `watchCanvasEnvironment`
  para el cambio de dpr y fuentes.
- **Tamaño:** pequeño.
- **Archivos:** `editors/automation/AutomationEditor.tsx`, `editors/audio/AudioEditor.tsx`,
  `editors/audio/VocalNotesView.tsx`.

### H7 · Redimensionar varias notas las deja todas acabando en el cursor

- **Dónde:** `packages/ui/src/editors/pianoroll/PianoRoll.tsx:1041-1047`.
- **Qué pasa:** en modo `resize`, cada nota de la selección recibe
  `duration = cursor − orig.start`: todas terminan en el mismo beat. Las que
  empiezan después del cursor se aplastan a la duración mínima y las de antes
  se alargan hasta él. En FL (y en cualquier DAW) estirar una selección aplica
  el mismo **delta** de duración a todas.
- **Reproducir:** seleccionar una fila de 16 hats de 1/16, estirar el borde de
  la primera → la primera ocupa hasta el cursor y las otras 15 quedan en el
  mínimo.
- **Severidad:** medio.
- **Propuesta:** guardar en el drag el id de la nota agarrada
  (`hit.note.id`) y aplicar `delta = fin_snapeado − fin_original_agarrada` a
  cada `orig.duration` (con su mínimo). Extraerlo a `note-tools.ts` con test.
- **Tamaño:** pequeño.
- **Archivos:** `editors/pianoroll/PianoRoll.tsx`, `editors/pianoroll/note-tools.ts`,
  `test/pianoroll-note-tools.test.ts`.

### H8 · La rueda: `deltaX` ignorado, zoom con cierre viejo y desplazamiento fijo

- **Dónde:** `packages/ui/src/editors/playlist/Playlist.tsx:2340-2362`,
  `editors/pianoroll/PianoRoll.tsx:1147-1169`.
- **Qué pasa:** (1) ningún editor lee `deltaX`: el gesto horizontal de un
  trackpad o la rueda inclinable no desplazan en el tiempo; (2) el zoom con
  Ctrl parte del `zoom` del cierre, así que dos eventos en el mismo tick
  pierden uno (el bug que la Playlist ya corrigió para Shift+rueda, `:2352`);
  (3) en el Piano Roll el Shift+rueda tampoco es funcional (`scrollX + …`);
  (4) cada evento aplica ±15 % o ±2 beats sin mirar la magnitud: con un
  trackpad (decenas de eventos pequeños) el zoom sale disparado, y 2 beats son
  un mundo con zoom alto y nada con zoom bajo.
- **Reproducir:** trackpad de portátil sobre la Playlist: el deslizamiento
  horizontal no hace nada y el pellizco (Ctrl+rueda sintética) salta de golpe.
- **Severidad:** medio.
- **Propuesta:** módulo puro `wheel.ts` (`wheelDelta(e, zoom)` → `{dxBeats,
  dyPx, zoomFactor}`) que use `deltaX`, escale por magnitud (`Math.exp(-deltaY *
  k)`) y se aplique con actualizaciones funcionales; usado por los dos editores
  (y SectionLane/Automation si aplica). Test sin DOM.
- **Tamaño:** pequeño.
- **Archivos:** `editors/playlist/Playlist.tsx`, `editors/pianoroll/PianoRoll.tsx`,
  nuevo `editors/canvas/wheel.ts` + test.

### H9 · Autotune: tres relojes rAF a 30 fps re-renderizando React aunque no haya voz

- **Dónde:** `packages/ui/src/editors/autotune/AutotunePanel.tsx:435-450`
  (`useLiveClock`), usado en `PitchGraph` (`:454`), `Tuner` (`:538`) y
  `LatencyChip` (`:567`).
- **Qué pasa:** cada uno tiene su propio rAF y su `setState` a 30 fps mientras
  el panel está abierto, con o sin señal. `PitchGraph` reconcilia un SVG con
  todas las filas de notas y las marcas de tiempo en cada tic, y `LatencyChip`
  re-renderiza 30 veces/s para leer un número que cambia muy de vez en cuando.
- **Reproducir:** abrir Orbit Autotune con el transporte parado y el micro en
  silencio; el profiler muestra ~90 commits/s.
- **Severidad:** bajo.
- **Propuesta:** un solo reloj compartido; `LatencyChip` a 2-4 Hz; y que el
  reloj no haga `setState` si `tuneHistory` no cambió desde el último tic y el
  centrado ya convergió.
- **Tamaño:** pequeño.
- **Archivos:** `editors/autotune/AutotunePanel.tsx`, `editors/autotune/tune-history.ts`.

### H10 · Mover el caret parado (o dar play/stop) repinta la rejilla entera, contra lo que dice el comentario

- **Dónde:** `packages/ui/src/editors/playlist/Playlist.tsx:988` y `:1602`;
  `editors/pianoroll/PianoRoll.tsx:387` y `:602`.
- **Qué pasa:** `draw` lista `drawPlayhead` en sus deps, y `drawPlayhead`
  depende de `idlePos`/`playing`/`playMode`. Cada seek con el transporte
  parado (y cada play/stop) crea un `draw` nuevo → repintado completo, además
  de re-suscribir `onPeaksReady`, `watchCanvasEnvironment` y el
  `ResizeObserver`. El comentario de `:1607` dice «El caret parado se mueve sin
  repintar la rejilla: solo su capa».
- **Reproducir:** proyecto grande con audio, transporte parado, clics en la
  regla: cada clic es un dibujo completo.
- **Severidad:** bajo.
- **Propuesta:** que `draw` llame a `drawPlayheadRef.current()` (ref
  actualizado en cada render) y salga `drawPlayhead` de sus deps.
- **Tamaño:** pequeño.
- **Archivos:** `editors/playlist/Playlist.tsx`, `editors/pianoroll/PianoRoll.tsx`.

### H11 · El Piano Roll no mueve la selección con las flechas

- **Dónde:** `packages/ui/src/editors/pianoroll/PianoRoll.tsx:1275-1315` y `:1550-1612`.
- **Qué pasa:** solo hay Ctrl+Shift+↑/↓ (octava). Faltan ↑/↓ (semitono, con
  el bloqueo de escala si está activo) y ←/→ (un paso de rejilla; Shift = fino),
  que es lo básico de un piano roll de DAW. `transpose(n)` ya existe.
- **Reproducir:** seleccionar notas y pulsar ↑ → no pasa nada.
- **Severidad:** medio.
- **Propuesta:** añadir los cuatro casos en el `onKey` del editor activo, con
  `transpose(±1)` y un `patchNotes` de `start ± snapStep` (un paso de undo por
  pulsación; o `mergeKey` por ráfaga, que aquí es acumulativo). Documentarlos
  en `shell/shortcuts-catalog.ts`.
- **Tamaño:** pequeño.
- **Archivos:** `editors/pianoroll/PianoRoll.tsx`, `editors/pianoroll/note-tools.ts`,
  `shell/shortcuts-catalog.ts`.

### H12 · El editor de audio y el de automatización no enseñan el cursor de reproducción

- **Dónde:** `packages/ui/src/editors/audio/AudioEditor.tsx`,
  `editors/automation/AutomationEditor.tsx` (ninguna referencia a
  `playing`/`positionBeats`/playhead).
- **Qué pasa:** al reproducir, ni la onda del clip ni la curva muestran dónde
  va la canción; para recortar o dibujar automatización «a oído» hay que mirar
  la Playlist.
- **Reproducir:** abrir un clip de automatización, play.
- **Severidad:** medio.
- **Propuesta:** capa de cursor con `playhead-layer.ts` (ya la usan Playlist y
  Piano Roll) y la conversión beat de canción → tiempo local del clip
  (instancias, offset de audio, stretch), extraída y probada.
- **Tamaño:** grande.
- **Archivos:** `editors/audio/AudioEditor.tsx`, `editors/automation/AutomationEditor.tsx`,
  `editors/canvas/playhead-layer.ts`, módulo nuevo de mapeo + test.

### H13 · Knob/Fader/NumberScrubber no se manejan con teclado ni se anuncian como deslizadores

- **Dónde:** `packages/ui/src/widgets/Knob.tsx:150-166`, `widgets/Fader.tsx:61-110`,
  `widgets/NumberScrubber.tsx:68-117`.
- **Qué pasa:** sin `tabIndex`, `role="slider"`, `aria-valuenow/min/max/text`
  ni flechas/RePág/Inicio. Un lector de pantalla no los ve y no hay forma de
  ajuste fino sin ratón. El Fader tampoco tiene rueda.
- **Severidad:** medio.
- **Propuesta:** atributos ARIA y `onKeyDown` (↑/↓ paso, Shift fino, Inicio =
  default) en los tres; la aritmética de pasos en un módulo puro con test.
- **Tamaño:** grande (afecta a todas las pantallas que los usan; conviene
  revisar el foco visible con los tres temas).
- **Archivos:** `widgets/Knob.tsx`, `widgets/Fader.tsx`, `widgets/NumberScrubber.tsx`,
  `widgets/widgets.css`, módulo puro nuevo + test.

### H14 · La perilla empieza a arrastrar con el botón derecho

- **Dónde:** `packages/ui/src/widgets/Knob.tsx:76-87`.
- **Qué pasa:** `onPointerDown` no mira `e.button`. Fader (`Fader.tsx:71`) y
  NumberScrubber (`:72`) ya lo corrigieron («misma regla que faders y
  lienzos»); la perilla no. Clic derecho para abrir el menú de automatización
  + un leve movimiento con el botón pulsado cambia el valor.
- **Severidad:** bajo.
- **Propuesta:** `if (e.button !== 0) return;` y caso en `test/pointer-cancel.test.ts`.
- **Tamaño:** pequeño.
- **Archivos:** `widgets/Knob.tsx`, `test/pointer-cancel.test.ts`.

### H15 · Esc cierra el menú… y además vacía la selección del editor

- **Dónde:** `packages/ui/src/widgets/MenuPortal.tsx:81-84`;
  `editors/playlist/Playlist.tsx:2412-2413`; `editors/pianoroll/PianoRoll.tsx:1307-1311`.
- **Qué pasa:** el menú escucha `keydown` en la ventana igual que los editores,
  y ninguno para al otro: Esc dispara los dos.
- **Reproducir:** seleccionar clips, abrir «Color» de la barra de selección,
  Esc → el menú se cierra y la selección desaparece.
- **Severidad:** bajo.
- **Propuesta:** en `MenuPortal`, escuchar en fase de captura y hacer
  `e.stopPropagation()` (+ `preventDefault`) al consumir el Esc.
- **Tamaño:** pequeño.
- **Archivos:** `widgets/MenuPortal.tsx`.

### H16 · Los menús no se navegan con teclado

- **Dónde:** `packages/ui/src/widgets/MenuPortal.tsx:93-112`.
- **Qué pasa:** sin `role="menu"`/`menuitem`, sin mover el foco al abrir, sin
  ↑/↓/Enter y sin devolver el foco al ancla al cerrar.
- **Severidad:** bajo.
- **Propuesta:** foco al primer `button` al montar, ↑/↓ entre botones
  habilitados, devolver el foco a `anchor` al cerrar.
- **Tamaño:** grande (cada menú del repo pasa por aquí; revisar los que
  tienen campos de texto dentro).
- **Archivos:** `widgets/MenuPortal.tsx` y los menús que contienen inputs.

### H17 · La chapa de nivel de envío del grafo despacha dos veces por movimiento

- **Dónde:** `packages/ui/src/editors/graph/GraphEditor.tsx:436-438` (la chapa)
  dentro de `.graph-view` (`:361-369`).
- **Qué pasa:** la chapa tiene su `onPointerMove`/`onPointerUp` y el evento
  sigue subiendo al `.graph-view`, que tiene los mismos: `moveSendDrag` corre
  dos veces por `pointermove` (dos `setSend`, dos re-render del grafo). Además
  `startSendDrag` no mira el botón (el derecho también arrastra).
- **Severidad:** bajo.
- **Propuesta:** quitar los manejadores de move/up de la chapa (ya los cubre el
  burbujeo) y filtrar `e.button !== 0`.
- **Tamaño:** pequeño.
- **Archivos:** `editors/graph/GraphEditor.tsx`.

### H18 · La pre-escucha al mover un acorde suena la última nota del mapa, no la agarrada

- **Dónde:** `packages/ui/src/editors/pianoroll/PianoRoll.tsx:1027-1040`.
- **Qué pasa:** `previewKey` se queda con la nota que el bucle visitó al final
  (orden del array de notas), no con la que tiene el ratón.
- **Severidad:** bajo.
- **Propuesta:** guardar el id agarrado en el drag (lo mismo que necesita H7)
  y previsualizar esa.
- **Tamaño:** pequeño.
- **Archivos:** `editors/pianoroll/PianoRoll.tsx`.

### H19 · Las vistas de plugin leen `getComputedStyle` en cada fotograma

- **Dónde:** `packages/ui/src/plugins/PluginView.tsx:145-148`.
- **Qué pasa:** `onDraw` hace `getComputedStyle` y lee toda la paleta en cada
  fotograma de cada vista (hasta su `fps`), justo el coste que
  `canvas-paint.ts:18-24` midió y quitó de la Playlist.
- **Severidad:** bajo.
- **Propuesta:** `TokenCache` sincronizado con `useThemeVersion` (por
  documento), y la fuente leída una vez.
- **Tamaño:** pequeño.
- **Archivos:** `plugins/PluginView.tsx`.

### H20 · El Fader salta al clic en vez de agarrar el pulgar

- **Dónde:** `packages/ui/src/widgets/Fader.tsx:66-78`.
- **Qué pasa:** el valor se toma de la posición absoluta del clic, así que
  agarrar el pulgar 3 px por encima de su centro ya mueve el volumen. En FL y en
  los DAW, agarrar el pulgar mueve en relativo y solo el clic en el carril
  salta (o ni eso).
- **Severidad:** bajo.
- **Propuesta:** si el clic cae sobre el pulgar, arrastre relativo
  (`startY`/`startPos`); fuera de él, comportamiento actual.
- **Tamaño:** pequeño.
- **Archivos:** `widgets/Fader.tsx`.

### H21 · Restos sin `tr()`

- **Dónde:** `packages/ui/src/editors/mixer/Mixer.tsx:442` (`title="Mute"`),
  `:455` (`title="Solo"`); `editors/autotune/AutotunePanel.tsx:365`
  (`aria-label="Presets"`).
- **Qué pasa:** el resto del alcance está traducido; estos tres quedan fijos.
  («Orbit Autotune» y «Riff machine» son nombres de producto: no cuentan.)
- **Severidad:** bajo.
- **Propuesta:** `tr('Silenciar', 'Mute')`, `tr('Solo', 'Solo')` con la pista de
  Ctrl que tenga el botón, `tr('Presets', 'Presets')`.
- **Tamaño:** pequeño.
- **Archivos:** `editors/mixer/Mixer.tsx`, `editors/autotune/AutotunePanel.tsx`.

### H22 · Código muerto en Autotune

- **Dónde:** `packages/ui/src/editors/autotune/autotune-actions.ts:29`
  (`type AutotuneChain`) y `:62-64` (`autotuneSpecs()`).
- **Qué pasa:** confirmado con búsqueda en `packages/`, `apps/` y `tools/`: no
  los usa nadie, ni en su propio archivo.
- **Severidad:** bajo.
- **Propuesta:** borrarlos.
- **Tamaño:** pequeño.
- **Archivos:** `editors/autotune/autotune-actions.ts`.

---

## No es un bug

- **`keydown` en `window` en Playlist/Piano Roll/Automatización con ventanas
  desacopladas:** `shell/DetachedWindow.tsx:69` reenvía el teclado de la ventana
  hija; los atajos llegan.
- **`PluginView.tsx` añade 3 listeners al worker y no los quita:** el worker se
  termina en `session.dispose()` (`port.terminate`), y se lleva sus listeners.
  El desbalance de `plugin-view-worker.ts` está en el ámbito del worker.
- **Medidores del Mixer a 20 Hz:** están aislados en `StripMeter`
  (`Mixer.tsx:198-203`); el strip no se re-renderiza con ellos.
- **Bucles rAF de Playlist y Piano Roll:** sonando solo repintan la capa del
  cursor (`playhead-layer.ts`), y solo si cambió su columna de dispositivo.
- **Bucles rAF de EQ/espectros/Prompter/vistas de plugin:** todos se cancelan
  en la limpieza del efecto; no quedan vivos con el editor cerrado.
- **`mergeKey` con `patchClips`/puntos de automatización/nudge:** son comandos
  acumulativos (estado absoluto), así que conservar el primer inverso y el
  último comando es correcto. El problema del undo es la ventana de tiempo (H3),
  no el uso del `mergeKey`.
- **Gestos colgados en el grafo:** la chapa de envío no declara
  `onPointerCancel`, pero el `pointercancel` y el `lostpointercapture` burbujean
  hasta `.graph-view`, que sí los atiende (de ahí también el doble manejo de H17).
- **`pointercancel` = `pointerup` en Playlist/Piano Roll/Automatización:** confirma
  el gesto en vez de descartarlo; es una decisión (el gesto ya se veía en
  pantalla), no una fuga de estado.
- **Colores en `plugins/view-replay.ts:102`:** es la excepción técnica que
  documenta CLAUDE.md (módulo puro, `fillStyle` no resuelve `var()`).
- **Selectores de zustand:** ninguno del alcance devuelve objetos o arrays
  nuevos por llamada (`ParamMenu`, `ChannelRack.tsx:176` leen la referencia del
  store y filtran fuera del selector).

## No pude comprobar

- **Nada se vio en pantalla:** la app no se arrancó (la usa otro agente). H1 se
  apoya en el experimento de referencias contra el store real más la semántica
  de `useCallback`/`useEffect`; falta verlo por CDP (mover notas + Ctrl+Z con el
  Piano Roll abierto) antes de cerrarlo.
- **Coste real de H4, H5, H9, H10 y H19:** no hay perfil medido; la severidad
  sale de la frecuencia de los commits, no de milisegundos.
- **`NumberScrubber` con Esc:** si al desmontar el `<input>` Chromium dispara
  `blur`, Esc confirmaría el valor en vez de cancelarlo. Depende del motor;
  hay que probarlo en la app.
- **Que el hit-test cuadre con lo dibujado a dpr fraccionario en los editores
  de H6:** con la escala no exacta el desfase es de fracción de píxel; no lo
  pude medir sin pantalla.
- **Rendimiento de `GraphEditor`, `SectionLane`, `StemsPanel`, `PrismaPanel`,
  `NovaPanel` y las pestañas del canal:** solo se revisaron por patrones
  (listeners, rAF, cancel, i18n, colores), no línea a línea.

---

## Tabla final

| # | Hallazgo | Severidad | Tamaño | Archivos |
|---|---|---|---|---|
| H1 | Piano Roll no se repinta tras `patchNotes`/`addNotes` ajenos (undo, rack, MCP, sala) | alto | pequeño | `editors/pianoroll/PianoRoll.tsx`, test de deps |
| H2 | Pintar pasos en el rack = un undo por paso | medio | pequeño | `editors/rack/ChannelRack.tsx`, `editors/rack/steps.ts` |
| H3 | Undo agrupado por reloj (800 ms), `onCommit` muerto | medio | grande | `core/src/store.ts`, `widgets/*`, Playlist, Automation, Graph |
| H4 | Rack entero re-renderiza en cada paso sonando | medio | pequeño | `editors/rack/ChannelRack.tsx` |
| H5 | Prompter re-renderiza a 20 Hz y reinicia su rAF | medio | pequeño | `editors/prompter/Prompter.tsx` |
| H6 | Automation/Audio/VocalNotes sin `fitCanvas` (realojo con dpr fraccionario) | medio | pequeño | `AutomationEditor.tsx`, `AudioEditor.tsx`, `VocalNotesView.tsx` |
| H7 | Resize de varias notas alinea los finales al cursor | medio | pequeño | `PianoRoll.tsx`, `note-tools.ts` + test |
| H8 | Rueda: sin `deltaX`, zoom con cierre viejo, saltos fijos | medio | pequeño | `Playlist.tsx`, `PianoRoll.tsx`, `canvas/wheel.ts` nuevo |
| H9 | Autotune: tres rAF a 30 fps sin voz | bajo | pequeño | `editors/autotune/AutotunePanel.tsx` |
| H10 | Seek/play/stop repintan la rejilla entera | bajo | pequeño | `Playlist.tsx`, `PianoRoll.tsx` |
| H11 | Piano Roll sin mover selección con flechas | medio | pequeño | `PianoRoll.tsx`, `note-tools.ts`, `shortcuts-catalog.ts` |
| H12 | Audio y Automatización sin cursor de reproducción | medio | grande | `AudioEditor.tsx`, `AutomationEditor.tsx`, `playhead-layer.ts` |
| H13 | Knob/Fader/Scrubber sin teclado ni ARIA | medio | grande | `widgets/Knob.tsx`, `Fader.tsx`, `NumberScrubber.tsx` |
| H14 | Knob arrastra con el botón derecho | bajo | pequeño | `widgets/Knob.tsx` |
| H15 | Esc del menú también vacía la selección | bajo | pequeño | `widgets/MenuPortal.tsx` |
| H16 | Menús sin navegación por teclado | bajo | grande | `widgets/MenuPortal.tsx` |
| H17 | Chapa de envío del grafo despacha doble | bajo | pequeño | `editors/graph/GraphEditor.tsx` |
| H18 | Pre-escucha del acorde movido suena otra nota | bajo | pequeño | `PianoRoll.tsx` |
| H19 | PluginView lee estilos en cada fotograma | bajo | pequeño | `plugins/PluginView.tsx` |
| H20 | Fader salta al clic sobre el pulgar | bajo | pequeño | `widgets/Fader.tsx` |
| H21 | Tres textos sin `tr()` | bajo | pequeño | `Mixer.tsx`, `AutotunePanel.tsx` |
| H22 | `autotuneSpecs`/`AutotuneChain` muertos | bajo | pequeño | `editors/autotune/autotune-actions.ts` |
