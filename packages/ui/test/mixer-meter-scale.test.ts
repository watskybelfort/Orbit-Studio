import { describe, expect, it } from 'vitest';
import { FADER_TICKS, faderTickPos, loudnessReadout, tickLabel } from '../src/editors/mixer/meter-scale';
import { gainToPos } from '../src/widgets/fader-law';

/** El Mixer orienta la mezcla (crítico externo C-10). */
describe('marcas en dB', () => {
  it('se rotulan con su signo, y el menos es el tipográfico', () => {
    expect(tickLabel(6)).toBe('+6');
    expect(tickLabel(0)).toBe('0');
    expect(tickLabel(-12)).toBe('\u221212');
    // Nunca el guion: junto a la raya se leía «--12» (N-04).
    for (const db of FADER_TICKS) expect(tickLabel(db)).not.toContain('-');
  });

  it('+6 dB arriba del todo, 0 dB donde lo deja el doble clic, y ordenadas', () => {
    expect(faderTickPos(6)).toBeCloseTo(1, 2);
    expect(faderTickPos(0)).toBeCloseTo(gainToPos(1), 6);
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
});
