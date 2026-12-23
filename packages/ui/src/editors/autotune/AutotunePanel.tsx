/**
 * Panel del Orbit Autotune (docs/AUTOTUNE.md §3.4): gráfica de tono en vivo en
 * SVG, afinador, teclado de 12 notas para `noteMask`, presets y perillas
 * agrupadas. Sirve para un autotune de inserts o de la cadena de entrada de una
 * pista del mixer, o para uno de los efectos propios de un canal (`Channel.fx`,
 * pestaña Efectos del Editor de canal).
 *
 * Aquí solo hay dibujo y gestos. Lo que se puede romper sin que se vea —qué
 * comando sale de cada gesto, la geometría, la máscara, el afinador, el
 * anillo de puntos— vive en los módulos hermanos y se prueba en
 * `test/autotune-*.test.ts`.
 *
 * Lo vivo (gráfica, afinador, latencia) se repinta a ~30 fps en su propio
 * componente; el resto solo cuando cambia el proyecto.
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AUTOTUNE_PRESETS,
  matchAutotunePreset,
  paramLabel,
  paramOptionLabel,
  tr,
  type Command,
  type EffectSlot,
  type ParamRef,
  type ParamSpec,
  type Project,
} from '@orbit/core';
import { PopupButton } from '../../kit';
import { store } from '../../state/app';
import { useProject } from '../../state/useProject';
import { Knob } from '../../widgets/Knob';
import { paramKnob } from '../../widgets/param-knob';
import { useParamMenu } from '../../widgets/use-param-menu';
import { IconHeadphones } from '../../icons';
import {
  automationRef,
  fullParams,
  latencyInfo,
  formatLatency,
  midiSourceCommand,
  midiToggleCommand,
  paramCommand,
  paramGroups,
  paramMergeKey,
  panelWarnings,
  paramValue,
  presetCommand,
  readAutotuneSlot,
  resetMaskCommand,
  specFor,
  type SlotAddress,
} from './autotune-actions';
import { activeRelative, isCustomMask, keyboardKeys, normalizeMask, toggleKey } from './note-mask';
import {
  GRAPH_SPAN,
  GRAPH_WINDOW_SEC,
  defaultCenterForRange,
  nextCenter,
  noteRows,
  pitchClassName,
  rowLabelFits,
  singingCenter,
  timeToX,
  tracePath,
  visiblePoints,
  type GraphView,
} from './pitch-graph';
import { engineSampleRate, startTuneWatch, tuneHistory } from './tune-feed';
import { graphNeedsRepaint, tunerKey } from './live-clock';
import { formatCents, tunerReading } from './tuner';
import { monitorTrackIndex, stopListening, useInputMonitorStore } from '../../state/input-monitor';
import { listenWithTrack, openMonitorPanel } from '../../monitor/monitor-panel';
import { setAutotuneView, useAutotuneView, type AutotuneView } from './autotune-view';
import { useLiveValue } from './live-value';
import { SimpleTune } from './SimpleTune';
import './autotune.css';

/**
 * Dónde vive el slot: un insert o la entrada de una pista del mixer
 * (`trackIndex`), o un efecto propio de canal (`channelId`).
 */
export type AutotunePanelProps = {
  /**
   * Quien ya enseña la vista Simple al lado («Escucharme en vivo») abre este
   * panel SOLO en Avanzada: no cambia la vista recordada para los demás, y
   * pulsar «Simple» vuelve a la suya en vez de pintarla dos veces.
   */
  onSimple?: () => void;
  /** En la ventana de efecto, que ya lleva el encendido y dice dónde vive (PLG-31). */
  framed?: boolean;
} & (
  | { chain: 'insert' | 'input'; trackIndex: number; slotIndex: number }
  | { chain: 'channel'; channelId: string; slotIndex: number }
);

/**
 * El panel, en la vista que se dejó: Simple (de fábrica) o Avanzada. Las dos
 * tocan los mismos parámetros del mismo efecto.
 */
export function AutotunePanel(props: AutotunePanelProps) {
  const project = useProject();
  const saved = useAutotuneView((s) => s.view);
  const { chain, slotIndex, onSimple, framed = false } = props;
  const view = onSimple ? 'advanced' : saved;
  const owner = props.chain === 'channel' ? props.channelId : props.trackIndex;
  const addr = useMemo<SlotAddress>(
    () =>
      chain === 'channel'
        ? { chain, channelId: String(owner), slotIndex }
        : { chain, trackIndex: Number(owner), slotIndex },
    [chain, owner, slotIndex],
  );
  const slot = readAutotuneSlot(project, addr);
  // La vista Simple vigila por su cuenta (también la usa «Escucharme en vivo»).
  const slotId = view === 'advanced' ? (slot?.id ?? null) : null;

  // Medidor de afinación: se vigila este slot mientras el panel está abierto.
  useEffect(() => {
    if (slotId === null) return undefined;
    return startTuneWatch(slotId);
  }, [slotId]);

  const dispatch = useCallback((cmd: Command | null, label: string, mergeKey?: string) => {
    if (cmd) store.dispatch(cmd, mergeKey ? { label, mergeKey } : { label });
  }, []);

  if (!slot) {
    return (
      <div className="at-panel at-missing">
        {chain === 'channel'
          ? tr('Este Orbit Tune ya no está en el canal.', 'This Orbit Tune is no longer on the channel.')
          : tr('Este Orbit Tune ya no está en la pista.', 'This Orbit Tune is no longer on the track.')}
      </div>
    );
  }

  const listenRow = (
    <ListenRow
      trackIndex={chain === 'channel' ? (project.channels[String(owner)]?.mixerTrack ?? null) : Number(owner)}
      enabled={slot.enabled}
    />
  );
  if (view === 'simple') {
    return (
      <div className="at-panel is-simple">
        <header className="at-head">
          <ViewSwitch view={view} />
        </header>
        {listenRow}
        <SimpleTune addr={addr} slot={slot} power={!framed} />
      </div>
    );
  }

  const root = paramValue(slot, 'root');
  const scale = paramValue(slot, 'scale');
  const noteMask = normalizeMask(paramValue(slot, 'noteMask'));
  const range = paramValue(slot, 'range');
  const hasMode = specFor('mode') !== undefined;
  const matched = matchAutotunePreset(fullParams(slot));

  return (
    <div className="at-panel">
      <header className="at-head">
        <ViewSwitch view={view} {...(onSimple ? { onSimple } : null)} />
        {(!framed || chain === 'input') && (
          <span className={`at-chain ${chain === 'input' ? 'is-input' : ''}`}>
            {chain === 'input'
              ? tr('Entrada · se graba impreso', 'Input · recorded printed')
              : chain === 'channel'
                ? tr('Efecto del canal', 'Channel effect')
                : tr('Inserto', 'Insert')}
          </span>
        )}
        <LatencyChip hasMode={hasMode} />
      </header>

      {listenRow}

      <PresetRow
        matchedId={matched?.id ?? null}
        onPick={(id) => {
          const p = AUTOTUNE_PRESETS.find((x) => x.id === id);
          dispatch(presetCommand(addr, slot, id), `Orbit Tune: ${p?.label ?? id}`);
        }}
      />

      <div className="at-live">
        <PitchGraph root={root} scale={scale} noteMask={noteMask} range={range} />
        <Tuner />
      </div>

      <NoteKeyboard
        root={root}
        scale={scale}
        noteMask={noteMask}
        onToggle={(pc) =>
          dispatch(paramCommand(addr, 'noteMask', toggleKey(noteMask, scale, root, pc)), tr('Orbit Tune: notas', 'Orbit Tune: notes'))
        }
        onReset={() => dispatch(resetMaskCommand(addr), tr('Orbit Tune: volver a la escala', 'Orbit Tune: back to the scale'))}
      />

      {panelWarnings(slot, chain).map((w) => (
        <p key={w.id} className="at-note at-warning" role="note">
          {w.text}
        </p>
      ))}

      <div className="at-groups">
        {paramGroups().map((g) => (
          <section key={g.id} className={`at-group at-group-${g.id}`}>
            <h3 className="at-group-title">{g.label}</h3>
            <div className="at-controls">
              {g.keys.map((key) => {
                const spec = specFor(key);
                if (!spec) return null;
                return (
                  <ParamWidget
                    key={key}
                    spec={spec}
                    value={paramValue(slot, key)}
                    // Inserts y efectos de canal son automatizables; la entrada
                    // y los params `static` (rango, máscara) no, por contrato.
                    paramRef={automationRef(addr, slot, spec)}
                    onChange={(v, merge) =>
                      dispatch(paramCommand(addr, key, v), `Orbit Tune: ${paramLabel(spec.label)}`, merge ? paramMergeKey(addr, key) : undefined)
                    }
                  />
                );
              })}
              {g.id === 'midi' && (
                <MidiControls
                  project={project}
                  slot={slot}
                  onToggle={(on, fallback) =>
                    dispatch(midiToggleCommand(addr, slot, on, fallback), tr('Orbit Tune: modo MIDI', 'Orbit Tune: MIDI mode'))
                  }
                  onChannel={(id) => dispatch(midiSourceCommand(addr, id), tr('Orbit Tune: canal MIDI', 'Orbit Tune: MIDI channel'))}
                />
              )}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}

// ── Simple / Avanzada ───────────────────────────────────────────────────────

const VIEWS: readonly { id: AutotuneView; label: string; title: string }[] = [
  { id: 'simple', label: 'Simple', title: tr('Lo justo para cantar, explicado', 'Just what you need to sing, explained') },
  { id: 'advanced', label: tr('Avanzada', 'Advanced'), title: tr('Todos los parámetros, la gráfica de tono y las notas', 'Every parameter, the pitch graph and the notes') },
];

function ViewSwitch({ view, onSimple }: { view: AutotuneView; onSimple?: () => void }) {
  return (
    <div className="at-views" role="group" aria-label={tr('Vista del panel', 'Panel view')}>
      {VIEWS.map((v) => (
        <button
          key={v.id}
          type="button"
          className={`at-view ${view === v.id ? 'is-on' : ''}`}
          aria-pressed={view === v.id}
          title={v.title}
          onClick={() => {
            if (!onSimple) setAutotuneView(v.id);
            else if (v.id === 'simple') onSimple();
          }}
        >
          {v.label}
        </button>
      ))}
    </div>
  );
}

// ── Escucharme con este Autotune ────────────────────────────────────────────

/**
 * El atajo que faltaba: oírte YA por la pista de este Autotune. Antes el
 * monitor salía por la pista 1 del mixer aunque el Autotune estuviera en la
 * de la voz, y la única forma de cambiarlo era Ajustes → Audio y MIDI →
 * Pista. Un clic elige esta pista, abre el micro, enciende el monitor y abre
 * «Escucharme en vivo» para ver entrada y salida.
 */
function ListenRow({ trackIndex, enabled }: { trackIndex: number | null; enabled: boolean }) {
  const monitor = useInputMonitorStore((s) => s.monitor);
  useInputMonitorStore((s) => s.trackIndex);
  useProject();
  if (trackIndex === null || trackIndex <= 0) return null;
  const here = monitor && monitorTrackIndex() === trackIndex;
  return (
    <div className="at-listen">
      {here ? (
        <>
          <span className="at-listen-on">
            {enabled
              ? tr('Te estás escuchando con este Orbit Tune', 'You are hearing yourself with this Orbit Tune')
              : tr('Te escuchas por esta pista, pero este Orbit Tune está apagado', 'You hear yourself through this track, but this Orbit Tune is off')}
          </span>
          <button className="at-listen-btn" onClick={(e) => openMonitorPanel(e.currentTarget)}>
            {tr('Entrada y salida…', 'Input and output…')}
          </button>
          <button className="at-listen-btn" onClick={stopListening}>
            {tr('Dejar de escucharme', 'Stop monitoring')}
          </button>
        </>
      ) : (
        <button
          className="at-listen-btn primary"
          title={tr(
            'Abre el micro y te saca por esta pista, con este Orbit Tune puesto. Usa auriculares.',
            'Opens the mic and sends you through this track, with this Orbit Tune on. Use headphones.',
          )}
          onClick={(e) => void listenWithTrack(trackIndex, e.currentTarget)}
        >
          <IconHeadphones size={13} /> {tr('Escucharme con este Orbit Tune', 'Hear myself with this Orbit Tune')}
        </button>
      )}
    </div>
  );
}

// ── Parámetros ──────────────────────────────────────────────────────────────

function isSwitch(spec: ParamSpec): boolean {
  return spec.options?.length === 2 && spec.options[0] === 'No';
}

function ParamWidget({
  spec,
  value,
  paramRef,
  onChange,
}: {
  spec: ParamSpec;
  value: number;
  paramRef: ParamRef | undefined;
  /** `merge` = arrastre de perilla (un solo paso de undo). */
  onChange: (v: number, merge: boolean) => void;
}) {
  const { onContextMenu, menu } = useParamMenu(paramRef, () => onChange(spec.default, false));
  if (spec.options && isSwitch(spec)) {
    const on = Math.round(value) === 1;
    return (
      <>
        <label className="at-switch" onContextMenu={onContextMenu}>
          <input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked ? 1 : 0, false)} />
          <span className="at-switch-track" aria-hidden="true" />
          <span className="at-switch-label">{paramLabel(spec.label)}</span>
        </label>
        {menu}
      </>
    );
  }
  if (spec.options) {
    const index = Math.min(spec.options.length - 1, Math.max(0, Math.round(value)));
    return (
      <>
        <label className="at-field" onContextMenu={onContextMenu}>
          <span className="at-field-label">{paramLabel(spec.label)}</span>
          <PopupButton
            label={paramLabel(spec.label)}
            wide
            classic="at-select"
            value={index}
            options={spec.options.map((opt, i) => ({ value: i, label: paramOptionLabel(opt) }))}
            onChange={(i) => onChange(i, false)}
          />
        </label>
        {menu}
      </>
    );
  }
  return (
    <div className="at-knob">
      <Knob
        {...paramKnob(spec, paramLabel(spec.label))}
        value={value}
        size={34}
        showValue
        onChange={(v) => onChange(v, true)}
        paramRef={paramRef}
      />
    </div>
  );
}

function MidiControls({
  project,
  slot,
  onToggle,
  onChannel,
}: {
  project: Project;
  slot: EffectSlot;
  onToggle: (on: boolean, fallback: string | null) => void;
  onChannel: (id: string | null) => void;
}) {
  const midiSpec = specFor('midi');
  const on = Math.round(paramValue(slot, 'midi')) === 1;
  const channels = project.channelOrder.filter((id) => project.channels[id] !== undefined);
  const source = slot.midiSource !== undefined && project.channels[slot.midiSource] ? slot.midiSource : '';
  return (
    <>
      {midiSpec && (
        <label className="at-switch">
          <input type="checkbox" checked={on} onChange={(e) => onToggle(e.target.checked, channels[0] ?? null)} />
          <span className="at-switch-track" aria-hidden="true" />
          <span className="at-switch-label">{paramLabel(midiSpec.label)}</span>
        </label>
      )}
      <label className="at-field at-field-wide">
        <span className="at-field-label">{tr('Canal que manda las notas', 'Channel that sends the notes')}</span>
        <PopupButton
          label={tr('Canal que manda las notas', 'Channel that sends the notes')}
          search={tr('Buscar canal', 'Search channels')}
          wide
          classic="at-select"
          value={source}
          options={[{ value: '', label: tr('Ningún canal', 'No channel') }, ...channels.map((id) => ({ value: id, label: project.channels[id]!.name }))]}
          onChange={(id) => onChannel(id === '' ? null : id)}
        />
      </label>
      {on && source === '' && <p className="at-note">{tr('Sin canal, el modo MIDI no tiene notas a las que afinar.', 'Without a channel, MIDI mode has no notes to tune to.')}</p>}
    </>
  );
}

// ── Presets ─────────────────────────────────────────────────────────────────

function PresetRow({ matchedId, onPick }: { matchedId: string | null; onPick: (id: string) => void }) {
  const matched = AUTOTUNE_PRESETS.find((p) => p.id === matchedId) ?? null;
  return (
    <div className="at-presets">
      <div className="at-preset-list" role="group" aria-label={tr('Presets', 'Presets')}>
        {AUTOTUNE_PRESETS.map((p) => (
          <button
            key={p.id}
            type="button"
            className={`at-preset ${p.id === matchedId ? 'is-on' : ''}`}
            aria-pressed={p.id === matchedId}
            title={p.why}
            onClick={() => onPick(p.id)}
          >
            {p.label}
          </button>
        ))}
      </div>
      <p className="at-preset-why">{matched ? matched.why : tr('Ajuste propio: no coincide con ningún preset.', 'Custom setting: matches no preset.')}</p>
    </div>
  );
}

// ── Teclado de notas ────────────────────────────────────────────────────────

function NoteKeyboard({
  root,
  scale,
  noteMask,
  onToggle,
  onReset,
}: {
  root: number;
  scale: number;
  noteMask: number;
  onToggle: (pc: number) => void;
  onReset: () => void;
}) {
  const keys = keyboardKeys(noteMask, scale, root);
  const custom = isCustomMask(noteMask, scale);
  return (
    <div className="at-keys-row">
      <span className="at-keys-label">{tr('Notas', 'Notes')}</span>
      <div className="at-keys" role="group" aria-label={tr('Notas a las que afina', 'Notes it tunes to')}>
        {keys.map((k) => (
          <button
            key={k.pc}
            type="button"
            className={[
              'at-key',
              k.black ? 'is-black' : 'is-white',
              k.active ? 'is-on' : '',
              k.isRoot ? 'is-root' : '',
              !k.inScale ? 'is-out' : '',
            ].join(' ')}
            aria-pressed={k.active}
            title={`${pitchClassName(k.pc)}${k.isRoot ? tr(' (tónica)', ' (root)') : ''}${k.inScale ? '' : tr(' · fuera de la escala', ' · out of scale')}`}
            onClick={() => onToggle(k.pc)}
          >
            {pitchClassName(k.pc)}
          </button>
        ))}
      </div>
      <button type="button" className="at-btn" disabled={noteMask === 0} onClick={onReset}>
        {tr('Volver a la escala', 'Back to the scale')}
      </button>
      {custom && <span className="at-note">{tr('Notas a mano', 'Hand-picked notes')}</span>}
    </div>
  );
}

// ── Lo vivo ─────────────────────────────────────────────────────────────────


function PitchGraph({ root, scale, noteMask, range }: { root: number; scale: number; noteMask: number; range: number }) {
  const windowMs = GRAPH_WINDOW_SEC * 1000;
  // El instante del último pintado y el punto más nuevo que había entonces: si
  // no llegó nada y lo pintado ya no se ve, el tic devuelve el mismo `now` y la
  // gráfica no se reconcilia (con el micro en silencio, ni un render).
  const painted = useRef<{ now: number; newest: number | null }>({ now: Number.NaN, newest: null });
  const now = useLiveValue(
    (t) => {
      const newest = tuneHistory.newestTime();
      const last = painted.current;
      if (!graphNeedsRepaint(newest, last.now, last.newest, windowMs)) return last.now;
      painted.current = { now: t, newest };
      return t;
    },
    () => {
      const t = performance.now();
      painted.current = { now: t, newest: tuneHistory.newestTime() };
      return t;
    },
  );
  const boxRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ width: 480, height: 200 });
  const center = useRef<number | null>(null);
  const lastAt = useRef<number | null>(null);

  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!el) return undefined;
    const ro = new ResizeObserver((entries) => {
      const r = entries[0]?.contentRect;
      if (r && r.width > 0 && r.height > 0) setSize({ width: Math.round(r.width), height: Math.round(r.height) });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const all = tuneHistory.since(now - windowMs - 200);

  // Auto-centrado: se desliza hacia donde se canta.
  if (center.current === null) center.current = defaultCenterForRange(range);
  const dt = lastAt.current === null ? 0 : (now - lastAt.current) / 1000;
  center.current = nextCenter(center.current, singingCenter(all, now), dt);
  lastAt.current = now;

  const view: GraphView = {
    center: center.current,
    span: GRAPH_SPAN,
    width: size.width,
    height: size.height,
    now,
    windowMs,
  };
  const pts = visiblePoints(all, view);
  const rows = noteRows(view, root, activeRelative(noteMask, scale));
  const ticks = Array.from({ length: GRAPH_WINDOW_SEC }, (_, i) => timeToX(now - (i + 1) * 1000, view));

  return (
    <div className="at-graph" ref={boxRef}>
      <svg
        className="at-graph-svg"
        width={size.width}
        height={size.height}
        viewBox={`0 0 ${size.width} ${size.height}`}
        role="img"
        aria-label={tr('Tono en vivo: entrada, nota objetivo y salida', 'Live pitch: input, target note and output')}
      >
        {rows.map((r) => (
          <g key={r.midi}>
            {r.active && (
              <rect
                className={`at-row ${r.isRoot ? 'is-root' : ''}`}
                x={0}
                y={r.top}
                width={size.width}
                height={Math.max(0, r.bottom - r.top)}
              />
            )}
            <line className="at-row-line" x1={0} x2={size.width} y1={r.bottom} y2={r.bottom} />
            {r.active && rowLabelFits(r, size.height) && (
              <text className={`at-row-label ${r.isRoot ? 'is-root' : ''}`} x={6} y={r.y} dominantBaseline="central">
                {r.label}
              </text>
            )}
          </g>
        ))}
        {ticks.map((x, i) => (
          <line key={i} className="at-tick" x1={x} x2={x} y1={0} y2={size.height} />
        ))}
        <path className="at-trace at-trace-target" d={tracePath(pts, 'target', view)} />
        <path className="at-trace at-trace-input" d={tracePath(pts, 'input', view)} />
        <path className="at-trace at-trace-output" d={tracePath(pts, 'output', view)} />
      </svg>
      <div className="at-legend">
        <span className="at-legend-item is-input">{tr('Entrada', 'Input')}</span>
        <span className="at-legend-item is-target">{tr('Objetivo', 'Target')}</span>
        <span className="at-legend-item is-output">{tr('Salida', 'Output')}</span>
      </div>
    </div>
  );
}

function Tuner() {
  // Una lectura «caduca» a los 250 ms sin voz: la aguja no se queda colgada. La
  // clave es el instante del último punto con voz vigente: solo re-renderiza
  // cuando llega otro o cuando caduca.
  const key = useLiveValue(
    (now) => tunerKey(tuneHistory, now),
    () => tunerKey(tuneHistory, performance.now()),
  );
  const reading = tunerReading(key === null ? null : tuneHistory.lastVoiced(key));
  const angle = reading ? reading.needle * 45 : 0;
  return (
    <div className={`at-tuner ${reading ? '' : 'is-idle'} ${reading?.inTune ? 'is-in-tune' : ''}`}>
      <svg className="at-tuner-dial" viewBox="0 0 120 70" aria-hidden="true">
        <path className="at-dial-arc" d="M 17.6 25.6 A 60 60 0 0 1 102.4 25.6" />
        {[-45, -22.5, 0, 22.5, 45].map((a) => (
          <line
            key={a}
            className={`at-dial-tick ${a === 0 ? 'is-center' : ''}`}
            x1={60}
            y1={8}
            x2={60}
            y2={a === 0 ? 18 : 14}
            transform={`rotate(${a} 60 68)`}
          />
        ))}
        <line className="at-dial-needle" x1={60} y1={68} x2={60} y2={14} transform={`rotate(${angle} 60 68)`} />
        <circle className="at-dial-hub" cx={60} cy={68} r={3.5} />
      </svg>
      <div className="at-tuner-note">{reading ? reading.note : '—'}</div>
      <div className="at-tuner-cents">{reading ? formatCents(reading.cents) : tr('Sin voz', 'No voice')}</div>
    </div>
  );
}

function LatencyChip({ hasMode }: { hasMode: boolean }) {
  // La latencia llega con los medidores y casi nunca cambia: se relee en el
  // tic, pero solo re-renderiza cuando el número es otro.
  const latency = useLiveValue(
    () => tuneHistory.latency,
    () => tuneHistory.latency,
  );
  const info = latencyInfo(latency, engineSampleRate(), hasMode);
  if (!info) return <span className="at-latency is-unknown">{tr('Latencia: —', 'Latency: —')}</span>;
  return (
    <span className={`at-latency ${info.high ? 'is-high' : ''}`} title={info.hint ?? tr('Retardo que mete el efecto', 'Delay added by the effect')}>
      {tr('Latencia', 'Latency')} {formatLatency(info.ms)}
      {info.hint && <span className="at-latency-hint">{info.hint}</span>}
    </span>
  );
}
