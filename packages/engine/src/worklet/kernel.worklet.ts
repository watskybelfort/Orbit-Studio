/**
 * Envoltorio AudioWorklet del KernelCore. Se carga con
 * `audioWorklet.addModule(...)` (Vite lo empaqueta como worker).
 */

import { KernelCore } from '../kernel-core';
import { setConvolverIrAsync } from '../dsp/convolver';
import { KERNEL_NAME, METER_INTERVAL_BLOCKS, type ToKernel } from '../protocol';
import { KernelLoadMeter } from './load-meter';

// En vivo, el Convolver no construye su IR en este hilo: la pide al de la UI
// (02-H1). Fuera del worklet —render offline, tests— sigue siendo síncrono.
setConvolverIrAsync(true);

class OrbitKernelProcessor extends AudioWorkletProcessor {
  private core = new KernelCore(sampleRate);
  private blocks = 0;
  private loadMeter = new KernelLoadMeter(sampleRate);

  constructor() {
    super();
    this.port.onmessage = (e: MessageEvent<ToKernel>) => {
      this.core.handleMessage(e.data);
      this.sendStretchRequest();
      this.sendConvolverIrRequest();
      // Trozos de audio que pidió la UI para sus planes de stretch: viajan
      // transferidos (son copias recién hechas, nadie más las usa).
      const chunks = this.core.takeStretchSourceChunks();
      if (chunks) {
        for (const chunk of chunks) {
          const transfer: ArrayBuffer[] = [chunk.left.buffer as ArrayBuffer, chunk.right.buffer as ArrayBuffer];
          if (chunk.transients) transfer.push(chunk.transients.buffer as ArrayBuffer);
          this.port.postMessage({ type: 'stretchSourceChunk', chunk }, transfer);
        }
      }
    };
    this.port.postMessage({ type: 'ready' });
  }

  /**
   * Pide al hilo de la UI los planes de stretch que le faltan al kernel
   * (`render/stretch-plan.ts`). El buzón solo se llena al poner un snapshot o
   * cargar un sample: tras un mensaje, o dentro de `process()` cuando entra un
   * snapshot en cola —por eso también se mira ahí, con un getter que no aloca—.
   */
  private sendStretchRequest(): void {
    const items = this.core.takeStretchRequest();
    // Solo hay algo que mandar tras un snapshot o un sample nuevo (ver arriba):
    // un evento, no un bloque. Desde `process()` se llega únicamente cuando el
    // getter `stretchRequestPending` ya dijo que sí.
    // eslint-disable-next-line orbit/no-audio-thread-alloc
    if (items) this.port.postMessage({ type: 'stretchRequest', items });
  }

  /**
   * Pide al hilo de la UI las IR de Convolver que faltan (02-H1). Como los
   * planes de stretch: un evento —mover `size`/`decay`/`damp`, nacer la
   * unidad—, no un bloque. Desde `process()` solo se llega si el getter dijo
   * que sí (una automatización de `decay` que cruzó un paso de la rejilla).
   */
  private sendConvolverIrRequest(): void {
    // eslint-disable-next-line orbit/no-audio-thread-alloc
    const items = this.core.takeConvolverIrRequests();
    // eslint-disable-next-line orbit/no-audio-thread-alloc
    if (items) this.port.postMessage({ type: 'convolverIrRequest', items });
  }

  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const out = outputs[0];
    if (!out || out.length === 0) return true;
    const l = out[0]!;
    const r = out[1] ?? out[0]!;
    // Entrada en vivo (micro/instrumento/interfaz). Sin nada conectado el
    // array viene vacío; con un micro mono viene UN canal y el kernel lo
    // duplica; con una interfaz de ocho entradas vienen los ocho y el kernel
    // reparte cada uno a su pista según `setInputRoutes`.
    //
    // Se le pasa el array ENTERO y no el par de siempre: el nodo ya declara
    // `channelCount` con las entradas reales del aparato (ver `engine.ts`), y
    // quedarse aquí con los dos primeros canales tiraría los otros seis antes
    // de que nadie pudiera elegirlos.
    const started = this.loadMeter.begin();
    this.core.process(l, r, l.length, inputs[0]);
    this.loadMeter.end(started, l.length);
    // Un snapshot en cola que entró en este bloque puede haber dejado
    // peticiones de plan. Es un evento (un cambio cuantizado), no algo que
    // pase por bloque: el envío aloca, pero solo entonces.
    if (this.core.stretchRequestPending) this.sendStretchRequest();
    if (this.core.convolverIrPending) this.sendConvolverIrRequest();

    if (++this.blocks >= METER_INTERVAL_BLOCKS) {
      this.blocks = 0;
      // La ÚNICA alocación que se permite en este `process()`, y va firmada:
      // los medidores se emiten por el puerto, y el puerto serializa. El
      // cuadro es un objeto nuevo, pero sus arrays de picos y RMS son siempre
      // los mismos (`reuse`): `postMessage` los copia en el acto, así que
      // pisarlos en el cuadro siguiente es seguro. Lo que queda (el objeto,
      // el par de RMS del master y lo opcional: teclas, scope, capturas) es
      // del orden de cien bytes por cuadro. Ocurre una vez cada
      // METER_INTERVAL_BLOCKS (≈46 ms), no por bloque, y es lo que hace
      // visible el nivel en la interfaz.
      // eslint-disable-next-line orbit/no-audio-thread-alloc
      this.port.postMessage({ type: 'meters', frame: this.core.meterFrame(this.loadMeter.load, true) });
    }
    return true;
  }
}

registerProcessor(KERNEL_NAME, OrbitKernelProcessor);
