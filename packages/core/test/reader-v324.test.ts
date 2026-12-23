/**
 * Quien pruebe la v4 y vuelva a la v3.24 tiene que poder abrir su proyecto (90 §8.4).
 *
 * Se guarda aquí un proyecto con todo lo que Orbit sabe hacer hoy —recorriendo las
 * tablas, no una lista a mano: lo que se añada mañana entra solo— y se abre con el
 * lector de la v3.24 de verdad. La regla está en `docs/ARCHITECTURE.md`.
 */
import { describe, expect, it } from 'vitest';
import {
  applyCommand, createChannel, createEmptyProject, createProjectFromTemplate, defaultEffectParams, EFFECT_PARAMS, INSTRUMENT_PARAMS, isAutomatableParamRef,
  PROJECT_GENRES, PROJECT_TEMPLATES, serializeProject, type EffectKind, type InstrumentKind, type ParamRef, type Project,
} from '../src/index';
import * as v324 from '../../../tools/compat/v324.mjs';

/** Una curva y un LFO sobre `target`. */
function automate(project: Project, target: ParamRef, n: number): void {
  applyCommand(project, { type: 'addClips', clips: [{
    id: `curva${n}`, kind: 'automation', playlistTrackId: 'curvas', start: 0, length: 4, muted: false, target,
    points: [{ id: `p${n}`, time: 0, value: 0.5, tension: 0 }],
  }] });
  applyCommand(project, { type: 'addLfos', lfos: [{ id: `lfo${n}`, target, shape: 'sine', rateBeats: 4, amount: 0.2, phase: 0, enabled: true }] });
}

/** Todos los instrumentos y todos los efectos, en las tres cadenas, con una curva y un LFO en cada parámetro. */
function everything(): Project {
  const project = createEmptyProject('Todo lo de hoy');
  project.meta.genre = PROJECT_GENRES[0];
  applyCommand(project, { type: 'addPlaylistTrack', track: {
    id: 'curvas', arrangementId: project.activeArrangementId, name: 'Curvas', color: 'red', height: 1, muted: false, order: 90,
  } });
  const targets: ParamRef[] = [{ kind: 'transport', param: 'tempo' }, { kind: 'transport', param: 'swing' }];
  for (const param of ['volume', 'pan', 'stereoWidth', 'eqLow', 'eqMid', 'eqHigh'] as const) targets.push({ kind: 'mixer', trackIndex: 1, param });
  for (const [i, kind] of (Object.keys(INSTRUMENT_PARAMS) as InstrumentKind[]).entries()) {
    const channel = createChannel(kind, i, kind);
    applyCommand(project, { type: 'addChannel', channel });
    for (const param of ['volume', 'pan', 'bend'] as const) targets.push({ kind: 'channelMix', channelId: channel.id, param });
    for (const { key } of INSTRUMENT_PARAMS[kind]) targets.push({ kind: 'channel', channelId: channel.id, param: key });
  }
  const channelId = project.channelOrder.at(-1)!;
  for (const [i, kind] of (Object.keys(EFFECT_PARAMS) as EffectKind[]).entries()) {
    const slot = (id: string) => ({ id: `${id}${i}`, kind, enabled: true, mix: 0.5, params: defaultEffectParams(kind) });
    const at = { trackIndex: 2 + (i % 8), slotIndex: Math.floor(i / 8) };
    applyCommand(project, { type: 'setEffect', ...at, slot: slot('fx') });
    if (i < 4) applyCommand(project, { type: 'setInputEffect', trackIndex: 2, slotIndex: i, slot: slot('ent') });
    if (i < 4) applyCommand(project, { type: 'setChannelEffect', channelId, slotIndex: i, slot: slot('can') });
    for (const { key } of EFFECT_PARAMS[kind]) {
      targets.push({ kind: 'effect', ...at, slotId: `fx${i}`, param: key });
      if (i < 4) targets.push({ kind: 'channelFx', channelId, slotIndex: i, slotId: `can${i}`, param: key });
    }
    targets.push({ kind: 'effect', ...at, slotId: `fx${i}`, param: '$mix' });
  }
  targets.filter((target) => isAutomatableParamRef(target, project)).forEach((target, n) => automate(project, target, n));
  return project;
}

describe('el lector de la v3.24', () => {
  it('abre un proyecto que usa todo lo de hoy, y no pierde nada al volver a guardarlo', () => {
    const project = everything();
    expect(Object.keys(project.clips).length).toBeGreaterThan(200);
    const json = serializeProject(project);
    const back = JSON.parse(v324.serializeProject(v324.parseProject(json))) as Project;
    expect(back.mixer).toEqual(JSON.parse(json).mixer);
    expect(back.channels).toEqual(JSON.parse(json).channels);
    expect(back.clips).toEqual(JSON.parse(json).clips);
    expect(back.lfos).toEqual(JSON.parse(json).lfos);
  });

  it('abre las plantillas de hoy', () => {
    for (const template of PROJECT_TEMPLATES) {
      expect(() => v324.parseProject(serializeProject(createProjectFromTemplate(template.id))), template.id).not.toThrow();
    }
  });

  it('lo que NO abre, y por eso no se crea: un destino de automatización de un tipo nuevo', () => {
    const open = (target: unknown) => () => {
      const project = createEmptyProject('Regla');
      applyCommand(project, { type: 'addPlaylistTrack', track: {
        id: 'curvas', arrangementId: project.activeArrangementId, name: 'Curvas', color: 'red', height: 1, muted: false, order: 90,
      } });
      automate(project, { kind: 'mixer', trackIndex: 1, param: 'volume' }, 0);
      project.clips['curva0']!.target = target as ParamRef;
      return v324.parseProject(JSON.stringify(project));
    };
    expect(open({ kind: 'send', trackIndex: 1, target: 2, param: 'level' })).toThrow();
    expect(open({ kind: 'mixer', trackIndex: 1, param: 'send' })).toThrow();
    // Así sí: colgado de un efecto, con un nombre de parámetro propio.
    expect(open({ kind: 'effect', trackIndex: 1, slotIndex: 0, param: '$send:2' })).not.toThrow();
  });
});
