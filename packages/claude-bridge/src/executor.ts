/**
 * ToolExecutor: ejecuta las tools MCP contra un ProjectStore real.
 *
 * Corre en el RENDERER (browser-safe: sin Node APIs). Toda mutación pasa por
 * `store.dispatch` con origin 'claude' y etiqueta descriptiva — así cada tool
 * call es UN paso de undo, se ve al instante en la UI y queda en el historial
 * marcada como de Claude.
 *
 * render/analyze_mix/advise_mix usan el motor puro de @orbit/engine
 * (compileProject + render + analyzeMix + encodeWav). El render lo inyecta el
 * renderer (`RenderFn`, su worker) para no congelar la ventana; para guardar
 * el WAV se inyecta un `saveFile` (IPC file:save-dialog + file:write).
 */

import {
  effectLabel,
  EFFECT_PARAMS,
  INPUT_SLOTS,
  INSTRUMENT_PARAMS,
  channelSwingCommand,
  formatMpc,
  instrumentSpecs,
  MIXER_SLOTS,
  UNSET,
  printedTakeOf,
  printedTakeState,
  type EffectChain,
  SCALES,
  arpeggiate,
  chop,
  chordify,
  humanize,
  riff,
  strum,
  type ArpMode,
  type ArrangementSection,
  type RiffCharacter,
  autoMapKeymap,
  channelParamCommand,
  createChannel,
  freshInstrumentParams,
  createKeymapZone,
  createPattern,
  dbToGain,
  effectMixAt,
  freshEffectParams,
  effectSpecs,

  findParamSpec,
  hearsNotes,
  hearsSidechain,
  gainToDb,
  midiToNote,
  MAX_REPEAT_HITS,
  MAX_REPEAT_PITCH,
  newId,
  repeatOf,
  normalizeKeymap,
  noteToMidi,
  NOVA_PRESETS,
  patternInUse,
  PRISMA_PRESETS,
  prismaPresetParams,
  spreadKeymapRanges,
  spreadKeymapVelocities,
  trackOfChannel,
  type AutomationPoint,

  type Channel,
  type Clip,
  type Command,
  type EffectKind,
  type EffectSlot,
  type InstrumentKind,
  type MixerTrack,
  type Note,
  type ParamRef,
  type ParamSpec,
  type Pattern,
  type PlaylistTrack,
  type Project,
  type ProjectKey,
  type ProjectStore,
  type SampleRef,
  type VocalTuneStyle,
  VOCAL_TUNE_STYLES,
} from '@orbit/core';

import {
  analyzeMix,
  compileProject,
  encodeWav,
  neededSampleIds,
  neededPluginIds,
  renderProject,
  type CompiledProject,
  type MixAnalysis,
  type PlayMode,
  type RenderResult,
  type SampleData,
} from '@orbit/engine';
import {
  MAX_PACK_SOUNDS,
  PACK_FAMILIES,
  PACK_STYLES,
  isPackFamily,
  normalizePackKey,
  normalizePackStyle,
  PACK_STYLE_ALIASES,
  packKeys,
  type PackRequest,
} from '@orbit/sound-library';
import {
  GENRE_LABELS,
  STREAMING_LUFS,
  adviceCommands,
  adviseMix,
  formatAdvice,
  resolveMixGenre,
  type MixAdvice,
  type MixContext,
  type MixGenre,
  type TrackSlots,
} from './mix-advisor';
import {
  ToolError,
  asObject,
  describeArg,
  reqString,
  optString,
  MAX_NOTES_PER_CALL,
  MAX_STEPS_LEN,
  MAX_POINTS,
  MAX_BEATS,
  reqArray,
  reqNumber,
  boundedNumber,
  optBoundedNumber,
  optNumber,
  optBoolean,
  clamp,
  f,
} from './args';
import { ComposerTools, parseKeyRoot, parseScale, type ComposerHost } from './composer-tools';
import { VOICE_NAME, findVoiceTrack, planVoiceOverBeat } from './voice-over-beat';

/** El redoble de una nota, dicho en corto. */
function rollText(n: Note): string {
  const r = repeatOf(n);
  if (!r) return '';
  return ` · redoble de ${r.hits}${r.ramp ? `, fuerza ${f(r.ramp)}` : ''}${r.pitch ? `, tono ${f(r.pitch)}` : ''}`;
}

/** El redoble que pide una nota de `set_notes`, si lo pide. */
function noteRoll(n: Record<string, unknown>): Pick<Note, 'repeat'> {
  if (n['repeat'] === undefined || n['repeat'] === null) return {};
  const r = asObject(n['repeat']);
  const hits = Math.round(boundedNumber(r, 'hits', 1, MAX_REPEAT_HITS));
  const ramp = optBoundedNumber(r, 'ramp', -1, 1);
  const pitch = optBoundedNumber(r, 'pitch', -MAX_REPEAT_PITCH, MAX_REPEAT_PITCH);
  return hits < 2 ? {} : { repeat: { hits, ...(ramp ? { ramp } : {}), ...(pitch ? { pitch } : {}) } };
}

/** Guarda `data` con nombre sugerido y devuelve la ruta final. */
export type SaveFileFn = (suggestedName: string, data: Uint8Array) => Promise<string>;

/** El host resuelve bytes/plugins; el bridge no importa UI ni APIs del sistema. */
export interface RenderInputs {
  samples: Map<string, SampleData>;
  plugins: Map<string, string>;
}
export type ResolveRenderInputsFn = (project: Project, compiled: CompiledProject) => Promise<RenderInputs>;

/** Lo que el executor le pide a un render: el mismo subconjunto que acepta el worker. */
export interface BridgeRenderOptions extends RenderInputs {
  sampleRate: number;
  tailSeconds: number;
}

/**
 * Cómo se renderiza (`render`, `analyze_mix`, `advise_mix`). La inyecta el
 * renderer con el worker de render de la app: un tema de tres minutos son
 * ~13 s de cómputo y, en el hilo de la UI, otros tantos de ventana congelada
 * —además de ejecutar ahí el código JS de los plugins—. Sin ella (tests,
 * Node) se cae al `renderProject` directo, que da exactamente lo mismo.
 */
export type RenderFn = (compiled: CompiledProject, opts: BridgeRenderOptions) => Promise<RenderResult>;

/** Resumen de un pack recién generado (lo que el modelo necesita saber). */
export interface GeneratedPackInfo {
  slug: string;
  name: string;
  /** Sonidos escritos. */
  count: number;
  /** Carpeta donde han quedado. */
  dir: string;
  /** Duración total en segundos. */
  seconds: number;
  /** Canales sampler creados (0 si no se pidieron). */
  added: number;
}

/**
 * Genera un pack de sonidos. La inyecta el renderer (el executor no toca ni el
 * disco ni el browser), igual que `saveFile` con los WAV del render. Con
 * `addChannels`, los canales tienen que entrar con el `origin` de estas
 * opciones (el origen del historial) y en un solo paso de undo.
 */
export type GeneratePackFn = (
  request: PackRequest,
  opts: { addChannels: boolean; origin?: string; label?: string },
) => Promise<GeneratedPackInfo>;

/** Un sonido de la librería tal como lo ve el browser (fábrica o pack generado). */
export interface LibrarySound {
  /** Id del manifest, ya prefijado con su pack. Lo acepta `load_sample`. */
  id: string;
  name: string;
  /** Nombre del pack al que pertenece. */
  pack: string;
  category: string;
  subcategory?: string;
  tags: string[];
  durationSec: number;
  /** Solo en loops. */
  bpm?: number;
  /** Solo en 808s y loops. */
  keyRoot?: string;
}

/**
 * Cómo quiere el executor que el renderer despache lo que cargue.
 *
 * `origin` es lo que hace la tool deshacible por Claude y no por el usuario
 * (`undo('claude')`), y `mixerTrack` va aquí para que el ruteo salga en el
 * MISMO dispatch que los canales: la tool promete "UN solo paso de undo" y con
 * dos dispatches eran dos entradas (y la del ruteo no era ni de Claude).
 */
export interface LibraryLoadOptions {
  /** Pista de mixer a la que enrutar los canales creados, en el mismo paso. */
  mixerTrack?: number;
  /** Origen del historial para los canales creados ('claude' desde el puente). */
  origin?: string;
  /** Etiqueta legible del paso de historial. */
  label?: string;
}

/**
 * Acceso a la librería de sonidos. La inyecta el renderer por la misma razón
 * que `saveFile` y `generatePack`: el executor no lee el disco ni conoce el
 * browser, y montar un sampler es subir el WAV al motor además de despachar el
 * comando.
 */
export interface LibraryFn {
  /** Todo lo que hay en el browser: pack de fábrica + packs generados. */
  list(): Promise<LibrarySound[]>;
  /**
   * Un canal sampler por sonido, en un solo paso de undo. Devuelve los creados.
   * `opts.origin` y `opts.label` son del historial y `opts.mixerTrack` tiene que
   * aplicarse a los canales DENTRO del mismo dispatch.
   */
  load(
    ids: readonly string[],
    opts?: LibraryLoadOptions,
  ): Promise<{ id: string; name: string }[]>;
}

/** Lo que `tune_to_song` pide afinar (mismo contrato que `state/flow-tune.ts`). */
export interface TuneVoiceRequest {
  style?: VocalTuneStyle;
  retuneMs?: number;
  humanize?: number;
  keepVariation?: number;
  strength?: number;
  /** Tonalidad forzada; ausente = la del tema o la detectada. */
  key?: ProjectKey | null;
}

/** Lo que vuelve de afinar: para contarlo sin adivinar. */
export interface TuneVoiceReport {
  /** «Re menor · acordes Rem–Sib–Fa–Do por compás». */
  summary: string;
  keyLabel: string;
  notes: { start: number; end: number; detectedCents: number; targetKey: number; bypass: boolean }[];
  meanErrorBeforeCents: number;
  meanErrorAfterCents: number;
  synth: 'psola' | 'pvoc';
}

/**
 * Afinar una voz. La inyecta el renderer (`tuneClipToSong` de
 * `ui/src/state/flow-tune.ts`), igual que `saveFile` o `library`: afinar es
 * leer el WAV original, correr el análisis y la síntesis en un worker, escribir
 * el WAV afinado y subirlo al motor, y nada de eso lo puede hacer el executor.
 * Tiene que despachar con el `origin` que recibe, en UN paso de undo.
 */
export interface TuneHost {
  tuneVoice(clipId: string, request: TuneVoiceRequest, opts: { origin: string }): Promise<TuneVoiceReport>;
}

/** Estilos que acepta `tune_to_song` (los del modelo). */
const TUNE_STYLES: readonly VocalTuneStyle[] = VOCAL_TUNE_STYLES;

/**
 * Cuánto se recuerda un encargo de pack ya hecho para no duplicarlo en un
 * reintento (`packOnce`). Cubre el reintento tras el «no respondió» de los 60 s
 * del main con holgura, sin impedir pedir lo mismo a propósito más tarde.
 */
const PACK_REPEAT_WINDOW_MS = 10 * 60_000;

/** Notas que se listan en la respuesta de `tune_to_song` (el resto se resume). */
const TUNE_NOTES_LISTED = 40;

/** `{ [key]: value }` solo si hay valor (con `exactOptionalPropertyTypes`). */
function optField<K extends string>(key: K, value: number | undefined): { [P in K]?: number } {
  return value === undefined ? {} : ({ [key]: value } as { [P in K]?: number });
}

// Del registro de core, igual que los efectos: si core gana un instrumento
// (nova, vox, slicer…) la tool lo acepta sola y no se queda corta respecto al
// enum que anuncia su propio esquema. El pseudo-efecto `plugin` queda fuera de
// entrada: su slot necesita un `pluginId` del registro de plugins de la UI y
// aceptarlo sin él creaba un slot muerto e irreparable (el kernel lo salta en
// silencio). Para insertar un plugin está la UI, que sí tiene el registro.
const INSTRUMENT_KINDS = Object.keys(INSTRUMENT_PARAMS) as InstrumentKind[];
const EFFECT_KINDS: EffectKind[] = (Object.keys(EFFECT_PARAMS) as EffectKind[]).filter(
  (k) => k !== 'plugin',
);

// ── Helpers de validación de argumentos ──────────────────────────────────────

/** `chain` de las tools de efectos: inserts (por defecto) o entrada. */
function chainArg(a: Record<string, unknown>): EffectChain {
  const chain = optString(a, 'chain') ?? 'insert';
  if (chain !== 'insert' && chain !== 'input') throw new ToolError('chain debe ser "insert" o "input"');
  return chain;
}

function chainLabel(chain: EffectChain): string {
  return chain === 'input' ? 'entrada' : 'inserts';
}

function chainOf(chain: EffectChain): string {
  return chain === 'input' ? 'de entrada' : 'de inserts';
}

function validateParams(
  raw: unknown,
  specs: readonly ParamSpec[],
  what: string,
): Record<string, number> {
  const o = asObject(raw);
  const out: Record<string, number> = {};
  const valid = specs.map((s) => s.key);
  for (const [key, value] of Object.entries(o)) {
    const spec = findParamSpec(specs, key);
    if (!spec) {
      throw new ToolError(
        `Parámetro desconocido "${key}" para ${what}. Válidos: ${valid.join(', ') || '(ninguno)'}`,
      );
    }
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new ToolError(`El parámetro "${key}" debe ser número`);
    }
    out[key] = clamp(value, spec.min, spec.max);
  }
  return out;
}

/**
 * Nombres de la pista del grave para `advise_mix`: palabra entera, no
 * subcadena —«sub» a secas tomaba por 808 una pista «Subida»—, pero sí
 * «808s», «Sub808», «Sub bass», «Bajo», «Bassline».
 */
const LOW_NAME = /(?:^|[^a-z0-9])(?:808s?|sub(?:s|bass|808)?|bajos?|bass(?:line)?)(?![a-z])/i;

// ── Tope de notas de transform_notes ─────────────────────────────────────────

/**
 * `chop` y `arpeggiate` multiplican notas: una sola nota de 100000 beats
 * troceada a 1/32 eran 3,2 millones de notas y ~700 MB antes de llegar al
 * store. Una transformación puede dejar el canal como mucho con lo que cabe en
 * una llamada de `set_notes` (`MAX_NOTES_PER_CALL`), o con lo que ya tenía si
 * era más (humanize, transpose… no deben fallar sobre un canal grande).
 */
function assertNoteBudget(op: string, before: number, after: number): void {
  const limit = Math.max(before, MAX_NOTES_PER_CALL);
  if (after > limit) {
    throw new ToolError(
      `${op} dejaría ${after} notas en el canal (tope ${limit}): usa un grid más grande o aplícalo a menos notas`,
    );
  }
}

/** Notas que saldrán de `chop` (mismo bucle que core, sin crear ninguna). */
function estimateChopNotes(notes: readonly Note[], grid: number): number {
  let total = 0;
  for (const n of notes) total += Math.max(1, Math.ceil(n.duration / grid));
  return total;
}

/**
 * Notas que saldrán de `arpeggiate`: un paso por `rate` en la ventana de cada
 * grupo de notas solapadas (como agrupa core); en modo acorde cada paso suelta
 * el grupo entero × octavas (`chordOctaves`; 0 = no es modo acorde).
 */
function estimateArpNotes(notes: readonly Note[], rate: number, chordOctaves: number): number {
  const sorted = [...notes].sort((x, y) => x.start - y.start);
  let total = 0;
  let start = 0;
  let end = -Infinity;
  let size = 0;
  const flush = () => {
    if (size === 0) return;
    const steps = Math.max(1, Math.ceil((end - start) / rate));
    total += chordOctaves > 0 ? steps * size * chordOctaves : steps;
  };
  for (const n of sorted) {
    if (size > 0 && n.start < end) {
      end = Math.max(end, n.start + n.duration);
      size++;
    } else {
      flush();
      start = n.start;
      end = n.start + n.duration;
      size = 1;
    }
  }
  flush();
  return total;
}

// ── Executor ─────────────────────────────────────────────────────────────────

export class ToolExecutor {
  constructor(
    private readonly store: ProjectStore,
    private readonly saveFile?: SaveFileFn,
    /** Petición pendiente del usuario (panel de Claude); consumirla la borra. */
    private readonly takeUserRequest?: () => string | null,
    /** Generador de packs de sonidos (lo cablea el renderer). */
    private readonly generatePack?: GeneratePackFn,
    /** Librería de sonidos del browser (lo cablea el renderer). */
    private readonly library?: LibraryFn,
    /** Mismas entradas del render/export de la aplicación. */
    private readonly resolveRenderInputs?: ResolveRenderInputsFn,
    /** Audio y perfiles de estilo para el compositor (lo cablea el renderer). */
    composerHost?: ComposerHost,
    /** «Afinar al tema» (lo cablea el renderer). Sin él, `tune_to_song` lo explica. */
    private readonly tuneHost?: TuneHost,
    /** Render fuera del hilo de la UI (lo cablea el renderer con su worker). */
    private readonly renderFn?: RenderFn,
  ) {
    this.composer = new ComposerTools(store, composerHost);
  }

  /** El compositor de beats (sus tools viven en composer-tools.ts). */
  private readonly composer: ComposerTools;

  /** Adjunta la petición pendiente del usuario al texto de get_project. */
  private withRequest(text: string): string {
    const req = this.takeUserRequest?.();
    return req ? `${text}\n\nPETICIÓN DEL USUARIO (atiéndela ahora): ${req}` : text;
  }

  private get project(): Project {
    return this.store.project;
  }

  /** Toda mutación sale por aquí: UN comando, origin 'claude', label legible. */
  private dispatch(cmd: Command, label?: string): void {
    this.store.dispatch(cmd, { origin: 'claude', label });
  }

  /** Ejecuta una tool; lanza Error con mensaje claro en español si algo falla. */
  async execute(name: string, args: unknown): Promise<{ text: string }> {
    const a = asObject(args);
    switch (name) {
      case 'get_project': return { text: this.getProject(a) };
      case 'get_notes': return { text: this.getNotes(a) };
      case 'set_notes': return { text: this.setNotes(a) };
      case 'add_channel': return { text: this.addChannel(a) };
      case 'set_channel': return { text: this.setChannel(a) };
      case 'set_keymap': return { text: this.setKeymap(a) };
      case 'set_steps': return { text: this.setSteps(a) };

      case 'add_pattern': return { text: this.addPattern(a) };
      case 'arrange_clip': return { text: this.arrangeClip(a) };
      case 'set_tempo': return { text: this.setTempo(a) };
      case 'set_swing': return { text: this.setSwing(a) };
      case 'set_mixer': return { text: this.setMixer(a) };
      case 'add_effect': return { text: this.addEffect(a) };
      case 'set_effect': return { text: this.setEffect(a) };
      case 'remove_effect': return { text: this.removeEffect(a) };
      case 'move_effect': return { text: this.moveEffect(a) };
      case 'use_take': return { text: this.useTake(a) };
      case 'set_automation': return { text: this.setAutomation(a) };
      case 'render': return { text: await this.render(a) };
      case 'analyze_mix': return { text: await this.analyzeMixTool() };
      case 'advise_mix': return { text: await this.adviseMixTool(a) };
      case 'voice_over_beat': return { text: this.voiceOverBeat(a) };
      case 'list_library': return { text: await this.listLibrary(a) };
      case 'load_sample': return { text: await this.loadSample(a) };
      case 'generate_pack': return { text: await this.generatePackTool(a) };
      case 'list_genres': return { text: await this.composer.listGenres() };
      case 'compose_beat': return { text: await this.composer.composeBeatTool(a) };
      case 'recompose_part': return { text: await this.composer.recomposePartTool(a) };
      case 'list_style_profiles': return { text: await this.composer.listProfilesTool() };
      case 'learn_style': return { text: await this.composer.learnStyleTool(a) };
      case 'analyze_reference': return { text: await this.composer.analyzeReferenceTool(a) };
      case 'compose_from_reference': return { text: await this.composer.composeFromReferenceTool(a) };
      case 'riff': return { text: this.riffTool(a) };
      case 'transform_notes': return { text: this.transformNotes(a) };
      case 'delete_channel': return { text: this.deleteChannel(a) };
      case 'delete_pattern': return { text: this.deletePattern(a) };
      case 'sections': return { text: this.sectionsTool(a) };
      case 'undo': return { text: this.undo() };
      case 'redo': return { text: this.redo() };
      case 'tune_to_song': return { text: await this.tuneToSong(a) };
      default:
        throw new ToolError(`Tool desconocida: "${name}"`);
    }
  }

  // ── Resolución de entidades (acepta id o nombre exacto) ───────────────────

  /**
   * Propiedad PROPIA del pool, no heredada.
   *
   * `patterns[ref]`, `channels[ref]`, `samples[ref]` y `clips[id]` a secas dan
   * por buenos `'__proto__'`, `'constructor'`, `'toString'`… (viven en
   * `Object.prototype`, son truthy) y devuelven entidades que no existen: la
   * búsqueda encontraba algo, la validación pasaba y el comando acababa
   * mutando el prototipo o escribiendo `project.clips['undefined']`.
   */
  private static own<T>(pool: Record<string, T>, id: string): T | undefined {
    return Object.hasOwn(pool, id) ? pool[id] : undefined;
  }

  private findPattern(ref: string): Pattern {
    const p = this.project;
    const byId = ToolExecutor.own(p.patterns, ref);
    if (byId) return byId;
    const lower = ref.toLowerCase();
    for (const id of p.patternOrder) {
      const pat = p.patterns[id];
      if (pat && pat.name.toLowerCase() === lower) return pat;
    }
    const names = p.patternOrder.map((id) => `"${p.patterns[id]?.name}"`).join(', ');
    throw new ToolError(`No existe el patrón "${ref}". Disponibles: ${names || '(ninguno)'}`);
  }

  /** Sample del proyecto por id o por nombre exacto. */
  private findSample(ref: string): SampleRef {
    const p = this.project;
    const byId = ToolExecutor.own(p.samples, ref);
    if (byId) return byId;
    const lower = ref.toLowerCase();
    for (const s of Object.values(p.samples)) {
      if (s.name.toLowerCase() === lower) return s;
    }
    const names = Object.values(p.samples).map((s) => `"${s.name}"`).slice(0, 12).join(', ');
    throw new ToolError(`No hay ningún sample "${ref}" en el proyecto. Hay: ${names || '(ninguno)'}`);
  }

  private findChannel(ref: string): Channel {

    const p = this.project;
    const byId = ToolExecutor.own(p.channels, ref);
    if (byId) return byId;
    const lower = ref.toLowerCase();
    for (const id of p.channelOrder) {
      const ch = p.channels[id];
      if (ch && ch.name.toLowerCase() === lower) return ch;
    }
    const names = p.channelOrder.map((id) => `"${p.channels[id]?.name}"`).join(', ');
    throw new ToolError(`No existe el canal "${ref}". Disponibles: ${names || '(ninguno)'}`);
  }

  /** Pistas de playlist del arrangement activo, ordenadas de arriba a abajo. */
  private playlistTracks(): PlaylistTrack[] {
    const p = this.project;
    return Object.values(p.playlistTracks)
      .filter((t) => t.arrangementId === p.activeArrangementId)
      .sort((x, y) => x.order - y.order);
  }

  private playlistTrack(index: number): PlaylistTrack {
    const tracks = this.playlistTracks();
    const t = tracks[index];
    if (!t) {
      throw new ToolError(`trackIndex ${index} fuera de rango: la playlist tiene ${tracks.length} pistas (0..${tracks.length - 1})`);
    }
    return t;
  }

  private mixerTrack(index: number): MixerTrack {
    const t = this.project.mixer[index];
    if (!t) {
      throw new ToolError(`trackIndex ${index} fuera de rango: el mixer tiene ${this.project.mixer.length} pistas (0 = Master)`);
    }
    return t;
  }

  /**
   * El efecto de un slot, de inserts o de ENTRADA (`chain`, v3.20). Los de
   * entrada se graban impresos en la toma y no suenan al reproducir.
   */
  private slotAt(trackIndex: number, slotIndex: number, chain: EffectChain = 'insert'): EffectSlot {
    const count = chain === 'input' ? INPUT_SLOTS : MIXER_SLOTS;
    if (!Number.isInteger(slotIndex) || slotIndex < 0 || slotIndex >= count) {
      throw new ToolError(`slotIndex ${slotIndex} fuera de rango (${chainLabel(chain)}: 0..${count - 1})`);
    }
    const track = this.mixerTrack(trackIndex);
    const slot = chain === 'input' ? track.inputSlots?.[slotIndex] : track.slots[slotIndex];
    if (!slot) throw new ToolError(`El slot ${slotIndex} ${chainOf(chain)} de la pista ${trackIndex} está vacío`);
    return slot;
  }

  /** Canal cuyas notas oye (`midiSource`): el modo MIDI del Autotune, o lo que dispara un Bombeo: id o nombre exacto. */
  private midiSourceArg(a: Record<string, unknown>, kind: EffectKind): string | null | undefined {
    if (!Object.hasOwn(a, 'midiSource') || a['midiSource'] === undefined) return undefined;
    if (!hearsNotes(kind)) throw new ToolError('midiSource solo vale para autotune (su modo MIDI) y pump (con trigger=1)');
    if (a['midiSource'] === null) return null;
    return this.findChannel(reqString(a, 'midiSource')).id;
  }

  // ── get_project ────────────────────────────────────────────────────────────

  private getProject(a: Record<string, unknown>): string {
    const detail = optString(a, 'detail') ?? 'summary';
    if (detail === 'full') return this.withRequest(JSON.stringify(this.project));
    if (detail !== 'summary') throw new ToolError('detail debe ser "summary" o "full"');

    const p = this.project;
    const lines: string[] = [];
    lines.push(
      `Proyecto "${p.meta.title}" — ${f(p.tempo)} BPM, ${p.timeSig.num}/${p.timeSig.den}, swing ${f(p.swing)}`,
    );

    // Canales
    lines.push(`Canales (${p.channelOrder.length}):`);
    if (p.channelOrder.length === 0) lines.push('  (ninguno — usa add_channel)');
    for (const id of p.channelOrder) {
      const ch = p.channels[id];
      if (!ch) continue;
      const flags = [ch.mute ? 'mute' : '', ch.solo ? 'solo' : ''].filter(Boolean).join(' ');
      // Por `trackOfChannel` y no por `ch.mixerTrack` crudo: un canal sin
      // pista propia dentro de una carpeta con bus compila en el BUS, no en
      // lo que diga el campo — mismo motivo que ya documenta el resumen del
      // mixer, unas líneas más abajo.
      lines.push(
        `  - "${ch.name}" [${ch.kind}] id=${ch.id} · vol ${f(gainToDb(ch.volume), 1)} dB · pan ${f(ch.pan)} · mixer ${trackOfChannel(p, ch.id)}${flags ? ' · ' + flags : ''}`,
      );
    }

    // Patrones
    lines.push(`Patrones (${p.patternOrder.length}):`);
    for (const id of p.patternOrder) {
      const pat = p.patterns[id];
      if (!pat) continue;
      const parts: string[] = [];
      for (const [chId, notes] of Object.entries(pat.notes)) {
        if (notes.length > 0) parts.push(`"${p.channels[chId]?.name ?? chId}"×${notes.length}`);
      }
      lines.push(
        `  - "${pat.name}" id=${pat.id} · ${f(pat.length)} beats · ${parts.length ? 'notas: ' + parts.join(', ') : 'sin notas'}`,
      );
    }

    // Playlist
    const arrangement = p.arrangements[p.activeArrangementId];
    const tracks = this.playlistTracks();
    const clips = Object.values(p.clips).filter((c) =>
      tracks.some((t) => t.id === c.playlistTrackId),
    );
    lines.push(
      `Playlist "${arrangement?.name ?? '?'}" (${tracks.length} pistas, ${clips.length} clips):`,
    );
    for (const clip of [...clips].sort((x, y) => x.start - y.start)) {
      const trackIdx = tracks.findIndex((t) => t.id === clip.playlistTrackId);
      let what: string;
      if (clip.kind === 'pattern') {
        what = `patrón "${p.patterns[clip.patternId ?? '']?.name ?? clip.patternId}"`;
      } else if (clip.kind === 'automation') {
        what = `automatización (${clip.target ? clip.target.kind + ':' + clip.target.param : '?'})`;
      } else {
        what = `audio "${p.samples[clip.sampleId ?? '']?.name ?? clip.sampleId}"`;
        // Toma grabada con efectos de entrada: cuál suena (use_take la cambia).
        const take = printedTakeOf(p, clip.id);
        if (take) {
          const state = printedTakeState(take, clip);
          what += ` · toma impresa (suena ${state === 'printed' ? 'la impresa' : state === 'raw' ? 'la cruda' : 'otra versión'})`;
        }
      }
      lines.push(
        `  - clip id=${clip.id} · ${what} · pista ${trackIdx} · beats ${f(clip.start)}–${f(clip.start + clip.length)}${clip.muted ? ' · mute' : ''}`,
      );
    }

    // Mixer: solo las pistas "en uso" para mantener el resumen compacto.
    const used = new Set<number>([0]);
    for (const id of p.channelOrder) {
      // Por `trackOfChannel` y no por `ch.mixerTrack`: un canal dentro de una
      // carpeta con bus se compila en la pista del BUS, así que leer el campo
      // crudo le daría a Claude una pista que ese canal no usa — y le dejaría
      // fuera del resumen la que de verdad lleva el sonido del grupo.
      if (p.channels[id]) used.add(trackOfChannel(p, id));
    }
    p.mixer.forEach((t, i) => {
      const nonDefault =
        t.slots.some((s) => s !== null) ||
        (t.inputSlots ?? []).some((s) => s !== null) ||
        t.volume !== 1 || t.pan !== 0 || t.mute || t.solo || t.sends.length > 0 ||
        (i !== 0 && t.routeTo !== 0);
      if (nonDefault) used.add(i);
    });
    lines.push(`Mixer (${p.mixer.length} pistas; se listan las usadas):`);
    for (const i of [...used].sort((x, y) => x - y)) {
      const t = p.mixer[i];
      if (!t) continue;
      const fx = t.slots
        .map((s, si) => (s ? `[${si}] ${s.kind}${s.sidechainSource !== undefined ? ` (sc:${s.sidechainSource})` : ''}${s.enabled ? '' : ' (off)'}` : null))
        .filter(Boolean)
        .join(', ');
      // La entrada (v3.20) va aparte: se graba impresa y no suena al reproducir,
      // y Claude tiene que saberlo antes de proponer otro autotune en inserts.
      const input = (t.inputSlots ?? [])
        .map((s, si) => (s ? `[${si}] ${s.kind}${s.midiSource !== undefined ? ` (midi:${p.channels[s.midiSource]?.name ?? s.midiSource})` : ''}${s.enabled ? '' : ' (off)'}` : null))
        .filter(Boolean)
        .join(', ');
      const flags = [t.mute ? 'mute' : '', t.solo ? 'solo' : ''].filter(Boolean).join(' ');
      const route = t.routeTo === null ? '' : ` → ${t.routeTo}`;
      lines.push(
        `  - ${i} "${t.name}" · vol ${f(gainToDb(t.volume), 1)} dB · pan ${f(t.pan)}${route}${flags ? ' · ' + flags : ''}${fx ? ' · fx: ' + fx : ''}${input ? ' · entrada (se graba impresa): ' + input : ''}`,
      );
    }

    if (Object.keys(p.samples).length > 0) {
      lines.push(`Samples registrados: ${Object.keys(p.samples).length}`);
    }
    return this.withRequest(lines.join('\n'));
  }

  // ── Notas ──────────────────────────────────────────────────────────────────

  private getNotes(a: Record<string, unknown>): string {
    const pattern = this.findPattern(reqString(a, 'patternId'));
    const channel = this.findChannel(reqString(a, 'channelId'));
    const notes = pattern.notes[channel.id] ?? [];
    if (notes.length === 0) {
      return `El canal "${channel.name}" no tiene notas en "${pattern.name}".`;
    }
    const lines = [...notes]
      .sort((x, y) => x.start - y.start || x.key - y.key)
      .map(
        (n) =>
          `  ${midiToNote(n.key)} · start ${f(n.start)} · dur ${f(n.duration)} · vel ${f(n.velocity)}${n.pan !== 0 ? ` · pan ${f(n.pan)}` : ''}${n.slide ? ' · slide' : ''}${rollText(n)}`,
      );
    return `Notas de "${channel.name}" en "${pattern.name}" (${notes.length}):\n${lines.join('\n')}`;
  }

  private setNotes(a: Record<string, unknown>): string {
    const pattern = this.findPattern(reqString(a, 'patternId'));
    const channel = this.findChannel(reqString(a, 'channelId'));
    const replace = optBoolean(a, 'replace') ?? false;
    const rawNotes = a['notes'];
    if (!Array.isArray(rawNotes) || rawNotes.length === 0) {
      throw new ToolError('Falta "notes": array con al menos una nota');
    }
    if (rawNotes.length > MAX_NOTES_PER_CALL) {
      throw new ToolError(`Demasiadas notas en una llamada (${rawNotes.length} > ${MAX_NOTES_PER_CALL})`);
    }

    const notes: Note[] = rawNotes.map((raw, i) => {
      const n = asObject(raw);
      const start = boundedNumber(n, 'start', 0, MAX_BEATS);
      const duration = boundedNumber(n, 'duration', 0, MAX_BEATS);
      if (duration <= 0) {
        throw new ToolError(`Nota ${i}: duration debe ser > 0`);
      }
      let key = optNumber(n, 'key');
      const noteName = optString(n, 'note');
      if (key === undefined && noteName !== undefined) {
        // `noteToMidi` lanza un Error a secas ("Nota inválida: X"): aquí se
        // reescribe para decir en QUÉ nota de la lista falla y qué formas vale.
        try {
          key = noteToMidi(noteName);
        } catch {
          throw new ToolError(
            `Nota ${i}: "${noteName}" no es un nombre de nota válido (usa "F2", "A#4" o "Bb3")`,
          );
        }
      }
      if (key === undefined) throw new ToolError(`Nota ${i}: falta "key" (MIDI) o "note" ("F2")`);
      if (!Number.isInteger(key) || key < 0 || key > 127) {
        throw new ToolError(`Nota ${i}: "key" debe ser un entero MIDI 0..127 (llegó ${key})`);
      }
      return {
        id: newId(),
        start,
        duration,
        key,
        velocity: clamp(optNumber(n, 'velocity') ?? 0.9, 0, 1),
        pan: clamp(optNumber(n, 'pan') ?? 0, -1, 1),
        slide: optBoolean(n, 'slide') ?? false,
        ...noteRoll(n),
      };
    });

    const commands: Command[] = [];
    const previous = pattern.notes[channel.id] ?? [];
    if (replace && previous.length > 0) {
      commands.push({
        type: 'removeNotes',
        patternId: pattern.id,
        channelId: channel.id,
        noteIds: previous.map((n) => n.id),
      });
    }
    commands.push({ type: 'addNotes', patternId: pattern.id, channelId: channel.id, notes });

    // El patrón crece si las notas se salen (redondeado a compases enteros).
    const maxEnd = Math.max(...notes.map((n) => n.start + n.duration));
    let grew = '';
    if (maxEnd > pattern.length) {
      const newLength = this.grownLength(maxEnd);
      commands.push({ type: 'patchPattern', patternId: pattern.id, patch: { length: newLength } });
      grew = ` (patrón ampliado a ${newLength} beats)`;
    }

    const label = `${notes.length} nota(s) en "${channel.name}" (${pattern.name})`;
    this.dispatch(
      commands.length === 1 ? commands[0]! : { type: 'batch', label, commands },
      label,
    );
    const replaced = replace && previous.length > 0 ? `, reemplazando las ${previous.length} anteriores` : '';
    return `Añadidas ${notes.length} notas a "${channel.name}" en "${pattern.name}"${replaced}${grew}.`;
  }

  /**
   * Multisample por el bridge. La gracia de que Claude pueda montarlo es la
   * de siempre: las muestras las tiene el usuario y el reparto es aritmética
   * aburrida — decir "hazme un piano con esas doce" es más rápido que
   * arrastrar doce bordes.
   */
  private setKeymap(a: Record<string, unknown>): string {
    const channel = this.findChannel(reqString(a, 'channelId'));
    if (channel.kind !== 'sampler') {
      throw new ToolError(
        `El canal "${channel.name}" es ${channel.kind}, y el keymap es del sampler`,
      );
    }
    const refs = reqArray(a, 'samples').map((v, i) => {
      if (typeof v !== 'string') throw new ToolError(`samples[${i}] no es un texto`);
      return v;
    });

    const label = `Keymap de "${channel.name}"`;
    if (refs.length === 0) {
      this.dispatch({ type: 'patchChannel', channelId: channel.id, patch: { keymap: [] } }, label);
      return `Keymap quitado: "${channel.name}" vuelve a su único sample`;
    }

    const samples = refs.map((ref) => this.findSample(ref));
    const roots = a['roots'] === undefined ? null : reqArray(a, 'roots');
    if (roots !== null && roots.length !== samples.length) {
      throw new ToolError(`roots trae ${roots.length} notas y samples ${samples.length}`);
    }

    let zones;
    let unreadable: string[] = [];
    if (roots !== null) {
      // Raíces a mano: no hay nada que adivinar, solo repartir los rangos.
      zones = spreadKeymapRanges(
        samples.map((s, i) => {
          const root = roots[i];
          // El esquema de la tool promete entero 0..127. Antes solo se miraba
          // que fuera número y `createKeymapZone` recortaba lo demás en
          // silencio: un `roots: [200]` acababa en la tecla 127 y un 60.5 se
          // redondeaba sin que el que llamó se enterara.
          if (typeof root !== 'number' || !Number.isInteger(root) || root < 0 || root > 127) {
            throw new ToolError(
              `roots[${i}] debe ser un entero MIDI 0..127 (llegó ${describeArg(root)})`,
            );
          }
          return createKeymapZone(s.id, { keyRoot: root });
        }),
      );
      if (a['velocityLayers'] !== false) zones = spreadKeymapVelocities(zones);
    } else {
      const result = autoMapKeymap(
        // El nombre del ARCHIVO, que es donde va la nota: el del SampleRef
        // puede venir ya limpio y sin ella.
        samples.map((s) => ({ id: s.id, name: s.path.replace(/^[a-z]+:/, '') || s.name })),
        {
          octaveOffset: this.octaveOffsetArg(a),
          velocityLayers: optBoolean(a, 'velocityLayers') !== false,
        },
      );
      zones = result.zones;
      unreadable = result.unreadable;
      if (zones.length === 0) {
        throw new ToolError(
          `No he sabido leer la nota de ninguno de esos nombres (${unreadable.join(', ')}). ` +
            'Pásalas en `roots`.',
        );
      }
    }

    this.dispatch(
      { type: 'patchChannel', channelId: channel.id, patch: { keymap: normalizeKeymap(zones) ?? [] } },
      label,
    );
    const range = `${midiToNote(zones[0]!.keyLow)}–${midiToNote(zones[zones.length - 1]!.keyHigh)}`;
    const aviso = unreadable.length > 0 ? ` (fuera, sin nota legible: ${unreadable.join(', ')})` : '';
    return `Keymap de "${channel.name}": ${zones.length} zona(s) cubriendo ${range}${aviso}`;
  }

  /**
   * `octaveOffset` de set_keymap: entero -4..4, como promete el esquema. Antes
   * valía cualquier número; con 12 todas las raíces se salían de 0..127 y la
   * tool contestaba «no he sabido leer la nota de ninguno de esos nombres»,
   * que mandaba a buscar el fallo donde no estaba.
   */
  private octaveOffsetArg(a: Record<string, unknown>): number {
    const offset = optBoundedNumber(a, 'octaveOffset', -4, 4) ?? 0;
    if (!Number.isInteger(offset)) throw new ToolError(`octaveOffset debe ser un entero -4..4 (llegó ${offset})`);
    return offset;
  }

  /**
   * Longitud a la que crece un patrón para que quepa hasta `end`: en compases
   * enteros del compás del proyecto (lo mismo que riff y sections), no en
   * múltiplos de 4 beats, que en 3/4 o 6/8 no son compases.
   */
  private grownLength(end: number): number {
    const bar = Math.max(1, this.project.timeSig.num);
    return Math.ceil(end / bar) * bar;
  }

  private setSteps(a: Record<string, unknown>): string {

    const pattern = this.findPattern(reqString(a, 'patternId'));
    const channel = this.findChannel(reqString(a, 'channelId'));
    const steps = reqString(a, 'steps');
    if (steps.length > MAX_STEPS_LEN) {
      throw new ToolError(`"steps" demasiado largo (${steps.length} > ${MAX_STEPS_LEN})`);
    }
    const key = optNumber(a, 'key') ?? 36;
    if (!Number.isInteger(key) || key < 0 || key > 127) {
      throw new ToolError(`key ${key} fuera de rango MIDI 0..127`);
    }

    const notes: Note[] = [];
    for (let i = 0; i < steps.length; i++) {
      const c = steps[i]!;
      let velocity: number | null = null;
      if (c === 'x' || c === 'X') velocity = 0.9;
      else if (c >= '1' && c <= '9') velocity = Number(c) / 9;
      else if (c === '-' || c === '.' || c === ' ') velocity = null;
      else throw new ToolError(`Carácter inválido "${c}" en steps (usa x, 1-9, - o .)`);
      if (velocity !== null) {
        notes.push({
          id: newId(),
          start: i * 0.25,
          duration: 0.25,
          key,
          velocity,
          pan: 0,
          slide: false,
        });
      }
    }

    const commands: Command[] = [];
    // Semántica de step sequencer: reemplaza los pasos previos de ESTA altura.
    const previousSameKey = (pattern.notes[channel.id] ?? []).filter((n) => n.key === key);
    if (previousSameKey.length > 0) {
      commands.push({
        type: 'removeNotes',
        patternId: pattern.id,
        channelId: channel.id,
        noteIds: previousSameKey.map((n) => n.id),
      });
    }
    if (notes.length > 0) {
      commands.push({ type: 'addNotes', patternId: pattern.id, channelId: channel.id, notes });
    }
    const stepBeats = steps.length * 0.25;
    let grew = '';
    if (stepBeats > pattern.length) {
      const newLength = this.grownLength(stepBeats);
      commands.push({ type: 'patchPattern', patternId: pattern.id, patch: { length: newLength } });
      grew = ` (patrón ampliado a ${newLength} beats)`;
    }
    if (commands.length === 0) {
      return `Sin cambios: steps vacío y "${channel.name}" no tenía pasos en key ${key}.`;
    }

    const label = `Steps de "${channel.name}" (${pattern.name}, key ${key})`;
    this.dispatch(
      commands.length === 1 ? commands[0]! : { type: 'batch', label, commands },
      label,
    );
    return `Programados ${notes.length} pasos (key ${key} = ${midiToNote(key)}) en "${channel.name}" de "${pattern.name}"${grew}.`;
  }

  // ── Canales ────────────────────────────────────────────────────────────────

  private addChannel(a: Record<string, unknown>): string {
    const kind = reqString(a, 'kind') as InstrumentKind;
    if (!INSTRUMENT_KINDS.includes(kind)) {
      throw new ToolError(`kind inválido "${kind}". Válidos: ${INSTRUMENT_KINDS.join(', ')}`);
    }
    const name = optString(a, 'name');
    const channel = createChannel(kind, this.project.channelOrder.length, name);
    Object.assign(channel.params, freshInstrumentParams(kind));
    const mixerTrack = optNumber(a, 'mixerTrack');
    if (mixerTrack !== undefined) {
      this.mixerTrack(mixerTrack); // valida el rango
      channel.mixerTrack = mixerTrack;
    }
    const extra: string[] = [];
    const presetRef = optString(a, 'preset');
    if (presetRef !== undefined) {
      const loaded = ToolExecutor.loadPreset(channel, presetRef);
      // Sin nombre pedido, el canal se llama como su preset (como en el panel).
      if (name === undefined) channel.name = loaded;
      extra.push(`preset «${loaded}»`);
    }
    const sampleRef = optString(a, 'sample');
    if (sampleRef !== undefined) {
      const sample = this.sampleFor(kind, sampleRef);
      channel.sampleId = sample.id;
      extra.push(`sample «${sample.name}»`);
    }
    if (a['params'] !== undefined) {
      const params = validateParams(a['params'], INSTRUMENT_PARAMS[kind], kind);
      Object.assign(channel.params, params);
    }
    this.dispatch({ type: 'addChannel', channel }, `Añadir canal "${channel.name}"`);
    const con = extra.length > 0 ? ` con ${extra.join(' y ')}` : '';
    const aviso = (kind === 'sampler' || kind === 'slicer') && !channel.sampleId
      ? ' Aún no tiene audio: pásale `sample` (set_channel) con un sample del proyecto, o usa load_sample.'
      : '';
    return `Canal "${channel.name}" (${kind})${con} creado con id=${channel.id}, mixer ${channel.mixerTrack}.${aviso}`;
  }

  /**
   * Carga un preset de Nova o Prisma (id o nombre, sin mayúsculas ni acentos)
   * en un canal recién creado, igual que su panel: Nova fija sus dos macros;
   * Prisma escribe todas sus perillas. Devuelve el nombre del preset.
   */
  private static loadPreset(channel: Channel, ref: string): string {
    const want = ToolExecutor.plano(ref.trim());
    const pick = <P extends { id: string; name: string }>(list: readonly P[], what: string): P => {
      const hit = list.find((p) => p.id === ref.trim() || ToolExecutor.plano(p.name) === want);
      if (hit) return hit;
      const names = list.slice(0, 40).map((p) => `"${p.name}"`).join(', ');
      throw new ToolError(
        `No hay ningún preset de ${what} "${ref}". Hay ${list.length}: ${names}${list.length > 40 ? '…' : ''} (vale el id o el nombre)`,
      );
    };
    if (channel.kind === 'nova') {
      const preset = pick(NOVA_PRESETS, 'Nova');
      channel.novaPreset = preset.id;
      channel.params['macro1'] = preset.macros[0].value;
      channel.params['macro2'] = preset.macros[1].value;
      return preset.name;
    }
    if (channel.kind === 'prisma') {
      const preset = pick(PRISMA_PRESETS, 'Prisma');
      channel.prismaPreset = preset.id;
      channel.params = prismaPresetParams(preset);
      return preset.name;
    }
    throw new ToolError(`preset solo vale para nova y prisma (el canal es ${channel.kind})`);
  }

  /**
   * El sample de un sampler o un slicer: uno YA registrado en el proyecto (por
   * id o nombre exacto). Un sonido de la librería se registra con load_sample.
   */
  private sampleFor(kind: InstrumentKind, ref: string): SampleRef {
    if (kind !== 'sampler' && kind !== 'slicer') {
      throw new ToolError(`sample solo vale para sampler y slicer (el canal es ${kind})`);
    }
    try {
      return this.findSample(ref);
    } catch (err) {
      throw new ToolError(
        `${(err as Error).message}. Para usar un sonido de la librería, cárgalo antes con load_sample (registra su sample).`,
      );
    }
  }

  private setChannel(a: Record<string, unknown>): string {
    const channel = this.findChannel(reqString(a, 'channelId'));
    const patch = asObject(a['patch']);
    const commands: Command[] = [];
    const changed: string[] = [];

    const simple: Partial<Omit<Channel, 'id'>> = {};
    const name = optString(patch, 'name');
    if (name !== undefined) { simple.name = name; changed.push(`nombre "${name}"`); }
    const volumeDb = optNumber(patch, 'volumeDb');
    const volume = optNumber(patch, 'volume');
    if (volumeDb !== undefined) { simple.volume = clamp(dbToGain(volumeDb), 0, 2); changed.push(`vol ${f(volumeDb, 1)} dB`); }
    else if (volume !== undefined) { simple.volume = clamp(volume, 0, 2); changed.push(`vol ${f(gainToDb(simple.volume), 1)} dB`); }
    const pan = optNumber(patch, 'pan');
    if (pan !== undefined) { simple.pan = clamp(pan, -1, 1); changed.push(`pan ${f(simple.pan)}`); }
    const mute = optBoolean(patch, 'mute');
    if (mute !== undefined) { simple.mute = mute; changed.push(mute ? 'mute' : 'sin mute'); }
    const solo = optBoolean(patch, 'solo');
    if (solo !== undefined) { simple.solo = solo; changed.push(solo ? 'solo' : 'sin solo'); }
    const mixerTrack = optNumber(patch, 'mixerTrack');
    if (mixerTrack !== undefined) {
      this.mixerTrack(mixerTrack);
      simple.mixerTrack = mixerTrack;
      changed.push(`mixer ${mixerTrack}`);
    }
    const sampleRef = optString(patch, 'sample');
    if (sampleRef !== undefined) {
      const sample = this.sampleFor(channel.kind, sampleRef);
      simple.sampleId = sample.id;
      changed.push(`sample «${sample.name}»`);
    }
    if (Object.keys(simple).length > 0) {
      commands.push({ type: 'patchChannel', channelId: channel.id, patch: simple });
    }

    if (patch['params'] !== undefined) {
      const params = validateParams(patch['params'], instrumentSpecs(channel.kind), channel.kind);
      // Las macros delante: mueven sus perillas, y la perilla que también se pida manda.
      for (const [key, value] of Object.entries(params).sort(([a], [b]) => Number(b.startsWith('macro')) - Number(a.startsWith('macro')))) {
        commands.push(channelParamCommand(channel, key, value));
        changed.push(`${key}=${f(value)}`);
      }
    }

    if (commands.length === 0) throw new ToolError('El patch está vacío: nada que cambiar');
    const label = `Ajustar canal "${channel.name}"`;
    this.dispatch(
      commands.length === 1 ? commands[0]! : { type: 'batch', label, commands },
      label,
    );
    return `Canal "${channel.name}" ajustado: ${changed.join(', ')}.`;
  }

  // ── Patrones / playlist ────────────────────────────────────────────────────

  private addPattern(a: Record<string, unknown>): string {
    const pattern = createPattern(this.project.patternOrder.length, optString(a, 'name'));
    const length = optNumber(a, 'length');
    if (length !== undefined) {
      // El rango anterior decía "entre 0 y N" y luego rechazaba el 0: el
      // mensaje anunciaba un valor que la comprobación no admite.
      if (!(length > 0) || length > MAX_BEATS) {
        throw new ToolError(`length debe ser > 0 y como máximo ${MAX_BEATS} beats (llegó ${length})`);
      }
      pattern.length = length;
    }
    this.dispatch({ type: 'addPattern', pattern }, `Añadir "${pattern.name}"`);
    return `Patrón "${pattern.name}" creado con id=${pattern.id} (${f(pattern.length)} beats).`;
  }

  private arrangeClip(a: Record<string, unknown>): string {
    const action = reqString(a, 'action');
    if (action === 'add') {
      const pattern = this.findPattern(reqString(a, 'patternId'));
      const track = this.playlistTrack(optNumber(a, 'trackIndex') ?? 0);
      const start = optBoundedNumber(a, 'startBeat', 0, MAX_BEATS) ?? 0;
      const length = optBoundedNumber(a, 'lengthBeats', 0, MAX_BEATS) ?? pattern.length;
      if (length <= 0) throw new ToolError('startBeat >= 0 y lengthBeats > 0');
      const clip: Clip = {
        id: newId(),
        kind: 'pattern',
        playlistTrackId: track.id,
        start,
        length,
        muted: false,
        patternId: pattern.id,
      };
      this.dispatch({ type: 'addClips', clips: [clip] }, `Colocar "${pattern.name}" en playlist`);
      return `Clip de "${pattern.name}" colocado en pista "${track.name}" (beats ${f(start)}–${f(start + length)}), id=${clip.id}.`;
    }

    if (action === 'move') {
      const clipId = reqString(a, 'clipId');
      const clip = ToolExecutor.own(this.project.clips, clipId);
      if (!clip) throw new ToolError(`No existe el clip ${clipId}`);
      const patch: { id: string; start?: number; length?: number; playlistTrackId?: string } = { id: clipId };
      const changed: string[] = [];
      const start = optBoundedNumber(a, 'startBeat', 0, MAX_BEATS);
      if (start !== undefined) { patch.start = start; changed.push(`start ${f(patch.start)}`); }
      const length = optBoundedNumber(a, 'lengthBeats', 0, MAX_BEATS);
      if (length !== undefined) {
        if (length <= 0) throw new ToolError('lengthBeats debe ser > 0');
        patch.length = length; changed.push(`length ${f(length)}`);
      }
      const trackIndex = optNumber(a, 'trackIndex');
      if (trackIndex !== undefined) {
        patch.playlistTrackId = this.playlistTrack(trackIndex).id;
        changed.push(`pista ${trackIndex}`);
      }
      if (changed.length === 0) throw new ToolError('move sin cambios: pasa startBeat, lengthBeats o trackIndex');
      this.dispatch({ type: 'patchClips', patches: [patch] }, 'Mover clip');
      return `Clip ${clipId} movido: ${changed.join(', ')}.`;
    }

    if (action === 'remove') {
      const clipId = reqString(a, 'clipId');
      if (!ToolExecutor.own(this.project.clips, clipId)) throw new ToolError(`No existe el clip ${clipId}`);
      this.dispatch({ type: 'removeClips', clipIds: [clipId] }, 'Borrar clip');
      return `Clip ${clipId} borrado de la playlist.`;
    }

    throw new ToolError(`action inválida "${action}" (add | move | remove)`);
  }

  // ── Transport ──────────────────────────────────────────────────────────────

  private setTempo(a: Record<string, unknown>): string {
    const bpm = reqNumber(a, 'bpm');
    if (bpm < 20 || bpm > 999) throw new ToolError('bpm fuera de rango 20..999');
    this.dispatch({ type: 'setTempo', tempo: bpm }, `Tempo → ${f(bpm)} BPM`);
    return `Tempo cambiado a ${f(bpm)} BPM.`;
  }

  private setSwing(a: Record<string, unknown>): string {
    const ref = optString(a, 'channelId');
    if (ref !== undefined && a['amount'] === undefined) {
      const channel = this.findChannel(ref);
      this.dispatch(channelSwingCommand(channel.id, null), `Swing de "${channel.name}": el del tema`);
      return `Canal "${channel.name}": sigue el swing del tema (${formatMpc(this.project.swing)}).`;
    }
    const amount = reqNumber(a, 'amount');
    if (amount < 0 || amount > 1) throw new ToolError('amount fuera de rango 0..1');
    if (ref !== undefined) {
      const channel = this.findChannel(ref);
      this.dispatch(channelSwingCommand(channel.id, amount), `Swing de "${channel.name}" → ${f(amount)}`);
      return `Canal "${channel.name}": swing propio ${f(amount)} (${formatMpc(amount)}).`;
    }
    this.dispatch({ type: 'setSwing', swing: amount }, `Swing → ${f(amount)}`);
    return `Swing global ajustado a ${f(amount)} (${formatMpc(amount)}).`;
  }

  // ── Mixer / efectos ────────────────────────────────────────────────────────

  private setMixer(a: Record<string, unknown>): string {
    const trackIndex = reqNumber(a, 'trackIndex');
    const track = this.mixerTrack(trackIndex);
    const patch = asObject(a['patch']);
    const commands: Command[] = [];
    const changed: string[] = [];

    const simple: Partial<Omit<MixerTrack, 'id' | 'slots' | 'sends'>> = {};
    const volumeDb = optNumber(patch, 'volumeDb');
    const volume = optNumber(patch, 'volume');
    if (volumeDb !== undefined) { simple.volume = clamp(dbToGain(volumeDb), 0, 2); changed.push(`vol ${f(volumeDb, 1)} dB`); }
    else if (volume !== undefined) { simple.volume = clamp(volume, 0, 2); changed.push(`vol ${f(gainToDb(simple.volume), 1)} dB`); }
    const pan = optNumber(patch, 'pan');
    if (pan !== undefined) { simple.pan = clamp(pan, -1, 1); changed.push(`pan ${f(simple.pan)}`); }
    const mute = optBoolean(patch, 'mute');
    if (mute !== undefined) { simple.mute = mute; changed.push(mute ? 'mute' : 'sin mute'); }
    const solo = optBoolean(patch, 'solo');
    if (solo !== undefined) { simple.solo = solo; changed.push(solo ? 'solo' : 'sin solo'); }
    const name = optString(patch, 'name');
    if (name !== undefined) { simple.name = name; changed.push(`nombre "${name}"`); }
    if (Object.keys(simple).length > 0) {
      commands.push({ type: 'patchMixerTrack', trackIndex, patch: simple });
    }

    if ('routeTo' in patch) {
      const routeTo = patch['routeTo'];
      if (routeTo !== null && (typeof routeTo !== 'number' || !Number.isInteger(routeTo))) {
        throw new ToolError('routeTo debe ser un índice de pista o null');
      }
      if (trackIndex === 0) throw new ToolError('El Master no se re-rutea');
      if (routeTo !== null) this.mixerTrack(routeTo);
      commands.push({ type: 'setRoute', trackIndex, routeTo: routeTo as number | null });
      changed.push(`ruta → ${routeTo === null ? 'ninguna' : routeTo}`);
    }

    if (commands.length === 0) throw new ToolError('El patch está vacío: nada que cambiar');
    const label = `Mixer ${trackIndex} "${track.name}"`;
    this.dispatch(
      commands.length === 1 ? commands[0]! : { type: 'batch', label, commands },
      label,
    );
    return `Pista de mixer ${trackIndex} "${track.name}" ajustada: ${changed.join(', ')}.`;
  }

  private addEffect(a: Record<string, unknown>): string {
    const trackIndex = reqNumber(a, 'trackIndex');
    const slotIndex = reqNumber(a, 'slotIndex');
    const chain = chainArg(a);
    const kind = reqString(a, 'kind') as EffectKind;
    if (!EFFECT_KINDS.includes(kind)) {
      throw new ToolError(`kind inválido "${kind}". Válidos: ${EFFECT_KINDS.join(', ')}`);
    }
    const track = this.mixerTrack(trackIndex);
    const count = chain === 'input' ? INPUT_SLOTS : MIXER_SLOTS;
    if (!Number.isInteger(slotIndex) || slotIndex < 0 || slotIndex >= count) {
      throw new ToolError(`slotIndex ${slotIndex} fuera de rango (${chainLabel(chain)}: entero 0..${count - 1})`);
    }
    const existing = chain === 'input' ? track.inputSlots?.[slotIndex] : track.slots[slotIndex];
    if (existing) {
      throw new ToolError(
        `El slot ${slotIndex} ${chainOf(chain)} de la pista ${trackIndex} ya tiene un ${existing.kind}; usa set_effect para ajustarlo o remove_effect para quitarlo`,
      );
    }

    const params = freshEffectParams(kind, chain);
    if (a['params'] !== undefined) {
      Object.assign(params, validateParams(a['params'], EFFECT_PARAMS[kind], kind));
    }
    const sidechainSource = optNumber(a, 'sidechainSource');
    if (sidechainSource !== undefined) {
      this.mixerTrack(sidechainSource);
      if (!hearsSidechain(kind)) {
        throw new ToolError(`${kind} no escucha a otra pista: sidechainSource vale con ${EFFECT_KINDS.filter(hearsSidechain).join(', ')}.`);
      }
    }
    const midiSource = this.midiSourceArg(a, kind);

    const slot: EffectSlot = {
      id: newId(),
      kind,
      enabled: true,
      mix: clamp(optNumber(a, 'mix') ?? effectMixAt(this.project, { chain, trackIndex }, kind), 0, 1),
      params,
      ...(sidechainSource !== undefined ? { sidechainSource } : {}),
      ...(typeof midiSource === 'string' ? { midiSource } : {}),
    };
    this.dispatch(
      chain === 'input'
        ? { type: 'setInputEffect', trackIndex, slotIndex, slot }
        : { type: 'setEffect', trackIndex, slotIndex, slot },
    );
    const sc = sidechainSource !== undefined ? `, sidechain desde la pista ${sidechainSource}` : '';
    const where = chain === 'input' ? ' de ENTRADA (se graba impreso en las tomas, no suena al reproducir)' : '';
    return `Efecto ${kind} insertado en pista ${trackIndex} "${track.name}", slot ${slotIndex}${where}${sc}.`;
  }

  private setEffect(a: Record<string, unknown>): string {
    const trackIndex = reqNumber(a, 'trackIndex');
    const slotIndex = reqNumber(a, 'slotIndex');
    const chain = chainArg(a);
    const slot = this.slotAt(trackIndex, slotIndex, chain);
    const commands: Command[] = [];
    const changed: string[] = [];

    if (a['params'] !== undefined) {
      const params = validateParams(a['params'], effectSpecs(slot.kind), slot.kind);
      for (const [key, value] of Object.entries(params)) {
        commands.push({
          type: chain === 'input' ? 'setInputEffectParam' : 'setEffectParam',
          trackIndex,
          slotIndex,
          key,
          value,
        });
        changed.push(`${key}=${f(value)}`);
      }
    }
    const enabled = optBoolean(a, 'enabled');
    const mix = optNumber(a, 'mix');
    const midiSource = this.midiSourceArg(a, slot.kind);
    if (enabled !== undefined || mix !== undefined || midiSource !== undefined) {
      const patch: { enabled?: boolean; mix?: number; midiSource?: string } = {};
      if (enabled !== undefined) { patch.enabled = enabled; changed.push(enabled ? 'on' : 'off'); }
      if (mix !== undefined) { patch.mix = clamp(mix, 0, 1); changed.push(`mix ${f(patch.mix)}`); }
      if (midiSource !== undefined) {
        // `null` lo quita con la marca de borrado (un `undefined` se pierde por la sala).
        patch.midiSource = midiSource ?? (UNSET as unknown as string);
        changed.push(midiSource === null ? 'sin canal MIDI' : `MIDI desde "${this.project.channels[midiSource]?.name}"`);
      }
      commands.push(
        chain === 'input'
          ? { type: 'patchInputEffect', trackIndex, slotIndex, patch }
          : { type: 'patchEffect', trackIndex, slotIndex, patch },
      );
    }

    if (commands.length === 0) throw new ToolError('Nada que cambiar: pasa params, enabled, mix o midiSource');
    const label = `Ajustar ${effectLabel(slot.kind)} en ${this.mixerTrack(trackIndex).name}`;
    this.dispatch(
      commands.length === 1 ? commands[0]! : { type: 'batch', label, commands },
      label,
    );
    return `Efecto ${slot.kind} de la pista ${trackIndex} (${chainLabel(chain)} ${slotIndex}) ajustado: ${changed.join(', ')}.`;
  }

  private removeEffect(a: Record<string, unknown>): string {
    const trackIndex = reqNumber(a, 'trackIndex');
    const slotIndex = reqNumber(a, 'slotIndex');
    const chain = chainArg(a);
    const slot = this.slotAt(trackIndex, slotIndex, chain);
    this.dispatch(
      chain === 'input'
        ? { type: 'setInputEffect', trackIndex, slotIndex, slot: null }
        : { type: 'setEffect', trackIndex, slotIndex, slot: null },
    );
    return `Efecto ${slot.kind} quitado del slot ${slotIndex} ${chainOf(chain)} de la pista ${trackIndex}.`;
  }

  /**
   * Pasa un efecto de inserts a la entrada (para GRABAR con él: la toma sale
   * impresa) o al revés, al primer hueco libre de la otra cadena. Un paso de undo.
   */
  private moveEffect(a: Record<string, unknown>): string {
    const trackIndex = reqNumber(a, 'trackIndex');
    const slotIndex = reqNumber(a, 'slotIndex');
    const to = reqString(a, 'to');
    if (to !== 'input' && to !== 'insert') throw new ToolError('to debe ser "input" o "insert"');
    const from: EffectChain = to === 'input' ? 'insert' : 'input';
    const slot = this.slotAt(trackIndex, slotIndex, from);
    const track = this.mixerTrack(trackIndex);
    const free = to === 'input'
      ? Array.from({ length: INPUT_SLOTS }, (_, i) => track.inputSlots?.[i] ?? null).indexOf(null)
      : track.slots.indexOf(null);
    if (free < 0) {
      throw new ToolError(
        to === 'input'
          ? `La entrada de la pista ${trackIndex} está llena (${INPUT_SLOTS} efectos): quita o mueve uno antes`
          : `Los inserts de la pista ${trackIndex} están llenos: libera uno antes`,
      );
    }
    this.dispatch(
      to === 'input'
        ? { type: 'moveEffectToInput', trackIndex, slotIndex }
        : { type: 'moveInputToEffect', trackIndex, slotIndex },
      to === 'input' ? `Grabar con ${slot.kind}` : `${slot.kind} a inserts`,
    );
    return to === 'input'
      ? `El ${slot.kind} de la pista ${trackIndex} pasa a la entrada (hueco ${free}): las próximas tomas se graban con él puesto.`
      : `El ${slot.kind} de la entrada de la pista ${trackIndex} pasa a inserts (slot ${free}): se aplica al reproducir, no al grabar.`;
  }

  /** Cambia qué toma suena en un clip grabado con efectos de entrada. */
  private useTake(a: Record<string, unknown>): string {
    const clipId = reqString(a, 'clipId');
    const use = reqString(a, 'use');
    if (use !== 'raw' && use !== 'printed') throw new ToolError('use debe ser "raw" (la voz cruda) o "printed" (la impresa)');
    const clip = ToolExecutor.own(this.project.clips, clipId);
    if (!clip) throw new ToolError(`No existe el clip "${clipId}" (get_project lista los clips)`);
    const take = printedTakeOf(this.project, clip.id);
    if (!take) {
      throw new ToolError(`El clip "${clipId}" no tiene toma impresa: no se grabó con efectos de entrada`);
    }
    const before = this.project.mixer.map((t) => t.slots.filter((s) => s !== null).length);
    this.dispatch(
      { type: 'usePrintedTake', clipId: clip.id, use },
      use === 'raw' ? 'Usar la voz cruda' : 'Usar la toma impresa',
    );
    if (use === 'printed') return `El clip ${clip.id} vuelve a sonar con la toma impresa.`;
    const added = this.project.mixer.reduce(
      (n, t, i) => n + t.slots.filter((s) => s !== null).length - (before[i] ?? 0),
      0,
    );
    return added > 0
      ? `El clip ${clip.id} suena con la voz cruda; su cadena de entrada (${take.chain.map((s) => s.kind).join(', ')}) se copió a los inserts de su pista para que se siga oyendo igual.`
      : `El clip ${clip.id} suena con la voz cruda (los inserts de su pista ya tenían su autotune, o no hay sitio, o su carril va al Master).`;
  }

  // ── Automatización ─────────────────────────────────────────────────────────

  private setAutomation(a: Record<string, unknown>): string {
    const track = this.playlistTrack(reqNumber(a, 'trackIndex'));
    const startBeat = boundedNumber(a, 'startBeat', 0, MAX_BEATS);
    const lengthBeats = boundedNumber(a, 'lengthBeats', 0, MAX_BEATS);
    if (lengthBeats <= 0) throw new ToolError('lengthBeats > 0');

    let targetRaw = a['targetJson'];
    if (typeof targetRaw === 'string') {
      try {
        targetRaw = JSON.parse(targetRaw) as unknown;
      } catch {
        throw new ToolError('targetJson no es JSON válido');
      }
    }
    const target = this.validateParamRef(targetRaw);

    const rawPoints = a['points'];
    if (!Array.isArray(rawPoints) || rawPoints.length === 0) {
      throw new ToolError('Falta "points": array con al menos un punto {time, value, tension?}');
    }
    if (rawPoints.length > MAX_POINTS) {
      throw new ToolError(`Demasiados puntos (${rawPoints.length} > ${MAX_POINTS})`);
    }
    const points: AutomationPoint[] = rawPoints
      .map((raw) => {
        const o = asObject(raw);
        const time = boundedNumber(o, 'time', 0, MAX_BEATS);
        return {
          id: newId(),
          time,
          value: clamp(reqNumber(o, 'value'), 0, 1),
          tension: clamp(optNumber(o, 'tension') ?? 0, -1, 1),
        };
      })
      .sort((x, y) => x.time - y.time);
    // Un punto más allá del final del clip se guardaba y no sonaba nunca,
    // mientras la respuesta lo contaba como si valiera.
    const outside = points.filter((p) => p.time > lengthBeats);
    if (outside.length > 0) {
      throw new ToolError(
        `${outside.length} punto(s) caen fuera del clip (time ${outside.map((p) => f(p.time)).join(', ')} > lengthBeats ${f(lengthBeats)}): ` +
          'time es relativo al inicio del clip y tiene que ir de 0 a lengthBeats; alarga el clip o mueve los puntos',
      );
    }

    const clip: Clip = {
      id: newId(),
      kind: 'automation',
      playlistTrackId: track.id,
      start: startBeat,
      length: lengthBeats,
      muted: false,
      target,
      points,
    };
    const what = `${target.kind}:${target.param}`;
    this.dispatch({ type: 'addClips', clips: [clip] });
    return `Clip de automatización de ${what} creado en pista "${track.name}" (beats ${f(startBeat)}–${f(startBeat + lengthBeats)}, ${points.length} puntos), id=${clip.id}.`;
  }

  /** Valida un ParamRef llegado del exterior (ids reales, formas correctas). */
  private validateParamRef(raw: unknown): ParamRef {
    const o = asObject(raw);
    const kind = reqString(o, 'kind');
    switch (kind) {
      case 'channel': {
        const ch = this.findChannel(reqString(o, 'channelId'));
        const param = reqString(o, 'param');
        if (!findParamSpec(instrumentSpecs(ch.kind), param)) {
          throw new ToolError(
            `El canal "${ch.name}" (${ch.kind}) no tiene el parámetro "${param}". Válidos: ${instrumentSpecs(ch.kind).map((s) => s.key).join(', ')}`,
          );
        }
        return { kind: 'channel', channelId: ch.id, param };
      }
      case 'channelMix': {
        const ch = this.findChannel(reqString(o, 'channelId'));
        const param = reqString(o, 'param');
        if (param !== 'volume' && param !== 'pan') {
          throw new ToolError('channelMix.param debe ser "volume" o "pan"');
        }
        return { kind: 'channelMix', channelId: ch.id, param };
      }
      case 'mixer': {
        const trackIndex = reqNumber(o, 'trackIndex');
        this.mixerTrack(trackIndex);
        const param = reqString(o, 'param');
        if (param !== 'volume' && param !== 'pan' && param !== 'stereoWidth') {
          throw new ToolError('mixer.param debe ser "volume", "pan" o "stereoWidth"');
        }
        return { kind: 'mixer', trackIndex, param };
      }
      case 'effect': {
        const trackIndex = reqNumber(o, 'trackIndex');
        const slotIndex = reqNumber(o, 'slotIndex');
        const slot = this.slotAt(trackIndex, slotIndex);
        const param = reqString(o, 'param');
        const specs = effectSpecs(slot.kind);
        if (!findParamSpec(specs, param)) {
          throw new ToolError(
            `El ${slot.kind} del slot ${slotIndex} no tiene el parámetro "${param}". Válidos: ${specs.map((s) => s.key).join(', ') || '(ninguno)'}`,
          );
        }
        return { kind: 'effect', trackIndex, slotIndex, param };
      }
      case 'transport': {
        const param = reqString(o, 'param');
        // El swing se aplica al compilar el inicio de cada nota. El kernel no
        // puede mover esas notas con una curva en runtime: confirmar ese clip
        // sería un éxito falso (la UI ya excluye ese destino).
        if (param === 'swing') {
          throw new ToolError('El swing no admite automatización; usa set_swing para ajustar el swing global.');
        }
        if (param !== 'tempo') {
          throw new ToolError('transport.param debe ser "tempo"');
        }
        return { kind: 'transport', param };
      }
      default:
        throw new ToolError(
          `ParamRef.kind inválido "${kind}" (channel | channelMix | mixer | effect | transport)`,
        );
    }
  }

  // ── Render / análisis ──────────────────────────────────────────────────────

  private compileFor(a: Record<string, unknown>): { play: PlayMode; what: string } {
    const mode = optString(a, 'mode') ?? 'song';
    if (mode === 'pattern') {
      const ref = optString(a, 'patternId');
      const pattern = ref !== undefined
        ? this.findPattern(ref)
        : this.project.patterns[patternInUse(this.project) ?? ''];
      if (!pattern) throw new ToolError('No hay patrones en el proyecto');
      return { play: { mode: 'pattern', patternId: pattern.id }, what: `patrón "${pattern.name}"` };
    }
    if (mode !== 'song') throw new ToolError('mode debe ser "song" o "pattern"');
    return { play: { mode: 'song' }, what: 'canción' };
  }

  private assertRenderCurrent(version: number): void {
    if (this.store.version !== version) {
      throw new ToolError('El proyecto cambió mientras se preparaba el audio. Repite la operación sobre el proyecto actual.');
    }
  }

  private async renderInputs(project: Project, compiled: CompiledProject): Promise<RenderInputs> {
    const inputs = this.resolveRenderInputs
      ? await this.resolveRenderInputs(project, compiled)
      : { samples: new Map<string, SampleData>(), plugins: new Map<string, string>() };
    // Comprobar los mapas, no confiar en que un host siempre enumerará sus
    // errores. Un análisis parcial podría recomendar cambios destructivos a
    // una mezcla que en realidad está completa en vivo.
    const missingSamples = [...neededSampleIds(compiled)].filter((id) => !inputs.samples.has(id));
    const missingPlugins = [...neededPluginIds(compiled)].filter((id) => !inputs.plugins.get(id));
    if (missingSamples.length || missingPlugins.length) {
      const missing = [
        missingSamples.length ? `muestras: ${missingSamples.map((id) => project.samples[id]?.name ?? id).join(', ')}` : '',
        missingPlugins.length ? `plugins: ${missingPlugins.join(', ')}` : '',
      ].filter(Boolean).join('; ');
      throw new ToolError(`Audio incompleto: faltan ${missing}. No se generó audio ni se aplicaron consejos de mezcla.`);
    }
    return inputs;
  }

  /** El render inyectado (worker) o, sin host, el directo del motor. */
  private async renderAudio(compiled: CompiledProject, opts: BridgeRenderOptions): Promise<RenderResult> {
    return this.renderFn ? this.renderFn(compiled, opts) : renderProject(compiled, opts);
  }

  private async render(a: Record<string, unknown>): Promise<string> {
    if (!this.saveFile) {
      throw new ToolError(
        'Guardar no disponible: el puente de archivos no está conectado en esta sesión (falta saveFile)',
      );
    }
    const { play, what } = this.compileFor(a);
    const version = this.store.version;
    const project = structuredClone(this.project);
    const compiled = compileProject(project, play);
    if (compiled.events.length === 0 && compiled.audioClips.length === 0) {
      throw new ToolError(
        play.mode === 'song'
          ? 'La playlist no tiene clips con notas; usa arrange_clip o renderiza con mode "pattern"'
          : 'El patrón no tiene notas',
      );
    }

    const inputs = await this.renderInputs(project, compiled);
    this.assertRenderCurrent(version);
    const { left, right, sampleRate } = await this.renderAudio(compiled, { sampleRate: 44100, tailSeconds: 2, ...inputs });
    const analysis = analyzeMix(left, right, sampleRate);
    const wav = encodeWav(left, right, sampleRate, 16);

    const title = project.meta.title || 'orbit';
    const suggested = optString(a, 'path')
      ?? `${`${title} — ${what}`.replace(/[\\/:*?"<>|]/g, '_')}.wav`;
    const finalPath = await this.saveFile(suggested, wav);

    const seconds = left.length / sampleRate;
    return (
      `WAV renderizado (${what}) y guardado en ${finalPath}.\n` +
      `Duración ${f(seconds, 1)} s · peak ${f(analysis.peakDb, 1)} dBFS · LUFS integrado: ${f(analysis.lufsIntegrated, 1)}.`
    );
  }

  /**
   * Render en memoria de lo que haya que analizar: la canción si la playlist
   * tiene contenido y, si no, el primer patrón con notas.
   */
  private async renderForAnalysis(): Promise<{ analysis: MixAnalysis; what: string; seconds: number; lengthBeats: number; version: number }> {
    const version = this.store.version;
    const project = structuredClone(this.project);
    let play: PlayMode = { mode: 'song' };
    let what = 'canción';
    let compiled = compileProject(project, play);
    if (compiled.events.length === 0 && compiled.audioClips.length === 0) {
      const withNotes = project.patternOrder
        .map((id) => project.patterns[id])
        .find((p) => p && Object.values(p.notes).some((n) => n.length > 0));
      if (!withNotes) {
        throw new ToolError('El proyecto no tiene notas todavía: nada que analizar');
      }
      play = { mode: 'pattern', patternId: withNotes.id };
      what = `patrón "${withNotes.name}"`;
      compiled = compileProject(project, play);
    }
    const inputs = await this.renderInputs(project, compiled);
    this.assertRenderCurrent(version);
    const { left, right, sampleRate } = await this.renderAudio(compiled, { sampleRate: 44100, tailSeconds: 1, ...inputs });
    return {
      analysis: analyzeMix(left, right, sampleRate),
      what,
      seconds: left.length / sampleRate,
      lengthBeats: compiled.lengthBeats,
      version,
    };
  }

  private async analyzeMixTool(): Promise<string> {
    const { analysis: m, what, seconds, lengthBeats, version } = await this.renderForAnalysis();
    this.assertRenderCurrent(version);
    if (m.peakDb < -60 || !Number.isFinite(m.stereoCorrelation)) {
      throw new ToolError(
        'La mezcla está en silencio: no hay nada que medir. Revisa mutes, samples sin cargar y clips muted.',
      );
    }
    const toTarget = -14 - m.lufsIntegrated;
    return [
      `Análisis de mezcla (${what}, ${f(lengthBeats)} beats, ${f(seconds, 1)} s render):`,
      `- LUFS integrado: ${f(m.lufsIntegrated, 1)} (para -14 LUFS de streaming: ${toTarget >= 0 ? '+' : ''}${f(toTarget, 1)} dB)`,
      `- Peak: ${f(m.peakDb, 1)} dBFS`,
      `- Bandas (dB rel. al total): low ${f(m.bands.low, 1)} · low-mid ${f(m.bands.lowMid, 1)} · high-mid ${f(m.bands.highMid, 1)} · high ${f(m.bands.high, 1)}`,
      `- Correlación estéreo: ${f(m.stereoCorrelation)}`,
    ].join('\n');
  }

  // ── Consejo de mezcla ──────────────────────────────────────────────────────

  /** Foto de una pista de mixer para el asistente (qué efectos tiene ya). */
  private trackSlots(index: number): TrackSlots {
    const track = this.mixerTrack(index);
    return {
      index,
      name: track.name,
      slots: track.slots.map((s) => (s ? s.kind : null)),
      // Lo que se graba impreso (v3.20): el asesor no lo toca, pero lo ve.
      ...(track.inputSlots?.some((s) => s !== null)
        ? { inputSlots: track.inputSlots.map((s) => (s && s.enabled ? s.kind : null)) }
        : null),
    };
  }

  /**
   * Busca la pista de mixer de un papel (voz, 808, beat): primero por el
   * nombre de la propia pista, y si no, por el canal que la alimenta.
   */
  private findRoleTrack(
    nameRe: RegExp,
    channelKinds: InstrumentKind[],
  ): TrackSlots | undefined {
    const p = this.project;
    for (let i = 1; i < p.mixer.length; i++) {
      const track = p.mixer[i];
      if (track && nameRe.test(track.name)) return this.trackSlots(i);
    }
    for (const id of p.channelOrder) {
      const ch = p.channels[id];
      if (!ch) continue;
      // Igual que arriba: la pista efectiva, que con carpeta-bus no es la suya.
      const track = trackOfChannel(p, id);
      if (track === 0) continue;
      if (nameRe.test(ch.name) || channelKinds.includes(ch.kind)) {
        return this.trackSlots(track);
      }
    }
    return undefined;
  }

  private async adviseMixTool(a: Record<string, unknown>): Promise<string> {
    const { analysis, what, version } = await this.renderForAnalysis();
    this.assertRenderCurrent(version);
    if (analysis.peakDb < -60 || !Number.isFinite(analysis.stereoCorrelation)) {
      throw new ToolError(
        'La mezcla está en silencio: no hay nada que medir. Revisa mutes, samples sin cargar y clips muted.',
      );
    }

    const genreArg = optString(a, 'genre') ?? 'auto';
    const genres: MixGenre[] = ['trap', 'boombap', 'reggaeton', 'generico'];
    if (genreArg !== 'auto' && !genres.includes(genreArg as MixGenre)) {
      throw new ToolError(`genre inválido "${genreArg}". Válidos: ${genres.join(', ')}, auto`);
    }
    const resolved =
      genreArg === 'auto'
        ? resolveMixGenre({ song: this.composer.songGenre(), bpm: this.project.tempo })
        : { genre: genreArg as MixGenre, note: `criterio ${GENRE_LABELS[genreArg as MixGenre]}, el pedido` };
    const genre = resolved.genre;

    const targetLufs = optNumber(a, 'targetLufs') ?? STREAMING_LUFS;
    if (targetLufs < -30 || targetLufs > -6) {
      throw new ToolError('targetLufs fuera de rango -30..-6');
    }

    const explicit = (key: string): TrackSlots | undefined => {
      const index = optNumber(a, key);
      if (index === undefined) return undefined;
      if (index === 0) throw new ToolError(`${key} no puede ser el master (0)`);
      return this.trackSlots(index);
    };

    // La voz, con el MISMO detector que el botón «Voz por encima del beat»
    // (`findVoiceTrack`: nombre de la pista, de su carril o de su canal —«Adlibs»,
    // «Coros», «Toma 3»…—, un Autotune o un canal Vox); y, si no, por el canal
    // que la alimenta a través de una carpeta con bus.
    const voiceIndex = findVoiceTrack(this.project);
    const voice =
      explicit('voiceTrack') ??
      (voiceIndex !== null ? this.trackSlots(voiceIndex) : this.findRoleTrack(VOICE_NAME, ['vox']));
    const low = explicit('lowTrack') ?? this.findRoleTrack(LOW_NAME, ['sub808']);
    const beat = explicit('beatTrack') ?? this.findRoleTrack(/beat|instrumental|pista base/i, []);

    const ctx: MixContext = {
      genre,
      targetLufs,
      master: this.trackSlots(0),
      ...(voice ? { voice } : null),
      // El beat solo tiene sentido si es OTRA pista distinta de la voz.
      ...(beat && beat.index !== voice?.index ? { beat } : null),
      ...(low ? { low } : null),
    };

    const advice = adviseMix(analysis, ctx);
    const detected = [
      voice ? `voz = mixer ${voice.index} "${voice.name}"` : 'voz no detectada',
      low ? `808/sub = mixer ${low.index} "${low.name}"` : null,
      ctx.beat ? `beat = mixer ${ctx.beat.index} "${ctx.beat.name}"` : null,
    ].filter(Boolean);

    const parts = [
      formatAdvice(advice, analysis, what),
      '',
      `Género: ${resolved.note}.`,
      `Pistas: ${detected.join(' · ')}.`,
    ];
    if (optBoolean(a, 'apply') === true) {
      parts.push(this.applyAdvice(advice));
    } else {
      parts.push('Nada aplicado todavía: repite con apply=true para dejarlo puesto (un solo undo).');
    }
    return parts.join('\n');
  }

  /**
   * Aplica la cadena propuesta como UN comando batch (un paso de undo).
   *
   * Los comandos salen de `adviceCommands`, lo mismo que aplica la acción de
   * mezcla de la UI: aquí había una copia que ya se había separado (lanzaba con
   * una clave de parámetro desconocida donde la original la salta) y cada
   * arreglo había que hacerlo dos veces. El texto sí es propio: las respuestas
   * al modelo van en español fijo, y los `done` de `adviceCommands` siguen el
   * idioma de la interfaz.
   */
  private applyAdvice(advice: MixAdvice): string {
    const { commands } = adviceCommands(advice, { newId });
    const done = [
      ...advice.chain.map((step) =>
        step.existing
          ? `ajustado ${step.kind} en mixer ${step.trackIndex} (slot ${step.slotIndex})`
          : `${step.kind} en mixer ${step.trackIndex} (slot ${step.slotIndex})`,
      ),
      ...advice.gains.map((gain) => `fader de mixer ${gain.trackIndex} a ${f(gain.volumeDb, 1)} dB`),
    ];
    if (commands.length === 0) return 'No había nada que aplicar.';
    const label = `Cadena de mezcla (${advice.chain.length} efecto(s))`;
    this.dispatch(
      commands.length === 1 ? commands[0]! : { type: 'batch', label, commands },
      label,
    );
    return `Aplicado en un solo paso de undo: ${done.join(', ')}.`;
  }

  // ── Voz por encima del beat ───────────────────────────────────────────────

  /**
   * La regla del producto como tool: el mismo `planVoiceOverBeat` que el botón
   * del mixer, despachado en UN paso de undo de Claude. Sin ella, Claude tenía
   * que reconstruirla a mano con add_effect + set_mixer.
   */
  private voiceOverBeat(a: Record<string, unknown>): string {
    const voiceTrack = optNumber(a, 'voiceTrack');
    if (voiceTrack !== undefined) {
      if (voiceTrack === 0) throw new ToolError('voiceTrack no puede ser el master (0)');
      this.mixerTrack(voiceTrack);
    }
    let beatTracks: number[] | undefined;
    if (a['beatTracks'] !== undefined) {
      beatTracks = reqArray(a, 'beatTracks').map((v, i) => {
        if (typeof v !== 'number' || !Number.isInteger(v) || v <= 0) {
          throw new ToolError(`beatTracks[${i}] debe ser una pista de mixer (entero >= 1)`);
        }
        this.mixerTrack(v);
        return v;
      });
      if (beatTracks.length === 0) throw new ToolError('beatTracks vacío: quita el parámetro para que se detecten');
    }
    const plan = planVoiceOverBeat(this.project, {
      ...(voiceTrack !== undefined ? { voiceTrack } : {}),
      ...(beatTracks !== undefined ? { beatTracks } : {}),
      say: (es) => es,
    });
    if (!plan.ok) throw new ToolError(plan.error);
    this.dispatch(plan.command, 'Voz por encima del beat');
    const beats = plan.beats.map((b) => `${b.index} "${b.name}"`).join(', ');
    const lines = [
      `${plan.summary}.`,
      `Voz = mixer ${plan.voice.index} "${plan.voice.name}"; beat = mixer ${beats}. Un paso de undo.`,
    ];
    if (plan.skipped.length > 0) lines.push(`Sin tocar: ${plan.skipped.join(' ')}`);
    return lines.join('\n');
  }

  // ── Librería de sonidos ───────────────────────────────────────────

  /** Sin acentos, sin mayúsculas: buscar "percusion" tiene que encontrar "percusión". */
  private static plano(text: string): string {
    return text
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase();
  }

  private libraryOrFail(): LibraryFn {
    if (!this.library) {
      throw new ToolError(
        'La librería no está disponible en esta sesión (falta el puente del browser)',
      );
    }
    return this.library;
  }

  /**
   * Qué hay en el browser. Existe porque sin esto la única forma de que un
   * sonido del pack llegue a un canal era que el usuario lo arrastrase a mano:
   * el puente podía escribir notas pero no elegir con qué sonaban.
   */
  private async listLibrary(a: Record<string, unknown>): Promise<string> {
    const all = await this.libraryOrFail().list();
    if (all.length === 0) {
      return 'La librería está vacía: no hay pack de fábrica instalado ni packs generados.';
    }

    const busca = optString(a, 'busca');
    const pack = optString(a, 'pack');
    const categoria = optString(a, 'categoria');
    const limite = Math.max(1, Math.round(optNumber(a, 'limite') ?? 120));

    const needle = busca ? ToolExecutor.plano(busca) : null;
    const filtered = all.filter((sound) => {
      if (pack && !ToolExecutor.plano(sound.pack).includes(ToolExecutor.plano(pack))) return false;
      if (categoria && ToolExecutor.plano(sound.category) !== ToolExecutor.plano(categoria)) return false;
      if (!needle) return true;
      const haystack = ToolExecutor.plano(
        [sound.name, sound.category, sound.subcategory ?? '', sound.pack, ...sound.tags].join(' '),
      );
      return haystack.includes(needle);
    });

    if (filtered.length === 0) {
      const que = [busca && `"${busca}"`, pack && `pack "${pack}"`, categoria && `categoría "${categoria}"`]
        .filter(Boolean)
        .join(', ');
      return `Ningún sonido cuadra con ${que || 'el filtro'}. Hay ${all.length} en la librería.`;
    }

    const shown = filtered.slice(0, limite);
    const porPack = new Map<string, LibrarySound[]>();
    for (const sound of shown) {
      const list = porPack.get(sound.pack) ?? [];
      list.push(sound);
      porPack.set(sound.pack, list);
    }

    const lines: string[] = [
      `${filtered.length} sonido(s)${filtered.length > shown.length ? `, muestro ${shown.length}` : ''}:`,
    ];
    for (const [nombre, sounds] of porPack) {
      lines.push(`\n${nombre} (${sounds.length}):`);
      for (const sound of sounds) {
        // El BPM y la nota son lo que decide si un loop entra en el proyecto o
        // no: van en la línea, no escondidos detrás de otra llamada.
        const extra = [
          sound.bpm !== undefined ? `${f(sound.bpm)} BPM` : null,
          sound.keyRoot ? sound.keyRoot : null,
          `${f(sound.durationSec, 2)} s`,
        ]
          .filter(Boolean)
          .join(' · ');
        const grupo = sound.subcategory ? `${sound.category}/${sound.subcategory}` : sound.category;
        // El id va impreso: `load_sample` lo acepta y sin él dos packs con el
        // mismo nombre visible ("Kick Trap 01" de fábrica y "Kick trap 01"
        // generado) dejan la tool en un callejón sin salida.
        lines.push(`  - "${sound.name}" · ${grupo} · ${extra} · id=${sound.id}`);
      }
    }
    lines.push('\nPara meterlos en el proyecto: load_sample con sus nombres o con el id que sale aquí.');
    return lines.join('\n');
  }

  /**
   * Un canal sampler por sonido, lo mismo que arrastrarlos al rack.
   *
   * La resolución por NOMBRE es deliberada: los ids del manifest
   * (`pack:drums/warehouse/kick-hard-groove-01`) no se pueden teclear de memoria
   * y el nombre visible sí. Un nombre ambiguo se rechaza diciendo cuáles
   * coincidían, en vez de elegir uno a ciegas.
   */
  private async loadSample(a: Record<string, unknown>): Promise<string> {
    const library = this.libraryOrFail();
    const raw = a['sonidos'];
    if (!Array.isArray(raw) || raw.length === 0) {
      throw new ToolError('Falta "sonidos": una lista de nombres o ids de la librería');
    }
    const wanted = raw.map((x, i) => {
      if (typeof x !== 'string' || x.trim() === '') {
        throw new ToolError(`"sonidos[${i}]" debe ser un nombre o id no vacío`);
      }
      return x.trim();
    });

    const mixerTrack = optNumber(a, 'mixerTrack');
    if (mixerTrack !== undefined) this.mixerTrack(mixerTrack);

    const all = await library.list();
    const ids: string[] = [];
    for (const query of wanted) {
      const exact = all.filter(
        (s) => s.id === query || ToolExecutor.plano(s.name) === ToolExecutor.plano(query),
      );
      const candidates = exact.length > 0
        ? exact
        : all.filter((s) => ToolExecutor.plano(s.name).includes(ToolExecutor.plano(query)));

      if (candidates.length === 0) {
        throw new ToolError(`No hay ningún sonido "${query}" en la librería (mira list_library)`);
      }
      if (candidates.length > 1) {
        const nombres = candidates.slice(0, 6).map((s) => `"${s.name}" (id ${s.id})`).join(', ');
        throw new ToolError(
          `"${query}" cuadra con ${candidates.length} sonidos (${nombres}${candidates.length > 6 ? '…' : ''}): concreta con uno de los ids`,
        );
      }
      ids.push(candidates[0]!.id);
    }

    // Los canales Y su ruteo salen del MISMO dispatch —el renderer hacia
    // dentro— con origin 'claude': la tool promete "UN solo paso de undo" y
    // antes eran dos entradas, la primera además como cambio local (Claude no
    // podía deshacerla).
    const total = ids.length;
    const label = mixerTrack !== undefined
      ? `Cargar ${total} sonido(s) de la librería al mixer ${mixerTrack}`
      : `Cargar ${total} sonido(s) de la librería`;
    const created = await library.load(ids, {
      ...(mixerTrack !== undefined ? { mixerTrack } : {}),
      origin: 'claude',
      label,
    });
    if (created.length === 0) throw new ToolError('No se pudo cargar ningún sonido');

    const destino = mixerTrack !== undefined ? `, en el mixer ${mixerTrack}` : '';
    const lista = created.map((c) => `  - "${c.name}" id=${c.id}`).join('\n');
    return `${created.length} canal(es) sampler creados${destino}:\n${lista}`;
  }

  // ── Packs de sonidos a medida ─────────────────────────────────────

  /**
   * "Dame 12 hats de drill": el encargo se valida aquí (la familia es
   * obligatoria y el estilo tiene que existir) y el trabajo sucio —renderizar
   * con el motor y escribir los WAV— lo hace el renderer por la función
   * inyectada, igual que con los WAV de `render`.
   */
  private async generatePackTool(a: Record<string, unknown>): Promise<string> {
    if (!this.generatePack) {
      throw new ToolError(
        'Generar packs no está disponible en esta sesión (falta el puente de la librería)',
      );
    }
    const family = a['family'];
    if (!isPackFamily(family)) {
      throw new ToolError(
        `Familia desconocida: "${String(family)}". Válidas: ${PACK_FAMILIES.join(', ')}`,
      );
    }
    const request: PackRequest = { family };

    const style = a['style'];
    if (style !== undefined) {
      // Acepta también los géneros del compositor: reggaeton/neoperreo → latin, rave → techno.
      const packStyle = normalizePackStyle(style);
      if (packStyle === null) {
        throw new ToolError(
          `Estilo desconocido: "${String(style)}". Válidos: ${PACK_STYLES.join(', ')} ` +
            `(y sus equivalentes: ${Object.entries(PACK_STYLE_ALIASES).map(([k, v]) => `${k} = ${v}`).join(', ')})`,
        );
      }
      request.style = packStyle;
    }

    const count = a['count'];
    if (count !== undefined) {
      if (typeof count !== 'number' || !Number.isFinite(count)) {
        throw new ToolError('count debe ser un número');
      }
      request.count = Math.round(clamp(count, 1, MAX_PACK_SOUNDS));
    }

    const name = a['name'];
    if (typeof name === 'string' && name.trim() !== '') request.name = name.trim();
    const key = a['key'];
    if (typeof key === 'string' && key.trim() !== '') {
      // Con bemol también («Bb» → «A#»), como compose_beat o riff.
      const clean = normalizePackKey(key);
      if (clean === null) {
        throw new ToolError(
          `Tonalidad desconocida: "${key}". Válidas: ${packKeys().join(', ')} (o con bemol: Db, Eb, Gb, Ab, Bb)`,
        );
      }
      request.key = clean;
    }
    const seed = a['seed'];
    if (typeof seed === 'number' && Number.isFinite(seed)) request.seed = Math.round(seed);

    const addChannels = a['addChannels'] === true;
    const generate = this.generatePack;
    const { pack, repeated } = await this.packOnce({ request, addChannels }, () =>
      generate(request, {
        addChannels,
        origin: 'claude',
        label: `Generar pack "${request.name ?? request.family}"`,
      }),
    );
    if (repeated) {
      return (
        `Ese mismo encargo ya se generó hace un momento: es el pack "${pack.name}" (${pack.count} sonidos en ${pack.dir}). ` +
        'No se ha generado otra copia (mismo encargo + misma semilla = mismo pack). ' +
        'Para variaciones distintas, repite con otra `seed`.'
      );
    }
    const added =
      pack.added > 0 ? ` Y ${pack.added} canal(es) sampler nuevos en el proyecto.` : '';
    return (
      `Pack "${pack.name}" generado: ${pack.count} sonidos (${f(pack.seconds, 2)} s de audio) en ${pack.dir}.
` +
      `Ya está en el browser, sección "Packs generados": se arrastran al rack o a la playlist como los de fábrica.${added}`
    );
  }

  /** Encargos de pack recientes (o en marcha), por su contenido. Ver `packOnce`. */
  private readonly recentPacks = new Map<string, { at: number; pending: Promise<GeneratedPackInfo> }>();

  /**
   * Un encargo de pack IDÉNTICO a uno reciente no genera otra copia.
   *
   * Un pack de beats puede tardar más que los 60 s que el main espera: Claude
   * recibe «no respondió», repite la llamada (con un id de petición nuevo, así
   * que no sirve casar por id) y salía un pack duplicado con slug «-2» y, con
   * `addChannels`, los canales dos veces. El pack es determinista (mismo
   * encargo + misma semilla = mismos sonidos), así que la identidad útil es el
   * encargo: si está en marcha, se espera a ese; si terminó hace menos de
   * `PACK_REPEAT_WINDOW_MS`, se devuelve el que salió. Un encargo que falló se
   * olvida y se puede reintentar.
   */
  private async packOnce(
    key: { request: PackRequest; addChannels: boolean },
    run: () => Promise<GeneratedPackInfo>,
  ): Promise<{ pack: GeneratedPackInfo; repeated: boolean }> {
    const id = JSON.stringify([
      key.request.family, key.request.style ?? null, key.request.count ?? null, key.request.name ?? null,
      key.request.key ?? null, key.request.seed ?? null, key.addChannels,
    ]);
    const now = Date.now();
    for (const [k, v] of this.recentPacks) if (now - v.at > PACK_REPEAT_WINDOW_MS) this.recentPacks.delete(k);
    const hit = this.recentPacks.get(id);
    if (hit) return { pack: await hit.pending, repeated: true };
    const pending = run();
    this.recentPacks.set(id, { at: now, pending });
    try {
      const pack = await pending;
      // La ventana cuenta desde que TERMINA: es cuando llega el reintento.
      this.recentPacks.set(id, { at: Date.now(), pending });
      return { pack, repeated: false };
    } catch (err) {
      this.recentPacks.delete(id);
      throw err;
    }
  }

  // ── Undo / redo ──────────────────────────────────────────────────────────

  // ── Edición de notas: riff y transformaciones ──────────────────────────────

  private riffTool(a: Record<string, unknown>): string {
    const pattern = this.findPattern(reqString(a, 'patternId'));
    const channel = this.findChannel(reqString(a, 'channelId'));
    const root = parseKeyRoot(a['key']) ?? 0;
    const scaleName = parseScale(a['scale']) ?? 'Menor natural';
    const bpb = this.project.timeSig.num;
    const bars = Math.round(optBoundedNumber(a, 'bars', 1, 64) ?? Math.max(1, Math.round(pattern.length / bpb)));
    const character = (optString(a, 'character') ?? 'sincopado') as RiffCharacter;
    if (!['sostenido', 'sincopado', 'puntillo'].includes(character)) {
      throw new ToolError('character: sostenido | sincopado | puntillo');
    }
    const seed = Math.floor(optBoundedNumber(a, 'seed', 0, 0xffffffff) ?? Math.random() * 0xffffffff) >>> 0;
    const notes = riff({
      seed,
      root,
      scale: SCALES[scaleName]!,
      bars,
      beatsPerBar: bpb,
      density: optBoundedNumber(a, 'density', 1, 32) ?? 4,
      octaveLow: Math.round(optBoundedNumber(a, 'octave', 0, 9) ?? 5),
      octaves: Math.round(optBoundedNumber(a, 'octaves', 1, 3) ?? 1),
      character,
    });
    const replace = optBoolean(a, 'replace') ?? true;
    const commands: Command[] = [];
    const existing = pattern.notes[channel.id] ?? [];
    if (replace && existing.length > 0) {
      commands.push({ type: 'removeNotes', patternId: pattern.id, channelId: channel.id, noteIds: existing.map((n) => n.id) });
    }
    commands.push({ type: 'addNotes', patternId: pattern.id, channelId: channel.id, notes });
    const end = bars * bpb;
    if (end > pattern.length) commands.push({ type: 'patchPattern', patternId: pattern.id, patch: { length: end } });
    this.dispatch({ type: 'batch', label: 'Riff', commands }, `Riff en "${channel.name}"`);
    return `Riff de ${notes.length} notas (${scaleName}, semilla ${seed}) en "${channel.name}" / "${pattern.name}"${replace ? ', sustituyendo lo que había' : ''}.`;
  }

  private transformNotes(a: Record<string, unknown>): string {
    const pattern = this.findPattern(reqString(a, 'patternId'));
    const channel = this.findChannel(reqString(a, 'channelId'));
    const op = reqString(a, 'op');
    const notes = pattern.notes[channel.id] ?? [];
    if (notes.length === 0) throw new ToolError(`"${channel.name}" no tiene notas en "${pattern.name}"`);
    const seed = Math.floor(optBoundedNumber(a, 'seed', 0, 0xffffffff) ?? 1) >>> 0;
    let next: Note[];
    let added: Note[] | null = null;
    switch (op) {
      case 'humanize':
        next = humanize(notes, {
          timing: optBoundedNumber(a, 'amount', 0, 0.5) ?? 0.02,
          velocity: optBoundedNumber(a, 'velocity', 0, 1) ?? 0.08,
          seed,
        });
        break;
      case 'strum':
        next = strum(notes, {
          spread: optBoundedNumber(a, 'amount', 0, 2) ?? 0.12,
          direction: optString(a, 'direction') === 'down' ? 'down' : 'up',
        });
        break;
      case 'arpeggiate': {
        const mode = (optString(a, 'mode') ?? 'up') as ArpMode;
        if (!['up', 'down', 'updown', 'downup', 'alternate', 'random', 'chord'].includes(mode)) {
          throw new ToolError('mode: up | down | updown | downup | alternate | random | chord');
        }
        const rate = optBoundedNumber(a, 'grid', 0.03125, 4) ?? 0.25;
        const octaves = Math.round(optBoundedNumber(a, 'octaves', 1, 4) ?? 1);
        assertNoteBudget(op, notes.length, estimateArpNotes(notes, rate, mode === 'chord' ? octaves : 0));
        next = arpeggiate(notes, { rate, mode, octaves, seed });
        break;
      }
      case 'chop': {
        const grid = optBoundedNumber(a, 'grid', 0.03125, 4) ?? 0.25;
        assertNoteBudget(op, notes.length, estimateChopNotes(notes, grid));
        next = chop(notes, { grid });
        break;
      }
      case 'chordify': {
        const raw = a['intervals'];
        const intervals: unknown[] = Array.isArray(raw) ? raw : [0, 4, 7];
        if (
          intervals.length === 0 ||
          intervals.length > 8 ||
          !intervals.every((x) => typeof x === 'number' && Number.isInteger(x) && x >= -24 && x <= 24)
        ) {
          throw new ToolError('intervals: de 1 a 8 semitonos enteros (-24..24), p. ej. [0,3,7]');
        }
        const scaleName = parseScale(a['scale']);
        added = chordify(notes, {
          intervals: intervals as number[],
          ...(scaleName ? { scale: SCALES[scaleName]!, root: parseKeyRoot(a['key']) ?? 0 } : null),
          existing: notes,
        });
        next = notes;
        break;
      }
      case 'transpose': {
        // Obligatorio: olvidarlo subía una octava entera sin decir nada.
        if (a['amount'] === undefined || a['amount'] === null) {
          throw new ToolError('transpose necesita amount (semitonos, -48..48; p. ej. 12 = una octava arriba)');
        }
        const semis = Math.round(boundedNumber(a, 'amount', -48, 48));
        next = notes.map((n) => ({ ...n, key: clamp(n.key + semis, 0, 127) }));
        break;
      }
      case 'quantize': {
        const grid = optBoundedNumber(a, 'grid', 0.03125, 4) ?? 0.25;
        const strength = optBoundedNumber(a, 'amount', 0, 1) ?? 1;
        next = notes.map((n) => {
          const target = Math.round(n.start / grid) * grid;
          return { ...n, start: Math.max(0, n.start + (target - n.start) * strength) };
        });
        break;
      }
      case 'velocity': {
        const scale = optBoundedNumber(a, 'amount', 0, 2) ?? 1;
        next = notes.map((n) => ({ ...n, velocity: clamp(n.velocity * scale, 0.02, 1) }));
        break;
      }
      default:
        throw new ToolError('op: humanize | strum | arpeggiate | chop | chordify | transpose | quantize | velocity');
    }
    // Red de seguridad tras calcular (la estimación de arriba es la que evita
    // gastar la memoria; esta cubre a chordify y a cualquier op futura).
    assertNoteBudget(op, notes.length, added ? notes.length + added.length : next.length);
    const commands: Command[] = [];
    if (added) {
      if (added.length === 0) return 'chordify no añadió nada (las notas ya formaban esos acordes).';
      commands.push({ type: 'addNotes', patternId: pattern.id, channelId: channel.id, notes: added });
    } else {
      // Sustituir entero, con ids nuevos: es UN paso de undo y no depende de qué
      // ids conserve cada transformación.
      commands.push({ type: 'removeNotes', patternId: pattern.id, channelId: channel.id, noteIds: notes.map((n) => n.id) });
      commands.push({
        type: 'addNotes',
        patternId: pattern.id,
        channelId: channel.id,
        notes: next.map((n) => ({ ...n, id: newId() })),
      });
    }
    this.dispatch({ type: 'batch', label: `Notas: ${op}`, commands }, `Notas: ${op} en "${channel.name}"`);
    const count = added ? added.length : next.length;
    return `${op} aplicado a "${channel.name}" / "${pattern.name}": ${added ? `${count} notas añadidas` : `${notes.length} → ${count} notas`}.`;
  }

  // ── Borrar canales y patrones ──────────────────────────────────────────────

  private deleteChannel(a: Record<string, unknown>): string {
    const channel = this.findChannel(reqString(a, 'channelId'));
    this.dispatch({ type: 'removeChannel', channelId: channel.id }, `Borrar canal "${channel.name}"`);
    return `Canal "${channel.name}" borrado (con sus notas). undo lo devuelve.`;
  }

  private deletePattern(a: Record<string, unknown>): string {
    const pattern = this.findPattern(reqString(a, 'patternId'));
    if (this.project.patternOrder.length <= 1) throw new ToolError('No se puede borrar el último patrón');
    this.dispatch({ type: 'removePattern', patternId: pattern.id }, `Borrar patrón "${pattern.name}"`);
    return `Patrón "${pattern.name}" borrado (y sus clips de la playlist). undo lo devuelve.`;
  }

  // ── Secciones del arreglo ──────────────────────────────────────────────────

  private sectionsTool(a: Record<string, unknown>): string {
    const action = reqString(a, 'action');
    const p = this.project;
    const bpb = p.timeSig.num;
    const sections = Object.values(p.sections ?? {})
      .filter((s) => s.arrangementId === p.activeArrangementId)
      .sort((x, y) => x.start - y.start);
    if (action === 'list') {
      if (sections.length === 0) return 'El arrangement activo no tiene secciones.';
      return sections
        .map((s) => `- "${s.name}"${s.kind ? ` (${s.kind})` : ''} id=${s.id}: compás ${f(s.start / bpb)}–${f((s.start + s.length) / bpb)}`)
        .join('\n');
    }
    if (action === 'add') {
      const name = reqString(a, 'name').slice(0, 60);
      const startBar = optBoundedNumber(a, 'startBar', 0, MAX_BEATS / bpb) ?? 0;
      const bars = optBoundedNumber(a, 'bars', 0.25, 1024) ?? 4;
      const kind = optString(a, 'kind');
      if (kind !== undefined && !['intro', 'build', 'drop', 'break', 'outro'].includes(kind)) {
        throw new ToolError('kind: intro | build | drop | break | outro');
      }
      const section: ArrangementSection = {
        id: newId(),
        arrangementId: p.activeArrangementId,
        name,
        start: startBar * bpb,
        length: bars * bpb,
        ...(kind ? { kind: kind as NonNullable<ArrangementSection['kind']> } : null),
      };
      this.dispatch({ type: 'addSections', sections: [section] }, `Sección "${name}"`);
      return `Sección "${name}" añadida en el compás ${f(startBar)} (${f(bars)} compases), id=${section.id}.`;
    }
    if (action === 'remove') {
      const id = reqString(a, 'sectionId');
      const hit = sections.find((s) => s.id === id || s.name.toLowerCase() === id.toLowerCase());
      if (!hit) throw new ToolError(`No existe la sección "${id}"`);
      this.dispatch({ type: 'removeSections', sectionIds: [hit.id] }, `Quitar sección "${hit.name}"`);
      return `Sección "${hit.name}" quitada (los clips siguen en su sitio).`;
    }
    throw new ToolError('action: list | add | remove');
  }

  /**
   * `tune_to_song`: valida aquí (clip de audio, estilo, rangos, tonalidad) y
   * delega en el host la operación del editor. La respuesta dice contra qué se
   * afinó, cuánto se movió cada nota y el error medio antes/después.
   */
  private async tuneToSong(a: Record<string, unknown>): Promise<string> {
    const clipId = reqString(a, 'clipId');
    const clip = ToolExecutor.own(this.project.clips, clipId);
    if (!clip) throw new ToolError(`No existe el clip "${clipId}". get_project lista los clips de cada pista.`);
    if (clip.kind !== 'audio' || !clip.sampleId) {
      throw new ToolError(`El clip "${clipId}" no es de audio: solo se afinan tomas de voz.`);
    }
    const styleRaw = optString(a, 'style');
    if (styleRaw !== undefined && !(TUNE_STYLES as readonly string[]).includes(styleRaw)) {
      throw new ToolError(`style "${styleRaw}" no existe. Válidos: ${TUNE_STYLES.join(', ')}`);
    }
    const root = parseKeyRoot(a['key']);
    const scaleName = parseScale(a['scale']);
    if (scaleName !== undefined && root === undefined) {
      throw new ToolError('scale necesita key (la tónica): p. ej. key "D", scale "menor".');
    }
    const request: TuneVoiceRequest = {
      ...(styleRaw !== undefined ? { style: styleRaw as VocalTuneStyle } : {}),
      ...optField('retuneMs', optBoundedNumber(a, 'retuneMs', 0, 1000)),
      ...optField('humanize', optBoundedNumber(a, 'humanize', 0, 1)),
      ...optField('keepVariation', optBoundedNumber(a, 'keepVariation', 0, 1)),
      ...optField('strength', optBoundedNumber(a, 'strength', 0, 1)),
      ...(root !== undefined ? { key: { root, scale: scaleName ?? 'Menor natural', source: 'manual' as const } } : {}),
    };
    if (!this.tuneHost) {
      throw new ToolError('Afinar necesita Orbit Studio abierto (lee y escribe el audio de la toma): no hay host de afinación.');
    }
    const name = this.project.samples[clip.sampleId]?.name ?? clipId;
    const report = await this.tuneHost.tuneVoice(clip.id, request, { origin: 'claude' });
    const lines = [
      `Afinada la voz «${name}» (clip ${clip.id}) contra ${report.summary}.`,
      `Estilo ${request.style ?? 'natural'}; síntesis ${report.synth === 'pvoc' ? 'vocoder con formantes' : 'PSOLA'}.`,
      `${report.notes.length} notas · error medio por nota ${Math.round(report.meanErrorBeforeCents)} → ` +
        `${Math.round(report.meanErrorAfterCents)} cents.`,
    ];
    const listed = report.notes.slice(0, TUNE_NOTES_LISTED).map((n) => {
      const sung = Math.round(n.detectedCents / 100);
      const off = Math.round(n.detectedCents - sung * 100);
      const target = n.bypass ? 'sin corregir' : midiToNote(n.targetKey);
      return `  ${f(n.start)}–${f(n.end)} s: ${midiToNote(sung)}${off >= 0 ? '+' : ''}${off}¢ → ${target}`;
    });
    if (listed.length > 0) lines.push('Notas:', ...listed);
    if (report.notes.length > TUNE_NOTES_LISTED) lines.push(`  … y ${report.notes.length - TUNE_NOTES_LISTED} más.`);
    lines.push('Es un solo paso de undo (tool undo). Las notas quedan editables en el Editor de audio → Ver las notas.');
    return lines.join('\n');
  }

  private undo(): string {
    const entry = [...this.store.history].reverse().find((e) => e.origin === 'claude');
    if (!this.store.undo('claude')) return 'No hay cambios de Claude que deshacer.';
    return `Deshecho: ${entry?.label ?? 'último cambio de Claude'}.`;
  }

  private redo(): string {
    if (!this.store.redo('claude')) return 'No hay cambios de Claude que rehacer.';
    return 'Rehecho el último cambio de Claude deshecho.';
  }
}
