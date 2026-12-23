import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ProjectStore, type Project } from '@orbit/core';
import { analyzeMix, compileProject, renderProject } from '@orbit/engine';
import { composeBeat, planToCommands, recomposePart, replacePartCommands, type BeatPlan, type ComposerGenre } from '../src';
import { ALTERNATE_TAKES, SOFT_TAKES, takeKey } from '../src/composer/drum-takes';
import { resolvePreset } from '../src/composer/genres';

const STYLES: readonly [ComposerGenre, string?][] = [['trap'], ['trap', 'duro'], ['reggaeton'], ['reggaeton', 'moderno'], ['neoperreo'], ['neoperreo', 'oscuro'], ['boombap']];
const loop = (genre: ComposerGenre, variant: string | undefined, seed: number, loopBars = 8): BeatPlan => composeBeat({ genre, variant, seed, shape: 'loop', loopBars });

/** Todos los sonidos que usa un beat: presets, instrumentos y golpes. */
function soundsOf(plan: BeatPlan): string[] {
  return plan.parts.flatMap(({ sound }) => [
    ...(sound.preset ? [sound.preset] : []),
    ...(sound.zones ?? []).map((z) => z.sampleId.replace(/-\d+-\w+$/, '')),
    ...Object.values(sound.samples ?? {}),
  ]);
}

describe('los sonidos nuevos llegan a los beats', () => {
  const NUEVOS: Record<string, string[]> = {
    trap: ['drums/trap/kick-04', 'drums/trap/snare-03', 'drums/trap/clap-03', 'drums/trap/hat-04', 'drums/trap/hat-04-b', 'drums/trap/openhat-03', 'bass/808-altavoz', 'instrumentos/piano-fieltro', 'instrumentos/flauta-madera', 'leads/silbido-nocturno', 'strings/cuerdas-oscuras', 'pads/pad-terciopelo'],
    'trap duro': ['drums/trap/kick-05', 'drums/trap/snare-04', 'instrumentos/cuerdas-spiccato', 'leads/sierra-rage', 'strings/cuerdas-oscuras'],
    reggaeton: ['drums/reggaeton/kick-03', 'drums/reggaeton/snare-03', 'drums/reggaeton/clap-02', 'instrumentos/cuerdas-spiccato', 'instrumentos/flauta-madera', 'instrumentos/piano-fieltro', 'percusion-latina/guira-larga', 'percusion-latina/bongo-macho'],
    'reggaeton moderno': ['drums/reggaeton/kick-03', 'drums/reggaeton/snare-03', 'plucks/pluck-perreo', 'instrumentos/kalimba', 'instrumentos/pluck-cristal', 'instrumentos/flauta-madera', 'percusion-latina/conga-slap', 'percusion-latina/conga-abierta'],
    neoperreo: ['drums/trap/hat-04', 'drums/trap/clap-03', 'bass/808-altavoz', 'plucks/pluck-perreo'],
    'neoperreo oscuro': ['drums/trap/hat-04', 'bass/808-altavoz', 'strings/cuerdas-oscuras', 'pads/pad-terciopelo', 'leads/silbido-nocturno'],
    boombap: ['drums/boombap/kick-04', 'drums/boombap/snare-04', 'drums/boombap/snare-04-suave', 'drums/boombap/hat-04', 'drums/boombap/hat-04-b', 'keys/rhodes-pulso', 'instrumentos/piano-fieltro', 'instrumentos/flauta-madera'],
  };
  it.each(STYLES)('%s %s', (genre, variant) => {
    const usados = new Set(Array.from({ length: 80 }, (_, i) => soundsOf(loop(genre, variant, i + 1))).flat());
    for (const id of NUEVOS[[genre, variant].filter(Boolean).join(' ')]!) expect(usados.has(id), id).toBe(true);
  });
});

describe('tomas del mismo golpe', () => {
  const conHat = (seed0 = 1): BeatPlan => {
    for (let seed = seed0; ; seed++) {
      const plan = loop('trap', undefined, seed);
      if (plan.parts.some((p) => p.role === 'hats' && p.sound.samples?.[42] === 'drums/trap/hat-04')) return plan;
    }
  };

  it('el hat alterna tomas, y cada nota tiene la suya en el canal', () => {
    const hats = conHat().parts.find((p) => p.role === 'hats')!;
    const keys = new Set(hats.patterns.flatMap((pt) => pt.notes.map((n) => n.key)));
    for (const i of ALTERNATE_TAKES['drums/trap/hat-04']!.keys()) expect(keys.has(takeKey(42, i))).toBe(true);
    for (const k of keys) expect(hats.sound.samples![k], `tecla ${k}`).toBeDefined();
  });

  it('las fantasmas del boom bap van a la caja floja, y los golpes no', () => {
    let fantasmas = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const snare = loop('boombap', undefined, seed).parts.find((p) => p.role === 'snare')!;
      const key = Number(Object.entries(snare.sound.samples!).find(([, id]) => SOFT_TAKES[id])?.[0]);
      if (!key) continue;
      for (const n of snare.patterns.flatMap((pt) => pt.notes)) {
        if (n.key === takeKey(key, 0)) { fantasmas++; expect(n.velocity).toBeLessThan(0.55); }
        else if (n.key === key) expect(n.velocity).toBeGreaterThanOrEqual(0.55);
      }
    }
    expect(fantasmas).toBeGreaterThan(0);
  });

  it('rehacer los hats en un canal que solo tiene la pieza base no deja notas mudas', () => {
    const plan = conHat();
    const store = new ProjectStore();
    const { commands, applied } = planToCommands(store.project, plan);
    store.dispatch({ type: 'batch', commands });
    const hats = applied.parts.find((p) => p.role === 'hats')!;
    // El usuario dejó en el canal un único hat, en su tecla de siempre.
    const base = store.project.channels[hats.channelId]!.keymap!.filter((z) => z.keyLow === 42 || z.keyLow === 46);
    store.dispatch({ type: 'patchChannel', channelId: hats.channelId, patch: { keymap: base } });
    expect(store.project.channels[hats.channelId]!.keymap).toHaveLength(base.length);
    store.dispatch({ type: 'batch', commands: replacePartCommands(store.project, hats, recomposePart(plan, 'hats', 99)!) });
    const keys = new Set(Object.values(store.project.patterns).flatMap((pt) => (pt.notes[hats.channelId] ?? []).map((n) => n.key)));
    expect(keys.size).toBeGreaterThan(0);
    for (const k of keys) expect([42, 46]).toContain(k);
  });
});

describe('variedad de groove', () => {
  const grooves = (genre: ComposerGenre, variant: string | undefined, role: string) =>
    new Set(Array.from({ length: 60 }, (_, i) => {
      const part = loop(genre, variant, i + 1).parts.find((p) => p.role === role);
      return part?.patterns.map((pt) => pt.notes.map((n) => `${(Math.round(n.start * 4) / 4).toFixed(2)}:${n.key}`).join()).join('|') ?? '';
    })).size;

  it('dos reggaetones no comparten batería por sistema', () => {
    // Antes: 3 bombos, 3 cajas y 3-6 hats en 100 semillas.
    for (const v of [undefined, 'moderno']) {
      expect(grooves('reggaeton', v, 'kick'), `bombo ${v}`).toBeGreaterThanOrEqual(5);
      expect(grooves('reggaeton', v, 'snare'), `caja ${v}`).toBeGreaterThanOrEqual(8);
      expect(grooves('reggaeton', v, 'perc'), `percusión ${v}`).toBeGreaterThanOrEqual(3);
    }
  });

  it('el dembow no se toca: el bombo sigue en las cuatro negras y la caja en su tresillo', () => {
    for (const v of [undefined, 'moderno']) {
      const p = resolvePreset('reggaeton', v);
      for (const k of p.drums.kick) for (const s of [0, 4, 8, 12]) expect(k[s]).toMatch(/x/i);
      for (const k of p.drums.snare) for (const s of [3, 6, 11, 14]) expect(k[s]).toBe('x');
    }
  });

  it('trap y boom bap no llevan percusión latina', () => {
    for (const [g, v] of STYLES.filter(([g]) => g !== 'reggaeton')) for (let seed = 1; seed <= 20; seed++) {
      expect(soundsOf(loop(g, v, seed)).filter((id) => /conga|bongo|tumba|guira/.test(id))).toEqual([]);
    }
  });
});

/** Las muestras de fábrica del proyecto, leídas del pack (WAV PCM de 16 bits). */
function factorySamples(project: Project): Map<string, { left: Float32Array; right: Float32Array; rate: number }> {
  const out = new Map<string, { left: Float32Array; right: Float32Array; rate: number }>();
  for (const s of Object.values(project.samples)) {
    if (!s.path?.startsWith('factory:')) continue;
    const b = readFileSync(fileURLToPath(new URL(`../factory/${s.path.slice(8)}`, import.meta.url)));
    let ch = 1;
    let rate = 44100;
    for (let o = 12; o < b.length - 8; ) {
      const id = b.toString('ascii', o, o + 4);
      const size = b.readUInt32LE(o + 4);
      if (id === 'fmt ') [ch, rate] = [b.readUInt16LE(o + 10), b.readUInt32LE(o + 12)];
      if (id === 'data') {
        const n = Math.floor(size / 2 / ch);
        const at = (i: number, c: number) => b.readInt16LE(o + 8 + (i * ch + c) * 2) / 32768;
        out.set(s.id, { left: Float32Array.from({ length: n }, (_, i) => at(i, 0)), right: Float32Array.from({ length: n }, (_, i) => at(i, ch - 1)), rate });
      }
      o += 8 + size + (size & 1);
    }
  }
  return out;
}

/** Una parte sola, antes del máster; `dry`, sin su reverb ni su delay. */
function renderPart(plan: BeatPlan, role: string, dry = false): { left: Float32Array; right: Float32Array } {
  const store = new ProjectStore();
  const solo = { ...plan, master: [], parts: plan.parts.filter((p) => p.role === role) };
  store.dispatch({ type: 'batch', commands: planToCommands(store.project, solo).commands });
  if (dry) {
    for (const channel of Object.values(store.project.channels)) {
      for (const slot of channel.fx ?? []) if (slot?.kind === 'reverb' || slot?.kind === 'delay') slot.enabled = false;
    }
  }
  return renderProject(compileProject(store.project, { mode: 'song' }), { sampleRate: 44100, tailSeconds: 0.2, samples: factorySamples(store.project) });
}

function loudness(plan: BeatPlan, role: string): number {
  const r = renderPart(plan, role);
  return analyzeMix(r.left, r.right, 44100).lufsIntegrated;
}

function correlation(a: Float32Array, b: Float32Array): number {
  let [ab, aa, bb] = [0, 1e-12, 1e-12];
  for (let i = 0; i < a.length; i++) {
    ab += a[i]! * b[i]!;
    aa += a[i]! * a[i]!;
    bb += b[i]! * b[i]!;
  }
  return ab / Math.sqrt(aa * bb);
}

describe('la reverb y el delay acompañan, no sustituyen (PLG-02)', () => {
  // Con la mezcla a 1, la correlación con la parte seca iba de −0,35 a 0,26.
  it.each([...STYLES, ['techno'], ['rave']] as [ComposerGenre, string?][])('%s %s', (genre, variant) => {
    const plan = loop(genre, variant, 1, 2);
    for (const role of ['melody', 'chords']) {
      const [wet, dry] = [renderPart(plan, role), renderPart(plan, role, true)];
      expect(correlation(wet.left, dry.left), `${role} izq`).toBeGreaterThan(0.8);
      expect(correlation(wet.right, dry.right), `${role} der`).toBeGreaterThan(0.8);
    }
  }, 30_000);
});

describe('niveles dentro del beat', () => {
  // Las semillas que señaló la revisión: el piano a -3,5 LUFS tapaba el bombo, y unos
  // acordes a -42 no se oían. La melodía y los acordes van por debajo del bombo, sin perderse.
  it.each([['reggaeton', 'moderno', 101], ['reggaeton', 'moderno', 104], ['reggaeton', undefined, 103]] as const)('%s %s %i', (genre, variant, seed) => {
    const plan = loop(genre, variant, seed, 4);
    const kick = loudness(plan, 'kick');
    for (const role of ['chords', 'melody']) {
      const l = loudness(plan, role) - kick;
      expect(l, role).toBeLessThan(-3);
      expect(l, role).toBeGreaterThan(-17);
    }
  }, 30_000);
});
