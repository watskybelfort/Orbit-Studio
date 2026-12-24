/**
 * «Afinar al tema» fuera del hilo de UI: el protocolo del worker, su cliente con
 * cancelación, el propio worker (con el motor de verdad, en node) y la
 * transacción de `audio-edit-actions` que lo aplica en un solo paso de undo.
 *
 * Sin jsdom: el worker se ejercita con un `self` de mentira y el cliente con un
 * Worker falso inyectado (regla del repo para los tests de ui).
 */

import { readFileSync } from 'node:fs';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  isTuneWorkerResponse,
  runTuneWorker,
  TuneCancelledError,
  tuneProgressFraction,
  tuneProgressLabel,
  type TuneWorkerLike,
  type TuneWorkerRequest,
  type TuneWorkerResponse,
} from '../src/state/tune-worker-protocol';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** Worker falso: guarda lo que recibe y deja contestar a mano. */
class FakeWorker implements TuneWorkerLike {
  onmessage: ((e: MessageEvent<unknown>) => void) | null = null;
  onerror: ((e: ErrorEvent) => void) | null = null;
  posted: { msg: TuneWorkerRequest; transfer: Transferable[] }[] = [];
  terminated = 0;
  postMessage(msg: TuneWorkerRequest, transfer: Transferable[]): void {
    this.posted.push({ msg, transfer });
  }
  terminate(): void {
    this.terminated++;
  }
  reply(data: TuneWorkerResponse | Record<string, unknown>): void {
    this.onmessage?.({ data } as MessageEvent<unknown>);
  }
}

const SR = 44100;

function voz(seconds = 1, hz = 225): Float32Array {
  const n = Math.round(seconds * SR);
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const p = (2 * Math.PI * hz * i) / SR;
    const env = Math.min(1, i / (0.02 * SR), (n - i) / (0.02 * SR));
    x[i] = env * (0.5 * Math.sin(p) + 0.3 * Math.sin(2 * p) + 0.15 * Math.sin(3 * p));
  }
  return x;
}

// La primera carga de la app, en frío, cuesta segundos: fuera del cronómetro de la primera prueba.
beforeAll(async () => {
  await import('../src/state/app');
  vi.resetModules();
});

describe('protocolo', () => {
  it('progreso por fases: monótono, pesado y con texto en español', () => {
    expect(tuneProgressFraction('voz', 0)).toBe(0);
    expect(tuneProgressFraction('sintesis', 1)).toBe(1);
    const orden = [['voz', 1], ['armonia', 1], ['notas', 1], ['sintesis', 0.5]] as const;
    let prev = -1;
    for (const [fase, f] of orden) {
      const v = tuneProgressFraction(fase, f);
      expect(v).toBeGreaterThan(prev);
      prev = v;
    }
    expect(tuneProgressLabel('voz', 0.4)).toBe('Analizando la voz… 14\u00a0%');
    expect(tuneProgressLabel('sintesis', 1)).toBe('Afinando… 100\u00a0%');
    expect(tuneProgressFraction('voz', Number.NaN)).toBe(0);
  });

  it('las guardas de tipo rechazan lo que no es un mensaje del worker', () => {
    expect(isTuneWorkerResponse({ kind: 'progress', phase: 'voz', fraction: 0.2 })).toBe(true);
    expect(isTuneWorkerResponse({ kind: 'progress', phase: 'magia', fraction: 0.2 })).toBe(false);
    expect(isTuneWorkerResponse({ kind: 'rendered', left: new Float32Array(1), right: new Float32Array(1), synth: 'psola' })).toBe(true);
    expect(isTuneWorkerResponse({ kind: 'rendered', left: [0], right: [0] })).toBe(false);
    expect(isTuneWorkerResponse({ kind: 'failed', error: 'x' })).toBe(true);
    expect(isTuneWorkerResponse({ kind: 'tuned', result: {} })).toBe(false);
    expect(isTuneWorkerResponse(null)).toBe(false);
    expect(isTuneWorkerResponse('done')).toBe(false);
  });
});

describe('runTuneWorker', () => {
  const pedido = (): TuneWorkerRequest => {
    const x = voz(0.1);
    return { kind: 'render', tune: {} as never, left: x, right: x, sampleRate: SR };
  };

  it('reenvía el progreso, resuelve con el resultado y termina el worker', async () => {
    const w = new FakeWorker();
    const progreso: string[] = [];
    const req = pedido();
    const p = runTuneWorker(req, { createWorker: () => w, onProgress: (f, x) => progreso.push(`${f}:${x}`) });
    // Viaja una COPIA: el editor sigue pintando sus buffers.
    expect(w.posted[0]!.msg.left).not.toBe(req.left);
    expect(w.posted[0]!.msg.left).toEqual(req.left);
    expect(w.posted[0]!.transfer).toContain(w.posted[0]!.msg.left.buffer);
    w.reply({ kind: 'progress', phase: 'voz', fraction: 0.5 });
    w.reply({ kind: 'rendered', left: new Float32Array(3), right: new Float32Array(3), synth: 'psola' });
    await expect(p).resolves.toMatchObject({ kind: 'rendered', synth: 'psola' });
    expect(progreso).toEqual(['voz:0.5']);
    expect(w.terminated).toBe(1);
  });

  it('cancelar termina el worker y rechaza con TuneCancelledError; lo que llegue después se ignora', async () => {
    const w = new FakeWorker();
    const ctrl = new AbortController();
    const onProgress = vi.fn();
    const p = runTuneWorker(pedido(), { createWorker: () => w, signal: ctrl.signal, onProgress });
    ctrl.abort();
    await expect(p).rejects.toBeInstanceOf(TuneCancelledError);
    expect(w.terminated).toBe(1);
    w.reply({ kind: 'progress', phase: 'sintesis', fraction: 1 });
    expect(onProgress).not.toHaveBeenCalled();
  });

  it('un fallo del worker o un mensaje raro rechazan con su motivo', async () => {
    const a = new FakeWorker();
    const pa = runTuneWorker(pedido(), { createWorker: () => a });
    a.reply({ kind: 'failed', error: 'sin voz' });
    await expect(pa).rejects.toThrow('sin voz');
    const b = new FakeWorker();
    const pb = runTuneWorker(pedido(), { createWorker: () => b });
    b.reply({ kind: 'lo-que-sea' });
    await expect(pb).rejects.toThrow(/no se entiende/);
    expect(b.terminated).toBe(1);
  });
});

describe('tune-worker.ts (con el motor de verdad)', () => {
  async function arrancar() {
    const posted: TuneWorkerResponse[] = [];
    const scope = {
      onmessage: null as ((e: MessageEvent<TuneWorkerRequest>) => void) | null,
      postMessage: (m: TuneWorkerResponse) => posted.push(m),
      close: vi.fn(),
    };
    vi.stubGlobal('self', scope);
    vi.resetModules();
    await import('../src/state/tune-worker');
    return { scope, posted };
  }

  it('afina contra el proyecto, informa por fases y cierra', async () => {
    const core = await import('@orbit/core');
    const { scope, posted } = await arrancar();
    const p = core.createEmptyProject();
    core.applyCommand(p, { type: 'registerSample', sample: { id: 's', name: 'v', path: 'v', hash: 'h', duration: 1 } });
    core.applyCommand(p, { type: 'setProjectKey', key: { root: 9, scale: 'Menor natural', source: 'manual' } });
    const track = Object.keys(p.playlistTracks)[0]!;
    core.applyCommand(p, {
      type: 'addClips',
      clips: [{ id: 'c', kind: 'audio', playlistTrackId: track, start: 0, length: 4, muted: false, sampleId: 's' }],
    });
    const x = voz(1, 225); // La3 + ~35 cents
    scope.onmessage!({ data: { kind: 'tune', project: p, clipId: 'c', left: x, right: x, sampleRate: SR, options: { style: 'duro' } } } as MessageEvent<TuneWorkerRequest>);
    const fases = posted.filter((m) => m.kind === 'progress' && m.fraction === 0).map((m) => (m as { phase: string }).phase);
    expect(fases).toEqual(['voz', 'armonia', 'notas', 'sintesis']);
    const fin = posted[posted.length - 1]!;
    expect(fin.kind).toBe('tuned');
    if (fin.kind !== 'tuned') return;
    expect(fin.result.keyLabel).toBe('La menor natural');
    expect(fin.result.targets).toEqual([57]);
    expect(fin.result.tune.clipId).toBe('c');
    expect('track' in fin.result).toBe(false);
    expect(fin.result.left).toHaveLength(x.length);
    expect(scope.close).toHaveBeenCalledOnce();
  });

  it('un clip que no existe vuelve como fallo con nombre, no como excepción', async () => {
    const core = await import('@orbit/core');
    const { scope, posted } = await arrancar();
    const x = voz(0.2);
    scope.onmessage!({ data: { kind: 'tune', project: core.createEmptyProject(), clipId: 'nada', left: x, right: x, sampleRate: SR, options: {} } } as MessageEvent<TuneWorkerRequest>);
    expect(posted.at(-1)).toEqual({ kind: 'failed', error: 'El clip ya no existe.' });
  });
});

describe('audio-edit-actions: afinar en el worker y aplicar en un paso', () => {
  async function rig() {
    vi.resetModules();
    const save = vi.fn(async (name: string) => `actual-${name}`);
    vi.stubGlobal('window', { orbit: { recording: { save }, settings: { get: async () => ({}), set: async () => ({}) } } });
    vi.stubGlobal('navigator', {});
    const core = await import('@orbit/core');
    const app = await import('../src/state/app');
    const sounds = await import('../src/browser/sound-actions');
    vi.spyOn(sounds, 'sha1Hex').mockImplementation(async () => 'content-hash');
    vi.spyOn(app.engine, 'loadSample').mockImplementation(async () => ({ duration: 1 }));
    const edits = await import('../src/editors/audio/audio-edit-actions');
    app.store.replaceProject(core.createEmptyProject('A'));
    const sample = { id: 'source', name: 'Voz', path: 'recording:voz.wav', hash: 'h', duration: 1 };
    app.store.dispatch({ type: 'registerSample', sample });
    app.store.dispatch({ type: 'addClips', clips: [{
      id: 'clip', kind: 'audio', playlistTrackId: Object.keys(app.store.project.playlistTracks)[0]!,
      start: 0, length: 4, muted: false, sampleId: 'source',
    }] });
    const x = voz(0.05);
    const channels = { left: x, right: x, rate: SR, duration: x.length / SR };
    const worker = new FakeWorker();
    const busy = vi.fn();
    const actions = edits.createAudioEditActions(busy);
    const clip = app.store.project.clips['clip']!;
    const process = edits.tuneToSongProcess({
      project: app.store.project, clip, channels, options: { style: 'duro' }, createWorker: () => worker,
    });
    const run = () => actions.run({
      clip, sample: app.store.project.samples['source']!, channels, fileKind: 'Afinado',
      sampleName: 'Voz · afinada', label: 'Afinar al tema', process,
    });
    const tuned = {
      kind: 'tuned' as const,
      result: {
        left: new Float32Array(x.length), right: new Float32Array(x.length), synth: 'psola' as const,
        notes: [], targets: [57], key: null, keyLabel: 'Cromático', harmony: null,
        stats: { meanErrorBeforeCents: 35, meanErrorAfterCents: 0, maxShiftSemitones: 0.35 },
        tune: {
          clipId: 'clip', sourceSampleId: 'source', style: 'duro' as const, retuneMs: 0, humanize: 0,
          keepVariation: 0, strength: 1, notes: [{ id: 'n0', start: 0, end: 0.04, detectedCents: 5735, targetKey: 57 }],
        },
      },
    };
    return { core, app, worker, run, tuned, busy, actions };
  }

  it('el sample afinado y la afinación entran en UN paso de undo', async () => {
    const r = await rig();
    const antes = r.core.serializeProject(r.app.store.project);
    const pending = r.run();
    await vi.waitFor(() => expect(r.worker.posted).toHaveLength(1));
    r.worker.reply(r.tuned);
    await pending;
    const p = r.app.store.project;
    const nuevo = p.clips['clip']!.sampleId!;
    expect(nuevo).not.toBe('source');
    expect(p.vocalTunes?.['clip']).toMatchObject({ sourceSampleId: 'source', resultSampleId: nuevo });
    r.app.store.undo();
    expect(r.core.serializeProject(r.app.store.project)).toBe(antes);
  });

  it('si el proyecto cambia mientras el worker trabaja, no se aplica nada', async () => {
    const r = await rig();
    const pending = r.run();
    await vi.waitFor(() => expect(r.worker.posted).toHaveLength(1));
    r.app.store.dispatch({ type: 'setTempo', tempo: 100 });
    const antes = r.core.serializeProject(r.app.store.project);
    r.worker.reply(r.tuned);
    await pending;
    expect(r.core.serializeProject(r.app.store.project)).toBe(antes);
    expect(r.app.store.project.vocalTunes).toBeUndefined();
  });

  it('cancelar (cerrar el editor) termina el worker y no deja aviso de fallo', async () => {
    const r = await rig();
    const pending = r.run();
    await vi.waitFor(() => expect(r.worker.posted).toHaveLength(1));
    r.actions.cancel();
    await pending;
    expect(r.worker.terminated).toBe(1);
    expect(r.busy).toHaveBeenLastCalledWith(false);
    expect(r.app.store.project.vocalTunes).toBeUndefined();
  });
});

describe('el worker es el camino de «Afinar al tema»', () => {
  it('audio-edit-actions lanza el worker de afinación y no el DSP en el hilo de UI', () => {
    const src = readFileSync(new URL('../src/editors/audio/audio-edit-actions.ts', import.meta.url), 'utf8');
    expect(src).toContain('runTuneWorker(');
    expect(src).not.toMatch(/\btuneToSong\(/);
    expect(src).not.toMatch(/\bcorrectPitch\(/);
  });
});
