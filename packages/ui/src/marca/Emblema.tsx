/** El emblema de Orbit. Los colores los pone el tema (`theme/marca.css`), y van como
 *  atributos y no en `style`: así vale también en la web, que no admite estilos en línea. */

import { useId, type SVGProps } from 'react';
import { EMBLEMA } from './trazos';

export interface EmblemaProps extends SVGProps<SVGSVGElement> {
  /** Lado, en px. */
  size?: number;
}

export function Emblema({ size = 28, ...rest }: EmblemaProps) {
  const orbita = useId();
  return (
    <svg width={size} height={size} viewBox={EMBLEMA.caja} fill="none" strokeWidth={EMBLEMA.grosor} strokeLinecap="round" aria-hidden="true" focusable="false" {...rest}>
      <linearGradient id={orbita} gradientUnits="userSpaceOnUse" {...EMBLEMA.degradado}>
        <stop stopColor="var(--brand-ring-a)" />
        <stop offset="1" stopColor="var(--brand-ring-b)" />
      </linearGradient>
      <path d={EMBLEMA.aro} stroke={`url(#${orbita})`} />
      <circle {...EMBLEMA.satelite} fill="var(--brand-ink)" />
      <path d={EMBLEMA.ondas} stroke="var(--brand-ink)" />
    </svg>
  );
}
