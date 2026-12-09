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
  SCALES,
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
          error: err instanceof Error ? err.message : 'No se pudo leer el tema.',
        });
      },
    );
    return () => abort.abort();
  }, [clip.id, readNonce]);

  const proposal: KeyProposal = proposeKey(project, reading.harmony);
  const keyInUse = settings.forcedKey ?? proposal.key;
  const summary =
    reading.status === 'leyendo'
      ? 'Leyendo el tema…'
      : reading.status === 'error'
        ? reading.error ?? 'No se pudo leer el tema.'
        : harmonySummary(keyInUse, reading.harmony, project.timeSig);
  const origin = settings.forcedKey
    ? 'elegida a mano'
    : proposal.origin
      ? KEY_ORIGIN_LABEL[proposal.origin]
      : 'sin tonalidad: se deduce de la propia voz';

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
    setProgress({ label: 'Preparando la voz…', fraction: 0 });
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
    setProgress({ label: 'Preparando la voz…', fraction: 0 });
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
      { label: 'Comparar original y afinado', mergeKey: `tune:ab:${clip.id}` },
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
          title="Afina al tema: lleva cada nota de la voz a la que encaja con la tonalidad y los acordes; crea un sample nuevo y el original se queda"
          onClick={() => void afinarAlTema()}
        >
          {tune ? 'Aplicar de nuevo' : 'Aplicar'}
        </button>
        {canUndoApplied && !progress && (
          <button className="tbtn" title="Quita la afinación que acabas de aplicar (vuelve el original)" onClick={undoApplied}>
            Deshacer
          </button>
        )}
        {!progress && (
          <button
            className={`tbtn${notesShown ? ' active' : ''}`}
            title={
              tune
                ? 'Alterna la onda y las notas de la voz (ahí se mueven los destinos)'
                : 'La curva de la voz y la nota a la que se llevaría cada una, antes de aplicar'
            }
            onClick={onToggleNotes}
          >
            {notesShown ? 'Ver la onda' : tune ? 'Ver las notas' : 'Ver qué va a corregir'}
          </button>
        )}
        {progress ? (
          <>
            <span className="ae-progress" role="progressbar" aria-valuenow={Math.round(progress.fraction * 100)}>
              <span className="ae-progress-fill" style={{ width: `${Math.round(progress.fraction * 100)}%` }} />
              <span className="ae-progress-text">{progress.label}</span>
            </span>
            <button className="tbtn" onClick={() => editActions.cancel()}>
              Cancelar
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
            title="Guarda esta tonalidad como la del tema: el Piano Roll y las demás herramientas la usan"
            onClick={adoptKey}
          >
            Usar como tonalidad del tema
          </button>
        )}
        {!progress && reading.status !== 'leyendo' && (
          <button
            className="tbtn ae-alt"
            title="Vuelve a leer la tonalidad y los acordes (si cambiaste el beat o las notas)"
            onClick={() => setReadNonce((n) => n + 1)}
          >
            Volver a leer el tema
          </button>
        )}
      </div>

      <div className="ae-tune-row">
        <div className="ae-seg" role="group" aria-label="Estilo de afinación">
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
          label="Velocidad"
          format={(v) => (Math.round(v) === 0 ? 'Al instante' : `${Math.round(v)} ms`)}
          onChange={(v) => setSettings((s) => ({ ...s, retuneMs: Math.round(v) }))}
        />
        <Knob
          value={settings.humanize}
          min={0}
          max={1}
          defaultValue={defaultTuneSettings(settings.style).humanize}
          size={24}
          label="Humanizar"
          format={(v) => `${Math.round(v * 100)}%`}
          onChange={(v) => setSettings((s) => ({ ...s, humanize: v }))}
        />
        <Knob
          value={settings.strength}
          min={0}
          max={1}
          defaultValue={1}
          size={24}
          label="Fuerza"
          format={(v) => `${Math.round(v * 100)}%`}
          onChange={(v) => setSettings((s) => ({ ...s, strength: v }))}
        />
        <label className="ae-field">
          Tonalidad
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
            <option value="auto">{proposal.key ? `Del tema (${shortKeyLabel(proposal.key)})` : 'Automática'}</option>
            <option value="mano">Elegir a mano</option>
          </select>
        </label>
        {forced && (
          <>
            <label className="ae-field">
              Tónica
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
              Escala
              <select
                value={forced.scale}
                onChange={(e) => setSettings((s) => ({ ...s, forcedKey: manualKey(forced.root, e.target.value) }))}
              >
                {SCALE_NAMES.map((name) => (
                  <option key={name} value={name}>
                    {name}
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
              title="Alterna en el clip la toma original y la afinada para compararlas sonando con el tema; no borra ninguna"
              onClick={toggleAb}
            >
              {side === 'afinado' ? 'Escuchar el original' : 'Volver al afinado'}
            </button>
          )}
          {canResynthesize(tune, clip) && (
            <button
              className={`tbtn${notesDirty ? ' active' : ''}`}
              disabled={busy || !ready}
              title="Vuelve a generar la voz afinada con las notas tal como están ahora"
              onClick={() => void resynthesize()}
            >
              {notesDirty ? 'Aplicar los cambios de notas' : 'Re-sintetizar'}
            </button>
          )}
        </div>
      )}

      <div className="ae-tune-row">
        <button className={`tbtn ae-alt${simpleOpen ? ' active' : ''}`} onClick={() => setSimpleOpen((v) => !v)}>
          Corrección simple
        </button>
        {simpleOpen && (
          <>
            <Knob
              value={simple.strength}
              min={0}
              max={1}
              defaultValue={1}
              size={22}
              label="Fuerza"
              format={(v) => `${Math.round(v * 100)}%`}
              onChange={(v) => setSimple((s) => ({ ...s, strength: v }))}
            />
            <label className="ae-field">
              Escala
              <select
                value={simple.mode}
                onChange={(e) => setSimple((s) => ({ ...s, mode: e.target.value as 'tema' | 'cromatica' }))}
              >
                <option value="tema" disabled={!keyInUse}>
                  {keyInUse ? `La del tema (${shortKeyLabel(keyInUse)})` : 'La del tema (sin leer)'}
                </option>
                <option value="cromatica">Cromática</option>
              </select>
            </label>
            <label className="ae-field">
              Transponer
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
              Aplicar
            </button>
            <span className="ae-tune-hint">Cada nota a la más cercana, sin mirar los acordes.</span>
          </>
        )}
      </div>
    </div>
  );
}
