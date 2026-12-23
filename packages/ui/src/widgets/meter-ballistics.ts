/**
 * Cómo se mueve un medidor.
 *
 * El motor manda un cuadro cada 46 ms con el pico y el RMS de cada pista. Entre uno y
 * otro, la barra la mueve la interfaz:
 *
 * - Sube en el acto: un golpe se ve en el cuadro en que suena.
 * - Baja 24 dB por segundo, y nunca por debajo de lo que está sonando.
 * - La marca del pico aguanta 1,2 s donde llegó y luego baja igual.
 * - Por debajo de −100 dB es silencio, y silencio es cero. Tras parar, a los filtros les
 *   queda un residuo de 10⁻¹⁷ que mantenía despiertos los medidores para siempre (REN-08).
 *
 * Puro, sin DOM y sin reservar memoria al avanzar: se prueba en Node.
 */

/** Lo que baja una barra, en dB por segundo. */
export const METER_FALL_DB = 24;
/** Lo que aguanta la marca del pico antes de bajar, en milisegundos. */
export const PEAK_HOLD_MS = 1200;
/** El silencio, en dB. */
export const SILENCE_DB = -100;

const SILENCE = 10 ** (SILENCE_DB / 20);

/** Un nivel lineal tal cual, o 0 si no llega a −100 dB o no es un número. */
export function audible(level: number | undefined): number {
  return level !== undefined && level > SILENCE && level < Infinity ? level : 0;
}

/** Por cuánto se multiplica un nivel que lleva `ms` bajando. */
export function fallFactor(ms: number): number {
  return 10 ** ((-METER_FALL_DB * ms) / 20_000);
}

/** Lo que enseñan unos medidores ahora mismo: barra, línea de RMS y marca del pico, en lineal. */
export class MeterBank {
  readonly level: Float64Array;
  readonly rms: Float64Array;
  readonly hold: Float64Array;
  private readonly holdLeft: Float64Array;

  constructor(readonly size: number) {
    this.level = new Float64Array(size);
    this.rms = new Float64Array(size);
    this.hold = new Float64Array(size);
    this.holdLeft = new Float64Array(size);
  }

  /**
   * Avanza el medidor `i` los `ms` que han pasado hacia lo que suena. `fall` es
   * `fallFactor(ms)`: se calcula una vez por cuadro. Devuelve si le queda algo por bajar.
   */
  step(i: number, peak: number, rms: number, ms: number, fall: number): boolean {
    const level = Math.max(audible(peak), audible(this.level[i]! * fall));
    const line = Math.max(audible(rms), audible(this.rms[i]! * fall));
    this.level[i] = level;
    this.rms[i] = line;
    if (level >= this.hold[i]!) {
      this.hold[i] = level;
      this.holdLeft[i] = PEAK_HOLD_MS;
    } else if (this.holdLeft[i]! > 0) this.holdLeft[i]! -= ms;
    else this.hold[i] = Math.max(level, audible(this.hold[i]! * fall));
    return level > audible(peak) || line > audible(rms) || this.hold[i]! > level;
  }
}
