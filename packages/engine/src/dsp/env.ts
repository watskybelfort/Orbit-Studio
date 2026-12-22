/** ADSR: ataque lineal, decay/release exponenciales. */

const enum Stage {
  Idle,
  Attack,
  Decay,
  Sustain,
  Release,
  Done,
}

export class ADSR {
  private stage: Stage = Stage.Idle;
  private value = 0;
  private attackInc = 0;
  private decayCoef = 0;
  private releaseCoef = 0;
  private sustain = 0.7;

  set(attack: number, decay: number, sustain: number, release: number, sr: number): void {
    this.attackInc = 1 / Math.max(1, attack * sr);
    this.decayCoef = Math.exp(-1 / Math.max(1, decay * sr * 0.25));
    this.releaseCoef = Math.exp(-1 / Math.max(1, release * sr * 0.25));
    this.sustain = sustain;
  }

  on(): void {
    this.stage = Stage.Attack;
  }

  off(): void {
    if (this.stage !== Stage.Idle && this.stage !== Stage.Done) {
      this.stage = Stage.Release;
    }
  }

  get active(): boolean {
    return this.stage !== Stage.Done && this.stage !== Stage.Idle;
  }

  tick(): number {
    switch (this.stage) {
      case Stage.Attack:
        this.value += this.attackInc;
        if (this.value >= 1) {
          this.value = 1;
          this.stage = Stage.Decay;
        }
        break;
      case Stage.Decay:
        this.value = this.sustain + (this.value - this.sustain) * this.decayCoef;
        if (this.value - this.sustain < 0.001) this.stage = Stage.Sustain;
        break;
      case Stage.Sustain:
        this.value = this.sustain;
        if (this.sustain <= 0.0005) this.stage = Stage.Done;
        break;
      case Stage.Release:
        this.value *= this.releaseCoef;
        if (this.value < 0.0005) {
          this.value = 0;
          this.stage = Stage.Done;
        }
        break;
      default:
        return 0;
    }
    return this.value;
  }

  /**
   * `tick()` para `buf[from..to)`, escrito: la misma secuencia de valores y
   * de etapas, con el valor y la etapa en locales. Existe por la basura: un
   * `tick()` por muestra que V8 no inlinea devuelve un double empaquetado
   * (HeapNumber) en cada muestra, y que lo inlinee o no depende de lo que el
   * proceso haya ejecutado antes (ver `alloc-dsp-heap-v1.test.ts`, «historia
   * mezclada»). Aquí no cruza ningún double por muestra.
   */
  fill(buf: Float64Array, from: number, to: number): void {
    let stage = this.stage;
    let value = this.value;
    const attackInc = this.attackInc;
    const decayCoef = this.decayCoef;
    const releaseCoef = this.releaseCoef;
    const sustain = this.sustain;
    for (let j = from; j < to; j++) {
      switch (stage) {
        case Stage.Attack:
          value += attackInc;
          if (value >= 1) {
            value = 1;
            stage = Stage.Decay;
          }
          break;
        case Stage.Decay:
          value = sustain + (value - sustain) * decayCoef;
          if (value - sustain < 0.001) stage = Stage.Sustain;
          break;
        case Stage.Sustain:
          value = sustain;
          if (sustain <= 0.0005) stage = Stage.Done;
          break;
        case Stage.Release:
          value *= releaseCoef;
          if (value < 0.0005) {
            value = 0;
            stage = Stage.Done;
          }
          break;
        default:
          buf[j] = 0;
          continue;
      }
      buf[j] = value;
    }
    this.stage = stage;
    this.value = value;
  }

  /**
   * `fill` desde 0 que se para donde la envolvente se apaga y devuelve cuántas
   * muestras siguió viva: la muestra en la que pasa a `Done` ya no cuenta,
   * igual que `tick()` seguido de `if (!active) break`. Lo sostenido y la caída
   * final, que son casi toda la vida de una nota, van en su propio bucle.
   */
  fillAlive(buf: Float64Array, n: number): number {
    if (!this.active) return 0;
    if (this.stage === Stage.Sustain && this.sustain > 0.0005) {
      this.value = this.sustain;
      buf.fill(this.sustain, 0, n);
      return n;
    }
    if (this.stage === Stage.Release) {
      const coef = this.releaseCoef;
      let value = this.value;
      for (let j = 0; j < n; j++) {
        value *= coef;
        if (value < 0.0005) {
          this.value = 0;
          this.stage = Stage.Done;
          return j;
        }
        buf[j] = value;
      }
      this.value = value;
      return n;
    }
    for (let j = 0; j < n; j++) {
      const value = this.tick();
      if (!this.active) return j;
      buf[j] = value;
    }
    return n;
  }
}

/** Envolvente de un solo decay exponencial (percusión). */
export class DecayEnv {
  private value = 0;
  private coef = 0;

  trigger(coefOrTime: number, sr?: number): void {
    this.value = 1;
    this.coef = sr !== undefined
      ? Math.exp(-1 / Math.max(1, coefOrTime * sr * 0.25))
      : coefOrTime;
  }

  tick(): number {
    this.value *= this.coef;
    return this.value;
  }

  /** `tick()` para `buf[from..to)`, escrito. Ver `ADSR.fill`: es por la basura. */
  fill(buf: Float64Array, from: number, to: number): void {
    let value = this.value;
    const coef = this.coef;
    for (let j = from; j < to; j++) {
      value *= coef;
      buf[j] = value;
    }
    this.value = value;
  }

  get active(): boolean {
    return this.value > 0.0005;
  }
}
