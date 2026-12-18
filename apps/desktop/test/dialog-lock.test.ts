/**
 * Un solo diálogo nativo de archivo a la vez (crítico C-25).
 *
 *  1. Con uno abierto, el segundo no se abre: vuelve «cancelado» y avisa.
 *  2. Al cerrarse el primero (bien o con error), el siguiente sí se abre.
 *  3. El main no llama a ningún diálogo de archivo sin pasar por la cerradura.
 */

import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createDialogLock } from '../src/main/dialog-lock';

describe('createDialogLock', () => {
  it('el segundo diálogo con otro abierto se cancela y avisa, sin abrirse', async () => {
    const lock = createDialogLock();
    let close!: (v: string) => void;
    const first = lock.run(() => new Promise<string>((r) => (close = r)), 'cancelado');
    expect(lock.busy).toBe(true);
    const open2 = vi.fn(async () => 'segundo');
    const warn = vi.fn();
    await expect(lock.run(open2, 'cancelado', warn)).resolves.toBe('cancelado');
    expect(open2).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
    close('ruta.wav');
    await expect(first).resolves.toBe('ruta.wav');
    expect(lock.busy).toBe(false);
    await expect(lock.run(open2, 'cancelado')).resolves.toBe('segundo');
  });

  it('un diálogo que falla también libera la cerradura', async () => {
    const lock = createDialogLock();
    await expect(lock.run(() => Promise.reject(new Error('x')), null)).rejects.toThrow('x');
    expect(lock.busy).toBe(false);
  });
});

describe('cableado en el main', () => {
  const src = readFileSync(join(__dirname, '..', 'src', 'main', 'index.ts'), 'utf8');

  it('cada diálogo de archivo pasa por showSaveDialogOnce/showOpenDialogOnce', () => {
    const direct = src.match(/dialog\.show(Open|Save)Dialog\(/g) ?? [];
    // Las dos únicas llamadas directas son las de dentro de los envoltorios.
    expect(direct.length).toBe(4);
    const wrappers = src.slice(src.indexOf('const fileDialogLock'), src.indexOf('// ─── IPC'));
    expect((wrappers.match(/dialog\.show(Open|Save)Dialog\(/g) ?? []).length).toBe(4);
    expect((src.match(/await show(Open|Save)DialogOnce\(/g) ?? []).length).toBeGreaterThanOrEqual(5);
  });
});
