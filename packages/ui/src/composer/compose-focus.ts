/**
 * Qué mueve la app cuando un beat acaba de montarse, y qué no (V24-01).
 *
 * Con el transporte parado, el beat queda delante y listo para sonar: su patrón
 * y su canal abiertos, modo Canción y el cursor donde empieza. Si algo está
 * sonando o se está grabando, manda lo que se oye: no se le cambia el modo ni el
 * cursor a nadie.
 */

export interface ComposeSituation {
  playing: boolean;
  /** Una toma en marcha, de micro o de teclado (también su cuenta atrás). */
  recording: boolean;
  playMode: 'pattern' | 'song';
  /** En modo Patrón, el que suena sigue ahí (componer en blanco se lleva el «Patrón 1»). */
  soundingPatternAlive: boolean;
  loopRegion: { start: number; end: number } | null;
}

export interface ComposeReaction {
  /** Abrir el patrón y el canal del beat en el rack y el Piano Roll. */
  show: boolean;
  /** Dejar el Play listo en modo Canción, desde el principio del beat. */
  cue: boolean;
  /** Quitar la región marcada: con el beat fuera, el Play saltaría a ella. */
  dropLoop: boolean;
}

export function reactToBeat(now: ComposeSituation, startBeat: number): ComposeReaction {
  // Lo que se toca con el teclado cae en el patrón abierto al parar: cambiarlo
  // a media toma la mandaría a otro sitio.
  if (now.recording) return { show: false, cue: false, dropLoop: false };
  if (now.playing) {
    // En modo Patrón, el que se ve es el que suena.
    const show = now.playMode === 'song' || !now.soundingPatternAlive;
    return { show, cue: false, dropLoop: false };
  }
  const loop = now.loopRegion;
  return { show: true, cue: true, dropLoop: loop !== null && (startBeat < loop.start || startBeat >= loop.end) };
}
