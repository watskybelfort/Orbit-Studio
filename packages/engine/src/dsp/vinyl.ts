/**
 * Orbit Vinyl: el sabor de un disco — chasquidos, ruido de superficie, el
 * rumble del plato y la deriva de tono (wow/flutter) de un motor que nunca gira
 * perfecto.
 *
 * Todo el ruido sale de generadores con semilla propia (xorshift de `osc.ts`),
 * nunca de Math.random: dos renders del mismo proyecto tienen que dar EXACTAMENTE
 * el mismo WAV. Por lo mismo los generadores se consultan en cada muestra aunque
 * el nivel esté a cero — así el flujo de ruido no depende de dónde estén las
 * perillas.
 */

import { DelayLine } from './delayline';
import { Biquad, timeCoef } from './filters';
import { Noise, TWO_PI } from './osc';

/** 33⅓ rpm = 0.5556 vueltas por segundo: el wow de un plato va a ese ritmo. */
const WOW_HZ = 0.5556;
/** Flutter: dos componentes para que no suene a LFO puro. */
const FLUTTER_HZ = 7.3;
const FLUTTER2_HZ = 11.7;
const FLUTTER_START = 0.31;
const FLUTTER2_START = 0.67;
/** Profundidades máximas de la modulación (segundos de retardo). */
const WOW_MAX = 0.004;
const FLUTTER_MAX = 0.00025;
/**
 * Chasquidos por segundo con `crackle` al máximo. Más que esto deja de ser un
 * disco sucio y pasa a ser un ruido continuo.
 */
const CRACKLE_DENSITY = 420;
// Buffers de trabajo, del módulo (los vinilos se procesan uno detrás de otro
// en el mismo hilo). `Float64Array` para que entre etapas la señal siga siendo
// el double de antes. Antes iba todo en un bucle por muestra con ocho biquads,
// ocho ruidos y cuatro accesos a la línea de retardo: el JIT no inlineaba
// todos y cada double que cruzaba una de esas llamadas era un HeapNumber nuevo
// (~12 MB/s, medido en `alloc-dsp-heap-v1.test.ts`).
const VN_CHUNK = 128;
const VN_A = new Float64Array(VN_CHUNK);
const VN_B = new Float64Array(VN_CHUNK);
const VN_T = new Float64Array(VN_CHUNK);
const VN_U = new Float64Array(VN_CHUNK);

/** Cola de un chasquido: por encima de esto deja de ser un tic y es un golpe. */
const CRACKLE_TAU = 0.0012;

export class Vinyl {
  private readonly dlL: DelayLine;
  private readonly dlR: DelayLine;
  // Semillas distintas por canal y por función: nada correlacionado.
  private readonly hissL = new Noise(0x1f3a5b);
  private readonly hissR = new Noise(0x7c2d19);
  private readonly rumbleL = new Noise(0x3b91e7);
  private readonly rumbleR = new Noise(0x62af4d);
  private readonly trigL = new Noise(0x0d47c3);
  private readonly trigR = new Noise(0x59e082);
  private readonly clickL = new Noise(0x24b7f1);
  private readonly clickR = new Noise(0x486d0b);
  private readonly hissHpL = new Biquad();
  private readonly hissHpR = new Biquad();
  private readonly rumbleLpL = new Biquad();
  private readonly rumbleLpR = new Biquad();
  private readonly clickHpL = new Biquad();
  private readonly clickHpR = new Biquad();
  private readonly toneL = new Biquad();
  private readonly toneR = new Biquad();
  private readonly crackleCoef: number = 0;

  private wowPhase = 0;
  private flutPhase = FLUTTER_START;
  private flut2Phase = FLUTTER2_START;
  private clickEnvL = 0;
  private clickEnvR = 0;

  private wowDepth = 0;
  private flutDepth = 0;
  private baseDelay = 2;
  private hissGain = 0;
  private rumbleGain = 0;
  private crackleProb = 0;
  private crackleAmp = 0;

  constructor(private readonly sr: number) {
    const max = Math.ceil(sr * 0.02);
    this.dlL = new DelayLine(max);
    this.dlR = new DelayLine(max);
    // El siseo de superficie no tiene graves (esos son el rumble) ni brillo de
    // más: el paso bajo global (`tone`) le corta arriba.
    this.hissHpL.highpass(260, 0.707, sr);
    this.hissHpR.copyFrom(this.hissHpL);
    this.rumbleLpL.lowpass(55, 0.707, sr);
    this.rumbleLpR.copyFrom(this.rumbleLpL);
    // Un chasquido es un tic, no un golpe: fuera todo lo que esté por debajo.
    this.clickHpL.highpass(1200, 0.707, sr);
    this.clickHpR.copyFrom(this.clickHpL);
    this.toneL.lowpass(12000, 0.707, sr);
    this.toneR.copyFrom(this.toneL);
    this.crackleCoef = timeCoef(CRACKLE_TAU, sr);
  }

  /** crackle/noise/wow/flutter 0..1, tone en Hz. */
  set(crackle: number, noise: number, wow: number, flutter: number, tone: number): void {
    const cr = Math.min(1, Math.max(0, crackle));
    const ns = Math.min(1, Math.max(0, noise));
    this.wowDepth = Math.min(1, Math.max(0, wow)) * WOW_MAX * this.sr;
    this.flutDepth = Math.min(1, Math.max(0, flutter)) * FLUTTER_MAX * this.sr;
    // El retardo base es solo el margen que necesita la modulación: sin wow ni
    // flutter el efecto no mete latencia que no haga falta.
    this.baseDelay = 2 + this.wowDepth + this.flutDepth;
    this.hissGain = ns * 0.035;
    this.rumbleGain = ns * 0.6;
    this.crackleProb = (cr * CRACKLE_DENSITY) / this.sr;
    this.crackleAmp = cr * 0.12;
    this.toneL.lowpass(tone, 0.707, this.sr);
    this.toneR.copyFrom(this.toneL);
  }

  /**
   * Procesa in-place. Cero alocaciones —tampoco de números: va por pasadas
   * sobre buffers `Float64Array` del módulo (ver `VN_A`)—.
   */
  process(l: Float32Array, r: Float32Array, n: number): void {
    for (let start = 0; start < n; start += VN_CHUNK) {
      const m = Math.min(VN_CHUNK, n - start);
      this.platter(l, r, start, m);
      this.surface(VN_A, 0, m, this.hissL, this.hissHpL, this.rumbleL, this.rumbleLpL, this.trigL, this.clickL, this.clickHpL, true);
      this.surface(VN_B, 0, m, this.hissR, this.hissHpR, this.rumbleR, this.rumbleLpR, this.trigR, this.clickR, this.clickHpR, false);
      // Ancho de banda de la cadena: aguja + previo no llegan arriba.
      this.toneL.processPair(this.toneR, VN_A, VN_B, 0, m);
      for (let j = 0; j < m; j++) {
        l[start + j] = VN_A[j]!;
        r[start + j] = VN_B[j]!;
      }
    }
  }

  /**
   * El plato: wow/flutter leyendo de la línea de retardo, muestra a muestra
   * (la lectura llega a solo 2 muestras de lo que se escribe, así que esta
   * parte no se puede partir en bloques). Deja la señal leída en VN_A/VN_B.
   */
  private platter(l: Float32Array, r: Float32Array, start: number, m: number): void {
    const wowInc = WOW_HZ / this.sr;
    const flutInc = FLUTTER_HZ / this.sr;
    const flut2Inc = FLUTTER2_HZ / this.sr;
    for (let j = 0; j < m; j++) {
      // El wow/flutter es del PLATO, no del canal: la misma desviación de
      // velocidad para L y R, o el estéreo se abriría solo.
      const mod =
        this.wowDepth * Math.sin(TWO_PI * this.wowPhase) +
        this.flutDepth *
          (0.72 * Math.sin(TWO_PI * this.flutPhase) +
            0.28 * Math.sin(TWO_PI * this.flut2Phase));
      const d = this.baseDelay + mod;
      VN_A[j] = this.dlL.read(d);
      VN_B[j] = this.dlR.read(d);
      this.dlL.write(l[start + j]!);
      this.dlR.write(r[start + j]!);

      this.wowPhase += wowInc;
      if (this.wowPhase >= 1) this.wowPhase -= 1;
      this.flutPhase += flutInc;
      if (this.flutPhase >= 1) this.flutPhase -= 1;
      this.flut2Phase += flut2Inc;
      if (this.flut2Phase >= 1) this.flut2Phase -= 1;
    }
  }

  /**
   * Superficie de un canal sumada a `out`: siseo + rumble del motor +
   * chasquidos, en ese orden por muestra (el mismo orden de sumas que el
   * bucle por muestra de antes). Cada ruido y cada filtro recorren el bloque
   * en su clase (`Noise.fill`, `Biquad.processBlock`).
   */
  private surface(
    out: Float64Array,
    from: number,
    to: number,
    hiss: Noise,
    hissHp: Biquad,
    rumble: Noise,
    rumbleLp: Biquad,
    trig: Noise,
    click: Noise,
    clickHp: Biquad,
    left: boolean,
  ): void {
    hiss.fill(VN_T, from, to);
    hissHp.processBlock(VN_T, from, to);
    const hg = this.hissGain;
    for (let j = from; j < to; j++) out[j]! += VN_T[j]! * hg;

    rumble.fill(VN_T, from, to);
    rumbleLp.processBlock(VN_T, from, to);
    const rg = this.rumbleGain;
    for (let j = from; j < to; j++) out[j]! += VN_T[j]! * rg;

    // Chasquidos: sorteo por muestra (Poisson pobre pero convincente). La
    // amplitud sale del mismo sorteo, así el flujo no depende de la rama.
    trig.fill(VN_U, from, to);
    click.fill(VN_T, from, to);
    const prob = this.crackleProb;
    const amp = this.crackleAmp;
    const coef = this.crackleCoef;
    let env = left ? this.clickEnvL : this.clickEnvR;
    for (let j = from; j < to; j++) {
      const u = 0.5 + 0.5 * VN_U[j]!;
      if (u < prob) env = amp * (0.3 + (0.7 * u) / prob);
      VN_T[j] = VN_T[j]! * env;
      env = env > 1e-6 ? env * coef : 0;
    }
    if (left) this.clickEnvL = env;
    else this.clickEnvR = env;
    clickHp.processBlock(VN_T, from, to);
    for (let j = from; j < to; j++) out[j]! += VN_T[j]!;
  }

  /** El disco otra vez desde el principio: sin cola, y con los mismos ruidos que recién puesto. */
  clear(): void {
    this.dlL.clear();
    this.dlR.clear();
    this.toneL.restart();
    this.toneR.restart();
    this.hissHpL.reset();
    this.hissHpR.reset();
    this.rumbleLpL.reset();
    this.rumbleLpR.reset();
    this.clickHpL.reset();
    this.clickHpR.reset();
    this.hissL.reset();
    this.hissR.reset();
    this.rumbleL.reset();
    this.rumbleR.reset();
    this.trigL.reset();
    this.trigR.reset();
    this.clickL.reset();
    this.clickR.reset();
    this.clickEnvL = 0;
    this.clickEnvR = 0;
    this.wowPhase = 0;
    this.flutPhase = FLUTTER_START;
    this.flut2Phase = FLUTTER2_START;
  }
}
