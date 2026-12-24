// Compila el instalador con `makensis.exe`, sin pasar por su `makensis.cmd`.
//
// Con NSIS 3.12, electron-builder llama a un `.cmd`, y por esa consola las comillas de
// `OutFile "C:\…"` llegan rotas desde cross-spawn 7.1.2 («unterminated string»). Esa versión
// cierra tres fallos de inyección al lanzar un `.cmd`, así que no se vuelve atrás: se quita el
// `.cmd`, que solo dice dónde está NSIS y llama al `.exe` de al lado.
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, join } from 'node:path';

/** Lo que haría el `.cmd`: el programa y dónde está NSIS. Lo que no es ese `.cmd`, igual. */
export function sinCmd(makensis, existe = existsSync) {
  if (basename(makensis.path).toLowerCase() !== 'makensis.cmd') return makensis;
  const nsis = join(dirname(makensis.path), 'windows');
  const exe = join(nsis, 'makensis.exe');
  if (!existe(exe)) throw new Error(`no está ${exe}: electron-builder cambió su NSIS, revisa tools/instalador/nsis-directo.mjs`);
  return { path: exe, env: { ...makensis.env, NSISDIR: nsis } };
}

/** Lo cambia en electron-builder para lo que quede de proceso. */
export function nsisDirecto() {
  const windows = createRequire(import.meta.url)('app-builder-lib/out/toolsets/windows.js');
  const original = windows.getMakeNsisPath;
  if (typeof original !== 'function') throw new Error('electron-builder ya no elige NSIS donde se esperaba: revisa tools/instalador/nsis-directo.mjs');
  if (original.directo) return;
  windows.getMakeNsisPath = Object.assign(async (...a) => sinCmd(await original(...a)), { directo: true });
}
