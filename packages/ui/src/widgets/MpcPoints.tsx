/** Los cuatro swings de una MPC, a un clic (PRO-23). */

import { formatPercent, MPC_POINTS, mpcToSwing, swingToMpc, tr } from '@orbit/core';
import { Segmented } from '../kit';

export function MpcPoints({ value, onChange }: { value: number; onChange: (swing: number) => void }) {
  const now = MPC_POINTS.find((percent) => Math.abs(swingToMpc(value) - percent) < 0.05);
  return (
    <Segmented
      wide
      label={tr('Swing de MPC', 'MPC swing')}
      value={now === undefined ? null : String(now)}
      options={MPC_POINTS.map((percent) => ({ value: String(percent), label: formatPercent(percent / 100) }))}
      onChange={(percent) => onChange(mpcToSwing(Number(percent)))}
    />
  );
}
