/**
 * La descarga, dicha entera: qué pesa, qué va a decir Windows, qué no hace Orbit
 * y lo que se pregunta antes de bajarlo. Todo a la vista, sin acordeones.
 *
 * El aro termina aquí su vuelta: el punto llega a su hueco y queda el icono de
 * la app, que es lo que se va a ver en el instalador (estilo/descarga.css).
 */

import { EMBLEMA } from '../../../../packages/ui/src/marca/trazos';
import type { Idioma } from '../datos/rutas';
import { conDescarga, DESCARGA } from '../datos/sitio';
import { TEXTOS } from '../textos';
import { BotonDescarga } from './BotonDescarga';

function Cierre() {
  return (
    <svg className="cierre" viewBox={EMBLEMA.caja} fill="none" strokeWidth={EMBLEMA.grosor} strokeLinecap="round" aria-hidden="true" focusable="false">
      <linearGradient id="orbita-cierre" gradientUnits="userSpaceOnUse" {...EMBLEMA.degradado}>
        <stop stopColor="var(--brand-ring-a)" />
        <stop offset="1" stopColor="var(--brand-ring-b)" />
      </linearGradient>
      <path className="cierre-hueco" d={EMBLEMA.aro} />
      <path className="cierre-aro" d={EMBLEMA.aro} pathLength={1} stroke="url(#orbita-cierre)" />
      <circle className="cierre-punto" {...EMBLEMA.satelite} fill="var(--brand-ink)" />
      <path d={EMBLEMA.ondas} stroke="var(--brand-ink)" />
    </svg>
  );
}

export function Descarga({ idioma }: { idioma: Idioma }) {
  const t = TEXTOS[idioma].descarga;
  const { titular: loQueNo, ...noes } = t.no;
  const { titular: seQuePregunta, ...preguntas } = t.preguntas;
  return (
    <section className="descarga" id="descarga" aria-labelledby="descarga-titular">
      <div className="descarga-texto">
        <h2 id="descarga-titular">{t.titular}</h2>
        <p>{conDescarga(t.texto, idioma)}</p>
        <div className="botones"><BotonDescarga idioma={idioma} href={DESCARGA.url} /></div>
        <h3>{t.windows.titular}</h3>
        <p>{t.windows.cuerpo}</p>
        <p>{t.windows.bloqueo}</p>
      </div>
      <Cierre />
      <div className="descarga-no">
        <h3>{loQueNo}</h3>
        <ul>{Object.values(noes).map((frase) => <li key={frase}>{frase}</li>)}</ul>
      </div>
      <div className="descarga-preguntas">
        <h3>{seQuePregunta}</h3>
        <dl>{Object.values(preguntas).map(({ p, r }) => <div key={p}><dt>{p}</dt><dd>{r}</dd></div>)}</dl>
      </div>
    </section>
  );
}
