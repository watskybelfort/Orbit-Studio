/**
 * «Salir sin guardar» no vuelve a ofrecer recuperar (crítico #9), contra una
 * carpeta temporal real (`main/discard-on-exit.ts`).
 *
 *  1. Descartar aparta `pending.orbit` a `discarded-on-exit.orbit` (no lo
 *     borra) y pisa un apartado anterior.
 *  2. Sin pendiente, descartar no falla.
 *  3. Mientras la compuerta está cerrada, una escritura que ya estaba en
 *     marcha se vuelve a apartar al terminar; `reopen` deja guardar otra vez.
 *  4. El main lo usa donde toca: en la rama «Salir sin guardar» antes de
 *     cerrar, y el `autosave:write` mira la compuerta antes y después.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  DISCARDED_ON_EXIT,
  PENDING_AUTOSAVE,
  createAutosaveExitGate,
  discardPendingAutosave,
} from '../src/main/discard-on-exit';

let dir = '';

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'orbit-discard-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('Salir sin guardar aparta el autosave pendiente', () => {
  it('renombra pending.orbit (no lo borra) y pisa el apartado anterior', async () => {
    await writeFile(join(dir, DISCARDED_ON_EXIT), 'viejo');
    await writeFile(join(dir, PENDING_AUTOSAVE), 'lo de hoy');
    expect(discardPendingAutosave(dir)).toBe(true);
    expect(existsSync(join(dir, PENDING_AUTOSAVE))).toBe(false);
    expect(await readFile(join(dir, DISCARDED_ON_EXIT), 'utf8')).toBe('lo de hoy');
  });

  it('sin pendiente no hace nada ni lanza', () => {
    expect(discardPendingAutosave(dir)).toBe(false);
    expect(existsSync(join(dir, DISCARDED_ON_EXIT))).toBe(false);
  });

  it('un fallo del disco al apartar no rompe el cierre', () => {
    const fs = { renameSync: () => { throw Object.assign(new Error('EPERM'), { code: 'EPERM' }); } };
    expect(discardPendingAutosave(dir, fs)).toBe(false);
  });

  it('la compuerta: una escritura en vuelo se vuelve a apartar; reopen deja guardar', async () => {
    const gate = createAutosaveExitGate(() => dir);
    expect(gate.discarded).toBe(false);
    await writeFile(join(dir, PENDING_AUTOSAVE), 'antes');
    gate.discard();
    expect(gate.discarded).toBe(true);
    expect(existsSync(join(dir, PENDING_AUTOSAVE))).toBe(false);
    // El renderer terminó de escribir justo después del clic.
    await writeFile(join(dir, PENDING_AUTOSAVE), 'en vuelo');
    gate.afterWrite();
    expect(existsSync(join(dir, PENDING_AUTOSAVE))).toBe(false);
    expect(await readFile(join(dir, DISCARDED_ON_EXIT), 'utf8')).toBe('en vuelo');
    gate.reopen();
    await writeFile(join(dir, PENDING_AUTOSAVE), 'sesión nueva');
    gate.afterWrite();
    expect(await readFile(join(dir, PENDING_AUTOSAVE), 'utf8')).toBe('sesión nueva');
  });
});

describe('cableado en el main', () => {
  const src = readFileSync(new URL('../src/main/index.ts', import.meta.url), 'utf8');

  it('«Salir sin guardar» descarta ANTES de cerrar la ventana', () => {
    const branch = src.slice(src.indexOf('if (choice === 1) {'), src.indexOf('} else if (choice === 0) {'));
    expect(branch).toContain('autosaveExitGate.discard();');
    expect(branch.indexOf('autosaveExitGate.discard();')).toBeLessThan(branch.indexOf('win.close();'));
  });

  it('autosave:write no escribe con la compuerta cerrada y aparta lo que termine después', () => {
    const start = src.indexOf("ipcMain.handle('autosave:write'");
    const handler = src.slice(start, src.indexOf("ipcMain.handle('autosave:clear'", start));
    expect(handler).toMatch(/if \(autosaveExitGate\.discarded\) return;/);
    expect(handler.indexOf('autosaveExitGate.afterWrite();')).toBeGreaterThan(handler.indexOf('await writeFileAtomic(pendingPath()'));
  });

  it('una ventana nueva vuelve a abrir la compuerta', () => {
    const create = src.slice(src.indexOf('function createWindow(): BrowserWindow {'));
    expect(create.slice(0, 200)).toContain('autosaveExitGate.reopen();');
  });
});
