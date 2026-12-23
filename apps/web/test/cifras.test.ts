/**
 * Las cifras que se dicen fuera de la app salen del código.
 *
 * La web no dice ninguna: sus textos solo llevan huecos (`{peso}`, `{version}`)
 * que rellena la ficha del release. NOTICE dice cuántas grabaciones hay, y README
 * cuántos sonidos: si el pack cambia, esto dice cuál toca corregir.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { EFFECT_PARAMS, PRISMA_PRESETS } from '@orbit/core';
import { TEXTOS } from '../src/textos';

const raiz = new URL('../../../', import.meta.url);
const leer = (f: string) => readFileSync(new URL(f, raiz), 'utf8').replace(/\s+/g, ' ');
const PACK = 'packages/sound-library/factory/';
const grabaciones = readdirSync(new URL(PACK, raiz), { recursive: true }).filter((f) => String(f).endsWith('.wav')).length;
const { entries } = JSON.parse(leer(`${PACK}manifest.json`)) as { entries: { category: string }[] };
const instrumentos = entries.filter((e) => e.category === 'instrumentos').length;
const efectos = Object.keys(EFFECT_PARAMS).filter((k) => k !== 'plugin').length;

const textos = (o: unknown): string[] => (typeof o === 'string' ? [o] : Object.values(o as object).flatMap(textos));

describe('las cifras', () => {
  it('NOTICE cuenta las grabaciones que hay', () => {
    expect(leer('NOTICE')).toContain(`(packages/sound-library/factory, ${grabaciones} archivos .wav)`);
  });

  it('README cuenta los sonidos del pack que hay', () => {
    expect(leer('README.md')).toContain(`(**${entries.length} sonidos en ${grabaciones} grabaciones`);
    expect(leer('README.md')).toContain(`**${instrumentos} instrumentos en multisample**`);
  });

  it('la web no cuenta nada a mano', () => {
    const cuenta = /\b(\d+|{\w+}) (sonidos|sounds|efectos|effects|instrumentos|instruments|presets|grabaciones|recordings)\b/i;
    for (const t of textos(TEXTOS)) {
      const m = cuenta.exec(t);
      // Si algún día hace falta decir una, que sea la buena.
      if (m) expect([entries.length, instrumentos, efectos, PRISMA_PRESETS.length].map(String), t).toContain(m[1]);
    }
  });
});
