/**
 * Un comando va a SU efecto y no a su hueco (PLG-06): si otro lo movió mientras
 * tanto, le llega igual; si lo quitó, no cae en el que ocupe su sitio.
 */
import { describe, expect, it } from 'vitest';
import {
  applyCommand, commandProblem, createChannel, createEmptyProject, defaultEffectParams, ProjectStore, serializeProject,
  type Command, type EffectSlot, type Project,
} from '../src';

const slot = (id: string, kind: EffectSlot['kind'] = 'delay'): EffectSlot => ({ id, kind, enabled: true, mix: 1, params: defaultEffectParams(kind) });

/** Tres cadenas iguales: [a, b, hueco, hueco]. */
function base(): Project {
  const p = createEmptyProject('Tema');
  p.mixer[1]!.slots.splice(0, 2, slot('insert-a'), slot('insert-b'));
  p.mixer[1]!.inputSlots = [slot('input-a'), slot('input-b'), null, null];
  p.channels['voz'] = { ...createChannel('synth', 0), id: 'voz', fx: [slot('channel-a'), slot('channel-b'), null, null] };
  p.channelOrder.push('voz');
  return p;
}

const track = { trackIndex: 1 };
const channel = { channelId: 'voz' };
const CHAINS = {
  insert: {
    slots: (p: Project) => p.mixer[1]!.slots,
    param: { type: 'setEffectParam', ...track }, patch: { type: 'patchEffect', ...track }, set: { type: 'setEffect', ...track },
  },
  input: {
    slots: (p: Project) => p.mixer[1]!.inputSlots!,
    param: { type: 'setInputEffectParam', ...track }, patch: { type: 'patchInputEffect', ...track }, set: { type: 'setInputEffect', ...track },
  },
  channel: {
    slots: (p: Project) => p.channels['voz']!.fx!,
    param: { type: 'setChannelEffectParam', ...channel }, patch: { type: 'patchChannelEffect', ...channel }, set: { type: 'setChannelEffect', ...channel },
  },
} as const;
type Chain = keyof typeof CHAINS;
const NAMES = Object.keys(CHAINS) as Chain[];

const turn = (chain: Chain, slotIndex: number, value: number, slotId?: string) =>
  ({ ...CHAINS[chain].param, slotIndex, ...(slotId ? { slotId } : null), key: 'time', value }) as Command;
const mix = (chain: Chain, slotIndex: number, value: number, slotId?: string) =>
  ({ ...CHAINS[chain].patch, slotIndex, ...(slotId ? { slotId } : null), patch: { mix: value } }) as Command;
/** Cambia de sitio los dos primeros. */
const swap = (chain: Chain, p: Project): Command => {
  const [a, b] = structuredClone(CHAINS[chain].slots(p).slice(0, 2));
  return { type: 'batch', commands: [{ ...CHAINS[chain].set, slotIndex: 0, slot: b! }, { ...CHAINS[chain].set, slotIndex: 1, slot: a! }] } as Command;
};
const remove = (chain: Chain, slotIndex: number) => ({ ...CHAINS[chain].set, slotIndex, slot: null }) as Command;
const read = (p: Project, id: string) => {
  const s = NAMES.flatMap((chain) => CHAINS[chain].slots(p)).find((x) => x?.id === id);
  return s ? { time: s.params['time'], mix: s.mix } : undefined;
};

describe.each(NAMES)('un comando con el id de su efecto (%s)', (chain) => {
  it('lo encuentra en otro hueco de su cadena, y deshacerlo también', () => {
    const p = base();
    applyCommand(p, swap(chain, p));
    const before = serializeProject(p);
    const [oldA, oldB] = [read(p, `${chain}-a`)!, read(p, `${chain}-b`)!];
    const undo = [turn(chain, 0, 0.9, `${chain}-a`), mix(chain, 0, 0.3, `${chain}-a`)].map((cmd) => applyCommand(p, cmd));
    expect(read(p, `${chain}-a`)).toEqual({ time: 0.9, mix: 0.3 });
    expect(read(p, `${chain}-b`)).toEqual(oldB);
    // Y otra vez a su sitio antes de deshacer: el inverso también lo busca.
    applyCommand(p, swap(chain, p));
    for (const cmd of undo.reverse()) applyCommand(p, cmd);
    expect(read(p, `${chain}-a`)).toEqual(oldA);
    applyCommand(p, swap(chain, p));
    expect(serializeProject(p)).toBe(before);
  });

  it('si ya no está, no hace nada: ni él ni su inverso', () => {
    const p = base();
    applyCommand(p, remove(chain, 0));
    const before = serializeProject(p);
    for (const cmd of [turn(chain, 0, 0.9, `${chain}-a`), turn(chain, 1, 0.9, `${chain}-a`), mix(chain, 1, 0.3, `${chain}-a`)]) {
      const inverse = applyCommand(p, cmd);
      expect(serializeProject(p)).toBe(before);
      expect(commandProblem(inverse)).toBeNull();
      applyCommand(p, inverse);
      expect(serializeProject(p)).toBe(before);
    }
  });

  it('sin id vale el número, como en las versiones anteriores', () => {
    const p = base();
    applyCommand(p, turn(chain, 1, 0.9));
    applyCommand(p, mix(chain, 1, 0.3));
    expect(read(p, `${chain}-b`)).toEqual({ time: 0.9, mix: 0.3 });
    expect(() => applyCommand(p, turn(chain, 2, 0.9))).toThrow('No existe');
  });

  it('no se escapa de su cadena: el permiso se dio para esa', () => {
    const p = base();
    const other = NAMES.find((name) => name !== chain)!;
    const before = serializeProject(p);
    applyCommand(p, turn(chain, 0, 0.9, `${other}-a`));
    expect(serializeProject(p)).toBe(before);
  });

  it('la sala lo admite', () => {
    expect(commandProblem(turn(chain, 0, 0.9, 'x'))).toBeNull();
    expect(commandProblem(mix(chain, 0, 0.9, 'x'))).toBeNull();
    expect(commandProblem({ ...turn(chain, 0, 0.9), slotId: 7 } as unknown as Command)).not.toBeNull();
  });
});

describe.each(NAMES)('una perilla que se gira aquí (%s)', (chain) => {
  const other = { origin: 'remote:otro' };

  it('sale con el id de su efecto, suelta o en un lote', () => {
    const store = new ProjectStore(base());
    const sent: Command[] = [];
    store.subscribeCommands((cmd) => sent.push(cmd));
    store.dispatch(turn(chain, 1, 0.9));
    store.dispatch({ type: 'batch', commands: [mix(chain, 0, 0.3), turn(chain, 1, 0.2)] });
    expect(sent).toMatchObject([
      { slotId: `${chain}-b` },
      { commands: [{ slotId: `${chain}-a` }, { slotId: `${chain}-b` }] },
    ]);
  });

  it('se deshace en su efecto aunque otro lo haya movido', () => {
    const store = new ProjectStore(base());
    const [oldA, oldB] = [read(store.project, `${chain}-a`), read(store.project, `${chain}-b`)];
    store.dispatch(turn(chain, 0, 0.9));
    store.dispatch(swap(chain, store.project), other);
    expect(store.undo()).toBe(true);
    expect([read(store.project, `${chain}-a`), read(store.project, `${chain}-b`)]).toEqual([oldA, oldB]);
    store.redo();
    expect(read(store.project, `${chain}-a`)!.time).toBe(0.9);
  });

  it('si otro quitó el efecto, Deshacer pasa a lo anterior; y si lo repone, vuelve a valer', () => {
    const store = new ProjectStore(base());
    const old = read(store.project, `${chain}-a`);
    store.dispatch({ type: 'setTempo', tempo: 91 });
    store.dispatch(turn(chain, 0, 0.9));
    const removed = structuredClone(CHAINS[chain].slots(store.project)[0]!);
    store.dispatch(remove(chain, 0), other);
    expect(store.undo()).toBe(true);
    expect(store.project.tempo).toBe(140);
    store.dispatch({ ...CHAINS[chain].set, slotIndex: 0, slot: removed } as Command, other);
    expect(store.undo()).toBe(true);
    expect(read(store.project, `${chain}-a`)).toEqual(old);
  });
});

describe.each(NAMES)('poner y quitar un efecto cuando otro toca la misma cadena (%s)', (chain) => {
  const other = { origin: 'remote:otro' };
  const put = (slotIndex: number, id: string) => ({ ...CHAINS[chain].set, slotIndex, slot: slot(id) }) as Command;
  const chainIds = (p: Project) => CHAINS[chain].slots(p).slice(0, 4).map((x) => x?.id.replace(`${chain}-`, '') ?? null);
  /** Lo que manda `store` al despachar, para darlo a otro que vio la cadena de otra forma. */
  const sent = (cmd: Command): Command => {
    const store = new ProjectStore(base());
    let out: Command | null = null;
    store.subscribeCommands((c) => { out = c; });
    store.dispatch(cmd);
    return out!;
  };

  it('quitar uno que otro movió quita ese, y no el que ocupa su hueco', () => {
    const store = new ProjectStore(base());
    store.dispatch(swap(chain, store.project), other);
    store.dispatch(sent(remove(chain, 0)), other);
    expect(chainIds(store.project)).toEqual(['b', null, null, null]);
  });

  it('quitar uno que otro ya quitó no hace nada, aunque su hueco lo ocupe otro', () => {
    const store = new ProjectStore(base());
    store.dispatch(remove(chain, 0), other);
    store.dispatch(put(0, 'nuevo'), other);
    store.dispatch(sent(remove(chain, 0)), other);
    expect(chainIds(store.project)).toEqual(['nuevo', 'b', null, null]);
  });

  it('dos que ponen un efecto en el mismo hueco a la vez conservan los dos', () => {
    const store = new ProjectStore(base());
    store.dispatch(put(2, 'suyo'));
    store.dispatch(sent(put(2, 'mio')), other);
    expect(chainIds(store.project)).toEqual(['a', 'b', 'suyo', 'mio']);
    // Y si ya no cabe, no se lleva por delante a nadie.
    store.dispatch(sent(put(2, 'otro')), other);
    if (chain !== 'insert') expect(chainIds(store.project)).toEqual(['a', 'b', 'suyo', 'mio']);
  });

  it('cambiar uno por otro cambia ese, esté donde esté', () => {
    const store = new ProjectStore(base());
    store.dispatch(swap(chain, store.project), other);
    store.dispatch(sent(put(0, 'nuevo')), other);
    expect(chainIds(store.project)).toEqual(['b', 'nuevo', null, null]);
  });

  it('Deshacer lo que puse quita lo mío aunque otro lo haya movido', () => {
    const store = new ProjectStore(base());
    store.dispatch(put(0, 'nuevo'));
    store.dispatch(swap(chain, store.project), other);
    expect(chainIds(store.project)).toEqual(['b', 'nuevo', null, null]);
    expect(store.undo()).toBe(true);
    expect(chainIds(store.project)).toEqual(['b', 'a', null, null]);
    store.redo();
    expect(chainIds(store.project)).toEqual(['b', 'nuevo', null, null]);
  });

  it('Deshacer un borrado no pisa lo que otro puso en ese hueco', () => {
    const store = new ProjectStore(base());
    store.dispatch(remove(chain, 0));
    store.dispatch(put(0, 'suyo'), other);
    expect(store.undo()).toBe(true);
    expect(chainIds(store.project)).toEqual(['suyo', 'b', 'a', null]);
  });

  it('sin id vale el número, como en las versiones anteriores', () => {
    const p = base();
    applyCommand(p, swap(chain, p));
    applyCommand(p, remove(chain, 0));
    applyCommand(p, put(1, 'nuevo'));
    expect(chainIds(p)).toEqual([null, 'nuevo', null, null]);
  });

  it('la sala lo admite, también con el hueco libre', () => {
    expect(commandProblem({ ...put(0, 'x'), slotId: 'a' } as Command)).toBeNull();
    expect(commandProblem({ ...put(0, 'x'), slotId: null } as Command)).toBeNull();
    expect(commandProblem({ ...put(0, 'x'), slotId: 7 } as unknown as Command)).not.toBeNull();
  });
});

it('saltar en el historial no se pasa de largo por un giro que ya no tiene efecto', () => {
  const store = new ProjectStore(base());
  store.dispatch({ type: 'setTempo', tempo: 91 });
  const here = store.history.at(-1)!.id;
  store.dispatch(turn('insert', 0, 0.9));
  store.dispatch({ type: 'setSwing', swing: 0.4 });
  store.dispatch(remove('insert', 0), { origin: 'remote:otro' });
  store.jumpTo(here);
  expect([store.project.swing, store.project.tempo]).toEqual([0, 91]);
});

it('en un lote que además cambia efectos de sitio, cada paso va al que esté en su hueco en ese momento', () => {
  const store = new ProjectStore(base());
  const sent: Command[] = [];
  store.subscribeCommands((cmd) => sent.push(cmd));
  store.dispatch({ type: 'batch', commands: [
    { type: 'setEffect', trackIndex: 1, slotIndex: 0, slot: slot('nuevo') },
    { type: 'setEffectParam', trackIndex: 1, slotIndex: 0, key: 'time', value: 0.77 },
    { type: 'setEffect', trackIndex: 1, slotIndex: 0, slot: null },
    { type: 'setEffect', trackIndex: 1, slotIndex: 0, slot: slot('otro') },
  ] });
  expect(sent).toMatchObject([{ commands: [{ slotId: 'insert-a' }, { slotId: 'nuevo' }, { slotId: 'nuevo' }, { slotId: null }] }]);
  expect(read(store.project, 'otro')).toBeDefined();
  store.undo();
  expect(read(store.project, 'insert-a')).toEqual({ time: slot('x').params['time'], mix: 1 });
});

describe('lo que ya no tiene a quién tocar', () => {
  it('no es un paso de Deshacer ni se le cuenta a nadie', () => {
    const store = new ProjectStore(createEmptyProject('Mezcla'));
    store.dispatch({ type: 'setTempo', tempo: 91 });
    const told: string[] = [];
    store.subscribeCommands((cmd) => told.push(cmd.type));
    // El envío y el efecto que se estaban arrastrando los acaba de quitar otro.
    expect(store.dispatch({ type: 'patchSend', trackIndex: 1, target: 2, patch: { pan: 0.4 } })).toBeNull();
    expect(store.dispatch({ type: 'setEffectParam', trackIndex: 1, slotIndex: 0, slotId: 'ido', key: 'mix', value: 1 })).toBeNull();
    expect(told).toEqual([]);
    store.undo();
    expect(store.project.tempo).toBe(140);
    expect(store.dispatch({ type: 'setTempo', tempo: 92 })).toEqual({ type: 'setTempo', tempo: 140 });
    expect(told).toEqual(['setTempo', 'setTempo']);
  });
});
