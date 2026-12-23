/**
 * Lo que oyes es lo que cae (PRO-06): de los interruptores del pie del Navegador
 * sale UN plan, y con él se escucha el loop y con él se cuadra al soltarlo.
 *
 * Es el plan de «Cuadrar al proyecto» recortado: si aquí se hiciera otra cuenta,
 * el loop cambiaría al caer. Módulo puro.
 */

import { beatsInBar, type Project } from '@orbit/core';
import type { PreviewFit } from '@orbit/engine';
import { autoDropPlan, dbToGain, withoutPitch, type AutoMatchPlan } from '../state/auto-match';

/** Con qué se escuchó un loop. */
export interface HeardFit {
  tempo: boolean;
  key: boolean;
}

/**
 * El cuadre que corresponde a lo que se oyó. Un beat entero no se transpone
 * solo, ni al escucharlo ni al soltarlo (C-05): lo ofrece el aviso.
 */
export function heardPlan(full: AutoMatchPlan, heard: HeardFit): AutoMatchPlan {
  let plan = autoDropPlan(full).apply;
  if (!heard.key) plan = withoutPitch(plan);
  if (!heard.tempo) plan = { ...plan, sourceBpm: null, stretch: false, stretchRatio: 1, offsetBeats: 0 };
  return plan;
}

/**
 * Cuántos compases son un loop. Un archivo que no dura justo suele ser una frase de
 * 1, 2, 4, 8 o 16 con la cola de la reverb detrás: esa cola no es un compás más.
 */
function loopBars(bars: number): number {
  const whole = Math.max(1, Math.round(bars));
  if (Math.abs(bars - whole) < 0.02) return whole;
  const phrase = 2 ** Math.floor(Math.log2(Math.max(1, bars)));
  return bars / phrase < 1.2 ? phrase : whole;
}

/** Cómo lo toca el motor: por dónde entra y cada cuántos compases vuelve. */
export function previewFitOf(full: AutoMatchPlan, heard: HeardFit, project: Project, loop: boolean): PreviewFit {
  const plan = heardPlan(full, heard);
  const ratio = plan.stretchRatio > 0 ? plan.stretchRatio : 1;
  const seconds = full.durationSec / ratio;
  const fit: PreviewFit = {
    ratio,
    pitch: plan.skipPitch || plan.kind === 'drums' || plan.kind === 'percussion' ? 0 : plan.pitch,
    from: 0,
    period: loop ? seconds : 0,
    atBar: true,
  };
  if (full.sourceBpm === null) return fit;
  const barSec = (beatsInBar(project.timeSig) * 60) / (full.sourceBpm * ratio);
  const period = loopBars(seconds / barSec) * barSec;
  fit.from = Math.min(full.downbeatSec / ratio, seconds) % period;
  if (loop) fit.period = period;
  return fit;
}

/** El volumen que tendrá el clip al caer (`autoMatchPatch` y `addAudioClips`). */
export function landedGain(plan: AutoMatchPlan, suggested: number | undefined): number {
  return plan.gainDb !== 0 ? dbToGain(plan.gainDb) : Math.min(2, suggested ?? 1);
}
