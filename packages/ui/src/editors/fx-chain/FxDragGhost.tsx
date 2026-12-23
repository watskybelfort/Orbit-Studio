/** Lo que se lleva en la mano al arrastrar un efecto. Esc lo suelta a él antes que a nada. */

import { useRef } from 'react';
import { createPortal } from 'react-dom';
import { findSlot, sameChain, tr } from '@orbit/core';
import { useLayer } from '../../kit/overlay/useLayer';
import { store } from '../../state/app';
import { chainOwner } from './chain-owner';
import { cancelFxDrag, useFxDrag, type FxDrag } from './fx-drag';

/** Lo pinta la lista de la que sale el efecto, en su ventana. */
export function FxDragGhost({ ids, doc }: { ids: readonly string[]; doc: Document }) {
  const drag = useFxDrag((s) => (s.drag && ids.includes(s.drag.id) ? s.drag : null));
  return drag && createPortal(<Ghost drag={drag} />, doc.body);
}

function Ghost({ drag }: { drag: FxDrag }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayer(ref, 'panel', cancelFxDrag);
  const { drop, copy, name } = drag;
  const track = drop && chainOwner(store.project, drop.into).name;
  const owner = drop?.into.chain === 'input' ? tr(`la entrada de «${track}»`, `the input of “${track}”`) : tr(`«${track}»`, `“${track}”`);
  const from = findSlot(store.project, drag.id);
  const same = drop && from && sameChain(from, drop.into);
  return (
    <div ref={ref} popover="manual" className="route-cable ov-full" aria-live="polite">
      <div className="route-cable__label popup fxc-ghost" style={{ left: drag.x + 14, top: drag.y + 12 }}>
        <b>{name}</b>
        <span>
          {!drop
            ? tr('Suéltalo en una lista o en una tira', 'Drop it on a list or a strip')
            : copy
              ? tr(`Copiar en ${owner}`, `Copy to ${owner}`)
              : same
                ? tr('Cambiar de sitio · Ctrl, copiar', 'Change its place · Ctrl to copy')
                : tr(`Mover a ${owner} · Ctrl, copiar`, `Move to ${owner} · Ctrl to copy`)}
        </span>
      </div>
    </div>
  );
}
