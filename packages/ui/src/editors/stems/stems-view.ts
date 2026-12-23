/**
 * Lo que la ventana «Separar stems» decide sin dibujar: qué pistas ofrece como
 * origen, qué texto lleva cada fase, si el botón Separar se puede pulsar (y si
 * no, por qué) y cómo se llamarán las pistas que va a crear.
 *
 * Vive aparte del `.tsx` para probarlo en Vitest sin DOM (regla de tests de
 * `packages/ui`): un botón que se habilita sin modelo o una vista previa que no
 * coincide con lo que luego entra al proyecto son regresiones silenciosas.
 * Sin imports de `state/app`: recibe el proyecto y los ids ya resueltos.
 */

import { formatPercent, tr, type Id, type Project } from '@orbit/core';
import { STEM_LABELS, stemsToProduce, type StemKind, type StemSelection } from '../../state/stem-plan';
import type { StemPhase } from '../../state/stem-separation';

/** Texto de cada fase tal como lo lee el usuario bajo la barra. */
export const STEM_PHASE_TEXT: Readonly<Record<StemPhase, string>> = {
  idle: tr('Listo', 'Ready'),
  decoding: tr('Leyendo el audio', 'Reading the audio'),
  separating: tr('Separando con IA', 'Separating with AI'),
  splitting: tr('Partiendo la batería', 'Splitting the drums'),
  saving: tr('Guardando stems', 'Saving stems'),
};

/** Las tres maneras de tratar la batería, en el orden del selector. */
export const DRUM_MODE_OPTIONS: readonly { value: StemSelection['drums']; label: string; short: string; hint: string }[] = [
  {
    value: 'split',
    label: tr('Partir en Kick, Snare/Clap y Hi-hats', 'Split into Kick, Snare/Clap and Hi-hats'),
    short: tr('Por piezas', 'By piece'),
    hint: tr('Tres pistas: cada pieza por su lado', 'Three tracks: each piece on its own'),
  },
  { value: 'whole', label: tr('Batería entera', 'Whole drum kit'), short: tr('Entera', 'Whole'), hint: tr('Una sola pista con toda la batería', 'A single track with all the drums') },
  { value: 'none', label: tr('Sin batería', 'No drums'), short: tr('Sin ella', 'None'), hint: tr('La batería no sale como stem', 'The drums are not output as a stem') },
];

/** 0..1 → «42 %». La barra nunca enseña más de 100 ni menos de 0. */
export function percentText(fraction: number): string {
  const f = Number.isFinite(fraction) ? Math.min(1, Math.max(0, fraction)) : 0;
  return formatPercent(f);
}

/** Segundos → «3:07» (o «1:02:05» si pasa de la hora). Sin duración: «—». */
export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '—';
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

export interface StemTrackOption {
  id: Id;
  name: string;
}

/**
 * Pistas que se pueden separar: las del arrangement activo con al menos un
 * clip de audio cuyo sample existe, en el orden de la playlist. Si la pista
 * ya elegida vive en otro arrangement (se abrió desde ahí y luego se cambió),
 * se mantiene en la lista para que el selector no la pierda.
 */
export function stemTrackOptions(project: Project, currentTrackId: Id | null): StemTrackOption[] {
  const withAudio = new Set<Id>();
  for (const clip of Object.values(project.clips)) {
    if (clip.kind === 'audio' && clip.sampleId && project.samples[clip.sampleId]) withAudio.add(clip.playlistTrackId);
  }
  return Object.values(project.playlistTracks)
    .filter((t) => withAudio.has(t.id) && (t.arrangementId === project.activeArrangementId || t.id === currentTrackId))
    .sort((a, b) => a.order - b.order)
    .map((t) => ({ id: t.id, name: t.name }));
}

export interface StemSampleOption {
  id: Id;
  name: string;
  duration: number;
}

/** Los audios de la pista (ids ya filtrados por `audioSamplesOfTrack`) con su nombre y duración. */
export function stemSampleOptions(project: Project, sampleIds: readonly Id[]): StemSampleOption[] {
  const out: StemSampleOption[] = [];
  for (const id of sampleIds) {
    const s = project.samples[id];
    if (s) out.push({ id, name: s.name, duration: s.duration });
  }
  return out;
}

export interface StemPreviewRow {
  kind: StemKind;
  /** Nombre exacto que tendrá la pista (el mismo que escribe `planStemCommands`). */
  trackName: string;
}

/** Pistas que se van a crear, de arriba abajo, con el nombre que llevarán. */
export function stemPreview(selection: StemSelection, sourceTrackName: string): StemPreviewRow[] {
  return stemsToProduce(selection).map((kind) => ({ kind, trackName: `${STEM_LABELS[kind]} · ${sourceTrackName}` }));
}

export interface SeparateGate {
  /** Hay app de escritorio (`window.orbit.ai`). */
  desktop: boolean;
  /** Ya se preguntó al main por los modelos. */
  modelsLoaded: boolean;
  /** Pista y audio elegidos y vivos en el proyecto. */
  hasSource: boolean;
  modelInstalled: boolean;
  modelDownloading: boolean;
  stemCount: number;
  /** Hay una separación en curso. */
  busy: boolean;
}

/**
 * Por qué el botón Separar no se puede pulsar, o null si se puede. El orden es
 * el de lo que el usuario tiene que resolver primero: sin escritorio nada
 * sirve; sin origen no hay qué separar; luego el modelo; luego la selección.
 */
export function separateBlocker(g: SeparateGate): string | null {
  if (g.busy) return tr('Ya hay una separación en curso.', 'A separation is already running.');
  if (!g.desktop) return tr('Separar stems requiere la app de escritorio.', 'Separating stems requires the desktop app.');
  if (!g.hasSource) return tr('Elige una pista con audio para separar.', 'Pick a track with audio to separate.');
  if (!g.modelsLoaded) return tr('Comprobando el modelo de separación…', 'Checking the separation model…');
  if (g.modelDownloading) return tr('Espera a que termine de bajar el modelo.', 'Wait for the model to finish downloading.');
  if (!g.modelInstalled) return tr('Descarga primero el modelo de separación.', 'Download the separation model first.');
  if (g.stemCount === 0) return tr('Elige al menos un stem.', 'Pick at least one stem.');
  return null;
}

/**
 * ¿La pareja pista/audio guardada en `useStems` sigue valiendo? El proyecto
 * puede haber cambiado desde que se abrió la ventana (pista borrada, clip
 * quitado, undo): entonces no hay origen y el botón no se habilita.
 */
export function hasLiveSource(
  project: Project,
  trackId: Id | null,
  sampleId: Id | null,
  trackSampleIds: readonly Id[],
): boolean {
  if (!trackId || !sampleId) return false;
  if (!project.playlistTracks[trackId] || !project.samples[sampleId]) return false;
  return trackSampleIds.includes(sampleId);
}
