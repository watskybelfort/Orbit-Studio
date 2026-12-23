/**
 * Los preajustes de efecto que guarda cada uno. Van en los ajustes de la app, como las
 * plantillas y los favoritos; fuera de Electron, en `localStorage`.
 *
 * Aquí la lista y su disco. Qué dice uno y cómo se pone, en core (`effect-preset-apply.ts`).
 */

import { newId, presetFits, presetFromSlot, readEffectPreset, tr, type EffectSlot, type UserEffectPreset } from '@orbit/core';
import { create } from 'zustand';

const SETTINGS_KEY = 'effectPresets';
const LS_KEY = 'orbit.effectPresets';
/** Con más, el archivo de ajustes entero se haría lento de escribir. */
export const MAX_USER_PRESETS = 1000;

export const useUserPresets = create<{ presets: readonly UserEffectPreset[] }>(() => ({ presets: [] }));

/** Lo de disco, sin lo que no se entiende ni lo repetido. */
export function readUserPresets(raw: unknown): UserEffectPreset[] {
  const seen = new Set<string>();
  return (Array.isArray(raw) ? raw : []).slice(0, MAX_USER_PRESETS).flatMap((entry) => {
    const preset = readEffectPreset(entry);
    if (!preset || seen.has(preset.id)) return [];
    seen.add(preset.id);
    return [preset];
  });
}

function readLocal(): unknown {
  try {
    return JSON.parse(globalThis.localStorage?.getItem(LS_KEY) ?? '[]');
  } catch {
    return [];
  }
}

function writeLocal(presets: readonly UserEffectPreset[]): void {
  try {
    globalThis.localStorage?.setItem(LS_KEY, JSON.stringify(presets));
  } catch {
    // Sin sitio o bloqueado: se quedan en memoria.
  }
}

let loading: Promise<void> | null = null;

/** Se llama al arrancar, y antes de guardar: escribir sin haber leído borraría los que ya había. */
export function loadUserPresets(): Promise<void> {
  loading ??= (async () => {
    let raw: unknown;
    try {
      const settings = await window.orbit?.settings.get();
      raw = settings ? settings[SETTINGS_KEY] : readLocal();
    } catch {
      raw = readLocal();
    }
    useUserPresets.setState({ presets: readUserPresets(raw) });
  })();
  return loading;
}

async function change(next: (presets: readonly UserEffectPreset[]) => readonly UserEffectPreset[]): Promise<void> {
  await loadUserPresets();
  const presets = next(useUserPresets.getState().presets);
  useUserPresets.setState({ presets });
  const api = window.orbit;
  if (api) await api.settings.set({ [SETTINGS_KEY]: presets }).catch(() => writeLocal(presets));
  else writeLocal(presets);
}

const plain = (name: string): string => name.trim().replace(/\s+/g, ' ').toLocaleLowerCase();

/** El que ya se llama así, para ese efecto. */
export const namesake = (presets: readonly UserEffectPreset[], slot: EffectSlot, name: string): UserEffectPreset | undefined =>
  presets.find((preset) => presetFits(preset, slot) && plain(preset.name) === plain(name));

/** Guarda los ajustes de ese efecto. Con el nombre de otro suyo, lo cambia por este. */
export async function saveUserPreset(slot: EffectSlot, name: string): Promise<UserEffectPreset> {
  const made = presetFromSlot(slot, name);
  let saved = made;
  await change((presets) => {
    const old = namesake(presets, slot, name);
    if (!old) {
      if (presets.length >= MAX_USER_PRESETS) throw new Error(tr(`Caben ${MAX_USER_PRESETS} preajustes tuyos: borra alguno antes.`, `There is room for ${MAX_USER_PRESETS} presets of yours: delete one first.`));
      return [...presets, made];
    }
    saved = { ...made, id: old.id };
    return presets.map((preset) => (preset === old ? saved : preset));
  });
  return saved;
}

/** Lo borra y devuelve cómo recuperarlo, en su sitio. */
export async function deleteUserPreset(id: string): Promise<() => Promise<void>> {
  let at = -1;
  let gone: UserEffectPreset | undefined;
  await change((presets) => {
    at = presets.findIndex((preset) => preset.id === id);
    gone = presets[at];
    return presets.filter((preset) => preset.id !== id);
  });
  return async () => {
    const back = gone;
    if (!back) return;
    await change((presets) => {
      const taken = presets.some((preset) => preset.id === back.id);
      return [...presets.slice(0, at), taken ? { ...back, id: newId() } : back, ...presets.slice(at)];
    });
  };
}
