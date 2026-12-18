# Crítico externo — Orbit Studio usado como productor (2026-12-17)

Sesión real sobre la app en `dev` (perfil aislado, proyecto nuevo), conducida por CDP en una
pantalla ultrapanorámica de 3440×1440 a escala 100 %. Flujo: proyecto nuevo → kit de trap a mano
(kick, clap, hats, open hat, 808) → 808 con slide en el Piano Roll → patrones en la Playlist →
Mixer → automatización → compositor de beats → export «Para seguir en FL» → guardar → importar el
WAV exportado → toma de voz → Afinar al tema → temas Oscuro/Claro/Acrílico → inglés → 1280×720
(emulado). No usé `drive-bridge.mjs`: el material lo hice a mano y con el Compositor de beats.
Capturas en `out/critico-ux/` (no se versiona). Los ficheros de prueba se crearon y borraron en
la carpeta temporal del sistema.

## 1. Resumen

**Veredicto:** el motor está bien (reproduce fluido, deshacer/rehacer sólido, export y MIDI salen
bien) y hay ideas de producto muy buenas (presets de export «para FL / para streaming», cuadrar
audio, compositor). Pero la primera hora de un productor exigente es frustrante: el espacio de
trabajo no se adapta a la pantalla, las ventanas flotantes salen diminutas y apiladas, y hay
automatismos que cambian el material del usuario sin preguntar. A un usuario de FL hoy le parecería
«prometedor pero torpe».

Lo 10 más urgente:
1. Channel Rack de ~340 px por defecto: solo se ven 7 de 16 pasos (C-01).
2. Ventanas flotantes diminutas y apiladas, con el botón principal escondido bajo el scroll (C-02).
3. El WAV «sin normalizar para FL» sale con pico a 0,00 dBFS y 1908 muestras a fondo de escala, y los «stems» son una copia del master (C-03).
4. Importar audio lo estira, lo transpone y le baja la ganancia sin preguntar, por defecto (C-05).
5. «Preparar y grabar voz…» empieza a grabar en el acto (C-06).
6. El Compositor cambia el BPM (142 → 141) y la tonalidad del tema aunque decía «Auto · 142» (C-08).
7. Nombres de pista cortados en la Playlist («Pista 1» → «Pista», «Melodía» → «Meloc») (C-09).
8. El Mixer no ayuda a mezclar: todo va a Master, la tira del master no tiene escala y marca -120,7 LUFS en verde (C-10).
9. El .mid pierde los slides del 808 (C-04).
10. Mezcla de idiomas en los dos sentidos y temas Claro/Acrílico con problemas de legibilidad (C-14, C-15).

## 2. Hallazgos

### C-01 · El Channel Rack no enseña el patrón
- **Dónde:** Channel Rack, disposición por defecto tras «Nuevo beat».
- **Qué hice:** cargué Kick/Clap/Hat/Open hat y programé el kick en los pasos 1 y 11 y la palmada en 5 y 13.
- **Esperaba:** ver los 16 pasos, como en FL.
- **Pasó:** el panel mide ~340 px y el Piano Roll ~2600 px: solo se ven 7 pasos y hay que desplazarse en horizontal. El kick del paso 11 y la palmada del 13 no se ven. En la pantalla de 3440 px sobran dos tercios del ancho.
- **Captura:** `out/critico-ux/06-rack-zoom.png`, `11-steps.png`.
- **Severidad:** alta · **Tipo:** UX / pulido visual.
- **Propuesta:** el ancho mínimo del rack debería mostrar el patrón entero (16 pasos y lo que dure el patrón), y que el reparto se adapte al ancho de la ventana. El Piano Roll no debería quedarse con el 75 % del espacio si no hay ningún canal melódico.

### C-02 · Ventanas flotantes diminutas, apiladas y con la acción principal escondida
- **Dónde:** Mixer (F9), Exportar, Ajustes, Compositor de beats, Editor de audio, Automatización.
- **Qué hice:** abrí cada una en una ventana de 3440×1440.
- **Pasó:** todas se abren en la esquina superior izquierda con un tamaño de entre ~480×350 y ~730×600 px, unas encima de otras (Ajustes sobre Mixer sobre Exportar). El Mixer enseña 8 de 25 canales. Exportar obliga a hacer scroll para ver las opciones avanzadas. En el Compositor, el botón **Componer** quedaba en y=886, por debajo del borde de la ventana (846): para usarlo hay que descubrir que la ventana tiene scroll.
- **Captura:** `24-playing.png`, `27-export.png`, `28-export-fl.png`, `30-ajustes.png`, `40-compositor.png`.
- **Severidad:** alta · **Tipo:** UX / pulido visual.
- **Propuesta:** un tamaño inicial proporcional a la ventana, posición en cascada o centrada y no encima de otra flotante, y la acción principal fija en un pie que no se vaya con el scroll. El Mixer, acoplado abajo como en FL.

### C-03 · El export «Para seguir en FL» satura y los stems no son stems
- **Dónde:** Exportar → «Para seguir en FL» (WAV sin normalizar, .mid y stems).
- **Qué hice:** exporté 4 compases (kick, clap, hats, open hat y 808 C long; todo a 0 dB, sin efectos) a la carpeta temporal y analicé el WAV.
- **Pasó:** WAV de 24 bits/44,1 kHz con **pico de 0,00 dBFS y 1908 muestras a fondo de escala** (clipping o limitador pegado a 0, sin margen para seguir mezclando en FL). Los «stems» fueron un solo `…-master.wav` **idéntico byte a byte** al WAV principal: como los canales nuevos van todos a Master, no hay «una pista de mixer por stem».
- **Captura:** `28-export-fl.png` (medidas hechas sobre el fichero, que luego se borró).
- **Severidad:** alta · **Tipo:** bug.
- **Propuesta:** para FL, exportar con margen (por ejemplo pico a -6 dBFS o en float de 32 bits sin limitar) y avisar si hay muestras recortadas. Stems por canal del rack cuando todo va a Master, o avisar de que solo saldrá el master en vez de duplicarlo.

### C-04 · El .mid pierde el glide del 808
- **Dónde:** el mismo export, fichero .mid.
- **Qué hice:** marqué 4 notas del 808 con Slide y analicé el .mid.
- **Pasó:** 6 pistas con nombre (bien) y 16 notas del 808, pero **0 eventos de pitch bend** y ninguna marca de portamento. En FL el 808 llega sin el glide, que es justo la seña del flujo.
- **Severidad:** media · **Tipo:** falta funcionalidad.
- **Propuesta:** escribir el slide como pitch bend (con un rango declarado por RPN) o como CC de portamento, y decirlo en la descripción del preset.

### C-05 · Importar audio lo transforma sin preguntar
- **Dónde:** Archivo → Importar audio (Ctrl+I); Browser → «Al soltar audio: Cuadrar siempre» (por defecto).
- **Qué hice:** importé mi propio beat exportado.
- **Pasó:** aviso «Cuadrado a 141 BPM y Re menor (bajado 5,7 dB para igualar volumen)». Me cambió el tempo, el tono y la ganancia de un beat que ya era mío. En el clip pone «142 · Rem», aunque el 808 estaba en Do.
- **Captura:** `46-import.png`, `47-import-playlist.png`.
- **Severidad:** alta · **Tipo:** UX.
- **Propuesta:** por defecto «Preguntar» (o cuadrar solo el tempo de los loops de la librería). Nunca transponer un beat completo sin confirmación, y en el aviso decir cuántos semitonos se movió.

### C-06 · «Preparar y grabar voz…» graba sin preparar nada
- **Dónde:** menú Grabar → «Preparar y grabar voz…».
- **Qué hice:** lo abrí esperando un asistente (entrada, nivel, pista).
- **Pasó:** empezó la cuenta atrás en el acto («Cuenta atrás · clic en ● para cancelar») y se grabó y guardó una toma en una pista «Voz» nueva.
- **Captura:** `49-grabar-voz.png`, `50-tras-grabar.png`.
- **Severidad:** alta · **Tipo:** UX.
- **Propuesta:** que «Preparar» abra un panel con la entrada, un medidor de nivel, la pista y la latencia, y que se grabe con un botón explícito. Si ha de grabar al momento, que se llame «Grabar voz ahora».

### C-07 · Una toma en silencio se guarda como si nada
- **Dónde:** la toma de C-06.
- **Pasó:** el WAV de la toma era **silencio digital (-∞ dBFS)**: no había entrada utilizable en el perfil aislado. Aun así salió «Toma guardada en «Voz», compás 1» y el clip no tiene onda ni aviso.
- **Severidad:** media · **Tipo:** UX.
- **Propuesta:** detectar una entrada muerta antes o durante la grabación y avisar: «No llega señal del micro — revisa Entrada, micro y latencia».

### C-08 · El Compositor de beats pisa el tempo y la tonalidad
- **Dónde:** Crear → Compositor de beats… (Trap, Melódico, Tempo «Auto · 142 (130–160)»).
- **Pasó:** al componer, el BPM del proyecto pasó de **142 a 141** y la tonalidad de «Sin tonalidad» a «Re menor natural», cambiando también mi beat de los compases 1–4. El arreglo se añade junto al trabajo existente sin preguntar. Marqué «Percusión» y «FX» en Partes, pero no apareció ninguna pista de percusión ni de FX (sí Bombo, Caja, Hats, Bajo, Acordes y Melodía). Los canales del compositor van a los insert 1–6 y los míos a Master: dos criterios en el mismo proyecto.
- **Captura:** `41-compuesto.png`, `42-compuesto-playlist.png`.
- **Severidad:** media · **Tipo:** bug / UX.
- **Propuesta:** «Auto» debería respetar el tempo del proyecto si está dentro del rango. Preguntar «¿Añadir al proyecto o en un arreglo nuevo?». Si una parte marcada no se genera, decir por qué.

### C-09 · Nombres de pista cortados y botones sin rótulo en la Playlist
- **Dónde:** cabeceras de pista de la Playlist.
- **Pasó:** la columna mide ~140 px: «Pista 1» se lee «Pista», y «Bombo», «Acordes» y «Melodía» se leen «Bomb», «Acord» y «Meloc». Las tres bolitas (armar, silenciar y color) no tienen rótulo visible y solo se distinguen por el tooltip.
- **Captura:** `20-pl-headers.png`, `42-compuesto-playlist.png`.
- **Severidad:** media · **Tipo:** pulido visual.
- **Propuesta:** columna redimensionable con un ancho mínimo para unos 12 caracteres, puntos suspensivos en vez de cortar a medio carácter, e iconos distinguibles (● rec, M, color).

### C-10 · El Mixer no orienta la mezcla
- **Dónde:** Mixer (F9).
- **Pasó:**
  - Cada canal nuevo va a Master. El Mixer enseña «Canal 1 … Canal 25» vacíos, sin el nombre del instrumento, así que no se sabe qué suena dónde.
  - La tira del master tiene un único medidor (sin L/R) y no tiene escala de dB.
  - En silencio marca **«-120.7 LUFS» en verde**, el color de «bien».
  - Con el transporte parado sigue mostrando el último valor (-14,1) como si fuera actual.
  - Los faders miden ~200 px, sin marcas.
- **Captura:** `23-mixer-zoom.png`, `26-mixer-playing.png`.
- **Severidad:** media · **Tipo:** UX / pulido visual.
- **Propuesta:** opción (o comportamiento por defecto) «cada canal a su insert libre», con el nombre del canal heredado. Medidor estéreo con escala. «—» en silencio. Mantener el LUFS integrado distinguido del momentáneo.

### C-11 · Los filtros del rack clasifican mal
- **Dónde:** filtros del Channel Rack (Todos / Drums / 808/Bajos / Melódicos / Sampler / Voces).
- **Pasó:** con un kick, un clap, unos hats y un **808** cargados desde el Browser, todos salen en «Sampler (5)», y «Drums» y «808/Bajos» se quedan en 0.
- **Captura:** `14-808.png`.
- **Severidad:** media · **Tipo:** UX.
- **Propuesta:** clasificar por la categoría de la librería (Drums, 808s) y no por el motor que lo reproduce.

### C-12 · El Piano Roll no está pensado para batería ni para un patrón corto
- **Dónde:** Piano Roll con «Orbit Drums» o con un one-shot.
- **Pasó:** con Orbit Drums sale un teclado completo Do0–Do9 sin nombres de pieza. Las ghost notes de kick, clap y hats se amontonan todas en la fila Do5. El zoom inicial dibuja un patrón de 1 compás en ~140 px de los 2600 px de la ventana.
- **Captura:** `05-drums.png`, `11-steps.png`.
- **Severidad:** media · **Tipo:** UX.
- **Propuesta:** vista de carriles con nombre para canales de batería y zoom inicial ajustado a la longitud del patrón.

### C-13 · El slide del 808 apenas se ve
- **Dónde:** Piano Roll → Notas → Slide.
- **Pasó:** funciona (y se deshace y rehace bien), pero solo pinta un triangulito al principio de la nota. No se ve de dónde a dónde desliza ni la curva.
- **Captura:** `16-slide.png`, `17-undo.png`, `18-redo.png`.
- **Severidad:** baja · **Tipo:** UX.
- **Propuesta:** dibujar la rampa de tono entre la nota anterior y la nota con slide, como hace FL.

### C-14 · Mezcla de idiomas y cambio de idioma destructivo
- **Dónde:** Ajustes → Escritorio → Idioma; toda la interfaz.
- **Pasó:**
  - **En inglés** se quedan en español los nombres generados («Pista», «Patrón 1», «Arreglo 1», «Next take · bar 1 · Voz»). El desplegable «All» del Browser sale cortado por su flecha.
  - **En español** salen en inglés «Master · volume» (Automatización), «Graph editor», «Ghost notes», «Riff machine», «Orbit Scope» y «Browser».
  - Cambiar el idioma recarga la interfaz y **vacía el historial de deshacer**: el menú Editar pasó de «Deshacer «Componer…»» a un «Undo» sin nada.
- **Captura:** `38-ingles.png`, `39-en-browser.png`, `45-auto-clip.png`.
- **Severidad:** media · **Tipo:** pulido visual / UX.
- **Propuesta:** traducir los nombres por defecto al vuelo mientras el usuario no los haya cambiado. Traducir esas etiquetas. Conservar el historial o avisar de que se pierde.

### C-15 · Legibilidad en los temas Claro y Acrílico
- **Dónde:** Ajustes → Apariencia → Tema.
- **Pasó:**
  - **Acrílico:** las cabeceras de la Playlist que hay detrás («Pista — M») se transparentan a través del Channel Rack y se mezclan con sus filas.
  - **Claro:** los pasos vacíos son casi blancos sobre blanco y las notas, verde menta sobre lavanda, con poco contraste.
  - **En los tres temas:** en el hueco de ~8 px entre el rack y el Piano Roll asoma un trozo de la Playlist de detrás (un clip «1»).
- **Captura:** `36-acrilico-rack.png`, `33-claro-zoom.png`, `34-borde-pr.png`, `31-claro.png`, `35-acrilico.png`.
- **Severidad:** media · **Tipo:** pulido visual.
- **Propuesta:** las ventanas acopladas con fondo opaco (o el vidrio solo sobre el escritorio, nunca sobre otra ventana de la app); subir el contraste de los pasos y las notas en Claro; rellenar los huecos entre paneles.

### C-16 · Editor de audio y Automatización apretados
- **Dónde:** Audio → Afinar al tema… (Editor de audio); Crear → Automatización.
- **Pasó:**
  - **Editor de audio:** «Transientes» se monta sobre «Trocear». El nombre del clip sale como «V…». La onda mide ~25 px de alto. «Afinar al tema» se parte en tres líneas.
  - **Automatización:** el volumen del master va de 0.00 a 2.00 (ganancia lineal), sin dB, y el eje de tiempo solo marca «0».
- **Captura:** `51-afinar.png`, `52-afinar-zoom.png`, `45-auto-clip.png`.
- **Severidad:** media · **Tipo:** pulido visual.
- **Propuesta:** ventana más grande por defecto, barra de herramientas en dos filas con ancho mínimo, y valores en dB y compases.

### C-17 · F5/F6/F7 cierran lo que está tapado
- **Dónde:** atajos de ventana y menú Ver.
- **Pasó:** con el Channel Rack abierto pero tapado por la Playlist, F6 lo **cierra** en vez de traerlo al frente. Ver marca ✓ en Channel Rack y Piano Roll cuando no se ven en pantalla. Lo mismo con F7.
- **Severidad:** media · **Tipo:** UX.
- **Propuesta:** si la ventana está abierta y tapada, F6 la trae al frente; solo la cierra si ya está delante.

### C-18 · A 1280×720 no queda espacio para trabajar
- **Dónde:** viewport emulado de 1280×720 (no redimensioné la ventana real).
- **Pasó:** la barra superior se parte en 3 filas (~210 px). El Piano Roll flotante tapa entero el Channel Rack (los nombres se ven como «Kick T» o «Clap T»). La barra del Piano Roll ocupa 3 filas y quedan ~250 px para las notas.
- **Captura:** `57-1280x720.png`.
- **Severidad:** media · **Tipo:** pulido visual.
- **Propuesta:** barra compacta en una fila con un desbordamiento «…», y Piano Roll acoplado a la derecha en vez de flotante.

### C-19 · Tipografía diminuta y en demasiados tamaños
- **Dónde:** toda la interfaz a 3440×1440, escala 100 %.
- **Pasó:** medí 10 tamaños de letra distintos en pantalla (8,5 / 9 / 9,5 / 10 / 10,5 / 11 / 11,5 / 12 / 12,5 / 13 px). La mayoría del texto va de 9,5 a 12 px. Hay un ajuste «Tamaño de interfaz», pero la app no se adapta sola a un monitor grande.
- **Severidad:** baja · **Tipo:** pulido visual.
- **Propuesta:** una escala tipográfica de 4–5 pasos y un tamaño inicial según la resolución.

### C-20 · Avisos en cascada
- **Dónde:** al añadir samples con doble clic.
- **Pasó:** un aviso por cada sample, con Deshacer y «Llevar a la Playlist»: tres apilados más «Hay 1 aviso más en espera».
- **Captura:** `08-rack-samples.png`.
- **Severidad:** baja · **Tipo:** UX.
- **Propuesta:** agrupar («4 sonidos añadidos al rack · Deshacer»).

### C-21 · Controles que no funcionan con teclado
- **Dónde:** `packages/ui/src/editors/rack/ChannelRack.tsx:1349`; `packages/ui/src/widgets/NumberScrubber.tsx:66-103`.
- **Pasó:** «+ Añadir canal» solo abre su menú con `pointerdown`: un `click()` (que es lo que dispara Enter o Espacio) no hace nada. El BPM es un `<span>` sin tooltip, sin foco de teclado y sin rueda del ratón; que el doble clic sirve para teclearlo no se dice en ningún sitio.
- **Severidad:** baja · **Tipo:** UX / accesibilidad.
- **Propuesta:** abrir también con `onClick` y teclado. Al BPM: `tabIndex`, flechas arriba/abajo, rueda y tooltip «Arrastra o doble clic para escribir».

### C-22 · «Afinar al tema…» desactivado sin decir por qué
- **Dónde:** menú Audio; `packages/ui/src/state/flow-tune.ts:69`.
- **Pasó:** sin una toma de voz, la entrada sale gris y sin explicación. El aviso de `run()` («No hay voz que afinar…») nunca puede salir, porque la entrada está desactivada.
- **Severidad:** baja · **Tipo:** UX.
- **Propuesta:** dejarla activa y que muestre ese aviso, o ponerle el motivo en un tooltip.

### C-23 · La barra de título muestra la ruta completa
- **Dónde:** título de la ventana tras guardar.
- **Pasó:** sale «nombre (ruta absoluta, con la carpeta del usuario del sistema) — Orbit Studio»: largo, y muestra datos personales en cualquier captura o directo.
- **Captura:** `30-ajustes.png` (franja superior).
- **Severidad:** baja · **Tipo:** UX / privacidad.
- **Propuesta:** solo el nombre del proyecto, y la ruta en un tooltip o en Info del proyecto.

### C-24 · El knob de Swing a 0 % pinta un punto suelto
- **Dónde:** transporte, Swing.
- **Pasó:** con el arco a longitud cero, el extremo redondeado deja un punto azul aislado. El knob con su etiqueta debajo descuadra la línea del transporte.
- **Captura:** `13-swing.png`.
- **Severidad:** baja · **Tipo:** pulido visual.
- **Propuesta:** no dibujar el arco a 0 % y poner la etiqueta en línea con el resto.

### C-25 · Se pueden abrir diálogos nativos encima de otros
- **Dónde:** Exportar e Importar audio.
- **Pasó:** con un diálogo «Guardar audio» aún pendiente, Ctrl+I abrió un segundo diálogo nativo («Abrir») a la vez. Con dos diálogos modales, es fácil confirmar el que no es: a mí me salió un «¿Reemplazar?» de un export que creía cerrado.
- **Severidad:** baja · **Tipo:** bug.
- **Propuesta:** bloquear los comandos de fichero mientras hay un diálogo nativo abierto.

### C-26 · La paleta de comandos no busca sonidos ni herramientas
- **Dónde:** Ctrl+K.
- **Pasó:** al escribir «808» solo salen «Abrir Piano Roll» y «Abrir Separar stems». No aparecen los 12 samples 808 ni la acción Slide.
- **Captura:** `56-paleta.png`.
- **Severidad:** baja · **Tipo:** falta funcionalidad.
- **Propuesta:** incluir sonidos de la librería y las acciones del editor activo.

### C-27 · Ajustes: idioma escondido y búsqueda a medias
- **Dónde:** Ajustes.
- **Pasó:** Idioma está en «Escritorio», no en Apariencia/General. Buscar «idioma» filtra las pestañas pero deja visibles filas que no tienen nada que ver (Semáforo macOS, Ventana de Orbit…). El desplegable sale como «Españo|», cortado.
- **Captura:** `37-buscar-idioma.png`.
- **Severidad:** baja · **Tipo:** UX / pulido visual.

### C-28 · Avisos en la consola
- **Pasó:** «ResizeObserver loop completed with undelivered notifications» ×2 al abrir el Editor de audio. No vi más errores en toda la sesión (capturé `console.error`/`warn` y los errores sin capturar).
- **Severidad:** baja · **Tipo:** bug.

### C-29 · «Añadir canal» y «Nuevo beat» no guían a un novato
- **Dónde:** pantalla de inicio → «Nuevo beat»; Channel Rack → «+ Añadir canal».
- **Pasó:** «Nuevo beat» abre un rack vacío («Sin canales»), mientras que FL arranca con un kit. El menú de añadir lista 10 nombres («Orbit Sub, Synth, Saw, FM, Drums, Sampler, Nova, Prisma, Vox, Slicer») sin decir qué es cada uno ni cuál es el 808. Y «Orbit Drums» es un canal único de batería que, en el Piano Roll, se ve como un piano (C-12).
- **Captura:** `02-nuevo-beat.png`, `04-menu-anadir.png`.
- **Severidad:** media · **Tipo:** UX.
- **Propuesta:** «Nuevo beat» con un kit básico según el género (kick, snare/clap, hats, 808). Una línea de descripción por instrumento en el menú.

### C-30 · Indicadores de grabación siempre a la vista
- **Dónde:** transporte y Playlist en un proyecto de beat.
- **Pasó:** «Próxima toma · compás 1 · Voz» está siempre en el transporte, y hay una línea roja discontinua con texto en la Playlist aunque no haya pista de voz ni intención de grabar. Es ruido visual.
- **Captura:** `19-playlist.png`.
- **Severidad:** baja · **Tipo:** pulido visual.
- **Propuesta:** mostrarlos solo con la grabación armada o con una pista de voz.

## 3. Lo que funciona bien (no romperlo)

- **Arranque:** ~8 s desde lanzar `electron-vite dev` hasta un DOM completo e interactivo. La pantalla «¿Qué vas a hacer hoy?» es clara.
- **Tooltips:** de 304 botones visibles, ninguno se queda sin texto, `title` ni `aria-label`. Los tooltips explican de verdad (atajos incluidos).
- **Doble clic en el Browser** carga un sample en el rack al instante. Pintar pasos es inmediato.
- **Deshacer/rehacer** con etiqueta descriptiva («Deshacer «Colocar 1 clip(s)…»», «Componer beat (Trap)»). Ctrl+Z/Y, Ctrl+A, Ctrl+B (duplicar), Supr y Espacio respondieron como se espera.
- **Piano Roll:** dibujar, seleccionar todo y Slide funcionan y se deshacen bien.
- **Rendimiento:** reproduciendo el arreglo del compositor (8 pistas, 56 compases), frames estables de 4,2 ms (p95 4,3 ms, máx. 4,4 ms en un monitor de 240 Hz) con «CPU 7 %». El Ctrl+rueda de la Playlist también va fluido.
- **Export:** presets con intención («streaming», «seguir en FL», «demo MP3»), lectura de LUFS en el diálogo, .mid multipista con el nombre de cada canal y el tempo. Guardar el .orbit en una ruta elegida funciona y actualiza el título.
- **Compositor:** en ~4 s monta un arreglo con secciones (Intro/Verso/Hook/Final) que se deshace en un paso.
- **Cuadrar audio** como herramienta (bien hecha; el problema es solo que esté activa por defecto, C-05).
- **Inglés:** los menús están completos y bien traducidos.

## 4. Lo que no pude probar y por qué

- **Oído:** no escuché nada. No puedo opinar del sonido del kit, del 808, del glide ni del Autotune. Las medidas (pico, muestras recortadas, LUFS) son del fichero y de la interfaz.
- **Micrófono real:** en el perfil aislado la toma fue silencio digital, así que no probé el Autotune con voz de verdad, solo que su panel abre y lee el tema.
- **Redimensionar la ventana real:** 1280×720 fue un viewport emulado por CDP. La ventana grande sí era real (3440×1440).
- **Arrastrar y soltar desde el Explorador** y los menús contextuales reales del ratón (el clic derecho sintético cayó en la ventana equivocada, así que no lo cuento como hallazgo).
- **Controladores MIDI, plugins VST, colaboración y el panel de Claude:** sin hardware ni servicios en la sesión.
- **Flujo techno/rave (134/156 BPM), «Master a -14 LUFS…», «Voz por encima del beat…» y Separar stems:** no me dio tiempo a recorrerlos con el mismo detalle.
- **Build empaquetada:** el tiempo de arranque es del modo dev, no del instalador.
