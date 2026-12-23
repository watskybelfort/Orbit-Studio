/**
 * Catálogo de ventanas: la ÚNICA fuente del nombre, el icono, el atajo y la
 * descripción de cada herramienta del estudio.
 *
 * Antes había siete listas sueltas (Workspace, menú Ver, paleta, barra de
 * editores, catálogo de atajos, guías, Guía del estudio) y cada una bautizaba
 * a su manera: el Mixer era «Mixer» en el menú y «Mezcla» en la barra, el
 * Enrutado salía como «Enrutado (nodos)», «Enrutado (graph editor)» y
 * «Enrutado · conectar pistas», y el editor del canal y el de audio se
 * confundían («Editor de sonido» / «Editor de audio»). Quien busca algo por el
 * nombre que vio en otro sitio no lo encontraba.
 *
 * ── La convención (decidida aquí, que nadie la reabra en otra lista) ────────
 *
 * 1. Los cinco editores que existen igual en FL Studio se llaman COMO EN FL:
 *    Playlist, Channel Rack, Piano Roll, Mixer y Browser. Son términos de
 *    oficio, como 808, BPM o LUFS: el usuario viene de FL, exporta .mid+wav
 *    para seguir en FL y busca «piano roll», no «notas». Traducirlos obligaba a
 *    aprender un segundo vocabulario para las mismas cinco cosas.
 * 2. Todo lo demás, en español: Automatización, Enrutado, Separar stems…
 * 3. El nombre en español de lo que se HACE en cada editor (Ritmos, Notas,
 *    Arreglo, Mezcla, Sonidos) no se pierde: va en `aliases`, que la paleta usa
 *    para buscar, y en `purpose`, que sale en el tooltip. Escribir «arreglo» en
 *    Ctrl+K lleva a la Playlist.
 * 4. `name` es lo que se ve en TODAS partes: título de la ventana, menú, barra,
 *    paleta («Abrir …»), atajos y guías. Nadie escribe el literal a mano.
 *
 * Es UI pura: no toca core ni el proyecto.
 */

import { tr } from '@orbit/core';
import type { ReactElement } from 'react';
import {
  IconAutomation,
  IconCard,
  IconChannel,
  IconChannelRack,
  IconCollab,
  IconCompose,
  IconExport,
  IconGraph,
  IconHistory,
  IconLfo,
  IconLive,
  IconLyrics,
  IconMixer,
  IconPianoRoll,
  IconPlaylist,
  IconPrism,
  IconSettings,
  IconSpectrum,
  IconSplit,
  IconSynth,
  IconTrim,
  type IconProps,
} from '../icons';
import { WINDOW_IDS, type WindowId } from '../state/ui';

/** Un icono del set propio, con su tamaño por props. */
export type WindowIcon = (props: IconProps) => ReactElement;

/**
 * Bloques en que se agrupan las ventanas, en el orden del flujo de trabajo:
 * crear el beat, darle sonido, grabar y tratar el audio, mezclar, y lo del
 * proyecto. Los usan el menú Ver, «Más herramientas» y la paleta.
 */
export type WindowGroup = 'crear' | 'sonido' | 'audio' | 'mezcla' | 'proyecto';

export const WINDOW_GROUPS: readonly { id: WindowGroup; label: string }[] = [
  { id: 'crear', label: tr('Crear', 'Create') },
  { id: 'sonido', label: tr('Sonido', 'Sound') },
  { id: 'audio', label: tr('Grabar y audio', 'Recording and audio') },
  { id: 'mezcla', label: tr('Mezcla', 'Mix') },
  { id: 'proyecto', label: tr('Proyecto', 'Project') },
];

export interface WindowInfo {
  id: WindowId;
  /** El nombre que se ve, igual en todas partes. */
  name: string;
  /** El nombre donde no cabe entero: el segmentado de la barra. */
  short?: string;
  /** Otras formas de llamarlo (español, FL, inglés): solo para buscar. */
  aliases: readonly string[];
  /** Qué se hace ahí, en una línea (tooltip y «Más herramientas»). */
  purpose: string;
  /** Atajo global que la abre, si lo tiene (lo cablea `useShortcuts`). */
  key?: string;
  group: WindowGroup;
  Icon: WindowIcon;
}

export const WINDOW_CATALOG: Readonly<Record<WindowId, WindowInfo>> = {
  // ── Crear ──
  channelRack: {
    id: 'channelRack',
    name: 'Channel Rack',
    short: 'Rack',
    aliases: ['ritmos', 'pasos', 'step sequencer', 'secuenciador', 'canales', 'bateria', 'rhythm', 'steps', 'channels', 'drums'],
    purpose: tr('Programa los pasos del patrón y elige sus sonidos', 'Program the pattern’s steps and pick its sounds'),
    key: 'F6',
    group: 'crear',
    Icon: IconChannelRack,
  },
  pianoRoll: {
    id: 'pianoRoll',
    name: 'Piano Roll',
    aliases: ['notas', 'melodia', 'acordes', 'slide 808', 'midi', 'notes', 'melody', 'chords'],
    purpose: tr('Dibuja melodías, acordes y slides de 808', 'Draw melodies, chords and 808 slides'),
    key: 'F7',
    group: 'crear',
    Icon: IconPianoRoll,
  },
  playlist: {
    id: 'playlist',
    name: 'Playlist',
    aliases: ['arreglo', 'arrangement', 'cancion', 'timeline', 'linea de tiempo', 'song'],
    purpose: tr('Ordena patrones, beats y tomas de voz en la canción', 'Arrange patterns, beats and vocal takes in the song'),
    key: 'F5',
    group: 'crear',
    Icon: IconPlaylist,
  },
  liveView: {
    id: 'liveView',
    name: tr('Escenas en directo', 'Live scenes'),
    aliases: ['vista live', 'live', 'escenas', 'lanzar', 'pads', 'directo', 'session', 'live scenes', 'scenes', 'launch'],
    purpose: tr('Lanza patrones y escenas en vivo antes de decidir el arreglo', 'Launch patterns and scenes live before settling on the arrangement'),
    key: 'F8',
    group: 'crear',
    Icon: IconLive,
  },
  composer: {
    id: 'composer',
    name: tr('Compositor de beats', 'Beat composer'),
    aliases: ['componer', 'generar beat', 'beat entero', 'ia', 'compose', 'composer', 'generate beat', 'ai'],
    purpose: tr('Un beat entero por partes: batería, bajo, acordes, melodía y FX', 'A whole beat in parts: drums, bass, chords, melody and FX'),
    group: 'crear',
    Icon: IconCompose,
  },
  automation: {
    id: 'automation',
    name: tr('Automatización', 'Automation'),
    aliases: ['automation', 'curva', 'envolvente', 'dibujar cambios', 'curve', 'envelope'],
    purpose: tr('Dibuja cómo cambia un parámetro a lo largo de la canción', 'Draw how a parameter changes over the song'),
    group: 'crear',
    Icon: IconAutomation,
  },
  lfo: {
    id: 'lfo',
    name: 'LFO',
    aliases: ['lfos', 'modular', 'modulacion', 'vibrato', 'pulso', 'modulate', 'modulation'],
    purpose: tr('Repite un movimiento sobre un parámetro', 'Repeats a movement on a parameter'),
    group: 'crear',
    Icon: IconLfo,
  },
  // ── Sonido ──
  nova: {
    id: 'nova',
    name: 'Orbit Nova',
    aliases: ['sintetizador', 'synth', 'teclas', 'keys', 'instrumento', 'synthesizer', 'instrument'],
    purpose: tr('Diseña el timbre de un canal Nova', 'Design the tone of a Nova channel'),
    group: 'sonido',
    Icon: IconSynth,
  },
  prisma: {
    id: 'prisma',
    name: 'Orbit Prisma',
    aliases: ['sintetizador', 'synth', 'wavetable', 'instrumento', 'synthesizer', 'instrument'],
    purpose: tr('Diseña el sonido de un canal Prisma', 'Design the sound of a Prisma channel'),
    group: 'sonido',
    Icon: IconPrism,
  },
  channelEditor: {
    // Antes «Editor de sonido», que se confundía con el Editor de audio (el de
    // los clips). Este edita un CANAL del Channel Rack: «Channel settings» en FL.
    id: 'channelEditor',
    name: tr('Editor de canal', 'Channel editor'),
    aliases: ['editor de sonido', 'channel settings', 'sampler', 'keymap', 'canal', 'channel editor', 'channel'],
    purpose: tr('Ajusta el sonido y la salida del canal elegido en el Channel Rack', 'Adjust the sound and output of the channel selected in the Channel Rack'),
    group: 'sonido',
    Icon: IconChannel,
  },
  // ── Grabar y audio ──
  audioEditor: {
    id: 'audioEditor',
    name: tr('Editor de audio', 'Audio editor'),
    aliases: ['clip de audio', 'recortar', 'afinar', 'sample editor', 'onda', 'audio editor', 'audio clip', 'trim', 'tune', 'waveform'],
    purpose: tr('Recorta, estira y afina un clip de audio de la Playlist', 'Trim, stretch and tune an audio clip from the Playlist'),
    group: 'audio',
    Icon: IconTrim,
  },
  prompter: {
    id: 'prompter',
    name: tr('Apuntador de letras', 'Lyrics prompter'),
    aliases: ['teleprompter', 'prompter', 'letra', 'lyrics', 'transcribir', 'karaoke', 'transcribe'],
    purpose: tr('La letra al ritmo del audio mientras grabas', 'Lyrics in time with the audio while you record'),
    group: 'audio',
    Icon: IconLyrics,
  },
  stems: {
    id: 'stems',
    name: tr('Separar stems', 'Split stems'),
    aliases: ['stems', 'separar', 'acapella', 'kick', '808', 'hats', 'voz', 'split', 'vocals'],
    purpose: tr('Saca kick, 808, hats, melodía y voz de un beat o canción', 'Pull kick, 808, hats, melody and vocals out of a beat or song'),
    group: 'audio',
    Icon: IconSplit,
  },
  // ── Mezcla ──
  mixer: {
    id: 'mixer',
    name: 'Mixer',
    // Y los efectos por su nombre, que se ponen en él: «eq» no encontraba nada.
    aliases: ['mezcla', 'mezclador', 'niveles', 'efectos', 'faders', 'eq', 'ecualizador', 'compresor', 'reverb', 'delay', 'filtro', 'mix', 'levels', 'effects', 'equalizer', 'compressor', 'filter'],
    purpose: tr('Ajusta niveles, efectos y envíos', 'Set levels, effects and sends'),
    key: 'F9',
    group: 'mezcla',
    Icon: IconMixer,
  },
  graph: {
    id: 'graph',
    name: tr('Enrutado', 'Routing'),
    aliases: ['nodos', 'routing', 'graph', 'conexiones', 'cables', 'envios', 'connections', 'sends'],
    purpose: tr('Sigue y conecta el camino del sonido hasta el master', 'Follow and connect the sound’s path to the master'),
    group: 'mezcla',
    Icon: IconGraph,
  },
  scope: {
    id: 'scope',
    // C-14 del crítico: en español salía «Orbit Scope». Mismo `tr` que el
    // efecto analizador de core, para que efecto y ventana se llamen igual en
    // los dos idiomas. El nombre inglés sigue en los alias.
    name: tr('Orbit Analizador', 'Orbit Scope'),
    aliases: ['osciloscopio', 'analizador', 'espectro', 'senal', 'scope', 'orbit scope', 'oscilloscope', 'analyzer', 'spectrum', 'signal'],
    purpose: tr('Mira la señal de una pista', 'Watch a track’s signal'),
    group: 'mezcla',
    Icon: IconSpectrum,
  },
  export: {
    id: 'export',
    name: tr('Exportar', 'Export'),
    aliases: ['render', 'bounce', 'wav', 'mp3', 'mid', 'stems', 'export'],
    purpose: tr('Saca audio y MIDI para compartir o seguir en FL', 'Export audio and MIDI to share or keep going in FL'),
    group: 'mezcla',
    Icon: IconExport,
  },
  // ── Proyecto ──
  history: {
    id: 'history',
    name: tr('Historial', 'History'),
    aliases: ['deshacer', 'versiones', 'cambios', 'undo', 'history', 'versions', 'changes'],
    purpose: tr('Revisa los cambios y vuelve a una versión anterior', 'Review changes and go back to an earlier version'),
    group: 'proyecto',
    Icon: IconHistory,
  },
  projectInfo: {
    id: 'projectInfo',
    name: tr('Info del proyecto', 'Project info'),
    aliases: ['informacion', 'titulo', 'autor', 'notas del proyecto', 'project info', 'title', 'author', 'notes'],
    purpose: tr('Título, autor y notas de la sesión', 'Title, author and notes for the session'),
    group: 'proyecto',
    Icon: IconCard,
  },
  collab: {
    id: 'collab',
    name: tr('Colaboración', 'Collaboration'),
    aliases: ['sesion', 'sala', 'colaborar', 'compartir', 'online', 'collaboration', 'session', 'room', 'share'],
    purpose: tr('Trabaja en la misma sesión con otras personas', 'Work in the same session with other people'),
    group: 'proyecto',
    Icon: IconCollab,
  },
  settings: {
    id: 'settings',
    name: tr('Ajustes', 'Settings'),
    aliases: ['preferencias', 'configuracion', 'opciones', 'micro', 'tema', 'settings', 'preferences', 'options', 'mic', 'theme'],
    purpose: tr('Personaliza el estudio y configura tus dispositivos', 'Customize the studio and set up your devices'),
    key: 'F10',
    group: 'proyecto',
    Icon: IconSettings,
  },
};

/**
 * Lo que no es una ventana pero también tiene nombre y se abre desde varios
 * sitios: los dos paneles laterales y el modo sin paneles.
 */
export const PANEL_NAMES = {
  browser: {
    // C-14: «Browser» salía en inglés en la interfaz en español. «Navegador»
    // (masculino: encaja en «Mostrar el …» de la barra, el menú y la paleta);
    // «browser» queda de alias para quien venga de FL.
    name: tr('Navegador', 'Browser'),
    aliases: ['sonidos', 'biblioteca', 'libreria', 'samples', 'packs', 'browser', 'sounds', 'library'],
    purpose: tr('La biblioteca de sonidos, packs y tus carpetas', 'The library of sounds, packs and your folders'),
  },
  claude: {
    name: tr('Panel de Claude', 'Claude panel'),
    aliases: ['asistente', 'claude', 'ia', 'chat', 'assistant', 'ai'],
    purpose: tr('El asistente, a la derecha', 'The assistant, on the right'),
  },
  focus: {
    // «Modo Zen», «Modo compacto» y «Enfoque» eran la misma cosa con tres nombres.
    name: tr('Modo enfoque', 'Focus mode'),
    aliases: ['zen', 'compacto', 'limpio', 'ocultar paneles', 'focus', 'compact', 'hide panels'],
    purpose: tr('Oculta el Navegador y el panel de Claude sin perder su estado', 'Hides the Browser and the Claude panel without losing their state'),
  },
} as const;

/** El nombre en mitad de una frase: «Ocultar el panel de Claude». Solo baja la primera letra. */
export const midSentence = (name: string): string => name.charAt(0).toLowerCase() + name.slice(1);

/** Nombre visible de una ventana. */
export function windowName(id: WindowId): string {
  return WINDOW_CATALOG[id].name;
}

/** Tooltip: «Playlist · Ordena patrones… (F5)». */
export function windowTooltip(id: WindowId): string {
  const w = WINDOW_CATALOG[id];
  return `${w.name} · ${w.purpose}${w.key ? ` (${w.key})` : ''}`;
}

/** Texto para buscar una ventana en la paleta: alias + para qué sirve. */
export function windowKeywords(id: WindowId): string {
  const w = WINDOW_CATALOG[id];
  return `${w.aliases.join(' ')} ${w.purpose}`;
}

/** Ventanas de un bloque, en el orden del catálogo. */
export function windowsInGroup(group: WindowGroup): WindowInfo[] {
  return WINDOW_IDS.map((id) => WINDOW_CATALOG[id]).filter((w) => w.group === group);
}

/** Ventanas con atajo global, en el orden de las teclas F. */
export function windowsWithKey(): WindowInfo[] {
  return WINDOW_IDS.map((id) => WINDOW_CATALOG[id])
    .filter((w) => w.key !== undefined)
    .sort((a, b) => Number(a.key!.slice(1)) - Number(b.key!.slice(1)));
}
