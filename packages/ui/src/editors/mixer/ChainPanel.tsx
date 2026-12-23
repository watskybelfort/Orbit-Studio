/**
 * El panel de la derecha del Mixer: la pista elegida con su espectro, su EQ
 * rápido, sus envíos y sus dos cadenas de efectos (entrada e inserts).
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  EQ_MAX,
  EQ_MIN,
  EFFECT_LABELS,
  SEND_PART_SHORT,
  describeSend,
  resolveSend,
  sendIsShaped,
  newId,
  tr,
  formatDb,
  formatPercent,
  formatUnit,
  type EffectKind,
  type EffectSlot,
  type MixerTrack,
  type Project,
} from '@orbit/core';
import { store } from '../../state/app';
import { defaultPluginParams } from '../../state/plugin-parse';
import { usePluginsStore, type PluginInfo } from '../../state/plugins';
import { toggleTrackCapture, useTrackCapture } from '../../state/track-capture';
import { applyVoiceOverBeat } from '../../state/flow-match';
import { readBeatKey } from '../../state/flow-tune';
import { lastLocalUndo, toast, toastWithUndo } from '../../state/toasts';
import { type InsertIdentity } from './insert-identity';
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
  chainSlots,
  moveSlotLabel,
  patchSlotCommand,
  setSlotCommand,
  slotMenuEntries,
  slotMergeKey,
  type MixerChain,
} from './input-chain';
import { EffectEditor } from './EffectEditor';
import { AutotunePanel } from '../autotune';
import { FloatingPanel } from '../../widgets/FloatingPanel';
import { EffectMenu } from './EffectMenu';
import { isVoiceName } from './effect-groups';
import { Knob } from '../../widgets/Knob';
import { TrackSpectrum } from './Analyzers';
import { FloatingMenu } from './FloatingMenu';
import { slotLabel, trackLabel } from './mixer-format';
import { SendMenu } from './SendMenu';

// Los efectos insertables, por familias y con buscador, los pinta `EffectMenu`
// (reglas en `effect-groups.ts`); los slots 'plugin' entran desde su sección
// «Mis plugins» con su pluginId (no como kind suelto).

export function ChainPanel({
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
            name={tr(`Mezcla de ${fxName}`, `${fxName} mix`)}
            format={formatPercent}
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
          {capturing ? formatUnit(captureSeconds, 's', 1) : tr('Grabar salida', 'Record output')}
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
          format={(v) => formatDb(v, { signed: true })}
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
          format={(v) => formatDb(v, { signed: true })}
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
          format={(v) => formatDb(v, { signed: true })}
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
          format={(v) => (v === 0 ? 'Mono' : formatPercent(v))}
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
                name={tr('Nivel del envío', 'Send level')}
                format={formatPercent}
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
