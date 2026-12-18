/**
 * N-07 (crítico, ronda 2): los stems salían `…-canal-N.wav`. Ahora llevan el
 * número del insert y su nombre, saneados para Windows (`stem-names.ts`).
 */
import { describe, expect, it } from 'vitest';
import { insertNumber, sanitizeStemName, STEM_NAME_MAX, stemFileSuffixes } from '../src/export/stem-names';

describe('sanitizeStemName', () => {
  it('conserva espacios, mayúsculas y tildes, que Windows acepta', () => {
    expect(sanitizeStemName('Kick Trap 01')).toBe('Kick Trap 01');
    expect(sanitizeStemName('Canción Ñ')).toBe('Canción Ñ');
  });

  it('quita <>:"/\\|?* y los caracteres de control, y colapsa los espacios', () => {
    expect(sanitizeStemName('a<b>c:d"e/f\\g|h?i*j')).toBe('a b c d e f g h i j');
    expect(sanitizeStemName('Voz\t\u0001 lead\n')).toBe('Voz lead');
    expect(sanitizeStemName('  Clap / Snare  ')).toBe('Clap Snare');
  });

  it('sin puntos ni espacios al final (Windows los borra) ni al principio', () => {
    expect(sanitizeStemName('Voz...')).toBe('Voz');
    expect(sanitizeStemName('. oculto')).toBe('oculto');
  });

  it('vacío o reservado (CON, NUL, COM1…) cae al nombre de respaldo', () => {
    expect(sanitizeStemName('', 'Insert')).toBe('Insert');
    expect(sanitizeStemName('???', 'Insert')).toBe('Insert');
    expect(sanitizeStemName('con', 'Insert')).toBe('Insert');
    expect(sanitizeStemName('NUL', 'Insert')).toBe('Insert');
    expect(sanitizeStemName('COM1', 'Insert')).toBe('Insert');
    expect(sanitizeStemName('Console')).toBe('Console');
  });

  it(`recorta a ${STEM_NAME_MAX} caracteres sin dejar un espacio colgando`, () => {
    const long = `${'a'.repeat(STEM_NAME_MAX - 1)} bbbb`;
    const out = sanitizeStemName(long);
    expect(out.length).toBeLessThanOrEqual(STEM_NAME_MAX);
    expect(out.endsWith(' ')).toBe(false);
  });
});

describe('stemFileSuffixes', () => {
  it('el número del insert con dos cifras y su nombre: «01-Kick Trap 01»', () => {
    expect(insertNumber(1)).toBe('01');
    expect(insertNumber(12)).toBe('12');
    expect(insertNumber(104)).toBe('104');
    expect(
      stemFileSuffixes([
        { by: 'track', idx: 1, name: 'Kick Trap 01' },
        { by: 'track', idx: 2, name: 'Clap Trap 01' },
        { by: 'track', idx: 12, name: 'Voz' },
      ]),
    ).toEqual(['01-Kick Trap 01', '02-Clap Trap 01', '12-Voz']);
  });

  it('el Master y los canales que van directos a él salen sin número', () => {
    expect(stemFileSuffixes([{ by: 'track', idx: 0, name: 'Master' }])).toEqual(['Master']);
    expect(stemFileSuffixes([{ by: 'channel', idx: 3, name: '808' }])).toEqual(['808']);
  });

  it('dos iguales (sin distinguir mayúsculas, como Windows) no se pisan', () => {
    expect(
      stemFileSuffixes([
        { by: 'channel', idx: 0, name: 'Voz' },
        { by: 'channel', idx: 1, name: 'voz' },
        { by: 'channel', idx: 2, name: 'Voz' },
        { by: 'track', idx: 3, name: 'Voz' },
      ]),
    ).toEqual(['Voz', 'voz (2)', 'Voz (3)', '03-Voz']);
  });

  it('un nombre que se queda en nada usa el respaldo, y aun así lleva su número', () => {
    expect(stemFileSuffixes([{ by: 'track', idx: 5, name: '***' }])).toEqual(['05-Insert']);
  });
});
