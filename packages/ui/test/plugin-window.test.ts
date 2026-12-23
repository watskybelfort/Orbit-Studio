/** La ventana de efecto (PLG-11): orden, sitio, memoria, y el A/B (PLG-17). */

import { describe, expect, it } from 'vitest';
import { ProjectStore, createEmptyProject, defaultEffectParams, effectSpecs, findSlot, EFFECT_LABELS, type EffectKind, type EffectSlot } from '@orbit/core';
import { copied, flipped, settled, type AbState } from '../src/plugin-window/ab';
import { slotState, stateCommand } from '../src/plugin-window/slot-state';
import { fxLook, shownSpecs } from '../src/plugin-window/specs';
import {
  cascaded, firstSpot, fitSize, HEAD_H, FOOT_H, MAX_FX_WINDOWS, parseFxMemory, raised, shownBox, withOpened, without,
  type FxWindow, type FxWindows,
} from '../src/plugin-window/window-store';

const ROOM = { w: 1400, h: 800 };
const win = (id: string, x = 0): FxWindow => ({
  id, type: 'eq', box: { x, y: 0, w: 420, h: 360 }, compact: false, home: null as unknown as Document, byKeyboard: false,
});
const ids = (list: FxWindows) => list.map((w) => w.id).join('');

describe('las ventanas abiertas', () => {
  it('la que se toca pasa al frente; si ya lo estaba, nada cambia', () => {
    const list = [win('a'), win('b'), win('c')];
    expect(ids(raised(list, 'a'))).toBe('bca');
    expect(raised(list, 'c')).toBe(list);
    expect(raised(list, 'z')).toBe(list);
  });

  it('a la decimotercera se cierra la que lleva más sin tocarse', () => {
    let list: FxWindows = [];
    for (const id of 'abcdefghijkl') list = withOpened(list, win(id));
    expect(list).toHaveLength(MAX_FX_WINDOWS);
    list = withOpened(raised(list, 'a'), win('m'));
    expect(ids(list)).toBe('cdefghijklam');
  });

  it('cerrar una que no está no repinta', () => {
    const list = [win('a')];
    expect(without(list, 'b')).toBe(list);
    expect(without(list, 'a')).toEqual([]);
  });
});

describe('dónde sale', () => {
  const size = { w: 420, h: 360 };

  it('al lado de la lista y sin taparla, a la izquierda si cabe', () => {
    expect(firstSpot({ left: 900, right: 1200, top: 100, bottom: 600 }, size, ROOM)).toEqual({ x: 472, y: 100 });
    expect(firstSpot({ left: 100, right: 400, top: 100, bottom: 600 }, size, ROOM)).toEqual({ x: 408, y: 100 });
  });

  it('las doce, cada una en su sitio y enteras', () => {
    const taken: { x: number; y: number }[] = [];
    for (let i = 0; i < MAX_FX_WINDOWS; i++) {
      const at = cascaded({ x: 900, y: 380 }, size, ROOM, taken);
      expect(taken.some((t) => Math.abs(t.x - at.x) < 14 && Math.abs(t.y - at.y) < 14), `la ${i + 1}`).toBe(false);
      expect(at.x >= 0 && at.y >= 0 && at.x + size.w <= ROOM.w && at.y + size.h <= ROOM.h).toBe(true);
      taken.push(at);
    }
  });

  it('nunca más alta que el escritorio menos 80, ni fuera de él aunque encoja', () => {
    expect(fitSize({ w: 5000, h: 5000 }, ROOM)).toEqual({ w: 1000, h: 700 });
    expect(fitSize({ w: 10, h: 10 }, ROOM)).toEqual({ w: 380, h: 300 });
    expect(fitSize(size, { w: 900, h: 400 }).h).toBe(320);
    const small = shownBox({ box: { x: 1300, y: 700, ...size }, compact: false }, { w: 900, h: 500 });
    expect(small.x + small.w).toBeLessThanOrEqual(900);
    expect(small.y + small.h).toBeLessThanOrEqual(500);
  });

  it('compacta: cabecera y perillas', () => {
    expect(shownBox({ box: { x: 0, y: 0, ...size }, compact: true }, ROOM).h).toBe(HEAD_H + FOOT_H);
  });

  it('de los ajustes se cree lo que tiene sentido', () => {
    const good = { x: 1, y: 2, w: 3, h: 4 };
    expect({ ...parseFxMemory({ eq: good, delay: { x: 'a' }, gate: null, reverb: { ...good, compact: true } }) }).toEqual({
      eq: { ...good, compact: false }, reverb: { ...good, compact: true },
    });
    expect(parseFxMemory('x')).toEqual({});
  });
});

describe('cada efecto tiene su ventana', () => {
  it('con un tamaño, y con su perilla grande de verdad', () => {
    for (const kind of Object.keys(EFFECT_LABELS) as EffectKind[]) {
      const specs = effectSpecs(kind);
      const { size, hero } = fxLook(kind, specs);
      expect(size.w, kind).toBeGreaterThanOrEqual(380);
      if (hero) expect(specs.find((s) => s.key === hero && !s.options), `${kind}: ${hero}`).toBeDefined();
    }
  });
});

describe('los mandos a la vista', () => {
  const keys = (kind: EffectKind, params: Record<string, number>, all: boolean) =>
    shownSpecs(kind, effectSpecs(kind), params, all).map((s) => s.key);

  it('los de «Más» esperan detrás', () => {
    expect(keys('distortion', {}, false)).toEqual(['drive', 'tone', 'mode', 'output']);
    expect(keys('distortion', {}, true)).toEqual(['drive', 'tone', 'mode', 'output', 'match', 'quality']);
  });

  it('el delay enseña el compás o los milisegundos, nunca los dos', () => {
    expect(keys('delay', { unit: 0 }, false)).toEqual(['time', 'feedback', 'pingpong', 'filter']);
    expect(keys('delay', { unit: 1 }, false)).toEqual(['feedback', 'pingpong', 'filter', 'ms']);
    expect(keys('delay', { unit: 0 }, true)).not.toContain('ms');
    expect(keys('delay', { unit: 1 }, true)).not.toContain('time');
    expect(keys('delay', { unit: 1 }, true)).toContain('unit');
  });
});

describe('A/B', () => {
  const AT = { chain: 'insert', trackIndex: 1, slotIndex: 0 } as const;
  const specs = effectSpecs('compressor');

  function rig() {
    const store = new ProjectStore(createEmptyProject());
    const slot: EffectSlot = { id: 'c', kind: 'compressor', enabled: true, mix: 1, params: defaultEffectParams('compressor') };
    store.dispatch({ type: 'setEffect', trackIndex: 1, slotIndex: 0, slot });
    let ab: AbState | undefined;
    const now = () => slotState(findSlot(store.project, 'c')!.slot, specs);
    return {
      store, now,
      side: () => settled(ab, now())?.side ?? 'A',
      copy: () => { ab = copied(ab, now()); },
      set: (key: string, value: number) => store.dispatch({ type: 'setEffectParam', trackIndex: 1, slotIndex: 0, key, value }),
      flip: () => {
        const next = flipped(ab, now());
        const command = stateCommand(AT, findSlot(store.project, 'c')!.slot, specs, next.apply, 'x');
        ab = next.ab;
        if (command) store.dispatch(command, { mergeKey: 'ab:c', mergeWindowMs: Infinity });
      },
    };
  }

  it('B empieza igual que A, y cada lado guarda lo suyo', () => {
    const r = rig();
    r.set('threshold', -30);
    const steps = r.store.history.length;
    r.flip();
    expect(r.side()).toBe('B');
    expect(r.store.history.length).toBe(steps);
    r.set('threshold', -10);
    r.flip();
    expect([r.side(), r.now().params['threshold']]).toEqual(['A', -30]);
    r.flip();
    expect([r.side(), r.now().params['threshold']]).toEqual(['B', -10]);
  });

  it('ir y venir veinte veces es un solo paso de deshacer, y el lado lo sigue', () => {
    const r = rig();
    r.flip();
    r.set('ratio', 9);
    const steps = r.store.history.length;
    for (let i = 0; i < 21; i++) r.flip();
    expect(r.side()).toBe('A');
    expect(r.store.history.length).toBe(steps + 1);
    r.store.undo();
    expect([r.side(), r.now().params['ratio']]).toEqual(['B', 9]);
  });

  it('copiar deja los dos iguales, sin tocar lo que suena', () => {
    const r = rig();
    r.flip();
    r.set('ratio', 9);
    r.copy();
    r.flip();
    expect([r.side(), r.now().params['ratio']]).toEqual(['A', 9]);
  });

  it('solo manda lo que cambia; lo que un proyecto viejo no guardaba vale lo de fábrica', () => {
    const slot = { params: { threshold: -20 }, mix: 1 };
    const to = { ...slotState(slot, specs), mix: 0.5 };
    expect(stateCommand(AT, slot, specs, to, 'x')).toEqual({
      type: 'batch', label: 'x', commands: [{ type: 'patchEffect', trackIndex: 1, slotIndex: 0, patch: { mix: 0.5 } }],
    });
    expect(stateCommand(AT, slot, specs, slotState(slot, specs), 'x')).toBeNull();
  });
});
