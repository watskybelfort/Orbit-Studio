/**
 * Las fechas de los avisos en español (`state/format-when.ts`): el cartel de
 * recuperar decía «(12/9/2026, 3:53:54 PM)», el formato de EE. UU.
 */

import { describe, expect, it } from 'vitest';
import { formatWhen } from '../src/state/format-when';

const at = (y: number, m: number, d: number, h: number, min: number) => new Date(y, m - 1, d, h, min, 54).getTime();
const NOW = at(2026, 12, 9, 18, 0);

describe('formatWhen', () => {
  it('hoy y ayer, con reloj de 24 h', () => {
    expect(formatWhen(at(2026, 12, 9, 15, 53), NOW)).toBe('hoy a las 15:53');
    expect(formatWhen(at(2026, 12, 8, 9, 5), NOW)).toBe('ayer a las 9:05');
  });

  it('otro día del año: «9 dic, 15:53»; otro año lleva el año', () => {
    expect(formatWhen(at(2026, 12, 1, 15, 53), NOW)).toBe('1 dic, 15:53');
    expect(formatWhen(at(2026, 9, 12, 0, 7), NOW)).toBe('12 sept, 0:07');
    expect(formatWhen(at(2025, 12, 9, 15, 53), NOW)).toBe('9 dic 2025, 15:53');
  });

  it('ayer cruzando el año', () => {
    expect(formatWhen(at(2025, 12, 31, 23, 59), at(2026, 1, 1, 0, 30))).toBe('ayer a las 23:59');
  });

  it('nunca AM/PM ni barras', () => {
    const text = formatWhen(at(2026, 3, 4, 13, 0), NOW);
    expect(text).not.toMatch(/AM|PM|\//);
  });
});
