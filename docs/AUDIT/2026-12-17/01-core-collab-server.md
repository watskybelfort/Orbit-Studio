# Auditoría 2026-12-17 · Lane 01 — core + colaboración + servidor

Alcance: `packages/core/**`, `packages/collab/**`, `apps/server/**`. Base: `d88a217` (v3.22.0).
Auditoría de solo lectura: no se tocó código del repo. Las sondas viven en `out/audit-01/`
(ignorado por git) y se corren con `npx tsx out/audit-01/<script>.ts`; la del servidor con
`npx vitest run out/audit-01/probe/server-caps.test.ts --root . --reporter=verbose --silent=false`
(levanta el servidor en un puerto efímero y una carpeta temporal, y lo cierra al terminar).

Proyecto sintético de las medidas: 64 canales, 64 patrones, 65 536 notas y 4 000 clips
(11,65 MB serializado).

---

## Hallazgos

### H1 · Un cliente que vuelve tras una compactación se queda sin los comandos que el snapshot absorbió (divergencia silenciosa)

- **Dónde:** `packages/collab/src/command-log.ts:474-486` (`process`, rama `retired && compacted`).
- **Qué pasa:** al detectar una compactación (`snapshotSeq` cambió), `process()` solo filtra `applied`
  y sigue. Da por hecho que el cliente ya había aplicado todo lo que el snapshot se tragó. Eso
  no se cumple si las entradas se insertaron y se borraron *antes* de que este cliente las
  viera. Es justo lo que pasa al reconectar: el sync step2 trae un único update con
  «snapshot nuevo + log recortado», y las entradas intermedias llegan ya borradas. El cliente
  nunca las aplica ni re-deriva. `CollabSession` reutiliza el mismo `Y.Doc` y el mismo binding
  al reconectar (`session.ts:769-785`, el binding solo se crea si `!this.binding`), así que esto
  pasa en el flujo real.
- **Cómo se reproduce:** `npx tsx out/audit-01/compact-reconnect.ts`. B se desconecta y A manda
  `setSwing 0.3` y seis `setTempo` (umbral 4, compacta). B vuelve con step2. Resultado:
  `A swing 0.3 | B swing 0` y `CONVERGE: false`. Si B llega a ser compactador, su snapshot
  reescribe la base sin el trabajo de A, y la pérdida se queda en la sala.
- **Severidad:** alta (pérdida de datos en colaboración, sin aviso).
- **Propuesta:** en la rama `retired && compacted`, contar cuántas claves de `applied` han
  desaparecido y compararlo con `snapshotSeq - lastSnapshotSeq`. Si el snapshot absorbió más de
  lo que este cliente había aplicado, `replay(entries)`, que ya re-deriva desde snapshot + log.
  Hace falta un test en `packages/collab/test/convergence.test.ts` con este mismo guion: offline,
  compactación y vuelta con `encodeStateAsUpdate(docA, stateVector(docB))`.
- **Tamaño:** pequeño. **Archivos:** `packages/collab/src/command-log.ts`, `packages/collab/test/convergence.test.ts`.

### H2 · Un colaborador moviendo una perilla borra todo tu historial de deshacer

- **Dónde:** `packages/core/src/store.ts:223-226` (tope global `MAX_HISTORY = 500`) +
  `packages/collab/src/command-log.ts:507` (los remotos se despachan sin `mergeKey`) +
  `LogEntry` (`command-log.ts:60-75`, no lleva `mergeKey`).
- **Qué pasa:** en el emisor, la ráfaga de una perilla se funde en una entrada (`mergeKey`). Pero
  cada tick sale al log como entrada propia, y en el receptor cada una entra en el historial como
  `remote:<user>` sin fundirse. El tope de 500 es común a todos los orígenes y `shift()` saca la
  más vieja sea de quien sea. Resultado: el arrastre de otro expulsa tus pasos de deshacer.
- **Cómo se reproduce:** `npx tsx out/audit-01/remote-evicts.ts`. B hace 10 cambios. A arrastra una
  perilla 10 s a 60 Hz (600 ticks, `mergeKey`). En A quedan 11 entradas; en B, 500 `remote:` y
  **0 locales**, y `Ctrl+Z que funcionan: 0`.
- **Severidad:** alta (UX: el undo por usuario de `docs/COLLAB.md` deja de funcionar en cuanto
  alguien toca una perilla).
- **Propuesta:** (a) llevar `mergeKey` en `LogEntry` y despachar el remoto con
  `mergeKey: remote:<user>:<mergeKey>`, para que el receptor funda igual que el emisor. (b)
  Además, al pasar del tope, expulsar primero la entrada más vieja de un origen `remote:*` antes
  que una `local`/`claude`. Basta con (a) para el caso medido; (b) cubre ráfagas sin `mergeKey`.
- **Tamaño:** pequeño. **Archivos:** `packages/collab/src/command-log.ts`, `packages/core/src/store.ts`, tests de ambos.

### H3 · Un tick de perilla es una entrada del log, y cada ~2 000 ticks se reenvía el proyecto entero (10,9 MB) a toda la sala

- **Dónde:** `packages/collab/src/command-log.ts:307-335` (`append` por cada emit) y `584-599`
  (`maybeCompact`); `packages/core/src/format.ts:49-50` (`JSON.stringify(project, null, 1)`).
- **Qué pasa:** la medida anterior dejó 610 entradas en el log tras un solo arrastre de 10 s.
  Con el umbral de 2 000, unos 33 s de perilla en total disparan una compactación. La compactación
  serializa el proyecto entero con sangría y lo mete en `meta`, así que el update que va a cada
  peer (y que el servidor valida y persiste) pesa lo que el proyecto.
- **Medida:** `out/audit-01/compact-size.ts`: update de compactación **10,86 MB** frente a 106 bytes
  de un comando normal. `bench-core.ts`: compactación de 49-95 ms en el host. La sangría de 1
  infla el JSON un **66 %** (11,65 MB frente a 7,00 MB compacto).
- **Severidad:** media (red y CPU en salas con proyectos grandes; con assets cerca del tope se
  suma al primer sync).
- **Propuesta:** (1) en el binding, coalescer los `append` de una ráfaga con el mismo `mergeKey`:
  como mucho uno cada ~50 ms más el último de la ráfaga. El estado final es el mismo porque los
  `set*` son idempotentes por valor. (2) Escribir el snapshot de `meta` con `JSON.stringify(project)`
  sin sangría (`parseProject` lo lee igual), y dejar la sangría solo para el `.orbit` en disco.
- **Tamaño:** pequeño (2) / pequeño-medio (1). **Archivos:** `packages/collab/src/command-log.ts`, `packages/core/src/format.ts` (una variante compacta o un parámetro).

### H4 · El servidor guarda y reparte chat y entradas del log de cualquier tamaño, y deja firmar el chat como otro

- **Dónde:** `apps/server/src/index.ts:573-590` (`pruneChat` solo mira la forma con
  `chatProblem`, `packages/collab/src/chat.ts:49-66`); `apps/server/src/room-roles.ts:162-200`
  (`checkEntry` no mira el tamaño); `apps/server/src/index.ts:195` (`maxPayload` de 192 MB, que
  ahora es el único tope de entrada).
- **Qué pasa:** `MAX_CHAT_TEXT` (4 000) y `MAX_CHAT_MESSAGES` (300) solo los respeta el cliente. El
  servidor acepta un mensaje de 8 MB, más de 300 mensajes y mensajes con `user`/`client` de otro
  (en el log eso ya se ata al socket, en el chat no). Un `setMeta` de un invitado con un título de
  8 MB también entra al log y se aplica en todos.
- **Cómo se reproduce:** la sonda de servidor. Salida: `log en el host: 1 entradas; tamaño JSON
  8388733` · `chat en el host: mensajes 1001 | el más largo 8388608 chars | firmados como prod:
  1000` · `.bin en disco: 16843293` bytes.
- **Severidad:** media (cualquier invitado llena memoria y disco y suplanta en el chat; con
  contraseña o invitación hace falta estar dentro).
- **Propuesta:** en `pruneChat`, retirar también los mensajes con `text.length > MAX_CHAT_TEXT`,
  `user`/`color` desmesurados o un `client` que pertenece a otro socket (la misma regla que
  `clavesQueNoEntran`), y recortar a `MAX_CHAT_MESSAGES` desde el servidor. En `checkEntry`,
  poner un tope de bytes por entrada (p. ej. 1 MB de `JSON.stringify(cmd)`; un `addNotes` legítimo
  enorme pesa muy por debajo) y de longitud en los campos de texto de `setMeta`.
- **Tamaño:** pequeño. **Archivos:** `apps/server/src/index.ts`, `apps/server/src/room-roles.ts`, `packages/collab/src/chat.ts` (exportar los topes si hace falta), tests en `apps/server/test/`.

### H5 · El guardado de la sala se aplaza sin límite mientras haya actividad, y cuando llega bloquea el proceso

- **Dónde:** `apps/server/src/index.ts:591-603` (debounce de 1,5 s que se reinicia con cada update)
  y `1097-1104` (`writeFileSync` del doc entero).
- **Qué pasa:** cada update cancela el temporizador. Una sesión con cambios constantes (perillas,
  chat, el log en marcha) no guarda hasta que hay 1,5 s de calma. Si el proceso cae a mitad, se
  pierde todo desde la última pausa, no «1,5 s como mucho» como dice el comentario. Y al guardar,
  `encodeStateAsUpdate` + `writeFileSync` (hasta los 64 MB de assets más el proyecto) se hacen en el
  hilo único, parando todas las salas.
- **Cómo se mide:** leyendo el código (el `clearTimeout` en cada update); no lo crasheé a propósito.
- **Severidad:** media-baja.
- **Propuesta:** añadir una espera máxima: guardar como tarde a los N s (p. ej. 10) del primer
  update pendiente aunque siga llegando tráfico. Pasar la escritura a `fs.promises.writeFile` + `rename`,
  sin solapar dos escrituras de la misma sala.
- **Tamaño:** pequeño. **Archivos:** `apps/server/src/index.ts`.

### H6 · El servidor re-parsea y valida el proyecto entero en cada compactación, en el hilo principal

- **Dónde:** `apps/server/src/index.ts:180-188` (`isProjectSnapshot` → `parseProject`), llamado desde
  `enforceMeta` (`index.ts:1528`).
- **Medida:** `parseProject` del proyecto sintético cuesta **165 ms** (`JSON.parse` solo, 40 ms). El
  resto es validación y adopción de pools. Mientras dura, ninguna sala del servidor avanza.
- **Severidad:** baja (una vez por compactación; empeora con H3).
- **Propuesta:** primero reducir las compactaciones (H3). Si sigue pesando, una validación del
  snapshot que no adopte pools (solo `findProjectProblems` sobre el JSON) o moverla a un
  `worker_thread`.
- **Tamaño:** pequeño (H3 primero) / grande (worker). **Archivos:** `apps/server/src/index.ts`, `packages/core/src/format.ts`.

### H7 · Con el historial lleno y ramas archivadas, cada `dispatch` cuesta 86 veces más

- **Dónde:** `packages/core/src/store.ts:223-226` → `forgetEntry` (`639-642`) →
  `pruneUnreachableBranches` (`645-649`) → `branchChain(..., this.inTrunk)`, con `inTrunk`
  (`514-516`) recorriendo los dos stacks con `.some()`.
- **Qué pasa:** con 500 entradas, cada `dispatch` que no se funde expulsa una y poda todas las ramas.
  La poda es O(ramas × cadena × (undo+redo)).
- **Medida:** `bench-core.ts`: **1,29 ms** por `dispatch` con 500 entradas y 200 ramas, frente a 0,015 ms
  sin ramas.
- **Severidad:** baja (se nota en ráfagas sin `mergeKey`, como pegar o el teclado MIDI).
- **Propuesta:** en `pruneUnreachableBranches`, armar una vez un `Set` con los ids del tronco y
  pasarle a `branchChain` un `inTrunk` que mire ese `Set`. En `forgetEntry`, podar solo si alguna rama
  colgaba de la entrada caída (si `filter` no quitó nada, no hay nada nuevo inalcanzable).
- **Tamaño:** pequeño. **Archivos:** `packages/core/src/store.ts`.

### H8 · Un lote se valida entero dos veces (y N veces si está anidado)

- **Dónde:** `packages/core/src/commands.ts:676-688` (`commandProblem` + `assertNoReservedIds` al
  entrar) y `1912-1918` (el `batch` llama a `applyCommand` por cada hijo, que lo vuelve a validar;
  `commandProblem` ya bajó en cascada por los hijos).
- **Medida:** `bench-validate.ts`: `commandProblem` de un lote de 64×256 parches tarda 4,45 ms, y cada
  hijo se re-valida otra vez (64 × 0,09 ms). Son unos 10 de los 37 ms de ese lote
  (`bench-core.ts`). En un lote anidado a profundidad d, cada hoja se valida d+1 veces.
- **Severidad:** baja.
- **Propuesta:** separar el despacho en una función interna que no valida (`applyValidated`) y que el
  `batch` y el rollback llamen a esa. La validación queda solo en la puerta pública `applyCommand`.
- **Tamaño:** pequeño. **Archivos:** `packages/core/src/commands.ts`.

### H9 · Un listener roto en `replaceProject` o `dropBranch` corta la sustitución a medias

- **Dónde:** `packages/core/src/store.ts:675` y `509` (bucles sin `try`), aunque el comentario de
  `emit` (`store.ts:164-168`) dice que sigue «el mismo criterio que `replaceProject`», y
  `replaceProject` solo aísla los `beforeReplaceListeners`.
- **Qué pasa:** si un listener de la UI lanza durante `replaceProject`, los listeners siguientes no se
  enteran y la excepción sube a `CommandLogBinding.join/replay` (`command-log.ts:293`, `551`), que
  ya no llama a `notifyProjectReplaced`. El kernel se queda sin rehidratar los samples.
- **Cómo se mide:** leyendo el código; no hay test que lo cubra.
- **Severidad:** baja.
- **Propuesta:** el mismo `try/catch` + `console.warn` que tiene `emit`, en los dos bucles.
- **Tamaño:** pequeño. **Archivos:** `packages/core/src/store.ts`.

### H10 · Los motivos de rechazo del servidor llegan siempre en español

- **Dónde:** `apps/server/src/index.ts:1170, 1195, 1234, 1262, 1278, 1329` y
  `apps/server/src/room-roles.ts:165` (más los `reason` de `checkEntry`). La sesión los envuelve con
  `tr()` (`packages/collab/src/session.ts:401-405`), pero el texto de dentro ya llega en español
  (el servidor corre en Node, donde `tr` siempre devuelve `es`).
- **Qué pasa:** un usuario con la interfaz en inglés ve «Solo el productor puede compactar el log. (delete
  did not reach the room)». En la misma línea, `parseProject` en inglés pierde el detalle del campo
  (`format.ts:113-121`: «has an invalid value» en vez del `expected`), y los `throw` de
  `commands.ts` (22 sin `tr`) y `entity-id.ts:52,131` solo están en español.
- **Severidad:** baja.
- **Propuesta:** que el servidor mande un `code` estable (`'compact-only-producer'`, `'password-only-producer'`…)
  además del `reason`, y que el cliente traduzca por código con el `reason` como respaldo. En
  `ParseProblem`, añadir un `expectedEn`.
- **Tamaño:** pequeño. **Archivos:** `apps/server/src/index.ts`, `apps/server/src/room-roles.ts`, `packages/collab/src/control.ts`, `packages/collab/src/session.ts`, `packages/core/src/model/project-validate.ts`, `packages/core/src/format.ts`.

### H11 · Código muerto

- `packages/core/src/model/entity-id.ts:63` `ownOf`: exportada, sin ningún uso en el repo (ni tests).
- `packages/collab/src/roles.ts:210` `canEdit`: exportada desde `collab/index.ts`, sin consumidor ni test.
- `packages/core/src/index.ts:2` `CORE_VERSION = '0.1.0'` y `packages/collab/src/index.ts:5`
  `COLLAB_VERSION = '0.1.0'`: sin uso y con un valor que no es el de la app (3.22.0).
- **Cómo se comprobó:** `grep -rlw` en `packages/`, `apps/` y `tools/` (`.ts`/`.tsx`): solo aparecen en su
  propia definición o en el `index.ts` que las re-exporta.
- **Severidad:** baja. **Propuesta:** borrarlas. **Tamaño:** pequeño. **Archivos:** los cuatro citados.

### H12 · `process()` copia el conjunto de aplicadas en cada update remoto

- **Dónde:** `packages/collab/src/command-log.ts:437-460` (`new Set(this.applied)` y `log.toArray()` por
  update) y, en el servidor, `index.ts:1458` (`clavesQueNoEntran` recorre el log entero) más
  `this.logShadow = log.toArray()` por inserción.
- **Medida:** `bench-core.ts`: 0,35 ms por comando con el log en 0-200 y 1,24 ms con el log en 1 900-2 000
  (emisor + receptor). Es lineal en el tamaño del log; el umbral de compactación lo acota.
- **Severidad:** baja (mejora sola con H3).
- **Propuesta:** en el caso normal (sin `outOfOrder` ni retiradas, que se detectan con `event.changes`),
  recorrer solo el delta del `YArrayEvent` en vez de rehacer el `Set`.
- **Tamaño:** pequeño-medio. **Archivos:** `packages/collab/src/command-log.ts`, `apps/server/src/index.ts`.

---

## No es un bug

- **El proyecto guarda por referencia el objeto del comando** (`addChannel` mete `cmd.channel` tal cual y
  el historial guarda el mismo objeto). Undo y redo siguen siendo correctos porque el inverso se
  calcula en el momento. Hacia la sala, `append` hace `structuredClone` (`command-log.ts:321`), así
  que lo que entra en Yjs se congela.
- **`maxPayload` de 192 MB.** Parece excesivo para lo que manda un cliente, pero el creador de una sala
  con assets envía su sync step2 entero (hasta 64 MB de samples más el proyecto). El problema real es
  la falta de topes por entrada y por mensaje de chat (H4), no este número.
- **Coste O(log) del servidor por inserción.** Es real (H12), pero la compactación lo acota a ~2 000
  entradas, porque siempre hay un productor en la sala que compacta (`session.ts:856-877`,
  `room-roles.ts:75-88`).
- **Las entradas denegadas por el host cuentan como aplicadas** (`command-log.ts:492`). Es a propósito:
  si no, `maybeCompact` no compactaría nunca con una entrada rechazada en el log.
- **`unreachableIds` serializa todo el historial** (7,35 ms con 500 entradas y 50 ids). Lo llama el GC de
  samples de vez en cuando, no un camino caliente.
- **Validación de `parseProject`** (165 ms frente a 40 ms de `JSON.parse`): al abrir un archivo es un
  precio aceptable por las garantías que da. Solo molesta en el servidor (H6).

## No pude comprobar

- **Dos productores compactando a la vez.** Si dos clientes se creen compactadores (vistas de presencia
  distintas durante una partición), cada uno borra su prefijo del log y escribe su snapshot. El `Y.Map`
  se queda con uno solo (gana el clientID más alto) y el borrado del log es la unión. Si gana el que
  absorbió menos, se pierden entradas. Lo deduzco de la semántica de Yjs, pero no armé la partición
  con presencia real. Si se arregla H1 con el conteo de `snapshotSeq`, ese mismo conteo serviría para
  detectarlo (el snapshot no cubre lo borrado).
- **El crash del servidor a mitad de una sesión con actividad continua** (H5): solo por lectura.
- **El listener roto en `replaceProject`** (H9): solo por lectura.
- **La frecuencia real de ticks de la UI** en un arrastre (supuse 60 Hz); H2 y H3 escalan con ella.

## Tabla resumen

| # | Hallazgo | Severidad | Tamaño | Archivos |
|---|---|---|---|---|
| H1 | Reconexión tras compactación: divergencia silenciosa | alta | pequeño | `collab/src/command-log.ts`, `collab/test/convergence.test.ts` |
| H2 | La perilla de un colaborador borra tu undo | alta | pequeño | `collab/src/command-log.ts`, `core/src/store.ts` |
| H3 | Log por tick + snapshot con sangría: 10,9 MB por compactación | media | pequeño | `collab/src/command-log.ts`, `core/src/format.ts` |
| H4 | Chat/log sin tope de tamaño y chat suplantable en el servidor | media | pequeño | `server/src/index.ts`, `server/src/room-roles.ts`, `collab/src/chat.ts` |
| H5 | Guardado aplazado sin límite y escritura síncrona | media-baja | pequeño | `server/src/index.ts` |
| H6 | `parseProject` completo del snapshot en el hilo del servidor | baja | pequeño/grande | `server/src/index.ts`, `core/src/format.ts` |
| H7 | Poda de ramas en cada `dispatch` con historial lleno | baja | pequeño | `core/src/store.ts` |
| H8 | Doble validación de lotes | baja | pequeño | `core/src/commands.ts` |
| H9 | Listeners sin aislar en `replaceProject`/`dropBranch` | baja | pequeño | `core/src/store.ts` |
| H10 | Motivos del servidor y errores de core sin traducir | baja | pequeño | `server/src/*`, `collab/src/control.ts`, `collab/src/session.ts`, `core/src/format.ts`, `core/src/model/project-validate.ts` |
| H11 | Código muerto (`ownOf`, `canEdit`, `*_VERSION`) | baja | pequeño | `core/src/model/entity-id.ts`, `collab/src/roles.ts`, `core/src/index.ts`, `collab/src/index.ts` |
| H12 | `process()`/servidor O(log) por update | baja | pequeño-medio | `collab/src/command-log.ts`, `server/src/index.ts` |
