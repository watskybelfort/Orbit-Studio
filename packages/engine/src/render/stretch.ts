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
 * grain: 1 sin pitch-shift). Primero se barre de 4 en 4 y después se afina
 * ±3 alrededor del mejor: el barrido fino entero costaría cuatro veces más y
 * no cambia el resultado (la correlación es suave a esa escala).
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
  const points = Math.max(8, Math.floor(length / 4));
  const stride = (length * read) / points;
  let best = nominal;
  let bestScore = -Infinity;
  const coarse = 4;
  from = Math.ceil(from / coarse) * coarse;
  for (let c = from; c <= to; c += coarse) {
    const s = corr(left, right, target, c, points, stride, last);
    if (s > bestScore) {
      bestScore = s;
      best = c;
    }
  }
  if (bestScore === -Infinity) return Math.min(hi, Math.max(lo, nominal));
  const lowest = Math.max(loInt, centre - tolerance, 0);
  const center = best;
  for (let c = Math.max(lowest, center - 3); c <= Math.min(to, center + 3); c++) {
    const s = corr(left, right, target, c, points, stride, last);
    if (s > bestScore) {
      bestScore = s;
      best = c;
    }
  }
  return best;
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
