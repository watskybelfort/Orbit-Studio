/**
 * Una sola notación de notas en lo que se lee: español (Do, Re… «Re menor»,
 * «Do5»), desde `KEY_ROOT_NAMES` de core. La decisión, en `shell/glossary.ts`.
 */
import { describe, expect, it } from 'vitest';
import { KEY_ROOT_NAMES, keyRootName, midiNoteName, spanishKeyName } from '@orbit/core';
import { keyTagLabel } from '../src/browser/filters';
import { spanishKeyLabel } from '../src/state/auto-match';
import { readSource } from './read-source';

describe('notación de notas de la interfaz', () => {
  it('las funciones de core salen de la misma lista', () => {
    expect(KEY_ROOT_NAMES[2]).toBe('Re');
    expect(keyRootName(-1)).toBe('Si');
    expect(spanishKeyName(2, 'minor')).toBe('Re menor');
    expect(spanishKeyLabel({ root: 10, mode: 'major' })).toBe('Sib mayor');
    expect(midiNoteName(60)).toBe('Do5');
    expect(midiNoteName(69)).toBe('La5');
  });

  it('el Navegador lee los tags con letra en español, sin tocar el valor del filtro', () => {
    expect(keyTagLabel('F#')).toBe('Fa#');
    expect(keyTagLabel('Am')).toBe('La menor');
    expect(keyTagLabel('Bb major')).toBe('Sib mayor');
    expect(keyTagLabel('Re menor')).toBe('Re menor');
    expect(keyTagLabel('raro')).toBe('raro');
  });

  it('ningún editor de lectura vuelve a escribir la lista con letra', () => {
    const files = [
      'editors/pianoroll/PianoRoll.tsx',
      'editors/pianoroll/RiffDialog.tsx',
      'editors/audio/vocal-notes-model.ts',
      'editors/channel/KeymapEditor.tsx',
      'editors/channel/SoundTab.tsx',
      'editors/prisma/PrismaPanel.tsx',
      'state/auto-match.ts',
      'state/audio-analysis-summary.ts',
      'composer/ComposerPanel.tsx',
      'composer/composer-form.ts',
      'composer/compose-placement.ts',
    ];
    for (const file of files) {
      const src = readSource(file);
      expect(src, file).not.toMatch(/\['C', 'C#'/);
      expect(src, file).not.toMatch(/\bmidiToNote\(/);
      expect(src, file).not.toMatch(/\bkeyName\(/);
      // Las letras del compositor son para el modelo, no para la pantalla.
      expect(src, file).not.toMatch(/\bNOTE_(LABELS|NAMES)\b/);
    }
    expect(readSource('editors/pianoroll/PianoRoll.tsx')).toMatch(/KEY_ROOT_NAMES\.map\(\(n, i\) => \(/);
  });
});
