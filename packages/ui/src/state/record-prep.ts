/**
 * «Preparar la voz»: el panel que va ANTES de grabar (C-06).
 *
 * «Preparar y grabar voz…» empezaba la cuenta atrás en el acto: el crítico lo
 * abrió esperando un asistente y acabó con una toma en silencio guardada en
 * una pista nueva. Preparar es otra cosa: ver de dónde entra la voz, si llega
 * nivel, en qué pista va a caer y con cuánta latencia, y grabar con un botón
 * explícito.
 *
 * Aquí viven el estado de abierto/cerrado (como `monitor/monitor-panel.ts`) y
 * las frases del panel, puras y probadas en `test/record-prep.test.ts`. El
 * panel en sí está en `shell/RecordMenu.tsx`.
 */

import { create } from 'zustand';
import { formatUnit, tr } from '@orbit/core';
import { isSilentTake, noSignalText, NO_SIGNAL_AFTER_SEC } from './capture-peak';
import { samplesToMs } from './input-latency';

interface VoicePrepState {
  open: boolean;
  /** Dónde abrirlo si el usuario aún no lo movió. */
  x: number;
  y: number;
}

export const useVoicePrep = create<VoicePrepState>(() => ({ open: false, x: 160, y: 90 }));

/** Abre el panel; `near` = el botón que lo abre (cae debajo). */
export function openVoicePrep(near?: Element | null): void {
  const r = near?.getBoundingClientRect();
  useVoicePrep.setState({ open: true, ...(r ? { x: r.left, y: r.bottom + 6 } : null) });
}

export function closeVoicePrep(): void {
  useVoicePrep.setState({ open: false });
}

// ── Entrada y nivel ──────────────────────────────────────────────────────────

export type PrepInputLevel = 'closed' | 'blocked' | 'waiting' | 'ok' | 'dead';

export interface PrepInputStatus {
  level: PrepInputLevel;
  text: string;
}

/**
 * Qué decir de la entrada. `maxPeak` es el pico más alto visto desde que se
 * abrió el panel (el del medidor cae enseguida); `listeningForMs`, cuánto lleva
 * el micro abierto. A los `NO_SIGNAL_AFTER_SEC` sin nada, es una entrada
 * muerta: se dice ANTES de grabar, que es cuando sirve (C-07).
 */
export function prepInputStatus(input: {
  listening: boolean;
  error: string | null;
  guard: string | null;
  maxPeak: number;
  listeningForMs: number;
}): PrepInputStatus {
  if (input.guard) return { level: 'blocked', text: input.guard };
  if (input.error) return { level: 'blocked', text: input.error };
  if (!input.listening) {
    return { level: 'closed', text: tr('Micro cerrado: ábrelo para ver si llega nivel.', 'Mic closed: open it to check the level.') };
  }
  if (!isSilentTake(input.maxPeak)) {
    return { level: 'ok', text: tr('Llega señal. Canta la parte más fuerte: no debería tocar el rojo.', 'Signal is coming in. Sing the loudest part: it shouldn’t hit the red.') };
  }
  if (input.listeningForMs >= NO_SIGNAL_AFTER_SEC * 1000) return { level: 'dead', text: noSignalText() };
  return { level: 'waiting', text: tr('Di algo al micro…', 'Say something into the mic…') };
}

// ── Latencia ─────────────────────────────────────────────────────────────────

/** La compensación de latencia del grabador, con su origen y si sigue valiendo. */
export function prepLatencyText(
  calibration: { delaySamples: number; source: 'measured' | 'manual' | null; stale: boolean },
  sampleRate: number,
): string {
  if (calibration.delaySamples <= 0 || calibration.source === null) {
    return tr(
      'Sin calibrar: la toma puede caer unos milisegundos tarde. Se calibra en Ajustes → Audio y MIDI.',
      'Not calibrated: the take may land a few milliseconds late. Calibrate it in Settings → Audio & MIDI.',
    );
  }
  const ms = formatUnit(samplesToMs(calibration.delaySamples, sampleRate), 'ms', 0);
  const how = calibration.source === 'measured' ? tr('medida', 'measured') : tr('a mano', 'set by hand');
  const base = tr(`Se compensan ${ms} (${how}).`, `${ms} compensated (${how}).`);
  return calibration.stale
    ? `${base} ${tr('El aparato cambió desde entonces: conviene volver a medirla.', 'The device changed since then: measure it again.')}`
    : base;
}

// ── Pista ────────────────────────────────────────────────────────────────────

/** En qué pista va a caer la toma, y si «Grabar» la va a crear. */
export function prepTargetText(plan: { trackName: string; trackCreated: boolean; trackRenamed: boolean }): string {
  if (plan.trackCreated) return tr(`Se creará la pista «${plan.trackName}» al grabar.`, `The “${plan.trackName}” track will be created when you record.`);
  if (plan.trackRenamed) return tr(`Una pista vacía pasará a llamarse «${plan.trackName}» al grabar.`, `An empty track will be renamed “${plan.trackName}” when you record.`);
  return tr(`La toma cae en «${plan.trackName}».`, `The take lands on “${plan.trackName}”.`);
}
