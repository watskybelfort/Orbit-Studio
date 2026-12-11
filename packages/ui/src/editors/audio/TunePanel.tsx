/**
 * Panel «Afinar al tema» del Editor de audio.
 *
 * Lo que pidió quien produce: «en base a las pistas y todo lo que hay, afina la
 * voz, que se sienta que es parte del tema». Así que el panel ARRANCA leyendo el
 * tema (tonalidad del proyecto; si no hay, la deduce del MIDI o del audio del
 * beat y la propone), lo dice en palabras —«Re menor · acordes Rem–Sib–Fa–Do por
 * compás»— y, si el tema no tenía tonalidad, la deja guardada como la del tema
 * (`adoptBeatKey`: el transporte, la Cadena vocal y el Autotune dicen lo mismo).
 * Antes de aplicar enseña QUÉ va a corregir (vista previa: la curva de la voz y
 * la nota a la que iría cada una, en `VocalNotesView`), y «Aplicar» afina
 * contra eso, en worker, con progreso y cancelación; «Deshacer» lo quita de un
 * golpe. Después enseña qué cambió (error medio por nota antes/después,
 * cuántas notas cambian), deja comparar original y afinado en el tema (A/B, sin
 * destruir nada) y abre la vista de notas para retocar destinos.
 *
 * Aquí solo hay dibujo y clics: las reglas están en `tune-panel-model.ts` y las
 * operaciones (todas por la transacción probada `editActions.run`) en
 * `tune-run.ts`.
 */

import { useEffect, useRef, useState } from 'react';
import {
  KEY_ROOT_NAMES,
  scaleLabel,
  SCALES,
  tr,
  vocalTuneOf,
  VOCAL_TUNE_STYLES,
  type Clip,
  type Project,
  type ProjectKey,
} from '@orbit/core';
import type { HarmonyAnalysis } from '@orbit/engine';
import { store } from '../../state/app';
import { adoptBeatKey } from '../../state/flow-tune';
import { lastLocalUndo, undoAction, type UndoTarget } from '../../state/toasts';
import { TuneCancelledError, tuneProgressFraction, tuneProgressLabel } from '../../state/tune-worker-protocol';
import { Knob } from '../../widgets/Knob';
import type { AudioChannels, AudioEditActions } from './audio-edit-actions';
import {
  abSide,
  abSwapPatch,
  canResynthesize,
  defaultTuneSettings,
  harmonySummary,
  KEY_ORIGIN_LABEL,
  manualKey,
  notesBreakdown,
  proposeKey,
  settingsFromTune,
  shortKeyLabel,
  TUNE_STYLE_INFO,
  tuneResultLine,
  withStyle,
  type KeyProposal,
  type TuneSettings,
} from './tune-panel-model';
import {
  analyzeSongHarmony,
  runResynthesize,
  runSimpleCorrection,
  runTuneToSong,
  type BeatAudio,
} from './tune-run';

interface Props {
  project: Project;
  clip: Clip;
  /** PCM del sample que suena ahora en el clip (`null` mientras carga). */
  channels: AudioChannels | null;
  /** El PCM cargado es el del sample actual (un render viejo no edita el nuevo). */
  ready: boolean;
  editActions: AudioEditActions;
  busy: boolean;
  /** ¿Se ve la vista de notas en lugar de la onda? */
  notesShown: boolean;
  onToggleNotes: () => void;
  /** Hay notas retocadas sin re-sintetizar (lo marca la vista de notas). */
  notesDirty: boolean;
  onNotesRendered: () => void;
  /** La tonalidad con la que se afinaría (para la vista previa de notas). */
  onKeyInUse?: (key: ProjectKey | null) => void;
}

interface SongReading {
  status: 'leyendo' | 'listo' | 'error';
  harmony: HarmonyAnalysis | null;
  beat: BeatAudio | null;
  error?: string;
}

const SCALE_NAMES = Object.keys(SCALES);

export function TunePanel({
  project,
  clip,
  channels,
  ready,
  editActions,
  busy,
  notesShown,
  onToggleNotes,
  notesDirty,
  onNotesRendered,
  onKeyInUse,
}: Props) {
  const tune = vocalTuneOf(project, clip.id);
  const [settings, setSettings] = useState<TuneSettings>(() => (tune ? settingsFromTune(tune) : defaultTuneSettings()));
  const [reading, setReading] = useState<SongReading>({ status: 'leyendo', harmony: null, beat: null });
  const [readNonce, setReadNonce] = useState(0);
  const [progress, setProgress] = useState<{ label: string; fraction: number } | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const [simpleOpen, setSimpleOpen] = useState(false);
  const [simple, setSimple] = useState({ strength: 1, transpose: 0, mode: 'tema' as 'tema' | 'cromatica' });
  /** El paso de undo de la última afinación aplicada aquí («Deshacer»). */
  const [lastApplied, setLastApplied] = useState<UndoTarget | null>(null);
  const clipIdRef = useRef(clip.id);

  // Otro clip: ajustes de SU afinación (o los de fábrica) y resultado limpio.
  useEffect(() => {
    if (clipIdRef.current === clip.id) return;
    clipIdRef.current = clip.id;
    const t = vocalTuneOf(store.project, clip.id);
    setSettings(t ? settingsFromTune(t) : defaultTuneSettings());
    setResult(null);
    setProgress(null);
    setLastApplied(null);
  }, [clip.id]);

  // Leer el tema al abrir el panel (y al pedirlo otra vez): armonía en worker.
  useEffect(() => {
    const abort = new AbortController();
    setReading({ status: 'leyendo', harmony: null, beat: null });
    analyzeSongHarmony(store.project, clip.id, abort.signal).then(
      ({ harmony, beat }) => {
        if (abort.signal.aborted) return;
        setReading({ status: 'listo', harmony, beat });
        // Una sola tonalidad: lo leído se queda como la del tema si no había
        // (un paso de undo con su aviso; nunca pisa una elegida a mano).
        adoptBeatKey(proposeKey(store.project, harmony).key);
      },
      (err: unknown) => {
        if (abort.signal.aborted || err instanceof TuneCancelledError) return;
        setReading({
          status: 'error',
          harmony: null,
          beat: null,
          error: err instanceof Error ? err.message : tr('No se pudo leer el tema.', 'Could not read the song.'),
        });
      },
    );
    return () => abort.abort();
  }, [clip.id, readNonce]);

  const proposal: KeyProposal = proposeKey(project, reading.harmony);
  const keyInUse = settings.forcedKey ?? proposal.key;
  const summary =
    reading.status === 'leyendo'
      ? tr('Leyendo el tema…', 'Reading the song…')
      : reading.status === 'error'
        ? reading.error ?? tr('No se pudo leer el tema.', 'Could not read the song.')
        : harmonySummary(keyInUse, reading.harmony, project.timeSig);
  const origin = settings.forcedKey
    ? tr('elegida a mano', 'chosen by hand')
    : proposal.origin
      ? KEY_ORIGIN_LABEL[proposal.origin]
      : tr('sin tonalidad: se deduce de la propia voz', 'no key: deduced from the vocal itself');

  // La vista previa de notas afina contra esta tonalidad. Una deducida es un
  // objeto nuevo en cada render: quien escucha compara por valor
  // (`sameKey`) y no re-renderiza si no cambió.
  useEffect(() => {
    onKeyInUse?.(keyInUse);
  }, [keyInUse, onKeyInUse]);

  const onProgress = (phase: Parameters<typeof tuneProgressLabel>[0], fraction: number) =>
    setProgress({ label: tuneProgressLabel(phase, fraction), fraction: tuneProgressFraction(phase, fraction) });

  const afinarAlTema = async () => {
    if (!ready || busy) return;
    setResult(null);
    setProgress({ label: tr('Preparando la voz…', 'Preparing the vocal…'), fraction: 0 });
    try {
      const outcome = await runTuneToSong({
        editActions,
        clipId: clip.id,
        settings,
        proposedKey: proposal.key,
        ...(reading.status === 'listo' ? { beat: reading.beat } : {}),
        onProgress,
        onResult: (r) =>
          setResult(tuneResultLine(r.tune.notes.length, r.stats.meanErrorBeforeCents, r.stats.meanErrorAfterCents)),
        onApplied: () => {
          setLastApplied(lastLocalUndo(store));
          onNotesRendered();
        },
      });
      if (!outcome.applied) setResult(outcome.reason ?? null);
    } finally {
      setProgress(null);
    }
  };

  const resynthesize = async () => {
    if (!ready || busy) return;
    setProgress({ label: tr('Preparando la voz…', 'Preparing the vocal…'), fraction: 0 });
    try {
      await runResynthesize({ editActions, clipId: clip.id, onProgress, onApplied: onNotesRendered });
    } finally {
      setProgress(null);
    }
  };

  const simpleCorrection = async () => {
    if (!ready || busy || !channels) return;
    const key = keyInUse;
    await runSimpleCorrection({
      editActions,
      clipId: clip.id,
      channels,
      strength: simple.strength,
      transpose: simple.transpose,
      scale: simple.mode === 'tema' && key ? { kind: 'clave', key } : { kind: 'cromatica' },
      onApplied: () => setSimpleOpen(false),
    });
  };

  const side = abSide(tune, clip);
  const toggleAb = () => {
    const patch = abSwapPatch(tune, clip);
    if (!patch) return;
    store.dispatch(
      { type: 'patchClips', patches: [patch] },
      { label: tr('Comparar original y afinado', 'Compare original and tuned'), mergeKey: `tune:ab:${clip.id}` },
    );
  };

  // Tras deshacer la tonalidad que se guardó al leer el tema, el botón la
  // vuelve a ofrecer: misma operación, mismo aviso.
  const adoptKey = () => {
    if (!proposal.key || !proposal.canAdopt) return;
    adoptBeatKey(proposal.key);
  };

  const forced = settings.forcedKey;
  const canUndoApplied = !!lastApplied && lastApplied.canUndo();
  const undoApplied = () => {
    if (!lastApplied) return;
    undoAction(lastApplied).run();
    setLastApplied(null);
    setResult(null);
  };

  return (
    <div className="ae-tune">
      <div className="ae-tune-row">
        <button
          className="tbtn ae-tune-main"
          disabled={busy || !ready}
          title={tr(
            'Afina al tema: lleva cada nota de la voz a la que encaja con la tonalidad y los acordes; crea un sample nuevo y el original se queda',
            'Tunes to the song: takes each vocal note to the one that fits the key and chords; creates a new sample and keeps the original',
          )}
          onClick={() => void afinarAlTema()}
        >
          {tune ? tr('Aplicar de nuevo', 'Apply again') : tr('Aplicar', 'Apply')}
        </button>
        {canUndoApplied && !progress && (
          <button
            className="tbtn"
            title={tr('Quita la afinación que acabas de aplicar (vuelve el original)', 'Removes the tuning you just applied (the original comes back)')}
            onClick={undoApplied}
          >
            {tr('Deshacer', 'Undo')}
          </button>
        )}
        {!progress && (
          <button
            className={`tbtn${notesShown ? ' active' : ''}`}
            title={
              tune
                ? tr('Alterna la onda y las notas de la voz (ahí se mueven los destinos)', 'Toggles the waveform and the vocal notes (that is where targets are moved)')
                : tr('La curva de la voz y la nota a la que se llevaría cada una, antes de aplicar', 'The vocal curve and the note each one would be taken to, before applying')
            }
            onClick={onToggleNotes}
          >
            {notesShown
              ? tr('Ver la onda', 'Show waveform')
              : tune
                ? tr('Ver las notas', 'Show notes')
                : tr('Ver qué va a corregir', 'Show what it will correct')}
          </button>
        )}
        {progress ? (
          <>
            <span className="ae-progress" role="progressbar" aria-valuenow={Math.round(progress.fraction * 100)}>
              <span className="ae-progress-fill" style={{ width: `${Math.round(progress.fraction * 100)}%` }} />
              <span className="ae-progress-text">{progress.label}</span>
            </span>
            <button className="tbtn" onClick={() => editActions.cancel()}>
              {tr('Cancelar', 'Cancel')}
            </button>
          </>
        ) : (
          <span className="ae-tune-summary" title={origin}>
            <b>{summary}</b>
            {reading.status === 'listo' && <span className="ae-dim"> ({origin})</span>}
          </span>
        )}
        {!progress && proposal.canAdopt && !forced && proposal.key && (
          <button
            className="tbtn"
            title={tr('Guarda esta tonalidad como la del tema: el Piano Roll y las demás herramientas la usan', 'Saves this key as the song key: the Piano Roll and the other tools use it')}
            onClick={adoptKey}
          >
            {tr('Usar como tonalidad del tema', 'Use as the song key')}
          </button>
        )}
        {!progress && reading.status !== 'leyendo' && (
          <button
            className="tbtn ae-alt"
            title={tr('Vuelve a leer la tonalidad y los acordes (si cambiaste el beat o las notas)', 'Reads the key and chords again (if you changed the beat or the notes)')}
            onClick={() => setReadNonce((n) => n + 1)}
          >
            {tr('Volver a leer el tema', 'Read the song again')}
          </button>
        )}
      </div>

      <div className="ae-tune-row">
        <div className="ae-seg" role="group" aria-label={tr('Estilo de afinación', 'Tuning style')}>
          {VOCAL_TUNE_STYLES.map((style) => (
            <button
              key={style}
              className={`tbtn${settings.style === style ? ' active' : ''}`}
              title={TUNE_STYLE_INFO[style].hint}
              onClick={() => setSettings((s) => withStyle(s, style))}
            >
              {TUNE_STYLE_INFO[style].label}
            </button>
          ))}
        </div>
        <Knob
          value={settings.retuneMs}
          min={0}
          max={200}
          defaultValue={defaultTuneSettings(settings.style).retuneMs}
          size={24}
          label={tr('Velocidad', 'Speed')}
          format={(v) => (Math.round(v) === 0 ? tr('Al instante', 'Instant') : `${Math.round(v)} ms`)}
          onChange={(v) => setSettings((s) => ({ ...s, retuneMs: Math.round(v) }))}
        />
        <Knob
          value={settings.humanize}
          min={0}
          max={1}
          defaultValue={defaultTuneSettings(settings.style).humanize}
          size={24}
          label={tr('Humanizar', 'Humanize')}
          format={(v) => `${Math.round(v * 100)}%`}
          onChange={(v) => setSettings((s) => ({ ...s, humanize: v }))}
        />
        <Knob
          value={settings.strength}
          min={0}
          max={1}
          defaultValue={1}
          size={24}
          label={tr('Fuerza', 'Strength')}
          format={(v) => `${Math.round(v * 100)}%`}
          onChange={(v) => setSettings((s) => ({ ...s, strength: v }))}
        />
        <label className="ae-field">
          {tr('Tonalidad', 'Key')}
          <select
            value={forced ? 'mano' : 'auto'}
            onChange={(e) =>
              setSettings((s) => ({
                ...s,
                forcedKey:
                  e.target.value === 'mano'
                    ? manualKey(keyInUse?.root ?? 0, keyInUse?.scale ?? 'Menor natural')
                    : null,
              }))
            }
          >
            <option value="auto">
              {proposal.key
                ? tr(`Del tema (${shortKeyLabel(proposal.key)})`, `From the song (${shortKeyLabel(proposal.key)})`)
                : tr('Automática', 'Automatic')}
            </option>
            <option value="mano">{tr('Elegir a mano', 'Choose by hand')}</option>
          </select>
        </label>
        {forced && (
          <>
            <label className="ae-field">
              {tr('Tónica', 'Root')}
              <select
                value={forced.root}
                onChange={(e) =>
                  setSettings((s) => ({ ...s, forcedKey: manualKey(Number(e.target.value), forced.scale) }))
                }
              >
                {KEY_ROOT_NAMES.map((name, i) => (
                  <option key={name} value={i}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            <label className="ae-field">
              {tr('Escala', 'Scale')}
              <select
                value={forced.scale}
                onChange={(e) => setSettings((s) => ({ ...s, forcedKey: manualKey(forced.root, e.target.value) }))}
              >
                {SCALE_NAMES.map((name) => (
                  <option key={name} value={name}>
                    {scaleLabel(name)}
                  </option>
                ))}
              </select>
            </label>
          </>
        )}
      </div>

      {(tune || result) && (
        <div className="ae-tune-row">
          {result && <span className="ae-tune-result">{result}</span>}
          {tune && <span className="ae-dim">{notesBreakdown(tune)}</span>}
          {side && (
            <button
              className={`tbtn${side === 'original' ? ' active' : ''}`}
              title={tr(
                'Alterna en el clip la toma original y la afinada para compararlas sonando con el tema; no borra ninguna',
                'Switches the clip between the original and the tuned take to compare them playing with the song; deletes neither',
              )}
              onClick={toggleAb}
            >
              {side === 'afinado' ? tr('Escuchar el original', 'Listen to the original') : tr('Volver al afinado', 'Back to the tuned take')}
            </button>
          )}
          {canResynthesize(tune, clip) && (
            <button
              className={`tbtn${notesDirty ? ' active' : ''}`}
              disabled={busy || !ready}
              title={tr('Vuelve a generar la voz afinada con las notas tal como están ahora', 'Regenerates the tuned vocal with the notes as they are now')}
              onClick={() => void resynthesize()}
            >
              {notesDirty ? tr('Aplicar los cambios de notas', 'Apply the note changes') : tr('Re-sintetizar', 'Resynthesize')}
            </button>
          )}
        </div>
      )}

      <div className="ae-tune-row">
        <button className={`tbtn ae-alt${simpleOpen ? ' active' : ''}`} onClick={() => setSimpleOpen((v) => !v)}>
          {tr('Corrección simple', 'Simple correction')}
        </button>
        {simpleOpen && (
          <>
            <Knob
              value={simple.strength}
              min={0}
              max={1}
              defaultValue={1}
              size={22}
              label={tr('Fuerza', 'Strength')}
              format={(v) => `${Math.round(v * 100)}%`}
              onChange={(v) => setSimple((s) => ({ ...s, strength: v }))}
            />
            <label className="ae-field">
              {tr('Escala', 'Scale')}
              <select
                value={simple.mode}
                onChange={(e) => setSimple((s) => ({ ...s, mode: e.target.value as 'tema' | 'cromatica' }))}
              >
                <option value="tema" disabled={!keyInUse}>
                  {keyInUse
                    ? tr(`La del tema (${shortKeyLabel(keyInUse)})`, `The song’s (${shortKeyLabel(keyInUse)})`)
                    : tr('La del tema (sin leer)', 'The song’s (not read)')}
                </option>
                <option value="cromatica">{tr('Cromática', 'Chromatic')}</option>
              </select>
            </label>
            <label className="ae-field">
              {tr('Transponer', 'Transpose')}
              <select
                value={simple.transpose}
                onChange={(e) => setSimple((s) => ({ ...s, transpose: Number(e.target.value) }))}
              >
                {[-12, -7, -5, -3, 0, 3, 5, 7, 12].map((st) => (
                  <option key={st} value={st}>
                    {st > 0 ? `+${st}` : st} st
                  </option>
                ))}
              </select>
            </label>
            <button className="tbtn" disabled={busy || !ready || !channels} onClick={() => void simpleCorrection()}>
              {tr('Aplicar', 'Apply')}
            </button>
            <span className="ae-tune-hint">{tr('Cada nota a la más cercana, sin mirar los acordes.', 'Each note to the nearest one, ignoring the chords.')}</span>
          </>
        )}
      </div>
    </div>
  );
}
