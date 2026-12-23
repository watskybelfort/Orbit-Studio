/** La fila «Agacharse con «Kick»» de un menú (PRO-09). */

import type { ChainRef } from '@orbit/core';
import { tr } from '@orbit/core';
import { duckOfferNow, runDuck } from '../state/duck-kick';

export function DuckMenuItem({ at, onDone }: { at: ChainRef; onDone: () => void }) {
  const offer = duckOfferNow(at);
  if (!offer) return null;
  return (
    <button
      className="menu-item"
      title={tr('Baja 6 dB a cada golpe del kick y vuelve, para que se oigan los dos', 'Drops 6 dB on every kick hit and comes back, so both can be heard')}
      onClick={() => {
        runDuck(offer);
        onDone();
      }}
    >
      {offer.label}
    </button>
  );
}
