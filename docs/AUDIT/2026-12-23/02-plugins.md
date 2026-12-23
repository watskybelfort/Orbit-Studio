# 02 · Plugins: efectos, instrumentos y plugins JS

Auditoría para la v4.0, hecha sobre la v3.24.0 el 23-dic-2026. Prefijo de las tareas: **PLG**.
Es un informe: nada de lo que propone está construido.

## Índice

1. [Lo esencial](#1-lo-esencial)
2. [Cómo se hizo](#2-cómo-se-hizo)
3. [El recorrido completo, paso a paso](#3-el-recorrido-completo-paso-a-paso)
4. [(a) Carencias](#4-a-carencias)
5. [Medidas](#5-medidas)
6. [(b) La ventana de plugin](#6-b-la-ventana-de-plugin)
7. [(c) Lo que el motor no publica](#7-c-lo-que-el-motor-no-publica)
8. [(d) Comandos del bus](#8-d-comandos-del-bus)
9. [(e) Preajustes](#9-e-preajustes)
10. [Orden de construcción](#10-orden-de-construcción)
11. [Lo que no recomiendo](#11-lo-que-no-recomiendo)
12. [No comprobado](#12-no-comprobado)
13. [Fuentes](#13-fuentes)

---

## 1. Lo esencial

**Primero, cinco fallos que se notan en cada sesión:**

1. **Orbit entrega pistas sin su sonido original.** Todo efecto entra con la mezcla al 100 %. En una
   reverb o un delay eso borra la señal seca. Pasa en 3 de las 4 plantillas y en 5 de los 6 géneros del
   compositor (30 de 30 beats en cada uno). En la plantilla «Voz sobre beat» **la voz suena un tiempo
   entero tarde**: 667 ms a 90 BPM.
2. **Abrir un efecto no enseña nada.** El editor sale debajo del borde de la lista. En un portátil
   (1366×768 o 1280×720) quedan 16 px de lista visible.
3. **El fader salta al agarrarlo.** El clic en el pulgar cuenta como clic en el carril. Seleccionar una
   pista por el centro le cambió el volumen 1,3 dB.
4. **Quitar un efecto automatizado deja la curva moviendo al siguiente** que ocupe ese hueco, sin avisar.
5. **Encender y apagar hace clic** en los nueve efectos medidos. Con el Autotune y el Limiter chasquea **el beat
   entero**, no solo su pista. Y en la entrada, el Autotune con mezcla parcial se graba con un filtro peine.

**Después, lo que cambia cómo se siente la app:** una ventana de plugin común, con gráfica propia para
cada uno de los 17 efectos, preajustes, A/B y cadenas que se mueven y se copian. Hoy, salvo el Autotune, todos
son la misma hilera de perillas de 30 px sin número a la vista. El EQ dibuja su curva, pero no se toca. Y el
Autotune es el único con preajustes.

**Dos piezas lo hacen posible:** que el motor publique nivel y reducción por efecto (`watchSlots`, §7) y
que la automatización apunte al efecto por su id y no por su número de hueco (§8). Sin la segunda, mover
efectos rompería automatizaciones, así que va antes.

**Lo que ya está bien y sirve de molde:** el menú «+» por familias con buscador; el undo por gesto; el
camino rápido del motor en inserts (25 pasos de perilla, 0 recompilaciones); la compensación de latencia;
y el panel del Autotune, que ya tiene medidor en vivo, preajustes y avisos. Casi todo §6 a §9 es
generalizar lo que el Autotune ya hace.

---

## 2. Cómo se hizo

- **App en marcha**, sin ventana, a 1920×1080, con un beat de trap y efectos en tres pistas. Clics,
  arrastres y teclas reales. Tres temas. Los tamaños 1366×768 y 1280×720 se midieron emulando la pantalla.
- **Motor sin app:** guiones contra `KernelCore` y el render offline. Son deterministas: la medida M1-M5 se
  repitió y salió idéntica byte a byte.
- **Lectura de código:** lo que se dice del código lleva archivo y línea.
- **Competencia:** el manual oficial de FL Studio, leído página a página. Las páginas de Logic solo devolvieron su
  índice y las de FabFilter, un error 503: lo que se dice de ambos sale del resumen del buscador sobre esas mismas
  páginas y va marcado (R).
- Capturas y guiones: `out/v4/plugins/` (local, no se versiona). Para repetir una medida:
  `node out/v4/plugins/build.mjs out/v4/plugins/medidas1.ts out/v4/plugins/medidas1.mjs && node out/v4/plugins/medidas1.mjs`.

---

## 3. El recorrido completo, paso a paso

| Paso | Orbit hoy | FL Studio | Logic (R) | FabFilter (R) |
|---|---|---|---|---|
| **Insertar** | Menú «+» con familias y buscador. Bien. Entra con mezcla 100 % | Clic en el hueco, menú de plugins | Clic en el hueco | — |
| **Abrir** | Se despliega dentro de la lista, fuera de la vista. Uno solo a la vez; cambiar de pista lo cierra | Ventana propia, desacoplable | Ventana propia con cabecera común: tamaño, enlazar, sidechain | — |
| **Ajustar** | Perillas de 30 px, valor solo en el tooltip. El EQ dibuja la curva pero no se toca | EQ: arrastrar el punto, rueda = ancho. Limiter: líneas arrastrables sobre el historial. Maximus: puntos de curva y cruces arrastrables | Compressor con medidor o gráfica de reducción | Pro-Q: arrastrar la curva crea banda, rueda = Q |
| **Comparar** | Nada. Ni A/B ni «apagar toda la cadena» | Segundo estado («spare state») y cambio con un clic | «Compare», copiar y pegar ajustes | A/B y «Copy» |
| **Apagar** | LED de 8×8 px. Hace clic. La cola vieja vuelve al encender | Encendido por hueco, automatizable | — | — |
| **Mover** | No se puede. Arrastrar el nombre no hace nada | Arrastrar el nombre, Mayús+rueda o «Move up / down» | Arrastrar | — |
| **Copiar a otra pista** | No se puede | Arrastrar «Save preset as…» a la otra pista | Opción+arrastrar | — |
| **Quitar** | Botón × de 18×18 px, pegado a la mezcla. Las automatizaciones quedan sueltas | «Delete» en el menú del hueco | — | — |
| **Automatizar** | Clic derecho en la perilla. Bien. La mezcla y el encendido, no. La perilla no dice que está automatizada | También el encendido del hueco | — | — |
| **Deshacer** | Ctrl+Z, un paso por gesto. Bien | — | — | Undo y redo propios |
| **Preajustes** | Solo Autotune | Flechas, menú y guardar, en todos | Anterior, siguiente, guardar por defecto, en todos | — |

«—» = no se comprobó, no «no lo tiene». Fuentes en §13.

---

## 4. (a) Carencias

Valor: 5 = lo nota un productor en cada sesión. Esfuerzo: S, M, L.

### 4.1 Fallos

#### PLG-01 · Las plantillas suenan solo mojadas; la voz llega un tiempo tarde · valor 5 · S

- **Dónde:** `insertEffect` escribe siempre `mix: 1` (`packages/core/src/model/templates.ts:81-98`).
- **Reggaetón** (278): el órgano está escrito a contratiempo (0,5 · 1,5 · 2,5 · 3,5) y suena en
  1 · 2 · 3 · 4. El delay a 1/8 lo corre medio tiempo y se pierde el contratiempo, que es la gracia.
- **Voz sobre beat** (310): una palmada grabada en el tiempo 0 sale en el tiempo 1. En su sitio hay
  silencio digital. Quien grabe con esa plantilla se oirá tarde y pensará que es su latencia.
- **Trap** (195): la campana sale solo por la reverb. Correlación con la seca, −0,27; con mezcla 0,2 sube a 0,98.
- **Prueba de que no es un gusto:** la cadena vocal de Orbit usa reverb al 8-18 % y delay al 14 %
  (`packages/ui/src/editors/mixer/vocal-chain.ts:176,191,206`) y los packs, 14-35 %
  (`packages/sound-library/src/pack-recipes.ts:538,650,992`). No hay ninguna nota que diga que las
  plantillas van al 100 % a propósito.
- **Qué hacer:** `insertEffect(…, mix)`. Voz 0,14; órgano 0,25; campana 0,20. La reverb de
  `VOICE_REVERB_TRACK` (312) se queda en 1: ahí llega por envío.
- **Hecho cuando:** un test renderiza las cuatro plantillas y el primer ataque de cada pista melódica cae a
  menos de 10 ms de su nota escrita.

#### PLG-02 · Los beats compuestos salen con la melodía al 100 % de reverb o delay · valor 5 · M

- **Dónde:** `effectSlot` escribe `mix: 1` (`packages/sound-library/src/composer/plan-commands.ts:124-133`)
  y `FxChoice` ni siquiera tiene el campo (`genres.ts:76-85`).
- **Medido:** trap, reggaetón, neoperreo, techno y rave, en 30 de 30 beats. Boom bap se libra. La
  correlación con la pista seca va de −0,35 a 0,13: no queda nada del original.
- **Techno:** la melodía sale 221 ms tarde a 136 BPM. Es medio tiempo exacto.
- **Ojo, no es cambiar un número.** Los EQ de cada género se afinaron oyendo ese sonido. `REVERB_NOTCH`
  (`genres.ts:314`) quita 10 dB en 3,9 kHz para tapar una resonancia de la propia reverb; con la señal seca
  delante, esa muesca haría un hoyo en el instrumento.
- **Qué hacer:** campo `mix?` en `FxChoice`; por defecto `defaultEffectMix(kind)`. Punto de partida:
  acordes 0,22, melodía 0,25, delays 0,20. Después, revisar `REVERB_NOTCH` y los `stereo` que lo rodean, y
  volver a pasar cada género por el banco de medidas y el crítico de sonido.
- **Hecho cuando:** la correlación con la seca pasa de 0,8 en los cinco géneros y el crítico da el visto
  bueno contra las referencias.

#### PLG-03 · Al insertar una reverb o un delay desaparece el sonido · valor 5 · S

- **Dónde:** `mix: 1` en `packages/ui/src/editors/mixer/Mixer.tsx:1212`,
  `packages/ui/src/editors/channel/FxTab.tsx:97` y en la herramienta `add_effect` de Claude
  (`packages/claude-bridge/src/executor.ts:1282`, `tools.ts:471`).
- **Medido** (caja sintética, §5 M3): reverb −4,3 dB y correlación 0 con el original; convolver, 0; delay,
  0; chorus, 0. Lo primero que hace el usuario es buscar una perilla de 18 px para arreglarlo.
- **Qué hacer:** `defaultEffectMix(kind)` en `packages/core/src/model/params.ts`: reverb, convolver y delay
  0,25; chorus 0,5; el resto 1. En una **pista de retorno** se queda en 1: la que recibe algún envío y no tiene
  ningún canal ni pista de Playlist asignados. Los proyectos guardados no cambian: `mix` ya está escrito en ellos.
- **Hecho cuando:** insertar una reverb baja el nivel de la pista 2,5 dB como mucho (es lo que quita la ley de
  mezcla a 0,25) y la correlación con la seca pasa de 0,9.

#### PLG-04 · Abrir un efecto no enseña nada · valor 5 · S

- **Medido**, lista de efectos visible con el Mixer a su tamaño de fábrica:

  | Pantalla | Ventana del Mixer | Lista visible | Contenido con el compresor abierto |
  |---|---|---|---|
  | 1920×1080 | 1656×440 | 129 px | 613 px |
  | 1366×768 | 1110×296 | **16 px** | 613 px |
  | 1280×720 | 1025×274 | **16 px** | 613 px |

- Al abrir el Orbit EQ, su editor (271×301 px) queda entero fuera de la vista y la lista no se desplaza.
- **Qué hacer:** lo resuelve la ventana (PLG-11). Si esta no sale en la misma versión: `scrollIntoView` al
  abrir, y con menos de 340 px de alto plegar el espectro y los cuatro huecos de entrada vacíos.
- **Hecho cuando:** a 1280×720, un clic en el nombre enseña el editor entero sin desplazar nada.

#### PLG-05 · El fader salta al agarrarlo por el pulgar · valor 5 · S

- **Dónde:** `.fader-thumb { pointer-events: none }` (`packages/ui/src/widgets/widgets.css:74`). El código
  pregunta si el clic cayó en el pulgar (`packages/ui/src/widgets/Fader.tsx:125`): con esa regla, nunca. Así
  que siempre va a «saltar a donde hiciste clic» (128).
- **Medido:** clic 5 px por debajo del centro del pulgar de «Hats» y el volumen pasa de 1 a 0,926 (−0,67 dB).
- **El test pasa** porque solo lee el texto del código (`packages/ui/test/widget-sliders.test.ts:94-98`).
- **Qué hacer:** función pura `thumbHit(y, pos, alto, altoPulgar)` con ±4 px de margen, y probar la función.
- **Hecho cuando:** pulsar y soltar en cualquier punto del pulgar no cambia el valor.

#### PLG-06 · Automatización, LFO y MIDI quedan apuntando al hueco, no al efecto · valor 4 · M

- **Dónde:** `ParamRef` guarda `trackIndex` y `slotIndex` (`packages/core/src/model/types.ts:255-257`).
- **Demostrado:** curva sobre el umbral del compresor. Quito el compresor, pongo una puerta en ese hueco y
  el editor de automatización pasa a decir «Bombo · Orbit Gate · Thresh». Con un LFO, la anchura de una
  reverb acabó moviendo la anchura del Orbit Stereo. Ningún aviso.
- **Qué hacer:** identidad por id de efecto. Diseño completo en §8. **Va antes que PLG-18.**

#### PLG-07 · Encender o apagar un efecto hace clic · valor 5 · M

- **Dónde:** `runSlots` salta el efecto apagado de un bloque al siguiente
  (`packages/engine/src/kernel-core.ts:2688`). El cambio de mezcla sí va en rampa (2695-2725); el
  encendido, no.
- **Medido** (§5 M1): el salto es de 8 a 538 veces el normal de la señal.
- **Con Autotune y Limiter chasquean las demás pistas.** Al apagarlos cambia la latencia y las líneas de
  compensación saltan de golpe (`PdcDelay`, 236-275). Medido (M8): con el efecto en una pista **en silencio**, la
  pista de al lado salta 152 veces lo normal. Comparar la voz con y sin Autotune mientras suena es de cada día.
- **Qué hacer:** tratar «apagado» como mezcla 0 y llegar en rampa de 4 bloques (10,7 ms a 48 kHz).
  `PdcDelay` funde entre la lectura vieja y la nueva durante esos bloques cuando cambia `delay`. Un efecto
  apagado desde el principio sigue sin tocar una muestra: el golden no se mueve.
- **Hecho cuando:** el salto al conmutar queda por debajo de 2 veces el normal en M1 y en M8.

#### PLG-08 · Al encender una reverb o un delay suena lo de antes · valor 3 · S

- **Medido:** apagado 3 s, en silencio; al encender, −9,8 dBFS (reverb) y −8,0 dBFS (delay con realimentación
  0,8). Es lo mismo que ya se arregló al silenciar pistas (02-H4), pero en el encendido del efecto.
- **Qué hacer:** `reset?()` en `EffectUnit` (poner a cero buffers y envolventes, sin crear nada) y llamarlo
  al terminar la rampa de apagado. Mismo sitio que PLG-07.

#### PLG-09 · Autotune en la entrada con mezcla parcial graba un filtro peine · valor 4 · S

- **Dónde:** `runInputChain` no retrasa la señal seca (`kernel-core.ts:4588-4613`). La cadena de inserts sí
  lo hace (`alignDry`, 3040).
- **Medido** (mezcla 0,5): en inserts, una copia de la voz a 240 muestras. En la entrada, **dos**: 0 y 240.
  Primer hueco en 100 Hz y otro cada 200 Hz. Con el Limiter, 0 y 64.
- **Se imprime en la toma.** No se arregla después.
- **Qué hacer:** `alignDry` con una línea por ruta y hueco, y la misma rampa de mezcla.
- **Hecho cuando:** el mismo test de M5 da una sola copia en la entrada.

#### PLG-25 · El Orbit Analizador no enseña nada · valor 3 · M

- Se inserta, se abre y dice «Sin parámetros.» (`Mixer.tsx:1039`). El efecto que existe para ver, no se ve.
- **Qué hacer:** espectro grande en su ventana (§6.4). Necesita el espectro de **su** hueco (PLG-13).

#### PLG-33 · Nova sin canal es un callejón · valor 2 · S

- La ventana solo muestra un párrafo. Falta un botón «Crear canal con Nova» que haga lo que el texto pide
  (`packages/ui/src/editors/nova/NovaPanel.tsx:82-97`).

### 4.2 Lo que falta para trabajar como en FL

| Id | Falta | Valor | Esf. | Evidencia | Diseño |
|---|---|---|---|---|---|
| PLG-11 | Ventana de plugin común | 5 | L | Un solo editor abierto (`Mixer.tsx:1146`), se cierra al cambiar de pista (1199-1204), panel de 220-300 px (`mixer.css:331-335`) | §6 |
| PLG-12 | EQ que se arrastra | 5 | M | `EqAnalyzer` no tiene ningún manejador de puntero (`Mixer.tsx:695-833`) | §6.4 |
| PLG-13 | Nivel, reducción y espectro por efecto | 5 | M | `MeterFrame` no los lleva (`protocol.ts:524-610`); la reducción es privada (`dsp/effects.ts:235`) | §7 |
| PLG-14 | Gráfica del compresor, limitador y puerta | 5 | M | Se ajusta el umbral a ciegas: ni entrada ni reducción a la vista | §6.4 |
| PLG-15 | Gráfica de los demás | 4 | L | 14 de 17 son solo perillas; el Analizador, ni eso | §6.4 |
| PLG-16 | Preajustes de efecto | 5 | L | Solo existe `autotune-presets.ts` | §9 |
| PLG-17 | A/B y «comparar la cadena entera» | 4 | S | Sin rastro en el código | §9.5 |
| PLG-18 | Mover, duplicar, copiar, pegar, reemplazar | 5 | M | El menú «⋯» tiene una sola entrada y solo en pistas (`Mixer.tsx:1358`) | §8 |
| PLG-19 | Guardar y cargar cadenas | 4 | M | Solo la cadena vocal, en código (`vocal-chain.ts`) | §9.4 |
| PLG-20 | Automatizar mezcla y encendido | 4 | M | La perilla de mezcla no lleva `paramRef` (`Mixer.tsx:1347`) | §8.5 |

### 4.3 Mejoras

#### PLG-10 · Las perillas de los efectos de canal recompilan el proyecto · valor 4 · S

- 25 pasos de arrastre: 0 recompilaciones en un insert, **16** en un efecto de canal. El mensaje ligero
  existe (`channelEffectParam`, `kernel-core.ts:1051`), pero solo lo envía un test.
- **Hacer:** cubrir `setChannelEffectParam` y `patchChannelEffect` en `engine-fast-path.ts:73-185`, y que el
  motor los aplique también al proyecto en cola, como hace con los inserts (991-1000).

#### PLG-21 · Ver y escribir el valor de una perilla; etiquetas en español · valor 5 · S

- El valor solo sale en el `title` (`packages/ui/src/widgets/Knob.tsx:197`). No se puede teclear.
- Las etiquetas se mezclan: «Thresh», «Damp», «Anchura», «LowF», «Medios», «MidF», «Downsmp».
- **Hacer:** propiedad `showValue`: etiqueta arriba (11 px), valor debajo (12 px, cifras tabulares). Doble
  clic en el valor = escribir. Acepta «2k», «-18», «1/8», «35%».
- Las etiquetas del núcleo no se tocan: son dato. Se traducen al pintar, en
  `packages/ui/src/editors/channel/param-labels.ts`, con el nombre en inglés en el tooltip. Umbral, Ratio,
  Ataque, Liberación, Codo, Ganancia · Frec. graves, Frec. medios, Frec. agudos, Corte grave, Corte agudo ·
  Tamaño, Amortiguación, Pre-delay · Muestreo · Mono por debajo de.

#### PLG-22 · Saber qué está automatizado · valor 4 · M

- Tras crear una curva sobre el umbral, la perilla se ve igual que antes. Se mueve sola y nadie dice por qué.
- **Hacer:** punto de 5 px en la perilla y en el nodo, color `--mod` (token nuevo), y aguja con el valor vivo
  (sale de `slotLive`, §7). Clic en el punto: abre la curva o el LFO.

#### PLG-23 · Lista de la cadena compacta, y una sola · valor 4 · M

- Gasta 14 filas (4 de entrada y 10 de inserts) aunque haya dos efectos. El Mixer y el Editor de canal la
  tienen escrita dos veces y ya difieren: el LED es azul en uno y verde en el otro.
- **Hacer:** un componente `FxChain` para los dos. Detalle en §6.6.

#### PLG-24 · Blancos de clic · valor 4 · S

- LED 8×8 px, × y ⋯ 18×18, mezcla 18×18. Apple pide 28×28 por defecto y 20×20 de mínimo en macOS.
- **Hacer:** zona de clic de 28×28 en todo control de la cadena, aunque el dibujo sea menor; × lejos de la
  mezcla (dentro de «⋯» o al pasar el ratón).

#### PLG-26 · Drive: menos alias y volumen igualado · valor 4 · M

- **Volumen:** con entrada a −12 dBFS, subir Drive de 0 a 0,4 sube 1,7 dB en Soft y **19 dB** en Hard; a
  Drive 0, Hard baja 12 dB y Fold 14 (§5 M4). Se elige «el que suena más fuerte», no el mejor.
- **Alias:** un tono de 7 kHz a Drive 0,8 deja una falsa nota en 1070 Hz a −11,9 dB. A 1 kHz es inaudible
  (−68 dB o menos). Afecta a eses y platos.
- **Hacer:** parámetros nuevos `quality` (×1 / ×4) y `autoLevel`, con defecto = lo de hoy y activados solo al
  insertar. Es el patrón de `truePeak` en el limitador: los proyectos viejos y el golden no cambian.

#### PLG-27 · Sidechain cómodo · valor 4 · M

- El selector lista 25 pistas, **incluida la propia** (`Mixer.tsx:1093-1122`). No hay filtro ni escucha.
- **Hacer:** quitar la propia; las que tienen sonido arriba, «Bombo» primero; HP/LP del detector; botón
  «Escuchar». Mismo control en el compresor, la puerta y el filtro. El gesto de un clic «Agacharse con el
  kick» es PRO-09, del informe 06.

#### PLG-28 · Parámetros que faltan · valor 4 · M

- **Delay:** milisegundos (1-1000) y tresillos; hoy solo 8 divisiones (`effects.ts:404`). FL Delay 3 tiene
  los dos. **Filter:** LFO a compás. **Gate:** retención, rango e histéresis. **Comp:** ganancia automática.
- Todos nuevos, con defecto = lo de hoy.

#### PLG-29 · Efectos que no existen · valor 5 · L

- **Recortador suave**: umbral y ganancia, con la curva arrastrable. FL lo trae de serie y se usa para el
  808 y los bombos. S.
- **Multibanda de una perilla**: tres bandas, compresión hacia arriba y hacia abajo. En FL, el Soundgoodizer
  es eso: una perilla y cuatro preajustes sobre Maximus. M.
- **De-esser** (5-9 kHz): 5 de 8 guías de voz lo piden. Es PRO-12 del informe 06; aquí solo su ventana. S.
- **Transitorios**: ataque y cuerpo, para cajas y bombos. S.

#### PLG-30 · Menú «+» · valor 4 · S

- 17 filas de texto iguales. **Hacer:** icono y una frase por efecto, «Recientes» arriba y estrella de
  favorito. La búsqueda encuentra también preajustes: «voz clara» + Intro inserta el EQ ya ajustado.

#### PLG-31 · El Autotune, en la ventana común · valor 4 · M

- Su panel Avanzado (620×852 px) tapa la pista de la que sale, y no tiene encendido, mezcla ni A/B. **Hacer:**
  mismo contenido bajo la cabecera común, 680×640, con desplazamiento interno.

#### PLG-32 · Pestaña Sonido · valor 3 · M

- Prisma: 43 perillas seguidas, con «Macro 1..8», cuando su ventana ya sabe sus nombres. Los instrumentos
  clásicos no tienen ningún preajuste (`ChannelEditor.tsx:168` solo ofrece el botón a Nova y Prisma).
- **Hacer:** agrupar por sección, macros con su nombre, envolvente dibujada, y preajustes con el formato de §9.
  Empezar por el 808.

#### PLG-34 · Plugins JS · valor 3 · M

- **Recargar sin reiniciar.** La guía dice «reinicia Orbit Studio» (`docs/PLUGINS.md:15`), pero
  `rescanPlugins()` existe (`packages/ui/src/state/plugins.ts:63`) y el motor ya rehace las unidades al
  registrar (`kernel-core.ts:1908-1960`). Falta el botón y vigilar la carpeta.
- **La guía promete automatización** (307 y 554) y la interfaz no la ofrece: `paramRef` va vacío. Y si se
  forzara, el valor llegaría de 0 a 1 sin escalar (`packages/core/src/model/paramref.ts:187-212`). Hace falta
  un registro de rangos por `pluginId` en core.
- **Documentar `options`**, que `plugin-parse.ts:111` ya admite.
- **La vista del plugin no recibe el ratón.** Añadir `pointer` al protocolo de `view-protocol.ts`.
- Con PLG-13, su nivel y espectro serían los de su hueco; hoy son los de la pista, como avisa la guía.

#### PLG-35 · Basura en el hilo de audio · valor 2 · S

- `new Float32Array(2048)` por cuadro para el Scope (`kernel-core.ts:4794`) y otro para el Autotune (4841),
  aunque el resto del cuadro se reutilice. Unos 190 KB/s estimados, sin perfilar. Reutilizar esos dos.

---

## 5. Medidas

**M1 · Clic al conmutar.** Seno de 100 Hz, −8 dBFS; el peor de 8 momentos.

| Efecto | Salto normal | Al apagar | Al encender |
|---|---:|---:|---:|
| EQ, +9 dB en graves | 0,0104 | 0,508 (×49) | 0,504 (×49) |
| Compresor −30 dB, 8:1 | 0,0006 | 0,335 (×538) | 0,302 (×485) |
| Drive 0,4 | 0,0280 | 0,216 (×8) | 0,798 (×29) |
| Reverb | 0,0022 | 0,554 (×248) | 0,365 (×163) |
| Delay | 0,0061 | 0,740 (×122) | 0,802 (×132) |
| Chorus | 0,0015 | 0,512 (×336) | 0,418 (×275) |
| Filtro LP 300 Hz | 0,0059 | 0,045 (×8) | 0,756 (×129) |
| Autotune | 0,0051 | 0,508 (×99) | 0,722 (×141) |
| Limiter | 0,0052 | 0,322 (×62) | 0,506 (×97) |

**M2 · Cola vieja.** Tono de 0,5 s, apagado mientras suena, 3 s de silencio, encendido: reverb −9,8 dBFS,
delay (realimentación 0,8) −8,0 dBFS.

**M3 · Recién insertado, sin tocar nada.** Caja sintética. Nivel frente a la seca y correlación con ella.

| Efecto | RMS | Pico | Correlación |
|---|---:|---:|---:|
| Reverb | −4,3 dB | −3,2 dB | 0,00 |
| Convolver | −0,3 dB | −1,5 dB | 0,00 |
| Delay | −8,8 dB | −3,3 dB | 0,00 |
| Chorus | −3,5 dB | +0,3 dB | 0,00 |
| Flanger | +2,6 dB | +6,3 dB | 0,73 |
| Phaser | +5,2 dB | +8,6 dB | 0,89 |
| Drive | −0,3 dB | −0,9 dB | 0,10 |
| Vinyl | −4,9 dB | −1,5 dB | 0,01 |
| Crush | −0,1 dB | 0,0 dB | 0,25 |

Aparte de la mezcla: el Phaser y el Flanger recién puestos suben 5 y 3 dB. Conviene bajarlos con `autoLevel`.

**M4 · Drive.** Nivel de salida frente a la entrada.

| Modo, Drive | −40 dBFS | −12 dBFS | −3 dBFS |
|---|---:|---:|---:|
| Soft 0 · 0,4 · 1 | +6,2 · +14,5 · +21,8 | +6,1 · +7,8 · +8,6 | +5,2 · −0,2 · −0,1 |
| Hard 0 · 0,4 · 1 | −12,0 · +8,5 · +15,9 | −12,0 · +7,2 · +8,4 | −12,0 · −0,4 · −0,1 |
| Fold 0 · 0,4 · 1 | −14,0 · +6,5 · +14,0 | −14,0 · +6,3 · +2,9 | −14,0 · −3,8 · −3,9 |

Peor alias, entrada a −12 dBFS: 1 kHz, −68 dB o menos; 3 kHz a Drive 0,8, −44,1 dB; 7 kHz a 0,4, −22,4 dB
en 1070 Hz; 7 kHz a 0,8, −11,9 dB.

**M5 · Mezcla 0,5 en un efecto con latencia.** Copias de la voz a la salida [muestras, ganancia].
Inserts: Autotune [240, 1], Limiter [64, 1]. Entrada: Autotune [0, 0,5] [240, 0,5]; Limiter [0, 0,5] [64, 0,5].

**M6 · Plantillas**, renderizadas sin el limitador del máster.

| | De fábrica | Con mezcla corregida |
|---|---|---|
| Reggaetón, ataques del órgano | 1,00 · 2,01 · 2,99 · 4,00 | mezcla 0: 0,50 · 1,50 · 2,49 · 3,49 |
| Voz sobre beat, palmada en 0: pico en 0-0,5 | −363,6 dBFS | mezcla 0,14: −5,7 dBFS |
| La misma: pico en 1-1,5 | −4,7 dBFS | −21,9 dBFS |
| Trap, campana: correlación con la seca | −0,27 | mezcla 0,2: 0,98 |

**M7 · Beats compuestos.** 30 semillas por género; la correlación, en 1 o 2 semillas por parte.

| Género | Qué va al 100 % | Beats | Correlación con la seca |
|---|---|---:|---:|
| Trap | melodía: reverb | 30/30 | −0,03 y −0,35 |
| Reggaetón | acordes y melodía: reverb | 30/30 | −0,03 y −0,04 |
| Neoperreo | acordes: reverb; melodía: delay + reverb | 30/30 | −0,04 y 0,13 |
| Techno | acordes: reverb; melodía: delay | 30/30 | −0,01 y −0,06 |
| Rave | melodía: reverb | 30/30 | −0,04 y −0,03 |
| Boom bap | nada | 0/30 | — |

**M8 · Clic en la pista de al lado.** El efecto, en la pista 1, en silencio. Un seno de 100 Hz en la pista 2.

| Efecto en la pista 1 | Salto normal en la 2 | Al apagar | Al encender |
|---|---:|---:|---:|
| Autotune | 0,0052 | 0,795 (×152) | 0,591 (×113) |
| Limiter | 0,0052 | 0,323 (×62) | 0,591 (×113) |
| EQ (sin latencia) | 0,0052 | 0,005 (×1) | 0,005 (×1) |

---

## 6. (b) La ventana de plugin

### 6.1 Cómo se comporta

- **Abrir:** clic en el nombre del efecto, en el Mixer o en el Editor de canal. Insertar un efecto la abre.
  Otro clic la cierra. Esc cierra la que tiene el foco.
- **Varias a la vez**, hasta 12. Al abrir la 13.ª se cierra la que lleva más tiempo sin tocarse.
- **Sigue al efecto, no a la pista.** Cambiar de pista no la cierra. Mover el efecto, tampoco: la clave es
  `slot.id`. Si alguien borra el efecto, la ventana se cierra con un aviso corto y «Deshacer».
- **Recuerda sitio y tamaño** por efecto en la sesión y por tipo entre sesiones (en ajustes, no en el
  proyecto). La primera vez sale al lado de la lista, sin taparla; las siguientes, 28 px en cascada.
- **Capa:** por encima de los editores (z desde 10) y por debajo de menús y avisos (4000). Banda 100-111, con orden
  propio.
- **No es un `WindowId`.** Esa unión es cerrada, con 21 ventanas fijas (`packages/ui/src/state/ui.ts:6,93-117`).
  Lleva su propio almacén. Sacarla a una ventana del sistema queda para una segunda fase.

### 6.2 El marco

```
┌──────────────────────────────────────────────────────────────────────────────┐
│  (●─) Orbit Comp [2 · Caja]   ◀ Voz pareja ▾ ▶   [A|B]  Mezcla 100 %   ⋯   × │ cabecera, 44
├──────────────────────────────────────────────────────────────────────────────┤
│ E │                                                                 │ S │ R  │
│ n │                                                                 │ a │ e  │
│ t │                         gráfica propia:                         │ l │ d  │ cuerpo, 180 o más
│ r │                      se toca y se arrastra                      │ i │ u  │
│ a │                                                                 │ d │ c  │
│ d │                                                                 │ a │ c  │
│ a │                                                                 │   │ .  │
├──────────────────────────────────────────────────────────────────────────────┤
│    Umbral       Ratio       Ataque     Liberación      Codo       Ganancia   │
│     (◔)          (◔)          (◔)          (◔)          (◔)          (◔)     │ pie, 84
│  −20,0 dB       3,0:1       8,0 ms       120 ms       8,0 dB      +4,0 dB    │
└──────────────────────────────────────────────────────────────────────────────┘
```

| Tamaño | Px | Efectos |
|---|---|---|
| S | 420×340 | Limiter, Gate, Crush, Stereo |
| M | 580×400 | Comp, Reverb, Convolver, Vinyl, Delay, Chorus, Flanger, Phaser, Drive, Filter, plugins JS |
| L | 780×500 | EQ, Analizador |
| Autotune | 680×640 | con desplazamiento interno |

Se puede cambiar el tamaño: mínimo 380×300, máximo 1000×700, nunca más alta que la ventana menos 80 px. Las
cuatro caben a 1280×720.

**Con menos de 560 px de ancho** la cabecera pasa a dos filas (44 + 34): arriba encendido, nombre, ⋯ y ×;
abajo preajuste, A/B y mezcla. Con *container queries*, que el repo ya usa en el Piano Roll y Prisma.

**Medidas de los controles:** interruptor 36×22; flechas, ⋯ y × 28×28; A|B 56×26; perilla 40; etiqueta 11 px;
valor 12 px con cifras tabulares. Tipografía de la interfaz, nunca monoespaciada.

**Lo que la hace sentir iOS**, dentro de lo que `docs/THEMING.md` permite:

- interruptor deslizante en vez de LED; segmentado para 2-4 opciones (Soft/Hard/Fold, LP/HP/BP, etapas);
- burbuja con el valor junto al dedo mientras se arrastra un nodo, y desaparece al soltar;
- imán suave de 3 px en los valores que se buscan: 0 dB, divisiones del compás, 100 %;
- la curva se transforma en 120 ms al cambiar de preajuste o de A a B (es dibujo, no la ventana);
- la ventana entra solo con opacidad, como manda el tema; con «animaciones: no», nada se anima.

**Tokens nuevos** en `packages/ui/src/theme/tokens.css`, literales y para los tres temas: `--mod`,
`--plot-bg`, `--plot-grid`, `--plot-in`, `--plot-out`, `--plot-gr`, `--plot-node`, `--plot-node-off`. Van en
`theme/`, así que la regla 4 no necesita otra excepción.

### 6.3 La cabecera, de izquierda a derecha

| Control | Hace |
|---|---|
| Interruptor | Enciende o apaga, sin clic (PLG-07). Clic derecho: automatizar |
| Nombre | «Orbit Comp». Arrastrarlo mueve la ventana |
| Chip «2 · Caja» | Dónde vive. Clic: selecciona esa pista. En entrada: «Entrada · Voz» |
| ◀ preajuste ▶ | Anterior y siguiente. El nombre abre la lista con buscador, etiquetas y «Guardar…». Un punto junto al nombre = cambiado desde que se cargó |
| A \| B | Conmuta. «Copiar A a B» está en ⋯; doble clic hace lo mismo desde el lado activo |
| Mezcla | Valor a la vista. Automatizable (PLG-20) |
| ⋯ | Copiar · Pegar ajustes · Duplicar · Reemplazar por… · Mover a la entrada · Guardar como inicial · Restablecer · Quitar |
| × | Cierra la ventana. **No** quita el efecto |

**Medidores laterales:** entrada, salida y, en los tres de dinámica, reducción. Pico con retención de 1 s;
clic los pone a cero.

### 6.4 La gráfica de cada efecto

**Gestos comunes.** Arrastrar mueve los dos valores del nodo en un solo paso de deshacer. Mayús, 6 veces más
fino, como en las perillas. Alt bloquea el eje. La rueda mueve el tercer valor. Doble clic, a su defecto. Clic
derecho, el menú de automatización, LFO y MIDI de cada valor. Clic en vacío agarra el nodo más cercano.

| # | Efecto | Qué se dibuja | Qué se arrastra | Rueda | Del motor (§7) |
|---|---|---|---|---|---|
| 1 | **EQ** | Curva de 20 Hz a 20 kHz. Espectro de antes (relleno tenue) y de después (línea). Escala ±6, ±12 o ±18 dB | Cinco nodos. HP y LP: frecuencia. Graves, Medios, Agudos: frecuencia y ganancia. HP o LP en su extremo = apagado, nodo hueco | Medios: Q | espectro antes y después |
| 2 | **Comp** | Izquierda, curva de entrada a salida con un punto que baila. Derecha, 4 s de entrada, salida y reducción | Umbral (línea o nodo), ratio (extremo de la curva), ganancia (la curva entera, arriba y abajo) | Codo | puntos: entrada, salida, ganancia |
| 3 | **Limiter** | 4 s de entrada y salida, reducción desde arriba, cifra de reducción máxima | Techo y ganancia (dos líneas) | Liberación | puntos |
| 4 | **Reverb** | La caída en el tiempo: golpe, hueco del pre-delay, cola. Encima, la cola de agudos | Inicio de la cola: pre-delay. Final: tamaño. Cola de agudos: amortiguación | Anchura | niveles |
| 5 | **Convolver** | La envolvente real del impulso | Final: caída. Inicio: pre-delay. Cuerpo: tamaño. Se rehace al soltar: esos tres no se automatizan | Amortiguación | niveles |
| 6 | **Vinyl** | La deriva de velocidad en cents, 2 s, y los chasquidos como puntos | Nodo Deriva: flutter y wow. Nodo Polvo: ruido y chasquidos. Línea de tono | Tono | niveles |
| 7 | **Delay** | Repeticiones sobre la rejilla del compás, izquierda arriba y derecha abajo; más oscuras según el filtro | Primera repetición: división, con imán. Altura de la segunda: realimentación | Filtro | niveles |
| 8 | **Chorus** | Las voces como líneas que ondulan a su velocidad real | Plano velocidad × profundidad | Voces, 2 a 6 | niveles |
| 9 | **Flanger** | El peine moviéndose sobre la frecuencia | Plano velocidad × profundidad | Realimentación | niveles |
| 10 | **Phaser** | Las muescas moviéndose | Plano velocidad × profundidad. Etapas 2·4·6·8 en segmentado | Realimentación | niveles |
| 11 | **Drive** | Curva de entrada a salida, con el nivel actual iluminado sobre ella | Vertical: drive. Borde derecho: salida. Franja inferior: tono. Soft/Hard/Fold en segmentado | Mezcla | puntos |
| 12 | **Crush** | Una onda convertida en escalera. Texto: «8 bits · 12 kHz» | Ancho del escalón: muestreo. Alto: bits | — | niveles |
| 13 | **Filter** | Respuesta con el recorrido del LFO y de la envolvente sombreado, y el corte de ahora | Nodo: corte y resonancia. Borde de la banda: cantidad de LFO. LP/HP/BP en segmentado | Envolvente | corte vivo, espectro después |
| 14 | **Gate** | 4 s de nivel; lo que la puerta calla, en gris | Umbral. Pendientes de entrada y salida: ataque y liberación | Liberación | puntos |
| 15 | **Stereo** | Abanico con la nube de la señal, y correlación de −1 a +1 | Abrir el abanico: anchura. Altura: ganancia. Franja: mono por debajo de | — | salida estéreo |
| 16 | **Analizador** | Espectro a toda la ventana, pico retenido, congelar, pendiente 0 / 3 / 4,5 dB por octava. Cursor con frecuencia, nota y nivel | El cursor. No cambia el sonido | Zoom | espectro después |
| 17 | **Autotune** | Lo de hoy: tono de entrada, destino y salida, y el teclado de la escala | Lo de hoy | — | ya existe (`watchTune`) |
| + | **Plugin JS** | Su propia vista si la trae; si no, solo perillas | Lo que decida el plugin (PLG-34) | — | nivel y espectro de su hueco |

**Notas para quien las construya**

- **EQ:** la respuesta ya está escrita (`eqStages` y `biquadDb`, `Mixer.tsx:664-694`). Moverla, no rehacerla. HP
  apagado hasta 22 Hz y LP desde 19 500, como en el motor (`dsp/effects.ts:88-89`). La burbuja del nodo:
  «Medios · 2,8 kHz (Fa7) · −3,0 dB · Q 1,1».
- **Reverb:** el tiempo de caída sale de los peines del motor: `RT60 = 3·D / (sr · −log10(0,7 + 0,28·tamaño))`,
  con D el retardo medio de los ocho (`dsp/reverb.ts:3,132`). Con el tamaño de fábrica, unos 1,5 s. Calculado,
  no medido.
- **Que el dibujo no mienta:** cada curva es una función pura en `plugin-window/curves/` y su test la compara con la
  respuesta medida de la unidad real, a ±0,1 dB. Si alguien cambia el DSP y olvida el dibujo, falla.
- **Capas:** espectro e historial en `<canvas>` (`TokenCache`, `SpectrumGate`, ya existentes); curva y nodos en SVG
  encima, para que cada nodo sea accesible.
- **Reposo:** sin bloque nuevo y sin cambios, no se repinta. Ventana tapada o minimizada, tampoco.

### 6.5 El pie

Hasta 9 perillas de 40 px, columnas de 84. Mismo orden que `EFFECT_PARAMS`. Lo que es opción va en segmentado
dentro del cuerpo. Con más de 9, fila «Avanzado» plegada. La perilla y su nodo son el mismo valor: mover uno
mueve el otro y se encienden los dos al pasar el ratón.

### 6.6 La lista de la cadena

- **Solo filas ocupadas**, de 32 px, y al final «Añadir efecto». «Entrada» plegada si está vacía. Dos efectos
  pasan de 14 filas a 3.
- **Fila:** asa de arrastre · interruptor · nombre · reducción en miniatura (24×4, solo en dinámica) · mezcla ·
  ⋯. La fila activa, la que tiene ventana con foco, va rellena.
- **Arrastrar** mueve; con Alt, copia. Se puede soltar en otra tira del Mixer. Una línea marca el sitio.
- **Cabecera de la cadena:** interruptor de toda la cadena, para oír la pista con y sin efectos, y ⋯ con copiar
  cadena, pegar cadena, guardar cadena y vaciar.
- **Teclado:** flechas recorren, Intro abre, Espacio enciende o apaga, Alt+flechas mueven, Supr quita, Ctrl+C y
  Ctrl+V.
- Los huecos numerados no desaparecen del modelo: siguen siendo 10, 4 y 4. Solo dejan de ocupar pantalla.

### 6.7 Teclado y lector de pantalla

- Cada nodo es `role="slider"` con `aria-label` («Medios») y `aria-valuetext` («2,8 kilohercios, menos 3
  decibelios»). Tab los recorre; ←→ frecuencia, ↑↓ ganancia, RePág y AvPág el tercer valor, Supr su defecto.
- El foco se ve con `--focus-halo`. Al cerrar, vuelve a la fila de la que salió.

### 6.8 Archivos

```
packages/ui/src/plugin-window/
  window-store.ts     abiertas, orden, sitio, tamaño          puro, con test
  address.ts          slotId → cadena y hueco de hoy          puro, con test
  ab.ts               estado A/B                              puro, con test
  specs.ts            por efecto: tamaño, nodos, pie          datos; test: están los 17
  plot/               ejes log y dB, nodos, historial, imán   puro, con test
  curves/             respuesta de cada efecto                puro; test contra la unidad real
  PluginWindow.tsx    marco, cabecera, pie
  PresetBar.tsx       flechas, lista, buscador
  bodies/*.tsx        una gráfica por familia
  plugin-window.css
packages/ui/src/editors/fx-chain/FxChain.tsx    la lista única, para Mixer y canal
```

---

## 7. (c) Lo que el motor no publica

### 7.1 Qué hay y qué falta

| Dato | Lo necesita | Hoy |
|---|---|---|
| Reducción de ganancia | Comp, Limiter, Gate, mini-medidor | Vive en un campo privado (`dsp/effects.ts:235`). No sale |
| Nivel de entrada y salida por hueco | Todos | Solo pico y RMS por **pista**, después del fader |
| Espectro antes y después | EQ, Filter, Analizador | Un solo tap para toda la app, por pista, mono y después del fader (`kernel-core.ts:4406-4411`). El EQ y el Scope se lo turnan: manda el último que lo pide (`scope-owner.ts`) |
| Salida estéreo | Stereo | No. El tap suma L y R |
| Valor vivo de un parámetro | Perillas y nodos automatizados | El motor lo escribe en `slot.params` (3135, 3145, 3294, 3304) y no lo cuenta |
| Corte real del filtro | Filter | No. Se calcula dentro de la unidad |

Consecuencia de hoy: el espectro que se ve dentro del EQ es el de la pista **después de toda la cadena y del
fader**, no el del EQ.

**El molde ya existe:** `watchTune` (`protocol.ts:496`). Un mensaje con el id, un anillo preasignado y los puntos nuevos
en cada cuadro. Sus límites: vigila un solo efecto y solo si es un Autotune. `watchSlots` es lo mismo para cualquiera.

### 7.2 El mensaje y el cuadro

```ts
// UI → motor. Hasta 4 huecos; como mucho uno con tap.
| { type: 'watchSlots'; slots: { slotId: string; tap: 0 | 1 | 2 }[] }
//   0 niveles · 1 antes y después, mono · 2 salida estéreo

// Motor → UI, dentro de MeterFrame. Ausentes si no se vigila nada.
/** 4 huecos × 16 puntos × [picoEntrada, picoSalida, gananciaMín, auxiliar]. */
slotPoints?: Float32Array;      // 256
/** Puntos nuevos desde el cuadro anterior (los mismos para todos los huecos). */
slotPointCount?: number;
/** 4 × 32 valores vivos, en el orden de los parámetros del efecto. */
slotLive?: Float32Array;        // 128
slotTapA?: Float32Array;        // 2048: antes, o L
slotTapB?: Float32Array;        // 2048: después, o R
```

Un punto por bloque de 128 muestras: 375 por segundo a 48 kHz, 2,7 ms de resolución. Un ataque de 1 ms no se ve
entero, pero su efecto sí, porque se manda la ganancia **mínima** del bloque.

`gananciaMín` es lineal: 1 = sin reducción. `auxiliar` depende del efecto; en Filter, el corte en Hz.

### 7.3 Cómo, sin reservar memoria en el hilo de audio

1. **Reservar una vez.** Los cuatro arrays y los dos anillos de 2048 se crean en el constructor de `KernelCore`.
2. **Resolver fuera de `process()`.** Al llegar `watchSlots` o un proyecto nuevo se busca cada `slotId` y se
   guarda la **referencia** al hueco compilado, como hace `resolveWatch` con el Autotune (3570). Dentro del bloque
   se comparan punteros: cuatro comparaciones por hueco y ningún acceso por texto.
3. **Medir en `runSlots`** (2680-2732) y en `runInputChain` (4588): pico antes de `unit.process`, pico después de
   mezclar. Con el efecto apagado también se mide: entrada = salida, ganancia 1. Hoy el `continue` de la línea 2688
   se lo saltaría.
4. **La reducción la dice la unidad:**

   ```ts
   interface EffectUnit {
     /** Escribe [gananciaMín, auxiliar] del último bloque en `out[at…]`. No crea nada. */
     readMeter?(out: Float64Array, at: number): void;
   }
   ```

   Cada unidad guarda su mínimo en un `Float64Array` propio, no en un campo suelto: un número con decimales que
   salta entre funciones se empaqueta y es basura (el repo ya lo midió en `slotMix`). Es una comparación por
   muestra que no toca el audio, así que el golden no se mueve.
5. **Los valores vivos** se leen de `slot.params` al montar el cuadro, no en cada bloque.
6. **El cuadro reutiliza sus arrays.** `postMessage` ya copia. Aplicar lo mismo al Scope y al Autotune (PLG-35).
7. **La FFT, en la interfaz**, con `SpectrumAnalyzer`, como ahora. Sin SharedArrayBuffer: está decidido.

### 7.4 Quién vigila

`packages/ui/src/state/slot-watch.ts`, por préstamo, igual que `scope-owner.ts`: cada ventana pide lo suyo, las
cuatro últimas tocadas tienen niveles y solo la que tiene el foco tiene espectro. Al cerrar la última se apaga.

### 7.5 Coste estimado, sin medir

- Con 4 huecos: unas 770 000 operaciones simples por segundo. Del orden de una voz de sintetizador, o menos.
- Datos: 36 KB/s con niveles; 420 KB/s con espectro. Hoy el Scope manda 190.

### 7.6 Pruebas

- Ampliar `packages/engine/test/alloc-dsp-heap-v1.test.ts`: 4 vigilados con tap, sin crecimiento.
- Compresor con una señal constante 10 dB sobre el umbral, 4:1 y codo 0: el punto dice −7,5 dB, a ±0,1.
- Golden idéntico con y sin `watchSlots`.
- Quitar el efecto vigilado: el cuadro deja de llevarlo y no falla.

---

## 8. (d) Comandos del bus

### 8.1 El problema

Todo apunta por número: pista 1, hueco 0. Lo usan los clips de automatización, los LFO, el MIDI aprendido y los
propios comandos. Si se mueve un efecto, todos siguen mirando al hueco. Por eso reordenar no se puede añadir sin
más: rompería lo que ya está escrito.

El motor no tiene ese problema: guarda las unidades por `slot.id` y las conserva mientras el id exista
(`kernel-core.ts:1247-1270`). Mover un efecto **no** corta su cola.

### 8.2 La solución: el id manda y el número es una pista

```ts
| { kind: 'effect'; trackIndex: number; slotIndex: number; slotId?: Id; param: string }
| { kind: 'channelFx'; channelId: Id; slotIndex: number; slotId?: Id; param: string }
```

`resolveSlot(ref, project)`, nuevo, en `packages/core/src/model/slot-ref.ts`:

1. Sin `slotId` (archivo o cliente viejo): el número, como hoy.
2. El hueco que dice el número tiene ese id: es ese. Caso normal, sin buscar.
3. Se busca el id en inserts, entradas y canales. Está: es ese, aunque haya cambiado de pista.
4. No está: **sin destino**.

**Quién hay que tocar**, y no es mucho: `paramref.ts` (90, 92, 107, 117, 165, 173, 262, 346-362),
`packages/engine/src/compile.ts` (150, 159) y `hasLfoOnInsert` (`engine-fast-path.ts:207`). `paramRefKey` pasa a usar el
id resuelto: de ella cuelgan la fusión del undo, el registro de perillas y el MIDI aprendido. Lo crean `Mixer.tsx:1088`, `FxTab.tsx:350`,
`autotune-actions.ts:117-119`, `AutomationEditor.tsx:231` y `executor.ts:1524`.

**Migración:** al cargar, `packages/core/src/format.ts` rellena el `slotId` que falte con el efecto que hoy ocupa el
hueco. Es aditivo, como `lfos` o `sections`: no sube `formatVersion`. Al guardar se refresca el número desde el id,
así una versión anterior abre el archivo y suena igual.

**Sin destino** se ve: el clip sale rayado con «Sin destino» y un botón «Reasignar…». El compilador lo omite. Al
deshacer el borrado vuelve a conectarse solo, porque el id es el mismo.

### 8.3 Los comandos

Solo hace falta **uno nuevo**. Lo demás son lotes de los que ya hay, y un lote ya sabe deshacerse.

```ts
type ChainRef =
  | { chain: 'insert' | 'input'; trackIndex: number }
  | { chain: 'channel'; channelId: Id };

| { type: 'moveEffect'; at: ChainRef; from: number; to: number; slotId: Id }
```

Saca el hueco `from` y lo mete en `to`; los de en medio se corren uno. La longitud no cambia.

| Acción | Comandos | Inverso | Pasos de deshacer |
|---|---|---|---:|
| **Mover en la cadena** | `moveEffect {at, from, to, slotId}` | `moveEffect {at, from: to, to: from, slotId}` | 1 |
| **Mover a otra pista, canal o entrada** | lote: `setEffect(…, null)` + `setEffect(…, slot)` con el **mismo id** | el del lote, como ya hace `moveEffectToInput` (`commands.ts:1593`) | 1 |
| **Duplicar** | lote: `setEffect` con id nuevo en el primer hueco libre + `moveEffect` a su lado | el del lote | 1 |
| **Copiar** | ninguno: al portapapeles interno, con el formato de §9.4 | — | 0 |
| **Pegar ajustes** (mismo tipo) | lote: `setEffectParam` de lo que cambia + `patchEffect {mix}` | el del lote | 1 |
| **Pegar cadena: añadir** | lote de `setEffect` en huecos libres, ids nuevos. Si no caben, se dice cuántos y no se pega ninguno | el del lote | 1 |
| **Pegar cadena: reemplazar** | lote de `setEffect` en los 10 huecos | el del lote | 1 |
| **Aplicar preajuste, A/B, restablecer** | lote: `setEffectParam` de lo que cambia + `patchEffect {mix}` | el del lote | 1 |
| **Reemplazar por otro efecto** | `setEffect` con id nuevo en el mismo hueco; conserva encendido | `setEffect` con el anterior | 1 |
| **Vaciar o apagar toda la cadena** | lote de `setEffect(null)` o de `patchEffect {enabled}` | el del lote | 1 |

Reglas:

- **Un efecto pegado o duplicado lleva id nuevo, siempre.** Dos con el mismo id compartirían la unidad del motor.
- **El sidechain** se conserva al duplicar o mover en el mismo proyecto. Al pegar en otro proyecto o desde un
  archivo, se quita y se avisa: allí la pista 1 es otra cosa.
- **`slotId?` también en `setEffectParam`, `patchEffect` y sus variantes** de entrada y canal. Si el hueco ya no
  tiene ese id, se busca en la misma cadena; si no está, el comando no hace nada y su inverso tampoco. Es lo que ya
  hace `patchSend` (`commands.ts:1496-1512`).

### 8.4 Colaboración

- **Mover mientras otro gira una perilla:** con `slotId`, el giro llega al efecto bueno. Sin él, caería en el
  vecino.
- **Los dos mueven a la vez:** se aplican en el orden de la sala y el resultado es el mismo para los dos. Si
  `from` ya no tiene ese id, se busca y se mueve desde donde esté.
- **Uno mueve y otro borra:** gana el borrado; el movimiento no hace nada.
- **Mover entre pistas** lleva el efecto entero en el lote. Un giro de perilla del otro en ese mismo instante se
  pierde. Es raro y no justifica un segundo comando nuevo.
- **`commute.ts`:** las claves van por número (59-69). Dos giros del mismo efecto, antes y después de moverlo, darían
  claves distintas y se tomarían por independientes. Con `slotId` se emiten las dos, número e id, y las comprobaciones
  de 105-115 miran el hueco resuelto. `moveEffect` se deja fuera de la lista: va por el camino general, que es correcto,
  solo más lento.
- **Salas con versiones distintas.** Aquí hay riesgo de verdad:
  - Un servidor viejo **rechaza** el tipo desconocido (`apps/server/src/room-roles.ts`, vía `commandProblem`).
  - Un cliente viejo lo **ignora con un aviso en consola** (`packages/collab/src/command-log.ts:786-792`) y su
    proyecto queda distinto sin que nadie lo sepa.
  - **Solución:** la presencia publica `cmd: 2`. Si alguien de la sala o el servidor no lo trae, «mover» sale como
    lote de `setEffect`, que todos entienden. Se pierde finura, no coherencia.
- **Campos de más no molestan:** el validador actual los deja pasar en entidades y comandos; solo los `patch` son
  estrictos (`entity-schema.ts:290-372`).
- **Dónde darlo de alta:** `FORMAS` en `command-schema.ts:29`, `entity-schema.ts`, `roles.ts:121-132` (mover en el
  máster exige permiso de máster), las etiquetas del historial en `store.ts` y `diff.ts`.

### 8.5 Automatización, LFO y MIDI: qué pasa en cada caso

| Acción | Curva, LFO o mando MIDI |
|---|---|
| Mover en la cadena | Lo sigue |
| Mover a otra pista o a un canal | Lo sigue |
| Mover a la entrada | Queda en espera: la entrada no se automatiza. Vuelve al sacarlo |
| Quitar | «Sin destino». Deshacer lo reconecta |
| Reemplazar | «Sin destino»: es otro efecto |
| Duplicar o pegar | Se quedan con el original. La copia nace sin curvas |
| Aplicar preajuste | La curva sigue mandando mientras suena; el preajuste fija el valor de base |

**Mezcla y encendido** (PLG-20): `param: '$mix'` y `param: '$enabled'`. El texto es libre en el validador, así que un
cliente viejo no lo rechaza: lo escribe como un parámetro que ningún efecto lee. En el motor, el destino
compilado lleva un código (0 parámetro, 1 mezcla, 2 encendido). La mezcla usa la rampa que ya existe, y el
encendido, la de PLG-07.

**MIDI aprendido** vive en ajustes, por número. Mismo `slotId`. Si el proyecto abierto no tiene ese id, vale el
número: es lo que espera quien usa el mismo mando en todos sus proyectos.

### 8.6 El camino rápido

Un preajuste son hasta 9 parámetros y una mezcla. Hoy `engine-fast-path.ts` acepta lotes solo de `setEffectParam`.
Hay que admitir también `patchEffect` dentro del lote y los efectos de canal (PLG-10). Entonces pasar preajustes
con ▶ mientras suena no recompila nada. `moveEffect` sí recompila; es un gesto suelto.

### 8.7 Pruebas

- Propiedad: para toda pareja `from`, `to`, aplicar y deshacer devuelve el proyecto idéntico.
- Dos réplicas, mil órdenes al azar de mover, girar, quitar y deshacer: acaban iguales.
- Mover una reverb mientras suena su cola: la cola sigue. Comparar con el render sin mover.
- `.orbit` de la v3.24 con curvas y LFO: carga, guarda y suena bit a bit igual.

---

## 9. (e) Preajustes

### 9.1 Formato de un efecto

```json
{
  "format": "orbit-fx-preset",
  "v": 1,
  "id": "comp-voz-pareja",
  "kind": "compressor",
  "name": "Voz pareja",
  "tags": ["voz", "rap"],
  "why": "Sujeta los picos sin que se oiga el bombeo.",
  "params": { "threshold": -20, "ratio": 3, "attack": 0.008, "release": 0.12, "knee": 8, "makeup": 4 },
  "mix": 1
}
```

- `kind: "plugin"` exige `pluginId`. `mix` es opcional; sin él, la mezcla no se toca.
- Los de fábrica llevan `name` y `why` con `tr()`. Los del usuario, texto tal cual.

### 9.2 Reglas al aplicarlo

1. **Completo:** lo que el preajuste no diga va al valor de fábrica del efecto. Así suena igual venga de donde
   venga.
2. **Nunca toca el contexto:** `sidechainSource`, `midiSource`, el encendido y, en el Autotune, tónica, escala,
   notas, voz, MIDI y modo. Esa lista ya existe (`AUTOTUNE_CONTEXT_KEYS`, `autotune-presets.ts:52`). Se
   generaliza a una tabla por efecto.
3. **Saneado:** claves que el efecto no tiene, fuera; números fuera de rango, al límite; opciones, a entero; lo que
   no sea un número finito, al valor de fábrica. Igual al leer de disco, del portapapeles o de Claude.
4. **Un paso de deshacer** y solo con lo que cambia, como `presetCommand` del Autotune.

`matchPreset(params)` dice cuál está puesto, con tolerancia, para pintar el nombre y el punto de «cambiado».

### 9.3 Los de fábrica

En `packages/core/src/model/effect-presets.ts`, con el patrón de `autotune-presets.ts`. Son 69 candidatos. **Son
puntos de partida: no se han validado de oído.** Antes de entregarlos: medir que ninguno sube más de 1,5 dB el
nivel (salvo Limiter) y pasarlos por el crítico de sonido con material de cada género.

| Efecto | Preajustes (valores en el orden de `EFFECT_PARAMS`; entre paréntesis, la mezcla si no es 1) |
|---|---|
| **Comp** | Voz pareja −20 · 3 · 8 ms · 120 ms · 8 · +4 — Voz al frente −26 · 5 · 3 ms · 70 ms · 6 · +8 — 808 firme −14 · 4 · 30 ms · 120 ms · 4 · +3 — Batería con golpe −18 · 4 · 30 ms · 80 ms · 3 · +4 — Pegamento −12 · 2 · 30 ms · 300 ms · 10 · +1,5 — Paralela −38 · 12 · 1 ms · 60 ms · 0 · +14 (0,35) — Bombeo −30 · 8 · 1 ms · 180 ms · 2 · 0, pide sidechain |
| **Limiter** | Red de seguridad 0 · −1 · 50 ms · TP — Empujón +3 · −1 · 80 ms · TP — Fuerte +6 · −1 · 50 ms · TP — Batería al límite +4 · −0,5 · 30 ms — 808 pegado +5 · −1 · 100 ms |
| **EQ** | Voz clara HP 90, −2,5 en 220, +1,5 en 3,5k, +2 en 10k — Teléfono HP 450, +6 en 1,5k, LP 3,2k — 808 sin barro HP 28, +2 en 55, −3,5 en 280 — Caja con cuerpo HP 100, +2 en 190, −2,5 en 500, +2,5 en 7k — Platos sin filo HP 400, −2 en 3,2k, −3 en 9k — Hueco para la voz −3 en 3k, Q 0,8 — Sample oscuro +1,5 en 120, −3 en 5k, LP 6k |
| **Reverb** | Voz corta 0,35 · 0,55 · 0,9 · 20 ms (0,12) — Voz amplia 0,65 · 0,45 · 1 · 40 ms (0,18) — Caja 0,4 · 0,35 · 1 · 10 ms (0,22) — Cuarto oscuro 0,6 · 0,8 · 1 · 30 ms (0,25) — Nave 0,9 · 0,6 · 1 · 50 ms (0,3) — Retorno 0,6 · 0,5 · 1 · 30 ms (1) |
| **Convolver** | Cuarto 0,25 · 0,5 s · 0,5 · 5 ms · 0,8 (0,2) — Sala 0,5 · 1,4 s · 0,45 · 20 ms · 1 (0,25) — Placa 0,4 · 2 s · 0,25 · 10 ms · 1 (0,22) — Catedral 1 · 5 s · 0,5 · 40 ms · 1 (0,3) |
| **Delay** | Rebote 1/8 · 0,25 · sí · 3k (0,14) — Perreo 1/8 con puntillo · 0,3 · sí · 3,5k (0,16) — Voz a 1/4 · 0,25 · no · 2,8k (0,14) — Final de frase 1/2 · 0,45 · sí · 2,2k (0,2) — Dub 1/8 con puntillo · 0,7 · sí · 1,5k (0,28) |
| **Chorus** | Ancho suave 0,4 · 0,35 · 3 (0,35) — Guitarra noventera 0,8 · 0,45 · 2 (0,5) — Pad grande 0,25 · 0,6 · 6 (0,5) — Voz doble 0,6 · 0,2 · 3 (0,3) |
| **Flanger** | Avión 0,08 · 0,9 · 0,7 — Metal 0,3 · 0,4 · 0,85 — Leve 0,2 · 0,3 · 0,2 |
| **Phaser** | Teclas setenteras 0,5 · 0,7 · 4 · 0,2 — Lento y hondo 0,1 · 0,9 · 6 · 0,5 — Nervioso 3 · 0,5 · 4 · 0,3 |
| **Drive** | 808 en el móvil 0,35 · 6k · Soft · 0,8 (0,6) — Filo de voz 0,15 · 6k · Soft · 0,9 (0,5) — Batería sucia 0,5 · 9k · Hard · 0,7 (0,35) — Bombo rave 0,7 · 5k · Soft · 0,7 — Ácido 0,45 · 7k · Fold · 0,7 (0,5) |
| **Crush** | Caja de 12 bits 12 · 2 — Casete 10 · 3 (0,6) — Consola 8 · 6 — Roto 4 · 12 (0,5) |
| **Vinyl** | Polvo 0,2 · 0,15 · 0,15 · 0,1 · 11k — Disco viejo 0,55 · 0,4 · 0,5 · 0,35 · 6k — Cinta 0 · 0,2 · 0,3 · 0,45 · 9k — Radio 0,3 · 0,5 · 0,2 · 0,2 · 3,5k |
| **Filter** | Bajo el agua LP 500 · 0,3 — Barrido lento LP 900 · 0,5 · 0,12 Hz · 0,6 — Wah BP 900 · 0,6, envolvente 0,6 — Solo aire HP 3k · 0,2 — Ácido LP 400 · 0,75, envolvente 0,5 |
| **Gate** | Voz en el cuarto −45 · 2 ms · 200 ms — Caja seca −28 · 0,5 ms · 60 ms — Respiros fuera −38 · 3 ms · 120 ms |
| **Stereo** | Graves al centro 1 · 1 · 110 — Algo más ancho 1,25 · 1 · 150 — Pad abierto 1,5 · 0,95 · 200 — Escuchar en mono 0 · 1 · 0 |
| **Autotune** | Los que ya hay |
| **Analizador** | Ninguno: no cambia el sonido |

Las salidas del Drive hay que volver a ajustarlas cuando exista `autoLevel` (PLG-26).

### 9.4 Cadenas y archivos del usuario

```json
{
  "format": "orbit-fx-chain",
  "v": 1,
  "name": "Bus de batería",
  "tags": ["batería"],
  "slots": [
    { "kind": "eq", "enabled": true, "mix": 1, "params": {} },
    { "kind": "compressor", "enabled": true, "mix": 1, "params": {}, "wantsSidechain": true }
  ]
}
```

- Es también lo que va al portapapeles interno con «Copiar cadena». Los ids no viajan. `wantsSidechain` hace que
  al pegar se pregunte a qué pista escuchar.
- **De fábrica:** las cadenas vocales por estilo ya existen (`vocal-chain.ts`); exponerlas aquí. Añadir «Bus de
  batería», «808» y «Máster de demo».

**En disco:** `userData/presets/fx/<tipo>/<nombre>.json` y `userData/presets/chains/<nombre>.json`. Un archivo por
preajuste: se comparte copiándolo.

**Seguridad del canal con la app** (`apps/desktop/src/main` y `preload`):

- La interfaz manda tipo, id y datos. **La ruta la arma el proceso principal.** El nombre de archivo sale de un
  `slug` que cumple `^[a-z0-9-]{1,64}$`; el tipo, de la lista de efectos. Tras resolver, se exige que cuelgue de
  `userData/presets`.
- Tope de 64 KB por archivo y 2000 archivos. Escribir en temporal y renombrar. Borrar manda a la papelera.
- Un archivo ilegible o de otra versión se salta y se dice cuál. Nunca rompe la lista.
- El JSON se lee como dato y se sanea (§9.2). Nada se ejecuta. Se descartan `__proto__` y compañía, como hace
  `entity-id.ts`.

**Guardar como inicial:** un preajuste por tipo se aplica al insertar. Vive en ajustes.

**Claude:** `list_effect_presets`, `apply_effect_preset`, `reorder_effect`, `copy_effect_chain`. Ojo: `move_effect` ya
existe y significa otra cosa, mover entre inserts y entrada (`executor.ts:1385`).

### 9.5 A/B

- Dos instantáneas por efecto: parámetros y mezcla. Se empieza en A. La primera vez que se pasa a B, B es copia de
  A: no hay salto. Lo que se toque se guarda en el lado activo.
- **«Copiar A a B»** en ⋯, o doble clic en el segmentado: copia el lado activo al otro.
- **Deshacer:** clave de fusión `ab:<slotId>`. Veinte idas y vueltas son un paso.
- **Dónde vive:** en la sesión, no en el proyecto. FL lo guarda con el preset; aquí basta con «Guardar…».
- **Comparar la cadena entera:** el interruptor de la cabecera de la lista (§6.6). Es la comparación que más se
  hace mezclando.
- **Segunda fase:** igualar el volumen de A y B con los niveles de `watchSlots`. Lo más fuerte siempre parece mejor.

---

## 10. Orden de construcción

Paquetes con archivos que no se pisan. `kernel-core.ts`, `commands.ts` y `Mixer.tsx` son un archivo cada uno: **un
solo agente por archivo**.

| Orden | Paquete | Tareas | Archivos |
|---|---|---|---|
| **1** | Señal seca | 01, 03 y el campo de 02 | `core/src/model/{params,templates}.ts`, `sound-library/src/composer/plan-commands.ts`, `claude-bridge/src/{executor,tools}.ts`; una línea en `Mixer.tsx` y en `FxTab.tsx` |
| **1** | Pulgar del fader | 05 | `ui/src/widgets/{Fader.tsx,widgets.css}`, `ui/test/widget-sliders.test.ts` |
| **2** | Motor | 07, 08, 09, 13, 35 | `engine/src/{kernel-core,protocol,engine}.ts`, `engine/src/dsp/*` |
| **2** | Identidad y mover | 06, 18 (núcleo), 20 (núcleo) | `core/src/**`, `engine/src/compile.ts`, `collab/src/**`, `apps/server/src/room-roles.ts` |
| **2** | Afinar los géneros | 02 | `sound-library/src/composer/genres.ts`, con el crítico de sonido |
| **3** | Ventana, EQ y dinámica | 04, 11, 12, 14, 21, 25 | `ui/src/plugin-window/**`, `ui/src/widgets/Knob.tsx`, `ui/src/theme/tokens.css` |
| **3** | Preajustes | 10, 16, 17, 19 | `core/src/model/effect-presets.ts`, `ui/src/state/{effect-presets,engine-fast-path}.ts`, `apps/desktop/src/{main,preload}/` |
| **4** | Lista única | 18 (interfaz), 20 (interfaz), 22, 23, 24, 30 | `ui/src/editors/fx-chain/**`, `Mixer.tsx`, `FxTab.tsx`, `EffectMenu.tsx` |
| **4** | Resto de gráficas | 15, 31 | `ui/src/plugin-window/bodies/**` |
| **5** | DSP nuevo | 26, 27, 28, 29 | `core/src/model/params.ts`, `engine/src/dsp/**`, golden nuevo por efecto |
| **5** | Instrumentos y JS | 32, 33, 34 | `SoundTab.tsx`, `nova/`, `plugins/`, `docs/PLUGINS.md` |

**Si solo cabe la mitad en la v4.0:** órdenes 1 a 3 y la lista única. Con eso, los fallos están arreglados, los cuatro
efectos de mezclar (EQ, Comp, Limiter y Gate) se ven y se arrastran, hay preajustes y A/B, y las cadenas se mueven y se
copian. Los demás efectos ya ganan la ventana, el pie con valores y los medidores aunque su gráfica llegue después.

**Golden:** los órdenes 1 a 4 no deben mover ni un hash, porque los fixtures no usan plantillas ni compositor. Si alguno
se mueve, es un error, no una línea base nueva. Las unidades nuevas del orden 5 añaden fixtures propios.

---

## 11. Lo que no recomiendo

- **Alojar VST3 o CLAP en la v4.0.** Ya está en el plan como proyecto aparte, con un proceso nativo
  (`docs/FEATURES.md:589`). La ventana común, el `slotId` y los preajustes por archivo le dejan el sitio hecho.
- **Rehacer los 17 efectos.** El problema es verlos y manejarlos, no cómo suenan. Los cambios de sonido van con
  parámetro nuevo y defecto viejo.
- **Una apariencia distinta por efecto**, con texturas o perillas que imitan aparatos. Cuesta más y va contra «más iOS».
  Lo que distingue a cada uno es su gráfica.
- **Quitar los huecos numerados del modelo.** Basta con no dibujar los vacíos.
- **Bandas ilimitadas en el EQ.** Cinco cubren lo que se hace aquí. Si se piden más, dos bandas extra con ganancia 0
  de fábrica, que no procesan nada.
- **Un comando nuevo para cada acción.** Con `moveEffect` y lotes basta, y los clientes viejos entienden los lotes.

---

## 12. No comprobado

- **FL Studio, Logic y FabFilter no se ejecutaron.** Es lo que dicen sus manuales; los de Logic y FabFilter, solo por el
  resumen del buscador.
- **Colaboración con dos clientes de verdad**, y un cliente viejo ante un comando nuevo: leído en código.
- **Nadie ha escuchado** los clics, el alias ni los preajustes. Son números.
- **El corrimiento de la melodía de neoperreo:** el guion pasó del minuto y se paró. El de techno sí está medido.
- **Coste real** de `watchSlots` y de la basura del Scope: estimado.
- **RT60 de la reverb:** calculado con la fórmula.
- **1280×720 y 1366×768:** emulando el tamaño, no con una ventana real.
- **Mandos MIDI y ventanas desacopladas:** sin probar.
- **Las variantes de género** del compositor (trap duro, reggaetón moderno, neoperreo oscuro): leídas; las 30 semillas
  son de la variante de fábrica.

---

## 13. Fuentes

**FL Studio, manual oficial**

- [Parametric EQ 2](https://www.image-line.com/fl-studio-learning/fl-studio-online-manual/html/plugins/Fruity%20Parametric%20EQ%202.htm):
  siete bandas, arrastrar, rueda para el ancho, espectro de entrada o salida, banco A/B.
- [Fruity Limiter](https://www.image-line.com/fl-studio-learning/fl-studio-online-manual/html/plugins/Fruity%20Limiter.htm):
  historial con entrada, salida y ganancia; líneas arrastrables; «Flip with spare state».
- [Maximus](https://www.image-line.com/fl-studio-learning/fl-studio-online-manual/html/plugins/Maximus_Controls.htm):
  puntos de curva y bandas arrastrables, solo por banda.
- [Fruity Soft Clipper](https://www.image-line.com/fl-studio-learning/fl-studio-online-manual/html/plugins/Fruity%20Soft%20Clipper.htm)
  y [Soundgoodizer](https://www.image-line.com/fl-studio-learning/fl-studio-online-manual/html/plugins/Soundgoodizer.htm).
- [Fruity Delay 3](https://www.image-line.com/fl-studio-learning/fl-studio-online-manual/html/plugins/Fruity%20Delay%203.htm).
- [Marco común de plugins](https://www.image-line.com/fl-studio-learning/fl-studio-online-manual/html/plugins/wrapper.htm):
  flechas, menú y guardado de preajustes.
- [Huecos del Mixer](https://www.image-line.com/fl-studio-learning/fl-studio-online-manual/html/mixer_plugin.htm):
  reordenar, copiar entre pistas, encendido automatizable.

**Logic Pro, guía de Apple (R: por el resumen del buscador)**

- [Ventana de módulo](https://support.apple.com/guide/logicpro/work-in-the-plug-in-window-lgcpbc21a1fd/mac) ·
  [Ajustes, comparar y guardar](https://support.apple.com/guide/logicpro/work-with-plug-in-settings-lgcp4dcb0092/mac) ·
  [Mover y copiar](https://support.apple.com/guide/logicpro/add-remove-move-and-copy-plug-ins-lgcpbc218a22/mac) ·
  [Compressor](https://support.apple.com/en-my/guide/logicpro/lgcef1bec9f3/mac).

**FabFilter (R: por el resumen del buscador)**

- [Pro-Q, pantalla](https://www.fabfilter.com/help/pro-q/using/eqdisplay) ·
  [Pro-Q, Spectrum Grab](https://www.fabfilter.com/help/pro-q/using/spectrumgrab) ·
  [Pro-C](https://www.fabfilter.com/help/pro-c/using/overview) ·
  [Pro-L 2](https://www.fabfilter.com/help/pro-l/using/metering).

**Diseño**

- [Apple, Accesibilidad](https://developer.apple.com/design/human-interface-guidelines/accessibility): tamaño de los
  controles y del texto en macOS e iOS.
- Uso del recortador en 808 y bombos: hilos de productores
  ([Gearspace](https://gearspace.com/threads/banging-808.1339620/),
  [KVR](https://www.kvraudio.com/forum/viewtopic.php?p=9274814)). Son opiniones, no una encuesta.
- Cuántas guías piden de-esser: informe [06](06-que-usan-los-productores.md), §4.2.
