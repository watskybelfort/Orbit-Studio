/**
 * «Escucharme en vivo». El bug que lo motiva: con el Autotune en la pista de
 * la voz, el monitor salía por la pista 1 del mixer y te oías sin afinar.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEmptyProject, newId, setLocale, type EffectSlot, type Project, type ResolvedInputRoute } from '@orbit/core';
import { chainSummary, latencyText, listenPlan, primaryRoute, statusLine } from '../src/monitor/monitor-model';
import { readSource } from './read-source';

afterEach(() => {
  setLocale('es');
  vi.unstubAllGlobals();
});

const autotune = (enabled = true): EffectSlot => ({ id: newId(), kind: 'autotune', enabled, mix: 1, params: { root: 0, scale: 0 } });

function withVoice(): Project {
  const p = createEmptyProject('Voz');
  p.mixer[3]!.slots[0] = autotune();
  return p;
}

function route(patch: Partial<ResolvedInputRoute>): ResolvedInputRoute {
  return {
    routeId: 'r1', name: 'In 1', srcL: 0, srcR: -1, mixerTrack: 1, gain: 1,
    monitor: false, armed: true, playlistTrackId: null, available: true,
    ...patch,
  } as ResolvedInputRoute;
}

describe('qué lleva la pista por la que te escuchas', () => {
  it('ve el Autotune encendido en inserts o en la entrada, y el apagado aparte', () => {
    const p = withVoice();
    expect(chainSummary(p, 3).autotune).toBe('insert');
    expect(chainSummary(p, 1).autotune).toBeNull();
    p.mixer[3]!.slots[0] = autotune(false);
    expect(chainSummary(p, 3)).toMatchObject({ autotune: null, autotuneOff: true });
    p.mixer[3]!.inputSlots = [autotune()];
    expect(chainSummary(p, 3).autotune).toBe('input');
  });

  it('nombra un efecto que esta versión no conoce, y no enseña su clave', () => {
    const p = withVoice();
    p.mixer[3]!.slots[1] = { ...autotune(), kind: 'multibanda-2028' as EffectSlot['kind'] };
    expect(chainSummary(p, 3).effects).toEqual(['Orbit Autotune', 'Efecto de una versión más nueva']);
  });
});

describe('escucharte por una pista', () => {
  it('sin rutas declaradas basta con mover la pista del interruptor', () => {
    expect(listenPlan([route({ routeId: null })], 3)).toEqual({ kind: 'implicit', trackIndex: 3 });
  });

  it('con rutas, la entrada armada pasa a esa pista y enciende su monitor', () => {
    expect(listenPlan([route({ mixerTrack: 1 })], 3)).toEqual({ kind: 'route', routeId: 'r1', patch: { mixerTrack: 3, monitor: true } });
    expect(listenPlan([route({ mixerTrack: 3, monitor: true })], 3)).toEqual({ kind: 'ready' });
  });

  it('la principal es la primera armada y disponible', () => {
    const a = route({ routeId: 'a', armed: false });
    const b = route({ routeId: 'b', armed: true });
    expect(primaryRoute([a, b])?.routeId).toBe('b');
  });

  it('la frase dice si te oyes CON Autotune o sin él', () => {
    const p = withVoice();
    expect(statusLine({ monitor: true, listening: true, track: '3 · Voz', summary: chainSummary(p, 3) })).toMatch(/con Autotune/);
    expect(statusLine({ monitor: true, listening: true, track: '1', summary: chainSummary(p, 1) })).toMatch(/en seco/);
    setLocale('en');
    expect(statusLine({ monitor: false, listening: false, track: '1', summary: chainSummary(p, 1) })).toBe('Off.');
  });

  it('el retardo se enseña en ms solo si se sabe', () => {
    expect(latencyText(0.0123)).toBe('12\u00a0ms');
    expect(latencyText(null)).toBeNull();
  });
});

describe('dónde se abre', () => {
  it('el botón de cascos del transporte abre el panel, no enciende a ciegas', () => {
    const src = readSource('shell/Transport.tsx');
    expect(src).toContain('onClick={(e) => toggleMonitorPanel(e.currentTarget)}');
    expect(src).not.toContain('toggleInputMonitor');
  });

  it('el panel del Autotune tiene «Escucharme con este Autotune» por SU pista', () => {
    const src = readSource('editors/autotune/AutotunePanel.tsx');
    expect(src).toContain('listenWithTrack(trackIndex, e.currentTarget)');
    expect(src).toMatch(/project\.channels\[String\(owner\)\]\?\.mixerTrack/);
  });

  it('la app monta el panel y recupera la salida guardada', () => {
    const src = readSource('App.tsx');
    expect(src).toContain('<MonitorPanelHost />');
    expect(src).toContain('restoreOutputDevice();');
  });
});

describe('los controles simples del Autotune, a mano y una sola vez', () => {
  it('«Escucharme en vivo» y el panel del Autotune usan el MISMO componente', () => {
    for (const file of ['monitor/MonitorPanel.tsx', 'editors/autotune/AutotunePanel.tsx']) {
      expect(readSource(file)).toMatch(/import \{ SimpleTune \} from '.*SimpleTune'/);
    }
  });

  it('el botón grande no fija pista: si la del interruptor es la del bombo, la voz va a una libre', () => {
    const src = readSource('monitor/MonitorPanel.tsx');
    expect(src).toContain('else void toggleInputMonitor();');
    expect(src).toContain('if (opening) return;');
  });

  it('«Ajustes avanzados…» no cambia la vista recordada ni pinta dos vistas Simple', () => {
    const src = readSource('monitor/MonitorPanel.tsx');
    expect(src).not.toContain('setAutotuneView');
    expect(src).toContain('onSimple={backToSimple}');
    const panel = readSource('editors/autotune/AutotunePanel.tsx');
    expect(panel).toContain("const view = onSimple ? 'advanced' : saved;");
    expect(panel.match(/setAutotuneView\(/g)).toHaveLength(1);
  });

  it('ponerlo solo se ve y se apaga en el panel y en Ajustes', () => {
    for (const file of ['monitor/MonitorPanel.tsx', 'settings/InputSection.tsx']) expect(readSource(file)).toContain('setAutoTuneEnabled(');
  });
});
