/**
 * Cómo suena una nota de sampler, Slicer u Orbit Sub: entera, a una voz, con corte, deslizándose y en su tono
 * (PRO-01 a PRO-04 y V24-04). Con lo de fábrica nada de esto existe, y de eso responde el golden.
 */

import { describe, expect, it } from 'vitest';
import { createChannel, createEmptyProject, createKeymapZone, newId, slideShape, type Channel, type InstrumentKind, type Note, type Project } from '@orbit/core';
import { compileProject } from '../src/compile';
import { NovaVoice, SamplerVoice } from '../src/dsp/voices';
import { KernelCore } from '../src/kernel-core';

const SR = 48000;
const BPM = 140;
const STEP = 0.25;

const tone = (hz: number, seconds: number, decay = 0): Float32Array =>
  Float32Array.from({ length: Math.round(seconds * SR) }, (_, i) => 0.5 * Math.sin((2 * Math.PI * hz * i) / SR) * Math.exp((-decay * i) / SR));

const note = (start: number, key: number, duration = STEP, extra: Partial<Note> = {}): Note =>
  ({ id: newId(), start, duration, key, velocity: 1, pan: 0, slide: false, ...extra }) as Note;

type Part = { kind?: InstrumentKind; params?: Record<string, number>; notes: Note[]; sample?: string } & Partial<Pick<Channel, 'keymap'>>;

function kernelOf(samples: Record<string, Float32Array>, parts: Part[], beats = 16): KernelCore {
  const project: Project = createEmptyProject();
  project.tempo = BPM;
  const pattern = project.patterns[project.patternOrder[0]!]!;
  pattern.length = beats;
  for (const [i, part] of parts.entries()) {
    const channel = createChannel(part.kind ?? 'sampler', i, `c${i}`);
    Object.assign(channel.params, part.params);
    if (part.sample) channel.sampleId = part.sample;
    if (part.keymap) channel.keymap = part.keymap;
    project.channels[channel.id] = channel;
    project.channelOrder.push(channel.id);
    pattern.notes[channel.id] = part.notes;
  }
  // Sin nada en el máster: lo que se mide son las voces.
  for (const track of project.mixer) track.slots = track.slots.map(() => null);
  const core = new KernelCore(SR);
  for (const [sampleId, left] of Object.entries(samples)) core.handleMessage({ type: 'loadSample', sampleId, left, right: left, sampleRate: SR });
  core.handleMessage({ type: 'snapshot', project: compileProject(project, { mode: 'pattern', patternId: pattern.id }) });
  core.handleMessage({ type: 'play', fromBeat: 0 });
  return core;
}

function run(core: KernelCore, seconds: number): Float32Array {
  const out = new Float32Array(Math.ceil((seconds * SR) / 128) * 128);
  const r = new Float32Array(128);
  for (let i = 0; i < out.length; i += 128) core.process(out.subarray(i, i + 128), r, 128);
  return out;
}

const seconds = (beats: number): number => (beats * 60) / BPM;
const slice = (x: Float32Array, from: number, to: number): Float32Array => x.subarray(Math.round(from * SR), Math.round(to * SR));
const peak = (x: Float32Array): number => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);

/** Cuánto hay de una frecuencia (amplitud), con ventana de Hann. */
function level(x: Float32Array, hz: number): number {
  let re = 0;
  let im = 0;
  for (let i = 0; i < x.length; i++) {
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / x.length);
    re += x[i]! * w * Math.cos((2 * Math.PI * hz * i) / SR);
    im += x[i]! * w * Math.sin((2 * Math.PI * hz * i) / SR);
  }
  return (4 * Math.hypot(re, im)) / x.length;
}

/** Frecuencia por los cruces por cero hacia arriba, interpolados. */
function pitch(x: Float32Array): number {
  let first = -1;
  let last = -1;
  let n = 0;
  for (let i = 1; i < x.length; i++) {
    if (x[i - 1]! < 0 && x[i]! >= 0) {
      const at = i - x[i]! / (x[i]! - x[i - 1]!);
      if (first < 0) first = at;
      else n++;
      last = at;
    }
  }
  return (n * SR) / (last - first);
}

describe('suena entero (PRO-01)', () => {
  const samples = { s: tone(55, 2) };

  it('un 808 en un solo paso a 140 dura lo que dura, y sin marcarlo se corta como siempre', () => {
    const whole = run(kernelOf(samples, [{ sample: 's', params: { oneShot: 1 }, notes: [note(0, 60)] }]), 2.2);
    const cut = run(kernelOf(samples, [{ sample: 's', notes: [note(0, 60)] }]), 2.2);
    expect(peak(slice(whole, 1.8, 1.95))).toBeGreaterThan(0.2);
    expect(peak(slice(cut, 0.4, 2))).toBeLessThan(1e-3);
  });

  it('Stop lo calla en menos de 60 ms', () => {
    const core = kernelOf(samples, [{ sample: 's', params: { oneShot: 1 }, notes: [note(0, 60)] }]);
    run(core, 0.5);
    core.handleMessage({ type: 'stop' });
    expect(peak(slice(run(core, 0.3), 0.06, 0.3))).toBe(0);
  });

  it('en loop no vale: no acabaría nunca', () => {
    const out = run(kernelOf(samples, [{ sample: 's', params: { oneShot: 1, loop: 1 }, notes: [note(0, 60)] }]), 1);
    expect(peak(slice(out, 0.5, 1))).toBeLessThan(1e-3);
  });

  it('el Slicer también', () => {
    const at = (oneShot: number) => run(kernelOf(samples, [{ kind: 'slicer', sample: 's', params: { oneShot, slices: 2 }, notes: [note(0, 36)] }]), 1);
    expect(peak(slice(at(1), 0.7, 0.9))).toBeGreaterThan(0.2);
    expect(peak(slice(at(0), 0.7, 0.9))).toBeLessThan(1e-3);
  });

  it('la caída lo apaga antes, y a tope no hay caída', () => {
    const at = (params: Record<string, number>) => run(kernelOf(samples, [{ sample: 's', params: { oneShot: 1, ...params }, notes: [note(0, 60)] }]), 2);
    expect(at({ decay: 8 })).toEqual(at({}));
    const short = at({ decay: 0.4 });
    expect(peak(slice(short, 0, 0.05))).toBeGreaterThan(0.2);
    expect(peak(slice(short, 0.8, 2))).toBeLessThan(1e-3);
  });
});

describe('una sola voz y grupos de corte (PRO-02)', () => {
  // Do y sol a frecuencias lejanas, para separarlos en la suma.
  const samples = { s: tone(200, 2), t: tone(1000, 2) };
  const G = 200 * 2 ** (7 / 12);

  it.each([1, 2])('modo %i: la nota de antes baja del 1 % en 20 ms', (voiceMode) => {
    const two = (mode: number) => run(kernelOf(samples, [{ sample: 's', params: { oneShot: 1, voiceMode: mode }, notes: [note(0, 60), note(1, 67)] }]), 1);
    const at = seconds(1);
    const mono = slice(two(voiceMode), at + 0.02, at + 0.12);
    const poly = slice(two(0), at + 0.02, at + 0.12);
    expect(level(poly, 200)).toBeGreaterThan(0.2);
    expect(level(mono, 200)).toBeLessThan(level(poly, 200) * 0.01);
    expect(level(mono, G)).toBeGreaterThan(0.2);
  });

  it('en Legato, con la de antes pulsada, se desliza en lo que dice el glide y no vuelve a atacar', () => {
    const out = run(kernelOf({ s: tone(200, 2, 3) }, [{ sample: 's', params: { voiceMode: 2, glide: 0.02 }, notes: [note(0, 60, 1.5), note(1, 67, 1)] }]), 1);
    const at = seconds(1);
    expect(pitch(slice(out, at + 0.09, at + 0.2))).toBeCloseTo(G, 0);
    expect(peak(slice(out, at, at + 0.1))).toBeLessThan(peak(slice(out, at - 0.1, at)));
  });

  it('dos notas del mismo instante son un golpe y suenan las dos', () => {
    const out = slice(run(kernelOf(samples, [{ sample: 's', params: { oneShot: 1, voiceMode: 1 }, notes: [note(0, 60), note(0, 67)] }]), 0.5), 0.1, 0.3);
    expect(level(out, 200)).toBeGreaterThan(0.2);
    expect(level(out, G)).toBeGreaterThan(0.2);
  });

  it('al dar la vuelta el loop, la primera nota corta a la del pase anterior', () => {
    const core = kernelOf(samples, [{ sample: 's', params: { oneShot: 1, voiceMode: 1 }, notes: [note(0, 60)] }], 1);
    core.handleMessage({ type: 'setLoop', start: 0, end: 1, enabled: true });
    // Dos a la vez pasarían de 0,5 en algún momento (seno contra sí mismo desfasado).
    const out = run(core, 1.6);
    const one = peak(slice(out, 0.1, 0.4));
    for (const from of [0.5, 0.95, 1.35]) expect(peak(slice(out, from, from + 0.05))).toBeLessThan(one * 1.01);
  });

  it('dos canales del mismo grupo se callan; sin grupo o en otro, no', () => {
    const pair = (a: number, b: number) =>
      slice(run(kernelOf(samples, [
        { sample: 's', params: { oneShot: 1, cutGroup: a }, notes: [note(0, 60)] },
        { sample: 't', params: { oneShot: 1, cutGroup: b }, notes: [note(1, 60)] },
      ]), 1), seconds(1) + 0.02, seconds(1) + 0.12);
    expect(level(pair(3, 3), 200)).toBeLessThan(0.003);
    expect(level(pair(3, 3), 1000)).toBeGreaterThan(0.2);
    expect(level(pair(3, 4), 200)).toBeGreaterThan(0.2);
    expect(level(pair(0, 0), 200)).toBeGreaterThan(0.2);
  });

  it('en un kit de zonas, el grupo es de la zona y no sale de su canal', () => {
    const keymap = [
      createKeymapZone('s', { keyLow: 60, keyHigh: 60, cutGroup: 1, oneShot: true }),
      createKeymapZone('t', { keyLow: 62, keyHigh: 62, keyRoot: 62, cutGroup: 1, oneShot: true }),
    ];
    const kit = slice(run(kernelOf(samples, [{ keymap, notes: [note(0, 60), note(1, 62)] }]), 1), seconds(1) + 0.02, seconds(1) + 0.12);
    expect(level(kit, 200)).toBeLessThan(0.003);
    const two = slice(run(kernelOf(samples, [
      { keymap, notes: [note(0, 60)] },
      { sample: 't', params: { oneShot: 1, cutGroup: 1 }, notes: [note(1, 60)] },
    ]), 1), seconds(1) + 0.02, seconds(1) + 0.12);
    expect(level(two, 200)).toBeGreaterThan(0.2);
  });

  it('Orbit Drums: su grupo es solo de los hats, el bombo sigue sonando', () => {
    const kit = (hatGroup: number, first: number) =>
      slice(run(kernelOf(samples, [
        { kind: 'drums', params: { hatGroup }, notes: [note(0, first)] },
        { sample: 't', params: { cutGroup: 2 }, notes: [note(STEP / 2, 60, 1)] },
      ]), 0.5), seconds(STEP / 2) + 0.006, seconds(STEP / 2) + 0.02);
    // El sample es un seno puro de 1 kHz: lo demás es del kit.
    const rest = (x: Float32Array) => Math.sqrt(x.reduce((s, v, i) => s + (i > 1 ? (v - 2 * Math.cos((2 * Math.PI * 1000) / SR) * x[i - 1]! + x[i - 2]!) ** 2 : 0), 0) / x.length);
    expect(rest(kit(2, 46))).toBeLessThan(rest(kit(0, 46)) * 0.05);
    expect(rest(kit(2, 36))).toBeCloseTo(rest(kit(0, 36)), 6);
  });
});

describe('el slide dura lo que su nota y aterriza exacto (PRO-03)', () => {
  const samples = { s: tone(200, 3) };
  const UP = 200 * 2 ** (7 / 12);
  /** Segundos desde que empieza el slide hasta que ha hecho la mitad del salto. */
  const halfway = (out: Float32Array, at: number): number => {
    const mid = 200 * 2 ** (3.5 / 12);
    for (let t = 0; t < 1; t += 0.002) if (pitch(slice(out, at + t - 0.012, at + t + 0.012)) > mid) return t;
    return Infinity;
  };
  const slid = (part: Omit<Part, 'notes'>, beats: number) => run(kernelOf(samples, [{ ...part, notes: [note(0, 60, 1), note(1, 67, beats, { slide: true })] }]), 2);

  it.each([
    ['sampler', { sample: 's' }],
    ['multisample', { keymap: [createKeymapZone('s')] }],
  ] as [string, Omit<Part, 'notes'>][])('%s: de 200 a 299,7 Hz, y el doble de largo tarda el doble', (_name, part) => {
    const short = slid(part, 250 / (60000 / BPM));
    const long = slid(part, 500 / (60000 / BPM));
    const at = seconds(1);
    expect(pitch(slice(short, at - 0.1, at))).toBeCloseTo(200, 0);
    expect(Math.abs(pitch(slice(long, at + 0.49, at + 0.54)) / UP - 1)).toBeLessThan(0.01);
    expect(halfway(long, at) / halfway(short, at)).toBeGreaterThan(1.7);
    expect(halfway(long, at) / halfway(short, at)).toBeLessThan(2.3);
  });

  it('un 808 que suena entero se puede agarrar después de su nota', () => {
    const out = run(kernelOf(samples, [{ sample: 's', params: { oneShot: 1 }, notes: [note(0, 60), note(1, 67, 0.5, { slide: true })] }]), 2);
    const at = seconds(1);
    expect(pitch(slice(out, at + 0.25, at + 0.5))).toBeCloseTo(UP, 0);
    expect(level(slice(out, at + 0.25, at + 0.5), 200)).toBeLessThan(0.01);
  });

  it('Orbit Sub: con «según la nota» la sigue; de fábrica manda su Glide', () => {
    const sub = (params: Record<string, number>, beats: number) =>
      run(kernelOf({}, [{ kind: 'sub808', params: { punch: 0, drive: 0, decay: 4, ...params }, notes: [note(0, 36, 1), note(1, 48, beats, { slide: true })] }]), 1.6);
    const at = seconds(1);
    const low = pitch(slice(sub({}, 1), 0.1, at));
    const land = (out: Float32Array, t: number) => pitch(slice(out, at + t, at + t + 0.1)) / low;
    // A 200 ms de un slide de 430 aún va de camino; el de siempre ya llegó.
    expect(land(sub({ slideLen: 1 }, 1), 0.15)).toBeLessThan(1.93);
    expect(land(sub({}, 1), 0.25)).toBeGreaterThan(1.97);
    expect(land(sub({ slideLen: 1 }, 1), 0.44)).toBeCloseTo(2, 2);
  });

  it('en Nova cada capa salta desde SU nota: con la octava y la transposición puestas', () => {
    const layer = (transpose: number) => ({ engine: 'synth', params: {}, gain: 1, pan: 0, transpose });
    const voice = new NovaVoice(0, 60, 0, 1, { octave: 1 }, { sr: SR, samples: new Map() }, [layer(0), layer(7)], []);
    voice.glideTo(65, 1, 1000);
    const keys = (voice as unknown as { layers: { voice: { key: number } }[] }).layers.map((l) => l.voice.key);
    expect(keys).toEqual([77, 84]);
  });

  it('la curva empieza en 0, acaba en 1 y no se pasa', () => {
    expect([slideShape(-1), slideShape(0), slideShape(1), slideShape(2), slideShape(NaN)]).toEqual([0, 0, 1, 1, 0]);
    for (let u = 0.01; u <= 1; u += 0.01) expect(slideShape(u)).toBeGreaterThan(slideShape(u - 0.01));
  });
});

describe('la nota original (PRO-04)', () => {
  it('un 808 en fa suena a fa en la tecla fa, y a do en la do', () => {
    const f = 174.61;
    const at = (key: number) => {
      const voice = new SamplerVoice(0, key, 0, 1, { root: 65 }, { sr: SR, samples: new Map([['s', { left: tone(f, 1), right: tone(f, 1), rate: SR }]]) }, 's');
      const l = new Float32Array(SR / 2);
      voice.render(l, new Float32Array(SR / 2), 0, SR / 2, 1, 1);
      return pitch(l.subarray(2000));
    };
    expect(at(65)).toBeCloseTo(f, 1);
    expect(at(60)).toBeCloseTo(f * 2 ** (-5 / 12), 1);
  });
});
