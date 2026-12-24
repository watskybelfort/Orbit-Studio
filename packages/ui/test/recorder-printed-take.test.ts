/**
 * Grabar con efectos de entrada, de punta a punta en la UI (docs/AUTOTUNE.md
 * §3.3): el kernel manda en cada paquete la cruda y la impresa, y el grabador
 * tiene que guardar LAS DOS, hacer sonar la impresa y apuntar la toma en el
 * pool —todo en un paso de undo—.
 *
 * Con una fuente de mentira (no hay interfaz de audio en este entorno): esto
 * prueba el CAMINO DE DATOS, el mismo rig que `input-routes-record.test.ts`.
 */

import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

function fakeStream(channels: number): MediaStream {
  const track = {
    stop: () => undefined,
    getSettings: () => ({ channelCount: channels, deviceId: 'interfaz-de-mentira' }),
  };
  return { getAudioTracks: () => [track], getTracks: () => [track] } as unknown as MediaStream;
}

const block = (value: number, length = 128) => new Float32Array(length).fill(value);

async function rig(channels = 2) {
  vi.resetModules();
  const saved: string[] = [];
  vi.stubGlobal('window', {
    orbit: {
      recording: { save: (name: string) => (saved.push(name), Promise.resolve(name)) },
      settings: { get: () => Promise.resolve({}), set: () => Promise.resolve() },
    },
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  });
  vi.stubGlobal('navigator', {});
  const core = await import('@orbit/core');
  const app = await import('../src/state/app');
  vi.spyOn(app.engine, 'init').mockResolvedValue(undefined);
  const loadSample = vi.spyOn(app.engine, 'loadSample').mockResolvedValue({ duration: 1 });
  vi.spyOn(app.engine, 'connectInput').mockReturnValue({ disconnect: () => undefined } as unknown as MediaStreamAudioSourceNode);
  vi.spyOn(app.engine, 'setInputCapture');
  const monitor = await import('../src/state/input-monitor');
  monitor.setInputStreamFactory(() => Promise.resolve(fakeStream(channels)));
  const recorder = await import('../src/state/recorder');
  recorder.useRecorderStore.setState({ countInBars: 0, trimSilence: false });
  return { core, app, recorder, saved, loadSample };
}

/** Un Autotune en la entrada del canal por el que entra el micro (el 1). */
function autotuneOnInput(core: typeof import('@orbit/core'), store: import('@orbit/core').ProjectStore) {
  store.dispatch({
    type: 'setInputEffect',
    trackIndex: 1,
    slotIndex: 0,
    slot: { id: 'at-in', kind: 'autotune', enabled: true, mix: 1, params: core.defaultEffectParams('autotune') },
  });
}

// La primera carga de la app, en frío, cuesta segundos: fuera del cronómetro de la primera prueba.
beforeAll(async () => {
  await import('../src/state/app');
  vi.resetModules();
});

describe('toma impresa', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('guarda la cruda y la impresa, suena la impresa y la toma queda apuntada, en un paso de undo', async () => {
    const { core, app, recorder, saved, loadSample } = await rig();
    autotuneOnInput(core, app.store);

    await recorder.toggleRecording();
    expect(recorder.useRecorderStore.getState().error).toBeNull();
    // Como en producción: el motor reparte `inputCaptures` ANTES que los
    // medidores, y la cruda de la ruta principal es el MISMO Float32Array en
    // los dos sitios.
    for (let i = 0; i < 4; i++) {
      const raw = block(0.5);
      app.engine.onInputCaptures?.([
        { routeIndex: 0, left: raw, right: raw, printedL: block(0.25), printedR: block(0.25), inputLatency: 64 },
      ]);
      recorder.pushInputChunk(raw, raw);
    }
    const before = app.store.version;
    await recorder.toggleRecording();
    expect(recorder.useRecorderStore.getState().error).toBeNull();

    const project = app.store.project;
    const clips = Object.values(project.clips);
    expect(clips).toHaveLength(1);
    const clip = clips[0]!;
    const take = project.printedTakes?.[clip.id];
    expect(take).toBeDefined();
    // Suena la impresa; la cruda queda registrada para volver a ella.
    expect(clip.sampleId).toBe(take!.printedSampleId);
    expect(project.samples[take!.rawSampleId]?.name).toMatch(/\(cruda\)$/);
    expect(project.samples[take!.printedSampleId]?.name).not.toMatch(/cruda/);
    // La cadena que sonó, copiada de la entrada al empezar.
    expect(take!.chain.map((s) => s.kind)).toEqual(['autotune']);
    // Dos WAV en disco y los dos subidos al motor.
    expect(saved).toHaveLength(2);
    expect(saved.filter((name) => / cruda /.test(name))).toHaveLength(1);
    expect(loadSample).toHaveBeenCalledTimes(2);
    // Las dos tomas miden lo mismo (la impresa, ya alineada).
    expect(project.samples[take!.rawSampleId]!.duration).toBe(project.samples[take!.printedSampleId]!.duration);
    // Un solo paso de undo, y se lo lleva todo.
    expect(app.store.version).toBe(before + 1);
    app.store.undo();
    expect(Object.values(app.store.project.clips)).toHaveLength(0);
    expect(app.store.project.printedTakes).toBeUndefined();
    expect(app.store.project.samples[take!.rawSampleId]).toBeUndefined();
  });

  it('sin efectos de entrada todo sigue como siempre: un WAV, sin pool', async () => {
    const { app, recorder, saved } = await rig();
    await recorder.toggleRecording();
    for (let i = 0; i < 3; i++) {
      const raw = block(0.5);
      app.engine.onInputCaptures?.([{ routeIndex: 0, left: raw, right: raw, inputLatency: 0 }]);
      recorder.pushInputChunk(raw, raw);
    }
    await recorder.toggleRecording();
    expect(Object.values(app.store.project.clips)).toHaveLength(1);
    expect(app.store.project.printedTakes).toBeUndefined();
    expect(saved).toHaveLength(1);
  });

  it('«Usar la voz cruda» cambia el clip a la cruda y devuelve la cadena a inserts', async () => {
    const { core, app, recorder } = await rig();
    autotuneOnInput(core, app.store);
    await recorder.toggleRecording();
    const raw = block(0.5);
    app.engine.onInputCaptures?.([{ routeIndex: 0, left: raw, right: raw, printedL: block(0.3), printedR: block(0.3), inputLatency: 0 }]);
    recorder.pushInputChunk(raw, raw);
    await recorder.toggleRecording();
    const clip = Object.values(app.store.project.clips)[0]!;
    const take = app.store.project.printedTakes![clip.id]!;
    app.store.dispatch({ type: 'usePrintedTake', clipId: clip.id, use: 'raw' });
    expect(app.store.project.clips[clip.id]!.sampleId).toBe(take.rawSampleId);
    expect(core.printedTakeState(take, app.store.project.clips[clip.id]!)).toBe('raw');
  });
});
