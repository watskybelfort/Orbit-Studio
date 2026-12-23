/**
 * El formulario del panel Compositor, sin React: qué opciones tiene, cuáles
 * son las de fábrica y cómo se traducen a `ComposeOptions`.
 *
 * Vive aparte del `.tsx` para poder probar la traducción tal cual (regla de
 * tests de packages/ui): un «Auto» que se colara como `keyRoot: 0` haría que
 * todo saliera en Do sin que nada fallara.
 */

import { SCALES, formatNumber, keyRootName, projectKeyLabel, tr, type ProjectKey } from '@orbit/core';
import {
  COMPOSE_BPM,
  COMPOSER_GENRES,
  COMPOSER_ROLES,
  genreVariants,
  isComposerMood,
  presetOf,
  ROLE_LABELS,
  songDefaults,
  tempoFitsGenre,
  tempoWasChosen,
  writesPart,
  type AskedBeat,
  type ComposeOptions,
  type ComposerGenre,
  type ComposerMood,
  type ComposerRole,
  type SongContext,
  type StyleProfile,
} from '@orbit/sound-library';
import { localizedDefaultName } from '../i18n/default-names';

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
  song: SongContext | null = null,
): ComposeOptions {
  const profile = reference ?? profiles.find((p) => p.id === form.profileId) ?? null;
  const opts: ComposeOptions = {
    genre: form.genre,
    seed: form.seed,
    roles: formParts(form).roles,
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
  // «Auto» sigue al tema: su tempo y su tonalidad, si alguien los eligió.
  if (song) Object.assign(opts, songDefaults(opts, song, reference !== null));
  return opts;
}

// ── El tema en el que se compone (C-08, V24-03) ──────────────────────────────

/** Lo que dice el formulario sobre tempo y tono; en «Auto», nada. */
type TempoAndKey = Pick<ComposerForm, 'genre' | 'variant' | 'bpm' | 'keyRoot' | 'scale'>;

function askedOf(form: TempoAndKey): AskedBeat {
  return {
    genre: form.genre,
    variant: form.variant ?? undefined,
    bpm: form.bpm ?? undefined,
    keyRoot: form.keyRoot ?? undefined,
    scale: knownScale(form.scale) ?? undefined,
  };
}

/** Un tempo como se lee: 142, o 97,5 si no es redondo. */
const tempoText = (bpm: number): string => formatNumber(bpm, 1, { trim: true });

/**
 * La descripción del género con el tempo que va a salir de verdad. Las
 * descripciones lo cuentan con el tempo típico del género («Half-time a
 * 142: …»), pero con «Auto» sobre un proyecto a 140 el beat sale a 140, y el
 * panel decía dos números distintos (crítico ronda 2, N-09). Con una
 * referencia soltada el tempo lo trae ella: la descripción queda tal cual.
 */
export function genreDescription(
  form: TempoAndKey,
  song: SongContext | null,
  hasReference = false,
): string {
  const preset = presetOf(form.genre, form.variant);
  if (hasReference) return preset.description;
  const bpm = form.bpm ?? (song ? songDefaults(askedOf(form), song).bpm : undefined);
  if (bpm === undefined) return preset.description;
  const tempo = Math.round(bpm);
  if (tempo === preset.bpm.default) return preset.description;
  // Solo el primer número igual al tempo típico: es el que lo cuenta.
  return preset.description.replace(new RegExp(`\\b${preset.bpm.default}\\b`), String(tempo));
}

/** Algo que no coincide entre el beat y el tema, dicho antes de componer. */
export interface ComposeNotice {
  text: string;
  /** Las salidas, con el valor escrito en el botón. */
  choices: NoticeChoice[];
}

export interface NoticeChoice {
  label: string;
  /** Lo que cambia en el formulario… */
  form?: Partial<ComposerForm>;
  /** …o en el tema: su tonalidad, puesta a mano. */
  key?: ProjectKey;
}

function tempoNotice(form: TempoAndKey, song: SongContext): ComposeNotice | null {
  if (!tempoWasChosen(song)) return null;
  const preset = presetOf(form.genre, form.variant);
  const { min, max, default: usual } = preset.bpm;
  const asked = askedOf(form);
  const auto = songDefaults({ ...asked, bpm: undefined }, song).bpm;
  const now = tempoText(song.tempo);
  // A 20 o a 400 BPM el compositor no sabe escribir: ahí no se ofrece dejarlo.
  const canKeep = song.tempo >= COMPOSE_BPM.min && song.tempo <= COMPOSE_BPM.max;
  const keep: NoticeChoice[] = canKeep
    ? [{ label: tr(`Dejarlo en ${now}`, `Keep ${now}`), form: { bpm: auto === undefined ? song.tempo : null } }]
    : [];
  if (form.bpm !== null) {
    if (Math.abs(form.bpm - song.tempo) < 0.1) return null;
    const next = tempoText(form.bpm);
    return {
      text: tr(`Componer cambia el tempo del tema de ${now} a ${next} BPM.`, `Composing changes the song tempo from ${now} to ${next} BPM.`),
      choices: keep,
    };
  }
  if (tempoFitsGenre(song.tempo, form.genre, form.variant)) return null;
  if (auto !== undefined) {
    return {
      text: tr(
        `${preset.name} suele ir de ${min} a ${max} BPM y el tema va a ${now}: el beat saldrá a ${now}.`,
        `${preset.name} usually runs at ${min}–${max} BPM and the song is at ${now}: the beat will be at ${now}.`,
      ),
      choices: [{ label: tr(`Usar ${usual}`, `Use ${usual}`), form: { bpm: usual } }],
    };
  }
  return {
    text: tr(
      `Componer cambia el tempo del tema, de ${now} a unos ${usual} BPM: ${preset.name} va de ${min} a ${max}.`,
      `Composing changes the song tempo from ${now} to about ${usual} BPM: ${preset.name} runs at ${min}–${max}.`,
    ),
    choices: keep,
  };
}

function keyNotice(form: TempoAndKey, song: SongContext, hasReference: boolean): ComposeNotice | null {
  const { key } = song;
  if (!key) {
    if (!song.hasContent || form.keyRoot !== null || hasReference) return null;
    return {
      text: tr(
        'El tema no tiene tonalidad: el compositor fijará la suya. Elige una en Tonalidad si quieres otra.',
        'The song has no key: the composer will set its own. Pick one in Key if you want another.',
      ),
      choices: [],
    };
  }
  // Lo que la persona no puso a mano ni suena todavía se puede cambiar sin preguntar.
  if (key.source !== 'manual' && !song.hasContent) return null;
  const asked = askedOf(form);
  const { keyRoot: root, scale } = { ...asked, ...songDefaults(asked, song, hasReference) };
  if (root === undefined || (root === key.root && (scale === undefined || scale === key.scale))) return null;
  const beat = scale === undefined ? keyRootName(root) : projectKeyLabel({ root, scale, source: 'manual' });
  const theme = projectKeyLabel(key);
  const useTheme: Partial<ComposerForm> = { keyRoot: null, scale: null };
  if (key.source !== 'manual') {
    return {
      text: tr(`Componer cambia la tonalidad del tema de ${theme} a ${beat}.`, `Composing changes the song key from ${theme} to ${beat}.`),
      choices: [{ label: tr(`Dejar ${theme}`, `Keep ${theme}`), form: useTheme }],
    };
  }
  return {
    text: tr(`El beat va en ${beat} y el tema en ${theme}.`, `The beat is in ${beat} and the song is in ${theme}.`),
    choices: [
      { label: tr(`Usar ${theme}`, `Use ${theme}`), form: useTheme },
      { label: tr('Cambiar el tema', 'Change the song'), key: { root, scale: scale ?? key.scale, source: 'manual' } },
    ],
  };
}

/**
 * Lo que no coincide entre el beat que se va a componer y el tema, dicho ANTES
 * de pulsar y con su salida al lado. Vacío si no hay nada que decidir. Con una
 * referencia, el tempo es el suyo y solo se mira la tonalidad.
 */
export function composeNotices(form: TempoAndKey, song: SongContext, hasReference = false): ComposeNotice[] {
  return [hasReference ? null : tempoNotice(form, song), keyNotice(form, song, hasReference)].filter((n) => n !== null);
}

// ── Las partes (C-08, V24-09) ────────────────────────────────────────────────

/** El nombre de una parte en el idioma de la interfaz: en el proyecto van en español. */
export function partName(role: ComposerRole): string {
  return localizedDefaultName(ROLE_LABELS[role]);
}

/**
 * Las partes que se van a componer (`roles`), las que lo elegido no trae con
 * ninguna semilla (`never`) y la frase que lo dice junto a las casillas, antes
 * de componer. De lo que el género no lleva por estilo (FX en boom bap, melodía
 * en «Sin melodía») no hay nada que explicar.
 */
export function formParts({ genre, variant, shape, roles: ticked }: Pick<ComposerForm, 'genre' | 'variant' | 'shape' | 'roles'>): {
  roles: ComposerRole[];
  never: ComposerRole[];
  note: string | null;
} {
  const known = genreVariants(genre).find((v) => v.id === variant);
  const writes = (r: ComposerRole, form: ShapeChoice) =>
    writesPart(r, { genre, variant: known?.id, shape: form === 'loop' ? form : undefined });
  const written = COMPOSER_ROLES.filter((r) => writes(r, shape));
  const never = COMPOSER_ROLES.filter((r) => !written.includes(r));
  // Un beat sin nada no es un beat: si lo marcado no sale con este género, sale todo lo suyo.
  const wanted = written.filter((r) => ticked.includes(r));
  const roles = wanted.length > 0 ? wanted : written;

  const { sounds, name, variantName } = presetOf(genre, variant);
  const pending = never.filter((r) => r === 'perc' || (r === 'fx' && sounds.fx.length > 0));
  if (pending.length === 0) return { roles, never, note: null };

  const kind = (known?.name ?? variantName ?? '').toLowerCase();
  const style = tr(`${name.toLowerCase()} ${kind}`, `${kind} ${name.toLowerCase()}`).trim();
  const parts = pending.map((r) => (r === 'fx' ? partName(r) : partName(r).toLowerCase())).join(tr(' ni ', ' or '));
  const loop = shape === 'loop';
  const onlyHere = pending.some((r) => writes(r, loop ? 'song' : 'loop'));
  const where = onlyHere ? (loop ? tr(' en un bucle', ' in a loop') : tr(' en un tema completo', ' in a full song')) : '';
  return {
    roles,
    never,
    note: tr(`El ${style} de Orbit todavía no escribe ${parts}${where}.`, `Orbit’s ${style} doesn’t write ${parts}${where} yet.`),
  };
}

/** Marca o quita una parte. Las que este género no trae se guardan como estaban, para cuando se cambie de género. */
export function toggledRoles(form: ComposerForm, role: ComposerRole): ComposerRole[] {
  const { roles, never } = formParts(form);
  const next = roles.includes(role) ? roles.filter((r) => r !== role) : [...roles, role];
  if (next.length === 0) return form.roles;
  return COMPOSER_ROLES.filter((r) => (never.includes(r) ? form.roles : next).includes(r));
}

/** Las partes pedidas que esta semilla no trajo; con otra sí salen. null si están todas. */
export function missingPartsNote(requested: readonly ComposerRole[], produced: readonly ComposerRole[]): string | null {
  const names = requested.filter((r) => !produced.includes(r)).map(partName);
  if (names.length === 0) return null;
  const list = names.join(tr(' y ', ' and '));
  return tr(
    `${list} no ${names.length > 1 ? 'salieron' : 'salió'} con esta semilla: prueba otra.`,
    `${list} didn’t come out with this seed: try another one.`,
  );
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

/** Qué tempo es «Auto»: el del tema, si manda él, o el del género con su rango. */
export function bpmHint(genre: ComposerGenre, variant: string | null = null, song: SongContext | null = null): string {
  const { min, max, default: usual } = presetOf(genre, variant).bpm;
  const bpm = song ? songDefaults({ genre, variant: variant ?? undefined }, song).bpm : undefined;
  return bpm === undefined
    ? `${usual} (${min}–${max})`
    : tr(`${tempoText(bpm)} del tema`, `${tempoText(bpm)} from the song`);
}

/** Qué son «Auto» y la escala sin elegir: las del tema, si manda él, o las del compositor. */
export function keyHints(form: TempoAndKey, song: SongContext, hasReference = false): { root: string; scale: string } {
  const asked = askedOf(form);
  const { keyRoot } = songDefaults({ ...asked, keyRoot: undefined }, song, hasReference);
  const { scale } = songDefaults({ ...asked, scale: undefined }, song, hasReference);
  return {
    root: keyRoot === undefined ? 'Auto' : tr(`Auto · ${keyRootName(keyRoot)} del tema`, `Auto · ${keyRootName(keyRoot)} from the song`),
    scale: scale === undefined ? tr('Escala del género', 'Genre scale') : tr('Escala del tema', 'Song scale'),
  };
}
