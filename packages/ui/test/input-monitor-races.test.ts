/**
 * Las carreras del encendido de «Escucharme» y los casos en los que el botón
 * decía una cosa y sonaba otra. Cada `it` nació reproducido en rojo sobre la
 * v3.23 (micro de mentira, sin AudioContext real).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

// Mismo motivo que en `input-monitor-hot-unplug.test.ts`: reimportar el grafo
// de state/app en cada test paga la transformación en frío.
vi.setConfig({ testTimeout: 60_000 });

interface FakeTrack {
  stop: ReturnType<typeof vi.fn>;
  onended: (() => void) | null;
  readyState: 'live' | 'ended';
  getSettings: () => { deviceId: string; channelCount: number };
}

function track(deviceId: string): FakeTrack {
  const t: FakeTrack = {
    stop: vi.fn(() => { t.readyState = 'ended'; }),
    onended: null,
    readyState: 'live',
    getSettings: () => ({ deviceId: deviceId || 'mic-sistema', channelCount: 1 }),
  };
  return t;
}
const streamOf = (t: FakeTrack): MediaStream => ({ getAudioTracks: () => [t], getTracks: () => [t] }) as unknown as MediaStream;

/** Una apertura de micro que se resuelve a mano: así se decide QUÉ pasa mientras viaja. */
interface Opening {
  deviceId: string;
  track: FakeTrack;
  ok: () => void;
  fail: (err: unknown) => void;
}

async function rig() {
  vi.resetModules();
  vi.stubGlobal('window', { addEventListener: () => undefined, removeEventListener: () => undefined });
  vi.stubGlobal('navigator', { mediaDevices: { enumerateDevices: vi.fn().mockResolvedValue([]), ondevicechange: null } });
  const core = await import('@orbit/core');
  const { engine, store } = await import('../src/state/app');
  vi.spyOn(engine, 'init').mockResolvedValue(undefined);
  vi.spyOn(engine, 'connectInput').mockReturnValue({ disconnect: vi.fn() } as unknown as MediaStreamAudioSourceNode);
  const setRoutes = vi.spyOn(engine, 'setInputRoutes').mockImplementation(() => undefined);
  const setLive = vi.spyOn(engine, 'setLiveInput').mockImplementation(() => undefined);
  const mod = await import('../src/state/input-monitor');
  const recorder = await import('../src/state/recorder');
  const openings: Opening[] = [];
  mod.setInputStreamFactory(
    (deviceId) =>
      new Promise((resolve, reject) => {
        const t = track(deviceId);
        openings.push({ deviceId, track: t, ok: () => resolve(streamOf(t)), fail: reject });
      }),
  );
  /** Espera a que haya `n` aperturas pedidas (y a que se asienten las promesas). */
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 20; i++) await Promise.resolve();
    await new Promise((r) => setTimeout(r, 0));
  };
  /** Lo que el kernel saca de verdad: interruptor general Y monitor de alguna ruta. */
  const audible = (): boolean => {
    const live = setLive.mock.calls.at(-1);
    const routes = setRoutes.mock.calls.at(-1)?.[0] ?? [];
    return live?.[1] === true && routes.some((r) => r.monitor);
  };
  const state = () => mod.useInputMonitorStore.getState();
  return { core, engine, store, mod, recorder, openings, settle, audible, state, setRoutes };
}

describe('«Escucharme»: carreras del encendido', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('doble clic mientras el permiso viaja: un solo micro y queda encendido', async () => {
    const { mod, openings, settle, audible, state } = await rig();
    const a = mod.listenThroughTrack(1);
    const b = mod.listenThroughTrack(1);
    await settle();
    expect(openings).toHaveLength(1);
    openings[0]!.ok();
    await Promise.all([a, b]);
    expect(state().monitor).toBe(true);
    expect(audible()).toBe(true);
  });

  it('apagarlo mientras se abre el micro: no se enciende solo al llegar el permiso', async () => {
    const { mod, openings, settle, state } = await rig();
    const on = mod.listenThroughTrack(1);
    await settle();
    mod.stopListening();
    openings[0]!.ok();
    await on;
    expect(state().monitor).toBe(false);
  });

  it('cambiar de micro mientras se abre: queda abierto el ELEGIDO, y sonando', async () => {
    const { mod, openings, settle, state } = await rig();
    const on = mod.listenThroughTrack(1);
    await settle();
    const change = mod.setInputDevice('mic-b');
    await settle();
    openings.forEach((o) => o.ok());
    await settle();
    openings.forEach((o) => o.ok());
    await Promise.all([on, change]);
    expect(state().deviceId).toBe('mic-b');
    const live = openings.filter((o) => o.track.readyState === 'live');
    expect(live.map((o) => o.deviceId)).toEqual(['mic-b']);
    expect(state().monitor).toBe(true);
  });

  it('dos cambios de micro seguidos: gana el último y no se pierde el monitor', async () => {
    const { mod, openings, settle, state } = await rig();
    const on = mod.listenThroughTrack(1);
    await settle();
    openings[0]!.ok();
    await on;
    const b = mod.setInputDevice('mic-b');
    await settle();
    const c = mod.setInputDevice('mic-c');
    await settle();
    openings.forEach((o) => o.ok());
    await settle();
    openings.forEach((o) => o.ok());
    await Promise.all([b, c]);
    const live = openings.filter((o) => o.track.readyState === 'live');
    expect(live.map((o) => o.deviceId)).toEqual(['mic-c']);
    expect(state().monitor).toBe(true);
  });

  it('un error sin mensaje (el micro elegido ya no está) se explica, no se queda mudo', async () => {
    const { mod, openings, settle, state } = await rig();
    const on = mod.listenThroughTrack(1);
    await settle();
    // Así llega de verdad: OverconstrainedError trae `message` vacío.
    openings[0]!.fail(Object.assign(new Error(''), { name: 'OverconstrainedError' }));
    await on;
    expect(state().monitor).toBe(false);
    expect(state().error).toBeTruthy();
  });

  it('un micro que muere justo al abrirse no queda «abierto y en silencio»', async () => {
    const { mod, openings, settle, state } = await rig();
    const on = mod.listenThroughTrack(1);
    await settle();
    openings[0]!.track.readyState = 'ended';
    openings[0]!.ok();
    await on;
    expect(state().listening).toBe(false);
    expect(state().error).toBeTruthy();
  });

  it('el interruptor de Ajustes con la entrada declarada sin monitor: si dice «Sonando», suena', async () => {
    const { core, store, mod, openings, settle, audible, state } = await rig();
    const route = core.createInputRoute(0, undefined, 'Voz');
    store.dispatch({ type: 'addInputRoute', route });
    const on = mod.toggleInputMonitor();
    await settle();
    openings[0]!.ok();
    await on;
    expect(state().monitor).toBe(true);
    expect(audible()).toBe(true);
  });

  it('con una entrada declarada, la ganancia del panel mueve la que oye el kernel', async () => {
    const { core, store, mod, openings, settle, setRoutes } = await rig();
    const route = core.createInputRoute(0, undefined, 'Voz');
    store.dispatch({ type: 'addInputRoute', route });
    const on = mod.listenThroughTrack(1);
    await settle();
    openings[0]!.ok();
    await on;
    mod.setInputGain(1.5);
    expect(setRoutes.mock.calls.at(-1)![0][0]!.gain).toBe(1.5);
  });

  it('si abres otro proyecto mientras se abre el micro, no se usa la pista del anterior', async () => {
    const { core, store, mod, openings, settle, state } = await rig();
    const on = mod.listenThroughTrack(9);
    await settle();
    const other = core.createEmptyProject('Otro');
    store.replaceProject(other);
    openings[0]!.ok();
    await on;
    expect(state().trackIndex).toBe(1);
  });

  it('encender el monitor a mitad de una toma: el grabador ya no es dueño del micro', async () => {
    const { mod, openings, settle, recorder } = await rig();
    // Lo que hace `startRecording`: abre el micro y apunta su generación.
    const opening = mod.startInputMonitor();
    const generation = mod.inputMonitorGeneration();
    await settle();
    openings[0]!.ok();
    await opening;
    recorder.useRecorderStore.setState({ phase: 'recording' });
    await mod.toggleInputMonitor();
    // `releaseInput` solo cierra si la generación sigue siendo la suya.
    expect(mod.inputMonitorGeneration()).not.toBe(generation);
  });
});
