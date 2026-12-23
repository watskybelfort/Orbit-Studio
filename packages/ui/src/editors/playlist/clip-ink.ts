/**
 * Con qué tinta se pinta un clip en «Suave», calculada de su color (92 §3.1).
 *
 * El color de una pista lo elige cada uno, así que una paleta fija no puede prometer
 * que se lea: en claro, las notas del color de la pista daban de 1,28 a 2,57. Aquí
 * salen de ese color con la luz que hace falta sobre SU clip, elegido o no: el título
 * a 4,5:1 y las notas a 3:1, con cualquier color.
 *
 * Es un módulo y no CSS porque la Playlist pinta en lienzo, que recibe
 * `oklch(from …)` y `color-mix()` como texto.
 */

import { hexToOklch, mixOklab, oklchToHex, paintedOver } from '../../theme/oklch';
import { contrastRatio, normalizeHexColor } from './color-tools';

/** El papel del tema: fondo de la fila y sus dos letras, en `#rrggbb` (`--pl-ground`, `--pl-ink`, `--pl-ink-dim`). */
export interface ClipPaper {
  ground: string;
  ink: string;
  dim: string;
}

export interface ClipState {
  selected?: boolean;
  /** Callado: él o su pista. */
  muted?: boolean;
}

export interface ClipInk {
  /** Color del cuerpo, y con qué opacidad va sobre la fila. */
  body: string;
  fill: number;
  title: string;
  /** Notas, onda, curva y canto. */
  marks: string;
}

const TITLE_CONTRAST = 4.5;
const MARKS_CONTRAST = 3;

const fillOf = ({ selected, muted }: ClipState) => (muted ? (selected ? 0.2 : 0.1) : selected ? 0.4 : 0.26);

/** El tono del clip con luz de sobra para leerse encima de `body`. */
function marksOver(color: string, body: string, dark: boolean): string {
  const tone = hexToOklch(color);
  let l = dark ? Math.max(tone.l, 0.74) : Math.min(tone.l, 0.54);
  for (;;) {
    const ink = oklchToHex({ ...tone, l });
    if (contrastRatio(ink, body) >= MARKS_CONTRAST || l <= 0 || l >= 1) return ink;
    l += dark ? 0.01 : -0.01;
  }
}

/** El color de una pista, legible sobre un fondo liso (la onda del Editor de audio). Si alguno no es `#rrggbb`, tal cual. */
export function readableOn(color: string, ground: string): string {
  const base = normalizeHexColor(color);
  const under = normalizeHexColor(ground.trim());
  return base && under ? marksOver(base, under, hexToOklch(under).l < 0.6) : color;
}

/** La letra del tema, teñida del color del clip hasta donde se sigue leyendo. */
function titleOver(color: string, body: string, ink: string, share: number): string {
  for (let s = share; s > 0; s -= 0.06) {
    const title = mixOklab(color, ink, s);
    if (contrastRatio(title, body) >= TITLE_CONTRAST) return title;
  }
  return ink;
}

export function clipInk(color: string, paper: ClipPaper, state: ClipState = {}): ClipInk {
  const base = normalizeHexColor(color) ?? paper.dim;
  const dark = hexToOklch(paper.ground).l < 0.6;
  let fill = fillOf(state);
  // Un color muy claro, a esa opacidad, se come la letra del tema oscuro.
  while (fill > 0.1 && contrastRatio(paper.ink, paintedOver(base, paper.ground, fill)) < TITLE_CONTRAST) fill -= 0.02;
  const body = paintedOver(base, paper.ground, fill);
  const marks = marksOver(base, body, dark);
  if (state.muted) {
    const title = contrastRatio(paper.dim, body) >= TITLE_CONTRAST ? paper.dim : paper.ink;
    return { body: base, fill, title, marks: mixOklab(marks, body, 0.55) };
  }
  return { body: base, fill, title: state.selected ? paper.ink : titleOver(base, body, paper.ink, dark ? 0.62 : 0.38), marks };
}

/** Las tintas ya calculadas de este tema: un dibujo pide la misma decenas de veces. */
export class ClipInkCache {
  private paper: ClipPaper | null = null;
  private readonly inks = new Map<string, ClipInk>();

  get(color: string, paper: ClipPaper, state: ClipState): ClipInk {
    const p = this.paper;
    if (!p || p.ground !== paper.ground || p.ink !== paper.ink || p.dim !== paper.dim) {
      this.paper = paper;
      this.inks.clear();
    }
    const key = `${color}${state.selected ? '+' : ''}${state.muted ? '-' : ''}`;
    let ink = this.inks.get(key);
    if (!ink) this.inks.set(key, (ink = clipInk(color, paper, state)));
    return ink;
  }
}
