/**
 * 02-H5 (auditoría 2026-12-17): las ganancias de la mesa —fader, pan y ancho
 * de pista, fader y pan de canal, nivel de envío, `mix` de slot y mute— se
 * aplicaban constantes en todo el bloque y saltaban de golpe en el siguiente.
 * Arrastrar un fader (que llega por snapshot, cada ≤120 ms) daba un clic en
 * cada salto, y un duck de 1/16 un zumbido a ~375 Hz (−42 dBFS medido).
 *
 * Ahora un cambio va en rampa por muestra dentro del bloque. La medida: el
 * salto máximo entre dos muestras seguidas de la salida, con una senoide de
 * 50 Hz (que entre muestras se mueve como mucho ~0,0065 × su amplitud) y un
 * cambio de ganancia grande a mitad. Con escalón el salto es de décimas.
 *
 * Que sin cambios el bucle sea el de siempre, bit a bit, lo vigila el golden.
 */

import { describe, expect, it } from 'vitest';
import { applyCommand, createChannel, createEmptyProject, defaultEffectParams, newId } from '@orbit/core';
import { compileProject } from '../src/compile';
import { KernelCore, MAX_BLOCK } from '../src/kernel-core';
import type { CompiledProject } from '../src/protocol';

const SR = 48000;
const AMP = 0.5;

function sine(): Float32Array {
  const x = new Float32Array(SR * 4);
  for (let i = 0; i < x.length; i++) x[i] = AMP * Math.sin((2 * Math.PI * 50 * i) / SR);
  return x;
}

/** Un clip de audio (la senoide) en la pista 1, o un sampler con ella en el canal 0. */
function build(source: 'clip' | 'sampler', chFx = false): CompiledProject {
  const project = createEmptyProject('rampas');
  project.tempo = 120;
  if (source === 'sampler') {
    const ch = createChannel('sampler', 0, 'Seno');
    ch.mixerTrack = 1;
    ch.sampleId = 's';
    applyCommand(project, { type: 'addChannel', channel: ch });
    const pid = project.patternOrder[0]!;
    applyCommand(project, {
      type: 'addNotes',
      patternId: pid,
      channelId: ch.id,
      notes: [{ id: newId(), start: 0, duration: 4, key: 60, velocity: 1, pan: 0, slide: false }],
    });
    const c = compileProject(project, { mode: 'pattern', patternId: pid });
    if (chFx) {
      c.channels[0]!.fx = [
        { id: 'chfx', kind: 'eq', enabled: true, mix: 1, params: { ...defaultEffectParams('eq') } },
      ];
    }
    return c;
  }
  const c = compileProject(project, { mode: 'pattern', patternId: project.patternOrder[0]! });
  c.lengthBeats = 8;
  c.audioClips = [{ start: 0, length: 8, sampleId: 's', offset: 0, gain: 1, mixerTrack: 1, stretch: false }];
  return c;
}

/**
 * Corre 0,25 s, aplica `change` entre dos bloques y corre 0,1 s más. Devuelve
 * el salto máximo entre muestras seguidas alrededor del cambio, y el nivel
 * antes y después (para saber que el cambio se aplicó).
 */
function maxJump(c: CompiledProject, change: (core: KernelCore) => void): { jump: number; before: number; after: number } {
  const core = new KernelCore(SR);
  const s = sine();
  core.handleMessage({ type: 'loadSample', sampleId: 's', left: s, right: s, sampleRate: SR });
  core.handleMessage({ type: 'snapshot', project: c });
  core.handleMessage({ type: 'play', fromBeat: 0 });
  const l = new Float32Array(MAX_BLOCK);
  const r = new Float32Array(MAX_BLOCK);
  const out: number[] = [];
  const blocks = (secs: number): void => {
    for (let b = 0; b < Math.round((secs * SR) / MAX_BLOCK); b++) {
      core.process(l, r, MAX_BLOCK);
      for (let i = 0; i < MAX_BLOCK; i++) out.push(l[i]!);
    }
  };
  blocks(0.25);
  const at = out.length;
  change(core);
  blocks(0.1);
  core.dispose();
  let jump = 0;
  for (let i = at - 256; i < at + 1024; i++) jump = Math.max(jump, Math.abs(out[i]! - out[i - 1]!));
  const peak = (from: number, to: number): number => {
    let p = 0;
    for (let i = from; i < to; i++) p = Math.max(p, Math.abs(out[i]!));
    return p;
  };
  return { jump, before: peak(at - 2400, at), after: peak(out.length - 2400, out.length) };
}

/** Lo más que se mueve la senoide entre dos muestras a ganancia ~1,4 (pan al centro), con margen. */
const SMOOTH = AMP * 1.5 * ((2 * Math.PI * 50) / SR) * 2;

describe('gain-ramps-v1: un cambio de ganancia va en rampa, no en escalón', () => {
  it('fader de pista 1 → 0,1 (mixerParam)', () => {
    const res = maxJump(build('clip'), (core) =>
      core.handleMessage({ type: 'mixerParam', trackIndex: 1, key: 'volume', value: 0.1 }),
    );
    expect(res.after).toBeLessThan(res.before * 0.2);
    expect(res.jump).toBeLessThan(SMOOTH);
  });

  it('pan de pista de centro a la derecha', () => {
    const res = maxJump(build('clip'), (core) =>
      core.handleMessage({ type: 'mixerParam', trackIndex: 1, key: 'pan', value: 1 }),
    );
    expect(res.after).toBeLessThan(res.before * 0.1);
    expect(res.jump).toBeLessThan(SMOOTH);
  });

  it('mute de pista: baja en rampa en vez de cortar en seco', () => {
    const c = build('clip');
    const res = maxJump(c, (core) => {
      const aud = c.mixer.map(() => true);
      aud[1] = false;
      core.handleMessage({ type: 'mixerAudible', audible: aud });
    });
    expect(res.after).toBe(0);
    expect(res.jump).toBeLessThan(SMOOTH);
  });

  it('y al desmutear sube en rampa', () => {
    const c = build('clip');
    c.mixer[1]!.audible = false;
    const res = maxJump(c, (core) => core.handleMessage({ type: 'mixerAudible', audible: c.mixer.map(() => true) }));
    expect(res.before).toBe(0);
    expect(res.after).toBeGreaterThan(0.3);
    expect(res.jump).toBeLessThan(SMOOTH);
  });

  it('nivel de un envío a un retorno', () => {
    const c = build('clip');
    // Fader cerrado y envío PRE: solo se oye lo que llega por el envío.
    c.mixer[1]!.volume = 0;
    c.mixer[1]!.sends = [{ target: 2, level: 1, tap: 'pre', part: 'stereo', invert: false, pan: 0, mute: false }];
    const res = maxJump(c, () => {
      c.mixer[1]!.sends[0]!.level = 0.1;
    });
    expect(res.after).toBeLessThan(res.before * 0.2);
    expect(res.jump).toBeLessThan(SMOOTH);
  });

  it('`mix` de un slot (EQ con +18 dB de graves) de 1 a 0', () => {
    const c = build('clip');
    c.mixer[1]!.slots[0] = {
      id: 'eq', kind: 'eq', enabled: true, mix: 1,
      params: { ...defaultEffectParams('eq'), lowGain: 18 },
    };
    const res = maxJump(c, (core) =>
      core.handleMessage({ type: 'effectState', trackIndex: 1, slotIndex: 0, enabled: true, mix: 0 }),
    );
    expect(res.after).toBeLessThan(res.before * 0.5);
    // La salida con el EQ llega a ~4× la de entrada: el margen escala igual.
    expect(res.jump).toBeLessThan(SMOOTH * 6);
    expect(res.jump).toBeLessThan(res.before * 0.05);
  });

  it('fader de un canal sin inserts (las voces suman en rampa)', () => {
    const res = maxJump(build('sampler'), (core) =>
      core.handleMessage({ type: 'channelMix', channelIndex: 0, volume: 0.05, pan: 0, audible: true }),
    );
    expect(res.before).toBeGreaterThan(0.1);
    expect(res.after).toBeLessThan(res.before * 0.2);
    expect(res.jump).toBeLessThan(SMOOTH);
  });

  it('mute de un canal con inserts: baja en rampa', () => {
    const res = maxJump(build('sampler', true), (core) =>
      core.handleMessage({ type: 'channelMix', channelIndex: 0, volume: 0.78, pan: 0, audible: false }),
    );
    expect(res.before).toBeGreaterThan(0.1);
    expect(res.after).toBe(0);
    expect(res.jump).toBeLessThan(SMOOTH);
  });
});
