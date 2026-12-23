/**
 * Cuadrar y mezclar sin pensar: la tubería que une el análisis del audio, el
 * plan del cuadre (`auto-match.ts`, puro) y el proyecto.
 *
 * Lo pidió el usuario así: «si pongo una melodía y luego un set de drums de
 * otra canción, que sea más fácil de cuadrar todo, que haya una cosa
 * inteligente que lo haga». Aquí vive esa cosa, en UN sitio:
 *
 * - `handlePlacedAudio`: lo llama `addAudioClips` (soltar en la Playlist e
 *   «Importar audio» pasan los dos por ahí) con cada clip recién colocado.
 *   Analiza (relanzando el análisis si el guardado no tiene rejilla), y según
 *   la preferencia «Cuadrar siempre / Preguntar / Nunca» cuadra el loop —tempo
 *   con WSOLA, tono por el intervalo más corto salvo drums, el 1 en la barra y
 *   la ganancia— o, si el proyecto está vacío, ofrece adoptar su tempo y tono.
 * - `matchClipToProject` / `adoptTempoFromClip`: lo mismo a mano, desde el
 *   menú del clip, el menú Audio y la paleta.
 * - `applyVoiceOverBeat`: el beat se agacha con la voz (`planVoiceOverBeat`).
 * - `applyMasterLufs`: el master a -14 LUFS con la cadena del asistente.
 *
 * Toda mutación es UN `store.dispatch` (un paso de undo) y todo aviso pasa por
 * la cola de toasts con su «Deshacer».
 */

import { formatTimes, newId, tr, type Clip, type Project } from '@orbit/core';
import { analyzeMix, compileProject, renderProject, type PlayMode } from '@orbit/engine';
import {
  STREAMING_LUFS,
  adviceCommands,
  adviseMix,
  planVoiceOverBeat,
} from '@orbit/claude-bridge';
import { create } from 'zustand';
import { insertIdentity } from '../editors/mixer/insert-identity';
import { collectPluginSources, collectSamples } from '../export/render-inputs';
import { registerFlowAction } from '../shell/menu-model';
import { heardPlan, type HeardFit } from '../browser/preview-fit';
import { store } from './app';
import { nextPaint } from './next-paint';
import { analyzeSampleRef, useAudioAnalysis } from './audio-analysis';
import { summaryForSample, type AnalysisSummary } from './audio-analysis-summary';
import {
  DEFAULT_MATCH_ON_DROP,
  adoptCommand,
  adoptOfferText,
  autoDropPlan,
  autoMatchCommand,
  decideOnDrop,
  loopDescription,
  askMatchToast,
  matchIsNoop,
  matchToastText,
  semitonesText,
  tempoOnlyPlan,
  parseMatchOnDrop,
  planAdoptFromLoop,
  planAutoMatch,
  projectHasTempoMaterial,
  type AutoMatchPlan,
  type MatchOnDrop,
  type MatchScope,
} from './auto-match';
import { currentMixGenre } from './song-genre';
import { ACTION_TTL_MS, lastLocalUndo, toast, toastWithUndo, undoAction, type ToastAction } from './toasts';
import { useUiStore } from './ui';

// ── Preferencia «Cuadrar al soltar» ──────────────────────────────────────────

const SETTINGS_KEY = 'matchOnDrop';
const LS_KEY = 'orbit.match.onDrop';

export const useMatchPrefs = create<{ onDrop: MatchOnDrop; loaded: boolean }>(() => ({
  onDrop: DEFAULT_MATCH_ON_DROP,
  loaded: false,
}));

let prefsLoad: Promise<void> | null = null;

/** Lee una vez la preferencia (settings.json o localStorage), saneada. */
export function loadMatchPrefs(): Promise<void> {
  if (useMatchPrefs.getState().loaded) return Promise.resolve();
  prefsLoad ??= (async () => {
    let raw: unknown;
    try {
      const settings = await globalThis.window?.orbit?.settings.get();
      raw = settings?.[SETTINGS_KEY] ?? readLocal();
    } catch {
      raw = readLocal();
    }
    // Lo que el usuario eligió mientras se leía el disco no se pisa.
    if (!useMatchPrefs.getState().loaded) useMatchPrefs.setState({ onDrop: parseMatchOnDrop(raw), loaded: true });
  })();
  return prefsLoad;
}

function readLocal(): unknown {
  try {
    return globalThis.localStorage?.getItem(LS_KEY) ?? undefined;
  } catch {
    return undefined;
  }
}

export function setMatchOnDrop(mode: MatchOnDrop): void {
  const clean = parseMatchOnDrop(mode);
  useMatchPrefs.setState({ onDrop: clean, loaded: true });
  const api = globalThis.window?.orbit;
  const writeLocal = () => {
    try {
      globalThis.localStorage?.setItem(LS_KEY, clean);
    } catch {
      // storage bloqueado: la preferencia vive en memoria esta sesión
    }
  };
  if (api) void api.settings.set({ [SETTINGS_KEY]: clean }).catch(writeLocal);
  else writeLocal();
}

// ── Lo que hace falta saber de un clip ───────────────────────────────────────

interface ClipAudio {
  clip: Clip;
  name: string;
  summary: AnalysisSummary;
}

/** Último clip de audio que entró (para «Cuadrar al proyecto…» sin clip abierto). */
let lastPlacedClipId: string | null = null;

/** El clip al que apuntan las acciones del menú: el abierto en el editor o el último soltado. */
export function matchTargetClip(project: Project, openClipId: string | null): string | null {
  for (const id of [openClipId, lastPlacedClipId]) {
    if (!id) continue;
    const clip = project.clips[id];
    if (clip?.kind === 'audio' && clip.sampleId && project.samples[clip.sampleId]) return clip.id;
  }
  return null;
}

/** Analiza el sample del clip con rejilla (relanza si lo guardado es de antes). */
async function clipAudio(clipId: string): Promise<ClipAudio | string> {
  const clip = store.project.clips[clipId];
  if (!clip || clip.kind !== 'audio' || !clip.sampleId) return tr('Ese clip ya no existe o no es de audio.', 'That clip no longer exists or isn’t audio.');
  const sample = store.project.samples[clip.sampleId];
  if (!sample) return tr('El audio del clip no está cargado.', 'The clip’s audio isn’t loaded.');
  const summary = await analyzeSampleRef(sample, { requireGrid: true });
  if (!summary) {
    const key = sample.hash || sample.id;
    return useAudioAnalysis.getState().errors[key] ?? tr('No se pudo analizar el audio.', 'Couldn’t analyze the audio.');
  }
  return { clip, name: sample.name, summary };
}

/** Guarda de sesión: el proyecto no cambió de archivo mientras se medía. */
function sameSession(): () => boolean {
  const epoch = store.historyEpoch;
  const id = store.project.id;
  return () => store.historyEpoch === epoch && store.project.id === id;
}

// ── Cuadrar / adoptar ────────────────────────────────────────────────────────

/** Despacha el cuadre de un clip ya analizado y avisa con Deshacer. */
function dispatchMatch(
  target: ClipAudio,
  category: string | undefined,
  fromDrop: boolean,
  scope: MatchScope = 'all',
  heard?: HeardFit,
): boolean {
  const clip = store.project.clips[target.clip.id];
  if (!clip || clip.kind !== 'audio') return false;
  const full = planAutoMatch(store.project, target.summary, 'auto', { name: target.name, category });
  let plan: AutoMatchPlan = full;
  let heldSemitones = 0;
  if (scope === 'tempo') plan = tempoOnlyPlan(full);
  else if (scope === 'auto-drop') ({ apply: plan, heldSemitones } = autoDropPlan(full));
  if (heard) {
    // Cae como se oyó en el Navegador (PRO-06). Si ya era así, no hay nada que decir.
    plan = heardPlan(full, heard);
    if (!heard.key) heldSemitones = 0;
    if (matchIsNoop(plan) && heldSemitones === 0) return false;
  }
  if (matchIsNoop(plan) && heldSemitones === 0) {
    toast({ text: tr(`«${target.name}» ya cuadra con el proyecto.`, `“${target.name}” already matches the project.`), kind: 'info' });
    return false;
  }
  if (matchIsNoop(plan)) {
    // Ya va a tempo y a nivel; solo quedaría transponer, y eso se pregunta.
    toast({
      text: tr(
        `«${target.name}» ya va a tempo; para el tono del proyecto habría que transponerlo ${semitonesText(heldSemitones)}.`,
        `“${target.name}” is already in time; to fit the project key it would need ${semitonesText(heldSemitones)}.`,
      ),
      kind: 'info',
      ttlMs: ACTION_TTL_MS,
      dedupeKey: `match:${clip.id}`,
      action: {
        label: tr(`Transponer ${semitonesText(heldSemitones)}`, `Transpose ${semitonesText(heldSemitones)}`),
        run: () => void matchClipToProject(clip.id),
      },
    });
    return false;
  }
  store.dispatch(autoMatchCommand(plan, clip, store.project), {
    label: tr(`Cuadrar «${target.name}» al proyecto`, `Match “${target.name}” to project`),
  });
  const undo = lastLocalUndo(store);
  const text = `«${target.name}»: ${matchToastText(plan, store.project)}`;
  // UN aviso: «Cuadrado a 140 BPM y Re menor · Deshacer · No cuadrar más». El
  // que acaba de ver un cuadre automático quizá no lo quería: apagarlo está ahí
  // mismo, sin ir a buscar la preferencia ni deshacer antes.
  const actions: ToastAction[] = [];
  if (undo) actions.push(undoAction(undo));
  if (fromDrop) {
    actions.push({
      label: tr('No cuadrar más', 'Stop matching'),
      run: () => {
        setMatchOnDrop('nunca');
        toast({
          text: tr(
            'Al soltar audio ya no se cuadra solo. Lo cambias en el Navegador (Al soltar).',
            'Dropped audio no longer matches itself. Change it in the Browser (On drop).',
          ),
          kind: 'info',
        });
      },
    });
  }
  // Un beat entero no se transpone sin confirmación: el aviso lo ofrece.
  if (heldSemitones !== 0) {
    actions.push({
      label: tr(`Transponer ${semitonesText(heldSemitones)}`, `Transpose ${semitonesText(heldSemitones)}`),
      run: () => void matchClipToProject(clip.id),
    });
  }
  toast({ text, kind: 'success', dedupeKey: `match:${clip.id}`, ttlMs: ACTION_TTL_MS, actions });
  if (plan.suggestAdopt) {
    toast({
      text: tr(
        `«${target.name}» se estira mucho (${formatTimes(plan.stretchRatio)}): quizá te sirve más usar su tempo.`,
        `“${target.name}” stretches a lot (${formatTimes(plan.stretchRatio)}): using its tempo may work better.`,
      ),
      kind: 'info',
      ttlMs: ACTION_TTL_MS,
      action: { label: tr('Usar su tempo', 'Use its tempo'), run: () => void adoptTempoFromClip(clip.id) },
    });
  }
  return true;
}

/**
 * «Cuadrar al proyecto»: tempo, tono, el 1 en la barra y la ganancia (o, con
 * `scope: 'tempo'`, solo el tempo y el 1). Un undo.
 */
export async function matchClipToProject(clipId: string, scope: MatchScope = 'all'): Promise<void> {
  const current = sameSession();
  const target = await clipAudio(clipId);
  if (!current()) return;
  if (typeof target === 'string') {
    toast({ text: tr(`No se pudo cuadrar: ${target}`, `Couldn’t match: ${target}`), kind: 'error' });
    return;
  }
  dispatchMatch(target, undefined, false, scope);
}

/**
 * Modo inverso: el proyecto adopta el tempo y la tonalidad del loop
 * (`setProjectKey` dentro del mismo batch), y los clips de audio sin stretch
 * se retiman para conservar sus segundos. Un solo paso de undo.
 */
export async function adoptTempoFromClip(clipId: string): Promise<void> {
  const current = sameSession();
  const target = await clipAudio(clipId);
  if (!current()) return;
  if (typeof target === 'string') {
    toast({ text: tr(`No se pudo usar su tempo: ${target}`, `Couldn’t use its tempo: ${target}`), kind: 'error' });
    return;
  }
  const plan = planAdoptFromLoop(store.project, target.summary, { name: target.name, loopClipId: clipId });
  const command = adoptCommand(plan);
  if (!command) {
    toast({
      text: tr(
        `«${target.name}» no tiene tempo ni tonalidad claros que adoptar.`,
        `“${target.name}” has no clear tempo or key to adopt.`,
      ),
      kind: 'info',
    });
    return;
  }
  store.dispatch(command, { label: tr(`${plan.summary} (de «${target.name}»)`, `${plan.summary} (from “${target.name}”)`) });
  toastWithUndo(
    tr(`${plan.summary}, de «${target.name}».`, `${plan.summary}, from “${target.name}”.`),
    lastLocalUndo(store),
    `adopt:${clipId}`,
  );
}

// ── Al soltar o importar audio ───────────────────────────────────────────────

/** Un clip de audio recién colocado por `addAudioClips`. */
export interface PlacedAudioClip {
  entryName: string;
  clipId: string;
  category?: string;
  /** Con qué se escuchó en el Navegador, si se escuchó cuadrado. */
  heard?: HeardFit;
}

/**
 * Lo que pasa después de soltar (o importar) audio. Va sin `await` en quien
 * coloca: el clip aparece ya, y el cuadre llega cuando termina el análisis.
 *
 * `placedTogether` son los clips del mismo gesto: soltar cuatro trozos de una
 * voz no convierte al primero en «material del proyecto» para el segundo.
 */
export async function handlePlacedAudio(
  item: PlacedAudioClip,
  options: { placedTogether: readonly string[]; announce: boolean; isCurrent: () => boolean },
): Promise<void> {
  lastPlacedClipId = item.clipId;
  await loadMatchPrefs();
  const target = await clipAudio(item.clipId);
  if (!options.isCurrent() || typeof target === 'string') return;
  if (item.heard) {
    dispatchMatch({ ...target, name: item.entryName }, item.category, false, 'auto-drop', item.heard);
    return;
  }
  const project = store.project;
  const plan = planAutoMatch(project, target.summary, 'auto', { name: item.entryName, category: item.category });
  const adopt = planAdoptFromLoop(project, target.summary, {
    name: item.entryName,
    category: item.category,
    loopClipId: item.clipId,
  });
  const decision = decideOnDrop({
    hasMaterial: projectHasTempoMaterial(project, options.placedTogether),
    mode: useMatchPrefs.getState().onDrop,
    plan,
    adopt,
  });
  // El BPM del aviso es el MISMO que se ofrece o con el que se cuadra (ya
  // corregido de doble o medio tiempo), no el medido en crudo.
  const description = loopDescription(
    target.summary,
    decision === 'offer-adopt' ? adopt.tempo : plan.sourceBpm,
  );
  switch (decision) {
    case 'match':
      dispatchMatch({ ...target, name: item.entryName }, item.category, true, 'auto-drop');
      return;
    case 'ask': {
      // Pregunta diciendo QUÉ cambiaría (C-05): BPM, semitonos y dB.
      const ask = askMatchToast(item.entryName, description, plan, project);
      toast({
        text: ask.text,
        kind: 'info',
        ttlMs: ACTION_TTL_MS,
        dedupeKey: `match:${item.clipId}`,
        actions: ask.actions.map((a) => ({
          label: a.label,
          run: () => void matchClipToProject(item.clipId, a.scope),
        })),
      });
      return;
    }
    case 'offer-adopt':
      if (!options.announce) return;
      toast({
        text: `«${item.entryName}»: ${description}.`,
        kind: 'info',
        ttlMs: ACTION_TTL_MS,
        dedupeKey: `adopt:${item.clipId}`,
        action: { label: adoptOfferText(adopt), run: () => void adoptTempoFromClip(item.clipId) },
      });
      return;
    case 'none': {
      if (options.announce && description !== '') {
        toast({ text: `«${item.entryName}»: ${description}.`, kind: 'info', dedupeKey: `match:${item.clipId}` });
      }
      return;
    }
  }
}

// ── Voz por encima del beat ──────────────────────────────────────────────────

/** LUFS medidos de la voz: la media de lo ya analizado de sus clips. */
function voiceLufs(project: Project, voiceTrack: number): number | undefined {
  const entries = useAudioAnalysis.getState().entries;
  const values: number[] = [];
  for (const clip of Object.values(project.clips)) {
    if (clip.kind !== 'audio' || !clip.sampleId) continue;
    const lane = project.playlistTracks[clip.playlistTrackId];
    if ((lane?.mixerTrack ?? 0) !== voiceTrack) continue;
    const lufs = summaryForSample(project.samples[clip.sampleId], entries)?.lufs;
    if (lufs !== undefined && lufs > -60) values.push(lufs + 20 * Math.log10(Math.max(1e-6, clip.audioGain ?? 1)));
  }
  return values.length > 0 ? values.reduce((a, b) => a + b, 0) / values.length : undefined;
}

/** El beat se agacha con la voz (sidechain) y deja hueco en 2-4 kHz. Un undo. */
export function applyVoiceOverBeat(): void {
  const project = store.project;
  // El aviso nombra las pistas como las enseña el Mixer («Voz», no «Insert 1»).
  const nameOf = (index: number) => insertIdentity(project, index).name;
  const probe = planVoiceOverBeat(project, { nameOf });
  const lufs = probe.ok ? voiceLufs(project, probe.voice.index) : undefined;
  const plan =
    probe.ok && lufs !== undefined
      ? planVoiceOverBeat(project, { voiceTrack: probe.voice.index, voiceLufs: lufs, nameOf })
      : probe;
  if (!plan.ok) {
    toast({ text: plan.error, kind: 'warning' });
    return;
  }
  store.dispatch(plan.command, { label: tr('Voz por encima del beat', 'Vocal over the beat') });
  toastWithUndo(
    plan.skipped.length > 0 ? `${plan.summary}. ${plan.skipped.join(' ')}` : `${plan.summary}.`,
    lastLocalUndo(store),
    'voice-over-beat',
  );
}

// ── Master a -14 LUFS ────────────────────────────────────────────────────────

/**
 * Mide la mezcla (render offline, el mismo del export) y deja en el master la
 * cadena del asistente para -14 LUFS. Sin Claude: `adviseMix` es puro.
 */
export async function applyMasterLufs(): Promise<void> {
  const current = sameSession();
  const version = store.version;
  const project = structuredClone(store.project);
  let play: PlayMode = { mode: 'song' };
  let compiled = compileProject(project, play);
  if (compiled.events.length === 0 && compiled.audioClips.length === 0) {
    const withNotes = project.patternOrder
      .map((id) => project.patterns[id])
      .find((p) => p && Object.values(p.notes).some((n) => n.length > 0));
    if (!withNotes) {
      toast({ text: tr('No hay nada sonando que masterizar todavía.', 'Nothing is playing to master yet.'), kind: 'info' });
      return;
    }
    play = { mode: 'pattern', patternId: withNotes.id };
    compiled = compileProject(project, play);
  }
  toast({ text: tr('Midiendo la mezcla para el master…', 'Measuring the mix for the master…'), kind: 'info', sticky: true, dedupeKey: 'master-lufs' });
  try {
    // Que el aviso se pinte antes de que el render ocupe el hilo unos segundos.
    await nextPaint();
    const { samples, missing } = await collectSamples(project, compiled);
    const { plugins } = collectPluginSources(project);
    if (!current() || store.version !== version) {
      toast({
        text: tr('El proyecto cambió mientras se medía: vuelve a pedir el master.', 'The project changed while measuring: ask for the master again.'),
        kind: 'warning',
        dedupeKey: 'master-lufs',
      });
      return;
    }
    if (missing.length > 0) {
      toast({
        text: tr(`Faltan muestras (${missing.join(', ')}): el master no se toca.`, `Missing samples (${missing.join(', ')}): the master is left alone.`),
        kind: 'error',
        dedupeKey: 'master-lufs',
      });
      return;
    }
    const { left, right, sampleRate } = renderProject(compiled, { sampleRate: 44100, tailSeconds: 1, samples, plugins });
    const analysis = analyzeMix(left, right, sampleRate);
    if (analysis.peakDb < -60) {
      toast({ text: tr('La mezcla está en silencio: nada que masterizar.', 'The mix is silent: nothing to master.'), kind: 'info', dedupeKey: 'master-lufs' });
      return;
    }
    const master = store.project.mixer[0]!;
    const advice = adviseMix(analysis, {
      genre: currentMixGenre(),
      targetLufs: STREAMING_LUFS,
      master: { index: 0, name: master.name, slots: master.slots.map((s) => s?.kind ?? null) },
    });
    const { commands, done } = adviceCommands(advice, { newId, onlyTracks: [0] });
    if (commands.length === 0) {
      toast({
        text: tr(`El master ya está a ${STREAMING_LUFS} LUFS: ${advice.headline}`, `The master is already at ${STREAMING_LUFS} LUFS: ${advice.headline}`),
        kind: 'success',
        dedupeKey: 'master-lufs',
      });
      return;
    }
    const label = tr(`Master a ${STREAMING_LUFS} LUFS`, `Master to ${STREAMING_LUFS} LUFS`);
    store.dispatch({ type: 'batch', label, commands }, { label });
    toastWithUndo(`${label}: ${done.join(', ')}.`, lastLocalUndo(store), 'master-lufs');
  } catch (error) {
    toast({
      text: tr(
        `No se pudo medir el master: ${error instanceof Error ? error.message : String(error)}`,
        `Couldn’t measure the master: ${error instanceof Error ? error.message : String(error)}`,
      ),
      kind: 'error',
      dedupeKey: 'master-lufs',
    });
  }
}

// ── Menús y paleta ───────────────────────────────────────────────────────────

let unregister: (() => void)[] = [];

/** Registra «Cuadrar al proyecto…», «Voz por encima del beat…» y «Master a -14 LUFS…». Idempotente. */
export function registerMatchFlow(): void {
  for (const off of unregister) off();
  const target = () => matchTargetClip(store.project, useUiStore.getState().audioClipId);
  unregister = [
    registerFlowAction('audio.cuadrar-al-proyecto', {
      run() {
        const clipId = target();
        if (clipId) void matchClipToProject(clipId);
        else
          toast({
            text: tr('Abre un clip de audio en el editor (o suelta un loop) para cuadrarlo.', 'Open an audio clip in the editor (or drop a loop) to match it.'),
            kind: 'info',
          });
      },
      disabled: () => target() === null,
    }),
    registerFlowAction('mezcla.voz-encima', {
      run: applyVoiceOverBeat,
      disabled: () => !planVoiceOverBeat(store.project).ok,
    }),
    registerFlowAction('mezcla.master-lufs', {
      run: () => void applyMasterLufs(),
    }),
  ];
  void loadMatchPrefs();
}
