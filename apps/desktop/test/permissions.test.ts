import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { isAllowedPermission } from '../src/main/permissions';

describe('permisos de la página', () => {
  it('los botones de copiar pueden escribir en el portapapeles', () => {
    // Denegado, `navigator.clipboard.writeText` se rechaza y «Copiar» no hace
    // nada ni dice nada: así estuvieron todos desde que se cerró el resto.
    expect(isAllowedPermission('clipboard-sanitized-write')).toBe(true);
  });

  it('un arrastre puede esconder el puntero; una instancia de pruebas sin ventana, no', () => {
    expect(isAllowedPermission('pointerLock')).toBe(true);
    // Ahí el puntero que se movería es el de quien está trabajando en el equipo.
    expect(isAllowedPermission('pointerLock', true)).toBe(false);
    expect(isAllowedPermission('media', true)).toBe(true);
  });

  it('el micrófono sí; leer el portapapeles y lo demás, no', () => {
    expect(isAllowedPermission('media')).toBe(true);
    for (const other of ['clipboard-read', 'geolocation', 'notifications', 'openExternal', 'fullscreen', 'hid', 'serial', 'usb']) {
      expect(isAllowedPermission(other), other).toBe(false);
    }
  });

  it('el main decide con esta lista, al pedir y al comprobar', () => {
    const main = readFileSync(new URL('../src/main/index.ts', import.meta.url), 'utf8');
    const decide = /isAllowedPermission\(permission, qa\.offscreen !== null\)/.source;
    expect(main).toMatch(new RegExp(`setPermissionRequestHandler\\(\\(_wc, permission, callback\\) => \\{\\s*callback\\(${decide}\\);`));
    expect(main).toMatch(new RegExp(`setPermissionCheckHandler\\(\\(_wc, permission\\) => ${decide}\\);`));
  });
});
