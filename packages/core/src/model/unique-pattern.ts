/**
 * «Hacer único»: los clips elegidos dejan de compartir patrón con los demás, para
 * cambiarles un golpe sin tocar el resto de la canción.
 *
 * Los que compartían patrón entre sí lo siguen compartiendo: elegir los dos clips
 * del segundo estribillo da una copia para los dos, y no dos copias iguales.
 */

import type { Command } from '../commands';
import { newId } from '../ids';
import type { Id, Pattern, Project } from './types';

/** El mismo patrón con otro nombre, y sus notas con id nuevo. */
export function copyPattern(pattern: Pattern, name: string): Pattern {
  const notes = Object.entries(pattern.notes).map(([channelId, list]) => [channelId, list.map((n) => ({ ...n, id: newId() }))]);
  return { ...pattern, id: newId(), name, notes: Object.fromEntries(notes) as Pattern['notes'] };
}

/** «Verso» → «Verso (2)» → «Verso (3)», como las copias de un archivo. */
function numbered(name: string, taken: ReadonlySet<string>): string {
  const base = name.replace(/ \(\d+\)$/, '');
  for (let n = 2; ; n++) {
    const next = `${base} (${n})`;
    if (!taken.has(next)) return next;
  }
}

/**
 * Las órdenes, y qué copia le toca a cada patrón. Null si ninguno de esos clips
 * comparte patrón con otro clip, de este arreglo o de cualquiera.
 */
export function uniquePatternCommands(
  project: Project,
  clipIds: Iterable<Id>,
): { commands: Command[]; copies: ReadonlyMap<Id, Id> } | null {
  const chosen = new Set(clipIds);
  const clips = Object.values(project.clips);
  const shared = new Set(clips.filter((c) => !chosen.has(c.id)).map((c) => c.patternId));

  const names = new Set(Object.values(project.patterns).map((p) => p.name));
  const order = [...project.patternOrder];
  const copies = new Map<Id, Id>();
  const commands: Command[] = [];
  const patches: { id: Id; patternId: Id }[] = [];
  for (const clip of clips) {
    const source = clip.patternId === undefined ? undefined : project.patterns[clip.patternId];
    if (!source || !chosen.has(clip.id) || !shared.has(source.id)) continue;
    let copy = copies.get(source.id);
    if (copy === undefined) {
      const pattern = copyPattern(source, numbered(source.name, names));
      const index = order.indexOf(source.id) + 1;
      order.splice(index, 0, pattern.id);
      names.add(pattern.name);
      copies.set(source.id, (copy = pattern.id));
      commands.push({ type: 'addPattern', pattern, index });
    }
    patches.push({ id: clip.id, patternId: copy });
  }
  return patches.length === 0 ? null : { commands: [...commands, { type: 'patchClips', patches }], copies };
}
