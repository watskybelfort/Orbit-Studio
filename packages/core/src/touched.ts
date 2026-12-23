/**
 * Qué partes del proyecto toca un comando, para repintar solo lo que cambió (REN-02).
 *
 * No es otra tabla: sale de los campos de `command-writes.ts`. Ante la duda —crear,
 * borrar, reordenar o un comando que aún no se sabe qué escribe— es `all`.
 *
 * Las partes:
 * - `song`: tempo, compás, swing, tonalidad y ficha.
 * - `channels`, `channel:<id>`: algo de un canal. `channels:shape`: algo que no es su
 *   volumen, su pan ni lo de dentro de su sonido o de sus efectos.
 * - `mixer`, `mixer:<n>`, `mixer:shape`: lo mismo, de las pistas del mixer.
 * - `patterns`, `pattern:<id>`: algo de un patrón. `patterns:shape`: algo que no son sus
 *   notas. `notes:<patrón>:<canal>`: las de un canal.
 * - `clips`, `tracks` (las de la Playlist), `marks` (secciones y marcadores), `lfos`,
 *   `samples` (con sus letras), `voice` (afinaciones).
 * - `structure`: carpetas, versiones del arreglo y entradas.
 */

import { commandWrites, pathParts } from './command-writes';
import type { Command } from './commands';
import type { Project } from './model/types';

export type Touched = ReadonlySet<string> | 'all';

/** Lo que se mueve con una perilla o un fader. */
const HOT: ReadonlySet<string> = new Set([
  'volume', 'pan', 'params', 'fx',
  'slots', 'inputSlots', 'sends', 'stereoWidth', 'eqLow', 'eqMid', 'eqHigh',
]);

/** Los campos sueltos del proyecto y sus colecciones, con la parte a la que van. */
const PARTS: Readonly<Record<string, string>> = {
  tempo: 'song', swing: 'song', timeSig: 'song', key: 'song', meta: 'song',
  channelGroups: 'structure', arrangements: 'structure', activeArrangementId: 'structure', inputRoutes: 'structure',
  clips: 'clips', playlistTracks: 'tracks', sections: 'marks', markers: 'marks', lfos: 'lfos',
  samples: 'samples', transcripts: 'samples', vocalTunes: 'voice',
};

/** Apunta las partes de un campo. false = no se sabe cuáles son. */
function addParts(out: Set<string>, path: string): boolean {
  const parts = pathParts(path);
  const [root, id, field] = parts[0] === '' ? parts.slice(1) : parts;
  if (root === undefined) return false;
  if (root === 'channels' || root === 'mixer') {
    out.add(root);
    // Los cables son de toda la mesa.
    if (id === 'cables' || id === undefined || field === undefined) {
      out.add(`${root}:shape`);
      return id === 'cables';
    }
    out.add(`${root === 'channels' ? 'channel' : 'mixer'}:${id}`);
    // Dentro de una cadena, cambiar un efecto por otro sí cambia de qué se habla.
    const chain = field === 'fx' || field === 'slots' || field === 'inputSlots';
    if (!HOT.has(field) || (chain && (parts.length === 3 || parts[3] === ''))) out.add(`${root}:shape`);
    return true;
  }
  if (root === 'patterns' && id !== undefined) {
    out.add(root).add(`pattern:${id}`).add(field === 'notes' ? `notes:${id}:${parts[3]}` : 'patterns:shape');
    return true;
  }
  // En qué cadena vive un efecto: la cadena sale aparte.
  if (root === 'effects') return true;
  const part = Object.hasOwn(PARTS, root) ? PARTS[root] : undefined;
  if (part !== undefined) out.add(part);
  return part !== undefined;
}

/** Las partes que toca `cmd`. Da lo mismo preguntarlo antes o después de aplicarlo. */
export function touchedBy(project: Project, cmd: Command): Touched {
  const out = new Set<string>();
  const add = (sub: Command): boolean => {
    if (sub.type === 'batch') return sub.commands.every(add);
    // Mil notas o mil clips en un gesto: todas van al mismo sitio.
    if (sub.type === 'patchNotes') {
      out.add('patterns').add(`pattern:${sub.patternId}`).add(`notes:${sub.patternId}:${sub.channelId}`);
      return true;
    }
    if (sub.type === 'patchClips') {
      out.add('clips');
      return true;
    }
    return commandWrites(project, sub)?.every((w) => addParts(out, w.path)) ?? false;
  };
  return add(cmd) ? out : 'all';
}
