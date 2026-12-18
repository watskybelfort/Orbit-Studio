/**
 * Cómo cabe la barra superior (menús + transporte) en el ancho que hay (C-18
 * del crítico).
 *
 * A 1280×720 la barra se partía en tres filas (~210 px de los 720): los siete
 * menús se llevaban la primera mitad de la fila y el transporte caía debajo.
 * Ahora la barra se mide y elige:
 *
 * - `full`: los siete menús y el transporte en una fila (lo de siempre).
 * - `compact`: los menús se recogen en un solo botón «≡» (sus menús salen como
 *   submenús, con las mismas entradas y atajos) y el transporte sigue en la
 *   misma fila. Es lo que hace cualquier app de escritorio estrecha.
 * - `stacked`: ni así cabe el transporte; se apila debajo (la regla de antes,
 *   que solo queda para anchos muy pequeños o escalas muy altas).
 *
 * Puro: recibe medidas en px de layout y devuelve el modo.
 */

export type ToolbarFit = 'full' | 'compact' | 'stacked';

export interface ToolbarMeasure {
  /** Ancho útil de la barra (sin su padding). */
  inner: number;
  /** Ancho de los siete menús desplegados. */
  fullMenus: number;
  /** Ancho del botón «≡» que los recoge. */
  compactMenus: number;
  /** Ancho natural del transporte (sus grupos y huecos, sin el espaciador). */
  transport: number;
  /** Hueco entre los menús y el transporte. */
  gap: number;
}

export function toolbarFit(m: ToolbarMeasure): ToolbarFit {
  if (m.inner >= m.fullMenus + m.gap + m.transport) return 'full';
  if (m.inner >= m.compactMenus + m.gap + m.transport) return 'compact';
  return 'stacked';
}

/**
 * Ancho natural de una fila flex con `gap`: la suma de los hijos más los
 * huecos entre ellos. Los grupos del transporte no encogen (`flex-shrink: 0`),
 * así que su `offsetWidth` es su ancho natural aunque la fila esté partida.
 */
export function rowNaturalWidth(childWidths: readonly number[], gap: number): number {
  const widths = childWidths.filter((w) => w > 0);
  if (widths.length === 0) return 0;
  return widths.reduce((a, b) => a + b, 0) + gap * (widths.length - 1);
}

// ── Apretar el transporte antes de partirlo (C-18, segunda ronda) ───────────

/**
 * Con una pista de voz aparece en el transporte la línea «Próxima toma ·
 * compás 2 · Voz» (hasta `CAPTION_MAX` px). A 1280 px eso bastaba para que
 * el transporte no cupiera junto a «≡ Menú»: la CPU y «Modo enfoque» caían a
 * una segunda línea y la barra se iba a tres filas. Antes de apilar, la línea
 * se recorta a `CAPTION_TIGHT` px con elipsis (el texto entero sigue en su
 * tooltip): `squeeze`.
 */
export const CAPTION_MAX = 230;
export const CAPTION_TIGHT = 110;

export interface ToolbarLayout {
  fit: ToolbarFit;
  /** Recortar la línea de la próxima toma para que el transporte quepa. */
  squeeze: boolean;
}

/**
 * Como `toolbarFit`, pero sabiendo cuánto se puede ahorrar apretando
 * (`saving`, px). `transport` es siempre el ancho SIN apretar: medirlo
 * apretado haría oscilar la decisión (cabe → se suelta → no cabe → aprieta).
 */
export function toolbarLayout(m: ToolbarMeasure & { saving: number }): ToolbarLayout {
  const plain = toolbarFit(m);
  if (plain !== 'stacked') return { fit: plain, squeeze: false };
  const tight = toolbarFit({ ...m, transport: m.transport - Math.max(0, m.saving) });
  return tight === 'stacked' ? { fit: 'stacked', squeeze: false } : { fit: tight, squeeze: true };
}

/**
 * Ancho de la línea de la próxima toma sin apretar y lo que se ahorra
 * apretándola, a partir de su ancho de contenido (`scrollWidth`, que no
 * cambia con la elipsis) y del que ocupa ahora (`offsetWidth`).
 */
export function captionWidths(scrollWidth: number, offsetWidth: number): { natural: number; extra: number; saving: number } {
  const natural = Math.min(CAPTION_MAX, Math.max(0, scrollWidth));
  const tight = Math.min(CAPTION_TIGHT, natural);
  return { natural, extra: natural - Math.max(0, offsetWidth), saving: natural - tight };
}

/**
 * Ancho natural del transporte. El espaciador (`.transport-spacer`, que
 * empuja la CPU y «Modo enfoque» a la derecha) no ocupa nada cuando la fila va
 * justa, pero SÍ se lleva su hueco del `gap`: contarlo como ausente
 * quedaba 12 px corto, la barra decidía que cabía y el último grupo caía a
 * otra línea (medido con la ventana real a 1280).
 */
export function transportNaturalWidth(groupWidths: readonly number[], gap: number, spacers: number): number {
  const base = rowNaturalWidth(groupWidths, gap);
  return base > 0 ? base + gap * Math.max(0, spacers) : 0;
}
