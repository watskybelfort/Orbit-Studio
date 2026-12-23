/**
 * La clave PÚBLICA con la que Orbit comprueba sus actualizaciones (INS-04).
 *
 * Vacía = Orbit no se actualiza solo: avisa de que hay versión nueva y lleva a la
 * página, como siempre. La pareja la crea quien publica, fuera del repo, y aquí se
 * pega solo la pública (SPKI en base64). Los pasos, en docs/FIRMA.md.
 *
 * Si algún día se cambia, las versiones ya instaladas dejan de aceptar las nuevas:
 * hay que publicar una firmada con la clave vieja que traiga la nueva dentro.
 */
export const UPDATE_PUBLIC_KEY = '';
