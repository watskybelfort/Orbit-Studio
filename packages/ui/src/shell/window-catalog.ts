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

import { createElement, type ReactElement } from 'react';
import {
  IconAutomation,
  IconChannelRack,
  IconCollab,
  IconExport,
  IconGraph,
  IconLfo,
  IconLive,
  IconMixer,
  IconPattern,
  IconPianoRoll,
  IconPlaylist,
  IconSettings,
  IconTrack,
  IconWave,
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
  { id: 'crear', label: 'Crear' },
  { id: 'sonido', label: 'Sonido' },
  { id: 'audio', label: 'Grabar y audio' },
  { id: 'mezcla', label: 'Mezcla' },
  { id: 'proyecto', label: 'Proyecto' },
];

export interface WindowInfo {
  id: WindowId;
  /** El nombre que se ve, igual en todas partes. */
  name: string;
  /** Otras formas de llamarlo (español, FL, inglés): solo para buscar. */
  aliases: readonly string[];
  /** Qué se hace ahí, en una línea (tooltip y «Más herramientas»). */
  purpose: string;
  /** Atajo global que la abre, si lo tiene (lo cablea `useShortcuts`). */
  key?: string;
  group: WindowGroup;
  Icon: WindowIcon;
}

const trackIcon =
  (kind: string): WindowIcon =>
  (props) =>
    createElement(IconTrack, { ...props, kind });

export const WINDOW_CATALOG: Readonly<Record<WindowId, WindowInfo>> = {
  // ── Crear ──
  channelRack: {
    id: 'channelRack',
    name: 'Channel Rack',
    aliases: ['ritmos', 'pasos', 'step sequencer', 'secuenciador', 'canales', 'bateria'],
    purpose: 'Programa los pasos del patrón y elige sus sonidos',
    key: 'F6',
    group: 'crear',
    Icon: IconChannelRack,
  },
  pianoRoll: {
    id: 'pianoRoll',
    name: 'Piano Roll',
    aliases: ['notas', 'melodia', 'acordes', 'slide 808', 'midi'],
    purpose: 'Dibuja melodías, acordes y slides de 808',
    key: 'F7',
    group: 'crear',
    Icon: IconPianoRoll,
  },
  playlist: {
    id: 'playlist',
    name: 'Playlist',
    aliases: ['arreglo', 'arrangement', 'cancion', 'timeline', 'linea de tiempo'],
    purpose: 'Ordena patrones, beats y tomas de voz en la canción',
    key: 'F5',
    group: 'crear',
    Icon: IconPlaylist,
  },
  liveView: {
    id: 'liveView',
    name: 'Escenas en directo',
    aliases: ['vista live', 'live', 'escenas', 'lanzar', 'pads', 'directo', 'session'],
    purpose: 'Lanza patrones y escenas en vivo antes de decidir el arreglo',
    key: 'F8',
    group: 'crear',
    Icon: IconLive,
  },
  composer: {
    id: 'composer',
    name: 'Compositor de beats',
    aliases: ['componer', 'generar beat', 'beat entero', 'ia'],
    purpose: 'Un beat entero por partes: batería, bajo, acordes, melodía y FX',
    group: 'crear',
    Icon: IconPattern,
  },
  automation: {
    id: 'automation',
    name: 'Automatización',
    aliases: ['automation', 'curva', 'envolvente', 'dibujar cambios'],
    purpose: 'Dibuja cómo cambia un parámetro a lo largo de la canción',
    group: 'crear',
    Icon: IconAutomation,
  },
  lfo: {
    id: 'lfo',
    name: 'LFO',
    aliases: ['lfos', 'modular', 'modulacion', 'vibrato', 'pulso'],
    purpose: 'Repite un movimiento sobre un parámetro',
    group: 'crear',
    Icon: IconLfo,
  },
  // ── Sonido ──
  nova: {
    id: 'nova',
    name: 'Orbit Nova',
    aliases: ['sintetizador', 'synth', 'teclas', 'keys', 'instrumento'],
    purpose: 'Diseña el timbre de un canal Nova',
    group: 'sonido',
    Icon: trackIcon('keys'),
  },
  prisma: {
    id: 'prisma',
    name: 'Orbit Prisma',
    aliases: ['sintetizador', 'synth', 'wavetable', 'instrumento'],
    purpose: 'Diseña el sonido de un canal Prisma',
    group: 'sonido',
    Icon: trackIcon('synth'),
  },
  channelEditor: {
    // Antes «Editor de sonido», que se confundía con el Editor de audio (el de
    // los clips). Este edita un CANAL del Channel Rack: «Channel settings» en FL.
    id: 'channelEditor',
    name: 'Editor de canal',
    aliases: ['editor de sonido', 'channel settings', 'sampler', 'keymap', 'canal'],
    purpose: 'Ajusta el sonido y la salida del canal elegido en el Channel Rack',
    group: 'sonido',
    Icon: trackIcon('fx'),
  },
  // ── Grabar y audio ──
  audioEditor: {
    id: 'audioEditor',
    name: 'Editor de audio',
    aliases: ['clip de audio', 'recortar', 'afinar', 'sample editor', 'onda'],
    purpose: 'Recorta, estira y afina un clip de audio de la Playlist',
    group: 'audio',
    Icon: IconWave,
  },
  prompter: {
    id: 'prompter',
    name: 'Apuntador de letras',
    aliases: ['teleprompter', 'prompter', 'letra', 'lyrics', 'transcribir', 'karaoke'],
    purpose: 'La letra al ritmo del audio mientras grabas',
    group: 'audio',
    Icon: trackIcon('vocal'),
  },
  stems: {
    id: 'stems',
    name: 'Separar stems',
    aliases: ['stems', 'separar', 'acapella', 'kick', '808', 'hats', 'voz'],
    purpose: 'Saca kick, 808, hats, melodía y voz de un beat o canción',
    group: 'audio',
    Icon: IconWave,
  },
  // ── Mezcla ──
  mixer: {
    id: 'mixer',
    name: 'Mixer',
    aliases: ['mezcla', 'mezclador', 'niveles', 'efectos', 'faders', 'mix'],
    purpose: 'Ajusta niveles, efectos y envíos',
    key: 'F9',
    group: 'mezcla',
    Icon: IconMixer,
  },
  graph: {
    id: 'graph',
    name: 'Enrutado',
    aliases: ['nodos', 'routing', 'graph', 'conexiones', 'cables', 'envios'],
    purpose: 'Sigue y conecta el camino del sonido hasta el master',
    group: 'mezcla',
    Icon: IconGraph,
  },
  scope: {
    id: 'scope',
    name: 'Orbit Scope',
    aliases: ['osciloscopio', 'analizador', 'espectro', 'senal'],
    purpose: 'Mira la señal de una pista',
    group: 'mezcla',
    Icon: IconWave,
  },
  export: {
    id: 'export',
    name: 'Exportar',
    aliases: ['render', 'bounce', 'wav', 'mp3', 'mid', 'stems'],
    purpose: 'Saca audio y MIDI para compartir o seguir en FL',
    group: 'mezcla',
    Icon: IconExport,
  },
  // ── Proyecto ──
  history: {
    id: 'history',
    name: 'Historial',
    aliases: ['deshacer', 'versiones', 'cambios', 'undo'],
    purpose: 'Revisa los cambios y vuelve a una versión anterior',
    group: 'proyecto',
    Icon: trackIcon('fx'),
  },
  projectInfo: {
    id: 'projectInfo',
    name: 'Info del proyecto',
    aliases: ['informacion', 'titulo', 'autor', 'notas del proyecto'],
    purpose: 'Título, autor y notas de la sesión',
    group: 'proyecto',
    Icon: IconPattern,
  },
  collab: {
    id: 'collab',
    name: 'Colaboración',
    aliases: ['sesion', 'sala', 'colaborar', 'compartir', 'online'],
    purpose: 'Trabaja en la misma sesión con otras personas',
    group: 'proyecto',
    Icon: IconCollab,
  },
  settings: {
    id: 'settings',
    name: 'Ajustes',
    aliases: ['preferencias', 'configuracion', 'opciones', 'micro', 'tema'],
    purpose: 'Personaliza el estudio y configura tus dispositivos',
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
    name: 'Browser',
    aliases: ['sonidos', 'biblioteca', 'libreria', 'samples', 'packs'],
    purpose: 'La biblioteca de sonidos, packs y tus carpetas',
  },
  claude: {
    name: 'Panel de Claude',
    aliases: ['asistente', 'claude', 'ia', 'chat'],
    purpose: 'El asistente, a la derecha',
  },
  focus: {
    // «Modo Zen», «Modo compacto» y «Enfoque» eran la misma cosa con tres nombres.
    name: 'Modo enfoque',
    aliases: ['zen', 'compacto', 'limpio', 'ocultar paneles'],
    purpose: 'Oculta el Browser y el panel de Claude sin perder su estado',
  },
} as const;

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
