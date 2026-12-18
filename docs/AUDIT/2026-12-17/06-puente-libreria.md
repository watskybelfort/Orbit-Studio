# Auditoría 2026-12-17 · Lane 06 — Puente de Claude + librería de sonidos

Alcance: `packages/claude-bridge/**` y `packages/sound-library/**` (más los puntos de la UI y
del main donde se cablean, solo para seguir el camino de una llamada). Auditoría de SOLO
LECTURA, enfocada en pulido y optimización. No se juzga el timbre.

Cómo se midió: lectura del código, búsquedas en todo el repo para confirmar código muerto,
tres tests acotados (`args`, `ws-host-auth`, `executor`: 52/52 en verde) y scripts
temporales con `tsx` fuera de la suite (borrados al terminar) para las cifras de tiempo y
memoria. Las cifras salen de Node en una máquina con otros agentes trabajando: valen como
orden de magnitud, no como benchmark.

Severidad: **alta** (rompe el proyecto o la app) · **media** (congela, corrompe en un caso
plausible, o hace que Claude trabaje con un criterio equivocado) · **baja** (pulido,
mensaje engañoso, inconsistencia) · **trivial** (limpieza).

---

## Hallazgos

### 1. `render`, `analyze_mix` y `advise_mix` renderizan en el hilo de la UI (y ejecutan los plugins JS ahí)

- **Dónde**: `packages/claude-bridge/src/executor.ts:1407` (render) y `:1446` (`renderForAnalysis`,
  que usan `analyze_mix` y `advise_mix`).
- **Qué pasa**: el executor vive en el renderer (`packages/ui/src/state/claude.ts:207`) y llama
  a `renderProject` de forma síncrona. Mientras dura el render la ventana no pinta ni
  responde, y el transporte en vivo se queda sin hilo de UI. Además le pasa
  `plugins` (código JS de plugins) a `renderProject` en el hilo principal, cuando la app ya
  tiene `export/render-in-worker.ts` precisamente para que «el cómputo (y la ejecución de los
  plugins JS) ocurra en un worker aislado, no en el hilo de la UI».
- **Cómo se mide**: un tema de 63 s (un `beats` de `planPack`, mismo motor) tarda **4,7 s** en
  `renderProject` en Node. `advise_mix` lo renderiza entero; un tema de 3 min serían ~13 s de
  ventana congelada por cada consejo de mezcla que pide Claude.
- **Severidad**: media.
- **Propuesta**: inyectar en `ToolExecutor` una función de render (misma firma que
  `renderProject`) y que la UI le pase `renderInWorker` con un carril propio (`'claude'`, para
  no compartir cancelación con `export`/`bounce`). Sin host (tests/Node) se cae al render
  directo, como ya hace el resto.
- **Tamaño**: pequeño.
- **Archivos**: `packages/claude-bridge/src/executor.ts`, `packages/ui/src/state/claude.ts`,
  `packages/ui/src/export/render-in-worker.ts` (añadir el carril).

### 2. `transform_notes` (`chop`, `arpeggiate`) no tiene tope de notas: congela y come cientos de MB

- **Dónde**: `packages/claude-bridge/src/executor.ts:1972` y `:1985`; el resultado se despacha
  sin mirar su tamaño (final de `transformNotes`).
- **Qué pasa**: `set_notes` limita a `MAX_NOTES_PER_CALL = 4096` y una nota puede durar hasta
  `MAX_BEATS = 100000`. `chop` con `grid` 0.03125 (el mínimo que acepta) parte cada nota en
  `duration / grid` trozos sin límite; `arpeggiate` igual con `rate`.
- **Cómo se mide**: `chop` de UNA nota de 100000 beats a 1/32 → **3.200.000 notas, 1,4 s y
  ~700 MB de heap** solo en la transformación, antes de despacharlas al store/Yjs (que es lo
  caro). Con dos llamadas legales (`set_notes` + `transform_notes`) se tumba el renderer.
- **Severidad**: media.
- **Propuesta**: antes de calcular, estimar `Σ duration / grid` (o `/ rate`) y rechazar si
  pasa de `MAX_NOTES_PER_CALL` con un error que diga cuántas saldrían; y después, comprobar
  `next.length` y `added.length` contra el mismo tope. Un test en `executor.test.ts`.
- **Tamaño**: pequeño.
- **Archivos**: `packages/claude-bridge/src/executor.ts`, `packages/claude-bridge/test/executor.test.ts`.

### 3. La serialización de tools es por conexión: dos clientes MCP (o una llamada que agota los 60 s) ejecutan en paralelo

- **Dónde**: `packages/claude-bridge/src/node/ws-host.ts:85` (`let chain` dentro de
  `on('connection')`).
- **Qué pasa**: el comentario explica por qué hace falta serializar (dos `generate_pack`
  eligiendo el mismo slug, `load_sample` atribuyéndose canales de otra llamada). Pero la
  cadena es por socket. Dos sesiones de Claude Code abiertas sobre el mismo Orbit (lo normal
  con varios agentes) entran en paralelo en el MISMO `ToolExecutor`. Y dentro de una sola
  conexión, cuando el main da por perdida una llamada a los 60 s
  (`apps/desktop/src/main/claude-dispatch.ts`, «puede seguir trabajando»), la cadena avanza y
  la siguiente tool corre a la vez que la anterior, que sigue viva en el renderer.
- **Cómo se reproduce**: dos relays conectados; `generate_pack` en los dos a la vez con el
  mismo encargo → mismo `freeSlug` (la lista de slugs se lee antes de guardar).
- **Severidad**: media.
- **Propuesta**: una sola cola para todo el host (mover `chain` fuera del `connection`), y en el
  renderer un mutex en `onToolCall` que no suelte hasta que la promesa del executor termine de
  verdad (no cuando el main se rinde).
- **Tamaño**: pequeño.
- **Archivos**: `packages/claude-bridge/src/node/ws-host.ts`, `packages/claude-bridge/test/ws-host-auth.test.ts`,
  `packages/ui/src/state/claude.ts`.

### 4. `advise_mix` con `genre: "auto"` aplica el criterio equivocado a boom bap, techno y rave

- **Dónde**: `packages/claude-bridge/src/mix-advisor.ts:691` (`guessGenre` por tempo) usado en
  `executor.ts:1545`.
- **Qué pasa**: el reparto por tempo es `84–100 → reggaeton`, `60–69 → boombap`,
  `130–160 → trap`. El boom bap del propio compositor va de 84 a 96 BPM (por defecto 90), y
  el techno (134) y el rave (156) que también produce el usuario caen en «trap».
- **Cómo se mide**: `guessGenre(90) = 'reggaeton'`, `guessGenre(94) = 'reggaeton'`,
  `guessGenre(134) = 'trap'`, `guessGenre(156) = 'trap'`.
- **Severidad**: media (el consejo con `apply=true` mueve EQ y faders con el perfil de otro género).
- **Propuesta**: antes que el tempo, usar el género que ya se sabe: el del último
  `compose_beat` (`ComposerTools.last.plan.genre`, mapeando `neoperreo → reggaeton`,
  `techno/rave → generico` mientras no tengan perfil propio). Y decir en la respuesta de dónde
  salió el criterio. Un perfil de mezcla propio para techno/rave es otra tarea (criterio de
  sonido, con crítico).
- **Tamaño**: pequeño (el mapeo); grande si se añaden perfiles.
- **Archivos**: `packages/claude-bridge/src/mix-advisor.ts`, `packages/claude-bridge/src/executor.ts`,
  `packages/claude-bridge/src/composer-tools.ts` (exponer el género del último beat),
  `packages/claude-bridge/test/mix-advisor.test.ts`.

### 5. `generate_pack` con `family: "beats"` congela la UI ~5 s por tema

- **Dónde**: lo dispara `executor.ts` (`generatePackTool`), el render está en
  `packages/ui/src/browser/pack-generator.ts:187` (fuera de este lane, se anota por el camino
  de la tool).
- **Qué pasa**: `renderProject` síncrono por sonido, con un `nextPaint()` entre sonidos. Para
  one-shots no se nota; para `beats` cada tema es un bloque continuo.
- **Cómo se mide**: 8 kicks = 271 ms en total (88 ms el peor); 1 beat = **4,7 s** de un tirón.
  Con el tope de 4 beats son ~19 s de ventana congelada en cuatro tramos, y en una máquina
  más lenta se acerca a los 60 s del main: Claude recibe «no terminó», reintenta y sale un
  pack duplicado.
- **Severidad**: media.
- **Propuesta**: mismo arreglo que el hallazgo 1 (render en worker, carril propio). Mientras
  tanto, que la descripción de la tool avise de que `beats` tarda.
- **Tamaño**: pequeño.
- **Archivos**: `packages/ui/src/browser/pack-generator.ts`, `packages/ui/src/export/render-in-worker.ts`.

### 6. `learn_style` con un `profile` que no existe crea otro perfil en silencio

- **Dónde**: `packages/claude-bridge/src/composer-tools.ts:352`.
- **Qué pasa**: `findProfile(...).catch(() => null)` se traga el «No hay ningún perfil X».
  Un nombre mal escrito («Mi estilo 2» en vez de «Mi Estilo 2») acaba en un perfil NUEVO
  llamado «Mi estilo» (el `name` por defecto), y la respuesta dice «Perfil creado» sin decir
  que no encontró el que se pidió.
- **Cómo se reproduce**: `learn_style { samples: [...], profile: "no-existe" }`.
- **Severidad**: baja.
- **Propuesta**: si viene `profile` y no se encuentra, error (el de `findProfile` ya lista los
  disponibles). Solo crear cuando no viene `profile`.
- **Tamaño**: pequeño.
- **Archivos**: `packages/claude-bridge/src/composer-tools.ts`, `packages/claude-bridge/test/composer-tools.test.ts`.

### 7. `generate_pack` rechaza tonalidades con bemol

- **Dónde**: `packages/claude-bridge/src/executor.ts:1884` (`key.trim().toUpperCase()`) y
  `packages/sound-library/src/pack-recipes.ts:190` (`NOTE_OFFSETS` solo con sostenidos).
- **Qué pasa**: `"Bb"` → `"BB"` → «Tonalidad desconocida». `compose_beat`, `riff` y
  `tune_to_song` aceptan bemoles (`parseKeyRoot`); trap y reggaetón en Bb/Eb menor son lo
  habitual.
- **Severidad**: baja.
- **Propuesta**: pasar `key` por `parseKeyRoot` y convertirla al nombre con sostenido que
  espera `planPack`.
- **Tamaño**: pequeño.
- **Archivos**: `packages/claude-bridge/src/executor.ts`, `packages/sound-library/src/pack-recipes.ts`.

### 8. `add_channel`: la descripción lista 6 de 10 instrumentos, no hay `preset`, y slicer/vox nacen sin forma de darles audio

- **Dónde**: `packages/claude-bridge/src/tools.ts:220`.
- **Qué pasa**: el `enum` sale del registro (10 kinds) pero el texto solo explica `sub808, synth,
  supersaw, fm, drums, sampler`: Prisma (el sinte de la v3.22), Nova, Vox y Slicer aparecen sin
  decir qué son. `docs/CLAUDE-INTEGRATION.md` dice «Crear canal con instrumento y preset», pero
  no existe el parámetro (Nova/Prisma nacen siempre con su preset por defecto). Un `slicer` o
  un `vox` creado por MCP no tiene ninguna tool que le asigne sample (`set_channel` no admite
  `sampleId`; `load_sample` solo crea samplers).
- **Severidad**: baja.
- **Propuesta**: generar también la prosa desde el registro (una línea por kind); añadir
  `preset` (validado contra los presets de Nova/Prisma) y `sample` (id/nombre de
  `list_library`) para sampler/slicer, o quitar del `enum` los kinds que no se pueden
  completar por MCP y decirlo.
- **Tamaño**: pequeño (descripción); grande (preset + sample).
- **Archivos**: `packages/claude-bridge/src/tools.ts`, `packages/claude-bridge/src/executor.ts`,
  `docs/CLAUDE-INTEGRATION.md`.

### 9. Dos detectores de «pista de voz» que no coinciden

- **Dónde**: `executor.ts:1560-1562` (regex propias de `advise_mix`) frente a
  `packages/claude-bridge/src/voice-over-beat.ts:41` (`VOICE_NAME`, el del botón «Voz por
  encima del beat»).
- **Qué pasa**: una pista llamada «Adlibs», «Coros», «Acapella», «Dobles» o «Toma 3» es voz
  para el mixer y no lo es para `advise_mix`. Y `/808|sub|bajo|bass/i` sin límites de palabra
  toma por 808 cualquier pista que contenga «sub» (p. ej. «Subida»).
- **Cómo se mide**: tabla de nombres contra las dos regex (las cinco de arriba: `advise_mix`
  false, `voice-over-beat` true).
- **Severidad**: baja.
- **Propuesta**: que `advise_mix` use `findVoiceTrack` de `voice-over-beat.ts` y una regex del
  grave con `\b`.
- **Tamaño**: pequeño.
- **Archivos**: `packages/claude-bridge/src/executor.ts`, `packages/claude-bridge/src/voice-over-beat.ts`.

### 10. `applyAdvice` duplica `adviceCommands`

- **Dónde**: `executor.ts:1591` frente a `packages/claude-bridge/src/mix-advisor.ts:764`.
- **Qué pasa**: el botón de mezcla de la UI (`flow-match.ts`) usa `adviceCommands`; la tool usa
  su copia. Ya difieren: la copia LANZA con una clave de parámetro desconocida (vía
  `validateParams`) y la original la salta; los textos de la original van con `tr()` y los de la
  copia no. Cualquier arreglo futuro hay que hacerlo dos veces.
- **Severidad**: baja.
- **Propuesta**: `applyAdvice` = `adviceCommands(advice, { newId })` + un `dispatch` del batch.
- **Tamaño**: pequeño.
- **Archivos**: `packages/claude-bridge/src/executor.ts`.

### 11. `set_keymap`: `octaveOffset` sin validar y con un error que culpa a los nombres

- **Dónde**: `executor.ts:768`.
- **Qué pasa**: el esquema promete entero -4..4; el código acepta cualquier número. Con
  `octaveOffset: 12` todas las raíces se salen de 0..127, `autoMapKeymap` las manda a
  `unreadable` y la tool responde «No he sabido leer la nota de ninguno de esos nombres…
  Pásalas en `roots`», que manda a buscar el fallo donde no está.
- **Severidad**: baja.
- **Propuesta**: `optBoundedNumber(a, 'octaveOffset', -4, 4)` + `Number.isInteger`.
- **Tamaño**: pequeño.
- **Archivos**: `packages/claude-bridge/src/executor.ts`.

### 12. `set_notes` y `set_steps` alargan el patrón a múltiplos de 4 beats aunque el compás no sea 4/4

- **Dónde**: `executor.ts:698` y `:842` (`Math.ceil(x / 4) * 4`).
- **Qué pasa**: en 3/4 o 6/8 el patrón crece a longitudes que no son compases enteros. `riff`
  y `sections` sí usan `timeSig.num`.
- **Severidad**: baja.
- **Propuesta**: redondear a `timeSig.num`, como `riff`.
- **Tamaño**: pequeño.
- **Archivos**: `packages/claude-bridge/src/executor.ts`.

### 13. `set_automation` acepta puntos fuera del clip

- **Dónde**: `executor.ts:1257`.
- **Qué pasa**: `time` se acota a `MAX_BEATS`, no a `lengthBeats`. Un punto en el beat 40 de un
  clip de 16 se guarda y no suena nunca; la respuesta cuenta «N puntos» como si valieran todos.
- **Severidad**: baja.
- **Propuesta**: rechazar (o avisar en la respuesta) los `time > lengthBeats`.
- **Tamaño**: pequeño.
- **Archivos**: `packages/claude-bridge/src/executor.ts`.

### 14. `transform_notes op=transpose` sin `amount` sube una octava

- **Dónde**: `executor.ts:2008` (`?? 12`).
- **Qué pasa**: olvidar `amount` no da error: transporta +12. Para las demás ops el valor por
  defecto es neutro o suave; para esta, es un cambio grande.
- **Severidad**: baja.
- **Propuesta**: `amount` obligatorio para `transpose`.
- **Tamaño**: pequeño.
- **Archivos**: `packages/claude-bridge/src/executor.ts`, `packages/claude-bridge/src/tools.ts`.

### 15. Relay: el mensaje de token caducado da un consejo que ya no hace falta

- **Dónde**: `packages/claude-bridge/src/node/mcp-stdio.ts:54` (y `:95`).
- **Qué pasa**: `BAD_TOKEN_MSG` dice «Reinicia el servidor MCP para que lea el nuevo», pero
  desde el arreglo de las líneas 31-41 el relay relee `bridge.json` en cada conexión: basta
  con repetir la llamada. El `if (token)` de la línea 95 sobra (la 88 ya lanzó si no había).
- **Severidad**: baja.
- **Propuesta**: «La app se reinició con otro token: repite la llamada.»
- **Tamaño**: pequeño.
- **Archivos**: `packages/claude-bridge/src/node/mcp-stdio.ts`.

### 16. Host WS: sin tope de mensaje, sin plazo de handshake, sockets no autenticados que nadie cierra

- **Dónde**: `packages/claude-bridge/src/node/ws-host.ts:48`, `:76`, `:107`.
- **Qué pasa**: `new WebSocketServer({ host, port })` deja el `maxPayload` de `ws` (100 MiB),
  y el primer mensaje se hace `JSON.parse` ANTES de saber si trae token. Un socket que conecta
  y no manda nada vive para siempre; como solo los autenticados entran en `clients`,
  `close()` no los cierra (y `wss.close()` de ws 8 no termina conexiones abiertas). El token
  se compara con `===`. Todo es local (127.0.0.1, sin `Origin`), así que el riesgo es bajo.
- **Severidad**: baja.
- **Propuesta**: `maxPayload` de 1–4 MiB (lo más grande que llega son 4096 notas), un plazo
  de 5 s para el `auth`, guardar también los no autenticados para cerrarlos en `close()`, y
  `timingSafeEqual`.
- **Tamaño**: pequeño.
- **Archivos**: `packages/claude-bridge/src/node/ws-host.ts`, `packages/claude-bridge/test/ws-host-auth.test.ts`.

### 17. `list_library` / `load_sample` no cachean y `load_sample` lee la librería dos veces

- **Dónde**: `executor.ts:1778` (`library.list()`) seguido de `library.load(ids)`; las dos
  funciones están en `packages/ui/src/state/claude.ts` (lado UI).
- **Qué pasa**: cada llamada hace por IPC `readFile` del manifest de fábrica, `readdir` de
  packs, lee el manifest de CADA pack generado y los valida con `loadManifest`. `load_sample`
  repite todo en `load()` para volver a encontrar las entradas que ya tenía. Hoy son 101
  entradas y va rápido; crece lineal con los packs que Claude genere.
- **Severidad**: baja.
- **Propuesta**: caché de la lista en el renderer invalidada con `notifyPacksChanged()` (ya
  existe), y que `load` reciba las entradas ya resueltas en vez de ids.
- **Tamaño**: pequeño.
- **Archivos**: `packages/ui/src/state/claude.ts`, `packages/claude-bridge/src/executor.ts` (firma de `LibraryFn.load`).

### 18. La misma toma multisample tiene dos nombres según quién la registre

- **Dónde**: `packages/sound-library/src/composer/factory-index.ts:64` frente a
  `packages/ui/src/browser/sound-actions.ts:485` (`nombreDeToma`, con `dynamicLabel` de
  `packages/sound-library/src/index.ts:87`).
- **Qué pasa**: comparten id de sample a propósito, pero el compositor la llama
  «Piano Suave 48 (pp)» (MIDI en número, capas pp/p) y el browser «Piano Suave C3 p» (nota,
  capas p/mf/f por el centro de la franja). El `SampleRef` se queda con el nombre del primero
  que lo registró, así que buscarlo por nombre (`set_keymap`, `learn_style`) depende del
  orden. Además `takeId` (línea 51) es una copia de `sampleIdFor`.
- **Severidad**: baja.
- **Propuesta**: mover `nombreDeToma` a `sound-library` (`takeName(entry, sample)`) y que
  `factory-index` use ese nombre y `sampleIdFor`.
- **Tamaño**: pequeño.
- **Archivos**: `packages/sound-library/src/composer/factory-index.ts`, `packages/sound-library/src/index.ts`,
  `packages/ui/src/browser/sound-actions.ts`.

### 19. Tres vocabularios de género que no casan

- **Dónde**: `packages/sound-library/src/composer/genres.ts:22` (`trap, reggaeton, neoperreo,
  boombap, techno, rave`), `packages/sound-library/src/pack-recipes.ts:54`
  (`trap, drill, boombap, latin, house, techno, lofi`), `mix-advisor.ts`
  (`trap, boombap, reggaeton, generico`).
- **Qué pasa**: el ejemplo de la documentación, «hazme 10 kicks de reggaetón», exige
  `style: "latin"`, y la descripción de `generate_pack` no hace esa equivalencia. No hay estilo
  de pack para rave ni para neo perreo.
- **Severidad**: baja.
- **Propuesta**: alias en `isPackStyle` (`reggaeton/neoperreo → latin`, `rave → techno`) o
  escribir la equivalencia en la descripción de la tool.
- **Tamaño**: pequeño.
- **Archivos**: `packages/sound-library/src/pack-recipes.ts`, `packages/claude-bridge/src/tools.ts`.

### 20. i18n: categorías del browser solo en español y `advise_mix` mezcla idiomas

- **Dónde**: `packages/sound-library/src/index.ts` (`CATEGORY_LABELS`, «Etiquetas visibles
  (español)»), usado tal cual en `packages/ui/src/browser/Browser.tsx:936`, `:939`, `:1405`;
  `mix-advisor.ts:660-671` (titular con `tr()`) frente al resto de `formatAdvice` y del executor
  (español fijo).
- **Qué pasa**: con la UI en inglés el browser enseña «Instrumentos», «Percusión latina»,
  «Loops melódicos», y el arrastre dice «the Instrumentos». La respuesta de `advise_mix` sale
  con el titular en inglés y el resto en español.
- **Severidad**: baja.
- **Propuesta**: `CATEGORY_LABELS` como función con `tr()`. En el puente, decidir un idioma
  (las respuestas son para el modelo: español fijo) y quitar el `tr()` del titular, o
  traducirlo todo.
- **Tamaño**: pequeño.
- **Archivos**: `packages/sound-library/src/index.ts`, `packages/ui/src/browser/Browser.tsx`,
  `packages/claude-bridge/src/mix-advisor.ts`.

### 21. «Voz por encima del beat» no es una tool de Claude

- **Dónde**: `packages/claude-bridge/src/voice-over-beat.ts:10-12` («y, cuando se cablee, la
  tool de Claude»).
- **Qué pasa**: es LA regla del producto (CLAUDE.md: «mezclas con la voz siempre por encima del
  beat») y está escrita como función pura en este paquete, pero solo la usan el mixer y los
  menús. Claude tiene que reconstruirla a mano con `add_effect` + `set_mixer`.
- **Severidad**: baja (pulido de producto).
- **Propuesta**: tool `voice_over_beat { voiceTrack?, beatTracks? }` que llame a
  `planVoiceOverBeat` y despache su batch (un paso de undo).
- **Tamaño**: pequeño.
- **Archivos**: `packages/claude-bridge/src/tools.ts`, `packages/claude-bridge/src/executor.ts`, test nuevo.

### 22. Documentación de las tools desfasada

- **Dónde**: `docs/CLAUDE-INTEGRATION.md` («Herramientas MCP (36, v3.18)»),
  `docs/FEATURES.md:443` («37 tools»), cabecera de `packages/claude-bridge/src/tools.ts:2` y
  `:113` («v0.1»).
- **Qué pasa**: hay **39** tools (38 en la lista literal + `TUNE_TO_SONG_TOOL`). La tabla de
  CLAUDE-INTEGRATION no tiene `move_effect`, `use_take` ni `tune_to_song`.
- **Severidad**: baja.
- **Propuesta**: actualizar la tabla y el número; un test que compare los nombres de `TOOLS`
  con los de la tabla (como `package-graph.test.ts` hace con el grafo).
- **Tamaño**: pequeño.
- **Archivos**: `docs/CLAUDE-INTEGRATION.md`, `docs/FEATURES.md`, `packages/claude-bridge/src/tools.ts`, test nuevo.

### 23. Código muerto (confirmado con búsqueda en todo el repo)

- `packages/claude-bridge/src/args.ts:127`: JSDoc huérfano al final del archivo («Valida un
  objeto de params…»), sin función debajo; la función vive en `executor.ts` (`validateParams`).
  Quedó así desde el commit del compositor MCP.
- `BRIDGE_VERSION` (`claude-bridge/src/index.ts:6`) y `LIBRARY_VERSION`
  (`sound-library/src/index.ts:2`): ningún uso, y dicen `0.1.0` (la app va por la 3.22). El
  relay también anuncia `version: '0.1.0'` (`mcp-stdio.ts:189`).
- «Red de seguridad» de `load_sample` (`executor.ts:1815`): `addSamplerChannels` ya aplica
  `mixerTrack` (`packages/ui/src/browser/sound-actions.ts:588`), así que esa rama no se ejecuta.
- Fachada de `packages/sound-library/src/analyze.ts`: `detectBpm`, `detectKey`, `chromagram` y
  `onsetEnvelope` solo los usan los tests del propio paquete; la app usa `analyzeSample` y
  `toMono`.
- `packages/sound-library/src/fft.ts` duplica `packages/engine/src/dsp/fft.ts` (sound-library
  ya depende de engine); lo usan `composer/features.ts:81` (con `new Fft` en cada llamada, sin
  la caché de `getFft`) y dos tests de `generate/`.
- **Severidad**: trivial. **Tamaño**: pequeño.
- **Archivos**: los citados.

---

## No es un bug

- **Regla 1 (bus de comandos)**: todas las mutaciones del executor y de `composer-tools` salen
  por `store.dispatch(..., { origin: 'claude' })`; `plan-commands.ts` y `voice-over-beat.ts`
  devuelven `Command[]` y no tocan el proyecto. Buscado: ninguna asignación directa sobre
  `project.*` en los dos paquetes.
- **Prototipo**: `ToolExecutor.own()` protege `patterns/channels/samples/clips` frente a
  `__proto__`, `constructor`, etc.
- **Puerto ocupado y segunda instancia**: el token se publica en `listening` y el main pide
  `requestSingleInstanceLock`, así que una segunda instancia no pisa ni borra `bridge.json`.
- **`mode: 0o600` en Windows** no hace nada, pero el archivo vive en la carpeta del perfil del
  usuario, que ya tiene ACL de solo ese usuario (+ SYSTEM/Administradores).
- **Descripciones y respuestas de las tools solo en español**: son para el modelo, no para la
  UI. (El hallazgo 20 es otra cosa: mezclar idiomas dentro de una misma respuesta.)
- **`VOICE_OVER_BEAT_LABEL = tr(...)` al cargar el módulo**: cambiar de idioma recarga la
  página (`core/src/i18n.ts`), así que la etiqueta no se queda congelada en el idioma viejo.
- **`generate_pack` acota `count` a 32 también para `beats`**: el tope real de 4 lo aplica
  `pack-recipes.ts:1041`, además del presupuesto de 64 MB.
- **`learn_style` / `analyze_reference`** miden en un worker (`ui/src/state/composer.ts`,
  `composer-worker`), no en el hilo de la UI.
- **Pack de fábrica**: 101 entradas, 293 tomas, ~102 MB (88 MB de instrumentos). Se carga bajo
  demanda; al arrancar solo se lee el manifest. Ninguno de los 162 WAV estéreo es mono
  duplicado (comprobado muestra a muestra), así que pasarlos a mono no ahorraría nada sin
  cambiar el sonido. `factory-index.ts` mete el manifest en el bundle a propósito (~100 KB).
- **Nombres de canal/sample que llegan al modelo sin escapar** (incluidos los de un
  colaborador): es inherente a enseñarle el proyecto; el cliente MCP los trata como datos.

## No pude comprobar

- El tiempo real de congelación DENTRO de Electron (no se arrancó la app: la usa otro agente).
  Las cifras de los hallazgos 1, 2 y 5 son de Node con la CPU compartida.
- El tamaño de `get_project detail="full"` en un proyecto real con voces afinadas (curvas de
  pitch y notas de voz dentro del JSON): no hay un fixture así. Va entero por IPC y por el WS;
  si pasa de pocos MB conviene paginarlo o quitarle las curvas.
- Si `learn_style` con 32 audios largos cabe en los 60 s del main (decodificar + medir en el
  worker, uno detrás de otro).
- Cómo interpreta Claude Code los esquemas con `oneOf`/`anyOf` y `type: [..., 'null']`
  (`shape`, `targetJson`, `midiSource`, `routeTo`); el SDK los anuncia tal cual.
- Si sería útil anotar las tools con `annotations` de MCP (`readOnlyHint` en `get_*`/`list_*`,
  `destructiveHint` en `delete_*`): depende de qué haga con ellas el cliente.

---

## Tabla

| # | Hallazgo | Severidad | Tamaño | Archivos |
|---|---|---|---|---|
| 1 | render/analyze/advise en hilo UI, plugins JS incluidos | media | pequeño | `claude-bridge/src/executor.ts`, `ui/src/state/claude.ts`, `ui/src/export/render-in-worker.ts` |
| 2 | `transform_notes` chop/arp sin tope (3,2 M notas, ~700 MB) | media | pequeño | `claude-bridge/src/executor.ts`, `claude-bridge/test/executor.test.ts` |
| 3 | Serialización por conexión, no global | media | pequeño | `claude-bridge/src/node/ws-host.ts`, su test, `ui/src/state/claude.ts` |
| 4 | `advise_mix` auto: boom bap→reggaetón, techno/rave→trap | media | pequeño (grande con perfiles) | `claude-bridge/src/mix-advisor.ts`, `executor.ts`, `composer-tools.ts`, test |
| 5 | `generate_pack beats` congela la UI ~5 s/tema | media | pequeño | `ui/src/browser/pack-generator.ts`, `ui/src/export/render-in-worker.ts` |
| 6 | `learn_style` crea perfil nuevo si `profile` no existe | baja | pequeño | `claude-bridge/src/composer-tools.ts`, test |
| 7 | `generate_pack` no acepta bemoles | baja | pequeño | `claude-bridge/src/executor.ts`, `sound-library/src/pack-recipes.ts` |
| 8 | `add_channel`: kinds sin explicar, sin preset, slicer/vox sin audio | baja | pequeño / grande | `claude-bridge/src/tools.ts`, `executor.ts`, `docs/CLAUDE-INTEGRATION.md` |
| 9 | Detector de voz divergente; «sub» sin `\b` | baja | pequeño | `claude-bridge/src/executor.ts`, `voice-over-beat.ts` |
| 10 | `applyAdvice` duplica `adviceCommands` | baja | pequeño | `claude-bridge/src/executor.ts` |
| 11 | `set_keymap` `octaveOffset` sin validar, error engañoso | baja | pequeño | `claude-bridge/src/executor.ts` |
| 12 | Patrón crece a múltiplos de 4 ignorando el compás | baja | pequeño | `claude-bridge/src/executor.ts` |
| 13 | `set_automation` acepta puntos fuera del clip | baja | pequeño | `claude-bridge/src/executor.ts` |
| 14 | `transpose` sin `amount` = +12 | baja | pequeño | `claude-bridge/src/executor.ts`, `tools.ts` |
| 15 | Relay: consejo de token caducado obsoleto | baja | pequeño | `claude-bridge/src/node/mcp-stdio.ts` |
| 16 | Host WS: 100 MiB pre-auth, sin plazo de handshake, `===` | baja | pequeño | `claude-bridge/src/node/ws-host.ts`, su test |
| 17 | Librería sin caché; `load_sample` la lee dos veces | baja | pequeño | `ui/src/state/claude.ts`, `claude-bridge/src/executor.ts` |
| 18 | Dos nombres para la misma toma multisample | baja | pequeño | `sound-library/src/composer/factory-index.ts`, `sound-library/src/index.ts`, `ui/src/browser/sound-actions.ts` |
| 19 | Tres vocabularios de género (reggaetón = `latin`) | baja | pequeño | `sound-library/src/pack-recipes.ts`, `claude-bridge/src/tools.ts` |
| 20 | i18n: categorías solo en español; `advise_mix` bilingüe a medias | baja | pequeño | `sound-library/src/index.ts`, `ui/src/browser/Browser.tsx`, `claude-bridge/src/mix-advisor.ts` |
| 21 | «Voz por encima del beat» no es tool | baja | pequeño | `claude-bridge/src/tools.ts`, `executor.ts`, test |
| 22 | Docs: 36/37 tools anunciadas, hay 39 | baja | pequeño | `docs/CLAUDE-INTEGRATION.md`, `docs/FEATURES.md`, `claude-bridge/src/tools.ts` |
| 23 | Código muerto (JSDoc huérfano, versiones 0.1.0, rama de ruteo, fachada de análisis, FFT duplicada) | trivial | pequeño | `claude-bridge/src/args.ts`, `index.ts`, `node/mcp-stdio.ts`, `executor.ts`, `sound-library/src/index.ts`, `analyze.ts`, `fft.ts`, `composer/features.ts` |
