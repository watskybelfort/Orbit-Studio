/**
 * El cursor del Piano Roll en su propia capa: la aritmética (pura) y que el
 * `.tsx` la cablee sin perder ningún repintado (se lee el fuente, sin jsdom).
 */
import { describe, expect, it } from 'vitest';
import { pianoRollFrameWork, pianoRollPlayheadBeat, pianoRollPlayheadVisible } from '../src/editors/pianoroll/playhead';
import { readSource } from './read-source';

describe('el cursor del Piano Roll', () => {
  it('solo se ve sonando en modo PAT', () => {
    expect(pianoRollPlayheadVisible(true, 'pattern')).toBe(true);
    expect(pianoRollPlayheadVisible(true, 'song')).toBe(false);
    expect(pianoRollPlayheadVisible(false, 'pattern')).toBe(false);
  });

  it('da la vuelta con el patrón (largo mínimo 1 beat, como antes)', () => {
    expect(pianoRollPlayheadBeat(9, 4)).toBe(1);
    expect(pianoRollPlayheadBeat(2.5, 4)).toBe(2.5);
    expect(pianoRollPlayheadBeat(1.25, 0.5)).toBe(0.25);
  });

  it('el bucle solo repinta la rejilla si el búfer quedó viejo', () => {
    expect(pianoRollFrameWork(false)).toBe('playhead');
    expect(pianoRollFrameWork(true)).toBe('full');
  });
});

/** Cuerpo entre llaves que arranca en el primer `{` tras `marker`, y dónde acaba. */
function bodyAfter(src: string, marker: string): { body: string; end: number } {
  const at = src.indexOf(marker);
  expect(at, `no se encontró ${marker}`).toBeGreaterThanOrEqual(0);
  const open = src.indexOf('{', at);
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}' && --depth === 0) return { body: src.slice(open, i + 1), end: i + 1 };
  }
  throw new Error(`${marker} no cierra`);
}

function depsAfter(src: string, end: number): string[] {
  const m = src.slice(end, end + 600).replace(/\/\/[^\n]*/g, '').match(/\[([^\]]*)\]/);
  return m ? m[1]!.split(',').map((s) => s.trim()).filter(Boolean) : [];
}

describe('PianoRoll.tsx: dos capas, y ningún repintado perdido', () => {
  const src = readSource('editors/pianoroll/PianoRoll.tsx');
  const css = readSource('editors/pianoroll/pianoroll.css');

  it('la capa del cursor existe, sin eventos de puntero', () => {
    expect(src).toContain('<canvas ref={overlayRef} className="pr-canvas-overlay"');
    const rule = css.slice(css.indexOf('.pr-canvas-overlay {'));
    expect(rule.slice(0, rule.indexOf('}'))).toContain('pointer-events: none');
  });

  it('el bucle mueve solo la capa (y en SONG ni arranca)', () => {
    const { body } = bodyAfter(src, 'if (!pianoRollPlayheadVisible(playing, playMode)) return;');
    expect(body).toMatch(/if \(pianoRollFrameWork\(stale\) === 'full'\) draw\(\);\s*else drawPlayhead\(\);/);
  });

  it('parar, cambiar de modo o de patrón repinta la capa', () => {
    const { body, end } = bodyAfter(src, 'const drawPlayhead = useCallback(');
    const deps = depsAfter(src, end);
    for (const d of ['playing', 'playMode', 'pattern', 'beatToX', 'themeVersion']) expect(deps, d).toContain(d);
    expect(body).toContain('useUiStore.getState()');
    expect(src).toMatch(/useEffect\(\(\) => \{\s*drawPlayhead\(\);\s*\}, \[drawPlayhead\]\);/);
  });

  it('el dibujo completo conserva sus señales y ya no pinta el playhead ni lee estilos', () => {
    const { body, end } = bodyAfter(src, 'const draw = useCallback(');
    const deps = depsAfter(src, end);
    for (const d of [
      'notes', 'pattern', 'channel', 'channelId', 'selection', 'laneMode', 'peers', 'scrollX', 'zoomX',
      'scaleRoot', 'scale', 'showGhosts', 'project.timeSig', 'beatToX', 'keyToY', 'tokenReader',
    ]) {
      expect(deps, d).toContain(d);
    }
    expect(body).not.toContain('getComputedStyle');
    expect(body).not.toContain('positionBeats');
    // La capa se llama por ref y NO es dep: un seek parado o un play/stop ya
    // no repintan la rejilla entera (03-H10, ver playhead-ref-deps.test.ts).
    expect(deps).not.toContain('drawPlayhead');
    expect(body).toContain('drawPlayheadRef.current();');
    expect(src).toMatch(/useEffect\(\(\) => \{\s*draw\(\);\s*\}, \[draw\]\);/);
    expect(src).toContain('watchCanvasEnvironment(wrapRef.current?.ownerDocument.defaultView ?? window, draw)');
  });

  it('el minimapa lee sus colores por tema y ajusta el búfer sin fijar su ancho CSS', () => {
    const { body } = bodyAfter(src, 'const drawMini = useCallback(');
    expect(body).not.toContain('getComputedStyle');
    expect(body).toContain('backingSize(');
    expect(body).not.toContain('fitCanvas(');
  });
});
