/**
 * Las reglas del teleprompter que no son dibujo (`editors/prompter/prompter-model.ts`).
 *
 * El caso que más importa es el del clip RECORTADO: una línea que viene de un
 * clip que solo enseña la segunda mitad del audio tiene índices de transcript
 * que no empiezan en 0, y editar "la línea" tiene que tocar esas palabras y no
 * las primeras del sample.
 *
 * A 120 BPM un beat es medio segundo: un segundo de sample son dos beats.
 */

import { describe, expect, it } from 'vitest';
import {
  applyCommand,
  createEmptyProject,
  prompterLines,
  ProjectStore,
  type Clip,
  type Project,
  type Transcript,
} from '@orbit/core';
import { TRACK_DRAG_MIME } from '../src/editors/prompter/track-drag';
import {
  FONT_SCALE_DEFAULT,
  FONT_SCALE_MAX,
  FONT_SCALE_MIN,
  acceptTrackDrop,
  autoscrollPaused,
  canJoinWithNext,
  clampFontScale,
  deleteLine,
  focusLineIndex,
  fullLyricsText,
  isTrackDrag,
  joinWithNext,
  lineEditResult,
  lineEditTarget,
  lineKey,
  lineTone,
  nudgeLine,
  nudgeMergeKey,
  parseFontScale,
  prompterCursor,
  prompterTrackOptions,
  prompterTrackState,
  replaceFullLyrics,
  scrollTopFor,
  stepFontScale,
  sungWordCount,
} from '../src/editors/prompter/prompter-model';
import { audioSamplesOfTrack } from '../src/state/transcription';

const LETRA: Transcript = {
  sampleId: 's1',
  words: [
    { text: 'hola', start: 0.5, end: 0.9 },
    { text: 'mundo', start: 1.0, end: 1.6, br: true },
    { text: 'otra', start: 2.0, end: 2.3 },
    { text: 'vez', start: 2.4, end: 2.8, br: true },
    { text: 'final', start: 3.0, end: 3.5 },
  ],
};

function audio(track: string, extra: Partial<Clip> & { id: string }): Clip {
  return { kind: 'audio', playlistTrackId: track, start: 0, length: 20, muted: false, sampleId: 's1', ...extra };
}

/** 120 BPM, sample de 10 s con letra, en la primera pista. */
function base(withTranscript = true): { p: Project; track: string } {
  const p = createEmptyProject();
  applyCommand(p, { type: 'setTempo', tempo: 120 });
  applyCommand(p, {
    type: 'registerSample',
    sample: { id: 's1', name: 'voz', path: '/v.wav', hash: 'h', duration: 10 },
  });
  if (withTranscript) applyCommand(p, { type: 'setTranscript', sampleId: 's1', transcript: LETRA });
  const track = Object.values(p.playlistTracks).sort((a, b) => a.order - b.order)[0]!.id;
  return { p, track };
}

describe('fuente: pistas y drop', () => {
  it('lista solo las pistas del arrangement activo, por orden, marcando las que tienen audio', () => {
    const { p, track } = base();
    applyCommand(p, { type: 'addClips', clips: [audio(track, { id: 'c1' })] });
    const opts = prompterTrackOptions(p);
    const activas = Object.values(p.playlistTracks).filter((t) => t.arrangementId === p.activeArrangementId);
    expect(opts).toHaveLength(activas.length);
    expect(opts.map((o) => o.id)).toEqual(activas.sort((a, b) => a.order - b.order).map((t) => t.id));
    expect(opts.find((o) => o.id === track)!.hasAudio).toBe(true);
    expect(opts.filter((o) => o.hasAudio)).toHaveLength(1);
  });

  it('un clip de audio cuyo sample no está cargado no cuenta como audio', () => {
    const { p, track } = base();
    applyCommand(p, { type: 'addClips', clips: [audio(track, { id: 'c1', sampleId: 'fantasma' })] });
    expect(prompterTrackOptions(p).find((o) => o.id === track)!.hasAudio).toBe(false);
  });

  it('el drag se reconoce por su tipo propio, no por text/plain', () => {
    expect(isTrackDrag([TRACK_DRAG_MIME])).toBe(true);
    expect(isTrackDrag(['text/plain', TRACK_DRAG_MIME])).toBe(true);
    expect(isTrackDrag(['text/plain'])).toBe(false);
    expect(isTrackDrag(['Files'])).toBe(false);
    expect(isTrackDrag(null)).toBe(false);
  });

  it('el drop solo acepta una pista que existe', () => {
    const { p, track } = base();
    expect(acceptTrackDrop(p, track)).toBe(track);
    expect(acceptTrackDrop(p, ` ${track} `)).toBe(track);
    expect(acceptTrackDrop(p, 'no-existe')).toBeNull();
    expect(acceptTrackDrop(p, '')).toBeNull();
    expect(acceptTrackDrop(p, null)).toBeNull();
  });

  it('aceptar un drop y despacharlo deja la pista elegida, con undo', () => {
    const { p, track } = base();
    const store = new ProjectStore(p);
    const id = acceptTrackDrop(store.project, track)!;
    store.dispatch({ type: 'setPrompterTrack', trackId: id }, { label: 'Pista del teleprompter' });
    expect(store.project.prompterTrackId).toBe(track);
    store.undo();
    expect(store.project.prompterTrackId).toBeUndefined();
  });
});

describe('estado de la pista', () => {
  it('sin pista, sin audio, sin letra, con letra parcial', () => {
    const { p, track } = base(false);
    expect(prompterTrackState(p, null, []).kind).toBe('none');
    expect(prompterTrackState(p, 'borrada', []).kind).toBe('none');
    expect(prompterTrackState(p, track, audioSamplesOfTrack(p, track)).kind).toBe('no-audio');

    applyCommand(p, { type: 'addClips', clips: [audio(track, { id: 'c1' })] });
    expect(prompterTrackState(p, track, audioSamplesOfTrack(p, track))).toEqual({
      kind: 'untranscribed',
      pending: ['s1'],
    });

    applyCommand(p, {
      type: 'registerSample',
      sample: { id: 's2', name: 'coro', path: '/c.wav', hash: 'h2', duration: 4 },
    });
    applyCommand(p, { type: 'addClips', clips: [audio(track, { id: 'c2', sampleId: 's2', start: 40 })] });
    applyCommand(p, { type: 'setTranscript', sampleId: 's1', transcript: LETRA });
    expect(prompterTrackState(p, track, audioSamplesOfTrack(p, track))).toEqual({
      kind: 'ready',
      pending: ['s2'],
      transcribed: ['s1'],
    });
  });
});

describe('lectura', () => {
  function lineas() {
    const { p, track } = base();
    applyCommand(p, { type: 'addClips', clips: [audio(track, { id: 'c1' })] });
    // 'hola mundo' [1, 3.2) · 'otra vez' [4, 5.6) · 'final' [6, 7)
    return prompterLines(p, track);
  }

  it('centra la línea que suena; en un hueco, la próxima; al final, la última', () => {
    const ls = lineas();
    expect(prompterCursor(ls, 0)).toEqual({ activeLine: -1, activeWord: -1, focus: 0 });
    expect(prompterCursor(ls, 1.5)).toEqual({ activeLine: 0, activeWord: 0, focus: 0 });
    expect(prompterCursor(ls, 2.2)).toEqual({ activeLine: 0, activeWord: 1, focus: 0 });
    // Hueco entre 'mundo' (acaba en 3.2) y 'otra' (4): manda la siguiente.
    expect(prompterCursor(ls, 3.5)).toEqual({ activeLine: -1, activeWord: -1, focus: 1 });
    expect(prompterCursor(ls, 50)).toEqual({ activeLine: -1, activeWord: -1, focus: 2 });
    expect(focusLineIndex([], 3, null)).toBe(-1);
  });

  it('palabras cantadas: las que ya empezaron', () => {
    const [l0] = lineas();
    expect(sungWordCount(l0!, 0)).toBe(0);
    expect(sungWordCount(l0!, 1)).toBe(1);
    expect(sungWordCount(l0!, 1.9)).toBe(1);
    expect(sungWordCount(l0!, 2)).toBe(2);
    expect(sungWordCount(l0!, 99)).toBe(2);
    expect(sungWordCount(l0!, Number.NaN)).toBe(0);
  });

  it('tonos: pasadas atenuadas, la siguiente visible; en un hueco la próxima no se pinta como activa', () => {
    expect([0, 1, 2, 3].map((i) => lineTone(i, 1, true))).toEqual(['past', 'active', 'next', 'future']);
    expect([0, 1, 2].map((i) => lineTone(i, 1, false))).toEqual(['past', 'next', 'future']);
    expect(lineTone(0, -1, false)).toBe('future');
  });

  it('scroll: el centro de la línea al 35 % del alto, nunca negativo', () => {
    expect(scrollTopFor(500, 40, 400)).toBe(380);
    expect(scrollTopFor(10, 40, 400)).toBe(0);
    expect(scrollTopFor(500, 40, 400, 0.5)).toBe(320);
  });

  it('el scroll a mano pausa el autoscroll un rato', () => {
    expect(autoscrollPaused(1000, 2000)).toBe(true);
    expect(autoscrollPaused(1000, 6000)).toBe(false);
    expect(autoscrollPaused(-Infinity, 0)).toBe(false);
  });

  it('claves de línea distintas para dos clips del mismo audio', () => {
    const { p, track } = base();
    applyCommand(p, {
      type: 'addClips',
      clips: [audio(track, { id: 'c1' }), audio(track, { id: 'c2', start: 40 })],
    });
    const keys = prompterLines(p, track).map(lineKey);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('edición', () => {
  it('clip recortado: la línea apunta a sus índices del transcript, no desde 0', () => {
    const { p, track } = base();
    // Solo se oye desde el segundo 1.95: 'otra vez' y 'final'.
    applyCommand(p, { type: 'addClips', clips: [audio(track, { id: 'c1', audioOffset: 1.95 })] });
    const ls = prompterLines(p, track);
    expect(ls[0]!.words.map((w) => w.text)).toEqual(['otra', 'vez']);
    const target = lineEditTarget(ls[0]!)!;
    expect(target).toEqual({ sampleId: 's1', from: 2, to: 4, text: 'otra vez' });

    const t = p.transcripts.s1!;
    const next = lineEditResult(t, target, 'otra noche')!;
    expect(next.words.map((w) => w.text)).toEqual(['hola', 'mundo', 'otra', 'noche', 'final']);
    // Conserva el salto de la línea y el tramo de tiempo.
    expect(next.words[3]!.br).toBe(true);
    expect(next.words[2]!.start).toBe(2.0);
    expect(next.words[3]!.end).toBe(2.8);
    // Lo de fuera de la línea queda igual.
    expect(next.words[0]).toEqual(t.words[0]);
  });

  it('sin cambios no hay paso de undo; Shift+Enter (\\n) parte la línea', () => {
    const { p, track } = base();
    applyCommand(p, { type: 'addClips', clips: [audio(track, { id: 'c1' })] });
    const t = p.transcripts.s1!;
    const target = lineEditTarget(prompterLines(p, track)[0]!)!;
    expect(lineEditResult(t, target, '  hola   mundo ')).toBeNull();
    const partida = lineEditResult(t, target, 'hola\nmundo')!;
    expect(partida.words[0]!.br).toBe(true);
    expect(partida.words[1]!.br).toBe(true);
  });

  it('editar por el store es un paso de undo con su etiqueta', () => {
    const { p, track } = base();
    applyCommand(p, { type: 'addClips', clips: [audio(track, { id: 'c1' })] });
    const store = new ProjectStore(p);
    const target = lineEditTarget(prompterLines(store.project, track)[1]!)!;
    const next = lineEditResult(store.project.transcripts.s1!, target, 'una más')!;
    store.dispatch({ type: 'setTranscript', sampleId: 's1', transcript: next }, { label: 'Editar letra' });
    expect(fullLyricsText(store.project.transcripts.s1!)).toBe('hola mundo\nuna más\nfinal');
    store.undo();
    expect(fullLyricsText(store.project.transcripts.s1!)).toBe('hola mundo\notra vez\nfinal');
  });

  it('‹ › mueven la línea y varios clics con la misma mergeKey son un solo undo', () => {
    const { p, track } = base();
    applyCommand(p, { type: 'addClips', clips: [audio(track, { id: 'c1' })] });
    const store = new ProjectStore(p);
    const target = lineEditTarget(prompterLines(store.project, track)[1]!)!;
    for (let i = 0; i < 3; i++) {
      const next = nudgeLine(store.project.transcripts.s1!, target, 0.05);
      store.dispatch(
        { type: 'setTranscript', sampleId: 's1', transcript: next },
        { label: 'Mover línea de letra', mergeKey: nudgeMergeKey(target) },
      );
    }
    expect(store.project.transcripts.s1!.words[2]!.start).toBeCloseTo(2.15, 9);
    store.undo();
    expect(store.project.transcripts.s1!.words[2]!.start).toBe(2.0);
  });

  it('unir con la siguiente solo si la línea acaba en salto; borrar quita sus palabras', () => {
    const { p, track } = base();
    applyCommand(p, { type: 'addClips', clips: [audio(track, { id: 'c1' })] });
    const t = p.transcripts.s1!;
    const ls = prompterLines(p, track);
    const primera = lineEditTarget(ls[0]!)!;
    const ultima = lineEditTarget(ls[2]!)!;
    expect(canJoinWithNext(t, primera)).toBe(true);
    expect(canJoinWithNext(t, ultima)).toBe(false);
    expect(fullLyricsText(joinWithNext(t, primera))).toBe('hola mundo otra vez\nfinal');
    expect(joinWithNext(t, ultima).words).toEqual(t.words);
    expect(fullLyricsText(deleteLine(t, primera))).toBe('otra vez\nfinal');
  });

  it('toda la letra: ida y vuelta, y guardar sin cambios no reparte tiempos', () => {
    const t = LETRA;
    expect(fullLyricsText(t)).toBe('hola mundo\notra vez\nfinal');
    expect(replaceFullLyrics(t, 'hola mundo\n\notra   vez\nfinal\n')).toBeNull();
    const next = replaceFullLyrics(t, 'hola gente\nfinal')!;
    expect(fullLyricsText(next)).toBe('hola gente\nfinal');
    // Se reparte sobre el tramo entero de la letra.
    expect(next.words[0]!.start).toBe(0.5);
    expect(next.words[next.words.length - 1]!.end).toBe(3.5);
    expect(fullLyricsText({ sampleId: 's1', words: [] })).toBe('');
  });
});

describe('tamaño de letra', () => {
  it('acota, redondea y sobrevive a basura en localStorage', () => {
    expect(clampFontScale(0.1)).toBe(FONT_SCALE_MIN);
    expect(clampFontScale(99)).toBe(FONT_SCALE_MAX);
    expect(clampFontScale(Number.NaN)).toBe(FONT_SCALE_DEFAULT);
    expect(clampFontScale(1.2345)).toBe(1.2);
    expect(parseFontScale(null)).toBe(FONT_SCALE_DEFAULT);
    expect(parseFontScale('')).toBe(FONT_SCALE_DEFAULT);
    expect(parseFontScale('abc')).toBe(FONT_SCALE_DEFAULT);
    expect(parseFontScale('1.5')).toBe(1.5);
    expect(parseFontScale('40')).toBe(FONT_SCALE_MAX);
  });

  it('A−/A+ en décimas exactas y se para en los topes', () => {
    let v = 1;
    for (let i = 0; i < 3; i++) v = stepFontScale(v, 1);
    expect(v).toBe(1.3);
    expect(stepFontScale(FONT_SCALE_MAX, 1)).toBe(FONT_SCALE_MAX);
    expect(stepFontScale(FONT_SCALE_MIN, -1)).toBe(FONT_SCALE_MIN);
  });
});
