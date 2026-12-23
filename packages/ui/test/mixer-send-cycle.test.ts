import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { ProjectStore, addSendCommand, defaultEffectParams, tr } from '@orbit/core';
import { readSource } from './read-source';

// El callback real del TSX no necesita React ni DOM para comprobar su contrato.
const source = readFileSync(new URL('../src/editors/mixer/Mixer.tsx', import.meta.url), 'utf8');
const body = source.match(/const onToggleSend = useCallback\(\s*\(target: number\) => \{([\s\S]*?)\n {4}\},\s*\[selIndex\]/)?.[1];
if (!body) throw new Error('No se encontró el manejador real de los envíos del mixer');
// Lo que el manejador importa entra como parámetro: su texto se ejecuta suelto.
const run = new Function('store', 'selIndex', 'target', 'notifyBanner', 'tr', 'addSendCommand', body);
const toggle = (...args: unknown[]) => run(...args, tr, addSendCommand);

it('Ctrl+clic y menú comparten el rechazo del ciclo y muestran la causa', () => {
  const store = new ProjectStore();
  store.dispatch({ type: 'setRoute', trackIndex: 1, routeTo: 2 });
  const notify = vi.fn();
  expect(() => toggle(store, 2, 1, notify)).not.toThrow();
  expect(notify).toHaveBeenCalledWith(expect.stringMatching(/ciclo/));
  expect(store.project.mixer[2]!.sends).toEqual([]);
});

it('un envío válido se puede activar y quitar sin avisos de error', () => {
  const store = new ProjectStore();
  const notify = vi.fn();
  toggle(store, 1, 2, notify);
  expect(store.project.mixer[1]!.sends).toEqual([{ target: 2, level: 0.7 }]);
  toggle(store, 1, 2, notify);
  expect(store.project.mixer[1]!.sends).toEqual([]);
  expect(notify).not.toHaveBeenCalled();
});

it('el primer envío a una pista con su reverb puesta la deja sonar sola, en el mismo paso', () => {
  const store = new ProjectStore();
  const reverb = { id: 'rev', kind: 'reverb' as const, enabled: true, mix: 0.25, params: defaultEffectParams('reverb') };
  store.dispatch({ type: 'setEffect', trackIndex: 2, slotIndex: 0, slot: reverb });
  toggle(store, 1, 2, vi.fn());
  expect(store.project.mixer[2]!.slots[0]!.mix).toBe(1);
  store.undo();
  expect(store.project.mixer[2]!.slots[0]!.mix).toBe(0.25);
  expect(store.project.mixer[1]!.sends).toEqual([]);
});

it('en el editor de nodos un envío nace por el mismo sitio', () => {
  // Su otro `setSend` mueve el nivel de uno que ya está; el último lo quita.
  const graph = readSource('editors/graph/GraphEditor.tsx');
  expect(graph).toContain('store.dispatch(addSendCommand(project, index, target), {');
  expect(graph.match(/type: 'setSend'/g)).toHaveLength(2);
});
