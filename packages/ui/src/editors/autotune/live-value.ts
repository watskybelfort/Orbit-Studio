/**
 * Un valor vivo del Autotune (tono, latencia) en React, a ~30 fps y con UN solo
 * `requestAnimationFrame` para las dos vistas del panel y «Escucharme en vivo»
 * (`live-clock.ts`).
 */

import { useEffect, useRef, useState } from 'react';
import { LiveClock } from './live-clock';

const liveClock = new LiveClock();

/**
 * Un valor que se relee en cada tic del reloj compartido. Si `read` devuelve
 * lo mismo que la vez anterior (`Object.is`), React no re-renderiza: cada
 * consumidor decide así si lo que enseña cambió.
 */
export function useLiveValue<T>(read: (now: number) => T, initial: () => T): T {
  const [value, setValue] = useState(initial);
  const readRef = useRef(read);
  readRef.current = read;
  useEffect(() => liveClock.subscribe((now) => setValue(readRef.current(now))), []);
  return value;
}
