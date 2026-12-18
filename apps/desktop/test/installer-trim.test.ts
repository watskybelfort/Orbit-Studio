/**
 * Lo que el instalador ya no lleva (auditoría 05-H7, H8, H9).
 *
 * Medido con `npm run dist -w @orbit/desktop` (v3.22.0): instalador de
 * 221 739 824 B → 192 181 435 B, `win-unpacked` de 566 MB → 462 MB. Con el
 * paquete resultante se extrajo el asar y se corrió su `out/main/ai-worker.js`
 * con los modelos instalados: Whisper transcribió (7 palabras, 7,9 s) y
 * Demucs separó (drums, bass, other, vocals; 9,9 s) sin DirectML ni sharp.
 *
 * Estas exclusiones solo son seguras mientras la IA siga en CPU y sin
 * imágenes: si eso cambia, este test lo dice antes que un usuario.
 */

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const root = join(__dirname, '..');
const yml = readFileSync(join(root, 'electron-builder.yml'), 'utf8');

describe('instalador recortado', () => {
  it('05-H7: solo los idiomas de Chromium es / es-419 / en-US', () => {
    const block = yml.slice(yml.indexOf('electronLanguages:'));
    const langs = [...block.matchAll(/^\s+- (\S+)$/gm)].map((m) => m[1]).slice(0, 3);
    expect(langs).toEqual(['es', 'es-419', 'en-US']);
  });

  it('05-H8: sin DirectML, y la IA sigue pidiendo solo CPU', () => {
    expect(yml).toContain('"!**/node_modules/onnxruntime-node/bin/napi-v*/win32/x64/{DirectML,dxcompiler,dxil}.dll"');
    const inference = readFileSync(join(root, 'src', 'main', 'ai', 'inference.ts'), 'utf8');
    expect(inference).toContain("executionProviders: ['cpu']");
    expect(inference).toContain("device: 'cpu'");
    expect(inference).not.toMatch(/dml|directml|webgpu/i);
  });

  it('05-H9: sharp y @img fuera, el sustituto dentro', () => {
    expect(yml).toContain('"!**/node_modules/sharp/**"');
    expect(yml).toContain('"!**/node_modules/@img/**"');
    expect(yml).toMatch(/- from: \.\.\/\.\.\/tools\/stubs\/sharp\s*\n\s*to: node_modules\/sharp/);
    expect(yml).not.toMatch(/asarUnpack:[^#]*@img/);
  });

  it('el sustituto de sharp es truthy (transformers.js lanza si no) y falla claro si se usa', () => {
    const stub = createRequire(__filename)(join(root, '..', '..', 'tools', 'stubs', 'sharp')) as () => unknown;
    expect(typeof stub).toBe('function');
    expect(() => stub()).toThrow(/solo procesa audio/);
  });
});
