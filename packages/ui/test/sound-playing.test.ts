/** Con qué perillas entra un sonido en un canal nuevo: entero, a una voz y a qué nota (PRO-01, PRO-02, PRO-04). */

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { SoundEntry } from '@orbit/sound-library';
import { playingParams } from '../src/browser/sound-playing';

const factory = (JSON.parse(readFileSync(new URL('../../sound-library/factory/manifest.json', import.meta.url), 'utf8')) as { entries: SoundEntry[] }).entries;
const mine = (name: string, extra: Partial<SoundEntry> = {}): SoundEntry =>
  ({ id: `user:/x/${name}.wav`, name, file: `/x/${name}.wav`, category: 'drums', tags: [], durationSec: 0.8, ...extra });

describe('playingParams', () => {
  it('los de fábrica: golpes enteros, los 808 además a una voz y en su nota, y los loops como estaban', () => {
    for (const e of factory) {
      const got = playingParams(e, false);
      if (e.category === 'melodic-loops') expect(got, e.name).toEqual({});
      else if (e.category === 'instrumentos') expect(got, e.name).toEqual({ root: 60 });
      else if (e.category === '808s') {
        expect(got, e.name).toMatchObject({ oneShot: 1, voiceMode: 1 });
        expect({ C: 60, 'D#': 63, F: 65, G: 55, 'A#': 58 }[e.keyRoot!], e.name).toBe(got['root']);
      } else expect(got, e.name).toEqual({ oneShot: 1 });
    }
  });

  it('un instrumento de varias grabaciones se toca con sus notas', () => {
    expect(playingParams(factory.find((e) => e.category === 'instrumentos')!, true)).toEqual({});
  });

  it.each([
    ['808 Spinz F#', { oneShot: 1, voiceMode: 1, root: 54 }],
    ['808_glide_Eb.wav', { oneShot: 1, voiceMode: 1, root: 63 }],
    ['Bell_C#3', { oneShot: 1, root: 61 }],
    ['808', { oneShot: 1, voiceMode: 1 }],
    // La letra de una batería es su número de serie, no su nota.
    ['Kick A', { oneShot: 1 }],
    ['Snare C2', { oneShot: 1 }],
    ['808 Kick F', { oneShot: 1 }],
    ['Vocal chop B', { oneShot: 1 }],
    ['Trap Loop 140 Fm', {}],
  ])('del usuario, por su nombre: %s', (name, want) => {
    expect(playingParams(mine(name), false)).toEqual(want);
  });

  it('una nota que solo midió el análisis no se aplica sola', () => {
    expect(playingParams(mine('808 raro', { keyRoot: 'F#' }), false)).toEqual({ oneShot: 1, voiceMode: 1 });
  });
});
