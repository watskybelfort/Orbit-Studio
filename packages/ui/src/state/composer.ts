/**
 * Estado del compositor de beats en el renderer.
 *
 * Aquí se junta lo que el paquete puro no puede hacer: leer audio (carpeta
 * elegida, archivo soltado, sample del proyecto o de la librería), medirlo en
 * un worker, guardar los perfiles en settings.json y despachar el beat por el
 * bus de comandos. La música la decide `@orbit/sound-library`; esto solo la
 * trae y la lleva.
 *
 * Lo usan el panel Compositor y el puente de Claude (`composerHost()`): las
 * dos puertas miden con el mismo código y guardan en el mismo sitio, así que
 * un perfil entrenado desde el panel lo ve Claude, y al revés.
 */

import { create } from 'zustand';
import {
  composeBeat,
  createProfile,
  describePlan,
  extendProfile,
  extractTrackFeatures,
  focusAfterCompose,
  focusOnPart,
  GENRE_PRESETS,
  loadManifest,
  parseProfile,
  recomposePart,
  rememberBeat,
  replacePartCommands,
  songContext,
  trackDisplayName,
  type AppliedBeat,
  type BeatPlan,
  type ComposeOptions,
  type ComposerRole,
  type PartFocus,
  type SoundEntry,
  type StyleProfile,
  type TrackFeatures,
} from '@orbit/sound-library';
import { projectKeyLabel, tr, type Command, type Id, type SampleRef } from '@orbit/core';
import type { ComposerHost } from '@orbit/claude-bridge';
import { engine, setActivePattern, setPlayMode, store } from './app';
import { decodeToMono } from './audio-analysis';
import { useLastBeat } from './last-beat';
import { useLiveInputStore } from './live-input';
import { soundingMode, type PlayModeName } from './play-mode';
import { useRecorderStore } from './recorder';
import { useUiStore } from './ui';
import { canSaveGenre, roomHasEffect } from '../collab/room-accepts';
import { beatIsHere, beatTouched, mountedBeat, remounted, withoutBeat, type MountedBeat } from '../composer/beat-swap';
import { askConfirm } from '../shell/confirm-dialog';
import { readSampleBytes } from '../browser/sample-io';
import { packEntries } from '../browser/pack-generator';
import { pathOf } from '../browser/sound-actions';
import {
  MAX_TRAIN_FILES,
  isAudioFileName,
  missingPartsNote,
  parseForm,
  partName,
  rollSeed,
  type ComposerForm,
  type NoticeChoice,
  type PlacementChoice,
} from '../composer/composer-form';
import { reactToBeat, type ComposeSituation } from '../composer/compose-focus';
import { newArrangementName, placePlan, projectChanges } from '../composer/compose-placement';
import type { ComposerWorkerRequest, ComposerWorkerResponse } from '../composer/composer-worker-protocol';

const PROFILES_KEY = 'composerProfiles';
const FORM_KEY = 'composerForm';

export interface TrainingProgress {
  done: number;
  total: number;
  current: string;
}

interface ComposerState {
  form: ComposerForm;
  profiles: StyleProfile[];
  loaded: boolean;
  /** Referencia soltada en el panel (perfil de una pista, no se guarda). */
  reference: StyleProfile | null;
  training: TrainingProgress | null;
  busy: boolean;
  /** Última línea que contar (qué se compuso, qué se aprendió, qué falló). */
  status: string | null;
  error: string | null;
}

export const useComposerStore = create<ComposerState>(() => ({
  form: parseForm(null, rollSeed()),
  profiles: [],
  loaded: false,
  reference: null,
  training: null,
  busy: false,
  status: null,
  error: null,
}));

// ── Persistencia ─────────────────────────────────────────────────────────────

let loading: Promise<void> | null = null;

export function loadComposer(): Promise<void> {
  if (loading) return loading;
  loading = (async () => {
    const settings = (await window.orbit?.settings.get().catch(() => null)) as Record<string, unknown> | null;
    const rawProfiles = settings?.[PROFILES_KEY];
    const profiles = Array.isArray(rawProfiles)
      ? rawProfiles.map(parseProfile).filter((p): p is StyleProfile => p !== null)
      : [];
    const form = parseForm(settings?.[FORM_KEY], rollSeed());
    if (form.profileId && !profiles.some((p) => p.id === form.profileId)) form.profileId = null;
    useComposerStore.setState({ profiles, form, loaded: true });
  })();
  return loading;
}

async function persistProfiles(profiles: StyleProfile[]): Promise<void> {
  await window.orbit?.settings.set({ [PROFILES_KEY]: profiles });
}

let formTimer: ReturnType<typeof setTimeout> | null = null;

export function updateForm(patch: Partial<ComposerForm>): void {
  const form = { ...useComposerStore.getState().form, ...patch };
  useComposerStore.setState({ form });
  if (formTimer) clearTimeout(formTimer);
  formTimer = setTimeout(() => {
    // La semilla no se guarda: abrir el panel otro día no debe repetir el beat.
    const rest: Partial<ComposerForm> = { ...form };
    delete rest.seed;
    void window.orbit?.settings.set({ [FORM_KEY]: rest });
  }, 400);
}

export async function saveProfile(profile: StyleProfile): Promise<void> {
  await loadComposer();
  const profiles = [...useComposerStore.getState().profiles];
  const i = profiles.findIndex((p) => p.id === profile.id);
  if (i >= 0) profiles[i] = profile;
  else profiles.push(profile);
  useComposerStore.setState({ profiles });
  await persistProfiles(profiles);
}

export async function deleteProfile(id: string): Promise<void> {
  const state = useComposerStore.getState();
  const profiles = state.profiles.filter((p) => p.id !== id);
  useComposerStore.setState({
    profiles,
    form: state.form.profileId === id ? { ...state.form, profileId: null } : state.form,
  });
  await persistProfiles(profiles);
}

// ── Medir audio ──────────────────────────────────────────────────────────────

function measureInWorker(request: ComposerWorkerRequest): Promise<TrackFeatures | null> {
  if (typeof Worker !== 'function') return Promise.resolve(extractTrackFeatures(request.mono, request.sampleRate, request.name));
  let worker: Worker;
  try {
    worker = new Worker(new URL('../composer/composer-worker.ts', import.meta.url), { type: 'module' });
  } catch {
    return Promise.resolve(extractTrackFeatures(request.mono, request.sampleRate, request.name));
  }
  return new Promise((resolve, reject) => {
    worker.onmessage = (event: MessageEvent<ComposerWorkerResponse>) => {
      worker.terminate();
      if (event.data.ok) resolve(event.data.features);
      else reject(new Error(event.data.error));
    };
    worker.onerror = (event) => {
      worker.terminate();
      reject(new Error(event.message || tr('El medidor se detuvo.', 'The meter stopped.')));
    };
    worker.postMessage(request, [request.mono.buffer]);
  });
}

/** Mide unos bytes de audio. `null` = no hay nada que aprender (corto, silencio). */
export async function measureBytes(bytes: ArrayBuffer, name: string): Promise<TrackFeatures | null> {
  const { mono, sampleRate } = await decodeToMono(bytes);
  // Si el canal es el del AudioBuffer (archivo mono), se copia antes de
  // transferirlo: transferir un buffer que el contexto aún posee falla.
  const own = mono.byteOffset === 0 && mono.byteLength === mono.buffer.byteLength ? mono : mono.slice();
  return measureInWorker({ mono: own, sampleRate, name: trackDisplayName(name) });
}

/** Lee un sample del proyecto (id o nombre) o un sonido de la librería (id). */
async function bytesOfRef(ref: string): Promise<{ name: string; bytes: ArrayBuffer | null }> {
  const project = store.project;
  const lower = ref.toLowerCase();
  const sample = Object.hasOwn(project.samples, ref)
    ? project.samples[ref]
    : Object.values(project.samples).find((s) => s.name.toLowerCase() === lower);
  if (sample) return { name: sample.name, bytes: await readSampleBytes(sample.path) };

  const api = window.orbit;
  const entries: SoundEntry[] = [];
  const factory = await api?.library.manifest().catch(() => null);
  if (factory) {
    try {
      entries.push(...loadManifest(factory).entries);
    } catch {
      // manifest a medias: se busca en lo demás
    }
  }
  for (const raw of (await api?.pack.list().catch(() => [])) ?? []) {
    try {
      entries.push(...packEntries(raw.slug, loadManifest(raw.manifest)));
    } catch {
      // ídem
    }
  }
  const entry = entries.find((e) => e.id === ref) ?? entries.find((e) => e.name.toLowerCase() === lower);
  if (!entry) return { name: ref, bytes: null };
  return { name: entry.name, bytes: await readSampleBytes(pathOf(entry, entry.file)) };
}

// ── Entrenar ─────────────────────────────────────────────────────────────────

/** Mide una lista de fuentes y crea (o amplía) un perfil. */
async function train(
  sources: { name: string; read: () => Promise<ArrayBuffer | null> }[],
  name: string,
  extendId: string | null,
): Promise<void> {
  await loadComposer();
  const list = sources.slice(0, MAX_TRAIN_FILES);
  if (list.length === 0) {
    useComposerStore.setState({ error: tr('No hay audios (.wav, .mp3, .ogg, .flac) para medir.', 'No audio files (.wav, .mp3, .ogg, .flac) to measure.') });
    return;
  }
  useComposerStore.setState({ training: { done: 0, total: list.length, current: list[0]!.name }, error: null, status: null });
  const measured: TrackFeatures[] = [];
  const failed: string[] = [];
  for (let i = 0; i < list.length; i++) {
    const src = list[i]!;
    useComposerStore.setState({ training: { done: i, total: list.length, current: src.name } });
    try {
      const bytes = await src.read();
      const features = bytes ? await measureBytes(bytes, src.name) : null;
      if (features) measured.push(features);
      else failed.push(src.name);
    } catch {
      failed.push(src.name);
    }
  }
  useComposerStore.setState({ training: null });
  if (measured.length === 0) {
    useComposerStore.setState({
      error: tr(
        `No se pudo aprender de ninguno (${failed.length} sin datos: ¿audios muy cortos o sin batería?).`,
        `Couldn’t learn from any of them (${failed.length} without data: audio too short or no drums?).`,
      ),
    });
    return;
  }
  const existing = extendId ? useComposerStore.getState().profiles.find((p) => p.id === extendId) : undefined;
  const profile = existing
    ? extendProfile(existing, measured)
    : createProfile(`perfil-${Date.now().toString(36)}`, name, measured, Date.now());
  await saveProfile(profile);
  updateForm({ profileId: profile.id });
  const skipped =
    sources.length > MAX_TRAIN_FILES ? tr(` (solo los primeros ${MAX_TRAIN_FILES})`, ` (only the first ${MAX_TRAIN_FILES})`) : '';
  useComposerStore.setState({
    status: tr(
      `Perfil «${profile.name}»: ${measured.length} pistas aprendidas${skipped}${failed.length ? `, ${failed.length} sin datos` : ''}.`,
      `Profile “${profile.name}”: learned from ${measured.length} tracks${skipped}${failed.length ? `, ${failed.length} without data` : ''}.`,
    ),
  });
}

/** Elige una carpeta y aprende de sus audios. */
export async function trainFromFolder(name: string, extendId: string | null = null): Promise<void> {
  const api = window.orbit;
  if (!api) return;
  const dir = await api.folder.pick();
  if (!dir) return;
  await api.folder.register(dir);
  const files = (await api.folder.scan(dir)).filter((f) => isAudioFileName(f.file));
  await train(
    files.map((f) => ({ name: f.name, read: () => api.folder.read(f.file) })),
    name,
    extendId,
  );
}

/** Aprende de archivos soltados en el panel. */
export async function trainFromFiles(files: readonly File[], name: string, extendId: string | null = null): Promise<void> {
  await train(
    files.filter((f) => isAudioFileName(f.name)).map((f) => ({ name: f.name, read: () => f.arrayBuffer() })),
    name,
    extendId,
  );
}

/** Mide un archivo soltado como referencia (no se guarda como perfil). */
export async function setReferenceFile(file: File): Promise<void> {
  if (!isAudioFileName(file.name)) {
    useComposerStore.setState({ error: tr('La referencia tiene que ser un audio (.wav, .mp3, .ogg o .flac).', 'The reference must be an audio file (.wav, .mp3, .ogg or .flac).') });
    return;
  }
  useComposerStore.setState({ busy: true, error: null, status: tr(`Midiendo «${file.name}»…`, `Measuring “${file.name}”…`) });
  try {
    const features = await measureBytes(await file.arrayBuffer(), file.name);
    if (!features) throw new Error(tr('No hay nada que medir: ¿audio muy corto o en silencio?', 'Nothing to measure: audio too short or silent?'));
    useComposerStore.setState({
      reference: createProfile(`ref-${Date.now().toString(36)}`, features.name, [features], Date.now()),
      status: tr(
        `Referencia «${features.name}» lista: el próximo beat saldrá con su temática.`,
        `Reference “${features.name}” ready: the next beat will follow its vibe.`,
      ),
    });
  } catch (error) {
    useComposerStore.setState({ error: error instanceof Error ? error.message : tr('No se pudo medir la referencia.', 'Couldn’t measure the reference.'), status: null });
  } finally {
    useComposerStore.setState({ busy: false });
  }
}

export function clearReference(): void {
  useComposerStore.setState({ reference: null, status: null });
}

// ── Samples de fábrica ───────────────────────────────────────────────────────

/**
 * Sube al motor los samples de fábrica que un beat acaba de registrar. Sin
 * esto, la batería sampleada quedaría muda hasta reabrir el proyecto (que es
 * cuando `rehydrateSamples` los sube). Mejor esfuerzo: uno que falle no
 * impide oír los demás.
 */
export async function loadSamplesIntoEngine(refs: readonly SampleRef[]): Promise<void> {
  for (const ref of refs) {
    try {
      const bytes = await readSampleBytes(ref.path);
      if (bytes) await engine.loadSample(ref.id, bytes);
    } catch {
      // el canal sigue ahí; el sample se reintentará al reabrir el proyecto
    }
  }
}

/** Los SampleRef que registra una lista de comandos (recomponer con sonido nuevo). */
function registeredIn(commands: readonly Command[]): SampleRef[] {
  return commands.flatMap((c) => (c.type === 'registerSample' ? [c.sample] : []));
}

// ── Enseñarlo ────────────────────────────────────────────────────────────────

function situation(): ComposeSituation {
  const { playing, playMode, loopRegion } = useUiStore.getState();
  const sounding = engine.playMode.mode === 'pattern' ? engine.playMode.patternId : null;
  return {
    playing,
    playMode,
    loopRegion,
    recording: useRecorderStore.getState().phase !== 'idle' || (playing && useLiveInputStore.getState().armed),
    soundingPatternAlive: sounding !== null && store.project.patterns[sounding] !== undefined,
  };
}

function openInEditors({ patternId, channelId }: PartFocus): void {
  setActivePattern(patternId);
  useUiStore.setState({ pianoRollChannelId: channelId });
}

/** Un beat recién montado: a la vista y listo para sonar (V24-01). */
function presentBeat(plan: BeatPlan, applied: AppliedBeat): void {
  const focus = focusAfterCompose(store.project, plan, applied);
  if (!focus) return;
  const { show, cue, dropLoop } = reactToBeat(situation(), focus.startBeat);
  if (show) openInEditors(focus);
  if (dropLoop) {
    useUiStore.setState({ loopRegion: null });
    engine.setLoop(0, 0, true);
  }
  if (cue) {
    if (useUiStore.getState().playMode === 'pattern') cued = { mode: 'song', channels: applied.parts.map((p) => p.channelId) };
    setPlayMode('song');
    engine.seek(focus.startBeat);
    useUiStore.setState({ positionBeats: focus.startBeat });
  }
}

/** El modo que el Compositor dejó puesto, y los canales del beat por el que lo hizo. */
let cued: { mode: PlayModeName; channels: Id[] } | null = null;
store.subscribeBeforeReplace(() => { cued = null; });

/**
 * El modo va con el beat que lo puso: deshacerlo y quedarse con la Playlist
 * vacía en modo Canción dejaba mudo lo siguiente que se escribiera en el rack.
 * En cuanto alguien elige otro modo, manda él.
 */
store.subscribe(() => {
  const { playing, playMode } = useUiStore.getState();
  if (!cued || playing || useRecorderStore.getState().phase !== 'idle') return;
  if (playMode !== cued.mode) {
    cued = null;
    return;
  }
  const alive = cued.channels.some((id) => Object.hasOwn(store.project.channels, id));
  const mode = alive ? 'song' : playMode === 'song' ? soundingMode(store.project) : playMode;
  if (mode === playMode) return;
  cued = { ...cued, mode };
  setPlayMode(mode);
});

/** Una parte rehecha: se abre la suya, sin mover el Play. */
function presentPart(plan: BeatPlan, applied: AppliedBeat, role: ComposerRole): void {
  const focus = focusOnPart(plan, applied, role);
  if (!focus || !reactToBeat(situation(), 0).show) return;
  // Si ya se mira un patrón de esa parte (el del verso), se queda el que está.
  const { activePatternId } = useUiStore.getState();
  const own = Object.values(applied.parts.find((p) => p.role === role)?.patterns ?? {});
  const patternId = own.find((id) => id === activePatternId) ?? focus.patternId;
  openInEditors({ ...focus, patternId });
}

// ── Componer ─────────────────────────────────────────────────────────────────

/** La salida que se eligió en un aviso del pie: ajusta el formulario o la tonalidad del tema. */
export function resolveNotice({ form, key }: NoticeChoice): void {
  if (form) updateForm(form);
  if (!key) return;
  const label = tr(`Tonalidad: ${projectKeyLabel(key)}`, `Key: ${projectKeyLabel(key)}`);
  store.dispatch({ type: 'setProjectKey', key }, { label });
}

/** Los beats de esta sesión, del más viejo al último: deshacer «Otro beat» vuelve al de antes, y el siguiente sustituye a ese. */
let mounted: MountedBeat[] = [];
const MAX_MOUNTED = 30;
/** El inverso del último comando: recién montado un beat, lo que lo quita. */
let lastInverse: Command | null = null;
store.subscribeCommands((_cmd, _origin, _label, _mergeKey, inverse) => { lastInverse = inverse; });
store.subscribeBeforeReplace(() => { mounted = []; });

function rememberMounted(applied: AppliedBeat): void {
  if (lastInverse) mounted = [...mounted, mountedBeat(store.project, applied, lastInverse)].slice(-MAX_MOUNTED);
}

/** El Compositor acaba de rehacerle una parte. */
function rememberPart(applied: AppliedBeat): void {
  const inverse = lastInverse;
  const channelId = applied.parts[0]?.channelId;
  if (inverse) mounted = mounted.map((b) => (b.applied.parts[0]?.channelId === channelId ? remounted(b, store.project, inverse) : b));
}

/**
 * «Otro beat»: en el sitio del último del Compositor que siga en el proyecto. Si
 * alguien lo ha tocado, pregunta antes. Un solo Deshacer trae el de antes.
 */
export async function composeAnother(options: ComposeOptions, placement: PlacementChoice = 'append'): Promise<BeatPlan | null> {
  const previous = mounted.filter((b) => beatIsHere(store.project, b)).at(-1);
  if (!previous || !beatTouched(store.project, previous)) return composeIntoProject(options, placement, previous);
  const answer = await askConfirm({
    title: tr('Has cambiado este beat', 'You have changed this beat'),
    body: tr(
      'Si lo sustituyes, se va con tus cambios y con lo que hayas puesto en sus pistas. Ctrl+Z lo trae de vuelta.',
      'If you replace it, it goes with your changes and anything you put on its tracks. Ctrl+Z brings it back.',
    ),
    actions: [
      { id: 'cancel', label: tr('Cancelar', 'Cancel') },
      { id: 'replace', label: tr('Sustituirlo', 'Replace it'), tone: 'danger' },
      { id: 'append', label: tr('Añadir el nuevo', 'Add the new one'), tone: 'primary' },
    ],
  });
  if (answer === 'cancel') return null;
  return composeIntoProject(options, placement, answer === 'replace' && beatIsHere(store.project, previous) ? previous : undefined);
}

/**
 * Compone y monta el beat en el proyecto (un paso de undo): detrás de lo que
 * hay, o en un arreglo nuevo si el proyecto ya tiene algo y se pidió así. La
 * línea de estado dice lo que cambió del proyecto (tempo, tonalidad) y qué
 * partes marcadas no trajo esta semilla (crítico externo C-08). Con `instead`, en el
 * sitio de ese beat y en el mismo paso.
 */
export function composeIntoProject(options: ComposeOptions, placement: PlacementChoice = 'append', instead?: MountedBeat): BeatPlan | null {
  try {
    const plan = composeBeat(options);
    const missing = missingPartsNote(options.roles ?? [], plan.parts.map((p) => p.role));
    if (plan.parts.length === 0) {
      useComposerStore.setState({ error: missing });
      return null;
    }
    const project = store.project;
    const song = songContext(project, useLastBeat.getState().beat?.composedTempo);
    const before = { tempo: project.tempo, key: project.key };
    const swap = instead ? withoutBeat(project, instead) : { commands: [], project };
    const { commands, applied, samples, arrangement } = placePlan(
      swap.project,
      plan,
      placement,
      instead ? songContext(swap.project).hasContent : song.hasContent,
      newArrangementName(swap.project, GENRE_PRESETS[plan.genre].name),
      canSaveGenre(),
      !roomHasEffect('pump'),
    );
    const label = tr(`Componer beat (${describePlan(plan).split(' · ')[0]})`, `Compose beat (${describePlan(plan).split(' · ')[0]})`);
    store.dispatch({ type: 'batch', label, commands: [...swap.commands, ...commands] }, { label });
    rememberMounted(applied);
    void loadSamplesIntoEngine(samples);
    presentBeat(plan, applied);
    const after = store.project;
    const extra = [
      ...(instead ? [tr('Sustituye al anterior.', 'It replaces the previous one.')] : []),
      ...(arrangement ? [tr(`En el arreglo nuevo «${arrangement.name}».`, `In the new arrangement “${arrangement.name}”.`)] : []),
      ...projectChanges(before, { tempo: after.tempo, key: after.key }, plan),
      missing,
    ].filter((x): x is string => x !== null);
    useLastBeat.setState({ beat: rememberBeat(song, after, { plan, applied, options }) });
    useComposerStore.setState({
      status:
        tr(
          `${describePlan(plan)} · semilla ${plan.seed}. Ctrl+Z lo deshace entero.`,
          `${describePlan(plan)} · seed ${plan.seed}. Ctrl+Z undoes all of it.`,
        ) + (extra.length > 0 ? ` ${extra.join(' ')}` : ''),
      error: null,
    });
    return plan;
  } catch (error) {
    useComposerStore.setState({ error: error instanceof Error ? error.message : tr('No se pudo componer.', 'Couldn’t compose.') });
    return null;
  }
}

/** Recompone una parte del último beat con otra semilla. */
export function recomposeLast(role: ComposerRole, newSound: boolean): void {
  const last = useLastBeat.getState().beat;
  if (!last) return;
  const target = last.applied.parts.find((p) => p.role === role);
  if (!target || !store.project.channels[target.channelId]) {
    useComposerStore.setState({ error: tr('Esa parte ya no está en el proyecto: compón otro beat.', 'That part is no longer in the project: compose another beat.') });
    return;
  }
  const seed = rollSeed();
  const part = recomposePart(last.plan, role, seed, {
    profile: last.options.profile ?? null,
    ...(last.options.influence !== undefined ? { influence: last.options.influence } : {}),
    ...(last.options.complexity !== undefined ? { complexity: last.options.complexity } : {}),
    ...(last.options.soundVariation !== undefined ? { soundVariation: last.options.soundVariation } : {}),
  });
  if (!part) {
    useComposerStore.setState({ error: tr('Con esa semilla la parte salió vacía; prueba otra vez.', 'That seed gave an empty part; try again.') });
    return;
  }
  const commands = replacePartCommands(store.project, target, part, { sound: newSound });
  if (commands.length === 0) return;
  const name = partName(role);
  const label = tr(`Recomponer ${name}`, `Recompose ${name}`);
  store.dispatch({ type: 'batch', label, commands }, { label });
  rememberPart(last.applied);
  void loadSamplesIntoEngine(registeredIn(commands));
  presentPart(last.plan, last.applied, role);
  const parts = last.plan.parts.map((p) => (p.role === role ? part : p));
  useLastBeat.setState({ beat: { ...last, plan: { ...last.plan, parts } } });
  useComposerStore.setState({
    status: tr(
      `${name}: parte nueva (semilla ${seed})${newSound ? ', con otro sonido' : ''}. Ctrl+Z trae la de antes.`,
      `New ${name} (seed ${seed})${newSound ? ' with a different sound' : ''}. Ctrl+Z brings it back.`,
    ),
    error: null,
  });
}

// ── Puente de Claude ─────────────────────────────────────────────────────────

/** Lo que el MCP necesita para medir audio y guardar perfiles. */
export function composerHost(): ComposerHost {
  return {
    async listProfiles() {
      await loadComposer();
      return useComposerStore.getState().profiles;
    },
    saveProfile,
    loadSamples: loadSamplesIntoEngine,
    onComposed(beat, role) {
      useLastBeat.setState({ beat });
      if (role) {
        rememberPart(beat.applied);
        presentPart(beat.plan, beat.applied, role);
      } else {
        rememberMounted(beat.applied);
        presentBeat(beat.plan, beat.applied);
      }
    },
    lastBeat: () => useLastBeat.getState().beat,
    canSaveGenre,
    async analyzeSample(ref) {
      const { name, bytes } = await bytesOfRef(ref);
      if (!bytes) return { name, features: null };
      try {
        return { name, features: await measureBytes(bytes, name) };
      } catch {
        return { name, features: null };
      }
    },
  };
}
