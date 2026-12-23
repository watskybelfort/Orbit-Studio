/** Lo que tarda una perilla en llegar a una nota que ya suena: lo que tardan los filtros (`COEF_SMOOTH_SECONDS`). */
const LIVE_SECONDS = 0.005;

/**
 * Un parámetro que se mueve con la nota sonando (V24-05): va a su destino en rampa, sin escalones.
 *
 * La voz pide un trozo con `advance` y usa `from + step · j` en su muestra j. Quieto, `step` es 0 y la cuenta da `from`
 * exacto: una nota a la que nadie le mueve nada suena bit a bit como antes. Va por campos y no devuelve nada porque un
 * double que cruza una llamada sale empaquetado.
 */
export class LiveParam {
  from: number = 0;
  step: number = 0;
  target: number = 0;
  private now: number = 0;
  /** ¿Va de camino? Una bandera y no una comparación: parado, que es casi siempre, `advance` no lee ni un double. */
  moving = false;

  constructor(value: number) {
    this.from = value;
    this.target = value;
    this.now = value;
  }

  to(value: number): void {
    if (value === this.target) return;
    this.target = value;
    this.moving = true;
  }

  advance(n: number, sr: number): void {
    if (!this.moving) return;
    const now = this.now;
    this.from = now;
    if (now === this.target) {
      this.step = 0;
      this.moving = false;
      return;
    }
    let next = now + (this.target - now) * (1 - Math.exp(-n / (LIVE_SECONDS * sr)));
    // Una exponencial no llega nunca: a una diezmilésima, se posa.
    if (Math.abs(this.target - next) < 1e-4 * (Math.abs(this.target) + 1e-3)) next = this.target;
    this.step = (next - now) / n;
    this.now = next;
  }
}
