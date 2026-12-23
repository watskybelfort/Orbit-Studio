/**
 * Orbit Autotune v2: afinación EN TIEMPO REAL como efecto (docs/AUTOTUNE.md §2).
 *
 * Lo pidió el flujo del producto —trap/reggaetón con la voz afinada a la
 * escala del tema— y no cabe en «Afinar al tema» (render offline): aquí la voz
 * entra por el micro y tiene que salir afinada mientras se graba.
 *
 * ── Las piezas ───────────────────────────────────────────────────────────────
 *
 * DETECTOR (`autotune-detector.ts`). YIN diezmado con rango por tipo de voz,
 * guarda de octava, sonoridad (aperiodicidad + RMS + cruces por cero) y
 * periodo refinado a tasa completa. Una detección cada ~2,5 ms.
 *
 * CONTROL. De cada detección sale la corrección en semitonos:
 *
 *   centro   = el tono de entrada suavizado (~150 ms): la nota «que se canta»
 *              sin el vibrato; salta a la entrada en un cambio de nota y
 *              sigue rápido 80 ms después
 *   nota     = la de la escala / `noteMask` / notas MIDI; se elige al empezar
 *              la frase (cuando el ataque deja de deslizarse) y solo cambia
 *              por EVENTOS sostenidos en el tiempo (ver NOTE_ARRIVED): ni
 *              trina entre dos notas ni se pega a la anterior
 *   flex     = si |centro − nota| ≤ flex·100 cents, la nota objetivo es el
 *              propio centro (no se corrige); entre 1 y 1,5 veces esa zona se
 *              funde hacia la nota, para que no haya escalón
 *   A        = suavizado de (nota − entrada) con la constante de `speed`
 *              (×(1+8·humanize) en notas sostenidas)
 *   B        = lo mismo con (centro − entrada)
 *   corr     = amount·(A + (1 − vibrato)·((centro − entrada) − B))
 *              + transpose + vibrato añadido
 *
 * Con `vibrato = 1` (defecto) `corr = amount·A`: EXACTAMENTE la corrección
 * de la v3.19 —los cuatro parámetros viejos significan lo mismo y un `.orbit`
 * viejo afina igual—. Lo que sobrevive del vibrato es lo que deja pasar la
 * velocidad: nada a 0 ms (el salto duro del trap), casi todo a 80 ms. Con
 * `vibrato = 0` el término extra quita también ese resto: la nota llega con
 * la velocidad elegida pero recta, sin el vibrato del cantante.
 *
 * DOS CORRECTORES (`mode`), con el mismo detector y el mismo control:
 *
 * PARA QUÉ SIRVE CADA MODO (crítico, ronda 3): DIRECTO para cantar y afinar
 * (5 ms, el de fábrica; con voz grave real corrigiendo daña menos tramas:
 * 2,1 % frente a 8,4 %); FORMANTES para transponer y mover formantes, donde es
 * exacto (±0,0 st al transponer, ±4,00 st con `formant`). La opción 0 se
 * llamaba «Calidad», que prometía lo que no es: mejor afinador.
 *
 * FORMANTES (`mode = 0`): TD-PSOLA en tiempo real. Marcas de análisis sobre la
 * entrada, una por periodo (la primera de cada tramo sobre el pico de la onda;
 * las siguientes a un periodo detectado de distancia, enganchadas a la onda
 * por correlación con la anterior), cada una con su periodo y su corrección.
 * En la salida, marcas de síntesis separadas `periodo / ratio`; en cada una
 * se pone un grano de Hann de DOS periodos de la entrada centrado en la marca
 * de análisis más cercana a su instante (tiempo de salida − latencia) de las
 * que ya pueden sonar. Así el tono cambia y la envolvente espectral —las
 * formantes, la voz del cantante— se queda. `formant` re-muestrea cada grano
 * (mueve las formantes sin tocar el tono) y `preserve = 0` re-muestrea por el
 * propio ratio: el desplazamiento clásico que arrastra las formantes.
 *
 * DIRECTO (`mode = 1`, el de fábrica): el desplazador de la v3.19 —dos cabezas
 * de lectura que leen al ritmo `ratio` con fundido de Hann en contrafase y que
 * renacen, cada una cuando su peso es 0, a un número entero de periodos de la
 * otra—, ahora centrado en un retardo FIJO. Arrastra las formantes con el tono
 * (`formant`/`preserve` no aplican), pero en las correcciones de afinar
 * (≤ 1 st, < 6 % de formante) no se oye, y es lo que deja cantar escuchándose.
 * Es el defecto porque un `.orbit` de la v3.19 no trae `mode` y así suena
 * como sonaba.
 *
 * ── Latencia FIJA ────────────────────────────────────────────────────────────
 *
 * Fija para un modo, un rango y una `sr`: lo que no es voz sale retrasado
 * exactamente `latency`, y es lo que permite alinear una toma impresa
 * restándola.
 *
 * Formantes: L = Pmax + 32, con Pmax el periodo del tono más grave del rango. Un
 * grano de dos periodos centrado en su marca empieza a sonar medio grano (un
 * periodo) antes de su centro, y en ese momento su marca y todo lo que va a
 * leer tienen que existir ya: con L = Pmax, la marca de análisis más cercana
 * al instante del grano está como mucho un periodo antes del presente. A
 * 48 kHz: Aguda 469 (9,8 ms) · Media 832 (17,3 ms; Media baja a 60 Hz) ·
 * Grave 905 (18,9 ms) · Instrumento 992 (20,7 ms). (La primera versión usaba 2·Pmax + 32 para
 * elegir siempre la marca más cercana; medido, con el enganche a la onda las
 * garantías son las mismas a mitad de latencia.)
 *
 * Directo: 4 / 5 / 6 / 6 ms (192 / 240 / 288 / 288 muestras a 48 kHz). Las
 * cabezas pasan por ese retardo a mitad de su vida; el sincronismo a la otra
 * cabeza las corre como mucho medio periodo, y si eso las hiciera leer el
 * futuro se corren periodos enteros hacia atrás (en las notas más graves del
 * rango la voz sale algo después de `latency`; lo que no es voz, nunca).
 *
 * En los dos, fuera de la voz la salida es la entrada retrasada L, y el paso
 * se funde en 5 ms. Un hueco breve del detector dentro de una vocal («voz
 * débil»: algo aperiódica, con nivel y sin cruces de sibilante) se sostiene
 * corregido hasta 60 ms; una «s» o el silencio salen en seco. En Formantes,
 * además, un grano que no cambia nada (sin corrección ni formante) también
 * sale en seco: con `amount` 0 Formantes es un retardo exacto;
 * como una nota que no necesita corrección sale del corrector idéntica a la
 * entrada retrasada L, el fundido no se oye.
 *
 * ── Hilo de audio ────────────────────────────────────────────────────────────
 *
 * Cero alocaciones en `process()`, `setParams()`, `setTargetNotes()` y
 * `readPitch()`: anillos, marcas, granos e historial se reservan en el
 * constructor para el peor rango a esta `sr`. El `mix` del slot lo aplica
 * `FxSlot`, con la señal seca retrasada lo mismo que la afinada.
 */

import { AUTOTUNE_SCALES, SCALES } from '@orbit/core';
import { choice } from './choice';
import type { EffectUnit } from './effects';
import { AUTOTUNE_RANGES, PitchDetector } from './autotune-detector';
import { Biquad } from './filters';

/** Marcas de análisis vivas (potencia de 2). Sobra: ≤ ~60 en el peor caso. */
const MARKS = 512;
const MARK_MASK = MARKS - 1;
/** Granos que pueden sonar a la vez (subir 2 octavas con formante abajo ≈ 16). */
const GRAINS = 32;
/** Tabla de Hann sobre u ∈ [−1, 1]. */
const HANN_N = 2048;
/** Puntos del historial de tono que guarda `readPitch` (4 floats cada uno). */
const POINTS = 512;
const LATENCY_MARGIN = 32;
/** Constante del nivelador de Formantes (ver `process`). */
const AGC_SEC = 0.08;
/** Corte entre las dos bandas del nivelador. */
const AGC_SPLIT_HZ = 2500;
const HOLD_SEC = 0.06;
const XFADE_SEC = 0.005;
/**
 * CAMBIO DE NOTA por eventos, no por una distancia fija (crítico, rondas 1 y 2).
 * Con la nota elegida por el tono instantáneo y 0,15 st de histéresis, una
 * voz entre dos notas con vibrato trinaba; con 0,4 st sobre el centro, un
 * semitono al que se llega 30 c corto se quedaba 490 ms en la nota anterior.
 * Ahora la nota que suena solo cambia cuando:
 *  - RÁPIDO: la entrada ha LLEGADO a ≤ `NOTE_ARRIVED` de otra nota permitida
 *    y se ha ido ≥ `NOTE_LEFT` de la que suena, durante `NOTE_ARRIVED_SEC`
 *    (un semitono cantado hasta 32 c corto, en 7,5 ms);
 *  - LENTO: otra nota queda más cerca por ≥ `NOTE_NEARER` durante
 *    `NOTE_NEARER_SEC` ACUMULADOS (el contador suma mientras se cumple y
 *    resta a mitad de ritmo mientras no: el ruido del detector no lo deshace).
 *    Sin vibrato mira la media de 10 ms: 40 c corto cambia en ~85 ms. Con
 *    vibrato mira la media de un ciclo entero (`BOX_SEC`, que lo quita): una
 *    voz en el punto medio exacto con ±25 c no cambia, y 40 c corto con ese
 *    vibrato cambia en ~220 ms. No actúa en los `NOTE_NEARER_HOLD_SEC` que
 *    siguen a un cambio de nota o al inicio de frase: es cuando aún no se sabe
 *    si hay vibrato (el primer valle de ±25 c pasa ~73 ms del otro lado).
 *    Volver por aquí a la nota que se acaba de dejar pide `NOTE_BACK`: una
 *    nota fuera de escala que cae entre dos (el Sol# de La menor natural,
 *    sostenido con vibrato) pasa como mucho una vez a la más cercana y se
 *    queda (en la ronda 3 alternaba La-Sol-La-Sol dentro de la misma nota);
 *  - INMEDIATO: la media de 10 ms se aleja más de `NOTE_JUMP_NOW` y ya está a
 *    ≤ `NOTE_JUMP_NEAR` de otra nota (saltos de tono). Con la entrada suelta y
 *    sin lo segundo, la cresta del vibrato de un Sol# fuera de escala (a 1 st
 *    de Sol y de La) más el ruido del detector «saltaba» (ronda 3).
 * La cresta de un vibrato de ±60 c sobre Mi se queda a 0,36 st de Fa: no llega.
 */
const NOTE_ARRIVED = 0.32;
/**
 * Las decisiones de nota usan la media de las últimas `NOTE_AVG` detecciones
 * (10 ms): el detector lee la cresta de un vibrato con ±0,1 st de ruido, y una
 * cresta real a 0,36 st de la nota vecina «llegaba» por una lectura suelta.
 */
const NOTE_AVG = 4;
/**
 * Con VIBRATO (dos vueltas de ≥ `VIB_SEEN_ST` en los últimos
 * `VIB_SEEN_SEC`), «haber llegado» tiene que durar `NOTE_ARRIVED_VIB_SEC`:
 * la cresta de un vibrato de ±60 c sobre Mi la lee el detector a 0,30-0,35 st
 * de Fa (indistinguible de un semitono cantado 32 c corto) pero dura ~27 ms.
 */
const VIB_SEEN_ST = 0.25;
const VIB_SEEN_SEC = 0.3;
const VIB_TURN_ST = 0.1;
/** Medio ciclo máximo de un vibrato (≥ 3,8 Hz): notas de 150-250 ms no lo son. */
const VIB_HALF_SEC = 0.13;
const NOTE_ARRIVED_VIB_SEC = 0.035;
const NOTE_LEFT = 0.5;
const NOTE_ARRIVED_SEC = 0.0075;
const NOTE_NEARER = 0.15;
const NOTE_NEARER_SEC = 0.06;
const NOTE_NEARER_HOLD_SEC = 0.15;
const NOTE_BACK = 0.5;
/** Media de un ciclo de vibrato para la vía lenta (180 ms ≈ 5,5 Hz). */
const BOX_SEC = 0.18;
const BOX_MAX = 128;
const NOTE_JUMP_NOW = 1.5;
const NOTE_JUMP_NEAR = 0.5;
/**
 * LECTURAS CREÍBLES (v3.24). En el borde de una consonante o al apagarse una
 * palabra el YIN da 1-3 lecturas sueltas que nadie ha cantado (44 → 47,5; 45 →
 * 36 → 40 → 43). Cada una movía la corrección, y con ella la nota, durante
 * 5-10 ms: medido en 18 tomas reales de rap, 29 saltos de corrección por
 * segundo y 22 notas de menos de 45 ms por segundo —el gorgoteo que hacía
 * «rara» la voz hablada—. Una cuerda vocal no cambia más de `COHERENT_ST`
 * entre dos detecciones (2,5 ms): una lectura que lo hace no se cree hasta que
 * `COHERENT_HOPS` más la siguen (las muy periódicas, `COHERENT_CLEAR`, valen
 * por dos, y si además repiten la anterior al detalle basta con una), salvo que vuelva a `COHERENT_BACK_ST`
 * del último tono bueno. Mientras, si la voz ya sonaba afinada la
 * corrección se queda como estaba; si sonaba en seco (tras una consonante o un
 * silencio), sigue en seco.
 */
const COHERENT_ST = 1;
const COHERENT_HOPS = 3;
const COHERENT_CLEAR = 0.1;
/** Peor que esto no suma: ruido que se parece a sí mismo un par de veces. */
const COHERENT_POOR = 0.25;
const COHERENT_STILL_ST = 0.05;
const COHERENT_BACK_ST = 0.5;
/**
 * Dentro de la vocal, un paso de más de `WOBBLE_ST` que no continúa al anterior
 * (un deslizamiento de verdad acelera poco a poco) espera UNA detección: el
 * YIN lee a veces un pulso irregular medio semitono fuera y, a velocidad 0, la
 * corrección lo copiaba entero.
 */
const WOBBLE_ST = 0.6;
/**
 * Al TRANSPONER, una lectura que aún no se cree no puede sonar en seco: serían
 * trozos una octava por debajo del resto («Ardilla»: del 4,9 al 13,4 % de las
 * tramas de rap grave). Si es así de periódica es voz: se transpone sin afinar.
 */
const UNSURE_APER = 0.25;
/**
 * Un salto de nivel solo es un ataque (y suelta la voz) si la onda no se repite:
 * de una «m» o una «l» a la vocal también se dobla el nivel, y soltarla ahí
 * dejaba hasta 50 ms de sílaba en seco.
 */
const ATTACK_APER = 0.5;
/** Un paso previo de esto en la misma dirección ya anuncia el deslizamiento. */
const WOBBLE_LEAD_ST = 0.1;
/**
 * INICIO DE FRASE: mientras el tono se mueve más de `ONSET_STABLE_ST` en
 * 10 ms (el portamento con el que se ataca, que suele empezar despacio), no se
 * corrige y no se elige nota, como mucho `ONSET_SEC`. Elegirla con la primera detección
 * comprometía la nota con el tono de mitad del deslizamiento (la de la frase
 * anterior, en la entrada del crítico) y el ataque salía 187 c lejos, peor
 * que la voz cruda.
 */
const ONSET_SEC = 0.06;
/** Quieto = se mueve menos de esto en `ONSET_SPAN` detecciones (10 ms). */
const ONSET_STABLE_ST = 0.08;
const ONSET_SPAN = 4;
/**
 * Atajo: `ONSET_STILL_STEPS` pasos seguidos de menos de esto y el ataque ya
 * está quieto (10 ms). Estricto: el detector repite casi el mismo valor en
 * detecciones seguidas también a mitad de un deslizamiento.
 */
const ONSET_STILL_ST = 0.012;
const ONSET_STILL_STEPS = 3;
/**
 * Tras un cambio de nota, durante este tiempo la nota se re-elige con el
 * centro rápido (`SETTLE_CENTER_SEC`) y poca histéresis: la entrada del
 * cambio suele estar todavía en el portamento y no debe fijar la nota.
 */
const SETTLE_SEC = 0.08;
const SETTLE_CENTER_SEC = 0.025;
/** Histéresis durante el asentamiento (pequeña: deja corregir, no parpadear). */
const SETTLE_HYSTERESIS = 0.15;
/** Constante del centro lento de la nota (separa el vibrato). */
const CENTER_SEC = 0.15;
/** Una nota cuenta como sostenida desde aquí… */
const SUSTAIN_FROM_SEC = 0.1;
/** …y del todo a partir de aquí más esto. */
const SUSTAIN_RAMP_SEC = 0.15;
/** Base de `humanize` cuando `speed` es 0 (si no, a 0 ms no haría nada). */
const HUMANIZE_BASE_MS = 15;
/** El vibrato añadido entra en este tiempo tras cada cambio de nota. */
const VIB_RAMP_SEC = 0.2;
/*
 * Formantes en Media se dimensiona para 60 Hz (832 muestras, 17,3 ms), no para
 * 80 (632, 13,2 ms), aunque el crítico (ronda 2) propuso separar la detección
 * de la latencia. Medido con su rap de 62-95 Hz en Media: con 632 la fracción
 * en nota baja de 0,76 a 0,73 y los ataques que pierden > 3 dB pasan del 6,8 %
 * al 13,6 % (el grano no cabe y la marca llega hasta un periodo tarde). Formantes
 * no es el modo del monitor (Directo: 5 ms); ahí pesa más la calidad.
 */
/** Modo Directo: retardo fijo por rango (ms). Ver la cabecera. */
const DIRECT_LATENCY_MS = [4, 5, 6, 6];
/** Retardo mínimo de una cabeza del Directo: margen de la interpolación. */
const DIRECT_MIN_DELAY = 4;
/** Ventana del Directo: ≥ 12 ms y múltiplo de dos periodos (como la v3.19). */
const DIRECT_MIN_WINDOW_SEC = 0.012;
/** …salvo que la excursión no quepa en el retardo; entonces nunca < 4 ms. */
const DIRECT_FLOOR_WINDOW_SEC = 0.004;

// Índices de `AutotuneUnit.ctl`: el estado de control que es un double.
/** Nivel de la detección anterior (para ver un ataque en un hueco). */
const C_LAST_RMS = 0;
/** Centro suavizado del tono de entrada (MIDI). */
const C_CENTER = 1;
/** Inicio de frase: muestras que quedan para elegir nota. */
const C_ONSET_LEFT = 2;
/** Muestras que quedan del asentamiento tras un cambio de nota. */
const C_SETTLE_LEFT = 3;
/** Tiempo acumulado (muestras) con otra nota más cerca del tono suavizado. */
const C_NEARER_ACC = 4;
/** Las dos correcciones suavizadas (hacia la nota y hacia el centro). */
const C_CTRL_A = 5;
const C_CTRL_B = 6;
const C_VIB_PHASE = 7;
/** Corrección (semitonos) y periodo de la última detección con voz. */
const C_CUR_CORR = 8;
const C_CUR_P = 9;
/** Suma móvil de la media de un ciclo de vibrato (ver `boxBuf`). */
const C_BOX_SUM = 10;
/** Vueltas del tono: extremos y las dos últimas (instante, amplitud). */
const C_EXT_HI = 11;
const C_EXT_LO = 12;
const C_TURN_T0 = 13;
const C_TURN_T1 = 14;
const C_TURN_A0 = 15;
const C_TURN_A1 = 16;
/** Marcas de análisis: la siguiente, y desde dónde hay voz en el tren. */
const C_NEXT_MARK = 17;
const C_VOICED_FROM = 18;
/** Nivelador de Formantes: 0 → 1 en los primeros AGC_SEC de voz procesada… */
const C_AGC_WARM = 19;
/** …y la energía de lo procesado y de lo seco, en dos bandas. */
const C_E_WET_LO = 20;
const C_E_DRY_LO = 21;
const C_E_WET_HI = 22;
const C_E_DRY_HI = 23;
/** Directo: ventana de las cabezas y razón de tono. */
const C_D_WIN = 24;
const C_D_RATIO = 25;
/** Centro del próximo grano de síntesis. */
const C_S_NEXT = 26;
/** Tono de la detección anterior con voz, creída o no (ver `COHERENT_ST`). */
const C_PREV_IN = 27;
/** Paso de tono de la detección anterior (ver `WOBBLE_ST`). */
const C_PREV_STEP = 28;
/** Último tono creído (ver `COHERENT_BACK_ST`). */
const C_GOOD_IN = 29;
const C_COUNT = 30;

function nextPow2(n: number): number {
  let p = 1;
  while (p < n) p <<= 1;
  return p;
}

export class AutotuneUnit implements EffectUnit {
  private readonly sr: number = 0;
  private readonly det: PitchDetector;

  // Entrada
  private readonly bufL: Float32Array;
  private readonly bufR: Float32Array;
  private readonly mask: number = 0;
  /** Muestras procesadas desde el principio (tiempo absoluto). */
  private now = 0;

  // Geometría del rango
  private range = -1;
  /** 0 = Formantes (TD-PSOLA), 1 = Directo (dos cabezas). */
  private mode = -1;
  private lat = 0;
  private pMax = 0;

  // Marcas de análisis
  private readonly mPos = new Float64Array(MARKS);
  private readonly mP = new Float64Array(MARKS);
  private readonly mCorr = new Float64Array(MARKS);
  private readonly mVoiced = new Uint8Array(MARKS);
  private markCount = 0;
  private chain = false;
  /** Marcas colocadas en el tren actual (la primera no tiene a quién engancharse). */
  private chainMarks = 0;

  // Síntesis
  private synth = false;
  private selK = 0;
  private readonly gS = new Float64Array(GRAINS);
  private readonly gT = new Float64Array(GRAINS);
  private readonly gH = new Float64Array(GRAINS);
  private readonly gFr = new Float64Array(GRAINS);
  private readonly gGain = new Float64Array(GRAINS);
  private readonly gV = new Uint8Array(GRAINS);
  private gCount = 0;
  private readonly hann = new Float64Array(HANN_N + 2);
  /**
   * Fundido voz ↔ resto, en `xfBox[0]`. En un `Float64Array` y no en un campo
   * por la misma razón que `dHead` (ver allí): se escribe por muestra.
   */
  private readonly xfBox = new Float64Array(1);
  private readonly xfStep: number = 0;
  /** Paso-altos (Butterworth de 2.º orden) que separan las bandas; la baja es el resto. */
  private readonly hpWetL = new Biquad();
  private readonly hpWetR = new Biquad();
  private readonly hpDry = new Biquad();
  private readonly agcCoef: number = 0;

  // Directo: dos cabezas de lectura con fundido de Hann en contrafase.
  /**
   * Estado por muestra de las dos cabezas: [fase, retardo 1, retardo 2]. En un
   * `Float64Array` y no en campos, a propósito: se escribe en cada muestra, y
   * con campos (que V8 tenía en representación genérica en esta clase) cada
   * escritura era un HeapNumber nuevo — ~1,3 MB/s con voz, visto en el código
   * máquina de `processDirect` (perfilador de heap, `alloc-dsp-heap-v1`).
   */
  private readonly dHead = Float64Array.of(0.5, 0, 0);
  private readonly dMinWin: number = 0;
  private readonly dFloorWin: number = 0;
  private readonly dMaxDelay: number = 0;

  /**
   * Estado de control en doubles, con índices `C_*` (ver su lista arriba del
   * archivo). En un `Float64Array` y no en campos, por lo mismo que `dHead`:
   * en esta clase V8 guardaba esos campos sin representación de double, y
   * cada escritura en una detección (~200 por segundo) era un HeapNumber
   * nuevo — 50-80 KB/s entre `onDetect`, `pickNote`, `startChain`…
   * (`alloc-dsp-heap-v1`).
   */
  private readonly ctl = new Float64Array(C_COUNT);

  // Control
  private readonly holdSamples: number = 0;
  private holdLeft = 0;
  private curVoiced = false;
  /** Detecciones seguidas sin voz y sin ser «voz débil». */
  private strongGap = 0;
  /** Detecciones seguidas que concuerdan con la anterior (ver `COHERENT_ST`). */
  private coherent = 0;
  /** La detección anterior ya esperó por `WOBBLE_ST`: no se espera dos veces. */
  private wobbled = false;
  /** Suena transpuesta pero sin afinar, a la espera de creerse (`UNSURE_APER`). */
  private unsure = false;
  private heldNote = -1;
  private centerInit = false;
  /** Detecciones seguidas con la entrada lejos del centro. */
  private arrivedCount = 0;
  /** La última nota que se dejó (volver a ella por la vía lenta pide NOTE_BACK). */
  private lastLeft = -1;
  private readonly boxBuf = new Float64Array(BOX_MAX);
  private boxLen = 1;
  private boxPos = 0;
  private boxFill = 0;
  /** Vueltas del tono: dirección (los extremos y las dos últimas, en `ctl`). */
  private turnDir = 0;
  private readonly avgBuf = new Float64Array(NOTE_AVG);
  private avgPos = 0;
  private avgFill = 0;
  /** Detecciones vistas en el ataque y sus tonos (anillo de ONSET_SPAN + 1). */
  private stableCount = 0;
  private stillSteps = 0;
  private readonly onsetHist = new Float64Array(ONSET_SPAN + 1);
  private settleCoef = 0;
  private sinceNote = 0;
  private centerCoef = 0;

  // Parámetros
  private root = 9;
  private readonly scaleMask = new Uint8Array(12);
  private readonly activeMask = new Uint8Array(12);
  private noteMask = 0;
  private scaleIndex = 2;
  private speedMs = 0;
  private amount = 1;
  private humanize = 0;
  private flexSt = 0;
  private vibKeep = 1;
  private vibDepth = 0;
  private vibRate = 5.5;
  private transpose = 0;
  private formantF = 1;
  private preserve = true;
  private tracking = 0.5;
  private midiMode = false;
  /** Con estos parámetros el efecto no puede cambiar nada (ver `spawn`). */
  private neutral = false;

  // Modo MIDI
  private readonly targetFlags = new Uint8Array(128);
  private targetCount = 0;

  // Historial para readPitch
  private readonly pts = new Float32Array(POINTS * 4);
  private ptsHead = 0;
  private ptsTail = 0;

  constructor(sr: number) {
    this.sr = sr;
    this.det = new PitchDetector(sr);
    let pMaxAll = 0;
    for (let r = 0; r < AUTOTUNE_RANGES.length; r++) pMaxAll = Math.max(pMaxAll, PitchDetector.maxPeriod(sr, r));
    this.maxLatency = pMaxAll + LATENCY_MARGIN;
    const ring = nextPow2(4 * pMaxAll + LATENCY_MARGIN + 256);
    this.bufL = new Float32Array(ring);
    this.bufR = new Float32Array(ring);
    this.mask = ring - 1;
    for (let i = 0; i <= HANN_N + 1; i++) {
      const u = Math.min(1, (2 * i) / HANN_N - 1);
      this.hann[i] = 0.5 + 0.5 * Math.cos(Math.PI * u);
    }
    this.xfStep = 1 / Math.max(1, XFADE_SEC * sr);
    this.agcCoef = 1 - Math.exp(-1 / (AGC_SEC * sr));
    this.hpWetL.highpass(AGC_SPLIT_HZ, Math.SQRT1_2, sr);
    this.hpWetR.highpass(AGC_SPLIT_HZ, Math.SQRT1_2, sr);
    this.hpDry.highpass(AGC_SPLIT_HZ, Math.SQRT1_2, sr);
    this.dMinWin = DIRECT_MIN_WINDOW_SEC * sr;
    this.dFloorWin = DIRECT_FLOOR_WINDOW_SEC * sr;
    this.dMaxDelay = ring - 8;
    this.holdSamples = Math.round(HOLD_SEC * sr);
    this.clearCtl();
    this.setParams({});
  }

  /** `ctl` recién creado: todo a 0 menos estos (los de las vueltas los pone también `resetControl`). */
  private clearCtl(): void {
    this.ctl.fill(0);
    this.ctl[C_EXT_HI] = -Infinity;
    this.ctl[C_EXT_LO] = Infinity;
    this.ctl[C_TURN_T0] = -Infinity;
    this.ctl[C_TURN_T1] = -Infinity;
    this.ctl[C_D_WIN] = 1;
    this.ctl[C_D_RATIO] = 1;
  }

  /** Retardo del efecto en muestras: fijo para un `mode`, un `range` y una `sr`. */
  get latency(): number {
    return this.lat;
  }

  /** El de «Formantes» con la voz más grave: el mayor de todos. */
  readonly maxLatency: number;

  setParams(p: Record<string, number>): void {
    const root = choice(p['root'], 12, 9);
    const scaleIndex = choice(p['scale'], AUTOTUNE_SCALES.length, 2);
    const noteMask = Math.max(0, Math.min(4095, Math.round(p['noteMask'] ?? 0)));
    if (root !== this.root || scaleIndex !== this.scaleIndex || noteMask !== this.noteMask || this.range < 0) {
      this.root = root;
      this.scaleIndex = scaleIndex;
      this.noteMask = noteMask;
      const steps = SCALES[AUTOTUNE_SCALES[scaleIndex]!];
      for (let i = 0; i < 12; i++) this.scaleMask[i] = steps ? 0 : 1;
      if (steps) for (let i = 0; i < steps.length; i++) this.scaleMask[steps[i]! % 12] = 1;
      for (let i = 0; i < 12; i++) this.activeMask[i] = noteMask > 0 ? (noteMask >> i) & 1 : this.scaleMask[i]!;
      // Una nota sostenida que deja de pertenecer a la escala no se queda.
      this.heldNote = -1;
    }
    this.speedMs = Math.max(0, Math.min(400, p['speed'] ?? 0));
    this.amount = clamp01(p['amount'] ?? 1);
    this.humanize = clamp01(p['humanize'] ?? 0);
    this.flexSt = clamp01(p['flex'] ?? 0);
    this.vibKeep = clamp01(p['vibrato'] ?? 1);
    this.vibDepth = Math.max(0, Math.min(100, p['vibDepth'] ?? 0)) / 100;
    this.vibRate = Math.max(3, Math.min(8, p['vibRate'] ?? 5.5));
    this.transpose = Math.max(-24, Math.min(24, p['transpose'] ?? 0));
    this.formantF = Math.pow(2, Math.max(-12, Math.min(12, p['formant'] ?? 0)) / 12);
    this.preserve = (p['preserve'] ?? 1) >= 0.5;
    this.midiMode = (p['midi'] ?? 0) >= 0.5;
    this.neutral = this.amount === 0 && this.transpose === 0 && this.formantF === 1 && this.vibDepth === 0;
    const range = choice(p['range'], AUTOTUNE_RANGES.length, 1);
    const tracking = clamp01(p['tracking'] ?? 0.5);
    const mode = (p['mode'] ?? 1) >= 0.5 ? 1 : 0;
    if (range !== this.range || mode !== this.mode) {
      this.range = range;
      this.mode = mode;
      this.tracking = tracking;
      this.det.configure(range, tracking);
      this.pMax = PitchDetector.maxPeriod(this.sr, range);
      this.lat =
        mode === 1
          ? Math.round((DIRECT_LATENCY_MS[range]! * this.sr) / 1000)
          : this.pMax + LATENCY_MARGIN;
      this.centerCoef = 1 - Math.exp(-this.det.hopSamples / (CENTER_SEC * this.sr));
      this.settleCoef = 1 - Math.exp(-this.det.hopSamples / (SETTLE_CENTER_SEC * this.sr));
      this.boxLen = Math.max(1, Math.min(BOX_MAX, Math.round((BOX_SEC * this.sr) / this.det.hopSamples)));
      this.resetState();
    } else if (tracking !== this.tracking) {
      this.tracking = tracking;
      this.det.configure(range, tracking);
    }
  }

  /** Notas MIDI objetivo del modo MIDI: flags[n] ≠ 0 si suena. */
  setTargetNotes(flags: Uint8Array): void {
    let count = 0;
    const n = Math.min(128, flags.length);
    for (let i = 0; i < 128; i++) {
      const v = i < n && flags[i]! !== 0 ? 1 : 0;
      this.targetFlags[i] = v;
      count += v;
    }
    if (count !== this.targetCount) this.heldNote = -1;
    this.targetCount = count;
  }

  /**
   * Historial de tono desde la última llamada: [midiEntrada, midiObjetivo,
   * midiSalida, sonoro] por punto (uno por detección, ~2,5 ms). Sin voz, NaN.
   * Si `out` no cabe todo, lo que falta queda para la siguiente llamada.
   */
  readPitch(out: Float32Array): number {
    if (this.ptsHead - this.ptsTail > POINTS) this.ptsTail = this.ptsHead - POINTS;
    const max = out.length >> 2;
    let k = 0;
    while (k < max && this.ptsTail < this.ptsHead) {
      const at = (this.ptsTail % POINTS) * 4;
      out[4 * k] = this.pts[at]!;
      out[4 * k + 1] = this.pts[at + 1]!;
      out[4 * k + 2] = this.pts[at + 2]!;
      out[4 * k + 3] = this.pts[at + 3]!;
      this.ptsTail++;
      k++;
    }
    return k;
  }

  reset(): void {
    this.bufL.fill(0);
    this.bufR.fill(0);
    this.now = 0;
    this.strongGap = 0;
    this.wobbled = false;
    this.clearCtl();
    this.resetState();
  }

  private resetState(): void {
    this.det.reset();
    this.markCount = 0;
    this.chain = false;
    this.synth = false;
    this.selK = 0;
    this.gCount = 0;
    this.xfBox[0] = 0;
    this.ctl[C_E_WET_LO] = 0;
    this.ctl[C_AGC_WARM] = 0;
    this.ctl[C_E_DRY_LO] = 0;
    this.ctl[C_E_WET_HI] = 0;
    this.ctl[C_E_DRY_HI] = 0;
    this.hpWetL.reset();
    this.hpWetR.reset();
    this.hpDry.reset();
    this.holdLeft = 0;
    this.curVoiced = false;
    this.dHead[1] = this.lat;
    this.dHead[2] = this.lat;
    this.dHead[0] = 0.5;
    this.ctl[C_D_RATIO] = 1;
    this.resetControl();
  }

  private resetControl(): void {
    this.heldNote = -1;
    this.centerInit = false;
    this.arrivedCount = 0;
    this.ctl[C_NEARER_ACC] = 0;
    this.lastLeft = -1;
    this.boxPos = 0;
    this.boxFill = 0;
    this.ctl[C_BOX_SUM] = 0;
    this.avgFill = 0;
    this.avgPos = 0;
    this.turnDir = 0;
    this.ctl[C_EXT_HI] = -Infinity;
    this.ctl[C_EXT_LO] = Infinity;
    this.ctl[C_TURN_T0] = -Infinity;
    this.ctl[C_TURN_T1] = -Infinity;
    this.ctl[C_TURN_A0] = 0;
    this.ctl[C_TURN_A1] = 0;
    this.ctl[C_ONSET_LEFT] = 0;
    this.stableCount = 0;
    this.coherent = 0;
    this.unsure = false;
    this.ctl[C_SETTLE_LEFT] = 0;
    this.ctl[C_CTRL_A] = 0;
    this.ctl[C_CTRL_B] = 0;
    this.ctl[C_CUR_CORR] = this.transpose;
    this.sinceNote = 0;
  }

  /**
   * Una vuelta del tono en el instante `n`, con la amplitud de los extremos de
   * ahora. La amplitud se lee aquí y no llega de argumento: un double que
   * cruza una llamada sin inlinear sale empaquetado.
   */
  private recordTurn(n: number): void {
    this.ctl[C_TURN_T1] = this.ctl[C_TURN_T0]!;
    this.ctl[C_TURN_A1] = this.ctl[C_TURN_A0]!;
    this.ctl[C_TURN_T0] = n;
    this.ctl[C_TURN_A0] = this.ctl[C_EXT_HI]! - this.ctl[C_EXT_LO]!;
  }

  /** ¿Es `note` una nota a la que se puede afinar ahora (MIDI o escala)? */
  private allowed(note: number): boolean {
    if (this.midiMode && this.targetCount > 0) return note >= 0 && note < 128 && this.targetFlags[note] === 1;
    return this.inMask(note);
  }

  private inMask(note: number): boolean {
    return this.activeMask[(((note - this.root) % 12) + 12) % 12] === 1;
  }

  /**
   * La nota permitida más cercana a `midi`; la que ya suena gana si está a
   * menos de `hyst` de diferencia. Los dos llegan por `PICK_IO` ([midi, hyst]),
   * no de argumento: era la mayor parte de la basura por detección (dos
   * doubles empaquetados por llamada, hasta cuatro llamadas por detección).
   * La nota que devuelve es un entero: no se empaqueta.
   */
  private pickNote(): number {
    const midi = PICK_IO[0]!;
    const hyst = PICK_IO[1]!;
    if (this.midiMode && this.targetCount > 0) {
      let best = -1;
      let bestDist = Infinity;
      for (let k = 0; k < 128; k++) {
        if (this.targetFlags[k] !== 1) continue;
        const d = Math.abs(k - midi);
        if (d < bestDist) {
          bestDist = d;
          best = k;
        }
      }
      const held = this.heldNote;
      if (held >= 0 && held < 128 && this.targetFlags[held] === 1 && Math.abs(midi - held) - bestDist < hyst) {
        best = held;
      }
      return best;
    }
    // Sin tono no hay nota: es lo que daba siempre (`Math.round(NaN)`, sin
    // vueltas en el bucle), dicho antes de pasar a enteros.
    if (Number.isNaN(midi)) return NaN;
    // `| 0`: notas MIDI, enteros pequeños. Con `best` y `k` en doubles, la
    // nota de vuelta y cada `k` del bucle salían empaquetados (mismos
    // valores: la nota elegida es la misma).
    let best = Math.round(midi) | 0;
    let bestDist = Infinity;
    const lo = (Math.floor(midi) - 7) | 0;
    const hi = (Math.ceil(midi) + 7) | 0;
    const root = this.root;
    const mask = this.activeMask;
    for (let k = lo; k <= hi; k++) {
      // = `inMask(k)`, escrito aquí.
      if (mask[(((k - root) % 12) + 12) % 12] !== 1) continue;
      const d = Math.abs(k - midi);
      if (d < bestDist) {
        bestDist = d;
        best = k;
      }
    }
    const held = this.heldNote;
    if (held >= 0 && this.inMask(held) && Math.abs(midi - held) - bestDist < hyst) best = held;
    return best;
  }

  /**
   * Un punto del historial: los tres tonos llegan en `PT_IO` y `v` (0|1) de
   * argumento. Por `PT_IO` y no de argumentos: tres doubles por detección que
   * salían empaquetados en la llamada (ver `PICK_IO`).
   */
  private pushPoint(v: number): void {
    const at = (this.ptsHead % POINTS) * 4;
    this.pts[at] = PT_IO[0]!;
    this.pts[at + 1] = PT_IO[1]!;
    this.pts[at + 2] = PT_IO[2]!;
    this.pts[at + 3] = v;
    this.ptsHead++;
    if (this.ptsHead >= 0x40000000) {
      // Que los contadores no pierdan precisión en sesiones eternas.
      const keep = Math.min(POINTS, this.ptsHead - this.ptsTail);
      const base = this.ptsHead - (this.ptsHead % POINTS);
      this.ptsHead -= base;
      this.ptsTail = this.ptsHead - keep;
      if (this.ptsTail < 0) {
        this.ptsHead += POINTS;
        this.ptsTail += POINTS;
      }
    }
  }

  /** Un punto del historial sin voz. */
  private pushGap(): void {
    PT_IO[0] = NaN;
    PT_IO[1] = NaN;
    PT_IO[2] = NaN;
    this.pushPoint(0);
  }

  /** Lo que sigue sonando mientras una lectura no se cree: el punto anterior. */
  private repeatPoint(): void {
    const at = ((this.ptsHead + POINTS - 1) % POINTS) * 4;
    PT_IO[0] = this.pts[at]!;
    PT_IO[1] = this.pts[at + 1]!;
    PT_IO[2] = this.pts[at + 2]!;
    this.pushPoint(this.pts[at + 3]!);
  }

  /** Gasta el sostén de un hueco; agotado, se olvida la nota y sale en seco. */
  private spendHold(hop: number): void {
    this.holdLeft -= hop;
    if (this.holdLeft > 0) return;
    this.chain = false;
    this.curVoiced = false;
    this.resetControl();
  }

  /** Una detección nueva: actualiza la corrección y el tren de marcas. */
  private onDetect(n: number): void {
    const det = this.det;
    const hop = det.hopSamples;
    const prevRms = this.ctl[C_LAST_RMS]!;
    this.ctl[C_LAST_RMS] = det.rms;
    if (!det.voiced) {
      if (this.chain) {
        // Un hueco de «voz débil» dentro de la vocal se sostiene CORREGIDO:
        // soltarlo a seco 5-10 ms en mitad de una palabra mezclaba la voz
        // corregida con la cruda (dos tonos a la vez; era la mayor parte de
        // la pérdida de periodicidad en rap grave). Una «s» o el silencio sí
        // salen en seco. Hacen falta DOS detecciones no débiles seguidas para
        // soltar: el borde de cualquier perturbación da una sola (la ventana
        // mezcla ruido y vocal) y bastaba para dejar la voz cruda 5-10 ms.
        this.strongGap = det.weak ? 0 : this.strongGap + 1;
        // Y un salto de nivel de ≥ 6 dB en el hueco es un ataque nuevo (una
        // oclusiva): se suelta en el acto, o la ráfaga pasaba por el corrector
        // con la corrección vieja y se cancelaba en parte.
        // Si aun así la onda se repite, no es un ataque (ver `ATTACK_APER`).
        const attack = det.rms > 2 * prevRms && !(det.weak && det.aperiodicity < ATTACK_APER);
        if (this.strongGap >= 2 || attack) this.curVoiced = false;
        this.spendHold(hop);
      }
      if (!this.curVoiced) this.coherent = 0;
      this.pushGap();
      return;
    }
    const inM = det.midi;
    const believed = this.coherent;
    const step1 = inM - this.ctl[C_PREV_IN]!;
    if (believed > 0 && Math.abs(step1) <= COHERENT_ST) {
      const clear = det.aperiodicity < COHERENT_CLEAR;
      this.coherent = believed + (det.aperiodicity > COHERENT_POOR ? 0 : !clear ? 1 : Math.abs(step1) < COHERENT_STILL_ST ? COHERENT_HOPS : 2);
    } else {
      this.coherent = 1;
    }
    // Vuelve al tono de antes del hueco: es la misma voz, no hay que esperar.
    if (this.chain && Math.abs(inM - this.ctl[C_GOOD_IN]!) <= COHERENT_BACK_ST && this.coherent <= COHERENT_HOPS) {
      this.coherent = COHERENT_HOPS + 1;
    }
    const wobble =
      !this.wobbled && Math.abs(step1) > WOBBLE_ST && (step1 > 0 ? this.ctl[C_PREV_STEP]! : -this.ctl[C_PREV_STEP]!) < WOBBLE_LEAD_ST;
    this.wobbled = wobble;
    this.ctl[C_PREV_IN] = inM;
    this.ctl[C_PREV_STEP] = step1;
    // En el ataque de una frase no hace falta: ahí ya no se corrige ni se elige
    // nota hasta que el tono se queda quieto (`ONSET_SEC`).
    const onset = !this.centerInit || this.ctl[C_ONSET_LEFT]! > 0;
    if (!onset && (this.coherent <= COHERENT_HOPS || wobble)) {
      // Lectura todavía sin creer: ni nota, ni corrección, ni periodo nuevos.
      // El sostén se gasta igual que en un hueco: basura continua no lo alarga.
      if (this.chain) this.spendHold(hop);
      if (this.transpose !== 0 && this.chain && (!this.curVoiced || this.unsure) && det.aperiodicity < UNSURE_APER) {
        this.unsure = true;
        this.curVoiced = true;
        this.ctl[C_CUR_CORR] = this.transpose;
        this.ctl[C_CUR_P] = det.period > this.pMax ? this.pMax : det.period < 8 ? 8 : det.period;
        if (this.mode === 1) this.directWindow();
        PT_IO[0] = inM;
        PT_IO[1] = inM + this.transpose;
        PT_IO[2] = inM + this.transpose;
        this.pushPoint(1);
        return;
      }
      if (this.curVoiced) this.repeatPoint();
      else this.pushGap();
      return;
    }
    // Vuelve la voz tras sonar en seco dentro del sostén (la «t» entre dos
    // sílabas), o un salto que ya se cree: la nota se elige de nuevo. Con la
    // media de antes, un salto de 38 a 57 pasaba 2 ms por el 40.
    const resumed = !onset && (!this.curVoiced || believed <= COHERENT_HOPS);
    this.unsure = false;
    this.ctl[C_GOOD_IN] = inM;
    this.holdLeft = this.holdSamples;
    this.strongGap = 0;
    let period = det.period;
    if (period > this.pMax) period = this.pMax;
    if (period < 8) period = 8;
    const sr = this.sr;
    let fresh = resumed;
    let gliding = false;
    let slowSwitch = -1;
    if (!this.centerInit) {
      // Inicio de frase (tras silencio, o tras un hueco sin voz de verdad).
      this.ctl[C_CENTER] = inM;
      this.centerInit = true;
      this.ctl[C_ONSET_LEFT] = ONSET_SEC * sr;
      this.stableCount = 0;
      this.stillSteps = 0;
    }
    if (this.ctl[C_ONSET_LEFT]! > 0) {
      this.ctl[C_ONSET_LEFT]! -= hop;
      this.onsetHist[this.stableCount % (ONSET_SPAN + 1)] = inM;
      this.stableCount++;
      const seen = this.stableCount > ONSET_SPAN;
      const old = this.onsetHist[(this.stableCount - 1 - ONSET_SPAN + 10 * (ONSET_SPAN + 1)) % (ONSET_SPAN + 1)]!;
      const prev = this.onsetHist[(this.stableCount - 2 + 10 * (ONSET_SPAN + 1)) % (ONSET_SPAN + 1)]!;
      this.stillSteps = this.stableCount > 1 && Math.abs(inM - prev) < ONSET_STILL_ST ? this.stillSteps + 1 : 0;
      const still = this.stillSteps >= ONSET_STILL_STEPS || (seen && Math.abs(inM - old) < ONSET_STABLE_ST);
      if (this.coherent <= COHERENT_HOPS || (!still && this.ctl[C_ONSET_LEFT]! > 0)) {
        gliding = true;
        // Agotado el tiempo en una lectura que no se cree, se espera a otra.
        if (this.ctl[C_ONSET_LEFT]! <= 0) this.ctl[C_ONSET_LEFT] = hop;
        this.ctl[C_CENTER] = inM;
      } else {
        this.ctl[C_ONSET_LEFT] = 0;
        fresh = true;
      }
    }
    if (!gliding) {
      const held = this.heldNote;
      // Media de las últimas detecciones (ver NOTE_AVG).
      this.avgBuf[this.avgPos] = inM;
      this.avgPos = (this.avgPos + 1) % NOTE_AVG;
      if (this.avgFill < NOTE_AVG) this.avgFill++;
      let mAvg = 0;
      for (let k = 0; k < this.avgFill; k++) mAvg += this.avgBuf[k]!;
      mAvg /= this.avgFill;
      // Media de un ciclo de vibrato (suma móvil sobre un anillo preasignado).
      if (this.boxFill === this.boxLen) this.ctl[C_BOX_SUM]! -= this.boxBuf[this.boxPos]!;
      else this.boxFill++;
      this.boxBuf[this.boxPos] = mAvg;
      this.ctl[C_BOX_SUM]! += mAvg;
      this.boxPos = (this.boxPos + 1) % this.boxLen;
      // Vueltas del tono (para saber si hay vibrato).
      if (this.turnDir >= 0) {
        if (mAvg > this.ctl[C_EXT_HI]!) this.ctl[C_EXT_HI] = mAvg;
        else if (this.ctl[C_EXT_HI]! - mAvg > VIB_TURN_ST) {
          this.recordTurn(n);
          this.turnDir = -1;
          this.ctl[C_EXT_LO] = mAvg;
        }
      } else if (mAvg < this.ctl[C_EXT_LO]!) {
        this.ctl[C_EXT_LO] = mAvg;
      } else if (mAvg - this.ctl[C_EXT_LO]! > VIB_TURN_ST) {
        this.recordTurn(n);
        this.turnDir = 1;
        this.ctl[C_EXT_HI] = mAvg;
      }
      const vib =
        n - this.ctl[C_TURN_T1]! <= VIB_SEEN_SEC * sr &&
        this.ctl[C_TURN_T0]! - this.ctl[C_TURN_T1]! <= VIB_HALF_SEC * sr &&
        this.ctl[C_TURN_A1]! >= VIB_SEEN_ST &&
        this.ctl[C_TURN_A0]! >= VIB_SEEN_ST;
      const arrivedSec = vib ? NOTE_ARRIVED_VIB_SEC : NOTE_ARRIVED_SEC;
      if (!fresh && held >= 0 && this.allowed(held)) {
        PICK_IO[0] = mAvg;
        PICK_IO[1] = 0;
        const cand = this.pickNote();
        const jump = Math.abs(mAvg - held) > NOTE_JUMP_NOW && Math.abs(mAvg - cand) <= NOTE_JUMP_NEAR;
        if (cand !== held) {
          const dIn = Math.abs(mAvg - cand);
          const dHeld = Math.abs(mAvg - held);
          this.arrivedCount = dIn <= NOTE_ARRIVED && dHeld >= NOTE_LEFT ? this.arrivedCount + 1 : 0;
        } else {
          this.arrivedCount = 0;
        }
        const sp = vib ? this.ctl[C_BOX_SUM]! / this.boxFill : mAvg;
        let sCand = cand;
        if (vib) {
          PICK_IO[0] = sp;
          PICK_IO[1] = 0;
          sCand = this.pickNote();
        }
        const margin = sCand === this.lastLeft ? NOTE_BACK : NOTE_NEARER;
        if (
          this.sinceNote >= NOTE_NEARER_HOLD_SEC * sr &&
          sCand !== held &&
          Math.abs(sp - held) - Math.abs(sp - sCand) >= margin
        ) {
          this.ctl[C_NEARER_ACC]! += hop;
        } else {
          this.ctl[C_NEARER_ACC] = this.ctl[C_NEARER_ACC]! > 0.5 * hop ? this.ctl[C_NEARER_ACC]! - 0.5 * hop : 0;
        }
        if (jump || this.arrivedCount * hop >= arrivedSec * sr) {
          fresh = true;
        } else if (this.ctl[C_NEARER_ACC]! >= NOTE_NEARER_SEC * sr) {
          fresh = true;
          slowSwitch = sCand;
        }
      } else {
        fresh = true;
      }
      if (fresh && slowSwitch >= 0) {
        // Cambio por la vía lenta: sin asentamiento (con el centro rápido, la
        // cresta del vibrato la devolvía a la anterior).
        this.lastLeft = held;
        this.ctl[C_CENTER] = mAvg;
        this.arrivedCount = 0;
        this.ctl[C_NEARER_ACC] = 0;
        this.ctl[C_SETTLE_LEFT] = 0;
      } else if (fresh) {
        if (held >= 0) this.lastLeft = held;
        this.ctl[C_CENTER] = inM;
        this.avgFill = 1;
        this.avgPos = 1;
        this.avgBuf[0] = inM;
        this.arrivedCount = 0;
        this.ctl[C_NEARER_ACC] = 0;
        this.ctl[C_SETTLE_LEFT] = SETTLE_SEC * sr;
      } else {
        const settling = this.ctl[C_SETTLE_LEFT]! > 0;
        this.ctl[C_SETTLE_LEFT]! -= hop;
        this.ctl[C_CENTER]! += (inM - this.ctl[C_CENTER]!) * (settling ? this.settleCoef : this.centerCoef);
      }
    }
    const center = this.ctl[C_CENTER]!;
    let note: number;
    if (gliding) note = -1;
    else if (slowSwitch >= 0) note = slowSwitch;
    else if (fresh) {
      PICK_IO[0] = inM;
      PICK_IO[1] = 0;
      note = this.pickNote();
    } else if (this.ctl[C_SETTLE_LEFT]! > 0) {
      PICK_IO[0] = center;
      PICK_IO[1] = SETTLE_HYSTERESIS;
      note = this.pickNote();
    }
    else note = this.heldNote;
    const changed = note !== this.heldNote;
    this.heldNote = note;
    if (changed) this.sinceNote = 0;
    else this.sinceNote += hop;

    // Flex: dentro de la zona muerta la nota objetivo es el propio centro.
    // En el deslizamiento del ataque, sin nota: la salida sigue a la entrada.
    let eff = gliding ? inM : note;
    const flex = this.flexSt;
    if (flex > 0 && !gliding) {
      const dev = Math.abs(center - note);
      if (dev <= flex) eff = center;
      else if (dev < 1.5 * flex) eff = center + (note - center) * ((dev - flex) / (0.5 * flex));
    }

    // Velocidad (con humanize en notas sostenidas).
    let sustain = (this.sinceNote - SUSTAIN_FROM_SEC * sr) / (SUSTAIN_RAMP_SEC * sr);
    sustain = sustain < 0 ? 0 : sustain > 1 ? 1 : sustain;
    const base = this.speedMs > HUMANIZE_BASE_MS ? this.speedMs : HUMANIZE_BASE_MS;
    const tauMs = this.speedMs + sustain * this.humanize * 8 * base;
    const coef = tauMs <= 0 ? 1 : 1 - Math.exp(-hop / ((tauMs * sr) / 1000));
    const dA = eff - inM;
    const dB = center - inM;
    this.ctl[C_CTRL_A]! += (dA - this.ctl[C_CTRL_A]!) * coef;
    this.ctl[C_CTRL_B]! += (dB - this.ctl[C_CTRL_B]!) * coef;
    let corr = this.amount * (this.ctl[C_CTRL_A]! + (1 - this.vibKeep) * (dB - this.ctl[C_CTRL_B]!)) + this.transpose;

    // Vibrato añadido, que entra después de cada cambio de nota.
    if (this.vibDepth > 0) {
      this.ctl[C_VIB_PHASE]! += (2 * Math.PI * this.vibRate * hop) / sr;
      if (this.ctl[C_VIB_PHASE]! > 2 * Math.PI) this.ctl[C_VIB_PHASE]! -= 2 * Math.PI;
      const ramp = Math.min(1, this.sinceNote / (VIB_RAMP_SEC * sr));
      corr += this.vibDepth * ramp * Math.sin(this.ctl[C_VIB_PHASE]!);
    }
    this.ctl[C_CUR_CORR] = corr;
    this.ctl[C_CUR_P] = period;
    this.curVoiced = true;
    // `directWindow` y `startChain` leen el periodo y la corrección de `ctl`,
    // recién escritos: de argumento, salían empaquetados (ver `PICK_IO`).
    if (this.mode === 1) this.directWindow();
    PT_IO[0] = inM;
    PT_IO[1] = eff + this.transpose;
    PT_IO[2] = inM + corr;
    this.pushPoint(1);

    if (!this.chain) this.startChain(n);
  }

  /** Empieza un tren de marcas: ancla en el pico de la onda y relleno hacia atrás. */
  private startChain(n: number): void {
    const period = this.ctl[C_CUR_P]!;
    const hi = Math.floor(n);
    const lo = Math.ceil(hi - period);
    const anchor = peakAnchor(this.bufL, this.bufR, lo, hi, this.mask);
    let low = n - this.lat - period;
    if (this.markCount > 0) {
      const last = (this.markCount - 1) & MARK_MASK;
      const after = this.mPos[last]! + 0.5 * this.mP[last]!;
      if (after > low) low = after;
    }
    const k = anchor > low ? Math.floor((anchor - low) / period) : 0;
    this.ctl[C_NEXT_MARK] = anchor - k * period;
    // El detector ve una ventana de ~2·Pmax: antes de eso, la voz aún no estaba.
    this.ctl[C_VOICED_FROM] = n - 2 * this.pMax;
    this.chain = true;
    // Frase nueva: el nivelador empieza de 1 y no arrastra la ganancia de la
    // anterior (con otra nota y otra vocal, daba +6 dB durante 300 ms).
    this.ctl[C_AGC_WARM] = 0;
    this.ctl[C_E_WET_LO] = 0;
    this.ctl[C_E_DRY_LO] = 0;
    this.ctl[C_E_WET_HI] = 0;
    this.ctl[C_E_DRY_HI] = 0;
    this.chainMarks = 0;
  }

  process(l: Float32Array, r: Float32Array, n: number): void {
    if (this.mode === 1) {
      this.processDirect(l, r, n);
      return;
    }
    const bufL = this.bufL;
    const bufR = this.bufR;
    const mask = this.mask;
    const lat = this.lat;
    const hann = this.hann;
    for (let i = 0; i < n; i++) {
      const now = this.now;
      const xl = l[i]!;
      const xr = r[i]!;
      const w = now & mask;
      bufL[w] = xl;
      bufR[w] = xr;

      if (this.det.tickPair(l, r, i)) this.onDetect(now);

      // ── Marcas de análisis ──
      if (this.chain) {
        // Cuánto puede correrse una marca al engancharse a la onda, escrito
        // aquí; y `lockMark` lee el periodo y la candidata de `ctl`. Con
        // doubles de argumento y de vuelta (aquí, en cada muestra) salían
        // empaquetados cuando el JIT no inlineaba.
        while (this.ctl[C_NEXT_MARK]! + Math.max(2, Math.ceil(0.04 * this.ctl[C_CUR_P]!)) <= now) {
          const k = this.markCount & MARK_MASK;
          let pos = this.ctl[C_NEXT_MARK]!;
          if (this.chainMarks > 0) {
            this.lockMark();
            pos = AT_G[0]!;
          }
          this.mPos[k] = pos;
          this.mP[k] = this.ctl[C_CUR_P]!;
          this.mCorr[k] = this.ctl[C_CUR_CORR]!;
          this.mVoiced[k] = this.curVoiced && pos >= this.ctl[C_VOICED_FROM]! ? 1 : 0;
          this.markCount++;
          this.chainMarks++;
          this.ctl[C_NEXT_MARK] = pos + this.ctl[C_CUR_P]!;
        }
      }

      // ── Marcas de síntesis: granos nuevos ──
      if (!this.synth && this.markCount > 0) this.startSynth(now);
      if (this.synth) this.spawn(now);

      // ── Suma de granos ──
      let wetL = 0;
      let wetR = 0;
      let bestW = -1;
      let voiced = 0;
      let g = 0;
      while (g < this.gCount) {
        const s = this.gS[g]!;
        const h = this.gH[g]!;
        const m = now - s;
        if (m >= h) {
          // Terminado: el último ocupa su hueco.
          const last = --this.gCount;
          this.gS[g] = this.gS[last]!;
          this.gT[g] = this.gT[last]!;
          this.gH[g] = this.gH[last]!;
          this.gFr[g] = this.gFr[last]!;
          this.gGain[g] = this.gGain[last]!;
          this.gV[g] = this.gV[last]!;
          continue;
        }
        if (m > -h) {
          const u = (m / h + 1) * (HANN_N / 2);
          const iu = Math.floor(u);
          const fu = u - iu;
          const win = hann[iu]! + (hann[iu + 1]! - hann[iu]!) * fu;
          if (win > bestW) {
            bestW = win;
            voiced = this.gV[g]!;
          }
          const wg = win * this.gGain[g]!;
          const pos = this.gT[g]! + m * this.gFr[g]!;
          const ip = Math.floor(pos);
          const f = pos - ip;
          // Por `AT_H`, como el Directo: con `hermite(…, f, …)` la fracción
          // y la lectura salían empaquetadas cuando el JIT no la inlineaba
          // (648 KB/s medidos con historia mezclada). Mismas cuentas.
          AT_H[0] = f;
          hermiteInto(bufL, ip, mask, 0, 2);
          hermiteInto(bufR, ip, mask, 0, 3);
          wetL += wg * AT_H[2]!;
          wetR += wg * AT_H[3]!;
        }
        g++;
      }

      // ── Fundido voz ↔ resto ──
      const target = voiced;
      const xfPrev = this.xfBox[0]!;
      if (xfPrev < target) this.xfBox[0] = Math.min(target, xfPrev + this.xfStep);
      else if (xfPrev > target) this.xfBox[0] = Math.max(target, xfPrev - this.xfStep);
      const d = (now - lat) & mask;
      const dryL = bufL[d]!;
      const dryR = bufR[d]!;
      const xf = this.xfBox[0]!;
      // Bandas (paso-alto y su resto exacto) de lo procesado y de lo seco.
      // Por `AT_HP` y `tickAt`: sin un double que cruce una llamada por
      // muestra (sin inlinear se empaquetaba; ver `Biquad.tickAt`).
      AT_HP[0] = wetL;
      AT_HP[1] = wetR;
      AT_HP[2] = dryL + dryR;
      this.hpWetL.tickAt(AT_HP, 0);
      this.hpWetR.tickAt(AT_HP, 1);
      this.hpDry.tickAt(AT_HP, 2);
      const hiL = AT_HP[0]!;
      const hiR = AT_HP[1]!;
      const dHi = AT_HP[2]!;
      if (xf > 0) {
        // Nivelador: la energía de los granos depende de cuánto se solapan y
        // de la fuente (la raíz de pOut/h la acertaba con armónicos 1/k, pero
        // con un pulso glotal real transponer +5 st bajaba 2,4 dB y mover el
        // formante −4 st, 2,1 dB; crítico, ronda 1). Se iguala a la de la
        // señal seca, que es la misma voz en el mismo instante, con 80 ms de
        // constante (varios periodos: no sigue la forma de onda, solo el
        // nivel). En DOS bandas, partidas a 2 kHz: lo que la voz tiene de
        // ruido (aire, el principio de una «s») no suma en fase al solapar
        // granos y perdía 1-3 dB arriba aunque el nivel total cuadrara (un
        // corte de un polo no separaba lo bastante: medido, no lo arreglaba).
        // Solo corre mientras suena lo procesado.
        const loL = wetL - hiL;
        const loR = wetR - hiR;
        const wLo = loL + loR;
        const wHi = hiL + hiR;
        const dLo = dryL + dryR - dHi;
        const c = this.agcCoef;
        this.ctl[C_E_WET_LO]! += (wLo * wLo - this.ctl[C_E_WET_LO]!) * c;
        this.ctl[C_E_DRY_LO]! += (dLo * dLo - this.ctl[C_E_DRY_LO]!) * c;
        this.ctl[C_E_WET_HI]! += (wHi * wHi - this.ctl[C_E_WET_HI]!) * c;
        this.ctl[C_E_DRY_HI]! += (dHi * dHi - this.ctl[C_E_DRY_HI]!) * c;
        let gLo = Math.sqrt((this.ctl[C_E_DRY_LO]! + 1e-12) / (this.ctl[C_E_WET_LO]! + 1e-12));
        let gHi = Math.sqrt((this.ctl[C_E_DRY_HI]! + 1e-12) / (this.ctl[C_E_WET_HI]! + 1e-12));
        // ±12 dB: al subir una octava una vocal de formantes graves (una «u»)
        // conservando las formantes, el fundamental cae donde la envolvente es
        // pobre y lo procesado queda ~12 dB por debajo en la banda baja; con
        // ±6 dB se quedaba 6 dB corto (crítico, ronda 2: −1,9 dB con +12).
        gLo = gLo < 0.25 ? 0.25 : gLo > 4 ? 4 : gLo;
        gHi = gHi < 0.25 ? 0.25 : gHi > 4 ? 4 : gHi;
        // En frío las dos energías parten de 0 y su cociente no dice nada
        // (al primer ataque daba ×2 y un frente más brusco que el de la voz):
        // la ganancia entra en los primeros 80 ms de voz procesada.
        if (this.ctl[C_AGC_WARM]! < 1) {
          this.ctl[C_AGC_WARM]! += c;
          const k = this.ctl[C_AGC_WARM]! > 1 ? 1 : this.ctl[C_AGC_WARM]!;
          gLo = 1 + (gLo - 1) * k;
          gHi = 1 + (gHi - 1) * k;
        }
        wetL = gLo * loL + gHi * hiL;
        wetR = gLo * loR + gHi * hiR;
      }
      l[i] = dryL + xf * (wetL - dryL);
      r[i] = dryR + xf * (wetR - dryR);
      this.now = now + 1;
    }
  }

  /** Arranca la síntesis en la primera marca cuyo grano aún no ha pasado. */
  private startSynth(now: number): void {
    let k = Math.max(this.selK, this.markCount - MARKS);
    for (; k < this.markCount; k++) {
      if (this.mPos[k & MARK_MASK]! + this.lat >= now) {
        this.synth = true;
        this.selK = k;
        this.ctl[C_S_NEXT] = this.mPos[k & MARK_MASK]! + this.lat;
        return;
      }
    }
    this.selK = this.markCount;
  }

  /**
   * Engancha una marca a la ONDA: la candidata (anterior + periodo detectado)
   * se corre hasta ±4 % de periodo a donde el periodo que acaba en ella más se
   * parece al que acaba en la marca anterior (diferencia cuadrática, solo con
   * muestras que ya han llegado, y parábola para la fracción).
   *
   * Sin esto, con la latencia de un periodo las marcas se colocan en el
   * presente con el periodo de una ventana del detector que va por detrás: en
   * un vibrato la distancia entre marcas no es el periodo de verdad, los granos
   * consecutivos no están en fase y el corrector duro dejaba 6,4 cents de
   * temblor (1,4 con las marcas medio periodo atrás, a costa de latencia).
   *
   * La candidata y el periodo salen de `ctl` (`C_NEXT_MARK`, `C_CUR_P`) y la
   * posición enganchada queda en `AT_G[0]`: ver `PICK_IO`.
   */
  private lockMark(): void {
    const cand = this.ctl[C_NEXT_MARK]!;
    const period = this.ctl[C_CUR_P]!;
    const prev = this.mPos[(this.markCount - 1) & MARK_MASK]!;
    // Cuánto puede correrse la marca (el mismo alcance que mira `process`).
    const reach = Math.max(2, Math.ceil(0.04 * period));
    const mask = this.mask;
    const bufL = this.bufL;
    const bufR = this.bufR;
    const w = Math.max(16, Math.round(period));
    const stride = w > 256 ? 2 : 1;
    const base = Math.round(cand);
    const pr = Math.round(prev);
    let best = 0;
    let bestV = Infinity;
    let vm = Infinity;
    let vp = Infinity;
    let last = Infinity;
    for (let o = -reach; o <= reach; o++) {
      const c = base + o;
      let sum = 0;
      for (let m = 0; m < w; m += stride) {
        const a = bufL[(c - m) & mask]! + bufR[(c - m) & mask]!;
        const b = bufL[(pr - m) & mask]! + bufR[(pr - m) & mask]!;
        const d = a - b;
        sum += d * d;
      }
      if (sum < bestV) {
        bestV = sum;
        best = o;
        vm = last;
        vp = Infinity;
      } else if (o === best + 1) {
        vp = sum;
      }
      last = sum;
    }
    let frac = 0;
    if (vm < Infinity && vp < Infinity) {
      const den = vm - 2 * bestV + vp;
      if (den > 1e-12) frac = Math.max(-0.5, Math.min(0.5, (0.5 * (vm - vp)) / den));
    }
    // El periodo de verdad respecto a la marca anterior (entera) más la fracción
    // que la anterior ya tenía: así el tren no acumula el redondeo.
    AT_G[0] = base + best + frac + (prev - pr);
  }

  /**
   * Medio grano de la marca k: dos periodos re-muestreados por `fr`, sin pasar
   * de lo que cabe en la latencia (formante abajo en el tono más grave).
   */
  /**
   * El re-muestreo `fr` del grano de la marca k en `AT_G[0]` y su medio grano
   * en `AT_G[1]`. Por `AT_G` y no devueltos: ver `PICK_IO`.
   */
  private grainInto(k: number): void {
    const kk = k & MARK_MASK;
    const fr = this.preserve ? this.formantF : this.formantF * Math.pow(2, this.mCorr[kk]! / 12);
    const h = this.mP[kk]! / fr;
    const cap = this.lat - 3;
    AT_G[0] = fr;
    AT_G[1] = h > cap ? cap : h;
  }

  /**
   * ¿Puede la marca k dar el grano centrado en `sNext`? Tiene que existir ya
   * (no más tarde que `now`) y estar lo bastante atrás como para que el grano
   * no lea muestras que todavía no han llegado: ni al empezar (medio grano
   * antes del centro) ni al acabar con el re-muestreo de `fr`.
   */
  private usable(k: number, now: number): boolean {
    const pos = this.mPos[k & MARK_MASK]!;
    if (pos > now - 3) return false;
    this.grainInto(k);
    const h = AT_G[1]!;
    const reach = Math.max(h, this.mP[k & MARK_MASK]! - h);
    return pos <= this.ctl[C_S_NEXT]! - reach - 3;
  }

  /**
   * Pone los granos cuyo inicio ya ha llegado. Con latencia de UN periodo la
   * marca más cercana al instante del grano a veces aún no existe; se usa la
   * más cercana de las que ya pueden sonar (como mucho un periodo antes).
   */
  private spawn(now: number): void {
    const lat = this.lat;
    for (let guard = 0; guard < GRAINS; guard++) {
      const target = this.ctl[C_S_NEXT]! - lat;
      let k = this.selK;
      if (k < this.markCount - MARKS) k = this.markCount - MARKS;
      while (
        k + 1 < this.markCount &&
        Math.abs(this.mPos[(k + 1) & MARK_MASK]! - target) <= Math.abs(this.mPos[k & MARK_MASK]! - target) &&
        this.usable(k + 1, now)
      ) {
        k++;
      }
      this.selK = k;
      const kk = k & MARK_MASK;
      const pos = this.mPos[kk]!;
      const period = this.mP[kk]!;
      if (Math.abs(pos - target) > 1.5 * period) {
        // Hueco entre dos trenes de marcas.
        if (k + 1 < this.markCount && this.mPos[(k + 1) & MARK_MASK]! > target) {
          this.selK = k + 1;
          this.ctl[C_S_NEXT] = this.mPos[(k + 1) & MARK_MASK]! + lat;
          continue;
        }
        if (!this.chain) {
          this.synth = false;
          this.selK = this.markCount;
        }
        return;
      }
      const corr = this.mCorr[kk]!;
      const ratio = Math.pow(2, corr / 12);
      let pOut = period / ratio;
      if (pOut < 2) pOut = 2;
      this.grainInto(k);
      const fr = AT_G[0]!;
      const h = AT_G[1]!;
      if (now < this.ctl[C_S_NEXT]! - h) return;
      if (this.gCount < GRAINS) {
        const g = this.gCount++;
        this.gS[g] = this.ctl[C_S_NEXT]!;
        this.gT[g] = pos;
        this.gH[g] = h;
        this.gFr[g] = fr;
        // Potencia: los granos se solapan h/pOut veces de media. Medido contra
        // la entrada en ±12 st, ±6 st de formante y preserve 0, la raíz es la
        // ley que menos se aparta (peor caso −1,0 dB, +12 st); ganancia 1 se
        // iba a +2,1 dB y la raíz cuarta a −1,8 dB. Sin corrección vale 1 y la
        // nota afinada sale idéntica a la entrada retrasada.
        this.gGain[g] = Math.sqrt(pOut / h);
        // Si los parámetros no pueden cambiar nada (`amount` 0, sin transponer,
        // sin formante ni vibrato añadido), cuenta como no-voz: sale la entrada
        // retrasada, idéntica. Con voz REAL (aperiódica, con fry) el PSOLA sin
        // tocarla coloreaba 1,5 dB de distancia espectral mediana. Se decide por
        // parámetros y no grano a grano: con una voz a ±8 c de la nota la
        // corrección cruzaba el umbral y el fundido entre lo seco y lo
        // procesado (que no están en fase) temblaba 71 c (crítico, ronda 2).
        this.gV[g] = this.neutral ? 0 : this.mVoiced[kk]!;
      }
      this.ctl[C_S_NEXT]! += pOut;
    }
  }

  // ── Modo Directo ───────────────────────────────────────────────────────────

  /**
   * Ventana del Directo para este periodo y esta corrección: ≥ 12 ms y múltiplo
   * de dos periodos (la de la v3.19), salvo que la excursión de una cabeza a lo
   * largo de su vida (|1 − ratio|·ventana) no quepa alrededor del retardo fijo;
   * entonces se acorta, nunca por debajo de 4 ms.
   */
  private directWindow(): void {
    const period = this.ctl[C_CUR_P]!;
    const corr = this.ctl[C_CUR_CORR]!;
    const ratio = Math.pow(2, corr / 12);
    this.ctl[C_D_RATIO] = ratio;
    const two = 2 * period;
    let w = two * Math.max(1, Math.ceil(this.dMinWin / two));
    const step = Math.abs(1 - ratio);
    if (step > 1e-9) {
      const budget = (2 * (this.lat - DIRECT_MIN_DELAY)) / step;
      if (w > budget) w = Math.max(this.dFloorWin, budget);
    }
    this.ctl[C_D_WIN] = w;
  }

  private processDirect(l: Float32Array, r: Float32Array, n: number): void {
    const bufL = this.bufL;
    const bufR = this.bufR;
    const mask = this.mask;
    const lat = this.lat;
    const hann = this.hann;
    const maxD = this.dMaxDelay;
    const head = this.dHead;
    for (let i = 0; i < n; i++) {
      const now = this.now;
      const xl = l[i]!;
      const xr = r[i]!;
      const w = now & mask;
      bufL[w] = xl;
      bufR[w] = xr;
      if (this.det.tickPair(l, r, i)) this.onDetect(now);

      const d = (now - lat) & mask;
      const dryL = bufL[d]!;
      const dryR = bufR[d]!;
      const target = this.curVoiced ? 1 : 0;
      const xfPrev = this.xfBox[0]!;
      if (xfPrev < target) this.xfBox[0] = Math.min(target, xfPrev + this.xfStep);
      else if (xfPrev > target) this.xfBox[0] = Math.max(target, xfPrev - this.xfStep);
      const xf = this.xfBox[0]!;
      if (xf === 0) {
        // Fuera de la voz sale la entrada retrasada `latency`; las cabezas
        // esperan ahí mismo, para que la próxima nota afinada arranque sin
        // salto y una nota que no necesita corrección sea un retardo puro.
        head[1] = lat;
        head[2] = lat;
        l[i] = dryL;
        r[i] = dryR;
        this.now = now + 1;
        continue;
      }
      const step = 1 - this.ctl[C_D_RATIO]!;
      const prev = head[0]!;
      let phase = prev + 1 / this.ctl[C_D_WIN]!;
      let d1 = head[1]! + step;
      let d2 = head[2]! + step;
      // Qué cabeza vuelve a nacer (cuando su peso es 0): 1, 2 o ninguna (0).
      let reborn = 0;
      if (phase >= 1) {
        phase -= 1;
        reborn = 1;
      } else if (prev < 0.5 && phase >= 0.5) {
        reborn = 2;
      }
      if (reborn !== 0) {
        // Retardo con el que vuelve a nacer: el que la deja pasando por
        // `latency` a mitad de su vida, corrido lo justo (medio periodo como
        // mucho) para quedar a un número ENTERO de periodos de la otra cabeza
        // —las dos leen la misma fase de la onda y suman sin peine—, y
        // desplazado periodos enteros hacia atrás si al final de su vida
        // llegara a leer el futuro. Escrito aquí y no en un método: llamado
        // ~200 veces por segundo, ese método no llegaba nunca a optimizarse y
        // cada cuenta suya dejaba un HeapNumber (`alloc-dsp-heap-v1`); antes
        // aún, devolver el double mantenía `d1`/`d2` empaquetados en TODAS las
        // muestras.
        const other = reborn === 1 ? d2 : d1;
        const win = this.ctl[C_D_WIN]!;
        let d0 = lat - 0.5 * step * win;
        const period = this.ctl[C_CUR_P]! > 0 ? this.ctl[C_CUR_P]! : lat;
        let off = (((other - d0) % period) + period) % period;
        if (off > 0.5 * period) off -= period;
        d0 += off;
        const dMin = step < 0 ? d0 + step * win : d0;
        if (dMin < DIRECT_MIN_DELAY) d0 += period * Math.ceil((DIRECT_MIN_DELAY - dMin) / period);
        const dMax = step > 0 ? d0 + step * win : d0;
        if (dMax > maxD) d0 -= dMax - maxD;
        if (reborn === 1) d1 = d0;
        else d2 = d0;
      }
      // Los topes, en el buffer y no con `d1 = … ? DIRECT_MIN_DELAY : d1`: esos topes son enteros, y mezclarlos con un double
      // dejaba `d1` y `d2` empaquetados en cada muestra (1,2 MB/s para siempre, según lo que hubiera sonado antes).
      head[0] = phase;
      head[1] = Math.min(maxD, Math.max(DIRECT_MIN_DELAY, d1));
      head[2] = Math.min(maxD, Math.max(DIRECT_MIN_DELAY, d2));
      d1 = head[1]!;
      d2 = head[2]!;
      // Peso de la cabeza 1: 0,5 − 0,5·cos(2π·fase), de la tabla de Hann.
      const u = phase * HANN_N;
      const iu = Math.floor(u);
      const g1 = hann[iu]! + (hann[iu + 1]! - hann[iu]!) * (u - iu);
      const g2 = 1 - g1;
      const p1 = now - d1;
      const p2 = now - d2;
      const i1 = Math.floor(p1);
      const i2 = Math.floor(p2);
      // Las cuatro lecturas por `AT_H` (fracción de entrada, muestra de
      // salida): con `hermite(…, f, …)` el JIT no inlineaba las cuatro y cada
      // `f` y cada valor de vuelta era un HeapNumber nuevo (~1,2 MB/s).
      AT_H[0] = p1 - i1;
      AT_H[1] = p2 - i2;
      hermiteInto(bufL, i1, mask, 0, 2);
      hermiteInto(bufL, i2, mask, 1, 3);
      const wetL = g1 * AT_H[2]! + g2 * AT_H[3]!;
      hermiteInto(bufR, i1, mask, 0, 2);
      hermiteInto(bufR, i2, mask, 1, 3);
      const wetR = g1 * AT_H[2]! + g2 * AT_H[3]!;
      l[i] = dryL + xf * (wetL - dryL);
      r[i] = dryR + xf * (wetR - dryR);
      this.now = now + 1;
    }
  }
}

/** Entrada/salida de los paso-altos del nivelador (ver `process`). Un solo hilo. */
const AT_HP = new Float64Array(3);

function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

/** Fracciones y lecturas de `hermiteInto` (ver `processDirect`). Un solo hilo. */
const AT_H = new Float64Array(4);
/** Entrada de `pickNote` ([midi, hyst]). Un solo hilo. */
const PICK_IO = new Float64Array(2);
/** Salida de `grainInto` ([fr, medio grano]). Un solo hilo. */
const AT_G = new Float64Array(2);
/** Entrada de `pushPoint` (los tres tonos del punto). Un solo hilo. */
const PT_IO = new Float64Array(3);

/**
 * La muestra de más amplitud (L+R) entre `lo` y `hi`, ambas incluidas: el
 * ancla de un tren de marcas nuevo (`startChain`). Aparte y pequeña a
 * propósito: `startChain` corre una vez por frase y no llega a optimizarse, y
 * sin optimizar cada vuelta de este bucle dejaba sus doubles en HeapNumbers;
 * una función corta con un bucle sí se optimiza enseguida.
 */
function peakAnchor(bufL: Float32Array, bufR: Float32Array, lo: number, hi: number, mask: number): number {
  let anchor = hi;
  let peak = -1;
  for (let t = lo; t <= hi; t++) {
    const v = Math.abs(bufL[t & mask]! + bufR[t & mask]!);
    if (v > peak) {
      peak = v;
      anchor = t;
    }
  }
  return anchor;
}

/**
 * Lectura fraccionaria (Hermite de 4 puntos) en la posición absoluta
 * `ip + AT_H[fK]`, escrita en `AT_H[outK]`: sin pasar ni devolver doubles.
 */
function hermiteInto(buf: Float32Array, ip: number, mask: number, fK: number, outK: number): void {
  const f = AT_H[fK]!;
  const xm1 = buf[(ip - 1) & mask]!;
  const x0 = buf[ip & mask]!;
  const x1 = buf[(ip + 1) & mask]!;
  const x2 = buf[(ip + 2) & mask]!;
  const c1 = 0.5 * (x1 - xm1);
  const c2 = xm1 - 2.5 * x0 + 2 * x1 - 0.5 * x2;
  const c3 = 0.5 * (x2 - xm1) + 1.5 * (x0 - x1);
  AT_H[outK] = ((c3 * f + c2) * f + c1) * f + x0;
}
