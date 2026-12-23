/** Poner o quitar la tonalidad del tema: la barra y el Piano Roll hacen lo mismo. */

import { projectKeyLabel, tr, type ProjectKey } from '@orbit/core';
import { store } from './app';

export function setProjectKey(key: ProjectKey | null): void {
  const label = key ? tr(`Tonalidad: ${projectKeyLabel(key)}`, `Key: ${projectKeyLabel(key)}`) : tr('Quitar la tonalidad', 'Clear the key');
  store.dispatch({ type: 'setProjectKey', key }, { label });
}
