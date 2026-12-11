/**
 * Reglas del teleprompter que viven en el JSX o en el CSS y no en el módulo
 * puro: se comprueban sobre el TEXTO del archivo (patrón de
 * `drop-handlers-sync.test.ts`), sin montar el componente.
 */

import { describe, expect, it } from 'vitest';
import { readSource } from './read-source';

const TSX = readSource('editors/prompter/Prompter.tsx');
const CSS = readSource('editors/prompter/prompter.css');

/** Cuerpo de la función que arranca en `marker`, contando llaves. */
function bodyAfter(source: string, marker: string): string {
  const at = source.indexOf(marker);
  if (at < 0) throw new Error(`no se encontró "${marker}"`);
  const open = source.indexOf('{', at);
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}' && --depth === 0) return source.slice(open, i + 1);
  }
  throw new Error(`"${marker}" no cierra`);
}

describe('Prompter.tsx', () => {
  it('soltar: mira el tipo antes de aceptar y valida la pista con acceptTrackDrop', () => {
    const drop = bodyAfter(TSX, 'const onDrop =');
    const check = drop.indexOf('isTrackDrag(');
    const prevent = drop.indexOf('preventDefault(');
    expect(check).toBeGreaterThanOrEqual(0);
    expect(prevent).toBeGreaterThan(check);
    expect(drop).toContain('acceptTrackDrop(store.project, e.dataTransfer.getData(TRACK_DRAG_MIME))');
    // dragover tampoco acepta cualquier cosa: sin preventDefault no hay drop.
    const over = bodyAfter(TSX, 'const onDragOver =');
    expect(over.indexOf('isTrackDrag(')).toBeLessThan(over.indexOf('preventDefault('));
  });

  it('guardar una línea despacha FUERA de un updater de setState (StrictMode lo correría dos veces)', () => {
    const save = bodyAfter(TSX, 'const saveEdit = useCallback(');
    expect(save).toContain("commitTranscript(cur.target.sampleId, next, tr('Editar letra', 'Edit lyrics'))");
    expect(save).not.toMatch(/setEditing\(\s*\(/);
  });

  it('toda mutación pasa por store.dispatch: nada escribe en store.project', () => {
    expect(TSX).not.toMatch(/store\.project(\.\w+|\[[^\]]+\])*\s*=[^=]/);
    expect(TSX).not.toMatch(/\.transcripts\[[^\]]+\]\s*=[^=]/);
  });

  it('las teclas del editor no suben a los atajos globales (Espacio = play)', () => {
    const matches = TSX.match(/onKeyDown[\s\S]{0,200}?stopPropagation\(\)/g) ?? [];
    expect(matches.length).toBeGreaterThanOrEqual(2);
  });
});

describe('prompter.css', () => {
  it('la letra va en la fuente de texto del tema, nunca en monoespaciada', () => {
    expect(CSS).toMatch(/\.prompter\s*\{[^}]*font-family:\s*var\(--font-ui\)/);
    expect(CSS).not.toMatch(/monospace|--font-mono|Space Mono/i);
  });

  it('no declara variables con el prefijo de la paleta de canvas del piano roll', () => {
    expect(CSS).not.toMatch(/--pr-/);
  });
});
