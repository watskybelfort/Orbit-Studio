/**
 * El panel de la derecha del Mixer: la pista elegida con su espectro, su EQ
 * rápido, sus envíos y sus dos cadenas de efectos (entrada e inserts).
 */

import { useCallback, useMemo, useState } from 'react';
import {
  DEFAULT_SEND_LEVEL,
  EQ_MAX,
  EQ_MIN,
  SEND_PART_SHORT,
  describeSend,
  resolveSend,
  sendIsShaped,
  newId,
  tr,
  formatDb,
  formatPercent,
  formatUnit,
  type MixerTrack,
  type Project,
} from '@orbit/core';
import { IconChevron, IconClose } from '../../icons';
import { store } from '../../state/app';
import { toggleTrackCapture, useTrackCapture } from '../../state/track-capture';
import { applyVoiceOverBeat } from '../../state/flow-match';
import { readBeatKey } from '../../state/flow-tune';
import { currentMixGenre } from '../../state/song-genre';
import { lastLocalUndo, toast, toastWithUndo } from '../../state/toasts';
import { type InsertIdentity } from './insert-identity';
import {
  VOCAL_STYLES,
  existingTune,
  previousChain,
  vocalChainCommand,
  vocalChainInsertsNeeded,
  vocalChainPlan,
  vocalChainPrints,
  vocalChainRoom,
  type VocalStyle,
} from './vocal-chain';
import { FxChain } from '../fx-chain/FxChain';
import { useUiStyle } from '../../kit/use-ui-style';
import { Knob } from '../../widgets/Knob';
import { TrackSpectrum } from './Analyzers';
import { FloatingMenu } from './FloatingMenu';
import { trackLabel } from './mixer-format';
import { SendMenu } from './SendMenu';
import { type NamedSource } from './strip-tags';

export function ChainPanel({
  trackIndex,
  track,
  mixer,
  identity,
  sources,
  projectKey,
  onFold,
}: {
  trackIndex: number;
  track: MixerTrack;
  mixer: MixerTrack[];
  identity: InsertIdentity;
  /** Pistas de la Playlist que suenan por aquí. */
  sources: readonly NamedSource[] | undefined;
  projectKey: Project['key'];
  /** Pliega el panel para dejar sitio a los canales (ventana estrecha). */
  onFold: () => void;
}) {
  /** Vista previa de la cadena vocal: el estilo elegido y dónde anclar el panel. */
  const [vocalMenu, setVocalMenu] = useState<{ x: number; y: number; anchor: Element } | null>(null);
  const [vocalStyle, setVocalStyle] = useState<VocalStyle>('trap');
  /** «Imprimir el autotune al grabar»: puesto de fábrica (docs/AUTOTUNE.md §3.4). */
  const [vocalPrint, setVocalPrint] = useState(true);
  /** Qué envío tiene abierto su panel de "qué lleva". */
  const [sendMenu, setSendMenu] = useState<{
    x: number;
    y: number;
    anchor: Element;
    trackIndex: number;
    target: number;
  } | null>(null);
  const soft = useUiStyle() === 'soft';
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

  // La cadena vocal, por estilo y con vista previa (`vocal-chain.ts`): primero
  // se enseña qué va a entrar y por qué; insertar es UN paso de undo.
  const vocalPlan = useMemo(() => vocalChainPlan(vocalStyle, { key: projectKey }), [vocalStyle, projectKey]);
  const vocalRoom = vocalChainRoom(track);
  const vocalReplaces = previousChain(track).length > 0;
  const vocalTune = existingTune(track);
  /** Inserts que pide la cadena: uno menos si el Autotune ya está o va a la entrada. */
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
            <IconChevron size={12} />
          </button>
        </div>
        <div className="mixer-chain-route">
          {sources && `← ${sources.map((s) => s.name).join(', ')} · `}
          {track.routeTo === null ? tr('Salida final', 'Final output') : `→ ${trackLabel(track.routeTo, mixer)}`}
          {track.sends.length > 0 &&
            ` · ${track.sends.length} send${track.sends.length > 1 ? 's' : ''}`}
        </div>
        <button
          className="vocal-chain-btn"
          title={
            vocalRoom < vocalNeeds
              ? tr(`La cadena vocal necesita ${vocalNeeds} inserts libres`, `The vocal chain needs ${vocalNeeds} free inserts`)
              : tr(
                  'Cadena vocal por estilo (Trap, Reggaetón, Boom bap) con afinación: ves qué entra antes de insertarla',
                  'Vocal chain by style (Trap, Reggaeton, Boom bap) with tuning: see what goes in before inserting it',
                )
          }
          disabled={vocalRoom < vocalNeeds || trackIndex === 0}
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            const genre = currentMixGenre();
            if (genre !== 'generico') setVocalStyle(genre);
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
          neutral={1}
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
                // Debajo del botón, no en el puntero: con Intro no hay puntero.
                onClick={(e) => {
                  const r = e.currentTarget.getBoundingClientRect();
                  setSendMenu({ x: r.left, y: r.bottom + 2, anchor: e.currentTarget, trackIndex, target: s.target });
                }}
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
                defaultValue={DEFAULT_SEND_LEVEL}
                magnet={1}
                size={soft ? 28 : 18}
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
                aria-label={tr('Quitar send', 'Remove send')}
                onClick={() =>
                  store.dispatch(
                    { type: 'setSend', trackIndex, target: s.target, level: null },
                    { label: tr('Quitar send', 'Remove send') },
                  )
                }
              >
                <IconClose size={12} />
              </button>
            </div>
          ))}
        </div>
      )}
      <div className="mixer-chain-fx">
        {/* La entrada (v3.20) es lo que se graba. El master no tiene: no se
            graba voz en el master. */}
        {trackIndex > 0 && <FxChain at={{ chain: 'input', trackIndex }} />}
        <FxChain at={{ chain: 'insert', trackIndex }} />
      </div>
      {sendMenu && (
        <SendMenu
          x={sendMenu.x}
          y={sendMenu.y}
          anchor={sendMenu.anchor}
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
                          'El beat no dejó clara la tonalidad: elígela en el transporte y el Orbit Tune la seguirá.',
                          'The beat did not make the key clear: pick it in the transport and Orbit Tune will follow it.',
                        )
                      : beatRead?.status === 'error'
                        ? beatRead.text
                        : tr(
                            'El tema aún no tiene tonalidad: léela del beat para que el Orbit Tune afine a la buena.',
                            'The song has no key yet: read it from the beat so Orbit Tune tunes to the right one.',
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
              title={vocalTune ? tr('Esta pista ya tiene un Orbit Tune: coge el ajuste del estilo y se queda donde está.', 'This track already has an Orbit Tune: it takes the style setting and stays where it is.') : tr(
                'El Orbit Tune va a la entrada de la pista (modo Directo): te oyes afinado al cantar y la toma se graba afinada, con la voz cruda guardada aparte. Sin marcar, va al primer efecto y solo se aplica al reproducir.',
                'Orbit Tune goes on the track input (Direct mode): you hear yourself tuned while singing and the take is recorded tuned, with the raw vocal kept separately. Unchecked, it goes in the first effect slot and only applies on playback.',
              )}
            >
              <input type="checkbox" checked={vocalTune ? vocalPrints : vocalPrint} disabled={!!vocalTune} onChange={(e) => setVocalPrint(e.target.checked)} />
              <span>{tr('Imprimir Orbit Tune al grabar', 'Print Orbit Tune when recording')}</span>
            </label>
            <div className="vocal-preview-actions">
              <button type="button" className="menu-item" onClick={() => setVocalMenu(null)}>
                {tr('Cancelar', 'Cancel')}
              </button>
              <button type="button" className="vocal-chain-btn" onClick={applyVocalChain}>
                {vocalReplaces
                  ? tr(`Sustituir en «${identity.name}»`, `Replace on “${identity.name}”`)
                  : tr(`Insertar en «${identity.name}»`, `Insert on “${identity.name}”`)}
              </button>
            </div>
          </div>
        </FloatingMenu>
      )}
    </div>
  );
}
