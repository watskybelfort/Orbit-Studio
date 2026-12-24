import { stripTypeScriptTypes } from 'node:module';
import { runInNewContext } from 'node:vm';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { readSource } from './read-source';

async function rig() {
  vi.resetModules(); vi.useFakeTimers();
  vi.stubGlobal('window', {orbit: {settings: {get: async () => ({}), set: async () => ({})}}});
  vi.stubGlobal('navigator', {});
  const core = await import('@orbit/core');
  const app = await import('../src/state/app');
  const {useUiStore} = await import('../src/state/ui');
  const {useRecorderStore} = await import('../src/state/recorder');
  vi.spyOn(app.engine, 'init').mockResolvedValue(undefined);
  const messages: string[] = [];
  const metronome: boolean[] = [];
  vi.spyOn(app.engine, 'send').mockImplementation(message => {
    messages.push(message.type);
    if (message.type === 'setMetronome') metronome.push(message.enabled);
  });
  /** Dónde estaba el transporte cuando arrancó la captura (null = no arrancó). */
  const captured: { beat: number | null; plays: number } = {beat: null, plays: -1};
  const take = {captureStart: -1};
  const epoch = app.store.historyEpoch;
  const text = readSource('state/recorder.ts');
  const from = text.indexOf('async function runCountIn(');
  const to = text.indexOf('\nfunction startRecording(', from);
  expect(from).toBeGreaterThan(0); expect(to).toBeGreaterThan(from);
  const context = {
    ...app, useUiStore, useRecorderStore, beatsInBar: core.beatsInBar,
    meterBeatUnit: core.meterBeatUnit, tr: core.tr, cancelCountIn: false,
    ownsRecorder: () => app.store.historyEpoch === epoch,
    setTimeout, performance, waitCountIn: () => {throw Error('No es el camino sin preroll');},
    startCapture: () => {
      captured.beat = useUiStore.getState().positionBeats;
      captured.plays = vi.isMockFunction(app.engine.play) ? vi.mocked(app.engine.play).mock.calls.length : -1;
    },
    runActual: null as unknown as (bars: number, from: number, target: number, take: object, click: boolean) => Promise<number | null>,
  };
  runInNewContext(stripTypeScriptTypes(text.slice(from, to) + '\nglobalThis.runActual = runCountIn;'), context);
  useUiStore.setState({playing: false, positionBeats: 8, metronome: false});
  const frame = (beat: number, playing = true) => app.engine.onMeters?.({
    positionBeats: beat, playing, peaks: new Float32Array(20), rms: new Float32Array(20),
    masterRms: [0, 0], notes: new Uint16Array(0), inputPeak: 0, cpu: 0,
  });
  return {
    ...app, useUiStore, useRecorderStore, messages, metronome, captured, take, frame,
    run: (click = true) => context.runActual(1, 4, 8, take, click),
  };
}

afterEach(() => {vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals();});

// La primera carga de la app, en frío, cuesta segundos: fuera del cronómetro de la primera prueba.
beforeAll(async () => {
  await import('../src/state/app');
  vi.resetModules();
});

describe('057: preroll espera el primer acuse de reproducción', () => {
  it.each([0, 46])('primer medidor a %sms inicia la grabación al llegar al objetivo', async delay => {
    const r = await rig();
    vi.spyOn(r.engine, 'play').mockImplementation(() => {
      if (delay === 0) r.frame(4);
      else setTimeout(() => r.frame(4), delay);
      setTimeout(() => r.frame(8), 120);
    });
    const pending = r.run();
    await vi.advanceTimersByTimeAsync(30);
    expect(r.useRecorderStore.getState().phase).toBe('countin');
    expect(r.messages).not.toContain('stop');
    await vi.advanceTimersByTimeAsync(120);
    expect(await pending).toBeGreaterThanOrEqual(8);
    expect(r.messages).not.toContain('stop');
    expect(r.useUiStore.getState().metronome).toBe(false);
  });
  it.each(['stop', 'pause'] as const)('%s antes del primer medidor cancela sin esperar el plazo', async action => {
    const r = await rig();
    const pending = r.run();
    await vi.advanceTimersByTimeAsync(20);
    if (action === 'stop') r.stopPlayback(); else r.pausePlayback();
    await vi.advanceTimersByTimeAsync(10);
    expect(await pending).toBeNull();
    expect(r.useRecorderStore.getState()).toMatchObject({phase: 'idle', error: null, countdown: 0});
  });
  it('motor sin acuse cancela con un error visible y sin cuenta infinita', async () => {
    const r = await rig();
    const pending = r.run();
    await vi.advanceTimersByTimeAsync(1510);
    expect(await pending).toBeNull();
    expect(r.useRecorderStore.getState()).toMatchObject({phase: 'idle', countdown: 0});
    expect(r.useRecorderStore.getState().error).toContain('no confirmó');
    expect(r.messages).toContain('stop');
  });
  it('Stop durante init retira la orden antes de enviarla al kernel', async () => {
    const r = await rig();
    let release!: () => void;
    vi.mocked(r.engine.init).mockImplementationOnce(() => new Promise<void>(resolve => {release = resolve;}));
    const pending = r.play();
    r.stopPlayback(); release(); await pending;
    expect(r.messages).not.toContain('play');
  });
  it('la cuenta cancelada no para un Play nuevo que ya pertenece a otro gesto', async () => {
    const r = await rig();
    const pending = r.run();
    await vi.advanceTimersByTimeAsync(20);
    await r.play();
    await vi.advanceTimersByTimeAsync(10);
    expect(await pending).toBeNull();
    expect(r.messages.filter(type => type === 'play')).toHaveLength(2);
    expect(r.messages).not.toContain('stop');
  });
});

describe('la captura empieza en el pre-roll (la anacrusa no se pierde)', () => {
  it('startCapture va pegado a la orden de play, ANTES de llegar al target', async () => {
    const r = await rig();
    vi.spyOn(r.engine, 'play').mockImplementation(() => {
      r.frame(4);
      setTimeout(() => r.frame(8), 120);
    });
    const pending = r.run();
    await vi.advanceTimersByTimeAsync(30);
    // Aún en la cuenta, y la captura ya corre desde el beat del pre-roll.
    expect(r.useRecorderStore.getState().phase).toBe('countin');
    expect(r.captured.beat).toBe(4);
    expect(r.take.captureStart).toBe(4);
    // La orden de play ya salió y nada de tiempo pasó entre las dos: la
    // captura se abrió en la misma tarea, antes del primer temporizador.
    expect(r.captured.plays).toBe(1);
    await vi.advanceTimersByTimeAsync(120);
    expect(await pending).toBeGreaterThanOrEqual(8);
  });

  it('una cuenta cancelada antes del play no abre la captura', async () => {
    const r = await rig();
    const pending = r.run();
    r.stopPlayback();
    await vi.advanceTimersByTimeAsync(20);
    expect(await pending).toBeNull();
    expect(r.captured.beat).toBeNull();
  });
});

describe('clic en la cuenta', () => {
  it.each([true, false])('click=%s: el metrónomo solo se fuerza si se pide, y se restaura', async (click) => {
    const r = await rig();
    vi.spyOn(r.engine, 'play').mockImplementation(() => {
      r.frame(4);
      setTimeout(() => r.frame(8), 60);
    });
    const pending = r.run(click);
    await vi.advanceTimersByTimeAsync(10);
    expect(r.useUiStore.getState().metronome).toBe(click);
    await vi.advanceTimersByTimeAsync(80);
    expect(await pending).toBeGreaterThanOrEqual(8);
    expect(r.metronome).toEqual(click ? [true, false] : []);
    expect(r.useUiStore.getState().metronome).toBe(false);
  });
});
