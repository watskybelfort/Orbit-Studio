/**
 * F12 quita de en medio las ventanas, y Alt+F12 solo las de efecto (IOS-15).
 *
 * No se cierran ni se mueven: se dejan de ver, y la misma tecla las devuelve al mismo
 * píxel y en el mismo orden. Lo que se ve lo decide un atributo de `<html>`, y no la
 * geometría, que se guarda. Abrir o traer al frente cualquiera las devuelve todas (lo hace
 * `state/ui.ts`): nadie espera una ventana que está abierta y no se ve.
 *
 * Las que están en su propia ventana de Windows se quedan: ya están fuera de en medio.
 */

import { useUiStore, type WindowsAway } from './ui';

type Asked = Exclude<WindowsAway, null>;

/** Lo que toca al pulsar: quitar lo pedido, o devolverlo si ya estaba quitado. */
export function nextAway(now: WindowsAway, asked: Asked): WindowsAway {
  return now === asked || now === 'all' ? null : asked;
}

export function toggleWindowsAway(asked: Asked): void {
  useUiStore.setState((s) => ({ away: nextAway(s.away, asked) }));
}

export function bringWindowsBack(): void {
  if (useUiStore.getState().away) useUiStore.setState({ away: null });
}

/** Lleva el estado al atributo que mira el CSS. Lo instala el escritorio. */
export function watchWindowsAway(root: HTMLElement): () => void {
  const show = ({ away }: { away: WindowsAway }): void => {
    if (away) root.dataset.away = away;
    else delete root.dataset.away;
  };
  show(useUiStore.getState());
  return useUiStore.subscribe((s, before) => {
    if (s.away !== before.away) show(s);
  });
}
