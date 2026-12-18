/**
 * Abrir un `.orbit` desde el Explorador (auditoría 05-H13).
 *
 *  1. `orbitPathFromArgv`: saca la ruta del argv del arranque y del de la
 *     segunda instancia, relativa a la carpeta de quien lanzó.
 *  2. `decideStartup`: el archivo del lanzamiento gana a «Al abrir Orbit», y
 *     la recuperación sigue mandando por encima.
 *  3. Cableado: asociación en el instalador, main (arranque y
 *     `second-instance`), preload y `orbit-api.d.ts` a la par.
 */

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { orbitPathFromArgv } from '../src/main/launch-args';
import { decideStartup } from '../../../packages/ui/src/state/startup-project';

describe('orbitPathFromArgv', () => {
  const exe = 'C:\\Users\\x\\AppData\\Local\\Programs\\orbit-studio\\Orbit Studio.exe';

  it('lanzamiento por asociación: la ruta absoluta del .orbit', () => {
    expect(orbitPathFromArgv([exe, 'D:\\Beats\\ayer.orbit'], 'C:\\Windows', 'win32')).toBe('D:\\Beats\\ayer.orbit');
    expect(orbitPathFromArgv([exe, '"D:\\Beats\\con espacio.ORBIT"'], 'C:\\', 'win32')).toBe('D:\\Beats\\con espacio.ORBIT');
  });

  it('segunda instancia: opciones de Chromium delante y ruta relativa a SU carpeta', () => {
    const argv = [exe, '--allow-file-access-from-files', '--original-process-start-time=1', 'beat.orbit'];
    expect(orbitPathFromArgv(argv, 'D:\\Beats', 'win32')).toBe('D:\\Beats\\beat.orbit');
  });

  it('sin .orbit no hay ruta (arranque normal, desarrollo con «.»)', () => {
    expect(orbitPathFromArgv([exe], 'C:\\', 'win32')).toBeNull();
    expect(orbitPathFromArgv(['electron.exe', '.'], 'C:\\repo', 'win32')).toBeNull();
    expect(orbitPathFromArgv([exe, '--flag=x.orbit'], 'C:\\', 'win32')).toBeNull();
    expect(orbitPathFromArgv([exe, 'notas.txt'], 'C:\\', 'win32')).toBeNull();
  });

  it('el primer elemento (el ejecutable) nunca cuenta', () => {
    expect(orbitPathFromArgv(['raro.orbit'], 'C:\\', 'win32')).toBeNull();
  });

  it('POSIX', () => {
    expect(orbitPathFromArgv(['/opt/orbit', 'a/b.orbit'], '/home/u', 'linux')).toBe('/home/u/a/b.orbit');
  });
});

describe('decideStartup con launchPath', () => {
  const recents = [{ path: 'C:\\b\\ultimo.orbit', name: 'ultimo.orbit', exists: true }];

  it('el archivo del lanzamiento gana a la preferencia', () => {
    expect(decideStartup({ setting: 'empty', recents, recoveryPending: false, launchPath: 'D:\\x.orbit' })).toEqual({ kind: 'open', path: 'D:\\x.orbit' });
    expect(decideStartup({ setting: 'last', recents, recoveryPending: false, launchPath: 'D:\\x.orbit' })).toEqual({ kind: 'open', path: 'D:\\x.orbit' });
  });

  it('la recuperación sigue mandando', () => {
    expect(decideStartup({ setting: 'last', recents, recoveryPending: true, launchPath: 'D:\\x.orbit' })).toEqual({ kind: 'recovery' });
  });

  it('sin launchPath, lo de siempre', () => {
    expect(decideStartup({ setting: 'last', recents, recoveryPending: false, launchPath: null })).toEqual({ kind: 'open', path: 'C:\\b\\ultimo.orbit' });
  });
});

describe('cableado', () => {
  const root = join(__dirname, '..');
  const main = readFileSync(join(root, 'src', 'main', 'index.ts'), 'utf8');
  const preload = readFileSync(join(root, 'src', 'preload', 'index.ts'), 'utf8');
  const api = readFileSync(join(root, '..', '..', 'packages', 'ui', 'src', 'orbit-api.d.ts'), 'utf8');
  const yml = readFileSync(join(root, 'electron-builder.yml'), 'utf8');

  it('el instalador asocia .orbit', () => {
    expect(yml).toMatch(/fileAssociations:\s*\n\s*- ext: orbit/);
  });

  it('el main lee el argv al arrancar y en second-instance, y valida antes de autorizar', () => {
    expect(main).toContain('orbitPathFromArgv(process.argv, process.cwd())');
    expect(main).toContain('orbitPathFromArgv(argv, workingDirectory)');
    const accept = main.slice(main.indexOf('async function acceptLaunchPath'), main.indexOf('// ─── Diálogos de archivo'));
    expect(accept.indexOf('isFile()')).toBeLessThan(accept.indexOf('grantedWritePaths.add(path)'));
    expect(accept).toContain('rememberRecent(path)');
  });

  it('preload y orbit-api.d.ts exponen lo mismo', () => {
    for (const src of [preload, api]) {
      expect(src).toContain('takeLaunchPath(): Promise<string | null>;');
      expect(src).toContain('onOpenRequest(cb: (path: string) => void): () => void;');
    }
    expect(preload).toContain("ipcRenderer.invoke('project:take-launch-path')");
    expect(preload).toContain("ipcRenderer.on('project:open-request', listener)");
    expect(main).toContain("send('project:open-request', path)");
  });
});
