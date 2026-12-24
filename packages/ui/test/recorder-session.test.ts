import { readFileSync } from 'node:fs';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { toastView } from './toast-view';

vi.setConfig({ testTimeout: 60_000 });

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function fakeStream(name: string) {
  const track = { stop: vi.fn(), onended: null, getSettings: () => ({ deviceId: name, channelCount: 8 }) };
  return { track, stream: { getAudioTracks: () => [track], getTracks: () => [track] } as unknown as MediaStream };
}

async function rig(stage: 'hash' | 'save' | 'load' = 'save', gateAt = 1) {
  vi.resetModules();
  vi.useFakeTimers();
  const hash = deferred<string>();
  const save = deferred<string>();
  const load = deferred<{ duration: number }>();
  const entered = deferred<void>();
  const savedFiles: string[] = [];
  let saves = 0;
  const saved = vi.fn(async (name: string, _wav: Uint8Array) => {
    const n = ++saves;
    if (stage === 'save' && n === gateAt) { entered.resolve(); await save.promise; }
    savedFiles.push(name);
    return name;
  });
  vi.stubGlobal('window', { orbit: {
    recording: { save: saved },
    settings: { get: async () => ({}), set: async () => ({}) },
  } });
  vi.stubGlobal('navigator', {});
  const core = await import('@orbit/core');
  const app = await import('../src/state/app');
  vi.spyOn(app.engine, 'init').mockResolvedValue(undefined);
  vi.spyOn(app.engine, 'sampleRate', 'get').mockReturnValue(48_000);
  vi.spyOn(app.engine, 'connectInput').mockReturnValue({ disconnect: vi.fn() } as unknown as MediaStreamAudioSourceNode);
  vi.spyOn(app, 'currentBeat').mockReturnValue(4);
  const setCapture = vi.spyOn(app.engine, 'setInputCapture');
  let uploads = 0;
  const upload = vi.spyOn(app.engine, 'loadSample').mockImplementation(async () => {
    if (stage === 'load' && ++uploads === gateAt) { entered.resolve(); return load.promise; }
    return { duration: 0.2 };
  });
  const sounds = await import('../src/browser/sound-actions');
  let hashes = 0;
  vi.spyOn(sounds, 'sha1Hex').mockImplementation(async () => {
    const n = ++hashes;
    if (stage === 'hash' && n === gateAt) { entered.resolve(); return hash.promise; }
    return `hash-${n}`;
  });
  const gc = await import('../src/state/sample-gc');
  const ui = await import('../src/state/ui');
  ui.useUiStore.setState({ playing: true, positionBeats: 4 });
  const monitor = await import('../src/state/input-monitor');
  const media = [fakeStream('A'), fakeStream('B')];
  let opened = 0;
  monitor.setInputStreamFactory(async () => media[Math.min(opened++, 1)]!.stream);
  const recorder = await import('../src/state/recorder');
  recorder.useRecorderStore.setState({ countInBars: 0 });
  app.store.replaceProject(core.createEmptyProject('Session A'));
  return {
    core, ...app, recorder, monitor, ui, gc, media, saved, savedFiles, upload, setCapture,
    hash, save, load, entered: entered.promise,
    release: () => { hash.resolve('hash-gated'); save.resolve('saved.wav'); load.resolve({ duration: 0.2 }); },
  };
}

type Rig = Awaited<ReturnType<typeof rig>>;

async function start(r: Rig, channels = [0, 4]) {
  for (const channel of channels) r.store.dispatch({ type: 'addInputRoute', route: r.core.createInputRoute(channel) });
  await r.recorder.toggleRecording();
  expect(r.recorder.useRecorderStore.getState().phase).toBe('recording');
  r.recorder.pushInputChunk(new Float32Array(9600).fill(0.2), new Float32Array(9600).fill(0.2));
  r.engine.onInputCaptures?.([{ routeIndex: 1, left: new Float32Array(9600).fill(0.3), right: new Float32Array(9600).fill(0.3) }]);
}

function snapshot(r: Rig) {
  return { json: r.core.serializeProject(r.store.project), version: r.store.version, history: [...r.store.history] };
}

// La primera carga de la app, en frío, cuesta segundos: fuera del cronómetro de la primera prueba.
beforeAll(async () => {
  await import('../src/state/app');
  vi.resetModules();
});

describe('BUG031: las tomas del grabador conservan su sesión de origen', () => {
  afterEach(() => {
    vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals();
  });

  it.each([[6, 8, 1.5], [6, 4, 3], [3, 8, 0.75]])('BUG047: una cuenta de %i/%i inicia la captura a los %fs', async (num, den, seconds) => {
    const r = await rig();
    r.store.dispatch({ type: 'setTempo', tempo: 120 });
    r.store.dispatch({ type: 'setTimeSig', timeSig: { num, den } });
    let audioTime = 0;
    vi.spyOn(r.engine, 'audioContext', 'get').mockReturnValue({ get currentTime() { return audioTime; } } as AudioContext);
    const count = vi.spyOn(r.engine, 'countIn');
    r.ui.useUiStore.setState({ playing: false, positionBeats: 0 });
    r.recorder.useRecorderStore.setState({ countInBars: 1 });
    const starting = r.recorder.toggleRecording();
    await vi.advanceTimersByTimeAsync(0);
    expect(count).toHaveBeenCalledWith(num * 4 / den, num * 4 / den, 0, 4 / den);
    expect(r.recorder.useRecorderStore.getState().phase).toBe('countin');
    audioTime = seconds - 0.01;
    await vi.advanceTimersByTimeAsync(25);
    expect(r.recorder.useRecorderStore.getState().phase).toBe('countin');
    audioTime = seconds;
    await vi.advanceTimersByTimeAsync(25);
    await starting;
    expect(r.recorder.useRecorderStore.getState().phase).toBe('recording');
  });

  it.each([[6, 8, 5], [6, 4, 2], [3, 8, 6.5]])('BUG047: preroll %i/%i comienza en beat %f para llegar a 8', async (num, den, from) => {
    const r = await rig();
    r.store.dispatch({ type: 'setTimeSig', timeSig: { num, den } });
    r.ui.useUiStore.setState({ playing: false, positionBeats: 8 });
    r.recorder.useRecorderStore.setState({ countInBars: 1 });
    const seek = vi.spyOn(r.engine, 'seek');
    // Esta prueba mide el denominador; simula el primer frame del transporte.
    vi.spyOn(r.engine, 'play').mockImplementation(() => { r.ui.useUiStore.setState({ playing: true }); });
    const starting = r.recorder.toggleRecording();
    await vi.advanceTimersByTimeAsync(0);
    expect(seek).toHaveBeenCalledWith(from);
    const app = await import('../src/state/app');
    vi.mocked(app.currentBeat).mockReturnValue(8);
    await vi.advanceTimersByTimeAsync(25);
    await starting;
    expect(r.recorder.useRecorderStore.getState().phase).toBe('recording');
  });

  for (const stage of ['hash', 'save', 'load'] as const) {
    it.each(['otro', 'mismo id'] as const)(`${stage} pendiente y reemplazo %s: guarda ambas tomas sin insertar en B`, async (replacement) => {
      const r = await rig(stage);
      await start(r);
      const stopping = r.recorder.toggleRecording();
      await vi.advanceTimersByTimeAsync(120);
      await r.entered;
      r.store.replaceProject(replacement === 'otro' ? r.core.createEmptyProject('B') : r.store.project);
      const before = snapshot(r);
      r.release();
      await stopping;
      expect(snapshot(r)).toEqual(before);
      expect(r.savedFiles).toHaveLength(2);
      expect(r.gc.recordingLedgerEntries()).toEqual([]);
      expect(r.gc.pinnedSamples()).toEqual([]);
      expect(r.recorder.useRecorderStore.getState().phase).toBe('idle');
      const notice = r.recorder.useRecorderStore.getState().recoveryNotice;
      expect(notice).toContain('Session A');
      for (const file of r.savedFiles) expect(notice).toContain(file);
    });
  }

  it('reemplazar durante los120ms separa el audio inmediatamente y deja grabar a B', async () => {
    const r = await rig();
    await start(r);
    const stopping = r.recorder.toggleRecording();
    r.store.replaceProject(r.core.createEmptyProject('B'));
    expect(r.recorder.useRecorderStore.getState().phase).toBe('idle');
    expect(r.setCapture).toHaveBeenLastCalledWith(false);
    await r.recorder.toggleRecording();
    expect(r.recorder.useRecorderStore.getState().phase).toBe('recording');
    r.recorder.useRecorderStore.setState({ error: 'Aviso B' });
    r.recorder.pushInputChunk(new Float32Array(100), new Float32Array(100));
    const before = snapshot(r);
    r.release();
    await stopping;
    expect(snapshot(r)).toEqual(before);
    expect(r.saved.mock.calls[0]![1].byteLength).toBe(44 + 9600 * 6);
    expect(r.recorder.useRecorderStore.getState()).toMatchObject({ phase: 'recording', error: 'Aviso B' });
    expect(r.monitor.currentInputStream()).toBe(r.media[1]!.stream);
    expect(r.media[1]!.track.stop).not.toHaveBeenCalled();
  });

  it('reemplazar durante grabación activa guarda lo capturado sin tomar el audio siguiente', async () => {
    const r = await rig();
    await start(r);
    const done = deferred<void>();
    const off = r.recorder.useRecorderStore.subscribe((state) => { if (state.recoveryNotice) done.resolve(); });
    r.store.replaceProject(r.core.createEmptyProject('B'));
    expect(r.recorder.useRecorderStore.getState().phase).toBe('idle');
    r.recorder.pushInputChunk(new Float32Array(9600), new Float32Array(9600));
    const before = snapshot(r);
    r.release();
    await done.promise;
    off();
    expect(snapshot(r)).toEqual(before);
    expect(r.savedFiles).toHaveLength(2);
    for (const call of r.saved.mock.calls) expect(call[1].byteLength).toBe(44 + 9600 * 6);
  });

  it.each([1, 2])('fallo de toma%s conserva la otra sin pisar la captura de B', async (gateAt) => {
    const r = await rig('save', gateAt);
    await start(r);
    const stopping = r.recorder.toggleRecording();
    await vi.advanceTimersByTimeAsync(120);
    await r.entered;
    r.store.replaceProject(r.core.createEmptyProject('B'));
    await r.recorder.toggleRecording();
    r.recorder.useRecorderStore.setState({ error: 'Aviso B' });
    const before = snapshot(r);
    r.save.reject(new Error('sin espacio'));
    await stopping;
    expect(snapshot(r)).toEqual(before);
    expect(r.saved).toHaveBeenCalledTimes(2);
    expect(r.savedFiles).toHaveLength(1);
    expect(r.recorder.useRecorderStore.getState()).toMatchObject({ phase: 'recording', error: 'Aviso B' });
    const notice = r.recorder.useRecorderStore.getState().recoveryNotice;
    expect(notice).toContain('sin espacio');
    expect(notice).toContain(r.savedFiles[0]);
    expect(notice).toContain('No se confirmó');
    expect(r.gc.recordingLedgerEntries()).toEqual([]);
  });

  it('un permiso A tardío no conecta ni cierra el stream B', async () => {
    const r = await rig();
    const permission = deferred<MediaStream>();
    const permissionStarted = deferred<void>();
    let openings = 0;
    r.monitor.setInputStreamFactory(() => {
      if (++openings === 1) { permissionStarted.resolve(); return permission.promise; }
      return Promise.resolve(r.media[1]!.stream);
    });
    const first = r.recorder.toggleRecording();
    await permissionStarted.promise;
    r.store.replaceProject(r.core.createEmptyProject('B'));
    await r.recorder.toggleRecording();
    expect(r.recorder.useRecorderStore.getState().phase).toBe('recording');
    permission.resolve(r.media[0]!.stream);
    await first;
    expect(r.monitor.currentInputStream()).toBe(r.media[1]!.stream);
    expect(r.media[0]!.track.stop).toHaveBeenCalledOnce();
    expect(r.media[1]!.track.stop).not.toHaveBeenCalled();
    expect(r.recorder.useRecorderStore.getState().phase).toBe('recording');
  });

  it('la respuesta anterior de init no inicia captura ni cambia el estado de B', async () => {
    const r = await rig();
    const init = deferred<void>();
    vi.mocked(r.engine.init).mockReturnValue(init.promise);
    const first = r.recorder.toggleRecording();
    r.store.replaceProject(r.core.createEmptyProject('B'));
    r.recorder.useRecorderStore.setState({ error: 'Aviso B' });
    init.resolve();
    await first;
    expect(r.recorder.useRecorderStore.getState()).toMatchObject({ phase: 'idle', error: 'Aviso B' });
    expect(r.setCapture.mock.calls.some(([on]) => on === true)).toBe(false);
  });

  it('el arreglo origen borrado conserva ambas tomas y evita clips huérfanos', async () => {
    const r = await rig('load');
    await start(r);
    const origin = r.store.project.activeArrangementId;
    const stopping = r.recorder.toggleRecording();
    await vi.advanceTimersByTimeAsync(120);
    await r.entered;
    r.store.dispatch({ type: 'addArrangement', arrangement: { id: 'other', name: 'Otro' } });
    r.store.dispatch({ type: 'removeArrangement', arrangementId: origin });
    const before = snapshot(r);
    r.release();
    await stopping;
    expect(snapshot(r)).toEqual(before);
    expect(r.savedFiles).toHaveLength(2);
    expect(r.recorder.useRecorderStore.getState().recoveryNotice).toContain('arreglo');
  });

  it.each(['hash', 'save', 'load'] as const)('cambiar durante %s de la segunda toma no registra la primera en B', async (stage) => {
    const r = await rig(stage, 2);
    await start(r);
    const stopping = r.recorder.toggleRecording();
    await vi.advanceTimersByTimeAsync(120);
    await r.entered;
    expect(r.gc.pinnedSamples()).toHaveLength(2);
    r.store.replaceProject(r.core.createEmptyProject('B'));
    const before = snapshot(r);
    r.release();
    await stopping;
    expect(snapshot(r)).toEqual(before);
    expect(r.savedFiles).toHaveLength(2);
    expect(r.gc.pinnedSamples()).toEqual([]);
    expect(r.gc.recordingLedgerEntries()).toEqual([]);
  });

  it.each([0, 8])('cuenta atrás desde beat%s no inicia ni detiene B tras reemplazo', async (target) => {
    const r = await rig();
    r.ui.useUiStore.setState({ playing: false, positionBeats: target, metronome: false });
    r.recorder.useRecorderStore.setState({ countInBars: 1 });
    const inCount = deferred<void>();
    const off = r.recorder.useRecorderStore.subscribe((state) => { if (state.phase === 'countin') inCount.resolve(); });
    const first = r.recorder.toggleRecording();
    await inCount.promise;
    off();
    r.store.replaceProject(r.core.createEmptyProject('B'));
    expect(r.recorder.useRecorderStore.getState()).toMatchObject({ phase: 'idle', countdown: 0 });
    expect(r.ui.useUiStore.getState().metronome).toBe(false);
    r.ui.useUiStore.setState({ playing: true });
    r.recorder.useRecorderStore.setState({ countInBars: 0 });
    await r.recorder.toggleRecording();
    await vi.advanceTimersByTimeAsync(100);
    await first;
    expect(r.recorder.useRecorderStore.getState().phase).toBe('recording');
    expect(r.monitor.currentInputStream()).toBe(r.media[1]!.stream);
    expect(r.media[1]!.track.stop).not.toHaveBeenCalled();
  });

  it('play del preroll pendiente respeta la sesión después de engine.init', async () => {
    const r = await rig();
    r.ui.useUiStore.setState({ playing: false, positionBeats: 8 });
    r.recorder.useRecorderStore.setState({ countInBars: 1 });
    const init = deferred<void>();
    const inCount = deferred<void>();
    const off = r.recorder.useRecorderStore.subscribe((state) => {
      if (state.phase === 'countin') {
        vi.mocked(r.engine.init).mockReturnValueOnce(init.promise);
        inCount.resolve();
      }
    });
    const enginePlay = vi.spyOn(r.engine, 'play');
    const starting = r.recorder.toggleRecording();
    await inCount.promise;
    off();
    r.store.replaceProject(r.core.createEmptyProject('B'));
    const before = snapshot(r);
    init.resolve();
    await starting;
    expect(enginePlay).not.toHaveBeenCalled();
    expect(snapshot(r)).toEqual(before);
    expect(r.recorder.useRecorderStore.getState().phase).toBe('idle');
  });

  it('error/finally de permiso A no borra la apertura B pendiente compartida', async () => {
    const r = await rig();
    const permits = [deferred<MediaStream>(), deferred<MediaStream>()];
    const started = [deferred<void>(), deferred<void>()];
    let openings = 0;
    r.monitor.setInputStreamFactory(() => {
      const n = openings++;
      if (n > 1) throw new Error('Se abrió un tercer micrófono');
      started[n]!.resolve();
      return permits[n]!.promise;
    });
    const first = r.recorder.toggleRecording();
    await started[0]!.promise;
    r.store.replaceProject(r.core.createEmptyProject('B'));
    const second = r.recorder.toggleRecording();
    await started[1]!.promise;
    permits[0]!.reject(new Error('Permiso antiguo denegado'));
    await first;
    const shared = r.monitor.startInputMonitor();
    expect(openings).toBe(2);
    permits[1]!.resolve(r.media[1]!.stream);
    await second;
    expect(await shared).toBe(true);
    expect(r.monitor.currentInputStream()).toBe(r.media[1]!.stream);
    expect(r.monitor.useInputMonitorStore.getState().error).toBeNull();
    expect(r.recorder.useRecorderStore.getState()).toMatchObject({ phase: 'recording', error: null });
  });

  it('el micrófono que ya escuchaba antes de grabar sigue abierto al cambiar de proyecto', async () => {
    const r = await rig();
    await r.monitor.startInputMonitor();
    await start(r, [0]);
    r.store.replaceProject(r.core.createEmptyProject('B'));
    expect(r.monitor.currentInputStream()).toBe(r.media[0]!.stream);
    expect(r.media[0]!.track.stop).not.toHaveBeenCalled();
    r.release();
    await vi.advanceTimersByTimeAsync(0);
  });

  it('una apertura que inició el monitor no se cancela con la grabación que la tomó prestada', async () => {
    const r = await rig();
    const permission = deferred<MediaStream>();
    const started = deferred<void>();
    r.monitor.setInputStreamFactory(() => { started.resolve(); return permission.promise; });
    const monitor = r.monitor.startInputMonitor();
    await started.promise;
    const recording = r.recorder.toggleRecording();
    await vi.advanceTimersByTimeAsync(0);
    r.store.replaceProject(r.core.createEmptyProject('B'));
    permission.resolve(r.media[0]!.stream);
    expect(await monitor).toBe(true);
    await recording;
    expect(r.monitor.currentInputStream()).toBe(r.media[0]!.stream);
    expect(r.media[0]!.track.stop).not.toHaveBeenCalled();
    expect(r.recorder.useRecorderStore.getState().phase).toBe('idle');
  });

  it('el aviso del grabador puede cerrarse sin borrar el aviso independiente de captura', async () => {
    const r = await rig();
    const capture = await import('../src/state/track-capture');
    capture.useTrackCapture.setState({ recoveryNotice: 'Toma de pista' });
    r.recorder.useRecorderStore.setState({ recoveryNotice: 'Toma de micro' });
    r.recorder.dismissRecorderRecovery();
    expect(r.recorder.useRecorderStore.getState().recoveryNotice).toBeNull();
    expect(capture.useTrackCapture.getState().recoveryNotice).toBe('Toma de pista');
    const source = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
    // Cada aviso con su clave en la cola: el del grabador y el de captura conviven.
    expect(source).toContain(
      "noticeFromStore(useRecorderStore, (s) => s.recoveryNotice, 'recorder-recovery', 'warning', dismissRecorderRecovery)",
    );
    expect(source).toContain("noticeFromStore(useRecorderStore, (s) => s.error, 'recorder-error', 'error', dismissRecorderError)");
    expect(source).not.toContain('recorderRecovery ??');
  });

  it.each(['success', 'failure', 'replace'] as const)('libera su listener una sola vez al terminar por %s', async (outcome) => {
    const r = await rig();
    const subscribe = r.store.subscribeBeforeReplace.bind(r.store);
    const disposed = vi.fn();
    vi.spyOn(r.store, 'subscribeBeforeReplace').mockImplementation((listener) => {
      const off = subscribe(listener);
      return () => { disposed(); off(); };
    });
    await start(r, [0]);
    const stopping = r.recorder.toggleRecording();
    await vi.advanceTimersByTimeAsync(120);
    await r.entered;
    if (outcome === 'replace') r.store.replaceProject(r.core.createEmptyProject('B'));
    if (outcome === 'failure') r.save.reject(new Error('falló guardar'));
    else r.release();
    await stopping;
    expect(disposed).toHaveBeenCalledOnce();
    r.store.replaceProject(r.core.createEmptyProject('C'));
    expect(disposed).toHaveBeenCalledOnce();
  });

  it('editar durante save conserva las dos tomas en el contexto original sin perder la edición', async () => {
    const r = await rig();
    await start(r);
    const tempo = r.store.project.tempo;
    const origin = r.store.project.activeArrangementId;
    const stopping = r.recorder.toggleRecording();
    await vi.advanceTimersByTimeAsync(120);
    await r.entered;
    r.store.dispatch({ type: 'setTempo', tempo: 177 });
    r.store.dispatch({ type: 'addArrangement', arrangement: { id: 'other', name: 'Otro' } });
    r.store.dispatch({ type: 'setActiveArrangement', arrangementId: 'other' });
    r.release();
    await stopping;
    expect(r.store.project.tempo).toBe(177);
    const clips = Object.values(r.store.project.clips);
    expect(clips).toHaveLength(2);
    for (const clip of clips) {
      expect(r.store.project.playlistTracks[clip.playlistTrackId]!.arrangementId).toBe(origin);
      expect(clip.length).toBeCloseTo(0.2 * tempo / 60);
    }
    r.store.undo();
    expect(Object.values(r.store.project.clips)).toHaveLength(0);
    expect(r.store.project.tempo).toBe(177);
  });

  for (const preroll of [false, true]) {
    it.each([false, true])(`fallo del init de play tras permiso (preroll=${preroll}, cambia proyecto=%s) respeta captura y metrónomo`, async (replace) => {
      const r = await rig();
      r.ui.useUiStore.setState({ playing: false, positionBeats: 8, metronome: false });
      r.recorder.useRecorderStore.setState({ countInBars: preroll ? 1 : 0 });
      const init = deferred<void>();
      const entered = deferred<void>();
      const off = r.recorder.useRecorderStore.subscribe((state) => {
        if (state.phase === (preroll ? 'countin' : 'recording')) {
          vi.mocked(r.engine.init).mockImplementationOnce(() => { entered.resolve(); return init.promise; });
        }
      });
      const first = r.recorder.toggleRecording();
      await entered.promise;
      off();
      // Ya terminaron ensureAudioReady del grabador, el del monitor y el permiso.
      // Lo que falla es el tercer init, dentro de play.
      expect(r.engine.init).toHaveBeenCalledTimes(3);
      expect(r.monitor.currentInputStream()).toBe(r.media[0]!.stream);
      expect(r.ui.useUiStore.getState().metronome).toBe(preroll);
      if (replace) {
        r.store.replaceProject(r.core.createEmptyProject('B'));
        r.ui.useUiStore.setState({ playing: true, metronome: true });
        r.recorder.useRecorderStore.setState({ countInBars: 0 });
        await r.recorder.toggleRecording();
        r.recorder.useRecorderStore.setState({ error: 'Aviso B' });
      }
      const before = snapshot(r);
      init.reject(new Error('No arrancó el transporte A'));
      await first;
      expect(snapshot(r)).toEqual(before);
      if (replace) {
        expect(r.recorder.useRecorderStore.getState()).toMatchObject({ phase: 'recording', error: 'Aviso B' });
        expect(r.monitor.currentInputStream()).toBe(r.media[1]!.stream);
        expect(r.media[1]!.track.stop).not.toHaveBeenCalled();
        expect(r.setCapture).toHaveBeenLastCalledWith(true, [0]);
        expect(r.ui.useUiStore.getState().metronome).toBe(true);
      } else {
        expect(r.recorder.useRecorderStore.getState()).toMatchObject({ phase: 'idle', error: 'No arrancó el transporte A' });
        expect(r.monitor.currentInputStream()).toBeNull();
        expect(r.media[0]!.track.stop).toHaveBeenCalledOnce();
        expect(r.setCapture).toHaveBeenLastCalledWith(false);
        expect(r.ui.useUiStore.getState().metronome).toBe(false);
      }
    });
  }

  it('el rechazo tardío al preparar audio A se captura y no pisa la grabación B', async () => {
    const r = await rig();
    const init = deferred<void>();
    vi.mocked(r.engine.init).mockReturnValue(init.promise);
    const first = r.recorder.toggleRecording();
    r.store.replaceProject(r.core.createEmptyProject('B'));
    vi.mocked(r.engine.init).mockResolvedValue(undefined);
    await r.recorder.toggleRecording();
    r.recorder.useRecorderStore.setState({ error: 'Aviso B' });
    const before = snapshot(r);
    init.reject(new Error('Audio A no disponible'));
    await first;
    expect(snapshot(r)).toEqual(before);
    expect(r.recorder.useRecorderStore.getState()).toMatchObject({ phase: 'recording', error: 'Aviso B' });
    expect(r.media[0]!.track.stop).not.toHaveBeenCalled();
  });

  it('el rechazo de init antiguo del monitor no limpia el stream nuevo ni deja rechazo suelto', async () => {
    const r = await rig();
    const init = deferred<void>();
    vi.mocked(r.engine.init).mockReturnValue(init.promise);
    const first = r.monitor.startInputMonitor();
    r.monitor.stopInputMonitor();
    vi.mocked(r.engine.init).mockResolvedValue(undefined);
    expect(await r.monitor.startInputMonitor()).toBe(true);
    r.monitor.useInputMonitorStore.setState({ error: 'Aviso B' });
    init.reject(new Error('Audio A no disponible'));
    expect(await first).toBe(false);
    expect(r.monitor.useInputMonitorStore.getState()).toMatchObject({ listening: true, error: 'Aviso B' });
    expect(r.monitor.currentInputStream()).toBe(r.media[0]!.stream);
    expect(r.media[0]!.track.stop).not.toHaveBeenCalled();
  });
});

describe('grabador inteligente: la toma sigue a la anterior, en la misma pista', () => {
  afterEach(() => {
    vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals();
  });

  async function grabar(r: Rig, value = 0.2) {
    await r.recorder.toggleRecording();
    expect(r.recorder.useRecorderStore.getState().phase).toBe('recording');
    r.recorder.pushInputChunk(new Float32Array(9600).fill(value), new Float32Array(9600).fill(value));
    const stopping = r.recorder.toggleRecording();
    await vi.advanceTimersByTimeAsync(120);
    await stopping;
  }

  it('dos grabaciones seguidas con Stop en medio: la segunda cae DESPUÉS, carril 0, nada muteado', async () => {
    const r = await rig('hash', 99);
    r.ui.useUiStore.setState({ playing: false, positionBeats: 0 });
    await grabar(r);
    r.stopPlayback();
    expect(r.ui.useUiStore.getState().positionBeats).toBe(0);
    await grabar(r);

    const clips = Object.values(r.store.project.clips).sort((a, b) => a.start - b.start);
    expect(clips).toHaveLength(2);
    expect(new Set(clips.map((c) => c.playlistTrackId)).size).toBe(1);
    expect(clips[0]!.start).toBe(0);
    // Siguiente compás tras la primera línea (4/4: beat 4), no el compás 1.
    expect(clips[1]!.start).toBe(r.core.beatsInBar(r.store.project.timeSig));
    expect(clips.map((c) => c.lane ?? 0)).toEqual([0, 0]);
    expect(clips.map((c) => c.muted)).toEqual([false, false]);
    // Rec sin rutas converge con el botón Voz: pista «Voz» y entrada enlazada.
    const track = r.store.project.playlistTracks[clips[0]!.playlistTrackId]!;
    expect(track.name).toBe('Voz');
    const routes = Object.values(r.store.project.inputRoutes);
    expect(routes.map((route) => route.playlistTrackId)).toEqual([track.id]);
    // Y nunca nace una «Grabaciones».
    expect(Object.values(r.store.project.playlistTracks).some((t) => t.name === 'Grabaciones')).toBe(false);
    // La segunda dijo dónde entraba, porque no era donde estaba el caret.
    // Va por la cola de avisos: el de arranque y, al guardar, el de «toma
    // guardada» con Deshacer, que lo sustituye (misma clave).
    const toasts = await toastView();
    expect(toasts.texts().join(' ')).toContain('compás 2');
    expect(toasts.byKey(r.recorder.RECORDER_TOAST)).toMatch(/Toma guardada en «Voz», compás 2/);
  });

  it('nextTakePlan dice antes de grabar dónde y en qué pista cae la toma, y startRecording obedece', async () => {
    const r = await rig('hash', 99);
    r.ui.useUiStore.setState({ playing: false, positionBeats: 0 });
    await grabar(r);
    r.stopPlayback();
    const next = r.recorder.nextTakePlan()!;
    expect(next.target.trackName).toBe('Voz');
    expect(next.start).toBe(4);
    await grabar(r);
    const last = Object.values(r.store.project.clips).sort((a, b) => b.start - a.start)[0]!;
    expect(last.playlistTrackId).toBe(next.target.trackId);
    expect(last.start).toBe(next.start);
    expect(r.recorder.nextTakePlan()!.start).toBe(8);
  });

  it('«Nueva toma encima» con un final marcado: carril nuevo y para sola ahí; sin marcar, no', async () => {
    const r = await rig('hash', 99);
    r.ui.useUiStore.setState({ playing: false, positionBeats: 0 });
    // Una línea de 4 beats (2 s a 120 BPM).
    r.store.dispatch({ type: 'setTempo', tempo: 120 });
    await r.recorder.toggleRecording();
    r.recorder.pushInputChunk(new Float32Array(96_000).fill(0.2), new Float32Array(96_000).fill(0.2));
    const first = r.recorder.toggleRecording();
    await vi.advanceTimersByTimeAsync(120);
    await first;
    r.stopPlayback();

    r.recorder.setRecordMode('toma');
    expect(r.recorder.useRecorderStore.getState().mode).toBe('toma');
    expect(r.recorder.nextTakePlan()).toMatchObject({ start: 0, stack: true, punch: null });
    r.recorder.setRecordSelection({ start: 0, end: 4 });
    await r.recorder.toggleRecording();
    expect(r.recorder.useRecorderStore.getState().phase).toBe('recording');
    r.recorder.pushInputChunk(new Float32Array(120_000).fill(0.3), new Float32Array(120_000).fill(0.3));
    // El transporte rueda y cruza el final de la región (beat 4).
    r.ui.useUiStore.setState({ playing: true });
    vi.mocked(r.currentBeat).mockReturnValue(4.01);
    await vi.advanceTimersByTimeAsync(200);
    expect(r.recorder.useRecorderStore.getState().phase).toBe('idle');

    const clips = Object.values(r.store.project.clips).sort((a, b) => (a.lane ?? 0) - (b.lane ?? 0));
    expect(clips).toHaveLength(2);
    expect(clips.map((c) => c.lane ?? 0)).toEqual([0, 1]);
    expect(clips.map((c) => c.muted)).toEqual([true, false]);
    expect(clips[1]!.start).toBe(0);
    // 2.5 s capturados, pero la toma no pasa del punch-out.
    expect(clips[1]!.length).toBeCloseTo(4, 6);
  });

  it('la cola de silencio hasta Stop no alarga el clip (el WAV se guarda entero)', async () => {
    const r = await rig('hash', 99);
    r.store.dispatch({ type: 'setTempo', tempo: 120 });
    r.ui.useUiStore.setState({ playing: false, positionBeats: 0 });
    await r.recorder.toggleRecording();
    r.recorder.pushInputChunk(new Float32Array(48_000).fill(0.2), new Float32Array(48_000).fill(0.2));
    r.recorder.pushInputChunk(new Float32Array(96_000), new Float32Array(96_000));
    const stopping = r.recorder.toggleRecording();
    await vi.advanceTimersByTimeAsync(120);
    await stopping;
    const clip = Object.values(r.store.project.clips)[0]!;
    // 1 s de voz + 200 ms de release = 2.4 beats, no los 6 de la toma entera.
    expect(clip.length).toBeCloseTo(2.4, 1);
    expect(r.saved.mock.calls[0]![1].byteLength).toBe(44 + 144_000 * 6);
  });

  it('al cargar, el grabador lee solo sus preferencias guardadas (nadie tiene que acordarse de llamarlo)', async () => {
    vi.resetModules();
    vi.stubGlobal('window', { orbit: {
      settings: { get: async () => ({ recorder: { mode: 'cursor', countInBars: 2, grid: 'beat' } }), set: async () => ({}) },
    } });
    vi.stubGlobal('navigator', {});
    const recorder = await import('../src/state/recorder');
    await vi.waitFor(() => {
      expect(recorder.useRecorderStore.getState()).toMatchObject({ mode: 'cursor', countInBars: 2, grid: 'beat' });
    });
  });

  it('las preferencias del grabador se guardan en ajustes y se leen sin pisar lo tocado', async () => {
    const r = await rig('hash', 99);
    const set = vi.fn(async () => ({}));
    (window as unknown as { orbit: { settings: unknown } }).orbit.settings = {
      get: async () => ({ recorder: { mode: 'cursor', countInBars: 2, clickInCountIn: false } }),
      set,
    };
    await r.recorder.loadRecorderPrefs();
    expect(r.recorder.useRecorderStore.getState()).toMatchObject({ mode: 'cursor', countInBars: 2, clickInCountIn: false });
    r.recorder.setCountInBars(0);
    expect(set).toHaveBeenLastCalledWith({ recorder: expect.objectContaining({ countInBars: 0, mode: 'cursor' }) });
    r.recorder.setRecordMode('continuar');
    await r.recorder.loadRecorderPrefs();
    expect(r.recorder.useRecorderStore.getState().mode).toBe('continuar');
  });
});

/*
 * El aviso falso de «se cerró la app durante una toma»: al pulsar «Detener la
 * grabación» se ofrecía recuperar una toma que ya estaba en el proyecto,
 * porque su diario se borraba DESPUÉS de insertarla y una recarga en ese hueco
 * lo encontraba en disco. Se fija con un diario de mentira en memoria.
 */
describe('diario de la toma: parar normal no deja nada que «recuperar»', () => {
  afterEach(() => {
    vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals();
  });

  interface FakeJournal { meta: { id: string; title: string; startedAt: number; sampleRate: number }; frames: number; modifiedAt: number }

  /** Diario en memoria con la forma del puente (`window.orbit.recording.journal`). */
  function fakeJournalApi(opts: { keepOnFinish?: boolean } = {}) {
    const disk = new Map<string, FakeJournal>();
    const events: string[] = [];
    const api = {
      start: vi.fn(async (meta: FakeJournal['meta']) => {
        disk.set(meta.id, { meta, frames: 0, modifiedAt: Date.now() });
      }),
      append: vi.fn(async (id: string, _route: number, left: Uint8Array) => {
        const j = disk.get(id);
        if (!j) throw new Error('no existe');
        j.frames += left.byteLength / 4;
        j.modifiedAt = Date.now();
      }),
      finish: vi.fn(async (id: string) => {
        events.push(`finish:${id}`);
        if (!opts.keepOnFinish) disk.delete(id);
      }),
      list: vi.fn(async () => [...disk.values()]
        .filter((j) => j.frames > 0)
        .map((j) => ({ ...j.meta, frames: j.frames, bytes: j.frames * 8, modifiedAt: j.modifiedAt }))
        .sort((a, b) => b.modifiedAt - a.modifiedAt)),
      read: vi.fn(),
      discard: vi.fn(async (id: string) => { events.push(`discard:${id}`); disk.delete(id); }),
    };
    return { api, disk, events };
  }

  async function journalRig(opts: { keepOnFinish?: boolean } = {}) {
    const r = await rig('hash', 99);
    const journal = fakeJournalApi(opts);
    const orbit = (window as unknown as { orbit: { recording: Record<string, unknown> } }).orbit;
    orbit.recording['journal'] = journal.api;
    const recovery = await import('../src/state/recording-recovery');
    recovery.resetRecordingRecoveryForTest();
    const takeJournal = await import('../src/state/take-journal');
    r.ui.useUiStore.setState({ playing: false, positionBeats: 0 });
    return { ...r, journal, recovery, takeJournal };
  }

  async function grabar(r: Awaited<ReturnType<typeof journalRig>>, keep = false) {
    let clipsAtFinish = -1;
    r.journal.api.finish.mockImplementationOnce(async (id: string) => {
      clipsAtFinish = Object.keys(r.store.project.clips).length;
      r.journal.events.push(`finish:${id}`);
      if (!keep) r.journal.disk.delete(id);
    });
    await r.recorder.toggleRecording();
    r.recorder.pushInputChunk(new Float32Array(9600).fill(0.2), new Float32Array(9600).fill(0.2));
    // El volcado periódico del diario (cada 0,5 s).
    await vi.advanceTimersByTimeAsync(600);
    const stopping = r.recorder.toggleRecording();
    await vi.advanceTimersByTimeAsync(120);
    await stopping;
    return { clipsAtFinish };
  }

  it('el diario se cierra al quedar el WAV escrito, ANTES de insertar la toma y avisar', async () => {
    const r = await journalRig();
    const before = Object.keys(r.store.project.clips).length;
    const { clipsAtFinish } = await grabar(r);
    expect(r.journal.api.start).toHaveBeenCalledTimes(1);
    expect(r.journal.api.append).toHaveBeenCalled();
    expect(clipsAtFinish).toBe(before);
    expect(Object.keys(r.store.project.clips).length).toBe(before + 1);
    expect(r.journal.disk.size).toBe(0);
    // Y al arrancar no hay nada que ofrecer.
    await vi.advanceTimersByTimeAsync(10_000);
    await r.recovery.checkRecordingRecovery();
    expect(r.recovery.useTakeRecovery.getState().offer).toBeNull();
  });

  it('la toma lleva el id de su diario y se llama «Voz · toma N»; la hora queda en el archivo', async () => {
    const r = await journalRig();
    await grabar(r);
    r.stopPlayback();
    await grabar(r);
    const samples = Object.values(r.store.project.samples).filter((s) => s.path.startsWith('recording:'));
    expect(samples.map((s) => s.name).sort()).toEqual(['Voz · toma 1', 'Voz · toma 2']);
    const ids = r.journal.api.start.mock.calls.map(([meta]) => meta.id);
    for (const id of ids) expect(r.takeJournal.journalInProject(r.store.project, id)).toBe(true);
    for (const s of samples) expect(s.path).toMatch(/^recording:Toma \d{2}\.\d{2}\.\d{2} /);
  });

  it('si el diario se quedó en disco con la toma ya en el proyecto, no se ofrece: se borra en silencio', async () => {
    const r = await journalRig({ keepOnFinish: true });
    await grabar(r, true);
    expect(r.journal.disk.size).toBe(1);
    await vi.advanceTimersByTimeAsync(10_000);
    await r.recovery.checkRecordingRecovery();
    expect(r.recovery.useTakeRecovery.getState().offer).toBeNull();
    expect(r.journal.events.some((e) => e.startsWith('discard:'))).toBe(true);
    expect(r.journal.disk.size).toBe(0);
  });

  it('con una toma en marcha no se ofrece ni su diario vivo ni nada', async () => {
    const r = await journalRig();
    await r.recorder.toggleRecording();
    r.recorder.pushInputChunk(new Float32Array(9600).fill(0.2), new Float32Array(9600).fill(0.2));
    await vi.advanceTimersByTimeAsync(600);
    expect(r.journal.disk.size).toBe(1);
    await r.recovery.checkRecordingRecovery();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(r.recovery.useTakeRecovery.getState().offer).toBeNull();
  });

  it('un diario huérfano de verdad (la app murió) sí se ofrece, y solo una vez por arranque', async () => {
    const r = await journalRig();
    r.journal.disk.set('huerfano-1', {
      meta: { id: 'huerfano-1', title: 'Otra canción', startedAt: Date.now() - 60_000, sampleRate: 48_000 },
      frames: 16 * 48_000,
      modifiedAt: Date.now() - 50_000,
    });
    await r.recovery.checkRecordingRecovery();
    expect(r.recovery.useTakeRecovery.getState().offer?.id).toBe('huerfano-1');
    r.recovery.useTakeRecovery.setState({ offer: null });
    await r.recovery.checkRecordingRecovery();
    expect(r.recovery.useTakeRecovery.getState().offer).toBeNull();
  });

  it('uno que se estaba escribiendo al mirar espera; si dejó de crecer, se ofrece en la segunda mirada', async () => {
    const r = await journalRig();
    r.journal.disk.set('reciente-1', {
      meta: { id: 'reciente-1', title: 'Otra canción', startedAt: Date.now() - 3000, sampleRate: 48_000 },
      frames: 48_000,
      modifiedAt: Date.now() - 500,
    });
    await r.recovery.checkRecordingRecovery();
    expect(r.recovery.useTakeRecovery.getState().offer).toBeNull();
    // Mientras tanto cuenta como pendiente: la pantalla de inicio no se pone delante.
    expect(r.recovery.isTakeRecoveryPending()).toBe(true);
    await vi.advanceTimersByTimeAsync(r.takeJournal.JOURNAL_LIVE_MS + 600);
    expect(r.recovery.useTakeRecovery.getState()).toMatchObject({ offer: { id: 'reciente-1' }, waiting: false });
  });

  it('si resulta que otra ventana lo sigue escribiendo, deja de contar como pendiente', async () => {
    const r = await journalRig();
    const live = {
      meta: { id: 'viva-1', title: 'Otra canción', startedAt: Date.now() - 3000, sampleRate: 48_000 },
      frames: 48_000,
      modifiedAt: Date.now() - 500,
    };
    r.journal.disk.set('viva-1', live);
    await r.recovery.checkRecordingRecovery();
    live.modifiedAt += 4000;
    await vi.advanceTimersByTimeAsync(r.takeJournal.JOURNAL_LIVE_MS + 600);
    expect(r.recovery.useTakeRecovery.getState().offer).toBeNull();
    expect(r.recovery.isTakeRecoveryPending()).toBe(false);
  });
});

describe('REN-05: una toma con un corte de sonido lo dice al terminar', () => {
  afterEach(() => {
    vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals();
  });

  /** Graba 4 s desde el compás 1 con el reloj del sonido en marcha; los cortes van en segundos de la toma. */
  async function take(cuts: number[], late: number[] = []) {
    const r = await rig('hash', 99);
    const health = await import('../src/state/audio-health');
    const { useToasts, runToastAction } = await import('../src/state/toasts');
    const clock = { now: 100 };
    vi.spyOn(r.engine, 'audioContext', 'get').mockReturnValue({ get currentTime() { return clock.now; } } as AudioContext);
    r.store.dispatch({ type: 'setTempo', tempo: 120 });
    r.ui.useUiStore.setState({ playing: false, positionBeats: 0 });
    // Un corte de antes de grabar no es de esta toma.
    health.noteAudioCut({ at: 99, lostMs: 50, times: 1 });
    await r.recorder.toggleRecording();
    r.recorder.pushInputChunk(new Float32Array(192_000).fill(0.2), new Float32Array(192_000).fill(0.2));
    for (const second of cuts) health.noteAudioCut({ at: 100 + second, lostMs: 50, times: 1 });
    clock.now = 104;
    const stopping = r.recorder.toggleRecording();
    await vi.advanceTimersByTimeAsync(120);
    await stopping;
    for (const second of late) health.noteAudioCut({ at: 100 + second, lostMs: 50, times: 1 });
    const notices = useToasts.getState().toasts.filter((t) => t.dedupeKey === r.recorder.RECORDER_TOAST);
    expect(notices).toHaveLength(1);
    return { r, notice: notices[0]!, press: (label: string) => runToastAction(notices[0]!.id, notices[0]!.actions.findIndex((a) => a.label === label)) };
  }

  it('sin cortes, el aviso de siempre', async () => {
    const { notice } = await take([]);
    expect(notice).toMatchObject({ kind: 'success', sticky: false });
    expect(notice.text).toMatch(/^Toma guardada en «Voz», compás 1\.$/);
  });

  it('con uno dice dónde quedó la toma y dónde fue el corte, y se queda hasta que se atiende', async () => {
    const { notice } = await take([3]);
    expect(notice).toMatchObject({ kind: 'warning', sticky: true });
    expect(notice.text).toBe('Toma guardada en «Voz», compás 1. Hubo un corte de sonido en el compás 2, beat 3. Escúchalo antes de seguir.');
    expect(notice.actions.map((a) => a.label)).toEqual(['Escuchar', 'Deshacer']);
  });

  it('«Escuchar» pone la canción un compás antes del corte', async () => {
    const { r, press } = await take([3]);
    const seek = vi.spyOn(r.engine, 'seek');
    const play = vi.spyOn(r.engine, 'play');
    press('Escuchar');
    await vi.advanceTimersByTimeAsync(0);
    expect(r.ui.useUiStore.getState().playMode).toBe('song');
    expect(seek).toHaveBeenLastCalledWith(0);
    expect(play).toHaveBeenCalledWith(0);
  });

  it('«Deshacer» sigue quitando la toma', async () => {
    const { r, press } = await take([3]);
    expect(Object.keys(r.store.project.clips)).toHaveLength(1);
    press('Deshacer');
    expect(Object.keys(r.store.project.clips)).toHaveLength(0);
  });

  it('un corte del último segundo, que se confirma con la toma ya guardada, también se dice', async () => {
    const { notice } = await take([], [3.5]);
    expect(notice.text).toContain('Hubo un corte de sonido en el compás 2, beat 4.');
  });

  it('uno que llega después de parar no es de la toma', async () => {
    const { notice } = await take([], [5]);
    expect(notice.kind).toBe('success');
  });
});
