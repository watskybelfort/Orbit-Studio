/**
 * Golpes por capas: los one-shots del pack que se sintetizan aquí y no con el
 * kernel. De momento, la forma de la ficha; el catálogo se llena por piezas.
 */

import type { SoundCategory } from '../src/types';
import type { StereoRender } from './instruments';

export interface GolpeSpec {
  id: string;
  name: string;
  category: SoundCategory;
  subcategory?: string;
  tags: string[];
  /** Nota del 808 (el pack los tiene todos entre C1 y B1). */
  keyRoot?: string;
  gainSuggestion: number;
  render(sr: number): StereoRender;
}

export const GOLPES: GolpeSpec[] = [];
