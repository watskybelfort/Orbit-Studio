# Catálogo de funciones — Orbit Studio

Guía completa de todo lo que tiene (y tendrá) Orbit Studio. Basado en el flujo de
FL Studio, ampliado con lo nuestro: colaboración en tiempo real, Claude integrado
y el sistema de temas acrílicos. Leyenda: **v0.1** a **v1.0** = ya publicado en
esa versión · **v0.x** = pendiente tras el release · **v1+** = horizonte, todavía
sin código.

> Actualizado al estado REAL del código tras el QA de v1.0 (17-08-2026): lo que
> lleva número de versión está implementado y probado; lo que sigue en v0.x
> existe a veces ya en el modelo o el motor, pero no tiene UI todavía.

---

## 1. Transport y proyecto

| Función | Versión |
|---|---|
| Play / Stop, modo PAT (patrón) y SONG (canción), tecla L | v0.1 |
| BPM 20–999 (scrubber de arrastre) | v0.1 |
| Pause (conserva la posición; play reanuda desde el caret) y tap tempo | v0.5 |
| BPM con decimales (arrastre entero, Shift o teclado para décimas) | v0.6 |
| Compás editable (num/den) en la barra de transporte | v0.6 |
| **Compases variables y cambios de tempo por marcador**: el kernel sigue los mapas y la regla dibuja cada compás con su medida | v1.0 |
| Metrónomo (click sintetizado en el kernel) | v0.1 |
| Metrónomo AUDIBLE con acento según el compás (fix: antes no disparaba nunca) | v0.6 |
| Count-in de 1 o 2 compases con metrónomo antes de grabar (la toma entra exacta en el caret) | v1.0 |
| **La cuenta atrás SUENA con el transporte parado**: el metrónomo del kernel solo clica rodando, así que grabar desde el compás 1 —donde no hay sitio por delante para el pre-roll— enseñaba el conteo y no sonaba nada. Ahora la cuenta la lleva el kernel: clics sample-accurate y, un beat después del último, arranca él mismo. Y el micro abre contra el reloj de audio, no cuando llegue el frame de medidores | v3.0 |

| Loop de reproducción (región desde la regla de la playlist) | v0.1 |
| Swing global (perilla como FL) | v0.1 |
| Undo/redo por origen (500 niveles, fusión de ráfagas de perilla) | v0.1 |
| **Historial de undo navegable**: panel con quién hizo qué y salto a cualquier punto, sin romper el undo por origen | v1.0 |
| Autosave por minuto + anillo de 5 backups + recuperación tras crash | v0.2 |
| **Versiones del proyecto con diff musical**: instantáneas con nombre (una en cada Ctrl+S y las que pidas), cada una desplegable con lo que ha cambiado desde entonces contado en música — "+3 notas en «Patrón 1» · Kit", "Canal nuevo «Voz»", "Tempo 140 → 76.25", "fader +2.5 dB", "efecto nuevo: limiter". Las notas se casan por id, así que mover una no se cuenta como borrarla y crearla. Restaurar guarda antes el estado actual: volver atrás no es una puerta de un solo sentido | v1.9 |
| Formato `.orbit` (JSON versionado), abrir/guardar/guardar como (Ctrl+O/S) | v0.1 |
| Import MIDI (Archivo → Importar: canales + patrón + tempo, en un undo) | v0.4 |
| Info del proyecto: título, autor, notas y recuento de todo lo que hay dentro | v1.0 |
| **Proyectos recientes**: los diez últimos abiertos o guardados, en `Archivo → Abrir reciente` y en la paleta por su nombre de archivo. La lista la escribe SOLO el main y es la lista blanca de `project:open-recent` (misma regla que `userFolders`); un archivo que ya no está sale marcado y se olvida al intentar abrirlo | v2.2 |
| **Aviso antes de perder cambios**: nuevo, plantilla, abrir y abrir reciente preguntan si hay trabajo sin guardar, y cerrar la ventana lo para el MAIN —el renderer no se entera de un Alt+F4— con "Guardar y salir". El título de la ventana lleva el nombre del proyecto y un punto cuando hay cambios | v2.2 |

## 2. Channel Rack

| Función | Versión |
|---|---|
| Canales ilimitados: sintes internos o sampler | v0.1 |
| Step sequencer 16/32/64 pasos, pintado con arrastre, clic der = quitar | v0.1 |
| Velocity por paso visible en el rack (se edita en el carril del Piano Roll) | v0.1 |
| **Graph editor de velocity** en el propio rack (arrastre continuo; el derecho devuelve al valor normal) | v1.0 |
| Mute + solo (Ctrl+clic), volumen y pan por canal | v0.1 |
| Selector de patrones (◀▶, añadir, renombrar, color) | v0.1 |
| Clonar patrón (notas incluidas, ⧉ en la cabecera) | v0.6 |
| **Borrar patrón** con su cascada: se lleva sus notas y sus clips de la playlist en UN paso de undo, avisando de cuántos clips se llevó | v1.1 |
| Borrar patrón desde donde estés: menú **Patrón** del MenuBar, paleta Ctrl+K (grupo "Patrón"), atajo **Ctrl+Shift+Supr**, clic derecho en un pad de la Vista Live y ✕ en la toolbar del Piano Roll | v1.1 |
| El último patrón nunca se borra (la opción se deshabilita sola) y el patrón activo salta al vecino en vez de quedarse colgando | v1.1 |
| ▶ propio del rack: escuchar SOLO el patrón activo | v0.6 |
| Menú de canal (clic derecho): llenar cada 2/4/todos, vaciar, renombrar, color, borrar | v0.6 |
| Filas y pasos más grandes y aireados (pase visual) | v0.6 |
| Asignación de canal → pista de mixer (número como FL) | v0.1 |
| Mini-preview de melodía que abre el Piano Roll (doble clic también) | v0.1 |
| Mantener pulsado el icono = escuchar el canal | v0.1 |
| Filtros de canal (Todos, Drums, 808/Bajos, Melódicos, Sampler, Voces) + buscador | v1.0 |
| **Carpetas de canales**: cabecera con color, plegado, contador y M/S de todo el grupo; botón + Carpeta y, en el menú del canal, mover a una carpeta, sacarlo o crear una con él. Es organización pura —no hay bus de carpeta—: el mute del grupo se le hace a sus canales en UN paso de undo, y deshacer la carpeta los deja sueltos sin borrar nada | v1.5 |
| **Arrastrar canales**: el nombre es el asa. Sobre otra fila queda encima o debajo de ella y hereda SU carpeta; sobre la cabecera de una carpeta (aunque esté plegada o vacía) entra al final; en la zona de sueltos —que aparece en cuanto empieza el arrastre— sale de la suya. Guía de inserción, fila de origen apagada, y carpeta + sitio en UN paso de undo | v1.6 |
| Randomizar y humanizar pasos desde el menú del canal, en un solo undo | v1.0 |

## 3. Piano Roll

| Función | Versión |
|---|---|
| Dibujar, borrar, mover, redimensionar por bordes, drag multi-nota | v0.1 |
| **Dibujar y arrastrar da la duración** (como en FL): al poner una nota, el arrastre horizontal la estira y esa duración queda de plantilla para las siguientes; el vertical la mueve. El tirador del borde derecho es proporcional al ancho de la nota (4–12 px) y el cursor lo delata: `ew-resize` en el borde, `move` en el cuerpo | v1.4 |
| Selección marquee (Ctrl+arrastre), Ctrl+A, duplicar (Ctrl+B), Supr | v0.1 |
| **Copiar, cortar y pegar notas** (Ctrl+C/X/V): lo copiado se guarda normalizado al beat 0 y se pega en el caret con el snap vigente, así que la separación entre notas se conserva sola; pegar antes del 0 mueve el grupo entero en vez de apelmazarlo | v2.2 |
| Herramientas **Dibujar / Pincel / Cortar** (P, B, C), con el pincel borrando en arrastre con el botón derecho | v1.0 |
| Velocity por nota (carril inferior) | v0.1 |
| **Las teclas se iluminan mientras suenan**: lo que pulsas (ratón, fila Z/Q del PC, MIDI) y también lo que dispara el secuenciador durante la reproducción. El dato sale del kernel (`MeterFrame.notes`), así que se enciende lo que suena de verdad, no lo que la UI cree | v1.3 |
| Pan por nota (carril inferior conmutable Vel/Pan) | v0.3 |
| **Slide notes** (glide real del 808, como FL) | v0.1 |
| Snap: línea, 1/1, 1/2, 1/3, 1/4, 1/6, 1/8, ninguno | v0.1 |
| Snap magnético (libre, se pega a la rejilla solo cerca de la línea) | v0.6 |
| Escala resaltada (tónica + 10 modos) | v0.1 |
| Bloqueo a escala al dibujar y mover (botón Bloq) | v0.6 |
| Ghost notes de otros canales del patrón | v0.1 |
| Toggle de ghost notes + selector de patrón en la toolbar, con ✕ para borrar el patrón que estás editando | v0.6 |
| Mover selección contra el borde conserva posiciones (clamp de grupo) | v0.6 |
| Zoom H (Ctrl+rueda) + scroll, preview audible al arrastrar | v0.1 |
| Minimapa clicable (vista completa del patrón + viewport) | v0.3 |
| Herramientas: Quantize, Transponer ±octava | v0.1 |
| Herramientas: Arpegiar, Strum, Humanize, Chop (sobre la selección o todo) | v0.3 |
| Atajos FL de herramientas: Alt+A/S/U/R, Ctrl+Q, Ctrl+Shift+↑↓ | v0.6 |
| Stamp de acordes (mayor, menor, 7ªs, sus4, power, octava) | v0.6 |
| **Aplicar el acorde a lo ya escrito** (botón Aplicar / Alt+C): convierte en acordes la selección —o todo si no hay— sin tocar las notas originales (conservan id, velocity y slide), sin repetir lo que ya hay y, con el bloqueo a escala, arrimado a la tonalidad | v2.1 |
| **Arpegiador completo** (Alt+A): panel con recorrido (arriba, abajo, ida y vuelta, alterna, aleatorio con semilla, acorde), paso, Time mul, rango de octavas normal/invertido, Gate, agrupar notas y rampas de Pan/Vel/Tono. Cada cambio se oye al momento sobre las notas de verdad; Cancelar o Esc las devuelve exactamente como estaban | v2.1 |
| **Toolbar por grupos** con etiqueta (Editando, Herramienta, Rejilla, Armonía, Notas, Generar, Ver) y nombres escritos enteros: Cuantizar, Trocear, Humanizar, Arpegiar, 8va ▲/▼ | v2.1 |
| **Riff machine** (Alt+G): motivos sobre la escala, deterministas por semilla, con densidad, rango y carácter | v1.0 |
| Tocar en vivo con controlador MIDI o el teclado del PC (filas Z y Q) | v0.5 |
| Grabación MIDI armada al patrón (cuantización de inicios a 1/16, un undo) | v0.5 |
| **Controladores de verdad**: cada dispositivo se enciende y se apaga por su cuenta, filtro de canal (omni o uno), transposición por octavas y curva de pulsación (suave/lineal/dura/fija). Panel en Ajustes con LED de actividad — cuando un teclado "no funciona", lo primero es saber si sus mensajes llegan | v3.0 |
| **Pedal de sostenido** (CC 64) por dispositivo, con histéresis en la mitad de la carrera (hay pedales continuos). Resuelve los dos casos que dejan notas colgando: repicar una tecla con el pedal pisado y apagar el teclado sin levantarlo | v3.0 |
| **Rueda de tono que dobla el tono**: reafina la voz VIVA en los diez instrumentos, cada uno con su moneda (frecuencia los sintes, ritmo de lectura el sampler, la fundamental de la que cuelgan las capas en Nova y Prisma, y en el kit la parte tonal *y* el filtro). El kernel guarda los semitonos por canal, así que una nota tocada con la rueda sujeta nace ya doblada en vez de trepar durante el ataque. Rango elegible (±1 a ±24) y zona muerta en el centro, porque una rueda con muelle no vuelve nunca al valor exacto. Si la rueda está aprendida a un destino, manda el destino | v3.2 |
| **La rueda, grabada**: deja de ser un mensaje suelto al motor y pasa a ser un parámetro del canal (`bend`, en semitonos, ±24). Con eso llegan la curva de automatización —dibujable a mano en el editor, con sus puntos en semitonos y con signo—, el LFO (un vibrato sobre la rueda sale gratis), el undo, el viaje a la sala y la grabación al mover la rueda tocando. La rueda sigue yendo al motor directa en cada mensaje, porque es un gesto y entre moverla y oírla no puede haber ni un frame; al proyecto se vuelca una vez por frame y con `mergeKey`, así que un barrido entero es UN paso de undo. Un canal que no declara `bend` significa "no tengo opinión" y no "está centrada": si significara centro, recompilar el proyecto soltaría la rueda de golpe en mitad del gesto | v3.4 |
| **MIDI learn**: clic derecho en cualquier perilla o fader → Aprender MIDI, y el mando queda atado a ese parámetro. Escribe por el bus de comandos (con undo, y viaja a la sala), a un volcado por frame y con un solo paso de undo por barrido. El mapa va por mando (`cc:74`), no por dispositivo: cambiar de puerto USB no lo rompe | v3.0 |
| **Grabación MIDI con el tiempo del evento**: la nota cae donde estaba el playhead cuando la tocaste, no donde estaba cuando la UI se enteró (hasta 46 ms de diferencia). Rejilla elegible (sin cuantizar, 1/32, 1/16, 1/8, negra) y volcado al patrón al cerrar CADA vuelta del loop —overdub— partiendo las teclas que sigas pulsando | v3.0 |


## 4. Playlist

| Función | Versión |
|---|---|
| Pistas ilimitadas con nombre y mute, + Pista | v0.1 |
| Clips de patrón: pintar en serie, mover, redimensionar, duplicar (Ctrl+arrastre) | v0.1 |
| **Secciones del arreglo**: la forma del tema (intro, subida, drop, vuelta, outro) en su franja sobre la rejilla — arrastrar crea, agarrar mueve con sus clips, el borde derecho estira empujando lo de detrás y el clic derecho ofrece duplicar con sus clips, seleccionar los suyos, color y tres formas de borrar. Duplicar un drop copia sus clips, empuja lo posterior y mueve los marcadores (o el tempo se descuadraría), todo en un paso de undo | v2.4 |
| **Estructura de un clic**: las tres formas que reparte el generador de beats (de manual, con vuelta larga, al grano), leídas del mismo catálogo que usa él | v2.4 |
| **Copiar, cortar y pegar clips** (Ctrl+C/X/V): pega en el caret y en la pista bajo el ratón (sin ratón dentro, en la que se copió); si el grupo no cabe hacia abajo sube entero. Los puntos de automatización se clonan y `frozenFrom` no viaja —una copia que dijera ser dueña de los clips escondidos descongelaría encima del original— | v2.2 |
| Clips de automatización (con su curva dibujada; doble clic abre el editor) | v0.1 |
| Clips de audio (soltar un sonido del browser en la playlist) | v0.2 |
| Snap Beat/Compás/1/2/1/4/Nada (Alt = libre) | v0.1 |
| Cortar clips (Shift+clic) y mute por clip (clic central) | v0.5 |
| Marcadores de sección: crear (doble clic en la regla), renombrar, borrar, salto exacto | v0.2 |
| Seek y región de loop desde la regla | v0.1 |
| Export del loop de la playlist (fuente Loop en el ExportPanel) | v0.5 |
| Cambiar entre **arrangements** | v0.1 |
| Crear (+, con sus pistas base) y renombrar arrangements desde la toolbar | v0.5 |
| **Color de pista libre** (swatch en la cabecera): 14 presets, selector del sistema y hex de 3/4/6/8 dígitos con aviso si no vale. El color propio del clip gana; si no lo tiene, manda el de la pista sobre el del patrón. La barra de selección pinta todos los clips marcados en **un solo undo**, con «Usar el color de la pista» para quitarlo | v3.15 |
| Altura de pista arrastrable (doble clic en el tirador la resetea) e icono por familia de sonido | v0.9 |
| Mini-preview de las notas dentro de cada clip | v0.1 |
| **Consolidar a audio (bounce)**: los clips de la pista se renderizan CON sus efectos y quedan como un solo clip de audio, en un undo | v0.9 |
| **Escenas en directo** (F8; se llamó «Vista Live» hasta la v3.19 y la paleta la sigue encontrando por ese nombre): pads por patrón, lanzamiento cuantizado al cierre del loop | v0.7 |
| Menú de la escena (clic derecho en un pad): renombrar, color, clonar y borrar — borrar una escena en cola la cancela antes de irse | v1.1 |
| **Carriles de toma (comping)**: las tomas se apilan en la pista y el clic central elige la buena | v1.0 |
| **Selección de clips**: clic marca, Ctrl+clic mete y saca, Ctrl+arrastre en zona vacía dibuja un rectángulo (Shift suma), Ctrl+A todo. Arrastrar un clip marcado mueve el GRUPO con clamp conjunto; Supr borra, Ctrl+B duplica, M mutea, Esc suelta. Botones a la vista en la toolbar con la cuenta | v2.1 |
| **Forma de onda real en los clips de audio**, respetando offset y time-stretch (los picos van en caché compartida con el editor de canal) | v2.1 |
| **Fundidos de entrada y salida arrastrables** (estilo CapCut): un tirador en cada esquina de arriba del clip, doble clic lo quita, y el clip dibuja la rampa que se aplica de verdad. En beats, así que siguen al tempo; cortar un clip los reparte entre cabeza y cola | v2.1 |

## 5. Mixer

| Función | Versión |
|---|---|
| 25 pistas de insert + Master, nombre por pista | v0.1 |
| Fader en dB reales, pan, mute/solo | v0.1 |
| Separación estéreo en el panel de la pista (perilla Width, automatizable) | v0.9 |
| **10 slots de efectos** por pista con on/off y dry/wet por slot | v0.1 |
| Editor de parámetros de cada efecto inline (perillas por parámetro) | v0.1 |
| Routing libre pista→pista (clic derecho, "enrutar aquí") | v0.1 |
| Sends (Ctrl+clic) | v0.1 |
| Nivel ajustable por send (perilla + quitar, en la cadena de la pista) | v0.3 |
| Sidechain (cualquier pista como fuente del compresor de otra) | v0.1 |
| Medidores peak por strip + master | v0.1 |
| Línea de RMS en el master + LED de clip enclavado (clic = reset) | v0.3 |
| Línea de RMS en TODOS los strips (medición por pista en el kernel) | v0.6 |
| **Cadena vocal de un clic** (EQ + compresor + saturación + delay 1/4 + reverb) | v0.5 |
| Color editable por pista (clic en el chip de color) | v0.6 |
| **EQ rápido de 3 bandas** por pista (120 Hz shelf · 1 kHz campana · 6 kHz shelf), post-efectos y pre-fader; plano no toca el audio | v0.9 |
| **Grabar la salida de una pista** (post-fader) mientras suena → WAV + clip en la playlist, en un undo | v0.9 |
| **Graph editor del enrutado** (ventana "Enrutado"): el camino entero de la señal como nodos y cables —canales y carriles de audio a la izquierda, pistas repartidas por columnas según lo lejos que estén del master—, con la salida (línea llena) y los envíos (de puntos, con su nivel en dB) a la vista | v1.7 |
| Recablear arrastrando de un puerto a otra pista: cambia la pista del canal, el `routeTo` o añade un envío. Un cable que cerraría un BUCLE se pinta en rojo y no se guarda (el compilador tolera los ciclos, pero lo que suena entonces no es lo que nadie quería) | v1.7 |
| Doble clic en un cable lo devuelve al master (o quita el envío); el nivel del envío se arrastra desde su chapa; pan, zoom, "Ver todas" y encaje automático | v1.7 |

| **Envíos que procesan, no solo enrutan**: cada envío elige de dónde toma la señal (**pre** o post-fader), **qué parte** manda (todo, centro/mid, lados/side, solo izquierdo o solo derecho), su **polaridad** (invertida = resta en vez de sumar), su pan y su mute. Un bus de lados con su compresor, una reverb que se queda al cerrar el fader o un null test dejan de pedir pistas duplicadas | v2.6 |
| El envío marcado se ve sin abrirlo (chapa «preSø» en el strip) y **el grafo dibuja lo que lleva cada cable**: discontinuo si es pre, fino si va solo una parte, rojo si invierte | v2.6 |
| **Analizador de espectro por pista**, en el panel de cadena del mixer y sin abrir ningún EQ: para ver dónde choca el 808 con el bombo sin exportar. FFT de 1024 con Hann y suavizado, todo preasignado, corriendo en la UI y no en el audio thread | v3.5 |
| **Medidor de LUFS en vivo** en el strip del Master (integrado, short-term y true peak), para saber que vas a −14 ANTES de exportar. Réplica incremental del BS.1770 con el mismo gateado que el análisis offline, y coincide con él dentro de 3×10⁻⁹ LU sobre el mismo material — si no coincidieran, el que está mal es el de en vivo | v3.5 |
| **Guarda contra ciclos de enrutado**: rutar una pista a otra que ya vuelve a ella dejaba la mezcla entera en silencio digital (−240 dBFS) sin error, sin aviso y sin marca — un clic en «Enrutar aquí» y el DAW dejaba de sonar sin decir por qué. Ahora `setRoute` lo rechaza antes de mutar, reusando el MISMO detector que el editor de nodos ya usaba para bloquear el arrastre, y el menú del mixer enseña el motivo en el banner. Se mantiene la ruta anterior en vez de romper el otro extremo por tu cuenta | v3.6 |
| **La pestaña de mezcla dice la verdad** sobre por dónde sale un canal: leía el campo crudo, así que a un canal de una carpeta con bus le decía «Sale por Master» cuando en realidad sonaba por el bus | v3.6 |
| **El insert toma el nombre de lo enrutado**, como en FL: mientras conserve su nombre de fábrica y le llegue una sola cosa (un carril de la Playlist, un canal del rack o la carpeta que lo usa de bus), se enseña con el nombre y el color de esa cosa —«Voz», «Beat»—. Es solo vista: no se escribe en el proyecto, y un nombre puesto a mano siempre manda. Cuenta como nombre de fábrica tanto «Canal N» como el «Insert N» de los proyectos viejos (`isDefaultMixerTrackName` de core) | v3.19 |
| **Cadena vocal por estilo con vista previa** («Cadena vocal…»): Trap, Reggaetón o Boom bap, empezando por Orbit Autotune en la tonalidad del tema con la velocidad de cada estilo; antes de insertar enseña qué efecto entra, en qué slot, con qué ajuste y para qué. Sin tonalidad en el tema no afirma ninguna: dice «la tonalidad del tema» y ofrece «Leer del beat». El panel tiene su marco con altura máxima contra la ventana y Cancelar / Insertar siempre a la vista. Un solo paso de undo | v3.19 |
| **«Voz por encima»**: el beat se agacha 2-3 dB cuando entra la voz (sidechain) y deja hueco en 2-4 kHz, en un solo paso de undo. Busca la voz por el nombre «Voz» del insert o del carril y dice qué falta si no la encuentra o si el beat va directo al Master | v3.19 |
| **Menú «+» de efectos por familias** (`mixer/EffectMenu.tsx`, el mismo en el Mixer y en el Editor de canal): Dinámica, Ecualización y filtro, Espacio, Modulación, Color, Voz y Medir; en un canal de voz sale arriba «Para la voz», empezando por el Autotune. Buscador sin tildes ni mayúsculas que también busca por uso («afinar», «eco»); Intro inserta el primero. Los plugins de terceros, en «Mis plugins» | v3.19 |
| **Inspector de efectos plegable**: mide entre 220 y 300 px y se pliega con › a una franja vertical «Efectos · pista» que lo vuelve a abrir. Las perillas del slot tienen ancho mínimo, así que «Velocidad» y «Cantidad» ya no se pisan | v3.19 |
| **Canales en español**: las pistas nuevas del Mixer se llaman «Canal N» (los proyectos guardados con «Insert N» no cambian y siguen contando como nombre de fábrica); en el EQ, Graves / Medios / Agudos, y «Anchura» en vez de Width. Solo cambia la etiqueta, no el id: el sonido es el mismo | v3.19 |

## 6. Instrumentos incluidos

| Instrumento | Qué es | Versión |
|---|---|---|
| **Orbit Sub** | 808/sub: sine + drive + glide + punch, afinable al kick | v0.1 |
| **Orbit Synth** | Sustractivo: saw/square/tri/sine, SVF, 2 ADSR, unison hasta 5 voces | v0.1 |
| **Orbit Saw** | Supersaw 7 osciladores con detune/blend y pan spread | v0.1 |
| **Orbit FM** | FM 2-op (bells, keys, bajos metálicos) | v0.1 |
| **Orbit Drums** | Caja de ritmos sintetizada, 3 kits: kick, snare, clap, hats, tom, conga, rim, shaker, crash | v0.1 |
| **Orbit Sampler** | Reproduce WAV con pitch, keytrack, punto de inicio y reverse | v0.1 |
| **Orbit Keys** | Cubierto por los presets de teclas de Orbit Nova (Rhodes, EP oscuro, piano lo-fi, clavi) | v1.0 |
| **Pack Instrumentos** | 24 instrumentos con altura por síntesis (pianos, EPs, guitarras Karplus-Strong, bajos, órganos, pads, campanas, leads — 3-4 variantes por familia) | v0.5 |
| **Pack Instrumentos en multisample** | Cada uno grabado a TRES alturas —su registro natural y una octava a cada lado— y montado como keymap al soltarlo: se acabó la muestra estirada por cinco octavas. Con la altura como parámetro salieron las cuatro cosas que solo se ven grabando en dos octavas: la semilla del ruido lleva la altura (si no, las tres tomas de un pad respiran enganchadas), los filtros de los sintéticos siguen a la nota (los de los acústicos no: el martillo y el soplo son formantes), la cuerda pulsada se afina con retardo fraccionario, y el tine 14:1 del EP deja de doblarse sobre el Nyquist arriba | v3.2 |
| **Capas de fuerza en el pack** | Cada una de las tres alturas se graba además con dos pulsaciones, porque tocar flojo no da el mismo instrumento más bajito: da otro timbre. Cada familia responde con su moneda —en un piano acústico se empina la caída espectral y se apaga el martillo, en uno eléctrico la pulsación ES el índice de FM, en una cuerda pulsada es lo romo de la excitación, en un bajo cuánto se abre la envolvente de filtro, en una campana el badajo— y en un órgano casi nada, que es la respuesta correcta: un Hammond no responde a la pulsación y solo ceden el click de los contactos, la percusión y los drawbars de arriba. La capa fuerte es la grabación del pack anterior BIT A BIT, así que ningún proyecto guardado cambia de sonido. La pulsación no entra en la semilla del ruido —dos capas de una nota son la misma cuerda golpeada distinto— y de ahí la regla: cambia amplitudes, índices y cortes, nunca la estructura de los bucles | v3.3 |
| **Una tercera capa de fuerza** | Con dos, el salto de flojo a fuerte caía en un punto del recorrido y se podía oír si se buscaba; con tres hay dos escalones más pequeños. `DYNAMICS` pasa de [0.35, 1] a [0.35, 0.675, 1] y los sufijos a `-pp` / `-p` / sin sufijo, o sea que **la capa floja de siempre no se recalculó: se renombró**. Las dos capas previas sobreviven BIT A BIT (72/72 cada una por sha256) y lo único audio nuevo son las 72 de en medio — que funcione así no es suerte, es la consecuencia de que la pulsación no entre en la semilla del PRNG. El pack pasa de 71 a 98,87 MB y de 205 a 277 archivos | v3.5 |
| **Multisample (keymaps)** | Un canal de sampler con varias muestras repartidas por el teclado y por velocidad, cada una sonando a su nota real. Una zona es un rectángulo (tecla × velocidad) con su muestra, su raíz, su afinación fina y su ganancia; las zonas pueden solaparse a propósito —así se hacen las capas y así se apilan dos micros de la misma toma— y todas las que caigan bajo la nota suenan. Editor con la tira del teclado (las capas se ven apiladas en altura) y la lista con los números exactos | v3.1 |
| **Auto-mapa por el nombre del archivo** | Se sueltan las muestras encima y entran con su nota (`Piano_C3.wav`, `Gtr-A#2.wav`, `EP C4 v3.wav`), repartiéndose los rangos solas. Se toma en serio los falsos positivos —`Bass2.wav` no es un si, `take01/02/03` no son las teclas 1, 2 y 3, y la nota NO se busca en el nombre de la carpeta— y lo que no sabe leer lo dice en vez de colocarlo a bulto. Desplazamiento de octavas para librerías con otra convención. Los instrumentos del pack no pasan por aquí: traen su nota escrita | v3.1 |
| **Orbit Nova** | Instrumento de presets (estilo FLEX): 26 sonidos en 8 categorías con capas de síntesis, 8 perillas y 2 macros por preset, con su browser | v1.0 |
| **Orbit Slicer** | Trocea un sample en N partes y dispara una por nota desde C3 | v1.0 |
| **Orbit Slicer: cortar por transientes** | En la pestaña Sonido del canal, la onda con los cortes numerados encima y el botón que los pone EN los golpes (tres grados de detalle). Los cortes se guardan en el canal (`slicePoints`), se editan a mano —arrastrar mueve, doble clic añade, derecho quita— y se puede volver a N partes iguales cuando quieras | v1.5 |
| **Orbit Vox** | Voz sintética por formantes (A/E/I/O/U) con soplo y vibrato | v1.0 |
| **Orbit Prisma** | El instrumento grande de presets: **133 sonidos** en 16 categorías, hasta 4 capas por preset con 9 motores propios (tabla con morph, pulso PWM, ruido, FM con realimentación, cuerda pulsada, órgano aditivo, campana inarmónica, formantes y sub), filtro LP/HP/BP/Notch con envolvente y keytrack, envolvente de modulación, LFO por voz, unísono, modo Poly/Mono/Legato y **8 macros por preset**. Sus 38 perillas son ABSOLUTAS: el preset las carga y a partir de ahí mandas tú | v1.1 |

### Orbit Prisma — parámetros de las capas

Cada capa declara su motor y su carácter (`wave` 0..1, que cada motor interpreta
a su manera), nivel, pan, transposición, multiplicadores sobre la envolvente del
canal, un pasa-bajos propio en octavas, rango de teclas, respuesta a velocidad y
fase (o fase aleatoria por nota). La perilla **Wave** del canal es un
DESPLAZAMIENTO sobre todas las capas desde su neutro (0.5), no el wave de la
primera. Y una macro **escribe** su parámetro al disparar la nota, así que su
valor de fábrica tiene que reproducir lo que muestran las perillas — si no, el
preset suena distinto de lo que enseña.

Techos del motor: 12 osciladores por voz (el unísono se reparte entre las capas)
y 48 líneas de retardo para la cuerda pulsada en todo el proceso.

## 6 bis. Editor de sonido por canal (v1.1)

Doble clic en un canal del rack, o clic derecho → *Editor de sonido…*

| Pestaña | Qué trae | Versión |
|---|---|---|
| **Sonido** | Las perillas del instrumento, generadas desde el registro de parámetros (vale para los diez kinds). En un sampler, además, el bloque de recorte con la **onda dibujada y las marcas de start/end arrastrables**, fades de entrada y salida, ganancia, reverse (invertir el tiempo), polaridad (invertir la fase) y loop | v1.1 |
| **Efectos** | Los **4 inserts propios del canal**: menú de tipo, bypass, dry/wet, sidechain del compresor y todas las perillas del efecto, cada una automatizable y con LFO por clic derecho | v1.1 |
| **Mezcla** | Volumen, pan, mute, solo y pista de mixer de destino | v1.1 |

Los inserts del canal suenan ENTRE las voces y el bus de la pista de mixer, y el
volumen y el pan del canal se aplican DESPUÉS de la cadena. Eso permite tratar un
sonido a solas —bajarle el reverb, ensuciarlo, filtrarlo— sin gastar un insert
entero del mixer ni arrastrar a los demás canales que compartan pista. Un canal
sin efectos sigue por el camino rápido de siempre, bit a bit idéntico.

## 7. Efectos incluidos (14 tipos en v0.1)

| Efecto | Versión |
|---|---|
| EQ paramétrico (HP, low shelf, peak con Q, high shelf, LP — biquads RBJ) | v0.1 |
| Espectro en vivo + curva de respuesta real dentro del EQ | v0.6 |
| Compresor (threshold, ratio, attack, release, knee, makeup) | v0.1 |
| **Compresor sidechain** (fuente = otra pista del mixer) | v0.1 |
| Limiter lookahead (para el master) | v0.1 |
| Reverb (size, damp, width, pre-delay) | v0.1 |
| Delay estéreo (sync 1/32–1/2 con puntillos, ping-pong, feedback filtrado) | v0.1 |
| Chorus / Flanger / Phaser | v0.1 |
| Distorsión (soft/hard/fold) + Bitcrusher | v0.1 |
| Auto-filter (filtro con envolvente y LFO) | v0.1 |
| Gate | v0.1 |
| Utilidades estéreo: width, gain, mono-maker (low-end mono) | v0.1 |
| Medidor LUFS + análisis de mezcla (offline, en el export y `analyze_mix`) | v0.1 |
| **Orbit Scope** en tiempo real: forma de onda + espectro del master (Ver → Orbit Scope) | v0.3 |
| **Orbit Vinyl**: crujido, siseo con rumble y wow/flutter (33⅓ rpm), determinista | v1.0 |
| Pitch shifter / vocoder | v1+ |
| **Orbit Convolver**: convolución particionada no uniforme con IR sintética (size, decay, damp, predelay, width) | v1.0 |
| **Orbit Autotune**: afinación en tiempo real como insert (`dsp/autotune.ts`) — detector YIN sobre una copia diezmada y desplazador por grains síncrono al tono, con unos milisegundos de latencia en una voz; perillas Tónica, Escala, Velocidad (0 ms = el salto duro del trap) y Cantidad. Al insertarlo a mano en el Mixer o en el Editor de canal entra ya en la tonalidad del tema; cuando cambia la tonalidad del tema, los Autotune que la seguían pasan a la nueva en el mismo paso de undo, y los que tienen una tonalidad propia no se tocan. Lo fija el golden `fx-autotune-hard` | v3.19 |
| **Orbit Autotune v2**: detector nuevo (rango por tipo de voz, guarda de octava, sin trinos entre notas vecinas, olvida la nota al empezar cada frase) y dos modos de latencia fija — **Directo** (de fábrica, unos pocos ms, para cantar escuchándose) y **Formantes** (TD-PSOLA que conserva las formantes: para transponer o mover la voz sin que suene a ardilla; más latencia, así que es para mezclar, no para el monitor). Perillas nuevas: Naturalidad, Flex, Vibrato natural y añadido, Transponer, Formante, Conservar formantes, Notas a mano, Voz, Detección y **modo MIDI** (afina a las notas de un canal del rack o del teclado). Presets Trap duro, Reggaetón, Natural, Boom bap suave, Robot extremo y Ardilla. Lo fijan `autotune-v2` por medidas y el golden `fx-autotune-formant` | v3.20 |

## 8. Automatización

| Función | Versión |
|---|---|
| Clips de automatización con puntos y **tensión de curva** arrastrable | v0.1 |
| **Lápiz**: se dibuja la curva a mano alzada. El trazo se pinta encima mientras dura (no se toca el modelo: un barrido son cientos de eventos) y al soltar se simplifica y sustituye SOLO el tramo dibujado, en un paso de undo | v2.3 |
| **Recta**: una rampa entre dos puntos, con la misma sustitución de tramo | v2.3 |
| **Generador de formas** ("Forma…"): seno, triángulo, sierra ↗/↘, cuadrada y aleatoria con semilla, con ciclos, recorrido, fase, resolución y el tramo de beats que ocupa. La previsualización se DIBUJA (discontinua, encima de la curva) y el proyecto no se toca hasta Aplicar | v2.3 |
| **Snap del eje de valor** (1/2, 1/4, 1/8, 12, 1/16) para lápiz, recta, arrastre y doble clic, con sus alturas pintadas: con 12 divisiones una automatización de tono cae en semitonos. El redondeo va ANTES de simplificar, o una rampa recta se quedaría en sus dos extremos y el snap no se notaría | v2.3 |
| **Simplificar**: quita puntos sin cambiar lo que suena — muestrea la curva como la evalúa el motor (tensiones incluidas) en vez de podar la lista, que cambiaría la forma | v2.3 |
| Destinos: canal (síntesis y mezcla), mixer, parámetro de efecto, tempo, swing | v0.1 |
| Valores reales mostrados en vivo (dB, Hz, %…) al editar la curva | v0.1 |
| "Último parámetro tocado" → crear su clip desde la propia perilla (clic derecho) o desde la paleta | v0.8 |
| **LFO por parámetro**: 5 formas, velocidad en beats (1/16 a 8 compases), cantidad bipolar y fase | v0.8 |
| El LFO oscila sobre el valor actual — si hay automatización en el mismo destino, ondula sobre la curva | v0.8 |
| Panel de LFOs: on/off por LFO y recorrido real del parámetro ("0.50 → 1.50") | v0.8 |
| **Grabación de movimientos de perillas** en vivo → clips con la curva simplificada, en un solo undo | v0.8 |

## 9. Browser y librería de sonidos

| Función | Versión |
|---|---|
| Árbol por categorías: Drums, 808s, Percusión latina, Melódicos, FX | v0.1 |
| Tags por género/mood/tonalidad/BPM en manifest JSON | v0.1 |
| Búsqueda instantánea (nombre, tags, subcategoría; ignora acentos) | v0.1 |
| **Filtros combinables** por género/tag, tonalidad y rango de BPM, con facetas sacadas del catálogo real | v1.0 |
| Preview al clic (renderizado por el propio kernel) | v0.1 |
| Volumen de preview ajustable (persistente) | v1.0 |
| Doble clic = añade canal sampler con el sonido (desde la v3.19, solo los one-shots: un loop va a la Playlist, ver abajo) | v0.1 |
| Drag & drop: al Channel Rack (canal sampler) o a la Playlist (clip de audio) | v0.2 |
| Contenido de fábrica generado por síntesis propia (pack Orbit Essentials: 84 sonidos en 204 grabaciones, 70 MB — cifras del v0.1; hoy son 390 grabaciones y 113 MB) | v0.1 |
| **Selección múltiple** (Ctrl/Cmd y Mayús) y **cabeceras que arrastran su grupo entero** —una categoría, una subcarpeta, un pack generado, una carpeta tuya—. La selección no sobrevive al filtro: lo que el buscador esconde sale de ella, o el arrastre se llevaría lo que no se ve | v3.2 |
| **Drop en bloque**: N muestras al keymap de un canal, N canales al rack o N clips seguidos en la playlist, en UN solo deshacer. Las lecturas de disco van de cuatro en cuatro; el keymap dice lo que entró, lo que no traía nota legible y lo que no cupo bajo el tope de 128 zonas | v3.2 |
| **Archivos sueltos del Explorador** al keymap, al rack o a la playlist. No hizo falta abrir la puerta que lo tenía parado: un arrastre de verdad trae objetos `File`, así que los bytes se leen en el renderer —Chromium los concede por el gesto del usuario— y el proceso principal no ve una ruta ni lee nada. Lo soltado se IMPORTA a la carpeta de la app, con las tomas y los bounces, porque un `File` se acaba al cerrar y un proyecto que apuntara a él saldría mudo al reabrirlo; se guarda con el nombre de su contenido (`importado-<sha1>.wav`) para que dos `kick.wav` distintos no se pisen y el mismo archivo soltado dos veces no se duplique. Una carpeta soltada no se rechaza: se dice que se registra | v3.4 |
| Carpetas del usuario (elige carpetas propias; se escanean y funcionan igual) | v0.5 |
| **Favoritos y colecciones** con nombre, guardados en los ajustes | v1.0 |
| **Detección automática de BPM y tonalidad** al indexar (141/141 tempos sintéticos ±2 BPM; 39/40 tonalidades del pack) | v1.0 |
| **Packs generados en la app**: familia (kicks, snares, claps, hats, open hats, percusión, 808s, impactos, risers, downlifters) por estilo (trap, drill, boom bap, latino, house, techno, lo-fi) y cuántos quieres; se renderizan con el motor de la app, se normalizan a -1 dBFS y aparecen en su sección del browser como los de fábrica | v1.7 |
| Cada pack vive en `userData/packs/<slug>/` (WAV + manifest.json, mismo formato que el de fábrica) con su botón de abrir carpeta y de borrar; los sonidos se arrastran, se guardan en el proyecto y sobreviven a reabrirlo | v1.7 |
| Mismo encargo + misma semilla = mismo pack, siempre (variaciones por hash del índice, cero azar) | v1.7 |
| **Loops de verdad, no one-shots**: melódicos con la progresión de cada género (i–VI–III–VII en trap, i–VII–VI–V en drill, ii–V–i en boom bap…) y su ritmo por variación (acordes sostenidos, stabs a corcheas, arpegio a semicorcheas); breaks de batería con bombo, caja y hats —con redoble de tresillos al cerrar en trap y drill—; y líneas de 808 siguiendo los acordes, con glide. Salen al tempo del estilo, con su tonalidad en el manifest, y cortados EXACTOS en el beat (un loop recortado por umbral no encaja con nada) | v1.8 |
| **Beats con estructura entera** (familia `beats`): intro, subida, drop, vuelta y cierre encadenados en UN archivo, con batería, 808 y melodía sonando a la vez. Cada compás suena según dónde está —el 808 desaparece en la vuelta, los hats se doblan en la subida, el redoble anuncia el drop y el bombo se calla en el último compás, porque lo que hace entrar un drop es el silencio de antes—. Tres formas distintas, de 20 a 36 compases; tope propio de 4 por pack (cada uno pesa como veinte hats) | v2.0 |
| **Doble clic (o Intro) según lo que es**: un loop —tiene BPM y dura al menos 1,5 s, está en `melodic-loops` o se llama loop/break/groove (`isLoopEntry`)— va a la Playlist en el cursor por la misma tubería que soltarlo allí, así que se cuadra igual, y la pista sale de la misma regla que «Importar audio». Un one-shot sigue yendo al Channel Rack, ahora con aviso «"X": añadido al Channel Rack.» y los botones «Deshacer» y «Llevar a la Playlist» (mueve, no copia). Crear o renombrar la pista entra en el mismo paso de undo que el clip | v3.19 |
| **«Cuadra con el proyecto»**: cada sonido con tempo o tonalidad dice si cuadra con el proyecto abierto (acento si cuadran tempo y tono, ámbar si solo uno de los dos —el cuadre al soltar arregla el resto—, gris si está lejos), y la preferencia de cuadrar al soltar se elige y se guarda en el Navegador. La insignia de tonalidad va en español y en corto («Fam», «Lam»; el tooltip dice «Fa menor») y conserva el modo que dice el nombre del archivo | v3.19 |
| **Los errores del Navegador ya no se tragan**: leer los ajustes, escanear o leer una carpeta tuya y olvidarla acababan en `catch` mudos; ahora dicen qué falló y por qué en la línea de estado del Navegador | v3.19 |
## 10. Grabación y edición de audio

| Función | Versión |
|---|---|
| Clips de audio en playlist (drop desde el browser; samples rehidratados al abrir) | v0.2 |
| Grabación de micro a la playlist (botón en el transport; toma → WAV + clip) | v0.4 |
| **Monitor de entrada con la cadena puesta**: el micro entra por la entrada del nodo del kernel y se suma a su pista de mixer ANTES de los inserts — cantar oyendo el reverb y el compresor que va a llevar la toma, no la voz seca. Botón con medidor en el transporte y sección Entrada en Ajustes (dispositivo, pista, ganancia, nivel en dB). Escuchar y monitorizar van separados: medir el nivel para ajustar la ganancia no obliga a sacarlo por los altavoces | v3.0 |
| **La toma se graba EN CRUDO**: antes la hacía `MediaRecorder`, que en este Electron solo sabe webm/opus — cada toma se comprimía con pérdida y se volvía a decodificar para escribirla como un WAV de 24 bits que ya no los tenía. Ahora las muestras vuelven del kernel tal cual, antes de la ganancia y de la cadena, y van directas a WAV. Además arranca ~3 ms después del mensaje en vez de cuando el navegador abra su codificador | v3.0 |

| Editor de audio estilo Edison: recorte por asas, ganancia, normalizar, reverse, fades | v0.4 |
| Time-stretch de clips (SOLA por grains, pitch intacto, toggle Stretch) | v0.7 |
| **Time-stretch WSOLA con ataques bloqueados**: los drums estirados ya no hacen flam (cada golpe suena una vez y en su sitio, porque los grains se reinician en cada ataque) y una nota sostenida ya no bate (cada grain se alinea con el anterior). El mapa de ataques se calcula al cargar el sample, en el hilo principal, y el export pasa por la misma carga, así que suena igual. Lo fijan los golden `audio-clip-stretch` y `audio-clip-pitch` | v3.19 |
| **Afinador de tomas** (PSOLA): lleva cada nota a la más cercana o a una escala, con fuerza y transposición | v1.0 |
| **Pitch-shift de clips** (semitonos, sin tocar la duración; se combina con el time-stretch) | v1.0 |
| **Detección de transientes** y troceado del clip en un solo undo | v1.0 |
| **Entradas de más de dos canales**: la entrada del kernel era estéreo fija, así que con una interfaz de 8 te quedabas con el par que pusiera el sistema. Ahora una **ruta de entrada** (canal L, canal R opcional, pista, armado, monitor, ganancia) dice qué entrada física va a qué pista, y se pueden grabar varias a la vez desde UN stream multicanal. Sin rutas declaradas sale la implícita —el par 1-2—, así que un proyecto viejo graba igual | v3.5 |
| **Compensación de latencia de la toma**: entre el micro y el kernel está el buffer del sistema, y el clip caía unos milisegundos tarde respecto de lo que se oía al cantar. Se MIDE con un chirp por la salida y correlación cruzada de la captura. Lo importante es que **no mide mal**: puerta de RMS antes de correlacionar (con auriculares la salida no llega, y correlacionar ruido contra ruido siempre da un máximo), pico mínimo y margen sobre el segundo candidato. Un rechazo nunca pisa el valor guardado | v3.5 |
| **No se puede cambiar de dispositivo ni cerrar el micro con una toma en curso**: hacerlo cerraba el stream y la captura dejaba de acumular muestras **sin excepción ni aviso** — el clip salía corto y desincronizado, y no te enterabas hasta escucharlo. Ahora los dos controles se bloquean mientras grabas, con el motivo a la vista | v3.6 |
| **La confianza de la calibración de latencia se guarda**: al reiniciar decía «Sin calibrar todavía» mientras el retardo medido, dos líneas más abajo, ya se estaba aplicando | v3.6 |
| **Ganancia por ruta de entrada**: un deslizador con la lectura en dB junto a cada ruta. El modelo, el comando y el kernel ya la aplicaban desde la v3.5 — lo único que faltaba era el mando | v3.7 |
| **La guarda del micro vive en las funciones, no en el botón**: cambiar de dispositivo o cerrar el micro en pleno REC truncaba la toma en silencio. La v3.6 lo tapó bloqueando los controles en `InputSection.tsx`, así que el primer atajo de teclado, paleta de comandos o acción de MCP que alguien añadiera resucitaba el bug entero. Ahora la regla está en `toggleInputListening`/`setInputDevice` —donde no se puede esquivar— y la UI **lee** el motivo con `useInputGuardReason()` en vez de repetirlo: dos copias de una invariante se desincronizan sin que ningún test lo note | v3.8 |
| **Desconectar la interfaz a mitad de una toma ya avisa**: el hot-unplug (`track.onended`) y el cambio de dispositivo por defecto del sistema (`ondevicechange`) no estaban manejados, así que la captura se quedaba muda y el clip salía corto sin que te enteraras hasta escucharlo. No se puede bloquear —el cable ya se fue—, así que se para la grabación y se dice que la toma se cortó ahí, para que quien cantó sepa que hay que repetirla | v3.8 |

## 10 bis. Voz sobre beat: grabar, afinar y cuadrar (v3.19)

El flujo para el que se diseña Orbit (voz encima de un beat, de principio a
fin) contado como lo ve quien graba: dónde cae la toma, cómo se afina al tema
y cómo un loop o un beat de otro cuadra con el proyecto.

| Función | Versión |
|---|---|
| **Dónde cae la próxima toma** (`state/record-plan.ts`, una sola función para el grabador y la Playlist): tres modos —«Seguir después de lo último» (por defecto: la toma entra en el siguiente borde de rejilla tras lo último de la pista, y nunca mutea nada), «Nueva toma encima» (otra versión del último tramo en un carril aparte, con punch-out al final) y «Desde el cursor»— y rejilla de entrada Compás / Beat / Libre. Cada entrada recuerda su pista; tras Pausa la toma entra en el siguiente borde de rejilla; un solape pequeño ya no convierte la toma en comping ni mutea patrones (`classifyOverlap`, solo cuenta audio) | v3.19 |
| **Pre-roll capturado y recorte de silencio**: lo que se canta durante la cuenta atrás no se pierde (la anacrusa entra en el clip, `placePrerollClip`), y el silencio del final se recorta solo si se pide (`take-trim.ts`). El modo, la rejilla, la cuenta atrás, el clic en la cuenta y el recorte se guardan y se leen al arrancar | v3.19 |
| **Un solo botón de grabar, partido**: ● graba y su flecha abre el menú con el modo, la rejilla, la cuenta atrás (sin, 1 o 2 compases), el clic en la cuenta, recortar silencio, grabar en la pista «Voz», MIDI y perillas, y la tonalidad del tema. Bajo el botón, «Próxima toma · compás N · pista»; si la toma cae donde ya se acabó el beat lo dice («… · después del final del beat»), ofrece «Desde el cursor» al lado y lo repite al empezar a grabar | v3.19 |
| **Alt+R graba y Ctrl+I importa audio**: la R sola es un Fa del teclado del PC y sonaba en el instrumento al grabar; todos los textos sobre grabar dicen ya «Alt+R» (un test recorre `packages/ui/src` para que ninguno vuelva a decir «R» a secas) | v3.19 |
| **La Playlist enseña y sigue la toma**: marca «Próxima toma» dibujada encima de los clips con fondo propio, punto de armado en cada pista (un undo), y al pulsar Rec la vista va al compás donde entra la toma y pasa página siguiendo el cursor mientras se graba | v3.19 |
| **Tomas con nombre y pilas legibles**: «Voz · toma N» (N no se repite al borrar una; la hora queda en el archivo y en el tooltip del menú de tomas), carriles de comping «Toma 2 de 3 · Sonando» contando solo las que se solapan en el tiempo, borde punteado por pila e insignia de tomas también en pistas bajas. El menú del clip ofrece «Usar esta toma», «Afinar al tema…», «Cuadrar al proyecto» y «Usar su tempo para el proyecto» | v3.19 |
| **Avisos del grabador con Deshacer**: «Toma guardada» se deshace desde el propio aviso, y el de saturación dice si calló la toma anterior | v3.19 |
| **Toma interrumpida, sin avisos falsos**: el diario de la toma se cierra en cuanto los WAV quedan escritos; al arrancar, una toma que ya está en el proyecto no se ofrece (ni la de esta ventana, ni nada con una toma en marcha, ni el diario que otra ventana sigue escribiendo). El cartel dice qué se perdió: «Quedó sin guardar una toma de «Voz» (0:16, hoy a las 15:53): la app se cerró mientras se grababa», y la recuperada se llama «Voz · toma recuperada» | v3.19 |
| **Plantilla «Voz sobre beat»** con las pistas Beat, Voz, Dobles y Ad-libs, cada una con su canal del Mixer y el micro armado en Voz; y el escritorio **«Grabar voz»**: la Playlist arriba a lo ancho, el Apuntador de letras al lado y el Mixer abajo | v3.19 |
| **Ajustes → Grabación**: el modo, la rejilla, la cuenta atrás, el clic en la cuenta y recortar silencio, cada uno con la frase que explica qué hace | v3.19 |
| **Tonalidad del tema** (`project.key`): se elige en el menú de grabar (o «Detectar desde las notas», o «Quitar la tonalidad») y pregunta antes de pisar una puesta a mano. La comparten el Piano Roll (arranca en ella), el compositor (la deja al componer), la Cadena vocal, el Autotune y «Afinar al tema». Cuando un análisis la lee del beat y el tema no tenía ninguna, se guarda en un paso de undo con el aviso «Tonalidad del tema: … (leída del beat). · Deshacer», y nunca pisa una manual | v3.19 |
| **Afinar al tema** (Editor de audio y menú del clip): lee el tema —tonalidad y acorde por compás, de los patrones MIDI o, sin MIDI, del audio del beat— y lo dice en palabras («Re menor · acordes Rem–Sib–Fa–Do por compás»). Antes de aplicar enseña la curva de la voz y la nota a la que iría cada una (vista previa aproximada: usa la escala, no los acordes, y lo dice). «Aplicar» afina en un worker con progreso y cancelación, en estilo natural, moderno o duro; «Deshacer» lo quita de un golpe; después enseña el error medio por nota antes y después y deja comparar original y afinado (A/B) | v3.19 |
| **Afinación no destructiva**: lo que se guarda es la afinación (`vocalTunes`: notas, destinos y carácter), no un audio pisado; el sample original se conserva y un undo la devuelve. Se va con su clip (también al borrar su pista o su arreglo) y vuelve con el deshacer | v3.19 |
| **Vista de notas de voz**: la curva de tono y cada nota con su destino; arrastrar el destino lo mueve por semitonos (un arrastre, un undo, y la nota queda fijada para el siguiente análisis), doble clic la deja sin corregir, las flechas mueven la nota elegida. Cambiar notas no cambia el audio hasta «Re-sintetizar» | v3.19 |
| **El motor de la afinación**: detector YIN/pYIN con decisión de voz, PSOLA con marcas de época y, cuando alguna nota se mueve más de 4 semitonos, vocoder de fase con conservación de formantes (sin voz de ardilla). La «Corrección simple» de antes sigue, ahora también fuera del hilo de la interfaz | v3.19 |
| **Cuadrar al proyecto** (al soltar en la Playlist, con «Importar audio…» o desde el menú del clip; una sola tubería): un loop o un beat de otro se pone al tempo del proyecto —corrige el doble y el medio tiempo—, con su 1 en el compás y el volumen igualado («bajado 8,8 dB para igualar volumen»), en un paso de undo. En un proyecto vacío ofrece lo contrario: usar el tempo y la tonalidad del loop. Un recorte del clip se conserva al cuadrar | v3.19 |
| **El análisis de audio es más fino**: rejilla al milisegundo, el 1 del compás con su confianza y la sonoridad, guardados en el resumen del sample para no volver a medir | v3.19 |
| **Importar audio…** (Ctrl+I) mete el beat en la Playlist por la misma tubería que soltar un archivo; nunca en una pista con nombre puesto por ti (la «Voz» preparada no recibe el beat) | v3.19 |

## 10 ter. Grabar con el autotune puesto (v3.20)

Lo que se oye en el monitor es lo que se graba: la voz entra con el autotune y
la toma ya sale afinada, sin un paso extra después. La cruda se guarda al lado
por si mañana quieres otra afinación. Diseño completo en `docs/AUTOTUNE.md`.

| Función | Versión |
|---|---|
| **Efectos de entrada por pista** (sección «Entrada» del Mixer, 4 huecos encima de los inserts): lo que va ahí suena en el monitor Y se graba; lo que va en los inserts se aplica al reproducir. «Grabar con este efecto (mover a entrada)» en un insert y «Mover a inserts» en uno de entrada; la pista lleva la insignia «IMPRESO» | v3.20 |
| **«Grabar con autotune»** en el menú de grabar y en la paleta: mueve el Autotune de la pista donde cae la toma a la entrada, o pone uno con el preset del estilo, la tonalidad del tema y modo Directo. Avisa si el monitor está apagado («no te vas a oír con el autotune») y lo enciende con un clic. Un paso de undo | v3.20 |
| **Toma impresa + toma cruda**: cada toma grabada con entrada guarda las dos, alineadas a la muestra (se descuenta la latencia fija de la cadena). El clip suena con la impresa; su menú ofrece «Usar la voz cruda» (y el Autotune pasa a los inserts con los mismos ajustes, para seguir oyéndolo) y «Usar la impresa». «Afinar al tema» analiza siempre la cruda | v3.20 |
| **Respaldo de la toma**: si la app se cae a mitad de toma, el diario recupera las dos versiones, ya alineadas y con su toma impresa registrada | v3.20 |
| **Panel del Autotune**: gráfica de tono en vivo (entrada, nota objetivo y salida sobre las notas de la escala), afinador de cents, teclado de 12 notas, presets y perillas agrupadas; muestra la latencia y avisa si es alta para cantar. Para inserts, entrada y efectos de canal | v3.20 |
| **Cadena vocal con autotune impreso**: «Imprimir el autotune al grabar» (activado de fábrica) pone el Autotune en la entrada en modo Directo y el resto de la cadena en inserts; los ajustes salen de los presets | v3.20 |
| **Perillas sin recompilar**: mover una perilla o encender un efecto (inserts o entrada) va al motor por mensaje directo, así que ajustar el Autotune mientras cantas no provoca recompilaciones seguidas | v3.20 |
| **Claude** puede poner efectos en la entrada (`chain: 'input'`), moverlos (`move_effect`) y elegir toma cruda o impresa (`use_take`); el asesor de mezcla avisa de lo que va impreso | v3.20 |

## 10 quater. Escucharme en vivo, idioma y menús en su sitio (v3.21)

Con el Autotune en la pista de la voz, encender el monitor no te dejaba oírte
afinado: el micro salía por la pista 1 del mixer y nada decía por dónde. Ahora
la pista por la que pasa tu voz se elige y se ve siempre.

| Función | Versión |
|---|---|
| **Panel «Escucharme en vivo»** (cascos del transporte, Grabar → «Escucharme en vivo…», Ajustes → Entrada): interruptor grande con la frase de qué oyes («con Autotune», «con sus efectos», «en seco»), la pista por la que pasa tu voz y lo que lleva («Añadir Autotune» si no lleva), micro con nivel y ganancia, y **salida de audio** (cascos, altavoces, interfaz) con su retardo | v3.21 |
| **«Escucharme con este Autotune»** en el panel del Autotune: elige su pista, abre el micro y enciende el monitor en un clic. Con entradas declaradas mueve la armada a esa pista (un paso de deshacer) | v3.21 |
| **Salida de audio elegible** (`AudioContext.setSinkId`): se recuerda en el equipo, no en el proyecto, y vuelve sola al arrancar | v3.21 |
| **Idioma: español o inglés** (Ajustes → Escritorio → Idioma). Toda la interfaz, los avisos, el historial de deshacer, los presets y los diálogos nativos. Cambiarlo pregunta por los cambios sin guardar, recarga y reabre el mismo proyecto | v3.21 |
| **Paneles flotantes que se arrastran y nunca se cortan**: el del Autotune se coge por su barra, se recoloca si crece, desplaza su contenido si no cabe, recuerda dónde lo dejaste y no se cierra al tocar el mixer. Los menús contextuales se recolocan al crecer | v3.21 |
| **Menús en su sitio**: «Grabar voz sobre un beat…» pasa de Archivo a Grabar; fuera los duplicados (Exportar en Mezcla, Importar audio en Audio, editores en Crear). Los submenús de la barra ya no salen recortados y los desplegables cerca del borde se abren hacia dentro | v3.21 |

## 10 quinquies. Pulido de la auditoría y del crítico (v3.23)

Un usuario crítico usó la app dos veces (`docs/AUDIT/2026-12-17/90` y `91`);
esto es lo que se nota al usarla.

| Funcionalidad | Desde |
|---|---|
| **«Nuevo beat» con kit**: kick, clap, hat, open hat y 808 ya en el rack y ruteados a los inserts 1–5, en un paso de deshacer. En la pantalla de inicio, en Archivo y en Ctrl+K | v3.23 |
| **Preparar la voz** antes de grabar: entrada, nivel con aviso si no llega señal, a qué pista va y la latencia. La voz (y «Grabar con autotune») va al primer insert libre, nunca al de otro sonido | v3.23 |
| **Export pensado para seguir en FL**: pico a −6 dBFS, stems por canal con su nombre (`beat-01-Kick Trap 01.wav`), el slide del 808 como pitch bend en el `.mid` y dither TPDF opcional a 16 bits | v3.23 |
| **Toma compensada** con la latencia de la mezcla (PDC) aunque no se haya calibrado | v3.23 |
| **Compensación de latencia de inserts**: Autotune y limitador ya no retrasan su pista | v3.23 |
| **Medidor del master estéreo** (L y R en dB) y escalas del Mixer legibles | v3.23 |
| **Audio importado sin sorpresas**: no se transforma solo; tempo y tonalidad leídos con el tempo del proyecto (un trap a 140 ya no sale a 70) | v3.23 |
| **Idioma**: los nombres de fábrica (canales, clips, inserts, partes del compositor) se pintan en el idioma de la interfaz, y el historial de deshacer viaja al cambiarlo | v3.23 |
| **Pantallas pequeñas**: a 1280×720 la barra va en dos filas, la escala automática no pasa de 100 % y las ventanas abiertas se escalan en conjunto sin pisarse | v3.23 |
| **Undo por gesto**: arrastrar una perilla o un fader es un solo paso de deshacer | v3.23 |

## 10 sexies. Autotune fácil y automático (v3.24)

| Funcionalidad | Desde |
|---|---|
| **Autotune automático**: al encender «Escucharme» o al grabar, la voz pasa por un Autotune con la tonalidad del tema y el estilo del género. Se apaga con una casilla, y si lo quitas no vuelve solo | v3.24 |
| **Vista Simple**: cómo quieres sonar, una «Fuerza» de natural a robot, tonalidad, tipo de voz, la nota que cantas y la que sale, y «¿Suena raro?» con arreglos de un clic. La Avanzada conserva todas las perillas | v3.24 |
| **Aviso de tonalidad**: si el tema cambia de tono y el Autotune no lo sigue, se iguala con un clic | v3.24 |

## 11. Export / render

| Función | Versión |
|---|---|
| WAV 16/24/32-bit float | v0.1 |
| Selector de sample rate (44.1–96 kHz) | v0.6 |
| Render offline (más rápido que tiempo real, mismo kernel DSP) | v0.1 |
| **Stems** (un WAV por pista de mixer usada, en un solo pase) | v0.1 |
| Tail de reverb/delay (2 s en el motor) | v0.1 |
| Tail configurable desde la UI (0–8 s) | v0.6 |
| Normalización a **-14 LUFS** opcional (flujo streaming Orbit) | v0.1 |
| Fuente: canción completa o patrón | v0.1 |
| Export de la **selección** de la playlist (la región marcada en ese momento) | v1.0 |
| MP3 a 192 kbps junto al WAV | v0.5 |
| FLAC sin pérdida (codificador propio: FIXED + Rice, bit-exacto vs ffmpeg) | v0.6 |
| **OGG (Ogg FLAC)**: lo que faltaba no era un códec, era el CONTENEDOR — y ese sí se escribe. Páginas Ogg con su CRC (el del formato, no el de zip), tabla de trozos y granulado, con el mapeo de FLAC sobre Ogg: un `.ogg` de Orbit es sin pérdida y lo abre cualquier reproductor. Verificado con ffmpeg: decodifica bit a bit igual que el original | v1.9 |
| Opus propio — **HECHO**. Códec entero escrito en casa (range coder, MDCT, PVQ, energía, asignador, contenedor), con la RFC 6716 como referencia. Verificado contra ffmpeg: 12 configuraciones con correlación 0,997-1,000, retardo cero y ganancia 1,000 (`tools/qa/opus-verify.ts`). El export ya ofrece `.opus` de 64 a 256 kbps. Falta afinar decisiones (postfiltro, transitorios, dispersión adaptativa) para acercarse a libopus en calidad por bit | v2.8 |
| **La inclinación del reparto ya no es fija**: `alloc_trim` sale de la pendiente del espectro (momento de primer orden, portado de `alloc_trim_analysis`) en vez de estar clavada en neutro. Con el 5 fijo, un acorde recibía el mismo esfuerzo en las bandas vacías que en las que llevaban la música. Y hay con qué medirlo: `tools/qa/opus-quality.ts` codifica la misma señal con Orbit y con libopus al mismo bitrate y compara las dos con el original — la distancia media bajó de −2,06 a −1,21 dB. La dispersión adaptativa se implementó y no entró: la SNR no ve lo que hace, salió neutra, y sin poder demostrar la mejora no se sube | v3.4 |
| Export MIDI multipista junto al WAV (flujo FL de Orbit: .mid + wav) | v0.2 |
| **El export de stems deja de clonar el proyecto por pista**: `renderOpts.samples` lleva el audio entero y se pedía un stem por petición, o sea una copia completa de cada uno. Ahora van por lotes de 4 — medido, 88,5 ms de clones pasan a ~24 — y no todos juntos, porque eso deja 649 MB de RSS vivos contra 132. El progreso llega desde el worker, casado por id, y el watchdog se rearma en cada mensaje | v3.5 |
| **El encoder Opus, medido con oído**: el banco de calidad tiene ahora una medida perceptual (PEAQ simplificado sobre el modelo de la BS.1387) además de la SNR, y **para decidir manda ella**. Con eso entró la dispersión adaptativa —que llevaba fuera por medirse neutra en SNR— y se vio que el agujero grande eran los transitorios. La distancia media a libopus pasa de −3,59 a **−1,52 dB** de patrón | v3.5 |
| **Detección de transitorios**: la trama se parte en 8 MDCT de 2,5 ms cuando hay un ataque, y `tf_analysis` decide banda a banda cuánta resolución temporal se queda. El pre-eco de un click aislado baja de −12,6 a **−32,5 dB**, por delante de libopus (−31,6) | v3.5 |
| **Y un bug de sincronía que arrastraba desde el primer día**: el encoder marcaba la trama como silencio y seguía escribiendo, mientras el decodificador —al leer esa bandera— descartaba el resto y dejaba todas las bandas en silencio. Los dos lados predecían desde sitios distintos y el desfase se amplificaba banda a banda. Se oía en cada golpe del pack de batería, que es donde hay silencio digital entre golpes | v3.5 |
| **Un stem que falla ya no se lleva a los hermanos de su lote**: como los stems se piden de cuatro en cuatro, una excepción tiraba el lote entero y perdía hasta tres ya renderizados con éxito. Ahora cada pista va aislada y el export SIGUE — escribe los buenos y avisa de cuál faltó, con su motivo | v3.6 |
| **Cancelar un export a medias**: doce stems tardan minutos y hasta ahora solo se podía esperar o matar la app, lo que deja archivos a medio escribir. Botón con el estado a la vista, y la cancelación atendida en tres capas: entre lotes, entre pistas del lote y **dentro** del render de una pista, que era el punto que faltaba (una sola pista larga ya tarda). El checkpoint del bucle caliente no añade una comparación al caso común —cuelga del mismo `if` que ya pagaba el progreso, medido en −3,79 %, dentro del ruido— y en la app el corte real es un `terminate()` del worker. Lo ya escrito se conserva, mismo criterio que la v3.6 para el stem que revienta; y nada queda a medias porque el corte se lee ANTES de empezar cada archivo, nunca contra uno en marcha | v3.8 |
| **Exportar por destino**: tres tarjetas —«Para streaming» (master a −14 LUFS en WAV de 24 bits y un MP3 de cortesía), «Para seguir en FL» (WAV sin normalizar, MIDI multipista y stems) y «Demo MP3»— que solo rellenan opciones; todo sigue visible y editable en «Opciones avanzadas», que ya no se pliega sola al tocar una casilla. El panel recuerda lo último que exportaste | v3.19 |
| **Aviso de LUFS antes de exportar**: dice cuánto mide el master y cuánto lo va a mover la normalización (con el mismo tope que el motor: `min(objetivo − LUFS, −pico)`). Al abrir Exportar se mide el tema sin darle play, con el mismo render offline del export, en un worker aparte y con una pausa de 400 ms tras cada cambio; se cancela al cerrar o si el proyecto cambia. Nunca da el silencio por una medida (por debajo de −70 LUFS es «sin medir», no «−120,7 LUFS») ni enseña la medida de otra canción | v3.19 |

## 12. Colaboración en tiempo real

| Función | Versión |
|---|---|
| Sesión compartida por **código de room** (crear/unirse, 6 caracteres) | v0.1 |
| Edición simultánea sin conflictos (CRDT Yjs, log de comandos) | v0.1 |
| Reconexión automática con backoff | v0.1 |
| Lista de conectados con nombre y color | v0.1 |
| Cursores remotos en playlist y piano roll (caret con nombre y color) | v0.3 |
| "Está editando X" en el panel (Playlist, Piano Roll · canal, Mixer · pista…) | v0.3 |
| Undo **por usuario** (tu Ctrl+Z no deshace lo del otro) | v0.1 |
| Servidor propio (`apps/server`) con persistencia de sesiones y /health | v0.1 |
| **Cuánta gente cabe en la sala, ajustable**: campo "Caben" en el panel (2-64, por defecto 16) o `ORBIT_ROOM_CAPACITY` en el servidor suelto; `/health` publica `rooms`, `conns` y `roomCapacity`, y el panel enseña "N conectados de M" | v1.3 |
| **Hospedar para otras máquinas**: casilla "Abrir a la red" en el panel (apagada por defecto). Encendida, el servidor de la app escucha en `0.0.0.0` y el panel enseña las IPv4 para compartir; apagada, solo esta máquina. Sin contraseña: entra quien llegue al puerto y sepa el código | v1.3 |
| **Elegir la dirección**: desplegable "Escucha en" con las IPv4 reales de la máquina, etiquetadas y ordenadas (Radmin VPN y demás VPN primero, luego LAN, al final lo virtual y el 169.254), más "solo esta máquina" y "todas las redes". Si la elegida ya no está, arranca en local y lo dice; con una IP concreta, el panel da la dirección a compartir, la copia y ofrece dejarla en tu propio campo Servidor (localhost deja de valer hasta para el que hospeda) | v1.4 |
| **Al que no cabe se le dice por qué**: los cierres 1013 (sala llena) y 1008 (código inválido) cortan la reconexión y suben el motivo del servidor a la pantalla, en vez de reintentar en silencio hasta el timeout | v1.3 |
| **Un color por persona aunque repitan nombre**: el color sale del nombre y todo el mundo entra como "Productor", así que quien choca con alguien de clientId más bajo se aparta al primer color libre (converge sin negociar). Los nombres repetidos se numeran en la lista | v1.3 |
| **Contraseña de sala**: la puerta, con el esquema de SCRAM reducido a lo justo. La contraseña NO viaja —el cliente firma con ella un nonce que pone el servidor, así que la prueba es distinta en cada conexión— y el servidor guarda un hash de un hash, con el que tampoco se puede entrar. Mientras alguien está en la puerta no se le mira nada más (ni sync, ni presencia, ni audio) y la sala ni siquiera se crea; una prueba por conexión, 20 s de margen, y fallar cierra con 1008 y su motivo. La pone y la quita el productor desde el panel, y cambiarla no echa a los que están dentro | v2.0 |
| **Modo seguidor**: tu vista sigue la de otro (editor, patrón, canal, caret) | v1.0 |
| **Chat de sesión** por el mismo documento Yjs, con notas ancladas a un compás | v1.0 |
| **Permisos por rol** (productor / invitado / oyente) aplicados en el log de comandos | v1.0 |
| **El rol lo reparte y lo hace cumplir el SERVIDOR**: hasta v1.7 era autodeclarado (cambiar un campo bastaba para ascender). Ahora el primero que entra es productor, los demás invitados, y el productor reparte desde la lista de la sala; si se va, hereda el más antiguo. El servidor juzga cada entrada del log con el rol que ÉL tiene apuntado y retira la que no pasa — borrar es una operación normal del CRDT, así que converge y el infractor re-deriva su proyecto | v1.8 |
| **Streaming del master de la sesión**: "Emitir mi master" manda tu salida final (por un mensaje que el servidor reparte y no guarda) y el botón **Oír** de cada fila la reproduce en tu máquina, fuera del kernel y con su propio volumen. Cierra el "¿lo estás oyendo igual que yo?"; es monitorización, la referencia sigue siendo el render | v1.8 |
| El stream va **comprimido** con el ADPCM propio (4 bits por muestra): 192 kbit/s en vez de los 768 de v1.8, con cada trozo codificado desde cero para que un paquete perdido no arrastre al siguiente. El tipo de codificación viaja en el mensaje, así que un trozo crudo sigue siendo válido | v1.9 |
| **Los sonidos viajan por la sala**: los samples se publican por hash en el mismo documento Yjs y se rehidratan en el kernel del otro. Antes solo viajaban los comandos, así que un canal sampler o un clip de audio sonaba en tu máquina y era MUDO en la suya salvo que él hubiera pinchado ese mismo sonido de fábrica antes. Topes: 16 MB por sample, 64 MB por sala; el contenido de fábrica no viaja (se resuelve por ruta en las dos) | v1.1 |
| Reconciliación al conectar, al registrar un sample y tras cada resincronización (join y replay dejaban el proyecto lleno de referencias y el kernel vacío) | v1.1 |
| **Congelar tu audio** mientras el otro trastea: los comandos remotos se siguen aplicando al modelo, pero tu motor se queda con el último snapshot hasta que lo sueltas. No silencia al otro — lo que oyes es tu propio motor tocando el proyecto común | v1.1 |
| Aviso de "N sonidos de la sala todavía no están disponibles aquí", con nombres | v1.1 |
| **Gente en la red local**: los que tienen Orbit abierto en la misma red salen en el panel, se guardan como amigos y se les invita de un clic; al otro le llega un aviso con el botón de entrar. Baliza UDP multicast con TTL 1 (no sale de la subred), sin servidor central ni cuentas. Escuchar es siempre —es lo que hace que lleguen las invitaciones—; anunciar tu nombre es opcional | v2.4 |
| **Invitaciones caducables**: el productor crea llaves con caducidad (15 min a 1 día) y usos (1, 3 o 10), las ve en una lista con lo que les queda y las revoca. Entrar con una no pide la contraseña. El servidor guarda SHA-256 del secreto y el token se enseña UNA vez: ni él lo puede repetir | v2.5 |
| **Invitar de un clic**: el botón de la red local adjunta un token de un uso y media hora, así que al otro le llega un aviso con «Unirme» que entra directo, sin contraseña ni código dictado | v2.5 |
| **La invitación no entra sola**: llega, se enseña quién invita y a qué sala, y decide el usuario. Lo que llega por el socket se valida entero (versión, tamaño, id, código de sala) y la URL tiene que ser ws/wss, o quien invita elegiría a qué se conecta el invitado | v2.4 |

## 13. Claude integrado

| Función | Versión |
|---|---|
| Servidor **MCP** expuesto por la app (`.mcp.json` en el repo, stdio→WS) | v0.1 |
| **40 tools** (22 en la v0.1; `list_library` y `load_sample` en la v3.11; las doce del compositor y de edición en la v3.18; `tune_to_song` en la v3.19; `move_effect` y `use_take` en la v3.20; `voice_over_beat` en la v3.23): proyecto, notas, canales, steps, keymaps, patrones, clips, tempo/swing, mixer, efectos, automatización, render, análisis, consejo de mezcla, packs de sonidos, librería y carga de samples, compositor de beats, riff, transformaciones de notas, borrado, secciones, afinar la voz al tema, voz por encima del beat, undo/redo | v0.1 |
| Todas sus ediciones pasan por el bus de comandos → undo separado del tuyo | v0.1 |
| **Panel de Claude**: feed de actividad en vivo (qué tocó, con qué resultado) | v0.1 |
| Análisis de mezcla (`analyze_mix`: LUFS, peak, balance por bandas, correlación) | v0.1 |
| Claude en la lista de presencia de la sesión (fila propia bajo su usuario) | v0.3 |
| Campo de petición en el panel (viaja adjunta al siguiente get_project de Claude) | v0.5 |
| **Asistente de mezcla** (`advise_mix`): diagnóstico por tilts de banda, LUFS y fase, con cadena propuesta y opción de aplicarla | v1.0 |
| **Claude genera packs a demanda** (`generate_pack`): "12 hats de drill" salen renderizados con el motor real y aterrizan en la librería; con `addChannels` los mete además en canales sampler del proyecto | v1.7 |
| **Claude compone** (`compose_beat`, `recompose_part`, `compose_from_reference`): encargos concretos —género, tonalidad, escala, tempo, progresión, partes— montados como partes separadas en un paso de undo; `learn_style` y `analyze_reference` miden audios; `riff`, `transform_notes`, `delete_channel`, `delete_pattern` y `sections` para editar lo compuesto | v3.18 |
| **Claude afina la voz al tema** (`tune_to_song`): afina un clip de audio con la misma tubería que el panel «Afinar al tema» (el host lo pone la app, `claudeTuneHost` en `state/flow-tune.ts`), sin abrir el editor. La afinación es un paso de undo con el origen de Claude; si el tema no tenía tonalidad, la que leyó se guarda en un paso propio, también deshacible. Devuelve a Claude la tonalidad, los acordes por compás y el error medio antes y después, en cents | v3.19 |
| **«Voz por encima del beat» y el consejo de mezcla como comandos**: `planVoiceOverBeat` y `adviceCommands` (en `claude-bridge`, puros y sin Claude) devuelven comandos del bus; los usa el botón del Mixer y nombran las pistas como las enseña el Mixer («Voz», «Beat»), no «Insert 1» | v3.19 |

## 13 bis. Compositor de beats (v3.18)

| Función | Versión |
|---|---|
| **Compositor local** (ventana «Compositor de beats»): un beat entero —bombo, caja, hats, percusión, bajo/808, acordes, melodía y FX— con **cada parte en su canal, patrón y pista de playlist**, secciones del arreglo y cadena del master; determinista por semilla y en un solo Ctrl+Z | v3.18 |
| Seis presets de género: **trap**, **reggaetón**, **neo perreo**, **boom bap**, **techno** (134) y **rave** (156), con patrones de batería probabilísticos, bajo, armonía, melodía y sonidos propios de cada uno. Trap, reggaetón, neo perreo y boom bap tocan su **batería sampleada** de la librería de fábrica —kits propios de cada género: trap, reggaetón (caja «boxy»), neo perreo (bombo clipeado, caja rota) y boom bap «SP-1200» de 12 bits—, **instrumentos grabados** multisampleados (nylon y piano en reggaetón; Rhodes, vibráfono y bajo tocado en boom bap; piano y cuerdas en trap) y FX de fábrica; techno y rave, el kit sintético. Las reglas de cada género (caja en el 9 del trap y en el tresillo del dembow, glide del 808 solo al cerrar la frase, swing MPC ~59 % y microtiming por pieza en boom bap, bucles de 1-2 acordes en neo perreo) salen de una investigación de producción y se miden contra beats reales. Los cuatro urbanos tocan una **forma de canción de rap** (intro, hooks de 8, versos de 16, corte antes de cada hook; 2-3 minutos) en vez de la de club; techno y rave siguen con intro/subida/drop. El 808 y el bajo se agachan con el bombo (sidechain), los bombos van afinados a la tonalidad y el master de los urbanos limita por true peak a -1,2 dBTP | v3.18 |
| **Variantes de género** (selector bajo el género en el panel; `variant` en `compose_beat`, listadas en `list_genres`): **reggaetón de los 2000** por defecto (dembow seco, caja de crack, redobles de timbales metálicos al cerrar la frase y al entrar el hook, platillo en cada hook, cuerdas en staccato) y el **moderno** como variante; **neo perreo de club** por defecto (dembow con kit saturado, supersaw, arpegio de trance o lead de ringtone, láser en el hook) y el **oscuro** como variante; trap **melódico** (el de siempre), **duro** y **sin melodía** (808 en Re1-Fa1, forma larga de 2:08 con breakdown). Sin variante, los beats son idénticos a los de antes | v3.18 |
| **Perfiles de estilo**: entrenar con una carpeta o soltando audios; se mide tempo (con candidatos), tonalidad, groove por semicorchea en grave/medio/agudo, swing, brillo y suciedad — sin guardar audio ni notas — y el compositor lo usa en los géneros que encajan | v3.18 |
| **Referencia**: soltar una pista saca beats nuevos con su temática (tempo, tonalidad, groove, carácter) sin copiar sus notas, y sugiere el género | v3.18 |
| **Sonidos nuevos por beat**: presets de Prisma/Nova y Orbit Sub con macros y perillas movidas dentro de rangos seguros, empujadas por el brillo y la suciedad del perfil | v3.18 |
| **Melodías con frase** (pregunta, respuesta, cima y cierre), armonía con función, 808 que enlaza y batería por frases en los géneros urbanos | v3.24 |
| **Carácter** (Auto, Oscuro, Emotivo, Con energía; `mood` en `compose_beat`) y **«Otra melodía»** sin tocar el resto | v3.24 |
| Recomponer **una sola parte** (otra melodía, otro bajo) con o sin sonido nuevo, sin tocar el resto | v3.18 |

## 13 ter. Letras, Apuntador de letras y stems — IA local (v3.18)

Todo corre en el equipo: el main baja los modelos UNA vez desde Hugging Face
(revisión fijada, tamaño y sha256 verificados) a la carpeta de datos de la app
y los ejecuta con onnxruntime en un worker. El audio no sale de la máquina.

| Función | Versión |
|---|---|
| **Transcribir los audios** (menú de la pista → «Transcribir letra»): Whisper small (250 MB, preciso) o base (77 MB, rápido), idioma forzado o automático, con el **tiempo de cada palabra**; la letra se corta en líneas sola (pausas, puntuación, ≤ 8 palabras) y se guarda en el proyecto por sample — viaja en el `.orbit`, por la colaboración y con Ctrl+Z | v3.18 |
| **Apuntador de letras** (ventana propia; se llamó «Teleprompter» hasta la v3.19, y la paleta lo sigue encontrando por ese nombre): lee la letra de UNA pista —se elige arriba o **arrastrando la cabecera de la pista** encima— y la coloca en el tiempo de la canción con la misma relación que el motor: si mueves, recortas o estiras el clip, la letra se recoloca sola. La línea que suena se ilumina y se centra, palabra a palabra; clic en una palabra salta ahí | v3.18 |
| **Corregir la letra en el sitio**: doble clic en una línea para reescribirla (reparte su tiempo entre las palabras nuevas), partir y unir líneas, adelantar/atrasar una línea 0.1 s, y «Ver toda la letra» para pegarla entera | v3.18 |
| **Separar stems** (menú de la pista → «Separar stems…»): HT-Demucs saca voz, melodía, 808/bajo y batería; la batería se parte además en **kick, snare/clap y hi-hats** con máscaras STFT que suman la batería exacta. Cada stem sale en su pista debajo de la de origen con los clips en el mismo sitio (offset, recorte, stretch, pitch, fundidos), por la misma pista de mixer; el original queda muteado para comparar, los stems vacíos no crean pista y todo es un solo Ctrl+Z | v3.18 |
| **Ajustes → IA local**: estado de cada modelo, descargar/cancelar/borrar, modelo e idioma de transcripción | v3.18 |

## 14. Apariencia y temas

| Función | Versión |
|---|---|
| Tema **oscuro** (defecto) y **claro** | v0.1 |
| Tema **acrílico**: blur real del escritorio (DWM `backgroundMaterial`) | v0.1 |
| Controles de ventana estilo Windows o **semáforo macOS** (opción) | v0.1 |
| Customizador: acento (paleta + picker), transparencia y tinte del vidrio | v0.1 |
| Guardar/borrar temas custom con nombre (persisten en settings) | v0.1 |
| **Exportar/importar tema** como `.orbittheme.json`, con validación que dice qué falla | v1.0 |
| Iconografía SVG propia minimalista estilo Mac (26 iconos) | v0.1 |
| **Escala de UI 80–150 %** (incluye el shim que devuelve las coordenadas de canvas a px de layout: sin él los clics caen desplazados) | v1.0 |
| Fuente de interfaz (6 pilas del sistema) y radio de esquinas por token | v1.0 |
| **Acabado Suave (iOS sutil) por defecto**: esquinas más generosas, sombras aireadas y transiciones de 150–200 ms en popups, menús y controles. «Clásico» devuelve el aspecto exacto de la v3.14 (sin transiciones y con el radio grande igual al normal) | v3.15 |
| **Animaciones on/off**: apagarlas las elimina de verdad (`none`), también con `prefers-reduced-motion` | v3.15 |
| **Menús translúcidos** en oscuro/claro (82 % + blur); en acrílico el vidrio ya es del tema y no se duplica | v3.15 |
| **Más contraste del texto en el tema Acrílico**, medido sobre los tokens reales de `tokens.css` | v3.19 |

## 15. Sistema de ventanas y atajos

| Función | Versión |
|---|---|
| Ventanas internas movibles/redimensionables/cerrables con z-order (como FL) | v0.1 |
| **Maximizar y restaurar** con botón en la cabecera, doble clic sobre ella o **Ctrl+Alt+←/→/↑/↓** (media pantalla / maximizar, ↓ devuelve). Arrastrar contra un borde acopla a media pantalla con previsualización; si el escritorio no da para dos mínimos, manda el área entera. Una ventana que ya llena el escritorio sin estar maximizada deshabilita el botón y lo explica | v3.15 |
| **Asas en los paneles laterales** (Biblioteca y Claude): arrastrar, flechas (Shift = paso fino) y doble clic al ancho de fábrica. El ancho persiste en settings.json y `loadPanelWidths()` corre antes de restaurar el escritorio para medir el área real | v3.15 |
| **Diálogo de nombre propio** (`askName`): sustituye los cinco `window.prompt` que Electron 43 ya no soporta (plantilla, layout, patrón, sección). Modal nativo, último pedido gana, cancelar devuelve null y el foco vuelve a quien lo abrió | v3.15 |
| **La memoria del escritorio guarda la caja de descanso** de una ventana maximizada (el modelo de layout no tiene «maximizado») y migra las cajas viejas que llenaban el área, que no se podían mover | v3.15 |
| **Menús flotantes por portal** (`MenuPortal`): van al `body` del documento del ancla y se colocan midiéndose contra ESA ventana. Antes eran `position: fixed` dentro del editor, y cualquier ancestro con `transform`, `will-change` o `backdrop-filter` los recortaba — por eso el menú de pista de la playlist no aparecía nunca y los demás fallaban solo en tema acrílico | v1.1 |
| **Z-order acotado**: los z de las ventanas se renumeran en un rango pequeño. Antes crecían 1 por cada clic sin techo y acababan tapando los menús contextuales (1000) y la paleta de comandos (1200) | v1.1 |
| **Ventanas desacoplables**: sacar cualquier editor a una ventana nativa del OS | v0.6 |
| **Su sitio se recuerda** (monitor incluido) y se comprueba contra las pantallas de ahora: si aquel monitor ya no está, o la resolución encogió, arranca donde se vea — una ventana restaurada fuera de pantalla existe, roba el foco y no se puede agarrar | v1.6 |
| **Se restauran al arrancar**: los editores que estaban fuera vuelven a salir en su ventana | v1.6 |
| **Teclado dentro de la ventana desacoplada**: sus pulsaciones se reenvían a la principal, que es donde escuchan los atajos y las teclas del piano (no se reenvía lo que se escribe en un campo) | v1.6 |
| Barra propia de cada ventana: **siempre encima** (persistido) y **devolver** a la principal | v1.6 |
| Toolbar con play PAT/SONG directos y botones de todas las ventanas | v0.6 |
| Modo compacto Zen (oculta librería y paneles de un clic) | v0.6 |
| **Layouts de ventanas**: tres predefinidos (Componer, Mezclar, Arreglar) y los que guardes en el proyecto | v1.0 |
| **El escritorio vuelve a salir como lo dejaste**: la disposición viva (ventanas + navegador + panel de Claude) se guarda en settings.json y se restaura al arrancar, acotada al escritorio de AHORA (una ventana que se quedó en un monitor que ya no está vuelve a la vista). Interruptor y "Olvidar" en Ajustes | v2.1 |
| **Ayuda › Acerca de**: versión real de la app (de `app.getVersion()`), sistema, Electron, Chromium, Node y carpeta de datos, con un botón para copiar la ficha | v2.1 |
| Ventana de LFOs (toolbar, menú Ver y paleta) | v0.8 |
| Botón de grabación de perillas en el transporte (armar / capturando) | v0.8 |
| F5 Playlist · F6 Channel Rack · F7 Piano Roll · F9 Mixer · F10 Ajustes | v0.1 |
| Space play/stop · L pat/song · Ctrl+Z/Y · Ctrl+O · Ctrl+S/Ctrl+Shift+S | v0.1 |
| P / B / C herramientas del piano roll · Alt+G riff machine | v1.0 |
| Ctrl+B duplicar y Ctrl+A seleccionar (en el Piano Roll) | v0.1 |
| Ctrl+A / Ctrl+B / Supr / M / Esc en la **Playlist** (con el ratón encima: el Piano Roll tiene los suyos para sus notas) | v2.1 |
| Alt+C acorde sobre la selección · Alt+A abre el arpegiador (Esc lo cancela) | v2.1 |
| **Ctrl+E**: repite el último export sin diálogo, con sufijo incremental | v1.0 |
| **Ctrl+Shift+Supr**: borra el patrón activo (Supr a secas sigue siendo el de las notas del Piano Roll) | v1.1 |
| Menú **Patrón** en el MenuBar: nuevo, clonar, renombrar y borrar el activo | v1.1 |
| **Menús con submenús y marcas de estado**: las plantillas, los recientes y los layouts dejan de ser entradas sueltas del primer nivel, y lo que está abierto (ventanas, Browser, panel de Claude, Zen) lleva su ✓. `Ver` va por bloques con cabecera; `Editar` gana cortar/copiar/pegar/duplicar/seleccionar todo/borrar contra el editor con el turno, y deshacer/rehacer dicen QUÉ deshacen | v2.2 |
| **Los menús se manejan con el teclado**: Alt abre la barra, flechas recorren entradas y menús, → entra en un submenú y ← sale, Inicio/Fin, Esc, y escribir una letra salta a la entrada que empieza por ella. El recorrido mueve el foco de verdad (Enter y Espacio los sirve el `<button>` nativo). Alt "a secas" se detecta en el keyUP, para no pisar Alt+A, Alt+C ni Alt+arrastre | v2.2 |
| **Ayuda → Atajos de teclado (F1)**: la chuleta completa dentro de la app, agrupada y buscable, con dónde vale cada atajo | v2.2 |
| Paleta de comandos (Ctrl+K): búsqueda sin acentos, grupos, teclado completo | v0.5 |
| **Paleta por subsecuencia y con memoria**: "pr" encuentra "Abrir Piano Roll" (antes hacía falta el principio exacto), la puntuación premia iniciales de palabra sin penalizar el salto entre ellas, y sin escribir nada salen los últimos doce comandos usados (guardados en settings.json). Con texto manda la puntuación: la recencia solo desempata | v2.2 |
| Grupo "Patrón" en la paleta: nuevo, clonar, renombrar y borrar (con el nombre del patrón y los clips que se lleva en el propio título) | v1.1 |
| Multi-ventana (mixer en segundo monitor) | v1.6 |
| **La ventana principal recuerda tamaño, sitio, maximizado y monitor**: nace ya en su sitio (sin parpadeo de tamaño), espera a asentarse antes de restaurar el escritorio y reabre el último proyecto. El escritorio interno se recoloca al maximizar y deja de encogerse al restaurar. Los botones de la barra son los de Windows por defecto | v3.19 |
| **Pantalla completa (F11)**, en Ver → Pantalla completa y en la paleta | v3.19 |
| **Pantalla de inicio** al arrancar con un proyecto vacío (nunca si se reabre el último ni encima de Recuperar; se apaga en Ajustes): nuevo beat, «Grabar voz sobre un beat» (plantilla de voz, el beat a su pista «Beat» y el escritorio «Grabar voz»), plantillas y recientes. También en Ayuda → Pantalla de inicio… | v3.19 |
| **Guía del estudio**: del beat a la canción con tu voz, con los pasos «Graba tu voz» (dónde cae la toma y los modos del grabador) y «Afínala con el tema», que abre el panel de afinar | v3.19 |
| **Menús por flujo**: Archivo, Editar, **Crear**, **Grabar**, **Audio**, **Mezcla**, Ver y Ayuda. En Audio, «Afinar al tema…» y «Cuadrar al proyecto…»; en Mezcla, «Voz por encima del beat…» y «Master a -14 LUFS…» (mide la mezcla y deja en el master la cadena del asistente, sin Claude); en Grabar, una sola entrada «Preparar y grabar voz…». Los desplegables son una lista propia que no actúa con las flechas por accidente | v3.19 |
| **Un solo nombre por ventana** (`shell/window-catalog.ts`, con la convención de FL): el menú, la paleta, el escritorio, el panel lateral, la Guía y el Editor de canal leen el mismo nombre, y un test lo exige. Nova, Prisma y la vista de escenas llevan subtítulo aparte («sintetizador», «instrumento de preajustes», «lanzar patrones en vivo») | v3.19 |
| **Textos en español con un glosario** (`shell/glossary.ts`): «Arreglo 1», «Versión del arreglo …» en el historial, «Silenciar el clip», «Rejilla», «Apuntador de letras»; el glosario añade los sinónimos de búsqueda de la paleta (apuntador/teleprompter/letra, escenas/live/directo…) | v3.19 |
| **La paleta busca por coincidencia real y sinónimos**: con más de tres letras ya no casa por iniciales sueltas salvo que nada más case (para que una errata encuentre algo); los recientes se buscan solo por su nombre | v3.19 |
| **Cola de avisos con Deshacer** (`state/toasts.ts`) y **diálogo de confirmación propio**: los avisos de archivo, exportar, consolidar, grabar la toma, layouts y versiones salen en una sola cola, con prioridad, caducidad y sin repetirse (algunos carteles de recuperación y de error del grabador siguen en la franja de antes, anotado en `docs/PLAN.md`); el Deshacer del aviso solo actúa si lo último del historial sigue siendo eso. No queda ningún `window.confirm` | v3.19 |
| **Los editores recuerdan su vista** (`state/editor-view-prefs.ts`): zoom, rejilla y scroll por proyecto (en el Piano Roll, desde la v4.0, el scroll es por patrón y canal), en los ajustes y no en el proyecto | v3.19 |
| **Transporte**: «Marcar tempo» (antes TAP) y **Modo enfoque**; el título de la ventana dice el archivo y su carpeta («cero estres (C:\Beats) — Orbit Studio») o «Nuevo proyecto (sin guardar)» si se recuperó del autoguardado; «Guardar como» propone el nombre del archivo abierto. Las fechas de los carteles se escriben «hoy a las 15:53», «ayer a las 9:05» o «9 dic, 15:53» | v3.19 |
| **Maximizar trae la ventana al frente**, también por atajo, al acoplarla arrastrando hacia arriba o al restaurar el escritorio; y la navegación de Ajustes baja a una segunda fila en vez de cortar «Ac…» | v3.19 |
| **«Salir sin guardar» ya no vuelve a ofrecer recuperar** al abrir: el autoguardado de esa sesión se aparta y no se vuelve a escribir mientras se cierra | v3.19 |
| **Plantillas de proyecto**, en el Browser y en el menú Archivo: las cuatro de fábrica (trap con 808, boom bap, reggaetón y voz sobre beat) y **las tuyas**, guardadas con «Guardar el proyecto actual como plantilla…». Una plantilla es un `.orbit` normal, sin formato nuevo; las de fábrica se generan en el momento desde `PROJECT_TEMPLATES` de core, así que hay UNA sola fuente y el menú y el Browser no pueden divergir | v3.5 |
| **Aviso de versión nueva**: mira si hay una release más reciente y enseña un cartel discreto con el enlace. No es un autoUpdater: no descarga ni reinicia nada. La consulta la hace el proceso principal porque **el renderer no tiene red** (la CSP se lo prohíbe: ahí corre código que no es nuestro), y el canal IPC no acepta argumentos — la URL es fija, así que no abre superficie nueva. Falla en silencio sin red y se apaga desde Ajustes | v3.5 |

## 16. Plugins de terceros

| Función | Versión |
|---|---|
| **SDK de plugins JS** (efectos): carpeta de usuario, perillas propias, sandbox del worklet con bypass anti-crash, en vivo y en el export (docs/PLUGINS.md) | v0.7 |
| **Galería de la comunidad**: se añaden fuentes (la URL de un índice JSON publicado donde sea; formato en `docs/plugin-gallery.json`), se ve qué ofrecen y se instala de un clic. La descarga la hace el main (el renderer tiene la red cortada por CSP), lo que baja NO se ejecuta para saber qué es —se lee con el mismo parseo estático— y si no declara `createEffect` ni `createInstrument` no llega al disco. Tras instalar se re-escanea: el plugin aparece sin reiniciar. Hoy vive en Ajustes; falta llevarla al panel Explorador | v1.9 |
| **Plugins JS de instrumento** (`createInstrument`): canal propio en el rack, con bypass si falla | v1.0 |
| Puente CLAP / VST3 vía proceso host nativo (necesita host nativo con GUI embebida: proyecto aparte) | v1+ |

| **Galería firmada** (v2.7): el índice puede ir firmado (ECDSA P-256) y la firma cubre el **hash de cada plugin**, así que al instalar se comprueba que el archivo es exactamente el que se publicó. Confianza al primer uso, como SSH: la primera clave queda aceptada y un cambio **para la galería en seco** hasta que alguien compare las huellas. `tools/gallery-sign.ts` es el otro lado (generar clave y firmar) | v2.7 |
| **Un plugin puede pintar su propia vista** (`createView`): una curva de compresión, la respuesta de un EQ, las repeticiones de un delay. La frontera es **de datos, no de DOM** — lo único que el plugin toca del host es un grabador que escribe floats en un array, porque con un contexto de canvas real `ctx.canvas.ownerDocument` daría `document` y con él `window.orbit`. El `draw` corre en un Worker propio que se desarma (`fetch`, `XHR`, `WebSocket`, `navigator`… en `undefined` no reconfigurable) **antes** de compilar nada, los colores son índices a la paleta del tema, y un opcode desconocido corta el repintado. Un plugin que se cuelga pintando se mata a los 500 ms y **el efecto sigue sonando** | v3.5 |
| **Un instrumento pinta su propia interfaz en el Channel Rack**, no solo los efectos en el mixer: botón ⧉ que abre su vista en un popover. Por dentro delega en el mismo `PluginView` y el mismo worker aislado, así que no hay un segundo camino de dibujo que pueda divergir del primero | v3.7 |

## 17. Rendimiento y fiabilidad

| Función | Versión |
|---|---|
| Kernel DSP en un solo AudioWorklet, cero GC en el audio thread | v0.1 |
| Medidor de CPU en la barra de transporte (aviso por color al cargarse) | v0.2 |
| Proyecto de 100 pistas sin dropouts (objetivo QA) | v0.1 |
| Tests unitarios del DSP con render determinista — 778 tests en total. (No son los «golden tests»: ese nombre lo reserva el repo para `engine/test/golden`, que nació en la v3.7 — ver más abajo) | v0.1 |
| **El cierre del loop suelta las voces del pase anterior** (y saltar el playhead, también). Una nota que acababa justo en el final del patrón no encontraba nunca su note-off, se quedaba sonando vuelta tras vuelta —el sonido se solapaba consigo mismo— y al llenarse el pool de 64 voces se robaba la más antigua: parecía que se cortaba la PRIMERA nota mientras las de más adelante sonaban | v1.4 |
| **El playhead que amanece fuera del loop vuelve dentro**. La condición de envolver exigía `posBeats < loopEnd`, imposible al pasar de la canción (beat 200) al patrón (loop de 4): el cursor subía para siempre, no se disparaba ni un evento y no volvía a sonar nada hasta reiniciar la app. Pasaba igual con un seek más allá del final y al recortar el patrón por debajo del cursor. Además PAT y SONG llevan playheads independientes, que es donde nacía el disparate | v2.1 |
| Autosave + crash recovery (banner Recuperar/Descartar al reabrir) | v0.2 |
| **El worklet suelta los samples que ya no usa nadie**. Su mapa se escribía y no se borraba NUNCA: una sesión larga acumulaba en el hilo de audio cada byte que pasó por delante. Se cuentan siete fuentes de referencia (canal, cortes del slicer, keymap, clips, registro, pins y las raíces del kernel) **sobre el proyecto editable y no sobre el compilado** —contar ahí soltaría el audio de un clip por tenerlo muteado—, y un sample con una voz viva encima espera a que calle. Abrir otro proyecto libera el audio del anterior | v3.5 |
| **La reverb deja de gastar 34× en silencio**: al decaer sin llegar a cero el estado entraba en rango denormal y cada operación costaba un orden de magnitud más — con la CPU subiendo justo cuando la música PARA. Medido: de ~65 ns/muestra a 2000–2400 tras ~140 s de cola; con el flush, plano en 79–97 durante 12M muestras | v3.5 |
| **Los filtros dejan de escalonar al automatizar**: los coeficientes se deslizan en 5 ms en vez de aplicarse de golpe (el zipper noise sobre un barrido). Cada clase interpola donde no puede romperse — el SVF en g/k del TPT, y el biquad en coeficientes crudos, que es seguro porque su región de estabilidad es un triángulo, y un triángulo es convexo | v3.5 |
| **Cero alocaciones en el audio thread, ahora vigilado**: un test sustituye `globalThis.Float32Array` por una subclase que cuenta y afirma 0 en 32 bloques con cuatro entradas grabando a la vez. Antes era disciplina humana | v3.5 |
| **Los samples se sueltan mientras trabajas**, no solo al cambiar de proyecto. Antes la recolección únicamente corría al reemplazar el proyecto entero — y aunque hubiera corrido no habría liberado nada, porque un sample cuenta como vivo mientras siga registrado y nadie lo desregistraba. Ahora se pregunta si algún undo, redo o rama archivada puede volver a nombrarlo: el que acabas de borrar sigue vivo en el inverso de ese cambio y se conserva; el que ya cayó del historial se suelta. Cuando duda, conserva | v3.6 |
| **Denormales fuera de todos los lazos con realimentación**, no solo de la reverb: Biquad, SVF y Allpass1 en `filters.ts`, y delay, flanger y phaser. Importa porque Biquad es el EQ que corre en cada canal del mixer: un filtro resonante tras el silencio entraba en un ciclo límite permanente en rango subnormal —confirmado a 8 millones de muestras— a 73 ns/muestra contra 9-12 de referencia. El piso que se introduce queda entre 4 y 11 órdenes de magnitud por debajo del de 24 bits | v3.6 |
| **Golden tests de sonido** (`packages/engine/test/golden`): 30 renders deterministas y 2 flujos Opus (eran 25 hasta la v3.18; la v3.19 añadió `audio-clip-stretch`, `audio-clip-pitch` y `fx-autotune-hard`, la v3.20 `fx-autotune-formant` y la v3.22 `audio-clip-sustained`) que fijan el timbre. Dos capas a propósito — el hash sha256 dice QUE algo cambió, y una matriz de medidas perceptuales (LUFS, peak, 4 bandas, correlación; del total y de 8 ventanas, 0,01 dB de tolerancia) dice QUÉ cambió. El hash se compara sin condicional por plataforma, y eso está medido con Docker: el mismo bundle sale bit a bit idéntico en x64 aguantando cambio de SO y tres versiones mayores de V8. Actualizar la línea base pide `npm run golden:update --accept "<motivo>"`; nunca hay un `--update-snapshots` | v3.7 |
| **La caché de samples del render deja de crecer**: vivía en el hilo de la UI y no la vaciaba nadie. Cinco proyectos de dieciséis tomas largas acumulaban 6460 MiB; ahora quedan 1292. Se desaloja al final de `collectSamples()`, nunca antes, así que jamás tira algo que la propia llamada necesita. La verificación posterior corrigió la cota que se anunció: **no era «lo que registra el proyecto abierto»** sino «lo que registraba el último proyecto que se EXPORTÓ», porque el único barrido colgaba de `collectSamples()` — cerrar una canción y trabajar tres horas en otra sin exportar dejaba el audio decodificado de la primera entero en memoria. La medida sí era real; la frase, no. Desde que el barrido cuelga de `collectWorkletSamples` (abrir un `.orbit`, plantilla, restaurar versión, recuperar autosave) la cota anunciada es por fin la de verdad | v3.7 |
| **Las dependencias de los hooks, revisadas una a una**: cinco de los once avisos sobraban a propósito y ahora dicen por qué; los otros seis se completaron. La verificación posterior comprobó que **ninguno de los seis podía producir un fallo visible** —la dependencia que faltaba ya estaba cubierta transitivamente por otra de la misma lista, o apuntaba a una identidad estable—, así que la afirmación original («eran bugs reales») no se sostiene; el cambio sí vale, porque deja de depender de una cobertura accidental. `exhaustive-deps` pasa de aviso a error: uno nuevo rompe la CI en vez de sumarse a la pila | v3.7 |
| **El pluck recupera su punch**: `filters.ts` suavizaba los coeficientes en 5 ms para matar el zipper al automatizar, pero eso asume que `set()` se llama por bloque — y `SynthVoice`, `PrismaVoice` y `AutofilterUnit` lo llamaban por MUESTRA, con una envolvente que ya es continua, apilando un one-pole de 5 ms sobre un ataque de 5 ms. Ahora el filtro sabe de qué clase es su llamante (`CoefSource`, en el constructor: en modo `per-sample` el coeficiente de suavizado es 0, o sea la línea que desliza pasa a ser la identidad, sin ramas nuevas en el bucle de audio). Medido: 90 % del brillo a **3,42 ms en vez de 6,37**, que es exactamente la referencia sin suavizar — el one-pole no se acelera, desaparece. Y +11 dB de RMS sobre 3 kHz en los primeros 4 ms | v3.8 |
| **El fixture 25, y la lección de por qué hizo falta**: quitarle el suavizado a esos tres llamantes bajó la mordida del golden sobre `COEF_SMOOTH_SECONDS` de 7 fixtures a 3 — consecuencia lógica, no descuido. Pero dejaba sin fijar la pieza que ahora impide que vuelva el zipper (el autofiltro deslizando él mismo el corte que le llega por bloque): **ningún fixture automatizaba un parámetro del autofiltro**, así que el banco pasaba igual con esa pieza y sin ella. `fx-autofilter-sweep` existe para eso, y se comprobó quitándole la pieza a propósito: 35 medidas fuera de tolerancia y **14,694 dB** en la banda alta. Queda escrito en `docs/GOLDEN.md`: si una fila de la tabla de mordida baja, preguntate si bajó porque el motor mejoró o porque el banco dejó de mirar | v3.8 |
| **`--accept` deja de tragarse el flag siguiente como motivo**: `npm run golden:update -- --accept --force` guardaba `"--force"` como explicación del cambio de sonido **y** activaba el bypass de la guarda de arquitectura, de un solo gesto — el que cualquiera teclea sin pensar. Un espacio en blanco pasaba igual. La regla («un flag nunca es el valor de otro flag») vive en `tools/qa/cli-args.ts` y no dentro de cada script, porque el fallo era de la clase y no del archivo | v3.8 |
| **Cinco tests dejan de medir la CPU de la máquina en vez del código**: dos ya se habían visto en rojo en la CI de Windows. Los dos del cuelgue de plugin —estructuralmente idénticos, y la tarjeta solo fichaba uno— pasan a un reloj falso compartido (`fake-clock-pump.ts`), así que cuántas vueltas hacen falta para cruzar el deadline es un cálculo y no una medida de cuánta CPU había libre; se conserva la espera real entre vueltas, que es lo que demuestra que el hilo del host no se bloqueó. Donde no hay reloj que fingir, margen **medido** tras reproducir el fallo. Comprobado con veinte procesos quemando CPU en paralelo | v3.8 |
| **La CI de Windows llevaba seis pushes en rojo, y la release de la v3.8.0 se cortó encima**: un test que lee código fuente afirmaba tres líneas con `
` literales, y el checkout de Windows (`core.autocrlf=true`, el del runner `windows-latest`) entrega el archivo con CRLF — ubuntu verde y windows rojo en la misma corrida. Reproducido pasando la fuente a CRLF a propósito: la lectura de antes contesta `false` a esa aserción, la normalizada `true`. Arreglado por la clase: los tests que leen fuente entran por `read-source.ts`, que normaliza al leer — nueve en ese commit, once al cerrar la ronda, y los dos nuevos ya nacieron usándolo. No con un `.gitattributes` con `eol=lf`, y el motivo se midió: `git ls-files --eol` da 584 archivos de texto y los 584 en LF, así que no hay nada que renormalizar — lo que hay son tests que afirman sobre bytes que decide el checkout | v3.9 |
| **El grafo de dependencias entre paquetes se escribe una sola vez**. La regla dura 6 describía `ui→core,engine,collab` cuando el repo tenía **seis aristas** que eso prohíbe, repartidas en 16 archivos — ocho de ellos solo para el paquete que la regla ni nombraba. Se reescribió la regla, no el código, porque `ARCHITECTURE.md` ya describía en prosa esas aristas: la lista era de la v0.1 y nadie la remidió. Ahora vive en `tools/eslint/package-graph.json` y la leen dos — la regla `orbit/package-boundaries` que la hace cumplir, y un test que falla si CLAUDE.md o ARCHITECTURE.md dejan de coincidir con ella o con los exports reales de `core`. Con dos matices que antes eran comentarios sueltos: `engine` usa de `core` el MODELO y no el estado (cero `ProjectStore`/`applyCommand` en `engine/src`), y `ui` es el renderer, así que nada de subrutas `node/` aunque la arista esté permitida | v3.9 |
| **La regla dura 4 vuelve a describir el repo, y hay quien la haga cumplir en los `.css`**: veintitantos literales y cinco `var(--x, #hex)` con fallback salen a token (16 nuevos). Las tres paletas por editor se quedan locales y literales por un motivo técnico, no por comodidad — pintan en `<canvas>` y leen el color con `getComputedStyle()`, que NO resuelve una custom property que referencia otra (`--b: var(--a)` vuelve como el texto `"var(--a)"`). `orbit/no-hardcoded-colors` pasa a mirar también los `.ts`, y los `.css` los cubre `npm run lint:css`. Comprobado que no cambia el aspecto: muestreados los valores computados en los tres temas, cada token resuelve al literal que sustituyó | v3.9 |
| **Las tres cachés de audio del hilo de UI comparten política**: cada una se acota por su CONJUNTO VIVO, que lo define su consumidor. La del render y la de picos sirven al proyecto entero, así que un tope de entradas ahí sería dañino; la del editor sirve a UN sample y es la única a la que el barrido por proyecto no acota —los cinco samples de cinco Normalizar siguen registrados—, así que solo ella lleva tope de recencia. Y el barrido dejó de colgar de `collectSamples()`: cuelga de `collectWorkletSamples`, o sea de las cuatro puertas que reemplazan el proyecto. Medido: cinco Normalizar pasan de 6 entradas / 2.304.000 B a 2 / 768.000 B; a escala real, de ~69 MB retenidos a ~23 de techo | v3.9 |
| **El scope de la vista de instrumento mide el canal, no el máster**: `ChannelRack` pasaba `channel.mixerTrack` crudo, y un canal sin pista propia dentro de una carpeta con bus compila en el bus del grupo. Se arregló usando `trackOfChannel`, que ya existía en `core` y ya usaban MixTab, `run-export` y el executor del bridge — la quinta vez que aparece la misma pregunta y la primera en que no se escribe otra copia | v3.9 |
| **Un arrastre del deslizador de ganancia de entrada deja UN undo, no ochenta**: `patchInputRoute` despachaba sin `mergeKey`. El arreglo va en el envoltorio y la clave se deriva del propio patch (`route:${id}:${campo}`), así que cubre los tres llamantes y el próximo campo de `InputRoute` no reabre el bug. El campo va dentro de la clave a propósito: sin él, un arrastre que termina mientras se tipea el nombre se fundiría con él y un solo deshacer se llevaría el cambio de nombre | v3.9 |
| **`npm run listen:kit`**: el material que hay que ESCUCHAR, renderizado de los mismos fixtures del golden — así lo que se oye es exactamente lo que el banco fija. 25 s de cola añadida DETRÁS del contenido del fixture, o sea archivos de ~26,7 s y no de 25 (el golden corta a 1-3 para caber en la CI, y un piso de continua no se oye en dos segundos), y 24 bits (a 16 el contenedor esconde residuos que sí se oyen), más un índice que dice qué buscar en cada archivo y la referencia de libopus al mismo bitrate. Las medidas del índice salen de decodificar el `.wav` que hay al lado, no del buffer float que devolvió el motor: en la cola de la reverb el motor deja −364 dBFS de continua, que no alcanza el medio escalón de 24 bits (−144,5 dBFS), así que `encodeWav` la redondea a cero y en el archivo esos últimos 5 s son silencio digital exacto. Las dos cifras son legítimas y contestan preguntas distintas —qué hace el motor, qué va a oír quien abra el archivo—, así que donde discrepan el índice da las dos y dice cuál es cuál, con la del archivo delante; y no se pasa a float32 porque preservaría el número sin hacerlo audible: ningún convertidor baja de −144 dBFS. No renderiza el «antes» de un cambio de DSP: para eso tendría que editar `packages/engine/src`, y eso un comando no lo hace | v3.9 |
| **Un Ctrl+Z mientras normalizabas podía llevarse el audio recién creado.** Entre `engine.loadSample(nuevoId, …)` y el `registerSample` del dispatch hay una ventana en la que el sample no está sujeto por nada, y `useShortcuts` dispara el recolector justo en Ctrl+Z y Ctrl+Y. No duraba «el mismo tick» como se supuso: dentro hay dos `await` que ceden el hilo (`decodeAudioData` y `crypto.subtle.digest`). Estaba en CINCO sitios; el peor, `recorder.ts`, recorre todas las tomas con un guardado y un hash por toma y despacha una sola vez al final — cientos de ms con audio recién grabado colgando. Se sujeta con `withPinnedSample` (la API existía con cero llamantes) y, en el bucle, sosteniendo TODAS las tomas hasta el dispatch final: despachar por toma no elimina el pin, solo lo acorta, y rompería el historial y dónde caen las tomas | v3.10 |
| **El nombre de archivo era un borrado silencioso**: las ediciones se guardaban como `Edit HH.MM.SS.wav`, sin fecha, y `recording:save` pisa por nombre — la edición de hoy a las 14:03:22 se llevaba el audio de la de ayer a la misma hora, con el proyecto viejo apuntando ahí y un hash que ya no describía el contenido. El nombre pasa a derivarse del CONTENIDO, lo que además recorta el disco un 80 %: cinco Normalizar dejan 1 archivo / 8.640.044 B en vez de 5 / 43.200.220, porque normalizar deja el pico en 0,97 y de la segunda en adelante el WAV sale byte a byte idéntico. La política de borrado (anotar al escribir, barrer aparte, `discard` reversible y no `delete`, ramas archivadas conservadas vía `unreachableIds`) está escrita y probada; y el barrido está CABLEADO: `recording:discard` existe en el main, el preload lo expone y el renderer lo llama al sustituir el proyecto | v3.10 |
| **Entrar en una sala de colaboración soltaba el audio del proyecto anterior**: `join()` y `replay()` hacen `replaceProject` y el único listener solo LLENABA — el comentario que había decía «aquí es donde hay que volver a llenarlo», y era literalmente cierto. Se barre DESPUÉS de subir, porque al revés un `unregisterSample` remoto que caiga en el `await` por sample dejaría uno recién subido sin barrer hasta el próximo reemplazo. Cerró además un agujero propio: `loadedIds` rancio dejaba el sample mudo sin aparecer como ausente | v3.10 |
| **El linter de fronteras tenía cuatro puertas traseras**, todas dormidas y todas reproducidas con `eslint --stdin`: `require()` no lo miraba ningún listener, `import()` dinámico esquivaba el chequeo de nombres porque `ImportExpression` no tiene `.specifiers`, un barril que reexportara su propio `node/` colaba `ws` y `node:http` al bundle del renderer, y los alias eran una cuarta escritura del grafo que nadie sincronizaba (ahora se derivan del `tsconfig`). Un caso de test por agujero, cada uno comprobado desactivando su arreglo | v3.10 |
| **Los dos linters de color eran ciegos a `RGB(` en mayúsculas**: no eran dos bugs sino una regex sin flag `i` copiada dos veces. El predicado vive ahora una sola vez en `tools/eslint/color-literal.js` y lo leen la regla de ESLint y el script de los `.css`, con 9 tests que antes no existían. De paso, el `#` percent-encoded de una data-URI ya se caza, y `url(#dead)` deja de ser un falso positivo | v3.10 |
| **La release dice en qué estado estaba la CI de su commit**. La v3.8.0 se cortó con `CI` en failure sobre su propio SHA y nadie se enteró. Se decidió ANUNCIAR y no bloquear: un tag y la CI son triggers independientes, así que esperar puede colgarse o pedir un timeout arbitrario — y esa es la puerta que alguien se salta con prisas en un hotfix. El estado va al resumen del job, a un `::warning::` y a la primera línea del cuerpo de la GitHub Release, y `npm run ci:status` lo contesta en una línea con el mismo comando que usa el workflow | v3.10 |
| **El pan de un send dejaba 40 filas de historial por arrastre**: su `patch()` nunca aceptó `mergeKey`, y uno de sus cinco controles es un `type="range"` de 40 pasos. La clave lleva origen, destino y campo. Y la pregunta de fondo —¿puede un deslizador que despacha olvidarse la clave?— se contesta con un inventario cerrado de los 8 `<input type="range">` del renderer que se rompe si aparece un noveno, en vez de un analizador que tendría que rastrear props entre archivos | v3.10 |
| **Los contadores de fugas se pueden mirar desde la consola**: `uiAudioCacheStats()` no tenía un solo llamante, y la instrucción que una tarjeta dejó escrita («llamalo desde la consola del renderer») no se podía ejecutar porque no estaba en `window`. Va al bloque de ganchos de QA solo-DEV que ya existía, juntando los cinco contadores de la ronda | v3.10 |
| **Los `package.json` eran la cuarta escritura del grafo de paquetes**, y también mentían: cinco unidades importaban `@orbit/*` sin declararlo. Funcionaba por accidente de la topología de npm workspaces, no porque estuviera declarado. Un cuarto assert del test del grafo lo exige por contención (no igualdad: una hoja puede declarar de más), anclando en posición de import para no caer en la trampa de los comentarios | v3.10 |
| **La toma de voz se ve en la Playlist mientras se graba**: en rojo de Rec, en la pista y el carril donde va a caer, con su forma de onda creciendo (picos de 512 muestras en `state/live-take.ts`). La pista se decide con `placeTake` en seco —copia de la toma y de la memoria de pistas, comandos descartados—, así que el clip guardado al parar cae exactamente donde se veía; con loop se reparte por vueltas con la misma regla que el guardado | v3.12 |
| **El botón Voz graba a la vista**: sin pista «Voz», reutiliza la primera pista vacía con nombre de fábrica y la renombra, en vez de crear una al final (la novena de un proyecto nuevo, fuera de la vista). Si la pista de la toma no se ve, la Playlist baja sola hasta ella al llegar el primer trozo de audio | v3.12 |
| **Botones para ocultar el panel de Claude**: «Claude» en la barra de navegación, junto a «Sonidos», y una × en la cabecera del panel | v3.12 |
| **Cuadrar clips al milisegundo**: con clips seleccionados, Alt+←/→ los corre 10 ms y Alt+Shift+←/→ 1 ms, en un solo undo por ráfaga y con un aviso del total corrido. Un clip de audio en el compás 1 que hay que adelantar recorta su arranque (`audioOffset`) en vez de quedarse clavado; cada parche lleva `start`, `length` y `audioOffset` para que el inverso de la ráfaga los devuelva todos. Pensado para tomas grabadas con audífonos inalámbricos | v3.13 |
| **Retardo de grabación en milisegundos** (Ajustes): se guarda en muestras como siempre, pero se edita en ms, que es como se piensa la latencia de unos audífonos Bluetooth (150–250 ms). El flujo: cuadrar una toma a oído con Alt+flechas y poner aquí el total del aviso | v3.13 |
| **Snap «Libre»** (antes «Nada»), con los atajos de precisión explicados en el propio control | v3.13 |
| **Cable de enrutado Playlist → Mixer**: el LED de cada pista y su etiqueta de destino («→ M», «→ 3») se arrastran hasta un canal del Mixer; el Mixer pasa al frente, los canales se ofrecen y el de debajo se ilumina con el destino escrito, y al soltar el audio de la pista suena por ahí (un undo, Esc cancela). Un clic sigue siendo su acción de siempre: el umbral es de 5 px. El canal del Mixer muestra «← Pista» con lo que le entra | v3.14 |
| **Barras de scroll en la Playlist**: vertical (pistas) y horizontal (tiempo, hasta el último clip más cuatro compases), arrastrables; un clic en el carril salta y el gesto sigue | v3.14 |
| **Borrar en ráfaga con el clic derecho mantenido**: todo lo que toca el cursor desaparece al momento y se borra junto al soltar, en un solo `removeClips` (un Ctrl+Z lo devuelve todo) | v3.14 |

## 18. Novedades de la v4.0

| Funcionalidad | Desde |
|---|---|
| **Aspecto nuevo**: letra Inter, un acento con un tono para cada papel, menús de cristal, ventanas opacas y esquinas que siguen al radio elegido. Quien viene de la v3.24 lo estrena sin perder sus ajustes, y «Clásico» sigue igual | v4.0 |
| **Icono y arranque**: icono dibujado para cada tamaño, icono propio para los `.orbit`, y la ventana se abre con el logo y se funde con el estudio | v4.0 |
| **Un solo núcleo de menús**: nacen de donde se pulsa, no se salen de la pantalla, van con el teclado y dejan pulsar, arrastrar y soltar. Esc cierra solo lo de arriba, y un menú contextual enseña solo lo que se puede hacer | v4.0 |
| **Perillas y faders**: no saltan al agarrarlos, enseñan nombre y valor en una burbuja, se les escribe el número («-18», «1,2k», «40l») y se pegan al valor neutro. Mayús afina | v4.0 |
| **Una sola lista de efectos**, compacta, en el Mixer y en el canal. Un efecto de una versión más nueva se guarda, tiene nombre y se puede quitar | v4.0 |
| **Efectos sin clic** al ponerlos, quitarlos, encenderlos o apagarlos; reverb, delay y coro nuevos entran mezclados y no tapan el original | v4.0 |
| **Stop calla todo en 5 ms**, también la batería; las colas de los efectos siguen | v4.0 |
| **Aviso de cortes**: si el sonido se corta, Orbit lo dice, y una toma dice dónde | v4.0 |
| **Piano Roll**: abre donde están las notas; legato, pegar, flam, rotar, strum y trocear con vista previa; fuerza con Alt+rueda | v4.0 |
| **Rack**: cambiar el sonido de un canal soltándole otro o con las flechas, sin perder notas; duplicar canal; girar el ritmo con Ctrl+Mayús+flechas | v4.0 |
| **Playlist**: doble clic en un clip abre su patrón, «Hacer único» con Ctrl+Mayús+V y clips que se leen sobre cualquier color | v4.0 |
| **Género del proyecto**: se guarda y lo usan el Autotune, el máster y el Compositor, que respeta el tempo y la tonalidad puestos a mano | v4.0 |
| **Automatización, LFO y mando MIDI siguen a su efecto**, aunque se quite o se recupere el de delante | v4.0 |
| **Un fallo se queda en su ventana**: el beat sigue sonando y se puede volver a abrir; si falla Orbit entero, se guarda una copia | v4.0 |
| **La página web**, con el motor de Orbit dentro (`npm run web`). Sin publicar | v4.0 |

## 19. Novedades de la v4.1

| Funcionalidad | Desde |
|---|---|
| **Cada efecto, en su ventana**: gráfica, perillas, medidores de entrada, salida y reducción, preajustes y A/B. Varias a la vez, en un solo orden con los editores; Alt+F12 las quita de en medio y las devuelve | v4.1 |
| **EQ de siete bandas** que se arrastra sobre su curva, con pendientes y el espectro de antes y después | v4.1 |
| **Dinámica a la vista**: compresor, limitador y puerta enseñan sus últimos cuatro segundos; el compresor puede no oír el grave y compensar solo | v4.1 |
| **Orbit Clip**: recorte con el techo exacto; en 1x no añade latencia | v4.1 |
| **Orbit De-esser**: baja las eses, también dentro de la Cadena vocal | v4.1 |
| **Orbit Bombeo** y **«Agacharse con el kick»** (menú del canal y de la pista): el bajo se aparta en cada golpe, a tempo, con las notas de un canal o con el audio de una pista | v4.1 |
| **Orbit Tiempo**: a la mitad, repetir, frenazo o al revés, con doce pads; lo que se oye es lo que se exporta | v4.1 |
| **Limitador «Suave»** en los recién puestos; techno y rave ya no pasan de 0 dBTP | v4.1 |
| **Preajustes de efecto** medidos, y los tuyos se guardan y se borran | v4.1 |
| **Mover, duplicar, copiar, pegar y cambiar efectos** con ratón o teclado, también entre pistas | v4.1 |
| **Drive** a 4x sin notas inventadas y con «Igualar volumen»; **Delay** en tresillo o milisegundos y que se aparta de la voz; reverb, delay y coro conservan lo de los lados | v4.1 |
| **808**: suena entero, a una voz, en su nota y con slide de verdad | v4.1 |
| **Cortar audio sin clic**: el borde que queda suelto al mover, silenciar o borrar un trozo se funde solo (2 ms al entrar, 5 al salir). Dos trozos que encajan suenan igual que el entero | v4.2 |
| **Redobles** en un paso o en una nota: golpes, tresillos, rampa de fuerza y de tono. Salen en el .mid y en el .wav | v4.1 |
| **Swing por canal**, en % de MPC | v4.1 |
| **«Otra vez»** (Alt+Mayús+R): repite la última línea grabada y apila la toma. Al borrar la toma que suena, pasa a sonar otra | v4.1 |
| **Cadena vocal**: una nueva sustituye a la anterior y reutiliza el Orbit Tune que ya haya | v4.1 |
| **Orbit Tune** es el nombre en pantalla del Autotune; buscar «autotune» lo sigue encontrando y ningún proyecto cambia | v4.1 |
| **Audios que viajan con el proyecto**: aviso «Faltan N audios», «Buscar carpeta…» y «Guardar con sus audios…» | v4.1 |
| **Stems** sin la dinámica del Master, para que sumen la mezcla; el que pasa de 0 dBFS sale en 32 bits flotantes | v4.1 |
| **Exportar**: «Volumen medido» se rehace al editar y distingue una escucha parcial del tema entero | v4.1 |
| **Navegador**: los loops se oyen a tempo, en tono y al compás | v4.1 |
| **Playlist y Rack**: el patrón que se pinta se elige en la Playlist; con 32 pasos los nombres se quedan fijos y «Repetir» copia el compás 1 | v4.1 |
| **«Otro beat»** sustituye al anterior del Compositor en un solo Deshacer, y pregunta si lo has tocado | v4.1 |
| **Barra de arriba** de 88 px, roja entera al grabar; F12 quita de en medio las ventanas | v4.1 |
| **Listas con buscador** en vez de las del sistema, globos propios y ventanas vacías que dicen qué les falta | v4.1 |
| **Tema «Según Windows»** | v4.1 |
| **Autoguardado** que sigue aunque no se conteste «Recuperar»; varias recuperaciones a la vez | v4.1 |
| **Salas con versiones distintas**: se habla con la de quien va más atrás, y se avisa si a alguien no le van a abrir los efectos nuevos | v4.1 |
| **Instalador y desinstalador** con ventana propia: comprueban antes de tocar, pueden volver atrás y no borran lo que no es de Orbit | v4.1 |
| **Actualizar desde la app**, solo con lo firmado. Apagado hasta que haya clave (docs/FIRMA.md) | v4.1 |
