/** Las fases «al azar» de Prisma salen de las notas de SU canal: lo que toquen los demás no cambia cómo suena. */

import { applyCommand, createChannel, createEmptyProject, type Note } from '@orbit/core';
import { expect, it } from 'vitest';
import { compileProject } from '../src/compile';
import { renderProject } from '../src/render/offline';

it('un canal de Prisma suena igual solo que acompañado', () => {
  const p = createEmptyProject('Fases');
  const patternId = p.patternOrder[0]!;
  const ids = (['drums', 'prisma', 'prisma'] as const).map((kind, i) => {
    const channel = { ...createChannel(kind, i, `C${i}`), mixerTrack: i + 1 };
    applyCommand(p, { type: 'addChannel', channel });
    const notes: Note[] = [0, 0.5, 1, 1.5].map((start) => ({ id: `${i}${start}`, start, duration: 0.4, key: 48 + i * 5, velocity: 0.9, pan: 0, slide: false }));
    applyCommand(p, { type: 'addNotes', patternId, channelId: channel.id, notes });
    return channel.id;
  });
  /** Lo que sale con estos canales sonando, y los demás callados. */
  const heard = (...on: number[]): Float32Array => {
    const c = compileProject(p, { mode: 'pattern', patternId });
    c.channels.forEach((ch) => { if (!on.some((i) => ids[i] === ch.id)) ch.audible = false; });
    return renderProject(c, { sampleRate: 22050, tailSeconds: 0.2 }).left;
  };
  const all = heard(0, 1, 2);
  const parts = [heard(0), heard(1), heard(2)];
  let worst = 0;
  for (let i = 0; i < all.length; i++) worst = Math.max(worst, Math.abs(all[i]! - parts[0]![i]! - parts[1]![i]! - parts[2]![i]!));
  expect(Math.max(...parts[2]!)).toBeGreaterThan(0.01);
  expect(worst).toBeLessThan(1e-5);
});
