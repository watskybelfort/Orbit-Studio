/**
 * Panel del Autotune sobre un efecto PROPIO de canal (`Channel.fx`, pestaña
 * Efectos del Editor de canal): qué comando del bus sale de cada gesto y que
 * deshace en un paso. Se aplica sobre un `ProjectStore` de verdad.
 *
 * Y el cableado de la lista de efectos, leído como texto (sin montar React): el
 * nombre de un autotune abre el panel con la dirección de su canal en vez de
 * desplegar las perillas en línea.
 */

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
import { readSource } from './read-source';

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

  it('automatizable como `channelFx`, por el id del efecto; los params `static` no', () => {
    const s = setup();
    const slot = readAutotuneSlot(s.store.project, s.addr)!;
    expect(automationRef(s.addr, slot, specFor('speed')!)).toEqual({ kind: 'channelFx', channelId: s.voz, slotIndex: 1, slotId: s.slotId, param: 'speed' });
    expect(automationRef(s.addr, slot, { key: 'range', static: true })).toBeUndefined();
    // Los otros dos orígenes no cambian: inserto automatizable, entrada no.
    expect(automationRef({ chain: 'insert', trackIndex: 2, slotIndex: 0 }, slot, specFor('speed')!)).toEqual({
      kind: 'effect',
      trackIndex: 2,
      slotIndex: 0,
      slotId: s.slotId,
      param: 'speed',
    });
    expect(automationRef({ chain: 'input', trackIndex: 2, slotIndex: 0 }, slot, specFor('speed')!)).toBeUndefined();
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
  it('elegir canal es un patch del slot (mismo id, params intactos) y deshace en un paso', () => {
    const s = setup();
    const slot = readAutotuneSlot(s.store.project, s.addr)!;
    const cmd = midiSourceCommand(s.addr, s.lead);
    expect(cmd.type).toBe('patchChannelEffect');
    s.store.dispatch(cmd);
    const after = readAutotuneSlot(s.store.project, s.addr)!;
    expect(after.midiSource).toBe(s.lead);
    // Mismo id: el motor reutiliza la instancia (y el medidor sigue vigilándola).
    expect(after.id).toBe(s.slotId);
    expect(after.params).toEqual(slot.params);
    s.store.dispatch(midiSourceCommand(s.addr, null));
    expect(Object.hasOwn(readAutotuneSlot(s.store.project, s.addr)!, 'midiSource')).toBe(false);
    s.store.undo();
    expect(readAutotuneSlot(s.store.project, s.addr)!.midiSource).toBe(s.lead);
    s.store.undo();
    expect(readAutotuneSlot(s.store.project, s.addr)!.midiSource).toBeUndefined();
  });

  it('encender el modo MIDI sin canal pone param y canal en el MISMO paso', () => {
    const s = setup();
    const slot = readAutotuneSlot(s.store.project, s.addr)!;
    s.store.dispatch(paramCommand(s.addr, 'speed', 25));
    const fresh = readAutotuneSlot(s.store.project, s.addr)!;
    const cmd = midiToggleCommand(s.addr, fresh, true, s.lead);
    expect(cmd.type).toBe('batch');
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

describe('la lista de efectos abre el panel del Autotune', () => {
  const list = readSource('editors/fx-chain/FxChain.tsx');

  it('también en el canal: la pestaña Efectos usa la misma lista, con su dirección', () => {
    expect(readSource('editors/channel/FxTab.tsx')).toContain("<FxChain at={{ chain: 'channel', channelId: channel.id }} />");
  });

  it('su nombre abre el panel flotante, el mismo que en el Mixer, y no despliega perillas', () => {
    expect(list).toMatch(/<FloatingPanel[\s\S]{0,400}memoryKey="autotune"[\s\S]{0,400}<AutotunePanel \{\.\.\.tuned\.at\} \/>/);
    expect(list).toMatch(/slot\.id === openId && slot\.kind !== 'autotune' && <FxEditor/);
  });

  it('quitar el efecto o cambiar de canal cierra el panel', () => {
    // Se guarda QUÉ efecto está abierto, no en qué hueco: si ya no está, no hay panel.
    expect(list).toContain('const tuned = rowOf(tune?.id);');
    expect(list).toContain('{tune && tuned && (');
    // Y otra cadena es otra lista, que empieza sin nada abierto.
    expect(list).toContain('<Chain key={chainKey(at)} at={at} />');
  });
});
