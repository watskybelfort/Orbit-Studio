# 91 · Crítico productor

**Quién mira.** Un productor de trap y reggaetón con diez años en FL Studio. Hace beats, graba voz con autotune y entrega
`.wav`, `.mid` y stems.
**Qué mira.** 104 fichas: las 34 funciones del [06](06-que-usan-los-productores.md) (PRO), los 35 efectos y arreglos del
[07](07-plugins-dsp.md) (DSP) y los 35 de plugins del [02](02-plugins.md) (PLG).
**Cómo.** Cuatro preguntas por ficha: ¿la uso esta semana?, ¿es más rápido que en FL?, ¿la fuente dice eso?, ¿ya está hecho?
Lo medible se midió con el kernel de Orbit y con los prototipos del 07.
**Nada se ha escuchado.** Son medidas, no oídos. Lo que hay que oír está en el §10.

23-dic-2026 · v3.24.0 (`e38f14f`) · código solo leído

## Índice

1. [La decisión en una página](#1-la-decisión-en-una-página)
2. [Lo que falta y nadie propuso](#2-lo-que-falta-y-nadie-propuso)
3. [Las fuentes, abiertas](#3-las-fuentes-abiertas)
4. [Las 34 funciones (PRO)](#4-las-34-funciones-pro)
5. [Los doce efectos: parámetros, rangos, presets y sonido](#5-los-doce-efectos)
6. [Los efectos de hoy (DSP-13 a 35)](#6-los-efectos-de-hoy-dsp-13-a-35)
7. [Los plugins (PLG)](#7-los-plugins-plg)
8. [Lo pedido dos veces y lo que se contradice](#8-lo-pedido-dos-veces-y-lo-que-se-contradice)
9. [Orden de construcción, con su «hecho cuando»](#9-orden-de-construcción)
10. [Qué hay que escuchar antes de publicar](#10-qué-hay-que-escuchar-antes-de-publicar)
11. [Lo que tumbo](#11-lo-que-tumbo)
12. [Riesgos](#12-riesgos)
13. [Qué comprobé y qué no](#13-qué-comprobé-y-qué-no)

---

## 1. La decisión en una página

| | Fichas | Confirmo | Ajusto | Tumbo | P1 | P2 | P3 | P4 |
|---|--:|--:|--:|--:|--:|--:|--:|--:|
| Funciones (PRO) | 34 | 16 | 14 | 4 | 11 | 10 | 9 | 4 |
| Efectos (DSP) | 35 | 22 | 13 | 0 | 16 | 14 | 5 | 0 |
| Plugins (PLG) | 35 | 29 | 6 | 0 | 18 | 11 | 5 | 1 |
| **Total** | 104 | 67 | 33 | 4 | 45 | 35 | 19 | 5 |

Prioridad **1** = entra sí o sí. **2** = entra si cabe. **3** = otra versión. **4** = no hacerlo.

**Las 45 fichas de prioridad 1 son 35 tareas**: 17 pequeñas, 17 medianas y una grande. El resto es la misma
cosa pedida dos veces (§8).

### Lo que me haría abrir Orbit esta semana

1. **Que suene lo que escribo** (PRO-01 a 04). Hoy un paso corta el 808 de 1470 a 145 ms. Escribo Do y suenan Do, Fa, Sol y La#. El
   slide de un 808 sampleado no se mueve.
2. **Manos rápidas** (PRO-05, 06, 07 y 16). Cambiar el kick sin perder los pasos, probar con las flechas, redobles con Alt+rueda y
   las teclas que ya tengo en los dedos.
3. **Que una reverb no se trague el sonido** (PLG-01, 02 y 03).
4. **Ver lo que hace un efecto y apagarlo sin chasquido** (PLG-11, 12, 13 y 14 · DSP-13).
5. **Clip, Bombeo y De-esser**: lo que me falta en la cadena de todos los días.
6. **«Otra vez»** cuando me grabo solo (PRO-08).

### Lo que me haría cerrarlo el primer día

- Doble clic en un clip de patrón **no hace nada** (§2.1). Nadie lo vio.
- Corto un audio, muevo un trozo y **chasquea** (§2.2). Tampoco.
- El fader salta al agarrarlo (PLG-05).
- Uso la plantilla de voz y me oigo un tiempo tarde (PLG-01).

### Doce números que no pueden salir como están

| Dónde | Dice | Debe decir | Por qué (medido) |
|---|---|---|---|
| Tiempo, selectores automatizados | sin redondear | redondear y con escalón exacto | con `mode` en 1,3, las 82 304 muestras salen NaN |
| Tiempo, «A mano» | el 1/16 siguiente | el 1/16 más cercano | disparado en el beat 8, entra 101 ms tarde |
| Bombeo, «808 bajo el bombo» | 0,9 | **0,6** | con 0,9 baja 12 dB; lo pedido son 6 |
| De-esser, de fábrica y «Voz de trap» | 6000 y 6500 Hz | **5500 · −12 · 8** | es lo que deja las eses como en la toma |
| Satura, «808 en el móvil» | la ley del 07 | la del §5.4 | hoy pierde contra el Drive que ya hay, por 4 dB |
| Glue, «Bus boom bap» | −20 y +4 dB | **−15 y +2,5** | reduce de 8 a 12 dB; un bus pide 2-4 |
| Glue, «Aplastar en paralelo» | +10 y mezcla 0,3 | **+18 y 0,4** | solo quitaba volumen |
| Comp, «Paralela» (PLG-16) | +14 y mezcla 0,35 | **+24 y 0,5** | quita 2,4 dB en vez de engordar |
| Golpe, «808 más corto» | existe | **fuera** | de 1000 a 900 ms: no acorta |
| Multibanda, de fábrica | 0,4 | **0,3** | con 0,4 la mezcla pierde 3,9 dB |
| Slide (PRO-03) | constante = duración / 3 | curva que aterriza (§4.2) | se queda a 60 cents en una octava |
| Recuperar lo tocado (PRO-19) | 5 minutos | **30** | FL guarda siempre 30 |

### Si hay que cortar

**No se toca:** los pasos 0 y 1 del §9. Se oyen. Un beat que suena mal con cristal nuevo sigue sonando mal.

Del resto, suelto entero y en este orden:

1. Del Navegador (PRO-06), tempo y tono. Me quedo con las flechas y con entrar en el compás.
2. Mover y copiar efectos (PLG-18). PLG-06 se queda: es un fallo.
3. El limitador Suave (DSP-16), si no hay quien lo escuche.
4. Tiempo (DSP-01 y 33). Mejor sin él que con sus cuatro fallos.

---

## 2. Lo que falta y nadie propuso

### 2.1 Doble clic en un clip de patrón · prioridad 1 · S

- **Hoy no hace nada.** `packages/ui/src/editors/playlist/Playlist.tsx:2242-2291` solo atiende clips de automatización y de audio.
  Un clip de patrón cae al vacío. La Playlist tampoco cambia nunca el patrón activo.
- **En FL** abre el Piano Roll; con Alt, el Channel Rack; y si el clip solo tiene pasos, el Channel Rack
  ([manual](https://www.image-line.com/fl-studio-learning/fl-studio-online-manual/html/playlist.htm)). Es el gesto que más hago al arreglar un tema.
- **Hacer.** Doble clic: ese patrón pasa a ser el activo y se abre su editor. Piano Roll si hay notas; Channel Rack si son pasos.
  Alt + doble clic, el otro.
- El informe 01 pone «Abrir en el Piano Roll» en un menú (MEN-23). Bien, pero un menú no sustituye a este gesto.
- **Hecho cuando** desde cualquier clip de patrón se llega a sus notas con un gesto, y al volver la Playlist sigue donde estaba.

### 2.2 Cortar audio sin clic · prioridad 1 · S

El corte deja los trozos sin fundido (`packages/ui/src/editors/playlist/slice-clip.ts:36-64`) y el motor solo aplica los que haya
escritos (`packages/engine/src/kernel-core.ts:4164-4173`). No hay ninguno automático en el repo.

**Medido** con el kernel y una vocal sintética a −8 dBFS. «×1» es el mayor salto normal de la propia onda.

| Qué se hace con el corte | Trozos en su sitio | Cola movida un beat |
|---|---|---|
| **Hoy**: sin fundidos | idéntico al entero | **×3,3** al acabar · **×3,1** al entrar |
| Escribir 5 ms y 2 ms en los dos trozos | un hueco: difiere −12 dB del entero | ×0,6 · ×1,0 |
| **Fundir solo el borde que queda suelto** | idéntico al entero | ×0,6 · ×1,0 |

Según dónde caiga el corte, el salto llega a **×14**.

**¿Cada cuánto pasa?** 20 000 cortes al azar por sonido, sin contar los que caen en silencio. «Clic» = un salto de más de tres veces lo normal en ese punto:

| Material | Cortes con clic |
|---|--:|
| 808 largo · bombo de trap | 99 % · 98 % |
| Loop melódico boom bap | 86 % |
| Voz hablada (sintética) | 14 % |
| Loop melódico reggaetón | 4 % |

- **En FL** viene de fábrica: «Out only», 10 ms de salida
  ([manual](https://www.image-line.com/fl-studio-learning/fl-studio-online-manual/html/chansettings_sampler.htm)). Su manual lo explica así: «Declicking removes
  clicks that can happen when you cut Audio Clips».
- **Hacer.** Al compilar (`packages/engine/src/compile.ts:430`, junto a `clampFades`), un fundido de 5 ms al salir y 1-2 ms al entrar, **solo** si:
  el borde no tiene fundido propio, el archivo sigue más allá del borde, y ningún clip de la pista continúa ese mismo audio.
- Así no hay campos nuevos. La sala y el archivo de la v3.24 no se enteran.
- La entrada, corta: en boom bap se corta justo en el golpe. Con 5 ms se come la pegada.
- **No** lo resuelvas alargando un trozo 5 ms bajo el otro. Suena perfecto (−175 dB de diferencia), pero deja longitudes fuera de rejilla,
  y las pilas de tomas tratarían ese solape como «Toma 1 de 2» (`packages/ui/src/state/take-stack.ts:233-265` tolera 0,000001 beats).
- Leídos los clips del golden, todos acaban donde acaba su archivo: no debería moverse ningún hash. No lo corrí.
- **Va antes que PRO-13.** Montar una voz por tramos son diez cortes por estrofa.

### 2.3 Los kits viven en un solo canal · prioridad 1 · dentro de PRO-01 y 02

PRO-01 apaga «Sonar entero» en los multisamples. PRO-02 pone el corte por canal. Pero un kit cargado por teclas **es** un multisample
de un canal, con el hat cerrado (42) y el abierto (46) dentro. Y ahí vive la batería del Compositor
(`packages/sound-library/src/composer/plan-commands.ts:167-177`). Las dos fichas la dejarían como está: cortada.

**Medido**, cuánto dura cada golpe hasta caer 30 dB:

| Kit del Compositor | Golpe | Entero | Hoy |
|---|---|--:|--:|
| Trap, 143 BPM | bombo | 339 ms | **190** |
| | hat abierto | 264 | 185 |
| | palmada | 165 | 115 |
| | caja | 160 | 110 |
| Boom bap, 88 | hat abierto | 374 | 294 |
| Reggaetón, 94 | bongós | 220 y 329 | 155 y 165 |
| Neoperreo, 96 | palmada | 215 | 150 |

- **Hacer.** `oneShot` y `cutGroup` opcionales en cada zona (`packages/core/src/model/keymap.ts:26-46`). Es lo que tiene FPC: grupo de corte por pad, y su
  manual pone de ejemplo el hat cerrado que calla al abierto.
- **Cuidado.** Cambia el equilibrio de beats afinados de oído. Primero la pieza, apagada en el Compositor; encenderla, con el crítico
  delante. En energía el cambio es pequeño (0,2 dB como mucho); en cola, no.

### 2.4 El resto

| Qué | Por qué lo pido | Tam. | P |
|---|---|:-:|:-:|
| **Vigilar los NaN en los efectos propios** | El motor los vigila en plugins e instrumentos (`kernel-core.ts:1993`, `:4978`), no en sus efectos (`:2682-2735`). Uno solo envenena los filtros que vengan detrás, hasta el Máster; lo avisa el propio comentario del kernel. Va con DSP-01 | S | 1 |
| **Escalón exacto en la automatización** | Un interruptor no puede pasar por valores intermedios. Hoy la curva se muestrea a 1/8 de beat y se interpola (`compile.ts:59`). Lo necesitan DSP-33 y PLG-20 | S | 1 |
| **Caída (decay) en el sampler** | Con «Sonar entero» puesto, es lo que uso para acortar un 808. Hoy solo hay ataque, soltada y recorte (`params.ts:122-139`) | S | 1 |
| **Como mucho cuatro perillas a la vista** | Los doce efectos nuevos suman **99 parámetros**. Yo toco tres por efecto (§5) | — | 1 |
| **«Hacer único» con tecla** | Copio un clip, lo hago único y le cambio un kick. Ctrl+Mayús+V, como en FL; está libre. MEN-23 solo lo pone en un menú | S | 1 |
| **Rotar pasos y notas** | Ctrl+Mayús+← y →. La forma más rápida de probar otro ritmo. En FL existe para los dos. Libre en Orbit; con PRO-16 | S | 1 |
| **Fuerza con Alt+rueda** | Sobre una nota del Piano Roll; con varias elegidas, todas. En FL, igual. Hoy esa rueda solo desplaza (`editors/canvas/wheel.ts`). Con PRO-16 | S | 1 |
| **Separar por canal** | Un patrón con todo → un patrón por instrumento, para arreglar. En FL, «Split by Channel»; lo mejoraron en 2024 | S | 2 |
| **Oír como en un móvil** | Mono y sin graves, solo en la escucha, nunca en el export. Es como se oye el beat de verdad | S | 2 |
| **Guardar un canal con su cadena** | «Mi 808»: sample, raíz, corte y efectos en un archivo | M | 2 |
| **Escala al tocar** | Con el teclado del PC o un MIDI, que solo salgan notas del tema. Hoy el bloqueo solo actúa al dibujar | S | 2 |
| **Decir qué pasa con los VST** | Es lo primero que pregunta uno de FL. La respuesta de la casa es buena: aquí se empieza y se graba, en FL se termina. Hay que decirlo en la web y cuidar `.mid`, stems y PRO-27 | S | 2 |

---

## 3. Las fuentes, abiertas

Abrí las que deciden algo, unas cuarenta páginas. **Casi todas dicen lo que se afirma.** Estas son las que mueven una decisión:

| Ficha | Qué dice la fuente de verdad | Queda |
|---|---|---|
| PRO-01 | FL: «samples will continue to play after note release unless you activate the Volume envelope» | Cierto |
| PRO-02 | FL: «Cut itself […] does not work with Piano roll notes» | Cierto, y es ventaja nuestra |
| PRO-03 | FL: «The slide-time is set by the length of the slide-note»; llega a la nota al final | Cierto. Llega, no se acerca |
| PRO-04 | En FL se hace a mano: afinador, clic derecho en la tecla y cents | Cierto. Aquí, cero pasos |
| PRO-05 | FL: el redoble de un paso se dibuja en el editor gráfico (Ctrl+K), pestaña «Rep» | Cierto, y es ventaja nuestra: un gesto en vez de tres |
| PRO-08 | El hilo del foro son 10 mensajes y 3 apoyos. Pero el estudio citado: «Most rap recording today is punch-in dominant» | Fuente floja, razón buena |
| **PRO-10** | Lo de FL 2024 es la repetición **dentro de una nota**, no mantener la tecla. Eso es de MPC | **Mal atribuida** |
| PRO-13 | LANDR: FL no tiene comping dedicado | Cierto |
| **PRO-19** | FL ya guarda **siempre** los últimos 30 minutos de notas y hasta 10 del máster | **Incompleta**: no es de 2026 |
| PRO-20 | BeatStars: WAV de 16 a 32 bits, hasta 48 kHz; stems en ZIP; MP3 de 128 a 320 kbps | Cierto. La noticia de los 325 millones no se pudo abrir |
| PRO-30 | La receta lleva además paso alto de 100-150 Hz **antes** de la reverb y cola sin modulación | Cierta a medias (§4.2) |
| DSP-01 | En 11 fichas de productor abiertas, Gross Beat sale en 6. Bizarrap: «the best plugin in history». Otro lo usa para «stutters, gating, and time manipulation» | Cierto. Ojo: Image-Line solo nombra lo suyo, y el 06 cuenta 0 de 13 guías con half-time |
| DSP-02 | Kickstart 2 dispara por tempo, por MIDI y por audio, y dosifica por bandas | Cierto. Pide las tres desde el principio |
| DSP-03 | Soft Clipper, en 6 de las mismas 11. Tiene dos perillas. StandardCLIP: al sobremuestrear, la salida se pasa del techo | Cierto. Y dice qué enseñar: dos |
| DSP-05 | SOS, la mezcla de «Draco»: de-esser en 5506 Hz | Cierto. Y nuestro preset estaba en 6500 |
| DSP-07 | La misma sesión: reverb de 751 ms, 15 ms de pre-retardo, corte a 9,36 kHz y 15 % de mezcla | Cierto. Falta ese preset |
| DSP-08 | SOS, Metro Boomin: Soothe 2 en el bajo, escuchando al bombo | Cierto |
| DSP-10 | SPL Transient Designer: ±15 dB de ataque y ±24 de cola | Cierto. Da el rango (§5.10) |

---

## 4. Las 34 funciones (PRO)

### 4.1 La tabla

«Esta semana» es si la usaría en los próximos siete días. «Frente a FL» compara el gesto descrito con el que hago hoy.

| Id | Qué | ¿Esta semana? | Frente a FL | ¿Ya está? | Veredicto | P | Tam. |
|---|---|---|---|---|---|:-:|:-:|
| PRO-01 | Sonar entero | Sí | Empata | No | **ajustar** | 1 | M |
| PRO-02 | Cortes: el 808 a sí mismo, el hat cerrado al abierto | Sí | **Gana** | A medias | **ajustar** | 1 | M |
| PRO-03 | El slide suena en un 808 sampleado | Sí | Empata | No | **ajustar** | 1 | S |
| PRO-04 | Nota raíz | Sí | **Gana** | No | **ajustar** | 1 | S |
| PRO-05 | Redobles en un paso y en una nota | Sí | **Gana** | No | **ajustar** | 1 | M |
| PRO-06 | Escuchar samples a tempo, en tono y a compás | Sí | Algo mejor | No | confirmado | 1 | M |
| PRO-07 | Cambiar el sonido sin perder las notas | Sí | Empata | No | confirmado | 1 | S |
| PRO-08 | «Otra vez»: repetir la última línea | Sí | **Gana** | A medias | confirmado | 1 | S |
| PRO-09 | «Agacharse con el kick» | Sí | **Gana** | A medias | **ajustar** | 1 | S |
| PRO-10 | Repetir nota manteniendo la tecla | No | Sin comparar | No | **ajustar** | 2 | M |
| PRO-11 | Eco solo en una palabra | Si hay voz | **Gana** | No | **ajustar** | 2 | M |
| PRO-12 | Limpiar la voz | Solo las eses | Sin comparar | No | **ajustar** | 3 | M |
| PRO-13 | Comping por tramos | Si hay voz | **Gana** | A medias | confirmado | 2 | M |
| PRO-14 | Dobles, ad-libs y armonías | Los dobles | Sin comparar | A medias | **ajustar** | 3 | M |
| PRO-15 | Efecto de tiempo | Sí | Más claro, menos variedad | No | **ajustar** | 1 | L |
| PRO-16 | Teclas del Piano Roll que faltan | Sí | Empata | A medias | confirmado | 1 | S |
| PRO-17 | Acordes en la tonalidad | No | Empata | A medias | confirmado | 3 | M |
| PRO-18 | Chops: pads y volcado al patrón | En boom bap | **Pierde** al tacto | A medias | confirmado | 2 | M |
| PRO-19 | Recuperar lo que acabo de tocar | El día que se escapa algo | Empata, con 30 minutos | No | **ajustar** | 2 | M |
| PRO-20 | Entregar para BeatStars y Airbit | Cada beat que vendo | **Gana** | No | confirmado | 2 | M |
| PRO-21 | Pista de referencia igualada | Al mezclar | **Gana** | No | confirmado | 2 | M |
| PRO-22 | «Suena parecido» | No | Empata | No | confirmado | 3 | L |
| PRO-23 | Swing por canal, en % de MPC | En boom bap | Empata | A medias | confirmado | 2 | S |
| PRO-24 | Dado con candado | No | Empata | A medias | **ajustar** | 3 | M |
| PRO-25 | «Remix» | No | Empata | A medias | confirmado | 3 | M |
| PRO-26 | Tono, volumen y reverse del clip | Sí | Empata | A medias | confirmado | 2 | M |
| PRO-27 | Arrastrar de Orbit a FL | Sí | **Gana** | No | confirmado | 2 | M |
| PRO-28 | De voz a notas | Una vez al mes | Empata | No | confirmado | 3 | S |
| PRO-29 | Vídeo para YouTube y vertical | No | **Pierde** al principio | No | **refutado** | 4 | L |
| PRO-30 | Rumble en un clic | En techno | **Gana** | No | **ajustar** | 3 | S |
| PRO-31 | Atajos a tu gusto | No | Sin comparar | No | **refutado** | 4 | M |
| PRO-32 | Macros de proyecto | No | Sin comparar | A medias | **refutado** | 4 | M |
| PRO-33 | Probabilidad y euclídeos | No | Sin comparar | No | **refutado** | 4 | M |
| PRO-34 | Color según lo que es | No | Sin comparar | A medias | confirmado | 3 | S |

### 4.2 Qué cambiar en cada una

- **PRO-01** · Fallo de cada beat. Repetí la medida: con un paso a 140 BPM el 808 largo pasa de 1470 a 145 ms y el hat abierto de 310 a 130. El manual de FL dice que el sample suena entero. Encendido solo en canales nuevos y con «callar ya» para Stop. Qué cambiar: la ficha lo apaga en los multisamples, y ahí viven los kits de un canal y la batería del Compositor (bombo de trap, 339 a 190 ms); tiene que ir también por zona del keymap. Añadir una caída para acortar a mano.
- **PRO-02** · Va con PRO-01 o los samples se amontonan: el Do sigue al 99,6 % bajo el Sol. El kernel ya obedece voiceMode (0,0004 al ponerlo). Gana a FL: allí «Cut itself» no vale con notas del Piano Roll. Qué cambiar: el grupo de corte va en los parámetros del canal, no como campo nuevo (una sala con la v3.24 lo rechaza, probado), y también por zona, como en FPC.
- **PRO-03** · Cierto: el sampler no se mueve y el sinte tarda 125 ms dure lo que dure la nota. En FL manda el largo. La constante «duración entre 3» deja la nota 60 cents corta en una octava: usar una curva que aterrice justo al final. El glide fijo de 0,06 s queda solo para mono y legato.
- **PRO-04** · Cierto: escribo Do y suenan Do, Fa, Sol y La#. Gana a FL: cero pasos. Aplicar sola la raíz solo si lo dice el catálogo o el nombre del archivo; el detector sugiere y no toca. Una sola vía: parámetro root, no pitch.
- **PRO-05** · Según el 06, en las 13 guías de trap. Gana a FL: allí es abrir el editor gráfico, ir a «Rep» y arrastrar; aquí, Alt+rueda sobre el paso, y está libre. Qué cambiar: que el redoble abarque 1, 2 o 4 pasos, porque el tresillo de 1/16 (71 ms) no cabe repetido en un paso de 107. Sobre una nota del Piano Roll, Alt+rueda debe ser la fuerza, como en FL. Se expande después del swing y necesita PRO-02.
- **PRO-06** · La fuente lo dice y el código no lo tiene. Entrar en el compás es mejor que FL. Primero las flechas, que son un rato; después compás, tempo y tono.
- **PRO-07** · La mejor relación entre lo que cuesta y lo que da: pequeño y de cada beat. Hoy soltar un kick crea otro canal y se pierden los pasos.
- **PRO-08** · En cada línea que fallo al grabarme solo. El hilo del foro es pequeño, pero el estudio citado confirma que el rap se graba línea a línea. Alt+Mayús+R está libre. La nueva toma se corta donde acabó la vieja: comprobado en código y test.
- **PRO-09** · Según el 06, en 21 de 30 guías. El gesto va con Bombeo, no con el compresor: medido, si bajo el bombo 6 dB el compresor agacha la mitad (8,1 a 4,1 dB) y Bombeo no cambia. Si Bombeo se retrasa, entonces compresor.
- **PRO-10** · Útil, pero la fuente está mal leída: lo de FL 2024 es la repetición dentro de una nota (PRO-05), no mantener la tecla. Es de MPC. Después de PRO-05, que le da el formato.
- **PRO-11** · Cada tema con voz lo lleva y aquí serían dos clics contra diez. Qué cambiar: con un destino nuevo «send» la v3.24 no abre el archivo (probado en el informe 90); va como parámetro del efecto. Y abrir el envío 1/8 de beat antes de la palabra: la automatización se muestrea a esa rejilla.
- **PRO-12** · El de-esser se hace en DSP-05 y su rango de 5 a 9 kHz es estrecho. Respiraciones y silencios, después, y primero solo los silencios con fundido.
- **PRO-13** · FL no tiene comping dedicado (LANDR lo dice así). Es donde Orbit gana de verdad en voz. Necesita antes el arreglo del clic al cortar.
- **PRO-14** · Los dobles son DSP-12 con otros números: un solo motor. Armonía y alinear, otra versión.
- **PRO-15** · Es DSP-01: una sola ficha, con los pads de aquí y el motor de allí. Falta el modo Arranque desde el primer día, porque la lista no se puede ampliar después. El pad Bombeo sobra: tiene su propio efecto.
- **PRO-16** · Son las teclas que ya tengo en los dedos y es pequeño. Añadir dos que faltan: Alt+rueda sobre una nota cambia la fuerza, y Ctrl+Mayús+flechas rota.
- **PRO-17** · Bueno para quien no sabe armonía. El Compositor ya cubre la prisa.
- **PRO-18** · Según el 06, en las 7 guías de boom bap. «Al patrón» es lo que de verdad falta: el Slicer de FL vuelca solo al Piano Roll. Los pads, después.
- **PRO-19** · Se usa el día que se te escapa algo bueno. Qué cambiar: cinco minutos se quedan cortos. FL guarda siempre 30 de notas y hasta 10 del máster; lo dice su manual. Treinta de notas, que no pesan; el minuto de audio, luego.
- **PRO-20** · Tres exportaciones a mano por cada beat que vendo. Los requisitos son los de la tienda. No pude abrir la noticia de los 325 millones.
- **PRO-21** · Mezclar sin referencia es mezclar a ciegas. Igualar por LUFS es lo que nadie hace bien a mano.
- **PRO-22** · Gusta, pero no cambia una sesión. Es grande. Después de PRO-06 y PRO-07.
- **PRO-23** · En boom bap es la diferencia. Comprobado: 0,32 en Orbit es el 58 % de MPC. Pequeño.
- **PRO-24** · El candado sí; las perillas de densidad y variación, solo si sobra tiempo. El Compositor ya tira ideas.
- **PRO-25** · Las piezas están. Juntarlas ayuda en remixes, no en un beat nuevo.
- **PRO-26** · Invertir y bajar de tono es de cada sample. Que Invertir no cree archivos es lo mejor de la ficha. Es un campo nuevo del clip: una sala con la v3.24 lo rechaza.
- **PRO-27** · Es el flujo de la casa: empezar aquí y terminar en FL. Pide una prueba a mano que no hice.
- **PRO-28** · Pequeño y simpático. Lo usaría una vez al mes.
- **PRO-29** · Grande, con el codificador sin comprobar, y ya hay herramientas para eso. No hace mejor un beat.
- **PRO-30** · Bien para techno. La receta citada pide además paso alto de 100-150 Hz antes de la reverb y cola sin modulación. Necesita Bombeo.
- **PRO-31** · Nadie cambia atajos esta semana. Lo que pido es que sean los de FL, y eso es PRO-16.
- **PRO-32** · Sin cifra de uso y con macros ya dentro de Nova y Prisma. No.
- **PRO-33** · Una guía de cinco y cero de cinco. El propio informe lo dice.
- **PRO-34** · Pequeño y agradable. No urge.

**PRO-01 y 02 · La trampa.** Hoy Stop, el robo de voces y el modo Mono se saltan las voces que ya cuentan como soltadas (`!v.released`, en
`kernel-core.ts:2275-2282`, `:2174-2178` y `:2141-2143`). Un golpe que suena entero cuenta como soltado en cuanto acaba su paso, así que los tres lo dejarían
sonar. El 06 lo avisa para Mono; vale para los tres. «Callar ya» va fuera de esa guarda.

**PRO-03 · La curva del slide.** `(1 − e^(−k·t/D)) / (1 − e^(−k))`, con `D` el largo de la nota slide y `k` entre 3 y 4. Llega exacta al
final. Con «duración entre 3» se queda al 95 %: 60 cents en una octava, y se oye desafinado. Por dónde manda cada cosa:

| Caso | Manda |
|---|---|
| Nota slide | su largo |
| Mono o legato, sin nota slide | la perilla `glide`, 0,06 s de fábrica |

**PRO-05 · Los redobles, en milisegundos.** A 140 BPM un paso dura 107:

| Golpes en un paso | 2 | 3 | 4 | 6 | 8 |
|---|--:|--:|--:|--:|--:|
| Separación | 54 | 36 | 27 | 18 | 13 |

El tresillo de 1/16 son 71 ms, y según el 06 los tresillos salen en 9 de 13 guías de trap. Pide 3 golpes en 2 pasos. Por eso el redoble tiene que poder abarcar **1, 2 o 4
pasos**. Por debajo de 20 ms ya no es un redoble, es un tono: que 6 y 8 estén, pero que el menú empiece por 2, 3 y 4.

**Alt+rueda, según dónde.** Sobre un paso, el redoble. Sobre una nota del Piano Roll, la **fuerza**: es lo que hace FL
([manual](https://www.image-line.com/fl-studio-learning/fl-studio-online-manual/html/pianoroll.htm)) y lo que harán mis dedos. El redoble de una nota, en su menú.

**PRO-30 · El rumble que funciona.** Kick corto (150-300 ms) → paso alto de 100-150 Hz → reverb de 1,5-3 s **sin modulación** → paso bajo de 24
dB/oct sobre 200 Hz → Bombeo → saturación suave → mono por debajo de 120 Hz. Sin el primer filtro, la cola es barro.

### 4.3 Dónde guardar lo nuevo

Lo probé contra el validador y el lector de la v3.24. Importa por las salas con versiones mezcladas y por quien vuelva atrás.

| Dato | Dónde se propone | La sala con la v3.24 | El archivo en la v3.24 | Mejor |
|---|---|---|---|---|
| `oneShot`, `root`, `glide`, `voiceMode` | `params` del canal | lo acepta | abre y lo conserva | así |
| Grupo de corte | campo `Channel.cutGroup` | **lo rechaza** | abre y lo conserva | en `params` |
| Corte y «sonar entero» por zona | zona del keymap | lo acepta | abre y **lo pierde** | así |
| `Note.repeat` | nota | acepta `addNotes`, **rechaza `patchNotes`** | abre, lo conserva y suena un golpe | quitar y poner la nota |
| `audioReverse` | clip | **lo rechaza** | — | con la versión de la sala (90 §8.2) |

---

## 5. Los doce efectos

| Id | Efecto | En una frase | Veredicto | P | Tam. |
|---|---|---|---|:-:|:-:|
| DSP-01 | Orbit Tiempo | Sí, con los mandos arreglados | **ajustar** | 1 | M |
| DSP-02 | Orbit Bombeo | Sí, con tres disparos y la cantidad en dB | **ajustar** | 1 | M |
| DSP-03 | Orbit Clip | Sí, tal cual | confirmado | 1 | M |
| DSP-04 | Orbit Satura | Cuando gane al Drive de hoy | **ajustar** | 2 | M |
| DSP-05 | Orbit De-esser | Sí, a 5500 Hz | **ajustar** | 1 | S |
| DSP-06 | Orbit Multibanda | Sí, de fábrica a 0,3 | confirmado | 2 | M |
| DSP-07 | Orbit Placa | Sí, y con la placa corta de voz | **ajustar** | 2 | M |
| DSP-08 | Orbit Suave | Otra versión | **ajustar** | 3 | L |
| DSP-09 | Orbit Glue | Sí, con dos presets corregidos | **ajustar** | 2 | S |
| DSP-10 | Orbit Golpe | Sí, en dB y sin «808 más corto» | **ajustar** | 2 | S |
| DSP-11 | Orbit Retro | Otra versión | confirmado | 3 | M |
| DSP-12 | Orbit Doble | Sí, y es el motor de PRO-14 | confirmado | 2 | S |

### Tres reglas para todos

1. **Como mucho cuatro perillas a la vista.** El resto, detrás de «Más». Entre los doce hay 99 parámetros. En cada ficha digo cuáles son las
   cuatro.
2. **Las listas nacen completas y en orden.** La automatización guarda de 0 a 1: añadir una opción después corre las curvas ya hechas (07 §7.2).
3. **Selector que llega con decimales, se redondea y se acota.** Lo primero de `setParams`.

### 5.1 Tiempo · DSP-01 y PRO-15 · prioridad 1

- **¿La uso?** Sí: media velocidad en una melodía, frenazo antes del drop, repetición al final del octavo compás.
- **Frente a FL.** Más claro: los modos tienen nombre. Menos variado: Gross Beat trae 36 ranuras de tiempo y 36 de volumen.
- **¿Suena bien?** El motor, sí: lectura con Hermite, fundidos en cada salto y sin clics medidos. Fallan los mandos:

| Fallo del prototipo | Medida | Arreglo |
|---|---|---|
| Selector a medias | `mode` en 1,3 → 82 304 de 82 304 muestras NaN. `chunk` y `when` no fallan | regla 3, y escalón exacto (§2.4) |
| «A mano» llega tarde | pulsado en el beat 8, entra en el 8,236: 101 ms | el 1/16 más cercano, también hacia atrás. Gross Beat arranca al instante si ya está en rejilla |
| El frenazo mantenido revive | vuelve a 0,97 en los beats 6 y 8 | con «A mano», parado hasta soltar |
| «Final de 4 u 8 compases» no actúa en modo patrón | patrón de 1 compás: 1 / 0 / 0 %; de 2: 50 / 0 / 0; de 4: 50 / 25 / 0 | contar vueltas desde el Play, y botón «Probar» |

**Las listas, completas** (en negrita lo que falta):

| Clave | Opciones |
|---|---|
| `mode` | A la mitad · A dos tercios · A un cuarto · Repetir · Frenazo · **Arranque** · Al revés · Puerta |
| `length` | **1/8** · 1/4 · 1/2 · 1 · 2 · **4 compases** |
| `chunk` | **1/64** · **1/32T** · 1/32 · 1/16T · 1/16 · 1/8T · 1/8 · 1/4 |
| `when` | Siempre · final de **1** · 2 · 4 · 8 · **16** compases · A mano |

- **A la vista:** los pads (modo y trozo), Tramo y Cuándo. «Abierto» solo con Puerta; «Frenada», solo con Frenazo y Arranque.
- **Los doce pads de PRO-15** son combinaciones de modo y trozo. Mantener pulsado = `fire`. Sobra el pad «Bombeo»: ponlo de Repetir 1/64.
- **La mezcla, por dentro.** Con «Grave intacto» puesto, el cruce gira la fase; mezclar fuera con el seco cancela en el corte. El 07 ya lo dice de
  Multibanda.
- **Presets.** Los cinco, bien sobre papel.

### 5.2 Bombeo · DSP-02 y PRO-09 · prioridad 1

- **¿La uso?** En cada beat con 808. **Frente a FL:** gana, un clic contra montar un sidechain.
- **¿Suena bien?** Sí. La curva es la correcta y, según el 07, el disparo coge los dobles de bombo.

**Cuánto agacha un 808 en Fa** por debajo de 200 Hz, según pasan los milisegundos desde el golpe:

| | 0-25 | 25-60 | 60-120 | 120-200 |
|---|--:|--:|--:|--:|
| Preset tal como viene (0,9) | −7,7 | **−12,0** | −5,7 | −1,9 |
| 0,7 | −6,0 | −7,7 | −4,1 | −1,5 |
| **0,6: el bueno** | −5,1 | **−6,1** | −3,4 | −1,3 |
| 0,5 | −4,1 | −4,8 | −2,7 | −1,0 |
| Compresor del Compositor, bombo a −4 dBFS | −5,5 | −8,1 | −6,6 | −3,7 |
| El mismo, bombo a −10 dBFS | −3,1 | −4,1 | −2,6 | −0,4 |

- Bajo el bombo 6 dB y el compresor agacha la mitad. Bombeo no cambia. **Por eso el gesto de PRO-09 va con Bombeo.** Su «6 dB ±1» se cumple con 0,6.
- **`trigger`, con tres opciones desde el primer día:** Tempo · Notas de un canal · Audio de una pista. El 07 deja «Notas» para después y en otra
  clave: serían dos mandos para lo mismo.
- **La cantidad, en dB.** 0,35 → −3,7 · 0,5 → −6 · 0,6 → −8 · 0,8 → −14 · 0,9 → −20. Un «0,9» no le dice nada a nadie.
- **Una perilla «Agudos»** (0-100 %) en vez de `band`: cuánto se agacha lo que hay por encima del corte. «Todo» y «Solo graves» son sus extremos.
- **A la vista:** Cantidad, Duración, Disparo, Agudos.
- **Presets.** Cambia el primero a 0,6. Los otros cuatro, bien.

### 5.3 Clip · DSP-03 y PLG-29 · prioridad 1

- **¿La uso?** En el bus de batería y en el máster, siempre. **Frente a FL:** gana. Techo exacto y «Oír lo quitado».
- **¿Suena bien?** Sí. El mini limitador del final es lo que otros olvidan: al bajar de frecuencia, un recortador se pasa del techo.
- **El codo, en dB.** 0,25 empieza a doblar a −2,5 dB del techo · 0,35 a −3,7 · 0,6 a −8 · 0,8 a −14. Con 0,8 ya no recorta, satura: está bien
  para «Batería redonda», pero hay que verlo.
- **En el Máster, entra delante del limitador.** Detrás no hace nada.
- **Al grabar, en 1x.** Sin latencia.
- **A la vista:** Empuje y Techo, grandes. Codo y «Oír lo quitado», pequeños.
- **Presets.** Los cinco, bien sobre papel.

### 5.4 Satura · DSP-04 · prioridad 2

- **¿La uso?** Sí, si el 808 se oye en el móvil. Ese es el motivo para hacerla, y hoy **no lo cumple**.

**Lo que queda de un 808 en un altavoz de móvil** (a −14 dBFS RMS, tras un paso alto de 350 Hz, en dB):

| | Do | Fa | La# |
|---|--:|--:|--:|
| Seco | −45,3 | −40,0 | −34,9 |
| **Drive de hoy** (0,35 · mezcla 0,6) | −38,7 | −35,0 | −31,6 |
| Satura, el preset del 07 | −42,7 | −38,4 | −33,8 |
| **Satura corregida**, armónicos a 0 dB | −32,4 | −30,7 | −27,8 |
| Satura corregida, a +6 dB | −27,4 | −26,1 | −23,6 |

Para comparar, en ese mismo altavoz el hat queda a −27,2 y la palmada a −19,2.

- **La corrección**, en el paso 6 del 07: `tanh(8·g/(e + 0,001) + 0,6)` en vez de 3,5; paso bajo en `16·fb` en vez de 8; ganancia
  `−18 + 24·bass` en vez de −24.
- El pico sube de −7,3 a −3,0 o −0,7 dBFS. Clip detrás.
- **Entra cuando gane al Drive de hoy en un móvil de verdad.** Antes, es otra perilla de distorsión.
- **El nombre.** «808 en el móvil» sale también en Drive (PLG-16). Uno de los dos.
- **A la vista:** Estilo, Empuje, Tono, Armónicos del grave.
- El resto suena bien: cuatro curvas distintas de verdad, y el volumen igualado evita engañarse.

### 5.5 De-esser · DSP-05 y PLG-29 · prioridad 1

- **¿La uso?** En cada voz. La cadena de Orbit sube las eses 3,1 dB: el EQ empuja en 3,2 y 11 kHz y el compresor lo remata.
- **¿Suena bien?** Sí. El umbral relativo es lo que lo hace fácil: vale igual para una voz floja que para una gritada.

**La «s» frente a la vocal** (en dB; más bajo es menos silbido):

| | dB |
|---|--:|
| Toma seca | −6,5 |
| Cadena de hoy, EQ y compresor | −3,4 |
| Con «Voz de trap» (6500 · −13 · 9) | −5,2 |
| Con el de fábrica (6000 · −12 · 8) | −5,9 |
| **5500 · −12 · 8** | **−7,0** |
| 4800 · −12 · 7 | −7,8 |

- **De fábrica y «Voz de trap»: 5500 Hz, −12 dB, 8 dB.** La sesión de «Draco» lo pone en 5506.
- **El rango, de 2 a 12 kHz**, como dice el 07. El de 5 a 9 de PRO-12 y PLG-29 deja fuera las voces graves.
- **Antes o después del compresor da igual:** 0,1 dB. Que vaya donde menos estorbe.
- La voz de prueba es sintética y se acaba en 8 kHz. Sirve para comparar, no para cerrar. «Autotune brillante» (7000) y «Voz aguda» (7600) **no los
  pude juzgar**.
- **A la vista:** Frecuencia, Reducción máxima, Umbral y «Oír lo quitado».

### 5.6 Multibanda · DSP-06 · prioridad 2

- **¿La uso?** En melodías y sintes de perreo. **¿Suena bien?** Las constantes son las de OTT; y apagar la subida por debajo de −66 dB evita que
  levante el ruido.
- **De fábrica, 0,3.** La mezcla baja 3,0 dB y los agudos de la melodía suben 1,7. Con 0,4 son −3,9 y +2,4: al comparar, siempre pierde por
  volumen.
- Le falta «Igualar volumen», como a Clip y Satura.
- **A la vista:** Cantidad y los tres niveles.

### 5.7 Placa · DSP-07 · prioridad 2

- **¿La uso?** En voz y caja. **¿Suena bien?** Es la placa de Dattorro, un clásico, con entrada estéreo y caída en segundos de verdad.
- **Falta un preset: «Voz de trap corta»** · `decay` 0,75 s · `predelay` 15 ms · `highCut` 9000 Hz · mezcla 0,15. «Placa de voz» (1,4 s, 35 ms) es de
  balada; el rap va más seco.
- **Falta otro sin movimiento** (`mod` 0) para el rumble de techno.
- **A la vista:** Caída, Pre-retardo, Quitar graves, Apartarse. La mezcla, en la cabecera.

### 5.8 Suave · DSP-08 · prioridad 3

- **¿Suena bien?** Sí. «El 808 hace sitio al bombo» quita 4,1-4,4 dB entre 60 y 200 Hz justo en el golpe, y empieza 20 ms antes.
- **¿Por qué no ahora?** Son 43 ms de latencia y es el más caro. Bombeo ya aparta el 808, y «Voz por encima» ya aparta el beat.
- **A la vista:** Cantidad, Desde, Hasta, Reducción máxima.

### 5.9 Glue · DSP-09 · prioridad 2

- **¿La uso?** En el bus de batería. **¿Suena bien?** Sí, y el filtro del detector lo salva cuando hay 808.

| Preset | Reduce | Queda |
|---|---|---|
| Batería de trap · De fábrica · Master con calma | 2,5-4,7 · 2,8 · 0,8 dB | igual |
| **Bus boom bap** | 8,4-11,6 dB: aplasta | umbral **−15**, compensar **+2,5** → 4,9 dB |
| **Aplastar en paralelo** | baja todo 1,7 dB; la cola, 1,2 | compensar **+18**, mezcla **0,4** → golpe −1,1, cola **+1,5**, total +0,2 |

- **A la vista:** Umbral, Ratio, Ataque, Relajación. La aguja, grande.

### 5.10 Golpe · DSP-10 · prioridad 2

- **¿La uso?** En cajas y en loops. **¿Suena bien?** Sí.
- **En dB, no de −1 a 1.** Media vuelta, +6 dB; a tope, ±15 de ataque, como el SPL. Hoy, con un bombo a −3 dBFS, 0,3 lo deja en +1,1 de pico; 0,5, en
  +5,7; y 1, en **+14,6**. Media perilla ya es demasiado.
- **Fuera «808 más corto»**: de 1000 a 900 ms. Para eso está la caída del sampler (§2.4).
- **A la vista:** Ataque y Cuerpo. «Añadir Clip detrás», a un clic.

### 5.11 Retro · DSP-11 · prioridad 3

- **¿Suena bien?** Sí, y es la pieza más completa. Vinyl y Crush ya cubren el apuro, así que puede esperar.
- **Doce perillas.** A la vista: «Todo a la vez», Muestreo, Ruido, Vaivén.
- **«Vinilo de mercadillo», con `follow` a 0,5.** Con 1, el crujido se calla en los huecos, y en una intro de boom bap el hueco es lo que suena. Con el
  transporte parado, silencio siempre. Es criterio mío: hay que oírlo.

### 5.12 Doble · DSP-12 · prioridad 2

- **¿La uso?** En cada estribillo. **¿Suena bien?** Sí: no toca el centro y en mono no vacía la voz.
- **Es también el motor de PRO-14.** Dos juegos de números para lo mismo (±8 cents y 18/26 ms contra 9 y 14): uno.
- **A la vista:** Nivel, Desafinar, Anchura.
- **Presets.** Los cinco, bien sobre papel.

---

## 6. Los efectos de hoy (DSP-13 a 35)

| Id | Qué | Veredicto | P | Tam. | Por qué |
|---|---|---|:-:|:-:|---|
| DSP-13 | Clic al encender y apagar | confirmado | 1 | M | Comparar con y sin efecto es de cada minuto, y hoy chasquea hasta en las otras pistas. Igual que PLG-07; quedarse con los 10 ms de esta ficha. |
| DSP-14 | Ganancias a escalones | confirmado | 1 | S | Comprobado en código: la ganancia cambia de golpe en cada bloque. Antes de automatizar efectos nuevos. |
| DSP-15 | Peine en la cadena de entrada | confirmado | 1 | S | Se graba dentro de la toma y no se arregla después. Igual que PLG-09. |
| DSP-16 | Limitador «Suave» | confirmado | 1 | M | Es el máster de todo lo que hago con 808. Según su medida, la distorsión de un 808 pasa de 1,75 % a cero. «Suave» solo en los recién puestos. Pide oído. |
| DSP-17 | Drive sin alias y con volumen igualado | confirmado | 2 | M | El volumen igualado importa más que el alias: sin él gana siempre el que suena más fuerte. |
| DSP-18 | Delay: tresillos, milisegundos, apartarse | confirmado | 2 | S | Tresillos, milisegundos y apartarse de la voz: los tres se usan. Pequeño. |
| DSP-19 | Lo de los lados desaparece en reverb, chorus y ping-pong | confirmado | 2 | S | Comprobado en código: la reverb suma a mono y lo de los lados desaparece. Un pad ancho entra sin sus lados. |
| DSP-20 | EQ de siete bandas | **ajustar** | 1 | M | Siete bandas y pendientes, sí: son las del EQ de FL. Con PLG-12, un solo trabajo. Las campanas igualadas no las nota nadie que haga beats: después. |
| DSP-21 | Compresor con filtro del detector | **ajustar** | 1 | S | El filtro del detector salva el bus de batería cuando hay 808: según su medida, la caja baja 0,9 dB en vez de 9,9. Con eso y la ganancia automática basta. RMS, soltada automática y anticipación, después. |
| DSP-22 | Piezas comunes: sobremuestreo, cruce, transporte | confirmado | 1 | M | No se ve, pero Clip, Satura, Tiempo y Bombeo salen de aquí. Va primero. |
| DSP-23 | Mejorar sin cambiar proyectos viejos | confirmado | 1 | S | Es la regla que evita que un tema viejo suene distinto. Sin ella no se toca ningún efecto. |
| DSP-24 | 60 presets de fábrica | **ajustar** | 2 | M | Cinco por efecto, con su efecto y escuchados. Nadie ha oído ninguno. De los 60 medí 11, y 6 hay que corregirlos. |
| DSP-25 | Sidechain para cualquier efecto | confirmado | 1 | S | Bombeo, la puerta y Suave no existen sin esto. |
| DSP-26 | El Analizador está vacío | confirmado | 3 | M | Da vergüenza, pero no para una sesión. Sale casi gratis cuando exista PLG-13. |
| DSP-27 | El vinilo suena parado | confirmado | 2 | S | Se oye ruido con todo parado. Pequeño. |
| DSP-28 | «Medios» sin traducir | confirmado | 2 | S | Una línea. Va con PLG-21. |
| DSP-29 | Un efecto más nuevo rompe el panel | confirmado | 1 | S | La v3.24 se queda en blanco entera al abrir un efecto que no conoce (provocado en el informe 90). Con efectos nuevos y sala compartida va a pasar. Va antes de añadirlos. |
| DSP-30 | Modulación al tempo | **ajustar** | 3 | S | Filtro a compás y chorus con agudos, sí. Flanger y phaser a compás, relleno. |
| DSP-31 | Puerta con espera, rango y sidechain | confirmado | 3 | S | La puerta disparada por el hat es de techno. No urge. |
| DSP-32 | Dos presets de Autotune | confirmado | 2 | S | Voz grave se usa. Dos presets, un rato. |
| DSP-33 | Automatizar los selectores | **ajustar** | 1 | S | Tiempo no sirve sin automatizar el disparo. Pero con escalón exacto: interpolado pasa por los modos de en medio y puede dar NaN. |
| DSP-34 | Masters de techno y rave por encima de 0 dBTP | confirmado | 2 | S | Pasa de 0 dBTP: al convertirlo a MP3 o AAC recorta. Va con DSP-16 y pide oído. |
| DSP-35 | El LFO que no hace nada | confirmado | 1 | S | Un LFO que no hace nada y no avisa. Con claves nuevas en cada efecto pasará a diario. |

**Números a tener a mano:**

- **DSP-14.** El primer `setParams`, sin rampa, como dice el 07. Si no, se mueve el golden.
- **DSP-16.** Según el 07, un 808 pasado 6 dB se deforma un 1,75 % con el de hoy y nada con Suave. En un máster fuerte, eso es el grave roto. Que
  nazca **Suave** solo en los recién puestos.
- **DSP-33.** Un selector automatizado se muestrea con escalón, no con rampa. Si no, pasa por los modos de en medio.
- **DSP-34.** Va con DSP-16: el mismo limitador y la misma escucha.

---

## 7. Los plugins (PLG)

| Id | Qué | Veredicto | P | Tam. | Por qué |
|---|---|---|:-:|:-:|---|
| PLG-01 | Plantillas solo mojadas; la voz llega tarde | confirmado | 1 | S | Comprobado: mezcla 1 fija. Quien grabe voz con la plantilla se oye un tiempo tarde y culpa a su tarjeta. Las mezclas propuestas (0,14, 0,25 y 0,20) son sensatas. |
| PLG-02 | Beats compuestos con la melodía ahogada | confirmado | 1 | M | Todos los beats compuestos salen con la melodía ahogada. No es cambiar un número: los EQ se afinaron así, incluida la muesca de 3,9 kHz. Con banco y crítico de oído. |
| PLG-03 | Reverb y delay entran al 100 % | confirmado | 1 | S | Pones una reverb y el sonido se va. 0,25 está bien; en un retorno, 1. |
| PLG-04 | Abrir un efecto no enseña nada | confirmado | 1 | S | Lo resuelve la ventana, PLG-11. No hacerlo dos veces. |
| PLG-05 | El fader salta al agarrarlo | confirmado | 1 | S | Un fader que salta al agarrarlo no se perdona. Comprobado en código: el pulgar no recibe el ratón. |
| PLG-06 | La automatización apunta al hueco | confirmado | 1 | M | Mover la anchura de una reverb y que se mueva otra cosa es perder un tema. Va antes que PLG-18. |
| PLG-07 | Clic al encender y apagar | confirmado | 1 | M | Es DSP-13. Una sola tarea. |
| PLG-08 | Al encender suena la cola vieja | confirmado | 1 | S | Misma tarea que PLG-07: al acabar el fundido se vacía la cola. |
| PLG-09 | Peine al grabar con mezcla parcial | confirmado | 1 | S | Es DSP-15. Una sola tarea. |
| PLG-10 | Las perillas de canal recompilan | confirmado | 2 | S | Comprobado: el mensaje ligero existe y nadie lo envía, así que girar una perilla de canal recompila el proyecto. |
| PLG-11 | Ventana de plugin común | confirmado | 1 | L | Ver dos efectos a la vez y que no se cierren solos. Es la mitad de lo que hace que FL se sienta rápido. Grande. |
| PLG-12 | EQ que se arrastra | confirmado | 1 | M | Arrastrar el punto es como se usa un EQ. Con DSP-20. |
| PLG-13 | Nivel, reducción y espectro por efecto | confirmado | 1 | M | Sin saber cuánto comprime no se puede comprimir. Lo necesitan PLG-14 y cinco efectos nuevos. |
| PLG-14 | Gráfica de compresor, limitador y puerta | confirmado | 1 | M | Compresor, limitador y puerta con la reducción a la vista. Con DSP-21. |
| PLG-15 | Gráfica de los demás | **ajustar** | 2 | L | Filtro, delay y reverb primero. A los demás les basta una perilla grande con su número. |
| PLG-16 | 69 preajustes | **ajustar** | 2 | L | Cinco por efecto como mucho, escuchados. «Paralela» quita 2,4 dB en vez de engordar: +24 y mezcla 0,5. Fuera «Respiros fuera», que se come finales de palabra, y «Escuchar en mono», que acabaría en el export. |
| PLG-17 | A/B y comparar la cadena | confirmado | 2 | S | Comparar la cadena entera es lo que uso al mezclar. Pequeño. |
| PLG-18 | Mover, duplicar, copiar y pegar | confirmado | 1 | M | Hoy el menú tiene una sola entrada. Mover y copiar efectos es de cada mezcla. Después de PLG-06. |
| PLG-19 | Guardar y cargar cadenas | confirmado | 2 | M | Mi cadena de voz se hace una vez y se usa siempre. |
| PLG-20 | Automatizar mezcla y encendido | confirmado | 2 | M | Encender un efecto solo en el estribillo. Con el escalón exacto de DSP-33. |
| PLG-21 | Ver y escribir el valor | confirmado | 1 | S | Hoy hay que esperar un globo para leer el umbral, y no se puede escribir. Las etiquetas mezclan dos idiomas. |
| PLG-22 | Marca de «automatizado» | confirmado | 2 | M | Una perilla que se mueve sola sin decir por qué desconcierta. |
| PLG-23 | Una sola lista, compacta | confirmado | 1 | M | Una sola lista en el Mixer y en el canal, sin los cuatro huecos de entrada vacíos que empujan los efectos fuera de la vista. Por sí sola sería un 2; va antes que PLG-11 y PLG-18 para no escribirlos dos veces. |
| PLG-24 | Blancos de clic | confirmado | 1 | S | El encendido mide 10 px y es lo que más pulso al comparar. Sale dentro de PLG-23. |
| PLG-25 | Analizador vacío | confirmado | 3 | M | Es DSP-26: una sola tarea. Sale casi gratis cuando exista el medidor de PLG-13. |
| PLG-26 | Drive: alias y volumen | confirmado | 2 | M | Es DSP-17. Un solo nombre para «Igualar volumen». |
| PLG-27 | Sidechain cómodo | confirmado | 2 | M | 25 pistas en la lista, incluida la propia. Quitarla y poner el bombo arriba. |
| PLG-28 | Parámetros que faltan | **ajustar** | 2 | M | Ya está repartido en DSP-18, 21 y 31. No abrir otra tarea. |
| PLG-29 | Efectos que no existen | **ajustar** | 1 | L | Clip y De-esser, ahora. Transitorios y multibanda, en la segunda tanda. |
| PLG-30 | Menú «+» | **ajustar** | 3 | S | Que buscar «voz clara» ponga el EQ ajustado es bueno. Lo demás, adorno. |
| PLG-31 | Autotune en la ventana común | confirmado | 2 | M | Comprobado en código: sin mezcla ni A/B en ninguna vista, y el encendido solo está en la Simple. El tamaño del panel no lo medí. |
| PLG-32 | Pestaña Sonido | confirmado | 3 | M | Las macros con su nombre, sí. No urge: la ventana de Prisma ya los enseña. |
| PLG-33 | Nova sin canal | confirmado | 3 | S | Un botón. Cuando se pase por ahí. |
| PLG-34 | Plugins JS | **ajustar** | 4 | M | Un productor no escribe plugins. Solo el botón de recargar y corregir la guía, que promete automatización que no hay. |
| PLG-35 | Basura en el hilo de audio | confirmado | 3 | S | No se oye. Es regla del repo y lo ordena quien lleve el motor. |

**De los 69 preajustes de PLG-16:**

- Treinta buenos antes que sesenta y nueve. Con los 60 del 07 son 129, y no se ha escuchado ninguno.
- **Fuera «Respiros fuera»** (Gate a −38): se come finales de palabra.
- **Fuera «Escuchar en mono»** (Stereo): se queda puesto y acaba en el export. Va en la escucha (§2.4).
- **«Paralela»**: compensar +24 y mezcla 0,5. Medido: todo +0,1, golpe −0,2, cola +0,7 dB. Como viene, −2,4.
- Las mezclas de los delays (0,14 a 0,28) y de las reverbs (0,12 a 0,3) son las que uso yo.

---

## 8. Lo pedido dos veces y lo que se contradice

### 8.1 Una tarea, varios nombres

| Es lo mismo | Manda |
|---|---|
| PRO-15 · DSP-01 | DSP-01, con los pads de PRO-15 |
| PRO-09 · DSP-02 | DSP-02, con el gesto de PRO-09 |
| PRO-12 · DSP-05 · PLG-29 | DSP-05 |
| PRO-14 · DSP-12 | DSP-12 |
| PLG-29 · DSP-03 y 05 | DSP-03 y DSP-05 |
| PLG-04 · PLG-11 | PLG-11 |
| PLG-07 y 08 · DSP-13 | DSP-13 |
| PLG-09 · DSP-15 | DSP-15 |
| PLG-12 · DSP-20 | un trabajo: siete bandas que se arrastran |
| PLG-14 · DSP-21 | un trabajo: el compresor con su gráfica |
| PLG-16 · DSP-24 | una sola tabla, cinco por efecto como mucho |
| PLG-23 · PLG-24 | PLG-23 |
| PLG-25 · DSP-26 | DSP-26 |
| PLG-26 · DSP-17 | DSP-17 |
| PLG-27 · DSP-25 | DSP-25 pone el motor; PLG-27, el selector |
| PLG-28 · DSP-18, 21 y 31 | repartida: no abrir otra |

### 8.2 Contradicciones, y cómo quedan

| Uno dice | Otro dice | Queda |
|---|---|---|
| V24-04: glide fijo de 0,06 s | PRO-03: manda el largo | Los dos, cada uno en su caso (§4.2) |
| V24-20: afinar con `pitch` | PRO-04: con `root` | `root`. El detector sugiere, no toca |
| PRO-09: con un compresor | DSP-02: con Bombeo | Bombeo (§5.2) |
| PLG-26: `autoLevel` | DSP-17: `match` | `match`, en todos |
| PLG-07: rampa de 4 bloques | DSP-13: 10 ms, y la línea del seco siempre escrita | DSP-13: tiene la medida |
| PRO-12 y PLG-29: de 5 a 9 kHz | DSP-05: de 2 a 12 | De 2 a 12 |
| 06: «el half-time, 0 de 13 guías» | 07: «el más nombrado del género» | Las dos son verdad. Se usa por los cortes y la puerta tanto como por la media velocidad. Va detrás de los redobles |

### 8.3 Donde no coincido con el [90](90-critico-codigo.md)

| Ficha | 90 | Yo | Por qué |
|---|:-:|:-:|---|
| PLG-10 | 1 | 2 | No la noto yo; la nota quien pase preajustes. Es fontanería: **manda el 90** |
| PLG-16 | 1 | 2 | Un preajuste malo es peor que ninguno. Entra cuando alguien los escuche |
| PLG-29 | 2 | 1 | Elegimos los mismos dos, Clip y De-esser. Yo los uso cada día |
| PLG-19 | 3 | 2 | Mi cadena de voz se hace una vez y se usa siempre |
| PLG-25 y 30 | 2 | 3 | No cambian una sesión |
| PLG-34 | 3 | 4 | Solo el botón de recargar y corregir la guía. Lo demás no lo usa quien hace beats |

**La regla:** si es fontanería, el 90. Si se toca con las manos, este.

---

## 9. Orden de construcción

Tamaños: S, M o L. **Hecho cuando** es lo que probaría yo.

### Paso 0 · Lo que suena mal hoy

PLG-03 (S) · PLG-01 (S) · PLG-05 (S) · DSP-13 con PLG-08 (M) · DSP-14 (S) · DSP-15 (S) · DSP-29 (S) · DSP-35 (S) · doble clic (S) · cortar sin clic (S) · y, con
oído, PLG-02 (M). También V24-01, del informe 00: el beat compuesto deja abierto un «Patrón 1» vacío.

**Hecho cuando:** pongo una reverb y sigo oyendo el sonido; canto con la plantilla y me oigo a tiempo; agarro un fader y no salta; enciendo y apago
diez efectos con el beat sonando y no oigo un chasquido; corto una voz en diez trozos, los muevo y tampoco.

### Paso 1 · Suena como lo escribo

PRO-01 y 02 (M y M), con zonas y caída · PRO-03 (S) · PRO-04 (S). **Una sola pasada**: tocan la misma voz del sampler.

**Hecho cuando:** un 808 en un paso dura 1,4 s o más; un Do seguido de un Sol no se ensucia; escribo Do y suena Do, ±15 cents, en los cuatro 808 de fábrica;
el slide llega a la nota al acabar; Stop calla todo en menos de 60 ms; un proyecto de la v3.24 suena igual que ayer.

### Paso 2 · Manos rápidas

PRO-07 (S) · PRO-16 con rotar, fuerza con Alt+rueda y «Hacer único» (S) · PRO-05 (M) · PRO-06 (M).

**Hecho cuando:** pruebo veinte kicks sin soltar el ratón ni perder un paso; un redoble de tresillos con rampa son dos gestos y sale igual en el `.mid`; un loop
entra en el compás.

### Paso 3 · El plugin se toca

PLG-23 con 24 (M) → PLG-06 (M) → PLG-13 (M) → PLG-11 con 04 y 21 (L y S) → EQ que se arrastra, siete bandas (M) → compresor con gráfica y filtro (M) →
PLG-18 (M).

**Hecho cuando:** tengo el EQ y el compresor de la voz abiertos a la vez, veo cuánto comprime, escribo «−18» con el teclado, y muevo el EQ delante sin que
ninguna curva cambie de dueño.

### Paso 4 · Los efectos

DSP-22 (M) · DSP-23 (S) · DSP-25 (S) · DSP-33 (S) → **Clip** (M) → **Bombeo** con el gesto (M) → **De-esser** (S) → limitador Suave (M) → **Tiempo** (M).

De uno en uno. Cada uno sale cuando pasa el §10, no cuando compila.

**Hecho cuando:** «Agacharse con el kick» es un clic y baja 6 dB ±1; las eses quedan como en la toma; un compás de Tiempo automatizado se exporta igual que se
oye; y ningún parámetro, llevado al extremo, saca un NaN.

### Paso 5 · Cabina

PRO-08 (S).

**Hecho cuando:** diez intentos de una línea son diez pulsaciones y diez tomas apiladas.

### Lo primero de la prioridad 2

En este orden: PRO-23 (S) · DSP-17 y 18 · Satura, si gana al Drive · PRO-13 · PRO-11 · PRO-20 · Placa y Doble · treinta preajustes escuchados.

---

## 10. Qué hay que escuchar antes de publicar

Un crítico que no lo haya construido, a ciegas, con el volumen igualado.

| Qué | Con qué | Pregunta |
|---|---|---|
| PLG-02 | Un beat de cada género, contra referencias | ¿La melodía está delante? ¿Sobra la muesca de 3,9 kHz? |
| «Sonar entero» | Los kits de fábrica y un beat del Compositor de cada género | ¿Se ensucia el grave? |
| Limitador Suave | 808 a +6 dB | ¿Respira o bombea? |
| Bombeo 0,6 y 0,9 | 808 largo en Do y en La# | ¿Se nota el hueco o se nota el truco? |
| Clip | Bus de batería, codo 0,25 y 0,6 | ¿Más fuerte o más roto? |
| De-esser | **Una voz cantada de verdad, con autotune** | ¿Cecea? |
| Satura y Drive | **En un móvil** | ¿Cuál se oye? |
| Tiempo | Melodía a la mitad; frenazo en el máster | ¿Se oye el fundido? |
| Placa corta | Voz de rap | ¿Se nota solo al quitarla? |
| Fundido del corte | Bombo, 808 y voz | ¿Pierde pegada? |

---

## 11. Lo que tumbo

| Ficha | Por qué |
|---|---|
| **PRO-29** Vídeo | Grande, con el codificador sin comprobar, y no hace mejor un beat |
| **PRO-31** Atajos a tu gusto | Quiero los de FL puestos, no configurarlos. Eso es PRO-16 |
| **PRO-32** Macros de proyecto | Nadie las pide y ya hay macros en Nova y Prisma |
| **PRO-33** Probabilidad y euclídeos | Una guía de cinco y cero de cinco, según el propio 06 |
| **PLG-34** Plugins JS | Un productor no los escribe. Solo el botón de recargar y corregir la guía, que promete automatización que no hay |

**Trozos que también sobran:** las campanas igualadas del EQ (DSP-20) · RMS, soltada automática y anticipación del compresor (DSP-21) · flanger y phaser a compás
(DSP-30) · las perillas de Densidad y Variación (PRO-24) · armonías y alineado (PRO-14) · quitar respiraciones y ruido (PRO-12), de momento.

---

## 12. Riesgos

1. **Demasiado a la vez.** 35 tareas mías, más las de los otros dos críticos. Mejor quince que se oyen que treinta y cinco a medias.
2. **Nadie ha escuchado nada.** Ni los prototipos ni los 129 preajustes. De doce que medí, siete hay que corregirlos.
3. **Listas que no se pueden ampliar.** Lo que nazca corto en Tiempo o Bombeo se queda corto para siempre.
4. **NaN hasta el Máster.** Un selector automatizado puede producirlo y el motor no vigila sus propios efectos.
5. **Voces que se amontonan.** Sonar entero más redobles, sin cortes, llega al tope de 64 voces (`kernel-core.ts:216`) y ensucia el grave. PRO-01 y PRO-02 salen
   juntas o no salen.
6. **Proyectos viejos.** «Sonar entero», la raíz y la curva del slide, solo en canales nuevos.
7. **PLG-02 no es cambiar un número.** Los EQ del Compositor se afinaron con la reverb al 100 %, incluida la muesca de 3,9 kHz.
8. **Tres distorsiones.** Drive, Satura y Clip. Si no se explican en una frase cada una, confunden.
9. **Latencia al cantar.** Clip en 2x, 64 muestras; Suave, 43 ms. Al grabar, solo lo que no retrasa.
10. **El `.mid` a FL.** El corte, el «sonar entero» y la raíz no viajan en un `.mid`. Los redobles, sí, si se escriben desplegados. Hay que decirlo al exportar.
11. **El de-esser se afinó con una voz sintética.** Puede cambiar con una de verdad.

---

## 13. Qué comprobé y qué no

**Medido por mí**, repetido dos veces con el mismo resultado:

| Qué | Con qué | Guion |
|---|---|---|
| Fallos de Tiempo | prototipo del 07 | `tiempo.ts`, `tiempo2.ts`, `tiempo3.ts` |
| Bombeo frente al compresor | prototipo y compresor de hoy | `bombeo.ts` |
| 808 en un móvil | Drive de hoy, Satura y su corrección | `satura.ts`, `satura2.ts`, `satura3.ts` |
| Eses | cadena vocal de hoy y prototipo | `deesser.ts` |
| Glue, Golpe, Multibanda, Paralela | prototipos y compresor de hoy | `presets.ts`, `paralelo.ts` |
| Suave | prototipo | `suave.ts` |
| Golpes del Compositor | compilador y kernel | `bateria.ts` |
| Corte de audio, y cada cuánto hace clic | compilador y kernel; WAV de fábrica | `corte2.ts`, `corte3.ts`, `azar.ts` |
| Dónde guardar lo nuevo | validador y lector de la v3.24 | `guardar-nuevo.ts` |

Los guiones están en `out/v4/critico-productor/`, que no se versiona.

**Sospechas mías que la medida tumbó:** que Suave no servía para el 808; que importaba si el de-esser va antes o después del compresor; y que el compresor del
Compositor baja siempre de 4 a 6 dB (con un bombo a −4 dBFS baja 8).

**Leído en el código:** el doble clic, los atajos libres (Alt+Mayús+R, Ctrl+Mayús+V, Alt+rueda), las mezclas fijas en 1, el pulgar del fader, la vigilancia de NaN, el panel
del Autotune sin mezcla ni A/B, y que nada de §2 existe ya.

**No comprobado:**

- **Con el oído, nada.** Tampoco con la app abierta.
- Voz cantada real. La de prueba es sintética y se acaba en 8 kHz.
- El recuento de las 61 fichas de productor: abrí 11. Los de las 38 guías son del 06.
- La noticia de los 325 millones de BeatStars y la guía de «throws» (PRO-11): las dos páginas bloquean la lectura.
- El codificador de vídeo (PRO-29) y el arrastre a FL (PRO-27).
- El coste de CPU: la máquina iba cargada.
- Del 07 no repetí la distorsión del limitador, el alias del Drive ni el filtro del detector. Los doy por buenos porque su código está en el informe.
- Los presets de Placa, Retro, Doble y Clip: juzgados sobre el papel.
- El golden con el fundido del corte: leídos sus clips, no corrido.
