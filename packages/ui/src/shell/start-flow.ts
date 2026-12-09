/**
 * Pantalla de inicio y Guía del estudio: las decisiones, en puro.
 *
 * El crítico abrió Orbit por primera vez y se encontró la Playlist, el Mixer y
 * Separar stems uno encima de otro, más el cartel de Recuperar, y «no sé por
 * dónde empezar». Y la Guía iba de Ritmos a Exportar sin un solo paso de
 * grabar ni afinar la voz, que es la mitad de su flujo.
 *
 * Aquí vive lo que se puede romper sin que se note en pantalla:
 *
 * - **Cuándo sale la pantalla de inicio** (`shouldShowStart`): solo si Orbit
 *   arranca con un proyecto vacío. Si se reabre el último proyecto, no; si hay
 *   algo que recuperar, tampoco (manda el cartel de Recuperar, que no se tapa);
 *   y nunca si el usuario la apagó.
 * - **Qué ofrece** (`START_CHOICES`) y qué escritorio deja cada opción
 *   (`START_DESKTOP`): una sola ventana principal al empezar, y el escritorio
 *   del flujo elegido después.
 * - **Los pasos de la Guía** (`GUIDE_STEPS`), con la ventana que abre cada uno
 *   (su nombre sale del catálogo, `windowName`) o la acción directa.
 * - **Qué toma se afina** desde la Guía (`pickTuneClip`).
 *
 * Sin React ni DOM: el estado de «pantalla abierta» es un store de zustand
 * VANILLA, que se lee igual desde la paleta, el menú y los tests.
 */

import type { Clip, Id, Project } from '@orbit/core';
import { createStore } from 'zustand/vanilla';
import type { StartupDecision } from '../state/startup-project';
import type { WindowId } from '../state/ui';

// ── Cuándo sale ──────────────────────────────────────────────────────────────

/** Clave de settings.json: `false` = no enseñar la pantalla de inicio al arrancar. */
export const START_SCREEN_KEY = 'startScreen';

/** Lo guardado, o encendida si falta o no se entiende. */
export function parseStartScreenSetting(raw: unknown): boolean {
  return raw !== false;
}

/** Un proyecto recién creado: sin canales ni clips (nada que se pierda al cambiarlo). */
export function isProjectEmpty(project: Pick<Project, 'channelOrder' | 'clips'>): boolean {
  if (project.channelOrder.length > 0) return false;
  for (const clip of Object.values(project.clips)) if (clip) return false;
  return true;
}

export interface StartScreenInput {
  /** Lo que decidió `decideStartup` (state/startup-project.ts). */
  decision: StartupDecision['kind'];
  /** Ajustes → Escritorio → «Pantalla de inicio». */
  enabled: boolean;
  projectIsEmpty: boolean;
}

/**
 * ¿Sale la pantalla de inicio? Solo arrancando vacío: con el último proyecto
 * reabierto ya hay por dónde seguir, y con algo que recuperar el cartel de
 * Recuperar es lo primero (la pantalla no se pone encima: sale después, si se
 * descarta).
 */
export function shouldShowStart(input: StartScreenInput): boolean {
  if (!input.enabled || !input.projectIsEmpty) return false;
  return input.decision === 'empty' || input.decision === 'missing';
}

// ── Qué ofrece ───────────────────────────────────────────────────────────────

export type StartChoiceId = 'grabar-voz' | 'nuevo-beat' | 'plantilla' | 'abrir';

export interface StartChoice {
  id: StartChoiceId;
  title: string;
  text: string;
}

/** En este orden: el flujo de voz primero, que es para lo que existe Orbit. */
export const START_CHOICES: readonly StartChoice[] = [
  {
    id: 'grabar-voz',
    title: 'Grabar voz sobre un beat',
    text: 'Trae tu beat (wav o mp3), deja lista la pista Voz con el micro armado y abre el escritorio de grabar.',
  },
  {
    id: 'nuevo-beat',
    title: 'Nuevo beat',
    text: 'Un proyecto vacío con el Channel Rack y el Piano Roll para programar desde cero.',
  },
  {
    id: 'plantilla',
    title: 'Desde una plantilla',
    text: 'Trap, boom bap, reggaetón o voz sobre beat, ya montados y con el mixer enrutado.',
  },
  {
    id: 'abrir',
    title: 'Abrir…',
    text: 'Un proyecto .orbit de tu disco.',
  },
];

/** Escritorios (ids de `LAYOUT_PRESETS`, state/layouts.ts) del flujo. */
export const GRABAR_VOZ_DESKTOP = 'grabar-voz';
export const NEW_BEAT_DESKTOP = 'componer';

/**
 * Escritorio que deja cada opción; null = el que haya. Abrir un proyecto no
 * cambia el escritorio: es el tuyo. La plantilla depende de cuál
 * (`desktopForTemplate`).
 */
export const START_DESKTOP: Readonly<Record<StartChoiceId, string | null>> = {
  'grabar-voz': GRABAR_VOZ_DESKTOP,
  'nuevo-beat': NEW_BEAT_DESKTOP,
  plantilla: NEW_BEAT_DESKTOP,
  abrir: null,
};

/** Plantilla de fábrica que usa «Grabar voz sobre un beat» (id de project-templates). */
export const VOICE_TEMPLATE_ID = 'factory:voz-sobre-beat';

/** Escritorio con el que queda una plantilla: la de voz va a grabar. */
export function desktopForTemplate(templateId: string): string {
  return templateId === VOICE_TEMPLATE_ID ? GRABAR_VOZ_DESKTOP : NEW_BEAT_DESKTOP;
}

/** Escritorio mientras se elige: una sola ventana principal, la Playlist. */
export const START_WAITING_DESKTOP = 'arreglar';

/** Aviso al terminar «Grabar voz sobre un beat», según si entró el beat. */
export function voiceStartNotice(beatImported: boolean): string {
  return beatImported
    ? 'Beat en la pista Beat. La pista Voz tiene el micro armado: pulsa Rec y canta encima.'
    : 'La pista Voz está lista. Trae el beat con Archivo → Importar audio… o arrastrándolo a la Playlist.';
}

/** Recientes que se pueden abrir (los que siguen en disco), hasta `max`. */
export function startRecents<T extends { exists: boolean }>(recents: readonly T[], max = 5): T[] {
  return recents.filter((r) => r.exists).slice(0, max);
}

// ── Estado de la pantalla (abierta / cerrada) ────────────────────────────────

export const startScreenStore = createStore<{ open: boolean }>(() => ({ open: false }));

/** Abre la pantalla de inicio (arranque, Ayuda → Pantalla de inicio, paleta). */
export function openStartScreen(): void {
  startScreenStore.setState({ open: true });
}

export function closeStartScreen(): void {
  startScreenStore.setState({ open: false });
}

// ── Guía del estudio ─────────────────────────────────────────────────────────

/** Acciones directas de un paso de la Guía (las ejecuta StudioGuide.tsx). */
export type GuideAction = 'importar-beat' | 'grabar-voz' | 'afinar-al-tema';

export interface GuideStep {
  /** Ventana que abre el paso; su nombre visible es `windowName(window)`. */
  window: WindowId;
  name: string;
  text: string;
  /** Botón directo del paso (además de abrir su ventana). */
  action?: { id: GuideAction; label: string };
}

/**
 * Del ritmo (o del beat de otro) a la canción con tu voz, en orden. Los pasos
 * de voz dicen DÓNDE cae la toma: era lo que el crítico no sabía al grabar.
 */
export const GUIDE_STEPS: readonly GuideStep[] = [
  {
    window: 'channelRack',
    name: 'Crea el ritmo',
    text: 'Elige sonidos y dibuja pasos. ¿Ya tienes un beat? Tráelo a la Playlist.',
    action: { id: 'importar-beat', label: 'Importar audio…' },
  },
  { window: 'pianoRoll', name: 'Escribe la melodía', text: 'Dibuja notas, acordes y slides de 808.' },
  { window: 'playlist', name: 'Construye la canción', text: 'Ordena tus patrones, el beat y tus grabaciones.' },
  {
    window: 'playlist',
    name: 'Graba tu voz',
    text: 'La toma cae en la pista Voz, en la Playlist. Según el modo de grabación: después de lo último que grabaste, encima como otra toma para elegir la mejor, o desde el cursor.',
    action: { id: 'grabar-voz', label: 'Preparar para grabar' },
  },
  {
    window: 'audioEditor',
    name: 'Afínala con el tema',
    text: 'Orbit lee la tonalidad y los acordes del beat y afina la toma contra ellos.',
    action: { id: 'afinar-al-tema', label: 'Afinar al tema…' },
  },
  { window: 'mixer', name: 'Dale espacio a cada sonido', text: 'Equilibra niveles y efectos con la voz por encima del beat.' },
  { window: 'export', name: 'Saca tu música del estudio', text: 'Exporta audio o MIDI para compartir o seguir en FL.' },
];

/**
 * La toma que afina el botón de la Guía: la que tiene abierta el Editor de
 * audio; si no, la última de la pista Voz; si no, el último audio del arreglo
 * activo. null si no hay ningún audio.
 */
export function pickTuneClip(project: Project, audioClipId: Id | null): Id | null {
  const isAudio = (clip: Clip | null | undefined): clip is Clip => !!clip && clip.kind === 'audio' && !!clip.sampleId;
  if (audioClipId && isAudio(project.clips[audioClipId])) return audioClipId;
  const tracks = Object.values(project.playlistTracks).filter(
    (t) => t && t.arrangementId === project.activeArrangementId,
  );
  const trackIds = new Set(tracks.map((t) => t.id));
  const voice = new Set(tracks.filter((t) => t.name.trim().toLocaleLowerCase('es') === 'voz').map((t) => t.id));
  let best: Clip | null = null;
  let bestVoice: Clip | null = null;
  for (const clip of Object.values(project.clips)) {
    if (!isAudio(clip) || !trackIds.has(clip.playlistTrackId)) continue;
    if (!best || clip.start > best.start) best = clip;
    if (voice.has(clip.playlistTrackId) && (!bestVoice || clip.start > bestVoice.start)) bestVoice = clip;
  }
  return (bestVoice ?? best)?.id ?? null;
}
