import type { Idioma } from '../datos/rutas';
import { en } from './en';
import { es, type Textos } from './es';

export type { Textos };
export const TEXTOS: Record<Idioma, Textos> = { es, en };
