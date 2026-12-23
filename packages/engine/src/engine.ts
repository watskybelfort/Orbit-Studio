/**
 * AudioEngine: controlador del kernel en vivo (hilo UI).
 * Crea el AudioContext, carga el worklet y traduce el proyecto editable a
 * snapshots compilados. La UI habla con esto, nunca con el worklet directo.
 */

import { MAX_INPUT_CHANNELS, type Project } from '@orbit/core';
import { compileProject, type PlayMode } from './compile';
import { packForKernel } from './snapshot-pack';
import {
  KERNEL_NAME,
  type CompiledInputRoute,
  type FromKernel,
  type InputCaptureChunk,
  type MeterFrame,
  type PreviewFit,
  type SlotWatch,
  type ToKernel,
} from './protocol';
import { stretchTransients } from './render/stretch';
import { StretchPlanner } from './render/stretch-plan';
import { ConvolverIrBuilder } from './render/convolver-ir';
import { scheduleUnthrottled } from './render/ui-scheduler';
import { StretchSourceStore, stretchedSampleIds } from './render/stretch-sources';
// Vite empaqueta el worklet como worker aparte y nos da su URL.
import workletUrl from './worklet/kernel.worklet?worker&url';

interface SampleLoad {
  epoch: number;
  bytes: Uint8Array<ArrayBuffer>;
  consumers: Set<() => boolean>;
  obsolete: boolean;
  promise: Promise<{ duration: number }> | null;
}

/** Cancelación de una carga cuyo consumidor o contenido ya no es vigente. */
export class SampleLoadCancelledError extends Error {
  constructor() {
    super('La carga de audio fue sustituida o cancelada.');
    this.name = 'SampleLoadCancelledError';
  }
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

async function sampleDigest(bytes: Uint8Array<ArrayBuffer>): Promise<string | null> {
  try {
    if (!globalThis.crypto?.subtle) return null;
    const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
  } catch {
    // Sin identidad fiable se vuelve a decodificar; nunca se confía solo en el ID.
    return null;
  }
}

export class AudioEngine {
  private ctx: AudioContext | null = null;
  /** Salida elegida ('' = la del sistema); se aplica también si el audio arranca después. */
  private outputDeviceId = '';
  private node: AudioWorkletNode | null = null;
  private pending: ToKernel[] = [];
  private loadedSamples = new Set<string>();
  /** Duración real de cada sample ya decodificado (segundos). */
  private sampleDurations = new Map<string, number>();
  /** Solo digest y duración confirmados; los WAV no se retienen en la caché. */
  private sampleDigests = new Map<string, string>();
  private sampleLoads = new Map<string, SampleLoad>();
  private sampleLoadEpoch = 0;
  /**
   * El audio de los samples que ESTIRA o TRANSPONE algún clip, tal como lo
   * tiene el kernel (mismas muestras, mismos ataques), para calcular aquí los
   * planes de time-stretch (`render/stretch-plan.ts`) en vez de que el kernel
   * busque cada empalme WSOLA dentro de `process()`. Solo esos: el resto no
   * se retiene, y se sueltan en cuanto ningún clip los estira
   * (`render/stretch-sources.ts`). Si un clip pasa a estirarse después de
   * decodificar su sample, el audio se trae del kernel a trozos.
   */
  private stretchSources: StretchSourceStore = new StretchSourceStore(
    (sampleId, token, from, frames) => this.send({ type: 'stretchSourceRead', sampleId, token, from, frames }),
    (sampleId) => this.stretchPlanner.forgetSample(sampleId),
    (sampleId) => this.stretchPlanner.sourceReady(sampleId),
  );
  // Los dos trabajan a trozos con `scheduleUnthrottled` y no con
  // `setTimeout`: minimizada, la ventana estrangula los temporizadores a uno
  // por segundo, y Orbit tiene que seguir trabajando minimizado (00-H6).
  private stretchPlanner = new StretchPlanner(
    (id) => this.stretchSources.get(id),
    (plan) => this.send({ type: 'stretchPlan', plan }),
    scheduleUnthrottled,
  );
  /** Las IR del Convolver, fuera del hilo de audio (02-H1, `render/convolver-ir.ts`). */
  private convolverIr = new ConvolverIrBuilder(
    (reply, transfer) => this.send(reply, transfer),
    scheduleUnthrottled,
  );
  /**
   * Arranque en vuelo. `init()` tarda dos `await` en asignar `this.ctx`, así que
   * dos llamadas casi a la vez (el pointerdown que despierta el audio y el click
   * que da al play en el primer arranque) veían ambas `ctx === null` y creaban
   * DOS AudioContext + dos worklets; el que quedaba en `this.node` recibía los
   * mensajes y el otro sonaba de fantasma para siempre. Memoizar la promesa hace
   * que la segunda llamada espere a la primera.
   */
  private initPromise: Promise<void> | null = null;

  playMode: PlayMode = { mode: 'song' };
  /**
   * Por dónde pasa la salida antes de llegar al aparato. Se pone antes de
   * `init()`. La app lo deja en null: directo. La web pone aquí su volumen y
   * sus fundidos, que son de la página y no deben viajar en el `.orbit`.
   */
  output: ((ctx: AudioContext) => AudioNode) | null = null;
  onMeters: ((frame: MeterFrame) => void) | null = null;
  /**
   * Audio grabado de las rutas de entrada, cuando hay más de una. Va por su
   * propio gancho y no dentro de `onMeters` porque quien graba varias entradas
   * a la vez (el grabador) no es quien pinta los medidores: el camino de
   * siempre —una toma, un micro— sigue viajando en el frame, intacto.
   */
  onInputCaptures: ((captures: InputCaptureChunk[]) => void) | null = null;
  lastMeters: MeterFrame | null = null;

  get ready(): boolean {
    return this.node !== null;
  }

  get sampleRate(): number {
    return this.ctx?.sampleRate ?? 44100;
  }

  /**
   * El AudioContext de la app (null hasta el primer gesto del usuario). Lo
   * necesita quien tenga que sacar audio que NO pasa por el kernel — hoy, el
   * master que llega de otro por la sala.
   */
  get audioContext(): AudioContext | null {
    return this.ctx;
  }

  /** Idempotente; llamar tras un gesto del usuario (autoplay policy). */
  init(): Promise<void> {
    if (this.ctx) {
      return this.ctx.state === 'suspended' ? this.ctx.resume() : Promise.resolve();
    }
    // Un solo arranque en vuelo (ver initPromise). Si falla, se limpia para
    // poder reintentar; si no, quedaría una promesa rechazada cacheada.
    if (!this.initPromise) {
      this.initPromise = this.doInit().catch((err) => {
        this.initPromise = null;
        throw err;
      });
    }
    return this.initPromise;
  }

  private async doInit(): Promise<void> {
    const ctx = new AudioContext({ latencyHint: 'interactive' });
    // La salida elegida antes de arrancar el audio (Ajustes la recuerda): si
    // el aparato ya no está, se queda la del sistema en vez de no sonar.
    if (this.outputDeviceId) await setSink(ctx, this.outputDeviceId).catch(() => undefined);
    await ctx.audioWorklet.addModule(workletUrl);
    // El nodo tiene UNA entrada: por ahí entra el micro cuando se monitoriza.
    // `explicit` + 2 canales para que un micro mono llegue a los dos lados en
    // vez de quedarse pegado a la izquierda.
    const node = new AudioWorkletNode(ctx, KERNEL_NAME, {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [2],
      channelCount: 2,
      channelCountMode: 'explicit',
      channelInterpretation: 'speakers',
    });

    node.port.onmessage = (e: MessageEvent<FromKernel>) => {
      const msg = e.data;
      if (msg.type === 'meters') {
        this.lastMeters = msg.frame;
        // Antes que los medidores: si una toma multicanal está en marcha, sus
        // paquetes no pueden depender de que la UI llegue a repintar.
        if (msg.frame.inputCaptures) this.onInputCaptures?.(msg.frame.inputCaptures);
        this.onMeters?.(msg.frame);
      } else if (msg.type === 'stretchRequest') {
        // El kernel dice qué planes de stretch le faltan; se calculan a
        // trozos en este hilo y vuelven por `stretchPlan`.
        this.stretchPlanner.request(msg.items);
      } else if (msg.type === 'stretchSourceChunk') {
        this.stretchSources.chunk(msg.chunk);
      } else if (msg.type === 'convolverIrRequest') {
        this.convolverIr.request(msg.items);
      }
    };
    node.connect(this.output?.(ctx) ?? ctx.destination);
    this.ctx = ctx;
    this.node = node;
    for (const m of this.pending) this.send(m);
    this.pending = [];
  }

  /**
   * Por dónde sale el audio ('' = el dispositivo del sistema). Usa
   * `AudioContext.setSinkId` (Chromium 110+). Resuelve `false` si este runtime
   * no sabe cambiar la salida; lanza si el aparato rechaza la apertura.
   */
  async setOutputDevice(deviceId: string): Promise<boolean> {
    if (!this.ctx) {
      this.outputDeviceId = deviceId;
      return outputDeviceSupported();
    }
    if (!hasSetSink(this.ctx)) return false;
    await setSink(this.ctx, deviceId);
    this.outputDeviceId = deviceId;
    return true;
  }

  /** La salida elegida ('' = la del sistema). */
  get outputDevice(): string {
    return this.outputDeviceId;
  }

  /**
   * Retardo de lo que se oye respecto a lo que entra al grafo, en segundos
   * (`baseLatency` + `outputLatency`), o null sin audio arrancado. Es lo que
   * se suma al cantar con el monitor puesto.
   */
  outputLatencySeconds(): number | null {
    const ctx = this.ctx;
    if (!ctx) return null;
    const out = (ctx as AudioContext & { outputLatency?: number }).outputLatency;
    return (ctx.baseLatency || 0) + (typeof out === 'number' && Number.isFinite(out) ? out : 0);
  }

  /**
   * Latencia de la MEZCLA en segundos: lo que la compensación de latencia de
   * inserts (PDC) retrasa todo lo que suena respecto al timeline cuando hay un
   * Autotune o un limitador en el proyecto (0 si no). Sale del último cuadro de
   * medidores (`MeterFrame.mixLatency`, en muestras), así que se actualiza
   * cada ~46 ms. Para alinear una toma: lo que se oía al grabar llegaba
   * `outputLatencySeconds() + mixLatencySeconds()` tarde.
   */
  mixLatencySeconds(): number {
    const samples = this.lastMeters?.mixLatency ?? 0;
    return samples > 0 ? samples / this.sampleRate : 0;
  }

  send(msg: ToKernel, transfer: Transferable[] = []): void {
    if (this.node) this.node.port.postMessage(msg, transfer);
    else this.pending.push(msg);
  }

  /** Compila y envía el proyecto entero (llamar en cada cambio del store). */
  syncProject(project: Project): void {
    const compiled = compileProject(project, this.playMode);
    this.stretchSources.setNeeded(stretchedSampleIds(compiled));
    const packed = packForKernel(compiled);
    this.send({ type: 'snapshot', project: packed.project }, packed.transfer);
  }

  /**
   * Cambio CUANTIZADO (vista Live): compila `play` y lo pone en cola; el
   * kernel lo aplica justo al cerrar el loop actual. No toca this.playMode —
   * la UI lo actualiza cuando detecta el salto de posición.
   */
  queueSnapshot(project: Project, play: PlayMode): void {
    const compiled = compileProject(project, play);
    this.stretchSources.setNeeded(stretchedSampleIds(compiled), true);
    const packed = packForKernel(compiled);
    this.send({ type: 'queueSnapshot', project: packed.project }, packed.transfer);
  }

  /** Registra (o actualiza) un plugin JS de usuario en el kernel. */
  registerPlugin(pluginId: string, code: string): void {
    this.send({ type: 'registerPlugin', pluginId, code });
  }

  /**
   * Registra (o actualiza) un plugin JS de INSTRUMENTO: el archivo declara
   * `createInstrument(sampleRate)` y un canal lo usa por su id. El kernel se
   * queda con las fábricas que traiga el módulo, así que un archivo que
   * exporte las dos (efecto + instrumento) vale para ambos sitios.
   */
  registerInstrument(pluginId: string, code: string): void {
    this.send({ type: 'registerInstrument', pluginId, code });
  }

  play(fromBeat = 0): void {
    this.send({ type: 'play', fromBeat });
  }

  stop(): void {
    this.send({ type: 'stop' });
  }

  seek(beat: number): void {
    this.send({ type: 'seek', beat });
  }

  setLoop(start: number, end: number, enabled: boolean): void {
    this.send({ type: 'setLoop', start, end, enabled });
  }

  setMetronome(enabled: boolean): void {
    this.send({ type: 'setMetronome', enabled });
  }

  /**
   * Cuenta atrás con el transporte parado: `beats` clics al tempo actual y, si
   * viene `playFrom`, el transporte entra solo justo después del último — en el
   * sample exacto, no cuando despierte un temporizador de la UI.
   */
  countIn(beats: number, beatsPerBar: number, playFrom?: number, beatUnit = 1): void {
    this.send({
      type: 'countIn',
      beats,
      beatsPerBar,
      beatUnit,
      ...(playFrom === undefined ? null : { playFrom }),
    });
  }

  cancelCountIn(): void {
    this.send({ type: 'cancelCountIn' });
  }

  /**
   * Entrada en vivo. `listening` mide el nivel (para ajustar ganancia sin
   * oírse); `monitor` además la mete en la pista, antes de sus inserts.
   */
  setLiveInput(listening: boolean, monitor: boolean, trackIndex: number, gain = 1): void {
    this.send({ type: 'setLiveInput', listening, monitor, trackIndex, gain });
  }

  /**
   * Reparto de la entrada por canal FÍSICO: qué entrada del aparato va a qué
   * pista. Lista vacía = la de siempre (el par 1-2 a la pista de
   * `setLiveInput`).
   */
  setInputRoutes(routes: readonly CompiledInputRoute[]): void {
    this.send({ type: 'setInputRoutes', routes });
  }

  /**
   * Guarda la entrada EN CRUDO: mientras está activo, el audio del micro llega
   * en `inputCaptureL/R` de cada frame de medidores. Es la grabación de voz
   * sin códec de por medio.
   *
   * `routes` elige QUÉ rutas se graban (por índice del último
   * `setInputRoutes`); sin lista, la primera — que sin enrutado declarado es
   * la implícita, o sea la grabación de un micro de toda la vida. Con varias,
   * el audio de cada una llega por `onInputCaptures`.
   */
  setInputCapture(enabled: boolean, routes?: readonly number[]): void {
    this.send({
      type: 'setInputCapture',
      enabled,
      ...(routes && routes.length > 0 ? { routes } : null),
    });
  }


  /**
   * Conecta una fuente de audio a la entrada del kernel (el micro, o la
   * interfaz entera). Devuelve el nodo de origen para poder desconectarlo;
   * null si el audio no arrancó.
   *
   * `channelCount` son las entradas REALES del aparato abierto (de
   * `MediaStreamTrack.getSettings()`). El nodo se ensancha para dejarlas pasar
   * todas: sin esto el grafo mezcla la interfaz de ocho a los dos canales del
   * nodo y los canales 3..8 se pierden ANTES de que nadie pueda elegirlos —
   * que es exactamente el motivo de que hasta ahora solo se pudiera grabar el
   * par que el sistema pusiera primero.
   *
   * Con uno o dos canales el nodo se deja como estaba (2 canales
   * interpretados como altavoces) para que un micro mono siga llegando a los
   * dos lados. A partir de tres, `discrete`: mezclar ocho entradas
   * independientes "como altavoces" las repartiría por un 7.1 imaginario en
   * vez de dejarlas donde están.
   */
  connectInput(stream: MediaStream, channelCount?: number): MediaStreamAudioSourceNode | null {
    if (!this.ctx || !this.node) return null;
    const source = this.ctx.createMediaStreamSource(stream);
    const declared = channelCount ?? source.channelCount;
    const count = Number.isFinite(declared)
      ? Math.min(MAX_INPUT_CHANNELS, Math.max(1, Math.round(declared)))
      : 2;
    if (count > 2) {
      this.node.channelCount = count;
      this.node.channelInterpretation = 'discrete';
    } else {
      // Volver a dejarlo como estaba importa: si antes hubo una interfaz de
      // ocho y ahora se abre el micro del portátil, el nodo seguiría pidiendo
      // ocho canales y rellenando seis de silencio.
      this.node.channelCount = 2;
      this.node.channelInterpretation = 'speakers';
    }
    this.node.channelCountMode = 'explicit';
    source.connect(this.node);
    return source;
  }



  /**
   * Activa/apaga el tap del Orbit Scope (evita copiar samples si está cerrado).
   * `trackIndex` elige la pista de mixer tapeada (default 0 = master).
   */
  setScope(enabled: boolean, trackIndex = 0): void {
    this.send({ type: 'setScope', enabled, trackIndex });
  }

  /**
   * Medidor de afinación (v3.20): vigila el Autotune con ese id de slot —en
   * inserts o en la entrada de una pista— y publica su historial de tono en
   * `MeterFrame.tune` (+ `tuneLatency`). `null` lo apaga. Solo uno a la vez:
   * es lo que pinta el panel abierto.
   */
  watchTune(slotId: string | null): void {
    this.send({ type: 'watchTune', slotId });
  }

  /**
   * Efectos cuyos niveles, reducción y valores vivos se quieren ver (PLG-13):
   * hasta cuatro, y el audio de uno solo. Llegan en `MeterFrame.slot…`. La lista
   * sustituye a la anterior: quien tenga varias ventanas las junta antes.
   */
  watchSlots(slots: readonly SlotWatch[]): void {
    this.send({ type: 'watchSlots', slots });
  }

  /**
   * Perilla de un efecto de ENTRADA sin recompilar (todas sus instancias por
   * ruta). El modelo se sigue cambiando por el bus (`setInputEffectParam`).
   */
  inputEffectParam(trackIndex: number, slotIndex: number, key: string, value: number): void {
    this.send({ type: 'inputEffectParam', trackIndex, slotIndex, key, value });
  }

  /** Encender/apagar y dry/wet de un efecto de ENTRADA sin recompilar. */
  inputEffectState(trackIndex: number, slotIndex: number, enabled: boolean, mix: number): void {
    this.send({ type: 'inputEffectState', trackIndex, slotIndex, enabled, mix });
  }

  /**
   * Graba la salida post-fader de una pista de mixer: mientras está activo, el
   * audio llega en `captureL`/`captureR` de cada frame de medidores.
   */
  setTrackCapture(trackIndex: number, enabled: boolean): void {
    this.send({ type: 'setTrackCapture', trackIndex, enabled });
  }

  previewNote(channelIndex: number, key: number, on: boolean): void {
    this.send({ type: 'previewNote', channelIndex, key, on });
  }

  /**
   * Dobla el tono del canal, en semitonos. Afecta a lo que ya está sonando y
   * a lo que suene después, hasta que se devuelva a 0.
   */
  pitchBend(channelIndex: number, semitones: number): void {
    this.send({ type: 'pitchBend', channelIndex, semitones });
  }

  /**
   * Decodifica y sube el contenido vigente de un ID. Dos consumidores de los
   * mismos bytes comparten la carga; otro contenido sustituye el pendiente.
   * Devuelve su duración REAL, también si ya estaba subido: quien coloca un
   * clip la necesita, y devolver 0 la segunda vez obligaba a inventársela.
   */
  async loadSample(
    sampleId: string,
    data: ArrayBuffer,
    isCurrent: () => boolean = () => true,
  ): Promise<{ duration: number }> {
    // Capturado antes de init/hash/decode. La copia que se identifica es la
    // misma que se decodifica aunque el caller modifique su ArrayBuffer.
    const epoch = this.sampleLoadEpoch;
    if (!isCurrent()) throw new SampleLoadCancelledError();
    const bytes = new Uint8Array(data);
    let request = this.sampleLoads.get(sampleId);
    if (!request || request.obsolete || request.epoch !== epoch ||
        ![...request.consumers].some((current) => current()) || !sameBytes(request.bytes, bytes)) {
      if (request) request.obsolete = true;
      request = { epoch, bytes: bytes.slice(), consumers: new Set(), obsolete: false, promise: null };
      this.sampleLoads.set(sampleId, request);
    }
    const consumer = () => isCurrent();
    request.consumers.add(consumer);
    request.promise ??= this.decodeSample(sampleId, request);
    try {
      const result = await request.promise;
      if (request.obsolete || epoch !== this.sampleLoadEpoch || !isCurrent()) throw new SampleLoadCancelledError();
      return result;
    } catch (error) {
      if (request.obsolete || epoch !== this.sampleLoadEpoch || !isCurrent()) throw new SampleLoadCancelledError();
      throw error;
    } finally {
      request.consumers.delete(consumer);
      if (request.consumers.size === 0 && this.sampleLoads.get(sampleId) === request) this.sampleLoads.delete(sampleId);
    }
  }

  private async decodeSample(sampleId: string, request: SampleLoad): Promise<{ duration: number }> {
    const check = () => {
      if (request.obsolete || request.epoch !== this.sampleLoadEpoch ||
          this.sampleLoads.get(sampleId) !== request || ![...request.consumers].some((current) => current())) {
        throw new SampleLoadCancelledError();
      }
    };
    if (!this.ctx) await this.init();
    check();
    const ctx = this.ctx!;
    const digest = await sampleDigest(request.bytes);
    check();
    const known = this.sampleDurations.get(sampleId);
    if (digest !== null && digest === this.sampleDigests.get(sampleId) && known !== undefined) return { duration: known };
    const decoded = await ctx.decodeAudioData(request.bytes.buffer.slice(0));
    check();
    const left = decoded.getChannelData(0).slice();
    const right = (decoded.numberOfChannels > 1
      ? decoded.getChannelData(1)
      : decoded.getChannelData(0)
    ).slice();
    // Los ataques para el time-stretch se miden AQUÍ, en el hilo de la UI, y
    // viajan hechos: si no vienen, el kernel los calcula al recibir el
    // mensaje, y eso son unos 9 ms de un tema de 3 minutos robados al hilo de
    // audio justo cuando el usuario suelta un loop con la canción sonando.
    const transients = stretchTransients(left, right, decoded.sampleRate);
    this.keepStretchSource(sampleId, decoded, transients.slice());
    this.send(
      { type: 'loadSample', sampleId, left, right, sampleRate: decoded.sampleRate, transients },
      [left.buffer, right.buffer, transients.buffer],
    );
    this.loadedSamples.add(sampleId);
    this.sampleDurations.set(sampleId, decoded.duration);
    if (digest !== null) this.sampleDigests.set(sampleId, digest);
    else this.sampleDigests.delete(sampleId);
    return { duration: decoded.duration };
  }

  /**
   * Entrega a `StretchSourceStore` el audio recién decodificado de
   * `sampleId`: lo retiene SOLO si algún clip lo estira o transpone, y en
   * cualquier caso olvida lo calculado con el audio anterior de ese id (un
   * plan suyo no puede llegar después). Se llama ANTES de mandar el sample al
   * kernel: los ataques llegan copiados, los originales viajan transferidos.
   */
  private keepStretchSource(sampleId: string, decoded: AudioBuffer, transients: Float64Array): void {
    this.stretchSources.decoded(sampleId, {
      left: decoded.getChannelData(0),
      right: decoded.numberOfChannels > 1 ? decoded.getChannelData(1) : decoded.getChannelData(0),
      rate: decoded.sampleRate,
      transients,
    });
  }

  /** Retira cargas pendientes al cambiar de proyecto; no corta voces ya enviadas. */
  invalidateSampleLoads(): void {
    this.sampleLoadEpoch++;
    for (const request of this.sampleLoads.values()) request.obsolete = true;
    this.sampleLoads.clear();
  }

  previewSample(sampleId: string, gain = 0.9, fit?: PreviewFit): void {
    this.stretchSources.setPreview(fit ? sampleId : null);
    this.send({ type: 'previewSample', sampleId, gain, ...(fit ? { fit } : null) });
  }

  /** Calla la escucha: un loop en bucle no se acaba solo. */
  stopPreviewSample(): void {
    this.stretchSources.setPreview(null);
    this.send({ type: 'stopPreviewSample' });
  }

  /**
   * Olvida lo que ya no hace falta: `keep` es la lista COMPLETA de samples que
   * siguen en uso (sale de `sampleKeepSet`), y todo lo demás sale de la caché.
   *
   * Es la mitad de arriba de la recolección — la de abajo es el mensaje
   * `collectSamples`, que suelta el audio en el worklet. Las dos van juntas y
   * por el mismo motivo que documenta `dispose()`: `loadSample` devuelve la
   * duración cacheada SIN volver a subir el audio, así que soltar el buffer en
   * el kernel sin olvidarlo aquí dejaría al sampler y a los clips pidiendo un
   * sample que ya no está, y sonando a nada.
   *
   * De ahí la asimetría que conviene tener presente al tocar esto: olvidar de
   * MÁS es inofensivo (se vuelve a leer y a subir), olvidar de MENOS deja mudo.
   */
  keepOnlySamples(keep: readonly string[]): void {
    const alive = new Set(keep);
    for (const id of [...this.loadedSamples]) if (!alive.has(id)) this.loadedSamples.delete(id);
    for (const id of [...this.sampleDurations.keys()]) {
      if (!alive.has(id)) this.sampleDurations.delete(id);
    }
    for (const id of this.sampleDigests.keys()) if (!alive.has(id)) this.sampleDigests.delete(id);
    for (const id of this.stretchSources.retained) if (!alive.has(id)) this.stretchSources.forget(id);
    for (const [id, request] of this.sampleLoads) {
      if (!alive.has(id)) { request.obsolete = true; this.sampleLoads.delete(id); }
    }
  }

  async dispose(): Promise<void> {
    this.invalidateSampleLoads();
    this.node?.disconnect();
    this.node = null;
    await this.ctx?.close();
    this.ctx = null;
    // Sin esto, tras dispose()+init() `loadSample` devolvía la duración cacheada
    // sin re-subir el audio al kernel NUEVO → samplers y clips mudos.
    this.initPromise = null;
    this.loadedSamples.clear();
    this.sampleDurations.clear();
    this.sampleDigests.clear();
    this.stretchSources.clear();
    this.stretchPlanner.clear();
    this.convolverIr.clear();
    this.pending = [];
  }
}

type SinkContext = AudioContext & { setSinkId: (id: string) => Promise<void> };

function hasSetSink(ctx: AudioContext): ctx is SinkContext {
  return typeof (ctx as Partial<SinkContext>).setSinkId === 'function';
}

function setSink(ctx: AudioContext, deviceId: string): Promise<void> {
  return hasSetSink(ctx) ? ctx.setSinkId(deviceId) : Promise.resolve();
}

/** ¿Este runtime sabe elegir el dispositivo de salida? */
export function outputDeviceSupported(): boolean {
  return typeof AudioContext !== 'undefined' && 'setSinkId' in AudioContext.prototype;
}
