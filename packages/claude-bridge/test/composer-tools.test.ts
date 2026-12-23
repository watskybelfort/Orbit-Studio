import { describe, expect, it } from 'vitest';
import { ProjectStore, createPattern } from '@orbit/core';
import type { ComposedBeat, StyleProfile, TrackFeatures } from '@orbit/sound-library';
import { chordName } from '../src/composer-tools';
import { TOOLS, ToolExecutor, parseKeyRoot, parseScale, type ComposerHost } from '../src';

function features(name: string, bpm: number): TrackFeatures {
  const lane = (hits: number[]) => Array.from({ length: 16 }, (_, i) => (hits.includes(i) ? 0.9 : 0.02));
  return {
    name,
    durationSec: 90,
    bpm,
    bpmConfidence: 0.8,
    keyRoot: 6,
    keyMode: 'minor',
    keyConfidence: 0.7,
    swing: 0.05,
    lanes: { low: lane([0, 4, 8, 12]), mid: lane([3, 6, 11, 14]), high: lane([0, 2, 4, 6, 8, 10, 12, 14]) },
    density: { low: 4, mid: 4, high: 8 },
    brightness: 0.4,
    grit: 0.8,
  };
}

function setup() {
  const store = new ProjectStore();
  const profiles: StyleProfile[] = [];
  const measured: string[] = [];
  const host: ComposerHost = {
    listProfiles: async () => profiles,
    saveProfile: async (p) => {
      const i = profiles.findIndex((x) => x.id === p.id);
      if (i >= 0) profiles[i] = p;
      else profiles.push(p);
    },
    analyzeSample: async (ref) => {
      measured.push(ref);
      if (ref === 'silencio') return { name: 'silencio', features: null };
      return { name: ref, features: features(ref, ref.includes('rave') ? 156 : 97) };
    },
  };
  const executor = new ToolExecutor(store, undefined, undefined, undefined, undefined, undefined, host);
  return { store, executor, profiles, measured };
}

describe('esquemas', () => {
  it('cada tool nueva está anunciada y el executor la conoce', async () => {
    const names = TOOLS.map((t) => t.name);
    for (const n of ['list_genres', 'compose_beat', 'recompose_part', 'list_style_profiles', 'learn_style', 'analyze_reference', 'compose_from_reference', 'riff', 'transform_notes', 'delete_channel', 'delete_pattern', 'sections']) {
      expect(names).toContain(n);
    }
    expect(new Set(names).size).toBe(names.length);
    const { executor } = setup();
    // Ninguna tool anunciada cae en «desconocida».
    for (const n of names) {
      await executor.execute(n, {}).catch((e: Error) => expect(e.message).not.toMatch(/Tool desconocida/));
    }
  });
});

describe('parseKeyRoot / parseScale', () => {
  it('entiende nombres de nota y atajos de escala', () => {
    expect(parseKeyRoot('F#')).toBe(6);
    expect(parseKeyRoot('Bb')).toBe(10);
    expect(parseKeyRoot('cb')).toBe(11);
    expect(parseKeyRoot(' F# ')).toBe(6);
    expect(parseKeyRoot(3)).toBe(3);
    expect(parseKeyRoot(undefined)).toBeUndefined();
    expect(() => parseKeyRoot('H')).toThrow();
    // Sin anclar el final, «F#m» se colaba como F# y perdía el modo pedido.
    expect(() => parseKeyRoot('F#m')).toThrow(/no es una nota/);
    expect(() => parseKeyRoot('C foo')).toThrow(/no es una nota/);
    expect(parseScale('minor')).toBe('Menor natural');
    expect(parseScale('frigio')).toBe('Frigio');
    expect(() => parseScale('lidio')).toThrow(/desconocida/);
  });
});

describe('compose_beat', () => {
  it('monta un beat con las partes separadas, como UN paso de undo de Claude', async () => {
    const { store, executor } = setup();
    const before = JSON.stringify(store.project);
    const text = (await executor.execute('compose_beat', { genre: 'neoperreo', seed: 3, key: 'F#', scale: 'Frigio', bpm: 98 })).text;
    expect(text).toMatch(/Neo perreo · 98 BPM · Fa# frigio/);
    expect(store.project.tempo).toBe(98);
    // Bombo, caja, hats, bajo, acordes y melodía: el neo perreo despojado no lleva
    // percusión suelta, y en forma de canción de rap no hay subida que pida FX.
    expect(store.project.channelOrder.length).toBeGreaterThanOrEqual(6);
    expect(store.history.at(-1)?.origin).toBe('claude');
    store.undo('claude');
    expect(JSON.stringify(store.project)).toBe(before);
  });

  it('dice qué partes no trae un género y no manda a probar otra semilla por ellas (V24-09)', async () => {
    const { store, executor } = setup();
    const list = (await executor.execute('list_genres', {})).text;
    expect(list).toMatch(/^- trap — .* En tema completo no escribe: perc, fx\.$/m);
    expect(list).toMatch(/^- techno — .*swing [\d.]+\.$/m);

    const trap = { genre: 'trap', seed: 3, dryRun: true };
    expect((await executor.execute('compose_beat', { ...trap, parts: ['kick', 'perc'] })).text)
      .toMatch(/\nSin perc: Trap no lo escribe en esta forma con ninguna semilla\.$/);
    expect((await executor.execute('compose_beat', trap)).text).not.toMatch(/Sin perc/);

    const before = JSON.stringify(store.project);
    await expect(executor.execute('compose_beat', { genre: 'trap', seed: 3, parts: ['perc'] })).rejects.toThrow(/^Sin perc/);
    expect(JSON.stringify(store.project)).toBe(before);
  });

  it('acepta un carácter, dice los acordes y explica la melodía', async () => {
    const { executor } = setup();
    const text = (await executor.execute('compose_beat', { genre: 'trap', seed: 4, key: 'C', scale: 'Menor natural', mood: 'emotivo', dryRun: true })).text;
    expect(text).toMatch(/^Acordes: \S+( · \S+)+\.$/m);
    expect(text).toMatch(/Carácter: emotivo\./);
    expect(text).toMatch(/- melody: .*en el 8( para volver a empezar)?\./);
    await expect(executor.execute('compose_beat', { genre: 'trap', mood: 'triste' })).rejects.toThrow(/mood "triste"/);
  });

  it('nombra los acordes en cifrado', () => {
    const chord = (tones: number[]) => ({ bar: 0, beat: 0, degree: 0, tones });
    expect(chordName(0, chord([0, 3, 7]))).toBe('Cm');
    expect(chordName(0, chord([0, 3, 7, 10, 14]))).toBe('Cm9');
    expect(chordName(9, chord([8, 12, 15, 19]))).toBe('Fmaj7');
    expect(chordName(0, chord([7, 11, 14]))).toBe('G');
  });

  it('dryRun describe sin tocar nada', async () => {
    const { store, executor } = setup();
    const before = JSON.stringify(store.project);
    const text = (await executor.execute('compose_beat', { genre: 'trap', seed: 1, dryRun: true })).text;
    expect(text).toMatch(/^PLAN \(sin aplicar\)/);
    expect(JSON.stringify(store.project)).toBe(before);
  });

  it('solo las partes pedidas, en bucle', async () => {
    const { store, executor } = setup();
    await executor.execute('compose_beat', { genre: 'techno', seed: 2, parts: ['kick', 'bass'], shape: 'loop', loopBars: 4 });
    const names = store.project.channelOrder.map((id) => store.project.channels[id]!.name);
    expect(names).toContain('Bombo');
    expect(names).toContain('Bajo');
    expect(names).not.toContain('Melodía');
  });

  it('shape "song" con loopBars compone un bucle de esos compases (decisión deliberada)', async () => {
    // El esquema llama "song" a la forma completa, pero si además llegan
    // compases de bucle lo que se pidió es el bucle: mandar la forma entera
    // ignorando loopBars sería lo raro. Queda fijado para que nadie lo
    // "arregle" sin decidirlo.
    const { executor } = setup();
    const loop4 = (await executor.execute('compose_beat', { genre: 'trap', seed: 2, shape: 'song', loopBars: 4 })).text;
    expect(loop4).toMatch(/Forma: Drop 4c/);
    // Y "loop" sin compases usa los 8 por defecto.
    const loop8 = (await executor.execute('compose_beat', { genre: 'trap', seed: 2, shape: 'loop' })).text;
    expect(loop8).toMatch(/Forma: Drop 8c/);
    // Sin shape ni loopBars, la forma completa del género (más de una sección).
    const song = (await executor.execute('compose_beat', { genre: 'trap', seed: 2, shape: 'song' })).text;
    expect(song).toMatch(/Intro \d+c → .* → Final \d+c/);
  });

  it('rechaza lo que no tiene sentido con un mensaje claro', async () => {
    const { executor } = setup();
    await expect(executor.execute('compose_beat', { genre: 'polka' })).rejects.toThrow(/genre/);
    await expect(executor.execute('compose_beat', { genre: 'trap', parts: ['voz'] })).rejects.toThrow(/parte/);
    await expect(executor.execute('compose_beat', { genre: 'trap', progression: [9] })).rejects.toThrow(/progression/);
    await expect(executor.execute('compose_beat', { genre: 'trap', bpm: 900 })).rejects.toThrow();
    await expect(executor.execute('compose_beat', { genre: 'trap', profile: 'no-existe' })).rejects.toThrow(/perfil/);
  });
});

describe('recompose_part', () => {
  it('cambia solo la parte pedida', async () => {
    const { store, executor } = setup();
    await executor.execute('compose_beat', { genre: 'trap', seed: 4 });
    const p = store.project;
    const kick = p.channelOrder.find((id) => p.channels[id]!.name === 'Bombo')!;
    const mel = p.channelOrder.find((id) => p.channels[id]!.name === 'Melodía')!;
    const snapshot = (id: string) =>
      JSON.stringify(Object.values(store.project.patterns).map((pt) => (pt.notes[id] ?? []).map((n) => [n.start, n.key])));
    const kickBefore = snapshot(kick);
    const melBefore = snapshot(mel);
    const text = (await executor.execute('recompose_part', { part: 'melody', seed: 777 })).text;
    expect(text).toMatch(/Melodía recompuesta con semilla 777/);
    expect(snapshot(kick)).toBe(kickBefore);
    expect(snapshot(mel)).not.toBe(melBefore);
  });

  it('sin beat previo, lo dice', async () => {
    const { executor } = setup();
    await expect(executor.execute('recompose_part', { part: 'melody' })).rejects.toThrow(/compose_beat/);
  });
});

describe('perfiles y referencias', () => {
  it('learn_style crea el perfil, compose_beat lo usa y list_style_profiles lo cuenta', async () => {
    const { store, executor, profiles } = setup();
    const learned = (await executor.execute('learn_style', { samples: ['beat-a', 'beat-b', 'silencio'], name: 'Mis beats' })).text;
    expect(learned).toMatch(/Perfil creado/);
    expect(learned).toMatch(/Sin datos: silencio/);
    expect(profiles).toHaveLength(1);
    expect(profiles[0]!.tracks).toHaveLength(2);
    const text = (await executor.execute('compose_beat', { genre: 'reggaeton', seed: 1, profile: 'Mis beats', influence: 1 })).text;
    expect(text).toMatch(/Estilo «Mis beats»: 2 pistas/);
    expect(store.project.tempo).toBe(97);
    expect((await executor.execute('list_style_profiles', {})).text).toMatch(/Mis beats/);
    // Ampliar el mismo perfil.
    await executor.execute('learn_style', { samples: ['beat-c'], profile: 'Mis beats' });
    expect(profiles[0]!.tracks).toHaveLength(3);
  });

  it('analyze_reference cuenta sin cambiar; compose_from_reference monta con su temática', async () => {
    const { store, executor } = setup();
    const before = JSON.stringify(store.project);
    const text = (await executor.execute('analyze_reference', { sample: 'mi-referencia' })).text;
    expect(text).toMatch(/97 BPM/);
    expect(text).toMatch(/F# menor/);
    expect(JSON.stringify(store.project)).toBe(before);
    const composed = (await executor.execute('compose_from_reference', { sample: 'mi-referencia', seed: 5 })).text;
    expect(composed).toMatch(/Reggaetón|Neo perreo/);
    expect(composed).toMatch(/influencia 0.7/);
    expect(store.project.tempo).toBe(97);
  });

  it('learn_style con un profile que no existe falla diciendo cuáles hay, sin crear otro (hallazgo 6)', async () => {
    const { executor, profiles, measured } = setup();
    await executor.execute('learn_style', { samples: ['beat-a'], name: 'Mi Estilo 2' });
    await expect(executor.execute('learn_style', { samples: ['beat-b'], profile: 'Mi estilo 3' }))
      .rejects.toThrow(/No hay ningún perfil "Mi estilo 3". Hay: "Mi Estilo 2"/);
    expect(profiles).toHaveLength(1);
    expect(profiles[0]!.tracks).toHaveLength(1);
    expect(measured).toEqual(['beat-a']); // ni siquiera se midió
  });

  it('acota cuántos audios se miden de una vez', async () => {
    const { executor, measured } = setup();
    await expect(executor.execute('learn_style', { samples: Array.from({ length: 33 }, (_, i) => `s${i}`) })).rejects.toThrow(/1 a 32/);
    expect(measured).toHaveLength(0);
  });

  it('sin host (MCP sin app), las tools de audio lo explican', async () => {
    const executor = new ToolExecutor(new ProjectStore());
    await expect(executor.execute('learn_style', { samples: ['a'] })).rejects.toThrow(/app abierta/);
    // Componer no necesita host.
    await expect(executor.execute('compose_beat', { genre: 'rave', seed: 1, shape: 'loop' })).resolves.toBeTruthy();
  });
});

describe('edición', () => {
  function withChannel() {
    const s = setup();
    const p = s.store.project;
    return { ...s, patternId: p.patternOrder[0]! };
  }

  it('riff + transform_notes (transpose, chordify, humanize) en un paso cada uno', async () => {
    const { store, executor, patternId } = withChannel();
    await executor.execute('add_channel', { kind: 'nova', name: 'Lead' });
    const ch = store.project.channelOrder.find((id) => store.project.channels[id]!.name === 'Lead')!;
    const r = (await executor.execute('riff', { patternId, channelId: 'Lead', key: 'A', scale: 'minor', bars: 2, seed: 9 })).text;
    expect(r).toMatch(/Riff de \d+ notas/);
    const notes = () => store.project.patterns[patternId]!.notes[ch]!;
    const n0 = notes().length;
    const keys0 = notes().map((n) => n.key);
    await executor.execute('transform_notes', { patternId, channelId: ch, op: 'transpose', amount: 12 });
    expect(notes().map((n) => n.key).sort()).toEqual(keys0.map((k) => k + 12).sort());
    await executor.execute('transform_notes', { patternId, channelId: ch, op: 'chordify', intervals: [0, 3, 7] });
    expect(notes().length).toBeGreaterThan(n0);
    const h = store.history.length;
    await executor.execute('transform_notes', { patternId, channelId: ch, op: 'humanize', amount: 0.02, seed: 2 });
    expect(store.history.length).toBe(h + 1);
    await expect(executor.execute('transform_notes', { patternId, channelId: ch, op: 'magia' })).rejects.toThrow(/op:/);
  });

  it('delete_channel, delete_pattern y sections', async () => {
    const { store, executor } = withChannel();
    await executor.execute('add_channel', { kind: 'synth', name: 'Borrable' });
    await executor.execute('delete_channel', { channelId: 'Borrable' });
    expect(Object.values(store.project.channels).some((c) => c.name === 'Borrable')).toBe(false);
    await expect(executor.execute('delete_pattern', { patternId: store.project.patternOrder[0]! })).rejects.toThrow(/último/);
    store.dispatch({ type: 'addPattern', pattern: createPattern(1, 'Extra') });
    await executor.execute('delete_pattern', { patternId: 'Extra' });
    expect(Object.values(store.project.patterns).some((p) => p.name === 'Extra')).toBe(false);
    await executor.execute('sections', { action: 'add', name: 'Drop', startBar: 8, bars: 8, kind: 'drop' });
    expect((await executor.execute('sections', { action: 'list' })).text).toMatch(/"Drop" \(drop\).*compás 8–16/);
    await executor.execute('sections', { action: 'remove', sectionId: 'drop' });
    expect((await executor.execute('sections', { action: 'list' })).text).toMatch(/no tiene secciones/);
  });
});

describe('lo que el tema ya tiene puesto (V24-03)', () => {
  it('sin bpm ni key, un proyecto en blanco con 150 BPM y Fa menor a mano recibe un beat a 150 y en Fa menor', async () => {
    const { store, executor } = setup();
    store.dispatch({ type: 'setTempo', tempo: 150 });
    store.dispatch({ type: 'setProjectKey', key: { root: 5, scale: 'Menor natural', source: 'manual' } });
    const { text } = await executor.execute('compose_beat', { genre: 'trap', seed: 3 });
    expect(text).toMatch(/150 BPM/);
    expect(text).toMatch(/Fa menor natural/i);
    expect(text).not.toMatch(/sigue en|pasó de|suele ir/);
    expect(store.project.tempo).toBe(150);
  });

  it('lo que se pide gana, y se dice que el tema sigue en la suya', async () => {
    const { store, executor } = setup();
    store.dispatch({ type: 'setTempo', tempo: 150 });
    store.dispatch({ type: 'setProjectKey', key: { root: 5, scale: 'Menor natural', source: 'manual' } });
    const { text } = await executor.execute('compose_beat', { genre: 'trap', seed: 3, bpm: 140, key: 'B' });
    expect(store.project.tempo).toBe(140);
    expect(text).toMatch(/sigue en Fa menor natural/);
    expect(text).toMatch(/pasó de 150 a 140 BPM/);
  });

  it('un tempo elegido que no es del género se respeta, y la respuesta ofrece el otro', async () => {
    const { store, executor } = setup();
    store.dispatch({ type: 'setTempo', tempo: 100 });
    const { text } = await executor.execute('compose_beat', { genre: 'trap', seed: 3 });
    expect(store.project.tempo).toBe(100);
    expect(text).toMatch(/Trap suele ir de 130 a 160.*bpm=142/);
  });

  it('cambiar de género tras otro beat sigue dando su tempo, y dice que el del tema cambió', async () => {
    const { store, executor } = setup();
    await executor.execute('compose_beat', { genre: 'trap', seed: 3 });
    const trap = store.project.tempo;
    const { text } = await executor.execute('compose_beat', { genre: 'reggaeton', seed: 3 });
    expect(store.project.tempo).toBeLessThan(103);
    expect(text).toContain(`pasó de ${trap} a ${store.project.tempo} BPM`);
  });

  it('un tempo elegido lo sigue siendo en el segundo beat, sea del género que sea', async () => {
    const { store, executor } = setup();
    store.dispatch({ type: 'setTempo', tempo: 100.5 });
    for (const genre of ['trap', 'trap', 'techno', 'trap']) {
      await executor.execute('compose_beat', { genre, seed: 3, shape: 'loop', loopBars: 2 });
      expect(store.project.tempo, genre).toBe(100.5);
    }
  });

  it('el que puso el género se arrastra: dos traps y un reggaetón no se quedan a 142', async () => {
    const { store, executor } = setup();
    for (const genre of ['trap', 'trap', 'reggaeton']) {
      await executor.execute('compose_beat', { genre, seed: 3, shape: 'loop', loopBars: 2 });
    }
    expect(store.project.tempo).toBeLessThan(103);
  });

  it('con setTempo=false el tema no se mueve y el beat va a su tempo', async () => {
    const { store, executor } = setup();
    const { text } = await executor.execute('compose_beat', { genre: 'boombap', seed: 3, setTempo: false });
    expect(store.project.tempo).toBe(140);
    expect(text).toMatch(/^Boom bap · 140 BPM/);
  });

  it('un proyecto sin tocar no da explicaciones', async () => {
    const { executor } = setup();
    const { text } = await executor.execute('compose_beat', { genre: 'trap', seed: 3 });
    expect(text).not.toMatch(/pasó de|suele ir/);
  });

  it('una referencia pone su tempo, pero no le gana a la tonalidad a mano', async () => {
    const { store, executor } = setup();
    store.dispatch({ type: 'setProjectKey', key: { root: 5, scale: 'Menor natural', source: 'manual' } });
    await executor.execute('compose_from_reference', { sample: 'mi rave', seed: 1 });
    expect(store.project.tempo).toBeGreaterThan(150);
    expect(store.project.key).toMatchObject({ root: 5, source: 'manual' });
    const { text } = await executor.execute('compose_from_reference', { sample: 'mi rave', seed: 1 });
    expect(text).not.toMatch(/sigue en/);
  });
});

describe('avisar a la app de lo que se compuso', () => {
  it('compose_beat y recompose_part cuentan el beat montado; un plan sin aplicar, no', async () => {
    const store = new ProjectStore();
    const seen: ComposedBeat[] = [];
    const roles: unknown[] = [];
    const order: string[] = [];
    const host: ComposerHost = {
      listProfiles: async () => [],
      saveProfile: async () => undefined,
      analyzeSample: async (ref) => ({ name: ref, features: null }),
      loadSamples: async () => { order.push('samples'); },
      onComposed: (beat, role) => {
        seen.push(beat);
        roles.push(role);
        // Ya está en el proyecto cuando avisa: la app puede abrirlo.
        order.push(store.project.channels[beat.applied.parts[0]!.channelId] ? 'beat' : 'antes de tiempo');
      },
    };
    const executor = new ToolExecutor(store, undefined, undefined, undefined, undefined, undefined, host);
    await executor.execute('compose_beat', { genre: 'trap', seed: 7, dryRun: true });
    expect(seen).toEqual([]);

    await executor.execute('compose_beat', { genre: 'trap', seed: 7, key: 'F' });
    // Se ve antes de esperar a los samples, que pueden tardar.
    expect(order).toEqual(['beat', 'samples']);
    expect(seen[0]).toMatchObject({ plan: { genre: 'trap', keyRoot: 5 }, options: { seed: 7 } });

    const melody = seen[0]!.plan.parts.find((p) => p.role === 'melody')!;
    await executor.execute('recompose_part', { part: 'melody', seed: 99 });
    // Entero la primera vez; la segunda, solo su melodía.
    expect(roles).toEqual([undefined, 'melody']);
    expect(seen[1]!.applied).toBe(seen[0]!.applied);
    expect(seen[1]!.plan.parts.find((p) => p.role === 'melody')).not.toEqual(melody);
  });
});

describe('el género del beat (V24-06)', () => {
  const executorWith = (canSaveGenre?: () => boolean) => {
    const store = new ProjectStore();
    const host: ComposerHost = {
      listProfiles: async () => [],
      saveProfile: async () => undefined,
      analyzeSample: async (ref) => ({ name: ref, features: null }),
      canSaveGenre,
    };
    return { store, executor: new ToolExecutor(store, undefined, undefined, undefined, undefined, undefined, host) };
  };

  it('queda en el tema, salvo en una sala', async () => {
    const alone = executorWith();
    await alone.executor.execute('compose_beat', { genre: 'boombap', seed: 1 });
    expect(alone.store.project.meta.genre).toBe('boombap');

    const inRoom = executorWith(() => false);
    await inRoom.executor.execute('compose_beat', { genre: 'boombap', seed: 1 });
    expect(inRoom.store.project.meta.genre).toBeUndefined();
    expect(Object.keys(inRoom.store.project.channels).length).toBeGreaterThan(0);
  });
});

describe('samples de fábrica al motor', () => {
  it('compose_beat le pasa al host los samples que registró', async () => {
    const store = new ProjectStore();
    const loaded: string[] = [];
    const host: ComposerHost = {
      listProfiles: async () => [],
      saveProfile: async () => undefined,
      analyzeSample: async (ref) => ({ name: ref, features: null }),
      loadSamples: async (refs) => { loaded.push(...refs.map((r) => r.id)); },
    };
    const executor = new ToolExecutor(store, undefined, undefined, undefined, undefined, undefined, host);
    await executor.execute('compose_beat', { genre: 'boombap', seed: 1 });
    expect(loaded.length).toBeGreaterThan(0);
    // La batería siempre; y las tomas del instrumento si a la semilla le toca uno grabado.
    expect(loaded.every((id) => /^(drums\/boombap|instrumentos)\//.test(id))).toBe(true);
    expect(loaded.some((id) => id.startsWith('drums/boombap/'))).toBe(true);
    for (const id of loaded) expect(store.project.samples[id]).toBeDefined();
  });
});
