/**
 * Lo que se mira en una tira y no se toca: los huecos de su medidor, las marcas en dB y
 * el LUFS en vivo del master. Las barras las pinta `MeterCanvas`, una vez para todo el
 * Mixer.
 */

import { useEffect } from 'react';
import { tr } from '@orbit/core';
import { acquireLiveLoudness, useLiveLoudness } from '../../state/live-loudness';
import { useUiStore } from '../../state/ui';
import { MeterSlot } from '../../widgets/MeterCanvas';
import { FADER_TICKS, faderTickPos, loudnessReadout, tickLabel } from './meter-scale';

/** El medidor de una pista; el del master, estéreo. */
export function StripMeter({ index }: { index: number }) {
  if (index > 0) return <MeterSlot source={`${index}`} />;
  return (
    <div
      className="master-meter"
      title={tr('Master, izquierda y derecha: pico (barra) y RMS (línea), en dBFS', 'Master, left and right: peak (bar) and RMS (line), in dBFS')}
    >
      <MeterSlot source="L" className="master-meter-bar" />
      <MeterSlot source="R" className="master-meter-bar" />
    </div>
  );
}

/** Marcas en dB, a la misma altura para el fader y para el medidor. */
export function FaderScale() {
  return (
    <div className="fader-scale" aria-hidden="true">
      {FADER_TICKS.map((db) => (
        <span key={db} className={`fader-tick${db === 0 ? ' unity' : ''}`} data-db={db} style={{ bottom: `${faderTickPos(db) * 100}%` }}>
          <span>{tickLabel(db)}</span>
        </span>
      ))}
    </div>
  );
}

/**
 * LUFS integrado del master en vivo, en el strip mismo: es lo que hace falta
 * para ver que la mezcla va camino a -14 (objetivo de streaming del
 * proyecto) SIN exportar. Vive mientras el strip del Master esté montado —
 * es decir, mientras el mixer esté abierto — igual que el Orbit Scope se
 * apaga solo al cerrar su ventana.
 */
export function MasterLoudness() {
  const integrated = useLiveLoudness((s) => s.integrated);
  const shortTerm = useLiveLoudness((s) => s.shortTerm);
  const stale = useLiveLoudness((s) => s.stale);
  const playing = useUiStore((s) => s.playing);
  useEffect(() => acquireLiveLoudness(), []);
  // «—» en silencio (nunca -120.7, y nunca en verde), el integrado separado
  // del corto plazo, y parado en gris: es la última reproducción, no lo que
  // suena (crítico externo C-10). Reglas en `meter-scale.ts`.
  const r = loudnessReadout({ integrated, shortTerm, stale, playing });
  return (
    <div className="strip-lufs" title={r.title}>
      <span className="strip-lufs-row">
        <span className="strip-lufs-key">I</span>
        <span className={`strip-lufs-val tone-${r.integrated.tone}`}>{r.integrated.text}</span>
      </span>
      <span className="strip-lufs-row">
        <span className="strip-lufs-key">{tr('C', 'S')}</span>
        <span className={`strip-lufs-val small tone-${r.shortTerm.tone}`}>{r.shortTerm.text}</span>
      </span>
      <span className="strip-lufs-label">LUFS</span>
    </div>
  );
}
