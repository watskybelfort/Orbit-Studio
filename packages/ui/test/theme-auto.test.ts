import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** Windows, visto desde la página: qué prefiere y a quién avisa si cambia. */
function fakeSystem(light: boolean) {
  const listeners = new Set<() => void>();
  const query = {
    matches: light,
    addEventListener: (_: string, fn: () => void) => listeners.add(fn),
    removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
  };
  return {
    query,
    listeners,
    change(next: boolean) {
      query.matches = next;
      for (const fn of [...listeners]) fn();
    },
  };
}

describe('el tema «Según Windows»', () => {
  let system: ReturnType<typeof fakeSystem>;
  let attrs: Record<string, string>;
  const apply = vi.fn(async () => ({ acrylicAvailable: false }));

  beforeEach(() => {
    vi.resetModules();
    apply.mockClear();
    system = fakeSystem(true);
    attrs = {};
    vi.stubGlobal('window', { matchMedia: () => system.query, orbit: { theme: { apply } } });
    vi.stubGlobal('document', {
      documentElement: { setAttribute: (k: string, v: string) => void (attrs[k] = v), style: { setProperty() {}, removeProperty() {} } },
    });
    vi.doMock('../src/theme/appearance', () => ({ DEFAULT_APPEARANCE: {} }));
    vi.doMock('../src/shell/boot-logo', () => ({ bootLogoPainted: async () => {} }));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.doUnmock('../src/shell/boot-logo');
    vi.doUnmock('../src/theme/appearance');
  });

  it('pinta el de Windows y lo sigue cuando cambia', async () => {
    const { applyTheme } = await import('../src/theme/theme');
    await applyTheme('auto');
    expect(attrs['data-theme']).toBe('light');
    expect(apply).toHaveBeenLastCalledWith('auto');
    system.change(false);
    expect(attrs['data-theme']).toBe('dark');
    expect(apply).toHaveBeenCalledTimes(2);
  });

  it('al elegir otro deja de seguirlo', async () => {
    const { applyTheme } = await import('../src/theme/theme');
    await applyTheme('auto');
    await applyTheme('acrylic');
    system.change(false);
    system.change(true);
    expect(attrs['data-theme']).toBe('acrylic');
    expect(system.listeners.size).toBe(0);
  });

  it('elegirlo dos veces no lo sigue dos veces', async () => {
    const { applyTheme } = await import('../src/theme/theme');
    await applyTheme('auto');
    await applyTheme('auto');
    expect(system.listeners.size).toBe(1);
  });

  it('se guarda como tema, y sin elegir nada sigue el oscuro', async () => {
    const { isThemeId, paintedTheme } = await import('../src/theme/theme');
    expect(isThemeId('auto')).toBe(true);
    expect(paintedTheme('dark', true)).toBe('dark');
    expect(paintedTheme('auto', true)).toBe('light');
  });
});
