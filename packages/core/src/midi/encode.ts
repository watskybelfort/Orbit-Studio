/**
 * Codificador de MIDI multipista (Standard MIDI File, formato 1).
 *
 * Convierte un `Project` de Orbit Studio a bytes .mid reproducibles en
 * cualquier DAW. Solo depende de los tipos de @orbit/core (nada de engine).
 *
 * Decisiones:
 * - División fija de 96 PPQ (`PPQ` del modelo): tick = round(beat * 96).
 * - Formato 1: track 0 = conductor (nombre, tempo, compás), después una
 *   pista por canal del proyecto que tenga notas en el resultado.
 * - Sin running status: cada evento lleva su status byte (más compatible).
 * - Canal MIDI: los canales `kind === 'drums'` van al canal 9 (percusión GM);
 *   el resto se reparte secuencialmente por 0..8,10..15 (módulo 15).
 * - Empates de tick: note-off antes que note-on para que una nota repetida
 *   se suelte antes de re-dispararse.
 * - `mode: 'song'` replica la semántica de clips del motor (compile.ts):
 *   solo el arrangement activo, se saltan clips y pistas muteadas, cada nota
 *   se desplaza por el inicio del clip y se recorta a la ventana
 *   [patternOffset, patternOffset + length). El swing NO se aplica al export.
 * - Un redoble sale como sus golpes, uno por nota (`model/note-repeat.ts`).
 * - Slide (glide del 808): igual que el motor, una nota con `slide` no ataca
 *   una voz nueva sino que arrastra la última que sigue sonando en el canal.
 *   En el .mid eso es UNA nota (la que atacó) alargada hasta el final de la
 *   cadena y una rampa de pitch bend hacia cada altura nueva, con la curva del
 *   motor: la de `model/slide.ts` si el slide dura lo que su nota, y si no la
 *   aproximación exponencial en Hz con la constante `glide` del canal.
 *   El rango se declara por RPN 0 al principio de la pista, el justo para el
 *   salto más grande (mínimo 2, máximo 24 semitonos; un salto mayor se
 *   exporta como nota nueva). El bend es de todo el canal MIDI: si una nota
 *   normal ataca con el canal doblado, el bend vuelve a 0 justo antes, para
 *   que esa nota salga afinada. Sin slides, la pista es byte a byte la de
 *   siempre (ni RPN ni bend).
 */

import type { Note, Project } from '../model/types';
import { repeatHits } from '../model/note-repeat';
import { ringBeats, slideFollowsNote, slideShape } from '../model/slide';
import { PPQ } from '../model/types';

export interface EncodeMidiOptions {
  mode: 'song' | 'pattern';
  /** Requerido cuando mode === 'pattern'. */
  patternId?: string;
  /** Recorta el resultado a estos beats y desplaza su inicio al tick cero. */
  region?: { start: number; end: number };
}

// ── Utilidades de bytes ──────────────────────────────────────────────────────

class ByteWriter {
  private bytes: number[] = [];

  u8(v: number): void {
    this.bytes.push(v & 0xff);
  }

  u16(v: number): void {
    this.bytes.push((v >>> 8) & 0xff, v & 0xff);
  }

  u32(v: number): void {
    this.bytes.push((v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff);
  }

  /** Delta time en variable-length quantity (7 bits útiles por byte). */
  vlq(value: number): void {
    let v = Math.max(0, Math.floor(value));
    const out: number[] = [v & 0x7f];
    v >>>= 7;
    while (v > 0) {
      out.unshift((v & 0x7f) | 0x80);
      v >>>= 7;
    }
    this.bytes.push(...out);
  }

  raw(data: ArrayLike<number>): void {
    for (let i = 0; i < data.length; i++) this.bytes.push(data[i]! & 0xff);
  }

  get length(): number {
    return this.bytes.length;
  }

  toUint8Array(): Uint8Array {
    return Uint8Array.from(this.bytes);
  }
}

function metaText(w: ByteWriter, type: number, text: string): void {
  const data = new TextEncoder().encode(text);
  w.vlq(0); // delta
  w.u8(0xff);
  w.u8(type);
  w.vlq(data.length);
  w.raw(data);
}

function endOfTrack(w: ByteWriter): void {
  w.vlq(0);
  w.u8(0xff);
  w.u8(0x2f);
  w.u8(0x00);
}

function trackChunk(out: ByteWriter, body: ByteWriter): void {
  out.raw([0x4d, 0x54, 0x72, 0x6b]); // 'MTrk'
  out.u32(body.length);
  out.raw(body.toUint8Array());
}

// ── Recolección de notas ─────────────────────────────────────────────────────

/** Nota ya resuelta a tiempo absoluto del resultado (beats). */
interface NoteSpan {
  start: number;
  duration: number;
  key: number;
  velocity: number;
  /** Nota slide: arrastra la voz activa (808) en vez de atacar. */
  slide: boolean;
}

/** Ventana de recorte de un clip (beats relativos al patrón). */
interface ClipWindow {
  offset: number;
  length: number;
}

/**
 * Añade las notas de un patrón a `byChannel`, desplazadas `atBeat` y
 * recortadas a `window` (misma semántica que compile.ts del motor).
 */
function collectPatternNotes(
  project: Project,
  patternId: string,
  atBeat: number,
  window: ClipWindow | null,
  byChannel: Map<string, NoteSpan[]>,
): void {
  const pattern = project.patterns[patternId];
  if (!pattern) return;
  for (const [channelId, notes] of Object.entries(pattern.notes)) {
    if (!project.channels[channelId]) continue;
    for (const note of (notes as Note[]).flatMap((n) => repeatHits(n, notes))) {
      let start = note.start;
      let duration = note.duration;
      if (window) {
        const winEnd = window.offset + window.length;
        const noteEnd = note.start + note.duration;
        if (noteEnd <= window.offset || note.start >= winEnd) continue;
        const clippedStart = Math.max(note.start, window.offset);
        const clippedEnd = Math.min(noteEnd, winEnd);
        start = clippedStart - window.offset;
        duration = clippedEnd - clippedStart;
      }
      if (duration <= 0) continue;
      let spans = byChannel.get(channelId);
      if (!spans) {
        spans = [];
        byChannel.set(channelId, spans);
      }
      spans.push({
        start: atBeat + start,
        duration,
        key: note.key,
        velocity: note.velocity,
        slide: note.slide === true,
      });
    }
  }
}

/** Notas del resultado, agrupadas por canal del proyecto. */
function collectNotes(project: Project, opts: EncodeMidiOptions): Map<string, NoteSpan[]> {
  const byChannel = new Map<string, NoteSpan[]>();

  if (opts.mode === 'pattern') {
    if (!opts.patternId) {
      throw new Error("encodeMidi: mode 'pattern' requiere patternId");
    }
    if (!project.patterns[opts.patternId]) {
      throw new Error(`encodeMidi: patrón desconocido ${opts.patternId}`);
    }
    collectPatternNotes(project, opts.patternId, 0, null, byChannel);
    return byChannel;
  }

  // mode 'song': clips de patrón del arrangement activo, sin muteados.
  const activeTracks = new Set(
    Object.values(project.playlistTracks)
      .filter((t) => t.arrangementId === project.activeArrangementId && !t.muted)
      .map((t) => t.id),
  );
  for (const clip of Object.values(project.clips)) {
    if (clip.kind !== 'pattern' || !clip.patternId) continue;
    if (clip.muted || !activeTracks.has(clip.playlistTrackId)) continue;
    collectPatternNotes(project, clip.patternId, clip.start, {
      offset: clip.patternOffset ?? 0,
      length: clip.length,
    }, byChannel);
  }
  return byChannel;
}

// ── Codificación de pistas ───────────────────────────────────────────────────

/** Orden dentro de un mismo tick: off, después control (RPN/bend), después on. */
const NOTE_OFF = 0;
const CONTROL = 1;
const NOTE_ON = 2;

interface MidiEvent {
  tick: number;
  kind: typeof NOTE_OFF | typeof CONTROL | typeof NOTE_ON;
  /** Tecla (notas) para desempatar; 0 en los de control. */
  key: number;
  /** Bytes de datos tras el status (el status lo pone `kind`/`status`). */
  status: number;
  data: [number, number];
  /** Orden de inserción: un RPN son varios CC que no se pueden desordenar. */
  seq: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/** Intensidad positiva → 1..127, conservando los pasos de un MIDI importado. */
function velocityByte(velocity: number): number {
  return clamp(Math.round(velocity * 127), 1, 127);
}

function beatToTick(beat: number): number {
  return Math.round(beat * PPQ);
}

/** Canales MIDI melódicos: todos menos el 9 (reservado a percusión GM). */
const MELODIC_CHANNELS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15] as const;

/** Rango de bend mínimo (el de fábrica de casi todo sinte) y máximo que se declara. */
const MIN_BEND_RANGE = 2;
export const MAX_BEND_RANGE = 24;
/** Glide del 808 por defecto (`params.ts`), en segundos. */
const DEFAULT_GLIDE_SECONDS = 0.06;
/** Por debajo de esto el motor salta sin rampa (`prisma-voice.ts`). */
const INSTANT_GLIDE_SECONDS = 0.0005;
/** Margen de «sigue sonando»: el motor suelta la voz por bloques, no antes. */
const EPS_BEATS = 1e-9;

/** Un salto de altura; `beats` es lo que dura la nota slide que lo pide. */
interface Glide {
  from: number;
  to: number;
  startBeat: number;
  beats: number;
}

/** Una voz del canal tal como la lleva el motor (kernel-core `triggerRange`). */
interface SimVoice {
  onKey: number;
  onTick: number;
  velocity: number;
  offBeat: number;
  /** Hasta cuándo suena: más allá de su nota si el sample suena entero. */
  ringBeat: number;
  /** Último glide de esta voz (semitonos relativos a `onKey`). */
  glide: Glide | null;
}

/** Tramo del bend del canal: desde `beat`, de `from` a `to` semitonos. */
interface BendSegment {
  beat: number;
  from: number;
  to: number;
  beats: number;
}

interface GlideCurve {
  /** Segundos por beat al tempo del proyecto. */
  secondsPerBeat: number;
  /** Constante de tiempo del glide en segundos (0 = salto). */
  tau: number;
  /** El slide dura lo que su nota (`slideFollowsNote`) y no lo que diga `tau`. */
  byNote: boolean;
  /** Beats que suena una nota aunque sea corta (sample que suena entero). */
  ringBeats: number;
}

/**
 * Altura (semitonos relativos) de un glide `from → to` a `seconds` de empezar.
 * Es la curva del motor: la FRECUENCIA se acerca a la de destino con un polo
 * (`freq = target + (freq - target) · e^(-1/(τ·sr))` por muestra), así que en
 * semitonos no es una exponencial pura: se calcula en Hz y se vuelve a pasar.
 */
function glideSemitones(from: number, to: number, seconds: number, tau: number): number {
  if (tau < INSTANT_GLIDE_SECONDS || seconds <= 0) return seconds <= 0 ? from : to;
  const f0 = 2 ** (from / 12);
  const f1 = 2 ** (to / 12);
  const f = f1 + (f0 - f1) * Math.exp(-seconds / tau);
  return 12 * Math.log2(f);
}

/** Altura (semitonos relativos) de un salto, `beats` después de empezar. */
function glideAt(glide: Pick<Glide, 'from' | 'to' | 'beats'>, beats: number, curve: GlideCurve): number {
  if (!curve.byNote) return glideSemitones(glide.from, glide.to, beats * curve.secondsPerBeat, curve.tau);
  return glide.from + (glide.to - glide.from) * slideShape(glide.beats > 0 ? beats / glide.beats : 1);
}

function voicePitchAt(v: SimVoice, beat: number, curve: GlideCurve): number {
  return v.glide ? glideAt(v.glide, beat - v.glide.startBeat, curve) : 0;
}

/** Valor de 14 bits del bend para `semitones` con el rango `range`. */
function bendValue(semitones: number, range: number): number {
  return clamp(8192 + Math.round((semitones / range) * 8192), 0, 16383);
}

function encodeChannelTrack(
  name: string,
  midiChannel: number,
  spans: NoteSpan[],
  curve: GlideCurve,
): ByteWriter {
  const ch = midiChannel & 0x0f;
  const events: MidiEvent[] = [];
  let seq = 0;
  const push = (tick: number, kind: MidiEvent['kind'], status: number, d1: number, d2: number, key = 0): void => {
    events.push({ tick, kind, key, status: status | ch, data: [d1 & 0x7f, d2 & 0x7f], seq: seq++ });
  };

  // ── Simulación de voces, en el orden del motor (por inicio) ──────────────
  const ordered = spans
    .map((span, index) => ({ span, index }))
    .sort((a, b) => a.span.start - b.span.start || a.index - b.index)
    .map((x) => x.span);
  const finished: SimVoice[] = [];
  let active: SimVoice[] = [];
  const bends: BendSegment[] = [];
  /** Semitonos del bend del canal al terminar el último tramo (0 = recto). */
  let channelBent = false;

  for (const span of ordered) {
    // Las voces cuyo final ya pasó se sueltan (el motor no las arrastra).
    const still: SimVoice[] = [];
    for (const v of active) (v.ringBeat + EPS_BEATS >= span.start ? still : finished).push(v);
    active = still;

    const key = clamp(Math.round(span.key), 0, 127);
    if (span.slide && active.length > 0) {
      const v = active[active.length - 1]!;
      const to = key - v.onKey;
      if (Math.abs(to) <= MAX_BEND_RANGE) {
        const from = voicePitchAt(v, span.start, curve);
        v.glide = { startBeat: span.start, from, to, beats: span.duration };
        v.offBeat = Math.max(v.offBeat, span.start + span.duration);
        v.ringBeat = Math.max(v.ringBeat, v.offBeat);
        bends.push({ beat: span.start, from, to, beats: span.duration });
        channelBent = true;
        continue;
      }
      // Salto más grande que el rango: se exporta como nota nueva.
    }
    // Una nota muda no emite on ni off. Un on con velocity 0 significa off
    // en MIDI y podría cortar otra nota audible de la misma tecla/canal.
    if (!(span.velocity > 0)) continue;
    if (channelBent) {
      // El bend es de todo el canal: la nota nueva tiene que salir afinada.
      bends.push({ beat: span.start, from: 0, to: 0, beats: 0 });
      channelBent = false;
    }
    active.push({
      onKey: key,
      onTick: beatToTick(span.start),
      velocity: span.velocity,
      offBeat: span.start + span.duration,
      ringBeat: span.start + Math.max(span.duration, curve.ringBeats),
      glide: null,
    });
  }
  finished.push(...active);

  let lastTick = 0;
  for (const v of finished) {
    // Garantiza al menos 1 tick de duración para no soltar antes de sonar.
    const offTick = Math.max(v.onTick + 1, beatToTick(v.offBeat));
    push(v.onTick, NOTE_ON, 0x90, v.onKey, velocityByte(v.velocity), v.onKey);
    push(offTick, NOTE_OFF, 0x80, v.onKey, 0, v.onKey);
    lastTick = Math.max(lastTick, offTick);
  }

  // ── Pitch bend: RPN 0 + rampas ────────────────────────────────────────────
  if (bends.some((b) => b.to !== 0 || b.from !== 0)) {
    let maxJump = 0;
    for (const b of bends) maxJump = Math.max(maxJump, Math.abs(b.from), Math.abs(b.to));
    const range = clamp(Math.ceil(maxJump), MIN_BEND_RANGE, MAX_BEND_RANGE);
    // RPN 0 (pitch bend sensitivity): 101/100 = 0, data entry = semitonos,
    // y RPN nulo (127/127) para que un CC 6 posterior no lo reescriba.
    push(0, CONTROL, 0xb0, 101, 0);
    push(0, CONTROL, 0xb0, 100, 0);
    push(0, CONTROL, 0xb0, 6, range);
    push(0, CONTROL, 0xb0, 38, 0);
    push(0, CONTROL, 0xb0, 101, 127);
    push(0, CONTROL, 0xb0, 100, 127);
    const emitBend = (tick: number, value: number): void => {
      push(tick, CONTROL, 0xe0, value & 0x7f, (value >> 7) & 0x7f);
    };
    let current = 8192;
    emitBend(0, current);
    for (let i = 0; i < bends.length; i++) {
      const seg = bends[i]!;
      const startTick = beatToTick(seg.beat);
      const nextTick = i + 1 < bends.length ? beatToTick(bends[i + 1]!.beat) : Infinity;
      const target = bendValue(seg.to, range);
      // Sin glide (Prisma con `glide` 0) el motor salta: el bend también.
      let value = !curve.byNote && curve.tau < INSTANT_GLIDE_SECONDS ? target : bendValue(seg.from, range);
      if (value !== current) emitBend(startTick, value);
      current = value;
      for (let tick = startTick + 1; tick < nextTick && current !== target; tick++) {
        const semis = glideAt(seg, (tick - startTick) / PPQ, curve);
        value = Math.abs(semis - seg.to) < 1e-3 ? target : bendValue(semis, range);
        if (value !== current) {
          emitBend(tick, value);
          current = value;
        }
      }
    }
    // El canal no se queda doblado al acabar (un bucle del DAW volvería a
    // empezar con el bend puesto).
    if (current !== 8192) {
      const endTick = Math.max(lastTick, ...events.map((e) => e.tick));
      emitBend(endTick, 8192);
    }
  }

  events.sort(
    (a, b) => a.tick - b.tick || a.kind - b.kind || (a.kind === CONTROL ? a.seq - b.seq : a.key - b.key),
  );

  const w = new ByteWriter();
  metaText(w, 0x03, name);
  let prevTick = 0;
  for (const ev of events) {
    w.vlq(ev.tick - prevTick);
    prevTick = ev.tick;
    w.u8(ev.status);
    w.u8(ev.data[0]);
    w.u8(ev.data[1]);
  }
  endOfTrack(w);
  return w;
}

/** Tempo meta 0x51: microsegundos por negra. */
function tempoBytes(bpm: number): number[] {
  const us = clamp(Math.round(60_000_000 / bpm), 1, 0xffffff);
  return [0xff, 0x51, 0x03, (us >>> 16) & 0xff, (us >>> 8) & 0xff, us & 0xff];
}

/** Compás meta 0x58: nn dd(pot. de 2) cc=24 clocks/click bb=8 fusas por negra. */
function timeSigBytes(num: number, den: number): number[] {
  const denPow = clamp(Math.round(Math.log2(den)), 0, 7);
  return [0xff, 0x58, 0x04, clamp(num, 1, 255), denPow, 24, 8];
}

function encodeConductorTrack(project: Project, includeMarkers: boolean, region?: EncodeMidiOptions['region']): ByteWriter {
  const w = new ByteWriter();
  const title = project.meta.title.trim() !== '' ? project.meta.title : 'Orbit Studio';
  metaText(w, 0x03, title);

  const markers = includeMarkers ? Object.values(project.markers)
    .filter((m) => m.tempo !== undefined || m.timeSigNum !== undefined)
    .sort((a, b) => a.time - b.time) : [];
  let initialTempo = project.tempo;
  let initialNum = project.timeSig.num;
  if (region) {
    for (const marker of markers) {
      if (marker.time > region.start) break;
      initialTempo = marker.tempo ?? initialTempo;
      initialNum = marker.timeSigNum ?? initialNum;
    }
  }
  const events: { tick: number; bytes: number[] }[] = [
    { tick: 0, bytes: tempoBytes(initialTempo) },
    { tick: 0, bytes: timeSigBytes(initialNum, project.timeSig.den) },
  ];

  // Cambios de tempo/compás de los marcadores del timeline. El motor los honra
  // (compile.ts arma un mapa de tempo/compás); sin esto el .mid exportado sonaba
  // TODO al tempo inicial, desincronizado de lo que el usuario oye en Orbit.
  // Solo en song: en pattern las notas son relativas al patrón y los marcadores
  // del timeline de canción no aplican.
  if (includeMarkers) {
    for (const m of markers) {
      if (region && (m.time <= region.start || m.time >= region.end)) continue;
      const tick = Math.max(0, Math.round((m.time - (region?.start ?? 0)) * PPQ));
      if (m.tempo !== undefined) events.push({ tick, bytes: tempoBytes(m.tempo) });
      if (m.timeSigNum !== undefined) {
        events.push({ tick, bytes: timeSigBytes(m.timeSigNum, project.timeSig.den) });
      }
    }
  }

  // Estable por tick (Array.sort lo es): en el mismo tick, tempo antes que compás
  // por el orden en que se empujaron.
  events.sort((a, b) => a.tick - b.tick);
  let lastTick = 0;
  for (const ev of events) {
    w.vlq(ev.tick - lastTick);
    lastTick = ev.tick;
    w.raw(ev.bytes);
  }

  endOfTrack(w);
  return w;
}

// ── API pública ──────────────────────────────────────────────────────────────

/**
 * Codifica el proyecto como Standard MIDI File (formato 1, 96 PPQ).
 * - `mode: 'pattern'`: las notas de `patternId`, con start relativo al patrón.
 * - `mode: 'song'`: los clips de patrón del arrangement activo.
 */
export function encodeMidi(project: Project, opts: EncodeMidiOptions): Uint8Array {
  const region = opts.region;
  if (region && (!Number.isFinite(region.start) || !Number.isFinite(region.end) || region.start < 0 || region.end <= region.start)) {
    throw new Error('encodeMidi: región inválida (inicio y fin finitos, 0 <= inicio < fin)');
  }
  const byChannel = collectNotes(project, opts);
  if (region) {
    for (const [channelId, spans] of byChannel) {
      const clipped: NoteSpan[] = [];
      for (const span of spans) {
        const start = Math.max(region.start, span.start);
        const end = Math.min(region.end, span.start + span.duration);
        if (end > start) clipped.push({ ...span, start: start - region.start, duration: end - start });
      }
      byChannel.set(channelId, clipped);
    }
  }

  // Pistas en el orden de canales del proyecto; solo canales con notas.
  const tracks: ByteWriter[] = [encodeConductorTrack(project, opts.mode === 'song', region)];
  let melodicIndex = 0;
  for (const channelId of project.channelOrder) {
    const channel = project.channels[channelId];
    const spans = byChannel.get(channelId);
    if (!channel || !spans || spans.length === 0) continue;
    const midiChannel =
      channel.kind === 'drums'
        ? 9
        : MELODIC_CHANNELS[melodicIndex++ % MELODIC_CHANNELS.length]!;
    const glide = channel.params?.['glide'];
    tracks.push(encodeChannelTrack(channel.name, midiChannel, spans, {
      secondsPerBeat: 60 / project.tempo,
      tau: typeof glide === 'number' && Number.isFinite(glide) ? Math.max(0, glide) : DEFAULT_GLIDE_SECONDS,
      byNote: slideFollowsNote(channel.kind, channel.params ?? {}),
      ringBeats: ringBeats(project, { ...channel, params: channel.params ?? {} }),
    }));
  }

  const out = new ByteWriter();
  out.raw([0x4d, 0x54, 0x68, 0x64]); // 'MThd'
  out.u32(6);
  out.u16(1); // formato 1
  out.u16(tracks.length);
  out.u16(PPQ); // división: ticks por negra
  for (const track of tracks) trackChunk(out, track);
  return out.toUint8Array();
}
