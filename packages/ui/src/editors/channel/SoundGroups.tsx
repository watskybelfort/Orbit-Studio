/** Las perillas de un instrumento por grupos con nombre, y con su dibujo donde lo hay. */

import type { ReactNode } from 'react';
import {
  findNovaPreset, findPrismaPreset, instrumentLabel, instrumentSpecs, paramLabel, prismaMacroLabel,
  type Channel, type ParamSpec,
} from '@orbit/core';
import { store } from '../../state/app';
import type { SlotControls } from '../../plugin-window/controls';
import { ParamControl } from './ParamControl';
import { EnvelopeGraph, FilterGraph, LfoGraph } from './SoundGraphs';
import { pairUp, soundGroups, type SoundGroupId } from './sound-groups';

/** Los parámetros de un canal, como los pide una gráfica. */
function channelControls(channel: Channel, specs: readonly ParamSpec[]): SlotControls {
  const spec = (key: string) => specs.find((s) => s.key === key);
  return {
    specs,
    spec,
    get: (key) => store.project.channels[channel.id]?.params[key] ?? spec(key)?.default ?? 0,
    set: (values, what) => {
      const keys = Object.keys(values);
      const label = `${channel.name}: ${what}`;
      store.dispatch(
        { type: 'batch', label, commands: keys.map((key) => ({ type: 'setChannelParam', channelId: channel.id, key, value: values[key]! })) },
        { label, mergeKey: `chan:${channel.id}:${keys.join()}` },
      );
    },
    ref: (key) => (spec(key) ? { kind: 'channel', channelId: channel.id, param: key } : undefined),
  };
}

/** Las macros las nombra el preajuste cargado. */
function macroLabel(channel: Channel, key: string): string {
  const i = Number(key.slice('macro'.length)) - 1;
  if (channel.kind === 'nova') return findNovaPreset(channel.novaPreset)?.macros[i]?.label ?? '';
  return prismaMacroLabel(findPrismaPreset(channel.prismaPreset), i);
}

function graphOf(id: SoundGroupId, controls: SlotControls): ReactNode {
  const has = (...keys: string[]) => keys.every((key) => controls.spec(key));
  if (id === 'env' && has('attack', 'release')) return <EnvelopeGraph controls={controls} />;
  if (id === 'mod' && has('modAttack', 'modRelease')) return <EnvelopeGraph controls={controls} prefix="mod" />;
  if (id === 'filter' && has('cutoff')) return <FilterGraph controls={controls} />;
  if (id === 'lfo' && has('lfoAmount', 'lfoShape', 'lfoRate', 'lfoDelay')) return <LfoGraph controls={controls} />;
  return null;
}

export interface SoundGroupsProps {
  channel: Channel;
  specs: readonly ParamSpec[];
  setParam: (key: string, value: number, label?: string) => void;
  /** Debajo de las perillas de «Tono». */
  tone?: ReactNode;
}

export function SoundGroups({ channel, specs, setParam, tone }: SoundGroupsProps) {
  const controls = channelControls(channel, instrumentSpecs(channel.kind));
  const groups = pairUp(
    soundGroups(channel.kind, specs).map((g) => {
      const graph = graphOf(g.id, controls);
      return { ...g, graph, drawn: graph !== null };
    }),
  );
  return (
    <div className="snd-groups">
      {groups.map(({ id, title, specs: own, graph, wide }) => (
        <section key={id} className="chan-group" data-wide={wide || undefined}>
          <h4 className="chan-group-title">{groups.length === 1 ? instrumentLabel(channel.kind) : title}</h4>
          {graph && <div className="snd-graph">{graph}</div>}
          <div className="chan-knobs">
            {own.map((spec) => {
              const label = (id === 'macros' && macroLabel(channel, spec.key)) || spec.label;
              return (
                <ParamControl
                  key={spec.key}
                  spec={label === spec.label ? spec : { ...spec, label }}
                  size={36}
                  value={channel.params[spec.key] ?? spec.default}
                  onChange={(v) => setParam(spec.key, v, paramLabel(label))}
                  paramRef={{ kind: 'channel', channelId: channel.id, param: spec.key }}
                />
              );
            })}
          </div>
          {id === 'tone' && tone}
        </section>
      ))}
    </div>
  );
}
