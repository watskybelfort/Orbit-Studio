# Paso 0 — verificación de lo entregado en la v3.24.0 («voz fácil»)

Qué se hizo: contrastar lo que prometen `docs/PLAN.md` (primera sección), `docs/FEATURES.md` («10 sexies») y las
notas de la release contra el código que quedó, y repasar los 15 abiertos de la auditoría del 17-12-2026.

Cómo: lectura del código, guiones con el motor y el compositor de verdad, y una instancia de prueba de la app sin
ventana (`tools/qa/orbit-qa.mjs`), manejada con clics. No se tocó código. Los guiones y las capturas están en
`out/v4/verificacion/`, que no se versiona. Nada se juzgó de oído.

Cada hallazgo dice cómo se comprobó. Lo que no se pudo comprobar está en el §7.

## Resumen

La v3.24 entregó casi todo lo que promete. Lo que falla se concentra en cuatro sitios:

1. **El beat recién compuesto no se ve ni suena.** Desde el puente y desde el panel, igual: el Channel Rack y el Piano
   Roll abren en un «Patrón 1» vacío, y al dar Play suena silencio (V24-01).
2. **Hay perillas que no hacen nada.** En Prisma, el Cutoff está mudo en 95 de 133 presets, y 540 perillas en total
   (V24-02). Y ninguna perilla, curva o LFO de un instrumento llega a una nota que ya está sonando (V24-05).
3. **El compositor y el Autotune no leen lo que el tema dice.** La tonalidad puesta a mano se ignora si el proyecto
   está vacío (V24-03), y un boom bap recibe el Autotune de Reggaetón 20 de 20 veces (V24-06).
4. **La sala se arregló a medias.** «Mover perillas a la vez ya no borra tu historial» es cierto para los faders y los
   inserts. No lo es para Prisma, Nova, los envíos ni los efectos de entrada (V24-12 y V24-13).

De los 15 abiertos: **1 cerrado**, **4 a medias** y **10 abiertos** (uno por decisión escrita y otro porque depende de
un certificado). Tabla en el §3.

---

## 1. Lo prometido contra lo que hay

| Prometido en la v3.24 | Veredicto | Detalle |
|---|---|---|
| El Autotune se pone solo al escucharse y al grabar | **Cierto**, con el género mal | Cableado en los tres caminos; «si lo quitas no vuelve» funciona. Elige el preset por el tempo: V24-06 |
| Vista Simple con una «Fuerza» de natural a robot | **Cierto**, con dos flecos | V24-21 y V24-22 |
| Saltos de 29,4 a 8,0 por segundo y clics de 1,39 a 0 | **Sin comprobar** | Las tomas y el guion no están en el repo |
| Golden: peor 0,27 dB y 0,17 dB | **Cifras mal sumadas** | Son el peor de cada paso. De v3.23 a v3.24: 0,404 dB (`fx-autotune-hard`, `windows.3.high`) y 0,073 dB (`fx-autotune-formant`) |
| Los géneros urbanos escriben con oficio; slides que enlazan | **Cierto** | 179 slides en 150 beats, todos en Orbit Sub o Prisma, que sí los tocan |
| Techno y rave, idénticos con carácter Auto | **Cierto** | 25 de 25 semillas en cada uno, contra el compositor de la v3.23. Ningún test lo guarda: V24-32 |
| 41 sonidos nuevos «usados por el compositor» | **A medias** | Los 41 están (142 entradas, 390 WAV, 0 faltan). 12 no los usa el compositor: los seis 808, `snap-01`, `ride-01`, `cencerro-01`, `claves-01`, el requinto y la campana oscura |
| Cada edición bloquea el audio 0,1–0,7 ms | **Cierto en código** | `snapshot-pack.ts` se usa en `engine.ts:9` y `kernel-core.ts:35`, con test y banco. No remedí el hilo de audio |
| Editar entre dos ya no re-deriva el proyecto ni borra el undo. «Cierra 01-H3(1)» | **Falso en parte** | V24-12 y V24-13 |
| 15–17 % menos de CPU | **Sin comprobar** | No lo remedí: la máquina estaba cargada |

---

## 2. Hallazgos

Orden: lo que más nota un productor, primero. `valor` va de 1 a 5; 5 = lo nota en cada sesión.

### 2.1 Se notan en cada sesión

#### V24-01 · El beat recién compuesto no se ve ni suena · fallo · valor 5 · S

- **Dónde.** `packages/ui/src/state/composer.ts:359` (`composeIntoProject`) y `:398` (`recomposeLast`);
  `packages/claude-bridge/src/composer-tools.ts:260` (`composeAndApply`). Ninguno toca el patrón activo, el modo de
  reproducción ni el canal del Piano Roll.
- **Por qué pasa.** De fábrica, `playMode` es `'pattern'` y `activePatternId` es nulo (`packages/ui/src/state/ui.ts:172`
  y `:185`). Con nulo, todos caen al primer patrón: Play (`state/app.ts:224-228`), rack (`ChannelRack.tsx:210-212`),
  Piano Roll (`PianoRoll.tsx:157-162`), Playlist (`Playlist.tsx:362`). Y el primero es el «Patrón 1» vacío con el que
  nace el proyecto: `planToCommands` (`packages/sound-library/src/composer/plan-commands.ts:281`) lo deja delante.
- **Hay.** Con `compose_beat` (trap): rack «Patrón 1 · 1/30» vacío y Piano Roll vacío. **Desde el panel Compositor
  pasa exactamente igual.**

| Camino | Play tras componer | Mismo beat en modo Canción |
|---|---|---|
| Puente (`compose_beat`) | 12 de 12 lecturas con el transporte andando y pico 0 | pico 0,404 |
| Panel, solo clics y barra espaciadora | 14 de 14 lecturas a pico 0 | pico 0,351 |

- **Propuesta.** Una función pura, `focusAfterCompose(project, plan)`, que devuelva qué enseñar. La usan los dos caminos:
  - modo **Canción** y cursor en el compás donde empieza el beat;
  - patrón activo: el de más notas del hook o drop;
  - canal del Piano Roll: la melodía; si no hay, el bajo;
  - si el proyecto estaba vacío, el «Patrón 1» sin notas ni clips se quita en el mismo lote (un solo Deshacer);
  - las caídas a `patternOrder[0]` eligen el primero **con notas**.
  - El puente no tiene por dónde avisar a la UI: añadir un gancho opcional `onComposed` a `ComposerHost`
    (`composer-tools.ts:61`).
- **Hecho cuando.** Proyecto nuevo, «Componer», barra espaciadora: suena. El rack y el Piano Roll abren con notas.
- **Archivos.** `packages/ui/src/state/composer.ts`, `packages/claude-bridge/src/composer-tools.ts`,
  `packages/sound-library/src/composer/plan-commands.ts`, `packages/ui/src/state/app.ts`,
  `packages/ui/src/editors/rack/ChannelRack.tsx`, `packages/ui/src/editors/pianoroll/PianoRoll.tsx`,
  `packages/ui/src/editors/playlist/Playlist.tsx`.

#### V24-02 · Prisma: perillas que giran y no hacen nada · fallo · valor 5 · M

- **Dónde.** `packages/engine/src/dsp/prisma-voice.ts:1411-1418`. Al nacer la nota, cada macro del preset **escribe**
  su valor encima de la perilla del canal (`p[t.param] = v`). Da igual lo que marque la perilla.
- **Prometido.** «Sus 38 perillas son ABSOLUTAS: el preset las carga y a partir de ahí mandas tú»
  (`docs/FEATURES.md:194`; lo repiten `packages/core/src/model/params.ts:140-142` y `prisma.ts:298-300`).
- **Hay.**
  - Los **133 presets** tienen alguna perilla pisada. Son **540 perillas**.
  - Las que más: Cutoff 95 presets, Decay 72, Release 57, LFO Amt 47, Drive 35, Graves 34, Agudos 34, Attack 27.
  - Medido con el motor: en 41 de los 53 presets que miré, girar Cutoff de 20 kHz a 150 Hz no cambia **ni una muestra**.
  - En **808 de Carbón**, uno de los bajos que pone el compositor en trap: Drive, Nivel, Decay, Release y Glide, mudas.
  - En **Ácido 303**: Cutoff, Reso, Env→Filt, Mod Dec, Drive y Glide, mudas.
  - El panel no lo avisa: `PrismaPanel.tsx` no lee los destinos de las macros. La perilla gira y enseña 150 Hz, y el
    sonido sigue donde lo puso la macro. Tampoco al revés: mover la macro «Apertura» no mueve el Cutoff que se ve.
  - Lo mismo con una curva, un LFO, un mando MIDI o el puente sobre esas perillas.
- **Lo que sí está bien.** Recién cargado el preset, las 540 enseñan el valor que suena. Y el compositor solo mueve macros.
- **Propuesta. La macro mueve la perilla; la perilla manda.**
  - La voz aplica la macro como **desplazamiento**: `perilla + (máx − mín) · (macro ahora − macro guardada)`. Sin tocar
    nada, el desplazamiento es 0 y manda la perilla. Con una curva sobre la macro, se mueve igual que hoy.
  - Al girar una macro en el panel, un solo comando escribe la macro **y** sus perillas. Se ven moverse juntas.
  - Al abrir un proyecto viejo, las macros se vuelcan una vez a sus perillas. Suena igual que ayer.
  - En el panel, la perilla que mueve una macro lleva un arco fino con el recorrido de esa macro y su nombre al pasar.
- **Hecho cuando.** Un test recorre los 133 presets y las 540 perillas: mover cada una cambia el sonido. Otro abre un
  proyecto de la v3.24 y suena bit a bit igual. El golden no se mueve.
- **Archivos.** `packages/engine/src/dsp/prisma-voice.ts`, `packages/engine/src/compile.ts`,
  `packages/core/src/model/prisma.ts`, `packages/ui/src/editors/prisma/PrismaPanel.tsx`,
  `packages/claude-bridge/src/executor.ts`, `docs/FEATURES.md`.

#### V24-03 · La tonalidad y el tempo puestos a mano se ignoran al componer · fallo · valor 5 · S

- **Dónde.** `packages/ui/src/composer/composer-form.ts:197`: `if (!project.hasContent) return out;`. En un proyecto sin
  contenido no se lee nada del tema, tampoco una tonalidad que puso la persona. Lo fija
  `packages/ui/test/composer-project-context.test.ts:32`. El aviso de choque (`:240`) también calla sin contenido. En el
  puente, `composeOptions` (`packages/claude-bridge/src/composer-tools.ts:241`) no mira ni la tonalidad ni el tempo.
- **Hay.** Comprobado en la app:
  - **Panel:** proyecto nuevo, tonalidad «Fa menor natural» a mano, «Componer». Sale un beat en **Si** menor a 142. El
    tema sigue diciendo Fa. El 74 % del tiempo de nota cae fuera de su escala. Ningún aviso.
  - **Puente:** tempo 150 y Fa menor a mano. Sale un beat a 143 en Lab menor. Pisa el tempo y no la tonalidad.
  - **Consecuencia:** el Autotune automático sigue la tonalidad del tema. La voz se afina a otra nota que el beat.
- **Propuesta.**
  - Una tonalidad con `source: 'manual'` manda siempre, con contenido o sin él.
  - Un tempo distinto del de fábrica (140) manda si cabe en el rango del género. Si no cabe, se pregunta con el valor
    delante.
  - La regla vive en `sound-library` y la usan los dos caminos.
  - Si algo no coincide, se dice: «El beat va en Si menor y el tema en Fa menor · Usar Fa · Cambiar el tema».
- **Archivos.** `packages/ui/src/composer/composer-form.ts`, `packages/claude-bridge/src/composer-tools.ts`,
  `packages/sound-library/src/composer/plan-commands.ts`, `packages/ui/test/composer-project-context.test.ts`.

#### V24-04 · El slide no suena en un 808 de WAV, y en Nova suena en otra octava · fallo · valor 5 · M

Es el abierto 11, y es más ancho de lo que decía. El informe 06 lo ve desde el productor (PRO-03) y propone la curva:
aquí va la parte de motor que falta.

- **Dónde.** `packages/engine/src/dsp/voices.ts`: el sampler afina con `semisBase`, calculado al nacer (`:659`), y su
  `retune()` (`:693-697`) no mira la tecla nueva. `MultiSamplerVoice` (`:1192`) no reenvía `glideTo` a sus capas.
  `NovaVoice.glideTo` (`:864-866`) pasa la tecla a secas, y sus capas nacieron con la octava sumada.
- **Hay.** Nota 48 con slide a 55:

| Instrumento | Suena | Debería |
|---|---|---|
| Sampler con WAV, y keymap | 48 | 55 |
| Los mismos en Legato | 48 | 55 |
| Nova `bass/808-largo`, octava −1 | 55 | 43 |
| Nova, octava +1 | 55 | 67 |
| Nova octava 0, Orbit Sub, synth, supersaw, FM, Prisma con octava −1 | bien | — |

- **Propuesta.** `retune()` con la tecla actual; reenvío en el multisample; en Nova, reenviar con la transposición de cada
  capa. Glide en el sampler de 0 a 1 s, de fábrica 0,06 s. Dos fixtures golden nuevos: slide en sampler y en Nova con octava.
- **Aviso.** Un proyecto viejo con slides sobre un WAV pasará a sonar como se dibuja. Es un cambio de sonido: se acepta a
  sabiendas.
- **Archivos.** `packages/engine/src/dsp/voices.ts`, `packages/engine/src/kernel-core.ts` (`:2095`, `:2148`),
  `packages/core/src/model/params.ts` (`:122-139`), `packages/engine/test/golden`.

### 2.2 Importantes

#### V24-05 · Una perilla, una curva o un LFO del instrumento no llega a la nota que ya suena · fallo · valor 4 · M

- **Dónde.** Las voces leen sus parámetros al nacer (`voices.ts:172`, `:279`; `prisma-voice.ts:1445`).
  `pushInstrumentParams` (`packages/engine/src/kernel-core.ts:2261-2273`) solo avisa a los instrumentos de **plugin**.
- **Hay.** Con una nota sostenida, moví las **83 perillas** de los seis instrumentos internos (synth, supersaw, FM, Orbit
  Sub, Nova, Prisma), de extremo a extremo. **Ninguna** cambia el sonido hasta la nota siguiente.

| Synth, una nota de 4 s, curva de abierto a cerrado (brillo) | 0,5 s | 2 s | 3 s |
|---|---:|---:|---:|
| Sin curva | 0,167 | 0,167 | 0,167 |
| **Con la curva en el Cutoff del instrumento** | 0,155 | 0,155 | 0,155 |
| **Con un LFO en ese Cutoff** | 0,167 | 0,167 | 0,167 |
| Con la misma curva en un Auto-filter del canal | 0,264 | 0,086 | 0,030 |

  La misma curva sobre 16 corcheas sí baja (de 0,190 a 0,019): solo entra al nacer cada nota.
- **Prometido.** `docs/FEATURES.md`, §8: «Destinos: canal (síntesis y mezcla)…» y «LFO por parámetro».
- **Un abierto que se perdió.** `docs/PLAN.md:542` lo apuntó el 15-11-2026 («la automatización de `channelParam` en las
  voces internas»). No está en la lista de 15 de la última auditoría.
- **Le importa a.** Pads y ácidos de techno y rave, 808 largos con Drive, y cualquiera que gire una perilla escuchando.
- **Y el motor ya tiene media solución que nadie llama.** El mensaje `channelParam` existe (`protocol.ts:409`,
  `kernel-core.ts:949`) y la UI no lo manda: cada perilla de instrumento viaja en un proyecto recompilado, con 40 a 120 ms
  de espera (`packages/ui/src/state/app.ts:38` y `:45`). Igual `channelEffectParam`, `channelEffectState` y `setTempo`.
  La parte de los efectos de canal es PLG-10 del informe 02.
- **Propuesta.**
  - Un `setParams` opcional en las voces internas para lo continuo: Cutoff, Reso, Drive, Nivel, Anchura, Wave, Graves,
    Agudos, Tone. Octava, semitonos y ataques siguen entrando en la nota siguiente.
  - Suavizado de 5 ms, el que ya usan los filtros. Cero alocaciones: se escribe en memoria reservada.
  - La UI manda `channelParam` mientras se gira y el proyecto completo al soltar. Con un LFO sobre esa perilla, camino de
    hoy. El mensaje debe tocar también el proyecto en cola de la vista Live (`liveAndQueued()`), como `channelMix`.
  - Los envíos y el tempo, por el mismo camino.
- **Hecho cuando.** Las dos filas en negrita se mueven como la del Auto-filter.
- **Archivos.** `packages/engine/src/dsp/voices.ts`, `packages/engine/src/dsp/prisma-voice.ts`,
  `packages/engine/src/kernel-core.ts`, `packages/ui/src/state/engine-fast-path.ts`.

#### V24-06 · El Autotune automático y el máster eligen mal el género · fallo · valor 4 · S

- **Dónde.** Adivinan por el tempo (`guessGenre`, `packages/claude-bridge/src/mix-advisor.ts:705`):
  `packages/ui/src/monitor/auto-tune.ts:74` y `:93`, `packages/ui/src/state/record-autotune-action.ts:57`, y «Master a
  −14 LUFS» en `packages/ui/src/state/flow-match.ts:464`.
- **Un arreglo que tapó un archivo y no los otros iguales.** La v3.23 hizo `resolveMixGenre` (`:752`), que usa el género
  del último beat. Solo lo llama el consejero del puente. El comentario de `:749` dice que la UI tiene «otras reglas de
  desempate»: no las tiene.
- **Hay.** 20 semillas por género, con los módulos de verdad:

| Beat | Tempo | Autotune que se pone | ¿Bien? |
|---|---|---|---|
| Trap, trap duro | 139–145, 147–153 | Trap duro | sí |
| Reggaetón | 93–99 | Reggaetón | sí |
| Neoperreo | 95–101 | Reggaetón 17, Natural 3 | casi |
| **Boom bap** | 87–93 | **Reggaetón, 20 de 20** | no |
| **Techno** | 131–137 | **Trap duro, 20 de 20** | no |
| **Rave** | 153–159 | **Trap duro, 20 de 20** | no |

  De punta a punta en la app, sin micro real: boom bap a 92 y escucharse → aviso «Autotune puesto: Reggaetón».
- **Propuesta.** El compositor escribe `genre` en los datos del proyecto, en el mismo lote. `setMeta` ya existe
  (`packages/core/src/commands.ts:730`), con Deshacer. Los cuatro sitios leen ese género primero. Mapa: boom bap →
  `boom-bap-suave`; techno y rave → `natural`. Sin género: 84–100 → `natural`; 130–160 → trap, como hoy. En Ajustes del
  proyecto, un selector «Género».
- **Archivos.** `packages/core/src/model/types.ts`, `packages/sound-library/src/composer/plan-commands.ts`,
  `packages/claude-bridge/src/mix-advisor.ts`, y los cuatro sitios de arriba.

#### V24-07 · El rack nunca enseña la batería completa de un beat compuesto · mejora · valor 4 · M

- **Hay.** Un beat de trap sale con 30 patrones. Uno vacío y 29 con **un solo canal** cada uno. Nunca se ven bombo, caja
  y hats juntos en el Channel Rack, que es donde un productor de FL los edita.
- **Propuesta.** Un patrón «Batería · Verso» por sección, con bombo, caja, hats y percusión. Bajo y melodía, aparte. En
  opciones, «Un patrón por parte» para quien lo quiera como hoy.
- **Cuidado.** `replacePartCommands` casa por id de patrón y rehace una parte sola. Con la batería junta, rehacer los hats
  debe tocar solo sus canales.
- **Archivos.** `packages/sound-library/src/composer/plan-commands.ts`, `packages/sound-library/src/composer/compose.ts`,
  `packages/ui/src/composer/ComposerPanel.tsx`.

#### V24-08 · Un 808 muy grave o muy corto da el tono equivocado · fallo · valor 4 · M

Es el abierto 12, primera mitad.

- **Dónde.** `packages/engine/src/analysis/key.ts:52` (`DEFAULT_MIN_HZ = 30`) y `:220` (`BASS_TRACK_DECIMATE = 8`). El
  análisis de un audio corre a 22 kHz, así que la pista de graves mira cada 11 ms: en una semicorchea caben pocos tramos.
- **Hay.** Bucles de solo 808 a 140 BPM, ocho notas de Sol0 a Fa1. Probé el arreglo en una copia del analizador:

| Aciertos de tónica | Hoy | Mínimo 20 Hz | Mínimo 20 Hz y diezmado 4 |
|---|---:|---:|---:|
| Por debajo de 30 Hz, negra y corchea | **0 de 8** | 8 de 8 | 8 de 8 |
| Por debajo de 30 Hz, semicorchea | **0 de 4** | 0 de 4 | 2 de 4 |
| De Si0 a Fa1, negra y corchea | 8 de 8 | 8 de 8 | 8 de 8 |
| De Si0 a Fa1, semicorchea | 3 de 4 | **1 de 4** | 3 de 4 |
| **Total** | **11 de 24** | 17 de 24 | **21 de 24** |

- **Por qué importa.** De ahí salen la tonalidad del tema y la del Autotune.
- **Propuesta.** Los dos números de la última columna. Bajar solo el mínimo no vale: estropea semicorcheas que hoy salen
  bien. Y afinar más el diezmado tampoco: con 2 baja a 18 de 24. La semicorchea es frágil y pide otra medida, no otro
  número: leer el final de la nota y no el ataque, que nace agudo. La tabla entera, como test.
- **Archivos.** `packages/engine/src/analysis/key.ts` y su test.

#### V24-09 · Percusión y FX que no existen, y un aviso que lo niega · función · valor 4 · M (el texto, S)

- **Dónde.** `packages/sound-library/src/composer/genres.ts:606` (`perc: []` en trap) y `:1002` (boom bap). El aviso,
  `missingPartsNote` (`packages/ui/src/composer/composer-form.ts:278`), mira si hay **sonidos**, no si hay **ritmos**.
- **Hay.** El panel dice «prueba otra semilla o más densidad» donde ninguna semilla los da (25 semillas, densidad 0,5 y 1):

| Género y variante | Percusión | FX |
|---|---|---|
| Trap base | nunca, y el aviso miente | nunca, y el aviso miente |
| Trap duro y crudo | nunca, y el aviso miente | sale |
| Reggaetón moderno | sale | nunca, y el aviso miente |
| Neoperreo oscuro | nunca, y el aviso miente | nunca, y el aviso miente |
| Boom bap | nunca, y el aviso miente | no lleva, y lo dice |

- **Propuesta.** Ritmos de percusión para trap (rim y perc cortos, 2 a 4 golpes por compás, nunca sobre la caja), boom bap
  (shaker suave) y neoperreo oscuro. FX: subida de un compás antes del hook y golpe en su «1». Probabilidad 0,5 a densidad
  0,5. Es el sitio natural de `snap-01`, `ride-01`, `claves-01` y `cencerro-01`, que ya están en el pack sin usar.
  Mientras tanto, corregir la frase: «El trap de Orbit todavía no escribe percusión».
- **Archivos.** `packages/sound-library/src/composer/genres.ts`, `packages/ui/src/composer/composer-form.ts`.

#### V24-10 · No se lee el nombre del carril de batería en el Piano Roll · diseño · valor 4 · S

Coincide con DIS-06 del informe 03. Va aquí por la causa.

- **Dónde.** `packages/ui/src/theme/native.css:2904`: `html[data-style='soft'] .pr-key` pone fondo de tecla blanca. El
  carril lleva las dos clases (`PianoRoll.tsx:1997`, `pr-key pr-lane`) y su texto es claro (`pianoroll.css:464`).
- **Hay.** Contraste **1,34:1** en «Bombo · Do3» y 2,1:1 en el activo. Medido en la app, tema oscuro.
- **Propuesta.** `html[data-style='soft'] .pr-key.pr-lane` con fondo de ventana y letra plena. Al menos 4,5:1 en los tres
  temas, con un test que lo calcule.
- **Archivos.** `packages/ui/src/theme/native.css`, `packages/ui/src/editors/pianoroll/pianoroll.css`.

#### V24-11 · En la Playlist vacía, «Importar audio…» sale pegado al borde y cortado · diseño · valor 4 · S

- **Dónde.** `packages/ui/src/editors/playlist/playlist.css:174-175`: `.pl-add { margin-left: auto }`. Hay excepción para
  el grupo de selección (`:160`) y para la barra (`native.css:1901-1912`). No para el estado vacío (`:959`,
  `Playlist.tsx:3049`).
- **Hay.** Margen izquierdo calculado: 546,75 px. Botón fuera de sitio al 100 % y al 115 %. Está así desde la v3.19.0. Es
  lo primero que se ve al abrir la Playlist de un proyecto nuevo.
- **Propuesta.** `margin-left: 0` en `.pl-empty--hint .pl-add`. Mejor aún: quitar el `auto` de la clase base y ponerlo
  solo en la barra.
- **Archivos.** `packages/ui/src/editors/playlist/playlist.css`, `packages/ui/src/theme/native.css`.

#### V24-12 · En sala, dos personas en el mismo Prisma o Nova se pisan · fallo · valor 4 · S

- **Dónde.** `packages/ui/src/editors/prisma/PrismaPanel.tsx:357-367` y `packages/ui/src/editors/nova/NovaPanel.tsx:119-126`.
  Son los dos únicos sitios que mandan **todos** los parámetros del canal por mover uno.
- **Hay.** A mueve Cutoff y B mueve Drive a la vez, en el mismo canal. El cambio de B se **pierde**: Drive queda en 0 en los
  dos. Con `setChannelParam`, el comando que usan los demás paneles, quedan los dos cambios, el registro baja de 80 a 42
  entradas y el Deshacer sigue vivo.
- **Propuesta.** Cambiar los dos a `setChannelParam`, misma `mergeKey`. Un test de texto que prohíba
  `params: { ...channel.params` en la UI.
- **Archivos.** Los dos paneles y `packages/collab/test/crossed-edits.test.ts`.

#### V24-13 · En sala, lo que `commute.ts` no conoce sigue borrando el Deshacer · fallo · valor 3 · M

Es el abierto 1. El plan lo da por cerrado (`docs/PLAN.md:38`) y la release también.

- **Dónde.** `packages/collab/src/commute.ts:62-86`: lo que no está en la lista devuelve `null`. Ni se agrupa ni conmuta.
- **Hay.** Dos medidas: cuántas entradas dejan 120 toques, y cuántos de sus seis pasos de Deshacer conserva A mientras B
  mueve ese control:

| Lo que mueve B | Entradas en el registro | Deshacer que le queda a A |
|---|---:|---|
| Un fader | 53 | 6 de 6 |
| Perilla de canal, efecto de insert | 54 y 53 | cubiertos por el mismo código; no lo medí aparte |
| «Fuerza» del Autotune | 120 (61–64 KB) | **0 de 6** |
| Efecto de entrada | 120 | **0 de 6** |
| Envío | 120 | **0 de 6** |
| Prisma | ver V24-12 | **0 de 6** |

- **Propuesta.** Cubrir, por este orden: `setInputEffectParam` y `patchInputEffect`; un `batch` cuyos hijos son todos
  «poner valor» (la «Fuerza»); `setSend` y `patchSend`; `patchLfo`; `patchInputRoute`; `patchChannelGroup`; `patchMarker`;
  `patchPlaylistTrack`; `patchSections`. Y un test que recorra los despachos con `mergeKey` de la UI y falle si alguno
  usa un comando sin cubrir: así no vuelve a quedarse atrás.
- **Archivos.** `packages/collab/src/commute.ts`, `packages/collab/test/crossed-edits.test.ts`.

#### V24-14 · A 1280 con escala 115 %, la barra se parte según la tonalidad · fallo · valor 3 · S

Es el abierto 15, con la causa exacta. DIS-12 del informe 03 rediseña la barra; esto la arregla aunque no se rediseñe.

- **Dónde.** `packages/ui/src/shell/MenuBar.tsx:269-273` mide con los huecos del modo en el que **está**. Los huecos
  cambian con el modo: 6 y 1 px apilada (`packages/ui/src/theme/native.css:588-601`), 12 y 16 px compacta.
- **Hay.** Apilada, la suma da 1000 de 1012: cabe, y pasa a compacta. Ya compacta da 1032 de 1007: no cabe, y no vuelve a
  medir. Faltan 25 px.

| Tonalidad del tema | 12 raíces, una sola fila |
|---|---|
| Mayor, Dórico, Frigio | 12 de 12 |
| **Menor natural** | **0 de 12**: 7 partidas y 5 apiladas |
| **Menor armónica** | **0 de 12**: 4 partidas y 8 apiladas |

  Son las dos escalas del trap y del reggaetón.
- **Propuesta.** Medir siempre con los huecos de la barra compacta (12 y 16): con eso ya no se parte. Y antes de apilar,
  dejar «Modo enfoque» en icono, para que quepa en una fila (lo que ahorra está por medir; hacen falta 25 px).
- **Archivos.** `packages/ui/src/shell/MenuBar.tsx`, `packages/ui/src/shell/toolbar-fit.ts` y su test.

#### V24-15 · «808/Bajos 0» con un bajo delante · fallo · valor 3 · S

- **Dónde.** `packages/ui/src/editors/rack/filters.ts:73-74` y `:83`: todo Nova, Prisma y «instrumentos» es «Melódicos». Lo
  fija `packages/ui/test/rack-filters.test.ts:75-76`.
- **Hay.** En 101 de 120 beats compuestos, el bajo cae en «Melódicos» y el filtro «808/Bajos» sale con un 0. Trap 17 de 20,
  boom bap, techno y rave 20 de 20.
- **Propuesta.** Mirar antes la categoría del preset, que ya va en su id (`bass/…`, `drums/…`, `fx/…`); luego el nombre
  («808», «bajo», «sub»); y solo después el tipo. Cambiar esos dos tests.
- **Archivos.** `packages/ui/src/editors/rack/filters.ts`, `packages/ui/test/rack-filters.test.ts`.

#### V24-16 · Nombres de perilla en crudo: «Env→Filt», «Thresh», «cutoff» · mejora · valor 3 · S

Es el abierto 10.

- **Dónde.** `packages/core/src/model/paramref.ts:152`, `:168` y `:175` usan `spec.label` tal cual. Hay glosario, pero vive en la
  UI (`packages/ui/src/editors/channel/param-labels.ts`) y `core` no puede importarlo.
- **Se ve en.** Editor de automatización (`AutomationEditor.tsx:260`, `:533`), LFO (`LfoPanel.tsx:126`), ajustes MIDI
  (`MidiSection.tsx:491`, `:515`), menús de perilla (`param-actions.ts:102`, `:125`, `:136`) e historial, que llega a
  escribir la clave: «Prisma: cutoff» (`PrismaPanel.tsx:366`), «Nova: cutoff» (`NovaPanel.tsx:125`).
- **Propuesta.** Mover el glosario a `core` (español e inglés) y que `describeParamRef` y las etiquetas del historial lo usen.
- **Archivos.** `packages/core/src/model/paramref.ts`, `packages/ui/src/editors/channel/param-labels.ts`, los dos paneles.

#### V24-17 · No hay perfil de mezcla para techno ni rave · mejora · valor 3 · M

Es el abierto 9, primera mitad.

- **Dónde.** `packages/claude-bridge/src/mix-advisor.ts:46` y `:81`: trap, boom bap, reggaetón y genérico.
- **Hay.** El consejero juzga un techno con el criterio genérico, y lo dice (`:752-780`). La acción «Master a −14 LUFS» no:
  adivina por el tempo y a 134 lo trata como trap (`packages/ui/src/state/flow-match.ts:464`).
- **Propuesta.** Dos perfiles: techno (125–138) y rave (145–165). Bombo y bajo por delante, sin voz que proteger, máster a
  −9 o −8 LUFS para club con aviso de que en streaming baja a −14. Los números finos salen de medir sus propios beats.
- **Archivos.** `packages/claude-bridge/src/mix-advisor.ts` y su test.

#### V24-18 · El máster de techno y rave pasa de 0 dBTP · fallo · valor 4 · S (pide visto bueno de sonido)

- **Dónde.** `packages/sound-library/src/composer/genres.ts:278`: su limitador no lleva true peak. Los urbanos sí (`:283`).
  Lo fija `packages/sound-library/test/composer.test.ts:421`.
- **Hay.** Cuatro bucles: pico de muestra −1,00 dBFS y pico real +1,45, +1,49, +0,72 y +1,33 dBTP. Recorta al codificar.
- **Propuesta.** El limitador de los urbanos: techo −1,2 y true peak. El informe 07 (§6.2) lo mide con su limitador «Suave»:
  queda entre −0,92 y −1,09. Hacerlo con ese, no dos veces.
- **Archivos.** `packages/sound-library/src/composer/genres.ts`, el test y el golden que lo toque.

#### V24-19 · El instalador no va firmado · mejora · valor 4 · M (decide el dueño)

Es el abierto 7.

- **Dónde.** `apps/desktop/electron-builder.yml:75-84`, sin firma. `docs/FIRMA.md` explica cómo firmar desde GitHub
  Actions, que están **desactivadas**: hoy se publica desde el PC. La guía no sirve tal como está.
- **Hay.** Sin firma, Windows enseña su aviso de editor desconocido (no lo reproduje aquí). Pesa más ahora que habrá
  página web y un instalador bonito.
- **Propuesta.** Elegir certificado (lo paga y lo decide el dueño), firmar desde el PC y reescribir `docs/FIRMA.md` para ese camino.
- **Archivos.** `apps/desktop/electron-builder.yml`, `docs/FIRMA.md`.

#### V24-20 · Los 808 del pack entran sin afinar · mejora · valor 4 · S

El informe 06 lo tiene como PRO-04 (nota raíz). Esto es lo que ya hay a favor.

- **Hay.** La tecla Do toca la nota del WAV: los 808 en Re#, Fa, Sol y La# suenan a esas notas, con menos de 0,02 semitonos
  de error. El dato ya está: el catálogo trae `keyRoot` en cada 808 y `addSamplerChannels`
  (`packages/ui/src/browser/sound-actions.ts:546-582`) no lo lee.
- **Propuesta.** Al soltar un sonido con `keyRoot`, afinar al Do más cercano (de −5 a +6 semitonos) y enseñarlo: «Afinado: Fa → Do».
- **Archivos.** `packages/ui/src/browser/sound-actions.ts`.

### 2.3 Menores

| Id | Qué pasa | Dónde | Propuesta | Valor · esfuerzo |
|---|---|---|---|---|
| **V24-21** | De «Robot» a «Más natural» se queda el rastreo de robot: `tracking` 0,85 en vez de 0,5, y ningún estilo queda marcado | `packages/ui/src/editors/autotune/simple-model.ts:40` (`STRENGTH_KEYS` no lo lleva); `packages/core/src/model/autotune-presets.ts:86` | Mover la Fuerza o elegir otro estilo devuelve `tracking` a 0,5. Solo Robot lo pone en 0,85 | 2 · S |
| **V24-22** | Un Autotune añadido a mano nace «ajuste propio, ≈ 63»: no coincide con ningún estilo | Valores de fábrica en `packages/core/src/model/params.ts` | Que nazca en «Natural», o en el del género del tema | 2 · S |
| **V24-23** | En la misma frase, «Mi menor armónica» y «E Menor armónica» | `packages/ui/src/composer/compose-placement.ts:59`, `composer-form.ts:264`, `ComposerPanel.tsx:248` y `:284` usan `NOTE_LABELS` (`compose.ts:238`) | `keyRootName` (`packages/core/src/model/notes.ts:51`), como el resto de la app | 2 · S |
| **V24-24** | Cambias el tempo y el análisis del audio sigue siendo el de antes | `packages/ui/src/state/audio-analysis-summary.ts:80`: la clave es solo el hash | Sumar el tempo, redondeado a 0,1 BPM, cuando el análisis lo usó | 2 · S |
| **V24-25** | Con otra entrada principal, el interruptor «Grabar con Autotune» lo pone en un insert compartido | `packages/ui/src/state/record-autotune.ts:194` | Si el insert lleva otro sonido, preparar uno libre también con ruta declarada y decirlo | 2 · S |
| **V24-26** | Al cambiar de idioma, el historial se queda en el anterior | `packages/ui/src/i18n/locale-handoff.ts:227-231` | Guardar clave y datos de la etiqueta y traducir al pintar | 2 · M |
| **V24-27** | Phaser: 1 seno, 1 potencia y dos tangentes por etapa **en cada muestra**. Convolver: L y R en dos FFT | `packages/engine/src/dsp/effects.ts:650-676`; `packages/engine/src/dsp/convolver.ts` | Phaser, como en el informe 07 (§6.1): cada 8 muestras con rampa, de 93 a 35 ns. Convolver: L y R en una FFT compleja | 2 · M |
| **V24-28** | De los nueve motores de Prisma, solo la tabla tiene camino rápido. La cuerda pulsada no lo pide (no calcula senos ni potencias por muestra); faltan siete | `packages/engine/src/dsp/prisma-voice.ts`: `PulseOsc:550`, `NoiseOsc:595`, `FmOsc:681`, `OrganOsc:847`, `BellOsc:926`, `FormantOsc:996`, `SubOsc:1076` | Empezar por formantes y órgano, que suman más por muestra; bit a bit igual | 2 · M |
| **V24-29** | La misma FFT, escrita tres veces. Y cada `list_library` vuelve a leer y validar todos los catálogos (la doble lectura de `load_sample` ya se quitó, `d0a19c6`) | `packages/engine/src/dsp/fft.ts:9`, `packages/sound-library/src/fft.ts:11`, `packages/ui/src/scope/spectrum.ts:141`; `packages/ui/src/state/claude.ts:118-145` | Una FFT en `engine`; caché que se vacía con `notifyPacksChanged()`, que ya existe | 1 · S |
| **V24-30** | La compactación de la sala bloquea 17,6 ms (dato del plan) | `apps/server/src/index.ts:190-193` | Dejarlo: decisión escrita. Reabrir si pasa de 50 ms | 1 · M |
| **V24-33** | `orbit-qa stop 7` y `start 7` seguidos chocan por el puerto, y queda un proceso vivo | `tools/qa/orbit-qa.mjs:71` | Que `stop` espere a que el puerto quede libre (5 s) | 1 · S |

#### V24-31 · Documentación que miente · mejora · valor 2 · S

| Dónde | Dice | Es |
|---|---|---|
| `docs/PLAN.md:38` y la nota de la release | Mover perillas a la vez ya no borra el Deshacer; cierra 01-H3(1) | Solo faders, inserts y perillas de canal: V24-13 |
| `docs/PLAN.md:19-20` | 0,27 y 0,17 dB | 0,404 y 0,073 dB de versión a versión |
| `docs/PLAN.md`, sonidos | 41 nuevos usados por el compositor | 29 de 41 |
| `docs/FEATURES.md:194`, `params.ts:140-142`, `prisma.ts:298-300` | Las perillas de Prisma mandan; son 38, en 125 sonidos | 540 no mandan; son 35 y 8 macros, en 133 sonidos |
| `docs/FEATURES.md`, §8 | Curvas y LFO sobre la síntesis | Solo en la nota siguiente: V24-05 |
| `docs/COLLAB.md:8-9` | `Y.Map` para entidades y `Y.Array` para listas | Un registro de comandos. No nombra `commute.ts` |
| `docs/COLLAB.md:40` | «La sala no lleva contraseña» | La lleva desde la v2.0 (`:95`, mismo archivo) |
| `docs/GOLDEN.md` | Acaba antes de la v3.24 | Faltan los dos cambios del Autotune |
| `docs/FIRMA.md` | Firmar con GitHub Actions | Desactivadas; se publica desde el PC |
| `docs/ARCHITECTURE.md:413` | Por camino directo van los efectos | También los faders. No dice qué falta |
| `packages/claude-bridge/src/mix-advisor.ts:749` | La UI usa otras reglas de desempate | Usa la misma función |

#### V24-32 · Tests vacíos, funciones huérfanas y cifras sin guion · mejora · valor 2 · S

- **Un test que siempre pasa.** `packages/ui/test/monitor-autotune.test.ts:182` busca `await startInputMonitor()`. El código
  dice `await startInputMonitor('meter')` (`packages/ui/src/state/input-monitor.ts:685`). `indexOf` da −1 y −1 es menor que
  todo. Es el único así entre los 103 que miré. Arreglo: exigir que los dos índices sean mayores que −1.
- **Tests que fijan un fallo.** `rack-filters.test.ts:75-76` (V24-15), `composer-project-context.test.ts:32` (V24-03) y
  `composer.test.ts:421` (V24-18).
- **Funciones que solo llaman los tests.** `cycleCountIn` (`packages/ui/src/state/recorder.ts:217`), `planHarmony`
  (`packages/sound-library/src/composer/compose.ts:992`), `genreDrumLanes` (`genres.ts:1387`). Y los cuatro mensajes del
  motor de V24-05.
- **Una promesa sin guarda.** «Techno y rave, idénticos»: es cierto, y `composer-melody.test.ts:105` solo mira que no tengan
  oficio. Falta un test con la huella de tres semillas de cada uno.
- **Cifras que no se pueden repetir.** Los clics y saltos del Autotune salieron de un guion que no está en el repo.
  Proponer `packages/engine/bench/autotune-bench.ts` con una voz sintética.

---

## 3. Los 15 abiertos, uno por uno

| # | Abierto | Estado hoy | Dónde | Va a |
|---:|---|---|---|---|
| 1 | Agrupar ticks de perilla en el registro de la sala | **A medias** | `packages/collab/src/commute.ts:62-86` | V24-12, V24-13 |
| 2 | Validación de la compactación fuera del hilo | **Abierto por decisión** (17,6 ms por vez) | `apps/server/src/index.ts:190-193` | V24-30 |
| 3 | Servidor sin copia del conjunto de aplicadas | **Cerrado** (`dd2ed32`) | `apps/server/src/index.ts:1446`, `:1629` | — |
| 4 | Convolver, peor bloque | **A medias**: el commit dice p99 de 2,19 a 1,48 ms; L y R siguen separadas | `packages/engine/src/dsp/convolver.ts` | V24-27 |
| 5 | Phaser más barato | **Abierto** | `packages/engine/src/dsp/effects.ts:650-676` | V24-27 |
| 6 | Resto de osciladores de Prisma | **A medias**: solo la tabla | `packages/engine/src/dsp/prisma-voice.ts:550` en adelante | V24-28 |
| 7 | Firma del instalador | **Abierto**: necesita certificado | `apps/desktop/electron-builder.yml:75-84` | V24-19 |
| 8 | Caché de librería y FFT duplicada | **A medias**: la doble lectura se quitó (`d0a19c6`) y no hay caché. La FFT sigue, y son tres | `packages/ui/src/state/claude.ts:118-145`; tres archivos de FFT | V24-29 |
| 9 | Perfiles techno y rave; Percusión y FX en trap | **Abiertos los dos** | `mix-advisor.ts:46`; `genres.ts:606` | V24-17, V24-09 |
| 10 | `spec.label` sin traducir | **Abierto** | `packages/core/src/model/paramref.ts:152`, `:168`, `:175` | V24-16 |
| 11 | Slide del sampler a la altura de la nota anterior | **Abierto, y también en Nova con octava** | `packages/engine/src/dsp/voices.ts:693-697`, `:864-866`, `:1192` | V24-04 |
| 12 | Tono equivocado en 808 corto o bajo 30 Hz; caché sin tempo | **Abiertos los dos** | `key.ts:52`; `audio-analysis-summary.ts:80` | V24-08, V24-24 |
| 13 | Grabar con Autotune y otra entrada principal | **Abierto solo en el interruptor manual** | `packages/ui/src/state/record-autotune.ts:194` | V24-25 |
| 14 | Etiquetas del historial sin traducir | **Abierto** | `packages/ui/src/i18n/locale-handoff.ts:227-231` | V24-26 |
| 15 | La barra se parte a 1280 con 115 % | **Abierto, con causa exacta** | `packages/ui/src/shell/MenuBar.tsx:269-273` | V24-14 |

**Y uno que se perdió de la lista:** la automatización de los instrumentos internos, apuntada el 15-11-2026
(`docs/PLAN.md:542`). Es V24-05.

---

## 4. Arreglos que taparon un sitio y no los iguales

| Arreglo | Se hizo en | Falta en |
|---|---|---|
| Género por el beat y no por el tempo | Consejero del puente | Cuatro sitios de la UI (V24-06) |
| Ediciones que conmutan | Faders, canales, inserts, clips, notas | Entradas, envíos, LFO, rutas, Prisma, Nova (V24-12, V24-13) |
| Camino directo al motor | Inserts y faders | Instrumentos, efectos de canal, envíos, tempo (V24-05, PLG-10) |
| `margin-left` de `.pl-add` | Selección y barra | Estado vacío (V24-11) |
| Nombres de nota Do, Re, Mi | Toda la app | Compositor (V24-23) |
| True peak en el limitador | Géneros urbanos | Techno y rave (V24-18) |
| Camino rápido del oscilador | Tabla | Los otros siete (V24-28) |

---

## 5. Verificado y correcto

- El Autotune automático entra por los tres caminos (escucharse, grabar, menú de grabar), avisa con «Deshacer» y, si lo
  quitas, no vuelve.
- `setProjectKey` arrastra los Autotune que siguen la tonalidad del tema.
- El snapshot empaquetado se usa de verdad en los dos lados, con test y banco. Un trap de 6 canales, 30 patrones y 1250
  notas tarda 0,32 ms de mediana en compilarse y empaquetarse (p95 1,18).
- El servidor lleva el índice de claves del registro, no aplica dos veces y comprueba permisos.
- El pack: 142 entradas, 390 WAV, 114 MB. No falta ninguno y no desapareció ningún id.
- 40 herramientas en el puente, las mismas que dice el README. `mood` está en las dos del compositor.
- `packages/collab/test/crossed-edits.test.ts` prueba el código de verdad, no una copia.
- Los 808 del compositor hacen el slide bien: usa Orbit Sub y Prisma, sin octava.
- Golden: de la v3.23 a la v3.24 solo cambian los dos fixtures del Autotune, los que se dijeron.
- Al 100 %, la barra cabe en una fila a 1280 en todas las tonalidades probadas.

---

## 6. Orden que propongo

1. **Primero, lo que se ve al abrir y es corto:** V24-01, V24-03, V24-06, V24-10, V24-11, V24-12, V24-14 y V24-15.
2. **Después, las perillas, que son la confianza en los instrumentos:** V24-02 y V24-05, juntas (tocan las mismas voces),
   y V24-04. Con golden y crítico de sonido.
3. **Luego, el compositor:** V24-07 y V24-09. V24-02 va antes: una melodía de Prisma tiene que poder tocarse.
4. **Con el informe 07 en la mano:** V24-18 y V24-27, para no hacer dos veces el limitador ni el phaser.
5. **Al cerrar:** V24-31 y V24-32, en el mismo commit que cada arreglo.

---

## 7. No pude comprobar

- Las cifras del Autotune (29,4 a 8,0 saltos; 1,39 a 0 clics) y el 15–17 % de CPU: solo están en el plan.
- El p99 del Convolver: es el dato del commit.
- Nada se escuchó. Todo lo de sonido está medido.
- V24-02 y V24-05 se midieron con el motor real, no girando la perilla en la ventana. El panel escribe en el mismo sitio.
- V24-02: el cambio de sonido se midió en 53 presets; los 95 de 133 salen de leer los destinos de cada macro.
- V24-05: el sampler y la batería no están en las 83 perillas. El LFO solo se midió en una nota larga.
- V24-08: el arreglo se probó con bucles de Orbit Sub solo, no con beats enteros ni con 808 de WAV.
- Micrófono de verdad: no se abrió. El Autotune automático se probó con la ruta y el aviso.
- La sala con dos máquinas: se simuló con dos documentos en un proceso.
- V24-10 y V24-11, solo en tema oscuro. V24-14, solo a 1280 de ancho, al 100 % y al 115 %.
- Precio y trámite del certificado.
