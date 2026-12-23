/**
 * El sitio de una toma cantada. Hoy no hay ninguna, y la sección va con el micro
 * de quien visita. Para ponerla, basta con dejar el archivo aquí al lado, con el
 * nombre `toma` y su extensión (`toma.m4a`, `toma.ogg`…): el botón «Oír una toma»
 * sale solo, y la voz entra en el compás siguiente por el mismo camino que un micro.
 *
 * Qué tiene que ser:
 * - Una voz sola, sin afinar y sin efectos: el afinador lo pone Orbit.
 * - Cantada sobre el beat de la portada: 140 BPM, Fa menor. De 4 a 8 compases,
 *   que son de 6,9 a 13,7 segundos, y empezando justo en el primer tiempo.
 * - Desafinada de verdad en alguna nota: si no, no hay nada que oír.
 * - Mono, con el pico a −6 dBFS, y menos de 200 KB.
 * - Con permiso de quien canta para publicarla en una web de código abierto.
 */

const archivos = import.meta.glob<string>('./toma.{m4a,ogg,mp3,flac,wav}', { query: '?url', import: 'default', eager: true });

/** Dónde está la toma, si la hay. */
export const TOMA: string | null = Object.values(archivos)[0] ?? null;
