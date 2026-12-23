/** Las teclas del Piano Roll (`hooks/editor-keys.ts`). Donde se puede, las de FL. */

import type { KeyBindings } from '../../hooks/editor-keys';
import { TOOLS, type PianoRollTool } from './tools';

export type RollKey =
  | PianoRollTool
  | 'slide' | 'ghosts'
  | 'quantize' | 'legato' | 'glue' | 'flam' | 'humanize' | 'chord'
  | 'octave-up' | 'octave-down' | 'rotate-left' | 'rotate-right'
  | 'arp' | 'strum' | 'chop' | 'riff' | 'repeat' | 'menu';

const TOOL_KEYS = Object.fromEntries(TOOLS.map((t) => [t.key, t.id])) as Record<string, PianoRollTool>;

export const ROLL_KEYS: KeyBindings<RollKey> = {
  ...TOOL_KEYS,
  KeyS: 'slide',
  'ctrl+KeyQ': 'quantize',
  'ctrl+KeyL': 'legato',
  'ctrl+KeyG': 'glue',
  'ctrl+shift+ArrowUp': 'octave-up',
  'ctrl+shift+ArrowDown': 'octave-down',
  'ctrl+shift+ArrowLeft': 'rotate-left',
  'ctrl+shift+ArrowRight': 'rotate-right',
  'alt+KeyA': 'arp',
  'alt+KeyS': 'strum',
  'alt+KeyU': 'chop',
  'shift+alt+KeyU': 'repeat',
  'alt+KeyG': 'riff',
  'alt+KeyF': 'flam',
  'alt+KeyR': 'humanize',
  'alt+KeyC': 'chord',
  'alt+KeyV': 'ghosts',
  ContextMenu: 'menu',
  'shift+F10': 'menu',
};

/** Con la tecla mantenida se repiten; lo demás se haría y se desharía solo. */
export const ROLL_REPEATS: ReadonlySet<RollKey> = new Set(['octave-up', 'octave-down', 'rotate-left', 'rotate-right']);
