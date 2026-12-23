// Quita el permiso de ejecución a lo que haya, y a lo que aparezca, dentro de una
// carpeta temporal: un instalador de prueba instalaría una app de mentira encima
// de la buena. Leer, copiar y borrar siguen igual.
import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';

/** Solo las que hacen estos guiones, colgando directamente de la temporal: los carriles también viven ahí. */
export function esDeLaTemporal(carpeta) {
  const r = relative(realpathSync.native(tmpdir()), realpathSync.native(carpeta));
  return /^orbit-(instalador|publicar)-[^\\/]+$/.test(r);
}

export function sinEjecutar(carpeta) {
  if (process.platform !== 'win32') return;
  if (!esDeLaTemporal(carpeta)) throw new Error('solo carpetas de prueba dentro de la temporal');
  // *S-1-1-0 es «Todos», en cualquier idioma. (IO): para lo de dentro, no para entrar en la carpeta.
  execFileSync(join(process.env.SystemRoot, 'System32', 'icacls.exe'), [carpeta, '/deny', '*S-1-1-0:(OI)(IO)(X)', '/Q'], { windowsHide: true, stdio: 'ignore' });
}
