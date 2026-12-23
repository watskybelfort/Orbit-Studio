# 04 · Rendimiento y tecnología

> Auditoría para la v4.0 · 2026-12-23 · prefijo **REN** · app medida: v3.24.0, sobre Electron 43.7.7
> (Chromium 150). Cada dato lleva su medida o su `archivo:línea`. Los guiones están en
> `out/v4/rendimiento/`, que no se versiona: lo que hace falta para repetir las medidas está en §9.

## Índice

- [1. Lo esencial](#1-lo-esencial)
- [2. Cómo se midió y cuánto fiarse](#2-cómo-se-midió-y-cuánto-fiarse)
- [3. Dónde se va el tiempo](#3-dónde-se-va-el-tiempo)
- [4. Propuestas](#4-propuestas)
- [5. Tecnologías: veredicto](#5-tecnologías-veredicto)
- [6. Detalles que muerden](#6-detalles-que-muerden)
- [7. Medido y descartado](#7-medido-y-descartado)
- [8. Orden y presupuesto](#8-orden-y-presupuesto)
- [9. Cómo repetir las medidas](#9-cómo-repetir-las-medidas)
- [10. No comprobado](#10-no-comprobado)
- [11. Fuentes](#11-fuentes)

---

## 1. Lo esencial

**Veredicto.** El motor está bien y abrir ventanas es rápido. Lo que pesa es la interfaz repintando cosas que
no han cambiado. Con todo abierto y sonando, tres cuartas partes del hilo principal se van en 28 barritas de
nivel. Y al mover un fader se rehacen el rack, la Playlist y las 26 tiras del Mixer.

1. **Los medidores cuestan más que todo lo demás junto.** De 354 a 377 ms de CPU por segundo con los cuatro
   editores sonando. Sin medidores, 91. Dibujados en un solo lienzo, 101. (REN-01)
2. **Cada comando repinta todos los editores.** Un paso del fader cuesta de 10 a 12 ms en la app compilada, y de
   13 a 15 con 24 canales. El bus en sí cuesta 0,02 ms. (REN-02)
3. **Al abrir la app no se ve nada durante segundos.** La ventana espera al primer pintado. Podría enseñarse casi
   dos segundos antes, en el mejor caso. (REN-03)
4. **Electron 43 se queda sin soporte el 5 de enero de 2027** (fecha prevista), dentro de 13 días. No estaba anotado. (REN-04)
5. **La app no sabe si el sonido se corta.** En mi instancia hubo 37 cortes mientras la barra decía «CPU 8 %».
   Chromium ya los cuenta y nadie lo lee. (REN-05, REN-06)
6. **Actualizar baja 202 MB. El cambio real son de 2 a 14.** El instalador ya deja en disco la copia que hace
   falta para bajar solo la diferencia. (REN-07)

| Id | Título | Tipo | Valor | Esf. | Existe |
|---|---|---|---|---|---|
| REN-01 | Medidores en un solo lienzo, sin React ni transiciones | mejora | 5 | M | no |
| REN-02 | Cada comando avisa solo a lo que toca | mejora | 4 | L | no |
| REN-03 | La ventana aparece al instante, con su color | mejora | 4 | S | no |
| REN-04 | Electron 45 antes del 5 de enero | tecnología | 4 | M | no |
| REN-05 | Contador de cortes de sonido junto a la CPU | función | 4 | S | no |
| REN-06 | Ajuste de búfer: 10, 20, 40 u 80 ms | función | 4 | M | no |
| REN-07 | Actualizar con un clic, bajando solo la diferencia | tecnología | 4 | M | parcial |
| REN-08 | Tres repintados que sobran, parado y sonando | fallo | 2 | S | no |
| REN-09 | Presupuesto de rendimiento, medido en la app compilada | tecnología | 3 | M | no |
| REN-10 | Menús que funcionan dentro de una hoja modal | tecnología | 3 | S | no |
| REN-11 | Probar la caché de código de V8 | tecnología | 2 | M | no |
| REN-12 | Probar bloques de audio más grandes | tecnología | 2 | S | no |

---

## 2. Cómo se midió y cuánto fiarse

- **App compilada** (los archivos de la v3.24.0) y app de desarrollo, las dos sin ventana, a 1920 × 1080, con un
  beat de trap: 6 canales, 34 clips, 26 tiras en el Mixer. Cuando una cifra es de desarrollo, lo dice.
- **La máquina estaba al 100 % de CPU por otros procesos.** Por eso casi todo va en **tiempo de hilo**: la CPU que
  gasta, no el reloj. «100 ms por segundo» quiere decir el 10 % de un núcleo.
- **Repetibilidad.** «Tal cual, sonando» se midió cinco veces en dos ratos distintos: 360, 370, 361, 377 y 354.
- **React de desarrollo infla.** Un paso del fader cuesta 39 ms en desarrollo y 12 compilado. Los recuentos de
  repintados sí valen igual.
- **Sin ventana, la GPU no es la de verdad.** Chromium copia el cuadro entero en cada fotograma. Las cifras del
  proceso GPU sirven para comparar variantes, no como valor absoluto.

---

## 3. Dónde se va el tiempo

### 3.1 Sonando, con los cuatro editores abiertos (compilada)

| Variante | Hilo principal, ms/s | Proceso GPU, ms/s de CPU |
|---|---:|---:|
| **Tal cual** | **354 a 377** | 651 a 787 |
| Sin la transición de las barras | 188 · 189 | 443 · 489 |
| Un solo lienzo a 60 Hz (prototipo) | 96 · 106 | 306 · 316 |
| Sin medidores | 90 · 93 | 284 · 309 |

**La causa** son dos líneas de CSS: `transition: height 40ms` (`widgets/widgets.css:106`) y `transition: bottom 40ms`
(`:125`). Animar una altura obliga a recalcular la página 60 veces por segundo. Encima, cada barra lanza eventos de
transición que suben hasta la raíz de React: 2.400 llamadas por segundo frente a 290 sin ella (desarrollo).

Pasa **también con todo cerrado**. Sonando, la interfaz gasta de 132 a 147 ms/s (desarrollo). Ocultando el medidor de 22 px de la
barra superior, 31.

### 3.2 Moviendo un control

Arrastre real de un fader, 60 pasos, app compilada, descontado el fondo:

| Qué hay abierto | ms por paso | de ellos, JavaScript |
|---|---:|---:|
| Los cuatro editores, 6 canales (5 veces) | 10,3 a 12,3 | 6,4 a 8,2 |
| Los cuatro, 24 canales y 80 clips más (2 veces) | 13,4 · 15,4 | 8,4 · 9,7 |
| Solo el Mixer | 7,3 | 3,8 |
| El bus de comandos, sin React | 0,007 a 0,02 | |

A 60 Hz hay 16,7 ms por fotograma; a 144 Hz, 6,9. Y si además suena, los medidores gastan de ese mismo tiempo.

**La causa.** `emit` avisa a todos los oyentes sin decirles qué cambió (`packages/core/src/store.ts:193`), y 31
archivos usan `useProject()`, que se repinta con cualquier comando. En 60 pasos de fader: 19.200 repintados de una
celda del rack, 1.560 de una tira, 480 de una cabecera de la Playlist. Solo hacían falta 60.

La perilla de volumen del rack, igual: 37,5 ms por paso (desarrollo), y rehace las 26 tiras del Mixer.
**El sonido no espera a esto**: el camino rápido funciona, 60 mensajes de unos 70 bytes.

### 3.3 Parado

| Situación | ms/s |
|---|---:|
| Todo cerrado, sin el residuo de abajo (desarrollo) | 9 a 11 |
| Todo cerrado, 32 s después de parar (desarrollo) | 27 · 38 |
| Cuatro editores, antes de sonar (compilada) | 29 |
| Cuatro editores, 32 s después de parar (compilada) | 34 |

- **Después de sonar, los medidores siguen repintando 23 veces por segundo, sin fin.** El EQ de cada pista suma 10⁻²⁰ a
  propósito, para no caer en números que atascan la CPU, y por eso nunca llega a cero (`packages/engine/src/dsp/filters.ts:62-80`,
  explicado ahí). Medido: queda un residuo de 3,8·10⁻¹⁷, a −328 dB, y su RMS baila en el último dígito. React ve un número
  nuevo en cada cuadro. No es un fallo del motor: a los medidores les falta un suelo.
- **Con el Mixer abierto hay 120 vueltas de `requestAnimationFrame` por segundo sin nada que dibujar**: el medidor de
  sonoridad (`state/live-loudness.ts:70`) y el espectro (`editors/mixer/Mixer.tsx:811`). Con las ventanas cerradas, cero.

### 3.4 Abrir cosas (compilada)

| Qué | Hilo | Del clic al pintado |
|---|---:|---:|
| Channel Rack · Piano Roll · Playlist | 70 · 79 · 61 ms | 24 · 32 · 32 ms |
| Mixer | 100 ms | 48 ms |
| Menú de la barra · paleta | 41 · 44 ms | 24 a 32 ms |
| Ajustes, primera vez y segunda | 17 a 29 · 44 ms | 32 · 16 ms |
| Buscar en el Navegador (desarrollo) | 19 a 35 ms por tecla | |

**Abrir es rápido.** Lo que falta ahí es sensación, no velocidad: eso es de los informes 03 y 08.

### 3.5 Arranque

13 lanzamientos de la app compilada, sin empaquetar. Del lanzamiento al primer píxel: 3,0 s el mejor, **5,8 s la
mediana**, 10,8 s el peor. El mejor caso, por tramos:

| Tramo | Dura |
|---|---:|
| Electron arranca, hasta el primer JavaScript propio | ~0,85 s |
| Proceso principal, hasta pedir la página | 0,36 s |
| La página carga y React monta | 1,1 s |
| Primer fotograma de la GPU | ~0,5 s |
| **La ventana se enseña aquí** (`apps/desktop/src/main/index.ts:992`) | **3,0 s** |

- El JavaScript no es el cuello. Recargando en caliente, el primer pintado llega a los 180 a 212 ms.
- Un esqueleto dibujado en el HTML **no** adelanta el primer pintado: 1.124 ms frente a 1.148 y 1.228.

### 3.6 Tamaños

| Archivo | KB | Nota |
|---|---:|---|
| Chunk inicial de la interfaz | 1.970 | Al arrancar se usa el 31 % |
| CSS | 237 | |
| Motor (worklet) | 288 | |
| Workers de render, composición y afinación | 507 · 238 · 161 | Se cargan al usarlos |
| Ajustes y los otros 16 paneles | 75 · de 10 a 34 | Ya van aparte |
| Instalador | 201.786 | |

Evaluar el chunk entero cuesta unos 105 ms de hilo. Partirlo más ahorraría 70 como mucho: no compensa.

### 3.7 Memoria, lienzos y workers

| Proceso (compilada, memoria privada) | Recién abierta | Sonando con 4 editores |
|---|---:|---:|
| Interfaz | 68 MB | 187 MB |
| Principal | 83 MB | sin ventana no se puede medir (§7) |
| Audio | aún no existe | 12 MB |
| Red | 13 MB | — |
| GPU (inflada por ir sin ventana) | 302 MB | 505 MB |

El montón de JavaScript ocupa 19 MB. Siete lienzos a la vista, 14,7 MB. En reposo no hay ningún worker vivo.
**Aquí no hay nada que arreglar.**

### 3.8 El puerto del motor

23,5 mensajes por segundo, de 374 bytes con el Mixer cerrado y 8,6 KB abierto: unos 200 KB/s. Recibir cada uno cuesta
de 0,13 a 0,4 ms, así que son de 3 a 9 ms/s en total. **Lo que pide el informe 02 para los plugins** (36 KB/s con niveles,
420 con espectro) **cabe sin cambiar de tecnología**.

### 3.9 Sonido: cortes y retardo

- **37 cortes, 404 ms de silencio en total**, en 6.624 s con el audio abierto y la máquina
  cargada. La barra marcaba entre 4 y 8 % de CPU. Esa barra
  mide cuánto trabaja el motor (`packages/engine/src/worklet/load-meter.ts`), no si llegó tarde.
- El motor pide siempre el mínimo retardo (`packages/engine/src/engine.ts:154`) y no hay ajuste. Lo que da cada valor aquí:

| `latencyHint` | Bloque | Salida |
|---|---:|---:|
| `interactive` (hoy), `balanced`, 0,003 | 10 ms | 20 ms |
| `playback`, 0,02 | 20 ms | 40 ms |
| 0,04 | 40 ms | 80 ms |
| 0,08 | 80 ms | 160 ms |

### 3.10 Lo que costaría el diseño nuevo

Medido dentro de la app compilada, sonando con los cuatro editores:

| Añadido | Hilo principal | Compositor |
|---|---:|---:|
| Nada (3 veces) | 361 · 370 · 377 | 77 a 85 |
| Un menú de cristal de 260 × 420 encima de los medidores | 357 | 96 |
| Cristal en la barra superior y en las 4 ventanas | 381 | 135 |
| Curva continua en los 1.241 elementos con radio | 334 | 76 |

El hilo principal ni se entera. Coincide con la GPU medida en el informe 08 (§6.3 y §6.4): **un desenfoque por pieza
flotante, sí; cristal fijo en cada ventana, no hace falta pagarlo; curva continua, gratis en lo opaco.**

---

## 4. Propuestas

Valor 5 = se nota en cada sesión. Rutas de CSS y TSX desde `packages/ui/src/`. Ninguna cambia el sonido.

### REN-01 · Medidores en un solo lienzo
**mejora · valor 5 · M · no existe · hacerlo a la vez que DIS-03**

- **Hoy:** 354 a 377 ms/s. **Tope: 110**, compilada, cuatro editores sonando.
- **Construir:**
  - `widgets/meter-ballistics.ts`, puro y con test: sube en el acto; **baja a 24 dB por segundo**; suelo en −100 dB; marca del
    pico que aguanta 1,2 s. Hoy el ×0,85 va por bloque de 128 muestras (`packages/engine/src/kernel-core.ts:4394`): entre un cuadro
    y el siguiente caen 23 dB, así que la barra no baja, salta. El motor no se toca: la caída la hace la interfaz.
  - `widgets/MeterCanvas.tsx`: **un lienzo por panel**, encima de las tiras, con `pointer-events: none`. Lee
    `engine.lastMeters` en su propio bucle. Pinta solo las barras que se movieron medio píxel. Si tres cuadros salen
    iguales, se duerme; lo despierta `onMeters` cuando hay señal.
  - El de la barra superior, igual, con su lienzo de 10 × 22.
  - **Misma ley para todos**: `meterPos` (`editors/mixer/meter-scale.ts:42`). Hoy el Master va en dB y las tiras, en
    lineal (`widgets/LevelMeter.tsx:15`): una pista a −20 dB enseña un 10 % de barra.
  - Colores con `TokenCache` (`editors/canvas/canvas-paint.ts:114`): `--meter`, `--meter-hot` y `--meter-clip` ya son
    literales (`theme/tokens.css:159`), así que cumplen la regla del lienzo.
- **Atajo:** borrar las dos transiciones da la mitad de la mejora con dos líneas. A cambio, las barras van a 23 pasos por
  segundo y se nota. Vale como arreglo de un día, no como final.
- **Archivos:** `widgets/LevelMeter.tsx`, `widgets/widgets.css:91-126`, `editors/mixer/Mixer.tsx:205-260`,
  `shell/Transport.tsx:74-91`, los dos nuevos y su test.
- **Hecho cuando:** 110 ms/s o menos, y cero repintados de React por medidores.

El prototipo, probado sobre la app compilada:

```js
const tick = () => {
  requestAnimationFrame(tick);
  let moved = false;
  for (let i = 0; i < bars.length; i++) {
    const next = cur[i] + (target[i] - cur[i]) * 0.45;
    if (Math.abs(next - cur[i]) > 0.0015) { cur[i] = next; moved = true; }
  }
  if (!moved) return;
  ctx.clearRect(0, 0, cv.width, cv.height);
  for (let i = 0; i < bars.length; i++) {
    const [x, y, w, h] = bars[i];
    ctx.fillRect(x, y + h * (1 - cur[i]), w, h * cur[i]);
  }
};
```

### REN-02 · Cada comando avisa solo a lo que toca
**mejora · valor 4 · L · no existe · antes de rehacer los módulos, no después**

- **Hoy:** 10,3 a 12,3 ms por paso con 6 canales; 13,4 a 15,4 con 24. **Tope: 5 ms, y que no crezca con el proyecto.**
- **Construir:**
  1. `packages/core/src/touched.ts`, puro: `touchedBy(cmd)` devuelve las claves que toca (`mixer:3`, `channel:<id>`,
     `pattern:<id>`, `clips`, `structure`) o `'all'`. Son 75 tipos de comando. **En la duda, `'all'`**: es la misma regla
     del camino rápido al motor (`state/engine-fast-path.ts`), y así se puede ir comando a comando.
  2. En el store: `versionOf(clave)` y `subscribeKey(clave, fn)`.
  3. En la interfaz: `useEntity('mixer', i)`, con `useSyncExternalStore` sobre esa versión.
  4. Raíces de Mixer, rack, Playlist y Piano Roll: solo `structure`. Cada tira, fila y cabecera: la suya, con `memo`.
  5. En el rack, un manejador por fila (`data-step`), no dos por celda (`editors/rack/ChannelRack.tsx:1852-1870`).
- **La red de seguridad:** un test que aplica **cada tipo de comando**, compara el proyecto antes y después, y falla si
  cambió algo que `touchedBy` no dijo. Sin él, esto acaba en pantallas que no se actualizan.
- **Archivos:** `packages/core/src/touched.ts`, `packages/core/src/store.ts:178`, `state/useProject.ts`,
  `editors/rack/ChannelRack.tsx`, `editors/mixer/Mixer.tsx`, `editors/playlist/Playlist.tsx`, `editors/pianoroll/PianoRoll.tsx`.
- **Hecho cuando:** al arrastrar un fader se repinta una tira, y cero celdas del rack.

### REN-03 · La ventana aparece al instante
**mejora · valor 4 · S · no existe**

- **Hoy:** `show: false` y se enseña en `ready-to-show`: 3,0 s en el mejor caso, 5,8 de mediana. **Tope: 1,3 s** en el mejor caso.
- **Construir:** mover el bloque de `apps/desktop/src/main/index.ts:992-1000` (pantalla completa, maximizar, enseñar y abrir la
  compuerta de tamaño) a **justo antes** de `loadFile`. El fondo ya está puesto por `applyWindowTheme`. Al llegar la
  interfaz, entra con un fundido de 160 ms (`@starting-style` en `.app-shell`).
- **Por qué es correcto:** lo dice Electron para apps grandes: «se recomienda enseñar la ventana de inmediato y usar un
  `backgroundColor` parecido al de la app». Es lo que hace el iPhone con su pantalla de lanzamiento.
- **La ventana gana algo más:** el tamaño definitivo se sabe antes de que cargue la página, y la compuerta deja de esperar.
- **Hecho cuando:** en la app instalada, un vídeo de la pantalla enseña la ventana antes de 1,5 s, sin destello blanco en los
  tres temas ni salto al maximizar.

### REN-04 · Electron 45
**tecnología · valor 4 · M · no existe**

- **El plazo:** la 43 deja de recibir parches el **5-ene-2027**. La 45 (Chromium 156, Node 24, V8 15.6) aguanta hasta el
  27-abr-2027. La 44, hasta el 2-mar. Son las fechas previstas por el proyecto. Ya van por la 45.8.2.
- **Lo que trae y se puede notar:** «las lecturas en frío de archivos grandes empaquetados son hasta 100 veces más rápidas», y la
  página aislada arranca sin el JavaScript de Electron por delante. Las dos van al arranque. Además abre REN-12.
- **Lo que rompe:** en su lista de 12 cambios no encontré nada que use Orbit. No hay `clipboard`, `safeStorage` ni captura de pantalla
  en `apps/desktop/src`. El de `window.open()` es para ventanas sin aislar, y las de Orbit lo están (`apps/desktop/src/main/index.ts:672`). Vigilar
  dos: los eventos del preload, que pasan a ser nativos, y las ventanas desacopladas.
- **Construir:** `electronVersion` (`apps/desktop/electron-builder.yml:10`), `electron` y `allowScripts` (`package.json:45` y `:58`),
  los tres a la misma 45.x. `tools/qa/packaged-electron.test.ts` ya vigila que coincidan.
- **Comprobar:** los tres temas con el acrílico, micrófono, cambio de salida, stems con IA (`onnxruntime-node`), ventanas
  desacopladas, `package-smoke` y las medidas de §3. Y el sonido: exportar el mismo beat con la 43 y con la 45, y comparar los
  archivos byte a byte. Los golden corren en Node y no ven ese cambio.
- **Si no da tiempo:** como mínimo, 43.10.1, la última de su rama.

### REN-05 · Contador de cortes
**función · valor 4 · S · no existe**

- **Hoy:** el sonido puede cortarse y la barra decir «CPU 8 %».
- **Construir:** leer `AudioContext.playbackStats` (`underrunEvents`, `underrunDuration`) una vez por segundo mientras suena. Si
  sube, junto a la CPU sale «2 cortes» en ámbar durante 10 s. Al pasar el ratón: cuántos en la sesión y cuánto suman. Clic:
  abre el ajuste de REN-06.
- **Al grabar:** si hubo un corte durante la toma, decirlo al terminar y con el momento: «Hubo un corte en 0:43. Escúchalo antes de seguir».
- **Archivos:** `packages/engine/src/engine.ts`, `state/audio-health.ts` (puro, con test), `shell/Transport.tsx:64`, `state/recorder.ts`.
- **Hecho cuando:** bloqueando el hilo de audio 100 ms a propósito, el aviso sale en menos de 2 s.

### REN-06 · Ajuste de búfer
**función · valor 4 · M · no existe · con REN-05**

- **Por qué:** es lo primero que toca quien viene de FL cuando algo cruje. Hoy no se puede.
- **Construir:** en Ajustes, sección Sonido, cuatro opciones con palabras: **Tocar en vivo** (10 ms, lo de hoy), **Producir** (20),
  **Mezclar** (40) y **Proyecto muy pesado** (80). Debajo, el retardo real que da el aparato (`outputLatencySeconds()` ya existe).
- **Cambiar en caliente:** `engine.dispose()` (`packages/engine/src/engine.ts:581`) ya sabe cerrar y volver a abrir. Falta reenviar el proyecto y los
  samples, y no hacerlo sonando ni grabando.
- **El empujón:** tres cortes en un minuto → un aviso con un botón: «Subir el búfer a 20 ms». Nunca lo cambia solo.
- **Ojo:** `balanced` da lo mismo que `interactive`. Hay que pasar el número en segundos.
- **Archivos:** `packages/engine/src/engine.ts:154`, `settings/SoundSection.tsx` (nuevo), `settings/settings-catalog.ts`, `state/app.ts`.

### REN-07 · Actualizar con un clic
**tecnología · valor 4 · M · parcial: hay aviso de versión nueva**

- **Lo que bajaría de verdad**, calculado con los mapas de bloques de los instaladores publicados:

| De · a | Se baja | Del total |
|---|---:|---:|
| 3.18 → 3.19 | 3,5 MB | 1,6 % |
| 3.19 → 3.20 | 2,2 MB | 1,0 % |
| 3.20 → 3.21 | 2,3 MB | 1,0 % |
| 3.21 → 3.22 | 4,1 MB | 2,1 % |
| 3.22 → 3.23 | 3,4 MB | 1,7 % |
| 3.23 → 3.24 | 13,5 MB | 6,7 % |

- **Ya está medio hecho sin saberlo.** El instalador guarda una copia de sí mismo en la carpeta de caché del usuario
  (comprobado: 201.785.600 bytes) y las versiones publicadas ya llevan su `.blockmap`. Hoy esa copia ocupa disco y no sirve para nada.
- **Respeta la decisión escrita** («un DAW que interrumpe a mitad de una toma es peor que uno viejo», `state/update-check.ts:14`):
  no descarga ni reinicia nada solo. El aviso de hoy gana un botón, **Actualizar**. Baja con barra de progreso. Al acabar: «Listo. Se
  instala al cerrar Orbit» o «Reiniciar ahora», que no aparece sonando, grabando ni con cambios sin guardar.
- **Construir:** `electron-updater` en el proceso principal con `autoDownload: false`, `publish` en `electron-builder.yml`, y subir
  también `latest.yml` con cada versión.
- **Seguridad:** el `.exe` no va firmado (05-H19 del 17-dic) y sin firma `electron-updater` solo mira el sha512 de `latest.yml`. Añadir
  una firma Ed25519 de ese hash, con la clave pública dentro de la app y la privada fuera de GitHub. Se comprueba **antes** de
  enseñar «Reiniciar ahora».
- **Para quien haga el instalador nuevo:** tiene que seguir siendo el NSIS de `electron-builder`. La actualización lo llama con
  `--updated /S --force-run` y necesita la copia guardada. Otro formato obliga a bajar los 202 MB.
- **Archivos:** `apps/desktop/electron-builder.yml`, `apps/desktop/src/main/updater.ts` (nuevo), `apps/desktop/src/main/update-check.ts`,
  `apps/desktop/src/preload/index.ts:570`, `settings/UpdateSection.tsx`, el guion que publica.

### REN-08 · Tres repintados que sobran
**fallo · valor 2 · S · no existe**

| Dónde | Medida | Arreglo |
|---|---|---|
| Medidores, tras parar | 23 repintados/s sin fin en 4 de 5 paradas | Todo lo que baje de −100 dB vale 0: `finite()` en `editors/mixer/master-meter.ts` y `state/app.ts:182-193`. Sin esto el lienzo de REN-01 tampoco se duerme |
| Mixer abierto y parado | 120 vueltas/s, unos 20 ms/s (desarrollo) | Dormir los dos bucles tras 10 cuadros iguales; despiertan con señal, con un cambio del proyecto o al redimensionar |
| Piano Roll sonando | 10,6 a 13,6 repintados/s. Mirando el Bombo, sus notas cambiaron **0** veces por segundo y se repintó 11,9 | `useActiveKeys` se suscribe a las notas de **todos** los canales (`state/active-notes.ts:104`). Filtrar por canal dentro del selector y bajar la lectura al teclado. Vale también para Prisma (`editors/prisma/PrismaPanel.tsx:795`) |

### REN-09 · Presupuesto de rendimiento
**tecnología · valor 3 · M · no existe**

- **Por qué:** estas mejoras se pierden solas. Los medidores costaban el triple que el resto de la interfaz junta y nadie lo vio.
- **Construir:** `tools/perf/presupuesto.mjs`. Abre la app **compilada** sin ventana (lo que ya hace `tools/qa/orbit-qa.mjs`, sin Vite),
  compone el beat de semilla 7 y saca la tabla de §8 en menos de un minuto. Tiempo de hilo y el mínimo de tres.
- **Avisa, no falla**, como `test:timeouts`. Se pasa antes de cada versión.
- Junto a DIS-18, que hace lo mismo con el diseño: pueden compartir el arranque.

### REN-10 · Menús dentro de una hoja modal
**tecnología · valor 3 · S · no existe · parte técnica de DIS-07 e IOS-07**

- **Hoy no pasa** porque ningún diálogo lleva menús. En la v4 las hojas sí. Probado en este Chromium, con un `<dialog>` modal abierto:

| Dónde cuelga el menú | Se ve encima | Recibe el clic y el foco |
|---|---|---|
| En `body` con `z-index: 4000`, como hoy (`widgets/MenuPortal.tsx:156`) | no | no |
| En `body` con `popover="manual"` | sí | **no** |
| Dentro del `<dialog>` con `popover="manual"` | sí | sí |

- **Construir:** `MenuPortal` y `FloatingPanel` cuelgan del `<dialog open>` más cercano a su botón, o del `body` si no hay, con
  `popover="manual"`. Sobra `MENU_Z`.

### REN-11 · Caché de código de V8 (probar)
**tecnología · valor 2 · M**

Con `file://` Chromium no guarda el código compilado. Con un esquema propio y `codeCache: true`, sí: de 353 ms a entre 219 y 269
en cargar la página. Son **130 ms de 3.000**, y a cambio cambia el origen: hay que migrar lo que vive en `localStorage` y revisar la
CSP, los workers y el worklet. **Primero REN-04**, que ya acelera la lectura en frío. Si después sobran más de 100 ms, se hace.

### REN-12 · Bloques de audio más grandes (probar)
**tecnología · valor 2 · S · después de REN-04**

`renderSizeHint` deja pedir bloques de 256 o 512 muestras: menos despertares del hilo de audio. Llega con Chromium 153, o sea
Electron 45. El motor supone 128 (`packages/engine/src/kernel-core.ts:166` y `:3649`), así que el worklet partiría el bloque en trozos de 128 y el
sonido no cambia. Solo tiene sentido con el búfer de 20 ms o más. **Se adopta si baja los cortes en una máquina cargada**; si no, fuera.

---

## 5. Tecnologías: veredicto

Todo lo que dice «sí» en Chromium 150 se detectó o se probó en la app viva.

| Tecnología | Chromium 150 | Veredicto | Por qué | Coste |
|---|---|---|---|---|
| **`playbackStats`** | sí | **Adoptar** | Dice si el sonido se cortó. REN-05 | S |
| **Electron 45** | es la 156 | **Adoptar** | Fin de soporte de la 43 en 13 días. REN-04 | M |
| **`electron-updater`, diferencial** | — | **Adoptar** | 2 a 14 MB en vez de 202; la mitad ya está puesta. REN-07 | M |
| **`@starting-style` y `transition-behavior`** | sí | **Adoptar** | Entrada y salida animadas sin JavaScript, probadas. Se pueden interrumpir. DIS-16, IOS-07 | S |
| **`linear()` para muelles** | sí | **Adoptar** | Cuatro curvas, cuatro tokens. Van en el compositor si solo mueven `scale`, `translate` y `opacity`. DIS-16 | S |
| **Popover API** | sí | **Adoptar**, en modo manual | Capa superior sin `z-index`. El teclado de `MenuPortal` se conserva. REN-10 | S |
| **`@layer`** | sí | **Adoptar con DIS-17** | Sola no da nada. Para partir `native.css`, el informe 03 la probó con 0 diferencias en una sola capa | dentro de DIS-17 |
| **`corner-shape`** | sí | **Adoptar en lo opaco** | CPU igual (§3.10). Con desenfoque, no: informe 08 §6.4 | S |
| **Animación con el scroll** | sí | **Adoptar poco** | Línea bajo la cabecera al desplazar. IOS-16 lo hace con `scroll-state`, más simple | S |
| **Anclas CSS** | sí | **Probar en lo nuevo** | Burbuja de valor y ayudas. `MenuPortal` ya coloca bien, también desacoplado: no se migra | S |
| **`popover="hint"` con `interestfor`** | sí | **Probar** | Ayudas propias en vez de `title`, con retardo y teclado | S |
| **View Transitions por elemento** | sí | **Probar** | Candidata para maximizar y restaurar una ventana. Solo detectada: no la probé dentro de la app. Nunca grabando | S |
| **`renderSizeHint`** (antes `renderQuantumSize`) | no | **Probar tras REN-04** | REN-12 | S |
| **Caché de código V8** | sí | **Probar tras REN-04** | 130 ms. REN-11 | M |
| **`<ViewTransition>` de React** | pide React 19.3; hoy va la 19.2.8 | **Aplazar** | Repintar todo el árbol dentro de una transición es justo lo que hoy sale caro. Después de REN-02 | M |
| **React Compiler** | — | **Descartar** | Rompería la app sin avisar. Ver abajo | |
| **OffscreenCanvas** para medidores y espectros | sí | **Descartar** | Un lienzo normal queda a 6 a 13 ms/s de no tener medidores: es todo lo que podría ahorrar | |
| **WebGPU** para el espectrograma | sí | **Descartar** | Sigue la decisión de `docs/PLAN.md:40`. Todos los lienzos y React juntos, sin medidores, son 91 ms/s | |
| **SharedArrayBuffer** | sin aislar | **Descartar** | El puerto cuesta de 3 a 9 ms/s. Obliga a aislar el origen | |
| **File System Access** | sí | **Descartar** | Ya hay canal propio con rutas comprobadas. La API web pide permiso y no da rutas estables | |
| **`content-visibility`** | sí | **Descartar** ampliarlo | Ya está donde hace falta (`editors/prisma/prisma.css:328`). El Navegador corta la lista en 200 filas y responde en 19 a 35 ms | |
| **`@scope`** | sí | **Descartar** | Las capas ya resuelven el choque. Dos sistemas a la vez sobran | |
| **Velopack** | — | **Descartar** | Otro formato de instalador y de actualización. Su paquete para Electron no se toca desde sep-2024 | |
| **Tailwind** | — | **Descartar** | El tema vive en tokens; sería un segundo sistema | |
| **`setSinkId`** | sí | **Ya está** | `packages/engine/src/engine.ts:201` | |

### Por qué no React Compiler

Lo pasé por los 86 `.tsx` sin escribir nada (versión 1.0.0):

- Compila 158 funciones y **se salta 72**. Entre las que se salta: `Mixer`, `Playlist`, `PianoRoll` e `InternalWindow`. Las que más pesan.
- Entre las que **sí** compila está `ChannelRack` entero, sin un solo aviso. Y ahí está el peligro. El compilador guarda el resultado
  mientras no cambie la referencia, y en ese archivo mete 8 guardas como esta:

  ```js
  if ($[n] !== project.channels) { /* rehacer */ }
  ```

  Pero el store cambia el proyecto **en el sitio** (`packages/core/src/commands.ts:1416`): `project.channels` es siempre el mismo objeto. El rack
  dejaría de actualizarse, sin error. Lo prohíbe el propio contrato de `state/useProject.ts:16`.
- REN-02 da más, a mano y con un test que lo vigila.

---

## 6. Detalles que muerden

1. **`memo` a secas congela una tira.** `Strip` recibe `track={t}`, y `t` es el mismo objeto antes y después del cambio. Hace falta la
   versión de REN-02.
2. **`transitionend` no llega al cerrar.** Si `display` termina antes que otra propiedad, el navegador corta la animación y no avisa
   (probado: 0 eventos). Para desmontar: `Promise.allSettled(el.getAnimations().map((a) => a.finished))`, o un temporizador.
3. **Las ventanas desacopladas tienen su propio `requestAnimationFrame`.** El lienzo de medidores usa el de `ownerDocument.defaultView`.
4. **`latencyHint` se redondea hacia arriba** al bloque del aparato. Enseñar siempre lo que dio, no lo que se pidió.
5. **`playbackStats` cuenta desde que se abre el audio.** Al recrear el contexto vuelve a cero: guardar la suma aparte.
6. **La primera actualización diferencial necesita el `.blockmap` de la versión vieja en GitHub.** Está subido: no borrarlo al limpiar.

---

## 7. Medido y descartado

Para no gastar tiempo ahí:

| Sospecha | Medida |
|---|---|
| Las 21 ventanas montadas aunque estén cerradas | Todas sus suscripciones juntas: 3,8 ms/s |
| El puerto del motor | 3 a 9 ms/s |
| El filtro de sonoridad, 200.000 llamadas por segundo | V8 las integra: no salen en el perfil |
| Mover una ventana repinta las 21 | 1 ms por paso, en desarrollo |
| El buscador del Navegador | 19 a 35 ms por tecla, 60 al borrar, con 1.142 nodos en la lista (desarrollo) |
| Partir más el chunk inicial | 70 ms como mucho |
| Un esqueleto en el HTML | No adelanta nada |
| Memoria del proceso principal, que sube a 1 GB sonando | Solo sin ventana: guarda los cuadros. Baja a 160 MB al parar |
| `transform: scaleY` con transición en los medidores | 310 frente a 356 y 472: no compensa. Un lienzo, 176 (desarrollo) |

---

## 8. Orden y presupuesto

1. **REN-09**, para tener el «antes» dentro del repo.
2. **REN-01 y REN-08.** Lo que más se nota, sin tocar el modelo.
3. **REN-03, REN-05 y REN-06.**
4. **REN-04.** Con las medidas de antes y después.
5. **REN-02, la parte de core.** **Tiene que ir antes de rehacer Mixer, rack y Playlist** (paso 7 de DIS-17). Si va después, cada módulo se
   escribe dos veces.
6. **REN-07**, con el instalador nuevo.
7. **REN-10**, cuando se junten los menús. **REN-11 y REN-12**, al final y solo si la medida lo pide.

| Qué | Hoy | Tope v4 |
|---|---:|---:|
| Sonando, 4 editores: hilo principal | 354 a 377 ms/s | **110** |
| Sonando, 4 editores: proceso GPU, sin ventana | 651 a 787 ms/s | **330** |
| Arrastrar un fader, 4 editores, 6 canales | 10,3 a 12,3 ms/paso | **5** |
| Lo mismo con 24 canales | 13,4 a 15,4 ms/paso | **5** |
| Parado, 4 editores | 29; 34 tras sonar | **10** |
| Repintados del Piano Roll por notas de otros canales | 11,9/s | **0** |
| Del clic al pintado, abrir una ventana | 24 a 48 ms | igual |
| Primera señal de vida al lanzar, mejor caso | 3,0 s | **1,3 s** |
| Chunk inicial | 1.970 KB | 2.000 KB |

---

## 9. Cómo repetir las medidas

- **Abrir la app compilada sin ventana:** Electron sobre `apps/desktop`, **sin** `ELECTRON_RENDERER_URL`, con `ORBIT_OFFSCREEN=1920x1080`,
  `ORBIT_DEBUG_PORT`, `ORBIT_BRIDGE_PORT` y un perfil temporal propio. El beat, por el puente: `compose_beat`, trap, semilla 7.
- **CPU del hilo:** por CDP, `Performance.enable` con `timeDomain: 'threadTicks'`, y la resta de `TaskDuration` y `ScriptDuration` entre dos
  `Performance.getMetrics`, a 3 o 4 s.
- **Por hilo y proceso:** `Tracing.start` con `devtools.timeline`, `toplevel` y `gpu`. Sumar `tdur` de las tareas de primer nivel en
  `CrRendererMain`, `CrGpuMain` y `VizCompositorThread`. Dividir por la duración real de la traza, no por la pedida.
- **Un arrastre:** `Input.dispatchMouseEvent`, 60 pasos de 1 px cada 8 ms. Medir antes 1 s con el botón pulsado y restarlo.
- **Repintados de React:** solo en desarrollo, contando los `commit` con el gancho de las herramientas de React.

---

## 10. No comprobado

- **La app instalada.** Todo el arranque es de la app compilada sin empaquetar. Falta el antivirus, SmartScreen y la lectura del paquete en frío.
- **Una máquina libre y una modesta.** Todo se midió en un sobremesa potente con la CPU al 100 % por otros procesos.
- **La GPU con ventana normal**, y con una gráfica integrada.
- **REN-03 con una ventana de verdad.** El segundo en que podría enseñarse sale de los tramos medidos. No abrí una ventana en el
  escritorio del usuario.
- **Orbit sobre Electron 45.** Ni un arranque.
- **`electron-updater` contra las versiones publicadas**, sin firma y con SmartScreen. Leí su código y calculé los bloques; no bajé una actualización.
- **El tope de REN-02.** Es una estimación: lo que cuesta hoy el Mixer solo, menos el JavaScript de las tiras que no cambian.
- **Arrastres de nota y de clip** en la app compilada. Solo se midieron fader y perilla.
- **Qué parte de los 1.970 KB es cada módulo.** No hay mapas de fuentes en el build y no se podía recompilar.
- **Con la ventana minimizada**, si los medidores siguen.
- **Proyectos con clips de audio largos y grabación en marcha.**
- **`electron-vite` 6** (14-oct-2026) y su Vite. Hoy va la 5.0.0. No cambia nada que se note al usar la app.

---

## 11. Fuentes

**Electron.** [Calendario de versiones](https://releases.electronjs.org/schedule) · [últimas de cada rama](https://endoflife.date/electron) ·
[Electron 45](https://www.electronjs.org/blog/electron-45-0) · [cambios que rompen](https://www.electronjs.org/docs/latest/breaking-changes) ·
[enseñar la ventana con `backgroundColor`](https://www.electronjs.org/docs/latest/api/browser-window) ·
[esquemas y caché de código](https://electronjs.org/docs/latest/api/protocol).

**Sonido.** [`playbackStats`, Chrome 146](https://developer.chrome.com/release-notes/146) ·
[`renderSizeHint`, Chrome 153](https://caniuse.com/mdn-api_audiocontext_audiocontext_options_rendersizehint_parameter) y
[su aprobación](https://groups.google.com/a/chromium.org/g/blink-dev/c/i4c1unRSmcE).

**React.** [Compiler 1.0](https://react.dev/blog/2025/10/07/react-compiler-1) ·
[librerías incompatibles](https://react.dev/reference/eslint-plugin-react-hooks/lints/incompatible-library) ·
[`useSyncExternalStore` pide datos inmutables](https://react.dev/reference/react/useSyncExternalStore) ·
[React 19.3 y `<ViewTransition>`](https://react.dev/blog/2026/09/09/react-19-3).

**Interfaz.** [Notas de Chrome 150](https://developer.chrome.com/release-notes/150) ·
[transiciones por elemento, Chrome 147](https://developer.chrome.com/blog/element-scoped-view-transitions) ·
[`linear()`](https://developer.chrome.com/docs/css-ui/css-linear-easing-function) ·
[ayudas con `interestfor`](https://developer.chrome.com/docs/modern-web-guidance/guides/ui-behaviors/interest-triggered-tooltips) ·
[Popover API](https://developer.mozilla.org/docs/Web/API/Popover_API/Using_interest_invokers) ·
[`@scope` en todos los navegadores](https://web.dev/blog/web-platform-12-2025) ·
[`corner-shape`](https://developer.chrome.com/blog/implementing-corner-shape).

**Actualizaciones.** [`electron-updater`](https://www.electron.build/v26/docs/features/auto-update), código leído de la 6.8.11 (18-dic-2026) ·
[deltas de Velopack](https://docs.velopack.io/packaging/deltas) ·
[su paquete para Electron](https://socket.dev/npm/package/electron-maker-velopack).
