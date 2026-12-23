/**
 * "Acerca de Orbit Studio": qué versión estás usando y sobre qué corre.
 *
 * No es decoración. Cuando algo va raro, lo primero que hay que saber es la
 * versión — y hasta ahora no había forma de verla desde la app (el único número
 * que se exponía era un '0.1.0' escrito a mano en el preload, dos años de
 * releases por detrás). El botón de copiar deja la ficha entera en el
 * portapapeles para pegarla en un reporte.
 */

import { tr } from '@orbit/core';
import { useEffect, useRef, useState } from 'react';
import { Emblema, Nombre } from '../marca';
import { useUiStore } from '../state/ui';
import { IconClose } from '../icons';
import './about.css';

interface AppInfo {
  version: string;
  electron: string;
  chrome: string;
  node: string;
  platform: string;
  arch: string;
  dev: boolean;
  userData: string;
}

const PLATFORMS: Record<string, string> = {
  win32: 'Windows',
  darwin: 'macOS',
  linux: 'Linux',
};

export function AboutDialog() {
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [failed, setFailed] = useState(false);
  const [copied, setCopied] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const close = () => useUiStore.setState({ aboutOpen: false });

  useEffect(() => {
    let alive = true;
    const api = window.orbit;
    if (!api) {
      setFailed(true);
      return;
    }
    void api.app
      .info()
      .then((got) => {
        if (alive) setInfo(got as AppInfo);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, []);

  // Esc cierra, como cualquier diálogo de la app. El diálogo NATIVO confina
  // Tab y deja inerte el estudio: el `aria-modal` de un div no hacía ninguna
  // de las dos cosas, y con el foco escapado los atajos globales (F5/F6,
  // Ctrl+S) seguían actuando detrás del modal.
  useEffect(() => {
    const dialog = dialogRef.current;
    const previousFocus = dialog?.ownerDocument.activeElement;
    dialog?.showModal();
    closeRef.current?.focus({ preventScroll: true });
    return () => {
      dialog?.close();
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) {
        previousFocus.focus({ preventScroll: true });
      }
    };
  }, []);

  const rows: [string, string][] = info
    ? [
        [tr('Versión', 'Version'), `${info.version}${info.dev ? ' (dev)' : ''}`],
        [tr('Sistema', 'System'), `${PLATFORMS[info.platform] ?? info.platform} · ${info.arch}`],
        ['Electron', info.electron],
        ['Chromium', info.chrome],
        ['Node', info.node],
        [tr('Datos', 'Data'), info.userData],
      ]
    : [];

  const copy = () => {
    void navigator.clipboard
      ?.writeText(rows.map(([k, v]) => `${k}: ${v}`).join('\n'))
      .then(() => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1600);
      })
      .catch(() => undefined);
  };

  return (
    <dialog
      ref={dialogRef}
      className="about popup"
      aria-label={tr('Acerca de Orbit Studio', 'About Orbit Studio')}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onKeyDown={(event) => {
        // Un keydown del diálogo sube hasta el listener global de atajos:
        // mientras el modal está abierto, ninguna tecla puede llegar detrás.
        event.stopPropagation();
        if (event.code === 'F1') {
          event.preventDefault();
          close();
        }
      }}
      onPointerDown={(event) => {
        // Clic fuera de la caja = cerrar. Con <dialog> el evento llega al
        // propio elemento cuando cae en el backdrop.
        const box = event.currentTarget.getBoundingClientRect();
        if (
          event.target === event.currentTarget &&
          (event.clientX < box.left || event.clientX > box.right ||
            event.clientY < box.top || event.clientY > box.bottom)
        ) {
          close();
        }
      }}
    >
      <button ref={closeRef} className="about-close" title={tr('Cerrar (Esc)', 'Close (Esc)')} onClick={close}>
        <IconClose className="glyph" size={12} />
      </button>
        <div className="about-head">
          <Emblema size={56} />
          <div>
            <Nombre className="about-name" size={22} />
            <div className="about-version">
              {info ? `v${info.version}` : failed ? tr('versión no disponible', 'version unavailable') : '…'}
              {info?.dev ? ' · dev' : ''}
            </div>
          </div>
        </div>

        {failed && <p className="about-error">{tr('No se pudo leer la ficha de la aplicación.', 'Could not read the app details.')}</p>}

        {rows.length > 0 && (
          <dl className="about-rows">
            {rows.map(([k, v]) => (
              <div key={k} className="about-row">
                <dt>{k}</dt>
                <dd title={v}>{v}</dd>
              </div>
            ))}
          </dl>
        )}

        <div className="about-actions">
          <button className="about-btn" onClick={copy} disabled={rows.length === 0}>
            {copied ? tr('Copiado', 'Copied') : tr('Copiar ficha', 'Copy details')}
          </button>
          <button className="about-btn primary" onClick={close}>
            {tr('Cerrar', 'Close')}
          </button>
        </div>
    </dialog>
  );
}
