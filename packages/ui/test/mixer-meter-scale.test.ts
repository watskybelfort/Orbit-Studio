import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  FADER_CURVE,
  FADER_MAX_GAIN,
  FADER_TICKS,
  faderPos,
  faderTickPos,
  loudnessReadout,
  meterPos,
  meterPosDb,
  METER_TICKS,
  tickLabel,
} from '../src/editors/mixer/meter-scale';

/** El Mixer orienta la mezcla (crítico externo C-10). */
describe('medidor del master en dB', () => {
  it('0 dBFS arriba, -60 en el suelo, -6 dB NO a media altura como en el lineal', () => {
    expect(meterPos(1)).toBe(1);
    expect(meterPos(0)).toBe(0);
    expect(meterPosDb(-60)).toBe(0);
    expect(meterPos(0.5)).toBeCloseTo(0.9, 2); // -6 dB → 90 % de la escala
    expect(meterPos(2)).toBe(1); // por encima de 0 dBFS, tope
  });

  it('las marcas van de 0 hacia abajo y se rotulan con signo', () => {
    expect(METER_TICKS[0]).toBe(0);
    expect([...METER_TICKS].sort((a, b) => b - a)).toEqual([...METER_TICKS]);
    expect(tickLabel(6)).toBe('+6');
    expect(tickLabel(0)).toBe('0');
    expect(tickLabel(-12)).toBe('\u221212');
    // El menos tipográfico, nunca el guion: junto a la raya se leía «--12» (N-04).
    for (const db of [...METER_TICKS, ...FADER_TICKS]) expect(tickLabel(db)).not.toContain('-');
  });
});

describe('marcas del fader', () => {
  it('usan el mismo mapeo que el Fader (potencia y tope en el código del widget)', () => {
    const fader = readFileSync(new URL('../src/widgets/Fader.tsx', import.meta.url), 'utf8');
    expect(fader).toContain(`Math.pow(pos, ${FADER_CURVE}) * ${FADER_MAX_GAIN}`);
    expect(fader).toContain(`/ ${FADER_MAX_GAIN}, 1 / ${FADER_CURVE})`);
  });

  it('+6 dB arriba del todo, 0 dB donde lo deja el doble clic, y ordenadas', () => {
    expect(faderTickPos(6)).toBeCloseTo(faderPos(FADER_MAX_GAIN), 2);
    expect(faderTickPos(6)).toBeCloseTo(1, 2);
    expect(faderTickPos(0)).toBeCloseTo(faderPos(1), 6);
    const pos = FADER_TICKS.map(faderTickPos);
    for (let i = 1; i < pos.length; i++) expect(pos[i]!).toBeLessThan(pos[i - 1]!);
    // Separadas lo bastante para que los rótulos no se pisen en 140 px.
    for (let i = 1; i < pos.length; i++) expect((pos[i - 1]! - pos[i]!) * 140).toBeGreaterThan(9);
  });
});

describe('LUFS del master', () => {
  it('en silencio: «—», nunca -120.7 ni en verde', () => {
    const r = loudnessReadout({ integrated: -120.7, shortTerm: -120.7, stale: false, playing: true });
    expect(r.integrated.text).toBe('—');
    expect(r.integrated.tone).toBe('none');
    expect(r.shortTerm.text).toBe('—');
  });

  it('sonando: integrado y corto plazo, verde dentro de -14 y caliente por encima', () => {
    const r = loudnessReadout({ integrated: -15.2, shortTerm: -12.1, stale: false, playing: true });
    expect(r.integrated).toEqual({ text: '−15,2', tone: 'ok' });
    expect(r.shortTerm).toEqual({ text: '−12,1', tone: 'hot' });
  });

  it('parado: el integrado es la última reproducción, en gris; el corto plazo no existe', () => {
    const r = loudnessReadout({ integrated: -14.1, shortTerm: -14.3, stale: false, playing: false });
    expect(r.integrated).toEqual({ text: '−14,1', tone: 'idle' });
    expect(r.shortTerm.text).toBe('—');
    expect(r.title).toMatch(/última reproducción|last playback/);
  });

  it('con el tap en otra pista, lo congelado va en gris', () => {
    const r = loudnessReadout({ integrated: -10, shortTerm: -9, stale: true, playing: true });
    expect(r.integrated.tone).toBe('idle');
    expect(r.shortTerm.text).toBe('—');
  });

  it('el Mixer usa la lectura y el medidor del master con escala', () => {
    const meters = readFileSync(new URL('../src/editors/mixer/StripMeters.tsx', import.meta.url), 'utf8');
    expect(meters).toContain('loudnessReadout({ integrated, shortTerm, stale, playing })');
    expect(meters).not.toContain("integrated.toFixed(1)");
    expect(meters).toContain('index === 0 ? <MasterMeter /> : <TrackMeter index={index} />');
    const strip = readFileSync(new URL('../src/editors/mixer/Strip.tsx', import.meta.url), 'utf8');
    expect(strip).toContain('<StripMeter index={index} />');
    expect(strip).toContain('<FaderScale />');
  });
});
