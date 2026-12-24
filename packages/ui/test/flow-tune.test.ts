/**
 * «Afinar al tema…» en el menú Audio y la paleta (`state/flow-tune.ts`): que la
 * entrada exista, que se apague cuando no hay voz que afinar, y que abrirla deje
 * el Editor de audio en el clip correcto con el panel pedido al frente.
 *
 * Sin DOM: el store y la ventana se ejercitan de verdad con un `window` de
 * mentira, como `tune-worker.test.ts`.
 */

import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { readSource } from './read-source';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function rig() {
  vi.resetModules();
  vi.stubGlobal('window', { orbit: { settings: { get: async () => ({}), set: async () => ({}) } } });
  vi.stubGlobal('navigator', {});
  const core = await import('@orbit/core');
  const app = await import('../src/state/app');
  const ui = await import('../src/state/ui');
  const menu = await import('../src/shell/menu-model');
  const flow = await import('../src/state/flow-tune');
  app.store.replaceProject(core.createEmptyProject('Afinar'));
  return { core, app, ui, menu, flow };
}

// La primera carga de la app, en frío, cuesta segundos: fuera del cronómetro de la primera prueba.
beforeAll(async () => {
  await import('../src/state/app');
  vi.resetModules();
});

describe('Afinar al tema desde el menú', () => {
  it('se registra, y sin voz que afinar sigue activa y dice qué falta (C-22)', async () => {
    const r = await rig();
    const toasts = await import('../src/state/toasts');
    expect(r.menu.flowActionHandler('audio.afinar-al-tema')).toBeUndefined();
    r.flow.registerTuneFlow();
    const handler = r.menu.flowActionHandler('audio.afinar-al-tema');
    expect(handler).toBeDefined();
    // Gris y sin motivo era peor: activa, y al pulsarla explica qué falta.
    expect(handler!.disabled?.() ?? false).toBe(false);
    const spy = vi.spyOn(toasts, 'toast');
    handler!.run();
    expect(spy).toHaveBeenCalledWith(expect.objectContaining({ text: expect.stringMatching(/No hay voz que afinar/) }));
    expect(r.ui.useUiStore.getState().windows.audioEditor.open).toBe(false);
    // Registrar dos veces no deja dos manejadores (el segundo sustituye).
    r.flow.registerTuneFlow();
    expect(r.menu.availableFlowActions().filter((a) => a.info.id === 'audio.afinar-al-tema')).toHaveLength(1);
  });

  it('con una toma en la pista Voz, abre el Editor de audio en ella con el panel al frente', async () => {
    const r = await rig();
    const p = r.app.store.project;
    const track = Object.values(p.playlistTracks).find((t) => t.arrangementId === p.activeArrangementId)!;
    r.app.store.dispatch({ type: 'patchPlaylistTrack', trackId: track.id, patch: { name: 'Voz' } });
    r.app.store.dispatch({ type: 'registerSample', sample: { id: 's', name: 'toma', path: 'qa:s', hash: 's', duration: 4 } });
    r.app.store.dispatch({
      type: 'addClips',
      clips: [
        { id: 'vieja', kind: 'audio', playlistTrackId: track.id, start: 0, length: 4, muted: false, sampleId: 's' },
        { id: 'nueva', kind: 'audio', playlistTrackId: track.id, start: 16, length: 4, muted: false, sampleId: 's' },
      ],
    });
    r.flow.registerTuneFlow();
    const handler = r.menu.flowActionHandler('audio.afinar-al-tema')!;
    expect(handler.disabled?.() ?? false).toBe(false);
    handler.run();
    const state = r.ui.useUiStore.getState();
    expect(state.audioClipId).toBe('nueva');
    expect(state.windows.audioEditor.open).toBe(true);
    expect(r.flow.useTuneFlowStore.getState().request).toMatchObject({ clipId: 'nueva' });

    // Con un clip abierto en el editor, actúa sobre ESE.
    r.flow.openTuneToSong('vieja');
    expect(r.ui.useUiStore.getState().audioClipId).toBe('vieja');
    const before = r.flow.useTuneFlowStore.getState().request!.nonce;
    handler.run();
    expect(r.ui.useUiStore.getState().audioClipId).toBe('vieja');
    // Cada petición es nueva (nonce), así reabre el panel aunque sea el mismo clip.
    expect(r.flow.useTuneFlowStore.getState().request!.nonce).toBe(before + 1);
  });

  it('el editor atiende la petición y abre su panel; Claude usa la misma operación que el botón', () => {
    const editor = readSource('editors/audio/AudioEditor.tsx');
    expect(editor).toContain('useTuneFlowStore((s) => s.request)');
    expect(editor).toMatch(/tuneRequest\.clipId === audioClipId\) \{\s*setTuneOpen\(true\);\s*[^]*?useTuneFlowStore\.setState\(\{ request: null \}\)/);
    const flow = readSource('state/flow-tune.ts');
    expect(flow).toContain('runTuneToSong({');
    const panel = readSource('editors/audio/TunePanel.tsx');
    expect(panel).toContain('runTuneToSong({');
  });
});
