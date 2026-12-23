/**
 * Con cuánta ganancia entra el micro. Cada uno viene a un volumen, y aquí no hay
 * mesa donde subirlo: se lleva poco a poco hasta que la voz se oiga sobre el beat.
 *
 * También es el freno del acople. Si con altavoces la voz vuelve al micro, el
 * nivel sube solo; en cuanto pasa de la raya, la ganancia baja y ya no vuelve a
 * subir de ahí. Y si aun así el micro se queda clavado a tope, se apaga.
 */

/** Hasta dónde se lleva el pico de la voz: -9 dB. */
const META = 0.35;
/** Por debajo de esto no hay nadie cantando, y subir solo subiría el ruido del cuarto. */
const CALLADO = 0.015;
/** Con más, está demasiado fuerte. */
const RAYA = 0.7;
const TOPE = 8;
/** Cuánto se mueve por segundo, en dB: subir despacio no se nota, y bajar tiene que llegar a tiempo. */
const SUBE = 3;
const BAJA = 18;
/** Lo que tarda en olvidarse un pico, en segundos. */
const MEMORIA = 0.7;
/** Un micro así de lleno tanto rato no es una voz: es un pitido. */
const LLENO = 0.95;
const ACOPLE_S = 0.6;

export class Nivel {
  ganancia = 1;
  private tope = TOPE;
  private pico = 0;
  private lleno = 0;

  /** Un aviso del motor: el pico del micro, sin ganancia, y los segundos desde el anterior. `false` si hay que apagarlo. */
  oir(pico: number, segundos: number): boolean {
    this.pico = Math.max(pico, this.pico * Math.exp(-segundos / MEMORIA));
    this.lleno = pico >= LLENO ? this.lleno + segundos : 0;
    const suena = this.pico * this.ganancia;
    if (suena > RAYA) {
      this.ganancia *= 10 ** ((-BAJA * segundos) / 20);
      this.tope = this.ganancia;
    } else if (this.pico > CALLADO && suena < META) {
      this.ganancia = Math.min(this.tope, this.ganancia * 10 ** ((SUBE * segundos) / 20));
    }
    return this.lleno < ACOPLE_S;
  }
}
