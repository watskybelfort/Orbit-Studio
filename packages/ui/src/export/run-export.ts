/**
 * El export, sin panel: render offline + escritura de archivos.
 *
 * El panel (ExportPanel) es solo la cara; toda la maquinaria vive aquí para
 * que el mismo export se pueda disparar **sin diálogo** desde un atajo. De ahí
 * salen las dos piezas de este archivo:
 *
 *   · `runExport(path, opts)` — renderiza y escribe (WAV + stems + .mid + mp3
 *     + flac) y devuelve el resumen. No abre ningún diálogo salvo que la ruta
 *     no esté autorizada y se le pida el respaldo.
 *   · `repeatLastExport()` — repite el último export tal cual: misma fuente,
 *     mismas opciones, misma ruta con sufijo incremental (`beat.wav` →
 *     `beat-2.wav` → `beat-3.wav`). Es la función para colgar de Ctrl+E.
 *
 * ## Por qué el sufijo va por contador y no por "¿existe el archivo?"
 * El puente (`window.orbit.file`) sabe escribir, pero no sabe decir si una
 * ruta ya existe. Como el contador se persiste junto al último export, la
 * cuenta sobrevive a reinicios y ningún export pisa al anterior. Si algún día
 * el puente expone `file.exists(path)`, aquí solo hay que cambiar `nextPath`.
 *
 * ## Avisos al usuario
 * Cuando el export no lo lanza el panel (Ctrl+E con la ventana cerrada) hace
 * falta un sitio donde avisar: la cola de avisos de la app
 * (`state/toasts.ts`). El «ocupado» sigue en `useBounceStore.busy`, que da
 * exclusión mutua gratis con "consolidar a audio": los dos bloquean el hilo
 * del renderer mientras renderizan y no deben solaparse.
 */

import { create } from 'zustand';
import {
  encodeMidi,
  parseProject,
  serializeProject,
  trackOfChannel,
  tr,
  trCount,
  formatUnit,
  type Project,
} from '@orbit/core';
import {
  analyzeMix,
  compileProject,
  encodeWav,
  gainToTarget,
  renderChannelStems,
  renderProject,
  renderStems,
  secondsAtBeat,
  type CompiledProject,
  type FlacDepth,
  type RenderResult,
  type WavDepth,
} from '@orbit/engine';
import { deliveryQuantize, encodeFormat, type EncodeRequest, type Mp3Encoder } from './encode-formats';
import { clipWarning, countClipped, resolveExportGain } from './headroom';
import { planStemTargets, type StemPlan, type StemTarget } from './stem-targets';
import { stemFileSuffixes } from './stem-names';
import { insertIdentity } from '../editors/mixer/insert-identity';
import { collectPluginSources, collectSamples } from './render-inputs';
import {
  canUseRenderWorker,
  cancelActiveRenderWorker,
  encodeInWorker,
  renderProjectInWorker,
  renderStemsInWorker,
} from './render-in-worker';
import { store } from '../state/app';
import { useBounceStore } from '../state/bounce';
import { toast, type ToastKind } from '../state/toasts';
import { nextPaint } from '../state/next-paint';
import { useUiStore } from '../state/ui';

/** Objetivo de loudness para la normalización de streaming. */
export const TARGET_LUFS = -14;
/** Sample rates de export (el kernel renderiza a la que se pida). */
export const SAMPLE_RATES = [44100, 48000, 88200, 96000] as const;
/** MPEG no admite más de 48 kHz: por encima, el MP3 se salta con aviso. */
export const MP3_MAX_RATE = 48000;
/** Opus trabaja a 48 kHz y sólo a 48 kHz: es la frecuencia del modo de CELT. */
export const OPUS_RATE = 48000;

/**
 * Qué se exporta. `selection` es la región marcada en la regla de la playlist
 * (la misma que el loop del transporte): se renderiza la canción entera y se
 * recorta, así que lo que suena antes de la región deja su cola dentro.
 */
export type ExportSource = 'song' | 'pattern' | 'selection';

export interface Region {
  start: number;
  end: number;
}

export interface ExportOptions {
  source: ExportSource;
  /** Patrón a renderizar cuando `source` es 'pattern'. */
  patternId: string | null;
  /** Región en beats cuando `source` es 'selection'. */
  region: Region | null;
  normalize: boolean;
  /**
   * Margen para seguir mezclando: si el pico pasa de −6 dBFS, se baja la mezcla
   * (y los stems, con la misma ganancia) hasta ahí. Nunca sube. Con
   * `normalize` puesto no se aplica: la normalización ya fija el nivel.
   */
  headroom: boolean;
  stems: boolean;
  midi: boolean;
  mp3: boolean;
  flac: boolean;
  /** También un .ogg (Ogg FLAC: sin pérdida, contenedor propio). */
  ogg: boolean;
  /** También un .opus (CELT propio, con pérdida). Sólo a 48 kHz. */
  opus: boolean;
  /** Bitrate del .opus, en bits por segundo. */
  opusBitrate: number;
  depth: WavDepth;
  sampleRate: number;
  tailSeconds: number;
}

export const DEFAULT_EXPORT_OPTIONS: ExportOptions = {
  source: 'song',
  patternId: null,
  region: null,
  normalize: false,
  headroom: false,
  stems: false,
  midi: true,
  mp3: false,
  flac: false,
  ogg: false,
  opus: false,
  opusBitrate: 128000,
  depth: 16,
  sampleRate: 44100,
  tailSeconds: 2,
};

export interface ExportSummary {
  /** Ruta realmente escrita (puede no ser la pedida si hubo que preguntar). */
  path: string;
  durationSeconds: number;
  peakDb: number;
  lufs: number;
  /** Ganancia de normalización aplicada, o null si no se normalizó. */
  gainDb: number | null;
  /** Ganancia del margen para mezclar (negativa), o null si no hizo falta. */
  headroomDb: number | null;
  /** Muestras por encima de 0 dBFS que el archivo recortó (0 = limpio). */
  clippedSamples: number;
  stemsWritten: number;
  /** Ruta del .mid exportado junto al WAV, o null si no se pidió/falló. */
  midiPath: string | null;
  /** Ruta del .mp3 exportado junto al WAV, o null si no se pidió/falló. */
  mp3Path: string | null;
  /** Ruta del .flac exportado junto al WAV, o null si no se pidió/falló. */
  flacPath: string | null;
  /** Ruta del .ogg (Ogg FLAC), o null. */
  oggPath: string | null;
  /** Ruta del .opus, o null si no se pidió/falló. */
  opusPath: string | null;
  warnings: string[];
}

/** Aviso de progreso para la UI (el panel pinta "Renderizando…"). */
export type ExportProgress = (label: string) => void;

// ── Utilidades de nombre y ruta ──────────────────────────────────────────────

/** Nombre de archivo seguro en Windows/mac/linux. */
export function sanitizeFileName(name: string): string {
  const clean = name.replace(/[\\/:*?"<>|]/g, '-').trim();
  return clean || 'export';
}

/** Parte una ruta en base + extensión (la extensión, con el punto). */
function splitExtension(path: string): { base: string; ext: string } {
  const sep = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  const dot = path.lastIndexOf('.');
  if (dot > sep + 1) return { base: path.slice(0, dot), ext: path.slice(dot) };
  return { base: path, ext: '' };
}

/** Solo el nombre del archivo de una ruta (para los avisos). */
export function fileNameOf(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

/**
 * Ruta de la copia número `n` (1 = la original, 2 = `-2`, 3 = `-3`…).
 * Con esto Ctrl+E nunca pisa lo ya exportado.
 */
export function nextExportPath(path: string, n: number): string {
  if (n <= 1) return path;
  const { base, ext } = splitExtension(path);
  return `${base}-${n}${ext}`;
}

/** Ruta hermana `<base>-<sufijo>.wav` a partir de la elegida en el diálogo. */
function siblingPath(mainPath: string, suffix: string): string {
  const { base } = splitExtension(mainPath);
  return `${base}-${suffix}.wav`;
}

/**
 * Nombre propuesto en el diálogo según lo que se vaya a exportar. El tema se llama como
 * su archivo (`savedAs`); el título de dentro, que al guardar no cambia, solo si no lo hay.
 */
export function suggestedExportName(project: Project, opts: ExportOptions, savedAs: string | null = null): string {
  if (opts.source === 'pattern') {
    const pattern = opts.patternId ? project.patterns[opts.patternId] : undefined;
    return `${sanitizeFileName(pattern?.name ?? 'patron')}.wav`;
  }
  const title = (savedAs ? fileNameOf(savedAs).replace(/\.orbit$/i, '') : project.meta.title).trim() || 'proyecto';
  return `${sanitizeFileName(title)}${opts.source === 'selection' ? '-seleccion' : ''}.wav`;
}

// ── Render ───────────────────────────────────────────────────────────────────

/** Recorta un render a un rango de samples (para exportar la selección). */
function sliceRender(res: RenderResult, s0: number, s1: number): RenderResult {
  return {
    left: res.left.slice(s0, s1),
    right: res.right.slice(s0, s1),
    sampleRate: res.sampleRate,
  };
}

/** Un stem, al largo de la mezcla: sin el limitador del Master, su cola acaba unas muestras antes o después. */
function fitLength(res: RenderResult, length: number): RenderResult {
  if (res.left.length === length) return res;
  const fit = (x: Float32Array): Float32Array<ArrayBuffer> => {
    const out = new Float32Array(length);
    out.set(x.subarray(0, length));
    return out;
  };
  return { left: fit(res.left), right: fit(res.right), sampleRate: res.sampleRate };
}

/** Ganancia lineal in situ sobre un render (para normalizar). */
function applyGain(res: RenderResult, db: number): void {
  const g = Math.pow(10, db / 20);
  for (let i = 0; i < res.left.length; i++) {
    res.left[i] = res.left[i]! * g;
    res.right[i] = res.right[i]! * g;
  }
}

/**
 * Pistas de mixer usadas: canales del rack y clips de audio de la fuente.
 *
 * Va por `trackOfChannel` y no por `ch.mixerTrack` crudo porque un canal dentro
 * de una carpeta con bus **no se compila en su pista**, sino en la del bus. Leer
 * el campo directo dejaría la pista del bus fuera de la lista, y el export de
 * stems se saltaría justo la que lleva el sonido del grupo entero.
 */
export function usedMixerTracks(
  project: Project,
  rendered: Pick<CompiledProject, 'audioClips'> = compileProject(project, { mode: 'song' }),
): { idx: number; name: string }[] {
  const used = new Set<number>();
  for (const id of project.channelOrder) {
    const ch = project.channels[id];
    if (!ch) continue;
    const track = trackOfChannel(project, id);
    // `trackOfChannel` manda a Master (0) lo que apunta a una pista BORRADA,
    // porque para enrutar eso es lo correcto. Aquí no: convertiría un canal roto
    // en un stem del Master que nadie pidió —y que sería la mezcla otra vez—,
    // así que ese caso se sigue descartando como siempre. Con bus de por medio
    // sí cuenta, porque entonces el 0 no es "roto" sino la pista del grupo.
    const ownValid = ch.mixerTrack >= 0 && ch.mixerTrack < project.mixer.length;
    if (!ownValid && track === 0) continue;
    if (track >= 0 && track < project.mixer.length) used.add(track);
  }
  // El compilador ya aplica arreglo activo, mute de clip/carril y destino del
  // carril. Usar su resultado evita que el stem difiera del WAV principal.
  // En modo patrón no hay clips de playlist: tampoco se ofrecen esos stems.
  for (const clip of rendered.audioClips) used.add(clip.mixerTrack);
  return [...used]
    .sort((a, b) => a - b)
    .map((idx) => ({ idx, name: project.mixer[idx]?.name ?? `Pista ${idx}` }));
}

/**
 * Los stems que salen, con el nombre que se ve en el Mixer (N-07): un insert de fábrica
 * que recibe el kick se llama «Kick Trap 01», no «Canal 1». Lo usan el export y la lista
 * de la ventana, que así dice lo que se va a escribir.
 */
export function exportStemPlan(project: Project, compiled: CompiledProject): StemPlan {
  return planStemTargets(
    compiled,
    usedMixerTracks(project, compiled).map((t) => ({ idx: t.idx, name: insertIdentity(project, t.idx).name })),
    (id) => project.channels[id]?.name ?? id,
  );
}

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** ¿El fallo de escritura es "esa carpeta no está autorizada"? */
function isPathDenied(e: unknown): boolean {
  return /no permitida/i.test(errorText(e));
}

export interface RunExportConfig {
  /** Si la ruta no está autorizada, pedirla por diálogo en vez de fallar. */
  allowDialogFallback?: boolean;
  onProgress?: ExportProgress;
}

// ── Cancelación ──────────────────────────────────────────────────────────────
//
// Un solo flag module-level (`cancelRequested`), igual que `running`: solo hay
// un export a la vez, así que no hace falta un token por-export. Se lee en
// cada punto seguro de la escritura (ver `renderAndWrite`) y se pasa como
// `isCancelled` a los renders DIRECTOS (Node/tests, sin worker); para el
// worker real, `cancelExport` además tira el worker en marcha con
// `cancelActiveRenderWorker` — es la única manera de cortar un render a
// mitad de camino ahí, porque su bucle es síncrono y no atiende mensajes
// hasta que termina solo (ver el comentario de esa función).
//
// Dónde se comprueba, y por qué eso basta para "nada a medio escribir": el
// flag SOLO se lee ANTES de arrancar la siguiente escritura (el próximo
// `orbit.file.write`), nunca se corre una ya en marcha — no hay ningún
// `Promise.race` entre un `await orbit.file.write(...)` y la cancelación. Un
// archivo que ya se empezó a escribir SIEMPRE se deja terminar; lo único que
// cambia es que no se arranca el siguiente. Eso es lo que garantiza que todo
// lo que aparece en disco es un archivo completo — no hace falta escribir a
// temporal y renombrar (que además pediría una API de borrado/rename en el
// proceso main que hoy `file:write`/`file:save-dialog` no exponen).
let cancelRequested = false;

/** Qué se sabe del export en el momento de cancelarlo, para avisar sin adivinar. */
export interface ExportCancelledSummary {
  /** Ruta del WAV principal si llegó a escribirse antes de cancelar. */
  path: string | null;
  stemsWritten: number;
  /** 0 si nunca se llegó a pedir stems o si se canceló antes de esa fase. */
  totalStems: number;
  warnings: string[];
}

/**
 * El export se paró porque lo pidió el usuario, no porque algo fallara. Se
 * lanza en vez de devolver un resumen con `cancelled: true` porque el WAV
 * principal puede ni haber llegado a escribirse (`partial.path === null`):
 * no hay un `ExportSummary` honesto que devolver en ese caso, y el llamante
 * (el panel, `repeatLastExport`) necesita un `catch` que NO confunda esto con
 * un export completo — en particular, no debe llamar a `rememberExport` con
 * un export a medias, o "Repetir" repetiría algo que nunca terminó.
 */
export class ExportCancelledError extends Error {
  constructor(public readonly partial: ExportCancelledSummary) {
    super(tr('Export cancelado.', 'Export cancelled.'));
    this.name = 'ExportCancelledError';
  }
}

/** ¿Hay un export en marcha ahora mismo? (para deshabilitar el botón Cancelar cuando no aplica). */
export function isExporting(): boolean {
  return running;
}

/**
 * Pide cortar el export en marcha. No hace nada si no hay ninguno: llamarla
 * de más (doble clic en Cancelar) es inofensivo.
 *
 * Los stems/formatos ya escritos en disco se QUEDAN — no se borran al
 * cancelar. Ver el comentario largo en `renderAndWrite` (sección de stems)
 * para el porqué; es la misma decisión que ya tomó la v3.6 para el stem que
 * revienta a mitad de lote, aplicada ahora a "el usuario cortó el resto".
 */
export function cancelExport(): void {
  if (!running) return;
  cancelRequested = true;
  cancelActiveRenderWorker('export');
}

/** Un export a la vez: el render bloquea el hilo del renderer. */
let running = false;

/**
 * Renderiza y escribe. `path` es la ruta del WAV principal; el resto de
 * archivos (stems, .mid, .mp3, .flac) son rutas hermanas derivadas de ella.
 *
 * Lanza `ExportCancelledError` si el usuario cancela con `cancelExport()`
 * mientras corre — no una excepción genérica, para que el llamante pueda
 * distinguir "cancelado a propósito" de "falló de verdad".
 */
export async function runExport(
  path: string,
  opts: ExportOptions,
  config: RunExportConfig = {},
): Promise<ExportSummary> {
  const orbit = window.orbit;
  if (!orbit) throw new Error(tr('Exportar requiere la app de escritorio.', 'Exporting requires the desktop app.'));
  if (running) throw new Error(tr('Ya hay un export en marcha.', 'An export is already running.'));
  running = true;
  cancelRequested = false;
  try {
    return await renderAndWrite(orbit, path, opts, config);
  } finally {
    running = false;
    // Reset también aquí (no solo al empezar): si quedara en `true` tras un
    // export cancelado, el PRÓXIMO export se cortaría solo en su primer
    // checkpoint sin que nadie hubiera pedido cancelar ESE.
    cancelRequested = false;
  }
}

async function renderAndWrite(
  orbit: OrbitApi,
  path: string,
  opts: ExportOptions,
  config: RunExportConfig,
): Promise<ExportSummary> {
  const report = async (label: string): Promise<void> => {
    config.onProgress?.(label);
    await nextPaint();
  };

  // Snapshot del proyecto al empezar: una COPIA, no una referencia al vivo.
  // El render compila su propio proyecto, pero el `.mid` y los tags del
  // `.opus` se codifican al final, minutos después, y con la referencia viva
  // leían lo que se hubiera editado entretanto (tempo incluido): el WAV salía
  // a 140 y el `.mid` a 200, desincronizados. Todo el export sale de esta
  // foto, la misma que ya usa `sideProject()` para comparar versiones.
  const proj = parseProject(serializeProject(store.project));
  const warnings: string[] = [];

  const patternId =
    opts.source === 'pattern' && opts.patternId && proj.patterns[opts.patternId]
      ? opts.patternId
      : null;
  if (opts.source === 'pattern' && !patternId) {
    throw new Error(tr('El patrón que se quiere exportar ya no existe en el proyecto.', 'The pattern to export no longer exists in the project.'));
  }
  const region = opts.source === 'selection' ? opts.region : null;
  if (opts.source === 'selection' && !region) {
    throw new Error(tr('No hay ninguna región marcada en la playlist.', 'There is no region marked in the Playlist.'));
  }
  if (region && (!Number.isFinite(region.start) || !Number.isFinite(region.end) || region.start < 0 || region.end <= region.start)) {
    throw new Error(
      tr(
        'La región marcada debe tener un inicio y fin válidos, con fin posterior al inicio.',
        'The marked region needs a valid start and end, with the end after the start.',
      ),
    );
  }
  const playMode = patternId ? ({ mode: 'pattern', patternId } as const) : ({ mode: 'song' } as const);
  const compiled = compileProject(proj, playMode);

  // Cancelación: qué se sabe del export en el momento de cortar. `stemTracks`
  // vive aquí (no donde estaba antes, pegado al bucle de stems) porque
  // `partialSummary` puede llamarse desde un checkpoint ANTERIOR a esa fase
  // (mientras se renderiza la mezcla principal, por ejemplo) y `totalStems`
  // tiene que existir ya en ese momento. Se calcula con la misma compilación
  // que va a sonar, incluidos los clips de audio de la playlist.
  // C-03: por canal del rack lo que va al Master, por pista lo demás
  // (`stem-targets.ts`); antes, con todo al Master, el único «stem» era la mezcla.
  const stemPlan = opts.stems
    ? exportStemPlan(proj, compiled)
    : { targets: [] as StemTarget[], warnings: [] as string[] };
  const stemTracks = stemPlan.targets;
  const totalStems = stemTracks.length;
  /** Ruta del WAV principal una vez escrita (null hasta entonces). */
  let mainPathWritten: string | null = null;
  let stemsWritten = 0;
  const partialSummary = (): ExportCancelledSummary => ({
    path: mainPathWritten,
    stemsWritten,
    totalStems,
    warnings: [...warnings],
  });
  /** Único punto de lectura del flag: SIEMPRE antes de arrancar una escritura
   * nueva, nunca en medio de una ya empezada — ver el comentario de
   * `cancelRequested` más arriba para por qué eso basta. */
  const throwIfCancelled = (): void => {
    if (cancelRequested) throw new ExportCancelledError(partialSummary());
  };

  await report(tr('Renderizando…', 'Rendering…'));
  throwIfCancelled();

  const { samples, missing } = await collectSamples(proj, compiled);
  throwIfCancelled();
  if (missing.length > 0) {
    warnings.push(tr(`Samples no incluidos en el render: ${missing.join(', ')}.`, `Samples not included in the render: ${missing.join(', ')}.`));
  }
  // Plugins JS usados por el mixer: sus fuentes van al render offline.
  const pluginSources = collectPluginSources(proj);
  if (pluginSources.missing.length > 0) {
    warnings.push(
      tr(
        `Faltan plugins de «Mis plugins» (van en bypass): ${pluginSources.missing.join(', ')}.`,
        `Plugins missing from “My plugins” (bypassed): ${pluginSources.missing.join(', ')}.`,
      ),
    );
  }

  // Mezcla principal (la fuente Selección renderiza la canción y recorta:
  // así lo que sonaba antes de la región deja su cola dentro del archivo).
  const renderOpts = {
    samples,
    sampleRate: opts.sampleRate,
    tailSeconds: opts.tailSeconds,
    plugins: pluginSources.plugins,
  };
  // El render (donde se ejecutan los plugins JS) va en un worker aislado; en
  // Node/tests, donde no hay Worker, cae al render directo.
  //
  // `isCancelled` solo se le pasa al camino DIRECTO: es una función, y una
  // función no sobrevive un `postMessage` (structured clone la tiraría con
  // DataCloneError), así que mandársela al worker no tiene sentido. Ahí la
  // cancelación de verdad la hace `cancelExport` tirando el worker entero
  // (`cancelActiveRenderWorker`), que por eso se ve aquí como una excepción
  // que rechaza la promesa — de ahí el try/catch: distingue "el worker murió
  // porque lo cancelaron" ('cancelRequested' ya en true cuando eso pasa) de
  // "el worker murió de verdad".
  const isCancelled = (): boolean => cancelRequested;
  let mix: RenderResult;
  try {
    mix = canUseRenderWorker()
      ? await renderProjectInWorker(compiled, renderOpts, 'export')
      : renderProject(compiled, { ...renderOpts, isCancelled });
  } catch (e) {
    if (cancelRequested) throw new ExportCancelledError(partialSummary());
    throw e;
  }
  // El recorte convierte beats a segundos con el MAPA de tempo, que es con el
  // que se renderizó. Con el tempo plano del proyecto, un marcador que cambie
  // el tempo sacaba la región por otro sitio (en un 120 con marcador a 75, los
  // beats 16→32 salían como 8,0-16,0 s en vez de 12,8-25,6 s). Y si la cuenta
  // se salía del render, se devolvía la canción ENTERA sin decir nada mientras
  // el panel seguía anunciando "Región marcada".
  const cut = (res: RenderResult): RenderResult => {
    if (!region) return res;
    const startSec = secondsAtBeat(compiled.tempoMap, region.start, proj.tempo);
    const endSec = secondsAtBeat(compiled.tempoMap, region.end, proj.tempo);
    const s0 = Math.max(0, Math.floor(startSec * res.sampleRate));
    const s1 = Math.min(res.left.length, Math.ceil(endSec * res.sampleRate));
    if (s1 <= s0) {
      throw new Error(tr('La región marcada cae fuera de lo que suena en la canción.', 'The marked region falls outside what plays in the song.'));
    }
    return sliceRender(res, s0, s1);
  };
  mix = cut(mix);

  const analysis = analyzeMix(mix.left, mix.right, mix.sampleRate);
  // Normalizar a −14 o, para seguir mezclando, dejar el pico en −6 dBFS
  // (`headroom.ts` explica por qué así y no en float sin limitar).
  const { normalizeDb: gainDb, headroomDb } = resolveExportGain(opts, analysis.peakDb, () =>
    gainToTarget(analysis, TARGET_LUFS),
  );
  /** La ganancia que lleva todo el export: mezcla y stems por igual. */
  const appliedDb = gainDb ?? headroomDb;
  if (appliedDb !== null) applyGain(mix, appliedDb);
  // Una ganancia lineal desplaza peak y LUFS exactamente en appliedDb.
  const finalLufs = analysis.lufsIntegrated + (appliedDb ?? 0);
  const finalPeak = analysis.peakDb + (appliedDb ?? 0);
  // Lo que pase de 0 dBFS lo recortan todos los códecs al escribir: se dice.
  const clippedSamples = countClipped(mix.left, mix.right);
  const clipText = clipWarning(clippedSamples, opts.headroom && !opts.normalize);
  if (clipText) warnings.push(clipText);

  // ── Escritura del WAV principal ────────────────────────────────────────────
  // El main solo autoriza lo elegido en un diálogo y las carpetas de usuario
  // (música, descargas, documentos…). Al repetir un export con sufijo nuevo la
  // ruta puede caer fuera de esa lista: entonces se pregunta una vez.
  //
  // El checkpoint va ANTES de `orbit.file.write`, nunca durante: una vez que
  // esa promesa arranca se deja terminar siempre (por eso `mainPathWritten`
  // solo se marca DESPUÉS de que la escritura ya resolvió). Cancelar aquí
  // corta antes de generar el archivo — no lo interrumpe a medias.
  throwIfCancelled();
  let target = path;
  // Dither TPDF solo a 16 bits (master y stems): ver `deliveryQuantize`.
  const wav = encodeWav(mix.left, mix.right, mix.sampleRate, opts.depth, deliveryQuantize(opts.depth));
  try {
    await orbit.file.write(target, wav);
  } catch (e) {
    if (!config.allowDialogFallback || !isPathDenied(e)) throw e;
    const chosen = await orbit.file.saveDialog(fileNameOf(target));
    throwIfCancelled();
    // Con `cause`: cancelar el diálogo no es el fallo original, pero el fallo
    // original —la ruta denegada— es justo lo que hay que poder mirar si
    // alguien pregunta por qué apareció un diálogo que no pidió.
    if (!chosen) throw new Error(tr('Export cancelado.', 'Export cancelled.'), { cause: e });
    target = chosen;
    await orbit.file.write(target, wav);
    warnings.push(tr('Esa carpeta no estaba autorizada: se ha pedido la ruta una vez.', 'That folder was not authorized: the path was asked for once.'));
  }
  mainPathWritten = target;

  // Los códecs van al worker del export (04-H3): la UI no se congela y
  // Cancelar tira el worker en el acto. Sin Worker (Node/tests), aquí mismo;
  // lamejs solo se carga si se pide un MP3 (05-H5).
  const encode = async (req: EncodeRequest): Promise<Uint8Array> => {
    try {
      if (canUseRenderWorker()) return await encodeInWorker(req, 'export');
      const mp3: Mp3Encoder =
        req.format === 'mp3'
          ? (await import('./mp3')).encodeMp3
          : () => {
              throw new Error('mp3');
            };
      return encodeFormat(req, mp3);
    } catch (e) {
      if (cancelRequested) throw new ExportCancelledError(partialSummary());
      throw e;
    }
  };

  // MP3 al lado del WAV (para pasar demos rápido).
  let mp3Path: string | null = null;
  if (opts.mp3 && mix.sampleRate > MP3_MAX_RATE) {
    warnings.push(
      tr(
        `MP3 solo admite hasta 48 kHz: exporta a 44,1/48 kHz si lo quieres (WAV escrito a ${formatUnit(mix.sampleRate / 1000, 'kHz', 1, { trim: true })}).`,
        `MP3 only supports up to 48 kHz: export at 44.1/48 kHz if you want one (WAV written at ${formatUnit(mix.sampleRate / 1000, 'kHz', 1, { trim: true })}).`,
      ),
    );
  } else if (opts.mp3) {
    throwIfCancelled();
    mp3Path = `${splitExtension(target).base}.mp3`;
    try {
      await report(tr('Codificando MP3…', 'Encoding MP3…'));
      throwIfCancelled();
      const bytes = await encode({ format: 'mp3', left: mix.left, right: mix.right, sampleRate: mix.sampleRate });
      throwIfCancelled();
      await orbit.file.write(mp3Path, bytes);
    } catch (e) {
      if (e instanceof ExportCancelledError) throw e;
      warnings.push(tr(`No se pudo escribir ${mp3Path}: ${errorText(e)}`, `Could not write ${mp3Path}: ${errorText(e)}`));
      mp3Path = null;
    }
  }

  // FLAC sin pérdida al lado del WAV (float 32 se escribe a 24 bits).
  let flacPath: string | null = null;
  if (opts.flac) {
    throwIfCancelled();
    flacPath = `${splitExtension(target).base}.flac`;
    try {
      await report(tr('Codificando FLAC…', 'Encoding FLAC…'));
      throwIfCancelled();
      const flacDepth: FlacDepth = opts.depth === 16 ? 16 : 24;
      if (opts.depth === 32) warnings.push(tr('FLAC no admite float: el .flac va a 24 bits.', 'FLAC does not support float: the .flac is 24-bit.'));
      const bytes = await encode({ format: 'flac', left: mix.left, right: mix.right, sampleRate: mix.sampleRate, depth: flacDepth });
      throwIfCancelled();
      await orbit.file.write(flacPath, bytes);
    } catch (e) {
      if (e instanceof ExportCancelledError) throw e;
      warnings.push(tr(`No se pudo escribir ${flacPath}: ${errorText(e)}`, `Could not write ${flacPath}: ${errorText(e)}`));
      flacPath = null;
    }
  }

  // OGG al lado del WAV. Es Ogg FLAC: el mismo audio sin pérdida del .flac,
  // en el contenedor que hasta v1.8 estaba descartado por no tener con qué
  // escribirlo (ver render/ogg.ts).
  let oggPath: string | null = null;
  if (opts.ogg) {
    throwIfCancelled();
    oggPath = `${splitExtension(target).base}.ogg`;
    try {
      await report(tr('Empaquetando OGG…', 'Packaging OGG…'));
      throwIfCancelled();
      const oggDepth: FlacDepth = opts.depth === 16 ? 16 : 24;
      if (opts.depth === 32) warnings.push(tr('OGG (FLAC) no admite float: el .ogg va a 24 bits.', 'OGG (FLAC) does not support float: the .ogg is 24-bit.'));
      const bytes = await encode({ format: 'ogg', left: mix.left, right: mix.right, sampleRate: mix.sampleRate, depth: oggDepth });
      throwIfCancelled();
      await orbit.file.write(oggPath, bytes);
    } catch (e) {
      if (e instanceof ExportCancelledError) throw e;
      warnings.push(tr(`No se pudo escribir ${oggPath}: ${errorText(e)}`, `Could not write ${oggPath}: ${errorText(e)}`));
      oggPath = null;
    }
  }

  // OPUS al lado del WAV, con el encoder propio. Es el único formato con
  // pérdida de Orbit que no depende de nadie: MP3 y Opus salen los dos de aquí,
  // pero éste es un códec entero escrito en casa (ver render/opus/).
  let opusPath: string | null = null;
  if (opts.opus && mix.sampleRate !== OPUS_RATE) {
    warnings.push(
      tr(
        `Opus trabaja a 48 kHz: exporta a esa frecuencia si lo quieres (WAV escrito a ${formatUnit(mix.sampleRate / 1000, 'kHz', 1, { trim: true })}).`,
        `Opus works at 48 kHz: export at that rate if you want one (WAV written at ${formatUnit(mix.sampleRate / 1000, 'kHz', 1, { trim: true })}).`,
      ),
    );
  } else if (opts.opus) {
    throwIfCancelled();
    opusPath = `${splitExtension(target).base}.opus`;
    try {
      await report(tr('Codificando Opus…', 'Encoding Opus…'));
      throwIfCancelled();
      const bytes = await encode({
        format: 'opus',
        left: mix.left,
        right: mix.right,
        sampleRate: mix.sampleRate,
        opusBitrate: opts.opusBitrate,
        tags: {
          ...(proj.meta.title ? { TITLE: proj.meta.title } : {}),
          ...(proj.meta.author ? { ARTIST: proj.meta.author } : {}),
          ENCODER: 'Orbit Studio',
        },
      });
      throwIfCancelled();
      await orbit.file.write(opusPath, bytes);
    } catch (e) {
      if (e instanceof ExportCancelledError) throw e;
      warnings.push(tr(`No se pudo escribir ${opusPath}: ${errorText(e)}`, `Could not write ${opusPath}: ${errorText(e)}`));
      opusPath = null;
    }
  }

  // MIDI multipista al lado del WAV (flujo FL de Orbit: .mid + wav).
  let midiPath: string | null = null;
  if (opts.midi) {
    throwIfCancelled();
    midiPath = `${splitExtension(target).base}.mid`;
    try {
      await orbit.file.write(midiPath, encodeMidi(proj, { ...playMode, ...(region ? { region } : {}) }));
    } catch (e) {
      warnings.push(tr(`No se pudo escribir ${midiPath}: ${errorText(e)}`, `Could not write ${midiPath}: ${errorText(e)}`));
      midiPath = null;
    }
  }

  // Stems: rutas hermanas <base>-<NN-Nombre>.wav derivadas de la principal.
  //
  // Se piden por LOTES de `STEM_BATCH_SIZE` (4) — NO en una sola petición para
  // todas ni una por stem. La tarea que introdujo esto se tituló "una sola
  // petición al worker", pero eso no es lo que hace: con 10 stems son 3
  // peticiones, con 12 son 3, con 13 son 4. El título prometía más de lo que
  // el código entrega; lo que sigue es lo que de verdad pasa y por qué.
  //
  // Ni una por stem (como antes) ni una sola con las 12 juntas:
  // `renderOpts.samples` lleva el audio entero del proyecto, y pedirlo de a
  // una clonaba esa Map completa por cada stem al cruzar al worker — con 12
  // pistas, 12 copias del mismo audio, una detrás de otra. Medido con
  // structuredClone (el mismo algoritmo que usa postMessage) sobre ~9,6 MB de
  // samples: 12 clones sueltos, 88,5 ms; un clone por lote de 4, ~3 clones,
  // ~24 ms — casi todo el ahorro sin pedir las 12 juntas.
  //
  // Pedirlas TODAS juntas sí tiene un costo real: medido con un proyecto
  // sintético de 12 pistas × 2 min a 44,1 kHz, el Map con las 12 completas
  // deja ~649 MB de RSS vivos a la vez (contra ~132 MB pidiendo de a una). En
  // un tema de 4 min con 16 pistas eso escala a más de 1 GB solo en stems,
  // antes de sumar la librería de samples del proyecto. Con lotes de 4 el
  // pico queda ~4/12 de eso — cerca del "de a una" — y el tiempo total de
  // render no cambia (es el mismo cómputo DSP): ~8,2 s todo junto contra
  // ~8,7 s de a una en la misma medición.
  //
  // Qué pasa cuando UN stem del lote revienta: se sigue con el resto, se
  // escriben los que salieron bien y se avisa cuál faltó — no se aborta el
  // export entero. `renderStems`/`renderStemsInWorker` ya aíslan el fallo por
  // pista (ver packages/engine/src/render/offline.ts) y devuelven `results`
  // (lo que sí se pudo) más `errors` (el motivo de lo que no); acá solo queda
  // decidir qué avisar con eso. La alternativa —abortar todo el export en
  // cuanto un stem falla— tira con él los que YA se renderizaron bien en ese
  // lote y en los lotes anteriores: para un export de 12 stems que tarda
  // minutos, perder once buenos por uno malo es justo el peor resultado
  // posible. Un aviso por stem perdido (igual que ya se hace con un formato
  // secundario que falla al escribir, más abajo) dice exactamente qué faltó
  // sin tirar lo demás.
  const STEM_BATCH_SIZE = 4;
  if (totalStems > 0) {
    warnings.push(...stemPlan.warnings);
    // N-07: `01-Kick Trap 01`, el número y el nombre que enseña el Mixer,
    // saneados para Windows y sin dos iguales (`stem-names.ts`).
    const suffixes = stemFileSuffixes(stemTracks);
    const suffixOf = new Map(stemTracks.map((t, i) => [t, suffixes[i]!] as const));
    // Lotes de UN tipo (canal o pista): cada petición al motor es de una clase.
    const batches: StemTarget[][] = [];
    for (const by of ['channel', 'track'] as const) {
      const group = stemTracks.filter((t) => t.by === by);
      for (let i = 0; i < group.length; i += STEM_BATCH_SIZE) batches.push(group.slice(i, i + STEM_BATCH_SIZE));
    }
    /** Los que no caben en 0 dBFS. */
    const hot: string[] = [];
    let start = 0;
    for (const batch of batches) {
      // Checkpoint ENTRE lotes: el fácil, el que ya alcanzaba para el caso
      // común (12 stems ⇒ como mucho 3 peticiones de por medio).
      throwIfCancelled();
      const by = batch[0]!.by;
      const batchIndices = batch.map((t) => t.idx);
      const reportStem = (localIndex: number): void => {
        const t = batch[localIndex];
        if (t) void report(
            tr(
              `Renderizando stem ${start + localIndex + 1}/${totalStems} (${t.name})…`,
              `Rendering stem ${start + localIndex + 1}/${totalStems} (${t.name})…`,
            ),
          );
      };
      reportStem(0);

      // Checkpoint DENTRO del lote — el que hace falta cuando una sola pista
      // de una canción larga ya tarda por sí sola:
      //   · Worker (el camino real de la app): `isCancelled` no viaja (una
      //     función no sobrevive `postMessage`), así que aquí no hay nada que
      //     comprobar dentro del bucle de render — es gratis. La cancelación
      //     la hace `cancelExport` tirando el worker con
      //     `cancelActiveRenderWorker`, que interrumpe YA lo que sea que esté
      //     computando; eso llega aquí como el `catch` de abajo.
      //   · Directo (Node/tests, sin Worker): `isCancelled` SÍ viaja (mismo
      //     realm), y `renderStems` la comprueba antes de cada pista del lote
      //     y `renderProject` la comprueba dentro de su propio bucle (cada 64
      //     bloques, ver `packages/engine/src/render/offline.ts`) — se corta
      //     el lote ahí mismo y `results` vuelve con lo que ya se había
      //     renderizado de pistas anteriores de ESTE lote, sin descartarlo.
      let results: Map<number, RenderResult>;
      let errors: Map<number, string>;
      try {
        if (canUseRenderWorker()) {
          ({ results, errors } = await renderStemsInWorker(
            compiled,
            batchIndices,
            renderOpts,
            (idx) => reportStem(idx),
            'export',
            by,
          ));
        } else {
          const render = by === 'channel' ? renderChannelStems : renderStems;
          ({ results, errors } = render(compiled, batchIndices, { ...renderOpts, isCancelled }));
        }
      } catch (e) {
        if (cancelRequested) throw new ExportCancelledError(partialSummary());
        throw e;
      }

      for (const t of batch) {
        // Un stem ya renderizado todavía no es un archivo escrito. Cancelar
        // durante el IPC anterior impide iniciar también estos archivos.
        throwIfCancelled();
        let res = results.get(t.idx);
        // Ya escrito o por escribir: fuera del Map en cuanto se usa, para que
        // el GC pueda recuperar cada buffer según se va escribiendo en vez de
        // retener el lote entero hasta que termine el bucle interno.
        results.delete(t.idx);
        if (!res) {
          // Falta por dos motivos bien distintos: reventó de verdad (aviso,
          // como siempre) o el lote se cortó por cancelación (nunca se llegó
          // a pedir esa pista — avisar "no se pudo renderizar" sería mentir,
          // ya se sabe por qué falta y el resumen de la cancelación lo dice).
          if (!cancelRequested) {
            const reason = errors.get(t.idx) ?? tr('motivo desconocido', 'unknown reason');
            warnings.push(
              tr(
                `No se pudo renderizar el stem "${t.name}": ${reason}. Se sigue con el resto.`,
                `Could not render stem "${t.name}": ${reason}. Continuing with the rest.`,
              ),
            );
          }
          continue;
        }
        res = fitLength(cut(res), mix.left.length);
        if (appliedDb !== null) applyGain(res, appliedDb); // misma ganancia que el master
        const stemPath = siblingPath(target, suffixOf.get(t) ?? `${t.by}-${t.idx}`);
        // Sin el limitador del Master, un 808 solo puede pasar de 0 dBFS. Recortarlo o bajarlo a él solo rompería la
        // suma: en flotante cabe entero.
        const over = opts.depth !== 32 && countClipped(res.left, res.right) > 0;
        const depth = over ? 32 : opts.depth;
        try {
          await orbit.file.write(stemPath, encodeWav(res.left, res.right, res.sampleRate, depth, { ...deliveryQuantize(depth), overs: true }));
          stemsWritten++;
          if (over) hot.push(t.name);
        } catch (e) {
          warnings.push(tr(`No se pudo escribir ${stemPath}: ${errorText(e)}`, `Could not write ${stemPath}: ${errorText(e)}`));
        }
      }

      start += batch.length;
      // Atiende también cancelar durante la escritura del último stem.
      throwIfCancelled();
    }
    if (hot.length > 0) {
      const names = hot.map((name) => `«${name}»`).join(', ');
      warnings.push(
        tr(
          `Stems que pasan de 0 dBFS sin el limitador del Master: ${names}. Van en 32 bits flotantes para no recortarse.`,
          `Stems over 0 dBFS without the Master limiter: ${names}. Written as 32-bit float so they don’t clip.`,
        ),
      );
    }
  }

  // Cancelar mientras termina la última escritura no anuncia éxito total.
  throwIfCancelled();
  return {
    path: target,
    durationSeconds: mix.left.length / mix.sampleRate,
    peakDb: finalPeak,
    lufs: finalLufs,
    gainDb,
    headroomDb,
    clippedSamples,
    stemsWritten,
    midiPath,
    mp3Path,
    flacPath,
    oggPath,
    opusPath,
    warnings,
  };
}

// ── Último export (para repetirlo con un atajo) ──────────────────────────────

export interface LastExport {
  /** Ruta base: la que eligió el usuario en el diálogo la primera vez. */
  path: string;
  opts: ExportOptions;
  /** Copias ya escritas con esa base (1 = solo la original). */
  count: number;
}

interface LastExportState {
  last: LastExport | null;
  /** Ya se leyó settings.json al menos una vez. */
  loaded: boolean;
}

export const useLastExportStore = create<LastExportState>(() => ({ last: null, loaded: false }));

/**
 * Un último export guardado antes de existir el margen no trae `headroom`.
 * Si era el de «Para seguir en FL» (sin normalizar, con .mid y stems, solo
 * WAV), se le pone: es el que recortaba y el que lo necesita. Cualquier otro,
 * tal cual estaba.
 */
function legacyHeadroom(o: Record<string, unknown>): boolean {
  return (
    o['normalize'] === false &&
    o['stems'] === true &&
    o['midi'] === true &&
    o['mp3'] !== true &&
    o['flac'] !== true &&
    o['ogg'] !== true &&
    o['opus'] !== true
  );
}

function parseLastExport(raw: unknown): LastExport | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r['path'] !== 'string' || !r['path']) return null;
  const o = (typeof r['opts'] === 'object' && r['opts'] !== null ? r['opts'] : {}) as Record<
    string,
    unknown
  >;
  const source = o['source'];
  const rawRegion = o['region'];
  const region =
    typeof rawRegion === 'object' &&
    rawRegion !== null &&
    typeof (rawRegion as Region).start === 'number' &&
    typeof (rawRegion as Region).end === 'number'
      ? { start: (rawRegion as Region).start, end: (rawRegion as Region).end }
      : null;
  const num = (v: unknown, fallback: number): number =>
    typeof v === 'number' && Number.isFinite(v) ? v : fallback;
  const bool = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback);
  const depth = num(o['depth'], DEFAULT_EXPORT_OPTIONS.depth);
  return {
    path: r['path'],
    count: Math.max(1, Math.round(num(r['count'], 1))),
    opts: {
      source: source === 'pattern' || source === 'selection' ? source : 'song',
      patternId: typeof o['patternId'] === 'string' ? o['patternId'] : null,
      region,
      normalize: bool(o['normalize'], DEFAULT_EXPORT_OPTIONS.normalize),
      headroom: bool(o['headroom'], legacyHeadroom(o)),
      stems: bool(o['stems'], DEFAULT_EXPORT_OPTIONS.stems),
      midi: bool(o['midi'], DEFAULT_EXPORT_OPTIONS.midi),
      mp3: bool(o['mp3'], DEFAULT_EXPORT_OPTIONS.mp3),
      flac: bool(o['flac'], DEFAULT_EXPORT_OPTIONS.flac),
      ogg: bool(o['ogg'], DEFAULT_EXPORT_OPTIONS.ogg),
      opus: bool(o['opus'], DEFAULT_EXPORT_OPTIONS.opus),
      opusBitrate:
        typeof o['opusBitrate'] === 'number' && Number.isFinite(o['opusBitrate'])
          ? Math.max(16000, Math.min(510000, Math.round(o['opusBitrate'])))
          : DEFAULT_EXPORT_OPTIONS.opusBitrate,
      depth: (depth === 24 || depth === 32 ? depth : 16) as WavDepth,
      sampleRate: num(o['sampleRate'], DEFAULT_EXPORT_OPTIONS.sampleRate),
      tailSeconds: num(o['tailSeconds'], DEFAULT_EXPORT_OPTIONS.tailSeconds),
    },
  };
}

/** Último export persistido (se lee de settings.json una sola vez). */
export async function loadLastExport(): Promise<LastExport | null> {
  const state = useLastExportStore.getState();
  if (state.loaded) return state.last;
  let last: LastExport | null = null;
  try {
    const settings = await window.orbit?.settings.get();
    last = settings ? parseLastExport(settings['lastExport']) : null;
  } catch {
    last = null;
  }
  useLastExportStore.setState({ last, loaded: true });
  return last;
}

/** Guarda el último export (memoria + settings.json). */
export async function rememberExport(path: string, opts: ExportOptions, count: number): Promise<void> {
  const last: LastExport = { path, opts, count };
  useLastExportStore.setState({ last, loaded: true });
  try {
    await window.orbit?.settings.set({ lastExport: last });
  } catch {
    // Que no se pueda persistir no invalida el export que acaba de salir.
  }
}

// ── Avisos (canal global de la app) ──────────────────────────────────────────

function notify(text: string, kind: ToastKind = 'info'): void {
  // Una clave para todo el export: el «Exportado» de un Ctrl+E repetido
  // actualiza el aviso anterior en vez de apilar otro.
  toast({ text, kind, dedupeKey: 'export' });
}

// ── Repetir el último export (Ctrl+E) ────────────────────────────────────────

/**
 * Repite el último export sin preguntar nada: misma fuente, mismas opciones y
 * la misma ruta con sufijo incremental. Si la fuente era la selección de la
 * playlist se usa la región marcada AHORA (y si no hay, la que se guardó).
 *
 * Es la función pensada para colgar del atajo global Ctrl+E.
 */
export async function repeatLastExport(): Promise<void> {
  if (!window.orbit) {
    notify(tr('Exportar requiere la app de escritorio.', 'Exporting requires the desktop app.'), 'warning');
    return;
  }
  // Ya hay un render bloqueando el hilo (otro export o un consolidar).
  if (useBounceStore.getState().busy) return;

  const last = await loadLastExport();
  if (!last) {
    notify(
      tr(
        'Todavía no hay ningún export que repetir: haz el primero desde Exportar…',
        'There is no export to repeat yet: do the first one from Export…',
      ),
      'warning',
    );
    useUiStore.getState().openWindow('export');
    return;
  }

  const liveRegion = useUiStore.getState().loopRegion;
  const opts: ExportOptions =
    last.opts.source === 'selection'
      ? { ...last.opts, region: liveRegion ?? last.opts.region }
      : last.opts;

  const target = nextExportPath(last.path, last.count + 1);
  useBounceStore.setState({ busy: tr(`Exportando ${fileNameOf(target)}…`, `Exporting ${fileNameOf(target)}…`) });
  try {
    const summary = await runExport(target, opts, {
      allowDialogFallback: true,
      onProgress: (label) => useBounceStore.setState({ busy: label }),
    });
    // Si hubo que preguntar la ruta, esa pasa a ser la nueva base.
    const sameBase = summary.path === target;
    await rememberExport(sameBase ? last.path : summary.path, opts, sameBase ? last.count + 1 : 1);
    const extra =
      summary.warnings.length > 0
        ? tr(` (${summary.warnings.length} aviso(s))`, ` (${trCount(summary.warnings.length, 'warning', 'warnings', 'warning', 'warnings')})`)
        : '';
    notify(tr(`Exportado ${fileNameOf(summary.path)}${extra}`, `Exported ${fileNameOf(summary.path)}${extra}`), summary.warnings.length > 0 ? 'warning' : 'success');
  } catch (e) {
    // Cancelado a propósito ('cancelExport()', aunque Ctrl+E no tenga botón
    // propio: comparte el mismo `runExport` que el panel) no es un fallo —
    // `rememberExport` de todas formas nunca se llega a llamar aquí arriba
    // porque queda dentro del `try`, así que un export a medias no se
    // convierte en "el último" para el próximo Ctrl+E.
    if (e instanceof ExportCancelledError) notify(tr('Export cancelado.', 'Export cancelled.'));
    else notify(tr(`No se pudo exportar: ${errorText(e)}`, `Could not export: ${errorText(e)}`), 'error');
  } finally {
    useBounceStore.setState({ busy: null });
  }
}
