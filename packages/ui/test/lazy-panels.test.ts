/**
 * Las 17 ventanas que no abren con el escritorio de fábrica llevan su código
 * aparte, para que no lo pague el arranque (H4 de la auditoría 2026-12-17: el
 * trozo inicial pasó de 2 238 540 B a 1 967 977 B).
 *
 * Y aun así abren LLENAS (MEN-17): con `lazy` y `Suspense` la primera vez
 * estaban vacías unos 300 ms, precargadas o no. Lo que puede estropearlo sin
 * que se note es volver a suspender, o que una ventana nueva se quede fuera de
 * la precarga.
 */

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { preloadInIdle } from '../src/shell/preload-queue';
import { preloadable } from '../src/shell/preloadable';
import { readSource } from './read-source';

const panels = readSource('shell/window-panels.ts');
const workspace = readSource('shell/Workspace.tsx');
const declared = [...panels.matchAll(/^export const (\w+) = preloadable\(\(\) => import\('([^']+)'\), '(\w+)'\);/gm)];

describe('código aparte', () => {
  it('los cuatro editores del flujo siguen en el trozo inicial', () => {
    for (const editor of ['ChannelRack', 'Playlist', 'PianoRoll', 'Mixer']) {
      expect(workspace).toMatch(new RegExp(`^import \\{ ${editor} \\} from`, 'm'));
    }
  });

  it('el resto se pide con import() y no por un barril', () => {
    expect(declared).toHaveLength(17);
    for (const [, local, path, exported] of declared) {
      expect(local).toBe(exported);
      expect(path!.endsWith(`/${exported}`)).toBe(true);
      // Ninguno vuelve a entrar por un import estático.
      expect(workspace).not.toMatch(new RegExp(`^import \\{[^}]*\\b${exported}\\b[^}]*\\} from '\\.\\./`, 'm'));
    }
  });

  it('todas se precargan, y cada una con el panel de SU ventana', () => {
    const queue = panels.slice(panels.indexOf('const PANELS'), panels.indexOf('};', panels.indexOf('const PANELS')));
    const queued = [...queue.matchAll(/^ {2}(\w+): (\w+),$/gm)].map((m) => [m[1], m[2]]);
    expect(queued.map(([, panel]) => panel).sort()).toEqual(declared.map((m) => m[1]).sort());
    for (const [id, panel] of queued) {
      expect(workspace, id).toMatch(new RegExp(`<InternalWindow id="${id}"[^>]*>\\s*<${panel} />`));
    }
  });

  it('nadie suspende al abrir una ventana', () => {
    for (const file of ['shell/Workspace.tsx', 'shell/InternalWindow.tsx', 'shell/preloadable.tsx', 'shell/window-panels.ts', 'shell/DetachedWindow.tsx']) {
      expect(readSource(file).replace(/\/\*[\s\S]*?\*\//g, ''), file).not.toMatch(/\blazy\(|<Suspense\b/);
    }
  });
});

describe('preloadable', () => {
  const Real = () => createElement('p', null, 'contenido');

  it('con el código en memoria, el primer pintado ya es el panel', async () => {
    const load = vi.fn(async () => ({ Real }));
    const Panel = preloadable(load, 'Real');
    expect(renderToStaticMarkup(createElement(Panel))).toContain('iw-skeleton');
    await Panel.preload();
    expect(renderToStaticMarkup(createElement(Panel))).toBe('<p>contenido</p>');
    await Panel.preload();
    expect(load, 'pedirlo de más no lo vuelve a pedir').toHaveBeenCalledOnce();
  });

  it('si no llegó, se puede volver a pedir («Volver a abrir»)', async () => {
    const load = vi.fn(async () => ({ Real })).mockRejectedValueOnce(new Error('sin archivo'));
    const Panel = preloadable(load, 'Real');
    await expect(Panel.preload()).rejects.toThrow('sin archivo');
    await Panel.preload();
    expect(renderToStaticMarkup(createElement(Panel))).toBe('<p>contenido</p>');
  });
});

describe('la cola de precarga', () => {
  const rig = (tasks: (() => Promise<unknown>)[]) => {
    let busy = false;
    const waiting: { kind: 'idle' | 'later'; run: () => void }[] = [];
    preloadInIdle(tasks, {
      busy: () => busy,
      idle: (run) => waiting.push({ kind: 'idle', run }),
      later: (run) => waiting.push({ kind: 'later', run }),
    });
    const step = async () => {
      const { kind, run } = waiting.shift()!;
      run();
      await Promise.resolve().then(() => undefined).then(() => undefined).then(() => undefined);
      return kind;
    };
    return { step, waiting, setBusy: (on: boolean) => (busy = on) };
  };

  it('uno por cada hueco libre, y uno que falla no para a los demás', async () => {
    const done: string[] = [];
    const { step, waiting } = rig([
      async () => void done.push('a'),
      async () => {
        throw new Error('no llegó');
      },
      async () => void done.push('c'),
    ]);
    expect(done).toEqual([]);
    await step();
    expect(done).toEqual(['a']);
    await step();
    await step();
    expect(done).toEqual(['a', 'c']);
    await step();
    expect(waiting).toEqual([]);
  });

  it('mientras suena o se graba no pide nada, y luego sigue por donde iba', async () => {
    const load = vi.fn(async () => undefined);
    const { step, waiting, setBusy } = rig([load, load]);
    await step();
    setBusy(true);
    await step();
    expect(waiting.map((w) => w.kind)).toEqual(['later']);
    await step();
    await step();
    expect(load).toHaveBeenCalledOnce();
    setBusy(false);
    await step();
    await step();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('señalar una ventana en un menú o en la barra pide ya su código', () => {
    expect(readSource('shell/menu-list.tsx')).toMatch(/onPointerEnter=\{\(\) => \{[^}]*item\.onPoint\?\.\(\);/);
    expect(readSource('shell/MenuBar.tsx')).toContain('pointWindow: (id) => void preloadWindow(id)');
    const nav = readSource('shell/StudioNavigation.tsx');
    expect(nav.match(/void preloadWindow\(/g)).toHaveLength(3);
  });
});
