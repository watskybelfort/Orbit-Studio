/**
 * La capa del cursor de la Playlist (`playhead-layer.ts`): qué repinta cada
 * fotograma mientras suena, y que el cableado del `.tsx` lo cumpla (se lee el
 * fuente, sin jsdom).
 *
 * El fallo a vigilar no es «va lento» sino «la Playlist no se actualiza»: por
 * eso, además de la aritmética, se fija que cada disparador de repintado de
 * antes siga llegando al dibujo.
 */
import { describe, expect, it } from 'vitest';
import { frameWork, playheadSignature, playheadWidth, snapToDevice, type PlayheadFrame } from '../src/editors/canvas/playhead-layer';
import { readSource } from './read-source';

describe('frameWork: qué pinta cada fotograma', () => {
  it('sin grabar, solo la capa del cursor', () => {
    expect(frameWork('idle', false)).toBe('playhead');
  });

  it('grabando (o en cuenta atrás, o guardando) se repinta todo: la toma crece', () => {
    expect(frameWork('recording', false)).toBe('full');
    expect(frameWork('countin', false)).toBe('full');
    expect(frameWork('saving', false)).toBe('full');
  });

  it('ya en idle pero con la toma aún pintada: un dibujo completo más para borrarla', () => {
    expect(frameWork('idle', true)).toBe('full');
  });
});

describe('el playhead, a la rejilla de dispositivo', () => {
  it('snapToDevice y el grosor en píxeles enteros', () => {
    expect(snapToDevice(10.3, 1)).toBe(10);
    expect(snapToDevice(10.3, 2)).toBe(10.5);
    expect(playheadWidth(1)).toBe(2);
    expect(playheadWidth(2)).toBe(1.5);
    expect(playheadWidth(1.25) * 1.25).toBeCloseTo(2, 12);
  });

  const frame: PlayheadFrame = { canvas: 1, width: 3440, height: 900, theme: 0, visible: true, line: true, x: 100, scale: 1 };

  it('avanzar menos de una columna de dispositivo no repinta', () => {
    const a = playheadSignature(frame);
    expect(playheadSignature({ ...frame, x: 100.2 })).toBe(a);
    expect(playheadSignature({ ...frame, x: 101 })).not.toBe(a);
    // A dpr 2 la columna es de medio px CSS.
    expect(playheadSignature({ ...frame, scale: 2, x: 100.3 })).not.toBe(playheadSignature({ ...frame, scale: 2, x: 100 }));
  });

  it('cambiar de lienzo, de tamaño, de tema, de modo o parar repinta', () => {
    const a = playheadSignature(frame);
    for (const patch of [{ canvas: 2 }, { width: 3000 }, { height: 800 }, { theme: 1 }, { visible: false }, { line: false }]) {
      expect(playheadSignature({ ...frame, ...patch }), JSON.stringify(patch)).not.toBe(a);
    }
  });

  it('fuera de SONG la posición no importa (la capa está vacía)', () => {
    expect(playheadSignature({ ...frame, visible: false, x: 5 })).toBe(playheadSignature({ ...frame, visible: false, x: 900 }));
  });
});

/** Cuerpo entre llaves que arranca en el primer `{` tras `marker`. */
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

/** El array de dependencias que sigue al cuerpo (sin comentarios de línea). */
function depsAfter(src: string, end: number): string[] {
  const m = src.slice(end, end + 600).replace(/\/\/[^\n]*/g, '').match(/\[([^\]]*)\]/);
  return m ? m[1]!.split(',').map((s) => s.trim()).filter(Boolean) : [];
}

describe('Playlist.tsx: dos capas, y ningún repintado perdido', () => {
  const src = readSource('editors/playlist/Playlist.tsx');
  const css = readSource('editors/playlist/playlist.css');

  it('la capa del cursor existe, sin eventos de puntero', () => {
    expect(src).toContain('<canvas ref={overlayRef} className="pl-canvas-overlay"');
    const rule = css.slice(css.indexOf('.pl-canvas-overlay {'));
    expect(rule.slice(0, rule.indexOf('}'))).toContain('pointer-events: none');
  });

  it('el bucle de reproducción ya no pinta la rejilla en cada fotograma', () => {
    const { body } = bodyAfter(src, "if (!playing || playMode !== 'song') return;");
    // Decide con frameWork; la rejilla solo con toma en vivo o tamaño viejo.
    expect(body).toMatch(/if \(stale \|\| frameWork\(useRecorderStore\.getState\(\)\.phase, liveShown\.current\) === 'full'\) draw\(\);\s*else drawPlayhead\(\);/);
  });

  it('el dibujo completo apunta si pintó una toma en vivo', () => {
    const { body } = bodyAfter(src, 'const draw = useCallback(');
    expect(body).toContain('liveShown.current = live.length > 0;');
  });

  it('el caret parado se mueve con su capa: idlePos/playing/playMode son deps de drawPlayhead', () => {
    const { body, end } = bodyAfter(src, 'const drawPlayhead = useCallback(');
    const deps = depsAfter(src, end);
    for (const d of ['idlePos', 'playing', 'playMode', 'beatToX', 'themeVersion']) expect(deps, d).toContain(d);
    expect(body).toContain('useUiStore.getState()');
    expect(src).toMatch(/useEffect\(\(\) => \{\s*drawPlayhead\(\);\s*\}, \[drawPlayhead\]\);/);
  });

  it('el dibujo completo sigue con todas sus señales de antes (menos el caret, que es de la capa)', () => {
    const { body, end } = bodyAfter(src, 'const draw = useCallback(');
    const deps = depsAfter(src, end);
    for (const d of [
      'rows', 'clipsByTrack', 'project', 'zoom', 'scrollX', 'scrollY', 'loopRegion', 'barLen', 'beatToX',
      'peers', 'laneCount', 'barsIn', 'takeMark', 'selection', 'recPhase', 'analysisEntries',
    ]) {
      expect(deps, d).toContain(d);
    }
    // El tema entra por el lector de tokens (que depende de themeVersion).
    expect(deps).toContain('tokenReader');
    expect(depsAfter(src, bodyAfter(src, 'const tokenReader = useCallback(').end)).toContain('themeVersion');
    // Y al redimensionar, la capa del cursor crece con el lienzo.
    // La capa se llama por ref y NO es dep: un seek parado o un play/stop ya
    // no repintan la rejilla entera (03-H10, ver playhead-ref-deps.test.ts).
    expect(deps).not.toContain('drawPlayhead');
    expect(body).toContain('drawPlayheadRef.current();');
    // Los efectos que repintan siguen ahí.
    expect(src).toMatch(/useEffect\(\(\) => \{\s*draw\(\);\s*\}, \[draw\]\);/);
    expect(src).toMatch(/useEffect\(\(\) => onPeaksReady\(draw\), \[draw\]\);/);
    expect(src).toContain('watchCanvasEnvironment(wrapRef.current?.ownerDocument.defaultView ?? window, draw)');
  });

  it('nada de getComputedStyle ni fillRect por píxel dentro del dibujo', () => {
    const { body } = bodyAfter(src, 'const draw = useCallback(');
    expect(body).not.toContain('getComputedStyle');
    expect(body).not.toMatch(/fillRect\(x \+ px/);
    expect(body).toContain('paint.waves.get(key)');
    expect(body).toContain('paint.previews.get(project, pid');
  });

  it('SectionLane lee sus tokens por tema, no en cada dibujo', () => {
    const lane = readSource('editors/playlist/SectionLane.tsx');
    const { body } = bodyAfter(lane, 'const draw = useCallback(');
    expect(body).toContain('tokens.sync(themeVersion, canvas.ownerDocument);');
    expect(body).not.toMatch(/const css = getComputedStyle/);
    expect(body).toContain('fitCanvas(');
  });
});
