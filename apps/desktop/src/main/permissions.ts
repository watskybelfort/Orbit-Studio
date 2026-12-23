/**
 * Permisos de la página. La app es código propio servido desde file://, pero un
 * renderer comprometido (plugin, proyecto manipulado) podría pedir cámara,
 * geolocalización, etc. Se deniega TODO y se permite solo lo que la app usa:
 *
 * - `media`: el micrófono, para grabar tomas.
 * - `clipboard-sanitized-write`: ESCRIBIR texto en el portapapeles tras un clic.
 *   Es lo que piden los botones de copiar (el error de una ventana, el código de
 *   la sala, las invitaciones, Acerca de). Leerlo —`clipboard-read`— sigue
 *   denegado: ahí puede haber una contraseña.
 */
const ALLOWED = new Set(['media', 'clipboard-sanitized-write']);

export function isAllowedPermission(permission: string): boolean {
  return ALLOWED.has(permission);
}
