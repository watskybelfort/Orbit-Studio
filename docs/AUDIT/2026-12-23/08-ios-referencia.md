# 08 · Referencia de iOS: cómo se ve, cómo se mueve y qué aguanta un DAW

Investigación para la v4.0 · 2026-12-23 · prefijo **IOS** · código en solo lectura (v3.24.0).

La pregunta: qué hace hoy que una app se sienta de Apple, en números que se puedan escribir en CSS. Y qué
parte aguanta un programa denso, con ratón, con lienzos repintando a 60 fotogramas y con audio sonando.

Este informe es la **referencia**. La dirección de diseño está en el [03](03-diseno-ios.md) y la ventana de
plugin, en el [02](02-plugins.md). Donde lo de aquí confirma o corrige algo de allí, se dice con su ítem (§11).

## Índice

1. [Lo esencial](#1-lo-esencial)
2. [Cómo se hizo y qué límites tiene](#2-cómo-se-hizo-y-qué-límites-tiene)
3. [«iOS actual» es el 27](#3-ios-actual-es-el-27)
4. [Los números](#4-los-números)
5. [Movimiento](#5-movimiento)
6. [Vidrio: receta, lectura y coste](#6-vidrio-receta-lectura-y-coste)
7. [Letra](#7-letra)
8. [Cómo lo resuelven las apps de música](#8-cómo-lo-resuelven-las-apps-de-música)
9. [Copiar, adaptar, no copiar](#9-copiar-adaptar-no-copiar)
10. [Medido en Orbit](#10-medido-en-orbit)
11. [Qué confirma y qué corrige de los informes 02 y 03](#11-qué-confirma-y-qué-corrige-de-los-informes-02-y-03)
12. [Propuestas](#12-propuestas)
13. [No comprobado](#13-no-comprobado)
14. [Fuentes](#14-fuentes)

---

## 1. Lo esencial

1. **«iOS actual» es el 27, no el 26.** Salió el 14 de septiembre de 2026 y corrige al 26. El vidrio
   difumina más y lleva un canto oscuro. Las barras se vuelven lisas cuando algo pasa por debajo. Los iconos
   de la barra de menús vienen apagados. Todo eso le viene bien a un DAW (§3).
2. **Apple no pone vidrio en el contenido.** Tampoco en su propio DAW: en Logic va en los popovers, los
   botones, la barra de control y el mixer. Sus notas no nombran ni la rejilla ni las regiones. Orbit ya sigue
   esa regla, y se conserva.
3. **Lo que más se nota no es el desenfoque.** Es que todo responde en el mismo fotograma, que las cosas
   nacen de donde tocaste, que nada rebota sin motivo y que una pieza siempre es la misma.
4. **El vidrio barato cuesta casi nada y el de las demos web hunde la app.** Un menú: 0,1 % de GPU. Seis
   lentes con refracción de color: 27 fotogramas por segundo (§6.3).
5. **En oscuro, el velo de los menús va al 86 %.** Ni al 73 de Apple ni al 76 del informe 03. Con el 76, el
   texto secundario baja a 3,8:1 sobre un clip lima. Con el 86 sube a 4,9. En claro, el 78 % del 03 ya vale (§6.2).
6. **Lo que lleva desenfoque, con esquina redonda normal. Lo opaco, con curva continua.** Juntar las dos
   cosas en un elemento cuesta de 2 a 8 veces más. Separadas salen gratis (§6.4).
7. **Dos fallos de manos pesan más que cualquier piel.** Pulsar Mayús a mitad de arrastre hace saltar la
   perilla: el pan pasa de 0,600 a 0,102 con un píxel. Y el fader salta al agarrarlo, aunque la auditoría del
   17-dic lo dio por corregido y hay un test en verde que lo afirma (§10).

### Las diez primeras

| Id | Qué | Tipo | Valor | Esfuerzo | ¿Existe? | Se une con |
|---|---|---|---|---|---|---|
| IOS-01 | Mayús a mitad de arrastre hace saltar la perilla | fallo | 5 | S | no | — |
| IOS-02 | El fader se agarra de verdad, y el test lo comprueba | fallo | 5 | S | parcial | PLG-05 |
| IOS-03 | Burbuja de valor, y escribir el número en cualquier control | mejora | 5 | M | parcial | PLG-21, DIS-11 |
| IOS-04 | El arco nace en el valor neutro | mejora | 4 | S | no | DIS-11 |
| IOS-05 | Vidrio de los menús al 86 %, encendido de fábrica | diseño | 4 | S | parcial | corrige DIS §3.4 |
| IOS-06 | Curva continua en lo opaco; redondo en lo que desenfoca | tecnología | 3 | S | no | acota DIS-15 |
| IOS-07 | Menús que nacen de donde tocas y se pueden interrumpir | diseño | 5 | M | parcial | DIS-07 |
| IOS-08 | Inter entera, autoalojada y al 97 % | tecnología | 5 | S | no | DIS-02 |
| IOS-09 | Todo lo que se pulsa responde en el acto | diseño | 4 | S | parcial | DIS-16 |
| IOS-12 | Ventana de efecto: la cadena al pie y dos tamaños | función | 4 | M | no | PLG-11 |

---

## 2. Cómo se hizo y qué límites tiene

- **Apple, de hoy.** 60 páginas de las Human Interface Guidelines (HIG) descargadas, y leídas las que se citan.
  También la guía «Adopting Liquid Glass», la documentación de SwiftUI y las transcripciones de las sesiones
  (2018, 2023, 2025 y 2026).
- **Lo que Apple no publica.** Su kit de Figma de iOS 27, leído por un tercero con la API, y medidas de
  terceros en el simulador.
- **Apps de música.** La guía oficial de Logic Pro para iPad, los manuales de AUM, Koala, Drambo y Cubasis,
  las novedades de FL Studio Mobile 5 y el manual de FL Studio.
- **Medido aquí.** En el Electron del repo (43.7.7, Chromium 150): coste del vidrio, contraste, muelles,
  métricas de letra y una muestra de las piezas en oscuro y claro. Y en la app viva, con una instancia de
  prueba sin sonido: arrastres de perilla y fader, y el menú «Crear» con seis vidrios distintos.
- Guiones y capturas: `out/v4/ios/` (local, no se versiona). La muestra es `muestra.html`; las capturas,
  `app/M-oscuro.png`, `app/M-claro.png`, `app/AB-crear.png`, `app/G-hoja.png` y `app/V-hoja.png`.

**De dónde sale cada número.** Las tablas llevan una letra:

| Letra | Quiere decir |
|---|---|
| **A** | Lo dice Apple |
| **K** | Kit oficial de Figma de iOS 27, leído por un tercero |
| **T** | Medido por terceros en el simulador o en una app |
| **O** | Medido o calculado aquí |
| **D** | Decisión mía. Se puede cambiar |

**Límites, dichos claro:**

- **Apple no publica con qué escala ni con qué muelle se abre un menú.** Lo busqué dos veces y tampoco lo ha
  medido nadie. Lo que propongo ahí es criterio, no copia.
- **La GPU es una sola**, una RTX 4070 Ti, con la CPU al 100 % por otros agentes y dos muestras por
  variante. Vale para comparar unas con otras. No vale como cifra absoluta. Con una gráfica integrada no se pudo.
- **El contraste está calculado con el color puro** que hay debajo del menú. Tras el desenfoque el fondo real
  es una mezcla, así que es el caso malo.
- El kit lo leyó un tercero. Sus colores coinciden con los de las HIG; el resto no lo pude contrastar.

---

## 3. «iOS actual» es el 27

Presentado en junio de 2026 y publicado el 14 de septiembre. En el Mac es macOS 27 «Golden Gate». Las
revisiones de otoño (27.0.1, 27.2 y 27.2.1) no tocan el vidrio, según
[Liquid Glass Design](https://liquidglassdesign.com/blog/ios-27-liquid-glass-changes).

| Qué cambió del 26 al 27 | Dónde lo dice Apple | Qué le dice a Orbit |
|---|---|---|
| El vidrio «difumina mejor el contenido complejo que tiene detrás» | [State of the Union](https://developer.apple.com/videos/play/wwdc2026/102/) 22:43 | Velo alto. La transparencia no es el objetivo |
| «Un canto oscurecido, con brillos más vivos» | 22:50 | Dos líneas de medio píxel: clara por dentro, oscura por fuera |
| Un deslizador en Ajustes, «de muy claro a tintado del todo» | 22:57 | Un deslizador, no un interruptor (IOS-10) |
| Barra lisa cuando el contenido pasa por debajo | 24:10 · [UIKit](https://developer.apple.com/videos/play/wwdc2026/278/) 11:50 · [AppKit](https://developer.apple.com/videos/play/wwdc2026/289/) 14:31 | Borde duro al desplazar, no un degradado (IOS-16) |
| El mismo radio, más cerrado, en todas las ventanas del Mac | 24:01 | Un solo radio de ventana |
| Barras laterales hasta el borde de la ventana | 23:36 | El Navegador pegado al borde está bien. No hacerlo flotar |
| Iconos apagados de fábrica en la barra de menús, en Mac y iPad | 24:27 a 24:40 · UIKit 12:24 · [HIG, 8-jun-2026](https://developer.apple.com/design/human-interface-guidelines/menus) | Icono en el grupo entero o en ninguno (IOS-11) |
| El vidrio «bota un poco al hacer clic», solo en controles. «Un poco da para mucho» | AppKit 15:01 a 15:27 | El rebote va en el botón. Nunca en la ventana |
| Selección de la barra lateral en seminegrita | AppKit 14:45 | Peso 600 en lo elegido |
| En iOS 27.2, Apple Music deja la biblioteca en monocromo. El acento marca solo la pestaña activa | [9to5Mac](https://9to5mac.com/2026/10/22/ios-27-2-introduces-design-changes-for-these-apple-apps/) | El color, para lo elegido y nada más |
| Guía para los Mac con pantalla táctil: zona de toque mayor, «con el mismo tamaño y densidad» | [HIG, 28-oct-2026](https://developer.apple.com/design/human-interface-guidelines/designing-for-macos) | Para un portátil táctil se agranda la zona, no el botón (IOS-20) |

La lectura es simple. Apple probó el vidrio muy transparente durante un año y ha dado marcha atrás hacia lo
legible. Copiar hoy el aspecto del 26 es copiar lo que Apple ya corrigió.

---

## 4. Los números

### 4.1 La regla para pasar de dedo a ratón

Apple ya hizo esa cuenta entre sus dos plataformas. Sale de las HIG
([Typography](https://developer.apple.com/design/human-interface-guidelines/typography),
[Accessibility](https://developer.apple.com/design/human-interface-guidelines/accessibility)) [A]:

| | iOS y iPadOS | macOS | Factor |
|---|---|---|---|
| Texto de cuerpo | 17 pt, mínimo 11 | 13 pt, mínimo 10 | ×0,76 |
| Control cómodo | 44 × 44 pt | 28 × 28 pt | ×0,64 |
| Control mínimo | 28 × 28 pt | 20 × 20 pt | ×0,71 |

**La letra se multiplica por 0,76 y los altos por 0,64.** Con eso, cada medida de iOS tiene su equivalente en
Orbit. Para inspectores densos Apple mantiene además los tamaños compactos de antes
(`prefersCompactControlSizeMetrics`, [AppKit 2025](https://developer.apple.com/videos/play/wwdc2025/310/) 12:43).

### 4.2 Alturas y anchos

| Pieza | iOS 27 | | ×0,64 | El 03 propone | Veredicto |
|---|---|---|---|---|---|
| Fila de lista | 52; 68 con subtítulo | K | 33 · 44 | 40 · 44 | Bien, holgada. 36 si la ventana va justa |
| Margen de la fila | 16 | K, T | 10 | 12 | Bien |
| Separador | Desde donde empieza el texto. Ninguno tras la última fila | K, T | igual | igual | Bien |
| Cabecera de grupo | 42 a 48 de alto, sin mayúsculas | K, A | 28 | 13/600, sin mayúsculas | Bien |
| Fila de menú | unos 44 | T | 28 | 28 | Bien |
| Ancho de menú | 250; 238 el de un botón | K, T | 160 | mínimo 200 | Bien. Tope 320 |
| Botón | 28 · 34 · 50 | K | 18 · 22 · 32 | 24 · 28 · 32 | Bien |
| Aire a los lados del botón | 10 · 14 · 20 | K | 6 · 9 · 13 | 10 · 12 · 16 | Bien |
| Control segmentado | 32 o 50 | T | 20 · 32 | 28 | Bien |
| Interruptor | 64 × 28 | T | 41 × 18 | 40 × 22 | Demasiado alto. 44 × 20 (IOS-17) |
| Pomo de deslizador | 38 × 24 | T | 24 × 15 | 24 × 18 | 24 × 16 |
| Barra superior y su botón | 54 y 44 | K | 35 y 28 | 44 y 28 | Bien |
| Barra del Mac 27 | 52, control 36, hueco 8 | T | — | 44, 28, 8 | Bien. Más densa que la de Apple |
| Alerta | 300 de ancho, margen 14, botones 48 | K | — | hoja de 300 a 560 | Bien |
| Tirador de hoja | 58 × 4, a 5 del borde | K | — | no lleva | Bien. Es para el dedo |

### 4.3 Radios y esquinas concéntricas

| Pieza | iOS 27 | | Orbit hoy | El 03 propone |
|---|---|---|---|---|
| Menú, menú contextual, alerta | 34 | K | 12 a 14 | 14 |
| Popover | 38 | K | 14 | 16 |
| Hoja grande, arriba | 38; 32 en la última revisión del kit | K | 16 | 22 |
| Grupo de lista | 26 | K, T | 12 | 12 |
| Ficha de acción dentro de un menú | 20 | K | — | 9 |
| Ventana de Mac | 20 en el 27, 26 en el 26, 10 antes | T | 14 | 16 |
| Fila resaltada de un menú | concéntrica | A | 7 | 9 |

La regla de los radios es de Apple y no admite gusto
([sesión 356](https://developer.apple.com/videos/play/wwdc2025/356/) 03:42, `ConcentricRectangle`,
`cornerConfiguration` con mínimo en AppKit 16:27):

> **radio de dentro = radio de fuera − separación**, y nunca menos que un mínimo.

```css
--menu-r: calc(var(--radius) * 1.75);                             /* 14 con el radio de fábrica */
--menu-pad: 5px;
--menu-item-r: max(calc(var(--radius) * .5), calc(var(--menu-r) - var(--menu-pad)));   /* 9 */
```

Hoy la fila tiene 7 dentro de un menú de 12 con 6 de margen: le tocaría 6. Está cerca, pero por casualidad.

**Cápsula, no siempre.** Apple lo separa por densidad (356, 04:15 a 04:37): la cápsula «da foco y claridad a lo
táctil, pero en escritorios densos se reserva para la acción que destaca». En el Mac, los tamaños mini,
pequeño y mediano siguen siendo **rectángulos redondeados**. Solo el grande es cápsula.

### 4.4 Menús, popovers y hojas

| Regla | | Fuente |
|---|---|---|
| Orden de la fila: marca, icono, nombre y, al final, el accesorio. Todo en columna | A | 356, 16:52 · [310](https://developer.apple.com/videos/play/wwdc2025/310/) 16:51 |
| Icono siempre delante, también en el Mac | A | [323](https://developer.apple.com/videos/play/wwdc2025/323/) 16:38 |
| Icono solo donde ayuda a encontrar la fila. En todo el grupo o en nada | A | [HIG Menus](https://developer.apple.com/design/human-interface-guidelines/menus) |
| Acciones muy parecidas: un icono para la primera, no variantes | A | 356, 15:51 |
| Fila de 3 o 4 acciones rápidas arriba, con icono | A | HIG Menus, tamaños «small» y «medium» |
| Separador solo entre grupos | A, T | HIG Menus |
| Un nivel de submenú | A | HIG Menus |
| Lo no disponible: apagado en un menú, **oculto** en uno contextual | A | [HIG Context menus](https://developer.apple.com/design/human-interface-guidelines/context-menus) |
| Borrar, al final y en rojo | A | HIG Context menus |
| El menú nace de su botón | A | [284](https://developer.apple.com/videos/play/wwdc2025/284/) 13:39 · 323, 07:27 |
| Un popover a la vez; se cierra al tocar fuera; se puede desprender | A | HIG Popovers |
| Cancelar delante y Listo detrás. Si el resultado se mira una y otra vez, es un **panel**, no una hoja | A | HIG Sheets |
| Botón más probable, al final de la fila | A | HIG Alerts |

La última regla de hojas decide una duda de Orbit. Un efecto se ajusta mientras se escucha: es un panel que se
queda, no una hoja que tapa. Exportar se decide y se cierra: es una hoja.

### 4.5 Oscuro y claro

| | Claro | Oscuro | |
|---|---|---|---|
| Fondos agrupados | `#f2f2f7` y encima `#ffffff` | `#000`, `#1c1c1e`, `#2c2c2e` | K |
| Fondos elevados (popovers, hojas) | los mismos | un paso más claros: `#1c1c1e`, `#2c2c2e`, `#3a3a3c` | K |
| Texto secundario | `#3c3c43` al 60 % | `#ebebf5` al 70 % | K |
| Separador | negro al 12 % | blanco al 17 % | K |
| Relleno de control | `#787880` al 20 % | `#787880` al 36 % | K |
| Velo del vidrio | `#fff` al 70 % + `#bfbfbf` al 10 % | `#1a1a1a` al 70 % | K |
| Canto del vidrio, 0,5 px | `#dbdbdb` | `#a6a6a6` | K |
| Sombra del vidrio (0 8 48) | negro al 25 % | negro al 45 % | K |
| Velo detrás de una alerta | negro al 20 % | negro al 48 % | K |
| Azul · verde · rojo | `0 136 255` · `52 199 89` · `255 56 60` | `0 145 255` · `48 209 88` · `255 66 69` | A |

Tres reglas que salen de ahí:

1. **En oscuro, la altura se dice con luz.** Una sombra sobre negro no se ve. Lo que flota es un paso más claro.
   En Orbit hoy el popup y la superficie de la app son el mismo color, `#24262c` (`theme/tokens.css:124` y `:151`).
2. **En claro, la altura se dice con sombra.** El popup es blanco como la ventana.
3. **Los rellenos casi se duplican en oscuro.** Un mismo porcentaje en los dos temas deja uno mal.

El objetivo de contraste de Apple es 4,5:1 hasta 17 pt y 3:1 desde 18 pt o en negrita. En oscuro pide apuntar a 7:1
con letra pequeña ([HIG Dark Mode](https://developer.apple.com/design/human-interface-guidelines/dark-mode)) [A].

### 4.6 Tintado y pulsación

| Regla | | Fuente |
|---|---|---|
| El vidrio no tiene color propio. Se tinta la acción principal o un aviso de estado, y nada más | A | [HIG Color](https://developer.apple.com/design/human-interface-guidelines/color) · [219](https://developer.apple.com/videos/play/wwdc2025/219/) 17:21 |
| Se tinta el **fondo**, no el icono ni la letra. Nunca varios botones a la vez | A | HIG Color |
| Botón principal sobre vidrio: casi opaco. Blanco al 94 % y el acento encima | K | |
| Botones sobre el contenido. Relleno: acento macizo y letra blanca. Tintado: acento al 15 %. Gris: 8 % en claro, 18 % en oscuro | K | |
| Pulsado: el gris sube a 12 % y 24 %; el relleno baja al 70 % | K | |
| Fila elegida: 16 % y 32 %. Fila pulsada: 12 % y 24 % | K | |
| Al tocar se ilumina en el acto. La luz nace bajo el dedo y se extiende | A | 219, 03:41 y 12:05 |
| Todo botón propio lleva estado pulsado | A | HIG Buttons |
| Con puntero: los botones se resaltan. Las filas **no crecen**, porque pisarían a la de al lado | A | [HIG Pointing devices](https://developer.apple.com/design/human-interface-guidelines/pointing-devices) |

En Orbit eso son tres rellenos y ni un color nuevo: **7 %** de tinta al pasar, **13 %** al pulsar (los del informe 03) y acento solo en la acción
principal. Dos cosas no las copiaría. Bajar el relleno al 70 % al pulsar, porque apaga también la letra: mejor oscurecerlo un paso. Y la luz que nace
bajo el dedo: con ratón, el puntero ya dice dónde estás.

---

## 5. Movimiento

### 5.1 De un muelle de SwiftUI a CSS

SwiftUI describe un muelle con dos números: cuánto tarda (`response` o `duration`) y cuánto rebota (`bounce`,
que es 1 menos la amortiguación). Al resolverlo sale algo cómodo: **la forma solo depende del rebote**. Con tres
curvas se escribe todo, y solo cambia la duración [O].

```css
:root {
  /* bounce 0 · la duración CSS es response × 1,18 */
  --spring-smooth: linear(0, .021 3%, .085 6.5%, .45 20.5%, .615 28%, .733 35%, .823 42.5%, .899 52.3%, .95 63.7%, .978 77%, 1);
  /* bounce 0,15 · response × 1,08 · se pasa un 0,6 % */
  --spring-snappy: linear(0, .025 3.5%, .097 7.5%, .504 23%, .672 30.5%, .788 37.3%, .876 44.5%, .948 54%, .988 65%, 1.005 80.5%, 1);
  /* bounce 0,3 · response × 1,11 · se pasa un 4,6 % */
  --spring-bouncy: linear(0, .027 3.5%, .113 7.8%, .576 23%, .758 30%, .878 36.3%, .966 43%, 1.023 51%, 1.045 60.5%, 1);
}
```

| Muelle de Apple | response · rebote | Duración CSS | Llega al 90 % en | Se pasa |
|---|---|---|---|---|
| `.smooth` | 0,5 · 0 | 591 ms | 310 ms | 0 |
| `.snappy` | 0,5 · 0,15 | 538 ms | 254 ms | 0,6 % |
| `.bouncy` | 0,5 · 0,3 | 556 ms | 210 ms | 4,6 % |
| `.spring` | 0,55 · 0,175 | 622 ms | 270 ms | <1 % |
| `.interactiveSpring` | 0,15 · 0,14 | 149 ms | 78 ms | <1 % |

Para otras duraciones: **response × 1,18** (sin rebote) o **× 1,08** (0,15). Donde haga falta una bezier:
`(.30,.42,.18,.96)` y `(.40,.64,.20,.97)`, con un error máximo de 2,4 % y 3,7 %.

`stiffness = (2π ÷ response)²` y `damping = 4π × amortiguación ÷ response`, con masa 1.

**Cuándo rebota.** La regla de Apple es de 2018 y no ha cambiado ([sesión 803](https://developer.apple.com/videos/play/wwdc2018/803/)
36:16 a 37:39): sin rebote por defecto, y solo un poco si **el gesto traía impulso**. En 2023 lo repite: «si dudas,
bounce 0» ([10158](https://developer.apple.com/videos/play/wwdc2023/10158/)). Un menú que se abre con un clic no trae impulso.

### 5.2 Qué usa cada cosa

| Cosa | Muelle | Dura | Detalle | |
|---|---|---|---|---|
| Pulsar | ninguno al bajar; `smooth` al soltar | 0 · 177 ms | Relleno en el acto. Escala 0,97 solo en botones sueltos | A, D |
| Menú y popover | `smooth` 0,18 | 213 ms | Desde la esquina que toca su botón. Opacidad en los primeros 80 ms | A (origen), D (cifras) |
| Cerrar cualquier cosa | — | 90 a 120 ms | Solo opacidad. Nada espera a que acabe | D |
| Pulgar del segmentado, interruptor | `snappy` 0,22 | 237 ms | Viaja; no se funde | D |
| Panel lateral | `smooth` 0,28 | 331 ms | | D |
| Hoja | `smooth` 0,35 | 414 ms | | D |
| Medidores, cursor, notas, clips | nunca | 0 | Lo que mueve el usuario está donde está el puntero | A |

El informe 03 fija cuatro muelles (`press`, `snap`, `move`, `pop`). Los resolví igual y **caen en esta familia**.
Sirven tal cual. Su menú escala desde 0,9; en uno alto, como el de canal (482 px), el borde de abajo recorre 48 px.
Yo probaría 0,95 en los de más de 300 px. Es criterio: que decida el crítico con los dos delante.

### 5.3 Dos reglas de Apple que casi nadie copia

- **Se tiene que poder interrumpir** ([HIG Motion](https://developer.apple.com/design/human-interface-guidelines/motion):
  «let people cancel motion»). En CSS: `transition` con `@starting-style`, no `@keyframes`, como ya pide el 03. Lo comprobé por mi
  lado en el Electron del repo: a los 45 ms de cerrar, la opacidad iba por 0,26; al arrepentirse, siguió subiendo
  desde ahí. Con `@keyframes` vuelve a empezar de cero y se ve un parpadeo.
- **Lo frecuente no se anima** («avoid adding motion to UI interactions that occur frequently»). Pasar el ratón por una
  lista, cambiar de nota, mover la selección con flechas: sin transición.

---

## 6. Vidrio: receta, lectura y coste

### 6.1 Lo que hace Apple

| Vidrio | Velo | Desenfoque | Saturación | |
|---|---|---|---|---|
| Normal, medido en el simulador 26.5 | 0,73 | 5,4 px | unas 1,8 | [T](https://github.com/seunghan91/ios27-design-system) |
| Claro (`.clear`), medido | 0,08 | 1,4 px | — | T |
| Barra lisa (borde duro), claro | `#fff` 0,85 y línea negra al 5 % | 6 px | — | K |
| Barra lisa, oscuro | `#000` 0,55 y línea negra al 10 % | 6 px | — | K |
| Material de fondo «grueso», oscuro | negro 0,60 | 100 px | — | K |

El desenfoque de Apple es corto porque su vidrio además **refracta** los bordes. Sin refracción, 5 px se ven sucios.

### 6.2 La receta de Orbit, y por qué al 86 %

Debajo de un menú de Orbit hay clips de colores vivos que se mueven. La tabla usa los velos y las tintas del informe 03
sobre los 14 colores de pista de la app (`theme/track-palette.ts`), y enseña **el peor de los 14** [O]:

| Velo | Texto | Secundario | «Borrar» `#ff8580` | «Borrar» `#ff8f8a` |
|---|---|---|---|---|
| Oscuro, 76 % (el del 03) | 7,12 | **3,76** | **3,39** | **3,62** |
| **Oscuro, 86 %** | 9,31 | 4,91 | **4,43** | 4,74 |
| Acrílico, 70 % (el del 03, con el tinte de fábrica) | 7,17 | 4,79 | **3,26** | **3,50** |
| **Acrílico, 80 %** | 9,56 | 6,38 | **4,35** | 4,66 |
| **Claro, 78 %** (el del 03) | 13,49 | 5,11 | 4,92, con `#b3261e` | — |

- **86 en oscuro y 80 en acrílico. En claro, el 78 del 03 ya vale.**
- **«Borrar» sube a `#ff8f8a`** en oscuro y acrílico. Con el menú opaco da 6,7.
- El peor color es Lima; en claro, Violeta. Sobre un clip blanco puesto a mano, el secundario en oscuro se queda en 4,4.

Con las tintas de **hoy** es peor. El vidrio opcional de la v3.24 (82 %) deja en oscuro el secundario en 3,55 y «Borrar»
en 2,74. Esa opción lleva la tinta equivocada desde que existe. En claro pasa.

Y a la vista: en la app, con seis recetas sobre los mismos clips, al 72 % las bandas de color pasan por detrás de las
palabras y el menú parece inquieto. Al 86 % queda un tinte suave (`app/G-hoja.png`, `app/V-hoja.png`). El radio del
desenfoque importa mucho menos: con ese velo, pasar de 20 a 30 px baja la variación de color dentro del menú de 8 a 6
niveles sobre 255 (`app/D-desenfoque.png`). Vale el del 03.

```css
/* En theme/, que es donde pueden vivir los literales */
:root {
  --mat-popup: rgb(38 40 47 / .86);            /* claro: rgb(252 252 254 / .78) · acrílico: el tinte del usuario al 80 % */
  --mat-blur: blur(30px) saturate(1.7);        /* los del informe 03 */
}
.mat {
  background: var(--mat-popup);
  backdrop-filter: var(--mat-blur);
  border-radius: 14px;                         /* redondo normal, sin corner-shape: §6.4 */
  box-shadow:
    inset 0 .5px 0 var(--spec),                /* luz arriba */
    inset 0 0 0 .5px var(--hair-in),           /* canto claro, por dentro */
    0 0 0 .5px var(--hair-out),                /* canto oscuro, por fuera: lo nuevo del 27 */
    var(--e-4);
}
```

El canto va en `box-shadow` y no en `border`: un `border: .5px` se redondea a un píxel entero en un monitor normal.

### 6.3 Lo que cuesta

Página de 1920 × 1080 con **cuatro lienzos repintando enteros en cada fotograma**, como la app con todo sonando [O].
La segunda cifra es la misma prueba sin el tope de 60, para ver cuánto margen queda.

| Encima de los lienzos | GPU a 60 fps | Con tope de 240 fps | Veredicto |
|---|---|---|---|
| Nada | 0,1 a 0,3 % | 233 a 240 fps | — |
| Un menú opaco | 0,1 % | — | — |
| **Un menú con desenfoque** | **0,1 %** | 237 fps mientras se anima con escala | Gratis |
| Una barra de lado a lado con desenfoque | 0,1 % | — | Gratis |
| Velo de diálogo a pantalla completa con desenfoque | 0,1 a 0,2 % | 0,6 % | Barato |
| Seis paneles con desenfoque | 0,6 a 0,8 % | 234 fps, 2,3 % | Aceptable |
| Un panel con desenfoque y **16 botones con el suyo** | 0,9 a 1,0 % | 4,2 % (sin los de dentro, 0,6 %) | No: 7 veces más |
| 24 paneles con desenfoque | — | 158 a 182 fps | No |
| Los mismos 24, opacos | — | 236 fps | — |
| **Una lente con refracción SVG** | 0,7 a 0,8 % | 239 fps, 3,2 % | Caro para uno |
| Seis lentes SVG | 1,7 a 2,2 % | 87 fps | No |
| 24 lentes SVG | — | 22 fps | No |
| Una lente que además separa los colores | 1,2 a 1,4 % | 136 fps | No |
| Seis de esas | **27 fps** | 27 fps | No |

Otros llegan a lo mismo con equipos distintos:

- Una Intel HD 520 baja a [17 fps con una lente SVG y vuelve a 60 al quitarle el `url()`](https://github.com/LioRael/lenso-ui/pull/67).
- En un M5, [24 paneles con lente en movimiento van a 16 fps](https://github.com/lucaperullo/simple-liquid-glass/pull/16):
  el mapa se vuelve a subir en cada fotograma y cada panel es una pasada entera.
- Calcular el mapa de la lente en JavaScript bloquea [entre 96 y 390 ms](https://github.com/spacedouut/liquid-glass/pull/5).
- El caso caro es el [contenido que se mueve detrás](https://liquidglassdesign.com/blog/liquid-glass-web-performance-fallbacks). En un DAW, siempre.

**Y el sonido.** El motor va en su propio hilo, así que la GPU no lo corta directamente. Lo que se resiente es el cursor, los
medidores y el arrastre. No medí cortes de audio con vidrio encima: no lo afirmo ni lo niego.

### 6.4 Curva continua: gratis en lo opaco, cara con desenfoque

El informe 03 propone `corner-shape: superellipse(1.4)` en todo y deja el coste sin comprobar. Medido [O]:

| | Tope de 240 fps | A 60 fps |
|---|---|---|
| Seis ventanas con lienzo vivo, esquina redonda | 0,4 % | — |
| Las mismas, con superelipse | 0,4 % | — |
| 240 celdas quietas, con superelipse | 0,4 % | — |
| Un menú con desenfoque, redondo | 0,3 a 0,4 % | 0,1 % |
| Un menú con desenfoque **y superelipse** | 1,1 a 2,8 % | 0,8 % |
| Tres menús con desenfoque, redondos | 0,5 % | 0,4 % |
| Tres con desenfoque **y superelipse** | 3,7 a 3,9 % | 0,9 % |
| 24 paneles con desenfoque: redondos y con `squircle` | 182 y **95 fps** | — |

La curva continua obliga a Chromium a recortar el desenfoque con una máscara. En lo opaco no hace falta.

**La regla:** ventanas, hojas opacas, tarjetas y celdas, curva continua. Menús, popovers, burbujas y avisos, redondo normal. No se
pierde nada: con la cuenta de área del propio 03, en una esquina de 14 px la diferencia son unos 6 px² por esquina.

Si algún día se quiere en algo grande con vidrio, hay salida. La caja lleva el velo y la curva; `::before`, el desenfoque con el
radio redondo que ve el ojo (16 por cada 20 de superelipse); `::after`, el canto. Cuesta lo mismo que redondo (0,5 % los tres) y,
ampliado siete veces, no se distingue (`app/E-esquinas-zoom.png`). Tiene dos trampas: no puede desplazarse ella misma (el scroll
va en una lista interior), y **mientras se funde con `opacity` el desenfoque desaparece**, porque el padre se vuelve su propia raíz de fondo.

### 6.5 Seis reglas

1. **Un desenfoque por pieza flotante.** Nada de dentro lleva el suyo: además de costar, no desenfoca nada.
2. **Nunca refracción SVG** en la app. En la web pública, como mucho una, y con el fondo quieto.
3. **El radio del desenfoque no se anima.** Se animan `scale` y `opacity`.
4. **Ventanas opacas.** Ya es la regla, y Apple la comparte: nada de vidrio en la capa de contenido.
5. **Al 100 % de velo se quita el filtro**, no se deja en marcha tapado.
6. **Más de seis superficies a la vez, opacas.** Con las ventanas de efecto del 02 (hasta 12 abiertas), importa.

---

## 7. Letra

### 7.1 San Francisco no se puede usar

La [licencia de Apple](https://developer.apple.com/fonts/) la limita a maquetas de interfaces «para programas que
funcionen en los sistemas iOS, OS X o tvOS de Apple» y añade: «You may not embed the Apple Font in any software programs or other
products». Orbit es un programa de Windows. No hay lectura que lo permita, ni en la app ni en la web.

### 7.2 Qué se le parece

Métricas de cada letra, en proporción a su tamaño ([Capsize](https://github.com/seek-oss/capsize)). La última columna de números es el ancho
frente a San Francisco **igualando la altura de la x**, que es lo que el ojo compara [O]:

| Letra | Mayúscula | Altura de x | Ancho medio | Ancho relativo | Tamaño óptico | Licencia |
|---|---|---|---|---|---|---|
| San Francisco | 0,705 | 0,508 | 0,417 | 100 % | sí | solo Apple |
| **Inter 4.1** | 0,728 | 0,546 | 0,478 | 106,6 % | **sí, 14 a 32** | OFL |
| Archivo | 0,686 | 0,526 | 0,440 | 102 % | no | OFL |
| Manrope | 0,720 | 0,540 | 0,460 | 103,9 % | no | OFL |
| Geist | 0,710 | 0,530 | 0,467 | 107,4 % | no | OFL |
| Segoe UI (la de hoy) | 0,700 | 0,500 | 0,443 | 108,1 % | la Variable, sí | de Windows |

**Inter.** Es la que más se acerca al dibujo de San Francisco: remates horizontales, curvas cerradas y cifras muy parecidas. Y la única libre de la
lista con tamaño óptico, que es lo que hace que un texto de 11 y uno de 22 parezcan de la misma familia. Archivo mide casi lo mismo, pero tiene otro carácter.

### 7.3 Cómo ponerla

```css
@font-face {
  font-family: 'Inter Variable';
  src: url('./fuente/InterVariable.woff2') format('woff2');
  font-weight: 100 900;
  font-display: block;
  size-adjust: 97%;            /* iguala la mayúscula con la de San Francisco */
}
:root { --font-ui: 'Inter Variable', 'Segoe UI Variable Text', 'Segoe UI', system-ui, sans-serif; }
html  { font-optical-sizing: auto; }
```

- **El 97 % hace falta.** Inter se ve más grande que las demás al mismo tamaño. Con `size-adjust: 97%` en la app viva, los textos cortados pasan de
  78 a 79. A cambio, en el Navegador a 240 px la fila «Filtros · Todo · Cuadra · 142» pasa a dos líneas: ahí hay que ganar unos píxeles.
- **El archivo entero, no el recorte latino.** Son 344 KB en disco, sin red de por medio. El recorte (73 KB) no trae `← → ∞ ✓ ▲ ▼ ●`, que Orbit usa.
  Ni el entero trae `♯ ♭ ♮ ✕`: esos los sigue poniendo la letra de reserva.
- **Tracking.** Con el tamaño óptico activo, las letras grandes ya vienen más juntas. Apretarlas otra vez las pega. La curva de la propia Inter da 0 a
  12 px, −0,003 em a 13, −0,009 a 15 y −0,018 a 22, y es de antes de que existiera ese ajuste. El 03 aprieta más: −0,006, −0,014 y −0,022. Yo usaría
  la mitad de lo suyo [D].
- **Pesos: 400, 500 y 600.** Apple desaconseja los finos ([HIG](https://developer.apple.com/design/human-interface-guidelines/typography)) [A].
- **Números que cambian**, con `tabular-nums`. Ya hay 63 reglas que lo hacen.
- El resto ya está listo: la política de seguridad admite fuentes propias (`apps/desktop/src/main/index.ts:261`) y los lienzos ya
  repintan cuando carga una (`editors/canvas/canvas-env.ts:50`). Falta el archivo, su licencia y una entrada en `UI_FONTS` (`theme/appearance.ts:40`).

La web usa Mona Sans por decisión del informe 09. Está bien que sean distintas: una es un cartel y la otra, un panel de mandos.

---

## 8. Cómo lo resuelven las apps de música

**Lo más útil: el propio DAW de Apple.** Logic Pro para iPad 4.0 (2026) ya está vestido de Liquid Glass. Esto es lo que Apple decidió poner de vidrio y lo que no,
según sus [notas de versión](https://support.apple.com/en-am/101628):

- **De vidrio:** «The Mixer has translucent channel strips and new glass faders and pan knobs». Una barra de control flotante abajo. Los botones
  redondeados de la barra de cada zona. Popovers, hojas y teclados numéricos.
- **No nombra** la rejilla, las regiones ni el Piano Roll. El conjunto «emphasizes black and dark gray»
  ([MacStories](https://macstories.net/reviews/a-closer-look-at-apples-upcoming-creator-studio-update/)). En el Mac, Logic 13 se queda en los menús
  locales, las ventanas y los botones de la barra ([CDM](https://cdm.link/logic-pro-13-touch-and-intelligence/)).

| Problema | Quién lo resuelve bien | Cómo | Qué se lleva Orbit |
|---|---|---|---|
| **Ver un efecto grande** sin perder la cadena | [Logic iPad](https://support.apple.com/guide/logicpro-ipad/lpip10a08756/ipados) | Vista de detalle a todo el ancho. **Al pie, la cadena entera en fichas pequeñas**: tocar cambia de efecto, apagar, sustituir, añadir | IOS-12 |
| **Ajustar sin abrir** | Logic: fichas con los parámetros clave. [AUM](https://kymatica.com/aum/help): una perilla del parámetro principal junto a cada efecto | Lo que más se toca, a la vista | IOS-13 |
| **Tamaño de la ventana de plugin** | AUM: varios tamaños, y doble toque en el título alterna entre los dos últimos. Logic: un tirador; tocarlo la lleva al máximo y otro toque la devuelve | Un gesto para ir y volver, sin apuntar a un borde | IOS-12 |
| **Mover y copiar efectos** | AUM: se marca uno y, en otro hueco, el menú ofrece copiar aquí, mover aquí o intercambiar | Se hace sin arrastrar | PLG-18 |
| **Menús** | Logic, AUM y Drambo: mantener pulsada la ficha, el hueco o el clip abre el menú de esa cosa | Todo lo que se toca tiene el suyo | Clic derecho, que ya está. Nada tras una espera |
| **Elegir varios** | [Logic](https://support.apple.com/guide/logicpro-ipad/lpipad359f54/ipados): en modo Seleccionar, tocar suma o quita, y salen dos menús: qué elegir (todo, lo del ciclo) y qué hacerle, que repite el contextual | Lo elegido trae sus acciones | DIS-34, la barra de selección |
| **Barras flotantes** | Logic 4.0: la barra de control, abajo y flotando | Libera alto en una pantalla pequeña | No: §9 |
| **Demasiadas ventanas** | [FL](https://www.image-line.com/fl-studio-learning/fl-studio-online-manual/html/basics_shortcuts.htm): F12 las cierra todas; Alt+F12, solo los plugins. AUM: doble toque en el fondo las esconde; otro, vuelven. Logic: igual, en la barra de vistas | Una tecla para despejar y la misma para volver | IOS-15 |
| **El número exacto** | FL: clic derecho, «Type in value». [Koala](https://manual.koalasampler.com/mobile/4-sample/): mientras ajustas, tocas la cifra y la escribes. Logic: arrastrar la cifra, o tocarla y sale un teclado | La cifra también es un control | IOS-03 |
| **Afinar fino** | [FL](https://www.image-line.com/fl-studio-learning/fl-studio-online-manual/html/basics_interface.htm): Ctrl mientras arrastras | Se entra y se sale sin saltos | IOS-01 |
| **Volver al valor de fábrica** | FL: Alt y clic, o botón central. Koala, Cubasis: doble toque | Un gesto, siempre el mismo | IOS-01 |
| **Herramientas** | [Logic](https://support.apple.com/guide/logicpro-ipad/lpipad359f54/ipados): mantener pulsado el botón la activa; al soltar, vuelve la de antes | Herramienta prestada | IOS-14 |
| **Quitar una automatización** | [Drambo](https://www.beepstreet.com/drambo-docs/user-interface-overview.html): Deshacer y girar la perilla la borra | Desde la propia perilla | IOS-19 |
| **Volumen de la pista elegida** | Logic: botón Fader, desde cualquier vista | Siempre a mano | Idea, sin ítem: ya se llega al Mixer con F9 |
| **Densidad** | [Cubasis](https://www.steinberg.help/r/cubasis/3.8/en/cubasis/topics/mixer_x.html): la altura del mixer se arrastra. Logic: tamaño de control en los plugins | El usuario decide cuánto aire | DIS-03 y escala 80 a 150 % que ya existe |
| **Movimiento** | [FL Mobile 5](https://www.image-line.com/news/whats-new-fl-mobile-5) (octubre de 2026): más limpio, con escala en vivo y **modo de pocas animaciones** | Apagarlo tiene que ser fácil | Ya existe (`data-motion`) |

Dos coincidencias entre casi todas: **un solo gesto devuelve el valor de fábrica** y **la cifra se puede tocar para escribirla**.

---

## 9. Copiar, adaptar, no copiar

### Copiar tal cual

- La respuesta al pulsar en el mismo fotograma. Apple: «incluye siempre un estado pulsado; sin él, el botón parece que no responde»
  ([HIG Buttons](https://developer.apple.com/design/human-interface-guidelines/buttons)).
- El origen de menús y popovers. Las esquinas concéntricas. El muelle sin rebote.
- Una acción principal por ventana, al final. Borrar nunca es la principal.
- La lista agrupada, la celda, el separador que empieza en el texto.
- El valor neutro de un deslizador como origen del relleno (`neutralValue`, 310, 16:20 a 16:47). Es justo el pan, la afinación o la ganancia de un EQ.
- Las tres preferencias de accesibilidad: menos transparencia, más contraste, menos movimiento ([sesión 219](https://developer.apple.com/videos/play/wwdc2025/219/)).

### Adaptar

| De iOS | En un DAW con ratón |
|---|---|
| Altos de 44 y 52 | 28 y 40 (§4.1) |
| Vidrio al 73 % | 86 % (§6.2) |
| Cápsula en todos los botones | Solo en la acción que destaca y en los controles grandes |
| Pulsación larga para el menú | Clic derecho. Nada escondido tras una espera |
| Interruptor de 64 × 28 | 44 × 20 |
| Pomo que se vuelve vidrio al agarrarlo | Igual, sin desenfoque de fondo: hay decenas de faders a la vez |
| Hojas para todo | Panel para lo que se ajusta escuchando; hoja para lo que se decide |
| Iconos en los menús | En los contextuales y en los de elegir sonido o efecto. En la barra de menús, no |

### No copiar

1. **Atajos fuera de los menús contextuales.** Apple los quita. Aquí se aprenden mirando el menú: se quedan.
2. **La variante muy clara del vidrio.** Apple la reserva para fotos y vídeo, y pide oscurecer un 35 % por debajo si el fondo es claro.
3. **Controles que se esconden, se encogen o se funden** al desplazar. Es la crítica más repetida: «inquieta, exigente, menos predecible,
   menos legible» ([NN/g](https://www.nngroup.com/articles/liquid-glass/)). En una sesión de seis horas la mano va sola a donde estaba el botón.
4. **Movimiento de adorno.** «Motion for motion's sake is not usability», misma fuente.
5. **Texto sobre vidrio sin medir.** Otro estudio encontró [1,5:1 en algunos sitios](https://infinum.com/blog/apples-ios-26-liquid-glass-sleek-shiny-and-questionably-accessible/)
   de la beta del 26, sin explicar el método.
6. **Barra de transporte flotante.** En el iPad libera pantalla. En un monitor tapa compases.
7. **Vidrio sobre vidrio.** Lo prohíbe la propia Apple, y además no se ve (§6.3).
8. **Letra fina, títulos enormes y degradados que tapan la primera fila** de una lista.
9. **El rebote al final del desplazamiento.** Confunde dónde está el compás 1. Lo dice también el 03.

---

## 10. Medido en Orbit

### 10.1 Mayús a mitad de arrastre

La perilla recalcula **todo** el recorrido con el divisor nuevo (`widgets/Knob.tsx:114-116`): 200 px sin Mayús, 1200 con ella.

| Gesto, en la app viva | Pan |
|---|---|
| Arrastrar 60 px hacia arriba | 0,600 |
| Pulsar Mayús y mover 1 px más | **0,102** |
| Soltar Mayús y mover 1 px más | **0,620** |

Es justo el momento en que se usa: llegas cerca, pulsas Mayús para afinar y el valor se va. El número (BPM y demás) lleva la misma cuenta
(`widgets/NumberScrubber.tsx:153-154`), leída y no ejecutada. Y ahí Mayús significa dos cosas: **divide por 10** al arrastrar (`:153`) y **multiplica por 10**
con la rueda y las flechas (`:138`, `slider-keys.ts`). El fader no tiene modo fino al arrastrar.

### 10.2 El fader salta, y el test dice que no

`.fader-thumb` lleva `pointer-events: none` (`widgets/widgets.css:74`). El código pregunta si el clic cayó en el pulgar (`widgets/Fader.tsx:125`).
Con esa regla el clic siempre cae en el carril, y el volumen salta a donde está el puntero.

| Pulsar sin mover, pista «Bombo» en 0,00 dB | Queda en |
|---|---|
| A 2 px del borde de arriba del pulgar | +1,11 dB |
| A 8 px (el centro) | +0,22 dB |
| A 14 px | −0,70 dB |

Es el hallazgo 03-H20 de la auditoría del 17-dic. Se dio por hecho en el commit `47fec3b`, y `test/widget-sliders.test.ts:94` lo vigila… leyendo el
texto del `.tsx`. El texto está bien. La línea que lo anula vive en el CSS y es de agosto. **Este test pasa con el fallo delante.** El informe 02 lo encontró por su
lado (PLG-05).

### 10.3 Lo demás

| Qué | Medida |
|---|---|
| Valor mientras se arrastra | No sale en pantalla. Solo en el `title` (`Knob.tsx:197`), que no aparece con el botón pulsado |
| Perillas que pintan su cifra | 2 de los sitios que usan `Knob`: Prisma y Autotune |
| Pan al centro | Todas las tiras enseñan **medio arco azul**: el arco sale siempre de −135° (`Knob.tsx:224`). Parece un 50 % |
| Estados al pasar y al pulsar | 307 `:hover` y **17 `:active`** en todo el CSS |
| Radios | 383 de 534 `border-radius` llevan píxeles fijos. El ajuste «Radio de esquinas» no los mueve |
| Tiempos de `native.css` | 168 duraciones escritas a mano: 114 de 120 ms, 23 de 110, 18 de 100, 10 de 90 |
| Menú de la barra y contextual | El primero se funde en 120 ms (`native.css:47-57`). El contextual, nada (`:127`). Los dos se van de golpe |
| Preferencias de Windows | Cero `prefers-reduced-transparency`, `prefers-contrast` y `forced-colors` en la interfaz y el escritorio |
| Texto blanco sobre el acento | 2,54:1 de fábrica; de 1,54 a 3,79 en los ocho acentos. 23 reglas lo usan |
| «Borrar» en un menú, oscuro | 4,30:1 (`--danger-ink` es `--danger`, `tokens.css:184`) |

**Animar un menú con `scale` es seguro.** El comentario que lo prohíbe (`theme/native.css:18`, `tokens.css:364`) dice que los menús se miden con
`getBoundingClientRect`. Ya no: se miden con `offsetWidth` (`widgets/MenuPortal.tsx:82`, `shell/menu-list.tsx:60`), que no ve las transformaciones. Comprobado en vivo: con
`scale(.94)` el rectángulo medía 263 y el `offset` seguía en 280. **Una excepción:** el submenú lee el rectángulo de su fila (`menu-list.tsx:80`). Con la escala del 03
(0,9) y un menú de 280, abrirlo en el primer fotograma lo dejaría hasta 28 px corrido; a los 100 ms, 6. Está calculado, no visto.

**Lo que Chromium 150 ya trae**, comprobado con `CSS.supports` y sin usar en el repo: `linear()`, `@starting-style`, `popover` y `popover="hint"`, anclas CSS,
`base-select`, consultas de `scroll-state`, `corner-shape`, `contrast-color()`, colores relativos, `text-box` y transiciones de vista por elemento.

---

## 11. Qué confirma y qué corrige de los informes 02 y 03

Leídos el 23-dic, en su última versión.

| Dónde | Dice | Aquí | Qué hacer |
|---|---|---|---|
| DIS-01 | Blanco sobre acento, 2,54:1 | Confirmado por otra vía | Seguir su fórmula. Apple tampoco llega: blanco sobre su azul da 3,5:1 |
| DIS-02 | Inter. No comprobó la licencia de San Francisco | Comprobada: no se puede (§7.1) | Añadir `size-adjust: 97%` y aflojar el tracking (§7.3) |
| DIS §3.4 | Velo al 76 en oscuro y al 70 en acrílico | Secundario a 3,76 y «Borrar» a 3,26 sobre clips | **Corregir:** 86 y 80, y `--danger-ink` a `#ff8f8a`. El 78 en claro está bien |
| DIS-15, §12 y Apéndice B | Curva continua en todo, también en `.o-mat`. Coste sin comprobar | Medido: cuesta justo donde hay desenfoque (§6.4) | **Acotar:** quitarla de `.o-mat` y del selector. En ventanas y celdas, adelante |
| DIS §12 | Coste del desenfoque sin comprobar | Medido con cuatro lienzos detrás (§6.3) | Vale su plan: un desenfoque por pieza |
| DIS §3.8 | Cuatro muelles, y transiciones con `@starting-style` | Son de la familia de Apple, y se interrumpen bien | Tal cual |
| DIS §4 | Cada fila de menú: icono, nombre, atajo | Apple ha apagado los iconos en la barra de menús | **Corregir:** por grupo entero, y en la barra, ninguno (IOS-11) |
| DIS §4 | Botón en cápsula a 24, 28 y 32 | En escritorio, Apple la reserva para lo grande | **Decidir a propósito** (IOS-17) |
| DIS §4 y PLG §6.2 | Interruptor de 40 × 22 y de 36 × 22 | Dos medidas para una pieza. El de iOS es más largo y más bajo | Una sola: 44 × 20, con pomo de 26 × 16 |
| DIS §6.8 y PLG §6.2 | Perilla de 44 y de 40 en la ventana de efecto | Dos medidas para una pieza | Una sola: 44 |
| DIS-24 | Encendido en verde | HIG: el verde de fábrica «suele funcionar bien» | Adelante |
| DIS, Apéndice A | Preferencias de transparencia y de contraste | Bien. Falta `forced-colors` | IOS-10 |
| PLG-05 | El fader salta | Mismo fallo, y por qué nadie lo vio (§10.2) | Que el test mida, no lea |
| PLG-11 | Ventana de efecto común, hasta 12 abiertas | Logic y AUM aportan dos piezas. Doce desenfoques a la vez, no | IOS-12, y ventanas opacas |

---

## 12. Propuestas

Valor 5 = se nota en cada sesión. Esfuerzo S, M o L. Las rutas de CSS y TSX cuelgan de `packages/ui/src/`.
Ninguna toca el sonido: los golden no se mueven. Colores por tokens; literales solo en `theme/`.

### IOS-01 · Mayús a mitad de arrastre hace saltar la perilla
**fallo · valor 5 · S · no existe**
- **Hoy:** §10.1. De 0,600 a 0,102 con un píxel.
- **Construir:**
  - Sumar por evento: `acumulado += (yAnterior − y) ÷ recorrido`. Cambiar de fino a normal cambia la velocidad, nunca el valor.
  - Un módulo puro, `widgets/drag-value.ts`, para perilla, fader y número. Hoy la cuenta está tres veces.
  - **Ctrl o Mayús, fino.** Ctrl es el gesto de FL. **Alt y clic, o botón central, valor de fábrica**, también de FL. El doble clic se queda. No hay ningún `ctrlKey` ni `altKey` en `widgets/`: están libres.
  - En el número, Mayús significa fino en los tres gestos: arrastrar, rueda y flechas. El salto de ×10 pasa a RePág y AvPág, que ya lo hacen.
- **Archivos:** `widgets/{Knob,Fader,NumberScrubber}.tsx`, `widgets/drag-value.ts` (nuevo), `widgets/slider-keys.ts`, `test/widget-sliders.test.ts`.
- **Hecho cuando:** 60 px, Mayús y 1 px dan 0,600 → 0,602 (±0,001). El test ejecuta la función, no lee el texto.

### IOS-02 · El fader se agarra de verdad, y el test lo comprueba
**fallo · valor 5 · S · parcial: el código está, el CSS lo anula · es PLG-05**
- **Hoy:** §10.2.
- **Construir:** decidir por geometría, no por a quién le llegó el clic: `thumbHit(y, pos, alto, altoPulgar)` con 4 px de margen. Así el pulgar puede seguir sin eventos y ningún
  CSS vuelve a romperlo. Añadir el modo fino de IOS-01.
- **De paso:** buscar otros tests que lean un `.tsx` para afirmar algo que depende del CSS. Este llevaba seis días en verde con el fallo delante.
- **Archivos:** `widgets/Fader.tsx`, `widgets/drag-value.ts`, `test/widget-sliders.test.ts`.
- **Hecho cuando:** pulsar y soltar en cualquier punto del pulgar deja el volumen en 0,00 dB.

### IOS-03 · Burbuja de valor, y escribir el número en cualquier control
**mejora · valor 5 · M · parcial: Prisma, Autotune y el número · con PLG-21 y DIS-11**
- **Hoy:** arrastras un umbral, un paneo o un envío sin ver la cifra. Sale en el `title`, que no aparece con el botón pulsado.
- **Construir:**
  - **Una sola burbuja** para toda la app, en un portal. Sale al empezar a arrastrar, y a los 350 ms de tener el ratón encima. Se va 600 ms después de soltar.
  - 22 px de alto, 9 de margen, cápsula, 12/600 con cifras tabulares, a 6 px por encima (o por debajo si no cabe). Material de menú, sin escala.
  - **Escribir:** clic en la cifra, Intro, o empezar a teclear con la perilla enfocada. Acepta «2k», «-18», «1/8» y «35%», como pide PLG-21.
  - **En el menú del clic derecho**, arriba: «Escribir valor…», «Valor de fábrica», «Copiar valor» y «Pegar valor». Hoy solo hay automatización, LFO y MIDI (`widgets/ParamMenu.tsx:64-103`).
- **Archivos:** `widgets/ValueBubble.tsx` y `widgets/value-parse.ts` (nuevos), `widgets/{Knob,Fader,ParamMenu}.tsx`, `App.tsx`.
- **Hecho cuando:** los 34 usos de `Knob` y todos los faders enseñan su cifra al arrastrar, y se les puede escribir.

### IOS-04 · El arco nace en el valor neutro
**mejora · valor 4 · S · no existe · parte de DIS-11**
- **Hoy:** con todo el pan al centro, el Mixer es una fila de medios arcos azules (`app/arrastrando-perilla.png`).
- **Construir:** propiedad `neutral`. Si el mínimo es negativo y el máximo positivo, por defecto 0. El arco va del neutro al valor; en el neutro, un punto. Es el `neutralValue` de Apple. Vale también para el relleno
  de los deslizadores: ganancia de EQ, afinación, transporte, ganancia de clip.
- **Archivos:** `widgets/Knob.tsx:224`, `widgets/knob-arc.ts` (nuevo, puro), `theme/native.css`.
- **Hecho cuando:** un proyecto nuevo no enseña ni un arco en las perillas de pan.

### IOS-05 · Vidrio de los menús al 86 %, encendido de fábrica
**diseño · valor 4 · S · parcial: existe al 82 %, apagado y con la tinta de siempre · corrige DIS §3.4**
- **Hoy:** opaco y del mismo color que la app. La opción «Menús translúcidos» viene apagada (`theme/appearance.ts:97`) y en oscuro deja el secundario en 3,55:1 y «Borrar» en 2,74.
- **Construir:** la receta de §6.2, con las tintas del 03: 86 % en oscuro, 80 en acrílico, 78 en claro. Menús, contextuales, popovers, paleta, burbuja y avisos. Las ventanas siguen opacas. `--danger-ink`, `#ff8f8a` en oscuro y acrílico.
- **Archivos:** `theme/tokens.css:151,184,484-489`, `theme/appearance.ts`, `test/appearance.test.ts`, `test/acrylic-windows-opaque.test.ts`, `docs/THEMING.md`.
- **Hecho cuando:** un test da 4,5:1 o más en texto, secundario y «Borrar» sobre los 14 colores de `theme/track-palette.ts`, en los tres temas.

### IOS-06 · Curva continua en lo opaco; redondo en lo que desenfoca
**tecnología · valor 3 · S · no existe · acota DIS-15**
- **Construir:** `corner-shape` en ventanas, hojas opacas, tarjetas y celdas. Nada de `corner-shape` en una regla que lleve `backdrop-filter`: hoy las juntan `.o-mat` y el selector del Apéndice B del 03. Un aviso en `lint:css` que lo detecte: es fácil de olvidar y no se ve, solo se paga.
- **Archivos:** `theme/v4.css`, `kit/kit.css` (los del 03), `tools/eslint/` (la parte de `lint:css`).
- **Hecho cuando:** la prueba de §6.4 da lo mismo con y sin curva.

### IOS-07 · Menús que nacen de donde tocas y se pueden interrumpir
**diseño · valor 5 · M · parcial: el de la barra se funde; los demás, nada · con DIS-07**
- **Construir:**
  - Todo lo de DIS-07: abrir al bajar el botón, arrastrar y soltar, y submenús con tolerancia. Aquí va lo que le falta.
  - Origen: la esquina que toca su botón; en los contextuales, el puntero; en los submenús, el borde de la fila.
  - Entrada y salida con el muelle del 03. Al salir, `pointer-events: none` desde el primer fotograma.
  - Un solo camino para los tres: `MenuPortal`, `MenuDropdown` y `SubmenuPortal`.
  - El submenú se coloca con `offset*` o tras `finish()` de la animación del padre (§10.3).
  - Fila de acciones rápidas en los menús largos: la regla es de Apple (§4.4) y el 03 ya la propone.
- **Actualizar lo escrito:** `docs/THEMING.md:130`, `theme/tokens.css:364`, `theme/native.css:18`. La razón que dan ya no es cierta.
- **Archivos:** `widgets/MenuPortal.tsx`, `shell/menu-list.tsx`, `theme/native.css:47-57,127`, `shell/shell.css`.
- **Hecho cuando:** abrir y cerrar deprisa diez veces no parpadea. Con el movimiento apagado, 0 ms.

### IOS-08 · Inter entera, autoalojada y al 97 %
**tecnología · valor 5 · S · no existe · con DIS-02**
- **Construir:** §7.3. `InterVariable.woff2` de la versión 4.1, su licencia OFL al lado y en la lista de terceros. De fábrica en «Suave»; «Clásico» sigue con Segoe. Segoe queda como opción en Ajustes.
- **Trampas:** `--font-ui` se escribe en línea en `<html>`, así que una regla de CSS no lo cambia: se hace en `theme/appearance.ts`. Las ventanas desacopladas tienen que cargarla también. Y la fila de filtros del Navegador se parte a 240 px.
- **Archivos:** `theme/fuente/` (nueva), `theme/tokens.css`, `theme/appearance.ts:40`, `shell/DetachedWindow.tsx`, `browser/browser.css`.
- **Hecho cuando:** no hay más de 80 textos cortados con las ventanas de hoy (hoy, 78) y ningún canvas pinta con la letra vieja al arrancar.

### IOS-09 · Todo lo que se pulsa responde en el acto
**diseño · valor 4 · S · parcial: 17 reglas · con DIS-16**
- **Construir:** al bajar, relleno a `--fill-pressed` con `transition-duration: 0ms`. Al soltar, 177 ms. Escala 0,97 solo en botones sueltos: ni filas, ni pestañas, ni pasos, ni celdas. Lo que ya está encendido se oscurece un paso.
- **Archivos:** `theme/native.css`, o `kit/kit.css` si se hace con las piezas del 03.
- **Hecho cuando:** cada control con `:hover` tiene su `:active`. Lo cuenta un guion.

### IOS-10 · Un deslizador de vidrio, y las tres preferencias de Windows
**mejora · valor 3 · S · parcial: hay un interruptor, y ninguna de las tres preferencias**
- **De dónde sale:** es lo que Apple tuvo que añadir en el 27.
- **Construir:** «Menús translúcidos» pasa de interruptor a deslizador **Claro ↔ Sólido**, de 72 a 100 %. De fábrica, el valor de cada tema (§6.2). Al 100 % se quita el filtro de verdad.
  - `prefers-reduced-transparency`: 100 %. En Windows es «Efectos de transparencia» ([MDN](https://developer.mozilla.org/en-US/docs/Web/CSS/@media/prefers-reduced-transparency)). `prefers-contrast: more`: canto y secundario más fuertes. Las dos están ya en los tokens del 03.
  - `forced-colors`: borde de 1 px del sistema, porque las sombras desaparecen. Esta falta en el 03.
  - Quien tenga guardado «apagado» puede no haberlo elegido: tocar cualquier ajuste de Apariencia guarda los seis a la vez. Va en la migración de una vez que pide DIS-02.
- **Archivos:** `theme/appearance.ts:88,126`, `settings/SettingsPanel.tsx`, `theme/tokens.css`, `apps/desktop` (la clave `uiGlassMenus`).
- **Hecho cuando:** al apagar «Efectos de transparencia» en Windows, los menús salen opacos sin reiniciar.

### IOS-11 · Iconos de menú por grupos enteros, y contextuales sin filas muertas
**mejora · valor 3 · S · parcial · corrige DIS-07**
- **Hoy:** en «Archivo», Guardar lleva icono y Guardar como no (`shell/menu-model.ts:455-457`). En «Crear», Nuevo patrón sí; clonar, renombrar y borrar, no (`:523-538`).
- **Construir:** barra de menús sin iconos. Contextuales, efectos y sonidos, con icono en todo el grupo o en nada. Columnas fijas de marca (14) e icono (16) solo si alguna fila las usa. En los contextuales, lo que no se puede hacer no sale. Los atajos se quedan. Un test recorre los
  menús y falla si un grupo mezcla.
- **Archivos:** `shell/menu-model.ts`, `shell/menu-list.tsx`, `editors/playlist/clip-actions.ts`, `test/menu-model.test.ts`.
- **Hecho cuando:** ningún grupo mezcla filas con y sin icono.

### IOS-12 · La ventana de efecto: la cadena al pie y dos tamaños
**función · valor 4 · M · no existe · completa PLG-11**
- **De dónde sale:** Logic para iPad y AUM (§8).
- **Construir**, dentro de la ventana de PLG-11 (cabecera de 44, gráfica y pie de perillas de 84):
  - **Tira de la cadena**, de 36 px, debajo de las perillas y solo si hay más de un efecto: una ficha por efecto de la pista, con su LED y su nombre. Clic: esta misma ventana pasa a ese efecto. Clic en el LED: apagar. Arrastrar: reordenar. «+»: añadir ahí. Se monta una cadena de voz entera sin volver al Mixer.
  - **Tamaño compacto:** sin gráfica, 44 de cabecera y 84 de perillas. Doble clic en el título alterna con el completo. Se recuerda por tipo de efecto.
  - Ventana **opaca**. Solo sus menús llevan vidrio.
- **Depende de:** PLG-11 y, para reordenar, PLG-18.
- **Archivos:** los de PLG-11, más `ChainStrip.tsx` y `chain-strip.ts` (nuevos) junto a la ventana de efecto.
- **Hecho cuando:** compresor, EQ y reverb de una voz se ajustan con una sola ventana abierta.

### IOS-13 · La perilla principal en cada fila de la cadena
**mejora · valor 3 · S · parcial: la fila ya tiene la mezcla · con PLG-23 y DIS-04**
- **Construir:** cada tipo de efecto declara **un** parámetro principal. Compresor, umbral. Limitador, techo. Reverb y delay, mezcla. Filtro, corte. Drive, cantidad. Autotune, velocidad. La fila enseña esa perilla de 22 px, con su burbuja y su menú. El 03 pone ahí un dato vivo (la reducción, las bandas): en 304 px de columna caben los dos.
- **Archivos:** `packages/core/src/model/params.ts` (campo `main`), `editors/mixer/Mixer.tsx`, `test/`.
- **Hecho cuando:** cada uno de los 17 efectos de hoy, y los doce del informe 07, tiene su principal declarado y un test lo exige.

### IOS-14 · Herramienta mientras mantienes la tecla
**función · valor 3 · S · no existe**
- **Hoy:** en el Piano Roll, P, B y C cambian de herramienta y se quedan (`editors/pianoroll/PianoRoll.tsx:1822-1829`). No hay ningún `keyup` en el editor. Para un corte suelto son dos teclas.
- **Construir:** si la tecla se mantiene más de 250 ms, o se usa el ratón con ella pulsada, al soltar vuelve la herramienta de antes. Una pulsación corta hace lo de hoy. Si la ventana pierde el foco, también vuelve.
- **Archivos:** `editors/pianoroll/PianoRoll.tsx`, `editors/pianoroll/tools.ts`, `test/`.
- **Hecho cuando:** mantener C, cortar y soltar deja «Dibujar» puesto.

### IOS-15 · Quitar de en medio todas las ventanas y volver
**función · valor 3 · S · parcial: «Modo enfoque» solo esconde el Navegador y Claude**
- **Por qué ahora:** con las ventanas de efecto de PLG-11 puede haber doce flotando.
- **Construir:** dos teclas que ya se saben de FL. **F12**, despejar todo. **Alt+F12**, solo las ventanas de efecto. Mejor que en FL: no las cierra, y la misma tecla las devuelve al mismo sitio. También en el menú Ver y en la paleta.
- **Están libres:** la app usa F1, de F5 a F10 y F11 (pantalla completa). F12 solo abre las herramientas en desarrollo (`apps/desktop/src/main/app-menu.ts:82`).
- **Archivos:** `hooks/useShortcuts.ts`, `shell/window-catalog.ts`, `shell/menu-model.ts`, `palette/default-commands.ts`, `state/ui.ts`.
- **Hecho cuando:** ida y vuelta deja cada ventana en el mismo píxel y en el mismo orden.

### IOS-16 · Borde duro al desplazar
**diseño · valor 3 · S · no existe**
- **Construir:** las cabeceras pegadas arriba (Navegador, Mixer, Ajustes, menús largos) no llevan línea mientras no hay nada debajo. Al desplazar: fondo al 92 %, desenfoque de 6 px y línea fina. Con `container-type: scroll-state`, sin JavaScript. Funciona en este Electron (`muestra.html`).
- **No en los lienzos:** la Playlist y el Piano Roll ya pintan su regla.
- **Archivos:** `theme/native.css` o `kit/kit.css`, `browser/browser.css`, `settings/`.
- **Hecho cuando:** arriba del todo no hay línea; con un píxel de desplazamiento, sí.

### IOS-17 · Rectángulo en lo denso, cápsula en lo que destaca
**diseño · valor 3 · S · parcial · matiza DIS §4**
- **Construir:** controles de 24 y 28, radio de 7 a 9. Cápsula: la acción principal, el transporte, los interruptores y las burbujas. Interruptor de 44 × 20 con pomo de 26 × 16, que se estira a 30 al pulsar. Pomo de deslizador, 24 × 16.
- **Por qué importa:** si las quince piezas de una barra son cápsulas, no destaca ninguna. Esa es la razón de Apple.
- **Hoy**, un sí o no se pinta de cinco maneras: `.set-toggle` (42 × 25), `.at-switch` (28 × 16), `.mon-switch`, `.prisma-toggle` y `.chan-toggle`. El 03 lo junta en DIS-10.
- **Si se prefiere todo cápsula**, que sea una decisión y no un descuido. Va en la lista del crítico.
- **Archivos:** `theme/native.css:1030-1061`, `editors/autotune/autotune.css:532-590`, `monitor/monitor.css:136`, `editors/prisma/prisma.css:254`, `editors/channel/channel.css:276`, o `kit/kit.css`.
- **Hecho cuando:** un sí o no se pinta siempre igual.

### IOS-18 · El pomo se vuelve cristal mientras lo agarras
**diseño · valor 3 · S · no existe**
- **De dónde sale:** los faders y perillas de vidrio de Logic 4.0. Las HIG lo permiten: es la única excepción al «nada de vidrio en el contenido».
- **Construir:** al agarrar, el pulgar crece 1,12 × 1,16, baja al 46 % de opaco, gana brillo arriba y sombra, y deja ver la marca que tiene debajo. Al soltar, vuelve en 177 ms. **Sin `backdrop-filter`:** el Mixer tiene decenas. Es el detalle que se enseña, y además sirve: se ve la escala bajo el dedo.
- **Archivos:** `theme/native.css:2112-2135`, `widgets/widgets.css`.
- **Hecho cuando:** 25 faders en pantalla cuestan lo mismo que hoy.

### IOS-19 · Quitar la automatización desde la propia perilla
**función · valor 3 · S · no existe · va con PLG-22**
- **Hoy:** el menú de la perilla crea el clip de automatización, pero para quitarlo hay que buscarlo en la Playlist (`widgets/ParamMenu.tsx:64`). Con LFO sí hay «Quitar».
- **Construir:** si el parámetro está automatizado, dos filas: «Ir a la automatización» y «Quitar la automatización». Un paso de deshacer, por el bus de comandos. El valor se queda en el que tenía en ese momento.
- **Archivos:** `widgets/ParamMenu.tsx`, `editors/automation/` (para abrir el clip), `test/`.
- **Hecho cuando:** quitar y Ctrl+Z devuelve el clip con sus puntos.

### IOS-20 · Con el dedo, más zona y el mismo tamaño
**mejora · valor 2 · S · no existe**
- **Construir:** con `@media (any-pointer: coarse)`, la zona de clic de los controles crece 8 px por lado con un `::after`. El dibujo no cambia. No hay ninguna regla así en el repo.
- **Archivos:** `theme/native.css` o `kit/kit.css`.
- **Hecho cuando:** en una pantalla táctil, un LED de 9 px se acierta a la primera.

### Orden

1. **IOS-01, 02 y 04.** Pequeños, se notan al primer minuto y no dependen de nada.
2. **IOS-05, 06, 08 y 09**, dentro del paso de tokens del 03 (DIS-01, 02, 15 y 16). Son correcciones a esos valores: si se hacen después, se hacen dos veces.
3. **IOS-07 y 11**, con DIS-07. Una sola persona o agente: tocan los mismos tres archivos.
4. **IOS-03**, con PLG-21 y DIS-11.
5. **IOS-12, 13, 15 y 19**, con la ventana de efecto (PLG-11, 18 y 22).
6. **IOS-10, 14, 16, 17, 18 y 20**, en cualquier hueco.

---

## 13. No comprobado

- **El vidrio en una gráfica integrada.** Chromium ignoró la orden de usar otra. Un portátil sin tarjeta es el caso que de verdad importa. Hay que medirlo antes de encenderlo de fábrica en todos.
- **El vidrio con la app entera sonando.** Lo medí en una página aparte, con cuatro lienzos. Tampoco medí si el audio se corta.
- **La cifra exacta de GPU.** Dos muestras por variante y la máquina muy cargada. El orden entre variantes se repitió; los decimales, no siempre.
- **Con qué escala y qué muelle abre iOS un menú.** No hay dato público.
- **El alto de fila de un menú de macOS 27 y los de sus botones.** No los encontré. Un hilo de los foros de Apple que podía tenerlos no se dejó leer.
- **El radio de ventana del Mac 27.** Un foro dice 20; una app medida sale a 26. Están las dos.
- **El salto con Mayús en el número (BPM).** Es el mismo código, leído. No lo ejecuté.
- **Las métricas de San Francisco** son del corte por defecto, no del de texto pequeño.
- **El tracking a la mitad** es un consejo a ojo.
- **El tema acrílico con un escritorio detrás.** Su velo está calculado, no visto.
- **Densidades del 125 y 150 %.** Las líneas de medio píxel se vieron a densidad 1 y 2.
- **Logic Pro para iPad y las demás apps** se leyeron en sus manuales. No las tuve delante.
- La cifra de 1,5:1 de Infinum es de una beta y no explica cómo la midió.
- En la instancia de prueba, la Playlist salió en blanco en varias capturas hasta leer el lienzo. Los píxeles estaban. No lo comprobé en una ventana real.

---

## 14. Fuentes

**Apple, normas y documentación**
- HIG: [Materials](https://developer.apple.com/design/human-interface-guidelines/materials) · [Menus](https://developer.apple.com/design/human-interface-guidelines/menus) · [Context menus](https://developer.apple.com/design/human-interface-guidelines/context-menus) · [Popovers](https://developer.apple.com/design/human-interface-guidelines/popovers) · [Sheets](https://developer.apple.com/design/human-interface-guidelines/sheets) · [Alerts](https://developer.apple.com/design/human-interface-guidelines/alerts) · [Buttons](https://developer.apple.com/design/human-interface-guidelines/buttons) · [Toggles](https://developer.apple.com/design/human-interface-guidelines/toggles) · [Segmented controls](https://developer.apple.com/design/human-interface-guidelines/segmented-controls) · [Lists and tables](https://developer.apple.com/design/human-interface-guidelines/lists-and-tables) · [Typography](https://developer.apple.com/design/human-interface-guidelines/typography) · [Color](https://developer.apple.com/design/human-interface-guidelines/color) · [Dark Mode](https://developer.apple.com/design/human-interface-guidelines/dark-mode) · [Motion](https://developer.apple.com/design/human-interface-guidelines/motion) · [Accessibility](https://developer.apple.com/design/human-interface-guidelines/accessibility) · [Pointing devices](https://developer.apple.com/design/human-interface-guidelines/pointing-devices) · [Designing for macOS](https://developer.apple.com/design/human-interface-guidelines/designing-for-macos)
- [Adopting Liquid Glass](https://developer.apple.com/documentation/technologyoverviews/adopting-liquid-glass) · [`ConcentricRectangle`](https://developer.apple.com/documentation/swiftui/concentricrectangle) · [`Spring`](https://developer.apple.com/documentation/swiftui/spring) · [`ContentUnavailableView`](https://developer.apple.com/documentation/swiftui/contentunavailableview)
- [Licencia de San Francisco](https://developer.apple.com/fonts/) · [Kits de iOS 27](https://developer.apple.com/news/?id=e2lxw9l1) · [Kit en Figma](https://www.figma.com/community/file/1651309003795292092/ios-and-ipados-27)

**Apple, sesiones**
- 2026: [Keynote](https://developer.apple.com/videos/play/wwdc2026/101/) · [State of the Union](https://developer.apple.com/videos/play/wwdc2026/102/) · [SwiftUI](https://developer.apple.com/videos/play/wwdc2026/269/) · [UIKit](https://developer.apple.com/videos/play/wwdc2026/278/) · [AppKit](https://developer.apple.com/videos/play/wwdc2026/289/)
- 2025: [Meet Liquid Glass](https://developer.apple.com/videos/play/wwdc2025/219/) · [El nuevo sistema de diseño](https://developer.apple.com/videos/play/wwdc2025/356/) · [AppKit](https://developer.apple.com/videos/play/wwdc2025/310/) · [SwiftUI](https://developer.apple.com/videos/play/wwdc2025/323/) · [UIKit](https://developer.apple.com/videos/play/wwdc2025/284/)
- [Animate with springs, 2023](https://developer.apple.com/videos/play/wwdc2023/10158/) · [Designing Fluid Interfaces, 2018](https://developer.apple.com/videos/play/wwdc2018/803/)

**Medidas de terceros**
- [Kit de iOS 27 leído por API, y vidrio medido en el simulador](https://github.com/seunghan91/ios27-design-system)
- Appetite UI: [componentes de iOS 27](https://www.appetiteui.com/blog/ios-27-figma-components) · [vidrio en Figma](https://www.appetiteui.com/blog/liquid-glass-in-figma) · [menú contextual](https://www.appetiteui.com/docs/context-menu)
- [Menús y hojas de acción](https://github.com/DeveloperBeau/GlassLikeUI/pull/35) · [filas de Ajustes](https://github.com/jonatansoderberg/Maui.Spine/issues/406) · [grupos](https://github.com/joelwongjy/scripture_memory/pull/32) · [barra del Mac 27](https://github.com/TelegramMessenger/telegram-macos/pull/73) · [radio de ventana](https://forums.macrumors.com/threads/override-window-corner-radius-disable-floating-sidebar.2484925/)

**Qué cambió en el 27**
- [MacRumors, macOS 27](https://www.macrumors.com/2026/06/09/macos-golden-gate-liquid-glass/) · [Gamery](https://gamery.app/blog/liquid-glass/) · [Michael Tsai](https://mjtsai.com/blog/?p=52164) · [Design for Native](https://designfornative.com/what-designers-need-to-know-about-ios-27/) · [Liquid Glass Design](https://liquidglassdesign.com/blog/ios-27-liquid-glass-changes) · [Cult of Mac](https://www.cultofmac.com/news/liquid-glass-changes-ios-27-macos-27) · [9to5Mac, 27.2](https://9to5mac.com/2026/10/22/ios-27-2-introduces-design-changes-for-these-apple-apps/)

**Crítica**
- [NN/g](https://www.nngroup.com/articles/liquid-glass/) · [Infinum](https://infinum.com/blog/apples-ios-26-liquid-glass-sleek-shiny-and-questionably-accessible/)

**Vidrio y esquinas en la web**
- [lenso-ui](https://github.com/LioRael/lenso-ui/pull/67) · [simple-liquid-glass](https://github.com/lucaperullo/simple-liquid-glass/pull/16) · [liquid-glass](https://github.com/spacedouut/liquid-glass/pull/5) · [New-Tab](https://github.com/404-PF/New-Tab/issues/1107) · [rendimiento y alternativas](https://liquidglassdesign.com/blog/liquid-glass-web-performance-fallbacks)
- [`corner-shape` en Chrome](https://developer.chrome.com/blog/implementing-corner-shape) · [en qué se diferencia de la curva de Apple](https://lists.w3.org/Archives/Public/public-css-archive/2024Oct/0683.html) · [`prefers-reduced-transparency`](https://developer.mozilla.org/en-US/docs/Web/CSS/@media/prefers-reduced-transparency)

**Letra**
- [Inter](https://rsms.me/inter/) y [sus versiones](https://github.com/rsms/inter/releases) · [curva de tracking](https://d.rsms.me/inter-website/v3/dynmetrics/) · [Geist](https://github.com/vercel/geist-font) · [Capsize](https://github.com/seek-oss/capsize)

**Apps de música**
- Logic Pro para iPad: [notas de versión](https://support.apple.com/en-am/101628) · [vista de detalle](https://support.apple.com/guide/logicpro-ipad/lpip10a08756/ipados) · [zona de plugins](https://support.apple.com/guide/logicpro-ipad/lpip1cb3655f/ipados) · [barra de vistas](https://support.apple.com/guide/logicpro-ipad/devc8a6b875d/ipados) · [valores numéricos](https://support.apple.com/guide/logicpro-ipad/lpipd8594cbd/ipados) · [botones de función](https://support.apple.com/guide/logicpro-ipad/lpipad359f54/ipados) · [Logic 13, CDM](https://cdm.link/logic-pro-13-touch-and-intelligence/) · [MacStories](https://macstories.net/reviews/a-closer-look-at-apples-upcoming-creator-studio-update/)
- FL Studio: [Mobile 5](https://www.image-line.com/news/whats-new-fl-mobile-5) · [foro](https://forum.image-line.com/viewtopic.php?t=260871) · [manual, interfaz](https://www.image-line.com/fl-studio-learning/fl-studio-online-manual/html/basics_interface.htm) · [manual, atajos](https://www.image-line.com/fl-studio-learning/fl-studio-online-manual/html/basics_shortcuts.htm)
- [AUM](https://kymatica.com/aum/help) · [Koala](https://manual.koalasampler.com/mobile/4-sample/) y [Sound On Sound](https://www.soundonsound.com/reviews/elf-audio-koala-sampler) · [Drambo](https://www.beepstreet.com/drambo-docs/user-interface-overview.html) · [Cubasis, manual](https://download.steinberg.net/downloads_software/Cubasis/Cubasis_3_Operation_Manual.pdf) y [ayuda del mixer](https://www.steinberg.help/r/cubasis/3.8/en/cubasis/topics/mixer_x.html)
