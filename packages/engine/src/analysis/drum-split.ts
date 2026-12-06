/**
 * Partición del stem de batería en tres: bombo, caja y platos.
 *
 * El separador neuronal (HT-Demucs, en el proceso principal) entrega un stem
 * `drums` con todo junto. Lo que el flujo de Orbit necesita para rehacer un
 * beat en FL es kick, snare/clap y hats por separado, así que este módulo
 * REPARTE ese stem; no lo resintetiza ni lo limpia. La propiedad que no se
 * negocia: para cada canal y cada muestra, kick + snare + hats == entrada
 * (error medido: 3e-8 en 3 min de ruido estéreo; la cota del contrato es
 * 1e-4). Sumar las tres pistas en el mixer da el stem original salvo el
 * redondeo float; nada se pierde ni se inventa.
 *
 * Cómo: STFT (Hann, N = 2048, salto N/4 a 44.1 kHz) y, en cada frame, tres
 * máscaras reales por bin que suman 1. Como la STFT es lineal, repartir X en
 * M_k·X + M_s·X + M_h·X con M_k + M_s + M_h = 1 y resintetizar por overlap-add
 * devuelve exactamente la suma. En la práctica `hats` no se resintetiza: es la
 * entrada menos las otras dos. Matemáticamente es la misma máscara 1 − M_k − M_s
 * (la ISTFT es lineal y reconstruye x), pero cuesta una FFT inversa menos por
 * frame (−33 % de trabajo inverso) y hace la propiedad de reconstrucción exacta
 * por construcción, también en los bordes y con señales más cortas que N.
 *
 * El reparto es por frecuencia + tiempo:
 *  - Base por frecuencia con cruces suaves (logísticos en log f): kick por
 *    debajo de ~130 Hz, hats por encima de ~7 kHz, caja en medio.
 *  - Golpe de caja (flujo espectral fuerte en 250 Hz–2.5 kHz): la energía aguda
 *    que lo acompaña —el "sizzle" de la bordonera, el ataque de la palma— pasa
 *    de hats a snare y vuelve con una constante de 35 ms (≈ 10 % a los 80 ms).
 *    Solo la que se explica como continuación del ruido de 3–6 kHz: un hat que
 *    cae a la vez (corcheas sobre 2 y 4) casi no tiene 3–6 kHz y se queda en
 *    hats. Un golpe de caja se distingue del de bombo porque su subida media no
 *    es la sombra de una subida grave (ver LOW_VS_MID).
 *  - Golpe de bombo (flujo fuerte en 30–150 Hz): el cruce kick/caja sube hasta
 *    ~280 Hz mientras dura el cuerpo del bombo (la caída de pitch de un 808 o de
 *    un kick de techno arranca en 150–200 Hz), y el "click" de ataque (2–5 kHz,
 *    12 ms) va a kick. Si coincide con caja (clap en 2 y 4 sobre bombo en
 *    negras), ambas correcciones de kick se atenúan en proporción: ahí manda la
 *    caja.
 *
 * Las máscaras dependen solo de la frecuencia y de unos pocos escalares por
 * frame (activaciones y la proporción 3–6 kHz / agudo), así que son las mismas para los dos canales: la imagen estéreo de
 * cada pieza es la del stem. Eso además permite empaquetar L y R en una sola FFT
 * compleja (L en la parte real, R en la imaginaria): una máscara real y simétrica
 * (M[k] = M[N−k]) se aplica a Z = X_L + i·X_R sin separar los canales, y la
 * inversa devuelve L en re e R en im. Una FFT directa y dos inversas por frame
 * para los dos canales, en vez de seis.
 *
 * No corre en el audio thread (es análisis offline en un worker): aloca, pero
 * nunca el espectrograma entero. Cada frame se procesa y se suma por
 * overlap-add directamente en los buffers de salida; la memoria extra es O(N).
 * Determinista: nada de Math.random ni de estado global. Coste medido: 3.2 s
 * para 3 min de estéreo a 44.1 kHz (una FFT directa y dos inversas de 2048 por
 * salto de 512).
 */

import { Fft } from '../dsp/fft';

export interface DrumSplit {
  kick: Float32Array[];
  snare: Float32Array[];
  hats: Float32Array[];
}

export interface DrumSplitOptions {
  sampleRate: number;
  /** Fracción completada en [0, 1]; se llama como mucho cada ~1 % y al final con 1. */
  onProgress?: (fraction: number) => void;
}

// ── Parámetros ─────────────────────────────────────────────────────────────

/** Cruce base kick/caja (Hz). Por debajo vive el fundamental del bombo/808. */
const KICK_XOVER_HZ = 130;
/**
 * Cuánto sube el cruce durante el cuerpo de un bombo (Hz): 130 → 280. Medido en
 * el patrón del test (bombo 150 → 50 Hz): sin subida, el bombo correlaciona 0.13
 * con la salida snare; subiendo 100 Hz, 0.06; con 150 Hz y pendiente 10, 0.035
 * (SDR snare 7.8 → 10.2 dB). Con 200 Hz apenas mejora (0.029) y ya se come el
 * tono de 200 Hz de una caja que cae justo detrás del bombo.
 */
const KICK_XOVER_BOOST_HZ = 150;
/** Pendiente del cruce kick/caja: exponente de la logística en f. 10 ≈ 60 dB/oct en la cola. */
const KICK_SLOPE = 10;
/** Cruce caja/hats (Hz). Los hats viven en 7–16 kHz; el cuerpo de la caja, debajo de 5 kHz. */
const HATS_XOVER_HZ = 7000;
const HATS_SLOPE = 6;
/**
 * Hasta dónde llega el sizzle de una caja: por encima de este punto la
 * reasignación a snare se va apagando (la mitad a 12 kHz, un cuarto a 16 kHz),
 * porque lo que hay arriba de 12 kHz en un golpe de caja suele ser un plato
 * que cae a la vez.
 */
const SIZZLE_HZ = 12000;
/** Centro y fracción máxima del click de ataque del bombo que pasa a kick. */
const CLICK_CENTER_HZ = 3200;
const CLICK_MAX = 0.6;

/** Constantes de tiempo (s) de las activaciones. */
const SNARE_TAU = 0.035;
const KICK_TAU = 0.04;
const CLICK_TAU = 0.012;

/** Bandas de detección (Hz). La de caja empieza en 250 para no oír el cuerpo del bombo. */
const LOW_BAND: readonly [number, number] = [30, 150];
const MID_BAND: readonly [number, number] = [250, 2500];
const HIGH_BAND_HZ = 6000;
const PRESENCE_LO_HZ = 3000;
/**
 * Cuánto agudo (> 6 kHz) se reasigna a la caja en su golpe: como mucho
 * SIZZLE_PRESENCE veces su energía en 3–6 kHz. Un hat cerrado casi no tiene
 * 3–6 kHz; la bordonera es un ruido ancho que sí. Medido (SDR snare / hats):
 *  - caja hasta 5 kHz (la del test): sin reasignar 10.7 / 16.0 dB; reasignando
 *    todo 10.2 / 13.6; con este tope (2) 10.2 / 13.9.
 *  - caja con sizzle hasta 10 kHz: sin reasignar 7.3 / 4.2; reasignando todo
 *    8.8 / 6.6; con este tope 8.9 / 6.6 —el mejor de los tres—.
 * Es decir: cuesta poco cuando la caja no tiene sizzle y paga cuando lo tiene.
 */
const SIZZLE_PRESENCE = 2;

/**
 * Flujo (subida de energía de banda entre frames, en dB) que empieza a contar
 * como golpe y el que cuenta como golpe pleno. A salto de 11.6 ms un golpe
 * real sube 8–20 dB por frame mientras entra en la ventana; el tremolo o la
 * cola de una reverb no pasan de 1–2 dB.
 */
const FLUX_START_DB = 2;
const FLUX_FULL_DB = 10;
/**
 * Suelo de energía de banda, relativo a la de un frame medio del stem entero
 * (−30 dB). Sin él, el primer frame que roza un golpe después de silencio
 * "sube" 60 dB en todas las bandas a la vez —medido: un bombo solo disparaba la
 * caja al 100 % en su primer frame—. Con él, ese frame (−34 dB respecto al pico
 * del golpe) ya no cuenta, y una ghost note a −20 dB sí.
 */
const FLOOR_REL = 1e-3;
/**
 * Peso de la subida grave frente a la media al decidir si un golpe es de caja.
 * Un bombo también sube energía en 250 Hz–2.5 kHz (armónicos, ataque): medido
 * en un bombo sintético, la subida media queda 13–34 dB por debajo de la grave.
 * Con 0.3, ese bombo puntúa ≤ 0.14 como caja; una caja sola (sin subida grave)
 * puntúa 1, y un clap 5 dB por debajo de un bombo simultáneo, ~0.5.
 */
const LOW_VS_MID = 0.3;

// ── API ────────────────────────────────────────────────────────────────────

/**
 * Parte un stem de batería (1 o 2 canales, misma longitud) en tres. Propiedad
 * dura: para cada canal y cada muestra, kick + snare + hats == entrada
 * (reconstrucción perfecta salvo error float, |err| < 1e-4), así que no se
 * pierde ni se inventa nada: solo se reparte.
 */
export function splitDrums(channels: Float32Array[], opts: DrumSplitOptions): DrumSplit {
  const nch = channels.length;
  if (nch < 1 || nch > 2) throw new Error(`splitDrums: 1 o 2 canales, no ${nch}`);
  const len = channels[0]!.length;
  if (nch === 2 && channels[1]!.length !== len) {
    throw new Error('splitDrums: los canales deben tener la misma longitud');
  }
  const sr = opts.sampleRate;
  if (!(sr > 0)) throw new Error(`splitDrums: sampleRate inválido (${sr})`);

  const kick: Float32Array[] = [];
  const snare: Float32Array[] = [];
  for (let c = 0; c < nch; c++) {
    kick.push(new Float32Array(len));
    snare.push(new Float32Array(len));
  }

  // Misma resolución en Hz a 88.2/96 kHz: la ventana dura ~46 ms en cualquier caso.
  const n = sr > 64000 ? 4096 : 2048;
  const hop = n >> 2;
  const half = n >> 1;
  const fft = new Fft(n);

  // Hann periódica: con salto N/4 la suma de w² es constante (1.5). Se calcula
  // por fase de todos modos, para no depender de la constante de memoria.
  const win = new Float32Array(n);
  for (let i = 0; i < n; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
  const invNorm = new Float32Array(hop);
  for (let p = 0; p < hop; p++) {
    let s = 0;
    for (let i = p; i < n; i += hop) s += win[i]! * win[i]!;
    invNorm[p] = 1 / s;
  }

  // Formas por bin que no dependen del frame.
  const binHz = sr / n;
  const hatsBase = new Float32Array(half + 1);
  const sizzle = new Float32Array(half + 1);
  const click = new Float32Array(half + 1);
  const logF = new Float32Array(half + 1); // ln(f) para la logística del cruce móvil
  for (let k = 1; k <= half; k++) {
    const f = k * binHz;
    hatsBase[k] = 1 / (1 + Math.pow(HATS_XOVER_HZ / f, HATS_SLOPE));
    sizzle[k] = 1 / (1 + Math.pow(f / SIZZLE_HZ, 4));
    // Campana en octavas: 1 en 3.2 kHz, 0.5 a ±1 octava (1.6 y 6.4 kHz).
    const oct = Math.log2(f / CLICK_CENTER_HZ);
    click[k] = Math.exp(-0.6931 * oct * oct);
    logF[k] = Math.log(f);
  }
  const binOf = (hz: number): number => Math.min(half, Math.max(1, Math.round(hz / binHz)));
  const lowLo = binOf(LOW_BAND[0]);
  const lowHi = binOf(LOW_BAND[1]);
  const midLo = binOf(MID_BAND[0]);
  const midHi = binOf(MID_BAND[1]);
  const highLo = binOf(HIGH_BAND_HZ);
  const presLo = binOf(PRESENCE_LO_HZ);

  const hopSec = hop / sr;
  const snareDecay = Math.exp(-hopSec / SNARE_TAU);
  const kickDecay = Math.exp(-hopSec / KICK_TAU);
  const clickDecay = Math.exp(-hopSec / CLICK_TAU);

  const zRe = new Float32Array(n);
  const zIm = new Float32Array(n);
  const aRe = new Float32Array(n);
  const aIm = new Float32Array(n);
  const mKick = new Float32Array(half + 1);
  const mSnare = new Float32Array(half + 1);

  const left = channels[0]!;
  const right = nch === 2 ? channels[1]! : null;
  const kL = kick[0]!;
  const sL = snare[0]!;
  const kR = nch === 2 ? kick[1]! : null;
  const sR = nch === 2 ? snare[1]! : null;

  // Frame j empieza en j·hop − (N − hop): la primera muestra ya cae bajo cuatro
  // ventanas y la última también, sin necesidad de copiar la señal con relleno.
  const first = -(n - hop);
  const frames = len === 0 ? 0 : Math.ceil((len - first) / hop);
  const progressEvery = Math.max(1, Math.ceil(frames / 100));

  // Energía (media cuadrática, sumando canales) del stem entero: escala el suelo.
  let sumSq = 0;
  for (const ch of channels) for (let i = 0; i < len; i++) sumSq += ch[i]! * ch[i]!;
  let winSq = 0;
  for (let i = 0; i < n; i++) winSq += win[i]! * win[i]!;
  // Por bin, un frame medio lleva E|X_L|²+E|X_R|² = ms·Σw²; en N/2 bins, ·N/2.
  const floor = FLOOR_REL * (len > 0 ? sumSq / len : 0) * winSq * half + 1e-30;

  let prevLow = 0;
  let prevMid = 0;
  let snareAct = 0;
  let kickAct = 0;
  let clickAct = 0;

  for (let j = 0; j < frames; j++) {
    const t0 = first + j * hop;

    // ── Ventana + FFT (L en re, R en im) ──
    let any = false;
    for (let i = 0; i < n; i++) {
      const idx = t0 + i;
      if (idx >= 0 && idx < len) {
        const w = win[i]!;
        const l = left[idx]!;
        const r = right ? right[idx]! : 0;
        zRe[i] = w * l;
        zIm[i] = w * r;
        if (l !== 0 || r !== 0) any = true;
      } else {
        zRe[i] = 0;
        zIm[i] = 0;
      }
    }

    // Frame en silencio digital: no aporta nada y las activaciones solo decaen.
    if (!any) {
      snareAct *= snareDecay;
      kickAct *= kickDecay;
      clickAct *= clickDecay;
      prevLow = 0;
      prevMid = 0;
      if (opts.onProgress && (j + 1) % progressEvery === 0) opts.onProgress((j + 1) / frames);
      continue;
    }

    fft.forward(zRe, zIm);

    // ── Energía por banda: |X_L|² + |X_R|² = (|Z[k]|² + |Z[N−k]|²)/2 ──
    let eLow = 0;
    let eMid = 0;
    let eHigh = 0;
    let ePres = 0;
    for (let k = presLo; k < highLo; k++) ePres += binPower(zRe, zIm, k, n);
    for (let k = lowLo; k <= midHi || k <= lowHi; k++) {
      const p = binPower(zRe, zIm, k, n);
      if (k <= lowHi) eLow += p;
      if (k >= midLo && k <= midHi) eMid += p;
    }
    for (let k = highLo; k <= half; k++) eHigh += binPower(zRe, zIm, k, n);

    // ── Activaciones por flujo ──
    const fluxLow = 10 * Math.log10((eLow + floor) / (prevLow + floor));
    const fluxMid = 10 * Math.log10((eMid + floor) / (prevMid + floor));
    const riseLow = Math.max(0, eLow - prevLow);
    const riseMid = Math.max(0, eMid - prevMid);
    prevLow = eLow;
    prevMid = eMid;

    // Un hat abierto también sube energía en medios (poca): solo cuenta como
    // caja si la banda media domina a la aguda en ese frame.
    const dominance = Math.min(1, (2 * eMid) / (eMid + eHigh + 1e-30));
    // Y solo si la subida media no es la sombra de una subida grave (un bombo).
    const cross = riseMid / (riseMid + LOW_VS_MID * riseLow + 1e-30);
    const newSnare = ramp(fluxMid) * dominance * cross;
    snareAct = Math.max(snareAct * snareDecay, newSnare);
    const newKick = ramp(fluxLow);
    kickAct = Math.max(kickAct * kickDecay, newKick);
    clickAct = Math.max(clickAct * clickDecay, newKick);

    // ── Máscaras (suman 1 por construcción: snare + hats = 1 − kick) ──
    const kickGate = 1 - snareAct;
    const logXover = Math.log(KICK_XOVER_HZ + KICK_XOVER_BOOST_HZ * kickAct * kickGate);
    // Solo la parte del agudo que se explica como continuación de 3–6 kHz.
    const sizzleAmt = snareAct * Math.min(1, (SIZZLE_PRESENCE * ePres) / (eHigh + 1e-30));
    const clickAmt = CLICK_MAX * clickAct * kickGate;
    mKick[0] = 1;
    mSnare[0] = 0;
    for (let k = 1; k <= half; k++) {
      // 1/(1+(f/fx)^p) con (f/fx)^p = e^{p·(ln f − ln fx)}; acotado para no desbordar.
      const e = Math.min(60, KICK_SLOPE * (logF[k]! - logXover));
      const kb = 1 / (1 + Math.exp(e));
      const hb = Math.min(hatsBase[k]!, 1 - kb);
      const mid = 1 - kb - hb;
      const mk = kb + clickAmt * click[k]! * mid;
      const mh = hb * (1 - sizzleAmt * sizzle[k]!);
      mKick[k] = mk;
      mSnare[k] = 1 - mk - mh;
    }

    // ── kick: máscara + IFFT + overlap-add ──
    applyMask(zRe, zIm, aRe, aIm, mKick, n);
    fft.inverse(aRe, aIm);
    overlapAdd(aRe, aIm, win, invNorm, t0, len, kL, kR);

    // ── snare ──
    applyMask(zRe, zIm, aRe, aIm, mSnare, n);
    fft.inverse(aRe, aIm);
    overlapAdd(aRe, aIm, win, invNorm, t0, len, sL, sR);

    if (opts.onProgress && (j + 1) % progressEvery === 0) opts.onProgress((j + 1) / frames);
  }

  // hats = entrada − kick − snare: la máscara 1 − M_k − M_s, exacta por construcción.
  const hats: Float32Array[] = [];
  for (let c = 0; c < nch; c++) {
    const x = channels[c]!;
    const k = kick[c]!;
    const s = snare[c]!;
    const h = new Float32Array(len);
    for (let i = 0; i < len; i++) h[i] = x[i]! - k[i]! - s[i]!;
    hats.push(h);
  }

  opts.onProgress?.(1);
  return { kick, snare, hats };
}

// ── Ayudas ─────────────────────────────────────────────────────────────────

/** Rampa lineal del flujo en dB a [0, 1]. */
function ramp(fluxDb: number): number {
  const v = (fluxDb - FLUX_START_DB) / (FLUX_FULL_DB - FLUX_START_DB);
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

/** Potencia de L+R en el bin k (0 < k ≤ N/2) desde el espectro empaquetado. */
function binPower(re: Float32Array, im: Float32Array, k: number, n: number): number {
  const m = (n - k) & (n - 1);
  const a = re[k]!;
  const b = im[k]!;
  const c = re[m]!;
  const d = im[m]!;
  return 0.5 * (a * a + b * b + c * c + d * d);
}

/** dst = mask · src, con la máscara real y simétrica (M[N−k] = M[k]). */
function applyMask(
  srcRe: Float32Array,
  srcIm: Float32Array,
  dstRe: Float32Array,
  dstIm: Float32Array,
  mask: Float32Array,
  n: number,
): void {
  const half = n >> 1;
  dstRe[0] = srcRe[0]! * mask[0]!;
  dstIm[0] = srcIm[0]! * mask[0]!;
  for (let k = 1; k < half; k++) {
    const g = mask[k]!;
    dstRe[k] = srcRe[k]! * g;
    dstIm[k] = srcIm[k]! * g;
    dstRe[n - k] = srcRe[n - k]! * g;
    dstIm[n - k] = srcIm[n - k]! * g;
  }
  dstRe[half] = srcRe[half]! * mask[half]!;
  dstIm[half] = srcIm[half]! * mask[half]!;
}

/** Ventana de síntesis + normalización por fase, sumado en las salidas (re → L, im → R). */
function overlapAdd(
  re: Float32Array,
  im: Float32Array,
  win: Float32Array,
  invNorm: Float32Array,
  t0: number,
  len: number,
  outL: Float32Array,
  outR: Float32Array | null,
): void {
  const n = win.length;
  const hop = invNorm.length;
  const i0 = Math.max(0, -t0);
  const i1 = Math.min(n, len - t0);
  for (let i = i0; i < i1; i++) {
    const idx = t0 + i;
    // (idx mod hop) con idx ≥ 0: la fase de la muestra dentro del salto.
    const g = win[i]! * invNorm[idx % hop]!;
    outL[idx] = outL[idx]! + re[i]! * g;
    if (outR) outR[idx] = outR[idx]! + im[i]! * g;
  }
}
