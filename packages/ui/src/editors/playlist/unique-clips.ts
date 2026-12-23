/** «Hacer único» sobre los clips elegidos (`uniquePatternCommands` de core). */

import { patternInUse, tr, uniquePatternCommands, type Id } from '@orbit/core';
import { localizedDefaultName } from '../../i18n/default-names';
import { setActivePattern, store } from '../../state/app';
import { notifyBanner } from '../../state/bounce';
import { useUiStore } from '../../state/ui';

export function makeClipsUnique(clipIds: readonly Id[]): void {
  const plan = uniquePatternCommands(store.project, clipIds);
  if (!plan) {
    notifyBanner(clipIds.some((id) => store.project.clips[id]?.kind === 'pattern')
      ? tr('Ya es único: ningún otro clip usa ese patrón.', 'Already unique: no other clip uses that pattern.')
      : tr('Elige un clip de patrón. Los de audio y automatización ya van cada uno por su cuenta.', 'Pick a pattern clip. Audio and automation clips are already independent.'));
    return;
  }
  const { commands, copies } = plan;
  const [first] = [...copies.keys()];
  const name = localizedDefaultName(store.project.patterns[first!]!.name);
  const label = copies.size === 1
    ? tr(`Hacer único «${name}»`, `Make “${name}” unique`)
    : tr(`Hacer únicos ${copies.size} patrones`, `Make ${copies.size} patterns unique`);
  const current = patternInUse(store.project, useUiStore.getState().activePatternId);
  store.dispatch({ type: 'batch', label, commands }, { label });
  // Lo siguiente es cambiarle algo: el rack y el Piano Roll pasan a la copia.
  const next = copies.get(current!) ?? (copies.size === 1 ? copies.get(first!) : undefined);
  if (next) setActivePattern(next);
}
