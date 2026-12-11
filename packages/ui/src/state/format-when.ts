/**
 * Fechas de los avisos, en español y sin depender del idioma del sistema.
 *
 * El cartel de recuperar decía «(12/9/2026, 3:53:54 PM)»: `toLocaleString()`
 * sin locale saca el formato de EE. UU. en un Windows en inglés. Aquí se
 * escribe a mano, con reloj de 24 h, como se dice:
 *
 * - hoy → «hoy a las 15:53»
 * - ayer → «ayer a las 15:53»
 * - este año → «9 dic, 15:53»
 * - otro año → «9 dic 2025, 15:53»
 *
 * `now` se inyecta para poder probarlo; la hora es la local del equipo.
 */

import { tr } from '@orbit/core';

const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sept', 'oct', 'nov', 'dic'];
const MONTHS_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function two(n: number): string {
  return String(n).padStart(2, '0');
}

function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

/** «hoy a las 15:53», «ayer a las 9:05», «9 dic, 15:53» o «9 dic 2025, 15:53». */
export function formatWhen(at: number, now: number = Date.now()): string {
  if (!Number.isFinite(at)) return '';
  const date = new Date(at);
  const today = new Date(now);
  const clock = `${date.getHours()}:${two(date.getMinutes())}`;
  if (sameDay(date, today)) return tr(`hoy a las ${clock}`, `today at ${clock}`);
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  if (sameDay(date, yesterday)) return tr(`ayer a las ${clock}`, `yesterday at ${clock}`);
  const day = tr(`${date.getDate()} ${MONTHS[date.getMonth()]}`, `${MONTHS_EN[date.getMonth()]} ${date.getDate()}`);
  const year = date.getFullYear() === today.getFullYear() ? '' : ` ${date.getFullYear()}`;
  return `${day}${year}, ${clock}`;
}
