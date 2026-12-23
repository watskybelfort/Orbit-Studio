/**
 * La lista única de efectos (PLG-23, PLG-24), por sus módulos puros: dónde está
 * cada cadena y qué comando sale, dónde entra uno nuevo, qué dato enseña cada
 * fila, qué hace cada tecla y cuánto se desplaza la columna al abrir uno.
 */
import { afterEach, describe, expect, it } from 'vitest';
import {
  CHANNEL_SLOTS,
  EFFECT_PARAMS,
  INPUT_SLOTS,
  MIXER_SLOTS,
  applyCommand,
  createChannel,
  createEmptyProject,
  defaultEffectParams,
  setLocale,
  slotParamRef,
  type EffectKind,
  type EffectSlot,
  type Project,
} from '@orbit/core';
import {
  appendIndex,
  chainKey,
  chainOfKey,
  paramCommand,
  patchSlotCommand,
  readChain,
  setSlotCommand,
  slotMergeKey,
  type SlotAddress,
} from '../src/editors/fx-chain/chain-address';
import { chainOwner } from '../src/editors/fx-chain/chain-owner';
import { beforeAfterMove, rowAfter, rowKeyAction, type RowKey } from '../src/editors/fx-chain/fx-keys';
import { slotLive } from '../src/editors/fx-chain/fx-live';
import { newEffectSlot, newPluginSlot } from '../src/editors/fx-chain/new-slot';
import { revealDelta } from '../src/editors/fx-chain/reveal';
import { type PluginInfo } from '../src/state/plugins';
import { readSource } from './read-source';

afterEach(() => setLocale('es'));

let n = 0;
const fx = (kind: EffectKind, params: Record<string, number> = {}, over: Partial<EffectSlot> = {}): EffectSlot => ({
  id: `s${++n}`,
  kind,
  enabled: true,
  mix: 1,
  params: { ...defaultEffectParams(kind), ...params },
  ...over,
});

const INSERT: SlotAddress = { chain: 'insert', trackIndex: 2, slotIndex: 1 };
const INPUT: SlotAddress = { chain: 'input', trackIndex: 2, slotIndex: 1 };
const CHANNEL: SlotAddress = { chain: 'channel', channelId: 'c1', slotIndex: 1 };

function withChannel(): { project: Project; channelId: string } {
  const project = createEmptyProject();
  const channel = createChannel('synth', 0, 'Acordes');
  applyCommand(project, { type: 'addChannel', channel });
  return { project, channelId: channel.id };
}

describe('dónde está una cadena', () => {
  it('cada gesto sale con el comando de SU cadena', () => {
    const slot = fx('eq');
    expect(setSlotCommand(INSERT, slot)).toEqual({ type: 'setEffect', trackIndex: 2, slotIndex: 1, slot });
    expect(setSlotCommand(INPUT, null)).toEqual({ type: 'setInputEffect', trackIndex: 2, slotIndex: 1, slot: null });
    expect(setSlotCommand(CHANNEL, slot)).toEqual({ type: 'setChannelEffect', channelId: 'c1', slotIndex: 1, slot });
    expect(patchSlotCommand(INSERT, { enabled: false })).toEqual({ type: 'patchEffect', trackIndex: 2, slotIndex: 1, patch: { enabled: false } });
    expect(patchSlotCommand(INPUT, { mix: 0.5 })).toEqual({ type: 'patchInputEffect', trackIndex: 2, slotIndex: 1, patch: { mix: 0.5 } });
    expect(patchSlotCommand(CHANNEL, { mix: 0.5 })).toEqual({ type: 'patchChannelEffect', channelId: 'c1', slotIndex: 1, patch: { mix: 0.5 } });
    expect(paramCommand(INSERT, 'size', 1)).toEqual({ type: 'setEffectParam', trackIndex: 2, slotIndex: 1, key: 'size', value: 1 });
    expect(paramCommand(INPUT, 'size', 1)).toEqual({ type: 'setInputEffectParam', trackIndex: 2, slotIndex: 1, key: 'size', value: 1 });
    expect(paramCommand(CHANNEL, 'size', 1)).toEqual({ type: 'setChannelEffectParam', channelId: 'c1', slotIndex: 1, key: 'size', value: 1 });
  });

  it('el mismo hueco de dos cadenas no se funde en un paso de Deshacer ni comparte estado', () => {
    const at = [INSERT, INPUT, CHANNEL];
    expect(new Set(at.map((a) => slotMergeKey(a, 'mix'))).size).toBe(3);
    expect(new Set(at.map(chainKey)).size).toBe(3);
    expect(chainOfKey(chainKey(CHANNEL))).toEqual({ chain: 'channel', channelId: 'c1' });
    expect(chainOfKey(chainKey(INPUT))).toEqual({ chain: 'input', trackIndex: 2 });
    expect(['', 'otra:1', 'insert:'].map(chainOfKey)).toEqual([null, null, null]);
  });

  it('la entrada no se automatiza: se graba, no se reproduce', () => {
    // Y se automatiza por su id: la perilla sigue apuntando a ese efecto si se mueve.
    const slot = fx('reverb');
    expect(slotParamRef({ ...INSERT, slot }, 'size')).toEqual({ kind: 'effect', trackIndex: 2, slotIndex: 1, slotId: slot.id, param: 'size' });
    expect(slotParamRef({ ...CHANNEL, slot }, 'size')).toEqual({ kind: 'channelFx', channelId: 'c1', slotIndex: 1, slotId: slot.id, param: 'size' });
    expect(slotParamRef({ ...INPUT, slot }, 'size')).toBeNull();
  });

  it('se lee con todos sus huecos aunque el proyecto no los guarde', () => {
    const { project, channelId } = withChannel();
    expect(readChain(project, { chain: 'insert', trackIndex: 2 })).toEqual(Array(MIXER_SLOTS).fill(null));
    expect(readChain(project, { chain: 'input', trackIndex: 2 })).toEqual(Array(INPUT_SLOTS).fill(null));
    delete project.channels[channelId]!.fx; // un canal de antes de la v1.1
    expect(readChain(project, { chain: 'channel', channelId })).toEqual(Array(CHANNEL_SLOTS).fill(null));
    // Algo que ya no existe es una cadena vacía, no una pantalla en blanco.
    expect(readChain(project, { chain: 'channel', channelId: 'borrado' })).toHaveLength(CHANNEL_SLOTS);
    expect(readChain(project, { chain: 'insert', trackIndex: 999 })).toHaveLength(MIXER_SLOTS);
  });
});

describe('dónde entra uno nuevo', () => {
  const row = (text: string) => [...text].map((c) => (c === '.' ? null : fx('eq')));

  it('detrás del último, sin mover a nadie', () => {
    expect(appendIndex(row('....'))).toBe(0);
    expect(appendIndex(row('xx..'))).toBe(2);
    expect(appendIndex(row('x.x.'))).toBe(3);
  });

  it('con el último hueco ocupado, en el libre más cercano al final; llena, en ninguno', () => {
    expect(appendIndex(row('x..x'))).toBe(2);
    expect(appendIndex(row('.xxx'))).toBe(0);
    expect(appendIndex(row('xxxx'))).toBeNull();
  });

  it('con sus valores de fábrica; el Autotune, en la tonalidad del tema', () => {
    const project: Project = { ...createEmptyProject(), key: { root: 7, scale: 'Menor natural', source: 'manual' } };
    const add = (kind: EffectKind) => newEffectSlot(kind, project, INSERT);
    expect(add('eq')).toMatchObject({ kind: 'eq', enabled: true, params: defaultEffectParams('eq') });
    expect(add('autotune').params['root']).toBe(7);
    expect(add('eq').id).not.toBe(add('eq').id);
    const plugin = { id: 'tremolo', name: 'Tremolo', params: [{ key: 'rate', label: 'Rate', min: 0, max: 10, default: 4 }] } as unknown as PluginInfo;
    expect(newPluginSlot(plugin)).toMatchObject({ kind: 'plugin', pluginId: 'tremolo', params: { rate: 4 } });
  });

  it('una reverb no tapa el sonido al que se le pone; en un retorno, solo ella', () => {
    const project = createEmptyProject();
    const mix = () => [INSERT, INPUT, CHANNEL].map((at) => newEffectSlot('reverb', project, at).mix);
    expect(mix()).toEqual([0.25, 0.25, 0.25]);
    applyCommand(project, { type: 'setSend', trackIndex: 1, target: 2, level: 0.7 });
    expect(mix()).toEqual([1, 0.25, 0.25]);
    expect(newEffectSlot('compressor', project, CHANNEL).mix).toBe(1);
  });
});

describe('el dato vivo de la fila', () => {
  const NB = '\u00a0';

  it('dice qué está haciendo cada efecto', () => {
    expect(slotLive(fx('compressor', { threshold: -18 }))).toBe(`\u221218${NB}dB`);
    expect(slotLive(fx('limiter', { ceiling: -0.3 }))).toBe(`\u22120,3${NB}dB`);
    expect(slotLive(fx('reverb', {}, { mix: 0.22 }))).toBe(`22${NB}%`);
    expect(slotLive(fx('autofilter', { cutoff: 1250 }))).toBe(`1,25${NB}kHz`);
    expect(slotLive(fx('stereo', { width: 0 }))).toBe('Mono');
    expect(slotLive(fx('eq'))).toBe('Plano');
    expect(slotLive(fx('eq', { midGain: 3 }))).toBe(`1${NB}banda`);
    expect(slotLive(fx('eq', { midGain: 3, lowGain: -2, hpFreq: 90 }))).toBe(`3${NB}bandas`);
    expect(slotLive(fx('delay', { time: 0 }))).toBe(EFFECT_PARAMS.delay.find((s) => s.key === 'time')!.options![0]);
  });

  it('en inglés, con punto y sin espacio antes del tanto por ciento', () => {
    setLocale('en');
    expect(slotLive(fx('limiter', { ceiling: -0.3 }))).toBe(`\u22120.3${NB}dB`);
    expect(slotLive(fx('reverb', {}, { mix: 0.25 }))).toBe('25%');
  });

  it('ningún efecto deja un dato roto, ni sin sus parámetros', () => {
    for (const kind of Object.keys(EFFECT_PARAMS) as EffectKind[]) {
      for (const slot of [fx(kind), { ...fx(kind), params: {} }]) {
        const text = slotLive(slot);
        expect(text, kind).not.toMatch(/undefined|NaN|Infinity/);
        expect(text.length, `${kind}: «${text}»`).toBeLessThanOrEqual(16);
      }
    }
  });

  it('un plugin enseña la mezcla solo si no está entera', () => {
    expect(slotLive(fx('plugin'))).toBe('');
    expect(slotLive(fx('plugin', {}, { mix: 0.5 }))).toBe(`50${NB}%`);
  });

  it('uno de una versión más nueva no enseña nada, y no rompe', () => {
    for (const kind of ['multibanda-2028', 'constructor']) expect(slotLive({ ...fx('eq'), kind: kind as EffectKind })).toBe('');
  });
});

describe('de quién es la cadena', () => {
  it('la de un canal suena en su pista EFECTIVA: la del bus de su carpeta, no el Master', () => {
    const { project, channelId } = withChannel();
    expect(chainOwner(project, { chain: 'channel', channelId })).toMatchObject({ name: 'Acordes', track: 0 });
    applyCommand(project, {
      type: 'addChannelGroup',
      group: { id: 'g1', name: 'Melodías', color: '#888', collapsed: false, mute: false, solo: false, busTrack: 5 },
      members: [channelId],
    });
    expect(project.channels[channelId]!.mixerTrack).toBe(0);
    expect(chainOwner(project, { chain: 'channel', channelId }).track).toBe(5);
  });

  it('se sabe que es una voz por su nombre o por el de su pista', () => {
    const { project, channelId } = withChannel();
    expect(chainOwner(project, { chain: 'insert', trackIndex: 3 }).voice).toBe(false);
    applyCommand(project, { type: 'patchMixerTrack', trackIndex: 3, patch: { name: 'Voz principal' } });
    expect(chainOwner(project, { chain: 'insert', trackIndex: 3 })).toMatchObject({ name: 'Voz principal', voice: true, track: 3 });
    expect(chainOwner(project, { chain: 'input', trackIndex: 3 }).voice).toBe(true);
    applyCommand(project, { type: 'patchChannel', channelId, patch: { mixerTrack: 3 } });
    expect(chainOwner(project, { chain: 'channel', channelId }).voice).toBe(true);
  });
});

describe('la lista con el teclado', () => {
  const key = (k: string, mods: Partial<RowKey> = {}): RowKey => ({ key: k, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...mods });

  it('flechas, Inicio y Fin recorren; Espacio enciende; Supr quita', () => {
    expect(['ArrowUp', 'ArrowDown', 'Home', 'End', ' ', 'Delete', 'Enter', 'a'].map((k) => rowKeyAction(key(k)))).toEqual([
      'up', 'down', 'first', 'last', 'toggle', 'remove', null, null,
    ]);
  });

  it('Alt lo cambia de sitio y Ctrl copia, corta, pega y duplica; lo demás es de otro', () => {
    expect(rowKeyAction(key('ArrowUp', { altKey: true }))).toBe('moveUp');
    expect(rowKeyAction(key('ArrowDown', { altKey: true }))).toBe('moveDown');
    expect(['c', 'x', 'v', 'd', 'C'].map((k) => rowKeyAction(key(k, { ctrlKey: true })))).toEqual(['copy', 'cut', 'paste', 'duplicate', 'copy']);
    for (const mod of ['ctrlKey', 'altKey', 'shiftKey', 'metaKey'] as const) expect(rowKeyAction(key('Delete', { [mod]: true }))).toBeNull();
    for (const mod of ['ctrlKey', 'shiftKey', 'metaKey'] as const) expect(rowKeyAction(key('ArrowUp', { [mod]: true }))).toBeNull();
    expect(rowKeyAction(key('v', { ctrlKey: true, shiftKey: true }))).toBeNull();
    expect(rowKeyAction(key('c'))).toBeNull();
  });

  it('subir y bajar un puesto; en el extremo, nada', () => {
    const ids = ['a', 'b', 'c'];
    expect(beforeAfterMove(ids, 'b', 'moveUp')).toBe('a');
    expect(beforeAfterMove(ids, 'a', 'moveDown')).toBe('c');
    expect(beforeAfterMove(ids, 'b', 'moveDown')).toBeNull();
    expect(beforeAfterMove(ids, 'a', 'moveUp')).toBeUndefined();
    expect(beforeAfterMove(ids, 'c', 'moveDown')).toBeUndefined();
  });

  it('no da la vuelta en los extremos', () => {
    expect(rowAfter('up', 0, 4)).toBe(0);
    expect(rowAfter('down', 3, 4)).toBe(3);
    expect(rowAfter('down', 1, 4)).toBe(2);
    expect(rowAfter('first', 3, 4)).toBe(0);
    expect(rowAfter('last', 0, 4)).toBe(3);
    expect(rowAfter('copy', 1, 4)).toBeNull();
  });
});

describe('abrir un efecto lo trae a la vista', () => {
  const column = { top: 100, bottom: 500 };

  it('si ya se ve entero, no se mueve nada', () => {
    expect(revealDelta({ top: 200, bottom: 300 }, column)).toBe(0);
  });

  it('baja lo justo para enseñar el final, y sube si empieza por encima', () => {
    expect(revealDelta({ top: 400, bottom: 560 }, column)).toBe(60);
    expect(revealDelta({ top: 60, bottom: 160 }, column)).toBe(-40);
  });

  it('si no cabe, manda su principio: la fila que se pulsó', () => {
    expect(revealDelta({ top: 300, bottom: 900 }, column)).toBe(200);
  });
});

describe('una sola lista', () => {
  it('el Mixer y el Editor de canal pintan la misma, y ninguno guarda la suya', () => {
    const panel = readSource('editors/mixer/ChainPanel.tsx');
    const tab = readSource('editors/channel/FxTab.tsx');
    expect(tab).toContain("<FxChain at={{ chain: 'channel', channelId: channel.id }} />");
    // La entrada, encima: es lo primero que atraviesa la voz.
    const input = panel.indexOf("<FxChain at={{ chain: 'input', trackIndex }} />");
    expect(input).toBeGreaterThan(0);
    expect(panel.indexOf("<FxChain at={{ chain: 'insert', trackIndex }} />")).toBeGreaterThan(input);
    for (const src of [panel, tab]) expect(src).not.toMatch(/setEffect|setInputEffect|setChannelEffect|patchEffect/);
  });
});
