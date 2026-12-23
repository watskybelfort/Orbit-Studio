/** Un nivel lineal, en dB y a su altura, y cómo sube y baja un medidor. Sin DOM. */

export const METER_FLOOR_DB = -60;
const METER_TOP_DB = 6;
/** Lo más que se ve bajar. */
export const GR_RANGE_DB = 24;
const HOLD_MS = 1000;
const FALL_DB_PER_S = 24;

export const toDb = (level: number): number => 20 * Math.log10(Math.max(1e-5, level));
/** Un nivel, a su altura 0..1. */
export const meterHeight = (db: number): number => Math.min(1, Math.max(0, (db - METER_FLOOR_DB) / (METER_TOP_DB - METER_FLOOR_DB)));

/** Un medidor sin DOM: sube en el acto, baja a su ritmo y guarda el pico. */
export class Ballistics {
  level: number;
  held: number;
  max: number;
  private heldAt = 0;
  private at = 0;

  constructor(private readonly rest: number) {
    this.level = this.held = this.max = rest;
  }

  push(db: number, now: number): void {
    const fall = (FALL_DB_PER_S * Math.min(200, now - this.at)) / 1000;
    this.at = now;
    this.level = Math.max(this.rest, db, this.level - fall);
    if (db >= this.held || now - this.heldAt > HOLD_MS) {
      this.held = Math.max(this.rest, db);
      this.heldAt = now;
    }
    this.max = Math.max(this.max, db);
  }

  reset(): void {
    this.max = this.rest;
  }
}
