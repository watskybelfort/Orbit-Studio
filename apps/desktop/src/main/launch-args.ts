/**
 * El `.orbit` con el que se lanza la app (auditoría 05-H13).
 *
 * Con la asociación de archivo (electron-builder.yml → fileAssociations),
 * Windows arranca `Orbit Studio.exe "C:\…\beat.orbit"`. Si Orbit ya está
 * abierto, la instancia nueva no llega a arrancar (instancia única): su `argv`
 * y su carpeta de trabajo le llegan a la primera por `second-instance`. En los
 * dos casos hay que sacar de ahí la ruta del proyecto.
 *
 * Módulo puro: se queda con el ÚLTIMO argumento que termine en `.orbit` y no
 * sea una opción (`--loquesea`); los argumentos de Chromium y de Electron
 * (`--allow-file-access-from-files`, la ruta del exe, `.` en desarrollo) nunca
 * terminan en `.orbit`. La ruta relativa se resuelve contra la carpeta de
 * trabajo de QUIEN lanzó (la de la segunda instancia, no la de la primera).
 */

import { posix, win32 } from 'node:path';

export const PROJECT_EXTENSION = '.orbit';

export function orbitPathFromArgv(argv: readonly string[], cwd: string, platform: string = process.platform): string | null {
  for (let i = argv.length - 1; i >= 1; i--) {
    const arg = argv[i]!.trim().replace(/^"(.*)"$/, '$1');
    if (arg === '' || arg.startsWith('-')) continue;
    if (!arg.toLowerCase().endsWith(PROJECT_EXTENSION)) continue;
    const path = platform === 'win32' ? win32 : posix;
    return path.isAbsolute(arg) ? path.resolve(arg) : path.resolve(cwd, arg);
  }
  return null;
}
