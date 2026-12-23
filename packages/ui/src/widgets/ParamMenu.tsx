/**
 * Menú del clic derecho de una perilla o un fader.
 *
 * Arriba, su valor: escribirlo, volver al de fábrica, copiarlo y pegarlo. Lo
 * tienen todos. Debajo, si lleva un destino automatizable, el atajo de FL: en
 * vez de ir a la ventana de automatización y buscar el parámetro en tres
 * desplegables, aquí están su clip y su LFO, enlazados al destino correcto.
 *
 * Va por MenuPortal: una perilla puede estar dentro de una ventana interna con
 * blur (acrílico) o dentro de las cabeceras de la playlist, y ahí un
 * `position: fixed` se coloca contra la caja del ancestro y se recorta. El
 * portal lo pinta en el <body> del documento del ancla, así que sale entero y
 * también en un editor desacoplado.
 */

import { Fragment } from 'react';
import type { ParamRef } from '@orbit/core';
import { isAutomatableParamRef, tr } from '@orbit/core';
import {
  cancelMidiLearn,
  isLearning,
  midiMappingFor,
  midiSourceLabel,
  removeMidiMapping,
  startMidiLearn,
  useMidiLearnStore,
} from '../state/midi-learn';
import { addLfoFor, createAutomationClipFor, findLfoFor, removeLfo } from '../state/param-actions';
import { useProject } from '../state/useProject';
import { useUiStore } from '../state/ui';
import { MenuPortal } from './MenuPortal';
import './widgets.css';

/** Lo que se puede hacer con el valor de un control. */
export interface ParamMenuValue {
  /** Sin él, no tiene una cifra a la vista donde escribir. */
  type?: () => void;
  /** Sin él, el control no tiene valor de fábrica. */
  reset?: () => void;
  /** Sin él, mueve más de un valor. */
  copy?: () => void;
  /** Sin él, no hay nada copiado o aquí no significa nada. */
  paste?: () => void;
}

export interface NamedTarget {
  name: string;
  target: ParamRef;
}

export interface ParamMenuProps {
  value: ParamMenuValue;
  /** Destino automatizable; sin él, el menú es solo el del valor. */
  target?: ParamRef;
  /** Un nodo que mueve más de uno a la vez: el nombre de cada uno, encima de lo suyo. */
  targets?: readonly NamedTarget[];
  x: number;
  y: number;
  /** El mando que abrió el menú: dice en qué ventana hay que pintarlo. */
  anchor?: Element | null;
  onClose: () => void;
}

export function ParamMenu({ value, target, targets = [], x, y, anchor, onClose }: ParamMenuProps) {
  const run = (fn: () => void) => () => {
    fn();
    onClose();
  };
  return (
    <MenuPortal anchor={anchor} x={x} y={y} onClose={onClose} className="param-menu">
      {value.type && (
        <button className="param-menu-item" onClick={run(value.type)}>
          {tr('Escribir valor…', 'Type a value…')}
        </button>
      )}
      {value.reset && (
        <button className="param-menu-item" onClick={run(value.reset)}>
          {tr('Valor de fábrica', 'Reset to default')}
        </button>
      )}
      {value.copy && (
        <button className="param-menu-item" onClick={run(value.copy)}>
          {tr('Copiar valor', 'Copy value')}
        </button>
      )}
      {value.paste && (
        <button className="param-menu-item" onClick={run(value.paste)}>
          {tr('Pegar valor', 'Paste value')}
        </button>
      )}
      {target && (
        <>
          <div className="param-menu-sep" />
          <TargetItems target={target} run={run} />
        </>
      )}
      {targets.map((t) => (
        <Fragment key={t.name}>
          <div className="param-menu-sep" />
          <div className="menu-heading" role="presentation">{t.name}</div>
          <TargetItems target={t.target} run={run} named />
        </Fragment>
      ))}
    </MenuPortal>
  );
}

/** Automatización, LFO y MIDI del destino. `named`: bajo su nombre, todo junto: la raya va entre un parámetro y otro. */
function TargetItems({ target, run, named = false }: { target: ParamRef; run: (fn: () => void) => () => void; named?: boolean }) {
  const project = useProject();
  const lfo = findLfoFor(target, project);
  const mappings = useMidiLearnStore((s) => s.mappings);
  const learning = useMidiLearnStore((s) => s.learning);
  const mapping = midiMappingFor(target, mappings, project);
  const waiting = isLearning(target, learning, project);
  const automatable = isAutomatableParamRef(target, project);

  return (
    <>
      {automatable ? (
        <>
          <button className="param-menu-item" onClick={run(() => createAutomationClipFor(target))}>
            {tr('Crear clip de automatización', 'Create automation clip')}
          </button>
          {lfo ? (
            <>
              <button className="param-menu-item" onClick={run(() => removeLfo(lfo.id))}>
                {tr('Quitar LFO', 'Remove LFO')}
              </button>
              <button
                className="param-menu-item"
                onClick={run(() => useUiStore.getState().openWindow('lfo'))}
              >
                {tr('Ajustar LFO…', 'Edit LFO…')}
              </button>
            </>
          ) : (
            <button className="param-menu-item" onClick={run(() => addLfoFor(target))}>
              {tr('Añadir LFO', 'Add LFO')}
            </button>
          )}
        </>
      ) : (
        <div className="param-menu-note">
          {tr(
            'Este parámetro no se automatiza: cambiaría la reverb entera dentro del hilo de audio.',
            'This parameter cannot be automated: it would rebuild the whole reverb inside the audio thread.',
          )}
        </div>
      )}
      {!named && <div className="param-menu-sep" />}
      {mapping ? (
        <button className="param-menu-item" onClick={run(() => removeMidiMapping(mapping.source))}>
          {tr('Soltar', 'Unlink')} {midiSourceLabel(mapping.source)}
        </button>
      ) : waiting ? (
        <button className="param-menu-item learning" onClick={run(cancelMidiLearn)}>
          {tr('Mueve un mando… (clic para cancelar)', 'Move a control… (click to cancel)')}
        </button>
      ) : (
        <button className="param-menu-item" onClick={run(() => startMidiLearn(target))}>
          {tr('Aprender MIDI', 'MIDI learn')}
        </button>
      )}
    </>
  );
}
