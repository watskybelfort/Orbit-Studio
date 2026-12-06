/**
 * Aritmética del teleprompter (`model/lyrics.ts`): de segundos del sample a
 * beats de la canción con la MISMA relación que el motor lee un clip de audio
 * (`engine/src/kernel-core.ts`), y las ediciones puras de letra.
 *
 * Los números de los casos están elegidos para hacerse de cabeza: a 120 BPM un
 * beat es medio segundo, así que un segundo de sample son dos beats.
 */

import { describe, expect, it } from 'vitest';
import {
  activeWordAt,
  applyCommand,
  autoLineBreaks,
  createEmptyProject,
  prompterLines,
  replaceTranscriptRange,
  shiftTranscriptRange,
  toggleLineBreak,
  type Clip,
  type Project,
  type Transcript,
} from '../src/index';

const LETRA: Transcript = {
  sampleId: 's1',
  words: [
    { text: 'hola', start: 0.5, end: 0.9 },
    { text: 'mundo', start: 1.0, end: 1.6, br: true },
    { text: 'otra', start: 2.0, end: 2.3 },
  ],
};

/** Proyecto a 120 BPM con un sample de 10 s transcrito y la primera pista. */
function base(): { p: Project; track: string } {
  const p = createEmptyProject();
  applyCommand(p, { type: 'setTempo', tempo: 120 });
  applyCommand(p, {
    type: 'registerSample',
    sample: { id: 's1', name: 'voz', path: '/v.wav', hash: 'h', duration: 10 },
  });
  applyCommand(p, { type: 'setTranscript', sampleId: 's1', transcript: LETRA });
  return { p, track: Object.keys(p.playlistTracks)[0]! };
}

function audio(track: string, extra: Partial<Clip> & { id: string }): Clip {
  return {
    kind: 'audio',
    playlistTrackId: track,
    start: 0,
    length: 20,
    muted: false,
    sampleId: 's1',
    ...extra,
  };
}

/** Las líneas reducidas a lo que se lee: texto y beats redondeados. */
function leer(p: Project, track: string): { clip: string; texto: string; desde: number; hasta: number }[] {
  const r = (x: number) => Math.round(x * 1e6) / 1e6;
  return prompterLines(p, track).map((l) => ({
    clip: l.clipId,
    texto: l.words.map((w) => w.text).join(' '),
    desde: r(l.start),
    hasta: r(l.end),
  }));
}

describe('prompterLines', () => {
  it('clip desplazado: los segundos del sample caen en su beat, y las líneas se cortan en br', () => {
    const { p, track } = base();
    applyCommand(p, { type: 'addClips', clips: [audio(track, { id: 'c1', start: 8 })] });
    expect(leer(p, track)).toEqual([
      { clip: 'c1', texto: 'hola mundo', desde: 9, hasta: 11.2 },
      { clip: 'c1', texto: 'otra', desde: 12, hasta: 12.6 },
    ]);
    const palabra = prompterLines(p, track)[0]!.words[1]!;
    expect(palabra).toMatchObject({ text: 'mundo', clipId: 'c1', sampleId: 's1', index: 1 });
  });

  it('recortado con audioOffset: lo de antes del offset no se ve, y el resto se corre', () => {
    const { p, track } = base();
    applyCommand(p, { type: 'addClips', clips: [audio(track, { id: 'c1', start: 0, audioOffset: 1.0 })] });
    expect(leer(p, track)).toEqual([
      { clip: 'c1', texto: 'mundo', desde: 0, hasta: 1.2 },
      { clip: 'c1', texto: 'otra', desde: 2, hasta: 2.6 },
    ]);
  });

  it('recortado por el final: la palabra que el clip corta se acorta, la que no llega no está', () => {
    const { p, track } = base();
    // 2.2 beats = 1.1 s: "mundo" (1.0–1.6) suena solo hasta 1.1; "otra" no suena.
    applyCommand(p, { type: 'addClips', clips: [audio(track, { id: 'c1', start: 4, length: 2.2 })] });
    expect(leer(p, track)).toEqual([{ clip: 'c1', texto: 'hola mundo', desde: 5, hasta: 6.2 }]);
  });

  it('con stretch: la fuente se lee a srcSec/clipSec, igual que el kernel', () => {
    const { p, track } = base();
    // 10 s de sample en 10 beats (5 s): ratio 2, cada segundo de sample es UN beat.
    applyCommand(p, {
      type: 'addClips',
      clips: [audio(track, { id: 'c1', start: 0, length: 10, audioStretch: true })],
    });
    expect(leer(p, track)).toEqual([
      { clip: 'c1', texto: 'hola mundo', desde: 0.5, hasta: 1.6 },
      { clip: 'c1', texto: 'otra', desde: 2, hasta: 2.3 },
    ]);
  });

  it('con stretch y audioSourceLength: la ventana de fuente es la del corte', () => {
    const { p, track } = base();
    // Pieza cortada: 2 s de fuente desde el segundo 1, estirados a 8 beats (4 s): ratio 0.5.
    applyCommand(p, {
      type: 'addClips',
      clips: [audio(track, { id: 'c1', start: 0, length: 8, audioStretch: true, audioOffset: 1, audioSourceLength: 2 })],
    });
    expect(leer(p, track)).toEqual([
      { clip: 'c1', texto: 'mundo', desde: 0, hasta: 2.4 },
      { clip: 'c1', texto: 'otra', desde: 4, hasta: 5.2 },
    ]);
  });

  it('el pitch no mueve la letra (solo cambia la velocidad dentro del grain)', () => {
    const { p, track } = base();
    applyCommand(p, { type: 'addClips', clips: [audio(track, { id: 'c1', start: 8, audioPitch: 5 })] });
    expect(leer(p, track)[0]).toMatchObject({ desde: 9, hasta: 11.2 });
  });

  it('un marcador de tempo cambia dónde cae la palabra, como en el motor', () => {
    const { p, track } = base();
    // Desde el beat 4, 60 BPM: el beat 8 está en el segundo 2 + 4 = 6, y medio
    // segundo de sample después es el beat 8.5 (a 60 BPM, un beat por segundo).
    applyCommand(p, { type: 'addMarker', marker: { id: 'm1', time: 4, name: 'lento', color: 'rojo', tempo: 60 } });
    applyCommand(p, { type: 'addClips', clips: [audio(track, { id: 'c1', start: 8 })] });
    expect(leer(p, track)[0]).toMatchObject({ desde: 8.5, hasta: 9.6 });
  });

  it('muteado no se lee; de dos tomas, solo la que suena', () => {
    const { p, track } = base();
    applyCommand(p, {
      type: 'registerSample',
      sample: { id: 's2', name: 'toma2', path: '/t2.wav', hash: 'h2', duration: 10 },
    });
    applyCommand(p, {
      type: 'setTranscript',
      sampleId: 's2',
      transcript: { sampleId: 's2', words: [{ text: 'buena', start: 0, end: 0.5 }] },
    });
    // Comping del repo: elegir una toma mutea a las que se pisan con ella.
    applyCommand(p, {
      type: 'addClips',
      clips: [
        audio(track, { id: 'mala', start: 0, muted: true, lane: 0 }),
        audio(track, { id: 'buena', start: 0, sampleId: 's2', lane: 1 }),
      ],
    });
    expect(leer(p, track)).toEqual([{ clip: 'buena', texto: 'buena', desde: 0, hasta: 1 }]);
  });

  it('dos clips del mismo sample: líneas de los dos, ordenadas, y la línea no cruza de clip', () => {
    const { p, track } = base();
    // Sin br al final de la letra, "otra" del primer clip NO se junta con la del segundo.
    applyCommand(p, {
      type: 'addClips',
      clips: [audio(track, { id: 'b', start: 32 }), audio(track, { id: 'a', start: 0, length: 6 })],
    });
    expect(leer(p, track).map((l) => [l.clip, l.texto, l.desde])).toEqual([
      ['a', 'hola mundo', 1],
      ['a', 'otra', 4],
      ['b', 'hola mundo', 33],
      ['b', 'otra', 36],
    ]);
  });

  it('ignora otras pistas, patrones, samples sin letra y pistas que no existen', () => {
    const { p, track } = base();
    const otra = Object.keys(p.playlistTracks)[1]!;
    applyCommand(p, {
      type: 'registerSample',
      sample: { id: 's3', name: 'sin', path: '/s.wav', hash: 'h3', duration: 4 },
    });
    applyCommand(p, {
      type: 'addClips',
      clips: [
        audio(otra, { id: 'otra-pista' }),
        audio(track, { id: 'sin-letra', sampleId: 's3' }),
        { id: 'pat', kind: 'pattern', playlistTrackId: track, start: 0, length: 4, muted: false, patternId: p.patternOrder[0] },
      ],
    });
    expect(prompterLines(p, track)).toEqual([]);
    expect(prompterLines(p, 'no-existe')).toEqual([]);
  });

  it('no muta el proyecto', () => {
    const { p, track } = base();
    applyCommand(p, { type: 'addClips', clips: [audio(track, { id: 'c1', start: 8 })] });
    const antes = JSON.stringify(p);
    prompterLines(p, track);
    expect(JSON.stringify(p)).toBe(antes);
  });
});

describe('activeWordAt', () => {
  const { p, track } = base();
  applyCommand(p, { type: 'addClips', clips: [audio(track, { id: 'c1', start: 8 })] });
  // Línea 0: hola [9, 9.8), mundo [10, 11.2). Línea 1: otra [12, 12.6).
  const lines = prompterLines(p, track);

  it('resalta la palabra que suena', () => {
    expect(activeWordAt(lines, 9)).toEqual({ line: 0, word: 0 });
    expect(activeWordAt(lines, 10.5)).toEqual({ line: 0, word: 1 });
    expect(activeWordAt(lines, 12.1)).toEqual({ line: 1, word: 0 });
  });

  it('en el hueco entre dos palabras sigue la anterior', () => {
    expect(activeWordAt(lines, 9.9)).toEqual({ line: 0, word: 0 });
  });

  it('fuera de toda línea, null (antes, entre líneas, después, basura)', () => {
    expect(activeWordAt(lines, 8.9)).toBeNull();
    expect(activeWordAt(lines, 11.5)).toBeNull();
    expect(activeWordAt(lines, 12.6)).toBeNull();
    expect(activeWordAt(lines, Number.NaN)).toBeNull();
    expect(activeWordAt([], 10)).toBeNull();
  });

  it('con muchas líneas encuentra la buena (bisección)', () => {
    const muchas = Array.from({ length: 1000 }, (_, i) => ({
      clipId: 'c',
      start: i * 2,
      end: i * 2 + 1,
      words: [
        { text: 'a', start: i * 2, end: i * 2 + 0.5, clipId: 'c', sampleId: 's', index: 0 },
        { text: 'b', start: i * 2 + 0.5, end: i * 2 + 1, clipId: 'c', sampleId: 's', index: 1 },
      ],
    }));
    expect(activeWordAt(muchas, 1234.7)).toEqual({ line: 617, word: 1 });
    expect(activeWordAt(muchas, 1235.5)).toBeNull();
  });
});

describe('edición de letra', () => {
  const r = (t: Transcript) =>
    t.words.map((w) => [w.text, Math.round(w.start * 1e4) / 1e4, Math.round(w.end * 1e4) / 1e4, w.br === true]);

  it('replaceTranscriptRange reparte el tramo por caracteres y conserva el br', () => {
    const t = replaceTranscriptRange(LETRA, 0, 2, 'ab abcd');
    // Tramo 0.5–1.6 (1.1 s) para 2 + 4 caracteres.
    expect(r(t)).toEqual([
      ['ab', 0.5, 0.8667, false],
      ['abcd', 0.8667, 1.6, true],
      ['otra', 2, 2.3, false],
    ]);
    expect(t.words[1]!.end).toBe(1.6); // exacto: no se solapa con la vecina
    expect(LETRA.words.map((w) => w.text)).toEqual(['hola', 'mundo', 'otra']);
  });

  it('replaceTranscriptRange: vacío borra, \\n parte la línea, y from==to inserta', () => {
    expect(r(replaceTranscriptRange(LETRA, 0, 2, '   '))).toEqual([['otra', 2, 2.3, false]]);
    expect(r(replaceTranscriptRange(LETRA, 0, 2, 'uno\ndos tres')).map((w) => [w[0], w[3]])).toEqual([
      ['uno', true],
      ['dos', false],
      ['tres', true],
      ['otra', false],
    ]);
    expect(r(replaceTranscriptRange(LETRA, 2, 2, 'eh'))).toEqual([
      ['hola', 0.5, 0.9, false],
      ['mundo', 1, 1.6, true],
      ['eh', 1.6, 1.6, false],
      ['otra', 2, 2.3, false],
    ]);
  });

  it('toggleLineBreak pone y QUITA la clave, sin mutar el original', () => {
    const con = toggleLineBreak(LETRA, 0);
    expect(con.words[0]!.br).toBe(true);
    const sin = toggleLineBreak(LETRA, 1);
    expect('br' in sin.words[1]!).toBe(false);
    expect(toggleLineBreak(LETRA, 99)).toEqual(LETRA);
    expect(LETRA.words[1]!.br).toBe(true);
    expect('br' in LETRA.words[0]!).toBe(false);
  });

  it('shiftTranscriptRange no sale de 0 ni pisa a la vecina', () => {
    expect(r(shiftTranscriptRange(LETRA, 2, 3, -1))[2]).toEqual(['otra', 1.6, 1.9, false]);
    expect(r(shiftTranscriptRange(LETRA, 0, 1, -5))[0]).toEqual(['hola', 0, 0.4, false]);
    expect(r(shiftTranscriptRange(LETRA, 0, 2, 1)).slice(0, 2)).toEqual([
      ['hola', 0.9, 1.3, false],
      ['mundo', 1.4, 2, true],
    ]);
    expect(r(shiftTranscriptRange(LETRA, 2, 3, 100))[2]).toEqual(['otra', 102, 102.3, false]);
    expect(LETRA.words[2]!.start).toBe(2);
  });

  it('autoLineBreaks corta en puntuación, pausas y por número de palabras', () => {
    const cruda: Transcript = {
      sampleId: 's1',
      words: [
        { text: 'a', start: 0, end: 0.2, br: true },
        { text: 'b', start: 0.3, end: 0.5 },
        { text: 'c.', start: 0.6, end: 0.8 },
        { text: 'd', start: 0.9, end: 1.0 },
        { text: 'e', start: 2.0, end: 2.1 },
        { text: 'f', start: 2.2, end: 2.3 },
        { text: 'g', start: 2.4, end: 2.5 },
        { text: 'h?', start: 2.6, end: 2.7 },
      ],
    };
    const conBr = (t: Transcript) => t.words.filter((w) => w.br).map((w) => w.text);
    // Por defecto: tras "c." (punto) y tras "d" (pausa de 1 s); el br viejo de "a"
    // se descarta y la última nunca lleva salto.
    expect(conBr(autoLineBreaks(cruda))).toEqual(['c.', 'd']);
    expect(conBr(autoLineBreaks(cruda, { maxWords: 2 }))).toEqual(['b', 'c.', 'd', 'f']);
    expect(conBr(autoLineBreaks(cruda, { gapSeconds: 0.05 }))).toEqual(['a', 'b', 'c.', 'd', 'e', 'f', 'g']);
    expect(cruda.words[0]!.br).toBe(true);
  });
});
