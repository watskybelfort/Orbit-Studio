/**
 * Por qué no se pudo guardar un archivo, dicho para quien lo guarda.
 *
 * Los fallos del disco llegan del main como «Error invoking remote method
 * 'project:save': Error: EPERM: operation not permitted, rename …»: en inglés,
 * con rutas internas y sin decir qué hacer.
 *
 * Puro, sin store ni avisos: `test/save-problem.test.ts`.
 */

import { tr } from '@orbit/core';

/** `name` es el archivo que se intentó escribir, si se sabe. */
export function saveProblem(err: unknown, name: string | null): string {
  const message = (err instanceof Error ? err.message : '').replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
  const failed = name
    ? tr(`No se pudo guardar «${name}»`, `Couldn’t save “${name}”`)
    : tr('No se pudo guardar el proyecto', 'Couldn’t save the project');
  switch (/^(E[A-Z]+): /.exec(message)?.[1]) {
    // Sin código, el motivo ya está escrito para leerse.
    case undefined:
      return message || `${failed}.`;
    case 'EPERM':
    case 'EACCES':
    case 'EROFS':
      return failed + tr(
        ': es de solo lectura, o la carpeta no deja escribir. Tus cambios siguen aquí: guárdalos con otro nombre o en otra carpeta.',
        ': it’s read-only, or the folder doesn’t allow writing. Your changes are still here: save them under another name or in another folder.',
      );
    case 'EBUSY':
      return failed + tr(
        ': otro programa lo está usando. Ciérralo y vuelve a guardar, o guárdalo con otro nombre.',
        ': another program is using it. Close it and save again, or save under another name.',
      );
    case 'ENOSPC':
      return failed + tr(
        ': no queda sitio en el disco. Libera espacio o guárdalo en otro.',
        ': the disk is full. Free up some space or save to another one.',
      );
    case 'ENOENT':
    case 'ENOTDIR':
      return failed + tr(
        ': su carpeta ya no está. Conecta el disco si lo quitaste, o guárdalo en otra.',
        ': its folder is gone. Reconnect the disk if you removed it, or save to another folder.',
      );
    default:
      return failed + tr('. Prueba a guardarlo con otro nombre o en otra carpeta.', '. Try saving under another name or in another folder.');
  }
}
