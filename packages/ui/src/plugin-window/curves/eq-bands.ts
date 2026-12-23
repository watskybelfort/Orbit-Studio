/** Las bandas del Orbit EQ, de grave a agudo: qué parámetros son de cada una. Solo datos. */

import { formatParamValue, midiNoteName, tr, type ParamSpec } from '@orbit/core';
import { hpOn, lpOn } from '../../editors/mixer/eq-response';

export interface EqBand {
  id: string;
  name: string;
  /** El nombre de su campana en la gráfica. */
  badge: string;
  freq: string;
  gain?: string;
  /** El tercer valor: anchura de una campana, pendiente de un corte. */
  third?: string;
}

const ALL: readonly EqBand[] = [
  { id: 'hp', name: tr('Corte grave', 'Low cut'), badge: '1', freq: 'hpFreq', third: 'hpSlope' },
  { id: 'low', name: tr('Graves', 'Bass'), badge: '2', freq: 'lowFreq', gain: 'lowGain' },
  { id: 'mid2', name: tr('Medios graves', 'Low mids'), badge: '3', freq: 'mid2Freq', gain: 'mid2Gain', third: 'mid2Q' },
  { id: 'mid', name: tr('Medios', 'Mids'), badge: '4', freq: 'midFreq', gain: 'midGain', third: 'midQ' },
  { id: 'mid3', name: tr('Medios agudos', 'High mids'), badge: '5', freq: 'mid3Freq', gain: 'mid3Gain', third: 'mid3Q' },
  { id: 'high', name: tr('Agudos', 'Treble'), badge: '6', freq: 'highFreq', gain: 'highGain' },
  { id: 'lp', name: tr('Corte agudo', 'High cut'), badge: '7', freq: 'lpFreq', third: 'lpSlope' },
];

/** Las que tiene el EQ de esta versión, numeradas seguidas. */
export function eqBands(specs: readonly ParamSpec[]): EqBand[] {
  const has = (key: string | undefined): boolean => specs.some((s) => s.key === key);
  return ALL.filter((b) => has(b.freq)).map(({ third, ...b }, i) => ({ ...b, badge: String(i + 1), ...(has(third) ? { third: third! } : null) }));
}

export const bandKeys = ({ freq, gain, third }: EqBand): string[] => [freq, gain, third].filter((k) => k !== undefined);

/** ¿Está cambiando algo? */
export function bandOn(band: EqBand, params: Record<string, number>): boolean {
  if (band.id === 'hp') return hpOn(params);
  if (band.id === 'lp') return lpOn(params);
  return Math.abs(params[band.gain!] ?? 0) >= 0.05;
}

/** «2,80 kHz (Fa7) · −3,0 dB · Q 1,1»; un corte que no corta, «Apagado». */
export function bandText(band: EqBand, params: Record<string, number>, specs: readonly ParamSpec[]): string {
  if (!band.gain && !bandOn(band, params)) return tr('Apagado', 'Off');
  const show = (key: string): string => {
    const spec = specs.find((s) => s.key === key)!;
    const text = formatParamValue(spec, params[key] ?? spec.default);
    if (key === band.freq) return `${text} (${noteAt(params[key] ?? spec.default)})`;
    return key === band.third && !spec.options ? `Q ${text}` : text;
  };
  return bandKeys(band).map(show).join(' · ');
}

/** La nota más cercana. */
export function noteAt(hz: number): string {
  return midiNoteName(Math.round(69 + 12 * Math.log2(hz / 440)));
}
