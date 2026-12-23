/**
 * Barrera de errores: lo que falla al pintarse se queda en su sitio.
 *
 * Cuando algo lanza mientras se pinta y nadie lo coge, React desmonta el árbol
 * ENTERO: un efecto que Orbit no conocía, abierto en la pestaña «Efectos»,
 * dejaba la página en blanco con la canción sonando y sin forma de guardar.
 * Con una barrera por ventana, la que falla enseña este aviso y las demás ni se
 * enteran; el sonido va por su hilo y nunca dependió de esto.
 *
 * Coge lo que falla al pintar y en los efectos. Lo que falla en un clic, en una
 * promesa o en un fotograma de canvas no desmonta nada y no pasa por aquí.
 *
 * Va por DENTRO del marco de cada ventana, para que su cabecera (cerrar, mover,
 * sacar) siga viva. `test/error-boundary.test.ts` comprueba que ninguna ventana
 * del catálogo se queda sin ella.
 */

import { tr } from '@orbit/core';
import { Component, useState, type ErrorInfo, type ReactNode } from 'react';
import { crashReport } from './crash-report';
import './crash.css';

/** Qué ha fallado: decide las palabras y el sitio del aviso. */
export type BoundaryPlace =
  /** El contenido de una ventana: el aviso ocupa su hueco. */
  | 'window'
  /** Un panel lateral o flotante: igual, con otra palabra. */
  | 'panel'
  /** Una tira (menús, transporte): una línea en su lugar. */
  | 'bar'
  /** Un diálogo o una capa sin hueco propio: el aviso flota abajo y dice quién es. */
  | 'loose';

export interface Crash {
  error: unknown;
  at: number;
  componentStack: string | null;
}

/** Lo que recibe quien pinta el aviso. */
export interface CrashView {
  crash: Crash;
  /** Acababa de volver a abrirse: insistir no lo va a arreglar. */
  again: boolean;
  reopen(): void;
}

export interface ErrorBoundaryProps {
  /** El nombre que se ve en pantalla; va también en el error copiado. */
  name: string;
  place?: BoundaryPlace;
  /** Deja cerrado lo que ha fallado. Para lo suelto, que no tiene otra ×. */
  onClose?: () => void;
  /** Otro aviso en vez del de siempre (el de la raíz, `AppCrash`). */
  fallback?: (view: CrashView) => ReactNode;
  children: ReactNode;
}

interface State {
  crash: Crash | null;
  reopenedAt: number;
}

/** Fallar otra vez antes de esto cuenta como el mismo fallo. */
const AGAIN_MS = 5000;

export class ErrorBoundary extends Component<ErrorBoundaryProps, State> {
  override state: State = { crash: null, reopenedAt: -Infinity };

  static getDerivedStateFromError(error: unknown): Pick<State, 'crash'> {
    return { crash: { error, at: Date.now(), componentStack: null } };
  }

  override componentDidCatch(_error: unknown, info: ErrorInfo): void {
    this.setState(({ crash }) => (crash ? { crash: { ...crash, componentStack: info.componentStack ?? null } } : null));
  }

  private readonly reopen = (): void => this.setState({ crash: null, reopenedAt: Date.now() });

  private readonly close = (): void => {
    this.props.onClose?.();
    this.reopen();
  };

  override render(): ReactNode {
    const { crash, reopenedAt } = this.state;
    const { name, place = 'window', onClose, fallback, children } = this.props;
    if (!crash) return children;
    const view: CrashView = { crash, again: crash.at - reopenedAt < AGAIN_MS, reopen: this.reopen };
    if (fallback) return fallback(view);
    return <CrashNotice name={name} place={place} view={view} {...(onClose ? { onClose: this.close } : {})} />;
  }
}

function crashTitle(place: BoundaryPlace, name: string): string {
  if (place === 'window') return tr('Esta ventana ha fallado', 'This window has failed');
  if (place === 'panel') return tr('Este panel ha fallado', 'This panel has failed');
  if (place === 'bar') return tr('Esta barra ha fallado', 'This bar has failed');
  return tr(`«${name}» ha fallado`, `“${name}” has failed`);
}

export function CrashNotice({
  name,
  place,
  view,
  onClose,
}: {
  name: string;
  place: BoundaryPlace;
  view: CrashView;
  onClose?: () => void;
}) {
  return (
    // Sin mover el foco: con él en «Volver a abrir», la barra espaciadora
    // dejaría de parar la canción justo cuando algo ha ido mal.
    <div className={`crash crash--${place}`} role="alert">
      <p className="crash-title">{crashTitle(place, name)}</p>
      {place !== 'bar' && (
        <p className="crash-text">
          {view.again
            ? tr('Ha vuelto a fallar. Lo demás funciona y tu proyecto está como lo dejaste.', 'It failed again. Everything else works and your project is as you left it.')
            : tr('Lo demás sigue funcionando y tu proyecto está como lo dejaste.', 'Everything else keeps working and your project is as you left it.')}
        </p>
      )}
      <div className="crash-actions">
        <button className="recovery-btn primary" onClick={view.reopen}>
          {tr('Volver a abrir', 'Open again')}
        </button>
        <CopyErrorButton where={name} crash={view.crash} />
        {onClose && (
          <button className="recovery-btn" onClick={onClose}>
            {tr('Cerrar', 'Close')}
          </button>
        )}
      </div>
    </div>
  );
}

/** «Copiar el error». Si el portapapeles no deja, el texto queda a la vista para copiarlo a mano. */
export function CopyErrorButton({ where, crash }: { where: string; crash: Crash }) {
  const [copied, setCopied] = useState(false);
  const [byHand, setByHand] = useState<string | null>(null);

  const copy = async (view: Window) => {
    const version = (await window.orbit?.app.info().catch(() => null))?.version ?? null;
    const report = crashReport({ where, version, ...crash });
    try {
      // El portapapeles de la ventana del BOTÓN: en una desacoplada, la
      // principal no tiene el foco y el suyo se niega.
      await view.navigator.clipboard.writeText(report);
      setByHand(null);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      setByHand(report);
    }
  };

  return (
    <>
      <button className="recovery-btn" onClick={(e) => void copy(e.currentTarget.ownerDocument.defaultView ?? window)}>
        {copied ? tr('Copiado', 'Copied') : tr('Copiar el error', 'Copy the error')}
      </button>
      {byHand !== null && (
        <textarea
          className="crash-report"
          readOnly
          value={byHand}
          rows={6}
          aria-label={tr('El error, para copiarlo a mano', 'The error, to copy by hand')}
          onFocus={(e) => e.currentTarget.select()}
        />
      )}
    </>
  );
}
