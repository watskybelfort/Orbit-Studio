/**
 * H4 de la auditoría 2026-12-17: los paneles que no abren en el escritorio de
 * fábrica se cargan perezosos (su código se pide al abrir la ventana), y la
 * ventana interna pone el Suspense. Medido con `npm run build`: el chunk
 * inicial del renderer pasó de 2 238 540 B a 1 967 977 B.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const src = (rel: string) => readFileSync(join(__dirname, '../src', rel), 'utf8');

describe('paneles perezosos', () => {
  const workspace = src('shell/Workspace.tsx');

  it('los cuatro editores del flujo siguen estáticos', () => {
    for (const editor of ['ChannelRack', 'Playlist', 'PianoRoll', 'Mixer']) {
      expect(workspace).toMatch(new RegExp(`^import \\{ ${editor} \\} from`, 'm'));
    }
  });

  it('el resto de paneles se pide con import() y no por un barril', () => {
    const lazyNames = [...workspace.matchAll(/^const (\w+) = lazyPanel\(\(\) => import\('([^']+)'\), '(\w+)'\);/gm)];
    expect(lazyNames.length).toBe(17);
    for (const [, local, path, exported] of lazyNames) {
      expect(local).toBe(exported);
      expect(path!.endsWith(`/${exported}`)).toBe(true);
      // Ninguno vuelve a entrar por un import estático en Workspace.
      expect(workspace).not.toMatch(new RegExp(`^import \\{[^}]*\\b${exported}\\b[^}]*\\} from`, 'm'));
    }
  });

  it('InternalWindow envuelve el cuerpo (y la desacoplada) en Suspense', () => {
    const win = src('shell/InternalWindow.tsx');
    expect(win).toMatch(/<div className="iw-body">\s*<ErrorBoundary name=\{title\}>\s*<Suspense fallback=\{null\}>\{children\}<\/Suspense>/);
    expect(win).toMatch(/<Suspense fallback=\{null\}>\{children\}<\/Suspense>\s*<\/ErrorBoundary>\s*<\/DetachedWindow>/);
  });
});
