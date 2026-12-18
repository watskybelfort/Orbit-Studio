/**
 * Mixer estilo FL Studio.
 *
 * Izquierda: fila horizontal scrolleable de strips (índice 0 = Master).
 * Derecha: panel (220–300 px, cede ancho con la ventana estrecha y se pliega
 * con su botón ›) con la cadena de 10 slots de efectos de la pista
 * seleccionada.
 *
 * Interacciones:
 * - Clic en un strip: seleccionar. Doble clic en el nombre: renombrar.
 * - Ctrl+clic en otro strip: alterna un SEND de la pista seleccionada (0.7).
 * - Clic derecho en otro strip: menú "Enrutar aquí" (cambia routeTo).
 * - Cadena: "+" inserta efecto (por familias y con buscador, `EffectMenu`);
 *   clic en el nombre expande su editor inline
 *   con perillas generadas desde EFFECT_PARAMS. El Orbit Autotune abre su
 *   panel propio (`editors/autotune`) en una ventana flotante con sitio.
 * - Entrada (v3.20): cuatro huecos ENCIMA de los inserts cuyos efectos se
 *   aplican a la voz antes de grabarla (la toma sale impresa). El «⋯» de cada
 *   slot lo pasa de una cadena a otra; la pista que graba así lleva la
 *   insignia IMPRESO en su strip. Comandos en `input-chain.ts`.
 *
 * Toda mutación pasa por store.dispatch (bus de comandos); las ráfagas de
 * perilla/fader se funden en un solo undo vía mergeKey.
 */

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { MIXER_INSERT_ATTR, playlistSourcesByInsert, useRouteCable } from '../../state/route-cable';
import { notifyBanner } from '../../state/bounce';
import {
  EQ_MAX,
  EQ_MIN,
  EFFECT_LABELS,
  EFFECT_PARAMS,
  MIXER_SLOTS,
  SEND_PARTS,
  SEND_PART_LABELS,
  SEND_PART_SHORT,
  SEND_TAPS,
  SEND_TAP_LABELS,
  busTracks,
  describeSend,
  resolveSend,
  sendIsShaped,
  gainToDb,
  getLocale,
  newId,
  tr,
  type EffectKind,
  type EffectSlot,
  type MixerTrack,
  type ParamSpec,
  type Project,
  type Send,
  type SendPart,
  type SendTap,
} from '@orbit/core';
import { reportActivity } from '../../collab/presence';
import { engine, ensureAudioReady, store } from '../../state/app';
import { acquireLiveLoudness, useLiveLoudness } from '../../state/live-loudness';
import { defaultPluginParams } from '../../state/plugin-parse';
import { usePluginsStore, type PluginInfo } from '../../state/plugins';
import { EffectPluginView } from '../../plugins/PluginView';
import { acquireScopeTracked, isScopeTrackActive } from '../../state/scope-track';
import { toggleTrackCapture, useTrackCapture } from '../../state/track-capture';
import { useProject } from '../../state/useProject';
import { useUiStore } from '../../state/ui';
import { applyVoiceOverBeat } from '../../state/flow-match';
import { lastLocalUndo, toast, toastWithUndo } from '../../state/toasts';
import { insertIdentity, type InsertIdentity } from './insert-identity';
import {
  insertEffectParams,
  VOCAL_STYLES,
  vocalChainCommand,
  vocalChainInsertsNeeded,
  vocalChainPlan,
  vocalChainPrints,
  type VocalStyle,
} from './vocal-chain';
import {
  INPUT_SECTION_LABEL,
  MOVE_TO_INPUT_LABEL,
  MOVE_TO_INSERTS_LABEL,
  PRINTED_BADGE,
  chainSlots,
  moveSlotLabel,
  patchSlotCommand,
  printedBadge,
  setSlotCommand,
  slotMenuEntries,
  slotMergeKey,
  slotParamCommand,
  type MixerChain,
} from './input-chain';
import { AutotunePanel } from '../autotune';
import { FloatingPanel } from '../../widgets/FloatingPanel';
import { EffectMenu } from './EffectMenu';
import { isVoiceName } from './effect-groups';
import { readBeatKey } from '../../state/flow-tune';
import { freqToBin, SpectrumAnalyzer, SPECTRUM_DB_FLOOR } from '../../scope/spectrum';
import { onThemeVersionChange } from '../../theme/useThemeVersion';
import { backingSize, fitCanvas, TokenCache } from '../canvas/canvas-paint';
import { snapToDevice } from '../canvas/playhead-layer';
import { eqCurveKey, maxAbsDelta, SpectrumGate } from './spectrum-gate';
import { setAutoRoute, spreadToInsertsCommand, useAutoRoute } from './auto-route';
import { useMasterMeter } from './master-meter';
import { localizedDefaultName } from '../../i18n/default-names';
import {
  FADER_TICKS,
  faderTickPos,
  loudnessReadout,
  METER_TICKS,
  meterPos,
  meterPosDb,
  tickLabel,
} from './meter-scale';
import { Fader } from '../../widgets/Fader';
import { Knob } from '../../widgets/Knob';
import { LevelMeter } from '../../widgets/LevelMeter';
import { MenuPortal } from '../../widgets/MenuPortal';
import { channelParamLabel, channelParamOption } from '../channel/param-labels';
import './mixer.css';

// Los efectos insertables, por familias y con buscador, los pinta `EffectMenu`
// (reglas en `effect-groups.ts`); los slots 'plugin' entran desde su sección
// «Mis plugins» con su pluginId (no como kind suelto).
const FADER_H = 140;
const SEND_DEFAULT = 0.7;

// ── Helpers de formato ───────────────────────────────────────────────────────

function formatPan(v: number): string {
  const p = Math.round(v * 100);
  if (p === 0) return 'C';
  return p < 0 ? `${-p}L` : `${p}R`;
}

/** Etiqueta de una perilla: en español la de core tal cual; en inglés, traducida. */
function paramLabel(label: string): string {
  return getLocale() === 'en' ? channelParamLabel(label) : label;
}

/** De dónde sale el nombre derivado de un insert, para su tooltip. */
function derivedFromLabel(from: NonNullable<InsertIdentity['from']>): string {
  if (from === 'carril') return tr('carril de la Playlist', 'Playlist lane');
  if (from === 'canal') return tr('canal', 'channel');
  return tr('carpeta', 'folder');
}

function formatParam(spec: ParamSpec, v: number): string {
  if (spec.options) {
    const i = Math.min(spec.options.length - 1, Math.max(0, Math.round(v)));
    return channelParamOption(spec.options[i] ?? '');
  }
  if (spec.unit === 'Hz') return v >= 1000 ? `${(v / 1000).toFixed(1)} kHz` : `${Math.round(v)} Hz`;
  if (spec.unit === 's') return v < 1 ? `${Math.round(v * 1000)} ms` : `${v.toFixed(2)} s`;
  if (spec.unit === 'dB') return `${v.toFixed(1)} dB`;
  if (spec.unit === 'st') return `${v.toFixed(1)} st`;
  const r = Math.round(v * 100) / 100;
  return spec.unit ? `${r} ${spec.unit}` : `${r}`;
}

function trackLabel(index: number, mixer: MixerTrack[]): string {
  if (index === 0) return 'Master';
  const name = mixer[index]?.name;
  return name === undefined ? `#${index}` : localizedDefaultName(name);
}

/** Nombre visible de un slot: los kind 'plugin' toman el del registro. */
function slotLabel(slot: EffectSlot, plugins: PluginInfo[]): string {
  if (slot.kind !== 'plugin') return EFFECT_LABELS[slot.kind];
  return plugins.find((p) => p.id === slot.pluginId)?.name ?? EFFECT_LABELS.plugin;
}

// ── Menú flotante (efectos / routing) ────────────────────────────────────────

/**
 * Menús del mixer, por portal.
 *
 * Antes se colocaban a mano contra `window.innerWidth/innerHeight` de la
 * ventana PRINCIPAL: con el mixer desacoplado en su propia ventana, el menú se
 * recortaba contra un viewport que no era el suyo y podía acabar fuera de
 * pantalla. MenuPortal lo mide dentro de la ventana del ancla y lo pinta en su
 * <body>, fuera del `overflow: hidden` de la ventana interna.
 */
function FloatingMenu({
  x,
  y,
  anchor,
  onClose,
  className = 'mixer-menu',
  children,
}: {
  x: number;
  y: number;
  anchor: Element | null;
  onClose: () => void;
  /** Clase del marco: la de los menús de lista por defecto. */
  className?: string;
  children: ReactNode;
}) {
  return (
    <MenuPortal anchor={anchor} x={x} y={y} onClose={onClose} className={className}>
      {children}
    </MenuPortal>
  );
}

// ── Strip ────────────────────────────────────────────────────────────────────

/** Medidor aislado: solo él re-renderiza a ~20 fps con los peaks del kernel. */
function StripMeter({ index }: { index: number }) {
  // El master lee su propio store (L/R); las pistas, sus peaks del estado de UI.
  return index === 0 ? <MasterMeter /> : <TrackMeter index={index} />;
}

function TrackMeter({ index }: { index: number }) {
  const peak = useUiStore((s) => (s.trackPeaks ? (s.trackPeaks[index] ?? 0) : 0));
  // Línea de RMS de SU pista (el kernel mide todas por frame).
  const rms = useUiStore((s) => s.trackRms?.[index]);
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
function FaderScale() {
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
function MasterLoudness() {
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

function Strip({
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

// ── Analizador del Orbit EQ: espectro en vivo + curva de respuesta ───────────

const FREQ_MIN = 20;
/** Escala vertical de la curva de respuesta: ±18 dB (0 dB al centro). */
const CURVE_DB = 18;

/**
 * Coeficientes RBJ (a0 normalizado a 1), réplica EXACTA de las fórmulas de
 * dsp/filters.ts del motor para que la curva pinte lo que suena.
 */
interface BiquadCoefs { b0: number; b1: number; b2: number; a1: number; a2: number }

function rbjLowpass(f: number, q: number, sr: number): BiquadCoefs {
  const w = (2 * Math.PI * Math.min(f, sr * 0.49)) / sr;
  const cw = Math.cos(w);
  const alpha = Math.sin(w) / (2 * q);
  const a0 = 1 + alpha;
  const b0 = ((1 - cw) / 2) / a0;
  return { b0, b1: (1 - cw) / a0, b2: b0, a1: (-2 * cw) / a0, a2: (1 - alpha) / a0 };
}

function rbjHighpass(f: number, q: number, sr: number): BiquadCoefs {
  const w = (2 * Math.PI * Math.min(f, sr * 0.49)) / sr;
  const cw = Math.cos(w);
  const alpha = Math.sin(w) / (2 * q);
  const a0 = 1 + alpha;
  const b0 = ((1 + cw) / 2) / a0;
  return { b0, b1: (-(1 + cw)) / a0, b2: b0, a1: (-2 * cw) / a0, a2: (1 - alpha) / a0 };
}

function rbjPeaking(f: number, db: number, q: number, sr: number): BiquadCoefs {
  const A = Math.pow(10, db / 40);
  const w = (2 * Math.PI * Math.min(f, sr * 0.49)) / sr;
  const cw = Math.cos(w);
  const alpha = Math.sin(w) / (2 * q);
  const a0 = 1 + alpha / A;
  return {
    b0: (1 + alpha * A) / a0,
    b1: (-2 * cw) / a0,
    b2: (1 - alpha * A) / a0,
    a1: (-2 * cw) / a0,
    a2: (1 - alpha / A) / a0,
  };
}

function rbjLowShelf(f: number, db: number, sr: number): BiquadCoefs {
  const A = Math.pow(10, db / 40);
  const w = (2 * Math.PI * Math.min(f, sr * 0.49)) / sr;
  const cw = Math.cos(w);
  const sw = Math.sin(w);
  const S = 1;
  const alpha = (sw / 2) * Math.sqrt((A + 1 / A) * (1 / S - 1) + 2);
  const twoSqrtAAlpha = 2 * Math.sqrt(A) * alpha;
  const a0 = A + 1 + (A - 1) * cw + twoSqrtAAlpha;
  return {
    b0: (A * (A + 1 - (A - 1) * cw + twoSqrtAAlpha)) / a0,
    b1: (2 * A * (A - 1 - (A + 1) * cw)) / a0,
    b2: (A * (A + 1 - (A - 1) * cw - twoSqrtAAlpha)) / a0,
    a1: (-2 * (A - 1 + (A + 1) * cw)) / a0,
    a2: (A + 1 + (A - 1) * cw - twoSqrtAAlpha) / a0,
  };
}

function rbjHighShelf(f: number, db: number, sr: number): BiquadCoefs {
  const A = Math.pow(10, db / 40);
  const w = (2 * Math.PI * Math.min(f, sr * 0.49)) / sr;
  const cw = Math.cos(w);
  const sw = Math.sin(w);
  const S = 1;
  const alpha = (sw / 2) * Math.sqrt((A + 1 / A) * (1 / S - 1) + 2);
  const twoSqrtAAlpha = 2 * Math.sqrt(A) * alpha;
  const a0 = A + 1 - (A - 1) * cw + twoSqrtAAlpha;
  return {
    b0: (A * (A + 1 + (A - 1) * cw + twoSqrtAAlpha)) / a0,
    b1: (-2 * A * (A - 1 + (A + 1) * cw)) / a0,
    b2: (A * (A + 1 + (A - 1) * cw - twoSqrtAAlpha)) / a0,
    a1: (2 * (A - 1 - (A + 1) * cw)) / a0,
    a2: (A + 1 - (A - 1) * cw - twoSqrtAAlpha) / a0,
  };
}

/**
 * Etapas activas del Orbit EQ como biquads RBJ. Mismo orden y mismos umbrales
 * de activación que EqUnit (dsp/effects.ts): HP si > 22 Hz, LP si < 19.5 kHz.
 */
function eqStages(p: Record<string, number>, sr: number): BiquadCoefs[] {
  const stages: BiquadCoefs[] = [];
  const hp = p['hpFreq'] ?? 20;
  const lp = p['lpFreq'] ?? 20000;
  if (hp > 22) stages.push(rbjHighpass(hp, 0.707, sr));
  stages.push(rbjLowShelf(p['lowFreq'] ?? 120, p['lowGain'] ?? 0, sr));
  stages.push(rbjPeaking(p['midFreq'] ?? 1000, p['midGain'] ?? 0, p['midQ'] ?? 1, sr));
  stages.push(rbjHighShelf(p['highFreq'] ?? 6000, p['highGain'] ?? 0, sr));
  if (lp < 19500) stages.push(rbjLowpass(lp, 0.707, sr));
  return stages;
}

/** Magnitud |H(e^jw)| en dB de un biquad a la frecuencia f. */
function biquadDb(c: BiquadCoefs, f: number, sr: number): number {
  const w = (2 * Math.PI * f) / sr;
  const cw = Math.cos(w);
  const c2w = Math.cos(2 * w);
  const num =
    c.b0 * c.b0 + c.b1 * c.b1 + c.b2 * c.b2 +
    2 * (c.b0 * c.b1 + c.b1 * c.b2) * cw + 2 * c.b0 * c.b2 * c2w;
  const den =
    1 + c.a1 * c.a1 + c.a2 * c.a2 +
    2 * (c.a1 + c.a1 * c.a2) * cw + 2 * c.a2 * c2w;
  return 10 * Math.log10(Math.max(1e-12, num) / Math.max(1e-12, den));
}

/**
 * Canvas del Orbit EQ: espectro en vivo de la pista (tap del kernel) con la
 * curva de respuesta del EQ superpuesta. Mientras está montado redirige el
 * scope a su pista; si el Orbit Scope está abierto a la vez, el último gana.
 */
function EqAnalyzer({ trackIndex, slotIndex }: { trackIndex: number; slotIndex: number }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    ensureAudioReady();
    // Préstamo con recuento: el tap del kernel es uno solo y lo comparte con la
    // ventana del Orbit Scope. Al plegar este EQ, el tap vuelve a quien lo
    // tuviera antes en vez de apagarse y dejar al otro en blanco.
    const releaseScope = acquireScopeTracked(trackIndex);
    let raf = 0;

    const spectrum = new SpectrumAnalyzer();
    const painter = createSpectrumPainter(spectrum);
    /** Curva del EQ por columna de dispositivo, rehecha solo si cambian sus parámetros o el tamaño. */
    let curve: { key: string; ys: Float32Array } | null = null;

    const drawLoop = () => {
      raf = requestAnimationFrame(drawLoop);
      const canvas = canvasRef.current;
      const wrap = wrapRef.current;
      if (!canvas || !wrap) return;
      const w = wrap.clientWidth;
      const h = wrap.clientHeight;
      if (w === 0 || h === 0) return;

      // Igual que el Orbit Scope: si otra vista se llevó el tap por delante,
      // no se dibuja el audio de una pista ajena como si fuera la de aquí.
      const owns = isScopeTrackActive(trackIndex);
      const frame = owns ? useUiStore.getState().scopeFrame : null;
      const sr = engine.sampleRate;
      // Params en vivo del store (la perilla mueve la curva en el mismo frame).
      const slot = store.project.mixer[trackIndex]?.slots[slotIndex];
      const eqKey = slot?.kind === 'eq' ? eqCurveKey(slot.params) : '';
      const paint = painter.begin(canvas, w, h, frame, `${owns ? 1 : 0}|${sr}|${eqKey}`);
      if (!paint) return;
      const { ctx, col, cols } = paint;
      const accent = col('--accent');
      const dim = col('--text-dim');
      const line = col('--border');
      const font = col('font-family');

      ctx.clearRect(0, 0, w, h);
      ctx.strokeStyle = line;
      ctx.strokeRect(0.5, 0.5, w - 1, h - 1);

      const nyquist = sr / 2;
      const logMin = Math.log10(FREQ_MIN);
      const logMax = Math.log10(nyquist);
      const xToFreq = (x: number) => Math.pow(10, logMin + (x / w) * (logMax - logMin));
      const freqToX = (f: number) =>
        ((Math.log10(Math.max(FREQ_MIN, f)) - logMin) / (logMax - logMin)) * w;

      // Rejilla de frecuencias
      ctx.fillStyle = dim;
      ctx.font = `9px ${font}`;
      for (const f of [100, 1000, 10000]) {
        const x = paint.snap(freqToX(f));
        ctx.globalAlpha = 0.3;
        ctx.fillRect(x, 0, paint.hair, h);
        ctx.globalAlpha = 1;
        ctx.fillText(f >= 1000 ? `${f / 1000}k` : String(f), x + 3, h - 3);
      }

      // ── Espectro en vivo (relleno translúcido) ──
      if (frame) {
        paint.spectrumPath(xToFreq, sr);
        ctx.fillStyle = accent;
        ctx.globalAlpha = 0.35;
        ctx.fill();
        ctx.globalAlpha = 1;
      } else if (!owns) {
        ctx.fillStyle = dim;
        ctx.font = `9px ${font}`;
        ctx.fillText(tr('En pausa — Orbit Scope u otra pista tiene el tap', 'Paused — Orbit Scope or another track has the tap'), 6, h / 2);
      }

      // ── Curva de respuesta del EQ (±18 dB, línea de 0 dB al centro) ──
      const dbToY = (db: number) =>
        h / 2 - (Math.max(-CURVE_DB, Math.min(CURVE_DB, db)) / CURVE_DB) * (h / 2 - 4);
      ctx.strokeStyle = dim;
      ctx.globalAlpha = 0.5;
      ctx.beginPath();
      ctx.moveTo(0, dbToY(0) + 0.5);
      ctx.lineTo(w, dbToY(0) + 0.5);
      ctx.stroke();
      ctx.globalAlpha = 1;

      if (slot?.kind === 'eq') {
        // Una columna por píxel de DISPOSITIVO (antes, por píxel CSS): la curva
        // sale lisa en HiDPI. Solo se recalcula si cambian sus parámetros, la
        // frecuencia de muestreo o el tamaño.
        const key = `${eqKey}${sr}|${w}x${h}|${cols}`;
        if (!curve || curve.key !== key) {
          const stages = eqStages(slot.params, sr);
          const ys = new Float32Array(cols + 1);
          for (let i = 0; i <= cols; i++) {
            const f = xToFreq((i / cols) * w);
            let db = 0;
            for (const c of stages) db += biquadDb(c, f, sr);
            ys[i] = dbToY(db);
          }
          curve = { key, ys };
        }
        ctx.strokeStyle = accent;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        for (let i = 0; i <= cols; i++) {
          const x = (i / cols) * w;
          if (i === 0) ctx.moveTo(x, curve.ys[i]!);
          else ctx.lineTo(x, curve.ys[i]!);
        }
        ctx.stroke();
        ctx.lineWidth = 1;
      }
    };
    raf = requestAnimationFrame(drawLoop);

    return () => {
      cancelAnimationFrame(raf);
      painter.dispose();
      releaseScope();
    };
  }, [trackIndex, slotIndex]);

  return (
    <div className="eq-viz" ref={wrapRef}>
      <canvas ref={canvasRef} />
    </div>
  );
}

/**
 * Lo común a los dos espectros en vivo (Orbit EQ y pista seleccionada):
 * búfer del lienzo redondeado y con su escala exacta, colores leídos una vez
 * por tema y la puerta que decide si este fotograma alimenta la FFT y si
 * pinta (`spectrum-gate.ts`). Vive lo que el efecto del bucle: se crea al
 * montar y `dispose()` da de baja el aviso de tema.
 */
function createSpectrumPainter(spectrum: SpectrumAnalyzer) {
  const tokens = new TokenCache();
  const gate = new SpectrumGate();
  /** Espectro de antes de alimentar la FFT, para medir cuánto se movió. */
  const before = new Float32Array(spectrum.db.length);
  // Contador de tema propio: el bucle vive fuera de React, así que en vez de
  // `useThemeVersion` se escucha el mismo aviso directamente.
  let theme = 0;
  const offTheme = onThemeVersionChange(() => {
    theme += 1;
  });
  return {
    /**
     * Prepara el fotograma: alimenta la FFT si toca y decide si se pinta.
     * Devuelve `null` si no hay nada que repintar (el lienzo ya muestra esto).
     */
    begin(canvas: HTMLCanvasElement, w: number, h: number, frame: Float32Array | null, scene: string) {
      let moved = false;
      if (frame && gate.shouldFeed(frame)) {
        before.set(spectrum.db);
        spectrum.update(frame);
        moved = gate.fed(frame, maxAbsDelta(before, spectrum.db));
      }
      const dpr = (canvas.ownerDocument.defaultView ?? window).devicePixelRatio || 1;
      const want = backingSize(w, h, dpr);
      const fullScene = `${want.width}x${want.height}|${theme}|${frame ? 1 : 0}|${scene}`;
      if (!gate.shouldPaint(fullScene, moved)) return null;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      const size = fitCanvas(canvas, w, h, dpr);
      ctx.setTransform(size.scaleX, 0, 0, size.scaleY, 0, 0);
      tokens.sync(theme, canvas.ownerDocument);
      let style: CSSStyleDeclaration | null = null;
      const read = (name: string) => (style ??= getComputedStyle(canvas)).getPropertyValue(name);
      const scale = size.scaleX;
      /** Columnas de dispositivo a lo ancho: el espectro y la curva van a esa resolución. */
      const cols = Math.max(1, Math.round(w * scale));
      return {
        ctx,
        cols,
        col: (name: string) => tokens.get(name, read),
        /** Línea fina de un número entero de píxeles de dispositivo. */
        hair: Math.max(1, Math.round(scale)) / scale,
        /** x alineada a la columna de dispositivo (líneas nítidas). */
        snap: (x: number) => snapToDevice(x, scale),
        /** Traza el contorno del espectro (cerrado contra el suelo) como trayecto actual. */
        spectrumPath(xToFreq: (x: number) => number, sr: number) {
          const db = spectrum.db;
          ctx.beginPath();
          ctx.moveTo(0, h);
          for (let i = 0; i <= cols; i++) {
            const x = (i / cols) * w;
            const mag = db[freqToBin(xToFreq(x), spectrum.fftN, sr)]!;
            ctx.lineTo(x, Math.min(h, (mag / SPECTRUM_DB_FLOOR) * h));
          }
          ctx.lineTo(w, h);
          ctx.closePath();
        },
      };
    },
    dispose() {
      offTheme();
    },
  };
}

/**
 * Espectro en vivo de la pista seleccionada, SIEMPRE visible en el panel de
 * cadena — a diferencia de `EqAnalyzer`, no hace falta insertar ni abrir un
 * EQ para verlo. Es lo que hace falta para encontrar dónde choca el 808 con
 * el bombo sin exportar: seleccioná la pista y mirá dónde se pisa la energía.
 *
 * Mismo tap y misma FFT que el Orbit Scope y el EQ (`SpectrumAnalyzer`,
 * `acquireScopeTracked`): si otra vista pidió el tap después, este panel se
 * queda en pausa en vez de mostrar el audio de una pista ajena.
 */
function TrackSpectrum({ trackIndex }: { trackIndex: number }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    ensureAudioReady();
    const releaseScope = acquireScopeTracked(trackIndex);
    let raf = 0;
    const spectrum = new SpectrumAnalyzer();
    const painter = createSpectrumPainter(spectrum);

    const drawLoop = () => {
      raf = requestAnimationFrame(drawLoop);
      const canvas = canvasRef.current;
      const wrap = wrapRef.current;
      if (!canvas || !wrap) return;
      const w = wrap.clientWidth;
      const h = wrap.clientHeight;
      if (w === 0 || h === 0) return;

      const owns = isScopeTrackActive(trackIndex);
      const frame = owns ? useUiStore.getState().scopeFrame : null;
      const sr = engine.sampleRate;
      const paint = painter.begin(canvas, w, h, frame, `${owns ? 1 : 0}|${sr}`);
      if (!paint) return;
      const { ctx, col } = paint;
      const accent = col('--accent');
      const dim = col('--text-dim');
      const line = col('--border');
      const font = col('font-family');

      ctx.clearRect(0, 0, w, h);
      ctx.strokeStyle = line;
      ctx.strokeRect(0.5, 0.5, w - 1, h - 1);

      const nyquist = sr / 2;
      const logMin = Math.log10(FREQ_MIN);
      const logMax = Math.log10(nyquist);
      const freqToX = (f: number) =>
        ((Math.log10(Math.max(FREQ_MIN, f)) - logMin) / (logMax - logMin)) * w;

      ctx.fillStyle = dim;
      ctx.font = `9px ${font}`;
      for (const f of [60, 250, 1000, 5000, 12000]) {
        const x = paint.snap(freqToX(f));
        ctx.globalAlpha = 0.3;
        ctx.fillRect(x, 0, paint.hair, h);
        ctx.globalAlpha = 1;
        ctx.fillText(f >= 1000 ? `${f / 1000}k` : String(f), x + 3, h - 3);
      }

      if (frame) {
        paint.spectrumPath((x) => Math.pow(10, logMin + (x / w) * (logMax - logMin)), sr);
        ctx.fillStyle = accent;
        ctx.globalAlpha = 0.4;
        ctx.fill();
        ctx.globalAlpha = 1;
      } else if (!owns) {
        ctx.fillStyle = dim;
        ctx.font = `9px ${font}`;
        ctx.fillText(tr('En pausa — el Orbit Scope tiene el tap abierto', 'Paused — the Orbit Scope has the tap open'), 6, h / 2);
      }
    };
    raf = requestAnimationFrame(drawLoop);

    return () => {
      cancelAnimationFrame(raf);
      painter.dispose();
      releaseScope();
    };
  }, [trackIndex]);

  return (
    <div className="track-spectrum" ref={wrapRef}>
      <canvas ref={canvasRef} />
    </div>
  );
}

// ── Editor de un efecto (perillas desde EFFECT_PARAMS) ───────────────────────

function EffectEditor({
  trackIndex,
  slotIndex,
  slot,
  mixer,
  chain = 'insert',
}: {
  trackIndex: number;
  slotIndex: number;
  slot: EffectSlot;
  mixer: MixerTrack[];
  /**
   * Cadena del slot. Los de ENTRADA no se automatizan (no se reproducen: se
   * graban) y no tienen analizador de EQ ni vista de plugin, que leen inserts.
   */
  chain?: MixerChain;
}) {
  const input = chain === 'input';
  // Los plugins JS declaran sus perillas en su archivo: specs del registro.
  const plugins = usePluginsStore((s) => s.plugins);
  const sources = usePluginsStore((s) => s.sources);
  const plugin = slot.kind === 'plugin' ? plugins.find((p) => p.id === slot.pluginId) : undefined;
  const specs = slot.kind === 'plugin' ? (plugin?.params ?? []) : EFFECT_PARAMS[slot.kind];
  const pluginMissing = slot.kind === 'plugin' && !plugin;
  // Vista propia del plugin: solo si el archivo declara `createView`. El
  // código NO se ejecuta aquí — viaja como texto al worker de la vista.
  const pluginSource = plugin?.view ? sources.get(plugin.id) : undefined;

  return (
    <div className="fx-editor">
      {slot.kind === 'eq' && !input && <EqAnalyzer trackIndex={trackIndex} slotIndex={slotIndex} />}
      {plugin?.view && pluginSource && !input && (
        <EffectPluginView
          pluginId={plugin.id}
          source={pluginSource}
          view={plugin.view}
          paramKeys={plugin.params.map((p) => p.key)}
          defaults={defaultPluginParams(plugin.params)}
          trackIndex={trackIndex}
          slotIndex={slotIndex}
        />
      )}
      {pluginMissing && (
        <div className="fx-warn">
          {tr('Plugin no encontrado:', 'Plugin not found:')} {slot.pluginId ?? tr('(sin id)', '(no id)')}
        </div>
      )}
      {specs.length === 0 && slot.kind !== 'compressor' && !pluginMissing && (
        <div className="fx-empty">{tr('Sin parámetros.', 'No parameters.')}</div>
      )}
      {specs.map((spec) =>
        spec.options ? (
          <div className="fx-opt" key={spec.key}>
            <select
              className="mixer-select"
              value={Math.min(
                spec.options.length - 1,
                Math.max(0, Math.round(slot.params[spec.key] ?? spec.default)),
              )}
              onChange={(e) =>
                store.dispatch(
                  slotParamCommand(chain, trackIndex, slotIndex, spec.key, Number(e.target.value)),
                  { label: tr(`Efecto: ${paramLabel(spec.label)}`, `Effect: ${paramLabel(spec.label)}`) },
                )
              }
            >
              {spec.options.map((opt, oi) => (
                <option key={opt} value={oi}>
                  {channelParamOption(opt)}
                </option>
              ))}
            </select>
            <span className="knob-label">{paramLabel(spec.label)}</span>
          </div>
        ) : (
          <Knob
            key={spec.key}
            value={slot.params[spec.key] ?? spec.default}
            min={spec.min}
            max={spec.max}
            defaultValue={spec.default}
            curve={spec.curve}
            label={paramLabel(spec.label)}
            size={30}
            format={(v) => formatParam(spec, v)}
            onChange={(v) =>
              store.dispatch(
                slotParamCommand(chain, trackIndex, slotIndex, spec.key, v),
                { mergeKey: slotMergeKey(chain, trackIndex, slotIndex, spec.key), label: paramLabel(spec.label) },
              )
            }
            // Los plugins JS declaran sus rangos fuera del registro de params:
            // sin spec, automatización y LFO no sabrían desnormalizar. Y la
            // entrada no se automatiza: no hay ParamRef de un slot de entrada.
            paramRef={
              slot.kind === 'plugin' || input
                ? undefined
                : { kind: 'effect', trackIndex, slotIndex, param: spec.key }
            }
          />
        ),
      )}
      {slot.kind === 'compressor' && !input && (
        <label className="fx-side">
          <span>Sidechain</span>
          <select
            className="mixer-select"
            value={slot.sidechainSource ?? -1}
            onChange={(e) => {
              const v = Number(e.target.value);
              store.dispatch(
                {
                  type: 'patchEffect',
                  trackIndex,
                  slotIndex,
                  patch: { sidechainSource: v < 0 ? undefined : v },
                },
                { label: 'Sidechain' },
              );
            }}
          >
            <option value={-1}>{tr('Ninguno', 'None')}</option>
            {mixer.map((t, ti) =>
              ti === 0 ? null : (
                <option key={t.id} value={ti}>
                  {ti} — {t.name}
                </option>
              ),
            )}
          </select>
        </label>
      )}
    </div>
  );
}

// ── Panel de cadena (pista seleccionada) ─────────────────────────────────────

function ChainPanel({
  trackIndex,
  track,
  mixer,
  identity,
  projectKey,
  onFold,
}: {
  trackIndex: number;
  track: MixerTrack;
  mixer: MixerTrack[];
  identity: InsertIdentity;
  projectKey: Project['key'];
  /** Pliega el panel para dejar sitio a los canales (ventana estrecha). */
  onFold: () => void;
}) {
  /** Slot con el editor de perillas abierto (en su cadena). */
  const [expanded, setExpanded] = useState<{ chain: MixerChain; slot: number } | null>(null);
  /** Vista previa de la cadena vocal: el estilo elegido y dónde anclar el panel. */
  const [vocalMenu, setVocalMenu] = useState<{ x: number; y: number; anchor: Element } | null>(null);
  const [vocalStyle, setVocalStyle] = useState<VocalStyle>('trap');
  /** «Imprimir el autotune al grabar»: puesto de fábrica (docs/AUTOTUNE.md §3.4). */
  const [vocalPrint, setVocalPrint] = useState(true);
  const [fxMenu, setFxMenu] = useState<{
    chain: MixerChain;
    slot: number;
    x: number;
    y: number;
    anchor: Element;
  } | null>(null);
  /** El menú «⋯» de un slot (mover entre entrada e inserts). */
  const [slotMenu, setSlotMenu] = useState<{
    chain: MixerChain;
    slot: number;
    x: number;
    y: number;
    anchor: Element;
  } | null>(null);
  /** El panel del Orbit Autotune abierto, en una ventana flotante. */
  const [tunePanel, setTunePanel] = useState<{
    chain: MixerChain;
    slot: number;
    x: number;
    y: number;
    anchor: Element;
  } | null>(null);
  /** Qué envío tiene abierto su panel de "qué lleva". */
  const [sendMenu, setSendMenu] = useState<{
    x: number;
    y: number;
    trackIndex: number;
    target: number;
  } | null>(null);
  const plugins = usePluginsStore((s) => s.plugins);
  const capturing = useTrackCapture((s) => s.trackIndex === trackIndex);
  const captureSeconds = useTrackCapture((s) => s.seconds);
  const captureError = useTrackCapture((s) => s.error);

  /** patchMixerTrack con mergeKey: el arrastre de la perilla es un solo undo. */
  const patchTrack = useCallback(
    (patch: Partial<MixerTrack>, label: string, key: string) => {
      store.dispatch(
        { type: 'patchMixerTrack', trackIndex, patch },
        { label, mergeKey: `mixer:${trackIndex}:${key}` },
      );
    },
    [trackIndex],
  );

  // Cambiar de pista cierra editor y menú (los slots son de otra cadena).
  useEffect(() => {
    setExpanded(null);
    setFxMenu(null);
    setSlotMenu(null);
    setTunePanel(null);
  }, [trackIndex]);

  const insert = useCallback(
    (slotIndex: number, kind: EffectKind, chain: MixerChain) => {
      const slot: EffectSlot = {
        id: newId(),
        kind,
        enabled: true,
        mix: 1,
        // El Autotune entra en la tonalidad del tema, no en La menor de fábrica.
        params: insertEffectParams(kind, store.project),
      };
      store.dispatch(setSlotCommand(chain, trackIndex, slotIndex, slot), {
        label:
          chain === 'input'
            ? tr(`Efecto de entrada ${EFFECT_LABELS[kind]}`, `Input effect ${EFFECT_LABELS[kind]}`)
            : tr(`Insertar ${EFFECT_LABELS[kind]}`, `Insert ${EFFECT_LABELS[kind]}`),
      });
      // El Autotune tiene su panel aparte (se abre con su nombre); el resto
      // despliega sus perillas al entrar.
      if (kind !== 'autotune') setExpanded({ chain, slot: slotIndex });
    },
    [trackIndex],
  );

  // Insertar un plugin JS: slot kind 'plugin' con su pluginId y los defaults
  // de las perillas que declara el propio archivo.
  const insertPlugin = useCallback(
    (slotIndex: number, plugin: PluginInfo) => {
      const slot: EffectSlot = {
        id: newId(),
        kind: 'plugin',
        enabled: true,
        mix: 1,
        params: defaultPluginParams(plugin.params),
        pluginId: plugin.id,
      };
      store.dispatch(
        { type: 'setEffect', trackIndex, slotIndex, slot },
        { label: tr(`Insertar ${plugin.name}`, `Insert ${plugin.name}`) },
      );
      setExpanded({ chain: 'insert', slot: slotIndex });
    },
    [trackIndex],
  );

  // La cadena vocal, por estilo y con vista previa (`vocal-chain.ts`): primero
  // se enseña qué va a entrar y por qué; insertar es UN paso de undo.
  const vocalPlan = useMemo(() => vocalChainPlan(vocalStyle, { key: projectKey }), [vocalStyle, projectKey]);
  const freeSlots = track.slots.filter((s) => !s).length;
  /** Inserts que pide la cadena: uno menos si el Autotune va a la entrada. */
  const vocalNeeds = vocalChainInsertsNeeded(vocalPlan, track, { print: vocalPrint });
  const vocalPrints = vocalChainPrints(vocalPlan, track, { print: vocalPrint });
  /** «Leer del beat» en la vista previa: leyendo, o lo que salió si no salió nada. */
  const [beatRead, setBeatRead] = useState<{ status: 'leyendo' | 'nada' | 'error'; text?: string } | null>(null);
  const readKeyFromBeat = useCallback(() => {
    setBeatRead({ status: 'leyendo' });
    readBeatKey().then(
      (r) => setBeatRead(r.key ? null : { status: 'nada' }),
      (err: unknown) =>
        setBeatRead({ status: 'error', text: err instanceof Error ? err.message : tr('No se pudo leer el beat.', 'Could not read the beat.') }),
    );
  }, []);
  const applyVocalChain = useCallback(() => {
    const target = { slots: track.slots, inputSlots: track.inputSlots, name: identity.name };
    const command = vocalChainCommand(vocalPlan, target, trackIndex, newId, { print: vocalPrint });
    if (!command) {
      toast({
        text: tr(
          `No caben: la cadena vocal necesita ${vocalNeeds} inserts libres.`,
          `Not enough room: the vocal chain needs ${vocalNeeds} free inserts.`,
        ),
        kind: 'warning',
      });
      return;
    }
    const label = command.type === 'batch' ? command.label : tr('Cadena vocal', 'Vocal chain');
    store.dispatch(command, { label });
    // «Cadena vocal Trap en «Voz» · Deshacer»: un paso de undo, a mano.
    toastWithUndo(`${label}.`, lastLocalUndo(store), `vocal-chain:${trackIndex}`);
    setVocalMenu(null);
  }, [vocalPlan, track.slots, track.inputSlots, identity.name, trackIndex, vocalPrint, vocalNeeds]);

  /** Una fila de slot, igual en las dos cadenas; cambian los comandos. */
  const renderSlot = (chain: MixerChain, i: number, slot: EffectSlot | null) => {
    if (!slot) {
      return (
        <div key={`${chain}-empty-${i}`} className={`fx-slot empty${chain === 'input' ? ' input' : ''}`}>
          <button
            className="fx-add"
            title={chain === 'input' ? tr('Efecto de entrada (se graba con él)', 'Input effect (recorded with it)') : tr('Insertar efecto', 'Insert effect')}
            onClick={(e) => {
              // Se pide debajo del botón; meterlo dentro del viewport de
              // la ventana que toque ya lo hace MenuPortal midiéndolo.
              const r = e.currentTarget.getBoundingClientRect();
              setFxMenu({ chain, slot: i, x: r.left, y: r.bottom + 2, anchor: e.currentTarget });
            }}
          >
            +
          </button>
        </div>
      );
    }
    const fxName = slotLabel(slot, plugins);
    const isOpen = expanded?.chain === chain && expanded.slot === i;
    const openMenu = (e: React.MouseEvent<HTMLElement>) => {
      e.preventDefault();
      const r = e.currentTarget.getBoundingClientRect();
      setSlotMenu({ chain, slot: i, x: e.type === 'contextmenu' ? e.clientX : r.left, y: e.type === 'contextmenu' ? e.clientY : r.bottom + 2, anchor: e.currentTarget });
    };
    return (
      <div key={`${chain}-${slot.id}`} className={`fx-slot${chain === 'input' ? ' input' : ''}`}>
        <div className={`fx-row${slot.enabled ? '' : ' off'}`} onContextMenu={trackIndex > 0 ? openMenu : undefined}>
          <button
            className={`fx-led${slot.enabled ? ' on' : ''}`}
            title={slot.enabled ? tr('Apagar', 'Turn off') : tr('Encender', 'Turn on')}
            onClick={() =>
              store.dispatch(patchSlotCommand(chain, trackIndex, i, { enabled: !slot.enabled }), {
                label: slot.enabled ? tr(`Apagar ${fxName}`, `Turn off ${fxName}`) : tr(`Encender ${fxName}`, `Turn on ${fxName}`),
              })
            }
          />
          <button
            className="fx-name"
            title={slot.kind === 'autotune' ? tr('Abrir el panel del Autotune', 'Open the Autotune panel') : tr('Editar parámetros', 'Edit parameters')}
            onClick={(e) => {
              if (slot.kind === 'autotune') {
                // El panel pide ~520 px: va en su propia ventana flotante, no
                // dentro del panel de 220 px.
                const r = e.currentTarget.getBoundingClientRect();
                setTunePanel({ chain, slot: i, x: r.left - 320, y: r.top, anchor: e.currentTarget });
                return;
              }
              setExpanded(isOpen ? null : { chain, slot: i });
            }}
          >
            {fxName}
          </button>
          <Knob
            value={slot.mix}
            min={0}
            max={1}
            defaultValue={1}
            size={18}
            format={(v) => `Mix ${Math.round(v * 100)}%`}
            onChange={(v) =>
              store.dispatch(patchSlotCommand(chain, trackIndex, i, { mix: v }), {
                mergeKey: slotMergeKey(chain, trackIndex, i, 'mix'),
                label: 'Mix',
              })
            }
          />
          {trackIndex > 0 && (
            <button
              className="fx-more"
              title={chain === 'input' ? MOVE_TO_INSERTS_LABEL : MOVE_TO_INPUT_LABEL}
              aria-label={tr(`Más opciones de ${fxName}`, `More options for ${fxName}`)}
              onClick={openMenu}
            >
              ⋯
            </button>
          )}
          <button
            className="fx-del"
            title={tr('Quitar efecto', 'Remove effect')}
            onClick={() => {
              store.dispatch(setSlotCommand(chain, trackIndex, i, null), { label: tr(`Quitar ${fxName}`, `Remove ${fxName}`) });
              if (isOpen) setExpanded(null);
              if (tunePanel?.chain === chain && tunePanel.slot === i) setTunePanel(null);
            }}
          >
            ×
          </button>
        </div>
        {isOpen && <EffectEditor trackIndex={trackIndex} slotIndex={i} slot={slot} mixer={mixer} chain={chain} />}
      </div>
    );
  };

  return (
    <div className="mixer-chain">
      <div className="mixer-chain-header">
        <div className="mixer-chain-titlebar">
          <div className="mixer-chain-title" title={identity.name}>
            {trackIndex === 0 ? 'M' : trackIndex} · {identity.name}
          </div>
          <button
            className="mixer-chain-fold"
            title={tr('Plegar el panel de efectos para ver más canales', 'Fold the effects panel to see more channels')}
            aria-label={tr('Plegar el panel de efectos', 'Fold the effects panel')}
            onClick={onFold}
          >
            ›
          </button>
        </div>
        <div className="mixer-chain-route">
          {track.routeTo === null ? tr('Salida final', 'Final output') : `→ ${trackLabel(track.routeTo, mixer)}`}
          {track.sends.length > 0 &&
            ` · ${track.sends.length} send${track.sends.length > 1 ? 's' : ''}`}
        </div>
        <button
          className="vocal-chain-btn"
          title={
            freeSlots < vocalNeeds
              ? tr(`La cadena vocal necesita ${vocalNeeds} inserts libres`, `The vocal chain needs ${vocalNeeds} free inserts`)
              : tr(
                  'Cadena vocal por estilo (Trap, Reggaetón, Boom bap) con afinación: ves qué entra antes de insertarla',
                  'Vocal chain by style (Trap, Reggaeton, Boom bap) with tuning: see what goes in before inserting it',
                )
          }
          disabled={freeSlots < vocalNeeds || trackIndex === 0}
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setVocalMenu({ x: r.left, y: r.bottom + 4, anchor: e.currentTarget });
          }}
        >
          {tr('Cadena vocal…', 'Vocal chain…')}
        </button>
        <button
          className="vocal-chain-btn"
          title={tr(
            'El beat se agacha 2-3 dB cuando entra la voz (sidechain) y deja hueco en 2-4 kHz. Se deshace de una vez',
            'The beat ducks 2-3 dB when the vocal comes in (sidechain) and leaves room at 2-4 kHz. Undone in one step',
          )}
          onClick={applyVoiceOverBeat}
        >
          {tr('Voz por encima', 'Vocal on top')}
        </button>
        <button
          className={`track-rec-btn${capturing ? ' on' : ''}`}
          title={
            captureError
              ? tr(`Grabación de pista: ${captureError}`, `Track recording: ${captureError}`)
              : capturing
                ? tr('Grabando la salida de esta pista — clic para parar y colocar la toma', 'Recording this track output — click to stop and place the take')
                : tr('Graba la salida de esta pista (post-fader) a un WAV y la coloca en la playlist', 'Records this track output (post-fader) to a WAV and places it in the Playlist')
          }
          onClick={() => void toggleTrackCapture(trackIndex)}
        >
          <span className="rec-dot" />
          {capturing ? `${captureSeconds.toFixed(1)} s` : tr('Grabar salida', 'Record output')}
        </button>
      </div>
      <TrackSpectrum trackIndex={trackIndex} />
      {/* EQ rápido del strip + separación estéreo (post-efectos, pre-fader). */}
      <div className="strip-eq">
        <span className="strip-eq-label" title={tr('EQ de la pista: 120 Hz · 1 kHz · 6 kHz', 'Track EQ: 120 Hz · 1 kHz · 6 kHz')}>
          EQ
        </span>
        <Knob
          value={track.eqLow ?? 0}
          min={EQ_MIN}
          max={EQ_MAX}
          defaultValue={0}
          size={26}
          label={tr('Graves', 'Low')}
          format={(v) => `${v.toFixed(1)} dB`}
          onChange={(v) => patchTrack({ eqLow: v }, tr('EQ de pista: graves', 'Track EQ: low'), 'eqLow')}
          paramRef={{ kind: 'mixer', trackIndex, param: 'eqLow' }}
        />
        <Knob
          value={track.eqMid ?? 0}
          min={EQ_MIN}
          max={EQ_MAX}
          defaultValue={0}
          size={26}
          label={tr('Medios', 'Mid')}
          format={(v) => `${v.toFixed(1)} dB`}
          onChange={(v) => patchTrack({ eqMid: v }, tr('EQ de pista: medios', 'Track EQ: mid'), 'eqMid')}
          paramRef={{ kind: 'mixer', trackIndex, param: 'eqMid' }}
        />
        <Knob
          value={track.eqHigh ?? 0}
          min={EQ_MIN}
          max={EQ_MAX}
          defaultValue={0}
          size={26}
          label={tr('Agudos', 'High')}
          format={(v) => `${v.toFixed(1)} dB`}
          onChange={(v) => patchTrack({ eqHigh: v }, tr('EQ de pista: agudos', 'Track EQ: high'), 'eqHigh')}
          paramRef={{ kind: 'mixer', trackIndex, param: 'eqHigh' }}
        />
        <Knob
          value={track.stereoWidth}
          min={0}
          max={2}
          defaultValue={1}
          size={26}
          label={tr('Anchura', 'Width')}
          format={(v) => (v === 0 ? 'Mono' : `${Math.round(v * 100)}%`)}
          onChange={(v) => patchTrack({ stereoWidth: v }, tr('Separación estéreo', 'Stereo width'), 'width')}
          paramRef={{ kind: 'mixer', trackIndex, param: 'stereoWidth' }}
        />
      </div>
      {track.sends.length > 0 && (
        <div className="mixer-sends">
          {track.sends.map((s) => (
            <div key={s.target} className="send-row">
              {/* La etiqueta abre lo que el envío ES. El strip mide 88 px: los
                  cinco controles no caben en la fila, y meterlos escondería el
                  nivel, que es lo que se toca a diario. */}
              <button
                className={`send-label${sendIsShaped(s) ? ' shaped' : ''}`}
                title={
                  describeSend(s)
                    ? tr(`Send hacia ${trackLabel(s.target, mixer)} — ${describeSend(s)}`, `Send to ${trackLabel(s.target, mixer)} — ${describeSend(s)}`)
                    : tr(
                        `Send hacia ${trackLabel(s.target, mixer)}. Clic para elegir qué lleva.`,
                        `Send to ${trackLabel(s.target, mixer)}. Click to choose what it carries.`,
                      )
                }
                onClick={(e) =>
                  setSendMenu({ x: e.clientX, y: e.clientY, trackIndex, target: s.target })
                }
              >
                → {trackLabel(s.target, mixer)}
                {sendIsShaped(s) && (
                  <span className="send-tag">
                    {resolveSend(s).tap === 'pre' ? 'pre' : ''}
                    {SEND_PART_SHORT[resolveSend(s).part]}
                    {resolveSend(s).invert ? 'ø' : ''}
                  </span>
                )}
              </button>
              <Knob
                value={s.level}
                min={0}
                max={2}
                defaultValue={0.7}
                size={18}
                format={(v) => `Send ${Math.round(v * 100)}%`}
                onChange={(v) =>
                  store.dispatch(
                    { type: 'setSend', trackIndex, target: s.target, level: v },
                    { label: tr('Nivel de send', 'Send level'), mergeKey: `mx:send:${trackIndex}:${s.target}` },
                  )
                }
              />
              <button
                className="send-del"
                title={tr('Quitar send', 'Remove send')}
                onClick={() =>
                  store.dispatch(
                    { type: 'setSend', trackIndex, target: s.target, level: null },
                    { label: tr('Quitar send', 'Remove send') },
                  )
                }
              >
                ✕
              </button>
            </div>
          ))}
        </div>
      )}
      <div className="mixer-chain-slots">
        {/* Entrada (v3.20): lo que se graba. El master no tiene: no se graba
            voz en el master. */}
        {trackIndex > 0 && (
          <>
            <div
              className="fx-input-label"
              title={tr(
                'Efectos de entrada: se aplican a la voz ANTES de grabarla. Te oyes con ellos al cantar y la toma se graba así (la voz cruda se guarda aparte).',
                'Input effects: applied to the vocal BEFORE recording it. You hear yourself through them while singing and the take is recorded that way (the raw vocal is kept separately).',
              )}
            >
              {INPUT_SECTION_LABEL}
              <span className="fx-input-hint">{tr('se graba', 'recorded')}</span>
            </div>
            {chainSlots(track, 'input').map((slot, i) => renderSlot('input', i, slot))}
          </>
        )}
        <div className="fx-chain-label" title={tr('Cadena de inserción: los efectos van antes del fader', 'Insert chain: the effects come before the fader')}>
          {tr('Efectos', 'Effects')}
        </div>
        {chainSlots(track, 'insert').map((slot, i) => renderSlot('insert', i, slot))}
      </div>
      {sendMenu && (
        <SendMenu
          x={sendMenu.x}
          y={sendMenu.y}
          trackIndex={sendMenu.trackIndex}
          send={
            mixer[sendMenu.trackIndex]?.sends.find((s) => s.target === sendMenu.target) ?? null
          }
          label={trackLabel(sendMenu.target, mixer)}
          onClose={() => setSendMenu(null)}
        />
      )}
      {vocalMenu && (
        <FloatingMenu
          x={vocalMenu.x}
          y={vocalMenu.y}
          anchor={vocalMenu.anchor}
          className="vocal-menu"
          onClose={() => {
            setVocalMenu(null);
            setBeatRead(null);
          }}
        >
          <div className="vocal-preview">
            <div className="vocal-preview-styles" role="tablist" aria-label={tr('Estilo de la cadena vocal', 'Vocal chain style')}>
              {VOCAL_STYLES.map((st) => (
                <button
                  key={st.id}
                  type="button"
                  role="tab"
                  aria-selected={vocalStyle === st.id}
                  className={vocalStyle === st.id ? 'vocal-style on' : 'vocal-style'}
                  onClick={() => setVocalStyle(st.id)}
                >
                  {st.label}
                </button>
              ))}
            </div>
            <ol className="vocal-preview-list">
              {vocalPlan.items.map((it, i) => (
                <li key={`${it.kind}-${i}`}>
                  <span className="vocal-preview-fx">
                    {it.label}
                    {it.kind === 'autotune' && vocalPrints && <span className="vocal-preview-where">{tr(' · en la entrada', ' · on the input')}</span>}
                  </span>
                  <span className="vocal-preview-why">{it.why}</span>
                </li>
              ))}
            </ol>
            {!vocalPlan.keyFromProject && (
              <div className="vocal-preview-key">
                <span className="vocal-preview-note">
                  {beatRead?.status === 'leyendo'
                    ? tr('Leyendo la tonalidad del beat…', 'Reading the key from the beat…')
                    : beatRead?.status === 'nada'
                      ? tr(
                          'El beat no dejó clara la tonalidad: elígela en el transporte y el Autotune la seguirá.',
                          'The beat did not make the key clear: pick it in the transport and the Autotune will follow it.',
                        )
                      : beatRead?.status === 'error'
                        ? beatRead.text
                        : tr(
                            'El tema aún no tiene tonalidad: léela del beat para que el Autotune afine a la buena.',
                            'The song has no key yet: read it from the beat so the Autotune tunes to the right one.',
                          )}
                </span>
                <button
                  type="button"
                  className="vocal-chain-btn"
                  disabled={beatRead?.status === 'leyendo'}
                  title={tr(
                    'Lee la tonalidad de las notas y del audio del beat y la guarda como la del tema (se deshace)',
                    "Reads the key from the beat's notes and audio and saves it as the song key (undoable)",
                  )}
                  onClick={readKeyFromBeat}
                >
                  {tr('Leer del beat', 'Read from the beat')}
                </button>
              </div>
            )}
            <label
              className="vocal-preview-print"
              title={tr(
                'El Autotune va a la entrada de la pista (modo Directo): te oyes afinado al cantar y la toma se graba afinada, con la voz cruda guardada aparte. Sin marcar, va al primer efecto y solo se aplica al reproducir.',
                'The Autotune goes on the track input (Direct mode): you hear yourself tuned while singing and the take is recorded tuned, with the raw vocal kept separately. Unchecked, it goes in the first effect slot and only applies on playback.',
              )}
            >
              <input type="checkbox" checked={vocalPrint} onChange={(e) => setVocalPrint(e.target.checked)} />
              <span>{tr('Imprimir el autotune al grabar', 'Print the autotune when recording')}</span>
            </label>
            <div className="vocal-preview-actions">
              <button type="button" className="menu-item" onClick={() => setVocalMenu(null)}>
                {tr('Cancelar', 'Cancel')}
              </button>
              <button type="button" className="vocal-chain-btn" onClick={applyVocalChain}>
                {tr(`Insertar en «${identity.name}»`, `Insert on “${identity.name}”`)}
              </button>
            </div>
          </div>
        </FloatingMenu>
      )}
      {fxMenu && (
        <FloatingMenu
          x={fxMenu.x}
          y={fxMenu.y}
          anchor={fxMenu.anchor}
          className="fx-pick-menu"
          onClose={() => setFxMenu(null)}
        >
          <EffectMenu
            voice={isVoiceName(identity.name) || isVoiceName(track.name)}
            // La entrada no lleva plugins de usuario: corren en el hilo de
            // audio de la reproducción, no en el de la captura.
            plugins={fxMenu.chain === 'input' ? [] : plugins}
            onInsert={(kind) => {
              insert(fxMenu.slot, kind, fxMenu.chain);
              setFxMenu(null);
            }}
            onInsertPlugin={(p) => {
              if (fxMenu.chain === 'insert') insertPlugin(fxMenu.slot, p);
              setFxMenu(null);
            }}
            footer={
              <div className="fx-pick-footer">
                <button
                  className="menu-item"
                  onClick={() => {
                    // El ?. doble cubre la web (sin puente) y preloads viejos sin `plugins`.
                    void window.orbit?.plugins?.openFolder();
                    setFxMenu(null);
                  }}
                >
                  {tr('Abrir carpeta de plugins…', 'Open plugins folder…')}
                </button>
              </div>
            }
          />
        </FloatingMenu>
      )}
      {slotMenu && (
        <FloatingMenu x={slotMenu.x} y={slotMenu.y} anchor={slotMenu.anchor} onClose={() => setSlotMenu(null)}>
          {slotMenuEntries(track, slotMenu.chain, trackIndex, slotMenu.slot).map((entry) => (
            <button
              key={entry.label}
              className="menu-item"
              title={entry.title}
              disabled={entry.disabled}
              onClick={() => {
                if (entry.command) store.dispatch(entry.command, { label: moveSlotLabel(slotMenu.chain) });
                setSlotMenu(null);
                setExpanded(null);
                setTunePanel(null);
              }}
            >
              {entry.label}
            </button>
          ))}
        </FloatingMenu>
      )}
      {tunePanel && (
        <FloatingPanel
          x={tunePanel.x}
          y={tunePanel.y}
          anchor={tunePanel.anchor}
          memoryKey="autotune"
          title={`Orbit Autotune · ${trackIndex} · ${identity.name}`}
          onClose={() => setTunePanel(null)}
        >
          <AutotunePanel trackIndex={trackIndex} chain={tunePanel.chain} slotIndex={tunePanel.slot} />
        </FloatingPanel>
      )}
    </div>
  );
}

// ── Mixer ────────────────────────────────────────────────────────────────────

export function Mixer() {
  const project = useProject();
  const selectedRaw = useUiStore((s) => s.selectedMixerTrack);
  /** Menú del strip pulsado con el botón derecho (seleccionar / rutas). */
  const [stripMenu, setStripMenu] = useState<{
    target: number;
    x: number;
    y: number;
    anchor: Element;
  } | null>(null);
  /** Panel de efectos plegado a una franja (para ver más canales). */
  const [chainFolded, setChainFolded] = useState(false);
  /** «Canales nuevos a su propio insert» (C-10): preferencia, encendida por defecto. */
  const autoRoute = useAutoRoute((s) => s.enabled);

  const mixer = project.mixer;
  /** Pista → carpeta del rack que suma en ella (ver model/groups.ts en core). */
  const buses = busTracks(project);
  const sources = playlistSourcesByInsert(project);
  const selIndex = selectedRaw >= 0 && selectedRaw < mixer.length ? selectedRaw : 0;
  const selTrack = mixer[selIndex];

  const onSelect = useCallback(
    (i: number) => {
      useUiStore.setState({ selectedMixerTrack: i });
      reportActivity('Mixer', { detail: mixer[i]?.name });
    },
    [mixer],
  );

  const onToggleSend = useCallback(
    (target: number) => {
      const t = store.project.mixer[selIndex];
      if (!t || selIndex === 0 || target === selIndex) return;
      const has = t.sends.some((s) => s.target === target);
      try {
        store.dispatch(
          { type: 'setSend', trackIndex: selIndex, target, level: has ? null : SEND_DEFAULT },
          { label: has ? tr(`Quitar send ${selIndex} → ${target}`, `Remove send ${selIndex} → ${target}`) : `Send ${selIndex} → ${target}` },
        );
      } catch (error) {
        notifyBanner(error instanceof Error ? error.message : String(error));
      }
    },
    [selIndex],
  );

  /**
   * Clic derecho en un strip: SIEMPRE abre menú.
   *
   * Antes hacía `preventDefault()` y se marchaba cuando la pista pulsada era
   * la seleccionada o cuando la seleccionada era el Master — que es el valor
   * por defecto. Resultado: recién abierto el mixer, el clic derecho sobre
   * cualquier strip mataba el menú del sistema y no abría el propio: no pasaba
   * absolutamente nada. Ahora el menú se abre igual y son sus opciones las que
   * se desactivan (con el porqué en el title) cuando no aplican.
   */
  const onStripContext = useCallback((e: React.MouseEvent<HTMLDivElement>, i: number) => {
    e.preventDefault();
    setStripMenu({ target: i, x: e.clientX, y: e.clientY, anchor: e.currentTarget });
  }, []);

  if (!selTrack) return null;

  // Opciones de ruta del menú: el Master no se re-enruta y una pista no puede
  // enrutarse ni enviarse a sí misma.
  const menuTarget = stripMenu?.target ?? -1;
  const canRoute = stripMenu !== null && menuTarget !== selIndex && selIndex !== 0;
  const sendActive = canRoute && selTrack.sends.some((s) => s.target === menuTarget);
  const routeHint =
    selIndex === 0
      ? tr('El Master es la salida final: no se enruta a ninguna pista', 'The Master is the final output: it cannot be routed to any track')
      : menuTarget === selIndex
        ? tr(
            'Una pista no puede enrutarse a sí misma — selecciona antes la pista de origen',
            'A track cannot be routed to itself — select the source track first',
          )
        : tr(`Manda la salida de ${trackLabel(selIndex, mixer)} a esta pista`, `Sends the output of ${trackLabel(selIndex, mixer)} to this track`);

  return (
    <div className="mixer">
      <div className={`mixer-strips${buses.size > 0 || sources.size > 0 || mixer.some((t) => printedBadge(t).show) ? ' has-tags' : ''}`}>
        {mixer.map((t, i) => (
          <Strip
            key={t.id}
            index={i}
            track={t}
            selected={i === selIndex}
            showDot={i !== selIndex && selIndex !== 0}
            sendActive={i !== selIndex && selTrack.sends.some((s) => s.target === i)}
            isRouteTarget={i !== selIndex && selTrack.routeTo === i}
            busOf={buses.get(i)}
            sources={sources.get(i)}
            identity={insertIdentity(project, i)}
            onSelect={onSelect}
            onToggleSend={onToggleSend}
            onContextMenu={onStripContext}
          />
        ))}
      </div>
      {chainFolded ? (
        <button
          className="mixer-chain-unfold"
          title={tr('Abrir el panel de efectos de la pista seleccionada', 'Open the effects panel of the selected track')}
          aria-label={tr('Abrir el panel de efectos', 'Open the effects panel')}
          onClick={() => setChainFolded(false)}
        >
          <span className="mixer-chain-unfold-text">
            {tr('Efectos', 'Effects')} · {trackLabel(selIndex, mixer)}
          </span>
        </button>
      ) : (
        <ChainPanel
          trackIndex={selIndex}
          track={selTrack}
          mixer={mixer}
          identity={insertIdentity(project, selIndex)}
          projectKey={project.key}
          onFold={() => setChainFolded(true)}
        />
      )}
      {stripMenu && (
        <FloatingMenu
          x={stripMenu.x}
          y={stripMenu.y}
          anchor={stripMenu.anchor}
          onClose={() => setStripMenu(null)}
        >
          {menuTarget !== selIndex && (
            <button
              className="menu-item"
              onClick={() => {
                onSelect(menuTarget);
                setStripMenu(null);
              }}
            >
              {tr('Seleccionar', 'Select')} {trackLabel(menuTarget, mixer)}
            </button>
          )}
          <button
            className="menu-item"
            disabled={!canRoute}
            title={routeHint}
            onClick={() => {
              // `setRoute` RECHAZA con una excepción la ruta que cerraría un
              // ciclo (ver la guarda de `wouldLoop` en @orbit/core): sin este
              // catch el menú se cerraría en silencio y la ruta simplemente no
              // pasaría, que es la misma clase de mudez que la guarda vino a
              // evitar. El editor de nodos no lo necesita porque ya bloquea el
              // arrastre antes de soltarlo; acá el clic siempre está permitido
              // hasta que el comando decide.
              try {
                store.dispatch(
                  { type: 'setRoute', trackIndex: selIndex, routeTo: menuTarget },
                  {
                    label: tr(
                      `Enrutar ${trackLabel(selIndex, mixer)} → ${trackLabel(menuTarget, mixer)}`,
                      `Route ${trackLabel(selIndex, mixer)} → ${trackLabel(menuTarget, mixer)}`,
                    ),
                  },
                );
              } catch (e) {
                notifyBanner(e instanceof Error ? e.message : String(e));
              }
              setStripMenu(null);
            }}
          >
            {tr('Enrutar aquí', 'Route here')} ({trackLabel(menuTarget, mixer)})
          </button>
          <button
            className="menu-item"
            disabled={!canRoute}
            title={
              canRoute
                ? tr('Manda una copia con nivel propio (lo mismo que Ctrl+clic)', 'Sends a copy with its own level (same as Ctrl+click)')
                : routeHint
            }
            onClick={() => {
              onToggleSend(menuTarget);
              setStripMenu(null);
            }}
          >
            {sendActive ? tr('Quitar send hacia aquí', 'Remove send to here') : tr('Send hacia aquí', 'Send to here')}
          </button>
          <div className="menu-sep" />
          {(() => {
            const spread = spreadToInsertsCommand(project);
            return (
              <button
                className="menu-item"
                disabled={spread === null}
                title={
                  spread
                    ? tr(
                        'Cada canal del rack que va al Master pasa a un canal del Mixer libre, que toma su nombre (un solo deshacer)',
                        'Every rack channel going to the Master moves to a free Mixer channel, which takes its name (one undo)',
                      )
                    : tr('No hay canales del rack en el Master, o no quedan canales del Mixer libres', 'No rack channels on the Master, or no free Mixer channels left')
                }
                onClick={() => {
                  if (spread) store.dispatch(spread.command, { label: spread.label });
                  setStripMenu(null);
                }}
              >
                {tr('Repartir canales del rack a su propio insert', 'Spread rack channels to their own insert')}
                {spread ? ` (${spread.moved})` : ''}
              </button>
            );
          })()}
          <button
            className="menu-item"
            role="menuitemcheckbox"
            aria-checked={autoRoute}
            title={tr(
              'Cada canal nuevo del rack va a un canal del Mixer libre, con su nombre, en vez de al Master',
              'Every new rack channel goes to a free Mixer channel, with its name, instead of the Master',
            )}
            onClick={() => {
              setAutoRoute(!autoRoute);
              setStripMenu(null);
            }}
          >
            {autoRoute ? '✓ ' : ''}
            {tr('Canales nuevos a su propio insert', 'New channels to their own insert')}
          </button>
        </FloatingMenu>
      )}
    </div>
  );
}


/** El campo tocado de un send, para la etiqueta del historial. */
function sendFieldLabel(what: string): string {
  switch (what) {
    case 'toma':
      return tr('toma', 'tap');
    case 'parte':
      return tr('parte', 'part');
    case 'polaridad':
      return tr('polaridad', 'polarity');
    default:
      return what;
  }
}

/**
 * Qué lleva un envío: de dónde toma la señal, qué parte y con qué polaridad.
 *
 * En un menú flotante y no en el strip porque el strip mide 88 px de ancho:
 * cinco controles más ahí dentro esconderían el nivel, que es lo que se toca a
 * diario. Aquí se entra a decidir, no a mezclar.
 */
function SendMenu({
  x,
  y,
  trackIndex,
  send,
  label,
  onClose,
}: {
  x: number;
  y: number;
  trackIndex: number;
  send: Send | null;
  label: string;
  onClose: () => void;
}) {
  if (!send) return null;
  const r = resolveSend(send);
  /**
   * Por aquí pasan los cinco controles del menú: dos `<select>` (toma,
   * parte), dos checkboxes (polaridad, mute) y el deslizador de Pan
   * (`<input type="range" min={-1} max={1} step={0.05}>`, 40 pasos por un
   * arrastre de punta a punta) — sin `mergeKey` cada paso del arrastre era su
   * propio paso de undo (hasta 40 filas «Send: pan» en el historial por un
   * solo gesto).
   *
   * La clave lleva la pista de origen, la pista destino Y el campo tocado,
   * como hace `patchInputRoute` con `route:${routeId}:${campo}` (mismo
   * hueco, mismo arreglo: derivarla del propio patch en el envoltorio, no en
   * cada sitio de llamada). Pista de origen y destino hacen falta las DOS
   * porque una misma pista puede tener varios sends — el target solo no
   * identifica el envío, y la pista de origen sola fundiría sends distintos
   * de la misma pista entre sí.
   */
  const patch = (p: Partial<Omit<Send, 'target'>>, what: string): void => {
    const fields = Object.keys(p).sort().join('+') || 'patch';
    store.dispatch(
      { type: 'patchSend', trackIndex, target: send.target, patch: p },
      {
        label: `Send: ${sendFieldLabel(what)}`,
        mergeKey: `send:${trackIndex}:${send.target}:${fields}`,
      },
    );
  };

  return (
    <MenuPortal anchor={null} x={x} y={y} onClose={onClose} className="param-menu send-menu">
      <div className="send-menu-title">Send → {label}</div>

      <label className="send-menu-row">
        {tr('Toma', 'Tap')}
        <select
          value={r.tap}
          onChange={(e) => patch({ tap: e.target.value as SendTap }, 'toma')}
        >
          {SEND_TAPS.map((tap) => (
            <option key={tap} value={tap}>
              {SEND_TAP_LABELS[tap]}
            </option>
          ))}
        </select>
      </label>
      <p className="send-menu-note">
        {r.tap === 'pre'
          ? tr(
              'Antes del fader: lo que mandas se queda aunque cierres la pista (pero no si la muteas).',
              'Pre-fader: what you send stays even if you pull the track down (but not if you mute it).',
            )
          : tr('Después del fader: bajar la pista baja también lo que mandas.', 'Post-fader: lowering the track also lowers what you send.')}
      </p>

      <label className="send-menu-row">
        {tr('Manda', 'Sends')}
        <select
          value={r.part}
          onChange={(e) => patch({ part: e.target.value as SendPart }, 'parte')}
        >
          {SEND_PARTS.map((part) => (
            <option key={part} value={part}>
              {SEND_PART_LABELS[part]}
            </option>
          ))}
        </select>
      </label>
      <p className="send-menu-note">
        {r.part === 'side'
          ? tr(
              'Solo lo que se sale del centro: tratar los lados sin tocar lo que va en medio.',
              'Only what sits off-center: treat the sides without touching what is in the middle.',
            )
          : r.part === 'mid'
            ? tr('Solo el centro: la voz y el bombo sin lo que abre la imagen.', 'Only the center: vocal and kick without what widens the image.')
            : r.part === 'stereo'
              ? tr('La señal entera, como siempre.', 'The whole signal, as usual.')
              : tr('Ese canal, en mono a las dos salidas.', 'That channel, in mono to both outputs.')}
      </p>

      <label className="send-menu-row">
        Pan
        <input
          type="range"
          min={-1}
          max={1}
          step={0.05}
          value={r.pan}
          onChange={(e) => patch({ pan: Number(e.target.value) }, 'pan')}
        />
      </label>

      <label className="send-menu-check">
        <input
          type="checkbox"
          checked={r.invert}
          onChange={(e) => patch({ invert: e.target.checked }, 'polaridad')}
        />
        {tr('Invertir la polaridad (resta en vez de sumar)', 'Invert polarity (subtracts instead of adding)')}
      </label>
      <label className="send-menu-check">
        <input
          type="checkbox"
          checked={r.mute}
          onChange={(e) => patch({ mute: e.target.checked }, 'mute')}
        />
        {tr('Silenciar este envío', 'Mute this send')}
      </label>

      {describeSend(send) !== '' && <div className="send-menu-summary">{describeSend(send)}</div>}
    </MenuPortal>
  );
}
