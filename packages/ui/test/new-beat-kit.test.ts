import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadManifest } from '@orbit/sound-library';
import { newBeatKit } from '../src/shell/start-flow';

/**
 * «Nuevo beat» arranca con un kit básico de la librería (crítico externo C-29):
 * kick, clap/caja, hat, open hat y 808. Se prueba contra el manifest REAL del
 * pack de fábrica, para que renombrar una pieza del pack no deje el kit cojo
 * sin que nadie se entere.
 */
const manifest = loadManifest(
  readFileSync(new URL('../../sound-library/factory/manifest.json', import.meta.url), 'utf8'),
);

describe('kit de «Nuevo beat»', () => {
  it('trap: kick, clap, hat, open hat y un 808 largo, en ese orden', () => {
    const kit = newBeatKit(manifest.entries, 'trap');
    expect(kit.map((e) => e.id)).toEqual([
      'drums/trap/kick-01',
      'drums/trap/clap-01',
      'drums/trap/hat-01',
      'drums/trap/openhat-01',
      '808s/808-C-long',
    ]);
  });

  it('boom bap lleva caja en vez de palmada', () => {
    const kit = newBeatKit(manifest.entries, 'boombap');
    expect(kit[1]?.id).toBe('drums/boombap/snare-01');
    expect(kit).toHaveLength(5);
  });

  it('si al género le falta una pieza se toma de otro (el reggaetón no trae open hat)', () => {
    const kit = newBeatKit(manifest.entries, 'reggaeton');
    expect(kit).toHaveLength(5);
    expect(kit[0]?.id).toBe('drums/reggaeton/kick-01');
    expect(kit[3]?.tags).toContain('openhat');
  });

  it('nunca toma una capa suelta como kick, ni repite pieza', () => {
    const entries = [
      { id: 'click', category: 'drums', subcategory: 'trap', tags: ['trap', 'kick', 'layer'] },
      { id: 'k', category: 'drums', subcategory: 'trap', tags: ['trap', 'kick'] },
    ];
    expect(newBeatKit(entries, 'trap').map((e) => e.id)).toEqual(['k']);
  });

  it('sin manifest, kit vacío (el proyecto queda como antes)', () => {
    expect(newBeatKit([], 'trap')).toEqual([]);
  });
});
