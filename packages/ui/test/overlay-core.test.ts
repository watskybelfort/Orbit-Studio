/**
 * El núcleo de lo que flota (kit/overlay), sin DOM: qué cierra Esc, qué cierra
 * un clic y si ese clic hace algo más, hacia dónde va el puntero y qué fila
 * encuentra una letra. Ratón, foco y capa superior se comprueban en la app.
 */

import { describe, expect, it, vi } from 'vitest';
import { AIM_MISSES, aim, type Aim, type Box } from '../src/kit/overlay/aim';
import { iconRows, leading, tidy, type EntryLook } from '../src/kit/overlay/entries';
import { clickBelow, hoverOff, hoverOn } from '../src/kit/overlay/keys';
import { CLOSED, presence } from '../src/kit/overlay/presence';
import { dropped, escapeCloses, hangsFrom, pressCloses, type Layer, type Press } from '../src/kit/overlay/stack';
import {
  NOT_TYPING,
  TYPEAHEAD_MS,
  fold,
  isLetter,
  nextMenuIndex,
  typeLetter,
  typeahead,
} from '../src/kit/overlay/typeahead';

const PANEL: Layer = { id: 1, kind: 'panel', parent: null, escape: 'inside', outside: false };
const MENU: Layer = { id: 2, kind: 'menu', parent: null, escape: 'always', outside: true };
const SUB: Layer = { id: 3, kind: 'menu', parent: 2, escape: 'always', outside: true };
const ARP: Layer = { id: 4, kind: 'panel', parent: null, escape: 'always', outside: false };
const SHEET: Layer = { id: 9, kind: 'dialog', parent: null, escape: 'always', outside: true };

const press = (p: Partial<Press>): Press => ({ inside: null, trigger: null, on: 'ground', primary: true, ...p });

describe('presence', () => {
  it('abrir mientras se cierra da la vuelta, y el «salió» viejo no cierra lo reabierto', () => {
    let s = presence(CLOSED, { type: 'open' });
    s = presence(s, { type: 'close' });
    const late = s.turn;
    expect(s.phase).toBe('closing');
    s = presence(s, { type: 'open' });
    s = presence(s, { type: 'exited', turn: late });
    expect(s.phase).toBe('open');
    s = presence(s, { type: 'close' });
    expect(presence(s, { type: 'exited', turn: late }).phase).toBe('closing');
    expect(presence(s, { type: 'exited', turn: s.turn }).phase).toBe('closed');
  });

  it('abrir lo abierto o cerrar lo cerrado no cambia nada', () => {
    const open = presence(CLOSED, { type: 'open' });
    expect(presence(open, { type: 'open' })).toBe(open);
    expect(presence(CLOSED, { type: 'close' })).toBe(CLOSED);
  });
});

describe('Esc cierra UNA capa', () => {
  it('la de arriba: primero el submenú, luego el menú', () => {
    expect(escapeCloses([PANEL, MENU, SUB], null)).toBe(3);
    expect(escapeCloses([PANEL, MENU], null)).toBe(2);
  });

  it('el panel del Autotune solo con el foco dentro: si no, el Esc es del editor', () => {
    expect(escapeCloses([PANEL], null)).toBeNull();
    expect(escapeCloses([PANEL], 1)).toBe(1);
  });

  it('el arpegiador siempre, aunque el foco esté en el piano roll o haya otro panel encima', () => {
    expect(escapeCloses([ARP], null)).toBe(4);
    expect(escapeCloses([ARP, PANEL], null)).toBe(4);
    expect(escapeCloses([ARP, PANEL], 1)).toBe(1);
  });
});

describe('qué cierra un clic, y si hace algo más', () => {
  it('en un lienzo o en el fondo cierra y nada más: ni pinta ni borra un clip', () => {
    expect(pressCloses([PANEL, MENU, SUB], press({ on: 'canvas' }))).toEqual({ close: [3, 2], consume: true });
    expect(pressCloses([MENU], press({ on: 'ground' }))).toEqual({ close: [2], consume: true });
    expect(pressCloses([MENU], press({ on: 'canvas', primary: false }))).toEqual({ close: [2], consume: true });
  });

  it('en un botón o una perilla cierra y el control actúa', () => {
    expect(pressCloses([MENU], press({ on: 'control' }))).toEqual({ close: [2], consume: false });
  });

  it('el clic derecho sobre el fondo cierra y pasa: abre el menú de lo que señala', () => {
    expect(pressCloses([MENU], press({ on: 'ground', primary: false }))).toEqual({ close: [2], consume: false });
  });

  it('su propio botón lo cierra y se queda el gesto, o el mismo clic lo reabriría', () => {
    expect(pressCloses([MENU, SUB], press({ on: 'control', trigger: 2 }))).toEqual({ close: [3, 2], consume: true });
    expect(pressCloses([PANEL], press({ on: 'control', trigger: 1 }))).toEqual({ close: [1], consume: true });
  });

  it('el derecho sobre su botón no cuenta como pulsarlo', () => {
    expect(pressCloses([MENU], press({ on: 'control', trigger: 2, primary: false }))).toEqual({ close: [2], consume: false });
  });

  it('un botón de dentro de un panel también cierra el menú que abrió', () => {
    expect(pressCloses([PANEL, MENU], press({ inside: 1, on: 'control', trigger: 2 }))).toEqual({ close: [2], consume: true });
  });

  it('dentro de un panel se van los menús de encima y el panel se queda', () => {
    expect(pressCloses([PANEL, MENU], press({ inside: 1, on: 'control' }))).toEqual({ close: [2], consume: false });
    expect(pressCloses([PANEL, MENU], press({ inside: 1, on: 'canvas' }))).toEqual({ close: [2], consume: true });
    expect(pressCloses([PANEL], press({ inside: 1, on: 'canvas' }))).toEqual({ close: [], consume: false });
  });

  it('dentro de un menú no se cierra su submenú, pero sí otro menú que no cuelga de él', () => {
    expect(pressCloses([MENU, SUB], press({ inside: 2 }))).toEqual({ close: [], consume: false });
    expect(pressCloses([MENU, { ...MENU, id: 7 }], press({ inside: 2, on: 'control' })).close).toEqual([7]);
    expect(hangsFrom([MENU, SUB, { ...SUB, id: 5, parent: 3 }], { ...SUB, id: 5, parent: 3 }, 2)).toBe(true);
  });

  it('un clic fuera no cierra un panel ni se lo come', () => {
    expect(pressCloses([PANEL], press({ on: 'canvas' }))).toEqual({ close: [], consume: false });
  });

  it('en el velo de un diálogo: primero el menú de encima, luego el diálogo, y nunca lo de debajo', () => {
    expect(pressCloses([MENU, SHEET, { ...MENU, id: 7 }], press({})).close).toEqual([7]);
    expect(pressCloses([MENU, SHEET], press({})).close).toEqual([9]);
    expect(pressCloses([MENU, { ...SHEET, outside: false }], press({}))).toEqual({ close: [], consume: false });
  });
});

describe('pulsar, arrastrar y soltar', () => {
  it('sobre una fila la elige, y fuera de todo cierra sin elegir', () => {
    expect(dropped({ ms: 600, px: 80, on: 'row' })).toBe('pick');
    expect(dropped({ ms: 600, px: 80, on: 'outside' })).toBe('close');
  });

  it('un clic deja el menú abierto, aunque se corra un poco o se mantenga pulsado', () => {
    expect(dropped({ ms: 90, px: 0, on: 'trigger' })).toBe('stay');
    expect(dropped({ ms: 90, px: 18, on: 'row' })).toBe('stay');
    expect(dropped({ ms: 90, px: 18, on: 'outside' })).toBe('stay');
    expect(dropped({ ms: 900, px: 3, on: 'row' })).toBe('stay');
  });

  it('un tirón rápido hasta una fila lejana también la elige', () => {
    expect(dropped({ ms: 140, px: 60, on: 'row' })).toBe('pick');
  });

  it('en el botón de al lado deja abierto el suyo; en una raya o un título, también', () => {
    expect(dropped({ ms: 600, px: 70, on: 'trigger' })).toBe('stay');
    expect(dropped({ ms: 600, px: 70, on: 'menu' })).toBe('stay');
  });
});

describe('triángulo de los submenús', () => {
  // Medido en la app: «Nuevo desde plantilla» (y 144–174) y su submenú.
  const sub: Box = { left: 281, top: 139, right: 505, bottom: 294 };
  const walk = (x0: number, y0: number, x1: number, y1: number, target: Box = sub, steps = 16): boolean[] => {
    let at: Aim = { x: x0, y: y0, misses: 0 };
    const holds: boolean[] = [];
    for (let i = 1; i <= steps; i++) {
      const r = aim(at, x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * i) / steps, target);
      at = r.next;
      holds.push(r.hold);
      if (at.x >= target.left && at.x <= target.right) break;
    }
    return holds;
  };

  it('la diagonal que antes cerraba el submenú lo mantiene abierto', () => {
    expect(walk(79, 159, 328, 272).every(Boolean)).toBe(true);
  });

  it('bajar por la lista lo suelta en dos movimientos', () => {
    expect(walk(79, 159, 84, 330).indexOf(false)).toBe(AIM_MISSES - 1);
  });

  it('ir hacia el otro lado lo suelta', () => {
    expect(walk(200, 159, 40, 190).at(-1)).toBe(false);
  });

  it('funciona con el submenú volteado a la izquierda', () => {
    expect(walk(500, 159, 280, 240, { left: 100, top: 139, right: 290, bottom: 294 }).every(Boolean)).toBe(true);
  });
});

describe('teclado de una lista', () => {
  const labels = ['Volumen', 'Automatización', 'Ámbar', 'Master', 'Medidor', '«Voz»'];

  it('las letras buscan por el principio, sin tildes ni comillas', () => {
    expect(fold('«Ámbar»')).toBe('ambar»');
    expect(typeahead(labels, -1, 'a')).toBe(1);
    expect(typeahead(labels, -1, 'me')).toBe(4);
    expect(typeahead(labels, 4, 'med')).toBe(4);
    expect(typeahead(labels, 0, 'zz')).toBe(-1);
  });

  it('la misma letra repetida recorre las que empiezan por ella', () => {
    expect(typeahead(labels, 1, 'aa')).toBe(2);
    expect(typeahead(labels, 2, 'a')).toBe(1);
    expect(typeahead(labels, 0, 'v')).toBe(5);
  });

  it('se acumulan mientras no pases de 700 ms', () => {
    const m = typeLetter(NOT_TYPING, 'm', 1000);
    expect(typeLetter(m, 'e', 1000 + TYPEAHEAD_MS).text).toBe('me');
    expect(typeLetter(m, 'e', 1001 + TYPEAHEAD_MS).text).toBe('e');
  });

  it('un atajo, el espacio o una tecla con nombre no son letras', () => {
    const key = (k: string, more = {}) => ({ key: k, ctrlKey: false, altKey: false, metaKey: false, ...more });
    expect(isLetter(key('m'))).toBe(true);
    expect(isLetter(key('z', { ctrlKey: true }))).toBe(false);
    expect(isLetter(key(' '))).toBe(false);
    expect(isLetter(key('Escape'))).toBe(false);
  });

  it('las flechas dan la vuelta; Inicio y Fin, a los extremos; vacío, nada', () => {
    expect(nextMenuIndex('ArrowDown', -1, 3)).toBe(0);
    expect(nextMenuIndex('ArrowDown', 2, 3)).toBe(0);
    expect(nextMenuIndex('ArrowUp', -1, 3)).toBe(2);
    expect(nextMenuIndex('ArrowUp', 0, 3)).toBe(2);
    expect(nextMenuIndex('Home', 1, 3)).toBe(0);
    expect(nextMenuIndex('End', 0, 3)).toBe(2);
    expect(nextMenuIndex('Enter', 0, 3)).toBeNull();
    expect(nextMenuIndex('ArrowDown', -1, 0)).toBeNull();
  });
});

describe('un clic sin mover el ratón desde las flechas', () => {
  it('las filas vuelven a verlo al pulsar, y ese clic es de la que tiene debajo', () => {
    vi.stubGlobal('MouseEvent', Event);
    const clicked: string[] = [];
    const row = { dispatchEvent: (e: Event) => clicked.push(e.type) };
    const attrs: Record<string, string> = {};
    const surface = {
      get dataset() { return { hover: attrs['data-hover'] }; },
      setAttribute: (name: string, value: string) => { attrs[name] = value; },
      removeAttribute: (name: string) => { delete attrs[name]; },
      ownerDocument: { documentElement: { currentCSSZoom: 1 }, elementsFromPoint: () => (attrs['data-hover'] ? [surface] : [row, surface]) },
    } as unknown as HTMLElement;
    hoverOff(surface);
    expect(hoverOn(surface)).toBe(true);
    expect(hoverOn(surface)).toBe(false);
    clickBelow({ currentTarget: surface, clientX: 10, clientY: 10 });
    expect(clicked).toEqual(['click']);
    vi.unstubAllGlobals();
  });
});

describe('columnas de una lista', () => {
  const icon = {};
  const SEP: EntryLook = { separator: true };

  it('una sola: de marcas si hay casillas, de iconos si no, o ninguna', () => {
    expect(leading([{}, {}])).toBe('none');
    expect(leading([{ icon }, { icon }])).toBe('icon');
    expect(leading([{ icon }, { icon, checked: false }])).toBe('mark');
  });

  it('un grupo con y sin icono no enseña ninguno; el de al lado, si está entero, sí', () => {
    expect(iconRows([{ icon }, {}, SEP, { icon }, { icon }])).toEqual([false, false, false, true, true]);
    expect(leading([{ icon }, {}])).toBe('none');
  });

  it('sin rayas dobles ni sueltas', () => {
    expect(tidy([SEP, {}, SEP, SEP, {}, SEP])).toEqual([{}, SEP, {}]);
  });
});
