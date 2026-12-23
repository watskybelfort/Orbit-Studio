/**
 * Lo que la web dice del proyecto, leído de donde ya está escrito: el
 * `package.json` de la raíz. Ni una dirección copiada a mano.
 */

import paquete from '../../../../package.json';
import type { Idioma } from './rutas';
import release from './release.json';

/** El código, en abierto. */
export const REPOSITORIO: string = paquete.homepage;

/** El instalador que se baja hoy: la última versión publicada. Lo escribe `npm run web:release`. */
export const DESCARGA = release;

/** Todas las versiones, con lo que trae cada una. */
export const VERSIONES = `${REPOSITORIO}/releases`;

/** Los datos del instalador dentro de una frase: `{version}`, `{fecha}` y `{peso}`, en MB de mil en mil, como los cuenta quien vende el disco. */
export function conDescarga(texto: string, idioma: Idioma): string {
  const fecha = new Intl.DateTimeFormat(idioma, { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(DESCARGA.fecha));
  const datos: Record<string, string> = { version: DESCARGA.version, fecha, peso: String(Math.round(DESCARGA.bytes / 1e6)) };
  return texto.replace(/\{(\w+)\}/g, (_, cual: string) => datos[cual]!).replaceAll(' MB', '\u00a0MB');
}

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
