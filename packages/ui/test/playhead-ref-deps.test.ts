/**
 * 03-H10: mover el caret parado (o dar play/stop) repintaba la rejilla
 * entera de Playlist y Piano Roll, contra lo que dice su propio comentario
 * («el caret parado se mueve sin repintar la rejilla: solo su capa»).
 *
 * La causa: `draw` listaba `drawPlayhead` en sus deps, y `drawPlayhead`
 * cambia con `idlePos`/`playing`/`playMode`. El arreglo: `draw` llama a la capa
 * por un ref puesto al día en cada render. Es cableado de React, así que se
 * comprueba sobre el texto del componente (convención de CLAUDE.md).
 */

import { describe, expect, it } from 'vitest';
import { readSource } from './read-source';

function drawDeps(src: string): { body: string; deps: string[] } {
  const start = src.indexOf('const draw = useCallback(() => {');
  expect(start).toBeGreaterThan(-1);
  const close = src.indexOf('\n  }, [', start);
  const body = src.slice(start, close);
  const deps = src.slice(close + '\n  }, ['.length, src.indexOf(']', close)).split(',').map((s) => s.trim());
  return { body, deps };
}

describe.each(['editors/playlist/Playlist.tsx', 'editors/pianoroll/PianoRoll.tsx'])('%s', (file) => {
  const src = readSource(file);

  it('draw no depende de drawPlayhead', () => {
    expect(drawDeps(src).deps).not.toContain('drawPlayhead');
  });

  it('draw le da la vuelta a la capa por el ref', () => {
    expect(drawDeps(src).body).toContain('drawPlayheadRef.current()');
    expect(src).toContain('drawPlayheadRef.current = drawPlayhead;');
  });

  it('la capa sigue teniendo su propio efecto para seek/play/stop', () => {
    expect(src).toMatch(/useEffect\(\(\) => \{\n\s+drawPlayhead\(\);\n\s+\}, \[drawPlayhead\]\);/);
  });
});
