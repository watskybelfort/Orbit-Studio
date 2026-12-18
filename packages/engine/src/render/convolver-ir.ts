/**
 * Las IR del Convolver, calculadas en el hilo de la UI (02-H1, auditoría
 * 2026-12-17): el kernel pide (`convolverIrRequest`), esto calcula a trozos de
 * `budgetMs` y devuelve (`convolverIr`) con los espectros transferidos.
 *
 * Construir una IR de 8 s con sus FFT cuesta del orden de 200 ms: hecho de
 * golpe en el hilo de audio eran 85 quanta sin audio por cada paso de la
 * perilla `decay`; hecho de golpe aquí sería la interfaz congelada ese rato.
 * A trozos no pasa ni una cosa ni la otra.
 *
 * De varias peticiones del MISMO convolver solo vale la última: arrastrar
 * `decay` cruza muchos pasos de rejilla, y calcular los intermedios no sirve
 * de nada (el kernel tiraría sus respuestas por `seq`).
 */

import { convolverIrSteps, type ConvolverIrRequest, type ConvolverIrSpec } from '../dsp/convolver';

export interface ConvolverIrReply {
  type: 'convolverIr';
  id: number;
  seq: number;
  spec: ConvolverIrSpec;
}

export class ConvolverIrBuilder {
  private queue: ConvolverIrRequest[] = [];
  private job: { req: ConvolverIrRequest; it: Generator<void, ConvolverIrSpec, void> } | null = null;
  private scheduled = false;

  constructor(
    private readonly deliver: (reply: ConvolverIrReply, transfer: ArrayBuffer[]) => void,
    private readonly schedule: (run: () => void) => void,
    private readonly budgetMs = 6,
    private readonly now: () => number = () =>
      typeof performance !== 'undefined' ? performance.now() : Date.now(),
  ) {}

  /** Peticiones nuevas: cada una sustituye a lo pendiente del mismo convolver. */
  request(items: readonly ConvolverIrRequest[]): void {
    for (const req of items) {
      this.queue = this.queue.filter((q) => q.conv !== req.conv);
      // Lo que se estaba calculando para ese convolver ya no vale.
      if (this.job?.req.conv === req.conv) this.job = null;
      this.queue.push(req);
    }
    this.kick();
  }

  /** Cuántas peticiones quedan (en curso incluida). */
  get pending(): number {
    return this.queue.length + (this.job ? 1 : 0);
  }

  clear(): void {
    this.queue = [];
    this.job = null;
  }

  private kick(): void {
    if (this.scheduled || this.pending === 0) return;
    this.scheduled = true;
    this.schedule(() => {
      this.scheduled = false;
      this.run();
    });
  }

  /** Un trozo de trabajo: hasta agotar `budgetMs`. */
  run(): void {
    const until = this.now() + this.budgetMs;
    while (this.now() < until) {
      if (!this.job) {
        const req = this.queue.shift();
        if (!req) break;
        this.job = { req, it: convolverIrSteps(req.sr, req.size, req.decay, req.damp) };
      }
      const r = this.job.it.next();
      if (r.done) {
        const { req } = this.job;
        this.job = null;
        const spec = r.value;
        const transfer: ArrayBuffer[] = [];
        for (const st of spec.l) transfer.push(st.h.buffer as ArrayBuffer);
        for (const st of spec.r) transfer.push(st.h.buffer as ArrayBuffer);
        this.deliver({ type: 'convolverIr', id: req.id, seq: req.seq, spec }, transfer);
      }
    }
    this.kick();
  }
}
