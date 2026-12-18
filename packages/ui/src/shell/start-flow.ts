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
 *
 * Sin React ni DOM: el estado de «pantalla abierta» es un store de zustand
 * VANILLA, que se lee igual desde la paleta, el menú y los tests.
 */

import { tr, type Project } from '@orbit/core';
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
    title: tr('Grabar voz sobre un beat', 'Record vocals over a beat'),
    text: tr('Trae tu beat (wav o mp3), deja lista la pista Voz con el micro armado y abre el escritorio de grabar.', 'Bring in your beat (wav or mp3), get the Vocal track ready with the mic armed and open the recording workspace.'),
  },
  {
    id: 'nuevo-beat',
    title: tr('Nuevo beat', 'New beat'),
    text: tr('Un proyecto nuevo con un kit básico ya en el Channel Rack —kick, clap, hats y 808— y el Piano Roll para programar.', 'A new project with a basic kit already in the Channel Rack —kick, clap, hats and 808— and the Piano Roll to program.'),
  },
  {
    id: 'plantilla',
    title: tr('Desde una plantilla', 'From a template'),
    text: tr('Trap, boom bap, reggaetón o voz sobre beat, ya montados y con el mixer enrutado.', 'Trap, boom bap, reggaeton or vocals over a beat, already set up with the mixer routed.'),
  },
  {
    id: 'abrir',
    title: tr('Abrir…', 'Open…'),
    text: tr('Un proyecto .orbit de tu disco.', 'An .orbit project from your disk.'),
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
    ? tr('Beat en la pista Beat. La pista Voz tiene el micro armado: pulsa Rec y canta encima.', 'Beat is on the Beat track. The Vocal track has the mic armed: press Rec and sing over it.')
    : tr('La pista Voz está lista. Trae el beat con Archivo → Importar audio… o arrastrándolo a la Playlist.', 'The Vocal track is ready. Bring in the beat with File → Import audio… or by dragging it onto the Playlist.');
}

// ── El kit de «Nuevo beat» ───────────────────────────────────────────────────

/**
 * «Nuevo beat» abría un rack vacío («Sin canales») mientras FL arranca con un
 * kit (crítico externo C-29). El kit básico son cinco piezas de la librería de
 * fábrica, del género elegido: kick, clap (o caja), hat, open hat y un 808 largo.
 * Aquí se ELIGEN, en puro, contra el manifest; cargarlas es lo de siempre
 * (`addSamplerChannels` del Browser, en un solo paso de undo).
 */
export type KitGenre = 'trap' | 'boombap' | 'reggaeton';

/** Una pieza del kit: con qué etiqueta se busca y en qué categoría. */
interface KitPiece {
  category: string;
  /** Etiquetas aceptadas, en orden de preferencia. */
  tags: readonly string[];
}

/** El golpe de la caja depende del género: palmada en trap, caja en los otros dos. */
function kitPieces(genre: KitGenre): KitPiece[] {
  return [
    { category: 'drums', tags: ['kick'] },
    { category: 'drums', tags: genre === 'trap' ? ['clap', 'snare'] : ['snare', 'clap'] },
    { category: 'drums', tags: ['hat'] },
    { category: 'drums', tags: ['openhat'] },
    { category: '808s', tags: ['long', '808'] },
  ];
}

/** Lo mínimo de una entrada del manifest (`SoundEntry` de `@orbit/sound-library`). */
export interface KitEntryLike {
  id: string;
  category: string;
  subcategory?: string;
  tags: readonly string[];
}

/**
 * Las piezas del kit básico, en el orden del rack. Prefiere el género pedido y,
 * si al género le falta una pieza (el reggaetón no trae open hat), la toma de
 * cualquier otro. Las capas sueltas (`layer`, un click de kick) no cuentan como
 * pieza. Lo que no aparece en el manifest, simplemente no entra.
 */
export function newBeatKit<T extends KitEntryLike>(entries: readonly T[], genre: KitGenre = 'trap'): T[] {
  const out: T[] = [];
  for (const piece of kitPieces(genre)) {
    const fits = (e: T) => e.category === piece.category && !e.tags.includes('layer') && !out.includes(e);
    let found: T | undefined;
    for (const tag of piece.tags) {
      const withTag = (e: T) => fits(e) && e.tags.includes(tag);
      found =
        entries.find((e) => withTag(e) && (e.subcategory === genre || e.tags.includes(genre))) ??
        entries.find(withTag);
      if (found) break;
    }
    if (found) out.push(found);
  }
  return out;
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
    name: tr('Crea el ritmo', 'Make the rhythm'),
    text: tr('Elige sonidos y dibuja pasos. ¿Ya tienes un beat? Tráelo a la Playlist.', 'Pick sounds and draw steps. Already have a beat? Bring it into the Playlist.'),
    action: { id: 'importar-beat', label: tr('Importar audio…', 'Import audio…') },
  },
  { window: 'pianoRoll', name: tr('Escribe la melodía', 'Write the melody'), text: tr('Dibuja notas, acordes y slides de 808.', 'Draw notes, chords and 808 slides.') },
  { window: 'playlist', name: tr('Construye la canción', 'Build the song'), text: tr('Ordena tus patrones, el beat y tus grabaciones.', 'Arrange your patterns, the beat and your recordings.') },
  {
    window: 'playlist',
    name: tr('Graba tu voz', 'Record your vocals'),
    text: tr('La toma cae en la pista Voz, en la Playlist. Según el modo de grabación: después de lo último que grabaste, encima como otra toma para elegir la mejor, o desde el cursor.', 'The take lands on the Vocal track, in the Playlist. Depending on the recording mode: after the last thing you recorded, on top as another take so you can pick the best, or from the cursor.'),
    action: { id: 'grabar-voz', label: tr('Preparar para grabar', 'Get ready to record') },
  },
  {
    window: 'audioEditor',
    name: tr('Afínala con el tema', 'Tune it to the song'),
    text: tr('Orbit lee la tonalidad y los acordes del beat y afina la toma contra ellos.', 'Orbit reads the beat’s key and chords and tunes the take against them.'),
    action: { id: 'afinar-al-tema', label: tr('Afinar al tema…', 'Tune to the song…') },
  },
  { window: 'mixer', name: tr('Dale espacio a cada sonido', 'Give each sound its space'), text: tr('Equilibra niveles y efectos con la voz por encima del beat.', 'Balance levels and effects with the vocal sitting above the beat.') },
  { window: 'export', name: tr('Saca tu música del estudio', 'Take your music out of the studio'), text: tr('Exporta audio o MIDI para compartir o seguir en FL.', 'Export audio or MIDI to share or keep going in FL.') },
];
