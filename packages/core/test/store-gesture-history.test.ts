/**
 * Auditoría 2026-12-17:
 * - 03-H3: el undo agrupaba los arrastres por reloj (800 ms), no por gesto.
 *   `beginGesture`/`endGesture`/`sealMerge` cierran el gesto de verdad.
 * - 01-H2: los pasos de un colaborador expulsaban del tope de 500 los tuyos.
 * - 01-H7: podar ramas en cada dispatch con el historial lleno.
 * - 01-H9: un listener roto en replaceProject/dropBranch cortaba el aviso.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEmptyProject, ProjectStore } from '../src';

afterEach(() => {
  vi.useRealTimers();
});

function tempo(store: ProjectStore, t: number, mergeKey = 'tempo', origin = 'local') {
  store.dispatch({ type: 'setTempo', tempo: t }, { mergeKey, origin });
}

describe('03-H3: gestos explícitos en el historial', () => {
  it('un gesto con una pausa de más de 800 ms sigue siendo UN paso de undo', () => {
    vi.useFakeTimers();
    const store = new ProjectStore(createEmptyProject('g'));
    const t0 = store.project.tempo;
    store.beginGesture();
    tempo(store, 100);
    vi.advanceTimersByTime(2000);
    tempo(store, 110);
    vi.advanceTimersByTime(1500);
    tempo(store, 120);
    store.endGesture();
    expect(store.history.length).toBe(1);
    expect(store.undo()).toBe(true);
    expect(store.project.tempo).toBe(t0);
  });

  it('sin gesto, la misma pausa parte el arrastre (comportamiento por tiempo intacto)', () => {
    vi.useFakeTimers();
    const store = new ProjectStore(createEmptyProject('g'));
    tempo(store, 100);
    tempo(store, 105);
    vi.advanceTimersByTime(2000);
    tempo(store, 110);
    expect(store.history.length).toBe(2);
  });

  it('dos gestos seguidos en menos de 800 ms son DOS pasos', () => {
    vi.useFakeTimers();
    const store = new ProjectStore(createEmptyProject('g'));
    const t0 = store.project.tempo;
    store.beginGesture();
    tempo(store, 100);
    store.endGesture();
    vi.advanceTimersByTime(100);
    store.beginGesture();
    tempo(store, 130);
    store.endGesture();
    expect(store.history.length).toBe(2);
    store.undo();
    expect(store.project.tempo).toBe(100);
    store.undo();
    expect(store.project.tempo).toBe(t0);
  });

  it('sealMerge cierra la ráfaga sin gesto (el onCommit de un widget)', () => {
    const store = new ProjectStore(createEmptyProject('g'));
    tempo(store, 100);
    store.sealMerge();
    tempo(store, 101);
    expect(store.history.length).toBe(2);
  });

  it('un gesto funde por mergeKey: dos claves en el mismo gesto son dos entradas', () => {
    const store = new ProjectStore(createEmptyProject('g'));
    store.beginGesture();
    tempo(store, 100, 'a');
    store.dispatch({ type: 'setSwing', swing: 0.2 }, { mergeKey: 'b' });
    tempo(store, 105, 'a');
    store.dispatch({ type: 'setSwing', swing: 0.3 }, { mergeKey: 'b' });
    store.endGesture();
    expect(store.history.length).toBe(2);
    expect(store.project.tempo).toBe(105);
  });

  it('un gesto de un origen no funde lo de otro origen', () => {
    const store = new ProjectStore(createEmptyProject('g'));
    store.beginGesture('local');
    tempo(store, 100, 'k', 'local');
    tempo(store, 101, 'k', 'claude');
    tempo(store, 102, 'k', 'local');
    store.endGesture('local');
    expect(store.history.filter((e) => e.origin === 'local').length).toBe(1);
    expect(store.isGestureOpen()).toBe(false);
  });

  it('el gesto se funde con su entrada aunque llegue un remoto en medio', () => {
    const store = new ProjectStore(createEmptyProject('g'));
    const t0 = store.project.tempo;
    store.beginGesture();
    tempo(store, 100);
    store.dispatch({ type: 'setSwing', swing: 0.4 }, { origin: 'remote:B' });
    tempo(store, 120);
    store.endGesture();
    expect(store.history.filter((e) => e.origin === 'local').length).toBe(1);
    store.undo();
    expect(store.project.tempo).toBe(t0);
    expect(store.project.swing).toBe(0.4);
  });

  it('el mergeKey llega a los listeners de comandos (undo/redo sin clave)', () => {
    const store = new ProjectStore(createEmptyProject('g'));
    const keys: (string | undefined)[] = [];
    store.subscribeCommands((_c, _o, _l, mk) => keys.push(mk));
    tempo(store, 100, 'perilla');
    store.undo();
    expect(keys).toEqual(['perilla', undefined]);
  });
});

describe('01-H2: el tope del historial expulsa primero lo remoto', () => {
  it('600 pasos de un colaborador no echan tus 10 pasos', () => {
    const store = new ProjectStore(createEmptyProject('h'));
    for (let i = 0; i < 10; i++) store.dispatch({ type: 'setSwing', swing: (i + 1) / 100 });
    for (let i = 0; i < 600; i++) store.dispatch({ type: 'setTempo', tempo: 60 + (i % 100) }, { origin: 'remote:A' });
    expect(store.history.length).toBe(500);
    expect(store.history.filter((e) => e.origin === 'local').length).toBe(10);
    let undos = 0;
    while (store.undo()) undos++;
    expect(undos).toBe(10);
    expect(store.project.swing).toBe(0);
  });

  it('sin remotos, el tope sigue sacando la más vieja', () => {
    const store = new ProjectStore(createEmptyProject('h'));
    for (let i = 0; i < 505; i++) store.dispatch({ type: 'setTempo', tempo: 60 + (i % 100) });
    expect(store.history.length).toBe(500);
  });
});

describe('01-H7: con el historial lleno y ramas, dispatch no poda en cada paso', () => {
  it('las ramas alcanzables sobreviven y no se poda si no cae ningún ancla', () => {
    const store = new ProjectStore(createEmptyProject('b'));
    for (let i = 0; i < 300; i++) store.dispatch({ type: 'setTempo', tempo: 60 + (i % 100) });
    // 150 ramas: deshacer uno y divergir.
    for (let i = 0; i < 150; i++) {
      store.undo();
      store.dispatch({ type: 'setSwing', swing: (i % 50) / 100 });
    }
    const ramas = store.branchCount;
    expect(ramas).toBeGreaterThan(0);
    // Sin anclas caídas no hay nada nuevo inalcanzable: no se poda. Antes se
    // podaba en cada dispatch (1,29 ms con 500 entradas y 200 ramas).
    const prune = vi.spyOn(store as unknown as { pruneUnreachableBranches: () => void }, 'pruneUnreachableBranches');
    for (let i = 0; i < 200; i++) store.dispatch({ type: 'setTempo', tempo: 61 + (i % 90) });
    expect(prune).not.toHaveBeenCalled();
    expect(store.branchCount).toBe(ramas);
    const tree = store.historyTree();
    expect(tree).toBeTruthy();
  });
});

describe('01-H9: listeners rotos no cortan replaceProject ni dropBranch', () => {
  it('replaceProject avisa a todos aunque uno lance', () => {
    const store = new ProjectStore(createEmptyProject('x'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    let avisados = 0;
    store.subscribe(() => {
      throw new Error('roto');
    });
    store.subscribe(() => {
      avisados++;
    });
    expect(() => store.replaceProject(createEmptyProject('y'))).not.toThrow();
    expect(avisados).toBe(1);
    expect(store.project.meta.title).toBe('y');
    warn.mockRestore();
  });

  it('dropBranch avisa a todos aunque uno lance', () => {
    const store = new ProjectStore(createEmptyProject('x'));
    store.dispatch({ type: 'setTempo', tempo: 100 });
    store.undo();
    store.dispatch({ type: 'setTempo', tempo: 110 });
    const branchId = store.historyTree().branches[0]!.id;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    let avisados = 0;
    store.subscribe(() => {
      throw new Error('roto');
    });
    store.subscribe(() => {
      avisados++;
    });
    expect(store.dropBranch(branchId)).toBe(true);
    expect(avisados).toBe(1);
    warn.mockRestore();
  });
});

describe('un arrastre con alguien editando a la vez', () => {
  const swing = (store: ProjectStore, v: number, mergeKey = 'swing') =>
    store.dispatch({ type: 'setSwing', swing: v }, { mergeKey, origin: 'remote:B' });

  it('los ticks del otro no parten el tuyo: un paso para cada uno', () => {
    const store = new ProjectStore(createEmptyProject('g'));
    const [tempo0, swing0] = [store.project.tempo, store.project.swing];
    for (let i = 0; i < 30; i++) {
      tempo(store, 100 + i);
      swing(store, i / 100);
    }
    expect(store.history.map((e) => e.origin)).toEqual(['local', 'remote:B']);
    expect(store.undo()).toBe(true);
    expect(store.project.tempo).toBe(tempo0);
    expect(store.project.swing).not.toBe(swing0);
  });

  it('si el otro toca LO MISMO, no se funde: el orden del historial es el real', () => {
    const store = new ProjectStore(createEmptyProject('g'));
    tempo(store, 100);
    tempo(store, 90, 'tempo', 'remote:B');
    tempo(store, 101);
    expect(store.history.length).toBe(3);
  });

  it('un paso propio distinto en medio sigue cortando la ráfaga', () => {
    const store = new ProjectStore(createEmptyProject('g'));
    tempo(store, 100);
    store.dispatch({ type: 'setSwing', swing: 0.1 });
    tempo(store, 101);
    expect(store.history.length).toBe(3);
  });
});
