/**
 * Minificar el bundle no cambia el sonido (auditoría 05-H4).
 *
 * El golden corre sobre el FUENTE, no sobre lo que se empaqueta: si
 * `build.minify` de electron-vite cambiara la aritmética del motor (reasociar
 * flotantes, plegar constantes), el golden seguiría en verde y los exports de
 * la app instalada sonarían distinto. Aquí se empaqueta el camino de render
 * del golden (`renderProject` + encoder Opus) con el MISMO esbuild que usa
 * Vite para minificar, dos veces —sin minificar y minificado, como en
 * `apps/desktop/electron.vite.config.ts`—, y los 30 renders + 2 flujos
 * Opus tienen que salir con el mismo hash bit a bit en los dos. (No se mira
 * `baseline.json`: eso es el golden, y un cambio de sonido aceptado a medias
 * en otra rama no es un fallo del minificado.)
 */

import { createRequire } from 'node:module';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';

const repo = resolve(__dirname, '..', '..');
// El esbuild de Vite (el que minifica en `npm run build`), no el de la raíz.
const viteRequire = createRequire(createRequire(join(repo, 'package.json')).resolve('vite'));
const esbuild = viteRequire('esbuild') as typeof import('esbuild');

interface GoldenModule {
  GOLDEN_FIXTURES: readonly { name: string }[];
  GOLDEN_OPUS_FIXTURES: readonly { name: string }[];
  renderFixture(f: unknown): { hash: string };
  encodeFixture(f: unknown): { hash: string };
}

const out = mkdtempSync(join(tmpdir(), 'orbit-minify-ab-'));
afterAll(() => rmSync(out, { recursive: true, force: true }));

async function bundle(minify: boolean): Promise<GoldenModule> {
  const entry = join(out, 'entry.ts');
  const file = join(out, minify ? 'min.mjs' : 'plain.mjs');
  await esbuild.build({
    stdin: {
      contents:
        "export { renderFixture, encodeFixture } from './packages/engine/test/golden/run';\n" +
        "export { GOLDEN_FIXTURES, GOLDEN_OPUS_FIXTURES } from './packages/engine/test/golden/fixtures';\n",
      resolveDir: repo,
      sourcefile: entry,
      loader: 'ts',
    },
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'es2022',
    outfile: file,
    minify,
    logLevel: 'silent',
  });
  return (await import(pathToFileURL(file).href)) as GoldenModule;
}

describe('05-H4: minificar no toca el sonido', () => {
  it('render del golden: minificado = sin minificar, bit a bit', async () => {
    const [plain, min] = await Promise.all([bundle(false), bundle(true)]);
    // Que el minificado de verdad haya minificado: si no, el test no mide nada.
    expect(statSync(join(out, 'min.mjs')).size).toBeLessThan(statSync(join(out, 'plain.mjs')).size * 0.7);
    expect(min.GOLDEN_FIXTURES.length).toBeGreaterThan(0);
    for (const f of min.GOLDEN_FIXTURES) {
      const a = plain.renderFixture(plain.GOLDEN_FIXTURES.find((x) => x.name === f.name));
      const b = min.renderFixture(f);
      expect(b.hash, f.name).toBe(a.hash);
    }
    for (const f of min.GOLDEN_OPUS_FIXTURES) {
      const a = plain.encodeFixture(plain.GOLDEN_OPUS_FIXTURES.find((x) => x.name === f.name));
      expect(min.encodeFixture(f).hash, f.name).toBe(a.hash);
    }
  }, 240_000);
});
