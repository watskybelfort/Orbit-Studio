/**
 * Efectos de entrada y tomas impresas (v3.20, `docs/AUTOTUNE.md` §3.1): comandos
 * con su inverso y su undo de un paso, las dos puertas (bus/sala y `.orbit`), la
 * poda del pool y todo lo que recorre efectos y tiene que ver también la entrada.
 *
 * Lo que se fija es lo que una regresión rompería en silencio: que poner y
 * deshacer deje el archivo byte a byte (también el campo opcional ausente), que
 * mover entre cadenas sea UN paso de undo, que conmutar de toma sea determinista
 * en todos los clientes y que una toma huérfana no tumbe la canción.
 */

import { describe, expect, it } from 'vitest';
import {
  applyCommand,
  commandProblem,
  createEmptyProject,
  defaultEffectParams,
  diffProjects,
  findProjectProblems,
  freeBusTrack,
  INPUT_SLOTS,
  parseProject,
  printedTakeOf,
  printedTakeSampleIds,
  printedTakeState,
  printsInput,
  ProjectStore,
  serializeProject,
  trackEffects,
  tuneSourceOf,
  tuneSourceSampleId,
  UNSET,
  usedTracks,
  type Clip,
  type Command,
  type EffectSlot,
  type PrintedTake,
  type Project,
  type ProjectKey,
} from '../src/index';

/**
 * El proyecto con las claves de los objetos ordenadas. Los pools son mapas: que
 * restaurar una pista o un sample la devuelva al FINAL del mapa no es un cambio
 * (pasa igual sin tomas impresas, con los `restore*` de siempre). Las listas sí
 * conservan su orden, y un campo opcional que sobra o falta se sigue viendo.
 */
function canon(p: Project): string {
  return JSON.stringify(JSON.parse(serializeProject(p)), (_k, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : v,
  );
}

/** Aplicar y deshacer deja el proyecto igual; rehacer vuelve al aplicado. Viaja como JSON (la sala). */
function idaYVuelta(p: Project, cmd: Command): Command {
  const antes = canon(p);
  const inverso = applyCommand(p, cmd);
  const despues = canon(p);
  const rehacer = applyCommand(p, JSON.parse(JSON.stringify(inverso)) as Command);
  expect(canon(p)).toBe(antes);
  applyCommand(p, JSON.parse(JSON.stringify(rehacer)) as Command);
  expect(canon(p)).toBe(despues);
  return inverso;
}

function slot(id: string, kind: EffectSlot['kind'] = 'autotune', params?: Record<string, number>): EffectSlot {
  return { id, kind, enabled: true, mix: 1, params: params ?? defaultEffectParams(kind) };
}

/** Proyecto con una toma de voz grabada impresa: clip c1 en un carril que va a la pista 2. */
function conToma(): { p: Project; clip: Clip; take: PrintedTake } {
  const p = createEmptyProject();
  for (const [id, name] of [['raw', 'voz · cruda'], ['imp', 'voz · impresa']] as const) {
    applyCommand(p, { type: 'registerSample', sample: { id, name, path: `/tmp/${id}.wav`, hash: id, duration: 8 } });
  }
  const trackId = Object.keys(p.playlistTracks)[0]!;
  applyCommand(p, { type: 'patchPlaylistTrack', trackId, patch: { mixerTrack: 2 } });
  const clip: Clip = {
    id: 'c1', kind: 'audio', playlistTrackId: trackId, start: 0, length: 16, muted: false, sampleId: 'imp',
  };
  applyCommand(p, { type: 'addClips', clips: [clip] });
  const take: PrintedTake = {
    clipId: 'c1',
    rawSampleId: 'raw',
    printedSampleId: 'imp',
    chain: [slot('at1'), slot('eq1', 'eq')],
  };
  return { p, clip, take };
}

describe('tipos y esquema', () => {
  it('INPUT_SLOTS es 4 y los campos nuevos son opcionales: un proyecto vacío no los trae', () => {
    expect(INPUT_SLOTS).toBe(4);
    const p = createEmptyProject();
    expect(p.mixer.every((t) => !('inputSlots' in t))).toBe(true);
    expect('printedTakes' in p).toBe(false);
  });

  it('la puerta mira la forma de cada comando nuevo', () => {
    expect(commandProblem({ type: 'setInputEffect', trackIndex: 1, slotIndex: 0, slot: null })).toBeNull();
    expect(commandProblem({ type: 'setInputEffect', trackIndex: 1, slotIndex: 0 })).not.toBeNull();
    expect(commandProblem({ type: 'setInputEffect', trackIndex: 1, slotIndex: 0, slot: { id: 'x' } })).not.toBeNull();
    expect(commandProblem({ type: 'patchInputEffect', trackIndex: 1, slotIndex: 0, patch: { midiSource: 'ch' } })).toBeNull();
    expect(commandProblem({ type: 'patchInputEffect', trackIndex: 1, slotIndex: 0, patch: { midiSource: 3 } })).not.toBeNull();
    expect(commandProblem({ type: 'patchInputEffect', trackIndex: 1, slotIndex: 0, patch: { id: 'x' } })).not.toBeNull();
    expect(commandProblem({ type: 'setInputEffectParam', trackIndex: 1, slotIndex: 0, key: 'k' })).not.toBeNull();
    expect(commandProblem({ type: 'moveEffectToInput', trackIndex: 1 })).not.toBeNull();
    expect(commandProblem({ type: 'usePrintedTake', clipId: 'c1' })).not.toBeNull();
    const { take } = conToma();
    expect(commandProblem({ type: 'setPrintedTake', clipId: 'c1', take })).toBeNull();
    // Una cadena más larga que la entrada, o las dos tomas el mismo sample: no.
    const larga = { ...take, chain: [slot('a'), slot('b'), slot('c'), slot('d'), slot('e')] };
    expect(commandProblem({ type: 'setPrintedTake', clipId: 'c1', take: larga })).toMatch(/chain/);
    expect(commandProblem({ type: 'setPrintedTake', clipId: 'c1', take: { ...take, printedSampleId: 'raw' } })).toMatch(/printedSampleId/);
    // Un hueco en la cadena de una toma tampoco: son los slots ACTIVOS.
    expect(commandProblem({ type: 'setPrintedTake', clipId: 'c1', take: { ...take, chain: [null] } })).not.toBeNull();
  });

  it('patchMixerTrack no puede reemplazar inputSlots (tiene sus comandos y longitud fija)', () => {
    const problema = commandProblem({ type: 'patchMixerTrack', trackIndex: 1, patch: { inputSlots: [] } });
    expect(problema).toMatch(/inputSlots/);
  });
});

describe('setInputEffect / patchInputEffect / setInputEffectParam', () => {
  it('poner el primer efecto de entrada materializa la cadena a 4 huecos; deshacer deja la pista SIN el campo', () => {
    const p = createEmptyProject();
    idaYVuelta(p, { type: 'setInputEffect', trackIndex: 2, slotIndex: 1, slot: slot('at') });
    expect(p.mixer[2]!.inputSlots).toHaveLength(INPUT_SLOTS);
    expect(p.mixer[2]!.inputSlots![1]?.id).toBe('at');
    expect(p.mixer[2]!.inputSlots![0]).toBeNull();
    // Quitarlo con un comando nuevo (no deshacer) deja la cadena vacía, que es estado legítimo.
    idaYVuelta(p, { type: 'setInputEffect', trackIndex: 2, slotIndex: 1, slot: null });
    expect(p.mixer[2]!.inputSlots!.every((s) => s === null)).toBe(true);
  });

  it('índices fuera de rango o fraccionarios se rechazan antes de tocar nada', () => {
    const p = createEmptyProject();
    const antes = serializeProject(p);
    for (const slotIndex of [-1, INPUT_SLOTS, 1.5]) {
      expect(() => applyCommand(p, { type: 'setInputEffect', trackIndex: 1, slotIndex, slot: slot('x') })).toThrow(/fuera de rango/);
    }
    expect(() => applyCommand(p, { type: 'setInputEffect', trackIndex: 99, slotIndex: 0, slot: slot('x') })).toThrow(/No existe/);
    // Parchear un hueco vacío no materializa la cadena.
    expect(() => applyCommand(p, { type: 'patchInputEffect', trackIndex: 1, slotIndex: 0, patch: { enabled: false } })).toThrow(/No existe/);
    expect(() => applyCommand(p, { type: 'setInputEffectParam', trackIndex: 1, slotIndex: 0, key: 'speed', value: 0 })).toThrow(/No existe/);
    expect(serializeProject(p)).toBe(antes);
  });

  it('patchInputEffect: enabled, mix, params y midiSource con inverso exacto (también quitar midiSource)', () => {
    const p = createEmptyProject();
    applyCommand(p, { type: 'setInputEffect', trackIndex: 1, slotIndex: 0, slot: slot('at') });
    idaYVuelta(p, { type: 'patchInputEffect', trackIndex: 1, slotIndex: 0, patch: { enabled: false, mix: 0.5 } });
    idaYVuelta(p, { type: 'patchInputEffect', trackIndex: 1, slotIndex: 0, patch: { midiSource: 'chX' } });
    expect(p.mixer[1]!.inputSlots![0]!.midiSource).toBe('chX');
    idaYVuelta(p, {
      type: 'patchInputEffect', trackIndex: 1, slotIndex: 0,
      patch: { midiSource: UNSET as unknown as string },
    });
    expect('midiSource' in p.mixer[1]!.inputSlots![0]!).toBe(false);
    const nuevos = { speed: 0, amount: 1 };
    idaYVuelta(p, { type: 'patchInputEffect', trackIndex: 1, slotIndex: 0, patch: { params: nuevos } });
    // Los params se copian: el objeto del comando no queda compartido con el proyecto.
    expect(p.mixer[1]!.inputSlots![0]!.params).toEqual(nuevos);
    expect(p.mixer[1]!.inputSlots![0]!.params).not.toBe(nuevos);
  });

  it('setInputEffectParam: escribe, y el inverso borra la clave si no estaba', () => {
    const p = createEmptyProject();
    applyCommand(p, { type: 'setInputEffect', trackIndex: 1, slotIndex: 0, slot: slot('at', 'autotune', {}) });
    idaYVuelta(p, { type: 'setInputEffectParam', trackIndex: 1, slotIndex: 0, key: 'speed', value: 0 });
    const inverso = applyCommand(p, { type: 'setInputEffectParam', trackIndex: 1, slotIndex: 0, key: 'amount', value: 1 });
    expect(inverso).toMatchObject({ dropKey: true });
    applyCommand(p, inverso);
    expect('amount' in p.mixer[1]!.inputSlots![0]!.params).toBe(false);
  });

  it('por el store: poner, ajustar y deshacer, cada uno un paso', () => {
    const store = new ProjectStore(createEmptyProject());
    store.dispatch({ type: 'setInputEffect', trackIndex: 1, slotIndex: 0, slot: slot('at') });
    store.dispatch({ type: 'setInputEffectParam', trackIndex: 1, slotIndex: 0, key: 'speed', value: 0 });
    expect(store.history).toHaveLength(2);
    store.undo();
    store.undo();
    expect('inputSlots' in store.project.mixer[1]!).toBe(false);
    store.redo();
    expect(store.project.mixer[1]!.inputSlots![0]?.id).toBe('at');
  });
});

describe('moveEffectToInput / moveInputToEffect', () => {
  it('mueve al primer hueco libre de la otra cadena conservando el id, en UN paso de undo exacto', () => {
    const p = createEmptyProject();
    applyCommand(p, { type: 'setEffect', trackIndex: 2, slotIndex: 3, slot: slot('at') });
    applyCommand(p, { type: 'setInputEffect', trackIndex: 2, slotIndex: 0, slot: slot('eq', 'eq') });
    applyCommand(p, { type: 'setInputEffect', trackIndex: 2, slotIndex: 0, slot: null });
    applyCommand(p, { type: 'setInputEffect', trackIndex: 2, slotIndex: 1, slot: slot('eq', 'eq') });
    const inverso = idaYVuelta(p, { type: 'moveEffectToInput', trackIndex: 2, slotIndex: 3 });
    expect(inverso.type).toBe('batch');
    expect(p.mixer[2]!.slots[3]).toBeNull();
    expect(p.mixer[2]!.inputSlots![0]?.id).toBe('at');

    // Y de vuelta: al primer hueco de inserts (el 0), no al 3 de donde vino.
    idaYVuelta(p, { type: 'moveInputToEffect', trackIndex: 2, slotIndex: 0 });
    expect(p.mixer[2]!.slots[0]?.id).toBe('at');
    expect(p.mixer[2]!.inputSlots![0]).toBeNull();
  });

  it('a una pista sin entrada: deshacer la deja sin el campo', () => {
    const p = createEmptyProject();
    applyCommand(p, { type: 'setEffect', trackIndex: 1, slotIndex: 0, slot: slot('at') });
    const antes = serializeProject(p);
    const inverso = applyCommand(p, { type: 'moveEffectToInput', trackIndex: 1, slotIndex: 0 });
    applyCommand(p, JSON.parse(JSON.stringify(inverso)) as Command);
    expect(serializeProject(p)).toBe(antes);
    expect('inputSlots' in p.mixer[1]!).toBe(false);
  });

  it('origen vacío, destino lleno o índice malo: se rechaza sin tocar nada', () => {
    const p = createEmptyProject();
    for (let i = 0; i < INPUT_SLOTS; i++) {
      applyCommand(p, { type: 'setInputEffect', trackIndex: 1, slotIndex: i, slot: slot(`in${i}`, 'eq') });
    }
    applyCommand(p, { type: 'setEffect', trackIndex: 1, slotIndex: 0, slot: slot('at') });
    const antes = serializeProject(p);
    expect(() => applyCommand(p, { type: 'moveEffectToInput', trackIndex: 1, slotIndex: 0 })).toThrow(/llena/);
    expect(() => applyCommand(p, { type: 'moveEffectToInput', trackIndex: 1, slotIndex: 5 })).toThrow(/No existe/);
    expect(() => applyCommand(p, { type: 'moveEffectToInput', trackIndex: 1, slotIndex: 10 })).toThrow(/fuera de rango/);
    expect(() => applyCommand(p, { type: 'moveInputToEffect', trackIndex: 1, slotIndex: 4 })).toThrow(/fuera de rango/);
    expect(serializeProject(p)).toBe(antes);
    for (let i = 1; i < 10; i++) applyCommand(p, { type: 'setEffect', trackIndex: 1, slotIndex: i, slot: slot(`fx${i}`, 'eq') });
    const lleno = serializeProject(p);
    expect(() => applyCommand(p, { type: 'moveInputToEffect', trackIndex: 1, slotIndex: 0 })).toThrow(/llenos/);
    expect(serializeProject(p)).toBe(lleno);
  });

  it('por el store: mover es un solo paso de historial', () => {
    const p = createEmptyProject();
    applyCommand(p, { type: 'setEffect', trackIndex: 1, slotIndex: 2, slot: slot('at') });
    const store = new ProjectStore(p);
    store.dispatch({ type: 'moveEffectToInput', trackIndex: 1, slotIndex: 2 });
    expect(store.history).toHaveLength(1);
    store.undo();
    expect(store.project.mixer[1]!.slots[2]?.id).toBe('at');
    expect('inputSlots' in store.project.mixer[1]!).toBe(false);
  });
});

describe('setPrintedTake', () => {
  it('pone y quita la toma de un clip con undo exacto; el pool vacío no queda', () => {
    const { p, take } = conToma();
    const sinNada = serializeProject(p);
    idaYVuelta(p, { type: 'setPrintedTake', clipId: 'c1', take });
    expect(printedTakeOf(p, 'c1')?.rawSampleId).toBe('raw');
    idaYVuelta(p, { type: 'setPrintedTake', clipId: 'c1', take: null });
    expect('printedTakes' in p).toBe(false);
    expect(serializeProject(p)).toBe(sinNada);
  });

  it('rechaza otro clip, clip inexistente y samples sin registrar', () => {
    const { p, take } = conToma();
    expect(() => applyCommand(p, { type: 'setPrintedTake', clipId: 'c1', take: { ...take, clipId: 'otro' } })).toThrow(/del clip otro/);
    expect(() => applyCommand(p, { type: 'setPrintedTake', clipId: 'zz', take: { ...take, clipId: 'zz' } })).toThrow(/No existe/);
    expect(() => applyCommand(p, { type: 'setPrintedTake', clipId: 'c1', take: { ...take, rawSampleId: 'nada' } })).toThrow(/No existe/);
    expect(() => applyCommand(p, { type: 'setPrintedTake', clipId: 'c1', take: { ...take, printedSampleId: 'nada' } })).toThrow(/No existe/);
  });

  it('el grabador lo manda en el mismo lote que el clip: un paso de undo', () => {
    const { p, clip, take } = conToma();
    applyCommand(p, { type: 'removeClips', clipIds: ['c1'] });
    const store = new ProjectStore(p);
    store.dispatch({
      type: 'batch',
      label: 'Grabar toma',
      commands: [
        { type: 'addClips', clips: [clip] },
        { type: 'setPrintedTake', clipId: 'c1', take },
      ],
    });
    store.undo();
    expect(store.project.clips['c1']).toBeUndefined();
    expect(store.project.printedTakes).toBeUndefined();
    store.redo();
    expect(printedTakeOf(store.project, 'c1')).toBeDefined();
  });
});

describe('usePrintedTake', () => {
  it('raw: pone la cruda y copia la cadena a los primeros huecos de inserts de la pista del clip, con ids deterministas', () => {
    const { p, take } = conToma();
    applyCommand(p, { type: 'setEffect', trackIndex: 2, slotIndex: 0, slot: slot('comp', 'compressor') });
    applyCommand(p, { type: 'setPrintedTake', clipId: 'c1', take });
    const inverso = idaYVuelta(p, { type: 'usePrintedTake', clipId: 'c1', use: 'raw' });
    expect(inverso.type).toBe('batch');
    expect(p.clips['c1']!.sampleId).toBe('raw');
    expect(p.mixer[2]!.slots[1]).toMatchObject({ id: 'at1@c1', kind: 'autotune' });
    expect(p.mixer[2]!.slots[2]).toMatchObject({ id: 'eq1@c1', kind: 'eq' });
    // La copia no comparte objetos con la cadena guardada en la toma.
    expect(p.mixer[2]!.slots[1]!.params).not.toBe(take.chain[0]!.params);
    expect(printedTakeState(printedTakeOf(p, 'c1')!, p.clips['c1']!)).toBe('raw');
  });

  it('dos clientes que reciben el mismo comando acaban con el mismo proyecto (nada aleatorio)', () => {
    const a = conToma();
    const b = structuredClone(a);
    for (const { p, take } of [a, b]) {
      applyCommand(p, { type: 'setPrintedTake', clipId: 'c1', take });
      applyCommand(p, JSON.parse(JSON.stringify({ type: 'usePrintedTake', clipId: 'c1', use: 'raw' })) as Command);
    }
    expect(serializeProject(a.p)).toBe(serializeProject(b.p));
  });

  it('printed vuelve a la impresa y NO quita los inserts; volver a raw no duplica la cadena', () => {
    const { p, take } = conToma();
    applyCommand(p, { type: 'setPrintedTake', clipId: 'c1', take });
    applyCommand(p, { type: 'usePrintedTake', clipId: 'c1', use: 'raw' });
    idaYVuelta(p, { type: 'usePrintedTake', clipId: 'c1', use: 'printed' });
    expect(p.clips['c1']!.sampleId).toBe('imp');
    expect(p.mixer[2]!.slots.filter((s) => s !== null)).toHaveLength(2);
    applyCommand(p, { type: 'usePrintedTake', clipId: 'c1', use: 'raw' });
    expect(p.mixer[2]!.slots.filter((s) => s !== null)).toHaveLength(2);
  });

  it('si los inserts ya tienen un Autotune no se copia nada; si el carril va al Master, tampoco', () => {
    const { p, take } = conToma();
    applyCommand(p, { type: 'setPrintedTake', clipId: 'c1', take });
    applyCommand(p, { type: 'setEffect', trackIndex: 2, slotIndex: 5, slot: slot('ya') });
    applyCommand(p, { type: 'usePrintedTake', clipId: 'c1', use: 'raw' });
    expect(p.mixer[2]!.slots.filter((s) => s !== null).map((s) => s!.id)).toEqual(['ya']);

    const q = conToma();
    applyCommand(q.p, { type: 'patchPlaylistTrack', trackId: q.clip.playlistTrackId, patch: { mixerTrack: 0 } });
    applyCommand(q.p, { type: 'setPrintedTake', clipId: 'c1', take: q.take });
    applyCommand(q.p, { type: 'usePrintedTake', clipId: 'c1', use: 'raw' });
    expect(q.p.clips['c1']!.sampleId).toBe('raw');
    expect(q.p.mixer[0]!.slots.every((s) => s === null)).toBe(true);
  });

  it('con los inserts casi llenos copia lo que cabe, en orden', () => {
    const { p, take } = conToma();
    for (let i = 0; i < 9; i++) applyCommand(p, { type: 'setEffect', trackIndex: 2, slotIndex: i, slot: slot(`f${i}`, 'eq') });
    applyCommand(p, { type: 'setPrintedTake', clipId: 'c1', take });
    applyCommand(p, { type: 'usePrintedTake', clipId: 'c1', use: 'raw' });
    expect(p.mixer[2]!.slots[9]?.id).toBe('at1@c1');
  });

  it('sin toma, use desconocido o sample perdido: se rechaza', () => {
    const { p, take } = conToma();
    expect(() => applyCommand(p, { type: 'usePrintedTake', clipId: 'c1', use: 'raw' })).toThrow(/No existe/);
    applyCommand(p, { type: 'setPrintedTake', clipId: 'c1', take });
    expect(() => applyCommand(p, { type: 'usePrintedTake', clipId: 'c1', use: 'otra' as 'raw' })).toThrow(/debe ser/);
  });

  it('por el store: usar la cruda (con su cadena) es un paso; deshacer quita lo copiado', () => {
    const { p, take } = conToma();
    applyCommand(p, { type: 'setPrintedTake', clipId: 'c1', take });
    const store = new ProjectStore(p);
    store.dispatch({ type: 'usePrintedTake', clipId: 'c1', use: 'raw' });
    expect(store.history).toHaveLength(1);
    store.undo();
    expect(store.project.clips['c1']!.sampleId).toBe('imp');
    expect(store.project.mixer[2]!.slots.every((s) => s === null)).toBe(true);
  });
});

describe('la toma impresa no sobrevive a su clip ni a sus samples', () => {
  it('removeClips se la lleva y el undo la devuelve en el mismo paso', () => {
    const { p, take } = conToma();
    applyCommand(p, { type: 'setPrintedTake', clipId: 'c1', take });
    idaYVuelta(p, { type: 'removeClips', clipIds: ['c1'] });
    expect('printedTakes' in p).toBe(false);
  });

  it('removePlaylistTrack y removeArrangement también, con undo exacto', () => {
    const a = conToma();
    applyCommand(a.p, { type: 'setPrintedTake', clipId: 'c1', take: a.take });
    idaYVuelta(a.p, { type: 'removePlaylistTrack', trackId: a.clip.playlistTrackId });
    expect('printedTakes' in a.p).toBe(false);

    const b = conToma();
    applyCommand(b.p, { type: 'setPrintedTake', clipId: 'c1', take: b.take });
    const arreglo = b.p.arrangementOrder[0]!;
    applyCommand(b.p, { type: 'addArrangement', arrangement: { id: 'otro', name: 'Otro' } });
    idaYVuelta(b.p, { type: 'removeArrangement', arrangementId: arreglo });
    expect('printedTakes' in b.p).toBe(false);
  });

  it('por el store: borrar el clip y Ctrl+Z devuelve clip y toma juntos', () => {
    const { p, take } = conToma();
    applyCommand(p, { type: 'setPrintedTake', clipId: 'c1', take });
    const store = new ProjectStore(p);
    store.dispatch({ type: 'removeClips', clipIds: ['c1'] });
    store.undo();
    expect(printedTakeOf(store.project, 'c1')?.printedSampleId).toBe('imp');
  });

  it('unregisterSample de la cruda o de la impresa se lleva la toma; el inverso la devuelve', () => {
    for (const sampleId of ['raw', 'imp']) {
      const { p, take } = conToma();
      applyCommand(p, { type: 'setPrintedTake', clipId: 'c1', take });
      if (sampleId === 'imp') applyCommand(p, { type: 'patchClips', patches: [{ id: 'c1', sampleId: 'raw' }] });
      idaYVuelta(p, { type: 'unregisterSample', sampleId });
      expect(printedTakeOf(p, 'c1')).toBeUndefined();
    }
  });

  it('borrar un clip sin toma sigue dando el inverso de siempre', () => {
    const { p } = conToma();
    expect(applyCommand(p, { type: 'removeClips', clipIds: ['c1'] }).type).toBe('restoreClips');
  });
});

describe('.orbit: saneo y poda', () => {
  function guardado(mutar: (json: Record<string, unknown>) => void): Project {
    const { p, take } = conToma();
    applyCommand(p, { type: 'setPrintedTake', clipId: 'c1', take });
    applyCommand(p, { type: 'setInputEffect', trackIndex: 2, slotIndex: 0, slot: slot('at') });
    const json = JSON.parse(serializeProject(p)) as Record<string, unknown>;
    mutar(json);
    return parseProject(JSON.stringify(json));
  }

  it('ida y vuelta por disco sin perder nada', () => {
    const p = guardado(() => {});
    expect(printedTakeOf(p, 'c1')?.chain).toHaveLength(2);
    expect(p.mixer[2]!.inputSlots![0]?.id).toBe('at');
    expect(serializeProject(parseProject(serializeProject(p)))).toBe(serializeProject(p));
  });

  it('un .orbit anterior (sin campos) abre igual y no gana campos', () => {
    const p = createEmptyProject();
    const abierto = parseProject(serializeProject(p));
    expect('printedTakes' in abierto).toBe(false);
    expect(abierto.mixer.every((t) => !('inputSlots' in t))).toBe(true);
  });

  it('una toma rota, huérfana de clip o de sample se cae ella sola; la canción abre', () => {
    const rota = guardado((j) => { (j.printedTakes as Record<string, unknown>)['c1'] = { clipId: 'c1' }; });
    expect('printedTakes' in rota).toBe(false);
    const sinClip = guardado((j) => {
      const pool = j.printedTakes as Record<string, PrintedTake>;
      pool['fantasma'] = { ...pool['c1']!, clipId: 'fantasma' };
    });
    expect(Object.keys(sinClip.printedTakes!)).toEqual(['c1']);
    const sinSample = guardado((j) => { delete (j.samples as Record<string, unknown>)['raw']; });
    expect('printedTakes' in sinSample).toBe(false);
    // La clave del pool manda sobre `clipId`.
    const cruzada = guardado((j) => { (j.printedTakes as Record<string, PrintedTake>)['c1']!.clipId = 'otro'; });
    expect(printedTakeOf(cruzada, 'c1')?.clipId).toBe('c1');
  });

  it('un pool que no es pool tumba el archivo, como cualquier otro pool', () => {
    const { p } = conToma();
    const json = JSON.parse(serializeProject(p)) as Record<string, unknown>;
    json.printedTakes = 42;
    expect(findProjectProblems(json).map((x) => x.field)).toContain('printedTakes');
  });

  it('inputSlots de otra longitud se recorta o se rellena a INPUT_SLOTS; uno mal formado no pasa', () => {
    const corta = guardado((j) => { ((j.mixer as Record<string, unknown>[])[2]!).inputSlots = [null]; });
    expect(corta.mixer[2]!.inputSlots).toEqual([null, null, null, null]);
    const larga = guardado((j) => {
      ((j.mixer as Record<string, unknown>[])[2]!).inputSlots = [null, null, null, null, slot('x'), null];
    });
    expect(larga.mixer[2]!.inputSlots).toHaveLength(INPUT_SLOTS);
    expect(() => guardado((j) => { ((j.mixer as Record<string, unknown>[])[2]!).inputSlots = [{ id: 1 }]; })).toThrow(/inválido/);
  });

  it('el id `__proto__` en el pool no llega a ninguna parte', () => {
    const p = guardado((j) => {
      const json = JSON.stringify(j.printedTakes).replace('"c1"', '"__proto__"');
      j.printedTakes = JSON.parse(json);
    });
    expect(printedTakeOf(p, '__proto__')).toBeUndefined();
  });
});

describe('lo que recorre efectos también ve la entrada', () => {
  const RE_MENOR: ProjectKey = { root: 2, scale: 'Menor natural', source: 'manual' };

  it('trackEffects: inserts primero, después entrada, con su sitio', () => {
    const p = createEmptyProject();
    applyCommand(p, { type: 'setEffect', trackIndex: 1, slotIndex: 4, slot: slot('i') });
    applyCommand(p, { type: 'setInputEffect', trackIndex: 1, slotIndex: 2, slot: slot('e', 'eq') });
    expect(trackEffects(p.mixer[1]!).map((e) => [e.chain, e.slotIndex, e.slot.id])).toEqual([
      ['insert', 4, 'i'],
      ['input', 2, 'e'],
    ]);
    expect(printsInput(p.mixer[1]!)).toBe(true);
    applyCommand(p, { type: 'patchInputEffect', trackIndex: 1, slotIndex: 2, patch: { enabled: false } });
    expect(printsInput(p.mixer[1]!)).toBe(false);
  });

  it('setProjectKey arrastra también el Autotune de ENTRADA que sigue la tonalidad, con undo exacto', () => {
    const p = createEmptyProject();
    applyCommand(p, { type: 'setInputEffect', trackIndex: 2, slotIndex: 0, slot: slot('in') });
    applyCommand(p, { type: 'setInputEffect', trackIndex: 3, slotIndex: 1, slot: slot('forzado', 'autotune', { ...defaultEffectParams('autotune'), root: 5, scale: 1 }) });
    idaYVuelta(p, { type: 'setProjectKey', key: RE_MENOR });
    expect(p.mixer[2]!.inputSlots![0]!.params).toMatchObject({ root: 2, scale: 2 });
    expect(p.mixer[3]!.inputSlots![1]!.params).toMatchObject({ root: 5, scale: 1 });
    const store = new ProjectStore(p);
    store.dispatch({ type: 'setProjectKey', key: { root: 7, scale: 'Menor natural', source: 'manual' } });
    expect(store.project.mixer[2]!.inputSlots![0]!.params).toMatchObject({ root: 7 });
    store.undo();
    expect(store.project.mixer[2]!.inputSlots![0]!.params).toMatchObject({ root: 2, scale: 2 });
  });

  it('diff: mover el Autotune a la entrada no es ni añadirlo ni quitarlo', () => {
    const antes = createEmptyProject();
    applyCommand(antes, { type: 'setEffect', trackIndex: 1, slotIndex: 0, slot: slot('at') });
    const despues = structuredClone(antes);
    applyCommand(despues, { type: 'moveEffectToInput', trackIndex: 1, slotIndex: 0 });
    expect(diffProjects(antes, despues).mixer).toEqual([]);
    const conOtro = structuredClone(despues);
    applyCommand(conOtro, { type: 'setInputEffect', trackIndex: 1, slotIndex: 1, slot: slot('eq', 'eq') });
    expect(diffProjects(despues, conOtro).mixer[0]?.effectsAdded).toEqual(['eq']);
  });

  it('una pista con solo efectos de entrada está en uso y no se estrena como bus', () => {
    const p = createEmptyProject();
    const libre = freeBusTrack(p);
    expect(libre).not.toBeNull();
    applyCommand(p, { type: 'setInputEffect', trackIndex: libre!, slotIndex: 0, slot: slot('at') });
    expect(usedTracks(p)).toContain(libre);
    expect(freeBusTrack(p)).not.toBe(libre);
  });

  it('recuento de samples: la toma impresa nombra sus dos samples', () => {
    const { p, take } = conToma();
    expect(printedTakeSampleIds(p)).toEqual([]);
    applyCommand(p, { type: 'setPrintedTake', clipId: 'c1', take });
    expect(printedTakeSampleIds(p).sort()).toEqual(['imp', 'raw']);
  });

  it('Afinar al tema analiza la CRUDA cuando suena la impresa', () => {
    const { p, take } = conToma();
    applyCommand(p, { type: 'setPrintedTake', clipId: 'c1', take });
    expect(tuneSourceSampleId(p, p.clips['c1']!)).toBe('raw');
    // Si suena la cruda, la cruda; si suena otra cosa (normalizada), esa.
    expect(tuneSourceSampleId(p, { id: 'c1', sampleId: 'raw' })).toBe('raw');
    expect(tuneSourceSampleId(p, { id: 'c1', sampleId: 'norm' })).toBe('norm');
    // Una afinación vieja que partió de la impresa y cuyo resultado suena: la cruda.
    expect(tuneSourceOf({ sourceSampleId: 'imp', resultSampleId: 'af' }, { sampleId: 'af' }, take)).toBe('raw');
    // Sin toma, la regla de siempre.
    expect(tuneSourceOf({ sourceSampleId: 'imp', resultSampleId: 'af' }, { sampleId: 'af' })).toBe('imp');
  });
});
