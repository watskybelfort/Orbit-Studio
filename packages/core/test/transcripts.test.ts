/**
 * Transcripciones (letra por sample) y pista del teleprompter: el modelo, los
 * comandos con su undo y las dos puertas (bus/sala y `.orbit`).
 *
 * Lo que se fija aquí es lo que una regresión rompería EN SILENCIO: que deshacer
 * quitar un sample devuelva también su letra, que borrar la pista del
 * teleprompter lo suelte y el undo lo enganche, que un archivo viejo abra, que
 * una letra rota no tumbe la canción y que nada de esto abra la puerta a
 * `__proto__`.
 */

import { describe, expect, it } from 'vitest';
import {
  applyCommand,
  commandProblem,
  createEmptyProject,
  findProjectProblems,
  MAX_TRANSCRIPT_WORDS,
  parseProject,
  ProjectStore,
  serializeProject,
  type Command,
  type Project,
  type SampleRef,
  type Transcript,
} from '../src/index';

function sample(id = 's1'): SampleRef {
  return { id, name: 'voz.wav', path: '/tmp/voz.wav', hash: 'h', duration: 10 };
}

function transcript(sampleId = 's1'): Transcript {
  return {
    sampleId,
    language: 'es',
    model: 'whisper-small',
    words: [
      { text: 'hola', start: 0.5, end: 0.9 },
      { text: 'mundo', start: 1.0, end: 1.6, br: true },
      { text: 'otra', start: 2.0, end: 2.3 },
    ],
  };
}

function conSample(): Project {
  const p = createEmptyProject();
  applyCommand(p, { type: 'registerSample', sample: sample() });
  return p;
}

/** Aplicar y deshacer deja el proyecto byte a byte; rehacer vuelve al aplicado. */
function idaYVuelta(p: Project, cmd: Command): void {
  const antes = serializeProject(p);
  const inverso = applyCommand(p, cmd);
  const despues = serializeProject(p);
  // El inverso viaja por la sala serializado: tiene que sobrevivir al JSON.
  const rehacer = applyCommand(p, JSON.parse(JSON.stringify(inverso)) as Command);
  expect(serializeProject(p)).toBe(antes);
  applyCommand(p, JSON.parse(JSON.stringify(rehacer)) as Command);
  expect(serializeProject(p)).toBe(despues);
}

describe('setTranscript', () => {
  it('poner, cambiar y quitar son reversibles', () => {
    const p = conSample();
    idaYVuelta(p, { type: 'setTranscript', sampleId: 's1', transcript: transcript() });
    applyCommand(p, { type: 'setTranscript', sampleId: 's1', transcript: transcript() });
    const otra = { ...transcript(), words: [{ text: 'cambio', start: 0, end: 1 }] };
    idaYVuelta(p, { type: 'setTranscript', sampleId: 's1', transcript: otra });
    idaYVuelta(p, { type: 'setTranscript', sampleId: 's1', transcript: null });
  });

  it('el inverso de la primera letra es quitarla, y deshacer no deja la clave', () => {
    const p = conSample();
    const inv = applyCommand(p, { type: 'setTranscript', sampleId: 's1', transcript: transcript() });
    expect(inv).toEqual({ type: 'setTranscript', sampleId: 's1', transcript: null });
    applyCommand(p, inv);
    expect(Object.keys(p.transcripts)).toEqual([]);
  });

  it('rechaza la letra de un sample que no existe, sin tocar nada', () => {
    const p = createEmptyProject();
    const antes = serializeProject(p);
    expect(() =>
      applyCommand(p, { type: 'setTranscript', sampleId: 's1', transcript: transcript() }),
    ).toThrow(/No existe: sample s1/);
    expect(serializeProject(p)).toBe(antes);
    // Quitar siempre se puede: es como se limpia una huérfana de un merge.
    expect(() => applyCommand(p, { type: 'setTranscript', sampleId: 's1', transcript: null })).not.toThrow();
  });

  it('rechaza una letra que dice ser de otro sample', () => {
    const p = conSample();
    applyCommand(p, { type: 'registerSample', sample: sample('s2') });
    expect(() =>
      applyCommand(p, { type: 'setTranscript', sampleId: 's1', transcript: transcript('s2') }),
    ).toThrow(/es del sample s2, no del s1/);
  });

  it('la etiqueta del historial lo dice', () => {
    const store = new ProjectStore(conSample());
    store.dispatch({ type: 'setTranscript', sampleId: 's1', transcript: transcript() });
    expect(store.history.at(-1)?.label).toBe('Editar letra');
    store.dispatch({ type: 'setTranscript', sampleId: 's1', transcript: null });
    expect(store.history.at(-1)?.label).toBe('Quitar letra');
  });
});

describe('setPrompterTrack', () => {
  it('poner y quitar son reversibles, y ausente vuelve a ser ausente', () => {
    const p = createEmptyProject();
    const pista = Object.keys(p.playlistTracks)[0]!;
    expect('prompterTrackId' in p).toBe(false);
    idaYVuelta(p, { type: 'setPrompterTrack', trackId: pista });
    applyCommand(p, { type: 'setPrompterTrack', trackId: pista });
    expect(p.prompterTrackId).toBe(pista);
    idaYVuelta(p, { type: 'setPrompterTrack', trackId: null });
    applyCommand(p, { type: 'setPrompterTrack', trackId: null });
    expect('prompterTrackId' in p).toBe(false);
  });

  it('rechaza una pista que no existe', () => {
    const p = createEmptyProject();
    expect(() => applyCommand(p, { type: 'setPrompterTrack', trackId: 'nada' })).toThrow(
      /No existe: pista nada/,
    );
    expect('prompterTrackId' in p).toBe(false);
  });
});

describe('datos dependientes: el undo lo devuelve todo', () => {
  it('quitar un sample se lleva su letra, y deshacer devuelve los dos', () => {
    const store = new ProjectStore(conSample());
    store.dispatch({ type: 'setTranscript', sampleId: 's1', transcript: transcript() });
    const conLetra = serializeProject(store.project);

    store.dispatch({ type: 'unregisterSample', sampleId: 's1' });
    expect(store.project.samples['s1']).toBeUndefined();
    expect(store.project.transcripts['s1']).toBeUndefined();

    store.undo();
    expect(serializeProject(store.project)).toBe(conLetra);
    store.redo();
    expect(store.project.transcripts['s1']).toBeUndefined();
    store.undo();
    expect(serializeProject(store.project)).toBe(conLetra);
  });

  it('el inverso de quitar un sample sin letra no inventa ninguna', () => {
    const p = conSample();
    const inv = applyCommand(p, { type: 'unregisterSample', sampleId: 's1' });
    expect(inv).toEqual({ type: 'registerSample', sample: sample() });
  });

  it('registerSample con letra: la letra tiene que ser de ESE sample y no pisar otra', () => {
    const p = createEmptyProject();
    expect(() =>
      applyCommand(p, { type: 'registerSample', sample: sample(), transcript: transcript('otro') }),
    ).toThrow(/es del sample otro/);
    expect(p.samples['s1']).toBeUndefined();
  });

  it('borrar la pista del teleprompter lo suelta, y deshacer lo engancha', () => {
    const store = new ProjectStore();
    const pista = Object.keys(store.project.playlistTracks)[0]!;
    store.dispatch({ type: 'setPrompterTrack', trackId: pista });
    const antes = serializeProject(store.project);

    store.dispatch({ type: 'removePlaylistTrack', trackId: pista });
    expect('prompterTrackId' in store.project).toBe(false);
    store.undo();
    // Comparación por contenido y no byte a byte: restaurar una pista la vuelve a
    // poner al FINAL del pool (es así desde siempre, el orden de un pool no
    // significa nada), y eso cambia el orden de las claves serializadas.
    expect(JSON.parse(serializeProject(store.project))).toEqual(JSON.parse(antes));
    expect(store.project.prompterTrackId).toBe(pista);
  });

  it('borrar OTRA pista no toca el teleprompter ni lo mete en el inverso', () => {
    const p = createEmptyProject();
    const [pista, otra] = Object.keys(p.playlistTracks);
    applyCommand(p, { type: 'setPrompterTrack', trackId: pista! });
    const inv = applyCommand(p, { type: 'removePlaylistTrack', trackId: otra! });
    expect(p.prompterTrackId).toBe(pista);
    expect('prompter' in inv).toBe(false);
  });

  it('borrar el arrangement de la pista del teleprompter: igual', () => {
    const store = new ProjectStore();
    store.dispatch({ type: 'addArrangement', arrangement: { id: 'a2', name: 'B' } });
    store.dispatch({
      type: 'addPlaylistTrack',
      track: { id: 't2', arrangementId: 'a2', name: 'Voz', color: 'rojo', height: 56, muted: false, order: 0 },
    });
    store.dispatch({ type: 'setPrompterTrack', trackId: 't2' });
    const antes = serializeProject(store.project);
    store.dispatch({ type: 'removeArrangement', arrangementId: 'a2' });
    expect('prompterTrackId' in store.project).toBe(false);
    store.undo();
    expect(serializeProject(store.project)).toBe(antes);
  });
});

describe('la forma del comando (la puerta de la sala)', () => {
  const cmd = (t: unknown) => ({ type: 'setTranscript', sampleId: 's1', transcript: t });

  it('acepta una letra bien formada y el null', () => {
    expect(commandProblem(cmd(transcript()))).toBeNull();
    expect(commandProblem(cmd(null))).toBeNull();
    expect(commandProblem({ type: 'setPrompterTrack', trackId: null })).toBeNull();
    expect(commandProblem({ type: 'setPrompterTrack', trackId: 't1' })).toBeNull();
  });

  it('rechaza basura con el campo nombrado', () => {
    const malas: [unknown, RegExp][] = [
      [{ sampleId: 's1' }, /words/],
      [{ sampleId: 's1', words: [null] }, /words\[0\]/],
      [{ sampleId: 's1', words: [{ text: 'a', start: -1, end: 1 }] }, /start.*≥ 0/],
      [{ sampleId: 's1', words: [{ text: 'a', start: 2, end: 1 }] }, /end.*≥ start/],
      [{ sampleId: 's1', words: [{ text: 'a', start: Number.NaN, end: 1 }] }, /start.*número/],
      [{ sampleId: 's1', words: [{ text: 'a', start: 0, end: Infinity }] }, /end.*número/],
      [{ sampleId: 's1', words: [{ text: 'x'.repeat(201), start: 0, end: 1 }] }, /200 caracteres/],
      [{ sampleId: 's1', words: [{ text: 7, start: 0, end: 1 }] }, /text.*cadena/],
      [{ sampleId: 's1', words: [{ text: 'a', start: 0, end: 1, br: 'sí' }] }, /br.*booleano/],
      [{ sampleId: 's1', language: 'e'.repeat(65), words: [] }, /language/],
      [{ sampleId: 1, words: [] }, /sampleId/],
    ];
    for (const [t, motivo] of malas) expect(commandProblem(cmd(t))).toMatch(motivo);
    expect(commandProblem({ type: 'setPrompterTrack', trackId: 5 })).toMatch(/trackId/);
    expect(commandProblem({ type: 'setPrompterTrack' })).toMatch(/trackId/);
  });

  it('el tope de palabras se mira ANTES de recorrerlas', () => {
    const words = Array.from({ length: MAX_TRANSCRIPT_WORDS + 1 }, () => null);
    // Con `null` dentro, si se recorriera antes de contar, el problema sería la
    // palabra 0 y no la cuenta.
    expect(commandProblem(cmd({ sampleId: 's1', words }))).toMatch(/como mucho 20000 palabras/);
    const justo = Array.from({ length: MAX_TRANSCRIPT_WORDS }, (_, i) => ({ text: 'a', start: i, end: i }));
    expect(commandProblem(cmd({ sampleId: 's1', words: justo }))).toBeNull();
  });

  it('ids reservados: se rechazan antes de mutar, y el prototipo queda intacto', () => {
    for (const id of ['__proto__', 'constructor', 'toString']) {
      const store = new ProjectStore(conSample());
      const antes = serializeProject(store.project);
      expect(() =>
        store.dispatch({ type: 'setTranscript', sampleId: id, transcript: { sampleId: id, words: [] } }),
      ).toThrow(new RegExp(id));
      expect(() => store.dispatch({ type: 'setPrompterTrack', trackId: id })).toThrow(new RegExp(id));
      expect(serializeProject(store.project)).toBe(antes);
    }
    expect(Object.prototype.hasOwnProperty.call(Object.prototype, 'words')).toBe(false);
    expect(Object.getPrototypeOf(createEmptyProject().transcripts)).toBe(null);
  });
});

describe('formato .orbit', () => {
  /** Proyecto con sample, letra y teleprompter, ya serializado y re-parseado. */
  function completo(): Record<string, unknown> {
    const p = conSample();
    applyCommand(p, { type: 'setTranscript', sampleId: 's1', transcript: transcript() });
    applyCommand(p, { type: 'setPrompterTrack', trackId: Object.keys(p.playlistTracks)[0]! });
    return JSON.parse(serializeProject(p)) as Record<string, unknown>;
  }

  it('ida y vuelta conserva la letra y el teleprompter', () => {
    const data = completo();
    const p = parseProject(JSON.stringify(data));
    expect(p.transcripts['s1']).toEqual(transcript());
    expect(p.prompterTrackId).toBe(data.prompterTrackId);
    expect(serializeProject(p)).toBe(JSON.stringify(data, null, 1));
  });

  it('un .orbit de antes (sin transcripts ni teleprompter) abre', () => {
    const data = completo();
    delete data.transcripts;
    delete data.prompterTrackId;
    expect(findProjectProblems(data)).toEqual([]);
    const p = parseProject(JSON.stringify(data));
    expect(p.transcripts).toEqual({});
    expect(Object.getPrototypeOf(p.transcripts)).toBe(null);
    expect('prompterTrackId' in p).toBe(false);
  });

  it('una letra huérfana se poda; un teleprompter a una pista que no existe se quita', () => {
    const data = completo();
    delete (data.samples as Record<string, unknown>)['s1'];
    data.prompterTrackId = 'no-existe';
    const p = parseProject(JSON.stringify(data));
    expect(p.transcripts).toEqual({});
    expect('prompterTrackId' in p).toBe(false);
  });

  it('una letra rota se cae ELLA SOLA: la canción abre', () => {
    const data = completo();
    applyCommandToData(data, (p) => {
      applyCommand(p, { type: 'registerSample', sample: sample('s2') });
    });
    const pool = data.transcripts as Record<string, unknown>;
    pool['s2'] = { sampleId: 's2', words: [{ text: 'a', start: 5, end: 1 }] };
    const p = parseProject(JSON.stringify(data));
    expect(Object.keys(p.transcripts)).toEqual(['s1']);
  });

  it('una sampleId que no coincide con la clave se alinea a la clave', () => {
    const data = completo();
    ((data.transcripts as Record<string, Record<string, unknown>>)['s1']!).sampleId = 'otro';
    const p = parseProject(JSON.stringify(data));
    expect(p.transcripts['s1']?.sampleId).toBe('s1');
  });

  it('un pool que no es pool sí es un problema del archivo', () => {
    const data = completo();
    data.transcripts = 42;
    expect(findProjectProblems(data)).toContainEqual({
      field: 'transcripts',
      expected: 'un mapa de entidades',
    });
    expect(() => parseProject(JSON.stringify(data))).toThrow(/transcripts/);
  });

  it('la clave "__proto__" en el pool de letras no llega', () => {
    const data = completo();
    (data.transcripts as Record<string, unknown>)['__proto__'] = { sampleId: '__proto__', words: [] };
    const p = parseProject(JSON.stringify(data));
    expect(Object.prototype.hasOwnProperty.call(p.transcripts, '__proto__')).toBe(false);
    expect(Object.getPrototypeOf(p.transcripts)).toBe(null);
  });
});

/** Aplica comandos a un proyecto ya serializado y deja el JSON resultante en `data`. */
function applyCommandToData(data: Record<string, unknown>, fn: (p: Project) => void): void {
  const p = parseProject(JSON.stringify(data));
  fn(p);
  const nuevo = JSON.parse(serializeProject(p)) as Record<string, unknown>;
  for (const k of Object.keys(data)) delete data[k];
  Object.assign(data, nuevo);
}
