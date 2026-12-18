import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  combineUndo,
  dismissToast,
  groupToast,
  runToastAction,
  toastGrouped,
  useToasts,
  type GroupedToastInput,
  type UndoTarget,
} from '../src/state/toasts';

/** Un historial de mentira: una pila de ids locales. */
function fakeHistory() {
  const stack: string[] = [];
  const add = (id: string): UndoTarget => {
    stack.push(id);
    return { canUndo: () => stack[stack.length - 1] === id, undo: () => void stack.pop() };
  };
  return { stack, add };
}

const added = (name: string, undo: UndoTarget | null): GroupedToastInput => ({
  groupKey: 'rack-add',
  text: `«${name}»: añadido al Channel Rack.`,
  groupText: (n) => `${n} sonidos añadidos al Channel Rack.`,
  undo,
  more: [{ label: 'Llevar a la Playlist', run: () => undefined }],
});

afterEach(() => {
  for (const t of useToasts.getState().toasts) dismissToast(t.id);
  vi.useRealTimers();
});

describe('avisos agrupados (crítico C-20)', () => {
  it('uno solo es el aviso de siempre, con sus acciones', () => {
    const h = fakeHistory();
    const { toast } = groupToast(null, added('Kick', h.add('a')));
    expect(toast.text).toBe('«Kick»: añadido al Channel Rack.');
    expect(toast.actions?.map((a) => a.label)).toEqual(['Deshacer', 'Llevar a la Playlist']);
  });

  it('el segundo seguido funde: «2 sonidos…», solo Deshacer, y ese Deshacer quita los dos', () => {
    const h = fakeHistory();
    const first = groupToast(null, added('Kick', h.add('a')));
    const second = groupToast(first.group, added('Clap', h.add('b')));
    expect(second.toast.text).toBe('2 sonidos añadidos al Channel Rack.');
    expect(second.toast.dedupeKey).toBe(first.toast.dedupeKey);
    expect(second.toast.actions?.map((a) => a.label)).toEqual(['Deshacer']);
    second.toast.actions![0]!.run();
    expect(h.stack).toEqual([]);
  });

  it('combineUndo no deshace lo que el usuario hizo después', () => {
    const h = fakeHistory();
    const a = h.add('a');
    const b = h.add('b');
    h.add('otra cosa');
    const both = combineUndo([a, b])!;
    expect(both.canUndo()).toBe(false);
  });

  it('por el store: cuatro seguidos son UN aviso; cerrado, el siguiente empieza de cero', () => {
    vi.useFakeTimers();
    const h = fakeHistory();
    for (const [i, name] of ['Kick', 'Clap', 'Hat', 'Open hat'].entries()) toastGrouped(added(name, h.add(String(i))));
    const list = useToasts.getState().toasts;
    expect(list).toHaveLength(1);
    expect(list[0]!.text).toBe('4 sonidos añadidos al Channel Rack.');
    runToastAction(list[0]!.id);
    expect(h.stack).toEqual([]);
    expect(useToasts.getState().toasts).toHaveLength(0);

    toastGrouped(added('808', h.add('x')));
    expect(useToasts.getState().toasts[0]!.text).toBe('«808»: añadido al Channel Rack.');
  });
});
