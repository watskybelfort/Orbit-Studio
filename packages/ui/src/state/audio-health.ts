/**
 * Cortes de sonido (REN-05): cuándo el equipo no llegó a tiempo y se oyó un
 * hueco. Se enseña junto a la CPU y se dice al terminar una toma.
 *
 * El navegador trae un contador (`AudioContext.playbackStats`), pero solo ve los
 * huecos entre él y la tarjeta. Si el que no llega es el motor —un proyecto
 * cargado, que es el caso de verdad— rellena con silencio y no lo apunta: con
 * el hilo de audio parado a propósito hasta 1,5 s, el contador no se movió. Lo
 * delata el reloj: lo que no se calculó a tiempo ya no se recupera, y
 * `currentTime` se queda atrás para siempre justo lo perdido. Aquí se miran las
 * dos cosas, y un corte que vean las dos se cuenta una vez.
 *
 * El sonido avanza a trozos (10 ms en Windows), así que la resta de los dos
 * relojes baila de una lectura a otra. Por eso se compara el mínimo de cada
 * tramo, que casi no baila, y un salto pequeño no cuenta hasta que se repite en
 * el tramo siguiente.
 */

import { create } from 'zustand';
import { formatSeconds, tr } from '@orbit/core';

/** Una lectura de los dos relojes. */
export interface ClockReading {
  /** Reloj del equipo, en ms. Se lee DESPUÉS del otro: al revés, el retraso saldría de menos. */
  now: number;
  /** Reloj del sonido, en ms. */
  audio: number;
  /** Cuánto pide la tarjeta de cada vez, en ms. */
  block: number;
  /** Suena algo o se está grabando. Lo que se corta en silencio no lo oye nadie. */
  audible: boolean;
  /** El contador del navegador, si lo trae: huecos y ms desde que se abrió el sonido. */
  browser?: BrowserCount | null;
}

interface BrowserCount {
  events: number;
  lostMs: number;
}

export interface AudioCut {
  /** Cuándo, en segundos del reloj del sonido (`AudioContext.currentTime`). */
  at: number;
  /** Cuánto sonido faltó, en ms. */
  lostMs: number;
  /** Cuántos huecos fueron: el navegador puede apuntar varios de golpe. */
  times: number;
}

/** Cada tramo dura al menos esto y tiene al menos estas lecturas (llegan unas 22 por segundo). */
const SPAN_MS = 400;
const SPAN_READS = 5;
/** Tramos que se dejan pasar al abrir el sonido, que siempre empieza a trompicones. */
const WARM_UP_SPANS = 3;
/** Más que esto no es un corte: el equipo estuvo suspendido. */
const ASLEEP_MS = 10_000;
/** Lo que tarda el navegador en apuntar un corte que el reloj ya dijo. */
const SAME_CUT_MS = 2_000;

/** Lo mínimo que cuenta: por encima de lo que baila la resta y por debajo de un bloque perdido. */
const stepFor = (block: number): number => Math.max(6, block * 0.6);

export class CutDetector {
  /** Diferencia de los dos relojes cuando todo va bien. */
  private base: number | null = null;
  private spans = 0;
  private min = Infinity;
  private reads = 0;
  private since = 0;
  /** El tramo anterior ya venía retrasado, por poco. */
  private suspect = false;
  /** La última lectura en su sitio: el corte fue justo después. */
  private good = { audio: 0, audible: false };
  private browser: BrowserCount | null = null;
  /** Huecos que ha apuntado el navegador y el reloj todavía no: se les dan dos tramos. */
  private unconfirmed: (AudioCut & { audible: boolean; spans: number }) | null = null;
  private clockCutAt = -Infinity;

  /** Otro reloj, u otra tarjeta: lo de antes ya no sirve de medida. */
  reset(): void {
    this.base = null;
    this.spans = 0;
    this.min = Infinity;
    this.reads = 0;
    this.suspect = false;
    this.browser = null;
    this.unconfirmed = null;
    this.clockCutAt = -Infinity;
  }

  /** Mira una lectura y devuelve el corte que se acaba de confirmar, si lo hay. */
  read(reading: ClockReading): AudioCut | null {
    const lag = reading.now - reading.audio;
    const step = stepFor(reading.block);
    if (this.base !== null && lag - this.base < step) this.good = reading;
    if (this.reads === 0) this.since = reading.now;
    this.reads++;
    this.min = Math.min(this.min, lag);
    if (reading.now - this.since < SPAN_MS || this.reads < SPAN_READS) return null;

    const min = this.min;
    this.min = Infinity;
    this.reads = 0;
    if (this.base === null || this.spans < WARM_UP_SPANS) {
      this.spans++;
      this.base = min;
      this.good = reading;
      this.browser = reading.browser ?? null;
      return null;
    }

    const lost = this.lostSince(this.base, min, step);
    const noted = this.notedByBrowser(reading);
    if (lost > 0) {
      this.unconfirmed = null;
      this.clockCutAt = reading.now;
      return this.good.audible ? { at: this.good.audio / 1000, lostMs: lost, times: 1 } : null;
    }
    if (noted && reading.now - this.clockCutAt > SAME_CUT_MS) {
      const before = this.unconfirmed;
      this.unconfirmed = {
        at: before?.at ?? reading.audio / 1000,
        lostMs: noted.lostMs + (before?.lostMs ?? 0),
        times: noted.events + (before?.times ?? 0),
        audible: reading.audible || (before?.audible ?? false),
        spans: before?.spans ?? 2,
      };
      return null;
    }
    if (!this.unconfirmed || --this.unconfirmed.spans > 0) return null;
    const { audible, spans: _, ...cut } = this.unconfirmed;
    this.unconfirmed = null;
    return audible ? cut : null;
  }

  /** Lo que se ha retrasado el sonido desde el tramo anterior: 0 si nada, o si aún no es seguro. */
  private lostSince(base: number, min: number, step: number): number {
    const lost = min - base;
    if (lost >= step && lost < ASLEEP_MS) {
      if (!this.suspect && lost < step * 3) {
        this.suspect = true;
        return 0;
      }
      this.suspect = false;
      this.base = min;
      return lost;
    }
    this.suspect = false;
    // Los relojes no van exactamente igual: se sigue esa deriva despacio.
    this.base = Math.abs(lost) < step ? base + lost * 0.2 : min;
    return 0;
  }

  private notedByBrowser({ browser }: ClockReading): BrowserCount | null {
    if (!browser) return null;
    const before = this.browser ?? browser;
    this.browser = browser;
    const events = browser.events - before.events;
    return events > 0 ? { events, lostMs: Math.max(0, browser.lostMs - before.lostMs) } : null;
  }
}

// ── Lo que se enseña ─────────────────────────────────────────────────────────

export interface AudioHealth {
  /** Cortes de la última racha: lo que sale junto a la CPU. 0 = nada que decir. */
  recent: number;
  /** Cortes desde que se abrió Orbit y cuánto suman, en ms. */
  total: number;
  lostMs: number;
}

export const useAudioHealth = create<AudioHealth>(() => ({ recent: 0, total: 0, lostMs: 0 }));

/** Cuánto se queda el aviso a la vista después del último corte. */
const RECENT_MS = 10_000;
let calm: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<(cut: AudioCut) => void>();

/** Avisa de cada corte. Devuelve cómo dejar de escuchar. */
export function onAudioCut(listener: (cut: AudioCut) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function noteAudioCut(cut: AudioCut): void {
  useAudioHealth.setState((s) => ({
    recent: s.recent + cut.times,
    total: s.total + cut.times,
    lostMs: s.lostMs + cut.lostMs,
  }));
  clearTimeout(calm);
  calm = setTimeout(() => useAudioHealth.setState({ recent: 0 }), RECENT_MS);
  for (const listener of listeners) listener(cut);
}

/** «2 cortes», debajo del porcentaje de la CPU. */
export function cutsLabel(n: number): string {
  return tr(`${n} ${n === 1 ? 'corte' : 'cortes'}`, `${n} ${n === 1 ? 'dropout' : 'dropouts'}`);
}

/** Lo que dice la CPU al pasar por encima: los de toda la sesión y qué hacer. */
export function cpuHelp({ total, lostMs }: Pick<AudioHealth, 'total' | 'lostMs'>): string {
  const load = tr('Carga del motor de audio', 'Audio engine load');
  if (total === 0) return load;
  const sum = formatSeconds(lostMs / 1000);
  const cuts = total === 1
    ? tr(`El sonido se ha cortado una vez en esta sesión: ${sum}.`, `The sound has dropped out once this session: ${sum}.`)
    : tr(`El sonido se ha cortado ${total} veces en esta sesión: ${sum} en total.`, `The sound has dropped out ${total} times this session: ${sum} in total.`);
  const help = tr('Cierra otros programas o congela las pistas con más efectos.', 'Close other programs or freeze the tracks with the most effects.');
  return `${load}. ${cuts} ${help}`;
}

// ── Los relojes de verdad ────────────────────────────────────────────────────

/** Por encima de esto, el máster suena (−60 dB). */
const AUDIBLE_PEAK = 0.001;
/** El hueco entre dos notas también es música. */
const TAIL_MS = 1_000;

const detector = new CutDetector();
const forget = () => detector.reset();
let watched: AudioContext | null = null;
let soundedAt = -Infinity;

/** `playbackStats` es de Chromium y los tipos del DOM aún no lo traen. */
type WithPlaybackStats = AudioContext & { playbackStats?: { underrunEvents: number; underrunDuration: number } };

/**
 * Lee los relojes una vez. Lo llama `state/app.ts` con cada paquete de medidores
 * del motor: no hace falta otro temporizador, ni nada nuevo en el hilo de audio.
 */
export function watchAudioCuts(ctx: AudioContext | null, masterPeak: number, recording: boolean): void {
  if (!ctx) return;
  if (ctx !== watched) {
    if (!watched) globalThis.navigator?.mediaDevices?.addEventListener?.('devicechange', forget);
    watched = ctx;
    forget();
    // Sonido que se para y vuelve porque lo dice el sistema, no porque no se llegue.
    ctx.addEventListener?.('statechange', forget);
  }
  if (ctx.state !== 'running') return;
  const audio = ctx.currentTime * 1000;
  const now = performance.now();
  if (masterPeak > AUDIBLE_PEAK) soundedAt = now;
  const stats = (ctx as WithPlaybackStats).playbackStats;
  const cut = detector.read({
    now,
    audio,
    block: ctx.baseLatency * 1000,
    audible: recording || now - soundedAt < TAIL_MS,
    browser: stats ? { events: stats.underrunEvents, lostMs: stats.underrunDuration * 1000 } : null,
  });
  if (cut) noteAudioCut(cut);
}
