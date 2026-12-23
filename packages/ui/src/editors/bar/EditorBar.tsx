/**
 * La barra de Automatización, LFO, Enrutado y Editor de audio: qué se edita, las
 * herramientas, el zoom y lo que se usa poco, siempre en ese orden.
 */

import type { ReactNode } from 'react';
import { formatPercent, tr } from '@orbit/core';
import { IconMinus, IconMore, IconPlus } from '../../icons';
import { IconButton } from '../../kit';
import { useUiStyle } from '../../kit/use-ui-style';
import { MenuButton } from '../../shell/menu-list';
import type { MenuItem } from '../../shell/menu-model';
import { MAX_ZOOM, zoomStep } from './zoom';
import './editor-bar.css';

export interface BarZoom {
  value: number;
  min?: number;
  max?: number;
  onChange: (value: number) => void;
  /** Pulsar la cifra: todo a la vista. */
  onFit: () => void;
}

export interface EditorBarProps {
  title: string;
  /** El color de lo que se edita. */
  color?: string;
  children?: ReactNode;
  zoom?: BarZoom;
  /** Lo de «Más», pedido al abrirlo. */
  more?: () => MenuItem[];
}

export function EditorBar({ title, color, children, zoom, more }: EditorBarProps) {
  const classic = useUiStyle() === 'classic';
  return (
    <div className="ebar">
      {color && <span className="ebar-color" style={{ backgroundColor: color }} />}
      <span className="ebar-title" title={title}>{title}</span>
      <div className="ebar-tools">{children}</div>
      {(zoom || more) && (
        <div className="ebar-end">
          {zoom && <Zoom {...zoom} />}
          {more && (
            <MenuButton className={classic ? 'tbtn' : 'o-ib'} title={tr('Más', 'More')} aria-label={tr('Más', 'More')} items={more}>
              <IconMore size={16} />
            </MenuButton>
          )}
        </div>
      )}
    </div>
  );
}

function Zoom({ value, min = 1, max = MAX_ZOOM, onChange, onFit }: BarZoom) {
  return (
    <div className="ebar-zoom" role="group" aria-label={tr('Zoom', 'Zoom')}>
      <IconButton size="sm" label={tr('Alejar', 'Zoom out')} disabled={value <= min + 1e-6} classic={{ className: 'tbtn', content: <IconMinus size={12} /> }} onClick={() => onChange(zoomStep(value, -1, min, max))}>
        <IconMinus size={14} />
      </IconButton>
      <button type="button" className="ebar-fit" title={tr('Ver todo', 'Fit')} onClick={onFit}>
        {formatPercent(value)}
      </button>
      <IconButton size="sm" label={tr('Acercar', 'Zoom in')} disabled={value >= max - 1e-6} classic={{ className: 'tbtn', content: <IconPlus size={12} /> }} onClick={() => onChange(zoomStep(value, 1, min, max))}>
        <IconPlus size={14} />
      </IconButton>
    </div>
  );
}
