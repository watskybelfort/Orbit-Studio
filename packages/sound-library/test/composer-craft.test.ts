/** El beat entero: las partes se escriben escuchándose, y rehacer una las sigue oyendo. */
import { describe, expect, it } from 'vitest';
import { COMPOSER_GENRES, COMPOSER_MOODS, composeBeat, planHarmony, recomposePart, type BeatPlan, type ComposerRole } from '../src/composer';

const partOf = (plan: BeatPlan, role: ComposerRole) => plan.parts.find((p) => p.role === role)!;
const hook = (plan: BeatPlan, role: ComposerRole) => partOf(plan, role).patterns.find((p) => p.id === 'hook-8')!.notes;

describe('el 808 desliza', () => {
  it.each([undefined, 'duro', 'crudo'])('trap %s: la nota anterior a un glide sigue sonando cuando entra', (variant) => {
    // El motor solo desliza sobre una voz que aún no se soltó: con un hueco de
    // 1/100 de beat el glide era una nota nueva y no se oía ninguno.
    let slides = 0;
    for (let seed = 1; seed <= 40; seed++) {
      for (const pat of partOf(composeBeat({ genre: 'trap', variant, seed }), 'bass').patterns) {
        const notes = [...pat.notes].sort((a, b) => a.start - b.start);
        notes.forEach((n, i) => {
          if (!n.slide) return;
          slides++;
          const prev = notes[i - 1];
          expect(prev, `${seed} ${pat.id}`).toBeDefined();
          expect(prev!.start + prev!.duration, `${seed} ${pat.id} @${n.start}`).toBeGreaterThan(n.start);
          expect(prev!.key).not.toBe(n.key);
        });
      }
    }
    expect(slides).toBeGreaterThan(40);
  });
});

describe('rehacer una parte escucha al resto', () => {
  it('el 808 rehecho cae en el bombo que ya había', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const plan = composeBeat({ genre: 'trap', seed });
      const kicks = new Set(hook(plan, 'kick').map((n) => Math.round(n.start * 4)));
      const bass = recomposePart(plan, 'bass', seed + 5000)!.patterns.find((p) => p.id === 'hook-8')!.notes;
      const on = bass.filter((n) => !n.slide && kicks.has(Math.round(n.start * 4))).length;
      expect(on / bass.filter((n) => !n.slide).length, `semilla ${seed}`).toBeGreaterThan(0.95);
    }
  });

  it('la melodía rehecha es otra, sobre la misma armonía', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const plan = composeBeat({ genre: 'reggaeton', seed });
      const h = planHarmony(plan);
      const fresh = recomposePart(plan, 'melody', seed + 5000)!;
      expect(fresh.patterns.map((p) => p.id)).toEqual(partOf(plan, 'melody').patterns.map((p) => p.id));
      const notes = fresh.patterns.find((p) => p.id === 'hook-8')!.notes;
      expect(notes).not.toEqual(hook(plan, 'melody'));
      for (const n of notes.filter((x) => x.start % 4 === 0)) {
        const tones = h.chords.filter((c) => c.beat === 0)[(n.start / 4) % h.bars]!.tones.map((t) => (t + plan.keyRoot) % 12);
        expect(tones).toContain(n.key % 12);
      }
    }
  });

  it('un plan guardado antes de existir `harmony` se puede seguir rehaciendo', () => {
    const { harmony: _, ...old } = composeBeat({ genre: 'boombap', seed: 3 });
    for (const role of ['bass', 'chords', 'melody', 'hats'] as const) expect(recomposePart(old, role, 99)).not.toBeNull();
  });
});

describe('arreglo', () => {
  it('el hook es lo más lleno y el bajo se corta con el bombo antes de él', () => {
    for (const genre of ['trap', 'reggaeton', 'neoperreo', 'boombap'] as const) {
      for (let seed = 1; seed <= 15; seed++) {
        const plan = composeBeat({ genre, seed });
        const verse = plan.sections.find((s) => s.kind === 'verse')!;
        const id = `verse-${verse.bars}-${verse.startBar}`;
        const perBar = (pid: string, bars: number) => partOf(plan, 'melody').patterns.find((p) => p.id === pid)!.notes.length / bars;
        expect(perBar(id, verse.bars)).toBeLessThan(perBar('hook-8', 8));
        const cut = verse.bars * 4 - 2;
        for (const n of partOf(plan, 'bass').patterns.find((p) => p.id === id)!.notes) expect(n.start + n.duration).toBeLessThanOrEqual(cut + 1e-6);
      }
    }
  });
});

describe('carácter', () => {
  it('auto es el de siempre y no se escribe en el plan; los demás cambian el beat', () => {
    for (const genre of COMPOSER_GENRES) {
      expect(composeBeat({ genre, seed: 5, mood: 'auto' })).toEqual(composeBeat({ genre, seed: 5 }));
      expect(composeBeat({ genre, seed: 5 })).not.toHaveProperty('mood');
    }
    for (const mood of COMPOSER_MOODS.filter((m) => m !== 'auto')) {
      expect(composeBeat({ genre: 'trap', seed: 5, mood }).mood).toBe(mood);
    }
    expect(() => composeBeat({ genre: 'trap', seed: 5, mood: 'triste' as never })).toThrow();
  });

  it('oscuro tira a frigio y armónica; emotivo se mueve por más acordes', () => {
    const run = (mood: 'oscuro' | 'emotivo') => Array.from({ length: 80 }, (_, i) => composeBeat({ genre: 'trap', seed: i + 1, mood }));
    const dark = run('oscuro');
    const warm = run('emotivo');
    const share = (ps: BeatPlan[], names: string[]) => ps.filter((p) => names.includes(p.scaleName)).length / ps.length;
    expect(share(dark, ['Frigio', 'Menor armónica'])).toBeGreaterThan(share(warm, ['Frigio', 'Menor armónica']) + 0.3);
    const colors = (ps: BeatPlan[]) => ps.reduce((s, p) => s + new Set(p.progression).size, 0) / ps.length;
    expect(colors(warm)).toBeGreaterThan(colors(dark) + 0.7);
  });

  it('rehacer una parte conserva el carácter', () => {
    const plan = composeBeat({ genre: 'trap', seed: 9, mood: 'oscuro' });
    expect(recomposePart(plan, 'melody', 9)).toEqual(partOf(plan, 'melody'));
  });
});
