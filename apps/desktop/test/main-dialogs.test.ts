/**
 * Diálogos del main (auditoría 05-H3).
 *
 * El servidor de colaboración y el host del puente de Claude corren DENTRO del
 * proceso main: una caja síncrona (`showMessageBoxSync`, `showOpenDialogSync`…)
 * para su bucle de eventos mientras el usuario decide, y la sala y las tool
 * calls se quedan esperando. Ninguna caja del main es síncrona, y el aviso de
 * cierre no se apila si se pulsa la X otra vez con él abierto.
 */

import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const mainDir = join(__dirname, '..', 'src', 'main');

function mainSources(dir = mainDir): { file: string; src: string }[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? mainSources(join(dir, e.name))
      : e.name.endsWith('.ts')
        ? [{ file: join(dir, e.name), src: readFileSync(join(dir, e.name), 'utf8') }]
        : [],
  );
}

describe('diálogos asíncronos en el main', () => {
  it('ningún archivo del main usa una caja síncrona', () => {
    for (const { file, src } of mainSources()) {
      expect(src, file).not.toMatch(/dialog\.show\w+Sync\(/);
    }
  });

  it('el aviso de cierre es asíncrono y no se apila', () => {
    const src = readFileSync(join(mainDir, 'index.ts'), 'utf8');
    const close = src.slice(src.indexOf("win.on('close', (e) =>"), src.indexOf("win.on('closed'"));
    expect(close).toContain('dialog.showMessageBox(win');
    expect(close).toContain('if (closePromptOpen) return;');
    expect(close).toContain('closePromptOpen = true;');
    // Se baja al contestar, antes de mirar la respuesta.
    expect(close.indexOf('closePromptOpen = false;')).toBeLessThan(close.indexOf('if (choice === 1)'));
  });

  it('la confirmación de abrir la sala a la red se espera con await', () => {
    const src = readFileSync(join(mainDir, 'index.ts'), 'utf8');
    const start = src.slice(src.indexOf("ipcMain.handle('server:start'"), src.indexOf("ipcMain.handle('server:stop'"));
    expect(start).toMatch(/await dialog\.showMessageBox\(/);
  });
});
