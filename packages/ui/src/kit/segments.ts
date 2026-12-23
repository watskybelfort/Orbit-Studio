/** El teclado de un control segmentado, sin DOM: el de un grupo de radio o de pestañas. */

/**
 * A qué celda lleva una tecla. Las flechas dan la vuelta y se saltan las apagadas;
 * Inicio y Fin van a la primera y a la última que se puedan elegir. `null` si la
 * tecla no es suya o no hay adónde ir.
 */
export function nextSegment(key: string, from: number, enabled: readonly boolean[]): number | null {
  const open = enabled.flatMap((ok, i) => (ok ? [i] : []));
  if (open.length === 0) return null;
  switch (key) {
    case 'ArrowRight':
    case 'ArrowDown':
      return open.find((i) => i > from) ?? open[0]!;
    case 'ArrowLeft':
    case 'ArrowUp':
      return open.filter((i) => i < from).at(-1) ?? open.at(-1)!;
    case 'Home':
      return open[0]!;
    case 'End':
      return open.at(-1)!;
    default:
      return null;
  }
}

/** La celda a la que llega Tab: la elegida o, si no hay o está apagada, la primera que se pueda. */
export function tabStop(selected: number, enabled: readonly boolean[]): number {
  return enabled[selected] ? selected : enabled.indexOf(true);
}
