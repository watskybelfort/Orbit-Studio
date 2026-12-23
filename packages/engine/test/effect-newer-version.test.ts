/**
 * Un efecto de una versión más nueva deja pasar el audio (DSP-29): el proyecto
 * suena igual que si ese hueco estuviera vacío, en las dos cadenas que se
 * reproducen, y con la mezcla a medias no se pierde nivel.
 */

import { describe, expect, it } from 'vitest';
import {
  applyCommand,
  createChannel,
  createEmptyProject,
  newId,
  type EffectKind,
  type EffectSlot,
  type Project,
} from '@orbit/core';
import { compileProject } from '../src/compile';
import { renderProject } from '../src/render/offline';

function beat(slot: EffectSlot | null): Project {
  const project = createEmptyProject('Mañana');
  const channel = createChannel('synth', 0, 'Acordes');
  channel.mixerTrack = 2;
  applyCommand(project, { type: 'addChannel', channel });
  applyCommand(project, {
    type: 'addNotes',
    patternId: project.patternOrder[0]!,
    channelId: channel.id,
    notes: [57, 60, 64].map((key) => ({ id: newId(), start: 0, duration: 2, key, velocity: 0.8, pan: 0, slide: false })),
  });
  if (slot) {
    applyCommand(project, { type: 'setEffect', trackIndex: 2, slotIndex: 1, slot });
    applyCommand(project, { type: 'setChannelEffect', channelId: channel.id, slotIndex: 0, slot: { ...slot, id: 'otro' } });
  }
  return project;
}

const render = (project: Project) =>
  renderProject(compileProject(project, { mode: 'pattern', patternId: project.patternOrder[0]! }), { tailSeconds: 0.2 });

const peak = (xs: Float32Array): number => xs.reduce((max, v) => Math.max(max, Math.abs(v)), 0);

describe('un efecto que el motor no conoce', () => {
  it('deja pasar el audio, también con la mezcla a medias', () => {
    const clean = render(beat(null));
    expect(peak(clean.left)).toBeGreaterThan(0.01);
    for (const mix of [1, 0.4]) {
      const future = render(beat({ id: 'raro', kind: 'multibanda-2028' as EffectKind, enabled: true, mix, params: { cruce: 180 } }));
      expect(future.left.length).toBe(clean.left.length);
      // Un canal con cadena suma por otro camino que uno sin ella: lo que queda
      // es el redondeo de esa suma, a más de 120 dB por debajo de la nota.
      expect(peak(future.left.map((v, i) => v - clean.left[i]!))).toBeLessThan(peak(clean.left) * 1e-6);
      expect(peak(future.right.map((v, i) => v - clean.right[i]!))).toBeLessThan(peak(clean.right) * 1e-6);
    }
  });
});
