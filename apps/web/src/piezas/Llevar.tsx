/** «Termínalo donde quieras»: el beat de la página se baja o se comparte, y el aro dice a qué volumen está. Lo mueve islas/llevar.ts. */

import { IconPlay, IconStop } from '../../../../packages/ui/src/icons';
import { ARCO_LUFS } from '../compositor/medidor';
import type { Idioma } from '../datos/rutas';
import { TEXTOS } from '../textos';

/** Lo que mide la ventana de Exportar en su recorte (herramientas/captura.mjs). */
export const RECORTE = { ancho: 600, alto: 384 } as const;

export function Llevar({ idioma }: { idioma: Idioma }) {
  const { beat, llevar: t } = TEXTOS[idioma];
  return (
    <section className="llevar" id="llevar" aria-labelledby="llevar-titular">
      <div className="lufs">
        <svg viewBox="-32 -32 64 64" fill="none" aria-hidden="true" focusable="false">
          <path className="lufs-hueco" d={ARCO_LUFS.arco} pathLength={1} />
          <path className="lufs-hasta" d={ARCO_LUFS.arco} pathLength={1} />
          <path className="lufs-pasado" d={ARCO_LUFS.arco} pathLength={1} />
          <path className="lufs-marca" d={ARCO_LUFS.raya} />
        </svg>
        <button id="lufs-play" type="button">
          <span className="cara de-play"><IconPlay size={44} fill="currentColor" /><span className="solo-voz">{beat.play}</span></span>
          <span className="cara de-parar"><IconStop size={40} fill="currentColor" /><span className="solo-voz">{beat.para}</span></span>
        </button>
        <p id="lufs" data-nada={t.objetivo}>{t.objetivo}</p>
      </div>
      <div className="llevar-texto">
        <h2 id="llevar-titular">{t.titular}</h2>
        <p>{t.texto}</p>
        <h3>{t.tuyo}</h3>
        <div className="llevar-botones">
          <button className="boton" id="bajar-orbit" type="button">{t.orbit}</button>
          <button className="boton tintado" id="bajar-midi" type="button">{t.midi}</button>
          <button className="boton tintado" id="copiar-enlace" type="button">{t.enlace}</button>
        </div>
        <p className="llevar-dice" id="llevar-dice" role="status" data-orbit={t.trasOrbit} data-midi={t.trasMidi} data-copiado={t.trasEnlace} data-fallo={t.fallo} data-sin-red={beat.sinRed} />
      </div>
      <i className="llevar-punto" aria-hidden="true" />
      <dl className="destinos">
        {t.destinos.map(({ nombre, archivos, detalle }) => (
          <div key={nombre}>
            <dt>{nombre}</dt>
            <dd>{detalle}</dd>
            <dd className="destinos-archivos">{archivos.map((a) => <span key={a} translate="no">{a}</span>)}</dd>
          </div>
        ))}
      </dl>
      <figure className="ventana llevar-recorte">
        {(['oscuro', 'claro'] as const).map((tema) => {
          const foto = `/src/capturas/export-${idioma}-${tema}`;
          return (
            <picture key={tema} className={`solo-${tema}`}>
              <source type="image/avif" srcSet={`${foto}-600.avif 600w, ${foto}-1200.avif 1200w`} sizes="(max-width: 899px) calc(100vw - 40px), min(50vw, 700px)" />
              <img src={`${foto}-600.webp`} width={RECORTE.ancho} height={RECORTE.alto} alt={t.recorte} loading="lazy" decoding="async" />
            </picture>
          );
        })}
      </figure>
    </section>
  );
}
