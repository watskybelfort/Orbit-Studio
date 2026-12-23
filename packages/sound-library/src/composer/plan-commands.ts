/**
 * Del `BeatPlan` al proyecto: los comandos del bus que lo montan.
 *
 * Regla 1 del repo: nada toca el store directo. Todo lo que hace el
 * compositor sale de aquí como una lista de `Command` que quien llama
 * despacha en UN `batch` — así el beat entero se deshace con un Ctrl+Z, llega
 * igual a la colaboración y el MCP lo hace por el mismo camino que la UI.
 *
 * Cada parte del beat acaba por separado, que es lo que se pidió: su canal
 * (con su sonido y sus insertos), su pista de mixer si queda una libre, sus
 * patrones (uno por tipo de sección) y su pista de playlist con un clip por
 * sección. Nada se mezcla en un audio.
 */

import {
  SCALES,
  busTracks,
  CHANNEL_SWING,
  createChannel,
  createKeymapZone,
  detectionMayReplaceKey,
  normalizeKeymap,
  spreadKeymapRanges,
  createPattern,
  createPlaylistTrack,
  defaultEffectMix,
  defaultEffectParams,
  findNovaPreset,
  findPrismaPreset,
  isDefaultMixerTrackName,
  isDefaultPatternName,
  isDefaultPlaylistTrackName,
  isProjectEmpty,
  newId,
  ownSwing,
  prismaPresetRawParams,
  settlePrismaMacros,
  type ArrangementSection,
  type Channel,
  type Clip,
  type Command,
  type EffectSlot,
  type Id,
  type Note,
  type Project,
  type ProjectKey,
  type SampleRef,
} from '@orbit/core';
import { BEATS_PER_BAR, type BeatPlan, type PlanNote, type PlanPart } from './compose';
import type { ComposerRole, FxChoice } from './genres';
import { pieceOfTake } from './drum-takes';
import { factorySound } from './factory-index';

export interface ApplyPlanOptions {
  /**
   * Compás donde empieza el beat. Por defecto, justo detrás de lo que ya haya
   * en la playlist (componer no pisa nada de lo existente).
   */
  startBar?: number;
  /** Si se cambian tempo y swing del proyecto al del plan (por defecto sí). */
  setTransport?: boolean;
  /** Si se añaden las secciones del arreglo (por defecto sí). */
  addSections?: boolean;
  /** Si se monta la cadena del master cuando no tiene limitador (por defecto sí). */
  masterChain?: boolean;
  /**
   * Si el tema se queda con el género del beat. Hay que pedirlo: en una sala no se
   * puede, porque una v3.24 rechaza el lote entero (ver `songGenre`).
   */
  setGenre?: boolean;
  /** Hay alguien en la sala con una versión anterior: cada efecto que no tiene va con su `older`. */
  older?: boolean;
}

/** Lo que quedó montado: para contarlo y para recomponer una parte después. */
export interface AppliedBeat {
  startBar: number;
  parts: {
    role: ComposerRole;
    channelId: string;
    playlistTrackId: string;
    mixerTrack: number;
    /** Patrón del proyecto por clave de patrón del plan. */
    patterns: Record<string, string>;
  }[];
}

export interface PlanCommands {
  commands: Command[];
  applied: AppliedBeat;
  /**
   * Samples de fábrica que el beat registra en el proyecto y que el motor
   * todavía no tiene: quien despacha los comandos tiene que subirle sus bytes
   * (`engine.loadSample`), igual que el browser al cargar un sonido.
   */
  samples: SampleRef[];
}

/** El SampleRef de un sonido de fábrica, con el mismo id y ruta que usa el browser. */
export function factorySampleRef(id: string): SampleRef | null {
  const sound = factorySound(id);
  if (!sound) return null;
  // Sin bytes a mano no hay sha1: el id hace de identidad, que es el mismo
  // respaldo que usa el browser cuando no puede calcularlo.
  return { id: sound.id, name: sound.name, path: `factory:${sound.file}`, hash: sound.id, duration: sound.durationSec };
}

/**
 * Comandos para registrar los samples de una parte que el proyecto aún no
 * conoce (y que no se hayan registrado ya en este mismo lote).
 */
function registerSamples(project: Project, ids: Iterable<string>, seen: Set<string>, out: SampleRef[]): Command[] {
  const commands: Command[] = [];
  for (const id of ids) {
    if (seen.has(id) || Object.hasOwn(project.samples, id)) continue;
    seen.add(id);
    const ref = factorySampleRef(id);
    if (!ref) continue;
    commands.push({ type: 'registerSample', sample: ref });
    out.push(ref);
  }
  return commands;
}

const round = (x: number): number => Math.round(x * 10000) / 10000;

function toNote(n: PlanNote): Note {
  return {
    id: newId(),
    start: round(n.start),
    duration: round(Math.max(0.01, n.duration)),
    key: Math.max(0, Math.min(127, Math.round(n.key))),
    velocity: Math.max(0, Math.min(1, n.velocity)),
    pan: 0,
    slide: n.slide === true,
  };
}

function effectSlot(fx: FxChoice, sidechainSource?: number, midiSource?: Id): EffectSlot {
  const slot: EffectSlot = {
    id: newId(),
    kind: fx.kind,
    enabled: true,
    mix: fx.mix ?? defaultEffectMix(fx.kind),
    params: { ...defaultEffectParams(fx.kind), ...fx.params },
  };
  // Bombeo oye las notas del canal que manda; el compresor, su pista.
  if (fx.kind === 'pump') {
    if (midiSource !== undefined) slot.midiSource = midiSource;
  } else if (sidechainSource !== undefined) slot.sidechainSource = sidechainSource;
  return slot;
}

/** Compás donde acaba lo que ya hay en la playlist activa (0 si está vacía). */
export function contentEndBar(project: Project): number {
  const tracks = new Set(
    Object.values(project.playlistTracks)
      .filter((t) => t.arrangementId === project.activeArrangementId)
      .map((t) => t.id),
  );
  let end = 0;
  for (const c of Object.values(project.clips)) {
    if (tracks.has(c.playlistTrackId)) end = Math.max(end, c.start + c.length);
  }
  const bpb = project.timeSig?.num ?? BEATS_PER_BAR;
  return Math.ceil(end / bpb - 1e-9);
}

/** Los samples de fábrica que pide el sonido de una parte (batería o instrumento). */
function soundSampleIds(part: PlanPart): string[] {
  return [
    ...Object.values(part.sound.samples ?? {}),
    ...(part.sound.layers ?? []).map((l) => l.sampleId),
    ...(part.sound.zones ?? []).map((z) => z.sampleId),
  ];
}

/** Canal y pista de mixer de cada parte ya montada (para resolver los sidechain). */
type Placed = (role: PlanPart['role']) => { channelId: Id; mixerTrack: number } | undefined;

function channelFor(part: PlanPart, index: number, placed: Placed = () => undefined, older = false): Channel {
  const channel = createChannel(part.sound.kind, index, part.name);
  const { preset } = part.sound;
  if (part.sound.kind === 'sampler' && part.sound.samples) {
    // Una zona por tecla, con su raíz en esa misma tecla: cada pieza suena a
    // su altura original. `sampleId` va también (el primero), como en el
    // browser: quitar el keymap no deja el canal mudo.
    const entries = Object.entries(part.sound.samples).map(([k, id]) => [Number(k), id] as const);
    const tune = (key: number) => part.sound.tunes?.[key] ?? 0;
    channel.keymap = [
      ...entries.map(([key, id]) => createKeymapZone(id, { keyLow: key, keyHigh: key, keyRoot: key, tune: tune(key), gain: part.sound.gains?.[key] ?? 1 })),
      // Las capas comparten tecla (el keymap dispara todas las zonas que cubren la nota).
      ...(part.sound.layers ?? []).map((l) => createKeymapZone(l.sampleId, { keyLow: l.key, keyHigh: l.key, keyRoot: l.key })),
    ];
    if (entries[0]) channel.sampleId = entries[0][1];
  } else if (part.sound.kind === 'sampler' && part.sound.zones && part.sound.zones.length > 0) {
    // Instrumento multisampleado: el mismo reparto que hace el browser al
    // soltarlo (raíces distintas se parten el teclado; las capas de una misma
    // raíz se separan por fuerza).
    const zones = part.sound.zones.map((z) => createKeymapZone(z.sampleId, { keyRoot: z.keyRoot, velLow: z.velLow, velHigh: z.velHigh }));
    channel.keymap = normalizeKeymap(spreadKeymapRanges(zones));
    channel.sampleId = part.sound.zones[0]!.sampleId;
  }
  if (part.sound.kind === 'prisma' && preset) {
    // Uno que no esté en el catálogo suena con el que trae el canal.
    const p = findPrismaPreset(preset) ?? findPrismaPreset(channel.prismaPreset);
    if (p) {
      channel.prismaPreset = p.id;
      channel.params = prismaPresetRawParams(p);
    }
  } else if (part.sound.kind === 'nova' && preset) {
    const p = findNovaPreset(preset);
    if (p) {
      channel.novaPreset = preset;
      channel.params['macro1'] = p.macros[0].value;
      channel.params['macro2'] = p.macros[1].value;
    }
  }
  for (const [k, v] of Object.entries(part.sound.params)) {
    if (Number.isFinite(v)) channel.params[k] = v;
  }
  const prisma = part.sound.kind === 'prisma' ? findPrismaPreset(channel.prismaPreset) : undefined;
  if (prisma) settlePrismaMacros(prisma, channel.params);
  channel.volume = part.sound.volume;
  // Los insertos de la parte van en el propio canal: siempre hay sitio (cuatro
  // ranuras) y viajan con él si se copia a otro proyecto.
  part.fx.slice(0, channel.fx?.length ?? 4).forEach((choice, i) => {
    const fx = (older && choice.older) || choice;
    // Un sidechain solo vale si la parte que lo alimenta tiene su propio
    // inserto: escuchar el master (0) agacharía el bajo con todo el beat.
    const source = fx.sidechainFrom ? placed(fx.sidechainFrom) : undefined;
    if (channel.fx) channel.fx[i] = effectSlot(fx, source && source.mixerTrack > 0 ? source.mixerTrack : undefined, source?.channelId);
  });
  return channel;
}

/**
 * ¿La pista `i` del Mixer está sin usar? El MISMO criterio que `isInsertFree`
 * del Mixer (`ui/src/editors/mixer/auto-route.ts`): sound-library no puede
 * importar ui (grafo de paquetes), así que la regla está escrita dos veces y
 * `ui/test/mixer-free-insert-sync.test.ts` comprueba que las dos dicen lo
 * mismo en los mismos casos.
 *
 * Antes el compositor solo miraba canales, efectos de inserts y nombre: un
 * beat podía caer en una pista que recibía un carril de audio de la Playlist
 * (la voz), un envío u otra pista, o que era el bus de una carpeta, y le
 * cambiaba el nombre y le sumaba sus canales.
 */
export function isMixerTrackFree(project: Project, i: number): boolean {
  const track = project.mixer[i];
  if (i <= 0 || !track) return false;
  // Tocada a mano: nombre propio, efectos (inserts o entrada), envíos o una
  // salida que no es el master.
  if (!isDefaultMixerTrackName(track.name)) return false;
  if (track.slots.some((s) => s !== null) || (track.inputSlots ?? []).some((s) => s !== null)) return false;
  if (track.sends.length > 0 || (track.routeTo ?? 0) !== 0) return false;
  // Le llega algo: un canal, un carril de la Playlist (de cualquier arreglo),
  // otra pista o un envío, o es el bus de una carpeta.
  for (const id of project.channelOrder) if (project.channels[id]?.mixerTrack === i) return false;
  for (const pt of Object.values(project.playlistTracks)) if ((pt?.mixerTrack ?? 0) === i) return false;
  for (const [j, t] of project.mixer.entries()) {
    if (j !== i && (t.routeTo === i || t.sends.some((s) => s.target === i))) return false;
  }
  if (busTracks(project).has(i)) return false;
  return true;
}

/** Inserts del mixer sin usar, en orden (ver `isMixerTrackFree`). */
function freeMixerTracks(project: Project): number[] {
  const free: number[] = [];
  for (let i = 1; i < project.mixer.length; i++) if (isMixerTrackFree(project, i)) free.push(i);
  return free;
}

/**
 * Los patrones vacíos con los que nace un proyecto en blanco (el «Patrón 1»).
 * En cuanto hay un beat no son de nadie, y se quedaban delante de los suyos en
 * todas las listas. Con un canal o un clip en el proyecto ya no se toca ninguno.
 * Del último al primero, para que deshacer los devuelva en su orden.
 */
function blankPatternIds(project: Project): Id[] {
  if (!isProjectEmpty(project)) return [];
  return project.patternOrder
    .filter((id) => {
      const pattern = project.patterns[id];
      return pattern && isDefaultPatternName(pattern.name) && Object.values(pattern.notes).every((n) => n.length === 0);
    })
    .reverse();
}

/**
 * La tonalidad del tema que deja el compositor (v3.19): la que acaba de
 * componer, para que el Piano Roll arranque en ella y «Afinar al tema» la use
 * sin tener que deducirla. Una tonalidad MANUAL no se pisa nunca. Con el
 * transporte (tempo y swing del plan), el beat nuevo define el tema y sustituye
 * a la que dedujera otra herramienta; sin él (componer encima de algo que ya
 * tiene su tempo) solo se escribe si el tema aún no tiene ninguna o si la que
 * tiene es una detección menos segura (`detectionMayReplaceKey`).
 */
export function planKeyCommand(project: Project, plan: BeatPlan, definesSong: boolean): Command | null {
  if (!Object.hasOwn(SCALES, plan.scaleName)) return null;
  const key: ProjectKey = {
    root: ((Math.round(plan.keyRoot) % 12) + 12) % 12,
    scale: plan.scaleName,
    source: 'composer',
    confidence: 1,
  };
  const current = project.key;
  if (current?.source === 'manual') return null;
  if (current && current.root === key.root && current.scale === key.scale && current.source === key.source) return null;
  if (!definesSong && !detectionMayReplaceKey(current, key)) return null;
  return { type: 'setProjectKey', key };
}

/**
 * Monta un plan en el proyecto. No muta `project`: solo lo lee para elegir
 * ids libres, pistas vacías y el compás de arranque.
 */
export function planToCommands(project: Project, plan: BeatPlan, opts: ApplyPlanOptions = {}): PlanCommands {
  const bpb = project.timeSig?.num ?? BEATS_PER_BAR;
  const startBar = Math.max(0, Math.floor(opts.startBar ?? contentEndBar(project)));
  const startBeat = startBar * bpb;
  const commands: Command[] = [];

  if (opts.setTransport !== false) {
    // El plan redondea a la décima: si el beat va al tempo del tema, el tema no se
    // toca (un audio a 97,55 se iría de sitio por poner 97,6).
    if (Math.abs(project.tempo - plan.bpm) > 0.0501) commands.push({ type: 'setTempo', tempo: plan.bpm });
    commands.push({ type: 'setSwing', swing: plan.swing });
  }
  const key = planKeyCommand(project, plan, opts.setTransport !== false);
  if (key) commands.push(key);
  if (opts.setGenre && project.meta.genre !== plan.genre) commands.push({ type: 'setMeta', patch: { genre: plan.genre } });

  // Pistas de playlist vacías del arrangement activo, en orden: se reutilizan
  // antes de crear nuevas (el proyecto vacío trae ocho «Pista N»).
  const arrangementId = project.activeArrangementId;
  const tracks = Object.values(project.playlistTracks)
    .filter((t) => t.arrangementId === arrangementId)
    .sort((a, b) => a.order - b.order);
  const busy = new Set(Object.values(project.clips).map((c) => c.playlistTrackId));
  const emptyTracks = tracks.filter((t) => !busy.has(t.id) && isDefaultPlaylistTrackName(t.name));
  let nextOrder = tracks.reduce((m, t) => Math.max(m, t.order), -1) + 1;

  const freeMixer = freeMixerTracks(project);
  const channelBase = project.channelOrder.length;
  const patternBase = project.patternOrder.length;
  const applied: AppliedBeat = { startBar, parts: [] };
  const clips: Clip[] = [];
  const samples: SampleRef[] = [];
  const seenSamples = new Set<string>();
  let patternIndex = 0;

  const placedRoles = new Map<PlanPart['role'], { channelId: Id; mixerTrack: number }>();
  plan.parts.forEach((part, i) => {
    const ids = soundSampleIds(part);
    if (ids.length > 0) commands.push(...registerSamples(project, ids, seenSamples, samples));
    const channel = channelFor(part, channelBase + i, (role) => placedRoles.get(role), opts.older);
    const mixerTrack = freeMixer.shift() ?? 0;
    placedRoles.set(part.role, { channelId: channel.id, mixerTrack });
    channel.mixerTrack = mixerTrack;
    commands.push({ type: 'addChannel', channel });
    if (mixerTrack > 0) {
      commands.push({ type: 'patchMixerTrack', trackIndex: mixerTrack, patch: { name: part.name, color: channel.color } });
    }

    let trackId: string;
    const reuse = emptyTracks.shift();
    if (reuse) {
      trackId = reuse.id;
      commands.push({
        type: 'patchPlaylistTrack',
        trackId,
        patch: { name: part.name, color: channel.color, mixerTrack },
      });
    } else {
      const track = createPlaylistTrack(arrangementId, nextOrder++, part.name);
      track.color = channel.color;
      track.mixerTrack = mixerTrack;
      trackId = track.id;
      commands.push({ type: 'addPlaylistTrack', track });
    }

    const patternIds: Record<string, string> = {};
    for (const p of part.patterns) {
      const pattern = createPattern(patternBase + patternIndex++, p.name);
      pattern.length = p.bars * bpb;
      pattern.color = channel.color;
      patternIds[p.id] = pattern.id;
      commands.push({ type: 'addPattern', pattern });
      commands.push({ type: 'addNotes', patternId: pattern.id, channelId: channel.id, notes: p.notes.map(toNote) });
    }
    for (const c of part.clips) {
      const patternId = patternIds[c.patternId];
      if (!patternId) continue;
      clips.push({
        id: newId(),
        kind: 'pattern',
        playlistTrackId: trackId,
        start: startBeat + c.startBar * bpb,
        length: c.bars * bpb,
        muted: false,
        patternId,
        color: channel.color,
      });
    }
    applied.parts.push({ role: part.role, channelId: channel.id, playlistTrackId: trackId, mixerTrack, patterns: patternIds });
  });

  if (clips.length > 0) commands.push({ type: 'addClips', clips });
  // Después de añadir los del beat: el bus no deja borrar el último patrón.
  if (patternIndex > 0) for (const patternId of blankPatternIds(project)) commands.push({ type: 'removePattern', patternId });

  if (opts.addSections !== false && plan.sections.length > 1) {
    const sections: ArrangementSection[] = plan.sections.map((s) => ({
      id: newId(),
      arrangementId,
      name: s.name,
      start: startBeat + s.startBar * bpb,
      length: s.bars * bpb,
      // El modelo conoce las secciones de club; el hook es el pico (como un
      // drop) y el verso no tiene equivalente: va sin tipo, con su nombre.
      ...(s.kind === 'verse' ? null : { kind: s.kind === 'hook' ? ('drop' as const) : s.kind }),
    }));
    commands.push({ type: 'addSections', sections });
  }

  // Cadena del master: solo si aún no tiene limitador (no se apila otro encima
  // del que el usuario ya puso).
  const master = project.mixer[0];
  if (opts.masterChain !== false && master && !master.slots.some((s) => s?.kind === 'limiter')) {
    const free = master.slots.map((s, i) => (s === null ? i : -1)).filter((i) => i >= 0);
    plan.master.forEach((fx, i) => {
      const slotIndex = free[i];
      if (slotIndex !== undefined) commands.push({ type: 'setEffect', trackIndex: 0, slotIndex, slot: effectSlot(fx) });
    });
  }

  return { commands, applied, samples };
}

/**
 * Sustituye las notas de una parte ya montada por las de una parte nueva
 * (misma forma). Si la parte nueva trae otro sonido, también se cambia.
 */
export function replacePartCommands(
  project: Project,
  applied: AppliedBeat['parts'][number],
  part: PlanPart,
  opts: { sound?: boolean } = {},
): Command[] {
  const commands: Command[] = [];
  const bpb = project.timeSig?.num ?? BEATS_PER_BAR;
  // Si el canal conserva su sonido, puede no tener las tomas que usa la parte
  // nueva: esas notas van a la pieza de siempre en vez de quedarse mudas.
  const keymap = opts.sound || !part.sound.samples ? undefined : project.channels[applied.channelId]?.keymap;
  const playable = (n: PlanNote): PlanNote =>
    keymap ? { ...n, key: pieceOfTake(n.key, (k) => keymap.some((z) => k >= z.keyLow && k <= z.keyHigh)) } : n;
  for (const p of part.patterns) {
    const patternId = applied.patterns[p.id];
    const pattern = patternId ? project.patterns[patternId] : undefined;
    if (!pattern || !patternId) continue;
    const existing = pattern.notes[applied.channelId] ?? [];
    if (existing.length > 0) {
      commands.push({ type: 'removeNotes', patternId, channelId: applied.channelId, noteIds: existing.map((n) => n.id) });
    }
    commands.push({ type: 'addNotes', patternId, channelId: applied.channelId, notes: p.notes.map(playable).map(toNote) });
    if (pattern.length !== p.bars * bpb) {
      commands.push({ type: 'patchPattern', patternId, patch: { length: p.bars * bpb } });
    }
  }
  if (opts.sound) {
    const channel = project.channels[applied.channelId];
    if (channel) {
      const fresh = channelFor(part, 0);
      // El swing propio es del canal, no del sonido.
      const swing = ownSwing(channel);
      const patch: Partial<Channel> = { params: { ...fresh.params, ...(swing === null ? null : { [CHANNEL_SWING]: swing }) }, volume: fresh.volume };
      if (fresh.kind === channel.kind) {
        if (fresh.prismaPreset) patch.prismaPreset = fresh.prismaPreset;
        if (fresh.novaPreset) patch.novaPreset = fresh.novaPreset;
        if (fresh.keymap && soundSampleIds(part).length > 0) {
          commands.unshift(...registerSamples(project, soundSampleIds(part), new Set(), []));
          patch.keymap = fresh.keymap;
          if (fresh.sampleId) patch.sampleId = fresh.sampleId;
        }
        commands.push({ type: 'patchChannel', channelId: applied.channelId, patch });
      }
    }
  }
  return commands;
}
