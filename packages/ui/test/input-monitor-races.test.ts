/**
 * Las carreras del encendido de «Escucharme» y los casos en los que el botón
 * decía una cosa y sonaba otra. Cada `it` nació reproducido en rojo sobre la
 * v3.23 (micro de mentira, sin AudioContext real).
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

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

// La primera carga de la app, en frío, cuesta segundos: fuera del cronómetro de la primera prueba.
beforeAll(async () => {
  await import('../src/state/app');
  vi.resetModules();
});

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

describe('«Escucharme» pone el Autotune solo (de punta a punta)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function tuned() {
    const r = await rig();
    const saved = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => void saved.set(k, v) });
    await import('../src/monitor/auto-tune');
    const model = await import('../src/monitor/auto-tune-model');
    const toasts = await import('../src/state/toasts');
    const voice = () => model.voiceAutotune(r.store.project, r.mod.monitorTrackIndex());
    const on = async (run: () => Promise<unknown> = () => r.mod.toggleInputMonitor()) => {
      const pending = run();
      await r.settle();
      r.openings.at(-1)?.ok();
      await pending;
      await r.settle();
    };
    const texts = () => toasts.useToasts.getState().toasts.map((t) => t.text);
    return { ...r, voice, on, texts, toasts };
  }

  it('doble clic: un Autotune y UN paso de deshacer', async () => {
    const { mod, store, on, voice } = await tuned();
    const before = store.history.length;
    await on(() => Promise.all([mod.toggleInputMonitor(), mod.toggleInputMonitor()]));
    expect(voice()).toMatchObject({ chain: 'input' });
    expect(store.history.length).toBe(before + 1);
    const slots = store.project.mixer.flatMap((t) => [...(t.inputSlots ?? []), ...t.slots]).filter((s) => s?.kind === 'autotune');
    expect(slots).toHaveLength(1);
  });

  it('con el permiso denegado no se crea nada', async () => {
    const { mod, store, openings, settle, state } = await tuned();
    const before = JSON.stringify(store.project);
    const pending = mod.toggleInputMonitor();
    await settle();
    openings[0]!.fail(Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' }));
    await pending;
    expect(JSON.stringify(store.project)).toBe(before);
    expect(store.history).toHaveLength(0);
    expect(state().error).toMatch(/Privacidad/);
  });

  it('una entrada «Voz» sin monitor: se enciende y se afina en el MISMO paso', async () => {
    const { core, store, on, voice, audible } = await tuned();
    store.dispatch({ type: 'addInputRoute', route: core.createInputRoute(0, undefined, 'Voz') });
    const before = store.history.length;
    await on();
    expect(audible()).toBe(true);
    expect(voice()?.slot.enabled).toBe(true);
    expect(store.history.length).toBe(before + 1);
  });

  it('si lo deshaces o lo quitas, volver a escucharte no lo repone; el botón sí', async () => {
    const { mod, store, on, voice, state } = await tuned();
    await on();
    store.undo();
    expect(voice()).toBeNull();
    mod.stopListening();
    await mod.toggleInputMonitor();
    expect(voice()).toBeNull();
    expect(state().tuneSkip).toBe('removed');
    mod.addVoiceAutotune();
    expect(voice()).not.toBeNull();
  });

  it('uno que pusiste TÚ y quitas mientras te escuchas tampoco vuelve solo', async () => {
    const { mod, core, store, on, voice } = await tuned();
    const slot = { id: 'mio', kind: 'autotune' as const, enabled: true, mix: 1, params: core.defaultEffectParams('autotune') };
    store.dispatch({ type: 'setEffect', trackIndex: 1, slotIndex: 0, slot });
    await on();
    expect(voice()?.slot.id).toBe('mio');
    store.dispatch({ type: 'setEffect', trackIndex: 1, slotIndex: 0, slot: null });
    mod.stopListening();
    await mod.toggleInputMonitor();
    expect(voice()).toBeNull();
  });

  it('con una toma en curso se oye, pero el proyecto no cambia', async () => {
    const { mod, store, on, state, recorder } = await tuned();
    await on(() => mod.startInputMonitor('meter'));
    recorder.useRecorderStore.setState({ phase: 'recording' });
    const before = JSON.stringify(store.project);
    await mod.toggleInputMonitor();
    expect(state()).toMatchObject({ monitor: true, tuneSkip: 'recording' });
    expect(JSON.stringify(store.project)).toBe(before);
  });

  it('grabar sin «Escucharme» también afina: el Autotune está puesto cuando el grabador copia la cadena', async () => {
    const { mod, store, on, voice, texts, state } = await tuned();
    const before = store.history.length;
    // Lo que hace `startRecording` con el micro cerrado.
    await on(() => mod.startInputMonitor());
    expect(voice()).toMatchObject({ chain: 'input' });
    expect(state().monitor).toBe(false);
    expect(store.history.length).toBe(before + 1);
    expect(texts().some((t) => /Orbit Tune puesto/.test(t))).toBe(true);
    // Otra toma no pone un segundo.
    mod.tuneForTake();
    expect(store.history.length).toBe(before + 1);
  });

  it('grabar respeta lo que se decidió: preferencia apagada, quitado a mano, medir o calibrar no ponen nada', async () => {
    const { mod, store, on, voice } = await tuned();
    const prefs = await import('../src/monitor/auto-tune-prefs');
    const { useLatencyCalibrationStore } = await import('../src/state/latency-calibration');
    await on(() => mod.startInputMonitor('meter'));
    expect(voice()).toBeNull();
    useLatencyCalibrationStore.setState({ status: 'measuring' });
    mod.tuneForTake();
    expect(voice()).toBeNull();
    useLatencyCalibrationStore.setState({ status: 'idle' });
    prefs.setAutoTuneEnabled(false);
    mod.tuneForTake();
    expect(voice()).toBeNull();
    prefs.setAutoTuneEnabled(true);
    mod.tuneForTake();
    expect(voice()).not.toBeNull();
    store.undo();
    mod.tuneForTake();
    expect(voice()).toBeNull();
  });

  it('encender «Escucharme» a mitad de la primera toma: al parar suena por la «Voz» nueva, afinado', async () => {
    const { mod, core, store, on, settle, voice, audible, state, recorder } = await tuned();
    await on(() => mod.startInputMonitor('meter'));
    recorder.useRecorderStore.setState({ phase: 'recording' });
    await mod.toggleInputMonitor();
    expect(audible()).toBe(true);
    // La toma se guarda y estrena la entrada con el monitor de cuando empezó.
    const route = { ...core.createInputRoute(0, undefined, 'Voz'), mixerTrack: 6, monitor: false };
    store.dispatch({ type: 'addInputRoute', route });
    recorder.useRecorderStore.setState({ phase: 'saving' });
    recorder.useRecorderStore.setState({ phase: 'idle' });
    await settle();
    expect(state()).toMatchObject({ monitor: true, tuneSkip: null });
    expect(audible()).toBe(true);
    expect(voice()).toMatchObject({ chain: 'input', trackIndex: 6 });
  });

  it('si lo apagas antes de parar, la toma acaba sin tocar nada', async () => {
    const { mod, store, on, settle, state, recorder } = await tuned();
    await on(() => mod.startInputMonitor('meter'));
    recorder.useRecorderStore.setState({ phase: 'recording' });
    await mod.toggleInputMonitor();
    mod.stopListening();
    const before = JSON.stringify(store.project);
    recorder.useRecorderStore.setState({ phase: 'idle' });
    await settle();
    expect(JSON.stringify(store.project)).toBe(before);
    expect(state()).toMatchObject({ monitor: false, tuneSkip: null });
  });

  it('un Ctrl+Z que pasa por encima del Autotune no cuenta como quitarlo', async () => {
    const { mod, store, on, voice } = await tuned();
    await on();
    store.dispatch({ type: 'setTempo', tempo: 97 });
    store.undo();
    store.undo();
    expect(voice()).toBeNull();
    mod.stopListening();
    await mod.toggleInputMonitor();
    expect(voice()).not.toBeNull();
  });

  it('abrir otro proyecto mientras te escuchas: la voz entra afinada en el nuevo, y no por la pista del anterior', async () => {
    const { mod, core, store, on, settle, voice, state } = await tuned();
    await on(() => mod.listenThroughTrack(9));
    store.replaceProject(core.createEmptyProject('Otro'));
    await settle();
    expect(state().trackIndex).toBe(1);
    expect(voice()).toMatchObject({ chain: 'input', trackIndex: 1 });
    expect(store.history).toHaveLength(1);
  });

  it('el tema cambia de tonalidad: si la seguía lo cuenta; si iba por libre ofrece igualar, y un clic basta', async () => {
    const { store, on, voice, texts, toasts } = await tuned();
    store.dispatch({ type: 'setProjectKey', key: { root: 0, scale: 'Menor natural', source: 'manual' } });
    await on();
    store.dispatch({ type: 'setProjectKey', key: { root: 5, scale: 'Menor natural', source: 'manual' } });
    expect(voice()!.slot.params['root']).toBe(5);
    expect(texts().some((t) => /Tu Orbit Tune pasó a Fa menor/.test(t))).toBe(true);
    const { trackIndex, slotIndex } = voice()!;
    store.dispatch({ type: 'setInputEffectParam', trackIndex, slotIndex, key: 'root', value: 1 });
    store.dispatch({ type: 'setProjectKey', key: { root: 7, scale: 'Mayor', source: 'manual' } });
    expect(voice()!.slot.params['root']).toBe(1);
    const warn = toasts.useToasts.getState().toasts.find((t) => t.actions.some((a) => a.label === 'Igualar'))!;
    const before = store.history.length;
    warn.actions[0]!.run();
    expect(voice()!.slot.params).toMatchObject({ root: 7, scale: 1 });
    expect(store.history.length).toBe(before + 1);
  });

  it('desenchufar el micro mientras te escuchas avisa aunque el panel esté cerrado', async () => {
    const { on, openings, state, texts } = await tuned();
    await on();
    openings[0]!.track.onended!();
    expect(state().monitor).toBe(false);
    expect(texts().some((t) => /Dejaste de escucharte/.test(t))).toBe(true);
  });
});
