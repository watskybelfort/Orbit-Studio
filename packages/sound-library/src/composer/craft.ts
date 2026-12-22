/**
 * El oficio de cada género: el vocabulario con el que se escriben frases, no
 * notas sueltas. `genres.ts` dice dónde caen los golpes y con qué suena; esto
 * dice cómo se dice algo con ello: células rítmicas de melodía, respuestas,
 * acompañamientos, líneas de bajo y dónde van los redobles.
 *
 * Son principios del género (3+3+2, silencio para la voz, redoble que lleva a
 * la caja, glide que cierra la frase), no transcripciones de ningún tema.
 *
 * Techno y rave no tienen entrada: su huella está acordada y siguen con el
 * motor de patrones de siempre, nota por nota.
 *
 * Un compás son 16 caracteres. En melodía, `x` ataca y `.` calla. En acordes,
 * `X` toca el acorde, `a` solo las voces de arriba, `b` solo la grave, `P` el
 * acorde del compás SIGUIENTE (adelantado) y `-` mantiene. En el bajo, `R`
 * raíz, `5` quinta, `8` octava y `n` nota de paso hacia el siguiente acorde.
 */

import type { ComposerGenre } from './genres';

export interface MelodyCraft {
  /**
   * `frase`: motivo cantable de dos compases con pregunta y respuesta.
   * `arpegio`: notas del acorde en una figura rítmica. `obstinato`: célula de
   * un compás de dos o tres alturas que hipnotiza.
   */
  kind: 'frase' | 'arpegio' | 'obstinato';
  /** Primer compás del motivo: la cabeza, lo que se reconoce. */
  heads: string[];
  /** Segundo compás: la cola, que cambia entre pregunta y respuesta. */
  tails: string[];
  /** Colas de cierre: pocas notas y aire. */
  closes: string[];
  /** 0..1: cuánto se ligan las notas (1 = hasta la siguiente). */
  legato: number;
}

export interface GenreCraft {
  dominant: number;
  turnaround: number;
  ninths: number;
  melody: MelodyCraft;
  /** Acompañamientos [compases 1-3, compás 4 de la frase]. */
  comps: [string, string][];
  /** En el verso, con sitio para la voz. */
  verseComps: [string, string][];
  /** Líneas del bajo `sub` [compases 1-3, compás 4]; los demás estilos se guían por el bombo. */
  bassLines?: [string, string][];
  /** Pasos del compás a los que lleva un redoble de hats (la caja; 16 = el compás siguiente). */
  rollTargets: number[];
  /** Los hats del preset van planos: se les pone el acento métrico. */
  accentHats: boolean;
}

const TRAP: GenreCraft = {
  dominant: 0.35,
  turnaround: 0.15,
  ninths: 0.25,
  melody: {
    kind: 'frase',
    heads: [
      'x..x..x...x.....', 'x...x.x...x.....', 'x.....x...x.x...', 'x.x...x.x.......', 'x..x..x..x..x...',
      'x.....x.x...x...', '..x.x.x...x.....', 'x...x...x.x.....', 'x..x....x..x....', 'x.x.x.....x.....',
      'x.....x..x..x...', 'x...x..x..x.....', 'x..x..x.....x.x.', '....x.x.x...x...',
    ],
    tails: [
      'x.....x.........', 'x..x..x.........', 'x...x...........', '..x...x.........', 'x.x...x.........',
      'x.....x...x.....', 'x..x....x.......', '..x.x...x.......', 'x...x.x.........',
    ],
    closes: ['x...............', 'x..x............', 'x...x...........', 'x.x.x...........', 'x..x..x.........'],
    legato: 0.85,
  },
  comps: [
    ['X---------------', 'X-----------X---'],
    ['X-------------P-', 'X-----------X-P-'],
    ['X-----------a---', 'X-----X-----a---'],
    ['X-----X---------', 'X-----X-----X---'],
    ['X-------X-------', 'X-------X---a---'],
    ['X-----------b---', 'X-------X-----P-'],
  ],
  verseComps: [
    ['X---------------', 'X---------------'],
    ['X-------------P-', 'X-----------....'],
    ['X-----------....', 'X-----------a---'],
  ],
  rollTargets: [8, 16, 12],
  accentHats: true,
};

const TRAP_DURO: GenreCraft = {
  ...TRAP,
  dominant: 0.2,
  turnaround: 0,
  ninths: 0,
  melody: {
    kind: 'obstinato',
    heads: [
      'x..x..x...x.....', 'x..x..x.....x...', 'x.x...x...x.....', 'x.....x..x..x...', 'x..x....x..x....',
      'x...x..x..x.....', 'x.xx..x...x.....', 'x..x.x..x.......', 'x.....x.x.x.....', '..x..x..x...x...',
      'x.x..x..x.......', 'x...x.x....x....', 'xx....x...x.....', 'x..xx...x.......', '..x.x...x.x.....',
      'x....x..x..x....', 'x.x.x.......x...', 'x...x.....x.x...', '...x..x.x.x.....', 'x..x......x..x..',
      'x....xx...x.....', 'x.x....x..x.....', 'x......x.x..x...', '..xx....x..x....', 'x..x.x....x.....',
    ],
    tails: ['x..x............', 'x..x..x.........', 'x.....x.........', 'x.x.............', '..x..x..........'],
    closes: ['x...............', 'x..x............', 'x.....x.........'],
    legato: 0.55,
  },
  comps: [
    ['X---------------', 'X---------------'],
    ['X---------------', 'X-----------X---'],
    ['X-------X-------', 'X-------X-------'],
  ],
  verseComps: [['X---------------', 'X---------------']],
  accentHats: false,
};

const REGGAETON: GenreCraft = {
  dominant: 0.6,
  turnaround: 0.35,
  ninths: 0,
  melody: {
    kind: 'frase',
    // Todo sobre el tresillo del dembow (3+3+2): la melodía baila con la caja, no encima.
    heads: [
      'x..x..x.x.......', 'x..x..x...x.....', 'x.x.x.x...x.....', 'x..x..x.x..x....', '..x.x.x.x...x...',
      'x...x.x.x.......', 'x..x..x.....x.x.', 'x.x...x.x...x...', '...x..x.x..x..x.', 'x.....x.x..x..x.',
      'x..xx.x.x.......', 'x...x..x..x.....', 'x.xx..x...x.....',
    ],
    tails: [
      'x..x..x.........', 'x..x............', 'x.....x.x.......', 'x...x.x.........', '..x...x.........',
      'x.x...x.........', 'x..x..x.x.......', 'x..x....x.......',
    ],
    closes: ['x..x............', 'x...............', 'x.x...x.........', 'x..x..x.........', 'x...x...........'],
    legato: 0.8,
  },
  comps: [
    ['X-.X-.X-X-.X-.X-', 'X-.X-.X-X-.X-.P-'],
    ['b-.a-.a-b-.a-.a-', 'b-.a-.a-X-.X-.X-'],
    ['X-.X-.X-....X-X-', 'X-.X-.X-X-.X-.X-'],
    ['X-.X-...X-.X-...', 'X-.X-.X-X-.X-.P-'],
    ['..X-..X-..X-..X-', 'X-.X-.X-X-.X-.X-'],
  ],
  verseComps: [
    ['X-....X-X-....X-', 'X-....X-X-....P-'],
    ['b-....a-b-....a-', 'b-....a-........'],
    ['X-.X-...X-......', 'X-.X-...........'],
  ],
  bassLines: [
    ['R...R...R...R...', 'R...R...R..5..n.'],
    ['R..R..R.R..R..5.', 'R..R..R.R..5..n.'],
    ['R.....R.R.....5.', 'R.....R.R..R..n.'],
    ['R..R....R..R..5.', 'R..R....R...R.n.'],
    ['R...R.5.R...R.5.', 'R...R.5.R...n...'],
    ['R.....5.R..R....', 'R.....5.R.....n.'],
  ],
  rollTargets: [16],
  accentHats: true,
};

const REGGAETON_MODERNO: GenreCraft = {
  ...REGGAETON,
  dominant: 0.3,
  turnaround: 0.2,
  ninths: 0.35,
  comps: [
    ['X-.X-.X-X-.X-.X-', 'X-.X-.X-X-.X-.P-'],
    ['b-.a-.a-b-.a-.a-', 'b-.a-.a-b-.a-.P-'],
    ['X----.a-..a-..a-', 'X----.a-..a-..P-'],
    ['b-.a-.a-....a-a-', 'X-.X-.X-X-.X-.P-'],
    ['X-....a-X-....a-', 'X-....a-X-.a-.a-'],
  ],
  accentHats: false,
};

const NEOPERREO: GenreCraft = {
  ...REGGAETON,
  dominant: 0.15,
  turnaround: 0,
  ninths: 0.15,
  melody: {
    kind: 'arpegio',
    heads: [
      'x.x.x.x.x.x.x.x.', 'x..x..x.x..x..x.', 'x.xx.x..x.xx.x..', 'x.x.xx.x.x.xx.x.', 'x..xx.x.x..xx.x.',
      'x.x..x.xx.x..x.x', 'xx.x.xx.xx.x.xx.', 'x..x.xx.x..x.xx.',
    ],
    tails: ['x.x.x.x.x.......', 'x..x..x.x.......', 'x.xx.x..x.......', 'x.x.x.x.........', 'x..xx.x.x.x.....'],
    closes: ['x.x.x...........', 'x..x..x.........', 'x.xx............', 'x..x............'],
    legato: 0.7,
  },
  comps: [
    ['..X...X...X...X.', '..X...X...X.X.X.'],
    ['X..X..X.X..X..X.', 'X..X..X.X..X..P.'],
    ['X..X..X.........', 'X..X..X...X.X...'],
    ['..X..X..X.X.....', '..X..X..X.X..XX.'],
    ['X.....X...X.....', 'X.....X...X..XX.'],
    ['..X...X...X..X..', '..X...X...X...P.'],
  ],
  verseComps: [
    ['..X.......X.....', '..X.......X.....'],
    ['X.....X.........', 'X.....X...X.....'],
    ['......X.......X.', '......X.........'],
  ],
  bassLines: [
    ['R...R...R...R...', 'R...R...R..R..5.'],
    ['R..R..R.R..R..R.', 'R..R..R.R..R..n.'],
    ['R..R..R.R..R..5.', 'R..R..8.R..5..n.'],
    ['R.R...R.R.R...5.', 'R.R...R.R...R.n.'],
    ['R.....R.R..R..5.', 'R.....R.R..R..n.'],
  ],
  rollTargets: [16, 11],
};

const NEOPERREO_OSCURO: GenreCraft = {
  ...NEOPERREO,
  dominant: 0,
  ninths: 0,
  melody: {
    ...TRAP_DURO.melody,
    // El riff de ringtone va sobre el tresillo del dembow, no sobre la síncopa del trap.
    heads: [
      'x..x..x...x.....', 'x..x..x.x.......', 'x..x..x....x....', '...x..x.x..x....', 'x.....x.x..x....',
      'x..x....x..x..x.', 'x.x...x...x.....', 'x..xx.x.........', '..x..x..x..x....', 'x...x.x....x....',
      'x..x..xx........', 'x.....x....x..x.', 'x.xx..x.x.......', '...x..x....x..x.', 'x..x.x..x.......',
      'xx....x.x.......', 'x...x..x..x.....', 'x..x......x.x...', '..xx..x....x....', 'x.x..x..x..x....',
    ],
    legato: 0.6,
  },
  rollTargets: [16],
};

const BOOMBAP: GenreCraft = {
  dominant: 0.75,
  turnaround: 0.35,
  ninths: 0.6,
  melody: {
    kind: 'frase',
    // Frases que entran después del 1 y dejan medio compás al rapero.
    heads: [
      '..x.x.x...x.....', 'x..x..x...x.....', '....x.x.x.......', 'x...x..x..x.....', '..x...x.x..x....',
      'x.xx..x.........', '......x.x.x.x...', 'x.....x..x......', '..xx..x...x.....', 'x..x....x.......',
    ],
    tails: ['x.....x.........', 'x...............', '..x...x.........', 'x..x............', 'x.x...x.........', 'x...x...........'],
    closes: ['x...............', 'x..x............', '..x...x.........', 'x.....x.........'],
    legato: 0.9,
  },
  comps: [
    ['X------X--X-----', 'X------X--X---P-'],
    ['X-----..X-----..', 'X-----a-X-----P-'],
    ['X------.X-..a---', 'X------.X-----P-'],
    ['..X-----..X-----', '..X-----X-..X---'],
    ['X---------X-----', 'X-----X---X---a-'],
    ['X--X------......', 'X--X------X-----'],
  ],
  verseComps: [
    ['X------X--......', 'X------X--......'],
    ['X---------......', 'X-----------..P-'],
    ['X-----..X-----..', 'X-----..........'],
  ],
  rollTargets: [],
  accentHats: false,
};

const CRAFTS: Partial<Record<string, GenreCraft>> = {
  trap: TRAP,
  'trap/duro': TRAP_DURO,
  'trap/crudo': TRAP_DURO,
  reggaeton: REGGAETON,
  'reggaeton/moderno': REGGAETON_MODERNO,
  neoperreo: NEOPERREO,
  'neoperreo/oscuro': NEOPERREO_OSCURO,
  boombap: BOOMBAP,
};

/** El oficio de un género y su variante; `null` = motor de patrones (techno y rave). */
export function craftOf(genre: ComposerGenre, variant?: string): GenreCraft | null {
  return CRAFTS[variant ? `${genre}/${variant}` : genre] ?? CRAFTS[genre] ?? null;
}

/** Posiciones (0..15) de los golpes de una célula. */
export function onsets(cell: string): number[] {
  return [...cell].flatMap((c, i) => (c === '.' || c === '-' ? [] : [i]));
}
