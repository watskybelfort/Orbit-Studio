import { expect, it } from 'vitest';
import { applyCommand, createChannel, createEmptyProject, repeatHits, type Note } from '@orbit/core';
import { compileProject } from '../src/compile';
import { renderProject } from '../src/render/offline';

const note = (id: string, start: number, duration: number, extra: Partial<Note> = {}): Note => ({
  id, start, duration, key: 42, velocity: 0.8, pan: 0, slide: false, ...extra,
});

function song(notes: Note[], swing = 0) {
  const project = createEmptyProject();
  const channel = createChannel('drums', 0);
  const patternId = project.patternOrder[0]!;
  applyCommand(project, { type: 'addChannel', channel });
  applyCommand(project, { type: 'addNotes', patternId, channelId: channel.id, notes });
  applyCommand(project, { type: 'setSwing', swing });
  return { project, patternId };
}
const compiled = (s: ReturnType<typeof song>) => compileProject(s.project, { mode: 'pattern', patternId: s.patternId });

it('un redoble suena byte a byte como sus golpes escritos a mano', () => {
  const roll = note('a', 0, 0.5, { repeat: { hits: 3, ramp: 1, pitch: 4 } });
  const wav = (notes: Note[]) => renderProject(compiled(song(notes)), { sampleRate: 22050, tailSeconds: 0, endBeat: 2 }).left;
  const a = wav([roll]);
  expect(a.some((v) => Math.abs(v) > 0.01)).toBe(true);
  expect(a).toEqual(wav(repeatHits(roll, []).map((n, i) => ({ ...n, id: `h${i}` }))));
});

it('se abre después del swing: arranca donde suena su paso y va recto desde ahí', () => {
  const c = compiled(song([note('a', 0.25, 0.25, { repeat: { hits: 4 } }), note('b', 0.5, 0.25)], 0.5));
  // El paso impar cae 1/16 de beat tarde; el golpe que pisaría al siguiente paso no suena.
  expect(c.events.map((e) => e.start)).toEqual([0.3125, 0.375, 0.4375, 0.5]);
});

it('un clip recortado se queda con los golpes que caben', () => {
  const s = song([note('a', 0, 1, { repeat: { hits: 4 } })]);
  const [trackId] = Object.keys(s.project.playlistTracks);
  applyCommand(s.project, {
    type: 'addClips',
    clips: [{ id: 'k', kind: 'pattern', playlistTrackId: trackId!, start: 8, length: 0.5, muted: false, patternId: s.patternId, patternOffset: 0.25 }],
  });
  const events = compileProject(s.project, { mode: 'song' }).events;
  expect(events.map((e) => [e.start, e.duration])).toEqual([[8, 0.25], [8.25, 0.25]]);
});
