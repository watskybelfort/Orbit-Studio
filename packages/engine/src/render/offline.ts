/**
 * Render offline: el MISMO KernelCore que suena en vivo, en un bucle puro.
 * Determinista (misma entrada → mismos samples) y más rápido que tiempo real.
 * Corre en Node (export CLI/tests) y en el navegador (Web Worker o directo).
 */

import { hearsNotes, isDynamics } from '@orbit/core';
import { KernelCore, MAX_BLOCK } from '../kernel-core';
import type {
  CompiledChannel,
  CompiledEffect,
  CompiledMixerTrack,
  CompiledParamTarget,
  CompiledProject,
} from '../protocol';
import type { SampleData } from '../dsp/voices';
import { serveStretchRequests } from './stretch-plan';

export interface RenderOptions {
  sampleRate?: number;
  /** Cola de reverb/delay tras el final, en segundos. */
  tailSeconds?: number;
  samples?: Map<string, SampleData>;
  /** Plugins JS de usuario (pluginId → código fuente) usados por el proyecto. */
  plugins?: Map<string, string>;
  /**
   * Renderiza solo un tramo del timeline (consolidar un clip, por ejemplo).
   * Automatización y LFOs se derivan de la posición, así que arrancar en
   * `startBeat` da EXACTAMENTE lo mismo que renderizar todo y recortar; lo
   * único que no viaja es la cola de lo que sonaba antes del tramo.
   */
  startBeat?: number;
  endBeat?: number;
  onProgress?: (fraction: number) => void;
  /**
   * Punto de comprobación de cancelación DENTRO del render, no solo entre
   * pistas. Se lee con la MISMA cadencia que `onProgress` (cada 64 bloques,
   * ver el bucle de abajo) para no añadir coste al bucle caliente: es la
   * comprobación de `onProgress` la que ya paga el `written % ... === 0`, así
   * que colgar `isCancelled` del mismo `if` no cuesta un branch más por
   * bloque, solo uno más cada ~8192 muestras (~186 ms a 44,1 kHz). Sin esto,
   * cancelar un export solo podía cortar ENTRE pistas (`renderStems` en
   * `run-export.ts`): para una sola pista de una canción larga, eso no basta
   * — el usuario espera esa pista entera igual.
   *
   * No sirve para el worker (una función no sobrevive un `postMessage`): ahí
   * la cancelación de verdad la hace `cancelActiveRenderWorker` tirando el
   * worker entero (ver `packages/ui/src/export/render-in-worker.ts`), que
   * además es gratis en el bucle caliente porque no comprueba nada dentro.
   * Este flag es el mecanismo para Node/tests (sin `Worker`) y para quien
   * llame a `renderProject`/`renderStems` directo.
   */
  isCancelled?: () => boolean;
}

/** Señal de que un render se cortó porque lo pidió quien llama, no un fallo del DSP. */
export class RenderCancelledError extends Error {
  constructor() {
    super('Render cancelado.');
    this.name = 'RenderCancelledError';
  }
}

export interface RenderResult {
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
}

const HARD_CAP_SECONDS = 60 * 20;

/** Alcanzar el presupuesto nunca convierte un fragmento en un render completo. */
export class RenderLimitError extends Error {
  constructor(seconds: number) {
    super(`El render superó el límite de ${Math.round(seconds)} segundos sin terminar la música y su cola. ` +
      'Exporta una selección más corta. No se ha generado un render completo.');
    this.name = 'RenderLimitError';
  }
}

/**
 * Copia lo ÚNICO que el kernel ESCRIBE del proyecto compilado: los params de
 * canal y de efecto, los faders y el EQ (ahí es donde aterrizan la
 * automatización y los LFOs).
 *
 * Sin esto, un render deja el compilado tocado y el siguiente arranca de otro
 * estado: renderizar la mezcla y luego cada stem con el MISMO compilado —que es
 * exactamente lo que hace el export— daba stems que no cuadraban con la mezcla,
 * y pedir dos veces el mismo stem daba dos archivos distintos. Medido: 39 039
 * muestras distintas entre dos renders del mismo stem, y `volume` derivando
 * 0.78 → 0.7654 tras cuatro renders.
 */
function isolate(p: CompiledProject): CompiledProject {
  return {
    ...p,
    channels: p.channels.map((c) => ({
      ...c,
      params: { ...c.params },
      ...(c.fx ? { fx: c.fx.map((s) => (s ? { ...s, params: { ...s.params } } : null)) } : null),
    })),
    mixer: p.mixer.map((t) => {
      const track = {
        ...t,
        slots: t.slots.map((s) => (s ? { ...s, params: { ...s.params } } : null)),
        sends: t.sends.map((s) => ({ ...s })),
      };
      // Los efectos de ENTRADA se aplican al grabar, no al reproducir
      // (`docs/AUTOTUNE.md` §3.2): un render no los lleva ni los instancia.
      delete track.inputSlots;
      return track;
    }),
  };
}

export function renderProject(
  fullProject: CompiledProject,
  opts: RenderOptions = {},
): RenderResult {
  const sr = opts.sampleRate ?? 44100;
  const tail = opts.tailSeconds ?? 2;
  const core = new KernelCore(sr);

  // El kernel para cuando la posición alcanza lengthBeats: acortar el timeline
  // es lo que define el final del tramo.
  const startBeat = Math.max(0, opts.startBeat ?? 0);
  const project =
    opts.endBeat !== undefined && opts.endBeat < fullProject.lengthBeats
      ? { ...fullProject, lengthBeats: Math.max(startBeat + 1e-6, opts.endBeat) }
      : fullProject;

  if (opts.samples) {
    for (const [id, s] of opts.samples) {
      core.handleMessage({
        type: 'loadSample',
        sampleId: id,
        left: s.left,
        right: s.right,
        sampleRate: s.rate,
      });
    }
  }
  if (opts.plugins) {
    for (const [id, code] of opts.plugins) {
      core.handleMessage({ type: 'registerPlugin', pluginId: id, code });
    }
  }
  core.handleMessage({ type: 'snapshot', project: isolate(project) });
  // Los arranques de grain de los clips estirados, servidos antes del primer
  // bloque: el render usa el MISMO plan que el vivo recibe del hilo de la UI.
  // No es por velocidad (aquí da igual quién busque los empalmes) sino para
  // que el golden —grabado con el cálculo en línea— vigile también el plan.
  serveStretchRequests(core, (id) => core.stretchSource(id));
  core.handleMessage({ type: 'setLoop', start: 0, end: project.lengthBeats, enabled: false });
  core.handleMessage({ type: 'play', fromBeat: startBeat });

  // El tempo del beat 0 no vale para estimar cuánto dura esto: un marcador
  // puede bajarlo a mitad de canción y entonces el tope corta el render antes
  // de que se acabe la música (medido: 42 s amputados en un 120 → 30 BPM).
  let slowest = project.tempo;
  for (const t of project.tempoMap ?? []) if (t.tempo > 0 && t.tempo < slowest) slowest = t.tempo;
  const estSeconds =
    (Math.max(0, project.lengthBeats - startBeat) * 60) / Math.max(1, slowest) + tail;
  const capSamples = Math.ceil(Math.min(HARD_CAP_SECONDS, estSeconds * 3 + 10) * sr);
  const chunks: Float32Array[] = [];
  const chunksR: Float32Array[] = [];
  const blockL = new Float32Array(MAX_BLOCK);
  const blockR = new Float32Array(MAX_BLOCK);

  let written = 0;
  let tailLeft = Math.ceil(tail * sr);
  /**
   * Latencia de la mezcla con la compensación de inserts puesta (02-H3): con
   * un Autotune o un limitador, todo sale esas muestras tarde respecto al
   * timeline. Se renderizan de más y se recortan del principio, para que el
   * export quede alineado con la línea de tiempo (en FL, el beat cae en su
   * sitio). Se toma la del primer bloque: lo que haya entonces es lo que suena
   * en el arranque.
   */
  let latency = -1;
  let complete = false;
  const estTotal = Math.ceil(estSeconds * sr);

  while (written < capSamples) {
    core.process(blockL, blockR, MAX_BLOCK);
    if (latency < 0) {
      latency = core.outputLatency;
      tailLeft += latency;
    }
    chunks.push(blockL.slice());
    chunksR.push(blockR.slice());
    written += MAX_BLOCK;
    if (!core.playing) {
      tailLeft -= MAX_BLOCK;
      if (tailLeft <= 0) {
        complete = true;
        break;
      }
    }
    // Mismo guard que antes (`opts.onProgress &&`, ahora + `opts.isCancelled`):
    // sin ninguno de los dos registrado, el módulo ni se calcula — no pagar
    // nada en el caso común (bounce/consolidar, que no pasa ninguno de los dos).
    if ((opts.onProgress || opts.isCancelled) && written % (MAX_BLOCK * 64) === 0) {
      if (opts.isCancelled?.()) {
        core.dispose();
        throw new RenderCancelledError();
      }
      opts.onProgress?.(Math.min(0.99, written / estTotal));
    }
  }

  // El kernel se tira aquí, pero sus voces pueden seguir vivas (cola cortada,
  // tope duro alcanzado). Hay que soltarlas: los pools de recursos que usan
  // algunos instrumentos son de módulo, así que lo que no se devuelva se
  // pierde para el resto del proceso, no solo para este render.
  core.dispose();

  // La duración estimada también limita recursos cuando una automatización
  // alarga el tema. Ni ese presupuesto ni los veinte minutos pueden producir
  // arrays aparentemente completos: el error viaja por worker, export y bridge.
  if (!complete) throw new RenderLimitError(capSamples / sr);

  const allL = new Float32Array(written);
  const allR = new Float32Array(written);
  for (let i = 0; i < chunks.length; i++) {
    allL.set(chunks[i]!, i * MAX_BLOCK);
    allR.set(chunksR[i]!, i * MAX_BLOCK);
  }
  // Sin latencia, el array entero tal cual (lo de siempre); con ella, desde
  // la muestra en que el timeline empieza a sonar.
  const skip = Math.max(0, Math.min(written, latency));
  const left = skip > 0 ? allL.slice(skip) : allL;
  const right = skip > 0 ? allR.slice(skip) : allR;
  opts.onProgress?.(1);
  return { left, right, sampleRate: sr };
}

/**
 * Stems: un render por pista del mixer, aislando su audio pero pasando por la
 * cadena completa, menos la dinámica del Master (`withoutMasterDynamics`).
 *
 * No basta con dejar audibles la pista y el master: si la pista va ruteada a un
 * bus intermedio (routeTo) o manda a un retorno de reverb (send), esas pistas
 * también llevan su audio hasta el master. Silenciarlas dejaba el stem mudo (por
 * bus) o seco (sin la cola del send). Se mantiene audible el cierre "aguas abajo"
 * de la pista: su cadena de routeTo y los destinos de sus sends, transitivamente.
 *
 * Y también el de aguas ARRIBA, o el stem de una pista de bus —la de la carpeta
 * de batería, por ejemplo— saldría en silencio: el bus no genera nada, solo suma
 * lo que le llega. Ver `audibleTracksForStem`.
 */
export interface StemBatchResult {
  /** Stems que sí se pudieron renderizar, por índice de pista. */
  results: Map<number, RenderResult>;
  /** Pistas del lote que reventaron al renderizar, con el motivo. */
  errors: Map<number, string>;
}

/**
 * Un `try/catch` POR PISTA: si el render de una revienta (una excepción real
 * del kernel, no algo que se pueda validar antes), NO tira con ella las demás
 * pistas del mismo lote que ya se habían renderizado con éxito.
 *
 * Antes de esto, la excepción de una sola pista subía sin capturar y `renderStems`
 * entero fallaba: para un lote de `STEM_BATCH_SIZE` (ver run-export.ts) eso podía
 * perder hasta 3 stems buenos por uno malo. Con lotes más grandes que 1 —que es
 * justo lo que se pidió para no clonar `samples` una vez por pista— aislar por
 * pista dentro del lote pasa de ser un detalle a ser obligatorio.
 *
 * La decisión de qué hacer con el resto del export es de quien llama a esto
 * (run-export.ts): aquí solo se garantiza no perder lo que ya salió bien. Ver
 * `errors` para el motivo de cada pista que faltó — el llamante decide si eso
 * es aviso o excepción, pero nunca borra un `Map` entero por una sola entrada.
 *
 * Cancelación (`opts.isCancelled`): se comprueba ANTES de cada pista del lote
 * —parada entre pistas, barata— y si `renderProject` la corta A MITAD de una
 * pista con `RenderCancelledError`, ese `break` también corta el lote ahí
 * mismo. En los dos casos se conserva `results` con lo que YA se había
 * renderizado de pistas anteriores del mismo lote (nada se descarta, nada se
 * escribe todavía: eso lo hace `run-export.ts`), y la pista cortada no entra
 * en `errors` — cancelar no es un fallo de esa pista, es que dejó de pedirse.
 */
export function renderStems(
  project: CompiledProject,
  trackIndices: number[],
  opts: RenderOptions = {},
): StemBatchResult {
  return renderBatch(trackIndices, (idx) => trackStemProject(withoutMasterDynamics(project), idx), opts);
}

/**
 * Stems POR CANAL DEL RACK: un render por canal, con sus inserts propios, la
 * cadena de su pista de mixer y todo lo que va de ahí al master (routeTo,
 * envíos y master, como el stem de pista). Los demás canales, mudos; los clips
 * de audio, fuera (no son de ningún canal).
 *
 * Existe porque el stem por pista no sirve cuando todos los canales van al
 * Master —el caso por defecto de un beat nuevo—: entonces la única pista con
 * contenido es el Master y su "stem" es la mezcla entera otra vez (C-03 del
 * crítico del 17-12-2026). Por canal, el kick, el 808 y los hats salen cada uno
 * en su archivo aunque compartan pista.
 *
 * Lo que NO puede aislar: si otro canal de la misma pista alimenta un
 * compresor sidechain de esa pista, su señal está en el camino del stem, así
 * que no se puede procesar "solo para el detector" sin que se oiga; en ese
 * caso el stem sale sin ese ducking. Un sidechain desde OTRA pista sí se
 * conserva (`keyOnly`, igual que en el stem por pista).
 *
 * El resultado va por índice de canal (`project.channels[i]`).
 */
export function renderChannelStems(
  project: CompiledProject,
  channelIndices: number[],
  opts: RenderOptions = {},
): StemBatchResult {
  return renderBatch(channelIndices, (idx) => channelStemProject(withoutMasterDynamics(project), idx), opts);
}

/**
 * El limitador o el compresor del Master responden a la mezcla entera. Con una pista sola harían otra cosa —nada, o
 * subirla—, y los stems sumados ya no daban el balance: hasta 14 dB fuera en un reggaetón. Sin ellos, la suma es la
 * mezcla antes de esa dinámica, y quien mezcle los stems pone la suya.
 */
export function withoutMasterDynamics(project: CompiledProject): CompiledProject {
  const master = project.mixer[0];
  if (!master?.slots.some((s) => s?.enabled && isDynamics(s.kind))) return project;
  const slots = master.slots.map((s) => (s && isDynamics(s.kind) ? { ...s, enabled: false } : s));
  return { ...project, mixer: project.mixer.map((t, i) => (i === 0 ? { ...t, slots } : t)) };
}

function renderBatch(
  indices: number[],
  build: (idx: number) => CompiledProject,
  opts: RenderOptions,
): StemBatchResult {
  const results = new Map<number, RenderResult>();
  const errors = new Map<number, string>();
  for (const idx of indices) {
    if (opts.isCancelled?.()) break;
    try {
      results.set(idx, renderProject(build(idx), opts));
    } catch (e) {
      if (e instanceof RenderCancelledError) break;
      // `renderProject` puede reventar a mitad de render (tras haber llamado ya
      // a `opts.onProgress` con fracciones intermedias) sin llegar nunca a su
      // `onProgress(1)` de cierre incondicional. `trackStemProgress` (en
      // packages/ui/src/export/stem-progress.ts) numera las pistas siguientes
      // contando esos cierres: sin este `onProgress(1)` sintético aquí, la
      // pista rota se queda "abierta" para siempre y el resto del lote se
      // anuncia con el índice corrido en uno.
      opts.onProgress?.(1);
      errors.set(idx, e instanceof Error ? e.message : String(e));
    }
  }
  return { results, errors };
}

/** La pista a la que de verdad va un canal o un clip: el kernel acota igual. */
function trackOf(project: CompiledProject, mixerTrack: number): number {
  return Math.min(project.mixer.length - 1, Math.max(0, mixerTrack));
}

/**
 * El proyecto que se renderiza para el stem de la pista `idx`: las pistas
 * fuera de `audibleTracksForStem` mudas (o `keyOnly` si alimentan un
 * sidechain), y además PODADO: los canales y clips de audio que van a una
 * pista que no suena ni alimenta un detector no se sintetizan.
 *
 * Antes solo se silenciaban las pistas, y cada stem sintetizaba el proyecto
 * ENTERO —voces, inserts de canal, clips estirados— para tirarlo a cero en la
 * pista muda: 6 stems de un trap de 97 s, 250 s de render; podado, 46 s
 * (5,4×; auditoría 2026-12-17, 02-H6). La poda es exactamente la del solo de
 * la app (`compile.ts`, `channel.audible &&= soloSources…`), así que el stem
 * suena como la pista en solo dentro de Orbit.
 *
 * Eso tiene una consecuencia que se acepta a sabiendas: el robo de voces es
 * global (`MAX_VOICES`) y el pool de cuerdas de Prisma es de módulo, así que
 * con todo sonando un canal puede perder voces por culpa de los demás. El
 * stem podado no las pierde: es más fiel a la pista en solo, y puede no ser
 * idéntico bit a bit a "lo que esa pista aportaba a la mezcla" cuando la
 * mezcla saturaba la polifonía.
 */
export function trackStemProject(project: CompiledProject, idx: number): CompiledProject {
  const keep = audibleTracksForStem(project, idx);
  const keys = sidechainKeysFor(project, keep);
  const mixer = project.mixer.map((t, i) => ({
    ...t,
    slots: t.slots.map((s) => (s ? { ...s, params: { ...s.params } } : null)),
    sends: t.sends.map((s) => ({ ...s })),
    audible: keep.has(i) ? t.audible : false,
    ...(!keep.has(i) && keys.has(i) ? { keyOnly: true } : null),
  }));
  const sounding = new Set<number>([...keep, ...keys]);
  const channels = project.channels.map((ch) =>
    sounding.has(trackOf(project, ch.mixerTrack)) ? ch : { ...ch, audible: false },
  );
  keepMidiSources(project, channels, mixer, null);
  return {
    ...project,
    channels,
    mixer,
    audioClips: project.audioClips.filter((c) => sounding.has(trackOf(project, c.mixerTrack))),
  };
}

/**
 * El proyecto que se renderiza para el stem del canal `chIndex` (ver
 * `renderChannelStems`): su pista y lo que hay aguas abajo de ella, audibles;
 * las pistas que alimentan un sidechain de ese camino (o de los inserts del
 * canal), `keyOnly` con sus canales y clips; todo lo demás, mudo y podado.
 */
export function channelStemProject(project: CompiledProject, chIndex: number): CompiledProject {
  const target = project.channels[chIndex];
  if (!target) throw new Error(`No hay canal ${chIndex} en el proyecto.`);
  const track = trackOf(project, target.mixerTrack);
  const keep = downstreamTracks(project, track);
  const keys = new Set<number>();
  for (const i of keep) {
    for (const s of project.mixer[i]?.slots ?? []) {
      if (s?.sidechainSource !== undefined) keys.add(s.sidechainSource);
    }
  }
  for (const s of target.fx ?? []) if (s?.sidechainSource !== undefined) keys.add(s.sidechainSource);
  // Un detector alimentado desde el propio camino del stem no se puede separar
  // de lo que suena (ver el comentario de `renderChannelStems`).
  for (const i of keep) keys.delete(i);

  const mixer = project.mixer.map((t, i) => ({
    ...t,
    slots: t.slots.map((s) => (s ? { ...s, params: { ...s.params } } : null)),
    sends: t.sends.map((s) => ({ ...s })),
    audible: keep.has(i) ? t.audible : false,
    ...(keys.has(i) ? { keyOnly: true } : null),
  }));
  const channels = project.channels.map((ch, i) =>
    i === chIndex || keys.has(trackOf(project, ch.mixerTrack)) ? ch : { ...ch, audible: false },
  );
  const silenced = keepMidiSources(project, channels, mixer, keep);
  return {
    ...project,
    channels,
    mixer,
    audioClips: project.audioClips.filter((c) => keys.has(trackOf(project, c.mixerTrack))),
    automation: project.automation.filter((a) => !silencesVolume(a.target, silenced)),
    lfos: project.lfos.filter((l) => !silencesVolume(l.target, silenced)),
  };
}

function silencesVolume(target: CompiledParamTarget, silenced: ReadonlySet<number>): boolean {
  return target.scope === 'channelMix' && target.key === 'volume' && silenced.has(target.channelIndex);
}

/**
 * Un Autotune en modo MIDI afina hacia las notas VIVAS de su canal fuente, y
 * un canal mudo no lanza notas (`triggerRange`). Si la poda dejó muda la
 * fuente de un Autotune que sí suena en el stem, el stem saldría sin afinar.
 * A un Bombeo que dispara ese canal le pasa igual: el stem saldría sin agacharse.
 * Se le devuelve el `audible` original:
 *  - si su pista no suena en el stem, la pista muda ya lo calla;
 *  - si su pista SÍ suena (`audibleTracks`, solo en el stem por canal: dos
 *    canales en el Master), se le pone el volumen a 0 —el fader del canal va
 *    después de su cadena, así que no llega nada al bus— y se devuelve en el
 *    conjunto para quitarle la automatización de volumen, que lo reabriría.
 */
function keepMidiSources(
  project: CompiledProject,
  channels: CompiledChannel[],
  mixer: CompiledMixerTrack[],
  audibleTracks: ReadonlySet<number> | null,
): Set<number> {
  const silenced = new Set<number>();
  const sources = new Set<number>();
  const add = (slots: readonly (CompiledEffect | null)[] | undefined) => {
    for (const s of slots ?? []) {
      if (s && hearsNotes(s.kind) && s.midiSource !== undefined) sources.add(s.midiSource);
    }
  };
  mixer.forEach((t, i) => {
    if (t.audible || t.keyOnly) add(project.mixer[i]?.slots);
  });
  channels.forEach((ch) => {
    if (ch.audible) add(ch.fx);
  });
  for (const src of sources) {
    const orig = project.channels[src];
    const now = channels[src];
    if (!orig || !now || now.audible || !orig.audible) continue;
    if (audibleTracks?.has(trackOf(project, orig.mixerTrack))) {
      channels[src] = { ...orig, volume: 0 };
      silenced.add(src);
    } else {
      channels[src] = orig;
    }
  }
  return silenced;
}

/** La pista `idx`, el master y todo lo que lleva su audio hacia él (routeTo y envíos). */
function downstreamTracks(project: CompiledProject, idx: number): Set<number> {
  const keep = new Set<number>([0, idx]);
  const down = [idx];
  while (down.length > 0) {
    const t = down.pop()!;
    const track = project.mixer[t];
    if (!track) continue;
    if (track.routeTo !== null && !keep.has(track.routeTo)) {
      keep.add(track.routeTo);
      down.push(track.routeTo);
    }
    for (const send of track.sends) {
      if (!keep.has(send.target)) {
        keep.add(send.target);
        down.push(send.target);
      }
    }
  }
  return keep;
}

/**
 * Pistas que alimentan el detector de un compresor sidechain de lo que suena
 * en el stem (en sus slots de mixer o en los slots de un canal que va a ellas).
 * En el stem se procesan sin sonar (`keyOnly`): así el bajo exportado se
 * agacha con el bombo igual que en la mezcla, sin que el bombo se cuele.
 */
export function sidechainKeysFor(project: CompiledProject, keep: ReadonlySet<number>): Set<number> {
  const keys = new Set<number>();
  const add = (slots: readonly ({ sidechainSource?: number } | null)[] | undefined) => {
    for (const s of slots ?? []) if (s?.sidechainSource !== undefined) keys.add(s.sidechainSource);
  };
  project.mixer.forEach((t, i) => {
    if (keep.has(i)) add(t.slots);
  });
  for (const ch of project.channels) if (keep.has(ch.mixerTrack)) add(ch.fx);
  return keys;
}

/**
 * Pistas que deben seguir audibles para aislar el stem de `idx`: la propia, el
 * master, todo lo que transporta su audio hacia el master (aguas ABAJO: routeTo
 * + destinos de sends, transitivamente) y todo lo que desemboca en ella (aguas
 * ARRIBA). Las demás quedan mudas.
 *
 * Lo de aguas arriba es lo que hace que un BUS tenga stem. Sin ello, el stem de
 * la pista de bus de la batería salía en silencio absoluto: el bus no genera
 * nada por sí mismo y las seis pistas que lo alimentan estaban muteadas. Lo
 * mismo le pasaba a un retorno de reverb (su stem salía sin nada que reverberar)
 * y al propio Master, cuyo "stem" era solo lo que entra directo en él. Aguas
 * arriba, el stem de una pista es todo lo que suena EN esa pista, que es lo que
 * quiere decir la palabra.
 *
 * Y no rompe el aislamiento de una pista normal: de una hoja del grafo —una
 * pista de instrumento— no cuelga nada aguas arriba, así que su stem sale
 * exactamente igual que antes.
 */
export function audibleTracksForStem(project: CompiledProject, idx: number): Set<number> {
  // Aguas abajo: por dónde sale lo de `idx` camino del master.
  const keep = downstreamTracks(project, idx);

  // Aguas arriba: quién alimenta a `idx`. Se hace sobre el grafo INVERSO, que
  // se construye una vez; seguirlo desde el master traería todo el proyecto,
  // pero eso es precisamente el stem del master (la mezcla).
  const feeders = new Map<number, number[]>();
  project.mixer.forEach((track, i) => {
    const targets = new Set<number>();
    if (track.routeTo !== null) targets.add(track.routeTo);
    for (const send of track.sends) targets.add(send.target);
    targets.delete(i);
    for (const target of targets) {
      const list = feeders.get(target);
      if (list) list.push(i);
      else feeders.set(target, [i]);
    }
  });
  const up = [idx];
  const seenUp = new Set<number>([idx]);
  while (up.length > 0) {
    const t = up.pop()!;
    for (const from of feeders.get(t) ?? []) {
      if (seenUp.has(from)) continue;
      seenUp.add(from);
      keep.add(from);
      up.push(from);
    }
  }
  return keep;
}
