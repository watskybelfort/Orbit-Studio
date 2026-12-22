/**
 * La vista Simple del Autotune (`editors/autotune/simple-model.ts`): el control
 * de fuerza y sus parámetros, ida y vuelta; tonalidad, tipo de voz y lo que se
 * tocó en Avanzada.
 */
import { describe, expect, it } from 'vitest';
import {
  AUTOTUNE_PRESETS,
  AUTOTUNE_SCALES,
  EFFECT_PARAMS,
  ProjectStore,
  applyAutotunePreset,
  createEmptyProject,
  defaultEffectParams,
  matchAutotunePreset,
  type Command,
  type EffectSlot,
  type Project,
} from '@orbit/core';
import type { SlotAddress } from '../src/editors/autotune/autotune-actions';
import { fullParams, readAutotuneSlot } from '../src/editors/autotune/autotune-actions';
import { parseAutotuneView } from '../src/editors/autotune/autotune-view';
import {
  SIMPLE_STYLES,
  SOFTER_STRENGTH,
  SONG_KEY_VALUE,
  STRENGTH_ANCHORS,
  noteAllowed,
  STRENGTH_KEYS,
  VOICE_TYPES,
  advancedExtras,
  clearExtrasCommand,
  enabledCommand,
  fixes,
  keyOptionCommand,
  keyOptions,
  keyStatus,
  matchKeyCommand,
  strengthCommand,
  strengthMergeKey,
  strengthOf,
  strengthParams,
  strengthText,
  styleCommand,
  sungNote,
  sungNoteText,
} from '../src/editors/autotune/simple-model';

const addr: SlotAddress = { chain: 'input', trackIndex: 1, slotIndex: 0 };
function rig(params: Record<string, number> = {}, key = true) {
  const p = createEmptyProject('Tema');
  if (key) p.key = { root: 2, scale: 'Menor natural', source: 'manual' };
  const slot: EffectSlot = { id: 'at', kind: 'autotune', enabled: true, mix: 1, params: { ...defaultEffectParams('autotune'), root: 2, ...params } };
  p.mixer[1]!.inputSlots = [slot, null, null, null];
  const store = new ProjectStore(p);
  const read = () => readAutotuneSlot(store.project, addr)!;
  const run = (c: Command | null, mergeKey?: string) => { if (c) store.dispatch(c, mergeKey ? { mergeKey } : {}); };
  return { store, read, run };
}

describe('fuerza ↔ parámetros', () => {
  it('ida y vuelta exacta en las 101 posiciones', () => {
    for (let s = 0; s <= 100; s++) expect(strengthOf({ params: { ...strengthParams(s) } }), String(s)).toEqual({ value: s, exact: true });
  });

  it('monótona: ningún parámetro cambia de sentido, y cada paso mueve algo', () => {
    for (let s = 1; s <= 100; s++) {
      const a = strengthParams(s - 1);
      const b = strengthParams(s);
      for (const k of STRENGTH_KEYS) expect((b[k] - a[k]) * (k === 'amount' ? 1 : -1), `${k} en ${s}`).toBeGreaterThanOrEqual(0);
      expect(STRENGTH_KEYS.some((k) => a[k] !== b[k]), String(s)).toBe(true);
    }
  });

  it('todo dentro del rango de cada perilla', () => {
    for (const k of STRENGTH_KEYS) {
      const spec = EFFECT_PARAMS.autotune.find((p) => p.key === k)!;
      for (let s = 0; s <= 100; s++) {
        expect(strengthParams(s)[k]).toBeGreaterThanOrEqual(spec.min);
        expect(strengthParams(s)[k]).toBeLessThanOrEqual(spec.max);
      }
    }
  });

  it('los estilos caen en la escala, en orden, con los valores de core', () => {
    const at = SIMPLE_STYLES.map((st) => strengthOf({ params: applyAutotunePreset(defaultEffectParams('autotune'), st.presetId) }));
    expect(at.every((r) => r.exact)).toBe(true);
    expect(at.map((r) => r.value)).toEqual([25, 50, 75, 100, 100]);
    expect(STRENGTH_ANCHORS.map((a) => a.at)).toEqual([0, 25, 50, 75, 100]);
    for (const st of SIMPLE_STYLES) expect(AUTOTUNE_PRESETS.some((p) => p.id === st.presetId)).toBe(true);
  });

  it('un arrastre entero es UN paso y deshacerlo devuelve también lo que no movió la primera pulsación', () => {
    const { store, read, run } = rig(applyAutotunePreset({}, 'natural'));
    const before = fullParams(read());
    for (let s = 51; s <= 100; s++) run(strengthCommand(addr, s), strengthMergeKey(addr));
    expect(strengthOf(read())).toEqual({ value: 100, exact: true });
    expect(store.history).toHaveLength(1);
    store.undo();
    expect(fullParams(read())).toEqual(before);
  });

  it('no toca lo que no es fuerza (tonalidad, voz, detección, transponer)', () => {
    const { read, run } = rig({ range: 2, tracking: 0.85, transpose: 3, noteMask: 5 });
    run(strengthCommand(addr, 40));
    expect(read().params).toMatchObject({ root: 2, range: 2, tracking: 0.85, transpose: 3, noteMask: 5 });
  });

  it('lo tocado en Avanzada se reconoce y se DICE: posición parecida, no exacta', () => {
    const natural = applyAutotunePreset(defaultEffectParams('autotune'), 'natural');
    const near = strengthOf({ params: { ...natural, humanize: 0.9 } });
    expect(near.exact).toBe(false);
    expect(Math.abs(near.value - 50)).toBeLessThan(20);
    // Los de fábrica (velocidad 0 con el vibrato entero) tampoco son una posición.
    expect(strengthOf({ params: defaultEffectParams('autotune') }).exact).toBe(false);
  });

  it('cada tramo tiene su frase', () => {
    expect(new Set([0, 25, 50, 75, 100].map(strengthText)).size).toBe(5);
  });
});

describe('estilo, voz y encendido', () => {
  it('elegir un estilo pone el preset entero en un paso y conserva tonalidad y voz', () => {
    const { store, read, run } = rig({ range: 2, transpose: 12, preserve: 0 });
    run(styleCommand(addr, read(), 'natural'));
    expect(matchAutotunePreset(fullParams(read()))?.id).toBe('natural');
    expect(read().params).toMatchObject({ root: 2, range: 2, transpose: 0 });
    expect(store.history).toHaveLength(1);
  });

  it('grave, media y aguda son los valores de la perilla «Voz»', () => {
    const options = EFFECT_PARAMS.autotune.find((p) => p.key === 'range')!.options!;
    expect(VOICE_TYPES.map((v) => options[v.range])).toEqual(['Grave', 'Media', 'Aguda']);
  });

  it('se enciende y se apaga en su cadena', () => {
    const { read, run } = rig();
    run(enabledCommand(addr, false));
    expect(read().enabled).toBe(false);
    expect(enabledCommand({ ...addr, chain: 'insert' }, true).type).toBe('patchEffect');
    expect(enabledCommand({ chain: 'channel', channelId: 'c', slotIndex: 0 }, true).type).toBe('patchChannelEffect');
  });

  it('Simple de fábrica, y Avanzada solo si se guardó', () => {
    expect(parseAutotuneView(null)).toBe('simple');
    expect(parseAutotuneView('cualquiera')).toBe('simple');
    expect(parseAutotuneView('advanced')).toBe('advanced');
  });
});

describe('tonalidad', () => {
  it('siguiendo al tema, el desplegable lo dice; forzada, enseña la forzada', () => {
    const { store, read, run } = rig();
    expect(keyOptions(store.project, read()).value).toBe(SONG_KEY_VALUE);
    expect(keyStatus(store.project, read())).toMatchObject({ matches: true, songLabel: 'Re menor natural' });
    run(keyOptionCommand(addr, store.project, read(), '7:1'));
    expect(read().params).toMatchObject({ root: 7, scale: 1 });
    expect(keyOptions(store.project, read()).value).toBe('7:1');
    run(matchKeyCommand(addr, store.project, read()));
    expect(keyStatus(store.project, read()).matches).toBe(true);
    expect(matchKeyCommand(addr, store.project, read())).toBeNull();
  });

  it('una escala rara de Avanzada sale en la lista (nunca se enseña otra que la puesta)', () => {
    for (let scale = 0; scale <= 10; scale++) {
      const { store, read } = rig({ root: 5, scale });
      const { value, options } = keyOptions(store.project, read());
      expect(options.filter((o) => o.value === value), String(scale)).toHaveLength(1);
    }
  });

  it('elegir tonalidad quita las notas a mano, que mandarían sobre ella', () => {
    const { store, read, run } = rig({ noteMask: 129 });
    expect(keyStatus(store.project, read())).toMatchObject({ matches: false, customNotes: true });
    run(keyOptionCommand(addr, store.project, read(), SONG_KEY_VALUE));
    expect(read().params['noteMask']).toBe(0);
    expect(keyStatus(store.project, read()).matches).toBe(true);
  });

  it('sin tonalidad del tema no ofrece «la del tema»; y basura en el valor no despacha', () => {
    const { store, read } = rig({ scale: 0 }, false);
    const { value, options } = keyOptions(store.project, read());
    expect(options.some((o) => o.value === SONG_KEY_VALUE)).toBe(false);
    expect(value).toBe('0:0');
    expect(keyOptionCommand(addr, store.project, read(), 'x')).toBeNull();
    expect(keyOptionCommand(addr, store.project, read(), '0:0')).toBeNull();
  });
});

describe('lo de Avanzada que aquí no se ve', () => {
  it('lo nombra, y quitarlo es un paso que no toca la fuerza', () => {
    const { store, read, run } = rig({ transpose: 5, noteMask: 9, range: 3 });
    expect(advancedExtras(read())).toEqual(['notas elegidas a mano', 'transponer', 'detección de instrumento']);
    const strength = strengthOf(read()).value;
    run(clearExtrasCommand(addr, read()));
    expect(advancedExtras(read())).toEqual([]);
    expect(strengthOf(read()).value).toBe(strength);
    expect(store.history).toHaveLength(1);
    expect(clearExtrasCommand(addr, read())).toBeNull();
  });

  it('ningún parámetro queda escondido sin nombre: lo ve la fuerza, un control o la lista', () => {
    const shown = new Set<string>([...STRENGTH_KEYS, 'root', 'scale', 'range']);
    for (const spec of EFFECT_PARAMS.autotune) {
      if (shown.has(spec.key)) continue;
      const other = spec.default === spec.max ? spec.min : spec.max;
      const { read } = rig({ [spec.key]: other });
      // `tracking` lo mueve el estilo Robot y `vibRate` no suena sin vibrato añadido.
      if (spec.key === 'tracking' || spec.key === 'vibRate') continue;
      expect(advancedExtras(read()).length, spec.key).toBe(1);
    }
  });
});

describe('la nota que cantas', () => {
  it('dice qué nota, a cuál va y hacia dónde te desvías', () => {
    expect(sungNote({ input: 60.05, target: 60 })).toMatchObject({ sungMidi: 60, targetMidi: 60, state: 'in-tune' });
    expect(sungNote({ input: 59.7, target: 60 })).toMatchObject({ state: 'low', cents: -30 });
    expect(sungNote({ input: 60.3, target: 60 })).toMatchObject({ state: 'high' });
    expect(sungNote({ input: 61.1, target: 60 })).toMatchObject({ sungMidi: 61, targetMidi: 60, state: 'other-note' });
    // Con transponer (Avanzada) el motor manda el objetivo ya movido: cantar bien sigue siendo cantar bien.
    expect(sungNote({ input: 60.05, target: 55 }, -5)).toMatchObject({ sungMidi: 60, targetMidi: 55, cents: 5, state: 'in-tune' });
    expect(sungNote({ input: 60.2, target: Number.NaN })).toMatchObject({ targetMidi: 60 });
    expect(sungNote(null)).toBeNull();
    // Cruzar de una nota buena a otra no es «esa nota no vale»: en Cromática valen todas.
    const inKey = (params: Record<string, number>) => (midi: number) =>
      noteAllowed({ params: { ...defaultEffectParams('autotune'), ...params } }, midi);
    expect(sungNote({ input: 66.2, target: 65 }, 0, inKey({ scale: 0 }))).toMatchObject({ state: 'between' });
    const aMinor = inKey({ root: 9, scale: AUTOTUNE_SCALES.indexOf('Menor natural') });
    expect(sungNote({ input: 64.1, target: 65 }, 0, aMinor)).toMatchObject({ state: 'between' });
    expect(sungNote({ input: 66.1, target: 65 }, 0, aMinor)).toMatchObject({ state: 'other-note' });
    expect(inKey({ root: 0, scale: 0, noteMask: 1 })(61)).toBe(false);
    expect(sungNote({ input: Number.NaN, target: 60 })).toBeNull();
    expect(new Set([null, 60, 59.7, 60.3, 61].map((i) => sungNoteText(i === null ? null : sungNote({ input: i, target: 60 })))).size).toBe(5);
  });
});

describe('«¿Suena raro?»', () => {
  const ids = (p: Pick<Project, 'key'>, params: Record<string, number>) => fixes(p, { params: { ...defaultEffectParams('autotune'), ...params } }).map((f) => f.id);
  it('solo lo que aplica, y la tonalidad primero', () => {
    const key = { key: { root: 2, scale: 'Menor natural', source: 'manual' as const } };
    expect(ids(key, { root: 2, ...strengthParams(SOFTER_STRENGTH) })).toEqual(['voice']);
    expect(ids(key, { root: 9, mode: 0 })).toEqual(['match-key', 'direct-mode', 'softer', 'voice']);
    expect(ids({}, { scale: 0 })[0]).toBe('read-key');
  });
});
