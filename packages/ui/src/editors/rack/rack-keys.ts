/** Las teclas del Channel Rack (`hooks/editor-keys.ts`). */

import type { KeyBindings } from '../../hooks/editor-keys';

export type RackKey = 'sound-prev' | 'sound-next' | 'duplicate' | 'rotate-left' | 'rotate-right';

export const RACK_KEYS: KeyBindings<RackKey> = {
  'shift+ArrowUp': 'sound-prev',
  'shift+ArrowDown': 'sound-next',
  'alt+KeyC': 'duplicate',
  'ctrl+shift+ArrowLeft': 'rotate-left',
  'ctrl+shift+ArrowRight': 'rotate-right',
};
