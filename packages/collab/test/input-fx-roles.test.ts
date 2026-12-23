/**
 * Efectos de entrada y tomas impresas (v3.20) en la sala: permisos por rol de los
 * comandos nuevos y convergencia de los que se reproducen en cada cliente.
 *
 * - La entrada del MASTER es del master: el invitado no la toca, como sus inserts.
 * - La de cualquier otra pista y las tomas impresas, sí: es lo que graba él.
 * - `usePrintedTake` copia la cadena a inserts con ids DETERMINISTAS: los dos
 *   clientes acaban con el mismo proyecto byte a byte.
 */

import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import {
  createEmptyProject,
  defaultEffectParams,
  parseProject,
  ProjectStore,
  serializeProject,
  type Clip,
  type Command,
  type EffectSlot,
  type Project,
} from '@orbit/core';
import { CommandLogBinding, type DeniedInfo } from '../src/command-log';
import { checkRole, masterHasAutotune, touchesMaster } from '../src/roles';

const autotune = (id = 'at'): EffectSlot => ({
  id, kind: 'autotune', enabled: true, mix: 1, params: defaultEffectParams('autotune'),
});

const COMANDOS_DE_ENTRADA = (trackIndex: number): Command[] => [
  { type: 'setInputEffect', trackIndex, slotIndex: 0, slot: autotune() },
  { type: 'patchInputEffect', trackIndex, slotIndex: 0, patch: { enabled: false } },
  { type: 'setInputEffectParam', trackIndex, slotIndex: 0, key: 'speed', value: 0 },
  { type: 'moveEffectToInput', trackIndex, slotIndex: 0 },
  { type: 'moveInputToEffect', trackIndex, slotIndex: 0 },
];

describe('checkRole con los comandos de entrada', () => {
  it('la entrada del master es del master: el invitado no, el productor sí', () => {
    for (const cmd of COMANDOS_DE_ENTRADA(0)) {
      expect(touchesMaster(cmd), cmd.type).toBe(true);
      const no = checkRole('invitado', cmd);
      expect(no.allowed, cmd.type).toBe(false);
      expect(no.reason).toMatch(/master/);
      expect(checkRole('productor', cmd).allowed, cmd.type).toBe(true);
    }
  });

  it('la entrada de otra pista: el invitado sí, el oyente no', () => {
    for (const cmd of COMANDOS_DE_ENTRADA(3)) {
      expect(checkRole('invitado', cmd).allowed, cmd.type).toBe(true);
      expect(checkRole('oyente', cmd).allowed, cmd.type).toBe(false);
    }
  });

  it('las tomas impresas son del clip: el invitado las conmuta, el oyente no', () => {
    const cmds: Command[] = [
      { type: 'usePrintedTake', clipId: 'c1', use: 'raw' },
      { type: 'setPrintedTake', clipId: 'c1', take: null },
    ];
    for (const cmd of cmds) {
      expect(touchesMaster(cmd)).toBe(false);
      expect(checkRole('invitado', cmd).allowed).toBe(true);
      expect(checkRole('oyente', cmd).allowed).toBe(false);
    }
  });

  it('masterHasAutotune también ve el Autotune de la ENTRADA del master (setProjectKey lo mueve)', () => {
    const p = createEmptyProject('Entrada');
    p.mixer[1]!.inputSlots = [autotune(), null, null, null];
    expect(masterHasAutotune(p)).toBe(false);
    p.mixer[0]!.inputSlots = [null, autotune(), null, null];
    expect(masterHasAutotune(p)).toBe(true);
    expect(checkRole('invitado', { type: 'setProjectKey', key: null }, { masterHasAutotune: masterHasAutotune(p) }).allowed).toBe(false);
  });
});

// ── En la sala ───────────────────────────────────────────────────────────────

function room(base: Project): { storeA: ProjectStore; storeB: ProjectStore; denied: DeniedInfo[] } {
  const storeA = new ProjectStore(parseProject(serializeProject(base)));
  const storeB = new ProjectStore(parseProject(serializeProject(base)));
  const docA = new Y.Doc();
  const docB = new Y.Doc();
  const origin = { link: true };
  docA.on('update', (u: Uint8Array, o: unknown) => {
    if (o !== origin) Y.applyUpdate(docB, u, origin);
  });
  docB.on('update', (u: Uint8Array, o: unknown) => {
    if (o !== origin) Y.applyUpdate(docA, u, origin);
  });
  const denied: DeniedInfo[] = [];
  new CommandLogBinding(storeA, docA, { name: 'Ana', color: '#e6675a' }, { getRole: () => 'productor' }).start();
  new CommandLogBinding(storeB, docB, { name: 'Beto', color: '#5aa9e6' }, {
    isHost: () => false,
    getRole: () => 'invitado',
    onDenied: (info) => denied.push(info),
  }).start();
  return { storeA, storeB, denied };
}

/** Proyecto con una toma impresa: clip c1 en un carril que va a la pista 2. */
function conToma(): Project {
  const p = createEmptyProject('Toma');
  p.samples['raw'] = { id: 'raw', name: 'cruda', path: '/tmp/raw.wav', hash: 'raw', duration: 8 };
  p.samples['imp'] = { id: 'imp', name: 'impresa', path: '/tmp/imp.wav', hash: 'imp', duration: 8 };
  const lane = Object.values(p.playlistTracks)[0]!;
  lane.mixerTrack = 2;
  const clip: Clip = { id: 'c1', kind: 'audio', playlistTrackId: lane.id, start: 0, length: 16, muted: false, sampleId: 'imp' };
  p.clips['c1'] = clip;
  p.printedTakes = { c1: { clipId: 'c1', rawSampleId: 'raw', printedSampleId: 'imp', chain: [autotune('at1')] } };
  return p;
}

describe('CommandLogBinding con efectos de entrada y tomas impresas', () => {
  it('el invitado pasa el Autotune de su pista a la entrada y llega al productor', () => {
    const base = createEmptyProject('Sala');
    base.mixer[2]!.slots[0] = autotune();
    const { storeA, storeB, denied } = room(base);
    storeB.dispatch({ type: 'moveEffectToInput', trackIndex: 2, slotIndex: 0 });
    expect(storeA.project.mixer[2]!.inputSlots![0]?.id).toBe('at');
    expect(denied).toHaveLength(0);
    expect(serializeProject(storeA.project)).toBe(serializeProject(storeB.project));
  });

  it('el invitado no toca la entrada del master: se deshace en su store y no entra al log', () => {
    const { storeA, storeB, denied } = room(createEmptyProject('Sala'));
    storeB.dispatch({ type: 'setInputEffect', trackIndex: 0, slotIndex: 0, slot: autotune() });
    expect(storeA.project.mixer[0]!.inputSlots).toBeUndefined();
    expect(storeB.project.mixer[0]!.inputSlots).toBeUndefined();
    expect(denied).toHaveLength(1);
  });

  it('en un mismo arrastre, lo que no puede tocar se quita y lo que sí se queda, aquí y en Deshacer', () => {
    const { storeA, storeB, denied } = room(createEmptyProject('Sala'));
    const volume = (trackIndex: number, value: number) =>
      storeB.dispatch({ type: 'patchMixerTrack', trackIndex, patch: { volume: value } }, { mergeKey: 'faders' });
    const before = serializeProject(storeB.project);
    storeB.beginGesture();
    volume(2, 0.3);
    volume(0, 0.1);
    volume(3, 0.4);
    volume(0, 0.2);
    storeB.endGesture();
    expect(denied).toHaveLength(2);
    expect([2, 3].map((i) => storeB.project.mixer[i]!.volume)).toEqual([0.3, 0.4]);
    expect(serializeProject(storeA.project)).toBe(serializeProject(storeB.project));
    expect(storeB.history).toHaveLength(1);
    expect(storeB.undo()).toBe(true);
    expect(serializeProject(storeB.project)).toBe(before);
    expect(serializeProject(storeA.project)).toBe(before);
    expect(storeB.redo()).toBe(true);
    expect(serializeProject(storeA.project)).toBe(serializeProject(storeB.project));
    expect(denied).toHaveLength(2);
  });

  it('usar la voz cruda converge: los dos clientes con los mismos inserts copiados', () => {
    const { storeA, storeB, denied } = room(conToma());
    storeB.dispatch({ type: 'usePrintedTake', clipId: 'c1', use: 'raw' });
    expect(denied).toHaveLength(0);
    expect(storeA.project.clips['c1']!.sampleId).toBe('raw');
    expect(storeA.project.mixer[2]!.slots[0]?.id).toBe('at1@c1');
    expect(serializeProject(storeA.project)).toBe(serializeProject(storeB.project));
  });
});
