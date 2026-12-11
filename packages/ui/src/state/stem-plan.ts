/**
 * Qué stems salen de una separación y cómo entran al proyecto. Puro (sin
 * React, sin motor, sin IPC) para poder probar las reglas que una regresión
 * rompería en silencio: el orden de las pistas, que los clips nuevos caigan
 * EXACTAMENTE donde sonaba el original, y que el original no se borre.
 *
 * Reglas:
 * - Una pista nueva por stem, justo debajo de la pista de origen y en el
 *   orden de `STEM_ORDER` (voz arriba, kick abajo: como se lee una sesión).
 * - Cada clip de audio de la pista que usaba ese sample se replica en cada
 *   pista de stem con el sample del stem y su MISMA ventana (inicio, longitud,
 *   offset, recorte, stretch, pitch, fundidos, ganancia, toma). El stem mide
 *   lo mismo que el sample original, así que el tiempo cuadra al sample.
 * - El original no se borra: se mutea. Desmutearlo y mutear los stems es la
 *   comparación A/B, y deshacer devuelve todo en un paso.
 * - Las pistas de stem heredan la pista de mixer de la de origen: suenan por
 *   la misma cadena que sonaba el original.
 */

import {
  createPlaylistTrack,
  newId,
  type Clip,
  type Command,
  type Id,
  type Project,
  type SampleRef,
  type TrackIcon,
  tr,
} from '@orbit/core';

export type StemKind = 'vocals' | 'melody' | 'bass' | 'drums' | 'kick' | 'snare' | 'hats';

/** Orden de las pistas de stem (de arriba abajo). */
export const STEM_ORDER: readonly StemKind[] = ['vocals', 'melody', 'bass', 'drums', 'kick', 'snare', 'hats'];

export const STEM_LABELS: Readonly<Record<StemKind, string>> = {
  vocals: tr('Voz', 'Vocals'),
  melody: tr('Melodía', 'Melody'),
  bass: tr('808 / Bajo', '808 / Bass'),
  drums: tr('Batería', 'Drums'),
  kick: 'Kick',
  snare: 'Snare / Clap',
  hats: 'Hi-hats',
};

const STEM_ICONS: Readonly<Record<StemKind, TrackIcon>> = {
  vocals: 'vocal',
  melody: 'keys',
  bass: 'bass',
  drums: 'drums',
  kick: 'drums',
  snare: 'drums',
  hats: 'drums',
};

export interface StemSelection {
  vocals: boolean;
  melody: boolean;
  bass: boolean;
  /** 'split' = kick + snare + hats; 'whole' = un solo stem de batería. */
  drums: 'split' | 'whole' | 'none';
}

export const DEFAULT_STEM_SELECTION: StemSelection = { vocals: true, melody: true, bass: true, drums: 'split' };

export function stemsToProduce(sel: StemSelection): StemKind[] {
  return STEM_ORDER.filter((k) => {
    if (k === 'vocals') return sel.vocals;
    if (k === 'melody') return sel.melody;
    if (k === 'bass') return sel.bass;
    if (k === 'drums') return sel.drums === 'whole';
    return sel.drums === 'split';
  });
}

/**
 * ¿Ese stem está vacío? Un beat sin voz devuelve un stem de voz con restos a
 * -70 dBFS; crear una pista para eso es ruido en la sesión. Umbrales: pico por
 * debajo de -45 dBFS o RMS por debajo de -60 dBFS.
 */
export function isSilentStem(peak: number, rms: number): boolean {
  return peak < 10 ** (-45 / 20) || rms < 10 ** (-60 / 20);
}

export interface ProducedStem {
  kind: StemKind;
  sample: SampleRef;
  silent: boolean;
}

export interface StemPlan {
  commands: Command[];
  label: string;
  /** Stems que entraron (en orden de pista). */
  added: StemKind[];
  /** Stems descartados por vacíos. */
  skipped: StemKind[];
}

const CLIP_WINDOW_KEYS = [
  'start', 'length', 'audioOffset', 'audioSourceLength', 'audioGrainOffset', 'audioGain',
  'audioStretch', 'audioPitch', 'fadeIn', 'fadeOut', 'lane', 'muted',
] as const;

export function planStemCommands(
  project: Project,
  sourceTrackId: Id,
  sourceSampleId: Id,
  stems: readonly ProducedStem[],
  opts: { skipSilent: boolean },
): StemPlan {
  const source = project.playlistTracks[sourceTrackId];
  if (!source) throw new Error(tr('La pista de origen ya no existe.', 'The source track no longer exists.'));
  const sourceSample = project.samples[sourceSampleId];
  if (!sourceSample) throw new Error(tr('El audio de origen ya no existe.', 'The source audio no longer exists.'));
  const sourceClips = Object.values(project.clips)
    .filter((c) => c.playlistTrackId === sourceTrackId && c.kind === 'audio' && c.sampleId === sourceSampleId)
    .sort((a, b) => a.start - b.start);
  if (sourceClips.length === 0) throw new Error(tr('Esa pista ya no tiene ese audio.', 'That track no longer has that audio.'));

  const ordered = [...stems].sort((a, b) => STEM_ORDER.indexOf(a.kind) - STEM_ORDER.indexOf(b.kind));
  const kept = ordered.filter((s) => !(opts.skipSilent && s.silent));
  const skipped = ordered.filter((s) => opts.skipSilent && s.silent).map((s) => s.kind);

  const commands: Command[] = [];
  // Hueco debajo de la pista de origen: las que venían detrás bajan.
  const below = Object.values(project.playlistTracks)
    .filter((t) => t.arrangementId === source.arrangementId && t.order > source.order)
    .sort((a, b) => a.order - b.order);
  for (const t of below) {
    commands.push({ type: 'patchPlaylistTrack', trackId: t.id, patch: { order: t.order + kept.length } });
  }

  const newClips: Clip[] = [];
  kept.forEach((stem, i) => {
    if (!project.samples[stem.sample.id]) commands.push({ type: 'registerSample', sample: stem.sample });
    const track = createPlaylistTrack(source.arrangementId, source.order + 1 + i, `${STEM_LABELS[stem.kind]} · ${source.name}`);
    track.icon = STEM_ICONS[stem.kind];
    track.height = source.height;
    if (source.mixerTrack !== undefined) track.mixerTrack = source.mixerTrack;
    commands.push({ type: 'addPlaylistTrack', track });
    for (const clip of sourceClips) {
      const copy: Clip = { id: newId(), kind: 'audio', playlistTrackId: track.id, start: clip.start, length: clip.length, muted: clip.muted, sampleId: stem.sample.id };
      for (const key of CLIP_WINDOW_KEYS) {
        const value = clip[key];
        if (value !== undefined) (copy as unknown as Record<string, unknown>)[key] = value;
      }
      newClips.push(copy);
    }
  });
  if (newClips.length) commands.push({ type: 'addClips', clips: newClips });

  // El original se mutea (no se borra) solo si entró al menos un stem.
  const toMute = kept.length ? sourceClips.filter((c) => !c.muted) : [];
  if (toMute.length) commands.push({ type: 'patchClips', patches: toMute.map((c) => ({ id: c.id, muted: true })) });

  return {
    commands,
    label: tr(`Separar stems de «${sourceSample.name}»`, `Split stems of “${sourceSample.name}”`),
    added: kept.map((s) => s.kind),
    skipped,
  };
}
