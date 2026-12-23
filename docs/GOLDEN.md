# Golden tests — fijar el sonido

La regla dura 5 de `CLAUDE.md` dice que cualquier cambio de sonido en `engine`
tiene que actualizar la línea base **conscientemente**. Este documento explica
cómo está montado eso, y —lo que importa más— **qué se midió para decidirlo
así**, porque la diferencia entre un golden que protege y uno decorativo no
está en el diseño sino en si alguien comprobó que muerde.

## Los archivos

| archivo | qué es |
| --- | --- |
| `packages/engine/test/golden/fixtures.ts` | El banco: 34 proyectos deterministas + 2 flujos Opus, uno por familia de sonido |
| `packages/engine/test/golden/fingerprint.ts` | Qué se compara (hash + métricas) y con cuánta tolerancia |
| `packages/engine/test/golden/platform.ts` | La medida de reproducibilidad entre plataformas |
| `packages/engine/test/golden/run.ts` | Renderizar/codificar un fixture; lo comparten test y herramientas |
| `packages/engine/test/golden/baseline.json` | La línea base. **Un diff aquí es un diff de sonido** |
| `packages/engine/test/golden/golden.test.ts` | El test, dentro de `npm test` |
| `packages/engine/test/golden/corpus/` | Proyectos **guardados** por la v3.24, con su propia línea base (ver «El corpus de la v3.24») |
| `packages/engine/test/golden/corpus.ts`, `corpus-*.test.ts` | Abrir, renderizar y comparar cada uno, repartidos en cinco archivos |
| `tools/qa/golden-update.ts` | `npm run golden:update` — regenerar la línea base |
| `tools/qa/golden-bite.ts` | `npm run golden:bite` — comprobar que ningún fixture se quedó sordo |

## El flujo de trabajo

```bash
npm test                       # el golden va dentro, con el resto de la suite
npm run golden:update          # informe del diff de sonido. NO escribe nada
npm run golden:update -- --only fx-vinyl
npm run golden:update -- --accept "el vinilo ya no da silencio exacto"
npm run golden:bite            # ¿algún fixture dejó de medir?
```

**No hay `--update-snapshots`, y es a propósito.** Sin `--accept` el comando
enseña el diff y sale con código 1. Con `--accept "<motivo>"` escribe, guarda el
motivo dentro del propio `baseline.json` (donde sobrevive a que alguien lea el
JSON suelto, cosa que el mensaje de commit no hace) y propone la plantilla del
commit. El commit **tiene que decir qué diff de sonido se aceptó**.

`golden:update` también se **niega** a regenerar desde una arquitectura donde la
reproducibilidad bit a bit no está medida (hoy: cualquiera que no sea x64).
Grabar la línea base desde ahí rompería el hash para toda la CI. Hay un escape,
`--force`, para quien sepa exactamente lo que hace; sale en el propio mensaje de
la negativa. **No lo uses sin haber medido tu plataforma**: una línea base
grabada fuera de x64 deja la CI en rojo permanente.

El motivo de `--accept` tiene que ser texto de verdad. Ni vacío, ni un espacio,
ni el flag siguiente: hasta la v3.7 `--accept --force` guardaba `"--force"` como
motivo **y** activaba el bypass de arriba, de un solo gesto. Hoy eso sale con
código 2 sin escribir nada.

## Qué se compara, y por qué

Dos capas, las dos siempre, en toda plataforma:

1. **El hash** (sha256 de las muestras crudas en float32 LE). Es la capa
   **sensible**: pilla cualquier cosa.
2. **Las métricas con tolerancia** (LUFS, peak, cuatro bandas y correlación
   estéreo, del render entero y de 8 ventanas de tiempo; tolerancia 0,01 dB).
   Es la capa que **explica**: convierte «el sha256 cambió» en «el grave subió
   0,9 dB en la ventana 4».

Las dos hacen falta. Con solo hash, un cambio inofensivo (reordenar una suma)
es indistinguible de uno que arruina el sonido. Con solo métricas, un cambio
real puede colarse por debajo de la tolerancia.

Los flujos Opus llevan **solo hash de bytes**: un bitstream codificado con rango
no admite «casi igual» — un bit distinto es otro archivo a partir de ahí.

## Las medidas

Todo lo de abajo se midió de verdad. Se puede rehacer.

### 1. ¿Es determinista el motor?

Sí. Los fixtures dan el mismo hash en dos renders seguidos del mismo proceso,
en las cinco plataformas probadas — medido sobre los 24 que había entonces; el
banco fue 25 desde que la v3.8 añadió `fx-autofilter-sweep`, 27 desde que la
v3.19 añadió los dos de clips de audio (ver «El motor de grains de los clips») y
es 28 desde que la misma v3.19 añadió `fx-autotune-hard` (ver «El Autotune en tiempo real»). No hay `Math.random` en el motor
(`osc.ts` ya lo avisaba; ahora hay una medida detrás): el ruido va por xorshift32
con semilla fija, y los ids del proyecto están fijados a mano.

Eso fue el experimento. El test **permanente** de determinismo es más barato a
propósito y comprueba 2 de los 28 en cada corrida (`golden.test.ts`, con el
motivo escrito al lado): renderizar los 28 dos veces en cada `npm test` costaría
el doble del banco entero para volver a demostrar algo que ya se midió. Los 28
se cubren igual en cada corrida contra la línea base, que es la comparación que
de verdad importa.

### 2. ¿Es reproducible entre plataformas?

Se empaquetó el banco con esbuild en un `.mjs` sin dependencias y se corrió el
**mismo archivo** en cinco entornos (Docker para los Linux):

| entorno | V8 | render (24) | Opus (3) |
| --- | --- | --- | --- |
| win32 x64 · Node 24.18.0 | 13.6.233.17 | referencia | referencia |
| linux x64 · Node 24.20.0 | 13.6.233.17 | **24/24** | 3/3 |
| linux x64 · Node 22.23.2 | 12.4.254.21 | **24/24** | 2/3 |
| linux x64 · Node 20.20.2 | 11.3.244.8 | **24/24** | 2/3 |
| linux arm64 · Node 24.20.0 | 13.6.233.17 | 22/24 | 2/3 |

**El render es bit a bit idéntico en x64**, y no por poco: sobrevive a cambiar
de sistema operativo *y* a tres versiones mayores de V8. La razón es que V8 no
delega las funciones trascendentes en la libm del sistema (tiene su propio port
de fdlibm, precisamente para eso) y el resto del motor es IEEE-754 en un orden
fijo. La matriz de la CI (`ubuntu-latest` + `windows-latest`, x64, Node 24) cae
entera dentro de lo medido. **Por eso el hash se compara sin condicional: la
única forma de que acabe en un `skip` es que haya una rama donde esconderlo.**

En **arm64** dos fixtures difieren (`inst-prisma-default`, `fx-convolver`): los
dos que más multiplicaciones encadenan, que es donde el backend puede contraer
un multiply-add en un FMA. La diferencia sonora es **1.9e-13 dB** — once
órdenes de magnitud por debajo de la tolerancia. Que el test se ponga rojo ahí
es correcto, no pedante: avisa de que esa máquina no puede fijar la línea base.

### 3. ¿Muerde?

Se perturbó un coeficiente real del motor cada vez, en una copia del repo, y se
corrió el golden:

| perturbación | qué cambio de sonido representa | fixtures rojos | peor métrica |
| --- | --- | --- | --- |
| `filters.ts` `ANTI_DENORMAL` 1e-20 → 1e-19 | v3.6, Biquad/SVF/Allpass1 | **7** | 0 dB |
| `filters.ts` `COEF_SMOOTH_SECONDS` 5 → 6 ms | v3.5, suavizado de coeficientes | **3** | 0,017 dB (2 de los 3 por métricas) |
| `AutofilterUnit` sin su `cutoffLive` | v3.8, el deslizado propio del autofiltro | **1** (`fx-autofilter-sweep`) | **14,694 dB** (35 medidas) |
| `voices.ts` guarda 0,2 % → 1 % | v3.6, `SynthVoice` | **2** | **0,999 dB** (37 medidas) |
| `reverb.ts` `ANTI_DENORMAL` ×10 | v3.5, denormales de la reverb | **1** (`fx-reverb`) | 0 dB |
| `effects.ts` `ANTI_DENORMAL` ×10 | v3.6, delay/flanger/phaser | **2** (flanger, phaser) | 0 dB |
| `transient.ts` umbral 200 → 220 | v3.5, transitorios del Opus | **1** (`opus-sub`) | — |
| `postfilter.ts` `GAIN_STEP` ×1,017 | v3.5, postfiltro | **2** (los dos Opus) | — |
| `celt-encoder.ts` `tfWeight` → `'plano'` | v3.6, Viterbi por importancia | **1** (`opus-chord`) | — |

Las tres primeras filas son la razón de que haya dos capas, y cada una enseña
un caso distinto. Multiplicar por diez una constante anti-denormal mueve el hash
de siete fixtures y **no mueve ni una métrica**, porque efectivamente no cambia
el sonido — y el mensaje del test lo dice con esas palabras: ahí el hash detecta
y la tolerancia evita mentir. Tocar el suavizado de coeficientes mueve los
mismos siete fixtures pero **cinco de ellos saltan por métricas**, hasta 0,861 dB:
ahí la capa perceptual detecta sola, con 86 veces el margen de la tolerancia.
Y cambiar la guarda del 0,2 % mueve 33 medidas hasta 0,9 dB, con el informe
listándolas ordenadas.

> Esa fila tiene una historia que conviene leer entera, porque el mismo número
> ha significado dos cosas distintas. Decía **0,017 dB** y estaba **mal**: era el
> Δ de `fx-eq-smoothing` solo —el fixture del nombre más parecido— en vez del
> máximo de la fila. La verificación de la v3.7 la remidió y daba **7 fixtures y
> 0,861 dB**. Y entonces la v3.8 la bajó **de verdad**, a 3 fixtures y 0,017 dB,
> esta vez por diseño y no por descuido: los tres llamantes que movían el corte
> muestra a muestra —`SynthVoice`, `PrismaVoice` y `AutofilterUnit`— pasaron a
> construir su SVF en modo `'per-sample'` (ver `CoefSource` en `filters.ts`) y ya
> no pagan ese one-pole. Lo que sigue apuntando a esa constante son los biquads y
> allpass por bloque, que es para quien se puso.
>
> Esa bajada dejó un hueco, y la fila de debajo es cómo se tapó: al no suavizar
> el filtro, quien desliza el escalón que llega por bloque es la propia
> `AutofilterUnit`, y **ningún fixture automatizaba un parámetro del autofiltro**,
> así que el banco pasaba igual con y sin esa pieza. `fx-autofilter-sweep` existe
> para eso, y se comprobó quitándola: 35 medidas fuera de tolerancia y 14,694 dB
> en la banda alta, que es el zipper.
>
> Dos lecciones para el que toque esta tabla: tomá el **máximo de la fila**, no el
> del fixture que suena parecido; y si una fila **baja**, preguntate si bajó
> porque el motor mejoró o porque el banco dejó de mirar.

### 4. El motor de grains de los clips (v3.19)

Hasta la v3.18 **ningún fixture pasaba por los clips de audio estirados o
transpuestos** (`audioStretch`/`audioPitch`), que es justo donde «Cuadrar al
proyecto» mete todo lo que suelta el usuario. Se taparon en dos pasos, y el
orden importa:

1. **Fijar el sonido de antes.** `audio-clip-stretch` (un loop de 2 s a 120 con
   bombo, hat y un 220 Hz debajo, estirado a 140) y `audio-clip-pitch` (el
   mismo, +3 st) se añadieron y se aceptaron con el motor de entonces —un OLA
   de hop fijo—. Ningún otro fixture se movió.
2. **Cambiarlo a conciencia.** El motor pasó a WSOLA con ataques bloqueados
   (`render/stretch.ts`): en cada ataque del sample los grains vuelven a
   empezar en el ataque, ningún grain lee más allá del siguiente, y entre
   ataques cada grain se alinea en fase con el anterior. Sigue siendo una
   función pura del instante (la memoria de la cadena es solo una caché): un
   clip cortado suena igual que entero, que es lo que exige `clip-slice.test.ts`.
   El diff aceptado, medido contra la línea base del paso 1, movió SOLO esos
   dos fixtures:

| fixture | qué se movió | por qué |
| --- | --- | --- |
| `audio-clip-stretch` | picos de ventana hasta +3,8 dB; LUFS por ventana hasta +2,7 dB; banda alta −4,6…+4,7 dB | el ataque ya no se reparte entre dos grains con peso triangular (ni suena dos veces: el flam); el 220 Hz ya no se cancela entre grains desfasados; el hat ya no tiene copia |
| `audio-clip-pitch` | picos +1,4…+2,3 dB; LUFS +1,4…+1,5 dB; banda alta hasta +2,3 dB | lo mismo con el tono subido: menos cancelación entre grains |

Los ataques del render nuevo caen a menos de 0,3 ms de la rejilla de 140, y
los 25 fixtures de antes quedaron iguales bit a bit. `golden:bite` da 27/27.
La propiedad que hay detrás (un ataque por golpe, a menos de 2 ms, sin eco ni
pre-eco en ±30 ms; un seno estirado ×1,5 sin batir más de 1 dB) la fija
`stretch-wsola-v1.test.ts`, que mide lo que el hash solo puede decir que cambió.

Después, el mapa de ataques (`stretchTransients`) se pasó a calcular en el hilo
principal (`engine.ts`, al cargar el sample) y viaja transferido en el mensaje
`loadSample`; el worklet solo lo calcula si no viene. Es la misma función sobre
el mismo audio, así que no movió el golden: lo que cambia es que unos 9 ms por
tema de 3 minutos ya no se gastan en el hilo de audio.

### 5. Calidad del stretch y la cadena sin anclas (v3.22)

Dos aceptaciones, escuchadas y aprobadas por el usuario con WAV A/B:

1. **Fundido, empalme y lectura** (commit `8794a92`): fundido entre grains
   adaptado a la coherencia de cada par, empalme que sigue la fase de los
   agudos y lectura con sinc enventanado al estirar o transponer. Ruido
   estirado ×1,1: modulación 27,7 % → 0,1 %; 12 kHz estirado: nivel coherente
   −8,7 → +0,1 dB; alias de 14 kHz a +12 st: −2,8 → −41,3 dB. Movió solo
   `audio-clip-stretch` (banda alta +3,5 dB, pico +2,5 dB: los hats que la
   lineal cortaba) y `audio-clip-pitch` (banda alta +0,7 dB).
2. **Sin anclas.** La cadena WSOLA se re-anclaba cada 48 grains (~1 s) sin
   alinear: un salto de fase por segundo en notas sostenidas (100 Hz estirado
   perdía −4,6 dB de nivel coherente; 1 kHz a +2 st, −3,1 dB; costura de
   1,50 dB). Sin anclas, 0,0 dB y costura de 0,01 dB. El plan offline es
   exacto; en vivo, sin plan todavía, el respaldo recalcula como mucho 4 grains
   tras un salto y vuelve a la cadena exacta al llegar el plan.

**Esto no lo veía ningún fixture**: los dos de arriba tienen un golpe cada
0,5 s, la cadena se reinicia en cada ataque y nunca llega a 48 grains. Por eso
entró `audio-clip-sustained` (3 s de un tono armónico a 196 Hz sin ataques,
estirado ×1,14 y +2 st). Se comprobó que muerde: con las anclas de vuelta,
cambia en 23 medidas (banda alta ±1 dB entre ventanas, pico +0,75 dB).

### 5. El Autotune en tiempo real (v3.19)

`Orbit Autotune` es un efecto de insert nuevo (`dsp/autotune.ts`): detector
YIN sobre una copia diezmada a ~11 kHz y un desplazador por grains síncrono al
tono (dos cabezas con fundido de Hann que saltan a un número entero de periodos
de la otra). Entró con un fixture **nuevo**, `fx-autotune-hard`, aceptado a
conciencia; no movió ninguno de los 27 de antes (todos «igual» bit a bit) y
`golden:bite` da 28/28.

El fixture es una «voz» sintética (8 armónicos 1/k) en un carril de audio que
va a la pista 1, con el insert DURO (velocidad 0 ms, el efecto trap) a La
menor. Antes de aceptar se midió que el render dice lo que tiene que decir,
renderizando el mismo proyecto con y sin el insert:

| tramo de la voz | sin Autotune | con Autotune | nota de la escala |
| --- | --- | --- | --- |
| nota 39 cents alta | 225,00 Hz | 219,95 Hz | La3 (220 Hz) |
| nota calada | 192,00 Hz | 195,97 Hz | Sol3 (196 Hz) |

El pico sale igual con y sin el insert (0,268): la corrección no suma nivel.
Lo que el hash solo puede decir que cambió lo fija `autotune-v1.test.ts` con
medidas: la nota corregida a menos de 5 cents, una nota afinada que sale igual
y sin peine (±1,5 dB), el nivel estable (±1 dB por ventana de 50 ms) en un
portamento con vibrato, la «s» de ruido que pasa con su nivel, la latencia
por debajo de 20 ms y cero `Float32Array` creados en `process()`.

### 6. Lo que el banco NO fija

Vale la pena tenerlo escrito, para que nadie confíe de más:

- **El flush de denormales de `DelayUnit`.** Se comprobó: perturbando
  `ANTI_DENORMAL` en `effects.ts`, flanger y phaser saltan y el delay no. Su
  línea de retardo es un `Float32Array`, y mientras quede señal audible en ella
  sumarle 1e-20 se pierde entero en el redondeo; esa DC solo se nota tras ~65 s
  de silencio. Lo fija `dsp-denormal.test.ts`, que mira el estado del filtro en
  vez del audio — la herramienta correcta para una propiedad de CPU.
- **Si el encoder suena mejor o peor.** El golden solo dice que el flujo cambió.
  Quién decide si el cambio es una mejora es `tools/qa/opus-quality.ts`, el
  banco contra libopus.
- **La percusión a través del encoder.** Había un tercer fixture Opus,
  `opus-drums`, y se quitó tras medir dos cosas: (a) con PCM de entrada
  idéntico bit a bit, su flujo salía distinto entre versiones mayores de V8
  (262 bytes de 38 640) y entre arquitecturas (234) — un transitorio deja al
  detector justo sobre su umbral y un último bit decide si la trama va en
  bloques cortos; y (b) las dos veces que saltaba, `opus-chord` saltaba con él.
  Costaba portabilidad y no cubría nada nuevo. Un golden así no fija el
  encoder: fija la versión de V8, y acabaría saltado.
- **«Afinar al tema».** Es un render offline del Editor de audio (detector
  YIN/pYIN, PSOLA y vocoder de fase en `render/`), no pasa por el kernel y no
  tiene fixture. Lo fijan por medidas `pitch-yin-v1`, `pitch-pvoc-v1`,
  `harmony-v1` y `vocal-tune-v1` (`packages/engine/test`): si una de esas
  piezas cambia de sonido, el banco no lo va a ver.

## El corpus de la v3.24

El banco de arriba construye sus proyectos con el código de hoy. Por eso no ve lo
que le pasa a un proyecto **guardado**: un parámetro nuevo que el archivo no
trae, una migración de más, un valor de fábrica que cambia. El corpus sí. Son 16
`.orbit` que escribió el código de la v3.24.0 y 17 huellas:

- las cuatro plantillas de fábrica;
- un tema del compositor por género (verso → hook, o subida → drop; dos a 48 kHz);
- `curvas-instrumentos` y `curvas-efectos`: curvas y LFO sobre Prisma con macros,
  Nova, sampler, Slicer, los sintes, 13 efectos, la mesa y el tempo;
- `curvas-ganancias`: lo mismo sobre las ganancias, aparte para que un cambio en
  sus rampas no esconda lo demás;
- `todos-los-efectos`: los 17, con valores que no son los de fábrica;
- `slides-y-kits`: slides, multisample con capas, kit por teclas, Slicer y clips
  de audio estirados;
- `voz-autotune`: una voz sintética con Autotune como efecto y, en otra huella,
  la misma voz por el micro con Autotune en la entrada.

Se abren como en la app (`parseProject`, con sus migraciones), se compilan y se
renderizan. La huella, las medidas y la tolerancia son las de arriba.

**Los archivos no se editan ni se regeneran nunca.** `corpus/baseline.json`
guarda el sha256 de cada uno: si uno cambia, el test se pone rojo y
`golden:update` se niega a escribir. Para vigilar algo nuevo se añade otro
proyecto, no se retoca uno de estos.

**Un cambio de sonido a propósito** se acepta con el comando de siempre. El motivo
queda en la ficha del proyecto que cambió (`changes`), así que se puede leer qué
ha cambiado desde la v3.24 y por qué:

```bash
npm run golden:update -- --only voz-autotune-entrada --accept "la entrada ya no hace de peine"
```

Que muerde está medido. A la reverb se le añadió un parámetro cuyo valor de
fábrica no cambia nada en la ficha, pero que el DSP lee con otro valor cuando
falta (el amortiguado, 0,05 más). El banco de arriba siguió verde entero, 32 de
32, porque sus proyectos sí traen el parámetro. El corpus se puso rojo en 11 de
17. Con +0,05 dB en la salida del compresor salta un fixture del banco y nueve
del corpus.

El primer caso ya no puede pasar: desde la v4.0 el compilador rellena lo que le
falta a un proyecto con el valor de fábrica, y `missing-params-v1.test.ts`
comprueba que el DSP supone ese mismo valor.

## Añadir un fixture

Uno nuevo en `GOLDEN_FIXTURES` (o `GOLDEN_OPUS_FIXTURES`), con su `covers`
diciendo qué cambio de sonido cubre. Después `npm run golden:update` para verlo
como NUEVO y `--accept` para fijarlo. **Renombrar un fixture pierde su línea
base**: el test lo detecta comparando las dos listas en las dos direcciones,
pero conviene saberlo antes.

## v3.20: Autotune v2 (diff aceptado)

- **`fx-autotune-hard`** cambió en 30 medidas, todas de la banda > 6 kHz
  (total +2,7 dB; ventana 6/8 +3,1 dB). El fixture no fija `mode`, así que
  suena en **Directo** (el de fábrica, el mismo tipo de desplazador de dos
  cabezas que la v3.19, ahora con retardo fijo y detector nuevo). Medido
  contra la entrada: la «s» de ruido blanco de las ventanas 5-6 la apagaba el
  viejo −2,55 dB y ahora pasa exacta (0,00 dB, retardo puro); en las ventanas
  de vocal la banda alta solo tiene residuos 85-110 dB por debajo de la voz.
  LUFS, peak y graves/medios quedan dentro de tolerancia.
- **`fx-autotune-formant`** es nuevo: modo **Formantes** (TD-PSOLA; se llamó «Calidad» mientras se desarrollaba), velocidad
  50 ms, humanize 0,5, `noteMask` = solo la tónica (correcciones de −3 y
  +2,3 st) y formante −2: fija la conservación de formantes y el desplazamiento
  de formante, que el fixture duro no ejercita.
- Las pruebas por medidas del DSP (error de tono, formantes, latencia, clics,
  alocaciones) viven en `autotune-v1` y `autotune-v2`; ver `docs/AUTOTUNE.md`.

### v3.20, segundo diff aceptado: rondas del crítico de sonido

Tras el primer `--accept`, un crítico independiente midió el Autotune con voz
real (rap seco, voz femenina) y vocales sintéticas en cuatro rondas, y cada
ronda cambió el DSP. Sobre la línea base de arriba:

- **`fx-autotune-hard`** (Directo): 18 medidas, la peor en la banda > 6 kHz,
  ventana 2/8, −1,24 dB. Es la elección de nota nueva (por eventos sostenidos
  sobre el centro suavizado, en vez de umbral fijo) y la decisión de voz:
  LUFS, peak, graves y medios quedan en tolerancia.
- **`fx-autotune-formant`** (modo 0, renombrado de «Calidad» a «Formantes»):
  50 medidas, la peor +1,67 dB en la banda alta de la ventana 8/8. El
  nivelador de dos bandas que compensa la caída de hasta −2,4 dB al
  transponer, la guarda de octava y el corte a retardo puro cuando no hay
  corrección.
- Los otros 27 renders y los 2 flujos Opus, iguales bit a bit.

## v3.23: compensación de latencia de inserts (PDC, diff aceptado)

Hasta aquí la `latency` de un efecto solo se usaba en la cadena de ENTRADA. En
la mesa no se compensaba nada: una pista con Autotune sonaba 240 muestras tarde
(Directo, 5 ms) o 832 (Formantes, 17 ms) respecto al beat, en la reproducción y
en el export; el limitador, 64. Contra un doble sin afinar eso es un filtro
peine en la voz (auditoría 2026-12-17, 02-H3).

Ahora el kernel suma la latencia de los slots encendidos (canal y pista), la
propaga por el grafo del mixer y retrasa cada rama más rápida hasta la más
lenta de su destino (lo directo a la pista, los canales con latencia, rutas y
envíos; el seco de un slot con `mix` < 1 también). El render recorta del
principio la latencia que queda en el master (`KernelCore.outputLatency`), así
que el export queda alineado con el timeline.

| Fixture | Qué cambió | Por qué se acepta |
| --- | --- | --- |
| `fx-master-chain` | solo el hash; ninguna medida fuera de 0,01 dB | limitador en el master: el audio es el de antes adelantado 64 muestras, bit a bit |
| `fx-autotune-hard` | solo el hash; ninguna medida fuera de 0,01 dB | adelantado 240 muestras, bit a bit |
| `fx-autotune-formant` | solo el hash; ninguna medida fuera de 0,01 dB | adelantado 832 muestras, bit a bit |

Los otros 27 renders y los 2 flujos Opus, iguales bit a bit. El desplazamiento
exacto se comprobó comparando los renders de antes y de después muestra a
muestra; la cancelación de un impulso con su inverso por dos pistas (una con
el efecto) la fija `test/pdc-v1.test.ts`.

## v3.23: el fin de nota cae en su muestra (diff aceptado)

El note-on siempre fue exacto, pero el note-off iba a granularidad de BLOQUE:
el kernel soltaba la voz en la muestra 0 del bloque en que caía su final. Cada
nota se acortaba entre 0 y 127 muestras (hasta 2,7 ms; un 5 % de un hat de
1/32 a 140 BPM), distinto nota a nota según dónde cayera el bloque, y una nota
que nacía y moría dentro de un bloque sonaba entera en release (auditoría
2026-12-17, 02-H7). Ahora el render de la voz se parte en la muestra del final
(`renderInto` hasta ahí, `noteOff()`, el resto), y en el cierre del loop cada
voz se suelta en su muestra (la de su final, o la del cierre), no en la 0.

Las notas duran lo que dicen, así que lo que más se mueve es la cola (las
ventanas finales suben unas décimas de dB). Lo peor, por fixture:

| Fixture | Medida que más se mueve | Δ |
| --- | --- | --- |
| `inst-sub808-glide` | solo el hash; ninguna medida | — |
| `inst-synth-sweep` | ventana 8/8, high −42,35 → −41,64 dB | 0,70 dB |
| `inst-supersaw-chord` | ventana 7/8, LUFS −67,83 → −67,79 | 0,04 dB |
| `inst-fm-bell` | ventana 8/8, LUFS −72,90 → −72,75 | 0,16 dB |
| `inst-drums-kit0` / `kit2` | ventana 3/8, high −7,28 → −7,20 dB | 0,08 dB |
| `inst-drums-kit1` | ventana 3/8, high −5,38 → −5,31 dB | 0,07 dB |
| `inst-vox-vowels` | ventana 8/8, LUFS −52,14 → −51,98 | 0,16 dB |
| `inst-nova-default` | ventana 7/8, pico −25,65 → −25,50 dB | 0,15 dB |
| `inst-prisma-default` | ventana 8/8, pico −35,16 → −35,05 dB | 0,11 dB |
| `inst-sampler-pitched` | ventana 5/8, high −53,03 → −52,78 dB | 0,25 dB |
| `fx-reverb` | ventana 4/8, high −25,84 → −25,65 dB | 0,18 dB |
| `fx-convolver` | ventana 6/8, high −13,87 → −13,71 dB | 0,17 dB |
| `fx-vinyl` | ventana 4/8, pico −10,52 → −10,42 dB | 0,10 dB |
| `fx-delay` | ventana 3/8, high −12,73 → −12,64 dB | 0,09 dB |
| `fx-flanger` | ventana 4/8, high −26,83 → −25,92 dB | 0,91 dB |
| `fx-phaser` | ventana 4/8, pico −37,35 → −36,90 dB | 0,46 dB |
| `fx-autofilter` | ventana 5/8, pico −39,56 → −39,16 dB | 0,39 dB |
| `fx-autofilter-sweep` | ventana 5/8, high −36,25 → −36,82 dB | 0,56 dB |
| `fx-eq-smoothing` | ventana 5/8, LUFS −54,53 → −54,13 | 0,40 dB |
| `fx-strip-eq` | ventana 3/8, high −6,73 → −6,62 dB | 0,11 dB |
| `fx-distortion-bitcrush` | ventana 5/8, LUFS −42,84 → −42,28 | 0,56 dB |
| `fx-chorus-gate` | ventana 5/8, LUFS −59,21 → −58,80 | 0,41 dB |
| `fx-master-chain` | ventana 5/8, LUFS −52,85 → −52,56 | 0,28 dB |
| `opus-chord`, `opus-sub` | otro flujo (mismo tamaño) | — |

Iguales bit a bit: `inst-slicer-loop`, los tres `audio-clip-*` y los dos
`fx-autotune-*` (sus fuentes no son notas que terminen a mitad de bloque).
Los cambios grandes están todos en ventanas de −26 a −57 dB. La propiedad
(una nota desplazada N muestras suena igual, desplazada) la fija
`test/note-off-sample-v1.test.ts`.
