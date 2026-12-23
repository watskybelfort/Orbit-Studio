/**
 * Los gestos con los efectos de una cadena (PLG-18): lo que se ve tras cada uno, en
 * las tres cadenas y con huecos vacíos por medio, que la lista ya no enseña.
 */
import { describe, expect, it } from 'vitest';
import {
  applyEffectValuesCommand, chainOf, clearChainCommand, copyEffects, createChannel, createEmptyProject, defaultEffectParams,
  duplicateEffectCommand, enableChainCommand, freeSlots, liveRef, moveEffectCommand, pasteEffectsCommand, ProjectStore,
  replaceEffectCommand, serializeProject,
  type ChainRef, type Command, type EffectSlot, type Project,
} from '../src';

const INSERT: ChainRef = { chain: 'insert', trackIndex: 1 };
const OTHER: ChainRef = { chain: 'insert', trackIndex: 2 };
const INPUT: ChainRef = { chain: 'input', trackIndex: 1 };
const CHANNEL: ChainRef = { chain: 'channel', channelId: 'voz' };
const SIZES = { insert: 10, input: 4, channel: 4 };

const slot = (id: string, kind: EffectSlot['kind'] = 'delay', more: Partial<EffectSlot> = {}): EffectSlot => ({
  id, kind, enabled: true, mix: 1, params: defaultEffectParams(kind), ...more,
});

/** Cada cadena como texto: `'a . b'` = a, un hueco vacío y b. */
function studio(chains: { at: ChainRef; slots: string }[]): Project {
  const p = createEmptyProject('Tema');
  p.channels['voz'] = { ...createChannel('synth', 0), id: 'voz' };
  p.channelOrder.push('voz');
  for (const { at, slots } of chains) {
    const ids = slots.split(' ').filter(Boolean);
    const list = Array.from({ length: SIZES[at.chain] }, (_, i) => (ids[i] && ids[i] !== '.' ? slot(ids[i]) : null));
    if (at.chain === 'channel') p.channels[at.channelId]!.fx = list;
    else p.mixer[at.trackIndex]![at.chain === 'insert' ? 'slots' : 'inputSlots'] = list;
  }
  return p;
}

/** Los efectos en el orden en que suenan, que es lo que se ve. */
const order = (p: Project, at: ChainRef): string => chainOf(p, at).flatMap((s) => (s ? [s.id] : [])).join(' ');
const find = (p: Project, id: string) => [INSERT, OTHER, INPUT, CHANNEL].flatMap((at) => chainOf(p, at)).find((s) => s?.id === id);

/** Lo manda, comprueba que es UN Deshacer que lo deja como estaba, y devuelve cómo quedó. */
function run(p: Project, cmd: Command | null): Project {
  if (cmd === null) throw new Error('no hay comando');
  const store = new ProjectStore(structuredClone(p));
  store.dispatch(cmd);
  const after = structuredClone(store.project);
  expect(store.historyView().entries).toHaveLength(1);
  expect(store.undo()).toBe(true);
  expect(serializeProject(store.project)).toBe(serializeProject(p));
  store.redo();
  expect(serializeProject(store.project)).toBe(serializeProject(after));
  return after;
}

describe('mover', () => {
  it('lo deja justo delante de otro, o el último, haya los huecos que haya', () => {
    for (const [slots, id, before, result] of [
      ['a b c', 'a', 'c', 'b a c'],
      ['a b c', 'c', 'a', 'c a b'],
      ['a b c', 'a', null, 'b c a'],
      ['a . . b . c', 'c', 'b', 'a c b'],
      ['. a . b', 'a', null, 'b a'],
    ] as const) {
      for (const at of [INSERT, INPUT, CHANNEL]) {
        if (slots.split(' ').length > SIZES[at.chain]) continue;
        const p = studio([{ at, slots }]);
        expect(order(run(p, moveEffectCommand(p, id, at, before)), at), `${slots}: ${id} delante de ${before}`).toBe(result);
      }
    }
  });

  it('si ya está ahí, o ya no existe, no hay nada que mandar', () => {
    const p = studio([{ at: INSERT, slots: 'a . b' }]);
    expect(moveEffectCommand(p, 'a', INSERT, 'b')).toBeNull();
    expect(moveEffectCommand(p, 'a', INSERT, 'a')).toBeNull();
    expect(moveEffectCommand(p, 'b', INSERT, null)).toBeNull();
    expect(moveEffectCommand(p, 'ido', INSERT, null)).toBeNull();
    expect(moveEffectCommand(p, 'ido', OTHER, null)).toBeNull();
  });

  it('a otra pista, a la entrada o a un canal, con su id y sus ajustes', () => {
    for (const [from, into] of [[INSERT, OTHER], [INSERT, INPUT], [INPUT, INSERT], [INSERT, CHANNEL], [CHANNEL, OTHER]] as const) {
      for (const [there, before, result] of [
        ['', null, 'x'],
        ['p q', 'q', 'p x q'],
        ['p . q', 'q', 'p x q'],
        ['p q', null, 'p q x'],
        ['p . . q', null, 'p q x'], // en los de cuatro, la cola está llena
      ] as const) {
        const p = studio([{ at: from, slots: 'a x b' }, { at: into, slots: there }]);
        const moved = run(p, moveEffectCommand(p, 'x', into, before));
        expect(order(moved, from)).toBe('a b');
        expect(order(moved, into), `${there}: delante de ${before}`).toBe(result);
        expect(find(moved, 'x')).toEqual(find(p, 'x'));
      }
    }
  });

  it('si no cabe, no se mueve', () => {
    const p = studio([{ at: INSERT, slots: 'x' }, { at: CHANNEL, slots: 'p q r s' }]);
    expect(freeSlots(p, CHANNEL)).toBe(0);
    expect(moveEffectCommand(p, 'x', CHANNEL, null)).toBeNull();
    expect(freeSlots(p, INPUT)).toBe(4);
    expect(freeSlots(studio([{ at: INSERT, slots: 'a . b' }]), INSERT)).toBe(8);
  });

  it('con cadenas al azar, el orden es siempre el que se pidió', () => {
    let seed = 3;
    const rnd = (n: number) => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >> 8) % n; };
    for (let round = 0; round < 400; round++) {
      const at = [INSERT, INPUT, CHANNEL][rnd(3)]!;
      const into = [at, OTHER, CHANNEL][rnd(3)]!;
      const fill = (prefix: string, size: number) => Array.from({ length: size }, (_, i) => (rnd(3) > 0 ? `${prefix}${i}` : '.')).join(' ');
      const own = fill('a', SIZES[at.chain]);
      const there = into === at ? own : fill('b', SIZES[into.chain]);
      const p = studio([{ at, slots: own }, ...(into === at ? [] : [{ at: into, slots: there }])]);
      const here = order(p, at).split(' ').filter(Boolean);
      const id = here[rnd(Math.max(1, here.length))];
      if (!id) continue;
      const rest = order(p, into).split(' ').filter((x) => x && x !== id);
      const spot = rnd(rest.length + 1);
      const want = [...rest.slice(0, spot), id, ...rest.slice(spot)].join(' ');
      const cmd = moveEffectCommand(p, id, into, rest[spot] ?? null);
      if (cmd) expect(order(run(p, cmd), into), `${own} → ${there}`).toBe(want);
      else if (into === at) expect(order(p, at)).toBe(want);
      else expect(freeSlots(p, into)).toBe(0);
    }
  });
});

describe('duplicar', () => {
  it('la copia va detrás del original, con otro id y los mismos ajustes', () => {
    for (const at of [INSERT, INPUT, CHANNEL]) {
      for (const [slots, places] of [['x b', 'x NEW b'], ['x . b', 'x NEW b'], ['a b x', 'a b x NEW']] as const) {
        const p = studio([{ at, slots }]);
        Object.assign(find(p, 'x')!, { mix: 0.3, enabled: false, params: { ...defaultEffectParams('delay'), feedback: 0.7 }, sidechainSource: 4 });
        const after = run(p, duplicateEffectCommand(p, 'x'));
        const copy = chainOf(after, at).filter((s) => s)[places.split(' ').indexOf('NEW')]!;
        expect(order(after, at)).toBe(places.replace('NEW', copy.id));
        expect(copy.id).not.toBe('x');
        expect({ ...copy, id: 'x' }).toEqual(find(p, 'x'));
      }
    }
  });

  it('sin sitio no hay copia', () => {
    const p = studio([{ at: CHANNEL, slots: 'a b c d' }]);
    expect(duplicateEffectCommand(p, 'a')).toBeNull();
    expect(duplicateEffectCommand(p, 'ido')).toBeNull();
  });
});

describe('copiar y pegar', () => {
  const values = (s: EffectSlot | null | undefined) => (s ? { ...s, id: '' } : s);

  it('pega detrás de lo que hay, o delante de uno, con ids nuevos y el mismo orden', () => {
    const p = studio([{ at: INSERT, slots: 'a . b' }, { at: CHANNEL, slots: 'p . q' }]);
    find(p, 'a')!.params['feedback'] = 0.9;
    const copied = copyEffects(p, ['a', 'b']);
    for (const [before, places] of [[null, 'p q 0 1'], ['q', 'p 0 1 q'], ['p', '0 1 p q']] as const) {
      const after = run(p, pasteEffectsCommand(p, CHANNEL, copied, { before }));
      const now = chainOf(after, CHANNEL).filter((s) => s !== null);
      const at = places.split(' ');
      expect(at.map((name, i) => (name === '0' || name === '1' ? name : now[i]!.id))).toEqual(at);
      expect([values(now[at.indexOf('0')]), values(now[at.indexOf('1')])]).toEqual([values(find(p, 'a')), values(find(p, 'b'))]);
      expect(new Set(now.map((s) => s.id)).size).toBe(4);
      expect(now.map((s) => s.id)).not.toContain('a');
    }
    // El original sigue donde estaba, y se puede pegar dos veces.
    const store = new ProjectStore(p);
    store.dispatch(pasteEffectsCommand(store.project, OTHER, copied)!);
    store.dispatch(pasteEffectsCommand(store.project, OTHER, copied)!);
    expect(new Set(order(store.project, OTHER).split(' ')).size).toBe(4);
    expect(order(store.project, INSERT)).toBe('a b');
  });

  it('si no caben todos, no pega ninguno', () => {
    const p = studio([{ at: INSERT, slots: 'a b c' }, { at: CHANNEL, slots: 'p q' }]);
    expect(pasteEffectsCommand(p, CHANNEL, copyEffects(p, ['a', 'b', 'c']))).toBeNull();
    expect(pasteEffectsCommand(p, CHANNEL, copyEffects(p, ['ido']))).toBeNull();
  });

  it('o cambia la cadena entera', () => {
    const p = studio([{ at: INSERT, slots: 'a . b' }, { at: OTHER, slots: 'p q r . s' }]);
    const after = run(p, pasteEffectsCommand(p, OTHER, copyEffects(p, ['a', 'b']), { replace: true }));
    expect(chainOf(after, OTHER).filter((s) => s !== null).map(values)).toEqual([find(p, 'a'), find(p, 'b')].map(values));
    const big = studio([{ at: INSERT, slots: 'a b c d e' }, { at: CHANNEL, slots: 'p' }]);
    expect(pasteEffectsCommand(big, CHANNEL, copyEffects(big, ['a', 'b', 'c', 'd', 'e']), { replace: true })).toBeNull();
  });

  it('a quién escucha el sidechain solo vale en el proyecto del que salió', () => {
    const p = studio([{ at: INSERT, slots: 'a b' }]);
    Object.assign(find(p, 'a')!, { sidechainSource: 5, midiSource: 'voz' });
    const copied = copyEffects(p, ['a', 'b']);
    const [same] = chainOf(run(p, pasteEffectsCommand(p, OTHER, copied)), OTHER);
    expect(same).toMatchObject({ sidechainSource: 5, midiSource: 'voz' });
    const elsewhere = studio([]);
    const [a, b] = chainOf(run(elsewhere, pasteEffectsCommand(elsewhere, OTHER, copied)), OTHER);
    expect(Object.keys(a!)).not.toContain('sidechainSource');
    expect(Object.keys(a!)).not.toContain('midiSource');
    // Y queda dicho en la copia, para avisar y para guardarla en un archivo.
    expect(copied.chain.slots.map((s) => s.wantsSidechain)).toEqual([true, undefined]);
    expect(JSON.stringify(copied.chain)).not.toContain('"id"');
    expect(Object.keys(b!)).not.toContain('wantsSidechain');
    expect(Object.keys(a!)).not.toContain('wantsSidechain');
  });

  it('lo copiado es una foto: girar el original después no la cambia, ni pegarla la gasta', () => {
    const p = studio([{ at: INSERT, slots: 'a' }]);
    const copied = copyEffects(p, ['a']);
    find(p, 'a')!.params['feedback'] = 0.99;
    const store = new ProjectStore(p);
    store.dispatch(pasteEffectsCommand(p, OTHER, copied)!);
    store.dispatch({ type: 'setEffectParam', trackIndex: 2, slotIndex: 0, key: 'feedback', value: 0.1 });
    expect(copied.chain.slots[0]!.params['feedback']).toBe(defaultEffectParams('delay')['feedback']);
  });
});

describe('pegar solo los ajustes', () => {
  it('manda lo que cambia, y lo que falte vuelve a lo de fábrica', () => {
    const p = studio([{ at: INSERT, slots: 'a' }, { at: CHANNEL, slots: 'p' }]);
    find(p, 'p')!.params['filter'] = 900;
    const cmd = applyEffectValuesCommand(p, 'p', { kind: 'delay', params: { feedback: 0.8 }, mix: 0.4 });
    expect(find(run(p, cmd), 'p')).toEqual({ ...slot('p'), mix: 0.4, params: { ...defaultEffectParams('delay'), feedback: 0.8 } });
    expect(cmd).toMatchObject({ type: 'batch', commands: { length: 3 } }); // feedback, filter y la mezcla
  });

  it('sin mezcla no la toca; si ya está igual, o es otro efecto, no hay nada que mandar', () => {
    const p = studio([{ at: INSERT, slots: 'a' }]);
    find(p, 'a')!.mix = 0.2;
    expect(applyEffectValuesCommand(p, 'a', { kind: 'delay', params: defaultEffectParams('delay') })).toBeNull();
    expect(applyEffectValuesCommand(p, 'a', { kind: 'reverb', params: { size: 1 } })).toBeNull();
    expect(applyEffectValuesCommand(p, 'ido', { kind: 'delay', params: {} })).toBeNull();
  });

  it('de un plugin solo cambia lo que trae: sus valores de fábrica no los sabe el proyecto', () => {
    const p = studio([]);
    p.mixer[1]!.slots[0] = slot('a', 'plugin', { pluginId: 'uno', params: { drive: 0.1, tono: 0.5 } });
    expect(find(run(p, applyEffectValuesCommand(p, 'a', { kind: 'plugin', pluginId: 'uno', params: { drive: 0.9 } })), 'a')!.params)
      .toEqual({ drive: 0.9, tono: 0.5 });
    expect(applyEffectValuesCommand(p, 'a', { kind: 'plugin', pluginId: 'otro', params: { drive: 0.9 } })).toBeNull();
  });
});

describe('reemplazar, vaciar y encender', () => {
  it('otro efecto en el mismo sitio: con otro id, encendido o apagado como estaba', () => {
    const p = studio([{ at: INSERT, slots: 'a x b' }]);
    find(p, 'x')!.enabled = false;
    const after = run(p, replaceEffectCommand(p, 'x', slot('nuevo', 'reverb')));
    expect(order(after, INSERT)).toBe('a nuevo b');
    expect(find(after, 'nuevo')).toEqual({ ...slot('nuevo', 'reverb'), enabled: false });
    expect(replaceEffectCommand(p, 'ido', slot('nuevo'))).toBeNull();
  });

  it('la cadena entera, en un paso', () => {
    const p = studio([{ at: INPUT, slots: 'a . b' }]);
    find(p, 'a')!.enabled = false;
    expect(order(run(p, clearChainCommand(p, INPUT)), INPUT)).toBe('');
    const on = (q: Project) => chainOf(q, INPUT).flatMap((s) => (s ? [s.enabled] : []));
    expect(on(run(p, enableChainCommand(p, INPUT, false)))).toEqual([false, false]);
    expect(on(run(p, enableChainCommand(p, INPUT, true)))).toEqual([true, true]);
    expect(clearChainCommand(p, OTHER)).toBeNull();
    expect(enableChainCommand(p, OTHER, true)).toBeNull();
  });
});

describe('las curvas (02 §8.5)', () => {
  const lfo = (id: string) => ({
    id, target: { kind: 'effect' as const, trackIndex: 1, slotIndex: 0, slotId: 'x', param: 'time' },
    shape: 'sine' as const, rateBeats: 4, amount: 0.5, phase: 0, enabled: true,
  });
  const target = (p: Project) => liveRef(p.lfos['lfo']!.target, p);
  const base = () => { const p = studio([{ at: INSERT, slots: 'x b' }]); p.lfos['lfo'] = lfo('lfo'); return p; };

  it('siguen al que se mueve; con el original si se copia; y sin destino si se cambia por otro', () => {
    const p = base();
    expect(target(run(p, moveEffectCommand(p, 'x', OTHER, null)))).toMatchObject({ trackIndex: 2, slotIndex: 0, slotId: 'x' });
    expect(target(run(p, duplicateEffectCommand(p, 'x')))).toMatchObject({ trackIndex: 1, slotIndex: 0, slotId: 'x' });
    expect(target(run(p, pasteEffectsCommand(p, INSERT, copyEffects(p, ['x']), { before: 'x' })))).toMatchObject({ slotIndex: 1, slotId: 'x' });
    expect(target(run(p, moveEffectCommand(p, 'x', INPUT, null)))).toBeNull();
    expect(target(run(p, replaceEffectCommand(p, 'x', slot('otro'))))).toBeNull();
    expect(target(run(p, clearChainCommand(p, INSERT)))).toBeNull();
  });
});
