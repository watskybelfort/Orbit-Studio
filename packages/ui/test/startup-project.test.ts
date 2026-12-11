/**
 * Decisiones de arranque: qué proyecto se abre y qué botones de ventana salen.
 *
 * La regla que no se puede romper es que la recuperación MANDA: si quedó un
 * autosave o una toma interrumpida, reabrir el último proyecto encima sería
 * tapar justo lo que el usuario necesita ver.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  decideStartup,
  missingProjectNotice,
  parseStartupSetting,
  resolveWindowButtons,
  type StartupProjectSetting,
  type StartupRecent,
} from '../src/state/startup-project';

const OK: StartupRecent = { path: 'C:\\Beats\\ayer.orbit', name: 'ayer.orbit', exists: true };
const GONE: StartupRecent = { path: 'E:\\USB\\viejo.orbit', name: 'viejo.orbit', exists: false };

describe('qué proyecto se abre al iniciar', () => {
  const cases: {
    setting: StartupProjectSetting;
    recovery: boolean;
    recents: StartupRecent[];
    want: ReturnType<typeof decideStartup>;
  }[] = [
    { setting: 'last', recovery: false, recents: [OK, GONE], want: { kind: 'open', path: OK.path } },
    { setting: 'last', recovery: false, recents: [GONE, OK], want: { kind: 'missing', name: 'viejo.orbit' } },
    { setting: 'last', recovery: false, recents: [], want: { kind: 'empty' } },
    { setting: 'last', recovery: true, recents: [OK], want: { kind: 'recovery' } },
    { setting: 'last', recovery: true, recents: [GONE], want: { kind: 'recovery' } },
    { setting: 'last', recovery: true, recents: [], want: { kind: 'recovery' } },
    { setting: 'empty', recovery: false, recents: [OK], want: { kind: 'empty' } },
    { setting: 'empty', recovery: false, recents: [GONE], want: { kind: 'empty' } },
    { setting: 'empty', recovery: false, recents: [], want: { kind: 'empty' } },
    { setting: 'empty', recovery: true, recents: [OK], want: { kind: 'recovery' } },
  ];
  for (const c of cases) {
    it(`${c.setting} · recuperación ${c.recovery ? 'sí' : 'no'} · ${c.recents.map((r) => (r.exists ? 'existe' : 'falta')).join('+') || 'sin recientes'}`, () => {
      expect(decideStartup({ setting: c.setting, recents: c.recents, recoveryPending: c.recovery })).toEqual(c.want);
    });
  }

  it('por defecto reabre el último; solo "empty" lo apaga', () => {
    expect(parseStartupSetting(undefined)).toBe('last');
    expect(parseStartupSetting('welcome')).toBe('last');
    expect(parseStartupSetting('empty')).toBe('empty');
  });

  it('el aviso dice qué archivo faltó', () => {
    expect(missingProjectNotice('viejo.orbit')).toContain('viejo.orbit');
  });
});

describe('botones de la barra de título', () => {
  it('en Windows, botones de Windows por defecto aunque quede el viejo trafficLights', () => {
    expect(resolveWindowButtons({}, 'Win32')).toBe('windows');
    expect(resolveWindowButtons({ trafficLights: true }, 'Win32')).toBe('windows');
    expect(resolveWindowButtons({ trafficLights: true }, 'win32')).toBe('windows');
  });

  it('la elección explícita del usuario manda en cualquier sistema', () => {
    expect(resolveWindowButtons({ windowButtons: 'mac' }, 'Win32')).toBe('mac');
    expect(resolveWindowButtons({ windowButtons: 'windows', trafficLights: true }, 'MacIntel')).toBe('windows');
  });

  it('fuera de Windows se respeta trafficLights, y en macOS el semáforo es lo de casa', () => {
    expect(resolveWindowButtons({ trafficLights: false }, 'MacIntel')).toBe('windows');
    expect(resolveWindowButtons({}, 'MacIntel')).toBe('mac');
    expect(resolveWindowButtons({ trafficLights: true }, 'Linux x86_64')).toBe('mac');
    expect(resolveWindowButtons({ windowButtons: 'raro' }, 'Linux x86_64')).toBe('windows');
  });
});

describe('cableado en App.tsx (lectura del código)', () => {
  const app = readFileSync(join(__dirname, '../src/App.tsx'), 'utf8');

  it('la reapertura se dispara solo dentro del .then de checkRecovery', () => {
    const then = app.indexOf('checkRecovery().then(');
    expect(then).toBeGreaterThan(0);
    const open = app.indexOf('openRecentProject(decision.path)');
    expect(open).toBeGreaterThan(then);
    // Y la decisión sabe si hay algo que recuperar (autosave o toma).
    const block = app.slice(then, open);
    expect(block).toContain('const recoveryPending = offer !== null || useTakeRecovery.getState().offer !== null;');
    // La vuelta tras cambiar de idioma tampoco pisa una recuperación pendiente.
    expect(block).toContain('reopen && !recoveryPending');
    expect(block).toContain('await recordingChecked');
  });

  it('el escritorio se restaura después de que la ventana se asiente', () => {
    const settled = app.indexOf('whenWindowSettled()');
    const init = app.indexOf('initWorkspaceMemory()');
    expect(settled).toBeGreaterThan(0);
    expect(init).toBeGreaterThan(settled);
    expect(app.slice(settled, init + 'initWorkspaceMemory())'.length)).toMatch(/\.then\(\(\) => initWorkspaceMemory\(\)\)/);
  });

  it('al irse la página se vacían los guardados pendientes por el canal síncrono', () => {
    expect(app).toContain("addEventListener('pagehide', flushOnLeave)");
    expect(app).toMatch(/settings\.setSync\(patch\)/);
    expect(app).toContain('flushWorkspaceMemory(write)');
    expect(app).toContain('flushPendingPanelWidths(write)');
    // El zoom y el scroll del Piano Roll esperan su retardo igual que los paneles.
    expect(app).toContain('flushPendingViewPrefs(write)');
  });

  it('los botones de ventana salen de resolveWindowButtons, no del override del tema', () => {
    expect(app).toContain('resolveWindowButtons(settings, navigator.platform)');
    expect(app).not.toContain('overrides.trafficLights ?? false');
  });
});

/*
 * El título de la ventana: tras abrir «cero estres.orbit» seguía diciendo
 * «Nuevo proyecto — Orbit Studio», porque el título de la plantilla ganaba al
 * archivo abierto. Con archivo mandan su nombre y su carpeta; recuperado del
 * autoguardado sin archivo, «(sin guardar)».
 */
describe('título de la ventana', () => {
  it('con archivo abierto mandan el nombre del archivo y su carpeta, no el título de la plantilla', async () => {
    const { projectWindowTitle } = await import('../src/state/project-file');
    expect(projectWindowTitle({
      title: 'Nuevo proyecto', path: 'C:\\Beats\\cero estres.orbit', recovered: false, dirty: false,
    })).toBe('cero estres (C:\\Beats) — Orbit Studio');
    expect(projectWindowTitle({
      title: 'Nuevo proyecto', path: '/home/yo/beats/cero estres.orbit', recovered: false, dirty: true,
    })).toBe('● cero estres (/home/yo/beats) — Orbit Studio');
  });

  it('sin archivo: el título del proyecto, y «(sin guardar)» si vino del autoguardado', async () => {
    const { projectWindowTitle } = await import('../src/state/project-file');
    expect(projectWindowTitle({ title: 'Nuevo proyecto', path: null, recovered: false, dirty: false }))
      .toBe('Nuevo proyecto — Orbit Studio');
    expect(projectWindowTitle({ title: 'Nuevo proyecto', path: null, recovered: true, dirty: true }))
      .toBe('● Nuevo proyecto (sin guardar) — Orbit Studio');
    expect(projectWindowTitle({ title: '  ', path: null, recovered: false, dirty: false }))
      .toBe('Sin título — Orbit Studio');
  });

  it('App pinta el título con projectWindowTitle y las fechas en español', () => {
    const app = readFileSync(join(__dirname, '../src/App.tsx'), 'utf8');
    expect(app).toContain('projectWindowTitle({');
    expect(app).not.toMatch(/project\.meta\.title \|\| \(projectPath/);
    expect(app).not.toContain('toLocaleString()');
    expect(app).toContain('formatWhen(recovery.mtimeMs)');
  });

  it('Recuperar el autoguardado deja el proyecto sin archivo y marcado como recuperado; abrir y guardar lo limpian', () => {
    const autosave = readFileSync(join(__dirname, '../src/state/autosave.ts'), 'utf8');
    expect(autosave).toContain('useProjectFile.setState({ path: null, recovered: true });');
    const file = readFileSync(join(__dirname, '../src/state/project-file.ts'), 'utf8');
    expect(file).toContain('useProjectFile.setState({ path: result.path, recovered: false });');
    expect(file).toContain('useProjectFile.setState({ path, recovered: false });');
    // Guardar con ruta escribe encima (sin diálogo); sin ruta, pregunta.
    expect(file).toMatch(/api\.project\.save\(\s*saveAs \? null : session\.path,/);
  });
});
