/**
 * Un efecto puesto en su hueco: la unidad, su mezcla seco/mojado y lo que hay
 * que recordar de un bloque a otro para que ponerlo, quitarlo, encenderlo o
 * apagarlo no chasquee (DSP-13).
 *
 * Apagado = lo que entra, tal cual. Encender o apagar funde en 10 ms entre eso
 * y lo que sale del hueco, con `h = m²(3 − 2m)`. Al llegar a apagado, la unidad
 * deja de procesar y se vacía: al volver a encenderla no suena la cola de
 * antes.
 *
 * Al encender, la unidad escucha antes de sonar. Primero le llega la señal
 * fundida desde 0, otros 10 ms: si no, sus líneas de retardo arrancan con un
 * escalón y el coro lo suelta a los 15 ms, ya dentro. Uno que va tarde
 * (limitador, Autotune) no lo necesita, pero no tiene nada que dar hasta que
 * pasa su latencia: esas muestras son su espera. `PdcDelay` espera lo mismo y
 * funde con la misma curva, así que las demás pistas siguen alineadas con esta
 * muestra a muestra.
 *
 * Y lo que sale del hueco son siempre números: ver `recover`.
 */

import type { CompiledEffect } from '../protocol';
import type { EffectUnit } from './effects';
import { PdcDelay } from './pdc-delay';
import type { SlotMeter } from './slot-meter';

/** Lo que tarda un efecto en entrar o en irse. */
const FADE_SECONDS = 0.01;

/** Ese tiempo en muestras: el mismo para el efecto y para las líneas de latencia. */
export function fxFade(sr: number): number {
  return Math.max(1, Math.round(FADE_SECONDS * sr));
}

/** Lo que entra al hueco, y su seco. Del módulo: los huecos van uno detrás de otro. */
const BLOCK = 128;
const IN_L = new Float32Array(BLOCK);
const IN_R = new Float32Array(BLOCK);
const DRY_L = new Float32Array(BLOCK);
const DRY_R = new Float32Array(BLOCK);
/**
 * El `mix` del bloque anterior, sin sacarlo a una variable que mezcle dos
 * orígenes: esa mezcla empaquetaba un HeapNumber por hueco y bloque (~7 KB/s
 * medido en `alloc-heap-v1`).
 */
const PREV = new Float64Array(1);

/** Más muestras de las que pide ninguna espera. */
const PLENTY = 0x3fffffff;
/** Notas que puede tener esperando un efecto que va con ellas. */
const MAX_HITS = 32;

function copy(dst: Float32Array, src: Float32Array, n: number): void {
  for (let i = 0; i < n; i++) dst[i] = src[i]!;
}

/**
 * ¿Es audio, o hay algo que no es un número? Basta con la suma: un NaN o un infinito se queda en ella, y un bloque de
 * float32 finitos no llega a desbordarla.
 */
export function isAudio(bl: Float32Array, br: Float32Array, n: number): boolean {
  let sum = 0;
  for (let i = 0; i < n; i++) sum += bl[i]! + br[i]!;
  return Number.isFinite(sum);
}

/** `copy`, con un 0 donde no haya un número. */
export function copyAudio(dst: Float32Array, src: Float32Array, n: number): void {
  for (let i = 0; i < n; i++) {
    const x = src[i]!;
    dst[i] = Number.isFinite(x) ? x : 0;
  }
}

/** Un bloque de una señal que sube desde 0 en `fade` muestras y ya va por la `from`. */
function fadeIn(bl: Float32Array, br: Float32Array, n: number, from: number, fade: number): void {
  for (let i = 0; i < n; i++) {
    const m = Math.min(1, (from + i + 1) / fade);
    const h = m * m * (3 - 2 * m);
    bl[i]! *= h;
    br[i]! *= h;
  }
}

/**
 * El revés: lo que entra a una cadena que se acaba de mutear, camino de 0. Cortado en seco se quedaba grabado en el delay
 * o la reverb, y al desmutear enseguida sonaba el corte en la cola (hasta 7,5 veces el salto normal).
 */
export function fadeOut(bl: Float32Array, br: Float32Array, n: number, from: number, fade: number): void {
  for (let i = 0; i < n; i++) {
    const m = Math.max(0, 1 - (from + i + 1) / fade);
    const h = m * m * (3 - 2 * m);
    bl[i]! *= h;
    br[i]! *= h;
  }
}

export class FxSlot {
  /** Su sitio en la cadena. */
  at = 0;
  /** Quien mira lo que hace, si alguien mira. */
  meter: SlotMeter | null = null;
  /** Lo tarde que le llega el audio, en muestras. Lo pone el kernel, y solo si `timed` o `hears`. */
  lag = 0;
  /** Mira el reloj del tema (`bindTransport`). */
  readonly timed: boolean;
  /** El canal cuyas notas oye (`EffectUnit.hit`); -1 = ninguno. */
  private hears = -1;
  /** Muestras que le faltan a cada nota que ya ha empezado para llegar al hueco. */
  private due: Int32Array | null = null;
  private dueCount = 0;
  /** Lo más que puede llegar a retrasar la señal, en muestras. */
  readonly maxLatency: number;
  /** El seco, retrasado lo mismo que un efecto que va tarde (02-H3). null = va a tiempo. */
  private readonly dry: PdcDelay | null;
  /** Por dónde va el fundido: 0 = apagado, `fade` = encendido del todo. */
  private k = 0;
  /** Muestras que ha recibido la unidad desde que echó a andar (0 = vacía). */
  private fed = 0;
  /** Por dónde va el fundido de lo que entra al hueco (`fade` = no hay). Ver `land`. */
  private risen: number;
  /** El `mix` del bloque anterior (NaN = ninguno). */
  private readonly prevMix = new Float64Array(1).fill(NaN);
  /** La última mezcla que se le dijo a la unidad (`EffectUnit.blend`; NaN = ninguna). */
  private readonly told = new Float64Array(1).fill(NaN);

  /**
   * `slot` es el del proyecto puesto: `enabled` y `mix` se leen de él en cada
   * bloque. `entering`: se pone con el audio ya sonando, así que entra
   * fundiendo; si no, está desde el principio como diga el slot.
   */
  constructor(
    public slot: CompiledEffect,
    readonly unit: EffectUnit,
    private readonly fade: number,
    entering: boolean,
  ) {
    this.risen = fade;
    this.timed = unit.bindTransport !== undefined;
    this.maxLatency = unit.maxLatency ?? unit.latency ?? 0;
    this.dry = this.maxLatency > 0 ? new PdcDelay(this.maxLatency, fade) : null;
    if (!entering) this.land();
  }

  /** Oye las notas del canal `channel`, o de ninguno (-1). Reserva, así que va entre bloques. */
  listen(channel: number): void {
    this.hears = channel;
    if (channel >= 0) this.due ??= new Int32Array(MAX_HITS);
    else this.dueCount = 0;
  }

  /** Una nota del canal `channel` empieza en la muestra `at` del bloque. */
  note(channel: number, at: number): void {
    if (channel !== this.hears || this.due === null || this.dueCount === MAX_HITS) return;
    this.due[this.dueCount++] = at + this.lag;
  }

  /** Le cuenta a la unidad las notas que llegan en este bloque. */
  private tellHits(n: number): void {
    const due = this.due!;
    let kept = 0;
    for (let i = 0; i < this.dueCount; i++) {
      const at = due[i]!;
      if (at < n) this.unit.hit!(at);
      else due[kept++] = at - n;
    }
    this.dueCount = kept;
  }

  /** Apagado del todo: lo que entra es lo que sale, y no hay que procesarlo. */
  get idle(): boolean {
    return this.k === 0 && !this.slot.enabled;
  }

  /** Lo que retrasa la señal, en muestras: nada si está apagado. */
  get latency(): number {
    return this.slot.enabled && this.dry !== null ? this.unit.latency ?? 0 : 0;
  }

  /** Ya no está en el proyecto: se apaga desde donde esté. */
  leave(): void {
    if (this.slot.enabled) this.slot = { ...this.slot, enabled: false };
  }

  /**
   * Deja la unidad vacía, si paró con algo dentro. Se llama en el bloque
   * SIGUIENTE al último que procesó, para no sumar los dos costes: vaciar una
   * convolución de 8 s son 0,5 ms.
   */
  clean(): void {
    if (this.fed === 0) return;
    this.fed = 0;
    this.prevMix[0] = NaN;
    this.told[0] = NaN;
    this.unit.reset();
  }

  /** Un bloque apagado: no toca el audio. Si alguien mira, ve que sale lo que entra. */
  rest(bl: Float32Array, br: Float32Array, n: number): void {
    this.clean();
    this.dueCount = 0;
    const meter = this.meter;
    if (meter === null) return;
    meter.before(bl, br, n);
    meter.after(bl, br, n, null);
  }

  /**
   * Como diga el slot y sin fundido: para una cadena que estaba callada. Con
   * `rise`, lo que entra al hueco sube desde 0: al desmutear, un efecto que
   * retrasa soltaba el escalón con el volumen ya arriba (el Autotune, 74 veces
   * el salto normal).
   */
  land(rise = false): void {
    if (rise) {
      this.risen = 0;
      this.dueCount = 0; // las notas de mientras callaba
    }
    if (this.k === 0) this.clean();
    this.k = this.slot.enabled ? this.fade : 0;
    if (!this.slot.enabled) return;
    if (this.fed === 0) this.dry?.settle(this.latency);
    this.fed = PLENTY;
  }

  /**
   * Un bloque con la cadena callada (02-H4): la unidad sigue con entrada a cero
   * para que su cola no espere congelada. El `mix` no se aplica: no cambia el
   * estado de la unidad y la salida se tira.
   */
  drain(bl: Float32Array, br: Float32Array, n: number, scL: Float32Array | null, scR: Float32Array | null): void {
    this.land();
    if (this.dueCount > 0) this.tellHits(n);
    if (this.idle) this.clean();
    else this.unit.process(bl, br, n, scL, scR);
  }

  process(bl: Float32Array, br: Float32Array, n: number, scL: Float32Array | null, scR: Float32Array | null): void {
    if (this.risen < this.fade) {
      fadeIn(bl, br, n, this.risen, this.fade);
      this.risen += n;
    }
    const meter = this.meter;
    if (meter !== null) meter.before(bl, br, n);
    const unit = this.unit;
    if (this.dueCount > 0) this.tellHits(n);
    // Solo cuando cambia: un número con decimales por una llamada a clases distintas es un HeapNumber por hueco y bloque.
    if (unit.blend !== undefined && this.told[0]! !== this.slot.mix) {
      this.told[0] = this.slot.mix;
      unit.blend(this.slot.mix);
    }
    const mix = unit.blend === undefined ? this.slot.mix : 1;
    const rampMix = !Number.isNaN(this.prevMix[0]!) && this.prevMix[0]! !== mix;
    PREV[0] = this.prevMix[0]!;
    this.prevMix[0] = mix;
    const moving = this.k < this.fade || !this.slot.enabled;
    copy(IN_L, bl, n);
    copy(IN_R, br, n);
    // El seco es lo que entra; el de un efecto que va tarde, con su retraso. Esa
    // línea se escribe siempre, también con el `mix` a tope: si no, bajarlo
    // leería un hueco.
    const dry = this.dry;
    const dryL = dry === null ? IN_L : DRY_L;
    const dryR = dry === null ? IN_R : DRY_R;
    if (dry !== null) {
      copy(DRY_L, bl, n);
      copy(DRY_R, br, n);
    }
    // Lo primero que recibe una unidad que entra a tiempo, desde 0.
    if (dry === null && this.fed < this.fade) fadeIn(bl, br, n, this.fed, this.fade);
    unit.process(bl, br, n, scL, scR);
    if (dry !== null) {
      if (this.fed === 0) dry.settle(this.latency);
      else if (this.slot.enabled) dry.delay = this.latency;
      dry.process(DRY_L, DRY_R, n);
    }
    if (rampMix) {
      const m0 = PREV[0]!;
      const step = (mix - m0) / n;
      for (let i = 0; i < n; i++) {
        const m = m0 + step * (i + 1);
        bl[i] = dryL[i]! * (1 - m) + bl[i]! * m;
        br[i] = dryR[i]! * (1 - m) + br[i]! * m;
      }
    } else if (mix < 0.999) {
      for (let i = 0; i < n; i++) {
        bl[i] = dryL[i]! * (1 - mix) + bl[i]! * mix;
        br[i] = dryR[i]! * (1 - mix) + br[i]! * mix;
      }
    }
    if (moving) this.crossfade(bl, br, n);
    if (!isAudio(bl, br, n)) this.recover(bl, br, n);
    if (meter !== null) meter.after(bl, br, n, unit);
  }

  /**
   * Ha salido algo que no es un número. Uno solo se queda para siempre en los
   * filtros de lo que venga detrás, hasta el Máster: la mezcla calla y no vuelve
   * hasta reabrir el proyecto. Se para aquí: suena lo que entró, y la unidad
   * vuelve a empezar vacía y entra fundiendo, como si se acabara de encender.
   */
  private recover(bl: Float32Array, br: Float32Array, n: number): void {
    copyAudio(bl, IN_L, n);
    copyAudio(br, IN_R, n);
    this.k = 0;
    this.fed = 1; // tiene algo dentro, y malo: que `clean` la vacíe
    this.clean();
  }

  /** De lo que entró (apagado) a lo que sale del hueco (encendido), o al revés. */
  private crossfade(bl: Float32Array, br: Float32Array, n: number): void {
    const on = this.slot.enabled;
    const fade = this.fade;
    const wait = this.dry !== null ? this.latency : fade;
    let k = this.k;
    let fed = this.fed;
    for (let i = 0; i < n; i++) {
      if (!on) {
        if (k > 0) k--;
      } else if (fed < wait) {
        fed++;
      } else if (k < fade) {
        k++;
      }
      const m = k / fade;
      const h = m * m * (3 - 2 * m);
      bl[i] = IN_L[i]! + (bl[i]! - IN_L[i]!) * h;
      br[i] = IN_R[i]! + (br[i]! - IN_R[i]!) * h;
    }
    this.k = k;
    this.fed = Math.max(fed, 1);
  }
}

/** Lo que retrasa una cadena entera, en muestras; con `worst`, lo más que podría. */
export function chainLatency(chain: readonly FxSlot[], worst = false): number {
  let lat = 0;
  for (let i = 0; i < chain.length; i++) lat += worst ? chain[i]!.maxLatency : chain[i]!.latency;
  return lat;
}

/**
 * La cadena de unos `slots` tras cambiar el proyecto, con lo que `placed` dice
 * que hay puesto en cada uno. `before` es la misma cadena antes del cambio: lo
 * que sonaba y ya no está sigue en su sitio hasta acabar de irse.
 */
export function linkChain(
  slots: readonly (CompiledEffect | null)[],
  placed: (slot: CompiledEffect) => FxSlot | undefined,
  before: readonly FxSlot[] = [],
): FxSlot[] {
  const gone = before.filter((fx) => !fx.idle && placed(fx.slot) !== fx);
  const chain: FxSlot[] = [];
  let g = 0;
  for (let s = 0; s < slots.length; s++) {
    for (; g < gone.length && gone[g]!.at <= s; g++) chain.push(gone[g]!);
    const slot = slots[s];
    const fx = slot ? placed(slot) : undefined;
    if (!fx) continue;
    fx.at = s;
    chain.push(fx);
  }
  for (; g < gone.length; g++) chain.push(gone[g]!);
  for (const fx of gone) fx.leave();
  return chain;
}
