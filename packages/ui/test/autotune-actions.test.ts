/**
 * Panel del Autotune: qué comando del bus sale de cada gesto
 * (`autotune-actions.ts`). Inserto → `setEffectParam`/`patchEffect`; entrada →
 * `setInputEffectParam`/`patchInputEffect`. Un preset es UN paso de undo.
 * Se aplica sobre un `ProjectStore` de verdad para ver el undo, no solo la forma.
 */

import { describe, expect, it } from 'vitest';
import {
  AUTOTUNE_PRESETS,
  EFFECT_PARAMS,
  ProjectStore,
  createChannel,
  matchAutotunePreset,
  newId,
  type EffectSlot,
} from '@orbit/core';
import {
  fullParams,
  latencyInfo,
  midiSourceCommand,
  panelWarnings,
  midiToggleCommand,
  paramCommand,
  paramGroups,
  paramMergeKey,
  presetCommand,
  readAutotuneSlot,
  resetMaskCommand,
  type SlotAddress,
} from '../src/editors/autotune/autotune-actions';

const autotuneSlot = (): EffectSlot => ({ id: newId(), kind: 'autotune', enabled: true, mix: 1, params: { root: 2, scale: 1 } });

function setup(chain: 'insert' | 'input') {
  const store = new ProjectStore();
  const slot = autotuneSlot();
  const ch = createChannel('synth', 0, 'Lead');
  store.project.channels[ch.id] = ch;
  store.project.channelOrder.push(ch.id);
  if (chain === 'input') {
    store.dispatch({ type: 'setInputEffect', trackIndex: 1, slotIndex: 0, slot });
  } else {
    store.dispatch({ type: 'setEffect', trackIndex: 1, slotIndex: 2, slot });
  }
  const addr: SlotAddress = { trackIndex: 1, chain, slotIndex: chain === 'input' ? 0 : 2 };
  return { store, addr, channelId: ch.id };
}

describe('dónde vive el slot', () => {
  it('lee el autotune de inserts o de entrada, y null si no está o es otro efecto', () => {
    const ins = setup('insert');
    expect(readAutotuneSlot(ins.store.project, ins.addr)?.kind).toBe('autotune');
    expect(readAutotuneSlot(ins.store.project, { ...ins.addr, chain: 'input' })).toBeNull();
    const inp = setup('input');
    expect(readAutotuneSlot(inp.store.project, inp.addr)?.kind).toBe('autotune');
    expect(readAutotuneSlot(inp.store.project, { ...inp.addr, slotIndex: 3 })).toBeNull();
  });
});

describe('parámetros', () => {
  it('inserto → setEffectParam; entrada → setInputEffectParam', () => {
    const ins = setup('insert');
    expect(paramCommand(ins.addr, 'speed', 40)).toEqual({ type: 'setEffectParam', trackIndex: 1, slotIndex: 2, key: 'speed', value: 40 });
    const inp = setup('input');
    expect(paramCommand(inp.addr, 'speed', 40)).toEqual({ type: 'setInputEffectParam', trackIndex: 1, slotIndex: 0, key: 'speed', value: 40 });
    for (const s of [ins, inp]) {
      s.store.dispatch(paramCommand(s.addr, 'speed', 40));
      expect(readAutotuneSlot(s.store.project, s.addr)!.params['speed']).toBe(40);
    }
  });

  it('la clave de fusión del inserto es la del Mixer; la de entrada, otra', () => {
    expect(paramMergeKey({ trackIndex: 1, chain: 'insert', slotIndex: 2 }, 'speed')).toBe('fx:1:2:speed');
    expect(paramMergeKey({ trackIndex: 1, chain: 'input', slotIndex: 2 }, 'speed')).not.toBe('fx:1:2:speed');
  });

  it('«Volver a la escala» pone noteMask a 0', () => {
    const s = setup('input');
    s.store.dispatch(paramCommand(s.addr, 'noteMask', 0b101));
    s.store.dispatch(resetMaskCommand(s.addr));
    expect(readAutotuneSlot(s.store.project, s.addr)!.params['noteMask']).toBe(0);
  });
});

describe('presets', () => {
  for (const chain of ['insert', 'input'] as const) {
    it(`${chain}: aplicar un preset es un solo paso de undo y luego coincide`, () => {
      const s = setup(chain);
      const before = { ...readAutotuneSlot(s.store.project, s.addr)!.params };
      const preset = AUTOTUNE_PRESETS.find((p) => p.id === 'natural')!;
      const cmd = presetCommand(s.addr, readAutotuneSlot(s.store.project, s.addr)!, preset.id)!;
      expect(cmd.type).toBe('batch');
      s.store.dispatch(cmd, { label: 'preset' });
      const slot = readAutotuneSlot(s.store.project, s.addr)!;
      expect(matchAutotunePreset(fullParams(slot))?.id).toBe('natural');
      // La tonalidad (contexto) no la toca el preset.
      expect(slot.params['root']).toBe(2);
      expect(slot.params['scale']).toBe(1);
      expect(s.store.undo()).toBe(true);
      expect(readAutotuneSlot(s.store.project, s.addr)!.params).toEqual(before);
    });
  }

  it('los sub-comandos del batch son de la familia de la cadena', () => {
    const inp = setup('input');
    const cmd = presetCommand(inp.addr, readAutotuneSlot(inp.store.project, inp.addr)!, 'ardilla')!;
    if (cmd.type !== 'batch') throw new Error('se esperaba batch');
    expect(cmd.commands.every((c) => c.type === 'setInputEffectParam')).toBe(true);
    const ins = setup('insert');
    const cmd2 = presetCommand(ins.addr, readAutotuneSlot(ins.store.project, ins.addr)!, 'ardilla')!;
    if (cmd2.type !== 'batch') throw new Error('se esperaba batch');
    expect(cmd2.commands.every((c) => c.type === 'setEffectParam')).toBe(true);
  });

  it('el preset que ya está puesto no ensucia el historial; uno desconocido tampoco', () => {
    const s = setup('insert');
    s.store.dispatch(presetCommand(s.addr, readAutotuneSlot(s.store.project, s.addr)!, 'trap-duro')!);
    expect(presetCommand(s.addr, readAutotuneSlot(s.store.project, s.addr)!, 'trap-duro')).toBeNull();
    expect(presetCommand(s.addr, readAutotuneSlot(s.store.project, s.addr)!, 'no-existe')).toBeNull();
  });
});

describe('modo MIDI', () => {
  it('inserto → patchEffect; entrada → patchInputEffect; quitar el canal lo borra', () => {
    for (const chain of ['insert', 'input'] as const) {
      const s = setup(chain);
      const set = midiSourceCommand(s.addr, s.channelId);
      expect(set.type).toBe(chain === 'input' ? 'patchInputEffect' : 'patchEffect');
      s.store.dispatch(set);
      expect(readAutotuneSlot(s.store.project, s.addr)!.midiSource).toBe(s.channelId);
      s.store.dispatch(midiSourceCommand(s.addr, null));
      expect(Object.hasOwn(readAutotuneSlot(s.store.project, s.addr)!, 'midiSource')).toBe(false);
      // Y deshacer el borrado lo devuelve.
      s.store.undo();
      expect(readAutotuneSlot(s.store.project, s.addr)!.midiSource).toBe(s.channelId);
    }
  });

  it('encender el modo MIDI sin canal elige uno en el mismo paso de undo', () => {
    const s = setup('input');
    const slot = readAutotuneSlot(s.store.project, s.addr)!;
    const cmd = midiToggleCommand(s.addr, slot, true, s.channelId);
    expect(cmd.type).toBe('batch');
    s.store.dispatch(cmd);
    const after = readAutotuneSlot(s.store.project, s.addr)!;
    expect(after.params['midi']).toBe(1);
    expect(after.midiSource).toBe(s.channelId);
    s.store.undo();
    const undone = readAutotuneSlot(s.store.project, s.addr)!;
    expect(undone.params['midi']).toBeUndefined();
    expect(undone.midiSource).toBeUndefined();
    // Con canal ya puesto, o al apagar, es solo el parámetro.
    expect(midiToggleCommand(s.addr, slot, false, s.channelId).type).toBe('setInputEffectParam');
  });
});

describe('grupos y latencia', () => {
  it('cada parámetro del registro sale en un grupo (o en su widget) y una sola vez', () => {
    const groups = paramGroups();
    const keys = groups.flatMap((g) => g.keys);
    expect(new Set(keys).size).toBe(keys.length);
    for (const s of EFFECT_PARAMS.autotune) {
      if (s.key === 'noteMask' || s.key === 'midi') expect(keys).not.toContain(s.key);
      else expect(keys).toContain(s.key);
    }
    expect(groups.map((g) => g.label)).toEqual(['Afinación', 'Carácter', 'Detección', 'MIDI']);
  });

  it('un parámetro nuevo (p. ej. `mode`) cae en Detección', () => {
    const specs = [...EFFECT_PARAMS.autotune, { key: 'mode', label: 'Modo', min: 0, max: 1, default: 0, options: ['Calidad', 'Directo'] }];
    const det = paramGroups(specs).find((g) => g.id === 'detection')!;
    expect(det.keys).toContain('mode');
  });

  it('latencia en ms y aviso por encima del umbral', () => {
    expect(latencyInfo(480, 48_000, false)).toMatchObject({ ms: 10, high: false, hint: null });
    const high = latencyInfo(1440, 48_000, true)!;
    expect(high.ms).toBeCloseTo(30);
    expect(high.high).toBe(true);
    expect(high.hint).toMatch(/Directo/);
    expect(latencyInfo(1440, 48_000, false)!.hint).not.toMatch(/Directo/);
    expect(latencyInfo(null, 48_000, false)).toBeNull();
  });
});

describe('avisos del panel', () => {
  const slot = (params: Record<string, number>) => ({ id: 's', kind: 'autotune' as const, enabled: true, mix: 1, params });
  it('Directo + transponer avisa de las formantes en cualquier cadena', () => {
    for (const chain of ['insert', 'input', 'channel'] as const) {
      expect(panelWarnings(slot({ mode: 1, transpose: 5 }), chain).map((w) => w.id)).toContain('directo-arrastra-formantes');
    }
  });
  it('«Calidad no es para el monitor» solo en la entrada', () => {
    expect(panelWarnings(slot({ mode: 0 }), 'input').map((w) => w.id)).toContain('calidad-no-es-para-monitor');
    expect(panelWarnings(slot({ mode: 0 }), 'insert').map((w) => w.id)).not.toContain('calidad-no-es-para-monitor');
  });
  it('los ajustes de fábrica no avisan de nada', () => {
    expect(panelWarnings(slot({}), 'input')).toEqual([]);
  });
});
