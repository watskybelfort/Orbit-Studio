/**
 * La UI de «grabar con autotune» (docs/AUTOTUNE.md §3.4), por sus módulos
 * puros y, donde la regla vive en el JSX, leyendo el fuente:
 *
 * - el interruptor del menú de grabar (`record-autotune.ts`): qué comando sale
 *   en cada caso y que su estado sale del proyecto;
 * - las dos cadenas del Mixer (`input-chain.ts`, `fx-chain/`) y la insignia IMPRESO;
 * - la Cadena vocal con los presets de core y «Imprimir el autotune al grabar»;
 * - el menú del clip con toma impresa;
 * - el reparto del medidor de afinación (un solo camino: `app.ts`);
 * - el glosario y la paleta.
 */
import { beforeAll, describe, expect, it, vi } from 'vitest';
import {
  AUTOTUNE_PRESETS,
  EFFECT_PARAMS,
  INPUT_SLOTS,
  MIXER_SLOTS,
  ProjectStore,
  createEmptyProject,
  defaultEffectParams,
  slotParamRef,
  type Clip,
  type EffectSlot,
  type Project,
} from '@orbit/core';
import {
  presetForGenre,
  recordAutotuneCommand,
  recordAutotuneLabel,
  recordAutotuneState,
} from '../src/state/record-autotune';
import {
  MOVE_TO_INPUT_LABEL,
  MOVE_TO_INSERTS_LABEL,
  moveSlotCommand,
  printedBadge,
  slotMenuEntries,
} from '../src/editors/mixer/input-chain';
import {
  paramCommand,
  patchSlotCommand,
  readChain,
  setSlotCommand,
  slotMergeKey,
  type TrackChain,
  type TrackSlotAddress,
} from '../src/editors/fx-chain/chain-address';
import {
  VOCAL_STYLES,
  VOCAL_STYLE_PRESET,
  autotuneHasMode,
  vocalChainCommand,
  vocalChainInsertsNeeded,
  vocalChainPlan,
} from '../src/editors/mixer/vocal-chain';
import { RECORD_AUTOTUNE_LABEL, RECORD_AUTOTUNE_MONITOR_WARNING, recordMenuItems } from '../src/shell/transport-menus';
import { DEFAULT_RECORD_PREFS, implicitMixerToKeep } from '../src/state/record-plan';
import { USE_PRINTED_TAKE_LABEL, USE_RAW_TAKE_LABEL, clipMenuItems, printedTakeContext } from '../src/editors/playlist/clip-actions';
import { synonymsOf } from '../src/shell/glossary';
import { searchCommands } from '../src/palette/search';
import type { PaletteCommand } from '../src/palette/registry';
import { readSource } from './read-source';

let n = 0;
const id = () => `id${++n}`;
const tune = (extra: Partial<EffectSlot> = {}): EffectSlot => ({
  id: id(), kind: 'autotune', enabled: true, mix: 1, params: defaultEffectParams('autotune'), ...extra,
});
const eq = (): EffectSlot => ({ id: id(), kind: 'eq', enabled: true, mix: 1, params: defaultEffectParams('eq') });

function project(): Project {
  const p = createEmptyProject('Grabar con autotune');
  p.key = { root: 2, scale: 'Menor natural', source: 'manual' };
  return p;
}

// La primera carga de la app, en frío, cuesta segundos: fuera del cronómetro de la primera prueba.
beforeAll(async () => {
  await import('../src/state/app');
  vi.resetModules();
});

// ── El interruptor del menú de grabar ───────────────────────────────────────

describe('«Grabar con autotune»', () => {
  it('sin Autotune en la pista entra uno NUEVO en la entrada: preset, tonalidad del tema y modo Directo', () => {
    const p = project();
    const cmd = recordAutotuneCommand(p, 1, true, { presetId: 'trap-duro', newId: id })!;
    expect(cmd.type).toBe('setInputEffect');
    if (cmd.type !== 'setInputEffect') return;
    expect(cmd.slotIndex).toBe(0);
    const params = cmd.slot!.params;
    expect(params['root']).toBe(2);
    expect(params['speed']).toBe(AUTOTUNE_PRESETS.find((x) => x.id === 'trap-duro')!.params['speed']);
    if (autotuneHasMode()) expect(params['mode']).toBe(1);
    // Aplicado, el estado se LEE del proyecto: el interruptor sale encendido.
    const store = new ProjectStore(p);
    store.dispatch(cmd);
    expect(recordAutotuneState(store.project, 1).on).toBe(true);
    expect(store.history.length).toBe(1);
  });

  it('si hay uno en los inserts, lo MUEVE (con sus ajustes) en un paso de undo; apagarlo lo devuelve', () => {
    const p = project();
    const mine = tune({ params: { ...defaultEffectParams('autotune'), speed: 77 } });
    p.mixer[1]!.slots[3] = mine;
    const store = new ProjectStore(p);
    const on = recordAutotuneCommand(store.project, 1, true, { presetId: 'natural', newId: id })!;
    expect(on).toEqual({ type: 'moveEffectToInput', trackIndex: 1, slotIndex: 3 });
    store.dispatch(on);
    expect(store.project.mixer[1]!.inputSlots?.[0]?.params['speed']).toBe(77);
    expect(store.project.mixer[1]!.slots[3]).toBeNull();
    const off = recordAutotuneCommand(store.project, 1, false, { presetId: 'natural', newId: id })!;
    expect(off).toEqual({ type: 'moveInputToEffect', trackIndex: 1, slotIndex: 0 });
    store.dispatch(off);
    expect(recordAutotuneState(store.project, 1)).toMatchObject({ on: false, insertSlot: 0, inputSlot: -1 });
    store.undo();
    store.undo();
    expect(store.project.mixer[1]!.slots[3]?.id).toBe(mine.id);
  });

  it('uno apagado en la entrada se enciende (no se duplica)', () => {
    const p = project();
    p.mixer[1]!.inputSlots = [null, tune({ enabled: false }), null, null];
    expect(recordAutotuneState(p, 1)).toMatchObject({ on: false, inputSlot: 1 });
    expect(recordAutotuneCommand(p, 1, true, { presetId: 'natural', newId: id })).toEqual({
      type: 'patchInputEffect', trackIndex: 1, slotIndex: 1, patch: { enabled: true },
    });
  });

  it('el estado ya pedido, el master, sin entrada o con la cadena llena: no sale comando y dice por qué', () => {
    const p = project();
    expect(recordAutotuneCommand(p, 1, false, { presetId: 'natural', newId: id })).toBeNull();
    expect(recordAutotuneState(p, null).blocked).toMatch(/armada/);
    expect(recordAutotuneState(p, 0).blocked).toMatch(/Master/);
    p.mixer[1]!.inputSlots = Array.from({ length: INPUT_SLOTS }, () => eq());
    expect(recordAutotuneState(p, 1).blocked).toMatch(/llena/);
    expect(recordAutotuneCommand(p, 1, true, { presetId: 'natural', newId: id })).toBeNull();
  });

  it('apagar con los inserts llenos se bloquea (no hay dónde devolverlo)', () => {
    const p = project();
    p.mixer[1]!.inputSlots = [tune(), null, null, null];
    p.mixer[1]!.slots = Array.from({ length: MIXER_SLOTS }, () => eq());
    expect(recordAutotuneState(p, 1).blocked).toMatch(/inserts/);
  });

  it('un canal con el Autotune en la entrada se respeta al preparar la voz (no se muda a otro sin él)', () => {
    const p = project();
    const route = { routeId: null, name: 'Entrada', srcL: 0, srcR: -1, mixerTrack: 3, gain: 1, monitor: false, armed: true, playlistTrackId: null, available: true };
    expect(implicitMixerToKeep(p, route)).toBeUndefined();
    p.mixer[3]!.inputSlots = [tune(), null, null, null];
    expect(implicitMixerToKeep(p, route)).toBe(3);
  });

  it('el preset sale del género que dice el tempo; sin género, «Natural»', () => {
    expect(presetForGenre('trap')).toBe('trap-duro');
    expect(presetForGenre('reggaeton')).toBe('reggaeton');
    expect(presetForGenre('boombap')).toBe('boom-bap-suave');
    expect(presetForGenre('generico')).toBe('natural');
    expect(recordAutotuneLabel(true)).toMatch(/^Grabar con /);
  });

  it('el menú de grabar lleva el interruptor, marcado según el proyecto, y avisa si no te vas a oír', () => {
    const toggle = vi.fn();
    const turnOn = vi.fn();
    const base = { ...DEFAULT_RECORD_PREFS, idle: true, hasSelection: false, midiArmed: false, paramArmed: false };
    const acts = {
      setMode: vi.fn(), setGrid: vi.fn(), setCountIn: vi.fn(), setClick: vi.fn(), setTrim: vi.fn(),
      recordVoice: vi.fn(), toggleMidi: vi.fn(), toggleParam: vi.fn(), toggleAutotune: toggle, turnOnMonitor: turnOn,
    };
    const off = recordMenuItems({ ...base, autotune: { on: false, blocked: null, trackName: 'Voz', monitorOff: true } }, acts);
    const item = off.find((i) => i.label === RECORD_AUTOTUNE_LABEL)!;
    expect(item.checked).toBe(false);
    expect(off.some((i) => i.label === RECORD_AUTOTUNE_MONITOR_WARNING)).toBe(false);
    item.action!();
    expect(toggle).toHaveBeenCalledOnce();

    const on = recordMenuItems({ ...base, autotune: { on: true, blocked: null, trackName: 'Voz', monitorOff: true } }, acts);
    expect(on.find((i) => i.label === RECORD_AUTOTUNE_LABEL)!.checked).toBe(true);
    const warn = on.find((i) => i.label === RECORD_AUTOTUNE_MONITOR_WARNING)!;
    warn.action!();
    expect(turnOn).toHaveBeenCalledOnce();
    // Con el monitor encendido, no hay aviso.
    const heard = recordMenuItems({ ...base, autotune: { on: true, blocked: null, trackName: 'Voz', monitorOff: false } }, acts);
    expect(heard.some((i) => i.label === RECORD_AUTOTUNE_MONITOR_WARNING)).toBe(false);
    // Grabando no se toca; bloqueado, en gris y con el motivo.
    expect(recordMenuItems({ ...base, idle: false, autotune: { on: false, blocked: null, trackName: 'Voz', monitorOff: false } }, acts)
      .find((i) => i.label === RECORD_AUTOTUNE_LABEL)!.disabled).toBe(true);
    const blocked = recordMenuItems({ ...base, autotune: { on: false, blocked: 'llena', trackName: 'Voz', monitorOff: false } }, acts)
      .find((i) => i.label === RECORD_AUTOTUNE_LABEL)!;
    expect(blocked).toMatchObject({ disabled: true, title: 'llena' });
    // Si por esa pista ya suena otra parte del beat, se dice antes de pulsar.
    for (const on of [false, true]) {
      const shared = recordMenuItems({ ...base, autotune: { on, blocked: null, trackName: 'Kick', monitorOff: false, shared: 'Comparten efectos.' } }, acts)
        .find((i) => i.label === RECORD_AUTOTUNE_LABEL)!;
      expect(shared.title).toMatch(/ Comparten efectos\.$/);
    }
  });

  it('cableado: el menú lee el estado del proyecto al abrirse, no de un estado propio', () => {
    const menu = readSource('shell/RecordMenu.tsx');
    expect(menu).toContain('const tune = recordAutotuneView();');
    expect(menu).toContain('toggleAutotune: toggleRecordAutotune');
    // El BOTÓN no guarda estado propio del autotune (el panel «Preparar la
    // voz», más abajo en el mismo archivo, sí tiene el suyo: medir el micro).
    const button = menu.slice(menu.indexOf('export function RecordButton'), menu.indexOf('// ── Preparar la voz'));
    expect(button.length).toBeGreaterThan(0);
    expect(button).not.toMatch(/useState\(/);
    const action = readSource('state/record-autotune-action.ts');
    expect(action).toContain('store.dispatch(command, { label })');
  });
});

// ── Las dos cadenas del Mixer ──────────────────────────────────────────────

describe('Mixer: entrada e inserts', () => {
  const at = (chain: TrackChain['chain'], trackIndex: number, slotIndex: number): TrackSlotAddress => ({ chain, trackIndex, slotIndex });

  it('cada gesto sale con el comando de SU cadena', () => {
    const slot = eq();
    expect(setSlotCommand(at('input', 2, 1), slot)).toEqual({ type: 'setInputEffect', trackIndex: 2, slotIndex: 1, slot });
    expect(setSlotCommand(at('insert', 2, 1), null)).toEqual({ type: 'setEffect', trackIndex: 2, slotIndex: 1, slot: null });
    expect(patchSlotCommand(at('input', 2, 0), { enabled: false }).type).toBe('patchInputEffect');
    expect(patchSlotCommand(at('insert', 2, 0), { mix: 0.5 }).type).toBe('patchEffect');
    expect(paramCommand(at('input', 2, 0), 'speed', 4)).toEqual({ type: 'setInputEffectParam', trackIndex: 2, slotIndex: 0, key: 'speed', value: 4 });
    expect(paramCommand(at('insert', 2, 0), 'speed', 4).type).toBe('setEffectParam');
    // Las ráfagas de la entrada no se funden con las del insert del mismo hueco.
    expect(slotMergeKey(at('input', 2, 0), 'mix')).not.toBe(slotMergeKey(at('insert', 2, 0), 'mix'));
  });

  it('la entrada tiene 4 huecos aunque la pista no la tenga; los inserts, 10', () => {
    const p = project();
    expect(readChain(p, { chain: 'input', trackIndex: 1 })).toEqual([null, null, null, null]);
    expect(readChain(p, { chain: 'insert', trackIndex: 1 })).toHaveLength(MIXER_SLOTS);
  });

  it('el menú «⋯» pasa el efecto a la otra cadena, y en gris si no cabe', () => {
    const p = project();
    p.mixer[1]!.slots[2] = tune();
    const [toInput] = slotMenuEntries(p.mixer[1]!, at('insert', 1, 2));
    expect(toInput).toMatchObject({ label: MOVE_TO_INPUT_LABEL, disabled: false, command: { type: 'moveEffectToInput', trackIndex: 1, slotIndex: 2 } });
    p.mixer[1]!.inputSlots = [eq(), null, null, null];
    const [toInserts] = slotMenuEntries(p.mixer[1]!, at('input', 1, 0));
    expect(toInserts).toMatchObject({ label: MOVE_TO_INSERTS_LABEL, command: { type: 'moveInputToEffect', trackIndex: 1, slotIndex: 0 } });
    p.mixer[1]!.inputSlots = Array.from({ length: INPUT_SLOTS }, () => eq());
    expect(slotMenuEntries(p.mixer[1]!, at('insert', 1, 2))[0]).toMatchObject({ disabled: true, command: null });
    expect(moveSlotCommand(p.mixer[1]!, at('insert', 1, 5))).toBeNull(); // hueco vacío
    // El master no tiene entrada.
    p.mixer[0]!.slots[0] = eq();
    expect(slotMenuEntries(p.mixer[0]!, at('insert', 0, 0))).toEqual([]);
  });

  it('IMPRESO solo con algún efecto de entrada ENCENDIDO', () => {
    expect(printedBadge({}).show).toBe(false);
    expect(printedBadge({ inputSlots: [tune({ enabled: false }), null, null, null] }).show).toBe(false);
    const badge = printedBadge({ inputSlots: [tune(), null, null, null] });
    expect(badge.show).toBe(true);
    expect(badge.title).toContain('Orbit Tune');
  });

  it('cableado: sección Entrada encima de los inserts, insignia en el strip y el panel del Autotune en su ventana', () => {
    const chain = readSource('editors/mixer/ChainPanel.tsx');
    const input = chain.indexOf("<FxChain at={{ chain: 'input', trackIndex }} />");
    const insert = chain.indexOf("<FxChain at={{ chain: 'insert', trackIndex }} />");
    expect(input).toBeGreaterThan(0);
    expect(input).toBeLessThan(insert);
    expect(readSource('editors/mixer/Mixer.tsx')).toContain('stripTags(t, identity,');
    expect(readSource('plugin-window/bodies/FxBody.tsx')).toContain('<AutotunePanel {...at} framed />');
    // La entrada no se automatiza: sin ParamRef para sus perillas.
    expect(slotParamRef({ ...at('input', 1, 0), slot: tune() }, 'speed')).toBeNull();
  });
});

// ── Cadena vocal ───────────────────────────────────────────────────────────

describe('Cadena vocal: presets de core e «Imprimir el autotune al grabar»', () => {
  it('el Autotune de cada estilo es el preset de core, sin valores duplicados', () => {
    const p = project();
    for (const style of VOCAL_STYLES) {
      const preset = AUTOTUNE_PRESETS.find((x) => x.id === VOCAL_STYLE_PRESET[style.id])!;
      expect(preset, style.id).toBeDefined();
      const at = vocalChainPlan(style.id, p).items[0]!;
      for (const [key, value] of Object.entries(preset.params)) expect(at.params[key], `${style.id}.${key}`).toBe(value);
      expect(at.params['root']).toBe(2);
    }
    expect(readSource('editors/mixer/vocal-chain.ts')).not.toMatch(/tune\(\d/);
  });

  it('con «imprimir», el Autotune va a la entrada (modo Directo) y el resto a inserts, en un paso de undo', () => {
    const p = project();
    const store = new ProjectStore(p);
    const plan = vocalChainPlan('trap', store.project);
    expect(vocalChainInsertsNeeded(plan, store.project.mixer[1]!, { print: true })).toBe(plan.items.length - 1);
    const cmd = vocalChainCommand(plan, store.project.mixer[1]!, 1, id, { print: true })!;
    store.dispatch(cmd);
    const track = store.project.mixer[1]!;
    expect(track.inputSlots?.[0]?.kind).toBe('autotune');
    if (EFFECT_PARAMS.autotune.some((s) => s.key === 'mode')) expect(track.inputSlots?.[0]?.params['mode']).toBe(1);
    expect(track.slots.slice(0, 5).map((s) => s?.kind)).toEqual(['eq', 'compressor', 'deesser', 'delay', 'reverb']);
    expect(store.history.length).toBe(1);
    store.undo();
    expect(store.project.mixer[1]!.inputSlots).toBeUndefined();
  });

  it('sin «imprimir», o con la entrada llena, todo a inserts como siempre', () => {
    const p = project();
    const plan = vocalChainPlan('reggaeton', p);
    const plain = vocalChainCommand(plan, p.mixer[1]!, 1, id);
    expect(plain?.type === 'batch' && plain.commands.every((c) => c.type === 'setEffect')).toBe(true);
    p.mixer[1]!.inputSlots = Array.from({ length: INPUT_SLOTS }, () => eq());
    const full = vocalChainCommand(plan, p.mixer[1]!, 1, id, { print: true });
    expect(full?.type === 'batch' && full.commands.every((c) => c.type === 'setEffect')).toBe(true);
  });

  it('cableado: la opción sale en la vista previa y está puesta de fábrica', () => {
    const chain = readSource('editors/mixer/ChainPanel.tsx');
    expect(chain).toContain('useState(true)');
    expect(chain).toContain('Imprimir el autotune al grabar');
    expect(chain).toContain('{ print: vocalPrint }');
  });
});

// ── El clip con toma impresa ───────────────────────────────────────────────

describe('menú del clip: voz cruda o impresa', () => {
  const clip = (sampleId: string): Clip => ({ id: 'c', kind: 'audio', playlistTrackId: 't', start: 0, length: 4, muted: false, sampleId });
  const take = { clipId: 'c', rawSampleId: 'raw', printedSampleId: 'imp', chain: [] };
  const acts = () => ({
    useTake: vi.fn(), tuneToSong: vi.fn(), matchToProject: vi.fn(), adoptTempo: vi.fn(), openEditor: vi.fn(), toggleMute: vi.fn(),
    choosePrinted: vi.fn(),
  });
  const ctx = (c: Clip, project: Pick<Project, 'printedTakes'>) => ({
    clip: c, lanes: 1, name: 'Voz', keyLabel: null, audioEditorName: 'Editor de audio', ...printedTakeContext(project, c),
  });

  it('dice cuál suena y deja elegir la otra', () => {
    const a = acts();
    const items = clipMenuItems(ctx(clip('imp'), { printedTakes: { c: take } }), a);
    const choices = (list: { label: string }[]) => list.map((i) => i.label).filter((l) => l === USE_RAW_TAKE_LABEL || l === USE_PRINTED_TAKE_LABEL);
    expect(items[0]).toMatchObject({ label: 'Suena la impresa (con los efectos de entrada)', heading: true });
    expect(choices(items)).toEqual([USE_RAW_TAKE_LABEL]);
    items.find((i) => i.label === USE_RAW_TAKE_LABEL)!.action!();
    expect(a.choosePrinted).toHaveBeenCalledWith('raw');
    const now = clipMenuItems(ctx(clip('raw'), { printedTakes: { c: take } }), a);
    expect(now[0]!.label).toBe('Suena la voz cruda');
    expect(choices(now)).toEqual([USE_PRINTED_TAKE_LABEL]);
    const edited = clipMenuItems(ctx(clip('otro'), { printedTakes: { c: take } }), a);
    expect(edited[0]!.label).toBe('Suena una versión editada');
    expect(choices(edited)).toEqual([USE_RAW_TAKE_LABEL, USE_PRINTED_TAKE_LABEL]);
  });

  it('un clip sin toma impresa no lleva las entradas', () => {
    const items = clipMenuItems(ctx(clip('x'), {}), acts());
    expect(items.some((i) => i.label === USE_RAW_TAKE_LABEL)).toBe(false);
  });

  it('cableado: la Playlist despacha usePrintedTake por el bus', () => {
    const playlist = readSource('editors/playlist/Playlist.tsx');
    expect(playlist).toContain("store.dispatch({ type: 'usePrintedTake', clipId: menuClip.id, use }");
    expect(playlist).toContain('...printedTakeContext(project, menuClip)');
  });
});

// ── El medidor del panel: un solo camino ───────────────────────────────────

describe('medidor de afinación', () => {
  it('app.ts reparte `frame.tune` y tune-feed ya no se encadena a onMeters', () => {
    const app = readSource('state/app.ts');
    expect(app).toContain('ingestTuneFrame(frame);');
    const feed = readSource('editors/autotune/tune-feed.ts');
    expect(feed).not.toMatch(/engine\.onMeters\s*=/);
    expect(feed).not.toMatch(/previous\?\.\(frame\)/);
  });

  // Importa el grafo de state/app en frío: ver live-input-midi-releases.
  it('sin panel vigilando no se acumula nada; vigilando, cada frame entra UNA vez', { timeout: 60_000 }, async () => {
    vi.resetModules();
    vi.stubGlobal('window', { addEventListener: () => undefined, removeEventListener: () => undefined });
    vi.stubGlobal('navigator', {});
    const app = await import('../src/state/app');
    const watch = vi.spyOn(app.engine, 'watchTune').mockImplementation(() => undefined);
    const feed = await import('../src/editors/autotune/tune-feed');
    const frame = { tune: new Float32Array([60, 60, 60, 1, 61, 61, 61, 1]), tuneLatency: 128 };
    feed.ingestTuneFrame(frame, 1000);
    expect(feed.tuneHistory.size).toBe(0);
    const stop = feed.startTuneWatch('slot');
    expect(watch).toHaveBeenCalledWith('slot');
    // Por el gancho de verdad: el que monta app.ts.
    app.engine.onMeters?.({ ...(app.engine.lastMeters ?? {}), peaks: [], rms: [], masterRms: [0, 0], positionBeats: 0, playing: false, cpu: 0, ...frame } as never);
    expect(feed.tuneHistory.size).toBe(2);
    stop();
    expect(watch).toHaveBeenLastCalledWith(null);
    expect(feed.isTuneWatching()).toBe(false);

    // Dos paneles a la vez: al cerrar el de encima, el de abajo sigue vivo.
    const first = feed.startTuneWatch('uno');
    const second = feed.startTuneWatch('dos');
    expect(watch).toHaveBeenLastCalledWith('dos');
    second();
    second();
    expect(watch).toHaveBeenLastCalledWith('uno');
    expect(feed.isTuneWatching()).toBe(true);
    // Y dos vistas del MISMO Autotune no borran lo que ya se veía.
    feed.ingestTuneFrame(frame, 1000);
    const twin = feed.startTuneWatch('uno');
    first();
    expect(feed.tuneHistory.size).toBe(2);
    twin();
    expect(watch).toHaveBeenLastCalledWith(null);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });
});

// ── Glosario y paleta ──────────────────────────────────────────────────────

describe('glosario y paleta', () => {
  it('los sinónimos nuevos', () => {
    expect(synonymsOf('input fx')).toContain('efectos de entrada');
    expect(synonymsOf('imprimir')).toContain('impreso');
    expect(synonymsOf('cruda')).toContain('impresa');
    expect(synonymsOf('raw')).toContain('cruda');
    expect(synonymsOf('latencia')).toContain('modo directo');
    // Nada de esto se cuela en las búsquedas de siempre.
    for (const q of ['grabar', 'voz', 'toma']) {
      expect(synonymsOf(q), q).not.toContain('impresa');
      expect(synonymsOf(q), q).not.toContain('efectos de entrada');
    }
  });

  const cmd = (id: string, title: string, keywords: string): PaletteCommand => ({ id, title, group: 'Grabar', keywords, run: () => {} });
  const LIST: PaletteCommand[] = [
    cmd('grabar.con-autotune', RECORD_AUTOTUNE_LABEL, 'autotune afinar efectos de entrada imprimir impreso input fx print toma impresa voz cruda modo directo baja latencia'),
    cmd('audio.afinar-al-tema', 'Afinar al tema…', 'afinar autotune pitch tonalidad escala voz acordes'),
    cmd('grabar.voz', 'Grabar voz en su pista', 'voz vocal toma rec record cantar rap micro'),
  ];

  it('«grabar con autotune», «efectos de entrada», «input fx», «voz cruda», «impresa» y «modo directo» llevan al interruptor', () => {
    for (const q of ['grabar con autotune', 'efectos de entrada', 'input fx', 'voz cruda', 'impresa', 'modo directo', 'latencia']) {
      expect(searchCommands(LIST, q)[0]?.id, q).toBe('grabar.con-autotune');
    }
    // Y lo de siempre sigue donde estaba.
    expect(searchCommands(LIST, 'grabar')[0]?.id).not.toBe('audio.afinar-al-tema');
    expect(searchCommands(LIST, 'pitch')[0]?.id).toBe('audio.afinar-al-tema');
  });

  it('cableado: la paleta registra el interruptor con el mismo texto que el menú', () => {
    const palette = readSource('palette/default-commands.ts');
    expect(palette).toContain("id: 'grabar.con-autotune'");
    expect(palette).toContain('RECORD_AUTOTUNE_LABEL');
    expect(palette).toContain('run: () => toggleRecordAutotune()');
  });
});
