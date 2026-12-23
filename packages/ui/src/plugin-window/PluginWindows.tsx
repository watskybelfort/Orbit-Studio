/**
 * Todas las ventanas de efecto abiertas, en el mismo orden que los editores (la última
 * que se toca, encima) y por debajo de los menús y los avisos. Las de un Mixer sacado a su ventana se pintan en la suya.
 */

import { useEffect, useLayoutEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { findSlot, tr } from '@orbit/core';
import { store } from '../state/app';
import { usePluginsStore } from '../state/plugins';
import { lastLocalUndo, toast, undoAction } from '../state/toasts';
import type { Size } from '../widgets/floating-place';
import { clearAb } from './ab';
import { useUiStore } from '../state/ui';
import { deskOf, openFxWindow, roomOf } from './open';
import { PluginWindow } from './PluginWindow';
import { readSlot, slotKind, type SlotView } from './use-slot';
import { closeAllFx, closeFx, loadFxMemory, rehomeFx, useFrontFx, useFxWindows, type FxWindow } from './window-store';
import './plugin-window.css';

export function PluginWindows() {
  const open = useFxWindows((s) => s.open);
  useEffect(() => void loadFxMemory(), []);
  useEffect(watchRemoved, []);
  const homes = [...new Set(open.map((w) => w.home))];
  return homes.map((home) => createPortal(<Desk home={home} windows={open.filter((w) => w.home === home)} />, deskOf(home), homeKey(home)));
}

const keys = new WeakMap<Document, string>();
function homeKey(home: Document): string {
  const known = keys.get(home) ?? `fx-${Math.random()}`;
  keys.set(home, known);
  return known;
}

function Desk({ home, windows }: { home: Document; windows: readonly FxWindow[] }) {
  const fxZ = useUiStore((s) => s.fxZ);
  const first = useFrontFx();
  const alone = home !== document;
  const front = alone ? windows.at(-1)?.id : first;
  const [room, setRoom] = useState<Size>(() => roomOf(deskOf(home)));

  useLayoutEffect(() => {
    const desk = deskOf(home);
    const view = home.defaultView as (Window & typeof globalThis) | null;
    if (!view) return undefined;
    const measure = () => setRoom((was) => {
      const now = roomOf(desk);
      return was.w === now.w && was.h === now.h ? was : now;
    });
    const observer = new view.ResizeObserver(measure);
    observer.observe(desk);
    measure();
    const gone = () => rehomeFx(home);
    if (home !== document) view.addEventListener('pagehide', gone);
    return () => {
      observer.disconnect();
      view.removeEventListener('pagehide', gone);
    };
  }, [home]);

  return (
    <div className="fxw-desk" data-alone={alone || undefined}>
      {/* Siempre en el mismo orden: traer una al frente es su `z`, no moverla en el árbol, que le quitaría el foco. */}
      {[...windows].sort((a, b) => (a.id < b.id ? -1 : 1)).map((w) => (
        <PluginWindow key={w.id} win={w} z={fxZ[w.id] ?? 0} front={front === w.id} room={room} />
      ))}
    </div>
  );
}

/**
 * Cierra la ventana de un efecto que ya no está. Si lo ha quitado alguien, lo dice y
 * deja volver atrás; si se ha abierto otro proyecto o se ha deshecho, basta con cerrarla.
 */
function watchRemoved(): () => void {
  let steps = store.history.length;
  let replaced = false;
  /** Cómo era cada uno: cuando falta ya no hay a quién preguntar. */
  const seen = new Map<string, SlotView>();
  const look = () => {
    seen.clear();
    for (const { id } of useFxWindows.getState().open) {
      const view = readSlot(store.project, id);
      if (view) seen.set(id, view);
    }
  };
  const check = () => {
    const { open } = useFxWindows.getState();
    const removed = !replaced && store.history.length > steps;
    steps = store.history.length;
    const all = replaced;
    replaced = false;
    const gone = open.filter((w) => !findSlot(store.project, w.id));
    if (gone.length === 0) return;
    if (all && gone.length === open.length) {
      closeAllFx();
      clearAb();
      return;
    }
    for (const w of gone) {
      const was = seen.get(w.id);
      closeFx(w.id);
      if (removed && was) sayRemoved(w, was);
    }
  };
  const offs = [
    store.subscribe(check),
    store.subscribeBeforeReplace(() => { replaced = true; }),
    useFxWindows.subscribe(look),
  ];
  look();
  return () => offs.forEach((off) => off());
}

function sayRemoved(win: FxWindow, was: SlotView): void {
  const { name } = slotKind(was.slot, usePluginsStore.getState().plugins);
  const last = store.history.at(-1);
  const undo = last?.origin === 'local' ? lastLocalUndo(store) : null;
  const back = undo && undoAction(undo);
  toast({
    text: tr(`Se quitó ${name} de «${was.owner}».`, `${name} was removed from “${was.owner}”.`),
    dedupeKey: `fx-removed:${win.id}`,
    action: back && {
      ...back,
      run: () => {
        back.run();
        const now = findSlot(store.project, win.id);
        if (now) openFxWindow(now.slot, null);
      },
    },
  });
}
