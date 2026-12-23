/** Abrir la ventana de un efecto desde cualquier sitio que lo nombre. */

import type { EffectSlot, Id } from '@orbit/core';
import { usePluginsStore } from '../state/plugins';
import { useUiStore } from '../state/ui';
import type { Size } from '../widgets/floating-place';
import { fxLook } from './specs';
import { slotKind } from './use-slot';
import { closeFx, isFrontFx, openFx, raiseFx, useFxWindows } from './window-store';

/** Donde se pintan las ventanas de un documento: el escritorio, o la ventana suelta entera. */
export const deskOf = (doc: Document): HTMLElement => doc.querySelector<HTMLElement>('.workspace') ?? doc.body;

export const roomOf = (desk: HTMLElement): Size => ({ w: desk.clientWidth, h: desk.clientHeight });

export const fxType = (slot: EffectSlot): string => (slot.kind === 'plugin' ? `plugin:${slot.pluginId ?? ''}` : slot.kind);

/** `from`: la lista desde la que se abre. Sale a su lado, y en su misma ventana de Windows. */
export function openFxWindow(slot: EffectSlot, from: Element | null, byKeyboard = false): void {
  const home = from?.ownerDocument ?? document;
  const desk = deskOf(home);
  const list = (from?.closest('.mixer-chain') ?? from)?.getBoundingClientRect();
  const { left, top } = desk.getBoundingClientRect();
  openFx({
    id: slot.id,
    type: fxType(slot),
    size: fxLook(slot.kind, slotKind(slot, usePluginsStore.getState().plugins).specs).size,
    home,
    room: roomOf(desk),
    list: list ? { left: list.left - left, right: list.right - left, top: list.top - top, bottom: list.bottom - top } : null,
    byKeyboard,
  });
}

/** La que estaba al frente al apretar: ese mismo clic trae delante el Mixer, y al soltar ya no lo está. */
let pressed: Id | null = null;

/** Al apretar su fila, antes de que el clic llegue a la ventana en la que está. */
export function pressFxRow(id: Id): void {
  const own = useFxWindows.getState().open.find((w) => w.id === id);
  pressed = own && isFrontFx(own) ? id : null;
}

/** Un clic la abre; si ya está al frente, la cierra; si otra la tapa o está quitada de en medio, la trae. */
export function toggleFxWindow(slot: EffectSlot, from: Element | null, byKeyboard = false): void {
  const own = useFxWindows.getState().open.find((w) => w.id === slot.id);
  const wasFront = !byKeyboard && pressed === slot.id;
  pressed = null;
  if (!own || own.home !== (from?.ownerDocument ?? document)) openFxWindow(slot, from, byKeyboard);
  else if (useUiStore.getState().away) raiseFx(slot.id);
  else if (wasFront || isFrontFx(own)) closeFx(slot.id);
  else raiseFx(slot.id);
}
