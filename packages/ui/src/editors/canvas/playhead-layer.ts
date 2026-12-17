/**
 * La capa del cursor de reproducción: qué se repinta en cada fotograma. La
 * usan la Playlist (`pl-canvas-overlay`) y el Piano Roll (`pr-canvas-overlay`).
 *
 * Antes, mientras sonaba la canción, el bucle de `requestAnimationFrame` llamaba
 * al dibujo ENTERO de la Playlist —rejilla, clips, ondas, nombres— solo para
 * mover una raya: ~15 % de un núcleo a 240 Hz con seis pistas MIDI, y mucho más
 * con ochenta clips de audio. El Piano Roll hacía lo mismo, y en modo SONG
 * repintaba todo en cada fotograma sin tener siquiera cursor que mover. Ahora
 * cada editor son dos lienzos apilados (lo que sigue, con la Playlist de
 * ejemplo; el Piano Roll no tiene toma en vivo, así que su bucle solo pinta la
 * capa salvo que el búfer haya quedado viejo):
 *
 * - el de abajo (estático) lleva todo lo que solo cambia cuando cambia algo
 *   —proyecto, scroll, zoom, tamaño, tema, selección, arrastres, picos que
 *   llegan tarde—, y se repinta por esas dependencias, como siempre;
 * - el de arriba (`pl-canvas-overlay`, sin eventos de puntero) lleva el
 *   triángulo del caret y la raya del playhead, y es lo único que pinta el
 *   bucle de reproducción.
 *
 * Con una excepción, que es la que decide `frameWork`: mientras se GRABA la
 * toma en vivo crece en cada fotograma (y es parte de la capa estática: va por
 * debajo de la marca de toma y del rectángulo de selección), así que el bucle
 * vuelve a pintarlo todo, como antes. Y sigue haciéndolo hasta que un dibujo
 * completo ve la toma ya vacía: si el grabador suelta la vista en vivo un poco
 * después de volver a `idle`, ese último dibujo la borra igual.
 *
 * El playhead además se ajusta a la rejilla de píxeles del dispositivo (una
 * raya nítida en vez de una de 1,5 px repartida entre dos o tres columnas con
 * antialias), y la capa solo se repinta cuando esa columna cambia
 * (`playheadSignature`): a 240 Hz y con el zoom normal el cursor avanza menos
 * de un píxel por fotograma, así que la mayoría de fotogramas no tocan nada.
 */

export type FrameWork = 'full' | 'playhead';

/**
 * Qué pinta el bucle de reproducción en este fotograma.
 * @param recPhase fase del grabador (`useRecorderStore`).
 * @param liveShown el último dibujo completo pintó una toma en vivo.
 */
export function frameWork(recPhase: string, liveShown: boolean): FrameWork {
  return recPhase !== 'idle' || liveShown ? 'full' : 'playhead';
}

/** Posición en px CSS alineada a la columna de dispositivo más cercana. */
export function snapToDevice(x: number, scale: number): number {
  return Math.round(x * scale) / scale;
}

/** Grosor del playhead en px CSS: un número entero de píxeles de dispositivo, ≥ 1. */
export function playheadWidth(scale: number): number {
  return Math.max(1, Math.round(1.5 * scale)) / scale;
}

/** Todo lo que cambia lo que se ve en la capa del cursor. */
export interface PlayheadFrame {
  /** `identityOf(canvas)`: un lienzo nuevo (remontado) está vacío. */
  canvas: number;
  /** Tamaño del búfer: redimensionar borra el lienzo. */
  width: number;
  height: number;
  /** Versión del tema: cambia el color. */
  theme: number;
  /** Modo SONG: si no, no hay caret. */
  visible: boolean;
  /** Reproduciendo: además del caret, la raya entera. */
  line: boolean;
  /** Posición del cursor en px CSS (sin ajustar). */
  x: number;
  /** Escala css → búfer (la de `backingSize`). */
  scale: number;
}

/**
 * Firma de la capa del cursor: si no cambia entre dos fotogramas, la capa ya
 * muestra exactamente eso y no hay nada que repintar.
 */
export function playheadSignature(f: PlayheadFrame): string {
  if (!f.visible) return `${f.canvas}|${f.width}x${f.height}|${f.theme}|off`;
  const col = Math.round(f.x * f.scale);
  return `${f.canvas}|${f.width}x${f.height}|${f.theme}|${f.line ? 'line' : 'caret'}|${col}`;
}
