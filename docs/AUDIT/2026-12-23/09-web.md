# 09 · La página web de Orbit Studio

Dirección creativa para la v4.0 · 2026-12-23 · prefijo **WEB** · código en solo lectura (v3.24.0).
Prototipos y capturas de este informe: `out/v4/web/` (no se versiona).

La pregunta: qué página merece Orbit, qué cuenta, cómo se mueve, qué suena y cómo se publica sin
GitHub Actions. Aquí van las decisiones, el texto final y las medidas que las sostienen.

## Índice

1. [Lo esencial](#1-lo-esencial)
2. [Lo que probé](#2-lo-que-probé)
3. [Qué hacen las mejores, y el hueco](#3-qué-hacen-las-mejores-y-el-hueco)
4. [Posicionamiento y titular](#4-posicionamiento-y-titular)
5. [El concepto](#5-el-concepto)
6. [La página, sección a sección](#6-la-página-sección-a-sección)
7. [Las otras páginas](#7-las-otras-páginas)
8. [Las demos por dentro](#8-las-demos-por-dentro)
9. [Técnicas a finales de 2026](#9-técnicas-a-finales-de-2026)
10. [Stack y carpetas](#10-stack-y-carpetas)
11. [Dónde vive y cómo se publica](#11-dónde-vive-y-cómo-se-publica)
12. [Buscadores y tarjeta social](#12-buscadores-y-tarjeta-social)
13. [Accesibilidad](#13-accesibilidad)
14. [Presupuesto](#14-presupuesto)
15. [Seguridad y privacidad](#15-seguridad-y-privacidad)
16. [Material que hay que producir](#16-material-que-hay-que-producir)
17. [Orden de construcción y puertas del crítico](#17-orden-de-construcción-y-puertas-del-crítico)
18. [Fallos del repo que salieron al mirar](#18-fallos-del-repo-que-salieron-al-mirar)
19. [Ítems](#19-ítems)
20. [No comprobado](#20-no-comprobado)
21. [Fuentes](#21-fuentes)

---

## 1. Lo esencial

1. **Orbit se puede tocar en su propia página.** El motor real suena en un navegador normal, con 128 KB
   de código y la política de seguridad más estricta. Está probado, no supuesto (§2).
2. **Ninguna página de producto de audio de las que miré deja hacerlo.** Enseñan vídeos y capturas. Ese es
   el hueco (§3).
3. **El concepto: la página es un proyecto de Orbit.** Y el logo ya es un compás: su hueco mide dos
   semicorcheas. Al dar play, el aro se parte en 16 pasos. Lo que haces arriba sigue sonando hasta abajo, y al
   final te lo llevas en un `.orbit` que la app abre con doble clic (§5).
4. **Titular:** «Haz el beat. Canta encima.» / “Make the beat. Sing over it.” (§4).
5. **Stack: lo que ya hay en el repo.** Vite 7, TypeScript y TSX como plantilla. Cero React en el navegador.
   CSS para el scroll, Canvas 2D para el anillo. Sin GSAP, sin Lenis, sin three (§9 y §10).
6. **Casa: Cloudflare, solo estáticos, subidos desde el PC.** Sin Actions y sin factura por tráfico (§11).
7. **«Gratis» ya no basta.** BandLab afina y separa gratis. Waveform Free trae asistente de IA. Lo que ninguno
   junta: código abierto, sin cuenta, voz afinada y todo dentro de tu PC. De eso va el texto (§4.1).
8. **Dos cosas necesitan al dueño.** El efecto se llama «Orbit Autotune» y ese nombre es marca de otra
   empresa (WEB-24). Y `docs/FIRMA.md` promete que un certificado caro quita el aviso de Windows: Microsoft
   dice que ya no (WEB-22).

| Decisión | Valor |
|---|---|
| Diales de diseño | variedad 8 · movimiento 7 · densidad 4 |
| Páginas | inicio, descargar, novedades, privacidad, licencias y 404, en español e inglés |
| Secciones del inicio | 10, con 10 composiciones distintas |
| Tema | claro y oscuro, según el sistema, con los tokens reales de la app |
| Letra | Mona Sans variable, OFL, recortada y autoalojada: 49 KB |
| Peso antes de tocar nada | ≤ 160 KB en la primera pantalla |
| Primer sonido | objetivo: 400 ms desde el clic, con el motor precargado. Medido sin precargar: de 341 a 1168 ms |

---

## 2. Lo que probé

Cinco prototipos con el código real del repo, sin tocarlo. Todos servidos en `127.0.0.1` con esta política:

```
default-src 'none'; script-src 'self'; worker-src 'self'; style-src 'self'; img-src 'self' data:;
media-src 'self' blob:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none';
frame-ancestors 'none'
```

| Prueba | Resultado | Captura en `out/v4/web/` |
|---|---|---|
| **La app entera en un navegador normal** (el renderer ya construido, sin Electron) | Arranca, consola vacía, la plantilla Trap suena (pico 0,943), CPU del motor 8 %. 2,21 MB sin comprimir en 3 archivos. Falta la librería: dice «Librería no disponible» porque no hay puente | `prueba0-app-entera-en-navegador.png` |
| **El anillo como compás** (`ProjectStore` + `AudioEngine` + worklet) | Suena con la CSP de arriba, sin un error. Código listo en 231-324 ms. Primer sonido entre 341 y 1168 ms del clic, según lo ocupada que estuviera la máquina. CPU 7-9 % | `prueba2-trap-sonando.png` |
| **La portada definitiva**: el aro del logo se parte en 16 pasos y se toca | Poner y quitar golpes con clic y con teclado, por el bus de comandos (`addNotes`, `removeNotes`). El LCP es el titular: 40-72 ms en local. Pintar cuesta 0,2-0,4 ms de JavaScript por fotograma (p95 0,5-1,1), a 240 Hz. Cabe entera en 390 × 664, un iPhone con las barras de Safari a la vista | `prueba5-apertura-fotogramas.png`, `prueba5-portada-reposo.png`, `prueba5-portada-sonando.png`, `prueba5-teclado.png`, `prueba5-movil-claro.png` |
| **El compositor, bajo demanda** | Carga en 159-218 ms y compone en 16-18 ms. «Techno · 134 BPM · La dórico · 4 compases · 7 partes». Pide 0 samples. CPU 16-19 % | `prueba2-techno-compuesto.png` |
| **El afinador real sobre una voz** (voz sintética desafinada a propósito, por la misma puerta que un micro: `connectInput`, `packages/engine/src/engine.ts:375`) | Entra a 39-41 cents de la nota y sale a 0,0. Con «Cantidad» a cero, sale a 38,1. Retraso del afinador 5,0 ms. CPU 6-8 % | `prueba4-voz-afinada.png`, `prueba4-voz-sin-afinar.png` |

Los cents son los que publica el propio efecto en `MeterFrame.tune` (`packages/engine/src/protocol.ts:607`).
Es el dato que se va a dibujar. No es una medida externa del audio de salida.

Y otra, en Node: **la sala sin servidor**. Dos proyectos, dos `Y.Doc` y un cable de 40 ms entre ellos.
Los dos editan a la vez el mismo patrón y uno cambia el tempo. Acaban idénticos, con 4 mensajes y 12.232 bytes.
`CommandLogBinding` «no sabe nada de WebSockets» (`packages/collab/src/command-log.ts:208`), así que sirve igual
entre dos pestañas.

### 2.1 Cuánto pesa

Medido con el esbuild del repo, minificado. Bytes.

| Pieza | Bruto | Gzip | Brotli |
|---|---:|---:|---:|
| Worklet (`kernel.worklet.ts`) | 289.072 | 86.357 | **74.396** |
| Store, plantillas, MIDI, `.orbit` y `AudioEngine` | 222.462 | 61.781 | **53.506** |
| Compositor | 281.318 | 72.278 | **60.391** |
| Sala: lo que añaden Yjs y el registro de comandos | n/d | n/d | **≈ 31.500** |
| La app entera para el marco (JS + CSS + worklet) | ≈ 2,5 MB | n/d | **≈ 620.000** |

- **Anillo que suena: 128 KB. Con compositor: 188 KB.**
- Los presets de Prisma (80 KB brutos) viajan repetidos en los tres primeros. Se pueden recortar (WEB-26).
- Un beat compuesto en `.orbit` ocupa 50-79 KB sin comprimir. En `.mid`, 1,4-2,1 KB.

Samples que pide un beat de 4 compases (semilla 7): techno 0, rave 0, trap 17 (7,0 MB en WAV), reggaetón 30
(4,9 MB), boom bap 31 (10,1 MB). En trap, 5,7 MB son nueve tomas de cuerdas. La batería entera son 161 KB.
Una toma de cuerdas de 635 KB baja a 59 KB en AAC de 128 kbps.

### 2.2 Licencias

| Qué viaja al navegador | Licencia | Qué hay que hacer |
|---|---|---|
| Motor, modelo, compositor, colaboración, sonidos | Apache-2.0, propia (`NOTICE`) | Enlazar licencia y NOTICE en `/licencias` |
| nanoid 6.0.1, yjs 13.6.32, lib0 0.2.117, y-protocols 1.0.7 | MIT | Incluir el aviso en `/licencias` |
| Mona Sans | OFL-1.1 | Incluir el texto de la OFL junto al archivo |
| lamejs (el MP3 de la app) | LGPL | **No llevarlo a la web.** No hace falta |

`@orbit/engine` solo depende de `@orbit/core`, y este solo de nanoid. No hay `SharedArrayBuffer`, así que
no hacen falta las cabeceras COOP/COEP. Hay un solo `new Function` en el kernel
(`packages/engine/src/kernel-core.ts:1912`), el de los plugins de usuario. La demo no registra plugins, y por eso
funciona sin `unsafe-eval`.

**Respuesta corta: cargar el worklet en una web es viable, barato y legal.**

---

## 3. Qué hacen las mejores, y el hueco

Vistas en diciembre de 2026. «Captura» = la vi pintada. «Texto» = solo leí su contenido.

| Página | Qué funciona | Qué me llevo | Qué evito |
|---|---|---|---|
| [Ableton Live](https://www.ableton.com/en/live/) (captura) | Nombre enorme, tres frases cortas, foto real de alguien usándolo | Hablar como un músico | El aviso de cookies tapa un tercio. Las funciones se enseñan en vídeo |
| [Ableton Learn](https://learn.ableton.com/) ([CDM, jul. 2026](https://cdm.link/2026/07/ableton-learn/)) (texto) | Un instrumento real en el navegador, pensado primero para el móvil | Se aprende tocando | Vive en otra web, lejos del botón de comprar |
| [Teenage Engineering](https://teenage.engineering/) y [EP-133](https://teenage.engineering/products/ep-133) (captura) | Una sola metáfora física, sostenida hasta el final | Una idea por página | Nada que copiar tal cual: es su voz |
| [Output](https://output.com/) (captura) | Color y letra con carácter | Que se reconozca sin el logo | El titular es un descuento. Sobra scroll lateral a 1440 px |
| [Baby Audio](https://babyaud.io/) (texto) | Promesa de cuatro palabras | Titulares cortos | La portada no trae escuchas |
| [Arturia Pigments](https://www.arturia.com/products/software-instruments/pigments/overview) (texto) | Temas de muestra e interfaz de verdad | Enseñar la pantalla real | Larguísima. 11 capturas seguidas |
| [Native Instruments](https://www.native-instruments.com/en/) (texto) | n/d | n/d | Portada de rebajas |
| [Apple Logic Pro](https://www.apple.com/logic-pro/) (texto) | Titulares de 3 a 5 palabras. Barra con el botón siempre a mano | El botón de descarga acompaña | Todo es vídeo |
| [FL Studio](https://www.image-line.com/fl-studio/) y [Splice](https://splice.com/) (texto) | Splice pone unos 25 botones de play en portada | Que suene pronto. «Envíame el enlace» en el móvil | Pedir el correo para eso |
| [Linear](https://linear.app/homepage) y [Raycast](https://www.raycast.com/) (captura) | Titular a la izquierda y la interfaz real, enorme, debajo. Raycast detecta Windows y deja tocar ejemplos | Interfaz real y grande, y pronto | El azul oscuro con brillo que ya usa todo el mundo |
| [Lando Norris](https://www.awwwards.com/sites/lando-norris) y [Messenger](https://www.awwwards.com/sites/messenger), sitios del año 2025 en [Awwwards](https://www.awwwards.com/websites/sites_of_the_year/) | Una firma visual propia, movimiento con intención | Un gesto que se recuerda | La accesibilidad es su nota más floja (7,00 en Lando Norris) |
| [iyO One](https://www.awwwards.com/iyo-case-study-selling-the-worlds-first-audio-computer.html) (dic. 2026) | Vende audio con partículas que forman figuras de Chladni | Bajan la carga en móviles viejos | Las partículas: ya son de ellos |
| [Arc](https://arc.net/) | Fue referencia | n/d | **Cerró el 22-12-2026.** Su página es una despedida |

**Lo que comparten las buenas:** una idea por pantalla, titulares de menos de ocho palabras, la interfaz de
verdad y el botón siempre cerca.

**El hueco:** en ninguna página de producto de audio de las que miré se toca el producto. Ableton lo tiene en otra
web. BandLab es un DAW dentro del navegador, pero su `/studio` empieza pidiendo iniciar sesión (lo comprobé hoy).
Orbit puede sonar en la primera pantalla porque su motor ya es web por dentro.

---

## 4. Posicionamiento y titular

### 4.1 Para quién

Alguien que hace trap, reggaetón o boom bap en su cuarto. Viene de FL. Graba su voz encima. Quiere sonar
afinado sin montar una cadena de cinco plugins. También hace techno algún día.

**La promesa, en una frase:** del primer golpe a la voz afinada, en un solo programa, sin cuenta y sin pagar.

**Contra quién se compara.** No contra FL, que es de pago. Contra lo que sale al buscar «DAW gratis» hoy:

| Gratis hoy | Qué da | Qué pide o qué le falta |
|---|---|---|
| [BandLab](https://apps.apple.com/app/bandlab-music-making-studio/id968585775) (navegador y móvil) | Afinar con 6 efectos y [separar en 4 partes](https://blog.bandlab.com/bandlab-membership/) | Cuenta. Otros 18 efectos de afinar son de pago (14,99 USD al mes) |
| [Waveform Free 14](https://bedroomproducersblog.com/2026/06/29/waveform-free-14/) (Windows, Mac, Linux) | Carga plugins. Asistente de IA con tu propia clave | En esa reseña, ni palabra de afinar la voz ni de separar pistas |
| [Reason Free](https://www.reasonstudios.com/news/post/announcing-reason-free) (agosto de 2026) | 15 aparatos de Reason | 16 pistas |
| Cakewalk Sonar, versión gratis (Windows) | Un DAW clásico completo | Cuenta de BandLab, según su [centro de ayuda](https://help.cakewalk.com/hc/en-us/articles/49546667908121-Sonar-Free-Tier-vs-Membership-Tier) (leído en el buscador; la página me dio error 403) |
| LMMS (código abierto) | Libre y veterano | En [mayo de 2026](https://lmms.io/forum/viewtopic.php?p=86926) grabar audio seguía en desarrollo |

Tres consecuencias para el texto:

1. «Gratis» solo no convence. Van juntas tres palabras: **gratis, código abierto y sin cuenta.**
2. Afinar y separar no son exclusivas. Lo que cambia es **dónde pasa: en tu PC.** Eso se dice en cada sección.
3. No se dice «el único con IA». Lo que se enseña es que **cada paso se ve y se deshace** (§6.8).

### 4.2 Titulares

| | Español | English |
|---|---|---|
| **Elegido** | **Haz el beat. Canta encima.** | **Make the beat. Sing over it.** |
| Subtexto (18 y 17 palabras) | Un DAW para Windows, gratis, de código abierto y sin cuenta. Con sonidos, afinador de voz y compositor. | A DAW for Windows. Free, open source, no account. Sounds, vocal tuning and a beat composer included. |
| Alternativa A | Un DAW entero. Gratis. | A full DAW. Free. |
| Alternativa B | Entra con una idea. Sal con un tema. | Come in with an idea. Leave with a track. |

Por qué gana el primero: son las dos cosas que hace esta gente, en el orden en que las hace. Cabe en dos líneas.
No promete fama ni «sonido profesional». Y no usa la palabra «autotune» (§4.5).

### 4.3 Lo que se puede afirmar, y de dónde sale

Las cifras no se escriben a mano: el build las lee del código (WEB-21).

| Afirmación | De dónde sale |
|---|---|
| 10 instrumentos | `packages/core/src/model/types.ts:43-53` |
| 17 efectos (contando el analizador) | `EffectKind`, `types.ts:389-407`. El README dice 16 |
| 133 sonidos en Prisma | `packages/core/src/model/prisma-presets-*.ts` (80 + 53, contados). FEATURES dice 125 |
| 142 sonidos en 390 grabaciones | `README.md:88-89` |
| 8 perillas por sonido en Prisma | `docs/FEATURES.md:194` |
| El afinador se pone solo al grabar o al encender «Escucharme» | `docs/FEATURES.md:399` |
| La voz sin tocar se guarda aparte | `docs/FEATURES.md:355` |
| Seis géneros en el compositor, sin conexión | `packages/sound-library/src/composer/genres.ts:22` |
| Separa en seis partes, en tu PC | `docs/FEATURES.md:506` |
| Salas con código, contraseña que no viaja, 2-64 personas | `README.md:94-97` |
| Claude con 40 herramientas, todo visible y deshacible | `README.md:102` |
| Export para FL: pico −6 dBFS, stems con nombre, slide en el `.mid` | `docs/FEATURES.md:386` |
| Sin cuenta y sin telemetría | Revisé las salidas de red del código: modelos, aviso de versión, galería que tú pones y salas que tú abres |
| Windows 10 u 11 de 64 bits | Mínimo de Electron 43 y `arch: [x64]` en `apps/desktop/electron-builder.yml:78`. No probado en Windows 10 |

### 4.4 Lo que no se dice

- «Profesional», «revolucionario», «sin límites», «potente», «la IA que…».
- «Alternativa a FL Studio» en un titular. Se dice «para seguir en FL», que es verdad y no pelea.
- «Compatible con tus plugins»: no carga VST ni CLAP.
- «El único que…»: no lo he comprobado contra todos.
- «808 con slide» a secas: hoy desliza el 808 sintetizado y **no** los sampleados (PRO-03 del informe 06).
  Hasta que se arregle, la web enseña el sintetizado.
- Opiniones de usuarios, estrellas y logos de clientes: no existen y no se inventan.
- «El afinador suena mejor que…»: lo del sonido está medido, pero no escuchado por terceros.

### 4.5 Marcas ajenas

- **Auto-Tune es marca de Antares** ([registro 2996904](https://trademark.justia.com/781/70/auto-78170798.html)),
  y en febrero de 2025 pidió también AUTOTUNE
  ([sus marcas](https://trademarks.justia.com/owners/antares-audio-technologies-llc-4749613)). En 2009 obligó a la
  app «AutoTuner» a llamarse «Robotuner» ([Digital Music News](https://www.digitalmusicnews.com/?p=148139)).
  En la web: «afinador de voz» en titulares, metadatos y nombre del efecto. «Autotune», en minúscula, solo como
  nombre común del efecto y en español. En inglés, “vocal tuning”. No es asesoría legal.
- **FL Studio** (Image-Line) y **Claude** (Anthropic): se nombran, sin logo y sin dar a entender acuerdo.
- En el pie: «FL Studio es marca de Image-Line. Auto-Tune es marca de Antares. Claude es marca de Anthropic.
  Orbit Studio no tiene relación con ellas.»

---

## 5. El concepto

### 5.1 La página es un proyecto de Orbit

Hay **un solo proyecto y un solo motor** en toda la página. El beat que enciendes arriba es el mismo que acompaña
tu voz, el que editas con otra persona y el que te bajas al final. Cada sección le hace algo real por el mismo bus
de comandos que usa la app. Dos piezas van aparte, y se dice: la canción que se separa y la sesión de Claude.

Eso da tres cosas que no tiene una página con vídeos:

1. **Continuidad.** Al bajar, la música no se corta. Cambia lo que se le hace.
2. **Prueba.** Nadie tiene que creerse que el motor funciona.
3. **Un motivo para instalar.** Ya tienes un beat a medias, y se abre en la app.

### 5.2 El anillo: el logo ya es un compás

Esto no es una metáfora que haya que explicar. Está en el dibujo del icono (`packages/ui/src/icons/app-icon.svg`,
retícula de 64):

- **El hueco del aro mide 46° (sin contar los remates redondos). Dos semicorcheas de un compás de 16 miden 45°.** El logo
  es un compás al que le faltan los pasos 2 y 3.
- El punto está justo en medio del hueco. **Es el cabezal, saliendo.**
- El aro tiene radio 26 y grosor 4: el sitio y el tamaño exactos de un carril de pasos.

Así que al dar play no hay truco: **el aro se parte en dieciséis y ya es el bombo.** El punto sale a su órbita. Los
demás carriles nacen hacia dentro. Al parar, todo vuelve a ser el logo. La apertura entera, parada en ocho
instantes: `out/v4/web/prueba5-apertura-fotogramas.png`.

- **En reposo es el logo, al píxel.** Sin JavaScript también: es ese mismo SVG en el HTML.
- **Cada sección lo reparte de otra forma, siempre con datos:** 16 pasos, 12 notas, 2 personas, −14 LUFS. Al final
  se cierra y vuelve a ser el icono, que es lo primero que enseña el instalador.

Nada de planetas, estrellas ni estelas. El nombre ya lo dice.

Medidas en la retícula de 64, centro en 32,32:

| Parte | En reposo (el icono) | Tocando |
|---|---|---|
| Aro → bombo | radio 26, grosor 4, hueco de 46° a −45° | radio 26, grosor 4, 16 huecos con 2,4° entre uno y otro, esquina 0,6 |
| Punto → cabezal | radio 5, a −45° | radio 1,05, en una órbita de radio 30,4 y 0,25 de grosor |
| Caja y palmas | no están | 16 huecos, radio 21,2, grosor 3,2 |
| Hats | no están | 16 marcas, radio 17, trazo 0,6. **El largo es la fuerza** |
| 808 | no está | cinta de 1,1 entre 10,4 y 13,8. **El radio es la altura, y el slide se ve** |
| Barras | 5, ancho 4, cada 6. Altos 14 · 22 · 30 · 18 · 12 | al 36 %. El alto es el pico de cinco pistas |

Lo aprendido en cinco vueltas: los hats como huecos parecían un gráfico de rosquilla, y como marcas no. La cinta del
808 es lo que lo hace musical. Y adelgazar el aro para meter carriles nuevos quedaba bien, pero partir el que ya hay
se entiende sin pensar.

### 5.3 Color

Los tokens reales de `packages/ui/src/theme/tokens.css`. Un acento: `#5aa9e6`. Los colores de pista
(`track-palette.ts`) solo pintan datos: bombo coral, caja amarillo, hats turquesa, 808 azul.

| Par | Contraste | Veredicto |
|---|---:|---|
| Texto `#e8e9ec` sobre `#141518` | 15,0 | bien |
| Texto tenue `#9a9da6` sobre `#141518` | 6,7 | bien |
| Blanco sobre el botón `#1c71ab` | 5,3 | bien, en los dos temas |
| Texto `#17181c` sobre `#eceef1` | 15,3 | bien |
| Texto tenue `#5f6470` sobre `#eceef1` | 5,1 | bien |
| Acento `#5aa9e6` como texto en claro | 2,2 | **falla**: en claro, los enlaces van en `#00639b` (5,6) |

**La app manda.** El azul del botón y el de los enlaces son `--accent-fill` y `--accent-ink`, los tokens nuevos del informe 03 (DIS-01),
calculados para este acento. Así el botón de la web y el del programa son el mismo. Las capturas `prueba5-*` ya van así.

En claro, los colores de pista tampoco llegan a 3:1. Variantes para el tema claro, ya calculadas. «Quieto» es el golpe
puesto que no suena, que se pinta al 77 %:

| Pista | Oscuro | Claro | Contraste en claro |
|---|---|---|---:|
| Bombo | `#e6675a` | `#c03a2e` | 3,4 quieto, 4,7 sonando (antes 2,8) |
| Caja | `#e6c95a` | `#8a6c00` | 3,0 quieto, 4,3 sonando (antes 1,4) |
| Hats | `#5ae6c9` | `#128873` | 3,8 (antes 1,3) |
| 808 | `#5aa9e6` | `#2b7fc0` | 3,7 (antes 2,2) |

Un tema por página. Ninguna sección se invierte a mitad.

### 5.4 Letra

**Mona Sans**, variable, licencia OFL. Comparé siete con el titular real, a la vista:

| Fuente | Archivo latino | Veredicto |
|---|---:|---|
| **Mona Sans** (peso y anchura) | 98 KB. **Recortada: 49 KB** | Ancha, segura, cifras limpias. Lee bien en pequeño |
| Hubot Sans | 93 KB | El cero tachado la hace técnica |
| Anybody | 57 KB | Mucho carácter y mal texto corrido |
| Instrument Sans | 57 KB | Correcta y muy vista |
| Bricolage Grotesque | 79 KB | Demasiado gesto para los párrafos |
| Hanken Grotesk | 35 KB | Buena y neutra. Plan B: solo cambia de peso |
| Google Sans Flex | 71 KB | Redonda como el logo, pero se lee «Google» |

El recorte: peso 400-800, anchura 100-125, latín básico, español e inglés. Solo con peso son 26 KB.

La app pasa a Inter (informe 03, §3.2). La web no la usa por un motivo concreto: Inter no tiene eje de anchura, que es el gesto del
titular. Y con dos familias la primera pantalla pesaría más. La Inter se ve donde toca: dentro de la app.

| Uso | Tamaño | Peso | Anchura | Interlineado |
|---|---|---:|---:|---:|
| H1 | `clamp(44px, 5.2vw, 80px)` | 680 | 104, y 112 cuando suena | 1,02 |
| H2 | `clamp(32px, 4vw, 60px)` | 660 | 106 | 1,06 |
| Párrafo | 18 px (17 en móvil) | 420 | 100 | 1,5 |
| Botón | 16 px | 600 | 100 | 1 |
| Dato | 15 px | 480 | 100 | 1,4 |

Nada en monoespaciada. Fuente de reserva con `size-adjust` para que el cambio no mueva la página. **Ojo con
`tabular-nums`:** en Mona Sans cambia el 0 por uno tachado y el 1 por uno con pie. Parece máquina de escribir (lo
vi a 64 px). Los números que cambian van con cifras normales en una caja de ancho fijo. Y las ligaduras, apagadas:
«ti» y «fi» salen pegadas en «gratis» y «afinador», y a 16 px se empastan (`font-variant-ligatures: no-common-ligatures`).

### 5.5 Movimiento: figuras musicales

Las duraciones no son «200 ms porque sí». Son figuras a 140 BPM, el tempo del beat de portada:

| Token | Figura | Tiempo | Para qué |
|---|---|---:|---|
| `--t-16` | semicorchea | 107 ms | respuesta a un dedo, fundidos de sonido |
| `--t-8` | corchea | 214 ms | cambios de estado |
| `--t-4` | negra | 429 ms | algo entra o sale |
| `--t-4p` | negra con puntillo | 643 ms | el logo se abre |
| `--t-2` | blanca | 857 ms | el anillo se reparte de otra forma |

**Botones, menús y avisos usan los muelles de la app**: `press`, `snap`, `move` y `pop` (informe 03, §3.8). El anillo lleva dos propios,
porque se mueve al compás. Calculados desde el muelle y listos para CSS (`linear()`: Chrome 113, Firefox 112, Safari 17.2):

```css
/* abrir: rigidez 170, freno 24. 550 ms, sin rebote */
--m-abrir: linear(0, 0.045, 0.145, 0.268, 0.393, 0.51, 0.613, 0.7, 0.771, 0.829, 0.874, 0.908, 0.934,
  0.954, 0.968, 0.979, 0.986, 0.991, 0.995, 0.997, 0.999, 1, 1);
/* golpe: rigidez 420, freno 26. 540 ms, se pasa un 7,5 % */
--m-golpe: linear(0, 0.103, 0.322, 0.562, 0.768, 0.92, 1.015, 1.062, 1.075, 1.068, 1.052, 1.034, 1.018,
  1.007, 0.999, 0.996, 0.994, 0.995, 0.996, 0.997, 0.999, 0.999, 1);
```

**Cinco reglas:**

1. **El dedo no espera.** El botón responde en el mismo fotograma. Lo que espera al compás es el contenido.
2. **Lo que suena, manda.** Con el beat en marcha, los cambios entran en el siguiente compás, como al lanzar un clip.
3. **Nada se mueve sin motivo.** Cada animación tiene su porqué en §6. Sin él, se quita.
4. **Solo `transform`, `opacity` y `clip-path`**, salvo dentro del lienzo.
5. **Con «reducir movimiento», todo está ya en su sitio.** El anillo sigue marcando el paso con color, sin girar.

### 5.6 Sonido

1. Nada suena sin que lo pidas. Nunca.
2. Un solo `AudioContext`. Una sola cosa suena a la vez.
3. El botón de parar está siempre en la barra, en cuanto algo suena.
4. Entra a −12 dB y con un fundido de 107 ms. Hay mando de volumen.
5. Si cambias de pestaña, se apaga en 214 ms.
6. La barra espaciadora solo da play con el foco en el anillo o en el botón. El resto del tiempo, baja la página.
7. El micro se apaga al salir de su sección, y se ve cuándo está abierto.

### 5.7 Rejilla, radios e iconos

- Ancho máximo 1400 px, 12 columnas, márgenes de 40 px (16 en móvil). Aire entre secciones: 160 px (96 en móvil).
- Radios, los de la app (informe 03, §3.5): cápsula en botones y segmentados, 16 px en ventanas, 22 px en celdas. En los huecos del
  anillo, 0,6 de la retícula. Ni uno más. Con `corner-shape: superellipse(1.4)` donde exista.
- El botón de play reserva el ancho de su texto más largo: al pasar a «Para» no se mueve nada.
- Iconos: los de la app (`packages/ui`, iconografía propia). Ni uno nuevo dibujado a mano.
- Sin tarjetas con borde, sin brillos, sin degradados, sin ruido, sin cursor propio, sin texto que corre de lado.

---

## 6. La página, sección a sección

Diez secciones. Ninguna composición se repite. Ninguna lleva antetítulo en mayúsculas, número de sección ni raya larga.
Los tiempos son los de §5.5. «Reducido» es lo que pasa con «reducir movimiento».

| N.º | Sección | Composición | Qué hace el anillo |
|---|---|---|---|
| 0 | Barra | una línea de 64 px que es una mini Playlist | botón de parar |
| 1 | El beat | partida 5/7, texto a la izquierda | 16 pasos |
| 2 | La app | ventana real a todo el ancho | se aparta |
| 3 | Tu voz | escenario centrado y fijo | 12 notas |
| 4 | El compositor | lista tipográfica enorme sobre una Playlist | se aparta |
| 5 | Las partes | seis carriles a sangre | se aparta |
| 6 | Los sonidos | mosaico de 5 celdas, 5 contenidos | se aparta |
| 7 | Dos a la vez | dos ventanas iguales | se divide en dos |
| 8 | Claude | una línea de tiempo que se arrastra | se aparta |
| 9 | Llévatelo | tres destinos en fila, con el tuyo delante | medidor de −14 LUFS |
| 10 | Descarga | anillo a un lado, dos columnas de texto | vuelve a ser el logo |

### 6.0 La barra

**Qué es.** Logo, cinco clips con nombre, idioma, tema y el botón. Los clips son enlaces y se llenan según avanzas por
su sección: es la Playlist de la página.

| | Español | English |
|---|---|---|
| Clips | Tu voz · Compositor · Partes · Sonidos · Juntos | Your voice · Composer · Stems · Sounds · Together |
| Botón | Descargar gratis | Download free |
| Botón (móvil sin Windows) | Enviármelo al PC | Send it to my PC |

**Animación.** El relleno es CSS puro: cada sección publica su línea de tiempo y su clip la lee.

```css
body { timeline-scope: --voz, --componer, --partes, --sonidos, --juntos; }
#voz { view-timeline: --voz block; }
@media (prefers-reduced-motion: no-preference) {
  @supports (animation-timeline: view()) {
    .clip[data-de="voz"]::before { animation: llenar linear both; animation-timeline: --voz; animation-range: cover 10% cover 90%; }
  }
}
@keyframes llenar { from { transform: scaleX(0); } to { transform: scaleX(1); } }
```

Cuando el anillo grande sale de la pantalla y algo suena, aparece a la derecha del logo un anillo de 36 px con el punto
girando al tempo. Es el botón de parar. Entra con `scale .6 → 1` en 429 ms.

**Porqué:** saber dónde estás y poder parar el sonido. **Reducido:** el clip activo se marca con fondo. **Móvil:** logo,
parar, botón y menú.

### 6.1 El beat

**Qué hace.** En cinco segundos dice qué es. En diez, ya has tocado un ritmo.

| | Español | English |
|---|---|---|
| H1 | Haz el beat. Canta encima. | Make the beat. Sing over it. |
| Texto | Un DAW para Windows, gratis, de código abierto y sin cuenta. Con sonidos, afinador de voz y compositor. | A DAW for Windows. Free, open source, no account. Sounds, vocal tuning and a beat composer included. |
| Botón 1 | Descargar gratis. En un móvil, Enviármelo al PC | Download free. On a phone, Send it to my PC |
| Botón 2 | Dale al play / Para | Press play / Stop |
| Tras el primer compás | Toca un hueco para poner un golpe. | Tap a gap to add a hit. |
| Si no carga el motor | Este navegador no puede con el motor. Aquí tienes el mismo beat grabado. | This browser can't run the engine. Here is the same beat, recorded. |

**Composición.** Texto en 5 columnas, anillo en 7 (720 px a 1440 × 900). En móvil, anillo arriba (44 % del alto) y
texto debajo; todo cabe en 390 × 664, que es lo que deja Safari con sus barras. Así se ve: `prueba5-portada-reposo.png`, `prueba5-portada-reposo-claro.png`,
`prueba5-portada-sonando.png` y `prueba5-movil-claro.png`. «Enviármelo al PC» abre el menú de compartir del móvil (`navigator.share`) o copia el enlace.
No pide correo.

**Al cargar.** El titular no se anima: es la pieza que mide el LCP.

| Tiempo | Qué se ve |
|---|---|
| 0 ms | Todo puesto. El anillo es un SVG de 1 KB en el HTML |
| 200-740 ms | Las cinco barras crecen desde el centro (`scaleY .2 → 1`, curva golpe), 40 ms entre una y otra. Una vez |
| 414-954 ms | El punto entra en su hueco (`scale 0 → 1`, curva golpe). Una vez |
| Después | Quieto. Con el ratón o el foco encima, el punto avanza 6° por la órbita y vuelve: «puedo moverme» |

**Al dar play** (el motor se precarga al acercar el ratón, al tocar o con el navegador ocioso). Está hecho en el prototipo:

| Tiempo | Qué se ve |
|---|---|
| 0 ms | El botón baja a `scale .97` y ya dice «Para». El lienzo pinta el mismo logo encima del SVG y el SVG se quita: no se nota |
| 0-200 ms | El punto sale del hueco, encoge de 5 a 1 y sube a las doce por el arco corto. Es el cabezal, en el paso 1 |
| 40-450 ms | **El aro se parte.** La grieta empieza junto al hueco y corre por los dos lados, un paso cada 24 ms. Cada trozo pasa del gris del logo al de un hueco vacío. Los que llevan bombo, a coral |
| 40-290 ms | Aparecen los dos pasos que faltaban |
| 60-440 ms | La línea de la órbita nace donde estaba el punto y se cierra por el lado contrario |
| 60-310 ms | Las cinco barras encogen al 36 % y pasan a ser medidores |
| 170-540 ms | La caja sale de debajo del aro hacia dentro, un paso cada 18 ms, con un punto de rebote (rigidez 520, freno 30) |
| 250-600 ms | Los hats, igual, cada 16 ms |
| 270-650 ms | La cinta del 808 se traza en el sentido del reloj |

**Mientras suena:**

| Cuándo | Qué se ve |
|---|---|
| Cada semicorchea | El punto avanza sin saltos. El golpe que suena va a color pleno, sale 8 px hacia fuera y se apaga en unos 300 ms |
| Primer bombo | El titular se ensancha de 104 a 112 en 214 ms. Una sola vez, en una caja que ya tenía ese ancho |
| Compás 2 | Aparece «Toca un hueco para poner un golpe.» en 214 ms. Se va al primer toque |
| Tocas un hueco | Se enciende al 77 % en ese fotograma y suena en la siguiente vuelta. Es un `addNotes` real. Otra vez, y es un `removeNotes` |

**Al parar.** La apertura es una línea de tiempo, no una lista de efectos: corre hacia atrás en 480 ms hasta el logo exacto. Si
paras a mitad, da la vuelta desde donde esté.

**Porqué:** enseña de un golpe que el logo, el compás y el programa son lo mismo. **Reducido:** el anillo se abre en un
fundido de 107 ms; el punto no gira, se ilumina el paso que suena. **Peso:** 128 KB, solo si hay intención de tocar.

### 6.2 La app

**Qué hace.** Quita la duda: es un DAW de verdad y se parece a lo que ya conoces.

| | Español | English |
|---|---|---|
| H2 | Así es por dentro. | This is what it looks like inside. |
| Texto | Rack, piano roll, playlist y mixer, colocados como los conoces de FL. Ábrela y tócala aquí mismo. | Rack, piano roll, playlist and mixer, laid out the way FL users expect. Open it and play right here. |
| Botón | Abrir aquí | Open it here |
| Cargando | Cargando el motor… | Loading the engine… |
| En móvil | Desliza para verla entera. | Swipe to see all of it. |

**Composición.** Ventana de 1320 px de ancho con proporción 16:10. Captura AVIF real con un trap hecho en Orbit.
Una de 1440 px pesa 26 KB, y una de 3440, 87 KB (medido con la captura del mixer).

| Avance o tiempo | Qué se ve |
|---|---|
| Entrada 0 % → 35 % de la vista | La ventana sube 64 px y crece de 0,94 a 1. CSS con `view()`, sin JavaScript |
| Clic en «Abrir aquí», 0 ms | El botón responde. Una línea de 2 px recorre el borde de arriba mientras carga |
| Listo + 0-214 ms | La captura se funde con la app real: mismo proyecto, mismo tema, mismo tamaño. No se mueve un píxel |
| Siguiente compás | El anillo deja de sonar y sigue la app, desde el compás 1. Su cabezal echa a andar |
| `Esc` o «Cerrar» | 214 ms de vuelta a la captura. El foco vuelve al botón |

**Porqué:** la foto que se convierte en programa es la segunda cosa que se recuerda. **Reducido:** cambio directo.
**Móvil:** la captura se arrastra de lado con tres paradas (Rack, Playlist, Mixer). La app no se abre: no está hecha para el dedo.
**Peso:** 26 KB la foto; unos 620 KB la app, solo si se pide. **Fase C** (§17): sin ella, la sección funciona con la foto y sin botón.

### 6.3 Tu voz

**Qué hace.** Es la razón número uno para bajárselo.

| | Español | English |
|---|---|---|
| H2 | Enciende el micro. Ya suenas afinado. | Turn on the mic. You're already in tune. |
| Texto | La línea gris es tu voz. La azul, la nota donde te deja Orbit, en el tono de tu tema. | The grey line is your voice. The blue one is the note Orbit puts you on, in your song's key. |
| Botones | Probar con mi voz · Oír una toma | Try my voice · Hear a take |
| Mando | Fuerza: natural, robot | Strength: natural, robot |
| Interruptor | Afinado / Sin afinar | Tuned / Untuned |
| Aviso | Ponte audífonos. Tu voz no sale de esta página. | Wear headphones. Your voice never leaves this page. |
| En la app | Se pone solo al grabar, y guarda tu voz sin tocar aparte. | It switches on when you record, and keeps your raw take too. |
| Sin permiso | No tengo permiso para el micro. Dalo en el candado de la barra, o usa la toma. | I can't use the mic. Allow it from the lock icon, or use the take. |

**Composición.** La sección mide 180 % de la pantalla y su contenido se queda fijo. Titular arriba a la izquierda, anillo
en el centro a 78 % del alto, mandos abajo. Es la única sección fija de la página.

| Tiempo | Qué se ve |
|---|---|
| 0 ms (60 % a la vista) | El anillo de portada llega ya abierto |
| 0-429 ms | Se recogen los carriles de caja, hats y 808. Las barras del centro se apagan |
| 0-857 ms | Los 16 huecos del aro se deslizan a 12. Cuatro se cierran hasta desaparecer. Curva abrir |
| 214-643 ms | Las siete notas de la escala engordan de 0,034 a 0,07 y sale su nombre, una tras otra en el sentido del reloj, cada 27 ms |
| Con «Oír una toma» | En el siguiente compás entra la voz sobre el beat |
| Mientras canta | El punto gris va por donde cantas. El azul, por la nota. El rastro va de fuera (ahora) adentro (hace unos segundos) y se apaga |
| Cada cambio de nota | La nota se enciende en el acto y se apaga en 429 ms |
| Moviendo «Fuerza» | La línea azul pasa de seguir a la gris a ser recta. **Se ve lo que hace el mando** |
| «Sin afinar» | Las dos líneas se juntan |

El anillo de doce notas con las dos líneas ya funciona: `prueba4-voz-afinada.png` y `prueba4-voz-sin-afinar.png`. Falta el
paso de 16 a 12. Los datos salen de
`watchTune` (`packages/engine/src/engine.ts`), que publica nota de entrada, nota objetivo y nota de salida.

**Porqué:** el tono es invisible y aquí se ve. **Reducido:** sin rastro; dos agujas quietas que marcan la nota.
**Móvil:** en iPhone se ofrece primero la toma. iOS 27.0 cruje con el micro y la cancelación de eco
([WebKit 326286](https://bugs.webkit.org/show_bug.cgi?id=326286)). **Peso:** 0 KB de código nuevo; la toma, unos 160 KB en AAC.

### 6.4 El compositor

**Qué hace.** Cura la página en blanco.

| | Español | English |
|---|---|---|
| H2 | Un beat nuevo cada vez que pulsas. | A new beat every time you press. |
| Texto | Batería, bajo, acordes y melodía, cada uno en su canal. Son notas: cámbialas. | Drums, bass, chords and melody, each on its own channel. They're notes, so change them. |
| Lista | Trap, Reggaetón, Neo perreo, Boom bap, Techno, Rave | Trap, Reggaeton, Neo perreo, Boom bap, Techno, Rave |
| Botones | Otro · Otra melodía · Volver a mi beat | Another · Another melody · Back to my beat |
| Dato en vivo | Techno, 134 BPM, La dórico | Techno, 134 BPM, A Dorian |
| En la app | Corre en tu PC, sin cuenta y sin conexión. | Runs on your PC. No account, no connection. |

**Composición.** Los seis géneros en una columna, a `clamp(40px, 7vw, 104px)`. Son botones. Debajo, a todo el ancho, una
Playlist de 8 pistas pintada con las notas de verdad del plan.

| Tiempo | Qué se ve | Qué se oye |
|---|---|---|
| 0 ms, clic en «Techno» | La palabra pasa a color pleno y su anchura de 100 a 118 en 214 ms. Las otras se apagan al 40 % | |
| ≈ 18 ms | El beat ya está compuesto (medido) | |
| 0-107 ms | Los clips viejos caen 12 px y se van, 13 ms entre pistas | |
| 107-540 ms | Los nuevos se imprimen de izquierda a derecha (`scaleX 0 → 1`, 214 ms), 27 ms entre pistas, en este orden: bombo, bajo, caja, hats, percusión, acordes, melodía, efectos | |
| Siguiente compás | El cabezal cruza | Entra el beat nuevo |
| «Otra melodía» | Solo se reimprime la fila de la melodía. **Las demás ni parpadean** | Cambia solo la melodía |

**Porqué:** el orden de impresión explica cómo se construye un beat. **Reducido:** cambio directo.
**Peso:** 60 KB del compositor al llegar cerca. Techno y rave, 0 samples. Los urbanos, la batería en FLAC: unos 50-60 KB
estimados. En la web, la melodía de los urbanos se pide a un sinte propio, porque las cuerdas suman 5,7 MB (§8.3).

### 6.5 Las partes

**Qué hace.** Enseña la separación, y que tu audio se queda en casa.

| | Español | English |
|---|---|---|
| H2 | Separa una canción en seis partes. | Split a song into six parts. |
| Texto | Voz, melodía, bajo, kick, caja y hi-hats, cada una en su pista. Lo hace tu PC y el audio no se sube. | Vocals, melody, bass, kick, snare and hats, each on its own track. Your PC does it. Nothing gets uploaded. |
| Pie | Este WAV lo separó Orbit. Silencia una parte. | Orbit split this WAV. Mute a part. |
| Dato (`apps/desktop/src/main/ai/model-catalog.ts:110`) | El modelo ocupa 166 MB y se baja una vez. | The model is 166 MB and downloads once. |

**Composición.** Seis carriles de borde a borde, 72 px cada uno. Sin caja ni tarjeta.

| Avance por la vista | Qué se ve |
|---|---|
| 15 % | Una sola onda, gruesa: la mezcla. Son las seis, una encima de otra |
| 15 % → 50 % | Se abre. Cada onda va de la fila central a la suya (`translateY`), y del gris a su color de pista |
| 45 % → 55 % | Salen los seis nombres a la izquierda |
| Tocar un carril | Su onda baja al 25 % en 107 ms y su sonido en 30 ms. Doble toque: solo esa |

Es CSS con `view()`: seis capas que se mueven enteras. Lo lleva el dedo al bajar, y si subes, se vuelve a juntar.

**Porqué:** se entiende «separar» sin leer nada. **Reducido:** los carriles ya están abiertos.
**Peso:** 6 archivos AAC de 20 s, unos 1,2 MB estimados. Solo se bajan al dar play.

### 6.6 Los sonidos

**Qué hace.** Dice que no hay que ir a buscar nada más.

| | Español | English |
|---|---|---|
| H2 | Diez instrumentos y 142 sonidos de serie. | Ten instruments and 142 sounds included. |
| Texto | Sintetizados dentro del proyecto. Lo que hagas con ellos es tuyo, sin regalías ni atribución. | Synthesized inside the project. What you make with them is yours, with no royalties or credit required. |

**Composición.** Mosaico de 12 columnas con cinco celdas. Cada una es un recorte real de la interfaz, y suena.

| Celda | Tamaño | Texto | English | Qué haces |
|---|---|---|---|---|
| Prisma | 7 × 2 | Prisma, 133 sonidos con ocho perillas cada uno. | Prisma, 133 sounds with eight knobs each. | Cada pulsación, otro sonido |
| 808 | 5 × 1 | Un 808 que desliza de nota a nota. Arrástralo. | An 808 that glides from note to note. Drag it. | Arrastras el final de la cinta |
| Baterías | 5 × 1 | Tres kits sintetizados, sin un solo sample. | Three synthesized kits, not a single sample. | Cuatro golpes, cuatro zonas |
| Multimuestra | 4 × 1 | 31 instrumentos a tres alturas del teclado. | 31 instruments sampled at three pitches. | Tres teclas |
| Efectos | 8 × 1 | 17 efectos. El compresor escucha al bombo. | 17 effects. The compressor listens to the kick. | Enciendes el sidechain |

| Momento | Qué se ve |
|---|---|
| Entrada 10 % → 40 % de cada celda | Sube 24 px y aparece. Cada una con su propia línea de tiempo |
| Pulsar | El recorte baja a 0,985 y vuelve con la curva golpe. Suena en el acto |
| Mientras suena | Una línea de 2 px dibuja la onda real, desde un `AnalyserNode`, en el borde de abajo |
| 808 arrastrado | La cinta sigue al dedo. Al soltar, suena ese deslizamiento |

**Porqué:** oír vale más que leer una lista. **Reducido:** sin entrada; la onda se queda.
**Móvil:** una columna, en ese orden. **Peso:** recortes AVIF de 15-30 KB cada uno.

### 6.7 Dos a la vez

| | Español | English |
|---|---|---|
| H2 | Un código y ya están los dos dentro. | One code and you're both in. |
| Texto | El mismo proyecto a la vez, con chat y un deshacer para cada uno. La sala la abre uno de ustedes. | The same project at the same time, with chat and a separate undo for each of you. One of you hosts the room. |
| Botón | Abrir otra ventana | Open another window |
| Pie | A la derecha, un invitado grabado. | On the right, a recorded guest. |

**Composición.** Dos ventanas iguales. A la izquierda tú; a la derecha, el invitado. El invitado es una sesión grabada y se
dice. Con «Abrir otra ventana» el invitado es otra pestaña tuya, de verdad.

| Tiempo | Qué se ve |
|---|---|
| Al llegar, 0-429 ms | El anillo se parte en dos: la copia se separa hacia la derecha (`translateX`, curva `move`) |
| Tocas un hueco en el tuyo, 0 ms | Se enciende |
| 0-107 ms | Un punto con tu color cruza de un anillo al otro |
| 107 ms | Se enciende en el otro |
| El invitado toca | Lo mismo, de vuelta y con su color |
| Los dos a la vez | Los dos cambios se quedan. Nadie pisa a nadie |

**Porqué:** se ve el viaje del cambio. **Reducido:** sin punto que viaja; se encienden los dos.
**Móvil:** uno encima del otro. **Peso:** 32 KB de Yjs. Sin servidor: `BroadcastChannel`.

### 6.8 Claude

| | Español | English |
|---|---|---|
| H2 | Pídele a Claude lo que falta. | Ask Claude for what's missing. |
| Texto | Escribe notas, mezcla y mide dentro de tu proyecto. Cada paso se ve y se deshace. | It writes notes, mixes and measures inside your project. Every step is visible and can be undone. |
| Requisito | Necesita tu propio Claude Code. Sin él, Orbit funciona igual. | Needs your own Claude Code. Orbit works the same without it. |
| Pie | Sesión real. Arrastra para ir paso a paso. | A real session. Drag to go step by step. |

**Composición.** Una línea de tiempo horizontal con una marca por herramienta usada. Encima, a la izquierda, lo que se le pidió
con sus palabras. A la derecha, la Playlist que se va llenando. No es un chat falso ni una terminal pintada: son los comandos
que mandó de verdad, repetidos sobre el proyecto real.

| Tiempo | Qué se ve | Qué se oye |
|---|---|---|
| «Reproducir la sesión» | La marca avanza. Cada paso dura una blanca (857 ms), no lo que tardó | el beat, según crece |
| Cada paso, 0-107 ms | Entra su línea: «Pone un compresor en el 808» (`translateY 12 → 0`) | |
| Cada paso, 0-429 ms | La zona que cambió se marca con un borde de 2 px que se apaga | el cambio |
| Arrastrar atrás | Los pasos **se deshacen uno a uno**. Es el Ctrl+Z real del proyecto | el beat pierde capas |

**Porqué:** «todo se deshace» se demuestra, no se dice. **Reducido:** los pasos aparecen sin desplazarse.
**Peso:** un JSON de comandos, unos 15 KB estimados.

### 6.9 Llévatelo

| | Español | English |
|---|---|---|
| H2 | Termínalo donde quieras. | Finish it where you like. |
| Texto | Saca stems con nombre y MIDI para seguir en FL, o el máster a −14 LUFS para subirlo. | Export named stems and MIDI to carry on in FL, or a −14 LUFS master ready to upload. |
| Tu beat | El beat que hiciste arriba también es tuyo. | The beat you made up there is yours too. |
| Botones | Bajar el proyecto · Bajar el MIDI · Copiar enlace | Get the project · Get the MIDI · Copy link |
| Tras bajarlo | Doble clic y se abre en Orbit. | Double-click it and Orbit opens. |

**Composición.** A la izquierda, tu anillo con lo que pusiste, y tres botones. A la derecha, los tres destinos reales del export
(«Para streaming», «Para seguir en FL», «Demo MP3»), con el recorte de la app y la lista de archivos que salen.

| Tiempo | Qué se ve |
|---|---|
| Al llegar, 0-857 ms | Los carriles se recogen. El aro se convierte en un medidor de 270°, de −36 a 0 LUFS, con una marca en −14 |
| Mientras suena | El arco sigue el nivel real de tu beat, en LUFS de los últimos 3 s. Lo que pasa de −14 se pinta en coral |
| «Bajar el proyecto», 0 ms | La descarga empieza ya. La animación no la retiene |
| 0-429 ms | El anillo se recoge en el punto y el punto cae en el botón |
| 429-857 ms | El anillo vuelve a abrirse |

El enlace guarda el patrón en la propia dirección (48 pasos y el tempo caben en 12 caracteres). No hay servidor ni cuenta.

**Porqué:** es el puente a la descarga: sales con algo tuyo dentro. **Reducido:** sin caída, un aviso de texto.
**Peso:** 0 KB para bajarlo: `encodeMidi` y `serializeProject` ya están cargados. El medidor es el de la app
(`LiveLoudnessMeter`, `packages/ui/src/state/loudness-meter.ts:118`), una clase sin React que come del `scope` del kernel.
Escucha en mono, así que en la web va sin decimales.

### 6.10 Descarga

| | Español | English |
|---|---|---|
| H2 | Orbit Studio es gratis. | Orbit Studio is free. |
| Texto | Windows 10 u 11 de 64 bits. 192 MB con los sonidos dentro. Sin cuenta. | 64-bit Windows 10 or 11. 192 MB with the sounds included. No account. |
| Botón | Descargar gratis | Download free |

**Qué va a decir Windows** / **What Windows will say**

> El instalador todavía no va firmado. Windows te avisará: pulsa «Más información» y luego «Ejecutar de todas formas».
> Si tienes activado el Control inteligente de aplicaciones, lo va a bloquear.

> The installer isn't signed yet. Windows will warn you: choose “More info”, then “Run anyway”.
> If Smart App Control is on, it will block it.

**Qué no hace** / **What it doesn't do**

| Español | English |
|---|---|
| No carga plugins VST ni CLAP. Trae los suyos y acepta plugins en JavaScript. | It doesn't load VST or CLAP plugins. It has its own and accepts plugins written in JavaScript. |
| No hay versión para Mac, Linux ni móvil. | There's no Mac, Linux or phone version. |
| No abre archivos .flp. Importa MIDI y audio. | It doesn't open .flp files. It imports MIDI and audio. |
| No hay salas en la nube. Una la abre alguien del grupo. | There are no cloud rooms. Someone in the group hosts it. |

**Preguntas** / **Questions**

| Español | English |
|---|---|
| **¿De verdad es gratis?** Sí. El código es abierto, con licencia Apache 2.0. No hay versión de pago. | **Is it really free?** Yes. The code is open under Apache 2.0. There's no paid version. |
| **¿Puedo vender lo que haga?** Sí. Los sonidos de serie no piden regalías ni atribución. | **Can I sell what I make?** Yes. The included sounds need no royalties or credit. |
| **¿Envía mi audio a algún sitio?** No. Separar, afinar y sacar la letra ocurre en tu PC. En una sala, tu audio va a quien esté en ella. | **Does it send my audio anywhere?** No. Splitting, tuning and lyrics run on your PC. In a room, your audio goes to the people in it. |
| **¿Necesito internet?** Para bajarlo, para bajar los modelos una vez y para las salas. Para hacer música, no. | **Do I need internet?** To download it, to fetch the models once, and for rooms. Not to make music. |

**Composición.** Anillo a la derecha, cerrándose. Texto a la izquierda. Debajo, dos columnas de texto llano y las preguntas en
`<details>`. Pie con enlaces, licencia y marcas.

| Tiempo | Qué se ve |
|---|---|
| 0 ms (50 % a la vista) | El punto termina su vuelta |
| 0-857 ms | Los carriles entran en el aro. El aro engorda, abre su hueco y el punto encaja. **Último fotograma: el icono de la app** |
| Al pulsar «Descargar gratis» | Empieza la descarga. Debajo se abre «Qué va a decir Windows» con la captura real del aviso, en 429 ms |

**Porqué:** la última imagen de la web es la primera del instalador. **Reducido:** el logo ya está cerrado.
**Coordinar** con el informe del instalador: mismo anillo, misma letra, mismo cierre.

---

## 7. Las otras páginas

| Ruta (es / en) | Qué lleva |
|---|---|
| `/descargar` / `/en/download` | El bloque de §6.10 a toda página. Versión, fecha, tamaño y SHA-256, leídos de `release.json`. Pasos de Windows con captura real |
| `/novedades` / `/en/whats-new` | Las notas de cada versión, sacadas de GitHub al construir. Las cinco últimas y un enlace al resto |
| `/privacidad` / `/en/privacy` | Una pantalla. Sin cookies, sin analítica, el micro no sale. Qué ve Cloudflare y qué ve GitHub |
| `/licencias` / `/en/licenses` | Apache-2.0, NOTICE, OFL y los MIT. Qué se puede hacer con el nombre |
| `/app/` | La app, para el marco de §6.2. Fase C. Sin indexar |
| `404` | «Este compás está vacío.» / “This bar is empty.” y un anillo vacío que se puede llenar |

Entre páginas, el anillo viaja: `@view-transition { navigation: auto }` y `view-transition-name: anillo`, en 429 ms.
Firefox lo trae desde la 162, de este mes. Donde no, la página carga normal.

---

## 8. Las demos por dentro

### 8.1 Una pieza común

`estudio.ts`: un `ProjectStore`, un `AudioEngine`, un reloj. Las secciones no tocan el motor. Mandan comandos al store y leen
fotogramas. Es la misma regla que la app: toda mutación pasa por el bus.

```ts
const store = new ProjectStore(createProjectFromTemplate('trap'));
const engine = new AudioEngine();
engine.playMode = { mode: 'pattern', patternId: store.project.patternOrder[0] };
await engine.init();                       // carga el worklet: dentro del clic
engine.syncProject(store.project);
engine.play(0);
store.subscribe(() => engine.syncProject(store.project));
engine.onMeters = (f) => { /* f.positionBeats, f.peaks, f.cpu, f.tune */ };
```

El kernel manda medidores cada 46 ms (`packages/engine/src/worklet/kernel.worklet.ts:91`). El cabezal se extrapola entre uno y otro con el tempo, como hace el
prototipo. Si no, iría a tirones.

**El dibujo y el gesto ya están escritos:** `out/v4/web/demo/anillo.js` (geometría, línea de tiempo y pintura, sin dependencias),
`demo/hero.js` (reloj, puntero y teclado) y `demo/voz.js` (la traza de la voz). Es un borrador que se puede pasar a `apps/web/src/anillo/`. La
tira con los ocho instantes sale de `demo/fotogramas.html`: sirve para revisar cualquier cambio sin adivinar.

### 8.2 Viabilidad

| Demo | ¿Viable? | Peso añadido | Qué falta |
|---|---|---|---|
| Anillo | **Sí, probada**: apertura definitiva, clic y teclado | 128 KB | Volumen, precarga y los avisos para el lector |
| Voz | **Sí, probada** con voz sintética | 0 KB + toma de 160 KB | Una toma del dueño y probar un micro real |
| Compositor | **Sí, probada** | 60 KB | Los samples urbanos |
| Sala | **Sí, probada en Node** | 32 KB | El cable `BroadcastChannel`, 20 líneas |
| Llévatelo | **Sí**: las funciones ya van dentro | 0 KB | El enlace con el patrón |
| Partes | **Sí**, es audio normal | ≈ 1,2 MB al dar play | Separar un tema propio con la app |
| Claude | Sí: `subscribeCommands` (`packages/core/src/store.ts:155`) ve cada comando y quién lo mandó | ≈ 15 KB | Grabar la sesión |
| La app en su sitio | Arranca sin tocar nada. **Falta un puente** | ≈ 620 KB | Un `window.orbit` de navegador: librería por `fetch`, ajustes en `localStorage`, guardar como descarga |

### 8.3 Detalles que muerden

- **Afinación en AAC:** el AAC mete unos milisegundos de silencio delante. Batería en FLAC, sostenidos en AAC.
- **Cuerdas:** son 5,7 de los 7 MB de un trap. En la web, melodía y acordes van a un sinte (`roles` y un sonido fijo).
  El compositor no tiene hoy un «sin samples» para los urbanos: se cambia el canal después, con un comando.
- **Dos contextos de audio a la vez** (anillo y app): el anillo se para en el compás en que arranca la app.
- **iPhone:** crear el `AudioContext` dentro del gesto y antes de pedir el micro
  ([WebKit 275801](https://bugs.webkit.org/show_bug.cgi?id=275801)).
- **Móviles flojos:** si `f.cpu` pasa de 0,7 durante dos segundos, se cambia al mismo beat grabado (AAC, unos 60 KB) con el
  mismo dibujo, y se dice en una línea: «Tu equipo va justo. Esto es una grabación.» La página no finge.
- **Una sola fuente de verdad:** la web compila los paquetes del repo, no una copia. Si el motor cambia, la demo cambia.

---

## 9. Técnicas a finales de 2026

Soporte según [MDN browser-compat-data](https://github.com/mdn/browser-compat-data), bajado hoy. Versiones estables de este mes:
Chrome 159, Firefox 162, Safari 27.3. Pesos en Brotli, medidos hoy sobre el archivo publicado en npm.

| Técnica | Estado | Peso | Decisión |
|---|---|---:|---|
| **Animación con el scroll en CSS** (`animation-timeline`, `view()`) | Chrome 115, Safari 26, Firefox 159 (27 de octubre). [Baseline desde octubre](https://web.dev/blog/web-platform-10-2026), [90 % de uso](https://caniuse.com/mdn-css_properties_animation-timeline_scroll) | 0 | **Sí.** Barra, ventana, carriles, mosaico |
| `timeline-scope` | 116 / 26 / 159 | 0 | **Sí**, en la barra |
| Disparo por scroll (`animation-trigger`) | [Solo Chrome 146](https://caniuse.com/wf-scroll-triggered-animations) | 0 | No. `IntersectionObserver` |
| **View Transitions** en la misma página | [Baseline](https://web.dev/blog/same-document-view-transitions-are-now-baseline-newly-available): 111 / 18 / 144 | 0 | **Sí**, al cambiar de tema |
| View Transitions entre páginas | 126 / 18.2 / 162. [90 %](https://caniuse.com/cross-document-view-transitions) | 0 | **Sí**, el anillo viaja |
| `linear()` para muelles | 113 / 17.2 / 112 | 0 | **Sí** |
| **GSAP 3.15.1** con ScrollTrigger y SplitText | Gratis también para uso comercial, con todos los plugins, [desde 2025](https://webflow.com/blog/gsap-becomes-free). [Su licencia](https://gsap.com/community/standard-license/) no es de código abierto | 45 KB | **No.** Lo que necesito ya está en CSS, y el reloj de esta página es el audio |
| **Lenis 1.3.32** | MIT | 6 KB | **No.** El scroll es del visitante |
| **Motion 15.0.3** | MIT | 63 KB el archivo completo | **No.** `element.animate()` basta |
| **three 0.188** | MIT | 162 KB. Con WebGPU, 193 KB | **No.** El anillo es plano |
| **OGL 1.0.11** | Unlicense | 34 KB | No, salvo que el lienzo no llegue a 60 fps |
| WebGPU | [Chrome 144, Safari 26, Firefox parcial](https://web.dev/blog/webgpu-supported-major-browsers) | 0 | No aporta nada aquí |
| **Canvas 2D** | Todos | 0 | **Sí**, el anillo. Medido: 0,2-0,4 ms de JavaScript por fotograma, 1,1 en el peor 5 %. Sobra para 240 Hz |
| Vídeo | AV1 en Apple pide hardware ([M3 y A17 Pro](https://bitmovin.com/blog/apple-av1-support/)): siempre con H.264 detrás | cientos de KB | **Solo** el aviso de Windows y la app en el móvil |

**Vídeo o DOM vivo.** Vivo siempre que se pueda. Diez segundos de vídeo a 1 Mbps son 1,2 MB, diez veces el
motor. Se queda viejo en cada versión y no se toca. El vídeo queda para lo que no se puede vivir ahí.

**Coste de cada propiedad** ([escala de Motion](https://motion.dev/blog/web-animation-performance-tier-list)): `transform`,
`opacity` y `clip-path` van solos en la GPU, también con el scroll de CSS. Lo mismo movido desde JavaScript depende del hilo
principal. Colores, variables y SVG pintan. Ancho, alto y leer `scrollTop` recalculan la página: prohibidos.

La única excepción es la anchura de letra (H1 una vez, género activo una vez). Recalcula, así que va en una caja con
`contain: layout paint` y no se repite.

**Si más adelante se quiere GSAP:** como dependencia de npm, no copiado al repo. Es público y su licencia no es OSI.

---

## 10. Stack y carpetas

**`apps/web`, dentro del mismo repo.** Así la demo compila el motor de verdad y las cifras salen del código.

| Pieza | Elección | Por qué |
|---|---|---|
| Empaquetador | **Vite 7.3.6**, el del repo | Ya sabe cargar el worklet (`?worker&url`, `packages/engine/src/engine.ts:24`) y usa el mismo esbuild que tiene probado que no cambia el sonido (`tools/qa/minify-bitexact.test.ts`) |
| Plantillas | **TSX pintado al construir**, con `renderToStaticMarkup` | React 19 ya está. Lo tipa el `tsc` del repo. Al navegador llega HTML, sin React |
| Interacción | Módulos de TypeScript sueltos, uno por sección, cargados al acercarse | Es un lienzo y un motor, no un árbol de componentes |
| Estilo | CSS normal con variables | `tokens.css` se genera de `packages/ui/src/theme/tokens.css`. Una prueba avisa si se separan |
| Imágenes | `sharp`, ya instalado | AVIF y WebP en 640, 960, 1440 y 2880 |

**Por qué no Astro.** Es la opción obvia y la descarto por tres motivos comprobados: Astro 7.5.3 pide `vite ^8.4.2` y el repo
va con `^7.3.6`, así que habría dos; Vite 8 [cambia esbuild por Oxc para minificar](https://vite.dev/guide/migration), y habría que volver a probar que no altera el sonido; y son seis páginas.
Si algún día hay blog o documentación, se vuelve a mirar. Como la salida es HTML, migrar es barato.

**Por qué no Next, ni React en el navegador.** Nada de esto se repinta por estado. Serían 52 KB más (React 19 y react-dom,
medidos en Brotli) antes del primer sonido.

```
apps/web/
  package.json           @orbit/web, privado
  vite.config.ts         pinta las páginas en los dos idiomas
  wrangler.jsonc         solo estáticos
  public/_headers        seguridad y caché
  src/
    paginas/   inicio · descargar · novedades · privacidad · licencias · 404      (.tsx)
    textos/    es.ts · en.ts                 las mismas claves, obligado por tipos
    datos/     cifras.ts · release.json · sesion-claude.json
    estilo/    tokens.css · letra.css · base.css · secciones.css · anillo.css
    anillo/    geometria.ts (pura) · pintar.ts (lienzo) · reposo.tsx (SVG)
    estudio/   estudio.ts · reloj.ts · volumen.ts
    islas/     beat · voz · componer · partes · sonidos · sala · claude · llevatelo      (.ts)
  capturas/    guion.json                    qué se fotografía y cómo
  test/        geometria · textos · cifras · cabeceras
```

**Lo que hay que tocar fuera de `apps/web`** (todo en el primer commit, o la CI local se pone roja):

1. El grafo de paquetes: `"apps/web": ["packages/core", "packages/engine", "packages/sound-library", "packages/collab",
   "packages/ui"]` en `tools/eslint/package-graph.json`, y la misma línea en la regla 6 de `CLAUDE.md` y en
   `docs/ARCHITECTURE.md`. `tools/eslint/package-graph.test.ts` exige que las tres coincidan. Y `apps/web` en `browserOnly`.
   De `packages/ui` solo hacen falta los iconos, el medidor de LUFS y, en la fase C, la app. El límite lo pone el peso (§14).
2. `tsconfig.json`: `apps/web/src` en `include`. Hoy no entraría.
3. Los colores: `orbit/no-hardcoded-colors` y `lint:css` solo miran `packages/ui/src` (`tools/lint-css-colors.mjs:43`).
   Hay que extenderlos. La paleta del lienzo va literal en `anillo.css`, con la excepción que ya permite la regla 4.
4. El compositor se importa por subruta (`sound-library/src/composer`), como hice en la prueba, para no arrastrar el resto.
5. Guiones: `npm run web` · `web:build` · `web:check` · `web:shots` · `web:deploy`. **Fuera de `npm run build`**, que es el de la app.

---

## 11. Dónde vive y cómo se publica

| | **Cloudflare, estáticos** | Vercel Hobby | GitHub Pages desde rama |
|---|---|---|---|
| Coste por visita | [Gratis y sin límite](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations) | 100 GB al mes; puede pausar | 100 GB al mes |
| Uso | Cualquiera | [Solo personal, no comercial](https://vercel.com/docs/limits/fair-use-guidelines). Donaciones, sin aclarar | Cualquiera |
| Cabeceras propias | [Sí](https://developers.cloudflare.com/workers/static-assets/headers/), 100 reglas | Sí | **No.** Sin CSP por cabecera |
| Sin GitHub Actions | **Sí**: `wrangler deploy` desde el PC | Sí: `vercel deploy --prebuilt` | Dudoso. Con `.nojekyll` [se salta el build](https://blog.github.com/changelog/2024-07-08-pages-legacy-worker-sunset/), pero [la doc dice](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site) que siempre despliega con una ejecución de Actions |
| Volver atrás | Sí, por versión | Sí | Con un `git revert` |
| Veredicto | **Este** | No | Espejo de emergencia |

Límites que nos sobran: 20.000 archivos y 25 MiB por archivo. El instalador (192 MB) sigue en GitHub Releases: el ancho de banda
gordo no pasa por nuestra casa.

```jsonc
// apps/web/wrangler.jsonc. Sin «main»: no hay código en el servidor, solo archivos.
{
  "name": "orbit-studio",
  "compatibility_date": "2026-12-01",
  "assets": { "directory": "./dist", "not_found_handling": "404-page", "html_handling": "auto-trailing-slash" }
}
```

**Publicar, en orden, desde el PC:**

1. `npm run web:build`: lee cifras y versión, pinta las páginas, genera imágenes y tarjetas.
2. `npm run web:check`: peso, enlaces, textos, cabeceras y CSP. Si algo se pasa, no sigue.
3. `npm run web:deploy`: `wrangler deploy`. La primera vez, `wrangler login`. La sesión queda en la carpeta del usuario,
   **nunca en el repo**, que es público. `.wrangler/` va al `.gitignore`.
4. Una petición a la web publicada comprueba las cabeceras y que el worklet responde.

**Con cada versión de la app:** un guion nuevo, `npm run web:release`, lee la última con `gh release view --json`, escribe
`release.json` y llama a estos cuatro pasos. Hoy no encontré ningún guion de publicación en `tools/`: se hace a mano.

```json
{ "version": "4.0.0", "fecha": "2027-01-15", "bytes": 201785600, "sha256": "…",
  "url": "https://github.com/<dueño>/Orbit-Studio/releases/download/v4.0.0/Orbit-Studio-Setup-4.0.0.exe" }
```

(Los valores son de ejemplo.) El instalador lleva la versión en el nombre (`apps/desktop/electron-builder.yml:83`), y por eso
`releases/latest/download/…` no sirve hoy como enlace fijo. Con `release.json` no hace falta.

**Dominio:** sin decidir, y conviene decidirlo **antes** de publicar. Cambiarlo después mueve `canonical`, `hreflang`, tarjetas y
lo que Google ya tenga. Mientras, vale el de `workers.dev` para enseñarla. Al tenerlo: página de inicio del repo en GitHub,
`homepage` del `package.json` y enlace en la app (Ayuda).

---

## 12. Buscadores y tarjeta social

| | Español (`/`) | English (`/en/`) |
|---|---|---|
| Título | Orbit Studio, DAW gratis para Windows con afinador de voz | Orbit Studio, a free and open source DAW for Windows |
| Descripción | Haz beats de trap, reggaetón, boom bap y techno, graba tu voz afinada y separa canciones en pistas. Gratis, de código abierto y sin cuenta. | Make trap, reggaeton, boom bap and techno beats, record your voice in tune and split songs into stems. Free, open source, no account. |
| Tarjeta | El anillo abierto con el trap y «Haz el beat. Canta encima.» | The open ring and “Make the beat. Sing over it.” |

- `lang`, `canonical`, `hreflang` `es`, `en` y `x-default` (a `/en/`). **Sin redirigir por país ni por idioma**: si el navegador
  está en inglés, una línea arriba lo ofrece.
- Datos estructurados `SoftwareApplication`: nombre, `MultimediaApplication`, Windows 10 y 11, precio 0, versión, tamaño, licencia
  y enlace. Google [exige una nota o una reseña](https://developers.google.com/search/docs/appearance/structured-data/software-app)
  para pintar el resultado enriquecido. **No las tenemos y no se inventan.** Sirve igual para que entienda qué es.
- Tarjeta de 1200 × 630 en PNG, menos de 300 KB, una por idioma. La pinta el mismo anillo, en un guion.
- `sitemap.xml`, `robots.txt`, `og:locale`, `twitter:card=summary_large_image`, `theme-color` por tema.
- Todo el texto está en el HTML. Sin JavaScript se lee, se ve y se descarga.
- Icono: el SVG del anillo, con versión clara y oscura, 180 px para Apple y 512 para Android.

**Fase 2, páginas que sirven para algo:** `/afinar-voz` y `/hacer-un-beat`, con la demo a pantalla completa. Es la forma honesta de
que alguien nos encuentre buscando eso. Solo si la demo funciona sola como herramienta (WEB-27).

---

## 13. Accesibilidad

Objetivo: WCAG 2.2 AA. En el sitio del año 2025 es la nota más floja (§3).

- **El anillo se toca con el teclado.** 48 botones reales con `aria-pressed` y nombre («Bombo, paso 5, encendido»). Una sola parada de
  tabulador; flechas para moverse (izquierda y derecha, paso; arriba y abajo, carril); espacio para poner o quitar. El foco se ve: 2 px
  alrededor del hueco. Ya funciona así en el prototipo (`prueba5-teclado.png`).
- **Zona de toque:** responde toda la banda, no solo el dibujo. Fronteras en los radios 24 y 18,7; los hats llegan hasta el 12. Con el
  anillo a 292 px (el caso más apretado), el bombo mide 47 × 32 px, los hats 30 × 31 y la caja 38 × 24. El mínimo exigido es 24.
- **Se anuncia lo que cambia:** «Suena», «Parado», «Techno, 134 BPM». Con educación (`aria-live="polite"`) y nunca el paso.
- **Nada depende solo del color:** cada carril tiene su forma. En la voz, gris fina contra azul gruesa.
- **Contraste** calculado en §5.3. Los huecos apagados están a 1,2:1 a propósito: son huecos. Con `prefers-contrast: more` llevan
  borde a 3:1. Con colores forzados, el lienzo se cambia por la rejilla de botones.
- **Reducir movimiento:** todo en su sitio y sin giro. **Reducir transparencia:** la barra es opaca.
- Saltar al contenido, foco visible de 2 px, `scroll-margin-top` de 88 px, un solo `h1`, orden de títulos sin saltos.
- Toda voz lleva su letra escrita. Todo lo que dura más de 5 s se puede parar.

---

## 14. Presupuesto

| Qué | Límite | De dónde sale |
|---|---:|---|
| HTML de una página | 18 KB br | estimado |
| CSS | 14 KB br | estimado |
| JavaScript antes de tocar nada | 8 KB br | solo barra, tema y precarga |
| Letra | 49 KB | medido |
| **Primera pantalla** | **160 KB** | se espera cerca de 90 |
| Página entera sin tocar nada | 450 KB | unas 10 capturas AVIF |
| Anillo que suena | 135 KB br | medido: 128 |
| Compositor | 62 KB br | medido: 60 |
| LCP | 1,8 s en móvil 4G · 1,0 s en PC | objetivo. El prototipo, en local, 40-72 ms. Google pide [2,5 s](https://web.dev/articles/defining-core-web-vitals-thresholds) |
| INP | 150 ms | objetivo. Google pide 200 |
| CLS | 0,02 | objetivo. El prototipo, 0,00 en dos de tres cargas (§20). Google pide 0,1 |
| Fotograma del anillo | 2 ms de JavaScript | medido en PC: 0,2-0,4, y 1,1 en el peor 5 %. En móvil, sin medir |

El LCP es el titular: texto con la fuente precargada, sin animación de entrada. Fuera de la vista, el lienzo deja de pintar.
`web:check` compara cada archivo con esta tabla y falla si se pasa. Con `Save-Data` no se precarga nada.

---

## 15. Seguridad y privacidad

**Mapa.** Un sitio de archivos estáticos en Cloudflare. No hay servidor propio, ni base de datos, ni cuentas, ni formularios. Lo visita
cualquiera. No guarda nada. Nada se paga por uso.

| Área del piso | Cómo queda |
|---|---|
| Secretos | Ninguno en el código. La sesión de `wrangler` vive fuera del repo. `gitleaks` antes del primer despliegue |
| Sesiones y permisos | No aplica: no hay cuentas |
| Entrada | El enlace del beat se lee como 48 bits y un número de 40 a 240. Lo demás se descarta. Nunca entra en el HTML |
| Abuso y coste | Archivos gratis y sin límite. **No se abre un servidor público de salas**: sería gasto y abuso |
| Configuración | Las cabeceras de abajo. Probada la CSP con el motor sonando |
| Datos | No hay. El micro se procesa en memoria, no se graba y se corta al salir de la sección |
| Dependencias | Ningún script de terceros. `npm audit --omit=dev` en `web:check` |
| Legal | Sin cookies ni analítica, así que sin aviso que tape la página. Letra autoalojada. Página de privacidad |

```
/*
  Content-Security-Policy: default-src 'none'; script-src 'self'; worker-src 'self'; style-src 'self'; img-src 'self' data:; media-src 'self' blob:; font-src 'self'; connect-src 'self'; frame-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'
  Strict-Transport-Security: max-age=31536000
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  Permissions-Policy: microphone=(self), camera=(), geolocation=(), payment=()
/assets/*
  Cache-Control: public, max-age=31536000, immutable
/app/*
  ! Content-Security-Policy
  Content-Security-Policy: (la de la app: apps/desktop/src/main/index.ts:255, con frame-ancestors 'self' y connect-src 'self')
  X-Robots-Tag: noindex
```

- El `!` quita la cabecera general antes de poner la otra. Sin él se suman las dos. El orden importa:
  la regla general, primero ([doc](https://developers.cloudflare.com/workers/static-assets/headers/)).
- Con `style-src 'self'` no vale `style="…"` en el HTML. Las variables se ponen por clase o desde JavaScript.
- La app usa `unsafe-eval` para los plugins. En la web no hacen falta: probar a quitarlo antes de aceptarlo.
- Micro: `getUserMedia` solo dentro del clic, con eco, ruido y ganancia automática apagados.

**Si más adelante se quieren números:** el panel de Cloudflare cuenta peticiones sin tocar la página, y GitHub cuenta descargas.
Con eso basta para saber si va bien.

---

## 16. Material que hay que producir

**Capturas.** Las de `docs/img/` son del 16 de agosto y no sirven: en la clara la librería dice 60 sonidos, y hoy son 142. El repo ya tiene con qué hacerlas bien: `tools/qa/orbit-qa.mjs` abre
instancias mudas y sin ventana, y `tools/qa/orbit-drive.mjs` las conduce y fotografía por selector y escala. Falta el guion.

| Captura | Estado que hay que montar |
|---|---|
| App entera | El trap de portada, Rack + Playlist + Mixer a la vista |
| Prisma, 808, kits, multimuestra, compresor | Panel abierto con el sidechain en marcha |
| Panel del afinador | Vista Simple con voz sonando |
| Export | Las tres tarjetas |
| Sala | Dos cursores |
| Aviso de Windows | El real, en español e inglés |

Diez recortes en claro y oscuro y en dos idiomas: 40 imágenes. Se repiten solas en cada versión. **Se hacen al final**, con el
diseño nuevo de la v4.0, y sirven también para el README.

**Sonido.** Nada de esto se puede inventar:

| Pieza | De dónde | Quién |
|---|---|---|
| Beat de portada | Un `.orbit` de 4 compases, escogido a oído entre muchas semillas | el dueño elige |
| Toma de voz, 10 s en seco | Mejor la suya. Si no, [vocadito](https://zenodo.org/records/5578807), CC BY 4.0, citando | **el dueño** |
| Tema de 20 s para separar | Hecho en Orbit, con voz, pasado por la separación de la app | **el dueño** |
| Sesión de Claude | Grabada con `subscribeCommands` en una instancia de pruebas | el equipo |

Las voces de `out/critico-autotune/` tienen licencia desconocida: **no se publican.**

---

## 17. Orden de construcción y puertas del crítico

Cada línea es un commit que compila y se sube.

**Fase A, publicable:**
1. Esqueleto de `apps/web`, grafo, `tsconfig` y reglas de color.
2. Tokens, letra recortada, tema claro y oscuro.
3. Textos en los dos idiomas con sus pruebas.
4. `cifras.ts` y `release.json`.
5. Portada en reposo y barra.
6. El anillo suena.
7. Se toca, con dedo y con teclado.
8. La app, en foto.
9. La voz, con toma.
10. Llévatelo y descarga.
11. Las otras páginas.
12. Títulos, datos estructurados y tarjetas.
13. Cabeceras, comprobaciones y despliegue.

**Fase B, lo que la hace única:** 14 compositor · 15 micro · 16 partes · 17 sonidos · 18 sala · 19 Claude.

**Fase C:** 20 la app se despierta en su sitio.

Las capturas definitivas van después del rediseño de la app. Hasta entonces, las de trabajo.

**Puertas.** Un crítico que no la hizo la mira y mide. Si una falla, no se sigue.

| Puerta | Se pasa si… |
|---|---|
| Cinco segundos | Con la primera pantalla y nada más, dice qué es, para quién y cuánto cuesta |
| Diez segundos | Ha tocado un ritmo sin que nadie le explique cómo |
| Sin sonido | Entiende las diez secciones con el volumen a cero |
| Sin ratón | Hace todo el recorrido con el teclado |
| Sin JavaScript | Lee todo y descarga |
| Sin movimiento | Con «reducir movimiento» no se pierde información |
| Dos temas, tres anchos | 390, 1024 y 1440, claro y oscuro. Nada se corta ni sobra |
| Verdad | Cada cifra y cada promesa apunta a una línea de §4.3 |
| Texto | Sin rayas largas, sin palabras de §4.4, titulares de 8 palabras como mucho, párrafos de 25 |
| Peso | `web:check` en verde |
| Oído | Sin clics al cambiar de beat, de sección o de pestaña. Pico por debajo de −1 dBFS |
| Parecido | Si se tapa el logo, sigue siendo Orbit y no otra página oscura con brillo |

---

## 18. Fallos del repo que salieron al mirar

| Qué | Dónde | Arreglo |
|---|---|---|
| El aviso legal dice 276 sonidos; son 390 | `NOTICE:23` | Cifra desde el código, con prueba |
| El README dice 16 efectos; el código lista 17 | `README.md:70` | Decidir si el analizador cuenta y decir lo mismo en todas partes |
| FEATURES dice 125 sonidos en Prisma; hay 133 | `docs/FEATURES.md:194` | Lo mismo |
| La guía de firma promete que un certificado EV o Azure quitan el aviso de Windows «de inmediato» | `docs/FIRMA.md:66`, `:86`, `:137`, `:147` | [Microsoft lo desmiente](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation) (agosto de 2026). Reescribir antes de gastar |
| Las tres imágenes del README son del 16 de agosto. Es otra interfaz | `docs/img/` | Las capturas de §16 |
| La página del repo en GitHub apunta a la descarga | ajustes del repo | A la web, cuando exista |
| Cuatro frases del README van de «vos» («querés», «instalás», «elegís», «Podés») | `README.md:53`, `:61`, `:216`, `:1043` | «Tú», como la app y la web |

**Sobre la firma**, porque decide cuánta gente termina la instalación. Según esa página de Microsoft:

- Sin firma, la reputación empieza de cero **en cada versión**. Orbit lleva siete en diciembre.
- Los certificados EV ya no se saltan el aviso. Azure (ahora «Artifact Signing», desde 9,99 USD al mes) tampoco: acumula.
- El Control inteligente de aplicaciones de Windows 11 **bloquea** lo que no va firmado y no tiene reputación.
- La única vía sin aviso es Microsoft Store: ella vuelve a firmar. El registro es
  [gratis para particulares en casi 200 países](https://learn.microsoft.com/en-us/windows/apps/publish/whats-new-individual-developer).
- SignPath firma gratis proyectos abiertos, pero [pide compilación automática y verificable](https://signpath.org/terms) y una
  «Code signing policy» en la página de inicio. Sin Actions, hoy no encaja.

---

## 19. Ítems

«Valor» aquí es cuánto lo nota **quien llega a la página o instala**: 5, todos.

| Id | Qué | Tipo | Valor | Esfuerzo | ¿Existe? |
|---|---|---|---|---|---|
| WEB-01 | Web propia en `apps/web` con el motor real dentro | función | 5 | L | no |
| WEB-02 | Portada: el aro del logo se parte en un compás que suena y se toca | diseño | 5 | M | no |
| WEB-03 | Un solo beat para toda la página, con parar siempre a mano | función | 4 | M | no |
| WEB-04 | «Enciende el micro»: el afinador real, dibujado en doce notas | función | 5 | M | no |
| WEB-05 | El compositor, tocable y con su Playlist | función | 4 | M | no |
| WEB-06 | La captura se convierte en la app | tecnología | 4 | L | no |
| WEB-07 | Una onda que se abre en seis partes | diseño | 3 | M | no |
| WEB-08 | Mosaico de instrumentos con recortes reales que suenan | diseño | 3 | M | no |
| WEB-09 | Sala de verdad entre dos pestañas, sin servidor | función | 3 | M | no |
| WEB-10 | Una sesión real de Claude, paso a paso y reversible | función | 3 | M | no |
| WEB-11 | Llévate tu beat: `.orbit`, `.mid` y enlace | función | 4 | S | no |
| WEB-12 | Descarga honesta: qué dirá Windows, qué no hace, versión y SHA-256 | función | 5 | S | no |
| WEB-13 | Movimiento en figuras musicales, con los muelles de la app | diseño | 4 | S | no |
| WEB-14 | Letra Mona Sans recortada y los tokens de la app, con pistas que cumplen en claro | diseño | 4 | S | no |
| WEB-15 | Vite 7 con TSX pintado al construir | tecnología | 3 | M | no |
| WEB-16 | Publicar en Cloudflare desde el PC, atado a cada versión | tecnología | 4 | S | no |
| WEB-17 | Títulos, idiomas, datos estructurados y tarjetas | mejora | 4 | S | no |
| WEB-18 | El anillo y toda la página con teclado y lector | mejora | 4 | M | no |
| WEB-19 | Cabeceras, CSP y página de privacidad | tecnología | 3 | S | no |
| WEB-20 | Capturas automáticas, para la web y el README | mejora | 4 | M | parcial |
| WEB-21 | Las cifras salen del código. Corregir NOTICE, README y FEATURES | fallo | 3 | S | no |
| WEB-22 | Corregir `docs/FIRMA.md`: el certificado caro ya no quita el aviso | fallo | 4 | S | no |
| WEB-23 | Microsoft Store como segunda vía, sin aviso | función | 4 | L | no |
| WEB-24 | El nombre «Orbit Autotune» es marca ajena: decidir | mejora | 3 | S | no |
| WEB-25 | Las reglas de color, tipos y grafo también en `apps/web` | tecnología | 2 | S | no |
| WEB-26 | Sacar los presets de Prisma repetidos del código de la demo | mejora | 2 | S | no |
| WEB-27 | Fase 2: `/afinar-voz` y `/hacer-un-beat` como herramientas | función | 3 | M | no |

**Notas de algunos:**

- **WEB-03.** El reloj es el del audio. Los cambios de beat entran en el compás. Fundido de 107 ms. Pausa al ocultar la pestaña.
- **WEB-06.** El puente de navegador implementa lo que declara `packages/ui/src/orbit-api.d.ts`: manifiesto y lectura de la librería por
  `fetch`, ajustes en `localStorage`, abrir con un selector de archivo y guardar como descarga. Lo que no exista, se oculta.
- **WEB-20.** El banco de pruebas ya existe. Falta el guion de escenas y pasar las fotos a AVIF.
- **WEB-23.** `electron-builder` sabe hacer `appx`. Hay que mirar qué pasa con el puente de Claude, la asociación `.orbit` y las salas.
- **WEB-24.** Hoy `EFFECT_LABELS.autotune` es «Orbit Autotune» (`packages/core/src/model/params.ts:386`). BandLab usa nombre
  propio, «AutoPitch». Propuesta: «Orbit Tune» como nombre visible. El identificador interno `autotune` no cambia, así que ningún proyecto se rompe. **Lo decide el dueño.**

**Tres decisiones para el dueño:** dominio y cuenta de Cloudflare · nombre del afinador · grabar una toma de voz y ceder un tema.

---

## 20. No comprobado

- La página terminada: aquí hay prototipos, no una web. LCP, INP y CLS son objetivos.
- Un CLS de 1,00 en una de las tres cargas del prototipo. Fue la primera tras cambiar el tamaño de pantalla emulado y no se repitió.
  Volver a medirlo en la web publicada.
- Ningún móvil real. Ni iPhone ni Android han corrido el worklet. La vista de 390 px es emulada, y los toques se probaron con clics de ratón.
- Los rivales gratis: leí sus páginas y reseñas. No instalé ninguno.
- Safari y Firefox: las pruebas son en un navegador Chromium. El soporte sale de las tablas de MDN.
- Un micro de verdad. La voz de la prueba es sintética y entró por la misma puerta.
- Los 0,0 cents son lo que publica el efecto, no una medida externa del audio.
- El primer sonido en una máquina tranquila, y con el motor ya precargado. La mejor marca con el PC ocupado fue 341 ms.
- `decodeAudioData` con FLAC en Safari.
- La app en el navegador sin `unsafe-eval`, y el puente `window.orbit`: no están hechos.
- Peso final de las tomas, las partes y la sesión de Claude: estimaciones por bitrate.
- Astro con TypeScript 7 y Vite 8 sobre este repo: descartado sin probarlo.
- El registro gratis de Microsoft Store en el país del dueño, y Orbit como `appx`.
- Cuánta gente busca «DAW gratis» o «afinar voz»: no hay datos.
- Si otro producto con «Orbit» en el nombre compite en los buscadores: no lo busqué, por no sacar el nombre del proyecto fuera.
- GitHub Pages con Actions apagadas: la documentación se contradice y no lo probé.
- La página de Logic Pro salió en negro en mi navegador. No digo nada de cómo se mueve.
- Orbit en Windows 10.

---

## 21. Fuentes

Además de las enlazadas en el texto:

- Scroll y CSS: [WebKit, guía de animación con scroll](https://webkit.org/blog/17101/a-guide-to-scroll-driven-animations-with-just-css/) ·
  [Chrome, disparadores por scroll](https://developer.chrome.com/blog/scroll-triggered-animations) ·
  [MDN, disparadores](https://developer.mozilla.org/en-US/docs/Web/CSS/Guides/Animation_triggers)
- Audio en la web: [MDN, códecs](https://developer.mozilla.org/en-US/docs/Web/Media/Guides/Formats/Audio_codecs) ·
  voces libres: [VocalSet](https://zenodo.org/records/1193957)
- AV1 en Apple: [WebKit 311593](https://bugs.webkit.org/show_bug.cgi?id=311593)
- Cloudflare: [límites](https://developers.cloudflare.com/workers/platform/limits/) ·
  GitHub Pages: [límites](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits)
- Firma: [opciones según Microsoft](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/code-signing-options) ·
  [registro gratis, anuncio](https://blogs.windows.com/windowsdeveloper/2025/09/10/free-developer-registration-for-individual-developers-on-microsoft-store/) ·
  [EV ya no basta](https://www.todesktop.com/blog/posts/windows-apps-psa-ev-certs-do-not-grant-immediate-reputation-anymore)
- Rivales: [BandLab, primeros pasos](https://help.bandlab.com/hc/en-us/articles/115002945153-Getting-started-on-BandLab) ·
  [Waveform Free 14.1](https://www.soundonsound.com/news/tracktion-waveform-free-141-now-available)
- Premios: [por qué ganan las inmersivas en 2026](https://digitalstrategyforce.com/journal/why-are-immersive-experiences-dominating-the-2026-awwwards/index.md)
- Reglas de interfaz usadas: [Web Interface Guidelines](https://github.com/vercel-labs/web-interface-guidelines)
