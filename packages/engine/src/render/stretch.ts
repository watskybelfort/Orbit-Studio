/**
 * Piezas del time-stretch de clips de audio: el mapa de ataques del sample y la
 * búsqueda WSOLA del desfase de cada grain.
 *
 * El motor de grains vive en `kernel-core.ts` (corre dentro de `process()`);
 * aquí está lo que hace que suene bien, separado para poder probarlo y para que
 * quede claro qué parte puede alocar y cuál no:
 *
 * - `stretchTransients` ALOCA (devuelve un `Float64Array`) y recorre el sample
 *   entero: se llama al cargar el sample (`loadSample`), nunca en `process()`.
 * - `wsolaAlign` es aritmética sobre arrays que ya existen: cero alocaciones,
 *   apta para el hilo de audio.
 * - `GrainChain` es la cadena de arranques de grain de un tramo. La usan el
 *   kernel (en línea, el respaldo) y `stretch-plan.ts` (el precálculo fuera
 *   del hilo de audio, que es el camino normal): una sola copia de la
 *   aritmética para que los dos den el mismo número bit a bit.
 *
 * Por qué hace falta cada una:
 *
 * **Ataques.** Un OLA de hop fijo lee cada golpe en DOS grains solapados
 * cuando el ratio no es 1: el ataque suena dos veces separado unos 20 ms, que
 * es exactamente un flam. Con el mapa de ataques, el motor reinicia los grains
 * en cada golpe: el grain que lo contiene arranca en el golpe y los anteriores
 * no pueden leer más allá de él. Cada ataque suena una vez y en su sitio.
 *
 * **WSOLA.** Entre golpes, dos grains solapados que leen la fuente con un
 * desfase arbitrario se suman con fases distintas: batido y «chorus» falso en
 * una nota sostenida. WSOLA mueve el arranque de cada grain unos milisegundos
 * hasta el punto donde la fuente más se parece a la continuación natural del
 * grain anterior, y la suma queda en fase.
 */

/** Medio grain, en segundos (el grain dura el doble y se cruza en triángulo). */
export const STRETCH_HOP_SEC = 0.022;
/** Lo que WSOLA puede mover un grain, a cada lado (un periodo de 100 Hz). */
export const STRETCH_TOLERANCE_SEC = 0.01;
/** Fundido de la cola del tramo anterior al entrar un ataque, en segundos. */
export const STRETCH_TAIL_SEC = 0.002;

/** Bloque del detector de ataques. */
const DETECT_BLOCK_SEC = 0.0025;
/** Bloques de «antes»: más que medio periodo de un bombo de 45 Hz. */
const DETECT_LOOKBACK = 5;
/** Separación mínima entre ataques. */
const DETECT_MIN_SPACING_SEC = 0.05;
/** Salto mínimo de amplitud (× lo de antes) para llamarlo ataque. */
const DETECT_RISE = 2.2;
/** Y por encima de esta fracción del pico del sample (no se cuenta el ruido). */
const DETECT_FLOOR = 0.06;
/** El grain arranca un poco ANTES del ataque para no comerse su frente. */
const ATTACK_PREROLL_SEC = 0.0008;

/**
 * Ataques del sample, en posiciones de muestra (ordenadas, crecientes).
 *
 * Es un detector de amplitud por bloques de 2,5 ms, barato a propósito: corre
 * en el `loadSample` del worklet, y un tema de tres minutos tiene que pasar en
 * unos milisegundos. Compara cada bloque con el máximo de los cinco anteriores
 * (12,5 ms: la cola de un bombo de 45 Hz sube y baja cada 11 ms, y mirando
 * menos atrás cada cresta parecería un golpe) y se queda con los saltos de más
 * de 2,2× que pasan del 6 % del pico. Dentro del bloque ganador, el ataque es
 * la primera muestra que pasa del 30 % del salto, menos 0,8 ms de margen.
 */
export function stretchTransients(left: Float32Array, right: Float32Array, rate: number): Float64Array {
  const n = Math.min(left.length, right.length);
  if (!(rate > 0) || n === 0) return new Float64Array(0);
  const block = Math.max(16, Math.round(DETECT_BLOCK_SEC * rate));
  const blocks = Math.floor(n / block);
  if (blocks < DETECT_LOOKBACK + 2) return new Float64Array(0);
  const amp = new Float32Array(blocks);
  let peak = 0;
  for (let b = 0; b < blocks; b++) {
    let m = 0;
    const from = b * block;
    for (let i = from; i < from + block; i++) {
      const a = Math.abs(left[i]! + right[i]!);
      if (a > m) m = a;
    }
    amp[b] = m;
    if (m > peak) peak = m;
  }
  if (peak <= 1e-6) return new Float64Array(0);
  const floor = peak * DETECT_FLOOR;
  const minBlocks = Math.max(1, Math.round((DETECT_MIN_SPACING_SEC * rate) / block));
  const preroll = Math.round(ATTACK_PREROLL_SEC * rate);
  const out: number[] = [];
  let last = -minBlocks;
  for (let b = 0; b < blocks; b++) {
    let before = 0;
    for (let k = Math.max(0, b - DETECT_LOOKBACK); k < b; k++) if (amp[k]! > before) before = amp[k]!;
    const now = amp[b]!;
    if (now < floor || now < before * DETECT_RISE || b - last < minBlocks) continue;
    last = b;
    const threshold = before + (now - before) * 0.3;
    const from = b * block;
    let at = from;
    for (let i = Math.max(0, from - block); i < from + block; i++) {
      if (Math.abs(left[i]! + right[i]!) >= threshold) {
        at = i;
        break;
      }
    }
    out.push(Math.max(0, at - preroll));
  }
  return Float64Array.from(out);
}

/**
 * WSOLA: el arranque de grain (en muestras de la fuente) dentro de
 * [`lo`, `hi`] y a menos de `tolerance` muestras de `nominal`, más parecido a la continuación natural del grain anterior.
 *
 * `target` es donde estaría leyendo el grain anterior al empezar el solape;
 * `nominal` es donde tocaría arrancar sin ajustar. Se comparan `length`
 * muestras avanzando de `read` en `read` (la velocidad de lectura dentro del
 * grain: 1 sin pitch-shift). Primero se barre de 4 en 4, después se afina
 * ±3 alrededor del mejor y por último se prueba la continuación natural
 * (desfase 0 ±2). Los candidatos van desplazados con la parte fraccionaria de
 * `target`, así que el arranque devuelto puede ser fraccionario.
 *
 * La medida es la correlación normalizada por la energía del candidato: sin
 * normalizar, la búsqueda prefiere el tramo más FUERTE, no el más parecido.
 *
 * Cero alocaciones: corre dentro de `process()`.
 */
export function wsolaAlign(
  left: Float32Array,
  right: Float32Array,
  target: number,
  nominal: number,
  lo: number,
  hi: number,
  tolerance: number,
  length: number,
  read: number,
): number {
  const last = Math.min(left.length, right.length) - 1;
  // La rejilla de candidatos es ABSOLUTA (múltiplos de 4 de la fuente) y el
  // centro se redondea: un clip cortado en dos calcula su `nominal` por otro
  // camino aritmético y puede diferir en 1e-12; con una rejilla relativa a
  // `nominal - tolerance` ese épsilon cambiaba el `ceil`, toda la rejilla se
  // corría una muestra y el corte dejaba de sonar igual que el clip entero.
  const centre = Math.round(nominal);
  // Los límites, con el mismo margen contra el épsilon.
  const loInt = Math.ceil(lo - 1e-6);
  let from = Math.max(loInt, centre - tolerance, 0);
  const to = Math.min(Math.floor(hi + 1e-6), centre + tolerance, last);
  if (!(to > from)) return Math.min(hi, Math.max(lo, nominal));
  // Los candidatos se desplazan con la parte fraccionaria de `target`: así el
  // desfase entre el grain anterior y el nuevo es un número ENTERO de
  // muestras, y los dos leen la fuente con la misma fase de interpolación.
  // Con candidatos enteros y `target` fraccionario (lo normal: `hop · read`
  // no es entero) el mejor empalme quedaba desalineado hasta media muestra:
  // nada en grave, pero a 12 kHz media muestra es media vuelta y los agudos
  // de cada cruce se anulaban (medido: un seno de 12 kHz estirado ×1,1 perdía
  // 8,7 dB de nivel coherente; ahora lo mismo que sin estirar).
  const sh = target - Math.floor(target);
  const points = Math.max(8, Math.floor(length / 4));
  const stride = (length * read) / points;
  let best = 0;
  let bestScore = -Infinity;
  const coarse = 4;
  from = Math.ceil(from / coarse) * coarse;
  for (let c = from; c <= to; c += coarse) {
    if (c + sh > hi) continue;
    const s = corr(left, right, target, c + sh, points, stride, last);
    if (s > bestScore) {
      bestScore = s;
      best = c;
    }
  }
  if (bestScore === -Infinity) return Math.min(hi, Math.max(lo, nominal));
  const lowest = Math.max(loInt, centre - tolerance, 0);
  const center = best;
  for (let c = Math.max(lowest, center - 3); c <= Math.min(to, center + 3); c++) {
    if (c + sh > hi) continue;
    const s = corr(left, right, target, c + sh, points, stride, last);
    if (s > bestScore) {
      bestScore = s;
      best = c;
    }
  }
  // La continuación natural (desfase 0, es decir, seguir leyendo donde iba
  // el grain anterior) y sus vecinos, si caben en la ventana. El barrido de 4
  // en 4 casi nunca cae justo ahí, y en material sin periodo (ruido, hats,
  // colas de reverb) es con diferencia el mejor empalme: es no empalmar.
  // Medido con ruido blanco estirado ×1,1: la modulación a ritmo de grain
  // baja del 27,7 % al 3,1 %. Cuesta cinco correlaciones más por grain.
  const t0 = Math.floor(target);
  for (let c = Math.max(lowest, t0 - 2); c <= Math.min(to, t0 + 2); c++) {
    if (c + sh > hi) continue;
    const s = corr(left, right, target, c + sh, points, stride, last);
    if (s > bestScore) {
      bestScore = s;
      best = c;
    }
  }
  return best + sh;
}

/**
 * Cuántos grains, como mucho, recalcula de golpe el respaldo en línea del
 * kernel cuando no tiene ni plan ni memoria (un seek, la segunda pieza de un
 * corte, un cambio de tempo con el clip sonando). Cada uno es una búsqueda
 * WSOLA de ~0,45 ms: con el ancla de antes (48) un seek sin plan costaba
 * ~22 ms por clip en un solo bloque de 2,7 ms (medido); con 4, ~2 ms.
 *
 * La cadena de WSOLA NO tiene anclas: cada grain se alinea con el anterior
 * desde el ataque del tramo, sin cortes. Antes se re-anclaba cada 48 grains
 * en su posición nominal para que el respaldo nunca tuviera que recalcular
 * más que esto, y cada ancla era un empalme sin alinear: un salto de fase por
 * segundo en todo lo sostenido (medido: el nivel coherente de un 100 Hz
 * estirado ×1,1 bajaba 4,6 dB; el de un 1 kHz a +2 st, 3,1 dB). Ahora el plan
 * (`stretch-plan.ts`) da la cadena exacta; el respaldo solo es exacto hasta
 * este número de grains desde el ataque; más allá arranca APROXIMADO en el
 * nominal del grain anterior, sigue alineando grain a grain desde ahí y
 * vuelve a la cadena exacta cuando llega el plan (un empalme sin alinear al
 * llegar, una vez).
 */
export const GRAIN_FALLBACK_SPAN = 4;

/**
 * Arranque nominal de un grain, recortado para que no lea más allá del ataque
 * siguiente (`maxStart`). Si el nominal ya está pasado el límite, el tramo se
 * acabó y el grain no suena (Infinity): recortarlo lo repetiría en bucle.
 */
export function clampGrainStart(nominal: number, maxStart: number, boundary: number): number {
  if (nominal >= boundary) return Infinity;
  return nominal < maxStart ? nominal : maxStart;
}

/**
 * Un tramo del motor de grains y su cadena de WSOLA: la aritmética que decide
 * DÓNDE arranca cada grain, sin nada de la mezcla.
 *
 * Vive aquí y no dentro del kernel porque la usan dos sitios que tienen que
 * dar el MISMO número, bit a bit: el kernel cuando calcula en línea (dentro de
 * `process()`, el camino de respaldo) y el precálculo de `stretch-plan.ts`
 * (fuera del hilo de audio). Una sola copia de las expresiones es lo que hace
 * que la igualdad sea por construcción y no por cuidado: cualquier cambio de
 * orden en una suma de coma flotante movería un empalme en uno de los dos.
 *
 * El tramo `k` empieza en el ataque `k` (o en el origen de grains del clip,
 * con `k = -1`) y acaba en el ataque siguiente. Ver `readGrainPair` en
 * `kernel-core.ts` para cómo se mezclan los grains.
 *
 * Cero alocaciones: el kernel tiene una instancia y la recarga.
 */
export class GrainChain {
  /** Ataque (o origen) del tramo, en muestras de la fuente. */
  src = 0;
  /** Salida donde empieza el tramo, en muestras desde el origen de grains. */
  out = 0;
  /** Ataque siguiente (Infinity en el último tramo). */
  boundary = 0;
  /** Último arranque de grain que no lee más allá de `boundary`. */
  maxStart = 0;
  /**
   * Geometría con la que `seek` carga un tramo. En campos y no en argumentos: en
   * `process()`, los decimales de una llamada que el JIT no inlina se empaquetan
   * uno a uno (la cola de 2 ms de cada golpe dejaba 36 KB/s de basura).
   */
  srcBase = 0.5;
  step = 0.5;
  hop = 0.5;
  read = 0.5;

  /**
   * Origen, salida y límite del tramo `k` (-1 = antes del primer ataque). El
   * límite es el ataque siguiente; el último tramo no tiene (lee hasta donde
   * haya fuente, igual que el motor de antes: un clip cortado tiene que poder
   * leer más allá de su ventana para sonar igual que entero).
   */
  load(
    transients: Float64Array | null,
    nT: number,
    k: number,
    srcBase: number,
    step: number,
    hop: number,
    read: number,
  ): void {
    this.srcBase = srcBase;
    this.step = step;
    this.hop = hop;
    this.read = read;
    this.seek(transients, nT, k);
  }

  /** Lo mismo que `load`, con la geometría que ya está en los campos. */
  seek(transients: Float64Array | null, nT: number, k: number): void {
    const srcBase = this.srcBase;
    const segSrc = k < 0 ? srcBase : transients![k]!;
    let next = k + 1;
    if (k < 0 && transients) {
      // Desde el tramo -1, el primer ataque DESPUÉS del origen.
      let lo = 0;
      let hi = nT;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (transients[mid]! > srcBase) hi = mid;
        else lo = mid + 1;
      }
      next = lo;
    }
    const boundary = transients && next < nT ? transients[next]! : Infinity;
    this.src = segSrc;
    this.out = k < 0 ? 0 : (segSrc - srcBase) / this.step;
    this.boundary = boundary;
    this.maxStart = Math.max(segSrc, boundary - 2 * this.hop * this.read);
  }

  /** Arranque de un ancla de la cadena: el ataque (grain 0) o su nominal. */
  anchor(j: number, hop: number, step: number, pastEnd: boolean): number {
    if (j <= 0) return this.src;
    return clampGrainStart(this.src + j * hop * step, this.maxStart, pastEnd ? Infinity : this.boundary);
  }

  /** Un eslabón de la cadena: el grain `j` a partir del arranque del `j-1`. */
  link(
    left: Float32Array,
    right: Float32Array,
    j: number,
    prev: number,
    hop: number,
    step: number,
    read: number,
    tolerance: number,
    pastEnd: boolean,
  ): number {
    const nominal = clampGrainStart(this.src + j * hop * step, this.maxStart, pastEnd ? Infinity : this.boundary);
    // Un grain que ya cae pasado el límite no suena (Infinity).
    if (nominal === Infinity || prev === Infinity) return nominal;
    return wsolaAlign(left, right, prev + hop * read, nominal, this.src, this.maxStart, tolerance, hop * read, read);
  }

  /**
   * Primer grain del tramo que cae pasado su límite (y por tanto no suena en
   * la cadena normal): el primer `j >= 1` con `src + j·hop·step >= boundary`.
   * Infinity si el tramo no tiene límite. Evalúa la MISMA expresión que
   * `anchor` y `link`, no una división: el redondeo tiene que coincidir.
   */
  firstSilent(hop: number, step: number): number {
    if (this.boundary === Infinity) return Infinity;
    const span = hop * step;
    if (!(span > 0)) return Infinity;
    let j = Math.max(1, Math.floor((this.boundary - this.src) / span) - 1);
    while (j > 1 && this.src + (j - 1) * hop * step >= this.boundary) j--;
    while (this.src + j * hop * step < this.boundary) j++;
    return j;
  }
}

function corr(
  left: Float32Array,
  right: Float32Array,
  target: number,
  candidate: number,
  points: number,
  stride: number,
  last: number,
): number {
  let dot = 0;
  let energy = 1e-9;
  for (let j = 0; j < points; j++) {
    const off = j * stride;
    const a = Math.round(target + off);
    const b = Math.round(candidate + off);
    if (a < 0 || b < 0 || a > last || b > last) break;
    const x = left[a]! + right[a]!;
    const y = left[b]! + right[b]!;
    dot += x * y;
    energy += y * y;
  }
  return dot / Math.sqrt(energy);
}

// ── Lectura interpolada de la fuente ─────────────────────────────────────────

/** Medio núcleo del sinc, en muestras de la fuente (16 tomas a 1:1). */
const SINC_HALF = 8;
/** Fases por muestra de la tabla (sin interpolar entre ellas: error < -90 dB). */
const SINC_PHASES = 2048;
/** Corte, como fracción de Nyquist de la fuente: deja la transición de la ventana por encima de ~20 kHz. */
const SINC_FC = 0.92;
/** Beta de la ventana de Kaiser: rechazo de unos 80 dB fuera de banda. */
const SINC_BETA = 8;

/**
 * El núcleo h(u) para u en [-SINC_HALF, SINC_HALF], `SINC_PHASES` puntos por
 * unidad. Se calcula UNA vez al cargar el módulo (en el worklet, al
 * registrarlo; nunca en `process()`): 32 769 números, 128 KB.
 */
const SINC_TABLE = buildSincTable();

function besselI0(x: number): number {
  let s = 1;
  let term = 1;
  for (let k = 1; k < 30; k++) {
    term *= (x / (2 * k)) ** 2;
    s += term;
  }
  return s;
}

function buildSincTable(): Float32Array {
  const n = 2 * SINC_HALF * SINC_PHASES + 1;
  const t = new Float32Array(n + 1);
  const norm = besselI0(SINC_BETA);
  for (let k = 0; k < n; k++) {
    const u = k / SINC_PHASES - SINC_HALF;
    const x = Math.PI * SINC_FC * u;
    const sinc = u === 0 ? 1 : Math.sin(x) / x;
    const r = u / SINC_HALF;
    t[k] = (SINC_FC * sinc * besselI0(SINC_BETA * Math.sqrt(Math.max(0, 1 - r * r)))) / norm;
  }
  return t;
}

/**
 * Lee la fuente en una posición fraccionaria con un sinc enventanado
 * (Kaiser, 16 tomas) en vez de la interpolación lineal de antes.
 *
 * **Por qué.** La lineal es un filtro paso bajo que depende de la fase: a
 * media muestra promedia dos vecinas y anula Nyquist. Medido a 48 kHz con
 * fuente de 44,1: −2,1 dB a 12 kHz, −3,5 a 16 k, −1,7 dB de energía en ruido
 * blanco, y al transponer hacia arriba el alias pasaba casi entero (un seno
 * de 14 kHz +12 st deja 20 kHz a −2,8 dB). Con el sinc: plano
 * hasta 16 kHz (−0,3 dB), el ruido entero, y ese alias a −41 dB. La
 * transición de 16 tomas es ancha (de ~17 a ~24 kHz a 1:1): por encima de
 * 17 kHz el sinc ya atenúa (−3 dB a 19 kHz).
 *
 * **Anti-alias.** Si se lee más rápido que 1:1 (`rate` > 1: transponer hacia
 * arriba), el núcleo se ensancha por `rate` y su corte baja en la misma
 * proporción: lo que caería por encima de Nyquist de la salida se filtra
 * antes de leerlo. Cuesta `16 · rate` tomas.
 *
 * **Coste.** Unos 4 ms de CPU por segundo de audio y clip sonando (medido
 * con `bench/stretch-bench.ts`: 6 clips, de ~26 a ~50 ms/s).
 *
 * Los números entran y salen por campos (`pos`, `rate`, `l`, `r`), no por
 * argumentos: un número con decimales que cruza una llamada no inlinada se
 * empaqueta en un HeapNumber nuevo, y esto se llama por muestra. Cero
 * alocaciones.
 */
export class SourceReader {
  /** Posición en muestras de la fuente. */
  pos = 0.5;
  /** Muestras de la fuente por muestra de salida (> 1: hay que filtrar). */
  rate = 1.5;
  /** Resultado. */
  l = 0;
  r = 0;

  read(left: Float32Array, right: Float32Array): void {
    const pos = this.pos;
    const i = Math.floor(pos);
    const last = Math.min(left.length, right.length) - 1;
    const scale = this.rate > 1 ? 1 / this.rate : 1;
    const half = scale === 1 ? SINC_HALF : Math.ceil(SINC_HALF / scale);
    const k0 = i - half + 1;
    const k1 = i + half;
    const du = scale * SINC_PHASES;
    const top = 2 * SINC_HALF * SINC_PHASES;
    const tab = SINC_TABLE;
    // Índice en la tabla de la primera toma, +0,5 para redondear con `| 0`.
    let x = ((k0 - pos) * scale + SINC_HALF) * SINC_PHASES + 0.5;
    let sl = 0;
    let sr = 0;
    if (k0 >= 0 && k1 <= last) {
      for (let k = k0; k <= k1; k++, x += du) {
        if (x < 0 || x >= top) continue;
        const h = tab[x | 0]!;
        sl += left[k]! * h;
        sr += right[k]! * h;
      }
    } else {
      // En los bordes del sample, lo que queda fuera cuenta como silencio.
      for (let k = k0; k <= k1; k++, x += du) {
        if (k < 0 || k > last || x < 0 || x >= top) continue;
        const h = tab[x | 0]!;
        sl += left[k]! * h;
        sr += right[k]! * h;
      }
    }
    this.l = sl * scale;
    this.r = sr * scale;
  }
}
