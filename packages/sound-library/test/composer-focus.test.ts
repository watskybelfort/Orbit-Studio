/** Qué se enseña de un beat recién montado (V24-01). */

import { describe, expect, it } from 'vitest';
import { ProjectStore, createEmptyProject, type Project } from '@orbit/core';
import {
  COMPOSER_GENRES,
  composeBeat,
  focusAfterCompose,
  focusOnPart,
  planToCommands,
  type ComposeOptions,
} from '../src';

function mount(options: ComposeOptions, project: Project = createEmptyProject()) {
  const store = new ProjectStore(project);
  const plan = composeBeat(options);
  const { commands, applied } = planToCommands(store.project, plan);
  store.dispatch({ type: 'batch', commands });
  return { store, plan, applied, focus: focusAfterCompose(store.project, plan, applied)! };
}

describe('focusAfterCompose', () => {
  it('en los seis géneros y en bucle, el patrón elegido tiene notas en el canal elegido', () => {
    for (const genre of COMPOSER_GENRES) {
      for (const seed of [1, 2, 3]) {
        for (const extra of [{}, { shape: 'loop', loopBars: 8 }] as const) {
          const { store, focus, applied } = mount({ genre, seed, ...extra });
          const notes = store.project.patterns[focus.patternId]?.notes[focus.channelId] ?? [];
          expect(notes.length, `${genre} ${seed}`).toBeGreaterThan(0);
          expect(applied.parts.find((p) => p.channelId === focus.channelId)?.role, `${genre} ${seed}`).toBe('melody');
          expect(focus.startBeat).toBe(0);
        }
      }
    }
  });

  it('abre la melodía del primer hook, no la del verso, la intro ni el hook final', () => {
    const { store, plan, focus } = mount({ genre: 'trap', seed: 3 });
    const hook = plan.sections.find((s) => s.kind === 'hook')!;
    const clips = Object.values(store.project.clips).filter((c) => c.patternId === focus.patternId);
    expect(clips.some((c) => c.start < (hook.startBar + hook.bars) * 4 && c.start + c.length > hook.startBar * 4)).toBe(true);
  });

  it('sin melodía, el bajo; con solo batería, la parte con más notas', () => {
    const conBajo = mount({ genre: 'trap', seed: 1, roles: ['kick', 'snare', 'hats', 'bass'] });
    expect(conBajo.applied.parts.find((p) => p.channelId === conBajo.focus.channelId)?.role).toBe('bass');
    const bateria = mount({ genre: 'trap', seed: 1, roles: ['kick', 'snare', 'hats'] });
    expect(bateria.applied.parts.find((p) => p.channelId === bateria.focus.channelId)?.role).toBe('hats');
  });

  it('un beat detrás de otro empieza a sonar donde empieza él, también en 3/4', () => {
    const project = createEmptyProject();
    project.timeSig = { num: 3, den: 4 };
    const first = mount({ genre: 'techno', seed: 1, shape: 'loop', loopBars: 8 }, project);
    const plan = composeBeat({ genre: 'trap', seed: 1, shape: 'loop', loopBars: 4 });
    const { commands, applied } = planToCommands(first.store.project, plan);
    first.store.dispatch({ type: 'batch', commands });
    const { startBeat } = focusAfterCompose(first.store.project, plan, applied)!;
    const mine = new Set(applied.parts.map((p) => p.playlistTrackId));
    const starts = Object.values(first.store.project.clips).filter((c) => mine.has(c.playlistTrackId)).map((c) => c.start);
    expect(startBeat).toBe(Math.min(...starts));
    expect(startBeat).toBeGreaterThan(0);
  });
});

describe('focusOnPart', () => {
  it('cada parte montada se puede mirar; una que no salió, no', () => {
    const { store, plan, applied } = mount({ genre: 'reggaeton', seed: 2, roles: ['kick', 'bass', 'melody'] });
    for (const { role, channelId } of applied.parts) {
      const focus = focusOnPart(plan, applied, role)!;
      expect(focus.channelId, role).toBe(channelId);
      expect(store.project.patterns[focus.patternId]!.notes[channelId]!.length, role).toBeGreaterThan(0);
    }
    expect(focusOnPart(plan, applied, 'hats')).toBeNull();
  });
});
