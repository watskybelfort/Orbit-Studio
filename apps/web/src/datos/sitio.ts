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

/**
 * Dónde va a vivir la web. El dominio está sin decidir, así que se dice al
 * construirla: `ORBIT_WEB_ORIGEN=https://… npm run web:build`. Sin él, las
 * direcciones completas apuntan a este equipo y las páginas piden a los
 * buscadores que no las guarden: una copia de prueba no compite con la buena.
 */
export function leerOrigen(pedido: string | undefined): { origen: string; publica: boolean } {
  if (!pedido) return { origen: 'http://127.0.0.1:5191', publica: false };
  const url = new URL(pedido);
  // Sin cifrar, el navegador no da ni el motor ni el micrófono.
  if (url.protocol !== 'https:') throw new Error(`ORBIT_WEB_ORIGEN tiene que empezar por https:// y es ${pedido}`);
  return { origen: url.origin, publica: true };
}

export const { origen: ORIGEN, publica: PUBLICA } = leerOrigen(process.env.ORBIT_WEB_ORIGEN);
