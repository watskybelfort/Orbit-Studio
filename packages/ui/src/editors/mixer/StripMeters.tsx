/**
 * Lo que se mira en una tira y no se toca: el medidor de la pista, el estéreo
 * del master con su escala, las marcas del fader y el LUFS en vivo. Cada uno
 * lee su store y se repinta solo, sin arrastrar a la tira.
 */

import { useEffect } from 'react';
import { tr } from '@orbit/core';
import { acquireLiveLoudness, useLiveLoudness } from '../../state/live-loudness';
import { useUiStore } from '../../state/ui';
import { LevelMeter } from '../../widgets/LevelMeter';
import { audible } from '../../widgets/meter-ballistics';
import { useMasterMeter } from './master-meter';
import {
  FADER_TICKS,
  faderTickPos,
  loudnessReadout,
  METER_TICKS,
  meterPos,
  meterPosDb,
  tickLabel,
} from './meter-scale';
import { FADER_H } from './mixer-format';

/** Medidor aislado: solo él re-renderiza a ~20 fps con los peaks del kernel. */
export function StripMeter({ index }: { index: number }) {
  // El master lee su propio store (L/R); las pistas, sus peaks del estado de UI.
  return index === 0 ? <MasterMeter /> : <TrackMeter index={index} />;
}

function TrackMeter({ index }: { index: number }) {
  const peak = useUiStore((s) => audible(s.trackPeaks?.[index]));
  // Línea de RMS de SU pista (el kernel mide todas por frame).
  const rms = useUiStore((s) => audible(s.trackRms?.[index]));
  return <LevelMeter peak={peak} rms={rms} height={FADER_H} />;
}

/** Una barra del medidor del master: pico (relleno) y RMS (línea), en dB. */
function MasterBar({ peak, rms, side }: { peak: number; rms: number; side: string }) {
  const hot = peak > 0.89; // ≈ -1 dB
  const clip = peak >= 0.999;
  const rmsPos = rms > 0.001 ? meterPos(rms) : 0;
  return (
    <div className="meter master-meter-bar" data-side={side}>
      <div
        className={`meter-fill${hot ? ' hot' : ''}${clip ? ' clip' : ''}`}
        style={{ height: `${meterPos(peak) * 100}%` }}
      />
      {rmsPos > 0 && <div className="meter-rms" style={{ bottom: `${rmsPos * 100}%` }} />}
    </div>
  );
}

/**
 * El medidor del master, estéreo y en dB con su escala (crítico externo C-10):
 * L y R de −60 dBFS a 0, con marcas. Lee `useMasterMeter` (lo llena
 * `state/app.ts` con `masterPeaks`/`masterRms` del kernel); el de las pistas
 * sigue siendo el lineal de siempre.
 */
function MasterMeter() {
  const peakL = useMasterMeter((s) => s.peakL);
  const peakR = useMasterMeter((s) => s.peakR);
  const rmsL = useMasterMeter((s) => s.rmsL);
  const rmsR = useMasterMeter((s) => s.rmsR);
  return (
    <div
      className="master-meter"
      style={{ height: FADER_H }}
      title={tr('Master L/R: pico (relleno) y RMS (línea), en dBFS', 'Master L/R: peak (fill) and RMS (line), in dBFS')}
    >
      <div className="master-meter-scale" aria-hidden="true">
        {METER_TICKS.map((db) => (
          <span key={db} className="master-meter-tick" style={{ bottom: `${meterPosDb(db) * 100}%` }}>
            {tickLabel(db)}
          </span>
        ))}
      </div>
      <MasterBar peak={peakL} rms={rmsL} side="L" />
      <MasterBar peak={peakR} rms={rmsR} side="R" />
    </div>
  );
}

/** Marcas en dB al lado del fader, con el mismo mapeo que su pulgar. */
export function FaderScale() {
  return (
    <div className="fader-scale" style={{ height: FADER_H }} aria-hidden="true">
      {FADER_TICKS.map((db) => (
        <span key={db} className={`fader-tick${db === 0 ? ' unity' : ''}`} style={{ bottom: `${faderTickPos(db) * 100}%` }}>
          {tickLabel(db)}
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
