/**
 * Menú de la app sin recargar ni DevTools (auditoría 05-H1).
 *
 *  1. Windows/Linux: sin menú. macOS: solo app + Edición, sin roles prohibidos.
 *  2. DevTools solo en desarrollo, con F12 o Ctrl/Cmd+Shift+I.
 *  3. El main fija el menú ANTES de crear la ventana y quita el de las hijas.
 */

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FORBIDDEN_MENU_ROLES, appMenuTemplate, isDevToolsShortcut, type MenuItemSpec } from '../src/main/app-menu';

function roles(items: MenuItemSpec[]): string[] {
  return items.flatMap((i) => [...(i.role ? [i.role] : []), ...roles(i.submenu ?? [])]);
}

const key = (k: string, mods: Partial<{ control: boolean; shift: boolean; alt: boolean; meta: boolean }> = {}) => ({
  type: 'keyDown',
  key: k,
  control: false,
  shift: false,
  alt: false,
  meta: false,
  ...mods,
});

describe('appMenuTemplate', () => {
  it('Windows y Linux no llevan menú', () => {
    expect(appMenuTemplate('win32')).toBeNull();
    expect(appMenuTemplate('linux')).toBeNull();
  });

  it('macOS lleva Edición (copiar/pegar) y ningún rol prohibido', () => {
    const menu = appMenuTemplate('darwin');
    expect(menu).not.toBeNull();
    const all = roles(menu!);
    expect(all).toEqual(expect.arrayContaining(['copy', 'paste', 'undo', 'quit']));
    for (const r of all) expect(FORBIDDEN_MENU_ROLES.has(r)).toBe(false);
  });
});

describe('isDevToolsShortcut', () => {
  it('en desarrollo, F12 y Ctrl+Shift+I abren DevTools', () => {
    expect(isDevToolsShortcut(key('F12'), true)).toBe(true);
    expect(isDevToolsShortcut(key('I', { control: true, shift: true }), true)).toBe(true);
    expect(isDevToolsShortcut(key('i', { meta: true, shift: true }), true)).toBe(true);
  });

  it('empaquetada, ninguna tecla abre DevTools', () => {
    expect(isDevToolsShortcut(key('F12'), false)).toBe(false);
    expect(isDevToolsShortcut(key('I', { control: true, shift: true }), false)).toBe(false);
  });

  it('Ctrl+R, Ctrl+I y keyUp no cuentan', () => {
    expect(isDevToolsShortcut(key('r', { control: true }), true)).toBe(false);
    expect(isDevToolsShortcut(key('i', { control: true }), true)).toBe(false);
    expect(isDevToolsShortcut({ ...key('F12'), type: 'keyUp' }, true)).toBe(false);
  });
});

describe('cableado en el main', () => {
  const src = readFileSync(join(__dirname, '..', 'src', 'main', 'index.ts'), 'utf8');

  it('fija el menú de la app antes de crear la primera ventana', () => {
    const ready = src.slice(src.indexOf('app.whenReady().then('));
    const setMenu = ready.indexOf('Menu.setApplicationMenu(');
    expect(setMenu).toBeGreaterThan(-1);
    expect(setMenu).toBeLessThan(ready.indexOf('createWindow()'));
  });

  it('las ventanas desacopladas no tienen barra de menú', () => {
    const adopt = src.slice(src.indexOf('function adoptDetachedWindow'), src.indexOf('function allDetachedBoundsPatch'));
    expect(adopt).toContain('child.removeMenu()');
  });

  it('DevTools se abre solo por isDevToolsShortcut con !app.isPackaged', () => {
    const toggles = src.match(/toggleDevTools\(\)/g) ?? [];
    const guarded = src.match(/isDevToolsShortcut\(input, !app\.isPackaged\)/g) ?? [];
    expect(toggles.length).toBeGreaterThan(0);
    expect(guarded.length).toBe(toggles.length);
    expect(src).not.toMatch(/openDevTools\(/);
  });
});
