import { describe, expect, it } from 'vitest';
import {
  applyCommand,
  createEmptyProject,
  createInputRoute,
  resolveInputRoutes,
  setLocale,
  type Clip,
  type Project,
  type ResolvedInputRoute,
} from '@orbit/core';
import {
  DEFAULT_RECORD_PREFS,
  barLabel,
  describeTakeStart,
  implicitMixerToKeep,
  nextRecordMode,
  nextTakeCaption,
  parseRecordPrefs,
  planNextTake,
  planRecordStart,
  recordingInView,
  resolvePunchRegion,
  resolveRecordTarget,
  snapUp,
  type RecordStartOptions,
} from '../src/state/record-plan';
import { planVocalSetup } from '../src/state/vocal';

function project(): Project {
  return createEmptyProject('Plan');
}

function tracks(p: Project) {
  return Object.values(p.playlistTracks).sort((a, b) => a.order - b.order);
}

function audio(p: Project, id: string, trackId: string, start: number, length: number, extra: Partial<Clip> = {}): Clip {
  const clip: Clip = { id, kind: 'audio', playlistTrackId: trackId, start, length, muted: false, sampleId: `s-${id}`, ...extra };
  p.clips[id] = clip;
  return clip;
}

function opts(p: Project, trackId: string | null, extra: Partial<RecordStartOptions> = {}): RecordStartOptions {
  return {
    mode: 'continuar', trackId, caret: 0, playing: false, loop: null, grid: 'compas',
    prerollBars: 1, timeSig: p.timeSig, ...extra,
  };
}

describe('planRecordStart: modo continuar (el de por defecto)', () => {
  it('pista vacía y caret en 0: empieza en 0, sin sitio para pre-roll', () => {
    const p = project();
    const plan = planRecordStart(p, opts(p, tracks(p)[0]!.id));
    expect(plan).toMatchObject({ start: 0, prerollFrom: 0, stack: false, reason: 'pista-vacia', policy: 'continuar' });
  });

  it('clip 0-7.5 en 4/4: siguiente compás (8) en rejilla compás, 7.5 en libre, 8 en beat', () => {
    const p = project();
    const t = tracks(p)[0]!.id;
    audio(p, 'a', t, 0, 7.5);
    expect(planRecordStart(p, opts(p, t))).toMatchObject({ start: 8, prerollFrom: 4, reason: 'tras-lo-ultimo', afterClipId: 'a' });
    expect(planRecordStart(p, opts(p, t, { grid: 'libre' })).start).toBe(7.5);
    expect(planRecordStart(p, opts(p, t, { grid: 'beat' })).start).toBe(8);
  });

  it('un clip que acaba justo en el compás (con error de coma flotante) se queda en ese compás', () => {
    const p = project();
    const t = tracks(p)[0]!.id;
    audio(p, 'a', t, 0, 8);
    expect(planRecordStart(p, opts(p, t)).start).toBe(8);
    delete p.clips['a'];
    audio(p, 'b', t, 0, 7.9996);
    expect(planRecordStart(p, opts(p, t)).start).toBe(8);
  });

  it('caret en un hueco vacío posterior (12, con clips 0-8 y 16-24): manda el caret', () => {
    const p = project();
    const t = tracks(p)[0]!.id;
    audio(p, 'a', t, 0, 8);
    audio(p, 'b', t, 16, 8);
    expect(planRecordStart(p, opts(p, t, { caret: 12 }))).toMatchObject({ start: 12, reason: 'hueco', stack: false });
  });

  it('caret en 0 con varios clips: tras el ÚLTIMO (24), no tras el primero', () => {
    const p = project();
    const t = tracks(p)[0]!.id;
    audio(p, 'a', t, 0, 8);
    audio(p, 'b', t, 16, 7);
    expect(planRecordStart(p, opts(p, t)).start).toBe(24);
  });

  it('caret dentro de un clip: el siguiente compás tras ESE clip, encadenando si cae en otro', () => {
    const p = project();
    const t = tracks(p)[0]!.id;
    audio(p, 'a', t, 0, 6);
    audio(p, 'b', t, 8, 3);
    audio(p, 'c', t, 20, 4);
    const plan = planRecordStart(p, opts(p, t, { caret: 2 }));
    // 6 → compás 8, que es el inicio de b → tras b (11) → compás 12.
    expect(plan).toMatchObject({ start: 12, reason: 'tras-el-clip', afterClipId: 'b' });
  });

  it('cuenta el final de TODOS los carriles, también los callados', () => {
    const p = project();
    const t = tracks(p)[0]!.id;
    audio(p, 'a', t, 0, 8);
    audio(p, 'b', t, 0, 10, { lane: 1, muted: true });
    expect(planRecordStart(p, opts(p, t)).start).toBe(12);
  });

  it('los patrones de la pista no cuentan como tomas', () => {
    const p = project();
    const t = tracks(p)[0]!.id;
    p.clips['pat'] = { id: 'pat', kind: 'pattern', playlistTrackId: t, start: 0, length: 16, muted: false };
    expect(planRecordStart(p, opts(p, t)).start).toBe(0);
  });

  it.each([
    [{ num: 6, den: 8 }, 3, 6],
    [{ num: 7, den: 8 }, 3.5, 7],
    [{ num: 3, den: 4 }, 3, 6],
  ])('compás %o (%f beats): clip de 4 beats → %f', (timeSig, bar, expected) => {
    const p = project();
    p.timeSig = timeSig;
    const t = tracks(p)[0]!.id;
    audio(p, 'a', t, 0, 4);
    const plan = planRecordStart(p, opts(p, t, { timeSig }));
    expect(plan.start).toBeCloseTo(expected, 9);
    expect(plan.prerollFrom).toBeCloseTo(expected - bar, 9);
  });

  it('el pre-roll no baja de 0: desde el compás 1 from == start (camino de la cuenta del kernel)', () => {
    const p = project();
    const t = tracks(p)[0]!.id;
    audio(p, 'a', t, 0, 2);
    const plan = planRecordStart(p, opts(p, t, { prerollBars: 2 }));
    expect(plan.start).toBe(4);
    expect(plan.prerollFrom).toBe(0);
  });

  it('rodando, en todos los modos manda el beat actual y no hay pre-roll', () => {
    const p = project();
    const t = tracks(p)[0]!.id;
    audio(p, 'a', t, 0, 8);
    for (const mode of ['continuar', 'toma', 'cursor'] as const) {
      const plan = planRecordStart(p, opts(p, t, { mode, playing: true, currentBeat: 5.5 }));
      expect(plan).toMatchObject({ start: 5.5, prerollFrom: 5.5, reason: 'vivo' });
      expect(plan.stack).toBe(mode === 'toma');
      // Pinchar en vivo sobre una toma no la recorta como «continuar».
      expect(plan.policy).toBe(mode === 'toma' ? 'toma' : 'cursor');
    }
  });

  it('con loop, la toma vive en la región (caret fuera → inicio del loop) y cada vuelta es una toma', () => {
    const p = project();
    const t = tracks(p)[0]!.id;
    const plan = planRecordStart(p, opts(p, t, { caret: 32, loop: { start: 8, end: 16 } }));
    expect(plan).toMatchObject({ start: 8, prerollFrom: 4, stack: true, reason: 'loop', policy: 'toma' });
    expect(planRecordStart(p, opts(p, t, { caret: 10, loop: { start: 8, end: 16 } })).start).toBe(10);
  });
});

describe('planRecordStart: modos toma y cursor', () => {
  it('toma: el inicio del último clip, apilando y sin final: la línea vieja no corta la nueva', () => {
    const p = project();
    const t = tracks(p)[0]!.id;
    audio(p, 'a', t, 0, 8);
    audio(p, 'b', t, 16, 8);
    const plan = planRecordStart(p, opts(p, t, { mode: 'toma' }));
    expect(plan).toMatchObject({ start: 16, prerollFrom: 12, stack: true, reason: 'toma', policy: 'toma' });
    expect(plan.punch).toBeNull();
    // Un final marcado a mano sí se respeta.
    const sel = { start: 2, end: 6 };
    expect(planRecordStart(p, opts(p, t, { mode: 'toma', selection: sel }))).toMatchObject({ start: 2, punch: sel });
  });

  it('toma con el caret dentro de un clip: re-graba ESE clip', () => {
    const p = project();
    const t = tracks(p)[0]!.id;
    audio(p, 'a', t, 0, 8);
    audio(p, 'b', t, 16, 8);
    expect(planRecordStart(p, opts(p, t, { mode: 'toma', caret: 3 }))).toMatchObject({ start: 0, punch: null });
  });

  it('toma en una pista vacía: no hay nada que re-grabar, cae en el caret sin apilar', () => {
    const p = project();
    const plan = planRecordStart(p, opts(p, tracks(p)[0]!.id, { mode: 'toma', caret: 4 }));
    expect(plan).toMatchObject({ start: 4, stack: false, punch: null });
  });

  it('«Otra vez»: el mismo inicio en cualquier modo, encima, con pre-roll y sin final', () => {
    const p = project();
    const t = tracks(p)[0]!.id;
    audio(p, 'a', t, 16, 1);
    for (const mode of ['continuar', 'toma', 'cursor'] as const) {
      expect(planRecordStart(p, opts(p, t, { mode, caret: 3, again: 16, selection: { start: 2, end: 6 } })))
        .toMatchObject({ start: 16, prerollFrom: 12, stack: true, policy: 'toma', punch: null, reason: 'otra-vez' });
    }
    // Un loop que no contiene ese beat nunca llegaría a él: manda la región.
    expect(planRecordStart(p, opts(p, t, { again: 16, loop: { start: 0, end: 8 } }))).toMatchObject({ start: 0, reason: 'loop' });
  });

  it('cursor: donde está el caret, con la regla de solapes del 50 %', () => {
    const p = project();
    const t = tracks(p)[0]!.id;
    audio(p, 'a', t, 0, 8);
    expect(planRecordStart(p, opts(p, t, { mode: 'cursor', caret: 6 }))).toMatchObject({ start: 6, prerollFrom: 2, stack: false, policy: 'cursor' });
  });
});

describe('resolvePunchRegion: prioridades', () => {
  it('selección > loop > clip bajo el caret > último clip', () => {
    const p = project();
    const t = tracks(p)[0]!.id;
    audio(p, 'a', t, 0, 8);
    audio(p, 'b', t, 16, 8);
    const sel = { start: 2, end: 6 };
    const loop = { start: 32, end: 40 };
    expect(resolvePunchRegion(p, { trackId: t, caret: 3, loop, selection: sel })).toEqual(sel);
    expect(resolvePunchRegion(p, { trackId: t, caret: 3, loop })).toEqual(loop);
    expect(resolvePunchRegion(p, { trackId: t, caret: 3 })).toEqual({ start: 0, end: 8 });
    expect(resolvePunchRegion(p, { trackId: t, caret: 12 })).toEqual({ start: 16, end: 24 });
    expect(resolvePunchRegion(p, { trackId: null, caret: 12 })).toBeNull();
  });
});

function route(p: Project, index = 0): ResolvedInputRoute {
  return resolveInputRoutes(p)[index]!;
}

function ctx(extra: Partial<Parameters<typeof resolveRecordTarget>[2]> = {}) {
  return {
    arrangementId: '', claimed: new Set<string>(), memory: new Map<string, string>(),
    primary: true, armedCount: 1, vocalPlan: planVocalSetup, ...extra,
  };
}

describe('resolveRecordTarget: una sola pista por entrada, la misma que el botón Voz', () => {
  it('sin rutas declaradas aplica el plan de voz: Pista 1 vacía renombrada a «Voz», en el batch', () => {
    const p = project();
    const target = resolveRecordTarget(p, route(p), ctx({ arrangementId: p.activeArrangementId }));
    expect(target).toMatchObject({ source: 'plan-voz', trackName: 'Voz', exists: true, trackId: tracks(p)[0]!.id });
    for (const cmd of target.commands) applyCommand(p, cmd);
    expect(p.playlistTracks[target.trackId]!.name).toBe('Voz');
    // La entrada queda declarada y enlazada: la siguiente toma ya es «declarada».
    const next = resolveRecordTarget(p, route(p), ctx({ arrangementId: p.activeArrangementId }));
    expect(next).toMatchObject({ source: 'declarada', trackId: target.trackId, commands: [] });
  });

  it('la ruta que materializa la implícita conserva su monitor y su ganancia (quien se oía, se sigue oyendo)', () => {
    const p = project();
    const implicit = resolveInputRoutes(p, { fallback: { mixerTrack: 3, gain: 0.5, monitor: true } })[0]!;
    const target = resolveRecordTarget(p, implicit, ctx({ arrangementId: p.activeArrangementId }));
    for (const cmd of target.commands) applyCommand(p, cmd);
    const routes = Object.values(p.inputRoutes);
    expect(routes).toHaveLength(1);
    expect(routes[0]).toMatchObject({ monitor: true, gain: 0.5, playlistTrackId: target.trackId, armed: true });
  });

  it('nunca una pista con patrones: Pista 1 con la batería en los compases 1-4 no recibe la toma', () => {
    const p = project();
    const [drums] = tracks(p);
    p.clips['pat'] = { id: 'pat', kind: 'pattern', playlistTrackId: drums!.id, start: 0, length: 16, muted: false };
    applyCommand(p, { type: 'addInputRoute', route: createInputRoute(0) });
    const target = resolveRecordTarget(p, route(p), ctx({ arrangementId: p.activeArrangementId }));
    expect(target.trackId).not.toBe(drums!.id);
    expect(target.source).toBe('libre');
    expect(target.trackName).toBe('Entrada 1');
  });

  it('en un proyecto nacido en inglés la toma entra en una «Track N» vacía, no en una pista nueva', () => {
    setLocale('en');
    const p = project();
    setLocale('es');
    applyCommand(p, { type: 'addInputRoute', route: createInputRoute(0) });
    const target = resolveRecordTarget(p, route(p), ctx({ arrangementId: p.activeArrangementId }));
    expect(target).toMatchObject({ source: 'libre', trackId: tracks(p)[0]!.id });
  });

  it('dos tomas en tramos separados caen en la misma pista (memoria, sin solape)', () => {
    const p = project();
    applyCommand(p, { type: 'addInputRoute', route: createInputRoute(0, undefined, 'Guitarra') });
    applyCommand(p, { type: 'addInputRoute', route: createInputRoute(4, undefined, 'Bajo') });
    const r = route(p);
    const first = resolveRecordTarget(p, r, ctx({ arrangementId: p.activeArrangementId, armedCount: 2 }));
    const memory = new Map([[r.routeId!, first.trackId]]);
    for (const cmd of first.commands.filter((c) => c.type !== 'patchInputRoute')) applyCommand(p, cmd);
    audio(p, 'toma1', first.trackId, 0, 8);
    const second = resolveRecordTarget(p, r, ctx({ arrangementId: p.activeArrangementId, armedCount: 2, memory }));
    expect(second).toMatchObject({ trackId: first.trackId, source: 'memoria' });
  });

  it('la ruta declarada gana, aunque su pista tenga patrones', () => {
    const p = project();
    const [drums] = tracks(p);
    p.clips['pat'] = { id: 'pat', kind: 'pattern', playlistTrackId: drums!.id, start: 0, length: 16, muted: false };
    const declared = createInputRoute(0);
    declared.playlistTrackId = drums!.id;
    applyCommand(p, { type: 'addInputRoute', route: declared });
    expect(resolveRecordTarget(p, route(p), ctx({ arrangementId: p.activeArrangementId }))).toMatchObject({
      trackId: drums!.id, source: 'declarada', commands: [],
    });
  });

  it('dos entradas a la vez nunca comparten pista, y ninguna se llama «Grabaciones»', () => {
    const p = project();
    applyCommand(p, { type: 'addInputRoute', route: createInputRoute(0) });
    applyCommand(p, { type: 'addInputRoute', route: createInputRoute(4) });
    const claimed = new Set<string>();
    const a = resolveRecordTarget(p, route(p, 0), ctx({ arrangementId: p.activeArrangementId, armedCount: 2, claimed }));
    claimed.add(a.trackId);
    const b = resolveRecordTarget(p, route(p, 1), ctx({ arrangementId: p.activeArrangementId, armedCount: 2, claimed, primary: false }));
    expect(a.trackId).not.toBe(b.trackId);
    expect([a.trackName, b.trackName]).toEqual(['Entrada 1', 'Entrada 5']);
  });

  it('la pista «Voz» existente atrae a la única entrada armada', () => {
    const p = project();
    const voz = tracks(p)[3]!;
    voz.name = 'Voz';
    applyCommand(p, { type: 'addInputRoute', route: createInputRoute(0) });
    expect(resolveRecordTarget(p, route(p), ctx({ arrangementId: p.activeArrangementId }))).toMatchObject({
      trackId: voz.id, source: 'voz',
    });
  });

  it('al reabrir, la entrada principal vuelve a la pista que ya tiene tomas grabadas', () => {
    const p = project();
    const t = tracks(p)[5]!;
    t.name = 'Mis voces';
    p.samples['s-old'] = { id: 's-old', name: 'Toma 10.00.00', path: 'recording:Toma.wav', hash: 'h', duration: 4 };
    audio(p, 'old', t.id, 0, 8, { sampleId: 's-old' });
    applyCommand(p, { type: 'addInputRoute', route: createInputRoute(0, undefined, 'Guitarra') });
    applyCommand(p, { type: 'addInputRoute', route: createInputRoute(4, undefined, 'Bajo') });
    expect(resolveRecordTarget(p, route(p), ctx({ arrangementId: p.activeArrangementId, armedCount: 2 }))).toMatchObject({
      trackId: t.id, source: 'tomas',
    });
  });

  it('sin pistas de fábrica libres crea una con el nombre de la entrada, enlazada en el batch', () => {
    const p = project();
    for (const t of tracks(p)) t.name = `Mía ${t.order}`;
    applyCommand(p, { type: 'addInputRoute', route: createInputRoute(2, undefined, 'Coros') });
    const target = resolveRecordTarget(p, route(p), ctx({ arrangementId: p.activeArrangementId, armedCount: 2 }));
    expect(target).toMatchObject({ source: 'nueva', exists: false, trackName: 'Coros' });
    expect(target.commands.map((c) => c.type)).toEqual(['addPlaylistTrack', 'patchInputRoute']);
  });
});

describe('planNextTake: la marca y el arranque usan la misma decisión', () => {
  it('tras grabar una línea en «Voz» y Stop (caret 0), la próxima cae en el compás siguiente de esa pista', () => {
    const p = project();
    const setup = planVocalSetup(p);
    for (const cmd of setup.commands) applyCommand(p, cmd);
    audio(p, 'linea1', setup.trackId, 0, 7.2);
    const routes = resolveInputRoutes(p);
    const next = planNextTake({
      project: p,
      armed: routes.map((r, index) => ({ index, route: r })),
      memory: new Map(),
      vocalPlan: planVocalSetup,
      prefs: DEFAULT_RECORD_PREFS,
      caret: 0,
      playing: false,
    })!;
    expect(next.target.trackId).toBe(setup.trackId);
    expect(next).toMatchObject({ start: 8, prerollFrom: 4, stack: false, mode: 'continuar' });
    expect(next.label).toBe('Próxima toma · compás 3');
  });

  it('sin entradas armadas no hay próxima toma', () => {
    const p = project();
    expect(planNextTake({
      project: p, armed: [], memory: new Map(), vocalPlan: planVocalSetup, prefs: DEFAULT_RECORD_PREFS, caret: 0, playing: false,
    })).toBeNull();
  });
});

describe('textos y preferencias', () => {
  it('snapUp y barLabel cuentan como el músico', () => {
    const sig = { num: 4, den: 4 };
    expect(snapUp(8.01, 'compas', sig)).toBe(12);
    expect(snapUp(8.01, 'beat', sig)).toBe(9);
    expect(snapUp(8.01, 'libre', sig)).toBe(8.01);
    expect(barLabel(32, sig)).toBe('compás 9');
    expect(barLabel(34, sig)).toBe('compás 9, beat 3');
  });

  it('describeTakeStart nombra la toma de la que va detrás, y calla si la toma entra en el caret', () => {
    const p = project();
    const t = tracks(p)[0]!.id;
    p.samples['s-a'] = { id: 's-a', name: 'Toma 14.03.22', path: 'recording:x.wav', hash: 'h', duration: 4 };
    audio(p, 'a', t, 0, 30, { sampleId: 's-a' });
    const plan = planRecordStart(p, opts(p, t));
    expect(describeTakeStart(p, plan, 0)).toBe('Toma en compás 9, tras «Toma 14.03.22».');
    expect(describeTakeStart(p, { ...plan, start: 0 }, 0)).toBeNull();
  });

  it('parseRecordPrefs solo devuelve lo válido (y nada si no hay nada)', () => {
    expect(parseRecordPrefs(undefined)).toEqual({});
    expect(parseRecordPrefs({ mode: 'raro', grid: 'beat', countInBars: 7, clickInCountIn: 'sí', trimSilence: false })).toEqual({
      grid: 'beat', countInBars: 2, trimSilence: false,
    });
    expect(parseRecordPrefs({ mode: 'toma', countInBars: -1, clickInCountIn: false })).toEqual({
      mode: 'toma', countInBars: 0, clickInCountIn: false,
    });
  });

  it('el ciclo de modos recorre los tres y vuelve', () => {
    expect(nextRecordMode('continuar')).toBe('toma');
    expect(nextRecordMode('toma')).toBe('cursor');
    expect(nextRecordMode('cursor')).toBe('continuar');
    expect(DEFAULT_RECORD_PREFS.mode).toBe('continuar');
  });
});

describe('tanda 2: el caso de Pausa, el canal del monitor y la línea del botón', () => {
  it('caret después de TODO lo de la pista (Pausa a 7,3 con la línea 0-7): siguiente compás, no el caret', () => {
    const p = project();
    const t = tracks(p)[0]!.id;
    audio(p, 'a', t, 0, 7);
    const plan = planRecordStart(p, opts(p, t, { caret: 7.3 }));
    expect(plan).toMatchObject({ start: 8, prerollFrom: 4, reason: 'tras-el-cursor', stack: false, policy: 'continuar' });
    // Con rejilla libre manda el caret tal cual; con beat, el siguiente beat.
    expect(planRecordStart(p, opts(p, t, { caret: 7.3, grid: 'libre' })).start).toBeCloseTo(7.3, 9);
    expect(planRecordStart(p, opts(p, t, { caret: 7.3, grid: 'beat' })).start).toBe(8);
    // Lejos del final también redondea, desde el caret (no desde el clip).
    expect(planRecordStart(p, opts(p, t, { caret: 21 })).start).toBe(24);
    // Y un caret que ya está en el compás no se mueve.
    expect(planRecordStart(p, opts(p, t, { caret: 12 })).start).toBe(12);
  });

  it('el hueco ENTRE dos clips sigue mandando el caret, sin redondear', () => {
    const p = project();
    const t = tracks(p)[0]!.id;
    audio(p, 'a', t, 0, 8);
    audio(p, 'b', t, 16, 8);
    expect(planRecordStart(p, opts(p, t, { caret: 12.5 }))).toMatchObject({ start: 12.5, reason: 'hueco' });
  });

  it('describeTakeStart explica el redondeo tras Pausa', () => {
    const p = project();
    const t = tracks(p)[0]!.id;
    audio(p, 'a', t, 0, 7);
    const plan = planRecordStart(p, opts(p, t, { caret: 7.3 }));
    expect(describeTakeStart(p, plan, 7.3)).toBe('Toma en compás 3, el siguiente borde de rejilla tras el cursor.');
  });

  it('implícita con el monitor encendido: la voz se queda en SU canal de mixer, no se muda al «Voz»', () => {
    const p = project();
    p.mixer[2]!.name = 'Voz';
    const implicit = resolveInputRoutes(p, { fallback: { mixerTrack: 5, gain: 1, monitor: true } })[0]!;
    expect(implicitMixerToKeep(p, implicit)).toBe(5);
    const target = resolveRecordTarget(p, implicit, ctx({ arrangementId: p.activeArrangementId }));
    for (const cmd of target.commands) applyCommand(p, cmd);
    const created = Object.values(p.inputRoutes)[0]!;
    expect(created.mixerTrack).toBe(5);
    expect(p.playlistTracks[target.trackId]!.mixerTrack).toBe(5);
  });

  it('implícita sin monitor ni cadena: el canal 1 de fábrica no es una elección, va al canal «Voz»', () => {
    const p = project();
    p.mixer[2]!.name = 'Voz';
    const implicit = resolveInputRoutes(p, { fallback: { mixerTrack: 1, gain: 1, monitor: false } })[0]!;
    expect(implicitMixerToKeep(p, implicit)).toBeUndefined();
    const target = resolveRecordTarget(p, implicit, ctx({ arrangementId: p.activeArrangementId }));
    for (const cmd of target.commands) applyCommand(p, cmd);
    expect(Object.values(p.inputRoutes)[0]!.mixerTrack).toBe(2);
  });

  it('implícita sin monitor pero con efectos en su canal: también se respeta', () => {
    const p = project();
    const implicit = resolveInputRoutes(p, { fallback: { mixerTrack: 4, gain: 1, monitor: false } })[0]!;
    expect(implicitMixerToKeep(p, implicit)).toBeUndefined();
    p.mixer[4]!.slots[0] = { id: 'fx', type: 'reverb', enabled: true, params: {} } as never;
    expect(implicitMixerToKeep(p, implicit)).toBe(4);
    // Un índice que el mixer no tiene no se respeta: caería en el vacío.
    const ghost = resolveInputRoutes(p, { fallback: { mixerTrack: 999, gain: 1, monitor: true } })[0]!;
    expect(implicitMixerToKeep(p, ghost)).toBeUndefined();
  });

  it('nextTakeCaption: «Próxima toma · compás 9 · Voz», en vivo, pista nueva y sin entrada', () => {
    const p = project();
    for (const cmd of planVocalSetup(p).commands) applyCommand(p, cmd);
    const voz = tracks(p).find((t) => t.name === 'Voz')!;
    audio(p, 'a', voz.id, 0, 32);
    const declared = route(p);
    const base = { project: p, armed: [{ index: 0, route: declared }], memory: new Map(), vocalPlan: planVocalSetup, prefs: DEFAULT_RECORD_PREFS };
    const plan = planNextTake({ ...base, caret: 0, playing: false })!;
    expect(nextTakeCaption(plan)).toBe(`Próxima toma · compás 9 · ${plan.target.trackName}`);
    const live = planNextTake({ ...base, caret: 0, playing: true, currentBeat: 3 })!;
    expect(nextTakeCaption(live)).toBe(`Graba en vivo · ${live.target.trackName}`);
    expect(nextTakeCaption({ ...plan, target: { ...plan.target, exists: false, trackName: 'Voz' } })).toBe('Próxima toma · compás 9 · Voz (nueva)');
    expect(nextTakeCaption(null)).toBe('Sin entrada armada');
    // En «Nueva toma encima» el texto lo dice: compás 1 aquí no es un fallo.
    const encima = planNextTake({ ...base, caret: 0, playing: false, prefs: { ...DEFAULT_RECORD_PREFS, mode: 'toma' } })!;
    expect(encima.stack).toBe(true);
    expect(nextTakeCaption(encima)).toMatch(/^Toma encima · compás \d+ · /);
  });
});

describe('C-30: la próxima toma solo con intención de grabar', () => {
  const idle = { listening: false, phase: 'idle' as const };

  it('un proyecto de beat, sin voz ni nada armado, no la enseña', () => {
    expect(recordingInView(project(), idle)).toBe(false);
  });

  it('una pista de voz en el arreglo activo, sí (también «Vocals» o «Ad-libs»)', () => {
    for (const name of ['Voz', 'voz 2', 'Vocals', 'Ad-libs', 'Dobles']) {
      const p = project();
      tracks(p)[0]!.name = name;
      expect(recordingInView(p, idle), name).toBe(true);
    }
    const p = project();
    tracks(p)[0]!.name = 'Vozarrón';
    expect(recordingInView(p, idle)).toBe(false);
  });

  it('una entrada armada a mano, el micro abierto o una toma en marcha, sí', () => {
    const p = project();
    const route = createInputRoute(0, 1, 'Micro');
    route.armed = true;
    p.inputRoutes = { [route.id]: route };
    expect(recordingInView(p, idle)).toBe(true);
    expect(recordingInView(project(), { listening: true, phase: 'idle' })).toBe(true);
    expect(recordingInView(project(), { listening: false, phase: 'countin' })).toBe(true);
  });
});

describe('C-14: la próxima toma nombra la pista de fábrica en el idioma de la interfaz', () => {
  it('nextTakeCaption pasa el nombre por localizedDefaultName', async () => {
    const { readSource } = await import('./read-source');
    expect(readSource('state/record-plan.ts')).toContain('const name = localizedDefaultName(plan.target.trackName);');
  });
});
