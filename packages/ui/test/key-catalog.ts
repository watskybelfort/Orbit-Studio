import type { KeyBindings } from '../src/hooks/editor-keys';
import { SHORTCUTS } from '../src/shell/shortcuts-catalog';

const ARROWS: Readonly<Record<string, string>> = { ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', ContextMenu: 'Menú' };

/** Una combinación como la escribe la lista de F1: `'ctrl+shift+ArrowLeft'` → «Ctrl+Shift+←». */
function written(combo: string): string {
  return combo
    .split('+')
    .map((part) => ARROWS[part] ?? part.replace(/^Key/, '').replace(/^[a-z]/, (c) => c.toUpperCase()))
    .join('+');
}

/** Las teclas de un editor que la lista de atajos no pone en su grupo ni dice que valgan en él. */
export function missingFromCatalog(bindings: KeyBindings<string>, title: string): string[] {
  const rows = SHORTCUTS.flatMap((g) => g.rows.filter((r) => g.title === title || r.where?.includes(title)));
  const listed = new Set(rows.flatMap((r) => r.keys.split(' · ')));
  return Object.keys(bindings).map(written).filter((keys) => !listed.has(keys));
}
