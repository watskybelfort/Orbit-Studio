# Auditoría 2026-12-17 · Lane 04 — shell y estado

Alcance: `packages/ui/src/` **sin** `editors/`, `plugins/`, `widgets/` ni `composer/`
(o sea `App.tsx`, `shell/`, `state/`, `theme/`, `settings/`, `browser/`, `export/`,
`monitor/`, `history/`, `hooks/`, `i18n/`, `icons/`, `palette/`, `scope/`, `claude/`,
`collab/`). Base: `d88a217` (v3.22.0). Enfoque: pulido y optimización.

Auditoría de solo lectura: no se tocó código del repo ni git, no se arrancó la app.
Lo que se afirma sale de leer el código (con la línea exacta) y, para el tamaño del
bundle, de `apps/desktop/out/renderer/assets` tal como quedó del último build. Cuando un
hallazgo cita un archivo de `editors/` es solo como prueba de una colisión que nace en
este alcance.

Severidad: **alta** = se pierde trabajo o el arreglo es grande y se nota en todo
momento · **media** = bug real con reproducción concreta o coste que se paga siempre ·
**baja** = pulido, coste pequeño o caso raro.

---

## Hallazgos

### H1 · `App` se suscribe al proyecto entero y repinta todo el shell en cada comando

- **Dónde:** `packages/ui/src/App.tsx:138` (`const project = useProject()`), usado solo
  en `App.tsx:330-335` (el título) y `App.tsx:339-341` (el efecto de la toma ofrecida).
- **Qué pasa:** `useProject()` cambia de referencia en cada `store.version`. `App` no
  tiene `memo` en ningún hijo (en todo `packages/ui/src` solo hay un `memo(` y está en
  el Prompter), así que cada comando —cada `pointermove` de una perilla, cada nota
  arrastrada, cada comando que llega de la sala o de Claude— vuelve a renderizar
  `TitleBar`, `MenuBar`, `Transport`, `StudioNavigation`, el `Browser` (1630 líneas,
  101 sonidos de fábrica más hasta 200 por carpeta de usuario, plantillas y packs),
  `Workspace` con sus 21 `InternalWindow` y lo que tengan dentro, y `ClaudePanel`.
  El `Browser` lo dice explícitamente en `browser/Browser.tsx:201-207`: se suscribe con
  `useSyncExternalStore(store.subscribe, fitBasis)` «para no redibujar en cada nota que
  se mueve». `App` le gana a esa intención porque lo repinta desde arriba.
- **Cómo se reproduce:** React DevTools → Profiler → «Highlight updates»; girar el
  swing del transporte o arrastrar una nota en la Playlist: se ilumina el Browser y
  todas las ventanas abiertas, no solo el editor tocado.
- **Severidad:** media (coste por comando en el gesto más frecuente de la app).
- **Propuesta:** en `App`, sustituir `useProject()` por un selector del título
  (`useSyncExternalStore(store.subscribe, () => store.project.meta.title)`); mover el
  `dropOfferIfInProject()` a una suscripción del propio `recording-recovery.ts`
  (`store.subscribe` mientras haya oferta). Como defensa, `memo()` en `Workspace`,
  `Browser`, `StudioNavigation` y `ClaudePanel`, que no reciben props.
- **Tamaño:** pequeño. **Archivos:** `App.tsx`, `state/recording-recovery.ts`,
  `shell/Workspace.tsx`, `browser/Browser.tsx`.

### H2 · El transporte entero se repinta ~22 veces por segundo, siempre, y recalcula el plan de la próxima toma en cada una

- **Dónde:** `shell/Transport.tsx:42-47` (se suscribe a `positionBeats`, `masterPeakL`,
  `masterRms`, `clipped`, `cpu`) y `shell/Transport.tsx:50` (`inputPeak`);
  `shell/RecordMenu.tsx:73-74` (`useProject()` + `positionBeats`) y
  `shell/RecordMenu.tsx:93` (`nextTakePlan()` en el cuerpo del render). El origen:
  `state/app.ts:179-194`, que escribe todo eso en `useUiStore` con cada frame de
  medidores (~46 ms).
- **Qué pasa:** `cpu` cambia en casi todos los frames, también con el transporte
  parado, así que `Transport` se repinta continuamente y arrastra a sus hijos sin
  `memo`: `RecordButton`, `KeySelector`, tres `NumberScrubber`, el `Knob` del swing y
  el `LevelMeter`. `RecordButton` llama en cada render a `nextTakePlan()`
  (`state/recorder.ts:1088`), que corre `planNextTake` sobre el proyecto y
  `armedInputRoutes(currentInputRoutes())`. Mientras suena, además, el plan cambia con
  `positionBeats`.
- **Cómo se reproduce:** Profiler de React con la app quieta (sin reproducir): el
  commit de `Transport` aparece ~22 veces por segundo.
- **Severidad:** media (coste constante en segundo plano mientras la app está abierta).
- **Propuesta:** partir el transporte en hojas que se suscriban a lo suyo
  (`PositionDisplay` con `bar:beat` ya calculado en el selector, `CpuDisplay` con
  `Math.round(cpu*100)` en el selector para que solo cambie al cambiar el número,
  `MasterMeter`, `MonitorButton` con `inputPeak`). En `RecordButton`, suscribirse al
  compás en vez de a `positionBeats` (`Math.floor(pos / barLen)`) y memoizar el plan
  por `[version, compás, playing, rutas, prefs]`.
- **Tamaño:** pequeño. **Archivos:** `shell/Transport.tsx`, `shell/RecordMenu.tsx`.

### H3 · Exportar MP3/FLAC/OGG/Opus codifica en el hilo de la UI; el Opus además duplica la mezcla en `Float64Array`

- **Dónde:** `export/run-export.ts:571` (`encodeMp3`), `:589` (`encodeFlac`),
  `:609-610` (`encodeFlacStream` + `encodeOggFlac`), `:637-651`
  (`new Float64Array(frames * 2)` + `encodeOpusFile`). El render ya va en worker
  (`export/render-in-worker.ts`), los códecs no.
- **Qué pasa:** cada codificación es una llamada síncrona sobre la canción entera en el
  renderer. Durante ese tramo la UI no pinta (el texto «Codificando Opus…» sale, pero
  el botón Cancelar no responde: `throwIfCancelled()` solo se mira entre pasos) y los
  medidores se congelan. Para Opus se entrelaza en un `Float64Array`: una canción de
  3 min a 48 kHz son 8,64 M frames × 2 × 8 B ≈ **138 MB** extra, encima de la mezcla
  en `Float32Array`. La fuente de lamejs (156 KB de texto, `export/mp3.ts:8` con
  `?raw`) y los códecs viajan además en el chunk principal (ver H4).
- **Cómo se reproduce:** exportar un tema de 3–4 min con MP3 + Opus marcados e
  intentar mover una ventana o pulsar Cancelar mientras dice «Codificando…».
- **Severidad:** media.
- **Propuesta:** mover la codificación al `render-worker` que ya existe: el worker
  devuelve los `Uint8Array` codificados como transferibles (un mensaje por formato,
  para poder cancelar entre ellos). Entrelazar en `Float32Array` (o pasar los dos
  canales al encoder si lo admite). Sale de paso del chunk principal.
- **Tamaño:** grande (protocolo del worker + tests de `run-export`).
  **Archivos:** `export/run-export.ts`, `export/render-worker.ts`,
  `export/render-in-worker.ts`, `export/mp3.ts`.

### H4 · Un solo chunk de 4,28 MB: ni un `import()` perezoso en toda la UI

- **Dónde:** `apps/desktop/electron.vite.config.ts` (renderer sin `manualChunks`);
  `shell/Workspace.tsx:13-33` importa estáticamente los 21 paneles;
  `hooks/useShortcuts.ts:5`, `shell/MenuBar.tsx:8` y `palette/default-commands.ts:15`
  importan `repeatLastExport` de `export/` (arrastra `run-export` y todos los códecs).
- **Qué pasa:** `apps/desktop/out/renderer/assets/index-*.js` pesa **4 276 752 B** y
  `grep "import("` en `packages/ui/src` devuelve cero resultados. Todo se parsea y
  evalúa al arrancar aunque `InternalWindow` devuelva `null` con la ventana cerrada
  (`shell/InternalWindow.tsx:384`): Ajustes, Exportar, Sala, Composer, Graph, Stems,
  Prompter, Nova, Prisma, Live, LFO, Info del proyecto, etc.
- **Cómo se reproduce:** `ls -la apps/desktop/out/renderer/assets` tras `npm run build`.
- **Severidad:** media (arranque; no medido en tiempo, ver «No pude comprobar»).
- **Propuesta:** `React.lazy` + `<Suspense fallback={null}>` dentro de `InternalWindow`
  para los paneles que no abren en el layout de fábrica (empezar por `SettingsPanel`,
  `ExportPanel`, `CollabPanel`, `ComposerPanel`, `GraphEditor`, `StemsPanel`); que
  `repeatLastExport` haga `await import('./run-export')`. Medir antes/después con
  `performance.mark` en `main.tsx` y el primer `requestAnimationFrame` de `App`.
- **Tamaño:** grande (toca el montaje de las ventanas y hay que vigilar los tests que
  leen `Workspace.tsx`). **Archivos:** `shell/Workspace.tsx`, `shell/InternalWindow.tsx`,
  `export/index.ts`, `hooks/useShortcuts.ts`, `shell/MenuBar.tsx`,
  `palette/default-commands.ts`.

### H5 · Las dos tarjetas de recuperación se pintan una encima de la otra

- **Dónde:** `App.tsx:441-480` (autoguardado) y `App.tsx:481-513` (toma interrumpida):
  las dos son `.app-recovery popup`, con `position: fixed` en el mismo sitio
  (`shell/shell.css:708-720`; en acabado suave `theme/native.css:3584-3594`,
  `bottom: 64px`).
- **Qué pasa:** el código contempla que convivan (`showStartAfterDiscard(otherRecoveryPending)`,
  `App.tsx:505-506`), y es justo el caso típico: la app se cierra de golpe grabando →
  queda `pending.orbit` **y** el diario de la toma. La segunda tarjeta tapa a la
  primera exactamente; la de autoguardado no se ve hasta descartar la toma. Ninguna
  tiene `role` (`status`/`alert`), así que un lector de pantalla tampoco la anuncia.
- **Cómo se reproduce:** grabar voz, matar el proceso a mitad de toma después de un
  autosave (≥ 60 s de cambios), volver a abrir.
- **Severidad:** media.
- **Propuesta:** envolver las dos en un contenedor fijo con
  `display:flex; flex-direction:column; gap` y mover el `position: fixed` al
  contenedor; `role="alertdialog"` + `aria-label` en cada tarjeta.
- **Tamaño:** pequeño. **Archivos:** `App.tsx`, `shell/shell.css`, `theme/native.css`.

### H6 · El teclado del PC toca notas también cuando la tecla era un atajo de editor (S, M, B, C, D, R…)

- **Dónde:** `state/live-input.ts:548-555` (el `keydown` del piano del PC no mira
  `e.defaultPrevented` ni qué editor está en uso) frente a `KEY_TO_NOTE`
  (`state/live-input.ts:124-127`). Colisiones concretas: Playlist `S` dividir y `M`
  silenciar (`editors/playlist/Playlist.tsx:2404`, `:2416`, los dos con
  `preventDefault`); Piano Roll herramientas `B` y `C` (`editors/pianoroll/tools.ts:23`,
  `:32`); Automatización `D` y `R` (catálogo, `shell/shortcuts-catalog.ts:116-117`).
- **Qué pasa:** pulsar `S` para dividir clips en la Playlist suena un Do#4 en el canal
  activo; con la grabación MIDI armada y el transporte en marcha, esa nota **entra en
  el patrón**. Los editores ya hacen `preventDefault()` y, como sus efectos se
  registran antes que el de `App` (los efectos de los hijos corren primero), su
  listener va antes que el del piano: bastaría con mirarlo.
- **Cómo se reproduce:** Playlist con un clip seleccionado, pulsar `S`.
- **Severidad:** media (mete notas en una grabación sin pedirlo).
- **Propuesta:** en el `keydown` del piano, `if (e.defaultPrevented) return;`. Para el
  `keyup`, no mirar `defaultPrevented` (tiene que soltar siempre).
- **Tamaño:** pequeño. **Archivos:** `state/live-input.ts` (+ un test con eventos de
  mentira, sin DOM).

### H7 · Nota colgada si se pulsa Mayús entre el `keydown` y el `keyup` del piano del PC

- **Dónde:** `state/live-input.ts:550` y `:557`: la nota se identifica por
  `e.key.toLowerCase()`.
- **Qué pasa:** con `2`, `3`, `5`, `6`, `7` o `,` pulsadas, apretar Mayús cambia
  `e.key` del `keyup` (`"`, `·`, `%`, `&`, `/`, `;` en la distribución española); el
  `keyup` no encuentra la tecla en `KEY_TO_NOTE` y la nota sigue sonando hasta que la
  ventana pierde el foco (`releaseAll` en `blur`). Además, el mapa por `e.key` cambia
  de notas en teclados AZERTY/QWERTZ.
- **Cómo se reproduce:** mantener `2`, pulsar Mayús, soltar `2`.
- **Severidad:** baja.
- **Propuesta:** mapear por `e.code` (`Digit2`, `KeyZ`, `Comma`…) en lugar de `e.key`,
  en `keydown` y `keyup`; el id `pc:` también por `code`.
- **Tamaño:** pequeño. **Archivos:** `state/live-input.ts`.

### H8 · En una ventana desacoplada, Espacio con un botón o un desplegable enfocado hace las dos cosas

- **Dónde:** `shell/DetachedWindow.tsx:52-68` (`bridgeKeys`): reenvía a la ventana
  principal todo lo que no sea INPUT/TEXTAREA/contentEditable, con un clon de
  `KeyboardEvent` despachado sobre `window`. El clon no tiene destino propio, así que
  `shouldHandleTransportSpace` (`hooks/shortcut-space.ts:19-44`) recorre un `target`
  que es `window`, no ve ningún control y devuelve `true`.
- **Qué pasa:** en la principal, Espacio sobre un botón o un `<select>` lo activa a él
  y no toca el transporte (es la regla de `shortcut-space.ts`). En una desacoplada, el
  botón se activa **y** arranca/para la reproducción; un `<select>` del Mixer
  desacoplado se abre y la canción arranca. La misma brecha afecta a `SELECT` en
  `Alt+R`.
- **Cómo se reproduce:** desacoplar el Mixer, hacer clic en un botón (queda con el
  foco) y pulsar Espacio.
- **Severidad:** baja.
- **Propuesta:** en `bridgeKeys`, filtrar el Espacio con la misma
  `shouldHandleTransportSpace(e)` sobre el evento ORIGINAL (cuyo `target` sí es el
  control de la hija) y no reenviarlo si devuelve `false`; añadir `SELECT` a
  `isTyping`.
- **Tamaño:** pequeño. **Archivos:** `shell/DetachedWindow.tsx`.

### H9 · Volver a la app con Alt+Tab abre el menú Archivo

- **Dónde:** `shell/MenuBar.tsx:242-265`: `bare` se pone a `true` en el `keydown` de
  Alt y solo se limpia con otra tecla o un `pointerdown`.
- **Qué pasa:** al irse con Alt+Tab, el `keydown` de Alt llega a Orbit (`bare = true`)
  pero el Tab y el `keyup` se los queda el sistema. Al volver con Alt+Tab, el `keyup`
  de Alt sí llega a Orbit con `bare` todavía en `true` y abre el primer menú.
- **Cómo se reproduce:** Alt+Tab a otra app y Alt+Tab de vuelta (probable; no se
  comprobó en vivo, ver «No pude comprobar»).
- **Severidad:** baja.
- **Propuesta:** `window.addEventListener('blur', cancel)` en el mismo efecto (y su
  `removeEventListener`).
- **Tamaño:** pequeño. **Archivos:** `shell/MenuBar.tsx`.

### H10 · Los atajos globales y el piano del PC siguen vivos con un diálogo modal delante

- **Dónde:** `hooks/useShortcuts.ts:17-43` (solo se corta escribiendo y con
  `defaultPrevented`); `state/live-input.ts:541-549` (solo mira si se escribe).
- **Qué pasa:** con «¿Guardar los cambios?» (`ConfirmDialog`), «Acerca de», la guía o
  el diálogo de inicio abiertos —todos `<dialog>` modales con un botón enfocado—,
  `Ctrl+Z` deshace en el proyecto de detrás (cambiando lo que el diálogo va a guardar
  o descartar), `Ctrl+S` lanza otro guardado, `F5…F10` abren y cierran ventanas
  detrás, `L` cambia el modo y las letras suenan como notas. Los `Ctrl+Alt+flechas`
  ya se protegen, pero solo mirando `shortcutsOpen`/`aboutOpen`/paleta.
- **Cómo se reproduce:** con cambios sin guardar, `Ctrl+N`; con el diálogo delante,
  `Ctrl+Z`.
- **Severidad:** baja.
- **Propuesta:** una función pura `modalOpen(doc)` (`doc.querySelector('dialog[open]')`)
  y salir de los dos manejadores si hay uno, salvo `Ctrl+K` si se quiere mantener.
  Sustituye además la lista a mano de `useShortcuts.ts:80`.
- **Tamaño:** pequeño. **Archivos:** `hooks/useShortcuts.ts`, `state/live-input.ts`.

### H11 · Atajos que se disparan con modificadores de más, y uno mal documentado

- **Dónde:** `hooks/useShortcuts.ts:146` (`Ctrl+E` también con Shift/Alt), `:163`
  (`Ctrl+O` con cualquier otro modificador), `:168` (`Ctrl+Alt+S` guarda), `:202`
  (`L` también con Ctrl/Alt/Shift: `Ctrl+L` cambia el modo de reproducción).
  `shell/shortcuts-catalog.ts:92` dice «Q — Cuantizar», pero el código es `Ctrl+Q`
  (`editors/pianoroll/PianoRoll.tsx:1599`); la `Q` sola es una nota del piano del PC.
- **Severidad:** baja.
- **Propuesta:** exigir `!e.altKey` (y `!e.shiftKey` donde no se use) en esas cuatro
  ramas; corregir el catálogo a `Ctrl+Q`. Un test sobre el texto del catálogo frente
  al de `PianoRoll.tsx` (patrón de `drop-handlers-sync.test.ts`) evitaría que vuelvan
  a separarse.
- **Tamaño:** pequeño. **Archivos:** `hooks/useShortcuts.ts`, `shell/shortcuts-catalog.ts`.

### H12 · Cambiar de idioma con «No guardar» deja el autoguardado vivo: al recargar sale «Recuperar» y no se reabre el proyecto

- **Dónde:** `i18n/locale.ts:59-72` (`changeLocale`: «No guardar» → recarga sin
  limpiar `pending.orbit`) y `App.tsx:230-241` (con recuperación pendiente, la
  reapertura tras el cambio de idioma se descarta: `reopen && !recoveryPending`).
- **Qué pasa:** el usuario dijo explícitamente que descartaba los cambios, pero si el
  autoguardado llegó a escribir (≥ 60 s de cambios) la app recarga ofreciéndole ese
  mismo trabajo como «sin guardar de la sesión anterior», y el proyecto que tenía
  abierto no vuelve. El cierre de ventana sí lo resuelve (`autosaveExitGate.discard()`
  en el main); el cambio de idioma no tiene equivalente.
- **Cómo se reproduce:** abrir un proyecto, editar, esperar un minuto, Ajustes →
  Idioma → English → «No guardar».
- **Severidad:** baja (no pierde nada, confunde y obliga a reabrir a mano).
- **Propuesta:** que `changeLocale` reciba un `discardPending()` en sus deps y lo
  llame (y lo espere) cuando la respuesta fue «No guardar» antes de `reload()`;
  `runDiscardFlow` ya distingue `'discard'`.
- **Tamaño:** pequeño. **Archivos:** `i18n/locale.ts`, `settings/LanguageRow.tsx`,
  `state/autosave.ts` (exponer el limpiado), `shell/confirm-dialog.ts`.

### H13 · Al cambiar de proyecto se quedan la región de bucle y el cursor del anterior

- **Dónde:** `state/project-file.ts:92-105` (`newProject`) y `:159-168` (`applyOpened`);
  ningún `subscribeBeforeReplace` (lista completa en `state/app.ts:25`, `:27`, `:271`,
  `state/autosave.ts:256`, `browser/Browser.tsx:301`, …) toca `useUiStore.loopRegion`
  ni `positionBeats`.
- **Qué pasa:** la región marcada (compases 33–41, por ejemplo) sigue puesta en el
  proyecto nuevo: Exportar → «Selección» la ofrece (`export/ExportPanel.tsx:191`,
  `:302-305`), el plan de grabación la usa (`state/recorder.ts:1103`) y el cursor
  arranca en el compás donde estaba la canción anterior, quizá más allá del final.
- **Cómo se reproduce:** marcar una región en la Playlist, `Ctrl+N` o abrir otro
  proyecto, abrir Exportar.
- **Severidad:** baja.
- **Propuesta:** un `store.subscribeBeforeReplace` en `state/app.ts` que deje
  `loopRegion: null`, `positionBeats: 0` y `audioClipId: null` (y avise al motor si la
  región se le envía).
- **Tamaño:** pequeño. **Archivos:** `state/app.ts`.

### H14 · El Scope hace la FFT y el suavizado en cada fotograma de pantalla, no en cada frame de audio

- **Dónde:** `scope/ScopePanel.tsx:76-180` (`drawLoop` en cada `requestAnimationFrame`,
  `getComputedStyle` en `:93`, `spectrum.update(frame)` en `:160`);
  `scope/spectrum.ts:72` (el suavizado exponencial se aplica en cada llamada).
- **Qué pasa:** los frames del kernel llegan cada ~46 ms, pero el bucle llama a
  `update` con el MISMO frame 2–3 veces a 60 Hz y 5–6 a 144 Hz. Además de las FFT de
  sobra, el suavizado (`0.72`) se aplica varias veces por frame real, así que la
  caída del espectro depende de la frecuencia del monitor (a 144 Hz el espectro casi
  no tiene inercia). Con el transporte parado repinta igual a toda velocidad.
  Complementa el H1 del informe `00-verificacion-v3.22.md` (realojo del lienzo a
  125/150 %), que es el mismo bucle.
- **Severidad:** baja.
- **Propuesta:** guardar el último `frame` y salir del bucle (sin repintar) si no
  cambió; leer los colores con `useThemeVersion()` una vez por cambio de tema en vez
  de `getComputedStyle` por fotograma.
- **Tamaño:** pequeño. **Archivos:** `scope/ScopePanel.tsx`.

### H15 · Repintados de baja frecuencia que se pueden evitar

- `settings/MidiSection.tsx:97-101`: un `setInterval` de 150 ms repinta la sección
  entera de MIDI (619 líneas, con la calibración de latencia) solo para apagar el LED
  de actividad. → Extraer `<MidiActivityLed>` con su propio tic.
- `shell/StudioNavigation.tsx:82`: se suscribe al mapa `windows` completo, así que
  arrastrar cualquier ventana interna la repinta en cada `pointermove`. → Selector de
  los `open` (como `WorkspaceWelcome.tsx:12`, que ya lo hace con un `join(',')`).
- **Severidad:** baja. **Tamaño:** pequeño. **Archivos:** `settings/MidiSection.tsx`,
  `shell/StudioNavigation.tsx`.

### H16 · Textos sin `tr()` y botones sin nombre accesible

- `App.tsx:368-369`: `title` y `aria-label` del botón de cerrar el panel de Claude
  solo en español.
- `App.tsx:418-432`: el «×» del aviso de versión nueva solo tiene `title`; le falta
  `aria-label`. El aviso tampoco tiene `role="status"`.
- `claude/ClaudePanel.tsx:94-96`: el «✕» de «Petición pendiente» no tiene `title` ni
  `aria-label`. `claude/ClaudePanel.tsx:108-110`: `Enter` envía también durante una
  composición IME (falta `!e.nativeEvent.isComposing`).
- `export/ExportPanel.tsx:453`: «Sample rate» sin traducir en la interfaz española
  (el resto de etiquetas de la fila sí lo están).
- `state/project-file.ts:355`: el nombre de archivo de reserva es `'proyecto'` también
  en inglés.
- `palette/CommandPalette.tsx:149-160`: el buscador no es `role="combobox"` ni lleva
  `aria-activedescendant`, así que la selección con flechas no se anuncia.
- **Severidad:** baja. **Tamaño:** pequeño. **Archivos:** los citados.

### H17 · `--font-mono` no existe como token y la escala de z-index está repartida a mano

- `claude/claude.css:51` y `:104` usan `var(--font-mono, monospace)`, pero
  `--font-mono` no está declarado en ningún sitio: cae siempre al `monospace` genérico
  del sistema. `collab/collab.css:517` escribe su propia pila
  (`ui-monospace, 'Cascadia Mono', Consolas, monospace`). Son etiquetas cortas (nombre
  de la tool, token de invitación), así que la regla de tipografía no se rompe, pero
  es el mismo caso que la regla 4 describe para los colores: si el token puede faltar,
  lo que falta es el token.
- z-index: menús de la barra 1000 (`shell/shell.css:56`), avisos 1000/1001
  (`shell/shell.css:701`, `:719`, `App.tsx:405`, `collab/collab.css:390`), toasts 1002
  (`theme/overlays.css:19`), paleta 1200 (`palette/palette.css:12`, cuyo comentario
  dice «menús (1000)»), menú del Browser 3000/3001, `MenuPortal` 4000
  (`widgets/MenuPortal.tsx:29`), cable de enrutado 9000. En estilo clásico, la tarjeta
  de recuperación (1001, arriba) queda por encima de un desplegable de la barra de
  menús (1000).
- **Propuesta:** declarar `--font-mono` en `theme/tokens.css` y usarlo en los dos
  sitios; una escala `--z-menu`, `--z-banner`, `--z-toast`, `--z-palette`,
  `--z-portal` en `tokens.css`.
- **Severidad:** baja. **Tamaño:** pequeño. **Archivos:** `theme/tokens.css`,
  `claude/claude.css`, `collab/collab.css`, `shell/shell.css`, `palette/palette.css`,
  `browser/browser.css`, `theme/overlays.css`.

### H18 · Código muerto confirmado (búsqueda en `packages/`, `apps/` y `tools/`, tests incluidos)

- `state/recorder.ts:189` `cycleRecordMode` — sin uso.
- `shell/glossary.ts:70` `NOTE_NAMING` — sin uso.
- `icons/icons.tsx:290` `IconKnobRec` — sin uso.
- `state/editor-view-prefs.ts:267` `resetViewPrefsForTest` — ningún test la llama.
- `state/layouts.ts:251` `getReflowSource` — sin uso (la variable sí se usa dentro).
- Además, ~60 `export` de este alcance solo se usan dentro de su propio archivo
  (constantes `DEFAULT_*`, `TOAST_PRIORITY`, `scoreCommand`…). No es código muerto;
  quitar el `export` es opcional.
- **Severidad:** baja. **Tamaño:** pequeño. **Archivos:** los cinco citados.

---

## No es un bug

- **Blur en las ventanas internas.** Son `.popup`, pero `theme/tokens.css:340` y `:436`
  lo limitan con `.popup:not(.iw)`; el único `backdrop-filter` fuera de popups es el
  `::backdrop` del diálogo de nombre (`theme/native.css:3641`), que es un modal.
- **Diálogos: Esc y foco.** `AboutDialog`, `ShortcutsDialog`, `StartDialog`,
  `ConfirmDialog`, `NameDialog` y `StudioGuide` usan `<dialog>.showModal()`, cierran
  con `onCancel` y devuelven el foco al elemento previo; la paleta atrapa el Tab y
  devuelve el foco al desmontar.
- **Inicializadores dobles en StrictMode.** `initLiveInput`, `initPresence`,
  `initClaudeBridge`, `initPlugins`, `initAutosave`, `registerDefaultCommands` llevan
  guarda de una sola vez; `registerTuneFlow`/`registerMatchFlow` se dan de baja antes
  de volver a registrarse.
- **Autoguardado.** Cada 60 s, solo si `store.version` cambió, con la foto y su versión
  juntas y una cola de IO única (`state/autosave.ts:268-303`); `refreshDirty` compara
  antes de escribir. No hay serialización por comando.
- **`useThemeVersion`.** El `MutationObserver` se desconecta con el último suscriptor
  (`theme/useThemeVersion.ts:41-47`); solo `appearance.ts` y `ui-scale.ts` escriben en
  el `style` de `<html>`, y no en caliente.
- **Toasts y feed de Claude.** Temporizadores con `clearTimeout` por id
  (`state/toasts.ts:149-177`); el feed de Claude está acotado a 200 entradas
  (`state/claude.ts:59-64`).
- **Leer `settings` muchas veces al arrancar.** Hay ~15 `settings.get()` en el
  arranque, pero el main lo cachea (`apps/desktop/src/main/index.ts:121-130`); el coste
  es un clon estructurado por llamada, no una lectura de disco.
- **Ajustes.** Solo se monta la sección visible de Audio/MIDI, Grabación, Plugins, IA y
  Actualizaciones (`settings/SettingsPanel.tsx:710-733`).
- **Mutaciones fuera del bus.** En este alcance todo lo que cambia el proyecto pasa por
  `store.dispatch`/`replaceProject`; lo que va por `useUiStore.setState`
  (`positionBeats`, `loopRegion`, metrónomo) es estado de UI, no del proyecto.
- **Colores.** No se encontró ningún literal de color en `.tsx`/`.ts` del alcance; los
  estilos en línea de `App.tsx:401-431` usan `var(--text)`, `var(--accent)`,
  `var(--text-dim)`.

## No pude comprobar

- **Tiempo real de arranque y de parseo del chunk de 4,28 MB** (H4) y la duración de
  la codificación MP3/Opus en el hilo de la UI (H3): no se arrancó la app (la usa otro
  agente en el 9223). Las cifras de memoria del H3 salen de la aritmética, no de un
  perfil.
- **H9 (Alt+Tab abre el menú):** deducido del código; depende de que Chromium entregue
  el `keyup` de Alt al volver el foco, que es lo habitual en Windows pero no se
  observó.
- **Frecuencia exacta de los frames de medidores con el transporte parado** (H2): el
  comentario de `state/app.ts:179` dice ~20 fps; no se midió si el kernel los manda
  igual estando parado y sin entrada abierta.
- **Contraste por tema** de los textos atenuados (`--text-dim` sobre `--surface-2` en
  acrílico): necesita la app pintada.
- **Solapes con la ventana al mínimo (960×600):** la barra de herramientas hace
  `flex-wrap` (`shell/shell.css:5-14`) y la tarjeta de recuperación clásica calcula su
  `top` suponiendo una barra de 44 px (`shell/shell.css:711`); con la barra partida en
  dos filas podría caer encima de la navegación. Sin pantalla no se pudo ver.

---

## Tabla

| # | Hallazgo | Severidad | Tamaño | Archivos |
|---|----------|-----------|--------|----------|
| H1 | `App` repinta todo el shell en cada comando | media | pequeño | `App.tsx`, `state/recording-recovery.ts`, `shell/Workspace.tsx`, `browser/Browser.tsx` |
| H2 | Transporte repintado ~22/s y `nextTakePlan` en cada render | media | pequeño | `shell/Transport.tsx`, `shell/RecordMenu.tsx` |
| H3 | Códecs de export en el hilo de la UI; Opus con +138 MB | media | grande | `export/run-export.ts`, `export/render-worker.ts`, `export/render-in-worker.ts`, `export/mp3.ts` |
| H4 | Bundle único de 4,28 MB, cero `import()` | media | grande | `shell/Workspace.tsx`, `shell/InternalWindow.tsx`, `export/index.ts`, `hooks/useShortcuts.ts`, `shell/MenuBar.tsx`, `palette/default-commands.ts` |
| H5 | Tarjetas de recuperación superpuestas y sin `role` | media | pequeño | `App.tsx`, `shell/shell.css`, `theme/native.css` |
| H6 | El piano del PC suena con atajos de editor (S, M, B, C…) | media | pequeño | `state/live-input.ts` |
| H7 | Nota colgada con Mayús (mapa por `e.key`) | baja | pequeño | `state/live-input.ts` |
| H8 | Espacio en ventana desacoplada activa control y transporte | baja | pequeño | `shell/DetachedWindow.tsx` |
| H9 | Alt+Tab de vuelta abre el menú Archivo | baja | pequeño | `shell/MenuBar.tsx` |
| H10 | Atajos y piano activos con un `<dialog>` modal | baja | pequeño | `hooks/useShortcuts.ts`, `state/live-input.ts` |
| H11 | Atajos con modificadores de más; catálogo dice `Q` y es `Ctrl+Q` | baja | pequeño | `hooks/useShortcuts.ts`, `shell/shortcuts-catalog.ts` |
| H12 | Cambio de idioma con «No guardar» deja el autosave y no reabre | baja | pequeño | `i18n/locale.ts`, `settings/LanguageRow.tsx`, `state/autosave.ts`, `shell/confirm-dialog.ts` |
| H13 | `loopRegion` y cursor sobreviven al cambio de proyecto | baja | pequeño | `state/app.ts` |
| H14 | Scope: FFT y suavizado por fotograma de pantalla | baja | pequeño | `scope/ScopePanel.tsx` |
| H15 | LED MIDI y navegación repintan de más | baja | pequeño | `settings/MidiSection.tsx`, `shell/StudioNavigation.tsx` |
| H16 | Textos sin `tr()` y botones sin nombre accesible | baja | pequeño | `App.tsx`, `claude/ClaudePanel.tsx`, `export/ExportPanel.tsx`, `state/project-file.ts`, `palette/CommandPalette.tsx` |
| H17 | `--font-mono` sin declarar; z-index sin escala | baja | pequeño | `theme/tokens.css`, `claude/claude.css`, `collab/collab.css`, `shell/shell.css`, `palette/palette.css`, `browser/browser.css`, `theme/overlays.css` |
| H18 | Cinco exports muertos | baja | pequeño | `state/recorder.ts`, `shell/glossary.ts`, `icons/icons.tsx`, `state/editor-view-prefs.ts`, `state/layouts.ts` |
