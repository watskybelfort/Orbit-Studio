import { afterEach, describe, expect, it } from 'vitest';
import { ProjectStore, createChannel, serializeProject, setLocale, type Command } from '@orbit/core';
import {
  buildLocaleHandoff,
  parseLocaleHandoff,
  rebuildPlan,
  replayLocaleHandoff,
  sameData,
} from '../src/i18n/locale-handoff';

afterEach(() => setLocale('es'));

/** Un proyecto con historia: tempo, un canal y un renombre con etiqueta a mano. */
function storeWithHistory(): ProjectStore {
  const store = new ProjectStore();
  store.dispatch({ type: 'setTempo', tempo: 97 });
  store.dispatch({ type: 'addChannel', channel: createChannel('synth', 0, 'Lead') });
  store.dispatch({ type: 'setMeta', patch: { title: 'Tema nuevo' } }, { label: 'Componer «tema»' });
  return store;
}

function input(store: ProjectStore, extra: Partial<Parameters<typeof buildLocaleHandoff>[0]> = {}) {
  return {
    project: store.project,
    history: store.history,
    path: 'C:/beats/tema.orbit',
    recovered: false,
    dirty: true,
    recoveryPending: false,
    ...extra,
  };
}

describe('traspaso del cambio de idioma (C-14)', () => {
  it('reconstruye el proyecto Y el historial por el bus: el Ctrl+Z sigue ahí después del recargo', () => {
    const before = storeWithHistory();
    const built = buildLocaleHandoff(input(before));
    expect(built?.withHistory).toBe(true);

    // «Recargo»: un store nuevo, en el otro idioma.
    setLocale('en');
    const handoff = parseLocaleHandoff(built!.payload)!;
    const after = new ProjectStore();
    replayLocaleHandoff(handoff, after);

    expect(sameData(JSON.parse(serializeProject(after.project)), JSON.parse(serializeProject(before.project)))).toBe(true);
    expect(after.history).toHaveLength(3);
    // La etiqueta automática sale en el idioma nuevo; la escrita a mano, tal cual.
    expect(after.history[2]!.label).toBe('Componer «tema»');
    expect(after.history[1]!.label).not.toBe(before.history[1]!.label);
    // Y deshacer de verdad vuelve atrás paso a paso, hasta el proyecto vacío.
    const channelsAtStart = Object.keys(new ProjectStore().project.channels).length;
    after.undo();
    expect(after.project.meta.title).not.toBe('Tema nuevo');
    after.undo();
    expect(Object.keys(after.project.channels)).toHaveLength(channelsAtStart);
    after.undo();
    expect(after.project.tempo).toBe(new ProjectStore().project.tempo);
  });

  it('no toca el proyecto vivo al calcular la base', () => {
    const store = storeWithHistory();
    const snapshot = serializeProject(store.project);
    rebuildPlan(store.project, store.history);
    expect(serializeProject(store.project)).toBe(snapshot);
  });

  it('si el historial no reproduce el proyecto actual, viaja sin historial (y lo dice)', () => {
    const store = storeWithHistory();
    // Un historial que miente: su inverso deja un tempo que el comando no repone.
    const broken = store.history.map((e) =>
      e.command.type === 'setTempo' ? { ...e, command: { type: 'setTempo', tempo: 150 } as Command } : e,
    );
    expect(rebuildPlan(store.project, broken)).toBeNull();
    const built = buildLocaleHandoff({ ...input(store), history: broken });
    expect(built).toMatchObject({ withHistory: false, hadHistory: true });
    const handoff = parseLocaleHandoff(built!.payload)!;
    expect(handoff.steps).toEqual([]);
    const after = new ProjectStore();
    replayLocaleHandoff(handoff, after);
    expect(after.project.meta.title).toBe('Tema nuevo');
  });

  it('sin historial no hay nada que perder', () => {
    const built = buildLocaleHandoff(input(new ProjectStore(), { dirty: false }));
    expect(built).toMatchObject({ withHistory: true, hadHistory: false });
  });

  it('si ni sin historial cabe, devuelve null (camino de siempre)', () => {
    expect(buildLocaleHandoff(input(storeWithHistory(), { maxChars: 50 }))).toBeNull();
  });

  it('lleva la ruta, si había cambios y si había un cartel de Recuperar pendiente', () => {
    const built = buildLocaleHandoff(input(storeWithHistory(), { recoveryPending: true, recovered: true }));
    expect(parseLocaleHandoff(built!.payload)).toMatchObject({
      path: 'C:/beats/tema.orbit',
      dirty: true,
      recovered: true,
      recoveryPending: true,
    });
  });

  it('un traspaso roto o ajeno no se acepta', () => {
    expect(parseLocaleHandoff(null)).toBeNull();
    expect(parseLocaleHandoff('{')).toBeNull();
    expect(parseLocaleHandoff(JSON.stringify({ v: 2, base: '{}', steps: [] }))).toBeNull();
    expect(parseLocaleHandoff(JSON.stringify({ v: 1, base: '{}', steps: [{ c: 1 }] }))).toBeNull();
  });

  it('sameData no mira el orden de las claves, pero sí el de los arrays', () => {
    expect(sameData({ a: 1, b: [1, 2] }, { b: [1, 2], a: 1 })).toBe(true);
    expect(sameData({ a: [1, 2] }, { a: [2, 1] })).toBe(false);
    expect(sameData({ a: 1 }, { a: 1, b: undefined })).toBe(false);
  });
});
