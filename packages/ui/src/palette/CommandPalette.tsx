/**
 * Paleta de comandos (Ctrl+K): la lista con buscador de Orbit
 * (`kit/SearchList.tsx`), centrada arriba, sobre los comandos de registry.ts.
 * Se monta SIEMPRE; con la paleta cerrada no renderiza nada. La caja
 * interior se remonta en cada apertura: comandos frescos y estado limpio.
 */

import { useRef, useState } from 'react';
import { getPaletteCommands, usePaletteStore, type PaletteCommand } from './registry';
import { commandRows } from './search';
import { tr } from '@orbit/core';
import { SearchList } from '../kit';
import type { SearchListClasses } from '../kit/SearchList';
import { useLayer } from '../kit/overlay/useLayer';
import './palette.css';

/** Máximo de resultados pintados (se recorta antes de agrupar). */
const MAX_RESULTS = 40;

const CLASSIC: SearchListClasses = {
  box: 'palette-box',
  input: 'palette-input',
  list: 'palette-list',
  group: 'palette-group',
  title: 'palette-group-label',
  row: 'palette-item',
  on: 'selected',
  name: 'palette-item-title',
  aside: 'palette-shortcut',
  empty: 'palette-empty',
};

export function CommandPalette() {
  const open = usePaletteStore((s) => s.open);
  if (!open) return null;
  return <PaletteBox />;
}

/** Caja interior: vive solo mientras la paleta está abierta. */
function PaletteBox() {
  const closePalette = usePaletteStore((s) => s.closePalette);
  // Encima de todo, también de un panel flotante; Esc la cierra a ella y el foco
  // vuelve a donde estaba.
  const overlayRef = useRef<HTMLDivElement>(null);
  useLayer(overlayRef, 'dialog', closePalette);

  // Proveedores evaluados UNA vez por apertura (el componente se remonta al abrir).
  const [commands] = useState<PaletteCommand[]>(getPaletteCommands);

  return (
    <div
      ref={overlayRef}
      popover="manual"
      className="palette-overlay ov-full"
      onKeyDown={(e) => {
        // Es un diálogo modal y se maneja entero desde el campo: el foco no se va
        // al estudio de atrás.
        if (e.key === 'Tab') e.preventDefault();
      }}
      onPointerDown={(e) => {
        // Clic en el velo (fuera de la caja): cerrar sin ejecutar nada.
        if (e.target === e.currentTarget) closePalette();
      }}
    >
      <div className="palette popup" role="dialog" aria-modal="true" aria-label={tr('Paleta de comandos', 'Command palette')}>
        <SearchList
          size="lg"
          label={tr('Buscar un comando', 'Search for a command')}
          placeholder={tr('Escribe un comando…', 'Type a command…')}
          memory="commands"
          classic={CLASSIC}
          find={(query, recent) => commandRows(commands, query, { recent, limit: MAX_RESULTS })}
          onPick={({ command }) => {
            closePalette();
            command.run();
          }}
          empty={tr('Sin resultados', 'No results')}
        />
      </div>
    </div>
  );
}
