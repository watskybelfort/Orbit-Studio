# 06 · Qué usan de verdad los productores

Investigación para la v4.0 · 2026-12-23 · prefijo **PRO** · código en solo lectura (v3.24.0).

La pregunta: qué usa cada día quien hace trap, reggaetón, boom bap y techno, y graba voz encima.
Y qué le falta a Orbit para que no eche de menos su programa de siempre.

## Índice

1. [Lo esencial](#1-lo-esencial)
2. [Cómo se hizo y qué límites tiene](#2-cómo-se-hizo-y-qué-límites-tiene)
3. [Cuatro cosas medidas en Orbit](#3-cuatro-cosas-medidas-en-orbit)
4. [Cuánta gente usa cada cosa](#4-cuánta-gente-usa-cada-cosa)
5. [La lista pedida, función a función](#5-la-lista-pedida-función-a-función)
6. [Propuestas, por «lo echo de menos cada día»](#6-propuestas-por-lo-echo-de-menos-cada-día)
7. [Ya está: no construirlo otra vez](#7-ya-está-no-construirlo-otra-vez)
8. [Paquetes y orden para la v4.0](#8-paquetes-y-orden-para-la-v40)
9. [Lo que no recomiendo](#9-lo-que-no-recomiendo)
10. [No comprobado](#10-no-comprobado)
11. [Fuentes](#11-fuentes)

---

## 1. Lo esencial

1. **Orbit ya tiene casi toda la lista «moderna».** Stems con IA local, tonalidad, compositor, autotune,
   cadena vocal, ghost notes, escala, acordes, plantillas, congelar, tomas apiladas. Eso no se rehace (§7).
2. **Lo que más se nota es más básico: los samples no se portan como en FL.** Cuatro medidas (§3):
   un paso corta el 808 de 1,47 s a 0,145 s; el slide se dibuja y no suena; dos 808 se pisan; y 13 de los
   18 808 del pack suenan en otra nota que la escrita.
3. **Faltan los gestos de cada minuto.** Redobles en un paso, escuchar samples a tempo, cambiar el sonido
   de un canal sin perder el patrón, sidechain en un clic.
4. **La voz de trap se graba línea a línea.** Orbit encadena líneas muy bien, pero repetir la última pide
   cambiar de modo en un menú, y la toma nueva se para donde acabó la fallida (PRO-08).
5. **Lo que más se anuncia no es lo que más se usa.** El efecto half-time sale en 0 de 13 guías de trap;
   los redobles de hats, en 13 de 13. Se construyen los dos, en ese orden.

### Las diez primeras

| Id | Qué | Tipo | Valor | Esfuerzo | ¿Existe? |
|---|---|---|---|---|---|
| PRO-01 | «Sonar entero»: que un paso no corte el sample | fallo | 5 | M | no |
| PRO-02 | El 808 se corta a sí mismo; hat abierto y cerrado se cortan | función | 5 | M | parcial |
| PRO-03 | El slide suena también en 808 sampleados | fallo | 5 | S | no |
| PRO-04 | Nota raíz: la nota escrita es la que suena | fallo | 5 | S | no |
| PRO-05 | Redobles en un paso y en una nota | función | 5 | M | no |
| PRO-06 | Escuchar samples a tempo, en tono, a compás y con flechas | mejora | 5 | M | no |
| PRO-07 | Cambiar el sonido de un canal sin perder las notas | función | 5 | S | no |
| PRO-08 | «Otra vez»: repetir la última línea con una tecla | función | 5 | S | parcial |
| PRO-09 | «Agacharse con el kick» en un gesto | función | 4 | S | parcial |
| PRO-10 | Repetir nota manteniendo la tecla | función | 4 | M | no |

**PRO-01 y PRO-02 van en la misma entrega.** Si los samples suenan enteros y nada los corta, el hat abierto
tapa al cerrado y los 808 se amontonan. Hoy el corte del paso lo disimula.

---

## 2. Cómo se hizo y qué límites tiene

- **Web:** manuales de cada DAW, notas de versión, foro de Image-Line, encuestas y guías por género.
- **Recuento propio:** 38 guías escritas (13 de trap, 5 de reggaetón, 7 de boom bap, 5 de techno, 8 de voz rap).
  Se cuenta en cuántas aparece cada función.
- **Código:** cada «Orbit no lo tiene» se buscó en `packages/` y en `docs/FEATURES.md`.
- **Medidas:** el kernel real, con render offline a 44,1 kHz. Los guiones están en `out/v4/productores/` (no se versiona).

**Límites, dichos claro:**

- **No hay datos públicos de «cuánta gente usa X y cada cuánto» por función.** Las encuestas preguntan por IA
  y por programas, no por slides ni redobles. El recuento de guías es el sustituto: dice qué se **enseña**.
- Las guías las leyó un modelo que resume. Cada fila puede fallar por ±1.
- **Reddit no se pudo leer** desde aquí. En su lugar se usó el foro de Image-Line.
- Varias guías y casi todos los artículos sobre plugins los escribe quien vende algo. Se marca con «(vende)».
- La frecuencia («cada beat», «cada toma») es un juicio mío según el paso del trabajo en que se usa.

---

## 3. Cuatro cosas medidas en Orbit

### 3.1 Un paso del rack corta el sonido

Tiempo hasta caer 30 dB bajo el pico. «Entero» es el WAV solo; «con un paso» es lo que suena al encender una celda.

| Género y tempo | Sonido del kit | Entero | Con un paso |
|---|---|---:|---:|
| Trap, 140 BPM | Kick Trap 01 | 360 ms | **135 ms** |
| | Open Hat Trap 01 | 310 ms | **130 ms** |
| | 808 C long | 1470 ms | **145 ms** |
| Reggaetón, 95 BPM | Kick Reggaeton 01 | 280 ms | **180 ms** |
| | 808 C long | 1470 ms | **190 ms** |
| Boom bap, 90 BPM | Kick Boom Bap 01 | 215 ms | **175 ms** |
| | Open Hat Boom Bap 01 | 370 ms | **185 ms** |
| | 808 C long | 1470 ms | **205 ms** |

- El 808 pierde entre 2,5 dB (90 BPM) y 3,8 dB (140 BPM) de energía. De un 808 largo queda un golpe corto.
- Kick y hat abierto pierden la cola, no el golpe: 0,5 dB como mucho. Hats cerrados y cajas, casi nada.
- En el pack, 74 de los 82 golpes de batería y percusión duran más que un paso a 140 BPM (107 ms).

**Causa.** El paso dura 1/4 de beat (`packages/ui/src/editors/rack/ChannelRack.tsx:359`, `paint-gesture.ts:89`)
y `SamplerVoice.noteOff()` siempre suelta la envolvente (`packages/engine/src/dsp/voices.ts:699-702`).
El sampler no tiene parámetro para evitarlo (`packages/core/src/model/params.ts:122-139`).

**Contradicción interna.** La batería sintetizada de Orbit sí ignora el final de nota
(`voices.ts:560-563`). El mismo bombo suena entero si es sintetizado y cortado si es sample.

**En FL** el sample sigue sonando tras soltar la nota, salvo que enciendas la envolvente de volumen
([manual](https://www.image-line.com/fl-studio-learning/fl-studio-online-manual/html/chansettings_sampler.htm)).

**La trampa al arreglarlo.** El kernel usa el final de nota también para callar en Stop (`kernel-core.ts:847`).
Si un sample lo ignora sin más, Stop deja de callarlo. Con la batería sintetizada ya pasa. Tras pulsar Stop, medido:
el crash sigue **1084 ms** y el bombo 289 ms; el 808 sampleado calla en 42 ms.

### 3.2 El slide se dibuja y no suena en un 808 sampleado

Nota Do, y a mitad una nota Sol con slide. Frecuencia antes y después:

| Instrumento | Con slide | ¿Llega al Sol? |
|---|---|---|
| Orbit Sub (sintetizado) | 261,6 → 391,9 Hz | sí |
| Sampler | 200,0 → **200,0 Hz** | **no se mueve** |

**Causa.** `glideTo` cambia `this.key` y llama a `retune()` (`packages/engine/src/dsp/voice-base.ts:84-87`),
pero el sampler afina con `semisBase`, que solo se calcula al nacer la voz (`voices.ts:659, 693-697`).
El multisample no pasa el aviso a sus capas (`voices.ts:1192-1240`).

**Por qué importa.**
- El kit de «Nuevo beat» trae un 808 sampleado (`packages/ui/src/shell/start-flow.ts:159`).
- La guía de inicio dice «Dibuja notas, acordes y slides de 808» (`start-flow.ts:237`).
- El Piano Roll pinta la rampa en cualquier canal (`packages/ui/src/editors/pianoroll/PianoRoll.tsx:616-642`).
- El `.mid` exportado sí lleva el slide (`packages/core/src/midi/encode.ts:327`). En FL se oiría; en Orbit no.
- `docs/FEATURES.md:79` lo da por hecho («glide real del 808, como FL»). Es cierto solo en los sintetizados.

**Y donde sí suena, el largo de la nota no manda.** En FL sí: «The slide-time is set by the length of the slide-note»
([manual](https://www.image-line.com/fl-studio-learning/fl-studio-online-manual/html/pianoroll.htm)). En Orbit Sub, notas slide de 125, 250, 500 y 1000 ms tardan lo mismo:
**125 ms** en hacer el 90 % de una octava. Lo fija la perilla Glide. Quien viene de FL dibuja un slide largo y oye uno corto.

### 3.3 Dos 808 seguidos se amontonan

Do de 1 s y, a los 0,5 s, un Sol encima. Amplitud del Do mientras suena el Sol:

| Instrumento | Do solo | Do con el Sol encima |
|---|---:|---:|
| 808 C long en el sampler | 0,0703 | **0,0700** |
| Orbit Sub | 0,0403 | **0,0403** |

La nota vieja no baja nada. Dos subgraves a la vez ensucian el bajo y comen margen del máster.
En FL se arregla con «Cut itself». En Orbit no se puede encender: `voiceMode` (Mono/Legato) solo lo declara
Prisma (`params.ts:150`), y no hay cortes entre canales.

**El motor ya sabe hacerlo.** El kernel obedece `voiceMode` en cualquier canal (`kernel-core.ts:2139-2157`).
Puesto a mano en el sampler, el Do baja de 0,0703 a **0,0004**. Falta declararlo y enseñarlo.

### 3.4 La nota escrita no es la que suena

Escribo Do5 en el Piano Roll con cuatro 808 del pack:

| Sonido | El manifest dice | Suena |
|---|---|---|
| 808 C long | C | 32,9 Hz = **Do** |
| 808 F long | F | 43,8 Hz = **Fa** |
| 808 G long | G | 49,2 Hz = **Sol** |
| 808 As long | A# | 58,6 Hz = **La#** |

- 13 de los 18 808 del pack no están en Do. Son justo los 13 sonidos con tónica que salen cambiados.
- Orbit **sabe** la nota: la enseña como insignia en el Navegador. Pero `addSamplerChannels` no la usa
  (`packages/ui/src/browser/sound-actions.ts:546-597`).
- Los instrumentos con varias grabaciones sí la respetan (`sound-actions.ts:492`).
- Efecto: la escala resaltada y el bloqueo a escala mienten con esos 808. Pones «Fa» y suena La#.

---

## 4. Cuánta gente usa cada cosa

### 4.1 Encuestas

| Encuesta | Dato útil |
|---|---|
| [Tracklib 2024](https://www.musikindustrin.se/wp/wp-content/uploads/2024/08/AI-music-production-survey-2024.pdf), n = 1107 | 25 % usa IA. De ellos, **73,9 % para separar stems** |
| [Tracklib 2025](https://musically.com/2025/11/21/ai-music-roundup-klay-vision-deals-tracklib-producers-study/), n = 1734 | 32 % usa IA. **Más del 80 % está en contra** de canciones generadas |
| [LANDR 2025](https://cdn.landr.com/files/How_Musicians_Use_AI.pdf), n = 1241 | 87 % usa alguna IA. Patrones de batería 16 %, melodía 13 %, progresiones 12 %, portada 30 %, vídeo corto 14 % |
| [Moises / Water & Music](https://www.moises.ai/insights/musician-ai-report-water-and-music/), n = 1525 | 71 % de quien usa IA separa stems. Sesgo: ~80 % son usuarios de Moises |
| [Sonarworks 2026](https://www.sonarworks.com/blog/research/future-music-production-human-producer-survey-2026), n = 1194 | ~3 de 5 ven útil la IA para afinar voz, editar batería y ordenar |
| [Your Local Musician](https://www.yourlocalmusician.com/what-is-the-most-used-daw-in-the-world/) | FL 38 %, Logic 15 %, Live 13 % en una lista sobre todo de trap |
| [Splice, vía Mixmag](https://mixmag.net/read/hip-hop-most-downloaded-genre-on-splice-for-third-year-in-a-row-news) | 55,5 millones de descargas de hip-hop en 2025: el género más bajado por tercer año |

**Lectura:** la IA que se quiere es la que quita trabajo pesado (stems, afinar, ordenar). La que compone la
canción entera, no.

### 4.2 Recuento en 38 guías

En cuántas guías aparece cada función. «·» = no se contó en ese género.

| Función | Trap (13) | Reggaetón (5) | Boom bap (7) | Techno (5) | Voz (8) |
|---|---:|---:|---:|---:|---:|
| Redobles de hats o de caja | **13** | 4 | · | · | · |
| Batería en rejilla de 16 | · | **5** | · | · | · |
| Afinar el bajo a la tonalidad | **12** | **5** | 4 | · | · |
| Slides del 808 | **11** | 1 | · | 2 (303) | · |
| Variar la fuerza | 10 | 2 | 5 | 3 | · |
| Tresillos | 9 | · | · | · | · |
| Sidechain al kick | 9 | 3 | 4 | **5** | · |
| Filtro automatizado | 9 | 2 | 5 (fijo) | **5** | · |
| Cambiar el tono dentro del redoble | 7 | · | · | · | · |
| Packs o loops | 7 | 3 | **7** | · | · |
| Pista de referencia | 6 | 2 | · | 3 | 3 |
| Swing | 5 | 2 (otras 2: «sin swing») | **7** | 4 | · |
| Plantilla | 5 | 0 | · | · | 2 |
| Sample al revés | 5 | 1 | 1 | · | 1 |
| Ayuda de acordes o escala | 4 | **5** | 4 | · | · |
| Trocear samples | · | 2 (voz) | **7** | · | · |
| Corte entre sonidos (choke, mono) | 3 | · | · | · | · |
| Stutter | 3 | · | · | · | 1 |
| Percusión latina y remates | · | 4 | · | · | · |
| Dejar sitio a la voz | · | 4 | · | · | · |
| Remuestrear | · | · | 2 | 3 | · |
| Rumble | · | · | · | 3 | · |
| Stems o IA | 1 | 1 | 0 | · | 1 |
| Probabilidad · euclídeo | · | · | · | 1 · 0 | · |
| Half-time como efecto | **0** | · | · | · | · |
| Ad-libs en su pista | · | · | · | · | **8** |
| Dobles | · | · | · | · | 7 |
| Comping | · | · | · | · | 5 |
| De-esser · ruido · respiraciones | · | · | · | · | 5 · 5 · 5 |
| Throws de delay o reverb | · | · | · | 4 | 5 |
| Autotune | · | · | · | · | 3 |
| Alinear dobles | · | · | · | · | 3 |
| Punch-in | · | · | · | · | 1 |

Sumando los cuatro géneros (30 guías): **sidechain 21, variar la fuerza 20, swing 18.**

**Dónde el recuento engaña.** El punch-in sale en 1 de 8 guías caseras. Pero una guía de estudios de
Los Ángeles dice que la mayor parte del rap se graba hoy así
([Paradise](https://paradiserecording.com/guides/best-recording-studio-for-rap-vocals-los-angeles)), y en el foro
de FL lo piden con estas palabras: «I record trap vocals line by line»
([hilo](https://forum.image-line.com/viewtopic.php?p=2058791)). Las guías caseras enseñan a grabar la estrofa entera.

### 4.3 Un día en cada programa

**FL Studio (2025, 2026.1 y 26.2).**
Sonido del Navegador al Channel Rack. Pasos. Rellenar cada 2, 4 u 8. Rotar con Ctrl+Shift+flechas.
808 en el Piano Roll: S enciende las notas slide y su largo decide cuánto tardan; «Cut itself» evita que se pisen. Editor de gráficos (Ctrl+K) con fuerza,
nota, paneo y **repetición** del paso. Todo a su pista de mixer con Ctrl+L. Gross Beat para el movimiento.
- 2025: [Loop Starter](https://www.image-line.com/fl-studio-learning/fl-studio-online-manual/html/basics_new_25.htm), stems al mixer, compresor con sidechain, Alt+doble clic para tono y reverse del clip.
- 2026.1 (julio): [Remix a Song, detección de acordes, Audio Logger, conducción de voces](https://forum.image-line.com/viewtopic.php?p=2065297).
- 26.2 (diciembre): [6 stems, atajos a medida, Nebula (mapa de sonidos), acordes desde la selección](https://forum.image-line.com/viewtopic.php?t=343791).
- Punto débil: [no tiene comping dedicado](https://blog.landr.com/vocal-comping); cada vuelta del loop [crea otra pista](https://forum.image-line.com/viewtopic.php?p=2085471).

**Ableton Live 12.** El navegador [entra en el siguiente compás y en bucle](https://www.ableton.com/en/manual/working-with-the-browser/).
[Comping barriendo](https://www.ableton.com/en/manual/comping/). [Sonidos parecidos](https://help.ableton.com/hc/en-us/articles/11386675465628-Sound-Similarity-Search-FAQ)
con candado por pieza. [Herramientas MIDI](https://www.ableton.com/en/manual/midi-tools/).
[Capture MIDI](https://www.ableton.com/en/manual/recording-new-clips/): recupera lo tocado sin haber grabado.

**Logic Pro 12.** [Quick Swipe Comping](https://logicstudiotraining.com/comp-vocals-logic-pro/): arrastras por la toma buena.
[Flashback Capture](https://www.soundonsound.com/techniques/logic-pro-flashback-capture) de MIDI y audio.
[Chord ID y Synth Player](https://www.synthtopia.com/content/2026/01/30/apple-logic-pro-12-mainstage-4-now-available-heres-whats-new/).

**MPC.** Pads, Note Repeat, chops y grabación retroactiva, que desde la 3.6
[respeta el Note Repeat](https://cdn.inmusicbrands.com/Software/36/MPC%203.6%20Firmware%20Update.pdf).
La [3.10](https://cdn.inmusicbrands.com/Software/M310PCFIN26OCT/MPC%203.10%20Release%20Notes.pdf) (octubre) suma pads 8×8.

**Koala.** [64 pads, auto-chop, stems, remuestreo y efectos de un toque](https://synthanatomy.com/2026/10/koala-sampler-and-koala-fx-are-now-available-as-vst-plugins.html).
Se mantiene el efecto pulsado y se graba encima.

**Serato Studio.** [Todo entra al tono del proyecto](https://serato.com/studio). El Sample Deck encuentra y corta hasta 16 partes.

**BandLab.** Para voz en el móvil: [AutoPitch, armonías, limpiador de voz, separador y SongStarter](https://blog.bandlab.com/bandlab-membership/).

---

## 5. La lista pedida, función a función

«Orbit» lleva la línea de `docs/FEATURES.md` (F:n) o el archivo.

| Función | Quién y cuánto | Gesto en su DAW | Orbit hoy | Propuesta |
|---|---|---|---|---|
| Separar stems | 74 % de quien usa IA (Tracklib) | FL: clic derecho en el clip | **Sí** · F:506 | PRO-25 |
| Tonalidad | 12/13 afinan el bajo | Serato: todo entra al tono del tema | **Sí** · F:286, F:336 | PRO-04 |
| Detectar acordes | Nuevo en FL 2026.1 y Logic 12 | Panel o clic derecho | Parcial: solo en Afinar al tema · `tune-panel-model.ts:132-164` | PRO-17 |
| Samples parecidos | Sin cifra. FL, Live | Live: Ctrl+Shift+F | **No** | PRO-22 |
| Generar patrones | 16 % con IA (LANDR) | FL: Alt+E, dado | **Sí** · F:485-493, F:96 | PRO-24 |
| Loop starter | FL 2025, BandLab | Un botón y dado | Parcial · F:384 | PRO-24 |
| Randomizar con criterio | 10/13 varían la fuerza | FL: Alt+R con límites | Parcial: pesos fijos · `step-tools.ts:34-49` | PRO-24 |
| Cortar por transientes | 7/7 boom bap trocea | Slicer 2, Slicex | **Sí** · F:192, F:309 | PRO-18 |
| Half-time, stutter, Gross Beat | 0/13 y 3/13 trap | Gross Beat: 36+36 patrones | **No** · `effect-groups.ts:33-41` | PRO-15 |
| Chops en pads | 7/7 trocean, 4/7 con pads | MPC, Koala | Parcial: sin pads ni volcado | PRO-18 |
| Redobles con tecla | 13/13 trap | MPC: Note Repeat | **No** | PRO-05, PRO-10 |
| Ghost notes (ver otros canales) | Estándar en FL | Alt+V | **Sí** · F:84, sin atajo | PRO-16 |
| Escala resaltada | 4/13 trap, 5/5 reggaetón usa acordes en tonalidad | FL, Live | **Sí** · F:82-83 | PRO-04 la hace verdad |
| Sello de acordes | 5/5 reggaetón parte de acordes | FL: clic derecho | **Sí**, 8 tipos · F:92-93 | PRO-17 |
| Strum | Sin cifra | FL: Alt+S con panel | Fijo, sin panel · `PianoRoll.tsx:1703` | PRO-16 |
| 808 con glide | 11/13 trap | FL: tecla S | Solo sintetizado · §3.2 | PRO-03 |
| Sidechain rápido | 21/30 guías | Kickstart: un clic | Parcial: compresor con fuente · F:148 | PRO-09 |
| Referencia igualada | 14/31 guías | Pista en mute o plugin | **No** (la «Referencia» del compositor es otra cosa, F:489) | PRO-21 |
| Plantillas | 5/13 trap, 2/8 voz | Archivo → plantilla | **Sí** · F:579 | — |
| Colores | Sin cifra | FL ordena canales por tipo | **Sí** · F:57, F:125 | PRO-34 |
| Congelar pista | Sin cifra | Live, Logic | **Sí** · `state/bounce.ts:91-146`. No está en FEATURES | — |
| Macros | Sin cifra | Live, MPC | Por preset en Nova y Prisma | PRO-32 |
| Comping | 5/8 guías de voz | Logic y Live: barrer | Parcial: clip entero · F:131 | PRO-13 |
| Dobles y ad-libs automáticos | Grabados: 7/8 y 8/8 | BandLab, Antares, iZotope | Parcial: pistas de plantilla · F:334 | PRO-14 |
| Vídeo para YouTube | 14 % vídeo corto (LANDR) | FL: ZGameEditor | **No** | PRO-29 |
| BeatStars con tag | Requisito de la tienda | A mano, tres exportaciones | **No** · `export-presets.ts:60` | PRO-20 |

---

## 6. Propuestas, por «lo echo de menos cada día»

Cada una: quién lo usa · cómo lo hace hoy · Orbit hoy · cómo debería ser para ganar · archivos · cuándo está hecho.
Valor 5 = se nota en cada sesión. Esfuerzo S, M o L.

Reglas comunes: todo por el bus de comandos y en **un paso de deshacer**. Un parámetro ausente deja el
proyecto viejo **igual que hoy**. Textos con `tr(es, en)`. Colores por tokens.

### PRO-01 · «Sonar entero»: que un paso no corte el sample
**fallo · valor 5 · M · no existe**
- **Quién:** todo el que programa batería por pasos. Cada beat.
- **Hoy en su DAW:** no hace nada; en FL suena entero de fábrica. En Live, Simpler en «1-Shot».
- **Orbit hoy:** §3.1.
- **Para ganar:**
  - Parámetro `oneShot` en `sampler` y `slicer`, apagado por defecto en el modelo.
  - Se enciende solo al cargar un golpe (`!isLoopEntry`, `browser/filters.ts:299`). Apagado en loops, en multisamples y con Loop puesto.
  - En la pestaña Sonido, conmutador «Sonar entero / Mientras dura la nota».
  - Proyecto antiguo: un aviso, una vez: «7 canales se cortan con la nota. ¿Que suenen enteros?».
  - Una orden nueva del motor, **«callar ya»**, con fundido de 5 ms. La usan Stop, el robo de voces y los cortes de PRO-02. El final de nota deja de servir para eso (§3.1).
- **Archivos:** `core/src/model/params.ts`, `engine/src/dsp/{voice-base,voices}.ts`, `engine/src/kernel-core.ts:2177, 2275-2282`, `ui/src/browser/sound-actions.ts`, `ui/src/shell/start-flow.ts`, `ui/src/editors/channel/SoundTab.tsx`.
- **Hecho cuando:** el 808 del kit con un paso a 140 BPM dura ≥ 1,4 s (hoy 0,145 s). Stop calla todo en menos de 60 ms, también la batería sintetizada. Golden igual en los fixtures de hoy y uno nuevo.

### PRO-02 · Cortes: el 808 a sí mismo, el hat cerrado al abierto
**función · valor 5 · M · parcial: el motor hace la mitad, la pantalla nada**
- **Quién:** cada beat con 808. Es la primera respuesta del [soporte de FL](https://support.image-line.com/knowledgebase/base.php?ans=57) y del [foro](https://forum.image-line.com/viewtopic.php?p=1394544) cuando los 808 se pisan.
- **Hoy en su DAW:** FL: pestaña Misc → «Cut itself», y grupos «Cut / Cut by» ([manual](https://www.image-line.com/fl-studio-learning/fl-studio-online-manual/html/chansettings_misc.htm)).
- **Orbit hoy:** §3.3. Solo el hat abierto de Orbit Drums tiene corte propio (`voices.ts:562`).
- **Para ganar:** sin configurar nada.
  - **Paso 1 (S):** declarar `voiceMode` en el sampler, el slicer y Orbit Sub. El kernel ya lo obedece. Se enciende solo al cargar un 808.
  - **Paso 2 (M):** `Channel.cutGroup`, de 1 a 8, para cortes entre canales. Hats abierto y cerrado del kit → grupo 1, solo.
  - Fundido de 5 ms al cortar, para que no haga clic con un grave de 33 Hz.
  - Las notas que empiezan a la vez no se cortan entre ellas (acordes). Hoy el modo Mono sí las corta.
  - Insignia pequeña en la fila del canal y submenú «Corte».
- **Trampa:** el modo Mono solo mira voces sin soltar (`kernel-core.ts:2141-2143`). Con PRO-01, un golpe que suena entero cuenta como soltado al acabar su paso. Hay que mirar también esos, o los 808 del rack seguirán amontonados.
- **Archivos:** `core/src/model/params.ts`, `core/src/model/types.ts:96`, `core/src/model/entity-schema.ts`, `engine/src/compile.ts`, `engine/src/kernel-core.ts:2132-2160`, `ui/src/editors/rack/ChannelRack.tsx`.
- **Hecho cuando:** en la prueba de §3.3 el Do baja a menos del 1 % en 20 ms (hoy sigue al 99,6 %). También con dos pasos del rack y PRO-01 puesto.

### PRO-03 · El slide suena también en un 808 sampleado
**fallo · valor 5 · S · no existe**
- **Quién:** 11 de 13 guías de trap.
- **Hoy en su DAW:** FL: la tecla S enciende el modo slide y dibujas la nota encima. **Su largo decide cuánto tarda** ([manual](https://www.image-line.com/fl-studio-learning/fl-studio-online-manual/html/pianoroll.htm)). Funciona con [cualquier sampler nativo](https://www.soundshaper.org/blog/808-slides-not-working-fl-studio).
- **Orbit hoy:** §3.2. En los sampleados no suena. En los sintetizados suena, pero tarda siempre lo mismo.
- **Para ganar:**
  - **Paso 1 (S):** `SamplerVoice.glideTo` mueve la altura con la misma curva que Orbit Sub. Parámetro `glide` de 0 a 0,5 s, por defecto 0,06 s: lo que el Piano Roll ya dibuja (`PianoRoll.tsx:622`).
  - `MultiSamplerVoice` pasa a sus capas **el salto en semitonos**, no la tecla: llevan `keytrack: 0` (`voices.ts:1211`).
  - **Paso 2 (S): «El largo manda».** La constante del glide sale de la nota slide: su duración entre 3, la regla con la que ya se dibuja (`note-tools.ts:166`, `slideRampBeats`). Encendido en canales nuevos, apagado en proyectos viejos. El `.mid` usa la misma cuenta.
- **Aviso:** un proyecto viejo con slides sobre un sample pasará a sonar como se ve. Es un cambio de sonido: `golden:update --accept` si algún fixture lo toca.
- **Archivos:** `engine/src/dsp/voices.ts`, `engine/src/kernel-core.ts:2095, 2148`, `core/src/model/params.ts`, `core/src/midi/encode.ts`, `ui/src/editors/pianoroll/note-tools.ts`, `docs/FEATURES.md:79`.
- **Hecho cuando:** 200 → 299,7 Hz en la prueba de §3.2, ±1 %, en vivo y en el export. Y una nota slide de 500 ms tarda el doble que una de 250.

### PRO-04 · Nota raíz: la nota escrita es la que suena
**fallo · valor 5 · S · no existe**
- **Quién:** 12 de 13 guías de trap y 5 de 5 de reggaetón afinan el bajo.
- **Hoy en su DAW:** FL: Tuner en el mixer, clic derecho en la tecla raíz y afinar los cents a mano ([guía](https://nameonthebeat.com/en/blogs/alles-over-beats/how-to-tune-an-808-in-fl-studio)).
- **Orbit hoy:** §3.4. Hay detector de altura (`engine/src/analysis/pitch-yin.ts:175`) y nadie lo llama aquí.
- **Para ganar:** cero pasos.
  - Parámetro `root` (0–127, por defecto 60). Afinación = `pitch + (tecla − root)`.
  - Al cargar, la raíz sale del manifest; si no, del nombre del archivo; si no, del detector entre 0,2 y 0,8 s.
  - Se elige la octava más cercana: Fa → 5 semitonos, no 7.
  - Con confianza baja no toca nada: enseña «Parece Fa# +12 cents · Afinar».
- **Archivos:** `core/src/model/params.ts`, `engine/src/dsp/voices.ts:659`, `ui/src/browser/sound-actions.ts:561-590`, `ui/src/editors/channel/SoundTab.tsx`.
- **Hecho cuando:** los cuatro 808 de §3.4 dan Do ±15 cents al escribir Do.

### PRO-05 · Redobles en un paso y en una nota
**función · valor 5 · M · no existe**
- **Quién:** 13 de 13 guías de trap. Tresillos 9/13 y tono dentro del redoble 7/13. Cada beat.
- **Hoy en su DAW:** FL: editor de gráficos → «Note repeat» en el paso ([manual](https://www.image-line.com/fl-studio-learning/fl-studio-online-manual/html/channelrack.htm)), o Ctrl+U en el Piano Roll.
- **Orbit hoy:** ir al Piano Roll, dibujar la nota y usar Chop. El editor del rack solo cambia la fuerza (F:49). La rejilla no baja de 1/8 de beat ni tiene 1/12 (`PianoRoll.tsx:97-107`).
- **Para ganar:** el redoble vive en el paso.
  - **Alt+rueda sobre un paso** encendido: 1 → 2 → 3 → 4 → 6 → 8. La celda se pinta con esas rayas.
  - **Alt+Shift+rueda:** rampa de fuerza. En el menú del paso: tono que sube o baja (±12) y seis redobles hechos.
  - Se oye al girar.
  - `Note.repeat = { n, ramp, pitch }`, opcional. Se expande al compilar y al exportar `.mid`: el motor no cambia.
  - El editor del rack gana pestañas: Fuerza, Repetir, Nota, Paneo.
  - Rejillas nuevas: 1/12, 1/16 y 1/24 de beat.
- **Archivos:** `core/src/model/types.ts:25-39`, `core/src/model/command-schema.ts`, `engine/src/compile.ts`, `core/src/midi/encode.ts`, `ui/src/editors/rack/{ChannelRack,VelocityGraph}.tsx`, `ui/src/editors/pianoroll/PianoRoll.tsx`.
- **Hecho cuando:** un redoble de tresillos con rampa sale en dos gestos, sin abrir el Piano Roll, y llega igual al `.mid`.

### PRO-06 · Escuchar samples a tempo, en tono, a compás y con flechas
**mejora · valor 5 · M · no existe**
- **Quién:** cada vez que se busca un sonido. Packs en 7/7 guías de boom bap y 7/13 de trap.
- **Hoy en su DAW:** FL: con «Sync», lo que sueltas suena como lo escuchaste ([manual](https://www.image-line.com/fl-studio-learning/fl-studio-online-manual/html/browser.htm)). Live entra en el compás siguiente y en bucle. Flechas para recorrer.
- **Orbit hoy:** crudo, una vez y al instante (`engine/src/kernel-core.ts:2403-2410, 4180-4200`). La fila solo atiende Intro y Espacio (`ui/src/browser/Browser.tsx:807-813`); no hay flechas.
- **Para ganar:** **lo que oyes es lo que cae.**
  - Pie del Navegador con «A tempo», «En tono» y «En bucle». Encendidos para loops; los golpes, siempre crudos.
  - Si el tema suena, el loop entra en el siguiente compás.
  - ↑ y ↓ recorren y suenan. Al soltar se aplican los mismos valores (usa «Cuadrar al proyecto», F:341).
  - Volumen igualado también en tus carpetas, no solo en el pack.
- **Archivos:** `engine/src/protocol.ts`, `engine/src/kernel-core.ts`, `engine/src/engine.ts:550`, `ui/src/browser/{Browser.tsx,sound-actions.ts,analysis-queue.ts}`.
- **Hecho cuando:** un loop de 90 BPM suena a 140 sobre el tema, entra en el «1» y, al soltarlo, no cambia nada.

### PRO-07 · Cambiar el sonido de un canal sin perder las notas
**función · valor 5 · S · no existe**
- **Quién:** cada beat. Se programa primero y se elige el kick después.
- **Hoy en su DAW:** FL: **Shift+↑/↓** recorre la carpeta y manda cada sonido al canal elegido, con el tema sonando. Intro lo reemplaza ([manual](https://www.image-line.com/fl-studio-learning/fl-studio-online-manual/html/browser.htm)). Alt+C clona el canal.
- **Orbit hoy:** soltar un sonido siempre crea un canal nuevo (`ChannelRack.tsx:771-798`). No hay «Cambiar sonido» ni «Duplicar canal». Hay que rehacer los pasos. El comando ya sirve: `patchChannel` acepta `sampleId` (`core/src/commands.ts:489`).
- **Para ganar:**
  - Soltar **sobre** la fila cambia el sonido; soltar **entre** filas crea un canal. La fila lo dice antes de soltar.
  - Shift+↑/↓ prueba el anterior y el siguiente de la misma carpeta sin parar el tema. También flechas ‹ › al pasar por la fila.
  - Conserva notas, volumen, paneo, pista, efectos y color. Cambia sample, raíz, corte y nombre (si no lo pusiste tú).
  - Una ráfaga de pruebas = un solo deshacer.
  - «Duplicar canal», con o sin notas.
- **Archivos:** `ui/src/editors/rack/ChannelRack.tsx`, `ui/src/browser/sound-actions.ts`, `ui/src/shell/shortcuts-catalog.ts`.
- **Hecho cuando:** probar 20 kicks sobre un patrón no toca ni una nota y se deshace de una vez.

### PRO-08 · «Otra vez»: repetir la última línea con una tecla
**función · valor 5 · S · parcial**
- **Quién:** quien se graba solo. En el foro de FL piden desde mayo de 2026 grabar encima en la misma pista, sin clips nuevos y oyendo lo de alrededor ([hilo](https://forum.image-line.com/viewtopic.php?p=2058791), con apoyos hasta noviembre). Los estudios trabajan así (§4.2).
- **Hoy en su DAW:** parar, mover el cursor, grabar. En Pro Tools, QuickPunch.
- **Orbit hoy:** seguir a la línea siguiente es perfecto (modo por defecto, F:326). Repetir la última pide abrir el menú, elegir «Nueva toma encima» y volver después. Y en ese modo **la toma nueva se para sola donde acabó la anterior** (`ui/src/state/record-plan.ts:308`; `ui/src/state/recorder.ts:939`; test `ui/test/record-plan.test.ts:164-171`). Tras un arranque en falso de 1 segundo, solo grabas 1 segundo.
- **Para ganar:** dos teclas, sin menús ni ratón.
  - **«Otra vez» (Alt+Shift+R):** corta, vuelve al mismo inicio con el pre-roll puesto y graba. La anterior queda debajo, callada. Sin final automático.
  - Parar y seguir a la línea siguiente se quedan en Alt+R, como hoy.
  - Con una toma en marcha, Alt+R **siempre** la para. Hoy, con el ratón encima del Piano Roll, humaniza las notas y la toma sigue (`PianoRoll.tsx:1846`, `ui/src/hooks/useShortcuts.ts:55-61`).
  - Durante la toma, dos botones grandes en la Playlist: «Otra vez» y «Parar».
  - Asignable a un pedal o pad MIDI (F:103 ya aprende MIDI).
- **Archivos:** `ui/src/state/record-plan.ts`, `ui/src/state/recorder.ts`, `ui/src/shell/shortcuts-catalog.ts:52`, `ui/src/editors/playlist/Playlist.tsx`.
- **Hecho cuando:** diez intentos de una línea son diez pulsaciones y diez tomas apiladas en el mismo compás.

### PRO-09 · «Agacharse con el kick» en un gesto
**función · valor 4 · S · parcial**
- **Quién:** 21 de 30 guías. Techno 5/5, trap 9/13, boom bap 4/7, reggaetón 3/5.
- **Hoy en su DAW:** [Kickstart 2](https://www.musictech.com/reviews/plug-ins/cableguys-kickstart-2-review/): un botón y una curva, con solo graves.
- **Orbit hoy:** añadir compresor, elegir la fuente y ajustar cuatro perillas (`ui/src/editors/mixer/Mixer.tsx:1095-1108`). «Voz por encima» ya demuestra el gesto, pero para la voz (F:168).
- **Para ganar:**
  - Menú del 808, del bajo o de la pista: «Agacharse con ▸ Kick».
  - Fase 1 (S): inserta el compresor listo. Ratio 6:1, ataque 1 ms, soltado 90–140 ms según tempo, umbral calculado para 6 dB.
  - Fase 2 (M): volumen dibujado y **disparado por las notas del kick**. No analiza audio: siempre exacto. Cuatro curvas (90, 160 y 280 ms y bombeo de 1/4) y «Solo graves» por debajo de 150 Hz.
- **Archivos:** `ui/src/editors/mixer/Mixer.tsx`, `ui/src/editors/channel/FxTab.tsx:357-370`, `ui/src/editors/rack/ChannelRack.tsx`; en la fase 2, `engine/src/dsp/` y `engine/src/compile.ts`.
- **Hecho cuando:** un clic baja el 808 6 dB ±1 en cada kick, y se oye a la primera.

### PRO-10 · Repetir nota manteniendo la tecla
**función · valor 4 · M · no existe**
- **Quién:** la seña de la MPC. FL lo añadió en [2024](https://www.image-line.com/fl-studio-news/fl-studio-2024-whats-new/).
- **Hoy en su DAW:** mantener Note Repeat + el pad; botones de 1/8 a 1/32T.
- **Orbit hoy:** se toca en vivo con MIDI y el teclado del PC (F:97-98), sin repetición. `ui/src/state/live-input.ts` no la contempla.
- **Para ganar:**
  - Botón «Repetir» en el transporte. Con la tecla mantenida, **↑ y ↓** cambian la división: 1/8, 1/8T, 1/16, 1/16T, 1/32 y 1/32T. En un controlador, seis pads.
  - Los números no sirven para eso: 2, 3, 5, 6 y 7 son teclas negras del piano del PC (`live-input.ts:131-134`).
  - La fuerza sigue la presión, la rueda de modulación o la altura del ratón.
  - Va clavado al tempo y se graba como `Note.repeat` (PRO-05), editable después.
- **Archivos:** `ui/src/state/live-input.ts`, `ui/src/shell/Transport.tsx`, `engine/src/kernel-core.ts`.
- **Hecho cuando:** un redoble tocado a 140 BPM cae a ±1 ms de la rejilla.

### PRO-11 · Throw de delay: el eco solo en una palabra
**función · valor 4 · M · no existe**
- **Quién:** 5 de 8 guías de voz y 4 de 5 de techno. En la mezcla de cada tema con voz.
- **Hoy en su DAW:** FL: clic derecho en el envío → clip de automatización, y se abre solo en esa palabra ([guía](https://nameonthebeat.com/en/blogs/alles-over-vocalmixing/how-to-add-delay-to-vocals-fl-studio)). Automatizar el envío, no la mezcla: así la cola no se corta ([guía, vende](https://shop.meshplugins.com/blogs/the-hidden-sauce/vocal-throw-delay)).
- **Orbit hoy:** **los envíos no se pueden automatizar.** No están en `ParamRef` (`core/src/model/types.ts:247-258`) ni en F:260.
- **Para ganar:** Orbit sabe **qué palabra** suena y cuándo (F:503).
  - Base: destino nuevo `{ kind: 'send', trackIndex, target }`.
  - En el Apuntador de letras, clic derecho en una palabra → «Eco en esta palabra» (1/4, 1/8 con puntillo, 1/2, o reverb).
  - Sin letra: seleccionar un trozo de la toma y lo mismo.
  - Crea la pista de delay si falta: 100 % mojado, realimentación 35 %, paso alto 400 Hz, paso bajo 5 kHz.
- **Archivos:** `core/src/model/types.ts`, `core/src/model/paramref.ts`, `engine/src/compile.ts`, `engine/src/kernel-core.ts`, `ui/src/editors/mixer/Mixer.tsx:1498`, `ui/src/editors/prompter/`.
- **Hecho cuando:** dos clics dejan el eco en la última palabra y el resto de la voz, seco.

### PRO-12 · Limpiar la voz: eses, respiraciones y ruido
**función · valor 4 · M · no existe**
- **Quién:** de-esser, ruido y respiraciones: 5 de 8 guías cada uno. En cada toma.
- **Hoy en su DAW:** de-esser en la cadena; cortar silencios a mano; BandLab lo hace con «Voice Cleaner».
- **Orbit hoy:** hay puerta, pero no de-esser ni limpieza (`ui/src/editors/mixer/effect-groups.ts:33-41`). La cadena vocal sube brillo y aire sin controlar las eses. El recorte de silencio solo actúa al final (F:327).
- **Para ganar:**
  - Efecto **De-esser** de dos perillas (Cuánto y Dónde, 5–9 kHz), dentro de la cadena vocal.
  - Menú de la toma → **«Limpiar»**: respiraciones a −12 dB (no a cero, que suena a robot), silencios fuera con fundidos de 15 ms y ruido de sala fuera. Con antes y después.
  - No destructivo. La respiración se decide con la probabilidad de voz del detector que ya existe.
- **Archivos:** `engine/src/dsp/` (nuevo), `core/src/model/params.ts`, `ui/src/editors/mixer/vocal-chain.ts`, `engine/src/analysis/pitch-yin.ts`, `ui/src/editors/audio/`.
- **Hecho cuando:** las eses bajan 4–8 dB sin tocar las vocales, medido, y la limpieza se deshace de una vez.

### PRO-13 · Comping por tramos: pasar el ratón por la toma buena
**mejora · valor 4 · M · parcial**
- **Quién:** 5 de 8 guías de voz. En FL hay al menos cinco hilos pidiéndolo ([uno](https://forum.image-line.com/viewtopic.php?t=262040), [otro](https://forum.image-line.com/viewtopic.php?t=323737)). Queja típica en [KVR](https://www.kvraudio.com/forum/viewtopic.php?p=8930400): «Each take is its own channel in the rack».
- **Hoy en su DAW:** Logic y Live: arrastras sobre la toma y ese tramo es el que suena.
- **Orbit hoy:** las tomas se apilan y el clic central elige el **clip entero** (`ui/src/state/take-stack.ts:109-128`, `Playlist.tsx:1817-1826`). Mezclar la frase 1 de una y la 2 de otra pide cortar a mano.
- **Para ganar:** FL no tiene comping dedicado ([LANDR](https://blog.landr.com/vocal-comping)). Aquí se le gana.
  - Arrastrar sobre un carril = suena ese tramo. Los demás callan ahí. Fundido cruzado de 10 ms.
  - Doble clic coge la frase entera, de silencio a silencio.
  - Alt+↑/↓ cambia de toma en ese tramo mientras suena.
  - Con letra transcrita, el corte cae entre palabras.
  - «Dejar una sola» junta el resultado y guarda las tomas.
- **Archivos:** `ui/src/state/take-stack.ts`, `ui/src/editors/playlist/Playlist.tsx`.
- **Hecho cuando:** montar 4 frases de 3 tomas son 4 gestos y no hay clics en las uniones.

### PRO-14 · Dobles, ad-libs y armonías automáticas, y alinear los grabados
**función · valor 4 · M · parcial**
- **Quién:** ad-libs 8/8, dobles 7/8, alinear 3/8. En cada estribillo.
- **Hoy en su DAW:** se graban a mano. Automático: [Antares](https://www.antarestech.com/blog/doubled-vocals-plugin-blog), [iZotope](https://www.izotope.com/products/vocal-doubler), Harmony Mix de BandLab.
- **Orbit hoy:** hay pistas «Dobles» y «Ad-libs» en la plantilla (`core/src/model/templates.ts:120-121`). Nada las llena. El motor que afina a la escala ya existe (`engine/src/render/vocal-notes.ts:615`).
- **Para ganar:** menú de la toma, con tres salidas a su pista:
  - **Dobles:** dos copias a izquierda y derecha (±70 %), ±8 cents, 18 y 26 ms con deriva suave, paso alto 180 Hz, −9 dB.
  - **Armonía:** tercera o quinta **dentro de la escala del tema**, no a intervalo fijo.
  - **Alinear con la principal:** para dobles que sí grabaste; mueve sílabas hasta 80 ms.
- **Honesto:** las guías recomiendan grabarlos de verdad. Lo automático es para maquetas y para engordar.
- **Archivos:** `engine/src/render/`, `ui/src/editors/audio/`, `core/src/model/templates.ts`.
- **Hecho cuando:** los dobles suman en mono sin filtro de peine audible (medido).

### PRO-15 · Efecto de tiempo: half-time, stutter, tape stop y reverse
**función · valor 4 · L · no existe**
- **Quién:** stutter 3/13, half-time 0/13. Aun así es la seña de Gross Beat en FL y tiene guías propias ([1](https://www.audeobox.com/learn/fl-studio/how-to-use-gross-beat-in-fl-studio/), [2, vende](https://producergrind.com/blogs/blog/why-cableguys-halftime-vst-is-the-1-producer-plugin)).
- **Hoy en su DAW:** [Gross Beat](https://www.image-line.com/fl-studio-learning/fl-studio-online-manual/html/plugins/Gross%20Beat.htm): 36 patrones de tiempo y 36 de volumen, memoria de dos compases, cambio por automatización.
- **Orbit hoy:** no hay ningún efecto de tiempo (`effect-groups.ts:33-41`).
- **Para ganar:** Gross Beat es potente y confuso. Aquí, pads.
  - 12 pads con nombre: Mitad de tiempo, Mitad larga, Repetir 1/8, 1/16, 1/16T y 1/32, Freno, Arranque, Al revés, Puerta 1/8 y 1/16, Bombeo.
  - Mantener = mientras pulsas. Tocar = fijo. Siempre a compás.
  - Pintar los pads en la línea de tiempo crea la automatización.
  - Editor de curva detrás de «Más».
  - Memoria fija de dos compases (3 MB por instancia a 60 BPM). Nada se reserva en `process()`.
- **Archivos:** `engine/src/dsp/` (nuevo), `core/src/model/{types,params}.ts`, `ui/src/editors/mixer/effect-groups.ts`.
- **Hecho cuando:** «Mitad de tiempo» baja una octava exacta, entra y sale sin clics y se exporta igual que suena.

### PRO-16 · Herramientas del Piano Roll que faltan
**mejora · valor 4 · S · parcial**
- **Quién:** quien viene de FL las tiene en los dedos ([menú](https://www.image-line.com/fl-studio-learning/fl-studio-online-manual/html/pianoroll_menu.htm), [atajos](https://www.image-line.com/fl-studio-learning/fl-studio-online-manual/html/basics_shortcuts.htm)).
- **Orbit hoy:** arpegiar (Alt+A), strum (Alt+S), trocear (Alt+U), humanizar (Alt+R), riff (Alt+G) y acorde (Alt+C) ya tienen su tecla (`PianoRoll.tsx:1836-1857`). Pero:
  - Strum es fijo y solo hacia arriba (`PianoRoll.tsx:1703`), aunque la función acepta otra dirección (`core/src/note-tools.ts:308`).
  - No hay legato, pegar ni flam. El slide solo va con botón.
  - La lista de F1 no dice Alt+S, Alt+U ni el Alt+R del Piano Roll (`shortcuts-catalog.ts:88-103`).
- **Para ganar:** las mismas teclas que en FL, y todas con vista previa al mover.
  - **Ctrl+L** legato: alarga cada nota hasta la siguiente. El más usado con 808.
  - **Ctrl+G** pegar notas. **Alt+F** flam (10–30 ms, −40 % de fuerza).
  - **Alt+S** y **Alt+U** abren un panel pequeño: strum arriba o abajo, milisegundos y tensión; trocear con rampa de fuerza.
  - **S:** con notas elegidas pone o quita el slide; sin selección, enciende el modo slide, como en FL. Misma regla que P, B y C: solo con el ratón encima.
  - **Alt+V** muestra u oculta los otros canales.
  - **Ctrl+T** apaga y enciende el piano del PC, como en FL. Hoy está siempre puesto y se queda con las letras. Por eso grabar es Alt+R y no R (`docs/PLAN.md:332-334`).
- **Archivos:** `core/src/note-tools.ts`, `ui/src/editors/pianoroll/{PianoRoll.tsx,tools.ts}`, `ui/src/state/live-input.ts:592`, `ui/src/shell/shortcuts-catalog.ts`.
- **Hecho cuando:** cada una tiene test puro en `core` y sale en la lista de atajos.

### PRO-17 · Acordes: más tipos, en la tonalidad y con nombre a la vista
**mejora · valor 4 · M · parcial**
- **Quién:** 5 de 5 guías de reggaetón parten de una progresión. FL 2026.1, FL 26.2 y Logic 12 han puesto esto en primera fila.
- **Hoy en su DAW:** FL: Alt+P da progresiones con conducción de voces; un panel dice el acorde que tocas.
- **Orbit hoy:** 8 tipos (`PianoRoll.tsx:115-125`). Faltan dim, aug, sus2, 6, 9, m9 y add9. Sin inversiones. El detector solo se usa en Afinar al tema (`engine/src/analysis/harmony.ts:410`).
- **Para ganar:** no hay que saber armonía.
  - Fila de 7 botones con los acordes **del tono del tema** (en La menor: Lam, Sidim, Do, Rem, Mim, Fa, Sol). Clic = oír; arrastrar = poner.
  - «Que enlacen»: elige la inversión más cercana al acorde anterior.
  - Progresiones por género sacadas del Compositor, para oír antes de poner.
  - Nombre del acorde sobre la regla, siempre visible.
- **Archivos:** `ui/src/editors/pianoroll/PianoRoll.tsx`, `core/src/note-tools.ts:592`, `engine/src/analysis/harmony.ts`, `sound-library/src/composer/harmony.ts`.
- **Hecho cuando:** cuatro acordes que enlazan salen en cuatro clics y todas las notas están en la escala.

### PRO-18 · Chops: pads, volcado al patrón y ajustes por trozo
**mejora · valor 4 · M · parcial**
- **Quién:** 7 de 7 guías de boom bap trocean; 4 de 7 con pads.
- **Hoy en su DAW:** MPC y Koala: cortar, tocar los pads y grabar. El Slicer de FL [vuelca los trozos al Piano Roll](https://www.image-line.com/fl-studio-learning/fl-studio-online-manual/html/plugins/Fruity%20Slicer.htm) él solo al cargar.
- **Orbit hoy:** corta muy bien (F:192, `SoundTab.tsx:244-325`). Luego hay que saber que el trozo 1 es Do3 y dibujar a mano. El tono y el reverse son de todo el canal (`params.ts:115-121`). El trozo también se corta con la nota (`voices.ts:1112-1115`).
- **Para ganar:**
  - Pads 4×4 en la pestaña Sonido, con la onda de cada trozo. Se tocan con ratón, teclado o MIDI.
  - **«Al patrón»:** una nota por trozo en su sitio original. El groove del disco queda intacto y ya se puede mover.
  - Por trozo: tono, reverse y volumen.
  - Cada trozo suena entero hasta el siguiente (PRO-01 y PRO-02).
  - «Mezclar trozos» con dado y semilla.
- **Archivos:** `ui/src/editors/channel/SoundTab.tsx`, `core/src/model/types.ts:126`, `engine/src/dsp/voices.ts:1063-1115`.
- **Hecho cuando:** de soltar el sample a tocar los pads hay dos clics.

### PRO-19 · Recuperar lo que acabo de tocar
**función · valor 4 · M · no existe**
- **Quién:** ya es normal en Live, Logic, MPC y FL (2026 añadió el [Audio Logger](https://www.knowsaudio.com/fl-studio-2026-beta-2-introduces-always-on-audio-logger/)). Ocho productores de techno resumen su método como «Record everything all the time» ([MusicRadar](https://www.musicradar.com/music-tech/record-everything-all-the-time-and-keep-it-all-8-pro-techno-producers-explain-how-they-create-their-tracks)).
- **Hoy en su DAW:** un botón después de tocar. En FL la memoria se pierde al cerrar.
- **Orbit hoy:** hay que armar antes (F:98). Lo tocado sin armar se pierde.
- **Para ganar:**
  - **«Guardar lo que toqué»:** últimos 5 minutos de notas. Encuentra la frase por los silencios, la cuadra y la pone en el patrón activo.
  - Vista previa: «8 compases · 34 notas», para recortar antes de poner.
  - **«Guardar lo que sonó»:** último minuto del máster como clip. En 16 bits son 11,5 MB.
- **Archivos:** `ui/src/state/live-input.ts`, `ui/src/state/recorder.ts`, `ui/src/shell/Transport.tsx`.
- **Hecho cuando:** tocar sin armar y recuperar da las mismas notas que grabar armado.

### PRO-20 · Entregar el beat: BeatStars y Airbit en un clic
**función · valor 4 · M · no existe**
- **Quién:** quien vende beats. BeatStars ha pagado [325 millones de dólares](https://www.musicbusinessworldwide.com/beat-marketplace-beatstars-has-paid-out-325m-to-creators-to-date/) (junio de 2024). Un canal activo sube unos tres por semana ([blog, vende](https://slooply.com/blog/how-to-grow-a-type-beat-youtube-channel-fast-in-2025-step-by-step-guide/)).
- **Hoy en su DAW:** tres exportaciones a mano: WAV sin tag, MP3 con tag y stems en ZIP ([requisitos](https://www.beatstars.com/blog/posts/what-you-need-to-know-about-track-creation)).
- **Orbit hoy:** tres tarjetas de export, ninguna para vender (`ui/src/export/export-presets.ts:60`). El MP3 sale a 192 kbps (`mp3.ts:35`). Sin tag de voz, ID3 ni ZIP.
- **Para ganar:** cuarta tarjeta, **«Para vender»**. De una vez:
  - WAV de 24 bits sin tag. MP3 a 320 con tag y otro sin tag. Stems en ZIP.
  - Nombre solo: `Medianoche - 142 BPM - Fa menor.wav`.
  - ID3 con título, artista, BPM, tono y portada.
  - Tag: se graba una vez en Orbit. Suena al entrar y cada 16 compases; el beat baja 3 dB debajo.
  - Botón «Copiar título»: `[FREE] … Type Beat 2026 - "Medianoche"`.
- **Archivos:** `ui/src/export/{export-presets,run-export,mp3}.ts`, `ui/src/export/ExportPanel.tsx`, `apps/desktop` para el ZIP.
- **Hecho cuando:** los archivos cumplen los límites de BeatStars sin tocar nada fuera.

### PRO-21 · Pista de referencia con el volumen igualado
**función · valor 4 · M · no existe**
- **Quién:** 14 de 31 guías (trap 6/13, techno 3/5, reggaetón 2/5, voz 3/8). Al mezclar cada tema.
- **Hoy en su DAW:** pista muteada, bajar el volumen a ojo y saltarse el máster ([Avid](https://www.avid.com/resource-center/how-to-get-the-most-value-from-your-reference-tracks), [MusicRadar](https://musicradar.com/how-to/how-to-ab-against-commercial-reference-tracks-in-your-daw)). O un plugin de pago.
- **Orbit hoy:** no. La «Referencia» del Compositor analiza una pista para hacer otra (F:489).
- **Para ganar:**
  - Soltar hasta cuatro canciones en el Máster. Orbit iguala por LUFS (ya mide, F:163).
  - Un botón **A/B** y una tecla: cambia al instante, en el mismo compás.
  - No pasa por la cadena del máster. **Nunca sale en el export ni viaja en la colaboración.**
  - Su espectro medio, detrás del tuyo en el analizador.
  - Una frase útil: «Tu grave está 3 dB por encima de la referencia».
- **Archivos:** `engine/src/kernel-core.ts`, `ui/src/editors/mixer/Mixer.tsx`, `ui/src/export/` (guarda para que no salga).
- **Hecho cuando:** A y B quedan a ±0,3 LU y un test demuestra que el export no la incluye.

### PRO-22 · «Suena parecido»: encontrar sonidos por el oído
**tecnología · valor 4 · L · no existe**
- **Quién:** Live 12 y FL ya lo traen; FL 26.2 añadió un mapa de sonidos. Sin cifra de uso.
- **Hoy en su DAW:** Live: Ctrl+Shift+F, y cambiar el kit entero con candado por pieza.
- **Orbit hoy:** no. Pero ya decodifica y analiza tus carpetas en segundo plano (`ui/src/browser/analysis-queue.ts:55-75`).
- **Para ganar:** sin modelo ni descarga.
  - 32 números por sonido: timbre (MFCC), ataque, caída, brillo, ruido, altura y duración. Se calculan en la misma pasada.
  - 50.000 sonidos × 32 números es una comparación de pocos milisegundos.
  - Menú de cualquier sonido o canal: «Suena parecido». Con Shift+↑/↓ se prueban sobre el patrón (PRO-07).
  - «Otro kit parecido», con candado por pieza.
- **Archivos:** `sound-library/src/analyze.ts:150`, `ui/src/browser/{analysis-queue,library-prefs}.ts`, `ui/src/browser/Browser.tsx`.
- **Hecho cuando:** pidiendo parecidos a un kick, 9 de los 10 primeros son kicks.

### PRO-23 · Swing por canal, en porcentaje de MPC
**mejora · valor 3 · S · parcial**
- **Quién:** 18 de 30 guías; boom bap 7/7, con 54–62 %. En reggaetón, dos dicen 8–20 % y otras dos «sin swing».
- **Hoy en su DAW:** FL: «Swing Mix» por canal. MPC: 50–75 %.
- **Orbit hoy:** uno para todo el tema (`core/src/model/types.ts:715`, `engine/src/compile.ts:61-67`). La escala 0–100 % no coincide con la de nadie: 58 % de MPC es 32 % en Orbit.
- **Para ganar:**
  - Perilla del transporte con las dos lecturas: «58 % MPC». Botones 54, 58, 62 y 66.
  - Por canal: «Seguir el tema», «Recto» o su valor. Hats con swing y kick recto, que es lo normal.
- **Archivos:** `core/src/model/types.ts`, `engine/src/compile.ts`, `ui/src/shell/Transport.tsx:282-296`, `ui/src/editors/rack/ChannelRack.tsx`.
- **Hecho cuando:** 58 % pone el segundo 1/16 al 58 % del par, medido.

### PRO-24 · Dado con candado: otra idea sin perder la buena
**mejora · valor 3 · M · parcial**
- **Quién:** Loop Starter en FL 2025 y SongStarter en BandLab. 16 % usa IA para patrones (LANDR).
- **Orbit hoy:** el Compositor es mejor que ambos (F:485-493) y rehace una parte. Pero vive en otra ventana y no tiene candados. El randomizar del rack usa pesos fijos sin densidad ni escala (`step-tools.ts:34-49`).
- **Para ganar:**
  - En «Nuevo beat»: el dado llena el kit con 8 compases del género, **dentro del rack**.
  - Candado en cada fila: lo cerrado no cambia. Tirar otra vez cambia lo demás.
  - Randomizar un canal con dos perillas: Densidad y Variación. Siempre en la escala.
  - Volver a la tirada anterior con ←.
- **Archivos:** `sound-library/src/composer/plan-commands.ts`, `ui/src/shell/start-flow.ts:177`, `ui/src/editors/rack/{ChannelRack.tsx,step-tools.ts}`.
- **Hecho cuando:** con el kick cerrado, diez tiradas no tocan ni una nota suya.

### PRO-25 · «Remix»: soltar una canción y empezar
**función · valor 3 · M · parcial**
- **Quién:** la separación de stems es el uso de IA más repetido (74 % y 71 %). FL 2026.1 lo juntó en «Remix a Song».
- **Orbit hoy:** están todas las piezas, sueltas: stems (F:506), tempo y tono (F:286), cuadrar (F:341).
- **Para ganar:** al soltar una canción entera, una hoja con tres opciones: «Solo ponerla», «Usar su tempo y tono» y «**Remix**: separar y repartir».
  - Remix: stems en pistas con nombre y color, el tema al tempo y tono de la canción, y secciones marcadas.
  - Se puede seguir trabajando mientras separa. Un solo deshacer.
- **Archivos:** `ui/src/browser/sound-actions.ts`, `ui/src/editors/stems/`, `ui/src/editors/playlist/Playlist.tsx`.
- **Hecho cuando:** de soltar a tener la voz sola sobre tu batería hay dos clics.

### PRO-26 · Tono, volumen y reverse del clip sin abrir otra ventana
**mejora · valor 3 · M · parcial**
- **Quién:** reverse en 5 de 13 guías de trap; bajar el tono en 5 de 7 de boom bap. En FL 2025, Alt+doble clic sobre el clip.
- **Orbit hoy:** hay que abrir el Editor de audio (`AudioEditor.tsx:655-714`). Invertir crea un archivo nuevo (`:67-101`). No va en grupo.
- **Para ganar:** globo pequeño junto al clip con Tono, Volumen, Estirar e Invertir.
  - Con varios clips elegidos, cambia todos.
  - `audioReverse` como propiedad: se lee al revés, no se copia el audio.
- **Archivos:** `core/src/model/types.ts:314-318`, `engine/src/kernel-core.ts`, `ui/src/editors/playlist/Playlist.tsx`.
- **Hecho cuando:** invertir 10 clips es un gesto, un deshacer y ningún archivo nuevo.

### PRO-27 · Arrastrar de Orbit a FL
**función · valor 3 · M · no existe**
- **Quién:** quien termina en otro programa. Es justo el flujo de la casa (F:386, F:421). Sin cifra externa.
- **Orbit hoy:** todo pasa por el panel de Exportar. En el código no hay ningún arrastre hacia fuera (`startDrag`: 0 resultados en `apps/desktop/src` y `packages/ui/src`).
- **Para ganar:** agarrar un patrón y soltarlo en FL como `.mid`; un clip o una pista, como `.wav`.
  - El archivo se prepara al pasar el ratón por el asa, para que soltar sea inmediato.
  - El slide del 808 va como pitch bend, igual que en el export.
- **Archivos:** `apps/desktop/src/main`, `apps/desktop/src/preload`, `ui/src/editors/playlist/Playlist.tsx`.
- **Hecho cuando:** se suelta en el Explorador y en FL. Hace falta una prueba a mano.

### PRO-28 · De voz a notas: tararear la melodía
**función · valor 3 · S · no existe**
- **Quién:** Live lo trae de serie y hay muchas herramientas ([repaso](https://integraudio.com/audio-to-midi-plugins/)). Sin cifra de uso.
- **Orbit hoy:** ya saca las notas de la voz para afinarla (`segmentNotes`, `engine/src/render/vocal-notes.ts:172`). No las ofrece como notas.
- **Para ganar:** en Afinar al tema, botón **«Pasar a notas»**: crea la melodía en el canal que elijas, en la escala y cuadrada. Suena con tu instrumento al momento.
- **Archivos:** `ui/src/editors/audio/TunePanel.tsx`, `ui/src/editors/audio/tune-run.ts`.
- **Hecho cuando:** una escala tarareada da las notas correctas en 9 de 10.

### PRO-29 · Vídeo para YouTube y vertical
**función · valor 3 · L · no existe**
- **Quién:** quien publica type beats. FL lo hace con [ZGameEditor](https://www.image-line.com/fl-studio-learning/fl-studio-online-manual/html/plugins/ZGameEditor%20Visualizer.htm): plantillas y tamaños de YouTube, Instagram y TikTok.
- **Orbit hoy:** no hay código de vídeo.
- **Para ganar:** tres plantillas bonitas y nada que configurar.
  - Portada con la onda viva y el título. 1920×1080 y 1080×1920, a 30 fps.
  - Con letra transcrita: vídeo con la letra palabra a palabra. FL no lo hace solo.
- **Riesgo:** falta comprobar el codificador H.264 de Electron en Windows. Un ffmpeg propio pesa mucho.
- **Archivos:** `ui/src/export/` (nuevo), `apps/desktop`.
- **Hecho cuando:** YouTube acepta el archivo y el audio va sincronizado a ±1 fotograma.

### PRO-30 · Rumble de techno en un clic
**función · valor 3 · S · no existe**
- **Quién:** 3 de 5 guías de techno.
- **Hoy en su DAW:** a mano: reverb al 100 % de 1,5–3 s, paso bajo a 130–250 Hz, distorsión y sidechain de 4:1 a 8:1 con soltado de 100–200 ms ([receta de Myloops](https://www.myloops.net/creating-techno-kick-rumbles)).
- **Orbit hoy:** están los efectos; hay que montarlos.
- **Para ganar:** menú del kick → «Crear rumble». Envío a una pista nueva con la cadena, afinada al tono del kick y agachada con él (PRO-09). Dos perillas a la vista: Largo y Sucio.
- **Archivos:** `ui/src/editors/mixer/` (módulo hermano de `vocal-chain.ts`), `ui/src/editors/rack/ChannelRack.tsx`.
- **Hecho cuando:** el máster sigue mono por debajo de 110 Hz y no pasa de −1 dBTP con el kick de fábrica.

### PRO-31 · Atajos a tu gusto
**mejora · valor 3 · M · no existe**
- **Quién:** FL lo añadió en la 26.2 (diciembre de 2026). Sin cifra de uso.
- **Orbit hoy:** `shortcuts-catalog.ts` es una lista para leer; las teclas están cableadas en cada editor.
- **Para ganar:** un solo registro de acciones. La lista de atajos se edita: clic, pulsar la tecla, aviso si choca. Juegos «Orbit» y «Como en FL».
- **Archivos:** `ui/src/shell/shortcuts-catalog.ts` y los `keydown` de cada editor.
- **Hecho cuando:** cambiar una tecla no obliga a reiniciar y el juego «Como en FL» pasa su test.

### PRO-32 · Macros de proyecto
**mejora · valor 3 · M · parcial**
- **Quién:** racks de Live y Q-Links de MPC. Sin cifra.
- **Orbit hoy:** hay macros dentro de Nova (2) y Prisma (8), por preset (`NovaPanel.tsx:104-132`, `PrismaPanel.tsx:13`).
- **Para ganar:** ocho macros del tema en una tira. Clic derecho en cualquier perilla → «Añadir a macro 1», con su recorrido. Se automatizan y se aprenden por MIDI.
- **Archivos:** `core/src/model/types.ts`, `engine/src/compile.ts`, `ui/src/widgets/`.
- **Hecho cuando:** una macro mueve filtro y reverb a la vez, en vivo y en el export.

### PRO-33 · Probabilidad por nota y ritmos euclídeos
**función · valor 2 · M · no existe**
- **Quién:** 1 de 5 y 0 de 5 guías de techno. Uso bajo, medido. La que lo usa pone los golpes fantasma al 40–70 % y la fuerza a ±15–20 ([Myloops](https://www.myloops.net/how-to-build-a-techno-groove-that-does-not-sound-repetitive)).
- **Orbit hoy:** no.
- **Para ganar:** «Probabilidad» como pestaña del editor de pasos (PRO-05), con semilla: el export suena igual que la escucha. Euclídeo dentro de «Llenar…»: golpes, pasos y giro.
- **Archivos:** `core/src/model/types.ts`, `engine/src/compile.ts`, `ui/src/editors/rack/`.
- **Hecho cuando:** dos exports del mismo tema son idénticos bit a bit.

### PRO-34 · Color según lo que es
**mejora · valor 2 · S · parcial**
- **Quién:** FL 2026.1 ordena los canales por tipo. Sin cifra.
- **Orbit hoy:** el color sale del orden de creación (`core/src/model/defaults.ts:72`). Un kick puede ser azul hoy y rojo mañana.
- **Para ganar:** color por familia (kick, caja, hats, 808, melodía, voz, FX), con los tokens del tema. Si lo cambias tú, se respeta. «Ordenar por tipo» en el menú del rack.
- **Archivos:** `core/src/model/defaults.ts`, `ui/src/editors/rack/`.
- **Hecho cuando:** el mismo kit sale siempre con los mismos colores.

---

## 7. Ya está: no construirlo otra vez

Comprobado en docs y, donde se indica, en código.

| Función | Dónde |
|---|---|
| Ghost notes, escala resaltada, bloqueo a escala | F:82-84 |
| Arpegiador completo, riff, humanizar, chop | F:90-96 |
| Sello de acordes y aplicar acorde | F:92-93 |
| Fuerza por paso, llenar cada 2 o 4, carpetas | F:49, F:57, F:63 |
| Separar stems, batería partida en tres | F:506 |
| Tempo y tonalidad, filtro «Cuadra con el proyecto» | F:286, F:293 |
| Autotune en vivo, impreso y con toma cruda | F:248, F:353-360, F:399-401 |
| Afinar al tema, editor de notas de voz | F:336-340 |
| Cadena vocal por estilo, «Voz por encima» | F:167-168 |
| Consolidar y congelar | F:128, `state/bounce.ts:91-146` |
| Plantillas de proyecto | F:579 |
| Escenas en directo con pads | F:129 |
| Compositor con seis géneros y otra melodía | F:485-493 |
| Medidor LUFS y export por destino | F:163, F:428-429 |

Dos correcciones de documentación: `FEATURES.md:79` promete el slide «como FL», y ni suena en samples ni obedece al largo de la nota;
**congelar pista existe y no aparece en FEATURES**.

---

## 8. Paquetes y orden para la v4.0

| Orden | Paquete | Incluye | Por qué juntos |
|---|---|---|---|
| 1 | **Suena como lo escribes** | PRO-01, 02, 03, 04 | Tocan la misma voz del sampler. Una sola pasada de golden y de escucha |
| 2 | **Manos rápidas** | PRO-05, 06, 07, 16, 23 | Navegador, rack y Piano Roll. Lo que se nota en la primera hora |
| 3 | **Cabina** | PRO-08, 11, 12, 13, 14 | El camino completo de una voz |
| 4 | **Movimiento** | PRO-09, 10, 15, 30 | Efectos y ritmo en vivo |
| 5 | **Ideas** | PRO-17, 18, 19, 22, 24, 25, 28 | Empezar y no perder nada |
| 6 | **Entregar** | PRO-20, 21, 27, 29 | Terminar, comparar y publicar |
| 7 | **Casa** | PRO-26, 31, 32, 33, 34 | Orden y gusto |

**Dependencias:**
- PRO-02 sale con PRO-01, nunca después. Comparten la orden «callar ya».
- PRO-10 guarda en el modelo de PRO-05.
- PRO-18 necesita PRO-01 y PRO-02.
- PRO-11 empieza por hacer automatizables los envíos.
- PRO-30 usa PRO-09.

**Si solo cabe una parte:** paquetes 1 y 2, más PRO-08, PRO-09 y PRO-13.

**Escucha obligatoria.** El paquete 1 cambia cómo suena cada beat nuevo. Hay que renderizar los kits antes y
después y juzgarlos con el oído (`npm run listen:kit`) antes de aceptar el golden.

---

## 9. Lo que no recomiendo

- **Generar canciones enteras con IA.** Más del 80 % de los productores de Tracklib 2025 está en contra.
- **Vender el half-time como la gran novedad.** 0 de 13 guías lo citan. Va, pero detrás de los redobles.
- **Euclídeo y probabilidad en primera fila.** Uso medido muy bajo.
- **Subir directo a BeatStars.** No comprobé que tenga API pública. Mejor archivos perfectos.
- **Copiar Gross Beat tal cual.** Potente, pero nadie recuerda qué hace el patrón 23. Pads con nombre.

---

## 10. No comprobado

- **Reddit** (r/FL_Studio, r/makinghiphop): inaccesible desde aquí.
- **Vídeos de productores:** no vistos. Solo textos y entrevistas escritas.
- **Frecuencia real de uso por función:** no hay datos públicos. El recuento de guías es un sustituto, ±1 por fila.
- **Con el oído y con la app abierta:** nada. Las medidas de §3 son renders del kernel; lo demás, lectura de código.
- **El golden** con PRO-01 a PRO-04: no se corrió. No sé si algún fixture lleva slides sobre un sampler.
- **La parada temprana de «Nueva toma encima»** (PRO-08): leída en el código y en su test, no grabada. Igual con Alt+R sobre el Piano Roll.
- **Cifras tomadas de resúmenes de búsqueda:** pagos de BeatStars, su FAQ y parte de Tracklib 2025.
- **H.264 en Electron para Windows** (PRO-29), **arrastre nativo a FL** (PRO-27) y **API de BeatStars**.
- **Fecha y alcance de FL 2026.1 y 26.2:** según los anuncios del foro oficial; no probé los programas.
- Sin leer: `docs/THEMING.md` y la ventana «Escenas en directo».

---

## 11. Fuentes

**Manuales y notas de versión**
- FL Studio: [sampler](https://www.image-line.com/fl-studio-learning/fl-studio-online-manual/html/chansettings_sampler.htm) · [Misc: Cut, Mono, Porta, Swing](https://www.image-line.com/fl-studio-learning/fl-studio-online-manual/html/chansettings_misc.htm) · [Channel Rack](https://www.image-line.com/fl-studio-learning/fl-studio-online-manual/html/channelrack.htm) · [Piano Roll](https://www.image-line.com/fl-studio-learning/fl-studio-online-manual/html/pianoroll.htm) · [atajos](https://www.image-line.com/fl-studio-learning/fl-studio-online-manual/html/basics_shortcuts.htm) · [menú del Piano Roll](https://www.image-line.com/fl-studio-learning/fl-studio-online-manual/html/pianoroll_menu.htm) · [Navegador](https://www.image-line.com/fl-studio-learning/fl-studio-online-manual/html/browser.htm) · [Gross Beat](https://www.image-line.com/fl-studio-learning/fl-studio-online-manual/html/plugins/Gross%20Beat.htm) · [ZGameEditor](https://www.image-line.com/fl-studio-learning/fl-studio-online-manual/html/plugins/ZGameEditor%20Visualizer.htm)
- FL: [2024](https://www.image-line.com/fl-studio-news/fl-studio-2024-whats-new/) · [2025](https://www.image-line.com/fl-studio-learning/fl-studio-online-manual/html/basics_new_25.htm) · [2026.1](https://forum.image-line.com/viewtopic.php?p=2065297) y [detalle](https://forum.image-line.com/viewtopic.php?t=342829) · [26.2](https://forum.image-line.com/viewtopic.php?t=343791) · [análisis de Dubspot](https://blog.dubspot.com/fl-studio-2026-whats-new) · [Audio Logger](https://www.knowsaudio.com/fl-studio-2026-beta-2-introduces-always-on-audio-logger/)
- Ableton: [navegador](https://www.ableton.com/en/manual/working-with-the-browser/) · [comping](https://www.ableton.com/en/manual/comping/) · [parecidos](https://help.ableton.com/hc/en-us/articles/11386675465628-Sound-Similarity-Search-FAQ) · [herramientas MIDI](https://www.ableton.com/en/manual/midi-tools/) · [Capture MIDI](https://www.ableton.com/en/manual/recording-new-clips/) · [12.3](https://www.ableton.com/en/blog/live-12-3-is-here/) · [12.4](https://help.ableton.com/hc/en-us/articles/26963870210076-What-s-new-in-Live-12-4) · [Simpler 1-Shot](https://loopmasters.com/articles/4565-Working-with-Samples-in-Ableton-Live-s-Simpler)
- Logic: [Flashback Capture](https://www.soundonsound.com/techniques/logic-pro-flashback-capture) · [Logic 12](https://www.synthtopia.com/content/2026/01/30/apple-logic-pro-12-mainstage-4-now-available-heres-whats-new/) · [Quick Swipe](https://logicstudiotraining.com/comp-vocals-logic-pro/)
- MPC [3.6](https://cdn.inmusicbrands.com/Software/36/MPC%203.6%20Firmware%20Update.pdf), [3.10](https://cdn.inmusicbrands.com/Software/M310PCFIN26OCT/MPC%203.10%20Release%20Notes.pdf) y [MPC Sample 1.4](https://sonicstate.com/news/2026/11/25/akai-professional-updates-mpc-sample/) · [Koala](https://synthanatomy.com/2026/10/koala-sampler-and-koala-fx-are-now-available-as-vst-plugins.html) · [Serato Studio](https://serato.com/studio) · [BandLab](https://blog.bandlab.com/bandlab-membership/)

**Foros y soporte**
- [Quick Punch en FL](https://forum.image-line.com/viewtopic.php?p=2058791) · [cada toma crea pista](https://forum.image-line.com/viewtopic.php?p=2085471) · [KVR: tomas en FL](https://www.kvraudio.com/forum/viewtopic.php?p=8930400) · [estudio de rap](https://paradiserecording.com/guides/best-recording-studio-for-rap-vocals-los-angeles)
- Comping en FL: [1](https://forum.image-line.com/viewtopic.php?t=262040) · [2](https://forum.image-line.com/viewtopic.php?t=202686) · [3](https://forum.image-line.com/viewtopic.php?t=252356) · [4](https://forum.image-line.com/viewtopic.php?t=323737) · [5](https://forum.image-line.com/viewtopic.php?t=323379) · [LANDR](https://blog.landr.com/vocal-comping)
- 808 que se pisan: [foro](https://forum.image-line.com/viewtopic.php?p=1394544) · [soporte](https://support.image-line.com/knowledgebase/base.php?ans=57) · [slides en sampler](https://www.soundshaper.org/blog/808-slides-not-working-fl-studio) · [preescucha a tempo](https://forum.image-line.com/viewtopic.php?p=1991166)

**Encuestas y mercado**
- [Tracklib 2024](https://www.musikindustrin.se/wp/wp-content/uploads/2024/08/AI-music-production-survey-2024.pdf) · [Tracklib 2025](https://musically.com/2025/11/21/ai-music-roundup-klay-vision-deals-tracklib-producers-study/) · [LANDR 2025](https://cdn.landr.com/files/How_Musicians_Use_AI.pdf) · [Moises](https://www.moises.ai/insights/musician-ai-report-water-and-music/) · [Sonarworks 2026](https://www.sonarworks.com/blog/research/future-music-production-human-producer-survey-2026) · [MIDiA y Splice](https://www.midiaresearch.com/sounds-of-2026) · [Mixmag](https://mixmag.net/read/hip-hop-most-downloaded-genre-on-splice-for-third-year-in-a-row-news)
- [Uso de DAW](https://www.yourlocalmusician.com/what-is-the-most-used-daw-in-the-world/) · [HOFA 2026](https://hofa-college.de/en/blog/which-daw-is-the-right-one-for-you/) · BeatStars: [creación de pistas](https://www.beatstars.com/blog/posts/what-you-need-to-know-about-track-creation), [buenas prácticas](https://www.beatstars.com/blog/posts/how-to-upload-tracks-in-beatstars-studio-best-practices), [pagos](https://www.musicbusinessworldwide.com/beat-marketplace-beatstars-has-paid-out-325m-to-creators-to-date/) · [Airbit](https://airbit.squarespace.com/getting-started-hub/how-to-upload-beats-on-airbit)

**Productores**
- [Ocho productores de techno](https://www.musicradar.com/music-tech/record-everything-all-the-time-and-keep-it-all-8-pro-techno-producers-explain-how-they-create-their-tracks) · [Ovy On The Drums empieza por la melodía](https://splice.com/blog/ovy-on-the-drums-in-the-studio/) · [MexikoDro, ~15 minutos por beat](https://en.wikipedia.org/wiki/Plugg)

**Recetas sueltas (fuera del recuento)**
- [Afinar un 808 en FL](https://nameonthebeat.com/en/blogs/alles-over-beats/how-to-tune-an-808-in-fl-studio) · [throws en FL](https://nameonthebeat.com/en/blogs/alles-over-vocalmixing/how-to-add-delay-to-vocals-fl-studio) · [throws, vende](https://shop.meshplugins.com/blogs/the-hidden-sauce/vocal-throw-delay) · [rumble](https://www.myloops.net/creating-techno-kick-rumbles) · [Gross Beat](https://www.audeobox.com/learn/fl-studio/how-to-use-gross-beat-in-fl-studio/) · [HalfTime, vende](https://producergrind.com/blogs/blog/why-cableguys-halftime-vst-is-the-1-producer-plugin) · [Kickstart 2](https://www.musictech.com/reviews/plug-ins/cableguys-kickstart-2-review/) · [audio a MIDI](https://integraudio.com/audio-to-midi-plugins/) · [referencias, Avid](https://www.avid.com/resource-center/how-to-get-the-most-value-from-your-reference-tracks)

**Guías contadas**
- *Trap (13):* [EDMProd](https://www.edmprod.com/how-to-make-trap-music) · [MusicRadar](https://www.musicradar.com/tuition/tech/10-tricks-every-trap-producer-should-know-638684) · [FLStudioX](https://flstudiox.com/how-to-make-trap-music-beats-in-fl-studio-complete-guide) · [Artistrack](https://artistrack.com/?p=313416) · [Audeobox](https://www.audeobox.com/learn/fl-studio/how-to-make-trap-beats-in-fl-studio) · [Mixelite](https://mixelite.com/blog/top-5-production-tricks-every-trap-hip-hop-producer-should-know) · [Unison](https://unison.audio/how-to-make-trap-beats) · [Dubai Music Studio](https://dubaimusicstudio.com/how-to-make-a-trap-beat) · [Padwolf](https://padwolf.app/learn/how-to-make-trap-beats) · [Beatkey](https://beatkey.app/how-to-make-a-trap-beat) · [DrumloopAI](https://drumloopai.com/blog/how-to-make-a-trap-beat) · [Muselift](https://muselift.com/how-to-make-a-trap-beat-from-scratch-a-producers-sample-free-blueprint) · [Soundgen](https://soundgen.ai/university/beat-making/boom-bap-and-trap)
- *Reggaetón (5):* [Trackslab](https://www.trackslab.com/how-to-make-a-reggaeton-beat/) · [Violet](https://violetrecording.com/how-to-make-reggaeton-beats/) · [FFUNK](https://ffunk.com/blog/how-to-make-a-reggaeton-beat) · [Zynthion](https://www.zynthion.com/guides/how-to-make-reggaeton) · [Vitric](https://vitricaudio.com/guides/how-to-make-reggaeton)
- *Boom bap (7):* [Padwolf](https://padwolf.app/learn/how-to-make-boom-bap-beats) · [Audeobox MPC](https://www.audeobox.com/learn/mpc-software/classic-hip-hop-workflow) · [Audeobox FL](https://www.audeobox.com/learn/fl-studio/how-to-make-boom-bap-beats-in-fl-studio) · [Tunary](https://tunaryinstruments.com/guides/how-to-make-boom-bap) · [Violet](https://violetrecording.com/how-to-make-boom-bap-beats) · [Music Production Wiki](https://musicproductionwiki.com/bible/boom-bap) · [Vitric](https://vitricaudio.com/guides/how-to-make-hip-hop-beats)
- *Techno (5):* [Name on the Beat](https://nameonthebeat.com/en/blogs/alles-over-beats/how-to-make-techno-in-fl-studio) · [Myloops](https://www.myloops.net/how-to-build-a-techno-groove-that-does-not-sound-repetitive) · [Begi Pro](https://begipromusicproduction.com/blogs/infos/how-to-make-hard-techno) · [EDMProd](https://www.edmprod.com/how-to-make-techno) · [Music Production Wiki](https://musicproductionwiki.com/articles/how-to-make-techno)
- *Voz rap (8):* [Fast Rhymes](https://fastrhymes.com/blog/how-to-record-rap-vocals-at-home) · [BCHILL MIX](https://bchillmix.com/blogs/news/how-to-record-rap-vocals-at-home-like-a-pro) · [Indepth Jay](https://indepthjaybeats.com/blog/record-rap-vocals-home-professional-sound) · [Major Mixing](https://majormixing.com/how-to-mix-rap-vocals) · [Movin Loud](https://movinloud.com/post/how-to-mix-rap-vocals-vocal-chain-hip-hop-drill) · [Raytown](https://raytownproductions.com/blog/6-industry-secrets-mixing-rap-vocals) · [Telling Beatzz](https://tellingbeatzz.com/blogs/artist-guides/how-to-record-rap-vocals-at-home-beginner-setup-guide) · [Ghost Note Supply](https://ghostnotesupply.com/blogs/magazine/home-studio-setup-for-rap-vocals)
