/**
 * Lo que hace cada efecto mientras suena (PLG-13), repartido entre sus ventanas. El
 * motor mira cuatro a la vez: las cuatro de más al frente. El audio de antes y de
 * después, de uno solo, es de la primera que lo pida.
 */

import { SLOT_LIVE, SLOT_POINT_STRIDE, SLOT_POINTS, SLOT_WATCH_MAX, type MeterFrame, type SlotTap, type SlotWatch } from '@orbit/engine';
import type { Id } from '@orbit/core';
import { engine } from '../state/app';
import { onMeterFrame } from '../state/meter-feed';
import { useFxWindows, type FxWindows } from './window-store';

/** Un cuadro de un efecto. Es el mismo objeto cada vez: quien quiera guardar algo, lo copia. */
export interface SlotFrame {
  /** `count` puntos de `SLOT_POINT_STRIDE`: entrada, salida, ganancia mínima y su dato propio, lineales. */
  points: Float32Array;
  count: number;
  /** Los valores de ahora, con su curva o su LFO encima, en el orden de sus parámetros. NaN donde no hay. */
  live: Float32Array;
  /** El audio de antes y el de después; `null` si el que se mira es otro. */
  before: Float32Array | null;
  after: Float32Array | null;
}

export interface SlotWatcher {
  id: Id;
  tap: SlotTap;
  frame: (frame: SlotFrame) => void;
}

/** A quién mira el motor: las ventanas de más al frente que lo hayan pedido. */
export function slotsToWatch(open: FxWindows, watchers: readonly Pick<SlotWatcher, 'id' | 'tap'>[]): SlotWatch[] {
  const list: SlotWatch[] = [];
  let tapped = false;
  for (const { id } of [...open].reverse()) {
    const own = watchers.filter((w) => w.id === id);
    if (own.length === 0 || list.length === SLOT_WATCH_MAX) continue;
    const tap: SlotTap = tapped ? 0 : (Math.max(...own.map((w) => w.tap)) as SlotTap);
    tapped ||= tap > 0;
    list.push({ slotId: id, tap });
  }
  return list;
}

const watchers = new Set<SlotWatcher>();
let sent = '[]';
let tapped: Id | null = null;
let stop: (() => void) | null = null;

function sync(): void {
  const list = slotsToWatch(useFxWindows.getState().open, [...watchers]);
  const key = JSON.stringify(list);
  if (key === sent) return;
  sent = key;
  tapped = list.find((w) => w.tap > 0)?.slotId ?? null;
  engine.watchSlots(list);
}

const frame: SlotFrame = { points: new Float32Array(0), count: 0, live: new Float32Array(0), before: null, after: null };

function deliver(meters: MeterFrame): void {
  const { slotIds, slotPoints, slotLive } = meters;
  if (!slotIds || !slotPoints || !slotLive) return;
  slotIds.forEach((id, k) => {
    if (!id) return;
    const stride = SLOT_POINTS * SLOT_POINT_STRIDE;
    frame.points = slotPoints.subarray(k * stride, (k + 1) * stride);
    frame.count = meters.slotPointCount ?? 0;
    frame.live = slotLive.subarray(k * SLOT_LIVE, (k + 1) * SLOT_LIVE);
    frame.before = id === tapped ? (meters.slotTapA ?? null) : null;
    frame.after = id === tapped ? (meters.slotTapB ?? null) : null;
    for (const w of watchers) if (w.id === id) w.frame(frame);
  });
}

/** Mira un efecto con la ventana abierta. Devuelve cómo dejarlo: lo que se devuelve en un `useEffect`. */
export function watchSlot(id: Id, tap: SlotTap, onFrame: SlotWatcher['frame']): () => void {
  const watcher: SlotWatcher = { id, tap, frame: onFrame };
  watchers.add(watcher);
  if (!stop) {
    const offs = [onMeterFrame(deliver), useFxWindows.subscribe(sync)];
    stop = () => offs.forEach((off) => off());
  }
  sync();
  return () => {
    watchers.delete(watcher);
    sync();
    if (watchers.size > 0) return;
    stop?.();
    stop = null;
  };
}
