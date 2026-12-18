/**
 * Registro persistente del main (auditoría 05-H15), contra una carpeta
 * temporal real.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createMainLog, formatLine, redactHome } from '../src/main/main-log';

let dir = '';
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'orbit-log-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('redactHome', () => {
  it('quita la carpeta del usuario con cualquier separador y mayúsculas', () => {
    const home = 'C:\\Users\\Pepe';
    expect(redactHome('falló C:\\Users\\Pepe\\Music\\x.wav', home)).toBe('falló ~\\Music\\x.wav');
    expect(redactHome('en c:/users/pepe/Desktop', home)).toBe('en ~/Desktop');
    expect(redactHome('sin ruta', home)).toBe('sin ruta');
  });
});

describe('formatLine', () => {
  it('fecha ISO, nivel y el stack de los errores', () => {
    const line = formatLine('error', ['boom', new Error('x')], new Date('2026-12-17T10:00:00Z'), '');
    expect(line.startsWith('2026-12-17T10:00:00.000Z ERROR boom Error: x')).toBe(true);
    expect(line.endsWith('\n')).toBe(true);
  });
});

describe('createMainLog', () => {
  it('escribe en logs/main.log', () => {
    const log = createMainLog({ dir: () => join(dir, 'logs'), home: dir });
    log.write('warn', 'aviso en', join(dir, 'secreto'));
    const text = readFileSync(join(dir, 'logs', 'main.log'), 'utf8');
    expect(text).toContain('WARN aviso en ~');
    expect(text).not.toContain(dir);
  });

  it('rota al pasar del tope y no guarda más de `keep` archivos viejos', () => {
    const log = createMainLog({ dir: () => dir, home: '', maxBytes: 200, keep: 2 });
    for (let i = 0; i < 40; i++) log.write('info', `línea ${i} `.padEnd(60, '·'));
    expect(existsSync(join(dir, 'main.log'))).toBe(true);
    expect(existsSync(join(dir, 'main.1.log'))).toBe(true);
    expect(existsSync(join(dir, 'main.2.log'))).toBe(true);
    expect(existsSync(join(dir, 'main.3.log'))).toBe(false);
    for (const f of ['main.log', 'main.1.log', 'main.2.log']) {
      expect(readFileSync(join(dir, f)).byteLength).toBeLessThanOrEqual(200);
    }
    expect(readFileSync(join(dir, 'main.log'), 'utf8')).toContain('línea 39');
  });

  it('si no se puede escribir, se calla', () => {
    const log = createMainLog({ dir: () => join(dir, 'no\0valida'), home: '' });
    expect(() => log.write('error', 'x')).not.toThrow();
  });
});

describe('cableado en el main', () => {
  const src = readFileSync(join(__dirname, '..', 'src', 'main', 'index.ts'), 'utf8');
  it('recoge excepciones, promesas rechazadas y procesos caídos', () => {
    expect(src).toContain("process.on('uncaughtException'");
    expect(src).toContain("process.on('unhandledRejection'");
    expect(src).toContain("app.on('child-process-gone'");
    expect(src).toMatch(/mainLog\.write\('error', '\[renderer\] render-process-gone'/);
    expect(src).toContain("ipcMain.handle('app:open-logs'");
  });
});
