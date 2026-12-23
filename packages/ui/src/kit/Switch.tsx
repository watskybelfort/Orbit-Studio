/**
 * Interruptor: algo está puesto o no, y cambia en el acto. Verde es encendido
 * (`theme/estados.css`); el pomo, a un lado o al otro, lo dice sin el color.
 *
 * Suelto mide 44×20. En una lista apretada no hay uno más pequeño: ahí va el piloto
 * de 9 px.
 */

import type { Ref } from 'react';
import { useClassicLook } from './classic';
import './kit.css';
import './clasico.css';

export interface SwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  /** Qué enciende. */
  label: string;
  disabled?: boolean;
  title?: string;
  /** `id` de la frase que lo explica. */
  describedBy?: string;
  /** Su clase de antes, para «Clásico»; encendido llevaba además `on`. */
  classic?: string;
  ref?: Ref<HTMLButtonElement>;
}

export function Switch({ checked, onChange, label, disabled, title, describedBy, classic, ref }: SwitchProps) {
  const old = useClassicLook(classic);
  return (
    <button
      ref={ref}
      type="button"
      role="switch"
      className={old === null ? 'o-sw' : `${old}${checked ? ' on' : ''}`}
      aria-checked={checked}
      aria-label={label}
      aria-describedby={describedBy}
      disabled={disabled}
      title={title}
      onClick={() => onChange(!checked)}
    >
      {old !== null && <span className={`${old}-knob`} />}
    </button>
  );
}
