/**
 * Lo que un comando dice que toca contra lo que de verdad cambia (REN-02). Si falta una
 * parte, hay una pantalla que no se entera: se queda vieja y nada falla.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import {
  applyCommand, COMMAND_TYPES, createChannel, createEmptyProject, defaultEffectParams, ProjectStore, setsValues, touchedBy,
  type Command, type EffectKind, type EffectSlot, type Id, type Project,
} from '../src/index';

const slot = (id: string, kind: EffectKind = 'eq'): EffectSlot => ({ id, kind, enabled: true, mix: 1, params: defaultEffectParams(kind) });

let store: ProjectStore;
let pattern: Id;
let track: Id;

beforeEach(() => {
  store = new ProjectStore(createEmptyProject());
  const p = store.project;
  pattern = p.patternOrder[0]!;
  track = Object.keys(p.playlistTracks)[0]!;
  const run = (cmd: Command) => store.dispatch(cmd);
  run({ type: 'addChannel', channel: { ...createChannel('drums', 0, 'Uno'), id: 'a' } });
  run({ type: 'addChannel', channel: { ...createChannel('synth', 1, 'Dos'), id: 'b' } });
  run({ type: 'addChannelGroup', group: { id: 'g', name: 'G', color: '#123456', collapsed: false } });
  run({ type: 'addNotes', patternId: pattern, channelId: 'a', notes: [{ id: 'n', start: 0, duration: 1, key: 60, velocity: 0.8, pan: 0, slide: false }] });
  run({ type: 'addClips', clips: [{ id: 'k', kind: 'pattern', patternId: pattern, playlistTrackId: track, start: 0, length: 4, muted: false }] });
  run({ type: 'addSections', sections: [{ id: 's', arrangementId: p.activeArrangementId, name: 'S', start: 0, length: 4, color: '#123456' }] });
  run({ type: 'addMarker', marker: { id: 'm', name: 'M', time: 0, color: '#123456' } });
  run({ type: 'registerSample', sample: { id: 'w', name: 'w', path: 'w.wav', hash: 'h', duration: 1 } });
  run({ type: 'setChannelEffect', channelId: 'a', slotIndex: 0, slot: slot('fa') });
  run({ type: 'setChannelEffect', channelId: 'a', slotIndex: 1, slot: slot('fb', 'delay') });
  run({ type: 'setEffect', trackIndex: 1, slotIndex: 0, slot: slot('ma') });
  run({ type: 'setEffect', trackIndex: 1, slotIndex: 1, slot: slot('mb', 'delay') });
  run({ type: 'setInputEffect', trackIndex: 1, slotIndex: 0, slot: slot('ia') });
  run({ type: 'setSend', trackIndex: 1, target: 2, level: 0.5 });
});

/** Uno o varios ejemplos de cada comando que se sabe qué escribe. */
const examples = (): Command[] => [
  { type: 'setTempo', tempo: 99 },
  { type: 'setSwing', swing: 0.4 },
  { type: 'setTimeSig', timeSig: { num: 3, den: 4 } },
  { type: 'setMeta', patch: { title: 'Otro' } as never },
  { type: 'patchChannel', channelId: 'a', patch: { volume: 0.3 } },
  { type: 'patchChannel', channelId: 'a', patch: { mute: true, name: 'Nuevo' } },
  { type: 'patchChannel', channelId: 'b', patch: { groupId: 'g' } },
  { type: 'setChannelParam', channelId: 'b', key: 'cutoff', value: 0.31 },
  { type: 'patchChannelGroup', groupId: 'g', patch: { collapsed: true } },
  { type: 'setChannelEffect', channelId: 'a', slotIndex: 0, slot: slot('nuevo', 'reverb') },
  { type: 'setChannelEffect', channelId: 'b', slotIndex: 0, slot: slot('primero', 'reverb') },
  { type: 'patchChannelEffect', channelId: 'a', slotIndex: 0, slotId: 'fa', patch: { enabled: false } },
  { type: 'setChannelEffectParam', channelId: 'a', slotIndex: 1, slotId: 'fb', key: 'mix', value: 0.2 },
  { type: 'patchPattern', patternId: pattern, patch: { length: 8 } },
  { type: 'addNotes', patternId: pattern, channelId: 'b', notes: [{ id: 'n2', start: 0, duration: 1, key: 60, velocity: 0.8, pan: 0, slide: false }] },
  { type: 'removeNotes', patternId: pattern, channelId: 'a', noteIds: ['n'] },
  { type: 'restoreNotes', patternId: pattern, channelId: 'b', notes: [{ id: 'n3', start: 0, duration: 1, key: 60, velocity: 0.8, pan: 0, slide: false }] },
  { type: 'patchNotes', patternId: pattern, channelId: 'a', patches: [{ id: 'n', start: 2 }] },
  { type: 'patchPlaylistTrack', trackId: track, patch: { muted: true } as never },
  { type: 'patchClips', patches: [{ id: 'k', start: 8 }] },
  { type: 'patchArrangement', arrangementId: store.project.activeArrangementId, patch: { name: 'Otro' } },
  { type: 'patchSections', patches: [{ id: 's', name: 'T' }] },
  { type: 'patchMarker', markerId: 'm', patch: { name: 'N' } },
  { type: 'patchMixerTrack', trackIndex: 3, patch: { volume: 0.2 } },
  { type: 'patchMixerTrack', trackIndex: 3, patch: { name: 'Voz', routeTo: 5 } },
  { type: 'setSend', trackIndex: 1, target: 2, level: 0.1 },
  { type: 'setSend', trackIndex: 4, target: 2, level: 0.1 },
  { type: 'patchSend', trackIndex: 1, target: 2, patch: { mute: true } },
  { type: 'setEffect', trackIndex: 1, slotIndex: 0, slot: null },
  { type: 'patchEffect', trackIndex: 1, slotIndex: 0, slotId: 'ma', patch: { enabled: false } },
  { type: 'setEffectParam', trackIndex: 1, slotIndex: 1, slotId: 'mb', key: 'mix', value: 0.2 },
  { type: 'setInputEffect', trackIndex: 1, slotIndex: 0, slot: slot('otro', 'delay') },
  { type: 'patchInputEffect', trackIndex: 1, slotIndex: 0, slotId: 'ia', patch: { enabled: false } },
  { type: 'setInputEffectParam', trackIndex: 1, slotIndex: 0, slotId: 'ia', key: 'low', value: 0.2 },
  { type: 'moveEffect', slotId: 'ma', at: { chain: 'insert', trackIndex: 1 }, from: 0, to: 1 },
  { type: 'moveEffect', slotId: 'ma', at: { chain: 'insert', trackIndex: 1 }, into: { chain: 'channel', channelId: 'b' }, from: 0, to: 0 },
  { type: 'patchSample', sampleId: 'w', patch: { name: 'v' } },
];

/** Los que se saben pero no caben en el proyecto de arriba sin media docena de piezas más. */
const UNSEEN = ['patchLfo', 'patchInputRoute', 'setTranscript', 'patchTunedNote', 'setActiveArrangement'];

const HOT = new Set(['volume', 'pan', 'params', 'fx', 'slots', 'inputSlots', 'sends', 'stereoWidth', 'eqLow', 'eqMid', 'eqHigh']);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const who = (list: unknown) => (list as (EffectSlot | null)[] | undefined)?.map((s) => s && [s.id, s.kind]);

/** Las partes que cambiaron de verdad, mirando los dos proyectos. */
function changed(before: Project, after: Project): string[] {
  const out = new Set<string>();
  const each = (a: object, b: object, seen: (key: string, was: Record<string, unknown>, is: Record<string, unknown>) => void) => {
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const was = (a as Record<string, Record<string, unknown>>)[key] ?? {};
      const is = (b as Record<string, Record<string, unknown>>)[key] ?? {};
      if (!same(was, is)) seen(key, was, is);
    }
  };
  for (const [root, one] of [['channels', 'channel'], ['mixer', 'mixer']] as const) {
    each(before[root], after[root], (id, was, is) => {
      out.add(root).add(`${one}:${id}`);
      each(was, is, (field) => {
        if (!HOT.has(field) || (/fx|lots/.test(field) && !same(who(was[field]), who(is[field])))) out.add(`${root}:shape`);
      });
    });
  }
  each(before.patterns, after.patterns, (id, was, is) => {
    out.add('patterns').add(`pattern:${id}`);
    each(was, is, (field) => { if (field !== 'notes') out.add('patterns:shape'); });
    each(was['notes'] as object, is['notes'] as object, (channel) => out.add(`notes:${id}:${channel}`));
  });
  const rest: Record<string, readonly (keyof Project)[]> = {
    song: ['tempo', 'swing', 'timeSig', 'key', 'meta'],
    clips: ['clips'], tracks: ['playlistTracks'], marks: ['sections', 'markers'], lfos: ['lfos'],
    samples: ['samples', 'transcripts'], voice: ['vocalTunes', 'printedTakes' as keyof Project],
    structure: [
      'channelOrder', 'patternOrder', 'channelGroups', 'channelGroupOrder', 'arrangements', 'arrangementOrder', 'activeArrangementId',
      'inputRoutes', 'inputRouteOrder', 'prompterTrackId', 'layouts',
    ],
  };
  for (const [part, fields] of Object.entries(rest)) if (fields.some((f) => !same(before[f], after[f]))) out.add(part);
  return [...out];
}

describe('lo que toca cada comando', () => {
  it('hay un ejemplo de cada comando que se sabe qué escribe', () => {
    const seen = new Set<string>([...examples().map((c) => c.type), ...UNSEEN]);
    expect([...COMMAND_TYPES].filter((type) => setsValues(type) && !seen.has(type))).toEqual([]);
  });

  it('declara todo lo que cambia, al hacerlo y al deshacerlo', () => {
    for (const cmd of examples()) {
      const project = structuredClone(store.project);
      const told = touchedBy(project, cmd);
      const inverse = applyCommand(project, structuredClone(cmd));
      const name = JSON.stringify(cmd).slice(0, 90);
      expect(told, name).not.toBe('all');
      const parts = changed(store.project, project);
      expect(parts.length, `${name} no cambia nada: el ejemplo no vale`).toBeGreaterThan(0);
      expect(parts.filter((part) => !(told as ReadonlySet<string>).has(part)), name).toEqual([]);
      const back = touchedBy(project, inverse);
      if (back !== 'all') expect(parts.filter((part) => !back.has(part)), `deshacer ${name}`).toEqual([]);
    }
  });

  it('crear y borrar es todo, también dentro de un lote', () => {
    expect(touchedBy(store.project, { type: 'removeChannel', channelId: 'a' })).toBe('all');
    expect(touchedBy(store.project, { type: 'batch', commands: [{ type: 'setTempo', tempo: 90 }, { type: 'removeClips', clipIds: ['k'] }] })).toBe('all');
  });

  it('una perilla no es la forma de la mesa ni la del rack', () => {
    expect(touchedBy(store.project, { type: 'patchMixerTrack', trackIndex: 3, patch: { volume: 1 } })).toEqual(new Set(['mixer', 'mixer:3']));
    expect(touchedBy(store.project, { type: 'patchChannel', channelId: 'a', patch: { pan: 1 } })).toEqual(new Set(['channels', 'channel:a']));
  });
});

describe('versionOf', () => {
  it('solo se mueve con lo suyo, y también al deshacer', () => {
    const fader = () => store.versionOf(['mixer:3']);
    const [mine, others] = [fader(), store.versionOf(['mixer:4', 'channels', 'clips'])];
    store.dispatch({ type: 'patchMixerTrack', trackIndex: 3, patch: { volume: 0.2 } });
    expect(fader()).toBe(mine + 1);
    store.undo();
    expect(fader()).toBe(mine + 2);
    expect(store.versionOf(['mixer:4', 'channels', 'clips'])).toBe(others);
  });

  it('abrir otro proyecto lo mueve todo', () => {
    const before = store.versionOf(['lfos']);
    store.replaceProject(createEmptyProject());
    expect(store.versionOf(['lfos'])).toBe(before + 1);
  });
});
