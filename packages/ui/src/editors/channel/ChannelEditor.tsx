/**
 * Editor de canal — el panel del doble clic en el Channel Rack.
 *
 * Un canal se tocaba hasta ahora a trozos: dos perillas mini en el rack, el
 * volumen en el mixer y los parámetros del instrumento en ningún sitio. Aquí
 * está TODO lo que se le puede hacer a UN sonido, repartido en pestañas
 * porque son muchas opciones y una rejilla con cuarenta perillas no se lee:
 *
 * - Sonido: las perillas del instrumento (y, en el sampler, el recorte con su
 *   forma de onda: dónde entra, dónde corta, fades, reverse, fase, loop).
 * - Efectos: los cuatro inserts propios del canal, que son lo que permite
 *   bajarle el reverb a ESTE sonido sin tocar a los demás.
 * - Mezcla: volumen, pan, mute/solo y a qué pista de mixer sale.
 *
 * Renombrar, color y el atajo al Piano Roll viven en la cabecera, que se ve
 * desde cualquier pestaña.
 */

import { useEffect, useRef, useState } from 'react';
import { channelInUse, instrumentLabel, tr, type Channel } from '@orbit/core';
import { reportActivity } from '../../collab/presence';
import { IconChannel, IconPlay } from '../../icons';
import { Button, EmptyState, Segmented } from '../../kit';
import { useUiStyle } from '../../kit/use-ui-style';
import { MenuButton } from '../../shell/menu-list';
import { addInstrumentChannel } from '../../state/add-channel';
import { instrumentMenuItems } from '../rack/instrument-menu';
import { ensureAudioReady, store } from '../../state/app';
import { previewNote } from '../../state/active-notes';
import { useProject } from '../../state/useProject';
import { useUiStore } from '../../state/ui';
import { windowName } from '../../shell/window-catalog';
import { FxTab } from './FxTab';
import { MixTab } from './MixTab';
import { SoundTab } from './SoundTab';
import './channel.css';

type TabId = 'sound' | 'fx' | 'mix';

const TABS: { id: TabId; label: string; title: string }[] = [
  {
    id: 'sound',
    label: tr('Sonido', 'Sound'),
    title: tr('Las perillas del instrumento y el recorte del sample', 'The instrument knobs and the sample trim'),
  },
  { id: 'fx', label: tr('Efectos', 'Effects'), title: tr('Los cuatro inserts propios de este canal', 'This channel’s own four inserts') },
  {
    id: 'mix',
    label: tr('Mezcla y ruteo', 'Mix & routing'),
    title: tr('Volumen, pan, mute/solo, swing y pista de mixer', 'Volume, pan, mute/solo, swing and mixer track'),
  },
];

/** Altura de preview: kick en drums, C5 en el resto (la misma que el rack). */
function previewKey(channel: Channel): number {
  return channel.kind === 'drums' ? 36 : 60;
}

export function ChannelEditor() {
  const soft = useUiStyle() === 'soft';
  const project = useProject();
  const edited = useUiStore((s) => s.channelEditorId);
  const selected = useUiStore((s) => s.pianoRollChannelId);
  const channelId = channelInUse(project, edited, selected);
  const [tab, setTab] = useState<TabId>('sound');
  const asked = useUiStore((s) => s.channelEditorTab);
  useEffect(() => {
    if (asked === null) return;
    setTab(asked);
    useUiStore.setState({ channelEditorTab: null });
  }, [asked]);
  const [renaming, setRenaming] = useState(false);
  const cancelRename = useRef(false);

  const channel = channelId ? project.channels[channelId] : undefined;

  // Cambiar de canal cancela el renombrado a medias: el input llevaría el
  // nombre del canal anterior y lo aplicaría al nuevo.
  useEffect(() => {
    setRenaming(false);
  }, [channelId]);

  if (!channel) {
    return (
      <EmptyState
        icon={<IconChannel size={32} />}
        title={tr('Sin canales todavía', 'No channels yet')}
        actions={
          <MenuButton
            className="o-btn"
            look="fill"
            items={() => instrumentMenuItems().map(({ kind, label, blurb }) => ({ label, title: blurb, action: () => addInstrumentChannel(kind) }))}
          >
            {tr('Añadir canal', 'Add channel')}
          </MenuButton>
        }
      >
        {tr('Aquí se cambia el sonido de un canal, sus efectos y su mezcla.', 'This is where you change a channel’s sound, its effects and its mix.')}
      </EmptyState>
    );
  }

  const channelIndex = project.channelOrder.indexOf(channel.id);
  const sample = channel.sampleId ? project.samples[channel.sampleId] : undefined;
  const anySolo = project.channelOrder.some((id) => project.channels[id]?.solo === true);
  const fxCount = (channel.fx ?? []).filter(Boolean).length;

  const commitName = (raw: string) => {
    setRenaming(false);
    if (cancelRename.current) {
      cancelRename.current = false;
      return;
    }
    const name = raw.trim();
    if (!name || name === channel.name) return;
    store.dispatch(
      { type: 'patchChannel', channelId: channel.id, patch: { name } },
      { label: tr(`Renombrar canal a "${name}"`, `Rename channel to “${name}”`) },
    );
  };

  const preview = (on: boolean) => {
    if (on) ensureAudioReady();
    previewNote(channelIndex, previewKey(channel), on);
  };

  const openPianoRoll = () => {
    useUiStore.setState({ pianoRollChannelId: channel.id });
    useUiStore.getState().openWindow('pianoRoll');
  };

  /** Nova y Prisma tienen su propio browser de presets; desde aquí se llega. */
  const presetWindow = channel.kind === 'nova' ? 'nova' : channel.kind === 'prisma' ? 'prisma' : null;

  return (
    <div className="chan" onPointerDown={() => reportActivity(windowName('channelEditor'))}>
      <div className="chan-head">
        <label className="chan-color" title={tr('Color del canal', 'Channel color')}>
          <span className="chan-dot" style={{ background: channel.color }} />
          <input
            type="color"
            value={channel.color}
            onChange={(e) =>
              store.dispatch(
                { type: 'patchChannel', channelId: channel.id, patch: { color: e.target.value } },
                { label: tr('Color de canal', 'Channel color'), mergeKey: `chan:${channel.id}:color` },
              )
            }
          />
        </label>

        {renaming ? (
          <input
            className="chan-name-input"
            defaultValue={channel.name}
            autoFocus
            onFocus={(e) => e.currentTarget.select()}
            onBlur={(e) => commitName(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
              else if (e.key === 'Escape') {
                cancelRename.current = true;
                e.currentTarget.blur();
              }
            }}
          />
        ) : (
          <button
            className="chan-name"
            title={tr('Doble clic para renombrar', 'Double-click to rename')}
            onDoubleClick={() => setRenaming(true)}
            onKeyDown={(e) => {
              if (e.key !== 'F2' && e.key !== 'Enter') return;
              e.preventDefault();
              setRenaming(true);
            }}
          >
            {channel.name}
          </button>
        )}

        {(!soft || channel.name !== instrumentLabel(channel.kind)) && <span className="chan-kind">{instrumentLabel(channel.kind)}</span>}

        {soft && (
          <Segmented
            kind="tabs"
            label={tr('Partes del canal', 'Channel sections')}
            value={tab}
            options={TABS.map((t) => ({
              value: t.id,
              label: t.id === 'mix' ? tr('Mezcla', 'Mix') : t.id === 'fx' && fxCount > 0 ? `${t.label} · ${fxCount}` : t.label,
              title: t.title,
            }))}
            onChange={setTab}
          />
        )}

        <div className="chan-head-tools">
          <Button
            classic="chan-btn"
            icon={<IconPlay className="glyph" size={12} fill="currentColor" />}
            title={tr('Escuchar el canal (mantén pulsado)', 'Preview the channel (hold down)')}
            onPointerDown={(e) => {
              if (e.button === 0) preview(true);
            }}
            onPointerUp={() => preview(false)}
            onPointerLeave={() => preview(false)}
            onPointerCancel={() => preview(false)}
            onKeyDown={(e) => {
              if ((e.key !== 'Enter' && e.key !== ' ') || e.repeat) return;
              e.preventDefault();
              preview(true);
            }}
            onKeyUp={() => preview(false)}
            onBlur={() => preview(false)}
          >
            {!soft && <IconPlay className="glyph" size={12} fill="currentColor" />} {tr('Escuchar', 'Preview')}
          </Button>
          {presetWindow && (
            <Button
              classic="chan-btn"
              title={tr(
                `Elegir un preajuste (preset) en ${windowName(presetWindow)}`,
                `Pick a preset in ${windowName(presetWindow)}`,
              )}
              onClick={() => {
                useUiStore.setState(
                  channel.kind === 'nova'
                    ? { novaChannelId: channel.id }
                    : { prismaChannelId: channel.id },
                );
                useUiStore.getState().openWindow(presetWindow);
              }}
            >
              {tr('Preajustes', 'Presets')}
            </Button>
          )}
          <Button classic="chan-btn" title={tr('Editar las notas de este canal', 'Edit this channel’s notes')} onClick={openPianoRoll}>
            {windowName('pianoRoll')}
          </Button>
        </div>
      </div>

      {!soft && <div className="chan-tabs">
        {TABS.map((t) => (
          <button
            key={t.id}
            className={`chan-tabbtn${tab === t.id ? ' active' : ''}`}
            title={t.title}
            onClick={() => setTab(t.id)}
          >
            {t.label}
            {t.id === 'fx' && fxCount > 0 && <span className="chan-tab-count">{fxCount}</span>}
          </button>
        ))}
      </div>}

      <div className="chan-body">
        {tab === 'sound' && <SoundTab channel={channel} sample={sample} />}
        {tab === 'fx' && <FxTab channel={channel} />}
        {tab === 'mix' && <MixTab channel={channel} mixer={project.mixer} anySolo={anySolo} />}
      </div>
    </div>
  );
}
