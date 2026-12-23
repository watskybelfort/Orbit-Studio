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
import { useEffect, useState } from 'react';
import { Button, ListGroup, ListRow, Sheet } from '../kit';
import { useUiStyle } from '../kit/use-ui-style';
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
  const soft = useUiStyle() === 'soft';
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

  const version = `${info ? `v${info.version}` : failed ? tr('versión no disponible', 'version unavailable') : '…'}${info?.dev ? ' · dev' : ''}`;
  const problem = failed && tr('No se pudo leer la ficha de la aplicación.', 'Could not read the app details.');
  const buttons = (
    <>
      <Button size="lg" classic="about-btn" onClick={copy} disabled={rows.length === 0}>
        {copied ? tr('Copiado', 'Copied') : tr('Copiar ficha', 'Copy details')}
      </Button>
      <Button look="fill" size="lg" classic="about-btn primary" data-autofocus="quiet" onClick={close}>
        {tr('Cerrar', 'Close')}
      </Button>
    </>
  );

  return (
    <Sheet
      open
      onClose={close}
      closeKey="F1"
      title="Orbit Studio"
      detail={version}
      lead={<Emblema size={56} />}
      actions={buttons}
      classic={{
        dialog: 'about popup',
        actions: 'about-actions',
        head: (id) => (
          <>
            <button className="about-close" title={tr('Cerrar (Esc)', 'Close (Esc)')} aria-label={tr('Cerrar', 'Close')} onClick={close}><IconClose className="glyph" size={12} /></button>
            <div className="about-head">
              <Emblema size={56} />
              <div>
                <span id={id} aria-label={tr('Acerca de Orbit Studio', 'About Orbit Studio')}><Nombre className="about-name" size={22} /></span>
                <div className="about-version">{version}</div>
              </div>
            </div>
          </>
        ),
      }}
    >
      {soft ? (
        <>
          {problem && <p className="o-say" data-kind="error">{problem}</p>}
          {rows.length > 0 && (
            <ListGroup>
              {rows.map(([k, v]) => (
                <ListRow key={k} label={k}>
                  <span className="o-cell__value about-value" title={v}>{v}</span>
                </ListRow>
              ))}
            </ListGroup>
          )}
        </>
      ) : (
        <>
          {problem && <p className="about-error">{problem}</p>}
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
        </>
      )}
    </Sheet>
  );
}
