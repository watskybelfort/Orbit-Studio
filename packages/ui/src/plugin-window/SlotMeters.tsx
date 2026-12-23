/**
 * Los medidores de los lados: lo que entra, lo que sale y, si el efecto baja el nivel,
 * cuánto. Una raya guarda el pico un segundo y la cifra, el más alto desde el último
 * clic. Se escriben a mano en su estilo: React no se entera de los 22 cuadros por segundo.
 */

import { useEffect, useRef } from 'react';
import { formatDb, tr, type Id } from '@orbit/core';
import { SLOT_POINT_STRIDE } from '@orbit/engine';
import { Ballistics, GR_RANGE_DB, METER_FLOOR_DB, meterHeight, toDb } from './levels';
import { watchSlot } from './slot-watch';

type Which = 'in' | 'out' | 'gr';
const NAMES: Record<Which, string> = {
  in: tr('Entrada', 'Input'),
  out: tr('Salida', 'Output'),
  gr: tr('Reducción', 'Reduction'),
};
const SHORT: Record<Which, string> = { in: tr('Ent', 'In'), out: tr('Sal', 'Out'), gr: tr('Red', 'GR') };
/** Dónde va su número en cada punto. */
const AT: Record<Which, number> = { in: 0, out: 1, gr: 2 };

export function SlotMeter({ id, which }: { id: Id; which: Which }) {
  const bar = useRef<HTMLSpanElement>(null);
  const hold = useRef<HTMLSpanElement>(null);
  const text = useRef<HTMLSpanElement>(null);
  const [rest, height] = which === 'gr'
    ? [0, (db: number) => Math.min(1, db / GR_RANGE_DB)] as const
    : [METER_FLOOR_DB, meterHeight] as const;
  const state = useRef<Ballistics | null>(null);
  state.current ??= new Ballistics(rest);

  const label = (db: number): string => (db <= rest + 0.05 ? '–' : formatDb(which === 'gr' ? -db : db, { unit: '' }));

  useEffect(() => {
    let shown = '';
    return watchSlot(id, 0, ({ points, count }) => {
      const s = state.current!;
      let level = which === 'gr' ? 1 : 0;
      for (let i = 0; i < count; i++) {
        const v = points[i * SLOT_POINT_STRIDE + AT[which]]!;
        level = which === 'gr' ? Math.min(level, v) : Math.max(level, v);
      }
      s.push(which === 'gr' ? -toDb(level) : toDb(level), performance.now());
      const now = `${height(s.level).toFixed(3)}|${height(s.held).toFixed(3)}|${label(s.max)}`;
      if (now === shown) return;
      shown = now;
      const [h, p, t] = now.split('|');
      bar.current!.style.transform = `scaleY(${h})`;
      hold.current!.style.transform = `translateY(${(which === 'gr' ? Number(p) : 1 - Number(p)) * 100}%)`;
      text.current!.textContent = t!;
      text.current!.classList.toggle('is-hot', which === 'out' && s.max > 0);
    });
    // `height` y `label` salen de `which`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, which]);

  return (
    <button
      type="button"
      className={`fxw-meter is-${which}`}
      title={tr(`${NAMES[which]}: el pico más alto. Un clic lo borra.`, `${NAMES[which]}: highest peak. Click to clear.`)}
      aria-label={tr(`${NAMES[which]}: borrar el pico`, `${NAMES[which]}: clear the peak`)}
      onClick={() => {
        state.current!.reset();
        text.current!.textContent = '–';
      }}
    >
      <span className="fxw-meter-track" aria-hidden="true">
        <span className="fxw-meter-bar" ref={bar} />
        <span className="fxw-meter-hold" ref={hold} />
      </span>
      <span className="fxw-meter-db" ref={text}>–</span>
      <span className="fxw-meter-name" aria-hidden="true">{SHORT[which]}</span>
    </button>
  );
}
