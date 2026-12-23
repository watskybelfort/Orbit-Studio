/**
 * Alguien de la sala con una versión anterior de Orbit y un proyecto que lleva
 * efectos que esa versión no conoce.
 *
 * Los guarda bien y la sala no se rompe, pero si esa persona ABRE uno, su app se
 * queda en blanco. Desde aquí no se puede arreglar —su versión ya está
 * publicada— ni debe impedir nada: se avisa a quien sí puede decírselo.
 *
 * Puro: `test/older-peers.test.ts`.
 */

import { effectLabel, effectVersion, tr, type Project } from '@orbit/core';

/** Los efectos del proyecto que una sala de esa versión no conoce, por su nombre y sin repetir. */
export function newerEffects(project: Project, version: number): string[] {
  const chains = [
    ...project.mixer.flatMap((track) => [track.slots, track.inputSlots ?? []]),
    ...Object.values(project.channels).map((channel) => channel.fx ?? []),
  ];
  const kinds = new Set(chains.flat().flatMap((slot) => (slot && effectVersion(slot.kind) > version ? [slot.kind] : [])));
  return [...kinds].map(effectLabel);
}

const list = (names: readonly string[], join: string): string =>
  names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} ${join} ${names.at(-1)}`;

/**
 * El aviso, o null si no hay nada que avisar. `told` recuerda de quién se ha
 * avisado ya en esta sala: por su nombre, que es lo que sigue igual cuando se
 * le corta la conexión y vuelve.
 */
export function olderPeersNotice(
  project: Project,
  peers: readonly { user: { name: string }; isSelf: boolean; outdated?: boolean }[],
  version: number,
  told: Set<string>,
): string | null {
  const people = [...new Set(peers.filter((p) => p.outdated && !p.isSelf).map((p) => p.user.name))].filter((name) => !told.has(name));
  if (people.length === 0) return null;
  const effects = newerEffects(project, version);
  if (effects.length === 0) return null;
  for (const name of people) told.add(name);
  const one = people.length === 1;
  const who = [list(people, 'y'), list(people, 'and')] as const;
  const what = [list(effects.map((name) => `«${name}»`), 'y'), list(effects.map((name) => `“${name}”`), 'and')] as const;
  return tr(
    `${who[0]} ${one ? 'tiene' : 'tienen'} una versión anterior de Orbit y este proyecto lleva ${what[0]}. Si ${one ? 'abre' : 'abren'} ${effects.length === 1 ? 'ese efecto' : 'uno de esos efectos'}, su app se quedará en blanco. ${one ? 'Dile' : 'Diles'} que ${one ? 'actualice' : 'actualicen'} Orbit, o que no ${effects.length === 1 ? 'lo' : 'los'} ${one ? 'toque' : 'toquen'}.`,
    `${who[1]} ${one ? 'has' : 'have'} an older version of Orbit and this project uses ${what[1]}. If they open ${effects.length === 1 ? 'that effect' : 'one of those effects'}, their app will go blank. Tell them to update Orbit, or to leave ${effects.length === 1 ? 'it' : 'them'} alone.`,
  );
}
