/**
 * El cursor de reproducción del Piano Roll, en su propia capa
 * (`pr-canvas-overlay`, ver `editors/canvas/playhead-layer.ts`).
 *
 * El Piano Roll edita UN patrón, así que su cursor solo tiene sentido en modo
 * PAT y sonando: en SONG la posición es la del arreglo, no la del patrón, y
 * antes el bucle repintaba igualmente el lienzo entero en cada fotograma sin
 * nada que mover. El cursor da la vuelta con el patrón (`posición % largo`),
 * como siempre.
 */

/** ¿Se ve el cursor? Solo sonando en modo PAT. */
export function pianoRollPlayheadVisible(playing: boolean, playMode: string): boolean {
  return playing && playMode === 'pattern';
}

/**
 * Beat del patrón donde está el cursor: la posición del transporte vuelta a
 * empezar en cada pasada del patrón (con un largo mínimo de 1 beat, como antes).
 */
export function pianoRollPlayheadBeat(positionBeats: number, patternLength: number): number {
  return positionBeats % Math.max(1, patternLength);
}

/**
 * Lo que hace el bucle de reproducción en un fotograma: mover solo la capa
 * del cursor, o repintar el lienzo entero si su búfer quedó viejo (la ventana
 * pasó a otra pantalla con otro dpr). Las notas que llegan grabando entran
 * por el store y repintan por sus dependencias, no por este bucle.
 */
export function pianoRollFrameWork(backingStale: boolean): 'full' | 'playhead' {
  return backingStale ? 'full' : 'playhead';
}
