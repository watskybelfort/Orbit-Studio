/**
 * «Afinar al tema» en el Editor de audio: las reglas, sin React ni DOM.
 *
 * El panel (`TunePanel.tsx`) se queda con el dibujo y los clics; aquí vive lo
 * que puede romperse en silencio y se prueba en `test/tune-panel-model.test.ts`:
 *
 * - qué tonalidad se PROPONE (la del tema; si no hay, la que dedujo el análisis
 *   del MIDI o del beat) y cómo se dice en palabras («Re menor · acordes
 *   Rem–Sib–Fa–Do por compás»);
 * - qué opciones viajan al worker según el estilo y los ajustes;
 * - cuándo se puede re-sintetizar y cómo funciona el A/B (original ↔ afinado)
 *   sin destruir nada;
 * - sobre qué clip actúa «Afinar al tema» lanzado desde el menú;
 * - qué audio del proyecto hace de beat para leer la armonía;
 * - el pitch-shift del clip partido en semitonos y cents;
 * - si un clip es una toma de voz (entonces el Editor de audio no le ofrece
 *   «Usar 46.2 BPM»: el pulso de una voz no es el tempo del tema).
 */

import {
  beatsInBar,
  detectionMayReplaceKey,
  keyRootName,
  projectKeyFromDetection,
  tr,
  trCount,
  type Clip,
  type Id,
  type Project,
  type ProjectKey,
  type TimeSig,
  type VocalTune,
  type VocalTuneStyle,
} from '@orbit/core';
import { chordLabel, TUNE_STYLE_PRESETS, type HarmonyAnalysis } from '@orbit/engine';
import type { TuneWorkerOptions } from '../../state/tune-worker-protocol';
import { isVoiceName } from '../mixer/effect-groups';

// ── Estilos ──────────────────────────────────────────────────────────────────

/** Nombre y explicación de cada estilo, iguales en el panel y en su tooltip. */
export const TUNE_STYLE_INFO: Readonly<Record<VocalTuneStyle, { label: string; hint: string }>> = {
  natural: {
    label: 'Natural',
    hint: tr(
      'Centra cada nota y deja el vibrato y los deslizamientos: la voz sigue sonando a ella.',
      'Centers each note and leaves vibrato and slides alone: the vocal still sounds like itself.',
    ),
  },
  moderno: {
    label: tr('Moderno', 'Modern'),
    hint: tr('Más recto y rápido, como el pop actual; conserva parte del vibrato.', 'Straighter and faster, like today’s pop; keeps some of the vibrato.'),
  },
  duro: {
    label: tr('Duro', 'Hard'),
    hint: tr(
      'El autotune de trap y reggaetón: llegada instantánea y escalones entre notas.',
      'The trap and reggaeton autotune: instant arrival and steps between notes.',
    ),
  },
};

/** Ajustes del panel. `retuneMs` y `humanize` arrancan en los del estilo. */
export interface TuneSettings {
  style: VocalTuneStyle;
  /** Velocidad de corrección: ms hasta llegar a la nota (0 = escalón). */
  retuneMs: number;
  /** 0..1: las notas largas se corrigen más despacio. */
  humanize: number;
  /** 0..1: cuánto se acerca el centro al destino. */
  strength: number;
  /** Tonalidad forzada a mano en el panel (raíz + escala); `null` = la propuesta. */
  forcedKey: ProjectKey | null;
  /** 0..1: cuánto vibrato se conserva. Ausente = el del estilo. */
  keepVariation?: number;
}

export function defaultTuneSettings(style: VocalTuneStyle = 'natural'): TuneSettings {
  const preset = TUNE_STYLE_PRESETS[style];
  return { style, retuneMs: preset.retuneMs, humanize: preset.humanize, strength: 1, forcedKey: null };
}

/** Cambiar de estilo pone su velocidad y su humanizar (lo demás se queda). */
export function withStyle(settings: TuneSettings, style: VocalTuneStyle): TuneSettings {
  const preset = TUNE_STYLE_PRESETS[style];
  return { ...settings, style, retuneMs: preset.retuneMs, humanize: preset.humanize };
}

/** Los ajustes de una afinación ya hecha (para reabrir el panel donde se dejó). */
export function settingsFromTune(tune: VocalTune): TuneSettings {
  return {
    style: tune.style,
    retuneMs: tune.retuneMs,
    humanize: tune.humanize,
    strength: tune.strength,
    forcedKey: tune.key?.source === 'manual' ? tune.key : null,
  };
}

/** Lo que viaja al worker (`tuneToSongProcess`). */
export function tuneWorkerOptions(
  settings: TuneSettings,
  proposedKey: ProjectKey | null,
  previous: VocalTune | null,
): TuneWorkerOptions {
  return {
    style: settings.style,
    retuneMs: settings.retuneMs,
    humanize: settings.humanize,
    strength: settings.strength,
    ...(settings.keepVariation !== undefined ? { keepVariation: settings.keepVariation } : {}),
    // La forzada a mano > la propuesta (tema o detectada). Sin ninguna, el
    // motor cae a la de la propia voz.
    key: settings.forcedKey ?? proposedKey,
    previous,
  };
}

// ── Tonalidad en palabras ────────────────────────────────────────────────────

/** «Re menor», «Do mayor», «Re dórico»: lo que se dice en voz alta. */
export function shortKeyLabel(key: ProjectKey): string {
  const root = keyRootName(key.root);
  const scale = key.scale === 'Menor natural' ? 'menor' : key.scale.toLowerCase();
  return `${root} ${scale}`;
}

/**
 * La vuelta de acordes que se repite («Rem Sib Fa Do»): sin repetidos seguidos y
 * cortada en su periodo más corto. Si no se repite, los primeros `max`.
 */
export function chordCycle(harmony: Pick<HarmonyAnalysis, 'chords'>, max = 8): string[] {
  const seq: string[] = [];
  for (const c of harmony.chords) {
    const label = chordLabel(c);
    if (seq[seq.length - 1] !== label) seq.push(label);
  }
  for (let p = 1; p <= Math.min(max, seq.length); p++) {
    let repeats = true;
    for (let i = p; i < seq.length; i++) {
      if (seq[i] !== seq[i % p]) {
        repeats = false;
        break;
      }
    }
    if (repeats) return seq.slice(0, p);
  }
  return seq.slice(0, max);
}

/** «Re menor · acordes Rem–Sib–Fa–Do por compás». */
export function harmonySummary(
  key: ProjectKey | null,
  harmony: Pick<HarmonyAnalysis, 'chords' | 'segmentBeats'> | null,
  timeSig?: TimeSig,
): string {
  const parts: string[] = [key ? shortKeyLabel(key) : tr('Sin tonalidad clara', 'No clear key')];
  if (harmony && harmony.chords.length > 0) {
    const cycle = chordCycle(harmony);
    const bar = timeSig ? beatsInBar(timeSig) : 4;
    const every =
      Math.abs(harmony.segmentBeats - bar) < 1e-6
        ? tr('por compás', 'per bar')
        : tr(`cada ${harmony.segmentBeats} tiempos`, `every ${harmony.segmentBeats} beats`);
    parts.push(tr(`acordes ${cycle.join('–')} ${every}`, `chords ${cycle.join('–')} ${every}`));
  }
  return parts.join(' · ');
}

/** De dónde salió la tonalidad que se propone, dicho para el usuario. */
export const KEY_ORIGIN_LABEL = {
  tema: tr('la tonalidad del tema', 'the song key'),
  midi: tr('deducida de las notas MIDI', 'deduced from the MIDI notes'),
  audio: tr('deducida del audio del beat', 'deduced from the beat audio'),
} as const;
export type KeyOrigin = keyof typeof KEY_ORIGIN_LABEL;

export interface KeyProposal {
  key: ProjectKey | null;
  origin: KeyOrigin | null;
  /** Se puede ofrecer «Usar como tonalidad del tema» (no pisa una manual). */
  canAdopt: boolean;
}

/**
 * Qué tonalidad se propone: la del tema si la hay (una herramienta no la
 * discute), y si no, la que dedujo el análisis de la armonía —del MIDI o del
 * audio del beat—, que se ofrece para guardarla como la del tema.
 */
export function proposeKey(project: Pick<Project, 'key'>, harmony: HarmonyAnalysis | null): KeyProposal {
  if (project.key) return { key: project.key, origin: 'tema', canAdopt: false };
  if (!harmony?.key) return { key: null, origin: null, canAdopt: false };
  const key = projectKeyFromDetection(harmony.key.root, harmony.key.mode, harmony.source, harmony.key.confidence);
  return { key, origin: harmony.source, canAdopt: detectionMayReplaceKey(project.key, key) };
}

/** Raíz + escala elegidas a mano en el panel. */
export function manualKey(root: number, scale: string): ProjectKey {
  return { root: ((Math.round(root) % 12) + 12) % 12, scale, source: 'manual' };
}

// ── Resultado ────────────────────────────────────────────────────────────────

/** Cómo quedó: «12 notas · error medio por nota 33 → 1 cents». */
export function tuneResultLine(notes: number, before: number, after: number): string {
  const n = trCount(notes, 'nota', 'notas', 'note', 'notes');
  return tr(
    `${n} · error medio por nota ${Math.round(before)} → ${Math.round(after)} cents`,
    `${n} · average error per note ${Math.round(before)} → ${Math.round(after)} cents`,
  );
}

/** «4 cambian de nota · 7 solo se centran · 1 sin corregir». */
export function notesBreakdown(tune: Pick<VocalTune, 'notes'>): string {
  let moved = 0;
  let centered = 0;
  let bypass = 0;
  for (const n of tune.notes) {
    if (n.bypass) bypass++;
    else if (Math.round(n.detectedCents / 100) !== n.targetKey) moved++;
    else centered++;
  }
  const out: string[] = [];
  if (moved) out.push(tr(`${moved} cambian de nota`, `${moved} change note`));
  if (centered) out.push(tr(`${centered} solo se centran`, `${centered} only get centered`));
  if (bypass) out.push(tr(`${bypass} sin corregir`, `${bypass} left uncorrected`));
  return out.join(' · ') || tr('Sin notas', 'No notes');
}

// ── Re-sintetizar y A/B ──────────────────────────────────────────────────────

/**
 * Solo se re-sintetiza desde las notas si lo que suena ES el resultado de esa
 * afinación. Si el clip se procesó después (normalizar, invertir) o tiene puesto
 * el original del A/B, re-sintetizar tiraría esa edición: toca «Afinar al tema».
 */
export function canResynthesize(
  tune: Pick<VocalTune, 'resultSampleId'> | null | undefined,
  clip: Pick<Clip, 'sampleId'>,
): boolean {
  return !!tune && tune.resultSampleId !== undefined && tune.resultSampleId === clip.sampleId;
}

export type AbSide = 'afinado' | 'original';

/**
 * Qué lado del A/B suena. `null` si no hay A/B posible: no hay afinación, no se
 * renderizó, o el clip suena otra cosa (se editó después de afinar).
 */
export function abSide(
  tune: Pick<VocalTune, 'sourceSampleId' | 'resultSampleId'> | null | undefined,
  clip: Pick<Clip, 'sampleId'>,
): AbSide | null {
  if (!tune?.resultSampleId) return null;
  if (clip.sampleId === tune.resultSampleId) return 'afinado';
  if (clip.sampleId === tune.sourceSampleId) return 'original';
  return null;
}

/**
 * El cambio del A/B: el clip pasa a sonar el otro sample. No destruye nada —la
 * afinación y los dos WAV siguen en el proyecto— y se despacha con un `mergeKey`
 * por clip, así que alternar diez veces es un solo paso de undo.
 */
export function abSwapPatch(
  tune: Pick<VocalTune, 'sourceSampleId' | 'resultSampleId'> | null | undefined,
  clip: Pick<Clip, 'id' | 'sampleId'>,
): { id: Id; sampleId: Id } | null {
  const side = abSide(tune, clip);
  if (!side || !tune?.resultSampleId) return null;
  return { id: clip.id, sampleId: side === 'afinado' ? tune.sourceSampleId : tune.resultSampleId };
}

// ── Sobre qué clip actúa ─────────────────────────────────────────────────────

/** Mismo nombre que `VOCAL_TRACK_NAME` (state/vocal.ts), sin arrastrar el store. */
const VOICE_TRACK = 'voz';

function audioClipsOfActiveArrangement(project: Project): Clip[] {
  const active = new Set(
    Object.values(project.playlistTracks)
      .filter((t) => t.arrangementId === project.activeArrangementId)
      .map((t) => t.id),
  );
  return Object.values(project.clips).filter(
    (c) => c.kind === 'audio' && !!c.sampleId && active.has(c.playlistTrackId),
  );
}

/**
 * El clip de «Afinar al tema» lanzado desde el menú o la paleta: el clip de
 * audio abierto en el Editor de audio (el que el usuario tiene «seleccionado»
 * para editar); si no hay, el ÚLTIMO de la pista Voz (la toma más reciente
 * suele ser la de más tarde en el tema). `null` si no hay voz que afinar.
 */
export function tuneTargetClip(project: Project, openClipId: Id | null): Id | null {
  if (openClipId) {
    const open = project.clips[openClipId];
    if (open?.kind === 'audio' && open.sampleId) return open.id;
  }
  const voiceTracks = new Set(
    Object.values(project.playlistTracks)
      .filter((t) => t.arrangementId === project.activeArrangementId && t.name.trim().toLocaleLowerCase() === VOICE_TRACK)
      .map((t) => t.id),
  );
  let best: Clip | null = null;
  for (const c of audioClipsOfActiveArrangement(project)) {
    if (!voiceTracks.has(c.playlistTrackId)) continue;
    if (!best || c.start > best.start || (c.start === best.start && c.id > best.id)) best = c;
  }
  return best?.id ?? null;
}

// ── ¿Es una toma de voz? ─────────────────────────────────────────────────────

/** Esquema de las grabaciones de Orbit (`state/sample-gc.ts`, `recording:`). */
const RECORDING_SCHEME = 'recording:';

/**
 * ¿Este clip es una toma de voz? Sí si está en una pista de voz («Voz», «Vocal»,
 * «Adlibs»…), si ya se afinó, o si su sample es una toma grabada en Orbit
 * («Voz · toma 3»). Una edición de un beat (Normalizar) también es `recording:`,
 * pero su nombre no es de toma: por eso se mira el nombre y no solo la ruta.
 *
 * Para estas, el Editor de audio no ofrece cambiar el tempo del tema por el que
 * «detectó» en la voz (salía «46.2 BPM · Usar 46.2 BPM · 2× 92.3»): una voz no
 * marca el pulso, lo sigue.
 */
export function isVocalTake(
  project: Pick<Project, 'playlistTracks' | 'samples' | 'vocalTunes'>,
  clip: Pick<Clip, 'id' | 'playlistTrackId' | 'sampleId'>,
): boolean {
  if (project.vocalTunes?.[clip.id]) return true;
  if (isVoiceName(project.playlistTracks[clip.playlistTrackId]?.name)) return true;
  const sample = clip.sampleId ? project.samples[clip.sampleId] : undefined;
  if (!sample) return false;
  return sample.path.startsWith(RECORDING_SCHEME) && /\btoma\b/i.test(sample.name);
}

// ── El beat, para leer la armonía cuando no hay MIDI ─────────────────────────

/**
 * El audio que hace de beat: el clip de audio más largo del arreglo activo que
 * no es la voz (ni está en una pista Voz ni muteado). Prefiere la pista «Beat»
 * de Archivo → Importar audio. Un clip con estirado de tiempo que cambie el
 * tempo se salta: su rejilla ya no es la del proyecto y los acordes caerían en
 * compases equivocados.
 */
export function pickBeatClip(project: Project, voiceClipId: Id, beatTrackName = 'Beat'): Clip | null {
  const tracks = project.playlistTracks;
  const voice = project.clips[voiceClipId];
  let best: Clip | null = null;
  let bestScore = -Infinity;
  for (const c of audioClipsOfActiveArrangement(project)) {
    if (c.id === voiceClipId || c.muted) continue;
    if (voice && c.playlistTrackId === voice.playlistTrackId) continue;
    const track = tracks[c.playlistTrackId];
    if (!track || track.muted) continue;
    const name = track.name.trim().toLocaleLowerCase();
    if (name === VOICE_TRACK) continue;
    if (c.sampleId && project.vocalTunes?.[c.id]) continue;
    if (beatFirstBeatSec(c, project.tempo, project.samples[c.sampleId!]?.duration) === null) continue;
    const score = c.length + (name === beatTrackName.toLocaleLowerCase() ? 1e6 : 0);
    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
  }
  return best;
}

/**
 * Segundo DEL SAMPLE del beat en el que cae el beat 0 de la canción: así el
 * análisis cuenta los compases igual que la Playlist. Puede ser negativo (el
 * beat entra en el compás 9). `null` si el clip estira el tiempo (más de un 1 %).
 */
export function beatFirstBeatSec(clip: Clip, tempo: number, sampleDuration?: number): number | null {
  const spb = 60 / tempo;
  const offset = clip.audioOffset ?? 0;
  if (clip.audioStretch) {
    const source = clip.audioSourceLength ?? Math.max(0, (sampleDuration ?? 0) - offset);
    const played = clip.length * spb;
    if (!(source > 0) || Math.abs(played / source - 1) > 0.01) return null;
  }
  return offset - clip.start * spb;
}

/** Media de los dos canales (el análisis de armonía es mono). */
export function mixToMono(left: Float32Array, right: Float32Array): Float32Array {
  const n = Math.min(left.length, right.length);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = (left[i]! + right[i]!) * 0.5;
  return out;
}

// ── Pitch-shift del clip ─────────────────────────────────────────────────────

/** Transposición máxima del clip, en semitonos, hacia cada lado. */
export const PITCH_SEMITONES_MAX = 24;

/** `audioPitch` (semitonos con decimales) → semitonos enteros + cents (−50..50). */
export function splitPitch(pitch: number | undefined): { semitones: number; cents: number } {
  const total = Math.round((Number.isFinite(pitch) ? (pitch as number) : 0) * 100);
  const semitones = Math.round(total / 100);
  const cents = total - semitones * 100;
  // `Math.round` deja −0 en algunos casos: en pantalla saldría «−0».
  return { semitones: semitones || 0, cents: cents || 0 };
}

/** Semitonos + cents → `audioPitch`, acotado. 0 si no transpone. */
export function joinPitch(semitones: number, cents: number): number {
  const s = Math.max(-PITCH_SEMITONES_MAX, Math.min(PITCH_SEMITONES_MAX, Math.round(semitones)));
  const c = Math.max(-50, Math.min(50, Math.round(cents)));
  const total = Math.max(-PITCH_SEMITONES_MAX * 100, Math.min(PITCH_SEMITONES_MAX * 100, s * 100 + c));
  return total / 100 || 0;
}

/** «+2 st −15 ¢», «Sin transponer». */
export function pitchLabel(pitch: number | undefined): string {
  const { semitones, cents } = splitPitch(pitch);
  if (semitones === 0 && cents === 0) return tr('Sin transponer', 'Not transposed');
  const sign = (v: number) => (v > 0 ? `+${v}` : `−${Math.abs(v)}`);
  const parts: string[] = [];
  if (semitones !== 0) parts.push(`${sign(semitones)} st`);
  if (cents !== 0) parts.push(`${sign(cents)} ¢`);
  return parts.join(' ');
}
