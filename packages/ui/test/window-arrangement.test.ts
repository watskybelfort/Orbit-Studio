/**
 * C-18, segunda ronda: al pasar de la pantalla grande a 1280 las ventanas
 * flotantes conservaban su tamaño y se recortaban cada una por su cuenta, así
 * que acababan amontonadas (Piano Roll encima del rack, Mixer encima de los
 * dos). Ahora el arreglo se escala como un todo mientras no cabe, sin tocar lo
 * guardado. Regla en `shell/window-bounds.ts`.
 */
import { describe, expect, it } from 'vitest';
import {
  arrangementScaled,
  fitArrangementToWorkspace,
  openArrangementExtent,
  type WindowBox,
} from '../src/shell/window-bounds';
import { coveredFraction } from '../src/shell/window-visibility';
import { readSource } from './read-source';

const none = { w: 0, h: 0 };
const overlap = (a: WindowBox, b: WindowBox) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

// Rack a la izquierda, Piano Roll a la derecha, Mixer abajo: lo que dejó el
// usuario en un escritorio de 2700×1150.
const big = {
  channelRack: { open: true, x: 0, y: 0, w: 1300, h: 600, z: 1 },
  pianoRoll: { open: true, x: 1300, y: 0, w: 1400, h: 600, z: 2 },
  mixer: { open: true, x: 0, y: 600, w: 2700, h: 550, z: 3 },
};
const small = { w: 1040, h: 560 };

describe('el arreglo de ventanas encoge como un todo', () => {
  const extent = openArrangementExtent(big);

  it('mide lo que ocupa el arreglo abierto (sin desacopladas ni cerradas)', () => {
    expect(extent).toEqual({ w: 2700, h: 1150 });
    expect(openArrangementExtent({ ...big, mixer: { ...big.mixer, open: false } })).toEqual({ w: 2700, h: 600 });
    expect(openArrangementExtent(big, { mixer: true })).toEqual({ w: 2700, h: 600 });
  });

  it('a 1280 las ventanas que estaban lado a lado no se pisan', () => {
    const boxes = Object.values(big).map((b) => fitArrangementToWorkspace(b, extent, small, none));
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) expect(overlap(boxes[i]!, boxes[j]!), `${i}-${j}`).toBe(false);
    }
    for (const b of boxes) {
      expect(b.x + b.w).toBeLessThanOrEqual(small.w);
      expect(b.y + b.h).toBeLessThanOrEqual(small.h);
    }
    // Siguen tocándose: ni hueco ni solape por el redondeo.
    expect(boxes[0]!.x + boxes[0]!.w).toBe(boxes[1]!.x);
    expect(boxes[0]!.y + boxes[0]!.h).toBe(boxes[2]!.y);
  });

  it('si el arreglo cabe, no se toca nada (vuelve el del usuario)', () => {
    const area = { w: 2800, h: 1200 };
    expect(arrangementScaled(extent, area)).toBe(false);
    expect(fitArrangementToWorkspace(big.pianoRoll, extent, area, none)).toEqual({ x: 1300, y: 0, w: 1400, h: 600 });
    expect(arrangementScaled(extent, small)).toBe(true);
  });

  it('los mínimos siguen mandando', () => {
    const b = fitArrangementToWorkspace(big.pianoRoll, extent, small, { w: 560, h: 200 });
    expect(b.w).toBeGreaterThanOrEqual(560);
    expect(b.x + b.w).toBeLessThanOrEqual(small.w);
  });

  it('«tapada» se mide con la misma caja que se pinta', () => {
    // Recortadas una a una, el Mixer (z 3) tapaba casi todo el rack.
    expect(coveredFraction('channelRack', big, small)).toBe(0);
  });

  it('InternalWindow pinta con el arreglo y lo fija antes de un gesto', () => {
    const src = readSource('shell/InternalWindow.tsx');
    expect(src).toContain('fitArrangementToWorkspace(win, extent, area, minimum)');
    expect(src).toContain('if (!isDetached && arrangementScaled(extent, area)) settleArrangement(area);');
  });
});
