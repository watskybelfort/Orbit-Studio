import { type ReactNode } from 'react';
import { MenuPortal } from '../../widgets/MenuPortal';

/**
 * Menús del mixer, por portal.
 *
 * Antes se colocaban a mano contra `window.innerWidth/innerHeight` de la
 * ventana PRINCIPAL: con el mixer desacoplado en su propia ventana, el menú se
 * recortaba contra un viewport que no era el suyo y podía acabar fuera de
 * pantalla. MenuPortal lo mide dentro de la ventana del ancla y lo pinta en su
 * <body>, fuera del `overflow: hidden` de la ventana interna.
 */
export function FloatingMenu({
  x,
  y,
  anchor,
  onClose,
  className = 'mixer-menu',
  children,
}: {
  x: number;
  y: number;
  anchor: Element | null;
  onClose: () => void;
  /** Clase del marco: la de los menús de lista por defecto. */
  className?: string;
  children: ReactNode;
}) {
  return (
    <MenuPortal anchor={anchor} x={x} y={y} onClose={onClose} className={className}>
      {children}
    </MenuPortal>
  );
}
