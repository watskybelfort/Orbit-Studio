import { describe, expect, it } from 'vitest';
import {
  clipWarning,
  countClipped,
  headroomGainDb,
  HEADROOM_PEAK_DB,
  resolveExportGain,
} from '../src/export/headroom';
import { exportPreset } from '../src/export/export-presets';

describe('margen para mezclar (C-03)', () => {
  it('baja hasta −6 dBFS un pico que pasa de ahí, también por encima de 0', () => {
    expect(headroomGainDb(0)).toBeCloseTo(-6, 9);
    expect(headroomGainDb(2.5)).toBeCloseTo(-8.5, 9);
    expect(headroomGainDb(-3)).toBeCloseTo(-3, 9);
  });

  it('nunca sube: una mezcla con margen o el silencio se quedan igual', () => {
    expect(headroomGainDb(-6)).toBeNull();
    expect(headroomGainDb(-12)).toBeNull();
    expect(headroomGainDb(-Infinity)).toBeNull();
    expect(headroomGainDb(Number.NaN)).toBeNull();
  });

  it('normalizar manda sobre el margen, y sin ninguno no hay ganancia', () => {
    let measured = 0;
    const norm = (): number => {
      measured++;
      return 3;
    };
    expect(resolveExportGain({ normalize: true, headroom: true }, 1, norm)).toEqual({ normalizeDb: 3, headroomDb: null });
    expect(resolveExportGain({ normalize: false, headroom: true }, 1, norm)).toEqual({ normalizeDb: null, headroomDb: -7 });
    expect(resolveExportGain({ normalize: false, headroom: false }, 1, norm)).toEqual({ normalizeDb: null, headroomDb: null });
    // La medida de normalización (cara) solo se pide cuando se normaliza.
    expect(measured).toBe(1);
  });

  it('cuenta las muestras que pasan de fondo de escala en los dos canales', () => {
    const l = new Float32Array([0, 1, 1.2, -1.5, 0.5]);
    const r = new Float32Array([-1, 1.01, 0, 0, 0]);
    expect(countClipped(l, r)).toBe(3);
    expect(countClipped(new Float32Array(4), new Float32Array(4))).toBe(0);
  });

  it('el aviso dice cuántas y, sin margen, cómo evitarlo', () => {
    expect(clipWarning(0, false)).toBeNull();
    const off = clipWarning(1908, false)!;
    expect(off).toMatch(/0 dBFS/);
    expect(off).toMatch(/Margen para mezclar|Mixing headroom/);
  });

  it('«Para seguir en FL» sale con margen y sin normalizar', () => {
    const fl = exportPreset('fl');
    expect(fl.fields.headroom).toBe(true);
    expect(fl.fields.normalize).toBe(false);
    expect(fl.description).toMatch(/−6 dBFS/);
    // C-04: el .mid lleva el glide del 808 como pitch bend, y se dice el rango.
    expect(fl.description).toMatch(/glide del 808 como pitch bend/);
    expect(fl.description).toMatch(/RPN 0/);
    expect(HEADROOM_PEAK_DB).toBe(-6);
  });
});
