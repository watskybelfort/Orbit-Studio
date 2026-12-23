/**
 * Un fallo al pintar se queda en su ventana (90 §8.1).
 *
 * Sin barrera, React desmonta el árbol entero: un efecto desconocido abierto en
 * la pestaña «Efectos» dejaba la página en blanco con la canción sonando. Aquí
 * se comprueba lo que puede perderse sin que nadie lo note —que una ventana
 * nueva entre sin barrera—; que la excepción se queda donde toca se ve en la
 * app, rompiendo las veintiuna con el patrón sonando.
 */

import { createElement, isValidElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { CrashNotice, ErrorBoundary, type CrashView } from '../src/shell/ErrorBoundary';
import { WINDOW_IDS } from '../src/state/ui';
import { readSource } from './read-source';

/** Etiquetas JSX que quedan FUERA de toda barrera, en el trozo de código dado. */
function outside(code: string, tag: RegExp): string[] {
  const out: string[] = [];
  let depth = 0;
  for (const m of code.matchAll(new RegExp(`<ErrorBoundary\\b|</ErrorBoundary>|${tag.source}`, 'g'))) {
    if (m[0] === '</ErrorBoundary>') depth--;
    else if (m[0] === '<ErrorBoundary') depth++;
    else if (depth === 0) out.push(m[0]);
  }
  expect(depth, 'barreras sin cerrar').toBe(0);
  return out;
}

/** El cuerpo de una función de nivel superior: hasta la llave en la primera columna. */
function functionBody(code: string, name: string): string {
  const start = code.indexOf(`function ${name}(`);
  expect(start, name).toBeGreaterThan(-1);
  return code.slice(start, code.indexOf('\n}\n', start));
}

describe('ninguna ventana sin barrera', () => {
  const workspace = readSource('shell/Workspace.tsx');

  it('cada ventana del catálogo se pinta dentro de un InternalWindow, y solo ahí', () => {
    for (const id of WINDOW_IDS) {
      expect(workspace.match(new RegExp(`<InternalWindow id="${id}"`, 'g')), id).toHaveLength(1);
    }
    const area = workspace.slice(workspace.indexOf('<WorkspaceArea>'), workspace.indexOf('</WorkspaceArea>'));
    const loose = area.replace(/<InternalWindow\b[\s\S]*?<\/InternalWindow>/g, '');
    expect([...loose.matchAll(/<([A-Z]\w*)/g)].map((m) => m[1])).toEqual(['WorkspaceArea', 'WorkspaceWelcome']);
  });

  it('InternalWindow pinta su contenido dentro de la barrera, acoplada y suelta', () => {
    const code = readSource('shell/InternalWindow.tsx');
    expect(code.match(/\{children\}/g)).toHaveLength(2);
    expect(outside(code, /\{children\}/)).toEqual([]);
    // Por dentro del marco: con la cabecera viva, la ventana rota se cierra y se mueve.
    expect(outside(code, /<header\b/)).toEqual(['<header']);
  });

  it('los paneles flotantes también', () => {
    expect(outside(readSource('widgets/FloatingPanel.tsx'), /\{children\}/)).toEqual([]);
  });
});

describe('la raíz', () => {
  const app = readSource('App.tsx');

  it('cada pieza de la app lleva la suya: un diálogo no puede tumbarla entera', () => {
    // OverlayHosts pone una por anfitrión; el separador y el icono son de una línea.
    const allowed = new Set(['<OverlayHosts', '<PanelSplitter', '<IconClose']);
    expect(outside(functionBody(app, 'AppShell'), /<[A-Z]\w*/).filter((tag) => !allowed.has(tag))).toEqual([]);
    expect(outside(readSource('shell/OverlayHosts.tsx'), /<[A-Z]\w*/)).toEqual([]);
  });

  it('el arranque va por ENCIMA de la barrera de lo que se ve: volver a abrir no arranca otra vez', () => {
    const runtime = functionBody(app, 'AppRuntime');
    expect(outside(runtime, /<AppShell\b/)).toEqual([]);
    for (const once of ['checkRecovery()', 'initWorkspaceMemory()', 'decideStartup({', 'useShortcuts()', 'onSaveAndClose(']) {
      expect(runtime, once).toContain(once);
      expect(functionBody(app, 'AppShell'), once).not.toContain(once);
    }
    expect(outside(functionBody(app, 'App'), /<AppRuntime\b/)).toEqual([]);
    expect(app.match(/fallback=\{\(view\) => <AppCrash \{\.\.\.view\} \/>\}/g)).toHaveLength(2);
  });

  it('la pantalla de la raíz deja guardar una copia, y su barra de título no la tumba a ella', () => {
    const crash = readSource('shell/AppCrash.tsx');
    expect(crash).toContain("tr('Guardar una copia', 'Save a copy')");
    expect(outside(crash, /<TitleBar\b/)).toEqual([]);
  });
});

describe('el aviso', () => {
  const view = (again = false): CrashView => ({
    crash: { error: new Error('x'), at: 0, componentStack: null },
    again,
    reopen: () => undefined,
  });
  const html = (place: 'window' | 'panel' | 'bar' | 'loose', again = false) =>
    renderToStaticMarkup(createElement(CrashNotice, { name: 'Mixer', place, view: view(again) }));

  it('dice qué ha fallado y da las dos salidas', () => {
    expect(html('window')).toMatch(/role="alert".*Esta ventana ha fallado.*Volver a abrir.*Copiar el error/s);
    expect(html('panel')).toContain('Este panel ha fallado');
    expect(html('bar')).toContain('Esta barra ha fallado');
    // Sin hueco propio no se sabe cuál es: lo dice.
    expect(html('loose')).toContain('«Mixer» ha fallado');
    expect(html('window', true)).toContain('Ha vuelto a fallar');
  });

  it('una barrera con fallo pinta el aviso; con «Volver a abrir», otra vez el contenido', () => {
    const boundary = new ErrorBoundary({ name: 'Mixer', children: 'contenido' });
    expect(boundary.render()).toBe('contenido');

    boundary.setState = (next) => {
      Object.assign(boundary.state, typeof next === 'function' ? next(boundary.state, boundary.props) : next);
    };
    // `throw undefined` también es un fallo: no se decide por el valor lanzado.
    Object.assign(boundary.state, ErrorBoundary.getDerivedStateFromError(undefined));
    boundary.componentDidCatch(undefined, { componentStack: '\n    at Mixer' });
    const notice = boundary.render() as ReactElement<{ view: CrashView }>;
    expect(isValidElement(notice)).toBe(true);
    expect(notice.props.view.again).toBe(false);
    expect(notice.props.view.crash.componentStack).toContain('at Mixer');

    notice.props.view.reopen();
    expect(boundary.render()).toBe('contenido');

    // Y si lo primero que hace es volver a fallar, el aviso lo dice.
    Object.assign(boundary.state, ErrorBoundary.getDerivedStateFromError(new Error('x')));
    expect((boundary.render() as ReactElement<{ view: CrashView }>).props.view.again).toBe(true);
  });

  it('«Cerrar» suelta lo que tenía abierto antes de volver a montarlo', () => {
    const onClose = vi.fn();
    const boundary = new ErrorBoundary({ name: 'Acerca de', place: 'loose', onClose, children: null });
    boundary.setState = (next) => {
      Object.assign(boundary.state, next);
    };
    Object.assign(boundary.state, ErrorBoundary.getDerivedStateFromError(new Error('x')));
    (boundary.render() as ReactElement<{ onClose: () => void }>).props.onClose();
    expect(onClose).toHaveBeenCalledOnce();
    expect(boundary.state.crash).toBeNull();
  });
});
