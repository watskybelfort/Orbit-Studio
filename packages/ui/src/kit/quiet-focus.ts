/**
 * Da el foco sin dibujar el aro: al abrir una ventana nadie ha tocado el teclado
 * todavía. En cuanto se use, el aro sale solo.
 */
export function quietFocus(el: HTMLElement | null | undefined): void {
  el?.focus({ preventScroll: true, focusVisible: false } as FocusOptions);
}
