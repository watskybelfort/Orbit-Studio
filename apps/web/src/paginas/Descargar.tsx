/** El instalador, con lo que hace falta para fiarse de él: versión, peso, pasos y huella. */

import { RUTAS, type Idioma } from '../datos/rutas';
import { conDescarga, DESCARGA, VERSIONES } from '../datos/sitio';
import { BotonDescarga } from '../piezas/BotonDescarga';
import { TEXTOS } from '../textos';
import { Documento } from './Documento';

export function Descargar({ idioma }: { idioma: Idioma }) {
  const t = TEXTOS[idioma].descarga;
  const p = t.pagina;
  return (
    <Documento idioma={idioma} pagina="descargar" titulo={p.titulo} descripcion={p.descripcion}>
      <article className="texto">
        <header>
          <h1>{t.titular}</h1>
          <p>{conDescarga(t.texto, idioma)}</p>
          <div className="botones"><BotonDescarga idioma={idioma} href={DESCARGA.url} /></div>
        </header>
        <div>
          <section>
            <h2>{p.pasos}</h2>
            <ol>
              {[p.abrir, p.mas, p.ejecutar].map((paso) => <li key={paso}>{paso}</li>)}
            </ol>
            <p>{t.windows.bloqueo}</p>
          </section>
          <section>
            <h2>{p.archivo}</h2>
            <p>{conDescarga(p.version, idioma)} <a href={VERSIONES}>{p.novedades}</a>.</p>
          </section>
          <section>
            <h2>{p.huella}</h2>
            <p>{p.comando}</p>
            <p className="cifra">Get-FileHash {DESCARGA.url.split('/').at(-1)}</p>
            <p className="cifra">{DESCARGA.sha256}</p>
          </section>
          <section>
            <h2>{p.antes}</h2>
            <p><a href={`${RUTAS.inicio[idioma]}#descarga`}>{p.dudas}</a>.</p>
          </section>
        </div>
      </article>
    </Documento>
  );
}
