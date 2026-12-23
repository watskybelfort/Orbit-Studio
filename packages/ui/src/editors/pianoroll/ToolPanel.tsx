/**
 * El marco de las herramientas con panel del Piano Roll: arpegiar, strum, trocear.
 * Lo que se mueve suena al momento sobre las notas de verdad; aceptar solo cierra, y
 * cancelar (o Esc) las deja como estaban (`tool-session.ts`).
 */

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { tr } from '@orbit/core';
import { PopupButton } from '../../kit';
import { useLayer } from '../../kit/overlay/useLayer';
import { IconClose } from '../../icons';

export interface ToolPanelProps {
  title: string;
  /** A cuántas notas afecta. */
  count: number;
  /** Lo que hay que saber en vez de cuántas son: que con estas notas no hace nada. */
  notice?: string | null;
  onReset: () => void;
  onAccept: () => void;
  onCancel: () => void;
  children: ReactNode;
}

export function ToolPanel({ title, count, notice, onReset, onAccept, onCancel, children }: ToolPanelProps) {
  const box = useRef<HTMLDivElement>(null);
  useLayer(box, 'panel', onCancel);
  // Con el foco dentro, Intro acepta sin ir a por el botón.
  useLayoutEffect(() => box.current?.focus({ preventScroll: true }), []);
  const subtitle =
    count === 0
      ? tr('Este canal no tiene notas todavía.', 'This channel has no notes yet.')
      : notice ??
        (count === 1
          ? tr('Sobre 1 nota · cada cambio se oye al momento', 'On 1 note · you hear every change right away')
          : tr(`Sobre ${count} notas · cada cambio se oye al momento`, `On ${count} notes · you hear every change right away`));

  return (
    <div
      ref={box}
      className="pr-arp"
      tabIndex={-1}
      aria-label={title}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && e.target === e.currentTarget) onAccept();
      }}
    >
      <div className="pr-riff-head">
        <span className="pr-riff-title">{title}</span>
        <button className="tbtn" onClick={onCancel} title={tr('Cancelar y dejarlo como estaba (Esc)', 'Cancel and leave it as it was (Esc)')}>
          <IconClose className="glyph" size={12} />
        </button>
      </div>
      <p className="pr-riff-scale">{subtitle}</p>
      {children}
      <div className="pr-riff-actions">
        <button className="tbtn" onClick={onReset} title={tr('Volver a los valores de fábrica', 'Back to factory defaults')}>
          {tr('Restablecer', 'Reset')}
        </button>
        <button className="tbtn" onClick={onCancel} title={tr('Dejar las notas como estaban (Esc)', 'Leave the notes as they were (Esc)')}>
          {tr('Cancelar', 'Cancel')}
        </button>
        <button className="tbtn active" onClick={onAccept} title={tr('Quedarse con el cambio (Intro)', 'Keep the change (Enter)')}>
          {tr('Aceptar', 'Accept')}
        </button>
      </div>
    </div>
  );
}

/** Los ajustes de un panel: cada cambio se aplica al momento, y abrirlo ya es el primero. */
export function useLiveSettings<S>(initial: S, preview: (settings: S) => void): [S, (next: S) => void] {
  const [settings, setSettings] = useState(initial);
  const latest = useRef(preview);
  latest.current = preview;
  const [first] = useState(initial);
  useEffect(() => latest.current(first), [first]);
  return [
    settings,
    (next) => {
      setSettings(next);
      latest.current(next);
    },
  ];
}

/** De cuánto en cuánto. `null` = lo que marque la rejilla del editor. */
const STEPS: readonly { label: string; beats: number | null }[] = [
  { label: tr('Rejilla', 'Grid'), beats: null },
  { label: '1 beat', beats: 1 },
  { label: '1/2', beats: 0.5 },
  { label: '1/3', beats: 1 / 3 },
  { label: '1/4', beats: 0.25 },
  { label: '1/6', beats: 1 / 6 },
  { label: '1/8', beats: 0.125 },
  { label: '1/16', beats: 0.0625 },
];

export function stepBeats(stepIdx: number, gridStep: number): number {
  return STEPS[stepIdx]?.beats ?? gridStep;
}

export function StepField({ value, title, onChange }: { value: number; title: string; onChange: (stepIdx: number) => void }) {
  return (
    <label className="pr-field" title={title}>
      {tr('Paso', 'Step')}
      <PopupButton
        label={tr('Paso', 'Step')}
        size="sm"
        classic=""
        value={value}
        options={STEPS.map((s, i) => ({ value: i, label: s.label }))}
        onChange={onChange}
      />
    </label>
  );
}
