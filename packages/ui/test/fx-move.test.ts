/** Mudar, copiar y pegar efectos (PLG-18): qué comando sale y qué queda en cada cadena. */
import { beforeEach, describe, expect, it } from 'vitest';
import {
  applyCommand,
  chainOf,
  createEmptyProject,
  defaultEffectParams,
  type ChainRef,
  type EffectKind,
  type EffectSlot,
  type Project,
} from '@orbit/core';
import { copyToClipboard, cutId, losesSidechain, pasteCommand, useFxClipboard, valuesFor, type PasteWhere } from '../src/editors/fx-chain/fx-clipboard';
import { changes, dropBefore, edgeScroll } from '../src/editors/fx-chain/fx-drag';

const VOZ: ChainRef = { chain: 'insert', trackIndex: 1 };
const COROS: ChainRef = { chain: 'insert', trackIndex: 2 };
const ENTRADA: ChainRef = { chain: 'input', trackIndex: 1 };

const fx = (id: string, kind: EffectKind = 'eq', over: Partial<EffectSlot> = {}): EffectSlot => ({
  id, kind, enabled: true, mix: 1, params: defaultEffectParams(kind), ...over,
});
const kinds = (p: Project, at: ChainRef) => chainOf(p, at).flatMap((s) => (s ? [s.kind] : []));
const ids = (p: Project, at: ChainRef) => chainOf(p, at).flatMap((s) => (s ? [s.id] : []));

let project: Project;
const clip = () => useFxClipboard.getState().clip!;
function paste(at: ChainRef, where?: PasteWhere): void {
  const result = pasteCommand(project, at, clip(), where);
  if (!result || !('command' in result)) throw new Error(JSON.stringify(result));
  applyCommand(project, result.command);
}

beforeEach(() => {
  project = createEmptyProject();
  [fx('a'), fx('b', 'compressor', { sidechainSource: 3 }), fx('c', 'reverb')].forEach((slot, slotIndex) =>
    applyCommand(project, { type: 'setEffect', trackIndex: 1, slotIndex, slot }),
  );
  useFxClipboard.setState({ clip: null });
});

describe('copiar y pegar', () => {
  it('pega otro igual donde se le dice, con su propio id', () => {
    copyToClipboard(project, ['a'], 'EQ');
    paste(VOZ, { before: 'c' });
    expect(kinds(project, VOZ)).toEqual(['eq', 'compressor', 'eq', 'reverb']);
    expect(new Set(ids(project, VOZ)).size).toBe(4);
  });

  it('la cadena entera, en otra pista y en vez de lo que había', () => {
    applyCommand(project, { type: 'setEffect', trackIndex: 2, slotIndex: 0, slot: fx('z', 'delay') });
    copyToClipboard(project, ['a', 'b', 'c'], '3 efectos');
    paste(COROS, { replace: true });
    expect(kinds(project, COROS)).toEqual(['eq', 'compressor', 'reverb']);
    expect(kinds(project, VOZ)).toHaveLength(3);
  });

  it('si no caben todos no pega ninguno, y dice cuántos caben', () => {
    copyToClipboard(project, ['a', 'b', 'c'], '3 efectos');
    paste(ENTRADA);
    expect(pasteCommand(project, ENTRADA, clip())).toEqual({ full: { need: 3, free: 1 } });
  });

  it('un plugin del usuario no entra en la entrada', () => {
    applyCommand(project, { type: 'setEffect', trackIndex: 1, slotIndex: 0, slot: fx('p', 'plugin', { pluginId: 'x', params: {} }) });
    copyToClipboard(project, ['p'], 'Mío');
    expect(pasteCommand(project, ENTRADA, clip())).toEqual({ plugin: true });
  });

  it('a otro proyecto no se lleva la pista que escuchaba, y se avisa', () => {
    copyToClipboard(project, ['b'], 'Compresor');
    expect(losesSidechain(project, clip())).toBe(false);
    const other = createEmptyProject();
    expect(losesSidechain(other, clip())).toBe(true);
  });
});

describe('cortar', () => {
  it('no quita nada hasta pegar, y entonces se muda con su id', () => {
    copyToClipboard(project, ['b'], 'Compresor', true);
    expect(ids(project, VOZ)).toEqual(['a', 'b', 'c']);
    paste(COROS);
    expect(ids(project, VOZ)).toEqual(['a', 'c']);
    expect(ids(project, COROS)).toEqual(['b']);
  });

  it('si alguien lo quitó entre medias, se pega una copia', () => {
    copyToClipboard(project, ['b'], 'Compresor', true);
    applyCommand(project, { type: 'setEffect', trackIndex: 1, slotIndex: 1, slot: null });
    expect(cutId(project, clip())).toBeNull();
    paste(COROS);
    expect(kinds(project, COROS)).toEqual(['compressor']);
  });

  it('pegarlo donde está no hace nada, y no dice que no quepa', () => {
    copyToClipboard(project, ['c'], 'Reverb', true);
    expect(pasteCommand(project, VOZ, clip())).toBeNull();
  });
});

it('los ajustes solo se pegan en otro del mismo tipo', () => {
  copyToClipboard(project, ['a'], 'EQ');
  expect(valuesFor(clip(), fx('otro'))?.kind).toBe('eq');
  expect(valuesFor(clip(), fx('otro', 'reverb'))).toBeNull();
  copyToClipboard(project, ['a', 'b'], '2 efectos');
  expect(valuesFor(clip(), fx('otro'))).toBeNull();
});

describe('arrastrar', () => {
  const rows = [
    { id: 'a', top: 0, bottom: 32 },
    { id: 'b', top: 32, bottom: 64 },
  ];

  it('cae delante de la primera fila cuyo centro queda debajo del puntero', () => {
    expect([-5, 10, 20, 40, 50, 90].map((y) => dropBefore(rows, y))).toEqual(['a', 'a', 'b', 'b', null, null]);
    expect(dropBefore([], 10)).toBeNull();
  });

  it('cerca del borde la lista se desplaza hacia él; en medio, quieta', () => {
    const box = { top: 100, bottom: 300 };
    expect(edgeScroll(200, box)).toBe(0);
    expect(edgeScroll(105, box)).toBeLessThan(0);
    expect(edgeScroll(299, box)).toBeGreaterThan(edgeScroll(280, box));
    expect(edgeScroll(900, box)).toBe(edgeScroll(300, box));
  });

  it('soltarlo donde ya está no enseña línea; copiarlo, sí', () => {
    expect(changes(project, 'a', { into: VOZ, before: 'b', strip: null }, false)).toBe(false);
    expect(changes(project, 'a', { into: VOZ, before: 'b', strip: null }, true)).toBe(true);
    expect(changes(project, 'a', { into: VOZ, before: null, strip: null }, false)).toBe(true);
    expect(changes(project, 'a', { into: COROS, before: null, strip: 2 }, false)).toBe(true);
  });
});
