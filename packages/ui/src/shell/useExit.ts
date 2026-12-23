/**
 * Una ventana que se cierra sigue pintada lo que dura su salida. Para el resto
 * de Orbit está cerrada desde el primer momento: esto es solo su dibujo.
 *
 * Cuánto dura lo dice el CSS, no un número repetido aquí. Con el movimiento
 * apagado, en «Clásico» o mientras se restaura el escritorio no hay fundido que
 * esperar, y se va en el mismo fotograma.
 */

import { useLayoutEffect, useReducer, type RefObject } from 'react';
import { CLOSED, presence, type Phase } from '../kit/overlay/presence';

/** Con Orbit minimizado una transición no avanza ni avisa: hasta aquí se la espera. */
const MAX_EXIT_MS = 500;

/** Llama a `done` cuando acaba el fundido de `element`; en el acto si no hay ninguno. */
export function afterFade(element: Element | null, done: () => void): (() => void) | undefined {
  // Lo demás que se esté moviendo no alarga la salida.
  const fades = (element?.getAnimations() ?? []).filter((a) => (a as CSSTransition).transitionProperty === 'opacity');
  if (fades.length === 0) {
    done();
    return undefined;
  }
  // Uno cancelado (se volvió a abrir) también avisa: quien llama lo distingue por el turno.
  void Promise.allSettled(fades.map((a) => a.finished)).then(done);
  const timer = setTimeout(done, MAX_EXIT_MS);
  return () => clearTimeout(timer);
}

export function useExit(open: boolean, element: RefObject<Element | null>): Phase {
  const [stored, send] = useReducer(presence, open, (o) => (o ? presence(CLOSED, { type: 'open' }) : CLOSED));
  // Se resuelve al pintar y no en un efecto: «cerrada» y «saliendo» son el mismo fotograma.
  const event = { type: open ? 'open' : 'close' } as const;
  const { phase, turn } = presence(stored, event);
  if (phase !== stored.phase) send(event);

  useLayoutEffect(
    () => (phase === 'closing' ? afterFade(element.current, () => send({ type: 'exited', turn })) : undefined),
    [phase, turn, element],
  );
  return phase;
}
