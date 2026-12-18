/**
 * C-19 (crítico externo): 10 tamaños de letra distintos en pantalla. Los
 * `.css` de los editores de tiempo y de los widgets usan la escala `--text-*`
 * de `theme/tokens.css`. Solo queda en píxeles el «+» de 20 px del pad de
 * escena de Live, que es un glifo (dibujo), no texto de lectura.
 */

import { describe, expect, it } from 'vitest';
import { readSource } from './read-source';

const FILES = [
  'editors/pianoroll/pianoroll.css',
  'editors/playlist/playlist.css',
  'editors/automation/automation.css',
  'editors/audio/audio-editor.css',
  'editors/audio/vocal-notes.css',
  'editors/history/history.css',
  'editors/lfo/lfo.css',
  'editors/live/live.css',
  'editors/project-info/project-info.css',
  'widgets/widgets.css',
];

describe('escala de letra en los editores de tiempo y widgets', () => {
  for (const file of FILES) {
    it(file, () => {
      const loose = [...readSource(file).matchAll(/font-size:\s*([^;]+);/g)]
        .map((m) => m[1]!.trim())
        .filter((v) => !v.startsWith('var(--text-') && v !== 'inherit');
      const allowed = file === 'editors/live/live.css' ? ['20px'] : [];
      expect(loose).toEqual(allowed);
    });
  }
});
