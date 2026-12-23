import type { KeyBindings } from '../src/hooks/editor-keys';
import { SHORTCUTS } from '../src/shell/shortcuts-catalog';

const ARROWS: Readonly<Record<string, string>> = { ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓' };

/** Una combinación como la escribe la lista de F1: `'ctrl+shift+ArrowLeft'` → «Ctrl+Shift+←». */
function written(combo: string): string {
  return combo
    .split('+')
    .map((part) => ARROWS[part] ?? part.replace(/^Key/, '').replace(/^[a-z]/, (c) => c.toUpperCase()))
    .join('+');
}

/** Las teclas de un editor que no están en su grupo de la lista de atajos. */
export function missingFromCatalog(bindings: KeyBindings<string>, title: string): string[] {
  const listed = new Set(SHORTCUTS.find((g) => g.title === title)?.rows.flatMap((r) => r.keys.split(' · ')));
  return Object.keys(bindings).map(written).filter((keys) => !listed.has(keys));
}
