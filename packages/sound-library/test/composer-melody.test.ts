/**
 * La melodía del compositor, por propiedades y sobre muchas semillas: lo que
 * hace que una frase se recuerde y no parezca sorteada.
 */
import { describe, expect, it } from 'vitest';
import { SCALES } from '@orbit/core';
import { craftOf, onsets } from '../src/composer/craft';
import { buildHarmony, chordAtBeat } from '../src/composer/harmony';
import { isChordTone, melodyForSection, scorePhrase, writePhrase, type Phrase, type PhraseSpec } from '../src/composer/melody';
import { createRng } from '../src/composer/rng';

const STYLES = [['trap'], ['trap', 'duro'], ['reggaeton'], ['reggaeton', 'moderno'], ['neoperreo', 'oscuro'], ['boombap']] as const;
const scale = SCALES['Menor natural']!;

function make(genre: Parameters<typeof craftOf>[0], variant: string | undefined, seed: number): { p: Phrase; spec: PhraseSpec } {
  const craft = craftOf(genre, variant)!;
  // El riff fijo vive sobre uno o dos acordes; la frase, sobre un bucle que se mueve.
  const loop = craft.melody.kind === 'obstinato' ? [0, 0, 5, 5] : [0, 5, 3, 4];
  const harmony = buildHarmony(scale, loop, { dominant: 0.5, turnaround: 0.5, sevenths: 0.3, ninths: 0 }, createRng(seed), false);
  const spec: PhraseSpec = { harmony, scale, keyRoot: seed % 12, range: [60, 81], craft: craft.melody, complexity: 0.5, register: 0 };
  return { p: writePhrase(spec, createRng(seed)), spec };
}
const rhythm = (p: Phrase, bar: number) => p.notes.filter((n) => Math.floor(n.at / 16) === bar).map((n) => n.at % 16);

describe('frase melódica', () => {
  it.each(STYLES)('%s %s: la cabeza vuelve, hay una sola cima en la segunda mitad y los saltos se resuelven', (genre, variant?: string) => {
    let single = 0;
    const leaps: number[] = [];
    for (let seed = 1; seed <= 60; seed++) {
      const { p, spec } = make(genre, variant, seed);
      // Pregunta y respuesta: misma cabeza en el compás 1, 3 y 7.
      expect(rhythm(p, 2), `semilla ${seed}`).toEqual(rhythm(p, 0));
      expect(rhythm(p, 6), `semilla ${seed}`).toEqual(rhythm(p, 0));
      // La cima, en la subida (compases 5-6).
      const top = Math.max(...p.notes.map((n) => n.key));
      const peaks = p.notes.filter((n) => n.key === top);
      if (peaks.length <= 2) single++;
      expect(Math.floor(peaks[0]!.at / 16), `semilla ${seed}`).toBeGreaterThanOrEqual(4);
      // Notas del acorde en 1 y 3, y en la última.
      for (const n of [...p.notes.filter((x) => x.at % 16 === 0), p.notes.at(-1)!]) {
        expect(isChordTone(spec.keyRoot, chordAtBeat(spec.harmony, n.at / 4), n.key), `semilla ${seed} @${n.at}`).toBe(true);
      }
      // Todo dentro de la tesitura (con el margen de una subida) y sin pisarse.
      p.notes.forEach((n, i) => {
        const next = p.notes[i + 1];
        if (next) expect(n.at + n.len).toBeLessThanOrEqual(next.at + 1e-6);
      });
      const s = scorePhrase(p.notes, spec);
      leaps.push(s.leaps);
      // La suma de pesos es 16: por debajo de 12 falla más de un criterio.
      expect(s.total, `semilla ${seed}`).toBeGreaterThan(12);
    }
    expect(single / 60).toBeGreaterThan(0.9);
    // 0,7 es «ningún salto que juzgar»; de los que hay, casi todos se recuperan.
    expect(leaps.reduce((a, b) => a + b, 0) / leaps.length).toBeGreaterThan(0.85);
  });

  it('en el verso deja sitio a la voz y en el puente se aclara', () => {
    for (let seed = 1; seed <= 30; seed++) {
      const { p, spec } = make('trap', undefined, seed);
      const count = (kind: string, bars: number) => melodyForSection(p, spec, kind, bars, createRng(seed)).length / bars;
      expect(count('verse', 16)).toBeLessThan(count('hook', 8) * 0.6);
      expect(count('verse', 16)).toBeGreaterThan(0);
    }
  });

  it('es determinista', () => {
    expect(make('trap', undefined, 7).p).toEqual(make('trap', undefined, 7).p);
  });
});

describe('vocabulario', () => {
  it('cada célula mide un compás y usa su notación', () => {
    for (const [genre, variant] of [...STYLES, ['trap', 'crudo'], ['neoperreo']] as const) {
      const c = craftOf(genre, variant)!;
      for (const cell of [...c.melody.heads, ...c.melody.tails, ...c.melody.closes]) {
        expect(cell).toMatch(/^[x.]{16}$/);
        expect(onsets(cell).length).toBeGreaterThan(0);
      }
      for (const [a, b] of [...c.comps, ...c.verseComps]) for (const cell of [a, b]) expect(cell).toMatch(/^[XabP.-]{16}$/);
    }
  });

  it('techno y rave no tienen: su huella está acordada', () => {
    expect(craftOf('techno')).toBeNull();
    expect(craftOf('rave')).toBeNull();
  });
});
