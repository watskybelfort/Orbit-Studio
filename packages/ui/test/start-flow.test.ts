/**
 * Pantalla de inicio, Guía del estudio y el flujo de voz (paquete J).
 *
 * Lo que el crítico encontró al abrir Orbit por primera vez: tres ventanas una
 * encima de otra más el cartel de Recuperar, y una Guía sin un solo paso de
 * grabar ni afinar la voz. Aquí se fija, sin DOM:
 *
 * - cuándo sale la pantalla de inicio (nunca con el último proyecto reabierto
 *   ni encima de Recuperar, nunca si se apagó);
 * - que la Guía incluye grabar y afinar, en orden, con ventanas del catálogo;
 * - qué toma afina el botón de la Guía;
 * - la plantilla «Voz sobre beat» de core y el escritorio «Grabar voz»;
 * - el cableado en App.tsx, MenuBar y la paleta (leyendo el código fuente).
 */

import { describe, expect, it } from 'vitest';
import {
  applyCommand,
  createEmptyProject,
  createProjectFromTemplate,
  newId,
  VOICE_TEMPLATE_TRACKS,
  type Clip,
  type Project,
} from '@orbit/core';
import {
  GRABAR_VOZ_DESKTOP,
  GUIDE_STEPS,
  NEW_BEAT_DESKTOP,
  START_CHOICES,
  START_DESKTOP,
  START_WAITING_DESKTOP,
  VOICE_TEMPLATE_ID,
  closeStartScreen,
  desktopForTemplate,
  isProjectEmpty,
  openStartScreen,
  parseStartScreenSetting,
  shouldShowStart,
  startRecents,
  startScreenStore,
  voiceStartNotice,
} from '../src/shell/start-flow';
import { WINDOW_CATALOG } from '../src/shell/window-catalog';
import { planVocalSetup } from '../src/state/vocal';
import { planBeatImport } from '../src/editors/playlist/beat-import';
import { readSource } from './read-source';
import { tuneTargetClip } from '../src/editors/audio/tune-panel-model';

describe('cuándo sale la pantalla de inicio', () => {
  const base = { enabled: true, projectIsEmpty: true };

  it('arrancando vacío (o sin encontrar el último proyecto), sí', () => {
    expect(shouldShowStart({ ...base, decision: 'empty' })).toBe(true);
    expect(shouldShowStart({ ...base, decision: 'missing' })).toBe(true);
  });

  it('con el último proyecto reabierto, no', () => {
    expect(shouldShowStart({ ...base, decision: 'open' })).toBe(false);
  });

  it('nunca encima del cartel de Recuperar', () => {
    expect(shouldShowStart({ ...base, decision: 'recovery' })).toBe(false);
  });

  it('apagada en Ajustes, o con algo ya en el proyecto, no', () => {
    expect(shouldShowStart({ ...base, enabled: false, decision: 'empty' })).toBe(false);
    expect(shouldShowStart({ ...base, projectIsEmpty: false, decision: 'empty' })).toBe(false);
  });

  it('el ajuste solo se apaga con un false explícito', () => {
    expect(parseStartScreenSetting(undefined)).toBe(true);
    expect(parseStartScreenSetting('no')).toBe(true);
    expect(parseStartScreenSetting(false)).toBe(false);
  });

  it('proyecto vacío = sin canales ni clips', () => {
    const p = createEmptyProject('x');
    expect(isProjectEmpty(p)).toBe(true);
    expect(isProjectEmpty(createProjectFromTemplate('trap'))).toBe(false);
  });

  it('el estado abierto/cerrado se lee sin React', () => {
    openStartScreen();
    expect(startScreenStore.getState().open).toBe(true);
    closeStartScreen();
    expect(startScreenStore.getState().open).toBe(false);
  });
});

describe('qué ofrece', () => {
  it('Grabar voz sobre un beat, Nuevo beat, Plantilla y Abrir, en ese orden', () => {
    expect(START_CHOICES.map((c) => c.id)).toEqual(['grabar-voz', 'nuevo-beat', 'plantilla', 'abrir']);
    expect(START_CHOICES[0]!.title).toBe('Grabar voz sobre un beat');
  });

  it('cada opción deja su escritorio, y todos existen en LAYOUT_PRESETS', async () => {
    const { LAYOUT_PRESETS, GRABAR_VOZ_PRESET } = await import('../src/state/layouts');
    const ids = LAYOUT_PRESETS.map((p) => p.id);
    expect(GRABAR_VOZ_DESKTOP).toBe(GRABAR_VOZ_PRESET);
    for (const desk of [...Object.values(START_DESKTOP), START_WAITING_DESKTOP, NEW_BEAT_DESKTOP]) {
      if (desk !== null) expect(ids).toContain(desk);
    }
    expect(desktopForTemplate(VOICE_TEMPLATE_ID)).toBe(GRABAR_VOZ_DESKTOP);
    expect(desktopForTemplate('factory:trap')).toBe(NEW_BEAT_DESKTOP);
  });

  it('la plantilla de voz que usa existe entre las de fábrica', async () => {
    const { allTemplates } = await import('../src/state/project-templates');
    expect(allTemplates().map((t) => t.id)).toContain(VOICE_TEMPLATE_ID);
  });

  it('el aviso final dice dónde quedó el beat o cómo traerlo', () => {
    expect(voiceStartNotice(true)).toMatch(/pista Beat.*Rec/);
    expect(voiceStartNotice(false)).toMatch(/Importar audio/);
  });

  it('recientes: solo los que siguen en disco, cinco como mucho', () => {
    const list = Array.from({ length: 8 }, (_, i) => ({ path: `p${i}`, name: `n${i}`, exists: i !== 1 }));
    expect(startRecents(list).map((r) => r.path)).toEqual(['p0', 'p2', 'p3', 'p4', 'p5']);
  });
});

describe('Guía del estudio', () => {
  it('incluye grabar y afinar la voz, después de construir la canción y antes de mezclar', () => {
    const names = GUIDE_STEPS.map((s) => s.name);
    const graba = names.indexOf('Graba tu voz');
    const afina = names.indexOf('Afínala con el tema');
    expect(graba).toBeGreaterThan(names.indexOf('Construye la canción'));
    expect(afina).toBe(graba + 1);
    expect(afina).toBeLessThan(names.indexOf('Dale espacio a cada sonido'));
  });

  it('«Graba tu voz» dice dónde cae la toma y nombra los modos; los dos tienen botón directo', () => {
    const graba = GUIDE_STEPS.find((s) => s.name === 'Graba tu voz')!;
    expect(graba.text).toMatch(/pista Voz/);
    expect(graba.text).toMatch(/modo/i);
    expect(graba.action?.id).toBe('grabar-voz');
    expect(GUIDE_STEPS.find((s) => s.name === 'Afínala con el tema')!.action?.id).toBe('afinar-al-tema');
  });

  it('cada paso abre una ventana del catálogo, y StudioGuide la nombra con windowName', () => {
    for (const step of GUIDE_STEPS) expect(WINDOW_CATALOG[step.window]).toBeDefined();
    const src = readSource('shell/StudioGuide.tsx');
    expect(src).toContain('{windowName(step.window)} →');
    expect(src).toContain('GUIDE_STEPS.map');
    expect(src).not.toMatch(/label: '(Ritmos|Notas|Arreglo|Mezcla)'/);
    // Los modos salen de los textos del grabador, no de una copia.
    expect(src).toContain('RECORD_MODE_LABELS[mode].hint');
    // Cada acción con su función compartida con la paleta.
    expect(src).toMatch(/'grabar-voz': prepareVoiceDesktop/);
    expect(src).toMatch(/'afinar-al-tema': tuneLatestTake/);
  });
});

describe('qué toma afina la Guía', () => {
  it('la Guía y la paleta eligen con tuneTargetClip, la regla de Audio → Afinar al tema', () => {
    const src = readSource('palette/default-commands.ts');
    expect(src).toContain('const clipId = tuneTargetClip(store.project, useUiStore.getState().audioClipId);');
    expect(readSource('shell/start-flow.ts')).not.toContain('pickTuneClip');
  });

  function withClips(): { project: Project; voz: string; beat: string } {
    const project = createProjectFromTemplate('voz-sobre-beat');
    const byName = (n: string) => Object.values(project.playlistTracks).find((t) => t.name === n)!.id;
    const add = (trackId: string, start: number, kind: Clip['kind'] = 'audio'): string => {
      const clip: Clip = { id: newId(), kind, playlistTrackId: trackId, start, length: 4, muted: false, ...(kind === 'audio' ? { sampleId: 's' } : {}) };
      project.clips[clip.id] = clip;
      return clip.id;
    };
    const beat = add(byName('Beat'), 0);
    add(byName('Voz'), 0);
    const voz = add(byName('Voz'), 16);
    add(byName('Beat'), 32);
    return { project, voz, beat };
  }

  it('la abierta en el Editor de audio manda', () => {
    const { project, beat } = withClips();
    expect(tuneTargetClip(project, beat)).toBe(beat);
  });

  it('si no, la última de la pista Voz (no el último audio cualquiera)', () => {
    const { project, voz } = withClips();
    expect(tuneTargetClip(project, null)).toBe(voz);
  });

  it('sin audio, null', () => {
    expect(tuneTargetClip(createEmptyProject('x'), null)).toBeNull();
  });
});

describe('plantilla «Voz sobre beat» (core)', () => {
  it('Beat, Voz, Dobles y Ad-libs, cada una con un canal de mixer distinto y con nombre', () => {
    const project = createProjectFromTemplate('voz-sobre-beat');
    const tracks = Object.values(project.playlistTracks).sort((a, b) => a.order - b.order);
    expect(tracks.slice(0, 4).map((t) => t.name)).toEqual(['Beat', 'Voz', 'Dobles', 'Ad-libs']);
    const mixers = tracks.slice(0, 4).map((t) => t.mixerTrack);
    expect(new Set(mixers).size).toBe(4);
    for (const { name, mixerTrack } of VOICE_TEMPLATE_TRACKS) expect(project.mixer[mixerTrack]!.name).toBe(name);
  });

  it('la entrada del micro está armada y enlazada a Voz: preparar la voz no crea nada', () => {
    const project = createProjectFromTemplate('voz-sobre-beat');
    const plan = planVocalSetup(project);
    expect(plan.trackCreated).toBe(false);
    expect(plan.trackRenamed).toBe(false);
    expect(plan.routeCreated).toBe(false);
    expect(plan.commands).toEqual([]);
    expect(project.playlistTracks[plan.trackId]!.name).toBe('Voz');
  });

  it('el beat importado cae en la pista Beat, sin renombrar ni crear', () => {
    const project = createProjectFromTemplate('voz-sobre-beat');
    const plan = planBeatImport(project, 0);
    expect(project.playlistTracks[plan.trackId]!.name).toBe('Beat');
    expect(plan.setup).toEqual([]);
    expect(plan.startBeat).toBe(0);
  });

  it('pasa por el bus como cualquier proyecto (un comando sobre él no lanza)', () => {
    const project = createProjectFromTemplate('voz-sobre-beat');
    const voz = Object.values(project.playlistTracks).find((t) => t.name === 'Voz')!;
    expect(() => applyCommand(project, { type: 'patchPlaylistTrack', trackId: voz.id, patch: { muted: true } })).not.toThrow();
  });
});

describe('cableado', () => {
  it('App monta la pantalla de inicio, decide con shouldShowStart y registra los flujos', () => {
    const src = readSource('App.tsx');
    expect(src).toContain('<StartDialogHost />');
    expect(src).toContain('shouldShowStart({');
    expect(src).toContain("import { registerTuneFlow } from './state/flow-tune';");
    expect(src).toContain("import { registerMatchFlow } from './state/flow-match';");
    expect(src).toMatch(/registerTuneFlow\(\);\s*registerMatchFlow\(\);/);
    // La cabecera del panel lateral, del catálogo.
    expect(src).toContain('{PANEL_NAMES.browser.name}');
    expect(src).not.toContain('Biblioteca de sonidos');
  });

  it('la pantalla sale cuando el escritorio ya está restaurado, con una sola ventana detrás', () => {
    const src = readSource('App.tsx');
    const at = src.indexOf('shouldShowStart({');
    expect(src.indexOf('await workspaceReady', at)).toBeGreaterThan(at);
    expect(src).toContain('applyPresetUnfocused(START_WAITING_DESKTOP);');
  });

  it('tras Descartar CUALQUIER cartel de recuperar (autosave o toma interrumpida) sale la pantalla, si no queda otro', () => {
    const src = readSource('App.tsx');
    // Los dos Descartar pasan por el mismo helper…
    expect(src).toContain('showStartAfterDiscard(settled(recovery));');
    expect(src).toMatch(/discardInterruptedTake\(\)\.then\(\(\) => showStartAfterDiscard\(autosavePending\)\)/);
    // …que no se pone encima del otro cartel ni de un proyecto con algo.
    const helper = src.slice(src.indexOf('function showStartAfterDiscard'));
    expect(helper).toContain('if (otherRecoveryPending) return;');
    expect(helper).toContain('useTakeRecovery.getState().offer !== null || !isProjectEmpty(store.project)');
  });

  it('menú: Grabar → Grabar voz sobre un beat…, Ver → Pantalla completa (F11), Ayuda → Pantalla de inicio…', () => {
    const model = readSource('shell/menu-model.ts');
    expect(model).toContain("label: tr('Grabar voz sobre un beat…'");
    expect(model).toContain("{ label: tr('Pantalla completa', 'Full screen'), shortcut: 'F11', action: act.toggleFullScreen }");
    expect(model).toContain("label: tr('Pantalla de inicio…'");
    const bar = readSource('shell/MenuBar.tsx');
    expect(bar).toContain('toggleFullScreen: () => toggleFullScreen(),');
    expect(bar).toContain('openStartScreen: () => openStartScreen(),');
    expect(bar).toContain('startVoiceOverBeat: () => void startVoiceOverBeat(),');
  });

  it('paleta: pantalla completa por window.orbit, pantalla de inicio y preparar la voz', () => {
    const src = readSource('palette/default-commands.ts');
    expect(src).toContain('void window.orbit?.window.toggleFullScreen();');
    for (const id of ['ayuda.inicio', 'ver.pantalla-completa', 'archivo.voz-sobre-beat', 'grabar.preparar-voz']) {
      expect(src).toContain(`id: '${id}'`);
    }
  });

  it('la pantalla de inicio usa las mismas acciones que la paleta', () => {
    const src = readSource('shell/StartDialog.tsx');
    expect(src).toContain("from '../palette/default-commands'");
    expect(src).toMatch(/run\(startVoiceOverBeat\)/);
    expect(src).toMatch(/run\(startNewBeat\)/);
    expect(src).toContain('[START_SCREEN_KEY]: next');
  });
});
