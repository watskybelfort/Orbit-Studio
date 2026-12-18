# Auditoría 2026-12-17 · Lane 05 — Escritorio, arranque y build

Alcance: `apps/desktop/**`, configuración de build (`electron.vite.config.ts`,
`electron-builder.yml`), `package.json` raíz y de paquetes, `tools/**`. Solo
lectura: no se editó código ni se hizo build. Se midió sobre `apps/desktop/out`
(build del 17-dic 19:36) y `apps/desktop/dist` (instalador 3.22.0 y
`win-unpacked`).

Cómo se midió (reproducible):

- Tamaños: `ls -la`/`du -sh` sobre `out/` y `dist/`; gzip con `gzip -c | wc -c`.
- Parseo V8: `new vm.SourceTextModule(src)` en Node 5 veces, mediana
  (`node --experimental-vm-modules`). Es una cota del coste de compilar el
  módulo, no el arranque completo.
- Minificado de prueba: `npx esbuild <bundle> --minify --format=esm` a una
  carpeta temporal fuera del repo.
- Comportamiento de Electron 43.7.7: dos scripts de prueba mínimos (fuera del
  repo, sin puerto CDP, no es la app) con una `BrowserWindow`
  `titleBarStyle: 'hidden'` igual que la principal.
- Importaciones de DLL: lectura de la tabla de imports PE de `onnxruntime.dll`.
- Fusibles: `@electron/fuses getCurrentFuseWire` sobre `Orbit Studio.exe`.
- Firma: `Get-AuthenticodeSignature`.
- Tests acotados: `npx vitest run tools/qa/packaged-electron.test.ts
  tools/docs-commands.test.ts tools/qa/package-smoke.test.ts apps/desktop/test`
  → 19 archivos, 198 tests, todos en verde (9,2 s).

## Hallazgos

### H1 · El menú por defecto de Electron sigue vivo: Ctrl+R recarga y Ctrl+Shift+I abre DevTools en la app instalada

- **Dónde:** `apps/desktop/src/main/index.ts:2151-2161` (`whenReady` nunca llama a
  `Menu.setApplicationMenu`); `index.ts:647` (`autoHideMenuBar: true` en las hijas).
- **Qué pasa:** sin menú propio, Electron instala el suyo en inglés, con
  `reload=Ctrl+R`, `forcereload=Ctrl+Shift+R`, `toggledevtools=Ctrl+Shift+I`,
  zoom `Ctrl+Plus/-/0`, `Ctrl+M` y `Ctrl+W`. La barra no se ve
  (`titleBarStyle: 'hidden'`), pero los atajos funcionan. El renderer no
  intercepta Ctrl+R (solo Alt+R para grabar, `packages/ui/src/hooks/shortcut-space.ts:79-80`).
  Recargar a mitad de sesión corta la reproducción o la grabación y tira todo lo
  que haya desde el último autosave (hasta 60 s, `state/autosave.ts`: ciclo de un
  minuto), sin pasar por la guardia de cierre de `index.ts:735`. En las
  ventanas desacopladas (frame nativo y `autoHideMenuBar`) pulsar Alt saca la
  barra «File Edit View Window Help» en inglés, y en un DAW Alt se usa mucho.
- **Cómo se mide:** script de prueba con Electron 43.7.7 y la misma ventana:
  `Menu.getApplicationMenu()` lista `View: reload=CmdOrCtrl+R,
  toggledevtools=Ctrl+Shift+I…`; `sendInputEvent` con Ctrl+R → 1
  `did-start-loading`; con Ctrl+Shift+I → 1 `devtools-opened`;
  `isMenuBarVisible()` = false.
- **Severidad:** alta (pérdida de trabajo con una tecla corriente).
- **Propuesta:** `Menu.setApplicationMenu(null)` antes de crear ventanas (o un
  menú mínimo propio sin recargar ni DevTools fuera de `!app.isPackaged`), y
  `child.setMenu(null)` en `adoptDetachedWindow`. Si se quieren conservar
  copiar/pegar en campos de texto, el menú propio lleva solo los roles de Edit.
  Test de lectura de código fuente al estilo de `drop-handlers-sync.test.ts`.
- **Tamaño:** pequeño.
- **Archivos:** `apps/desktop/src/main/index.ts`, un test nuevo en `apps/desktop/test/`.

### H2 · Si el renderer se cae o se cuelga, la ventana queda vacía y sin botones para cerrarla

- **Dónde:** `index.ts:730-733` y `index.ts:819-821` (`render-process-gone` solo
  baja flags y avisa al despachador de Claude); `index.ts:607`
  (`titleBarStyle: 'hidden'` sin `titleBarOverlay`); no hay manejador de
  `unresponsive` ni de `app.on('child-process-gone')`.
- **Qué pasa:** los botones de minimizar, maximizar y cerrar los pinta el DOM
  (`packages/ui/src/shell/TitleBar.tsx`). Con el renderer muerto no hay DOM: el
  usuario ve un rectángulo del color de fondo, sin barra de título y sin
  botones, y solo puede salir con Alt+F4 o desde la barra de tareas. No hay ni
  recarga ni aviso. La recuperación de `pending.orbit` existe, pero solo se
  ofrece al volver a abrir la app.
- **Cómo se mide:** lectura del código (no se puede tumbar el renderer de la app
  en marcha sin interferir con el agente que la usa). Se reproduce con
  `win.webContents.forcefullyCrashRenderer()` desde un proceso de QA.
- **Severidad:** media-alta.
- **Propuesta:** en `render-process-gone` con `reason !== 'clean-exit'`, una
  caja **asíncrona** (`dialog.showMessageBox`) «Orbit Studio se ha cerrado
  inesperadamente: Recargar / Cerrar»; «Recargar» hace `win.reload()`, y al
  arrancar el renderer ofrece la recuperación como ya hace. En `unresponsive`,
  la misma caja con «Esperar / Recargar». Contar reinicios para no entrar en un
  bucle (p. ej., 3 en 60 s → solo «Cerrar»).
- **Tamaño:** pequeño.
- **Archivos:** `apps/desktop/src/main/index.ts` (la regla del bucle, en un módulo
  puro con test, como `discard-on-exit.ts`).

### H3 · Diálogos síncronos en el main congelan el servidor de colaboración y el puente de Claude

- **Dónde:** `index.ts:746` (aviso de cambios sin guardar,
  `dialog.showMessageBoxSync`) e `index.ts:1318-1320` (confirmación de abrir a la
  red). El servidor de colaboración corre DENTRO del main (`index.ts:1332`) y el
  host del puente también (`index.ts:917-930`).
- **Qué pasa:** mientras el diálogo sigue abierto, el bucle de eventos del main
  está parado. Los compañeros de la sala dejan de recibir actualizaciones (y
  pueden caer por timeout si el usuario tarda), y las tool calls de Claude se
  quedan esperando. El caso típico: el anfitrión pulsa la X, ve «¿Guardar?» y
  se va a por un café.
- **Cómo se mide:** lectura de código; `showMessageBoxSync` está documentado
  como bloqueante del proceso. Se puede comprobar con un cliente WS conectado a
  la sala y midiendo el hueco entre mensajes mientras el aviso está abierto.
- **Severidad:** media.
- **Propuesta:** `dialog.showMessageBox` (asíncrono). En `close`: `e.preventDefault()`,
  marcar `closeRequestInFlight`, esperar la respuesta y luego `win.close()` o
  enviar `app:save-and-close`. El patrón de flag ya existe. En
  `server:start` el handler ya es `async`: basta con hacer `await`.
- **Tamaño:** pequeño.
- **Archivos:** `apps/desktop/src/main/index.ts`.

### H4 · El renderer y los workers se empaquetan sin minificar

- **Dónde:** `apps/desktop/electron.vite.config.ts:51-59` (sin `build.minify`);
  electron-vite 5 pone `minify: false` por defecto también en el renderer
  (`node_modules/electron-vite/dist/chunks/lib-*.js`, `defaultConfig.build.minify: false`).
- **Qué pasa:** `out/renderer/assets/index-*.js` mide 4,28 MB (127 922 líneas
  legibles) y entra en el asar tal cual; lo mismo pasa con los 8 workers
  (2,4 MB más) y con `out/main/index.js` (777 KB).
- **Cómo se mide:**

  | bundle | ahora | minificado (esbuild) | parseo ahora | parseo minificado |
  |---|---|---|---|---|
  | renderer `index-*.js` | 4 276 752 B (gz 1 016 966) | 2 203 008 B (gz 702 999) | 181 ms | 112 ms |
  | main `index.js` | 776 802 B | 362 906 B (gz 107 608) | 48,5 ms | 31,8 ms |

  Son −48 % de tamaño y −38 % de parseo en el renderer, y unos 70 ms de cada
  arranque.
- **Severidad:** media.
- **Propuesta:** `renderer.build.minify: 'esbuild'` (y lo mismo en main), con
  `esbuild: { keepNames: true }` para no romper mensajes de error que usan
  nombres de función. Antes de aceptar: exportar el mismo proyecto con el
  bundle viejo y con el nuevo y comparar los WAV bit a bit. El golden corre
  sobre el fuente y no sobre el bundle, así que no cubre este cambio.
- **Tamaño:** pequeño (configuración y una verificación de render).
- **Archivos:** `apps/desktop/electron.vite.config.ts`.

### H5 · Cero code-splitting: todo el renderer en un solo chunk de 4,28 MB

- **Dónde:** `apps/desktop/src/renderer/main.tsx:2` importa `App` de `@orbit/ui`
  de forma estática; no hay ningún `React.lazy` ni `import()` dinámico en
  `packages/ui/src` (grep: 0 resultados).
- **Qué pasa:** cada arranque parsea paneles que casi nunca se abren:
  `lamejs` (156 KB embebidos como `?raw`, solo para exportar MP3,
  `packages/ui/src/export/mp3.ts:8`), los ajustes, la galería de plugins, el
  panel de Claude, la colaboración (Yjs) y la vista Live.
- **Cómo se mide:** `out/renderer/assets` tiene un solo `index-*.js` más los
  workers. `grep -c Mp3Encoder` = 3 en el chunk principal. Parseo de 181 ms
  (ver H4).
- **Severidad:** baja-media (se suma a H4; después de minificar, el margen restante es menor).
- **Propuesta:** `import()` dinámico de `export/mp3.ts` dentro de
  `run-export.ts`, y `React.lazy` para los paneles modales (Ajustes, galería,
  IA local, Claude). Medir el chunk inicial antes y después. Toca
  `packages/ui` (fuera de esta lane): la decisión, de quien lleve la UI.
- **Tamaño:** grande (si se hace en serio) / pequeño (solo lamejs).
- **Archivos:** `packages/ui/src/export/run-export.ts`, `packages/ui/src/App.tsx` y
  las raíces de los paneles.

### H6 · El main carga el servidor de colaboración (Yjs y ws) en cada arranque aunque nunca se use

- **Dónde:** `index.ts:59-70` (import estático de `@orbit/server`).
- **Qué pasa:** `out/main/index.js` lleva dentro `yjs`, `y-protocols`, `lib0` y
  `ws` (`WebSocketServer` aparece 6 veces) para un servidor que solo arranca
  si el usuario pulsa «Hospedar» en el panel.
- **Cómo se mide:** grep del bundle; parseo del main de 48,5 ms (H4).
- **Severidad:** baja.
- **Propuesta:** `const { startServer, … } = await import('@orbit/server')` dentro
  de `server:start`, y en el resto de usos de `sortAddresses`, `describeAddress`
  y `resolveHost`. Son funciones puras pequeñas: valen un import aparte o una
  subruta del paquete. Rollup sacará el servidor a un chunk propio.
- **Tamaño:** pequeño.
- **Archivos:** `apps/desktop/src/main/index.ts`, quizá `apps/server/src/index.ts`
  (exportar las utilidades de host desde una subruta).

### H7 · El instalador lleva 47 MB de locales de Chromium para una app en es/en

- **Dónde:** `apps/desktop/electron-builder.yml` (sin `electronLanguages`).
- **Cómo se mide:** `du -sh dist/win-unpacked/locales` = 47 MB, con 55 `.pak`.
- **Severidad:** baja.
- **Propuesta:** `electronLanguages: [es, es-419, en-US]`. Ahorra unos 45 MB
  instalados (y varios MB en el `.exe`, porque los `.pak` comprimen bien).
- **Tamaño:** pequeño.
- **Archivos:** `apps/desktop/electron-builder.yml`.

### H8 · 37,5 MB de DirectML que la IA local no usa (solo CPU)

- **Dónde:** `electron-builder.yml:20-25` (excluye otras plataformas, pero no los
  binarios de DirectML); `apps/desktop/src/main/ai/inference.ts:73` y `:223`
  (`device: 'cpu'`, `executionProviders: ['cpu']`).
- **Qué pasa:** `app.asar.unpacked/.../onnxruntime-node/bin/napi-v6/win32/x64/`
  trae `DirectML.dll` (18 MB), `dxcompiler.dll` (18 MB) y `dxil.dll` (1,5 MB).
- **Cómo se mide:** tabla de imports PE de `onnxruntime.dll`: `DirectML.dll` va en
  **DELAY** imports, así que solo se carga si se pide el EP de DML. `dxcompiler`
  y `dxil` no aparecen entre los imports.
- **Severidad:** baja.
- **Propuesta:** añadir `"!**/node_modules/onnxruntime-node/bin/napi-v*/win32/x64/{DirectML,dxcompiler,dxil}.dll"`
  a `files`. Verificación: transcribir y separar con el `.exe` empaquetado.
- **Tamaño:** pequeño.
- **Archivos:** `apps/desktop/electron-builder.yml`.

### H9 · `sharp` y libvips (20 MB) viajan solo porque transformers.js los importa

- **Dónde:** `electron-builder.yml` (`asarUnpack: **/node_modules/@img/**`);
  `@huggingface/transformers/dist/transformers.node.mjs:18840` tiene
  `import sharp from "sharp"` estático.
- **Qué pasa:** la app solo usa audio (Whisper y Demucs), pero el import estático
  obliga a llevar `@img/sharp-win32-x64` (20 MB). Excluirlo sin más rompería la
  carga de transformers.
- **Cómo se mide:** `du -sh app.asar.unpacked/node_modules/@img/*` = 20 MB.
- **Severidad:** baja.
- **Propuesta:** sustituir `sharp` por un stub vacío (`overrides` de npm apuntando
  a un paquete local de `tools/stubs/sharp`) o un alias en el bundle del
  worker. Verificación: los mismos dos trabajos de IA del H8.
- **Tamaño:** pequeño-medio (hay que probar la IA empaquetada).
- **Archivos:** `package.json` raíz, `apps/desktop/electron-builder.yml`, stub nuevo.

### H10 · onnxruntime necesita el runtime de VC++ 2015-2022 y la app no lo lleva

- **Dónde:** binarios de `onnxruntime-node` empaquetados; `electron-builder.yml`.
- **Qué pasa:** `onnxruntime.dll` importa `MSVCP140.dll`, `MSVCP140_1.dll`,
  `MSVCP140_ATOMIC_WAIT.dll`, `VCRUNTIME140.dll` y `VCRUNTIME140_1.dll`, y
  `onnxruntime_binding.node` importa `VCRUNTIME140*.dll`. Ninguno está en
  `win-unpacked` (búsqueda `find -iname "msvcp140*"` = 0), porque Electron no
  los trae. En un Windows sin el redistribuible, la IA local falla al cargar el
  worker con «The specified module could not be found» y un camino `\\?\…`.
  `ai-host.ts:66-69` lo propaga tal cual: el mensaje no le dice nada al usuario.
- **Cómo se mide:** tabla de imports PE (ver «Cómo se midió»).
- **Severidad:** media (función rota en equipos limpios, con un error opaco).
- **Propuesta:** copiar las 5 DLL del redistribuible junto a `onnxruntime.dll`
  (despliegue local a la app, que la licencia de VC++ permite) con
  `extraFiles`/`extraResources`, o bien traducir ese error en `ai-host.ts` a
  «Falta el runtime de Visual C++ (enlace)».
- **Tamaño:** pequeño.
- **Archivos:** `apps/desktop/electron-builder.yml`, `apps/desktop/src/main/ai/ai-host.ts`.

### H11 · Las ventanas corren con `sandbox: false` sin necesitarlo

- **Dónde:** `index.ts:609-612`; el preload sale como ESM (`out/preload/index.mjs`,
  porque el paquete es `"type": "module"`).
- **Qué pasa:** el preload solo usa `contextBridge` e `ipcRenderer`
  (`apps/desktop/src/preload/index.ts:1`, sin Node). `sandbox: false` está ahí
  porque un preload ESM no puede ir en sandbox. Las hijas desacopladas heredan
  la misma configuración (el comentario de `index.ts:479-483` ya lo señala como
  riesgo).
- **Cómo se mide:** lectura de config y del bundle del preload (7,6 KB, solo
  importa `electron`).
- **Severidad:** media (endurecimiento: un fallo del renderer tendría menos alcance).
- **Propuesta:** emitir el preload en CJS (`preload.build.rollupOptions.output:
  { format: 'cjs', entryFileNames: '[name].cjs' }`), apuntar
  `preload: …/index.cjs` y `sandbox: true`. `contextIsolation` ya va en su
  valor por defecto (true).
- **Tamaño:** pequeño.
- **Archivos:** `apps/desktop/electron.vite.config.ts`, `apps/desktop/src/main/index.ts`.

### H12 · Fusibles de Electron en su valor por defecto en el `.exe` publicado

- **Dónde:** `electron-builder.yml` (sin `electronFuses`).
- **Cómo se mide:** `getCurrentFuseWire('Orbit Studio.exe')`: `RunAsNode=1`,
  `EnableNodeOptionsEnvironmentVariable=1`, `EnableNodeCliInspectArguments=1`,
  `OnlyLoadAppFromAsar=0`, `EnableEmbeddedAsarIntegrityValidation=0`,
  `EnableCookieEncryption=0`.
- **Qué pasa:** con `ELECTRON_RUN_AS_NODE=1 "Orbit Studio.exe" x.js`, el
  ejecutable sirve como Node genérico, y `--inspect` abre un depurador en el
  main. `package-smoke.mjs` dice que el `.exe` «NUNCA abre el puerto CDP», pero
  solo es verdad para la variable `ORBIT_DEBUG_PORT`: las opciones de Node
  siguen vivas.
- **Severidad:** baja (exige ejecución local, pero es la configuración que
  recomienda la guía de seguridad de Electron).
- **Propuesta:** en `electron-builder.yml`: `electronFuses: { runAsNode: false,
  enableNodeOptionsEnvironmentVariable: false, enableNodeCliInspectArguments: false,
  onlyLoadAppFromAsar: true }` (validar la integridad del asar en un segundo
  paso: cambia el flujo de firma). Ampliar `package-smoke.mjs` para que lea los
  fusibles.
- **Tamaño:** pequeño.
- **Archivos:** `apps/desktop/electron-builder.yml`, `tools/qa/package-smoke.mjs`.

### H13 · `.orbit` no tiene asociación de archivo y la segunda instancia ignora sus argumentos

- **Dónde:** `electron-builder.yml` (sin `fileAssociations`); `index.ts:2143-2149`
  (`second-instance` solo enfoca); ningún uso de `process.argv` en el main.
- **Qué pasa:** hacer doble clic en un `.orbit` no hace nada útil: no hay
  asociación, y aunque la hubiera, ni el primer arranque ni la segunda
  instancia leen la ruta. Para un flujo de «abrir el beat de ayer» desde el
  Explorador es la ausencia de pulido más visible.
- **Cómo se mide:** grep de `fileAssociations|open-file|process.argv` = 0
  resultados en `apps/desktop`.
- **Severidad:** media (pulido de producto).
- **Propuesta:** `fileAssociations: [{ ext: orbit, name: Proyecto Orbit, icon: … }]`;
  en el main, extraer la ruta `.orbit` de `process.argv` y del `argv` de
  `second-instance` (función pura con test), meterla en `grantedWritePaths` y en
  los recientes, y mandarla al renderer por un canal `project:open-path` que
  pase por la misma guardia de «cambios sin guardar» que «Abrir».
- **Tamaño:** grande (main, preload, UI y test).
- **Archivos:** `apps/desktop/electron-builder.yml`, `apps/desktop/src/main/index.ts`,
  `apps/desktop/src/preload/index.ts`, `packages/ui/src/orbit-api.d.ts`, la
  acción de abrir de la UI.

### H14 · `file:write` y `project:save` pueden sobrescribir cualquier archivo de Documentos, Escritorio, Descargas, Música o Temp

- **Dónde:** `index.ts:939-956` (`isWriteAllowed`, raíces `downloads`, `music`,
  `documents`, `desktop`, `temp`); `index.ts:1394-1410` y `index.ts:1529-1536`.
- **Qué pasa:** fuera de las rutas elegidas en un diálogo, cualquier ruta dentro
  de esas cinco carpetas vale, con cualquier extensión y aunque el archivo ya
  exista (`writeFileAtomic` lo reemplaza). Un renderer comprometido (por
  ejemplo, un plugin que escapara de su worker) podría dejar un `.bat` o un
  `.lnk` en el Escritorio, o machacar `Documentos/loquesea.docx`.
- **Cómo se mide:** lectura de código; `apps/desktop/test/path-guard.test.ts`
  cubre los symlinks, pero no la extensión ni la sobrescritura.
- **Severidad:** media-baja (requiere un renderer comprometido).
- **Propuesta:** en las raíces genéricas, aceptar solo extensiones de export
  (`.wav .mp3 .flac .ogg .opus .mid .zip .orbit`) y, para `project:save`, solo
  `.orbit`. Las rutas concedidas por diálogo siguen sin restricción. Regla pura
  en `path-guard.ts` con su test.
- **Tamaño:** pequeño.
- **Archivos:** `apps/desktop/src/main/index.ts`, `apps/desktop/src/main/path-guard.ts`,
  `apps/desktop/test/path-guard.test.ts`.

### H15 · Sin registro persistente ni manejo de errores no capturados en el main

- **Dónde:** `index.ts` entero: no hay `process.on('uncaughtException' |
  'unhandledRejection')`, ni `crashReporter`, ni log a archivo. Los
  `console.warn` (p. ej. `index.ts:148`, `:975`, `:1260`) se pierden en la app
  empaquetada.
- **Qué pasa:** cuando un usuario reporta «se cerró» o «no guardó», no hay nada
  que pedirle. Una excepción no capturada en el main saca la caja nativa de
  Electron, en inglés y con el stack.
- **Severidad:** baja-media (diagnóstico).
- **Propuesta:** un logger mínimo en `userData/logs/main.log` (rotado y con tope
  de tamaño, sin rutas de usuario en los mensajes más de lo necesario) que
  recoja `console.warn` y `console.error`, `uncaughtException`,
  `unhandledRejection`, `render-process-gone` y `child-process-gone` con su
  `reason`. Un botón «Abrir carpeta de registros» en Ajustes → Acerca de.
- **Tamaño:** pequeño-medio.
- **Archivos:** `apps/desktop/src/main/` (módulo nuevo `log.ts` con test) e `index.ts`.

### H16 · `npm run ci:status` da un diagnóstico falso desde que las Actions están desactivadas

- **Dónde:** `tools/qa/ci-status.ts`; `CLAUDE.md` («Después de cada push,
  `npm run ci:status`»).
- **Cómo se mide:** `npm run ci:status` → «no pude consultar `gh run list`
  (¿"gh" instalado y autenticado?) … could not find any workflows named CI»,
  con código de salida 2. `gh api …/actions/workflows` → `CI
  disabled_manually`, `Release disabled_manually`. `gh` está instalado y
  autenticado: la pista que da el mensaje es falsa.
- **Severidad:** baja (herramienta de flujo que confunde).
- **Propuesta:** detectar «workflow disabled / not found» y decir «CI desactivada
  en GitHub: la verificación es local (`npm run typecheck && npm run test`)».
  O retirar el paso de `CLAUDE.md` si la decisión de trabajar sin Actions es
  definitiva.
- **Tamaño:** pequeño.
- **Archivos:** `tools/qa/ci-status.ts`, `CLAUDE.md`.

### H17 · `package-smoke.mjs` sin argumentos falla por los instaladores viejos de `dist/`

- **Dónde:** `tools/qa/package-smoke.mjs` (exige ruta explícita si hay más de un
  `.exe`); `apps/desktop/dist/`.
- **Cómo se mide:** en `dist/` hay 5 instaladores, de la 3.18.0 a la 3.22.0, de
  212 MB cada uno (1,06 GB). `node tools/qa/package-smoke.mjs` → los dos
  primeros OK y después «FALLO: hay varios instaladores…».
- **Severidad:** baja.
- **Propuesta:** que el script `dist` de `apps/desktop/package.json` limpie
  `dist/` antes de `electron-builder`, o que el smoke tome el instalador cuyo
  nombre coincida con la `version` de `apps/desktop/package.json`. Es
  determinista y no hay que elegir «el más nuevo».
- **Tamaño:** pequeño.
- **Archivos:** `apps/desktop/package.json` o `tools/qa/package-smoke.mjs`.

### H18 · Errores del main sin traducir que llegan a la UI

- **Dónde:** `index.ts:382` («Redirección sin destino»), `:842` y `:912` («Orbit
  Studio no tiene ninguna ventana abierta»), `:1396`, `:1401` y `:1405`
  (`file:write`: «Ruta no permitida…», que sale en el toast de un export
  fallido), `:1183` (nombre por defecto «Sin nombre»), `:1679` y `:1718`
  (`folder:scan` y `folder:read`), `ai/ai-host.ts:138`, `:159`, `:165`, `:173`
  («Modelo desconocido»…).
- **Qué pasa:** con la UI en inglés, estos mensajes salen en español. El resto
  del main ya usa `tr()`.
- **Severidad:** baja.
- **Propuesta:** pasarlos por `tr(es, en)` como sus vecinos.
- **Tamaño:** pequeño.
- **Archivos:** `apps/desktop/src/main/index.ts`, `apps/desktop/src/main/ai/ai-host.ts`.

### H19 · El instalador y el `.exe` no están firmados

- **Cómo se mide:** `Get-AuthenticodeSignature` → `NotSigned` en
  `Orbit-Studio-Setup-3.22.0.exe` y en `Orbit Studio.exe`.
- **Qué pasa:** SmartScreen avisa de «editor desconocido» en cada instalación o
  actualización, y algunos antivirus ponen en cuarentena binarios Electron sin
  firmar.
- **Severidad:** baja (pulido de distribución; cuesta dinero).
- **Propuesta:** certificado OV/EV o Azure Trusted Signing, configurado en
  `win.signtoolOptions`/`azureSignOptions`. Decisión del usuario.
- **Tamaño:** grande (proceso y coste, no código).
- **Archivos:** `apps/desktop/electron-builder.yml`.

### H20 · El socket de descubrimiento se abre en todas las interfaces en el primer arranque

- **Dónde:** `index.ts:1136-1139` (`startDiscovery` dentro de `registerIpc`, sin
  condición); `discovery.ts:108` y `:145` (`bind(47900)` en todas las
  interfaces y unión a multicast).
- **Qué pasa:** es una decisión de diseño («escuchar es siempre»), pero en
  Windows el primer `bind` de escucha de un ejecutable nuevo saca el diálogo
  del Firewall de Windows en el primer arranque, antes de que el usuario sepa
  qué es la colaboración. Si lo rechaza, las invitaciones no llegan y nada se
  lo explica.
- **Severidad:** baja (pulido de primera impresión).
- **Propuesta:** retrasar `startDiscovery` hasta que el usuario abra el panel de
  colaboración por primera vez (guardar `discoveryEnabled` en ajustes), o
  explicar el diálogo en el propio panel. Ver «No pude comprobar».
- **Tamaño:** pequeño.
- **Archivos:** `apps/desktop/src/main/index.ts`, `apps/desktop/src/main/discovery.ts`.

### H21 · Desajustes de documentación y configuración

- `docs/ARCHITECTURE.md:254-256` dice «BrowserWindow frameless» y «watcher de
  carpetas del usuario». La ventana es `titleBarStyle: 'hidden'` con frame (y
  lo explica `index.ts:604-607`), y no existe ningún watcher: el browser
  escanea bajo demanda (`folder:scan`).
- `package.json` raíz, `allowScripts`: fija `electron@43.4.0`, pero el lock
  instala 43.7.7 (y `electronVersion: 43.7.7` en el builder,
  `packaged-electron.test.ts` en verde). Si alguna herramienta lee esa lista
  por versión exacta, la de Electron ya no aplica.
- **Severidad:** baja. **Tamaño:** pequeño.
- **Archivos:** `docs/ARCHITECTURE.md`, `package.json`.

### H22 · `update-check` lee el cuerpo entero antes de comprobar el tope

- **Dónde:** `apps/desktop/src/main/update-check.ts:80-83`.
- **Qué pasa:** solo se mira `content-length` declarado; sin esa cabecera
  (chunked), `response.text()` acumula todo antes del `text.length > MAX_BYTES`.
  El host es fijo (api.github.com), así que el riesgo es mínimo.
- **Severidad:** muy baja.
- **Propuesta:** leer `response.body` por trozos con corte, como ya hace
  `requestPinned` (`index.ts:335-343`).
- **Tamaño:** pequeño.
- **Archivos:** `apps/desktop/src/main/update-check.ts`.

## No es un bug

- **La CSP sí se aplica a `file://`.** Me preocupaba que `onHeadersReceived`
  (`index.ts:225`) no saltara para `loadFile`, pero lo medí en Electron 43.7.7:
  el handler se dispara y la política se cumple (con `default-src 'none'`,
  `eval` queda bloqueado y una imagen `data:` falla). Queda así.
- **`connect-src 'self' ws: wss:`** permite WebSocket a cualquier host desde el
  renderer. Es deliberado (la URL de la sala es configurable), y el worker de
  vistas de plugins borra `WebSocket`, `fetch` e `importScripts` de su global
  (`packages/ui/src/plugins/plugin-view-worker.ts:77-84`), que es donde corre
  el código ajeno.
- **`disable-renderer-backgrounding`** (`index.ts:99`): está medido y
  justificado en el propio comentario (el puente de Claude y la grabación con
  la ventana minimizada).
- **`settings:set-sync` (`sendSync`)** solo se usa en `pagehide`
  (`packages/ui/src/App.tsx:310`). Es el uso legítimo de IPC síncrono.
- **Los ajustes se escriben en síncrono** (`writeFileAtomicSync`,
  `index.ts:142`), pero hay caché en memoria y los escritores del renderer son
  de baja frecuencia (21 llamadas, todas por acción del usuario). No hace falta
  pasarlo a asíncrono.
- **Sin autoUpdater:** es una decisión documentada (`update-check.ts`: solo
  avisa). No falta nada.
- **Instancia única** (`index.ts:2139`): bien hecha, con el porqué (token del
  puente, puertos).
- **`shell.openExternal`** solo recibe `http(s)://` (`index.ts:485`, `:491`,
  `:628`, `:665`) y las hijas que no son nuestras se deniegan (`index.ts:638`).
- **Guardas de ruta de lectura** (`folder:read`, `library:read`, `pack:read`,
  `recording:read`) con `realpath`, y la descarga de galería con anti-SSRF y IP
  fijada: correctas y con tests (19 archivos y 198 tests en verde).
- **`<html lang="es">`** fijo en `index.html`: `App.tsx:123` lo corrige en
  tiempo de ejecución.
- **Los 437 KB de CSS** no llevan fuentes embebidas (0 `url(data:)`), son CSS
  sin minificar. Comprime a 81 KB y entra en el H4 si se activa `minify`.

## No pude comprobar

- **Memoria y tiempo de arranque reales de la app:** no la arranqué (la usa
  otro agente en el 9223). Los números de parseo del H4 son una cota con
  `vm.SourceTextModule` en Node. Falta medir `ready-to-show` y la RSS con la
  app real antes y después.
- **Caché de código V8 para `file://`:** no verifiqué si Chromium cachea el
  bytecode de scripts servidos por `file://` entre arranques. Si no lo hace,
  los 112-181 ms de parseo del H4 se pagan en cada arranque.
- **El diálogo del firewall (H20):** se deduce del comportamiento de Windows al
  primer `bind` de escucha. No instalé el `.exe` en una cuenta limpia para
  verlo.
- **La IA sin VC++ (H10):** el dato de las importaciones es exacto, pero no
  probé en un Windows sin el redistribuible.
- **El H8 y el H9 sin romper la IA:** la tabla de imports dice que es seguro
  excluir DirectML. El stub de `sharp` hay que validarlo transcribiendo y
  separando con el `.exe` empaquetado.
- **Minificar sin cambiar el sonido (H4):** esbuild no reasocia aritmética
  flotante, pero el golden corre sobre el fuente. Hace falta un export A/B
  bit a bit con el bundle empaquetado.
- **El tope del diario de grabación:** `JOURNAL_MAX_FILE_BYTES` = 512 MiB por
  canal, unos 50 min a 44,1 kHz en float32. No comprobé qué hace la UI cuando
  `append` empieza a lanzar en una toma más larga: si avisa, o si deja de
  proteger en silencio.
- **`allowScripts` (H21):** no sé qué herramienta lee esa clave ni si filtra
  por versión exacta.

## Tabla final

| # | Hallazgo | Severidad | Tamaño | Archivos |
|---|---|---|---|---|
| H1 | Menú por defecto: Ctrl+R recarga, Ctrl+Shift+I DevTools, Alt saca el menú en inglés en las hijas | alta | pequeño | `apps/desktop/src/main/index.ts`, test nuevo |
| H2 | Renderer caído o colgado: ventana vacía sin botones ni recarga | media-alta | pequeño | `apps/desktop/src/main/index.ts` (+ módulo puro y test) |
| H3 | `showMessageBoxSync` congela el servidor de colaboración y el puente | media | pequeño | `apps/desktop/src/main/index.ts` |
| H4 | Renderer y main sin minificar (−48 % de tamaño, −70 ms de parseo) | media | pequeño | `apps/desktop/electron.vite.config.ts` |
| H5 | Sin code-splitting en el renderer (lamejs y paneles en el chunk inicial) | baja-media | grande (pequeño solo lamejs) | `packages/ui/src/export/run-export.ts`, `packages/ui/src/App.tsx` |
| H6 | `@orbit/server` (Yjs y ws) cargado en cada arranque | baja | pequeño | `apps/desktop/src/main/index.ts`, `apps/server/src/index.ts` |
| H7 | 47 MB de locales de Chromium | baja | pequeño | `apps/desktop/electron-builder.yml` |
| H8 | 37,5 MB de DirectML sin uso | baja | pequeño | `apps/desktop/electron-builder.yml` |
| H9 | 20 MB de sharp y libvips sin uso | baja | pequeño-medio | `package.json`, `apps/desktop/electron-builder.yml`, stub |
| H10 | onnxruntime exige VC++ y no se distribuye | media | pequeño | `apps/desktop/electron-builder.yml`, `apps/desktop/src/main/ai/ai-host.ts` |
| H11 | `sandbox: false` por tener el preload en ESM | media | pequeño | `apps/desktop/electron.vite.config.ts`, `apps/desktop/src/main/index.ts` |
| H12 | Fusibles de Electron por defecto (RunAsNode, inspect) | baja | pequeño | `apps/desktop/electron-builder.yml`, `tools/qa/package-smoke.mjs` |
| H13 | Sin asociación `.orbit` ni apertura por argv | media | grande | builder, main, preload, `orbit-api.d.ts`, UI |
| H14 | `file:write`/`project:save` sobrescriben cualquier archivo de las carpetas de usuario | media-baja | pequeño | `apps/desktop/src/main/index.ts`, `apps/desktop/src/main/path-guard.ts`, test |
| H15 | Sin log persistente ni manejo de errores no capturados | baja-media | pequeño-medio | `apps/desktop/src/main/` (log nuevo), `index.ts` |
| H16 | `ci:status` culpa a `gh` cuando las Actions están desactivadas | baja | pequeño | `tools/qa/ci-status.ts`, `CLAUDE.md` |
| H17 | `package-smoke` falla con varios instaladores en `dist/` (1,06 GB de viejos) | baja | pequeño | `apps/desktop/package.json` o `tools/qa/package-smoke.mjs` |
| H18 | Errores del main sin `tr()` | baja | pequeño | `apps/desktop/src/main/index.ts`, `apps/desktop/src/main/ai/ai-host.ts` |
| H19 | Instalador y `.exe` sin firmar | baja | grande | `apps/desktop/electron-builder.yml` |
| H20 | Descubrimiento UDP en el primer arranque (diálogo del firewall) | baja | pequeño | `apps/desktop/src/main/index.ts`, `apps/desktop/src/main/discovery.ts` |
| H21 | Desajustes de documentación y config (ARCHITECTURE, `allowScripts`) | baja | pequeño | `docs/ARCHITECTURE.md`, `package.json` |
| H22 | `update-check` lee el cuerpo entero antes del tope | muy baja | pequeño | `apps/desktop/src/main/update-check.ts` |
