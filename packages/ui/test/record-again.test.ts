/**
 * «Otra vez» (PRO-08) con el grabador real y un micro simulado: diez pulsaciones son
 * diez tomas en el mismo compás, y solo suena la última.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

async function rig() {
  vi.resetModules();
  vi.useFakeTimers();
  let files = 0;
  vi.stubGlobal('window', { orbit: {
    recording: { save: async (name: string) => { files++; return name; } },
    settings: { get: async () => ({}), set: async () => ({}) },
  } });
  vi.stubGlobal('navigator', {});
  const core = await import('@orbit/core');
  const app = await import('../src/state/app');
  const { useUiStore } = await import('../src/state/ui');
  vi.spyOn(app.engine, 'init').mockResolvedValue(undefined);
  vi.spyOn(app.engine, 'sampleRate', 'get').mockReturnValue(48_000);
  vi.spyOn(app.engine, 'connectInput').mockReturnValue({ disconnect: vi.fn() } as unknown as MediaStreamAudioSourceNode);
  vi.spyOn(app.engine, 'loadSample').mockResolvedValue({ duration: 1 } as never);
  vi.spyOn(app.engine, 'stop').mockImplementation(() => useUiStore.setState({ playing: false }));
  // El transporte: rueda desde donde se le pone y avanza con el reloj simulado.
  let since = 0;
  const seek = vi.spyOn(app.engine, 'seek').mockImplementation(() => undefined);
  vi.spyOn(app.engine, 'play').mockImplementation((() => {
    since = Date.now();
    useUiStore.setState({ playing: true });
  }) as never);
  vi.spyOn(app, 'currentBeat').mockImplementation(() =>
    useUiStore.getState().positionBeats + ((Date.now() - since) / 60_000) * app.store.project.tempo);
  const sounds = await import('../src/browser/sound-actions');
  let hashes = 0;
  vi.spyOn(sounds, 'sha1Hex').mockImplementation(async () => `hash-${++hashes}`);
  const monitor = await import('../src/state/input-monitor');
  const stopped = vi.fn();
  let opened = 0;
  monitor.setInputStreamFactory(async () => {
    opened++;
    const track = { stop: stopped, onended: null, getSettings: () => ({ deviceId: 'mic', channelCount: 2 }) };
    return { getAudioTracks: () => [track], getTracks: () => [track] } as unknown as MediaStream;
  });
  const recorder = await import('../src/state/recorder');
  recorder.useRecorderStore.setState({ countInBars: 0 });
  const project = core.createEmptyProject('Prueba');
  project.tempo = 120;
  app.store.replaceProject(project);
  useUiStore.setState({ playMode: 'song', playing: false, positionBeats: 16 });
  const phase = () => recorder.useRecorderStore.getState().phase;
  const sing = (seconds: number) =>
    recorder.pushInputChunk(new Float32Array(48_000 * seconds).fill(0.2), new Float32Array(48_000 * seconds).fill(0.2));
  const settle = () => vi.advanceTimersByTimeAsync(400);
  const takes = () => Object.values(app.store.project.clips)
    .filter((clip) => clip.kind === 'audio')
    .sort((a, b) => (a.lane ?? 0) - (b.lane ?? 0));
  return { ...app, seek, recorder, useUiStore, phase, sing, settle, takes, stopped, opened: () => opened, files: () => files };
}

// La primera carga de la app, en frío, cuesta segundos: fuera del cronómetro de la primera prueba.
beforeAll(async () => {
  await import('../src/state/app');
  vi.resetModules();
});

describe('«Otra vez»', () => {
  afterEach(() => {
    vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals();
  });

  it('diez veces: diez tomas más la primera en el mismo compás, y solo suena la última', async () => {
    const r = await rig();
    await r.recorder.toggleRecording();
    expect(r.phase()).toBe('recording');
    for (let i = 0; i < 10; i++) {
      // Un arranque en falso de medio segundo, y la siguiente entera: ninguna corta a otra.
      r.sing(i % 2 === 0 ? 1 : 3);
      const again = r.recorder.recordAgain();
      await r.settle();
      await again;
      expect(r.phase()).toBe('recording');
      expect(r.takes()).toHaveLength(i + 1);
    }
    r.sing(4);
    void r.recorder.toggleRecording();
    await r.settle();
    const takes = r.takes();
    expect(takes).toHaveLength(11);
    expect(new Set(takes.map((clip) => clip.start))).toEqual(new Set([16]));
    expect(new Set(takes.map((clip) => clip.lane ?? 0)).size).toBe(11);
    expect(new Set(takes.map((clip) => clip.playlistTrackId)).size).toBe(1);
    expect(takes.map((clip) => clip.muted)).toEqual([...Array(10).fill(true), false]);
    // La última duró cuatro segundos: nadie la paró donde acabó la anterior.
    expect(takes[10]!.length).toBeCloseTo(8, 1);
    expect(r.files()).toBe(11);
    // El micro se abre una vez y se cierra al final.
    expect(r.opened()).toBe(1);
    expect(r.stopped).toHaveBeenCalledOnce();
  });

  it('con pre-roll vuelve un compás antes y cuenta otra vez', async () => {
    const r = await rig();
    r.recorder.useRecorderStore.setState({ countInBars: 1 });
    const first = r.recorder.toggleRecording();
    await vi.advanceTimersByTimeAsync(2200);
    await first;
    expect(r.phase()).toBe('recording');
    r.sing(3);
    void r.recorder.recordAgain();
    await r.settle();
    expect(r.phase()).toBe('countin');
    expect(r.seek).toHaveBeenLastCalledWith(12);
    await vi.advanceTimersByTimeAsync(2200);
    expect(r.phase()).toBe('recording');
    // En la cuenta, la reinicia: ni toma ni compás nuevo.
    r.sing(3);
    void r.recorder.recordAgain();
    await vi.advanceTimersByTimeAsync(900);
    expect(r.phase()).toBe('countin');
    const before = r.takes().length;
    void r.recorder.recordAgain();
    await r.settle();
    expect(r.phase()).toBe('countin');
    expect(r.seek).toHaveBeenLastCalledWith(12);
    expect(r.takes()).toHaveLength(before);
    expect(r.opened()).toBe(1);
  });

  it('parar mientras se guarda la anterior deja la nueva sin empezar y suelta el micro', async () => {
    const r = await rig();
    await r.recorder.toggleRecording();
    r.sing(1);
    const again = r.recorder.recordAgain();
    expect(r.phase()).toBe('saving');
    void r.recorder.toggleRecording();
    await r.settle();
    await again;
    expect(r.phase()).toBe('idle');
    expect(r.takes()).toHaveLength(1);
    expect(r.stopped).toHaveBeenCalledOnce();
  });

  it('en reposo repite la última línea aunque el cursor esté en otra parte; en otro proyecto no', async () => {
    const r = await rig();
    expect(r.recorder.canRecordAgain()).toBe(false);
    await r.recorder.toggleRecording();
    r.sing(1);
    void r.recorder.toggleRecording();
    await r.settle();
    r.useUiStore.setState({ positionBeats: 40, playing: false });
    expect(r.recorder.canRecordAgain()).toBe(true);
    await r.recorder.recordAgain();
    r.sing(1);
    void r.recorder.toggleRecording();
    await r.settle();
    expect(r.takes().map((clip) => clip.start)).toEqual([16, 16]);
    const core = await import('@orbit/core');
    r.store.replaceProject(core.createEmptyProject('Otro'));
    expect(r.recorder.canRecordAgain()).toBe(false);
  });
});
