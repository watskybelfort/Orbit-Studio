/**
 * Lo que la web dice del proyecto, leído de donde ya está escrito: el
 * `package.json` de la raíz. Ni una dirección copiada a mano.
 */

import paquete from '../../../../package.json';

/** El código, en abierto. */
export const REPOSITORIO: string = paquete.homepage;

/** Dónde se baja hoy el instalador: la última versión publicada. */
export const DESCARGA = `${REPOSITORIO}/releases/latest`;

export const LICENCIA: string = paquete.license;
