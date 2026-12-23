/**
 * C-19 en los editores de la lane U1b: rack, mixer, autotune, apuntador,
 * grafo, canal, Nova, Prisma, stems, plugins y compositor escriben su texto
 * con la escala `--text-*` de `theme/tokens.css`, no con píxeles sueltos (había
 * 8, 8,5, 9, 9,5, 10, 11, 12, 13 y 14 px). Solo los números de pantalla
 * (≥ 18 px, la nota grande del afinador) son dibujo y se quedan.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(__dirname, '../src');
const DIRS = [
  'editors/rack',
  'editors/mixer',
  'editors/fx-chain',
  'editors/autotune',
  'editors/prompter',
  'editors/graph',
  'editors/channel',
  'editors/nova',
  'editors/prisma',
  'editors/stems',
  'plugins',
  'composer',
];

describe('escala tipográfica en los editores (C-19)', () => {
  it('ningún tamaño de texto a mano por debajo de 18 px', () => {
    const offenders: string[] = [];
    for (const dir of DIRS) {
      for (const f of readdirSync(join(SRC, dir)).filter((n) => n.endsWith('.css'))) {
        const s = readFileSync(join(SRC, dir, f), 'utf8');
        for (const m of s.matchAll(/font-size: ([\d.]+)px/g)) {
          if (Number(m[1]) < 18) offenders.push(`${dir}/${f}: ${m[0]}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it('las marcas del fader y del medidor del master caben con la letra de la escala', () => {
    const mixer = readFileSync(join(SRC, 'editors/mixer/mixer.css'), 'utf8');
    const width = (sel: string) => Number(new RegExp(`\\${sel} \\{[^}]*width: (\\d+)px`).exec(mixer)?.[1]);
    // «-24» y «-48» a 10 px miden ~16 px con la rayita de la marca.
    expect(width('.fader-scale')).toBeGreaterThanOrEqual(18);
    expect(width('.master-meter-scale')).toBeGreaterThanOrEqual(18);
  });
});
