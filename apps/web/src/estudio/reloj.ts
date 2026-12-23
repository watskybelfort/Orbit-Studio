/**
 * Por dónde va el beat, en cualquier instante.
 *
 * El motor avisa de su posición cada ~46 ms (`METER_INTERVAL_BLOCKS`), y la
 * pantalla pinta cada 4 a 16. Entre aviso y aviso la posición se calcula con el
 * tempo; cuando llega el siguiente, la diferencia se corrige poco a poco, porque
 * los avisos no llegan a intervalos exactos y saltar a cada uno haría temblar el
 * cabezal. Un salto de verdad (play, otro beat) se toma tal cual.
 *
 * Es aritmética pura: el tiempo entra por parámetro, en milisegundos.
 */

const CORRECCION = 0.12;
/** Más que esto no es un aviso que llegó tarde: es otra posición. En beats. */
const SALTO = 0.2;

export class Reloj {
  private beat = 0;
  private desde = 0;
  private beatsPorMs = 0;
  private largo = 4;
  private andando = false;

  /** Un aviso del motor: `beat` es lo que se está oyendo en `ahora`, y `largo`, lo que dura el beat hasta que da la vuelta. */
  aviso(beat: number, ahora: number, bpm: number, largo: number): void {
    const previsto = this.leer(ahora);
    this.beatsPorMs = bpm / 60000;
    this.largo = largo;
    // La diferencia, por el camino corto: el beat da la vuelta y 3,99 está al lado de 0,01.
    let error = (beat - previsto) % largo;
    if (error > largo / 2) error -= largo;
    if (error < -largo / 2) error += largo;
    this.beat = this.andando && Math.abs(error) < SALTO ? previsto + error * CORRECCION : beat;
    this.desde = ahora;
    this.andando = true;
  }

  parar(): void {
    this.andando = false;
    this.beat = 0;
  }

  /** Si ya se oye algo: desde el primer aviso del motor hasta que se para. */
  get enMarcha(): boolean {
    return this.andando;
  }

  /** Posición dentro del beat, de 0 a `largo`. Parado, 0. */
  leer(ahora: number): number {
    if (!this.andando) return 0;
    const beat = this.beat + (ahora - this.desde) * this.beatsPorMs;
    return ((beat % this.largo) + this.largo) % this.largo;
  }
}
