# 92 · Crítico de diseño

Qué se construye de los informes 03 (diseño), 08 (iOS), 05 (instalador) y 09 (web), y con qué valores. También manda
sobre las medidas de ventana, menú y movimiento de 01 y 02, porque chocaban con las de 03 y 08.

**Cómo leerlo.** Si vas a construir, ve a [§3](#3-un-solo-valor): cada contradicción acaba en un número. Si vas a
decidir, lee [§1](#1-veredicto), [§2](#2-los-cinco-cambios-que-más-se-notarán) y [§14](#14-lo-que-decide-el-dueño).

**De qué me fío.** Leí los siete informes enteros, miré las capturas de la v3.24 en los tres temas y los bocetos de
`out/v4/`, y comprobé en el código las líneas que cito. Los contrastes los recalculé yo. Los valores que fijo **los pinté
encima del boceto del 03, en los tres temas**, y los miré antes de escribirlos: `out/v4/critico-diseno/boceto/`. **No abrí
la app ni medí la GPU:** esas cifras son del 04 y del 08, y lo digo donde las uso. Lo demás que no comprobé está en
[§16](#16-no-comprobado).

Las rutas que no dicen paquete parten de `packages/ui/src/`.

## Índice

1. [Veredicto](#1-veredicto)
2. [Los cinco cambios que más se notarán](#2-los-cinco-cambios-que-más-se-notarán)
3. [Un solo valor](#3-un-solo-valor)
4. [¿Apple o maquillaje?](#4-apple-o-maquillaje)
5. [¿Sirve en un DAW denso?](#5-sirve-en-un-daw-denso)
6. [El coste, con el audio sonando](#6-el-coste-con-el-audio-sonando)
7. [¿Son la misma familia?](#7-son-la-misma-familia)
8. [Tópicos de página hecha por IA](#8-tópicos-de-página-hecha-por-ia)
9. [Qué corregir en los bocetos antes de copiarlos](#9-qué-corregir-en-los-bocetos-antes-de-copiarlos)
10. [Veredicto ítem por ítem](#10-veredicto-ítem-por-ítem)
11. [Lo que nadie propuso](#11-lo-que-nadie-propuso)
12. [Riesgos](#12-riesgos)
13. [Orden, puertas y línea de corte](#13-orden-puertas-y-línea-de-corte)
14. [Lo que decide el dueño](#14-lo-que-decide-el-dueño)
15. [Cómo repetir mis medidas](#15-cómo-repetir-mis-medidas)
16. [No comprobado](#16-no-comprobado)

---

## 1. Veredicto

**Adelante, con los valores de §3.** El boceto final de la app (`out/v4/diseno/final/app-dark.png`) sí hace decir «esto
parece de Apple», y lo consigue por estructura: dos pisos de barra en vez de tres, un mixer que llena su ventana, color
solo donde informa. La web tiene una idea que es de Orbit y de nadie más: el aro del logo es un compás. El instalador, sin
sus adornos, parece de la misma casa.

Lo que hay que corregir antes de construir:

1. **Demasiado blanco y demasiada cápsula.** A 3440 px el Mixer enseña **34 pomos blancos en fila y 204 cifras de
   escala**. El pomo blanco funciona en iOS porque hay pocos a la vez. En reposo, grises, y la escala solo donde
   trabajas (§3.4). Pintado así, lo muy claro de las tiras baja un 82 %, y lo que se ve primero es la pista elegida.
2. **El cristal en claro no llega.** El 03 y el 08 coinciden en el 78 %, y los dos fallan: sobre las teclas negras del
   piano, el texto secundario queda en 4,33:1 y «Borrar» en 4,16. **86 % en los tres temas** (§3.2).
3. **El pulgar del segmentado casi no se ve.** Medido en los bocetos: 1,63:1 en la barra oscura y **1,10 dentro de la
   cápsula acrílica**. «Patrón» y «Canción» no se distinguen. En iOS es 2,1 (§3.4).
4. **En claro, las notas de los clips no se ven.** 1,28 a 2,57:1 en el boceto; hoy, 1,20 en el peor color. El 03 lo
   arregla en los pasos del Rack y el 09 en la web, pero en los clips no lo había visto nadie (§3.1).
5. **Tres informes diseñan la misma ventana de efecto** con tres anchos, tres pies y dos perillas. Queda una (§3.6).
6. **El instalador enseña dos avances que se contradicen.** El porcentaje sube y los MB vuelven a cero a mitad de
   camino (§9).
7. **Los medidores van antes que el cristal.** Con cuatro editores sonando, el hilo principal gasta más de un tercio de
   cada segundo, y la mayor parte se va en medidores (§6).

De 106 propuestas: **66 confirmadas, 39 con ajustes y 1 rechazada**. 63 llevan prioridad 1, pero son **55 obras**: el
resto es lo mismo visto desde dos informes (§3.10). Siguen siendo muchas para una versión, y con las del crítico
de código pasan de 90. La línea de corte y el cruce entre los dos están en §13.

---

## 2. Los cinco cambios que más se notarán

En este orden. Si solo se hicieran cinco cosas, estas.

### 1. La piel: letra, acento, fondo y color que informa
DIS-01, 02, 06, 20, 24 · IOS-08

- **Se ve:** letra Inter, fondo más hondo, un botón azul por ventana, clips teñidos en vez de bandas saturadas, LED en
  todas partes con el mismo verde, y pasos del Rack que por fin se ven.
- **Por qué primero:** cambia todas las pantallas a la vez y no mueve nada de sitio. El productor no tiene que volver a
  aprender nada.
- **Está bien cuando:** en los tres temas no hay texto por debajo de 4,5:1 ni letra por debajo de 11 px (hoy, 1.752
  caracteres), y quien ya usaba Orbit lo recibe sin tocar Ajustes.

### 2. La barra: de tres pisos a dos, con cápsula de transporte
DIS-12, 09

- **Se ve:** 126 px pasan a 88. Un solo play, como en FL. Posición y BPM son lo más grande de la pantalla.
- **Por qué:** está en todas las capturas, en el README y en la web. Es la cara.
- **Está bien cuando:** cabe a 1280×720 en español **y en inglés**, y se sabe si está grabando desde el otro lado de la
  habitación (§11, 1).

### 3. El Mixer llena su ventana y se deja agarrar
DIS-03, 11 · IOS-01, 02, 03, 04 · con REN-01

- **Se ve:** el fader pasa de 140 px a unos 370 a 1920×1080. Se acaba el hueco de debajo y la fila de medios arcos
  azules de los pan centrados.
- **Se siente:** el fader ya no salta al cogerlo, Mayús ya no hace saltar la perilla y al arrastrar se lee el valor.
- **Por qué:** es donde más tiempo se pasa con el ratón apretado. Aquí se gana o se pierde la palabra «calidad».
- **Está bien cuando:** pulsar el pomo sin mover no cambia el valor ni un decibelio, y un test lo mide sin leer texto.

### 4. Cada efecto en su ventana, con su gráfica
DIS-04 = PLG-11 · luego IOS-12

- **Se ve:** la curva del compresor, el espectro del ecualizador, la cola de la reverb. Hoy son perillas en inglés
  dentro de una rendija de 129 px.
- **Por qué:** es lo que un productor enseña a otro. Y es lo que más acerca Orbit a los plugins de pago.
- **Está bien cuando:** se monta una cadena de voz entera sin volver a abrir el Mixer.

### 5. Menús que nacen de su botón y ventanas que abren llenas
DIS-07, 08, 16, 36 · IOS-05, 07, 09, 11 · con MEN-17

- **Se ve:** el menú sale de donde tocas, en cristal que se lee. La ventana aparece ya pintada.
- **Se siente:** todo responde al bajar el botón. Hoy hay 307 reglas `:hover` y 17 `:active`: por eso se nota web.
- **Ojo:** MEN-17 no está en mi lista de 106, pero sin él este cambio se queda a medias. 17 de las 21 ventanas abren
  vacías unos 300 ms la primera vez; precargadas, entre 11 y 19 ms (medido en 01).

**Fuera de la app, dos momentos más:** el aro que se parte en dieciséis pasos al dar play en la web (WEB-02) y la
ventana del instalador (INS-01).

---
## 3. Un solo valor

Cuando dos informes se contradicen, vale la columna **Queda**. Lo que no aparece aquí se hace como dice su informe.

### 3.1 Color

| Qué | Decían | Queda | Por qué |
|---|---|---|---|
| Relleno del acento | `#2276b0` (03, 05) · `#1c71ab` (09) | **`#1c71ab`** | Es lo que da la propia fórmula del 03, `min(l, .53)`. Blanco encima: 5,25:1 |
| Tinta del acento | `#64b3f0` (03, 05) | **`#6ab9f7`** | Lo que da `max(l, .76)`. 9,03:1 sobre el fondo y 7,11 sobre una celda. En claro, `#00639b`; en acrílico, `#77c6ff` |
| Fondo oscuro | `#141518` (09) · `#0e0f12` (03, 05) | **`#0e0f12`** | La web copió los tokens de hoy, no los de la v4. Que lea `theme/v4.css` |
| Rojo de borrar | `#ff8580` (03, 05) · `#ff8f8a` (08) | **`#ff8f8a`**; en claro `#b3261e` | Sobre el menú de cristal, 4,72 contra 4,41. El instalador, igual |
| Encendido | verde (03) · azul en la muestra del 08 | **Verde `--on`** | Azul ya significa «elegido» |
| Rojo de fondo al grabar | no lo dice nadie | **`--rec-fill`**, `#c93a32` | Letra blanca a 5,08. Sobre `--rec` da 3,62 (§11, 1) |
| Notas dentro del clip | el color de la pista, tal cual | **Oscuro: luz ≥ 0,74. Claro: luz ≤ 0,54** (OKLCH) | En claro daban de 1,28 a 2,57. Así, 3,87 en el peor de los catorce colores; en oscuro, 4,37 |
| Clip elegido | «anillo de 2 px» sin color (03) | **Anillo en `--text`**, cuerpo al 40 % | La primera pista nace con `#5aa9e6`, el mismo azul del acento: un anillo azul ahí no dice nada |
| Emblema | gris (hoy, web) · azul (05) | **Aro `#3e93da` a `#8fd0ff`**, ondas y satélite `#eef2f8` | Es la marca. En claro: aro `#1c71ab` a `#3687c2` y ondas en `--text`. Las ondas `#c8ceda` sobre claro dan 1,36 |

El color de las notas se calcula en un módulo puro, no en CSS: la Playlist pinta en lienzo y su paleta es literal
(regla 4 del repo).

### 3.2 Cristal

| Qué | Decían | Queda | Por qué |
|---|---|---|---|
| Velo de menús, popovers y avisos | 76 · 78 · 70 % (03) · 86 · 78 · 80 % (08) | **86 % en los tres temas** | Texto secundario y «Borrar», pintados con su desenfoque sobre los catorce colores de pista y las dos teclas. Peor caso, oscuro: 4,87 y 4,69. Acrílico: 7,49 y 5,47. Claro: 5,05 y 4,86. Al 78, el claro falla en las teclas negras: 4,33 y 4,16 (calculado) |
| Curva continua | en todo (03) · solo en lo opaco (08) | **Solo en lo opaco** | Medido por el 08: con desenfoque cuesta de 3 a 9 veces más |
| Radio de menús, popovers y selector | × 1,25 con la curva | **14 y 16, sin el factor** | Si se quita la curva y se deja el factor, un menú de 14 sale a 17,5 y deja de encajar con sus filas de 9 |
| Hoja | 94 % + desenfoque (03) | **Opaca** | Al 94 % el cristal no se ve. Se paga por nada |
| Ventanas y barras | opacas (03, 08) | **Opacas** | Doce ventanas de efecto con cristal, no |
| Borde al desplazar | 92 % + 6 px (08) | **Fondo opaco y una línea** | Igual que la hoja |
| Regular el cristal | deslizador de 72 a 100 % (08) | **Interruptor, y tres preferencias de Windows** | Un mando que deja elegir un valor ilegible es un fallo con forma de opción |
| Velo de fondo de las hojas | 10 px a pantalla completa (hoy) | **Color plano, sin desenfoque** | Es quitar dos líneas (`theme/native.css:3688`) |

### 3.3 Letra

| Dónde | Queda |
|---|---|
| App | **Inter 4.1 entera, autoalojada, `size-adjust: 97%`** y la mitad del tracking que pide el 03. Pesos 450, 500 y 600; 700 solo desde 22 px |
| Instalador | La misma Inter, recortada |
| Texto de la web | La misma Inter, recortada: 16 KB |
| Titulares de la web, desde 32 px, y tarjeta social | **Mona Sans**, recortada: 35 KB |
| El nombre «Orbit Studio» junto al emblema | **Un dibujo, no letra escrita.** El mismo trazado en web, instalador, portada y «Acerca de» |

- El 05 y el 03 pedían Inter en todo; el 09, Mona en todo; el 08, dos letras distintas. Así cada una hace lo suyo, y
  las dos juntas pesan 51,7 KB contra los 49,1 de Mona sola.
- Al 97 %, Inter ocupa un 4,9 % más que la Segoe de hoy; sin ajustar, un 8,1 %. Con la mitad del tracking, un 4,0 %.
- No encoge: a 11 px la minúscula mide 5,8 px de alto contra los 5,5 de hoy.
- **Inter en la app no es un tópico.** Es la letra libre que más se parece a la de Apple, y a 11 px se lee mejor que las
  de carácter. En los titulares de la web sí lo sería: por eso ahí va Mona.

### 3.4 Forma y piezas

**La regla que manda (IOS-17):** cápsula en lo que destaca o flota; rectángulo de 7 o 9 en lo denso.

| Pieza | Decían | Queda |
|---|---|---|
| Cápsula | en todos los botones (03) | Transporte, botón principal, interruptor, deslizador, segmentado, burbuja y aviso. **Los demás botones, campos, M y S, rectángulo** |
| Pulgar del segmentado | `#4a4d58` | **`#646876`** en oscuro y acrílico: de 1,99 a 2,72:1. Letra encima, 4,96. `--raised` no lo usa nadie más |
| Segmentado dentro de una cápsula | con su propia pista | **Sin pista.** La cápsula ya lo es. Dos fondos medio transparentes, uno encima de otro, borran el pulgar |
| Pomo de fader en oscuro | blanco en todas las tiras | **Reposo `#8b8f9c`** (4,67:1 con la tira). Elegida, bajo el puntero o agarrado, `#f1f2f5`. En claro, como está |
| Escala del fader | 6 cifras en cada tira | **Solo en Master y en la elegida**, con su signo. Las demás, seis rayas |
| Interruptor | 40×22 (03) · 36×22 (02) · 28×16 (03, denso) · 44×20 (08) | **44×20, pomo de 26×16**, 30 al pulsar. También en el instalador. En lo denso no hay interruptor pequeño: hay LED de 9 px |
| Pomo del deslizador | 24×18 (03) · 24×16 (08) | **24×16**, como el del interruptor |
| Perilla de efecto | 44 (03) · 40 (02) | **44** |
| Iconos de menú | en cada fila (03) · por grupo (08) | **Barra de menús, sin iconos. Contextuales, el grupo entero o nada** |
| Columna de marca | aparte (hoy) | **Una sola columna de 16 px** para marca o icono |
| Atajos | en todos los menús (03) | **En la barra y en los globos.** En contextuales, no |
| Tema en Ajustes | segmentado (boceto) · miniaturas (texto del 03) | **Cuatro miniaturas**: Oscuro, Claro, Acrílico y Según Windows |
| Tarjeta de versión nueva | radio 12 (05) | **16**, como los popovers |
| Medidas del selector | dentro del kit | Altura 28, o 24 en barras. Lista en cristal, con la misma animación que un menú |

### 3.5 Movimiento

**Solo quedan los cuatro muelles del 03**: `press`, `snap`, `move` y `pop`. Los números del 08 son los mismos con otro
nombre; no se escriben dos veces.

| Cosa | Decían | Queda |
|---|---|---|
| Menú, submenú, popover y selector | `.9` con `snap` (03) · `.95` sin rebote (08) | **De `.94` a 1 con `press`, 220 ms, sin rebote.** Opacidad en 100 ms |
| Salir | encoge y se va (03) · solo opacidad (08) | **Solo opacidad, 120 ms.** Nada espera a que acabe |
| Pasar de un menú a otro en la barra | sin decir | **Sin animación.** Solo se anima el primero |
| Submenú | 90 ms fijos (03) · triángulo (01) | **Triángulo.** Abre a los 90 ms; 24 px de holgura; se rinde si el puntero lleva 120 ms parado |
| Botón y casilla al pulsar | 120 ms de fundido (03) · 0 ms (08) | **13 % de tinta en el mismo fotograma; vuelve con `press`.** La escala `.97`, solo en botones sueltos, nunca en filas ni en celdas |
| Segmentado e interruptor | 340 (03) · 237 ms (08) | **`snap`** |
| Ventana | opacidad + 8 px (03) · solo opacidad (02) | **Opacidad + 8 px con `move`**, también la de efecto. Nunca escala: los editores leen su rectángulo en cada gesto |
| Hoja y aviso | 380 (03) · 414 ms (08) | **`move`** |
| Rebote (`pop`) | confirmaciones (03) · solo con impulso (08) | **Solo la marca de «Exportado».** Guardar pasa cien veces al día: sin rebote |
| Globo y burbuja de valor | 500 ms (01) · 350 ms (08) | **Una sola burbuja por control.** Al arrastrar, 0 ms. En reposo, 500. Se va 600 ms después de soltar |
| Portada de arranque | 160 (04) · 220 ms (05) | **220 ms** |
| Iconos, notas, clips, medidores, cursor | nunca (03, 08) | **Nunca** |

El 08 dejó la escala del menú a mi criterio. La cuenta: en el menú de canal (482 px de alto), con `.9` el borde de abajo
recorre 48 px; con `.94`, 29. Y `press` llega casi al final en 149 ms.

### 3.6 La ventana de efecto

Tres informes la dibujan. Es **una pieza y se escribe una vez**.

| | Decían | Queda |
|---|---|---|
| Tamaño S | 420×340 (02) | **420×360.** Con 340 y el pie de 96 quedaban 168 px de gráfica |
| Tamaño M y L | 470 de ancho (03) · 580×400 y 780×500 (02) | **580×400 y 780×500.** Autotune, 680×640 |
| Cabecera | 44 (03, 08) · dos filas por debajo de 560 (02) | **44 y una sola fila, siempre.** Por debajo de 560, A y B pasan a «más», y la mezcla es la última perilla |
| Gráfica | 170 (03) · 180 o más (02) | **180 como mínimo** |
| Pie de perillas | 84 (02, 08) | **96.** Perilla de 44, nombre y valor debajo no caben en 84 sin tocarse |
| Tira de la cadena | 36 (08) | **32**, con su hueco reservado desde el primer día aunque IOS-12 llegue después |
| Modo compacto | 128 (08) | **140**, y 172 con la tira |
| Fondo | hoja con cristal (03) · opaca (08) | **Opaca.** Hasta doce abiertas |
| Fila en el Mixer | 36 (03) | **32**, con LED, nombre, dato vivo y flecha |

- La fila del Mixer abre **su** ventana. La ficha de la tira cambia el efecto **dentro** de la ventana abierta.
- Nombres en español, una sola lista para todos los efectos: **Umbral, Ratio, Ataque, Relajación, Codo, Compensar.** El
  boceto decía «Relación» y el 02, «Liberación» y «Ganancia»; en cada una gana la que usan dos de los tres informes
  (02, 03 y 07). Se escriben una vez, en `packages/core/src/model/params.ts`.

### 3.7 Medidores y números

| Qué | Decían | Queda |
|---|---|---|
| Retención del pico | 1 s (02) · 1,2 s (04) | **1,2 s**, y baja a 24 dB por segundo |
| Escala | lineal (hoy) | **La misma ley que el fader**, en pista y en Master |
| Silencio | «−240,0», «-∞», «−∞» | **«—»** |
| Decimales | «141.0» y «3,2» en la misma pantalla | **Coma en español, punto en inglés** |
| Signo | guion y U+2212 mezclados | **U+2212**, y espacio duro antes de la unidad |

Todo eso es **una función**, no una costumbre (§11, 2).

### 3.8 Marca

| Qué | Decían | Queda |
|---|---|---|
| Icono | «Azul» o «Noche» (05) | **«Noche»**, con un canto interior claro de 1 px para que no se pierda en una barra oscura |
| Lema | dos frases (05, 09) | **«Haz el beat. Canta encima.»** / «Make the beat. Sing over it.» |
| Peso | 192 (09) · 202 y 498 MB (05) | **De `release.json`:** descarga e instalado, los dos, con su nombre |
| Efecto de afinación | «Orbit Autotune» (hoy) | **«Orbit Tune»**, si el dueño quiere (§14) |

### 3.9 Publicar

Dos informes proponen dos guiones (INS-03 y WEB-16). **Es uno: `tools/publicar.mjs`.** Escribe `latest.yml` y
`release.json`, sube la versión y despliega la web, en ese orden. Si algo falla, se para y lo dice.

### 3.10 Lo que está dos veces

Se hace una vez. En las listas de tareas, una tarjeta con todos los nombres.

| Obra | Ids |
|---|---|
| Menú único | DIS-07 · IOS-07 · IOS-11 · MEN-12, 13, 15, 16, 27 |
| Escape | DIS-08 · MEN-05, 20 |
| Selector | DIS-10 · MEN-14 |
| Perilla | DIS-11 · IOS-03 · IOS-04 · PLG-21 |
| Fader que se agarra | IOS-02 · PLG-05 |
| Respuesta al pulsar | DIS-16 · IOS-09 · MEN-16 |
| Letra | DIS-02 · IOS-08 |
| Curva continua | DIS-15 · IOS-06 |
| Ventana de efecto | DIS-04 · PLG-04, 11 · IOS-12 |
| Iconos | DIS-27 · MEN-24 |
| Velo | DIS-36 · MEN-19 |
| Portada de arranque | INS-09 · REN-03 |
| Actualizar desde la app | INS-02, 20 · REN-07 |
| Tema según Windows | DIS-25 · INS-22 |
| Guion de publicar | INS-03 · WEB-16 |
| `docs/FIRMA.md` | INS-15 · WEB-22 |

### 3.11 Para copiar

Cambios sobre los apéndices A y B del 03, con sus mismos nombres. Van **detrás** de los suyos. Lo que no está aquí se copia
de allí tal cual.

```css
/* Apéndice A */
@property --accent-fill { syntax: '<color>'; inherits: true; initial-value: #1c71ab; }
@property --accent-ink  { syntax: '<color>'; inherits: true; initial-value: #6ab9f7; }

:root:not([data-style='classic']), [data-theme='dark']:not([data-style='classic']) { --danger-ink: #ff8f8a; }
:root, [data-theme='dark'] {
  --raised: #646876;                                   /* pulgar del segmentado */
  --thumb-rest: #8b8f9c; --thumb-rest-line: #17181c;   /* pomo de fader en reposo */
  --thumb-live: #f1f2f5; --thumb-live-line: #50545f;   /* elegida, bajo el puntero, agarrado */
  --rec-fill: oklch(from var(--rec) min(l, .56) c h);  /* cápsula grabando, letra blanca */
  --mat-popup: rgb(38 40 47 / .86);
}
[data-theme='light']:not([data-style='classic']) { --danger-ink: #b3261e; }
[data-theme='light'] {
  --raised: #ffffff;
  --thumb-rest: #ffffff; --thumb-rest-line: #50545f; --thumb-live: #ffffff;
  --mat-popup: rgb(252 252 254 / .86);
}
[data-theme='acrylic'] {
  --raised: #646876;
  --mat-popup: color-mix(in srgb, color-mix(in srgb, var(--glass-tint), var(--text) 5%) 86%, transparent);
}

/* Apéndice B */
@layer kit {
  /* pulsar: tinta en el acto, y vuelve con el muelle */
  .o-btn::before { transition: opacity var(--t-press) var(--spring-press); }
  .o-btn:active::before { opacity: .13; transition-duration: 0s; }
  .o-btn:active { scale: .97; }
  .o-ib:active { scale: none; background: var(--fill-1); }

  .o-sw { width: 44px; height: 20px; }
  .o-sw::before { width: 26px; height: 16px; }
  .o-sw[aria-checked='true']::before { translate: 14px 0; }
  .o-sw:active::before { width: 30px; }
  .o-sw[aria-checked='true']:active::before { translate: 10px 0; }
  .o-sl::after { top: 2px; height: 16px; }

  .o-cap .o-seg { background: none; }                  /* la cápsula ya es la pista */

  .o-fd > .pulgar { background: var(--thumb-rest); }
  .o-fd > .pulgar::after { background: var(--thumb-rest-line); }
  :is(.o-fd:hover, .o-fd:active, .is-sel .o-fd) > .pulgar { background: var(--thumb-live); }
  :is(.o-fd:hover, .o-fd:active, .is-sel .o-fd) > .pulgar::after { background: var(--thumb-live-line); }

  /* donde hay desenfoque: esquina redonda y sin el factor --ck */
  .o-mat, .o-sel::picker(select), .o-mi, .o-sel option { corner-shape: round; }
  .o-menu, .o-sel::picker(select) { border-radius: calc(var(--r-md) + 5px); }
  .o-mi, .o-sel option { border-radius: var(--r-md); }
  .o-popover { border-radius: var(--r-xl); }
  .o-sheet { background: var(--window); }

  /* entrar: crece desde .94. Salir: solo se funde */
  :is(.o-menu, .o-popover) { --de: .94; transition: scale var(--t-press) var(--spring-press), opacity var(--t-fade); }
  :is(.o-menu, .o-popover, .o-sheet)[data-state='out'] { scale: none; }
  .o-toast[data-state='out'] { translate: none; }
  .o-sel::picker(select) {
    scale: none;
    transition: opacity var(--t-exit) var(--ease-exit),
      display var(--t-exit) allow-discrete, overlay var(--t-exit) allow-discrete;
  }
  .o-sel:open::picker(select) { scale: none; transition: opacity var(--t-fade), scale var(--t-press) var(--spring-press); }
  @starting-style { .o-sel:open::picker(select) { opacity: 0; scale: .94; } }
}
```

**Probado** detrás del kit del 03 en el Electron del repo: da estos colores en los tres temas, el menú entra de .94 a 1, sale
solo con opacidad, y si se corta a mitad de la entrada no salta.

El orden importa. La primera vez que lo pinté, «Borrar» salía en rojo pálido en el tema claro: la regla de `:root` iba
detrás de la del 03 y ganaba. Por eso el bloque repite los valores claros.

---
## 4. ¿Apple o maquillaje?

La prueba que usé: **si quito el efecto y dejo la estructura, ¿sigue pareciendo mejor?** Si la respuesta es no, era
maquillaje.

**Lo dirían al verlo.** Cincuenta de las 106. Las que más: DIS-01, 02, 03, 04, 07, 12, 14, 20, 24 · IOS-03, 04, 05, 08,
17 · INS-01, 10 · WEB-02, 04, 05. Todas quitan algo que sobraba o enseñan algo que faltaba.

**No se ve: se siente.** Veinte. DIS-05, 16, 36 · IOS-01, 02, 09, 15, 19 · INS-02, 12 · WEB-03, 11, 13, 18, entre otras.
Es lo que separa «bonita» de «buena». Si hay que elegir entre una de estas y una vistosa, esta.

**Es base.** Treinta y una. Nadie las va a alabar y sin ellas lo demás se cae: el Escape que cierra (DIS-08), el
instalador que no mata tu trabajo (INS-08), las capas de CSS (DIS-17).

**Maquillaje fino.** DIS-15 e IOS-06 (la curva continua), IOS-16 (el borde al desplazar) e INS-22. Bien hechas suman, y
en lo opaco no cuestan nada. Pero nadie va a decir nada por ellas. En una esquina de 14 px, la curva cambia unos 6 px².

**Maquillaje que estorba.** Solo una: **IOS-18, el pomo que se vuelve cristal al agarrarlo.** Es lo más vistoso del vidrio
de Apple, y ahí tiene sentido: el dedo tapa el pomo. Con ratón no lo tapa nada. Bajarlo al 46 % apaga justo lo que estás
moviendo. En su lugar, lo contrario, que además arregla el exceso de blanco: **en reposo es gris y se enciende al
agarrarlo.**

**Lo que no hay que copiar de Apple**, aunque el encargo diga «más iOS»: listas de 44 px en el trabajo, pantallas que se
apilan, pulsación larga, gestos ocultos y cristal sobre el contenido. El 03 (§5) y el 08 (§9) ya lo dicen bien.

---

## 5. ¿Sirve en un DAW denso?

En general sí, y se nota que los autores pensaron en el Mixer. El riesgo es otro: un iPhone enseña pocos controles a la
vez, y solo las tiras del Mixer, a 3440 px, enseñan 170 (34 tiras por pan, fader, dB, M y S). **Lo que una vez es
elegante, repetido treinta veces es ruido.** Cinco reglas:

1. **Lo que se repite más de ocho veces no lleva cápsula, ni sombra, ni blanco puro.** Tiras, pasos, filas, M y S.
2. **Una cifra igual se escribe una vez.** La escala del fader, en el Master y en la tira elegida. No veinte veces.
3. **24 px para el dedo del ratón, y menos para el ojo.** El LED se dibuja a 9 y se pulsa en 24. La zona crece sin verse.
4. **Lo que se toca mil veces no espera a una animación.** Recorrer un menú, cambiar de nota, mover la selección, mover
   un clip: sin transición.
5. **Cada color dice una cosa.** Color de pista, dato. Acento, elegido o acción. Verde, encendido o sonando. Ámbar, solo o
   aviso. Rojo, grabar o borrar.

**Lo que se usa con la canción sonando no puede quedar a dos clics.** Es mi mayor pega a esconder cosas en popovers.
Repasé la barra del 03 con esa pregunta:

| A un clic, siempre | Puede ir en un popover |
|---|---|
| play, parar, grabar, Patrón o Canción, metrónomo, auriculares, BPM, **nivel del Master y su aviso de saturación** | swing, marcar tempo, cuenta atrás, compás, tonalidad |
| en el Piano Roll: herramienta, rejilla, cuantizar | armonía, generar |
| en el Mixer: M, S, fader, pan, entrada de cada efecto y su LED | espectro, anchura, salida |

El nivel del Master y la saturación están en el texto del 03 (§6.1), pero **no salen en el boceto**: arriba a la derecha
solo se lee «CPU 7 %». Que no se pierdan por el camino.

**Donde estorbaría tal cual**, y cómo queda:

| Propuesta | Problema | Queda |
|---|---|---|
| DIS-10, interruptor en lo denso | una mancha verde por fila, en veinte filas | LED de 9 px |
| DIS-19, Editor debajo del Rack | cambia el sitio de dos ventanas que ya se saben | una opción de «Organizar» hasta que el dueño la pruebe |
| DIS-30, color por categoría en Prisma | 133 losetas de color son un muestrario | punto de 8 px |
| IOS-13, una perilla en cada fila de la cadena | la fila vuelve a ser un panel de mandos | dato vivo en todas; perilla en la elegida |
| IOS-03 con el globo de 01 | dos cartelitos sobre la misma perilla | uno (§3.5) |
| PLG-11, doce ventanas | tapan el Mixer | IOS-15: F12 las quita y las devuelve al mismo sitio |

---

## 6. El coste, con el audio sonando

**Asumible, si los medidores van primero.** Las cifras son del 04 (dentro de la app, cuatro editores sonando) y del 08
(página de prueba con cuatro lienzos vivos). No las repetí.

| Qué | Hilo principal | Compositor o GPU | Veredicto |
|---|---:|---:|---|
| Hoy, sonando | 354 a 377 ms/s | 77 a 85 ms/s | El problema está aquí |
| Con los medidores en un lienzo (REN-01) | **96 a 106** | proceso GPU: de 651-787 a 306-316 | **Lo primero** |
| Un menú de cristal encima de los medidores | 357 | 96 | Sí |
| Cristal en la barra y en cuatro ventanas | 381 | 135 | No: se paga siempre y no se lee mejor |
| Curva continua en 1.241 elementos | 334 | 76 | Sí, en lo opaco |
| Curva continua y desenfoque juntos | — | de 0,3-0,4 % a 1,1-2,8 % | No |
| Lente con refracción SVG | — | seis, 87 fotogramas por segundo | Nunca |

**Condiciones, y son de verdad condiciones:**

1. REN-01 entra antes o a la vez que el cristal. Nunca después.
2. Un desenfoque por pieza flotante. Nada de dentro lleva el suyo.
3. Con más de seis superficies de cristal a la vez, se vuelven opacas.
4. Un aviso en `npm run lint:css` si una regla junta `backdrop-filter` y `corner-shape`, o usa `backdrop-filter` con
   `url()`. Lo que no vigila una máquina vuelve.
5. **Antes de dejar el cristal encendido de fábrica, medir en un equipo con gráfica integrada**, con audio sonando y
   mirando dos cosas: fotogramas y cortes. Nadie lo ha medido. El 08 avisa de que una Intel HD 520 cae a 17 fotogramas
   con una lente SVG. Si no llega, que Orbit arranque opaco en esos equipos.

---

## 7. ¿Son la misma familia?

Hoy, casi. Se reconocen por el emblema y por el tono oscuro, pero cada una usó sus propios números. Con esta tabla, sí.

| | App (boceto) | Instalador | Web | **Queda en las tres** |
|---|---|---|---|---|
| Fondo oscuro | `#0e0f12` | `#0e0f12` | `#141518` | `#0e0f12` |
| Botón principal | `#2276b0` | `#2276b0` | `#1c71ab` | `#1c71ab` |
| Emblema | «◍» en «Acerca de» | azul, con halo | gris | azul, sin halo |
| Nombre | letra escrita | Inter 700 | Mona Sans | un dibujo |
| Letra de texto | Inter | Inter | Mona Sans | Inter |
| Interruptor | 40×22 | 40×22 | no hay | 44×20 |
| Radio de ventana | 16, curva continua | 8, el de Windows 11 | 16, curva continua | 16; el instalador, 8: ahí manda Windows |
| Movimiento | muelles | anillo de progreso | figuras a 140 BPM y los muelles de la app | muelles en controles; el compás, solo en la portada |
| Voz | corta y concreta | corta y concreta | corta y concreta | bien así |

**Lo que las une de verdad es el aro.** En la web se parte en pasos, en el instalador es el progreso y en la portada de la
app se cierra. Eso es una marca. Por eso el emblema gris de hoy no sirve: tiene que ser el mismo aro azul en las cuatro.

**Que no se vuelva a separar:** un solo archivo de valores (`theme/v4.css`) y un solo SVG del emblema, de donde un guion
saca el XAML del instalador, los PNG, el `.ico` y los tokens de la web. Con una prueba que falle si alguno se aparta
(§11, 3).

---

## 8. Tópicos de página hecha por IA

**La web está bastante limpia**, y se nota que lo buscaron. No hay degradado morado, ni antetítulos en mayúsculas, ni tres
tarjetas iguales, ni sello de «beta», ni cifras inventadas, ni logos de clientes que no existen. La idea no se puede
copiar a otra marca: ese es el mejor antídoto.

Lo que sí hay que quitar:

| Dónde | Tópico | Queda |
|---|---|---|
| Descarga | Preguntas en acordeón | Son cuatro: a la vista, en dos columnas |
| Portada en reposo | Logo enorme sobre fondo oscuro y vacío | Aro azul y algo menor (unos 540 px; hoy 660), y la ventana real de Orbit asomando 96 px por abajo. Pintada: `portada92.png` |
| Titulares | «Frase. Frase.» en cada sección | Solo en la portada y en la voz |
| Los sonidos | Mosaico de celdas | Solo si cada celda suena. Una que no suene se quita, no se rellena |
| La página entera | Diez secciones, cada una con su efecto | Seis al estreno (§13) |
| Texto con Mona Sans a 17 px | «Letra con carácter» hasta en los párrafos | Inter en el texto |

**En el instalador** sí hay tres, y son los de siempre: **halo radial** detrás del logo, **brillo** en el satélite y **dos
órbitas tenues** que además cruzan el título. Fuera los tres. Queda el emblema sobre un fondo liso, a 168 px también en la
bienvenida (hoy 136). El anillo ya se mueve: no necesita focos. Pintada así (`instalador92.png`), parece más cara, no más
pobre.

**En la app**, uno a vigilar: las **losetas de color con icono blanco**. En Ajustes son correctas, porque así se buscan las
secciones en un iPhone. En cualquier otro sitio son adorno.

---

## 9. Qué corregir en los bocetos antes de copiarlos

Los bocetos son buenos y se van a copiar. Por eso importa lo que llevan mal. Las correcciones están pintadas en
`out/v4/critico-diseno/boceto/`: `app92-dark.png`, `app92-dark-menu.png`, `app92-dark-rec.png`, `app92-acrylic.png`,
`app92-light.png`, `app92-dark-2991.png`, `portada92.png` e `instalador92.png`. El antes y el después, juntos, en
`z-tiras.png`, `z-transporte.png` y `z-clips-claro.png`.

**App** (`out/v4/diseno/final/` y `kit/`)

- **`app-dark.png`:** veinte tiras, veinte pomos blancos. La escala repite «6, 0, 6, 12, 24, 48» en cada una, y el 6 de
  arriba y el de abajo son iguales: falta el signo menos. Faltan el nivel del Master y el aviso de saturación.
- **`app-acrylic.png`:** «Canción» no se ve elegida. Pulgar contra pista, 1,10:1.
- **`app-light-1920.png`:** las notas de los clips se pierden (1,28 en Melodía, 1,29 en Hats). La tira elegida, «Voz», se
  rompe: la clase `.sel` choca con la que ya existe.
- **`kit-dark.png`:** enseña el tema como segmentado; el texto del 03 dice miniaturas. Valen las miniaturas.
- **Números:** «141.0», «22 %» y «3.2 : 1» juntos. En español, «141,0» y «3,2:1».

**Instalador** (`out/v4/instalador/proto/OrbitSetup.cs`)

- **El avance retrocede.** El porcentaje cuenta la extracción de 0 a 62 y la copia de 62 a 96 (líneas 214 y 215), pero el
  texto «312 MB de 498 MB» vuelve a empezar al pasar de una a otra. Es la barra que va hacia atrás, en letra pequeña.
  Queda el porcentaje y una frase; los MB, fuera.
- **La bienvenida** parte la frase a mitad («…y saca / el máster»). Con el lema de la web, «Haz el beat. Canta encima.»,
  cabe en una línea y las dos dicen lo mismo.
- **«498 MB»** es lo que ocupa instalado, no lo que se descarga. Que lo diga: «Ocupa 498 MB».

**Web** (`out/v4/web/prueba5-*.png`)

- **«Dale al play» es el botón más débil de la portada**, y es el que importa. Tintado, con su icono. Y el aro entero se
  puede pulsar, no solo el botón.
- **El foco de teclado** es un cuadrito en medio del hueco. Tiene que rodear el hueco.
- **La voz en círculo** (`prueba4-*`) parece un garabato: el ojo no sabe leer el tiempo en redondo. El anillo se queda para
  la nota de ahora; la historia, en una tira recta de 5 segundos, como la que ya tiene la app.
- **El texto de la portada** deja «compositor.» solo en la última línea. `text-wrap: pretty`.

**Lo que está bien y no hay que tocar:** el titular que se ensancha una vez en una caja que ya tenía ese ancho, la
apertura del aro, los hats como marcas y el 808 como cinta.

---
## 10. Veredicto ítem por ítem

**V:** sí = confirmado · aj. = con ajustes · no = rechazado. **P:** 1, entra en la v4 sí o sí; 2, si cabe; 3, después;
4, no hacerlo. **¿Apple?:** se ve, se siente, base (nadie la alaba y todo depende de ella), acabado o maquillaje.
**¿DAW?:** ayuda, igual o cuidado.

### App: lenguaje de diseño (informe 03)

| Id | Qué es | V | P | ¿Apple? | ¿DAW? | Motivo y cambio |
|---|---|---|---|---|---|---|
| DIS-01 | Acento en cuatro tintas | aj. | 1 | se ve | ayuda | La fórmula es buena, pero los hex de partida no salen de ella. Relleno `#1c71ab` (5,25:1) y tinta `#6ab9f7`, iguales en app, instalador y web. |
| DIS-02 | Inter y mínimo de 11 px | aj. | 1 | se ve | ayuda | Al 97 %, con la mitad del tracking, y 700 solo desde 22 px. Sin la migración de ajustes no llega a quien ya usa Orbit. En la misma versión que DIS-12. |
| DIS-03 | El Mixer llena su ventana | aj. | 1 | se ve | ayuda | Comprobado: 140 px fijos (`editors/mixer/Mixer.tsx:125`). Pomos en reposo grises, cifras de escala solo en Master y en la elegida, y con signo menos. Va con REN-01. |
| DIS-04 | Cada efecto en su panel, con gráfica | aj. | 1 | se ve | ayuda | Es PLG-11. Tres informes dan tres medidas: quedan las de §3.6. Opaca, y entra como ventana. |
| DIS-05 | El Piano Roll abre en las notas | sí | 1 | se siente | ayuda | Comprobado: la altura de apertura es fija (`editors/pianoroll/PianoRoll.tsx:95`). Pequeño y se nota cada día. |
| DIS-06 | Pasos, teclas, carril y LED que no se ven | sí | 1 | base | ayuda | Comprobado en `theme/native.css:2722-2729`. Seis líneas: no esperan al rediseño. |
| DIS-07 | Un solo menú que nace del botón | aj. | 1 | se ve | ayuda | Escala .94, muelle `press`, salida solo con opacidad, barra sin iconos y triángulo en submenús. Se hace una vez, con la familia del 01. |
| DIS-08 | Esc cierra cualquier panel | sí | 1 | base | ayuda | Comprobado: solo escucha con el foco dentro (`widgets/FloatingPanel.tsx:78`). Es MEN-05 y MEN-20. |
| DIS-09 | Segmentado con pulgar que se desliza | aj. | 1 | se ve | igual | Medido en los bocetos: el pulgar da de 1,39 a 1,63 en oscuro y 1,10 dentro de la cápsula acrílica. Pulgar `#646876`, y sin pista propia dentro de una cápsula. |
| DIS-10 | Interruptor, deslizador, campo y selector | aj. | 1 | se ve | ayuda | Interruptor 44×20 y pomo 24×16. Primero la hoja `base-select`, que viste los 93 selectores de golpe (MEN-14). |
| DIS-11 | Perilla con pista, centro y valor | sí | 1 | se ve | ayuda | Con IOS-03 e IOS-04. Hoy el valor solo sale en el `title`. |
| DIS-12 | Barra superior de 126 a 88 px | aj. | 1 | se ve | ayuda | Es lo que sale en todas las capturas. Le falta el estado «grabando» y probarla a 1280 en inglés. |
| DIS-13 | Una sola barra por ventana | sí | 2 | se ve | ayuda | De 73 a 44 px. Al tocar cada módulo, no de golpe. |
| DIS-14 | Ventanas a la medida | sí | 1 | se ve | ayuda | Comprobado: el alto es una fracción del escritorio (`shell/window-placement.ts:45-57`). Un cambio pequeño quita medio vacío de Exportar, Stems y Compositor. |
| DIS-15 | Esquina continua | aj. | 2 | acabado | igual | Fina y gratis en lo opaco. En menús y selector, redondo y sin el factor 1,25. |
| DIS-16 | Muelles, salidas y un solo apagado | aj. | 1 | se siente | cuidado | Se quedan los cuatro muelles del 03 con los valores de §3.5. Lo frecuente no se anima. |
| DIS-17 | CSS por capas | aj. | 1 | base | igual | Pasos 0 a 3 en la v4.0; el resto, módulo a módulo. REN-02 antes del paso 7, o se rehace dos veces. |
| DIS-18 | Presupuesto de diseño medido | sí | 2 | base | igual | Añadir 125 y 150 %, inglés y 3440×1439. |
| DIS-19 | Rack legible y Editor de canal debajo | aj. | 2 | se ve | ayuda | El Rack, sí. El Editor debajo cambia una disposición conocida: que sea una opción de «Organizar» hasta que el dueño la pruebe. |
| DIS-20 | Playlist: M y S con letra, clips legibles | sí | 1 | se ve | ayuda | Los clips teñidos son lo que más baja el ruido de la pantalla. |
| DIS-21 | Ajustes como lista | aj. | 2 | se ve | igual | El tema, en cuatro miniaturas y no en segmentado. Las losetas de color, solo aquí. |
| DIS-22 | Editor de canal por secciones | sí | 2 | se ve | ayuda | 43 controles con nombre de grupo y envolvente dibujada. Comparte gráficas con la ventana de efecto. |
| DIS-23 | Exportar, Compositor, Stems y Colaboración | sí | 2 | se ve | ayuda | Una hoja y un botón relleno a la derecha. Quita `ws://localhost:7900` de la cara. |
| DIS-24 | Un color, un significado, un LED | sí | 1 | se ve | ayuda | Encendido en verde, también los interruptores. La muestra azul del 08 no se copia. |
| DIS-25 | Tema según Windows | sí | 2 | se siente | igual | Comprobado: no hay `prefers-color-scheme` ni `nativeTheme`. Una sola fuente, con INS-22. |
| DIS-26 | Paletas de canvas desde los tokens | aj. | 3 | base | igual | Toca la regla 4 del repo: sin visto bueno del dueño, no. Y no se nota el primer día. |
| DIS-27 | Iconos en vez de letras | aj. | 2 | se ve | ayuda | Treinta dibujos de una sola mano. Primero se aprueba la hoja a 16 px; luego se sustituyen. |
| DIS-28 | Analizador: silencio en «—» | sí | 1 | base | ayuda | «−240,0» en verde es un dato falso a la vista. Sale con la función única de números. |
| DIS-29 | Browser: nombres enteros | sí | 2 | se ve | ayuda | Se busca por nombre, y hoy se corta con sitio libre al lado. |
| DIS-30 | Prisma y Nova: un navegador de presets | aj. | 3 | se ve | cuidado | El color de la categoría, como punto de 8 px. 133 losetas de color serían un muestrario. |
| DIS-31 | Live por canales | sí | 3 | se ve | ayuda | Bueno. Va después de Rack, Playlist y Mixer. |
| DIS-32 | Inicio con acciones y recientes | aj. | 2 | se ve | igual | Emblema y nombre dibujados, los mismos del instalador. La miniatura sale del proyecto real, nunca inventada. |
| DIS-33 | Vacíos con un botón | sí | 2 | se ve | ayuda | Cada ventana vacía dice qué hacer. |
| DIS-34 | Piano Roll: barra de selección | sí | 2 | se ve | ayuda | Enseña lo que hay justo cuando sirve. Abajo, sin tapar notas. |
| DIS-35 | Automatización, LFO, Enrutado y otros | sí | 3 | se ve | igual | Después de lo que se usa a diario. |
| DIS-36 | Un solo velo, sin desenfoque | sí | 1 | se siente | ayuda | Comprobado: 10 px de desenfoque a pantalla completa (`theme/native.css:3688`). Es quitar dos líneas. |

### App: referencia de iOS (informe 08)

| Id | Qué es | V | P | ¿Apple? | ¿DAW? | Motivo y cambio |
|---|---|---|---|---|---|---|
| IOS-01 | Mayús a mitad de arrastre hace saltar la perilla | sí | 1 | se siente | ayuda | Comprobado en `widgets/Knob.tsx:114-116`: recalcula el recorrido entero. Pequeño, y se sufre cada día. |
| IOS-02 | El fader se agarra de verdad | sí | 1 | se siente | ayuda | Comprobado: `pointer-events: none` en `widgets/widgets.css:74`, y `widgets/Fader.tsx:125` busca ese mismo pulgar. El test lee el texto y no lo ve. |
| IOS-03 | Burbuja de valor y escribir el número | sí | 1 | se ve | ayuda | Sin cifra al arrastrar no se mezcla. |
| IOS-04 | El arco nace en el valor neutro | sí | 1 | se ve | ayuda | Comprobado en `widgets/Knob.tsx:224`: siempre desde −135. Quita una fila entera de medios arcos azules. |
| IOS-05 | Cristal al 86 %, encendido de fábrica | aj. | 1 | se ve | cuidado | 86 % en los tres temas. En claro, el 78 da 4,33 y 4,16 sobre las teclas negras. Antes de encenderlo, medir en gráfica integrada. |
| IOS-06 | Curva continua solo en lo opaco | aj. | 1 | acabado | igual | Quitarla de `.o-mat` y del selector, y con ella el factor 1,25: si no, el radio sale a 17,5. La hoja, opaca del todo. |
| IOS-07 | Menús que nacen de donde tocas | aj. | 1 | se ve | ayuda | El mismo trabajo que DIS-07, con los valores de §3.5. |
| IOS-08 | Inter entera, autoalojada y al 97 % | sí | 1 | se ve | ayuda | Medido: 4,9 % más ancha que Segoe, contra 8,1 % sin ajustar. A 11 px la minúscula sigue siendo más alta que hoy (5,8 contra 5,5 px). |
| IOS-09 | Todo lo que se pulsa responde en el acto | sí | 1 | se siente | ayuda | Comprobado: 307 `:hover` y 17 `:active`. Es lo que más separa una web de una app. |
| IOS-10 | Deslizador de vidrio y preferencias de Windows | aj. | 2 | se siente | igual | Las tres preferencias, sí. El deslizador, no: por debajo del 86 deja de leerse. Se queda el interruptor. |
| IOS-11 | Iconos de menú por grupos enteros | sí | 1 | se ve | ayuda | Barra sin iconos; en contextuales, el grupo entero o nada. Con DIS-07. |
| IOS-12 | La cadena al pie de la ventana de efecto | aj. | 2 | se ve | ayuda | La mejor idea del 08. Tira de 32, con su hueco reservado desde el primer día aunque llegue después. |
| IOS-13 | La perilla principal en cada fila | aj. | 3 | se siente | cuidado | Dato vivo en todas las filas; la perilla, solo en la elegida. Con las dos en todas, la cadena vuelve a ser un panel de mandos. |
| IOS-14 | Herramienta mientras mantienes la tecla | sí | 3 | se siente | ayuda | Útil y pequeño. No compite con lo de arriba. |
| IOS-15 | Quitar de en medio las ventanas y volver | sí | 2 | se siente | ayuda | Hace falta en cuanto haya doce ventanas de efecto. |
| IOS-16 | Borde duro al desplazar | aj. | 3 | acabado | igual | Línea y fondo opaco. Sin los 6 px de desenfoque: no se ven y se pagan. |
| IOS-17 | Rectángulo en lo denso, cápsula en lo que destaca | sí | 1 | se ve | ayuda | Es la regla que salva al 03 de parecer todo botón. Manda sobre su §4. |
| IOS-18 | El pomo se vuelve cristal al agarrarlo | **no** | 4 | maquillaje | cuidado | Apaga al 46 % justo lo que estás tocando. Al revés: en reposo es gris y se enciende al agarrarlo. |
| IOS-19 | Quitar la automatización desde la perilla | sí | 2 | se siente | ayuda | Cierra un camino que hoy no tiene vuelta. |
| IOS-20 | Con el dedo, más zona | sí | 3 | base | igual | Barato y sin prisa. |

### Instalador (informe 05)

| Id | Qué es | V | P | ¿Apple? | ¿DAW? | Motivo y cambio |
|---|---|---|---|---|---|---|
| INS-01 | Ventana propia sobre el instalador | aj. | 1 | se ve | igual | Muy buen trabajo. Fuera halo, brillo y órbitas; emblema mayor; botón `#1c71ab`; y un solo dato de avance: los MB vuelven a cero a mitad de camino. |
| INS-02 | Actualizar desde la app | sí | 1 | se siente | igual | Repetí la cuenta con los `.blockmap`: de la 3.23 a la 3.24, 13,5 de 201,8 MB. El recorrido entero no lo probé. Es REN-07. |
| INS-03 | `latest.yml` y guion de publicar | aj. | 1 | base | igual | Un guion, no dos: `tools/publicar.mjs` hace también lo de WEB-16. |
| INS-04 | Actualizaciones firmadas con clave propia | sí | 1 | base | igual | Es la condición de INS-02. El repo ya firma con ECDSA P-256 (`tools/gallery-sign.ts:44`). La clave la guarda el dueño. |
| INS-05 | Editor vacío y «GitHub, Inc.» | sí | 1 | base | igual | Comprobado en las propiedades de los dos `.exe` de la 3.24. Es la marca en «Aplicaciones instaladas». |
| INS-06 | 202 MB guardados que nadie usa | sí | 2 | base | igual | Comprobado: 201.785.600 bytes. No se borran al actualizar, porque INS-02 los necesita; sí al desinstalar. |
| INS-07 | Desinstalador que pregunta qué se queda | sí | 2 | se ve | igual | Pantalla clara y honesta. No se publica sin las pruebas con rutas malas. |
| INS-08 | El instalador mata a Orbit sin preguntar | sí | 1 | base | igual | Leído en la plantilla: `Stop-Process`, sin cierre normal. Se pierde trabajo. El primero de su lista. |
| INS-09 | Pantalla de carga desde el primer momento | aj. | 1 | se ve | igual | Fundido de 220 ms y el mismo emblema. Que no dure ni un fotograma más de lo que tarda la app. Es REN-03. |
| INS-10 | Icono con placa y color de marca | aj. | 1 | se ve | igual | «Noche», con un canto interior claro de 1 px. «Azul» es el icono de cien apps. Decide el dueño. |
| INS-11 | Al `.ico` le faltan ocho tamaños | sí | 1 | base | igual | Comprobado: siete tamaños (`tools/qa/rasterize-icon.mjs:17`). |
| INS-12 | Primer arranque en el idioma de Windows | sí | 2 | se siente | igual | Comprobado: sin elección guardada, siempre español (`packages/core/src/i18n.ts:52`). |
| INS-13 | `.orbit`: comillas, idioma e icono propio | sí | 2 | base | igual | Leído: el programa se registra sin comillas (`NsisTarget.js:663`). El icono propio lo distingue en el Explorador. |
| INS-14 | Carpeta «Orbit Studio» | sí | 3 | base | igual | Comprobado: hoy es `@orbitdesktop`. Sale sola con INS-01 en instalaciones nuevas. |
| INS-15 | `docs/FIRMA.md` anticuado | sí | 1 | base | igual | Comprobado contra Microsoft: el certificado EV perdió el paso inmediato en 2024. Es WEB-22. |
| INS-16 | NSIS 3.12 en vez de 3.0.4 | sí | 2 | base | igual | Comprobado: se usa 3.0.4.1. Antes de INS-01, no a la vez. |
| INS-17 | Instalar escribe 1,4 GB para dejar 0,5 | sí | 4 | base | igual | Cierto por la plantilla, pero obliga a cambiarla. El propio 05 lo deja fuera de la v4.0. |
| INS-18 | El logo de verdad en «Acerca de» | sí | 1 | se ve | igual | Comprobado: hoy es el signo «◍» (`shell/AboutDialog.tsx:134`). Con el nombre dibujado. |
| INS-19 | Pruebas del instalador sin instalar nada | sí | 1 | base | igual | Sin ellas no se toca un programa que borra carpetas. De paso, las 12 pantallas a tres escalas. |
| INS-20 | Tarjeta de versión nueva y novedades | aj. | 2 | se ve | igual | Radio 16, como los popovers. Hoy son estilos en línea (`App.tsx:430-476`). |
| INS-21 | Instalador borroso y cuadro en inglés | sí | 1 | se ve | igual | Comprobado: el manifiesto de la 3.24 no lleva `dpiAware`. El cuadro en inglés no lo vi. |
| INS-22 | Lo que pinta Chromium sigue al tema | sí | 2 | acabado | igual | Comprobado: cero `nativeTheme`. Va con DIS-25. |
| INS-23 | Borra la versión vieja sin saber si cabe la nueva | sí | 1 | base | igual | Leído: desinstala (`installSection.nsh:52`) antes de extraer (`:66`). El disco lleno no lo provoqué. |

### Web (informe 09)

| Id | Qué es | V | P | ¿Apple? | ¿DAW? | Motivo y cambio |
|---|---|---|---|---|---|---|
| WEB-01 | Web propia con el motor real dentro | sí | 1 | se ve | — | La idea que la hace propia: no es un vídeo, suena de verdad. |
| WEB-02 | El aro del logo se parte en un compás | aj. | 1 | se ve | — | Lo mejor del paquete. En reposo: aro azul de marca, entero pulsable, y la app asomando por abajo. |
| WEB-03 | Un solo beat, con parar siempre a mano | sí | 1 | se siente | — | Un reloj para toda la página. Evita la web que suena por tres sitios. |
| WEB-04 | «Enciende el micro» | aj. | 1 | se ve | — | Al estreno, con toma grabada. La historia de la voz, en una tira recta de 5 s como la de la app: en redondo es un garabato. |
| WEB-05 | El compositor, tocable | aj. | 1 | se ve | — | Sube de la fase B a la A: es una de las tres patas del producto. |
| WEB-06 | La captura se convierte en la app | aj. | 3 | se ve | — | Fase C, como dice el 09. La foto real basta para abrir. |
| WEB-07 | Una onda que se abre en seis | sí | 2 | se ve | — | Explica los stems sin una palabra. Fase B. |
| WEB-08 | Mosaico de instrumentos | aj. | 2 | se ve | — | Solo recortes reales que suenan. El que no suene, se cae: sin sonido es el mosaico de siempre. |
| WEB-09 | Sala de verdad entre dos pestañas | sí | 3 | se ve | — | Convincente, pero para la segunda visita. |
| WEB-10 | Una sesión real de Claude | sí | 3 | se ve | — | Grabada de verdad o nada. Fase B. |
| WEB-11 | Llévate tu beat | sí | 1 | se siente | — | El puente entre la web y la app. El `.orbit` tiene que abrirse tal cual. |
| WEB-12 | Descarga honesta | aj. | 1 | se siente | — | El peso, de `release.json`: hoy son 202 MB de descarga y 498 instalado, no 192. Las cuatro preguntas, a la vista y no en acordeón. |
| WEB-13 | Movimiento en figuras musicales | sí | 1 | se siente | — | Una razón propia para cada duración. |
| WEB-14 | Mona Sans y tokens de la app | aj. | 1 | se ve | — | Mona solo en titulares; Inter en el texto. Juntas pesan 51,7 KB contra 49,1 de Mona sola. Tokens, de `v4.css`. |
| WEB-15 | Vite 7 con TSX pintado al construir | sí | 1 | base | — | Las herramientas del repo, y se lee sin JavaScript. |
| WEB-16 | Publicar en Cloudflare desde el PC | aj. | 1 | base | — | En el mismo guion que INS-03. |
| WEB-17 | Títulos, idiomas y tarjetas | sí | 1 | base | — | La tarjeta social, con el emblema y el nombre dibujado. |
| WEB-18 | Teclado y lector | aj. | 1 | se siente | — | Bien resuelto. El foco tiene que rodear el hueco, no ser un cuadrito en medio. |
| WEB-19 | Cabeceras, CSP y privacidad | sí | 1 | base | — | Es el piso de seguridad. Pide micro: sin esto no se publica. |
| WEB-20 | Capturas automáticas | aj. | 1 | base | — | Después de la interfaz v4. Antes enseñarían la app vieja. |
| WEB-21 | Las cifras salen del código | sí | 1 | base | — | Comprobado: `NOTICE:23`, `README.md:70` y `docs/FEATURES.md:194` llevan cifras viejas. |
| WEB-22 | Corregir `docs/FIRMA.md` | sí | 1 | base | — | Es INS-15: se hace una vez. |
| WEB-23 | Microsoft Store como segunda vía | sí | 3 | base | — | Comprobado en Microsoft: sin aviso solo en MSIX, que es otro paquete. El `.exe` sin firma no lo aceptan. Después de la v4.0. |
| WEB-24 | «Orbit Autotune» es marca ajena | sí | 1 | base | — | Comprobado en `packages/core/src/model/params.ts:386`. Decide el dueño antes de publicar la web; yo pondría «Orbit Tune». |
| WEB-25 | Reglas de color también en `apps/web` | sí | 1 | base | — | Comprobado: `tools/lint-css-colors.mjs:43` solo mira `packages/ui/src`. Es lo que mantiene unida a la familia. |
| WEB-26 | Presets de Prisma repetidos | sí | 3 | base | — | Comprobado en los tres paquetes de la demo. Es peso, no aspecto. |
| WEB-27 | `/afinar-voz` y `/hacer-un-beat` | sí | 3 | se siente | — | Buena segunda fase. |

---

## 11. Lo que nadie propuso

Por orden de lo que se nota.

1. **El estado «grabando».** El encargo es de alguien que graba voz. Hoy es un borde que late y una frase pequeña junto al
   botón (`shell/shell.css:333`, `shell/RecordMenu.tsx:129`), y el 03 no dibuja ese estado. **La cápsula de transporte
   entera pasa a rojo; el tiempo de la toma ocupa el sitio del 4/4 y la tonalidad, que grabando no se tocan, y al lado va
   el nivel de entrada.** En la cuenta atrás, la cápsula late a tempo. Se tiene que ver desde el micro, a dos metros.
   El rojo de `--rec` no vale de fondo: la letra blanca da 3,62:1. Falta un `--rec-fill`,
   `oklch(from var(--rec) min(l, .56) c h)`, que da `#c93a32` y 5,08. Pintado: `app92-dark-rec.png`.
2. **Una sola función de números.** Hoy hay 70 `.toFixed(` en 33 archivos, 46 signos U+2212 en 12, tres «-∞» con guion y
   un «−∞» bueno. De ahí salen «−240,0», «141.0» y «3.2 : 1». `format-number.ts`, con decibelios, porcentaje, tiempo,
   frecuencia y proporción; coma en español, punto en inglés, espacio duro y «—» en silencio.
3. **Una fuente única para la marca y los colores.** De `theme/v4.css` y un SVG salen el CSS de la web, el XAML del
   instalador, los PNG, el `.ico` y la portada, con un guion y una prueba que falla si alguno se aparta. Es lo único que
   evita que dentro de tres versiones haya otra vez tres azules.
4. **«Lo más claro es lo que tocas».** Pomos grises que se encienden, escala solo donde trabajas. Es lo que más limpia el
   Mixer sin quitar nada.
5. **El puntero, quieto al arrastrar una perilla o un fader.** Hoy se va por la pantalla: 0 usos de `requestPointerLock` y
   de `cursor: none`. Se esconde al empezar y vuelve donde estaba. Así se puede girar una perilla pegada al borde. Hay que
   probarlo en Electron con tableta y con pantalla táctil, donde no debe activarse.
6. **Imán al neutro.** Tres píxeles alrededor de 0 dB, pan al centro y 100 %. El 02 lo pone en las gráficas; donde más
   falta hace es en el fader y en el pan. Mayús lo salta.
7. **Tinta para las notas del clip.** §3.1. En claro no se ven, ni hoy ni en el boceto.
8. **Un solo cartelito por control.** Globo y burbuja de valor son la misma pieza en dos momentos.
9. **Líneas de medio píxel a 125 y 150 %.** El 03 dibuja cantos de 0,5 px en todo. A 100 % no los comprobé en un monitor
   normal, y a 125 % pueden parpadear. Si salen mal: 1 px con la mitad de opacidad.
10. **La app, a la vista, en la primera pantalla de la web.** Quien llega no ve el programa hasta bajar. 96 px de ventana
    real asomando por abajo lo arreglan.
11. **La precarga de ventanas (MEN-17), con prioridad 1.** Está en el 01 y nadie la conectó con el diseño. Una ventana que
    nace con un muelle precioso y vacía es peor que una que aparece llena y de golpe.
12. **La imagen de lo que arrastras.** No hay `setDragImage` en la interfaz: al llevar un sonido del Navegador al Rack se
    arrastra lo que pinta el sistema. Que sea su onda y su nombre. Pequeño y muy de Apple.

---

## 12. Riesgos

1. **Tres informes dibujan la misma ventana de efecto, dos los menús y dos la publicación.** Si cada tarjeta se
   reparte tal cual, se construyen dos veces y chocan. Repartir por obra (§3.10), no por informe.
2. **El día de los tokens cambia todo a la vez.** Letra más ancha, barra nueva y colores nuevos en el mismo paso. El arreglo
   para 1280 existe (03, apéndice C), pero solo está probado en español y con un proyecto vacío.
3. **Sin migración, a quien ya usa Orbit no le llega.** Los seis ajustes de aspecto se guardan aunque nadie los toque
   (`theme/appearance.ts:239`): letra de sistema y cristal apagado para siempre. El dueño sería el primero en decir «no veo
   cambios».
4. **El cristal puede ir mal en equipos con gráfica integrada**, y no lo ha medido nadie. Tampoco los cortes de audio.
5. **Todo cápsula.** Es la tentación al copiar el kit. La regla de §3.4 tiene que estar en `docs/THEMING.md`, no solo aquí.
6. **Pruebas que leen el texto y pasan con el fallo delante.** El fader (`test/widget-sliders.test.ts:95`) y los pasos del
   Rack están en verde hoy. Si las piezas nuevas se prueban igual, volverá a pasar. Que midan: contraste calculado, valor
   antes y después.
7. **Pantallas rehechas antes de partir el CSS y los avisos (REN-02, DIS-17).** Trabajo doble.
8. **Treinta iconos de varias manos.** Es donde más se nota lo hecho por partes. Una mano, una hoja, aprobada a 16 px.
9. **Las capturas de la web, antes de tiempo.** Enseñarían la app vieja con la marca nueva.
10. **El instalador puede hacer perder trabajo**: mata a Orbit sin pedir que guarde (INS-08) y borra la versión vieja antes
    de saber si cabe la nueva (INS-23). Con una ventana bonita encima sería peor: da confianza.
11. **El tamaño del encargo.** 55 obras de prioridad 1 aquí, y más de 90 con las del 90 (§13). Si se empieza por todas, se
    termina a medias en todas.

---

## 13. Orden, puertas y línea de corte

### Tandas

| Tanda | Qué | Ids |
|---|---|---|
| **0. Lo que no espera** | Fallos pequeños que se notan hoy. Pueden salir en una 3.24.x | IOS-01, 02, 04 · DIS-05, 06, 08, 28, 36 · INS-05, 08, 11, 15, 21, 23 · WEB-21 |
| **1. Cimientos** | Fuente única de valores y emblema, medidores en un lienzo, avisos por clave (core, Mixer y Rack), capas de CSS, tokens, letra con su migración, cristal, pulsación | REN-01, REN-02 · DIS-01, 02, 15, 16, 17 (pasos 0 a 3), 24 · IOS-05, 06, 08, 09, 17 |
| **2. Piezas** | Menú, segmentado, interruptor, selector, perilla, números, burbuja, precarga de ventanas | DIS-07, 09, 10, 11 · IOS-03, 07, 11 · MEN-17 |
| **3. Pantallas** | Barra, Mixer, ventana de efecto, Playlist, ventanas a la medida | DIS-12, 03, 04, 20, 14 |
| **4. Marca e instalador** | Icono, «Acerca de», portada, ventana, firma propia, actualización, pruebas | INS-10, 18, 09, 01, 04, 03, 02, 19 |
| **5. Web** | Seis secciones y, al final, las capturas | WEB-01 a 05, 11 a 15, 17 a 20, 24, 25 |

**Las seis secciones del estreno:** el beat, la app en foto, tu voz (con toma grabada), el compositor, llévatelo y
descarga. El compositor sube de la fase B del 09 a la A: es una de las tres cosas que promete el texto de la portada.
WEB-16 va con INS-03 en la tanda 4, y WEB-22 con INS-15 en la 0.

### Puertas

Las pasa un crítico que no construyó la tanda. Si una falla, no se sigue.

| Puerta | Se pasa si… |
|---|---|
| Tres tamaños, tres temas | Capturas a 1280×720, 1920×1080 y 3440×1439, en español e inglés, y a escala 100, 115 y 150 %, también en ventana suelta. Nada se corta ni sobra |
| Contraste | Ningún texto por debajo de 4,5:1. Ningún control por debajo de 3:1, salvo el pulgar del segmentado (2:1, con la letra en seminegrita) y los pasos vacíos (1,5:1) |
| Un botón | Como mucho un botón relleno por ventana |
| Entrecerrar los ojos | Con la captura desenfocada, lo primero que se ve es lo que estás haciendo, no treinta pomos |
| Quitar el efecto | Sin cristal, sin curva y sin animación, sigue siendo mejor que la v3.24 |
| Tapar el logo | Sigue siendo Orbit |
| Audio sonando | Cuatro editores y un menú abierto: hilo principal por debajo de 110 ms por segundo y ni un corte en un minuto |
| Quien ya lo usaba | Con los ajustes de una 3.24 real, la app abre con la letra y el cristal nuevos |

### Línea de corte

Si no cabe todo, se corta de abajo arriba. **La app va primero: la web la enseña y el instalador la instala.**

1. **No se toca:** tandas 0, 1 y 2, la barra y el Mixer. Sin esto no hay v4.
2. **Duele, pero se puede partir:** la ventana de efecto. Gráfica propia para el EQ y la dinámica; la de la Reverb es la
   siguiente. Las demás, con el pie de perillas y sin gráfica, hasta la 4.0.x.
3. **Puede salir una semana después:** instalador con ventana propia y web. Mejor tarde y bien que a la vez y a medias.
4. **Lo primero que se cae:** todo lo que lleva 2 y 3 en §10.

### Con el crítico de código (90)

El [90](90-critico-codigo.md) se cerró mientras yo escribía este. Revisa 00, 01, 02 y 04. Coincidimos en nueve obras. Donde
había que elegir uno:

| Tema | El 90 | El 92 | Queda |
|---|---|---|---|
| Orden | olas 0 a 5 | tandas 0 a 5 | **Las olas.** Mi tanda 0 entra en la ola 1; la 1 y la 2, en la ola 2; la 3, en la ola 3. La 4 y la 5 van aparte: casi todo son otros archivos. INS-09 es REN-03 y va en la ola 1 |
| Gráficas al estreno | EQ y dinámica | Comp, EQ y Reverb | **EQ y dinámica.** La Reverb, la siguiente |
| REN-02 | prioridad 2; solo core, Mixer y Rack | antes de rehacer pantallas | **Acotada como dice el 90, en el mismo encargo que REN-01 y DIS-03.** Es la misma pantalla y el mismo dueño |
| Menús | por dentro, con las mismas props (MEN-13) | DIS-07 | **Como dice el 90**, con mis medidas. Todos cambian el mismo día |

**Antes de lo mío tiene que estar:** la barrera de errores (90 §8.1), Electron 45 (REN-04), `Mixer.tsx` partido en piezas,
REN-08 para DIS-03 y la lista única de efectos (PLG-23) para DIS-04.

**Dos cosas suyas que tocan al diseño:**

- **Una ventana suelta se corta por abajo si la escala pasa del 100 %** (`shell/detached.css:5`). En la ventana de efecto, lo
  de abajo son las perillas. Es una línea, y va antes que DIS-04.
- **`docs/THEMING.md:130` y `:134` prohíben lo que pide el 03:** que algo entre moviéndose y vestir los `<select>` por
  dentro. Se reescriben en el mismo commit. La razón de la primera, no pelear con el arrastre, se respeta: la ventana se
  mueve con `left` y `top` (`shell/InternalWindow.tsx:427`), entra con `translate` y nunca con escala.

**Juntos pasan de 90 obras distintas de prioridad 1**, sin contar lo que cada crítico añade ni el del productor, que no
estaba cuando cerré. No caben todas a la vez. Primero cae todo lo de prioridad 2; después, la web y el instalador salen
más tarde; y si aún falta, sale PLG-16.

---

## 14. Lo que decide el dueño

| Pregunta | Mi recomendación |
|---|---|
| ¿Icono «Noche» o «Azul»? | **«Noche».** Se lee mejor a 16 px y es el del instalador. El azul es el de cien apps |
| ¿Nombre del afinador? | **«Orbit Tune».** «Auto-Tune» es marca de otra empresa y la web lo va a poner en grande. Los proyectos no se rompen: por dentro sigue siendo `autotune` |
| ¿Editor de canal debajo del Rack al componer? | **Como opción** en «Organizar», y decidir después de una semana de uso |
| ¿Cristal encendido de fábrica? | **Sí**, si pasa la medida en gráfica integrada |
| ¿Quién graba la toma de voz y qué tema se cede? | Hace falta para la web. Una toma de cuatro compases con y sin afinar |
| ¿Dominio y cuenta de Cloudflare? | Hace falta para publicar la web |
| ¿Firmar el instalador? | Para el estreno, sin firma de pago, y decirlo claro en la página. Ni el certificado caro quita ya el aviso de golpe: Microsoft lo dice en su documentación, revisada el 10 de noviembre |
| ¿Dónde se guarda la clave de las actualizaciones? | Fuera del repo y con dos copias. Sin clave no se enciende INS-02 |

---

## 15. Cómo repetir mis medidas

Los guiones están en `out/v4/critico-diseno/`. No se versionan y tardan segundos. Los de medir no escriben nada; se
ejecutan desde la raíz del repo con `python -B`.

| Guion | Qué mide |
|---|---|
| `color.py`, `color2.py`, `repaso.py` | Fórmulas del acento y contraste de cada valor de §3 |
| `velo14.py`, `teclas.py`, `peligro.py` | El velo del menú sobre los catorce colores de pista y sobre las teclas del piano, en cuenta |
| `boceto/velo.cjs`, `boceto/velo_medir.py` | Lo mismo, pintado con su desenfoque y leído píxel a píxel |
| `pixeles.py`, `pulgar.py` | El pulgar del segmentado en los bocetos, píxel a píxel |
| `pomo.py`, `cuenta.py` | Pomos y cifras de escala |
| `notas_clip.py`, `tinta_clip.py` | Las notas dentro del clip: en los bocetos y con la tinta nueva |
| `anchos.py`, `letra_web.py` | Ancho y altura de Inter contra Segoe, y peso de las dos letras de la web |
| `rojo.py` | El rojo de fondo de la cápsula al grabar |
| `boceto/hacer.py`, `boceto/pintar.cjs`, `boceto/recortes.py` | Ponen los valores de §3 sobre el boceto del 03 y lo capturan, en un Electron sin ventana |
| `boceto/prueba.cjs` | Carga el CSS de §3.11 detrás del kit del 03 y lee lo que calcula el navegador, y la entrada y la salida de un menú fotograma a fotograma |

---

## 16. No comprobado

- **No abrí la app.** Todo lo visual sale de capturas y bocetos. Lo de «salta» o «tarda» sale de leer el código y de los
  otros informes.
- **GPU, latencia y cortes de audio:** cifras del 01, el 04 y el 08. No las repetí. En gráfica integrada no lo ha medido
  nadie.
- **Los contrastes del velo al 86 %** están medidos con su desenfoque y su saturación, pero sobre colores lisos. El del 78 %
  es una cuenta. Sobre una onda o un medidor en movimiento no lo medí.
- **Mis valores los vi en un boceto quieto**, sin GPU y a 100 %. No en la app, no en un monitor grande y no en movimiento: la
  entrada del menú la leí en números. Van a la primera puerta.
- **Nada a 125 ni a 150 % de escala, nada en un móvil de verdad**, y el acrílico, sin un escritorio real detrás.
- **INS-08 e INS-23** los leí en la plantilla de electron-builder. No los provoqué. El recorrido completo de INS-02, tampoco.
- **El CSS de §3.11** está probado con el kit del 03 y con el Electron de hoy, el 43. En la app manda además
  `theme/native.css`: ahí puede chocar. Con Electron 45 hay que repetir `boceto/prueba.cjs`.
