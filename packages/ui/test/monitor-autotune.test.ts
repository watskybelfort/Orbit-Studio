/**
 * Al encender «Escucharme», la voz pasa por un Autotune ya configurado. La
 * decisión (`monitor/auto-tune-model.ts`), sobre el bus de comandos de verdad.
 */
import { describe, expect, it } from 'vitest';
import {
  AUTOTUNE_SCALES,
  INPUT_SLOTS,
  ProjectStore,
  createChannel,
  createEmptyProject,
  createInputRoute,
  defaultEffectParams,
  inputRouteLabel,
  resolveInputRoutes,
  type EffectSlot,
  type Project,
  type ProjectKey,
  type ResolvedInputRoute,
} from '@orbit/core';
import {
  autoTuneDecision,
  autoTuneMessage,
  autoTuneSkipText,
  isVoiceRoute,
  seenKey,
  voiceAutotune,
  type AutoTuneOptions,
} from '../src/monitor/auto-tune-model';
import { MAX_SEEN, parseSeen, parseVoiceRange } from '../src/monitor/auto-tune-prefs';
import { planVocalSetup } from '../src/state/vocal';
import { readSource } from './read-source';

let n = 0;
const opts = (extra: Partial<AutoTuneOptions> = {}): AutoTuneOptions => ({
  enabled: true, recording: false, seen: () => false, presetId: 'trap-duro', voiceRange: null,
  newId: () => `id${++n}`, vocalSetup: planVocalSetup, detectKey: () => null, ...extra,
});
const tune = (enabled = true): EffectSlot => ({ id: `t${++n}`, kind: 'autotune', enabled, mix: 1, params: { ...defaultEffectParams('autotune'), speed: 77 } });
const implicit = (p: Project, mixerTrack = 1): ResolvedInputRoute =>
  resolveInputRoutes(p, { fallback: { mixerTrack, gain: 0.8, monitor: true } })[0]!;

function song(key = true): Project {
  const p = createEmptyProject('Tema');
  if (key) p.key = { root: 2, scale: 'Menor natural', source: 'manual' };
  return p;
}
/** El beat por el insert 1, como deja «Nuevo beat». */
function withKick(p = song()): Project {
  const kick = createChannel('drums', 0, 'Kick');
  kick.mixerTrack = 1;
  const store = new ProjectStore(p);
  store.dispatch({ type: 'addChannel', channel: kick });
  return store.project;
}

describe('el Autotune se pone solo al escucharse', () => {
  it('en la ENTRADA, en la tonalidad del tema, modo Directo y con el estilo del género; un paso de deshacer', () => {
    const store = new ProjectStore(song());
    const d = autoTuneDecision(store.project, implicit(store.project), opts());
    expect(d.skip).toBeNull();
    const before = JSON.stringify(store.project);
    store.dispatch(d.command!);
    const found = voiceAutotune(store.project, 1)!;
    expect(found.chain).toBe('input');
    expect(found.slot.params).toMatchObject({ root: 2, scale: AUTOTUNE_SCALES.indexOf('Menor natural'), mode: 1, speed: 0, vibrato: 0 });
    expect(store.history).toHaveLength(1);
    store.undo();
    expect(JSON.stringify(store.project)).toBe(before);
  });

  it('nunca en el insert del kick: prepara la voz en uno libre, conserva monitor y ganancia, y sigue siendo un paso', () => {
    const p = withKick();
    const store = new ProjectStore(p);
    const kick = JSON.stringify(store.project.mixer[1]);
    const d = autoTuneDecision(store.project, implicit(store.project), opts());
    store.dispatch(d.command!);
    expect(d.trackIndex).not.toBe(1);
    expect(JSON.stringify(store.project.mixer[1])).toBe(kick);
    expect(voiceAutotune(store.project, d.trackIndex)?.chain).toBe('input');
    expect(resolveInputRoutes(store.project)[0]).toMatchObject({ mixerTrack: d.trackIndex, monitor: true, gain: 0.8 });
    expect(store.history).toHaveLength(1);
  });

  it('si la pista la eligió el usuario y por ella suena el beat, no le muda la voz: lo explica', () => {
    const p = withKick();
    expect(autoTuneDecision(p, implicit(p), opts({ fixedTrack: true }))).toMatchObject({ command: null, skip: 'busy-insert' });
  });

  it.each([
    ['encendido en inserts', (p: Project) => { p.mixer[1]!.slots[2] = tune(); }],
    ['apagado en inserts', (p: Project) => { p.mixer[1]!.slots[2] = tune(false); }],
    ['encendido en la entrada', (p: Project) => { p.mixer[1]!.inputSlots = [tune(), null, null, null]; }],
    ['apagado en la entrada', (p: Project) => { p.mixer[1]!.inputSlots = [null, tune(false), null, null]; }],
  ])('con uno ya puesto (%s) no duplica ni pisa sus ajustes', (_, put) => {
    const p = song();
    put(p);
    expect(autoTuneDecision(p, implicit(p), opts())).toMatchObject({ command: null, skip: 'present', trackIndex: 1 });
  });

  it('si lo quitó el usuario no vuelve solo; en otra pista del mismo tema, sí', () => {
    const p = song();
    const seen = (k: string) => k === seenKey(p, 1);
    expect(autoTuneDecision(p, implicit(p), opts({ seen }))).toMatchObject({ command: null, skip: 'removed' });
    expect(autoTuneDecision(p, implicit(p, 4), opts({ seen })).command).not.toBeNull();
  });

  it('apagado en preferencias, grabando, sin entrada, al Master o con la entrada llena: nada', () => {
    const p = song();
    expect(autoTuneDecision(p, implicit(p), opts({ enabled: false })).skip).toBe('off');
    expect(autoTuneDecision(p, implicit(p), opts({ recording: true })).skip).toBe('recording');
    expect(autoTuneDecision(p, null, opts()).skip).toBe('no-input');
    expect(autoTuneDecision(p, implicit(p, 0), opts()).skip).toBe('master');
    p.mixer[1]!.inputSlots = Array.from({ length: INPUT_SLOTS }, () => ({ ...tune(), kind: 'eq' as const, params: defaultEffectParams('eq') }));
    expect(autoTuneDecision(p, implicit(p), opts()).skip).toBe('full');
  });

  it('una entrada declarada que no es la de la voz no se toca', () => {
    const store = new ProjectStore(song());
    const guitar = createInputRoute(0, undefined, 'Guitarra DI');
    store.dispatch({ type: 'addInputRoute', route: guitar });
    const route = resolveInputRoutes(store.project)[0]!;
    expect(isVoiceRoute(store.project, route)).toBe(false);
    expect(autoTuneDecision(store.project, route, opts()).skip).toBe('not-voice');
  });

  it('sí es la de la voz: «Voz», la que cae en la pista «Voz», o la de fábrica si no hay otra', () => {
    const store = new ProjectStore(song());
    const generic = createInputRoute(0, 1);
    store.dispatch({ type: 'addInputRoute', route: generic });
    const at = (i: number) => resolveInputRoutes(store.project)[i]!;
    // Los nombres que core da de fábrica se toman por «sin nombre».
    for (const name of [inputRouteLabel(0), inputRouteLabel(0, 1)]) expect(isVoiceRoute(store.project, { ...at(0), name })).toBe(true);
    expect(isVoiceRoute(store.project, at(0))).toBe(true);
    store.dispatch({ type: 'addInputRoute', route: createInputRoute(2, undefined, 'Voz') });
    expect(isVoiceRoute(store.project, at(1))).toBe(true);
    expect(isVoiceRoute(store.project, at(0))).toBe(false);
  });

  it('sin tonalidad: la de las notas entra en el mismo paso; y si no se sabe, a la nota más cercana', () => {
    const key: ProjectKey = { root: 6, scale: 'Menor natural', source: 'midi', confidence: 0.7 };
    const store = new ProjectStore(song(false));
    const d = autoTuneDecision(store.project, implicit(store.project), opts({ detectKey: () => key }));
    store.dispatch(d.command!);
    expect(store.project.key).toMatchObject({ root: 6 });
    expect(voiceAutotune(store.project, 1)!.slot.params['root']).toBe(6);
    expect(store.history).toHaveLength(1);
    const blind = autoTuneDecision(song(false), implicit(song(false)), opts());
    const cmd = blind.command!;
    expect(cmd.type === 'setInputEffect' && cmd.slot!.params['scale']).toBe(AUTOTUNE_SCALES.indexOf('Cromática'));
  });

  it('recuerda el tipo de voz del cantante', () => {
    const p = song();
    const cmd = autoTuneDecision(p, implicit(p), opts({ voiceRange: 2 })).command!;
    expect(cmd.type === 'setInputEffect' && cmd.slot!.params['range']).toBe(2);
    expect(parseVoiceRange('2')).toBe(2);
    expect(parseVoiceRange('3')).toBeNull();
    expect(parseVoiceRange(null)).toBeNull();
  });

  it('lo guardado corrupto no rompe, y no crece sin fin', () => {
    expect(parseSeen('no es json')).toEqual([]);
    expect(parseSeen('{"a":1}')).toEqual([]);
    expect(parseSeen(JSON.stringify(['a', 3, 'b']))).toEqual(['a', 'b']);
    expect(parseSeen(JSON.stringify(Array.from({ length: MAX_SEEN + 9 }, (_, i) => `k${i}`)))).toHaveLength(MAX_SEEN);
  });

  it('los avisos se explican en llano', () => {
    expect(autoTuneMessage('Trap duro', { root: 2, scale: 'Menor natural', source: 'manual' }, false)).toMatch(/Re menor natural.*se guarda aparte/);
    expect(autoTuneMessage('Natural', null, false)).toMatch(/nota más cercana/);
    for (const s of ['removed', 'not-voice', 'busy-insert', 'master', 'full', 'recording'] as const) expect(autoTuneSkipText(s)).toBeTruthy();
    expect(autoTuneSkipText('present')).toBeNull();
    expect(autoTuneSkipText(null)).toBeNull();
  });

  it('cableado: el monitor lo pide después de abrir el micro, y no lo importa', () => {
    const src = readSource('state/input-monitor.ts');
    expect(src).not.toMatch(/import \{[^}]*\} from '\.\.\/monitor\/auto-tune'/);
    expect(readSource('monitor/auto-tune.ts')).toContain('setVoiceTuner({ apply: applyAutoTune');
    const on = src.slice(src.indexOf('async function turnMonitorOn'));
    const [opens, tunes] = [on.indexOf("await startInputMonitor('meter')"), on.indexOf('hearWithAutotune(')];
    // Los dos tienen que estar: con uno renombrado, −1 siempre es «antes».
    expect(Math.min(opens, tunes)).toBeGreaterThan(-1);
    expect(opens).toBeLessThan(tunes);
  });
});
