/**
 * Una tira del Mixer: color, nombre, chapas, pan, medidor, fader y M/S. El
 * destino del cable de enrutado que viene de la Playlist también es ella.
 */

import { useCallback, useRef, useState } from 'react';
import { formatGain, tr, type MixerTrack } from '@orbit/core';
import { useUiStyle } from '../../kit/use-ui-style';
import { IconPlay } from '../../icons';
import { store } from '../../state/app';
import { MIXER_INSERT_ATTR, useRouteCable } from '../../state/route-cable';
import { Fader, type FaderHandle } from '../../widgets/Fader';
import { Knob } from '../../widgets/Knob';
import { useFxDrag } from '../fx-chain/fx-drag';
import { type InsertIdentity } from './insert-identity';
import { derivedFromLabel, formatPan } from './mixer-format';
import { type StripTag } from './strip-tags';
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
        className={`strip-name ${name.length > 11 ? 'long' : ''}`}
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
  /** Qué le entra o por dónde sale, si no lo dice ya su nombre (`strip-tags.ts`). */
  tags: readonly StripTag[];
  /** No la usa nadie: su nombre va apagado. */
  idle: boolean;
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
  tags,
  idle,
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

  const soft = useUiStyle() === 'soft';
  const fader = useRef<FaderHandle>(null);
  const level = useRef<HTMLButtonElement>(null);

  // Destino del cable de enrutado que viene de la Playlist: todos los canales
  // se marcan mientras se arrastra, y el que está bajo la punta se ilumina.
  const cable = useRouteCable((s) => s.drag !== null);
  const cableOver = useRouteCable((s) => s.drag?.hover === index);
  // Y de un efecto que se arrastra desde una lista.
  const effect = useFxDrag((s) => s.drag !== null);
  const effectOver = useFxDrag((s) => s.drag?.drop?.strip === index);

  return (
    <div
      className={`strip${selected ? ' selected' : ''}${index === 0 ? ' master' : ''}${idle ? ' idle' : ''}${cable || effect ? ' cable-armed' : ''}${cableOver || effectOver ? ' cable-over' : ''}`}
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
        {tags.map((tag) => (
          <div
            key={tag.kind}
            className={tag.kind === 'printed' ? 'strip-printed' : 'strip-bus'}
            style={tag.color ? { borderColor: tag.color } : undefined}
            title={tag.title}
          >
            {tag.text}
          </div>
        ))}
      </div>
      <Knob
        value={track.pan}
        min={-1}
        max={1}
        defaultValue={0}
        size={soft ? 28 : 22}
        name="Pan"
        format={formatPan}
        onChange={setPan}
        paramRef={{ kind: 'mixer', trackIndex: index, param: 'pan' }}
      />
      <div className="strip-fader-row">
        <StripMeter index={index} />
        <Fader
          value={track.volume}
          ref={fader}
          valueRef={level}
          onChange={setVolume}
          paramRef={{ kind: 'mixer', trackIndex: index, param: 'volume' }}
        />
        <FaderScale />
      </div>
      <button
        type="button"
        className="strip-db"
        ref={level}
        title={tr('Volumen en dB (clic: escribirlo)', 'Volume in dB (click: type it)')}
        onClick={(e) => {
          e.stopPropagation();
          fader.current?.edit();
        }}
      >
        {formatGain(track.volume, { unit: '' })}
      </button>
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
            <IconPlay size={12} />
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
