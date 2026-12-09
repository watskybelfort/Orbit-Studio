/**
 * `window.confirm` sale con los botones en el idioma del sistema, fuera del
 * tema y del acrílico, y solo sabe Aceptar/Cancelar. Candado del barrido, como
 * `no-window-prompt.test.ts`: recorre `packages/ui/src` y falla si vuelve una
 * llamada; y sujeta que las superficies que lo usaban pasen por el diálogo
 * propio (`shell/confirm-dialog.ts`) en vez de quedarse sin pregunta.
 */

import { readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { readSource, readText } from './read-source';

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC = resolve(HERE, '../src');

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...sourceFiles(full));
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}

describe('nada llama a window.confirm', () => {
  it('ningún archivo de packages/ui/src invoca window.confirm', () => {
    const offenders = sourceFiles(SRC)
      .filter((file) => /window\.confirm\s*\(/.test(readText(file)))
      .map((file) => file.slice(SRC.length + 1).replaceAll('\\', '/'));
    expect(offenders).toEqual([]);
  });

  it('las tres superficies que lo usaban pasan por el diálogo propio', () => {
    expect(readSource('state/autosave.ts')).toContain('runDiscardFlow(what, { isDirty, ask: askConfirm, save: () => saveProject() })');
    expect(readSource('editors/playlist/SectionLane.tsx')).toContain('askYesNo(');
    expect(readSource('settings/AiSection.tsx')).toMatch(
      /const ok = await askYesNo\(\{[\s\S]*?body: removeModelQuestion\(label\),[\s\S]*?\}\);\s*if \(!ok\) return;\s*void removeAiModel\(id\);/,
    );
  });
});
