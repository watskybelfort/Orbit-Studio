# 01 · Menús, popovers, diálogos y ventanas

> Auditoría para la v4.0 · 2026-12-23 · prefijo **MEN** · app medida: v3.24.0
> (Electron 43.7.7, Chromium 150.0.7871.250, Node 24.21.0, React 19.2.8).
> Las rutas de código cuelgan de `packages/ui/src/` salvo que diga otra cosa. Capturas, guiones y
> prototipo están en `out/v4/menus/`, que no se versiona.
> Nada de lo que propone está construido. «Probado» quiere decir probado en la app en marcha, con un
> prototipo inyectado y sin tocar el repo.

Índice: [0 Lo esencial](#0-lo-esencial) · [1 Cómo se miró](#1-cómo-se-miró) ·
[2 Inventario](#2-inventario) · [3 Cómo se comportan](#3-cómo-se-comportan) ·
[4 Tiempos](#4-tiempos) · [5 Fallos](#5-fallos-causa-y-arreglo) ·
[6 La plataforma](#6-la-plataforma-popover-y-anclaje-frente-al-portal) · [7 La familia](#7-la-familia) ·
[8 Las ventanas](#8-las-ventanas) · [9 Migración](#9-plan-de-migración) · [10 Ítems](#10-ítems) ·
[11 Otros informes](#11-cómo-encaja-con-los-otros-informes) · [12 No comprobado](#12-no-comprobado) ·
[13 Fuentes](#13-fuentes) · [Apéndice: código](#apéndice-el-núcleo-probado)

---

## 0. Lo esencial

**Veredicto.** Abrir un menú ya es rápido: desde la segunda vez se ve entre 14 y 28 ms después de pulsar.
Lo que falla es el trato. Hay un menú que muere al nacer, otros que caminan, dos que tapan su propio botón,
y un teclado que no entra en la barra desde la v3.21. Y lo mismo se dibuja de muchas maneras: 35 menús (13 en
la barra y 22 en los editores), 7 paneles, 7 diálogos y 93 `<select>` se reparten **5 clases de fila, 4 radios,
7 alturas de apilado y 3 aspas de cerrar**. Ninguna superficie tiene animación de salida.

| # | Qué pasa hoy | Medida | Ítem |
|---|---|---|---|
| 1 | El clic derecho en una sección no enseña nada | el menú nace y muere en 0,7–1,1 ms; 6 de sus 7 acciones no tienen otra puerta | MEN-01 |
| 2 | 17 de las 21 ventanas se abren **vacías** la primera vez | ~300 ms de marco hueco. No es el disco: es React | MEN-17 |
| 3 | El teclado no entra en ningún menú de la barra | desde la v3.21.0; 8 menús, el compacto y 4 botones | MEN-11 |
| 4 | Menús que caminan hacia la izquierda | 29 posiciones en 463–482 ms junto al borde derecho | MEN-02 |
| 5 | Esc no cancela el arpegiador | dos Esc y sigue abierto | MEN-05 |
| 6 | El clic que cierra un menú además pinta un clip | de 36 a 37 clips | MEN-06 |
| 7 | Buscar «auto» + Intro inserta Orbit Filter; «filt» + Intro, el EQ | el ejemplo del propio comentario del código falla | MEN-08 |
| 8 | Menús más altos que la pantalla | a 1366×768 y 125 %, 147 px fuera: Ajustes, Historial, Info y Colaboración no se alcanzan | MEN-03 |
| 9 | 93 listas del sistema dentro de una interfaz propia | 33 archivos; con ↓ cambian el valor sin abrirse | MEN-14 |
| 10 | Ir en diagonal a un submenú lo cierra | y el puntero acaba en la Playlist | MEN-12 |

**Lo que propongo.** Una sola familia, en `kit/overlay/`: `Menu`, `ContextMenu`, `Popover`, `Panel`,
`PopupButton`, `Dialog`, `SearchList` y globos. Se apoya en lo que ya trae Chromium 150 (Popover API,
anclaje CSS, `<select>` con `base-select`, `<dialog>`) y en una pila propia que decide quién se cierra.
**Está escrita como prototipo y probada en la app** con ratón y teclado reales: a 100 y 150 %, dentro de un
diálogo, en otra ventana y con el movimiento apagado. 11 pruebas de lógica, 11 pasan.

**Qué haría primero.** Los arreglos pequeños (fase 0): siete fallos, pocas líneas cada uno, sin esperar a la familia.
Luego las ventanas vacías, los `<select>` y la familia. El orden completo está en [§9](#9-plan-de-migración).

---

## 1. Cómo se miró

- **App viva**, sin ventana, 1920×1080, con un beat de trap y efectos en tres pistas. Clics, arrastres y
  teclas reales. También a 1280×720 y 1366×768 (emulados) y con la interfaz al 125 y al 150 %.
- **Tiempos en producción**: el renderer ya compilado de la v3.24.0, cargado por `file://` en la misma
  instancia. No se compiló nada.
- **Tres temas** (oscuro, claro, acrílico) y los dos acabados (Suave y Clásico).
- **Recuento con el árbol del código**, no con `grep`: 86 archivos `.tsx` leídos con el parser del repo.
- **Ventanas desacopladas**: probadas dentro de un marco (`iframe`) en lugar de una ventana del sistema,
  para no abrir nada en el escritorio del usuario.
- **Prototipo**: 14 módulos, una hoja de CSS y 11 pruebas en `out/v4/menus/overlay/`, montados sobre la app con el React que ya usa.
  El código del apéndice se extrajo de este mismo informe y se volvió a probar así.

---

## 2. Inventario

Todo se abrió de verdad salvo lo marcado con †. «Caja» es ancho × alto en px a 1920×1080, tema oscuro, acabado Suave.

### 2.1 Menús de la barra y botones con menú

Comparten lista (`shell/menu-list.tsx`): radio 12, relleno 6, fila de 30, z 1000, entrada de 120 ms solo con
opacidad, sin salida. Abren al **soltar** el botón. El foco se queda en el botón (MEN-11).

| Menú | Dónde | Caja | Lleva |
|---|---|---|---|
| Archivo, Editar, Crear, Grabar, Audio, Mezcla, Ver, Ayuda | `shell/MenuBar.tsx:443` | Archivo 276×481 | iconos, atajos, marcas y submenús |
| «≡ Menú» (barra estrecha) | `shell/MenuBar.tsx:385` | — | los ocho anteriores como submenús |
| Más herramientas | `shell/StudioNavigation.tsx:121` | 227×621 | 16 ventanas en 5 grupos |
| Organizar | `shell/StudioNavigation.tsx:128` | 246×196 | 4 escritorios y guardar el actual |
| Flecha de grabar | `shell/RecordMenu.tsx:195` | 248×418 | modo, rejilla, cuenta atrás, marcas |
| Tonalidad | `shell/RecordMenu.tsx:473` | 224×176 | 2 submenús y 3 acciones |

### 2.2 Menús contextuales y desplegables de los editores

Van por `widgets/MenuPortal.tsx` (menos el del Browser): z 4000 y **sin animación**. Se anuncian como `role="menu"`, pero
sus filas no dicen qué son: en los 16 portales solo una lleva rol (`Mixer.tsx:1969`). En el menú de pista, 29 botones de 29 sin rol.

| Menú | Se abre con | Dónde | Caja | Qué desentona |
|---|---|---|---|---|
| Perilla y fader | clic derecho | `widgets/ParamMenu.tsx:60` | 210×107 | fila de 28; texto a 17 px del borde (en la barra, a 65) |
| Canal del Mixer | clic derecho | `editors/mixer/Mixer.tsx:1880` | 277×181 | radio 14; el ✓ va escrito dentro del texto |
| «+» de efectos | botón | `editors/mixer/Mixer.tsx:1683`, `editors/channel/FxTab.tsx:261` | 237×480 | tapa su botón; buscador sin orden (MEN-08) |
| «⋯» del efecto | botón o clic derecho | `editors/mixer/Mixer.tsx:1721` | 269×44 | una sola entrada; camina (MEN-02) |
| Cadena vocal | botón | `editors/mixer/Mixer.tsx:1594` | 342×337 | relleno 0; es un formulario, no un menú |
| Envío | botón | `editors/mixer/Mixer.tsx:2056` | 260×240 | `role="menu"` con dos `<select>`; sin ancla (MEN-10) |
| Pista | clic derecho | `editors/playlist/Playlist.tsx:3630` | 221×421 | 29 botones sin rol; una paleta de color arriba |
| Color de pista y de clips | botón | `editors/playlist/Playlist.tsx:3614`, `:2794` | 245×170 | abre además el selector del sistema |
| Tomas † | botón | `editors/playlist/Playlist.tsx:3541` | — | hace falta una pila de tomas |
| Clip de audio | botón «Clip ▾» | `editors/playlist/Playlist.tsx:2592` | 214×194 | funciona |
| Clip de audio | Mayús + clic derecho | `editors/playlist/Playlist.tsx:1847` | — | **nunca se ve** (MEN-01) |
| Secciones ▾ | botón | `editors/playlist/SectionLane.tsx:543` | 210×137 | no se cierra desde su botón |
| Sección | clic derecho | `editors/playlist/SectionLane.tsx:291` | — | **nunca se ve** (MEN-01) |
| Patrón | clic derecho | `editors/rack/ChannelRack.tsx:1121` | 190×169 | — |
| Canal del rack | clic derecho | `editors/rack/ChannelRack.tsx:1188` | 209×482 | 11 filas de texto; «Randomizar» |
| Bus de carpeta | botón | `editors/rack/ChannelRack.tsx:1349` | 125×326 | 26 filas en 125 px de ancho; relleno 0 |
| «+ Añadir canal» | botón | `editors/rack/ChannelRack.tsx:1455` | 332×780 | filas de 72 px; tapa su botón (MEN-04) |
| Vista de un plugin JS † | botón | `editors/rack/ChannelRack.tsx:1881` | — | un panel entero dentro de un menú |
| Escena en directo | clic derecho | `editors/live/LiveView.tsx:186` | 200×169 | radio 14 |
| Packs de Prisma | botón | `editors/prisma/PrismaPanel.tsx:654` | 182×58 | fila de 24, letra de 11, esquinas rectas |
| Colecciones del Browser | botón «＋» | `browser/Browser.tsx:1547` | 227×93 | sale lejos de su botón (MEN-21) |

### 2.3 Paneles flotantes

| Panel | Dónde | Caja | Esc | Foco al abrir | Nota |
|---|---|---|---|---|---|
| Orbit Autotune | `editors/mixer/Mixer.tsx:1741`, `editors/channel/FxTab.tsx:248`, `monitor/MonitorPanel.tsx:74` | 402×676 | solo si el foco ya está dentro | fuera | `role="dialog"` sin nombre |
| Escucharme en vivo | `monitor/MonitorPanel.tsx:82` | 722×468 | igual | fuera | con el Autotune apagado, la mitad izquierda es hueco |
| Preparar la voz | `shell/RecordMenu.tsx:256` | 722×344 | igual | fuera | — |
| Arpegiador | `editors/pianoroll/PianoRoll.tsx:2353` | 288×383 | **no lo cierra** | fuera | sin `role` |
| Riff | `editors/pianoroll/PianoRoll.tsx:2362` | 268×266 | **no lo cierra** | fuera | sin `role` |
| Forma de la curva | `editors/automation/AutomationEditor.tsx:1297` | 268×357 | sí | dentro | el único de los tres que lo hace bien |
| Ayuda «?» de cada ventana | `shell/InternalWindow.tsx:503` | ancho de la ventana | no | en el botón | empuja el contenido hacia abajo |

Los tres primeros usan `widgets/FloatingPanel.tsx` (z 3999, se arrastran, recuerdan su sitio). Los tres
siguientes están pintados dentro de su editor (z 5 y z 3) y no se mueven.

### 2.4 Diálogos y paleta

| Diálogo | Dónde | Caja | Clic en el velo | Aspa |
|---|---|---|---|---|
| Acerca de | `shell/AboutDialog.tsx` | 420×332 | cierra | ✕ |
| Atajos | `shell/ShortcutsDialog.tsx` | 720×720 | cierra | ✕ |
| Nombre | `shell/NameDialog.tsx` | 440×183 | cierra (y se pierde lo escrito) | — |
| Confirmar | `shell/ConfirmDialog.tsx` | 440×162 | cierra | — |
| Inicio | `shell/StartDialog.tsx` | 640×482 | no | × |
| Guía | `shell/StudioGuide.tsx` | 640×1025 | no | × |
| Paleta (Ctrl+K) | `palette/CommandPalette.tsx` | 600×648 | cierra | — |

- Los seis primeros son `<dialog>` con `showModal()`. Cada uno repite su propio código de foco y de velo.
- La paleta es un `div` con z 1200. Un panel flotante (3999) le queda **por encima** (MEN-20).
- El velo desenfoca la app en Nombre y Confirmar, y no en Acerca de.
- Tab da la vuelta con una parada muerta en `<body>`.
- Las ventanas cierran con un dibujo SVG; los diálogos, con «✕» o «×» de letra.

### 2.5 Ventanas

21 ventanas internas (`shell/Workspace.tsx`), cada una en `shell/InternalWindow.tsx`. Se arrastran, se
encajan, se maximizan y se sacan a una ventana del sistema (`shell/DetachedWindow.tsx`).

- **Entrada:** opacidad, 150 ms, y el marco vacío: `<Suspense fallback={null}>` en `InternalWindow.tsx:417` y `:510`.
- **Salida:** ninguna. `if (!win.open) return null` (`InternalWindow.tsx:404`).
- Abren vacías las 17 que cargan su código aparte. No, las 4 del flujo (Rack, Playlist, Piano Roll y Mixer).
- **Editor de canal** abre con una frase aunque ya tengas un canal elegido (MEN-26).

### 2.6 `<select>` del sistema: 93 en 33 archivos

| Archivo | Cuántos | | Archivo | Cuántos |
|---|---|---|---|---|
| `editors/automation/AutomationEditor.tsx` | 11 | | `collab/InvitesBlock.tsx` | 2 |
| `settings/MidiSection.tsx` | 6 | | `editors/autotune/AutotunePanel.tsx` | 2 |
| `editors/audio/TunePanel.tsx` | 5 | | `editors/history/VersionList.tsx` | 2 |
| `editors/pianoroll/PianoRoll.tsx` | 5 | | `editors/lfo/LfoPanel.tsx` | 2 |
| `editors/pianoroll/RiffDialog.tsx` | 5 | | `editors/prompter/Prompter.tsx` | 2 |
| `export/ExportPanel.tsx` | 5 | | `editors/stems/StemsPanel.tsx` | 2 |
| `browser/Browser.tsx` | 4 | | `settings/AiSection.tsx` | 2 |
| `composer/ComposerPanel.tsx` | 4 | | `settings/InputSection.tsx` | 2 |
| `editors/mixer/Mixer.tsx` | 4 | | `settings/SettingsPanel.tsx` | 2 |
| `editors/pianoroll/ArpDialog.tsx` | 4 | | `ShapeDialog`, `SimpleTune`, `FxTab`, | |
| `collab/CollabPanel.tsx` | 3 | | `KeymapEditor`, `MixTab`, `ParamControl`, | |
| `editors/playlist/Playlist.tsx` | 3 | | `SoundTab`, `PrismaPanel`, `LanguageRow`, | |
| `monitor/MonitorPanel.tsx` | 3 | | `RecordMenu` | 1 cada uno |
| `settings/RecordingSection.tsx` | 3 | | **Total** | **93** |

Ninguno usa `<optgroup>` y ninguno hace de lista de acciones: los 93 eligen un valor. Todos valen para la misma pieza.

### 2.7 Lo demás del sistema que asoma

- **429 `title=`** en etiquetas HTML y 33 en componentes. 21 llevan el atajo escrito a mano; 71 pasan de 70 letras.
  En **66 botones** lo que se ve es un signo, una letra («×», «M», «⋯») o nada, y sin `aria-label`: el `title` es lo único que dice
  qué hacen. En otros 32 el texto sale de una variable y no lo comprobé.
- **10 selectores de color del sistema** (`<input type="color">`): Rack 3, Ajustes 2, Editor de canal,
  Directo, Mixer, Playlist y Secciones 1 cada uno.

### 2.8 Donde no hay nada al hacer clic derecho

Clip de patrón (borra, como en FL), nota del Piano Roll (borra), sonido del Browser, paso del rack, número de
pista del rack, barra de título de una ventana, BPM y resto del transporte.

---

## 3. Cómo se comportan

| Pregunta | Barra y botones con menú | Menús de los editores | Paneles | Diálogos |
|---|---|---|---|---|
| ¿Dónde nace? | bajo su botón | en el puntero o bajo el botón | donde estaba, o junto al botón | centro |
| ¿Animación al abrir / cerrar? | opacidad 120 ms / no | no / no | opacidad o nada / no | no / no |
| Cerca del borde derecho | se abre hacia dentro | **camina** 4 px por fotograma | se mete dentro | — |
| Si no cabe de alto | tope mal calculado, se sale (MEN-03) | igual | igual | se desplaza |
| Clic en su propio botón | lo cierra | cierra y **vuelve a abrir** en «⋯», Cadena vocal, Secciones y Color; el «+» queda tapado | lo cierra en Escucharme | — |
| Clic en otro botón | cierra y actúa, en un clic (bien) | igual (bien) | sigue abierto (bien) | — |
| Clic en un lienzo | cierra **y pinta** | cierra **y pinta** | pinta (bien) | — |
| Pasar el ratón a otro menú | cambia solo entre los 8 de la barra | no | — | — |
| Pulsar, arrastrar y soltar | no | no | — | — |
| Rueda con él abierto | mueve el lienzo y el menú se queda | igual | bien | — |
| ↓ ↑ Inicio Fin | solo si entras con Tab (MEN-11) | sí | — | — |
| Tecla de letra | salta, igual que ↓ ↑: solo si entras con Tab | **no hace nada** | — | — |
| ← → en submenús | → abre, sin entrar en él | no hay submenús | — | — |
| Primera fila resaltada al abrir con ratón | no | **sí** (parece elegida) | — | — |
| Lector de pantalla | roles correctos | filas sin rol | `dialog` sin nombre | bien |

**Hueco de la izquierda.** En la barra el texto empieza a **65 px**: dos columnas reservadas, marca e icono,
aunque el menú no tenga marcas. En los contextuales, a 17. Con una sola columna queda a **41** (MEN-15).

**Iconos repetidos** en «Más herramientas» (`shell/window-catalog.ts`): la onda es Editor de audio, Separar stems y
Analizador; la rejilla, Compositor e Info del proyecto; el destello, Editor de canal e Historial.

---

## 4. Tiempos

### 4.1 Menús: de pulsar a pintado (producción, ms)

| Menú | 1.ª vez | 2.ª | 3.ª |
|---|---|---|---|
| Archivo | 64 | 47 | 26 |
| Más herramientas | 46 | 33 | 34 |
| Paleta | 46 | 33 | 34 |
| «+» del Mixer | 43 | 45 | 46 |

La primera de Archivo incluye el arranque en frío. No hace falta optimizar esto. El prototipo da 20–33 ms
(en desarrollo), y colocar un menú de 60 filas con volteo y tope cuesta 19 ms de mediana y 35 el peor caso.

### 4.2 Ventanas: del clic al contenido (producción, ms)

Primera vez en la sesión · segunda vez. «Contenido» es cuando hay algo dentro del marco.

| Ventana | 1.ª: marco → contenido → pintado | 2.ª: contenido · pintado |
|---|---|---|
| Exportar | 9 → **445** → 613 (otra sesión 314 → 326) | 13 · 38 |
| Ajustes | 17 → **375** → 379 (otra sesión 329 → 333) | 35 · 40 |
| Enrutado | 12 → **372** → 377 (otra sesión 320 → 336) | 13 · 32 |
| Automatización | 37 → **345** → 362 | 16 · 35 |
| Editor de audio | 9 → **325** → 342 | 5 · 22 |
| Nova | 7 → **324** → 340 | 8 · 26 |
| Info del proyecto | 7 → **324** → 341 | 11 · 29 |
| Editor de canal | 7 → **322** → 340 | 13 · 32 |
| Separar stems | 5 → **319** → 337 | 14 · 32 |
| Historial | 9 → **315** → 326 | 10 · 28 |
| Compositor | 14 → **314** → 331 | 9 · 27 |
| Colaboración | 15 → **314** → 366 | 11 · 31 |
| Prisma | 13 → **313** → 371 | 23 · 49 |
| Apuntador | 12 → **313** → 329 | 14 · 31 |
| Analizador | 11 → **311** → 333 | 14 · 32 |
| LFO | 9 → **310** → 327 | 5 · 22 |
| Escenas en directo | 10 → **309** → 345 | 10 · 28 |
| Channel Rack | 12 → 12 → 30 | 8 · 28 |
| Playlist | 12 → 12 → 33 | 11 · 28 |
| Mixer | 27 → 27 → 35 | 20 · 29 |
| Piano Roll | 24 → 24 → 28 | 10 · 30 |

El Piano Roll tardó 1188 ms **una** vez, la primera de una sesión. Repetido en frío, 24. No lo cuento como fallo.

### 4.3 De dónde salen los 300 ms

No es la descarga: el código de cada panel tarda entre 5 y 76 ms. Es una regla de React. Cuando una
suspensión ya enseñó su reserva (aquí, nada), React no enseña el contenido hasta 300 ms después:
está escrito en `react-dom` (`globalMostRecentFallbackTime + 300 - now()`) y lo dice su documentación. Comprobado:

| Prueba, en la misma página | Contenido a |
|---|---|
| `lazy` cuyo código tarda 5 ms | 309 ms |
| `lazy` con el código **ya en memoria** | 306 ms |
| Historial, con su módulo ya importado antes | 315 ms |
| Componente directo, sin `lazy` | 4 ms |

Y la solución, con **seis paneles reales** de Orbit montados por el código de [§8.1](#81-precarga-que-de-verdad-quita-la-espera):

| Panel | Hoy | Precargado |
|---|---|---|
| Historial | 317 | **11** |
| Compositor | 308 | **19** |
| LFO | 315 | **16** |
| Exportar | 320 | **19** |
| Colaboración | 317 | **19** |
| Automatización | 318 | **16** |

---

## 5. Fallos: causa y arreglo

«Puente» = arreglo mínimo que se puede hacer ya. La familia de [§7](#7-la-familia) los quita todos de raíz.

### MEN-01 · El menú de sección nunca se ve · valor 5 · S

- **Qué pasa.** Clic derecho en una sección: nada. Igual con Mayús + clic derecho en un clip de audio.
- **Causa.** Los dos abren en `pointerdown` (`SectionLane.tsx:291`, `Playlist.tsx:1847`). El portal se monta a mitad
  de ese mismo evento y se pone a escuchar `pointerdown` en `window` (`MenuPortal.tsx`, segundo efecto). El evento
  sigue subiendo, llega a `window` y lo cierra. Vive 0,7–1,1 ms en producción.
- **Qué se pierde.** Duplicar con sus clips, seleccionar sus clips, color, quitar, borrar con sus clips y borrar
  cerrando el hueco. Ninguna tiene otra puerta. `docs/FEATURES.md:113` las anuncia. (Renombrar sí: doble clic.)
- **Puente.** Una línea: ignorar el clic que ya venía de camino. `if (e.timeStamp < nacido) return;`, con `nacido =
  performance.now()` al montar. **Probado:** sin la línea, el menú muere; con ella, vive, y el siguiente clic fuera lo cierra.

### MEN-02 · Menús que caminan · valor 4 · S

- **Qué pasa.** Junto al borde derecho, el menú se desliza de 4 en 4 px. «⋯» del efecto: 29 posiciones en
  463–482 ms, de x 1756 a 1647, y de 164×62 a 269×44. Con clic derecho, 18 en 283 ms.
- **Causa.** `MenuPortal` mide el ancho con `left` ya puesto. Cerca del borde el menú está estrujado, así que mide menos
  de lo que quiere; se mueve un poco, cabe un poco más, y el `ResizeObserver` repite.
- **Puente.** `.menu-portal { width: max-content; max-width: 420px }`. **Probado:** 1 posición, 0 ms.

### MEN-03 · Menús y paneles que se salen por abajo · valor 4 · S

| Ventana | Zoom | Qué se sale |
|---|---|---|
| 1280×720 | 100 % | Más herramientas, 22 px |
| 1366×768 | 125 % | Más herramientas, **147 px** (4 ventanas inalcanzables); Autotune, 64 px y sin desplazar |
| 1920×1080 | 150 % | Más herramientas, 22 px; «+ Añadir canal», 63 px |

- **Causa.** Dos. El tope es fijo, `calc(100vh - 96px)` (`shell/shell.css:88`), y supone que el menú empieza arriba.
  Y con la interfaz ampliada `100vh` no se corrige: `zoom` agranda el contenido, no la unidad. Lo mismo en
  `widgets/widgets.css:251` y en los 60vh y 80vh de submenús y rack. `docs/FEATURES.md:374` promete «nunca se cortan».
- **Puente.** Calcular el tope al colocar: `maxHeight = innerHeight - top - 8`. En CSS, donde haga falta,
  `100vh / var(--ui-scale)`: la variable ya existe (`theme/ui-scale.ts:113`).

### MEN-04 · «+ Añadir canal» descuadrado · valor 4 · S

- Filas de 72 px, menú de 780 y encima de su propio botón. Solo en el acabado Suave: en Clásico mide 476.
- **Causa.** `html[data-style='soft'] .menu-item { gap: 28px }` (`theme/native.css:60`) gana a `.rack-add-item { gap: 1px }`
  (`editors/rack/rack.css:785`). Esos 28 px separan nombre y atajo en horizontal; aquí la fila es vertical.
- **Puente.** `html[data-style='soft'] .rack-add-item { gap: 1px }`. **Probado:** fila de 45, menú de 510.

### MEN-05 · Esc no cancela el arpegiador ni cierra Riff · valor 4 · S

- `docs/FEATURES.md:94` y la lista de atajos dicen que Esc cancela el arpegiador. Con dos Esc, sigue abierto.
- **Causa.** El Piano Roll tiene dos escuchas de teclado. La primera vacía la selección
  (`PianoRoll.tsx:1529`), React vuelve a pintar a mitad del evento y da de baja la segunda, la del arpegiador (`:1816`), antes de que corra.
  Riff no tiene ninguna: nadie mira Esc por él.
- **Puente.** Mirar `arpOpen` y `riffOpen` en la primera, antes de vaciar la selección. Al cancelar con el botón, devolver el foco (hoy acaba en `<body>`).

### MEN-06 · El clic que cierra también pinta · valor 4 · M

- Con un menú abierto, un clic en la rejilla de la Playlist lo cierra y pinta un clip: 36 → 37.
- **Regla nueva.** Sobre un lienzo o el fondo, el clic solo cierra. Sobre un control, cierra **y** actúa, como hoy. **Probado** en el prototipo.

### MEN-07 · Un menú que no se cierra desde su botón · valor 4 · S

- «⋯», Cadena vocal, Secciones ▾ y Color: el segundo clic lo cierra en `pointerdown` y lo vuelve a abrir en `click`.
- El «+» de efectos y «+ Añadir canal» quedan **encima** de su botón. El segundo clic cae en una entrada
  cualquiera. En la prueba cayó en «Abrir carpeta de plugins…» y abrió una ventana del sistema.
- **Puente.** Guardar qué botón lo abrió y no reabrir si es el mismo. Taparlo se arregla con el volteo de la familia.

### MEN-08 · «auto» + Intro inserta otro efecto · valor 4 · S

- El comentario de `editors/mixer/EffectMenu.tsx:43` pone justo ese ejemplo: «buscar «auto» + Intro». En una pista que Orbit no reconozca como voz por su nombre, inserta Orbit Filter.
- **Causa.** `matches()` (`editors/mixer/effect-groups.ts:76`) solo dice sí o no, con `includes`, y gana el primero en orden de
  familia. `autofilter` contiene «auto». Y «filt» encuentra antes el EQ, por el título «Ecualización y filtro».
- **Arreglo.** Puntuar con lo que ya usa la paleta (`phraseScore` y `wordPrefixScore`, `palette/search.ts`). Probado
  con los datos reales y 19 búsquedas: cambian 4, y las 4 a mejor.

| Escribes | Hoy | Puntuado |
|---|---|---|
| auto | Filter | **Autotune** |
| filt | EQ | **Filter** |
| an | Stereo | **Analizador** |
| c | Comp, Limiter, Gate, EQ | Comp, Crush, Chorus, Convolver |

### MEN-09 · Ventanas desacopladas sin su CSS al arrancar · valor 4 · S

- Si dejaste Stems o Historial fuera y reinicias, salen sin estilo: 20 de 22 clases de Stems y 4 de 20 de Historial. La
  ventana hija solo tiene `index.css`.
- **Causa.** `cloneStyles` copia las hojas **una vez** al abrir (`shell/DetachedWindow.tsx:85`). El CSS de un panel perezoso
  llega después, solo a la principal.
- **Arreglo.** Un `MutationObserver` con `childList` sobre `document.head` que replique cada `<link>` y `<style>` nuevo.
  Y que `restoreDetached` (`state/detached.ts:60`) espere la precarga antes de abrir.

### MEN-10 · El envío del Mixer sale en la otra ventana · valor 3 · S

- `SendMenu` pasa `anchor={null}` (`Mixer.tsx:2056`). Con el Mixer fuera, el menú se abre en la ventana principal. Además, un
  clic en la principal no cierra un menú abierto en la hija.

### MEN-11 · El teclado no entra en los menús · valor 4 · S

- Alt, ↓, Intro y Espacio abren el menú, pero el foco se queda en el botón. ↓↓→ acaba abriendo **Editar**. Solo se entra
  con Tab. Pasa en los 8 menús, en «≡», en Más herramientas, Organizar, grabar y tonalidad.
- **Desde cuándo.** v3.21.0, commit `29ec79d`: el menú se pinta con `visibility: hidden` hasta medirlo, y algo oculto no acepta el
  foco. `docs/FEATURES.md:560` lo da por hecho desde la v2.2.
- **Puente.** Enfocar cuando ya está colocado, o esconderlo con `opacity: 0`. **Probado** quitando el `hidden`: ↓ entra en «Nuevo
  proyecto» y ↓↓→ llega a «Trap», dentro del submenú.

### MEN-20 · Los paneles flotantes · valor 4 · S

- Esc no los cierra si se abrieron con el ratón: `FloatingPanel` solo lo escucha con el foco dentro, y al abrir no lo
  mueve (`widgets/FloatingPanel.tsx`).
- Tapan la paleta: 3999 contra 1200.
- `role="dialog"` sin nombre.

### Otros, menores

- **MEN-21 · Colecciones del Browser.** Botón en y 586, menú en y 981. Esc no lo cierra fuera del campo, y el velo se come el clic siguiente.
- **MEN-28 · Primera fila resaltada con el ratón.** `MenuPortal` enfoca siempre el primer control. Parece elegida sin que nadie la eligiera.
- **MEN-30 · Ayuda «?».** Empuja el editor hacia abajo y Esc no la cierra.
- **MEN-31 · «Abrir reciente» sin recientes.** La fila sale apagada (`shell/menu-model.ts:441`) pero abre un submenú con una raya suelta y «Vaciar la lista»:
  `shell/menu-list.tsx:256` no mira si está apagada.

---

## 6. La plataforma: Popover y anclaje frente al portal

**Todo esto está en la app de hoy**, comprobado con `CSS.supports` y en los prototipos de los objetos: `popover`
(también `hint`), `anchor-name`, `position-area`, `position-try-fallbacks`, `position-visibility`, consultas `anchored`,
`appearance: base-select`, `@starting-style`, `transition-behavior: allow-discrete`, `overlay`, `dialog.closedBy`,
`linear()` y `corner-shape`. No hace falta ninguna dependencia.

| | Portal de hoy | Popover + anclaje CSS |
|---|---|---|
| Quién queda encima | números de z repartidos por 7 sitios; el panel tapa la paleta | la capa superior del navegador, en orden de apertura |
| Dentro de un `<dialog>` | queda debajo e inerte | encima, si se monta dentro del diálogo. Probado |
| Colocar | medir, esconder, `setState`, volver a medir | el navegador, antes de pintar. 1 posición |
| Borde | empujar hacia dentro, tapando el botón | voltear y, si no cabe, acotar y desplazar. Nunca tapa su botón |
| Alto máximo con zoom | `100vh` sale mal | `100%` del hueco real. Probado al 150 % |
| Saber hacia dónde se abrió | no | `@container anchored(fallback: …)`: el origen de la animación sigue al volteo |
| Salida animada | no | `transition … allow-discrete`: 118 ms y fuera del árbol |
| Ventana desacoplada | va al `body` del ancla (bien) | igual. Probado en otra ventana |
| Salirse de la ventana del sistema | no | tampoco. En una ventana pequeña, se acota y se desplaza |
| Código | `MenuPortal`, `FloatingPanel`, `menu-list`, `floating-place`: 785 líneas | se retiran al final |

**Lo que NO se usa, y por qué.**

- `popover="auto"` y `CloseWatcher`. Cierran solos, pero no dejan decidir. Aquí el clic de cierre no puede pintar, Esc no puede llegar al
  editor y un panel tiene que convivir con un menú. Se usa `popover="manual"` y una pila propia de 47 líneas.
- `closedby="any"` en los diálogos: cierra el diálogo a la vez que el menú que tiene encima. Se usa `closedby="closerequest"`.
- `interestfor` para globos: solo vale en botones y enlaces, y las perillas son `div role="slider"`.
- Menús nativos de Electron: pueden salirse de la ventana, pero no llevan tema, ni acrílico, ni filas propias.

**`<select>` con `base-select`.** Sigue siendo el mismo `<select>`, así que se cumple `docs/THEMING.md:134` («los `<select>` siguen
siendo nativos»). Probado sobre los reales de la app, solo con CSS:

| | Nativo | `base-select` |
|---|---|---|
| ↓ con la lista cerrada | **cambia el valor** (Beat → Compás) | abre la lista |
| Espacio, letra, Intro | abre, salta, elige | igual |
| Pulsar, arrastrar, soltar | no comprobado | elige |
| `change` | una vez | una vez |
| Aspecto de la lista | el de Windows | el de los menús de Orbit |
| Ancho cerrado | fijo, el de la opción más larga | **baila** con el valor: de 46 a 71 px. Hay que fijarlo (§7.9) |

---

## 7. La familia

Carpeta: `packages/ui/src/kit/overlay/`, dentro de la `kit/` que propone el informe 03.
**Mecánica, este informe; aspecto, el 03**: materiales, radios, sombras, alturas y muelles son sus tokens. Cuando los dos hablen de
aspecto, manda el suyo.

### 7.1 Qué usar en cada caso

| Pieza | Para qué | Se cierra con | Foco |
|---|---|---|---|
| `Menu` | elegir una acción o marcar algo, desde un botón | elegir, Esc, clic fuera, su botón, Tab, perder la ventana | entra; vuelve al botón |
| `ContextMenu` | lo mismo, en el puntero o con la tecla de menú | igual | igual |
| `Popover` | algo más que una lista: color, envío, cadena vocal, efectos | Esc, clic fuera, su botón | al primer control |
| `Panel` | trabajar con él abierto: Autotune, Escucharme, Arp, Riff, Forma | su aspa, su botón, Esc | al panel, sin atraparlo |
| `PopupButton` | elegir **un valor** de una lista de textos | elegir, Esc, clic fuera | lo lleva el navegador |
| `Dialog` | parar y preguntar, o una hoja entera | sus botones, Esc y, si se permite, el velo | atrapado; vuelve al origen |
| `SearchList` | más de 12 opciones: efectos, paleta, preajustes | la superficie que lo lleva | en el campo |
| globo (`tip`) | decir qué es y con qué tecla | irse, pulsar, teclear | nunca |

Regla corta: **¿acción? menú. ¿Un valor de una lista? `PopupButton`. ¿Más de 12 filas? `SearchList` en un `Popover`. ¿Controles?
`Popover`. ¿Hay que seguir tocando el editor? `Panel`. ¿No puede seguir sin contestar? `Dialog`.**

### 7.2 La API

```ts
// ── Entradas de un menú ─────────────────────────────────────────────────────
export type Icon = ComponentType<{ size?: number }>;
interface Base {
  label: string;
  icon?: Icon;
  detail?: string;               // segunda línea, 11 px
  shortcut?: string;             // «Ctrl+N»: solo en los menús de la barra
  danger?: boolean;              // borrar: último, en rojo, tras una raya
  disabled?: boolean | string;   // texto = el MOTIVO, y se enseña debajo
}
export interface QuickAction { label: string; icon: Icon; on?: boolean; run: () => void; keepOpen?: boolean }
export type MenuEntry =
  | (Base & { kind: 'item'; run: () => void; keepOpen?: boolean })
  | (Base & { kind: 'check' | 'radio'; checked: boolean; run: () => void; keepOpen?: boolean })
  | (Base & { kind: 'submenu'; items: () => MenuEntry[] })
  | { kind: 'actions'; label: string; actions: QuickAction[] }   // fila de botones arriba: silenciar, solo, color, nombre
  | { kind: 'heading'; label: string }
  | { kind: 'separator' }
  | { kind: 'custom'; label: string; render: (close: () => void) => ReactNode };

// ── Abrir un menú: sin estado en el editor ──────────────────────────────────
export type Anchor = Element | { x: number; y: number; within: Element };   // `within` dice en qué ventana
export type CloseReason = 'select' | 'escape' | 'outside' | 'toggle' | 'blur' | 'parent' | 'anchor' | 'program';
/** `bar` agrupa los botones de una barra: pasar el ratón o usar ← → cambia de menú. */
export function menuTrigger(label: string, items: () => MenuEntry[], more?: Partial<OpenMenu> & { bar?: string }): ButtonProps;
export function contextMenu(label: string, items: () => MenuEntry[]): { onContextMenu: MouseEventHandler };
export function openMenu(m: OpenMenu): () => void;               // devuelve cómo cerrarlo
export function MenuHost(): JSX.Element;                          // uno, en App.tsx

// ── Popover y panel ─────────────────────────────────────────────────────────
export function usePopover(): { trigger: ButtonProps; popover: { open: boolean; anchor: Element | null; onClose: (r: CloseReason) => void } };
export function Popover(p: { open: boolean; anchor: Anchor | null; label: string; onClose: (r: CloseReason) => void; children: ReactNode }): JSX.Element;
export function Panel(p: PopoverProps & { memory?: string; escape?: 'inside' | 'always'; title?: ReactNode }): JSX.Element;

// ── Valor, diálogo, lista y globo ───────────────────────────────────────────
export function PopupButton<T extends string | number>(p: { value: T; options: readonly { value: T; label: string }[]; onChange: (v: T) => void; label: string; disabled?: boolean | string; size?: 'sm' | 'md' }): JSX.Element;
export function Dialog(p: { open: boolean; onClose: (r: CloseReason) => void; label: string; size: 'alert' | 'form' | 'page'; dismiss?: 'backdrop' | 'explicit'; children: ReactNode }): JSX.Element;
export function SearchList<T extends SearchRow>(p: { label: string; placeholder: string; items: readonly T[]; onPick: (i: T) => void; empty: string; boost?: ReadonlySet<string>; search?: (items: readonly T[], q: string) => T[]; footer?: ReactNode }): JSX.Element;
export function tip(text: string, keys?: string): { 'data-tip': string; 'data-tip-keys'?: string };

// ── Una vez por ventana: la principal y cada desacoplada ────────────────────
export function installOverlays(view: Window): void;   // clic, Esc, rueda y pérdida de ventana
export function installTips(view: Window): void;
```

Cómo se usa:

```tsx
<button {...menuTrigger(tr('Archivo', 'File'), () => fileMenu(state), { bar: 'principal' })}>{tr('Archivo', 'File')}</button>
<canvas {...contextMenu(tr('Pista', 'Track'), () => trackMenu(track))} />

const fx = usePopover();
<button {...fx.trigger} {...tip(tr('Añadir efecto', 'Add effect'))}>＋</button>
<Popover {...fx.popover} label={tr('Añadir efecto', 'Add effect')}>
  <SearchList items={effects} boost={voice ? VOICE : undefined} onPick={insert} … />
</Popover>
```

- Los menús son **datos**. `shell/transport-menus.ts` y `editors/playlist/clip-actions.ts` ya trabajan así y ya tienen pruebas: se copia su forma.
- Abrir y cerrar un menú **no vuelve a pintar el editor**: el estado vive en `MenuHost`. En el prototipo, 1 pintado del editor en toda la sesión.
  Hoy `Playlist` guarda dos menús en su estado y cada cabecera de pista, tres (`Playlist.tsx:274`, `:276`; `:3219`, `:3221`, `:3287`).

### 7.3 Estados: abierto, cerrándose, cerrado

```
           abrir                    cerrar                 fin de la salida
cerrado ──────────▶ abierto ──────────────▶ cerrándose ──────────────────▶ cerrado
                       ▲                        │
                       └──────── abrir ─────────┘   da la vuelta desde donde iba
```

- **Cada apertura y cada cierre llevan un número de turno.** Un «ya terminé de salir» que llega tarde no cierra lo que se volvió a abrir.
- El fin de la salida lo dice `getAnimations()`, no un temporizador. Con el movimiento apagado no hay animaciones y sale en el acto (probado
  con `data-motion='off'` y con la preferencia de Windows: 1 o 2 fotogramas, sin estados a medias).
- **Al empezar a cerrar** el foco vuelve y la superficie deja de recibir clics. La tecla siguiente ya es del editor.
- Al cambiar de proyecto o borrarse el ancla: cerrar con `anchor`, sin animación.

### 7.4 La pila: quién se cierra

Una escucha de clic y una de Esc **por ventana, puestas al arrancar**. Por eso el clic que abre nunca cierra (MEN-01).

| Pasa esto | Hace esto |
|---|---|
| **Esc** | cierra **una** capa: la de arriba que lo acepte. Menús y popovers, siempre. Panel, con el foco dentro. Arp, Riff y Forma, siempre: cancelan. No llega al editor |
| **Clic en un lienzo o el fondo** | cierra los menús y popovers, y **no hace nada más** |
| **Clic en un botón, campo o perilla** | los cierra y el control actúa, todo en un clic |
| **Clic en el botón que lo abrió** | lo cierra ese botón |
| **Pulsar, arrastrar y soltar** | sobre una fila, la elige. Fuera, cierra sin elegir. En el botón de al lado, deja abierto el suyo |
| **Clic en un panel** | cierra los menús de encima; el panel se queda |
| **Clic en el velo de un diálogo** | primero, el menú que tenga encima. Si no hay, el diálogo (si es `backdrop`) |
| **Rueda fuera del menú** | se ignora: lo que señalaste sigue donde estaba |
| **Perder la ventana** | cierra los menús de esa ventana. Los paneles se quedan |
| **Un `<select>` abierto** | el Esc es suyo |

Dos funciones puras, `escapeCloses` y `pressCloses`, deciden todo esto con datos y se prueban sin navegador.

### 7.5 Colocación y movimiento

**Posición.** Un envoltorio `.ov` se coloca con anclaje CSS y **no lleva transformaciones**. Dentro, `.ov-surface` es la que crece. Así se cumple
el motivo de `docs/THEMING.md:130`: quien mida la caja mide la real.

1. Debajo del botón, alineado a su izquierda, a 4 px.
2. Si no cabe, voltea: arriba, a la izquierda, o las dos.
3. Si tampoco, se acota a lo que haya (nunca menos de 220 px) y se desplaza por dentro.
4. Submenú: a la derecha, subido 6 px para que su primera fila quede a la altura de la que lo abrió. Si no cabe, a la izquierda.
5. Clic derecho: un punto de 0×0 en el puntero hace de ancla.

**Movimiento**, con los números del informe 03:

| | Entra | Sale |
|---|---|---|
| Menú | `scale .9 → 1` desde su esquina, `--spring-snap` en `--t-snap` (340 ms, al 98 % en 163); opacidad en 100 | `scale .97` y opacidad 0, `--t-exit` (120 ms) |
| Popover y panel | igual, desde `.94` | igual |
| Submenú | igual, desde el lado de su fila | igual |
| De un menú de la barra al de al lado | **sin animación** | sin animación |
| Diálogo | `translate` 12 px y `scale .98`; velo 120 ms | 120 ms |

- **Transiciones con `@starting-style`, no `@keyframes`.** Un keyframe no se puede dar la vuelta a la mitad; una transición sí. El
  `menu-in` del apéndice B del 03 se sustituye por esto.
- El origen sigue al volteo con `@container anchored(fallback: …)`. En la esquina de abajo a la derecha, el menú nace de abajo a la derecha. Probado.
- Durante los primeros 100 ms del cristal se ve algo nítido lo de detrás, porque la superficie aún es translúcida. Es normal y no molesta.

### 7.6 Teclado

| Tecla | Menú | Barra (raíz) | `SearchList` |
|---|---|---|---|
| ↓ ↑ | fila siguiente o anterior, dando la vuelta | ↓ abre y entra | mueve la elegida; el foco sigue en el campo |
| → | abre el submenú y entra. En la fila de acciones, botón siguiente | menú de al lado | del texto |
| ← | sale del submenú | menú de al lado | del texto |
| Inicio, Fin | primera y última | — | del texto |
| RePág, AvPág | — | — | de 8 en 8 |
| Intro | elige y cierra | abre y entra | elige |
| Espacio | elige. En casillas, marca **sin cerrar** | abre y entra | del texto |
| letras | salta por el principio del nombre | — | busca |
| Tab | cierra | sale de la barra | — |
| Esc | cierra **un** nivel | cierra y vuelve al botón | cierra |
| Alt | — | entra en la barra (al soltar, como hoy) | — |
| tecla de menú, Mayús+F10 | abre el contextual del elemento con foco | — | — |

- **Tecleo por letra.** Se acumulan durante 700 ms: «ma» va a Master. La misma letra repetida recorre las que empiezan por ella. Sin tildes ni comillas: «a» encuentra «Ámbar» y «v» encuentra «Voz» aunque vaya entre comillas. Hoy solo vale una letra, y solo en la barra.
- **Las filas apagadas sí reciben el foco** con ↓ ↑, como pide el W3C: así se lee su motivo también con el teclado. Intro no hace nada en ellas, y → tampoco: ni abre
  su submenú ni salta al menú de al lado. Hoy se saltan sin decir nada.
- Abierto con ratón, el foco va a la superficie y no se resalta ninguna fila. Abierto con teclado, va a la primera que se pueda usar.
- **La barra no necesita componente propio.** Son botones con el mismo `bar`. Probado: pasar el ratón de «Archivo» a «Ver» deja un solo menú a la vista, a opacidad 1 desde
  el primer fotograma; ← y → dentro del menú pasan al de al lado con el foco en su primera fila; un botón que no es de la barra no lo cambia.

### 7.7 Submenús: el triángulo

Con un submenú abierto, cada movimiento del ratón pregunta: **¿sigue yendo hacia él?** Se alarga la dirección hasta el borde del submenú y se mira a
qué altura lo cruzaría, con 24 px de holgura por arriba y por abajo.

| Constante | Valor | Para qué |
|---|---|---|
| `SUB_OPEN_MS` | 90 | abrir al posarse (0 si ya había otro abierto) |
| `AIM_PAD` | 24 px | holgura del borde |
| `AIM_MIN_STEP` | 3 px | por debajo no hay dirección fiable |
| `AIM_MISSES` | 2 | dos movimientos seguidos fuera = se fue a otra fila |
| `AIM_REST_MS` | 120 | parado sobre otra fila: esa fila manda |

**Por qué no basta un retardo.** El recorrido que hoy falla, de (79, 159) a (328, 272), duró unos 200 ms en la prueba: con los 90 ms de espera del informe 03 se cerraría
igual. Con el triángulo aguanta y elige «Voz sobre beat». Es una función pura de 26 líneas, con 4 pruebas sobre la geometría medida en la app.

### 7.8 Filas, columnas e iconos

- **Una sola columna a la izquierda**, de 16 px. Si alguna fila es casilla o radio, es de marcas. Si no y hay iconos, de iconos. Si no hay nada, no existe.
  El texto pasa de 65 a **41 px**.
- En un grupo, o todas las filas llevan icono o ninguna.
- **Atajos, solo en la barra y en los globos.** En los contextuales, no (lo pide Apple y ya es así hoy).
- **En un contextual, lo que no se puede hacer no sale.** En la barra, sale apagado y con su motivo.
- Submenús de un nivel y de unas 5 filas, salvo listas (recientes, plantillas).
- Borrar, siempre al final, en rojo, tras una raya. Las rayas dobles o sueltas se quitan solas (`tidy`).
- **Cerrar tiene un solo dibujo**, el de las ventanas. Fuera «✕» y «×».

Qué llevaría cada contextual. En *cursiva*, lo que hoy no existe; entre paréntesis, el informe que lo pide:

| Menú | Fila rápida | Entradas |
|---|---|---|
| *Clip de patrón* | silenciar · color · nombre | Abrir en el Piano Roll · *Hacer único* · *Seleccionar iguales* · Dividir en el cursor · Borrar |
| Clip de audio | silenciar · color · nombre | las de hoy (`clip-actions.ts`) · *Separar stems de este clip* · *Limpiar* (06) · Borrar |
| Sección | color · nombre | las 7 de hoy |
| Pista | silenciar · solo · color · nombre | las de hoy, con la paleta y los iconos en un submenú |
| Canal del rack | silenciar · solo · color · nombre | las de hoy, con «Llenar cada…» en un submenú · *Ordenar por tipo* (06) |
| Canal del Mixer | silenciar · solo · color · nombre | las de hoy · *Copiar y pegar cadena* (02) |
| Efecto | encender | *Mover, duplicar, copiar, pegar, reemplazar* (02) · Quitar |
| Perilla | — | las 3 de hoy · *Escribir valor* (02) · *Añadir a macro* (06) |
| *Nota y selección* | — | Acorde · Arpegiador · Strum · Cortar · Humanizar · Cuantizar · Borrar |
| *Sonido del Browser* | favorito | Añadir al rack · A una colección ▸ · *Suena parecido* (06) |
| *Barra de título* | — | Maximizar · Sacar a otra ventana · *Ajustar al contenido* (03) · Ayuda · Cerrar |

**En la rejilla el clic derecho sigue borrando.** Es el gesto de FL y no se toca. FL pone el menú del clip en el icono de su esquina superior izquierda, con clic
izquierdo («can be found at the top-left corner of each Clip. Click to open»). Aquí, igual: un punto de 16 px que aparece al pasar por encima, y la tecla de menú con el clip elegido (MEN-23).

### 7.9 `PopupButton`

- Un `<select>` de verdad con `appearance: base-select`. No es un menú disfrazado: conserva formulario, teclado y lector.
- React solo admite **texto** dentro de `<option>`. Si las opciones llevan color, icono o segunda línea, no es un `PopupButton`: es un `Menu` con radios.
- **Ancho.** Con `base-select` el botón deja de medir la opción más larga. Se fija: `min-inline-size: calc(var(--pb-ch) * 1ch + 34px)`, y el componente calcula `--pb-ch` con las etiquetas. Si no, la barra del Piano Roll baila cada vez que cambias la rejilla.
- La lista no sale de su ventana. En una desacoplada pequeña se acota y se desplaza.
- La migración es casi mecánica: una hoja de CSS viste los 93 de golpe y los componentes se cambian después, archivo por archivo.

### 7.10 `Dialog`

- Sobre `<dialog>` y `showModal()`, como hoy. Un solo velo, un solo aspa, un solo código de foco.
- `dismiss="explicit"` en Inicio y en Nombre **si se escribió algo**: hoy un clic fuera tira lo escrito.
- El foco inicial lo marca `data-autofocus`. En una pregunta que borra, va en «Cancelar».
- La paleta pasa a ser un `Dialog` con `SearchList`, y conserva su propio orden (`searchCommands`).

### 7.11 Globos

Un controlador por ventana, delegado, con un solo `popover="hint"`. Sustituye a los 429 `title`.

- Espera **500 ms**. Al pasar al vecino antes de 300 ms, sale al momento y sin animación.
- Se va al pulsar, teclear o mover la rueda, y no vuelve hasta que sales y entras.
- No sale con un menú abierto ni con un botón del ratón pulsado.
- Dos partes: nombre corto y atajo en gris. Nunca más de dos líneas: las 71 explicaciones largas pasan a la ayuda «?» de la ventana o al `detail` de un menú.
- Probado en botones, en perillas (`div role="slider"`) y en botones **apagados**, donde enseña el motivo.
- **Al quitar un `title` hay que poner `aria-label`** en los 66 botones de [§2.7](#27-lo-demás-del-sistema-que-asoma) (la lista la saca `out/v4/menus/nombres.mjs`). Lo vigila la regla de lint.

### 7.12 Avisos para quien lo construya

Cada uno salió de un fallo real del prototipo:

1. **El foco se pone después de `showPopover()`, y en el mismo componente.** Los efectos de los hijos corren antes, con el popover aún en `display: none`. Es la misma avería que la de la v3.21.
2. El botón del menú necesita `onMouseDown={e => e.preventDefault()}`. Si no, el navegador le devuelve el foco y las flechas no entran.
3. Los eventos de React **suben por los portales**. La capa corta `pointerdown`, `pointermove`, `click`, `keydown`, `wheel` y `contextmenu`; si no, el menú padre cree que son suyos.
4. Al vencer la espera de 120 ms, mira si el puntero ya está en el submenú (`:hover`) antes de cerrarlo.
5. `max-height: 100%` en la regla base **impide el volteo**. Los topes van solo dentro de cada `@position-try`.
6. `.ov` es una columna flexible, o la superficie no se desplaza cuando se acota.
7. **`autoFocus` de React no sirve en un `<dialog>`**: corre antes de `showModal()`, y el navegador enfoca el primer botón, que puede ser «Borrar». Por eso existe `data-autofocus`.
8. El `Tab` nativo del diálogo pasa por `<body>` al dar la vuelta. Cuatro líneas lo evitan.
9. El velo de un `<dialog>` es el propio `<dialog>`: para saber si el clic fue dentro hay que mirar su caja.
10. El panel que se suelta pone `position-area: none` y `position-try-fallbacks: none`; si no, el navegador lo voltea mientras lo arrastras.
11. En el buscador, elige con `pointermove`, no con `pointerenter`: al bajar con el teclado, un ratón quieto roba la selección.
12. Los colores, siempre de tokens. La única capa con `backdrop-filter` es `.ov-surface`: si lo lleva el padre, la animación apaga el desenfoque.

---

## 8. Las ventanas

### 8.1 Precarga que de verdad quita la espera

Precargar el módulo no basta: con `lazy` se esperan los 300 ms igual (§4.3). Hay que **no suspender**. Sustituye a `lazyPanel` en `shell/Workspace.tsx:34`:

```tsx
export function preloadable<K extends string>(load: () => Promise<Record<K, ComponentType>>, name: K) {
  let Panel: ComponentType | null = null;
  let pending: Promise<void> | null = null;
  const preload = () => (pending ??= load().then((m) => { Panel = m[name]; }));
  const Late = lazy(() => preload().then(() => ({ default: Panel! })));
  function Preloadable() {
    // Se decide al MONTAR: cambiar de uno a otro después remontaría el panel y perdería su estado.
    const [Ready] = useState(() => Panel);
    return Ready ? <Ready /> : <Suspense fallback={<WindowSkeleton />}><Late /></Suspense>;
  }
  return Object.assign(Preloadable, { preload });
}
```

Cuándo se precarga:

1. **Al quedarse libre** tras arrancar (`requestIdleCallback`), de una en una, por orden de uso. Las 17 suman unos 319 KB. Nunca mientras suena o se graba.
2. **Al señalar** su botón o su entrada de menú (`pointerenter`): entre señalar y pulsar hay tiempo de sobra.
3. **Antes de restaurar** una ventana desacoplada (MEN-09).

El arranque no se resiente: el código sigue fuera del trozo inicial, que es lo que pidió la auditoría del 17 de diciembre. Si alguien pulsa antes de tiempo, ve un
esqueleto de la ventana, no un hueco.

### 8.2 El resto

- **Entrada y salida**, según el 03: opacidad y 8 px de subida, `--spring-move`; salida de 120 ms. Con `presence` en `InternalWindow.tsx:404`. Sin `scale`: los editores miden su lienzo en cada gesto.
- La ventana que se cierra **deja de recibir clics** en el acto.
- **Ayuda «?»**: pasa a ser un `Popover` desde su botón, o una entrada del botón «más» que propone DIS-13.
- **Editor de canal** abre con `channelEditorId ?? pianoRollChannelId` (MEN-26).
- **Desacopladas**: `installOverlays(child)` e `installTips(child)` en `DetachedWindow.tsx`, al lado de `adoptChildWindow(child)`.

---

## 9. Plan de migración

Cada fase deja la app entera y se puede publicar. Un agente por archivo.

| Fase | Qué | Ítems | Tamaño |
|---|---|---|---|
| **0** | Arreglos puente, sin familia | 01, 02, 03, 04, 05, 08, 11 | S |
| **1** | Ventanas: precarga, esqueleto, CSS en las hijas | 09, 17, 26 | S |
| **2** | Núcleo `kit/overlay/` con sus pruebas, `MenuHost`, `installOverlays` en la principal y en las hijas | 13 | M |
| **3** | CSS de `base-select` para los 93, y `PopupButton` | 14 | M |
| **4** | Menús: barra, botones con menú y contextuales | 06, 07, 10, 12, 15, 16, 27, 28, 31 | L |
| **5** | Popovers y paneles | 20, 21, 22, 25, 30, 32 | M |
| **6** | Diálogos y paleta | 19 | M |
| **7** | Globos: los 429 `title` | 18, 24 | M |
| **8** | Menús que no existían | 23, 29 | M |
| **9** | Borrar lo viejo y encender la regla | 33 | S |

### 9.1 Archivo por archivo

| Archivo | Hoy | Pasa a | Fase |
|---|---|---|---|
| `widgets/MenuPortal.tsx` | portal, medida y cierre | guarda por `timeStamp` (0); se borra al final (9) | 0, 9 |
| `widgets/widgets.css`, `shell/shell.css` | topes con `100vh` | `width: max-content` y topes calculados (0); se borran (9) | 0, 9 |
| `editors/rack/rack.css` | `.rack-add-item` | la regla del `gap` (0); desaparece con la fila nueva (4) | 0, 4 |
| `editors/pianoroll/PianoRoll.tsx` | 2 escuchas de Esc; Arp y Riff pintados dentro; 5 `<select>` | Esc en orden (0); `PopupButton` ×5 (3); `Panel escape="always"` (5) | 0, 3, 5 |
| `editors/mixer/effect-groups.ts`, `EffectMenu.tsx` | filtro por `includes` | puntuado (0); `SearchList` en `Popover` (5) | 0, 5 |
| `shell/menu-list.tsx` | lista, submenús, `MenuButton` | enfoca al colocarse (0); se borra (9) | 0, 9 |
| `shell/Workspace.tsx`, `shell/InternalWindow.tsx` | `lazyPanel`, `fallback={null}`, sin salida | `preloadable`, `WindowSkeleton`, `presence` | 1 |
| `shell/DetachedWindow.tsx`, `state/detached.ts` | CSS copiado una vez | observador, precarga e `installOverlays(child)` | 1, 2 |
| `editors/channel/ChannelEditor.tsx` | frase vacía | canal en uso | 1 |
| `App.tsx` | — | `<MenuHost />`, `installOverlays(window)`, `installTips(window)` | 2, 7 |
| los 33 de [§2.6](#26-select-del-sistema-93-en-33-archivos) | `<select>` | `PopupButton`; primero Playlist, Piano Roll, Mixer y Browser, que se ven siempre | 3 |
| `shell/menu-model.ts` | `MenuItem` | `MenuEntry`, con un adaptador de 15 líneas para no tocar las 715 a la vez | 4 |
| `shell/MenuBar.tsx` | 8 menús y «≡» | `menuTrigger` con `bar: 'principal'`, el mismo en Más herramientas, Organizar, grabar y tonalidad: se pasa de uno a otro con el ratón | 4 |
| `shell/StudioNavigation.tsx`, `shell/RecordMenu.tsx`, `shell/transport-menus.ts` | `MenuButton` ×4 | `menuTrigger` | 4 |
| `widgets/ParamMenu.tsx`, `Knob.tsx`, `Fader.tsx` | `ParamMenu` ×2 | `contextMenu`; las entradas, a una función pura | 4 |
| `editors/rack/ChannelRack.tsx` | `MenuPortal` ×5 | `contextMenu` (patrón, canal), `menuTrigger` (bus), `Popover` (añadir canal, vista de plugin) | 4, 5 |
| `editors/playlist/Playlist.tsx` | `MenuPortal` ×3, `TrackMenu` ×3 | `contextMenu` (pista, clip), `menuTrigger` (Clip ▾, tomas), `Popover` (color) | 4, 5 |
| `editors/playlist/SectionLane.tsx` | `MenuPortal` ×2 | `contextMenu` (sección), `menuTrigger` (Secciones ▾) | 4 |
| `editors/mixer/Mixer.tsx` | `FloatingMenu` ×4, `SendMenu`, `FloatingPanel` | `contextMenu` (canal, efecto), `Popover` (efectos, envío, cadena vocal), `Panel` (Autotune) | 4, 5 |
| `editors/channel/FxTab.tsx` | `MenuPortal`, `FloatingPanel` | `Popover` con la misma lista que el Mixer, `Panel` | 5 |
| `editors/live/LiveView.tsx`, `editors/prisma/PrismaPanel.tsx` | `MenuPortal` | `contextMenu`; `menuTrigger` con radios | 4 |
| `browser/Browser.tsx` | `CollectionMenu` y velo | submenú de casillas en el contextual del sonido, y `Popover` desde «＋» | 5, 8 |
| `monitor/MonitorPanel.tsx` | `FloatingPanel` ×2 | `Panel` ×2 | 5 |
| `editors/pianoroll/ArpDialog.tsx`, `RiffDialog.tsx`, `editors/automation/ShapeDialog.tsx` | cajas dentro del editor | cuerpo de un `Panel`; el contenido no cambia | 5 |
| los 7 archivos con `<input type="color">` | 10 selectores del sistema | un `ColorPopover`: paleta, hex y, al final, el del sistema. Sale de `ColorPicker` (`Playlist.tsx:3103`) | 5 |
| `shell/{About,Shortcuts,Name,Confirm,Start}Dialog.tsx`, `StudioGuide.tsx` | 6 `<dialog>` con el mismo código repetido | `Dialog`; `askName` y `askConfirm` no cambian de firma | 6 |
| `palette/CommandPalette.tsx` | `div` con z 1200 | `Dialog` + `SearchList` con `searchCommands` | 6 |
| los `.tsx` con `title=` | 429 globos del sistema | `tip()` y `aria-label`; empezar por Playlist 42, Mixer 34, Rack 32, Browser 30 y Piano Roll 23 | 7 |
| `widgets/FloatingPanel.tsx`, `floating-place.ts`, `menu-keys.ts`, `effect-menu.css` | — | se borran | 9 |
| `theme/tokens.css` | `--z-menu`, `--z-palette`, `--z-context-menu`, `--z-portal` | se borran: el orden lo pone la capa superior | 9 |

### 9.2 Pruebas que cambian

| Prueba (`packages/ui/test/`) | Qué fija hoy | Qué hacer |
|---|---|---|
| `lazy-panels` (3) | el texto `<Suspense fallback={null}>` y 17 líneas `lazyPanel(` | pasa a exigir `preloadable(` y el esqueleto |
| `floating-place` (10), `menu-portal-keys` (5) | funciones y archivo que se borran | se sustituyen por las de `presence`, `stack`, `aim`, `typeahead` y `entries` (11, ya escritas) |
| `type-scale` (10) | `zIndex: MENU_Z_VAR` y `--z-portal` | se quita ese par de casos |
| `textos-en-espanol-g4` (8) | una línea literal de `menu-list.tsx` | mirar `kit/overlay/Menu.tsx` |
| `autotune-channel` (11) | `<FloatingPanel … memoryKey="autotune"` | `<Panel … memory="autotune"` |
| `rack-add-menu` (5), `effect-groups` (10) | texto de `ChannelRack.tsx`, `Mixer.tsx` y `FxTab.tsx` | al día; añadir «auto» → Autotune y «filt» → Filter |
| `playlist-clip-menu` (8), `transport-menus` (17), `menu-model` (23) | entradas como datos | siguen: son el molde. Solo cambia el tipo |
| `confirm-dialog` (8), `name-dialog` (13), `shape-dialog` (9) | contratos de los diálogos | siguen, salvo lo que lea el `.tsx` |

Pruebas nuevas, sin navegador: `rank`, `menuTrigger` (que alterna), el adaptador `MenuItem → MenuEntry`, que cada contextual acabe en «Borrar» si lo tiene, y que ningún menú deje rayas sueltas.

### 9.3 La regla que evita volver atrás (MEN-33)

En `tools/eslint/`, `orbit/one-overlay`: fuera de `kit/overlay/` no se permite `<select>`, `title=` en una etiqueta HTML, `createPortal` hacia `body`, `showModal()`, ni un `<button>` sin
texto y sin `aria-label`. Empieza como **aviso con tope** (93, 429…) que solo puede bajar, y pasa a error al llegar a cero.

### 9.4 Documentación

`docs/THEMING.md:130` y `:134` (movimiento y `<select>`), `docs/FEATURES.md:94`, `:113`, `:374`, `:536` y `:560`, y una sección «Menús, popovers y diálogos» en `docs/ARCHITECTURE.md` con la tabla de §7.1.

---

## 10. Ítems

Valor: 5 = se nota en cada sesión. «Existe» dice cuánto hay ya.

| Id | Título | Tipo | Valor | Esf. | Existe |
|---|---|---|---|---|---|
| MEN-01 | El menú de sección y el de Mayús + clic derecho nunca se ven | fallo | 5 | S | no |
| MEN-02 | Menús que caminan junto al borde derecho | fallo | 4 | S | no |
| MEN-03 | Menús y paneles que se salen por abajo con poca pantalla o con zoom | fallo | 4 | S | parcial |
| MEN-04 | «+ Añadir canal» descuadrado y encima de su botón | fallo | 4 | S | no |
| MEN-05 | Esc no cancela el arpegiador ni cierra Riff | fallo | 4 | S | no |
| MEN-06 | El clic que cierra un menú pinta un clip | fallo | 4 | M | no |
| MEN-07 | Menús que no se cierran desde su botón | fallo | 4 | S | parcial |
| MEN-08 | «auto» + Intro inserta Filter, y «filt», el EQ | fallo | 4 | S | parcial |
| MEN-09 | Ventanas desacopladas sin CSS al arrancar | fallo | 4 | S | no |
| MEN-10 | El menú de envío sale en la otra ventana | fallo | 3 | S | no |
| MEN-11 | El teclado no entra en los menús desde la v3.21 | fallo | 4 | S | parcial |
| MEN-12 | Submenús con triángulo de seguridad | mejora | 4 | M | no |
| MEN-13 | Una sola familia de superficies en `kit/overlay/` | diseño | 5 | L | parcial |
| MEN-14 | Los 93 `<select>` con la lista de Orbit | tecnología | 5 | M | no |
| MEN-15 | Una sola columna a la izquierda: de 65 a 41 px | diseño | 5 | S | no |
| MEN-16 | Todo nace de su botón y se va en 120 ms | diseño | 5 | M | parcial |
| MEN-17 | Ventanas llenas desde el primer fotograma | mejora | 5 | S | no |
| MEN-18 | Globos propios, con atajo, en lugar de 429 `title` | diseño | 4 | M | no |
| MEN-19 | Un solo diálogo, y la paleta dentro de él | diseño | 4 | M | parcial |
| MEN-20 | Paneles: Esc, nombre, foco y su sitio en la pila | fallo | 4 | S | parcial |
| MEN-21 | Colecciones del Browser, junto a su botón | fallo | 3 | S | no |
| MEN-22 | Arpegiador, Riff y Forma como paneles que se mueven | mejora | 3 | M | parcial |
| MEN-23 | Menú en cada clip de patrón y en las notas | función | 4 | M | parcial |
| MEN-24 | Un icono por cosa, un nombre por cosa y atajos en su sitio | diseño | 3 | M | parcial |
| MEN-25 | Un selector de color para los diez sitios | diseño | 3 | M | parcial |
| MEN-26 | El Editor de canal abre con el canal en uso | mejora | 3 | S | no |
| MEN-27 | Abrir al pulsar, arrastrar y soltar, y pasar de menú en menú | mejora | 4 | S | parcial |
| MEN-28 | Primera fila resaltada sin que nadie la elija | fallo | 2 | S | no |
| MEN-29 | Clic derecho donde hoy no pasa nada | función | 3 | M | no |
| MEN-30 | La ayuda «?» no empuja el editor y se va con Esc | mejora | 2 | S | parcial |
| MEN-31 | «Abrir reciente» vacío abre un submenú con una raya suelta | fallo | 2 | S | no |
| MEN-32 | Una lista con buscador para efectos, canales, paleta y preajustes | mejora | 4 | M | parcial |
| MEN-33 | Regla de lint y tope que solo baja | tecnología | 3 | S | no |

---

## 11. Cómo encaja con los otros informes

- **03 · Diseño.** DIS-07 (un solo menú) = MEN-12, 13, 15, 16 y 27. DIS-08 (Esc) = MEN-20 y 05. DIS-10 (selector) = MEN-14. DIS-16 (salidas) = MEN-16. DIS-27 (iconos) = MEN-24.
  DIS-36 (un velo) = MEN-19. **Se hacen una vez.** Tres ajustes a lo que dice:
  - `kit/presence.ts` y `kit/overlay-stack.ts` son `kit/overlay/presence.ts` y `kit/overlay/stack.ts`.
  - Los 90 ms de tolerancia del submenú no bastan: hace falta el triángulo (§7.7).
  - El `@keyframes menu-in` se cambia por una transición, que se puede dar la vuelta.
- **02 · Plugins.** La ventana de plugin (PLG-11) lleva su propio almacén, pero sus menús, su lista de preajustes y su Esc usan esta familia. Su banda de z (100–111) vale: los menús van en la capa
  superior y siempre quedan encima. PLG-30 (iconos, recientes y favoritos en «+») se construye sobre `SearchList`, con el orden de MEN-08. El Autotune es un `Panel` hasta que exista esa ventana (PLG-31).
- **06 · Productores.** Sus entradas nuevas (menú del paso, de la toma, de una palabra; «Añadir a macro», «Suena parecido», «Crear rumble», «Agacharse con Kick») necesitan la fase 4. Van después.

**Decisiones que conviene confirmar**, con lo que haría si nadie dice otra cosa:

1. Con un menú abierto, el clic en la rejilla solo cierra. No pinta ni borra.
2. Con un menú abierto, la rueda no mueve el lienzo.
3. El clic derecho en la rejilla **sigue borrando**. El menú del clip va en un punto de su esquina, como en FL.
4. Los atajos se enseñan en la barra y en los globos, no en los contextuales.

---

## 12. No comprobado

- **Una ventana desacoplada de verdad.** Se probó en un `iframe` con el mismo código, para no abrir nada en el escritorio.
- **La lista abierta de un `<select>` nativo**: es una ventana del sistema y no sale en las capturas.
- **En producción** no repetí MEN-06 y MEN-11. El código es el mismo; se midieron en desarrollo.
- Los menús de **tomas** y de **vista de un plugin JS**: no los abrí. Los leí.
- Las **pestañas del Editor de automatización**.
- **Un lector de pantalla real.** Comprobé roles, nombres y foco, no la voz.
- **El coste en la tarjeta gráfica** del desenfoque mientras el menú crece. La instancia no tiene ventana. Hay que medirlo sonando.
- **Pantallas de densidad alta** y Windows al 125 y 150 %. Probé el zoom de Orbit.
- **La fila de «acciones rápidas» con muchos nombres largos** en inglés: solo con cuatro palabras cortas.
- `preloadable()` se probó con seis paneles reales montados aparte, no dentro de `InternalWindow`.
- **Alt** para entrar en la barra y el botón «≡» no están en el prototipo: se conserva la regla de hoy (entra al soltar la tecla).

---

## 13. Fuentes

- Apple HIG: [menús](https://developer.apple.com/design/human-interface-guidelines/menus) (iconos con motivo, en todo el grupo o en ninguno; submenús de un nivel y unas 5 filas) ·
  [contextuales](https://developer.apple.com/design/human-interface-guidelines/context-menus) (esconder lo que no se puede; atajos solo en los menús principales) ·
  [botones de valor](https://developer.apple.com/design/human-interface-guidelines/pop-up-buttons) ·
  [popovers](https://developer.apple.com/design/human-interface-guidelines/popovers) (cerrar uno y abrir otro con un solo clic; separarlos al arrastrar; no tapar lo que los abrió).
- React, [Suspense](https://react.dev/reference/react/Suspense): «React reveals suspended content at most once every 300ms, measured from the last reveal».
- FL Studio, [Playlist](https://www.image-line.com/fl-studio-learning/fl-studio-online-manual/html/playlist.htm): el clic derecho borra; el menú del clip está en el icono de su esquina superior izquierda.
- Triángulo de los submenús: [React Aria](https://react-aria.adobe.com/blog/creating-a-pointer-friendly-submenu-experience) (cierran tras dos movimientos fallidos seguidos y dan 15° de holgura; un retardo solo hace lento bajar por la lista) ·
  [Smashing Magazine](https://www.smashingmagazine.com/2023/08/better-context-menus-safe-triangles/).
- W3C, [patrón de barra de menús](https://www.w3.org/WAI/ARIA/apg/patterns/menubar/): teclas y roles. «Disabled menu items are focusable but cannot be activated».
- Chrome, [select personalizable](https://developer.chrome.com/blog/a-customizable-select).
- MDN: [Popover API](https://developer.mozilla.org/en-US/docs/Web/API/Popover_API/Using) ·
  [alternativas de posición](https://developer.mozilla.org/en-US/docs/Web/CSS/CSS_anchor_positioning/Try_options_hiding) ·
  [consultas de contenedor anclado](https://developer.mozilla.org/en-US/docs/Web/CSS/Guides/Anchor_positioning/Anchored_container_queries) ·
  [`interestfor`](https://developer.mozilla.org/en-US/docs/Web/API/Popover_API/Using_interest_invokers).
- Ableton, [pulsar, arrastrar y soltar en menús](https://forum.ableton.com/viewtopic.php?p=849513).

---

## Apéndice: el núcleo probado

Lo que conviene copiar tal cual, porque aquí es donde se rompe. `Menu`, `api`, `Popover`, `Dialog`, `SearchList`, `rank` y `tip` están enteros en `out/v4/menus/overlay/`; si esa carpeta
ya no está, §7 basta para rehacerlos. Los nombres de los tiempos son los del informe 03.

### `presence.ts`

```ts
export type Phase = 'closed' | 'open' | 'closing';
export interface Presence { phase: Phase; turn: number }
export type PresenceEvent = { type: 'open' } | { type: 'close' } | { type: 'exited'; turn: number };
export const CLOSED: Presence = { phase: 'closed', turn: 0 };
export type CloseReason = 'select' | 'escape' | 'outside' | 'toggle' | 'blur' | 'parent' | 'anchor' | 'program';

export function presence(state: Presence, event: PresenceEvent): Presence {
  switch (event.type) {
    case 'open':
      return state.phase === 'open' ? state : { phase: 'open', turn: state.turn + 1 };
    case 'close':
      return state.phase === 'open' ? { phase: 'closing', turn: state.turn + 1 } : state;
    case 'exited':
      return state.phase === 'closing' && event.turn === state.turn ? { phase: 'closed', turn: state.turn } : state;
  }
}
```

### `stack.ts`

```ts
export type OverlayKind = 'menu' | 'popover' | 'panel' | 'dialog';
export interface Layer {
  id: number;
  kind: OverlayKind;
  parent: number | null;                      // el menú del que cuelga un submenú
  escape: 'always' | 'inside' | 'never';      // inside: solo con el foco dentro
  outside: boolean;                           // un clic fuera lo cierra
}
export interface Hit {
  inside: number | null;                      // capa donde cayó el clic
  trigger: number | null;                     // capa cuyo botón lo recibió: la alterna su botón, no la pila
  on: 'canvas' | 'control';
}
export interface Verdict { close: number[]; consume: boolean }
const NOTHING: Verdict = { close: [], consume: false };

/** Esc cierra UNA capa: la de más arriba que lo acepte. */
export function escapeCloses(stack: readonly Layer[], focus: number | null): number | null {
  for (let i = stack.length - 1; i >= 0; i--) {
    const layer = stack[i]!;
    if (layer.escape === 'always' || (layer.escape === 'inside' && layer.id === focus)) return layer.id;
  }
  return null;
}

export function pressCloses(stack: readonly Layer[], hit: Hit): Verdict {
  if (hit.inside !== null) {
    const at = stack.findIndex((l) => l.id === hit.inside);
    const layer = stack[at];
    if (!layer || layer.kind === 'menu') return NOTHING;
    return { close: stack.slice(at + 1).filter((l) => l.outside).map((l) => l.id).reverse(), consume: false };
  }
  // Un diálogo es una frontera: el velo cierra lo que tenga encima y, si no hay nada, el diálogo.
  const wall = stack.map((l) => l.kind).lastIndexOf('dialog');
  const above = stack.slice(wall + 1).filter((l) => l.outside && l.id !== hit.trigger).map((l) => l.id).reverse();
  const close = above.length === 0 && wall >= 0 && stack[wall]!.outside ? [stack[wall]!.id] : above;
  return { close, consume: close.length > 0 && hit.on === 'canvas' && hit.trigger === null };
}
```

### `aim.ts`

```ts
export interface Box { left: number; top: number; right: number; bottom: number }
export interface Aim { x: number; y: number; misses: number }
export const AIM_PAD = 24;
export const AIM_MIN_STEP = 3;
export const AIM_MISSES = 2;
export const AIM_REST_MS = 120;

/** ¿El puntero va hacia el submenú abierto? */
export function aim(prev: Aim, x: number, y: number, target: Box): { next: Aim; hold: boolean } {
  const dx = x - prev.x;
  const dy = y - prev.y;
  if (Math.abs(dx) + Math.abs(dy) < AIM_MIN_STEP) return { next: prev, hold: prev.misses < AIM_MISSES };
  const edge = target.left >= prev.x ? target.left : target.right;
  const run = edge - prev.x;
  let ok = false;
  if (run !== 0 && Math.sign(dx) === Math.sign(run)) {
    const at = prev.y + (dy / dx) * run;      // altura a la que cruzaría el borde
    ok = at >= target.top - AIM_PAD && at <= target.bottom + AIM_PAD;
  }
  const misses = ok ? 0 : prev.misses + 1;
  return { next: { x, y, misses }, hold: misses < AIM_MISSES };
}
```

### `typeahead.ts`

```ts
export const TYPEAHEAD_MS = 700;
export const fold = (s: string): string =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/^[^\p{L}\p{N}]+/u, '').toLowerCase();

/** `labels[i] === null` = separador o cabecera. Devuelve el índice, o -1. */
export function typeahead(labels: readonly (string | null)[], from: number, buffer: string): number {
  const text = fold(buffer);
  if (text === '' || labels.length === 0) return -1;
  const same = [...text].every((c) => c === text[0]);
  const needle = same ? text[0]! : text;
  const start = same ? from + 1 : Math.max(0, from);   // una letra: DESPUÉS de la actual
  for (let n = 0; n < labels.length; n++) {
    const i = (((start + n) % labels.length) + labels.length) % labels.length;
    const label = labels[i];
    if (label != null && fold(label).startsWith(needle)) return i;
  }
  return -1;
}
```

### `host.ts`: las escuchas, una vez por ventana

```ts
import { escapeCloses, pressCloses, type Hit, type Layer } from './stack';
import type { CloseReason } from './presence';

export interface Live extends Layer { el: HTMLElement; trigger: Element | null; close: (reason: CloseReason) => void }
const live: Live[] = [];
let ids = 0;
export const nextId = (): number => ++ids;
export const menuIsOpen = (): boolean => live.some((l) => l.kind === 'menu');   // para los globos
export function push(layer: Live): () => void {
  live.push(layer);
  return () => { const at = live.indexOf(layer); if (at >= 0) live.splice(at, 1); };
}
export const isOpenFrom = (trigger: Element): Live | undefined => live.find((l) => l.trigger === trigger);

const CONTROL = 'button,a,input,select,textarea,label,summary,option,[role=button],[role=slider],[role=tab],[role=switch],[role=menuitem],[contenteditable]';

function hitOf(e: PointerEvent): Hit {
  const path = e.composedPath() as Node[];
  // El velo de un <dialog> es el propio <dialog>: dentro es dentro de su CAJA.
  const within = (l: Live) => {
    if (!path.includes(l.el)) return false;
    if (l.kind !== 'dialog' || path[0] !== l.el) return true;
    const r = l.el.getBoundingClientRect();
    return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
  };
  const el = path.find((n) => n.nodeType === 1) as Element | undefined;
  return {
    inside: [...live].reverse().find(within)?.id ?? null,
    trigger: live.find((l) => l.trigger !== null && path.includes(l.trigger))?.id ?? null,
    on: el && el.tagName !== 'CANVAS' && el.closest(CONTROL) ? 'control' : 'canvas',
  };
}

/** Se come el gesto entero (soltar, clic, clic derecho), no solo el pointerdown. */
function swallow(view: Window, e: PointerEvent): void {
  const stop = (x: Event) => { x.preventDefault(); x.stopImmediatePropagation(); };
  stop(e);
  const rest = ['mousedown', 'mouseup', 'click', 'auxclick', 'contextmenu', 'dblclick'] as const;
  for (const t of rest) view.addEventListener(t, stop, true);
  const end = (x: Event) => {
    stop(x);
    view.removeEventListener('pointerup', end, true);
    view.removeEventListener('pointercancel', end, true);
    view.setTimeout(() => { for (const t of rest) view.removeEventListener(t, stop, true); }, 30);
  };
  view.addEventListener('pointerup', end, true);
  view.addEventListener('pointercancel', end, true);
}

const seen = new WeakSet<Window>();
export function installOverlays(view: Window): void {
  if (seen.has(view)) return;
  seen.add(view);
  view.addEventListener('pointerdown', (e) => {
    if (live.length === 0) return;
    const verdict = pressCloses(live, hitOf(e));
    for (const id of verdict.close) live.find((l) => l.id === id)?.close('outside');
    if (verdict.consume) swallow(view, e);
  }, true);
  view.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || live.length === 0 || e.isComposing || view.document.querySelector('select:open')) return;
    const focus = [...live].reverse().find((l) => l.el.contains(l.el.ownerDocument.activeElement))?.id ?? null;
    const id = escapeCloses(live, focus);
    if (id === null) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    live.find((l) => l.id === id)!.close('escape');
  }, true);
  view.addEventListener('blur', () => {
    for (const l of [...live].reverse()) if (l.kind === 'menu' && l.el.ownerDocument.defaultView === view) l.close('blur');
  });
  view.addEventListener('wheel', (e) => {
    if (!live.some((l) => l.kind === 'menu') || live.some((l) => (e.composedPath() as Node[]).includes(l.el))) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  }, { capture: true, passive: false });
}
```

### `Overlay.tsx`: el único sitio que toca la plataforma

```tsx
import { useLayoutEffect, useReducer, useRef, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { CLOSED, presence, type CloseReason } from './presence';
import { nextId, push } from './host';
import type { OverlayKind } from './stack';

export type Anchor = Element | { x: number; y: number; within: Element };
export type Placement = 'below' | 'beside' | 'pointer';
export interface OverlayProps {
  open: boolean;
  onClose: (reason: CloseReason) => void;
  anchor: Anchor | null;
  label: string;
  kind: OverlayKind;
  placement?: Placement;
  role?: 'menu' | 'dialog' | 'listbox';
  parent?: number | null;
  escape?: 'always' | 'inside' | 'never';
  outside?: boolean;
  focus?: 'surface' | 'first' | 'none';            // ratón · teclado · submenú con el ratón
  instant?: boolean;                               // de un menú de la barra al de al lado
  className?: string;
  at?: { x: number; y: number } | null;            // panel arrastrado: ya no sigue a su botón
  onGone?: () => void;                             // terminó la salida y ya no está en el árbol
  children: ReactNode | ((id: number) => ReactNode);
}
const isPoint = (a: Anchor): a is { x: number; y: number; within: Element } => 'x' in a && 'within' in a;

export function Overlay(props: OverlayProps) {
  const [state, send] = useReducer(presence, CLOSED);
  useLayoutEffect(() => send({ type: props.open ? 'open' : 'close' }), [props.open]);
  // Mientras se va, se sigue pintando lo último que hubo: el dueño ya puede haber borrado sus datos.
  const last = useRef(props);
  if (props.open) last.current = props;
  const shown = last.current;
  if (state.phase === 'closed' || !shown.anchor) return null;
  return (
    <Surface
      {...shown}
      anchor={shown.anchor}
      closing={state.phase === 'closing'}
      turn={state.turn}
      onExited={(turn) => { send({ type: 'exited', turn }); last.current.onGone?.(); }}
    />
  );
}

interface SurfaceProps extends OverlayProps {
  anchor: Anchor;
  closing: boolean;
  turn: number;
  onExited: (turn: number) => void;
}
function Surface(p: SurfaceProps) {
  const { anchor, closing, turn, kind, placement = 'below', focus = 'surface', at } = p;
  const box = useRef<HTMLDivElement>(null);
  const spot = useRef<HTMLSpanElement>(null);
  const back = useRef<Element | null>(null);
  const id = useRef(0);
  if (id.current === 0) id.current = nextId();
  const latest = useRef(p);
  latest.current = p;
  const near = isPoint(anchor) ? anchor.within : anchor;
  // Dentro de un diálogo abierto se monta EN él: fuera quedaría inerte.
  const host = near.closest('dialog[open]') ?? near.ownerDocument.body;

  useLayoutEffect(() => {
    const el = box.current!;
    if (!closing) {
      if (!el.matches(':popover-open')) {
        back.current = el.ownerDocument.activeElement;
        // `source` es el ancla de CSS: ni nombres ni ids. TypeScript aún no conoce la opción.
        const source = (isPoint(anchor) ? spot.current! : anchor) as HTMLElement;
        (el as unknown as { showPopover: (o: { source: HTMLElement }) => void }).showPopover({ source });
        // DESPUÉS de enseñarla: oculta no acepta el foco.
        const first = '[data-i]:not([aria-disabled]),input,button';
        if (focus === 'first') el.querySelector<HTMLElement>(first)?.focus({ preventScroll: true });
        else if (focus === 'surface') (el.querySelector<HTMLElement>('[data-root]') ?? (el.firstElementChild as HTMLElement)).focus({ preventScroll: true });
      }
      return push({
        id: id.current, kind, parent: p.parent ?? null, escape: p.escape ?? 'always', outside: p.outside ?? true,
        el, trigger: isPoint(anchor) ? null : anchor, close: (reason) => latest.current.onClose(reason),
      });
    }
    // El foco vuelve al EMPEZAR a cerrar: la siguiente tecla ya es del editor.
    if (el.contains(el.ownerDocument.activeElement)) (back.current as HTMLElement | null)?.focus?.({ preventScroll: true });
    if (el.matches(':popover-open')) el.hidePopover();
    let alive = true;
    void Promise.allSettled(el.getAnimations({ subtree: true }).map((a) => a.finished))
      .then(() => { if (alive) latest.current.onExited(turn); });
    return () => { alive = false; };
    // Solo al abrir y al cerrar: lo demás se lee de `latest`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [closing, turn]);

  // Los eventos de React suben por los portales: sin esto, el editor y el menú padre los creen suyos.
  const stop = (e: { stopPropagation: () => void }) => e.stopPropagation();
  const loose = at ? ({ positionArea: 'none', positionTryFallbacks: 'none', margin: 0, left: at.x, top: at.y } as CSSProperties) : undefined;
  return createPortal(
    <>
      {isPoint(anchor) && <span ref={spot} className="ov-spot" style={{ left: anchor.x, top: anchor.y }} />}
      <div
        ref={box} popover="manual" className="ov" style={loose}
        data-kind={kind} data-placement={placement} data-instant={p.instant || undefined}
        onPointerDown={stop} onPointerUp={stop} onPointerMove={stop} onClick={stop} onDoubleClick={stop} onWheel={stop} onKeyDown={stop}
        onContextMenu={(e) => { e.preventDefault(); stop(e); }}
      >
        <div className={`ov-surface ${p.className ?? ''}`} role={p.role ?? 'menu'} aria-label={p.label} tabIndex={-1}>
          {typeof p.children === 'function' ? p.children(id.current) : p.children}
        </div>
      </div>
    </>,
    host,
  );
}
```

### `overlay.css`: la mecánica

El aspecto (`.mat`, filas, letra) es del 03. Aquí, solo dónde se pone y cómo entra y sale.

```css
.ov-spot { position: fixed; width: 0; height: 0; pointer-events: none; }
.ov {
  position: fixed; inset: auto; margin: 4px 0; padding: 0; border: 0; background: none; overflow: visible;
  width: max-content; height: auto;
  container-type: anchored; position-visibility: always;
  position-area: bottom span-right;
  /* Sin topes de tamaño AQUÍ: impedirían el volteo. Van en cada @position-try. */
  position-try-fallbacks: flip-block, flip-inline, flip-block flip-inline, --ov-abajo, --ov-arriba, --ov-izquierda, --ov-derecha, --ov-todo;
  transition: display var(--t-exit) allow-discrete, overlay var(--t-exit) allow-discrete;
}
.ov:popover-open { display: flex; flex-direction: column; }
.ov:not(:popover-open) { pointer-events: none; }
.ov[data-placement='pointer'] { margin: 1px 0; }
.ov[data-placement='beside'] {
  margin: -6px 0 0; position-area: right span-bottom;
  position-try-fallbacks: flip-inline, flip-block, flip-inline flip-block, --ov-izquierda, --ov-derecha, --ov-todo;
}
@position-try --ov-abajo { position-area: bottom span-right; margin: 4px 0; max-height: calc(100% - 8px); min-height: 220px; }
@position-try --ov-arriba { position-area: top span-right; margin: 4px 0; max-height: calc(100% - 8px); min-height: 220px; }
@position-try --ov-izquierda { position-area: span-all left; margin: 4px; max-height: calc(100% - 8px); }
@position-try --ov-derecha { position-area: span-all right; margin: 4px; max-height: calc(100% - 8px); }
@position-try --ov-todo { position-area: span-all; margin: 4px; max-height: calc(100% - 8px); }

.ov-surface {
  box-sizing: border-box; flex: 0 1 auto; min-height: 0; max-width: 420px;
  overflow: auto; overscroll-behavior: contain; outline: 0;
  transform-origin: 16px 0; opacity: 0; scale: .97;
  transition: opacity var(--t-exit) var(--ease-exit), scale var(--t-exit) var(--ease-exit);
}
.ov:popover-open > .ov-surface { opacity: 1; scale: none; transition: opacity 100ms linear, scale var(--t-snap) var(--spring-snap); }
.ov:is([data-kind='popover'], [data-kind='panel']):popover-open > .ov-surface { --from: .94; }
@starting-style { .ov:popover-open > .ov-surface { opacity: 0; scale: var(--from, .9); } }
.ov[data-instant], .ov[data-instant] > .ov-surface, .ov[data-instant]:popover-open > .ov-surface { transition: none; }

/* La animación nace del lado que toca al botón, también cuando se volteó. */
.ov[data-placement='beside'] > .ov-surface { transform-origin: 0 16px; }
@container anchored(fallback: flip-block) { .ov-surface { transform-origin: 16px 100%; } }
@container anchored(fallback: flip-inline) { .ov-surface { transform-origin: calc(100% - 16px) 0; } }
@container anchored(fallback: flip-block flip-inline) { .ov-surface { transform-origin: calc(100% - 16px) 100%; } }

/* Una columna de 16 px, o ninguna. */
.ov-row { display: grid; grid-template-columns: 1fr auto; align-items: center; gap: 10px; min-height: 28px; padding: 3px 10px 3px 9px; }
.ov-list:not([data-lead='none']) > .ov-row { grid-template-columns: 16px 1fr auto; }
```
