/**
 * La cola de avisos (`state/toasts.ts`): las reglas que antes no existían
 * porque los avisos competían por un solo hueco con prioridad fija.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readSource } from './read-source';
import {
  MAX_VISIBLE,
  dismissToast,
  dismissToastByKey,
  expireToasts,
  lastLocalUndo,
  pushToast,
  runToastAction,
  toast,
  toastWithUndo,
  useToasts,
  visibleToasts,
  type Toast,
  type UndoableStore,
} from '../src/state/toasts';

let seq = 0;
function push(list: Toast[], input: Parameters<typeof pushToast>[1], now = 0): Toast[] {
  seq++;
  return pushToast(list, input, now, seq, seq).list;
}

describe('toasts: reductor puro', () => {
  it('un error no lo desplaza un info posterior', () => {
    let list: Toast[] = [];
    list = push(list, { text: 'El micro no abre', kind: 'error' });
    for (let i = 0; i < 5; i++) list = push(list, { text: `info ${i}` });
    const visible = visibleToasts(list);
    expect(visible).toHaveLength(MAX_VISIBLE);
    expect(visible[0]!.text).toBe('El micro no abre');
  });

  it('a igual gravedad, el más nuevo arriba; con más de tres el resto espera', () => {
    let list: Toast[] = [];
    for (let i = 0; i < 5; i++) list = push(list, { text: `n${i}` });
    expect(visibleToasts(list).map((t) => t.text)).toEqual(['n4', 'n3', 'n2']);
    // Al cerrar uno de arriba, sube el siguiente de la cola.
    const top = visibleToasts(list)[0]!;
    list = list.filter((t) => t.id !== top.id);
    expect(visibleToasts(list).map((t) => t.text)).toEqual(['n3', 'n2', 'n1']);
  });

  it('la misma dedupeKey actualiza el toast en vez de apilar otro', () => {
    let list: Toast[] = [];
    list = push(list, { text: 'Guardado en a.orbit', dedupeKey: 'file', kind: 'success' });
    const id = list[0]!.id;
    const r = pushToast(list, { text: 'Guardado en b.orbit', dedupeKey: 'file', kind: 'success' }, 10, 99, 99);
    expect(r.list).toHaveLength(1);
    expect(r.id).toBe(id);
    expect(r.list[0]!.text).toBe('Guardado en b.orbit');
    expect(r.list[0]!.at).toBe(10);
  });

  it('los errores son fijos; los info caducan a su ttl', () => {
    let list: Toast[] = [];
    list = push(list, { text: 'error', kind: 'error' }, 0);
    list = push(list, { text: 'info', ttlMs: 1000 }, 0);
    expect(expireToasts(list, 999).map((t) => t.text)).toEqual(['error', 'info']);
    expect(expireToasts(list, 1000).map((t) => t.text)).toEqual(['error']);
    expect(expireToasts(list, 1e9).map((t) => t.text)).toEqual(['error']);
  });

  it('un toast con acción vive más que uno sin ella', () => {
    const plain = push([], { text: 'a' })[0]!;
    const withAction = push([], { text: 'b', action: { label: 'Deshacer', run: () => undefined } })[0]!;
    expect(withAction.ttlMs).toBeGreaterThan(plain.ttlMs);
  });
});

describe('toasts: store y relojes', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useToasts.setState({ toasts: [] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('el ttl caduca solo con el reloj', () => {
    toast({ text: 'hola', ttlMs: 2000 });
    expect(useToasts.getState().toasts).toHaveLength(1);
    vi.advanceTimersByTime(1999);
    expect(useToasts.getState().toasts).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(useToasts.getState().toasts).toHaveLength(0);
  });

  it('actualizar por clave reinicia el reloj del aviso', () => {
    toast({ text: 'uno', ttlMs: 2000, dedupeKey: 'k' });
    vi.advanceTimersByTime(1500);
    toast({ text: 'dos', ttlMs: 2000, dedupeKey: 'k' });
    vi.advanceTimersByTime(1500);
    expect(useToasts.getState().toasts.map((t) => t.text)).toEqual(['dos']);
    vi.advanceTimersByTime(500);
    expect(useToasts.getState().toasts).toHaveLength(0);
  });

  it('cerrar por id y por clave', () => {
    const id = toast({ text: 'a', kind: 'error' });
    toast({ text: 'b', kind: 'error', dedupeKey: 'b' });
    dismissToast(id);
    dismissToastByKey('b');
    expect(useToasts.getState().toasts).toHaveLength(0);
  });

  it('la acción se ejecuta una vez y cierra el aviso', () => {
    const run = vi.fn();
    const id = toast({ text: 'x', action: { label: 'Ver', run } });
    runToastAction(id);
    runToastAction(id);
    expect(run).toHaveBeenCalledTimes(1);
    expect(useToasts.getState().toasts).toHaveLength(0);
  });
});

describe('toasts: Deshacer por el historial del bus de comandos', () => {
  beforeEach(() => useToasts.setState({ toasts: [] }));

  function fakeStore(): UndoableStore & { push: (origin?: string) => void } {
    const history: { id: string; origin: string }[] = [];
    let n = 0;
    const s = {
      get history() {
        return history as never;
      },
      undo: vi.fn((origin = 'local') => {
        for (let i = history.length - 1; i >= 0; i--) {
          if (history[i]!.origin === origin) {
            history.splice(i, 1);
            return true;
          }
        }
        return false;
      }),
      push: (origin = 'local') => {
        history.push({ id: `e${++n}`, origin });
      },
    };
    return s;
  }

  it('Deshacer llama a undo() si lo último local sigue siendo lo del aviso', () => {
    const store = fakeStore();
    store.push();
    const id = toastWithUndo('Consolidado', lastLocalUndo(store));
    // Un cambio de la sala no cuenta: no es del usuario.
    store.push('remote:ana');
    runToastAction(id);
    expect(store.undo).toHaveBeenCalledWith('local');
  });

  it('si el usuario ya hizo otra cosa, no deshace esa otra cosa: avisa', () => {
    const store = fakeStore();
    store.push();
    const id = toastWithUndo('Consolidado', lastLocalUndo(store));
    store.push();
    runToastAction(id);
    expect(store.undo).not.toHaveBeenCalled();
    expect(useToasts.getState().toasts.at(-1)?.kind).toBe('warning');
  });

  it('sin historial local no hay botón Deshacer', () => {
    const store = fakeStore();
    toastWithUndo('Hecho', lastLocalUndo(store));
    expect(useToasts.getState().toasts[0]!.actions).toEqual([]);
  });
});

describe('toasts: varias acciones en un mismo aviso', () => {
  beforeEach(() => useToasts.setState({ toasts: [] }));

  it('`action` y `actions` se suman, en ese orden', () => {
    const a = { label: 'Deshacer', run: () => undefined };
    const b = { label: 'No cuadrar más', run: () => undefined };
    const t = push([], { text: 'x', action: a, actions: [b] })[0]!;
    expect(t.actions.map((x) => x.label)).toEqual(['Deshacer', 'No cuadrar más']);
    expect(t.ttlMs).toBeGreaterThanOrEqual(8000);
  });

  it('la misma clave sustituye también las acciones', () => {
    let list = push([], { text: 'a', dedupeKey: 'k', actions: [{ label: 'Uno', run: () => undefined }] });
    list = push(list, { text: 'b', dedupeKey: 'k' });
    expect(list).toHaveLength(1);
    expect(list[0]!.actions).toEqual([]);
  });

  it('runToastAction ejecuta la acción pulsada (y solo esa) y cierra el aviso', () => {
    const first = vi.fn();
    const second = vi.fn();
    const id = toast({ text: 'x', actions: [{ label: 'A', run: first }, { label: 'B', run: second }] });
    runToastAction(id, 1);
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
    expect(useToasts.getState().toasts).toHaveLength(0);
  });

  it('toastWithUndo pone «Deshacer» primero y detrás las acciones de más', () => {
    const history = [{ id: 'e1', origin: 'local' }];
    const target = lastLocalUndo({ history: history as never, undo: vi.fn(() => true) });
    const off = vi.fn();
    toastWithUndo('Cuadrado a 140 BPM y Re menor', target, 'm', [{ label: 'No cuadrar más', run: off }]);
    const t = useToasts.getState().toasts[0]!;
    expect(t.text).toBe('Cuadrado a 140 BPM y Re menor');
    expect(t.actions.map((x) => x.label)).toEqual(['Deshacer', 'No cuadrar más']);
  });

  it('el cuadre al soltar es UN aviso con Deshacer y No cuadrar más', () => {
    const src = readSource('state/flow-match.ts');
    const body = src.slice(src.indexOf('function dispatchMatch'), src.indexOf('if (plan.suggestAdopt)'));
    expect(body).toContain('undoAction(undo)');
    expect(body).toContain("label: tr('No cuadrar más', 'Stop matching')");
    expect(body).not.toContain('Cuadre deshecho');
    expect(body.match(/toast\(\{ text, kind: 'success'/g)).toHaveLength(1);
  });

  it('ToastHost pinta un botón por acción y la cadena vocal del Mixer avisa con Deshacer', () => {
    expect(readSource('shell/ToastHost.tsx')).toContain('runToastAction(t.id, i)');
    expect(readSource('editors/mixer/ChainPanel.tsx')).toMatch(/toastWithUndo\(`\$\{label\}\.`, lastLocalUndo\(store\)/);
  });
});
