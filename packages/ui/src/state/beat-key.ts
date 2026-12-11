/**
 * «Leer la tonalidad del beat»: la regla de cuándo lo leído se queda como la
 * tonalidad del tema. Puro (sin store ni worker): lo usa `flow-tune.ts`, que es
 * quien lee, y se prueba en `test/beat-key.test.ts`.
 *
 * Nace de una queja: el Editor de audio decía «Do menor (deducida del audio del
 * beat)» y a la vez el transporte seguía en «Sin tonalidad», la Cadena vocal
 * avisaba de La menor y el Autotune entraba en La menor. Cada pieza leía
 * `project.key`, y lo deducido solo se guardaba si alguien pulsaba «Usar como
 * tonalidad del tema». Ahora, al leerla, se FIJA —si el tema no tenía ninguna—
 * y todas las piezas dicen lo mismo.
 */

import { projectKeyLabel, type Command, type Project, type ProjectKey, tr } from '@orbit/core';

/**
 * El comando que guarda una tonalidad deducida como la del tema, o `null` si no
 * toca: no se dedujo nada, el tema ya tiene una (manual o no: leer el beat no
 * discute lo que ya está; para eso está «Detectar» del transporte), o lo que
 * llega no es una detección.
 *
 * `setProjectKey` es un paso de undo y, en el mismo paso, lleva a la tonalidad
 * nueva los Autotune que seguían a la de fábrica.
 */
export function adoptDetectedKeyCommand(
  project: Pick<Project, 'key'>,
  detected: ProjectKey | null | undefined,
): Command | null {
  if (!detected || project.key) return null;
  if (detected.source === 'manual') return null;
  return { type: 'setProjectKey', key: detected };
}

/** Etiqueta del paso de undo. */
export const BEAT_KEY_UNDO_LABEL = tr('Tonalidad del tema leída del beat', 'Song key read from the beat');

/** «Tonalidad del tema: Do menor natural (leída del beat).» */
export function adoptedKeyMessage(key: ProjectKey): string {
  const from =
    key.source === 'midi'
      ? tr('leída de las notas MIDI', 'read from the MIDI notes')
      : tr('leída del beat', 'read from the beat');
  return tr(`Tonalidad del tema: ${projectKeyLabel(key)} (${from}).`, `Song key: ${projectKeyLabel(key)} (${from}).`);
}
