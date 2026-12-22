/**
 * El formulario del panel Compositor, sin React: qué opciones tiene, cuáles
 * son las de fábrica y cómo se traducen a `ComposeOptions`.
 *
 * Vive aparte del `.tsx` para poder probar la traducción tal cual (regla de
 * tests de packages/ui): un «Auto» que se colara como `keyRoot: 0` haría que
 * todo saliera en Do sin que nada fallara.
 */

import { SCALES, scaleLabel, tr, type ProjectKey } from '@orbit/core';
import {
  COMPOSER_GENRES,
  COMPOSER_ROLES,
  GENRE_PRESETS,
  genreVariants,
  isComposerMood,
  NOTE_LABELS,
  ROLE_LABELS,
  type ComposeOptions,
  type ComposerGenre,
  type ComposerMood,
  type ComposerRole,
  type StyleProfile,
} from '@orbit/sound-library';

/** Audios que se miden como mucho por entrenamiento (como learn_style del MCP). */
export const MAX_TRAIN_FILES = 32;

export const AUDIO_EXTENSIONS = ['.wav', '.mp3', '.ogg', '.flac'] as const;

export function isAudioFileName(name: string): boolean {
  const lower = name.toLowerCase();
  return AUDIO_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

export type ShapeChoice = 'song' | 'loop';

/**
 * Dónde cae el beat cuando el proyecto ya tiene algo: detrás de lo que hay en
 * el arreglo activo, o en un arreglo nuevo (crítico externo C-08: el arreglo
 * se añadía junto al trabajo existente sin preguntar).
 */
export type PlacementChoice = 'append' | 'new-arrangement';

export interface ComposerForm {
  genre: ComposerGenre;
  /** Variante del género, o `null` para la de siempre. */
  variant: string | null;
  seed: number;
  /** `null` = lo decide el género / el perfil. */
  bpm: number | null;
  keyRoot: number | null;
  scale: string | null;
  shape: ShapeChoice;
  loopBars: number;
  roles: ComposerRole[];
  /** Id del perfil de estilo, o `null` para componer solo con el género. */
  profileId: string | null;
  influence: number;
  complexity: number;
  soundVariation: number;
  /** Hacia dónde tira el beat: escalas, acordes, registro y densidad. */
  mood: ComposerMood;
  placement: PlacementChoice;
}

export function defaultForm(seed: number): ComposerForm {
  return {
    genre: 'trap',
    variant: null,
    seed,
    bpm: null,
    keyRoot: null,
    scale: null,
    shape: 'song',
    loopBars: 8,
    roles: [...COMPOSER_ROLES],
    profileId: null,
    influence: 0.5,
    complexity: 0.5,
    soundVariation: 0.35,
    mood: 'auto',
    placement: 'append',
  };
}

/** El carácter dicho para quien no lee partituras: nombre y qué cambia al oírlo. */
export function moodText(mood: ComposerMood): { name: string; note: string } {
  switch (mood) {
    case 'auto':
      return { name: 'Auto', note: tr('El que le pega al género; cada semilla trae el suyo.', 'Whatever suits the genre; each seed brings its own.') };
    case 'oscuro':
      return { name: tr('Oscuro', 'Dark'), note: tr('Tenso y cerrado: pocos acordes, melodía más grave.', 'Tense and closed-in: few chords, lower melody.') };
    case 'emotivo':
      return { name: tr('Emotivo', 'Emotional'), note: tr('Acordes que se mueven y más aire: pide una voz encima.', 'Chords that move and more air: made for a vocal on top.') };
    case 'energico':
      return { name: tr('Con energía', 'Energetic'), note: tr('Más golpes, más redobles y la melodía un poco más arriba.', 'More hits, more rolls and a slightly higher melody.') };
  }
}

/** Semilla nueva de 32 bits (el botón del dado). */
export function rollSeed(random: () => number = Math.random): number {
  return Math.floor(random() * 0xffffffff) >>> 0;
}

/**
 * Nombre de escala que `compose` acepta, o `null`. `hasOwnProperty` y no `in`:
 * `'toString' in SCALES` es cierto y `compose` acabaría indexando el prototipo.
 */
function knownScale(value: unknown): string | null {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(SCALES, value)
    ? value
    : null;
}

/**
 * Traduce el formulario a opciones del compositor. `reference` es un perfil
 * de una sola pista (la referencia soltada en el panel): si hay, MANDA sobre
 * el perfil elegido, porque es lo último que el usuario pidió.
 */
export function toComposeOptions(
  form: ComposerForm,
  profiles: readonly StyleProfile[],
  reference: StyleProfile | null = null,
  project: ProjectContext | null = null,
): ComposeOptions {
  const profile = reference ?? profiles.find((p) => p.id === form.profileId) ?? null;
  const opts: ComposeOptions = {
    genre: form.genre,
    seed: form.seed,
    roles: form.roles.length > 0 ? form.roles : [...COMPOSER_ROLES],
    complexity: form.complexity,
    soundVariation: form.soundVariation,
  };
  if (form.variant !== null && genreVariants(form.genre).some((v) => v.id === form.variant)) opts.variant = form.variant;
  if (form.mood !== 'auto') opts.mood = form.mood;
  if (form.bpm !== null) opts.bpm = form.bpm;
  if (form.keyRoot !== null) opts.keyRoot = form.keyRoot;
  // La escala también se valida aquí: un formulario construido a mano (o uno
  // restaurado por una ruta que no pase por `parseForm`) no debe reventar
  // `compose` con «escala desconocida».
  const scale = knownScale(form.scale);
  if (scale !== null) opts.scale = scale;
  if (form.shape === 'loop') {
    opts.shape = 'loop';
    opts.loopBars = form.loopBars;
  }
  if (profile) {
    opts.profile = profile;
    opts.influence = form.influence;
  }
  // «Auto» con un proyecto que ya suena: su tempo (si cabe en el género) y su
  // tonalidad, en vez de los del género. Una referencia manda sobre esto: es lo
  // último que el usuario pidió (y trae su propio tempo y tono).
  if (project && !reference) {
    const auto = autoFromProject(form, project);
    if (auto.bpm !== undefined && opts.bpm === undefined) opts.bpm = auto.bpm;
    if (auto.keyRoot !== undefined && opts.keyRoot === undefined) opts.keyRoot = auto.keyRoot;
    if (auto.scale !== undefined && opts.scale === undefined) opts.scale = auto.scale;
  }
  return opts;
}

// ── El proyecto en el que se compone (C-08) ─────────────────────────────────

/** Lo que el compositor necesita saber del proyecto abierto. */
export interface ProjectContext {
  tempo: number;
  key: ProjectKey | undefined;
  /** ¿Hay ya algo (canales o clips)? Con un proyecto vacío, el género manda. */
  hasContent: boolean;
}

/** El preset del género con su variante (el mismo que enseña `bpmHint`). */
function presetOf(genre: ComposerGenre, variant: string | null) {
  return genreVariants(genre).find((v) => v.id === variant)?.preset ?? GENRE_PRESETS[genre];
}

/** ¿Este tempo cabe en el rango del género (y su variante)? */
export function tempoFitsGenre(tempo: number, genre: ComposerGenre, variant: string | null = null): boolean {
  const { min, max } = presetOf(genre, variant).bpm;
  return Number.isFinite(tempo) && tempo >= min && tempo <= max;
}

/**
 * Lo que «Auto» toma del proyecto. El crítico compuso con «Auto · 142» sobre
 * su beat a 142 y el proyecto pasó a 141 y a Re menor: Auto tiene que
 * respetar el tempo del proyecto si cae en el rango del género, y la
 * tonalidad que el tema ya tenga. Con el proyecto vacío no hay nada que
 * respetar: decide el género, como siempre.
 */
export function autoFromProject(
  form: Pick<ComposerForm, 'genre' | 'variant' | 'bpm' | 'keyRoot' | 'scale'>,
  project: ProjectContext,
): { bpm?: number; keyRoot?: number; scale?: string } {
  const out: { bpm?: number; keyRoot?: number; scale?: string } = {};
  if (!project.hasContent) return out;
  if (form.bpm === null && tempoFitsGenre(project.tempo, form.genre, form.variant)) out.bpm = project.tempo;
  if (form.keyRoot === null && project.key) {
    out.keyRoot = ((Math.round(project.key.root) % 12) + 12) % 12;
    if (form.scale === null && knownScale(project.key.scale) !== null) out.scale = project.key.scale;
  }
  return out;
}

/**
 * La descripción del género con el tempo que va a salir de verdad. Las
 * descripciones lo cuentan con el tempo típico del género («Half-time a
 * 142: …»), pero con «Auto» sobre un proyecto a 140 el beat sale a 140, y el
 * panel decía dos números distintos (crítico ronda 2, N-09). Con una
 * referencia soltada el tempo lo trae ella: la descripción queda tal cual.
 */
export function genreDescription(
  form: Pick<ComposerForm, 'genre' | 'variant' | 'bpm' | 'keyRoot' | 'scale'>,
  project: ProjectContext | null,
  hasReference = false,
): string {
  const preset = presetOf(form.genre, form.variant);
  if (hasReference) return preset.description;
  const bpm = form.bpm ?? (project ? autoFromProject(form, project).bpm : undefined);
  if (bpm === undefined) return preset.description;
  const tempo = Math.round(bpm);
  if (tempo === preset.bpm.default) return preset.description;
  // Solo el primer número igual al tempo típico: es el que lo cuenta.
  return preset.description.replace(new RegExp(`\\b${preset.bpm.default}\\b`), String(tempo));
}

/**
 * Lo que componer va a cambiar del proyecto, dicho ANTES de pulsar: el tempo
 * (si el proyecto suena fuera del rango del género, o si se fijó otro) y la
 * tonalidad (si el tema no tiene ninguna, la fija el compositor). Vacío si no
 * se toca nada del proyecto que ya existe.
 */
export function composeNotices(form: ComposerForm, project: ProjectContext): string[] {
  if (!project.hasContent) return [];
  const notes: string[] = [];
  const preset = presetOf(form.genre, form.variant);
  const tempo = Math.round(project.tempo);
  if (form.bpm !== null && Math.round(form.bpm) !== tempo) {
    notes.push(
      tr(
        `Componer cambia el tempo del proyecto de ${tempo} a ${Math.round(form.bpm)} BPM.`,
        `Composing changes the project tempo from ${tempo} to ${Math.round(form.bpm)} BPM.`,
      ),
    );
  } else if (form.bpm === null && !tempoFitsGenre(project.tempo, form.genre, form.variant)) {
    notes.push(
      tr(
        `El proyecto va a ${tempo} BPM, fuera del rango de ${preset.name} (${preset.bpm.min}–${preset.bpm.max}): componer cambia el tempo del proyecto. Para mantenerlo, escribe ${tempo} en Tempo.`,
        `The project runs at ${tempo} BPM, outside ${preset.name}’s range (${preset.bpm.min}–${preset.bpm.max}): composing changes the project tempo. To keep it, type ${tempo} in Tempo.`,
      ),
    );
  }
  if (form.keyRoot === null && !project.key) {
    notes.push(
      tr(
        'El tema no tiene tonalidad: el compositor fijará la suya. Elige una en Tonalidad si quieres otra.',
        'The song has no key: the composer will set its own. Pick one in Key if you want another.',
      ),
    );
  } else if (form.keyRoot !== null && project.key && project.key.source !== 'manual' && form.keyRoot !== project.key.root) {
    notes.push(
      tr(
        `Componer cambia la tonalidad del tema (${NOTE_LABELS[project.key.root] ?? '?'} ${scaleLabel(project.key.scale)}).`,
        `Composing changes the song key (${NOTE_LABELS[project.key.root] ?? '?'} ${scaleLabel(project.key.scale)}).`,
      ),
    );
  }
  return notes;
}

/**
 * Las partes marcadas que no salieron, con el porqué (crítico externo C-08:
 * marcó Percusión y FX y no apareció ninguna pista, sin una palabra). Si el
 * género no trae sonidos para la parte, no la tiene; si los trae, el patrón
 * del género (o la densidad) la dejó vacía. null si salió todo lo pedido.
 */
export function missingPartsNote(
  requested: readonly ComposerRole[],
  produced: readonly ComposerRole[],
  genre: ComposerGenre,
  variant: string | null = null,
): string | null {
  const missing = requested.filter((r) => !produced.includes(r));
  if (missing.length === 0) return null;
  const preset = presetOf(genre, variant);
  const isDrum = (r: ComposerRole) => r === 'kick' || r === 'snare' || r === 'hats' || r === 'perc';
  const noSound = missing.filter((r) => (isDrum(r) ? preset.sounds.drums : preset.sounds[r as 'bass' | 'chords' | 'melody' | 'fx']).length === 0);
  const empty = missing.filter((r) => !noSound.includes(r));
  const names = (rs: ComposerRole[]) => rs.map((r) => ROLE_LABELS[r]).join(', ');
  const parts: string[] = [];
  if (noSound.length > 0) {
    parts.push(tr(`${preset.name} no lleva ${names(noSound)}`, `${preset.name} has no ${names(noSound)}`));
  }
  if (empty.length > 0) {
    parts.push(
      tr(
        `${names(empty)}: el patrón de ${preset.name} no las toca con esta semilla y densidad (prueba otra semilla o más densidad)`,
        `${names(empty)}: ${preset.name}’s pattern doesn’t play them with this seed and density (try another seed or more density)`,
      ),
    );
  }
  return tr(`No salieron: ${parts.join('; ')}.`, `Not generated: ${parts.join('; ')}.`);
}

/** Un formulario que llega de settings.json, saneado campo a campo. */
export function parseForm(raw: unknown, seed: number): ComposerForm {
  const base = defaultForm(seed);
  if (!raw || typeof raw !== 'object') return base;
  const r = raw as Record<string, unknown>;
  const num = (v: unknown, lo: number, hi: number): number | undefined =>
    typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : undefined;
  const genre = COMPOSER_GENRES.find((g) => g === r['genre']) ?? base.genre;
  const roles = Array.isArray(r['roles'])
    ? (r['roles'] as unknown[]).filter((x): x is ComposerRole => COMPOSER_ROLES.includes(x as ComposerRole))
    : base.roles;
  const variant = genreVariants(genre).find((v) => v.id === r['variant'])?.id ?? null;
  // Una escala que no es de `SCALES` (settings viejo o editado a mano) se tira
  // aquí: `compose` LANZA con una escala desconocida, así que dejarla pasar
  // convertía el ajuste persistido en un compositor que no compone.
  const scale = knownScale(r['scale']);
  return {
    genre,
    variant,
    seed,
    bpm: num(r['bpm'], 40, 250) ?? null,
    keyRoot: (() => {
      const k = num(r['keyRoot'], 0, 11);
      return k !== undefined && Number.isInteger(k) ? k : null;
    })(),
    scale,
    shape: r['shape'] === 'loop' ? 'loop' : 'song',
    loopBars: Math.round(num(r['loopBars'], 1, 32) ?? base.loopBars),
    roles: roles.length > 0 ? roles : base.roles,
    profileId: typeof r['profileId'] === 'string' ? r['profileId'] : null,
    influence: num(r['influence'], 0, 1) ?? base.influence,
    complexity: num(r['complexity'], 0, 1) ?? base.complexity,
    soundVariation: num(r['soundVariation'], 0, 1) ?? base.soundVariation,
    mood: isComposerMood(r['mood']) ? r['mood'] : 'auto',
    placement: r['placement'] === 'new-arrangement' ? 'new-arrangement' : 'append',
  };
}

/** El rango de tempo del género, para el placeholder del campo BPM. */
export function bpmHint(genre: ComposerGenre, variant: string | null = null, project: ProjectContext | null = null): string {
  const preset = presetOf(genre, variant);
  const { min, max, default: def } = preset.bpm;
  // Con un proyecto que ya suena dentro del rango, Auto es SU tempo: el campo
  // tiene que decir el número que va a salir, no el del género.
  if (project && project.hasContent && tempoFitsGenre(project.tempo, genre, variant)) {
    return tr(`${Math.round(project.tempo)} del proyecto (${min}–${max})`, `${Math.round(project.tempo)} from the project (${min}–${max})`);
  }
  return `${def} (${min}–${max})`;
}
