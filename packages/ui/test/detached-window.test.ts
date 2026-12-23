/** Las ventanas sueltas (`shell/DetachedWindow.tsx`): lo que se rompe sin que nadie lo note en la principal. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mirrorStyles } from '../src/shell/mirror-styles';
import { sparingDetached, useDetachedStore } from '../src/state/detached';
import { applyLayoutWindows } from '../src/state/layouts';
import { useUiStore } from '../src/state/ui';
import { isMarkedMaximized } from '../src/state/window-restore';
import { initWorkspaceMemory, setWorkspaceMemory } from '../src/state/workspace-memory';
import { readSource } from './read-source';

describe('el alto de una ventana suelta', () => {
  it('no se mide en unidades de ventana: la escala de interfaz las multiplica', () => {
    // `zoom` en el <html> también escala `vh`. Con `100vh`, medido sobre una
    // ventana de 401 px: el pie caía en 501 al 125 % y en 602 al 150 %.
    const css = readSource('shell/detached.css').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(css).not.toMatch(/\d(?:d|s|l)?v(?:h|w|min|max|b|i)\b/);
    expect(css).toMatch(/\.detached-body \{[^}]*height: 100%;/);
  });
});

// ─── Lo justo de un documento para seguir sus hojas, sin jsdom ───────────────

class FakeNode {
  parent: FakeHead | null = null;
  textContent = '';
  href = '';
  private readonly listeners = new Map<string, () => void>();
  constructor(readonly tagName: string) {}
  get nextSibling(): FakeNode | null {
    const list = this.parent!.children;
    return list[list.indexOf(this) + 1] ?? null;
  }
  cloneNode(): FakeNode {
    return Object.assign(new FakeNode(this.tagName), { textContent: this.textContent, href: 'relativo.css' });
  }
  remove(): void {
    this.parent!.children.splice(this.parent!.children.indexOf(this), 1);
    this.parent = null;
  }
  addEventListener(type: string, fn: () => void): void {
    this.listeners.set(type, fn);
  }
  fire(type: string): void {
    this.listeners.get(type)!();
  }
}

class FakeHead {
  children: FakeNode[] = [];
  /** Cuántas veces se ha colocado algo: mover un <link> lo recarga. */
  inserts = 0;
  querySelectorAll(): FakeNode[] {
    return this.children.filter((n) => n.tagName !== 'BASE');
  }
  appendChild(node: FakeNode): void {
    this.insertBefore(node, null);
  }
  insertBefore(node: FakeNode, before: FakeNode | null): void {
    this.inserts++;
    if (node.parent) node.remove();
    node.parent = this;
    this.children.splice(before ? this.children.indexOf(before) : this.children.length, 0, node);
  }
}

const fakeDocument = () => {
  const head = new FakeHead();
  return { head, baseURI: 'file:///app/index.html', createElement: () => new FakeNode('BASE') };
};

const style = (css: string) => Object.assign(new FakeNode('STYLE'), { textContent: css });
const link = (href: string) => Object.assign(new FakeNode('LINK'), { href });

describe('los estilos de una ventana suelta (MEN-09)', () => {
  let changed: () => void;
  const disconnect = vi.fn();

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal(
      'MutationObserver',
      class {
        constructor(fn: () => void) {
          changed = fn;
        }
        observe() {}
        disconnect = disconnect;
      },
    );
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const rig = (...sheets: FakeNode[]) => {
    const main = fakeDocument();
    for (const s of sheets) main.head.appendChild(s);
    const child = fakeDocument();
    const mirror = mirrorStyles(main as unknown as Document, child as unknown as Document);
    const seen = () => child.head.children.map((n) => (n.tagName === 'STYLE' ? n.textContent : n.href));
    return { main, child, mirror, seen };
  };

  it('copia las que hay, con su ruta absoluta y detrás de la URL base', () => {
    const { seen } = rig(style('a{}'), link('file:///app/index.css'));
    expect(seen()).toEqual(['file:///app/index.html', 'a{}', 'file:///app/index.css']);
  });

  it('la hoja que llega después, con el código de un panel, también entra', () => {
    const { main, child, seen } = rig(link('file:///app/index.css'));
    const before = child.head.inserts;
    main.head.appendChild(link('file:///app/StemsPanel.css'));
    changed();
    expect(seen()).toEqual(['file:///app/index.html', 'file:///app/index.css', 'file:///app/StemsPanel.css']);
    expect(child.head.inserts - before, 'las que ya estaban no se tocan').toBe(1);
  });

  it('conserva el orden, quita la que se va y sigue la recarga en caliente', () => {
    const first = style('a{}');
    const last = style('z{}');
    const { main, seen } = rig(first, last);
    main.head.insertBefore(style('m{}'), last);
    changed();
    expect(seen().slice(1)).toEqual(['a{}', 'm{}', 'z{}']);
    first.remove();
    last.textContent = 'z{color:red}';
    changed();
    expect(seen().slice(1)).toEqual(['m{}', 'z{color:red}']);
  });

  it('el editor espera a que carguen; una que falla o no contesta no lo deja fuera', async () => {
    const { child, mirror } = rig(link('file:///a.css'), link('file:///b.css'));
    const shown = vi.fn();
    void mirror.ready().then(shown);
    child.head.children[1]!.fire('load');
    await vi.advanceTimersByTimeAsync(10);
    expect(shown).not.toHaveBeenCalled();
    child.head.children[2]!.fire('error');
    await vi.advanceTimersByTimeAsync(0);
    expect(shown).toHaveBeenCalledOnce();

    const stuck = vi.fn();
    void rig(link('file:///c.css')).mirror.ready().then(stuck);
    await vi.advanceTimersByTimeAsync(1000);
    expect(stuck).toHaveBeenCalledOnce();
  });

  it('DetachedWindow la sigue mientras vive, y la suelta al cerrarse', () => {
    const code = readSource('shell/DetachedWindow.tsx');
    expect(code).toMatch(/const styles = mirrorStyles\(document, child\.document\);/);
    expect(code).toMatch(/styles\.stop\(\);/);
    rig(style('a{}')).mirror.stop();
    expect(disconnect).toHaveBeenCalled();
  });
});

describe('las sueltas que vuelven al arrancar', () => {
  const box = { open: true, x: 40, y: 40, w: 700, h: 500 };
  const set = vi.fn((_patch: Record<string, unknown>) => undefined);

  beforeEach(() => {
    set.mockClear();
    const saved = {
      workspaceLayout: { stems: { ...box, max: true }, nova: box },
      detachedWindows: ['stems', 'history', 'no-existe'],
    };
    vi.stubGlobal('window', { orbit: { settings: { get: async () => saved, set } } });
  });
  afterEach(() => {
    setWorkspaceMemory(false);
    useDetachedStore.setState({ detached: {} });
    vi.unstubAllGlobals();
  });

  it('salen en el mismo paso que el resto del escritorio: ninguna asoma antes dentro de Orbit', async () => {
    const inside: string[] = [];
    // React pinta en la microtarea que sigue a un cambio del store.
    const look = () => {
      const { windows } = useUiStore.getState();
      const { detached } = useDetachedStore.getState();
      for (const id of ['stems', 'history'] as const) if (windows[id].open && !detached[id]) inside.push(id);
    };
    const off = useUiStore.subscribe(() => queueMicrotask(look));
    await initWorkspaceMemory();
    off();
    expect(inside).toEqual([]);
    expect(useDetachedStore.getState().detached).toEqual({ stems: true, history: true });
    // También la que el escritorio guardado tenía cerrada: fuera pero cerrada no se vería.
    const { windows } = useUiStore.getState();
    expect([windows.stems.open, windows.history.open, windows.nova.open]).toEqual([true, true, true]);
    expect(set.mock.calls.filter(([patch]) => 'detachedWindows' in patch), 'restaurar no se guarda a sí mismo').toEqual([]);
  });

  it('la pantalla de inicio recoge lo de dentro, no lo de fuera', async () => {
    await initWorkspaceMemory();
    useUiStore.getState().closeWindow('history'); // fuera, pero la cerró la persona
    const seen: boolean[] = [];
    const off = useUiStore.subscribe(() => queueMicrotask(() => seen.push(useUiStore.getState().windows.stems.open)));
    sparingDetached(() => applyLayoutWindows({ playlist: box }));
    await Promise.resolve();
    off();
    const { windows } = useUiStore.getState();
    expect([windows.stems.open, windows.history.open, windows.nova.open]).toEqual([true, false, false]);
    expect(seen, 'ni se cierra un momento: su ventana se perdería').not.toContain(false);
    expect(readSource('App.tsx')).toMatch(/function showStartScreen\(\): void \{\s*sparingDetached\(/);
  });

  it('la que estaba maximizada dentro lo sigue estando cuando vuelve', async () => {
    await initWorkspaceMemory();
    expect(isMarkedMaximized('stems')).toBe(true);
  });
});
