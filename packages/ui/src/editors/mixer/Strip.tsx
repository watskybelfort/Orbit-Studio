/**
 * Una tira del Mixer: color, nombre, chapas, pan, medidor, fader y M/S. El
 * destino del cable de enrutado que viene de la Playlist también es ella.
 */

import { useCallback, useRef, useState } from 'react';
import { gainToDb, tr, type MixerTrack } from '@orbit/core';
import { store } from '../../state/app';
import { MIXER_INSERT_ATTR, useRouteCable } from '../../state/route-cable';
import { Fader } from '../../widgets/Fader';
import { Knob } from '../../widgets/Knob';
import { PRINTED_BADGE, printedBadge } from './input-chain';
import { type InsertIdentity } from './insert-identity';
import { derivedFromLabel, FADER_H, formatPan } from './mixer-format';
import { FaderScale, MasterLoudness, StripMeter } from './StripMeters';

function StripName({
  index,
  name,
  rawName,
  derivedFrom,
}: {
  index: number;
  /** Lo que se pinta (de fábrica, en el idioma de la interfaz). */
  name: string;
  /** Lo guardado: lo que se edita al renombrar. */
  rawName: string;
  derivedFrom?: string;
}) {
  const [editing, setEditing] = useState(false);
  const cancelled = useRef(false);
  // Lo que se edita: el nombre derivado (para fijarlo como propio) o el
  // guardado —nunca la traducción de uno de fábrica, que se escribiría tal cual—.
  const initial = derivedFrom ? name : rawName;

  if (!editing) {
    return (
      <div
        className="strip-name"
        title={
          derivedFrom
            ? tr(
                `${name}: el nombre de lo que entra por aquí (${derivedFrom}). Doble clic: ponerle uno propio`,
                `${name}: the name of what comes in here (${derivedFrom}). Double-click: give it its own`,
              )
            : tr(`${name} (doble clic: renombrar)`, `${name} (double-click: rename)`)
        }
        onDoubleClick={() => {
          cancelled.current = false;
          setEditing(true);
        }}
      >
        {name}
      </div>
    );
  }
  return (
    <input
      className="strip-name-input"
      autoFocus
      defaultValue={initial}
      onFocus={(e) => e.currentTarget.select()}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        else if (e.key === 'Escape') {
          cancelled.current = true;
          setEditing(false);
        }
      }}
      onBlur={(e) => {
        if (cancelled.current) return;
        setEditing(false);
        const trimmed = e.currentTarget.value.trim();
        if (trimmed && trimmed !== initial) {
          store.dispatch(
            { type: 'patchMixerTrack', trackIndex: index, patch: { name: trimmed } },
            { label: tr(`Renombrar pista → "${trimmed}"`, `Rename track → "${trimmed}"`) },
          );
        }
      }}
    />
  );
}

interface StripProps {
  index: number;
  track: MixerTrack;
  selected: boolean;
  /** Muestra el puntito de send (hay otra pista seleccionada que puede enviar aquí). */
  showDot: boolean;
  sendActive: boolean;
  /** Esta pista es el routeTo de la seleccionada. */
  isRouteTarget: boolean;
  /**
   * Carpeta del rack que suma aquí, si esta pista es su bus. Se enseña porque
   * si no, el compresor de la batería vive en un "Insert 7" que no dice de
   * dónde le llega la señal: los canales no la declaran, la declara la carpeta.
   */
  busOf?: { name: string; color: string };
  /** Pistas de la Playlist cuyo audio entra por aquí (el cable de enrutado). */
  sources?: { name: string; color: string }[];
  /** Nombre y color con que se enseña (los de lo enrutado si no tiene nombre propio). */
  identity: InsertIdentity;
  onSelect: (index: number) => void;
  onToggleSend: (index: number) => void;
  onContextMenu: (e: React.MouseEvent<HTMLDivElement>, index: number) => void;
}

export function Strip({
  index,
  track,
  selected,
  showDot,
  sendActive,
  isRouteTarget,
  busOf,
  sources,
  identity,
  onSelect,
  onToggleSend,
  onContextMenu,
}: StripProps) {
  const setVolume = useCallback(
    (volume: number) => {
      store.dispatch(
        { type: 'patchMixerTrack', trackIndex: index, patch: { volume } },
        { mergeKey: `mixer:${index}:vol`, label: tr('Volumen', 'Volume') },
      );
    },
    [index],
  );

  const setPan = useCallback(
    (pan: number) => {
      store.dispatch(
        { type: 'patchMixerTrack', trackIndex: index, patch: { pan } },
        { mergeKey: `mixer:${index}:pan`, label: 'Pan' },
      );
    },
    [index],
  );

  const db = gainToDb(track.volume);
  // Destino del cable de enrutado que viene de la Playlist: todos los canales
  // se marcan mientras se arrastra, y el que está bajo la punta se ilumina.
  const cableArmed = useRouteCable((s) => s.drag !== null);
  const cableOver = useRouteCable((s) => s.drag?.hover === index);

  return (
    <div
      className={`strip${selected ? ' selected' : ''}${index === 0 ? ' master' : ''}${cableArmed ? ' cable-armed' : ''}${cableOver ? ' cable-over' : ''}`}
      {...{ [MIXER_INSERT_ATTR]: index }}
      onClick={(e) => {
        if ((e.ctrlKey || e.metaKey) && showDot) onToggleSend(index);
        else onSelect(index);
      }}
      onContextMenu={(e) => onContextMenu(e, index)}
    >
      <label
        className="strip-color"
        style={{ background: identity.color || track.color }}
        title={tr('Color de pista (clic para cambiar)', 'Track color (click to change)')}
        onClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
      >
        <input
          type="color"
          className="strip-color-input"
          value={track.color}
          onChange={(e) =>
            store.dispatch(
              { type: 'patchMixerTrack', trackIndex: index, patch: { color: e.target.value } },
              { mergeKey: `mixer:${index}:color`, label: tr('Color de pista', 'Track color') },
            )
          }
        />
      </label>
      <div className="strip-num">{index === 0 ? 'M' : index}</div>
      <StripName
        index={index}
        name={identity.name}
        rawName={identity.rawName}
        derivedFrom={identity.derived && identity.from ? derivedFromLabel(identity.from) : undefined}
      />
      {/* Fila de chapas: se reserva en todas las tiras si alguna lleva (N-04). */}
      <div className="strip-tags">
      {(() => {
        const badge = printedBadge(track);
        return badge.show ? (
          <div className="strip-printed" title={badge.title}>
            {PRINTED_BADGE}
          </div>
        ) : null;
      })()}
      {busOf && !(identity.derived && identity.from === 'carpeta') && (
        <div
          className="strip-bus"
          style={{ borderColor: busOf.color }}
          title={tr(`Bus de la carpeta "${busOf.name}" del Channel Rack`, `Bus of the "${busOf.name}" folder in the Channel Rack`)}
        >
          {busOf.name}
        </div>
      )}
      {sources && sources.length > 0 && !(identity.derived && identity.from === 'carril') && (
        <div
          className="strip-bus strip-source"
          style={{ borderColor: sources[0]!.color }}
          title={tr(`Entra el audio de: ${sources.map((s) => s.name).join(', ')} (Playlist)`, `Audio coming in from: ${sources.map((s) => s.name).join(', ')} (Playlist)`)}
        >
          ← {sources[0]!.name}{sources.length > 1 ? ` +${sources.length - 1}` : ''}
        </div>
      )}
      </div>
      <Knob
        value={track.pan}
        min={-1}
        max={1}
        defaultValue={0}
        size={22}
        format={formatPan}
        onChange={setPan}
        paramRef={{ kind: 'mixer', trackIndex: index, param: 'pan' }}
      />
      <div className="strip-fader-row">
        <StripMeter index={index} />
        <Fader
          value={track.volume}
          height={FADER_H}
          onChange={setVolume}
          paramRef={{ kind: 'mixer', trackIndex: index, param: 'volume' }}
        />
        <FaderScale />
      </div>
      <div className="strip-db">{db <= -96 ? '-∞' : db.toFixed(1)}</div>
      {index === 0 && <MasterLoudness />}
      <div className="strip-ms">
        <button
          className={`strip-btn${track.mute ? ' on-mute' : ''}`}
          title={tr('Silenciar', 'Mute')}
          onClick={(e) => {
            e.stopPropagation();
            store.dispatch(
              { type: 'patchMixerTrack', trackIndex: index, patch: { mute: !track.mute } },
              { label: track.mute ? tr('Quitar mute', 'Unmute') : tr('Silenciar', 'Mute') },
            );
          }}
        >
          M
        </button>
        <button
          className={`strip-btn${track.solo ? ' on-solo' : ''}`}
          title={tr('Solo (escuchar solo esta pista)', 'Solo (hear only this track)')}
          onClick={(e) => {
            e.stopPropagation();
            store.dispatch(
              { type: 'patchMixerTrack', trackIndex: index, patch: { solo: !track.solo } },
              { label: track.solo ? tr('Quitar solo', 'Unsolo') : tr('Solo', 'Solo') },
            );
          }}
        >
          S
        </button>
      </div>
      <div className="strip-route">
        {isRouteTarget ? (
          <span className="strip-route-arrow" title={tr('La pista seleccionada desemboca aquí', 'The selected track routes into here')}>
            ▶
          </span>
        ) : showDot ? (
          <span
            className={`strip-route-dot${sendActive ? ' active' : ''}`}
            title={tr('Ctrl+clic: alternar send desde la pista seleccionada', 'Ctrl+click: toggle a send from the selected track')}
          />
        ) : null}
      </div>
    </div>
  );
}
