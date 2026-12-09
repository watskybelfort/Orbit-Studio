/**
 * Las herramientas del Editor de audio fuera del hilo de UI: el cliente del
 * worker (cancelación, respuestas raras), el propio worker con el motor de
 * verdad (armonía, curva y la «Corrección simple») y la regla que lo cierra
 * todo: ningún componente del editor llama al DSP de afinar directamente.
 *
 * Sin jsdom: el worker se ejercita con un `self` de mentira y el cliente con un
 * Worker falso inyectado, como `tune-worker.test.ts`.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  isAudioToolResponse,
  runAudioToolWorker,
  type AudioToolRequest,
  type AudioToolResponse,
  type AudioToolWorkerLike,
} from '../src/editors/audio/audio-tools-protocol';
import { TuneCancelledError } from '../src/state/tune-worker-protocol';
import { readSource } from './read-source';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

class FakeWorker implements AudioToolWorkerLike {
  onmessage: ((e: MessageEvent<unknown>) => void) | null = null;
  onerror: ((e: ErrorEvent) => void) | null = null;
  posted: { msg: AudioToolRequest; transfer: Transferable[] }[] = [];
  terminated = 0;
  postMessage(msg: AudioToolRequest, transfer: Transferable[]): void {
    this.posted.push({ msg, transfer });
  }
  terminate(): void {
    this.terminated++;
  }
  reply(data: AudioToolResponse | Record<string, unknown>): void {
    this.onmessage?.({ data } as MessageEvent<unknown>);
  }
}

const SR = 44100;

function tono(seconds: number, hz: number): Float32Array {
  const n = Math.round(seconds * SR);
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const p = (2 * Math.PI * hz * i) / SR;
    const env = Math.min(1, i / (0.02 * SR), (n - i) / (0.02 * SR));
    x[i] = env * (0.5 * Math.sin(p) + 0.3 * Math.sin(2 * p) + 0.15 * Math.sin(3 * p));
  }
  return x;
}

describe('cliente', () => {
  it('copia y transfiere el audio (el editor conserva el suyo) y resuelve con la respuesta', async () => {
    const w = new FakeWorker();
    const x = tono(0.1, 220);
    const p = runAudioToolWorker({ kind: 'curve', left: x, right: x, sampleRate: SR }, { createWorker: () => w });
    expect(w.posted).toHaveLength(1);
    const sent = w.posted[0]!;
    expect(sent.msg.kind).toBe('curve');
    if (sent.msg.kind !== 'curve') return;
    expect(sent.msg.left).not.toBe(x);
    expect(sent.transfer).toHaveLength(1); // mono: un solo buffer para los dos lados
    expect(x.length).toBeGreaterThan(0);
    const curve = { cents: new Float32Array([6900]), hopSec: 0.01, offsetSec: 0 };
    w.reply({ kind: 'curve', curve });
    await expect(p).resolves.toEqual({ kind: 'curve', curve });
    expect(w.terminated).toBe(1);
  });

  it('cancelar termina el worker y rechaza con TuneCancelledError', async () => {
    const w = new FakeWorker();
    const abort = new AbortController();
    const x = tono(0.05, 220);
    const p = runAudioToolWorker({ kind: 'correct', left: x, right: x, sampleRate: SR, options: { strength: 1, transpose: 0 } }, {
      createWorker: () => w,
      signal: abort.signal,
    });
    abort.abort();
    await expect(p).rejects.toBeInstanceOf(TuneCancelledError);
    expect(w.terminated).toBe(1);
    // Ya cancelado antes de empezar: ni se arranca.
    let made = 0;
    await expect(
      runAudioToolWorker({ kind: 'harmony', project: (await import('@orbit/core')).createEmptyProject() }, {
        signal: abort.signal,
        createWorker: () => {
          made++;
          return new FakeWorker();
        },
      }),
    ).rejects.toBeInstanceOf(TuneCancelledError);
    expect(made).toBe(0);
  });

  it('un fallo, una respuesta rara o de otro tipo rechazan con su motivo', async () => {
    const x = tono(0.05, 220);
    const pedir = (w: FakeWorker) => runAudioToolWorker({ kind: 'curve', left: x, right: x, sampleRate: SR }, { createWorker: () => w });
    const a = new FakeWorker();
    const pa = pedir(a);
    a.reply({ kind: 'failed', error: 'sin voz' });
    await expect(pa).rejects.toThrow('sin voz');
    const b = new FakeWorker();
    const pb = pedir(b);
    b.reply({ kind: 'lo-que-sea' });
    await expect(pb).rejects.toThrow(/no se entiende/);
    const c = new FakeWorker();
    const pc = pedir(c);
    c.reply({ kind: 'harmony', harmony: null });
    await expect(pc).rejects.toThrow(/otra cosa/);
  });

  it('las guardas de tipo', () => {
    expect(isAudioToolResponse({ kind: 'harmony', harmony: null })).toBe(true);
    expect(isAudioToolResponse({ kind: 'harmony', harmony: { chords: 'no' } })).toBe(false);
    expect(isAudioToolResponse({ kind: 'curve', curve: { cents: [1], hopSec: 1, offsetSec: 0 } })).toBe(false);
    expect(isAudioToolResponse({ kind: 'corrected', left: new Float32Array(1), right: new Float32Array(1) })).toBe(true);
    expect(isAudioToolResponse(null)).toBe(false);
  });
});

describe('audio-tools-worker.ts (con el motor de verdad)', () => {
  async function arrancar() {
    const posted: AudioToolResponse[] = [];
    const scope = {
      onmessage: null as ((e: MessageEvent<AudioToolRequest>) => void) | null,
      postMessage: (m: AudioToolResponse) => posted.push(m),
      close: vi.fn(),
    };
    vi.stubGlobal('self', scope);
    vi.resetModules();
    await import('../src/editors/audio/audio-tools-worker');
    const send = (data: AudioToolRequest) => scope.onmessage!({ data } as MessageEvent<AudioToolRequest>);
    return { scope, posted, send };
  }

  it('curva: La3 + 35 cents se lee como tal, y cierra', async () => {
    const { posted, send, scope } = await arrancar();
    const x = tono(0.6, 220 * Math.pow(2, 35 / 1200));
    send({ kind: 'curve', left: x, right: x, sampleRate: SR });
    const out = posted.at(-1)!;
    expect(out.kind).toBe('curve');
    if (out.kind !== 'curve') return;
    const voiced = Array.from(out.curve.cents).filter(Number.isFinite);
    expect(voiced.length).toBeGreaterThan(10);
    const sorted = voiced.sort((a, b) => a - b);
    expect(sorted[sorted.length >> 1]!).toBeCloseTo(5735, -1);
    expect(scope.close).toHaveBeenCalledOnce();
  });

  it('corrección simple cromática: el mismo largo, y el centro va a La3', async () => {
    const { posted, send } = await arrancar();
    const x = tono(0.6, 220 * Math.pow(2, 35 / 1200));
    send({ kind: 'correct', left: x, right: x, sampleRate: SR, options: { strength: 1, transpose: 0 } });
    const out = posted.at(-1)!;
    expect(out.kind).toBe('corrected');
    if (out.kind !== 'corrected') return;
    expect(out.left).toHaveLength(x.length);
    const { detectPitchTrack } = await import('@orbit/engine');
    const { curveFromTrack } = await import('../src/editors/audio/vocal-notes-model');
    const cents = Array.from(curveFromTrack(detectPitchTrack(out.left, SR)).cents).filter(Number.isFinite).sort((a, b) => a - b);
    expect(Math.abs(cents[cents.length >> 1]! - 5700)).toBeLessThan(8);
  });

  it('armonía: sin MIDI ni beat no inventa nada; un fallo vuelve con nombre', async () => {
    const core = await import('@orbit/core');
    const { posted, send } = await arrancar();
    send({ kind: 'harmony', project: core.createEmptyProject() });
    expect(posted.at(-1)).toEqual({ kind: 'harmony', harmony: null });
    send({ kind: 'harmony', project: { ...core.createEmptyProject(), clips: null } as never });
    expect(posted.at(-1)?.kind).toBe('failed');
  });
});

describe('nada de afinar en el hilo de UI', () => {
  const DSP = ['correctPitch(', 'tuneToSong(', 'renderVocalTune(', 'detectPitchTrack(', 'harmonyFromNotes(', 'harmonyFromAudio('];
  const UI_FILES = [
    'editors/audio/AudioEditor.tsx',
    'editors/audio/TunePanel.tsx',
    'editors/audio/VocalNotesView.tsx',
    'editors/audio/tune-run.ts',
    'editors/audio/tune-panel-model.ts',
    'state/flow-tune.ts',
  ];

  for (const file of UI_FILES) {
    it(`${file} no llama al DSP de afinar: lo pide a un worker`, () => {
      const src = readSource(file);
      for (const call of DSP) expect(src, call).not.toContain(call);
    });
  }

  it('los workers sí: el de herramientas corre armonía, curva y corrección simple', () => {
    const worker = readSource('editors/audio/audio-tools-worker.ts');
    for (const call of ['correctPitch(', 'detectPitchTrack(', 'harmonyFromNotes(', 'harmonyFromAudio(']) {
      expect(worker).toContain(call);
    }
    // Y el panel lanza las tres operaciones por `tune-run.ts`, que va al worker.
    const run = readSource('editors/audio/tune-run.ts');
    expect(run).toContain("kind: 'correct'");
    expect(run).toContain('tuneToSongProcess(');
    expect(run).toContain('renderVocalTuneProcess(');
  });
});
