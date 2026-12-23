/**
 * Renderer caído o colgado (auditoría 05-H2).
 *
 *  1. La regla anti-bucle: 3 caídas en 60 s → solo «Cerrar»; pasada la ventana,
 *     vuelve a ofrecerse «Recargar».
 *  2. `clean-exit` y la salida de la app no son caídas que avisar.
 *  3. El main escucha `render-process-gone` y `unresponsive`, con caja
 *     asíncrona, y la recarga de un renderer colgado lo mata antes.
 *
 * Medido además en Electron 43.7.7 con un script fuera del repo:
 * `forcefullyCrashRenderer()` da `reason: 'crashed'`, `reload()` después lo
 * resucita (`isCrashed()` = false y el DOM vuelve), y una `showMessageBox` con
 * `signal` abortado se resuelve con su `cancelId`.
 */

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CRASH_LOOP_MAX, CRASH_LOOP_WINDOW_MS, createCrashLoopGuard, needsCrashPrompt } from '../src/main/renderer-recovery';

describe('createCrashLoopGuard', () => {
  it('ofrece recargar hasta la tercera caída seguida', () => {
    let t = 0;
    const guard = createCrashLoopGuard(() => t);
    const offers = [];
    for (let i = 0; i < CRASH_LOOP_MAX; i++) {
      offers.push(guard.record());
      t += 1000;
    }
    expect(offers).toEqual(['reload-or-close', 'reload-or-close', 'close-only']);
  });

  it('las caídas viejas caducan', () => {
    let t = 0;
    const guard = createCrashLoopGuard(() => t);
    guard.record();
    guard.record();
    t += CRASH_LOOP_WINDOW_MS + 1;
    expect(guard.record()).toBe('reload-or-close');
  });
});

describe('needsCrashPrompt', () => {
  it('avisa de caídas, no de cierres limpios ni al salir', () => {
    expect(needsCrashPrompt('crashed', false)).toBe(true);
    expect(needsCrashPrompt('oom', false)).toBe(true);
    expect(needsCrashPrompt('killed', false)).toBe(true);
    expect(needsCrashPrompt('clean-exit', false)).toBe(false);
    expect(needsCrashPrompt('crashed', true)).toBe(false);
  });
});

describe('cableado en el main', () => {
  const src = readFileSync(join(__dirname, '..', 'src', 'main', 'index.ts'), 'utf8');
  const create = src.slice(src.indexOf('function createWindow('), src.indexOf('// ─── Puente Claude'));

  it('la ventana principal atiende caída y cuelgue con cajas asíncronas', () => {
    expect(create).toMatch(/needsCrashPrompt\(details\.reason, appQuitting\)/);
    expect(create).toContain("win.on('unresponsive'");
    expect(create).toContain("win.once('responsive'");
    expect(create).toContain('win.webContents.reload()');
  });

  it('recargar un renderer colgado lo mata primero, sin avisar de esa caída', () => {
    const hang = create.slice(create.indexOf("win.on('unresponsive'"));
    const kill = hang.indexOf('forcefullyCrashRenderer()');
    expect(hang.indexOf('expectingKill = true')).toBeLessThan(kill);
    expect(kill).toBeLessThan(hang.indexOf('win.webContents.reload()'));
  });

  it('salir de la app marca appQuitting', () => {
    expect(src).toMatch(/app\.on\('before-quit', \(event\) => \{\s*appQuitting = true;/);
    // Cancelar el cierre deja la app trabajando: los avisos de caída vuelven y la red no se apaga.
    expect(src).toMatch(/e\.preventDefault\(\);\s*appQuitting = false;/);
    expect(src).toMatch(/app\.on\('will-quit', \(\) => \{[^}]*stopDiscovery\(\);/);
  });
});
