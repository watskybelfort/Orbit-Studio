/**
 * Una toma multisample tiene UN nombre, la registre el browser o el
 * compositor (auditoría 2026-12-17, puente, hallazgo 18).
 */
import { describe, expect, it } from 'vitest';
import manifest from '../factory/manifest.json';
import { factoryInstrument, sampleIdFor, takeName, type SoundEntry } from '../src';

const entries = manifest.entries as unknown as SoundEntry[];
const instruments = entries.filter((e) => (e.samples?.length ?? 0) >= 2);

describe('nombres de toma', () => {
  it('hay instrumentos multisample en el pack de fábrica', () => {
    expect(instruments.length).toBeGreaterThan(0);
  });

  it('el índice del compositor usa el mismo id y nombre que el browser', () => {
    for (const entry of instruments) {
      const takes = factoryInstrument(entry.id)!;
      expect(takes.map((t) => t.id)).toEqual(entry.samples!.map((s) => sampleIdFor(entry, s.file)));
      expect(takes.map((t) => t.name)).toEqual(entry.samples!.map((s) => takeName(entry, s)));
    }
  });

  it('la principal se llama como el sonido; las demás llevan nota y, con capas, dinámica', () => {
    const entry = instruments.find((e) => e.samples!.some((s) => s.velHigh !== undefined && s.velHigh < 1)) ?? instruments[0]!;
    const names = entry.samples!.map((s) => takeName(entry, s));
    expect(names).toContain(entry.name);
    for (const n of names.filter((x) => x !== entry.name)) {
      expect(n.startsWith(`${entry.name} `)).toBe(true);
      expect(n).not.toMatch(/\(p+\)$/); // el formato viejo del compositor («48 (pp)»)
    }
  });
});

describe('categoryLabel (auditoría 2026-12-17, hallazgo 20)', () => {
  it('sigue el idioma de la interfaz; CATEGORY_LABELS sigue siendo el español', async () => {
    const { setLocale } = await import('@orbit/core');
    const { CATEGORY_LABELS, categoryLabel } = await import('../src');
    expect(categoryLabel('instrumentos')).toBe(CATEGORY_LABELS.instrumentos);
    setLocale('en');
    try {
      expect(categoryLabel('instrumentos')).toBe('Instruments');
      expect(categoryLabel('percusion-latina')).toBe('Latin percussion');
      expect(categoryLabel('melodic-loops')).toBe('Melodic loops');
    } finally {
      setLocale('es');
    }
  });
});
