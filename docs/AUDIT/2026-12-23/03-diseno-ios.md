# 03 · Dirección de diseño: lenguaje v4, «más iOS»

> Auditoría para la v4.0 · 2026-12-23 · prefijo **DIS** · app medida: v3.24.0.
> Cada dato lleva su medida o su `archivo:línea`. Las rutas de CSS y TSX cuelgan de
> `packages/ui/src/` salvo que diga otra cosa. Las capturas y los bocetos están en
> `out/v4/diseno/`, que no se versiona: todo lo que hace falta para construir está aquí.

Índice: [0 Lo esencial](#0-lo-esencial) · [1 Cómo se miró](#1-cómo-se-miró) ·
[2 Por qué no basta lo de hoy](#2-por-qué-suave-ios-no-basta) · [3 El lenguaje v4](#3-el-lenguaje-v4) ·
[4 Las piezas](#4-las-piezas) · [5 Dónde iOS no se aplica](#5-dónde-ios-no-se-aplica) ·
[6 Módulo a módulo](#6-módulo-a-módulo) · [7 El código](#7-el-código) ·
[8 Presupuesto](#8-presupuesto-de-diseño) · [9 Ítems](#9-ítems) · [10 Decisiones](#10-decisiones-que-conviene-confirmar) ·
[11 Fuentes](#11-fuentes) · [12 No comprobado](#12-no-comprobado) · [Apéndice A](#apéndice-a-tokens) · [B](#apéndice-b-piezas) · [C](#apéndice-c-equivalencias)

---

## 0. Lo esencial

**Veredicto.** «Suave (iOS)» es una buena mano de pintura sobre una app con estructura de
Windows. De sus 777 reglas, 569 (73 %) solo cambian color, radio, letra, tamaño o sombra. Lo que
hace que iOS se sienta iOS es otra cosa: jerarquía clara, letra que se lee, una pieza que siempre
es la misma pieza, y movimiento que nace donde tocaste. Eso hoy no está.

**Lo que más pesa, por orden:**

| # | Qué pasa hoy | Medida | Ítem |
|---|---|---|---|
| 1 | El botón principal no se lee | blanco sobre `#5aa9e6` = **2,54:1**; en claro, el acento como letra baja a **1,85** | DIS-01 |
| 2 | La app habla bajito | **62 %** de los `font-size` son de 11 px o menos; Prisma, 894 de 1.310 letras a 10 px | DIS-02 |
| 3 | El Mixer no usa su altura | fader fijo de **140 px** en ventanas de 440 a 595 | DIS-03 |
| 4 | Un efecto se edita por una rendija | hueco de **129 px** para un ecualizador de 301 | DIS-04 |
| 5 | El Piano Roll abre lejos de las notas | el bajo del verso: se ve **1 de 58** | DIS-05 |
| 6 | Tres pisos de barras | **126 px**, el 11,7 % de 1080; caben en 88 | DIS-12 |
| 7 | Los menús aparecen de golpe | menú de barra, contextual, efectos, paleta y panel: cinco superficies y tres radios (12, 14, 16); ninguna nace de su botón ni tiene salida | DIS-07 |
| 8 | Ventanas medidas por el escritorio, no por lo que llevan | Exportar ocupa el 30,6 % de sí misma; Stems, 33,1 %; Compositor, 36,3 % | DIS-14 |

**Lo que propongo.** Un juego de tokens nuevo para los tres temas, 18 piezas únicas y un orden de
trabajo que no rompe nada. Está probado fuera de la app, con el mismo motor (Electron 43,
Chromium 150):

- Boceto de la disposición «Mezclar» en los tres temas a 1920: **0 textos por debajo de 4,5:1**. La barra cabe hasta 1000 px.
- Los ocho acentos del usuario pasan 4,5:1 como letra y como botón, en los tres temas.
- Los muelles `linear()`, el fader elástico y el selector con `base-select` funcionan en Chromium 150.
- Meter todo el CSS de hoy en una sola `@layer`: **0 de 5.802 elementos cambian**, en cuatro combinaciones.
- Los tokens nuevos sobre la interfaz de hoy, con las 21 ventanas: la letra de menos de 11 px pasa de **1.752 caracteres a 0**, y «Clásico» no cambia nada.

**Primera tanda, por rendimiento:** DIS-05, 06, 08 (pequeños y arreglan fallos) → DIS-01, 02, 15, 16
(cambian la cara de toda la app) → DIS-03, 04, 11 (el Mixer) → DIS-07, 09, 10 (menús y controles) →
DIS-12, 13 (barra y ventanas) → el resto.

---

## 1. Cómo se miró

- **App viva.** Instancia de QA sin ventana, 1920×1080, con un beat de trap y efectos en tres pistas.
  21 ventanas en oscuro, claro y acrílico. Además: barra, 4 menús de la barra, menú de canal, menú de
  efectos, paleta, atajos, Inicio, confirmación, panel de escucha, Autotune simple y avanzado.
  «Componer» y «Mezclar» a 1280×720, 1920×1080 y 3440×1439.
- **Medido con un guion dentro de la página**: contraste real de cada texto con lo que tiene detrás
  (mezclando transparencias), tamaño de letra por carácter, blancos de clic, porcentaje de la
  ventana que lleva algo y hasta dónde llega el contenido.
- **Leído**: `theme/*`, `docs/THEMING.md`, `docs/PLAN.md` (v3.19 a v3.24), la auditoría del 17-dic,
  y el código del shell, los widgets, el Mixer, el Piano Roll y los menús.
- **Normas de Apple** consultadas hoy (ver [Fuentes](#11-fuentes)).
- **Aviso sobre las capturas**: la herramienta de QA deja los `<canvas>` en negro si se pide un
  recorte por selector. Las rejillas vacías que se ven en algunos montajes no son un fallo de la app.

---

## 2. Por qué «Suave (iOS)» no basta

| Causa | Prueba | Qué pide |
|---|---|---|
| **Es pintura, no estructura** | 73 % de sus reglas solo cambian la piel; 126 con `:hover`, 6 con `:active` | Rehacer barra, cabeceras de ventana y secciones |
| **Todo pesa lo mismo** | 10, 11 y 12 px son el 90 % de los tamaños puestos con token; 121 de los 154 `font-weight` son 600 | Escala con saltos y pesos |
| **Seis controles segmentados distintos** | Exportar, Ajustes, Compositor, Editor de canal, Rack y Piano Roll. Ninguno se desliza | Una pieza |
| **El acento hace de todo** | botón, letra, borde, LED de efecto, foco, onda, arco | Repartir papeles: acción, encendido, grabar, aviso |
| **Tres colores de «encendido»** | `.fx-led.on` azul de 8 px, `.rack-led.on` verde redondo de 12, `.pl-led.on` verde cuadrado de 12 | Un LED |
| **El radio del usuario no llega** | 17 radios distintos en `native.css`; 165 de 196 en píxeles fijos | Todo cuelga de `--radius` |
| **Medidas sueltas** | 29 alturas, 23 huecos, 15 espaciados de letra, 33 sombras, 65 mezclas de color | 5 alturas, 8 huecos, 5 sombras |
| **Letras haciendo de iconos** | 97 glifos en 19 formas; cerrar es «✕» en 20 sitios y «×» en 13 | Iconos |
| **Secciones en MAYÚSCULAS** | 25 reglas en 15 archivos | Mayúscula inicial. Apple también las dejó |
| **Nada nace donde tocas** | un solo `transform-origin` en el CSS del shell (`shell/shell.css:874`), y no es de un menú | Origen y salida |

Lo que **sí** está bien y se conserva: las ventanas acrílicas opacas, el blur solo en lo que flota, el
foco visible, los nombres de FL, la escala automática, las paletas de canvas por tema, y sobre todo
el **panel de Orbit Autotune**. Su modo Simple (402×676) es ya lo más cercano a iOS que tiene la app:
un selector arriba, preguntas en vez de parámetros («¿Cómo quieres sonar?», «Fuerza», «Tu voz») y el detalle en otra pestaña.
Es la referencia interna de este informe.

---

## 3. El lenguaje v4

### 3.1 Siete reglas

1. **El contenido es opaco; lo que flota es cristal.** Menús, popovers, avisos y hojas. Nada más.
2. **Una cosa, una pieza.** Si dos ventanas eligen entre tres opciones, usan el mismo control.
3. **Lo que tocas responde en el mismo fotograma.** La animación viene después y nunca hace esperar.
4. **Las superficies nacen de donde pulsaste y vuelven allí.**
5. **Un color, un significado.** Verde: encendido o sonando. Acento: selección y acción. Rojo: grabar o borrar. Ámbar: solo o aviso.
6. **Cada ventana tiene una acción principal como mucho**, abajo a la derecha, y se lee a dos metros.
7. **Denso donde se trabaja, holgado donde se decide.** Rejillas apretadas; ajustes, exportar e inicio con aire.

### 3.2 Letra

**Inter Variable**, autoalojada: 352 KB en WOFF2, licencia OFL 1.1, ejes de peso (100–900) y de tamaño
óptico (14–32), cifras tabulares. Es la familia libre más cercana a la de Apple y está entre las que
el dueño admite. Segoe UI Variable queda como alternativa en Ajustes. No propongo San Francisco: no
he comprobado que su licencia deje incluirla.

| Estilo | Tamaño/línea | Peso | Tracking | Uso | Sustituye a |
|---|---|---|---|---|---|
| `micro` | 10/12 | 600 | +0,02 em | **solo en canvas y marcas de escala** | 9 y 10 px en canvas |
| `caption` | 11/14 | 500 | +0,006 em | etiqueta de perilla, unidades, contador | `--text-2xs`, `--text-xs` |
| `small` | 12/16 | 450 | 0 | secundario, segmentado, tira del Mixer | `--text-sm` |
| `body` | 13/18 | 450 | −0,006 em | texto, menús, listas, campos | `--text-md`, `--text-sm` de lectura |
| `headline` | 13/18 | 600 | −0,008 em | título de ventana, cabecera de grupo | cabeceras en mayúsculas |
| `title3` | 15/20 | 600 | −0,014 em | título de panel, nombre de la pista elegida | `--text-lg` |
| `title2` | 17/22 | 650 | −0,018 em | BPM y posición | — |
| `title1` | 22/28 | 700 | −0,022 em | título de hoja, LUFS del Analizador | — |
| `large` | 28/34 | 700 | −0,024 em | Inicio | — |

- **Dónde se cambia**: en `UI_FONTS` (`theme/appearance.ts:41`), no solo en el CSS. La letra y el radio llegan a `<html>` por
  estilo en línea (`:166`) y ganan a cualquier hoja.
- **Que le llegue a quien ya usa Orbit.** Tocar cualquier ajuste de Apariencia guarda los seis a la vez (`:239`), así que mucha
  gente tiene escrito `uiFont: "system"` y `uiGlassMenus: false` sin haberlo elegido. Hace falta una migración de una sola vez:
  si vale lo de fábrica de la v3, pasa a lo de fábrica de la v4. Quien usa «Clásico» se queda como está.
- **Mínimo 11 px** fuera de canvas. Apple da 11 pt como mínimo en iOS y 10 en macOS, con 13 por defecto en el escritorio.
- `font-variant-numeric: tabular-nums` en todo número que cambia: BPM, posición, dB, LUFS, CPU.
- `text-wrap: balance` en títulos de hoja, `pretty` en ayudas. Ningún párrafo pasa de 68 caracteres.
- Nada de `opacity` para apagar texto: hay 99 reglas con opacidad entre 0,3 y 0,8 (no todas sobre texto). Se usa `--text-dim`.
- Se acaban las MAYÚSCULAS: «Afinación y voces», no «AFINACIÓN Y VOCES».

### 3.3 Color

Todos los valores están en el [Apéndice A](#apéndice-a-tokens). Los que más pesan:

| Token | Oscuro | Claro | Acrílico | Qué es |
|---|---|---|---|---|
| `--bg` | `#0e0f12` | `#e3e5ea` | tinte del usuario, 50 % | escritorio |
| `--chrome` | `#17181c` | `#f6f7f9` | tinte del usuario, 42 % | barra y laterales |
| `--window` | `#1b1c21` | `#f1f2f5` | `#15161a` | ventana, siempre opaca |
| `--cell` | `#25262c` | `#ffffff` | `#212329` | grupo, tarjeta, tira |
| `--raised` | `#4a4d58` | `#ffffff` | `#4b4e5a` | pulgar del segmentado |
| `--text` | `#f1f2f5` | `#15171c` | `#f6f7f9` | letra |
| `--text-dim` | `#aeb2bd` | `#565b68` | `#c9ccd4` | letra secundaria |
| `--text-faint` | `#7d818d` | `#7b808d` | `#8e93a0` | **solo iconos y adornos, nunca letra** |
| `--fill-1/2/3` | tinta `120 124 140` al 32/22/14 % | `110 116 130` al 22/15/10 % | `142 147 163` al 32/22/14 % | pista, botón, campo |
| `--on` | `#3dbb66` | `#2a9d50` | `#3dbb66` | encendido |
| `--rec` | `#e6564b` | `#d23f34` | `#e6564b` | grabar, borrar |
| `--warn` | `#e6b04a` | `#ad7a05` | `#e6b04a` | solo, aviso |

En acrílico, el fondo y la barra salen de `--glass-tint` y `--glass-alpha`: el tinte y la transparencia de Ajustes siguen
mandando (probado con otro tinte y con el 80 % de vidrio). El texto secundario es el que ya validó `acrylic-contrast.test.ts`.

**El acento se parte en cuatro.** El usuario elige uno; los demás se calculan en OKLCH. Así cualquier
color que elija se lee:

| Token | Fórmula en oscuro | En claro | En acrílico | Para |
|---|---|---|---|---|
| `--accent-fill` | `oklch(from var(--accent) min(l,.53) c h)` | igual | igual | botón principal, con letra blanca |
| `--accent-mark` | `max(l,.68)` | `min(l,.6)` | `max(l,.68)` | arco, deslizador, curva, borde de selección |
| `--accent-ink` | `max(l,.76)` | `min(l,.48)` | `max(l,.8)` | letra e icono en color |
| `--accent-soft` | 18 % sobre transparente | 16 % | 18 % | fondo de lo elegido |

**Contraste medido con los valores finales** (los ocho acentos, en Chromium):

| Pareja | Oscuro | Claro | Acrílico |
|---|---|---|---|
| texto / ventana | 15,2 | 16,0 | 16,9 |
| secundario / ventana | 8,0 | 6,1 | 11,2 |
| secundario / relleno (la peor mezcla) | 4,8 | 5,1 | 5,8 |
| blanco / `--accent-fill` (peor de los ocho) | 4,71 | 4,71 | 4,71 |
| `--accent-ink` / ventana (peor) | 7,0 | 5,1 | 8,2 |
| `--accent-ink` / `--accent-soft` (peor) | 5,6 | 4,8 | 6,5 |
| `--accent-mark` / ventana (peor) | 5,3 | 3,2 | 5,7 |
| letra de borrar / fondo de borrar | 5,9 | 4,5 | 6,2 |

Dos trampas que salieron al medir, para no repetirlas. Con `min(l,.55)` y el croma subido un 15 %, el
verde y la menta se salen de sRGB y el blanco baja a 4,4 y 4,2. Y el acento crudo como arco, en claro,
queda en 1,06:1 contra su pista (menta). Por eso el relleno es `min(l,.53) c h` y existe `--accent-mark`.

### 3.4 Materiales

| Superficie | Relleno | Desenfoque | Canto |
|---|---|---|---|
| Menú, popover, aviso | `--mat-popup`: oscuro `rgb(38 40 47/.76)`, claro `rgb(252 252 254/.78)`, acrílico: tinte del usuario al 70 % | 30 px y saturación 1,7 (claro 1,8; acrílico 34 px y 1,8) | línea interior de 0,5 px y luz arriba |
| Hoja | ventana al 94 % | el mismo | igual |
| Ventana interna | opaca, en los tres temas | ninguno | línea interior de 0,5 px |
| Velo de hoja | negro al 42 % (claro: tinta fría al 22 %) | **ninguno** | — |

- En acrílico manda lo de siempre: el desenfoque del escritorio lo pone Windows sobre la ventana
  (`apps/desktop/src/main/index.ts:223`), `backdrop-filter` va solo en lo que flota, y las
  opacidades no se apilan. No se toca esa arquitectura.
- **El cristal de los menús pasa a venir encendido.** Hoy viene apagado (`theme/appearance.ts:97`) y es
  lo primero que se echa en falta. El interruptor de Ajustes se queda. En acrílico los menús ya son de vidrio y siguen siéndolo.
- Apple dice lo mismo: el cristal, para la capa de controles; «don't use Liquid Glass in the content layer».
- El velo no desenfoca la app entera. Hoy sí, 10 px a pantalla completa (`theme/native.css:3688`).

### 3.5 Radios

Seis radios, todos calculados desde el que elige el usuario (`--radius`, 8 px de fábrica):

| Token | Con 8 | Uso |
|---|---|---|
| `--r-xs` | 4 | pasos, marcas |
| `--r-sm` | 7 | controles de 24 |
| `--r-md` | 9 | controles de 28 a 32, fila de menú, campo |
| `--r-lg` | 12 | grupo, tarjeta, tira |
| `--r-xl` | 16 | ventana, popover |
| `--r-2xl` | 22 | hoja |

- **Curva continua.** `corner-shape: superellipse(1.4)` con el radio multiplicado por **1,25**. Contra el
  trazado de esquina de iOS, el error de área baja de 760 a 234 px (radio de 128 px): un 69 % menos que
  la esquina redonda normal. Mi primera cuenta (1,7 y ×1,53) salía peor que no hacer nada: 1.006.
- Las cápsulas siguen con `999px` y sin `corner-shape`.
- **Concéntricos**: menú de 14 con 5 de margen → fila de 9. Tarjeta de 12 con 4 → pieza de 8.
- Donde no exista `corner-shape`, el factor vuelve a 1 solo (`@supports`).

### 3.6 Elevación

Cinco sombras, con la luz siempre arriba: `--e-1` pulgares, `--e-2` tarjeta suelta, `--e-3` ventana,
`--e-4` menú y popover, `--e-5` hoja y panel de efecto. Cada una lleva un canto de 0,5 px en vez de
borde. La ventana de atrás baja a `--e-2` y su título a `--text-dim`.

### 3.7 Espacio y alturas

- Espacio: **2, 4, 8, 12, 16, 20, 24, 32**.
- Alturas: **20** marca densa · **24** barra de ventana · **28** normal · **32** principal y búsqueda · **40** celda y cápsula de transporte.
- Blanco mínimo: 24 px. Si la pieza se ve más pequeña, su zona de clic crece sin que se note, con `::after { inset: -3px }`.
- Barra de ventana 44. Celda 40, o 44 con subtítulo. Margen de ventana de formulario: 20.

### 3.8 Movimiento

Cuatro muelles, escritos como `linear()`. Los números salen de resolver el muelle, no de copiar una curva:

| Token | Respuesta · amortiguación | Dura | Al 98 % | Se pasa | Para |
|---|---|---|---|---|---|
| `press` | 0,16 s · 1,00 | 220 ms | 149 ms | 0 % | pulsar botón (`scale: .965`), icono (`.92`) |
| `snap` | 0,26 s · 0,82 | 340 ms | 163 ms | 1,1 % | segmentado, interruptor, menú, popover |
| `move` | 0,34 s · 0,94 | 380 ms | 279 ms | 0 % | ventana, hoja, aviso, reordenar |
| `pop` | 0,40 s · 0,70 | 590 ms | 198 ms | 4,6 % | confirmaciones breves (exportado, guardado) |
| `exit` | `cubic-bezier(.4,0,1,1)` | 120 ms | — | — | toda salida |
| `fade` | lineal | 100 ms | — | — | la opacidad al entrar |

| Superficie | Entra | Sale |
|---|---|---|
| Menú | `scale .9 → 1` desde la esquina más cercana al botón; opacidad en 100 ms; `snap` | `scale .97`, opacidad 0, 120 ms |
| Popover y panel | `scale .94 → 1` desde su botón; `snap` | igual |
| Ventana | opacidad y `translate` de 8 px; `move`. **Sin `scale`** | opacidad, 120 ms |
| Hoja | `translate` de 12 px y `scale .98`; `move` | 120 ms |
| Aviso | sube 16 px; `move` | baja 8 px, 120 ms |

- **Con transiciones y `@starting-style`, no con `@keyframes`.** Así, cerrar a mitad de la entrada sigue desde donde iba. Medido
  fotograma a fotograma en las cinco superficies, completas y cortadas a los 90 ms: ningún salto.
- Solo se animan `translate`, `scale` y `opacity`. **En reposo no queda ninguno puesto** (valen `none`): uno fijo, o un
  `will-change`, descoloca los menús con `position: fixed` de dentro. Lo avisa `editors/playlist/playlist.css:229`.
- La ventana no lleva `scale` para que el puntero siga exacto desde el primer fotograma: los editores leen `getBoundingClientRect()` en cada gesto.
- **Se apaga en un solo sitio**: con `data-motion='off'`, o con la preferencia de Windows, los seis tiempos pasan a 1 ms.
  Los interruptores van en los tokens, fuera de las capas: un token sin capa gana siempre a uno con capa.
- `prefers-reduced-transparency` deja los menús opacos; `prefers-contrast: more` sube el texto secundario y las líneas.

### 3.9 Iconos

- Retícula de 24, trazo de 1,7 pintado a 16 px, puntas redondas. Play, parar y grabar van rellenos.
- Uno por herramienta. Hoy la onda sirve para cuatro cosas, y Compositor e Info del proyecto comparten
  icono, igual que Editor de canal e Historial (`shell/window-catalog.ts:133,176,185,201,230,247,255`).
- Faltan unos 30 para retirar los 97 glifos: cerrar, más, chevrones (4), marca, duplicar, lápiz, pincel,
  tijera, borrar, bloquear, estrella (2), reproducir, bucle, dado, compartir, descargar, carpeta, reloj,
  persona, altavoz, silencio, filtro, onda por tipo (seno, sierra, cuadrada), envolvente, curva.
- En una cápsula, o todo iconos o todo texto. No se mezclan.

---

## 4. Las piezas

El CSS completo está en el [Apéndice B](#apéndice-b-piezas): 0 colores literales según el detector del
propio repo (`tools/eslint/color-literal.js`), sin `!important` y sin `[data-style]`. Las clases llevan prefijo `o-`: hoy ya
existen `.menu`, `.toast` y `.sel`, y sin él las piezas nuevas pisarían la interfaz vieja el primer día (me pasó en el boceto).

| Pieza | Medidas | Comportamiento |
|---|---|---|
| **Botón** | 28 alto, 12 de margen, cápsula. 24 denso, 32 principal, 40 en Inicio | Cuatro papeles: relleno (`--accent-fill`, uno por ventana), tintado, gris, sin fondo. Borrar: tintado en rojo. Encima: velo del 7 %. Pulsado: 13 % y `scale .965` |
| **Botón de icono** | 28 redondo; 24 en barras | Gris apagado; encima, relleno y letra plena; encendido, acento suave. Tooltip siempre, con el atajo |
| **Cápsula de iconos** | iconos de 24 o 28, 2 de margen | Agrupa por función: herramientas, zoom, transporte |
| **Segmentado** | 28 alto, casillas iguales | El pulgar se desliza con `translate: calc(var(--i) * 100%)`. Flechas mueven, `role="tablist"` o `radiogroup`. Hasta 5 opciones; más de 5, selector |
| **Interruptor** | 40×22, pulgar 22×18 | Verde. El pulgar se estira a 25 al pulsar. Versión densa 28×16 |
| **Deslizador** | pista 4, pulgar 24×18, zona 20 | Relleno `--accent-mark`; bipolar desde el centro. Valor a la derecha, tabular. Doble clic, valor de fábrica |
| **Perilla** | 22, 28, 36 y 44 | Pista de 270° siempre visible; arco desde el mínimo, o desde el centro si es bipolar. Etiqueta y valor debajo desde 36. En las de 22 y 28, el valor sale en una burbuja al arrastrar. Clic en el valor: escribirlo |
| **Fader** | pulgar 24×30, pista 4, alto libre (140 a 420) | Se mueve con `translate` y `100cqh`: sin medir en JS. Marcas a la derecha; el medidor usa la misma ley |
| **Lista agrupada** | tarjeta de radio 12 | Cabecera `headline` encima, nota de 11 px debajo |
| **Celda** | 40, o 44 con subtítulo; icono 24 | Nombre a la izquierda, control a la derecha. Línea desde donde empieza el texto. Chevron si lleva a otro sitio |
| **Campo** | 28; búsqueda 32 | Relleno suave, sin borde. Foco: anillo de 2 px `--accent-ink`. Error: anillo rojo y la frase debajo |
| **Selector** | 28 o 24, cápsula con doble flecha | `<select>` con `appearance: base-select`: conserva teclado y lector de pantalla, y su lista usa el mismo material que los menús |
| **Menú** | mínimo 200, radio 14, fila de 28 | Ver abajo |
| **Popover** | radio 16, margen 14, 280 a 420 | Nace de su botón, sin flecha. Escape y clic fuera lo cierran |
| **Hoja** | radio 22, margen 20, 300 a 560 | Título centrado, botones de ancho completo si son 2 o 3. Sobre `<dialog>`, como hoy |
| **Aviso** | cápsula de 44, abajo al centro | Icono, frase y una acción. 4 s; se queda si pasas por encima; los errores no se van solos. Dos a la vez como mucho |
| **Ventana** | radio 16, barra de 44 | Una sola barra: título, herramientas del módulo y botones |
| **Barra** | 44, huecos de 8 | Izquierda, qué estoy viendo. Centro, herramientas. Derecha, añadir, «más» y cerrar |

**Cómo se abre un menú en la v4** (DIS-07)

1. **Al bajar el botón del ratón**, no al soltarlo. Hoy es `onClick` (`shell/MenuBar.tsx:443`, `shell/menu-list.tsx:362`).
2. **Pulsar, arrastrar y soltar** ejecuta la fila. Si sueltas enseguida y sin moverte, el menú se queda abierto.
3. Crece desde la esquina que toca al botón y sale en 120 ms.
4. **Submenús con tolerancia.** Hoy se cierran en cuanto el puntero roza otra fila (`shell/menu-list.tsx:256`), así que ir en diagonal falla. Se espera 90 ms si el puntero va hacia el submenú.
5. Cada fila: icono, nombre, atajo. La columna de la marca solo existe si alguna fila la usa (hoy los nombres del menú Archivo empiezan a unos 64 px del borde).
6. Los menús de canal, pista y clip abren con **una fila de acciones rápidas**: silenciar, solo, color, renombrar. El de canal tiene hoy 482 px de alto.
7. Borrar va el último, en rojo, tras una línea.
8. Si la lista es larga (18 efectos), no es un menú: es un **popover con buscador**. El de efectos ya tiene buscador y grupos (`editors/mixer/EffectMenu.tsx:35`); le faltan icono, una línea de qué hace y nacer de su botón.

---

## 5. Dónde iOS NO se aplica

1. **Blancos de 44 pt.** Con ratón bastan 24, y 28 en lo frecuente.
2. **Rejillas, notas, pasos y clips.** Radio 3 a 6, sin sombra y sin muelle. Una nota está donde la sueltas en ese mismo fotograma.
3. **Medidores, cursor y posición.** Sin suavizado de adorno. Un medidor con rebote miente.
4. **Perillas.** iOS no las tiene. Se quedan, con arrastre vertical, modo fino, rueda y doble clic.
5. **Hover, clic derecho, atajos y foco de teclado.** Se quedan todos. Nada se esconde tras una pulsación larga ni un gesto.
6. **Varias ventanas a la vez**, que se redimensionan y se desacoplan. Ni pila de pantallas ni pestañas abajo.
7. **Rebote al final del scroll.** En una línea de tiempo confunde dónde está el compás 1.
8. **Cristal en el contenido.** Ni en la rejilla ni en las ventanas.
9. **Preguntar antes de actuar.** Aquí se deshace. La hoja se reserva para cuando se pierde trabajo.
10. **Títulos enormes** en los editores. `large` solo en Inicio.
11. **Nombres.** Channel Rack, Piano Roll, Playlist y Mixer se llaman como en FL (`shell/window-catalog.ts`).
12. **Aire.** El Mixer sigue enseñando 20 pistas a 1920. El espacio que sobra se convierte en recorrido de fader, no en margen.

---

## 6. Módulo a módulo

Las medidas de «hoy» son iguales en los tres temas salvo que se diga. «Lleno» es el porcentaje de la
ventana que lleva algo. «Pequeños» son los controles de menos de 24 px.

### 6.1 Barra superior y transporte — DIS-12

**Hoy.** Tres pisos: título 38, menús y transporte 44, navegación 44. 5 de los 16 controles del
transporte miden menos de 24 px; el LED de saturación, 7. «Patrón» y «Canción» llevan cada uno su
triángulo: son dos botones de reproducir, más pausa y parar. Cuatro botones para dos cosas. Swing, tempo a mano y tonalidad
gritan igual que el BPM.

**v4.** Dos pisos, 88 px.

- **Fila 1 (36, arrastra la ventana).** Los ocho menús, `body`. En el centro, el nombre del proyecto y
  un punto si hay cambios; a su lado, «Próxima toma · compás 2 · Voz» cuando haya pista armada. A la
  derecha, nivel del Master, CPU, aviso de saturación (blanco de 24) y los botones de Windows.
- **Fila 2 (52).** Izquierda: segmentado Rack · Piano Roll · Playlist · Mixer, con icono, y «más».
  Centro: **cápsula de transporte de 40**: segmentado Patrón|Canción, parar, play redondo de 32 en
  acento (el mismo botón pausa), grabar con su menú, posición y BPM en `title2`, compás, tonalidad,
  metrónomo y auriculares. Derecha: buscar, Navegador, Claude, Guía, Ajustes y Exportar.
- **Un solo play, como en FL**: el modo se elige y el play es uno. Espacio y la tecla L hacen lo mismo que hoy.
```
| Archivo Editar Crear Grabar Audio Mezcla Ver Ayuda        * Neón mojado               CPU 7 %   _  []  x |  36
| [Rack|Piano Roll|Playlist|Mixer] ...   ( Patrón|Canción  parar PLAY grabar  17:3  141.0 BPM  4/4  Sol m
|                                          metrónomo auriculares )     buscar navegador claude guía ajustes [Exportar] |  52
```

- La flecha del BPM abre un popover: marcar tempo, swing con su deslizador, cuenta atrás. Swing se ve
  en la cápsula solo si no es 0. El modo enfoque es un icono y sigue en Ver.
- **Al estrechar**: ≤1560 la búsqueda es una lupa; ≤1400 los editores se quedan en icono y la
  tonalidad entra en el popover; ≤1280 Exportar es un icono. Probado en el boceto a 1280, 1100 y 1000: dos
  filas y los ocho menús a la vista. El modo «≡» queda para menos de 1040.
- El nombre corto «Rack» se añade al catálogo (`short`), no se escribe a mano.

### 6.2 Navegación — DIS-12, DIS-27

**Hoy.** «Más herramientas» es una lista de 621 px de alto. «Organizar» describe disposiciones con texto.
El atajo del buscador se lee a 3,64 (oscuro) y 2,89 (claro). En claro, «Navegador» en acento: 1,96.

**v4.** El pulgar del segmentado marca la ventana de delante; un punto de 4 px, las que están abiertas.
«Más» es un popover de 420 px en tres columnas, con icono, nombre y atajo, y los cinco grupos que ya
existen en el catálogo. «Organizar» enseña cuatro miniaturas de 72×48: Componer, Mezclar, Arreglar y
Grabar voz.

### 6.3 Browser — DIS-29

**Hoy.** 240 px de ancho, filas de 26. La cabecera se lleva 175 px en cinco pisos. Los nombres se cortan
(«Snare Boom Bap…») mientras a la derecha quedan unos 60 px guardados para dos botones ocultos.

**v4.** Cabecera de 88: búsqueda de 32 y una fila de filtros que se desliza. La fila lleva tipo,
Filtros y Cuadra. El volumen de escucha y «Al soltar audio» pasan a un popover junto a la búsqueda; el pack y el recuento, al pie. Fila de 28: icono de 20 por tipo, nombre en `body`, BPM o duración en `caption`. La
estrella y el «más» aparecen **encima** del final del nombre, con un degradado, sin reservarle sitio; y
están siempre en el menú. La fila que suena enseña su onda de 40×16 con el avance. Ancho de fábrica 264.

### 6.4 Channel Rack — DIS-19

**Hoy.** 737×930, lleno al 19,9 %; el contenido acaba al 46,6 % del alto. 32 de 54 controles son
pequeños. Dos perillas idénticas y sin nombre. «Añadir canal» y «Carpeta» se tocan. En claro, el nombre
del canal elegido se lee a 1,99.

**Los pasos vacíos casi no se ven: entre 1,13 y 1,35:1 en los tres temas.** Ya se había arreglado (C-15) con un borde en
`rack.css`, pero `theme/native.css:2722` lo quita y repinta el fondo. El test `rack-step-contrast` sigue en
verde porque solo mira `rack.css`. Va en DIS-06: es pequeño y se nota en cada sesión.

**v4.**

- **La ventana mide lo que lleva**: 44 de barra, 28 de filtros, 20 de encabezados, 40 por canal y 40 para añadir. Con seis canales, unos 370 px en vez de 930.
- **En «Componer», el hueco de debajo lo ocupa el Editor de canal** del canal elegido. Eliges un canal
  y ves a la vez sus pasos, su sonido y sus notas. Si no hay al menos 320 px libres, el Rack crece como hoy.
- Fila de 40: LED de 9 px (blanco de 24), nombre de 132 con su barra de color, volumen y pan de 24,
  pista del Mixer. **El volumen llena desde la izquierda y el pan desde el centro**: ya no se confunden.
  Encabezado fijo: «Vol», «Pan», «Pista».
- Pasos de 28 de alto, radio 5, 3 de hueco y 8 entre grupos. Vacío: `--step-a` a 1,5:1 y `--step-b` a 1,96:1, para que los
  grupos de cuatro se cuenten de un vistazo. Encendido: **color del canal**, con la cuenta de `--accent-mark` (en claro, un
  verde o un amarillo crudo sobre gris se queda en 1,1). La fuerza se lee como altura de relleno.
- Los filtros en cero se ocultan, salvo el activo. El contador se lee (hoy 1,75 en oscuro, 1,59 en claro).
- «Añadir canal» es la última fila de la lista, a lo ancho, con «Nueva carpeta» a la derecha.

### 6.5 Piano Roll — DIS-05, DIS-06, DIS-34

**Hoy.** Abre siempre a la misma altura, con Sol5 arriba (`editors/pianoroll/PianoRoll.tsx:95`), y guarda un solo sitio por
proyecto, no por canal (`:189`). En «Bajo · Verso», 58 notas entre las teclas 27 y 50, se ve una. 107 de
126 letras a 10 px. Dos filas de herramientas en texto, sin un icono. La etiqueta del carril se lee a
**1,34**: `theme/native.css:2904` aclara el fondo y nadie cambió la letra. El marco del minimapa es ámbar,
que en el resto de la app significa «solo», y sus notas van en azul aunque el canal sea amarillo.

**v4.**

- **Centrar en las notas** al abrir y al cambiar de canal o patrón. Si el rango cabe, se centra; si no,
  la mediana de lo que se ve. Sin notas: Do2 en bajos y 808, Do4 en el resto. El sitio se recuerda por
  canal y patrón. Va en un módulo puro con test (`scroll-to-notes.ts`).
- Una barra de 44: canal, patrón, cápsula con dibujar, pincel y cortar, rejilla, cuantizar y dos popovers. **Armonía**: nota,
  escala, bloquear y acorde. **Generar**: arpegiar y riff. Velocidad y Fantasma, dos iconos a la derecha.
- **Barra de selección**: al elegir notas aparece abajo una cápsula de 40 con «3 notas» y octava, slide,
  trocear, strum, humanizar. Sin selección, esas acciones siguen en «más» bajo «Todo el patrón», que es
  lo que hacen hoy.
- Teclas: letra oscura sobre blanco (7:1 o más), solo en los Do y al pasar. Carril: fondo de ventana y letra plena.
- Minimapa de 24 px con marco neutro y notas del color del canal.

### 6.6 Playlist — DIS-20

**Hoy.** Tres puntos por pista: grabar (6 px), silenciar (12) y color (13). Parecen lo mismo. En oscuro y
acrílico, la «M» del LED tiene **contraste 1:1** con su fondo: no se ve; en claro, 2,85. Los títulos de clip van a 9 px
(`editors/playlist/Playlist.tsx:1156,1458,1582`). 37 de 51 controles son pequeños. Bajo la última pista,
el vacío es más claro que las pistas y llama más.

**v4.**

- Cabecera: barra de color de 4×26 (clic: cambiarlo), nombre en 13/500, **M y S de 22×20 con letra**,
  grabar solo si la pista tiene entrada, y el número de pista del Mixer.
- Clip: cuerpo teñido al 26 % del color, canto de 0,5 px, título de **11/600** sin banda. La tinta del
  título es el color al 62 % sobre el texto en oscuro y al 38 % en claro: medido por encima de 4,5 con los siete colores.
  Elegido: anillo de 2 px y cuerpo al 40 %.
- El vacío usa el fondo de las pistas, sin rejilla, y termina con una fila «Añadir pista».
- Barra: versión del arreglo (nueva y renombrar, en su menú), rejilla, el patrón que pinta el clic, y a la derecha «Pista» y
  «más». Con clips elegidos ya cambia hoy (Dividir, Duplicar, Silenciar, Color, Borrar): eso pasa a la misma cápsula flotante
  del Piano Roll.
- Sin clips: «Elige un patrón y píntalo aquí». Sin pistas, los dos botones que ya hay: añadir pista e importar audio.

### 6.7 Mixer — DIS-03, DIS-24

**Hoy.** 1656×440. Tiras de 291 px siempre: a 1920×1080 en «Mezclar» quedan **168 px vacíos**
debajo, y a 3440 unos 260. El fader mide 140 px siempre (`editors/mixer/Mixer.tsx:125`). 407 de 625
letras a 10 px. M y S de 24×18. A 1280×720 se cortan M y S, y no se ve ni un efecto.
El medidor de pista es lineal y el fader va con otra ley, pero comparten marcas: a 0 dBFS el medidor
llega arriba del todo, donde la marca dice «+6» (`widgets/LevelMeter.tsx:15` contra `editors/mixer/meter-scale.ts:54`).

**v4.**

- **Las tiras se estiran** y el fader se queda con lo que sobra: de 140 a 420 px. Es barato: el arrastre
  ya calcula con la altura real (`widgets/Fader.tsx:65`). Solo hay que quitar la constante `FADER_H`, sus cuatro usos y el
  `align-items: flex-start` de `editors/mixer/mixer.css:17`. En el boceto a 1920×1080 el fader pasa de 140 a unos 370.
- **Medidor de pista y fader, una sola ley** (`faderTickPos`). Las marcas valen para los dos y se ve cuánto te pasas de 0.
- Tira de 72: color, nombre en 12/600, pan de 28 bipolar, fader y medidor, dB (clic: escribirlo), M y S
  de 28×22. La salida solo aparece si no va al Master, y el canal que entra («← Bombo»), si no se llama igual que la pista.
  Las dos están siempre en la columna derecha. El Master conserva sus LUFS y su propia escala en dB.
- Filtro en la barra: Todas · Con señal · Buses. Las pistas sin usar, en `--text-dim`.
- **Columna derecha de 304**, en grupos: *Tono* (espectro y graves, medios, agudos y anchura, que se
  pliega), *Entrada*, *Efectos*, *Envíos*, *Salida*. Cadena vocal y Voz por encima van a la barra; Grabar salida, al grupo Salida.
- A 1280×720: la tira pierde primero la ruta, luego el número. M, S y dB no se cortan nunca.

### 6.8 Cadena y editor de efectos — DIS-04

**Hoy.** Una columna de 300 de ancho y 406 de alto. A la lista de efectos le quedan **129 px** para 761 de contenido. El
ecualizador mide 301 y el compresor 153, así que se editan por una rendija, y abrir uno no lo trae a la
vista. El compresor son perillas en inglés, sin curva ni reducción. El menú de efectos no tiene iconos.

**v4.**

- Fila de 36: LED, nombre, un dato vivo a la derecha (−4,2 dB de reducción, 4 bandas, 22 %) y chevron. Se reordena arrastrando.
- **Clic en la fila: panel propio**, como ya hace Autotune (`editors/mixer/Mixer.tsx:1749`). 470 px,
  barra con interruptor, nombre, pista, preset y cerrar. Pueden estar dos abiertos a la vez para comparar.
- Cuerpo: **una gráfica de 170 px y las perillas de 44 en fila**, con nombre en español y valor. Compresor: curva con el
  punto del umbral y barra de reducción. Ecualizador: la curva que ya existe, a todo el ancho. Reverb: la
  caída. Delay: los rebotes. Distorsión: la curva de la forma.
- La gráfica se arrastra. La perilla y el punto son el mismo valor.

### 6.9 Prisma y Nova — DIS-30

**Hoy.** Prisma: 894 de 1.310 letras a 10 px, 133 tarjetas iguales. Las notas del teclado se leen a 1,67
en oscuro y **1,01 en acrílico**. «AFINACIÓN Y VOCES» se parte en dos líneas. Cuatro macros «Libre»
apagadas ocupan media tarjeta. Nova es la misma idea con otro CSS: sus ocho perillas no llevan valor y mezclan idiomas
(«Octave», «Anchura»), y sin canal solo ofrece un párrafo.

**v4.**

- **Un solo navegador de presets** (`kit/PresetBrowser`): categorías a la izquierda con icono y contador
  legible; tarjeta de 52 con icono de 24 en el color de su categoría, nombre en 13/500 y etiquetas en `caption`.
- La tarjeta que suena enseña un nivel. «Audición al pasar» es un interruptor.
- Barra: canal y preset a la izquierda; anterior, siguiente, renombrar canal y Escuchar a la derecha. El teclado, las octavas y
  «Teclado del PC» se quedan abajo.
- Macros de 44 px. Las libres se pliegan en una celda «4 libres».
- Grupos con el estilo de lista: Capas, Afinación y voces, Filtro, Envolvente **dibujada**.
- Nova: la misma ventana, con valor en cada perilla. Sin canal, botón «Añadir canal de Nova».

### 6.10 Editor de canal — DIS-22

**Hoy.** 840×630, lleno al 28,9 %. 43 controles en una sola tarjeta «INSTRUMENTO», en cuatro filas sin orden. Nombres en español
e inglés mezclados («Nivel», «Cutoff», «Env→Filt»), y perillas sin valor. 279 de 370 letras a 10 px. La
pestaña activa se lee a 3,82, y en claro a 1,85.

**v4.** Segmentado Sonido · Efectos · Mezcla en la barra, con Escuchar, Preajustes y Piano Roll a la derecha. Los 43 controles,
en ocho grupos con nombre: **Tono** (6), **Unísono** (3), **Filtro** (5, con su curva), **Envolvente** (4, dibujada: 100 px y cuatro
puntos que se arrastran), **Envolvente de modulación** (6), **LFO** (5, con su onda), **Color** (6) y **Macros** (8). En un sampler
manda la **Muestra**: onda de 120 px con inicio, final y bucle, y **Zonas de teclado** plegado. Perillas de 36 con valor. Todo en
español; el término inglés, en el tooltip. A menos de 700 px, una columna: así cabe bajo el Rack.

### 6.11 Automatización, LFO, Enrutado y Editor de audio — DIS-35

**Hoy.** *Automatización*: 9 px en el lienzo, herramienta activa a 3,94 (claro 2,01), y vacía es un formulario
arriba a la izquierda. *LFO*: 780×572, lleno al 13,8 %. *Enrutado*: el puerto de envío se lee a 2,24, y los
puertos salen recortados por el borde de la tarjeta. *Editor de audio*: diez acciones en texto, en tres filas, y una onda
maciza y saturada de lado a lado.

**v4.** La misma barra en las cuatro: qué edito, herramientas en cápsula, zoom, «más». Punto de 10 px con blanco de 20 y
una burbuja con el valor mientras arrastras. Texto de lienzo a 10/600. Automatización vacía: tres
celdas (destino, parámetro, dónde) y «Crear» abajo a la derecha. LFO: tarjeta con la onda viva y la
ventana a su medida. Enrutado: puertos enteros de 14 px, con blanco de 24. Onda: color de la pista al 70 %, pico y RMS en
dos tonos.

### 6.12 Exportar — DIS-14, DIS-23

**Hoy.** 605×820, lleno al 30,6 %. El botón principal, abajo a la izquierda y a 2,54:1. Las cabeceras, a 3,1 en claro.

**v4.** Hoja de 480 y alto a medida. Las tres tarjetas de destino de hoy, con icono y resultado («WAV de 24 bits y MP3 · −14 LUFS»).
Qué exportar, en segmentado. El volumen medido, en una celda con su barra y el objetivo. «Más opciones»
se despliega. Pie de 60: repetir a la izquierda, **Exportar a la derecha**. Al exportar, el pie se vuelve
barra con cancelar; al acabar, aviso con «Abrir carpeta».

### 6.13 Ajustes — DIS-21

**Hoy.** 840×782, lleno al 39,3 %. Siete pestañas. La ayuda
sale unas veces a la derecha del control y otras debajo. En claro, la pestaña activa se lee a 1,87. En la fila de acentos el azul sale dos veces: el
primero de la lista y el personalizado, sin decir cuál es cuál.

**v4.** Barra lateral de 200 con icono de color por sección y la búsqueda arriba. A la derecha, **listas
agrupadas**: nombre a la izquierda, control a la derecha, y la ayuda debajo del grupo, en 11 px. Tema:
Auto · Claro · Oscuro · Acrílico, con sus miniaturas. Acento: los ocho y «Otro…» con su nombre. «Clásico» se conserva en Aspecto.

### 6.14 Compositor — DIS-23

**Hoy.** 672×840, lleno al 36,3 %. Cinco filas de opciones con dos estilos distintos, y cabeceras en mayúsculas. «Componer», que
es la razón de la ventana, solo tiene borde: pesa igual que el género elegido.

**v4.** Todo lo que hay, en cinco grupos. **Género**: rejilla de 3×2 con icono y BPM típico, la variante en segmentado y la frase
de qué va a sonar. **Carácter**, en segmentado. **Tu estilo**: perfil, «Entrenar con una carpeta» y las dos zonas para soltar,
como celdas con icono. **Ajustes**: tonalidad, escala, tempo, forma, densidad («Poco» a «Lleno») y sonidos nuevos. **Partes**:
ocho fichas que se encienden. Pie: semilla y dado a la izquierda, dónde cae en segmentado, y a la derecha «Otro beat» y
**Componer**, relleno. Alto a medida.

### 6.15 Inicio y diálogos — DIS-32, DIS-36

**Hoy.** Inicio es una lista de texto, sin iconos, y los recientes son solo nombres. La confirmación desenfoca toda la app
y el Inicio no: dos velos para lo mismo. El de atajos tiene otra sombra. Con el escritorio vacío, las cuatro disposiciones
son otra lista de texto.

**v4.** Hoja de 560. Título `large`. Las cuatro acciones de hoy, como celdas con icono de 32: **Grabar voz sobre un beat**, Nuevo
beat, Desde una plantilla (se despliega ahí mismo) y Abrir. **Recientes** en lista, con una miniatura de 40 hecha con los
colores de sus clips, el BPM y la tonalidad. Hoy `project.recent()` solo da ruta, nombre y si existe (`orbit-api.d.ts:253`): ese
resumen se guarda junto al reciente al guardar el proyecto. Pie: «Empezar con el proyecto vacío» y la casilla de mostrarlo al abrir.

Escritorio vacío: las cuatro disposiciones con la misma miniatura que «Organizar». Un solo velo, sin desenfoque. Confirmar: la
acción segura arriba y rellena; borrar, en rojo.

### 6.16 Historial — DIS-35

**Hoy.** 672×572. Se lee, pero todo es igual: un punto y una frase. Algunas frases son jerga interna: «Automatizar mixer:volume»,
«1 clip(s)», «Insertar eq en mixer 1». Las versiones guardadas, al fondo.

**v4.** Segmentado Cambios · Versiones. Agrupado por tiempo («Ahora», «Hace 5 min»). Icono por tipo de cambio, y el autor
en `caption`. Frases en español de productor: «Volumen de Bajo, automatizado», «EQ en Bombo». Lo deshecho queda debajo de la
línea del presente, en `--text-dim`. Clic vuelve ahí, como hoy.

**Info del proyecto.** Hoy, doce fichas numéricas iguales, con «Arrangements» y «Samples» en inglés. v4: título, autor y notas en
una lista; debajo, las cifras sin caja, en `title3` con su etiqueta.

### 6.17 Colaboración — DIS-23

**Hoy.** Habla en técnico: «Arráncalo aquí (o con npm run server) y escucha en ws://localhost:7900». Crear y
unirse, seguidos en la misma columna. «Crear sala», a media ventana. Cabecera a 3,49 y 3,1.

**v4.** Dos tarjetas: **Crear una sala** y **Unirme a una**. El código, en `title1` y con botón de copiar. Tu nombre y tu
papel, en una lista. Las personas cerca, que ya se descubren solas, con inicial y color. Contraseña, plazas, quién puede entrar
(«Solo este PC» o «Mi red») y la dirección del servidor, en «Más opciones», donde sigue el botón de iniciarlo a mano.

### 6.18 Separar stems — DIS-14, DIS-23

**Hoy.** 571×725, lleno al 33,1 %. «Descargar» es la única salida cuando falta el modelo y parece texto suelto. 11
de 15 controles son pequeños.

**v4.** Sin modelo, la primera tarjeta manda: icono, «Falta el modelo (166 MB, una vez)» y **Descargar**
relleno, con progreso; lo demás se puede ir dejando listo debajo. Origen, en selector. Voz, melodía y bajo, con interruptor.
Batería, en segmentado: por piezas, entera o sin ella. Lo que se va a crear, como fichas de color y no como lista de puntos.
Pie: «Ajustes de IA» a la izquierda, **Separar** a la derecha, y la nota de que nada sale del equipo.

### 6.19 Apuntador — DIS-33, DIS-35

**Hoy.** 620×763, lleno al 5,6 %. Vacío, una frase gris. El selector de pista, arriba y suelto.

**v4.** Vacío: icono, frase y «Elegir pista»; arrastrar una pista sigue valiendo. Con letra: Inter 600 de 28 a 64 px, la línea
actual en `--text`, la siguiente en `--text-dim` y lo pasado en `--text-faint` (a ese tamaño basta 3:1: es la única letra que
puede usarlo); el avance usa `move`. El tamaño, en la barra. Es lo único de la app que se lee de lejos: aquí sí hay aire.

### 6.20 Live — DIS-31

**Hoy.** Lo que suena y lo que está en cola sí se distingue, con el color del patrón. Pero en reposo las 30 tarjetas son el mismo
gris, no van ordenadas por canal y hay nombres repetidos (dos «Bombo · Verso»). El estado es un «▶» y un «…» escritos, y no se
ve cuánto falta para que entre lo siguiente. 363 de 713 letras a 10 px. «STOP», en inglés.

**v4.** **Rejilla por canal**: cada columna, un canal con su color; cada fila, una parte. Tarjeta de 84.
Quieta: tinte del 14 %. En cola: anillo que late al pulso. Sonando: tinte del 45 % y barra con el avance del bucle. El tinte
en reposo permite buscar con la vista; el avance dice cuándo entra. «Parar todo» en rojo suave. El menú de clic derecho no cambia.

### 6.21 Analizador — DIS-28

**Hoy.** En silencio enseña **−120,7 y −240,0 en verde**, como si estuviera bien. El Mixer ya resolvió esto
(`loudnessReadout`, `editors/mixer/meter-scale.ts:114`); el Analizador solo pone «—» si no hay número (`scope/ScopePanel.tsx:29`), y −240 lo es. Las
etiquetas, a 3,36 y 3,18. Las líneas de 100, 1k y 10k son lo que más
se ve del panel.

**v4.** En silencio, «—» en gris. Tres cifras en `title1`. Debajo, una barra de −30 a 0 LUFS con la marca del objetivo. El
color sale de la distancia al objetivo: verde a ±1, ámbar por encima. Líneas de frecuencia en `--separator`.

### 6.22 Orbit Autotune

La referencia. Solo cambia a las piezas nuevas: segmentado, interruptor, perilla con valor, y el material del panel.

---

## 7. El código

### 7.1 Veredicto

**Partir primero, absorber después, y nunca las dos cosas en el mismo commit.**

- Solo partirlo dejaría dos verdades: 526 clases viven a la vez en `native.css` y en otros 38 archivos.
- Absorberlo de golpe son 5.299 líneas sin red.
- `native.css` gana por especificidad: 842 veces `[data-style='soft']`. Cada pieza nueva tendría que
  pelear contra eso. Las capas (`@layer`) lo resuelven.

### 7.2 El experimento de las capas

Copié el DOM vivo con las 21 ventanas abiertas (5.802 elementos) y las 45 hojas de estilo. Comparé
unas 547 propiedades de cada elemento, más `::before` y `::after`:

| Organización | Oscuro | Claro | Acrílico | Clásico |
|---|---|---|---|---|
| Todo lo de hoy en **una** capa | **0** | **0** | **0** | **0** |
| Tres capas (base, módulos, suave) | 9 | 9 | 24 | 0 |

**Doce nombres de token ya existen hoy**: `--accent`, `--bg`, `--text`, `--text-dim`, `--warn`, `--warn-ink`, `--danger-ink`, `--on-accent`,
`--font-ui`, `--radius`, `--glass-alpha` y `--glass-tint`. Sueltos y sin capa ganarían también en «Clásico»: 4.597 de 4.956
elementos cambiarían a la vista. Por eso van con `:not([data-style='classic'])`. Así medido, en «Clásico» cambian **0**, en los tres temas.

Con tres capas cambian ganadores: el LUFS en silencio del Master **vuelve a ser verde** y las teclas negras
de Prisma cambian de fondo. Conclusión: una sola capa `hoy`, y lo nuevo por encima.

```css
/* theme/v4.css — lo primero que se importa. Los tokens van debajo, sin capa: así ganan a los de hoy. */
@layer hoy, kit, modulo;
```

```ts
// apps/desktop/electron.vite.config.ts — se borra cuando la capa `hoy` quede vacía
const capaHoy = () => ({
  name: 'orbit-capa-hoy',
  enforce: 'pre' as const,
  transform(code: string, id: string) {
    const f = id.split('?')[0]!.replaceAll('\\', '/');
    if (!f.endsWith('.css') || !f.includes('/packages/ui/src/')) return;
    if (/@layer\s/.test(code)) return; // lo nuevo ya dice en qué capa vive
    return { code: `@layer hoy {\n${code}\n}`, map: null };
  },
});
```

Probado con Vite 7.3.6 sobre `native.css`, `tokens.css`, `settings.css` y `playlist.css` de verdad: los envuelve, y una pieza que
ya declara su capa pasa intacta. Las ventanas desacopladas copian las hojas en orden (`shell/DetachedWindow.tsx:89`), así que heredan las capas.

Ojo con los 8 `!important` que hay (`theme/base.css` 4, `theme/tokens.css` 3, `settings/settings.css` 1): en capas,
el `!important` de abajo gana al de arriba. No hay ningún `@import` en el CSS de la app, así que envolver es seguro.

### 7.3 Carpetas

```
packages/ui/src/
  theme/v4.css           orden de las capas, fuente y tokens de los tres temas (Apéndice A)
  theme/compat.css       @layer kit: nombre viejo → valor nuevo (Apéndice C). Se borra al final
  theme/fuente/          InterVariable.woff2 y su licencia
  theme/suave/           native.css partido: 01-menus.css … 19-tinta.css
  kit/                   kit.css y una pieza por archivo (Button, Segmented, Menu…)
  kit/presence.ts        lógica pura con test: cuándo se desmonta lo que está saliendo
  editors/mixer/mixer.css   ya absorbido: @layer modulo { … }, sin [data-style]
```

### 7.4 Orden de trabajo

| Paso | Qué | Aspecto | Puerta para seguir |
|---|---|---|---|
| 0 | `tools/qa/css-volcado.mjs`: el experimento de 7.2, hecho herramienta | igual | se ejecuta en menos de un minuto por tema |
| 1 | Partir `native.css` en sus 18 secciones, en el mismo orden (están numeradas hasta la 19; la 18 no existe) | igual | 0 diferencias |
| 2 | `v4.css` solo con el orden de capas, y el plugin | igual | 0 diferencias |
| 3 | Tokens, Inter, `compat.css`, las cuatro tintas del acento y la migración de ajustes (3.2) | **cambia todo a la vez** | contraste y capturas en los tres temas |
| 4 | `kit/` y una página de muestra con todas las piezas y estados | nuevo | 0 literales, 0 textos bajo 4,5 |
| 5 | Superficies: menú, popover, hoja, aviso, ventana | cambia | teclado y Escape en todas |
| 6 | Barra superior | cambia | 1280, 1920 y 3440 |
| 7 | Módulos, uno a uno: Mixer y efectos → Piano Roll → Rack → Playlist → Ajustes → formularios → Prisma, Nova y Editor de canal → Browser → Live, Analizador y el resto | cambia | su archivo de `suave/` queda borrado |
| 8 | «Clásico» pasa a ser otro juego de tokens sobre las mismas piezas | igual | se borran `suave/`, `compat.css` y el plugin |

**El paso 3, ya probado.** Es el que da miedo, porque cambia toda la app sin tocar un componente. Lo monté sobre el DOM de las 21
ventanas, con el CSS de hoy en su capa, los tokens, la tabla de equivalencias y las tintas del acento:

| | Oscuro | Claro | Acrílico |
|---|---|---|---|
| Parejas de texto bajo 4,5:1, hoy | 40 | 40 | 24 |
| Con el paso 3 | **19** | **33** | **20** |
| Caracteres de menos de 11 px | 1.752 → 0 | 1.752 → 0 | 1.752 → 0 |
| Textos con puntos suspensivos | 3 → 15 | 3 → 15 | 3 → 15 |

- Aquí se cuentan las 21 ventanas a la vez; en la sección 8, una a una. Por eso no dan lo mismo.
- Casi todo lo que queda bajo 4,5 son textos con `opacity`, botones desactivados y los fallos de DIS-06; en acrílico, además, las
  teclas (`kbd`) sobre el vidrio. Se va con cada pieza. Los doce textos que
  ahora se cortan son diez líneas de etiquetas de Prisma y Nova y dos «LFO Delay» a los que les faltan 2 px.
- **Inter es más ancha que Segoe, y a 1280 eso rompía la barra**: la segunda fila pedía 1.274 px de 1.260 y se partía en dos. También
  la de filtros del Browser (227 de 220). A 1920 no se ve. Son las únicas dos en las 21 ventanas; el Apéndice C ya trae el arreglo,
  comprobado en la app viva a 1280×720.

**Los tests que hay que mover**

- **Siete tests leen `theme/native.css` por su nombre**: `acrylic-contrast`, `acrylic-windows-opaque`,
  `compact-layout`, `nova-list-rows`, `range-slider-theme`, `semantic-ink-contrast` y `toolbar-fit`. El paso 1 les
  da una función común que junta los trozos. `semantic-ink-contrast` corta por el título «19. Tinta de los estados»: ese comentario se conserva.
- **Ocho leen `theme/tokens.css`**, y desde el paso 3 podrían seguir en verde mirando valores que ya no se pintan: justo lo que pasó
  con los pasos vacíos. `acrylic-contrast`, `semantic-ink-contrast` y `rack-step-contrast` tienen que leer también `v4.css` y
  `compat.css`. `appearance` fija «sin vidrio en los menús» de fábrica: cambia con la migración, a conciencia. `type-scale` fija los
  cinco tamaños de hoy y vale hasta que `tokens.css` se absorba.
- `toolbar-fit` y `compact-layout` fijan los anchos de la barra de hoy. Se reescriben en el paso 6.
- `mixer-meter-scale` sigue valiendo: comprueba que las marcas no se pisan a 140 px, y el fader nunca baja de ahí. También fija la
  fórmula de `widgets/Fader.tsx`: no se toca. `rack-step-contrast` hay que ampliarlo (DIS-06).
- «Clásico» **no se elimina**: con las piezas hechas, son unas 40 variables (radio 4, sin cristal, tiempos a 1 ms, Segoe UI).

### 7.5 Contratos de THEMING.md que cambian

| Hoy dice | Pasa a | Por qué se puede |
|---|---|---|
| Las entradas, solo opacidad | Menús y paneles también con `scale`; ventanas, con `translate` | Los menús se miden con `offsetWidth`, que ignora las transformaciones (`shell/menu-list.tsx:81`). El comentario de `theme/native.css:18` está anticuado |
| Los `<select>` son nativos | Siguen siéndolo, con `appearance: base-select` | Es el mismo elemento, con su teclado. Solo cambia quién pinta la lista |
| Escala de 5 tamaños | 9 estilos, con peso y tracking | Los cinco valores siguen dentro, menos los 10 px |
| Menús opacos de fábrica | Cristal de fábrica | El interruptor se queda |
| El acento es estado, no adorno | Igual, y más estricto | — |
| Ventanas acrílicas opacas | Igual | — |

### 7.6 La razón de la regla 4 ya no es cierta

`CLAUDE.md` dice que `getComputedStyle()` no resuelve una variable que apunta a otra. En este Chromium **sí**: con
`--b: var(--a)` devuelve el color. Lo que no resuelve es un `color-mix()` suelto, y eso se arregla
declarando la variable con `@property … syntax: '<color>'`. Con eso, las paletas `--pl-*`, `--pr-*`, `--au-*` y `--vt-*`
podrían salir de los tokens y seguir al acento. **Es una regla del dueño: no se toca sin su visto bueno.** Mientras tanto se cumple tal cual (DIS-26).

---

## 8. Presupuesto de diseño

Para que no vuelva a crecer. Lo mide un guion en la app viva, como el que se usó aquí (DIS-18):

| Qué | Hoy | Tope v4 |
|---|---|---|
| Parejas de texto por debajo de 4,5:1 (oscuro / claro / acrílico) | 38 / 43 / 17 | 0 |
| Letra de menos de 11 px fuera de canvas | 183 declaraciones | 0 |
| Radios distintos | 17 | 6 |
| Alturas distintas | 29 | 5 |
| Huecos distintos | 23 | 8 |
| Sombras | 33 | 5 |
| Curvas y tiempos | 25 | 4 muelles, 1 salida y 1 fundido |
| Mezclas de color fuera de `theme/` | 65 | 0 |
| Glifos haciendo de icono | 97 | 0 |
| Controles sin 24 px de blanco | Mixer 85, Playlist 37, Rack 32 | 0 |
| `[data-style='soft']` | 842 | 0 |
| Píxeles de barras a 1080 | 126 | 88 |

Primero **avisa**. Solo falla en lo que ya llegó a cero, igual que se hizo con los tiempos de los tests.

---

## 9. Ítems

Valor: 5 = se nota en cada sesión. Esfuerzo: S, M, L.

| Id | Título | Tipo | Valor | Esf. | Existe |
|---|---|---|---|---|---|
| DIS-01 | Relleno, marca y tinta del acento: que el botón principal se lea | fallo | 5 | M | no |
| DIS-02 | Inter Variable y escala de letra con mínimo de 11 px, sin mayúsculas | diseño | 5 | M | parcial |
| DIS-03 | El Mixer llena su ventana: fader elástico y medidor con la misma ley | diseño | 5 | M | no |
| DIS-04 | Cada efecto se edita en su panel, con gráfica | mejora | 5 | M | parcial |
| DIS-05 | El Piano Roll abre donde están las notas | fallo | 5 | S | no |
| DIS-06 | Pasos vacíos, teclas, carril y LED que no se ven (1:1 a 1,67) | fallo | 5 | S | parcial |
| DIS-07 | Un solo menú: nace del botón, con iconos, y se puede arrastrar y soltar | diseño | 5 | M | parcial |
| DIS-08 | Escape cierra cualquier panel flotante | fallo | 4 | S | parcial |
| DIS-09 | Un control segmentado, con pulgar que se desliza | diseño | 4 | M | parcial |
| DIS-10 | Interruptor, deslizador, campo y selector únicos | tecnología | 4 | M | parcial |
| DIS-11 | Perilla con pista, centro y valor a la vista | mejora | 4 | S | parcial |
| DIS-12 | Barra superior de 126 a 88 px | diseño | 5 | L | no |
| DIS-13 | Ventana con una sola barra y sus herramientas dentro | diseño | 4 | L | no |
| DIS-14 | Ventanas a la medida de su contenido | mejora | 4 | S | no |
| DIS-15 | Esquinas continuas, y todas siguiendo el radio del usuario | tecnología | 3 | S | parcial |
| DIS-16 | Muelles `linear()`, salidas y un solo apagado | tecnología | 4 | S | parcial |
| DIS-17 | CSS por capas: partir `native.css` y absorberlo por módulos | mejora | 4 | L | no |
| DIS-18 | Presupuesto de diseño medido en la app | tecnología | 3 | S | parcial |
| DIS-19 | Channel Rack legible, y el Editor de canal en su hueco | diseño | 4 | M | no |
| DIS-20 | Playlist: M y S con letra, clips con título legible | diseño | 4 | M | no |
| DIS-21 | Ajustes como lista agrupada con barra lateral | diseño | 4 | M | no |
| DIS-22 | Editor de canal por secciones, con envolvente dibujada | diseño | 4 | M | no |
| DIS-23 | Exportar, Compositor, Stems y Colaboración: la misma hoja | diseño | 3 | M | no |
| DIS-24 | Un color, un significado, y un solo LED | mejora | 3 | S | no |
| DIS-25 | Tema automático según Windows | función | 3 | S | no |
| DIS-26 | Paletas de canvas que siguen al tema y al acento | tecnología | 3 | M | no |
| DIS-27 | Iconos en vez de letras, y uno por herramienta | mejora | 3 | M | parcial |
| DIS-28 | Analizador: silencio en «—» y cifras grandes | fallo | 3 | S | parcial |
| DIS-29 | Browser: nombres enteros y cabecera de dos pisos | diseño | 3 | M | no |
| DIS-30 | Prisma y Nova: un solo navegador de presets, con color | diseño | 3 | M | no |
| DIS-31 | Live por canales, con color en reposo y avance | diseño | 3 | M | parcial |
| DIS-32 | Inicio con acciones e ilustración de los recientes | diseño | 3 | M | parcial |
| DIS-33 | Estados vacíos con un botón | diseño | 3 | S | parcial |
| DIS-34 | Piano Roll: barra de selección | diseño | 4 | M | no |
| DIS-35 | Automatización, LFO, Enrutado, Editor de audio, Historial y Apuntador al día | diseño | 2 | M | no |
| DIS-36 | Un solo velo, sin desenfocar toda la app | mejora | 2 | S | no |

### Detalle de los que no son de un módulo

**DIS-01 · El acento, regla a regla.** `var(--accent)` sale 481 veces en 39 hojas. No hay que pensarlas una a una:

| Hoy | Cuántas | Pasa a |
|---|---|---|
| `color: var(--accent)` | 100 | `--accent-ink` |
| fondo `var(--accent)` con letra encima (`.exp-export`, `.stems-primary`, `.collab-btn.primary`…) | 23 reglas | `--accent-fill` |
| fondo sin letra encima | 36 | `--accent-mark` |
| borde, trazo o relleno a secas (`border-color`, `stroke`, `fill`, `accent-color`…) | 135 | `--accent-mark` |
| dentro de otra medida (`1px solid`, `2px solid`, anillos de `box-shadow`) | 102 | `--accent-mark` |
| dentro de `color-mix()` | 85 | se queda: son velos |

El borde de un botón relleno usa `--accent-fill`, como su fondo.

**DIS-06 · Lo que no se ve.** Seis arreglos de una línea, sin esperar al resto: pasos vacíos del Rack (`theme/native.css:2722`, a
`--step-a` y `--step-b`), etiqueta del carril (`theme/native.css:2904`), teclas de Prisma (`editors/prisma/prisma.css:712`), la «M» del LED
de la Playlist, los puertos del Enrutado y las cabeceras con opacidad 0,7. El test `rack-step-contrast` pasa a leer también lo que
`suave` repinta: hoy vigila un borde que no se dibuja.

**DIS-08 · Escape.** Hoy `widgets/FloatingPanel.tsx:78` solo escucha si el foco está dentro, y al abrir con el ratón no lo
está: el panel de escucha no se cierra (probado dos veces). Una pila de capas (`kit/overlay-stack.ts`, pura y con test):
Escape cierra la última que se abrió. Si estás escribiendo, el primer Escape deja el campo y el segundo cierra. Al abrir, el
foco va al panel; al cerrar, vuelve al botón.

**DIS-13 · Una sola barra.** Hoy título (32) y herramientas (41) son dos franjas: 73 px en la Playlist. Pasan a 44.
`shell/InternalWindow.tsx` deja un hueco en la cabecera y cada módulo publica ahí sus herramientas con un portal
(`<WindowTools>`). El subtítulo sale de `shell/window-subtitles.ts`. Botones: «más» (ayuda, desacoplar, ajustar al contenido),
maximizar y cerrar. Se hace módulo a módulo: el que no publique nada enseña solo su título. Vale también para la ventana desacoplada.

**DIS-14 · A la medida.** La causa es `shell/window-placement.ts:45`: el alto es una parte del escritorio (`fh: .86` en Exportar,
`.88` en Compositor, `.76` en Stems), sin mirar qué lleva la ventana. La regla gana `fit: 'content'`: alto del contenido más 44, nunca
menos que la caja de fábrica ni más que su parte del escritorio. Para Exportar, Compositor, Stems, Colaboración, Info del proyecto,
LFO e Historial. Doble clic en la barra: ajustar otra vez. Si el usuario ya la movió, manda él, como hoy.

**DIS-16 · Salidas.** `usePresence(abierta)` mantiene montada la superficie 120 ms más, con `data-state="out"` y
`pointer-events: none`, para que nunca estorbe un clic. La lógica va en `kit/presence.ts`, sin React. Con el movimiento apagado, 0 ms.

**DIS-18 · Medidor.** `tools/qa/diseno.mjs` abre las 21 ventanas en los tres temas, saca la tabla de la sección 8 y la compara con
`tools/qa/diseno-presupuesto.json`. Se pasa antes de cada versión.

**DIS-25 · Tema automático.** No hay rastro de `prefers-color-scheme` ni de `nativeTheme` en la interfaz ni en el escritorio.
Añadir `'auto'` a la preferencia (`theme/theme.ts:13`), que se resuelve a oscuro o claro con `matchMedia` y se entera de los cambios.
De fábrica sigue siendo oscuro.

**DIS-33 · Vacíos con salida.** Icono de 32, frase corta y uno o dos botones, siempre centrado:

| Dónde | Frase | Botón |
|---|---|---|
| Channel Rack | Sin canales todavía | Añadir canal · Componer un beat |
| Playlist | Elige un patrón y píntalo aquí | (pincel ya elegido) |
| Nova | Ningún canal usa Nova | Añadir canal de Nova |
| Editor de canal | Elige un canal | Selector de canales |
| Editor de audio | Ningún clip abierto | Importar audio · Grabar |
| LFO | Nada se mueve solo todavía | Añadir LFO a… |
| Apuntador | Elige la pista de la voz | Selector de pistas |
| Versiones | Aún no hay versiones | Guardar una |

**Riesgos que hay que vigilar**

- **Coste del cristal y de `corner-shape`.** Medir el tiempo por fotograma con el Mixer sonando, antes y después. Si pesa, `corner-shape` se queda en ventanas, menús y tarjetas grandes.
- **La letra nueva ocupa más.** En cada paso, mirar también 1280×720 y la interfaz en inglés.
- **Memoria muscular.** Mismos atajos, mismos nombres y mismos sitios relativos. Lo que se mueve (swing, tempo a mano, modo enfoque, un solo play) sale en la paleta y en las novedades.
- **`base-select` en ventanas desacopladas pequeñas**: la lista no puede salirse de la ventana. Tope de 60 % del alto y scroll.
- **Las ventanas desacopladas** copian los estilos (`shell/DetachedWindow.tsx:89`): comprobar allí la fuente, las capas y `@property`.
- **Nada de esto toca el sonido.** Los golden no deberían moverse. Si se mueve uno, el cambio está mal.

---

## 10. Decisiones que conviene confirmar

Con lo que haría yo si nadie dice otra cosa:

1. **Letra de fábrica**: Inter. Segoe queda como opción.
2. **Encendido en verde**, no en el acento. Incluye los interruptores.
3. **Cristal de los menús encendido** de fábrica.
4. **«Componer» pone el Editor de canal bajo el Rack.** Cambia una disposición que ya conoce.
5. **Paletas de canvas desde los tokens** (regla 4). Yo lo haría, al final.
6. **Un solo play con selector Patrón|Canción**, como en FL, en vez de dos botones que reproducen.
7. **Acrílico claro**: después de la v4.0. Pide otro tinte en Windows y cinco tokens propios.

---

## 11. Fuentes

- [Apple HIG, Typography](https://developer.apple.com/design/human-interface-guidelines/typography.md): 17 pt por defecto y 11 de mínimo en iOS; 13 y 10 en macOS; tabla de estilos y tracking.
- [Apple HIG, Materials](https://developer.apple.com/design/human-interface-guidelines/materials.md): el cristal, para la capa de controles; usarlo con moderación.
- [Adopting Liquid Glass](https://developer.apple.com/documentation/technologyoverviews/adopting-liquid-glass.md): botones que se vuelven menú, iconos en las filas, formas concéntricas, cabeceras sin mayúsculas, no mezclar texto e iconos en un mismo grupo.
- [MDN, `corner-shape`](https://developer.mozilla.org/en-US/docs/Web/CSS/corner-shape).
- [MDN, selectores personalizables](https://developer.mozilla.org/en-US/docs/Learn_web_development/Extensions/Forms/Customizable_select).
- [Inter](https://rsms.me/inter/), licencia OFL 1.1.

---

## 12. No comprobado

- El **acrílico con un escritorio de verdad detrás**: la instancia de QA no tiene ventana.
- El **coste en GPU** del desenfoque y de `corner-shape` con la app llena y sonando.
- La **latencia percibida** al abrir menús y ventanas.
- **Escalas de Windows al 125 y 150 %** y pantallas de densidad alta. Las líneas de 0,5 px se probaron a densidad 1.
- **Lectores de pantalla** con las piezas nuevas.
- Cuántos **nombres del Browser** se cortan: se ve en la captura, no se contó.
- La **primera apertura del Piano Roll** en un proyecto recién creado: pudo influir un sitio ya guardado. El valor de fábrica sí está en el código.
- Si las cuentas de color en JS de los **editores de canvas** aceptan `oklch()`; el `<canvas>` sí lo acepta (DIS-26).
- El tamaño de los lienzos de **Automatización y Editor de audio** mientras entra la ventana. Playlist y Piano Roll sí: usan
  `clientWidth`, que ignora las transformaciones.
- El ancho de la **interfaz en inglés** con Inter. A 1280×720 se probó en español y con el proyecto vacío.
- `native.css`, de la línea 3000 a la 5299: medido con el guion, no leído línea a línea.
- El **trazado de esquina de iOS** usado para el ajuste son los puntos conocidos de `UIBezierPath`, escritos de memoria. No los contrasté con la fuente.
- El boceto se hizo con datos de mentira y HTML suelto. Prueba el aspecto y las medidas, no el rendimiento de React. Dibuja una
  cápsula de herramientas en la Playlist que hoy no existe: ahí va el patrón que pinta el clic.

---

## Apéndice A. Tokens

Va en `theme/v4.css`. Es el archivo que se probó. Aquí sí hay literales: es `theme/`.

```css
/* Orbit v4 — tokens. Van sin capa a propósito: así ganan a los de hoy (@layer hoy) y las piezas (@layer kit) los leen. */
@layer hoy, kit, modulo;
@font-face { font-family: 'Inter Variable'; src: url('./fuente/InterVariable.woff2') format('woff2'); font-weight: 100 900; font-display: block; }
@property --accent-fill { syntax: '<color>'; inherits: true; initial-value: #2276b0; }
@property --accent-mark { syntax: '<color>'; inherits: true; initial-value: #5aa9e6; }
@property --accent-ink { syntax: '<color>'; inherits: true; initial-value: #64b3f0; }

:root:not([data-style='classic']) {   /* estos nombres ya existen hoy: acotados, «Clásico» no cambia. Acento, radio, letra y vidrio los elige el usuario */
  --accent: #5aa9e6; --font-ui: 'Inter Variable', 'Segoe UI Variable Text', 'Segoe UI', system-ui, sans-serif; --glass-alpha: .55;
  --glass-tint: #101114; --on-accent: #ffffff; --radius: 8px;
}
:root {
  --thumb: #ffffff; --thumb-lo: #e4e6ea; --thumb-line: #50545f;
  --tile-1: #5a8fe6; --tile-2: #c9742f; --tile-3: #d9574c; --tile-4: #8a63d2; --tile-5: #258f7a; --tile-6: #7b808d;
  /* geometría: todo cuelga del radio del usuario (Ajustes) */
  --corner: superellipse(1.4);
  --ck: 1.25;                                  /* radio CSS / radio que lee el ojo; ajustado al trazado de iOS */
  --r-xs: calc(var(--radius) * .5);            /* 4  pasos, clips, marcas */
  --r-sm: calc(var(--radius) * .875);          /* 7  controles de 24 */
  --r-md: calc(var(--radius) * 1.125);         /* 9  controles de 28–32, filas de menú */
  --r-lg: calc(var(--radius) * 1.5);           /* 12 grupos, tarjetas, tiras */
  --r-xl: calc(var(--radius) * 2);             /* 16 ventanas, popovers */
  --r-2xl: calc(var(--radius) * 2.75);         /* 22 hojas */
  /* alturas */
  --h-xs: 20px; --h-sm: 24px; --h-md: 28px; --h-lg: 32px; --h-xl: 40px;
  /* espacio */
  --s-1: 2px; --s-2: 4px; --s-3: 8px; --s-4: 12px; --s-5: 16px; --s-6: 20px; --s-7: 24px; --s-8: 32px;
  /* muelles (respuesta · amortiguación) */
  --spring-press: linear(0, .005 1.3%, .02 2.5%, .081 5.4%, .163 8.3%, .458 17.9%, .548 21.3%, .626 24.6%, .694 27.9%, .758 31.7%, .81 35.4%, .851 39.2%, .891 43.8%, .923 48.8%, .947 54.2%, .966 60.4%, .989 75%, 1);
  --t-press: 220ms;
  --spring-snap: linear(0, .005 1.3%, .025 2.9%, .058 4.6%, .099 6.3%, .201 9.6%, .521 19.2%, .618 22.5%, .703 25.8%, .767 28.8%, .828 32.1%, .878 35.4%, .921 39.2%, .955 43.3%, .979 47.5%, .996 52.1%, 1.006 57.5%, 1.011 69.2%, 1);
  --t-snap: 340ms;
  --spring-move: linear(0, .006 1.7%, .024 3.3%, .05 5%, .091 7.1%, .171 10.4%, .465 21.7%, .552 25.4%, .63 29.2%, .69 32.5%, .749 36.3%, .798 40%, .839 43.8%, .88 48.3%, .913 53.3%, .94 58.8%, .961 64.6%, .987 78.3%, 1);
  --t-move: 380ms;
  --spring-pop: linear(0, .006 1.3%, .024 2.5%, .062 4.2%, .113 5.8%, .221 8.8%, .583 17.5%, .688 20.4%, .779 23.3%, .854 26.3%, .915 29.2%, .961 32.1%, .996 35%, 1.019 37.9%, 1.035 40.8%, 1.046 47.5%, 1.004 76.3%, 1);
  --t-pop: 590ms;
  --ease-exit: cubic-bezier(.4, 0, 1, 1);
  --t-exit: 120ms;
  --t-fade: 100ms;
}
@supports not (corner-shape: squircle) { :root { --ck: 1; } }

:root:not([data-style='classic']), [data-theme='dark']:not([data-style='classic']) {
  --bg: #0e0f12; --danger-ink: #ff8580; --text: #f1f2f5; --text-dim: #aeb2bd; --warn: #e6b04a; --warn-ink: #f0c36a;
}
:root, [data-theme='dark'] {
  color-scheme: dark;
  --chrome: #17181c; --window: #1b1c21; --cell: #25262c; --raised: #4a4d58;
  --text-faint: #7d818d;
  --fill-ink: 120 124 140; --fill-1: rgb(var(--fill-ink) / .32); --fill-2: rgb(var(--fill-ink) / .22); --fill-3: rgb(var(--fill-ink) / .14);
  --separator: rgb(255 255 255 / .09); --hair-in: rgb(255 255 255 / .12); --hair-out: rgb(0 0 0 / .55); --spec: rgb(255 255 255 / .2);
  --accent-fill: oklch(from var(--accent) min(l, .53) c h);
  --accent-mark: oklch(from var(--accent) max(l, .68) c h);
  --accent-ink: oklch(from var(--accent) max(l, .76) c h);
  --accent-soft: color-mix(in oklab, var(--accent) 18%, transparent);
  --on: #3dbb66; --on-ink: #5fd486; --rec: #e6564b; --rec-ink: #ff8a7f; 
  --knob: #33353d; --knob-hi: rgb(255 255 255 / .1);
  --step-a: color-mix(in srgb, var(--text) 14%, var(--window)); --step-b: color-mix(in srgb, var(--text) 22%, var(--window));   /* paso vacío: 1,5 y 1,96 a 1 */
  --mat-popup: rgb(38 40 47 / .76); --mat-blur: blur(30px) saturate(1.7);
  --scrim: rgb(0 0 0 / .42);
  --e-1: 0 .5px 1px rgb(0 0 0 / .3), 0 2px 6px rgb(0 0 0 / .22);
  --e-2: 0 0 0 .5px var(--hair-out), 0 8px 24px -4px rgb(0 0 0 / .36);
  --e-3: 0 0 0 .5px var(--hair-out), 0 10px 28px -6px rgb(0 0 0 / .46), 0 28px 64px -16px rgb(0 0 0 / .5);
  --e-4: 0 0 0 .5px var(--hair-out), 0 12px 32px -6px rgb(0 0 0 / .5), 0 24px 56px -12px rgb(0 0 0 / .42);
  --e-5: 0 0 0 .5px var(--hair-out), 0 24px 80px -10px rgb(0 0 0 / .62);
}
[data-theme='light']:not([data-style='classic']) {
  --bg: #e3e5ea; --danger-ink: #b3261e; --text: #15171c; --text-dim: #565b68; --warn: #ad7a05; --warn-ink: #7a5300;
}
[data-theme='light'] {
  color-scheme: light;
  --chrome: #f6f7f9; --window: #f1f2f5; --cell: #ffffff; --raised: #ffffff;
  --text-faint: #7b808d;
  --fill-ink: 110 116 130; --fill-1: rgb(var(--fill-ink) / .22); --fill-2: rgb(var(--fill-ink) / .15); --fill-3: rgb(var(--fill-ink) / .1);
  --separator: rgb(20 24 34 / .1); --hair-in: rgb(255 255 255 / .7); --hair-out: rgb(20 24 34 / .14); --spec: rgb(255 255 255 / .9);
  --accent-fill: oklch(from var(--accent) min(l, .53) c h);
  --accent-mark: oklch(from var(--accent) min(l, .6) c h);
  --accent-ink: oklch(from var(--accent) min(l, .48) c h);
  --accent-soft: color-mix(in oklab, var(--accent) 16%, transparent);
  --on: #2a9d50; --on-ink: #1b6d3a; --rec: #d23f34; --rec-ink: #a83427; 
  --knob: #ffffff; --knob-hi: rgb(255 255 255 / 1);
  --step-a: color-mix(in srgb, var(--text) 20%, var(--window)); --step-b: color-mix(in srgb, var(--text) 30%, var(--window));
  --mat-popup: rgb(252 252 254 / .78); --mat-blur: blur(30px) saturate(1.8);
  --scrim: rgb(20 24 34 / .22);
  --e-1: 0 0 0 .5px rgb(20 24 34 / .06), 0 1px 1px rgb(20 24 34 / .06), 0 2px 6px rgb(20 24 34 / .12);
  --e-2: 0 0 0 .5px var(--hair-out), 0 8px 24px -6px rgb(20 24 34 / .14);
  --e-3: 0 0 0 .5px var(--hair-out), 0 10px 28px -8px rgb(20 24 34 / .2), 0 28px 60px -18px rgb(20 24 34 / .24);
  --e-4: 0 0 0 .5px var(--hair-out), 0 12px 32px -8px rgb(20 24 34 / .2), 0 24px 56px -16px rgb(20 24 34 / .2);
  --e-5: 0 0 0 .5px var(--hair-out), 0 24px 80px -14px rgb(20 24 34 / .34);
}
[data-theme='acrylic']:not([data-style='classic']) {
  --bg: color-mix(in srgb, var(--glass-tint) calc(var(--glass-alpha) * 91%), transparent); --text: #f6f7f9; --text-dim: #c9ccd4;
}
[data-theme='acrylic'] {
  color-scheme: dark;
  --chrome: color-mix(in srgb, color-mix(in srgb, var(--glass-tint), var(--text) 4%) calc(var(--glass-alpha) * 76%), transparent);
  --window: #15161a; --cell: #212329; --raised: #4b4e5a;
  --text-faint: #8e93a0;
  --fill-ink: 142 147 163; --fill-1: rgb(var(--fill-ink) / .32); --fill-2: rgb(var(--fill-ink) / .22); --fill-3: rgb(var(--fill-ink) / .14);
  --separator: rgb(255 255 255 / .11); --hair-in: rgb(255 255 255 / .14); --hair-out: rgb(0 0 0 / .5); --spec: rgb(255 255 255 / .26);
  --accent-ink: oklch(from var(--accent) max(l, .8) c h);
  --mat-popup: color-mix(in srgb, color-mix(in srgb, var(--glass-tint), var(--text) 5%) 70%, transparent); --mat-blur: blur(34px) saturate(1.8);
}

/* Interruptores. Van aquí y no en @layer kit: un token sin capa gana siempre a uno con capa. */
:root[data-motion='off'] { --t-press: 1ms; --t-snap: 1ms; --t-move: 1ms; --t-pop: 1ms; --t-fade: 1ms; --t-exit: 1ms; }
:root[data-glass-menus='off']:not([data-theme='acrylic']) { --mat-popup: var(--cell); --mat-blur: none; }
@media (prefers-reduced-motion: reduce) { :root { --t-press: 1ms; --t-snap: 1ms; --t-move: 1ms; --t-pop: 1ms; --t-fade: 1ms; --t-exit: 1ms; } }
@media (prefers-reduced-transparency: reduce) { :root { --mat-popup: var(--cell); --mat-blur: none; } }
@media (prefers-contrast: more) { :root:not([data-style='classic']) { --text-dim: var(--text); } :root { --separator: color-mix(in oklab, var(--text) 32%, transparent); } }
```

## Apéndice B. Piezas

Va en `kit/kit.css`. También es el archivo probado. La clase `.o` es la raíz de la app. El icono del selector es una raya provisional:
ahí va el doble chevrón.

```css
/* Orbit v4 — piezas. Una pieza = una clase, con prefijo o- (hoy ya existen .menu, .toast y .sel).
   Sin !important, sin [data-style] y sin un color literal. */
@layer kit {
  *, *::before, *::after { box-sizing: border-box; }
  .o { font: 450 13px/18px var(--font-ui); letter-spacing: -.006em; font-optical-sizing: auto; font-feature-settings: 'cv11' 0; color: var(--text); -webkit-font-smoothing: antialiased; }
  :where(.o button, .o input, .o select) { font: inherit; letter-spacing: inherit; color: inherit; border: 0; background: none; margin: 0; padding: 0; }
  .o-t-micro { font: 600 10px/12px var(--font-ui); letter-spacing: .02em; }
  .o-t-cap { font: 500 11px/14px var(--font-ui); letter-spacing: .006em; }
  .o-t-sm { font: 450 12px/16px var(--font-ui); letter-spacing: 0; }
  .o-t-body { font: 450 13px/18px var(--font-ui); letter-spacing: -.006em; }
  .o-t-head { font: 600 13px/18px var(--font-ui); letter-spacing: -.008em; }
  .o-t-3 { font: 600 15px/20px var(--font-ui); letter-spacing: -.014em; }
  .o-t-2 { font: 650 17px/22px var(--font-ui); letter-spacing: -.018em; }
  .o-t-1 { font: 700 22px/28px var(--font-ui); letter-spacing: -.022em; }
  .o-t-lg { font: 700 28px/34px var(--font-ui); letter-spacing: -.024em; }
  .o-num { font-variant-numeric: tabular-nums; }
  .o-dim { color: var(--text-dim); } .o-faint { color: var(--text-faint); }
  .o-sq { corner-shape: var(--corner); }

  /* ── Botón ── */
  .o-btn { --h: var(--h-md); position: relative; display: inline-flex; align-items: center; justify-content: center; gap: 6px; height: var(--h); padding: 0 12px; border-radius: 999px; font-weight: 500; white-space: nowrap; background: var(--fill-2); isolation: isolate; transition: scale var(--t-press) var(--spring-press), background-color 120ms, color 120ms, opacity 120ms; }
  .o-btn::before { content: ''; position: absolute; inset: 0; border-radius: inherit; background: currentColor; opacity: 0; transition: opacity 120ms; z-index: -1; }
  .o-btn:hover::before, .o-btn.is-hover::before { opacity: .07; } .o-btn:active, .o-btn.is-press { scale: .965; } .o-btn:active::before, .o-btn.is-press::before { opacity: .13; }
  .o-btn:focus-visible, .o-btn.is-focus { outline: 2px solid var(--accent-ink); outline-offset: 2px; }
  .o-btn:disabled { opacity: .38; }
  .o-btn.sm { --h: var(--h-sm); padding: 0 10px; font-size: 12px; } .o-btn.lg { --h: var(--h-lg); padding: 0 16px; font-weight: 600; } .o-btn.xl { --h: var(--h-xl); padding: 0 20px; font-size: 15px; font-weight: 600; }
  .o-btn.fill { background: var(--accent-fill); color: var(--on-accent); font-weight: 600; } .o-btn.tint { background: var(--accent-soft); color: var(--accent-ink); } .o-btn.plain { background: none; color: var(--accent-ink); padding: 0 8px; } .o-btn.danger { background: color-mix(in oklab, var(--rec) 18%, transparent); color: var(--danger-ink); }

  /* ── Botón de icono ── */
  .o-ib { position: relative; display: inline-grid; place-items: center; width: var(--h-md); height: var(--h-md); border-radius: 999px; color: var(--text-dim); transition: scale var(--t-press) var(--spring-press), background-color 120ms, color 120ms; }
  .o-ib::after { content: ''; position: absolute; inset: -3px; } .o-ib:hover, .o-ib.is-hover { background: var(--fill-2); color: var(--text); } .o-ib:active { scale: .92; }
  .o-ib.on { background: var(--accent-soft); color: var(--accent-ink); } .o-ib.sm { width: var(--h-sm); height: var(--h-sm); } .o-ib.lg { width: var(--h-lg); height: var(--h-lg); }
  .o-ib svg, .o-btn svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round; } .o-ib.solid svg { fill: currentColor; stroke: none; }

  /* ── Control segmentado: el pulgar se desliza ── */
  .o-seg { --n: 3; --i: 0; position: relative; display: inline-grid; grid-template-columns: repeat(var(--n), 1fr); padding: 2px; border-radius: 999px; background: var(--fill-2); }
  .o-seg::before { content: ''; position: absolute; inset: 2px auto 2px 2px; width: calc((100% - 4px) / var(--n)); border-radius: 999px; background: var(--raised); box-shadow: var(--e-1); translate: calc(var(--i) * 100%) 0; transition: translate var(--t-snap) var(--spring-snap), scale var(--t-press) var(--spring-press); }
  .o-seg > button { position: relative; height: 24px; padding: 0 12px; font-size: 12px; line-height: 16px; font-weight: 500; color: var(--text-dim); border-radius: 999px; transition: color 160ms; display: inline-flex; align-items: center; justify-content: center; gap: 6px; }
  .o-seg > button:is([aria-selected='true'], [aria-checked='true']) { color: var(--text); font-weight: 600; } .o-seg:has(> button:active)::before { scale: .97; }
  .o-seg > button { white-space: nowrap; } .o-seg svg { width: 15px; height: 15px; fill: none; stroke: currentColor; stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round; }

  /* ── Interruptor ── */
  .o-sw { position: relative; width: 40px; height: 22px; border-radius: 999px; background: var(--fill-1); transition: background-color 200ms; flex: none; }
  .o-sw::before { content: ''; position: absolute; top: 2px; left: 2px; width: 22px; height: 18px; border-radius: 999px; background: var(--thumb); box-shadow: var(--e-1); transition: translate var(--t-snap) var(--spring-snap), width var(--t-press) var(--spring-press); }
  .o-sw[aria-checked='true'] { background: var(--on); } .o-sw[aria-checked='true']::before { translate: 14px 0; } .o-sw:active::before { width: 25px; } .o-sw[aria-checked='true']:active::before { translate: 11px 0; }

  /* ── Deslizador ── */
  .o-sl { --p: 50%; position: relative; height: 20px; flex: 1; min-width: 80px; }
  .o-sl::before { content: ''; position: absolute; inset: 8px 0; border-radius: 999px; background: linear-gradient(var(--accent-mark) 0 0) 0 / var(--p) 100% no-repeat, var(--fill-1); }
  .o-sl::after { content: ''; position: absolute; top: 1px; left: calc(var(--p) - 12px * var(--k, 1)); width: 24px; height: 18px; border-radius: 999px; background: var(--thumb); box-shadow: var(--e-1); transition: scale var(--t-press) var(--spring-press); } .o-sl:active::after { scale: 1.12; }

  /* ── Perilla ── */
  .o-kn { display: inline-flex; flex-direction: column; align-items: center; gap: 3px; width: 56px; } .o-kn svg { display: block; overflow: visible; }
  .o-kn .pista { stroke: var(--fill-1); } .o-kn .valor { stroke: var(--accent-mark); } .o-kn .cuerpo { fill: var(--knob); } .o-kn .luz { stroke: var(--knob-hi); } .o-kn .aguja { stroke: var(--text); }
  .o-kn .l { font: 500 11px/14px var(--font-ui); color: var(--text-dim); letter-spacing: .006em; } .o-kn .v { font: 500 11px/14px var(--font-ui); font-variant-numeric: tabular-nums; }

  /* ── Fader: llena el alto que haya; el pulgar se mueve con translate, sin medir en JS ── */
  .o-fd { container-type: size; position: relative; width: 26px; flex: 1; min-height: 140px; max-height: 420px; touch-action: none; }
  .o-fd::before { content: ''; position: absolute; inset: 15px auto 15px 50%; width: 4px; translate: -50% 0; border-radius: 999px; background: var(--fill-1); }
  .o-fd > .pulgar { position: absolute; left: 50%; bottom: 0; width: 24px; height: 30px; translate: -50% calc(var(--y, 0) * (30px - 100cqh)); border-radius: calc(var(--radius) * var(--ck)); corner-shape: var(--corner); background: linear-gradient(var(--thumb), var(--thumb-lo)); box-shadow: var(--e-1), 0 0 0 .5px var(--hair-out); }
  .o-fd > .pulgar::after { content: ''; position: absolute; inset: 14px 5px; border-radius: 2px; background: var(--thumb-line); }
  .o-fd:active > .pulgar { box-shadow: var(--e-2); }

  /* ── Lista agrupada y celda ── */
  .o-grp { display: grid; gap: 6px; } .o-grp > h4 { margin: 0 12px; font: 600 13px/18px var(--font-ui); letter-spacing: -.008em; color: var(--text-dim); } .o-grp > p { margin: 0 12px; font: 450 11px/15px var(--font-ui); color: var(--text-dim); }
  .o-list { background: var(--cell); border-radius: calc(var(--r-lg) * var(--ck)); corner-shape: var(--corner); overflow: hidden; }
  .o-cell { position: relative; display: flex; align-items: center; gap: 10px; min-height: 40px; padding: 5px 12px; } .o-cell + .o-cell::before { content: ''; position: absolute; top: 0; right: 0; left: 12px; height: .5px; background: var(--separator); } .o-cell.ico + .o-cell.ico::before { left: 46px; }
  .o-cell > .g { flex: 1; min-width: 0; } .o-cell .sub { display: block; font: 450 11px/14px var(--font-ui); color: var(--text-dim); } .o-cell.tap:hover { background: var(--fill-3); }
  .o-tile { width: 24px; height: 24px; border-radius: calc(var(--r-sm) * var(--ck)); corner-shape: var(--corner); display: grid; place-items: center; color: var(--on-accent); flex: none; } .o-tile svg { width: 15px; height: 15px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }

  /* ── Campo y selector ── */
  .o-fld { display: flex; align-items: center; gap: 6px; height: var(--h-md); padding: 0 10px; border-radius: calc(var(--r-md) * var(--ck)); corner-shape: var(--corner); background: var(--fill-3); color: var(--text-dim); transition: box-shadow 140ms, background-color 140ms; } .o-fld.is-focus, .o-fld:focus-within { box-shadow: 0 0 0 2px var(--accent-ink); color: var(--text); } .o-fld svg { width: 14px; height: 14px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; }
  .o-pop { display: inline-flex; align-items: center; gap: 6px; height: var(--h-md); padding: 0 8px 0 11px; border-radius: 999px; background: var(--fill-2); font-weight: 500; white-space: nowrap; } .o-pop svg { width: 12px; height: 12px; fill: none; stroke: var(--text-dim); stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; } .o-pop.sm { height: var(--h-sm); font-size: 12px; }

  .o-sel { appearance: base-select; display: inline-flex; align-items: center; gap: 6px; height: var(--h-md); padding: 0 8px 0 11px; border: 0; border-radius: 999px; background: var(--fill-2); color: var(--text); font: 500 13px/18px var(--font-ui); }
  .o-sel::picker-icon { content: ''; width: 8px; height: 8px; margin-left: 2px; background: linear-gradient(var(--text-dim) 0 0) center / 8px 1.5px no-repeat; }
  .o-sel::picker(select) { appearance: base-select; margin: 6px 0; padding: 5px; border: 0; border-radius: calc((var(--r-md) + 5px) * var(--ck)); corner-shape: var(--corner); background: var(--mat-popup); backdrop-filter: var(--mat-blur); box-shadow: var(--e-4), inset 0 0 0 .5px var(--hair-in); max-height: 60vh; opacity: 0; scale: .9; transform-origin: 20px 0; transition: opacity var(--t-exit) var(--ease-exit), scale var(--t-exit) var(--ease-exit), display var(--t-exit) allow-discrete, overlay var(--t-exit) allow-discrete; }
  .o-sel:open::picker(select) { opacity: 1; scale: 1; transition: opacity var(--t-fade), scale var(--t-snap) var(--spring-snap); } @starting-style { .o-sel:open::picker(select) { opacity: 0; scale: .9; } }
  .o-sel option { display: flex; align-items: center; gap: 10px; height: var(--h-md); padding: 0 10px 0 9px; border-radius: calc(var(--r-md) * var(--ck)); corner-shape: var(--corner); font: 450 13px/18px var(--font-ui); color: var(--text); } .o-sel option:hover, .o-sel option:focus-visible { background: var(--fill-1); outline: 0; } .o-sel option:checked { font-weight: 600; } .o-sel option::checkmark { width: 14px; color: var(--accent-ink); }

  /* ── Material flotante: menú, popover, hoja, aviso ── */
  .o-mat { background: var(--mat-popup); backdrop-filter: var(--mat-blur); box-shadow: var(--e-4), inset 0 0 0 .5px var(--hair-in), inset 0 .5px 0 var(--spec); corner-shape: var(--corner); }
  .o-menu { width: max-content; min-width: 200px; padding: 5px; border-radius: calc((var(--r-md) + 5px) * var(--ck)); transform-origin: var(--ox, 0) var(--oy, 0); --de: .9; }
  .o-mi { display: grid; grid-template-columns: 16px 1fr auto; align-items: center; gap: 10px; height: var(--h-md); padding: 0 10px 0 9px; border-radius: calc(var(--r-md) * var(--ck)); corner-shape: var(--corner); white-space: nowrap; } .o-mi svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round; color: var(--text-dim); }
  .o-mi kbd { font: 450 12px/16px var(--font-ui); color: var(--text-dim); margin-left: 24px; } .o-mi.is-hover { background: var(--fill-1); } .o-mi.is-hover svg, .o-mi.is-hover kbd { color: var(--text); } .o-mi.danger, .o-mi.danger svg { color: var(--danger-ink); } .o-msep { height: .5px; background: var(--separator); margin: 5px 10px; } .o-mh { padding: 6px 10px 4px; font: 500 11px/14px var(--font-ui); color: var(--text-dim); }
  .o-popover { width: min(360px, 90vw); padding: 14px; border-radius: calc(var(--r-xl) * var(--ck)); transform-origin: var(--ox, 50%) var(--oy, 0); --de: .94; }
  .o-sheet { border-radius: calc(var(--r-2xl) * var(--ck)); box-shadow: var(--e-5), inset 0 0 0 .5px var(--hair-in), inset 0 .5px 0 var(--spec); background: color-mix(in oklab, var(--window) 94%, transparent); }
  .o-toast { display: inline-flex; align-items: center; gap: 10px; height: 44px; padding: 0 8px 0 14px; border-radius: 999px; }

  /* ── Ventana y barra de herramientas ── */
  .o-win { background: var(--window); border-radius: calc(var(--r-xl) * var(--ck)); corner-shape: var(--corner); box-shadow: var(--e-3), inset 0 0 0 .5px var(--hair-in); overflow: hidden; display: flex; flex-direction: column; }
  .o-win:not(.is-active) { box-shadow: var(--e-2), inset 0 0 0 .5px var(--hair-in); } .o-win:not(.is-active) .title { color: var(--text-dim); }
  .o-bar { display: flex; align-items: center; gap: 8px; height: 44px; padding: 0 10px 0 14px; flex: none; } .o-bar .title { font: 600 13px/18px var(--font-ui); letter-spacing: -.008em; display: inline-flex; gap: 8px; align-items: center; } .o-bar .sp { flex: 1; }
  .o-cap { display: inline-flex; align-items: center; gap: 2px; padding: 2px; border-radius: 999px; background: var(--fill-3); }

  /* ── Entrar y salir. Con transiciones y @starting-style, no con @keyframes: así cerrar a mitad de la
        entrada sigue desde donde iba, sin salto.
        En reposo no queda ni `translate` ni `scale` (valen none): si quedaran, los menús position:fixed de dentro se descolocarían. `usePresence` pone data-state='out' y desmonta a los --t-exit ── */
  :is(.o-menu, .o-popover) { transition: scale var(--t-snap) var(--spring-snap), opacity var(--t-fade); }
  :is(.o-sheet, .o-toast, .o-win) { transition: translate var(--t-move) var(--spring-move), scale var(--t-move) var(--spring-move), opacity var(--t-fade); }
  @starting-style { :is(.o-menu, .o-popover) { scale: var(--de); opacity: 0; } .o-sheet { translate: 0 12px; scale: .98; opacity: 0; } .o-toast { translate: 0 16px; opacity: 0; } .o-win { translate: 0 8px; opacity: 0; } }
  :is(.o-menu, .o-popover, .o-sheet, .o-toast, .o-win)[data-state='out'] { opacity: 0; pointer-events: none; transition: opacity var(--t-exit) var(--ease-exit), scale var(--t-exit) var(--ease-exit), translate var(--t-exit) var(--ease-exit); }
  :is(.o-menu, .o-popover, .o-sheet)[data-state='out'] { scale: .97; } .o-toast[data-state='out'] { translate: 0 8px; }
  .o-sheet::backdrop { background: var(--scrim); transition: opacity var(--t-exit); } .o-sheet[data-state='out']::backdrop { opacity: 0; } @starting-style { .o-sheet::backdrop { opacity: 0; } }
}
```

## Apéndice C. Equivalencias

Va en `theme/compat.css`. Es lo que hace que la interfaz de hoy se vea con los valores nuevos mientras se migra. Probado en los tres
temas y en «Clásico».

```css
/* Orbit v4 — nombres de hoy con los valores nuevos, mientras quede interfaz sin migrar. Se borra al final (paso 8).
   Va en @layer kit: gana a @layer hoy. No toca «Clásico». */
@layer kit {
  :root:not([data-style='classic']) {
    /* letra: 10 sube a 11; los otros cuatro tamaños ya coinciden */
    --text-2xs: 11px;
    /* controles */
    --control-h-sm: var(--h-sm); --control-h: var(--h-md); --control-h-lg: var(--h-lg);
    --radius-sm: var(--r-sm); --radius-lg: var(--r-lg); --radius-panel: var(--r-lg);
    /* líneas y estados */
    --border: var(--separator); --hairline: var(--separator);
    --fill-hover: var(--fill-3); --fill-pressed: var(--fill-2); --fill-selected: var(--accent-soft);
    --focus-halo: 0 0 0 2px var(--accent-ink);
    /* sombras */
    --shadow-window: var(--e-2); --shadow-window-active: var(--e-3); --shadow-popup: var(--e-4); --shadow-modal: var(--e-5);
    --modal-backdrop: var(--scrim);
    /* barra */
    --titlebar-bg: var(--chrome);
  }
  /* superficies: en acrílico NO, porque las de hoy son velos translúcidos y opacarlas taparía el vidrio */
  :root:not([data-style='classic']):not([data-theme='acrylic']) {
    --surface: var(--window); --surface-2: var(--cell); --popup-bg: var(--window); --iw-title-bg: var(--window);
    --select-bg: var(--cell); --select-text: var(--text);
  }
  /* Inter es más ancha que Segoe. A 1280 la segunda fila de hoy pedía 1.274 px de 1.260 y se partía en dos */
  @container studio-navigation (max-width: 1400px) {
    :root:not([data-style='classic']) .studio-nav__editor { padding-inline: 5px; }
    :root:not([data-style='classic']) .studio-nav__utility { padding-inline: 6px; }
  }
  /* y la fila de filtros del Browser (220 px) pedía 227 */
  :root:not([data-style='classic']) .browser-filter-row { column-gap: 4px; }
  :root:not([data-style='classic']) .browser-view { min-width: 60px; }
}
```
