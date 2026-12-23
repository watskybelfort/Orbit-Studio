# Sistema de temas — Orbit Studio

Minimalista con guiños a macOS. Tres temas de serie (oscuro, claro, acrílico),
semáforo Mac opcional y un customizador con perillas simples.

## Arquitectura del acrílico (regla del skill `acrylic-theming`)

Nuestra app es Electron y **nosotros controlamos la ventana**, así que vamos por
la **arquitectura A**: la ventana compone con alfa y el blur lo pone el
compositor del sistema (DWM), no un degradado que lo imita.

- `BrowserWindow` con `backgroundMaterial: 'acrylic'` (Win11) y fondo
  transparente; fallback `SetWindowCompositionAttribute` para Win10.
- Con el tema acrílico activo, el CSS **deja de pintar opaco**: la raíz y los
  contenedores grandes pasan a tintes con alfa. Las opacidades **no se
  acumulan**: solo tiñen las regiones que no se solapan (barra superior,
  sidebar); los contenedores anidados van `transparent`.
- `backdrop-filter` va **únicamente** en lo que flota: menús, paneles, avisos,
  la paleta y la burbuja de valor. Ventanas, hojas y tarjetas son opacas desde la
  v4.0. Sobre la ventana transparente no hay píxeles que muestrear; dentro de la
  página sí.
- En temas oscuro/claro la ventana vuelve a `backgroundMaterial: 'none'` y fondo
  opaco: apagar es un **teardown real**, no dejar el cristal a medias.
- Verificación obligatoria: captura con la ventana traída al frente y ciclo
  acrílico→oscuro→acrílico sin residuos.

### Windhawk: por qué las capturas se ven mejor que una instalación limpia

Lo de arriba es lo que hace Orbit por su cuenta y no depende de nada externo.
Pero conviene decirlo claro, porque si no la comparación con el README parece
un engaño: **las capturas acrílicas del README están tomadas con
[Windhawk](https://windhawk.net) y el mod
[Translucent Windows](https://windhawk.net/mods/translucent-windows) activo.**

El motivo es de Windows, no nuestro. DWM compone `backgroundMaterial` con una
mano bastante corta para la ventana de una aplicación cualquiera: el resultado
tira más a tinte plano que a cristal, y varía según el build y según si la
ventana tiene el foco. El mod de Windhawk fuerza la translucidez real sobre las
ventanas que le indiques, y es lo que da el vidrio de la captura.

Consecuencias prácticas para quien toque el tema:

- **No optimices los tokens del acrílico mirando solo tu máquina con el mod
  puesto.** Un tinte que se ve perfecto sobre cristal profundo puede quedar
  turbio sobre el acrílico nativo, que es lo que ve la mayoría. Comprobá los dos.
- El `applyWindowTheme()` de `apps/desktop/src/main/index.ts` no sabe nada de
  Windhawk ni tiene por qué: devuelve si el material quedó activo, y el mod (si
  está) actúa por debajo, a nivel de compositor.
- El teardown al salir del acrílico sigue siendo obligatorio igual, haya mod o
  no.

## Tokens (CSS variables)

Todo color/radio/blur de la UI sale de tokens en `:root`. Un tema = un set de
tokens; el customizador solo escribe tokens.

```css
--bg          /* fondo raíz (opaco en oscuro/claro, tinte alfa en acrílico) */
--surface     /* paneles y ventanas internas */
--surface-2   /* cabeceras, strips */
--text, --text-dim
--accent      /* color de marca, elegible por el usuario */
--glass-alpha /* perilla transparencia (solo acrílico) */
--glass-tint  /* perilla tinte: color que vela el vidrio */
--radius, --blur-popup
--radius-sm, --radius-lg, --radius-pill /* derivados del radio del usuario */
--shadow-ink  /* única tinta de sombra; las sombras nuevas componen con color-mix */
--ease-soft, --ease-out, --ease-spring, --motion-fast, --motion-base /* ritmo del acabado suave */
--control-h-sm/h/lg  /* escala de alturas de control: 22 / 26 / 30 */
--fill-hover, --fill-pressed, --fill-selected /* velos de estado, del color del texto o del acento */
--hairline   /* borde de 1px para separar sin dibujar cajas */
--focus-halo /* anillo de foco tipo macOS */
--on-accent  /* texto sobre relleno de acento (siempre blanco) */
--meter, --meter-hot, --meter-clip /* verde/ámbar/rojo de las BARRAS de nivel */
--danger, --warn /* estados semánticos de relleno/borde, iguales en los tres temas */
--meter-ink, --meter-hot-ink, --meter-clip-ink, --danger-ink, --warn-ink
              /* los mismos estados cuando son TEXTO: en oscuro valen el color
                 del medidor; en claro se oscurecen hasta pasar 4,5:1. Solo los
                 usa el acabado suave, igual que el resto de su capa. */
--piano-key-black, --piano-key-white /* teclas del piano roll y Prisma */
```

Radios: `--radius-sm` es `calc(var(--radius) * 0.75)` y `--radius-lg` **es**
`var(--radius)` por defecto. Solo el bloque `html[data-style='soft']` agranda
`--radius-lg` a `calc(var(--radius) * 1.75)`: por eso `Clásico` reproduce la
v3.14 sin un píxel de diferencia aunque el usuario haya cambiado su radio.

## Los tres temas

| | Oscuro (defecto) | Claro | Acrílico |
|---|---|---|---|
| Fondo | `#141518` opaco | `#f4f5f7` opaco | tinte oscuro con alfa (DWM detrás) |
| Superficies | grises fríos | blancos suaves | alfa bajo + borde 1px sutil |
| Popups | sombra | sombra | `backdrop-filter: blur` real |

## Capas

`theme/v4.css` es lo primero que se importa y pone el orden:

```css
@layer hoy, kit, modulo;
```

Manda la de la derecha **sin mirar la especificidad**: un `.btn` de `kit` gana a
cualquier `html[data-style='soft'] .x .btn` de `hoy`.

| Capa | Qué vive ahí | Cómo se entra |
|---|---|---|
| `hoy` | todo el CSS que no dice en qué capa vive, `tokens.css` y `theme/suave/` incluidos | sola: la pone al compilar `tools/vite/capa-hoy.ts` |
| `kit` | las piezas comunes («Las piezas», más abajo) | `@layer kit { … }` |
| `modulo` | lo propio de cada editor o panel, una vez pasado | `@layer modulo { … }` |
| ninguna | solo los tokens de `theme/v4.css` | ganan a las tres |

Un archivo puede llevar las dos cosas a la vez, lo de antes suelto y lo nuevo en su
`@layer`: se reparte solo. Lo que hay que saber antes de pasar una regla:

- **Sus estados van con ella.** Un `background` en `modulo` tapa también el
  `:hover`, el `.on` y el `:disabled` que se hayan quedado en `hoy`.
- **En `Clásico` también gana.** Lo que vista algo que ya existía lleva
  `html[data-style='soft']` delante, o `Clásico` cambia de aspecto.
- **Un `!important` va al revés**: el de `hoy` gana a los de arriba. Hay siete, y los
  siete apagan algo: las animaciones (`base.css` y `tokens.css`) y las filas que la
  búsqueda de Ajustes esconde (`settings.css`). No se añade ninguno más.

Para mover CSS sin que cambie nada está `tools/qa/css-volcado.mjs`: una foto antes,
otra después, y dice qué elemento cambia y en qué propiedad.

## Acabado: suave, animaciones y vidrio

El carácter visual va por **atributos en `<html>`** (`theme/appearance.ts`), no
por variables: una custom property no puede condicionar un bloque entero de
reglas CSS. Los tres se aplican en caliente y se guardan como claves planas en
`settings.json` (`uiStyle`, `uiMotion`, `uiGlassMenus`).

| Atributo | Valores | Qué hace |
|---|---|---|
| `data-style` | `soft` (defecto) · `classic` | `soft` agranda `--radius-lg`, compone sombras más aireadas y añade transiciones de 150–200 ms en popups, menús y controles. `classic` no enciende **ninguna** regla: es el look de la v3.14 |
| `data-motion` | `on` (defecto) · `off` | `off` **elimina** transiciones y animaciones (`none`, no `0.01ms`), igual que `prefers-reduced-motion` en `base.css` |
| `data-glass-menus` | `on` (defecto en `soft`) · `off` | Menús y paneles, al 86 % (`--mat-popup`) y con lo de detrás desenfocado (`--mat-blur`), en los tres temas. `off` los deja opacos |

`soft` no toca la grilla de los editores ni el modelo: es presentación. Pero
desde la v3.16 **sí redefine la densidad y el idioma visual de los controles**,
en una sola capa: `packages/ui/src/theme/suave/`, partida por secciones numeradas
e importada última desde `App.tsx` (el orden lo dice su `index.ts`). Toda regla va prefijada con `html[data-style='soft']`, sin excepción:
`classic` no enciende ninguna y sigue siendo la v3.14 píxel a píxel.

### Lenguaje visual del acabado suave

Este idioma vive en `theme/suave/` y, según se va absorbiendo, al final del `.css` de
cada módulo: ya lo tienen el Navegador y el Mixer. El del resto sigue en `theme/suave/`, y su `.css` es solo la base estructural. Las reglas que lo definen:

- **Controles sin caja hasta que hacen falta.** Los botones, selects y campos
  usan fondos `--fill-hover` / `--fill-pressed` y el borde desaparece; solo
  aparece (o se enciende el acento) al seleccionar, activar o enfocar.
- **Alturas unificadas** con `--control-h-sm` (22), `--control-h` (26) y
  `--control-h-lg` (30). Las barras de herramientas usan 26; las acciones
  principales, 30. Radios de 6–10px en controles, 10–12px en tarjetas y grupos,
  16px en modales y en la paleta de comandos.
- **Separadores de 1px** (`--hairline`) en lugar de marcos: la jerarquía la da
  el espacio, no una caja alrededor de cada bloque.
- **El acento es estado, no decoración.** Relleno de selección, pestaña activa,
  pad sonando, «el presente» del historial, acción principal. Nada más.
- **Una ventana entra con opacidad y 8 px de subida, y se va solo con opacidad**
  (`shell/window-motion.css`). Nunca con escala: los editores miden su lienzo en cada
  gesto, y encogido el puntero no caería donde se ve. Los 8 px van en `translate` y su
  sitio en `left`/`top`, así que no se pelean con el arrastre; en reposo no queda
  ninguno, que descolocaría lo que vaya en `position: fixed` dentro. Y con transición y
  `@starting-style`, no con `@keyframes`: cerrarla a medio entrar sigue desde donde iba.
- **Un menú o un panel crece un poco desde la esquina que toca su botón** (de 0,94 a 1,
  `--t-press`) y se va solo con opacidad en 120 ms, sin que nada espere: el clic y la
  tecla siguientes ya son del editor. La caja que se coloca (`.ov`) nunca lleva
  transformaciones; la que crece es la de dentro. Ver «Lo que flota».
- **Las demás entradas son solo opacidad** (`orbit-snap-in`).
- **Los estados vacíos se centran** (`.panel-placeholder` y equivalentes) en vez
  de quedar como una línea perdida en la esquina del lienzo.
- **Un `<select>` solo se escribe en `kit/PopupButton.tsx`**, y el lint lo exige. Sigue
  siendo nativo, con su teclado y su lector de pantalla; su lista se dibuja como un menú
  con `appearance: base-select`. Con `search` y más de doce opciones (pistas, canales,
  patrones) abre la lista con buscador, y de dos a cuatro opciones cortas son un
  `Segmented`. En «Clásico» los dos son el `<select>` de antes, con la clase de `classic`.
- **Nada de colores literales en componentes**: la única excepción sigue siendo
  la paleta `--au-*`, `--pr-*`, `--pl-*` y `--vt-*` (la vista de notas de voz
  del Editor de audio, v3.19) de los editores que pintan en canvas, y
  `plugins/view-replay.ts` (ver la regla 4 del `CLAUDE.md`).
- **Acrílico**: las ventanas internas son opacas; los popups usan `--popup-bg`; los nodos del grafo llevan borde
  `--hairline` para no desaparecer sobre la retícula del lienzo.
- **Teclas de piano**: `--piano-key-white` es claro en los tres temas (en oscuro
  y acrílico las superficies son casi transparentes) y `--piano-key-black`
  oscuro; piano roll y Prisma comparten el criterio.

Los temas custom guardados antes de la v3.15 no traen los campos de acabado;
`normalizeAppearance` los rellena con lo de fábrica de la v4 (`soft`, animaciones `on`, vidrio `on`) al
leerlos y `buildThemeFile` los escribe normalizados al exportar.

### Lo que flota

Menús, listas y paneles salen todos de `kit/overlay/`: `MenuPortal`, `MenuList` y
`FloatingPanel` son envoltorios suyos.

- **Todas las listas se ven igual**, las escriba quien las escriba: lo dice `kit/menu.css`.
  Filas de 28, letra de 13, una sola columna de 16 px a la izquierda (marcas o iconos,
  nunca las dos) y gris bajo el puntero, sin transición. A una fila le bastan dos cosas:
  `aria-checked` si se marca y `danger` si borra. Con iconos, el grupo entero o ninguno.
- **El anillo de foco sale cuando mandan las teclas**, y no en la fila que señala el ratón.

- **Van en la capa superior del navegador**, no por un `z-index`: el último que se
  abre queda encima. `--z-notice`, `--z-banner` y `--z-toast` son de lo que se queda
  sobre el escritorio.
- **Los coloca `overlay.css`**, junto a su botón. Si no caben, se dan la vuelta; si
  tampoco, se quedan en el lado con más sitio y se desplazan por dentro. El navegador
  prueba cinco sitios y no mira un sexto. Un menú no se pone `max-height` contra la
  ventana: ya lo tiene, y con un `vh` a secas se saldría al ampliar la interfaz.
- **Radios del acabado suave**: 9 la fila (`--r-md`); 14 el menú, que son esos 9 más
  sus 5 de margen; y 16 el panel (`--r-xl`). `Clásico` conserva los suyos.
- **Un botón de la barra abre su menú al bajar el ratón** (`barButton`): se puede arrastrar
  hasta una fila y soltar. Con uno abierto, pasar por encima de otro lo releva, sin
  animación. El segundo clic de un doble clic no elige la fila que acaba de salir.
- **Un menú contextual enseña solo lo que se puede hacer.** Lo demás no sale, y si su
  grupo se queda vacío, tampoco su raya. En la barra de menús sí queda, apagado.
- **Esc cierra una sola capa**, la de más arriba. Lo que flota y se pinta por su cuenta
  entra en la pila con `useLayer`, sin escuchar el teclado él. Un campo que usa su
  propio Esc para deshacer lo escrito lleva `data-escape="own"`.

## Las piezas

Los controles que se repiten están en `packages/ui/src/kit/` y se importan de su
`index.ts`. Un panel nuevo se monta con ellos y no escribe su propio botón:

| Pieza | Para qué |
|---|---|
| `Button` | una acción. `fill` es la principal, y hay **una por ventana**; `tint`, otra que importa; `gray`, lo demás; `plain`, lo que casi no se usa; `danger`, borrar |
| `IconButton` | lo mismo con un icono. `label` es su nombre y su globo; `on`, si se queda puesto |
| `Segmented` | elegir uno entre cinco o menos, a la vista. `kind="tabs"` si cambia lo de debajo |
| `PopupButton` | elegir uno entre más de cinco textos. Con colores o iconos, es un menú |
| `SearchList` | elegir entre más de una docena, escribiendo: efectos, canales, preajustes, la paleta. Las filas, con `searchRows` (`kit/search.ts`); con `memory`, lo último usado sale arriba |
| `Switch` | algo está puesto o no, y cambia en el acto |
| `Slider` | un valor en un recorrido, con su cifra, que también se escribe. Se agarra como una perilla |
| `Field`, `SearchField` | una línea de texto, con su error debajo |
| `ListGroup`, `ListRow`, `ListButton` | una tarjeta de filas: nombre a la izquierda, control a la derecha y la explicación debajo |
| `Sheet` | preguntar o rellenar algo antes de seguir. Es modal |
| `Notice` | lo que acaba de pasar, con una acción como mucho |
| `EmptyState` | qué falta y el botón que lo arregla |

- **Se miran todas juntas**, en reposo, señaladas, pulsadas, con foco y apagadas:
  `npm run dev` y, en el navegador, `/piezas.html` del servidor que abre Vite. Con
  `?tema=light` o `?tema=acrylic` empieza en ese tema. No entra en el paquete, y una
  pieza nueva que no esté en la página no pasa las pruebas.
- **Alturas**: 24 en una barra (`--h-sm`), 28 de normal (`--h-md`), 32 la acción de una
  hoja y el buscador (`--h-lg`).
- **Dos formas.** Cápsula, solo el botón lleno, el segmentado y el interruptor; lo
  demás, rectángulo con su radio.
- **Lo que se queda es opaco** y va con `corner-shape: var(--corner)` y el radio por
  `--ck`; lo que flota y se va es cristal, redondo y sin el factor. Nunca las dos cosas
  en una regla: `npm run lint:css` no lo deja pasar.
- **Donde ya había un control**, la pieza recibe en `classic` la clase que llevaba, y en
  «Clásico» se dibuja con ella: ese acabado no cambia.
- **El contraste se mide** en `kit-contrast.test.ts`: 4,5:1 el texto y 3:1 los mandos, en
  cada estado, en los tres temas y con los ocho acentos.

## Controles de ventana

Frameless siempre; los botones los dibuja la UI:

- **Estilo Windows** (defecto): minimizar/maximizar/cerrar a la derecha, glifos
  finos, hover rojo en cerrar.
- **Semáforo macOS** (opción en Ajustes → Apariencia): círculos 12px a la
  izquierda — cerrar `#ff5f57`, minimizar `#febc2e`, maximizar `#28c840` — con
  glifos al hacer hover sobre el grupo, exactamente como macOS.
- La barra de título es región de arrastre (`-webkit-app-region: drag`); los
  botones y menús, `no-drag`.

## Customizador (Ajustes → Apariencia)

Intuitivo: nada de editar archivos.

1. **Tema**: tarjetas Oscuro / Claro / Acrílico con miniatura en vivo.
2. **Tres perillas** (regla del skill): Transparencia (`--glass-alpha`),
   Tinte (`--glass-tint` con picker), Acento (`--accent` con picker + paleta).
3. **Estilo de la interfaz**: tarjetas Suave (iOS) / Clásico, más los
   interruptores de Animaciones y Menús translúcidos (ver «Acabado» arriba).
4. **Semáforo Mac**: interruptor on/off (persiste).
5. **Lectura y tamaño**: escala 80–150 %, fuente y radio de esquinas.
6. **Temas custom**: "Guardar como…" con nombre; lista editable; exportar/
   importar `.orbittheme` (JSON de tokens).

Persistencia en `settings.json` del userData; el tema se aplica al instante
(sin reiniciar) — cambiar a/desde acrílico avisa al main para conmutar el
`backgroundMaterial` de la ventana en caliente.

## Iconografía

SVG propios, trazo fino 1.5px, esquinas redondeadas, rejilla 24px — sensación
macOS. Un solo archivo de sprites; `currentColor` para que hereden el tema.
