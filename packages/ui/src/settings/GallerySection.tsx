/**
 * Galería de plugins dentro de Ajustes.
 *
 * Se añaden fuentes (la URL de un índice JSON publicado donde sea), se ve qué
 * ofrecen y se instala de un clic. Lo que baja NO se ejecuta para averiguar
 * qué es: se lee con el parseo estático de siempre y, si de ahí no sale un
 * plugin, no se guarda. El formato del índice está en `docs/plugin-gallery.json`.
 */

import { useEffect, useState } from 'react';
import { getLocale, tr } from '@orbit/core';
import { usePluginsStore } from '../state/plugins';
import {
  addSource,
  initGallery,
  installPlugin,
  loadSource,
  removeSource,
  trustNewKey,
  uninstallPlugin,
  useGallery,
  type GallerySource,
} from '../state/gallery';

/**
 * Chapa de confianza de una fuente. Dice en una palabra lo que hay, y la huella
 * va en el tooltip: nadie compara claves de memoria, pero sí de un vistazo
 * contra lo que el autor publique en su web.
 */
function TrustTag({ source }: { source: GallerySource }) {
  if (!source.index && !source.error) return null;
  switch (source.trust) {
    case 'trusted':
      return (
        <span className="gal-tag ok" title={tr(`Firmada por ${source.fingerprint ?? ''}`, `Signed by ${source.fingerprint ?? ''}`)}>
          {tr('firmada ✓', 'signed ✓')}
        </span>
      );
    case 'pinned':
      return (
        <span className="gal-tag ok" title={tr(`Clave aceptada: ${source.fingerprint ?? ''}`, `Accepted key: ${source.fingerprint ?? ''}`)}>
          {tr('firma aceptada', 'signature accepted')}
        </span>
      );
    case 'keyChanged':
      return <span className="gal-tag danger">{tr('cambió de clave', 'key changed')}</span>;
    case 'badSignature':
      return <span className="gal-tag danger">{tr('firma inválida', 'invalid signature')}</span>;
    default:
      return (
        <span className="gal-tag" title={tr('Nadie garantiza que sea lo que el autor publicó', 'Nothing guarantees this is what the author published')}>
          {tr('sin firmar', 'unsigned')}
        </span>
      );
  }
}

export function GallerySection() {
  const sources = useGallery((s) => s.sources);
  const busy = useGallery((s) => s.busy);
  const notice = useGallery((s) => s.notice);
  const installed = usePluginsStore((s) => s.plugins);
  const [url, setUrl] = useState('');

  useEffect(() => {
    void initGallery();
  }, []);

  const add = () => {
    void addSource(url);
    setUrl('');
  };

  return (
    <>
      <h3 className="set-heading">{tr('Galería de plugins', 'Plugin gallery')}</h3>

      <div className="set-row">
        <span className="set-label">{tr('Añadir galería', 'Add gallery')}</span>
        <input
          className="gal-input"
          value={url}
          placeholder="https://…/plugins.json"
          onChange={(e) => setUrl(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') add();
          }}
        />
        <button className="tbtn" onClick={add}>
          {tr('Añadir', 'Add')}
        </button>
      </div>

      {getLocale() === 'en' ? (
        <>
          <p className="set-note">
            A gallery is a JSON file listing plugins and where to download them (the format is in{' '}
            <code>docs/plugin-gallery.json</code>). Downloads are checked without running them —they
            must declare <code>createEffect</code> or <code>createInstrument</code>— and are saved to
            your plugins folder; from then on they run like any other, with the same kernel anti-crash
            bypass.
          </p>
          <p className="set-note">
            If the gallery is <b>signed</b>, Orbit checks that the index has not been tampered with and
            that each file is exactly the one that was published. The first key you see is accepted and
            from then on it must always be the same. Mind what that means: the signature says
            <b> who</b> published it and that nobody changed it along the way — <b>not</b> that the code
            is trustworthy. That is your call, same as with a .js someone hands you.
          </p>
        </>
      ) : (
        <>
          <p className="set-note">
            Una galería es un JSON con la lista de plugins y de dónde bajarlos (el
            formato está en <code>docs/plugin-gallery.json</code>). Lo que se
            descarga se comprueba sin ejecutarlo —tiene que declarar
            <code> createEffect</code> o <code>createInstrument</code>— y se guarda
            en tu carpeta de plugins; a partir de ahí corre como cualquier otro,
            con el mismo bypass anti-crash del kernel.
          </p>
          <p className="set-note">
            Si la galería va <b>firmada</b>, se comprueba que el índice no se haya tocado y que cada
            archivo sea exactamente el que se publicó. La primera clave que ves queda aceptada y a
            partir de ahí tiene que ser siempre la misma. Ojo con lo que eso significa: la firma dice
            <b> quién</b> lo publicó y que nadie lo ha cambiado por el camino — <b>no</b> que el código
            sea de fiar. Eso lo decides tú, igual que con un .js que te pasen a mano.
          </p>
        </>
      )}

      {notice && <p className="set-note">{notice}</p>}

      {sources.length === 0 && (
        <p className="set-note">{tr('Todavía no sigues ninguna galería.', 'You are not following any gallery yet.')}</p>
      )}

      {sources.map((source) => (
        <div key={source.url} className="gal-source">
          <div className="gal-source-head">
            <span className="gal-source-name" title={source.url}>
              {source.index?.name ?? source.url}
            </span>
            {source.loading && <span className="gal-tag">{tr('cargando…', 'loading…')}</span>}
            <TrustTag source={source} />
            <button className="tbtn small" onClick={() => void loadSource(source.url)}>
              {tr('Actualizar', 'Refresh')}
            </button>
            <button className="tbtn small" onClick={() => void removeSource(source.url)}>
              {tr('Quitar', 'Remove')}
            </button>
          </div>
          {source.error && <p className="set-error">{source.error}</p>}
          {source.index?.description && <p className="set-note">{source.index.description}</p>}

          {(source.trust === 'keyChanged' || source.trust === 'badSignature') && (
            <div className="gal-warn">
              <p className="set-error">
                {source.trust === 'badSignature'
                  ? tr(
                      'La firma de esta galería no cuadra con su contenido. No se instala nada de aquí.',
                      'This gallery’s signature does not match its contents. Nothing from here will be installed.',
                    )
                  : tr(
                      'Esta galería la firma ahora otra clave distinta de la que aceptaste.',
                      'This gallery is now signed by a different key from the one you accepted.',
                    )}
              </p>
              {source.trust === 'keyChanged' && (
                <>
                  <p className="set-note">
                    {tr('Aceptaste:', 'You accepted:')} <code>{source.fingerprint ?? '—'}</code>
                    <br />
                    {tr('Llega ahora:', 'Now arriving:')} <code>{source.newFingerprint ?? tr('(sin firma)', '(unsigned)')}</code>
                  </p>
                  <p className="set-note">
                    {tr(
                      'Puede ser que el autor haya cambiado de clave… o que esto no venga de él. Compruébalo por otro camino antes de aceptarla.',
                      'The author may have changed keys… or this may not come from them. Check through another channel before accepting it.',
                    )}
                  </p>
                  <button className="tbtn small" onClick={() => void trustNewKey(source.url)}>
                    {tr('Aceptar la clave nueva', 'Accept the new key')}
                  </button>
                </>
              )}
            </div>
          )}

          {source.trust !== 'keyChanged' &&
            source.trust !== 'badSignature' &&
            source.index?.plugins.map((plugin) => {
            const already = installed.some((p) => p.id === plugin.id);
            return (
              <div key={plugin.id} className="gal-plugin">
                <span className="gal-plugin-name">{plugin.name}</span>
                {plugin.author && <span className="gal-tag">{plugin.author}</span>}
                {plugin.kind && <span className="gal-tag">{plugin.kind}</span>}
                <span className="gal-plugin-desc">{plugin.description ?? ''}</span>
                {already ? (
                  <button
                    className="tbtn small"
                    title={tr('Quitarlo de tu carpeta de plugins', 'Remove it from your plugins folder')}
                    onClick={() => void uninstallPlugin(plugin.id)}
                  >
                    {tr('Quitar', 'Remove')}
                  </button>
                ) : (
                  <button
                    className="tbtn small"
                    disabled={busy === plugin.id}
                    onClick={() => void installPlugin(plugin, source.url)}
                  >
                    {busy === plugin.id ? '…' : tr('Instalar', 'Install')}
                  </button>
                )}
              </div>
            );
            })}
        </div>
      ))}
    </>
  );
}
