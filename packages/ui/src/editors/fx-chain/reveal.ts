/**
 * Cuánto hay que desplazar una columna para que algo que acaba de abrirse se
 * vea entero. Si no cabe, manda su principio: es la fila que se pulsó.
 *
 * No se usa `scrollIntoView` porque mueve TODOS los contenedores de encima,
 * también los que llevan `overflow: hidden`: con el Mixer medio fuera de la
 * pantalla arrastraría el escritorio entero.
 */
export function revealDelta(item: { top: number; bottom: number }, column: { top: number; bottom: number }): number {
  const above = item.top - column.top;
  if (above < 0) return above;
  const below = item.bottom - column.bottom;
  return below > 0 ? Math.min(below, above) : 0;
}
