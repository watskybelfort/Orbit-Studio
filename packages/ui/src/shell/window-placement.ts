/**
 * Dónde y con qué tamaño sale una ventana la PRIMERA vez que se abre (C-02 del
 * crítico).
 *
 * Mixer, Exportar, Ajustes, Compositor, Editor de audio y Automatización
 * salían con su caja de fábrica (480×350…730×600) en la esquina de arriba a la
 * izquierda y unas encima de otras: en un 3440×1440 el Mixer enseñaba 8 de 25
 * canales y Ajustes tapaba al Mixer que tapaba a Exportar. Ahora:
 *
 * - El tamaño es una parte del escritorio (con la caja de fábrica como suelo y
 *   un techo por ventana: un panel de Ajustes de 3000 px no se lee mejor).
 * - El sitio se elige entre candidatos —los propios de cada editor (el Mixer
 *   acoplado abajo como en FL, el Piano Roll al lado o debajo del Channel
 *   Rack), centrada y en cascada— por el que no tapa lo que importa: otra
 *   flotante (que no se apilen) y, para el Piano Roll, el rack (que no lo
 *   tape entero, C-18).
 *
 * - Las que llevan un formulario o una lista corta (`fit: 'content'`) se ajustan después
 *   al alto de lo que llevan dentro (DIS-14).
 *
 * Solo se usa con una ventana que nadie ha colocado: en cuanto el usuario la
 * mueve o la redimensiona, su caja manda (ver `window-restore`, `isPlaced`).
 *
 * Puro: sin stores ni DOM.
 */

import type { WindowBox, WorkspaceSize } from './window-bounds';

/** Margen con el escritorio, el mismo de los predefinidos. */
const GAP = 12;
/** Paso de la cascada: lo que asoma la cabecera de la ventana de debajo. */
export const CASCADE_STEP = 32;

interface SizeRule {
  /** Parte del escritorio. */
  fw: number;
  fh: number;
  /** Techo en píxeles de layout. */
  maxW: number;
  maxH: number;
  /** El alto, el de lo que lleva dentro: `fh` y `maxH` quedan como tope. */
  fit?: 'content';
}

/** Ventanas que ocupan el escritorio entero por diseño (las colocan los layouts). */
const LAYOUT_ONLY: ReadonlySet<string> = new Set(['channelRack', 'playlist']);

const RULES: Readonly<Record<string, SizeRule>> = {
  settings: { fw: 0.5, fh: 0.82, maxW: 1100, maxH: 960 },
  export: { fw: 0.3, fh: 0.86, maxW: 480, maxH: 1000, fit: 'content' },
  composer: { fw: 0.34, fh: 0.88, maxW: 600, maxH: 1000, fit: 'content' },
  audioEditor: { fw: 0.72, fh: 0.56, maxW: 1900, maxH: 820 },
  automation: { fw: 0.64, fh: 0.48, maxW: 1700, maxH: 760 },
  pianoRoll: { fw: 0.7, fh: 0.72, maxW: 2400, maxH: 1200 },
  mixer: { fw: 1, fh: 0.44, maxW: 4000, maxH: 720 },
  graph: { fw: 0.6, fh: 0.6, maxW: 1600, maxH: 1000 },
  channelEditor: { fw: 0.5, fh: 0.66, maxW: 1200, maxH: 900 },
  prisma: { fw: 0.62, fh: 0.86, maxW: 1400, maxH: 1000 },
  nova: { fw: 0.5, fh: 0.62, maxW: 1200, maxH: 900 },
  prompter: { fw: 0.36, fh: 0.8, maxW: 900, maxH: 1100 },
  stems: { fw: 0.3, fh: 0.76, maxW: 480, maxH: 1000, fit: 'content' },
  collab: { fw: 0.3, fh: 0.8, maxW: 480, maxH: 900, fit: 'content' },
  projectInfo: { fw: 0.34, fh: 0.8, maxW: 620, maxH: 900, fit: 'content' },
  lfo: { fw: 0.4, fh: 0.6, maxW: 1100, maxH: 900, fit: 'content' },
  history: { fw: 0.34, fh: 0.8, maxW: 620, maxH: 900, fit: 'content' },
  liveView: { fw: 0.6, fh: 0.66, maxW: 1600, maxH: 1000 },
};
const DEFAULT_RULE: SizeRule = { fw: 0.4, fh: 0.6, maxW: 1100, maxH: 900 };

/** ¿La coloca este módulo al abrirse por primera vez? */
export function placesOnFirstOpen(id: string): boolean {
  return !LAYOUT_ONLY.has(id);
}

/**
 * Tamaño inicial: la parte del escritorio de su regla, nunca menos que su caja
 * de fábrica ni que su mínimo, nunca más que el techo ni que el escritorio.
 */
export function initialWindowSize(
  id: string,
  area: WorkspaceSize,
  factory: WorkspaceSize,
  minimum: WorkspaceSize,
): WorkspaceSize {
  const rule = RULES[id] ?? DEFAULT_RULE;
  const roomW = Math.max(minimum.w, area.w - GAP * 2);
  const roomH = Math.max(minimum.h, area.h - GAP * 2);
  const floorW = Math.max(minimum.w, Math.min(factory.w, roomW));
  const floorH = Math.max(minimum.h, Math.min(factory.h, roomH));
  return {
    w: Math.round(Math.min(roomW, Math.max(floorW, Math.min(rule.maxW, area.w * rule.fw)))),
    h: Math.round(Math.min(roomH, Math.max(floorH, Math.min(rule.maxH, area.h * rule.fh)))),
  };
}

/** ¿Se ajusta al alto de lo que lleva dentro? */
export function fitsContent(id: string): boolean {
  return RULES[id]?.fit === 'content';
}

/**
 * La misma ventana con el alto que pide su contenido (`needed`, con la cabecera): nunca
 * menos que su caja de fábrica ni más que su parte del escritorio. Crece y mengua por
 * abajo; si así se sale, sube lo justo.
 */
export function fittedBox(
  id: string,
  box: WindowBox,
  needed: number,
  area: WorkspaceSize,
  factory: WorkspaceSize,
  minimum: WorkspaceSize,
): WindowBox {
  const top = initialWindowSize(id, area, factory, minimum).h;
  const h = Math.min(top, Math.max(Math.ceil(needed), Math.min(factory.h, top), minimum.h));
  return { ...box, h, y: Math.max(0, Math.min(box.y, area.h - h - GAP)) };
}

/** Otra ventana abierta en el escritorio. */
export interface PlacedNeighbour extends WindowBox {
  id: string;
  /** Flotante (no es uno de los editores grandes): no se le pone otra encima. */
  floating: boolean;
}

function overlap(a: WindowBox, b: WindowBox): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

function inside(box: WindowBox, area: WorkspaceSize): WindowBox {
  return {
    w: box.w,
    h: box.h,
    x: Math.max(0, Math.min(Math.round(box.x), area.w - box.w)),
    y: Math.max(0, Math.min(Math.round(box.y), area.h - box.h)),
  };
}

/** Los sitios que se prueban, en orden de preferencia (en empate gana el primero). */
function candidates(
  id: string,
  size: WorkspaceSize,
  area: WorkspaceSize,
  others: readonly PlacedNeighbour[],
  minimum: WorkspaceSize,
): WindowBox[] {
  const out: WindowBox[] = [];
  if (id === 'mixer') {
    // Acoplado abajo a lo ancho, como en FL.
    out.push({ x: GAP, y: area.h - size.h - GAP, w: Math.max(minimum.w, area.w - GAP * 2), h: size.h });
  }
  const rack = others.find((o) => o.id === 'channelRack');
  if (id === 'pianoRoll' && rack) {
    // Pegado al rack, sin rendija (por una rendija asoma lo de detrás, C-15). A todo el
    // alto: el rack mide lo que lleva y puede ser bajo (DIS-19).
    const rightX = rack.x + rack.w;
    const rightW = area.w - rightX - GAP;
    if (rightW >= minimum.w) out.push({ x: rightX, y: rack.y, w: rightW, h: Math.max(minimum.h, area.h - rack.y - GAP) });
    const belowY = rack.y + rack.h;
    const belowH = area.h - belowY - GAP;
    if (belowH >= minimum.h) out.push({ x: GAP, y: belowY, w: Math.max(minimum.w, area.w - GAP * 2), h: belowH });
  }
  const cx = Math.round((area.w - size.w) / 2);
  const cy = Math.round((area.h - size.h) / 2);
  out.push({ x: cx, y: cy, ...size });
  for (let k = 1; k <= 8; k++) {
    out.push({ x: cx + k * CASCADE_STEP, y: cy + k * CASCADE_STEP, ...size });
    out.push({ x: cx - k * CASCADE_STEP, y: cy - k * CASCADE_STEP, ...size });
  }
  return out;
}

/**
 * Caja de la primera apertura: entre los candidatos, la que menos tapa, por
 * orden de importancia (en empate gana el candidato anterior):
 * - el Piano Roll, antes que nada, no tapa el Channel Rack; luego, las flotantes;
 * - cualquier otra, no tapa ni se apila sobre otra flotante. Los editores
 *   grandes (rack, Playlist) llenan el escritorio por diseño: taparlos es lo
 *   que hace una ventana flotante, y no cuenta.
 * Siempre dentro del escritorio.
 */
export function placeNewWindow(
  id: string,
  size: WorkspaceSize,
  area: WorkspaceSize,
  others: readonly PlacedNeighbour[],
  minimum: WorkspaceSize = { w: 0, h: 0 },
): WindowBox {
  let best: WindowBox | null = null;
  let bestScore: [number, number] = [Infinity, Infinity];
  for (const raw of candidates(id, size, area, others, minimum)) {
    const box = inside(raw, area);
    let floating = 0;
    let rack = 0;
    for (const o of others) {
      if (o.floating) {
        floating += overlap(box, o);
        // Misma esquina que otra flotante es justo el «unas encima de otras»:
        // se penaliza aunque el área tapada sea la misma.
        if (o.x === box.x && o.y === box.y) floating += box.w * box.h;
      } else if (id === 'pianoRoll' && o.id === 'channelRack') {
        rack += overlap(box, o);
      }
    }
    const score: [number, number] = id === 'pianoRoll' ? [rack, floating] : [floating, 0];
    if (score[0] < bestScore[0] || (score[0] === bestScore[0] && score[1] < bestScore[1])) {
      best = box;
      bestScore = score;
    }
  }
  return best ?? inside({ x: GAP, y: GAP, ...size }, area);
}
