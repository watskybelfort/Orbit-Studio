/**
 * Lo que se manda a una sala donde alguien tiene la v3.24 (90 §8.2), contra su
 * validador y su bus de verdad (`tools/compat/v324.mjs`).
 *
 * Si añades un comando, un campo de un parche o un efecto y esto se pone rojo: apúntalo
 * en su tabla de `command-version.ts`, y si es un comando, escribe cómo se dice con los
 * de antes.
 */
import { describe, expect, it } from 'vitest';
import {
  applyCommand, chainOf, COMMAND_TYPES, COMMANDS_VERSION, createChannel, createEmptyProject, defaultEffectParams, EFFECT_PARAMS,
  ENTIDADES, effectVersion, forVersion, INSTRUMENT_PARAMS, moveEffectCommand, NO_PARCEABLES, ProjectStore, roomRefusal, serializeProject,
  understood, UNSET, type ChainRef, type Command, type EffectKind, type EffectSlot, type Entidad, type Project,
} from '../src/index';
import * as v324 from '../../../tools/compat/v324.mjs';

const slot = (id: string, kind: EffectKind = 'eq'): EffectSlot => ({ id, kind, enabled: true, mix: 1, params: defaultEffectParams(kind) });

const PATCHES: [Command['type'], Entidad][] = [
  ['setMeta', 'meta'], ['patchChannel', 'channel'], ['patchChannelGroup', 'channelGroup'], ['patchPattern', 'pattern'],
  ['patchPlaylistTrack', 'playlistTrack'], ['patchArrangement', 'arrangement'], ['patchLfo', 'lfo'], ['patchMarker', 'marker'],
  ['patchMixerTrack', 'mixerTrack'], ['patchEffect', 'slot'], ['patchInputEffect', 'slot'], ['patchChannelEffect', 'slot'],
  ['patchSend', 'send'], ['patchInputRoute', 'inputRoute'], ['patchSample', 'sample'], ['patchTunedNote', 'tunedNote'],
  ['patchNotes', 'note'], ['patchClips', 'clip'], ['patchSections', 'section'],
];
const IDS = {
  channelId: 'x', groupId: 'x', patternId: 'x', trackId: 'x', arrangementId: 'x', lfoId: 'x', markerId: 'x', routeId: 'x', sampleId: 'x',
  clipId: 'x', noteId: 'x', trackIndex: 1, slotIndex: 0, target: 2,
};

describe('las tablas dicen lo que la v3.24 no conoce', () => {
  it('cada comando nuevo está apuntado', () => {
    const fresh = [...COMMAND_TYPES].filter((type) => v324.commandProblem({ type })?.includes('desconocido'));
    expect(fresh).toContain('moveEffect');
    expect(fresh.filter((type) => understood({ type } as never, 1))).toEqual([]);
  });

  it('cada campo nuevo de un parche está apuntado', () => {
    const fresh: string[] = [];
    const missing: string[] = [];
    for (const [type, entity] of PATCHES) {
      const { obligatorio, opcional = {} } = ENTIDADES[entity];
      for (const field of Object.keys({ ...obligatorio, ...opcional })) {
        if (NO_PARCEABLES[entity]?.includes(field) || field === 'id') continue;
        const list = ['patchNotes', 'patchClips', 'patchSections'].includes(type);
        const values = { [field]: UNSET };
        const cmd = { type, ...IDS, ...(list ? { patches: [{ id: 'x', ...values }] } : { patch: values }) } as unknown as Command;
        if (!v324.commandProblem(cmd)?.includes('no es un campo')) continue;
        fresh.push(`${type}.${field}`);
        if (understood(cmd, 1)) missing.push(`${type}.${field}`);
      }
    }
    expect(fresh).toContain('setMeta.genre');
    expect(missing).toEqual([]);
  });

  it('cada efecto nuevo, también; y no hay instrumentos nuevos', () => {
    for (const kind of Object.keys(EFFECT_PARAMS)) expect(effectVersion(kind) > 1, kind).toBe(!(kind in v324.EFFECT_PARAMS));
    for (const kind of Object.keys(INSTRUMENT_PARAMS)) expect(kind in v324.INSTRUMENT_PARAMS, kind).toBe(true);
  });

  it('entre versiones de hoy no se cambia nada', () => {
    const cmd: Command = { type: 'setMeta', patch: { genre: 'trap' } };
    const sent = forVersion(cmd, cmd, createEmptyProject(), COMMANDS_VERSION);
    expect(sent?.cmd).toBe(cmd);
  });
});

describe('lo mismo, dicho para la v3.24', () => {
  const INSERT: ChainRef = { chain: 'insert', trackIndex: 2 };
  const OTHER: ChainRef = { chain: 'insert', trackIndex: 5 };
  const INPUT: ChainRef = { chain: 'input', trackIndex: 2 };
  const CHANNEL: ChainRef = { chain: 'channel', channelId: 'c1' };

  /** El store de hoy y, al otro lado, el de la v3.24 con lo que se le manda. */
  function pair() {
    const start = createEmptyProject('Sala');
    applyCommand(start, { type: 'addChannel', channel: { ...createChannel('synth', 0, 'Acordes'), id: 'c1' } });
    for (const [i, id] of ['a', 'b', 'c'].entries()) applyCommand(start, { type: 'setEffect', trackIndex: 2, slotIndex: i, slot: slot(id) });
    const arrangementId = start.activeArrangementId;
    applyCommand(start, { type: 'addPlaylistTrack', track: { id: 'pista', arrangementId, name: 'Curva', color: 'red', height: 1, muted: false, order: 90 } });
    applyCommand(start, { type: 'addClips', clips: [{
      id: 'curva', kind: 'automation', playlistTrackId: 'pista', start: 0, length: 4, muted: false,
      target: { kind: 'effect', trackIndex: 2, slotIndex: 1, slotId: 'b', param: 'midGain' }, points: [{ id: 'p', time: 0, value: 0.5, tension: 0 }],
    }] });
    const json = serializeProject(start);
    const now = new ProjectStore(JSON.parse(json) as Project);
    const old = new v324.ProjectStore(v324.parseProject(json));
    const sent: Command[] = [];
    now.subscribeCommands((cmd, _origin, _label, _key, inverse) => {
      const out = forVersion(cmd, inverse, now.project, 1);
      if (!out) return;
      sent.push(out.cmd);
      expect(v324.commandProblem(out.cmd)).toBeNull();
      // El inverso que acompaña a lo que se manda deshace justo eso.
      const back = structuredClone(now.project);
      const redo = applyCommand(back, structuredClone(out.inverse));
      applyCommand(back, redo);
      expect(serializeProject(back)).toBe(serializeProject(now.project));
      old.dispatch(structuredClone(out.cmd), { origin: 'remote:hoy' });
    });
    const same = () => {
      expect(old.project.mixer).toEqual(now.project.mixer);
      expect(old.project.channels).toEqual(now.project.channels);
      expect(old.project.clips).toEqual(now.project.clips);
    };
    return { now, old, sent, same };
  }

  it('mover un efecto: en su cadena, a otra pista, a la entrada y a un canal; con sus curvas, Deshacer y Rehacer', () => {
    for (const [id, into, before] of [['c', INSERT, 'a'], ['a', INSERT, null], ['b', OTHER, null], ['b', INPUT, null], ['b', CHANNEL, null]] as const) {
      const { now, same, old } = pair();
      const start = JSON.stringify(old.project.mixer);
      now.dispatch(moveEffectCommand(now.project, id, into, before)!);
      same();
      expect(chainOf(old.project, into).some((s) => s?.id === id)).toBe(true);
      now.undo();
      same();
      expect(JSON.stringify(old.project.mixer)).toBe(start);
      expect('fx' in old.project.channels['c1']!).toBe('fx' in now.project.channels['c1']!);
      now.redo();
      same();
    }
  });

  it('un lote que pone, mueve y gira el mismo efecto llega entero', () => {
    const { now, same } = pair();
    now.dispatch({ type: 'batch', label: 'Todo', commands: [
      { type: 'setEffect', trackIndex: 5, slotIndex: 0, slot: slot('n') },
      { type: 'moveEffect', at: OTHER, from: 0, to: 0, slotId: 'n', into: INSERT },
      { type: 'setEffectParam', trackIndex: 2, slotIndex: 3, slotId: 'n', key: 'midGain', value: 5 },
      { type: 'setMeta', patch: { genre: 'trap', title: 'Otro' } },
    ] });
    expect(now.project.mixer[2]!.slots[3]!.params['midGain']).toBe(5);
    same();
    now.undo();
    same();
  });

  it('el género se queda aquí, y lo que va con él sí llega', () => {
    const { now, old, sent } = pair();
    now.dispatch({ type: 'setMeta', patch: { genre: 'trap' } });
    expect(sent).toEqual([]);
    now.dispatch({ type: 'setMeta', patch: { genre: 'rave', title: 'Nuevo' } });
    expect(old.project.meta).toEqual({ ...now.project.meta, genre: undefined });
  });

  it('un efecto que no tiene se dice por su nombre', () => {
    const put: Command = { type: 'setEffect', trackIndex: 2, slotIndex: 4, slot: { ...slot('z'), kind: 'nuevo' as EffectKind } };
    expect(roomRefusal({ type: 'batch', commands: [put] }, 1)).toMatch(/versión anterior de Orbit y no puede usar «/);
    expect(roomRefusal(put, COMMANDS_VERSION)).toBeNull();
    expect(roomRefusal({ ...put, slot: null }, 1)).toBeNull();
  });
});
