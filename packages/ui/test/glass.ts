/**
 * Lo que se ve a través del cristal de lo que flota (`--mat-popup` con `--mat-blur`): lo
 * de detrás, desenfocado y saturado, con el velo encima. Sobre un color liso, `blur()` no
 * cambia nada.
 */
import { TRACK_COLOR_PRESETS } from '../src/theme/track-palette';
import { over, styleOf, token, type Path, type Rgba, type Theme } from './painted';

const hex = (value: string): Rgba => [1, 3, 5].map((i) => parseInt(value.slice(i, i + 2), 16)).concat(1) as Rgba;

/** `saturate(s)` de CSS, tal como lo define la norma. */
function saturate([r, g, b, a]: Rgba, s: number): Rgba {
  const mix = (kr: number, kg: number, kb: number) => Math.min(255, Math.max(0, kr * r + kg * g + kb * b));
  return [
    mix(0.213 + 0.787 * s, 0.715 - 0.715 * s, 0.072 - 0.072 * s),
    mix(0.213 - 0.213 * s, 0.715 + 0.285 * s, 0.072 - 0.072 * s),
    mix(0.213 - 0.213 * s, 0.715 - 0.715 * s, 0.072 + 0.928 * s),
    a,
  ];
}

/** Lo peor que puede haber debajo: los catorce colores de clip y las dos teclas. */
const behind = (theme: Theme): [string, Rgba][] => [
  ...TRACK_COLOR_PRESETS.map((p): [string, Rgba] => [p.name, hex(p.value)]),
  ['tecla blanca', token(theme, '--piano-key-white')],
  ['tecla negra', token(theme, '--piano-key-black')],
];

/** El fondo que queda detrás de la letra de `path`, con cada cosa que puede tener debajo. */
export function throughGlass(theme: Theme, path: Path): [string, Rgba][] {
  const filter = styleOf(theme, path, 'backdrop-filter')!;
  const amount = Number(/saturate\(([\d.]+)\)/.exec(filter)![1]);
  return behind(theme).map(([name, color]) => [name, over(token(theme, '--mat-popup'), saturate(color, amount))]);
}
