/**
 * Por dónde sale el audio del motor en vivo: directo al aparato, o por el nodo
 * que ponga quien lo incrusta (la web, con su volumen).
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { AudioEngine } from '../src/engine';

const destination = { es: 'el aparato' };
const connect = vi.fn();

function conAudioDeMentira(): void {
  vi.stubGlobal('AudioContext', class {
    destination = destination;
    state = 'running';
    audioWorklet = { addModule: async () => undefined };
  });
  vi.stubGlobal('AudioWorkletNode', class {
    port = { postMessage: () => undefined, onmessage: null };
    connect = connect;
  });
}

afterEach(() => { vi.unstubAllGlobals(); connect.mockClear(); });

describe('AudioEngine.output', () => {
  it('sin nada puesto, directo al aparato', async () => {
    conAudioDeMentira();
    await new AudioEngine().init();
    expect(connect).toHaveBeenCalledExactlyOnceWith(destination);
  });

  it('con un nodo propio, solo por él y en el contexto del motor', async () => {
    conAudioDeMentira();
    const engine = new AudioEngine();
    const volumen = { es: 'el volumen de la web' } as unknown as AudioNode;
    const salida = vi.fn(() => volumen);
    engine.output = salida;
    await engine.init();
    expect(connect).toHaveBeenCalledExactlyOnceWith(volumen);
    expect(salida).toHaveBeenCalledExactlyOnceWith(engine.audioContext);
  });
});
