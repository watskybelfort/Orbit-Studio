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
 * - `pointerLock`: esconder el puntero mientras se arrastra una perilla o un
 *   fader. Lo piden solo ellos (`ui/widgets/drag-gesture.ts`), con el botón
 *   pulsado, y lo devuelven al soltar; Esc y cambiar de ventana también lo
 *   sueltan. Denegado, se arrastra con el puntero a la vista.
 */
const ALLOWED = new Set(['media', 'clipboard-sanitized-write', 'pointerLock']);

/**
 * `offscreen`: una instancia de pruebas sin ventana (`qa-instance.ts`). Esa no
 * toca el puntero: es el de quien está usando el equipo.
 */
export function isAllowedPermission(permission: string, offscreen = false): boolean {
  return ALLOWED.has(permission) && !(offscreen && permission === 'pointerLock');
}
