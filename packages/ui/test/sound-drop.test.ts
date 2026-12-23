/** PRO-07: soltar SOBRE una fila cambia su sonido; ENTRE dos filas, canal nuevo. */

import { describe, expect, it } from 'vitest';
import { soundDropAt, type DropBox } from '../src/editors/rack/sound-drop';

// Dos filas de 28 px con un hueco de 3, una carpeta y su fila.
const rack: DropBox[] = [
  { id: 'g', kind: 'group', top: 0, bottom: 24 },
  { id: 'a', kind: 'row', top: 27, bottom: 55 },
  { id: 'b', kind: 'row', top: 58, bottom: 86 },
];

describe('dónde cae un sonido', () => {
  it('en el centro de una fila, en ese canal', () => {
    expect(soundDropAt(rack, 41, false)).toEqual({ kind: 'swap', channelId: 'a' });
    expect(soundDropAt(rack, 72, false)).toEqual({ kind: 'swap', channelId: 'b' });
  });

  it('entre dos filas, y en el hueco que no es de ninguna, un canal ahí', () => {
    expect(soundDropAt(rack, 53, false)).toEqual({ kind: 'row', channelId: 'a', before: false });
    expect(soundDropAt(rack, 56, false)).toEqual({ kind: 'row', channelId: 'a', before: false });
    expect(soundDropAt(rack, 60, false)).toEqual({ kind: 'row', channelId: 'b', before: true });
  });

  it('en la cabecera de una carpeta, dentro de ella; debajo de todo, al final', () => {
    expect(soundDropAt(rack, 10, false)).toEqual({ kind: 'group', groupId: 'g' });
    expect(soundDropAt(rack, 90, false)).toEqual({ kind: 'row', channelId: 'b', before: false });
    expect(soundDropAt(rack, 140, false)).toEqual({ kind: 'loose' });
    expect(soundDropAt([], 10, false)).toEqual({ kind: 'loose' });
  });

  it('varios a la vez nunca cambian un canal: entran por la mitad en la que se sueltan', () => {
    expect(soundDropAt(rack, 39, true)).toEqual({ kind: 'row', channelId: 'a', before: true });
    expect(soundDropAt(rack, 44, true)).toEqual({ kind: 'row', channelId: 'a', before: false });
  });
});
