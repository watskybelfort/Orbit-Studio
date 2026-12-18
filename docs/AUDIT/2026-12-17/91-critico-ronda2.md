# Crítico externo — ronda 2 (2026-12-18)

Segunda pasada sobre `origin/main` (181 commits después de la v3.22.0), con las mismas reglas que la
primera: app en `dev` con un perfil nuevo y aislado, «Nuevo proyecto», pantalla de 3440×1440,
conducida por CDP. Repetí el flujo de la ronda 1: kit de trap, 808 con slide, Playlist, Mixer,
export «Para seguir en FL» a la carpeta temporal, importar ese WAV, Compositor, preparar y grabar
voz, Afinar al tema, automatización, temas Oscuro/Claro/Acrílico, inglés y 1280×720 (emulado).
Las capturas están en `out/critico-ux/ronda2/` (no se versionan). Los ficheros de prueba se crearon
y borraron en la carpeta temporal.

## 1. Estado de los hallazgos de la ronda 1

| # | Estado | Lo que vi | Captura |
|---|---|---|---|
| C-01 Rack que no enseña el patrón | **Resuelto** | El rack ocupa media pantalla y se ven los 16 pasos; los golpes de los pasos 11 y 13 están a la vista. | `03-rack-pasos.png` |
| C-02 Ventanas flotantes diminutas | **Resuelto** | Exportar, Ajustes, Compositor, Editor de audio y Automatización se abren grandes y centradas, con la acción principal en un pie fijo («Componer», «Exportar…»). El Mixer se acopla abajo, a todo lo ancho. | `10-export.png`, `12-compositor.png`, `07-mixer.png` |
| C-03 WAV para FL saturado; stems falsos | **Resuelto** | WAV de 24 bits con pico de **−6,00 dBFS** y sin muestras a fondo de escala. Salen 5 stems, uno por insert del kit, distintos entre sí (picos de −12 a −17 dBFS). Lo nuevo de los nombres va en N-07. | (medido sobre los ficheros) |
| C-04 .mid sin el glide | **Resuelto** | Hay 1405 eventos de pitch bend en la pista del 808, y el diálogo explica el rango RPN. | (medido) |
| C-05 Importar transforma el audio | **Resuelto** | «Al soltar audio» viene en **Preguntar**. Mi beat entró sin estirar, sin transponer y sin cambiar de ganancia (17,43 s, ≈10,2 compases). La etiqueta del clip está mal, ver N-06. | `11-import.png` |
| C-06 «Preparar y grabar voz» graba al momento | **Resuelto** | Abre el panel «Preparar la voz» (entrada, nivel, pista, latencia) y graba solo al pulsar Grabar. Grabar al instante vive aparte, en «Grabar voz ahora». | `14-preparar-voz.png` |
| C-07 Toma en silencio sin aviso | **Resuelto** | Mientras graba avisa «No llega señal del micro — revisa Entrada, micro y latencia», y al parar añade «La toma… se guardó en silencio». | `15-toma-silencio.png` |
| C-08 El Compositor pisa el tempo y la tonalidad | **Resuelto** | El tempo dice «Auto · 140 del proyecto» y se queda en 140. Hay un aviso antes de fijar la tonalidad y la opción «En un arreglo nuevo». Las partes que no salen se explican («No salieron: Percusión, FX…»). | `12-compositor.png`, `13-compuesto.png` |
| C-09 Nombres de pista cortados | **Resuelto** | «Pista 1…8», «Bombo», «Acordes» y «Melodía» se leen enteros. | `05-playlist.png` |
| C-10 El Mixer no orienta | **Resuelto, con pulido pendiente** | Cada canal del kit va a su insert y el insert hereda el nombre. El master tiene medidor L/R con escala, LUFS integrado (I) y corto (C), y «—» en silencio. Las escalas tienen fallos, ver N-04. | `08-mixer-zoom.png`, `09-mixer-play.png` |
| C-11 Filtros del rack | **Resuelto** | Drums 4 y 808/Bajos 1 con el kit; Drums 7, 808/Bajos 2 y Melódicos 2 después del compositor. | `02-nuevo-beat.png`, `19-claro-rack.png` |
| C-12 Piano Roll de batería | **Parcial** | El zoom inicial ya ajusta el compás al ancho. Las ghost notes de kick, clap y hats siguen apiladas en la fila Do5. No volví a abrir Orbit Drums. | `04-808-slide.png` |
| C-13 Slide invisible | **Resuelto** | Ahora dibuja la curva del glide entre las notas. | `04-808-slide.png` |
| C-14 Mezcla de idiomas | **Parcial** | Mejoró mucho («Navegador», «Fantasma», «Master · Volumen»), pero quedan restos en los dos sentidos (N-03), y el texto sobre el historial de deshacer se contradice (N-02). | `24-ingles.png`, `25-ingles-b.png` |
| C-15 Legibilidad en Claro y Acrílico | **Parcial** | Claro: pasos y notas con buen contraste. Acrílico: las ventanas ya son opacas y nada se transparenta. Pero en Acrílico la pestaña activa apenas se lee (N-05). | `19-claro-rack.png`, `20-acrilico.png`, `22-acrilico-tabs.png` |
| C-16 Editor de audio y Automatización apretados | **Resuelto** | Editor de audio ancho, con pestañas Transientes / Trocear / Afinar al tema y onda grande. La automatización va en dB (+6 / 0 / −∞) con compases en el eje. | `16-editor-audio.png`, `17-automatizacion.png` |
| C-17 F6/F7 cierran lo tapado | **Resuelto** (por lo que vi) | Con el rack tapado, F6 lo trajo al frente. Con el rack delante, F6 lo cerró. Es la regla esperada. | — |
| C-18 1280×720 | **Sigue igual** | Emulado: la barra superior ocupa 4 filas (~245 px). Caben 2 pistas de la Playlist y el Mixer corta los faders. La escala automática del 115 % (pensada para la pantalla grande) agrava el caso. | `29-1280x720.png` |
| C-19 Tipografía | **Resuelto** | Ahora hay 4 tamaños (10/11/12/13 px) y la interfaz se escala sola al 115 % en la pantalla de 3440 px. | — |
| C-20 Avisos en cascada | **Resuelto** | Tres samples dan un único aviso: «3 sonidos añadidos al Channel Rack · Deshacer». | `30-avisos.png` |
| C-21 Controles sin teclado | **Resuelto** | «+ Añadir canal» abre su menú con un clic normal (el que dispara Enter). El BPM es un `slider` enfocable, con tooltip, flechas y rueda. | — |
| C-22 «Afinar al tema» desactivado sin motivo | **No verificado** | Esta vez ya había una toma de voz, así que la entrada salía activa. | — |
| C-23 Ruta completa en el título | **No verificado** | No pude guardar el proyecto (ver §4). | — |
| C-24 Punto suelto en el knob de Swing | **Resuelto** | El knob va en línea con «Swing» y no deja puntos sueltos. | `31-swing.png` |
| C-25 Diálogos nativos superpuestos | **No verificado** | No lo reprobé, por la misma razón que C-23. | — |
| C-26 La paleta no busca sonidos | **Parcial** | «808» ya devuelve los 12 samples 808 y Sub Drop («Cargar… en el Channel Rack»). Herramientas del editor como Slide siguen sin salir. | `27-paleta.png` |
| C-27 Ajustes: idioma y búsqueda | **Parcial** | Idioma está en Apariencia y el desplegable ya no se corta. Buscar «idioma» sigue mostrando secciones que no tienen nada que ver (Color, Estilo, Lectura y tamaño). | `23-ajustes-idioma.png` |
| C-28 Avisos en la consola | **Resuelto** | Ningún error ni aviso capturado en toda la sesión, incluido abrir el Editor de audio. | — |
| C-29 «Nuevo beat» vacío; menú de instrumentos sin guía | **Resuelto** | «Nuevo beat» trae un kit (kick, clap, hat, open hat y 808) ruteado a los inserts 1–5. Cada instrumento del menú tiene su descripción («Orbit Sub — El 808: bajo con glide…»). | `02-nuevo-beat.png` |
| C-30 Indicadores de grabación siempre visibles | **Resuelto** | En un proyecto de beat no aparece «Próxima toma»; sale solo cuando hay pista de voz. | `01-arranque.png`, `05-playlist.png` |

**Recuento:** 20 resueltos (dos de ellos con matiz), 5 parciales, 1 sigue igual y 3 sin verificar.

## 2. Hallazgos nuevos

### N-01 · La voz se graba en el insert del kick (regresión) — **alta** · bug
- **Pasos:**
  1. «Nuevo beat»: el kit queda ruteado a los inserts 1–5, con Kick en el 1.
  2. Grabar → «Preparar y grabar voz…» → Grabar → parar.
- **Pasó:** se crea la pista «Voz» de la Playlist con salida **→ 1**, el mismo insert del Kick. En el Mixer, la tira 1 deja de llamarse «Kick Trap 01» y pasa a «Canal 1 ← Voz» («Insert 1 ← Voz» en inglés). El rack sigue mandando el Kick al 1. Voz y bombo comparten insert: cualquier EQ, compresor o «Cadena vocal» puesto a la voz se aplica también al bombo, y el nombre del kick desaparece del mixer.
- **Captura:** `26-voz-en-insert-kick.png`, `25-ingles-b.png`.
- **Propuesta:** la pista de voz nueva debe ir al primer insert **libre**, igual que los canales del rack y del compositor.

### N-02 · El aviso del cambio de idioma se contradice — **media** · UX
- **Pasos:** Ajustes → Apariencia → Idioma → English.
- **Pasó:** la fila de ajustes promete «tu proyecto vuelve tal cual, con su historial de deshacer». Al cambiar, el diálogo dice «esta vez el historial de deshacer no se puede llevar al otro lado», y en efecto, «Undo» se queda sin nada.
- **Captura:** `23-ajustes-idioma.png`, `24-ingles.png`.
- **Propuesta:** conservar el historial siempre o no prometerlo; si hay casos en que se pierde, decir cuáles.

### N-03 · Quedan restos de idioma en los nombres generados — **media** · pulido
- **En inglés:**
  - Se traducen «Bass», «Melody» y «Vocals», pero se quedan en español «Bombo», «Caja», «Acordes» y «Arreglo 2 · Trap».
  - Las etiquetas de los clips siguen en español («Caja · Verso», «Bajo · Verso», «Voz · toma 1»).
  - Las marcas de ruteo del Mixer, también («← Bombo», «← Melodía»).
- **En español:**
  - El clip de automatización se llama «Auto · volume».
  - El resumen del compositor dice «D Menor natural» mientras el transporte dice «Re menor natural».
  - La descripción de Orbit Sampler habla «del Browser», aunque el panel se llama «Navegador».
  - La cabecera del rack dice «Velocity».
- **Captura:** `25-ingles-b.png`, `17-automatizacion.png`, `13-compuesto.png`.

### N-04 · Escalas del Mixer con signos duplicados o cortados y tiras descuadradas — **media** · pulido
- Las marcas de los faders se leen «- -6», «--12» y «--24» (la raya de la marca más el signo menos).
- La escala del medidor del master pierde el signo por la izquierda («12, 24, 36, 48» en vez de −12…−48), y la columna derecha del master sale cortada.
- Las tiras con etiqueta de ruteo («← Voz», «← Bombo») tienen el knob y el fader más bajos que sus vecinas, y la fila se ve escalonada.
- **Captura:** `08-mixer-zoom.png`, `09-mixer-play.png`, `26-voz-en-insert-kick.png`.

### N-05 · Pestaña activa casi ilegible en Acrílico — **media** · pulido visual
- **Pasó:** con el tema Acrílico, la barra superior queda en un gris translúcido (depende del fondo de escritorio). La pestaña activa («Channel Rack F6», texto azul `rgb(90,169,230)` sobre un fondo blanco al 13 %) y el botón «Navegador» activo apenas se distinguen.
- **Captura:** `22-acrilico-tabs.png`, `20-acrilico.png`.
- **Propuesta:** en Acrílico, el texto del estado activo en blanco, o un fondo de pestaña con opacidad mínima garantizada.

### N-06 · Tempo y tono mal detectados en el clip importado — **baja** · bug
- **Pasos:** exportar el beat de 140 BPM (808 en Do) e importarlo con Ctrl+I.
- **Pasó:** el clip se etiqueta «beat-r2 · 70 · Do#»: la mitad del tempo y un semitono por encima. No transformó nada (C-05 está bien), pero la etiqueta induce a error y es lo que leerá «Cuadrar al proyecto».
- **Captura:** `11-import.png`.

### N-07 · Stems sin nombre — **baja** · UX
- **Pasó:** los stems salen como `…-canal-1.wav` … `…-canal-5.wav` y no con el nombre del insert (Kick Trap 01, Clap Trap 01…). En FL hay que abrirlos uno a uno para saber qué es cada uno.
- **Propuesta:** `…-01-Kick Trap 01.wav`.

### N-08 · Botón del Navegador partido en tres líneas — **baja** · pulido
- **Pasó:** «Cuadra con el proyecto» se parte en 3 líneas («Cuadra / con el / proyecto») y descuadra la fila de filtros (en inglés, «Fits the project», en 2).
- **Captura:** `01-arranque.png`.

### N-09 · Pequeñas incoherencias del Compositor y la Automatización — **baja** · pulido
- La descripción del género sigue diciendo «Half-time a 142» aunque el tempo será 140 (el del proyecto).
- En Automatización, «Inicio 0.00 B / Longitud 4.00 B»: la unidad «B» no se explica (son beats).
- **Captura:** `12-compositor.png`, `17-automatizacion.png`.

## 3. Veredicto

Es otra app. Lo que la primera vez frustraba en la primera hora está casi todo arreglado: el
espacio se adapta a la pantalla, «Nuevo beat» arranca con un kit ruteado, las ventanas salen grandes,
y el export para FL sale con margen, stems reales y glide en el .mid. Nada cambia el material del
usuario sin avisar. Lo que queda es sobre todo pulido (idiomas, escalas del mixer, Acrílico y
pantallas pequeñas), más **una regresión seria (N-01)**: la voz grabada cae en el insert del kick.
Es justo el flujo «voz por encima del beat», así que conviene arreglarla antes de la próxima versión.

## 4. Lo que no pude probar

- **C-22, C-23 y C-25:** guardar e importar dependen de los diálogos nativos de Windows. En esta
  sesión la ventana de Orbit no estaba al frente, y las pulsaciones automatizadas que mandé para
  rellenar el diálogo no llegaron a él. Cancelé el diálogo sin guardar y dejé de automatizarlos.
  Export e importación sí funcionaron antes de eso.
- **Oído y micro real:** no escuché nada, y el micro del perfil aislado no daba señal. El Autotune
  solo se comprobó a nivel de panel.
- **Fluidez:** reproduciendo vi frames estables de 16,6 ms (60 Hz). En la ronda 1 fueron 4,2 ms
  (240 Hz), pero lo más probable es que haya cambiado la frecuencia de la pantalla, no la app.
  No lo cuento como regresión.
- **Sin cubrir:** 1280×720 en una ventana real (fue un viewport emulado), arrastrar desde el
  Explorador, MIDI, plugins, colaboración, el panel de Claude y el flujo techno.
