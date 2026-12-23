/**
 * Pestaña "Mezcla y ruteo": lo que hace el canal DESPUÉS de sus inserts.
 *
 * Volumen y pan van con su `paramRef` de mezcla, así que se automatizan desde
 * aquí igual que desde el rack. El selector de pista de mixer es una lista de
 * verdad y no un número que hay que teclear: en el rack cabía un cuadradito,
 * aquí no hay excusa para no decir a dónde va el sonido.
 */

import {
  channelSwingCommand,
  formatGain,
  formatMpc,
  formatPan,
  formatPercent,
  mpcToSwing,
  ownSwing,
  tr,
  trackOfChannel,
  type Channel,
  type MixerTrack,
} from '@orbit/core';
import { Button, PopupButton, Segmented, Slider } from '../../kit';
import { store } from '../../state/app';
import { useProject } from '../../state/useProject';
import { useUiStore } from '../../state/ui';
import { Knob } from '../../widgets/Knob';
import { MpcPoints } from '../../widgets/MpcPoints';
import { mixerTrackLabel } from './format';

export interface MixTabProps {
  channel: Channel;
  mixer: MixerTrack[];
  /** Hay algún canal en solo: el resto está callado aunque no esté muteado. */
  anySolo: boolean;
}

export function MixTab({ channel, mixer, anySolo }: MixTabProps) {
  const project = useProject();
  const names = mixer.map((t) => t.name);
  // Por dónde compila DE VERDAD el canal: `channel.mixerTrack` es el campo
  // crudo que el usuario puso, pero un canal sin pista propia dentro de una
  // carpeta con bus se compila en el BUS del grupo (ver `trackOfChannel` en
  // `@orbit/core`) — mismo criterio que ya usan `run-export.ts` y
  // `executor.ts`. Leer el campo crudo aquí decía "Sale por Master" cuando en
  // realidad sonaba por el bus.
  const effectiveTrack = trackOfChannel(project, channel.id);
  const track = mixer[effectiveTrack];
  const slotCount = track ? track.slots.filter(Boolean).length : 0;
  const audible = !channel.mute && (!anySolo || channel.solo);

  const patch = (p: Partial<Channel>, label: string, mergeKey?: string) =>
    store.dispatch(
      { type: 'patchChannel', channelId: channel.id, patch: p },
      mergeKey ? { label, mergeKey } : { label },
    );

  const own = ownSwing(channel);
  const setSwing = (swing: number | null) =>
    store.dispatch(channelSwingCommand(channel.id, swing), {
      label: tr(`Swing de ${channel.name}`, `${channel.name} swing`),
      // Volver al del tema quita la clave: eso no es un paso de un arrastre.
      ...(swing === null ? null : { mergeKey: `chan:${channel.id}:swing` }),
    });

  return (
    <div className="chan-tab">
      <section className="chan-group">
        <h4 className="chan-group-title">{tr('Nivel', 'Level')}</h4>
        <div className="chan-knobs">
          <Knob
            value={channel.volume}
            min={0}
            max={2}
            defaultValue={0.78}
            magnet={1}
            size={44}
            label={tr('Volumen', 'Volume')}
            format={formatGain}
            onChange={(volume) =>
              patch({ volume }, tr(`Volumen de ${channel.name}`, `${channel.name} volume`), `chan:${channel.id}:vol`)
            }
            paramRef={{ kind: 'channelMix', channelId: channel.id, param: 'volume' }}
          />
          <Knob
            value={channel.pan}
            min={-1}
            max={1}
            defaultValue={0}
            size={44}
            label="Pan"
            format={formatPan}
            onChange={(pan) => patch({ pan }, tr(`Pan de ${channel.name}`, `${channel.name} pan`), `chan:${channel.id}:pan`)}
            paramRef={{ kind: 'channelMix', channelId: channel.id, param: 'pan' }}
          />
        </div>
        <div className="chan-toggles">
          <button
            className={`chan-toggle mute${channel.mute ? ' on' : ''}`}
            title={tr('Silenciar este canal', 'Mute this channel')}
            onClick={() =>
              patch(
                { mute: !channel.mute },
                channel.mute
                  ? tr(`Activar ${channel.name}`, `Unmute ${channel.name}`)
                  : tr(`Silenciar ${channel.name}`, `Mute ${channel.name}`),
              )
            }
          >
            Mute
          </button>
          <button
            className={`chan-toggle solo${channel.solo ? ' on' : ''}`}
            title={tr('Escuchar solo este canal', 'Solo this channel')}
            onClick={() =>
              patch(
                { solo: !channel.solo },
                channel.solo
                  ? tr(`Quitar solo de ${channel.name}`, `Unsolo ${channel.name}`)
                  : tr(`Solo de ${channel.name}`, `Solo ${channel.name}`),
              )
            }
          >
            Solo
          </button>
          <span className={`chan-audible${audible ? ' on' : ''}`}>
            {audible ? tr('Suena', 'Audible') : tr('Callado ahora mismo', 'Silent right now')}
          </span>
        </div>
      </section>

      <section className="chan-group">
        <h4 className="chan-group-title">
          Swing
          <span className="chan-group-sub">{formatMpc(own ?? project.swing)}</span>
        </h4>
        <Segmented
          label={tr('Swing de este canal', 'This channel’s swing')}
          value={own === null ? 'song' : own === 0 ? 'straight' : 'own'}
          options={[
            { value: 'song', label: tr('Seguir el tema', 'Follow the song'), title: formatMpc(project.swing) },
            { value: 'straight', label: tr('Recto', 'Straight'), title: tr('Sin swing, aunque el tema lo lleve', 'No swing, even if the song has it') },
            { value: 'own', label: tr('Propio', 'Its own') },
          ]}
          // El propio arranca donde ya sonaba; en recto, en el más usado.
          onChange={(mode) => setSwing(mode === 'song' ? null : mode === 'straight' ? 0 : own || project.swing || mpcToSwing(58))}
        />
        {own !== null && own > 0 && (
          <>
            <div className="chan-field chan-swing">
              <span>{formatPercent(own)}</span>
              <Slider label={tr('Swing de este canal', 'This channel’s swing')} value={own} min={0} max={1} factory={mpcToSwing(58)} format={formatMpc} onChange={setSwing} />
            </div>
            <MpcPoints value={own} onChange={setSwing} />
          </>
        )}
      </section>

      <section className="chan-group">
        <h4 className="chan-group-title">{tr('Ruteo', 'Routing')}</h4>
        <label className="chan-field">
          <span>{tr('Pista de mixer', 'Mixer track')}</span>
          <PopupButton
            label={tr('Pista de mixer', 'Mixer track')}
            search={tr('Buscar pista', 'Search tracks')}
            classic="chan-select wide"
            value={channel.mixerTrack}
            options={mixer.map((t, i) => ({ value: i, label: mixerTrackLabel(i, names) }))}
            onChange={(mixerTrack) => patch({ mixerTrack }, `${channel.name} → ${mixerTrackLabel(mixerTrack, names)}`)}
          />
        </label>
        <p className="chan-note">
          {tr('Sale por', 'Outputs to')} <b>{mixerTrackLabel(effectiveTrack, names)}</b>
          {slotCount > 0
            ? ` · ${slotCount} ${tr(slotCount === 1 ? 'efecto' : 'efectos', slotCount === 1 ? 'effect' : 'effects')} ${tr('en esa pista', 'on that track')}`
            : tr(' · esa pista está limpia', ' · that track is clean')}
          .
        </p>
        <Button
          classic="chan-btn"
          title={tr('Abrir el mixer para ver la pista entera', 'Open the Mixer to see the whole track')}
          onClick={() => {
            useUiStore.setState({ selectedMixerTrack: effectiveTrack });
            useUiStore.getState().openWindow('mixer');
          }}
        >
          {tr('Abrir en el Mixer', 'Open in Mixer')}
        </Button>
      </section>
    </div>
  );
}
