/**
 * En qué nota escribe un paso del rack. Un 808 nuevo, en la tónica del tema: en Do
 * desafinaba con todo lo demás. Uno que ya tiene pasos sigue en la nota de los
 * suyos, y uno con notas pero sin pasos, en Do como siempre.
 */

import { keyNearMiddle, type Channel, type Project } from '@orbit/core';
import { rootOfEntry } from '../../browser/sound-playing';
import { defaultKey, isMelodic } from './steps';

/** Un 808 que sigue la tecla y del que se sabe la nota: si no se sabe, subirlo a la tónica lo desafina. */
function isTuned808(project: Project, channel: Channel): boolean {
  if (channel.instrumentPluginId !== undefined) return false;
  if (channel.kind === 'sub808') return true;
  if (channel.kind === 'nova') return channel.novaPreset?.includes('808') === true;
  if (channel.kind === 'prisma') return channel.prismaPreset?.includes('808') === true;
  const { voiceMode, keytrack, root } = channel.params;
  if (channel.kind !== 'sampler' || voiceMode !== 1 || keytrack === 0 || channel.keymap?.length) return false;
  if (root !== undefined && root !== 60) return true;
  // En el do central: o está grabado en Do, o nadie dijo su nota.
  const sample = channel.sampleId ? project.samples[channel.sampleId] : undefined;
  return sample !== undefined && (sample.path.startsWith('factory:') || rootOfEntry({ id: 'user:', name: sample.name, category: '808s', durationSec: 0 }) !== null);
}

export function stepKey(project: Project, channel: Channel): number {
  const base = defaultKey(channel.kind);
  if (!isTuned808(project, channel)) return base;
  const notes = Object.values(project.patterns).flatMap((p) => p.notes[channel.id] ?? []);
  if (notes.length === 0) return project.key ? keyNearMiddle(project.key.root) : base;
  const times = new Map<number, number>();
  for (const n of notes) if (!isMelodic(n)) times.set(n.key, (times.get(n.key) ?? 0) + 1);
  return [...times].sort((a, b) => b[1] - a[1])[0]?.[0] ?? base;
}
