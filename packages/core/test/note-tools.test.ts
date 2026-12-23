import { describe, expect, it } from 'vitest';
import { createEmptyProject, newId, ProjectStore, type Note } from '../src/index';
import {
  arpeggiate,
  chop,
  chordify,
  flam,
  glue,
  humanize,
  legato,
  noteEditCommands,
  rotate,
  shiftVelocity,
  strum,
} from '../src/note-tools';

// ── Helpers de construcción ──────────────────────────────────────────────────

function makeNote(
  start: number,
  duration: number,
  key: number,
  velocity = 0.8,
  extra: Partial<Pick<Note, 'id' | 'pan' | 'slide'>> = {},
): Note {
  return { id: newId(), start, duration, key, velocity, pan: 0, slide: false, ...extra };
}

/** Congela el array y cada nota para detectar cualquier mutación. */
function deepFreeze(notes: Note[]): readonly Note[] {
  for (const n of notes) Object.freeze(n);
  return Object.freeze(notes);
}

const ids = (notes: Note[]) => notes.map((n) => n.id);
const keys = (notes: Note[]) => notes.map((n) => n.key);
const starts = (notes: Note[]) => notes.map((n) => n.start);
const durations = (notes: Note[]) => notes.map((n) => n.duration);

// ── arpeggiate ───────────────────────────────────────────────────────────────

describe('arpeggiate', () => {
  it('up: recorre el acorde en orden ascendente rellenando su ventana', () => {
    const chord = [
      makeNote(0, 2, 64, 0.6),
      makeNote(0, 2, 60, 0.3),
      makeNote(0, 2, 67, 0.9),
    ];
    const out = arpeggiate(chord, { rate: 0.5, mode: 'up' });

    expect(starts(out)).toEqual([0, 0.5, 1, 1.5]);
    expect(keys(out)).toEqual([60, 64, 67, 60]); // el ciclo vuelve a empezar
    expect(durations(out)).toEqual([0.5, 0.5, 0.5, 0.5]);
    // Cada nota hereda la velocity de la nota del grupo cuya altura usa.
    expect(out.map((n) => n.velocity)).toEqual([0.3, 0.6, 0.9, 0.3]);
    // Todas las notas generadas son nuevas.
    for (const id of ids(out)) expect(ids(chord)).not.toContain(id);
  });

  it('down: orden descendente', () => {
    const chord = [makeNote(0, 2, 60), makeNote(0, 2, 64), makeNote(0, 2, 67)];
    const out = arpeggiate(chord, { rate: 1, mode: 'down' });
    expect(keys(out)).toEqual([67, 64]);
    expect(starts(out)).toEqual([0, 1]);
  });

  it('updown con octaves: sube y baja sin repetir extremos, +12 por octava', () => {
    const chord = [makeNote(0, 3, 60, 0.3), makeNote(0, 3, 64, 0.6)];
    const out = arpeggiate(chord, { rate: 0.5, mode: 'updown', octaves: 2 });

    // Pool [60,64,72,76] → ciclo updown [60,64,72,76,72,64], justo 6 pasos.
    expect(keys(out)).toEqual([60, 64, 72, 76, 72, 64]);
    expect(starts(out)).toEqual([0, 0.5, 1, 1.5, 2, 2.5]);
    // Las copias de octava heredan la velocity de su nota de origen.
    expect(out.map((n) => n.velocity)).toEqual([0.3, 0.6, 0.3, 0.6, 0.3, 0.6]);
  });

  it('recorta la última nota al final exacto de la ventana', () => {
    const out = arpeggiate([makeNote(0, 1.25, 60)], { rate: 0.5, mode: 'up' });
    expect(starts(out)).toEqual([0, 0.5, 1]);
    expect(durations(out)).toEqual([0.5, 0.5, 0.25]); // fin en 1.25, sin rebasar
  });

  it('agrupa por solape (transitivo) y trata cada grupo por separado', () => {
    const notes = [
      makeNote(0, 2, 60), // solapa con la siguiente…
      makeNote(1, 2, 64), // …ventana conjunta 0..3
      makeNote(4, 1, 50), // nota suelta = grupo de una altura
    ];
    const out = arpeggiate(notes, { rate: 1, mode: 'up' });
    expect(starts(out)).toEqual([0, 1, 2, 4]);
    expect(keys(out)).toEqual([60, 64, 60, 50]);
  });
});

// ── strum ────────────────────────────────────────────────────────────────────

describe('strum', () => {
  it('up: escalona desde la grave, abanico = spread y end fijo', () => {
    const chord = [
      makeNote(2, 2, 67),
      makeNote(2, 2, 60),
      makeNote(2, 2, 64),
    ];
    const solo = makeNote(0, 1, 40); // start distinto → intacta
    const out = strum([...chord, solo], { spread: 0.5, direction: 'up' });

    expect(out[0]).toEqual(solo);
    const byKey = new Map(out.map((n) => [n.key, n]));
    expect(byKey.get(60)!.start).toBe(2);
    expect(byKey.get(64)!.start).toBe(2.25);
    expect(byKey.get(67)!.start).toBe(2.5);
    // El final no cambia: start + duration === 4 en las tres.
    for (const k of [60, 64, 67]) {
      const n = byKey.get(k)!;
      expect(n.start + n.duration).toBe(4);
    }
    // Conserva ids.
    expect(new Set(ids(out))).toEqual(new Set([...ids(chord), solo.id]));
  });

  it('down: la aguda queda en su sitio y la grave cierra el abanico', () => {
    const chord = [makeNote(0, 4, 60), makeNote(0, 4, 64), makeNote(0, 4, 67)];
    const out = strum(chord, { spread: 1, direction: 'down' });
    const byKey = new Map(out.map((n) => [n.key, n]));
    expect(byKey.get(67)!.start).toBe(0);
    expect(byKey.get(64)!.start).toBe(0.5);
    expect(byKey.get(60)!.start).toBe(1);
    expect(byKey.get(60)!.duration).toBe(3);
  });

  it('la tensión reparte el tiempo sin mover la primera ni la última', () => {
    const chord = () => [60, 64, 67, 72].map((k) => makeNote(0, 4, k));
    const at = (tension: number) => starts(strum(chord(), { spread: 0.6, direction: 'up', tension }));
    const flat = at(0);
    const rushing = at(1);
    const settling = at(-1);
    for (const s of [flat, rushing, settling]) {
      expect(s[0]).toBe(0);
      expect(s[3]).toBeCloseTo(0.6, 12);
    }
    // Hacia 1 las últimas salen juntas; hacia -1, las primeras.
    const last = (s: number[]) => s[3]! - s[2]!;
    expect(last(rushing)).toBeLessThan(last(flat));
    expect(last(settling)).toBeGreaterThan(last(flat));
    // Fuera de rango se acota: no hay una mano más rápida que la más rápida.
    expect(at(5)).toEqual(rushing);
  });
});

// ── humanize ─────────────────────────────────────────────────────────────────

describe('humanize', () => {
  const base = () =>
    Array.from({ length: 8 }, (_, i) => makeNote(i * 0.5, 1, 60 + i, 0.5, { id: `n${i}` }));

  it('misma seed → resultado idéntico; seed distinta → distinto', () => {
    const a = humanize(base(), { timing: 0.05, velocity: 0.2, seed: 42 });
    const b = humanize(base(), { timing: 0.05, velocity: 0.2, seed: 42 });
    expect(a).toEqual(b);

    const c = humanize(base(), { timing: 0.05, velocity: 0.2, seed: 43 });
    expect(a).not.toEqual(c);
  });

  it('clamps: start ≥ 0 y velocity en 0.05..1', () => {
    const out = humanize(base(), { timing: 10, velocity: 2, seed: 7 });
    for (const n of out) {
      expect(n.start).toBeGreaterThanOrEqual(0);
      expect(n.velocity).toBeGreaterThanOrEqual(0.05);
      expect(n.velocity).toBeLessThanOrEqual(1);
    }
    // Con rangos tan grandes los dos topes se alcanzan (determinista por seed).
    expect(out.some((n) => n.velocity === 0.05)).toBe(true);
    expect(out.some((n) => n.velocity === 1)).toBe(true);
  });

  it('conserva ids y duraciones', () => {
    const input = base();
    const out = humanize(input, { timing: 0.1, velocity: 0.1, seed: 1 });
    expect(new Set(ids(out))).toEqual(new Set(ids(input)));
    for (const n of out) {
      const orig = input.find((m) => m.id === n.id)!;
      expect(n.duration).toBe(orig.duration);
      expect(n.key).toBe(orig.key);
    }
  });
});

// ── chop ─────────────────────────────────────────────────────────────────────

describe('chop', () => {
  it('parte en trozos de grid con resto corto; primer id y slide al último', () => {
    const note = makeNote(1, 2.25, 48, 0.7, { id: 'orig', pan: -0.5, slide: true });
    const out = chop([note], { grid: 1 });

    expect(starts(out)).toEqual([1, 2, 3]);
    expect(durations(out)).toEqual([1, 1, 0.25]);
    // El primer trozo conserva el id; los demás son nuevos y únicos.
    expect(out[0]!.id).toBe('orig');
    expect(out[1]!.id).not.toBe('orig');
    expect(new Set(ids(out)).size).toBe(3);
    // Key/velocity/pan se copian; slide solo en el último trozo.
    for (const n of out) {
      expect(n.key).toBe(48);
      expect(n.velocity).toBe(0.7);
      expect(n.pan).toBe(-0.5);
    }
    expect(out.map((n) => n.slide)).toEqual([false, false, true]);
  });

  it('resto < 1e-3 se absorbe; nota más corta que grid queda entera', () => {
    // 1.0005 con grid 0.5 → [0.5, 0.5005]: sin trozos-astilla.
    const out = chop([makeNote(0, 1.0005, 60)], { grid: 0.5 });
    expect(out.length).toBe(2);
    expect(out[1]!.duration).toBeCloseTo(0.5005, 10);

    // Más corta que grid: un solo trozo, id y slide intactos.
    const short = makeNote(0, 0.4, 60, 0.8, { id: 'corta', slide: true });
    expect(chop([short], { grid: 1 })).toEqual([short]);
    // Ni con rampa: un solo golpe no sube ni baja.
    expect(chop([short], { grid: 1, ramp: 1 })).toEqual([short]);
  });

  it('la rampa sube hasta la fuerza de la nota, o baja desde ella', () => {
    const vels = (ramp: number) => chop([makeNote(0, 1, 60, 0.8)], { grid: 0.25, ramp }).map((n) => n.velocity);
    const up = vels(0.5);
    expect(up[0]).toBeCloseTo(0.4, 12);
    expect(up[3]).toBe(0.8);
    expect([...up].sort((a, b) => a - b)).toEqual(up);
    vels(-0.5).forEach((v, i) => expect(v).toBeCloseTo(up[3 - i]!, 12));
    // A tope, el más flojo se sigue oyendo.
    expect(vels(1)[0]).toBe(0.05);
    expect(vels(0)).toEqual([0.8, 0.8, 0.8, 0.8]);
  });
});

// ── legato ───────────────────────────────────────────────────────────────────

describe('legato', () => {
  it('alarga o acorta cada nota hasta la siguiente; la última no cambia', () => {
    const out = legato([makeNote(0, 0.25, 36), makeNote(1, 3, 38), makeNote(2.5, 0.5, 33)]);
    expect(durations(out)).toEqual([1, 1.5, 0.5]);
    expect(starts(out)).toEqual([0, 1, 2.5]);
  });

  it('un acorde cuenta como una nota', () => {
    const out = legato([makeNote(0, 0.5, 60), makeNote(0, 0.25, 64), makeNote(2, 1, 62)]);
    expect(durations(out)).toEqual([2, 2, 1]);
  });

  it('con un slide detrás, la nota de la que sale sigue sonando por debajo: si no, no desliza', () => {
    const out = legato([
      makeNote(0, 0.5, 36),
      makeNote(1, 0.25, 43, 0.8, { slide: true }),
      makeNote(1.5, 0.25, 41, 0.8, { slide: true }),
      makeNote(3, 1, 36),
    ]);
    // La primera llega hasta la siguiente que ataca; cada slide, hasta lo que venga.
    expect(durations(out)).toEqual([3, 0.5, 1.5, 1]);
  });

  it('un slide al final del patrón arrastra a la nota de la que sale hasta su final', () => {
    const out = legato([makeNote(0, 0.5, 36), makeNote(2, 1.5, 43, 0.8, { slide: true })]);
    expect(durations(out)).toEqual([3.5, 1.5]);
  });

  it('por tecla: en una batería cada pieza va por su lado', () => {
    const out = legato([makeNote(0, 0.1, 36), makeNote(0.5, 0.1, 42), makeNote(1, 0.1, 42), makeNote(2, 0.1, 36)], { perKey: true });
    expect(out.map((n) => [n.key, n.start, n.duration])).toEqual([
      [36, 0, 2],
      [42, 0.5, 0.5],
      [42, 1, 0.1],
      [36, 2, 0.1],
    ]);
  });
});

// ── glue ─────────────────────────────────────────────────────────────────────

describe('glue', () => {
  it('une las de la misma tecla que se tocan o se pisan, y queda la primera', () => {
    const first = makeNote(0, 0.5, 36, 0.9, { id: 'primera', pan: 0.2 });
    const out = glue([first, makeNote(0.5, 0.5, 36, 0.3), makeNote(0.75, 1, 36, 0.4), makeNote(0, 1, 40)]);
    expect(out).toHaveLength(2);
    expect(out[0]).toEqual({ ...first, duration: 1.75 });
    expect(out[1]!.key).toBe(40);
  });

  it('una nota larga que tapa a otra no se acorta', () => {
    expect(durations(glue([makeNote(0, 4, 36), makeNote(1, 0.5, 36)]))).toEqual([4]);
  });

  it('la rendija que deja humanizar no cuenta; un silencio de verdad, sí', () => {
    expect(glue([makeNote(0, 0.48, 36), makeNote(0.5, 0.5, 36)])).toHaveLength(1);
    expect(glue([makeNote(0, 0.25, 36), makeNote(0.5, 0.5, 36)])).toHaveLength(2);
  });

  it('deshace lo que trocea trocear', () => {
    const note = makeNote(1, 2, 36, 0.8, { id: 'entera' });
    expect(glue(chop([note], { grid: 0.25 }))).toEqual([note]);
  });
});

// ── flam ─────────────────────────────────────────────────────────────────────

describe('flam', () => {
  it('pone un golpe más suave justo antes y no toca la nota', () => {
    const caja = makeNote(1, 0.25, 38, 0.9);
    const out = flam([caja], { ahead: 0.05 });
    expect(out).toHaveLength(1);
    expect(out[0]!.start).toBeCloseTo(0.95, 12);
    expect(out[0]!.velocity).toBeCloseTo(0.54, 12);
    expect(out[0]!.key).toBe(38);
    expect(out[0]!.id).not.toBe(caja.id);
  });

  it('en el primer golpe del patrón, donde antes no cabe nada, va detrás', () => {
    expect(starts(flam([makeNote(0, 0.25, 38)], { ahead: 0.05 }))).toEqual([0.05]);
  });

  it('repetirlo no amontona golpes, ni sobre la nota ni sobre el suave', () => {
    const caja = makeNote(1, 0.25, 38, 0.9);
    const once = [caja, ...flam([caja], { ahead: 0.05 })];
    expect(flam(once, { ahead: 0.05 })).toEqual([]);
    expect(flam([caja], { ahead: 0.05, existing: once })).toEqual([]);
  });

  it('un slide no lo lleva: no ataca', () => {
    expect(flam([makeNote(1, 0.5, 43, 0.8, { slide: true })], { ahead: 0.05 })).toEqual([]);
  });
});

// ── rotate ───────────────────────────────────────────────────────────────────

describe('rotate', () => {
  const beat = () => [makeNote(0, 0.25, 36, 0.9, { id: 'a' }), makeNote(0.75, 0.25, 36, 0.5, { id: 'b' }), makeNote(3.75, 0.25, 36, 0.7, { id: 'c' })];
  const places = (notes: Note[]) => Object.fromEntries(notes.map((n) => [n.id, n.start]));

  it('lo que sale por un lado entra por el otro', () => {
    expect(places(rotate(beat(), { by: 0.25, length: 4 }))).toEqual({ a: 0.25, b: 1, c: 0 });
    expect(places(rotate(beat(), { by: -0.25, length: 4 }))).toEqual({ a: 3.75, b: 0.5, c: 3.5 });
  });

  it('dar la vuelta entera, o ir y volver, deja el ritmo como estaba', () => {
    let round = beat();
    for (let i = 0; i < 16; i++) round = rotate(round, { by: 0.25, length: 4 });
    expect(round).toEqual(beat());
    expect(rotate(rotate(beat(), { by: -0.25, length: 4 }), { by: 0.25, length: 4 })).toEqual(beat());
  });

  it('con pasos de tresillo no se queda ninguna nota pegada al final', () => {
    let round = beat();
    for (let i = 0; i < 12; i++) round = rotate(round, { by: 1 / 3, length: 4 });
    for (const [id, start] of Object.entries(places(beat()))) expect(places(round)[id]).toBeCloseTo(start, 9);
    expect(Math.max(...starts(round))).toBeLessThan(4);
  });

  it('lo que está más allá del final no suena: no se toca', () => {
    expect(places(rotate([...beat(), makeNote(6, 1, 40, 0.8, { id: 'fuera' })], { by: 0.25, length: 4 }))['fuera']).toBe(6);
  });
});

// ── shiftVelocity ────────────────────────────────────────────────────────────

describe('shiftVelocity', () => {
  it('sube o baja cada una lo mismo, hasta su tope', () => {
    const out = shiftVelocity([makeNote(0, 1, 60, 0.5), makeNote(1, 1, 60, 0.98), makeNote(2, 1, 60, 0.06)], 0.05);
    expect(out.map((n) => +n.velocity.toFixed(6))).toEqual([0.55, 1, 0.11]);
    expect(shiftVelocity(out, -2).map((n) => n.velocity)).toEqual([0.05, 0.05, 0.05]);
  });
});

// ── noteEditCommands ─────────────────────────────────────────────────────────

describe('noteEditCommands', () => {
  const place = { patternId: 'p', channelId: 'c' };
  const cmds = (before: Note[], after: Note[]) => noteEditCommands(place.patternId, place.channelId, before, after);

  it('de una nota que cambia, solo el campo que cambió', () => {
    const a = makeNote(0, 1, 60, 0.8, { id: 'a' });
    expect(cmds([a], [{ ...a, velocity: 0.5 }])).toEqual([{ type: 'patchNotes', ...place, patches: [{ id: 'a', velocity: 0.5 }] }]);
  });

  it('da de baja las que faltan y de alta las nuevas; sin cambios, ninguna orden', () => {
    const a = makeNote(0, 1, 60, 0.8, { id: 'a' });
    const b = makeNote(1, 1, 60, 0.8, { id: 'b' });
    const c = makeNote(2, 1, 60, 0.8, { id: 'c' });
    expect(cmds([a, b], [b, c])).toEqual([
      { type: 'removeNotes', ...place, noteIds: ['a'] },
      { type: 'addNotes', ...place, notes: [c] },
    ]);
    expect(cmds([a, b], [{ ...b }, { ...a }])).toEqual([]);
  });

  it('en el proyecto: deja justo lo pedido, y deshacer vuelve a lo de antes', () => {
    const store = new ProjectStore(createEmptyProject());
    const patternId = store.project.patternOrder[0]!;
    const channelId = 'canal';
    const before = [makeNote(0, 0.5, 36, 0.8, { id: 'a' }), makeNote(1, 2, 38, 0.6, { id: 'b' })];
    store.dispatch({ type: 'addNotes', patternId, channelId, notes: before.map((n) => ({ ...n })) });
    const now = () => [...(store.project.patterns[patternId]!.notes[channelId] ?? [])].sort((x, y) => x.start - y.start);
    const after = chop(before, { grid: 0.5, ramp: -0.5 });
    store.dispatch({ type: 'batch', label: 'Trocear', commands: noteEditCommands(patternId, channelId, before, after) });
    expect(now()).toEqual(after);
    store.undo();
    expect(now()).toEqual(before);
  });
});

// ── Pureza ───────────────────────────────────────────────────────────────────

describe('pureza', () => {
  it('ninguna herramienta muta la entrada (notas congeladas)', () => {
    const input = deepFreeze([
      makeNote(0, 2, 60, 0.5),
      makeNote(0, 2, 64, 0.6),
      makeNote(3, 1.5, 67, 0.7, { slide: true }),
    ]);
    const snapshot = JSON.parse(JSON.stringify(input));

    arpeggiate(input, { rate: 0.5, mode: 'updown', octaves: 2 });
    strum(input, { spread: 0.5, direction: 'up' });
    humanize(input, { timing: 0.1, velocity: 0.2, seed: 99 });
    chop(input, { grid: 0.5, ramp: 0.5 });
    legato(input);
    glue(input);
    flam(input, { ahead: 0.05 });
    rotate(input, { by: 0.25, length: 4 });
    shiftVelocity(input, 0.1);
    noteEditCommands('p', 'c', input, chop(input, { grid: 0.5 }));

    expect(JSON.parse(JSON.stringify(input))).toEqual(snapshot);
  });
});

describe('validación de entradas', () => {
  const una = [makeNote(0, 1, 60)];

  it('rechaza NaN e infinitos con el nombre de la opción', () => {
    expect(() => arpeggiate(una, { rate: Number.NaN, mode: 'up' })).toThrow(/arpeggiate: rate/);
    expect(() => arpeggiate(una, { rate: 0.5, mode: 'up', octaves: Number.POSITIVE_INFINITY })).toThrow(/arpeggiate: octaves/);
    expect(() => arpeggiate(una, { rate: 0.5, mode: 'up', levels: { pitch: Number.NaN } })).toThrow(/arpeggiate: levels\.pitch/);
    expect(() => chop(una, { grid: Number.NaN })).toThrow(/chop: grid/);
    expect(() => strum(una, { spread: Number.NaN, direction: 'up' })).toThrow(/strum: spread/);
    expect(() => strum(una, { spread: -1, direction: 'up' })).toThrow(/strum: spread/);
    expect(() => humanize(una, { timing: Number.NaN, velocity: 0, seed: 1 })).toThrow(/humanize: timing/);
    expect(() => humanize(una, { timing: 0, velocity: Number.NaN, seed: 1 })).toThrow(/humanize: velocity/);
    expect(() => chordify(una, { intervals: [0, Number.NaN] })).toThrow(/chordify: intervals/);
    expect(() => chordify(una, { intervals: [0], maxKey: 200 })).toThrow(/chordify: maxKey/);
    expect(() => strum(una, { spread: 1, direction: 'up', tension: Number.NaN })).toThrow(/strum: tension/);
    expect(() => chop(una, { grid: 1, ramp: Number.NaN })).toThrow(/chop: ramp/);
    expect(() => glue(una, { gap: -1 })).toThrow(/glue: gap/);
    expect(() => flam(una, { ahead: 0 })).toThrow(/flam: ahead/);
    expect(() => flam(una, { ahead: 0.05, level: Number.NaN })).toThrow(/flam: level/);
    expect(() => rotate(una, { by: Number.NaN, length: 4 })).toThrow(/rotate: by/);
    expect(() => rotate(una, { by: 0.25, length: 0 })).toThrow(/rotate: length/);
    expect(() => shiftVelocity(una, Number.NaN)).toThrow(/shiftVelocity: by/);
  });

  it('deja pasar los valores de siempre (0 en opciones opcionales sigue siendo válido)', () => {
    expect(() => chop(una, { grid: 0.5 })).not.toThrow();
    expect(() => humanize(una, { timing: 0, velocity: 0, seed: 0 })).not.toThrow();
    expect(() => chordify(una, { intervals: [] })).not.toThrow();
  });
});
