/**
 * El proyecto para una pantalla que solo mira algunas partes (REN-02).
 *
 * `useProject()` repinta con cada comando: mover un fader repintaba el rack, el Piano
 * Roll y la Playlist enteros. Con `useProjectParts` cada una dice qué lee
 * (`core/src/touched.ts` tiene la lista) y solo se entera de eso.
 *
 * El peligro es leer algo que no se pidió: se queda viejo y nada falla. En desarrollo,
 * leer un campo que no se pidió avisa por la consola una vez.
 */

import { useMemo, useSyncExternalStore } from 'react';
import type { Project, ProjectStore } from '@orbit/core';
import { store } from './app';

/** Con cuáles de esas partes se puede leer cada campo. Los que no salen, con cualquiera: crear y borrar avisa a todos. */
const NEEDS: Partial<Record<keyof Project, readonly string[]>> = {
  tempo: ['song'], swing: ['song'], timeSig: ['song'], key: ['song'], meta: ['song'],
  channels: ['channel'], mixer: ['mixer'], patterns: ['pattern', 'notes'],
  channelGroups: ['structure'], arrangements: ['structure'], activeArrangementId: ['structure'], inputRoutes: ['structure'],
  clips: ['clips'], playlistTracks: ['tracks'], sections: ['marks'], markers: ['marks'], lfos: ['lfos'],
  samples: ['samples'], transcripts: ['samples'], vocalTunes: ['voice'],
};

/** ¿Quien pidió `parts` se entera si cambia `field`? */
export function covers(parts: readonly string[], field: keyof Project): boolean {
  const needs = NEEDS[field];
  // `channels`, `channels:shape` y `channel:<id>` empiezan igual.
  return !needs || parts.some((part) => needs.some((need) => part.startsWith(need)));
}

const warned = new Set<string>();

/** Una copia que avisa al leer lo que no se pidió. Con `get` y no con un Proxy: se puede clonar. */
export function watched(project: Project, parts: readonly string[], who: string, warn: (text: string) => void): Project {
  const out = {} as Project;
  for (const field of Object.keys(project) as (keyof Project)[]) {
    const value = project[field];
    Object.defineProperty(out, field, {
      enumerable: true,
      configurable: true,
      get: () => {
        const id = `${who}.${field}`;
        if (!covers(parts, field) && !warned.has(id)) {
          warned.add(id);
          warn(`[orbit] ${who} lee project.${field} sin pedirlo: no se entera cuando cambia (useProjectParts)`);
        }
        return value;
      },
    });
  }
  return out;
}

const DEV = (import.meta as { env?: { DEV?: boolean } }).env?.DEV === true;

/**
 * Qué se está viendo: las partes y cuántas veces se tocaron. Con la cuenta sola, pedir una
 * parte menos a la vez que cambia otra podía dar el mismo número, y React dejaba lo de antes:
 * deshacer una automatización dejaba su curva en el editor.
 */
export const partsVersion = (from: Pick<ProjectStore, 'versionOf'>, parts: readonly string[]): string =>
  `${from.versionOf(parts)} ${parts.join(' ')}`;

/** `who`: el nombre de la pantalla, para el aviso. `parts` puede cambiar de un pintado a otro. */
export function useProjectParts(who: string, parts: readonly string[]): Project {
  // En texto: la lista se escribe en el sitio y es otra en cada pintado.
  const list = parts.join(' ');
  const version = useSyncExternalStore(store.subscribe, () => partsVersion(store, parts));
  return useMemo(() => {
    void version;
    return DEV ? watched(store.project, list.split(' '), who, console.warn) : { ...store.project };
  }, [version, list, who]);
}
