/**
 * Los audios que el proyecto nombra y este equipo no tiene.
 *
 * Un `.orbit` guarda referencias, no audio: abierto en otro PC, la voz no está.
 * `rehydrateSamples()` ya lo sabía y nadie lo contaba: los clips salían planos y
 * en silencio. Aquí se guarda esa lista mientras dura el proyecto y se cuenta:
 * un aviso con cuántos y cuáles, la marca de los clips en la Playlist y «Buscar
 * carpeta…», que los recupera sin recargar nada.
 *
 * Se llena desde `rehydrateSamples()` y no desde cada puerta que abre un
 * proyecto (archivo, reciente, recuperación, versión, cambio de idioma): todas
 * pasan por ahí. Una sala de colaboración no: allí el audio lo trae la sala.
 */

import { sampleKeepSet } from '@orbit/engine';
import { tr, type Command, type Id, type SampleRef } from '@orbit/core';
import { create } from 'zustand';
import { readSampleBytes } from '../browser/sample-io';
import { localizedDefaultName } from '../i18n/default-names';
import { engine, store } from './app';
import { dismissToastByKey, toast } from './toasts';

const TOAST_KEY = 'missing-samples';

/** Los que faltan, por id de sample. Vacío = está todo. */
export const useMissingSamples = create<{ refs: Readonly<Record<Id, SampleRef>> }>(() => ({ refs: {} }));

/** «Voz · toma 1, Kick y 3 más»: los primeros por su nombre, sin repetir. */
export function missingNames(refs: readonly SampleRef[], max = 3): string {
  const names = [...new Set(refs.map((r) => localizedDefaultName(r.name)))];
  const shown = names.slice(0, max).join(', ');
  const rest = names.length - max;
  return rest > 0 ? tr(`${shown} y ${rest} más`, `${shown} and ${rest} more`) : shown;
}

export function missingNotice(refs: readonly SampleRef[]): string {
  const n = refs.length;
  const names = missingNames(refs);
  return n === 1
    ? tr(`Falta 1 audio de este proyecto y no va a sonar: ${names}.`, `1 audio file of this project is missing and won't play: ${names}.`)
    : tr(`Faltan ${n} audios de este proyecto y no van a sonar: ${names}.`, `${n} audio files of this project are missing and won't play: ${names}.`);
}

function announce(refs: readonly SampleRef[]): void {
  toast({
    text: missingNotice(refs),
    kind: 'warning',
    sticky: true,
    dedupeKey: TOAST_KEY,
    action: { label: tr('Buscar carpeta…', 'Find folder…'), run: () => void findMissingSamples() },
  });
}

/** De esos, los que el proyecto usa: uno registrado que no nombra nadie no se echa de menos. */
export function usedByProject(refs: readonly SampleRef[]): SampleRef[] {
  if (refs.length === 0) return [];
  const used = new Set(sampleKeepSet(store.project, { keepRegistered: false }));
  return refs.filter((r) => used.has(r.id));
}

let watching = false;

/** Publica lo que faltó al cargar. */
export function reportMissingSamples(missing: readonly SampleRef[]): void {
  // Sin la app de escritorio no hay disco que mirar: faltaría todo.
  if (!globalThis.window?.orbit) return;
  if (!watching) {
    watching = true;
    store.subscribeBeforeReplace(() => setMissing([]));
  }
  const refs = usedByProject(missing);
  setMissing(refs);
  if (refs.length > 0) announce(refs);
}

function setMissing(refs: readonly SampleRef[]): void {
  if (refs.length === 0) dismissToastByKey(TOAST_KEY);
  if (refs.length === 0 && Object.keys(useMissingSamples.getState().refs).length === 0) return;
  useMissingSamples.setState({ refs: Object.fromEntries(refs.map((r) => [r.id, r])) });
}

/** Lo que se dice al volver de la carpeta. */
export function foundNotice(found: number, left: readonly SampleRef[], different: number): string {
  if (left.length === 0) {
    return found === 1
      ? tr('Audio recuperado. Ya está todo.', 'Audio recovered. Everything is here.')
      : tr(`${found} audios recuperados. Ya está todo.`, `${found} audio files recovered. Everything is here.`);
  }
  const other = different > 0
    ? tr(' Hay archivos con el mismo nombre, pero son otro audio.', ' Some files there have the same name but different audio.')
    : '';
  return found === 0
    ? tr(`En esa carpeta no está ninguno.${other}`, `None of them are in that folder.${other}`)
    : tr(
        `${found === 1 ? '1 audio recuperado' : `${found} audios recuperados`}; ${left.length === 1 ? 'falta' : 'faltan'} ${left.length}.${other}`,
        `${found} audio ${found === 1 ? 'file' : 'files'} recovered; ${left.length} still missing.${other}`,
      );
}

let searching = false;

/**
 * «Buscar carpeta…». El main copia lo que encuentra al almacén; aquí se apunta
 * cada sample a su sitio (con el bus, así que se deshace y cuenta como cambio
 * sin guardar) y se sube al motor. Una grabación conserva su ruta: el proyecto
 * no cambia, y por eso tampoco queda «sin guardar».
 */
export async function findMissingSamples(): Promise<void> {
  const api = window.orbit;
  const asked = Object.values(useMissingSamples.getState().refs);
  if (!api || asked.length === 0 || searching) return;
  const epoch = store.historyEpoch;
  const current = () => store.historyEpoch === epoch;
  const remaining = () => Object.values(useMissingSamples.getState().refs);
  searching = true;
  try {
    const result = await api.project.findAudios(asked.map(({ id, path, hash }) => ({ id, path, hash })));
    if (!current()) return;
    if (!result) {
      announce(remaining()); // cancelar no es resolver: el aviso sigue
      return;
    }
    const moved = result.found.filter((f) => store.project.samples[f.id] && store.project.samples[f.id]!.path !== f.path);
    if (moved.length > 0) {
      const commands = moved.map((f): Command => ({ type: 'patchSample', sampleId: f.id, patch: { path: f.path } }));
      store.dispatch({ type: 'batch', label: tr('Recuperar audios', 'Recover audio files'), commands });
    }
    const loaded = new Set<Id>();
    for (const { id, path } of result.found) {
      const still = () => current() && store.project.samples[id]?.path === path;
      try {
        const bytes = await readSampleBytes(path);
        if (!bytes || !still()) continue;
        await engine.loadSample(id, bytes, still);
        loaded.add(id);
      } catch {
        // No se pudo leer o decodificar: sigue contando como que falta.
      }
      if (!current()) return;
    }
    const left = remaining().filter((r) => !loaded.has(r.id));
    setMissing(left);
    if (left.length > 0) announce(left);
    toast({ text: foundNotice(loaded.size, left, result.different.length), kind: left.length === 0 ? 'success' : 'warning' });
  } catch (err) {
    if (!current()) return;
    announce(remaining());
    toast({ text: err instanceof Error ? err.message : tr('No se pudo buscar en esa carpeta.', "Couldn't search that folder."), kind: 'error' });
  } finally {
    searching = false;
  }
}
