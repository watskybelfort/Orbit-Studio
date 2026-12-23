/** «Orbit Studio», dibujado: se ve igual esté o no instalada la letra. Toma el color del
 *  texto. La mayúscula mide el 90 % del alto y va centrada: al lado del emblema basta
 *  con alinearlos al centro. */

import type { SVGProps } from 'react';
import { NOMBRE } from './trazos';

export interface NombreProps extends SVGProps<SVGSVGElement> {
  /** Alto, en px. */
  size?: number;
}

export function Nombre({ size = 18, ...rest }: NombreProps) {
  return (
    <svg height={size} viewBox={NOMBRE.caja} fill="currentColor" role="img" aria-label="Orbit Studio" focusable="false" {...rest}>
      <path d={NOMBRE.d} />
    </svg>
  );
}
