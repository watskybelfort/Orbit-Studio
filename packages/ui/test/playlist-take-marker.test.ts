/**
 * La Playlist antes de grabar: la marca de la próxima toma, el punto de armado
 * de la cabecera y la selección que se le pasa al grabador. Lo puro va por
 * `editors/playlist/take-marker.ts`; el cableado del canvas, leyendo el fuente.
 */
import { describe, expect, it } from 'vitest';
import {
  applyCommand,
  createEmptyProject,
  createInputRoute,
  resolveInputRoutes,
  type Clip,
  type Project,
} from '@orbit/core';
import { DEFAULT_RECORD_PREFS, planNextTake, type NextTake } from '../src/state/record-plan';
import { planVocalSetup } from '../src/state/vocal';
import {
  armState,
  armTrackCommands,
  nextTakeMarker,
  selectionSpan,
} from '../src/editors/playlist/take-marker';
import { readSource } from './read-source';

function tracks(p: Project) {
  return Object.values(p.playlistTracks).sort((a, b) => a.order - b.order);
}

function audio(p: Project, id: string, trackId: string, start: number, length: number): Clip {
  const clip: Clip = { id, kind: 'audio', playlistTrackId: trackId, start, length, muted: false, sampleId: `s-${id}` };
  p.clips[id] = clip;
  return clip;
}

/** Una pista «Voz» con su ruta declarada y una línea grabada 0-8. */
function voiceProject(): Project {
  const p = createEmptyProject('Marca');
  for (const cmd of planVocalSetup(p).commands) applyCommand(p, cmd);
  const voz = tracks(p).find((t) => t.name === 'Voz')!;
  audio(p, 'linea1', voz.id, 0, 7.5);
  return p;
}

function plan(p: Project, extra: Partial<Parameters<typeof planNextTake>[0]> = {}): NextTake {
  const routes = resolveInputRoutes(p);
  return planNextTake({
    project: p,
    armed: routes.map((route, index) => ({ index, route })).filter((r) => r.route.armed),
    memory: new Map(),
    vocalPlan: planVocalSetup,
    prefs: DEFAULT_RECORD_PREFS,
    caret: 0,
    playing: false,
    ...extra,
  })!;
}

describe('nextTakeMarker: la marca fantasma sale del MISMO plan que startRecording', () => {
  it('tras la línea 1: línea en el compás 3, pre-roll de un compás, en la fila de «Voz»', () => {
    const p = voiceProject();
    const voz = tracks(p).find((t) => t.name === 'Voz')!;
    const mark = nextTakeMarker(plan(p), { playing: false, idle: true });
    expect(mark).toEqual({ trackId: voz.id, start: 8, prerollFrom: 4, punch: null, label: 'Próxima toma · compás 3' });
  });

  it('rodando, grabando, o con la pista aún por nacer, no hay marca', () => {
    const p = voiceProject();
    const next = plan(p);
    expect(nextTakeMarker(next, { playing: true, idle: true })).toBeNull();
    expect(nextTakeMarker(next, { playing: false, idle: false })).toBeNull();
    expect(nextTakeMarker({ ...next, target: { ...next.target, exists: false } }, { playing: false, idle: true })).toBeNull();
    expect(nextTakeMarker(null, { playing: false, idle: true })).toBeNull();
  });

  it('modo toma con selección: la región es la selección y la línea su inicio', () => {
    const p = voiceProject();
    const selection = selectionSpan([{ start: 16, length: 4 }, { start: 18, length: 6 }]);
    expect(selection).toEqual({ start: 16, end: 24 });
    const mark = nextTakeMarker(plan(p, { prefs: { ...DEFAULT_RECORD_PREFS, mode: 'toma' }, selection }), { playing: false, idle: true });
    expect(mark).toMatchObject({ start: 16, prerollFrom: 12, punch: { start: 16, end: 24 } });
    expect(selectionSpan([])).toBeNull();
  });
});

describe('punto de armado de la cabecera', () => {
  it('destino donde cae la próxima toma; armada donde apunta otra entrada; libre en el resto', () => {
    const p = voiceProject();
    const [voz, other, third] = [tracks(p).find((t) => t.name === 'Voz')!, ...tracks(p).filter((t) => t.name !== 'Voz')];
    const guitar = createInputRoute(2, undefined, 'Guitarra');
    guitar.playlistTrackId = other!.id;
    applyCommand(p, { type: 'addInputRoute', route: guitar });
    const routes = resolveInputRoutes(p);
    const next = plan(p);
    expect(armState(voz.id, next, routes)).toBe('destino');
    expect(armState(other!.id, next, routes)).toBe('armada');
    expect(armState(third!.id, next, routes)).toBe('libre');
  });

  it('pulsarlo en otra pista enlaza la entrada principal ahí (un comando) y la marca la sigue', () => {
    const p = voiceProject();
    const target = tracks(p).find((t) => t.name !== 'Voz')!;
    const commands = armTrackCommands(p, target.id, resolveInputRoutes(p));
    expect(commands).toHaveLength(1);
    expect(commands[0]).toMatchObject({ type: 'patchInputRoute', patch: { playlistTrackId: target.id } });
    for (const cmd of commands) applyCommand(p, cmd);
    expect(plan(p).target).toMatchObject({ trackId: target.id, source: 'declarada' });
    // Ya armada ahí: nada que despachar.
    expect(armTrackCommands(p, target.id, resolveInputRoutes(p))).toEqual([]);
  });

  it('sin enrutado declarado hace explícita la implícita tal cual (canales, canal de mixer, monitor) y la enlaza', () => {
    const p = createEmptyProject('Implícita');
    const target = tracks(p)[2]!;
    const routes = resolveInputRoutes(p, { fallback: { mixerTrack: 3, gain: 0.7, monitor: true } });
    const commands = armTrackCommands(p, target.id, routes);
    expect(commands).toHaveLength(1);
    for (const cmd of commands) applyCommand(p, cmd);
    const [route] = Object.values(p.inputRoutes);
    expect(route).toMatchObject({ channel: 0, channelRight: 1, mixerTrack: 3, gain: 0.7, monitor: true, armed: true, playlistTrackId: target.id });
  });
});

describe('Playlist.tsx: lo que dibuja y lo que publica', () => {
  const src = readSource('editors/playlist/Playlist.tsx');

  it('pinta la marca con la paleta --pl-rec-* (regla 4) desde nextTakePlan', () => {
    expect(src).toContain("col('--pl-rec-preroll')");
    expect(src).toContain("col('--pl-rec-ghost')");
    expect(src).toContain("col('--pl-rec-punch')");
    expect(src).toMatch(/recPhase === 'idle' && !playing \? nextTakePlan\(\) : null/);
    const css = readSource('editors/playlist/playlist.css');
    // Los tres temas declaran los tokens, con valores literales.
    expect(css.match(/--pl-rec-ghost: rgba\(/g)).toHaveLength(3);
    expect(css.match(/--pl-rec-preroll: rgba\(/g)).toHaveLength(3);
    expect(css).not.toMatch(/--pl-rec-[a-z]+: var\(/);
  });

  it('la selección va al store del grabador (la misma que usará startRecording)', () => {
    expect(src).toContain('setRecordSelection(recordRegion);');
    expect(src).toContain('useEffect(() => () => setRecordSelection(null), []);');
  });

  it('el punto de armado despacha UN batch por el bus', () => {
    expect(src).toMatch(/const commands = armTrackCommands\(project, trackId, currentInputRoutes\(\)\);[\s\S]{0,400}store\.dispatch\(\{ type: 'batch', label, commands \}, \{ label \}\);/);
  });

  it('la insignia de tomas ya no depende de que la pista mida 52 px', () => {
    expect(src).not.toContain('track.height >= 52');
    expect(src).toContain('takeBadgeText(lanes, track.height)');
    expect(src).not.toMatch(/`T\$\{take/);
    expect(src).toContain('takeLaneLabel(take.lane, take.total, c.muted)');
  });

  it('zoom, rejilla y scroll salen de editor-view-prefs y vuelven ahí', () => {
    expect(src).toContain("useState(() => getViewPrefs().playlist.zoom)");
    expect(src).toContain("setEditorView('playlist', { zoom, snapIdx });");
    expect(src).toContain("setProjectScroll(project.id, 'playlist', { x: scrollX, y: scrollY });");
  });
});
