/**
 * Ondas de la Playlist (`wave-paint.ts`): la envolvente por píxel de
 * dispositivo, el polígono que se rellena de una vez, los trozos visibles y la
 * caché LRU con presupuesto.
 */
import { describe, expect, it } from 'vitest';
import { LivePeaks, LIVE_PEAK_FRAMES } from '../src/state/live-take';
import {
  fillEnvelope,
  liveColumnRange,
  LruBudget,
  sampleColumnRange,
  tileColumns,
  tileWidth,
  traceEnvelope,
  visibleTiles,
  WAVE_TILE_CSS,
  waveTileKey,
  type PathSink,
  type SampleWaveGeometry,
} from '../src/editors/playlist/wave-paint';

/** Picos de 100 columnas en 10 s: silencio con un golpe en la columna 37. */
function spikePeaks(): { min: Float32Array; max: Float32Array; duration: number } {
  const min = new Float32Array(100);
  const max = new Float32Array(100);
  max[37] = 0.9;
  min[37] = -0.8;
  return { min, max, duration: 10 };
}

function envelopeOf(g: SampleWaveGeometry, peaks: { min: Float32Array; max: Float32Array }, startCss: number, cols: number, dpr: number) {
  const top = new Float32Array(cols);
  const bot = new Float32Array(cols);
  fillEnvelope(cols, sampleColumnRange(g, startCss, dpr), peaks, top, bot);
  return { top, bot };
}

describe('fillEnvelope + sampleColumnRange', () => {
  const peaks = spikePeaks();
  const g: SampleWaveGeometry = { offset: 0, spanSec: 10, clipW: 10, duration: 10, peakCols: 100 };

  it('un golpe entre dos muestras ya no se pierde (antes: una columna de picos por píxel)', () => {
    // Lo de antes: el píxel px leía solo la columna floor(px / ancho × 100).
    const old: number[] = [];
    for (let px = 0; px < 10; px++) old.push(peaks.max[Math.floor((px / 10) * 100)]!);
    expect(Math.max(...old)).toBe(0); // el golpe no salía

    const { top, bot } = envelopeOf(g, peaks, 0, 10, 1);
    expect(top[3]).toBeCloseTo(0.9);
    expect(bot[3]).toBeCloseTo(-0.8);
    expect(top[2]).toBe(0);
    expect(top[4]).toBe(0);
  });

  it('a dpr 2 hay el doble de columnas y el golpe cae en la suya', () => {
    const { top } = envelopeOf(g, peaks, 0, 20, 2);
    // columna de dispositivo 7 = px CSS [3,5, 4) = columnas de picos 35..39.
    expect(top[7]).toBeCloseTo(0.9);
    expect(top[6]).toBe(0);
  });

  it('antes del principio y después del final del sample hay hueco (NaN)', () => {
    // Clip de 20 px a tiempo real: el sample (10 s) solo llena la mitad.
    const half: SampleWaveGeometry = { offset: 0, spanSec: 20, clipW: 20, duration: 10, peakCols: 100 };
    const { top } = envelopeOf(half, peaks, 0, 20, 1);
    expect(Number.isNaN(top[9]!)).toBe(false);
    expect(Number.isNaN(top[10]!)).toBe(true);
    // Offset negativo (el clip empieza antes que el audio).
    const early: SampleWaveGeometry = { offset: -2, spanSec: 10, clipW: 10, duration: 10, peakCols: 100 };
    const e = envelopeOf(early, peaks, 0, 10, 1);
    expect(Number.isNaN(e.top[0]!)).toBe(true);
    expect(Number.isNaN(e.top[1]!)).toBe(true);
    expect(Number.isNaN(e.top[2]!)).toBe(false);
  });

  it('fuera del ancho del clip no hay onda, y los picos pasados de ±1 se recortan', () => {
    const loud = { min: new Float32Array(100).fill(-3), max: new Float32Array(100).fill(2), duration: 10 };
    const { top, bot } = envelopeOf(g, loud, 0, 12, 1);
    expect(top[0]).toBe(1);
    expect(bot[0]).toBe(-1);
    expect(Number.isNaN(top[10]!)).toBe(true);
  });

  it('un trozo que empieza a mitad de clip lee su parte del sample', () => {
    const wide: SampleWaveGeometry = { offset: 0, spanSec: 10, clipW: 100, duration: 10, peakCols: 100 };
    const { top } = envelopeOf(wide, peaks, 30, 10, 1);
    expect(top[7]).toBeCloseTo(0.9); // px 37 del clip
    expect(top[6]).toBe(0);
  });
});

describe('liveColumnRange: la toma en vivo', () => {
  it('misma correspondencia que antes, y la columna a medio llenar no se lee', () => {
    const live = new LivePeaks();
    const n = LIVE_PEAK_FRAMES * 4 + 10; // 4 columnas completas y una a medias
    const left = new Float32Array(n);
    left[LIVE_PEAK_FRAMES * 2 + 3] = 1;
    live.push(left, left);
    expect(live.columns).toBe(4);
    // 1 beat = 1 columna; zoom 1 px/beat → 1 columna por px.
    const top = new Float32Array(6);
    const bot = new Float32Array(6);
    fillEnvelope(6, liveColumnRange(live, 0, 1, LIVE_PEAK_FRAMES, 0, 1), live, top, bot);
    expect(top[2]).toBe(1);
    expect(top[1]).toBe(0);
    expect(Number.isNaN(top[4]!)).toBe(true);
    expect(Number.isNaN(top[5]!)).toBe(true);
  });
});

/** Un `PathSink` que apunta lo que le trazan. */
function recorder() {
  const ops: string[] = [];
  const pts: { x: number; y: number }[] = [];
  const sink: PathSink = {
    moveTo: (x, y) => {
      ops.push('M');
      pts.push({ x, y });
    },
    lineTo: (x, y) => {
      ops.push('L');
      pts.push({ x, y });
    },
    closePath: () => ops.push('Z'),
  };
  return { sink, ops, pts };
}

describe('traceEnvelope: un polígono por tramo, nada de fillRect por píxel', () => {
  it('tres columnas seguidas → un tramo cerrado, dentro del ancho', () => {
    const r = recorder();
    const top = Float32Array.from([0.5, 1, 0.5]);
    const bot = Float32Array.from([-0.5, -1, -0.5]);
    const runs = traceEnvelope(r.sink, top, bot, 3, { dpr: 1, mid: 10, amp: 10, width: 3, minThick: 1 });
    expect(runs).toBe(1);
    expect(r.ops.filter((o) => o === 'M')).toHaveLength(1);
    expect(r.ops.at(-1)).toBe('Z');
    expect(Math.min(...r.pts.map((p) => p.y))).toBe(0); // pico arriba: mid - 1 × amp
    expect(Math.max(...r.pts.map((p) => p.y))).toBe(20);
    expect(Math.max(...r.pts.map((p) => p.x))).toBe(3);
    expect(Math.min(...r.pts.map((p) => p.x))).toBe(0);
  });

  it('los huecos parten la figura en tramos', () => {
    const r = recorder();
    const top = Float32Array.from([0.5, Number.NaN, 0.5, 0.5]);
    const bot = Float32Array.from([-0.5, Number.NaN, -0.5, -0.5]);
    expect(traceEnvelope(r.sink, top, bot, 4, { dpr: 1, mid: 10, amp: 10, width: 4, minThick: 1 })).toBe(2);
  });

  it('el silencio se ve como una línea de 1 px CSS (la central de siempre)', () => {
    const r = recorder();
    traceEnvelope(r.sink, new Float32Array(4), new Float32Array(4), 4, { dpr: 2, mid: 10, amp: 10, width: 2, minThick: 1 });
    const ys = r.pts.map((p) => p.y);
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(1);
    // A dpr 2, 4 columnas de dispositivo caben en 2 px CSS: no se pasa del trozo.
    expect(Math.max(...r.pts.map((p) => p.x))).toBe(2);
  });
});

describe('trozos visibles', () => {
  it('un clip entero en pantalla es un solo trozo', () => {
    expect(visibleTiles(100, 300, 1000)).toEqual({ first: 0, last: 0 });
  });

  it('un clip fuera de la vista no tiene trozos', () => {
    expect(visibleTiles(-500, 300, 1000)).toBeNull();
    expect(visibleTiles(1200, 300, 1000)).toBeNull();
  });

  it('un clip larguísimo con zoom: solo los trozos que se ven', () => {
    const clipW = WAVE_TILE_CSS * 50;
    const seen = visibleTiles(-WAVE_TILE_CSS * 10.5, clipW, 3440)!;
    expect(seen.first).toBe(10);
    expect(seen.last).toBe(Math.ceil((WAVE_TILE_CSS * 10.5 + 3440) / WAVE_TILE_CSS) - 1);
  });

  it('el último trozo mide lo que sobra, y las columnas son enteras', () => {
    expect(tileWidth(WAVE_TILE_CSS + 10, 1)).toBe(10);
    expect(tileWidth(WAVE_TILE_CSS + 10, 0)).toBe(WAVE_TILE_CSS);
    expect(tileColumns(10, 1.25)).toBe(13);
    expect(tileColumns(8, 1.25)).toBe(10);
    expect(tileColumns(0, 2)).toBe(0);
  });
});

describe('waveTileKey: lo que cambia la figura cambia la clave', () => {
  const base = { peaks: 1, offset: 0, spanSec: 4, clipW: 200, height: 30, dpr: 1, tile: 0 };
  it('cada parte cuenta', () => {
    const k = waveTileKey(base);
    for (const [field, value] of Object.entries({ peaks: 2, offset: 0.5, spanSec: 5, clipW: 201, height: 31, dpr: 2, tile: 1 })) {
      expect(waveTileKey({ ...base, [field]: value }), field).not.toBe(k);
    }
    expect(waveTileKey({ ...base })).toBe(k);
  });
});

describe('LruBudget', () => {
  it('desaloja lo menos usado hasta caber en el presupuesto', () => {
    const c = new LruBudget<string>(10);
    c.set('a', 'A', 4);
    c.set('b', 'B', 4);
    expect(c.get('a')).toBe('A'); // a pasa a ser el más reciente
    c.set('c', 'C', 4); // 12 > 10 → sale b
    expect(c.get('b')).toBeUndefined();
    expect(c.get('a')).toBe('A');
    expect(c.get('c')).toBe('C');
    expect(c.used).toBe(8);
  });

  it('lo que solo ya no cabe no se guarda (ni vacía la caché)', () => {
    const c = new LruBudget<string>(10);
    c.set('a', 'A', 4);
    c.set('big', 'X', 11);
    expect(c.get('big')).toBeUndefined();
    expect(c.get('a')).toBe('A');
  });

  it('reescribir una clave descuenta su coste viejo', () => {
    const c = new LruBudget<string>(10);
    c.set('a', 'A', 6);
    c.set('a', 'A2', 3);
    expect(c.used).toBe(3);
    expect(c.size).toBe(1);
    c.clear();
    expect(c.used).toBe(0);
    expect(c.size).toBe(0);
  });
});
