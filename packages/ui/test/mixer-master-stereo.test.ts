import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { masterSides, pushMasterSides, useMasterMeter } from '../src/editors/mixer/master-meter';

/** Medidor estéreo del master (crítico externo C-10, con `masterPeaks` del motor). */
describe('medidor L/R del master', () => {
  it('lee el pico de cada lado y el RMS de cada lado', () => {
    const s = masterSides({ peaks: new Float32Array([0.8, 0.1]), masterPeaks: new Float32Array([0.8, 0.25]), masterRms: [0.3, 0.05] });
    expect(s.peakL).toBeCloseTo(0.8, 6);
    expect(s.peakR).toBeCloseTo(0.25, 6);
    expect(s.rmsL).toBeCloseTo(0.3, 6);
    expect(s.rmsR).toBeCloseTo(0.05, 6);
  });

  it('sin masterPeaks (kernel viejo) los dos lados enseñan el pico combinado', () => {
    const s = masterSides({ peaks: new Float32Array([0.5]), masterRms: [0, 0] });
    expect(s.peakL).toBe(0.5);
    expect(s.peakR).toBe(0.5);
  });

  it('un NaN o un negativo no llega al medidor', () => {
    const s = masterSides({ peaks: [NaN], masterPeaks: [NaN, -1], masterRms: [Infinity, NaN] });
    expect(s).toEqual({ peakL: 0, peakR: 0, rmsL: 0, rmsR: 0 });
  });

  it('un cuadro igual al anterior no notifica (parado y en silencio, cero renders)', () => {
    let calls = 0;
    const off = useMasterMeter.subscribe(() => calls++);
    const frame = { peakL: 0.4, peakR: 0.2, rmsL: 0.1, rmsR: 0.1 };
    pushMasterSides(frame);
    pushMasterSides({ ...frame });
    pushMasterSides({ ...frame, peakR: 0.3 });
    off();
    expect(calls).toBe(2);
  });

  it('app.ts lo alimenta en cada cuadro y el Mixer pinta dos barras', () => {
    const app = readFileSync(new URL('../src/state/app.ts', import.meta.url), 'utf8');
    expect(app).toContain('pushMasterSides(masterSides(frame))');
    const meters = readFileSync(new URL('../src/editors/mixer/StripMeters.tsx', import.meta.url), 'utf8');
    expect(meters).toContain('<MasterBar peak={peakL} rms={rmsL} side="L" />');
    expect(meters).toContain('<MasterBar peak={peakR} rms={rmsR} side="R" />');
  });
});
