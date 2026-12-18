import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';

const APP = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');

describe('App no repinta el shell con cada comando (auditoría 04-H1)', () => {
  it('no se suscribe al proyecto entero: solo al título', () => {
    expect(APP).not.toMatch(/useProject\(\)/);
    expect(APP).toMatch(/useSyncExternalStore\(store\.subscribe, readProjectTitle\)/);
  });

  it('las dos recuperaciones van en UNA tarjeta, una fila con `role` por oferta (04-H5)', () => {
    expect(APP.match(/className="app-recovery popup"/g)).toHaveLength(1);
    expect(APP.match(/role="alertdialog"/g)).toHaveLength(2);
  });
});

describe('watchOfferInProject: el cartel de la toma se va solo cuando la toma ya está dentro', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('solo escucha el store mientras hay oferta, y la quita al entrar su sample', async () => {
    const discard = vi.fn(async () => undefined);
    vi.stubGlobal('window', { orbit: { recordingJournal: { discard } } });
    vi.stubGlobal('navigator', {});
    const core = await import('@orbit/core');
    const { store } = await import('../src/state/app');
    const recovery = await import('../src/state/recording-recovery');
    store.replaceProject(core.createEmptyProject('Tema'));

    const subscribe = vi.spyOn(store, 'subscribe');
    const off = recovery.watchOfferInProject();
    expect(subscribe).not.toHaveBeenCalled();

    recovery.useTakeRecovery.setState({
      offer: { id: 'j1', title: 'Tema', startedAt: 0, sampleRate: 48_000, frames: 48_000, modifiedAt: 0 },
    } as never);
    expect(subscribe).toHaveBeenCalledOnce();

    // Un cambio cualquiera no la quita…
    store.dispatch({ type: 'setTempo', tempo: 91 });
    expect(recovery.useTakeRecovery.getState().offer).not.toBeNull();
    // …entrar su sample (Recuperar el autoguardado), sí.
    store.dispatch({
      type: 'registerSample',
      sample: { id: 'j1-r0', name: 'Voz', path: 'recording:x.wav', hash: 'h', duration: 1 },
    });
    expect(recovery.useTakeRecovery.getState().offer).toBeNull();
    off();
  });
});
