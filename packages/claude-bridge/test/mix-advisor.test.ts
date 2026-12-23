/**
 * Asistente de mezcla sobre análisis FABRICADOS a mano: aquí no se renderiza
 * nada, se comprueba que el consejo detecta los casos claros (exceso de
 * graves, master demasiado bajo, correlación negativa) y que la cadena que
 * propone es coherente con el diagnóstico.
 *
 * Los números de partida salen de medir el propio motor con señales de
 * referencia (ver la cabecera de src/mix-advisor.ts).
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ProjectStore, defaultEffectParams, newId, setLocale } from '@orbit/core';
import { neededSampleIds, type MixAnalysis } from '@orbit/engine';
import { ToolExecutor } from '../src/executor';
import {
  CEILING_DB,
  MONO_BELOW_HZ,
  STREAMING_LUFS,
  adviceCommands,
  adviseMix,
  formatAdvice,
  mixGenreOf,
  resolveMixGenre,
  type MixAdvice,
  type MixContext,
  type MixIssueId,
  type TrackSlots,
} from '../src/mix-advisor';

// ── Fixtures ─────────────────────────────────────────────────────────────────

/** Mezcla de trap equilibrada y a -14 LUFS (medida con ruido rosa + 808). */
const SANA: MixAnalysis = {
  lufsIntegrated: -14,
  peakDb: -1.2,
  bands: { low: -1.1, lowMid: -10.2, highMid: -11.3, high: -13 },
  stereoCorrelation: 0.72,
};

function mix(patch: Partial<MixAnalysis>): MixAnalysis {
  return {
    ...SANA,
    ...patch,
    bands: { ...SANA.bands, ...(patch.bands ?? {}) },
  };
}

function track(index: number, name: string, slots: TrackSlots['slots'] = [null, null, null, null]): TrackSlots {
  return { index, name, slots };
}

function ctx(extra: Partial<MixContext> = {}): MixContext {
  return {
    genre: 'trap',
    targetLufs: STREAMING_LUFS,
    master: track(0, 'Master'),
    ...extra,
  };
}

function ids(advice: MixAdvice): MixIssueId[] {
  return advice.issues.map((i) => i.id);
}

// ── Tests ────────────────────────────────────────────────────────────────────

describe('adviseMix: casos claros', () => {
  it('una mezcla sana no inventa problemas', () => {
    const advice = adviseMix(SANA, ctx());
    expect(advice.issues).toHaveLength(0);
    expect(advice.headline).toMatch(/en su sitio/i);
    // Aun así deja la cadena mínima de master: EQ de limpieza + limitador.
    expect(advice.chain.map((s) => s.kind)).toEqual(['eq', 'limiter']);
    expect(advice.chain.every((s) => s.trackIndex === 0)).toBe(true);
  });

  it('detecta exceso de graves y lo corrige con shelf negativo', () => {
    // low muy por encima del resto (medido con pink + 808 a saco).
    const analysis = mix({ bands: { low: -0.2, lowMid: -15, highMid: -21.6, high: -23.3 } });
    const advice = adviseMix(analysis, ctx());

    expect(ids(advice)).toContain('graves-de-mas');
    const issue = advice.issues.find((i) => i.id === 'graves-de-mas')!;
    expect(issue.severity).toBe('grave');
    expect(issue.deltaDb).toBeGreaterThan(0);
    expect(advice.tilts.low).toBeCloseTo(21.4, 1);

    const eq = advice.chain.find((s) => s.trackIndex === 0 && s.kind === 'eq')!;
    expect(eq.params['lowGain']).toBeLessThan(0);
    expect(eq.params['lowGain']).toBeGreaterThanOrEqual(-6);
    expect(eq.params['hpFreq']).toBe(28);
  });

  it('detecta falta de graves y sube el shelf', () => {
    // Ruido blanco: casi todo por arriba.
    const analysis = mix({ bands: { low: -22.2, lowMid: -14.1, highMid: -6.2, high: -1.5 } });
    const advice = adviseMix(analysis, ctx());

    expect(ids(advice)).toContain('graves-de-menos');
    expect(ids(advice)).toContain('agudos-de-mas');
    const eq = advice.chain.find((s) => s.kind === 'eq')!;
    expect(eq.params['lowGain']).toBeGreaterThan(0);
    expect(eq.params['highGain']).toBeLessThan(0);
  });

  it('detecta el master demasiado bajo y pide ganancia al limitador', () => {
    const analysis = mix({ lufsIntegrated: -22, peakDb: -8 });
    const advice = adviseMix(analysis, ctx());

    expect(ids(advice)).toContain('loudness-bajo');
    const issue = advice.issues.find((i) => i.id === 'loudness-bajo')!;
    expect(issue.severity).toBe('grave');
    expect(advice.gainToTargetDb).toBeCloseTo(8, 1);
    expect(issue.text).toContain('-14');

    const limiter = advice.chain.find((s) => s.kind === 'limiter')!;
    expect(limiter.params['gain']).toBeCloseTo(8, 1);
    expect(limiter.params['ceiling']).toBe(CEILING_DB);
    // Con tanto aire por arriba, avisa de que no hace falta comprimir más.
    expect(ids(advice)).toContain('headroom-de-sobra');
  });

  it('detecta el master pasado de vueltas y propone bajar en vez de ganar', () => {
    const analysis = mix({ lufsIntegrated: -7, peakDb: -0.05 });
    const advice = adviseMix(analysis, ctx());

    expect(ids(advice)).toContain('loudness-alto');
    expect(ids(advice)).toContain('peak-alto');
    const limiter = advice.chain.find((s) => s.kind === 'limiter')!;
    expect(limiter.params['gain']).toBe(0);
    expect(advice.gains).toHaveLength(1);
    expect(advice.gains[0]!.volumeDb).toBeLessThan(0);
    expect(advice.gains[0]!.trackIndex).toBe(0);
  });

  it('detecta correlación negativa como problema de fase y no fía las bandas', () => {
    // Con la fase invertida L+R se cancela y todas las bandas leen 0.
    const analysis = mix({
      stereoCorrelation: -1,
      bands: { low: 0, lowMid: 0, highMid: 0, high: 0 },
    });
    const advice = adviseMix(analysis, ctx());

    const fase = advice.issues.find((i) => i.id === 'fase')!;
    expect(fase).toBeDefined();
    expect(fase.severity).toBe('grave');
    // Nada de diagnóstico espectral a ciegas.
    expect(ids(advice)).not.toContain('graves-de-mas');
    expect(ids(advice)).not.toContain('graves-de-menos');
    expect(advice.warnings.join(' ')).toMatch(/no es fiable/i);

    const stereo = advice.chain.find((s) => s.kind === 'stereo')!;
    expect(stereo.params['width']).toBeLessThan(1);
    expect(stereo.params['monoBelow']).toBe(MONO_BELOW_HZ);
  });

  it('avisa de mezcla casi mono y propone abrirla dejando el grave centrado', () => {
    const advice = adviseMix(mix({ stereoCorrelation: 0.999 }), ctx());
    expect(ids(advice)).toContain('demasiado-mono');
    const stereo = advice.chain.find((s) => s.kind === 'stereo')!;
    expect(stereo.params['width']).toBeGreaterThan(1);
    expect(stereo.params['monoBelow']).toBe(MONO_BELOW_HZ);
  });

  it('el criterio de género cambia el veredicto sobre el mismo grave', () => {
    // tilt de grave = 13 dB: normal en trap, de más para boom bap.
    const analysis = mix({ bands: { low: -1, lowMid: -10, highMid: -14, high: -16 } });
    expect(ids(adviseMix(analysis, ctx({ genre: 'trap' })))).not.toContain('graves-de-mas');
    expect(ids(adviseMix(analysis, ctx({ genre: 'boombap' })))).toContain('graves-de-mas');
  });
});

describe('adviseMix: cadena propuesta', () => {
  it('trata la voz para que mande sobre el beat, con sidechain en el beat', () => {
    const advice = adviseMix(
      SANA,
      ctx({ voice: track(3, 'Voz'), beat: track(4, 'Beat') }),
    );

    const voiceEq = advice.chain.find((s) => s.trackIndex === 3 && s.kind === 'eq')!;
    expect(voiceEq.params['hpFreq']).toBe(100);
    expect(voiceEq.params['midGain']).toBeGreaterThan(0); // presencia
    expect(voiceEq.params['highGain']).toBeGreaterThan(0); // aire

    const voiceComp = advice.chain.find((s) => s.trackIndex === 3 && s.kind === 'compressor')!;
    expect(voiceComp.params['ratio']).toBeGreaterThan(1);

    const beatComp = advice.chain.find((s) => s.trackIndex === 4 && s.kind === 'compressor')!;
    expect(beatComp.sidechainSource).toBe(3);
  });

  it('reajusta el efecto que ya existe en vez de duplicarlo', () => {
    const advice = adviseMix(
      mix({ lufsIntegrated: -20 }),
      ctx({ master: track(0, 'Master', ['limiter', null, null, null]) }),
    );
    const limiter = advice.chain.find((s) => s.kind === 'limiter')!;
    expect(limiter.existing).toBe(true);
    expect(limiter.slotIndex).toBe(0);
    // Y avisa de que así el limitador queda antes que el EQ nuevo.
    expect(advice.warnings.join(' ')).toMatch(/limitador/i);
  });

  it('avisa cuando no quedan slots libres en vez de proponer imposibles', () => {
    const full: TrackSlots['slots'] = ['reverb', 'delay', 'chorus', 'phaser'];
    const advice = adviseMix(SANA, ctx({ master: track(0, 'Master', full) }));
    expect(advice.chain).toHaveLength(0);
    expect(advice.warnings.join(' ')).toMatch(/slots libres/i);
  });

  it('corrige el grave también en la pista del 808 cuando sobra', () => {
    const analysis = mix({ bands: { low: -0.2, lowMid: -15, highMid: -21.6, high: -23.3 } });
    const advice = adviseMix(analysis, ctx({ low: track(2, '808') }));
    const subEq = advice.chain.find((s) => s.trackIndex === 2 && s.kind === 'eq')!;
    expect(subEq.params['hpFreq']).toBe(30);
    expect(subEq.params['lowGain']).toBeLessThan(0);
  });

  it('dos EQ a la MISMA pista (voz == 808) no comparten slot', () => {
    // Bug real (auditoría v3.10): si la pista de voz y la del 808 son la misma,
    // el EQ de la voz y el correctivo del grave acababan los dos en el slot 0
    // —el segundo "reutilizaba" el que el plan acababa de ocupar— y aplicar la
    // cadena mezclaba los dos diagnósticos en un solo efecto.
    const analysis = mix({ bands: { low: -0.2, lowMid: -15, highMid: -21.6, high: -23.3 } });
    const voz = track(3, 'Voz');
    const advice = adviseMix(analysis, ctx({ voice: voz, low: voz }));

    const eqs = advice.chain.filter((s) => s.trackIndex === 3 && s.kind === 'eq');
    expect(eqs).toHaveLength(2);
    expect(eqs[0]!.slotIndex).not.toBe(eqs[1]!.slotIndex);
    // Ninguno de los dos existía: los dos se insertan.
    expect(eqs.every((s) => !s.existing)).toBe(true);
  });

  it('el texto sale en el formato de las demás tools (accionable y compacto)', () => {
    const analysis = mix({ lufsIntegrated: -21, bands: { low: -0.2, lowMid: -15, highMid: -21.6, high: -23.3 } });
    const text = formatAdvice(adviseMix(analysis, ctx()), analysis, 'canción');
    expect(text).toContain('Diagnóstico:');
    expect(text).toContain('Cadena propuesta:');
    expect(text).toMatch(/Mixer 0 "Master" slot \d+: insertar (eq|limiter)/);
    expect(text).toContain('-14 LUFS');
  });
});

describe('tool advise_mix (executor)', () => {
  /** Proyecto mínimo con 808 y voz en pistas de mixer distintas. */
  async function project() {
    const store = new ProjectStore();
    const executor = new ToolExecutor(store);
    const patternId = store.project.patternOrder[0]!;

    await executor.execute('add_channel', { kind: 'drums', name: 'Kit', mixerTrack: 1 });
    await executor.execute('set_steps', { patternId, channelId: 'Kit', steps: 'x---x---x---x---' });
    await executor.execute('add_channel', { kind: 'sub808', name: '808', mixerTrack: 2 });
    await executor.execute('set_notes', {
      patternId,
      channelId: '808',
      notes: [{ start: 0, duration: 2, note: 'F1' }],
    });
    await executor.execute('add_channel', { kind: 'vox', name: 'Voz', mixerTrack: 3 });
    await executor.execute('set_notes', {
      patternId,
      channelId: 'Voz',
      notes: [{ start: 0, duration: 1, note: 'C4' }],
    });
    return { store, executor };
  }

  it('aconseja sin tocar nada y detecta voz y 808 por su nombre', async () => {
    const { store, executor } = await project();
    const before = store.version;
    const { text } = await executor.execute('advise_mix', {});

    expect(text).toContain('Consejo de mezcla');
    expect(text).toContain('Diagnóstico:');
    expect(text).toMatch(/voz = mixer 3/);
    expect(text).toMatch(/808\/sub = mixer 2/);
    expect(text).toContain('apply=true');
    expect(store.version).toBe(before); // sin apply no muta nada
  });

  it('con apply=true deja la cadena puesta en UN solo paso de undo', async () => {
    const { store, executor } = await project();
    const historyBefore = store.history.length;

    const { text } = await executor.execute('advise_mix', { apply: true, genre: 'trap' });
    expect(text).toContain('Aplicado en un solo paso de undo');

    expect(store.history.length).toBe(historyBefore + 1);
    const entry = store.history[store.history.length - 1]!;
    expect(entry.origin).toBe('claude');

    // El master acaba con EQ y limitador; la voz, con su EQ y su compresor.
    const master = store.project.mixer[0]!.slots.filter((s) => s !== null).map((s) => s!.kind);
    expect(master).toContain('eq');
    expect(master).toContain('limiter');
    const voz = store.project.mixer[3]!.slots.filter((s) => s !== null).map((s) => s!.kind);
    expect(voz).toEqual(['eq', 'compressor']);

    // Y se deshace entero de una (undo por origen, el de Claude).
    expect(store.undo('claude')).toBe(true);
    expect(store.project.mixer[0]!.slots.every((s) => s === null)).toBe(true);
    expect(store.project.mixer[3]!.slots.every((s) => s === null)).toBe(true);
  });
});

describe('mixGenreOf (V24-06)', () => {
  it('el género del tema manda, vaya al tempo que vaya', () => {
    expect(mixGenreOf('boombap', 92)).toBe('boombap');
    expect(mixGenreOf('neoperreo', 98)).toBe('reggaeton');
    expect(mixGenreOf('techno', 134)).toBe('generico');
    expect(mixGenreOf('rave', 156)).toBe('generico');
  });

  it('sin género, el tempo; donde caben el dembow y el boom bap no elige ninguno', () => {
    expect(mixGenreOf(null, 76)).toBe('trap'); // trap a mitad de tiempo
    expect(mixGenreOf(null, 64)).toBe('boombap');
    expect(mixGenreOf(null, 140)).toBe('trap');
    for (const bpm of [84, 92, 100, 174]) expect(mixGenreOf(null, bpm), String(bpm)).toBe('generico');
    // Uno que esta versión no conoce, como si no hubiera.
    expect(mixGenreOf('drill', 140)).toBe('trap');
    expect(mixGenreOf('toString', 92)).toBe('generico');
  });
});


describe('resolveMixGenre (auditoría 2026-12-17, hallazgo 4)', () => {
  it('el género del tema manda sobre el tempo', () => {
    expect(resolveMixGenre({ song: 'boombap', bpm: 90 })).toMatchObject({ genre: 'boombap', source: 'tema' });
    expect(resolveMixGenre({ song: 'neoperreo', bpm: 96 }).genre).toBe('reggaeton');
    expect(resolveMixGenre({ song: 'trap', bpm: 140 }).genre).toBe('trap');
  });

  it('techno y rave no se mezclan con el perfil de trap', () => {
    for (const song of ['techno', 'rave']) {
      const r = resolveMixGenre({ song, bpm: song === 'techno' ? 134 : 156 });
      expect(r.genre).toBe('generico');
      expect(r.note).toMatch(/no tiene perfil de mezcla propio/);
    }
  });

  it('sin género, los tempos ambiguos no aplican reggaetón ni trap a ciegas y lo dicen', () => {
    for (const bpm of [84, 90, 94, 100]) {
      const r = resolveMixGenre({ song: null, bpm });
      expect(r.genre).toBe('generico');
      expect(r.note).toMatch(/reggaetón o boom bap/);
    }
    for (const bpm of [134, 140, 156]) {
      const r = resolveMixGenre({ song: null, bpm });
      expect(r.genre).toBe('generico');
      expect(r.note).toMatch(/trap a doble tiempo, techno o rave/);
      expect(r.note).toMatch(/Pasa genre/);
    }
  });

  it('las franjas sin ambigüedad siguen deduciéndose del tempo', () => {
    expect(resolveMixGenre({ song: null, bpm: 64 })).toMatchObject({ genre: 'boombap', source: 'tempo' });
    expect(resolveMixGenre({ song: null, bpm: 76 })).toMatchObject({ genre: 'trap', source: 'tempo' });
  });

  it('advise_mix auto usa el género del beat compuesto y lo dice en la respuesta', async () => {
    const store = new ProjectStore();
    // La batería de boom bap es sampleada: un tono cualquiera por cada muestra.
    const pcm = Float32Array.from({ length: 4410 }, (_, i) => 0.3 * Math.sin(i * 0.05));
    const executor = new ToolExecutor(store, undefined, undefined, undefined, undefined, async (_p, compiled) => ({
      samples: new Map([...neededSampleIds(compiled)].map((id) => [id, { left: pcm, right: pcm, rate: 44100 }])),
      plugins: new Map(),
    }));
    await executor.execute('compose_beat', { genre: 'boombap', seed: 7, bpm: 90, shape: 'loop', loopBars: 2 });
    const { text } = await executor.execute('advise_mix', {});
    expect(text).toContain('criterio boom bap');
    expect(text).toMatch(/Género: criterio boom bap, el género del tema \(boombap\)/);
  });

  it('advise_mix auto a 134 BPM sin beat compuesto dice que el género es desconocido', async () => {
    const store = new ProjectStore();
    const executor = new ToolExecutor(store);
    await executor.execute('set_tempo', { bpm: 134 });
    const patternId = store.project.patternOrder[0]!;
    await executor.execute('add_channel', { kind: 'drums', name: 'Kit', mixerTrack: 1 });
    await executor.execute('set_steps', { patternId, channelId: 'Kit', steps: 'x---x---x---x---' });
    const { text } = await executor.execute('advise_mix', {});
    expect(text).toContain('criterio genérico');
    expect(text).toMatch(/Género: género sin determinar/);
  });
});

describe('advise_mix detecta la voz como el botón «Voz por encima del beat» (hallazgo 9)', () => {
  async function withTracks(names: string[]) {
    const store = new ProjectStore();
    const executor = new ToolExecutor(store);
    const patternId = store.project.patternOrder[0]!;
    await executor.execute('add_channel', { kind: 'drums', name: 'Kit', mixerTrack: 1 });
    await executor.execute('set_steps', { patternId, channelId: 'Kit', steps: 'x---x---x---x---' });
    names.forEach((name, i) => store.dispatch({ type: 'patchMixerTrack', trackIndex: i + 2, patch: { name } }));
    return executor;
  }

  it.each(['Adlibs', 'Coros', 'Acapella', 'Dobles', 'Toma 3'])('«%s» es la voz', async (name) => {
    const executor = await withTracks([name]);
    expect((await executor.execute('advise_mix', { genre: 'trap' })).text).toContain(`voz = mixer 2 "${name}"`);
  });

  it('«Subida» no es el 808; «808s» y «Sub bass» sí', async () => {
    let executor = await withTracks(['Subida']);
    expect((await executor.execute('advise_mix', { genre: 'trap' })).text).not.toContain('808/sub = mixer 2');
    for (const name of ['808s', 'Sub bass', 'Bajo']) {
      executor = await withTracks([name]);
      expect((await executor.execute('advise_mix', { genre: 'trap' })).text).toContain(`808/sub = mixer 2 "${name}"`);
    }
  });
});

describe('advise_mix apply usa adviceCommands, no una copia (hallazgo 10)', () => {
  it('el executor despacha exactamente los comandos de adviceCommands', async () => {
    const store = new ProjectStore();
    const executor = new ToolExecutor(store);
    const patternId = store.project.patternOrder[0]!;
    await executor.execute('add_channel', { kind: 'sub808', name: '808', mixerTrack: 2 });
    await executor.execute('set_notes', { patternId, channelId: '808', notes: [{ start: 0, duration: 4, note: 'F1' }] });
    const seen: unknown[] = [];
    const dispatch = store.dispatch.bind(store);
    store.dispatch = ((cmd, opts) => {
      seen.push(cmd);
      return dispatch(cmd, opts);
    }) as typeof store.dispatch;
    await executor.execute('advise_mix', { apply: true, genre: 'trap' });
    const applied = seen.at(-1) as { type: string; commands?: { type: string }[] };
    expect(applied.type).toBe('batch');
    // Misma forma que adviceCommands: en un efecto que ya estaba se escribe solo lo
    // aconsejado y uno nuevo entra con setEffect; los faders, con patchMixerTrack.
    const types = new Set(applied.commands!.map((c) => c.type));
    for (const t of types) expect(['setEffect', 'setEffectParam', 'patchEffect', 'patchMixerTrack']).toContain(t);
    const src = readFileSync(fileURLToPath(new URL('../src/executor.ts', import.meta.url)), 'utf8');
    const body = src.slice(src.indexOf('private applyAdvice('));
    expect(body.slice(0, body.indexOf('\n  }\n'))).toContain('adviceCommands(advice, { newId })');
  });
});

describe('el consejo sobre un efecto que ya estaba escribe solo lo que aconseja (07 §7.3)', () => {
  const advice = adviseMix(mix({ lufsIntegrated: -18 }), ctx({ master: track(0, 'Master', ['limiter', null, null, null]) }));

  it('el True Peak del limitador y las demás perillas se quedan como estaban', () => {
    const { commands } = adviceCommands(advice, { newId, onlyTracks: [0] });
    const written = commands.flatMap((c) => (c.type === 'setEffectParam' && c.slotIndex === 0 ? [c.key] : []));
    expect(written.sort()).toEqual(['ceiling', 'gain', 'release']);

    const store = new ProjectStore();
    const slot = { id: 'lim', kind: 'limiter' as const, enabled: true, mix: 1, params: { gain: 0, ceiling: -1, release: 0.2, truePeak: 1 } };
    store.dispatch({ type: 'setEffect', trackIndex: 0, slotIndex: 0, slot });
    store.dispatch({ type: 'batch', commands });
    expect(store.project.mixer[0]!.slots[0]!.params).toEqual({ gain: 4, ceiling: CEILING_DB, release: 0.06, truePeak: 1 });
  });

  it('uno nuevo entra entero, con los de fábrica donde el consejo no dice nada', () => {
    const { commands } = adviceCommands(advice, { newId, onlyTracks: [0] });
    const eq = commands.flatMap((c) => (c.type === 'setEffect' && c.slot?.kind === 'eq' ? [c.slot] : []))[0]!;
    expect(eq.params).toEqual({ ...defaultEffectParams('eq'), hpFreq: 28 });
  });
});

describe('advise_mix responde en un solo idioma (hallazgo 20)', () => {
  it('con la interfaz en inglés, el texto para el modelo sigue entero en español; headline sigue a la UI', () => {
    setLocale('en');
    try {
      const a = mix({ bands: { low: -0.2, lowMid: -15, highMid: -21.6, high: -23.3 } });
      const advice = adviseMix(a, ctx({ genre: 'trap' }));
      const text = formatAdvice(advice, a, 'canción');
      expect(text.split('\n')[0]).not.toMatch(/The mix|thing\(s\)|Nothing serious/);
      expect(text.split('\n')[0]).toMatch(/La mezcla está en su sitio|cosa\(s\) que arreglar|Nada grave/);
      expect(advice.headline).toMatch(/The mix|thing\(s\)|Nothing serious/);
    } finally {
      setLocale('es');
    }
  });
});
