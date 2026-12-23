/** Un efecto por su id, esté donde esté, para quien lo pinta. */

import { useCallback, useRef, useSyncExternalStore } from 'react';
import { effectSpecs, findSlot, type EffectSlot, type Id, type ParamSpec, type Project } from '@orbit/core';
import { slotLabel } from '../editors/mixer/mixer-format';
import { chainOwner } from '../editors/fx-chain/chain-owner';
import type { SlotAddress } from '../editors/fx-chain/chain-address';
import { store } from '../state/app';
import { usePluginsStore, type PluginInfo } from '../state/plugins';

export interface SlotView {
  at: SlotAddress;
  slot: EffectSlot;
  /** De quién es la cadena, y en qué pista suena. */
  owner: string;
  track: number;
}

export function readSlot(project: Project, id: Id): SlotView | null {
  const place = findSlot(project, id);
  if (!place) return null;
  const { slot, ...at } = place;
  const { name, track } = chainOwner(project, at);
  return { at, slot: structuredClone(slot), owner: name, track };
}

/** Repinta solo si cambió algo suyo, no con cada nota que se mueva en el proyecto. */
export function useSlot(id: Id): SlotView | null {
  const last = useRef<{ version: number; key: string; view: SlotView | null } | null>(null);
  const read = useCallback(() => {
    const version = store.getVersion();
    if (last.current?.version === version && last.current.view?.slot.id === id) return last.current.view;
    const view = readSlot(store.project, id);
    const key = JSON.stringify(view);
    if (last.current?.key === key) last.current.version = version;
    else last.current = { version, key, view };
    return last.current.view;
  }, [id]);
  return useSyncExternalStore(store.subscribe, read);
}

export interface SlotKind {
  /** Cómo se llama: «Orbit EQ», o el nombre del plugin. */
  name: string;
  specs: readonly ParamSpec[];
  plugin?: PluginInfo;
  /** Es un plugin y su archivo ya no está. */
  missing: boolean;
}

export function slotKind(slot: EffectSlot, plugins: readonly PluginInfo[]): SlotKind {
  const plugin = slot.kind === 'plugin' ? plugins.find((p) => p.id === slot.pluginId) : undefined;
  return {
    name: slotLabel(slot, [...plugins]),
    specs: plugin?.params ?? effectSpecs(slot.kind),
    ...(plugin ? { plugin } : null),
    missing: slot.kind === 'plugin' && !plugin,
  };
}

export function useSlotKind(slot: EffectSlot): SlotKind {
  return slotKind(slot, usePluginsStore((s) => s.plugins));
}
