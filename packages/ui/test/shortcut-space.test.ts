import { describe, expect, it, vi } from 'vitest';
import { stripTypeScriptTypes } from 'node:module';
import { runInNewContext } from 'node:vm';
import { isModalOpen, shouldForwardDetachedKey, shouldHandleRecordAgainKey, shouldHandleRecordKey, shouldHandleTransportSpace, trackClicks } from '../src/hooks/shortcut-space';
import { readSource } from './read-source';

function node(tagName?: string, attributes: Record<string, string> = {}, parentElement?: ReturnTypeNode): ReturnTypeNode {
  return { tagName, parentElement, getAttribute: (name) => attributes[name] ?? null };
}
interface ReturnTypeNode {
  tagName?: string;
  parentElement?: ReturnTypeNode;
  getAttribute: (name: string) => string | null;
  isContentEditable?: boolean;
}
const space = (target: unknown, defaultPrevented = false) => ({ code: 'Space', defaultPrevented, target });

describe('BUG043: Espacio pertenece primero al control enfocado', () => {
  it.each(['BUTTON', 'INPUT', 'TEXTAREA', 'SELECT', 'SUMMARY', 'AUDIO', 'VIDEO'])('respeta el control nativo %s', (tag) => {
    expect(shouldHandleTransportSpace(space(node(tag)))).toBe(false);
  });

  it.each(['button', 'slider', 'menuitem', 'checkbox', 'radio', 'switch', 'tab', 'option', 'combobox', 'listbox', 'spinbutton', 'textbox', 'searchbox', 'treeitem', 'menuitemcheckbox', 'menuitemradio'])('respeta el widget con role=%s', (role) => {
    expect(shouldHandleTransportSpace(space(node('DIV', { role })))).toBe(false);
  });

  it('respeta descendientes SVG y texto de un botón o un widget', () => {
    const svg = node('path', {}, node('svg', {}, node('BUTTON')));
    const text = node(undefined, {}, node('SPAN', {}, node('DIV', { role: 'button' })));
    expect(shouldHandleTransportSpace(space(svg))).toBe(false);
    expect(shouldHandleTransportSpace(space(text))).toBe(false);
  });

  it.each(['', 'true', 'plaintext-only'])('respeta texto editable heredado (%s)', (value) => {
    const text = node(undefined, {}, node('SPAN', {}, node('DIV', { contenteditable: value })));
    expect(shouldHandleTransportSpace(space(text))).toBe(false);
  });

  it('respeta isContentEditable y la frontera contenteditable=false', () => {
    expect(shouldHandleTransportSpace(space({ isContentEditable: true }))).toBe(false);
    const locked = node('DIV', { contenteditable: 'false' }, node('DIV', { contenteditable: 'true' }));
    expect(shouldHandleTransportSpace(space(node('CANVAS', {}, locked)))).toBe(true);
    expect(shouldHandleTransportSpace(space(node('BUTTON', {}, locked)))).toBe(false);
  });

  it('deja enlaces con href en su propio contexto, sin convertir anclas vacías en widgets', () => {
    expect(shouldHandleTransportSpace(space(node('A', { href: '/help' })))).toBe(false);
    expect(shouldHandleTransportSpace(space(node('A')))).toBe(true);
  });

  it('el transporte conserva Espacio en canvas y regiones normales de edición', () => {
    expect(shouldHandleTransportSpace(space(node('CANVAS', {}, node('DIV', { role: 'group' }))))).toBe(true);
    expect(shouldHandleTransportSpace(space(node('DIV', { tabindex: '0' })))).toBe(true);
    expect(shouldHandleTransportSpace(space(null))).toBe(true);
  });

  it('no consume eventos cancelados ni otras teclas', () => {
    expect(shouldHandleTransportSpace(space(node('CANVAS'), true))).toBe(false);
    expect(shouldHandleTransportSpace({ ...space(node('CANVAS')), code: 'Enter' })).toBe(false);
  });

  it('mantener Espacio pulsado no alterna el transporte en cada autorepetición', () => {
    expect(shouldHandleTransportSpace({ ...space(node('CANVAS')), repeat: true })).toBe(false);
    expect(shouldHandleTransportSpace({ ...space(node('CANVAS')), repeat: false })).toBe(true);
  });
});

describe('tras un clic con el ratón, Espacio vuelve a ser del transporte', () => {
  function windowLike() {
    const listeners = new Map<string, (event: unknown) => void>();
    const win = {
      document: { activeElement: null as unknown },
      addEventListener: (type: string, listener: (event: unknown) => void) => void listeners.set(type, listener),
      removeEventListener: (type: string) => void listeners.delete(type),
    };
    const stop = trackClicks(win as unknown as Window);
    return {
      listeners,
      stop,
      click: (focused: ReturnTypeNode) => {
        win.document.activeElement = focused;
        listeners.get('pointerup')!({});
      },
      key: (key: string) => listeners.get('keydown')!({ key }),
    };
  }

  it('en el LED de un canal y en una perilla, también en una ventana suelta', () => {
    const win = windowLike();
    const led = node('BUTTON');
    win.click(led);
    expect(shouldHandleTransportSpace(space(led))).toBe(true);
    expect(shouldForwardDetachedKey(space(led))).toBe(true);
    const knob = node('svg', { role: 'slider' });
    win.click(knob);
    expect(shouldHandleTransportSpace(space(knob))).toBe(true);
    // El anterior ya no es lo último que se tocó.
    expect(shouldHandleTransportSpace(space(led))).toBe(false);
    win.stop();
    expect(win.listeners.size).toBe(0);
  });

  it('si al botón se llegó con el tabulador, Espacio lo pulsa', () => {
    const win = windowLike();
    const led = node('BUTTON');
    win.click(led);
    win.key('ArrowRight');
    expect(shouldHandleTransportSpace(space(led))).toBe(true);
    win.key('Tab');
    expect(shouldHandleTransportSpace(space(led))).toBe(false);
  });

  it('en un campo, una lista o un menú sigue siendo suyo aunque se llegue con el ratón', () => {
    const win = windowLike();
    for (const target of [node('INPUT'), node('SELECT'), node('TEXTAREA'), node('BUTTON', { role: 'menuitem' }), node('DIV', { role: 'listbox' }), node('BUTTON', { role: 'combobox' })]) {
      win.click(target);
      expect(shouldHandleTransportSpace(space(target)), target.tagName).toBe(false);
    }
  });
});

/** Ejecuta el callback instalado de verdad por useShortcuts, como la sonda de
 * auditoría. Se extrae del source y se elimina TS; no se reescribe su lógica ni
 * se monta React/DOM. Inyectamos el helper real y los efectos observables. */
function callbackRig(decide = shouldHandleTransportSpace) {
  const source = readSource('hooks/useShortcuts.ts');
  const begin = source.indexOf('    const onKey =');
  const end = source.indexOf("    window.addEventListener('keydown'", begin);
  if (begin < 0 || end < 0) throw new Error('No se encontró el callback real de useShortcuts');
  const togglePlay = vi.fn();
  const togglePalette = vi.fn();
  const undo = vi.fn();
  const collectSessionSamples = vi.fn();
  const decision = vi.fn(decide);
  const toggleRecordFromUi = vi.fn();
  const recordAgainFromUi = vi.fn();
  const importAudioToPlaylist = vi.fn();
  const context = {
    shouldHandleTransportSpace: decision,
    shouldHandleRecordKey,
    shouldHandleRecordAgainKey,
    recordAgainFromUi,
    // H10: el callback real sale si hay un modal; aquí no hay `document`.
    isModalOpen,
    toggleRecordFromUi,
    importAudioToPlaylist,
    setTimeout,
    togglePlay,
    collectSessionSamples,
    usePaletteStore: { getState: () => ({ togglePalette }) },
    useUiStore: { getState: () => ({}) },
    store: { undo },
    onKey: undefined as ((event: object) => void) | undefined,
  };
  runInNewContext(`${stripTypeScriptTypes(source.slice(begin, end))}\nglobalThis.onKey = onKey;`, context);
  const send = (target: unknown, extra: object = {}) => {
    const event = { ...space(target), preventDefault: vi.fn(), ctrlKey: false, shiftKey: false, altKey: false, ...extra };
    context.onKey!(event);
    return event;
  };
  return { send, togglePlay, togglePalette, undo, decision, toggleRecordFromUi, recordAgainFromUi, importAudioToPlaylist };
}

describe('callback real: prioridad de widgets sobre el transporte', () => {
  it('BUTTON conserva su activación nativa y el helper real está conectado', () => {
    const rig = callbackRig();
    const event = rig.send(node('BUTTON'));
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(rig.togglePlay).not.toHaveBeenCalled();
    expect(rig.decision).toHaveBeenCalledWith(event);
  });

  it('un widget custom recibe Espacio sin cancelar su comportamiento', () => {
    const rig = callbackRig();
    const event = rig.send(node('SPAN', {}, node('DIV', { role: 'menuitem' })));
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(rig.togglePlay).not.toHaveBeenCalled();
  });

  it('el callback detecta una regresión si el helper deja pasar BUTTON', () => {
    const rig = callbackRig(() => true);
    const event = rig.send(node('BUTTON'));
    // Control negativo: con la decisión rota reaparece exactamente BUG043.
    expect(rig.togglePlay).toHaveBeenCalledOnce();
    expect(event.preventDefault).toHaveBeenCalledOnce();
  });

  it('Espacio en el editor mantiene reproducción/parada', () => {
    const rig = callbackRig();
    const event = rig.send(node('CANVAS'));
    expect(rig.togglePlay).toHaveBeenCalledOnce();
    expect(event.preventDefault).toHaveBeenCalledOnce();
  });

  it.each(['Space', 'KeyK', 'KeyZ'])('%s ya consumido por un widget/modal no ejecuta otro atajo global', (code) => {
    const rig = callbackRig();
    const event = rig.send(node('DIV'), { code, ctrlKey: true, defaultPrevented: true });
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(rig.togglePlay).not.toHaveBeenCalled();
    expect(rig.togglePalette).not.toHaveBeenCalled();
    expect(rig.undo).not.toHaveBeenCalled();
  });

  it('Ctrl+K sigue abriendo la paleta desde un campo cuando no fue consumido', () => {
    const rig = callbackRig();
    const event = rig.send(node('INPUT'), { code: 'KeyK', ctrlKey: true });
    expect(rig.togglePalette).toHaveBeenCalledOnce();
    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(rig.togglePlay).not.toHaveBeenCalled();
  });
});

describe('Alt+R graba (tanda 2)', () => {
  const r = (target: unknown, extra: Record<string, unknown> = {}) => ({ code: 'KeyR', defaultPrevented: false, altKey: true, target, ...extra });

  it('Alt+R graba, también con un botón enfocado (no activa botones)', () => {
    expect(shouldHandleRecordKey(r(null))).toBe(true);
    expect(shouldHandleRecordKey(r(node('BUTTON')))).toBe(true);
    expect(shouldHandleRecordKey(r(node('CANVAS', {}, node('DIV'))))).toBe(true);
  });

  it('R a secas NO graba: el teclado del PC es un piano y la R es un Fa', () => {
    expect(shouldHandleRecordKey(r(null, { altKey: false }))).toBe(false);
    expect(shouldHandleRecordKey({ code: 'KeyR', defaultPrevented: false, target: null })).toBe(false);
    // Y es verdad que la R toca: si el mapa del piano del PC dejara de usarla,
    // este atajo podría volver a ser la R de FL.
    expect(readSource('state/live-input.ts')).toMatch(/\bKeyE: 76, KeyR: 77,/);
  });

  it('nunca escribiendo: campos, áreas de texto, selects, contenteditable y roles de texto', () => {
    for (const tag of ['INPUT', 'TEXTAREA', 'SELECT']) expect(shouldHandleRecordKey(r(node(tag)))).toBe(false);
    expect(shouldHandleRecordKey(r(node('SPAN', {}, node('DIV', { contenteditable: 'true' }))))).toBe(false);
    expect(shouldHandleRecordKey(r(node('DIV', { role: 'textbox' })))).toBe(false);
  });

  it('ni con otros modificadores, ni repetida, ni ya consumida (Alt+R humaniza en el Piano Roll)', () => {
    for (const mod of ['ctrlKey', 'shiftKey', 'metaKey']) {
      expect(shouldHandleRecordKey(r(null, { [mod]: true }))).toBe(false);
    }
    expect(shouldHandleRecordKey(r(null, { repeat: true }))).toBe(false);
    expect(shouldHandleRecordKey(r(null, { defaultPrevented: true }))).toBe(false);
    expect(shouldHandleRecordKey({ code: 'KeyT', defaultPrevented: false, altKey: true, target: null })).toBe(false);
  });

  it('useShortcuts decide DESPUÉS de los editores: el humanizar del Piano Roll no graba', () => {
    const src = readSource('hooks/useShortcuts.ts');
    expect(src).toMatch(/if \(shouldHandleRecordKey\(e\)\) \{[\s\S]{0,200}setTimeout\(\(\) => \{\s*if \(!event\.defaultPrevented\) toggleRecordFromUi\(\);/);
    // Ctrl+I importa audio, como Archivo → Importar audio.
    expect(src).toMatch(/e\.code === 'KeyI'\) \{\s*e\.preventDefault\(\);\s*void importAudioToPlaylist\(\);/);
  });
});

describe('callback real: Alt+R graba salvo que un editor se la quede', () => {
  it('Shift+Alt+R repite la línea y no llega a parar la toma; escribiendo, nada', async () => {
    const rig = callbackRig();
    const event = rig.send(node('CANVAS'), { code: 'KeyR', altKey: true, shiftKey: true });
    rig.send(node('INPUT'), { code: 'KeyR', altKey: true, shiftKey: true });
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(rig.recordAgainFromUi).toHaveBeenCalledOnce();
    expect(rig.toggleRecordFromUi).not.toHaveBeenCalled();
    expect(event.preventDefault).toHaveBeenCalled();
  });

  it('Alt+R sobre el lienzo graba (al terminar de repartirse la tecla)', async () => {
    const rig = callbackRig();
    rig.send(node('CANVAS'), { code: 'KeyR', altKey: true });
    expect(rig.toggleRecordFromUi).not.toHaveBeenCalled();
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(rig.toggleRecordFromUi).toHaveBeenCalledOnce();
  });

  it('si un editor la consume DESPUÉS (humanizar del Piano Roll), no graba', async () => {
    const rig = callbackRig();
    const event = rig.send(node('CANVAS'), { code: 'KeyR', altKey: true }) as { defaultPrevented: boolean };
    // El listener del editor corre después del global y se queda la tecla.
    event.defaultPrevented = true;
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(rig.toggleRecordFromUi).not.toHaveBeenCalled();
  });

  it('Ctrl+I importa audio', () => {
    const rig = callbackRig();
    const event = rig.send(node('CANVAS'), { code: 'KeyI', ctrlKey: true });
    expect(rig.importAudioToPlaylist).toHaveBeenCalledOnce();
    expect(event.preventDefault).toHaveBeenCalledOnce();
  });
});
