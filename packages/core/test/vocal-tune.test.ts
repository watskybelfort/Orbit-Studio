/**
 * Tonalidad del tema y afinación de voz en el modelo: comandos con su undo, las
 * dos puertas (bus/sala y `.orbit`) y las reglas puras de `model/vocal-tune.ts`.
 *
 * Lo que se fija es lo que una regresión rompería en silencio: que poner y
 * deshacer deje el archivo byte a byte, que un arrastre de una nota sea UN paso
 * de undo, que un `.orbit` viejo abra igual y que una afinación rota o huérfana
 * no tumbe la canción.
 */

import { describe, expect, it } from 'vitest';
import {
  applyCommand,
  autotuneFollowsKey,
  autotuneKeyParams,
  commandProblem,
  defaultEffectParams,
  createEmptyProject,
  detectionMayReplaceKey,
  findProjectProblems,
  parseProject,
  projectKeyFromDetection,
  projectKeyLabel,
  projectKeyPitchClasses,
  ProjectStore,
  resolveTuneKey,
  serializeProject,
  tuneSourceOf,
  tuneSourceSampleId,
  vocalTuneOf,
  type Clip,
  type Command,
  type Project,
  type ProjectKey,
  type VocalTune,
} from '../src/index';

const LA_MENOR: ProjectKey = { root: 9, scale: 'Menor natural', source: 'manual' };

function conClip(): { p: Project; clip: Clip } {
  const p = createEmptyProject();
  applyCommand(p, {
    type: 'registerSample',
    sample: { id: 's1', name: 'voz.wav', path: '/tmp/voz.wav', hash: 'h', duration: 8 },
  });
  const trackId = Object.keys(p.playlistTracks)[0]!;
  const clip: Clip = {
    id: 'c1', kind: 'audio', playlistTrackId: trackId, start: 0, length: 16, muted: false, sampleId: 's1',
  };
  applyCommand(p, { type: 'addClips', clips: [clip] });
  return { p, clip };
}

function tune(clipId = 'c1'): VocalTune {
  return {
    clipId,
    sourceSampleId: 's1',
    style: 'moderno',
    retuneMs: 25,
    humanize: 0.15,
    keepVariation: 0.6,
    strength: 1,
    key: LA_MENOR,
    notes: [
      { id: 'n1', start: 0.2, end: 0.9, detectedCents: 5735, targetKey: 57 },
      { id: 'n2', start: 1.0, end: 1.8, detectedCents: 5980, targetKey: 60 },
    ],
  };
}

/** Aplicar y deshacer deja el proyecto byte a byte; rehacer vuelve al aplicado. */
function idaYVuelta(p: Project, cmd: Command): void {
  const antes = serializeProject(p);
  const inverso = applyCommand(p, cmd);
  const despues = serializeProject(p);
  const rehacer = applyCommand(p, JSON.parse(JSON.stringify(inverso)) as Command);
  expect(serializeProject(p)).toBe(antes);
  applyCommand(p, JSON.parse(JSON.stringify(rehacer)) as Command);
  expect(serializeProject(p)).toBe(despues);
}

describe('setProjectKey', () => {
  it('pone, cambia y quita la tonalidad con undo exacto', () => {
    const p = createEmptyProject();
    idaYVuelta(p, { type: 'setProjectKey', key: LA_MENOR });
    expect(p.key).toEqual(LA_MENOR);
    idaYVuelta(p, { type: 'setProjectKey', key: { root: 2, scale: 'Dórico', source: 'midi', confidence: 0.8 } });
    idaYVuelta(p, { type: 'setProjectKey', key: null });
    expect('key' in p).toBe(false);
  });

  it('la puerta rechaza tónica 12, escala desconocida, fuente inventada y confianza > 1', () => {
    const malos = [
      { root: 12, scale: 'Mayor', source: 'manual' },
      { root: 1.5, scale: 'Mayor', source: 'manual' },
      { root: 0, scale: 'Lidio inventado', source: 'manual' },
      { root: 0, scale: 'toString', source: 'manual' },
      { root: 0, scale: 'Mayor', source: 'oraculo' },
      { root: 0, scale: 'Mayor', source: 'audio', confidence: 2 },
    ];
    for (const key of malos) {
      expect(commandProblem({ type: 'setProjectKey', key }), JSON.stringify(key)).not.toBeNull();
    }
    expect(commandProblem({ type: 'setProjectKey', key: LA_MENOR })).toBeNull();
  });

  it('por el store: hace y deshace', () => {
    const store = new ProjectStore(createEmptyProject());
    store.dispatch({ type: 'setProjectKey', key: LA_MENOR });
    expect(store.project.key?.root).toBe(9);
    store.undo();
    expect(store.project.key).toBeUndefined();
  });
});

describe('setProjectKey arrastra los Autotune del mixer que siguen al tema', () => {
  /** Mixer con tres Autotune: dos de fábrica (siguen a «sin tonalidad» = La menor) y uno forzado a Fa mayor. */
  function conAutotunes(): Project {
    const p = createEmptyProject();
    const slot = (id: string, params: Record<string, number>) => ({ id, kind: 'autotune' as const, enabled: true, mix: 1, params });
    applyCommand(p, { type: 'setEffect', trackIndex: 1, slotIndex: 0, slot: slot('a1', defaultEffectParams('autotune')) });
    applyCommand(p, { type: 'setEffect', trackIndex: 2, slotIndex: 3, slot: slot('a2', { speed: 0, amount: 1 }) });
    applyCommand(p, { type: 'setEffect', trackIndex: 3, slotIndex: 0, slot: slot('f', { ...defaultEffectParams('autotune'), root: 5, scale: 1 }) });
    return p;
  }
  const RE_MENOR: ProjectKey = { root: 2, scale: 'Menor natural', source: 'manual' };
  const FA_MAYOR: ProjectKey = { root: 5, scale: 'Mayor', source: 'manual' };
  const params = (p: Project, track: number, slot: number) => p.mixer[track]!.slots[slot]!.params;

  it('la traducción tonalidad → perillas: sin tonalidad La menor; la escala que no tiene, la más parecida', () => {
    expect(autotuneKeyParams(undefined)).toEqual({ root: 9, scale: 2 });
    expect(autotuneKeyParams(RE_MENOR)).toEqual({ root: 2, scale: 2 });
    expect(autotuneKeyParams({ root: 4, scale: 'Mayor', source: 'manual' })).toEqual({ root: 4, scale: 1 });
  });

  it('los que seguían la tonalidad pasan a la nueva; el forzado se queda en la suya', () => {
    const p = conAutotunes();
    applyCommand(p, { type: 'setProjectKey', key: RE_MENOR });
    expect(params(p, 1, 0)).toMatchObject({ root: 2, scale: 2 });
    expect(params(p, 2, 3)).toMatchObject({ root: 2, scale: 2 });
    expect(params(p, 3, 0)).toMatchObject({ root: 5, scale: 1 });
    // Y los que ahora siguen al tema siguen siguiéndolo en el siguiente cambio.
    applyCommand(p, { type: 'setProjectKey', key: { root: 7, scale: 'Dórico', source: 'manual' } });
    expect(params(p, 1, 0)).toMatchObject({ root: 7, scale: 5 });
    expect(autotuneFollowsKey(p.mixer[3]!.slots[0]!, p.key)).toBe(false);
  });

  it('un solo paso de undo, exacto: también con una perilla ausente y con un forzado que coincide con la nueva', () => {
    const p = conAutotunes();
    // El forzado a Fa mayor coincide con la tonalidad nueva: no se mueve, y
    // deshacer no puede tomarlo por seguidor y llevárselo a La menor.
    idaYVuelta(p, { type: 'setProjectKey', key: FA_MAYOR });
    applyCommand(p, { type: 'setProjectKey', key: FA_MAYOR });
    expect(params(p, 3, 0)).toMatchObject({ root: 5, scale: 1 });
    idaYVuelta(p, { type: 'setProjectKey', key: null });

    const store = new ProjectStore(conAutotunes());
    store.dispatch({ type: 'setProjectKey', key: RE_MENOR });
    expect(store.history).toHaveLength(1);
    store.undo();
    expect(store.project.key).toBeUndefined();
    expect(params(store.project, 1, 0)).toMatchObject({ root: 9, scale: 2 });
    expect('root' in params(store.project, 2, 3)).toBe(false);
  });

  it('sin Autotune en el mixer el inverso es el de siempre', () => {
    const p = createEmptyProject();
    expect(applyCommand(p, { type: 'setProjectKey', key: RE_MENOR })).toEqual({ type: 'setProjectKey', key: null });
  });
});

describe('setVocalTune / patchTunedNote', () => {
  it('pone y quita la afinación de un clip con undo exacto (el pool vacío no queda)', () => {
    const { p } = conClip();
    const sinNada = serializeProject(p);
    idaYVuelta(p, { type: 'setVocalTune', clipId: 'c1', tune: tune() });
    applyCommand(p, { type: 'setVocalTune', clipId: 'c1', tune: tune() });
    expect(vocalTuneOf(p, 'c1')?.notes).toHaveLength(2);
    applyCommand(p, { type: 'setVocalTune', clipId: 'c1', tune: null });
    expect(serializeProject(p)).toBe(sinNada);
  });

  it('rechaza una afinación de otro clip, de un clip o sample que no existen', () => {
    const { p } = conClip();
    expect(() => applyCommand(p, { type: 'setVocalTune', clipId: 'c1', tune: tune('otro') })).toThrow(/del clip otro/);
    expect(() => applyCommand(p, { type: 'setVocalTune', clipId: 'nope', tune: tune('nope') })).toThrow(/No existe/);
    const sinSample = { ...tune(), sourceSampleId: 'fantasma' };
    expect(() => applyCommand(p, { type: 'setVocalTune', clipId: 'c1', tune: sinSample })).toThrow(/No existe/);
  });

  it('la puerta mira estilo, rangos, ids repetidos y el tope de notas', () => {
    const base = tune();
    const malos: unknown[] = [
      { ...base, style: 'robot' },
      { ...base, retuneMs: -1 },
      { ...base, keepVariation: 1.5 },
      { ...base, notes: [{ ...base.notes[0]!, targetKey: 60.5 }] },
      { ...base, notes: [{ ...base.notes[0]!, end: 0.1 }] },
      { ...base, notes: [base.notes[0]!, { ...base.notes[1]!, id: 'n1' }] },
      { ...base, notes: Array.from({ length: 5001 }, (_, i) => ({ ...base.notes[0]!, id: `x${i}` })) },
    ];
    for (const t of malos) {
      expect(commandProblem({ type: 'setVocalTune', clipId: 'c1', tune: t })).not.toBeNull();
    }
  });

  it('patchTunedNote: cambia una nota, el inverso la devuelve, y no deja una nota imposible', () => {
    const { p } = conClip();
    applyCommand(p, { type: 'setVocalTune', clipId: 'c1', tune: tune() });
    idaYVuelta(p, { type: 'patchTunedNote', clipId: 'c1', noteId: 'n1', patch: { targetKey: 55, locked: true } });
    idaYVuelta(p, { type: 'patchTunedNote', clipId: 'c1', noteId: 'n2', patch: { bypass: true } });
    expect(() =>
      applyCommand(p, { type: 'patchTunedNote', clipId: 'c1', noteId: 'n1', patch: { end: 0.05 } }),
    ).toThrow(/Nota inválida/);
    expect(() =>
      applyCommand(p, { type: 'patchTunedNote', clipId: 'c1', noteId: 'n1', patch: { targetKey: 300 } }),
    ).toThrow(/Nota inválida/);
    expect(() =>
      applyCommand(p, { type: 'patchTunedNote', clipId: 'c1', noteId: 'zz', patch: { bypass: true } }),
    ).toThrow(/No existe/);
    // El id va en el comando, nunca en el parche.
    expect(commandProblem({ type: 'patchTunedNote', clipId: 'c1', noteId: 'n1', patch: { id: 'x' } })).not.toBeNull();
  });

  it('un arrastre de 30 parches con el mismo mergeKey es UNA entrada de undo', () => {
    const { p } = conClip();
    const store = new ProjectStore(p);
    store.dispatch({ type: 'setVocalTune', clipId: 'c1', tune: tune() });
    const antes = serializeProject(store.project);
    for (let i = 0; i < 30; i++) {
      store.dispatch(
        { type: 'patchTunedNote', clipId: 'c1', noteId: 'n1', patch: { targetKey: 50 + (i % 10) } },
        { mergeKey: 'tune:c1:n1' },
      );
    }
    store.undo();
    expect(serializeProject(store.project)).toBe(antes);
  });
});

/**
 * Ida y vuelta mirando la afinación y el clip. Borrar y restaurar una PISTA o un
 * arrangement no conserva el orden de claves de `playlistTracks` (anterior a
 * las afinaciones y ajeno a ellas), así que aquí no se compara el texto entero.
 */
function idaYVueltaAfinacion(p: Project, cmd: Command): void {
  const antes = JSON.parse(JSON.stringify(vocalTuneOf(p, 'c1'))) as VocalTune;
  const inverso = applyCommand(p, cmd);
  expect(p.clips['c1']).toBeUndefined();
  expect(vocalTuneOf(p, 'c1')).toBeUndefined();
  expect('vocalTunes' in p).toBe(false);
  const rehacer = applyCommand(p, JSON.parse(JSON.stringify(inverso)) as Command);
  expect(p.clips['c1']).toBeDefined();
  expect(vocalTuneOf(p, 'c1')).toEqual(antes);
  applyCommand(p, JSON.parse(JSON.stringify(rehacer)) as Command);
  expect(vocalTuneOf(p, 'c1')).toBeUndefined();
  expect('vocalTunes' in p).toBe(false);
}

describe('la afinación no sobrevive a su clip ni a su original', () => {
  it('removeClips se lleva la afinación del clip y el undo la devuelve en el mismo paso', () => {
    const { p } = conClip();
    applyCommand(p, { type: 'setVocalTune', clipId: 'c1', tune: tune() });
    // `idaYVuelta` termina con el comando aplicado (rehecho).
    idaYVuelta(p, { type: 'removeClips', clipIds: ['c1'] });
    expect(vocalTuneOf(p, 'c1')).toBeUndefined();
    // El pool vacío se quita: el archivo queda como si nunca se hubiera afinado.
    expect('vocalTunes' in p).toBe(false);
  });

  it('borrar un clip sin afinar sigue dando el inverso de siempre', () => {
    const { p } = conClip();
    expect(applyCommand(p, { type: 'removeClips', clipIds: ['c1'] }).type).toBe('restoreClips');
  });

  it('por el store: borrar y Ctrl+Z devuelve clip y afinación juntos', () => {
    const { p } = conClip();
    const store = new ProjectStore(p);
    store.dispatch({ type: 'setVocalTune', clipId: 'c1', tune: tune() });
    store.dispatch({ type: 'removeClips', clipIds: ['c1'] });
    expect(store.project.vocalTunes).toBeUndefined();
    store.undo();
    expect(store.project.clips['c1']).toBeDefined();
    expect(vocalTuneOf(store.project, 'c1')?.notes).toHaveLength(2);
    store.redo();
    expect(store.project.clips['c1']).toBeUndefined();
    expect(store.project.vocalTunes).toBeUndefined();
  });

  it('borrar la pista de la toma (removePlaylistTrack) también se lleva su afinación, y el undo la devuelve', () => {
    const { p, clip } = conClip();
    applyCommand(p, { type: 'setVocalTune', clipId: 'c1', tune: tune() });
    idaYVueltaAfinacion(p, { type: 'removePlaylistTrack', trackId: clip.playlistTrackId });
  });

  it('borrar el arrangement de la toma (removeArrangement) también se lleva su afinación, y el undo la devuelve', () => {
    const { p } = conClip();
    applyCommand(p, { type: 'setVocalTune', clipId: 'c1', tune: tune() });
    const arregloDeLaToma = p.arrangementOrder[0]!;
    applyCommand(p, { type: 'addArrangement', arrangement: { id: 'otro', name: 'Otro' } });
    idaYVueltaAfinacion(p, { type: 'removeArrangement', arrangementId: arregloDeLaToma });
  });

  it('borrar una pista sin afinaciones sigue dando el inverso de siempre', () => {
    const { p, clip } = conClip();
    expect(applyCommand(p, { type: 'removePlaylistTrack', trackId: clip.playlistTrackId }).type).toBe('restorePlaylistTrack');
  });

  it('unregisterSample del ORIGINAL se lleva la afinación; el inverso la devuelve', () => {
    const { p } = conClip();
    applyCommand(p, { type: 'setVocalTune', clipId: 'c1', tune: tune() });
    // `idaYVuelta` termina con el comando aplicado (rehecho).
    idaYVuelta(p, { type: 'unregisterSample', sampleId: 's1' });
    expect(vocalTuneOf(p, 'c1')).toBeUndefined();
  });

  it('unregisterSample del RESULTADO solo quita esa caché: las notas y el original se quedan', () => {
    const { p } = conClip();
    applyCommand(p, {
      type: 'registerSample',
      sample: { id: 's2', name: 'voz · afinado', path: '/tmp/a.wav', hash: 'h2', duration: 8 },
    });
    applyCommand(p, { type: 'setVocalTune', clipId: 'c1', tune: { ...tune(), resultSampleId: 's2' } });
    idaYVuelta(p, { type: 'unregisterSample', sampleId: 's2' });
    const quedan = vocalTuneOf(p, 'c1');
    expect(quedan?.sourceSampleId).toBe('s1');
    expect(quedan?.notes).toHaveLength(2);
    expect(quedan && 'resultSampleId' in quedan).toBe(false);
  });
});

describe('.orbit: tonalidad y afinaciones', () => {
  it('un .orbit sin `key` ni `vocalTunes` valida y abre igual (no se rellenan)', () => {
    const p = createEmptyProject();
    const json = serializeProject(p);
    expect(findProjectProblems(JSON.parse(json) as Record<string, unknown>)).toEqual([]);
    const abierto = parseProject(json);
    expect(abierto.key).toBeUndefined();
    expect(abierto.vocalTunes).toBeUndefined();
    expect(serializeProject(abierto)).toBe(json);
  });

  it('sobreviven a guardar y abrir', () => {
    const { p } = conClip();
    applyCommand(p, { type: 'setProjectKey', key: LA_MENOR });
    applyCommand(p, { type: 'setVocalTune', clipId: 'c1', tune: tune() });
    const abierto = parseProject(serializeProject(p));
    expect(abierto.key).toEqual(LA_MENOR);
    expect(abierto.vocalTunes?.['c1']?.notes.map((n) => n.targetKey)).toEqual([57, 60]);
  });

  it('una tonalidad rota se quita y una afinación rota o huérfana se poda, sin tumbar el archivo', () => {
    const { p } = conClip();
    const raw = JSON.parse(serializeProject(p)) as Record<string, unknown>;
    raw.key = { root: 14, scale: 'Mayor', source: 'manual' };
    raw.vocalTunes = {
      c1: { ...tune(), notes: [{ id: 'n', start: 2, end: 1, detectedCents: 0, targetKey: 60 }] },
      huerfano: tune('huerfano'),
    };
    expect(findProjectProblems(raw)).toEqual([]);
    const abierto = parseProject(JSON.stringify(raw));
    expect(abierto.key).toBeUndefined();
    expect(abierto.vocalTunes).toBeUndefined();
  });

  it('`__proto__` en el pool no llega al prototipo', () => {
    const { p } = conClip();
    const json = serializeProject(p).replace(/}\s*$/, `,"vocalTunes":{"__proto__":${JSON.stringify(tune('__proto__'))}}}`);
    const abierto = parseProject(json);
    expect(({} as Record<string, unknown>)['clipId']).toBeUndefined();
    expect(abierto.vocalTunes).toBeUndefined();
  });
});

describe('reglas puras de la tonalidad', () => {
  it('clases de altura y nombre', () => {
    expect(projectKeyPitchClasses(LA_MENOR)).toEqual([9, 11, 0, 2, 4, 5, 7]);
    expect(projectKeyLabel(LA_MENOR)).toBe('La menor natural');
    expect(projectKeyLabel({ root: 2, scale: 'Dórico', source: 'manual' })).toBe('Re dórico');
  });

  it('de detección a modelo: menor = menor natural, confianza acotada', () => {
    expect(projectKeyFromDetection(9, 'minor', 'midi', 1.4)).toEqual({
      root: 9, scale: 'Menor natural', source: 'midi', confidence: 1,
    });
    expect(projectKeyFromDetection(-3, 'major', 'audio').root).toBe(9);
  });

  it('local > tema > detectada; una manual no la pisa ninguna detección', () => {
    const detectada = projectKeyFromDetection(0, 'major', 'audio', 0.99);
    expect(resolveTuneKey(null, { key: LA_MENOR }, detectada)).toBe(LA_MENOR);
    expect(resolveTuneKey(detectada, { key: LA_MENOR }, null)).toBe(detectada);
    expect(resolveTuneKey(undefined, {}, detectada)).toBe(detectada);
    expect(detectionMayReplaceKey(LA_MENOR, detectada)).toBe(false);
    expect(detectionMayReplaceKey(undefined, detectada)).toBe(true);
    expect(detectionMayReplaceKey(projectKeyFromDetection(0, 'major', 'audio', 0.5), detectada)).toBe(true);
  });
});

describe('qué sample se analiza al volver a afinar', () => {
  it('el original si lo que suena es el resultado; lo que suena si el clip se editó después', () => {
    const afinada = { ...tune(), resultSampleId: 'afinado' };
    expect(tuneSourceOf(afinada, { sampleId: 'afinado' })).toBe('s1');
    // Normalizar o invertir el clip afinado cambia su sample: volver a 's1'
    // tiraría esa edición sin avisar.
    expect(tuneSourceOf(afinada, { sampleId: 'normalizado' })).toBe('normalizado');
    expect(tuneSourceOf({ sourceSampleId: 's1' }, { sampleId: 'otro' })).toBe('otro');
    expect(tuneSourceOf(null, { sampleId: 's1' })).toBe('s1');
    const { p, clip } = conClip();
    expect(tuneSourceSampleId(p, clip)).toBe('s1');
    applyCommand(p, {
      type: 'registerSample',
      sample: { id: 'afinado', name: 'voz afinada.wav', path: '/tmp/a.wav', hash: 'a', duration: 8 },
    });
    applyCommand(p, { type: 'patchClips', patches: [{ id: 'c1', sampleId: 'afinado' }] });
    applyCommand(p, { type: 'setVocalTune', clipId: 'c1', tune: afinada });
    expect(tuneSourceSampleId(p, p.clips['c1']!)).toBe('s1');
  });
});
