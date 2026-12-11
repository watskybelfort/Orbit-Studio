/**
 * Panel del Autotune: geometría de la gráfica de tono (`pitch-graph.ts`) —
 * notas → y, tiempo → x, trazas cortadas donde no hay voz y el auto-centrado.
 */

import { describe, expect, it } from 'vitest';
import {
  CENTER_DEADBAND,
  GAP_MS,
  defaultCenterForRange,
  midiToY,
  nextCenter,
  noteRows,
  rowLabelFits,
  ROW_LABEL_HALF,
  singingCenter,
  timeToX,
  tracePath,
  visiblePoints,
  type GraphView,
} from '../src/editors/autotune/pitch-graph';
import type { TunePoint } from '../src/editors/autotune/tune-history';

const view: GraphView = { center: 60, span: 12, width: 500, height: 240, now: 10_000, windowMs: 5000 };

const pt = (t: number, input: number, voiced = true, target = Math.round(input), output = target): TunePoint => ({
  t,
  input,
  target,
  output,
  voiced,
});

describe('midiToY / timeToX', () => {
  it('el centro cae a media altura y una nota arriba sube height/span', () => {
    expect(midiToY(60, view)).toBe(120);
    expect(midiToY(61, view)).toBeCloseTo(100);
    expect(midiToY(54, view)).toBeCloseTo(240);
    expect(midiToY(66, view)).toBeCloseTo(0);
  });

  it('ahora es el borde derecho y hace una ventana, el izquierdo', () => {
    expect(timeToX(10_000, view)).toBe(500);
    expect(timeToX(5_000, view)).toBe(0);
    expect(timeToX(7_500, view)).toBe(250);
  });
});

describe('tracePath', () => {
  it('une los puntos con voz en un solo tramo', () => {
    const pts = [pt(9000, 60), pt(9010, 60.5), pt(9020, 61)];
    const d = tracePath(pts, 'input', view);
    expect(d.match(/M/g)).toHaveLength(1);
    expect(d.match(/L/g)).toHaveLength(2);
  });

  it('corta en los puntos sin voz y en los midi NaN', () => {
    const pts = [pt(9000, 60), pt(9010, 60), pt(9020, NaN, false), pt(9030, 62), pt(9040, 62), pt(9050, NaN, true), pt(9060, 64), pt(9070, 64)];
    const d = tracePath(pts, 'input', view);
    expect(d.match(/M/g)).toHaveLength(3);
  });

  it('un punto sonoro con midi NaN no cuenta como voz', () => {
    expect(tracePath([pt(9000, NaN, true)], 'input', view)).toBe('');
  });

  it('corta en un hueco de tiempo mayor que GAP_MS', () => {
    const pts = [pt(9000, 60), pt(9010, 60), pt(9010 + GAP_MS + 5, 60), pt(9020 + GAP_MS + 5, 60)];
    expect(tracePath(pts, 'input', view).match(/M/g)).toHaveLength(2);
  });

  it('un punto suelto deja un trazo mínimo visible', () => {
    const d = tracePath([pt(9000, 60)], 'output', view);
    expect(d).toMatch(/^M[\d.]+ [\d.]+ L[\d.]+ [\d.]+$/);
  });

  it('cada traza lee su campo', () => {
    const p = { t: 10_000, input: 60.4, target: 61, output: 60.9, voiced: true };
    const y = (d: string) => Number(d.split(' ')[1]);
    expect(y(tracePath([p], 'input', view))).toBeCloseTo(midiToY(60.4, view), 0);
    expect(y(tracePath([p], 'target', view))).toBeCloseTo(midiToY(61, view), 0);
    expect(y(tracePath([p], 'output', view))).toBeCloseTo(midiToY(60.9, view), 0);
  });
});

describe('visiblePoints', () => {
  it('deja fuera lo anterior a la ventana (con margen)', () => {
    const pts = [pt(1000, 60), pt(4000, 60), pt(9000, 60)];
    expect(visiblePoints(pts, view).map((p) => p.t)).toEqual([9000]);
  });
});

describe('auto-centrado', () => {
  it('el centro por defecto sigue al tipo de voz', () => {
    expect(defaultCenterForRange(0)).toBeGreaterThan(defaultCenterForRange(1));
    expect(defaultCenterForRange(1)).toBeGreaterThan(defaultCenterForRange(2));
    expect(defaultCenterForRange(99)).toBe(defaultCenterForRange(3));
  });

  it('la mediana de lo cantado ignora una nota suelta y los puntos sin voz', () => {
    const now = 10_000;
    const pts = [pt(9000, 64), pt(9100, 64.2), pt(9200, 76), pt(9300, 63.8), pt(9400, NaN, false), pt(9500, 64)];
    expect(singingCenter(pts, now)).toBeCloseTo(64, 0);
    expect(singingCenter([pt(1000, 70)], now)).toBeNull();
  });

  it('dentro de la zona muerta no se mueve; fuera se desliza suave sin pasarse', () => {
    expect(nextCenter(60, 60 + CENTER_DEADBAND - 0.1, 0.1)).toBe(60);
    const c1 = nextCenter(60, 72, 0.05);
    expect(c1).toBeGreaterThan(60);
    expect(c1).toBeLessThan(61);
    let c = 60;
    for (let i = 0; i < 200; i++) c = nextCenter(c, 72, 0.05);
    expect(c).toBeCloseTo(72 - CENTER_DEADBAND, 1);
    expect(nextCenter(60, null, 1)).toBe(60);
  });
});

describe('noteRows', () => {
  it('marca activas las de la escala relativa a la tónica y la tónica aparte', () => {
    // La menor natural: relativas 0,2,3,5,7,8,10 con tónica 9 (La).
    const active = Array.from({ length: 12 }, (_, k) => [0, 2, 3, 5, 7, 8, 10].includes(k));
    const rows = noteRows(view, 9, active);
    const a4 = rows.find((r) => r.midi === 69)!;
    const as4 = rows.find((r) => r.midi === 70)!;
    const b4 = rows.find((r) => r.midi === 71);
    expect(rows.find((r) => r.midi === 57)?.isRoot).toBe(true);
    expect(rows.find((r) => r.midi === 60)?.active).toBe(true); // Do, la 3ª menor
    expect(rows.find((r) => r.midi === 61)?.active).toBe(false); // Do#
    expect(a4 === undefined || a4.active).toBe(true);
    expect(as4 === undefined || !as4.active).toBe(true);
    expect(b4 === undefined || b4.active).toBe(true);
  });

  it('cada fila mide height/span y cubre la vista entera', () => {
    const rows = noteRows(view, 0, Array(12).fill(true));
    for (const r of rows) expect(r.bottom - r.top).toBeCloseTo(240 / 12);
    expect(Math.min(...rows.map((r) => r.top))).toBeLessThanOrEqual(0);
    expect(Math.max(...rows.map((r) => r.bottom))).toBeGreaterThanOrEqual(240);
  });
});

describe('etiquetas de nota en los bordes', () => {
  it('solo se nombran las filas cuya etiqueta cabe entera (ni «Mi5» cortado arriba ni «Re4» abajo)', () => {
    // Centro a media nota: las filas de los bordes quedan partidas.
    const v: GraphView = { ...view, center: 60.4 };
    const rows = noteRows(v, 0, Array.from({ length: 12 }, () => true));
    const named = rows.filter((r) => rowLabelFits(r, v.height));
    expect(named.length).toBeGreaterThan(0);
    expect(named.length).toBeLessThan(rows.length);
    for (const r of named) {
      expect(r.y - ROW_LABEL_HALF).toBeGreaterThanOrEqual(0);
      expect(r.y + ROW_LABEL_HALF).toBeLessThanOrEqual(v.height);
    }
    // Las que se quedan sin nombre son justo las de los bordes.
    for (const r of rows.filter((x) => !named.includes(x))) {
      expect(r.y < ROW_LABEL_HALF || r.y > v.height - ROW_LABEL_HALF).toBe(true);
    }
  });
});
