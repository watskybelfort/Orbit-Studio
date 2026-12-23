/**
 * Lo que un loop dice de sí mismo en el nombre («Trap Loop 140 Fm»), cuando el
 * archivo le da la razón: si a ese tempo dura compases exactos, lo hizo quien
 * escribió el nombre, y empieza en el 1.
 *
 * El oído falla justo ahí: un acorde largo no tiene golpes de los que sacar el
 * pulso. Medido en los cuatro loops del pack: el de 140 salía a 141,7 en La bemol
 * mayor, y dos con el 1 en otro compás. Cuadrado así, se iba 85 ms por vuelta.
 * Módulo puro.
 */

import type { AnalysisSummary } from '../state/audio-analysis-summary';
import { keyFromName } from './filters';

const MIN_BPM = 60;
const MAX_BPM = 200;
/** Lo que puede sobrar o faltar: el redondeo a muestras y poco más. */
const EXACT_SEC = 0.015;
const EXACT_RATIO = 0.003;

/** El tempo del nombre con el que el archivo dura compases de cuatro exactos. */
function declaredBpm(name: string, durationSec: number): number | null {
  for (const [text] of name.matchAll(/(?<!\d)\d{2,3}(?!\d)/g)) {
    const bpm = Number(text);
    if (bpm < MIN_BPM || bpm > MAX_BPM) continue;
    const bar = 240 / bpm;
    const bars = Math.round(durationSec / bar);
    const off = Math.abs(durationSec - bars * bar);
    if (bars >= 1 && off < EXACT_SEC && off < durationSec * EXACT_RATIO) return bpm;
  }
  return null;
}

/** Lo medido, con el tempo, el 1 y la tonalidad del nombre si el archivo los confirma. */
export function withDeclared(summary: AnalysisSummary, name: string): AnalysisSummary {
  const bpm = declaredBpm(name, summary.durationSec);
  if (bpm === null || (summary.bpm === bpm && summary.bpmConfidence === 1)) return summary;
  const key = keyFromName(name);
  return {
    ...summary,
    bpm,
    bpmConfidence: 1,
    beatPeriodSec: 60 / bpm,
    firstBeatSec: 0,
    downbeatSec: 0,
    downbeatConfidence: 1,
    gridRefined: true,
    ...(key?.mode ? { keyRoot: key.root, keyMode: key.mode, keyConfidence: 1 } : null),
  };
}
