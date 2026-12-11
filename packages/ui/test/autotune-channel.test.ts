/**
 * Panel del Autotune sobre un efecto PROPIO de canal (`Channel.fx`, pestaña
 * Efectos del Editor de canal): qué comando del bus sale de cada gesto y que
 * deshace en un paso. Se aplica sobre un `ProjectStore` de verdad.
 *
 * Y el cableado de `FxTab.tsx`, leído como texto (sin montar React): el nombre
 * de un autotune abre el panel con `chain="channel"` en vez de desplegar las
 * perillas en línea.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  AUTOTUNE_PRESETS,
  ProjectStore,
  createChannel,
  matchAutotunePreset,
  newId,
  type EffectSlot,
} from '@orbit/core';
import {
  automationRef,
  fullParams,
  midiSourceCommand,
  midiToggleCommand,
  paramCommand,
  paramMergeKey,
  presetCommand,
  readAutotuneSlot,
  resetMaskCommand,
  specFor,
  type SlotAddress,
} from '../src/editors/autotune/autotune-actions';

function setup() {
  const store = new ProjectStore();
  const voz = createChannel('synth', 0, 'Voz');
  const lead = createChannel('synth', 0, 'Lead');
  for (const ch of [voz, lead]) {
    store.project.channels[ch.id] = ch;
    store.project.channelOrder.push(ch.id);
  }
  const slot: EffectSlot = { id: newId(), kind: 'autotune', enabled: true, mix: 1, params: { root: 2, scale: 1 } };
  store.dispatch({ type: 'setChannelEffect', channelId: voz.id, slotIndex: 1, slot });
  const addr: SlotAddress = { chain: 'channel', channelId: voz.id, slotIndex: 1 };
  return { store, addr, voz: voz.id, lead: lead.id, slotId: slot.id };
}

describe('autotune de canal: dónde vive', () => {
  it('lo lee de `channel.fx`, y null si el canal, el hueco o el efecto no cuadran', () => {
    const s = setup();
    expect(readAutotuneSlot(s.store.project, s.addr)?.id).toBe(s.slotId);
    expect(readAutotuneSlot(s.store.project, { ...s.addr, slotIndex: 0 })).toBeNull();
    expect(readAutotuneSlot(s.store.project, { ...s.addr, channelId: s.lead })).toBeNull();
    expect(readAutotuneSlot(s.store.project, { ...s.addr, channelId: 'no-existe' })).toBeNull();
    s.store.dispatch({
      type: 'setChannelEffect',
      channelId: s.voz,
      slotIndex: 1,
      slot: { id: newId(), kind: 'reverb', enabled: true, mix: 1, params: {} },
    });
    expect(readAutotuneSlot(s.store.project, s.addr)).toBeNull();
  });
});

describe('autotune de canal: parámetros', () => {
  it('perilla → setChannelEffectParam, y deshace', () => {
    const s = setup();
    const cmd = paramCommand(s.addr, 'speed', 40);
    expect(cmd).toEqual({ type: 'setChannelEffectParam', channelId: s.voz, slotIndex: 1, key: 'speed', value: 40 });
    s.store.dispatch(cmd);
    expect(readAutotuneSlot(s.store.project, s.addr)!.params['speed']).toBe(40);
    s.store.undo();
    expect(readAutotuneSlot(s.store.project, s.addr)!.params['speed']).toBeUndefined();
  });

  it('la clave de fusión es la de la pestaña Efectos (`chfx:`): mismo paso aquí o allí', () => {
    expect(paramMergeKey({ chain: 'channel', channelId: 'c1', slotIndex: 1 }, 'speed')).toBe('chfx:c1:1:speed');
  });

  it('automatizable como `channelFx`; los params `static` no', () => {
    const addr: SlotAddress = { chain: 'channel', channelId: 'c1', slotIndex: 1 };
    expect(automationRef(addr, specFor('speed')!)).toEqual({ kind: 'channelFx', channelId: 'c1', slotIndex: 1, param: 'speed' });
    expect(automationRef(addr, { key: 'range', static: true })).toBeUndefined();
    // Los otros dos orígenes no cambian: inserto automatizable, entrada no.
    expect(automationRef({ chain: 'insert', trackIndex: 2, slotIndex: 0 }, specFor('speed')!)).toEqual({
      kind: 'effect',
      trackIndex: 2,
      slotIndex: 0,
      param: 'speed',
    });
    expect(automationRef({ chain: 'input', trackIndex: 2, slotIndex: 0 }, specFor('speed')!)).toBeUndefined();
  });

  it('«Volver a la escala» pone noteMask a 0 en el canal', () => {
    const s = setup();
    s.store.dispatch(paramCommand(s.addr, 'noteMask', 0b101));
    s.store.dispatch(resetMaskCommand(s.addr));
    expect(readAutotuneSlot(s.store.project, s.addr)!.params['noteMask']).toBe(0);
  });
});

describe('autotune de canal: presets', () => {
  it('un preset es UN paso de undo, con sub-comandos de canal', () => {
    const s = setup();
    const before = { ...readAutotuneSlot(s.store.project, s.addr)!.params };
    const preset = AUTOTUNE_PRESETS.find((p) => p.id === 'natural')!;
    const cmd = presetCommand(s.addr, readAutotuneSlot(s.store.project, s.addr)!, preset.id)!;
    if (cmd.type !== 'batch') throw new Error('se esperaba batch');
    expect(cmd.commands.every((c) => c.type === 'setChannelEffectParam')).toBe(true);
    s.store.dispatch(cmd, { label: 'preset' });
    const slot = readAutotuneSlot(s.store.project, s.addr)!;
    expect(matchAutotunePreset(fullParams(slot))?.id).toBe('natural');
    expect(slot.params['root']).toBe(2);
    expect(s.store.undo()).toBe(true);
    expect(readAutotuneSlot(s.store.project, s.addr)!.params).toEqual(before);
  });
});

describe('autotune de canal: modo MIDI', () => {
  it('elegir canal reescribe el slot entero (mismo id) y deshace en un paso', () => {
    const s = setup();
    const slot = readAutotuneSlot(s.store.project, s.addr)!;
    const cmd = midiSourceCommand(s.addr, s.lead, slot);
    expect(cmd.type).toBe('setChannelEffect');
    s.store.dispatch(cmd);
    const after = readAutotuneSlot(s.store.project, s.addr)!;
    expect(after.midiSource).toBe(s.lead);
    // Mismo id: el motor reutiliza la instancia (y el medidor sigue vigilándola).
    expect(after.id).toBe(s.slotId);
    expect(after.params).toEqual(slot.params);
    // No comparte objetos con el slot anterior (el inverso lo necesita intacto).
    expect(after.params).not.toBe(slot.params);
    s.store.dispatch(midiSourceCommand(s.addr, null, after));
    expect(Object.hasOwn(readAutotuneSlot(s.store.project, s.addr)!, 'midiSource')).toBe(false);
    s.store.undo();
    expect(readAutotuneSlot(s.store.project, s.addr)!.midiSource).toBe(s.lead);
    s.store.undo();
    expect(readAutotuneSlot(s.store.project, s.addr)!.midiSource).toBeUndefined();
  });

  it('sin el slot actual no hay comando de canal (no se inventa uno a ciegas)', () => {
    const s = setup();
    expect(() => midiSourceCommand(s.addr, s.lead)).toThrow();
  });

  it('encender el modo MIDI sin canal pone param y canal en el MISMO paso', () => {
    const s = setup();
    const slot = readAutotuneSlot(s.store.project, s.addr)!;
    s.store.dispatch(paramCommand(s.addr, 'speed', 25));
    const fresh = readAutotuneSlot(s.store.project, s.addr)!;
    const cmd = midiToggleCommand(s.addr, fresh, true, s.lead);
    expect(cmd.type).toBe('setChannelEffect');
    s.store.dispatch(cmd);
    const after = readAutotuneSlot(s.store.project, s.addr)!;
    expect(after.params['midi']).toBe(1);
    expect(after.midiSource).toBe(s.lead);
    // Lo que había movido antes sigue (no se pisa con una copia vieja).
    expect(after.params['speed']).toBe(25);
    s.store.undo();
    const undone = readAutotuneSlot(s.store.project, s.addr)!;
    expect(undone.params['midi']).toBeUndefined();
    expect(undone.midiSource).toBeUndefined();
    expect(undone.params['speed']).toBe(25);
    // Apagar, o con canal ya puesto, es solo el parámetro.
    expect(midiToggleCommand(s.addr, slot, false, s.lead).type).toBe('setChannelEffectParam');
  });
});

describe('FxTab abre el panel del Autotune', () => {
  const src = readFileSync(fileURLToPath(new URL('../src/editors/channel/FxTab.tsx', import.meta.url)), 'utf8');

  it('el nombre de un autotune abre el panel flotante con chain="channel"', () => {
    expect(src).toMatch(/import \{ AutotunePanel \} from '\.\.\/autotune'/);
    expect(src).toMatch(/<AutotunePanel chain="channel" channelId=\{channel\.id\} slotIndex=\{tunePanel\.slot\} \/>/);
    expect(src).toMatch(/if \(slot\.kind === 'autotune'\) \{[\s\S]{0,300}setTunePanel\(/);
    // En una ventana flotante con sitio (la misma clase que en el Mixer).
    expect(src).toMatch(/className="at-popup"/);
  });

  it('un autotune no despliega las perillas sueltas en línea', () => {
    expect(src).toMatch(/expanded === i && slot\.kind !== 'autotune'/);
  });

  it('quitar el efecto o cambiar de canal cierra el panel', () => {
    expect(src).toMatch(/if \(tunePanel\?\.slot === i\) setTunePanel\(null\)/);
    expect(src).toMatch(/setTunePanel\(null\);\s*\}, \[channel\.id\]\)/);
  });
});
