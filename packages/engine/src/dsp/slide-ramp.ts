/** La altura de una nota que se desliza a otra, en semitonos que le FALTAN para llegar (ver `model/slide.ts`). */

import { slideShape } from '@orbit/core';

export class SlideRamp {
  /** Semitonos que se suman a la altura de destino: 0 cuando ya llegó, y entonces exactos. */
  off = 0;
  private from = 0;
  private pos = 0;
  private len = 0;

  get active(): boolean {
    return this.len > 0;
  }

  /** Empieza a `off` semitonos del destino y llega en `samples` muestras. */
  start(off: number, samples: number): void {
    this.off = off;
    this.from = off;
    this.pos = 0;
    this.len = Math.max(1, samples);
  }

  advance(n: number): void {
    this.pos += n;
    if (this.pos >= this.len) {
      this.off = 0;
      this.len = 0;
    } else {
      this.off = this.from * (1 - slideShape(this.pos / this.len));
    }
  }
}
