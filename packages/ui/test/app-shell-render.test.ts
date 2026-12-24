import { readFileSync } from 'node:fs';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

const APP = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');

// La primera carga de la app, en frío, cuesta segundos: fuera del cronómetro de la primera prueba.
beforeAll(async () => {
  await import('../src/state/app');
  vi.resetModules();
});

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

describe('nombres accesibles y textos traducidos (auditoría 04-H16)', () => {
  const read = (rel: string) => readFileSync(new URL(`../src/${rel}`, import.meta.url), 'utf8');

  it('la paleta es un combobox que anuncia la fila elegida con las flechas', () => {
    expect(read('palette/CommandPalette.tsx')).toContain('<SearchList');
    const src = read('kit/SearchList.tsx');
    expect(src).toMatch(/role="combobox"/);
    expect(src).toMatch(/aria-activedescendant=\{/);
    expect(src).toMatch(/role="listbox"/);
    expect(src).toMatch(/role="option"/);
    expect(src).toMatch(/aria-selected=\{i === at\}/);
  });

  it('el ✕ de la petición pendiente tiene nombre, y Enter no envía a mitad de una composición', () => {
    const src = read('claude/ClaudePanel.tsx');
    expect(src).toMatch(/aria-label=\{tr\('Quitar la petición pendiente'/);
    expect(src).toMatch(/e\.key === 'Enter' && !e\.nativeEvent\.isComposing/);
  });

  it('el nombre de archivo de reserva sale en el idioma de la interfaz', () => {
    expect(read('state/project-file.ts')).toMatch(/tr\('proyecto', 'project'\)/);
  });
});

describe('segunda tanda v3.23: cableados de otras lanes', () => {
  const read = (rel: string) => readFileSync(new URL(`../src/${rel}`, import.meta.url), 'utf8');

  it('App abre el .orbit del doble clic: al arrancar y con la app ya abierta (con baja)', () => {
    expect(APP).toMatch(/const launchPath = await window\.orbit\?\.project\.takeLaunchPath\(\)/);
    expect(APP).toMatch(/recoveryPending,\s*launchPath,\s*\}\)/);
    expect(APP).toMatch(/useEffect\(\(\) => window\.orbit\?\.project\.onOpenRequest\(\(path\) => void openRecentProject\(path\)\), \[\]\)/);
  });

  it('Ajustes → Acerca de abre la carpeta de registros', () => {
    expect(read('settings/UpdateSection.tsx')).toMatch(/\.openLogs\?\.\(\)/);
    expect(read('settings/settings-catalog.ts')).toMatch(/id: 'updates', label: tr\('Acerca de', 'About'\)/);
  });

  it('«Nuevo beat» carga el kit en un solo paso; las ventanas de la paleta usan toggleWindowShown', () => {
    const src = read('palette/default-commands.ts');
    expect(src).toMatch(/addSamplerChannels\(kit, \{ label:/);
    expect(src).toMatch(/newBeatKit\(loadManifest\(json\)\.entries\)/);
    expect(src).toMatch(/run: \(\) => toggleWindowShown\(id\)/);
    expect(src).not.toMatch(/openWindow\('export'\)/);
    expect(read('shell/start-flow.ts')).not.toMatch(/Un proyecto vacío con el Channel Rack/);
  });

  it('la paleta va en la capa superior, y el z-index del aviso de versión sale de la escala de tokens', () => {
    expect(read('palette/CommandPalette.tsx')).toContain('popover="manual"');
    expect(read('palette/palette.css')).not.toMatch(/z-index/);
    expect(read('shell/update-card.css')).toMatch(/z-index: var\(--z-banner\);/);
    expect(APP).not.toMatch(/zIndex: \d/);
  });
});
