/**
 * Nombre visible de un parámetro en el Editor de canal, con el glosario.
 *
 * Las etiquetas de los parámetros vienen de core (`model/params.ts`), que las
 * comparte con el motor, el MCP y los proyectos guardados: ahí siguen siendo
 * «Reverse» o «Fade In». En pantalla se traducen con el mismo glosario que el
 * resto de la interfaz (`shell/glossary.ts`: Reverse → Invertir, Fade in →
 * Entrada suave…), y el nombre original queda en el tooltip para quien lo
 * busque como en FL.
 */

import { TRANSLATED_TERMS } from '../../shell/glossary';

/** La etiqueta traducida si el glosario la traduce; si no, la misma. */
export function channelParamLabel(label: string): string {
  const key = label.trim().toLocaleLowerCase('en');
  const hit = TRANSLATED_TERMS.find((t) => t.term.toLocaleLowerCase('en') === key);
  return hit ? hit.es : label;
}

/** Tooltip: el nombre de FL cuando la etiqueta se tradujo; si no, nada. */
export function channelParamTooltip(label: string): string | undefined {
  const shown = channelParamLabel(label);
  return shown === label ? undefined : `${shown} (${label})`;
}
