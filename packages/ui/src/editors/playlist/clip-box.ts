/**
 * Dónde va cada parte de un clip dentro de su fila, y qué cabe de su título.
 *
 * «Clásico» lleva el nombre en una franja del color de la pista. «Suave» lo escribe
 * sobre el cuerpo, a 11 px y con más aire alrededor.
 */

export interface ClipBox {
  y: number;
  h: number;
  /** Radio de la esquina. */
  r: number;
  /** Alto que se lleva el título, desde `y`. */
  titleH: number;
  /** Línea base del título. */
  titleY: number;
  /** Contenido (notas, onda, curva): dónde empieza y cuánto alto tiene. */
  top: number;
  contentH: number;
}

export function clipBox(rowY: number, rowH: number, soft: boolean): ClipBox {
  if (!soft) {
    const titleH = Math.max(0, Math.min(13, rowH - 6));
    return {
      y: rowY + 1.5,
      h: rowH - 4,
      r: 3,
      titleH,
      titleY: rowY + titleH - 2,
      top: rowY + 1.5 + titleH + 2,
      contentH: rowH - 4 - titleH - 5,
    };
  }
  // Con tomas apiladas o una pista baja, se quita aire antes que onda o notas.
  const tight = rowH < 40;
  const pad = tight ? 2 : 3;
  const y = rowY + pad;
  const h = Math.max(0, rowH - pad * 2);
  const titleH = Math.min(tight ? 13 : 15, h);
  return {
    y,
    h,
    r: Math.min(6, h / 3),
    titleH,
    titleY: y + Math.max(0, Math.min(tight ? 11 : 12, h - 3)),
    top: y + titleH + (tight ? 1 : 2),
    contentH: h - titleH - (tight ? 3 : 6),
  };
}

/**
 * Grosor de una nota dentro del clip, en px enteros de la pantalla. Con muchas alturas
 * en poco sitio adelgaza: a 3 px, las voces juntas de un acorde se fundían en una.
 */
export function noteThickness(contentH: number, span: number, scale: number): number {
  const px = Math.max(2, Math.min(2.5, contentH / (span + 1)));
  return Math.max(1, Math.round(px * scale)) / scale;
}

/** El título entero si cabe; si no, lo que quepa y «…». Vacío si no cabe ni una letra. */
export function fitTitle(text: string, width: number, measure: (text: string) => number): string {
  if (measure(text) <= width) return text;
  let low = 0;
  let high = text.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (measure(`${text.slice(0, mid).trimEnd()}…`) <= width) low = mid;
    else high = mid - 1;
  }
  return low === 0 ? '' : `${text.slice(0, low).trimEnd()}…`;
}
