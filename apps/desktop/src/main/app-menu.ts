/**
 * Menú de la aplicación y atajos de depuración (auditoría 05-H1).
 *
 * Sin menú propio, Electron instala el suyo —en inglés— con `Ctrl+R` (recargar),
 * `Ctrl+Shift+R`, `Ctrl+Shift+I` (DevTools), zoom, `Ctrl+W`… La barra no se ve
 * (`titleBarStyle: 'hidden'`), pero los atajos funcionan: un Ctrl+R a mitad de
 * sesión recargaba el renderer, cortaba la grabación y tiraba todo lo que hubiera
 * desde el último autoguardado, sin pasar por la guardia de cierre. En las
 * ventanas desacopladas, además, Alt sacaba «File Edit View Window Help».
 *
 * Regla:
 *  - Windows y Linux: SIN menú (`null`). Copiar/pegar/deshacer en los campos de
 *    texto no dependen del menú en esas plataformas: los atiende Chromium.
 *  - macOS: ahí copiar/pegar SÍ salen de los roles del menú, así que va uno
 *    mínimo con el menú de la app y Edición; nada de recargar ni DevTools.
 *  - DevTools solo en desarrollo (`!app.isPackaged`), con F12 o Ctrl+Shift+I,
 *    atendidos a mano en `before-input-event`.
 *
 * Módulo puro (sin importar Electron) para probarlo en Vitest.
 */

/** Lo que hace falta de una entrada de `MenuItemConstructorOptions`. */
export interface MenuItemSpec {
  role?: string;
  type?: 'separator';
  submenu?: MenuItemSpec[];
}

/**
 * Plantilla del menú de la app, o `null` si no debe haber menú. Nunca lleva
 * `reload`, `forceReload` ni `toggleDevTools`, empaquetada o no: recargar el
 * renderer pierde trabajo, y DevTools en desarrollo va por `isDevToolsShortcut`.
 */
export function appMenuTemplate(platform: string): MenuItemSpec[] | null {
  if (platform !== 'darwin') return null;
  return [
    {
      role: 'appMenu',
      submenu: [{ role: 'about' }, { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { role: 'quit' }],
    },
    {
      role: 'editMenu',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
  ];
}

/** Roles que nunca deben aparecer en el menú de Orbit. */
export const FORBIDDEN_MENU_ROLES: ReadonlySet<string> = new Set([
  'reload',
  'forceReload',
  'toggleDevTools',
  'viewMenu',
  'windowMenu',
  'close',
]);

/** La parte de `Electron.Input` que mira el atajo. */
export interface KeyInput {
  type: string;
  key: string;
  control: boolean;
  shift: boolean;
  alt: boolean;
  meta: boolean;
}

/**
 * ¿Es el atajo de DevTools? Solo cuenta en desarrollo: empaquetada, ninguna
 * tecla abre las herramientas (lo comprueba el llamador con `devMode`).
 */
export function isDevToolsShortcut(input: KeyInput, devMode: boolean): boolean {
  if (!devMode || input.type !== 'keyDown') return false;
  if (input.key === 'F12' && !input.control && !input.alt && !input.meta) return true;
  const mod = input.control || input.meta;
  return mod && input.shift && !input.alt && input.key.toLowerCase() === 'i';
}
