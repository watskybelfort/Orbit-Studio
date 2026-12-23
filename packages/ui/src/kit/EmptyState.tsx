/** Estado vacío: qué falta, en una frase, y el botón que lo arregla. Nunca solo el hueco. */

import type { ReactNode } from 'react';
import './kit.css';
import './clasico.css';

export interface EmptyStateProps {
  /** De 32 px. */
  icon?: ReactNode;
  title: string;
  /** Una frase más, si hace falta. */
  children?: ReactNode;
  /** Uno o dos botones. */
  actions?: ReactNode;
  /** Lo anuncia el lector de pantalla: para una búsqueda que se queda sin nada. */
  live?: boolean;
}

export function EmptyState({ icon, title, children, actions, live }: EmptyStateProps) {
  return (
    <div className="o-empty" role={live ? 'status' : undefined}>
      {icon}
      <p className="o-empty__title">{title}</p>
      {children && <p className="o-empty__text">{children}</p>}
      {actions && <div className="o-empty__actions">{actions}</div>}
    </div>
  );
}
