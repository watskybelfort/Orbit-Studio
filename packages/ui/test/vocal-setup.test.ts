import { describe, expect, it } from 'vitest';
import {
  applyCommand,
  createChannel,
  createEmptyProject,
  createInputRoute,
  createPlaylistTrack,
  setLocale,
  type Project,
} from '@orbit/core';
import { planVocalSetup, VOCAL_TRACK_NAME } from '../src/state/vocal';
import { resolveRecordTarget } from '../src/state/record-plan';
import { recordAutotuneState, recordAutotuneTarget, recordAutotuneToggleCommand, sharedTrackNote } from '../src/state/record-autotune';
import { resolveInputRoutes } from '@orbit/core';

function apply(project: Project, plan: ReturnType<typeof planVocalSetup>): void {
  for (const command of plan.commands) applyCommand(project, command);
}

describe('preparar pista de voz', () => {
  it('en un proyecto vacío usa la primera pista (a la vista), con ruta armada y canal de mixer libre', () => {
    const project = createEmptyProject('Voz');
    const first = Object.values(project.playlistTracks).sort((a, b) => a.order - b.order)[0]!;
    const tracksBefore = Object.keys(project.playlistTracks).length;
    const plan = planVocalSetup(project);
    // Antes creaba una pista nueva AL FINAL (la novena, fuera de la vista) y se
    // grababa sin ver dónde caía la toma. Ahora es la «Pista 1» vacía.
    expect(plan.trackCreated).toBe(false);
    expect(plan.trackRenamed).toBe(true);
    expect(plan.trackId).toBe(first.id);
    expect(plan.routeCreated).toBe(true);
    expect(plan.commands[0]?.type).toBe('addInputRoute');

    apply(project, plan);
    expect(Object.keys(project.playlistTracks)).toHaveLength(tracksBefore);
    const track = project.playlistTracks[plan.trackId]!;
    const route = project.inputRoutes[plan.routeId]!;
    expect(track.name).toBe(VOCAL_TRACK_NAME);
    expect(track.arrangementId).toBe(project.activeArrangementId);
    expect(route.name).toBe(VOCAL_TRACK_NAME);
    expect(route.armed).toBe(true);
    expect(route.playlistTrackId).toBe(track.id);
    expect(route.mixerTrack).toBe(track.mixerTrack);
    expect(track.mixerTrack).toBeGreaterThan(0);
    expect(project.mixer[track.mixerTrack!]).toBeDefined();
  });

  it('en un proyecto nacido en inglés también usa la primera pista vacía («Track 1»)', () => {
    setLocale('en');
    const project = createEmptyProject('Voz');
    setLocale('es');
    const first = Object.values(project.playlistTracks).sort((a, b) => a.order - b.order)[0]!;
    const plan = planVocalSetup(project);
    expect(plan.trackCreated).toBe(false);
    expect(plan.trackId).toBe(first.id);
  });

  it('es idempotente: la segunda vez no despacha nada', () => {
    const project = createEmptyProject('Voz');
    apply(project, planVocalSetup(project));

    const again = planVocalSetup(project);
    expect(again.commands).toEqual([]);
    expect(again.trackCreated).toBe(false);
    expect(again.routeCreated).toBe(false);
  });

  it('salta las pistas con algo o con nombre propio, y si no queda ninguna de fábrica vacía crea una al final', () => {
    const project = createEmptyProject('Voz');
    const ordered = Object.values(project.playlistTracks).sort((a, b) => a.order - b.order);
    // La 1 tiene un clip, la 2 la nombró el usuario: la voz va a la 3.
    project.clips['c1'] = { id: 'c1', kind: 'pattern', playlistTrackId: ordered[0]!.id, start: 0, length: 4, muted: false };
    ordered[1]!.name = 'Beat';
    expect(planVocalSetup(project).trackId).toBe(ordered[2]!.id);

    // Todas ocupadas o con nombre propio: se crea al final, como antes.
    for (const t of ordered) t.name = `Mía ${t.order}`;
    const plan = planVocalSetup(project);
    expect(plan.trackCreated).toBe(true);
    expect(plan.trackRenamed).toBe(false);
  });

  it('reutiliza una pista «Voz» que ya existe y no crea otra', () => {
    const project = createEmptyProject('Voz');
    const track = createPlaylistTrack(project.activeArrangementId, 8, '  voz  ');
    track.mixerTrack = 7;
    applyCommand(project, { type: 'addPlaylistTrack', track });

    const plan = planVocalSetup(project);
    expect(plan.trackId).toBe(track.id);
    expect(plan.trackCreated).toBe(false);
    expect(plan.commands.some((c) => c.type === 'addPlaylistTrack')).toBe(false);
  });

  it('con una guitarra armada crea su propia entrada de voz, no secuestra la guitarra', () => {
    const project = createEmptyProject('Voz');
    const route = createInputRoute(4, undefined, 'Guitarra DI');
    applyCommand(project, { type: 'addInputRoute', route });

    const plan = planVocalSetup(project);
    expect(plan.routeCreated).toBe(true);
    expect(plan.routeId).not.toBe(route.id);
    apply(project, plan);
    expect(route.name).toBe('Guitarra DI');
    expect(route.playlistTrackId).toBeUndefined();
    expect(project.inputRoutes[plan.routeId]!.name).toBe(VOCAL_TRACK_NAME);
    expect(project.inputRoutes[plan.routeId]!.playlistTrackId).toBe(plan.trackId);
  });

  it('reutiliza la entrada genérica del aparato (canal 0, «Entrada 1»)', () => {
    const project = createEmptyProject('Voz');
    const route = createInputRoute(0, undefined, 'Entrada 1');
    applyCommand(project, { type: 'addInputRoute', route });

    const plan = planVocalSetup(project);
    expect(plan.routeId).toBe(route.id);
    expect(plan.routeCreated).toBe(false);
    expect(plan.commands.some((c) => c.type === 'addInputRoute')).toBe(false);
  });

  it('prefiere el canal de mixer llamado Voz si ya hay uno', () => {
    const project = createEmptyProject('Voz');
    project.mixer[4]!.name = 'Voz';
    const plan = planVocalSetup(project);
    apply(project, plan);
    expect(project.playlistTracks[plan.trackId]!.mixerTrack).toBe(4);
    expect(project.inputRoutes[plan.routeId]!.mixerTrack).toBe(4);
  });

  it('enlaza la ruta a la pista vocal aunque estuviera apuntando a otra', () => {
    const project = createEmptyProject('Voz');
    const other = createPlaylistTrack(project.activeArrangementId, 8, 'Beats');
    applyCommand(project, { type: 'addPlaylistTrack', track: other });
    const route = createInputRoute(0, undefined, 'Entrada 1');
    route.playlistTrackId = other.id;
    applyCommand(project, { type: 'addInputRoute', route });

    const plan = planVocalSetup(project);
    apply(project, plan);
    expect(project.inputRoutes[route.id]!.playlistTrackId).toBe(plan.trackId);
    expect(project.inputRoutes[route.id]!.playlistTrackId).not.toBe(other.id);
  });
});

describe('Rec sin rutas declaradas converge con el botón Voz', () => {
  it('el Rec genérico cae en la misma pista que prepararía Voz, con su nombre', () => {
    const project = createEmptyProject('Voz');
    const plan = planVocalSetup(project);
    expect(plan.trackName).toBe(VOCAL_TRACK_NAME);
    const [implicit] = resolveInputRoutes(project);
    const target = resolveRecordTarget(project, implicit!, {
      arrangementId: project.activeArrangementId,
      claimed: new Set(),
      memory: new Map(),
      primary: true,
      armedCount: 1,
      vocalPlan: planVocalSetup,
    });
    expect(target.trackId).toBe(plan.trackId);
    expect(target.trackName).toBe(VOCAL_TRACK_NAME);
    // Los mismos comandos que el botón Voz, para despacharlos en el batch de la toma.
    expect(target.commands.map((c) => c.type)).toEqual(plan.commands.map((c) => c.type));
  });

  it('después de pulsar Voz, el Rec genérico va a esa misma pista (ruta declarada)', () => {
    const project = createEmptyProject('Voz');
    const plan = planVocalSetup(project);
    apply(project, plan);
    const [route] = resolveInputRoutes(project);
    const target = resolveRecordTarget(project, route!, {
      arrangementId: project.activeArrangementId,
      claimed: new Set(),
      memory: new Map(),
      primary: true,
      armedCount: 1,
      vocalPlan: planVocalSetup,
    });
    expect(target).toMatchObject({ trackId: plan.trackId, source: 'declarada', commands: [] });
  });
});

/**
 * N-01 (regresión de la ronda 2 del crítico): tras «Nuevo beat» el kit queda
 * en los inserts 1–5 con el kick en el 1, y la voz grabada caía en el 1: voz y
 * bombo compartían insert y el mixer renombraba la tira del kick.
 */
describe('la voz no comparte insert con el beat (N-01)', () => {
  const KIT = ['Kick Trap 01', 'Clap Trap 01', 'Hat Trap 01', 'Open Hat 01', '808 Trap 01'];

  /** El proyecto como lo deja «Nuevo beat»: un canal por pieza, cada uno en su insert. */
  function newBeat(): Project {
    const project = createEmptyProject('Beat');
    KIT.forEach((name, i) => {
      const channel = createChannel('sampler', i, name);
      channel.mixerTrack = i + 1;
      applyCommand(project, { type: 'addChannel', channel });
      applyCommand(project, { type: 'patchMixerTrack', trackIndex: i + 1, patch: { name } });
    });
    return project;
  }

  const ctx = (project: Project) => ({
    arrangementId: project.activeArrangementId,
    claimed: new Set<string>(),
    memory: new Map<string, string>(),
    primary: true,
    armedCount: 1,
    vocalPlan: planVocalSetup,
  });

  it('«Preparar pista de voz» lleva la voz al primer insert libre (el 6)', () => {
    const project = newBeat();
    const plan = planVocalSetup(project);
    apply(project, plan);
    expect(project.playlistTracks[plan.trackId]!.mixerTrack).toBe(6);
    expect(project.inputRoutes[plan.routeId]!.mixerTrack).toBe(6);
    expect(project.mixer[1]!.name).toBe('Kick Trap 01');
  });

  it('Rec con la entrada implícita y el monitor encendido por el canal 1 tampoco se queda en el del kick', () => {
    for (const monitor of [false, true]) {
      const project = newBeat();
      const [implicit] = resolveInputRoutes(project, { fallback: { mixerTrack: 1, gain: 1, monitor } });
      const target = resolveRecordTarget(project, implicit!, ctx(project));
      for (const command of target.commands) applyCommand(project, command);
      expect(project.playlistTracks[target.trackId]!.mixerTrack, `monitor ${monitor}`).toBe(6);
      expect(Object.values(project.inputRoutes)[0]!.mixerTrack, `monitor ${monitor}`).toBe(6);
    }
  });

  it('la «Entrada 1» genérica que ya entraba por el 1 se muda a un insert libre', () => {
    const project = newBeat();
    const route = createInputRoute(0, undefined, 'Entrada 1');
    route.mixerTrack = 1;
    applyCommand(project, { type: 'addInputRoute', route });
    const plan = planVocalSetup(project);
    expect(plan.routeId).toBe(route.id);
    apply(project, plan);
    expect(project.inputRoutes[route.id]!.mixerTrack).toBe(6);
  });

  it('salta los inserts libres de nombre pero que reciben algo, y siguen al siguiente', () => {
    const project = newBeat();
    // El 6 recibe un envío del 2: no está libre aunque se llame de fábrica.
    project.mixer[2]!.sends.push({ target: 6, level: 0.5 } as never);
    const plan = planVocalSetup(project);
    apply(project, plan);
    expect(project.playlistTracks[plan.trackId]!.mixerTrack).toBe(7);
  });

  it('«Grabar con autotune» antes de preparar la voz: voz y Autotune al 6, el insert 1 intacto, un solo undo', () => {
    const project = newBeat();
    const kickBefore = JSON.stringify(project.mixer[1]);
    const [implicit] = resolveInputRoutes(project, { fallback: { mixerTrack: 1, gain: 0.8, monitor: true } });
    // El menú ya dice dónde va a ir, antes de pulsar.
    expect(recordAutotuneTarget(project, implicit!, planVocalSetup).trackIndex).toBe(6);

    let n = 0;
    const command = recordAutotuneToggleCommand(project, implicit!, true, {
      presetId: 'natural',
      newId: () => `id-${n++}`,
      vocalSetup: planVocalSetup,
    });
    expect(command?.type).toBe('batch');
    applyCommand(project, command!);

    expect(JSON.stringify(project.mixer[1])).toBe(kickBefore);
    expect(recordAutotuneState(project, 6).on).toBe(true);
    const voz = Object.values(project.playlistTracks).find((t) => t.name === VOCAL_TRACK_NAME)!;
    expect(voz.mixerTrack).toBe(6);
    const routes = resolveInputRoutes(project);
    expect(routes).toHaveLength(1);
    // La ruta nueva conserva el monitor y la ganancia de la implícita.
    expect(routes[0]).toMatchObject({ mixerTrack: 6, armed: true, playlistTrackId: voz.id, monitor: true, gain: 0.8 });

    // Ya en su insert: apagar y volver a encender no muda nada más.
    expect(recordAutotuneTarget(project, routes[0]!, planVocalSetup)).toEqual({ trackIndex: 6, setup: [] });
    const off = recordAutotuneToggleCommand(project, routes[0]!, false, { presetId: 'natural', newId: () => 'x', vocalSetup: planVocalSetup });
    expect(off?.type).toBe('moveInputToEffect');
  });

  it('«Grabar con autotune» con la entrada ya en un insert libre no prepara nada', () => {
    const project = newBeat();
    const [implicit] = resolveInputRoutes(project, { fallback: { mixerTrack: 8, gain: 1, monitor: false } });
    const command = recordAutotuneToggleCommand(project, implicit!, true, { presetId: 'natural', newId: () => 'a', vocalSetup: planVocalSetup });
    expect(command).toMatchObject({ type: 'setInputEffect', trackIndex: 8 });
  });

  it('una guitarra declarada por el canal del bombo no se muda, y se dice que lo comparten', () => {
    const project = newBeat();
    const route = createInputRoute(0, undefined, 'Guitarra');
    route.mixerTrack = 1;
    route.armed = true;
    applyCommand(project, { type: 'addInputRoute', route });
    const note = () => {
      const resolved = resolveInputRoutes(project)[0]!;
      const target = recordAutotuneTarget(project, resolved, planVocalSetup);
      expect(target.setup).toEqual([]);
      return sharedTrackNote(project, resolved, target);
    };
    expect(note()).toContain('«Kick Trap 01»');
    // En un canal para ella sola no hay nada que avisar.
    applyCommand(project, { type: 'patchInputRoute', routeId: route.id, patch: { mixerTrack: 9 } });
    expect(note()).toBeNull();
  });

  it('la voz que se muda sola a un canal libre, y la que no tiene entrada, no avisan de nada', () => {
    const project = newBeat();
    const [implicit] = resolveInputRoutes(project, { fallback: { mixerTrack: 1, gain: 1, monitor: false } });
    expect(sharedTrackNote(project, implicit!, recordAutotuneTarget(project, implicit!, planVocalSetup))).toBeNull();
    expect(sharedTrackNote(project, null, recordAutotuneTarget(project, null, planVocalSetup))).toBeNull();
  });

  it('con autotune en la ENTRADA del canal del micro, la voz se queda con esa cadena', () => {
    const project = newBeat();
    project.mixer[9]!.inputSlots = [{ id: 'at', type: 'autotune', enabled: true, params: {} }, null, null, null] as never;
    const [implicit] = resolveInputRoutes(project, { fallback: { mixerTrack: 9, gain: 1, monitor: false } });
    const target = resolveRecordTarget(project, implicit!, ctx(project));
    for (const command of target.commands) applyCommand(project, command);
    expect(project.playlistTracks[target.trackId]!.mixerTrack).toBe(9);
  });
});
