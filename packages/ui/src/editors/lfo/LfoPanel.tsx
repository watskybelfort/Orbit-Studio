/**
 * Panel de LFOs: la lista de moduladores del proyecto.
 *
 * Un LFO no dibuja el valor de un parámetro (eso es un clip de
 * automatización): lo hace **oscilar alrededor del valor que tenga**, así que
 * si además hay automatización en el mismo destino, el LFO ondula sobre la
 * curva. Se crean desde el menú contextual de cualquier perilla; aquí se
 * ajustan forma, velocidad (en beats por ciclo), profundidad y fase.
 *
 * La perilla de la UI NO se mueve con el LFO: la modulación vive en el motor
 * y el valor guardado sigue siendo la base. Por eso cada fila muestra el
 * recorrido real ("0.50 → 1.50") calculado con las mismas conversiones del
 * kernel (`paramRefValue`), y así se ve de un vistazo hasta dónde llega.
 */

import {
  LFO_SHAPES,
  describeParamRef,
  instrumentSpecs,
  formatParamRef,
  paramRefNorm,
  tr,
  trCount,
  formatNumber,
  formatPercent,
  type Lfo,
  type LfoShape,
  type Project,
} from '@orbit/core';
import { IconClose, IconLfo } from '../../icons';
import { EmptyState, PopupButton } from '../../kit';
import { useUiStyle } from '../../kit/use-ui-style';
import { MenuButton } from '../../shell/menu-list';
import type { MenuItem } from '../../shell/menu-model';
import { addLfoFor, removeLfo } from '../../state/param-actions';
import { store } from '../../state/app';
import { useProject } from '../../state/useProject';
import { Knob } from '../../widgets/Knob';
import { EditorBar } from '../bar/EditorBar';
import { LfoWave } from './LfoWave';
import './lfo.css';

/** Velocidades ofrecidas, en beats por ciclo (rejilla musical). */
const RATES: { beats: number; label: string }[] = [
  { beats: 0.25, label: '1/16' },
  { beats: 0.5, label: '1/8' },
  { beats: 1, label: '1/4' },
  { beats: 2, label: '1/2' },
  { beats: 4, label: tr('1 compás', '1 bar') },
  { beats: 8, label: tr('2 compases', '2 bars') },
  { beats: 16, label: tr('4 compases', '4 bars') },
  { beats: 32, label: tr('8 compases', '8 bars') },
];

const SHAPE_LABELS: Record<LfoShape, string> = {
  sine: tr('Seno', 'Sine'),
  triangle: tr('Triángulo', 'Triangle'),
  saw: tr('Sierra', 'Saw'),
  square: tr('Cuadrada', 'Square'),
  random: tr('Aleatoria (S&H)', 'Random (S&H)'),
};

export function LfoPanel() {
  const project = useProject();
  const lfos = Object.values(project.lfos);

  return (
    <div className="lfo">
      <EditorBar title={lfos.length === 0 ? 'LFO' : trCount(lfos.length, 'LFO', 'LFOs', 'LFO', 'LFOs')}>
        {lfos.length > 0 && <AddLfo />}
        <span className="lfo-hint">{tr('También con clic derecho en cualquier perilla', 'Also by right-clicking any knob')}</span>
      </EditorBar>

      {lfos.length === 0 ? (
        <EmptyState
          icon={<IconLfo size={32} />}
          title={tr('Nada se mueve solo todavía', 'Nothing moves on its own yet')}
          actions={<AddLfo look="fill" />}
        >
          {tr(
            'Un LFO mueve una perilla sin parar, al ritmo de la canción: un filtro que respira, un volumen que late.',
            'An LFO keeps a knob moving in time with the song: a breathing filter, a pulsing volume.',
          )}
        </EmptyState>
      ) : (
        <div className="lfo-list">
          {lfos.map((lfo) => (
            <LfoRow key={lfo.id} lfo={lfo} project={project} />
          ))}
        </div>
      )}
    </div>
  );
}

/** «Añadir LFO a…»: el Master y cada canal, con lo que más se modula. Lo demás, con clic derecho en su perilla. */
function AddLfo({ look }: { look?: 'fill' }) {
  const classic = useUiStyle() === 'classic';
  const items = (): MenuItem[] => [
    { label: tr('Volumen del Master', 'Master volume'), action: () => void addLfoFor({ kind: 'mixer', trackIndex: 0, param: 'volume' }) },
    { separator: true, label: '' },
    ...store.project.channelOrder.flatMap((id): MenuItem[] => {
      const channel = store.project.channels[id];
      if (!channel) return [];
      const filter = instrumentSpecs(channel.kind).some((s) => s.key === 'cutoff');
      return [{
        label: channel.name,
        submenu: [
          ...(filter ? [{ label: tr('Filtro', 'Filter'), action: () => void addLfoFor({ kind: 'channel', channelId: id, param: 'cutoff' }) }] : []),
          { label: tr('Volumen', 'Volume'), action: () => void addLfoFor({ kind: 'channelMix', channelId: id, param: 'volume' }) },
          { label: tr('Panorama', 'Pan'), action: () => void addLfoFor({ kind: 'channelMix', channelId: id, param: 'pan' }) },
        ],
      }];
    }),
  ];
  return (
    <MenuButton className={!classic ? 'o-btn' : look ? 'au-create' : 'tbtn'} look={look} items={items}>
      {tr('Añadir LFO a…', 'Add LFO to…')}
    </MenuButton>
  );
}

function LfoRow({ lfo, project }: { lfo: Lfo; project: Project }) {
  const patch = (p: Partial<Omit<Lfo, 'id'>>, label: string, mergeKey?: string) => {
    store.dispatch({ type: 'patchLfo', lfoId: lfo.id, patch: p }, { label, mergeKey });
  };

  const base = paramRefNorm(lfo.target, project);
  const range =
    base === null
      ? tr('destino perdido', 'missing target')
      : `${formatParamRef(lfo.target, project, clamp01(base - Math.abs(lfo.amount)))} → ${formatParamRef(
          lfo.target,
          project,
          clamp01(base + Math.abs(lfo.amount)),
        )}`;

  return (
    <div className={`lfo-row${lfo.enabled ? '' : ' off'}`}>
      <div className="lfo-what">
      <button
        className={`lfo-led${lfo.enabled ? ' on' : ''}`}
        title={lfo.enabled ? tr('Desactivar este LFO', 'Disable this LFO') : tr('Activar este LFO', 'Enable this LFO')}
        onClick={() =>
          patch({ enabled: !lfo.enabled }, lfo.enabled ? tr('Apagar LFO', 'Turn LFO off') : tr('Encender LFO', 'Turn LFO on'))
        }
      />

      <div className="lfo-target">
        <span className="lfo-name" title={describeParamRef(lfo.target, project)}>
          {describeParamRef(lfo.target, project)}
        </span>
        <span className="lfo-range" title={tr('Recorrido del parámetro con esta profundidad', 'Parameter range at this depth')}>
          {range}
        </span>
      </div>

      <LfoWave lfo={lfo} />
      </div>

      <div className="lfo-controls">
      <label className="lfo-field">
        {tr('Forma', 'Shape')}
        <PopupButton
          label={tr('Forma', 'Shape')}
          classic=""
          value={lfo.shape}
          options={LFO_SHAPES.map((s) => ({ value: s, label: SHAPE_LABELS[s] }))}
          onChange={(shape) => patch({ shape }, tr('Forma del LFO', 'LFO shape'))}
        />
      </label>

      <label className="lfo-field">
        {tr('Velocidad', 'Rate')}
        <PopupButton
          label={tr('Velocidad', 'Rate')}
          classic=""
          value={nearestRate(lfo.rateBeats)}
          options={RATES.map((r) => ({ value: r.beats, label: r.label }))}
          onChange={(rateBeats) => patch({ rateBeats }, tr('Velocidad del LFO', 'LFO rate'))}
        />
      </label>

      <Knob
        value={lfo.amount}
        min={-1}
        max={1}
        defaultValue={0.25}
        size={28}
        label={tr('Cantidad', 'Amount')}
        format={(v) => formatPercent(v, { signed: true })}
        onChange={(v) => patch({ amount: v }, tr('Profundidad del LFO', 'LFO depth'), `lfo:${lfo.id}:amt`)}
      />
      <Knob
        value={lfo.phase}
        min={0}
        max={1}
        defaultValue={0}
        size={28}
        label={tr('Fase', 'Phase')}
        format={(v) => `${formatNumber(v * 360)}°`}
        onChange={(v) => patch({ phase: v }, tr('Fase del LFO', 'LFO phase'), `lfo:${lfo.id}:phase`)}
      />

      </div>
      <button className="lfo-del" title={tr('Quitar este LFO', 'Remove this LFO')} onClick={() => removeLfo(lfo.id)}>
        <IconClose size={14} />
      </button>
    </div>
  );
}

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v));
}

/** La velocidad guardada puede no estar en la lista (proyecto de otra versión). */
function nearestRate(beats: number): number {
  let best = RATES[0]!.beats;
  for (const r of RATES) {
    if (Math.abs(r.beats - beats) < Math.abs(best - beats)) best = r.beats;
  }
  return best;
}
