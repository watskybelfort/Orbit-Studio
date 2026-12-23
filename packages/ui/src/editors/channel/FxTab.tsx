/**
 * Pestaña "Efectos": los cuatro inserts PROPIOS del canal (`Channel.fx`).
 *
 * Suenan entre las voces y la pista de mixer, y el volumen/pan del canal va
 * después de la cadena. Eso es lo que permite bajarle el reverb a UN sonido
 * sin gastar un insert del mixer ni arrastrar a los demás canales que
 * compartan pista.
 *
 * La cadena se maneja igual que la del mixer (menú "+", perillas generadas
 * desde EFFECT_PARAMS, dry/wet por slot, bypass y quitar), pero el código está
 * duplicado aquí a propósito: el panel del mixer es de otra ventana y otro
 * ciclo de vida, y acoplarlos por un puñado de botones ata dos editores que
 * evolucionan por separado.
 *
 * Excepción: el Autotune no se edita con perillas sueltas aquí dentro, sino con
 * su panel propio (`editors/autotune`, gráfica de tono, teclado de notas,
 * presets) en una ventana flotante con sitio —igual que en el Mixer—, porque
 * ese panel ya sabe direccionar un efecto de canal (`chain: 'channel'`).
 */

import { useCallback, useEffect, useState } from 'react';
import {
  CHANNEL_SLOTS,
  EFFECT_LABELS,
  EFFECT_PARAMS,
  formatPercent,
  newId,
  paramLabel,
  trackOfChannel,
  type Channel,
  type EffectKind,
  type EffectSlot,
  type MixerTrack,
} from '@orbit/core';
import { store } from '../../state/app';
import { defaultPluginParams } from '../../state/plugin-parse';
import { usePluginsStore, type PluginInfo } from '../../state/plugins';
import { useProject } from '../../state/useProject';
import { ChannelPluginView } from '../../plugins/PluginView';
import { Knob } from '../../widgets/Knob';
import { MenuPortal } from '../../widgets/MenuPortal';
import { tr } from '@orbit/core';
import { AutotunePanel } from '../autotune';
import { FloatingPanel } from '../../widgets/FloatingPanel';
import { EffectMenu } from '../mixer/EffectMenu';
import { isVoiceName } from '../mixer/effect-groups';
import { insertEffectParams } from '../mixer/vocal-chain';
import { ParamControl } from './ParamControl';

// Los efectos insertables, por familias y con buscador, son los del menú del
// Mixer (`EffectMenu`, reglas en `mixer/effect-groups.ts`): mismo orden y
// mismos nombres en los dos sitios; 'plugin' entra por «Mis plugins».

/** Nombre visible de un slot: los kind 'plugin' toman el del registro. */
function slotLabel(slot: EffectSlot, plugins: PluginInfo[]): string {
  if (slot.kind !== 'plugin') return EFFECT_LABELS[slot.kind];
  return plugins.find((p) => p.id === slot.pluginId)?.name ?? EFFECT_LABELS.plugin;
}

export interface FxTabProps {
  channel: Channel;
  mixer: MixerTrack[];
}

export function FxTab({ channel, mixer }: FxTabProps) {
  const project = useProject();
  const plugins = usePluginsStore((s) => s.plugins);
  const [expanded, setExpanded] = useState<number | null>(null);
  // Pista donde de verdad compila el canal: `channel.mixerTrack` es el campo
  // crudo que el usuario asignó, pero un canal sin pista propia dentro de una
  // carpeta con bus se compila en el BUS del grupo (`trackOfChannel`,
  // `@orbit/core` — mismo criterio que ya usan `MixTab.tsx` y `ChannelRack.tsx`).
  // El tap del scope de un insert de esta pestaña tiene que medir eso, no el
  // máster.
  const effectiveTrack = trackOfChannel(project, channel.id);
  const [menu, setMenu] = useState<{ slot: number; x: number; y: number; anchor: Element } | null>(
    null,
  );

  /** Panel del Autotune abierto (ventana flotante), por índice de slot. */
  const [tunePanel, setTunePanel] = useState<{ slot: number; x: number; y: number; anchor: Element } | null>(
    null,
  );

  // Cambiar de canal cierra editor, menú y panel: los slots son de otra cadena.
  useEffect(() => {
    setExpanded(null);
    setMenu(null);
    setTunePanel(null);
  }, [channel.id]);

  const insert = useCallback(
    (slotIndex: number, kind: EffectKind) => {
      const slot: EffectSlot = {
        id: newId(),
        kind,
        enabled: true,
        mix: 1,
        // El Autotune entra en la tonalidad del tema, no en La menor de fábrica.
        params: insertEffectParams(kind, store.project),
      };
      store.dispatch(
        { type: 'setChannelEffect', channelId: channel.id, slotIndex, slot },
        { label: tr(`${EFFECT_LABELS[kind]} en "${channel.name}"`, `${EFFECT_LABELS[kind]} on "${channel.name}"`) },
      );
      // El Autotune no se despliega en línea: su panel se abre desde el nombre.
      setExpanded(kind === 'autotune' ? null : slotIndex);
    },
    [channel.id, channel.name],
  );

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
        { type: 'setChannelEffect', channelId: channel.id, slotIndex, slot },
        { label: tr(`${plugin.name} en "${channel.name}"`, `${plugin.name} on "${channel.name}"`) },
      );
      setExpanded(slotIndex);
    },
    [channel.id, channel.name],
  );

  const slots = Array.from({ length: CHANNEL_SLOTS }, (_, i) => channel.fx?.[i] ?? null);
  const used = slots.filter(Boolean).length;

  return (
    <div className="chan-tab">
      <p className="chan-note">
        {tr(`Estos ${CHANNEL_SLOTS} efectos son solo de `, `These ${CHANNEL_SLOTS} effects belong only to `)}
        <b>{channel.name}</b>
        {tr(
          `: van antes de su pista de mixer, así que no tocan a los demás canales que salgan por ahí. ${used}/${CHANNEL_SLOTS} en uso.`,
          `: they come before its mixer track, so they don't touch the other channels routed there. ${used}/${CHANNEL_SLOTS} in use.`,
        )}
      </p>

      <div className="chan-fx-list">
        {slots.map((slot, i) => {
          if (!slot) {
            return (
              <div key={`empty-${i}`} className="chan-fx-slot empty">
                <span className="chan-fx-index">{i + 1}</span>
                <button
                  className="chan-fx-add"
                  title={tr('Insertar efecto en este canal', 'Insert an effect on this channel')}
                  onClick={(e) => {
                    const r = e.currentTarget.getBoundingClientRect();
                    setMenu({ slot: i, x: r.left, y: r.bottom + 2, anchor: e.currentTarget });
                  }}
                >
                  {tr('+ Efecto', '+ Effect')}
                </button>
              </div>
            );
          }
          const name = slotLabel(slot, plugins);
          return (
            <div key={slot.id} className="chan-fx-slot">
              <div className={`chan-fx-row${slot.enabled ? '' : ' off'}`}>
                <span className="chan-fx-index">{i + 1}</span>
                <button
                  className={`chan-fx-led${slot.enabled ? ' on' : ''}`}
                  title={slot.enabled ? tr('Poner en bypass', 'Bypass') : tr('Activar', 'Enable')}
                  onClick={() =>
                    store.dispatch(
                      {
                        type: 'patchChannelEffect',
                        channelId: channel.id,
                        slotIndex: i,
                        patch: { enabled: !slot.enabled },
                      },
                      { label: `${slot.enabled ? 'Bypass' : tr('Activar', 'Enable')} ${name}` },
                    )
                  }
                />
                <button
                  className="chan-fx-name"
                  title={slot.kind === 'autotune' ? tr('Abrir el panel del Autotune', 'Open the Autotune panel') : tr('Ver y tocar sus parámetros', 'View and tweak its parameters')}
                  onClick={(e) => {
                    if (slot.kind === 'autotune') {
                      // El panel pide ~520 px: ventana flotante, no en línea.
                      const r = e.currentTarget.getBoundingClientRect();
                      setTunePanel({ slot: i, x: r.left, y: r.bottom + 2, anchor: e.currentTarget });
                      setExpanded(null);
                      return;
                    }
                    setExpanded(expanded === i ? null : i);
                  }}
                >
                  {name}
                </button>
                <Knob
                  value={slot.mix}
                  min={0}
                  max={1}
                  defaultValue={1}
                  size={22}
                  name={tr(`Mezcla de ${name}`, `${name} mix`)}
                  format={formatPercent}
                  onChange={(v) =>
                    store.dispatch(
                      {
                        type: 'patchChannelEffect',
                        channelId: channel.id,
                        slotIndex: i,
                        patch: { mix: v },
                      },
                      { mergeKey: `chfx:${channel.id}:${i}:mix`, label: 'Dry/Wet' },
                    )
                  }
                />
                <button
                  className="chan-fx-del"
                  title={tr('Quitar efecto', 'Remove effect')}
                  onClick={() => {
                    store.dispatch(
                      { type: 'setChannelEffect', channelId: channel.id, slotIndex: i, slot: null },
                      { label: tr(`Quitar ${name} de "${channel.name}"`, `Remove ${name} from "${channel.name}"`) },
                    );
                    if (expanded === i) setExpanded(null);
                    if (tunePanel?.slot === i) setTunePanel(null);
                  }}
                >
                  ×
                </button>
              </div>
              {expanded === i && slot.kind !== 'autotune' && (
                <ChannelEffectEditor
                  channelId={channel.id}
                  slotIndex={i}
                  slot={slot}
                  mixer={mixer}
                  trackIndex={effectiveTrack}
                />
              )}
            </div>
          );
        })}
      </div>

      {tunePanel && (
        <FloatingPanel
          anchor={tunePanel.anchor}
          x={tunePanel.x}
          y={tunePanel.y}
          memoryKey="autotune"
          title={tr(`Orbit Autotune · ${channel.name} · efecto ${tunePanel.slot + 1}`, `Orbit Autotune · ${channel.name} · effect ${tunePanel.slot + 1}`)}
          onClose={() => setTunePanel(null)}
        >
          <AutotunePanel chain="channel" channelId={channel.id} slotIndex={tunePanel.slot} />
        </FloatingPanel>
      )}

      {menu && (
        <MenuPortal
          anchor={menu.anchor}
          x={menu.x}
          y={menu.y}
          className="fx-pick-menu"
          onClose={() => setMenu(null)}
        >
          <EffectMenu
            voice={isVoiceName(channel.name) || isVoiceName(mixer[effectiveTrack]?.name)}
            plugins={plugins.filter((p) => p.effect)}
            onInsert={(kind) => {
              insert(menu.slot, kind);
              setMenu(null);
            }}
            onInsertPlugin={(p) => {
              insertPlugin(menu.slot, p);
              setMenu(null);
            }}
          />
        </MenuPortal>
      )}
    </div>
  );
}

// ── Editor de un insert del canal ────────────────────────────────────────────

function ChannelEffectEditor({
  channelId,
  slotIndex,
  slot,
  mixer,
  trackIndex,
}: {
  channelId: string;
  slotIndex: number;
  slot: EffectSlot;
  mixer: MixerTrack[];
  /** Pista de mixer del canal: de ahí sale el tap si la vista pide señal. */
  trackIndex: number;
}) {
  const plugins = usePluginsStore((s) => s.plugins);
  const sources = usePluginsStore((s) => s.sources);
  const plugin = slot.kind === 'plugin' ? plugins.find((p) => p.id === slot.pluginId) : undefined;
  const specs = slot.kind === 'plugin' ? (plugin?.params ?? []) : EFFECT_PARAMS[slot.kind];
  const pluginMissing = slot.kind === 'plugin' && !plugin;
  // Igual que en el mixer: la vista solo aparece si el plugin declara
  // `createView`, y su código cruza como texto al worker de la vista.
  const pluginSource = plugin?.view ? sources.get(plugin.id) : undefined;

  return (
    <div className="chan-fx-editor">
      {plugin?.view && pluginSource && (
        <ChannelPluginView
          pluginId={plugin.id}
          source={pluginSource}
          view={plugin.view}
          paramKeys={plugin.params.map((p) => p.key)}
          defaults={defaultPluginParams(plugin.params)}
          channelId={channelId}
          slotIndex={slotIndex}
          trackIndex={trackIndex}
        />
      )}
      {pluginMissing && (
        <div className="chan-warn">
          {tr('Plugin no encontrado:', 'Plugin not found:')} {slot.pluginId ?? tr('(sin id)', '(no id)')}
        </div>
      )}
      {specs.length === 0 && slot.kind !== 'compressor' && !pluginMissing && (
        <div className="chan-warn">{tr('Sin parámetros.', 'No parameters.')}</div>
      )}
      <div className="chan-knobs">
        {specs.map((spec) => (
          <ParamControl
            key={spec.key}
            spec={spec}
            value={slot.params[spec.key] ?? spec.default}
            onChange={(v) =>
              store.dispatch(
                { type: 'setChannelEffectParam', channelId, slotIndex, key: spec.key, value: v },
                { mergeKey: `chfx:${channelId}:${slotIndex}:${spec.key}`, label: paramLabel(spec.label) },
              )
            }
            // Igual que en el mixer: un plugin declara sus rangos fuera del
            // registro de params, así que su perilla no es automatizable.
            paramRef={
              slot.kind === 'plugin'
                ? undefined
                : { kind: 'channelFx', channelId, slotIndex, param: spec.key }
            }
          />
        ))}
      </div>
      {slot.kind === 'compressor' && (
        <label className="chan-side">
          <span>Sidechain</span>
          <select
            className="chan-select"
            value={slot.sidechainSource ?? -1}
            onChange={(e) => {
              const v = Number(e.target.value);
              store.dispatch(
                {
                  type: 'patchChannelEffect',
                  channelId,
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
