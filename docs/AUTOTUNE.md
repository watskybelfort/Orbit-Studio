# Orbit Autotune v2 y la grabación impresa

Diseño y contrato de la v3.20: el Autotune en tiempo real reescrito como un
afinador completo, y la posibilidad de **grabar la voz tal como se oye en el
monitor** (con el autotune ya puesto) sin perder la toma cruda.

Este documento es el contrato entre las piezas (`core`, `engine`, `ui`,
`collab`, `claude-bridge`). Si una pieza necesita salirse de él, se cambia
aquí primero.

---

## 1. Lo que había (v3.19)

- `engine/src/dsp/autotune.ts`: YIN diezmado (70 Hz–1 kHz fijo, sin guarda de
  octava) + desplazador de dos cabezas por líneas de retardo. Cuatro perillas
  (`root`, `scale`, `speed`, `amount`). El desplazador mueve las formantes con
  el tono: en correcciones grandes la voz suena a ardilla/hueca.
- La toma se capturaba SIEMPRE cruda, antes de ganancia y cadena
  (`kernel-core.ts`, bloque de entrada en vivo). El monitor sí pasaba por los
  inserts de la pista, así que el cantante se oía con autotune y se grababa sin él.

## 2. El DSP nuevo (`engine/src/dsp/autotune*.ts`)

Sigue siendo `kind: 'autotune'`, un `EffectUnit`, cero alocaciones en
`process()`. Los ids de parámetro de la v3.19 se conservan con el mismo
significado y el mismo valor por defecto, para que un `.orbit` viejo suene
igual de afinado (no bit a bit: el golden se acepta a conciencia).

### 2.1 Detector

- YIN/CMNDF sobre mono diezmado, con **rango por tipo de voz** (`range`):
  0 Aguda 110–1100 Hz · 1 Media 80–800 Hz (defecto) · 2 Grave 55–500 Hz ·
  3 Instrumento 50–1500 Hz. Rango más estrecho = ventana más corta = menos
  latencia y menos errores.
- **Guarda de octava**: un salto de ≥ 7 semitonos respecto al tono anterior
  solo se acepta si se confirma en dos detecciones seguidas; entre tanto se
  comprueban los candidatos τ/2 y 2τ y gana el más cercano al tono anterior si
  su CMNDF es comparable.
- **Sonoridad**: aperiodicidad (CMNDF mínima) + puerta RMS + tasa de cruces
  por cero (sibilantes) . `tracking` 0..1 mueve el umbral (0 = estricto, solo
  voz muy clara; 1 = relajado, voces con aire).
- Sostén de 60 ms en huecos del detector (como antes).

### 2.2 Corrector: TD-PSOLA en tiempo real

- Marcas de época sobre la entrada (picos guiados por el periodo detectado),
  granos de Hann de **dos periodos** centrados en cada marca, solapados en la
  salida con el espaciado `periodo / ratio`. Así el tono cambia y **las
  formantes se quedan** (la voz sigue siendo la del cantante).
- **Latencia FIJA** para una `range` y un `sr` dados: lo justo para tener dos
  periodos del tono más grave del rango + margen. La expone `latency` (§2.4).
  Fija es lo que permite alinear una toma impresa con una resta.
- Fuera de la voz (no sonoro) la salida es la entrada retrasada exactamente
  `latency` muestras; el paso sonoro↔no sonoro se funde en ~5 ms.
- `formant` (semitonos) re-muestrea cada grano: mueve las formantes sin tocar
  el tono («garganta»). `preserve = 0` vuelve al desplazamiento clásico que
  arrastra las formantes (el sonido «ardilla» como efecto buscado).

### 2.3 Parámetros (`core/src/model/params.ts`, bloque `autotune`)

| id | etiqueta | rango | defecto | qué hace |
|---|---|---|---|---|
| `root` | Tónica | 0–11 | 9 | igual que v3.19 |
| `scale` | Escala | índice de `AUTOTUNE_SCALES` | 2 | igual que v3.19 |
| `speed` | Velocidad | 0–400 ms | 0 | igual que v3.19 |
| `amount` | Cantidad | 0–1 | 1 | igual que v3.19 |
| `humanize` | Naturalidad | 0–1 | 0 | en notas sostenidas la velocidad efectiva se alarga hasta ×(1+8·humanize); los cambios de nota siguen a `speed` |
| `flex` | Flex | 0–1 | 0 | zona muerta: desviaciones de hasta `flex·100` cents de la nota se dejan como están; fuera de ella corrige |
| `vibrato` | Vibrato natural | 0–1 | 1 | cuánto del vibrato de entrada (desviación respecto al centro lento de la nota) sobrevive a la corrección |
| `vibDepth` | Vibrato añadido | 0–100 cents | 0 | vibrato sintético sobre la nota corregida |
| `vibRate` | Velocidad vibrato | 3–8 Hz | 5.5 | |
| `transpose` | Transponer | −24–24 st | 0 | se suma después de elegir la nota |
| `formant` | Formante | −12–12 st | 0 | §2.2 |
| `preserve` | Conservar formantes | 0/1 | 1 | §2.2 |
| `noteMask` | Notas | 0–4095 | 0 | bit k = clase de altura **relativa a la tónica** k activa. 0 = usa la escala |
| `range` | Voz | 0–3 | 1 | §2.1 (con `options`) |
| `tracking` | Detección | 0–1 | 0.5 | §2.1 |
| `midi` | Modo MIDI | 0/1 | 0 | 1 = afina a las notas que suenan en `slot.midiSource` (§4) |

Presets (`core/src/model/autotune-presets.ts`, puro): `AUTOTUNE_PRESETS`, lista
de `{ id, label, why, params }` — al menos *Trap duro*, *Reggaetón*,
*Natural*, *Boom bap suave*, *Robot extremo*, *Ardilla (sin formantes)*. Un
preset NO lleva `root`/`scale` (esos los da la tonalidad del tema). La cadena
vocal y el panel los usan; no se duplican valores en la UI.

### 2.4 Extensión de `EffectUnit` (`engine/src/dsp/effects.ts`)

Opcionales, para que ningún otro efecto tenga que cambiar:

```ts
/** Retardo que mete el efecto, en muestras. Constante mientras no cambien los params. */
readonly latency?: number;
/** Notas MIDI objetivo (modo MIDI): flags[0..127] = 1 si suena. Sin alocar. */
setTargetNotes?(flags: Uint8Array): void;
/**
 * Historial de tono desde la última llamada, en `out` (preasignado por quien
 * llama), de 4 en 4: [midiEntrada, midiObjetivo, midiSalida, sonoro(0|1)].
 * Devuelve cuántos puntos escribió (≤ out.length/4). Sin voz: midi = NaN.
 */
readPitch?(out: Float32Array): number;
```

## 3. Efectos de entrada y toma impresa

Modelo tipo «input FX» de Reaper: lo que va en la entrada se graba; lo que va
en los inserts se aplica al reproducir.

### 3.1 Modelo (`core`)

- `MixerTrack.inputSlots?: (EffectSlot | null)[]`, longitud `INPUT_SLOTS = 4`.
  Ausente = sin efectos de entrada (los `.orbit` viejos abren igual).
- `EffectSlot.midiSource?: Id` — id de canal cuyas notas manda el modo MIDI.
- `Project.printedTakes?: Record<Id, PrintedTake>` (pool por clip, como
  `vocalTunes`, mismo saneo y misma poda):

```ts
export interface PrintedTake {
  clipId: Id;
  /** La toma cruda del micro, sin efectos de entrada. */
  rawSampleId: Id;
  /** La toma impresa (lo que se oyó en el monitor). */
  printedSampleId: Id;
  /** Copia de los slots de entrada activos al grabar (para devolverlos como insert). */
  chain: EffectSlot[];
}
```

- Comandos nuevos (todos por el bus, con inverso, en `command-schema`,
  `collab/roles` y las herramientas de `claude-bridge`):
  - `setInputEffect { trackIndex, slotIndex, slot | null }`
  - `patchInputEffect { trackIndex, slotIndex, patch }` (enabled/mix/params/midiSource)
  - `setInputEffectParam { trackIndex, slotIndex, param, value }`
  - `moveEffectToInput { trackIndex, slotIndex }` → primer hueco de entrada
    (y `moveInputToEffect` al revés, primer hueco de inserts). Un paso de undo.
  - `usePrintedTake { clipId, use: 'raw' | 'printed' }` — `raw` pone
    `clip.sampleId = rawSampleId` y, si la pista del clip no tiene ya un
    autotune en inserts, copia `chain` a sus primeros huecos libres (ids
    nuevos). `printed` deshace lo del sample (los inserts no se quitan solos).
  - El comando que registra la toma impresa al grabar puede ser el
    `batch` habitual del grabador + `setPrintedTake { clipId, take | null }`.
- Todo lo que recorre `track.slots` buscando efectos (seguir tonalidad en
  `setProjectKey`/`autotuneFollowsKey`, ids de entidades, diff, validación,
  plantillas, grupos, recuento de samples) tiene que contemplar también
  `inputSlots`. Los ParamRef de automatización **no** apuntan a slots de
  entrada (no hay automatización de algo que no se reproduce).
- `SampleRefCount`/GC cuentan `rawSampleId` y `printedSampleId`.
- `tuneSourceSampleId` (Afinar al tema, offline): si el clip tiene toma
  impresa y suena la impresa, se analiza la cruda (afinar lo afinado acumula
  artefactos).

### 3.2 Motor (`engine`)

- `compile.ts` pasa `inputSlots` por pista y resuelve `midiSource` a índice de
  canal.
- En el kernel, por ruta de entrada (la implícita incluida):
  `crudo → [captura cruda] → ganancia → cadena de entrada de SU pista → [captura impresa] → (si monitor) suma a la pista, antes de sus inserts`.
  Cada ruta tiene SUS instancias de la cadena (clave `${slot.id}@${ruta}`):
  dos micros en la misma pista no comparten detector.
- La cadena de entrada solo se procesa si se escucha (monitor o captura).
- `InputCaptureChunk` gana `printedL?/printedR?` (mismos tamaños que el
  crudo, solo si la pista de la ruta tiene entrada activa) y `inputLatency`
  (suma de `latency` de los slots activos). `MeterFrame.inputCaptureL/R`
  sigue siendo crudo.
- Reproducción y render offline **ignoran** `inputSlots`.
- Modo MIDI: por bloque, para cada slot con `midi = 1` y `midiSource`, el kernel
  llena un `Uint8Array(128)` preasignado con las notas vivas de ese canal
  (secuenciador + teclado en vivo) y llama `setTargetNotes`.
- Medidor de afinación: mensaje UI→kernel `{ type: 'watchTune'; slotId: string | null }`.
  El kernel llama `readPitch` de ESE slot (insert o entrada; de entrada, la
  instancia de la primera ruta) cada bloque sobre un buffer preasignado de
  64 puntos y lo publica en `MeterFrame.tune?: Float32Array` (4 floats por
  punto, solo los nuevos desde el frame anterior) + `MeterFrame.tuneLatency?: number`.

### 3.3 Grabador (`ui/state/recorder.ts`)

- Si el chunk trae `printed*`, el grabador junta las dos tomas. Al cerrar:
  se descartan las primeras `inputLatency` muestras de la impresa (alineación),
  se escriben los dos WAV, el clip usa la impresa y se registra
  `PrintedTake` en el mismo batch (un paso de undo).
- Pre-roll, compensación de latencia de la interfaz y carriles de toma
  funcionan igual para las dos.

### 3.4 UI

- Mixer: sección «Entrada» encima de los inserts de cada pista (4 huecos),
  con menú «Grabar con este efecto (mover a entrada)» / «Mover a inserts».
  Insignia «IMPRESO» en la pista con entrada activa.
- Menú de grabar: interruptor **«Grabar con autotune»** — mueve el autotune de
  la pista de grabación a la entrada, o inserta uno con el preset del estilo y
  la tonalidad del tema si no hay. Apagarlo lo devuelve a inserts.
- Cadena vocal: «Imprimir el autotune al grabar» (activado por defecto) pone el
  autotune en la entrada en vez de en el slot 1.
- Clip de audio con toma impresa: «Usar la voz cruda» / «Usar la impresa».
- Panel del Autotune (`editors/autotune/`): gráfica de tono en vivo en **SVG**
  (entrada vs objetivo vs salida, con las notas de la escala de fondo; SVG con
  tokens CSS, no canvas — así no hace falta paleta literal), afinador
  (aguja de cents), teclado de 12 notas para `noteMask`, presets, perillas
  agrupadas (Afinación · Carácter · Detección · MIDI con selector de canal).
  Lo abre el editor de efecto del Mixer y de FxTab para `kind === 'autotune'`,
  tanto en inserts como en entrada.

## 4. Pruebas que lo sostienen

- DSP: error de tono de salida < 5 cents en vocales sintéticas 80–800 Hz;
  formantes: el centroide espectral de la envolvente se mueve < 3 % al
  desplazar ±4 st con `preserve = 1` (y ≫ con `preserve = 0`); sin errores
  de octava en una voz grave con 2.º armónico fuerte; latencia medida = `latency`;
  cero alocaciones; ruido sale con su nivel; MIDI manda sobre la escala.
- Motor: la captura impresa de una voz desafinada sale afinada y alineada
  (± 1 muestra tras restar `inputLatency`) con la cruda; dos rutas en la misma
  pista no comparten estado; la reproducción ignora la entrada.
- Core: comandos con inverso, schema, saneo del pool, recuento de samples,
  seguir la tonalidad también en entrada.
- UI: módulos puros (grabador: juntar y recortar; panel: geometría de la
  gráfica, noteMask ↔ teclas; toggle de grabar) sin jsdom.
- Golden: `fx-autotune-hard` cambia (aceptado con motivo) y entra un fixture
  `fx-autotune-formant` (natural, con corrección grande).

---

## 5. Cómo quedó (v3.20, tras cuatro rondas de crítico independiente)

Lo construido se sale del contrato en estos puntos, a propósito:

- **Dos modos** (`mode`, `static`), con latencia FIJA en los dos:
  - **Directo** (1, de fábrica): el desplazador de dos cabezas, con el
    detector nuevo y todos los controles de afinación. A 48 kHz, 4,0 / 5,0 /
    6,0 / 6,0 ms (Aguda / Media / Grave / Instrumento). Es el modo para
    cantar escuchándose y el que mejor trata la voz grave. Transponer en
    Directo arrastra las formantes, y `formant` / `preserve` no actúan: lo
    avisa el panel (`autotuneWarnings`).
  - **Formantes** (0): TD-PSOLA con marcas enganchadas por correlación.
    Formantes exactas al transponer o con `formant`. Más latencia
    (9,8 / 17,3 / 18,9 / 20,7 ms), así que es para mezclar. Se llamó
    «Calidad» hasta que el crítico midió que, al corregir voz grave real,
    daña más tramas que Directo (8,9 % frente a 2,8 %).
- **Rango Media** detecta desde 60 Hz (el contrato decía 80): un rap de
  62-95 Hz se afina con el rango de fábrica.
- **Elección de nota** por eventos sostenidos sobre el centro suavizado, no
  por el tono instantáneo con histéresis fija: sin trinos entre notas
  vecinas, sin pegarse a la nota anterior, y la nota se olvida al empezar
  cada frase. Límite medido: un semitono cantado 40 c corto tarda ~90 ms en
  cambiar (~220 ms con vibrato), porque decidir antes devuelve el trino.
- `setInputEffectParam` usa `key` (como `setEffectParam`), no `param`.
- `InputCaptureChunk.inputLatency` es opcional en el tipo; el kernel lo manda
  siempre.
- `usePrintedTake 'raw'` no copia la cadena a inserts si el clip va al
  Master, y las copias llevan ids deterministas (`<slot>@<clip>`).
- Las perillas de efecto viajan al motor por mensaje directo
  (`ui/state/engine-fast-path.ts`), sin recompilar.

Las medidas de cada ronda y los WAV para oírlas están fuera del repo, en
`out/critico-autotune/` (rondas 1-4).

## 6. v3.24: que no suene raro, que se ponga solo y que sea fácil

Sin parámetros nuevos ni cambio de latencia (a 48 kHz: 240 muestras en
Directo y 832 en Formantes). Todo lo de sonido está MEDIDO, no escuchado.

### 6.1 Detector (`autotune-detector.ts`)

- **Octava**: si T y 2T (o T/2) son comparables en la CMNDF decide
  `octaveOf()`, que compara la señal preenfatizada a frecuencia completa. Evita
  la octava arriba en «i»/«u» y la octava abajo en voz con aire.
- **Puerta de nivel** absoluta Y relativa a la voz que canta (`voiceRms`):
  −20 dB para empezar, −28 dB para seguir. Se relaja 14 dB (`GATE_OWN`) para
  una lectura muy periódica que continúa la nota, así que la frase suave que
  sigue a un grito se afina desde la primera sílaba.
- **Voz con ruido**: si la lectura no es limpia (`AIR_APER`), el periodo sale de
  la diferencia promediada unos 11 ms.

### 6.2 Control (`autotune.ts`, `onDetect`)

- Una lectura que salta más de un semitono no mueve nota ni corrección hasta
  que otras la confirman (`COHERENT_HOPS`). Era el gorgoteo en consonantes y
  finales de palabra.
- Al transponer, una lectura aún no creída pero periódica sale transpuesta sin
  afinar, en vez de en seco.
- Regresión en `autotune-v3.test.ts`, con la voz sintética de `autotune-voz.ts`.

### 6.3 Se pone solo

Al encender «Escucharme» o al empezar una toma, la voz pasa por un Autotune en
la cadena de ENTRADA, con la tonalidad del tema, modo Directo y el estilo del
género. La decisión es pura (`monitor/auto-tune-model.ts`,
`autoTuneDecision`): devuelve el comando o el motivo para no ponerlo. Reutiliza
`recordAutotuneTarget`, así que evita el insert del bombo. No duplica uno que ya
esté, no pisa sus ajustes y, si el usuario lo quitó, no vuelve solo.

`tuneForTake()` corre antes de que el grabador copie la cadena, venga la toma
del botón REC, del menú o de la paleta. En `localStorage`, no en el proyecto:
`orbit.autotune.auto` (preferencia), `.voice`, `.seen` (pistas donde ya hubo uno)
y `.view`.

### 6.4 Vista Simple

`editors/autotune/simple-model.ts` (puro) y `SimpleTune.tsx`, el mismo componente
en el panel y en «Escucharme en vivo». La **Fuerza** 0–100 mueve `speed`,
`amount`, `humanize`, `flex` y `vibrato`, y pasa exactamente por los presets: 25
boom-bap-suave, 50 natural, 75 reggaeton, 100 trap-duro. Si en Avanzada quedó algo
que no cae en la curva, muestra «≈ N» y no lo pisa.

### 6.5 Límites conocidos

- Con el beat por altavoces y nadie cantando, el detector afina el beat
  alrededor del 52 % del tiempo: hay que usar auriculares. Resolverlo pide el
  máster como referencia.
- Voz muy susurrada en agudo: alrededor de un tercio de las lecturas cae en otra
  octava (antes, dos tercios), y se calla más cuando duda.
- Rap grave con Trap duro: el desvío p90 a la nota sube de 34–40 a 47–53 cents
  frente a la v3.23. Voz rasposa: la parte afinada baja de un 92 % a un 82 %.
