/**
 * Una sola tonalidad (crítica G2): el Editor de audio decía «Do menor (deducida
 * del audio del beat)», el transporte «Sin tonalidad», la Cadena vocal avisaba
 * de La menor y el Autotune metido a mano entraba en La menor.
 *
 * Aquí, sin DOM:
 * - la regla de cuándo lo leído del beat se queda como tonalidad del tema
 *   (`state/beat-key.ts`) y que el paso es UN undo que arrastra los Autotune;
 * - `adoptBeatKey` / `readBeatKey` (`state/flow-tune.ts`) contra el store real;
 * - el Autotune insertado a mano y la Cadena vocal sin tonalidad;
 * - el selector de tonalidad del transporte con «Leer del beat»;
 * - y el cableado, leído del código fuente de verdad.
 */

import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  AUTOTUNE_SCALES,
  createEmptyProject,
  defaultEffectParams, freshEffectParams,
  projectKeyFromDetection,
  ProjectStore,
  type ProjectKey,
} from '@orbit/core';
import { adoptDetectedKeyCommand, adoptedKeyMessage } from '../src/state/beat-key';
import {
  insertEffectParams,
  UNKNOWN_KEY_LABEL,
  vocalChainPlan,
} from '../src/editors/mixer/vocal-chain';
import { newEffectSlot } from '../src/editors/fx-chain/new-slot';
import { keyMenuItems } from '../src/shell/transport-menus';
import { readSource } from './read-source';

const doMenor = projectKeyFromDetection(0, 'minor', 'audio', 0.7);

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// La primera carga de la app, en frío, cuesta segundos: fuera del cronómetro de la primera prueba.
beforeAll(async () => {
  await import('../src/state/app');
  vi.resetModules();
});

describe('lo leído del beat se queda como la tonalidad del tema', () => {
  it('solo si el tema no tiene ninguna, y nunca una elegida a mano', () => {
    expect(adoptDetectedKeyCommand({}, doMenor)).toEqual({ type: 'setProjectKey', key: doMenor });
    expect(adoptDetectedKeyCommand({}, null)).toBeNull();
    const manual: ProjectKey = { root: 7, scale: 'Mayor', source: 'manual' };
    expect(adoptDetectedKeyCommand({ key: manual }, doMenor)).toBeNull();
    // Una detección anterior tampoco se discute al leer: para eso está «Detectar».
    expect(adoptDetectedKeyCommand({ key: projectKeyFromDetection(2, 'minor', 'midi', 0.2) }, doMenor)).toBeNull();
    // Lo que llega marcado como manual no es una detección.
    expect(adoptDetectedKeyCommand({}, { ...doMenor, source: 'manual' })).toBeNull();
    expect(adoptedKeyMessage(doMenor)).toBe('Tonalidad del tema: Do menor natural (leída del beat).');
  });

  it('es UN paso de undo y lleva a la tonalidad el Autotune que estaba en la de fábrica', () => {
    const p = createEmptyProject('Una tonalidad');
    p.mixer[1]!.slots[0] = { id: 'at', kind: 'autotune', enabled: true, mix: 1, params: defaultEffectParams('autotune') };
    const store = new ProjectStore(p);
    const command = adoptDetectedKeyCommand(store.project, doMenor)!;
    store.dispatch(command, { label: 'Tonalidad del tema leída del beat' });
    expect(store.project.key).toMatchObject({ root: 0, scale: 'Menor natural', source: 'audio' });
    const slot = store.project.mixer[1]!.slots[0]!;
    expect(slot.params['root']).toBe(0);
    expect(AUTOTUNE_SCALES[slot.params['scale']!]).toBe('Menor natural');
    store.undo();
    expect(store.project.key).toBeUndefined();
    expect(store.project.mixer[1]!.slots[0]!.params['root']).toBe(9);
  });
});

describe('adoptBeatKey y readBeatKey contra el store de la app', () => {
  async function rig() {
    vi.resetModules();
    vi.stubGlobal('window', { orbit: { settings: { get: async () => ({}), set: async () => ({}) } } });
    vi.stubGlobal('navigator', {});
    const core = await import('@orbit/core');
    const app = await import('../src/state/app');
    const flow = await import('../src/state/flow-tune');
    app.store.replaceProject(core.createEmptyProject('Beat'));
    return { app, flow };
  }

  it('fija la tonalidad si no hay, con su paso de undo; no pisa una manual', async () => {
    const { app, flow } = await rig();
    expect(flow.adoptBeatKey(doMenor, { quiet: true })).toBe(true);
    expect(app.store.project.key).toMatchObject({ root: 0, source: 'audio' });
    expect(app.store.history.at(-1)?.label).toBe('Tonalidad del tema leída del beat');
    app.store.undo();
    expect(app.store.project.key).toBeUndefined();

    app.store.dispatch({ type: 'setProjectKey', key: { root: 7, scale: 'Mayor', source: 'manual' } });
    expect(flow.adoptBeatKey(doMenor, { quiet: true })).toBe(false);
    expect(app.store.project.key).toMatchObject({ root: 7, source: 'manual' });
  });

  it('con tonalidad del tema, readBeatKey la devuelve sin analizar nada', async () => {
    const { app, flow } = await rig();
    app.store.dispatch({ type: 'setProjectKey', key: doMenor });
    const before = app.store.history.length;
    await expect(flow.readBeatKey()).resolves.toEqual({ key: app.store.project.key, origin: 'tema', adopted: false });
    expect(app.store.history.length).toBe(before);
  });
});

describe('el Autotune y la Cadena vocal miran la tonalidad del tema', () => {
  it('el Autotune insertado a mano entra en la tonalidad del tema', () => {
    const params = insertEffectParams('autotune', { key: { root: 0, scale: 'Menor natural', source: 'audio' } });
    expect(params['root']).toBe(0);
    expect(AUTOTUNE_SCALES[params['scale']!]).toBe('Menor natural');
    // El resto de perillas, las de fábrica.
    expect(params['speed']).toBe(defaultEffectParams('autotune')['speed']);
    // Sin tonalidad, las de fábrica (y las sigue cuando se lea del beat).
    expect(insertEffectParams('autotune', {})).toEqual(defaultEffectParams('autotune'));
    // Los demás efectos no cambian.
    expect(insertEffectParams('reverb', { key: doMenor })).toEqual(freshEffectParams('reverb'));
  });

  it('sin tonalidad, la Cadena vocal no afirma La menor', () => {
    const plan = vocalChainPlan('trap', {});
    expect(plan.keyFromProject).toBe(false);
    expect(plan.keyLabel).toBe(UNKNOWN_KEY_LABEL);
    expect(plan.items[0]!.why).not.toMatch(/La menor/);
    expect(plan.items[0]!.why).toContain(UNKNOWN_KEY_LABEL);
    expect(vocalChainPlan('trap', { key: doMenor }).keyLabel).toBe('Do menor natural');
  });

  it('el selector del transporte ofrece «Leer del beat» cuando no hay tonalidad', () => {
    const readBeat = vi.fn();
    const items = keyMenuItems(undefined, { set: vi.fn(), detect: vi.fn(), readBeat });
    const item = items.find((i) => i.label === 'Leer del beat')!;
    expect(item.disabled).toBe(false);
    item.action!();
    expect(readBeat).toHaveBeenCalledOnce();
    expect(keyMenuItems(doMenor, { set: vi.fn(), detect: vi.fn(), readBeat }).find((i) => i.label === 'Leer del beat')!.disabled).toBe(true);
    // Sin la acción, la entrada no sale (quien pinta el menú aún no la pasa).
    expect(keyMenuItems(undefined, { set: vi.fn(), detect: vi.fn() }).some((i) => i.label === 'Leer del beat')).toBe(false);
  });

  it('cableado: el Mixer y el Editor de canal insertan con la tonalidad; la vista previa lee del beat', () => {
    // La lista es una sola para los dos y pone cada efecto con `newEffectSlot`.
    const song = { ...createEmptyProject(), key: doMenor };
    expect(newEffectSlot('autotune', song, { chain: 'insert', trackIndex: 1 }).params).toEqual(insertEffectParams('autotune', song));
    expect(readSource('editors/fx-chain/FxChain.tsx')).toContain('newEffectSlot(kind, store.project, at, preset)');
    const chain = readSource('editors/mixer/ChainPanel.tsx');
    expect(chain).toContain('Leer del beat');
    expect(chain).toContain('readBeatKey()');
    expect(chain).not.toMatch(/el Orbit Tune afina a \{vocalPlan\.keyLabel\}/);
    const panel = readSource('editors/audio/TunePanel.tsx');
    expect(panel).toContain('adoptBeatKey(proposeKey(store.project, harmony).key)');
  });

  it('cableado: el selector del transporte pasa «Leer del beat» (readBeatKey) al menú', () => {
    const record = readSource('shell/RecordMenu.tsx');
    expect(record).toContain('readBeat: () => void readProjectKeyFromBeat()');
    expect(record).toContain('await readBeatKey()');
  });
});
